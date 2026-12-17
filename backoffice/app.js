'use strict';
(()=> {
 const $=s=>document.querySelector(s), el=(tag,text,cls)=>{
  const n=document.createElement(tag);
  if(text!==null&&text!==undefined)n.textContent=String(text);
  if(cls)n.className=cls;
  return n;
 };
 const demo=new URLSearchParams(location.search).get('demo')==='1';
 const S={actor:null,data:null,tab:'orders',selected:null,areas:null,demo,catalogLoadedAt:0,catalogPending:null};
 const label={pending_customer:'Aguardando cliente',awaiting_acceptance:'Aguardando aceite',
  accepted:'Aceito',preparing:'Em preparo',returned_to_attendant:'Devolvido ao atendimento',completed:'Preparado',out_for_delivery:'Saiu para entrega',delivered:'Entregue',cancelled:'Cancelado'};
 const payment={cash:'Dinheiro',pix:'Pix',credit:'Crédito',debit:'Débito',other:'Outro'};
 const money=n=>new Intl.NumberFormat('pt-BR',{style:'currency',currency:'BRL'}).format((Number(n)||0)/100);
 const time=value=>value?new Date(value).toLocaleString('pt-BR',{day:'2-digit',month:'2-digit',hour:'2-digit',minute:'2-digit',timeZone:'America/Sao_Paulo'}):'—';
 const localDate=()=>new Intl.DateTimeFormat('en-CA',{timeZone:'America/Sao_Paulo',year:'numeric',month:'2-digit',day:'2-digit'}).format(new Date());
 const number=v=>{const m=/^\s*(\d{1,7})(?:[.,](\d{1,2}))?\s*$/.exec(String(v));if(!m)return null;return Number(m[1])*100+Number((m[2]||'').padEnd(2,'0'));};
 const total=o=>o.fulfillment?.type==='delivery'&&o.delivery_fee_cents===null?null:o.subtotal_cents+(o.delivery_fee_cents||0);
 function show(message,error=false){
  const n=$('#notice');n.textContent=message;n.style.background=error?'#fdebec':'#e9f8ed';n.style.color=error?'#8f2d35':'#235639';n.hidden=false;
  clearTimeout(show.handle);show.handle=setTimeout(()=>n.hidden=true,6500);
 }
 function openDialog(id){const n=document.getElementById(id);if(n?.showModal)n.showModal();else n.open=true;}
 function closeDialog(id){const n=document.getElementById(id);if(n?.close)n.close();else n.open=false;}
 function td(row,content,cls){const d=el('td',content,cls);row.append(d);return d;}
 function button(text,fn,cls='soft'){const b=el('button',text,cls);b.type='button';b.addEventListener('click',fn);return b;}
 function clear(n){n.replaceChildren();}
 function stat(target,small,big){const tile=el('div',null,target==='#orderStats'?'stat':'cash-tile');tile.append(el('small',small),el('strong',big));if(target==='#orderStats')tile.append(el('i'));$(target).append(tile);}
 function fakeId(n){return '00000000-0000-4000-8000-'+String(n).padStart(12,'0');}
 function fakeOrder(n,status,product,sub,method='pickup',paid='pending'){
  const id=fakeId(n),stamp=new Date(Date.now()-n*1800000).toISOString();
  return {restaurant_id:'opanquecao',request_id:id,ref_code:String(n).padStart(8,'0'),
   customer_id:fakeId(100+n),origin:n===3?'manual':'site',status,
   telegram_state:'sent',items:[{quantity:1,category:'panquecas-salgadas',
    product,option:'M',cents:sub,flavors:[],freeExtras:[],paidExtras:[],note:''}],
   fulfillment:{type:method,...(method==='delivery'?{city:'Nova Hartz',neighborhood:'Centro',street:'Rua Exemplo',number:'10'}:{})},
   note:'Pedido fictício de demonstração',subtotal_cents:sub,delivery_fee_cents:method==='delivery'?700:null,
   payment_method:paid==='paid'?'pix':null,payment_status:paid,settled_business_date:paid==='paid'&&status==='delivered'?localDate():null,
   created_at:stamp,updated_at:stamp};
 }
 function sample(catalog){
  const names=['Cliente Exemplo 1','Cliente Exemplo 2','Cliente Exemplo 3','Cliente Exemplo 4'];
  const customers=names.map((name,i)=>({id:fakeId(101+i),name,phone:'5100000000'+i,notes:'Cadastro fictício',created_at:new Date().toISOString()}));
  const orders=[fakeOrder(1,'pending_customer','Panquetudo (Especial)',3200,'delivery'),
   fakeOrder(2,'awaiting_acceptance','Frango e Catupiry',2800,'pickup'),
   fakeOrder(3,'accepted','Bacon',2800,'table'),
   fakeOrder(4,'delivered','Mussarela',2300,'pickup','paid')];
  return {today:localDate(),orders,customers,closings:[],catalog:{catalog,revision:1},
   cash:{orders:1,total_cents:2300,cash_cents:0,pix_cents:2300,credit_cents:0,debit_cents:0,other_cents:0}};
 }
 async function request(url,body){
  const opts=body?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body)}:{method:'GET'};
  const response=await fetch(url,{...opts,cache:'no-store',credentials:'same-origin'});
  let data;try{data=await response.json();}catch{throw Error('O servidor não respondeu com dados válidos.');}
  if(!response.ok){const e=Error(data.error||'Não foi possível concluir a operação.');e.status=response.status;throw e;}
  return data;
 }
 // Somente arquivos públicos: não envia cookies e respeita o cache HTTP estático.
 async function staticData(url){
  const response=await fetch(url,{credentials:'omit',cache:'default'});
  if(!response.ok)throw Error('Dados públicos indisponíveis.');
  return response.json();
 }
 function client(id){
  const known=S.data?.customers.find(x=>x.id===id);
  if(known)return known;
  // Pedidos trazem nome/telefone em JOIN paginado, sem ter de ler
  // todos os milhares de clientes da base.
  const order=S.data?.orders.find(x=>x.customer_id===id);
  return order?{id,name:order.customer_name,phone:order.customer_phone}:null;
 }
 async function demoAction(action,body){
  const d=S.data;
  if(action==='order_status'){const o=d.orders.find(x=>x.request_id===body.id);o.status=body.next;
   if(body.next==='delivered'&&o.payment_status==='paid')o.settled_business_date=localDate();return {order:o};}
  if(action==='order_fee'){const o=d.orders.find(x=>x.request_id===body.id);o.delivery_fee_cents=body.feeCents;return {order:o};}
  if(action==='order_paid'){const o=d.orders.find(x=>x.request_id===body.id);o.payment_status='paid';o.payment_method=body.method;
   if(o.status==='delivered')o.settled_business_date=localDate();return {order:o};}
  if(action==='customer_save'){
   const o=body.id?d.customers.find(x=>x.id===body.id):{id:fakeId(200+d.customers.length)};
   Object.assign(o,{name:body.name,phone:body.phone,notes:body.notes});
   if(!body.id)d.customers.unshift(o);return {customer:o};
  }
  if(action==='catalog_price'){
   const cat=d.catalog.catalog.categorias.find(x=>x.id===body.category);
   const item=cat.itens.find(x=>x.nome===body.product);
   const price=money(body.priceCents);
   if(body.variant==='preco')item.preco=price;
   else if(body.variant.startsWith('size:'))item.tamanhos[body.variant.slice(5)]=price;
   else {const v=item.tamanhos_acai.find(x=>x.tamanho===body.variant.slice(5));v.preco=price;}
   d.catalog.revision++;return {catalog:d.catalog};
  }
  if(action==='cash_close'){
   const summary=tally();
   const closing={business_date:body.date,summary,counted_cash_cents:body.countedCashCents,
    discrepancy_cents:body.countedCashCents-summary.cash_cents,notes:body.notes,closed_at:new Date().toISOString()};
   d.closings.unshift(closing);return {closing};
  }
  if(action==='manual_order'){
   const customer=d.customers.find(x=>x.phone===body.phone)||
    {id:fakeId(400+d.customers.length),phone:body.phone,name:body.name,notes:''};
   if(!d.customers.some(x=>x.id===customer.id))d.customers.unshift(customer);
   const item=body.lines[0],id=fakeId(20+d.orders.length);
   const order={...fakeOrder(20+d.orders.length,'awaiting_acceptance',item.product,item.cents*item.quantity,body.fulfillment.type),
    request_id:id,ref_code:String(20+d.orders.length).padStart(8,'0'),customer_id:customer.id,
    fulfillment:body.fulfillment,items:body.lines,note:body.note,origin:'manual',payment_status:'pending'};
   d.orders.unshift(order);return {order};
  }
  throw Error('Ação não disponível na demonstração.');
 }
 async function run(action,body){
  if(S.demo)return demoAction(action,body);
  return request('/api/backoffice',{action,...body});
 }
 function tally(){
  const date=S.data.today,result={orders:0,total_cents:0,cash_cents:0,pix_cents:0,credit_cents:0,debit_cents:0,other_cents:0};
  for(const o of S.data.orders)if(o.status==='delivered'&&o.payment_status==='paid'&&o.settled_business_date===date){
   const v=total(o);if(v===null||!payment[o.payment_method])continue;
   result.orders++;result.total_cents+=v;result[o.payment_method+'_cents']+=v;
  }
  return result;
 }
 let reloadBusy=false;
 async function reload(){
  if(reloadBusy)return;
  reloadBusy=true;
  const actor=S.actor;
  try{
   if(!S.demo){
    const next=await request('/api/backoffice?action=dashboard');
    if(S.actor!==actor)return;
    if(S.data?.catalog)next.catalog=S.data.catalog;
    S.data=next;S.moreOrders=next.orders.length>=80;
   }else S.data.cash=tally();
   render();
  }catch(e){show(e.message,true);if(!S.demo&&/login|sessão|Conta sem/i.test(e.message))loggedOut();}
  finally{reloadBusy=false;}
 }
 async function ensureCatalog(force=false){
  if(!S.data||!S.actor)return;
  if(S.data.catalog?.catalog&&(S.demo||(!force&&Date.now()-S.catalogLoadedAt<30000)))return;
  if(S.catalogPending)return S.catalogPending;
  const actor=S.actor;
  const pending=(async()=>{
   try{
    const result=S.demo?{catalog:{catalog:await staticData('/cardapio.json'),revision:1}}:
      await request('/api/backoffice?action=catalog');
    if(S.actor!==actor||!S.data)return;
    S.data.catalog=result.catalog;S.catalogLoadedAt=Date.now();
    if(S.tab==='catalog')renderCatalog();
   }catch(e){
    if(S.actor===actor){if(S.tab==='catalog'&&!S.data?.catalog?.catalog)$('#catalogNotice').textContent='Catálogo indisponível. Toque em Atualizar para tentar novamente.';show(e.message,true);}
   }
  })();
  S.catalogPending=pending;
  try{await pending;}finally{if(S.catalogPending===pending)S.catalogPending=null;}
 }
 const liteTabs=new Set(['orders','customers','catalog','store-hours','purchases','costs','treasury']);
 const liteTabAllowed=tab=>liteTabs.has(tab)||(tab==='comandas'&&S.data?.presentialClub===true);
 function showTab(tab){
  if(S.data?.lite&&!liteTabAllowed(tab))return;
  if(S.data?.operational)return;
  if(['kitchen','courier','integrations'].includes(tab)&&S.actor?.role!=='admin')return;
  if(['reports','bi','ranking','fiscal','partners','store-hours','purchases','costs','treasury'].includes(tab)&&!['admin','manager'].includes(S.actor?.role))return;
  if(tab!=='bi')exitBiTV();
  $('#tab-operational').hidden=true;
  S.tab=tab;for(const name of ['orders','customers','cash','catalog','after-sales','reports','integrations','bi','comandas','ranking','fiscal','partners','store-hours','purchases','costs','treasury'])$('#tab-'+name).hidden=name!==tab;
  document.querySelectorAll('[data-tab]').forEach(n=>n.classList.toggle('active',n.dataset.tab===tab));
  const meta={orders:['Pedidos','Acompanhe cada pedido, do primeiro contato à entrega.'],
   treasury:['Tesouraria e alertas','Dívidas, recebíveis, saldos conciliados e previsão de caixa.'],
   costs:['Custos e perdas','Despesas operacionais, vencimentos, pagamentos e perdas separadas.'],
   purchases:['Compras e insumos','Registre custos de aquisição e referências por peso, volume ou unidade.'],
   'store-hours':['Horários da loja','Controle do expediente e pausa de pedidos online.'],
   partners:['Parceiros e publicidade','Contratos, vigências e programação da TV.'],
   ranking:['Ranking anual','Classificação por categoria, sem divulgar valores.'],fiscal:['Fiscal e estornos','Solicitações e conciliação, sem execução externa.'],
   comandas:['Comandas por CPF','Controle do consumo no local.'],
   bi:['BI ao vivo','Visão executiva com atualização automática e modo TV.'],
   reports:['Relatórios gerenciais','Resultados comerciais e indicadores operacionais.'],integrations:['Integrações XTL','Ambiente técnico restrito.'],
   kitchen:['Fila da cozinha','Visão de superadmin'],courier:['Entregas','Visão de superadmin'],
   'after-sales':['Pós-venda','Acompanhe a satisfação 30 minutos após a entrega.'],
   customers:['Clientes','Cadastros e relacionamento com o cliente.'],
   cash:['Caixa diário','Conferência e fechamento dos pagamentos recebidos.'],
   catalog:['Preços do cardápio','Ajuste de valores, com histórico e autorização.']};
  $('#pageTitle').textContent=meta[tab][0];$('#pageSubtitle').textContent=meta[tab][1];
  if(S.data){
   renderTab();if(tab==='catalog')ensureCatalog();

  }
 }
 function render(){if(!S.data)return;if(S.data.operational){renderOperational();return;}$('#todayText').textContent='📅 '+S.data.today.split('-').reverse().join('/');
  $('#staffLabel').textContent=S.actor.email||'Atendente';
  $('#staffRole').textContent=S.actor.role==='admin'?'Superadministrador XTL':S.actor.role==='manager'?'Administração do estabelecimento':'Atendimento';
  document.querySelectorAll('[data-superadmin]').forEach(n=>n.hidden=S.actor.role!=='admin');
  document.querySelectorAll('[data-management]').forEach(n=>n.hidden=!['admin','manager'].includes(S.actor.role));
  if(S.data.lite){document.querySelectorAll('[data-tab]').forEach(n=>n.hidden=!liteTabAllowed(n.dataset.tab));$('#staffRole').textContent='Administração';$('#newOrder').hidden=true;$('#liteAccounts').hidden=false;}
  $('#pendingCount').textContent=S.data.orders.filter(x=>['pending_customer','awaiting_acceptance'].includes(x.status)).length||'';
  renderTab();if(!S.data.lite&&S.tab!=='after-sales')void refreshAfterSales();
 }
 function renderOperational(data=S.data,view=S.actor.role){
  const isAdmin=S.actor.role==='admin';
  const kitchen=view==='kitchen';
  $('#staffLabel').textContent=S.actor.email||'Equipe';
  $('#staffRole').textContent=isAdmin?'Superadministrador XTL':kitchen?'Cozinha':'Motoboy';
  $('#pageTitle').textContent=kitchen?'Fila da cozinha':'Entregas';
  $('#pageSubtitle').textContent=kitchen?'Pedidos aceitos e em preparo.':'Pedidos preparados e suas entregas em andamento.';
  $('#navigation').hidden=!isAdmin;
  for(const name of ['orders','customers','cash','catalog','after-sales','reports','integrations','bi','comandas','ranking','fiscal','partners','store-hours','purchases','costs','treasury'])$('#tab-'+name).hidden=true;
  const section=$('#tab-operational');section.hidden=false;
  const list=$('#operationalQueue');clear(list);
  const orders=data.orders||[];
  if(!orders.length){list.append(el('p','Nenhum pedido disponível.','empty'));return;}
  for(const o of orders){
   const card=el('article',null,'form-card');
   card.append(el('h2','#'+o.ref_code+' · '+(label[o.status]||o.status)),el('p',time(o.created_at),'hint'));
   const move=async(next,reason)=>{
    try{await run(isAdmin?'operational_status':'order_status',{id:o.request_id,next,reason,...(isAdmin?{view}:{})});await reload();show('Pedido atualizado.');}
    catch(e){show(e.message,true);}
   };
   if(kitchen){
    card.append(el('p',({delivery:'Entrega',pickup:'Retirada',table:'Comer no local'}[o.mode]||'')+(o.table_name?' · '+o.table_name:'')));
    for(const i of o.items||[]){
     card.append(el('h3',i.quantity+'x '+i.product+(i.option&&i.option!=='Único'?' · '+i.option:'')));
     const details=[i.flavors?.join(' / '),i.freeExtras?.join(', '),i.paidExtras?.join(', '),i.note].filter(Boolean).join(' · ');
     if(details)card.append(el('p',details));
    }
    if(o.note)card.append(el('p','Observação: '+o.note));
    if(o.status==='accepted')card.append(button('Iniciar preparo',()=>move('preparing'),'soft'));
    card.append(button('Pedido preparado',()=>move('completed'),'primary'));
    card.append(button('Devolver ao atendimento',()=>{
      const reason=prompt('Informe o motivo da devolução ao atendente:');
      if(reason?.trim())move('returned_to_attendant',reason.trim());
    },'soft danger'));
   }else{
    const f=o.fulfillment||{};
    const address=[f.street,f.number,f.neighborhood,f.city,'RS',f.postalCode].filter(Boolean).join(', ');
    card.append(el('h3',o.customer_name||'Cliente'),el('p',address),el('p',[f.complement,f.reference].filter(Boolean).join(' · ')));
    if(/^\d{10,11}$/.test(o.customer_phone||'')){
     const phone=el('a','Ligar: '+o.customer_phone);phone.href='tel:+55'+o.customer_phone;card.append(phone);
     card.append(button('WhatsApp',()=>window.open('https://wa.me/55'+o.customer_phone,'_blank','noopener,noreferrer')));
    }
    const lat=f.location?.latitude,lon=f.location?.longitude;
    const dest=Number.isFinite(lat)&&Math.abs(lat)<=90&&Number.isFinite(lon)&&Math.abs(lon)<=180?lat+','+lon:address;
    const map=el('a','Abrir rota no Google Maps');map.href='https://www.google.com/maps/dir/?api=1&destination='+encodeURIComponent(dest);map.target='_blank';map.rel='noopener noreferrer';card.append(map);
    if(o.status==='completed')card.append(button('Sair para entrega',()=>move('out_for_delivery'),'primary'));
    if(o.status==='out_for_delivery')card.append(button('Confirmar entrega',()=>{if(confirm('Confirma que entregou este pedido?'))move('delivered');},'primary'));
   }
   list.append(card);
  }
 }
 let afterSalesBusy=false, previousDue=0;
 async function refreshAfterSales(){
  if(afterSalesBusy||S.demo||!S.actor||S.data?.operational||document.hidden)return;
  const actor=S.actor;
  afterSalesBusy=true;
  try{
   const data=await request('/api/backoffice?action=after_sales');
   if(S.actor!==actor)return;
   const tasks=data.tasks||[];
   const due=tasks.filter(t=>t.state==='pending'&&t.due).length;
   $('#afterSalesCount').textContent=due||'';
   if(due>previousDue&&S.tab!=='after-sales')show('Pós-venda disponível: '+due+' pedido(s). Abra a fila.');
   previousDue=due;
   if(S.tab!=='after-sales')return;
   const list=$('#afterSalesQueue');clear(list);
   if(!tasks.length){list.append(el('p','Nenhuma tarefa de pós-venda.','empty'));return;}
   for(const t of tasks){
    const card=el('article',null,'form-card');
    const state={pending:t.due?'Contato disponível':'Aguardando 30 minutos',claimed:'Em atendimento',contacted:'Aguardando resposta',issue:'Problema relatado'};
    card.append(el('h3','#'+t.ref_code+' · '+state[t.state]),el('p',t.customer_name||'Cliente'),el('p','Contato previsto: '+new Date(t.due_at).toLocaleString('pt-BR')));
    if(t.review_due)card.append(el('p',t.review_requested_at?'Convite de avaliação registrado':'⭐ 3ª entrega — convidar para avaliação no Google','hint'));
    if(t.note)card.append(el('p',t.note));
    const move=async(next,note='')=>{
     try{await run('after_sale_status',{id:t.request_id,next,note});await refreshAfterSales();show('Pós-venda atualizado.');}catch(e){show(e.message,true);}
    };
    if(t.state==='pending'&&t.due)card.append(button('Assumir pós-venda',()=>move('claimed'),'primary'));
    if(t.state==='claimed'&&t.mine){
     if(/^\d{10,11}$/.test(t.customer_phone||'')){
      const link=el('a','💬 Perguntar pelo WhatsApp');
      let message='Olá! Aqui é o Disk Panquecão. Seu pedido chegou certinho? Deu tudo certo com o atendimento e a comida? 😊';
      if(t.review_due)message+='\n\nObrigado por pedir com a gente novamente! Se quiser, conte sua experiência sincera em uma avaliação do Disk Panquecão no Google.'+(data.reviewUrl?' '+data.reviewUrl:'');
      link.href='https://wa.me/55'+t.customer_phone+'?text='+encodeURIComponent(message);
      link.target='_blank';link.rel='noopener noreferrer';card.append(link);
     }
     card.append(button(t.review_due?'Confirmar pós-venda e convite enviados':'Confirmar mensagem enviada',()=>move('contacted'),'primary'),button('Liberar tarefa',()=>move('pending')));
    }
    if(t.state==='contacted'&&t.mine){
     card.append(button('Tudo certo',()=>move('satisfied'),'primary'),button('Sem resposta',()=>move('no_response')));
     card.append(button('Relatou problema',()=>{const note=prompt('Qual problema o cliente relatou?');if(note?.trim())move('issue',note.trim());},'soft danger'));
    }
    if(t.state==='issue'&&t.mine)card.append(button('Resolver e concluir',()=>{const note=prompt('Registre como o problema foi resolvido:');if(note?.trim())move('satisfied',note.trim());},'primary'));
    list.append(card);
   }
  }catch(e){if(S.tab==='after-sales')show(e.message,true);}
  finally{afterSalesBusy=false;}
 }
 async function adminOperational(view){
  if(S.actor?.role!=='admin'||S.demo)return;
  const actor=S.actor;
  try{const data=await request('/api/backoffice?action=operational_queue&view='+view);if(S.actor===actor&&S.tab===view)renderOperational(data,view);}catch(e){show(e.message,true);}
 }
 let reportBusy=false, reportData=null;
 function reportRows(title,headers,rows){
  const section=el('section',null,'form-card');section.append(el('h3',title));
  if(!rows.length){section.append(el('p','Sem registros no período.','hint'));return section;}
  const wrap=el('div',null,'table-wrap'),table=el('table'),head=el('thead'),tr=el('tr'),body=el('tbody');
  headers.forEach(h=>tr.append(el('th',h)));head.append(tr);
  rows.forEach(row=>{const line=el('tr');row.forEach(v=>line.append(el('td',v==null?'—':String(v))));body.append(line);});
  table.append(head,body);wrap.append(table);section.append(wrap);return section;
 }
 const reportMoney=v=>money(Number(v||0)),reportMin=v=>v==null?'Sem dados':Number(v).toLocaleString('pt-BR')+' min';
 const reportRole={admin:'Superadministrador',manager:'Administração',attendant:'Atendimento',kitchen:'Cozinha',courier:'Motoboy',system:'Sistema'};
 const reportMode={delivery:'Entrega',pickup:'Retirada',table:'Mesa'};
 function reportSections(d){
  return [
   ['Vendas por dia',['Data','Pedidos pagos','Receita'],d.days.map(x=>[x.day,x.orders,reportMoney(x.revenue_cents)])],
   ['Meios de pagamento',['Meio','Pedidos','Receita'],d.methods.map(x=>[payment[x.payment_method]||x.payment_method,x.orders,reportMoney(x.revenue_cents)])],
   ['Modalidades',['Modalidade','Pedidos','Receita'],d.types.map(x=>[reportMode[x.mode]||x.mode,x.orders,reportMoney(x.revenue_cents)])],
   ['Situação dos pedidos recebidos',['Status atual','Pedidos','Valor nominal'],d.states.map(x=>[label[x.status]||x.status,x.orders,reportMoney(x.order_value_cents)])],
   ['Produtos mais vendidos (até 100)',['Produto','Tamanho','Quantidade','Receita de produtos'],d.products.map(x=>[x.product,x.variant,x.quantity,reportMoney(x.revenue_cents)])],
   ['Pós-venda por vencimento',['Situação','Tarefas','Contatados','Convites Google','Atrasados'],d.followup.map(x=>[({pending:'Pendente',claimed:'Assumido',contacted:'Contatado',issue:'Problema',satisfied:'Concluído',no_response:'Sem resposta'})[x.state]||x.state,x.tasks,x.contacted,x.review_invites,x.overdue])],
   ['Fechamento de caixa',['Data','Dinheiro contado','Diferença','Receita registrada'],d.closings.map(x=>[x.day,reportMoney(x.counted_cash_cents),reportMoney(x.discrepancy_cents),reportMoney(x.summary?.total_cents)])],
   ['Comandas abertas no período',['Situação atual','Comandas','Mesas distintas'],(d.tabs||[]).map(x=>[x.state==='open'?'Aberta':'Fechada',x.tabs,x.tables])],
   ['Alterações de preço (até 100)',['Produto','Opção','Anterior','Novo','Data'],d.prices.map(x=>[x.product,x.variant,x.old_price,x.new_price,new Date(x.changed_at).toLocaleString('pt-BR')])],
   ...(d.technical?[
    ['Perfis da equipe',['Perfil','Ativo','Contas'],d.technical.staff.map(x=>[reportRole[x.role]||x.role,x.active?'Sim':'Não',x.total])],
    ['Atividade por operador',['Perfil','Operador','Alterações'],d.technical.activity.map(x=>[reportRole[x.role]||x.role,x.operator,x.changes])],
    ['Transições auditadas',['Anterior','Novo','Quantidade'],d.technical.events.map(x=>[label[x.previous_status]||x.previous_status,label[x.next_status]||x.next_status,x.transitions])]
   ]:[])
  ];
 }
 function renderReports(d){
  const target=$('#reportContent');clear(target);
  const sales=d.sales||{},ops=d.operations||{},clients=d.clients||{};
  const metrics=[['Receita recebida',reportMoney(sales.revenue_cents)],['Pedidos pagos e concluídos',sales.orders||0],
   ['Ticket médio',sales.orders?reportMoney(Math.round(Number(sales.revenue_cents)/sales.orders)):'—'],
   ['Receita de produtos',reportMoney(sales.products_cents)],['Taxas de entrega',reportMoney(sales.fees_cents)],
   ['Clientes compradores',sales.customers||0],['Clientes anteriores',clients.returning||0],['Recompraram no período',clients.repeat_in_period||0],
   ['Tempo médio até aceite',reportMin(ops.avg_accept_minutes)],['Tempo médio em entrega',reportMin(ops.avg_delivery_minutes)],
   ['Pedidos entregues sem pagamento',ops.delivered_unpaid||0],['Valor nominal pendente',reportMoney(ops.unpaid_cents)],
   ['PanqueCoins emitidas',d.coins?.enabled?reportMoney(d.coins.issued_cents):'Programa desativado']];
  const grid=el('div',null,'cash-grid');for(const [name,value] of metrics){const item=el('div',null,'cash-tile');item.append(el('small',name),el('strong',String(value)));grid.append(item);}target.append(grid);
  if(d.technical){target.append(el('p','Catálogo: '+d.technical.source+' · revisão '+(d.technical.catalog?.revision??'—')+' · Telegram pendente: '+(ops.telegram_pending||0)+' · envio incerto: '+(ops.telegram_uncertain||0),'hint'));}
  reportSections(d).forEach(([title,headers,rows])=>target.append(reportRows(title,headers,rows)));
  $('#reportExport').disabled=false;
 }
 async function refreshReports(){
  if(reportBusy||S.demo||!['manager','admin'].includes(S.actor?.role))return;
  const actor=S.actor,start=$('#reportStart'),end=$('#reportEnd');
  if(!start.value)start.value=S.data.today.slice(0,7)+'-01';if(!end.value)end.value=S.data.today;
  reportBusy=true;$('#reportExport').disabled=true;reportData=null;clear($('#reportContent'));$('#reportStatus').textContent='Carregando dados do Neon…';
  try{
   const result=await request('/api/backoffice?action=management_reports&start='+encodeURIComponent(start.value)+'&end='+encodeURIComponent(end.value));
   if(S.actor!==actor||S.tab!=='reports')return;reportData=result;renderReports(result);
   $('#reportStatus').textContent='Ciclo gerencial ativo; histórico excluído preservado no caixa formal. Receita por data de liquidação; pedidos por data de entrada. '+result.period.from+' a '+result.period.to+'.';
  }catch(e){$('#reportStatus').textContent=e.message;}
  finally{reportBusy=false;}
 }
 function exportReports(){
  if(!reportData||!['admin','manager'].includes(S.actor?.role))return;
  const esc=v=>{let x=String(v??'');if(/^[=+@\-\t\r]/.test(x))x="'"+x;return '"'+x.replaceAll('"','""')+'"';};
  const rows=[['XTL FOOD',reportData.period.from,reportData.period.to],['Receita recebida',reportMoney(reportData.sales?.revenue_cents)],['Pedidos pagos e concluídos',reportData.sales?.orders||0]];
  for(const [title,headers,data] of reportSections(reportData))rows.push([], [title],headers,...data);
  const blob=new Blob(['\ufeff'+rows.map(row=>row.map(esc).join(';')).join('\r\n')],{type:'text/csv;charset=utf-8'});
  const url=URL.createObjectURL(blob),a=el('a');a.href=url;a.download='xtl-food-relatorio-'+reportData.period.from+'-'+reportData.period.to+'.csv';a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);
 }
 let biBusy=false,biData=null,biLastOK=0,biPrivate=false;
 const biFmt=n=>Number(n||0).toLocaleString('pt-BR');
 const biMoney=n=>biPrivate?'••••':money(Number(n||0));
 const biMinutes=n=>n==null?'—':biFmt(n)+' min';
 function biMetric(label,value,financial=false){
  const card=el('div',null,'bi-metric');card.append(el('small',label),el('strong',financial&&biPrivate?'••••':String(value)));return card;
 }
 function biBars(title,rows,format,mask=false){
  const panel=el('article',null,'bi-panel');panel.append(el('h3',title));
  const max=Math.max(1,...rows.map(r=>Number(r[1])||0));
  if(!rows.length){panel.append(el('p','Sem registros','bi-muted'));return panel;}
  for(const [name,value] of rows){
   const row=el('div',null,'bi-bar-row'),line=el('div',null,'bi-bar-label');
   line.append(el('span',name),el('strong',mask&&biPrivate?'••••':format(value)));
   const track=el('progress');track.max=max;track.value=Math.max(0,Number(value)||0);
   track.setAttribute('aria-label',name);row.append(line);
   if(!(mask&&biPrivate))row.append(track);panel.append(row);
  }
  return panel;
 }
 function drawBI(data){
  const t=data.totals||{},f=data.followup||{},m=data.timing||{};
  const queue=Object.fromEntries((data.queue||[]).map(x=>[x.status,x.orders]));
  const q=(...states)=>states.reduce((n,k)=>n+Number(queue[k]||0),0);
  $('#biDate').textContent=(data.day||'').split('-').reverse().join('/')+' · Caixa '+(data.cash_closed?'fechado':'aberto');
  const cards=$('#biCards'),charts=$('#biCharts');clear(cards);clear(charts);
  const kpis=[['Receita de hoje',biMoney(t.revenue_cents),true],['Pedidos recebidos hoje',biFmt(m.received)],['Pagos e concluídos',biFmt(t.orders)],['Ticket médio',t.orders?biMoney(Math.round(Number(t.revenue_cents)/t.orders)):'—',true],['Clientes compradores',biFmt(t.customers)],['Em preparo',biFmt(q('accepted','preparing'))],['Em entrega',biFmt(q('out_for_delivery'))],['Pós-venda pendente',biFmt(f.due)],['Problemas em aberto',biFmt(f.issues)],['Tempo até aceite',biMinutes(m.accept_minutes)],['Tempo de entrega',biMinutes(m.delivery_minutes)],['Cancelados hoje',biFmt(m.cancelled)],['Mesas ocupadas',biFmt(data.occupied_tables)],['Comandas abertas',biFmt(data.open_tabs)]];
  for(const [label,value,financial] of kpis)cards.append(biMetric(label,value,financial));
  charts.append(biBars('Vendas dos últimos 7 dias',(data.daily||[]).map(x=>[x.day.slice(5).split('-').reverse().join('/'),x.revenue_cents]),biMoney,true));
  charts.append(biBars('Fila operacional agora',[['Aguardando confirmação',q('pending_customer','awaiting_acceptance')],['Cozinha',q('accepted','preparing')],['Devolvidos',q('returned_to_attendant')],['Preparados',q('completed')],['Em entrega',q('out_for_delivery')]],biFmt));
  charts.append(biBars('Meios de pagamento hoje',(data.methods||[]).map(x=>[payment[x.method]||x.method||'Não informado',x.revenue_cents]),biMoney,true));
  charts.append(biBars('Produtos mais vendidos hoje',(data.products||[]).map(x=>[x.product,x.quantity]),biFmt));
 }
 async function refreshBI(){
  if(biBusy||S.demo||S.tab!=='bi'||document.hidden||!['admin','manager'].includes(S.actor?.role))return;
  const actor=S.actor;biBusy=true;
  try{
   const d=await request('/api/backoffice?action=live_bi');
   if(S.actor!==actor||S.tab!=='bi')return;
   if(!d.totals||!d.generated_at)throw Error('Resposta de BI incompleta.');
   biData=d;biLastOK=Date.now();drawBI(d);
   $('#biStatus').textContent='● Atualizado '+new Date(d.generated_at).toLocaleTimeString('pt-BR');
   $('#biStatus').classList.remove('bi-stale');
  }catch(e){
   if(S.actor!==actor||S.tab!=='bi')return;
   if(/login|sessão|autorizad|exclusivo/i.test(e.message)){exitBiTV();biData=null;clear($('#biCards'));clear($('#biCharts'));loggedOut();return;}
   $('#biStatus').textContent=biLastOK?'⚠ Dados desatualizados · última atualização '+new Date(biLastOK).toLocaleTimeString('pt-BR'):'⚠ Indicadores indisponíveis';
   $('#biStatus').classList.add('bi-stale');
  }finally{biBusy=false;}
 }
 function exitBiTV(){
  document.body.classList.remove('bi-tv');$('#biFullscreen').textContent='Modo TV';
  if(document.fullscreenElement===document.documentElement&&document.exitFullscreen)document.exitFullscreen().catch(()=>{});
 }
 async function toggleBiTV(){
  if(S.tab!=='bi'||!['admin','manager'].includes(S.actor?.role))return;
  if(document.body.classList.contains('bi-tv')){exitBiTV();return;}
  document.body.classList.add('bi-tv');$('#biFullscreen').textContent='Sair do modo TV';
  try{if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();}catch{/* CSS fullscreen remains available on TV browsers. */}
 }
 let comandaBusy=false;
 function resetComandaManual(){
  S.comandaId=null;const f=$('#manualForm');for(const key of ['name','phone','type','table'])f.elements[key].disabled=false;
  $('#manualComandaHint').hidden=true;
 }
 async function addComandaOrder(tab){
  await ensureCatalog();if(!S.data?.catalog?.catalog)return show('Catálogo indisponível.',true);
  resetComandaManual();const f=$('#manualForm');f.reset();await fillManual();
  S.comandaId=tab.id;f.elements.name.value=tab.customer_name||'';f.elements.phone.value='';f.elements.type.value='table';f.elements.table.value=tab.table_number==null?'':String(tab.table_number);
  for(const key of ['name','phone','type','table'])f.elements[key].disabled=true;
  $('#manualComandaHint').hidden=false;$('#manualComandaHint').textContent='Comanda · CPF final '+tab.cpf_suffix;
  updateManualType();openDialog('manualDialog');
 }
 async function refreshComandas(){
  if(comandaBusy||S.demo||!S.actor||S.data?.operational||S.tab!=='comandas')return;comandaBusy=true;
  const actor=S.actor;
  try{
   const d=await request('/api/backoffice?action=comandas');if(S.actor!==actor||S.tab!=='comandas')return;
   $('#comandaTableLabel').hidden=d.unifiedCpf===true;$('#comandaForm').elements.table.required=!d.unifiedCpf;
   $('#comandaStatus').textContent=d.cpfEnabled?'CPF protegido · uma comanda aberta por CPF':'Abertura por CPF ainda não configurada.';
   $('#comandaFind').disabled=!d.cpfEnabled;$('#comandaOpen').disabled=!d.cpfEnabled||$('#comandaForm').dataset.ready!=='yes';
   const target=$('#comandaList');clear(target);
   if(!d.tabs.length)target.append(el('p','Nenhuma comanda aberta.','empty'));
   for(const t of d.tabs){
    const card=el('article',null,'form-card');card.append(el('h3','Comanda · CPF final '+t.cpf_suffix),el('p',t.customer_name),el('p','Consumo: '+money(t.total_cents)+' · Pendente: '+money(t.pending_cents)),el('p',t.orders+' pedido(s) · '+t.unfinished+' não finalizado(s)','hint'));
    card.append(button('Lançar pedido',()=>addComandaOrder(t),'primary'));
    const close=button('Fechar comanda',async()=>{if(!confirm('Fechar esta comanda?'))return;try{await run('comanda_close',{id:t.id});await refreshComandas();show('Comanda fechada.');}catch(e){show(e.message,true);}});close.disabled=Number(t.unfinished)>0;card.append(close);target.append(card);
   }
  }catch(e){$('#comandaStatus').textContent=e.message;}finally{comandaBusy=false;}
 }
 let annualBusy=false;
 async function refreshAnnual(){
  if(annualBusy||S.demo||!['admin','manager'].includes(S.actor?.role)||!['ranking','fiscal'].includes(S.tab))return;
  const actor=S.actor,tab=S.tab;annualBusy=true;
  const root=$(tab==='ranking'?'#annualContent':'#fiscalContent');clear(root);
  try{
   if(tab==='ranking'){
    const d=await request('/api/backoffice?action=annual_ranking&year='+encodeURIComponent($('#annualYear').value));
    if(S.actor!==actor||S.tab!==tab)return;
    root.append(el('p',d.published?'Campanha publicada':'Campanha ainda não liberada · prévia administrativa','hint'));if(d.prize)root.append(el('p',d.prize));
    for(const [key,title] of [['pancake','Rei das Panquecas'],['orders','Cliente Fiel'],['visits','Cliente da Casa']]){
     root.append(reportRows(title,['Posição','Nome autorizado ou apelido'],d.entries.filter(e=>e.category===key).map(e=>[e.position+'º',e.alias])));
    }
   }else{
    const d=await request('/api/backoffice?action=fiscal_refunds');
    if(S.actor!==actor||S.tab!==tab)return;
    root.append(el('p','Registro interno. Emissão e transferência externas ainda não habilitadas.','hint'));
    root.append(reportRows('Solicitações fiscais',['Pedido ou comanda','Estado','Data'],d.fiscal.map(x=>[x.request_id||x.comanda_id,x.state,new Date(x.created_at).toLocaleString('pt-BR')])));
    root.append(reportRows('Solicitações de devolução Pix',['Pedido','Valor','Motivo','Estado'],d.refunds.map(x=>[x.ref_code,money(x.amount_cents),x.reason,x.state])));
   }
  }catch(e){if(S.actor===actor&&S.tab===tab)root.append(el('p',e.message,'hint'));}
  finally{annualBusy=false;}
 }
 let adBusy=false,adEdit=null;
 function resetAd(){adEdit=null;$('#adForm').reset();$('#adFormTitle').textContent='Novo contrato';}
 function editAd(x){
  resetAd();adEdit={id:x.id,revision:x.revision};const f=$('#adForm').elements;
  const values={slot:x.slot,advertiser:x.advertiser,contact:x.contact,contractRef:x.contract_ref,startsOn:String(x.starts_on).slice(0,10),endsOn:String(x.ends_on).slice(0,10),dueOn:String(x.due_on).slice(0,10),amount:Number(x.amount_cents)/100,paid:Number(x.paid_cents)/100,state:x.state,headline:x.headline,description:x.description,destination:x.destination,mediaPath:x.media_path,seconds:x.seconds,notes:x.notes};
  for(const [k,v] of Object.entries(values))f[k].value=v??'';
  f.showTV.checked=x.show_tv;f.showCheckout.checked=x.show_checkout;$('#adFormTitle').textContent='Editar contrato — '+x.advertiser;$('#adForm').scrollIntoView?.({block:'start'});
 }
 async function refreshAds(){
  if(adBusy||S.demo||S.tab!=='partners'||!['admin','manager'].includes(S.actor?.role))return;adBusy=true;const actor=S.actor;
  try{
   const d=await request('/api/backoffice?action=ad_contracts');if(S.actor!==actor||S.tab!=='partners')return;
   const today=S.data.today,root=$('#adContracts');clear(root);
   const live=d.contracts.filter(x=>x.state==='active'&&String(x.starts_on).slice(0,10)<=today&&String(x.ends_on).slice(0,10)>=today);
   $('#adSummary').textContent='Vagas comerciais ocupadas: '+live.length+'/2 · valores de publicidade separados do caixa do restaurante.';
   for(const slot of [2,3]){
    const x=live.find(v=>v.slot===slot);root.append(el('p','Vaga '+slot+' — '+(x?x.advertiser:'Disponível')));
   }
   for(const x of d.contracts){
    const card=el('article',null,'form-card');const end=String(x.ends_on).slice(0,10),due=String(x.due_on).slice(0,10);
    const pending=Number(x.amount_cents)-Number(x.paid_cents);const days=Math.round((Date.parse(end)-Date.parse(today))/86400000);
    card.append(el('h3','Vaga '+x.slot+' · '+x.advertiser),el('p',x.state+' · '+String(x.starts_on).slice(0,10)+' a '+end),el('p','Contrato: '+money(x.amount_cents)+' · Recebido: '+money(x.paid_cents)+' · Pendente: '+money(pending)),el('p',days<0?'Vigência encerrada':days<=7?'Vence em '+days+' dia(s)':'Vigência: '+days+' dias restantes','hint'),el('p',pending>0&&due<today?'Pagamento em atraso':'Vencimento: '+due,'hint'));
    card.append(button('Editar contrato',()=>editAd(x)));root.append(card);
   }
  }catch(e){$('#adStatus').textContent=e.message;}finally{adBusy=false;}
 }
 let hoursRevision=0,hoursBusy=false,hoursLoaded=false;
 const dayNames=['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
 function drawHours(weekly={}){
  const root=$('#hoursWeek');clear(root);
  for(let d=0;d<7;d++){
   const row=el('div',null,'form-card');row.append(el('strong',dayNames[d]));
   const input=el('input');input.name='day'+d;input.maxLength=100;input.placeholder='18:00-22:00; 23:00-23:59';input.value=(weekly[d]||[]).map(w=>w.start+'-'+w.end).join('; ');row.append(input,el('small','Deixe vazio para dia fechado. Separe períodos com ponto e vírgula.','hint'));root.append(row);
  }
 }
 function holidayRow(date='',name='Data especial',windows=null,review=false){
  const row=el('div',null,'form-card');row.className='form-card holiday-row';
  const title=el('strong',name+(review?' · confirmar calendário oficial':''));
  const d=el('input');d.type='date';d.value=date;d.className='holiday-date';
  const choice=el('select');choice.className='holiday-choice';for(const [value,label] of [['normal','Seguir expediente normal'],['closed','Fechado'],['special','Horário especial']])choice.append(new Option(label,value));
  const input=el('input');input.className='holiday-windows';input.placeholder='19:00-23:00';input.value=(windows||[]).map(w=>w.start+'-'+w.end).join('; ');choice.value=windows===null?'normal':windows.length?'special':'closed';
  const sync=()=>{input.hidden=choice.value!=='special';input.required=choice.value==='special';d.required=choice.value!=='normal';};choice.onchange=sync;sync();
  row.append(title,d,choice,input);$('#holidayRows').append(row);
 }
 function drawHolidays(items,exceptions){
  clear($('#holidayRows'));const seen=new Set();
  for(const h of items||[]){if(seen.has(h.date))continue;seen.add(h.date);holidayRow(h.date,h.name+' · '+h.scope,Object.hasOwn(exceptions,h.date)?exceptions[h.date]:null,h.review);}
  for(const [date,windows] of Object.entries(exceptions))if(!seen.has(date))holidayRow(date,'Exceção cadastrada',windows);
 }
 async function refreshHours(){
  if(hoursBusy||S.demo||S.tab!=='store-hours'||!['admin','manager'].includes(S.actor?.role))return;hoursBusy=true;hoursLoaded=false;$('#hoursSave').disabled=true;const actor=S.actor;
  try{
   const d=await request('/api/backoffice?action=store_operations');if(S.actor!==actor||S.tab!=='store-hours')return;
   const c=d.config;hoursRevision=c?.revision||0;drawHours(c?.weekly_schedule||{});drawHolidays(d.holidays,c?.holiday_exceptions||{});
   const f=$('#hoursForm').elements;f.acceptingOrders.checked=c?.accepting_orders===true;f.manualState.value=c?.manual_state!=='auto'&&Date.parse(c?.manual_override_until)>Date.now()?c.manual_state:'auto';if(f.manualState.value!=='auto')f.overrideMinutes.value=String(Math.max(5,Math.ceil((Date.parse(c.manual_override_until)-Date.now())/60000)));
   $('#hoursStatus').textContent=(d.integrated?'Controle online ativo. ':'Integração do horário ainda não ativada. ')+(c?'Estado atual da agenda: '+(d.status.open?'Aberta':'Fechada')+' · '+d.status.reason:'Nenhum horário cadastrado.');hoursLoaded=true;$('#hoursSave').disabled=false;
  }catch(e){$('#hoursStatus').textContent=e.message;}finally{hoursBusy=false;}
 }
 function renderTab(){if(S.tab==='treasury')void refreshTreasury();if(S.tab==='costs')void refreshCosts();if(S.tab==='purchases')void refreshPurchases();if(S.tab==='store-hours')void refreshHours();if(S.tab==='partners')void refreshAds();if(['ranking','fiscal'].includes(S.tab))void refreshAnnual();if(S.tab==='comandas')void refreshComandas();if(S.tab==='bi')void refreshBI();if(S.tab==='reports')void refreshReports();if(S.tab==='integrations')void refreshAsaas();if(['kitchen','courier'].includes(S.tab))void adminOperational(S.tab);if(S.tab==='orders')renderOrders();if(S.tab==='customers')renderCustomers();if(S.tab==='cash')renderCash();if(S.tab==='catalog')renderCatalog();if(S.tab==='after-sales')refreshAfterSales();}
 async function lookupOrders(more=false){
  if(S.demo||!S.data)return renderOrders();
  try{
   const term=$('#orderSearch').value.trim(),status=$('#orderStatusFilter').value;
   const last=more?S.data.orders.at(-1):null;
   const q=new URLSearchParams({action:'orders',term,status,channel:$('#orderChannelFilter')?.value||''});
   if(last?.created_at&&last.request_id){
    q.set('before',last.created_at);q.set('beforeId',last.request_id);
   }
   const result=await request('/api/backoffice?'+q.toString());
   const rows=result.orders||[];
   S.moreOrders=rows.length>50;
   const page=rows.slice(0,50);
   if(more){
    const existing=new Set(S.data.orders.map(x=>x.request_id));
    S.data.orders.push(...page.filter(x=>!existing.has(x.request_id)));
   }else S.data.orders=page;
   renderOrders();
  }catch(e){show(e.message,true);}
 }
 function renderOrders(){
  const orders=S.data.orders,term=$('#orderSearch').value.trim().toLowerCase(),filter=$('#orderStatusFilter').value;
  const counts=S.data.queueCounts||{};
  clear($('#orderStats'));stat('#orderStats','Aguardando cliente',counts.pending_customer??orders.filter(o=>o.status==='pending_customer').length);
  stat('#orderStats','Aguardando aceite',counts.awaiting_acceptance??orders.filter(o=>o.status==='awaiting_acceptance').length);
  stat('#orderStats','Em atendimento',S.data.queueCounts?
   (counts.accepted||0)+(counts.preparing||0)+(counts.returned_to_attendant||0)+(counts.completed||0)+(counts.out_for_delivery||0):orders.filter(o=>['accepted','preparing','returned_to_attendant','completed','out_for_delivery'].includes(o.status)).length);
  stat('#orderStats','Entregues e pagos hoje',S.data.queueCounts?
   S.data.cash.orders:orders.filter(o=>o.status==='delivered').length);
  const target=$('#ordersTable');clear(target);
  const matches=orders.filter(o=>{
   const cl=client(o.customer_id),s=[o.ref_code,o.customer_name||cl?.name,o.customer_phone||cl?.phone].join(' ').toLowerCase();
   const channel=$('#orderChannelFilter')?.value;return (!channel||o.fulfillment?.type===channel)&&(!filter||o.status===filter)&&(!term||s.includes(term));
  });
  $('#ordersEmpty').hidden=matches.length>0;
  $('#moreOrders').hidden=S.demo||(!S.moreOrders&&orders.length<80);
  for(const o of matches){
   const channel=$('#orderChannelFilter')?.value;if(channel&&o.fulfillment?.type!==channel)continue;
   const tr=el('tr');td(tr,'#'+o.ref_code,'td-primary');const who=td(tr,o.customer_name||client(o.customer_id)?.name||'Cliente indisponível');
   who.append(el('small',o.customer_phone||client(o.customer_id)?.phone||'', 'td-secondary'));
   const type={delivery:'Entrega',pickup:'Retirada',table:'Mesa'}[o.fulfillment?.type]||'—';
   td(tr,type);td(tr,total(o)===null?'Frete a confirmar':money(total(o)));
   td(tr,label[o.status], '');tr.children[4].className='';tr.children[4].replaceChildren(el('span',label[o.status],'status-tag s-'+o.status));
   td(tr,time(o.created_at));td(tr,null).append(button('Abrir',()=>openOrder(o.request_id),'td-btn'));
   target.append(tr);
  }
 }
 function renderCustomers(){
  const target=$('#customersTable');clear(target);const term=$('#clientSearch').value.trim().toLowerCase();
  for(const c of S.data.customers.filter(c=>[c.name,c.phone].join(' ').toLowerCase().includes(term))){
   const tr=el('tr');td(tr,c.name,'td-primary');td(tr,c.phone);td(tr,c.notes?.slice(0,80)||'—');
   td(tr,null).append(button('Editar',()=>openCustomer(c),'td-btn'));target.append(tr);
  }
 }
 const scenarioLabel={pix:'Pix',credit_card:'Cartão',both:'Pix ou cartão'};
 const sandboxStatus={creating:'Em criação',active:'Ativo',paid:'Pago (simulado)',expired:'Expirado',canceled:'Cancelado',uncertain:'Conciliar'};
 async function refreshAsaasHistory(){
  const status=$('#asaasHistoryStatus'),checkouts=$('#asaasHistoryCheckouts'),events=$('#asaasHistoryEvents');
  clear(checkouts);clear(events);
  if(S.demo||S.actor?.role!=='admin'){status.textContent='';return;}
  const btn=$('#asaasHistoryRefresh');btn.disabled=true;status.textContent='Consultando registros do Sandbox...';
  try{
   const info=await request('/api/asaas-sandbox?view=history');
   if(info.mode!=='sandbox')throw Error('Ambiente inesperado.');
   if(S.demo||S.actor?.role!=='admin')return;
   for(const x of info.checkouts||[]){
    const row=el('tr');td(row,time(x.created_at));td(row,scenarioLabel[x.scenario]||'—');td(row,x.external_ref);
    td(row,(sandboxStatus[x.status]||'—')+(x.reviewed_at?' · revisado':''));checkouts.append(row);
   }
   for(const x of info.events||[]){
    const row=el('tr');td(row,time(x.processed_at));td(row,x.event_type);td(row,x.external_ref);
    td(row,sandboxStatus[x.status]||'—');events.append(row);
   }
   status.textContent=(info.checkouts?.length||0)+' checkout(s), '+(info.events?.length||0)+' evento(s) recebido(s).';
  }catch(e){status.textContent='Histórico indisponível. Consulte o painel oficial do Asaas.';}
  finally{btn.disabled=false;}
 }
 async function refreshAsaas(){
  const card=$('#asaasSandboxCard'),btn=$('#asaasSandboxCreate');
  if(S.demo||S.actor?.role!=='admin'){
   card.hidden=true;clear($('#asaasHistoryCheckouts'));clear($('#asaasHistoryEvents'));$('#asaasHistoryStatus').textContent='';return;
  }
  card.hidden=false;btn.disabled=true;
  try{
   const info=await request('/api/asaas-sandbox');
   const latest=info.recent?.[0];
   const unresolved=info.recent?.find(x=>x.status==='uncertain'&&!x.reviewed_at&&x.scenario===$('#asaasScenario').value);
   btn.disabled=!info.enabled||!!unresolved;
   const resolve=$('#asaasSandboxResolve');
   resolve.hidden=!unresolved;
   resolve.dataset.id=unresolved?.id||'';
   resolve.dataset.reference=unresolved?.external_ref||'';
   if(unresolved){
    $('#asaasSandboxLink').textContent='⚠️ Checkout pendente de conciliação no Asaas Sandbox. Referência: '+
     unresolved.external_ref+'. Não tente criar outro até confirmar que esta tentativa não existe no Asaas.';
   }
   $('#asaasSandboxStatus').textContent=info.enabled?
    'Sandbox configurado · Último teste: '+(latest?latest.status+' ('+time(latest.created_at)+')':'nenhum'):
    'Configure chave e webhook Sandbox na Vercel para liberar os testes.';
  }catch(e){btn.disabled=true;$('#asaasSandboxStatus').textContent='Sandbox indisponível: '+e.message;}
 }
 function renderCash(){
  const data=S.data,date=data.today,closing=data.closings.find(x=>x.business_date===date);
  const cash=S.demo?tally():(data.formalCash||data.cash);clear($('#cashCards'));
  for(const [lbl,value] of [['Total recebido',cash.total_cents],['Dinheiro',cash.cash_cents],['Pix',cash.pix_cents],
   ['Cartão crédito',cash.credit_cents],['Cartão débito',cash.debit_cents],['Outros',cash.other_cents]]){
   stat('#cashCards',lbl,money(value));
  }
  $('#cashStatus').textContent=closing?'Caixa fechado':'Caixa aberto';
  $('#cashForm').hidden=!!closing;
  const tbody=$('#closingsTable');clear(tbody);
  for(const e of data.closings){
   const tr=el('tr');td(tr,e.business_date.split('-').reverse().join('/'));
   td(tr,e.summary?.orders||0);td(tr,money(e.summary?.total_cents));
   td(tr,money(e.counted_cash_cents));td(tr,money(e.discrepancy_cents));tbody.append(tr);
  }
  updateDifference();
 }
 function updateDifference(){
  if(!S.data)return;const amount=number($('#countedCash').value),cash=(S.demo?tally():(S.data.formalCash||S.data.cash)).cash_cents;
  $('#cashDifference').textContent=amount===null?'Informe quanto há em dinheiro físico.':
   'Esperado: '+money(cash)+' · Contado: '+money(amount)+' · Diferença: '+money(amount-cash);
 }
 function variants(item) {
  const out=[];
  if(typeof item.preco==='string')out.push({variant:'preco',label:'Preço único',price:item.preco});
  if(item.tamanhos)for(const [key,price] of Object.entries(item.tamanhos))out.push({variant:'size:'+key,label:key,price});
  if(Array.isArray(item.tamanhos_acai))for(const x of item.tamanhos_acai)
   if(typeof x.preco==='string')out.push({variant:'acai:'+x.tamanho,label:x.tamanho,price:x.preco});
  return out;
 }
 function renderCatalog(){
  const catalog=S.data.catalog?.catalog, target=$('#catalogTable');clear(target);
  if(!catalog){$('#catalogNotice').textContent='Carregando cardápio...';return;}
  const canEdit=['admin','manager'].includes(S.actor.role)&&(S.demo||S.data.catalogWritable!==false);
  $('#catalogNotice').textContent=canEdit?'Alterações registradas com revisão do catálogo. Pedido antigo não muda de preço.':
   'Somente uma conta de gestão pode alterar valores.';
  const term=$('#catalogSearch').value.trim().toLowerCase();
  for(const cat of catalog?.categorias||[])for(const item of cat.itens||[]){
   if(![cat.titulo,item.nome].join(' ').toLowerCase().includes(term))continue;
   for(const v of variants(item)){
    const tr=el('tr');const desc=td(tr,item.nome,'td-primary');
    desc.append(el('small',cat.titulo+(item.available===false?' · PAUSADO':''),'td-secondary'));td(tr,v.label);td(tr,v.price);
    const cell=td(tr,null);
    if(canEdit){cell.append(button('Alterar',()=>openPrice(cat,item,v),'td-btn'));if(S.data.lite&&!S.demo){cell.append(button(item.available===false?'Reativar':'Pausar',async()=>{if(!confirm(item.available===false?'Reativar este produto?':'Pausar este produto em todos os canais?'))return;await mutate('catalog_availability',{category:cat.id,product:item.nome,available:item.available===false,revision:S.data.catalog.revision},'Disponibilidade atualizada.');},'td-btn'));}}
    else cell.textContent='—';target.append(tr);
   }
  }
 }
 function block(label,value){const n=el('div');n.append(el('small',label),el('strong',value||'—'));return n;}
 function openOrder(id){
  const o=S.data.orders.find(x=>x.request_id===id);if(!o)return;
  S.selected=id;
  const customer=S.data.lite?{name:o.customer_name||client(o.customer_id)?.name,phone:o.customer_phone||client(o.customer_id)?.phone}:client(o.customer_id),body=$('#detailBody'),actions=$('#detailActions');clear(body);clear(actions);
  $('#detailTitle').textContent='#'+o.ref_code;$('#detailEyebrow').textContent=label[o.status]+' · '+time(o.created_at);
  const meta=el('div',null,'detail-meta');
  meta.append(block('Cliente',customer?.name),block('WhatsApp',customer?.phone),
   block('Modalidade',{delivery:'Entrega',pickup:'Retirada',table:'Mesa'}[o.fulfillment?.type]),
   block('Pagamento',o.payment_status==='paid'?'Recebido · '+(payment[o.payment_method]||'—'):'Pendente'));
  body.append(meta);
  const items=el('ul',null,'lines');
  for(const item of o.items||[]){
   const li=el('li');const left=el('div');
   left.append(el('strong',item.quantity+'x '+item.product));
   const details=[item.option!=='Único'?item.option:null,item.flavors?.join(' / '),item.freeExtras?.length?'Grátis: '+item.freeExtras.join(', '):null,
    item.paidExtras?.length?'Adicionais: '+item.paidExtras.join(', '):null,item.note].filter(Boolean).join(' · ');
   if(details)left.append(el('span',details,'sub'));
   li.append(left,el('b',money(item.cents*item.quantity)));items.append(li);
  }
  body.append(items);
  if(o.fulfillment?.type==='delivery'){
   const f=o.fulfillment;
   body.append(el('div',[f.street,f.number,f.neighborhood,f.city].filter(Boolean).join(', ')+(f.complement?' · '+f.complement:'')+(f.reference?' · Ref.: '+f.reference:''),'text-block'));
   if(o.delivery_fee_cents===null&&['pending_customer','awaiting_acceptance'].includes(o.status)){
    const container=el('div',null,'payment-box');container.append(el('h3','Definir taxa de entrega'));
    const input=el('input');input.placeholder='10,00';input.inputMode='decimal';
    container.append(input,button('Salvar taxa',async()=>{
     const fee=number(input.value);if(fee===null)return show('Taxa inválida.',true);
     await mutate('order_fee',{id,feeCents:fee},'Taxa atualizada.');
    },'primary'));body.append(container);
   }
  }else if(o.fulfillment?.type==='table')body.append(el('p',o.fulfillment.table?'Mesa histórica: '+o.fulfillment.table:'Consumo no local · Comanda por CPF'));
  if(o.return_reason)body.append(el('div','Devolvido pela cozinha: '+o.return_reason,'text-block'));
  if(o.note)body.append(el('div','Observação: '+o.note,'text-block'));
  const due=total(o),summary=el('div',null,'total-line');
  summary.append(el('span','Total previsto'),el('strong',due===null?'Entrega a confirmar':money(due)));body.append(summary);
  if(o.fulfillment?.type==='delivery')body.append(el('p','Tele-entrega: '+(o.delivery_fee_cents===null?'A confirmar':money(o.delivery_fee_cents)),'hint'));
  if(['Parobé','Sapiranga'].includes(o.fulfillment?.city)&&o.payment_status!=='paid')body.append(el('p','Pix obrigatório antes do preparo.','hint'));
  if(o.origin==='site'&&o.telegram_state!=='sent')body.append(el('p','Telegram não confirmado; verifique o pedido no painel antes do aceite.','hint'));
  if(customer?.phone&&!S.demo)actions.append(button('WhatsApp',()=>window.open('https://wa.me/55'+customer.phone,'_blank','noopener,noreferrer')));
  const choices={pending_customer:[['Cliente confirmou','awaiting_acceptance'],['Cancelar','cancelled']],
   awaiting_acceptance:[['Aceitar pedido','accepted'],['Cancelar','cancelled']],
   accepted:[['Iniciar preparo','preparing'],['Marcar preparado','completed'],['Cancelar','cancelled']],
   preparing:[['Marcar preparado','completed'],['Cancelar','cancelled']],
   returned_to_attendant:[['Revisar e reenviar para aceite','awaiting_acceptance'],['Cancelar','cancelled']],
   completed:o.fulfillment?.type==='delivery'?(S.data?.lite?[['Saiu para entrega','out_for_delivery'],['Cancelar','cancelled']]:[['Cancelar','cancelled']]):[['Marcar entregue','delivered'],['Cancelar','cancelled']],
   out_for_delivery:[['Marcar entregue','delivered'],['Cancelar','cancelled']]};
  for(const [text,next] of choices[o.status]||[])actions.append(button(text,async()=>{
   if(next==='accepted'&&due===null)return show('Defina a taxa de entrega antes de aceitar.',true);
   if(next==='cancelled'&&o.payment_status==='paid')return show('Pedido pago exige estorno; não pode cancelar aqui.',true);
   if(['cancelled','delivered'].includes(next)&&!confirm('Confirmar: '+text.toLowerCase()+'?'))return;
   await mutate('order_status',{id,next},'Situação atualizada.');
  },next==='cancelled'?'soft danger':'primary'));
  if(['accepted','preparing','completed','out_for_delivery','delivered'].includes(o.status)&&o.payment_status==='pending'){
   const box=el('div',null,'payment-box');box.append(el('h3','Registrar pagamento recebido'));
   const sel=el('select');for(const [key,value] of Object.entries(payment)){const opt=el('option',value);opt.value=key;sel.append(opt);}
   const label=el('label');const check=el('input');check.type='checkbox';label.append(check,el('span','Confirmo que o pagamento já foi recebido'));
   box.append(sel,label,button('Marcar como pago',async()=>{
    if(!check.checked)return show('Confirme o recebimento do pagamento.',true);
    if(!confirm('Confirmar o recebimento de '+money(due)+'?'))return;
    await mutate('order_paid',{id,method:sel.value,received:true},'Pagamento registrado.');
   },'primary'));
   body.append(box);
  }
  actions.append(button('Histórico',async()=>{
   try{
    const records=S.demo?[]:(await request('/api/backoffice?action=events&id='+encodeURIComponent(id))).events;
    const lines=records.map(x=>time(x.changed_at)+' · '+(label[x.old_values?.status]||'')+' → '+(label[x.new_values?.status]||''));
    show(lines.join(' | ')||'Nenhuma alteração registrada.');
   }catch(e){show(e.message,true);}
  }));
  openDialog('detailDialog');
 }
 async function mutate(action,body,success){
  try{
   const result=await run(action,body);
   if(['catalog_price','catalog_availability'].includes(action)&&result?.catalog){S.data.catalog=result.catalog;S.catalogLoadedAt=Date.now();}
   await reload();closeDialog('detailDialog');closeDialog('customerDialog');closeDialog('priceDialog');closeDialog('manualDialog');if(action==='manual_order')resetComandaManual();show(S.demo?'DEMONSTRAÇÃO: '+success:success);}
  catch(e){show(e.message,true);}
 }
 function openCustomer(c){
  $('#customerForm').reset();$('#customerId').value=c?.id||'';
  $('#customerName').value=c?.name||'';$('#customerPhone').value=c?.phone||'';
  $('#customerNotes').value=c?.notes||'';$('#customerFormTitle').textContent=c?'Editar cliente':'Novo cliente';
  openDialog('customerDialog');
 }
 function openPrice(cat,item,v){
  $('#priceDescription').textContent=item.nome+' · '+v.label+' · Atual: '+v.price;
  $('#priceCategory').value=cat.id;$('#priceProduct').value=item.nome;$('#priceVariant').value=v.variant;
  $('#newPrice').value=/\d/.test(v.price)?v.price.replace(/[^\d,]/g,'').trim():'';
  openDialog('priceDialog');
 }
 async function fillManual(){
  if(!S.data?.catalog?.catalog)return;
  const cats=S.data.catalog.catalog.categorias.filter(x=>x.id!=='panquecas-2-sabores');clear($('#manualCategory'));
  for(const cat of cats){const o=el('option',cat.titulo);o.value=cat.id;$('#manualCategory').append(o);}
  await fillProduct();
 }
 async function fillProduct(){
  clear($('#manualProduct'));const cat=S.data.catalog.catalog.categorias.find(x=>x.id===$('#manualCategory').value);
  for(const item of cat?.itens||[]){
   const prices=variants(item).filter(x=>/^R\$\s*\d+,\d{2}$/.test(x.price));
   if(!prices.length)continue;
   const opt=el('option',item.nome);opt.value=item.nome;$('#manualProduct').append(opt);
  }
  fillVariant();
 }
 function fillVariant(){
  clear($('#manualVariant'));const cat=S.data.catalog.catalog.categorias.find(x=>x.id===$('#manualCategory').value);
  const item=cat?.itens?.find(x=>x.nome===$('#manualProduct').value);
  for(const v of variants(item||{}).filter(x=>/^R\$\s*\d+,\d{2}$/.test(x.price))){
   const opt=el('option',v.label+' · '+v.price);opt.value=v.variant;opt.dataset.price=v.price;
   $('#manualVariant').append(opt);
  }
 }
 async function fillNeighborhood(){
  if(!S.areas){try{S.areas=await staticData('/delivery-areas.json');}catch{S.areas={cities:{}};}}
  clear($('#manualNeighborhood'));
  for(const a of S.areas.cities?.[$('#manualCity').value]||[]){
   const option=el('option',a.name);option.value=a.name;$('#manualNeighborhood').append(option);
  }
 }
 function updateManualType(){
  const type=$('#manualForm').elements.type.value;
  $('#manualDelivery').hidden=type!=='delivery';$('#manualTable').hidden=type!=='table'||S.data?.unifiedCpf===true;
  if(type==='delivery')fillNeighborhood();
 }
 function parseMobilePrice(text){
  const match=/R\$\s*(\d+),(\d{2})/.exec(text||'');return match?Number(match[1])*100+Number(match[2]):null;
 }
 function loggedOut(){treasuryEpoch++;treasuryAttempts.clear();$('#treasuryCnpj').value='';$('#treasuryForm').reset();$('#treasuryBalance').reset();clearTreasury();costEpoch++;costAttempt=null;clear($('#costRows'));clear($('#costSummary'));$('#costForm').reset();$('#costStatus').textContent='';clear($('#ingredientRows'));clear($('#ingredientSummary'));$('#ingredientForm').reset();ingredientAttempt=null;$('#ingredientStatus').textContent='';for(const id of ['accountSearchResults','accountHistory','deliveryMapResult']){const n=$('#'+id);if(n)clear(n);}exitBiTV();biData=null;biLastOK=0;clear($('#biCards'));clear($('#biCharts'));S.actor=null;S.data=null;S.catalogLoadedAt=0;S.catalogPending=null;$('#appShell').hidden=true;$('#loginScreen').hidden=false;}

 let ingredientAttempt=null,ingredientEpoch=0;
 function ingredientPayload(){
  const f=$('#ingredientForm').elements;
  return {name:f.name.value,supplier:f.supplier.value,date:f.date.value,buyerCnpj:f.buyerCnpj.value,quantity:f.quantity.value,unit:f.unit.value,totalCents:number(f.amount.value),documentRef:f.documentRef.value};
 }
 function ingredientPreview(){
  const b=ingredientPayload(),q=Number(b.quantity.replace(',','.')),scale=['kg','l'].includes(b.unit)?1000:1,base=q*scale;
  const n=b.totalCents;
  $('#ingredientPreview').textContent=Number.isFinite(base)&&base>0&&n!==null&&n>0?(b.unit==='un'?'Por unidade: '+money(Math.round(n/base)):[100,500,1000].map(v=>(v===1000?(b.unit==='g'||b.unit==='kg'?'1 kg':'1 l'):v+' '+(b.unit==='g'||b.unit==='kg'?'g':'ml'))+': '+money(Math.round(n*v/base))).join(' · ')):'Informe quantidade e valor para calcular as referências.';
 }
 async function refreshPurchases(){
  if(S.tab!=='purchases'||!['admin','manager'].includes(S.actor?.role))return;
  const f=$('#ingredientForm').elements,month=$('#ingredientMonth'),status=$('#ingredientStatus'),actor=S.actor,epoch=++ingredientEpoch;
  if(!f.date.value)f.date.value=localDate();if(!month.value)month.value=localDate().slice(0,7);
  if(S.demo){status.textContent='Demonstração: nenhum registro real será enviado.';return;}
  status.textContent='Consultando compras…';
  try{
   const d=await request('/api/backoffice?action=ingredient_purchases&month='+encodeURIComponent(month.value));
   if(epoch!==ingredientEpoch||S.actor!==actor||S.tab!=='purchases')return;
   clear($('#ingredientSummary'));stat('#ingredientSummary','Compras válidas',String(d.purchases));stat('#ingredientSummary','Total de aquisições',money(d.total_cents));
   const root=$('#ingredientRows');clear(root);
   for(const x of d.rows){
    const a=el('article',null,'form-card'),u=x.base_unit,r=x.references;
    a.append(el('h3',x.name+' · '+money(x.total_cents)),el('p',x.purchased_on.slice(0,10)+' · '+x.supplier+' · '+x.quantity_base+' '+u,'hint'));
    a.append(el('p',u==='un'?'Por unidade: '+money(r.one):'100 '+u+': '+money(r.hundred)+' · 500 '+u+': '+money(r.fiveHundred)+' · '+(u==='g'?'1 kg':'1 l')+': '+money(r.thousand)));
    if(x.buyer_cnpj||x.document_ref)a.append(el('p',[x.buyer_cnpj,x.document_ref].filter(Boolean).join(' · '),'hint'));
    if(x.voided_at)a.append(el('p','Registro corrigido/cancelado: '+x.void_reason,'hint'));
    else a.append(button('Cancelar lançamento incorreto',async()=>{const reason=prompt('Motivo da correção (o histórico será preservado):');if(!reason||reason.trim().length<3)return;try{await run('ingredient_purchase_void',{id:x.id,reason});await refreshPurchases();}catch(e){show(e.message,true);}},'soft'));
    root.append(a);
   }
   status.textContent=d.records>d.rows.length?'Exibindo '+d.rows.length+' dos '+d.records+' lançamentos. Total considera todo o mês.':d.rows.length?'':'Nenhuma compra registrada no mês.';
  }catch(e){if(epoch===ingredientEpoch&&S.actor===actor){clear($('#ingredientRows'));clear($('#ingredientSummary'));status.textContent=e.message;}}
 }
 function setupPurchases(){
  const form=$('#ingredientForm');
  form.addEventListener('input',ingredientPreview);
  $('#ingredientRefresh').addEventListener('click',()=>void refreshPurchases());
  $('#ingredientMonth').addEventListener('change',()=>void refreshPurchases());
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(S.demo)return show('Demonstração: nenhuma compra real registrada.',true);
   const body=ingredientPayload(),signature=JSON.stringify(body),b=form.querySelector('button[type=submit]');
   if(body.totalCents===null||body.totalCents<=0)return show('Informe um valor válido.',true);
   if(ingredientAttempt&&ingredientAttempt.signature!==signature){return show('Há um envio sem confirmação. Restaure os dados originais e tente novamente antes de alterar o lançamento.',true);}
   ingredientAttempt??={signature,id:crypto.randomUUID()};
   b.disabled=true;
   try{await run('ingredient_purchase_save',{...body,id:ingredientAttempt.id});ingredientAttempt=null;form.reset();form.elements.date.value=localDate();ingredientPreview();$('#ingredientMonth').value=body.date.slice(0,7);await refreshPurchases();show('Compra registrada.');}
   catch(e){if(e.status===400)ingredientAttempt=null;show(e.message,true);}
   finally{b.disabled=false;}
  });
 }


 let costAttempt=null,costEpoch=0;
 function costLabels(){return Object.fromEntries([...$('#costForm').elements.category.options].map(o=>[o.value,o.textContent]));}
 function costFields(){
  const f=$('#costForm').elements,noncash=['spoilage','damage','theft','waste','lost_sale'].includes(f.category.value),paid=f.paymentStatus.value==='paid';
  $('#costPaymentLabel').hidden=noncash;$('#costPaidLabel').hidden=noncash||!paid;$('#costDueLabel').hidden=noncash;
  f.paidOn.required=!noncash&&paid;if(!noncash&&paid&&!f.paidOn.value)f.paidOn.value=localDate();
 }
 async function refreshCosts(){
  if(S.tab!=='costs'||!['admin','manager'].includes(S.actor?.role))return;
  const f=$('#costForm').elements,month=$('#costMonth'),status=$('#costStatus'),actor=S.actor,epoch=++costEpoch;
  if(!f.date.value)f.date.value=localDate();if(!month.value)month.value=localDate().slice(0,7);
  if(S.demo){status.textContent='Demonstração: nenhum registro real será enviado.';return;}
  status.textContent='Consultando registros…';
  try{
   const d=await request('/api/backoffice?action=operating_costs&month='+encodeURIComponent(month.value));
   if(epoch!==costEpoch||S.actor!==actor||S.tab!=='costs')return;
   clear($('#costSummary'));stat('#costSummary','Despesas registradas',money(d.expenses_cents));stat('#costSummary','Equipamentos a classificar',money(d.equipment_cents));stat('#costSummary','Perdas ao custo',money(d.losses_cents));stat('#costSummary','Receita potencial perdida',money(d.lost_sales_cents));
   const root=$('#costRows'),labels=costLabels();clear(root);
   for(const x of d.rows){
    const a=el('article',null,'form-card');
    a.append(el('h3',x.description+' · '+money(x.amount_cents)),el('p',[labels[x.category],x.occurred_on.slice(0,10),x.counterparty,x.buyer_cnpj].filter(Boolean).join(' · '),'hint'));
    a.append(el('p',x.void_reason?'Corrigido: '+x.void_reason:({paid:'Pago',pending:'A pagar',not_applicable:'Não financeiro / perda'}[x.payment_status]||'—')+(x.paid_on?' · Pago em '+x.paid_on.slice(0,10):'')+(x.due_on?' · Vence em '+x.due_on.slice(0,10):'')));
    if(!x.void_reason){
     if(x.payment_status==='pending')a.append(button('Registrar pagamento realizado',async()=>{const paidOn=prompt('Data do pagamento (AAAA-MM-DD)',localDate());if(!paidOn)return;try{await run('operating_cost_pay',{id:x.id,paidOn});await refreshCosts();}catch(e){show(e.message,true);}},'soft'));
     a.append(button('Corrigir lançamento incorreto',async()=>{const reason=prompt('Motivo da correção. O histórico será preservado; isso não movimenta dinheiro:');if(!reason||reason.trim().length<3)return;try{await run('operating_cost_void',{id:x.id,reason});await refreshCosts();}catch(e){show(e.message,true);}},'soft'));
    }
    root.append(a);
   }
   status.textContent=d.rows.length===200?'Exibindo até 200 registros recentes; totais consideram todo o mês.':d.rows.length?'':'Nenhum registro no mês.';
  }catch(e){if(epoch===costEpoch&&S.actor===actor){clear($('#costRows'));clear($('#costSummary'));status.textContent=e.message;}}
 }
 function setupCosts(){
  const form=$('#costForm');
  form.addEventListener('change',costFields);costFields();
  $('#costRefresh').addEventListener('click',()=>void refreshCosts());
  $('#costMonth').addEventListener('change',()=>void refreshCosts());
  form.addEventListener('submit',async e=>{
   e.preventDefault();if(S.demo)return show('Demonstração: nenhuma despesa real registrada.',true);
   const f=form.elements,body={category:f.category.value,description:f.description.value,date:f.date.value,buyerCnpj:f.buyerCnpj.value,amountCents:number(f.amount.value),counterparty:f.counterparty.value,paymentStatus:f.paymentStatus.value,paidOn:f.paidOn.value,dueOn:f.dueOn.value,documentRef:f.documentRef.value,note:f.note.value};
   if(!body.amountCents)return show('Informe valor positivo.',true);
   const signature=JSON.stringify(body),b=form.querySelector('button[type=submit]');
   if(costAttempt&&costAttempt.signature!==signature)return show('Há um envio sem confirmação. Restaure os dados originais e tente novamente.',true);
   costAttempt??={id:crypto.randomUUID(),signature};b.disabled=true;
   try{await run('operating_cost_save',{...body,id:costAttempt.id});costAttempt=null;form.reset();f.date.value=localDate();costFields();$('#costMonth').value=body.date.slice(0,7);await refreshCosts();show('Registro salvo.');}
   catch(e){if(e.status===400)costAttempt=null;show(e.message,true);}
   finally{b.disabled=false;}
  });
 }


 let treasuryEpoch=0;const treasuryAttempts=new Map();
 const treasuryCompany=()=>$('#treasuryCnpj').value.replace(/\D/g,'');
 function clearTreasury(){for(const key of ['treasurySummary','treasuryAlerts','treasuryProjection','treasuryRows'])clear($('#'+key));$('#treasuryStatus').textContent='';}
 async function treasuryWrite(action,body,key=action){
  const signature=JSON.stringify(body),prior=treasuryAttempts.get(key);
  if(prior&&prior.signature!==signature)throw Error('Há um envio sem confirmação. Repita os dados originais antes de alterar.');
  const attempt=prior||{signature,id:crypto.randomUUID()};treasuryAttempts.set(key,attempt);
  try{const result=await run(action,{...body,id:attempt.id});treasuryAttempts.delete(key);return result;}
  catch(e){if(e.status===400||e.status===403)treasuryAttempts.delete(key);throw e;}
 }
 async function refreshTreasury(){
  if(S.tab!=='treasury'||!['admin','manager'].includes(S.actor?.role))return;
  const actor=S.actor,epoch=++treasuryEpoch,company=treasuryCompany();clearTreasury();
  if(S.demo){$('#treasuryStatus').textContent='Demonstração: não são consultadas informações financeiras reais.';return;}
  if(company.length!==14){$('#treasuryStatus').textContent='Informe o CNPJ para consultar.';return;}
  $('#treasuryStatus').textContent='Consultando...';
  try{
   const d=await request('/api/backoffice?action=treasury&cnpj='+encodeURIComponent(company));
   if(epoch!==treasuryEpoch||S.actor!==actor||S.tab!=='treasury'||treasuryCompany()!==company)return;
   stat('#treasurySummary','A pagar',money(d.payables));stat('#treasurySummary','A receber',money(d.receivables));stat('#treasurySummary','Principal de empréstimos registrado',money(d.loanPrincipal));stat('#treasurySummary','Obrigações vencidas',money(d.overdue));
   const alerts=$('#treasuryAlerts');
   for(const a of d.alerts){const card=el('article',null,'form-card');card.append(el('strong',a.level==='critical'?'🔴 CRÍTICO':'🟡 AVISO'),el('p',a.message));alerts.append(card);}
   if(d.snapshot)stat('#treasurySummary',d.stale?'Último saldo (desatualizado)':'Saldo conciliado informado',money(d.snapshot.amount_cents));
   if(d.points.length)$('#treasuryProjection').append(reportRows('Projeção manual de caixa — não garantida',['Horizonte','Entradas previstas','Saídas previstas','Saldo projetado','Menor saldo'],d.points.map(x=>[x.days+' dias',money(x.inCents),money(x.outCents),money(x.balanceCents),money(x.minimumCents)])));
   const labels={loan:'Empréstimo',supplier:'Fornecedor',other_payable:'Conta a pagar',receivable:'Crédito a receber'},root=$('#treasuryRows');
   for(const x of d.rows){
    const a=el('article',null,'form-card');a.append(el('h3',x.description+' · '+money(x.remaining_cents)),el('p',[labels[x.kind],x.counterparty,x.contract_ref,x.due_on?'Vencimento '+x.due_on:'Sem vencimento'].filter(Boolean).join(' · '),'hint'));
    a.append(el('p','Principal restante: '+money(x.remaining_principal)+' · Encargos restantes: '+money(x.remaining_charges)));
    if(Number(x.remaining_cents)>0){
     if(x.source==='cost')a.append(el('p','Baixa disponível em Custos e perdas.','hint'));
     else{
      a.append(button('Registrar baixa realizada',async()=>{
       if(treasuryCompany()!==company||S.actor!==actor)return;
       const principal=prompt('Principal efetivamente '+(x.kind==='receivable'?'recebido':'pago')+' (R$)',(Number(x.remaining_principal)/100).toFixed(2));if(principal===null)return;
       const charges=prompt('Juros/encargos efetivamente liquidados (R$)',(Number(x.remaining_charges)/100).toFixed(2));if(charges===null)return;
       const settledOn=prompt('Data real (AAAA-MM-DD)',localDate());if(!settledOn)return;
       const principalCents=number(principal),chargesCents=number(charges);if(principalCents===null||chargesCents===null)return show('Valores inválidos.',true);
       try{await treasuryWrite('treasury_settle',{obligationId:x.id,principalCents,chargesCents,settledOn},'settle:'+x.id);await refreshTreasury();}catch(e){show(e.message,true);}
      },'soft'));
      a.append(button('Corrigir registro sem baixas',async()=>{if(treasuryCompany()!==company||S.actor!==actor)return;const reason=prompt('Motivo da correção; nenhum dinheiro será movimentado:');if(!reason||reason.trim().length<3)return;try{await run('treasury_void',{id:x.id,reason});await refreshTreasury();}catch(e){show(e.message,true);}},'soft'));
     }
    }
    root.append(a);
   }
   $('#treasuryStatus').textContent=d.totalRecords>d.rows.length?'Exibindo até 300 registros; totais consideram todos.':d.rows.length?'':'Nenhuma obrigação registrada para este CNPJ.';
  }catch(e){if(epoch===treasuryEpoch&&S.actor===actor){clearTreasury();$('#treasuryStatus').textContent=e.message;}}
 }
 function setupTreasury(){
  $('#treasuryRefresh').addEventListener('click',()=>void refreshTreasury());
  $('#treasuryCnpj').addEventListener('input',()=>{treasuryEpoch++;clearTreasury();});
  for(const [selector,action,make] of [
   ['#treasuryForm','treasury_save',f=>({kind:f.kind.value,counterparty:f.counterparty.value,description:f.description.value,contractRef:f.contractRef.value,dueOn:f.dueOn.value,principalCents:number(f.principal.value),chargesCents:number(f.charges.value)})],
   ['#treasuryBalance','treasury_snapshot',f=>{const raw=f.amount.value.trim(),negative=raw.startsWith('-'),n=number(negative?raw.slice(1):raw);return {amountCents:n===null?null:(negative?-n:n),reserveCents:number(f.reserve.value)};}]
  ]){
   const form=$(selector);form.addEventListener('submit',async e=>{
    e.preventDefault();if(S.demo)return show('Demonstração: nenhuma movimentação registrada.',true);
    const company=treasuryCompany(),body={cnpj:company,...make(form.elements)},b=form.querySelector('button[type=submit]');
    if(company.length!==14||Object.values(body).some(v=>v===null))return show('Confira CNPJ e valores.',true);
    if(action==='treasury_snapshot'&&!confirm('Confirma que o saldo informado já considera todos os movimentos realizados?'))return;
    b.disabled=true;
    try{await treasuryWrite(action,body);form.reset();await refreshTreasury();show('Registro salvo.');}catch(e){show(e.message,true);}finally{b.disabled=false;}
   });
  }
 }

 async function boot(){
  setupPurchases();setupCosts();setupTreasury();
  $('#holidayAdd').addEventListener('click',()=>holidayRow());
  $('#hoursForm').addEventListener('submit',async e=>{
   e.preventDefault();if(!hoursLoaded||S.demo||!['admin','manager'].includes(S.actor?.role))return;
   const f=e.currentTarget.elements,weekly={};for(let d=0;d<7;d++)weekly[d]=f['day'+d].value.trim().split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const [start,end]=x.split('-').map(v=>v.trim());return {start,end};});
   const special={};for(const row of document.querySelectorAll('#holidayRows .holiday-row')){const mode=row.querySelector('.holiday-choice').value;if(mode==='normal')continue;const date=row.querySelector('.holiday-date').value;if(!date||Object.hasOwn(special,date)){$('#hoursStatus').textContent='Informe datas especiais únicas.';return;}special[date]=mode==='closed'?[]:row.querySelector('.holiday-windows').value.split(';').map(x=>x.trim()).filter(Boolean).map(x=>{const [start,end]=x.split('-').map(v=>v.trim());return {start,end};});}
   if(!confirm('Salvar a agenda e alterar a disponibilidade dos pedidos online?'))return;
   const b=$('#hoursSave');b.disabled=true;
   try{await run('store_operations_save',{revision:hoursRevision,weeklySchedule:weekly,holidayExceptions:special,acceptingOrders:f.acceptingOrders.checked,manualState:f.manualState.value,overrideMinutes:Number(f.overrideMinutes.value)});await refreshHours();show('Horários salvos.');}catch(e){$('#hoursStatus').textContent=e.message;b.disabled=false;}
  });
  $('#adReset').addEventListener('click',resetAd);
  $('#adForm').addEventListener('submit',async e=>{
   e.preventDefault();if(S.demo||!['admin','manager'].includes(S.actor?.role))return;
   const f=e.currentTarget.elements,btn=$('#adSave');btn.disabled=true;
   const b=Object.fromEntries(['slot','advertiser','contact','contractRef','startsOn','endsOn','dueOn','state','headline','description','destination','mediaPath','seconds','notes'].map(k=>[k,f[k].value]));
   Object.assign(b,{amountCents:Math.round(Number(f.amount.value)*100),paidCents:Math.round(Number(f.paid.value)*100),showTV:f.showTV.checked,showCheckout:f.showCheckout.checked,...(adEdit||{})});
   try{if(b.state==='active'&&!confirm('Ativar este contrato e publicar a publicidade durante a vigência?'))return;await run('ad_contract_save',b);resetAd();await refreshAds();$('#adStatus').textContent='Contrato salvo.';}catch(e){$('#adStatus').textContent=e.message;}finally{btn.disabled=false;}
  });
  $('#annualYear').addEventListener('change',refreshAnnual);
  if(!S.demo)setInterval(()=>{if(S.tab==='ranking'&&!document.hidden)void refreshAnnual();},300000);
  const cf=$('#comandaForm');
  function resetCpfLookup(){
   cf.elements.name.value='';cf.elements.phone.value='';cf.elements.name.required=false;cf.elements.phone.required=false;
   $('#comandaRegister').hidden=true;cf.elements.confirmExisting.checked=false;cf.elements.confirmIdentity.checked=false;$('#comandaConfirmIdentity').hidden=true;
   $('#comandaIdentity').textContent='Consulte o CPF para identificar o cliente.';$('#comandaOpen').disabled=true;
   cf.dataset.identified='';cf.dataset.ready='';
  }
  cf.elements.cpf.addEventListener('input',resetCpfLookup);
  $('#comandaFind').addEventListener('click',async()=>{
   const input=cf.elements.cpf,typed=input.value;resetCpfLookup();
   if(!typed.trim())return show('Informe o CPF do cliente.',true);
   try{
    const d=await run('comanda_customer',{cpf:typed});if(input.value!==typed)return;
    const x=d.customer;
    if(d.clubIdentity){
     if(!x){$('#comandaIdentity').textContent='Conta com CPF não localizada. Continue pelo atendimento habitual sem ranking ou oriente o cliente a criar conta.';return;}
     if(x.tab_id)cf.elements.table.value=x.table_number??'';
     $('#comandaConfirmIdentity').hidden=false;$('#comandaIdentity').textContent='Conta localizada: '+x.customer_name+' · CPF final '+x.cpf_suffix;cf.dataset.ready='yes';$('#comandaOpen').disabled=false;return;
    }
    if(x?.tab_id){cf.reset();resetCpfLookup();await addComandaOrder({id:x.tab_id,customer_name:x.customer_name,table_number:x.table_number,cpf_suffix:x.cpf_suffix});return;}
    if(x){cf.dataset.identified='yes';$('#comandaIdentity').textContent='Cliente localizado: '+x.customer_name+' · CPF final '+x.cpf_suffix;}
    else{$('#comandaRegister').hidden=false;cf.elements.name.required=true;cf.elements.phone.required=true;$('#comandaIdentity').textContent='Primeira visita identificada por CPF. Complete o cadastro.';}
    cf.dataset.ready='yes';$('#comandaOpen').disabled=false;
   }catch(e){show(e.message,true);}
  });
  cf.addEventListener('submit',async e=>{
   e.preventDefault();if(cf.dataset.ready!=='yes')return show('Consulte o CPF primeiro.',true);
   $('#comandaOpen').disabled=true;
   try{
    const d=await run('comanda_open',{cpf:cf.elements.cpf.value,table:cf.elements.table.value,name:cf.elements.name.value,phone:cf.elements.phone.value,confirmExisting:cf.elements.confirmExisting.checked,confirmIdentity:cf.elements.confirmIdentity.checked});
    cf.reset();resetCpfLookup();await refreshComandas();show('Comanda aberta.');await addComandaOrder(d.tab);
   }catch(err){show(err.message,true);$('#comandaOpen').disabled=false;}
  });
  $('#biFullscreen').addEventListener('click',toggleBiTV);
  $('#biPrivacy').addEventListener('click',()=>{biPrivate=!biPrivate;$('#biPrivacy').setAttribute('aria-pressed',String(biPrivate));$('#biPrivacy').textContent=biPrivate?'Mostrar valores':'Ocultar valores';if(biData)drawBI(biData);});
  document.addEventListener('fullscreenchange',()=>{if(!document.fullscreenElement&&document.body.classList.contains('bi-tv'))exitBiTV();});
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&S.tab==='bi')void refreshBI();});
  if(!S.demo)setInterval(()=>{if(S.tab==='bi')void refreshBI();},30000);
  $('#reportForm').addEventListener('submit',e=>{e.preventDefault();void refreshReports();});
  $('#reportExport').addEventListener('click',exportReports);
  setInterval(()=>{if(S.actor&&!S.demo&&!S.data?.operational&&!S.data?.lite&&!document.hidden)void refreshAfterSales();},60000);
  // Poll only active operational screens; never reset an open dialog or search.
  if(!S.demo)setInterval(()=>{
   if(!S.actor||document.hidden||document.querySelector('dialog[open]'))return;
   if(S.data?.operational||['kitchen','courier'].includes(S.tab))void reload();
   else if(S.tab==='orders'&&!$('#orderSearch').value&&!$('#orderStatusFilter').value&&document.activeElement!==$('#orderSearch'))void reload();
  },30000);
  document.addEventListener('visibilitychange',()=>{if(!document.hidden&&!S.data?.lite)void refreshAfterSales();});
  for(const b of document.querySelectorAll('[data-close]'))b.addEventListener('click',()=>closeDialog(b.dataset.close));
  const nav=$('#navigation');
  const picker=document.createElement('select');
  picker.id='mobileSection';
  picker.setAttribute('aria-label','Ir para uma seção');
  function syncSections(){
   const buttons=[...nav.querySelectorAll('button[data-tab]:not([hidden])')];
   picker.replaceChildren(...buttons.map(button=>{
    const label=[...button.childNodes].filter(n=>n.nodeType===3).map(n=>n.textContent.trim()).join(' ').trim();
    return new Option(label||button.textContent.trim(),button.dataset.tab);
   }));
   picker.value=S.tab;
   if(picker.hidden!==!buttons.length)picker.hidden=!buttons.length;
  }
  picker.addEventListener('change',()=>{showTab(picker.value);picker.value=S.tab;});
  nav.prepend(picker);
  syncSections();
  new MutationObserver(syncSections).observe(nav,{subtree:true,attributes:true,attributeFilter:['hidden','class']});
  $('#navigation').addEventListener('click',e=>{const b=e.target.closest('[data-tab]');if(b)showTab(b.dataset.tab);});
  $('#refresh').addEventListener('click',async()=>{await reload();if(S.tab==='catalog')await ensureCatalog(true);});
  $('#orderSearch').addEventListener('input',()=>{
    if(S.demo)return renderOrders();
    clearTimeout(S.orderSearchTimer);
    S.orderSearchTimer=setTimeout(()=>lookupOrders(),450);
  });
  $('#orderStatusFilter').addEventListener('change',()=>lookupOrders());
  $('#orderChannelFilter').addEventListener('change',()=>lookupOrders());
  $('#moreOrders').addEventListener('click',()=>lookupOrders(true));
  $('#clientSearch').addEventListener('input',()=>{
    clearTimeout(S.searchTimer);
    if(S.demo)return renderCustomers();
    S.searchTimer=setTimeout(async()=>{
      if(S.tab!=='customers')return;
      try{
        const term=$('#clientSearch').value.trim();
        const result=await request('/api/backoffice?action=customers&term='+encodeURIComponent(term));
        S.data.customers=result.customers;
        renderCustomers();
      }catch(e){show(e.message,true);}
    },450);
  });
  $('#accountSearchBtn').addEventListener('click',async()=>{
   if(!S.data?.lite||S.demo)return;
   const root=$('#accountSearchResults');clear(root);clear($('#accountHistory'));
   try{const d=await run('account_search',{term:$('#accountSearchInput').value});$('#accountSearchInput').value='';
    for(const c of d.accounts){const row=el('div',null,'form-card');row.append(el('strong',c.name||'Cadastro incompleto'),el('p',(c.phone||'—')+' · CPF final '+c.cpf_last2+' · '+c.orders+' pedidos'));
     // PanqueCoins participation is determined by the linked CPF; phone confirmation is not required.
     row.append(button('Histórico',async()=>{const target=$('#accountHistory');clear(target);try{const h=await request('/api/backoffice?action=account_history&subject='+encodeURIComponent(c.subject));if(!h.orders.length)target.append(el('p','Nenhum pedido vinculado.'));for(const o of h.orders){const r=el('div',null,'form-card');r.append(el('strong','#'+o.ref_code+' · '+(label[o.status]||o.status)),el('p',time(o.created_at)+' · '+money(o.subtotal_cents+(o.delivery_fee_cents||0))),el('p',(o.items||[]).map(i=>i.quantity+'× '+i.product).join(' · ')));target.append(r);}}catch(e){show(e.message,true);}}));root.append(row);
    }if(!d.accounts.length)root.append(el('p','Nenhuma conta encontrada.'));
   }catch(e){show(e.message,true);}
  });
  $('#deliveryMapBtn').addEventListener('click',async()=>{
   if(!S.data?.lite||S.demo)return;
   const root=$('#deliveryMapResult');clear(root);
   try{
    const d=await request('/api/backoffice?action=delivery_map'),points=d.points||[],gps=points.filter(p=>p.location);
    if(gps.length){
     const ns='http://www.w3.org/2000/svg',svg=document.createElementNS(ns,'svg');svg.setAttribute('viewBox','0 0 768 768');svg.setAttribute('role','img');svg.setAttribute('aria-label','Mapa regional de entregas com GPS autorizado');svg.classList.add('delivery-plot');
     // Fixed public region, independent of customer coordinates. Never geocode or send individual pins to the tile provider.
     const zoom=12,n=2**zoom,project=(lat,lon)=>{const r=Math.max(-85,Math.min(85,lat))*Math.PI/180;return [(lon+180)/360*n,(1-Math.asinh(Math.tan(r))/Math.PI)/2*n];};
     const center=project(-29.65,-50.98),x0=Math.floor(center[0])-1,y0=Math.floor(center[1])-1;
     const tiles=document.createElementNS(ns,'g'),markers=document.createElementNS(ns,'g');svg.append(tiles,markers);
     let shown=0;for(const p of gps){const xy=project(p.location.latitude,p.location.longitude),x=(xy[0]-x0)*256,y=(xy[1]-y0)*256;if(x<0||x>768||y<0||y>768)continue;shown++;const circle=document.createElementNS(ns,'circle');circle.setAttribute('cx',String(x));circle.setAttribute('cy',String(y));circle.setAttribute('r','5');circle.setAttribute('fill','#681b30');circle.setAttribute('stroke','#ffffff');circle.setAttribute('stroke-width','1.5');const title=document.createElementNS(ns,'title');title.textContent='#'+p.ref;circle.append(title);markers.append(circle);}
     const toggle=button('Carregar mapa-base OpenStreetMap',()=>{
      if(tiles.childNodes.length)return;
      for(let x=0;x<3;x++)for(let y=0;y<3;y++){const img=document.createElementNS(ns,'image');img.setAttribute('x',String(x*256));img.setAttribute('y',String(y*256));img.setAttribute('width','256');img.setAttribute('height','256');img.setAttribute('href','https://tile.openstreetmap.org/'+zoom+'/'+(x0+x)+'/'+(y0+y)+'.png');tiles.append(img);}
      toggle.disabled=true;toggle.textContent='Mapa-base solicitado';
     });
     const credit=el('a','© OpenStreetMap contributors');credit.href='https://www.openstreetmap.org/copyright';credit.target='_blank';credit.rel='noopener noreferrer';
     root.append(el('p',shown+' de '+gps.length+' pontos na região. Fora da área, consulte a lista.'),el('p','O mapa-base é opcional: o provedor recebe apenas solicitações de uma região fixa e o IP do navegador, não os pontos dos clientes.'),toggle,svg,credit);
    }
    for(const p of points){const row=el('p','#'+p.ref+' · '+p.address+' ');const link=el('a','Abrir no mapa');link.href='https://www.google.com/maps/search/?api=1&query='+encodeURIComponent(p.location?p.location.latitude+','+p.location.longitude:p.address);link.target='_blank';link.rel='noopener noreferrer';row.append(link);root.append(row);}
    if(!points.length)root.append(el('p','Nenhuma entrega registrada.'));
   }catch(e){show(e.message,true);}
  });
  $('#catalogSearch').addEventListener('input',renderCatalog);
  $('#newCustomer').addEventListener('click',()=>openCustomer(null));
  $('#newOrder').addEventListener('click',async()=>{
    resetComandaManual();
    await ensureCatalog();
    if(!S.data?.catalog?.catalog)return show('Catálogo indisponível.',true);
    $('#manualForm').reset();await fillManual();updateManualType();openDialog('manualDialog');
  });
  $('#manualForm').elements.type.addEventListener('change',updateManualType);
  $('#manualCity').addEventListener('change',fillNeighborhood);
  $('#manualCategory').addEventListener('change',fillProduct);
  $('#manualProduct').addEventListener('change',fillVariant);
  $('#countedCash').addEventListener('input',updateDifference);
  $('#asaasHistoryRefresh').addEventListener('click',refreshAsaasHistory);
  $('#asaasHistory').addEventListener('toggle',()=>{if($('#asaasHistory').open)refreshAsaasHistory();});
  $('#asaasScenario').addEventListener('change',()=>refreshAsaas());
  $('#asaasSandboxResolve').addEventListener('click',async()=>{
   const b=$('#asaasSandboxResolve'),reference=b.dataset.reference;
   if(!reference)return;
   const typed=prompt('Verifique primeiro no painel oficial do Asaas Sandbox que NÃO existe checkout para a referência '+reference+
    '. Para confirmar a ausência e liberar novo teste, digite exatamente a referência:');
   if(typed!==reference)return show('Reconciliação cancelada. Nenhum registro alterado.',true);
   b.disabled=true;
   try{
    await request('/api/asaas-sandbox',{action:'confirm_absent_sandbox_checkout',
     recordId:b.dataset.id,confirmation:'CONFIRMO_AUSENCIA_NO_ASAAS'});
    $('#asaasSandboxLink').textContent='Tentativa anterior revisada pela gestão; nenhuma cobrança real registrada.';
    show('Revisão registrada. Confira novamente a conexão Asaas antes de um novo checkout.');
   }catch(e){show(e.message,true);}
   finally{b.disabled=false;await refreshAsaas();}
  });
  $('#asaasSandboxProbe').addEventListener('click',async()=>{
   const b=$('#asaasSandboxProbe');b.disabled=true;
   const status=$('#asaasSandboxProbeStatus');status.textContent='Verificando conexão sem gerar cobrança...';
   try{
    const result=await request('/api/asaas-sandbox',{action:'check_sandbox_connection'});
    status.textContent=result.connected?'✅ Chave Sandbox aceita (HTTP '+result.httpStatus+').':
     '⚠️ Falha na conexão Sandbox ('+(result.httpStatus?'HTTP '+result.httpStatus:'rede')+
     ', código '+result.providerCode+'). Verifique sua API Key e as restrições da conta.';
   }catch(e){status.textContent='⚠️ Falha no teste de conexão: '+e.message;}
   finally{b.disabled=false;}
  });
  $('#asaasSandboxCreate').addEventListener('click',async()=>{
   const b=$('#asaasSandboxCreate');b.disabled=true;
   try{
    const scenario=$('#asaasScenario').value;
    const label={pix:'Pix',credit_card:'cartão de crédito',both:'Pix ou cartão'}[scenario];
    if(!label||!confirm('Criar checkout FICTÍCIO de R$ 5,00 ('+label+') no Asaas Sandbox?'))return;
    const result=await request('/api/asaas-sandbox',{action:'create_sandbox_checkout',scenario});
    const a=el('a','🔗 ABRIR CHECKOUT PIX/CARTÃO NO ASAAS');a.href=result.link;
    a.target='_blank';a.rel='noopener noreferrer';
    $('#asaasSandboxLink').replaceChildren(a);
    show('Checkout fictício criado. Toque no link destacado para abrir a página do Asaas.');
   }catch(e){
    $('#asaasSandboxLink').textContent='⚠️ '+e.message;
    show(e.message,true);
   }
   finally{await refreshAsaas();}
  });
  $('#customerForm').addEventListener('submit',async e=>{
   e.preventDefault();
   await mutate('customer_save',{id:$('#customerId').value||null,name:$('#customerName').value,
    phone:$('#customerPhone').value,notes:$('#customerNotes').value},'Cliente salvo.');
  });
  $('#priceForm').addEventListener('submit',async e=>{
   e.preventDefault();const cents=number($('#newPrice').value);
   if(cents===null||cents===0)return show('Informe um preço válido.',true);
   if(!confirm('Alterar o preço para '+money(cents)+'?'))return;
   await mutate('catalog_price',{category:$('#priceCategory').value,product:$('#priceProduct').value,
    variant:$('#priceVariant').value,priceCents:cents,revision:S.data.catalog.revision},'Preço atualizado.');
  });
  $('#cashForm').addEventListener('submit',async e=>{
   e.preventDefault();const counted=number($('#countedCash').value);
   if(counted===null)return show('Informe o dinheiro contado.',true);
   if(!confirm('Confirmar o fechamento de '+S.data.today+'? Esta ação é definitiva.'))return;
   await mutate('cash_close',{date:S.data.today,countedCashCents:counted,notes:$('#cashNotes').value},'Caixa fechado.');
  });
  $('#manualForm').addEventListener('submit',async e=>{
   e.preventDefault();const f=e.currentTarget,catId=$('#manualCategory').value;
   const item=S.data.catalog.catalog.categorias.find(x=>x.id===catId)?.itens.find(x=>x.nome===$('#manualProduct').value);
   const variant=$('#manualVariant').selectedOptions[0],quantity=Number($('#manualQuantity').value);
   if(!item||!variant||!Number.isInteger(quantity)||quantity<1||quantity>20)return show('Confira os itens.',true);
   const type=f.elements.type.value;
   const fulfillment=type==='delivery'?{type,city:$('#manualCity').value,neighborhood:$('#manualNeighborhood').value,
    street:$('#manualStreet').value,number:$('#manualNumber').value,complement:$('#manualComplement').value,reference:''}:
    type==='table'?{type,table:f.elements.table.value}:{type:'pickup'};
   const line={category:catId,product:item.nome,option:variant.value==='preco'?'Único':variant.value.startsWith('size:')?variant.value.slice(5):variant.value.slice(5),
    quantity,note:'',flavors:[],freeExtras:[],paidExtras:[],cents:parseMobilePrice(variant.dataset.price)};
   await mutate('manual_order',{name:f.elements.name.value,phone:f.elements.phone.value,...(S.comandaId?{comandaId:S.comandaId}:{}),
    fulfillment,lines:[line],note:$('#manualNote').value},'Pedido manual criado.');
  });
  $('#logout').addEventListener('click',async()=>{
   if(!S.demo)try{await run('logout',{});}catch{}
   location.href='/backoffice/';
  });
  const otpForm=$('#otpForm'),passwordForm=$('#loginForm');
  $('#useEmailCode').addEventListener('click',()=>{
   passwordForm.hidden=true;otpForm.hidden=false;$('#useEmailCode').hidden=true;
   $('#usePassword').hidden=false;$('#loginError').textContent='';
   $('#otpEmail').value=$('#email').value;$('#otpEmail').focus();
  });
  $('#usePassword').addEventListener('click',()=>{
   otpForm.hidden=true;passwordForm.hidden=false;$('#useEmailCode').hidden=false;
   $('#usePassword').hidden=true;$('#loginError').textContent='';
   $('#email').value=$('#otpEmail').value;$('#email').focus();
  });
  $('#sendOtp').addEventListener('click',async()=>{
   $('#loginError').textContent='';
   if(!$('#otpEmail').checkValidity())return $('#otpEmail').reportValidity();
   const btn=$('#sendOtp');btn.disabled=true;
   try{
    await run('request_otp',{email:$('#otpEmail').value.trim()});
    $('#otpInstruction').textContent='Se o e-mail estiver autorizado, enviaremos um código temporário. Confira a caixa de entrada e o spam. Um novo envio poderá ser solicitado após o intervalo de segurança.';
    $('#otpCode').disabled=false;$('#otpCodeWrap').hidden=false;$('#verifyOtp').hidden=false;$('#otpCode').focus();
   }catch(err){$('#loginError').textContent=err.message;}
   finally{btn.disabled=false;}
  });
  otpForm.addEventListener('submit',async e=>{
   e.preventDefault();$('#loginError').textContent='';
   if(!otpForm.reportValidity())return;
   const btn=$('#verifyOtp');btn.disabled=true;
   try{
    const result=await run('login_otp',{email:$('#otpEmail').value.trim(),otp:$('#otpCode').value.trim()});
    S.actor=result.actor;$('#loginScreen').hidden=true;$('#appShell').hidden=false;await reload();
    $('#otpCode').value='';
   }catch(err){$('#loginError').textContent=err.message;}
   finally{btn.disabled=false;}
  });
  $('#loginForm').addEventListener('submit',async e=>{
   e.preventDefault();$('#loginError').textContent='';
   try{const response=await run('login',{email:$('#email').value,password:$('#password').value});
    S.actor=response.actor;$('#loginScreen').hidden=true;$('#appShell').hidden=false;await reload();
   }catch(err){$('#loginError').textContent=err.message;}
  });
  if(S.demo){
   S.data=sample(null);
   S.actor={role:'manager',email:'demonstracao@exemplo.invalid'};$('#loginScreen').hidden=true;$('#appShell').hidden=false;
   $('#demoRibbon').hidden=false;render();return;
  }
  // Uma única consulta quando existe sessão: dashboard já autentica e retorna o ator.
  try{
   const next=await request('/api/backoffice?action=dashboard');
   S.actor=next.actor;S.data=next;S.moreOrders=next.orders.length>=80;
   $('#loginScreen').hidden=true;$('#appShell').hidden=false;render();
  }catch{
   // Sem sessão, diferencia a ausência de configuração sem atrasar o painel autenticado.
   try{const status=await request('/api/backoffice?action=status');
    if(!status.enabled){$('#setupNotice').hidden=false;$('#loginForm').querySelector('button[type=submit]').disabled=true;$('#useEmailCode').disabled=true;}
   }catch{/* A tela de login permanece visível. */}
  }
 }
 boot().catch(err=>{$('#loginError').textContent='Não foi possível iniciar o painel: '+err.message;});
})();
