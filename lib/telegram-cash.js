'use strict';
const {timingSafeEqual}=require('node:crypto');
const db=require('./backoffice-neon'),core=require('./backoffice-core');
const tz='America/Sao_Paulo';
const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n)/100);
const yesterday=(now=new Date())=>{const d=new Date(core.businessDate(now)+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);};
// Cron runs in UTC. Treat a delayed run through the first local hour after
// midnight as the same business day; reject runs outside the closing window.
function reportDate(now=new Date()){
 const hour=Number(new Intl.DateTimeFormat('en-GB',{timeZone:tz,hour:'2-digit',hourCycle:'h23'}).format(now));
 return hour===23?core.businessDate(now):hour===0?yesterday(now):null;
}
const totals=['cash','pix','credit','debit','other','unclassified'];
const fields=['received_orders','cancelled','delivered','open_orders','unpaid','unknown_fee','unpaid_cents','payments','paid_cancelled','paid_total',...totals,'settled_orders','settled_total','late_payments','undated_payments','excluded_payments'];
class InvalidSnapshot extends Error {}
function validateSnapshot(s){
 core.isoDate(s.date);
 for(const key of fields){
  const value=s[key],n=Number(value);
  if(!((typeof value==='number')||(typeof value==='string'&&/^(0|[1-9]\d*)$/.test(value)))||!Number.isSafeInteger(n)||n<0)throw new InvalidSnapshot('invalid cash aggregate: '+key);
 }
 const sum=totals.reduce((n,k)=>n+Number(s[k]),0);
 if(!Number.isSafeInteger(sum)||sum!==Number(s.paid_total)||(!Number(s.payments)&&Number(s.paid_total)!==0))throw new InvalidSnapshot('inconsistent cash aggregate');
 return s;
}
const dayLabel=d=>d.split('-').reverse().join('/');
async function snapshot(date){
 core.isoDate(date);
 const rows=await db.run("WITH bounds AS (SELECT ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS start_at, (($1::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS end_at), vals AS (SELECT o.*, subtotal_cents+coalesce(delivery_fee_cents,0) AS amount, created_at>=b.start_at AND created_at<b.end_at AS ordered_today, paid_at>=b.start_at AND paid_at<b.end_at AND payment_status='paid' AS received_today FROM dp.reporting_orders o CROSS JOIN bounds b WHERE (created_at>=b.start_at AND created_at<b.end_at) OR (paid_at>=b.start_at AND paid_at<b.end_at) OR settled_business_date=$1::date) SELECT count(*) FILTER(WHERE ordered_today) AS received_orders,count(*) FILTER(WHERE ordered_today AND status='cancelled') AS cancelled,count(*) FILTER(WHERE ordered_today AND status='delivered') AS delivered,count(*) FILTER(WHERE ordered_today AND status NOT IN ('delivered','cancelled')) AS open_orders,count(*) FILTER(WHERE ordered_today AND status<>'cancelled' AND payment_status='pending') AS unpaid,count(*) FILTER(WHERE ordered_today AND status<>'cancelled' AND fulfillment->>'type'='delivery' AND delivery_fee_cents IS NULL) AS unknown_fee,coalesce(sum(amount) FILTER(WHERE ordered_today AND status<>'cancelled' AND payment_status='pending'),0) AS unpaid_cents,count(*) FILTER(WHERE received_today) AS payments,count(*) FILTER(WHERE received_today AND status='cancelled') AS paid_cancelled,coalesce(sum(amount) FILTER(WHERE received_today),0) AS paid_total,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='cash'),0) AS cash,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='pix'),0) AS pix,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='credit'),0) AS credit,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='debit'),0) AS debit,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='other'),0) AS other,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method IS NULL),0) AS unclassified,count(*) FILTER(WHERE settled_business_date=$1::date AND status='delivered' AND payment_status='paid') AS settled_orders,coalesce(sum(amount) FILTER(WHERE settled_business_date=$1::date AND status='delivered' AND payment_status='paid'),0) AS settled_total,count(*) FILTER(WHERE ordered_today AND payment_status='paid' AND paid_at>=(SELECT end_at FROM bounds)) AS late_payments,count(*) FILTER(WHERE payment_status='paid' AND paid_at IS NULL AND (ordered_today OR settled_business_date=$1::date)) AS undated_payments,(SELECT count(*) FROM dp.orders o CROSS JOIN bounds b WHERE o.payment_status='paid' AND o.paid_at>=b.start_at AND o.paid_at<b.end_at AND NOT EXISTS(SELECT 1 FROM dp.reporting_orders r WHERE r.request_id=o.request_id)) AS excluded_payments FROM vals",[date]);
 if(!Array.isArray(rows)||rows.length!==1||!rows[0])throw new InvalidSnapshot('missing cash aggregate');
 const s=validateSnapshot({date,...rows[0]});
 const closings=await db.run('SELECT counted_cash_cents,discrepancy_cents FROM dp.cash_closings WHERE business_date=$1::date',[date]);
 return {...s,formalClosing:closings[0]||null};
}
function render(s){
 validateSnapshot(s);
 return ['🌙 O PANQUECÃO — RESUMO DE CAIXA','📅 '+dayLabel(s.date),'',
 '💵 Dinheiro: '+money(s.cash),'📱 Pix: '+money(s.pix),'💳 Crédito: '+money(s.credit),'💳 Débito: '+money(s.debit),
 Number(s.other)?'Outros: '+money(s.other):null,
 Number(s.unclassified)?'Sem classificação: '+money(s.unclassified):null,
 '', '💰 Total registrado (recebido): '+money(s.paid_total),'',
 Number(s.payments)===0?'Nenhum pagamento confirmado nesta data.':null,
 Number(s.unpaid)?'⏳ '+s.unpaid+' pedido(s) sem pagamento confirmado · '+money(s.unpaid_cents)+'\nNão compõe o caixa.':null,
 Number(s.unknown_fee)?'Fretes a definir: '+s.unknown_fee+' pedido(s).':null,
 Number(s.open_orders)?'Pedidos em aberto: '+s.open_orders:null,
 Number(s.paid_cancelled)?'Pagamentos em pedidos cancelados: '+s.paid_cancelled+'; confira.':null,
 Number(s.late_payments)?s.late_payments+' pagamento(s) confirmados fora desta data.':null,
 Number(s.undated_payments)?s.undated_payments+' pagamento(s) sem data de confirmação; confira.':null,
 Number(s.excluded_payments)?s.excluded_payments+' pagamento(s) fora do escopo do relatório; confira.':null,
 'Valores registrados até esta consulta.'].filter(x=>x!==null).join('\n');
}
async function send(c,text){const r=await fetch('https://api.telegram.org/bot'+c.token+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:c.chat,text}),signal:AbortSignal.timeout(10000)});const j=await r.json();if(!r.ok||j.ok!==true||!Number.isSafeInteger(j.result?.message_id))throw Error('telegram report not confirmed');return j.result.message_id;}
async function manual(c,date){
 let text;
 try{text=render(await snapshot(date));}
 catch{console.warn(JSON.stringify({event:'telegram_cash_snapshot_unavailable',date}));return send(c,'⚠️ Resumo de caixa indisponível ('+dayLabel(date)+'). Consulte novamente; nenhum valor foi confirmado.');}
 return send(c,text);
}
async function nightly(c,date){
 const s=await snapshot(date),text=render(s);
 if(Number(s.paid_total)===0&&[s.received_orders,s.late_payments,s.undated_payments,s.excluded_payments].some(Number))console.warn(JSON.stringify({event:'telegram_cash_zero_with_activity',date,orders:Number(s.received_orders),pending:Number(s.unpaid),payments:Number(s.payments),late:Number(s.late_payments),undated:Number(s.undated_payments),excluded:Number(s.excluded_payments)}));
 const rows=await db.run("INSERT INTO dp.telegram_nightly_reports(business_date,state,snapshot) VALUES($1::date,'sending',$2::jsonb) ON CONFLICT(business_date) DO NOTHING RETURNING business_date",[date,JSON.stringify(s)]);
 if(!rows.length)return {skipped:true};
 try{const id=await send(c,text);await db.run("UPDATE dp.telegram_nightly_reports SET state='sent',message_id=$2,updated_at=now() WHERE business_date=$1::date",[date,id]);return {sent:true};}
 catch{await db.run("UPDATE dp.telegram_nightly_reports SET state='uncertain',updated_at=now() WHERE business_date=$1::date",[date]).catch(()=>{});console.warn(JSON.stringify({event:'telegram_nightly_report_uncertain',date}));return {uncertain:true};}
}
function cronAuthorized(req){const s=process.env.CRON_SECRET||'';if(s.length<32||typeof req.headers?.authorization!=='string')return false;const a=Buffer.from(req.headers.authorization),b=Buffer.from('Bearer '+s);return a.length===b.length&&timingSafeEqual(a,b);}
async function cron(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'||!cronAuthorized(req))return res.status(401).json({error:'Não autorizado'});
 if(process.env.VERCEL_ENV!=='production'||process.env.TELEGRAM_APPROVAL_ENABLED!=='true'||!db.configured()||!process.env.TELEGRAM_CHAT_ID||!process.env.TELEGRAM_BOT_TOKEN)return res.status(503).json({error:'Resumo indisponível'});
 const date=reportDate();
 if(!date)return res.status(200).json({skipped:true,reason:'outside_closing_window'});
 await require("./telegram-qa").removeQueued().catch(()=>console.warn("telegram_qa_cleanup_pending"));
 try{const r=await nightly({chat:process.env.TELEGRAM_CHAT_ID,token:process.env.TELEGRAM_BOT_TOKEN},date);return res.status(r.uncertain?503:200).json(r);}catch{console.warn(JSON.stringify({event:'telegram_nightly_report_failed',date}));return res.status(503).json({error:'Resumo não confirmado'});}
}
module.exports={snapshot,render,manual,nightly,cron,yesterday,reportDate,cronAuthorized};
