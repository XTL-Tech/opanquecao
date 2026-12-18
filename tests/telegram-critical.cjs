'use strict';
// Todos os serviços são simulados. Não há credenciais nem acesso a grupos reais.
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon'),daily=require('../lib/telegram-daily');
const boards=require('../lib/telegram-boards'),api=require('../api/telegram-approval');
const env=process.env,areas=Object.keys(daily.areas);
const id='22222222-2222-4222-8222-222222222222';
Object.assign(env,{VERCEL_ENV:'preview',TELEGRAM_DAILY_ENV:'preview',VERCEL_URL:'teste.invalid',CRON_SECRET:'t'.repeat(36)});
const tokens={},users={};
for(const [i,a] of areas.entries()){
 const prefix=a==='pedidos'?'TELEGRAM_':'TELEGRAM_'+a.toUpperCase()+'_';
 env[prefix+'CHAT_ID']=String(-10000-i);
 users[a]={11:'staff',12:'second',13:'attendant'};
 if(a==='producao'||a==='logistica')users[a]={11:'staff',14:a==='producao'?'kitchen':'courier'};
 else if(['financeiro','estoque','gestao'].includes(a))users[a]={11:'staff'};
 if(daily.routes[a]){
  env[prefix+'BOT_TOKEN']=(500+i)+':'+'x'.repeat(33);
  tokens[env[prefix+'BOT_TOKEN']]=a;
  env[prefix+(i?'':'APPROVAL_')+'WEBHOOK_SECRET']=String(i).repeat(40);
  env['TELEGRAM_PREVIEW_'+a.toUpperCase()+'_USERNAME']='homologacao_'+a+'_bot';
 }
}
const role=id=>['attendant','kitchen','courier'].includes(id)?id:'manager';
env.TELEGRAM_DAILY_USERS=JSON.stringify(users);
let order={origin:'site',telegram_state:'sent',status:'accepted',payment_status:'pending',subtotal_cents:1200,
 fulfillment:{type:'delivery',city:'Parobé'},delivery_fee_cents:3500};
let writes=0,seq=0,registration,pins=0,taskCount=0,problem,failNext,reminder,attempts=0;
const seen=new Set(),calls=[];
db.configured=()=>true;
db.staff=async id=>({active:true,role:role(id)});
db.getOrder=async()=>({...order});
db.run=async(sql,p=[])=>{
 if(sql.includes('LIMIT 0')||sql.startsWith('DELETE FROM dp.telegram_updates'))return [];
 if(sql.startsWith('SELECT user_id,role'))return p[0].map(x=>({user_id:x,role:role(x)}));
 if(sql.startsWith('INSERT INTO dp.telegram_updates')){
  if(seen.has(p.join()))return [];
  seen.add(p.join());return [{}];
 }
 if(sql.includes('WITH work AS'))return [{waiting:2,late:1,ready:1,pix:1,stock:3,tracked:10,contacts:2,
  returned:1,fee:1,cooking:0,counter:0,dispatch:2,moving:1,unpaid:3,issues:1,present:2,alerts:0,failures:0,
  tasks:{gestao:taskCount}}];
 if(sql.startsWith('SELECT task '))return [];
 if(sql.includes('AS open_count'))return [{open_count:1,delayed:0}];
 if(sql.startsWith('UPDATE dp.orders SET payment_status')){
  assert.equal(p[1],'staff');assert.match(sql,/dp.staff/);
  writes++;order.payment_status='paid';order.payment_method='pix';return [order];
 }
 if(sql.startsWith('INSERT INTO dp.telegram_boards')){
  registration=registration||{area:p[0],chat_id:p[1],bot_id:p[2],message_id:p[3],pinned:false,failures:0};
  return [registration];
 }
 if(sql.startsWith('UPDATE dp.telegram_boards SET lease='))return [{pinned:registration.pinned}];
 if(sql.startsWith('UPDATE dp.telegram_boards SET digest=')){
  registration.digest=p[5];registration.pinned=true;registration.failures=0;return [];
 }
 if(sql.startsWith('UPDATE dp.telegram_boards SET failures=')){registration.failures++;return [];}
 if(sql.startsWith('SELECT area,chat_id'))return registration?[registration]:[];
 if(sql.startsWith('INSERT INTO dp.telegram_daily')){taskCount++;return [];}
 if(sql.startsWith('INSERT INTO dp.telegram_reminders')){
  if(reminder&&reminder!=='retry')return [];
  attempts++;reminder='claimed';return [{attempts}];
 }
 if(sql.startsWith('UPDATE dp.telegram_reminders')){
  if(p.length)reminder=p[3]||'sent';return [];
 }
 if(sql.includes('telegram_guide')||sql.includes('telegram_bot_messages'))return [];
 throw Error('SQL inesperado '+sql.slice(0,45));
};
global.fetch=async(url,opts)=>{
 const method=url.split('/').at(-1),body=JSON.parse(opts.body);
 const route=tokens[url.split('/bot')[1].split('/')[0]];
 assert.ok(route);
 const c=daily.config(route);
 calls.push({method,body});
 if(failNext&&['editMessageText','sendMessage'].includes(method)){
  const error=failNext;failNext=null;
  if(error==='timeout')throw Error('timeout');
  return {ok:false,status:429,json:async()=>({ok:false,parameters:{retry_after:45}})};
 }
 let result=true;
 if(method==='pinChatMessage'){pins++;assert.equal(body.disable_notification,true);}
 if(method==='sendMessage')result={message_id:19};
 if(method==='getMe')result={id:Number(c.bot),is_bot:true,username:env['TELEGRAM_PREVIEW_'+route.toUpperCase()+'_USERNAME']};
 if(method==='getChat'){
  const a=areas.find(x=>daily.config(x).chat===body.chat_id);
  result={id:Number(body.chat_id),type:'supergroup',title:'Panquecão · '+daily.areas[a][0]};
 }
 if(method==='getChatMember')result={status:'administrator',can_pin_messages:true,user:{id:Number(c.bot)}};
 if(method==='getWebhookInfo')result={url:problem?'https://outro.invalid':'https://teste.invalid/api/telegram-approval'+(route==='pedidos'?'':'?bot='+route)};
 return {ok:true,json:async()=>({ok:true,result})};
};
const res={setHeader(){},status(n){this.code=n;return this},json(b){this.data=b;return this.code}};
async function post(area,data,uid=11,update=++seq,mid=8){
 const c=daily.config(area),from={id:uid,is_bot:false},msg={message_id:mid,chat:{id:Number(c.chat),type:'supergroup'},from};
 const body=data.startsWith('/')?{message:{...msg,text:data}}:{callback_query:{id:'q',from,data,message:{
  ...msg,text:'Pedido fictício',from:{id:Number(c.bot),is_bot:true}
 }}};
 body.update_id=update;
 return api({method:'POST',query:{bot:c.route},headers:{'x-telegram-bot-api-secret-token':c.secret},body},res);
}
const last=method=>calls.filter(x=>x.method===method).at(-1)?.body;
const button=method=>last(method).reply_markup.inline_keyboard[0][0].callback_data;
const get=(key,secret=env.CRON_SECRET)=>api({method:'GET',query:{[key]:'1'},headers:{authorization:'Bearer '+secret}},res);
(async()=>{
 for(const bad of [{11:'service:telegram-group'},{11:'staff',12:'staff'},{0:'staff'}]){
  env.TELEGRAM_DAILY_USERS=JSON.stringify({pedidos:bad});assert.equal(daily.config('pedidos'),undefined);
 }
 env.TELEGRAM_DAILY_USERS=JSON.stringify(users);
 assert.equal(await get('check','wrong'),401);assert.equal(calls.length,0);
 assert.equal(await get('check'),200);assert.equal(Object.keys(res.data.bots.gestao.groups).length,5);
 assert.doesNotMatch(JSON.stringify(res.data),/staff|invalid|10000|xxxxx/);
 assert.equal(calls.filter(c=>!c.method.startsWith('get')).length,0);
 problem=true;assert.equal(await get('check'),503);problem=false;
 await post('pedidos','bo:d:caixa');assert.match(last('answerCallbackQuery').text,/setor/);
 await post('pedidos','bo:home');assert.doesNotMatch(JSON.stringify(last('editMessageText')),/Tesouraria|Despesas/);
 await post('pedidos','bo:op:treasury',13);assert.match(last('answerCallbackQuery').text,/gestão/);
 await post('pedidos','ready:'+id);assert.match(last('answerCallbackQuery').text,/Produção/);
 await post('pedidos','pix_confirm:'+id,13);assert.equal(last('editMessageReplyMarkup'),undefined);
 await post('pedidos','pix_confirm:'+id);
 assert.equal(writes,0);
 const proof=button('editMessageReplyMarkup');assert.ok(Buffer.byteLength(proof)<=64);
 await post('pedidos',proof,12);await post('pedidos',proof,11,2001,22);
 order.delivery_fee_cents=4000;await post('pedidos',proof);assert.equal(writes,0);
 order.delivery_fee_cents=3500;
 await post('pedidos',proof,11,2002);await post('pedidos',proof,11,2002);
 assert.equal(writes,1);assert.match(last('answerCallbackQuery').text,/já recebida/);
 env.TELEGRAM_BOARDS_ENABLED='true';
 await post('gestao','fixar');
 const token=button('editMessageText');
 assert.match(token,/^pin:/);
 await post('gestao',token,11,2003,3);assert.equal(pins,0);
 await post('gestao',token);assert.equal(pins,1);assert.equal(button('editMessageText'),'abrir');
 const n=calls.filter(c=>c.method==='editMessageText').length;
 await post('gestao','abrir');assert.match(last('sendMessage').text,/Gestão/);
 assert.equal(calls.filter(c=>c.method==='editMessageText').length,n);
 await post('gestao','resumo');assert.match(last('editMessageText').text,/Pix pendente · 1/);
 await post('gestao','done:'+require('../lib/backoffice-core').businessDate()+':0',11,9000,19);
 assert.equal(taskCount,1);assert.match(last('editMessageText').text,/1\/3/);
 assert.equal(last('editMessageText').message_id,8);
 taskCount=2;failNext='timeout';assert.equal(await boards.refresh(),1);assert.equal(registration.failures,1);
 assert.equal(await boards.refresh(),0);assert.equal(registration.failures,0);assert.equal(pins,1);
 const oldChat=registration.chat_id;registration.chat_id='-3456789';const count=calls.length;
 assert.equal(await boards.refresh(),1);assert.equal(calls.length,count);registration.chat_id=oldChat;
 env.TELEGRAM_BOARDS_ENABLED='false';
 env.TELEGRAM_DAILY_SCHEDULE=JSON.stringify({gestao:Array.from({length:24},(_,i)=>String(i).padStart(2,'0'))});
 failNext='timeout';assert.equal(await get('daily'),503);assert.equal(reminder,'uncertain');
 await get('daily');assert.equal(attempts,1);
 reminder=null;attempts=0;failNext='limit';await get('daily');assert.equal(reminder,'retry');
 await get('daily');assert.equal(reminder,'sent');await get('daily');assert.equal(attempts,2);
 console.log('PASS autor e valor da confirmação, replay, painel único, recuperação e diagnóstico sem envio');
})().catch(e=>{console.error(e);process.exitCode=1;});
