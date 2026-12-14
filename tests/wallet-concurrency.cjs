'use strict';
// Test real concurrent sessions in disposable CI only. Committed fixtures die with container.
const assert=require('node:assert/strict'),{randomUUID}=require('node:crypto'),{Client}=require('pg');
if(process.env.PGHOST!=='localhost'||process.env.PGDATABASE!=='club_journey_test'||process.env.CI!=='true')throw Error('Disposable CI database required');
const subject='concurrent-wallet-owner',customer=randomUUID(),source=randomUUID(),o1=randomUUID(),o2=randomUUID(),r1=randomUUID(),r2=randomUUID();
const c=new Client(),a=new Client(),b=new Client();
async function reserve(db,o,r){return (await db.query('SELECT dp.wallet_reserve($1,$2,$3,$4) AS id',[subject,o,r,400])).rows[0].id;}
(async()=>{
 await Promise.all([c.connect(),a.connect(),b.connect()]);
 try{
  await c.query("INSERT INTO dp.customer_accounts(subject,name,phone,cpf_hash,cpf_last2) VALUES($1,'Conta concorrente','51999999997',repeat('e',64),'77')",[subject]);
  await c.query('INSERT INTO dp.customers(id,name,account_subject) VALUES($1,$2,$3)',[customer,'Conta concorrente',subject]);
  await c.query("UPDATE dp.wallet_policy SET issuance_enabled=true,redemption_enabled=true,starts_at=now()-interval '1 minute' WHERE id='panquecoins'");
  for(const [id,ref,paid] of [[source,'C0000001',true],[o1,'C0000002',false],[o2,'C0000003',false]])await c.query("INSERT INTO dp.orders(request_id,ref_code,customer_id,status,items,fulfillment,subtotal_cents,payment_status,payment_method,settled_business_date,payload_sha256,account_subject) VALUES($1,$2,$3,$4,'[{\"category\":\"panquecas-doces\",\"cents\":10000,\"quantity\":1}]','{\"type\":\"pickup\"}',10000,$5,$6,CASE WHEN $5='paid' THEN (now() AT TIME ZONE 'America/Sao_Paulo')::date END,repeat('a',64),$7)",[id,ref,customer,paid?'delivered':'accepted',paid?'paid':'pending',paid?'pix':null,subject]);
  assert.ok((await c.query('SELECT dp.wallet_credit_order($1) AS id',[source])).rows[0].id);
  // Hold account lock open in A while B is blocked. No sleep-based timing assumption:
  // inspect PostgreSQL lock state before committing.
  await a.query('BEGIN');assert.equal(await reserve(a,o1,r1),r1);
  await b.query("SET statement_timeout='10s'");
  const pid=(await b.query('SELECT pg_backend_pid() AS pid')).rows[0].pid;
  const competing=reserve(b,o2,r2);let waiting=false;
  for(let i=0;i<100;i++){const x=(await c.query("SELECT wait_event_type,wait_event FROM pg_stat_activity WHERE pid=$1",[pid])).rows[0];if(x?.wait_event_type==='Lock'&&x.wait_event==='advisory'){waiting=true;break;}await new Promise(r=>setTimeout(r,20));}
  assert.ok(waiting,'second transaction did not wait on account lock');
  await a.query('COMMIT');assert.equal(await competing,null);
  const total=(await c.query('SELECT * FROM dp.wallet_totals($1)',[subject])).rows[0];assert.equal(total.held,'400');assert.equal(total.available,'100');
  await c.query("UPDATE dp.orders SET status='delivered',payment_status='paid',payment_method='cash' WHERE request_id=$1",[o1]);
  const out=await Promise.all([a.query('SELECT dp.wallet_capture($1,$2) AS ok',[subject,r1]),b.query('SELECT dp.wallet_release($1,$2) AS ok',[subject,r1])]);
  assert.equal(out.filter(x=>x.rows[0].ok).length,1);
  assert.equal((await c.query('SELECT count(*)::int AS n FROM dp.wallet_reservation_events WHERE reservation_id=$1',[r1])).rows[0].n,1);
  console.log('PASS concurrent wallet: competing reservations serialized, no overspend, capture versus release has one winner');
 }finally{await a.query('ROLLBACK').catch(()=>{});await Promise.allSettled([c.end(),a.end(),b.end()]);}
})().catch(e=>{console.error(e);process.exitCode=1});
