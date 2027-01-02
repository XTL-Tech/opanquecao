import fs from 'node:fs';
import {PGlite} from '@electric-sql/pglite';
import {plan,management,telegram,root} from './verify-commercial-core-plan.mjs';
// This script constructs PGlite in memory. It does not accept database URLs.
if(process.argv.length!==3)throw Error('Pass the privately captured schema metadata JSON path only');
const data=JSON.parse(fs.readFileSync(process.argv[2],'utf8'));
const meta=data.other[0].metadata;
const q=v=>'"'+v.replaceAll('"','""')+'"';
const tbl=v=>'dp.'+q(v);
const db=new PGlite();await db.waitReady;
async function run(label,sql){try{await db.exec(sql)}catch(e){console.error('DDL BLOCKED',label,e.message);throw e;}}
try{
 await run('schema','CREATE SCHEMA dp;');
 for(const t of data.tables){
  const cols=t.columns.map(c=>q(c.name)+' '+c.type+
    (c.identity?' GENERATED '+(c.identity==='a'?'ALWAYS':'BY DEFAULT')+' AS IDENTITY':c.generated?' GENERATED ALWAYS AS ('+c.default+') STORED':c.default!==null?' DEFAULT '+c.default:'')+
    (c.notnull?' NOT NULL':''));
  await run('table '+t.name,'CREATE TABLE '+tbl(t.name)+' ('+cols.join(',')+');');
 }
 for(const f of meta.functions)await run('function '+f.name,f.ddl+';');
 for(const c of data.constraints.filter(x=>x.kind!=='f'))await run('constraint '+c.name,'ALTER TABLE '+tbl(c.table_name)+' ADD CONSTRAINT '+q(c.name)+' '+c.ddl+';');
 for(const i of data.indexes)await run('index '+i.name,i.ddl+';');
 for(const c of data.constraints.filter(x=>x.kind==='f'))await run('FK '+c.name,'ALTER TABLE '+tbl(c.table_name)+' ADD CONSTRAINT '+q(c.name)+' '+c.ddl+';');
 for(const v of meta.views??[])await run('view '+v.name,'CREATE VIEW '+tbl(v.name)+' AS '+v.ddl);
 for(const t of meta.triggers??[])await run('trigger '+t.name,t.ddl+';');
 const r=await db.query("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='dp'");
 const view=await db.query("SELECT count(*)::int AS n FROM information_schema.columns WHERE table_schema='dp' AND table_name='reporting_orders' AND column_name='comanda_id'");
 if(r.rows[0].n!==plan.expected.baseTableCount||view.rows[0].n!==1)throw Error('Structure mismatch');
 console.log('PASS reconstructed',r.rows[0].n,'empty production-shape tables and original reporting_orders comanda_id');
 const empty=await db.query('SELECT (SELECT count(*) FROM dp.orders)::int AS orders,(SELECT count(*) FROM dp.customers)::int AS customers');
 if(empty.rows[0].orders!==0||empty.rows[0].customers!==0)throw Error('unexpected records');
 console.log('No production records copied');
 // The fixture has no data or external connection, and never applies to Neon.
 {
   const before=await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='dp' AND table_type='BASE TABLE' ORDER BY table_name");
   for(const f of plan.migrations)await run(f.path,fs.readFileSync(root+'/'+f.path,'utf8'));
   await run('explicit grants',plan.additionalGrants.join('\n'));
   const after=await db.query("SELECT table_name FROM information_schema.tables WHERE table_schema='dp' AND table_type='BASE TABLE' ORDER BY table_name");
   const prior=new Set(before.rows.map(r=>r.table_name));
   const added=after.rows.map(r=>r.table_name).filter(name=>!prior.has(name));
   if(JSON.stringify(added)!==JSON.stringify(plan.expected.addedDpTables))throw Error('Unexpected additional database structures');
   const changed=await db.query("SELECT (SELECT count(*) FROM pg_tables WHERE schemaname='dp')::int AS tables,(SELECT count(*) FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname LIKE 'xtl_%')::int AS functions,(SELECT count(*) FROM information_schema.columns WHERE table_schema='dp' AND table_name='reporting_orders' AND column_name='comanda_id')::int AS retained");
   if(changed.rows[0].functions!==plan.expected.addedXtlFunctions||changed.rows[0].retained!==1)throw Error('Unexpected function count or reporting-view loss');
   console.log('After scoped candidate:',changed.rows[0]);
   const assert=(await import('node:assert/strict')).default;
   const query=async(sql,params=[])=>db.query(sql,params);
   const check=async(sql,params=[])=>{const r=await query(sql,params);return r.rows[0]};
   async function as(role,action){await db.exec('SET ROLE '+role);try{return await action()}finally{await db.exec('RESET ROLE')}}
   await run('synthetic configuration',`
      INSERT INTO dp.staff(user_id,email,role) VALUES('fixture','fixture@example.test','manager');
      INSERT INTO dp.catalog(id,data) VALUES('opanquecao','{"categorias":[{"id":"bebidas","itens":[{"nome":"Suco","preco":"R$ 10,50"}]}]}');
      INSERT INTO dp.store_operations(restaurant_id,accepting_orders,weekly_schedule,manual_state,manual_override_until,updated_by)
      VALUES('opanquecao',true,'{"0":[],"1":[],"2":[],"3":[],"4":[],"5":[],"6":[]}','open',now()+interval '1 hour','fixture');
      CREATE ROLE opq_prod_checkout_api NOLOGIN IN ROLE xtl_checkout_access;
      CREATE ROLE opq_prod_account_api NOLOGIN IN ROLE xtl_account_access,xtl_customer_read_access;
      CREATE ROLE opq_prod_delivery_api NOLOGIN IN ROLE xtl_delivery_access;
      CREATE ROLE opq_prod_notify_api NOLOGIN IN ROLE xtl_notify_access;
   `);
   const subject='subject-fixture-synthetic',requestId='aabb1122-1111-4111-8111-111111111111',tableId='aabb2233-1111-4111-8111-111111111111';
   const hash='a'.repeat(64),items=JSON.stringify([{name:'Suco',quantity:1,unit_cents:1050}]);
   await as('opq_prod_account_api',async()=>{
     assert.equal((await check('SELECT xtl_account.otp_reserve($1) AS ok',[hash])).ok,true);
     assert.equal((await check('SELECT xtl_account.otp_reserve($1) AS ok',[hash])).ok,false);
     const saved=(await check("SELECT xtl_account.save_profile($1,'Pessoa Ficticia','51900000011',$2,'11',NULL,false,true,false) AS saved",[subject,hash])).saved;
     assert.equal(saved.name,'Pessoa Ficticia');assert.equal(saved.hasCpf,true);assert.equal(saved.cpfLast2,'11');
     const address=(await check("SELECT xtl_account.address($1,NULL,NULL,'Casa',$2::jsonb,false) AS saved",[subject,JSON.stringify({city:'Nova Hartz',street:'Rua Ficticia',number:'1'})])).saved;
     assert.ok(address.id);assert.equal(address.revision,1);
     const read=(await check('SELECT xtl_customer_read.addresses($1,NULL) AS data',[subject])).data;
     assert.equal(read.addresses.length,1);
     await assert.rejects(query('SELECT * FROM dp.customer_accounts'),e=>e.code==='42501');
     await assert.rejects(query('SELECT xtl_checkout.lock_sources()'),e=>e.code==='42501');
   });
   await as('opq_prod_checkout_api',async()=>{
     assert.equal((await check('SELECT xtl_checkout.lock_sources() AS ok')).ok,true);
     const cid=(await check("SELECT xtl_checkout.phone_customer('Pessoa Ficticia','51900000012')::text AS id")).id;
     assert.ok(cid);
     await query(`INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone) VALUES($1,'AABB1122',$2,'site','awaiting_acceptance','pending',$3::jsonb,'{"type":"pickup"}','',1050,NULL,$4,NULL,'Pessoa Ficticia','51900000012')`,[requestId,cid,items,hash]);
     await query("INSERT INTO dp.order_events(request_id,actor_id,next_status,next_payment) VALUES($1,NULL,'awaiting_acceptance','pending')",[requestId]);
     await query("INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES($1,'order_registered')",[requestId]);
     const replay=await check('SELECT payload_sha256,ref_code FROM xtl_checkout.replay($1)',[requestId]);assert.equal(replay.payload_sha256,hash);assert.equal(replay.ref_code,'AABB1122');
     assert.equal((await check("SELECT xtl_checkout.insert_account_order($1,$2,'Pessoa Ficticia','51900000011',$3::jsonb,'',1050,$4) AS ok",[tableId,subject,items,hash])).ok,true);
     assert.equal((await check("SELECT xtl_checkout.insert_account_order($1,$2,'Pessoa Ficticia','51900000011',$3::jsonb,'',1050,$4) AS ok",[tableId,subject,items,hash])).ok,false);
     await assert.rejects(query('SELECT contact_phone FROM dp.orders'),e=>e.code==='42501');
     await assert.rejects(query("UPDATE dp.orders SET status='delivered' WHERE request_id=$1",[requestId]),e=>e.code==='42501');
     await assert.rejects(query('SELECT xtl_account.profile($1,true,false)',[subject]),e=>e.code==='42501');
   });
   await as('opq_prod_delivery_api',async()=>{
     assert.equal((await check('SELECT xtl_delivery.status_for($1) AS status',[requestId])).status,'awaiting_acceptance');
     await assert.rejects(query('SELECT * FROM dp.orders'),e=>e.code==='42501');
   });
   await as('opq_prod_notify_api',async()=>{
     const claimed=await check('SELECT request_id::text AS id,subtotal_cents FROM xtl_notify.claim_order()');
     assert.equal(claimed.id,requestId);assert.equal(claimed.subtotal_cents,1050);
     assert.equal((await check("SELECT xtl_notify.finish_order($1,'sent') AS ok",[requestId])).ok,true);
     assert.equal((await check("SELECT xtl_notify.finish_order($1,'sent') AS ok",[requestId])).ok,false);
     await assert.rejects(query('SELECT * FROM dp.customers'),e=>e.code==='42501');
   });
   assert.equal((await check("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname LIKE 'xtl_%' AND has_function_privilege('public',p.oid,'EXECUTE')")).n,0);
   const final=await check("SELECT (SELECT count(*) FROM dp.orders)::int AS orders,(SELECT count(*) FROM dp.comandas)::int AS tabs,(SELECT count(*) FROM dp.xtl_order_outbox WHERE state='sent')::int AS sent");
   assert.deepEqual(final,{orders:2,tabs:1,sent:1});
   console.log('PASS synthetic checkout/account/CPF table/receipt queue/role denials, no external messages',final);
   // Phase B: management functions, still in the same empty-schema rehearsal.
   for(const f of management.migrations)await run('management '+f.path,fs.readFileSync(root+'/'+f.path,'utf8'));
   assert.equal((await check("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='dp'")).n,37);
   assert.equal((await check("SELECT count(*)::int AS n FROM pg_tables WHERE schemaname='xtl_panel_customer' AND tablename='events'")).n,1);
   const routines=await query(`SELECT n.nspname AS schema,p.proname AS name,oidvectortypes(p.proargtypes) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname LIKE 'xtl_panel_%' OR n.nspname='xtl_staff_auth' ORDER BY n.nspname,p.proname`);
   const observed=routines.rows.map(f=>f.schema+'.'+f.name+'('+f.args.replaceAll(' ','')+')').sort();
   assert.deepEqual(observed,management.roles.map(f=>f.schema+'.'+f.function+'('+f.args+')').sort());
   for(const fn of management.roles){
     const role=fn.role;
     await run('role '+role,`CREATE ROLE ${role} NOLOGIN; GRANT USAGE ON SCHEMA ${fn.schema} TO ${role}; GRANT EXECUTE ON FUNCTION ${fn.schema}.${fn.function}(${fn.args}) TO ${role};`);
     const grant=(await check(`SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE (n.nspname LIKE 'xtl_panel_%' OR n.nspname='xtl_staff_auth') AND has_function_privilege($1,p.oid,'EXECUTE')`,[role])).n;
     assert.equal(grant,1,role);
     await as(role,async()=>{await assert.rejects(query('SELECT * FROM dp.orders'),e=>e.code==='42501')});
   }
   for(const profile of management.readRoles){
     await run('read role '+profile.role,`CREATE ROLE ${profile.role} NOLOGIN; GRANT USAGE ON SCHEMA dp TO ${profile.role};`);
     for(const [table,columns] of Object.entries(profile.tables))await run('read grant '+table,`GRANT SELECT(${columns.join(',')}) ON dp.${table} TO ${profile.role};`);
   }
   await as('opq_prod_staff_session_api',async()=>{
     assert.equal((await check("SELECT email,role FROM dp.staff WHERE user_id='fixture' AND active")).role,'manager');
     await assert.rejects(query('SELECT otp_requested_at FROM dp.staff'),e=>e.code==='42501');
     await assert.rejects(query('SELECT * FROM dp.orders'),e=>e.code==='42501');
   });
   await as('opq_prod_public_read_api',async()=>{
     assert.equal((await check("SELECT id FROM dp.catalog WHERE id='opanquecao'")).id,'opanquecao');
     assert.equal((await check("SELECT restaurant_id,accepting_orders FROM dp.store_operations WHERE restaurant_id='opanquecao'")).accepting_orders,true);
     await assert.rejects(query('SELECT * FROM dp.customers'),e=>e.code==='42501');
     await assert.rejects(query('UPDATE dp.catalog SET data=data'),e=>e.code==='42501');
   });
   await as('opq_prod_staff_auth_api',async()=>{
     assert.equal((await check("SELECT xtl_staff_auth.claim_otp('fixture@example.test') AS ok")).ok,true);
     assert.equal((await check("SELECT xtl_staff_auth.claim_otp('fixture@example.test') AS ok")).ok,false);
     assert.equal((await check("SELECT xtl_staff_auth.claim_otp('unknown@example.test') AS ok")).ok,false);
   });
   const status=async(actor,next,confirm=false,prev=null)=>as('opq_prod_panel_status_api',async()=>{
     return (await check("SELECT xtl_panel_status.transition($1,'fixture@example.test',$2,$3,$4,$5,NULL) AS result",[actor,requestId,next,confirm,prev])).result.status;
   });
   assert.equal(await status('wrong','accepted'),403);
   assert.equal(await status('fixture','preparing'),400);
   assert.equal(await status('fixture','accepted'),200);
   assert.equal(await status('fixture','preparing',true,'awaiting_acceptance'),409);
   await as('opq_prod_panel_paid_api',async()=>{
     const pay=async(received)=>(await check("SELECT xtl_panel_paid.register_received('fixture','fixture@example.test',$1,'cash',$2,false,NULL,NULL) AS result",[requestId,received])).result.status;
     assert.equal(await pay(false),400);assert.equal(await pay(true),200);assert.equal(await pay(true),400);
   });
   assert.equal(await status('fixture','cancelled'),400);
   assert.equal(await status('fixture','preparing'),200);
   assert.equal(await status('fixture','completed'),200);
   assert.equal(await status('fixture','delivered'),200);
   await as('opq_prod_panel_dashboard_api',async()=>{
     const d=(await check("SELECT xtl_panel_dashboard.get('fixture','fixture@example.test',true) AS result")).result;
     assert.equal(d.status,200);assert.equal(d.data.cash.orders,1);assert.equal(d.data.cash.total_cents,1050);
     assert.equal(d.data.formalCash.total_cents,1050);
     assert.equal((await check("SELECT xtl_panel_dashboard.get('wrong','fixture@example.test',true) AS result")).result.status,403);
   });
   await as('opq_prod_panel_catalog_api',async()=>{
     const r=(await check("SELECT xtl_panel_catalog.change_item('fixture','fixture@example.test',1,'bebidas','Suco',NULL,NULL,false) AS result")).result;
     assert.equal(r.status,200);
     assert.equal((await check("SELECT xtl_panel_catalog.change_item('fixture','fixture@example.test',1,'bebidas','Suco',NULL,NULL,true) AS result")).result.status,409);
   });
   const config=await as('opq_prod_panel_store_get_api',async()=>(await check("SELECT xtl_panel_store.get('fixture','fixture@example.test') AS result")).result);
   assert.equal(config.status,200);
   await as('opq_prod_panel_store_save_api',async()=>{
     const week=JSON.stringify({'0':[],'1':[],'2':[],'3':[],'4':[],'5':[],'6':[]});
     const r=(await check("SELECT xtl_panel_store.save('fixture','fixture@example.test',$1,$2::jsonb,false,'auto',NULL,NULL) AS result",[config.config.revision,week])).result;
     assert.equal(r.status,200);
   });
   assert.equal((await check("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname LIKE 'xtl_%' AND has_function_privilege('public',p.oid,'EXECUTE')")).n,0);
   console.log('PASS 24 distinct management function grants, staff OTP throttle, receipt status, payment and cash total 1050, catalog CAS, store control.');




   // Phase C: Telegram integration, with no Telegram requests and no real records.
   for(const f of telegram.migrations)await run('telegram '+f.path,fs.readFileSync(root+'/'+f.path,'utf8'));
   for(const [role,functions] of Object.entries(telegram.roles)){
     const schema=functions[0].split('.')[0];
     await run('telegram role '+role,`CREATE ROLE ${role} NOLOGIN; GRANT USAGE ON SCHEMA ${schema} TO ${role}; GRANT EXECUTE ON FUNCTION ${functions.join(',')} TO ${role};`);
     const grants=await check("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname LIKE 'xtl_%' AND has_function_privilege($1,p.oid,'EXECUTE')",[role]);
     assert.equal(grants.n,functions.length,role);
     await as(role,async()=>{
       for(const table of ['orders','customers','telegram_operator_links','xtl_order_telegram_receipts'])await assert.rejects(query('SELECT * FROM dp.'+table),e=>e.code==='42501');
     });
   }
   await run('notification grants','GRANT EXECUTE ON FUNCTION '+telegram.notifyGrants.join(',')+' TO xtl_notify_access;');
   await as('opq_prod_telegram_callback_api',async()=>{await assert.rejects(query("SELECT xtl_nightly.claim()"),e=>e.code==='42501')});
   await as('opq_prod_nightly_api',async()=>{await assert.rejects(query("SELECT xtl_nightly.claim_at(now())"),e=>e.code==='42501')});
   await as('opq_prod_telegram_group_api',async()=>{await assert.rejects(query("SELECT xtl_telegram.order_action(NULL,NULL,NULL,NULL,NULL)"),e=>e.code==='42501')});
   const botFunctions=await query("SELECT n.nspname AS schema,p.proname AS name,oidvectortypes(p.proargtypes) AS args FROM pg_proc p JOIN pg_namespace n ON n.oid=p.pronamespace WHERE n.nspname IN ('xtl_nightly','xtl_notice','xtl_pair','xtl_telegram','xtl_tg_panel') OR (n.nspname='xtl_notify' AND p.proname IN ('finish_order_confirmed','order_message','claim_digital')) ORDER BY 1,2");
   assert.equal(botFunctions.rows.length,telegram.expected.addedXtlFunctions);
   assert.deepEqual((await query("SELECT tablename FROM pg_tables WHERE schemaname='dp' AND tablename LIKE 'xtl_%' AND tablename<>'xtl_order_outbox' ORDER BY 1")).rows.map(r=>r.tablename),telegram.expected.addedDpTables);
   assert.equal((await check("SELECT count(*)::int AS n FROM pg_proc p JOIN pg_namespace n ON p.pronamespace=n.oid WHERE n.nspname LIKE 'xtl_%' AND has_function_privilege('public',p.oid,'EXECUTE')")).n,0);
   await as('opq_prod_checkout_api',async()=>{
     await query("INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES($1,'order_registered')",[tableId]);
     await assert.rejects(query("SELECT * FROM xtl_notify.claim_digital($1)",[tableId]),e=>e.code==='42501');
   });
   await as('opq_prod_notify_api',async()=>{
     assert.equal((await query("SELECT * FROM xtl_notify.claim_digital($1)",[requestId])).rows.length,0);
     const result=(await query("SELECT request_id::text AS id FROM xtl_notify.claim_digital($1)",[tableId])).rows;
     assert.deepEqual(result,[{id:tableId}]);
     assert.equal((await query("SELECT * FROM xtl_notify.claim_digital($1)",[tableId])).rows.length,0);
     assert.equal((await check("SELECT xtl_notify.finish_order($1,'uncertain') AS ok",[tableId])).ok,true);
     assert.equal((await query("SELECT * FROM xtl_notify.claim_digital($1)",[tableId])).rows.length,0);
   });
   const pairHash='b'.repeat(64);
   assert.equal((await check("SELECT xtl_pair.begin_pair('invalid','fixture@example.test',$1) AS ok",[pairHash])).ok,false);
   assert.equal((await check("SELECT xtl_pair.begin_pair('fixture','fixture@example.test',$1) AS ok",[pairHash])).ok,true);
   assert.equal((await check("SELECT xtl_pair.redeem('900000001',$1) AS ok",[pairHash])).ok,true);
   assert.equal((await check("SELECT xtl_pair.redeem('900000002',$1) AS ok",[pairHash])).ok,false);
   const day=(await check("SELECT (clock_timestamp() AT TIME ZONE 'America/Sao_Paulo')::date::text AS day")).day;
   const snap=(await check("SELECT xtl_nightly.snapshot($1::date) AS r",[day])).r;
   assert.equal(snap.paid_total,1050);assert.equal(snap.cash,1050);assert.equal(snap.payments,1);
   const night=(await check("SELECT xtl_nightly.claim_at(($1::date+time '23:05') AT TIME ZONE 'America/Sao_Paulo') AS r",[day])).r;
   assert.equal(night.paid_total,1050);
   assert.equal((await check("SELECT xtl_nightly.claim_at(($1::date+time '23:10') AT TIME ZONE 'America/Sao_Paulo') AS r",[day])).r,null);
   assert.equal((await check("SELECT xtl_nightly.finish($1,'sent',NULL) AS ok",[day])).ok,false);
   assert.equal((await check("SELECT xtl_nightly.finish($1,'uncertain',NULL) AS ok",[day])).ok,true);
   assert.equal((await check("SELECT xtl_nightly.finish($1,'sent',900000011) AS ok",[day])).ok,false);
   assert.equal((await check("SELECT xtl_telegram.group_command(-900001,100,900000002,'cash','hoje',NULL) AS r")).r.status,403);
   const cmd=(await check("SELECT xtl_telegram.group_command(-900001,100,900000001,'cash','hoje',NULL) AS r")).r;
   assert.equal(cmd.status,200);assert.equal(cmd.snapshot.paid_total,1050);
   assert.equal((await check("SELECT xtl_telegram.group_command(-900001,100,900000001,'cash','hoje',NULL) AS r")).r.duplicate,true);
   assert.equal((await check("SELECT xtl_telegram.order_action($1,-900001,100,900000001,'refresh') AS r",[requestId])).r.status,403);
   const cfg=(await check("SELECT xtl_notice.snapshot() AS cfg")).cfg;
   assert.equal((await check("SELECT xtl_notice.claim(false,$1,$2) AS id",[cfg.revision,cfg.epoch_ms])).id,null);
   const live=(await check("SELECT xtl_notice.snapshot() AS cfg")).cfg;
   assert.equal((await check("SELECT xtl_notice.claim(true,$1,$2) AS id",[live.revision-1,live.epoch_ms])).id,null);
   const event=(await check("SELECT xtl_notice.claim(true,$1,$2) AS id",[live.revision,live.epoch_ms])).id;
   assert.ok(event);
   assert.equal((await check("SELECT xtl_notice.finish($1,'uncertain',NULL) AS ok",[event])).ok,true);
   assert.equal((await check("SELECT xtl_notice.finish($1,'sent',900000011) AS ok",[event])).ok,false);
   assert.equal((await check("SELECT xtl_tg_panel.daily(-900001,100,900000001,NULL) AS r")).r.status,403);
   await run('synthetic service actor',"INSERT INTO dp.staff(user_id,email,role) VALUES('service:telegram-group','telegram-group@service.invalid','manager')");
   const daily=(await check("SELECT xtl_tg_panel.daily(-900001,100,900000001,NULL) AS r")).r;
   assert.equal(daily.status,200);assert.equal(daily.snapshot.paid_total,1050);assert.equal(daily.expenses.spent,0);
   assert.equal((await check("SELECT xtl_tg_panel.daily(-900001,100,900000001,NULL) AS r")).r.duplicate,true);
   assert.equal((await check("SELECT xtl_pair.revoke('fixture','fixture@example.test',false) AS ok")).ok,false);
   assert.equal((await check("SELECT xtl_pair.revoke('fixture','fixture@example.test',true) AS ok")).ok,true);
   assert.equal((await check("SELECT xtl_telegram.group_command(-900001,101,900000001,'cash','hoje',NULL) AS r")).r.status,403);
   const backup=await db.dumpDataDir('gzip',true);
   const recovered=new PGlite({loadDataDir:backup});await recovered.waitReady;
   try{
     const rr=(await recovered.query("SELECT xtl_nightly.snapshot($1::date) AS r",[day])).rows[0].r;
     assert.deepEqual(rr,snap);
     assert.equal((await recovered.query("SELECT count(*)::int AS n FROM dp.orders")).rows[0].n,2);
     assert.equal((await recovered.query("SELECT state FROM dp.telegram_nightly_reports WHERE business_date=$1::date",[day])).rows[0].state,'uncertain');
     await recovered.exec('SET ROLE opq_prod_telegram_callback_api');
     await assert.rejects(recovered.query('SELECT * FROM dp.customers'),e=>e.code==='42501');
     await recovered.exec('RESET ROLE');
     console.log('PASS restoration of synthetic snapshot, 2 orders, exact cash 1050, report state and denial preserved; backup bytes',backup.size);
   }finally{await recovered.close();}
   console.log('PASS isolated Telegram DDL, pairing and revocation, exact cash, daily closing deduplication, uncertain result not retried, shop notice, group access, no messages.');

 }
}finally{await db.close()}
