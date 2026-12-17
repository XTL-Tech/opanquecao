'use strict';
const {randomUUID}=require('node:crypto');
const db=require('./backoffice-neon');
const pairing=require('./telegram-pairing');
const {orderText}=require('./digital-orders');
const {sendOrderImages}=require('./order-image');
const fulfillment={type:'delivery',city:'Nova Hartz',neighborhood:'Bairro fictício',street:'Endereço de teste',number:'S/N'};
const stages={awaiting_acceptance:'⏳ Aguardando decisão',accepted:'✅ Aceito',preparing:'👨‍🍳 Em preparo',completed:'🍽️ Pronto',out_for_delivery:'🛵 Saiu para entrega',delivered:'🏁 Concluído',cancelled:'❌ Negado'};
const transitions={accept:['awaiting_acceptance','accepted'],reject:['awaiting_acceptance','cancelled'],prepare:['accepted','preparing'],ready:['preparing','completed'],dispatch:['completed','out_for_delivery'],deliver:['out_for_delivery','delivered']};
function fixture(id){return {id:'QA-'+id.slice(0,8).toUpperCase(),name:'CLIENTE FICTÍCIO',items:[{quantity:1,product:'Panqueca de demonstração',option:'M',cents:3000,note:'Não produzir',freeExtras:['Complemento de teste'],paidExtras:[]}],fulfillment,note:'SIMULAÇÃO: não produzir, não cobrar e não entregar.',deliveryFeeCents:0,payment:{label:'Simulado — sem cobrança'},preview:true};}
function keyboard(id,status){
 const original=require('./telegram-approval').stageKeyboard(id,{status,fulfillment,payment_status:'pending',qa:true},[]);
 return original.map(row=>row.map(b=>({...b,callback_data:'qa:'+b.callback_data})));
}
function render(id,status){const f=fixture(id);return '🧪 HOMOLOGAÇÃO — '+stages[status]+'\nNÃO PRODUZIR · NÃO COBRAR · NÃO ENTREGAR\n\n'+orderText(f);}
async function telegram(method,body){const r=await fetch('https://api.telegram.org/bot'+process.env.TELEGRAM_BOT_TOKEN+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});const data=await r.json();if(!r.ok||data.ok!==true)throw Error('Telegram não confirmou '+method);return data.result;}
const fail=(message,status)=>Object.assign(Error(message),{status});
async function authorize(actor){
 if(process.env.VERCEL_ENV!=='production'||!require('./telegram-approval').approvalEnabled()||!['admin','manager'].includes(actor.role))throw fail('Teste indisponível.',403);
 const s=await pairing.status(actor);
 if(!s.linked||s.webhook!=='active')throw fail('Vincule o Telegram e ative o bot antes do teste.',409);
}
async function launch(actor){
 await authorize(actor);
 const id=randomUUID();
 const rows=await db.run("INSERT INTO dp.telegram_qa_orders(id,staff_id,bucket) SELECT $1,$2,floor(extract(epoch FROM now())/30)::bigint WHERE EXISTS(SELECT 1 FROM dp.telegram_operator_links l JOIN dp.staff s ON s.user_id=l.staff_id WHERE l.staff_id=$2 AND l.telegram_user_id IS NOT NULL AND s.active AND s.role IN ('admin','manager')) ON CONFLICT(staff_id,bucket) DO NOTHING RETURNING id",[id,actor.id]);
 if(!rows.length)throw fail('Teste já solicitado neste intervalo. Não duplicar envio.',409);
 return sendOne(id);
}
async function sendOne(id){
 let message;
 try{message=await telegram('sendMessage',{chat_id:process.env.TELEGRAM_CHAT_ID,text:render(id,'awaiting_acceptance'),reply_markup:{inline_keyboard:keyboard(id,'awaiting_acceptance')},link_preview_options:{is_disabled:true}});if(!Number.isSafeInteger(message?.message_id))throw Error('Sem identificação da mensagem');}
 catch{console.warn(JSON.stringify({event:'telegram_qa_send_uncertain',id}));throw fail('Envio não confirmado. Confira o grupo antes de repetir.',503);}
 await db.run('UPDATE dp.telegram_qa_orders SET message_id=$2,updated_at=now() WHERE id=$1',[id,message.message_id]);
 const imageConfirmed=await sendOrderImages({token:process.env.TELEGRAM_BOT_TOKEN,chat:process.env.TELEGRAM_CHAT_ID},fixture(id),message.message_id);
 await db.run('UPDATE dp.telegram_qa_orders SET image_confirmed=$2 WHERE id=$1',[id,imageConfirmed]);
 return {id,reference:fixture(id).id,messageConfirmed:true,imageConfirmed};
}
async function launchBatch(actor,messageId,{pace=ms=>new Promise(resolve=>setTimeout(resolve,ms))}={}){
 await authorize(actor);
 if(!Number.isSafeInteger(messageId)||messageId<1)throw fail('Comando inválido.',400);
 const ids=Array.from({length:10},()=>randomUUID());
 // Stable negative buckets are unique per Telegram command; the positive
 // single-test bucket remains unchanged. Reserve the complete batch atomically.
 const base=-(BigInt(messageId)*10n+1n);
 const rows=await db.run("WITH gate AS (INSERT INTO dp.telegram_qa_orders(id,staff_id,bucket) SELECT $1::uuid,$2,$3::bigint WHERE EXISTS(SELECT 1 FROM dp.telegram_operator_links l JOIN dp.staff s ON s.user_id=l.staff_id WHERE l.staff_id=$2 AND l.telegram_user_id IS NOT NULL AND s.active AND s.role IN ('admin','manager')) ON CONFLICT(staff_id,bucket) DO NOTHING RETURNING id), extras AS (INSERT INTO dp.telegram_qa_orders(id,staff_id,bucket) SELECT x.value::uuid,$2,$3::bigint-x.ordinality FROM gate CROSS JOIN jsonb_array_elements_text($4::jsonb) WITH ORDINALITY AS x(value,ordinality) RETURNING id) SELECT id FROM gate UNION ALL SELECT id FROM extras",[ids[0],actor.id,String(base),JSON.stringify(ids.slice(1))]);
 if(rows.length===0)return {duplicate:true,confirmed:0,images:0};
 if(rows.length!==10)throw fail('Reserva de lote incompleta.',503);
 let confirmed=0,images=0;
 const started=Date.now();
 for(const [i,id] of ids.entries()){
  if(i)await pace(3100);
  if(Date.now()-started>43000)break;
  try{const result=await sendOne(id);confirmed++;if(result.imageConfirmed)images++;else break;}
  catch{break;}
 }
 console.info(JSON.stringify({event:'telegram_qa_batch',confirmed,images,total:10}));
 return {confirmed,images,total:10};
}
async function handle(q,actorId,staff,answer,group=false){
 const m=/^qa:(accept|reject|prepare|ready|dispatch|deliver|refresh):([0-9a-f-]{36})$/i.exec(q.data||'');
 if(!m||(!group&&!['admin','manager'].includes(staff?.role))||String(q.message?.chat?.id)!==String(process.env.TELEGRAM_CHAT_ID)||!Number.isSafeInteger(q.message?.message_id)){await answer('Teste não autorizado.');return;}
 const [,action,id]=m;
 const match=await db.run("SELECT status FROM dp.telegram_qa_orders WHERE id=$1 AND message_id=$2 AND created_at>now()-interval '24 hours'",[id,q.message.message_id]);
 if(!match.length){await answer('Teste não encontrado ou expirado.');return;}
 let status=match[0].status;
 const step=action==='ready'&&status==='accepted'?['accepted','completed']:transitions[action];
 if(step){
  // updated_by references dp.staff. Never attribute a group click to the test creator.
  const updater=group?'NULL':'$4';
  const guard=group?'$4::text ~ \'^telegram:[1-9][0-9]{0,19}$\'':"EXISTS(SELECT 1 FROM dp.staff WHERE user_id=$4 AND active AND role IN ('admin','manager'))";
  const rows=await db.run("UPDATE dp.telegram_qa_orders SET status=$3,updated_by="+updater+",updated_at=now() WHERE id=$1 AND message_id=$2 AND status=$5 AND created_at>now()-interval '24 hours' AND "+guard+" RETURNING status",[id,q.message.message_id,step[1],actorId,step[0]]);
  if(rows.length){
   status=rows[0].status;
   if(group)console.info(JSON.stringify({event:'telegram_qa_transition',id,status,actorId}));
  }
  else{const fresh=await db.run('SELECT status FROM dp.telegram_qa_orders WHERE id=$1',[id]);status=fresh[0]?.status||status;}
 }
 try{await telegram('editMessageText',{chat_id:process.env.TELEGRAM_CHAT_ID,message_id:q.message.message_id,text:render(id,status),reply_markup:{inline_keyboard:keyboard(id,status)}});}catch{console.warn(JSON.stringify({event:'telegram_qa_edit_unconfirmed',id,status}));}
 await answer('TESTE: '+stages[status]);
}
// Only process explicitly queued QA messages. Never infer a coupon ID from sequence.
async function removeQueued(){
 const rows=await db.run("SELECT id,message_id FROM dp.telegram_qa_removals WHERE removed_at IS NULL AND created_at>now()-interval '48 hours' LIMIT 10");
 for(const row of rows){
  const message_id=Number(row.message_id);
  if(!Number.isSafeInteger(message_id)||message_id<=0)continue;
  await telegram('deleteMessage',{chat_id:process.env.TELEGRAM_CHAT_ID,message_id});
  await db.run('UPDATE dp.telegram_qa_removals SET removed_at=now() WHERE id=$1',[row.id]);
 }
 return {removed:rows.length};
}
module.exports={removeQueued,launch,launchBatch,handle,fixture,keyboard,render};
