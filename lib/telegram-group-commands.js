'use strict';
const db=require('./backoffice-neon');
const core=require('./backoffice-core');
const cash=require('./telegram-cash');
const send=async(c,text)=>{
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:c.chat,text}),signal:AbortSignal.timeout(8000)});
 const j=await r.json();if(!r.ok||j.ok!==true)throw Error('telegram group reply');
};
async function handle(c,message,actorId,group=false){
 const text=String(message.text||'').trim();
 if(/^\/teste(?:@[A-Za-z0-9_]+)?\s+10$/i.test(text)){
  const staff=await db.staff(actorId);
  if(!staff?.active||!['admin','manager'].includes(staff.role))return;
  const result=await require('./telegram-qa').launchBatch({id:actorId,role:staff.role},message.message_id);
  if(!result.duplicate&&result.confirmed!==10)await send(c,'🧪 Lote parcial: '+result.confirmed+'/10 pedidos e '+result.images+'/10 cupons confirmados. Confira o grupo antes de solicitar outro lote.').catch(()=>{});
  return;
 }
 const report=/^\/caixa(?:@[A-Za-z0-9_]+)?(?:\s+(hoje|ontem|\d{4}-\d{2}-\d{2}))?$/i.exec(text);
 if(report){
  const day=report[1]?.toLowerCase()||'hoje';
  const date=day==='hoje'?core.businessDate():day==='ontem'?cash.yesterday():day;
  try{core.isoDate(date);if(date>core.businessDate())throw Error('future');}catch{await send(c,'Data inválida. Use /caixa hoje ou /caixa ontem.');return;}
  await cash.manual(c,date);return;
 }
 const fee=/^\/frete(?:@[A-Za-z0-9_]+)?\s+([A-F0-9]{8})\s+(\d{1,3})(?:[,.](\d{1,2}))?$/i.exec(text);
 if(!fee){await send(c,'Comandos: /caixa hoje · /caixa ontem · /frete CÓDIGO 10,00 · /teste 10');return;}
 const cents=Number(fee[2])*100+Number((fee[3]||'').padEnd(2,'0'));
 if(cents>10000){await send(c,'Frete fora do limite de R$ 100,00.');return;}
 const guard=group?"$3::text ~ '^telegram:[1-9][0-9]{0,19}$'":"EXISTS(SELECT 1 FROM dp.staff WHERE user_id=$3 AND active AND role IN ('admin','manager'))";
 const rows=await db.run("UPDATE dp.orders SET delivery_fee_cents=$2,updated_by=$3,updated_at=now() WHERE ref_code=$1 AND origin='site' AND telegram_state='sent' AND status IN ('pending_customer','awaiting_acceptance') AND payment_status='pending' AND fulfillment->>'type'='delivery' AND "+guard+" RETURNING ref_code,subtotal_cents,delivery_fee_cents",[fee[1].toUpperCase(),cents,actorId]);
 if(!rows.length){await send(c,'Pedido não localizado ou frete não editável nessa etapa.');return;}
 const o=rows[0],money=n=>(n/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
 await send(c,'✅ Frete registrado no pedido #'+o.ref_code+': '+money(o.delivery_fee_cents)+'\nTotal atualizado: '+money(o.subtotal_cents+o.delivery_fee_cents)+'\nVolte à mensagem original, toque em Aceitar ou Atualizar status. Cupom original é uma fotografia do pedido no envio.');
}
module.exports={handle};
