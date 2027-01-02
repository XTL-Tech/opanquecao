import assert from 'node:assert/strict';
import fs from 'node:fs';
const [mode,configPath]=process.argv.slice(2);
const origin='https://opanquecao-hml.xtl-tech-br.workers.dev';
const secret='a'.repeat(64); // Explicit public local fixture, never used outside loopback.
if (mode==='prepare') {
  const c=JSON.parse(fs.readFileSync(configPath,'utf8'));
  Object.assign(c.vars,{
    XTL_PUBLIC_ORIGIN:origin,XTL_HML_LOCAL_TEST:'true',XTL_HML_ACCESS_SECRET:secret,
    XTL_HML_CHECKOUT_GUEST:'true',XTL_PANEL_ENABLED:'true',BACKOFFICE_ENABLED:'true',CATALOG_SOURCE:'file'
  });
  const flags=Object.entries(c.vars).filter(([name,value])=>
    name!=='XTL_HML_LOCAL_TEST' && (value==='true'||value==='false')).map(([name,value])=>[name,value==='true']);
  for(const kind of ['compact','invalid']){
    const next=structuredClone(c);
    for(const [name] of flags)delete next.vars[name];
    next.vars.XTL_RELEASE_FEATURES=JSON.stringify({version:1,flags:kind==='invalid'?[...flags,flags[0]]:flags});
    assert.ok(Object.keys(next.vars).length<16);
    fs.writeFileSync(configPath.replace(/\.json$/, '-'+kind+'.json'),JSON.stringify(next),{flag:'wx'});
  }
} else {
  assert.ok(['compact','invalid'].includes(mode));
  const url='http://127.0.0.1:8796';
  const authorization='Basic '+btoa('xtl-hml:'+secret);
  const cases=[
    ['/',false,401],['/',true,200],['/health',true,200],['/api/catalog',true,200],
    // The expanded enabled flags make it through to Rust; origin still denies.
    ['/api/backoffice?action=orders',true,403],
    ['/api/order-config',true,200],['/api/unknown',true,404]
  ];
  for(const [path,auth,status] of cases){
    const r=await fetch(url+path,{headers:auth?{authorization}:{},redirect:'manual'});
    assert.equal(r.status,mode==='invalid'?503:status,path);
    assert.match(r.headers.get('cache-control')||'',/no-store/);
    if(mode==='compact'&&path==='/api/catalog')assert.equal((await r.json()).categorias.length,12);
    else if(mode==='compact'&&path==='/api/order-config')assert.equal((await r.json()).digitalOrders,false);
    else await r.arrayBuffer();
  }
  console.log('PASS '+mode+' HML configuration at real local Worker runtime');
}
