// Outer gate: run before routing, including static assets. No shared-cache responses.
import {timingSafeEqual} from 'node:crypto';

const headers = {
  'cache-control':'private, no-store, max-age=0',
  'x-robots-tag':'noindex, nofollow, noarchive',
  'x-content-type-options':'nosniff',
  'referrer-policy':'no-referrer',
};
function reject(status, challenge=false) {
  return new Response(null,{status,headers:{...headers,...(challenge?{'www-authenticate':'Basic realm="Panquecao HML", charset="UTF-8"'}:{})}});
}
export async function protect(request, env, next) {
  const url=new URL(request.url);
  const expected=env.XTL_PUBLIC_ORIGIN;
  // Loopback is permitted solely with a separate local fixture flag.
  const local=env.XTL_HML_LOCAL_TEST==='true' && url.origin==='http://127.0.0.1:8796';
  if (!local && (url.protocol!=='https:' || url.origin!==expected)) return reject(403);
  const secret=env.XTL_HML_ACCESS_SECRET;
  if (typeof secret!=='string' || !/^[0-9a-f]{64}$/.test(secret)) return reject(503);
  const raw=request.headers.get('authorization')||'';
  const credential='Basic '+btoa('xtl-hml:'+secret);
  if (raw.length!==credential.length || !timingSafeEqual(new TextEncoder().encode(raw),new TextEncoder().encode(credential))) return reject(401,true);
  // Prevent cross-site mutations with browser-cached Basic credentials.
  if (!['GET','HEAD','OPTIONS'].includes(request.method) &&
      request.headers.get('origin')!==url.origin) return reject(403);
  const clean=new Headers(request.headers);
  clean.delete('authorization');
  const result=await next(new Request(request,{headers:clean}));
  const response=new Response(result.body,result);
  for (const [key,value] of Object.entries(headers)) response.headers.set(key,value);
  return response;
}
