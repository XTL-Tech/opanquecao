'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const c=require('../lib/backoffice-core'),purchases=require('../lib/ingredient-purchases'),costs=require('../lib/operating-costs');
const today=c.businessDate(),base={name:'Mussarela',supplier:'Fornecedor de teste',unit:'kg',quantity:'5',totalCents:15000,date:today};
assert.equal(purchases.normalize(base).quantityBase,5000);
assert.equal(purchases.normalize({...base,unit:'g',quantity:'5000'}).quantityBase,5000);
assert.deepEqual(purchases.refs(15000,5000,'g'),{hundred:300,fiveHundred:1500,thousand:3000});
assert.deepEqual(purchases.refs(1000,3000,'ml'),{hundred:33,fiveHundred:167,thousand:333});
assert.deepEqual(purchases.refs(1200,12,'un'),{one:100});
assert.equal(purchases.normalize({...base,quantity:'0,125'}).quantityBase,125);
for(const bad of [{quantity:'0'},{quantity:'-1'},{unit:'__proto__'},{totalCents:0},{unit:'un',quantity:'1,5'},{date:'2099-01-01'}])assert.throws(()=>purchases.normalize({...base,...bad}));
const expense={category:'water',date:today,description:'Água',amountCents:10000,paymentStatus:'pending',dueOn:today};
assert.equal(costs.normalize(expense).paymentStatus,'pending');
assert.equal(costs.normalize({...expense,category:'lost_sale',paymentStatus:'paid',paidOn:today}).paymentStatus,'not_applicable');
assert.equal(costs.normalize({...expense,category:'theft'}).paidOn,null);
assert.throws(()=>costs.normalize({...expense,category:'unknown'}));
assert.throws(()=>costs.normalize({...expense,paymentStatus:'paid'}));
(async()=>{
 await assert.rejects(purchases.list({role:'attendant'}),e=>e.status===403);
 await assert.rejects(costs.list({role:'kitchen'}),e=>e.status===403);
 if(process.env.CI_PG_URL){
  const url=process.env.CI_PG_URL;assert.match(url,/^postgresql:\/\/ci_test:ci_test@127\.0\.0\.1:5432\/ci_test$/);
  const {Pool}=require('pg'),pool=new Pool({connectionString:url});
  const driverPath=require.resolve('@neondatabase/serverless');
  require.cache[driverPath]={id:driverPath,filename:driverPath,loaded:true,exports:{neon:()=>({query:async(s,p)=>(await pool.query(s,p)).rows})}};
  Object.assign(process.env,{DATABASE_URL:url,BACKOFFICE_ENABLED:'true',BACKOFFICE_PROVIDER:'neon'});
  try{
   const actor={id:'22222222-2222-4222-8222-222222222222',role:'manager'};
   const purchase={...base,id:randomUUID()};
   const [a,b]=await Promise.all([purchases.save(actor,purchase),purchases.save(actor,purchase)]);
   assert.equal(a.purchase.id,b.purchase.id);
   assert.equal((await purchases.list(actor)).total_cents,'15000');
   await assert.rejects(purchases.save(actor,{...purchase,totalCents:16000}),e=>e.status===409);
   await purchases.voidPurchase(actor,{id:purchase.id,reason:'Correção de teste'});
   assert.equal((await purchases.list(actor)).total_cents,'0');
   const e={...expense,id:randomUUID()};await costs.save(actor,e);await costs.save(actor,e);
   await costs.save(actor,{...expense,id:randomUUID(),category:'waste',amountCents:2000});
   await costs.save(actor,{...expense,id:randomUUID(),category:'lost_sale',amountCents:5000});
   const report=await costs.list(actor);
   assert.equal(report.expenses_cents,'10000');assert.equal(report.losses_cents,'2000');assert.equal(report.lost_sales_cents,'5000');
   await costs.pay(actor,{id:e.id,paidOn:today});
   assert.equal((await costs.list(actor)).rows.find(x=>x.id===e.id).payment_status,'paid');
   await costs.voidRecord(actor,{id:e.id,reason:'Correção de teste'});
   assert.equal((await costs.list(actor)).expenses_cents,'0');
  }finally{await pool.end();}
 }
 console.log('PASS: normalização, custos de referência, autorização e segregação de despesas/perdas');
})().catch(e=>{console.error(e);process.exitCode=1;});
