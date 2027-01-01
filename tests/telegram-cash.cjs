'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon');
const cash=require('../lib/telegram-cash');
const date='2027-01-01';
const sample={date,received_orders:2,cancelled:0,delivered:0,open_orders:2,unpaid:2,unknown_fee:0,unpaid_cents:5000,payments:0,paid_cancelled:0,paid_total:0,cash:0,pix:0,credit:0,debit:0,other:0,unclassified:0,settled_orders:0,settled_total:0,late_payments:0,undated_payments:0,excluded_payments:0};
(async()=>{
 assert.throws(()=>cash.render({date}));
 assert.throws(()=>cash.render({...sample,paid_total:null}));
 assert.throws(()=>cash.render({...sample,paid_total:100}));
 assert.throws(()=>cash.render({...sample,cash:'foo'}));
 assert.match(cash.render(sample),/Nenhum pagamento confirmado/);
 assert.match(cash.render(sample),/2 pedido\(s\) sem pagamento confirmado/);
 assert.match(cash.render(sample),/R\$\s*50,00/);
 assert.match(cash.render(sample),/Não compõe o caixa/);
 assert.match(cash.render({...sample,payments:1,cash:'500',paid_total:'500'}),/5,00/);
 assert.match(cash.render({...sample,late_payments:1,undated_payments:1,excluded_payments:1}),/fora desta data/);
 assert.equal(cash.reportDate(new Date('2027-01-02T02:05:00Z')),date);
 assert.equal(cash.reportDate(new Date('2027-01-02T03:00:00Z')),date);
 assert.equal(cash.reportDate(new Date('2027-01-02T02:00:00Z')),date);
 assert.equal(cash.reportDate(new Date('2027-01-02T01:59:59Z')),null);
 assert.equal(cash.reportDate(new Date('2027-01-02T04:00:00Z')),null);
 assert.equal(cash.reportDate(new Date('2027-01-01T02:05:00Z')),'2026-12-31');
 assert.equal(cash.yesterday(new Date('2027-01-01T03:00:00Z')),'2026-12-31');
 assert.equal(require('../vercel.json').crons.find(x=>x.path==='/api/telegram-approval').schedule,'5 2 * * *');
 const originalRun=db.run,originalFetch=global.fetch;
 let claims=0,sends=0;
 try{
  db.run=async sql=>{assert.ok(sql.startsWith('WITH bounds'));return [];};
  global.fetch=async()=>{sends++;throw Error('unexpected');};
  await assert.rejects(cash.nightly({},date));
  assert.equal(sends,0);
  db.run=async sql=>{
   if(sql.startsWith('WITH bounds'))return [sample];
   if(sql.startsWith('SELECT counted_cash'))return [];
   if(sql.startsWith('INSERT INTO dp.telegram_nightly_reports'))return ++claims===1?[{business_date:date}]:[];
   if(sql.startsWith('UPDATE dp.telegram_nightly_reports'))return [];
   throw Error('unexpected query');
  };
  global.fetch=async()=>{sends++;return {ok:true,json:async()=>({ok:true,result:{message_id:1}})};};
  const c={chat:'test',token:'synthetic'};
  assert.deepEqual(await cash.nightly(c,cash.reportDate(new Date('2027-01-02T02:05:00Z'))),{sent:true});
  assert.deepEqual(await cash.nightly(c,cash.reportDate(new Date('2027-01-02T03:00:00Z'))),{skipped:true});
  assert.equal(sends,1);
 }finally{db.run=originalRun;global.fetch=originalFetch;}
 console.log('telegram-cash: invalid aggregate, valid zero, timezone, duplicate and synthetic dispatch passed');
})().catch(e=>{console.error(e);process.exitCode=1;});
