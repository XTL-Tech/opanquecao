'use strict';
const {createHmac,timingSafeEqual}=require('node:crypto');
const db=require('./backoffice-neon');
const ops=require('./operational-orders');
const roles={cozinha:'kitchen',entregas:'courier'};
const steps={
 accepted:['preparing','Iniciar preparo'],preparing:['completed','Marcar pronto'],
 completed:['out_for_delivery','Assumir entrega'],out_for_delivery:['delivered','Confirmar entrega']
};
const labels={accepted:'Aceito',preparing:'Em preparo',completed:'Pronto',out_for_delivery:'Em rota',delivered:'Entregue'};

function config(sector){
 const env=process.env;
 if(typeof sector!=='string'||!Object.hasOwn(roles,sector)||!db.configured()||
    !['production','preview'].includes(env.VERCEL_ENV)||env.TELEGRAM_SECTORS_ENV!==env.VERCEL_ENV)return;
 const prefix='TELEGRAM_'+sector.toUpperCase()+'_';
 const other='TELEGRAM_'+(sector==='cozinha'?'ENTREGAS':'COZINHA')+'_';
 const chat=env[prefix+'CHAT_ID'],token=env[prefix+'BOT_TOKEN'],secret=env[prefix+'WEBHOOK_SECRET'];
 if(!/^-[1-9]\d{1,15}$/.test(chat)||!/^\d+:[\w-]{20,}$/.test(token)||!secret||!/^[\w-]{32,256}$/.test(secret))return;
 const bot=token.split(':')[0];
 for(const p of ['TELEGRAM_',other]){
  if(chat===env[p+'CHAT_ID']||bot===env[p+'BOT_TOKEN']?.split(':')[0]||secret===env[p+'WEBHOOK_SECRET'])return;
 }
 if(secret===require('./telegram-pairing').secret(env.TELEGRAM_BOT_TOKEN))return;
 let users;
 try{users=JSON.parse(env[prefix+'USERS']);}catch{return;}
 if(!users||typeof users!=='object'||Array.isArray(users)||!Object.keys(users).length||
    Object.entries(users).some(([k,v])=>!/^([1-9]\d{0,15})$/.test(k)||typeof v!=='string'||!/^[-\w.:]{1,150}$/.test(v)))return;
 return {role:roles[sector],sector,token,bot,chat,secret,users};
}
async function call(c,method,body){
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/'+method,{
  method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)
 });
 if(!r.ok||!(await r.json()).ok)throw Error('telegram');
}
// A chave do rastreio do cliente nunca vai para o teclado.
function key(c,uid,o,action="ver"){
 return createHmac('sha256',c.secret).update(JSON.stringify([action,c.chat,uid,c.users[uid],o])).digest('base64url').slice(0,24);
}
function description(c,o){
 const title='#'+o.ref_code+' · '+labels[o.status];
 if(c.role==='courier')return [title,o.fulfillment.city,o.fulfillment.neighborhood,'Consulte o endereço no painel de entregas.'].filter(Boolean).join('\n');
 const list=v=>Array.isArray(v)?v.map(x=>typeof x==='string'?x:x?.name||x?.label||JSON.stringify(x)).join(', '):'';
 const lines=o.items.map(i=>[i.quantity+'× '+i.product,i.option,list(i.flavors),list(i.freeExtras),list(i.paidExtras),i.note].filter(Boolean).join(' · '));
 return [title,o.mode==='table'?'Mesa '+(o.table_name||''):o.mode==='delivery'?'Entrega':'Retirada',...lines,o.note].filter(Boolean).join('\n');
}
module.exports=async function handler(req,res,shared){
 res.setHeader('Cache-Control','no-store');
 const end=(code=200)=>res.status(code).json({ok:code===200});
 if(req.method!=='POST')return end(405);
 const c=shared||config(req.query?.sector);
 if(!c)return end(503);
 const header=req.headers?.['x-telegram-bot-api-secret-token'];
 if(typeof header!=='string'||Buffer.byteLength(header)!==c.secret.length||!timingSafeEqual(Buffer.from(header),Buffer.from(c.secret)))return end(403);
 const {message:m,callback_query:q}=req.body||{};
 const msg=q?.message||m,from=q?.from||m?.from,uid=from?.id;
 if((m&&q)||String(msg?.chat?.id)!==c.chat||!['group','supergroup'].includes(msg.chat.type)||
    !Number.isSafeInteger(msg.message_id)||m?.sender_chat||from?.is_bot!==false||!Number.isSafeInteger(uid)||!Object.hasOwn(c.users,uid))return end();
 if(q&&(typeof q.id!=='string'||!q.id||q.id.length>128||String(msg.from?.id)!==c.bot||msg.from?.is_bot!==true||typeof q.data!=='string'))return end();
 if(m&&!/^\/(menu|fila|start|cozinha|entregas)(?:@\w+)?\s*$/.test(m.text||''))return end();
 const send=(text,rows=[])=>call(c,q?'editMessageText':'sendMessage',{chat_id:c.chat,message_id:q?msg.message_id:undefined,text,reply_markup:{inline_keyboard:rows}});
 let answered=false;
 async function answer(text){
  if(answered)return;
  answered=true;
  await call(c,'answerCallbackQuery',{callback_query_id:q.id,text}).catch(()=>{});
 }
 const button=(text,callback_data)=>({text,callback_data});
 const home=[button('Atualizar fila','fila:0')];
 try{
  const id=c.users[uid],staff=await db.staff(id);
  if(!staff?.active||staff.role!==c.role){if(q)await answer('Acesso indisponível.');return end();}
  const actor={id,role:c.role};
  const page=q?/^fila:([0-9])$/.exec(q.data):['','0'];
  const action=q&&/^(ver|confirmar):([\w-]{24})$/.exec(q.data);
  if(!page&&!action){await answer('Ação inválida.');return end();}
  const {orders}=await ops.queue(actor,undefined,true);
  if(page){
   const p=Number(page[1]),start=p*8;
   const rows=orders.slice(start,start+8).map(o=>[button('#'+o.ref_code+' · '+labels[o.status],'ver:'+key(c,uid,o))]);
   if(p)rows.push([button('Anterior','fila:'+(p-1))]);
   if(orders.length>start+8)rows.push([button('Próxima','fila:'+(p+1))]);
   if(q)await answer('Fila consultada.');
   await send((c.role==='kitchen'?'Cozinha':'Entregas')+' · '+(orders.length>start?'Selecione um pedido.':'Fila vazia nesta página.'),[...rows,home]);
   return end();
  }
  const o=orders.find(v=>key(c,uid,v,action[1])===action[2]);
  if(!o||!steps[o.status]){await answer('Pedido alterado ou botão de outro operador. Abra /fila.');return end();}
  const [next,label]=steps[o.status],text=description(c,o);
  if(text.length>3900||c.role==='kitchen'&&!o.items.length){await answer('Confira o pedido completo pelo painel.');return end();}
  if(action[1]==='ver'){
   await answer('Confira antes de confirmar.');
   await send(text,[[button(label,'confirmar:'+key(c,uid,o,'confirmar'))],home]);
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
