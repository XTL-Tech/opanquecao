// Only called by the disposable localhost PostgreSQL test runner.
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {randomBytes} from 'node:crypto';

export async function testCommercialFence(c,database,connect){
  assert.match(database,/^migrations[0-9]+$/);
  const id='face1234-1111-4111-8111-111111111111';
  const legacyPassword=randomBytes(16).toString('hex');
  const rustPassword=randomBytes(16).toString('hex');
  await c.query(`CREATE ROLE opq_legacy_fence_fixture LOGIN PASSWORD '${legacyPassword}';
    CREATE ROLE opq_rust_fence_fixture LOGIN PASSWORD '${rustPassword}';
    GRANT USAGE ON SCHEMA dp TO opq_legacy_fence_fixture;
    GRANT SELECT(request_id,note),UPDATE(note) ON dp.orders TO opq_legacy_fence_fixture;`);
  await c.query(fs.readFileSync(new URL('../release/commercial-fence.sql',import.meta.url),'utf8'));
  await c.query(`INSERT INTO xtl_cutover.control(singleton,mode,legacy_roles,rust_roles)
    VALUES(true,'legacy',ARRAY['opq_legacy_fence_fixture']::name[],ARRAY['opq_rust_fence_fixture','checkout_login','notifier']::name[]);
    CREATE FUNCTION xtl_cutover.fixture_write(p_id uuid,p_note text) RETURNS boolean
    LANGUAGE plpgsql SECURITY DEFINER SET search_path='' AS $$ BEGIN
      UPDATE dp.orders SET note=p_note WHERE request_id=p_id; RETURN FOUND; END; $$;
    REVOKE ALL ON FUNCTION xtl_cutover.fixture_write(uuid,text) FROM PUBLIC;
    GRANT USAGE ON SCHEMA xtl_cutover TO opq_rust_fence_fixture;
    GRANT EXECUTE ON FUNCTION xtl_cutover.fixture_write(uuid,text) TO opq_rust_fence_fixture;
    GRANT USAGE ON SCHEMA xtl_cutover TO checkout_login,notifier;
    GRANT EXECUTE ON FUNCTION xtl_cutover.authorize_writer(bigint,text,text) TO checkout_login,notifier;`);
  const transition=async(client,revision,mode)=>(await client.query(
    'SELECT xtl_cutover.transition($1,$2) AS changed',[revision,mode])).rows[0].changed;
  assert.equal(await transition(c,1,'paused'),false);
  await c.query('SELECT xtl_cutover.install_fence()');
  const legacy=await connect(database,'opq_legacy_fence_fixture',legacyPassword);
  const rust=await connect(database,'opq_rust_fence_fixture',rustPassword);
  const controller=await connect(database);
  const denied=e=>e.code==='42501';
  const legacyWrite=async(note)=>legacy.query('UPDATE dp.orders SET note=$1 WHERE request_id=$2',[note,id]);
  const rustWrite=async(note)=>(await rust.query('SELECT xtl_cutover.fixture_write($1,$2) AS changed',[id,note])).rows[0].changed;
  const note=async()=>(await c.query('SELECT note FROM dp.orders WHERE request_id=$1',[id])).rows[0].note;
  try{
    await controller.query("SET lock_timeout='100ms'");
    assert.equal(await transition(controller,1,'rust'),false);
    await assert.rejects(rustWrite('forbidden'),denied);
    await assert.rejects(rust.query('UPDATE dp.orders SET note=$1 WHERE request_id=$2',['forbidden',id]),denied);
    await legacy.query('BEGIN');
    assert.equal((await legacyWrite('legacy in flight')).rowCount,1);
    // A pause cannot overtake a writer holding the gate row.
    await assert.rejects(transition(controller,1,'paused'),e=>e.code==='55P03');
    await legacy.query('COMMIT');
    assert.equal(await note(),'legacy in flight');
    assert.equal(await transition(controller,1,'paused'),true);
    await assert.rejects(legacyWrite('paused'),denied);await assert.rejects(rustWrite('paused'),denied);
    assert.equal(await transition(controller,1,'rust'),false);
    assert.equal(await transition(controller,2,'rust'),true);
    await assert.rejects(legacyWrite('old route'),denied);
    await assert.rejects(rust.query("SELECT xtl_cutover.transition(3,'paused')"),denied);
    await assert.rejects(rust.query("UPDATE xtl_cutover.control SET mode='legacy'"),denied);
    await rust.query('BEGIN');
    assert.equal(await rustWrite('native in flight'),true);
    await assert.rejects(transition(controller,3,'paused'),e=>e.code==='55P03');
    await rust.query('COMMIT');
    assert.equal(await transition(controller,3,'paused'),true);
    assert.equal(await note(),'native in flight');
    await assert.rejects(rustWrite('paused'),denied);await assert.rejects(legacyWrite('paused'),denied);
    assert.equal(await transition(controller,4,'legacy'),true);
    assert.equal(await note(),'native in flight');
    assert.equal((await legacyWrite('legacy restored')).rowCount,1);
    await assert.rejects(rustWrite('old native route'),denied);
    assert.equal(await note(),'legacy restored');
    assert.equal((await c.query('SELECT count(*)::int AS n FROM dp.orders WHERE request_id=$1',[id])).rows[0].n,1);
    console.log('PASS commercial single-writer fence waits on outstanding transactions in both directions; rollback retains order and denies stale writers');
  }finally{
    for(const client of [legacy,rust,controller]){await client.query('ROLLBACK').catch(()=>{});await client.end();}
  }
}
