import RustWorker from '../build/worker/shim.mjs';
import {protect} from './hml-guard.mjs';
import {operational,operations,nightly} from './operations.mjs';
import {expandFeatures,telegramProfile} from './release-features.mjs';

export default {
  async fetch(request,env,ctx) {
    try{env=expandFeatures(env);}catch{
      return new Response(null,{status:503,headers:{'cache-control':'no-store','x-robots-tag':'noindex, nofollow, noarchive','x-content-type-options':'nosniff'}});
    }
    return protect(request,env,async request => {
    const {pathname} = new URL(request.url);
    const actions = new URL(request.url).searchParams.getAll("action");
    if(telegramProfile(env)){
      if(operational(pathname))return operations(request,env,native=>new RustWorker(ctx,env).fetch(native));
      if(pathname==='/health')return new RustWorker(ctx,env).fetch(request);
      if(pathname==='/backoffice'||pathname.startsWith('/backoffice/'))return env.ASSETS.fetch(request);
      return new Response(null,{status:404,headers:{'cache-control':'no-store'}});
    }
    if (pathname === "/api/backoffice" && request.method === "GET" && (actions.length===0 || actions.some(a=>a==="session" || a==="ad_playlist" || a==="catalog" || a==="dashboard" || a==="store_operations" || a==="customers" || a==="orders" || a==="events" || a==="delivery_map" || a==="account_history" || a==="ingredient_purchases" || a==="operating_costs" || a==="treasury" || a==="status" || a==="")))
      return new RustWorker(ctx,env).fetch(request);
    if (operational(pathname)) return operations(request,env,(native)=>new RustWorker(ctx,env).fetch(native));
    if (pathname === '/local') return new Response(null,{status:307,headers:{location:'/', 'cache-control':'no-store'}});
    if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/health')
      return new RustWorker(ctx,env).fetch(request);
    return env.ASSETS.fetch(request);
    });
  },
  async scheduled(event,env,ctx) {
    try{env=expandFeatures(env);}catch{return;}
    if (event.cron === '* * * * *' && (env.XTL_NOTIFY_ENABLED === 'true' || env.XTL_STORE_NOTICE_ENABLED === 'true'))
      return new RustWorker(ctx,env).scheduled(event);
    if (event.cron === '5 2 * * *' && env.XTL_NIGHTLY_ENABLED === 'true')
      return new RustWorker(ctx,env).scheduled(event);
    if (event.cron === '0 3 * * *' && env.XTL_NIGHTLY_ENABLED !== 'true') await nightly(env);
  },
};

