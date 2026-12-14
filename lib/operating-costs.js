'use strict';
const db=require('./backoffice-neon'),c=require('./backoffice-core'),{AuthError}=require('./backoffice-neon-auth');
const EXPENSES=['staff','staff_extra','water','electricity','rent','gas','internet','maintenance','cleaning','delivery','payment_fee','tax','marketing','equipment','other'];
const LOSSES=['spoilage','damage','theft','waste'],CATEGORIES=[...EXPENSES,...LOSSES,'lost_sale'];
function management(a){if(!['admin','manager'].includes(a?.role))throw new AuthError('Acesso restrito à gestão.',403);}
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T12:00:00Z')))c.fail('Data inválida.');return c.isoDate(v);}
function normalize(b){
 if(!CATEGORIES.includes(b.category))c.fail('Categoria inválida.');
 const occurredOn=date(b.date),today=c.businessDate();if(occurredOn>today)c.fail('Competência futura: registre como planejamento, não despesa realizada.');
 const description=c.note(b.description,200);if(description.length<2)c.fail('Informe a descrição.');
 const amountCents=c.cents(b.amountCents,100000000);if(!amountCents)c.fail('Informe valor positivo.');
 const buyerCnpj=String(b.buyerCnpj||'').replace(/[.\/\s-]/g,'');if(buyerCnpj&&!/^\d{14}$/.test(buyerCnpj))c.fail('CNPJ inválido.');
 const nonCash=!EXPENSES.includes(b.category);
 const paymentStatus=nonCash?'not_applicable':b.paymentStatus;
 if(!nonCash&&!['paid','pending'].includes(paymentStatus))c.fail('Informe a situação do pagamento.');
 const paidOn=paymentStatus==='paid'?date(b.paidOn):null;if(paidOn&&paidOn>today)c.fail('Pagamento futuro não é realizado.');
 const dueOn=!nonCash&&b.dueOn?date(b.dueOn):null;
 return {category:b.category,occurredOn,description,amountCents,buyerCnpj:buyerCnpj||null,counterparty:c.note(b.counterparty,120),documentRef:c.note(b.documentRef,100),note:c.note(b.note,500),paymentStatus,paidOn,dueOn};
}
async function save(actor,b){
 management(actor);if(typeof b.id!=='string'||!c.UUID.test(b.id))c.fail('Identificador inválido.');
 const v=normalize(b),hash=c.digest(v);
 await db.run("INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,counterparty,buyer_cnpj,amount_cents,payment_status,paid_on,due_on,document_ref,note,payload_hash,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13,$14) ON CONFLICT(id) DO NOTHING",[b.id,v.occurredOn,v.category,v.description,v.counterparty,v.buyerCnpj,v.amountCents,v.paymentStatus,v.paidOn,v.dueOn,v.documentRef,v.note,hash,actor.id]);
 const row=(await db.run("SELECT id,payload_hash FROM dp.operating_cost_records WHERE id=$1",[b.id]))[0];
 if(!row||row.payload_hash!==hash)throw new db.StoreError('Identificador já utilizado com dados diferentes.',409);
 return {id:row.id};
}
async function list(actor,query={}){
 management(actor);const month=String(query.month||c.businessDate().slice(0,7));if(!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)||month<'2000-01'||month>'2100-12')c.fail('Mês inválido.');
 const from=month+'-01';
 const [rows,summary]=await Promise.all([
 db.run("SELECT r.id,r.occurred_on,r.category,r.description,r.counterparty,r.buyer_cnpj,r.amount_cents,CASE WHEN p.record_id IS NOT NULL THEN 'paid' ELSE r.payment_status END AS payment_status,coalesce(p.paid_on,r.paid_on) AS paid_on,r.due_on,r.document_ref,r.note,v.reason AS void_reason FROM dp.operating_cost_records r LEFT JOIN dp.operating_cost_payments p ON p.record_id=r.id LEFT JOIN dp.operating_cost_voids v ON v.record_id=r.id WHERE r.occurred_on >= $1::date AND r.occurred_on < $1::date+interval '1 month' ORDER BY r.occurred_on DESC,r.created_at DESC,r.id LIMIT 200",[from]),
 db.run("SELECT coalesce(sum(r.amount_cents) FILTER(WHERE r.payment_status<>'not_applicable' AND r.category<>'equipment'),0)::text AS expenses_cents,coalesce(sum(r.amount_cents) FILTER(WHERE r.category='equipment'),0)::text AS equipment_cents,coalesce(sum(r.amount_cents) FILTER(WHERE r.payment_status='not_applicable' AND r.category<>'lost_sale'),0)::text AS losses_cents,coalesce(sum(r.amount_cents) FILTER(WHERE r.category='lost_sale'),0)::text AS lost_sales_cents,count(*)::int AS records FROM dp.operating_cost_records r WHERE r.occurred_on >= $1::date AND r.occurred_on < $1::date+interval '1 month' AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id)",[from])
 ]);return {month,rows,...summary[0]};
}
async function pay(actor,b){
 management(actor);if(typeof b.id!=='string'||!c.UUID.test(b.id))c.fail('Registro inválido.');
 const paidOn=date(b.paidOn);if(paidOn>c.businessDate())c.fail('Data futura.');
 const rows=await db.run("INSERT INTO dp.operating_cost_payments(record_id,paid_on,created_by) SELECT r.id,$2,$3 FROM dp.operating_cost_records r WHERE r.id=$1 AND r.payment_status='pending' AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id) ON CONFLICT(record_id) DO NOTHING RETURNING record_id",[b.id,paidOn,actor.id]);
 if(!rows.length)throw new db.StoreError('Registro não elegível ou já baixado.',409);
 return {ok:true};
}
async function voidRecord(actor,b){
 management(actor);if(typeof b.id!=='string'||!c.UUID.test(b.id))c.fail('Registro inválido.');
 const reason=c.note(b.reason,300);if(reason.length<3)c.fail('Informe o motivo da correção.');
 const rows=await db.run("INSERT INTO dp.operating_cost_voids(record_id,reason,created_by) SELECT id,$2,$3 FROM dp.operating_cost_records WHERE id=$1 ON CONFLICT(record_id) DO NOTHING RETURNING record_id",[b.id,reason,actor.id]);
 if(!rows.length)throw new db.StoreError('Registro não encontrado ou já corrigido.',409);return {ok:true};
}
module.exports={normalize,save,list,pay,voidRecord,CATEGORIES};
