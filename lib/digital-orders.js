'use strict';
const db=require('./backoffice-neon');
const {loadStoreStatus}=require('./store-hours-source');
const areas=require('../delivery-areas.json');
const prepaid=f=>f?.type==='delivery'&&areas.prepaidPixCities?.includes(f.city)===true;
const enabled=()=>process.env.DIGITAL_ORDERS_ENABLED==='true';
const live=()=>process.env.VERCEL_ENV==='production';
const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(n/100);
const safe=(v,n=400)=>String(v??'').replace(/[\u0000-\u001f\u007f]/g,' ').slice(0,n);
function orderText({id,name,phone,items,fulfillment,note,deliveryFeeCents,payment,preview=false,legacy=false,canDecide=true}){
 const subtotal=items.reduce((n,i)=>n+i.cents*i.quantity,0);
 const mode=fulfillment.type==='table'?(fulfillment.table?'🍽️ PRESENCIAL · Mesa '+safe(fulfillment.table,12):'🍽️ COMER NO LOCAL · Comanda vinculada ao cadastro'):fulfillment.type==='pickup'?'🛍️ RETIRADA':'🛵 ENTREGA';
 const address=fulfillment.type==='delivery'?[fulfillment.street,fulfillment.number,fulfillment.neighborhood,fulfillment.city,fulfillment.complement,fulfillment.reference,fulfillment.postalCode].filter(Boolean).map(v=>safe(v,140)).join(', '):'';
 const extras=(values)=>values.map(x=>safe(typeof x==='string'?x:JSON.stringify(x),150)).join(', ');
 const details=items.map(i=>['• '+i.quantity+'x '+safe(i.product,120)+(i.option&&i.option!=='Único'?' · '+safe(i.option,80):'')+' — '+money(i.quantity*i.cents),
  i.flavors?.length?'   Sabores: '+extras(i.flavors):'',i.freeExtras?.length?'   Complementos: '+extras(i.freeExtras):'',i.paidExtras?.length?'   Adicionais pagos: '+extras(i.paidExtras):'',i.note?'   Obs.: '+safe(i.note):''].filter(Boolean).join('\n')).join('\n\n');
 const total=fulfillment.type==='delivery'&&deliveryFeeCents==null?'Frete a confirmar':money(subtotal+(deliveryFeeCents||0));
 const header=[preview?'🧪 TESTE — NÃO PREPARAR!':'','🔔 NOVO PEDIDO #'+id,mode,'','👤 '+safe(name,80),phone?'📱 Contato: '+safe(phone,20):'',address?'📍 '+address:''].filter(Boolean).join('\n');
 const summary=['💰 Subtotal: '+money(subtotal),fulfillment.type==='delivery'?'🛵 Tele-entrega: '+(deliveryFeeCents==null?'A confirmar':money(deliveryFeeCents)):'Sem frete','💵 Total: '+total,payment?.label?'💳 Pagamento informado: '+safe(payment.label,80):'💳 Pagamento: a confirmar',payment?.changeForCents!=null?'Troco para: '+money(payment.changeForCents):'',prepaid(fulfillment)?'⚠️ Pix obrigatório antes do preparo; confirme cobertura e pagamento.':'',legacy?'⚠️ Aguardando confirmação pelo WhatsApp.':'',canDecide?'⏳ Aguardando decisão da loja.':'⏳ Confirme pelo WhatsApp; decisão digital indisponível.'].filter(Boolean).join('\n');
 const text=[header,'🧾 ITENS DO PEDIDO\n'+details,note?'📝 Observação geral: '+safe(note):'',summary].filter(Boolean).join('\n\n');
 // Sem parse_mode: dados do cliente são texto literal, não marcação Telegram.
 // Nunca permitir uma decisão sobre um resumo incompleto.
 if(text.length<=3900)return text;
 if(canDecide)return [header,'⚠️ Pedido extenso. Consulte todos os itens e observações no painel antes de decidir.',summary].join('\n\n');
 return null;
}
async function preflight(){
 if(!db.configured()||!live()||process.env.STORE_HOURS_MODE!=='required'||process.env.STORE_HOURS_SOURCE!=='neon')return false;
 return (await loadStoreStatus()).open===true;
}
async function customerForAccount(subject,name,phone){
 // Do not claim a pre-existing phone-based customer: attach the order to its authenticated account.
 // Legacy customer row is merely a contact record; account_subject controls customer history.
 const rows=await db.run("INSERT INTO dp.customers(name,phone,account_subject) VALUES($1,NULL,$2) ON CONFLICT(account_subject) DO UPDATE SET name=excluded.name,updated_at=now() RETURNING id,name,phone",[name,subject]);
 return rows[0];
}
async function guestCustomer(requestId,name){
 const rows=await db.run('INSERT INTO dp.customers(id,name,phone) VALUES($1,$2,NULL) ON CONFLICT(id) DO NOTHING RETURNING id,name,phone',[requestId,name]);
 if(rows.length)return rows[0];
 const old=(await db.run('SELECT id,name,phone FROM dp.customers WHERE id=$1 AND phone IS NULL',[requestId]))[0];
 if(!old||old.name!==name)throw new db.StoreError('Identificador de pedido reutilizado.',409);
 return old;
}
module.exports={enabled,live,orderText,preflight,guestCustomer,customerForAccount,prepaid};
