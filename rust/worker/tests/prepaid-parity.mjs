// Disposable integration fixture only; called inside the local database suite.
// Both write paths must enforce prepaid Pix, and closing must count it once.
import assert from "node:assert/strict";
import fs from "node:fs";
const areas = JSON.parse(fs.readFileSync(new URL("../../../delivery-areas.json", import.meta.url)));
export async function testPrepaidParity(c) {
  const one = async (sql, params = []) => (await c.query(sql, params)).rows[0];
  await c.query("BEGIN");
  try {
    const manager = "prepaid-regression-manager", attendant = "prepaid-regression-attendant";
    await c.query("INSERT INTO dp.staff(user_id,email,role,active) VALUES ($1,'prepaid-manager@example.test','manager',true),($2,'prepaid-attendant@example.test','attendant',true)", [manager, attendant]);
    await c.query("INSERT INTO dp.telegram_operator_links(staff_id,telegram_user_id) VALUES ($1,'900000091'),($2,'900000092')", [manager, attendant]);
    const customer = (await one("INSERT INTO dp.customers(name,phone) VALUES('Cliente Fictício','51900000791') RETURNING id")).id;
    const day = (await one("SELECT (now() AT TIME ZONE 'America/Sao_Paulo')::date::text AS day")).day;
    const snapshot = async () => (await one("SELECT xtl_nightly.snapshot($1::date) AS s", [day])).s;
    for (const [i, city] of areas.prepaidPixCities.entries()) {
      const before = await snapshot();
      const fee = areas.defaultFeeCents[city];
      assert.equal(fee, 3500, city + " own delivery fee");
      const ref = "ABCDEF9" + i, id = ref + "-1111-4111-8111-111111111111", message = 90100 + i;
      await c.query("INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,subtotal_cents,delivery_fee_cents,payload_sha256) VALUES($1,$2,$3,'site','awaiting_acceptance','sent','[{\"quantity\":1}]',jsonb_build_object('type','delivery','city',$4::text),2500,$5,repeat('a',64))", [id, ref, customer, city, fee]);
      await c.query("INSERT INTO dp.xtl_order_telegram_receipts(request_id,chat_id,message_id) VALUES($1,-900000091,$2)", [id, message]);
      const tg = async (action, sender = 900000091) => (await one("SELECT xtl_telegram.order_action($1,-900000091,$2,$3,$4) AS r", [id,message,sender,action])).r;
      const panel = async next => (await one("SELECT xtl_panel_status.transition($1,'prepaid-manager@example.test',$2,$3,false,NULL,NULL) AS r", [manager,id,next])).r;
      const pay = async method => (await one("SELECT xtl_panel_paid.register_received($1,'prepaid-manager@example.test',$2,$3,true,false,NULL,NULL) AS r", [manager,id,method])).r;
      assert.equal((await tg("accept")).status,200);
      assert.equal((await panel("preparing")).status,400);
      assert.equal((await tg("prepare")).status,409);
      assert.equal((await tg("ready")).status,409);
      assert.equal((await tg("pix_confirm",900000092)).status,403);
      assert.equal((await tg("pay_cash")).status,409);
      assert.equal((await pay("cash")).status,400);
      const pending = await snapshot(), amount = 2500 + fee;
      assert.equal(pending.unpaid,before.unpaid+1);
      assert.equal(pending.unpaid_cents,before.unpaid_cents+amount);
      assert.equal(pending.paid_total,before.paid_total);
      assert.equal(pending.payments,before.payments);
      assert.equal((await tg("pix_confirm")).status,200);
      assert.equal((await tg("pix_confirm")).status,409);
      assert.equal((await pay("pix")).status,400);
      assert.equal((await panel("preparing")).status,200);
      assert.equal((await tg("ready")).status,200);
      assert.equal((await tg("dispatch")).status,200);
      assert.equal((await tg("deliver")).status,200);
      assert.deepEqual(await one("SELECT status,payment_status,payment_method,delivery_fee_cents,settled_business_date::text FROM dp.orders WHERE request_id=$1",[id]),{status:"delivered",payment_status:"paid",payment_method:"pix",delivery_fee_cents:fee,settled_business_date:day});
      assert.equal((await one("SELECT count(*)::int AS n FROM dp.order_events WHERE request_id=$1 AND previous_payment='pending' AND next_payment='paid'",[id])).n,1);
      const closed=await snapshot();
      assert.equal(closed.unpaid,before.unpaid);
      assert.equal(closed.pix,before.pix+amount);
      assert.equal(closed.paid_total,before.paid_total+amount);
      assert.equal(closed.payments,before.payments+1);
      assert.equal(closed.cash,before.cash);
      assert.equal(closed.settled_total,before.settled_total+amount);
      console.log("PASS prepaid Pix parity:",city,"pending blocked, authorization, duplicate denied, delivery and exact ledger",amount);
    }
  } finally { await c.query("ROLLBACK"); }
}
