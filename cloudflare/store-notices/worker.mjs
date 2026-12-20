const STORE='https://opanquecao.com.br/api/store-status';
const NOTICE='https://opanquecao.com.br/api/telegram-approval?store_notice=1';

export function knownState(result){
 return result?.enabled===true&&result.unknown!==true&&result.simulated!==true&&typeof result.open==='boolean' ? result.open : null;
}
export class StoreNotices {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async fetch(){
  if(!/^[a-f0-9]{64}$/.test(this.env.STORE_NOTICE_SECRET||''))return new Response(null,{status:503});
  // The only caller is the private Durable Object binding from the cron handler.
  // Serialize the observation, claim and send. Claim first and don't retry ambiguous delivery.
  return this.ctx.blockConcurrencyWhile(async()=>{
   try{
    const response=await fetch(STORE,{cache:'no-store',signal:AbortSignal.timeout(6500)});
    if(!response.ok)return new Response(null,{status:503});
    const open=knownState(await response.json());
    if(open===null)return new Response(null,{status:503});
    const prev=await this.ctx.storage.get('open');
    if(open===prev)return new Response(null,{status:204});
    await this.ctx.storage.put('open',open);
    if(typeof prev!=='boolean')return new Response(null,{status:204});
    const reply=await fetch(NOTICE,{method:'POST',headers:{Authorization:'Bearer '+this.env.STORE_NOTICE_SECRET,'Content-Type':'application/json'},body:JSON.stringify({open}),signal:AbortSignal.timeout(11000)});
    if(reply.ok&&(await reply.json()).ok===true)return new Response(null,{status:204});
    // 409 means the authoritative state changed again before send; no delivery took place.
    if(reply.status===409){await this.ctx.storage.put('open',prev);return new Response(null,{status:204});}
    console.warn('store_notice_not_confirmed',reply.status);
    return new Response(null,{status:502});
   }catch{console.warn('store_status_or_notice_not_confirmed');return new Response(null,{status:503});}
  });
 }
}
export default{
 fetch(){return new Response(null,{status:404});},
 async scheduled(_controller,env){
  const stub=env.STORE_NOTICES.get(env.STORE_NOTICES.idFromName('opanquecao'));
  const r=await stub.fetch('https://internal.invalid/tick');
  if(!r.ok)throw new Error('Store status/notification not confirmed');
 }
};
