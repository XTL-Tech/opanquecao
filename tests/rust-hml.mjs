// From root, start wrangler dev --local --ip 127.0.0.1 --port 8793 after building the Worker.
import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
const cfg=JSON.parse(readFileSync('wrangler.jsonc','utf8'));
assert.equal(cfg.name,'opanquecao-hml');
assert.equal(cfg.vars.XTL_CHECKOUT_ENABLED,'false');
{
  for(const [method,path,status,expected] of [
    ['GET','/health',200,{status:'ok',environment:'homologacao'}],
    ['HEAD','/health',200,null],
    ['POST','/health',405,{}],
    ['GET','/api/store-status',503,{open:false,unknown:true}],
    ['GET','/api/catalog',503,{error:'Cardápio temporariamente indisponível. Tente novamente.'}],
    ['POST','/api/catalog',405,{error:'Método inválido.'}],
    ['GET','/api/order-config',200,{digitalOrders:false,testMode:true}],
    ['GET','/api/delivery-status',405,{error:'Método inválido'}],
    ['POST','/api/delivery-status',503,{error:'Acompanhamento indisponível'}],
    ['GET','/api/health/supabase',503,{ok:false,status:'not_configured'}],
    ['POST','/api/health/supabase',405,{ok:false,error:'method_not_allowed'}],
    ['GET','/api/whatsapp-intent',405,{}],
    ['POST','/api/whatsapp-intent',503,{ok:false,code:'UNAVAILABLE'}],
    ['GET','/api/not-available',404,{}]
  ]){
    const response=await fetch('http://127.0.0.1:8793'+path,{method});
    assert.equal(response.status,status,method+' '+path);
    assert.match(response.headers.get('cache-control'),/no-store/);
    assert.equal(response.headers.get('x-content-type-options'),'nosniff');
    if(expected===null)assert.equal(await response.text(),'');
    else {
      const data=await response.json();
      for(const [key,value] of Object.entries(expected))assert.deepEqual(data[key],value);
    }
    console.log('PASS',method,path,status);
  }
}

// Optional second local Worker started with --port 8794 --var CATALOG_SOURCE:file
if (process.env.XTL_TEST_FILE_CATALOG === '1') {
  const menu = JSON.parse(readFileSync('cardapio.json', 'utf8'));
  for (const category of menu.categorias) {
    category.itens = category.itens.filter(item => item.available !== false);
  }
  const response = await fetch('http://127.0.0.1:8794/api/catalog');
  assert.equal(response.status, 200);
  assert.match(response.headers.get('cache-control'), /no-store/);
  assert.deepEqual(await response.json(), menu);
  console.log('PASS GET /api/catalog file', menu.categorias.length, 'categories');
}
