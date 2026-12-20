'use strict';
const {timingSafeEqual}=require('node:crypto');
const {loadStoreStatus}=require('./store-hours-source');
const {localTime,parseMinutes}=require('./store-hours');
const tz='America/Sao_Paulo';
function authenticate(lhs,secret){
 if(typeof lhs!=='string'||typeof secret!=='string'||!/^[a-f0-9]{64}$/.test(secret))return false;
 const a=Buffer.from(lhs),b=Buffer.from('Bearer '+secret);
 return a.length===b.length&&timingSafeEqual(a,b);
}
function nextCheck(clock,t){
 // Sao Paulo currently uses UTC-3; resolve dates via Intl and never use the visitor's clock.
 const local=localTime(t), edges=[t.getTime()+30*60000];
 const midnight=new Date(local.date+'T00:00:00Z');
 const expiry=Date.parse(clock?.until||'');
 if(expiry>t.getTime())edges.push(expiry);
 for(let ahead=0;ahead<2;ahead++){
  const day=new Date(midnight.getTime()+ahead*86400000), date=day.toISOString().slice(0,10);
  const windows=Object.hasOwn(clock?.exceptions||{},date)?clock.exceptions[date]:clock?.weekly?.[day.getUTCDay()];
  for(const w of Array.isArray(windows)?windows:[]){
   for(const candidate of [parseMinutes(w.start),parseMinutes(w.end)]){
    if(candidate===null)continue;
    const utc=day.getTime()+(candidate+180)*60000;
    // Guard against changed offsets; the fallback is a conservative 30-minute reconciliation.
    const verified=localTime(new Date(utc));
    if(verified.date===date&&verified.minutes===candidate&&utc>t.getTime())edges.push(utc);
   }
  }
  const boundary=day.getTime()+180*60000;
  if(boundary>t.getTime())edges.push(boundary);
 }
 return Math.min(...edges);
}
function handler({load=loadStoreStatus,send=fetch,env=process.env,now=()=>new Date()}={}){
 return async(req,res)=>{
  res.setHeader('Cache-Control','no-store');
  if(!['POST','GET'].includes(req.method))return res.status(405).json({ok:false});
  if(!authenticate(req.headers?.authorization,env.STORE_NOTICE_SECRET))return res.status(401).json({ok:false});
  if(env.VERCEL_ENV!=='production'||!/^-\d+$/.test(env.TELEGRAM_CHAT_ID||'')||!/^\d+:[A-Za-z0-9_-]+$/.test(env.TELEGRAM_BOT_TOKEN||''))return res.status(503).json({ok:false});
  const expected=req.body?.open;
  if(req.method==='POST'&&typeof expected!=='boolean')return res.status(400).json({ok:false});
  try{
   const t=now(),actual=await load(t,{includeNoticeClock:req.method==='GET'});
   if(actual.enabled!==true||actual.unknown||typeof actual.open!=='boolean')return res.status(503).json({ok:false});
   if(req.method==='GET')return res.status(200).json({enabled:true,open:actual.open,nextCheck:nextCheck(actual.noticeClock,t)});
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
module.exports={handler:handler(),createHandler:handler,nextCheck};
