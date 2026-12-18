'use strict';
const {guide,format}=require('./telegram-guide');
const {desk}=require('./telegram-desk');
const db=require('./backoffice-neon');
const lite=require('./lite-admin');
const {randomUUID,createHash}=require('node:crypto');
const orderOps=new Set(['manual_order','order_status','order_fee','order_paid','comandas','comanda_open','comanda_close','comanda_customer','comanda_find','catalog']);
const deskOps=new Set(['fila','receber','mesas','fechar','consumo','mesa','ver','etapa','pagar','frete']);
const sections={
 pedidos:['Pedidos','dashboard orders events order_status order_fee order_paid delivery_map'],
 clientes:['Clientes','customers customer_save account_search account_history'],
 mesas:['Comandas','comandas comanda_find comanda_customer comanda_open manual_order comanda_close'],
 loja:['Horários','store_operations store_operations_save'],
 menu:['Cardápio','catalog catalog_price catalog_availability'],
 compras:['Compras','ingredient_purchases ingredient_purchase_save ingredient_purchase_void'],
 custos:['Custos e perdas','operating_costs operating_cost_save operating_cost_pay operating_cost_void'],
 caixa:['Tesouraria','treasury treasury_save treasury_settle treasury_void treasury_snapshot cash_close'],
 relatorios:['Relatórios','live_bi management_reports annual_ranking fiscal_refunds after_sales ad_contracts'],
 outros:['Outras operações','ad_contract_save ranking_enroll ranking_withdraw fiscal_request pix_refund_request after_sale_status']
};
const reads=new Set('dashboard orders events delivery_map customers account_history comandas store_operations catalog ingredient_purchases operating_costs treasury live_bi management_reports annual_ranking fiscal_refunds after_sales ad_contracts'.split(' '));
const searches=new Set(['account_search','comanda_find','comanda_customer']);
const generated=new Set('ingredient_purchase_save operating_cost_save treasury_save treasury_settle treasury_snapshot'.split(' '));
const labels={
 dashboard:'Resumo',orders:'Consultar pedidos',events:'Histórico do pedido',order_status:'Mudar etapa',order_fee:'Frete',order_paid:'Registrar recebimento',delivery_map:'Mapa de entregas',
 customers:'Consultar clientes',customer_save:'Salvar cliente',account_search:'Buscar conta',account_history:'Histórico da conta',
 comandas:'Listar comandas',comanda_find:'Buscar comanda',comanda_customer:'Consultar por CPF',comanda_open:'Abrir comanda',manual_order:'Novo pedido',comanda_close:'Fechar comanda',
 store_operations:'Consultar horários',store_operations_save:'Alterar horários',catalog:'Consultar cardápio',catalog_price:'Alterar preço',catalog_availability:'Disponibilidade',
 ingredient_purchases:'Listar compras',ingredient_purchase_save:'Lançar compra',ingredient_purchase_void:'Anular compra',
 operating_costs:'Listar custos',operating_cost_save:'Lançar custo ou perda',operating_cost_pay:'Registrar pagamento',operating_cost_void:'Anular lançamento',
 treasury:'Consultar tesouraria',treasury_save:'Registrar obrigação',treasury_settle:'Registrar baixa',treasury_void:'Anular registro',treasury_snapshot:'Informar saldo',cash_close:'Fechar caixa'
};
const fields={
 orders:'term status channel before beforeId',events:'id',order_status:'id next',order_fee:'id feeCents',order_paid:'id method received',
 customers:'term cursor',customer_save:'id name phone notes',account_search:'term',account_history:'subject',
 comanda_find:'cpf',comanda_customer:'cpf',comanda_open:'table cpf confirmIdentity name phone confirmExisting',manual_order:'comandaId lines note fulfillment name phone',comanda_close:'id',
 store_operations_save:'revision acceptingOrders manualState overrideMinutes weeklySchedule holidayExceptions',
 catalog_price:'category product variant priceCents revision',catalog_availability:'category product available revision',
 ingredient_purchases:'month',ingredient_purchase_save:'name supplier quantity unit totalCents date buyerCnpj documentRef',ingredient_purchase_void:'id reason',
 operating_costs:'month',operating_cost_save:'category description date amountCents paymentStatus dueOn paidOn counterparty buyerCnpj documentRef note',operating_cost_pay:'id paidOn',operating_cost_void:'id reason',
 treasury:'cnpj',treasury_save:'cnpj kind description counterparty contractRef dueOn principalCents chargesCents',treasury_settle:'obligationId settledOn principalCents chargesCents',treasury_void:'id reason',treasury_snapshot:'cnpj amountCents reserveCents',cash_close:'date countedCashCents notes'
};
const operations=new Set(Object.values(sections).flatMap(([,list])=>list.split(' ')));
function available(op){
 return op==='manual_order'||operations.has(op)&&(!lite.enabled()||lite.allowedAction(reads.has(op)?'GET':'POST',op));
}
const digest=s=>createHash('sha256').update(s).digest('hex');
const button=(text,key)=>({text,callback_data:'bo:'+key});
async function api(c,method,body){
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
 const data=await r.json();
 if(!r.ok||!data.ok){
  if(method==='editMessageText'&&r.status===400&&/message is not modified/i.test(data.description))return {message_id:body.message_id};
  throw Object.assign(Error('Telegram'),{missing:r.status===400&&/message to edit not found/i.test(data.description)});
 }
 return data.result;
}
async function send(c,text,rows){
 const body={chat_id:c.chat,text,link_preview_options:{is_disabled:true},reply_markup:{inline_keyboard:rows||[]}};
 if(c.edit){
  try{return await api(c,'editMessageText',{...body,message_id:c.edit});}catch(error){if(!error.missing)throw error;}
 }
 const m=await api(c,'sendMessage',{...body,protect_content:true});
 if(Number.isSafeInteger(m?.message_id))await db.run('INSERT INTO dp.telegram_bot_messages(chat_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[c.chat,m.message_id]).catch(()=>{});
 return m;
}
const menu=[ [button('Menu','home')] ];
function show(c,key){
 if(key==='home'){
  const b=button;
  const rows=[
   [b('➕ Novo pedido','op:manual_order'),b('📋 Em aberto','d:fila')],
   [b('🍳 Cozinha','d:cozinha'),b('🛵 Entregas','d:entrega')],
   [b('🍽 Mesas','d:mesas'),b('💵 Falta receber','d:receber')],
   [b('Caixa de hoje','d:caixa'),b('Contas a pagar','d:despesas')],
   [b('Pedidos anteriores','pedidos'),b('Clientes','clientes')],
   [b('Preços e produtos','menu'),b('Abrir e fechar loja','d:loja')],
   [b('Compras','compras'),b('Custos e perdas','custos')],
   [b('Resumo do dia','d:dia'),b('Tesouraria','caixa')],[b('Como usar','d:ajuda')]
  ];
  if(c.area==='pedidos')return send(c,'Pedidos · Escolha uma ação.',[
   rows[0],[b('Falta receber','d:receber'),...(available('comandas')?[b('Mesas','d:mesas')]:[])],
   [{text:'Rotina do dia',callback_data:'dia'}]
  ]);
  return send(c,'O Panquecão · O que você quer fazer?\nTodos no grupo veem as respostas.',rows);
 }
 if(!Object.hasOwn(sections,key))return;
 const [title,list]=sections[key];
 const shortcuts={order_paid:'receber',order_status:'fila',order_fee:'fila',operating_cost_pay:'despesas',comanda_close:'mesas'};
 return send(c,title,list.split(' ').filter(available).map(op=>[button(labels[op]||op,shortcuts[op]?'d:'+shortcuts[op]:'op:'+op)]).concat(menu));
}
const names={
 term:'Busca',id:'ID',name:'Nome',phone:'Telefone',notes:'Observações',note:'Nota',subject:'Conta',cpf:'CPF',table:'Mesa',confirmExisting:'Confirmar cadastro',confirmIdentity:'Identidade conferida',comandaId:'Comanda',lines:'Itens',fulfillment:'Modalidade',month:'Mês',date:'Data',dueOn:'Vencimento',paidOn:'Pago em',settledOn:'Baixa em',description:'Descrição',amountCents:'Valor',reserveCents:'Reserva',principalCents:'Principal',chargesCents:'Encargos',countedCashCents:'Dinheiro contado',totalCents:'Total',priceCents:'Preço',feeCents:'Frete',paymentStatus:'Situação do pagamento',counterparty:'Contraparte',buyerCnpj:'CNPJ comprador',documentRef:'Documento',supplier:'Fornecedor',unit:'Unidade',quantity:'Quantidade',category:'Categoria',product:'Produto',variant:'Variação',available:'Disponível',revision:'Revisão',reason:'Motivo',manualState:'Modo',weeklySchedule:'Agenda',overrideMinutes:'Minutos',acceptingOrders:'Aceitando pedidos',holidayExceptions:'Exceções',kind:'Tipo',contractRef:'Contrato',obligationId:'Obrigação',next:'Etapa',method:'Método',received:'Recebido',status:'Estado',channel:'Canal',cursor:'Posição',before:'Antes',beforeId:'Antes do ID',cnpj:'CNPJ'
};
const bools=['confirmIdentity','confirmExisting','received','available','acceptingOrders'];
function template(op){
 const lines=(fields[op]||'').split(' ').filter(Boolean).map(k=>(names[k]||k)+' = ');
 return '/painel '+op+'\n'+lines.join('\n');
}
function parse(op,raw){
 if(!raw||raw.startsWith('{'))return JSON.parse(raw||'{}');
 const data={};
 for(const line of raw.split('\n')){
  if(!line.trim())continue;
  const i=line.indexOf('='),v=line.slice(i+1).trim();
  const k=(fields[op]||'').split(' ').find(k=>(names[k]||k)===line.slice(0,i).trim());
  if(!k||i<1||Object.hasOwn(data,k))throw Error();
  if(!v)continue;
  if(k.endsWith('Cents')){
   if(!/^-?\d+(?:[,.]\d{1,2})?$/.test(v))throw Error();
   data[k]=Math.round(Number(v.replace(',','.'))*100);
  }else if(bools.includes(k)){
   if(!/^(sim|não|nao)$/i.test(v))throw Error();
   data[k]=v.toLowerCase()==='sim';
  }else if(['lines','fulfillment','weeklySchedule','holidayExceptions'].includes(k))data[k]=JSON.parse(v);
  else if(['revision','cursor','overrideMinutes'].includes(k)){
   if(!/^\d+$/.test(v))throw Error();
   data[k]=Number(v);
  }else data[k]=v;
 }
 return data;
}

async function result(c,op,value){
 const title=labels[op]||op;
 
 if(!reads.has(op)&&!searches.has(op))return send(c,'✅ '+title+' · Salvo com sucesso.',menu);
 const simple=format(op,value);
 const text=simple||'Nenhum detalhe disponível.';
 if(text.length<3700)return send(c,title+'\n'+text,menu);
 const form=new FormData();
 form.set('chat_id',c.chat);form.set('protect_content','true');form.set('caption',title+' · Consulta completa');
 form.set('document',new Blob([text],{type:'text/plain'}),title+'.txt');
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/sendDocument',{method:'POST',body:form,signal:AbortSignal.timeout(15000)});
 const payload=await r.json();
 if(!r.ok||!payload.ok)throw Error('Documento');
 if(payload.result?.message_id)await db.run('INSERT INTO dp.telegram_bot_messages(chat_id,message_id) VALUES($1,$2) ON CONFLICT DO NOTHING',[c.chat,payload.result.message_id]);
}
async function authorized(c){
 const actor=c.actor;
 if(!actor?.id||actor.id.startsWith('service:')||!['admin','manager','attendant'].includes(actor.role))return false;
 const staff=await db.staff(actor.id);
 return staff?.active&&staff.role===actor.role;
}
async function dispatch(c,op,data,requestId){
 if(!await authorized(c))throw Error('Operador inativo');
 const actor={...c.actor,telegramArea:c.area};
 if(c.area==='pedidos'&&!orderOps.has(op))throw Error('Use o grupo do setor');
 if(actor.role==='attendant'&&!['manual_order','comandas','catalog'].includes(op))throw Error('Acesso restrito');
 if(op==='manual_order'&&data.mode&&requestId)return require('./telegram-sale').create(data,requestId,actor);
 if(actor.role==='attendant'&&op==='manual_order')throw Error('Use o pedido guiado');
 const method=reads.has(op)?'GET':'POST';
 const input={...data,action:op};
 const req={method,query:method==='GET'?input:{},body:method==='POST'?input:{}};
 const res={status(code){this.code=code;return this},json(v){return v}};
 const out=await require('../api/backoffice').dispatch(req,res,actor,method,op);
 if(res.code!==200)throw Error('Recusado');
 return out;
}
async function run(c,op,data,id){
 let out;
 try{out=await dispatch(c,op,data,id);}catch(e){
  if(id)await db.run("UPDATE dp.telegram_panel_actions SET state='failed' WHERE id=$1",[id]);
  return send(c,e.isValidation||[400,409,422].includes(e.status)?String(e.message).slice(0,600):'Operação não confirmada. Consulte o registro antes de repetir.',menu);
 }
 if(id)await db.run("UPDATE dp.telegram_panel_actions SET state='done' WHERE id=$1",[id]);
 if(id&&c.area&&c.area!=='pedidos')return send(c,'✅ '+(labels[op]||op)+' · Registro confirmado.',[[{text:'Voltar à rotina',callback_data:'dia'}]]);
 if(op==='operating_cost_pay')return send(c,'Pagamento registrado.',[[button('Ver despesas em aberto','d:despesas')],...menu]);
 if(op==='store_operations_save')return send(c,'Horário salvo. Confira como a loja ficou.',[[button('Ver situação da loja','d:loja')],...menu]);
 if(op==='comanda_open'||op==='comanda_close')return send(c,op==='comanda_open'?'Comanda aberta.':'Conta fechada.',[[button('Ver mesas','d:mesas')],...menu]);
 if(out.order?.request_id&&['manual_order','order_fee','order_status','order_paid'].includes(op)){
  const orderId=out.order.request_id;
  if(c.actor.role==='attendant')return send(c,'Pedido criado · #'+String(out.order.ref_code||orderId.slice(0,8)).toUpperCase()+'. Acompanhe pelo atendimento.',menu);
  return send(c,'✅ '+(op==='manual_order'?'Pedido criado':'Pedido atualizado')+' · #'+orderId.slice(0,8).toUpperCase(),[[button('Abrir pedido','d:ver:'+orderId),button('Ver fila','d:fila')],...menu]);
 }
 return result(c,op,out);
}
async function cleanup(c){
 const rows=await db.run("SELECT message_id FROM dp.telegram_bot_messages WHERE chat_id=$1 AND removed_at IS NULL AND created_at>now()-interval '48 hours' ORDER BY message_id LIMIT 90",[c.chat]);
 let removed=0,failed=0;
 for(const row of rows){
  const mid=Number(row.message_id);
  if(!Number.isSafeInteger(mid)||mid<1)continue;
  try{await api(c,'deleteMessage',{chat_id:c.chat,message_id:mid});}
  catch{failed++;continue;}
  await db.run('UPDATE dp.telegram_bot_messages SET removed_at=now() WHERE chat_id=$1 AND message_id=$2',[c.chat,mid]);
  removed++;
 }
 return {removed,failed};
}
async function handle(c,{message:m,callback_query:q},answer){
 const msg=q?.message||m,from=q?.from||m?.from;
 if(!msg||String(msg.chat?.id)!==c.chat||!['group','supergroup'].includes(msg.chat?.type)||!/^-\d+$/.test(c.chat)||!Number.isSafeInteger(from?.id)||from.id<=0||from.is_bot!==false||m?.sender_chat||!Number.isSafeInteger(msg.message_id))return;
 if(!await authorized(c))return;
 if(c.area==='pedidos'&&c.actor.role!=='attendant'){
  const key=q?.data?.slice(3);
  if(q&&key!=='home'&&!key?.startsWith('step:')&&
     !(key?.startsWith('op:')&&orderOps.has(key.slice(3)))&&
     !(key?.startsWith('d:')&&deskOps.has(key.split(':')[1])))return answer('Use o painel do setor responsável.');
  if(m&&(!m.reply_to_message||m.text?.startsWith('/'))&&!/^\/(menu|painel)(?:@\w+)?\s*$/.test(m.text||''))return show(c,'home');
 }
 if(c.actor.role==='attendant'){
  const sale=q?.data==='bo:op:manual_order'||/^\/painel(?:@\w+)?\s+manual_order\s*$/.test(m?.text||'');
  if(sale||q?.data?.startsWith('bo:step:')||m?.reply_to_message&&!m.text?.startsWith('/'))
   return module.exports.scoped(c,{message:m,callback_query:q},answer,['manual_order'],sale?'manual_order':null);
  if(q&&q.data!=='bo:home')return answer('Ação exclusiva da gestão.');
  if(q)await answer('Atendimento');
  return send(c,'Atendimento · Aceite o pedido na mensagem original.',[[button('Novo pedido','op:manual_order')],...(c.area?[[{text:'Rotina do dia',callback_data:'dia'}]]:[])]);
 }
 if(m&&/^\/limpar(?:@\w+)?\s*$/.test(m.text||'')){
  const target=m.reply_to_message;
  if(!target)return send(c,'Para apagar uma mensagem minha, toque em Responder nela e envie /limpar.');
  if(!target.from?.is_bot||String(target.from.id)!==c.token.split(':')[0]||!Number.isSafeInteger(target.message_id))return;
  return api(c,'deleteMessage',{chat_id:c.chat,message_id:target.message_id});
 }
 const io={answer,send,read:dispatch.bind(null,c),run,fields,names,labels,available:name=>available(name)&&(c.area!=='pedidos'||orderOps.has(name)),generated,button,readOnly:op=>reads.has(op)||searches.has(op)};
 const uid=from.id,mid=msg.message_id;
 if(m?.reply_to_message&&m.text&&!m.text.startsWith('/')){
  if(String(m.reply_to_message.from?.id)!==c.token.split(':')[0])return;
  return guide(c,{uid,mid:m.reply_to_message.message_id,replyId:mid,reply:m.text},io);
 }
 if(q){
  const key=q.data.slice(3);
  if(key.startsWith('d:')){
   await answer('Abrindo');
   return desk(c,key.slice(2),uid,mid,io);
  }
  if(key.startsWith('step:')){return guide(c,{uid,mid,key:key.slice(5)},io);}
  if(key==='home'||Object.hasOwn(sections,key))c.edit=mid;
  if(key==='home'||Object.hasOwn(sections,key)){await answer('Menu');return show(c,key);}
  const [kind,name]=key.split(':');
  if(kind==='op'&&available(name)){
   await answer(labels[name]||name);
   const shortcut={order_paid:'receber',order_status:'fila',order_fee:'fila',operating_cost_pay:'despesas',comanda_close:'mesas'};
   if(shortcut[name])return desk(c,shortcut[name],uid,mid,io);
   if(reads.has(name)&&!fields[name])return run(c,name,{});
   if(!fields[name]&&!reads.has(name))return send(c,'Use o formulário desta operação.',menu);
   return guide(c,{uid,mid,op:name},io);
  }
  if(kind==='get'&&reads.has(name)&&available(name)){await answer('Consultando');return run(c,name,{});}
  if(!['yes','no'].includes(kind)||!require('./backoffice-core').UUID.test(name)||typeof msg.text!=='string')return answer('Ação inválida.');
  const rows=await db.run("UPDATE dp.telegram_panel_actions SET state=$5 WHERE id=$1 AND chat_id=$2 AND sender_id=$3 AND digest=$4 AND state='pending' AND created_at>now()-interval '10 minutes' RETURNING operation",[name,c.chat,from.id,digest(msg.text),kind==='yes'?'claimed':'cancelled']);
  if(!rows.length)return answer('Somente o autor pode confirmar, uma vez, em até 10 minutos.');
  const op=rows[0].operation;
  if(kind==='no')return answer('Cancelado.');
  if(!available(op))return answer('Ação indisponível.');
  await answer('Processando');
  return run(c,op,JSON.parse(msg.text.split('\n').at(-1)),name);
 }
 const [,op,raw]=/^\/painel(?:@\w+)?(?:\s+([a-z_]+)(?:\s+([\s\S]*))?)?$/.exec(m.text.trim())||[];
 if(!op){
  await db.run('DELETE FROM dp.telegram_guide WHERE expires_at<now()').catch(()=>{});
  if(!c.area)await require('./telegram-qa').removeQueued().catch(()=>console.warn('telegram_qa_cleanup_pending'));
  return show(c,'home');
 }
 if(!available(op))return send(c,'Operação indisponível.',menu);
 if(op==='manual_order')return guide(c,{uid,mid,op},io);
 let data;
 try{data=parse(op,raw);if(!data||typeof data!=='object'||Array.isArray(data))throw Error();}
 catch{return send(c,'Confira o formato.\n'+template(op),menu);}
 if(reads.has(op)||searches.has(op))return run(c,op,data);
 if(generated.has(op)&&!data.id)data.id=randomUUID();
 const text='Confirmar · '+(labels[op]||op)+'\nConfira os dados. Campos Cents em centavos. Expira em 10 minutos.\n'+JSON.stringify(data);
 if(text.length>4050)return send(c,'Dados extensos demais. Reduza o comando.');
 const id=randomUUID();
 const rows=await db.run("INSERT INTO dp.telegram_panel_actions(id,chat_id,sender_id,message_id,operation,state,digest) VALUES ($1,$2,$3,$4,$5,'pending',$6) ON CONFLICT DO NOTHING RETURNING id",[id,c.chat,from.id,msg.message_id,op,digest(text)]);
 if(rows.length)return send(c,text,[[button('Confirmar','yes:'+id),button('Cancelar','no:'+id)]]);
}
module.exports={cleanup,handle,available,operations,template,parse};

// Entrada limitada às operações publicadas pelo roteador setorial.
module.exports.scoped=async function(c,update,answer,allowed,op){
 const q=update.callback_query,m=update.message,msg=q?.message||m;
 const uid=(q?.from||m.from).id;
 const permit=name=>allowed.includes(name)&&available(name)&&(c.actor?.role!=='attendant'||name==='manual_order');
 const io={answer,send,read:dispatch.bind(null,c),run,fields,names,labels,available:permit,generated,button,readOnly:name=>reads.has(name)};
 if(op&&permit(op)){
  await answer('Abrindo');
  if(reads.has(op)&&!fields[op])return run(c,op,{});
  return guide(c,{uid,mid:msg.message_id,op},io);
 }
 if(q?.data.startsWith('bo:step:'))return guide(c,{uid,mid:msg.message_id,key:q.data.slice(8)},io);
 if(m?.reply_to_message?.from?.is_bot&&String(m.reply_to_message.from.id)===c.bot&&m.reply_to_message.text?.startsWith('🧾 '))
  return guide(c,{uid,mid:m.reply_to_message.message_id,replyId:msg.message_id,reply:m.text},io);
};
