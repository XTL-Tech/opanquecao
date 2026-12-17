'use strict';
// The authenticated webhook scopes order operations to this group. Only QA creation requires pairing.
function groupMember(c,chat,from){
 return String(chat?.id)===c.chat&&/^-\d+$/.test(c.chat)&&['group','supergroup'].includes(chat.type)&&
  Number.isSafeInteger(from?.id)&&from.id>0&&from.is_bot===false;
}
const {timingSafeEqual}=require('node:crypto');
const db=require('../lib/backoffice-neon');
const core=require('../lib/backoffice-core');
const pairing=require('./telegram-pairing');
const payMethods={pay_cash:'cash',pay_pix:'pix',pay_credit:'credit',pay_debit:'debit',pay_other:'other'};
const payLabels={cash:'Dinheiro',pix:'Pix',credit:'Crédito',debit:'Débito',other:'Outro'};
const allowedRole=new Set(['admin','manager','attendant']);
function config(){
 const secret=pairing.secret(process.env.TELEGRAM_BOT_TOKEN);
 const chat=process.env.TELEGRAM_CHAT_ID||'';
 const token=process.env.TELEGRAM_BOT_TOKEN||'';
 let users;
 try{users=JSON.parse(process.env.TELEGRAM_APPROVAL_USERS||'{}');}catch{return null;}
 if(!/^[A-Za-z0-9_-]{32,256}$/.test(secret)||!chat||!token||
    !users||Array.isArray(users)||typeof users!=='object'||(!Object.keys(users).length&&!pairing.enabled())||
    Object.entries(users).some(([k,v])=>!/^\d{1,20}$/.test(k)||typeof v!=='string'||!/^[-A-Za-z0-9_.:]{1,150}$/.test(v)))return null;
 return{secret,chat,token,users};
}
function same(a,b){
 if(typeof a!=='string')return false;
 const x=Buffer.from(a),y=Buffer.from(b);
 return x.length===y.length&&timingSafeEqual(x,y);
}
async function telegram(c,method,body){
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/'+method,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)
 });
 const data=await r.json();
 if(!r.ok||data.ok!==true)throw Error('telegram');
}
function approvalEnabled(){return process.env.VERCEL_ENV==='production'&&process.env.TELEGRAM_APPROVAL_ENABLED==='true'&&!!config()&&db.configured();}
async function approvalAvailable(){
 if(!module.exports.approvalEnabled())return false;
 if(!pairing.enabled())return true;
 return Object.keys(config()?.users||{}).length>0||await pairing.hasOperator();
}
const stageLabels={accepted:'✅ PEDIDO ACEITO',preparing:'👨‍🍳 EM PREPARO',completed:'🍽️ PEDIDO PRONTO',out_for_delivery:'🛵 SAIU PARA ENTREGA',delivered:'🏁 PEDIDO CONCLUÍDO',cancelled:'❌ PEDIDO NEGADO'};
const stageActions={prepare:{from:'accepted',to:'preparing'},ready:{from:'preparing',to:'completed'},dispatch:{from:'completed',to:'out_for_delivery'},finish:{from:'completed',to:'delivered'},deliver:{from:'out_for_delivery',to:'delivered'}};
function customerMessage(id,order){
 const delivery=order.fulfillment?.type==='delivery',table=order.fulfillment?.type==='table';
 const prefix='Olá! Aqui é O Panquecão. Pedido #'+String(order.ref_code||id.slice(0,8)).toUpperCase()+': ';
 const prepaid=require('./digital-orders').prepaid(order.fulfillment);
 const text={accepted:prepaid&&(order.payment_status!=='paid'||order.payment_method!=='pix')?'pedido aceito. Aguardamos a confirmação do Pix antes de preparar.':'pedido aceito! Vamos preparar seus itens.',preparing:'estamos preparando seu pedido.',completed:delivery?'seu pedido está pronto e aguarda a saída para entrega.':table?'seu pedido está pronto para ser servido.':'seu pedido está pronto para retirada.',out_for_delivery:delivery?'seu pedido saiu para entrega!':null,delivered:delivery?'pedido entregue. Obrigado pela preferência!':table?'pedido servido. Obrigado pela preferência!':'pedido retirado. Obrigado pela preferência!',cancelled:'pedido cancelado ou não aceito. Fale conosco se precisar.'}[order.status];
 return text?prefix+text:null;
}
function stageKeyboard(id,order,old){
 const btn=(text,action)=>({text,callback_data:action+':'+id});
 const rows=[],notify=[];
 const prepaid=require('./digital-orders').prepaid(order.fulfillment);
 if(['pending_customer','awaiting_acceptance'].includes(order.status))rows.push([btn('✅ Aceitar pedido','accept'),btn('❌ Negar pedido','reject')]);
 if(order.status==='accepted'&&prepaid&&(order.payment_status!=='paid'||order.payment_method!=='pix'))rows.push([btn('💳 Confirmar Pix recebido','pix_confirm')]);
 else if(['accepted','preparing'].includes(order.status))rows.push([btn('🍽️ Pedido pronto','ready')]);
 if(order.status==='completed')rows.push([order.fulfillment?.type==='delivery'?btn('🛵 Saiu para entrega','dispatch'):btn(order.fulfillment?.type==='table'?'✅ Servido / concluir':'✅ Retirado / concluir','finish')]);
 if(order.status==='out_for_delivery')rows.push([btn('✅ Entregue','deliver')]);
 if(!order.qa&&['accepted','preparing','completed','out_for_delivery','delivered'].includes(order.status)&&order.payment_status==='pending'&&!prepaid){
  rows.push([btn('💵 Recebi dinheiro','pay_cash'),btn('📱 Recebi Pix','pay_pix')],[btn('💳 Recebi crédito','pay_credit'),btn('💳 Recebi débito','pay_debit')],[btn('Recebi outro','pay_other')]);
 }
 if(!['delivered','cancelled'].includes(order.status)||(!order.qa&&order.status==='delivered'&&order.payment_status==='pending'))rows.push([btn('🔄 Atualizar status','refresh')]);
 for(const row of Array.isArray(old)?old:[]){
  if(!Array.isArray(row))continue;
  const links=row.filter(b=>typeof b?.url==='string'&&(/^https:\/\/wa\.me\/55\d{10,11}(?:\?text=|$)/.test(b.url)||/^https:\/\/www\.google\.com\/maps\?q=-?\d+(?:\.\d+)?,-?\d+(?:\.\d+)?$/.test(b.url)));
  if(links.length){const mapped=links.map(b=>{
   const phone=/^https:\/\/wa\.me\/(55\d{10,11})(?:\?text=|$)/.exec(b.url);
   if(!phone||order.qa)return {text:b.text||'📍 Ver rota de entrega',url:b.url};
   const msg=customerMessage(id,order);
   return msg?{text:'💬 Avisar cliente no WhatsApp',url:'https://wa.me/'+phone[1]+'?text='+encodeURIComponent(msg)}:{text:'💬 Contato WhatsApp',url:b.url};
  });for(const b of mapped){if(b.url.startsWith('https://wa.me/')&&!order.qa)notify.push([b]);else rows.push([b]);}}
 }
 return [...notify,...rows];
}
async function renderStage(c,q,id,order){
 const status=stageLabels[order.status]||'⏳ AGUARDANDO DECISÃO';
 const original=String(q.message.text||q.message.caption||'#'+id.slice(0,8)).replace(/^(?:✅ PEDIDO ACEITO[^\n]*|👨‍🍳 EM PREPARO|🍽️ PEDIDO PRONTO|🛵 SAIU PARA ENTREGA|🏁 PEDIDO CONCLUÍDO|❌ PEDIDO NEGADO|⏳ AGUARDANDO DECISÃO)\n+/u,'').replace(/⏳ Aguardando decisão da loja\./g,'').replace(/⚠️ Aguardando confirmação pelo WhatsApp\./g,'').trim();
 const updated=order.payment_status==='paid'?'💳 Pagamento registrado: '+(payLabels[order.payment_method]||'confirmado'):'';
 const amounts=Number.isSafeInteger(order.subtotal_cents)?['💰 Subtotal: '+(order.subtotal_cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}),order.fulfillment?.type==='delivery'?'🛵 Tele-entrega: '+(order.delivery_fee_cents==null?'A confirmar':(order.delivery_fee_cents/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'})):'', '💵 Total: '+(order.fulfillment?.type==='delivery'&&order.delivery_fee_cents==null?'Frete a confirmar':((order.subtotal_cents+(order.delivery_fee_cents||0))/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'}))].filter(Boolean).join('\n'):'';
 const base=amounts?original.replace(/^(?:💰 Subtotal:|🛵 Tele-entrega:|💵 Total:).*$/gmu,'').trim():original;
 const body=[status,updated,base.replace(/^💳 Pagamento registrado: [^\n]*\n*/u,'').trim(),amounts].filter(Boolean).join('\n\n').slice(0,4000);
 const reply_markup={inline_keyboard:stageKeyboard(id,order,q.message.reply_markup?.inline_keyboard)};
 if(typeof q.message.text==='string')await telegram(c,'editMessageText',{chat_id:c.chat,message_id:q.message.message_id,text:body,reply_markup});
 else await telegram(c,'editMessageCaption',{chat_id:c.chat,message_id:q.message.message_id,caption:body.slice(0,1000),reply_markup});
}
function orderGuard(group,legacyAccept){
 const roles=legacyAccept?"'admin','manager','attendant'":"'admin','manager'";
 const staff="EXISTS(SELECT 1 FROM dp.staff WHERE user_id=$2 AND active=true AND role IN ("+roles+"))";
 return group?"($2::text ~ '^telegram:[1-9][0-9]{0,19}$' )":staff;
}
async function moveStage(id,actorId,action,order,group=false){
 const a=action==='ready'&&order.status==='accepted'?{from:'accepted',to:'completed'}:stageActions[action],prepaid=require('./digital-orders').prepaid(order.fulfillment);
 if(Object.hasOwn(payMethods,action)){
  const method=payMethods[action];
  if(!['accepted','preparing','completed','out_for_delivery','delivered'].includes(order.status)||order.payment_status!=='pending'||(prepaid&&method!=='pix')||(order.fulfillment?.type==='delivery'&&order.delivery_fee_cents==null))return null;
  return (await db.run("UPDATE dp.orders SET payment_status='paid',payment_method=$3,paid_at=now(),updated_by=$2,updated_at=now() WHERE request_id=$1 AND origin='site' AND telegram_state='sent' AND status IN ('accepted','preparing','completed','out_for_delivery','delivered') AND payment_status='pending' AND (fulfillment->>'type'<>'delivery' OR delivery_fee_cents IS NOT NULL) AND ($3='pix' OR NOT $4::boolean) AND "+orderGuard(group,false)+" RETURNING *",[id,actorId,method,prepaid]))[0]||null;
 }
 if(action==='pix_confirm'){
  if(order.status!=='accepted'||!prepaid||order.payment_status!=='pending')return null;
  return (await db.run("UPDATE dp.orders SET payment_status='paid',payment_method='pix',paid_at=now(),updated_by=$2,updated_at=now() WHERE request_id=$1 AND origin='site' AND telegram_state='sent' AND status='accepted' AND payment_status='pending' AND delivery_fee_cents IS NOT NULL AND "+orderGuard(group,false)+" RETURNING *",[id,actorId]))[0]||null;
 }
 if(!a||order.status!==a.from||!core.statusAllowed(a.from,a.to))return null;
 const delivery=order.fulfillment?.type==='delivery';
 if((action==='dispatch'||action==='deliver')&&!delivery||action==='finish'&&delivery)return null;
 if(prepaid&&(order.payment_status!=='paid'||order.payment_method!=='pix'))return null;
 const time=a.to==='delivered'?',delivered_at=now()':a.to==='out_for_delivery'?',dispatched_at=now()':'';
 return (await db.run("UPDATE dp.orders SET status=$3,updated_by=$2,updated_at=now()"+time+" WHERE request_id=$1 AND origin='site' AND telegram_state='sent' AND status=$4 AND (fulfillment->>'type'=$5) AND (NOT $6::boolean OR (payment_status='paid' AND payment_method='pix')) AND "+orderGuard(group,false)+" RETURNING *",[id,actorId,a.to,a.from,order.fulfillment?.type,prepaid]))[0]||null;
}
async function handler(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='POST')return res.status(405).json({error:'Método inválido'});
 const c=config();
 if(!c||!approvalEnabled())return res.status(503).json({error:'Aprovação desabilitada'});
 if(!same(req.headers?.['x-telegram-bot-api-secret-token'],c.secret))return res.status(403).json({error:'Origem não autorizada'});
 const update=req.body||{},callback=update.callback_query;
 if((update.message?.reply_to_message?.text?.startsWith('🧾 ')&&typeof update.message.text==='string'&&!update.message.text.startsWith('/'))||/^\/(?:painel|menu|limpar)(?:@\w+)?(?:\s|$)/.test(update.message?.text||'')||String(callback?.data||'').startsWith('bo:')){
  const answer=text=>telegram(c,'answerCallbackQuery',{callback_query_id:callback.id,text}).catch(()=>{});
  try{await require('./telegram-panel').handle(c,update,answer);}
  catch{
   console.warn(JSON.stringify({event:'telegram_panel_unconfirmed'}));
   const msg=callback?.message||update.message;
   if(String(msg?.chat?.id)===c.chat)await telegram(c,'sendMessage',{chat_id:c.chat,text:'Operação não confirmada. Consulte o registro antes de repetir.'}).catch(()=>{});
  }
  return res.status(200).json({ok:true});
 }
 if(req.body?.message){
  const m=req.body.message;
  if(String(m.chat?.id)===c.chat&&typeof m.text==='string'&&/^\/(?:caixa|frete|teste)(?:@[A-Za-z0-9_]+)?(?:\s|$)/.test(m.text)){
   try{
    if(!m.sender_chat&&groupMember(c,m.chat,m.from)&&!m.text.startsWith('/teste')){
     await require('./telegram-group-commands').handle(c,m,'telegram:'+m.from.id,true);
     return res.status(200).json({ok:true});
    }
    const tid=String(m.from?.id||'');const actor=Object.hasOwn(c.users,tid)?c.users[tid]:await pairing.operator(tid);const staff=actor?await db.staff(actor):null;if(staff?.active&&['admin','manager'].includes(staff.role)){await require('./telegram-group-commands').handle(c,m,actor);}}
   catch{console.warn(JSON.stringify({event:'telegram_group_command_failed'}));return res.status(503).json({error:'Comando não confirmado'});}
  }else await pairing.redeem(m);
  return res.status(200).json({ok:true});
 }
 const q=req.body?.callback_query;
 if(!q||typeof q.id!=='string'||q.id.length>128)return res.status(200).json({ok:true});
 const answer=async(text)=>{try{await telegram(c,'answerCallbackQuery',{callback_query_id:q.id,text,show_alert:true});}catch{/* A confirmação do banco continua sendo a fonte de verdade. */}};
 const qa=typeof q.data==='string'&&q.data.startsWith('qa:');
 const match=typeof q.data==='string'?/^(accept|reject|prepare|ready|dispatch|finish|deliver|pix_confirm|pay_cash|pay_pix|pay_credit|pay_debit|pay_other|refresh):(.+)$/.exec(q.data):null;
 const id=match?.[2]||'',action=match?.[1],reject=action==='reject';
 const digital=require('./digital-orders').enabled();
 if((!qa&&!core.UUID.test(id))||String(q.message?.chat?.id)!==c.chat||!Number.isSafeInteger(q.message?.message_id)){
  await answer('Operação não autorizada.');return res.status(200).json({ok:true});
 }
 const telegramId=String(q.from?.id||'');
 try{
  const group=(qa||!!match)&&groupMember(c,q.message.chat,q.from);
  const actorId=group?'telegram:'+telegramId:
   Object.hasOwn(c.users,telegramId)?c.users[telegramId]:await pairing.operator(telegramId);
  const staff=!group&&actorId?await db.staff(actorId):null;
  if(!group&&(!staff?.active||!allowedRole.has(staff.role)||((digital||action!=='accept')&&!['admin','manager'].includes(staff.role)))){
   await answer('Usuário não autorizado.');return res.status(200).json({ok:true});
  }
  if(qa){await require('./telegram-qa').handle(q,actorId,staff,answer,group);return res.status(200).json({ok:true});}
  if(!['accept','reject'].includes(action)){
   const order=await db.getOrder(id);
   if(!order||order.origin!=='site'||order.telegram_state!=='sent'){await answer('Pedido indisponível.');return res.status(200).json({ok:true});}
   if(action==='refresh'){
    await renderStage(c,q,id,order).catch(()=>{});await answer('Status consultado.');return res.status(200).json({ok:true});
   }
   const next=await moveStage(id,actorId,action,order,group);
   if(!next){await renderStage(c,q,id,order).catch(()=>{});await answer('Etapa indisponível. Verifique o status e o pagamento.');return res.status(200).json({ok:true});}
   await answer(action==='pix_confirm'||Object.hasOwn(payMethods,action)?'Pagamento registrado como recebido pelo operador.':stageLabels[next.status]);
   await renderStage(c,q,id,next).catch(()=>{});
   return res.status(200).json({ok:true});
  }
  // O clique confirma explicitamente cliente e loja. Uma única atualização
  // condicional impede reaceitar, reabrir ou aceitar pedido com frete pendente.
  if(reject){
   const rows=await db.run("UPDATE dp.orders SET status='cancelled',updated_by=$2,updated_at=now() WHERE request_id=$1 AND origin='site' AND telegram_state='sent' AND status IN ('pending_customer','awaiting_acceptance') AND payment_status='pending' AND "+orderGuard(group,false)+" RETURNING request_id",[id,actorId]);
   await answer(rows.length===1?'Pedido rejeitado.':'Pedido indisponível para rejeição. Consulte o painel.');
   if(rows.length===1){const rejected=await db.getOrder(id);if(rejected)await renderStage(c,q,id,rejected).catch(()=>{});}
   return res.status(200).json({ok:true});
  }
  const rows=await db.run(
   "UPDATE dp.orders SET status='accepted',accepted_at=now(),updated_by=$2,updated_at=now() "+
   "WHERE request_id=$1 AND origin='site' AND telegram_state='sent' "+
   "AND status IN ('pending_customer','awaiting_acceptance') "+
   "AND (fulfillment->>'type'<>'delivery' OR delivery_fee_cents IS NOT NULL) "+
   "AND "+orderGuard(group,!digital)+" RETURNING request_id,status",
   [id,actorId]);
  if(rows.length!==1){
   const order=await db.getOrder(id);
   await answer(order?.status==='accepted'?'Pedido já aceito.':
    order?.fulfillment?.type==='delivery'&&order.delivery_fee_cents===null?
     'Defina o frete com /frete CÓDIGO VALOR no grupo antes de aprovar.':'Pedido indisponível para aceite. Consulte o painel.');
   return res.status(200).json({ok:true});
  }
  await answer(digital?'Pedido aceito. Confira as condições de pagamento antes de preparar.':'Pedido aceito pela loja. Liberado para produção.');
  const accepted=await db.getOrder(id);
  if(accepted)await renderStage(c,q,id,{...accepted,status:'accepted'}).catch(()=>{});
  return res.status(200).json({ok:true});
 }catch{
  await answer('Não foi possível confirmar o aceite. Consulte o painel.');
  return res.status(503).json({error:'Decisão não confirmada'});
 }
}
module.exports={handler,approvalEnabled,approvalAvailable,stageKeyboard,moveStage,customerMessage};
