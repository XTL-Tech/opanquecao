import assert from 'node:assert/strict';
import {createCandidateHandler} from './candidate-gate.mjs';
const origin='https://opanquecao.com.br',alias='https://diskpanquecao.com.br';
const policy=[['/(.*)',{'x-frame-options':'DENY','content-security-policy':"frame-ancestors 'none'"}],['/backoffice/(.*)',{'referrer-policy':'strict-origin'}]];
const paths=['/index.html','/cart.mjs','/cardapio.json','/backoffice/index.html','/minha-conta.html','/categorias/massas.html'];
let assetCalls=0,nativeCalls=0;
const env={XTL_RELEASE_STAGE:'candidate-readonly-v1',XTL_PUBLIC_ORIGIN:origin,ASSETS:{async fetch(r){
 assetCalls++;
 assert.equal(r.headers.get('cookie'),null);assert.equal(r.headers.get('authorization'),null);
 assert.equal(r.headers.get('origin'),null);assert.equal(new URL(r.url).search,'');
 return new Response(r.method==='HEAD'?null:'fixture asset',{headers:{'content-type':r.url.endsWith('.html')?'text/html':'text/plain','set-cookie':'test=must-not-leak'}});
}}};
const handler=createCandidateHandler({policy,paths,nativeCatalog:async(r,e)=>{
 nativeCalls++;assert.deepEqual(e,{CATALOG_SOURCE:'file'});assert.equal(r.headers.get('cookie'),null);assert.equal(r.url,origin+'/api/catalog');return Response.json({categorias:[]});
}});
const fetch=(base,path,method='GET',bindings=env)=>handler(new Request(base+path,{method,headers:{cookie:'fixture=ignore',authorization:'Basic ignored',origin:alias}}),bindings);
for(const path of ['/','/backoffice','/backoffice/','/minha-conta','/categorias/massas','/cart.mjs']){
 const r=await fetch(origin,path);assert.equal(r.status,200);assert.equal(r.headers.get('set-cookie'),null);
 assert.match(r.headers.get('x-robots-tag'),/noindex/);assert.match(r.headers.get('cache-control'),/no-store/);
 if(path==='/backoffice'||path==='/backoffice/')assert.doesNotMatch(r.headers.get('content-security-policy'),/unsafe-inline/);
}
assert.equal(await (await fetch(origin,'/','HEAD')).text(),'');
assert.equal((await fetch(origin,'/health')).status,200);
assert.equal((await fetch(origin,'/api/catalog')).status,200);
assert.equal((await fetch(origin,'/api/catalog','HEAD')).status,405);
assert.equal(nativeCalls,1);
let r=await fetch(alias,'/categorias/massas?x=1');assert.equal(r.status,308);assert.equal(r.headers.get('location'),origin+'/categorias/massas?x=1');
assert.equal((await fetch(origin,'/local')).headers.get('location'),origin+'/');
const count=assetCalls;
for(const base of ['https://evil.invalid','http://opanquecao.com.br','https://opanquecao.com.br.evil.invalid'])assert.equal((await fetch(base,'/')).status,403);
for(const path of ['/api/order','/api/whatsapp-intent','/api/backoffice','/api/customer-account','/api/telegram-approval','/api/store-status','/api/order-config']){
 assert.equal((await fetch(origin,path)).status,503);assert.equal((await fetch(origin,path,'POST')).status,503);
}
assert.equal((await fetch(alias,'/api/order','POST')).status,503);
assert.equal((await fetch(origin,'/api/unknown')).status,404);
for(const path of ['/docs/private.md','/core/engine.blood','/_headers','/wrangler.json','/missing'])assert.equal((await fetch(origin,path)).status,404);
for(const path of ['//evil.invalid','/backoffice%2findex.html','/backoffice%252findex.html'])assert.equal((await fetch(origin,path)).status,400);
for(const bindings of [{...env,XTL_RELEASE_STAGE:'production'},{...env,XTL_HML_ACCESS_SECRET:'fixture'},{...env,DATABASE_URL:'fixture'},{...env,XTL_NOTIFY_ENABLED:'false'},{...env,XTL_PUBLIC_ORIGIN:alias},{XTL_RELEASE_STAGE:'candidate-readonly-v1'}])
 assert.equal((await fetch(origin,'/','GET',bindings)).status,503);
assert.equal(assetCalls,count);assert.equal(nativeCalls,1);
assert.throws(()=>createCandidateHandler({policy,paths:[...paths,'/.env'],nativeCatalog:async()=>{}}));
assert.throws(()=>createCandidateHandler({policy,paths:[...paths,'/index.html'],nativeCatalog:async()=>{}}));
console.log('PASS read-only candidate origin, alias, asset manifest, private headers, credential denial, native catalog and mutation denial');
