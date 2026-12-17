'use strict';
const db=require('./backoffice-neon');
const core=require('./backoffice-core');
const cash=require('./telegram-cash');
const digital=require('./digital-orders');
const {guide}=require('./telegram-guide');
const money=v=>v==null?'a definir':(Number(v)/100).toLocaleString('pt-BR',{style:'currency',currency:'BRL'});
const stages={pending_customer:'A confirmar',awaiting_acceptance:'Aguardando aceite',accepted:'Aceito',preparing:'Em preparo',completed:'Pronto',out_for_delivery:'Em entrega',delivered:'Concluído',cancelled:'Cancelado',returned_to_attendant:'Devolvido'};
const verbs={awaiting_acceptance:'Confirmar pedido',accepted:'Aceitar',preparing:'Começar preparo',completed:'Marcar pronto',out_for_delivery:'Saiu para entrega',delivered:'Concluir',cancelled:'Cancelar pedido'};
function actions(o){
 const d=o.fulfillment?.type==='delivery',paid=o.payment_status==='paid',fee=d&&o.delivery_fee_cents==null;
 const pix=digital.prepaid(o.fulfillment)&&(!paid||o.payment_method!=='pix');
 const early=['pending_customer','awaiting_acceptance'].includes(o.status);
 const allowed=(core.FLOW[o.status]||[]).filter(next=>{
  if(!verbs[next])return false;
  if(next==='cancelled')return !paid;
  if(next==='accepted')return !fee;
  if(next==='out_for_delivery'&&!d)return false;
  if(next==='delivered'&&d&&o.status!=='out_for_delivery')return false;
  return !pix||early;
 });
 return {allowed,fee:early&&d&&!paid,pay:!paid&&!fee&&['accepted','preparing','completed','out_for_delivery','delivered'].includes(o.status),pix};
}
const columns="SELECT o.request_id,o.ref_code,o.comanda_id,o.status,o.items,o.fulfillment,o.subtotal_cents,o.delivery_fee_cents,o.payment_status,o.payment_method,o.note,o.created_at,coalesce(o.contact_name,c.name) AS customer_name FROM dp.orders o JOIN dp.customers c ON c.id=o.customer_id ";
const filters={
 fila:"o.status NOT IN ('delivered','cancelled')",
 cozinha:"o.status IN ('accepted','preparing')",
 entrega:"o.fulfillment->>'type'='delivery' AND o.status IN ('completed','out_for_delivery')",
 receber:"o.payment_status='pending' AND o.status IN ('accepted','preparing','completed','out_for_delivery','delivered')",
 mesa:"o.comanda_id=$1 AND o.status<>'cancelled'"
};
const titles={fila:'Pedidos em aberto',cozinha:'Na cozinha',entrega:'Entregas',receber:'Falta receber',mesa:'Consumo da mesa'};
function caption(o){
 const type=o.fulfillment?.type;
 return '#'+o.ref_code+' · '+(type==='table'?'Mesa '+(o.fulfillment.table||''):type==='pickup'?'Retirada':'Entrega')+' · '+(o.customer_name||'Cliente');
}
function lines(o){
 return (o.items||[]).map(i=>[i.quantity+'× '+i.product+' '+(i.option==='Único'?'':i.option||''),...(i.flavors||[]),...(i.freeExtras||[]),...(i.paidExtras||[]),i.note].filter(Boolean).join(' · ')).join('\n');
}
async function desk(c,key,uid,mid,io){
 const {button,send,read,available}=io;
 const [what,id,raw]=key.split(':');
 const arg=raw==='wait'?'awaiting_acceptance':raw;
 const b=(label,code)=>button(label,'d:'+code),home=[button('Início','home')];
 const start=(op,data={},summary=[],keys)=>{
  if(!available(op))return send(c,'Esta opção não está ativa.',[home]);
  return guide({...c,edit:null},{uid,mid,op,initial:{data,summary,keys}},io);
 };
 c.edit=mid;
 if(what==='ajuda')return send(c,'1. Toque em Novo pedido para vender.\n2. Abra Em aberto para aceitar ou definir o frete.\n3. Na Cozinha, marque o que ficou pronto.\n4. Confira a entrega ou retirada e registre o pagamento só depois de receber.\n5. Para fechar uma mesa, resolva os pedidos indicados nela.\n\nQuando o bot perguntar, use Responder na própria mensagem. Cada pessoa tem seu próprio atendimento.\n\nUse /painel para recomeçar. Em Mais opções ficam clientes, preços e despesas.',[[button('Novo pedido','op:manual_order'),b('Em aberto','fila')],[button('Mais opções','mais')],home]);
 if(what==='loja'){
  const {config:r,status,integrated}=await read('store_operations',{});
  if(!r||!integrated)return send(c,'O controle de horários não está conectado à loja. Confira antes de alterar.',[[button('Consultar horários','op:store_operations')],home]);
  if(['open','closed','auto'].includes(id)){
   const data={acceptingOrders:true,manualState:id,weeklySchedule:r.weekly_schedule,holidayExceptions:r.holiday_exceptions,revision:Number(r.revision)};
   const action={open:'Abrir agora',closed:'Pausar pedidos',auto:'Voltar ao horário normal'}[id];
   return start('store_operations_save',data,[action,...(!r.accepting_orders?['A pausa de emergência será removida.']:[])],id==='auto'?[]:['overrideMinutes']);
  }
  return send(c,(status?.open?'🟢 Loja aberta':'🔴 Loja fechada')+'\n'+(!r.accepting_orders?'Pausa de emergência ativa.':status?.reason?.startsWith('manual_')?'Alteração temporária até '+new Date(r.manual_override_until).toLocaleTimeString('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',minute:'2-digit'}):'Seguindo a configuração da loja.'),[
   [b('Abrir agora','loja:open'),b('Pausar pedidos','loja:closed')],[b('Voltar ao horário normal','loja:auto')],[button('Consultar horários','op:store_operations'),button('Alterar horários','op:store_operations_save')],home]);
 }
 if(what==='dia'){
  const day=core.businessDate();
  const [v,rows]=await Promise.all([cash.snapshot(day),db.run(`WITH expenses AS (
   SELECT r.amount_cents,r.category,r.occurred_on,r.due_on,coalesce(p.paid_on,r.paid_on) AS paid,
   r.payment_status='pending' AND p.record_id IS NULL AS pending
   FROM dp.operating_cost_records r LEFT JOIN dp.operating_cost_payments p ON p.record_id=r.id
   WHERE NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids x WHERE x.record_id=r.id)
  ) SELECT coalesce(sum(amount_cents) FILTER(WHERE paid=$1::date),0) AS spent,
    coalesce(sum(amount_cents) FILTER(WHERE pending AND due_on<=$1::date),0) AS due,
    coalesce(sum(amount_cents) FILTER(WHERE occurred_on=$1::date AND category IN ('spoilage','damage','theft','waste')),0) AS losses,
    (SELECT coalesce(sum(total_cents),0) FROM dp.ingredient_purchases i WHERE purchased_on=$1::date AND NOT EXISTS(SELECT 1 FROM dp.ingredient_purchase_voids x WHERE x.purchase_id=i.id)) AS purchases
    FROM expenses`,[day])]);
  const r=rows[0];
  return send(c,['Resumo de '+date(day),v.received_orders+' pedidos · '+v.delivered+' concluídos · '+v.cancelled+' cancelados',
   'Em aberto hoje: '+v.open_orders,'Recebido hoje: '+money(v.paid_total),'Falta receber dos pedidos de hoje: '+money(v.unpaid_cents),
   Number(v.unknown_fee)>0?'Há '+v.unknown_fee+' fretes sem valor no total.':'',
   'Despesas pagas: '+money(r.spent),'Despesas vencidas ou para hoje: '+money(r.due),
   'Compras lançadas: '+money(r.purchases),'Perdas: '+money(r.losses),
   'Compras e despesas podem se sobrepor. Este resumo não calcula lucro.'].filter(Boolean).join('\n'),[
    [b('Ver caixa','caixa'),b('Despesas em aberto','despesas')],[b('Ver fila','fila'),b('Atualizar','dia')],home]);
 }
 if(what==='caixa'){
  const day=id==='ontem'?cash.yesterday():core.businessDate(),v=await cash.snapshot(day);
  return send(c,cash.render(v)+'\n\n'+v.open_orders+' em aberto · '+v.unpaid+' sem pagamento\nA receber nesses pedidos: '+money(v.unpaid_cents)+'\nFretes a definir: '+v.unknown_fee,[
   [b('Hoje','caixa'),b('Ontem','caixa:ontem')],[b('Ver pendências','receber'),button('Tesouraria','caixa')],home]);
 }
 if(what==='despesas'){
  const rows=await db.run("SELECT r.id,r.description,r.amount_cents,r.due_on FROM dp.operating_cost_records r WHERE r.payment_status='pending' AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_payments p WHERE p.record_id=r.id) AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids v WHERE v.record_id=r.id) ORDER BY r.due_on NULLS LAST,r.id LIMIT 9 OFFSET $1",[page(id)*8]);
  return send(c,rows.length?'Qual despesa você pagou?':'Nenhuma despesa pendente nesta página.',[...rows.slice(0,8).map(r=>[b(money(r.amount_cents)+' · '+String(r.description).slice(0,34)+' · '+date(r.due_on),'baixa:'+r.id)]),...nav(page(id),rows.length,'despesas:'),[button('Nova despesa','op:operating_cost_save')],home]);
 }
 if(what==='baixa'&&core.UUID.test(id)){
  const r=(await db.run("SELECT description,amount_cents FROM dp.operating_cost_records WHERE id=$1 AND payment_status='pending' AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_payments WHERE record_id=$1) AND NOT EXISTS(SELECT 1 FROM dp.operating_cost_voids WHERE record_id=$1)",[id]))[0];
  return r?start('operating_cost_pay',{id},[r.description+' · '+money(r.amount_cents)],['paidOn']):send(c,'Esta despesa já saiu da lista.',[[b('Ver pendentes','despesas')],home]);
 }
 if(what==='mesas'||what==='fechar'||what==='consumo'){
  if(!available('comandas'))return send(c,'Comandas desativadas.',[home]);
  const {tabs}=await read('comandas',{});
  if(what==='mesas'){
   const p=page(id),slice=tabs.slice(p*8,p*8+9);
   return send(c,tabs.length?'Toque na mesa para ver os pedidos e fechar a conta.':'Nenhuma comanda aberta.',[[button('Abrir comanda','op:comanda_open')],...slice.slice(0,8).map(t=>[b('Mesa '+t.table_number+' · '+String(t.customer_name).slice(0,22)+' · '+money(t.pending_cents)+' a receber','mesa:'+t.id+':0')]),...nav(p,slice.length,'mesas:'),[button('Buscar por CPF','op:comanda_find')],home]);
  }
  const t=tabs.find(x=>x.id===id);
  if(!t)return send(c,'A comanda não está aberta.',[[b('Ver mesas','mesas')],home]);
  const desc='Mesa '+t.table_number+' · '+t.customer_name;
  if(what==='consumo')return start('manual_order',{comandaId:id,mode:'table'},[desc],['category','product','variant','quantity','lineNote','basket']);
  if(!Number(t.unfinished))return start('comanda_close',{id},[desc,'Total '+money(t.total_cents)],[]);
  return desk(c,'mesa:'+id+':0',uid,mid,io);
 }
 if(Object.hasOwn(filters,what)){
  const table=what==='mesa';if(table&&!core.UUID.test(id))return;
  const p=page(table?arg:id),prefix=what+':'+(table?id+':':'');
  const items=await db.run(columns+'WHERE '+filters[what]+' ORDER BY '+(table?"(o.status='delivered' AND o.payment_status='paid'),":'')+'o.created_at,o.request_id LIMIT 9 OFFSET '+(table?'$2':'$1'),table?[id,p*8]:[p*8]);
  const rows=items.slice(0,8).map(o=>[b('#'+o.ref_code+' · '+stages[o.status]+' · '+(o.payment_status==='paid'?'Pago':money(core.orderTotal(o)))+' · '+String(o.customer_name).slice(0,15),'ver:'+o.request_id)]);
  let title=titles[what]+(rows.length?'\nToque no pedido para continuar.':p?'\nFim da lista. Volte à página anterior.':'\n'+({fila:'Nenhum pedido em aberto.',cozinha:'Não há pedidos para preparar. Aceite novos pedidos em Em aberto.',entrega:'As entregas aparecem aqui quando a cozinha marca o pedido como pronto.',receber:'Nenhum pagamento pendente.'}[what]||'Sem pedidos.'));
  rows.push(...nav(p,items.length,prefix));
  if(table){
   const t=(await read('comandas',{})).tabs.find(t=>t.id===id);
   if(!t)return send(c,'Comanda fechada.',[[b('Ver mesas','mesas')],home]);
   title='Mesa '+t.table_number+' · '+t.customer_name+'\nTotal '+money(t.total_cents)+' · Falta receber '+money(t.pending_cents)+(Number(t.unfinished)?'\nPara fechar, conclua e registre o recebimento dos pedidos pendentes. Toque em um deles.':'\nTudo certo para fechar.');
   rows.push([b('Adicionar consumo','consumo:'+id)]);
   if(!Number(t.unfinished))rows.push([b('Fechar comanda','fechar:'+id)]);
   rows.push([b('Outras mesas','mesas')]);
  }else rows.push([b('Atualizar',prefix+p),button('Novo pedido','op:manual_order')]);
  if(!table&&what!=='fila'&&!items.length)rows.push([b('Ver em aberto','fila')]);
  return send(c,title,[...rows,home]);
 }
 if(!core.UUID.test(id))return;
 const o=(await db.run(columns+'WHERE o.request_id=$1',[id]))[0];
 if(!o)return send(c,'Pedido não encontrado.',[home]);
 const a=actions(o),f=o.fulfillment||{},total=money(core.orderTotal(o)),desc=[caption(o),stages[o.status]+' · Total '+total];
 if(what==='etapa'&&a.allowed.includes(arg))return start('order_status',{id,next:arg,expectedStatus:o.status,expectedFee:o.delivery_fee_cents},[...desc,verbs[arg]],[]);
 if(what==='pagar'&&a.pay)return start('order_paid',{id,expectedStatus:o.status,expectedFee:o.delivery_fee_cents,received:true,...(a.pix?{method:'pix'}:{})},[...desc,a.pix?'Recebi o Pix integral.':'Confirmar apenas se o valor já entrou.'],a.pix?[]:['method']);
 if(what==='frete'&&a.fee)return start('order_fee',{id,expectedStatus:o.status,expectedFee:o.delivery_fee_cents},desc,['feeCents']);
 const rows=[];
 if(a.fee)rows.push([b(o.delivery_fee_cents==null?'Definir frete':'Alterar frete','frete:'+id)]);
 if(a.pay)rows.push([b(a.pix?'Conferir Pix':'Registrar recebimento','pagar:'+id)]);
 for(const step of a.allowed)rows.push([b(verbs[step],'etapa:'+id+':'+(step==='awaiting_acceptance'?'wait':step))]);
 if(o.comanda_id)rows.push([b('Voltar à mesa','mesa:'+o.comanda_id+':0')]);
 rows.push([b('Atualizar','ver:'+id),b('Ver fila','fila')],home);
 return send(c,[...desc,o.payment_status==='paid'?'Pago':'Pagamento pendente',lines(o),o.note,f.type==='delivery'&&[f.street,f.number,f.neighborhood,f.city,f.complement,f.reference].filter(Boolean).join(', '),f.type==='delivery'&&'Frete '+money(o.delivery_fee_cents),a.pix&&'Só prepare depois de conferir o Pix.'].filter(Boolean).join('\n').slice(0,3950),rows);
 function page(n){return /^\d{1,6}$/.test(n)?Number(n):0;}
 function date(v){return v?String(v).slice(0,10).split('-').reverse().join('/'):'Sem data';}
 function nav(p,n,prefix){const r=[];if(p)r.push(b('Anterior',prefix+(p-1)));if(n>8)r.push(b('Próxima',prefix+(p+1)));return r.length?[r]:[];}
}
module.exports={desk,actions,caption,lines};

