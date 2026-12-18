'use strict';
const {createHmac}=require('node:crypto');
const ops=require('./operational-orders');
const db=require('./backoffice-neon');

const steps={
 accepted:['preparing','Iniciar preparo'],preparing:['completed','Marcar pronto'],
 completed:['out_for_delivery','Assumir entrega'],out_for_delivery:['delivered','Confirmar entrega']
};
const labels={accepted:'Aceito',preparing:'Em preparo',completed:'Pronto',out_for_delivery:'Em rota',delivered:'Entregue'};

// A chave do rastreio do cliente nunca vai para o teclado.
function key(c,uid,o,action="ver"){
 return createHmac('sha256',c.secret).update(JSON.stringify([action,c.chat,uid,c.users[uid],o])).digest('base64url').slice(0,24);
}
function description(c,o){
 const title='#'+o.ref_code+' · '+labels[o.status];
 if(c.role==='courier')return [title,o.fulfillment.city,o.fulfillment.neighborhood,o.status==='out_for_delivery'?'Use Ver endereço para consultar a sua rota.':'Assuma a entrega para consultar o endereço.'].filter(Boolean).join('\n');
 const list=v=>Array.isArray(v)?v.map(x=>typeof x==='string'?x:x?.name||x?.label||JSON.stringify(x)).join(', '):'';
 const lines=o.items.map(i=>[i.quantity+'× '+i.product,i.option,list(i.flavors),list(i.freeExtras),list(i.paidExtras),i.note].filter(Boolean).join(' · '));
 return [title,o.mode==='table'?'Mesa '+(o.table_name||''):o.mode==='delivery'?'Entrega':'Retirada',...lines,o.note].filter(Boolean).join('\n');
}
// O roteador diário já validou segredo, bot, grupo e remetente.
module.exports=async function queue(req,res,c,call){
 const end=(code=200)=>res.status(code).json({ok:code===200});
 const {message:m,callback_query:q}=req.body;
 const uid=(q?.from||m.from).id;
 const send=(text,rows=[])=>call(c,q?'editMessageText':'sendMessage',{chat_id:c.chat,message_id:q?.message.message_id,text,protect_content:true,reply_markup:{inline_keyboard:rows}});
 let answered=false;
 async function answer(text,show_alert=false){
  if(answered)return;
  answered=true;
  await call(c,'answerCallbackQuery',{callback_query_id:q.id,text,show_alert,cache_time:0}).catch(()=>{});
 }
 const button=(text,callback_data)=>({text,callback_data});
 const home=[button('Atualizar fila','fila:0'),button('Início','dia')];
 try{
  const actor=c.actor;
  if(!actor||actor.id!==c.users[uid]||actor.role!==c.role)return end();
  const page=q?/^fila:([0-9])$/.exec(q.data):['','0'];
  const action=q&&/^(ver|confirmar|endereco):([\w-]{24})$/.exec(q.data);
  if(!page&&!action){await answer('Ação inválida.');return end();}
  const {orders}=await ops.queue(actor,undefined,true);
  if(page){
   const p=Number(page[1]),start=p*8;
   const rows=orders.slice(start,start+8).map(o=>[button('#'+o.ref_code+' · '+(o.blocked==='pix'?'Aguardando Pix':o.blocked?'Falta frete':labels[o.status]),'ver:'+key(c,uid,o))]);
   if(p)rows.push([button('Anterior','fila:'+(p-1))]);
   if(orders.length>start+8)rows.push([button('Próxima','fila:'+(p+1))]);
   if(q)await answer('Fila consultada.');
   await send((c.role==='kitchen'?'Cozinha':'Entregas')+' · '+(orders.length>start?'Selecione um pedido.':'Fila vazia nesta página.'),[...rows,home]);
   return end();
  }
  const o=orders.find(v=>key(c,uid,v,action[1])===action[2]);
  if(!o||!steps[o.status]){await answer('Pedido alterado ou botão de outro operador. Abra /fila.');return end();}
  if(action[1]==='endereco'){
   if(actor.role!=='courier'||o.status!=='out_for_delivery')return end();
   // A resposta é exibida apenas ao entregador autenticado que assumiu esta rota.
   const [row]=await db.run("SELECT fulfillment->>'street' AS street,fulfillment->>'number' AS number,fulfillment->>'complement' AS complement,fulfillment->>'reference' AS reference FROM dp.orders WHERE request_id=$1 AND status='out_for_delivery' AND courier_id=$2 AND EXISTS(SELECT 1 FROM dp.staff WHERE user_id=$2 AND role='courier' AND active)",[o.request_id,actor.id]);
   const address=row?.street&&[row.street,row.number,row.complement,o.fulfillment.neighborhood,o.fulfillment.city,row.reference].filter(Boolean).join(' · ');
   await answer(address&&address.length<=200?address:'Confira o endereço com a pessoa responsável pelos pedidos.',true);
   return end();
  }
  if(o.blocked){await answer(o.blocked==='pix'?'Aguarde a confirmação do Pix em Pedidos.':'Aguarde a definição do frete em Pedidos.');return end();}
  const [next,label]=steps[o.status],text=description(c,o);
  if(text.length>3900||c.role==='kitchen'&&!o.items.length){await answer('Confira o pedido completo pelo painel.');return end();}
  if(action[1]==='ver'){
   await answer('Confira antes de confirmar.');
   const rows=[[button(label,'confirmar:'+key(c,uid,o,'confirmar'))],home];
   if(actor.role==='courier'&&o.status==='out_for_delivery')rows.splice(1,0,[button('Ver endereço','endereco:'+key(c,uid,o,'endereco'))]);
   await send(text,rows);
  }else{
   await ops.transition(actor,{id:o.request_id,next,expected:o.status});
   await answer('Etapa registrada.');
   await send('#'+o.ref_code+' · '+labels[next],[home]);
  }
 }catch(e){
  if(q)await answer(e.status===409?'Pedido alterado ou Pix pendente. Atualize a fila.':'Confira a fila antes de repetir.');
  else return end(503);
 }
 return end();
};
