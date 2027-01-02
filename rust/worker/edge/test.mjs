import assert from 'node:assert/strict';
import {operations,nightly,operational} from './operations.mjs';
import runtime from '../../../lib/edge-runtime.js';

const origin = 'https://hml.invalid';
const env = {XTL_PUBLIC_ORIGIN:origin,XTL_PANEL_ENABLED:'true',XTL_TELEGRAM_ENABLED:'true',XTL_ASAAS_CONSOLE_ENABLED:'true'};
const call = (path,opts={},config=env)=>operations(new Request(origin+'/api/'+path,opts),config);
const post = (body,site=origin)=>({method:'POST',headers:{origin:site,'content-type':'application/json'},body});
process.env.XTL_EDGE_RUNTIME = 'true';
process.env.XTL_PUBLIC_ORIGIN = origin;
process.env.BACKOFFICE_ENABLED = 'false';
process.env.DATABASE_URL = 'postgres://fixture:test@db.neon.tech/hml';
delete process.env.XTL_STAFF_DATABASE_URL;
globalThis.fetch = () => {throw Error('Network forbidden');};
assert.equal(runtime.origin(), origin);
assert.equal(runtime.database(),undefined);
process.env.XTL_STAFF_DATABASE_URL=process.env.DATABASE_URL;
assert.equal(runtime.database(),undefined);
process.env.XTL_STAFF_DATABASE_URL='postgres://staff:test@db.neon.tech/hml';
assert.equal(runtime.database(),process.env.XTL_STAFF_DATABASE_URL);
assert.equal(operational('/api/order'),false);
assert.equal(operational('/api/backoffice'),true);
assert.deepEqual(await (await call('backoffice')).json(),{enabled:false,provider:'neon'});
assert.equal((await call('backoffice?action=dashboard',{},{})).status,503);
assert.equal((await call('backoffice?action=a&action=b')).status,400);
assert.equal((await call('backoffice',post('{}','https://other.invalid'))).status,403);
assert.equal((await call('backoffice',{method:'DELETE'})).status,405);
assert.equal((await call('backoffice',{method:'POST',headers:{origin},body:'{}'})).status,415);
for(const raw of ['null','[]','bad json']) assert.equal((await call('backoffice',post(raw))).status,400);
assert.equal((await call('backoffice',post('a'.repeat(120001)))).status,413);
assert.equal((await call('asaas-sandbox')).status,503);
assert.equal((await call('telegram-approval?sector=bad')).status,404);
assert.equal((await call('telegram-approval',{}, {...env,XTL_NIGHTLY_ENABLED:'true'})).status,503);
assert.equal((await call('telegram-approval?setup=1',post('{}','https://other.invalid'))).status,403);
const logout = post('{"action":"logout"}');
logout.headers.cookie = 'better-auth.session=one; other=two; neon-auth.session=three';
const r = await call('backoffice',logout);
assert.equal(r.status,200);
assert.match(r.headers.get('cache-control'),/no-store/);
assert.equal(r.headers.getSetCookie().length,2);
for(const cookie of r.headers.getSetCookie()) assert.match(cookie,/Secure; HttpOnly; SameSite=Strict; Max-Age=0/);
await nightly(env);
await assert.rejects(nightly({...env,XTL_CRON_OWNER:'cloudflare'}));
console.log('PASS Worker operations adapter, cookie isolation, origin, bounds and cron');
let nativeLogout=false;
const native=async request=>{
  nativeLogout=true;
  assert.equal(request.method,'POST');
  assert.equal((await request.json()).action,'logout');
  assert.equal(request.headers.get('origin'),origin);
  return Response.json({ok:true});
};
const routed=await operations(new Request(origin+'/api/backoffice',logout),env,native);
assert.equal(routed.status,200);
assert.equal(nativeLogout,true);
console.log('PASS native logout dispatch after bounded body and origin checks');
let nativeFee=false;
const feeRequest=post(JSON.stringify({action:'order_fee',id:'12345678-1234-4123-8123-123456789abc',feeCents:1000}));
const feeRouted=await operations(new Request(origin+'/api/backoffice',feeRequest),env,async request=>{
  nativeFee=true;
  assert.equal((await request.json()).action,'order_fee');
  return Response.json({order:{delivery_fee_cents:1000}});
});
assert.equal(feeRouted.status,200);
assert.equal(nativeFee,true);
console.log('PASS native order fee dispatch');
const statusRequest=post(JSON.stringify({action:'order_status',id:'12345678-1234-4123-8123-123456789abc',next:'accepted'}));
let nativeStatus=false;
const statusRouted=await operations(new Request(origin+'/api/backoffice',statusRequest),env,async request=>{
  nativeStatus=true;
  assert.equal((await request.json()).next,'accepted');
  return Response.json({order:{status:'accepted'}});
});
assert.equal(statusRouted.status,200);
assert.equal(nativeStatus,true);
assert.equal((await operations(new Request(origin+'/api/backoffice',statusRequest),env)).status,503);
console.log('PASS native order status dispatch and fail closed');
const paidRequest=post(JSON.stringify({action:'order_paid',id:'12345678-1234-4123-8123-123456789abc',method:'pix',received:true}));
let nativePaid=false;
const paidRouted=await operations(new Request(origin+'/api/backoffice',paidRequest),env,async request=>{
  nativePaid=true;
  const body=await request.json();
  assert.equal(body.action,'order_paid'); assert.equal(body.received,true);
  return Response.json({order:{payment_status:'paid'}});
});
assert.equal(paidRouted.status,200);
assert.equal(nativePaid,true);
assert.equal((await operations(new Request(origin+'/api/backoffice',paidRequest),env)).status,503);
console.log('PASS native order paid dispatch and fail closed');
const customerRequest=post(JSON.stringify({action:'customer_save',id:null,name:'Cliente Fictício',phone:'51900000001',notes:'Teste'}));
let nativeCustomer=false;
const customerRouted=await operations(new Request(origin+'/api/backoffice',customerRequest),env,async request=>{
  nativeCustomer=true; assert.equal((await request.json()).action,'customer_save');
  return Response.json({customer:{id:'12345678-1234-4123-8123-123456789abc'}});
});
assert.equal(customerRouted.status,200);
assert.equal(nativeCustomer,true);
assert.equal((await operations(new Request(origin+'/api/backoffice',customerRequest),env)).status,503);
console.log('PASS native customer save dispatch and fail closed');
for(const action of ['account_search','account_verify_phone']){
  const request=post(JSON.stringify({action,term:'Cliente Fictício'}));
  let dispatched=false;
  const response=await operations(new Request(origin+'/api/backoffice',request),env,async r=>{
    dispatched=true;assert.equal((await r.json()).action,action);
    return Response.json(action==='account_search'?{accounts:[]}:{error:'Descontinuado'},{status:action==='account_search'?200:410});
  });
  assert.equal(response.status,action==='account_search'?200:410);assert.equal(dispatched,true);
  assert.equal((await operations(new Request(origin+'/api/backoffice',request),env)).status,503);
}
console.log('PASS native account search and retired verification fail closed');
const purchasesUrl=origin+'/api/backoffice?action=ingredient_purchases&month=2027-01';
let purchasesNative=false;
const purchasesResponse=await operations(new Request(purchasesUrl),env,async request=>{
  purchasesNative=true;assert.equal(new URL(request.url).searchParams.get('month'),'2027-01');return Response.json({rows:[]});
});
assert.equal(purchasesResponse.status,200);assert.equal(purchasesNative,true);
assert.equal((await operations(new Request(purchasesUrl),env)).status,503);
assert.equal((await operations(new Request(purchasesUrl+'&month=2027-02'),env,async()=>Response.json({}))).status,400);
console.log('PASS native purchases GET dispatch and fail closed');
const purchaseSaveRequest=post(JSON.stringify({action:'ingredient_purchase_save',id:'12345678-1234-4123-8123-123456789abc',name:'Insumo QA'}));
let nativePurchaseSave=false;
const purchaseSaveResponse=await operations(new Request(origin+'/api/backoffice',purchaseSaveRequest),env,async request=>{
 nativePurchaseSave=true;assert.equal((await request.json()).action,'ingredient_purchase_save');return Response.json({purchase:{id:'12345678-1234-4123-8123-123456789abc'}});
});
assert.equal(purchaseSaveResponse.status,200);assert.equal(nativePurchaseSave,true);
assert.equal((await operations(new Request(origin+'/api/backoffice',purchaseSaveRequest),env)).status,503);
console.log('PASS native purchase save dispatch and fail closed');
const purchaseVoidRequest=post(JSON.stringify({action:'ingredient_purchase_void',id:'12345678-1234-4123-8123-123456789abc',reason:'Erro QA'}));
let nativePurchaseVoid=false;
const purchaseVoidResponse=await operations(new Request(origin+'/api/backoffice',purchaseVoidRequest),env,async request=>{
 nativePurchaseVoid=true;assert.equal((await request.json()).action,'ingredient_purchase_void');return Response.json({ok:true});
});
assert.equal(purchaseVoidResponse.status,200);assert.equal(nativePurchaseVoid,true);
assert.equal((await operations(new Request(origin+'/api/backoffice',purchaseVoidRequest),env)).status,503);
console.log('PASS native purchase void dispatch and fail closed');
const costsUrl=origin+'/api/backoffice?action=operating_costs&month=2027-01';
let costsNative=false;
const costsResponse=await operations(new Request(costsUrl),env,async request=>{
 costsNative=true;assert.equal(new URL(request.url).searchParams.get('month'),'2027-01');return Response.json({rows:[]});
});
assert.equal(costsResponse.status,200);assert.equal(costsNative,true);
assert.equal((await operations(new Request(costsUrl),env)).status,503);
assert.equal((await operations(new Request(costsUrl+'&month=2027-02'),env,async()=>Response.json({}))).status,400);
console.log('PASS native operating costs GET dispatch and fail closed');
const costSaveRequest=post(JSON.stringify({action:'operating_cost_save',id:'12345678-1234-4123-8123-123456789abc'}));
const costSaveResponse=await operations(new Request(origin+'/api/backoffice',costSaveRequest),env,async request=>{
 assert.equal((await request.json()).action,'operating_cost_save');return Response.json({id:'12345678-1234-4123-8123-123456789abc'});
});
assert.equal(costSaveResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',costSaveRequest),env)).status,503);
const costPayRequest=post(JSON.stringify({action:'operating_cost_pay',id:'12345678-1234-4123-8123-123456789abc',paidOn:'2000-05-04'}));
const costPayResponse=await operations(new Request(origin+'/api/backoffice',costPayRequest),env,async request=>{
 assert.equal((await request.json()).action,'operating_cost_pay');return Response.json({ok:true});
});
assert.equal(costPayResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',costPayRequest),env)).status,503);
const costVoidRequest=post(JSON.stringify({action:'operating_cost_void',id:'12345678-1234-4123-8123-123456789abc',reason:'Erro QA'}));
const costVoidResponse=await operations(new Request(origin+'/api/backoffice',costVoidRequest),env,async request=>{
 assert.equal((await request.json()).action,'operating_cost_void');return Response.json({ok:true});
});
assert.equal(costVoidResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',costVoidRequest),env)).status,503);
const treasuryUrl=origin+'/api/backoffice?action=treasury&cnpj=12345678000195';
let treasuryNative=false;
const treasuryResponse=await operations(new Request(treasuryUrl),env,async request=>{
 treasuryNative=true;assert.equal(new URL(request.url).searchParams.get('cnpj'),'12345678000195');return Response.json({rows:[]});
});
assert.equal(treasuryResponse.status,200);assert.equal(treasuryNative,true);
assert.equal((await operations(new Request(treasuryUrl),env)).status,503);
assert.equal((await operations(new Request(treasuryUrl+'&cnpj=11222333000181'),env,async()=>Response.json({}))).status,400);
const treasurySaveRequest=post(JSON.stringify({action:'treasury_save',id:'12345678-1234-4123-8123-123456789abc'}));
const treasurySaveResponse=await operations(new Request(origin+'/api/backoffice',treasurySaveRequest),env,async request=>{
 assert.equal((await request.json()).action,'treasury_save');return Response.json({id:'12345678-1234-4123-8123-123456789abc'});
});
assert.equal(treasurySaveResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',treasurySaveRequest),env)).status,503);
const treasurySettleRequest=post(JSON.stringify({action:'treasury_settle',id:'12345678-1234-4123-8123-123456789abc'}));
const treasurySettleResponse=await operations(new Request(origin+'/api/backoffice',treasurySettleRequest),env,async request=>{
 assert.equal((await request.json()).action,'treasury_settle');return Response.json({id:'12345678-1234-4123-8123-123456789abc'});
});
assert.equal(treasurySettleResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',treasurySettleRequest),env)).status,503);
const treasuryVoidRequest=post(JSON.stringify({action:'treasury_void',id:'12345678-1234-4123-8123-123456789abc',reason:'Correção QA'}));
const treasuryVoidResponse=await operations(new Request(origin+'/api/backoffice',treasuryVoidRequest),env,async request=>{
 assert.equal((await request.json()).action,'treasury_void');return Response.json({id:'12345678-1234-4123-8123-123456789abc'});
});
assert.equal(treasuryVoidResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',treasuryVoidRequest),env)).status,503);
const treasurySnapshotRequest=post(JSON.stringify({action:'treasury_snapshot',id:'a4234567-1234-4123-8123-123456789abc',cnpj:'12.345.678/0006-00',amountCents:-100,reserveCents:0}));
const treasurySnapshotResponse=await operations(new Request(origin+'/api/backoffice',treasurySnapshotRequest),env,async request=>{
 assert.equal((await request.json()).action,'treasury_snapshot');return Response.json({id:'a4234567-1234-4123-8123-123456789abc'});
});
assert.equal(treasurySnapshotResponse.status,200);
assert.equal((await operations(new Request(origin+'/api/backoffice',treasurySnapshotRequest),env)).status,503);

// A selected native operation must never invoke the legacy provider when it fails.
const nativeEnv={...env,XTL_ASAAS_CONSOLE_NATIVE_SANDBOX:'true',XTL_TELEGRAM_CALLBACK_SANDBOX:'true'};
const routedNative=[];
const nativeOnly=async request=>{
  routedNative.push(new URL(request.url).pathname+new URL(request.url).search);
  if(request.method==='POST')assert.deepEqual(await request.json(),{action:'fixture'});
  return Response.json({error:'fixture failure'},{status:503});
};
for(const [path,options] of [
  ['asaas-sandbox',{}],
  ['asaas-sandbox?view=history',{}],
  ['asaas-sandbox',post('{"action":"fixture"}')],
  ['telegram-approval?setup=1',{}],
  ['telegram-approval?setup=1',post('{"action":"fixture"}')],
  ['telegram-approval',post('{"action":"fixture"}')],
]){
  assert.equal((await operations(new Request(origin+'/api/'+path,options),nativeEnv,nativeOnly)).status,503);
}
assert.deepEqual(routedNative,['/api/asaas-sandbox','/api/asaas-sandbox?view=history','/api/asaas-sandbox','/api/telegram-approval?setup=1','/api/telegram-approval?setup=1','/api/telegram-approval']);
assert.equal((await operations(new Request(origin+'/api/telegram-approval?sector=bad',post('{}')),nativeEnv,nativeOnly)).status,503);
assert.equal((await operations(new Request(origin+'/api/telegram-approval?setup=1',post('{}','https://else.invalid')),nativeEnv,nativeOnly)).status,403);
assert.equal((await operations(new Request(origin+'/api/asaas-sandbox',post('{}','https://else.invalid')),nativeEnv,nativeOnly)).status,403);
assert.equal((await operations(new Request(origin+'/api/asaas-sandbox'),nativeEnv)).status,503);
assert.equal((await operations(new Request(origin+'/api/telegram-approval?setup=1'),nativeEnv)).status,503);
assert.equal(routedNative.length,6);
console.log('PASS selected native Asaas and Telegram routes; no fallback or unsupported sector');

const staffHml={...env,XTL_HML_STAFF_TEST:'true'};
let staffCalls=0;
const staffNative=async req=>{staffCalls++;return Response.json({ok:true});};
for(const [path,options] of [
 ['telegram-approval',post('{}')],['asaas-sandbox',post('{}')],
 ['backoffice',post('{"action":"customer_save"}')],
 ['backoffice',post('{"action":"operational_status"}')],
 ['backoffice?action=treasury',{}]
])assert.equal((await operations(new Request(origin+'/api/'+path,options),staffHml,staffNative)).status,503,path);
assert.equal(staffCalls,0);
for(const [path,options] of [
 ['backoffice',post('{"action":"login_otp"}')],
 ['backoffice',post('{"action":"order_status"}')],
 ['backoffice?action=dashboard',{}]
])assert.equal((await operations(new Request(origin+'/api/'+path,options),staffHml,staffNative)).status,200,path);
assert.equal(staffCalls,3);
console.log('PASS staff HML uses native-only allowed panel operations');
const tgHost='https://opanquecao-telegram-hml.xtl-tech-br.workers.dev';
const tgProfile={...env,XTL_PUBLIC_ORIGIN:tgHost,VERCEL_ENV:'preview',XTL_HML_TELEGRAM_TEST:'true',XTL_HML_STAFF_TEST:'true',XTL_STAFF_AUTH_ENABLED:'true',BACKOFFICE_ENABLED:'true',XTL_TELEGRAM_ENABLED:'true',XTL_TELEGRAM_CALLBACK_SANDBOX:'true',XTL_TELEGRAM_PAIRING_SANDBOX:'true',XTL_TELEGRAM_QA_SANDBOX:'true'};
let tgNativeCalls=0;
const tgNative=async req=>{tgNativeCalls++;return Response.json({received:req.method});};
const tgOp=(path,method='GET',body)=>operations(new Request(tgHost+path,{method,headers:{origin:tgHost,'content-type':'application/json'},body}),tgProfile,tgNative);
assert.equal((await tgOp('/api/telegram-approval?setup=1')).status,200);
assert.equal((await tgOp('/api/telegram-approval','POST','{}')).status,200);
assert.equal((await tgOp('/api/telegram-approval','GET')).status,503);
assert.equal((await tgOp('/api/telegram-approval?sector=1','POST','{}')).status,503);
assert.equal((await tgOp('/api/asaas-sandbox')).status,503);
assert.equal((await tgOp('/api/backoffice','POST','{"action":"order_status"}')).status,503);
assert.equal((await tgOp('/api/backoffice','POST','{"action":"request_otp"}')).status,200);
assert.equal(tgNativeCalls,3);
console.log('PASS Telegram-only HML adapter never uses legacy or business writes');
