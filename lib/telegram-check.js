'use strict';
const daily=require('./telegram-daily');
const db=require('./backoffice-neon');
const {cronAuthorized}=require('./telegram-cash');
const known={pedidos:'DiskPanquecaoPedidosBot',gestao:'DiskPanquecaoGestaoBot',treinamento:'DiskPanquecaoTreinamentoBot'};
const normalize=x=>String(x||'').normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
const production=()=>process.env.VERCEL_ENV==='production';
function identity(route,username){
 if(!username)return false;
 if(production())return normalize(username)===normalize(known[route]);
 const expected=process.env['TELEGRAM_PREVIEW_'+route.toUpperCase()+'_USERNAME'];
 return !!expected&&normalize(username)===normalize(expected)&&!Object.values(known).some(x=>normalize(x)===normalize(username));
}
function webhook(route,info){
 if(!info?.url)return 'ausente';
 const runtime=require('./edge-runtime');
 const host=runtime.edge()?new URL(runtime.origin()).host:production()?'opanquecao.vercel.app':process.env.VERCEL_URL;
 const suffix=route==='pedidos'?'':'?bot='+route;
 if(!host||info.url!=='https://'+host+'/api/telegram-approval'+suffix)return 'outro_destino';
 if(info.allowed_updates?.length&&!['message','callback_query'].every(x=>info.allowed_updates.includes(x)))return 'eventos_incompletos';
 return 'configurado';
}
async function verifyGroup(c){
 if(!c)return {ok:false,reason:'configuracao'};
 try{
  const [chat,member,staff]=await Promise.all([
   daily.call(c,'getChat',{chat_id:c.chat}),
   daily.call(c,'getChatMember',{chat_id:c.chat,user_id:Number(c.bot)}),
   db.run('SELECT user_id,role FROM dp.staff WHERE active AND user_id=ANY($1::text[])',[Object.values(c.users)])
  ]);
  const group=['supergroup','group'].includes(chat.type)&&String(chat.id)===c.chat&&
   normalize(chat.title).split(/[^a-z0-9]+/).includes(c.area);
  const admin=member.status==='administrator'&&String(member.user?.id)===c.bot&&member.can_pin_messages===true;
  const operators=staff.filter(s=>daily.permits(c.area,s.role)).length;
  const mapped=staff.length===Object.keys(c.users).length&&staff.every(s=>daily.permits(c.area,s.role)||
   (['producao','logistica'].includes(c.area)&&['manager','admin'].includes(s.role)));
  const manager=staff.some(s=>['admin','manager'].includes(s.role));
  const canOperate=operators>0&&mapped&&(c.area!=='pedidos'||manager);
  return {ok:group&&admin&&canOperate,group,admin,operators,mapped,manager};
 }catch{return {ok:false,reason:'consulta'};}
}
async function verifyBot(route,areas){
 const cfg=areas.map(daily.config);
 const c=cfg.find(Boolean);
 if(!c)return {ok:false,reason:'configuracao'};
 try{
  const [me,info]=await Promise.all([daily.call(c,'getMe',{}),daily.call(c,'getWebhookInfo',{})]);
  if(!me?.is_bot||String(me.id)!==c.bot||!identity(route,me.username))return {ok:false,reason:'identidade'};
  const destination=webhook(route,info);
  const groups=Object.fromEntries(await Promise.all(areas.map(async(area,i)=>[area,await verifyGroup(cfg[i])])));
  return {ok:destination==='configurado'&&Object.values(groups).every(g=>g.ok),webhook:destination,
   pending:Number(info.pending_update_count||0),lastError:!!info.last_error_date,groups};
 }catch{return {ok:false,reason:'consulta'};}
}
// Diagnóstico de leitura. Não registra, substitui nem remove webhooks.
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'||!cronAuthorized(req))return res.status(401).json({ok:false});
 if(!db.configured()||!['preview','production'].includes(process.env.VERCEL_ENV)||
    process.env.TELEGRAM_DAILY_ENV!==process.env.VERCEL_ENV)return res.status(503).json({ok:false,reason:'ambiente'});
 try{
  await db.run('SELECT 1 FROM dp.telegram_updates,dp.telegram_boards,dp.telegram_reminders,dp.reporting_orders LIMIT 0');
  await require('./telegram-boards').snapshot();
  const bots=Object.fromEntries(await Promise.all(Object.entries(daily.routes).map(async([k,a])=>[k,await verifyBot(k,a)])));
  const approval=!production()||process.env.TELEGRAM_APPROVAL_ENABLED==='true';
  const ok=approval&&Object.values(bots).every(b=>b.ok);
  return res.status(ok?200:503).json({ok,approval,bots});
 }catch{return res.status(503).json({ok:false,reason:'banco'});}
};
