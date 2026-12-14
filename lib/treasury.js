'use strict';
const db=require('./backoffice-neon'),c=require('./backoffice-core'),{AuthError}=require('./backoffice-neon-auth');
const KINDS=['loan','supplier','other_payable','receivable'];
const LIMIT=10000000000;
function management(a){if(!['admin','manager'].includes(a?.role))throw new AuthError('Acesso restrito à gestão.',403);}
function id(v){if(typeof v!=='string'||!c.UUID.test(v))c.fail('Identificador inválido.');return v;}
function cnpj(v){const s=String(v||'').replace(/[.\/\s-]/g,'');if(!/^\d{14}$/.test(s)||/^(\d)\1{13}$/.test(s))c.fail('Informe o CNPJ responsável com 14 dígitos.');return s;}
function date(v){if(typeof v!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(v)||!Number.isFinite(Date.parse(v+'T12:00:00Z')))c.fail('Data inválida.');return c.isoDate(v);}
function normalize(b){
 if(!KINDS.includes(b.kind))c.fail('Tipo inválido.');
 const description=c.note(b.description,200),counterparty=c.note(b.counterparty,120),contractRef=c.note(b.contractRef,100);
 if(description.length<2||counterparty.length<2)c.fail('Informe descrição e credor/devedor.');
 const principal=c.cents(b.principalCents,LIMIT),charges=c.cents(b.chargesCents??0,LIMIT);
 if(!principal)c.fail('Principal deve ser positivo.');
 if(b.kind==='loan'&&!contractRef)c.fail('Identifique o contrato e a parcela.');
 return {cnpj:cnpj(b.cnpj),kind:b.kind,description,counterparty,contractRef,dueOn:date(b.dueOn),principal,charges};
}
async function save(actor,b){
 management(actor);id(b.id);const v=normalize(b),hash=c.digest(v);
 await db.run('INSERT INTO dp.treasury_obligations(id,cnpj,kind,counterparty,description,contract_ref,due_on,principal_cents,charges_cents,payload_hash,created_by) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11) ON CONFLICT(id) DO NOTHING',[b.id,v.cnpj,v.kind,v.counterparty,v.description,v.contractRef,v.dueOn,v.principal,v.charges,hash,actor.id]);
 const row=(await db.run('SELECT id,payload_hash FROM dp.treasury_obligations WHERE id=$1',[b.id]))[0];
 if(!row||row.payload_hash!==hash)throw new db.StoreError('Identificador já utilizado com dados diferentes.',409);
 return {id:row.id};
}
async function settle(actor,b){
 management(actor);id(b.id);id(b.obligationId);const on=date(b.settledOn),p=c.cents(b.principalCents,LIMIT),q=c.cents(b.chargesCents??0,LIMIT);
 if(on>c.businessDate()||p+q===0)c.fail('Confira data e valor da baixa.');
 const r=(await db.run('SELECT dp.treasury_settle($1,$2,$3,$4,$5,$6) AS id',[b.id,b.obligationId,on,p,q,actor.id]))[0];
 if(!r?.id)throw new db.StoreError('Baixa incompatível com o saldo ou registro corrigido.',409);return {id:r.id};
}
async function voidRecord(actor,b){
 management(actor);id(b.id);const reason=c.note(b.reason,300);if(reason.length<3)c.fail('Informe o motivo.');
 const r=(await db.run('SELECT dp.treasury_void($1,$2,$3) AS id',[b.id,reason,actor.id]))[0];
 if(!r?.id)throw new db.StoreError('Registro inexistente ou com baixas; reconcilie antes de corrigir.',409);return {id:r.id};
}
async function snapshot(actor,b){
 management(actor);id(b.id);const company=cnpj(b.cnpj),amount=b.amountCents,reserve=c.cents(b.reserveCents??0,LIMIT);
 if(!Number.isSafeInteger(amount)||Math.abs(amount)>LIMIT)c.fail('Saldo inválido.');
 await db.run('INSERT INTO dp.treasury_cash_snapshots(id,cnpj,amount_cents,reserve_cents,created_by) VALUES($1,$2,$3,$4,$5) ON CONFLICT(id) DO NOTHING',[b.id,company,amount,reserve,actor.id]);
 const r=(await db.run('SELECT id,cnpj,amount_cents,reserve_cents FROM dp.treasury_cash_snapshots WHERE id=$1',[b.id]))[0];
 if(!r||r.cnpj!==company||Number(r.amount_cents)!==amount||Number(r.reserve_cents)!==reserve)throw new db.StoreError('Identificador de saldo já utilizado.',409);return {id:r.id};
}
function dayPlus(day,n){const d=new Date(day+'T12:00:00Z');d.setUTCDate(d.getUTCDate()+n);return d.toISOString().slice(0,10);}
function compute(rows,snap,today,stale=false){
 const alerts=[],points=[],open=rows.filter(r=>Number(r.remaining_cents)>0);
 const add=(level,code,message)=>alerts.push({level,code,message});
 let payables=0,receivables=0,loanPrincipal=0,overdue=0,unknown=0;
 for(const r of open){
  const a=Number(r.remaining_cents),incoming=r.kind==='receivable';
  if(incoming)receivables+=a;else payables+=a;
  if(r.kind==='loan')loanPrincipal+=Number(r.remaining_principal);
  if(!r.due_on){unknown++;continue;}
  if(r.due_on<today){if(!incoming)overdue+=a;add(incoming?'warning':'critical','overdue',r.description+(incoming?' — recebimento vencido':' — pagamento vencido'));}
  else if(r.due_on===today&&!incoming)add('critical','due_today',r.description+' — vence hoje');
  else if(r.due_on<=dayPlus(today,7))add('warning','due_soon',r.description+' — vence nos próximos 7 dias');
 }
 if(unknown)add('warning','no_due',unknown+' registro(s) sem vencimento: projeção incompleta.');
 if(!snap)add('warning','no_snapshot','Informe o saldo atual conciliado para projetar caixa.');
 else if(stale)add('warning','stale_snapshot','Saldo desatualizado: reconcilie o caixa após os movimentos registrados.');
 if(snap&&!stale){
  const initial=Number(snap.amount_cents),reserve=Number(snap.reserve_cents);
  let balance=initial,minimum=initial,projectedIn=0,projectedOut=0;
  const schedule=new Map();
  for(const r of open){if(!r.due_on)continue;const incoming=r.kind==='receivable';if(incoming&&r.due_on<today)continue;
   const d=r.due_on<today?today:r.due_on,flow=schedule.get(d)||{in:0,out:0};flow[incoming?'in':'out']+=Number(r.remaining_cents);schedule.set(d,flow);}
  const dates=[...schedule.keys()].sort();let i=0;
  for(const days of [0,7,30,60,90]){
   const end=dayPlus(today,days);
   while(i<dates.length&&dates[i]<=end){const f=schedule.get(dates[i++]);minimum=Math.min(minimum,balance-f.out);balance+=f.in-f.out;projectedIn+=f.in;projectedOut+=f.out;}
   points.push({days,date:end,balanceCents:balance,inCents:projectedIn,outCents:projectedOut,minimumCents:minimum});
  }
  if(minimum<0)add('critical','cash_negative','Déficit previsto em até 90 dias (saídas antes das entradas do mesmo dia).');
  else if(minimum<reserve)add('warning','reserve_low','Caixa projetado abaixo da reserva mínima.');
 }
 return {payables,receivables,loanPrincipal,overdue,points,alerts:alerts.sort((a,b)=>Number(b.level==='critical')-Number(a.level==='critical'))};
}
async function list(actor,query={}){
 management(actor);const company=cnpj(query.cnpj),today=c.businessDate();
 const rows=await db.run("WITH paid AS (SELECT obligation_id,sum(principal_cents) AS p,sum(charges_cents) AS q FROM dp.treasury_settlements GROUP BY obligation_id) SELECT o.id,o.kind,o.description,o.counterparty,o.contract_ref,o.due_on::text,o.principal_cents,o.charges_cents,o.principal_cents-coalesce(p.p,0) AS remaining_principal,o.charges_cents-coalesce(p.q,0) AS remaining_charges,o.principal_cents+o.charges_cents-coalesce(p.p,0)-coalesce(p.q,0) AS remaining_cents,'treasury' AS source FROM dp.treasury_obligations o LEFT JOIN paid p ON p.obligation_id=o.id WHERE o.cnpj=$1 AND NOT EXISTS(SELECT 1 FROM dp.treasury_voids v WHERE v.obligation_id=o.id) ORDER BY o.due_on,o.id",[company]);
 const costs=await db.run("SELECT r.id,'other_payable' AS kind,r.description,r.counterparty,r.due_on::text,r.amount_cents AS remaining_cents,r.amount_cents AS remaining_principal,0 AS remaining_charges,'cost' AS source FROM dp.operating_cost_records r WHERE r.buyer_cnpj=$1 AND r.payment_status='pending' AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_payments p WHERE p.record_id=r.id) AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id)",[company]);
 const snap=(await db.run("SELECT id,amount_cents,reserve_cents,created_at,(created_at AT TIME ZONE 'America/Sao_Paulo')::date::text AS business_date,EXISTS(SELECT 1 FROM dp.treasury_settlements s JOIN dp.treasury_obligations o ON o.id=s.obligation_id WHERE o.cnpj=$1 AND s.created_at>dp.treasury_cash_snapshots.created_at) OR EXISTS(SELECT 1 FROM dp.operating_cost_payments p JOIN dp.operating_cost_records r ON r.id=p.record_id WHERE r.buyer_cnpj=$1 AND p.created_at>dp.treasury_cash_snapshots.created_at) OR EXISTS(SELECT 1 FROM dp.operating_cost_records r WHERE r.buyer_cnpj=$1 AND r.payment_status='paid' AND r.created_at>dp.treasury_cash_snapshots.created_at) AS changed FROM dp.treasury_cash_snapshots WHERE cnpj=$1 ORDER BY created_at DESC,id DESC LIMIT 1",[company]))[0]||null;
 const stale=!!snap&&(snap.business_date!==today||snap.changed);
 const all=[...rows,...costs],result=compute(all,snap,today,stale);
 result.alerts.push({level:'warning',code:'manual_scope',message:'Projeção manual: confirme compras, recebíveis, saldos e obrigações não integrados. Não registre novamente despesas já incluídas.'});
 return {cnpj:company,today,snapshot:snap,stale,...result,rows:all.slice(0,300),totalRecords:all.length};
}
module.exports={normalize,compute,save,settle,voidRecord,snapshot,list};
