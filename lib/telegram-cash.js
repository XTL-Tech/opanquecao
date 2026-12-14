'use strict';
const {timingSafeEqual}=require('node:crypto');
const db=require('./backoffice-neon'),core=require('./backoffice-core');
const tz='America/Sao_Paulo';
const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format(Number(n||0)/100);
const yesterday=(now=new Date())=>{const d=new Date(core.businessDate(now)+'T12:00:00Z');d.setUTCDate(d.getUTCDate()-1);return d.toISOString().slice(0,10);};
const dayLabel=d=>d.split('-').reverse().join('/');
async function snapshot(date){
 core.isoDate(date);
 const rows=await db.run("WITH bounds AS (SELECT ($1::date::timestamp AT TIME ZONE 'America/Sao_Paulo') AS start_at, (($1::date+1)::timestamp AT TIME ZONE 'America/Sao_Paulo') AS end_at), vals AS (SELECT o.*, subtotal_cents+coalesce(delivery_fee_cents,0) AS amount, created_at>=b.start_at AND created_at<b.end_at AS ordered_today, paid_at>=b.start_at AND paid_at<b.end_at AND payment_status='paid' AS received_today FROM dp.orders o CROSS JOIN bounds b WHERE (created_at>=b.start_at AND created_at<b.end_at) OR (paid_at>=b.start_at AND paid_at<b.end_at) OR settled_business_date=$1::date) SELECT count(*) FILTER(WHERE ordered_today) AS received_orders,count(*) FILTER(WHERE ordered_today AND status='cancelled') AS cancelled,count(*) FILTER(WHERE ordered_today AND status='delivered') AS delivered,count(*) FILTER(WHERE ordered_today AND status NOT IN ('delivered','cancelled')) AS open_orders,count(*) FILTER(WHERE ordered_today AND status<>'cancelled' AND payment_status='pending') AS unpaid,count(*) FILTER(WHERE ordered_today AND status<>'cancelled' AND fulfillment->>'type'='delivery' AND delivery_fee_cents IS NULL) AS unknown_fee,coalesce(sum(amount) FILTER(WHERE ordered_today AND status<>'cancelled' AND payment_status='pending'),0) AS unpaid_cents,count(*) FILTER(WHERE received_today) AS payments,count(*) FILTER(WHERE received_today AND status='cancelled') AS paid_cancelled,coalesce(sum(amount) FILTER(WHERE received_today),0) AS paid_total,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='cash'),0) AS cash,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='pix'),0) AS pix,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='credit'),0) AS credit,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='debit'),0) AS debit,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method='other'),0) AS other,coalesce(sum(amount) FILTER(WHERE received_today AND payment_method IS NULL),0) AS unclassified,count(*) FILTER(WHERE settled_business_date=$1::date AND status='delivered' AND payment_status='paid') AS settled_orders,coalesce(sum(amount) FILTER(WHERE settled_business_date=$1::date AND status='delivered' AND payment_status='paid'),0) AS settled_total FROM vals",[date]);
 const closings=await db.run('SELECT counted_cash_cents,discrepancy_cents FROM dp.cash_closings WHERE business_date=$1::date',[date]);
 return {date,...rows[0],formalClosing:closings[0]||null};
}
function render(s){
 return ['🌙 O PANQUECÃO — RESUMO DE CAIXA','📅 '+dayLabel(s.date)+' · horário de Brasília','',
 '🧾 PEDIDOS DO DIA (posição na consulta)',
 'Recebidos: '+s.received_orders,'Concluídos: '+s.delivered,'Cancelados/negados: '+s.cancelled,'Em andamento: '+s.open_orders,
 '', '💰 PAGAMENTOS REGISTRADOS NO DIA ('+s.payments+')',
 '💵 Dinheiro: '+money(s.cash),'📱 Pix: '+money(s.pix),'💳 Crédito: '+money(s.credit),'💳 Débito: '+money(s.debit),'Outros: '+money(s.other),
 Number(s.unclassified)?'⚠️ Sem classificação: '+money(s.unclassified):'',
 'Total bruto registrado: '+money(s.paid_total),
 '', '📊 VENDAS CONCLUÍDAS E PAGAS NO DIA',
 s.settled_orders+' pedido(s) · '+money(s.settled_total),
 '', '⚠️ CONFERÊNCIA E PENDÊNCIAS',
 'Dinheiro recebido em vendas: '+money(s.cash)+' (sem fundo inicial, sangrias ou outras entradas/saídas)',
 'Pedidos do dia sem pagamento: '+s.unpaid+' · '+money(s.unpaid_cents)+(Number(s.unknown_fee)?' (frete pendente em '+s.unknown_fee+')':''),
 Number(s.paid_cancelled)?'⚠️ '+s.paid_cancelled+' pagamento(s) de pedidos cancelados: conferir estornos antes de conciliar.':'',
 s.formalClosing?'Caixa contado: '+money(s.formalClosing.counted_cash_cents)+' · divergência do fechamento formal: '+money(s.formalClosing.discrepancy_cents):'Caixa ainda não conferido fisicamente.',
 '', 'Confira dinheiro, comprovantes Pix e maquininhas. Este resumo não encerra nem bloqueia o caixa. /caixa para atualizar.'].filter(x=>x!=='').join('\n');
}
async function send(c,text){const r=await fetch('https://api.telegram.org/bot'+c.token+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:c.chat,text}),signal:AbortSignal.timeout(10000)});const j=await r.json();if(!r.ok||j.ok!==true||!Number.isSafeInteger(j.result?.message_id))throw Error('telegram report not confirmed');return j.result.message_id;}
async function manual(c,date){return send(c,render(await snapshot(date)));}
async function nightly(c,date){
 const s=await snapshot(date);
 const rows=await db.run("INSERT INTO dp.telegram_nightly_reports(business_date,state,snapshot) VALUES($1::date,'sending',$2::jsonb) ON CONFLICT(business_date) DO NOTHING RETURNING business_date",[date,JSON.stringify(s)]);
 if(!rows.length)return {skipped:true};
 try{const id=await send(c,render(s));await db.run("UPDATE dp.telegram_nightly_reports SET state='sent',message_id=$2,updated_at=now() WHERE business_date=$1::date",[date,id]);return {sent:true};}
 catch{await db.run("UPDATE dp.telegram_nightly_reports SET state='uncertain',updated_at=now() WHERE business_date=$1::date",[date]).catch(()=>{});console.warn(JSON.stringify({event:'telegram_nightly_report_uncertain',date}));return {uncertain:true};}
}
function cronAuthorized(req){const s=process.env.CRON_SECRET||'';if(s.length<32||typeof req.headers?.authorization!=='string')return false;const a=Buffer.from(req.headers.authorization),b=Buffer.from('Bearer '+s);return a.length===b.length&&timingSafeEqual(a,b);}
async function cron(req,res){
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'||!cronAuthorized(req))return res.status(401).json({error:'Não autorizado'});
 if(process.env.VERCEL_ENV!=='production'||process.env.TELEGRAM_APPROVAL_ENABLED!=='true'||!db.configured()||!process.env.TELEGRAM_CHAT_ID||!process.env.TELEGRAM_BOT_TOKEN)return res.status(503).json({error:'Resumo indisponível'});
 try{const r=await nightly({chat:process.env.TELEGRAM_CHAT_ID,token:process.env.TELEGRAM_BOT_TOKEN},yesterday());return res.status(r.uncertain?503:200).json(r);}catch{console.warn(JSON.stringify({event:'telegram_nightly_report_failed'}));return res.status(503).json({error:'Resumo não confirmado'});}
}
module.exports={snapshot,render,manual,nightly,cron,yesterday,cronAuthorized};
