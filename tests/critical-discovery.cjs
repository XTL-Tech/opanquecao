'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8');
for(const [path,media] of [['/img/cardapio-lite/c02-p15.webp','(max-width: 600px)'],['/img/cardapio/c02-p15.webp','(width > 600px)']]){
 assert.ok(html.includes('rel="preload" as="image" type="image/webp" href="'+path+'" media="'+media+'" fetchpriority="high"'));
 assert.ok(fs.existsSync('.'+path));
}
for(const path of ['/gourmet.css','/local-order.css']){
 const preload=html.indexOf('rel="preload" as="style" href="'+path+'"');
 const sheet=html.indexOf('rel="stylesheet" href="'+path+'"');
 assert.ok(preload>=0&&preload<sheet);
}
assert.ok(html.indexOf('href="/img/cardapio-lite/c02-p15.webp"')<html.indexOf('<script type="application/ld+json">'));
console.log('PASS early responsive discovery and preserved CSS application order');
