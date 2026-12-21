'use strict';
const assert = require('node:assert/strict');

// Reuse the panel's SQL and action handlers. Replace only its HTTP driver.
// The caller supplies the existing disposable database, never an external URL.
module.exports = async function panelContract(client, id, settle) {
  assert.equal(client.host, '127.0.0.1');
  assert.equal(Number(client.port), 55433);
  assert.match(client.database, /^migrations[0-9]+$/);
  const config = {
    LITE_ADMIN_ENABLED:'false', BACKOFFICE_ENABLED:'true', BACKOFFICE_PROVIDER:'neon',
    DIGITAL_ORDERS_ENABLED:'true', DATABASE_URL:'postgres://fixture@localhost.invalid/test',
  };
  const previous = Object.keys(config).map(k=>[k,process.env[k]]);
  const path = require.resolve('@neondatabase/serverless');
  const old = require.cache[path];
  let pending = Promise.resolve();
  const adapter = {
    async query(sql,params=[]) {
      const result = pending.then(()=>client.query(sql,params));
      pending = result.catch(()=>{});
      try { return (await result).rows; }
      catch (e) { console.error('Local panel SQL',e.code,e.message); throw e; }
    },
  };
  await client.query('BEGIN');
  let committed = false;
  try {
    Object.assign(process.env,config);
    require.cache[path] = {loaded:true,exports:{neon:url=>{
      assert.equal(url,config.DATABASE_URL);
      return adapter;
    }}};
    const panel = require('../../../api/backoffice.js');
    const telegram = require('../../../lib/telegram-approval.js');
    const core = require('../../../lib/backoffice-core.js');
    const actor = {id:'fixture',role:'manager'};
    const response = {status(code){assert.equal(code,200);return this;},json(data){return data;}};
    const get = (act,query={},who=actor)=>panel.dispatch({query},response,who,'GET',act);
    const post = (action,data)=>panel.dispatch({body:{id,action,...data}},response,actor,'POST',action);
    const dashboard = await get('dashboard');
    assert.equal(dashboard.queueCounts.awaiting_acceptance,settle ? 3 : 2);
    const row = dashboard.orders.find(x=>x.request_id===id);
    assert.equal(row.customer_name,'Teste');
    assert.equal(row.customer_phone,'51900000000');
    assert.equal(row.items[0].product,'Suco');
    assert.equal(row.items[0].cents*row.items[0].quantity,1050);
    assert.equal(core.orderTotal(row),2050);
    const found = await get('orders',{term:row.ref_code,channel:'delivery'});
    assert.deepEqual(found.orders.map(x=>x.request_id),[id]);
    const paid = {method:'pix',received:true,expectedFee:1000,expectedStatus:'accepted'};
    const invalid = e=>e.isValidation===true;
    await assert.rejects(post('order_paid',paid),invalid);
    const accept = {next:'accepted',expectedStatus:'awaiting_acceptance',expectedFee:1000};
    await assert.rejects(post('order_status',{...accept,expectedFee:0}),e=>e.status===409);
    const {order} = await post('order_status',accept);
    assert.match(telegram.customerMessage(id,order),/EDCBA321.*pedido aceito/i);
    if (settle) {
      await client.query('COMMIT');
      committed = true;
      await settle();
      const refreshed = (await get('dashboard')).orders.find(x=>x.request_id===id);
      assert.equal(refreshed.payment_status,'paid');
      assert.equal(refreshed.payment_method,'pix');
      assert.equal(core.orderTotal(refreshed),2050);
      await assert.rejects(post('order_paid',paid),invalid);
      return;
    }
    const kitchenUser = {id:'fixture-kitchen',role:'kitchen'};
    await assert.rejects(get('dashboard',{},kitchenUser),e=>e.status===403);
    // Digital orders select the admin-only Lite panel. Test the separate
    // operational mode explicitly, then restore Lite before financial actions.
    let kitchen;
    try {
      process.env.DIGITAL_ORDERS_ENABLED='false';
      kitchen = await get('dashboard',{},kitchenUser);
    } finally {
      process.env.DIGITAL_ORDERS_ENABLED='true';
    }
    assert.deepEqual(kitchen.orders.map(x=>x.request_id),[id]);
    assert.equal(kitchen.orders[0].items[0].product,'Suco');
    assert.doesNotMatch(JSON.stringify(kitchen),/51900000000|Rua Sintética|customer_phone|cpf_hash/);
    await assert.rejects(post('order_paid',{...paid,received:false}),invalid);
    const receipt = await post('order_paid',paid);
    assert.equal(receipt.order.payment_status,'paid');
    assert.equal(receipt.order.payment_method,'pix');
    await assert.rejects(post('order_paid',paid),invalid);
    await assert.rejects(post('order_status',{next:'cancelled'}),invalid);
    const audit = await client.query("SELECT next_status,next_payment FROM dp.order_events WHERE request_id=$1 AND next_payment='paid'",[id]);
    assert.equal(audit.rowCount,1);
    console.log('PASS Worker to panel, kitchen isolation, Telegram text, Pix receipt and replay');
  } finally {
    if (old) require.cache[path]=old; else delete require.cache[path];
    for(const [key,value] of previous) {
      if(value===undefined) delete process.env[key]; else process.env[key]=value;
    }
    await pending;
    if (!committed) await client.query('ROLLBACK');
  }
};
