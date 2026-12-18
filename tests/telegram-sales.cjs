'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon');
const panel=require('../lib/telegram-panel');
const {convert,format}=require('../lib/telegram-guide');
Object.assign(process.env,{DIGITAL_ORDERS_ENABLED:'true',PANQUECOINS_PRESENTIAL_ENABLED:'true'});
let draft,body,updates=0,deleted=[],mid=10,uid=22;
const config={chat:'-1001',token:'42:mock',actor:{id:'staff',role:'manager'}};
db.staff=async()=>({role:'manager',active:true});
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
const {actions}=require('../lib/telegram-desk');
const {randomUUID}=require('node:crypto');
const orders=[],table=randomUUID();
const mock=db.run;
db.getCatalog=async()=>({revision:1,catalog:{categorias:[{id:'bebidas',titulo:'Bebidas',itens:[{nome:'Suco',preco:'R$ 5,00'},{nome:'Água',preco:'R$ 3,00'}]}]}});
db.upsertCustomer=async d=>({id:randomUUID(),...d});
db.createOrder=async d=>{
 assert.equal(d.operatorId,'staff');
 const record={request_id:d.requestId,ref_code:d.requestId.slice(0,8),customer_name:d.customer.name,items:d.items,fulfillment:d.fulfillment,delivery_fee_cents:d.deliveryFeeCents,status:d.status,payment_status:'pending',subtotal_cents:d.items.reduce((n,x)=>n+x.quantity*x.cents,0)};
 orders.push(record);return {record};
};
db.getOrder=async id=>orders.find(o=>o.request_id===id);
db.patchOrder=async(id,where,patch)=>Object.assign(await db.getOrder(id),patch);
let closed=false,paid=false;const expense=randomUUID();
db.run=async(sql,p)=>{
 if(sql.startsWith('SELECT r.id,r.description')||sql.startsWith('SELECT description,amount_cents'))return paid?[]:[{id:expense,description:'Gás',amount_cents:12000,due_on:'2026-12-17'}];
 if(sql.startsWith('INSERT INTO dp.operating_cost_payments')){assert.equal(p[0],expense);assert.equal(paid,false);paid=true;return [{record_id:expense}]}
 if(sql.startsWith('SELECT o.request_id'))return orders.filter(o=>p.includes(o.request_id)||p.includes(o.comanda_id));
 if(sql.includes('FROM dp.comandas t LEFT JOIN')||sql.includes('FROM dp.comandas t JOIN'))return [{id:table,table_number:5,customer_name:'Teste',total_cents:1300,pending_cents:0,unfinished:orders.some(o=>o.status!=='delivered'||o.payment_status!=='paid')?1:0}];
 if(sql.includes('dp.club_close_tab')||sql.includes('dp.close_comanda')){closed=true;return [{id:table}]}
 return mock(sql,p);
};
const click=async name=>{
 const keys=body.reply_markup.inline_keyboard.flat();
 for(const b of keys)assert.ok(Buffer.byteLength(b.callback_data)<=64);
 const b=keys.find(x=>x.text.startsWith(name));assert.ok(b,'Esperava '+name+' em '+body.text+' '+keys.map(x=>x.text));
 await tap(b.callback_data);
};
const choose=async(...names)=>{for(const n of names)await click(n)};
(async()=>{
 await tap('bo:op:manual_order');await click('Entrega');
 await reply('Ana Teste');await reply('51999999999');
 await choose('Parobé','Outro bairro');await reply('Centro');await reply('Rua de Teste');await reply('15');
 await choose('Pular','Bebidas','Suco','Único','2','Pular','Adicionar produto','Bebidas','Água','Único','1','Pular','Conferir pedido');
 assert.match(body.text,/48,00/);assert.match(body.text,/Pix antecipado/);
 await click('Confirmar');assert.equal(orders.length,1);
 const o=orders[0];assert.equal(o.delivery_fee_cents,3500);assert.equal(o.items.length,2);
 await choose('Abrir pedido','Aceitar','Confirmar');assert.equal(o.status,'accepted');
 assert.ok(!actions(o).allowed.includes('preparing'));
 await choose('Abrir pedido','Conferir Pix','Confirmar');assert.equal(o.payment_method,'pix');
 for(const [label,next] of [['Começar preparo','preparing'],['Marcar pronto','completed'],['Saiu para entrega','out_for_delivery'],['Concluir','delivered']]){
  await choose('Abrir pedido',label,'Confirmar');assert.equal(o.status,next);
 }
 const tabOrder={...o,request_id:randomUUID(),comanda_id:table,status:'accepted',payment_status:'pending',fulfillment:{type:'table',table:'5'}};
 orders.push(tabOrder);
 await tap('bo:d:mesa:'+table+':0');assert.match(body.text,/Para fechar/);
 assert.ok(!body.reply_markup.inline_keyboard.flat().some(b=>b.text==='Fechar comanda'));
 await tap('bo:d:fechar:'+table);assert.equal(closed,false);
 await choose('#','Marcar pronto','Confirmar','Abrir pedido','Concluir','Confirmar','Abrir pedido','Registrar recebimento','Dinheiro','Confirmar');
 await tap('bo:d:mesa:'+table+':0');await choose('Fechar comanda','Confirmar');assert.ok(closed);
 await tap('bo:d:despesas');await choose('R$', 'Hoje','Confirmar');assert.ok(paid);
 await tap('bo:d:despesas');assert.match(body.text,/Nenhuma despesa/);
 await tap('bo:op:manual_order');await click('Retirada');await reply('Ana Teste');await reply('51999999999');
 await choose('Bebidas','Suco','Único','2','Voltar','1','Pular','Retirar último item','Bebidas','Água','Único','1','Pular','Conferir pedido');
 assert.doesNotMatch(body.text,/Suco/);assert.match(body.text,/3,00/);await click('Cancelar');assert.equal(orders.length,2);
 await tap('bo:d:ver:'+tabOrder.request_id);assert.ok(!body.reply_markup.inline_keyboard.flat().some(x=>x.text.includes('Registrar recebimento')));
 assert.equal(actions({...o,status:'pending_customer',payment_status:'pending'}).allowed.includes('awaiting_acceptance'),true);
 const noFee={...o,delivery_fee_cents:null,status:'awaiting_acceptance',payment_status:'pending'};
 assert.equal(actions(noFee).allowed.includes('accepted'),false);assert.equal(actions(noFee).fee,true);
 orders.push(noFee);noFee.request_id=randomUUID();
 await tap('bo:d:frete:'+noFee.request_id);await reply('12,50');
 noFee.delivery_fee_cents=1500;
 await click('Confirmar');assert.match(body.text,/pedido mudou/i);assert.equal(noFee.delivery_fee_cents,1500);
 console.log('PASS alteração concorrente do frete bloqueada');
 console.log('PASS correção de cesta, cancelamento, frete pendente e baixa de despesa');
 console.log('PASS Telegram: cesta, entrega, frete, Pix, cozinha, recebimento e fechamento da mesa');
})().catch(e=>{console.error(e);process.exitCode=1});
