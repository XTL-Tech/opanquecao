// Outer gate: run before routing, including static assets. No shared-cache responses.
import {timingSafeEqual} from 'node:crypto';
import {telegramProfile} from './release-features.mjs';

const headers = {
  'cache-control':'private, no-store, max-age=0',
  'x-robots-tag':'noindex, nofollow, noarchive',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer',
  'x-frame-options':'DENY',
  'permissions-policy':'camera=(), microphone=(), geolocation=(self), payment=()',
};
function reject(status, challenge=false) {
  return new Response(null,{status,headers:{...headers,...(challenge?{'www-authenticate':'Basic realm="Panquecao HML", charset="UTF-8"'}:{})}});
}
export async function protect(request, env, next) {
  const url=new URL(request.url);
  const expected=env.XTL_PUBLIC_ORIGIN;
  // Loopback is permitted solely with a separate local fixture flag.
  const local=env.XTL_HML_LOCAL_TEST==='true' && url.origin==='http://127.0.0.1:8796';
  if (!local && (url.protocol!=='https:' || url.origin!==expected)) return reject(403);
  const secret=env.XTL_HML_ACCESS_SECRET;
  if (typeof secret!=='string' || !/^[0-9a-f]{64}$/.test(secret)) return reject(503);
  // The only non-Basic entrance is the precise POST webhook for the separate
  // Telegram HML. Telegram sends its own secret, not browser credentials.
  const callback=telegramProfile(env)&&url.pathname==='/api/telegram-approval'&&url.search===''&&request.method==='POST';
  if(callback){
    const known=env.XTL_TELEGRAM_CALLBACK_SECRET,provided=request.headers.get('x-telegram-bot-api-secret-token')||'';
    if(typeof known!=='string'||!/^[A-Za-z0-9_-]{32,256}$/.test(known))return reject(503);
    if(!/^[A-Za-z0-9_-]{32,256}$/.test(provided)||provided.length!==known.length||!timingSafeEqual(new TextEncoder().encode(provided),new TextEncoder().encode(known)))return reject(403);
    const clean=new Headers(request.headers);clean.delete('authorization');clean.delete('cookie');
    const result=await next(new Request(request,{headers:clean}));
    const response=new Response(result.body,result);
    for(const [key,value] of Object.entries(headers))response.headers.set(key,value);
    return response;
  }
  const raw=request.headers.get('authorization')||'';
  const credential='Basic '+btoa('xtl-hml:'+secret);
  if (raw.length!==credential.length || !timingSafeEqual(new TextEncoder().encode(raw),new TextEncoder().encode(credential))) return reject(401,true);
  // Prevent cross-site mutations with browser-cached Basic credentials.
  if (!['GET','HEAD','OPTIONS'].includes(request.method) &&
      request.headers.get('origin')!==url.origin) return reject(403);
  const clean=new Headers(request.headers);
  clean.delete('authorization');
  const result=await next(new Request(request,{headers:clean}));
  const response=new Response(result.body,result);
  for (const [key,value] of Object.entries(headers)) response.headers.set(key,value);
  // Worker-first assets may not carry the platform's _headers rules. Keep
  // the protected HTML policy explicit; leave API-specific policies intact.
  if (response.headers.get('content-type')?.split(';')[0].trim().toLowerCase()==='text/html') {
    const admin=url.pathname==='/backoffice'||url.pathname.startsWith('/backoffice/');
    const inline=admin?'':" 'unsafe-inline'";
    const checkout = (url.pathname==='/' || url.pathname==='/index.html') &&
      env.VERCEL_ENV==='preview' && env.XTL_HML_CHECKOUT_GUEST==='true' &&
      env.XTL_CHECKOUT_ENABLED==='true' && env.XTL_CHECKOUT_SANDBOX==='true';
    const customer=(url.pathname==='/minha-conta.html' || url.pathname==='/minha-conta') &&
      env.VERCEL_ENV==='preview' && env.XTL_HML_CUSTOMER_TEST==='true' &&
      env.CUSTOMER_ACCOUNTS_ENABLED==='true' && env.XTL_ACCOUNT_SANDBOX==='true';
    const challenge=(checkout||customer)?' https://challenges.cloudflare.com':'';
    response.headers.set('content-security-policy',"default-src 'self'; script-src 'self'"+inline+challenge+
      "; style-src 'self'"+inline+"; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'; frame-src "+
      ((checkout||customer)?'https://challenges.cloudflare.com':"'none'")+"; object-src 'none'; base-uri 'self'; frame-ancestors 'none'");
  }
  return response;
}
