// Read-only release candidate. Deliberately NOT a production activation path.
// No real origin is routed to this worker by the build or tests.
import {headersFor} from './asset-policy.mjs';
const origin='https://opanquecao.com.br';
const alias='https://diskpanquecao.com.br';
const stage='candidate-readonly-v1';
const envKeys=new Set(['ASSETS','XTL_RELEASE_STAGE','XTL_PUBLIC_ORIGIN']);
const privateApi=new Set(['/api/order','/api/whatsapp-intent','/api/order-config','/api/store-status',
  '/api/backoffice','/api/customer-account','/api/delivery-status','/api/telegram-approval',
  '/api/asaas-sandbox','/api/asaas-sandbox-webhook','/api/health/supabase']);
const safeHeaders={
  'cache-control':'private, no-store, max-age=0',
  'x-robots-tag':'noindex, nofollow, noarchive',
  'x-content-type-options':'nosniff',
  'x-frame-options':'DENY',
  'referrer-policy':'no-referrer'
};
const reject=(status,extra={})=>new Response(null,{status,headers:{...safeHeaders,...extra}});
const valid=(env)=>env&&Object.keys(env).length===envKeys.size&&Object.keys(env).every(k=>envKeys.has(k))&&
  env.XTL_RELEASE_STAGE===stage&&env.XTL_PUBLIC_ORIGIN===origin&&typeof env.ASSETS?.fetch==='function';
const cleanPath=path=>typeof path==='string'&&path.startsWith('/')&&!path.includes('//')&&
  !path.includes('%')&&!path.includes('\\')&&!/[\x00-\x20]/.test(path);
const readMethod=request=>request.method==='GET'||request.method==='HEAD';
const publicCsp="default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; frame-src 'none'; form-action 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
const staffCsp="default-src 'self'; script-src 'self'; style-src 'self'; img-src 'self' data: blob:; connect-src 'self'; font-src 'self' data:; frame-src 'none'; form-action 'none'; object-src 'none'; base-uri 'self'; frame-ancestors 'none'";
function safeResponse(request,response,path,policy){
 const headers=new Headers(response.headers);
 // First apply the pinned public policy; then restrict this candidate. Never
 // propagate cookies or authentication headers from the backing asset service.
 for(const [name,value] of headersFor(path,policy))headers.set(name,value);
 for(const [name,value] of Object.entries(safeHeaders))headers.set(name,value);
 headers.delete('set-cookie');headers.delete('www-authenticate');headers.delete('location');
 if(headers.get('content-type')?.split(';')[0].trim()==='text/html')
   headers.set('content-security-policy',path==='/backoffice'||path.startsWith('/backoffice/')?staffCsp:publicCsp);
 return new Response(request.method==='HEAD'?null:response.body,{status:response.status,headers});
}
export function createCandidateHandler({policy,paths,nativeCatalog}){
 if(!Array.isArray(policy)||!Array.isArray(paths)||typeof nativeCatalog!=='function')throw Error('Invalid candidate manifest');
 const manifest=new Set(paths);
 if(manifest.size!==paths.length||!manifest.has('/index.html')||!manifest.has('/cardapio.json')||
    paths.some(p=>!cleanPath(p)||p.split('/').slice(1).some(q=>!q||q.startsWith('.')||q==='..')))throw Error('Unsafe candidate asset path');
 const resolve=path=>{
   if(path==='/')return '/index.html';
   if(manifest.has(path))return path;
   if(path.endsWith('/')&&manifest.has(path+'index.html'))return path+'index.html';
   if(!path.endsWith('/')&&manifest.has(path+'/index.html'))return path+'/index.html';
   if(!path.endsWith('/')&&manifest.has(path+'.html'))return path+'.html';
   return null;
 };
 return async(request,env,ctx)=>{
   if(!valid(env))return reject(503);
   const url=new URL(request.url),path=url.pathname;
   if((url.origin!==origin&&url.origin!==alias)||url.protocol!=='https:')return reject(403);
   if(!cleanPath(path))return reject(400);
   if(!readMethod(request))return reject(503); // No writer exists in the candidate.
   if(url.origin===alias)return reject(308,{location:origin+path+url.search});
   if(path==='/local'||path==='/local/')return reject(307,{location:origin+'/'});
   if(path==='/health')return new Response(request.method==='HEAD'?null:JSON.stringify({status:'ok',environment:stage,writes:false}),{headers:{...safeHeaders,'content-type':'application/json; charset=utf-8'}});
   if(path==='/api/catalog'){
     if(request.method==='HEAD')return reject(405,{allow:'GET'});
     // Rust is passed ONLY an immutable catalog mode, never caller or Worker bindings.
     try{
       const r=await nativeCatalog(new Request(origin+'/api/catalog',{method:'GET'}),{CATALOG_SOURCE:'file'},ctx);
       return safeResponse(request,r,path,policy);
     }catch{return reject(503);}
   }
   if(privateApi.has(path))return reject(503);
   if(path==='/api'||path.startsWith('/api/'))return reject(404);
   const asset=resolve(path);
   if(!asset)return reject(404);
   const headers=new Headers();
   for(const name of ['accept','accept-encoding','if-none-match','if-modified-since','range']){
     const value=request.headers.get(name);if(value!==null)headers.set(name,value);
   }
   // Use canonical asset path, not the incoming session, origin header or search.
   let r;
   try{r=await env.ASSETS.fetch(new Request(origin+asset,{method:request.method,headers}));}
   catch{return reject(503);}
   if(r.status>=300&&r.status!==304)return reject(r.status===404?404:503);
   return safeResponse(request,r,asset,policy);
 };
}
