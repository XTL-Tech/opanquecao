import fs from "node:fs";
import { Miniflare } from "miniflare";
import assert from "node:assert/strict";
import http from "node:http";
import pg from "pg";
import {testCommercialFence} from "./commercial-fence.mjs";
import {testPrepaidParity} from "./prepaid-parity.mjs";
import legacyPurchases from "../../../lib/ingredient-purchases.js";
import legacyCosts from "../../../lib/operating-costs.js";
import legacyTreasury from "../../../lib/treasury.js";
import legacyCore from "../../../lib/backoffice-core.js";
import { randomBytes } from "node:crypto";
const tmp = process.argv[2];
const trackingSQL =
  "SELECT status FROM xtl_delivery.status_for($1::uuid) AS t(status) WHERE status IS NOT NULL";
// Only the exact read contract is accepted. Never run arbitrary HTTP-supplied SQL.
async function test(c, url, reader, accountURL, notifyURL, paymentURL, panelURL, playlistURL, catalogURL, otpURL, catalogWriteURL, dataURL, storeReadURL, storeWriteURL, dashboardURL, liteReadURL, feeURL, statusURL, paidURL, customerWriteURL, accountSearchURL, purchasesURL, purchaseWriteURL, purchaseVoidURL, costsReadURL, costSaveURL, costPayURL, costVoidURL, treasuryReadURL, treasurySaveURL, treasurySettleURL, treasuryVoidURL, treasurySnapshotURL) {
  const token = randomBytes(20).toString("hex");
  const trackingURL =
    "postgres://tracker:" + token + "@fixture.local.neon.tech/test";
  const bridge = http.createServer(async (req, res) => {
    try {
      if (
        req.method !== "POST" ||
        req.url !== "/sql" ||
        req.headers["neon-connection-string"] !== trackingURL ||
        req.headers["neon-array-mode"] !== "true" ||
        req.headers["neon-raw-text-output"] !== "true"
      )
        throw Error();
      let raw = "";
      for await (const chunk of req) {
        raw += chunk;
        if (raw.length > 4096) throw Error();
      }
      const { query, params } = JSON.parse(raw);
      if (
        query !== trackingSQL ||
        !Array.isArray(params) ||
        params.length !== 1 ||
        typeof params[0] !== "string"
      )
        throw Error();
      const { rows } = await reader.query({
        text: trackingSQL,
        values: params,
        rowMode: "array",
      });
      res.setHeader("content-type", "application/json");
      res.end(JSON.stringify({ rows }));
    } catch {
      res.writeHead(400);
      res.end();
    }
  });
  await new Promise((resolve) => bridge.listen(0, "127.0.0.1", resolve));
  const localSQL = "http://127.0.0.1:" + bridge.address().port + "/sql";

  const origin = "https://checkout.example";
  const hookToken = randomBytes(32).toString("hex");
  const options = {
    cf: false,
    host: "127.0.0.1",
    workers: [
      {
        config: {
          name: "checkout",
          compatibilityDate: "2026-12-16",
          manifest: {
            mainModule: "test.mjs",
            modulesRoot: tmp + "/rust/worker/build",
            modules: {
              "test.mjs": {
                type: "esm",
                contents: `
import worker from './worker/shim.mjs'
const edits=[]
const groupReplies=[]
const storeNotices=[]
let pairingHook=""
const panelCalls=[]
const qaCalls=[]
const localFetch=globalThis.fetch.bind(globalThis)
globalThis.fetch=async req=>{
 if(req.url.startsWith('https://telegram.invalid/botfixture/qa/')){
   const method=req.url.split('/').at(-1)
   if(req.method!=='POST')return Response.json({ok:false},{status:400})
   if(method==='sendPhoto'){
     const f=await req.formData(),photo=f.get('photo'),reply=JSON.parse(f.get('reply_parameters'))
     if(f.get('chat_id')!=='-1001234567890'||reply.message_id!==92||reply.allow_sending_without_reply!==false||
       f.get('protect_content')!=='true'||!f.get('caption').startsWith('TESTE')||photo.type!=='image/png'||photo.size>65536)return Response.json({ok:false})
     const bytes=new Uint8Array(await photo.arrayBuffer())
     if(bytes[0]!==137||bytes[1]!==80||bytes[2]!==78||bytes[3]!==71)return Response.json({ok:false})
     qaCalls.push({method,message_id:93,size:photo.size})
     return Response.json({ok:true,result:{message_id:93,chat:{id:-1001234567890},reply_to_message:{message_id:92},photo:[{file_id:'fixture-photo'}]}})
   }
   const b=await req.json()
   if(method==='answerCallbackQuery')return Response.json({ok:true,result:true})
   if(method==='deleteMessage'){
     if(b.chat_id!==-1001234567890||![92,93].includes(b.message_id))return Response.json({ok:false},{status:400})
     qaCalls.push({method,message_id:b.message_id})
     return Response.json({ok:true,result:true})
   }
   if(b.chat_id!==-1001234567890||!b.text.includes('NÃO PRODUZIR')||!b.text.includes('NÃO COBRAR')||!b.text.includes('NÃO ENTREGAR'))return Response.json({ok:false})
   if(method==='sendMessage'&&b.protect_content!==true)return Response.json({ok:false})
   if(method==='editMessageText'&&b.message_id!==92)return Response.json({ok:false})
   qaCalls.push({method,text:b.text,keyboard:b.reply_markup.inline_keyboard})
   return Response.json({ok:true,result:{message_id:92,chat:{id:b.chat_id}}})
 }
 if(req.url.startsWith('https://telegram.invalid/botfixture/panel/')){
   const method=req.url.split('/').at(-1),b=await req.json()
   if(req.method!=='POST')return Response.json({ok:false},{status:400})
   if(method==='answerCallbackQuery')return Response.json({ok:true,result:true})
   if(b.chat_id!==-1001234567890||typeof b.text!=='string'||!Array.isArray(b.reply_markup?.inline_keyboard))return Response.json({ok:false})
   if(method==='sendMessage'&&b.protect_content!==true)return Response.json({ok:false})
   if(method==='editMessageText'&&b.message_id!==91)return Response.json({ok:false})
   panelCalls.push({method,text:b.text,keyboard:b.reply_markup.inline_keyboard})
   return Response.json({ok:true,result:{message_id:91,chat:{id:b.chat_id}}})
 }
 if(req.url.startsWith('https://telegram.invalid/botfixture/pairing/')){
   const method=req.url.split('/').at(-1),b=await req.json()
   if(req.method!=='POST')return Response.json({ok:false},{status:400})
   if(method==='getWebhookInfo')return Response.json({ok:true,result:{url:pairingHook}})
   if(method==='getMe')return Response.json({ok:true,result:{username:'Panquecao_Fixture_Bot'}})
   if(method==='setWebhook'){
     if(b.url!=='https://checkout.example/api/telegram-approval'||b.drop_pending_updates!==false||b.secret_token!=='q'.repeat(48))return Response.json({ok:false})
     pairingHook=b.url;return Response.json({ok:true,result:true})
   }
   if(method==='sendMessage'&&b.chat_id===4321&&typeof b.text==='string')return Response.json({ok:true,result:{message_id:71,chat:{id:4321}}})
   return Response.json({ok:false},{status:400})
 }
 if(req.url==='https://asaas-console.invalid/v3/myAccount/status/'){
   if(req.method!=='GET'||req.headers.get('access_token')!=='fixture-console-only') return Response.json({errors:[{code:'bad_key'}]},{status:403})
   return Response.json({status:'APPROVED'})
 }
 if(req.url==='https://asaas-console.invalid/v3/checkouts'){
   const b=await req.json()
   if(req.method!=='POST'||req.headers.get('access_token')!=='fixture-console-only'||b.items.length!==1||
     b.items[0].value!==5||b.items[0].quantity!==1||b.minutesToExpire!==30||b.chargeTypes.join()!=='DETACHED'||
     !b.externalReference.startsWith('dp-sandbox-')||!Object.values(b.callback).every(x=>x.startsWith('https://checkout.example/'))) return Response.json({errors:[{code:'bad_payload'}]},{status:400})
   if(b.billingTypes.join()==='CREDIT_CARD') return Response.json({errors:[{code:'fixture_declined'}]},{status:409})
   return Response.json({id:'console_'+b.externalReference})
 }
 if(req.url==='https://asaas.invalid/v3/checkouts'){
   const b=await req.json()
   if(req.method!=='POST'||req.headers.get('access_token')!=='fixture-only'||b.items.length!==1||
     b.items[0].value!==(b.externalReference.startsWith("dp-sandbox-order-")?20.5:5)||b.items[0].quantity!==1||b.minutesToExpire!==30||
     b.chargeTypes.join()!=='DETACHED'||!b.externalReference.startsWith('dp-sandbox-')||
     !Object.values(b.callback).every(x=>x.startsWith('https://checkout.example/'))) return Response.json({}, {status:400})
   const mode=b.billingTypes.join()
   if(mode==='CREDIT_CARD')return Response.json({id:'bad/id'})
   if(mode==='PIX,CREDIT_CARD')return Response.json({errors:[]},{status:429})
   return Response.json({id:'checkout_'+b.externalReference})
 }
 if(req.url==='https://telegram.invalid/botfixture/answerCallbackQuery'){
   const data=await req.json()
   if(req.method!=='POST'||!data.callback_query_id.startsWith('fixture-')||data.show_alert!==true||typeof data.text!=='string') return Response.json({ok:false})
   return Response.json({ok:true,result:true})
 }
 if(req.url==='https://telegram.invalid/botfixture/editMessageText'){
   const body=await req.json()
   if(req.method!=='POST'||body.chat_id!==-1001234567890||body.message_id!==21||
      !body.text.includes('Suco')||!body.text.includes('🧪 TESTE')||/cpf|hash/i.test(body.text)) return Response.json({ok:false})
   edits.push({text:body.text,keyboard:body.reply_markup.inline_keyboard})
   return Response.json({ok:true,result:{message_id:body.message_id,chat:{id:body.chat_id}}})
 }
 if(req.url==='https://telegram.invalid/botfixture/storeNotice'){
   const body=await req.json()
   if(req.method!=='POST'||body.chat_id!==-1001234567890||typeof body.text!=='string'||!body.text.startsWith('🧪 TESTE')||
      !(/Panquecão aberto|Panquecão fechado/.test(body.text))) return Response.json({ok:false})
   storeNotices.push(body.text)
   return Response.json({ok:true,result:{message_id:200+storeNotices.length,chat:{id:storeNotices.length===3?-1:body.chat_id}}})
 }
 if(req.url==='https://telegram.invalid/botfixture/sendMessage'){
   const body=await req.json()
   const reject=()=>Response.json({ok:false})
   if(req.method!=='POST'||body.chat_id!==-1001234567890) return reject()
   if(!body.reply_markup){
     if(typeof body.text!=='string'||!body.text.startsWith('🧪 TESTE')||!(/Frete registrado|RESUMO DE CAIXA|Pedido não localizado|Comandos:|indisponível/.test(body.text)))return reject()
     groupReplies.push(body.text);return Response.json({ok:true,result:{message_id:120+groupReplies.length,chat:{id:body.chat_id}}})
   }
   const buttons=body.reply_markup.inline_keyboard[0]
   const id=buttons[0].callback_data.slice(7)
   if(id.startsWith('ac1234a3')) {
     // Unknown-neighborhood quote: no acceptance button until a manager sets the fee.
     if(buttons.length!==1||buttons[0].callback_data!=='reject:'+id||
       !body.text.includes('Frete a confirmar')||
       body.reply_markup.inline_keyboard.flat().some(b=>b.callback_data==='accept:'+id)) return reject()
   }else if(buttons[0].callback_data!=='accept:'+id||buttons[1]?.callback_data!=='reject:'+id) return reject()
   if(!body.text.includes('#'+id.slice(0,8).toUpperCase())) return reject()
   if(id.startsWith('ac1234a')) {
     if(!body.text.includes('🧪 TESTE')||!body.text.includes('Aguardando confirmação pelo WhatsApp')||
       !body.text.includes('Suco')||!body.text.includes('Teste')||/cpf|hash/i.test(body.text)||
       !body.reply_markup.inline_keyboard.flat().some(b=>typeof b.url==='string'&&b.url.startsWith('https://wa.me/55'))) return reject()
     if(id.startsWith('ac1234a2')) return Response.json({ok:true,result:{message_id:20,chat:{id:-1}}})
     return Response.json({ok:true,result:{message_id:20+Number(id[7]),chat:{id:body.chat_id}}})
   }
   if(id.startsWith('face640')) {
     const digital=id.startsWith('face6404')||id.startsWith('face6407');
     if(!body.text.includes('🧪 TESTE')||!body.text.includes('Suco')||!body.text.includes('Teste'))return reject()
     if(digital){
       if(!body.text.includes('COMER NO LOCAL')&&!body.text.includes('PRESENCIAL'))return reject()
       if(body.text.includes('Aguardando confirmação pelo WhatsApp'))return reject()
     }else if(!body.text.includes('Aguardando confirmação pelo WhatsApp')||
       !body.reply_markup.inline_keyboard.flat().some(b=>typeof b.url==='string'&&b.url.startsWith('https://wa.me/55')))return reject()
     if(id.startsWith('face6402')||id.startsWith('face6407')) return Response.json({ok:true,result:{message_id:300+Number(id[7]),chat:{id:-1}}})
     return Response.json({ok:true,result:{message_id:300+Number(id[7]),chat:{id:body.chat_id}}})
   }
   if(/Teste|51900000000|Sintética|example.test|latitude/.test(JSON.stringify(body))) return reject()
   if(id.startsWith('edcba321')) {
     if(!body.text.includes('Entrega')||!body.text.includes('R$ 20,50')) return reject()
     return Response.json({ok:true,result:{message_id:17,chat:{id:body.chat_id}}})
   }
   if(id.startsWith('f1234567')) {
     if(!body.text.includes('Retirada')||!body.text.includes('R$ 10,50')||body.text.includes('51900000001')) return reject()
     return Response.json({ok:true,result:{message_id:19,chat:{id:body.chat_id}}})
   }
   if(id.startsWith('abcde123')) return Response.json({ok:true,result:{message_id:18,chat:{id:-1}}})
   return new Response('invalid JSON',{status:200})
 }
 if(req.url==='https://api.local.neon.tech/sql')return localFetch('${localSQL}',{method:req.method,headers:req.headers,body:await req.text(),redirect:'manual'})
 if(req.url.startsWith('https://staff.example/auth/') && req.method==='POST' && !req.url.endsWith('/sign-out')){
   if(req.headers.get('origin')!=='https://checkout.example'||req.headers.has('cookie')) throw Error('staff login cookie isolation');
   const data=await req.json();
   if(data.email!=='owner@example.test') throw Error('unexpected staff email');
   if(req.url.endsWith('/send-verification-otp') && data.type==='sign-in') return Response.json({success:true});
   if(data.otp==='999999') return Response.json({}, {status:429});
   if((req.url.endsWith('/sign-in/email')&&data.password==='fixture-pass') || (req.url.endsWith('/sign-in/email-otp')&&data.otp==='123456'))
     return Response.json({user:{id:'staff-fixture',email:data.email,emailVerified:true,name:'Fixture'}},{headers:{'Set-Cookie':'better-auth.session_token=staff; Domain=staff.example; Max-Age=900'}});
   return Response.json({}, {status:401});
 }
 if(req.url==='https://staff.example/auth/sign-out'){
   if(req.method!=='POST'||req.headers.get('origin')!=='https://checkout.example'||req.headers.get('cookie')!=='better-auth.session_token=staff') throw Error('staff sign-out isolation');
   return Response.json({success:true});
 }
 if(req.url==='https://staff.example/auth/get-session'){
   if(req.headers.get('origin')!=='https://checkout.example'||req.headers.get('cookie')!=='better-auth.session_token=staff') return Response.json({}, {status:401})
   return Response.json({user:{id:'staff-fixture',email:'owner@example.test',emailVerified:true,name:'Fixture'},session:{userId:'staff-fixture'}})
 }
 if(req.url==='https://customer.example/auth/get-session'){
   const cookie=req.headers.get('cookie')
   if(req.method!=='GET'||req.headers.get('origin')!=='https://checkout.example'||!/^better-auth[.]session_token=(alpha|beta|invalid)$/.test(cookie)) throw Error('unexpected identity headers')
   const id=cookie.split('=')[1]
   return Response.json({user:{id,email:id+'@example.test',emailVerified:true},session:{userId:id==='invalid'?'alpha':id}})
 }

 if(req.url.startsWith('https://customer.example/auth/') && req.method==='POST'){
   if(req.headers.get('origin')!=='https://checkout.example') throw Error('bad origin')
   const data=await req.json()
   if(req.url.endsWith('/sign-out')) return Response.json({success:true})
   if(data.email!=='alpha@example.test') throw Error('bad address')
   if(req.url.endsWith('/send-verification-otp') && data.type==='sign-in') return Response.json({success:true})
   if(req.url.endsWith('/sign-in/email-otp') && data.otp==='123456'){
     return Response.json({user:{id:'alpha',email:data.email,emailVerified:true}},
       {headers:{'Set-Cookie':'better-auth.session_token=alpha; Secure; HttpOnly; Max-Age=600'}})
   }
   return Response.json({}, {status:401})
 }
 if(req.url!=='https://challenges.cloudflare.com/turnstile/v0/siteverify') throw Error('unexpected fetch')
 const body=await req.json()
 if(body.response==='account' && body.secret==='test') return Response.json({success:true,hostname:'checkout.example',action:'customer_otp'})
 return Response.json({success:body.response==='good'&&body.secret==='test',hostname:'checkout.example',action:'order_intent'})
}
export default class extends worker {
 async fetch(req) {
   if(new URL(req.url).pathname==='/__qa/telegram-edits') return Response.json(edits);
 if(new URL(req.url).pathname==='/__qa/panel-calls') return Response.json(panelCalls);
 if(new URL(req.url).pathname==='/__qa/qa-calls') return Response.json(qaCalls);
   if(new URL(req.url).pathname==='/__qa/telegram-group-replies') return Response.json(groupReplies);
   if(new URL(req.url).pathname==='/__qa/store-notices') return Response.json(storeNotices);
   return super.fetch(req);
 }
}`,
              },
              ...Object.fromEntries(
                ["worker/shim.mjs", "index.js", "index_bg.wasm"].map((file) => [
                  file,
                  {
                    type: file.endsWith("wasm") ? "wasm" : "esm",
                    contents: fs.readFileSync(
                      tmp + "/rust/worker/build/" + file,
                    ),
                  },
                ]),
              ),
            },
          },
          env: Object.fromEntries(
            Object.entries({
              XTL_ORDER_DATABASE_URL: url,
              XTL_PANEL_ENABLED: "true",
              XTL_PUBLIC_ORIGIN: origin,
              DIGITAL_ORDERS_ENABLED: "true",
              XTL_SESSION_DATABASE_URL: panelURL,
              XTL_PLAYLIST_DATABASE_URL: playlistURL,
              XTL_PANEL_CATALOG_DATABASE_URL: catalogURL,
              XTL_PANEL_CATALOG_WRITE_DATABASE_URL: catalogWriteURL,
              XTL_PANEL_CATALOG_WRITE_ENABLED: "true",
              XTL_PANEL_DATA_ENABLED: "true",
              XTL_PANEL_DATA_DATABASE_URL: dataURL,
              XTL_PANEL_DASHBOARD_ENABLED: "true",
              XTL_PANEL_DASHBOARD_DATABASE_URL: dashboardURL,
              XTL_PANEL_LITE_READ_ENABLED: "true",
              XTL_PANEL_LITE_READ_DATABASE_URL: liteReadURL,
              XTL_PANEL_FEE_WRITE_ENABLED: "true",
              XTL_PANEL_FEE_WRITE_DATABASE_URL: feeURL,
              XTL_PANEL_STATUS_WRITE_ENABLED: "true",
              XTL_PANEL_STATUS_WRITE_DATABASE_URL: statusURL,
              XTL_PANEL_PAID_WRITE_ENABLED: "true",
              XTL_PANEL_PAID_WRITE_DATABASE_URL: paidURL,
              XTL_PANEL_CUSTOMER_WRITE_ENABLED: "true",
              XTL_PANEL_CUSTOMER_WRITE_DATABASE_URL: customerWriteURL,
              XTL_PANEL_ACCOUNT_SEARCH_ENABLED: "true",
              XTL_PANEL_ACCOUNT_SEARCH_DATABASE_URL: accountSearchURL,
              XTL_PANEL_PURCHASES_READ_ENABLED: "true",
              XTL_PANEL_PURCHASES_READ_DATABASE_URL: purchasesURL,
              XTL_PANEL_PURCHASES_WRITE_ENABLED: "true",
              XTL_PANEL_PURCHASES_WRITE_DATABASE_URL: purchaseWriteURL,
              XTL_PANEL_PURCHASE_VOID_ENABLED: "true",
              XTL_PANEL_PURCHASE_VOID_DATABASE_URL: purchaseVoidURL,
              XTL_PANEL_COSTS_READ_ENABLED: "true",
              XTL_PANEL_COSTS_READ_DATABASE_URL: costsReadURL,
              XTL_PANEL_COST_SAVE_ENABLED: "true",
              XTL_PANEL_COST_SAVE_DATABASE_URL: costSaveURL,
              XTL_PANEL_COST_PAY_ENABLED: "true",
              XTL_PANEL_COST_PAY_DATABASE_URL: costPayURL,
              XTL_PANEL_COST_VOID_ENABLED: "true",
              XTL_PANEL_COST_VOID_DATABASE_URL: costVoidURL,
              XTL_PANEL_TREASURY_READ_ENABLED: "true",
              XTL_PANEL_TREASURY_READ_DATABASE_URL: treasuryReadURL,
              XTL_PANEL_TREASURY_SAVE_ENABLED: "true",
              XTL_PANEL_TREASURY_SAVE_DATABASE_URL: treasurySaveURL,
              XTL_PANEL_TREASURY_SETTLE_ENABLED: "true",
              XTL_PANEL_TREASURY_SETTLE_DATABASE_URL: treasurySettleURL,
              XTL_PANEL_TREASURY_VOID_ENABLED: "true",
              XTL_PANEL_TREASURY_VOID_DATABASE_URL: treasuryVoidURL,
              XTL_PANEL_TREASURY_SNAPSHOT_ENABLED: "true",
              XTL_PANEL_TREASURY_SNAPSHOT_DATABASE_URL: treasurySnapshotURL,
              XTL_PANEL_STORE_READ_ENABLED: "true",
              XTL_PANEL_STORE_WRITE_ENABLED: "true",
              XTL_PANEL_STORE_READ_DATABASE_URL: storeReadURL,
              XTL_PANEL_STORE_WRITE_DATABASE_URL: storeWriteURL,
              STORE_HOURS_MODE: "required",
              STORE_HOURS_SOURCE: "neon",
              CATALOG_SOURCE: "neon",
              XTL_STAFF_AUTH_ENABLED: "true",
              XTL_STAFF_OWNER_EMAIL: "owner@example.test",
              XTL_STAFF_OTP_DATABASE_URL: otpURL,
              XTL_ACCOUNT_DATABASE_URL: accountURL,
              XTL_ASAAS_TEST_DATABASE_URL: paymentURL,
              XTL_TEST_HOOK_TOKEN: hookToken,
              XTL_ASAAS_DATABASE_URL: paymentURL,
              ASAAS_SANDBOX_ENABLED: "true",
              XTL_ASAAS_HOOK_ENABLED: "true",
              ASAAS_SANDBOX_WEBHOOK_TOKEN: hookToken,
              XTL_NOTIFY_DATABASE_URL: notifyURL,
              XTL_NOTIFY_ENABLED: "true",
              XTL_TELEGRAM_ENABLED: "true",
              TELEGRAM_CHAT_ID: "-1001234567890",
              TELEGRAM_BOT_TOKEN: "1:"+"a".repeat(35),
              XTL_ACCOUNT_SANDBOX: "true",
              CUSTOMER_OTP_HMAC_KEY: "a".repeat(64),
              CUSTOMER_CPF_HMAC_KEY: "b".repeat(64),
              TURNSTILE_SITE_KEY: "fixture",
              XTL_CHECKOUT_ENABLED: "true",
              XTL_CHECKOUT_SANDBOX: "true",
              CUSTOMER_ACCOUNT_ORIGIN: origin,
              BACKOFFICE_ENABLED: "true",
              BACKOFFICE_PROVIDER: "neon",
              XTL_DELIVERY_DATABASE_URL: trackingURL,
              CUSTOMER_ACCOUNTS_ENABLED: "true",
              CUSTOMER_AUTH_BASE_URL: "https://customer.example/auth",
              NEON_AUTH_BASE_URL: "https://staff.example/auth",
              TURNSTILE_SECRET_KEY: "test",
            }).map(([k, value]) => [k, { type: "text", value }]),
          ),
        },
      },
    ],
  };
  const mf = new Miniflare(options);
  try {
    const panel = (action, cookie) => mf.dispatchFetch(origin+"/api/backoffice?action="+action, {headers:cookie?{cookie}:{}});
    assert.equal((await panel("session")).status,401);
    assert.equal((await panel("session","__Host-dpc_0102=customer")).status,401);
    assert.equal((await panel("session","better-auth.session_token=wrong")).status,401);
    const actor=await panel("session","better-auth.session_token=staff");
    assert.equal(actor.status,200);
    assert.equal((await actor.json()).actor.role,"manager");
    assert.equal((await panel("catalog")).status,401);
    assert.equal((await panel("customers")).status,401);
    assert.equal((await panel("events&id=invalid","better-auth.session_token=staff")).status,400);
    assert.equal((await panel("dashboard")).status,401);
    const dashboard=await panel("dashboard","better-auth.session_token=staff");
    assert.equal(dashboard.status,200);
    const dash=await dashboard.json();
    assert.equal(dash.actor.role,"manager");assert.equal(dash.lite,true);
    assert.match(dash.today,/\d{4}-\d{2}-\d{2}/);
    assert.deepEqual(dash.orders,[]);assert.deepEqual(dash.customers,[]);
    assert.equal(dash.cash.total_cents,0);assert.equal(dash.formalCash.orders,0);
    assert.deepEqual(dash.queueCounts,{});assert.equal(dash.catalog,null);
    {
      const staffCookie="better-auth.session_token=staff";
      const purchases=(month,cookie=staffCookie)=>panel("ingredient_purchases"+(month===null?"":"&month="+encodeURIComponent(month)),cookie);
      assert.equal((await purchases("2000-01","__Host-dpc_0102=customer")).status,401);
      assert.equal((await purchases("2027-13")).status,400);
      assert.equal((await purchases("1999-12")).status,400);
      await c.query("INSERT INTO dp.ingredients(id,name,name_key,base_unit) VALUES('12345678-1234-4123-8123-123456789abc','Insumo QA','insumo qa','g'); INSERT INTO dp.ingredient_purchases(id,ingredient_id,purchased_on,supplier,quantity_base,total_cents,payload_hash,created_by) VALUES('22345678-1234-4123-8123-123456789abc','12345678-1234-4123-8123-123456789abc','2000-01-03','Fornecedor QA',5000,15000,repeat('a',64),'staff-fixture'),('32345678-1234-4123-8123-123456789abc','12345678-1234-4123-8123-123456789abc','2000-01-04','Fornecedor QA',3000,1000,repeat('b',64),'staff-fixture'); INSERT INTO dp.ingredient_purchase_voids(purchase_id,reason,created_by) VALUES('32345678-1234-4123-8123-123456789abc','Erro QA','staff-fixture')");
      const response=await purchases("2000-01");assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
      const data=await response.json();assert.equal(data.records,2);assert.equal(data.purchases,1);assert.equal(data.total_cents,"15000");
      assert.equal(data.limit,200);assert.equal(data.rows[0].void_reason,"Erro QA");assert.equal(data.rows[1].voided_at,null);
      assert.deepEqual(data.rows[1].references,{hundred:300,fiveHundred:1500,thousand:3000});assert.equal(data.rows[0].payload_hash,undefined);
      assert.deepEqual((await (await purchases("2000-02")).json()).rows,[]);
      const month=(await c.query("SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS month")).rows[0].month;
      assert.equal((await (await purchases(null)).json()).month,month);
      await c.query("INSERT INTO dp.ingredient_purchases(id,ingredient_id,purchased_on,supplier,quantity_base,total_cents,payload_hash,created_by) SELECT gen_random_uuid(),'12345678-1234-4123-8123-123456789abc','2000-02-01','Fornecedor QA',1,1,repeat('c',64),'staff-fixture' FROM generate_series(1,201)");
      const cap=await (await purchases("2000-02")).json();assert.equal(cap.rows.length,200);assert.equal(cap.records,201);assert.equal(cap.total_cents,"201");
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await purchases("2000-01")).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const staffCookie="better-auth.session_token=staff";
      const costs=(month,cookie=staffCookie)=>panel("operating_costs"+(month===null?"":"&month="+encodeURIComponent(month)),cookie);
      assert.equal((await costs("2000-03","__Host-dpc_0102=customer")).status,401);
      assert.equal((await costs("2027-13")).status,400);
      await c.query("INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,amount_cents,payment_status,payload_hash,created_by) VALUES('12345678-1234-4123-8123-123456789abc','2000-03-02','water','Água QA',10000,'pending',repeat('a',64),'staff-fixture'),('22345678-1234-4123-8123-123456789abc','2000-03-03','equipment','Equipamento QA',7000,'pending',repeat('b',64),'staff-fixture'),('32345678-1234-4123-8123-123456789abc','2000-03-04','waste','Perda QA',2000,'not_applicable',repeat('c',64),'staff-fixture'),('42345678-1234-4123-8123-123456789abc','2000-03-05','lost_sale','Venda QA',5000,'not_applicable',repeat('d',64),'staff-fixture'),('52345678-1234-4123-8123-123456789abc','2000-03-06','rent','Aluguel QA',30000,'pending',repeat('e',64),'staff-fixture'); INSERT INTO dp.operating_cost_payments(record_id,paid_on,created_by) VALUES('12345678-1234-4123-8123-123456789abc','2000-03-07','staff-fixture'); INSERT INTO dp.operating_cost_voids(record_id,reason,created_by) VALUES('52345678-1234-4123-8123-123456789abc','Erro QA','staff-fixture')");
      const response=await costs("2000-03");assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
      const d=await response.json();assert.equal(d.expenses_cents,"10000");assert.equal(d.equipment_cents,"7000");assert.equal(d.losses_cents,"2000");assert.equal(d.lost_sales_cents,"5000");assert.equal(d.records,4);assert.equal(d.rows.length,5);assert.equal(d.rows[0].void_reason,"Erro QA");assert.equal(d.rows[4].payment_status,"paid");assert.equal(d.rows[4].paid_on,"2000-03-07");assert.equal(d.rows[4].payload_hash,undefined);
      const month=(await c.query("SELECT to_char(now() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM') AS month")).rows[0].month;assert.equal((await (await costs(null)).json()).month,month);
      await c.query("INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,amount_cents,payment_status,payload_hash,created_by) SELECT gen_random_uuid(),'2000-04-01','water','QA',1,'pending',repeat('a',64),'staff-fixture' FROM generate_series(1,201)");
      const cap=await (await costs("2000-04")).json();assert.equal(cap.records,201);assert.equal(cap.expenses_cents,"201");assert.equal(cap.rows.length,200);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await costs("2000-03")).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    assert.equal((await panel("delivery_map")).status,401);
    assert.equal((await panel("account_history&subject=alpha","__Host-dpc_0102=customer")).status,401);
    assert.equal((await panel("account_history&subject=x","better-auth.session_token=staff")).status,400);
    const emptyMap=await panel("delivery_map","better-auth.session_token=staff");
    assert.equal(emptyMap.status,200);assert.deepEqual((await emptyMap.json()).points,[]);
    const emptyHistory=await panel("account_history&subject=alpha","better-auth.session_token=staff");
    assert.equal(emptyHistory.status,200);assert.deepEqual((await emptyHistory.json()).orders,[]);
    const empty=await panel("customers&term=unmatched-fixture","better-auth.session_token=staff");
    assert.equal(empty.status,200);assert.deepEqual((await empty.json()).customers,[]);
    const noOrders=await panel("orders","better-auth.session_token=staff");
    assert.equal(noOrders.status,200);assert.deepEqual((await noOrders.json()).orders,[]);
    assert.equal((await panel("catalog","__Host-dpc_0102=customer")).status,401);
    const catalog=await panel("catalog","better-auth.session_token=staff");
    assert.equal(catalog.status,200);
    const model=(await catalog.json()).catalog;
    assert.ok(Array.isArray(model.catalog.categorias));
    assert.ok(Number.isInteger(model.revision));
    assert.match(model.updated_at,/Z$/);
    const mutate=(body,cookie="better-auth.session_token=staff")=>mf.dispatchFetch(origin+"/api/backoffice",{method:"POST",headers:{cookie,origin,"content-type":"application/json"},body:JSON.stringify({category:"bebidas",product:"Suco",...body})});
    {
      const b={action:"operating_cost_save",id:"62345678-1234-4123-8123-123456789abc",category:"equipment",date:"2000-05-03",description:"  Equipamento\n QA ",amountCents:7500,buyerCnpj:"00.000.000/0000-00",counterparty:" Loja QA ",documentRef:"NF 1",note:" teste  QA ",paymentStatus:"paid",paidOn:"2000-05-04",dueOn:"2099-01-01"};
      const save=(patch={},cookie="better-auth.session_token=staff")=>mutate({...b,...patch},cookie);
      assert.equal((await save({},"__Host-dpc_0102=customer")).status,401);
      for(const patch of [{date:"9999-01-01"},{paidOn:"9999-01-01"},{amountCents:1.5},{category:"no"},{buyerCnpj:"123"}])assert.equal((await save(patch)).status,400);
      const results=await Promise.all([save(),save({description:"Equipamento QA"})]);assert.deepEqual(results.map(r=>r.status),[200,200]);assert.deepEqual(await results[0].json(),{id:b.id});
      const expected=legacyCore.digest(legacyCosts.normalize(b));
      const original=(await c.query("SELECT payload_hash,amount_cents FROM dp.operating_cost_records WHERE id=$1",[b.id])).rows[0];
      assert.equal(original.payload_hash,expected);assert.equal(original.amount_cents,7500);
      assert.equal((await save({amountCents:7501})).status,409);
      assert.deepEqual((await c.query("SELECT payload_hash,amount_cents FROM dp.operating_cost_records WHERE id=$1",[b.id])).rows[0],original);
      const lossId="72345678-1234-4123-8123-123456789abc";
      assert.equal((await save({id:lossId,category:"lost_sale"})).status,200);
      const loss=(await c.query("SELECT payment_status,paid_on,due_on FROM dp.operating_cost_records WHERE id=$1",[lossId])).rows[0];assert.deepEqual(loss,{payment_status:"not_applicable",paid_on:null,due_on:null});
      const raceId="82345678-1234-4123-8123-123456789abc";
      const race=await Promise.all([save({id:raceId,amountCents:1}),save({id:raceId,amountCents:2})]);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await save()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const id="92345678-1234-4123-8123-123456789abc";
      const source={action:"operating_cost_save",id,category:"water",date:"2000-06-01",description:"Conta QA",amountCents:1000,paymentStatus:"pending"};
      assert.equal((await mutate(source)).status,200);
      const pay=(patch={},cookie="better-auth.session_token=staff")=>mutate({action:"operating_cost_pay",id,paidOn:"2000-06-03",...patch},cookie);
      assert.equal((await pay({},"__Host-dpc_0102=customer")).status,401);
      assert.equal((await pay({id:"bad"})).status,400);
      assert.equal((await pay({paidOn:"2027-02-29"})).status,400);
      assert.equal((await pay({paidOn:"9999-01-01"})).status,400);
      assert.equal((await pay({id:"62345678-1234-4123-8123-123456789abc"})).status,409);
      assert.equal((await pay({id:"72345678-1234-4123-8123-123456789abc"})).status,409);
      assert.equal((await pay({id:"52345678-1234-4123-8123-123456789abc"})).status,409);
      assert.equal((await pay({id:"a2345678-1234-4123-8123-123456789abc"})).status,409);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await pay()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
      const original=(await c.query("SELECT payload_hash,payment_status,paid_on,amount_cents FROM dp.operating_cost_records WHERE id=$1",[id])).rows[0];
      const results=await Promise.all([pay(),pay({paidOn:"2000-06-04"})]);assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);assert.deepEqual(await results.find(r=>r.status===200).json(),{ok:true});
      assert.equal((await pay()).status,409);
      assert.deepEqual((await c.query("SELECT payload_hash,payment_status,paid_on,amount_cents FROM dp.operating_cost_records WHERE id=$1",[id])).rows[0],original);
      const payments=(await c.query("SELECT to_char(paid_on,'YYYY-MM-DD') paid_on FROM dp.operating_cost_payments WHERE record_id=$1",[id])).rows;
      assert.equal(payments.length,1);assert.ok(["2000-06-03","2000-06-04"].includes(payments[0].paid_on));
      const listed=await panel("operating_costs&month=2000-06","better-auth.session_token=staff");assert.equal(listed.status,200);
      const list=await listed.json();assert.equal(list.expenses_cents,"1000");assert.equal(list.records,1);assert.equal(list.rows[0].payment_status,"paid");assert.equal(list.rows[0].paid_on,payments[0].paid_on);
    }
    {
      const first="a2345678-1234-4123-8123-123456789abc",second="b2345678-1234-4123-8123-123456789abc",race="c2345678-1234-4123-8123-123456789abc";
      for(const id of [first,second,race])assert.equal((await mutate({action:"operating_cost_save",id,category:"water",date:"2000-07-01",description:"Conta QA",amountCents:1000,paymentStatus:"pending"})).status,200);
      const correct=(id,patch={},cookie="better-auth.session_token=staff")=>mutate({action:"operating_cost_void",id,reason:"  Erro\n QA ",...patch},cookie);
      const pay=(id)=>mutate({action:"operating_cost_pay",id,paidOn:"2000-07-03"});
      assert.equal((await correct(first,{},"__Host-dpc_0102=customer")).status,401);
      assert.equal((await correct("bad")).status,400);assert.equal((await correct(first,{reason:"x"})).status,400);
      assert.equal((await correct("d2345678-1234-4123-8123-123456789abc")).status,409);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await correct(first)).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
      const original=(await c.query("SELECT id,payment_status,payload_hash,amount_cents FROM dp.operating_cost_records WHERE id=ANY($1::uuid[]) ORDER BY id",[[first,second,race]])).rows;
      const both=await Promise.all([correct(first),correct(first,{reason:"Outro motivo QA"})]);assert.deepEqual(both.map(r=>r.status).sort(),[200,409]);
      assert.deepEqual(await both.find(r=>r.status===200).json(),{ok:true});assert.equal((await pay(first)).status,409);
      assert.equal((await pay(second)).status,200);assert.equal((await correct(second)).status,200);
      const concurrent=await Promise.all([pay(race),correct(race)]);assert.ok([200,409].includes(concurrent[0].status));assert.equal(concurrent[1].status,200);
      assert.equal((await correct(race,{reason:"Outro"})).status,409);assert.equal((await pay(race)).status,409);
      const payments=(await c.query("SELECT record_id FROM dp.operating_cost_payments WHERE record_id=ANY($1::uuid[]) ORDER BY record_id",[[first,second,race]])).rows.map(r=>r.record_id);
      assert.deepEqual(payments,concurrent[0].status===200?[second,race]:[second]);
      const corrections=(await c.query("SELECT record_id,reason FROM dp.operating_cost_voids WHERE record_id=ANY($1::uuid[]) ORDER BY record_id",[[first,second,race]])).rows;
      assert.equal(corrections.length,3);assert.equal(corrections[1].reason,"Erro QA");
      assert.deepEqual((await c.query("SELECT id,payment_status,payload_hash,amount_cents FROM dp.operating_cost_records WHERE id=ANY($1::uuid[]) ORDER BY id",[[first,second,race]])).rows,original);
      const listed=await panel("operating_costs&month=2000-07","better-auth.session_token=staff");assert.equal(listed.status,200);const list=await listed.json();assert.equal(list.records,0);assert.equal(list.expenses_cents,"0");assert.equal(list.rows.length,3);assert.ok(list.rows.every(r=>r.void_reason));
    }
    {
      const company="12345678000195",other="11222333000181",cookie="better-auth.session_token=staff";
      const treasury=(cnpj=company,session=cookie)=>panel("treasury&cnpj="+encodeURIComponent(cnpj),session);
      assert.equal((await treasury(company,"__Host-dpc_0102=customer")).status,401);
      assert.equal((await treasury("11111111111111")).status,400);
      const fixtures=JSON.parse(read("rust/worker/tests/fixtures/treasury-projection.json"));
      for(const f of fixtures)assert.deepEqual(legacyTreasury.compute(f.rows,f.snap,f.today,f.stale),f.expected);
      const loan="a2345678-1234-4123-8123-123456789abc",supplier="b2345678-1234-4123-8123-123456789abc",receivable="c2345678-1234-4123-8123-123456789abc",cost="d2345678-1234-4123-8123-123456789abc";
      await c.query("INSERT INTO dp.treasury_obligations(id,cnpj,kind,counterparty,description,contract_ref,due_on,principal_cents,charges_cents,payload_hash,created_by) VALUES($1,$4,'loan','Banco QA','Parcela QA','1/2',(now() AT TIME ZONE 'America/Sao_Paulo')::date-1,10000,1000,repeat('a',64),'staff-fixture'),($2,$4,'supplier','Fornecedor QA','Compra QA','',(now() AT TIME ZONE 'America/Sao_Paulo')::date,4000,0,repeat('b',64),'staff-fixture'),($3,$4,'receivable','Cliente QA','Recebível QA','',(now() AT TIME ZONE 'America/Sao_Paulo')::date-1,50000,0,repeat('c',64),'staff-fixture')",[loan,supplier,receivable,company]);
      await c.query("INSERT INTO dp.treasury_settlements(id,obligation_id,settled_on,principal_cents,charges_cents,created_by) VALUES(gen_random_uuid(),$1,(now() AT TIME ZONE 'America/Sao_Paulo')::date,2000,500,'staff-fixture')",[loan]);
      await c.query("INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,buyer_cnpj,amount_cents,payment_status,payload_hash,created_by) VALUES($1,'2000-08-01','water','Conta QA',$2,1000,'pending',repeat('a',64),'staff-fixture')",[cost,company]);
      await c.query("INSERT INTO dp.treasury_cash_snapshots(id,cnpj,amount_cents,reserve_cents,created_by) VALUES(gen_random_uuid(),$1,10000,1000,'staff-fixture')",[company]);
      const response=await treasury("12.345.678/0001-95");assert.equal(response.status,200);assert.match(response.headers.get("cache-control"),/no-store/);
      const result=await response.json();
      assert.equal(result.payables,13500);assert.equal(result.receivables,50000);assert.equal(result.loanPrincipal,8000);assert.equal(result.overdue,8500);assert.equal(result.stale,false);assert.equal(result.rows.length,4);
      assert.equal(result.points[0].balanceCents,-2500);assert.ok(result.alerts.some(a=>a.code==="cash_negative"));assert.ok(result.alerts.some(a=>a.code==="no_due"));
      assert.equal(result.rows[0].payload_hash,undefined);assert.equal(result.snapshot.created_by,undefined);
      const raw=(await c.query("SELECT xtl_panel_treasury.list('staff-fixture','owner@example.test',$1) AS result",[company])).rows[0].result;
      const expected=legacyTreasury.compute(raw.rows,raw.snapshot,raw.today,raw.stale);
      for(const key of ["payables","receivables","loanPrincipal","overdue","points"])assert.deepEqual(result[key],expected[key]);
      assert.deepEqual(result.alerts.slice(0,-1),expected.alerts);assert.equal(result.alerts.at(-1).code,"manual_scope");
      const empty=await (await treasury(other)).json();assert.equal(empty.totalRecords,0);assert.deepEqual(empty.points,[]);
      await c.query("INSERT INTO dp.treasury_settlements(id,obligation_id,settled_on,principal_cents,charges_cents,created_by) VALUES(gen_random_uuid(),$1,(now() AT TIME ZONE 'America/Sao_Paulo')::date,1000,0,'staff-fixture')",[supplier]);
      const stale=await (await treasury()).json();assert.equal(stale.stale,true);assert.deepEqual(stale.points,[]);assert.equal(stale.payables,12500);
      await c.query("INSERT INTO dp.treasury_obligations(id,cnpj,kind,counterparty,description,due_on,principal_cents,payload_hash,created_by) SELECT gen_random_uuid(),$1,'supplier','QA','QA',(now() AT TIME ZONE 'America/Sao_Paulo')::date+100,1,repeat('a',64),'staff-fixture' FROM generate_series(1,301)",[other]);
      const cap=await (await treasury(other)).json();assert.equal(cap.totalRecords,301);assert.equal(cap.rows.length,300);assert.equal(cap.payables,301);
      await c.query("INSERT INTO dp.treasury_obligations(id,cnpj,kind,counterparty,description,due_on,principal_cents,payload_hash,created_by) SELECT gen_random_uuid(),$1,'supplier','QA','QA',(now() AT TIME ZONE 'America/Sao_Paulo')::date+100,1,repeat('a',64),'staff-fixture' FROM generate_series(1,4700)",[other]);
      assert.equal((await treasury(other)).status,413);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await treasury()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const company="12345678000276",cookie="better-auth.session_token=staff";
      const b={action:"treasury_save",id:"72345678-1234-4123-8123-123456789abc",kind:"loan",cnpj:"12.345.678/0002-76",description:"  Parcela\n QA ",counterparty:" Banco QA ",contractRef:" 1/2 ",dueOn:"2099-02-28",principalCents:10000000000,chargesCents:500};
      const save=(patch={},session=cookie)=>mutate({...b,...patch},session);
      assert.equal((await save({},"__Host-dpc_0102=customer")).status,401);
      for(const patch of [{cnpj:"11111111111111"},{kind:"bad"},{contractRef:" "},{dueOn:"2099-02-29"},{principalCents:0},{principalCents:10000000001},{chargesCents:1.5}])assert.equal((await save(patch)).status,400);
      const same=await Promise.all([save(),save({description:"Parcela QA",cnpj:company})]);assert.deepEqual(same.map(r=>r.status),[200,200]);assert.deepEqual(await same[0].json(),{id:b.id});
      const original=(await c.query("SELECT payload_hash,principal_cents,charges_cents,cnpj FROM dp.treasury_obligations WHERE id=$1",[b.id])).rows[0];
      assert.equal(original.payload_hash,legacyCore.digest(legacyTreasury.normalize(b)));assert.equal(Number(original.principal_cents),10000000000);assert.equal(Number(original.charges_cents),500);
      assert.equal((await save({principalCents:1})).status,409);assert.equal((await save({cnpj:"12345678000357"})).status,409);
      assert.deepEqual((await c.query("SELECT payload_hash,principal_cents,charges_cents,cnpj FROM dp.treasury_obligations WHERE id=$1",[b.id])).rows[0],original);
      const raceId="82345678-1234-4123-8123-123456789abc";
      const race=await Promise.all([save({id:raceId,kind:"receivable",contractRef:"",principalCents:500,chargesCents:null}),save({id:raceId,kind:"receivable",contractRef:"",principalCents:501,chargesCents:null})]);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
      const listed=await panel("treasury&cnpj="+company,cookie);assert.equal(listed.status,200);const result=await listed.json();assert.equal(result.totalRecords,2);assert.equal(result.payables,10000000500);assert.ok([500,501].includes(result.receivables));
      const other=await (await panel("treasury&cnpj=12345678000357",cookie)).json();assert.equal(other.totalRecords,0);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await save()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const company="12345678000438",cookie="better-auth.session_token=staff";
      const first="c1234567-1234-4123-8123-123456789abc",second="d1234567-1234-4123-8123-123456789abc",voided="e1234567-1234-4123-8123-123456789abc";
      for(const id of [first,second,voided])assert.equal((await mutate({action:"treasury_save",id,cnpj:company,kind:"supplier",description:"Compra QA",counterparty:"Fornecedor QA",dueOn:"2099-01-01",principalCents:1000,chargesCents:200})).status,200);
      await c.query("SELECT dp.treasury_void($1,'Erro QA','staff-fixture')",[voided]);
      await c.query("INSERT INTO dp.treasury_cash_snapshots(id,cnpj,amount_cents,reserve_cents,created_by) VALUES(gen_random_uuid(),$1,10000,1000,'staff-fixture')",[company]);
      const id="f1234567-1234-4123-8123-123456789abc",b={action:"treasury_settle",id,obligationId:first,settledOn:"2000-01-02",principalCents:300,chargesCents:50};
      const settle=(patch={},session=cookie)=>mutate({...b,...patch},session);
      assert.equal((await settle({},"__Host-dpc_0102=customer")).status,401);
      for(const patch of [{settledOn:"2099-02-28"},{settledOn:"2001-02-29"},{principalCents:-1},{principalCents:1.5},{principalCents:0,chargesCents:0},{chargesCents:10000000001}])assert.equal((await settle(patch)).status,400);
      const same=await Promise.all([settle(),settle()]);assert.deepEqual(same.map(r=>r.status),[200,200]);assert.deepEqual(await same[0].json(),{id});
      for(const patch of [{principalCents:301},{obligationId:second},{settledOn:"2000-01-03"}])assert.equal((await settle(patch)).status,409);
      const next="a2234567-1234-4123-8123-123456789abc";
      for(const patch of [{principalCents:701},{chargesCents:151},{obligationId:voided},{obligationId:"01234567-1234-4123-8123-123456789abc"}])assert.equal((await settle({id:next,...patch})).status,409);
      const race=await Promise.all([settle({id:next,principalCents:500,chargesCents:0}),settle({id:"b2234567-1234-4123-8123-123456789abc",principalCents:500,chargesCents:0})]);assert.deepEqual(race.map(r=>r.status).sort(),[200,409]);
      const crossId="c2234567-1234-4123-8123-123456789abc";
      const cross=await Promise.all([settle({id:crossId,principalCents:100,chargesCents:0}),settle({id:crossId,obligationId:second,principalCents:100,chargesCents:0})]);assert.deepEqual(cross.map(r=>r.status).sort(),[200,409]);
      const sums=(await c.query("SELECT count(*)::int AS count,sum(principal_cents)::int AS principal,sum(charges_cents)::int AS charges FROM dp.treasury_settlements WHERE obligation_id=ANY($1::uuid[])",[[first,second,voided]])).rows[0];assert.deepEqual(sums,{count:3,principal:900,charges:50});
      const result=await (await panel("treasury&cnpj="+company,cookie)).json();assert.equal(result.totalRecords,2);assert.equal(result.payables,1450);assert.equal(result.stale,true);assert.deepEqual(result.points,[]);assert.equal(result.rows.reduce((sum,row)=>sum+Number(row.remaining_principal),0),1100);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await settle()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const company="12345678000519",cookie="better-auth.session_token=staff";
      const first="a3234567-1234-4123-8123-123456789abc",paid="b3234567-1234-4123-8123-123456789abc",race="c3234567-1234-4123-8123-123456789abc";
      for(const id of [first,paid,race])assert.equal((await mutate({action:"treasury_save",id,cnpj:company,kind:"supplier",description:"Compra QA",counterparty:"Fornecedor QA",dueOn:"2099-01-01",principalCents:1000,chargesCents:200})).status,200);
      const correct=(id,patch={},session=cookie)=>mutate({action:"treasury_void",id,reason:"   Erro\n QA  ",...patch},session);
      const settle=(id,obligationId)=>mutate({action:"treasury_settle",id,obligationId,settledOn:"2000-01-02",principalCents:300,chargesCents:50});
      assert.equal((await correct(first,{},"__Host-dpc_0102=customer")).status,401);
      for(const patch of [{id:"bad"},{reason:"  "},{reason:"x"},{reason:"a".repeat(301)}])assert.equal((await correct(first,patch)).status,400);
      assert.equal((await correct("d3234567-1234-4123-8123-123456789abc")).status,409);
      const original=(await c.query("SELECT id,principal_cents,charges_cents,payload_hash FROM dp.treasury_obligations WHERE cnpj=$1 ORDER BY id",[company])).rows;
      const both=await Promise.all([correct(first),correct(first)]);assert.deepEqual(both.map(r=>r.status),[200,200]);assert.deepEqual(await both[0].json(),{id:first});
      assert.equal((await correct(first,{reason:"Outro motivo"})).status,200);
      assert.equal((await c.query("SELECT reason FROM dp.treasury_voids WHERE obligation_id=$1",[first])).rows[0].reason,"Erro QA");
      assert.equal((await settle("e3234567-1234-4123-8123-123456789abc",first)).status,409);
      assert.equal((await settle("f3234567-1234-4123-8123-123456789abc",paid)).status,200);
      assert.equal((await correct(paid)).status,409);
      const concurrent=await Promise.all([correct(race),settle("03234567-1234-4123-8123-123456789abc",race)]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
      const corrected=concurrent[0].status===200;
      const listed=await (await panel("treasury&cnpj="+company,cookie)).json();assert.equal(listed.totalRecords,corrected?1:2);assert.equal(listed.payables,corrected?850:1700);assert.ok(!listed.rows.some(row=>row.id===first));
      assert.deepEqual((await c.query("SELECT id,principal_cents,charges_cents,payload_hash FROM dp.treasury_obligations WHERE cnpj=$1 ORDER BY id",[company])).rows,original);
      const audit=(await c.query("SELECT count(*)::int AS n FROM dp.treasury_voids WHERE obligation_id=ANY($1::uuid[])",[[first,paid,race]])).rows[0].n;assert.equal(audit,corrected?2:1);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await correct(first)).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const company="12345678000600",cookie="better-auth.session_token=staff";
      const id="a4234567-1234-4123-8123-123456789abc",b={action:"treasury_snapshot",id,cnpj:"12.345.678/0006-00",amountCents:-10000000000};
      const save=(patch={},session=cookie)=>mutate({...b,...patch},session);
      assert.equal((await save({},"__Host-dpc_0102=customer")).status,401);
      for(const patch of [{id:"bad"},{cnpj:"11111111111111"},{amountCents:-10000000001},{amountCents:10000000001},{amountCents:"10"},{amountCents:1.5},{amountCents:null},{reserveCents:-1},{reserveCents:10000000001},{reserveCents:1.5}])assert.equal((await save(patch)).status,400);
      const same=await Promise.all([save(),save({cnpj:company,reserveCents:0})]);assert.deepEqual(same.map(r=>r.status),[200,200]);assert.deepEqual(await same[0].json(),{id});
      const first=(await c.query("SELECT cnpj,amount_cents,reserve_cents,created_at,created_by FROM dp.treasury_cash_snapshots WHERE id=$1",[id])).rows[0];assert.equal(Number(first.amount_cents),-10000000000);assert.equal(Number(first.reserve_cents),0);
      for(const patch of [{cnpj:"12345678000601"},{amountCents:1},{reserveCents:1}])assert.equal((await save(patch)).status,409);
      let listed=await (await panel("treasury&cnpj="+company,cookie)).json();assert.equal(listed.snapshot.id,id);assert.equal(listed.stale,false);assert.ok(listed.alerts.some(a=>a.code==="cash_negative"));
      const other=await (await panel("treasury&cnpj=12345678000601",cookie)).json();assert.equal(other.snapshot,null);
      const race="b4234567-1234-4123-8123-123456789abc";
      const concurrent=await Promise.all([save({id:race,amountCents:1000,reserveCents:10}),save({id:race,amountCents:2000,reserveCents:10})]);assert.deepEqual(concurrent.map(r=>r.status).sort(),[200,409]);
      const obligation="c4234567-1234-4123-8123-123456789abc";
      assert.equal((await mutate({action:"treasury_save",id:obligation,cnpj:company,kind:"supplier",description:"Compra QA",counterparty:"Fornecedor QA",dueOn:"2099-01-01",principalCents:1000})).status,200);
      assert.equal((await mutate({action:"treasury_settle",id:"d4234567-1234-4123-8123-123456789abc",obligationId:obligation,settledOn:"2000-01-02",principalCents:10})).status,200);
      listed=await (await panel("treasury&cnpj="+company,cookie)).json();assert.equal(listed.stale,true);assert.deepEqual(listed.points,[]);
      const finalId="e4234567-1234-4123-8123-123456789abc";
      assert.equal((await save({id:finalId,amountCents:10000000000,reserveCents:10000000000})).status,200);
      listed=await (await panel("treasury&cnpj="+company,cookie)).json();assert.equal(listed.snapshot.id,finalId);assert.equal(listed.stale,false);assert.equal(Number(listed.snapshot.reserve_cents),10000000000);
      assert.deepEqual((await c.query("SELECT cnpj,amount_cents,reserve_cents,created_at,created_by FROM dp.treasury_cash_snapshots WHERE id=$1",[id])).rows[0],first);
      assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.treasury_cash_snapshots WHERE cnpj=$1",[company])).rows[0].n,3);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await save()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const b={action:"ingredient_purchase_save",id:"52345678-1234-4123-8123-123456789abc",name:"  Ac\u0327u\u0301car   QA ",supplier:"Fornecedor\u00a0QA",unit:"kg",quantity:"0,125",totalCents:1300,date:"2000-01-03",buyerCnpj:"00.000.000/0000-00",documentRef:" NF\n 1 "};
      const save=(patch={},cookie="better-auth.session_token=staff")=>mutate({...b,...patch},cookie);
      assert.equal((await save({},"__Host-dpc_0102=customer")).status,401);
      assert.equal((await save({quantity:"0.0001"})).status,400);
      assert.equal((await save({date:"9999-01-01"})).status,400);
      const simultaneous=await Promise.all([save(),save({unit:"g",quantity:"125"})]);assert.deepEqual(simultaneous.map(r=>r.status),[200,200]);
      const [first,second]=await Promise.all(simultaneous.map(r=>r.json()));assert.equal(first.purchase.id,second.purchase.id);
      assert.equal(first.purchase.quantity_base,125);assert.equal(first.purchase.payload_hash,undefined);assert.deepEqual(first.purchase.references,{hundred:1040,fiveHundred:5200,thousand:10400});
      const expected=legacyCore.digest(legacyPurchases.normalize(b));
      assert.equal((await c.query("SELECT payload_hash FROM dp.ingredient_purchases WHERE id=$1",[b.id])).rows[0].payload_hash,expected);
      assert.equal((await save({name:"Outro insumo QA",totalCents:1400})).status,409);
      assert.equal((await c.query("SELECT count(*)::int n FROM dp.ingredients WHERE name_key='outro insumo qa'")).rows[0].n,0);
      const legacyId="62345678-1234-4123-8123-123456789abc";
      await c.query("INSERT INTO dp.ingredient_purchases(id,ingredient_id,purchased_on,supplier,buyer_cnpj,document_ref,quantity_base,total_cents,payload_hash,created_by) SELECT $1,ingredient_id,purchased_on,supplier,buyer_cnpj,document_ref,quantity_base,total_cents,$2,created_by FROM dp.ingredient_purchases WHERE id=$3",[legacyId,expected,b.id]);
      assert.equal((await save({id:legacyId})).status,200);
      assert.equal((await c.query("SELECT count(*)::int n FROM dp.ingredient_purchases WHERE id IN ($1,$2)",[b.id,legacyId])).rows[0].n,2);
      const competingId="72345678-1234-4123-8123-123456789abc";
      const competing=await Promise.all([save({id:competingId,name:"Concorrente A QA"}),save({id:competingId,name:"Concorrente B QA"})]);
      assert.deepEqual(competing.map(r=>r.status).sort(),[200,409]);
      assert.equal((await c.query("SELECT count(*)::int n FROM dp.ingredients WHERE name_key IN ('concorrente a qa','concorrente b qa')")).rows[0].n,1);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await save()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const id="52345678-1234-4123-8123-123456789abc",staffCookie="better-auth.session_token=staff";
      const correct=(patch={},cookie=staffCookie)=>mutate({action:"ingredient_purchase_void",id,reason:"  Erro\n  QA ",...patch},cookie);
      const before=(await (await panel("ingredient_purchases&month=2000-01",staffCookie)).json());
      const original=(await c.query("SELECT total_cents,payload_hash FROM dp.ingredient_purchases WHERE id=$1",[id])).rows[0];
      assert.equal((await correct({},"__Host-dpc_0102=customer")).status,401);
      assert.equal((await correct({reason:"x"})).status,400);
      assert.equal((await correct({id:"bad"})).status,400);
      assert.equal((await correct({id:"82345678-1234-4123-8123-123456789abc"})).status,409);
      const attempts=await Promise.all([correct(),correct()]);assert.deepEqual(attempts.map(r=>r.status).sort(),[200,409]);
      assert.deepEqual(await attempts.find(r=>r.status===200).json(),{ok:true});
      assert.equal((await correct({reason:"Outro motivo"})).status,409);
      const events=(await c.query("SELECT reason,created_by FROM dp.ingredient_purchase_voids WHERE purchase_id=$1",[id])).rows;
      assert.deepEqual(events,[{reason:"Erro QA",created_by:"staff-fixture"}]);
      assert.deepEqual((await c.query("SELECT total_cents,payload_hash FROM dp.ingredient_purchases WHERE id=$1",[id])).rows[0],original);
      const after=(await (await panel("ingredient_purchases&month=2000-01",staffCookie)).json());
      assert.equal(after.records,before.records);assert.equal(after.purchases,before.purchases-1);assert.equal(Number(after.total_cents),Number(before.total_cents)-original.total_cents);
      assert.equal(after.rows.find(r=>r.id===id).void_reason,"Erro QA");
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");assert.equal((await correct()).status,403);await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    {
      const saveCustomer=(body,cookie)=>mutate({action:"customer_save",name:"Cliente   Fictício",phone:"+55 (51) 80000-0001",notes:"QA",...body},cookie);
      assert.equal((await saveCustomer({},"__Host-dpc_0102=customer")).status,401);
      assert.equal((await saveCustomer({name:"X"})).status,400);
      const created=await saveCustomer({}); assert.equal(created.status,200);
      const savedCustomer=(await created.json()).customer; assert.equal(savedCustomer.name,"Cliente Fictício");
      const duplicate=await saveCustomer({name:"Outro nome",notes:""}); assert.equal(duplicate.status,200);
      const same=(await duplicate.json()).customer; assert.equal(same.id,savedCustomer.id);assert.equal(same.name,savedCustomer.name);assert.equal(same.notes,"QA");
      const second=await saveCustomer({phone:"51800000002"});assert.equal(second.status,200);
      assert.equal((await saveCustomer({id:savedCustomer.id,phone:"51800000002"})).status,409);
      const edited=await saveCustomer({id:savedCustomer.id,name:"Cliente Editado",notes:""});assert.equal(edited.status,200);
      assert.equal((await edited.json()).customer.notes,"");
      assert.equal((await saveCustomer({id:"12345678-1234-4123-8123-123456789abc"})).status,404);
      const concurrent=await Promise.all([saveCustomer({phone:"51800000003"}),saveCustomer({phone:"51800000003"})]);
      assert.deepEqual(concurrent.map(r=>r.status),[200,200]);
      const concurrentRows=await Promise.all(concurrent.map(r=>r.json()));
      assert.equal(concurrentRows[0].customer.id,concurrentRows[1].customer.id);
      assert.equal((await c.query("SELECT count(*)::int n FROM dp.customers WHERE phone='51800000003'")).rows[0].n,1);
      assert.equal((await c.query("SELECT count(*)::int n FROM xtl_panel_customer.events WHERE actor_id='staff-fixture'")).rows[0].n,6);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");
      assert.equal((await saveCustomer({})).status,403);
      await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    assert.equal((await mutate({action:"catalog_price",revision:model.revision,variant:"preco",priceCents:1150},"__Host-dpc_0102=customer")).status,401);
    assert.equal((await mutate({action:"catalog_price",revision:model.revision,variant:"preco",priceCents:0})).status,400);
    const changed=await mutate({action:"catalog_price",revision:model.revision,variant:"preco",priceCents:1150});
    assert.equal(changed.status,200);
    let catalogModel=(await changed.json()).catalog;
    assert.equal(catalogModel.catalog.categorias[0].itens[0].preco,"R$ 11,50");
    assert.equal((await mutate({action:"catalog_price",revision:model.revision,variant:"preco",priceCents:1200})).status,409);
    const restored=await mutate({action:"catalog_price",revision:catalogModel.revision,variant:"preco",priceCents:1050});
    assert.equal(restored.status,200);
    catalogModel=(await restored.json()).catalog;
    const unavailable=await mutate({action:"catalog_availability",revision:catalogModel.revision,available:false});
    assert.equal(unavailable.status,200);
    catalogModel=(await unavailable.json()).catalog;
    assert.equal(catalogModel.catalog.categorias[0].itens[0].available,false);
    const available=await mutate({action:"catalog_availability",revision:catalogModel.revision,available:true});
    assert.equal(available.status,200);
    catalogModel=(await available.json()).catalog;
    assert.equal(catalogModel.catalog.categorias[0].itens[0].available,undefined);
    const noop=await mutate({action:"catalog_availability",revision:catalogModel.revision,available:true});
    assert.equal(noop.status,200);
    assert.equal((await noop.json()).catalog.revision,catalogModel.revision);
    assert.equal(Number((await c.query("SELECT count(*) FROM dp.price_changes WHERE actor_id='staff-fixture'")).rows[0].count),2);
    assert.equal(Number((await c.query("SELECT count(*) FROM dp.catalog_availability_events WHERE actor_id='staff-fixture'")).rows[0].count),2);

    const storeRead=await panel("store_operations","better-auth.session_token=staff");
    assert.equal(storeRead.status,200);
    const shop=await storeRead.json();
    assert.equal(shop.status.open,true);assert.equal(shop.integrated,true);
    assert.ok(shop.holidays.some(x=>x.name==="Páscoa"));
    const saveStore=(fields)=>mf.dispatchFetch(origin+"/api/backoffice",{method:"POST",headers:{origin,cookie:"better-auth.session_token=staff","content-type":"application/json"},body:JSON.stringify({action:"store_operations_save",weeklySchedule:shop.config.weekly_schedule,acceptingOrders:true,manualState:"closed",overrideMinutes:60,revision:shop.config.revision,...fields})});
    assert.equal((await saveStore({weeklySchedule:{}})).status,400);
    const closedStore=await saveStore({});
    assert.equal(closedStore.status,200);
    const storeRev=(await closedStore.json()).revision;
    assert.equal((await panel("store_operations","better-auth.session_token=staff").then(r=>r.json())).status.open,false);
    assert.equal((await saveStore({})).status,409);
    const openedStore=await saveStore({revision:storeRev,manualState:"open"});
    assert.equal(openedStore.status,200);
    assert.equal((await panel("store_operations","better-auth.session_token=staff").then(r=>r.json())).status.open,true);
    const auth=(body,site=origin)=>mf.dispatchFetch(origin+"/api/backoffice",{method:"POST",headers:{origin:site,"content-type":"application/json","cookie":"__Host-dpc_0102=customer"},body:JSON.stringify(body)});
    const staffEmail="owner@example.test";
    assert.equal((await auth({action:"login",email:staffEmail,password:"fixture-pass"},"https://other.invalid")).status,403);
    assert.equal((await auth({action:"login",email:"other@example.test",password:"fixture-pass"})).status,403);
    assert.equal((await auth({action:"login",email:staffEmail,password:"incorrect"})).status,401);
    const staffLogin=await auth({action:"login",email:staffEmail,password:"fixture-pass"});
    assert.equal(staffLogin.status,200);
    assert.equal((await staffLogin.json()).actor.role,"manager");
    assert.match(staffLogin.headers.get("set-cookie"),/better-auth.session_token=staff; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=900/);
    assert.doesNotMatch(staffLogin.headers.get("set-cookie"),/Domain=/i);
    const unknown=await auth({action:"request_otp",email:"other@example.test"});
    assert.deepEqual(await unknown.json(),{requested:true});
    const requested=await auth({action:"request_otp",email:staffEmail});
    assert.equal(requested.status,200);assert.deepEqual(await requested.json(),{requested:true});
    const stamp=(await c.query("SELECT otp_requested_at::text AS t FROM dp.staff WHERE user_id='staff-fixture'")).rows[0].t;
    assert.ok(stamp);
    assert.equal((await auth({action:"request_otp",email:staffEmail})).status,200);
    assert.equal((await c.query("SELECT otp_requested_at::text AS t FROM dp.staff WHERE user_id='staff-fixture'")).rows[0].t,stamp);
    assert.equal((await auth({action:"login_otp",email:staffEmail,otp:"bad"})).status,400);
    assert.equal((await auth({action:"login_otp",email:staffEmail,otp:"999999"})).status,429);
    const otpLogin=await auth({action:"login_otp",email:staffEmail,otp:"123456"});
    assert.equal(otpLogin.status,200);
    assert.equal((await otpLogin.json()).actor.role,"manager");
    const logout=(cookie,site=origin)=>mf.dispatchFetch(origin+"/api/backoffice",{method:"POST",headers:{cookie,origin:site,"content-type":"application/json"},body:JSON.stringify({action:"logout"})});
    assert.equal((await logout("better-auth.session_token=staff","https://other.invalid")).status,403);
    const signedOut=await logout("better-auth.session_token=staff; __Host-dpc_0102=customer");
    assert.equal(signedOut.status,200);
    assert.deepEqual(await signedOut.json(),{ok:true});
    assert.match(signedOut.headers.get("set-cookie"),/better-auth.session_token=; Path=\/; Secure; HttpOnly; SameSite=Strict; Max-Age=0/);
    assert.doesNotMatch(signedOut.headers.get("set-cookie"),/__Host-dpc/);
    await c.query("UPDATE dp.staff SET active=false WHERE user_id='staff-fixture'");
    assert.equal((await panel("session","better-auth.session_token=staff")).status,403);
    assert.equal((await panel("catalog","better-auth.session_token=staff")).status,403);
    assert.equal((await auth({action:"login",email:staffEmail,password:"fixture-pass"})).status,403);
    const ads=await panel("ad_playlist");
    assert.equal(ads.status,200);
    const playlist=await ads.json();
    assert.equal(playlist.ads.length,1);
    assert.equal(playlist.ads[0].slot,2);
    assert.equal(playlist.ads[0].name,"Fixture");
    assert.equal(playlist.ads[0].contact,undefined);
    assert.equal((await panel("session&action=ad_playlist")).status,400);
    console.log("PASS native panel session and public playlist");
    const config = await mf.dispatchFetch(origin+"/api/order-config");
    assert.equal(config.status,200);
    assert.equal(config.headers.get("cache-control"),"no-store");
    const settings = await config.json();
    assert.equal(settings.digitalOrders,true);
    assert.equal(settings.testMode,true);
    assert.equal(settings.siteKey,"fixture");
    assert.equal(settings.deliveryAccountRequired,true);
    console.log("PASS isolated order configuration");
    const post = async (patch = {}, from = origin, cookie = "") => {
      const body = {
        requestId: "abcde123-1111-4111-8111-111111111111",
        name: "Teste",
        note: "",
        challenge: "good",
        fulfillment: { type: "table", table: "2" },
        lines: [
          {
            category: "bebidas",
            product: "Suco",
            option: "Único",
            quantity: 1,
            note: "",
          },
        ],
        ...patch,
      };
      const r = await mf.dispatchFetch(origin + "/api/whatsapp-intent", {
        method: "POST",
        headers: { cookie, origin: from, "content-type": "application/json" },
        body: JSON.stringify(body),
      });
      const j = await r.json();
      console.log(r.status, j.code ?? j.id);
      if (r.ok) {
        assert.equal(j.id, body.requestId.slice(0, 8).toUpperCase());
        if (body.fulfillment.type === "delivery")
          assert.equal(j.deliveryFeeCents, 1000);
        assert.equal(j.test, true);
        assert.equal(j.tracking, false);
        assert.equal(j.replayed, r.status === 200);
      }
      return r.status;
    };
    // The displayed opening state may be stale. Verify a new order is denied
    // by the database clock/config immediately after closing.
    await c.query("UPDATE dp.store_operations SET manual_state='closed' WHERE restaurant_id='opanquecao'");
    assert.equal(await post(),423);
    assert.equal((await c.query("SELECT 1 FROM dp.orders")).rowCount,0);
    await c.query("UPDATE dp.store_operations SET manual_state='open' WHERE restaurant_id='opanquecao'");
    assert.equal(await post({}, "https://invalid.example"), 403);
    assert.equal(await post({ challenge: "bad" }), 403);
    assert.deepEqual((await Promise.all([post(), post()])).sort(), [200, 201]);
    assert.equal(await post({ note: "different" }), 409);
    const delivery = {
      requestId: "edcba321-1111-4111-8111-111111111111",
      phone: "51900000000",
      fulfillment: {
        type: "delivery",
        city: "Nova Hartz",
        neighborhood: "Centro",
        street: "Rua Sintética",
        number: "1",
        complement: "",
        reference: "",
      },
    };
    const staff = "better-auth.session_token=staff";
    const customer = (id) =>
      staff +
      "; __Host-dpc_" +
      Buffer.from("better-auth.session_token").toString("hex") +
      "=" +
      id;
    async function call(action, body, cookie = "", expected = 200, from = origin) {
      const res = await mf.dispatchFetch(origin + "/api/customer-account?action=" + action, {
        method: body ? "POST" : "GET",
        headers: {origin: from, cookie, "content-type":"application/json"},
        body: body ? JSON.stringify({action,...body}) : undefined,
      });
      assert.equal(res.status, expected, action);
      assert.match(res.headers.get("cache-control"), /no-store/);
      return {json: await res.json(), session: res.headers.get("set-cookie")};
    }
    assert.equal((await call("config")).json.enabled, true);
    await call("state", null, staff, 401);
    const email = "alpha@example.test";
    await call("otp_request", {email,challenge:"good"}, "", 403);
    await call("otp_request", {email,challenge:"account"}, "", 403, "https://invalid.example");
    await call("otp_request", {email,challenge:"account"});
    await call("otp_request", {email,challenge:"account"}, "", 429);
    await call("otp_verify", {email,otp:"000000"}, "", 401);
    const login = await call("otp_verify", {email,otp:"123456"});
    assert.match(login.session, /Secure; HttpOnly; SameSite=Strict/);
    const account = login.session.split(";")[0];
    assert.equal((await call("state", null, account)).json.email, email);
    const saved = {label:"Casa",address:delivery.fulfillment};
    const {id,revision} = (await call("address_save", saved, account)).json.address;
    assert.equal((await call("addresses",null,account)).json.addresses.length, 1);
    assert.equal((await call("addresses",null,customer("beta"))).json.addresses.length, 0);
    await call("address_delete",{id,revision},customer("beta"),409);
    await call("address_save",{...saved,id,revision},account);
    await call("address_delete",{id,revision},account,409);
    await call("address_delete",{id,revision:revision+1},account);
    assert.equal((await call("addresses",null,account)).json.addresses.length, 0);
    assert.equal(await post(delivery, origin, staff), 401);
    assert.equal(await post(delivery, origin, customer("invalid")), 401);

    assert.equal(await post(delivery, origin, account), 403);
    const profile = await call("profile_save", {name:"Teste",phone:delivery.phone,cpf:"52998224725"}, account);
    assert.equal(profile.json.profile.hasCpf, true);
    assert.equal(profile.json.profile.cpf_hash, undefined);
    assert.equal(
      await post({ ...delivery, name: "Outro" }, origin, account),
      403,
    );
    assert.equal(await post(delivery, origin, account), 201);
    assert.equal(await post(delivery, origin, customer("beta")), 409);
    assert.equal(await post(delivery, origin, account), 200);
    assert.equal((await call("orders", null, account)).json.orders.length, 1);
    await c.query("UPDATE dp.staff SET active=true WHERE user_id='staff-fixture'");
    {
      const search=(term,cookie=staff)=>mutate({action:"account_search",term},cookie);
      assert.equal((await search("Teste","__Host-dpc_0102=customer")).status,401);
      const byCpf=await search("529.982.247-25");assert.equal(byCpf.status,200);
      const found=(await byCpf.json()).accounts;assert.equal(found.length,1);
      assert.equal(found[0].name,"Teste");assert.equal(found[0].cpf_last2,"25");assert.equal(found[0].phone_verified,null);
      assert.deepEqual(Object.keys(found[0]).sort(),["cpf_last2","last_order","name","orders","phone","phone_verified","subject"]);assert.equal(found[0].cpf_hash,undefined);assert.equal(found[0].cpf,undefined);assert.equal(found[0].orders,1);assert.match(found[0].last_order,/Z$/);
      const byName=await search("teST");assert.equal(byName.status,200);assert.equal((await byName.json()).accounts[0].subject,found[0].subject);
      const byPhone=await search(delivery.phone.slice(0,6));assert.equal(byPhone.status,200);assert.ok((await byPhone.json()).accounts.some(a=>a.subject===found[0].subject));
      assert.deepEqual((await (await search("111.111.111-11")).json()).accounts,[]);
      assert.deepEqual((await (await search("%_")).json()).accounts,[]);
      const retired=await mutate({action:"account_verify_phone"},staff);assert.equal(retired.status,410);
      assert.equal((await mutate({action:"account_verify_phone"},"__Host-dpc_0102=customer")).status,401);
      await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");
      assert.equal((await search("Teste")).status,403);
      await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    }
    const panelOrders=await panel("orders",staff);
    assert.equal(panelOrders.status,200);
    const adminOrders=(await panelOrders.json()).orders;
    const selected=adminOrders.find(x=>x.request_id===delivery.requestId);
    assert.ok(selected);assert.ok(Array.isArray(selected.items));assert.match(selected.created_at,/Z$/);
    assert.equal(selected.payload_sha256,undefined);
    const currentDash=await panel("dashboard",staff);
    assert.equal(currentDash.status,200);
    const currentModel=await currentDash.json();
    assert.ok(currentModel.orders.some(x=>x.request_id===delivery.requestId));
    assert.ok(currentModel.customers.length>0);
    assert.equal(currentModel.orders.find(x=>x.request_id===delivery.requestId).payload_sha256,undefined);
    const map=await panel("delivery_map",staff);
    assert.equal(map.status,200);
    const points=(await map.json()).points;
    const point=points.find(p=>p.ref===selected.ref_code);
    assert.ok(point);assert.deepEqual(Object.keys(point).sort(),["address","location","ref"]);
    assert.ok(point.address.includes(delivery.fulfillment.street));
    const history=await panel("account_history&subject=alpha",staff);
    assert.equal(history.status,200);
    const accountOrders=(await history.json()).orders;
    assert.ok(accountOrders.some(o=>o.ref_code===selected.ref_code));
    assert.deepEqual(Object.keys(accountOrders.find(o=>o.ref_code===selected.ref_code)).sort(),
      ["created_at","delivery_fee_cents","fulfillment","items","ref_code","status","subtotal_cents"]);
    const otherHistory=await panel("account_history&subject=beta",staff);
    assert.equal(otherHistory.status,200);
    assert.deepEqual((await otherHistory.json()).orders,[]);
    // Synthetic fee changes only; authorization, stale confirmation and atomic audit.
    const fee=(body,cookie=staff)=>mutate({action:"order_fee",id:delivery.requestId,...body},cookie);
    assert.equal((await fee({feeCents:1200},"__Host-dpc_0102=customer")).status,401);
    assert.equal((await fee({feeCents:-1})).status,400);
    assert.equal((await fee({feeCents:1200,id:"bad"})).status,400);
    assert.equal((await fee({feeCents:1200,id:"11111111-1111-4111-8111-111111111111"})).status,404);
    const results=await Promise.all([fee({feeCents:1200,expectedStatus:"awaiting_acceptance",expectedFee:1000}),
      fee({feeCents:1400,expectedStatus:"awaiting_acceptance",expectedFee:1000})]);
    assert.deepEqual(results.map(r=>r.status).sort(),[200,409]);
    const newFee=(await results.find(r=>r.status===200).json()).order;
    assert.ok([1200,1400].includes(newFee.delivery_fee_cents));
    assert.equal(newFee.payload_sha256,undefined);
    assert.equal(newFee.status,"awaiting_acceptance");
    assert.equal(newFee.payment_status,"pending");
    assert.equal((await fee({feeCents:1000,expectedStatus:"awaiting_acceptance",expectedFee:1000})).status,409);
    assert.equal((await fee({feeCents:1000,expectedStatus:"awaiting_acceptance",expectedFee:newFee.delivery_fee_cents})).status,200);
    const savedFee=(await c.query("SELECT delivery_fee_cents,updated_by,payment_status FROM dp.orders WHERE request_id=$1",[delivery.requestId])).rows[0];
    assert.deepEqual(savedFee,{delivery_fee_cents:1000,updated_by:"staff-fixture",payment_status:"pending"});
    assert.ok((await c.query("SELECT 1 FROM dp.order_events WHERE request_id=$1 AND actor_id='staff-fixture'",[delivery.requestId])).rowCount>=2);
    const panelEvents=await panel("events&id="+delivery.requestId,staff);
    assert.equal(panelEvents.status,200);
    const adminEvents=(await panelEvents.json()).events;
    assert.ok(adminEvents.length>0);assert.ok(Object.hasOwn(adminEvents[0],"new_values"));
    const customers=await panel("customers&term=unmatched-fixture",staff);
    assert.deepEqual((await customers.json()).customers,[]);
    await c.query("UPDATE dp.staff SET active=false WHERE user_id='staff-fixture'");
    assert.equal((await panel("orders",staff)).status,403);
    assert.equal((await panel("dashboard",staff)).status,403);
    assert.equal((await fee({feeCents:1300})).status,403);
    assert.equal((await panel("delivery_map",staff)).status,403);
    assert.equal((await panel("account_history&subject=alpha",staff)).status,403);
    assert.equal((await call("orders", null, customer("beta"))).json.orders.length, 0);
    assert.match((await call("logout", {}, account)).session, /Max-Age=0/);
    assert.deepEqual(
      (
        await c.query(
          "SELECT account_subject,delivery_fee_cents,subtotal_cents FROM dp.orders WHERE request_id=$1",
          [delivery.requestId],
        )
      ).rows,
      [
        {
          account_subject: "alpha",
          delivery_fee_cents: 1000,
          subtotal_cents: 1050,
        },
      ],
    );
    const { default: panelContract } = await import("./panel-contract.cjs");
    await panelContract(c,delivery.requestId);
    async function track(id, status, expected = "awaiting_acceptance") {
      const r = await mf.dispatchFetch(origin + "/api/delivery-status", {
        method: "POST",
        headers: { "content-type": "application/json" },
        body: JSON.stringify({ id }),
      });
      const payload = await r.json();
      console.log("tracking", r.status, payload);
      assert.equal(r.status, status);
      assert.match(r.headers.get("cache-control"), /no-store/);
      if (status === 200)
        assert.deepEqual(payload, { status: expected });
      if (status === 404)
        assert.deepEqual(payload, { error: "Acompanhamento indisponível" });
    }
    await track("invalid", 400);
    await track(delivery.requestId, 200);
    await track("99999999-1111-4111-8111-111111111111", 404);
    await c.query(
      "UPDATE dp.orders SET created_at=now()-interval '25 hours' WHERE request_id=$1",
      [delivery.requestId],
    );
    await track(delivery.requestId, 404);
    await c.query(
      "REVOKE INSERT ON dp.xtl_order_outbox FROM xtl_checkout_access",
    );
    assert.equal(
      await post({ requestId: "bcdef234-1111-4111-8111-111111111111" }),
      503,
    );
    assert.deepEqual(
      (
        await c.query(
          "select (select count(*)::int from dp.orders) orders,(select count(*)::int from dp.order_events) events,(select count(*)::int from dp.xtl_order_outbox where state='pending') pending",
        )
      ).rows,
      [{ orders: 2, events: 4, pending: 2 }], // two original events + two successful fee edits
    );
    // Start a new sign-in window in the disposable database only.
    await c.query("UPDATE dp.customer_otp_limits SET requested_at=now()-interval '2 minutes'");
    const { accountJourney } = await import("./account-browser.mjs");
    await accountJourney(mf,origin);
    const pay = scenario=>mf.dispatchFetch(origin+"/__qa/asaas",{method:"POST",headers:{"x-fixture":scenario}});
    assert.equal((await pay("unknown")).status,400);
    const attempts = await Promise.all([pay("pix"),pay("pix")]);
    assert.equal(attempts.filter(r=>r.status===201).length,1);
    assert.ok(attempts.every(r=>[200,201,409].includes(r.status)));
    const created = await attempts.find(r=>r.status===201).json();
    assert.equal(created.amountCents,500);
    const again = await pay("pix");
    assert.equal(again.status,200);
    assert.deepEqual(await again.json(),{sandbox:true,reused:true,id:created.id});
    for (const mode of ["credit_card","both"]) {
      assert.equal((await pay(mode)).status,503);
      assert.equal((await pay(mode)).status,409);
    }
    const ledger = await c.query("SELECT scenario,status,amount_cents,provider_checkout_id FROM dp.asaas_sandbox ORDER BY scenario");
    assert.deepEqual(ledger.rows.map(r=>Object.values(r)),[
      ["both","uncertain",500,null],["credit_card","uncertain",500,null],["pix","active",500,created.id]]);
    assert.equal((await c.query("SELECT 1 FROM dp.orders WHERE payment_status='paid'")).rowCount,0);
    console.log("PASS Asaas isolated checkout, concurrent Pix, reuse, invalid ID, rejection and no settlement");
    let standalone = true;
    const hook = async (data, token=hookToken) => {
      const r = await mf.dispatchFetch(origin+(standalone ? "/api/asaas-sandbox-webhook" : "/__qa/hook"),{
        method:"POST",headers:{"asaas-access-token":token,"content-type":"application/json"},
        body:JSON.stringify(data),
      });
      assert.match(r.headers.get("cache-control"),/no-store/);
      assert.equal((await r.json()).ok,r.status===200);
      return r.status;
    };
    const checkout = {id:created.id,externalReference:created.id.slice("checkout_".length)};
    const paid = {id:"evt_1&42",event:"CHECKOUT_PAID",checkout};
    assert.equal(await hook(paid,"wrong"),401);
    assert.equal(await hook({...paid,id:"bad&id"}),400);
    assert.equal(await hook({...paid,event:"UNKNOWN"}),400);
    assert.equal(await hook({...paid,pad:"a".repeat(24001)}),400);
    assert.equal(await hook({...paid,checkout:{id:"unknown"}}),409);
    assert.equal(await hook({...paid,checkout:{...checkout,externalReference:"wrong"}}),409);
    assert.equal((await c.query("SELECT 1 FROM dp.asaas_events")).rowCount,0);
    assert.deepEqual(await Promise.all([hook(paid),hook(paid)]),[200,200]);
    assert.equal(await hook({...paid,event:"CHECKOUT_CANCELED"}),409);
    assert.equal(await hook({...paid,id:"late",event:"CHECKOUT_CREATED"}),200);
    assert.equal(await hook({...paid,id:"conflict",event:"CHECKOUT_EXPIRED"}),409);
    assert.equal((await c.query("SELECT status FROM dp.asaas_sandbox WHERE scenario='pix'")).rows[0].status,"paid");
    assert.equal((await c.query("SELECT 1 FROM dp.asaas_events")).rowCount,3);
    assert.equal(await hook({...paid,id:"conflict",event:"CHECKOUT_EXPIRED"}),409);
    for (const status of ["expired","canceled"]) {
      const id = "fixture_"+status;
      await c.query("INSERT INTO dp.asaas_sandbox(provider_checkout_id,external_ref,status,amount_cents,created_by,scenario) VALUES($1,$1,'active',500,'other','both')",[id]);
      assert.equal(await hook({id,event:"CHECKOUT_"+status.toUpperCase(),checkout:{id}}),200);
      assert.equal(await hook({id:"late_"+id,event:"CHECKOUT_PAID",checkout:{id}}),409);
      assert.equal((await c.query("SELECT status FROM dp.asaas_sandbox WHERE provider_checkout_id=$1",[id])).rows[0].status,status);
    }
    standalone = false;
    const review = async id=>(await mf.dispatchFetch(origin+"/__qa/review",{method:"POST",headers:{"x-record":id}})).status;
    const unresolved = (await c.query("SELECT id FROM dp.asaas_sandbox WHERE scenario='credit_card'")).rows[0].id;
    assert.equal(await review(unresolved),409);
    await c.query("UPDATE dp.asaas_sandbox SET created_at=now()-interval '3 minutes' WHERE id=$1",[unresolved]);
    assert.deepEqual((await Promise.all([review(unresolved),review(unresolved)])).sort(),[200,409]);
    assert.equal(await pay("credit_card").then(r=>r.status),503);
    assert.equal((await c.query("SELECT 1 FROM dp.orders WHERE payment_status='paid'")).rowCount,0);
    console.log("PASS webhook authentication, concurrent replay, terminal states, review and no live settlement");
    const notify = async () => {
      const response = await mf.dispatchFetch(origin+"/__qa/notify",{method:"POST"});
      assert.equal(response.status,200);
      return response.text();
    };
    assert.deepEqual((await Promise.all([notify(),notify()])).sort(),["sent","uncertain"]);
    assert.equal(await notify(),"empty");
    await c.query("GRANT INSERT(request_id,event_type) ON dp.xtl_order_outbox TO xtl_checkout_access");
    assert.equal(await post({requestId:"ccccc123-1111-4111-8111-111111111111"}),201);
    assert.equal(await notify(),"uncertain");
    assert.equal(await notify(),"empty");
    const outcome = await c.query(`
      SELECT ref_code,state,telegram_state,attempts,sent_at IS NOT NULL AS confirmed
      FROM dp.xtl_order_outbox JOIN dp.orders USING(request_id) ORDER BY ref_code`);
    assert.deepEqual(outcome.rows.map(r=>[r.ref_code,r.state,r.telegram_state,r.attempts,r.confirmed]),[
      ["ABCDE123","uncertain","uncertain",1,false],
      ["CCCCC123","uncertain","uncertain",1,false],
      ["EDCBA321","sent","sent",1,true],
    ]);
    console.log("PASS Telegram isolated sender, matching chat, malformed response and no retry");
    const orderKey = "order:"+delivery.requestId;
    await c.query("UPDATE dp.orders SET created_at=now() WHERE request_id=$1",[delivery.requestId]);
    assert.equal((await pay(orderKey)).status,409);
    await panelContract(c,delivery.requestId,async()=>{
      const result = await pay(orderKey);
      assert.equal(result.status,201);
      const charge = await result.json();
      assert.equal(charge.amountCents,2050);
      assert.equal((await pay(orderKey)).status,409);
      const event = {id:"evt_order_1",event:"CHECKOUT_PAID",
        checkout:{id:charge.id,externalReference:charge.id.slice("checkout_".length)}};
      assert.equal(await hook({...event,checkout:{id:charge.id}}),409);
      const fee = cents=>c.query("UPDATE dp.orders SET delivery_fee_cents=$2 WHERE request_id=$1",[delivery.requestId,cents]);
      await fee(1100);
      assert.equal(await hook(event),409);
      assert.equal((await c.query("SELECT 1 FROM dp.asaas_events WHERE event_id=$1",[event.id])).rowCount,0);
      await fee(1000);
      assert.deepEqual(await Promise.all([hook(event),hook(event)]),[200,200]);
      assert.equal(await hook({...event,id:"evt_order_2",event:"CHECKOUT_EXPIRED"}),409);
    });
    assert.equal((await c.query("SELECT 1 FROM dp.order_events WHERE request_id=$1 AND next_payment='paid'",[delivery.requestId])).rowCount,1);
    assert.equal(await notify(),"empty");
    console.log("PASS same order checkout, Telegram, panel acceptance, Pix total, fee conflict, replay and single receipt");
    await track(delivery.requestId,200,"accepted");
    const pickup = {
      requestId:"f1234567-1111-4111-8111-111111111111",
      fulfillment:{type:"pickup"},phone:"51900000001",
    };
    assert.equal(await post(pickup),201);
    assert.equal(await post(pickup),200);
    assert.equal(await post({...pickup,fulfillment:{type:"table",table:"3"}}),409);
    await track(pickup.requestId,200);
    await c.query("UPDATE dp.staff SET active=true WHERE user_id='staff-fixture'");
    assert.equal((await fee({feeCents:100})).status,400); // accepted and paid delivery
    assert.equal((await fee({id:pickup.requestId,feeCents:100})).status,400);
    await c.query("UPDATE dp.staff SET active=false WHERE user_id='staff-fixture'");
    assert.equal(await notify(),"sent");
    assert.equal(await notify(),"empty");
    assert.deepEqual((await c.query(
      "SELECT subtotal_cents,delivery_fee_cents,account_subject FROM dp.orders WHERE request_id=$1",
      [pickup.requestId])).rows,[{subtotal_cents:1050,delivery_fee_cents:null,account_subject:null}]);
    console.log("PASS guest pickup, no freight, duplicate prevention, notification and tracking after acceptance");
    // Verify native web transitions on synthetic orders only, including audit and stale confirmation.
    const advance=(id,next,extra={},cookie=staff)=>mutate({action:"order_status",id,next,...extra},cookie);
    await c.query("UPDATE dp.staff SET active=true WHERE user_id='staff-fixture'");
    assert.equal((await advance(pickup.requestId,"accepted",{},"__Host-dpc_0102=customer")).status,401);
    assert.equal((await advance("bad","accepted")).status,400);
    assert.equal((await advance("11111111-1111-4111-8111-111111111111","accepted")).status,404);
    assert.equal((await advance(delivery.requestId,"cancelled")).status,400); // paid
    assert.equal((await advance(delivery.requestId,"delivered")).status,400); // must dispatch first
    assert.equal((await advance(delivery.requestId,"preparing",{expectedStatus:"accepted",expectedFee:999})).status,409);
    const accepted=await Promise.all([advance(pickup.requestId,"accepted",{expectedStatus:"awaiting_acceptance",expectedFee:null}),advance(pickup.requestId,"accepted",{expectedStatus:"awaiting_acceptance",expectedFee:null})]);
    assert.deepEqual(accepted.map(x=>x.status).sort(),[200,409]);
    assert.equal((await accepted.find(x=>x.status===200).json()).order.payload_sha256,undefined);
    assert.equal((await advance(pickup.requestId,"completed")).status,200);
    assert.equal((await advance(pickup.requestId,"delivered")).status,200);
    for(const next of ["preparing","completed","out_for_delivery","delivered"])assert.equal((await advance(delivery.requestId,next)).status,200);
    assert.equal((await c.query("SELECT COUNT(*)::int AS n FROM dp.order_events WHERE request_id=$1 AND next_status='delivered' AND actor_id='staff-fixture'",[delivery.requestId])).rows[0].n,1);
    const received=(id,extra={},cookie=staff)=>mutate({action:"order_paid",id,method:"pix",received:true,...extra},cookie);
    assert.equal((await received(pickup.requestId,{},"__Host-dpc_0102=customer")).status,401);
    assert.equal((await received("bad")).status,400);
    assert.equal((await received("11111111-1111-4111-8111-111111111111")).status,404);
    assert.equal((await received(pickup.requestId,{received:false})).status,400);
    assert.equal((await received(pickup.requestId,{method:"transfer"})).status,400);
    assert.equal((await received(pickup.requestId,{expectedStatus:"completed",expectedFee:null})).status,409);
    assert.equal((await received(delivery.requestId)).status,400); // already paid via simulated provider
    const duplicatePaid=await Promise.all([received(pickup.requestId,{expectedStatus:"delivered",expectedFee:null}),received(pickup.requestId,{expectedStatus:"delivered",expectedFee:null})]);
    assert.deepEqual(duplicatePaid.map(r=>r.status).sort(),[200,400]);
    const receipt=(await duplicatePaid.find(r=>r.status===200).json()).order;
    assert.equal(receipt.payment_status,"paid"); assert.equal(receipt.payment_method,"pix"); assert.equal(receipt.payload_sha256,undefined);
    assert.deepEqual((await c.query("SELECT status,payment_method,paid_at IS NOT NULL AS confirmed,settled_business_date IS NOT NULL AS settled FROM dp.orders WHERE request_id=$1",[pickup.requestId])).rows,[{status:"delivered",payment_method:"pix",confirmed:true,settled:true}]);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.order_events WHERE request_id=$1 AND next_payment='paid' AND previous_payment='pending' AND actor_id='staff-fixture'",[pickup.requestId])).rows[0].n,1);
    // A rolled-back synthetic row covers prepaid cities and missing freight without affecting queue counts.
    await c.query("BEGIN");
    try {
      const testId="ab123456-1111-4111-8111-111111111111";
      await c.query("INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256) SELECT $1,'AB123456',customer_id,'site','awaiting_acceptance','not_applicable',items,jsonb_build_object('type','delivery','city','Parobé'),'',subtotal_cents,NULL,payload_sha256 FROM dp.orders WHERE request_id=$2",[testId,pickup.requestId]);
      const step=async next=>(await c.query("SELECT xtl_panel_status.transition('staff-fixture','owner@example.test',$1,$2,false,NULL,NULL) AS r",[testId,next])).rows[0].r.status;
      assert.equal(await step("accepted"),400);
      await c.query("UPDATE dp.orders SET delivery_fee_cents=3500 WHERE request_id=$1",[testId]);
      assert.equal(await step("accepted"),200);
      assert.equal(await step("preparing"),400);
      const record=async (method,confirmed=true)=>(await c.query("SELECT xtl_panel_paid.register_received('staff-fixture','owner@example.test',$1,$2,$3,false,NULL,NULL) AS r",[testId,method,confirmed])).rows[0].r.status;
      assert.equal(await record("pix",false),400);
      assert.equal(await record("cash"),400);
      assert.equal(await record("pix"),200);
      assert.equal(await record("pix"),400);
      // Reset only this synthetic row to exercise the original invalid-payment transition.
      await c.query("UPDATE dp.orders SET payment_method='cash' WHERE request_id=$1",[testId]);
      assert.equal(await step("preparing"),400);
      await c.query("UPDATE dp.orders SET payment_method='pix' WHERE request_id=$1",[testId]);
      assert.equal(await step("preparing"),200);
      // Cash-day guard must atomically reject a received payment on a delivered order.
      const dayId="ab123457-1111-4111-8111-111111111111";
      await c.query("INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,payload_sha256) SELECT $1,'AB123457',customer_id,'site','delivered','not_applicable',items,jsonb_build_object('type','pickup'),'',subtotal_cents,payload_sha256 FROM dp.orders WHERE request_id=$2",[dayId,pickup.requestId]);
      await c.query("INSERT INTO dp.cash_closings(business_date,counted_cash_cents,discrepancy_cents,closed_by) VALUES ((now() AT TIME ZONE 'America/Sao_Paulo')::date,0,0,'fixture')");
      await c.query("SAVEPOINT closed_cash");
      await assert.rejects(c.query("SELECT xtl_panel_paid.register_received('staff-fixture','owner@example.test',$1,'cash',true,false,NULL,NULL)",[dayId]),/Caixa do dia fechado/);
      await c.query("ROLLBACK TO SAVEPOINT closed_cash");
      assert.equal((await c.query("SELECT payment_status FROM dp.orders WHERE request_id=$1",[dayId])).rows[0].payment_status,"pending");
    } finally { await c.query("ROLLBACK"); }
    await c.query("UPDATE dp.staff SET active=false WHERE user_id='staff-fixture'");
    assert.equal((await advance(delivery.requestId,"cancelled")).status,403);
    assert.equal((await received(pickup.requestId)).status,403);
    console.log("PASS native payment receipt, explicit confirmation, prepaid Pix, duplicate guard, settlement and audit");
    console.log("PASS native order transitions, payment guard, stale confirmation, role revocation and audit");
    // Fresh orders for the independent SQL concurrency/expiry contract.
    for (const prefix of ["dddd1122","eeee1122"])
      assert.equal(await post({requestId:prefix+"-1111-4111-8111-111111111111"}),201);
  } finally {
    bridge.close();
    await mf.dispose();
  }
  return options;
}
async function testReleaseBoundary(c, options) {
  const initial=(await c.query("SELECT count(*)::int AS n FROM dp.orders")).rows[0].n;
  const worker=options.workers[0];
  for(const [origin,vercel] of [
    ["https://opanquecao.com.br","production"],
    ["https://diskpanquecao.com.br","preview"],
    ["https://checkout.example","production"]
  ]){
    const env={...worker.config.env,...Object.fromEntries(Object.entries({
      XTL_PUBLIC_ORIGIN:origin,CUSTOMER_ACCOUNT_ORIGIN:origin,VERCEL_ENV:vercel
    }).map(([key,value])=>[key,{type:"text",value}]))};
    const mf=new Miniflare({...options,workers:[{...worker,config:{...worker.config,env}}]});
    try{
      const config=await mf.dispatchFetch(origin+"/api/order-config");
      assert.equal(config.status,200);
      const flags=await config.json();assert.equal(flags.digitalOrders,false);assert.equal(flags.siteKey,null);
      assert.equal((await mf.dispatchFetch(origin+"/api/customer-account?action=config")).status,503);
      assert.equal((await mf.dispatchFetch(origin+"/api/whatsapp-intent",{method:"POST",headers:{origin,"content-type":"application/json"},body:"{}"})).status,503);
    }finally{await mf.dispose();}
  }
  assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.orders")).rows[0].n,initial);
  console.log("PASS sandbox credentials and fixture transport never enable commercial origins or production stage");
}
async function testCommercialRehearsal(c,options) {
  const worker=options.workers[0], origin="https://checkout.example";
  const base={...worker.config.env};
  const bindings=Object.fromEntries(Object.entries({
    VERCEL_ENV:"preview",XTL_RELEASE_STAGE:"commercial-rehearsal-v1",
    XTL_CHECKOUT_SANDBOX:"false",XTL_ACCOUNT_SANDBOX:"false",
    XTL_CHECKOUT_COMPAT_SANDBOX:"false",ASAAS_SANDBOX_ENABLED:"false",
    XTL_ASAAS_HOOK_ENABLED:"false",XTL_NOTIFY_ENABLED:"false",
    XTL_NOTIFY_AFTER_COMMIT:"false",XTL_TELEGRAM_ENABLED:"false"
  }).map(([key,value])=>[key,{type:"text",value}]));
  const env={...base,...bindings};
  const make=(overrides={})=>new Miniflare({...options,workers:[{...worker,config:{...worker.config,env:{...env,...overrides}}}]});
  const mf=make();
  const req={requestId:"face1234-1111-4111-8111-111111111111",name:"Teste",phone:"51900000011",
    note:"",challenge:"good",fulfillment:{type:"pickup"},
    lines:[{category:"bebidas",product:"Suco",option:"Único",quantity:1,note:""}]};
  const post=(instance,body=req,from=origin)=>instance.dispatchFetch(origin+"/api/whatsapp-intent",{
    method:"POST",headers:{origin:from,"content-type":"application/json"},body:JSON.stringify(body)
  });
  const count=async()=>(await c.query("SELECT count(*)::int AS n FROM dp.orders WHERE request_id=$1",[req.requestId])).rows[0].n;
  try{
    await c.query("UPDATE dp.store_operations SET manual_state='open',manual_override_until=now()+interval '1 hour' WHERE restaurant_id='opanquecao'");
    const flags=await (await mf.dispatchFetch(origin+"/api/order-config")).json();
    assert.equal(flags.siteKey,"fixture");assert.equal(flags.digitalOrders,true);
    assert.equal(flags.testMode,false);assert.equal(flags.rehearsal,true);
    const account=await mf.dispatchFetch(origin+"/api/customer-account?action=config");
    assert.equal(account.status,200);assert.equal((await account.json()).enabled,true);
    assert.equal(await count(),0);
    assert.equal((await post(mf,req,"https://opanquecao.com.br")).status,403);
    assert.equal((await post(mf,{...req,challenge:"bad"})).status,403);
    await c.query("UPDATE dp.store_operations SET manual_state='closed' WHERE restaurant_id='opanquecao'");
    assert.equal((await post(mf)).status,423);assert.equal(await count(),0);
    await c.query("UPDATE dp.store_operations SET manual_state='open' WHERE restaurant_id='opanquecao'");
    const first=await post(mf), receipt=await first.json();
    assert.equal(first.status,201);assert.equal(receipt.test,false);
    assert.equal(receipt.rehearsal,true);assert.equal(receipt.tracking,true);
    assert.equal(receipt.id,"FACE1234");assert.equal(receipt.telegramConfirmed,false);
    const repeat=await post(mf);assert.equal(repeat.status,200);
    assert.equal((await repeat.json()).replayed,true);assert.equal(await count(),1);
    const row=(await c.query("SELECT o.status,o.payment_status,q.state,q.attempts FROM dp.orders o JOIN dp.xtl_order_outbox q USING(request_id) WHERE request_id=$1",[req.requestId])).rows[0];
    assert.equal(row.status,"awaiting_acceptance");assert.equal(row.payment_status,"pending");
    assert.equal(row.state,"pending");assert.equal(row.attempts,0);
    for(const [key,value] of [["XTL_CHECKOUT_SANDBOX","true"],["XTL_NOTIFY_ENABLED","true"],["XTL_RELEASE_STAGE","production-preflight-v1"],["CUSTOMER_AUTH_BASE_URL","https://unknown.example/auth"]]){
      const wrong=make({[key]:{type:"text",value}});
      try{
        assert.equal((await post(wrong,{...req,requestId:"face5678-1111-4111-8111-111111111111"})).status,503);
        assert.equal((await (await wrong.dispatchFetch(origin+"/api/order-config")).json()).siteKey,null);
      }finally{await wrong.dispose();}
    }
    assert.equal(await count(),1);
    console.log("PASS separate commercial rehearsal: normal receipt projection, actual SQL write/replay, closed store and unsafe config denied, no notifications");
  }finally{await mf.dispose();}
}
async function testCommercialFencedCheckout(c,options){
  const worker=options.workers[0],origin="https://checkout.example";
  const variables={
    VERCEL_ENV:"preview",XTL_RELEASE_STAGE:"commercial-fenced-rehearsal-v1",XTL_CUTOVER_REVISION:"7",
    XTL_CHECKOUT_SANDBOX:"false",XTL_ACCOUNT_SANDBOX:"false",XTL_CHECKOUT_COMPAT_SANDBOX:"false",
    ASAAS_SANDBOX_ENABLED:"false",XTL_ASAAS_HOOK_ENABLED:"false",XTL_NOTIFY_ENABLED:"false",
    XTL_NOTIFY_AFTER_COMMIT:"false",XTL_TELEGRAM_ENABLED:"false"
  };
  const make=overrides=>new Miniflare({...options,workers:[{...worker,config:{...worker.config,env:{
    ...worker.config.env,...Object.fromEntries(Object.entries({...variables,...overrides}).map(([key,value])=>[key,{type:"text",value}]))
  }}}]});
  const mf=make({}), stale=make({XTL_CUTOVER_REVISION:"6"});
  const req={requestId:"face6300-1111-4111-8111-111111111111",name:"Teste",phone:"51900000011",
    note:"",challenge:"good",fulfillment:{type:"pickup"},
    lines:[{category:"bebidas",product:"Suco",option:"Único",quantity:1,note:""}]};
  const post=instance=>instance.dispatchFetch(origin+"/api/whatsapp-intent",{method:"POST",
    headers:{origin,"content-type":"application/json"},body:JSON.stringify(req)});
  const config=async instance=>(await (await instance.dispatchFetch(origin+"/api/order-config")).json());
  const count=async()=>(await c.query("SELECT count(*)::int AS n FROM dp.orders WHERE request_id=$1",[req.requestId])).rows[0].n;
  const move=async(rev,mode)=>(await c.query("SELECT xtl_cutover.transition($1,$2) AS ok",[rev,mode])).rows[0].ok;
  try{
    assert.equal((await c.query("SELECT revision::int AS rev FROM xtl_cutover.control")).rows[0].rev,5);
    assert.equal((await config(mf)).siteKey,null);
    assert.equal((await post(mf)).status,503);assert.equal(await count(),0);
    assert.equal(await move(5,"paused"),true);
    assert.equal((await post(mf)).status,503);
    assert.equal(await move(6,"rust"),true);
    assert.equal((await config(stale)).siteKey,null);
    assert.equal((await post(stale)).status,503);assert.equal(await count(),0);
    assert.equal((await config(mf)).siteKey,"fixture");
    const saved=await post(mf);assert.equal(saved.status,201);
    assert.equal((await saved.json()).rehearsal,true);assert.equal(await count(),1);
    const replay=await post(mf);assert.equal(replay.status,200);assert.equal((await replay.json()).replayed,true);
    // The old code may have a valid request ID, but no longer has the write epoch.
    assert.equal((await post(stale)).status,503);
    await c.query("ALTER TABLE dp.order_events DISABLE TRIGGER xtl_commercial_fence");
    assert.equal((await config(mf)).siteKey,null);assert.equal((await post(mf)).status,503);
    await c.query("ALTER TABLE dp.order_events ENABLE ALWAYS TRIGGER xtl_commercial_fence");
    await c.query("REVOKE EXECUTE ON FUNCTION xtl_cutover.authorize_writer(bigint,text,text) FROM checkout_login");
    assert.equal((await config(mf)).siteKey,null);assert.equal((await post(mf)).status,503);
    await c.query("GRANT EXECUTE ON FUNCTION xtl_cutover.authorize_writer(bigint,text,text) TO checkout_login");
    assert.equal(await move(7,"paused"),true);
    assert.equal((await post(mf)).status,503);assert.equal(await count(),1);
    assert.equal(await move(8,"legacy"),true);
    assert.equal((await config(mf)).siteKey,null);assert.equal((await post(mf)).status,503);
    assert.equal(await count(),1);
    console.log("PASS Worker commercial fence: database identity and epoch enforced before replay, paused/stale/tampered configurations denied, committed order retained");
  }finally{await stale.dispose();await mf.dispose();}
}
async function testCommercialParity(c,options){
  const worker=options.workers[0],origin="https://checkout.example";
  const variables={
    VERCEL_ENV:"preview",XTL_RELEASE_STAGE:"commercial-parity-rehearsal-v1",XTL_CUTOVER_REVISION:"11",
    DIGITAL_ORDERS_ENABLED:"false",UNIFIED_CPF_COMANDA_ENABLED:"true",DELIVERY_ACCOUNT_REQUIRED:"false",
    XTL_COMMERCIAL_ACCOUNT_LINKS:"true",XTL_CHECKOUT_SANDBOX:"false",XTL_ACCOUNT_SANDBOX:"false",
    XTL_CHECKOUT_COMPAT_SANDBOX:"false",ASAAS_SANDBOX_ENABLED:"false",XTL_ASAAS_HOOK_ENABLED:"false",
    XTL_NOTIFY_ENABLED:"true",XTL_NOTIFY_AFTER_COMMIT:"false",XTL_TELEGRAM_ENABLED:"true"
  };
  const make=overrides=>new Miniflare({...options,workers:[{...worker,config:{...worker.config,env:{
    ...worker.config.env,...Object.fromEntries(Object.entries({...variables,...overrides}).map(([key,value])=>[key,{type:"text",value}]))
  }}}]});
  const mf=make({}),blocked=make({TELEGRAM_CHAT_ID:"-1"});
  const cookie="__Host-dpc_"+Buffer.from("better-auth.session_token").toString("hex")+"=alpha";
  const payload=(n,patch={})=>({requestId:"face640"+n+"-1111-4111-8111-111111111111",name:"Teste",phone:"5190000010"+n,
    note:"",challenge:"good",fulfillment:{type:"pickup"},
    lines:[{category:"bebidas",product:"Suco",option:"Único",quantity:1,note:""}],...patch});
  const post=async(instance,body,session="")=>{const r=await instance.dispatchFetch(origin+"/api/whatsapp-intent",{
    method:"POST",headers:{origin,cookie:session,"content-type":"application/json"},body:JSON.stringify(body)});
    return {status:r.status,data:await r.json()};};
  const row=async(id)=>(await c.query("SELECT o.status,o.account_subject,o.comanda_id,q.state,q.attempts FROM dp.orders o JOIN dp.xtl_order_outbox q USING(request_id) WHERE request_id=$1",[id])).rows[0];
  const move=async(rev,mode)=>(await c.query("SELECT xtl_cutover.transition($1,$2) AS ok",[rev,mode])).rows[0].ok;
  try{
    assert.equal(await move(9,"paused"),true);assert.equal(await move(10,"rust"),true);
    const cfg=await (await mf.dispatchFetch(origin+"/api/order-config")).json();
    assert.equal(cfg.digitalOrders,false);assert.equal(cfg.cpfComanda,true);
    assert.equal(cfg.deliveryAccountRequired,false);assert.equal(cfg.optionalAccountLink,true);
    assert.equal(cfg.panqueCoinsEnrollment,false);assert.equal(cfg.panqueCoinsIssuance,false);
    assert.equal(cfg.testMode,false);assert.equal(cfg.rehearsal,true);assert.equal(cfg.siteKey,"fixture");
    assert.equal((await post(blocked,payload(1))).status,503);assert.equal(await row(payload(1).requestId),undefined);
    const pickup=payload(1),ok=await post(mf,pickup);assert.equal(ok.status,201);
    assert.equal(ok.data.digital,false);assert.equal(ok.data.telegramConfirmed,true);assert.equal(ok.data.tracking,true);
    assert.equal(ok.data.rehearsal,true);assert.equal((await row(pickup.requestId)).state,"sent");
    assert.equal((await post(mf,pickup)).status,201);assert.equal((await row(pickup.requestId)).attempts,1);
    const uncertain=payload(2);assert.equal((await post(mf,uncertain)).status,202);
    assert.equal((await post(mf,uncertain)).status,202);assert.equal((await row(uncertain.requestId)).state,"uncertain");
    assert.equal((await row(uncertain.requestId)).attempts,1);
    const delivery=payload(3,{fulfillment:{type:"delivery",city:"Nova Hartz",neighborhood:"Centro",street:"Rua Sintética",number:"3",complement:"",reference:""}});
    const delivered=await post(mf,delivery);assert.equal(delivered.status,201);assert.equal(delivered.data.deliveryFeeCents,1000);assert.equal((await row(delivery.requestId)).account_subject,null);
    const table=payload(4,{phone:"51900000000",fulfillment:{type:"table"}});
    assert.equal((await post(mf,table)).status,401);
    const unrelated=await row("face6300-1111-4111-8111-111111111111");
    const comanda=await post(mf,table,cookie);assert.equal(comanda.status,201);assert.equal(comanda.data.digital,true);
    assert.equal(comanda.data.telegramConfirmed,true);assert.equal(comanda.data.tracking,true);
    assert.equal((await row(table.requestId)).state,"sent");assert.equal((await row(table.requestId)).attempts,1);
    assert.deepEqual(await row("face6300-1111-4111-8111-111111111111"),unrelated);
    assert.equal((await c.query("SELECT message_id::int AS id FROM dp.xtl_order_telegram_receipts WHERE request_id=$1",[table.requestId])).rows[0].id,304);
    assert.equal((await row(table.requestId)).status,"awaiting_acceptance");assert.ok((await row(table.requestId)).comanda_id);
    const again=await post(mf,table,cookie);assert.equal(again.status,200);assert.equal(again.data.telegramConfirmed,true);assert.equal((await row(table.requestId)).attempts,1);
    const uncertainTable=payload(7,{phone:"51900000000",fulfillment:{type:"table"}});
    const unconfirmed=await post(mf,uncertainTable,cookie);assert.equal(unconfirmed.status,201);
    assert.equal(unconfirmed.data.telegramConfirmed,false);assert.equal(unconfirmed.data.tracking,true);
    assert.equal((await row(uncertainTable.requestId)).state,"uncertain");
    const repeated=await post(mf,uncertainTable,cookie);assert.equal(repeated.status,200);assert.equal(repeated.data.telegramConfirmed,false);
    assert.equal((await row(uncertainTable.requestId)).attempts,1);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.xtl_order_telegram_receipts WHERE request_id=$1",[uncertainTable.requestId])).rows[0].n,0);
    const linked=payload(5,{phone:"51900000000",linkAccount:true});
    assert.equal((await post(mf,linked)).status,401);
    assert.equal((await post(mf,linked,cookie)).status,201);assert.equal((await row(linked.requestId)).account_subject,"alpha");
    await c.query("REVOKE EXECUTE ON FUNCTION xtl_cutover.authorize_writer(bigint,text,text) FROM notifier");
    assert.equal((await (await mf.dispatchFetch(origin+"/api/order-config")).json()).siteKey,null);
    assert.equal((await post(mf,payload(6))).status,503);assert.equal(await row(payload(6).requestId),undefined);
    await c.query("GRANT EXECUTE ON FUNCTION xtl_cutover.authorize_writer(bigint,text,text) TO notifier");
    assert.equal(await move(11,"paused"),true);
    assert.equal((await post(mf,payload(6))).status,503);assert.equal(await row(payload(6).requestId),undefined);
    assert.equal(await move(12,"legacy"),true);
    console.log("PASS observed commercial modes with database fence: preorder confirmed/uncertain, guest delivery, exact CPF comanda notification/uncertainty/replay, optional account link without loyalty, no real provider");
  }finally{await blocked.dispose();await mf.dispose();}
}
async function testCompatibility(c, options, callbackURL, groupURL, noticeURL, consoleURL, pairingURL, panelReadURL, qaURL, qaCleanupURL, qaImageURL) {
  const worker = options.workers[0];
  // Miniflare v5 keeps bindings under worker.config.env. Preserve the
  // original options and build a distinct compatibility fixture.
  assert.equal(worker.config.env.DIGITAL_ORDERS_ENABLED.value,"true");
  const env = {...worker.config.env,...Object.fromEntries(Object.entries({
    XTL_CHECKOUT_COMPAT_SANDBOX:"true",DIGITAL_ORDERS_ENABLED:"false",UNIFIED_CPF_COMANDA_ENABLED:"true",
    DELIVERY_ACCOUNT_REQUIRED:"false",PANQUECOINS_CLUB_ENABLED:"true",
    XTL_TELEGRAM_RECEIPTS_SANDBOX:"true",XTL_TELEGRAM_CALLBACK_SANDBOX:"true",XTL_TELEGRAM_DETAIL_SANDBOX:"true",
    XTL_TELEGRAM_CALLBACK_SECRET:"q".repeat(48),XTL_TELEGRAM_CALLBACK_DATABASE_URL:callbackURL,
    XTL_TELEGRAM_GROUP_SANDBOX:"true",XTL_TELEGRAM_GROUP_DATABASE_URL:groupURL,XTL_TELEGRAM_BOT_USERNAME:"Panquecao_Bot",
    XTL_CRON_OWNER:"cloudflare",XTL_STORE_NOTICE_ENABLED:"true",XTL_STORE_NOTICE_SANDBOX:"true",
    XTL_STORE_NOTICE_DATABASE_URL:noticeURL,XTL_STORE_NOTICE_CHAT_ID:"-1001234567890",XTL_STORE_NOTICE_BOT_TOKEN:"1:"+"a".repeat(35),
    XTL_TELEGRAM_PANEL_READ_SANDBOX:"true",XTL_TELEGRAM_PANEL_READ_DATABASE_URL:panelReadURL,
    XTL_TELEGRAM_QA_IMAGE_SANDBOX:"true",XTL_TELEGRAM_QA_IMAGE_DATABASE_URL:qaImageURL,
    XTL_TELEGRAM_QA_CLEANUP_SANDBOX:"true",XTL_TELEGRAM_QA_CLEANUP_DATABASE_URL:qaCleanupURL,
    XTL_TELEGRAM_QA_SANDBOX:"true",XTL_TELEGRAM_QA_DATABASE_URL:qaURL,
    XTL_TELEGRAM_PAIRING_SANDBOX:"true",XTL_TELEGRAM_PAIR_DATABASE_URL:pairingURL,
    XTL_ASAAS_CONSOLE_ENABLED:"true",XTL_ASAAS_CONSOLE_NATIVE_SANDBOX:"true",XTL_ASAAS_CONSOLE_DATABASE_URL:consoleURL,ASAAS_SANDBOX_API_KEY:"fixture-console-only"
  }).map(([key,value])=>[key,{type:"text",value}]))};
  const compatOptions={...options,workers:[{...worker,config:{...worker.config,env}}]};
  const mf=new Miniflare(compatOptions);
  const origin="https://checkout.example";
  const cookie="__Host-dpc_"+Buffer.from("better-auth.session_token").toString("hex")+"=alpha";
  const payload=(prefix,patch={})=>({
    requestId:prefix+"-1111-4111-8111-111111111111",name:"Teste",phone:"51900000011",
    note:"",challenge:"good",fulfillment:{type:"pickup"},
    lines:[{category:"bebidas",product:"Suco",option:"Único",quantity:1,note:""}],...patch
  });
  const submit=async(body,session="")=>{
    const r=await mf.dispatchFetch(origin+"/api/whatsapp-intent",{
      method:"POST",headers:{origin,"content-type":"application/json",cookie:session},body:JSON.stringify(body)
    });
    return {status:r.status,body:await r.json()};
  };
  const row=async id=>(await c.query("SELECT o.status,o.telegram_state,o.account_subject,o.comanda_id::text,o.fulfillment,q.state,q.attempts FROM dp.orders o JOIN dp.xtl_order_outbox q USING(request_id) WHERE request_id=$1",[id])).rows[0];
  try {
    await c.query("UPDATE dp.store_operations SET manual_state='open',manual_override_until=now()+interval '1 hour' WHERE restaurant_id='opanquecao'");
    const settings=await (await mf.dispatchFetch(origin+"/api/order-config")).json();
    assert.equal(settings.digitalOrders,false);assert.equal(settings.cpfComanda,true);
    assert.equal(settings.deliveryAccountRequired,false);assert.equal(settings.panqueCoinsEnrollment,true);
    assert.equal(settings.testMode,true);assert.equal(settings.siteKey,"fixture");
    await c.query("INSERT INTO dp.staff(user_id,email,role,active) VALUES ('telegram-operator-fixture','telegram-operator@example.test','manager',true),('telegram-attendant-fixture','telegram-attendant@example.test','attendant',true),('telegram-disabled-fixture','telegram-disabled@example.test','manager',false)");
    await c.query("INSERT INTO dp.telegram_operator_links(staff_id,telegram_user_id) VALUES ('telegram-operator-fixture','1234'),('telegram-attendant-fixture','5678'),('telegram-disabled-fixture','7777')");
    const pickup=payload("ac1234a1"), sent=await submit(pickup);
    assert.equal(sent.status,201);assert.equal(sent.body.digital,false);assert.equal(sent.body.telegramConfirmed,true);
    assert.equal((await row(pickup.requestId)).status,"pending_customer");
    assert.equal((await row(pickup.requestId)).attempts,1);
    const duplicate=await submit(pickup);assert.equal(duplicate.status,201);assert.equal(duplicate.body.replayed,true);
    assert.equal((await row(pickup.requestId)).attempts,1);
    assert.equal((await submit({...pickup,note:"different"})).status,409);
    const receipt=(await c.query("SELECT chat_id::text,message_id::int FROM dp.xtl_order_telegram_receipts WHERE request_id=$1",[pickup.requestId])).rows[0];
    assert.deepEqual(receipt,{chat_id:"-1001234567890",message_id:21});
    const callback=async (action,order,patch={},secret="q".repeat(48))=>mf.dispatchFetch(origin+"/api/telegram-approval",{
      method:"POST",headers:{"content-type":"application/json","x-telegram-bot-api-secret-token":secret},
      body:JSON.stringify({callback_query:{id:"fixture-"+action,from:{id:1234,is_bot:false},message:{message_id:21,chat:{id:-1001234567890,type:"supergroup"},from:{id:1,is_bot:true}},data:action+":"+order.requestId,...patch}})
    });
    assert.equal((await callback("accept",pickup,{},"wrong")).status,403);
    assert.equal((await callback("accept",pickup,{message:{message_id:999,chat:{id:-1001234567890,type:"supergroup"},from:{id:1,is_bot:true}}})).status,200);
    assert.equal((await row(pickup.requestId)).status,"pending_customer");
    const edits=async()=>(await (await mf.dispatchFetch(origin+"/__qa/telegram-edits")).json());
    assert.deepEqual(await edits(),[]);
    assert.equal((await callback("accept",pickup,{message:{message_id:21,chat:{id:-1001234567890,type:"supergroup"},from:{id:2,is_bot:true}}})).status,200);
    assert.equal((await callback("accept",pickup,{from:{id:9999,is_bot:false}})).status,200);
    assert.equal((await callback("accept",pickup,{from:{id:7777,is_bot:false}})).status,200);
    assert.equal((await callback("reject",pickup,{from:{id:5678,is_bot:false}})).status,200);
    assert.equal((await row(pickup.requestId)).status,"pending_customer");
    assert.deepEqual(await edits(),[]);
    assert.equal((await callback("accept",pickup)).status,200);
    assert.equal((await row(pickup.requestId)).status,"accepted");
    const acceptedEdit=(await edits()).at(-1);
    assert.ok(acceptedEdit.text.includes("PEDIDO ACEITO"));
    assert.ok(JSON.stringify(acceptedEdit.keyboard).includes("ready:"));
    assert.ok(!JSON.stringify(acceptedEdit.keyboard).includes("accept:"));
    assert.equal((await callback("accept",pickup)).status,200);
    assert.equal((await callback("pay_cash",pickup)).status,200);
    assert.equal((await callback("pay_cash",pickup)).status,200);
    assert.equal((await callback("reject",pickup)).status,200);
    assert.equal((await row(pickup.requestId)).status,"accepted");
    assert.equal((await callback("ready",pickup)).status,200);
    assert.equal((await callback("finish",pickup)).status,200);
    assert.equal((await row(pickup.requestId)).status,"delivered");
    const finishedEdit=(await edits()).at(-1);
    assert.ok(finishedEdit.text.includes("PEDIDO CONCLUÍDO"));
    assert.ok(finishedEdit.text.includes("Pagamento: Dinheiro"));
    assert.ok(!JSON.stringify(finishedEdit.keyboard).includes("refresh:"));
    assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.order_events WHERE request_id=$1 AND actor_id='telegram-operator-fixture'",[pickup.requestId])).rows[0].n,4);
    const uncertain=payload("ac1234a2",{phone:"51900000012"});
    assert.equal((await submit(uncertain)).status,202);
    assert.equal((await submit(uncertain)).status,202);
    assert.equal((await row(uncertain.requestId)).state,"uncertain");
    assert.equal((await row(uncertain.requestId)).attempts,1);
    assert.equal((await c.query("SELECT 1 FROM dp.xtl_order_telegram_receipts WHERE request_id=$1",[uncertain.requestId])).rowCount,0);
    const fixedFee=payload("ac1234a8",{phone:"51900000018",fulfillment:{type:"delivery",city:"Nova Hartz",neighborhood:"Centro",street:"Rua Sintética",number:"8",complement:"",reference:""}});
    assert.equal((await submit(fixedFee)).status,201);
    assert.equal((await c.query("SELECT delivery_fee_cents FROM dp.orders WHERE request_id=$1",[fixedFee.requestId])).rows[0].delivery_fee_cents,1000);
    const delivery=payload("ac1234a3",{phone:"51900000013",fulfillment:{type:"delivery",city:"Nova Hartz",neighborhood:"__other__",otherNeighborhood:"Bairro QA sem taxa",street:"Rua Sintética",number:"1",complement:"",reference:""}});
    assert.equal((await submit(delivery)).status,201);
    assert.equal((await row(delivery.requestId)).account_subject,null);
    assert.equal((await c.query("SELECT delivery_fee_cents FROM dp.orders WHERE request_id=$1",[delivery.requestId])).rows[0].delivery_fee_cents,null);
    const group=async(message_id,text,patch={},secret="q".repeat(48))=>mf.dispatchFetch(origin+"/api/telegram-approval",{
      method:"POST",headers:{"content-type":"application/json","x-telegram-bot-api-secret-token":secret},
      body:JSON.stringify({message:{message_id,chat:{id:-1001234567890,type:"supergroup"},from:{id:1234,is_bot:false},text,...patch}})
    });
    const replies=async()=>(await (await mf.dispatchFetch(origin+"/__qa/telegram-group-replies")).json());
    assert.equal((await group(99,"/frete AC1234A3 12,50",{},"wrong")).status,403);
    assert.equal((await group(99,"/frete AC1234A3 99,99",{chat:{id:-1001234567891,type:"supergroup"}})).status,200);
    assert.deepEqual(await replies(),[]);
    assert.equal((await group(98,"/frete AC1234A3 99,99",{from:{id:9999,is_bot:false}})).status,200);
    assert.equal((await group(97,"/frete AC1234A3 99,99",{from:{id:5678,is_bot:false}})).status,200);
    assert.deepEqual(await replies(),[]);
    assert.equal((await group(99,"/frete@Panquecao_Bot AC1234A3 12,50")).status,200);
    assert.equal((await c.query("SELECT delivery_fee_cents FROM dp.orders WHERE request_id=$1",[delivery.requestId])).rows[0].delivery_fee_cents,1250);
    assert.equal((await replies()).length,1);
    assert.ok((await replies())[0].includes("12,50"));
    assert.equal((await group(99,"/frete AC1234A3 99,99")).status,200);
    assert.equal((await replies()).length,1);
    assert.equal((await c.query("SELECT delivery_fee_cents FROM dp.orders WHERE request_id=$1",[delivery.requestId])).rows[0].delivery_fee_cents,1250);
    assert.equal((await group(100,"/caixa hoje")).status,200);
    assert.equal((await replies()).length,2);
    assert.ok((await replies())[1].includes("RESUMO DE CAIXA"));
    assert.ok((await replies())[1].includes("Total registrado (recebido)"));
    assert.equal((await group(100,"/caixa hoje")).status,200);
    assert.equal((await replies()).length,2);
    assert.equal((await group(101,"/frete AC1234A3 99,99")).status,200);
    assert.equal((await c.query("SELECT delivery_fee_cents FROM dp.orders WHERE request_id=$1",[delivery.requestId])).rows[0].delivery_fee_cents,1250);
    assert.equal((await group(102,"/frete AC1234A8 99,99")).status,200);
    assert.equal((await c.query("SELECT delivery_fee_cents FROM dp.orders WHERE request_id=$1",[fixedFee.requestId])).rows[0].delivery_fee_cents,1000);
    assert.ok((await replies()).at(-1).includes("Pedido não localizado"));
    const linked=payload("ac1234a4",{phone:"51900000000",linkAccount:true});
    assert.equal((await submit(linked)).status,401);
    assert.equal((await submit({...linked,name:"Outro"},cookie)).status,403);
    assert.equal((await submit(linked,cookie)).status,201);
    assert.equal((await row(linked.requestId)).account_subject,"alpha");
    const table=payload("ac1234a5",{phone:"51900000000",fulfillment:{type:"table"}});
    assert.equal((await submit(table)).status,401);
    assert.equal((await submit({...table,fulfillment:{type:"table",table:"2"}},cookie)).status,400);
    const ordered=await submit(table,cookie);assert.equal(ordered.status,201);
    assert.equal(ordered.body.digital,true);
    const actual=await row(table.requestId);
    assert.equal(actual.status,"awaiting_acceptance");assert.equal(actual.account_subject,"alpha");
    assert.ok(actual.comanda_id);assert.deepEqual(actual.fulfillment,{type:"table"});
    assert.equal((await submit(table,cookie)).status,200);
    assert.equal((await submit({...table,requestId:"abcde123-1111-4111-8111-111111111111"},cookie)).status,409);
    const simultaneous=payload("ac1234a7",{phone:"51900000015"});
    const racing=await Promise.all([submit(simultaneous),submit(simultaneous)]);
    assert.ok(racing.some(r=>r.status===201));
    assert.ok(racing.every(r=>[201,202].includes(r.status)));
    assert.equal((await row(simultaneous.requestId)).attempts,1);
    assert.equal((await submit(simultaneous)).status,201);
    await c.query("UPDATE dp.store_operations SET manual_state='closed' WHERE restaurant_id='opanquecao'");
    assert.equal((await submit(payload("ac1234a6",{phone:"51900000014"}))).status,423);
    assert.equal(await row("ac1234a6-1111-4111-8111-111111111111"),undefined);
    const notice=async()=>mf.dispatchFetch(origin+"/__qa/store-notice");
    const notices=async()=>(await (await mf.dispatchFetch(origin+"/__qa/store-notices")).json());
    assert.equal((await notice()).status,200);assert.equal((await notice()).status,200);assert.deepEqual(await notices(),[]);
    const setState=async state=>c.query("UPDATE dp.store_operations SET manual_state=$1,revision=revision+1,manual_override_until=now()+interval '1 hour' WHERE restaurant_id='opanquecao'",[state]);
    await setState("open");
    const ticks=await Promise.all([notice(),notice()]);
    assert.ok(ticks.every(r=>r.status===200));
    await notice(); // a boundary-stale observation is safe to check again
    assert.equal((await notices()).length,1);assert.match((await notices())[0],/Panquecão aberto/);
    await setState("closed");assert.equal((await notice()).status,200);await notice();
    assert.equal((await notices()).length,2);assert.match((await notices())[1],/Panquecão fechado/);
    await setState("open");
    let uncertainTick=await notice();
    if(uncertainTick.status===200&&(await notices()).length===2)uncertainTick=await notice();
    assert.equal(uncertainTick.status,503);assert.equal((await notice()).status,200);
    assert.equal((await notices()).length,3);
    assert.deepEqual((await c.query("SELECT state FROM dp.xtl_store_notice_events ORDER BY id")).rows.map(x=>x.state),["sent","sent","uncertain"]);
    console.log("PASS store notice Worker baseline, transition, concurrent ticks, uncertainty and no duplicate");
    // The existing production constraint restricts admin to the actual owner.
    // Substitute a synthetic owner only in this disposable test database.
    await c.query("UPDATE dp.staff SET active=true,role='manager' WHERE user_id='staff-fixture'");
    const consoleCall=(body,query="",session="better-auth.session_token=staff",from=origin)=>mf.dispatchFetch(origin+"/api/asaas-sandbox"+query,{
      method:body?"POST":"GET",headers:{origin:from,cookie:session,"content-type":"application/json"},body:body?JSON.stringify(body):undefined
    });
    assert.equal((await consoleCall(null,"","")).status,401);
    assert.equal((await consoleCall(null)).status,403);
    await c.query("ALTER TABLE dp.staff DROP CONSTRAINT staff_role_check; ALTER TABLE dp.staff ADD CONSTRAINT staff_role_check CHECK (role IN ('admin','manager','attendant','kitchen','courier') AND (role<>'admin' OR lower(email)='owner@example.test')); UPDATE dp.staff SET role='admin' WHERE user_id='staff-fixture'");
    assert.equal((await consoleCall(null)).status,200);
    assert.equal((await consoleCall({action:"check_sandbox_connection"}, "", "better-auth.session_token=staff","https://other.invalid")).status,403);
    const check=await (await consoleCall({action:"check_sandbox_connection"})).json();
    assert.deepEqual(check,{connected:true,httpStatus:200,providerCode:"OK",environment:"sandbox"});
    const checkout=await consoleCall({action:"create_sandbox_checkout",scenario:"pix"});
    assert.equal(checkout.status,201);const created=await checkout.json();
    assert.equal(created.amountCents,500);assert.match(created.link,/^https:\/\/sandbox\.asaas\.com\/000\/checkoutSession\/show\/console_dp-sandbox-/);
    const reused=await consoleCall({action:"create_sandbox_checkout",scenario:"pix"});
    assert.equal(reused.status,200);assert.equal((await reused.json()).link,created.link);
    const deniedCheckout=await consoleCall({action:"create_sandbox_checkout",scenario:"credit_card"});
    assert.equal(deniedCheckout.status,503);assert.equal((await deniedCheckout.json()).providerCode,"fixture_declined");
    const uncertainRecord=(await c.query("SELECT id::text FROM dp.asaas_sandbox WHERE created_by='staff-fixture' AND scenario='credit_card' AND status='uncertain'")).rows[0].id;
    const review={action:"confirm_absent_sandbox_checkout",recordId:uncertainRecord,confirmation:"CONFIRMO_AUSENCIA_NO_ASAAS"};
    assert.equal((await consoleCall(review)).status,409);
    await c.query("UPDATE dp.asaas_sandbox SET created_at=now()-interval '3 minutes' WHERE id=$1",[uncertainRecord]);
    assert.equal((await consoleCall({...review,confirmation:"bad"})).status,400);
    assert.equal((await consoleCall(review)).status,200);
    assert.equal((await consoleCall(review)).status,409);
    const history=await (await consoleCall(null,"?view=history")).json();
    assert.equal(history.checkouts.length,2);
    assert.ok(history.checkouts.every(x=>x.provider_checkout_id===undefined&&x.id===undefined));
    const setup=(body,session="better-auth.session_token=staff",from=origin)=>mf.dispatchFetch(origin+"/api/telegram-approval?setup=1",{
      method:body?"POST":"GET",headers:{origin:from,cookie:session,"content-type":"application/json"},body:body?JSON.stringify(body):undefined
    });
    assert.equal((await setup(null,"")).status,401);
    assert.equal((await setup({action:"begin"},"better-auth.session_token=staff","https://other.invalid")).status,403);
    assert.deepEqual(await (await setup(null)).json(),{linked:false,canConfigure:true,webhook:"missing"});
    assert.equal((await setup({action:"test",confirmed:true})).status,409);
    const start=await setup({action:"begin"});assert.equal(start.status,200);
    const link=(await start.json()).url;
    assert.match(link,/^https:\/\/t\.me\/Panquecao_Fixture_Bot\?start=[A-Za-z0-9_-]{43}$/);
    const code=new URL(link).searchParams.get("start");
    const saved=(await c.query("SELECT pairing_hash FROM dp.telegram_operator_links WHERE staff_id='staff-fixture'")).rows[0].pairing_hash;
    assert.match(saved,/^[0-9a-f]{64}$/);assert.notEqual(saved,code);
    const redeem=(secret="q".repeat(48),chat=4321)=>mf.dispatchFetch(origin+"/api/telegram-approval",{
      method:"POST",headers:{"content-type":"application/json","x-telegram-bot-api-secret-token":secret},
      body:JSON.stringify({message:{chat:{type:"private",id:chat},from:{id:4321,is_bot:false},text:"/start "+code}})
    });
    assert.equal((await redeem("wrong")).status,403);
    assert.equal((await redeem("q".repeat(48),4322)).status,200);
    assert.equal((await (await setup(null)).json()).linked,false);
    assert.equal((await redeem()).status,200);
    assert.deepEqual(await (await setup(null)).json(),{linked:true,canConfigure:true,webhook:"active"});
    const orderCountBeforeQA=(await c.query("SELECT count(*)::int AS n FROM dp.orders")).rows[0].n;
    assert.equal((await setup({action:"test"})).status,400);
    const qaLaunch=await setup({action:"test",confirmed:true});assert.equal(qaLaunch.status,200);
    const qaOrder=await qaLaunch.json();assert.equal(qaOrder.messageConfirmed,true);assert.equal(qaOrder.imageConfirmed,true);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.orders")).rows[0].n,orderCountBeforeQA);
    const qaClick=(action,mid=92,sender=4321)=>mf.dispatchFetch(origin+"/api/telegram-approval",{
      method:"POST",headers:{"content-type":"application/json","x-telegram-bot-api-secret-token":"q".repeat(48)},
      body:JSON.stringify({callback_query:{id:"fixture-qa-"+action,from:{id:sender,is_bot:false},message:{message_id:mid,chat:{id:-1001234567890,type:"supergroup"},from:{id:1,is_bot:true}},data:"qa:"+action+":"+qaOrder.id}})
    });
    const qaState=async()=>(await c.query("SELECT status FROM dp.telegram_qa_orders WHERE id=$1",[qaOrder.id])).rows[0].status;
    assert.equal((await qaClick("accept",93)).status,200);assert.equal(await qaState(),"awaiting_acceptance");
    assert.equal((await qaClick("accept",92,9999)).status,200);assert.equal(await qaState(),"awaiting_acceptance");
    assert.equal((await qaClick("accept")).status,200);assert.equal(await qaState(),"accepted");
    assert.equal((await qaClick("accept")).status,200);assert.equal(await qaState(),"accepted");
    assert.equal((await qaClick("ready")).status,200);assert.equal(await qaState(),"completed");
    assert.equal((await qaClick("dispatch")).status,200);assert.equal(await qaState(),"out_for_delivery");
    assert.equal((await qaClick("deliver")).status,200);assert.equal(await qaState(),"delivered");
    const qaMessages=(await (await mf.dispatchFetch(origin+"/__qa/qa-calls")).json());
    assert.equal(qaMessages.filter(q=>q.method==="sendMessage").length,1);
    assert.equal(qaMessages.filter(q=>q.method==="sendPhoto").length,1);
    assert.equal((await c.query("SELECT image_confirmed FROM dp.telegram_qa_orders WHERE id=$1",[qaOrder.id])).rows[0].image_confirmed,true);
    assert.equal(qaMessages.at(-1).method,"editMessageText");assert.match(qaMessages.at(-1).text,/Concluído/);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.orders")).rows[0].n,orderCountBeforeQA);
    console.log("PASS synthetic QA launch and receipt bound transitions, no commercial order or charge");
    await c.query("INSERT INTO dp.telegram_qa_removals(id,message_id,created_at) VALUES(gen_random_uuid(),92,now()),(gen_random_uuid(),93,now()),(gen_random_uuid(),999,now())");
    assert.equal((await setup({action:"clean_qa"})).status,400);
    const cleaned=await setup({action:"clean_qa",confirmed:true});assert.equal(cleaned.status,200);
    assert.deepEqual(await cleaned.json(),{removed:2,uncertain:0});
    assert.deepEqual(await (await setup({action:"clean_qa",confirmed:true})).json(),{removed:0,uncertain:0});
    const deletions=(await (await mf.dispatchFetch(origin+"/__qa/qa-calls")).json()).filter(x=>x.method==="deleteMessage");
    assert.deepEqual(deletions.sort((a,b)=>a.message_id-b.message_id),[{method:"deleteMessage",message_id:92},{method:"deleteMessage",message_id:93}]);
    assert.deepEqual((await c.query("SELECT message_id::int,removed_at IS NOT NULL AS removed FROM dp.telegram_qa_removals ORDER BY message_id")).rows,[{message_id:92,removed:true},{message_id:93,removed:true},{message_id:999,removed:false}]);
    console.log("PASS cleanup only queued QA with verified receipt, exact Telegram confirmation and no duplicate");
    assert.equal((await redeem()).status,200);
    assert.equal((await setup({action:"revoke"})).status,400);
    assert.equal((await setup({action:"revoke",confirmed:true})).status,200);
    assert.equal((await redeem()).status,200);
    assert.equal((await (await setup(null)).json()).linked,false);
    console.log("PASS native Telegram pairing, hashed one-time code, private sender, replay and explicit revocation");
    const panelSend=(update,secret="q".repeat(48))=>mf.dispatchFetch(origin+"/api/telegram-approval",{
     method:"POST",headers:{"content-type":"application/json","x-telegram-bot-api-secret-token":secret},body:JSON.stringify(update)
    });
    const panelMenu={update_id:701,message:{message_id:701,chat:{type:"supergroup",id:-1001234567890},from:{id:4321,is_bot:false},text:"/painel"}};
    assert.equal((await panelSend(panelMenu,"bad")).status,403);
    assert.equal((await panelSend(panelMenu)).status,200);
    assert.equal((await panelSend(panelMenu)).status,200);
    assert.equal((await c.query("SELECT count(*)::int n FROM dp.xtl_tg_panel_updates WHERE update_id=701")).rows[0].n,1);
    assert.equal((await c.query("SELECT count(*)::int n FROM dp.xtl_tg_panel_messages WHERE message_id=91")).rows[0].n,1);
    const panelClick={update_id:702,callback_query:{id:"fixture-panel",from:{id:4321,is_bot:false},message:{message_id:91,chat:{id:-1001234567890,type:"supergroup"},from:{id:1,is_bot:true}},data:"bo:d:cozinha"}};
    assert.equal((await panelSend(panelClick)).status,200);
    assert.equal((await c.query("SELECT count(*)::int n FROM dp.xtl_tg_panel_updates WHERE update_id=702")).rows[0].n,1);
    const forged=structuredClone(panelClick);forged.update_id=703;forged.callback_query.message.message_id=92;
    assert.equal((await panelSend(forged)).status,200);
    assert.equal((await c.query("SELECT count(*)::int n FROM dp.xtl_tg_panel_updates WHERE update_id=703")).rows[0].n,0);
    const badOp=structuredClone(panelClick);badOp.update_id=704;badOp.callback_query.data="bo:op:customer_save";
    assert.equal((await panelSend(badOp)).status,200);
    assert.equal((await c.query("SELECT count(*)::int n FROM dp.xtl_tg_panel_updates WHERE update_id=704")).rows[0].n,0);
    const calls=await (await mf.dispatchFetch(origin+"/__qa/panel-calls")).json();
    assert.deepEqual(calls.map(c=>c.method),["sendMessage","editMessageText"]);
    assert.match(calls[0].text,/PANQUECÃO/);assert.match(calls[1].text,/Cozinha/);
    assert.ok(!JSON.stringify(calls).includes("customer_save"));
    console.log("PASS Telegram read-only menu, confirmed receipt and dedup, scoped navigation and denied mutation");
    const dailyBaseline=(await c.query("SELECT xtl_tg_panel.daily(-1001234567890,705,4321,NULL) AS r")).rows[0].r;
    assert.equal(dailyBaseline.status,200);
    const date=dailyBaseline.snapshot.date;
    await c.query("INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,amount_cents,payment_status,paid_on,payload_hash,created_by) VALUES(gen_random_uuid(),$1,'staff','Fixture private paid',5010,'paid',$1,repeat('a',64),'staff-fixture'),(gen_random_uuid(),$1,'spoilage','Fixture private loss',450,'not_applicable',NULL,repeat('b',64),'staff-fixture')",[date]);
    await c.query("INSERT INTO dp.operating_cost_records(id,occurred_on,category,description,amount_cents,payment_status,due_on,payload_hash,created_by) VALUES(gen_random_uuid(),$1,'rent','Fixture private due',2300,'pending',$1,repeat('c',64),'staff-fixture')",[date]);
    await c.query("INSERT INTO dp.ingredient_purchases(id,ingredient_id,purchased_on,supplier,quantity_base,total_cents,payload_hash,created_by) VALUES(gen_random_uuid(),'12345678-1234-4123-8123-123456789abc',$1,'Fixture private supplier',1,1250,repeat('d',64),'staff-fixture')",[date]);
    const daily=(await c.query("SELECT xtl_tg_panel.daily(-1001234567890,706,4321,NULL) AS r")).rows[0].r;
    for(const [k,v] of Object.entries({spent:5010,due:2300,purchases:1250,losses:450}))assert.equal(Number(daily.expenses[k]),Number(dailyBaseline.expenses[k])+v);
    const dayClick=structuredClone(panelClick);dayClick.update_id=707;dayClick.callback_query.data="bo:d:dia";
    assert.equal((await panelSend(dayClick)).status,200);
    const dailyCall=(await (await mf.dispatchFetch(origin+"/__qa/panel-calls")).json()).at(-1);
    assert.match(dailyCall.text,/Despesas pagas:/);assert.match(dailyCall.text,/não calcula lucro/);
    assert.ok(!dailyCall.text.includes("Fixture private"));
    assert.equal((await c.query("SELECT xtl_tg_panel.daily(-1001234567890,707,4321,91) AS r")).rows[0].r.duplicate,true);
    console.log("PASS daily report scoped aggregate, separate expenses and purchases, valid payment and loss totals");
    await c.query("UPDATE dp.staff SET role='manager',active=false WHERE user_id='staff-fixture'");
    console.log("PASS Asaas console native admin auth, sandbox provider, fixed amount, reuse, uncertain review, scoped history");
    console.log("PASS compatibility Worker: WhatsApp confirmation/uncertainty, guest delivery, scoped CPF registration, replay and closed store");
  } finally { await mf.dispose(); }
}
async function testNightly(c,database) {
  const denied = error => error.code==="42501";
  const day=async(t)=>(await c.query("SELECT xtl_nightly.report_day($1)::text AS d",[t])).rows[0].d;
  assert.equal(await day("2030-01-02T02:05:00Z"),"2030-01-01");
  assert.equal(await day("2030-01-02T03:59:00Z"),"2030-01-01");
  assert.equal(await day("2030-01-02T04:00:00Z"),null);
  assert.equal(await day("2030-01-02T01:59:00Z"),null);
  const id=n=>"d100000"+n+"-1111-4111-8111-111111111111";
  const add=async(n,created,paid,method,amount,status="delivered",settled="2030-01-01")=>c.query(
    "INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,subtotal_cents,payment_status,payment_method,paid_at,created_at,settled_business_date,payload_sha256) SELECT $1::text::uuid,upper(substr($1::text,1,8)),id,'site',$6,'sent','[{}]',jsonb_build_object('type','pickup'),$5,CASE WHEN $3::timestamptz IS NULL AND $4::text IS NULL THEN 'pending' ELSE 'paid' END,$4,$3,$2,$7,repeat('a',64) FROM dp.customers LIMIT 1",
    [id(n),created,paid,method,amount,status,settled]);
  await add(1,"2030-01-02T01:10Z","2030-01-02T01:20Z","pix",8000);
  await add(2,"2030-01-02T01:11Z",null,null,5000,"accepted",null);
  await add(3,"2030-01-02T01:11Z","2030-01-02T03:01Z","cash",3500);
  await add(4,"2030-01-02T01:11Z","2030-01-02T01:30Z","credit",7000);
  await c.query("INSERT INTO dp.reporting_order_exclusions(request_id,reason) VALUES($1,'fixture')",[id(4)]);
  await add(5,"2030-01-02T01:10Z",null,"cash",2500);
  const other=await db(database);
  const claim=async(client,t)=>(await client.query("SELECT xtl_nightly.claim_at($1) AS s",[t])).rows[0].s;
  try {
    const race=await Promise.all([claim(c,"2030-01-02T02:05Z"),claim(other,"2030-01-02T02:05Z")]);
    assert.equal(race.filter(x=>x!==null).length,1);
    const snapshot=race.find(Boolean);
    assert.equal(snapshot.paid_total,8000);assert.equal(snapshot.pix,8000);assert.equal(snapshot.cash,0);
    assert.equal(snapshot.unpaid_cents,5000);assert.equal(snapshot.late_payments,1);assert.equal(snapshot.undated_payments,1);assert.equal(snapshot.excluded_payments,1);
    assert.equal(await claim(c,"2030-01-02T03:10Z"),null);
    const finish=async(date,state,message)=>(await c.query("SELECT xtl_nightly.finish($1,$2,$3) AS ok",[date,state,message])).rows[0].ok;
    assert.equal(await finish("2030-01-01","sent",null),false);
    assert.equal(await finish("2030-01-01","sent",123),true);
    assert.equal(await finish("2030-01-01","uncertain",null),false);
    assert.ok(await claim(c,"2030-01-03T02:05Z"));
    assert.equal(await finish("2030-01-02","uncertain",123),false);
    assert.equal(await finish("2030-01-02","uncertain",null),true);
    assert.equal(await claim(c,"2030-01-03T03:00Z"),null);
    const pass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE nightly_fixture LOGIN PASSWORD '"+pass+"'; GRANT USAGE ON SCHEMA xtl_nightly TO nightly_fixture; GRANT EXECUTE ON FUNCTION xtl_nightly.claim(),xtl_nightly.finish(date,text,bigint) TO nightly_fixture");
    const restricted=await db(database,"nightly_fixture",pass);
    try {
      await assert.rejects(restricted.query("SELECT * FROM dp.orders"),denied);
      await assert.rejects(restricted.query("SELECT xtl_nightly.claim_at($1)",["2030-01-04T02:05Z"]),denied);
      await assert.rejects(restricted.query("SELECT xtl_nightly.snapshot($1)",["2030-01-01"]),denied);
      assert.equal((await restricted.query("SELECT xtl_nightly.finish('2030-01-01','uncertain',NULL) AS ok")).rows[0].ok,false);
    } finally {await restricted.end();}
  } finally {await other.end();}
  console.log("PASS nightly cash SQL: closing window, actual received totals, exclusions, concurrent single claim, uncertain no resend, least privilege");
}
const read = (f) => fs.readFileSync(f, "utf8");
const sql = (f) =>
  read("rust/worker/tests/" + f)
    .replace(/^\\set.*$/gm, "")
    .replace(/^\\ir (.*)$/gm, (_, f) => sql(f));
async function db(
  database,
  user = "fixture",
  password = read(tmp + "/password").trim(),
) {
  const c = new pg.Client({
    host: "127.0.0.1",
    port: 55433,
    user,
    password,
    database,
  });
  await c.connect();
  return c;
}
const admin = await db("postgres");

for (const name of ["delivery", "checkout", "migrations"]) {
  const database = name + Date.now();
  await admin.query("CREATE DATABASE " + database);
  const c = await db(database);
  if (name === "migrations") {
    for (const file of [
      "001_backoffice",
      "004_operational_roles",
      "013_store_hours",
      "014_customer_accounts",
      "100_customer_cpf_delivery",
      "101_presential_guest",
      "102_account_order_contacts",
      "103_catalog_availability",
      "104_panquecoins_enrollment",
      "121_reporting_order_scope",
      "123_ingredient_purchases",
      "124_operating_costs",
      "125_treasury",
    ]) {
      await c.query(read("neon/migrations/" + file + ".sql"));
    }
    await c.query(`
 INSERT INTO dp.staff(user_id,email,role) VALUES('fixture','fixture@example.test','manager');
 INSERT INTO dp.catalog(id,data) VALUES('opanquecao','{"categorias":[{"id":"bebidas","itens":[{"nome":"Suco","preco":"R$ 10,50"}]}]}');
 INSERT INTO dp.store_operations(restaurant_id,accepting_orders,weekly_schedule,manual_state,manual_override_until,updated_by)
 VALUES('opanquecao',true,'{"0":[],"1":[],"2":[],"3":[],"4":[],"5":[],"6":[]}','open',now()+interval '1 hour','fixture');
 `);
    for (const file of [
      "105_xtl_order_outbox",
      "106_xtl_notification_worker",
      "107_xtl_checkout_permissions",
      "108_xtl_delivery_status",
    ])
      await c.query(sql("sql/" + file + ".sql"));
    const pass = randomBytes(16).toString("hex");
    const readPass = randomBytes(16).toString("hex");
    await c.query(
      "CREATE ROLE checkout_login LOGIN PASSWORD '" +
        pass +
        "' IN ROLE xtl_checkout_access",
    );
    await c.query(
      "CREATE ROLE tracker LOGIN PASSWORD '" +
        readPass +
        "' IN ROLE xtl_delivery_access",
    );
    const reader = await db(database, "tracker", readPass);
    const writer = await db(database, "checkout_login", pass);
    const denied = (error) => error.code === "42501";
    await assert.rejects(
      reader.query("SELECT contact_phone FROM dp.orders"),
      denied,
    );
    await assert.rejects(
      reader.query("SELECT xtl_checkout.lock_sources()"),
      denied,
    );
    await assert.rejects(
      writer.query("SELECT xtl_delivery.status_for(NULL)"),
      denied,
    );
    await assert.rejects(
      writer.query("SELECT * FROM xtl_notify.claim_order()"),
      denied,
    );
    await writer.end();
    console.log("Separate roles passed");
    for (const file of ["110_xtl_customer_read.sql","111_xtl_account_auth.sql","112_account_address.sql"])
      await c.query(sql(file));
    for (const migration of ["002_staff_otp_throttle","003_asaas_uncertain_reconciliation"])
      await c.query(read("neon/migrations/"+migration+".sql"));
    const payPass = randomBytes(16).toString("hex");
    await c.query("CREATE ROLE pay_fixture LOGIN PASSWORD '"+payPass+"'");
    await c.query("GRANT USAGE ON SCHEMA dp TO pay_fixture; GRANT SELECT,INSERT(external_ref,amount_cents,created_by,scenario),UPDATE(status,provider_checkout_id,changed_at,reviewed_at,reviewed_by,review_note) ON dp.asaas_sandbox TO pay_fixture; GRANT SELECT,INSERT ON dp.asaas_events TO pay_fixture");
    await c.query(sql("sql/113_order_payment.sql"));
    const accountPass = randomBytes(16).toString("hex");
    await c.query("CREATE ROLE account_login LOGIN PASSWORD '" + accountPass +
      "' IN ROLE xtl_account_access, xtl_customer_read_access");
    const restricted = await db(database,"account_login",accountPass);
    await assert.rejects(restricted.query("SELECT * FROM dp.customer_accounts"), denied);
    await restricted.end();
    const notifyPass = randomBytes(16).toString("hex");
    await c.query(
      "CREATE ROLE notifier LOGIN PASSWORD '" +
        notifyPass +
        "' IN ROLE xtl_notify_access",
    );
    await c.query(read("neon/migrations/011_ad_contracts.sql"));
    await c.query(read("rust/worker/hml/117_panel_reads.sql"));
    await c.query(read("rust/worker/hml/118_staff_otp.sql"));
    await c.query(read("rust/worker/hml/119_catalog_write.sql"));
    await c.query(read("rust/worker/hml/120_panel_data.sql"));
    await c.query(read("rust/worker/hml/121_panel_store.sql"));
    await c.query(read("rust/worker/hml/122_panel_dashboard.sql"));
    await c.query(read("rust/worker/hml/123_panel_lite_read.sql"));
    await c.query(read("rust/worker/hml/124_panel_fee.sql"));
    const statusSql=read("rust/worker/hml/125_panel_order_status.sql");
    const cities=JSON.parse(read("delivery-areas.json")).prepaidPixCities;
    assert.deepEqual([...statusSql.match(/existing\.fulfillment->>'city' IN \(([^)]+)\)/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1]),cities);
    await c.query(statusSql);
    const paidSql=read("rust/worker/hml/126_panel_order_paid.sql");
    assert.deepEqual([...paidSql.match(/existing\.fulfillment->>'city' IN \(([^)]+)\)/)[1].matchAll(/'([^']+)'/g)].map(m=>m[1]),cities);
    await c.query(paidSql);
    await c.query(read("rust/worker/hml/127_panel_customer_save.sql"));
    await c.query(read("rust/worker/hml/128_panel_account_search.sql"));
    await c.query(read("rust/worker/hml/129_panel_ingredient_purchases.sql"));
    await c.query(read("rust/worker/hml/130_panel_ingredient_purchase_save.sql"));
    await c.query(read("rust/worker/hml/131_panel_ingredient_purchase_void.sql"));
    await c.query(read("rust/worker/hml/132_panel_operating_costs_read.sql"));
    await c.query(read("rust/worker/hml/133_panel_operating_cost_save.sql"));
    await c.query(read("rust/worker/hml/134_panel_operating_cost_pay.sql"));
    await c.query(read("rust/worker/hml/135_panel_operating_cost_void.sql"));
    await c.query(read("rust/worker/hml/136_panel_treasury_read.sql"));
    await c.query(read("rust/worker/hml/137_panel_treasury_save.sql"));
    await c.query(read("rust/worker/hml/138_panel_treasury_settle.sql"));
    await c.query(read("rust/worker/hml/139_panel_treasury_void.sql"));
    await c.query(read("rust/worker/hml/140_panel_treasury_snapshot.sql"));
    await c.query("INSERT INTO dp.staff(user_id,email,role) VALUES('staff-fixture','owner@example.test','manager')");
    await c.query("INSERT INTO dp.ad_contracts(slot,advertiser,contract_ref,contact,starts_on,ends_on,due_on,amount_cents,state,headline,description,created_by,updated_by) VALUES(2,'Fixture','fixture','private',current_date-1,current_date+1,current_date,100,'active','Fixture','Synthetic ad','fixture','fixture')");
    const panelPass=randomBytes(16).toString("hex"), playlistPass=randomBytes(16).toString("hex"), catalogPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE session_fixture LOGIN PASSWORD '"+panelPass+"'; CREATE ROLE playlist_fixture LOGIN PASSWORD '"+playlistPass+"'");
    await c.query("GRANT USAGE ON SCHEMA dp TO session_fixture; GRANT SELECT(user_id,email,role,active) ON dp.staff TO session_fixture; GRANT USAGE ON SCHEMA xtl_public TO playlist_fixture; GRANT EXECUTE ON FUNCTION xtl_public.ad_playlist() TO playlist_fixture");
    await c.query("CREATE ROLE catalog_fixture LOGIN PASSWORD '"+catalogPass+"'; GRANT USAGE ON SCHEMA dp TO catalog_fixture; GRANT SELECT(id,data,revision,updated_at) ON dp.catalog TO catalog_fixture");
    const storeReadPass=randomBytes(16).toString("hex"),storeWritePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE store_reader_fixture LOGIN PASSWORD '"+storeReadPass+"'; GRANT USAGE ON SCHEMA xtl_panel_store TO store_reader_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_store.get(text,text) TO store_reader_fixture");
    await c.query("CREATE ROLE store_writer_fixture LOGIN PASSWORD '"+storeWritePass+"'; GRANT USAGE ON SCHEMA xtl_panel_store TO store_writer_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_store.save(text,text,integer,jsonb,boolean,text,integer,jsonb) TO store_writer_fixture");
    const sr=await db(database,"store_reader_fixture",storeReadPass);
    await assert.rejects(sr.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(sr.query("UPDATE dp.store_operations SET accepting_orders=true"),denied);
    await assert.rejects(sr.query("SELECT xtl_panel_store.save(NULL,NULL,NULL,NULL,NULL,NULL,NULL,NULL)"),denied);
    await sr.end();
    const sw=await db(database,"store_writer_fixture",storeWritePass);
    await assert.rejects(sw.query("SELECT * FROM dp.customers"),denied);
    await assert.rejects(sw.query("UPDATE dp.store_operations SET accepting_orders=true"),denied);
    await sw.end();
    const dashPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE dashboard_fixture LOGIN PASSWORD '"+dashPass+"'; GRANT USAGE ON SCHEMA xtl_panel_dashboard TO dashboard_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_dashboard.get(text,text,boolean) TO dashboard_fixture");
    const dc=await db(database,"dashboard_fixture",dashPass);
    await assert.rejects(dc.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(dc.query("SELECT * FROM dp.cash_closings"),denied);
    await assert.rejects(dc.query("UPDATE dp.orders SET status='cancelled'"),denied);
    assert.equal((await dc.query("SELECT xtl_panel_dashboard.get('missing','owner@example.test',true) AS result")).rows[0].result.status,403);
    await dc.end();
    const liteReadPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE lite_read_fixture LOGIN PASSWORD '"+liteReadPass+"'; GRANT USAGE ON SCHEMA xtl_panel_lite TO lite_read_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_lite.read(text,text,text,jsonb) TO lite_read_fixture");
    const liteReadClient=await db(database,"lite_read_fixture",liteReadPass);
    await assert.rejects(liteReadClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(liteReadClient.query("UPDATE dp.orders SET status='cancelled'"),denied);
    await assert.rejects(liteReadClient.query("SELECT * FROM dp.staff"),denied);
    assert.equal((await liteReadClient.query("SELECT xtl_panel_lite.read('missing','owner@example.test','delivery_map','{}') AS result")).rows[0].result.status,403);
    await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");
    assert.equal((await liteReadClient.query("SELECT xtl_panel_lite.read('staff-fixture','owner@example.test','delivery_map','{}') AS result")).rows[0].result.status,403);
    await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    assert.equal((await liteReadClient.query("SELECT xtl_panel_lite.read('staff-fixture','owner@example.test','account_history','{\"subject\":\"x\"}') AS result")).rows[0].result.status,400);

    await liteReadClient.end();
    const feePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE fee_fixture LOGIN PASSWORD '"+feePass+"'; GRANT USAGE ON SCHEMA xtl_panel_fee TO fee_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_fee.change_fee(text,text,text,integer,boolean,text,integer) TO fee_fixture");
    const feeClient=await db(database,"fee_fixture",feePass);
    await assert.rejects(feeClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(feeClient.query("UPDATE dp.orders SET delivery_fee_cents=0"),denied);
    await assert.rejects(feeClient.query("SELECT * FROM dp.staff"),denied);
    assert.equal((await feeClient.query("SELECT xtl_panel_fee.change_fee('missing','owner@example.test','12345678-1234-4123-8123-123456789abc',100,false,NULL,NULL) AS result")).rows[0].result.status,403);
    await c.query("UPDATE dp.staff SET role='attendant' WHERE user_id='staff-fixture'");
    assert.equal((await feeClient.query("SELECT xtl_panel_fee.change_fee('staff-fixture','owner@example.test','12345678-1234-4123-8123-123456789abc',100,false,NULL,NULL) AS result")).rows[0].result.status,403);
    await c.query("UPDATE dp.staff SET role='manager' WHERE user_id='staff-fixture'");
    assert.equal((await feeClient.query("SELECT xtl_panel_fee.change_fee('staff-fixture','owner@example.test','12345678-1234-4123-8123-123456789abc',10001,false,NULL,NULL) AS result")).rows[0].result.status,400);
    await feeClient.end();
    const statusPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE status_fixture LOGIN PASSWORD '"+statusPass+"'; GRANT USAGE ON SCHEMA xtl_panel_status TO status_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_status.transition(text,text,text,text,boolean,text,integer) TO status_fixture");
    const statusClient=await db(database,"status_fixture",statusPass);
    await assert.rejects(statusClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(statusClient.query("UPDATE dp.orders SET status='accepted'"),denied);
    await assert.rejects(statusClient.query("SELECT * FROM dp.staff"),denied);
    assert.equal((await statusClient.query("SELECT xtl_panel_status.transition('missing','owner@example.test','12345678-1234-4123-8123-123456789abc','accepted',false,NULL,NULL) AS result")).rows[0].result.status,403);
    await statusClient.end();
    const paidPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE paid_fixture LOGIN PASSWORD '"+paidPass+"'; GRANT USAGE ON SCHEMA xtl_panel_paid TO paid_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_paid.register_received(text,text,text,text,boolean,boolean,text,integer) TO paid_fixture");
    const paidClient=await db(database,"paid_fixture",paidPass);
    await assert.rejects(paidClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(paidClient.query("UPDATE dp.orders SET payment_status='paid'"),denied);
    await assert.rejects(paidClient.query("SELECT * FROM dp.staff"),denied);
    assert.equal((await paidClient.query("SELECT xtl_panel_paid.register_received('missing','owner@example.test','12345678-1234-4123-8123-123456789abc','pix',true,false,NULL,NULL) AS result")).rows[0].result.status,403);
    await paidClient.end();
    const customerWritePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE customer_writer_fixture LOGIN PASSWORD '"+customerWritePass+"'; GRANT USAGE ON SCHEMA xtl_panel_customer TO customer_writer_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_customer.save(text,text,text,text,text,text) TO customer_writer_fixture");
    const customerWriter=await db(database,"customer_writer_fixture",customerWritePass);
    await assert.rejects(customerWriter.query("SELECT * FROM dp.customers"),denied);
    await assert.rejects(customerWriter.query("UPDATE dp.customers SET notes=''"),denied);
    await assert.rejects(customerWriter.query("SELECT * FROM xtl_panel_customer.events"),denied);
    assert.equal((await customerWriter.query("SELECT xtl_panel_customer.save('missing','owner@example.test',NULL,'Fixture','51800000001','') AS result")).rows[0].result.status,403);
    await customerWriter.end();
    const accountSearchPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE account_search_fixture LOGIN PASSWORD '"+accountSearchPass+"'; GRANT USAGE ON SCHEMA xtl_panel_account_search TO account_search_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_account_search.search(text,text,text,text,text,boolean,boolean) TO account_search_fixture");
    const accountSearchClient=await db(database,"account_search_fixture",accountSearchPass);
    await assert.rejects(accountSearchClient.query("SELECT cpf_hash FROM dp.customer_accounts"),denied);
    await assert.rejects(accountSearchClient.query("UPDATE dp.customer_accounts SET cpf_hash=NULL"),denied);
    assert.equal((await accountSearchClient.query("SELECT xtl_panel_account_search.search('missing','owner@example.test','','',NULL,true,false) AS result")).rows[0].result.status,403);
    await accountSearchClient.end();
    const purchasesPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE purchases_reader_fixture LOGIN PASSWORD '"+purchasesPass+"'; GRANT USAGE ON SCHEMA xtl_panel_purchases TO purchases_reader_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_purchases.list(text,text,text) TO purchases_reader_fixture");
    const purchasesReader=await db(database,"purchases_reader_fixture",purchasesPass);
    await assert.rejects(purchasesReader.query("SELECT * FROM dp.ingredient_purchases"),denied);
    await assert.rejects(purchasesReader.query("DELETE FROM dp.ingredient_purchases"),denied);
    assert.equal((await purchasesReader.query("SELECT xtl_panel_purchases.list('missing','owner@example.test','2000-01') AS result")).rows[0].result.status,403);
    await purchasesReader.end();
    const purchaseWritePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE purchase_writer_fixture LOGIN PASSWORD '"+purchaseWritePass+"'; GRANT USAGE ON SCHEMA xtl_panel_purchase_save TO purchase_writer_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_purchase_save.save(text,text,text,jsonb,text) TO purchase_writer_fixture");
    const purchaseWriter=await db(database,"purchase_writer_fixture",purchaseWritePass);
    await assert.rejects(purchaseWriter.query("SELECT * FROM dp.ingredient_purchases"),denied);
    await assert.rejects(purchaseWriter.query("UPDATE dp.ingredient_purchases SET total_cents=1"),denied);
    await assert.rejects(purchaseWriter.query("DELETE FROM dp.ingredients"),denied);
    assert.equal((await purchaseWriter.query("SELECT xtl_panel_purchase_save.save('missing','owner@example.test','52345678-1234-4123-8123-123456789abc','{}',NULL) AS result")).rows[0].result.status,403);
    await purchaseWriter.end();
    const purchaseVoidPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE purchase_void_fixture LOGIN PASSWORD '"+purchaseVoidPass+"'; GRANT USAGE ON SCHEMA xtl_panel_purchase_void TO purchase_void_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_purchase_void.void_purchase(text,text,text,text) TO purchase_void_fixture");
    const purchaseVoidClient=await db(database,"purchase_void_fixture",purchaseVoidPass);
    await assert.rejects(purchaseVoidClient.query("SELECT * FROM dp.ingredient_purchases"),denied);
    await assert.rejects(purchaseVoidClient.query("DELETE FROM dp.ingredient_purchase_voids"),denied);
    await assert.rejects(purchaseVoidClient.query("UPDATE dp.ingredient_purchase_voids SET reason='modified'"),denied);
    assert.equal((await purchaseVoidClient.query("SELECT xtl_panel_purchase_void.void_purchase('missing','owner@example.test','52345678-1234-4123-8123-123456789abc','Erro QA') AS result")).rows[0].result.status,403);
    await purchaseVoidClient.end();
    const costsReadPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE costs_reader_fixture LOGIN PASSWORD '"+costsReadPass+"'; GRANT USAGE ON SCHEMA xtl_panel_costs TO costs_reader_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_costs.list(text,text,text) TO costs_reader_fixture");
    const costsReader=await db(database,"costs_reader_fixture",costsReadPass);
    await assert.rejects(costsReader.query("SELECT * FROM dp.operating_cost_records"),denied);
    await assert.rejects(costsReader.query("DELETE FROM dp.operating_cost_records"),denied);
    assert.equal((await costsReader.query("SELECT xtl_panel_costs.list('missing','owner@example.test','2000-03') AS result")).rows[0].result.status,403);
    await costsReader.end();
    const costSavePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE cost_save_fixture LOGIN PASSWORD '"+costSavePass+"'; GRANT USAGE ON SCHEMA xtl_panel_cost_save TO cost_save_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_cost_save.save(text,text,text,jsonb,text) TO cost_save_fixture");
    const costSaver=await db(database,"cost_save_fixture",costSavePass);
    await assert.rejects(costSaver.query("SELECT * FROM dp.operating_cost_records"),denied);
    await assert.rejects(costSaver.query("UPDATE dp.operating_cost_records SET amount_cents=1"),denied);
    await assert.rejects(costSaver.query("DELETE FROM dp.operating_cost_records"),denied);
    assert.equal((await costSaver.query("SELECT xtl_panel_cost_save.save('missing','owner@example.test','62345678-1234-4123-8123-123456789abc','{}',NULL) AS result")).rows[0].result.status,403);
    await costSaver.end();
    const costPayPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE cost_pay_fixture LOGIN PASSWORD '"+costPayPass+"'; GRANT USAGE ON SCHEMA xtl_panel_cost_pay TO cost_pay_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_cost_pay.pay(text,text,text,text) TO cost_pay_fixture");
    const costPayer=await db(database,"cost_pay_fixture",costPayPass);
    await assert.rejects(costPayer.query("SELECT * FROM dp.operating_cost_records"),denied);
    await assert.rejects(costPayer.query("UPDATE dp.operating_cost_payments SET paid_on=now()"),denied);
    await assert.rejects(costPayer.query("DELETE FROM dp.operating_cost_payments"),denied);
    await assert.rejects(costPayer.query("SELECT xtl_panel_cost_save.save('missing','owner@example.test','62345678-1234-4123-8123-123456789abc','{}',NULL)"),denied);
    assert.equal((await costPayer.query("SELECT xtl_panel_cost_pay.pay('missing','owner@example.test','62345678-1234-4123-8123-123456789abc','2000-01-01') AS result")).rows[0].result.status,403);
    await costPayer.end();
    const costVoidPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE cost_void_fixture LOGIN PASSWORD '"+costVoidPass+"'; GRANT USAGE ON SCHEMA xtl_panel_cost_void TO cost_void_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_cost_void.void_record(text,text,text,text) TO cost_void_fixture");
    const costVoider=await db(database,"cost_void_fixture",costVoidPass);
    await assert.rejects(costVoider.query("SELECT * FROM dp.operating_cost_records"),denied);
    await assert.rejects(costVoider.query("UPDATE dp.operating_cost_voids SET reason='modified'"),denied);
    await assert.rejects(costVoider.query("DELETE FROM dp.operating_cost_voids"),denied);
    await assert.rejects(costVoider.query("SELECT xtl_panel_cost_pay.pay('missing','owner@example.test','62345678-1234-4123-8123-123456789abc','2000-01-01')"),denied);
    assert.equal((await costVoider.query("SELECT xtl_panel_cost_void.void_record('missing','owner@example.test','62345678-1234-4123-8123-123456789abc','Erro QA') AS result")).rows[0].result.status,403);
    await costVoider.end();
    const treasuryReadPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE treasury_read_fixture LOGIN PASSWORD '"+treasuryReadPass+"'; GRANT USAGE ON SCHEMA xtl_panel_treasury TO treasury_read_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_treasury.list(text,text,text) TO treasury_read_fixture");
    const treasuryReader=await db(database,"treasury_read_fixture",treasuryReadPass);
    await assert.rejects(treasuryReader.query("SELECT * FROM dp.treasury_obligations"),denied);
    await assert.rejects(treasuryReader.query("DELETE FROM dp.treasury_cash_snapshots"),denied);
    assert.equal((await treasuryReader.query("SELECT xtl_panel_treasury.list('missing','owner@example.test','12345678000195') AS result")).rows[0].result.status,403);
    await treasuryReader.end();
    const treasurySavePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE treasury_save_fixture LOGIN PASSWORD '"+treasurySavePass+"'; GRANT USAGE ON SCHEMA xtl_panel_treasury_save TO treasury_save_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_treasury_save.save(text,text,text,jsonb,text) TO treasury_save_fixture");
    const treasurySaver=await db(database,"treasury_save_fixture",treasurySavePass);
    await assert.rejects(treasurySaver.query("SELECT * FROM dp.treasury_obligations"),denied);
    await assert.rejects(treasurySaver.query("UPDATE dp.treasury_obligations SET description='modified'"),denied);
    await assert.rejects(treasurySaver.query("DELETE FROM dp.treasury_obligations"),denied);
    await assert.rejects(treasurySaver.query("SELECT xtl_panel_treasury.list('missing','owner@example.test','12345678000276')"),denied);
    assert.equal((await treasurySaver.query("SELECT xtl_panel_treasury_save.save('missing','owner@example.test','72345678-1234-4123-8123-123456789abc','{}',NULL) AS result")).rows[0].result.status,403);
    await treasurySaver.end();
    const treasurySettlePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE treasury_settle_fixture LOGIN PASSWORD '"+treasurySettlePass+"'; GRANT USAGE ON SCHEMA xtl_panel_treasury_settle TO treasury_settle_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_treasury_settle.settle(text,text,text,text,text,bigint,bigint) TO treasury_settle_fixture");
    const treasurySettler=await db(database,"treasury_settle_fixture",treasurySettlePass);
    await assert.rejects(treasurySettler.query("SELECT * FROM dp.treasury_settlements"),denied);
    await assert.rejects(treasurySettler.query("UPDATE dp.treasury_settlements SET principal_cents=0"),denied);
    await assert.rejects(treasurySettler.query("DELETE FROM dp.treasury_settlements"),denied);
    await assert.rejects(treasurySettler.query("SELECT dp.treasury_void('c1234567-1234-4123-8123-123456789abc','Erro QA','staff-fixture')"),denied);
    assert.equal((await treasurySettler.query("SELECT xtl_panel_treasury_settle.settle('missing','owner@example.test','f1234567-1234-4123-8123-123456789abc','c1234567-1234-4123-8123-123456789abc','2000-01-02',300,50) AS result")).rows[0].result.status,403);
    await treasurySettler.end();
    const treasuryVoidPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE treasury_void_fixture LOGIN PASSWORD '"+treasuryVoidPass+"'; GRANT USAGE ON SCHEMA xtl_panel_treasury_void TO treasury_void_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_treasury_void.void_record(text,text,text,text) TO treasury_void_fixture");
    const treasuryVoider=await db(database,"treasury_void_fixture",treasuryVoidPass);
    await assert.rejects(treasuryVoider.query("SELECT * FROM dp.treasury_voids"),denied);
    await assert.rejects(treasuryVoider.query("UPDATE dp.treasury_voids SET reason='modified'"),denied);
    await assert.rejects(treasuryVoider.query("DELETE FROM dp.treasury_voids"),denied);
    await assert.rejects(treasuryVoider.query("SELECT dp.treasury_settle('e3234567-1234-4123-8123-123456789abc','a3234567-1234-4123-8123-123456789abc','2000-01-02',300,50,'staff-fixture')"),denied);
    assert.equal((await treasuryVoider.query("SELECT xtl_panel_treasury_void.void_record('missing','owner@example.test','a3234567-1234-4123-8123-123456789abc','Erro QA') AS result")).rows[0].result.status,403);
    await treasuryVoider.end();
    const treasurySnapshotPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE treasury_snapshot_fixture LOGIN PASSWORD '"+treasurySnapshotPass+"'; GRANT USAGE ON SCHEMA xtl_panel_treasury_snapshot TO treasury_snapshot_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_treasury_snapshot.save(text,text,text,text,bigint,bigint) TO treasury_snapshot_fixture");
    const treasurySnapshotter=await db(database,"treasury_snapshot_fixture",treasurySnapshotPass);
    for(const query of ["SELECT * FROM dp.treasury_cash_snapshots","UPDATE dp.treasury_cash_snapshots SET amount_cents=0","DELETE FROM dp.treasury_cash_snapshots","INSERT INTO dp.treasury_cash_snapshots(id,cnpj,amount_cents,reserve_cents,created_by) VALUES(gen_random_uuid(),'12345678000600',0,0,'staff-fixture')","SELECT * FROM dp.treasury_obligations"])await assert.rejects(treasurySnapshotter.query(query),denied);
    assert.equal((await treasurySnapshotter.query("SELECT xtl_panel_treasury_snapshot.save('missing','owner@example.test','a4234567-1234-4123-8123-123456789abc','12345678000600',1,0) AS result")).rows[0].result.status,403);
    await treasurySnapshotter.end();













    const dataPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE data_fixture LOGIN PASSWORD '"+dataPass+"'; GRANT USAGE ON SCHEMA xtl_panel_data TO data_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_data.read(text,text,text,jsonb,boolean) TO data_fixture");
    const dataClient=await db(database,"data_fixture",dataPass);
    await assert.rejects(dataClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(dataClient.query("SELECT * FROM dp.customers"),denied);
    await assert.rejects(dataClient.query("UPDATE dp.orders SET status='cancelled'"),denied);
    await dataClient.end();
    const catalogWritePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE catalog_writer_fixture LOGIN PASSWORD '"+catalogWritePass+"'; GRANT USAGE ON SCHEMA xtl_panel_catalog TO catalog_writer_fixture; GRANT EXECUTE ON FUNCTION xtl_panel_catalog.change_item(text,text,integer,text,text,text,text,boolean) TO catalog_writer_fixture");
    const catalogWriter=await db(database,"catalog_writer_fixture",catalogWritePass);
    await assert.rejects(catalogWriter.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(catalogWriter.query("UPDATE dp.catalog SET revision=revision+1"),denied);
    await assert.rejects(catalogWriter.query("SELECT email FROM dp.staff"),denied);
    await catalogWriter.end();
    const otpPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE otp_fixture LOGIN PASSWORD '"+otpPass+"'; GRANT USAGE ON SCHEMA xtl_staff_auth TO otp_fixture; GRANT EXECUTE ON FUNCTION xtl_staff_auth.claim_otp(text) TO otp_fixture");
    const otpClient=await db(database,"otp_fixture",otpPass);
    await assert.rejects(otpClient.query("SELECT email FROM dp.staff"),denied);
    await assert.rejects(otpClient.query("UPDATE dp.staff SET active=false"),denied);
    await assert.rejects(otpClient.query("SELECT * FROM dp.orders"),denied);
    await otpClient.end();
    const catalogClient=await db(database,"catalog_fixture",catalogPass);
    await assert.rejects(catalogClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(catalogClient.query("SELECT email FROM dp.staff"),denied);
    await assert.rejects(catalogClient.query("UPDATE dp.catalog SET revision=revision+1"),denied);
    await catalogClient.end();
    const projection=await db(database,"playlist_fixture",playlistPass);
    await assert.rejects(projection.query("SELECT contact FROM dp.ad_contracts"),denied);
    await assert.rejects(projection.query("SELECT email FROM dp.staff"),denied);
    await projection.end();
    const sessionClient=await db(database,"session_fixture",panelPass);
    await assert.rejects(sessionClient.query("SELECT * FROM dp.orders"),denied);
    await assert.rejects(sessionClient.query("UPDATE dp.staff SET active=false"),denied);
    await sessionClient.end();
    const checkoutOptions = await test(
      c,
      "postgres://checkout_login:" + pass + "@127.0.0.1:55433/" + database,
      reader,
      "postgres://account_login:" + accountPass + "@127.0.0.1:55433/" + database,
      "postgres://notifier:" + notifyPass + "@127.0.0.1:55433/" + database,
      "postgres://pay_fixture:" + payPass + "@127.0.0.1:55433/" + database,
      "postgres://session_fixture:" + panelPass + "@127.0.0.1:55433/" + database,
      "postgres://playlist_fixture:" + playlistPass + "@127.0.0.1:55433/" + database,
      "postgres://catalog_fixture:" + catalogPass + "@127.0.0.1:55433/" + database,
      "postgres://otp_fixture:" + otpPass + "@127.0.0.1:55433/" + database,
      "postgres://catalog_writer_fixture:" + catalogWritePass + "@127.0.0.1:55433/" + database,
      "postgres://data_fixture:" + dataPass + "@127.0.0.1:55433/" + database,
      "postgres://store_reader_fixture:" + storeReadPass + "@127.0.0.1:55433/" + database,
      "postgres://store_writer_fixture:" + storeWritePass + "@127.0.0.1:55433/" + database,
      "postgres://dashboard_fixture:" + dashPass + "@127.0.0.1:55433/" + database,
      "postgres://lite_read_fixture:" + liteReadPass + "@127.0.0.1:55433/" + database,
      "postgres://fee_fixture:" + feePass + "@127.0.0.1:55433/" + database,
      "postgres://status_fixture:" + statusPass + "@127.0.0.1:55433/" + database,
      "postgres://paid_fixture:" + paidPass + "@127.0.0.1:55433/" + database,
      "postgres://customer_writer_fixture:" + customerWritePass + "@127.0.0.1:55433/" + database,
      "postgres://account_search_fixture:" + accountSearchPass + "@127.0.0.1:55433/" + database,
      "postgres://purchases_reader_fixture:" + purchasesPass + "@127.0.0.1:55433/" + database,
      "postgres://purchase_writer_fixture:" + purchaseWritePass + "@127.0.0.1:55433/" + database,
      "postgres://purchase_void_fixture:" + purchaseVoidPass + "@127.0.0.1:55433/" + database,
      "postgres://costs_reader_fixture:" + costsReadPass + "@127.0.0.1:55433/" + database,
      "postgres://cost_save_fixture:" + costSavePass + "@127.0.0.1:55433/" + database,
      "postgres://cost_pay_fixture:" + costPayPass + "@127.0.0.1:55433/" + database,
      "postgres://cost_void_fixture:" + costVoidPass + "@127.0.0.1:55433/" + database,
      "postgres://treasury_read_fixture:" + treasuryReadPass + "@127.0.0.1:55433/" + database,
      "postgres://treasury_save_fixture:" + treasurySavePass + "@127.0.0.1:55433/" + database,
      "postgres://treasury_settle_fixture:" + treasurySettlePass + "@127.0.0.1:55433/" + database,
      "postgres://treasury_void_fixture:" + treasuryVoidPass + "@127.0.0.1:55433/" + database,
      "postgres://treasury_snapshot_fixture:" + treasurySnapshotPass + "@127.0.0.1:55433/" + database,
    );
    // Claim concurrently in independent transactions without contacting any provider.
    const a = await db(database, "notifier", notifyPass);
    const b = await db(database, "notifier", notifyPass);
    await assert.rejects(
      a.query("SELECT contact_phone FROM dp.orders"),
      denied,
    );
    await assert.rejects(
      a.query("SELECT xtl_delivery.status_for(NULL)"),
      denied,
    );
    for (const client of [a, b])
      await client.query("BEGIN; SET LOCAL statement_timeout='3s'");
    const claim = "SELECT request_id FROM xtl_notify.claim_order()";
    const ids = (await Promise.all([a.query(claim), b.query(claim)])).map(
      (result) => result.rows[0].request_id,
    );
    assert.equal(new Set(ids).size, 2);
    await Promise.all([a.query("COMMIT"), b.query("COMMIT")]);
    assert.equal((await a.query(claim)).rowCount, 0);
    const finish = "SELECT xtl_notify.finish_order($1,'uncertain') AS ok";
    assert.equal((await a.query(finish, [ids[0]])).rows[0].ok, true);
    assert.equal((await a.query(finish, [ids[0]])).rows[0].ok, false);
    await c.query(
      "UPDATE dp.xtl_order_outbox SET claimed_at=now()-interval '3 minutes' WHERE request_id=$1",
      [ids[1]],
    );
    assert.equal(
      (await b.query("SELECT xtl_notify.expire_claims()::int AS n")).rows[0].n,
      1,
    );
    assert.equal((await b.query(claim)).rowCount, 0);
    assert.equal(
      (
        await c.query(
          "SELECT 1 FROM dp.xtl_order_outbox q JOIN dp.orders o USING(request_id) WHERE o.ref_code IN ('DDDD1122','EEEE1122') AND q.state='uncertain' AND q.attempts=1 AND o.telegram_state='uncertain'",
        )
      ).rowCount,
      2,
    );
    await Promise.all([a.end(), b.end()]);
    console.log(
      "Outbox concurrent claims, expiry and no automatic resend passed",
    );
    // Isolated CPF comanda foundation, after legacy fixture assertions to avoid
    // changing their row counts. No production DDL or provider contact.
    for(const file of ["114_club_commercial_prerequisites","116_club_presential_identity","120_unified_cpf_comanda"])
      await c.query(read("neon/migrations/"+file+".sql"));
    await c.query(read("rust/worker/hml/141_checkout_comanda.sql"));
    await c.query("GRANT EXECUTE ON FUNCTION xtl_checkout.account_tab(text,text) TO xtl_checkout_access");
    await c.query("INSERT INTO dp.customer_accounts(subject,name,phone,cpf_hash,cpf_last2) VALUES('comanda-fixture-A','Comanda QA','51999999912',repeat('a',64),'12'),('comanda-fixture-B','Comanda QA 2','51999999934',repeat('b',64),'34'),('comanda-fixture-no-cpf','Sem CPF','51999999956',null,null)");
    const ca=await db(database,"checkout_login",pass),cb=await db(database,"checkout_login",pass);
    const tabQuery="SELECT * FROM xtl_checkout.account_tab($1,$2)";
    const qa="a5234567-1234-4123-8123-123456789abc",qb="b5234567-1234-4123-8123-123456789abc";
    assert.equal((await ca.query(tabQuery,["comanda-fixture-no-cpf",qa])).rowCount,0);
    assert.equal((await ca.query(tabQuery,["comanda-fixture-A","invalid"])).rowCount,0);
    const tabs=(await Promise.all([ca.query(tabQuery,["comanda-fixture-A",qa]),cb.query(tabQuery,["comanda-fixture-A",qb])])).map(r=>r.rows[0]);
    assert.deepEqual(tabs[0],tabs[1]);assert.equal(tabs[0].table_number,null);assert.deepEqual(Object.keys(tabs[0]).sort(),["customer_id","tab_id","table_number"]);
    const second=(await cb.query(tabQuery,["comanda-fixture-B",qb])).rows[0];assert.notEqual(second.tab_id,tabs[0].tab_id);
    assert.equal((await c.query("SELECT count(*)::int AS n FROM dp.comandas WHERE account_subject LIKE 'comanda-fixture-%'")).rows[0].n,2);
    const existing=(await c.query("SELECT request_id::text AS id FROM dp.orders LIMIT 1")).rows[0].id;
    assert.equal((await ca.query(tabQuery,["comanda-fixture-A",existing])).rowCount,0);
    await assert.rejects(ca.query("SELECT * FROM dp.comandas"),denied);
    await assert.rejects(ca.query("SELECT dp.open_account_comanda('comanda-fixture-A',null)"),denied);
    await Promise.all([ca.end(),cb.end()]);
    console.log("CPF comanda foundation: account scope, concurrent tab reuse, UUID collision and denied raw access passed");
    await c.query(read("rust/worker/hml/142_checkout_modes.sql"));
    await c.query("GRANT EXECUTE ON FUNCTION xtl_checkout.insert_account_order(text,text,text,text,jsonb,text,integer,text) TO xtl_checkout_access; GRANT EXECUTE ON FUNCTION xtl_notify.claim_preorder(uuid) TO xtl_notify_access");
    const compatRestricted=await db(database,"checkout_login",pass);
    await assert.rejects(compatRestricted.query("SELECT * FROM xtl_notify.claim_preorder($1)",[qa]),denied);
    await assert.rejects(compatRestricted.query("SELECT * FROM dp.comandas"),denied);
    await compatRestricted.end();
    const notifyRestricted=await db(database,"notifier",notifyPass);
    await assert.rejects(notifyRestricted.query("SELECT xtl_checkout.insert_account_order($1,$2,$3,$4,$5,$6,$7,$8)",[qa,"comanda-fixture-A","Comanda QA","51999999912",JSON.stringify([{quantity:1}]),"",1000,"c".repeat(64)]),denied);
    await notifyRestricted.end();
    await c.query(read("rust/worker/hml/144_telegram_order_receipts.sql"));
    await c.query(read("rust/worker/hml/145_telegram_order_message.sql"));
    await c.query(read("neon/migrations/119_telegram_nightly_reports.sql"));
    await c.query(read("rust/worker/hml/143_nightly_cash.sql"));
    await c.query(read("rust/worker/hml/146_telegram_group_commands.sql"));
    await c.query(read("rust/worker/hml/147_store_notice.sql"));
    await c.query(read("rust/worker/hml/148_asaas_sandbox_console.sql"));
    await c.query(read("neon/migrations/117_telegram_operator_links.sql"));
    await c.query(read("rust/worker/hml/149_telegram_pairing.sql"));
    await c.query(read("rust/worker/hml/150_telegram_panel_read.sql"));
    await c.query(read("rust/worker/hml/151_telegram_daily_summary.sql"));
    await c.query(read("neon/migrations/118_telegram_qa_orders.sql"));
    await c.query(read("rust/worker/hml/152_telegram_qa_single.sql"));
    await c.query(read("neon/migrations/130_telegram_panel.sql"));
    await c.query(read("rust/worker/hml/153_telegram_qa_cleanup.sql"));
    await c.query(read("rust/worker/hml/154_telegram_qa_image.sql"));
    await c.query(read("rust/worker/hml/155_telegram_qa_image_cleanup.sql"));
    await c.query(read("rust/worker/hml/156_telegram_operator_guard.sql"));
    await c.query("INSERT INTO dp.staff(user_id,email,role,active) VALUES('service:telegram-group','telegram-group@service.invalid','manager',true) ON CONFLICT DO NOTHING");
    await c.query(read("rust/worker/hml/157_exact_digital_notification.sql"));
    await c.query("GRANT EXECUTE ON FUNCTION xtl_notify.finish_order_confirmed(uuid,bigint,bigint),xtl_notify.order_message(uuid),xtl_notify.claim_digital(uuid) TO xtl_notify_access");
    const callbackPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_callback_fixture LOGIN PASSWORD '"+callbackPass+"'; GRANT USAGE ON SCHEMA xtl_telegram TO telegram_callback_fixture; GRANT EXECUTE ON FUNCTION xtl_telegram.order_action(uuid,bigint,bigint,bigint,text),xtl_telegram.order_message(uuid,bigint,bigint) TO telegram_callback_fixture");
    const cbRestricted=await db(database,"telegram_callback_fixture",callbackPass);
    try{
      await assert.rejects(cbRestricted.query("SELECT * FROM dp.orders"),denied);
      await assert.rejects(cbRestricted.query("SELECT * FROM dp.xtl_order_telegram_receipts"),denied);
      assert.equal((await cbRestricted.query("SELECT xtl_telegram.order_message($1,$2,$3) AS r",[qa,-1001234567890,99])).rows[0].r,null);
      await assert.rejects(cbRestricted.query("SELECT xtl_notify.order_message($1)",[qa]),denied);
      await assert.rejects(cbRestricted.query("SELECT xtl_notify.finish_order_confirmed($1,$2,$3)",[qa,-1001234567890,99]),denied);
      await assert.rejects(cbRestricted.query("SELECT * FROM xtl_notify.claim_digital($1)",[qa]),denied);
    } finally {await cbRestricted.end();}
    const groupPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_group_fixture LOGIN PASSWORD '"+groupPass+"'; GRANT USAGE ON SCHEMA xtl_telegram TO telegram_group_fixture; GRANT EXECUTE ON FUNCTION xtl_telegram.group_command(bigint,bigint,bigint,text,text,integer) TO telegram_group_fixture");
    const groupRestricted=await db(database,"telegram_group_fixture",groupPass);
    try {
      await assert.rejects(groupRestricted.query("SELECT * FROM dp.orders"),denied);
      await assert.rejects(groupRestricted.query("SELECT xtl_telegram.order_action($1,$2,$3,$4,$5)",[qa,-1001234567890,99,1234,"accept"]),denied);
      await assert.rejects(groupRestricted.query("SELECT xtl_nightly.snapshot($1)",["2030-01-01"]),denied);
    } finally {await groupRestricted.end();}
    const noticePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE store_notice_fixture LOGIN PASSWORD '"+noticePass+"'; GRANT USAGE ON SCHEMA xtl_notice TO store_notice_fixture; GRANT EXECUTE ON FUNCTION xtl_notice.snapshot(),xtl_notice.claim(boolean,integer,bigint),xtl_notice.finish(bigint,text,bigint) TO store_notice_fixture");
    const noticeRestricted=await db(database,"store_notice_fixture",noticePass);
    try {
      await assert.rejects(noticeRestricted.query("SELECT * FROM dp.store_operations"),denied);
      await assert.rejects(noticeRestricted.query("SELECT * FROM dp.xtl_store_notice_events"),denied);
      assert.ok((await noticeRestricted.query("SELECT xtl_notice.snapshot() AS s")).rows[0].s);
    } finally {await noticeRestricted.end();}
    const consolePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE asaas_console_fixture LOGIN PASSWORD '"+consolePass+"'; GRANT USAGE ON SCHEMA xtl_asaas_console TO asaas_console_fixture; GRANT EXECUTE ON FUNCTION xtl_asaas_console.history(text,text),xtl_asaas_console.claim(text,text,text),xtl_asaas_console.finish(text,text,uuid,text,text),xtl_asaas_console.confirm_absent(text,text,uuid,text) TO asaas_console_fixture");
    const consoleRestricted=await db(database,"asaas_console_fixture",consolePass);
    try {
      await assert.rejects(consoleRestricted.query("SELECT * FROM dp.asaas_sandbox"),denied);
      await assert.rejects(consoleRestricted.query("SELECT * FROM dp.orders"),denied);
      assert.equal((await consoleRestricted.query("SELECT xtl_asaas_console.history('staff-fixture','owner@example.test') AS r")).rows[0].r.status,403);
    } finally {await consoleRestricted.end();}
    const pairPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_pair_fixture LOGIN PASSWORD '"+pairPass+"'; GRANT USAGE ON SCHEMA xtl_pair TO telegram_pair_fixture; GRANT EXECUTE ON FUNCTION xtl_pair.status(text,text),xtl_pair.begin_pair(text,text,text),xtl_pair.redeem(text,text),xtl_pair.revoke(text,text,boolean) TO telegram_pair_fixture");
    const pairRestricted=await db(database,"telegram_pair_fixture",pairPass);
    try{
      await assert.rejects(pairRestricted.query("SELECT * FROM dp.telegram_operator_links"),denied);
      await assert.rejects(pairRestricted.query("UPDATE dp.staff SET active=true"),denied);
      assert.equal((await pairRestricted.query("SELECT xtl_pair.status('missing','owner@example.test') AS r")).rows[0].r.status,403);
    }finally{await pairRestricted.end();}
    const panelReadPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_panel_read_fixture LOGIN PASSWORD '"+panelReadPass+"'; GRANT USAGE ON SCHEMA xtl_tg_panel TO telegram_panel_read_fixture; GRANT EXECUTE ON FUNCTION xtl_tg_panel.view(bigint,bigint,bigint,bigint,text),xtl_tg_panel.receipt(bigint,bigint),xtl_tg_panel.daily(bigint,bigint,bigint,bigint) TO telegram_panel_read_fixture");
    const panelReadRestricted=await db(database,"telegram_panel_read_fixture",panelReadPass);
    try{
      await assert.rejects(panelReadRestricted.query("SELECT * FROM dp.orders"),denied);
      await assert.rejects(panelReadRestricted.query("SELECT * FROM dp.customers"),denied);
      await assert.rejects(panelReadRestricted.query("UPDATE dp.staff SET active=false"),denied);
      assert.equal((await panelReadRestricted.query("SELECT xtl_tg_panel.view(-1001234567890,999,4321,NULL,'customer_save') AS r")).rows[0].r.status,403);
    }finally{await panelReadRestricted.end();}
    const qaPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_qa_fixture LOGIN PASSWORD '"+qaPass+"'; GRANT USAGE ON SCHEMA xtl_tg_qa TO telegram_qa_fixture; GRANT EXECUTE ON FUNCTION xtl_tg_qa.reserve(text,text,bigint),xtl_tg_qa.finish(uuid,bigint,text,bigint),xtl_tg_qa.step(uuid,bigint,bigint,bigint,text) TO telegram_qa_fixture");
    const qaRestricted=await db(database,"telegram_qa_fixture",qaPass);
    try{
      await assert.rejects(qaRestricted.query("SELECT * FROM dp.orders"),denied);
      await assert.rejects(qaRestricted.query("SELECT * FROM dp.customers"),denied);
      await assert.rejects(qaRestricted.query("SELECT * FROM dp.telegram_qa_orders"),denied);
      assert.equal((await qaRestricted.query("SELECT xtl_tg_qa.reserve('missing','owner@example.test',-1001234567890) AS r")).rows[0].r.status,403);
    }finally{await qaRestricted.end();}
    const qaCleanupPass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_qa_cleanup_fixture LOGIN PASSWORD '"+qaCleanupPass+"'; GRANT USAGE ON SCHEMA xtl_qa_cleanup TO telegram_qa_cleanup_fixture; GRANT EXECUTE ON FUNCTION xtl_qa_cleanup.reserve(text,text,bigint),xtl_qa_cleanup.finish(uuid,bigint,bigint,text) TO telegram_qa_cleanup_fixture");
    const qaCleanupRestricted=await db(database,"telegram_qa_cleanup_fixture",qaCleanupPass);
    try{
      await assert.rejects(qaCleanupRestricted.query("SELECT * FROM dp.telegram_qa_removals"),denied);
      await assert.rejects(qaCleanupRestricted.query("DELETE FROM dp.orders"),denied);
      assert.equal((await qaCleanupRestricted.query("SELECT xtl_qa_cleanup.reserve('missing','owner@example.test',-1001234567890) AS r")).rows[0].r.status,403);
    }finally{await qaCleanupRestricted.end();}
    const qaImagePass=randomBytes(16).toString("hex");
    await c.query("CREATE ROLE telegram_qa_image_fixture LOGIN PASSWORD '"+qaImagePass+"'; GRANT USAGE ON SCHEMA xtl_tg_qa_image TO telegram_qa_image_fixture; GRANT EXECUTE ON FUNCTION xtl_tg_qa_image.claim(uuid,bigint,bigint),xtl_tg_qa_image.finish(uuid,bigint,bigint,text,bigint) TO telegram_qa_image_fixture");
    const qaImageRestricted=await db(database,"telegram_qa_image_fixture",qaImagePass);
    try{
      await assert.rejects(qaImageRestricted.query("SELECT * FROM dp.orders"),denied);
      await assert.rejects(qaImageRestricted.query("SELECT * FROM dp.telegram_qa_orders"),denied);
      assert.equal((await qaImageRestricted.query("SELECT xtl_tg_qa_image.claim(gen_random_uuid(),-1001234567890,92) AS r")).rows[0].r,false);
    }finally{await qaImageRestricted.end();}
    await testPrepaidParity(c);
    await testReleaseBoundary(c,checkoutOptions);
    await testCompatibility(c,checkoutOptions,"postgres://telegram_callback_fixture:"+callbackPass+"@127.0.0.1:55433/"+database,"postgres://telegram_group_fixture:"+groupPass+"@127.0.0.1:55433/"+database,"postgres://store_notice_fixture:"+noticePass+"@127.0.0.1:55433/"+database,"postgres://asaas_console_fixture:"+consolePass+"@127.0.0.1:55433/"+database,"postgres://telegram_pair_fixture:"+pairPass+"@127.0.0.1:55433/"+database,"postgres://telegram_panel_read_fixture:"+panelReadPass+"@127.0.0.1:55433/"+database,"postgres://telegram_qa_fixture:"+qaPass+"@127.0.0.1:55433/"+database,"postgres://telegram_qa_cleanup_fixture:"+qaCleanupPass+"@127.0.0.1:55433/"+database,"postgres://telegram_qa_image_fixture:"+qaImagePass+"@127.0.0.1:55433/"+database);
    await testNightly(c,database);
    await testCommercialRehearsal(c,checkoutOptions);
    await testCommercialFence(c,database,db);
    await testCommercialFencedCheckout(c,checkoutOptions);
    await testCommercialParity(c,checkoutOptions);
    await reader.end();
  } else
    await c.query(
      sql(
        name === "delivery" ? "delivery-status.sql" : "checkout-contract.sql",
      ),
    );
  console.log(name, "passed");
  await c.end();
  await admin.query("DROP DATABASE " + database);
}
await admin.end();


