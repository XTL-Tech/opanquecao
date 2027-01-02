import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {Miniflare,convertV4MiniflareOptions} from 'miniflare';
const [bundle,assets]=process.argv.slice(2);
const modules=fs.readdirSync(bundle).filter(n=>/\.m?js$/.test(n));assert.equal(modules.length,1);
const wasm=fs.readdirSync(bundle).filter(n=>n.endsWith('.wasm'));assert.equal(wasm.length,1);
const config={modules:[{type:'ESModule',path:path.join(bundle,modules[0])},{type:'CompiledWasm',path:path.join(bundle,wasm[0])}],modulesRoot:bundle,
 compatibilityDate:'2026-12-19',compatibilityFlags:['nodejs_compat'],
 bindings:{XTL_RELEASE_STAGE:'candidate-readonly-v1',XTL_PUBLIC_ORIGIN:'https://opanquecao.com.br'},
 assets:{directory:assets,binding:'ASSETS',run_worker_first:true,routerConfig:{has_user_worker:true},assetConfig:{html_handling:'none',not_found_handling:'none'}}};
const mf=new Miniflare(convertV4MiniflareOptions({name:'candidate-offline',...config}));
const base='https://opanquecao.com.br',alias='https://diskpanquecao.com.br';
const call=(p,method='GET',origin=base)=>mf.dispatchFetch(origin+p,{method,redirect:'manual',headers:{cookie:'fixture=never-propagate',authorization:'Basic Zml4dHVyZQ=='}});
try{
 for(const [url,file] of [['/','index.html'],['/backoffice','backoffice/index.html'],['/backoffice/','backoffice/index.html'],['/minha-conta','minha-conta.html'],['/categorias/massas','categorias/massas.html'],['/cart.mjs','cart.mjs'],['/robots.txt','robots.txt']]){
   const r=await call(url);if(r.status!==200)console.error(url,r.status,await r.clone().text());assert.equal(r.status,200,url);
   assert.deepEqual(Buffer.from(await r.arrayBuffer()),fs.readFileSync(path.join(assets,file)),url);
   assert.match(r.headers.get('x-robots-tag')||'',/noindex/);assert.match(r.headers.get('cache-control')||'',/no-store/);
   if(file.endsWith('.html'))assert.match(r.headers.get('content-security-policy')||'',/frame-ancestors 'none'/);
   assert.equal(r.headers.get('set-cookie'),null);
 }
 const head=await call('/','HEAD');assert.equal(head.status,200);assert.equal(await head.text(),'');
 const c=await call('/api/catalog');assert.equal(c.status,200);
 const expected=JSON.parse(fs.readFileSync(path.join(assets,'cardapio.json'),'utf8'));
 for(const category of expected.categorias)category.itens=category.itens.filter(item=>item.available!==false);
 const actual=await c.json();assert.equal(actual.categorias.length,12);assert.deepEqual(actual,expected);
 const files=fs.readdirSync(assets,{recursive:true,withFileTypes:true}).filter(e=>e.isFile()).map(e=>path.join(e.parentPath,e.name));
 for(let i=0;i<files.length;i+=8)await Promise.all(files.slice(i,i+8).map(async file=>{
   const relative=path.relative(assets,file),r=await call('/'+relative);
   assert.equal(r.status,200,relative);assert.deepEqual(Buffer.from(await r.arrayBuffer()),fs.readFileSync(file),relative);
 }));
 console.log('Exact static resource bytes:',files.length);
 const a=await call('/categorias/massas?x=1','GET',alias);assert.equal(a.status,308);assert.equal(a.headers.get('location'),base+'/categorias/massas?x=1');
 for(const endpoint of ['/api/order','/api/backoffice','/api/whatsapp-intent','/api/telegram-approval','/api/order-config','/api/store-status','/api/customer-account']){
   assert.equal((await call(endpoint)).status,503,endpoint);assert.equal((await call(endpoint,'POST')).status,503,endpoint);
 }
 for(const endpoint of ['/api/unknown','/.env','/wrangler.json','/public-header-policy.json'])assert.equal((await call(endpoint)).status,404,endpoint);
 assert.equal((await call('/','GET','https://evil.invalid')).status,403);
 console.log('PASS offline Worker runtime: exact public assets, Rust catalog, alias, noindex, no writes, no private code');
}finally{await mf.dispose();}

// In a second isolated runtime, an unexpected credential name closes even the homepage.
const blocked=new Miniflare(convertV4MiniflareOptions({name:'candidate-invalid',...config,bindings:{...config.bindings,DATABASE_URL:'never-a-real-credential'}}));
try{assert.equal((await blocked.dispatchFetch(base+'/')).status,503);assert.equal((await blocked.dispatchFetch(base+'/api/catalog')).status,503);}
finally{await blocked.dispose();}
console.log('PASS runtime rejects extra secret binding before public/catalog access');
