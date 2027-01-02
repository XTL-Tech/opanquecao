import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import {createHash} from 'node:crypto';
import {fileURLToPath} from 'node:url';
export const root=path.resolve(path.dirname(fileURLToPath(import.meta.url)),'../../..');
export const plan=JSON.parse(fs.readFileSync(new URL('./commercial-core-plan.json',import.meta.url),'utf8'));
const allowed=[
 'rust/worker/tests/sql/105_xtl_order_outbox.sql','rust/worker/tests/sql/106_xtl_notification_worker.sql',
 'rust/worker/tests/sql/107_xtl_checkout_permissions.sql','rust/worker/tests/sql/108_xtl_delivery_status.sql',
 'rust/worker/tests/110_xtl_customer_read.sql','rust/worker/tests/111_xtl_account_auth.sql','rust/worker/tests/112_account_address.sql',
 'rust/worker/hml/141_checkout_comanda.sql','rust/worker/hml/142_checkout_modes.sql'
];
const grants=[
 'GRANT EXECUTE ON FUNCTION xtl_checkout.insert_account_order(text,text,text,text,jsonb,text,integer,text) TO xtl_checkout_access;',
 'GRANT EXECUTE ON FUNCTION xtl_notify.claim_preorder(uuid) TO xtl_notify_access;'
];
assert.equal(plan.version,1);assert.equal(plan.mode,'offline-rehearsal-only');
assert.deepEqual(plan.migrations.map(x=>x.path),allowed);assert.deepEqual(plan.additionalGrants,grants);
assert.deepEqual(plan.expected.addedDpTables,['xtl_order_outbox']);
assert.equal(plan.expected.addedXtlFunctions,19);
assert.deepEqual(plan.roles,{
 opq_prod_checkout_api:['xtl_checkout_access'],
 opq_prod_account_api:['xtl_account_access','xtl_customer_read_access'],
 opq_prod_delivery_api:['xtl_delivery_access'],
 opq_prod_notify_api:['xtl_notify_access']
});
for(const entry of plan.migrations){
 const f=path.join(root,entry.path);assert.ok(fs.lstatSync(f).isFile());
 assert.equal(createHash('sha256').update(fs.readFileSync(f)).digest('hex'),entry.sha256,entry.path);
}
console.log('PASS commercial core plan: exact ordered migration hashes and scoped grants, no automatic application.');

export const management=JSON.parse(fs.readFileSync(new URL('./commercial-management-plan.json',import.meta.url),'utf8'));
assert.equal(management.version,1);assert.equal(management.mode,'offline-rehearsal-only');
assert.equal(management.requires,'commercial-core-plan.json');
assert.equal(management.migrations.length,23);
assert.deepEqual(management.migrations.map(x=>Number(path.basename(x.path).slice(0,3))),Array.from({length:23},(_,i)=>118+i));
assert.deepEqual(management.expected,{addedDpTables:[],addedXtlFunctions:24,addedAuditTables:['xtl_panel_customer.events']});
const roles=new Set(),routines=new Set();
for(const entry of management.migrations){
 assert.match(entry.path,/^rust\/worker\/hml\/1(?:1[89]|2[0-9]|3[0-9]|40)_[a-z_]+\.sql$/);
 const f=path.join(root,entry.path);assert.ok(fs.lstatSync(f).isFile());assert.equal(createHash('sha256').update(fs.readFileSync(f)).digest('hex'),entry.sha256,entry.path);
}
for(const entry of management.roles){
 assert.match(entry.role,/^opq_prod_[a-z_]+_api$/);assert.match(entry.schema,/^xtl_(?:panel_[a-z_]+|staff_auth)$/);
 assert.match(entry.function,/^[a-z_]+$/);assert.match(entry.args,/^(?:text|integer|boolean|jsonb|bigint)(?:,(?:text|integer|boolean|jsonb|bigint))*$/);
 assert.ok(!roles.has(entry.role));roles.add(entry.role);
 const key=entry.schema+'.'+entry.function+'('+entry.args+')';assert.ok(!routines.has(key));routines.add(key);
}
assert.equal(roles.size,24);assert.equal(routines.size,24);
assert.deepEqual(management.readRoles,[
 {role:'opq_prod_public_read_api',tables:{catalog:['id','data'],store_operations:['restaurant_id','time_zone','accepting_orders','enforce_opening_hours','weekly_schedule','holiday_exceptions','manual_state','manual_override_until']}},
 {role:'opq_prod_staff_session_api',tables:{staff:['user_id','email','role','active']}}
]);
console.log('PASS management plan: ordered definitions, 24 distinct execute roles and two column-read roles.');

export const telegram=JSON.parse(fs.readFileSync(new URL('./commercial-telegram-plan.json',import.meta.url),'utf8'));
assert.equal(telegram.version,1);assert.equal(telegram.mode,'offline-rehearsal-only');
assert.equal(telegram.requires,'commercial-management-plan.json');
assert.deepEqual(telegram.migrations.map(x=>Number(path.basename(x.path).slice(0,3))),[143,144,145,146,147,149,150,151,156,157]);
for(const entry of telegram.migrations){
 assert.match(entry.path,/^rust\/worker\/hml\/1[45][0-9]_[a-z_]+\.sql$/);
 const f=path.join(root,entry.path);assert.ok(fs.lstatSync(f).isFile());assert.equal(createHash('sha256').update(fs.readFileSync(f)).digest('hex'),entry.sha256,entry.path);
}
assert.deepEqual(telegram.roles,{
 opq_prod_nightly_api:['xtl_nightly.claim()','xtl_nightly.finish(date,text,bigint)'],
 opq_prod_telegram_callback_api:['xtl_telegram.order_action(uuid,bigint,bigint,bigint,text)','xtl_telegram.order_message(uuid,bigint,bigint)'],
 opq_prod_telegram_group_api:['xtl_telegram.group_command(bigint,bigint,bigint,text,text,integer)'],
 opq_prod_store_notice_api:['xtl_notice.snapshot()','xtl_notice.claim(boolean,integer,bigint)','xtl_notice.finish(bigint,text,bigint)'],
 opq_prod_telegram_pair_api:['xtl_pair.status(text,text)','xtl_pair.begin_pair(text,text,text)','xtl_pair.redeem(text,text)','xtl_pair.revoke(text,text,boolean)'],
 opq_prod_telegram_panel_api:['xtl_tg_panel.view(bigint,bigint,bigint,bigint,text)','xtl_tg_panel.receipt(bigint,bigint)','xtl_tg_panel.daily(bigint,bigint,bigint,bigint)']
});
assert.deepEqual(telegram.notifyGrants,['xtl_notify.finish_order_confirmed(uuid,bigint,bigint)','xtl_notify.order_message(uuid)','xtl_notify.claim_digital(uuid)']);
assert.deepEqual(telegram.expected,{addedDpTables:['xtl_order_telegram_receipts','xtl_store_notice_events','xtl_store_notice_state','xtl_telegram_group_commands','xtl_tg_panel_messages','xtl_tg_panel_updates'],addedXtlFunctions:23});
console.log('PASS Telegram plan: ten ordered definitions, six distinct service roles, no live bot or deployment.');
