'use strict';
const auth=require('./backoffice-neon-auth');
const pairing=require('./telegram-pairing');
module.exports=async(req,res)=>{
 res.setHeader('Cache-Control','private, no-store, max-age=0');
 res.setHeader('X-Content-Type-Options','nosniff');
 if(!['GET','POST'].includes(req.method))return res.status(405).json({error:'Método inválido.'});
 try{
  if(req.method==='POST')auth.originGuard(req);
  const actor=await auth.actor(req);
  if(req.method==='GET')return res.status(200).json(await pairing.status(actor));
  if(req.body?.action==='clean_qa'&&req.body?.confirmed===true&&process.env.VERCEL_ENV==='production')return res.status(200).json(await require('./telegram-qa').removeQueued());
  if(req.body?.action==='test'&&req.body?.confirmed===true)return res.status(200).json(await require('./telegram-qa').launch(actor));
  if(req.body?.action==='begin')return res.status(200).json(await pairing.begin(actor));
  if(req.body?.action==='revoke'&&req.body?.confirmed===true)return res.status(200).json(await pairing.revoke(actor));
  return res.status(400).json({error:'Ação inválida.'});
 }catch(e){const code=Number.isInteger(e.status)?e.status:503;return res.status(code).json({error:code===503?'Integração temporariamente indisponível.':e.message});}
};
