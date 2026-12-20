'use strict';
const {timingSafeEqual}=require('node:crypto');
const {loadStoreStatus}=require('./store-hours-source');
const tz='America/Sao_Paulo';
function authenticate(lhs,secret){
 if(typeof lhs!=='string'||typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))return false;
 const a=Buffer.from(lhs),b=Buffer.from('Bearer '+secret);
 return a.length===b.length&&timingSafeEqual(a,b);
}
function handler({load=loadStoreStatus,send=fetch,env=process.env,now=()=>new Date()}={}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(req.method!=='POST')return res.status(405).json({ok:false});
  if(!authenticate(req.headers?.authorization,env.STORE_NOTICE_SECRET))return res.status(401).json({ok:false});
  if(env.VERCEL_ENV!=='production'||!/^-\d+$/.test(env.TELEGRAM_CHAT_ID||'')||!/^\d+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN||''))return res.status(503).json({ok:false});
  const expected=req.body?.open;
  if(typeof expected!=='boolean')return res.status(400).json({ok:false});
  try{
   const t=now(),actual=await load(t);
   if(actual.enabled!==true||actual.unknown||typeof actual.open!=='boolean')return res.status(503).json({ok:false});
   if(actual.open!==expected)return res.status(409).json({ok:false});
   const time=new Intl.DateTimeFormat('pt-BR',{timeZone:tz,hour:'2-digit',minute:'2-digit',hourCycle:'h23'}).format(t);
   const text=expected?'🟢 Panquecão aberto · '+time+'\nJá estamos aceitando pedidos.':'🔴 Panquecão fechado · '+time+'\nNovos pedidos encerrados.';
   const reply=await send('https://api.telegram.org/bot'+env.TELEGRAM_BOT_TOKEN+'/sendMessage',{
    method:'POST',headers:{'Content-Type':'application/json'},
    body:JSON.stringify({chat_id:env.TELEGRAM_CHAT_ID,text}),signal:AbortSignal.timeout(6500)
   });
   const result=await reply.json();
   return result?.ok===true&&reply.ok&&Number.isSafeInteger(result?.result?.message_id)
    ?res.status(200).json({ok:true}):res.status(502).json({ok:false});
  }catch{return res.status(503).json({ok:false});}
 };
}
module.exports={handler:handler(),createHandler:handler};
