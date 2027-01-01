'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon'),auth=require('../lib/backoffice-neon-auth');
const bot=require('../lib/telegram-approval'),panel=require('../lib/telegram-panel');
Object.assign(process.env,{VERCEL_ENV:'production',DIGITAL_ORDERS_ENABLED:'true',PANQUECOINS_PRESENTIAL_ENABLED:'true',
 TELEGRAM_CHAT_ID:'-100999',TELEGRAM_BOT_TOKEN:'123:test',TELEGRAM_APPROVAL_ENABLED:'true',
 TELEGRAM_APPROVAL_USERS:'{"1":"someone"}',TELEGRAM_APPROVAL_WEBHOOK_SECRET:'z'.repeat(40)});
const owner='opedrososamuel@gmail.com';
db.configured=()=>true;
db.staff=async id=>({active:true,role:'manager',email:id==='service:telegram-group'?'telegram-group@service.invalid':owner});
let calls=[],writes=0,pending,seq=1;
global.fetch=async(url,opts)=>{calls.push({url,body:JSON.parse(opts.body)});return {ok:true,json:async()=>({ok:true,result:true})}};
db.run=async(sql,p)=>{
 if(sql.includes('telegram_guide'))return [];
 if(sql.includes('telegram_qa_removals'))return [];
 if(sql.startsWith('INSERT INTO dp.telegram_panel_actions')){pending=p;return [{id:p[0]}];}
 if(sql.includes('RETURNING operation')){
  if(!pending||pending[0]!==p[0]||pending[1]!==p[1]||pending[2]!==p[2]||pending[5]!==p[3])return [];
  const operation=pending[4];pending=null;return [{operation}];
 }
 assert.match(sql,/state='done'/);return [];
};
db.upsertCustomer=async data=>{writes++;return {id:'test',...data}};
db.searchCustomers=async()=>[{name:'Cliente fictício',cpf:'hidden'}];
const invoke=async(text,{chat=-100999,user=33,cb,secret='z'.repeat(40),botUser=false}={})=>{
 const from={id:user,is_bot:botUser},message={message_id:seq++,chat:{id:chat,type:'supergroup'},text};
 const body=cb?{callback_query:{id:'callback',from,data:cb,message}}:{message:{...message,from}};
 const res={setHeader(){},status(n){this.code=n;return this},json(){}};
 await bot.handler({method:'POST',body,headers:{'x-telegram-bot-api-secret-token':secret}},res);
 return res.code;
};
(async()=>{
 const identity={id:'owner-id',email:owner};
 assert.deepEqual(panel.parse('order_paid','ID = abc\nRecebido = sim\nMétodo = pix'),{id:'abc',received:true,method:'pix'});
 assert.equal(panel.parse('order_fee','Frete = 10,50').feeCents,1050);
 assert.throws(()=>panel.parse('order_fee','Frete = 10,501'));
 for(const op of panel.operations){
  assert.ok(panel.template(op).length<256);
  assert.deepEqual(panel.parse(op,panel.template(op).split('\n').slice(1).join('\n')),{});
 }
 await auth.staffFor(identity);
 await assert.rejects(auth.staffFor({...identity,email:'someone@example.org'}),e=>e.status===403);
 await assert.rejects(auth.staffFor({...identity,id:'service:telegram-group'}),e=>e.status===403);
 await assert.rejects(auth.login(null,null,{email:'other@test.invalid',password:'12345678'}),e=>e.status===403);
 assert.equal((await invoke('/painel',{secret:'x'})),403);
 await invoke('/painel',{chat:-1});await invoke('/painel',{botUser:true});assert.equal(calls.length,0);
 await invoke('/painel');const home=calls.at(-1).body.reply_markup.inline_keyboard;
 assert.ok(home.length>=4&&home.length<=5,'Início cabe em até cinco linhas');
 assert.deepEqual(home.flat().map(b=>b.callback_data),[
  'bo:op:manual_order','bo:d:fila','bo:d:cozinha','bo:d:entrega','bo:d:mesas','bo:d:receber',
  'bo:d:caixa','bo:d:dia','bo:d:loja','bo:more'
 ]);
 assert.equal(writes,0);
 await invoke('menu',{cb:'bo:more'});
 const more=calls.at(-1).body.reply_markup.inline_keyboard.flat();
 assert.match(calls.at(-1).body.text,/Gestão/);
 assert.deepEqual(more.map(b=>b.callback_data),['bo:pedidos','bo:clientes','bo:menu','bo:loja','bo:compras','bo:custos','bo:d:despesas','bo:caixa','bo:d:ajuda','bo:home']);
 await invoke('Gestão',{cb:'bo:d:ajuda'});assert.match(calls.at(-1).body.text,/Pedidos/);
 assert.match(calls.at(-1).body.text,/Receber/);assert.match(calls.at(-1).body.text,/Caixa/);
 await invoke('Gestão',{cb:'bo:home'});assert.deepEqual(calls.at(-1).body.reply_markup.inline_keyboard,home);
 assert.equal(writes,0,'Navegar entre atalhos não executa operações');
 process.env.PANQUECOINS_PRESENTIAL_ENABLED='false';
 await invoke('/menu');assert.ok(!calls.at(-1).body.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='bo:d:mesas'),'Não oferece função desativada');
 process.env.PANQUECOINS_PRESENTIAL_ENABLED='true';

 await invoke('menu',{cb:'bo:op:customer_save'});assert.match(calls.at(-1).body.text,/Qual é o nome/);
 await invoke('menu',{cb:'bo:pedidos'});assert.match(calls.at(-1).body.text,/Pedidos/);
 await invoke('/painel customers {"term":"teste"}');assert.match(calls.at(-1).body.text,/Cliente fictício/);assert.doesNotMatch(calls.at(-1).body.text,/hidden/);
 assert.ok(!panel.available('login')&&!panel.available('session')&&!panel.available('operational_status'));
 await invoke('/painel customer_save\nNome = Pessoa Teste\nTelefone = 51999999999');
 const prompt=calls.at(-1).body,cb=prompt.reply_markup.inline_keyboard[0][0].callback_data;
 await invoke(prompt.text,{cb,user:55});await invoke(prompt.text+'!',{cb});assert.equal(writes,0);
 await invoke(prompt.text,{cb});await invoke(prompt.text,{cb});assert.equal(writes,1);
 await invoke('/painel customer_save {"name":"Pessoa Teste","phone":"51999999999"}');
 const cancel=calls.at(-1).body;
 for(const i of [1,0])await invoke(cancel.text,{cb:cancel.reply_markup.inline_keyboard[0][i].callback_data});
 assert.equal(writes,1);
 console.log('PASS owner-only login, group, menu, redaction, confirmation, cancel, tamper and replay');
})().catch(e=>{console.error(e);process.exitCode=1});
