'use strict';
const sale=require('./telegram-sale');
const db=require('./backoffice-neon');
const core=require('./backoffice-core');
const crypto=require('node:crypto');
const cash=n=>Number(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const text={
 accepted:'Aceito',awaiting_acceptance:'Aguardando aceite',pending_customer:'Aguardando cliente',preparing:'Em preparo',completed:'Pronto',out_for_delivery:'Saiu para entrega',delivered:'Entregue',cancelled:'Cancelado',
 paid:'Pago',pending:'Pendente',cash:'Dinheiro',pix:'Pix',credit:'Crédito',debit:'Débito',other:'Outro',
 staff:'Equipe',staff_extra:'Extras',water:'Água',electricity:'Luz',rent:'Aluguel',gas:'Gás',internet:'Internet',maintenance:'Manutenção',cleaning:'Limpeza',delivery:'Entrega',payment_fee:'Taxas',tax:'Impostos',marketing:'Publicidade',equipment:'Equipamento',spoilage:'Estragou',damage:'Avaria',theft:'Furto',waste:'Desperdício',lost_sale:'Venda perdida',
 loan:'Empréstimo',supplier:'Fornecedor',other_payable:'Outra conta',receivable:'A receber',auto:'Horário normal',open:'Abrir agora',closed:'Fechar agora',true:'Sim',false:'Não'
};
const options={
 method:'pix cash credit debit other',unit:'kg g l ml un',paymentStatus:'paid pending',manualState:'auto open closed',kind:'loan supplier other_payable receivable',next:'accepted preparing completed out_for_delivery delivered cancelled',category:'staff staff_extra water electricity rent gas internet maintenance cleaning delivery payment_fee tax marketing equipment other spoilage damage theft waste lost_sale'
};
const questions={...sale.questions,
 term:'Quem você quer procurar?',id:'Escolha o registro.',name:'Qual é o nome?',phone:'Qual é o telefone com DDD?',table:'Qual é o número da mesa?',cpf:'Qual é o CPF? A resposta ficará visível no grupo.',confirmIdentity:'Conferiu a identidade do cliente?',confirmExisting:'Usar o cadastro existente?',supplier:'De quem você comprou?',quantity:'Qual a quantidade?',unit:'Qual unidade de medida?',totalCents:'Quanto pagou ao todo?',amountCents:'Qual é o valor?',paymentStatus:'Já foi pago?',description:'O que você está registrando?',received:'Você conferiu o recebimento?',method:'Como o cliente pagou?',next:'Para qual etapa vai o pedido?',available:'Disponível para venda?',priceCents:'Qual será o novo preço?',manualState:'Como a loja deve funcionar?',overrideMinutes:'Por quantos minutos?',acceptingOrders:'Aceitar pedidos?',weeklySchedule:'Quais dias quer alterar? Escreva um por linha. Exemplo\nSeg 18:00-23:00\nTer fechado\nOs demais dias continuam iguais.',holidayExceptions:'Qual data especial? Exemplo 25/12/2026 fechado ou 25/12/2026 18:00-22:00.',comandaId:'Em qual mesa?',item:'Qual produto?',option:'Qual tamanho?',reason:'Qual o motivo?',category:'Qual a categoria?',variant:'Qual opção?',product:'Qual produto?',kind:'O que deseja registrar?',chargesCents:'Quanto de juros e taxas?',cnpj:'Qual é o CNPJ?',paidOn:'Quando foi pago?',dueOn:'Quando vence?',date:'Em que dia?',settledOn:'Em que dia foi a baixa?',month:'Qual mês deseja consultar?'
};
const order={
 orders:'term',customers:'term',customer_save:'name phone notes',comanda_open:'table cpf confirmIdentity name phone confirmExisting',manual_order:'mode',
 store_operations_save:'manualState overrideMinutes acceptingOrders weeklySchedule holidayExceptions',catalog_price:'category product variant priceCents',catalog_availability:'category product available',
 treasury_settle:'cnpj obligationId settledOn principalCents chargesCents',treasury_void:'cnpj id reason',account_history:'term subject'
};
const optional=new Set('lineNote complement notes note documentRef buyerCnpj contractRef counterparty weeklySchedule holidayExceptions chargesCents'.split(' '));
const days=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const dateBR=s=>String(s).slice(0,10).split('-').reverse().join('/');
const secret=c=>crypto.createHash('sha256').update('guide:'+c.token).digest();
function seal(c,value){
 const iv=crypto.randomBytes(12),enc=crypto.createCipheriv('aes-256-gcm',secret(c),iv);
 return Buffer.concat([iv,enc.update(JSON.stringify(value)),enc.final(),enc.getAuthTag()]).toString('base64');
}
function open(c,encoded){
 const b=Buffer.from(encoded,'base64'),dec=crypto.createDecipheriv('aes-256-gcm',secret(c),b.subarray(0,12));
 dec.setAuthTag(b.subarray(-16));return JSON.parse(Buffer.concat([dec.update(b.subarray(12,-16)),dec.final()]).toString());
}
function windows(s){
 if(s==='fechado')return [];
 return s.split(',').map(pair=>{
  const m=/^([012]\d:[0-5]\d)\s*-\s*([012]\d:[0-5]\d)$/.exec(pair.trim());
  if(!m||m[1]>=m[2]||m[2]>'23:59')throw Error();
  return {start:m[1],end:m[2]};
 });
}
function convert(k,s,d){
 s=s.trim();
 if(!s||s.length>1200)throw Error();
 if(k.endsWith('Cents')){
  s=s.replace(/^R\$\s*/,'');
  if(!/^-?\d{1,9}([,.]\d{1,2})?$/.test(s))throw Error();
  return Math.round(Number(s.replace(',','.'))*100);
 }
 if(k==='month'){
  if(!/^(0[1-9]|1[0-2])\/20\d\d$/.test(s))throw Error();
  return s.split('/').reverse().join('-');
 }
 if(/^(paidOn|settledOn|dueOn|date)$/.test(k)){
  if(!/^\d\d\/\d\d\/20\d\d$/.test(s))throw Error();
  return core.isoDate(s.split('/').reverse().join('-'));
 }
 if(k==='weeklySchedule'){
  const week={...d.weeklySchedule};
  for(const line of s.split('\n')){
   const [label,...hours]=line.trim().split(/\s+/);
   const day=/^[0-6]$/.test(label)?Number(label):days.findIndex(x=>x.toLowerCase()===label.toLowerCase().replace(/^sab$/,'sáb'));
   if(day<0)throw Error();
   week[day]=windows(hours.join(' ').toLowerCase());
  }
  return week;
 }
 if(k==='holidayExceptions'){
  return {...d.holidayExceptions,[convert('date',s.slice(0,10))]:windows(s.slice(11).trim())};
 }
 if(k==='quantity'&&!/^\d+([,.]\d{1,3})?$/.test(s))throw Error();
 if(k==='phone')return core.phone(s);
 return s;
}
const variants=i=>[
 ...(i.preco?[['preco','Único',i.preco]]:[]),
 ...Object.entries(i.tamanhos||{}).map(([k,v])=>['size:'+k,k,v]),
 ...(i.tamanhos_acai||[]).map(x=>['acai:'+x.tamanho,x.tamanho,x.preco])
];
function describe(r){
 const amount=r.amount_cents??r.total_cents??r.subtotal_cents??r.principal_cents;
 return [r.ref_code&&'#'+r.ref_code,r.table_number&&'Mesa '+r.table_number,r.customer_name||r.name||r.description||r.counterparty||r.ingredient_name||r.alias,r.phone||r.customer_phone,r.status&&text[r.status],r.payment_status&&text[r.payment_status],amount!=null&&cash(amount),r.purchased_on&&dateBR(r.purchased_on),r.void_reason&&'Anulado'].filter(Boolean).join(' · ')||String(r.id||r.request_id||'').slice(0,8);
}
async function choices(s,read){
 const {op,data:d,keys:[k]}=s,today=core.businessDate();
 if(op==='manual_order'){
  const options=await sale.choose(s,read);
  if(options)return options;
 }
 if(['confirmIdentity','confirmExisting','available','received','acceptingOrders'].includes(k))return [[true,'Sim'],[false,'Não']];
 if(k==='overrideMinutes')return [15,30,60,120,240].map(n=>[n,n+' min']);
 if(k==='month')return [[today.slice(0,7),'Este mês']];
 if(/^(paidOn|settledOn|dueOn|date)$/.test(k))return [[today,'Hoje']];
 if(k==='subject')return (await read('account_search',{term:d.term})).accounts.map(r=>[r.subject,describe(r)]);
 if(k==='comandaId'||(op==='comanda_close'&&k==='id'))return (await read('comandas',{})).tabs.map(r=>[r.id||r.tab_id,describe(r)]);
 if(k==='id'||k==='obligationId'){
  const action=op.startsWith('treasury')?'treasury':op.startsWith('ingredient')?'ingredient_purchases':op.startsWith('operating')?'operating_costs':'orders';
  const items=await read(action,{cnpj:d.cnpj});
  return (items.rows||items.orders||[]).filter(r=>!r.void_reason).map(r=>[r.request_id||r.id||r.obligation_id,describe(r)]);
 }
 if(['category','product','variant'].includes(k)&&(op.startsWith('catalog')||op==='manual_order')){
  const catalog=(await read('catalog',{})).catalog;
  if(k==='category'){d.revision=Number(catalog.revision);return catalog.catalog.categorias.map(x=>[x.id,x.titulo||x.id]);}
  if(d.revision!==Number(catalog.revision))throw Error('cardapio');
  const items=catalog.catalog.categorias.find(x=>x.id===d.category).itens;
  if(k==='product')return items.map(i=>[i.nome,i.nome]);
  return variants(items.find(i=>i.nome===d.product)).map(([v,label,price])=>[v,label+' · '+price,price]);
 }
 if(Object.hasOwn(options,k))return options[k].split(' ').map(v=>[v,text[v]||v]);
 return [];
}
function format(op,v){
 if(op==='dashboard')return ['Hoje · '+dateBR(v.today),v.cash?.orders+' pedidos pagos · '+cash(v.cash?.total_cents||0),...Object.entries(v.queueCounts||{}).map(([k,n])=>(text[k]||k)+' · '+n)].join('\n');
 if(op==='store_operations')return ['Horários da loja',...days.map((day,i)=>day+' · '+(v.config?.weekly_schedule?.[i]?.map(x=>x.start+'–'+x.end).join(', ')||'Fechado'))].join('\n');
 if(op==='catalog')return v.catalog.catalog.categorias.map(c=>[c.titulo,...c.itens.map(i=>i.nome+' · '+variants(i).map(x=>x[1]+' '+x[2]).join(' / ')+(i.available===false?' · Pausado':''))].join('\n')).join('\n\n');
 if(v.events)return v.events.map(e=>dateBR(e.changed_at)+' · '+[text[e.new_values?.status],text[e.new_values?.payment_status]].filter(Boolean).join(' · ')).join('\n')||'Sem alterações.';
 if(v.points&&op==='delivery_map')return v.points.map(x=>'#'+x.ref+' · '+x.address).join('\n')||'Sem entregas.';
 const list=v.orders||v.rows||v.tabs||v.accounts||v.customers;
 if(Array.isArray(list)){
  const totals=op==='treasury'?['A pagar · '+cash(v.payables||0),'A receber · '+cash(v.receivables||0),...(v.alerts||[]).map(x=>x.message).filter(Boolean)]:op==='operating_costs'?['Despesas · '+cash(v.expenses_cents||0),'Perdas · '+cash(v.losses_cents||0)]:op==='ingredient_purchases'?['Compras · '+cash(v.total_cents||0)]:[];
  return totals.concat(list.length?list.map(describe):['Nenhum registro encontrado.']).join('\n');
 }
 if(Object.hasOwn(v,'customer')&&!v.customer)return 'Cliente não encontrado.';
 if(v.tab||v.customer)return describe(v.tab||v.customer);
 return null;
}
async function guide(c,ctx,io){
 const {uid,mid,key,reply,op}=ctx;
 const {send,read,run,fields,names,labels,available,generated,button}=io;
 const home=[[button('Voltar ao início','home')]];
 let s,warning='';
 if(op){
  s={op,keys:(order[op]||fields[op]||'').split(' ').filter(Boolean),data:{},summary:[],page:0};
  if(ctx.initial){
   s.data=ctx.initial.data;
   s.summary=ctx.initial.summary;
   if(ctx.initial.keys)s.keys=ctx.initial.keys;
  }
  if(op==='store_operations_save'&&!ctx.initial){
   const r=(await read('store_operations',{})).config;
   s.data={weeklySchedule:r?.weekly_schedule||Object.fromEntries(days.map((_,i)=>[i,[]])),revision:r?.revision||0,holidayExceptions:r?.holiday_exceptions||{}};
  }
 }else{
  const [nonce,action]=String(key||'').split(':');
  const row=(await db.run("DELETE FROM dp.telegram_guide WHERE chat_id=$1 AND sender_id=$2 AND message_id=$3 AND ($4::text='' OR nonce=$4) AND expires_at>now() RETURNING payload",[c.chat,uid,mid,nonce]))[0];
  if(!row)return reply?undefined:io.answer('Passo antigo ou de outra pessoa. Use /painel para começar.');
  if(key)await io.answer('Certo');
  s=open(c,row.payload);
  if(!available(s.op))return;
  c.edit=mid;
  if(reply&&ctx.replyId<=Number(s.lastReply||0)){
   await db.run("INSERT INTO dp.telegram_guide(chat_id,sender_id,message_id,nonce,payload,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes') ON CONFLICT DO NOTHING",[c.chat,uid,mid,s.nonce,row.payload]);return;
  }
  if(reply)s.lastReply=ctx.replyId;
  if(action==='cancel')return send(c,'Cancelado. Nada foi alterado.',home);
  if(action==='confirm'&&!s.keys.length){
   const id=crypto.randomUUID();
   const saved=await db.run("INSERT INTO dp.telegram_panel_actions(id,chat_id,sender_id,message_id,operation,state,digest) VALUES($1,$2,$3,$4,$5,'claimed',$6) ON CONFLICT DO NOTHING RETURNING id",[id,c.chat,uid,mid,s.op,crypto.createHash('sha256').update(row.payload).digest('hex')]);
   if(!saved.length)return send(c,'Este pedido já foi processado.',home);
   return run(c,s.op,s.data,id);
  }
  if(action==='back'&&s.previous){
   const {previous,lastReply}=s;
   s={...previous,lastReply};
  }else{
  const k=s.keys[0];
  if(!k)return;
  if(action==='more'||action==='prev')s.page=Math.max(0,s.page+(action==='more'?1:-1));
  else{
   const {options,previous,...base}=s;
   const before=structuredClone({...base,previous});
   let tail=before;for(let n=1;n<6&&tail.previous;n++)tail=tail.previous;delete tail.previous;
   try{
    const choice=/^\d+$/.test(action)?s.options[Number(action)]:null;
    if(action==='skip'&&s.skip){}
    else{
     if(!choice&&(!reply||!s.typed))throw Error();
     const v=choice?choice[0]:convert(k,reply,s.data);
     if(k==='quantity'&&s.op==='manual_order'&&!/^[1-9]\d*$/.test(v))throw Error();
     if(k==='name')core.name(v);
     if(k==='phone')core.phone(v);
     if(k==='number'&&v.length>20)throw Error();
     if(k==='complement'&&v.length>100)throw Error();
     if(k==='lineNote'&&v.length>160)throw Error();
     if(k==='street'&&v.trim().length<3)throw Error();
     if(k==='otherNeighborhood'&&v.trim().length<3)throw Error();
     if(k==='received'&&!v)return send(c,'Recebimento não registrado.',home);
     s.data[k]=v;
     const display=choice?choice[1]:k.endsWith('Cents')?cash(v):k==='cpf'?'•••'+v.slice(-2):reply;
     if(k!=='basket'&&v!=='')s.summary.push((names[k]||sale.names[k]||k)+' · '+display);
    }
    if(s.op==='manual_order')await sale.advance(s,k,action==='skip'?undefined:s.data[k],choice);
    s.step=(before.step||1)+1;
    s.previous=before;
    s.keys.shift();s.page=0;delete s.options;
   }catch(e){s={...before,options,previous};warning=(e.isValidation?e.message:'Confira a resposta e tente de novo.')+'\n';}
  }
  }
 }
 const d=s.data,title=labels[s.op]||s.op;
 while(s.keys.length&&((s.keys[0]==='overrideMinutes'&&d.manualState==='auto')||
  (s.keys[0]==='paidOn'&&d.paymentStatus==='pending')||(s.keys[0]==='dueOn'&&d.paymentStatus==='paid')||
  (['paymentStatus','paidOn','dueOn'].includes(s.keys[0])&&['spoilage','damage','theft','waste','lost_sale'].includes(d.category))))s.keys.shift();
 const nonce=crypto.randomBytes(8).toString('hex'),btn=(name,v)=>button(name,'step:'+nonce+':'+v);
 const rows=[];let prompt;
 if(!s.keys.length){
  if(io.readOnly(s.op))return run(c,s.op,d);
  if(generated.has(s.op)&&!d.id)d.id=crypto.randomUUID();
  const review=s.op==='manual_order'?await sale.review(s):s.summary.join('\n');
  if(review.length>3700)return send(c,'Muitos itens. Divida em dois pedidos para conferir com segurança.',home);
  prompt='Confira antes de salvar\n'+review;rows.push([btn('Confirmar','confirm')]);
 }else{
  const k=s.keys[0];
  if(!s.options){
   try{s.options=await choices(s,read);}catch(e){
    if(e.message==='Cardápio alterado')return send(c,'O cardápio mudou. Confira os preços antes de começar novamente.',home);
    throw e;
   }
  }
  if(k==='comandaId'&&!s.options.length)return send(c,'Abra uma comanda antes de lançar o consumo.',[[button('Abrir comanda','op:comanda_open')],...home]);
  s.typed=!s.options.length||['date','paidOn','settledOn','dueOn','month'].includes(k);
  if(!s.options.length&&['id','obligationId','comandaId','subject','variant','product','category'].includes(k))return send(c,'Não há opções disponíveis para essa etapa.',home);
  s.skip=optional.has(k)&&!(k==='counterparty'&&s.op==='treasury_save')&&!(k==='contractRef'&&d.kind==='loan')||
   k==='term'&&['orders','customers'].includes(s.op)||s.op==='comanda_open'&&['name','phone'].includes(k);
  const offset=s.page*8;
  const width=s.options.slice(offset,offset+8).some(x=>String(x[1]).length>15)?1:2;
  for(let i=offset;i<Math.min(s.options.length,offset+8);i+=width)rows.push(s.options.slice(i,i+width).map((x,j)=>btn(String(x[1]).slice(0,60),i+j)));
  const nav=[];if(offset)nav.push(btn('Anterior','prev'));if(offset+8<s.options.length)nav.push(btn('Mais opções','more'));if(nav.length)rows.push(nav);
  if(s.skip)rows.push([btn(k==='term'?'Mostrar todos':'Pular','skip')]);
  const example=k.endsWith('Cents')?' Ex. 12,50':k==='month'?' Ex. '+dateBR(core.businessDate()).slice(3):/^(date|paidOn|settledOn|dueOn)$/.test(k)?' Ex. '+dateBR(core.businessDate()):'';
  prompt=warning+(s.options.length>8?'Página '+(s.page+1)+' de '+Math.ceil(s.options.length/8)+'\n':'')+(k==='basket'?(await sale.review(s))+'\n\n':'')+(questions[k]||names[k]+'?')+example+(s.skip?'\nOpcional. Você pode pular.':'')+(s.typed?'\n\nUse Responder nesta mensagem para digitar.':'');
 }
 rows.push([...(s.previous?[btn('Voltar','back')]:[]),btn('Cancelar','cancel')]);
 s.nonce=nonce;
 const message=await send(c,'🧾 '+title+(s.keys.length?' · Passo '+(s.step||1):'')+'\n'+prompt,rows);
 await db.run("INSERT INTO dp.telegram_guide(chat_id,sender_id,message_id,nonce,payload,expires_at) VALUES($1,$2,$3,$4,$5,now()+interval '10 minutes') ON CONFLICT(chat_id,sender_id) DO UPDATE SET message_id=excluded.message_id, nonce=excluded.nonce,payload=excluded.payload,expires_at=excluded.expires_at",[c.chat,uid,message.message_id,nonce,seal(c,s)]);
}
module.exports={guide,format,convert,seal,open};

