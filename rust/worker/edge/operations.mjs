// Fetch adapter for the existing panel, staff auth, bots and sandbox console.
// No global request state. The handlers are still responsible for roles and sessions.
import panel from '../../../api/backoffice.js';
import telegram from '../../../api/telegram-approval.js';
import asaas from '../../../api/asaas-sandbox.js';
import {telegramProfile} from './release-features.mjs';

const handlers = new Map([
  ['/api/backoffice', [panel, 'XTL_PANEL_ENABLED']],
  ['/api/telegram-approval', [telegram, 'XTL_TELEGRAM_ENABLED']],
  ['/api/asaas-sandbox', [asaas, 'XTL_ASAAS_CONSOLE_ENABLED']],
]);
export const operational = path => handlers.has(path);
const privateHeaders = {
  'content-type': 'application/json; charset=utf-8',
  'cache-control': 'private, no-store, max-age=0',
  'x-content-type-options': 'nosniff',
  'x-robots-tag': 'noindex, nofollow, noarchive',
};
function error(status, message = 'Serviço temporariamente indisponível.') {
  return Response.json({error:message}, {status, headers:privateHeaders});
}
async function readBody(request, limit) {
  if (request.headers.get('content-type')?.split(';')[0].trim().toLowerCase() !== 'application/json')
    return error(415, 'Envie JSON.');
  if (!request.body) return error(400, 'Dados inválidos.');
  const reader = request.body.getReader();
  const decoder = new TextDecoder('utf-8', {fatal:true});
  let bytes = 0, raw = '';
  try {
    for (;;) {
      const {done,value} = await reader.read();
      if (done) break;
      bytes += value.byteLength;
      if (bytes > limit) {
        await reader.cancel();
        return error(413, 'Dados muito extensos.');
      }
      raw += decoder.decode(value,{stream:true});
    }
    const body = JSON.parse(raw + decoder.decode());
    if (body && typeof body === 'object' && !Array.isArray(body)) return body;
  } catch { /* Ignore untrusted input in logs. */ }
  finally { reader.releaseLock(); }
  return error(400, 'Dados inválidos.');
}

export async function operations(request, env, native) {
  const url = new URL(request.url);
  const route = handlers.get(url.pathname);
  if (!route) return error(404, 'Recurso não encontrado.');
  const [handler, flag] = route;
  // Staff qualification is isolated: never fall through to legacy providers.
  const staffHml=env.XTL_HML_STAFF_TEST==='true';
  const tgHml=telegramProfile(env);
  if(staffHml && handler!==panel && !(tgHml&&handler===telegram)) return error(503);
  // One owner for the automatic summary. Query-based operations stay independent.
  if (handler === telegram && request.method === 'GET' && url.search === '' && env.XTL_NIGHTLY_ENABLED === 'true')
    return error(503, 'Resumo automático sob responsabilidade do Worker Rust.');
  if (env[flag] !== 'true') {
    if (handler === panel && request.method === 'GET' &&
        (url.search === '' || url.search === '?action=status'))
      return Response.json({enabled:false,provider:'neon'}, {headers:privateHeaders});
    return error(503);
  }
  if (url.protocol !== 'https:' || url.origin !== env.XTL_PUBLIC_ORIGIN) return error(403, 'Origem inválida.');
  const method = request.method;
  if (method !== 'GET' && method !== 'POST') return error(405, 'Método inválido.');
  const query = Object.create(null);
  for (const [key,value] of url.searchParams) {
    if (Object.hasOwn(query,key)) return error(400, 'Parâmetro repetido.');
    query[key] = value;
  }
  if (!staffHml && handler === panel && method === 'GET' && ['ingredient_purchases','operating_costs','treasury'].includes(query.action)) return native ? native(request) : error(503);
  if (method === 'POST' && (handler !== telegram || query.setup === '1') &&
      request.headers.get('origin') !== url.origin) return error(403, 'Origem inválida.');
  const body = method === 'POST' ? await readBody(request, handler === telegram ? 262144 : 120000) : undefined;
  if (body instanceof Response) return body;
  if(tgHml && handler===telegram){
    if(!native||!(url.search==='?setup=1'||(url.search===''&&method==='POST')))return error(503);
    if(method==='GET')return native(request);
    const headers=new Headers(request.headers);headers.delete('content-length');
    return native(new Request(request.url,{method,headers,body:JSON.stringify(body)}));
  }
  if(staffHml){
    const allowed=tgHml?(method==='GET'?['','status','session'].includes(query.action||''):['logout','login','request_otp','login_otp'].includes(body.action)):method==='GET'
      ? ['', 'status','session','catalog','dashboard','customers','orders','events','delivery_map','account_history','store_operations','ad_playlist'].includes(query.action||'')
      : ['logout','login','request_otp','login_otp','order_fee','order_status','order_paid'].includes(body.action);
    if(!allowed||!native)return error(503);
    if(method==='GET')return native(request);
    const headers=new Headers(request.headers);
    headers.delete('content-length');
    return native(new Request(request.url,{method,headers,body:JSON.stringify(body)}));
  }
  // Explicit sandbox selection: never send a failed native request to the legacy
  // provider. Sector routes and the legacy scheduler are not native yet.
  const selected = handler === asaas && env.XTL_ASAAS_CONSOLE_NATIVE_SANDBOX === 'true' ||
    handler === telegram && env.XTL_TELEGRAM_CALLBACK_SANDBOX === 'true';
  if (selected) {
    if (handler === telegram && !(url.search === '?setup=1' || (url.search === '' && method === 'POST')))
      return error(503, 'Operação ainda não disponível no Worker Rust.');
    if (!native) return error(503);
    if (method === 'GET') return native(request);
    const headers = new Headers(request.headers);
    headers.delete('content-length');
    return native(new Request(request.url,{method,headers,body:JSON.stringify(body)}));
  }
  if (handler === panel && method === 'POST' && ['order_fee','order_status','order_paid','customer_save','account_search','account_verify_phone','ingredient_purchase_save','ingredient_purchase_void','operating_cost_save','operating_cost_pay','operating_cost_void','treasury_save','treasury_settle','treasury_void','treasury_snapshot'].includes(body.action) && !native) return error(503);
  if (native && handler === panel && method === 'POST' && ['logout','login','request_otp','login_otp','catalog_price','catalog_availability','store_operations_save','order_fee','order_status','order_paid','customer_save','account_search','account_verify_phone','ingredient_purchase_save','ingredient_purchase_void','operating_cost_save','operating_cost_pay','operating_cost_void','treasury_save','treasury_settle','treasury_void','treasury_snapshot'].includes(body.action)) {
    const headers=new Headers(request.headers);
    headers.delete('content-length');
    return native(new Request(request.url,{method,headers,body:JSON.stringify(body)}));
  }
  const req = {query, body, method, headers:{...Object.fromEntries(request.headers), host:url.host}};
  const headers = new Headers(privateHeaders);
  let status = 200;
  const res = {
    setHeader(key,value) {
      if (key.toLowerCase() !== 'set-cookie') return;
      for (const cookie of [value].flat()) headers.append('Set-Cookie',cookie);
    },
    status(code) { status = code; return this; },
    json(data) { return Response.json(data,{status,headers}); },
  };
  try {
    const response = await handler(req,res);
    return response instanceof Response ? response : error(503);
  } catch { return error(503); }
}

export async function nightly(env) {
  if (env.XTL_CRON_OWNER !== 'cloudflare' || env.XTL_TELEGRAM_ENABLED !== 'true') return;
  if (!env.CRON_SECRET || env.CRON_SECRET.length < 32) throw Error('Cron unavailable');
  const request = new Request(new URL('/api/telegram-approval',env.XTL_PUBLIC_ORIGIN), {
    headers:{authorization:'Bearer '+env.CRON_SECRET},
  });
  const response = await operations(request,env);
  if (!response.ok) throw Error('Nightly reconciliation required');
}

