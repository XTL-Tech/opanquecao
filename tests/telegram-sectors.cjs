'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon');
const route=require('../api/telegram-approval');
const id='11111111-1111-4111-8111-111111111111';
const env=process.env;
Object.assign(env,{VERCEL_ENV:'preview',TELEGRAM_SECTORS_ENV:'preview',TELEGRAM_CHAT_ID:'-999'});
for(const [sector,n] of [['COZINHA',1],['ENTREGAS',2]]){
 const p='TELEGRAM_'+sector+'_';
 env[p+'CHAT_ID']='-100'+n;
 env[p+'BOT_TOKEN']=n+':'+'x'.repeat(32);
 env[p+'WEBHOOK_SECRET']=String(n).repeat(40);
 env[p+'USERS']=JSON.stringify({11:'staff',12:'other'});
}
let reads=0,writes=0,role='kitchen',status='accepted',paid=false,active=true,qty=1;
const calls=[];
db.configured=()=>true;
db.staff=async()=>{reads++;return {active,role}};
db.run=async(sql,args)=>{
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
async function request(n,data,opts={}){
 const from={id:opts.uid||11,is_bot:!!opts.bot};
 const msg={message_id:3,chat:{id:opts.chat||-1000-n,type:opts.type||'supergroup'},from};
 const body=data?{callback_query:{id:'test',from,data,message:{...msg,from:{id:opts.author||n,is_bot:true}}}}:{message:{...msg,text:opts.text||'/fila'}};
 const res={setHeader(){},status(v){this.code=v;return this},json(){return this.code}};
 return route({method:opts.method||'POST',query:{sector:n===1?'cozinha':'entregas'},headers:{'x-telegram-bot-api-secret-token':opts.secret||String(n).repeat(40)},body},res);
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
 assert.equal(await request(1,null,{method:'GET'}),405);
 assert.equal(await request(1,null,{secret:'2'.repeat(40)}),403);
 env.TELEGRAM_SECTORS_ENV='production';assert.equal(await request(1),503);env.TELEGRAM_SECTORS_ENV='preview';
 env.TELEGRAM_COZINHA_CHAT_ID='-1002';assert.equal(await request(1),503);env.TELEGRAM_COZINHA_CHAT_ID='-1001';
 for(const opts of [{uid:20},{chat:-1002},{type:'private'},{bot:true},{text:'/caixa'}])await request(1,null,opts);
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
 await request(2,await show(2));assert.equal(status,'delivered');
 assert.equal(writes,4);
 console.log('PASS grupos, ambiente, permissões, resumo, Pix, concorrência, cozinha e entregas');
})().catch(e=>{console.error(e);process.exitCode=1});
