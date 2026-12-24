// Worker HTTP-to-SQL contract against the disposable least-privilege DB.
// No Neon endpoint or credentials are contacted. Only exact queries are bridged.
import fs from "node:fs";
import assert from "node:assert/strict";
import http from "node:http";
import pg from "pg";
import {randomBytes} from "node:crypto";
import {Miniflare} from "miniflare";
const tmp=process.argv[2];
assert.ok(tmp && fs.existsSync(tmp+"/data/postmaster.pid"));
const password=fs.readFileSync(tmp+"/password","utf8").trim();
const db=async()=>{
  const c=new pg.Client({host:"127.0.0.1",port:55433,user:"fixture",password,database:"panquecao_worker_hml"});
  await c.connect();return c;
};
const catalog=fs.readFileSync("rust/worker/src/neon.rs","utf8").match(/"(SELECT data::text FROM dp\.catalog WHERE id=\$1 LIMIT 1)"/)?.[1];
const store=fs.readFileSync("rust/worker/src/store.rs","utf8").match(/const SQL: &str = "([\s\S]+?)";/)?.[1];
assert.ok(catalog&&store);
const admin=await db(), reader=await db();
const token=randomBytes(20).toString("hex");
const connection="postgres://read_fixture:"+token+"@fixture.local.neon.tech/panquecao_worker_hml";
const bridge=http.createServer(async(req,res)=>{
  try {
    if(req.method!=="POST"||req.url!=="/sql"||req.headers["neon-connection-string"]!==connection||
      req.headers["neon-array-mode"]!=="true"||req.headers["neon-raw-text-output"]!=="true") throw Error();
    let raw="";
    for await(const chunk of req){raw+=chunk;if(raw.length>4096)throw Error()}
    const {query,params}=JSON.parse(raw);
    if(![catalog,store].includes(query)||JSON.stringify(params)!=='["opanquecao"]') throw Error();
    const {rows}=await reader.query({text:query,values:params,rowMode:"array"});
    // Neon-Raw-Text-Output returns every non-null result as text.
    res.setHeader("content-type","application/json");
    res.end(JSON.stringify({rows:rows.map(row=>row.map(v=>v===null?null:String(v)))}));
  }catch{res.writeHead(400);res.end();}
});
let mf;
try {
  await reader.query("SET ROLE opq_hml_read");
  await new Promise(resolve=>bridge.listen(0,"127.0.0.1",resolve));
  const local="http://127.0.0.1:"+bridge.address().port+"/sql";
  const root=tmp+"/rust/worker/build";
  mf=new Miniflare({cf:false,host:"127.0.0.1",workers:[{config:{
    name:"read-fixture",compatibilityDate:"2026-12-16",
    manifest:{mainModule:"fixture.mjs",modulesRoot:root,modules:{
      "fixture.mjs":{type:"esm",contents:`
import worker from './worker/shim.mjs'
const localFetch=globalThis.fetch.bind(globalThis)
globalThis.fetch=async req=>{
  if(req.url!=='https://api.local.neon.tech/sql')throw Error('Unexpected remote fetch')
  return localFetch('${local}',{method:req.method,headers:req.headers,body:await req.text(),redirect:'manual'})
}
export default worker`},
      ...Object.fromEntries(["worker/shim.mjs","index.js","index_bg.wasm"].map(file=>[file,{type:file.endsWith("wasm")?"wasm":"esm",contents:fs.readFileSync(root+"/"+file)}])),
    }},
    env:Object.fromEntries(Object.entries({BACKOFFICE_ENABLED:"true",BACKOFFICE_PROVIDER:"neon",CATALOG_SOURCE:"neon",DATABASE_URL:connection}).map(([k,value])=>[k,{type:"text",value}])),
  }}]});
  async function get(path,status=200){
    const r=await mf.dispatchFetch("https://fixture.example"+path);
    assert.equal(r.status,status,path);
    assert.match(r.headers.get("cache-control"),/no-store/);
    return r.json();
  }
  const orig=(await admin.query("SELECT data FROM dp.catalog WHERE id='opanquecao'")).rows[0].data;
  assert.equal((await get("/api/catalog")).categorias[0].itens[0].nome,"Suco");
  const revised=structuredClone(orig);
  revised.categorias[0].itens.push({nome:"Indisponível",preco:"R$ 2,00",available:false});
  revised.categorias[0].itens[0].preco="R$ 11,50";
  await admin.query("UPDATE dp.catalog SET data=$1 WHERE id='opanquecao'",[JSON.stringify(revised)]);
  const changed=(await get("/api/catalog")).categorias[0].itens;
  assert.equal(changed.length,1);
  assert.equal(changed[0].preco,"R$ 11,50");
  await admin.query("UPDATE dp.catalog SET id='fixture-other' WHERE id='opanquecao'");
  assert.ok((await get("/api/catalog",503)).error);
  await admin.query("UPDATE dp.catalog SET id='opanquecao' WHERE id='fixture-other'");
  await admin.query("UPDATE dp.store_operations SET manual_state='open',manual_override_until=now()+interval '1 hour' WHERE restaurant_id='opanquecao'");
  const open=await get("/api/store-status");
  assert.equal(open.open,true);assert.equal(open.reason,"manual_open");
  await admin.query("UPDATE dp.store_operations SET manual_state='closed' WHERE restaurant_id='opanquecao'");
  const closed=await get("/api/store-status");
  assert.equal(closed.open,false);assert.equal(closed.reason,"manual_closed");
  await admin.query("UPDATE dp.store_operations SET restaurant_id='other' WHERE restaurant_id='opanquecao'");
  const missing=await get("/api/store-status",503);
  assert.equal(missing.open,false);assert.equal(missing.unknown,true);
  console.log("PASS Worker reads: protected SQL bridge, price change, paused item filtered, current store status, missing catalog/store fail closed.");
} finally {
  if(mf)await mf.dispose();
  bridge.close();
  await reader.end();await admin.end();
}
