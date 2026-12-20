'use strict';
const assert=require('node:assert/strict');
const {createHandler}=require('../lib/telegram-store-notice');
(async()=>{
const env={VERCEL_ENV:'production',STORE_NOTICE_SECRET:'a'.repeat(64),TELEGRAM_CHAT_ID:'-100123',TELEGRAM_BOT_TOKEN:'42:fake'};
const stamp=new Date('2026-12-20T22:00:00Z'), sent=[];
let status={enabled:true,open:true};
const call=(handler,open=true,authorization='Bearer '+env.STORE_NOTICE_SECRET,method='POST')=>{
const res={status(n){this.code=n;return this},json(body){this.body=body;return this},setHeader(){}};
return handler({method,headers:{authorization},body:{open}},res).then(()=>res);
};
const create=(override={})=>createHandler({env,load:async()=>status,send:async(_,o)=>{sent.push(JSON.parse(o.body));return Response.json({ok:true,result:{message_id:1}})},now:()=>stamp,...override});
const route=create();
assert.equal((await call(route,true,'Bearer test')).code,401);
assert.equal((await call(route,true,undefined,'GET')).code,405);
assert.equal((await call(route,false)).code,409);
assert.equal((await call(create({env:{...env,VERCEL_ENV:'preview'}}))).code,503);
assert.equal(sent.length,0);
assert.equal((await call(route)).code,200);
assert.match(sent[0].text,/aberto · 19:00/);assert.equal(sent[0].chat_id,'-100123');
status={enabled:true,open:false,unknown:true};assert.equal((await call(route,false)).code,503);
status={enabled:true,open:false};assert.equal((await call(route,false)).code,200);
assert.match(sent[1].text,/fechado/);assert.equal(sent.length,2);
const {default:worker,StoreNotices}=await import('../cloudflare/store-notices/worker.mjs');
assert.equal(worker.fetch().status,404);
let last,queue=Promise.resolve(),current=Response.json({enabled:true,open:false}),notice=[],out=200,abortDelivery=false;
const ctx={storage:{get:async()=>last,put:async(_,v)=>{last=v}},blockConcurrencyWhile:f=>{const p=queue.then(f);queue=p.catch(()=>{});return p;}};
global.fetch=async (url,o)=>{
 if(url.endsWith('/api/store-status'))return current.clone();
 assert.equal(o.headers.Authorization,'Bearer '+env.STORE_NOTICE_SECRET);
 notice.push(JSON.parse(o.body).open);
 if(abortDelivery)throw Error('ambiguous');
 return Response.json({ok:out===200},{status:out});
};
const durable=new StoreNotices(ctx,env),tick=()=>durable.fetch();
assert.equal((await tick()).status,204);assert.equal(last,false);assert.deepEqual(notice,[]);
current=Response.json({enabled:true,open:true});await Promise.all(Array.from({length:5},tick));assert.deepEqual(notice,[true]);
current=Response.json({enabled:true,open:false,unknown:true},{status:503});assert.equal((await tick()).status,503);assert.equal(last,true);
current=Response.json({enabled:true,open:false});abortDelivery=true;assert.equal((await tick()).status,503);
abortDelivery=false;await tick();assert.deepEqual(notice,[true,false]);
current=Response.json({enabled:true,open:true});out=409;await tick();assert.equal(last,false);
out=200;await tick();assert.equal(last,true);
assert.deepEqual(notice,[true,false,true,true]); // 409 did not reach Telegram.
console.log('PASS: initial silence, real transitions, concurrent ticks, no false closing/duplicates and isolated authentication.');
})().catch(err=>{console.error(err);process.exitCode=1});
