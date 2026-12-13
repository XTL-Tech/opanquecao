'use strict';
const assert=require('node:assert/strict'),db=require('../lib/backoffice-neon'),w=require('../lib/customer-wallet');
(async()=>{assert.equal(w.enabled(),false);assert.equal(await w.ready(),false);await assert.rejects(()=>w.snapshot('owner'),e=>e.status===503);
 process.env.PANQUECOINS_WALLET_ENABLED='true';let params;db.run=async(s,p)=>{params=p;return [{wallet:{creditedCents:'49',entries:[],issuanceEnabled:true,redeemEnabled:true},ready:true}]};
 assert.equal(await w.ready(),true);const v=await w.snapshot('owner');assert.deepEqual(params,['owner']);assert.equal(v.creditedCents,'49');assert.equal(v.issuanceEnabled,false);assert.equal(v.redeemEnabled,false);
 db.run=async()=>[{wallet:null}];await assert.rejects(()=>w.snapshot('other'),e=>e.status===403);
 console.log('PASS wallet API foundation: feature guard, session-scoped read, no issuance or redemption');
})().catch(e=>{console.error(e);process.exitCode=1});
