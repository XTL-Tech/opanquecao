import assert from 'node:assert/strict';
const url = 'http://127.0.0.1:8796';
const authorization='Basic '+btoa('xtl-hml:'+'a'.repeat(64));
for(const path of ['/','/health','/backoffice/','/api/catalog']) assert.equal((await fetch(url+path)).status,401);
for (const [path,status,method='GET'] of [
  ['/',200],['/backoffice/',200],['/anuncios/',200],['/backoffice/telegram.js',200],
  ['/health',200],['/api/catalog',503],['/api/order',410,'POST'],
  ['/api/backoffice?action=status',200],['/api/backoffice?action=orders',503],['/api/backoffice?action=delivery_map',503],['/api/backoffice?action=account_history&subject=fixture',503],['/api/backoffice?action=session',503],['/api/backoffice?action=ad_playlist',503],
  ['/api/asaas-sandbox',503],['/api/asaas-sandbox-webhook',503,'POST'],
  ['/api/telegram-approval',503],['/api/whatsapp-intent',503,'POST'],
  ['/api/unknown',404],['/__qa/hook',404],['/lib/backoffice-neon.js',404],
  ['/rust/worker/build/index_bg.wasm',404],['/wrangler.hml.jsonc',404]
]) {
  const r = await fetch(url+path,{method,redirect:'manual',headers:{authorization,origin:url}});
  assert.equal(r.status,status,path+' returned '+r.status);
  if (path.startsWith('/api/')) assert.match(r.headers.get('cache-control')||'',/no-store/);
  if (['/','/backoffice/','/anuncios/'].includes(path)) {
    assert.match(r.headers.get('content-security-policy')||'',/frame-ancestors 'none'/);
    assert.equal(r.headers.get('x-frame-options'),'DENY');
    assert.match(r.headers.get('permissions-policy')||'',/payment=\(\)/);
  }
  if (path.includes('action=status')) assert.equal((await r.json()).enabled,false);
  else if (path === '/health') assert.equal((await r.json()).environment,'homologacao');
  else await r.arrayBuffer();
}
console.log('PASS assembled Rust/WASM, operations, site, panel, TV and exclusions');

