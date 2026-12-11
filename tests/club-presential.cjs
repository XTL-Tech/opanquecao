'use strict';
const assert=require('node:assert/strict'),db=require('../lib/backoffice-neon'),tabs=require('../lib/comandas'),cpf=require('../lib/customer-cpf');
process.env.PANQUECOINS_PRESENTIAL_ENABLED='true';process.env.CUSTOMER_CPF_HMAC_KEY='ab'.repeat(32);
const actor={id:'staff-test',role:'manager'},raw='52998224725',f=cpf.fingerprint(raw);
let query,params;db.run=async(s,p)=>{query=s;params=p;return [{id:'11111111-1111-4111-8111-111111111111'}]};
(async()=>{
 const lite=require('../lib/lite-admin');assert.equal(lite.allowedAction('GET','comandas'),true);assert.equal(lite.allowedAction('POST','manual_order'),true);assert.equal(lite.allowedAction('POST','refund_execute'),false);assert.equal(lite.allowedRole('attendant'),false);
 await assert.rejects(()=>tabs.open(actor,{cpf:raw,table:3}),e=>e.status===409);
 await assert.rejects(()=>tabs.open({role:'courier'},{cpf:raw,table:3,confirmIdentity:true}),e=>e.status===403);
 await tabs.open(actor,{cpf:raw,table:3,confirmIdentity:true,subject:'untrusted'});
 assert.match(query,/dp.club_open_tab/);assert.deepEqual(params,[f.hash,f.last2,3,actor.id,true]);
 await tabs.lookupCustomer(actor,{cpf:raw});assert.deepEqual(params,[f.hash,f.last2]);assert.doesNotMatch(query,/WHERE c.phone/);
 console.log('PASS staff identity and CPF HMAC, explicit confirmation, no raw CPF in SQL');
})().catch(e=>{console.error(e);process.exitCode=1});
