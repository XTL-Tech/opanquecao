'use strict';
const db=require('./backoffice-neon');
const core=require('./backoffice-core');
const areas=require('../delivery-areas.json');
const questions={
 mode:'Como o cliente vai receber?',city:'Em qual cidade?',neighborhood:'Qual bairro?',otherNeighborhood:'Qual é o nome do bairro?',street:'Qual é a rua?',number:'Qual é o número? Se não tiver, responda S/N.',complement:'Algum complemento ou referência?',lineNote:'Algum pedido especial para este item?',basket:'Quer incluir mais alguma coisa?',flavor1:'Escolha o primeiro sabor.',flavor2:'Escolha o segundo sabor.',free:'Escolha um complemento grátis ou avance.',paid:'Quer um adicional pago?',variant:'Qual tamanho?'
};
const names={mode:'Modalidade',city:'Cidade',neighborhood:'Bairro',otherNeighborhood:'Localidade',street:'Rua',number:'Número',complement:'Complemento',lineNote:'Observação',flavor1:'Sabor',flavor2:'Sabor',free:'Complemento',paid:'Adicional'};
const itemKeys=['category','product','variant','quantity','lineNote','basket'];
const pairs=a=>a.map(x=>[x,x]);
async function choose(s,read){
 const {data:d,keys:[k]}=s;
 if(k==='mode')return [['pickup','Retirada'],['delivery','Entrega'],...(process.env.PANQUECOINS_PRESENTIAL_ENABLED==='true'?[['table','Mesa aberta']]:[])];
 if(k==='city')return pairs(Object.keys(areas.cities));
 if(k==='neighborhood')return [...pairs(areas.cities[d.city].map(x=>x.name)),['__other__','Outro bairro']];
 if(k==='quantity')return Array.from({length:10},(_,i)=>[i+1,String(i+1)]);
 if(k==='basket')return [['done','Conferir pedido'],...(d.lines.length<25?[['more','Adicionar produto']]:[]),['undo','Retirar último item']];
 if(k==='flavor1'||k==='flavor2')return pairs(s.flavors[k==='flavor1'?0:1].options.filter(x=>x!==d.flavor1));
 if(k==='free')return [...pairs(s.extras.free.filter(x=>!d.freeExtras.includes(x))),['','Avançar']];
 if(k==='paid')return [...s.extras.paid.filter(x=>!d.paidExtras.includes(x.label)).map(x=>[x.label,x.label+' + '+(x.cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})]),['','Avançar']];
 if(!['category','product','variant'].includes(k))return null;
 const {catalog:{catalog,revision}}=await read('catalog',{});
 const mod=await import('../order-catalog.mjs');
 if(d.revision!=null&&String(d.revision)!==String(revision))throw Error('Cardápio alterado');
 d.revision=revision;
 if(k==='category')return catalog.categorias.filter(x=>x.itens.some(i=>i.available!==false&&mod.orderOptions(i).length)).map(x=>[x.id,x.titulo||x.id]);
 const items=catalog.categorias.find(x=>x.id===d.category).itens;
 if(k==='product')return items.filter(i=>i.available!==false&&mod.orderOptions(i).length).map(i=>[i.nome,i.nome]);
 const item=items.find(i=>i.nome===d.product);
 s.flavors=mod.flavorChoices(catalog,d.category,d.product);
 return mod.orderOptions(item).map(x=>[x.label,x.label+' · '+mod.money(x.cents),mod.extraOptions(item,x.label)]);
}
async function advance(s,k,v,choice){
 const d=s.data;
 if(k==='mode'){
  d.lines=[];
  s.keys=[k,...(v==='table'?['comandaId']:['name','phone']),...(v==='delivery'?['city','neighborhood','street','number','complement']:[]),...itemKeys];
 }
 if(k==='neighborhood'&&v==='__other__')s.keys.splice(1,0,'otherNeighborhood');
 if(k==='variant'){
  s.extras=choice[2];d.freeExtras=[];d.paidExtras=[];
  delete d.flavor1;delete d.flavor2;delete d.lineNote;
  s.keys.splice(1,0,...(s.flavors?['flavor1','flavor2']:[]),...(s.extras.limit&&s.extras.free.length?['free']:[]),...(s.extras.paid.length?['paid']:[]));
 }
 if((k==='free'||k==='paid')&&v){
  const list=k==='free'?d.freeExtras:d.paidExtras;
  list.push(v);
  if(list.length<(k==='free'?Math.min(s.extras.limit,s.extras.free.length):s.extras.paid.length))s.keys.splice(1,0,k);
 }
 if(k==='lineNote'){
  d.lines=d.lines||[];
  const {catalog,revision}=await db.getCatalog();
  if(String(d.revision)!==String(revision))throw Error('Cardápio alterado');
  const {priceOrder}=await import('../order-catalog.mjs');
  const item={category:d.category,product:d.product,option:d.variant,quantity:Number(d.quantity),flavors:s.flavors?[d.flavor1,d.flavor2]:[],freeExtras:d.freeExtras,paidExtras:d.paidExtras,note:v||''};
  d.lines=priceOrder(catalog,[...d.lines,item]);
 }
 if(k==='basket'){
  if(v==='undo')d.lines.pop();
  if(v==='more'||!d.lines.length)s.keys.splice(1,0,...itemKeys);
  else if(v==='undo')s.keys.splice(1,0,'basket');
 }
}
async function review(s){
 const d=s.data;
 const {money}=await import('../order-catalog.mjs');
 const {normalizeFulfillment,standardDeliveryFee}=await import('../fulfillment.mjs');
 const lines=d.lines,subtotal=lines.reduce((n,x)=>n+x.cents*x.quantity,0);
 d.fulfillment={type:d.mode};
 let fee=0;
 if(d.mode==='delivery'){
  Object.assign(d.fulfillment,{city:d.city,neighborhood:d.neighborhood,otherNeighborhood:d.otherNeighborhood,street:d.street,number:d.number,complement:d.complement});
  const f=normalizeFulfillment(d.fulfillment,areas);
  fee=standardDeliveryFee(f.city,f.neighborhood,areas);
 }
 const prepaid=require('./digital-orders').prepaid(d.fulfillment);
 const header=s.summary.slice(0,s.summary.findIndex(x=>x.startsWith('Categoria · '))<0?s.summary.length:s.summary.findIndex(x=>x.startsWith('Categoria · ')));
 const items=lines.map(x=>[x.quantity+'× '+x.product+' '+x.option+' · '+money(x.cents*x.quantity),...x.flavors,...x.freeExtras,...x.paidExtras,x.note].filter(Boolean).join(' • ')).join('\n');
 return [...header,items,prepaid?'Pix antecipado obrigatório antes de preparar.':'',d.mode==='delivery'?'Frete '+(fee==null?'a definir':money(fee)):'',fee==null?'Subtotal '+money(subtotal):'Total '+money(subtotal+fee)].filter(Boolean).join('\n');
}
async function create(d,id){
 if(!core.UUID.test(id)||!['pickup','delivery','table'].includes(d.mode)||d.mode!==d.fulfillment?.type)throw Error('Venda inválida');
 const {catalog,revision}=await db.getCatalog();
 if(String(d.revision)!==String(revision))throw new db.StoreError('Preços alterados. Confira o pedido novamente.',409);
 const {priceOrder}=await import('../order-catalog.mjs');
 const items=priceOrder(catalog,d.lines);
 if(items.some((x,i)=>x.cents!==d.lines[i].cents))throw new db.StoreError('Preço alterado. Confira o pedido.',409);
 const {normalizeFulfillment,standardDeliveryFee}=await import('../fulfillment.mjs');
 let customer,fulfillment,tab;
 if(d.mode==='table'){
  if(process.env.PANQUECOINS_PRESENTIAL_ENABLED!=='true'||!core.UUID.test(d.comandaId))throw Error('Mesa inválida');
  tab=await require('./comandas').context({role:'manager',id:'service:telegram-group'},d.comandaId);
  const cpf=require('./cpf-comanda');
  if(cpf.enabled()&&!tab.account_subject)throw new db.StoreError('Abra a comanda pelo CPF.',409);
  customer={id:tab.customer_id,name:tab.name,phone:tab.phone};
  fulfillment=cpf.enabled()?cpf.fulfillment(tab):normalizeFulfillment({type:'table',table:String(tab.table_number)},areas);
 }else{
  fulfillment=normalizeFulfillment(d.fulfillment,areas);
  customer=await db.upsertCustomer({name:core.name(d.name),phone:core.phone(d.phone)});
 }
 const deliveryFeeCents=d.mode==='delivery'?standardDeliveryFee(fulfillment.city,fulfillment.neighborhood,areas):null;
 const r=await db.createOrder({requestId:id,customer,items,fulfillment,note:'',origin:'manual',status:'awaiting_acceptance',telegramState:'not_applicable',comandaId:tab?.id,deliveryFeeCents,accountSubject:tab?.account_subject||null,contact:tab?null:{name:core.name(d.name),phone:core.phone(d.phone)}});
 return {order:r.record};
}
module.exports={questions,names,choose,advance,review,create};

