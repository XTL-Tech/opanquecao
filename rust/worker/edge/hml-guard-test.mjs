import assert from 'node:assert/strict';
import {protect} from './hml-guard.mjs';
const origin='https://hml.invalid',secret='a'.repeat(64);
const env={XTL_PUBLIC_ORIGIN:origin,XTL_HML_ACCESS_SECRET:secret};
const auth='Basic '+btoa('xtl-hml:'+secret);
let calls=0;
const next=async req=>{calls++;assert.equal(req.headers.get('authorization'),null);return new Response('fixture',{headers:{'cache-control':'public,max-age=600'}})};
const run=(path,opts={},e=env)=>protect(new Request(origin+path,opts),e,next);
for(const path of ['/','/health','/img/logo.webp','/api/catalog','/backoffice/','/anuncios/']) {
  assert.equal((await run(path)).status,401);
  assert.equal((await run(path,{headers:{authorization:auth+'x'}})).status,401);
}
assert.equal(calls,0);
assert.equal((await run('/',{headers:{authorization:auth}},{XTL_PUBLIC_ORIGIN:origin})).status,503);
assert.equal((await protect(new Request('https://other.invalid',{headers:{authorization:auth}}),env,next)).status,403);
assert.equal((await protect(new Request('http://127.0.0.1:8796/',{headers:{authorization:auth}}),env,next)).status,403);
assert.equal((await run('/api/order',{method:'POST',headers:{authorization:auth,origin:'https://bad.invalid'}})).status,403);
assert.equal(calls,0);
const r=await run('/',{headers:{authorization:auth}});
assert.equal(r.status,200); assert.equal(await r.text(),'fixture');assert.match(r.headers.get('cache-control'),/no-store/);
assert.equal(calls,1);
console.log('PASS HML gate: assets, APIs, absent secret, origin, CSRF and cache');
// A first-worker asset binding may omit its _headers rules. The outer
// protected response must enforce the HTML policy regardless.
const asset=async()=>new Response('<html>fixture</html>',{headers:{'content-type':'text/html; charset=utf-8'}});
for(const path of ['/','/backoffice/','/anuncios/']){
  const html=await protect(new Request(origin+path,{headers:{authorization:auth}}),env,asset);
  const csp=html.headers.get('content-security-policy');
  assert.ok(csp?.includes("frame-ancestors 'none'"),path);
  assert.ok(csp.includes("object-src 'none'"),path);
  assert.ok(csp.includes("connect-src 'self'"),path);
  assert.equal(html.headers.get('x-frame-options'),'DENY');
  assert.ok(html.headers.get('permissions-policy')?.includes('payment=()'));
  if(path.startsWith('/backoffice/'))assert.ok(!csp.includes("'unsafe-inline'"));
}
const api=await protect(new Request(origin+'/health',{headers:{authorization:auth}}),env,async()=>new Response('{}',{headers:{'content-type':'application/json','content-security-policy':"default-src 'none'; frame-ancestors 'none'"}}));
assert.equal(api.headers.get('content-security-policy'),"default-src 'none'; frame-ancestors 'none'");
console.log('PASS security headers independent of asset platform');

// Only the explicitly enabled HML checkout may reach the isolated bot challenge.
// Other pages and every incomplete configuration retain the strict default.
const checkoutEnv={...env,VERCEL_ENV:'preview',XTL_HML_CHECKOUT_GUEST:'true',XTL_CHECKOUT_ENABLED:'true',XTL_CHECKOUT_SANDBOX:'true'};
const getCsp=async(path,e)=>(await protect(new Request(origin+path,{headers:{authorization:auth}}),e,asset)).headers.get('content-security-policy');
const checkoutCsp=await getCsp('/',checkoutEnv);
assert.ok(checkoutCsp.includes("frame-src https://challenges.cloudflare.com"));
assert.match(checkoutCsp,/script-src[^;]*https:\/\/challenges\.cloudflare\.com/);
assert.ok(!checkoutCsp.includes("frame-src *"));
for(const path of ['/backoffice/','/minha-conta.html','/anuncios/']){
  assert.ok(!(await getCsp(path,checkoutEnv)).includes('challenges.cloudflare.com'),path);
}
for(const field of ['VERCEL_ENV','XTL_HML_CHECKOUT_GUEST','XTL_CHECKOUT_ENABLED','XTL_CHECKOUT_SANDBOX']){
  assert.ok(!(await getCsp('/',{...checkoutEnv,[field]:'false'})).includes('challenges.cloudflare.com'),field);
}
console.log('PASS limited HML checkout challenge policy');
const customerEnv={...env,VERCEL_ENV:'preview',XTL_HML_CUSTOMER_TEST:'true',CUSTOMER_ACCOUNTS_ENABLED:'true',XTL_ACCOUNT_SANDBOX:'true'};
assert.match(await getCsp('/minha-conta.html',customerEnv),/frame-src https:\/\/challenges\.cloudflare\.com/);
for(const path of ['/','/backoffice/','/anuncios/'])assert.ok(!(await getCsp(path,customerEnv)).includes('challenges.cloudflare.com'));
for(const field of ['VERCEL_ENV','XTL_HML_CUSTOMER_TEST','CUSTOMER_ACCOUNTS_ENABLED','XTL_ACCOUNT_SANDBOX'])assert.ok(!(await getCsp('/minha-conta.html',{...customerEnv,[field]:'false'})).includes('challenges.cloudflare.com'));

// A distinct Telegram HML can receive genuine signed callback requests, not
// anonymous browser traffic. Invalid methods, query strings and credentials stay closed.
const tgOrigin='https://opanquecao-telegram-hml.xtl-tech-br.workers.dev';
const tgSecret='b'.repeat(64);
const tgEnv={...env,XTL_PUBLIC_ORIGIN:tgOrigin,VERCEL_ENV:'preview',XTL_HML_TELEGRAM_TEST:'true',XTL_HML_STAFF_TEST:'true',XTL_PANEL_ENABLED:'true',XTL_STAFF_AUTH_ENABLED:'true',BACKOFFICE_ENABLED:'true',XTL_TELEGRAM_ENABLED:'true',XTL_TELEGRAM_CALLBACK_SANDBOX:'true',XTL_TELEGRAM_PAIRING_SANDBOX:'true',XTL_TELEGRAM_QA_SANDBOX:'true',XTL_TELEGRAM_CALLBACK_SECRET:tgSecret};
let tgCalls=0;
const tgCall=(path,method='POST',headers={},e=tgEnv)=>protect(new Request(tgOrigin+path,{method,headers}),e,async req=>{tgCalls++;assert.equal(req.headers.get('authorization'),null);return new Response('fixture');});
const signed={'x-telegram-bot-api-secret-token':tgSecret,'content-type':'application/json'};
assert.equal((await tgCall('/api/telegram-approval','POST',signed)).status,200);
assert.equal(tgCalls,1);
for(const path of ['/api/telegram-approval?setup=1','/api/telegram-approval?x=1','/api/catalog','/backoffice/'])assert.equal((await tgCall(path,'POST',signed)).status,401);
assert.equal((await tgCall('/api/telegram-approval','GET',signed)).status,401);
for(const h of [{},{...signed,'x-telegram-bot-api-secret-token':'b'.repeat(63)+'c'}])assert.equal((await tgCall('/api/telegram-approval','POST',h)).status,403);
for(const key of ['XTL_HML_TELEGRAM_TEST','XTL_HML_STAFF_TEST','XTL_TELEGRAM_ENABLED','XTL_TELEGRAM_CALLBACK_SANDBOX','XTL_TELEGRAM_PAIRING_SANDBOX','XTL_TELEGRAM_QA_SANDBOX','VERCEL_ENV'])assert.equal((await tgCall('/api/telegram-approval','POST',signed,{...tgEnv,[key]:'false'})).status,401,key);
assert.equal(tgCalls,1);
console.log('PASS exact Telegram HML callback boundary');
