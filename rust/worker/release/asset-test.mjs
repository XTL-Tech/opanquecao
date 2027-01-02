import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {compileAssetPolicy,headersFor} from './asset-policy.mjs';
const [out,pristine,sourcePath]=process.argv.slice(2);
const source=JSON.parse(fs.readFileSync(sourcePath,'utf8'));
const document=JSON.parse(fs.readFileSync(path.join(out,'public-header-policy.json')));
assert.equal(document.version,1);
assert.deepEqual(JSON.parse(JSON.stringify(compileAssetPolicy(source))),document.policy);
const publicDir=path.join(out,'public');
const read=p=>fs.readFileSync(path.join(publicDir,p),'utf8');
assert.doesNotMatch(read('index.html'),/HOMOLOGAÇÃO • teste|Nada será enviado à loja|Cliente de teste/);
assert.doesNotMatch(read('cart.mjs'),/hmlGuestCheckout|Observação fictícia/);
assert.equal(read('cart.mjs'),fs.readFileSync(path.join(pristine,'cart.mjs'),'utf8'));
assert.match(read('index.html'),/https:\/\/opanquecao\.com\.br\//);
assert.match(read('index.html'),/img\/cardapio-small/);
assert.equal(read('robots.txt'),fs.readFileSync(path.join(pristine,'robots.txt'),'utf8'));
assert.equal(read('sitemap.xml'),fs.readFileSync(path.join(pristine,'sitemap.xml'),'utf8'));
for(const item of ['_headers','_redirects','api','lib','tests','rust','neon','.env','.dev.vars','wrangler.json','baseline','public-header-policy.json'])
  assert.ok(!fs.existsSync(path.join(publicDir,item)),item);
for(const item of ['backoffice/index.html','anuncios/index.html','privacidade.html','termos.html','minha-conta.html','img/cardapio-small/c02-p01.webp'])
  assert.ok(fs.statSync(path.join(publicDir,item)).size>0,item);
const policy=document.policy;
for(const url of ['/', '/categorias/panquecas.html', '/robots.txt']){
 const h=headersFor(url,policy);
 assert.equal(h.get('x-robots-tag'),null);
 assert.equal(h.get('x-frame-options'),'DENY');
 assert.match(h.get('content-security-policy'),/frame-ancestors 'none'/);
}
for(const url of ['/backoffice','/backoffice/','/backoffice/index.html','/minha-conta','/minha-conta.html','/api/backoffice','/api/customer-account']){
 const h=headersFor(url,policy);
 assert.match(h.get('cache-control'),/no-store/);
 assert.match(h.get('x-robots-tag'),/noindex/);
}
assert.doesNotMatch(headersFor('/backoffice/',policy).get('content-security-policy'),/unsafe-inline/);
assert.match(headersFor('/',policy).get('content-security-policy'),/challenges.cloudflare.com/);
assert.match(headersFor('/img/x.webp',policy).get('cache-control'),/86400/);
assert.match(headersFor('/cardapio.json',policy).get('cache-control'),/30/);
for(const url of ['/backoffice%2findex.html','/backoffice%2e','/backoffice?x=1'])assert.throws(()=>headersFor(url,policy));
assert.throws(()=>compileAssetPolicy({...source,headers:[...source.headers,source.headers[0]]}));
const broken=structuredClone(source);broken.headers[0].headers[0].value='bad\nheader';
assert.throws(()=>compileAssetPolicy(broken));
console.log('PASS public asset candidate: no HML decoration, exact checkout/SEO baseline, scoped headers, and no server code.');
