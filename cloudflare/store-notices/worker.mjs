const NOTICE='https://opanquecao.com.br/api/telegram-approval?store_notice=1';

export function knownState(result){
 return result?.enabled===true&&result.unknown!==true&&result.simulated!==true&&typeof result.open==='boolean' ? result.open : null;
}
export class StoreNotices {
 constructor(ctx,env){this.ctx=ctx;this.env=env;}
 async fetch(request){
  if(!/^[a-f0-9]{64}$/.test(this.env.STORE_NOTICE_SECRET||''))return new Response(null,{status:503});
  // The Durable Object receives ticks from cron and the authenticated operations signal.
  // Serialize the observation, claim and send. Claim first and don't retry ambiguous delivery.
  return this.ctx.blockConcurrencyWhile(async()=>{
   try{
    const auth='Bearer '+this.env.STORE_NOTICE_SECRET, force=request.method==='POST';
    const now=Date.now();
    const next=await this.ctx.storage.get('next');
    if(!force&&Number.isFinite(next)&&next>now)return new Response(null,{status:204});
    const response=await fetch(NOTICE,{method:'GET',headers:{Authorization:auth},cache:'no-store',signal:AbortSignal.timeout(6500)});
    if(!response.ok){await this.ctx.storage.put('next',now+5*60000);return new Response(null,{status:503});}
    const state=await response.json();
    const open=knownState(state);
    if(open===null){await this.ctx.storage.put('next',now+5*60000);return new Response(null,{status:503});}
    const prev=await this.ctx.storage.get('open');
    await this.ctx.storage.put('next',Number.isFinite(state.nextCheck)&&state.nextCheck>now ? Math.min(state.nextCheck,now+30*60000) : now+15*60000);
    if(open===prev)return new Response(null,{status:204});
    await this.ctx.storage.put('open',open);
    if(typeof prev!=='boolean')return new Response(null,{status:204});
    const reply=await fetch(NOTICE,{method:'POST',headers:{Authorization:'Bearer '+this.env.STORE_NOTICE_SECRET,'Content-Type':'application/json'},body:JSON.stringify({open}),signal:AbortSignal.timeout(11000)});
    if(reply.ok&&(await reply.json()).ok===true)return new Response(null,{status:204});
    // 409 means the authoritative state changed again before send; no delivery took place.
    if(reply.status===409){await this.ctx.storage.put({open:prev,next:0});return new Response(null,{status:204});}
    console.warn('store_notice_not_confirmed',reply.status);
    return new Response(null,{status:502});
   }catch{await this.ctx.storage.put('next',Date.now()+5*60000).catch(()=>{});console.warn('store_status_or_notice_not_confirmed');return new Response(null,{status:503});}
  });
 }
}
function authenticated(a,secret){
 if(typeof a!=='string'||!/^[a-f0-9]{64}$/.test(secret||''))return false;
 const b='Bearer '+secret;
 if(a.length!==b.length)return false;
 let diff=0;for(let i=0;i<b.length;i++)diff|=a.charCodeAt(i)^b.charCodeAt(i);return diff===0;
}
export default{
 async fetch(req,env){
  if(new URL(req.url).pathname!=='/tick'||req.method!=='POST'||!authenticated(req.headers.get('Authorization'),env.STORE_NOTICE_SECRET))return new Response(null,{status:404});
  const stub=env.STORE_NOTICES.get(env.STORE_NOTICES.idFromName('opanquecao'));
  return stub.fetch('https://internal.invalid/tick',{method:'POST'});
 },
 async scheduled(_controller,env){
  const stub=env.STORE_NOTICES.get(env.STORE_NOTICES.idFromName('opanquecao'));
  const r=await stub.fetch('https://internal.invalid/tick');
  if(!r.ok)throw new Error('Store status/notification not confirmed');
 }
};
