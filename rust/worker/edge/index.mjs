import RustWorker from '../build/worker/shim.mjs';
import {operational,operations,nightly} from './operations.mjs';

export default {
  async fetch(request,env,ctx) {
    const {pathname} = new URL(request.url);
    if (operational(pathname)) return operations(request,env);
    if (pathname === '/local') return new Response(null,{status:307,headers:{location:'/', 'cache-control':'no-store'}});
    if (pathname === '/api' || pathname.startsWith('/api/') || pathname === '/health')
      return new RustWorker(ctx,env).fetch(request);
    return env.ASSETS.fetch(request);
  },
  async scheduled(event,env,ctx) {
    if (event.cron === '* * * * *' && env.XTL_NOTIFY_ENABLED === 'true')
      return new RustWorker(ctx,env).scheduled(event);
    if (event.cron === '0 3 * * *') await nightly(env);
  },
};
