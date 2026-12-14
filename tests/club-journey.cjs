'use strict';
// QA only: real production handlers and SQL, local disposable PostgreSQL.
// The external authentication provider is simulated; no external network.
const assert=require('node:assert/strict'),fs=require('node:fs'),{Client}=require('pg');
if(process.env.PGHOST!=='localhost'||process.env.PGDATABASE!=='club_journey_test'||process.env.CI!=='true')throw Error('Disposable CI database required');
const pg=new Client();
Object.assign(process.env,{BACKOFFICE_ENABLED:'true',BACKOFFICE_PROVIDER:'neon',DATABASE_URL:'postgresql://qa:qa@isolated.invalid/club_journey_test',NEON_AUTH_BASE_URL:'https://staff.invalid/auth',CUSTOMER_AUTH_BASE_URL:'https://customer.invalid/auth',CUSTOMER_ACCOUNT_ORIGIN:'https://opanquecao.vercel.app',CUSTOMER_ACCOUNTS_ENABLED:'true',CUSTOMER_OTP_HMAC_KEY:'ab'.repeat(32),CUSTOMER_CPF_HMAC_KEY:'cd'.repeat(32),TURNSTILE_SECRET_KEY:'qa',TURNSTILE_SITE_KEY:'qa',PANQUECOINS_ENROLLMENT_ENABLED:'true',PANQUECOINS_CLUB_ENABLED:'true',PANQUECOINS_RANKING_ENABLED:'true',PANQUECOINS_PRESENTIAL_ENABLED:'true',LITE_ADMIN_ENABLED:'true',PANQUECOINS_WALLET_ENABLED:process.env.XTL_WALLET_JOURNEY==='true'?'true':'false'});
const moduleId=require.resolve('@neondatabase/serverless');
require.cache[moduleId]={id:moduleId,filename:moduleId,loaded:true,exports:{neon:()=>({query:async(s,p)=>(await pg.query(s,p)).rows})}};
const staffApi=require('../api/backoffice'),accountApi=require('../api/customer-account'),auth=require('../lib/customer-auth');
const staff='journey-manager',customer='journey-customer-a',other='journey-customer-b',cpf='52998224725';
const staffCookie='better-auth.session_token=manager';
const customerCookie=id=>auth.responseCookies({headers:{getSetCookie:()=>['better-auth.session_token='+id]}})[0].split(';')[0];
global.fetch=async(url,options)=>{
 const u=String(url),cookie=options.headers.Cookie||'';
 let user;
 if(u==='https://staff.invalid/auth/get-session'&&cookie===staffCookie)user={id:staff,email:'manager@example.test',name:'Manager'};
 if(u==='https://customer.invalid/auth/get-session'){
  const id=cookie.split('=')[1];
  if([customer,other].includes(id))user={id,email:id+'@example.test',emailVerified:true};
 }
 if(!user)throw Error('Unexpected external request or invalid fixture session');
 return new Response(JSON.stringify({user,session:{id:'qa-session',userId:user.id}}),{status:200,headers:{'Content-Type':'application/json'}});
};
async function request(api,method,action,body={},cookie='',query={}){
 const r={code:0,setHeader(){},status(n){this.code=n;return this},json(b){this.body=b;return this}};
 await api({method,headers:{host:'opanquecao.vercel.app',origin:'https://opanquecao.vercel.app',cookie},query:{action,...query},body:{action,...body}},r);
 return r;
}
async function expect(api,method,action,body,cookie,status=200,query={}){
 const r=await request(api,method,action,body,cookie,query);assert.equal(r.code,status,action+': '+JSON.stringify(r.body));return r.body;
}
(async()=>{
 await pg.connect();
 try{
  await pg.query('BEGIN');
  await pg.query("INSERT INTO dp.staff(user_id,email,role) VALUES($1,'manager@example.test','manager')",[staff]);
  const catalog=JSON.parse(fs.readFileSync('cardapio.json','utf8'));
  await pg.query("INSERT INTO dp.catalog(id,data) VALUES('opanquecao',$1::jsonb)",[JSON.stringify(catalog)]);
  const ca=customerCookie(customer),cb=customerCookie(other);
  await expect(staffApi,'GET','comandas',{},'',401);
  await expect(accountApi,'GET','club_ranking',{},'',401);
  if(process.env.XTL_WALLET_JOURNEY==='true')await expect(accountApi,'GET','wallet',{},'',401);
  await expect(accountApi,'POST','profile_save',{name:'Cliente Teste',phone:'51999999991',cpf},ca);
  await expect(accountApi,'POST','profile_save',{name:'Outro Cliente',phone:'51999999992',cpf:'12345678909'},cb);
  if(process.env.XTL_WALLET_JOURNEY==='true'){
   const initial=await expect(accountApi,'GET','wallet',{},ca);assert.equal(initial.creditedCents,'0');assert.equal(initial.redeemEnabled,false);
   await pg.query("UPDATE dp.wallet_policy SET issuance_enabled=true,starts_at=now()-interval '1 minute' WHERE id='panquecoins'");
  }
  const p=await expect(accountApi,'POST','club_save',{avatarId:34,rankingVisible:false},ca);
  assert.equal(p.avatar_id,34);
  assert.equal((await expect(accountApi,'GET','club_profile',{},ca)).avatar_id,34);
  assert.notEqual((await expect(accountApi,'GET','club_profile',{},cb)).public_alias,p.public_alias);
  assert.equal((await expect(staffApi,'POST','comanda_customer',{cpf},staffCookie)).customer.customer_name,'Cliente Teste');
  await expect(staffApi,'POST','comanda_open',{cpf,table:3,confirmIdentity:false},staffCookie,409);
  const t=(await expect(staffApi,'POST','comanda_open',{cpf,table:3,confirmIdentity:true},staffCookie)).tab;
  assert.ok(t.id);
  const {orderOptions}=await import('../order-catalog.mjs');
  const category=catalog.categorias.find(x=>x.id==='panquecas-salgadas'),item=category.itens.find(x=>x.available!==false&&orderOptions(x).length);
  const lines=[{category:category.id,product:item.nome,option:orderOptions(item)[0].label,quantity:1,note:''}];
  await expect(staffApi,'POST','manual_order',{lines,note:''},staffCookie,403);
  const o=(await expect(staffApi,'POST','manual_order',{comandaId:t.id,lines,note:''},staffCookie)).order;
  const id=o.request_id;
  await expect(staffApi,'POST','comanda_close',{id:t.id},staffCookie,409);
  await expect(staffApi,'POST','order_status',{id,next:'accepted'},staffCookie);
  await expect(staffApi,'POST','order_paid',{id,method:'cash',received:true},staffCookie);
  await expect(staffApi,'POST','order_status',{id,next:'completed'},staffCookie);
  await expect(staffApi,'POST','order_status',{id,next:'delivered'},staffCookie);
  assert.equal((await expect(accountApi,'GET','club_ranking',{},ca)).entries.length,0);
  if(process.env.XTL_WALLET_JOURNEY==='true'){
   const early=await pg.query('SELECT dp.wallet_credit_order($1) AS credit',[id]);assert.equal(early.rows[0].credit,null);
  }
  await expect(staffApi,'POST','comanda_close',{id:t.id},staffCookie);
  if(process.env.XTL_WALLET_JOURNEY==='true'){
   const {rows}=await pg.query('SELECT subtotal_cents FROM dp.orders WHERE request_id=$1',[id]);
   const expected=String(Math.floor(rows[0].subtotal_cents/20));
   const first=(await pg.query('SELECT dp.wallet_credit_order($1) AS credit',[id])).rows[0].credit;
   const second=(await pg.query('SELECT dp.wallet_credit_order($1) AS credit',[id])).rows[0].credit;
   assert.ok(first);assert.equal(first,second);
   const own=await expect(accountApi,'GET','wallet',{},ca);assert.equal(own.creditedCents,expected);assert.equal(own.entries.length,1);assert.equal(own.issuanceEnabled,false);assert.equal(own.redeemEnabled,false);
   const other=await expect(accountApi,'GET','wallet',{},cb,200,{subject:customer});assert.equal(other.creditedCents,'0');assert.equal(other.entries.length,0);
   console.log('PASS wallet journey: closed tab only, authenticated API, correct credit, account isolation, no redemption');
  }
  const rank=await expect(accountApi,'GET','club_ranking',{},ca);
  assert.equal(rank.prize,false);assert.equal(rank.entries.filter(x=>x.own).length,3);
  assert.ok(rank.entries.every(x=>x.position===1));
  assert.equal((await expect(accountApi,'GET','club_ranking',{},cb)).entries.length,0);
  await expect(accountApi,'POST','club_save',{avatarId:34,rankingVisible:true},ca);
  assert.equal((await expect(accountApi,'GET','club_ranking',{},cb)).entries.length,3);
  await expect(accountApi,'POST','club_save',{avatarId:34,rankingVisible:false},ca);
  assert.equal((await expect(accountApi,'GET','club_ranking',{},cb)).entries.length,0);
  const persisted=(await pg.query('SELECT account_subject,comanda_id,status,payment_status FROM dp.orders WHERE request_id=$1',[id])).rows[0];
  assert.deepEqual(persisted,{account_subject:customer,comanda_id:t.id,status:'delivered',payment_status:'paid'});
  await pg.query('ROLLBACK');
  assert.equal(Number((await pg.query('SELECT count(*) AS n FROM dp.orders')).rows[0].n),0);
  console.log('PASS isolated journey: actual API handlers, local PostgreSQL, session boundary, profile, avatar, staff tab, order, paid/closed, ranking privacy, rollback');
 }finally{await pg.end()}
})().catch(e=>{console.error(e);process.exitCode=1});
