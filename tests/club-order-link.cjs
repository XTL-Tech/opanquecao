'use strict';
const assert=require('node:assert/strict');
const auth=require('../lib/customer-auth'),data=require('../lib/customer-accounts'),cpf=require('../lib/customer-cpf');
(async()=>{
 let calls=0;auth.config=()=>({origin:'https://example.test'});
 auth.originGuard=(req,cfg,write)=>{assert.equal(write,true);assert.equal(req.headers.origin,cfg.origin)};
 auth.actor=async()=>{calls++;return{subject:'account-authenticated'}};
 data.profile=async(subject)=>{assert.equal(subject,'account-authenticated');return{name:'Cliente Teste',phone:'51999999999',hasCpf:true}};
 const req={headers:{origin:'https://example.test'},body:{accountSubject:'attacker-account'}},name='Cliente Teste',phone='51999999999';
 assert.equal(await cpf.orderAccount(req,{type:'pickup'},name,phone,false,false),null);
 assert.equal(calls,0);
 assert.equal(await cpf.orderAccount(req,{type:'pickup'},name,phone,false,true),'account-authenticated');
 assert.equal(await cpf.orderAccount(req,{type:'delivery'},name,phone,true,false),'account-authenticated');
 await assert.rejects(()=>cpf.orderAccount(req,{type:'pickup'},name,'51988888888',false,true),e=>e.status===403);
 await assert.rejects(()=>cpf.orderAccount(req,{type:'table'},name,null,false,true),e=>e.status===403);
 auth.actor=async()=>{throw new auth.AccountError('Sessão expirada.',401)};
 await assert.rejects(()=>cpf.orderAccount(req,{type:'pickup'},name,phone,false,true),e=>e.status===401);
 console.log('PASS authenticated account linkage for optional pickup, mandatory delivery, guest unchanged, no client subject trust');
})().catch(e=>{console.error(e);process.exitCode=1});
