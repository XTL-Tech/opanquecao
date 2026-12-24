// Run only in local-checkout.sh's fresh PostgreSQL cluster on loopback.
import assert from "node:assert/strict";
import fs from "node:fs";
import pg from "pg";
const tmp = process.argv[2];
assert.ok(tmp && fs.existsSync(tmp + "/data/postmaster.pid"));
const password = fs.readFileSync(tmp + "/password", "utf8").trim();
const db = async (database) => {
  const c = new pg.Client({host:"127.0.0.1",port:55433,user:"fixture",password,database});
  await c.connect();
  return c;
};
const schema = fs.readFileSync("rust/worker/tests/checkout-schema.sql","utf8");
const migration = fs.readFileSync("rust/worker/hml/115_read_profile.sql","utf8");
const catalog = fs.readFileSync("rust/worker/src/neon.rs","utf8").match(/"(SELECT data::text FROM dp\.catalog WHERE id=\$1 LIMIT 1)"/)?.[1];
const store = fs.readFileSync("rust/worker/src/store.rs","utf8").match(/const SQL: &str = "([\s\S]+?)";/)?.[1];
assert.ok(catalog && store, "read contract changed");
const admin = await db("postgres");
try {
  await assert.rejects(admin.query(migration), /dedicated database/);
  await admin.query("CREATE DATABASE panquecao_worker_hml");
  await admin.query("CREATE ROLE panquecao_demo_app NOLOGIN");
  const c = await db("panquecao_worker_hml");
  try {
    await c.query(schema);
    await assert.rejects(c.query(migration), /HML isolation required/);
    assert.equal((await c.query("SELECT 1 FROM pg_roles WHERE rolname='opq_hml_read'")).rowCount,0);
    await c.query("REVOKE CONNECT ON DATABASE panquecao_worker_hml FROM PUBLIC, panquecao_demo_app");
    // Simulate an accidental PUBLIC privilege; the migration must roll back
    // its role/grants rather than quietly inherit the permission.
    await c.query("GRANT SELECT(phone) ON dp.customer_accounts TO PUBLIC");
    await assert.rejects(c.query(migration), /least privilege/);
    assert.equal((await c.query("SELECT 1 FROM pg_roles WHERE rolname='opq_hml_read'")).rowCount,0);
    await c.query("REVOKE SELECT(phone) ON dp.customer_accounts FROM PUBLIC");
    await c.query("CREATE FUNCTION dp.fixture_unsafe() RETURNS int LANGUAGE sql SECURITY DEFINER AS 'SELECT 1'");
    await assert.rejects(c.query(migration), /least privilege/);
    await c.query("REVOKE EXECUTE ON FUNCTION dp.fixture_unsafe() FROM PUBLIC");
    await c.query("GRANT USAGE ON SEQUENCE dp.order_events_id_seq TO PUBLIC");
    await assert.rejects(c.query(migration), /least privilege/);
    await c.query("REVOKE USAGE ON SEQUENCE dp.order_events_id_seq FROM PUBLIC");
    assert.equal((await c.query("SELECT 1 FROM pg_roles WHERE rolname='opq_hml_read'")).rowCount,0);
    await c.query(migration);
    assert.deepEqual((await c.query("SELECT rolcanlogin,rolsuper,rolcreatedb,rolcreaterole,rolbypassrls,rolreplication FROM pg_roles WHERE rolname='opq_hml_read'")).rows,[{
      rolcanlogin:false,rolsuper:false,rolcreatedb:false,rolcreaterole:false,rolbypassrls:false,rolreplication:false
    }]);
    await c.query("SET ROLE opq_hml_read");
    const rowMode = {rowMode:"array",values:["opanquecao"]};
    const rows = (await c.query({text:catalog,...rowMode})).rows;
    assert.equal(rows.length,1);
    assert.equal(JSON.parse(rows[0][0]).categorias[0].itens[0].nome,"Suco");
    const open = (await c.query({text:store,...rowMode})).rows[0];
    assert.equal(open.length,6);
    assert.equal(JSON.parse(open[0]).manual_state,"open");
    const denied = e => e.code === "42501";
    for (const statement of [
      "SELECT revision FROM dp.catalog",
      "SELECT * FROM dp.customer_accounts",
      "SELECT contact_phone FROM dp.orders",
      "UPDATE dp.catalog SET revision=2",
      "UPDATE dp.store_operations SET manual_state='closed'",
      "CREATE TABLE dp.forbidden(id int)",
      "SELECT dp.fixture_unsafe()",
      "SELECT nextval('dp.order_events_id_seq')",
    ]) await assert.rejects(c.query(statement),denied);
    await c.query("RESET ROLE");
    await c.query("UPDATE dp.store_operations SET manual_state='closed' WHERE restaurant_id='opanquecao'");
    await c.query("SET ROLE opq_hml_read");
    const closed = (await c.query({text:store,...rowMode})).rows[0];
    assert.equal(JSON.parse(closed[0]).manual_state,"closed");
    await c.query("RESET ROLE");
    console.log("PASS HML read profile: wrong DB and public access rejected; exact catalog/schedule queries, closure visible, private columns and writes denied; no LOGIN.");
  } finally {await c.end();}
} finally {await admin.end();}
