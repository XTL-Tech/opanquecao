'use strict';
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto');
const t=require('../lib/treasury'),c=require('../lib/backoffice-core');
const row=(kind,due_on,amount,description=kind)=>({kind,due_on,remaining_cents:amount,remaining_principal:amount,description});
const today='2026-12-14',snap={amount_cents:10000,reserve_cents:3000};
let r=t.compute([row('loan','2026-12-13',2000),row('receivable','2026-12-13',50000),row('supplier','2026-12-18',9000)],snap,today);
assert.equal(r.payables,11000);assert.equal(r.receivables,50000);assert.equal(r.loanPrincipal,2000);assert.equal(r.overdue,2000);
assert.equal(r.points[1].balanceCents,-1000);assert.ok(r.alerts.some(a=>a.code==='cash_negative'&&a.level==='critical'));
assert.ok(r.alerts.some(a=>a.code==='due_soon'&&a.level==='warning'));
r=t.compute([row('supplier','2026-12-14',8000)],snap,today);
assert.ok(r.alerts.some(a=>a.code==='reserve_low'&&a.level==='warning'));
assert.ok(r.alerts.some(a=>a.code==='due_today'&&a.level==='critical'));
assert.equal(t.compute([],null,today).points.length,0);
assert.equal(t.compute([],snap,today,true).points.length,0);
assert.ok(t.compute([row('supplier',null,1000)],snap,today).alerts.some(a=>a.code==='no_due'));
r=t.compute([row('supplier','2026-12-14',12000),row('receivable','2026-12-14',12000)],snap,today);
assert.equal(r.points[0].balanceCents,10000);assert.equal(r.points[0].minimumCents,-2000);
const sample={cnpj:'12345678000195',kind:'loan',description:'Parcela 1',counterparty:'Banco teste',contractRef:'Teste 1/2',dueOn:c.businessDate(),principalCents:10000,chargesCents:1000};
assert.equal(t.normalize(sample).principal,10000);
assert.throws(()=>t.normalize({...sample,contractRef:''}));
assert.throws(()=>t.normalize({...sample,principalCents:-1}));
(async()=>{
 await assert.rejects(t.list({role:'attendant'},{cnpj:sample.cnpj}),e=>e.status===403);
 if(process.env.CI_PG_URL){
 const url=process.env.CI_PG_URL;assert.match(url,/^postgresql:\/\/ci_test:ci_test@127\.0\.0\.1:5432\/ci_test$/);
 const {Pool}=require('pg'),pool=new Pool({connectionString:url}),driverPath=require.resolve('@neondatabase/serverless');
 require.cache[driverPath]={id:driverPath,filename:driverPath,loaded:true,exports:{neon:()=>({query:async(s,p)=>(await pool.query(s,p)).rows})}};
 Object.assign(process.env,{DATABASE_URL:url,BACKOFFICE_ENABLED:'true',BACKOFFICE_PROVIDER:'neon'});
 try{
 const actor={id:'22222222-2222-4222-8222-222222222222',role:'manager'},b={...sample,id:randomUUID()};
 await t.save(actor,b);await t.save(actor,b);
 await t.snapshot(actor,{id:randomUUID(),cnpj:b.cnpj,amountCents:5000,reserveCents:1000});
 let report=await t.list(actor,{cnpj:b.cnpj});assert.equal(report.payables,11000);assert.ok(report.alerts.some(x=>x.code==='cash_negative'));
 const s={id:randomUUID(),obligationId:b.id,settledOn:c.businessDate(),principalCents:5000,chargesCents:500};
 await t.settle(actor,s);await t.settle(actor,s);
 report=await t.list(actor,{cnpj:b.cnpj});assert.equal(report.payables,5500);assert.equal(report.loanPrincipal,5000);assert.equal(report.stale,true);assert.equal(report.points.length,0);
 await assert.rejects(t.settle(actor,{...s,id:randomUUID(),principalCents:6000}),e=>e.status===409);
 await assert.rejects(t.voidRecord(actor,{id:b.id,reason:'Teste de correção'}),e=>e.status===409);
 const other={...sample,id:randomUUID(),cnpj:'11222333000181',kind:'receivable'};await t.save(actor,other);
 assert.equal((await t.list(actor,{cnpj:other.cnpj})).receivables,11000);
 assert.equal((await t.list(actor,{cnpj:b.cnpj})).receivables,0);
 await t.voidRecord(actor,{id:other.id,reason:'Teste de correção'});
 assert.equal((await t.list(actor,{cnpj:other.cnpj})).receivables,0);
 }finally{await pool.end();}
 }
 console.log('PASS: treasury projection, alerts, partial settlements, idempotency and company scope');
})().catch(e=>{console.error(e);process.exitCode=1;});
