'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon');
const {handler,approvalEnabled,stageKeyboard}=require('../lib/telegram-approval');
const id='11111111-1111-4111-8111-111111111111';
const actor='22222222-2222-4222-8222-222222222222';
Object.assign(process.env,{VERCEL_ENV:'production',TELEGRAM_APPROVAL_ENABLED:'true',
 TELEGRAM_APPROVAL_WEBHOOK_SECRET:'a'.repeat(40),TELEGRAM_CHAT_ID:'-100123',
 TELEGRAM_BOT_TOKEN:'42:fake',TELEGRAM_APPROVAL_USERS:JSON.stringify({'123':actor})});
db.configured=()=>true;
let status='pending_customer',fee=null,type='pickup',active=true,updates=0,role='attendant',city='Nova Hartz',payment_status='pending',payment_method=null;
db.staff=async v=>v===actor?{active,role}:null;
db.getOrder=async()=>({status,delivery_fee_cents:fee,fulfillment:{type,city},origin:'site',telegram_state:'sent',payment_status,payment_method});
db.run=async(sql,params)=>{
 if(sql.includes('SET payment_status=')){
  assert.equal(params[1],actor);assert.match(sql,/dp.staff/);assert.equal(role,'manager');if(!['accepted','preparing','completed','out_for_delivery','delivered'].includes(status)||payment_status!=='pending')return [];
  payment_status='paid';payment_method=params[2]||'pix';updates++;return [await db.getOrder(id)];
 }
 if(sql.includes('SET status=$3')){
  assert.match(sql,/telegram_state='sent'/);assert.match(sql,/payment_status='paid'/);
  if(role!=='manager'||status!==params[3]||type!==params[4]||(params[5]&&(payment_status!=='paid'||payment_method!=='pix')))return [];
  status=params[2];updates++;return [await db.getOrder(id)];
 }
 assert.match(sql,/status IN \('pending_customer','awaiting_acceptance'\)/);
 if(sql.includes("SET status='cancelled'")){assert.match(sql,/payment_status='pending'/);assert.equal(params[1],actor);assert.match(sql,/dp.staff/);assert.deepEqual(params,[id,actor]);if(!active||role!=='manager'||!['pending_customer','awaiting_acceptance'].includes(status))return [];status='cancelled';updates++;return [{request_id:id}];}
 assert.match(sql,/delivery_fee_cents IS NOT NULL/);
 assert.match(sql,/telegram_state='sent'/);
 if(params[1]===actor)assert.match(sql,/EXISTS\(SELECT 1 FROM dp.staff/);
 assert.deepEqual(params,[id,actor]);
 if(!active||!['pending_customer','awaiting_acceptance'].includes(status)||(type==='delivery'&&fee===null))return [];
 status='accepted';updates++;return[{request_id:id,status}];
};
const calls=[];
global.fetch=async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return{ok:true,json:async()=>({ok:true})};};
const run=async({kind='supergroup',author=42,user=123,chat=-100123,secret='a'.repeat(40),data='accept:'+id,text}={})=>{
 const res={code:0,setHeader(){},status(n){this.code=n;return this},json(v){this.body=v;return this}};
 await handler({method:'POST',headers:{'x-telegram-bot-api-secret-token':secret},body:{callback_query:{
 id:'callback',data,from:{id:user,is_bot:false},message:{from:{id:author,is_bot:true},message_id:10,chat:{id:chat,type:kind},text,reply_markup:{inline_keyboard:[[{url:'https://wa.me/5551999999999?text=oi'}]]}}
 }}},res);return res;
};
(async()=>{
 assert.equal(approvalEnabled(),true);
 assert.equal((await run({secret:'wrong'})).code,403);assert.equal(updates,0);
 assert.equal((await run({user:999})).code,200);assert.equal(updates,0);
 assert.equal((await run({chat:-100999})).code,200);assert.equal(updates,0);
 active=false;await run();assert.equal(updates,0);active=true;
 type='delivery';await run();assert.equal(updates,0);
 fee=700;await run();assert.equal(status,'accepted');assert.equal(updates,1);
 const edit=calls.find(c=>c.url.endsWith('/editMessageCaption'));
 assert.match(edit.body.caption,/PEDIDO ACEITO/);assert.ok(edit.body.reply_markup.inline_keyboard.flat().some(b=>b.url?.startsWith('https://wa.me/5551999999999?text=')&&decodeURIComponent(b.url).includes('pedido aceito')));
 await run();assert.equal(updates,1);
 status='cancelled';await run();assert.equal(updates,1);
 status='pending_customer';role='attendant';await run({data:'reject:'+id,text:'Pedido fictício'});assert.equal(status,'pending_customer');
 role='manager';await run({data:'reject:'+id,text:'Pedido fictício'});assert.equal(status,'cancelled');assert.equal(updates,2);
 assert.match(calls.filter(c=>c.url.endsWith('/editMessageText')).at(-1).body.text,/PEDIDO NEGADO/);
 await run({data:'reject:'+id,text:'Pedido fictício'});assert.equal(updates,2);
 status='pending_customer';await run({text:'Pedido fictício'});assert.equal(status,'accepted');assert.equal(updates,3);
 assert.match(calls.filter(c=>c.url.endsWith('/editMessageText')).at(-1).body.text,/PEDIDO ACEITO/);
 const click=action=>run({data:action+':'+id,text:'Pedido fictício'});
 assert.equal(stageKeyboard(id,await db.getOrder(id),[])[0][0].callback_data,'ready:'+id);
 await click('ready');assert.equal(status,'completed');await click('ready');assert.equal(status,'completed');await click('finish');assert.equal(status,'completed');
 await click('dispatch');assert.equal(status,'out_for_delivery');await click('deliver');assert.equal(status,'delivered');
 status='accepted';type='pickup';await click('ready');await click('dispatch');assert.equal(status,'completed');await click('finish');assert.equal(status,'delivered');
 status='accepted';type='delivery';city='Parobé';payment_status='pending';payment_method=null;
 assert.equal(stageKeyboard(id,await db.getOrder(id),[])[0][0].callback_data,'pix_confirm:'+id);
 await click('ready');assert.equal(status,'accepted');await click('pix_confirm');assert.equal(payment_status,'paid');await click('ready');assert.equal(status,'completed');
 assert.match(require('../lib/telegram-approval').customerMessage(id,{status:'out_for_delivery',fulfillment:{type:'delivery'}}),/saiu para entrega/);
 assert.match(require('../lib/telegram-approval').customerMessage(id,{status:'completed',fulfillment:{type:'pickup'}}),/retirada/);
 status='delivered';city='Nova Hartz';payment_status='pending';payment_method=null;
 assert.ok(stageKeyboard(id,await db.getOrder(id),[]).flat().some(b=>b.callback_data==='pay_debit:'+id));
 await click('pay_debit');assert.equal(payment_status,'paid');assert.equal(payment_method,'debit');
 await click('pay_cash');assert.equal(payment_method,'debit');
 status='preparing';active=false;await click('ready');assert.equal(status,'preparing');active=true;
 process.env.DIGITAL_ORDERS_ENABLED='true';
 role='attendant';status='pending_customer';payment_status='pending';fee=null;
 const member=(action,opts={})=>run({kind:'supergroup',user:123,data:action+':'+id,...opts});
 fee=700;
 await member('accept',{chat:-100999});await member('accept',{kind:'private'});
 assert.equal(status,'pending_customer');fee=null;
 await member('accept');assert.equal(status,'pending_customer');
 fee=700;
 await member('reject');await member('accept',{user:999});await member('accept',{author:77});assert.equal(status,'pending_customer');
 role='manager';
 await member('reject');assert.equal(status,'cancelled');
 status='pending_customer';
 await member('accept');assert.equal(status,'accepted');
 city='Parobé';await member('ready');assert.equal(status,'accepted');
 await member('pix_confirm');assert.equal(payment_status,'paid');
 city='Nova Hartz';await member('ready');assert.equal(status,'completed');
 await member('dispatch');assert.equal(status,'out_for_delivery');
 await member('deliver');assert.equal(status,'delivered');
 payment_status='pending';await member('pay_cash');assert.equal(payment_method,'cash');
 status='pending_customer';payment_status='pending';await member('accept',{user:123});assert.equal(status,'accepted');
 let reports=0,fees=0;
 require('../lib/telegram-cash').manual=async()=>{reports++};
 db.run=async(sql,args)=>{assert.match(sql,/dp.staff/);assert.match(sql,/delivery_fee_cents IS NULL/);assert.deepEqual(args,['ABCDEF12',1050,actor]);fees++;return []};
 const command=async(text,chat=-100123,user=123)=>handler({method:'POST',headers:{'x-telegram-bot-api-secret-token':'a'.repeat(40)},body:{message:{message_id:10,text,chat:{id:chat,type:'group'},from:{id:user,is_bot:false}}}},{setHeader(){},status(){return this},json(){}});
 await command('/caixa hoje',-100123,999);await command('/caixa hoje',-999);await command('/caixa hoje');await command('/frete ABCDEF12 10,50');
 assert.equal(reports,1);assert.equal(fees,1);
 let qaStatus='awaiting_acceptance',reads=0;
 db.run=async(sql,args)=>{
  assert.match(sql,/dp.telegram_qa_orders/);assert.match(sql,/24 hours/);
  assert.deepEqual(args.slice(0,2),[id,10]);reads++;
  if(sql.startsWith('UPDATE')){
   assert.match(sql,/updated_by=\$4/);assert.match(sql,/dp.staff/);
   assert.equal(args[3],actor);assert.equal(args[4],qaStatus);qaStatus=args[2];
  }
  return [{status:qaStatus}];
 };
 await member('qa:accept',{chat:-100999});await member('qa:accept',{kind:'private'});assert.equal(reads,0);
 for(const action of ['accept','ready','dispatch','deliver'])await member('qa:'+action);
 assert.equal(qaStatus,'delivered');
 qaStatus='awaiting_acceptance';await member('qa:reject');assert.equal(qaStatus,'cancelled');
 const routed=require('../api/telegram-approval');
 const route=async(method,query,headers={})=>{const res={code:0,setHeader(){},status(n){this.code=n;return this},json(v){this.body=v;return this}};await routed({method,query,headers,body:{}},res);return res;};
 assert.equal((await route('GET',{setup:'1'})).code,401);
 assert.equal((await route('POST',{setup:'1'},{host:'opanquecao.vercel.app',origin:'https://example.invalid'})).code,403);
 assert.equal((await route('POST',{},{})).code,403);
 process.env.VERCEL_ENV='preview';assert.equal(approvalEnabled(),false);assert.equal((await run()).code,503);
 console.log('PASS Telegram approval: webhook secret, staff and group permissions, chat, fee, atomic acceptance and replay.');
})().catch(e=>{console.error(e);process.exitCode=1;});
