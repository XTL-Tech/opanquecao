import fs from 'node:fs';
import {priceOrder,orderOptions,flavorChoices,extraOptions} from '../order-catalog.mjs';
import {createRequire} from 'node:module';
const require=createRequire(import.meta.url);
const {publicCatalog}=require('../lib/catalog-availability.js');
const catalog=JSON.parse(fs.readFileSync('cardapio.json','utf8'));
const fixtures=[];
for(const cat of catalog.categorias){
 for(const item of cat.itens){
  if(item.available===false)continue;
  for(const option of orderOptions(item)){
   const choices=flavorChoices(catalog,cat.id,item.nome);
   const flavors=choices?[choices[0].options[0],choices[1].options.find(x=>x!==choices[0].options[0])]:[];
   if(flavors.some(x=>!x))throw Error('invalid fixture');
   const extras=extraOptions(item,option.label);
   fixtures.push({category:cat.id,product:item.nome,option:option.label,quantity:2,note:'Teste de preço',flavors,freeExtras:extras.free.slice(0,Math.min(2,extras.limit)),paidExtras:extras.paid.slice(0,1).map(x=>x.label)});
  }
 }
}
const carts=[];
for(let i=0;i<fixtures.length;i+=8)carts.push(fixtures.slice(i,i+8));
if(carts.length<2)throw Error('insufficient catalog coverage');
if(process.argv[2]==='prepare'){
 const input={catalog,carts};
 // Only copied catalog data is changed, to exercise the unavailable-item filter.
 for(const cat of input.catalog.categorias){
  const candidate=cat.itens.find(item=>!fixtures.some(x=>x.category===cat.id&&x.product===item.nome));
  if(candidate)candidate.available=false;
 }
 fs.writeFileSync(process.argv[3],JSON.stringify(input));
 process.exit(0);
}
const input=JSON.parse(fs.readFileSync(process.argv[3],'utf8'));
const n=Number(process.argv[4]||5000);
if(!Number.isInteger(n)||n<1||n>100000)throw Error('iterations');
const outputs={catalog:publicCatalog(input.catalog),carts:input.carts.map(x=>priceOrder(input.catalog,x))};
let sink=0;
const run=(name,fn)=>{for(let i=0;i<1500;i++)sink+=fn(i);const start=process.hrtime.bigint();for(let i=0;i<n;i++)sink+=fn(i);return {ns_per_op:Number(process.hrtime.bigint()-start)/n,iterations:n};};
const metrics={catalog:run('catalog',()=>publicCatalog(input.catalog).categorias.length),price:run('price',i=>priceOrder(input.catalog,input.carts[i%input.carts.length]).reduce((s,x)=>s+x.cents*x.quantity,0))};
console.log(JSON.stringify({outputs,metrics,sink}));
