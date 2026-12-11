'use strict';
const assert=require('node:assert/strict'),fs=require('node:fs');
const html=fs.readFileSync('index.html','utf8'),slider=fs.readFileSync('gourmet-slider.js','utf8');
assert.match(html,/id="heroMobileSource" media="\(max-width: 600px\)" srcset="\/img\/cardapio-lite\/c02-p15.webp"/);
assert.match(html,/<img src="\/img\/cardapio\/c02-p15.webp"/);
assert.match(slider,/mobile\.setAttribute\('srcset',lite\)/);
let sum=0;
for(const m of slider.matchAll(/image:'\/img\/cardapio\/([^']+)'/g)){
 const file=m[1],orig=fs.statSync('img/cardapio/'+file).size,lite=fs.statSync('img/cardapio-lite/'+file).size;
 assert.ok(lite<orig*0.3);sum+=lite;
}
assert.ok(sum>0&&sum<120000);
for(const [dir,name] of [['5/5f','Nova_Hartz.jpg'],['1/1c','Cascata_de_Arroio_da_Bica.jpg']]){
 assert.ok(html.includes('https://upload.wikimedia.org/wikipedia/commons/thumb/'+dir+'/'+name+'/330px-'+name));
 assert.ok(html.includes('https://commons.wikimedia.org/wiki/File:'+name));
}
assert.ok(html.includes('creativecommons.org/licenses/by-sa/4.0/'));assert.ok(html.includes('creativecommons.org/licenses/by-sa/3.0/'));
console.log('PASS mobile hero byte budget and preserved credits');
