'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon');
const panel=require('../lib/telegram-panel');
const {convert,format}=require('../lib/telegram-guide');
Object.assign(process.env,{DIGITAL_ORDERS_ENABLED:'true',PANQUECOINS_PRESENTIAL_ENABLED:'true'});
let draft,body,updates=0,deleted=[],mid=10,uid=22;
const config={chat:'-1001',token:'42:mock'};
db.staff=async()=>({email:'telegram-group@service.invalid',role:'manager',active:true});
db.upsertCustomer=async data=>{assert.equal(data.name,'Ana Teste');updates++;return data};
db.run=async(sql,p)=>{
 if(sql.startsWith('INSERT INTO dp.telegram_guide'))draft=p;
 if(sql.startsWith('DELETE FROM dp.telegram_guide')&&draft&&draft[1]===p[1]&&draft[2]===p[2]&&(!p[3]||draft[3]===p[3])){
  const payload=draft[4];draft=null;return [{payload}];
 }
 if(sql.startsWith('INSERT INTO dp.telegram_panel_actions'))return [{id:p[0]}];
 if(sql.startsWith('SELECT message_id FROM dp.telegram_bot_messages'))return [{message_id:55}];
 return [];
};
global.fetch=async(url,opts)=>{
 body=JSON.parse(opts.body);
 if(url.endsWith('deleteMessage'))deleted.push(body.message_id);
 return {ok:true,json:async()=>({ok:true,result:{message_id:body.message_id||11}})};
};
const chat={id:-1001,type:'supergroup'};
const from=()=>({is_bot:false,id:uid});
const tap=data=>panel.handle({...config},{callback_query:{data,from:from(),message:{chat,message_id:11}}},async()=>{});
const reply=(text,author=42)=>panel.handle({...config},{message:{text,chat,from:from(),message_id:++mid,reply_to_message:{message_id:11,from:{id:author,is_bot:true}}}},async()=>{});
const press=label=>body.reply_markup.inline_keyboard.flat().find(b=>b.text===label).callback_data;
(async()=>{
 assert.equal(convert('totalCents','12,50'),1250);
 assert.equal(convert('date','16/12/2026'),'2026-12-16');
 assert.throws(()=>convert('priceCents','12.543'));
 assert.match(format('orders',{orders:[{ref_code:'ABC',status:'accepted'}]}),/Aceito/);
 await tap('bo:op:customer_save');assert.match(body.text,/nome/);
 await reply('Ana Teste');assert.match(body.text,/telefone/);assert.ok(!draft[4].includes('Ana Teste'));
 await reply('51999999999');await tap(press('Pular'));assert.match(body.text,/Confira/);
 const yes=press('Confirmar');
 uid=88;await tap(yes);assert.equal(updates,0);
 uid=22;await tap(yes);await tap(yes);assert.equal(updates,1);
 await tap('bo:op:ingredient_purchase_save');await tap(press('Cancelar'));assert.ok(!draft);
 await reply('/limpar',77);assert.deepEqual(deleted,[]);
 await reply('/limpar');assert.deepEqual(deleted,[11]);
 assert.equal((await panel.cleanup(config)).removed,1);assert.deepEqual(deleted,[11,55]);
 console.log('PASS guided form, confirmation, cancellation, replay, bot-only cleanup');
})().catch(e=>{console.error(e);process.exitCode=1;});