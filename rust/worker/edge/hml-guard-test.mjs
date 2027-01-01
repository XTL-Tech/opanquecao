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
