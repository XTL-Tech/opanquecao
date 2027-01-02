// Local-only test, before applying to an actual server. PGlite is installed
// in the disposable lab, never as an application runtime dependency.
import { PGlite } from '@electric-sql/pglite';
import assert from 'node:assert/strict';
import fs from 'node:fs';
const db=new PGlite();await db.waitReady;
const denied=e=>e.code==='42501';
const q=async(sql,params=[])=>(await db.query(sql,params)).rows[0];
const as=async(role,fn)=>{await db.exec('SET SESSION AUTHORIZATION '+role);try{return await fn();}finally{await db.exec('SET SESSION AUTHORIZATION postgres');}};
try{
 await db.exec(`CREATE SCHEMA dp;
 CREATE TABLE dp.orders(id integer PRIMARY KEY, note text NOT NULL);
 CREATE TABLE dp.order_events(id integer PRIMARY KEY);
 CREATE TABLE dp.xtl_order_outbox(id integer PRIMARY KEY);
 CREATE TABLE dp.xtl_order_telegram_receipts(id integer PRIMARY KEY);
 CREATE TABLE dp.telegram_nightly_reports(id integer PRIMARY KEY);
 CREATE ROLE opq_legacy_fence_fixture LOGIN;
 CREATE ROLE opq_rust_fence_fixture LOGIN;
 CREATE ROLE opq_unknown_fence_fixture LOGIN;
 GRANT USAGE ON SCHEMA dp TO opq_legacy_fence_fixture,opq_rust_fence_fixture,opq_unknown_fence_fixture;
 GRANT SELECT,INSERT,UPDATE ON dp.orders TO opq_legacy_fence_fixture,opq_rust_fence_fixture,opq_unknown_fence_fixture;`);
 await db.exec(fs.readFileSync(new URL('./commercial-fence.sql',import.meta.url),'utf8'));
 // Configuration is an explicit migration-owner operation, not boot-time SQL.
 await db.exec(`INSERT INTO xtl_cutover.control(singleton,mode,legacy_roles,rust_roles)
 VALUES(true,'legacy',ARRAY['opq_legacy_fence_fixture']::name[],ARRAY['opq_rust_fence_fixture']::name[]);`);
 assert.equal((await q("SELECT xtl_cutover.transition(1,'paused') AS changed")).changed,false);
 await db.exec('SELECT xtl_cutover.install_fence()');
 await db.exec('GRANT USAGE ON SCHEMA xtl_cutover TO opq_rust_fence_fixture; GRANT EXECUTE ON FUNCTION xtl_cutover.authorize_writer(bigint,text,text) TO opq_rust_fence_fixture;');
 const database=(await q('SELECT current_database() AS db')).db;
 const authorize=async(revision,name=database,role='opq_rust_fence_fixture')=>as('opq_rust_fence_fixture',async()=>(await q('SELECT xtl_cutover.authorize_writer($1,$2,$3) AS ok',[revision,name,role])).ok);
 assert.equal(await authorize(1),false);
 const mutate=async(role,id,note)=>as(role,()=>q('INSERT INTO dp.orders VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING id',[id,note]));
 assert.equal((await mutate('opq_legacy_fence_fixture',1,'legacy')).id,1);
 await assert.rejects(mutate('opq_rust_fence_fixture',2,'blocked'),denied);
 await assert.rejects(mutate('opq_unknown_fence_fixture',2,'blocked'),denied);
 assert.equal((await q("SELECT xtl_cutover.transition(1,'rust') AS changed")).changed,false);
 await db.exec('ALTER TABLE dp.order_events DISABLE TRIGGER xtl_commercial_fence');
 assert.equal((await q("SELECT xtl_cutover.transition(1,'paused') AS changed")).changed,false);
 await db.exec('ALTER TABLE dp.order_events ENABLE ALWAYS TRIGGER xtl_commercial_fence');
 assert.equal((await q("SELECT xtl_cutover.transition(1,'paused') AS changed")).changed,true);
 await assert.rejects(mutate('opq_legacy_fence_fixture',2,'paused'),denied);
 await assert.rejects(mutate('opq_rust_fence_fixture',2,'paused'),denied);
 assert.equal((await q("SELECT xtl_cutover.transition(1,'rust') AS changed")).changed,false);
 await db.exec('ALTER TABLE dp.order_events DISABLE TRIGGER xtl_commercial_fence');
 assert.equal((await q("SELECT xtl_cutover.transition(1,'paused') AS changed")).changed,false);
 await db.exec('ALTER TABLE dp.order_events ENABLE ALWAYS TRIGGER xtl_commercial_fence');
 assert.equal((await q("SELECT xtl_cutover.transition(2,'rust') AS changed")).changed,true);
 assert.equal(await authorize(3),true);
 assert.equal(await authorize(2),false);
 assert.equal(await authorize(3,'wrong-db'),false);
 assert.equal(await authorize(3,database,'opq_legacy_fence_fixture'),false);
 await db.exec('ALTER TABLE dp.order_events DISABLE TRIGGER xtl_commercial_fence');
 assert.equal(await authorize(3),false);
 await db.exec('ALTER TABLE dp.order_events ENABLE ALWAYS TRIGGER xtl_commercial_fence');
 assert.equal((await mutate('opq_rust_fence_fixture',2,'rust')).id,2);
 await assert.rejects(mutate('opq_legacy_fence_fixture',3,'blocked'),denied);
 await as('opq_rust_fence_fixture',async()=>{
   await assert.rejects(q("SELECT xtl_cutover.transition(3,'paused')"),denied);
   await assert.rejects(q("UPDATE xtl_cutover.control SET mode='legacy'"),denied);
 });
 assert.equal((await q("SELECT xtl_cutover.transition(3,'paused') AS changed")).changed,true);
 assert.equal(await authorize(3),false);
 assert.equal((await q("SELECT xtl_cutover.transition(4,'legacy') AS changed")).changed,true);
 assert.equal(await mutate('opq_legacy_fence_fixture',2,'duplicate'),undefined);
 assert.equal((await mutate('opq_legacy_fence_fixture',3,'rollback')).id,3);
 assert.equal((await q('SELECT count(*)::int AS n FROM dp.orders')).n,3);
 assert.equal((await q('SELECT note FROM dp.orders WHERE id=2')).note,'rust');
 await assert.rejects(mutate('opq_rust_fence_fixture',4,'blocked'),denied);
 console.log('PASS writer isolation, paused fence, stale revision, rollback and retained order; no remote database.');
}finally{await db.close();}
