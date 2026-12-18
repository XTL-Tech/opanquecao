'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon');
const route=require('../api/telegram-approval');
const id='11111111-1111-4111-8111-111111111111';
const env=process.env;
const users={11:'staff',12:'other'};
Object.assign(env,{VERCEL_ENV:'preview',TELEGRAM_DAILY_ENV:'preview',TELEGRAM_CHAT_ID:'-999',
 TELEGRAM_BOT_TOKEN:'1:'+'x'.repeat(32),TELEGRAM_APPROVAL_WEBHOOK_SECRET:'1'.repeat(40),
 TELEGRAM_PRODUCAO_CHAT_ID:'-1001',TELEGRAM_LOGISTICA_CHAT_ID:'-1002',
 TELEGRAM_DAILY_USERS:JSON.stringify({producao:users,logistica:users})});
let reads=0,writes=0,role='kitchen',status='accepted',paid=false,active=true,qty=1;
const calls=[];
db.configured=()=>true;
db.staff=async()=>{reads++;return {active,role}};
db.run=async(sql,args)=>{
 if(sql.startsWith('INSERT INTO dp.telegram_updates'))return [{}];
 if(sql.startsWith("SELECT fulfillment->>'street'")){
  assert.deepEqual(args,[id,'staff']);assert.match(sql,/courier_id=\$2/);return [{street:'Rua de teste',number:'12'}];
 }
 if(sql.startsWith('SELECT')){
  assert.doesNotMatch(sql,/customer_phone|JOIN dp.customers|street/);
  return [{request_id:id,ref_code:'ABC12345',items:[{product:'Frango',quantity:qty,note:'Sem sal'}],status,
   customer_phone:'SEGREDO',customer_name:'SEGREDO',fulfillment:{city:'Parobé',street:'SEGREDO',neighborhood:'Centro'}}];
 }
 assert.match(sql,/payment_status='paid' AND payment_method='pix'/);
 assert.match(sql,/delivery_fee_cents IS NOT NULL/);
 assert.match(sql,/AND status=\$\d+ RETURNING request_id,status$/);
 assert.deepEqual(args.at(-2),['Parobé','Sapiranga']);
 if(!paid||args.at(-1)!==status)return [];
 assert.equal(args[1],'staff');
 if(role==='courier')assert.match(sql,status==='completed'?/courier_id IS NULL/:/courier_id=\$2/);
 status=role==='kitchen'?args[2]:status==='completed'?'out_for_delivery':'delivered';
 writes++;return [{request_id:id,status}];
};
global.fetch=async(url,opt)=>{
 const body=JSON.parse(opt.body);
 calls.push(body);
 return {ok:true,json:async()=>({ok:true})};
};
let sequence=0;
async function request(n,data,opts={}){
 const from={id:opts.uid||11,is_bot:!!opts.bot};
 const msg={message_id:3,chat:{id:opts.chat||-1000-n,type:opts.type||'supergroup'},from};
 const body=data?{callback_query:{id:'test',from,data,message:{...msg,from:{id:opts.author||1,is_bot:true}}}}:{message:{...msg,text:opts.text||'/fila'}};
 const res={setHeader(){},status(v){this.code=v;return this},json(){return this.code}};
 body.update_id=opts.updateId??++sequence;
 return route({method:opts.method||'POST',query:{},headers:{'x-telegram-bot-api-secret-token':opts.secret||'1'.repeat(40)},body},res);
}
function button(){
 const last=calls.at(-1);
 assert.doesNotMatch(JSON.stringify(last),/SEGREDO|11111111-1111/);
 return last.reply_markup.inline_keyboard[0][0].callback_data;
}
async function show(n){
 await request(n);
 const view=button();
 await request(n,view);
 assert.match(calls.at(-1).text,n===1?/Sem sal/:/Centro/);
 return button();
}
(async()=>{
 assert.equal(await request(1,null,{method:'PUT'}),400);
 assert.equal(await request(1,null,{secret:'2'.repeat(40)}),403);
 env.TELEGRAM_DAILY_ENV='production';assert.equal(await request(1),503);env.TELEGRAM_DAILY_ENV='preview';
 env.TELEGRAM_PRODUCAO_CHAT_ID='-1002';assert.equal(await request(2),503);env.TELEGRAM_PRODUCAO_CHAT_ID='-1001';
 for(const opts of [{uid:20},{chat:-3456},{type:'private'},{bot:true},{text:'/caixa'}])await request(1,null,opts);
 await request(1,'fila:0',{author:2});
 assert.equal(reads,0);
 active=false;await request(1);active=true;await request(2);
 assert.equal(calls.length,0);
 await request(1);
 const view=button();
 await request(1,view.replace('ver:','confirmar:'));
 assert.match(calls.at(-1).text,/alterado/);
 const confirm=await show(1);
 await request(1,confirm);
 assert.match(calls.at(-1).text,/Pix/);
 paid=true;
 await request(1,confirm,{uid:12});
 await request(1,'pay_cash:'+id);
 qty=2;await request(1,confirm);
 assert.equal(writes,0);
 const fresh=await show(1);
 await request(1,fresh);await request(1,fresh);
 assert.equal(writes,1);assert.equal(status,'preparing');
 await request(1,await show(1));assert.equal(status,'completed');
 role='courier';
 await request(2,await show(2));assert.equal(status,'out_for_delivery');
 const deliver=await show(2);
 const address=calls.at(-1).reply_markup.inline_keyboard[1][0].callback_data;
 await request(2,address,{uid:12});assert.doesNotMatch(calls.at(-1).text,/Rua de teste/);
 await request(2,address);assert.match(calls.at(-1).text,/Rua de teste/);
 assert.equal(calls.at(-1).show_alert,true);assert.equal(calls.at(-1).chat_id,undefined);
 await request(2,deliver);assert.equal(status,'delivered');
 await request(2,address);assert.doesNotMatch(calls.at(-1).text,/Rua de teste/);
 assert.equal(writes,4);
 console.log('PASS grupos, ambiente, permissões, resumo, Pix, concorrência, cozinha e entregas');
})().catch(e=>{console.error(e);process.exitCode=1});
