'use strict';
const db=require('./backoffice-neon');
const lite=require('./lite-admin');
const {randomUUID,createHash}=require('node:crypto');
const service='service:telegram-group';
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
 comandas:'Listar comandas',comanda_find:'Buscar comanda',comanda_customer:'Consultar por CPF',comanda_open:'Abrir comanda',manual_order:'Lançar consumo',comanda_close:'Fechar comanda',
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
 return operations.has(op)&&(!lite.enabled()||lite.allowedAction(reads.has(op)?'GET':'POST',op));
}
const digest=s=>createHash('sha256').update(s).digest('hex');
const button=(text,key)=>({text,callback_data:'bo:'+key});
async function api(c,method,body){
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
 if(!r.ok||!(await r.json()).ok)throw Error('Telegram');
}
const send=(c,text,rows)=>api(c,'sendMessage',{chat_id:c.chat,text,protect_content:true,link_preview_options:{is_disabled:true},reply_markup:rows?{inline_keyboard:rows}:undefined});
const menu=[ [button('Menu','home')] ];
function show(c,key){
 if(key==='home'){
  const buttons=Object.entries(sections).filter(([,s])=>s[1].split(' ').some(available)).map(([k,s])=>button(s[0],k));
  const rows=[];while(buttons.length)rows.push(buttons.splice(0,2));
  return send(c,'O Panquecão · Gestão\nEscolha uma área. As respostas ficam visíveis ao grupo. Use /caixa hoje para o resumo diário. Não envie senhas ou códigos.',rows);
 }
 if(!Object.hasOwn(sections,key))return;
 const [title,list]=sections[key];
 return send(c,title,list.split(' ').filter(available).map(op=>[button(labels[op]||op,'op:'+op)]).concat(menu));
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
const hints={
 order_status:'Etapa = accepted, preparing, completed, out_for_delivery, delivered ou cancelled.',
 order_paid:'Método = pix, cash, credit, debit ou other. Confirme o recebimento somente após conferir o valor.',
 store_operations_save:'Modo = auto, open ou closed. Copie a revisão e a agenda semanal em JSON da consulta de horários. Exceções em JSON.',
 manual_order:'Itens em JSON, com category, product, option, quantity, cents, freeExtras, paidExtras e flavors. Modalidade em JSON.',
 operating_cost_save:'Situação = paid ou pending. Categorias incluem gas, rent, delivery, other, waste e lost_sale.',
 treasury_save:'Tipo = loan, supplier, other_payable ou receivable.',
 catalog_price:'Use os identificadores e a revisão da consulta do cardápio.'
};
async function result(c,op,value){
 const title=labels[op]||op;
 if(op==='dashboard')value={dia:value.today,caixa:value.cash,fechamentos:value.closings,fila:value.queueCounts};
 const text=JSON.stringify(value,(key,v)=>/password|hash|token|secret|^cpf$|cookie|^actor$|^cpf_number$/i.test(key)?undefined:v,2);
 if(text.length<3700)return send(c,title+'\n'+text,menu);
 const form=new FormData();
 form.set('chat_id',c.chat);form.set('protect_content','true');form.set('caption',title+' · Consulta completa');
 form.set('document',new Blob([text],{type:'application/json'}),op+'.json');
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/sendDocument',{method:'POST',body:form,signal:AbortSignal.timeout(15000)});
 if(!r.ok||!(await r.json()).ok)throw Error('Documento');
}
async function run(c,op,data,id){
 const staff=await db.staff(service);
 if(!staff?.active||staff.role!=='manager'||staff.email!=='telegram-group@service.invalid')throw Error('Serviço inativo');
 const method=reads.has(op)?'GET':'POST';
 const input={...data,action:op};
 const req={method,query:method==='GET'?input:{},body:method==='POST'?input:{}};
 const res={status(code){this.code=code;return this},json(v){return v}};
 let out;
 try{
  out=await require('../api/backoffice').dispatch(req,res,{id:service,role:'manager',name:'Grupo Telegram'},method,op);
  if(res.code!==200)throw Error('Recusado');
 }catch(e){
  if(id)await db.run("UPDATE dp.telegram_panel_actions SET state='failed' WHERE id=$1",[id]);
  return send(c,e.isValidation||[400,409,422].includes(e.status)?String(e.message).slice(0,600):'Operação não confirmada. Consulte o registro antes de repetir.',menu);
 }
 if(id)await db.run("UPDATE dp.telegram_panel_actions SET state='done' WHERE id=$1",[id]);
 return result(c,op,out);
}
async function handle(c,{message:m,callback_query:q},answer){
 const msg=q?.message||m,from=q?.from||m?.from;
 if(!msg||String(msg.chat?.id)!==c.chat||!['group','supergroup'].includes(msg.chat?.type)||!/^-\d+$/.test(c.chat)||!Number.isSafeInteger(from?.id)||from.id<=0||from.is_bot!==false||m?.sender_chat||!Number.isSafeInteger(msg.message_id))return;
 if(q){
  const key=q.data.slice(3);
  if(key==='home'||Object.hasOwn(sections,key)){await answer('Menu');return show(c,key);}
  const [kind,name]=key.split(':');
  if(kind==='op'&&available(name)){
   await answer(labels[name]||name);
   if(reads.has(name)&&!fields[name])return run(c,name,{});
   const rows=reads.has(name)&&!['treasury','events','account_history'].includes(name)?[[button('Consultar sem filtro','get:'+name)],...menu]:menu;
   const form=template(name);
   rows.unshift([{text:'Copiar formulário',copy_text:{text:form}}]);
   return send(c,(labels[name]||name)+'\nCopie o formulário, preencha e envie no grupo. Deixe opcionais em branco. Valores em reais (10,50), datas AAAA-MM-DD, opções sim ou não. Todos verão os dados.\n'+(hints[name]||'')+'\n\n'+form,rows);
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
  await require('./telegram-qa').removeQueued().catch(()=>console.warn('telegram_qa_cleanup_pending'));
  return show(c,'home');
 }
 if(!available(op))return send(c,'Operação indisponível.',menu);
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
module.exports={handle,available,operations,template,parse};
