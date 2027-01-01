'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const {JSDOM}=require('jsdom');
const html=fs.readFileSync('index.html','utf8');
const code=fs.readFileSync('store-hours-client.mjs','utf8');
const shifts=[{start:'19:00',end:'23:00'}];
const schedule={0:shifts,1:[],2:[],3:shifts,4:shifts,5:shifts,6:shifts};
async function check(request, expected, ok=true){
 const w=new JSDOM(html,{url:'https://example.test/',runScripts:'outside-only'}).window;
 w.fetch=async()=>({ok,json:async()=>request});w.setInterval=()=>0;
 const d=w.document;w.eval(code);
 await new Promise(r=>setImmediate(r));
 try {expected(w,d,id=>d.getElementById(id));} finally {w.close();}
}
(async()=>{
 const base={enabled:true,open:false,reason:'scheduled_closed',date:'2026-12-20',weeklySchedule:schedule};
 await check(base,(w,d,get)=>{
  assert.equal(w.storeOperationStatus.open,false);
  assert.equal(get('storeOpenStatus').textContent,'Loja fechada agora');
  assert.equal(get('storeToday').textContent,'Hoje, domingo: 19h às 23h');
  assert.equal(get('storeWeek').hidden,false);
  assert.equal(get('storeWeek').open,false,'Calendário recolhido por padrão');
  assert.equal(get('storeWeekSummary').textContent,'Hoje: 19h às 23h');
  get('storeWeek').open=true;
  const clickable=[...get('storeWeekList').querySelectorAll('button')];
  assert.equal(clickable.length,7);
  assert.equal(clickable[6].getAttribute('aria-current'),'date');
  assert.equal(clickable[6].getAttribute('aria-pressed'),'true');
  clickable[0].click();
  assert.equal(get('storeToday').textContent,'Segunda-feira: fechado');
  assert.equal(get('storeWeekSummary').textContent,'Hoje: 19h às 23h','Dia escolhido não altera o resumo de hoje');
  assert.equal(clickable[0].getAttribute('aria-pressed'),'true');
  assert.equal(clickable[6].getAttribute('aria-pressed'),'false');
  clickable[2].click();
  assert.equal(get('storeToday').textContent,'Quarta-feira: 19h às 23h');
  clickable[6].click();
  assert.equal(get('storeToday').textContent,'Hoje, domingo: 19h às 23h');
 });
 await check({...base,date:'2026-12-21'},(w,d,get)=>assert.equal(get('storeToday').textContent,'Hoje, segunda: não abre'));
 await check({...base,open:true,reason:'scheduled_open'},(w,d,get)=>assert.equal(get('storeOpenStatus').textContent,'Loja aberta agora'));
 await check({...base,reason:'exception_closed'},(w,d,get)=>{
  assert.equal(get('storeToday').textContent,'Hoje, domingo: horário especial');assert.match(get('storeOpenStatus').textContent,/horário especial/);assert.equal(get('storeWeekSummary').textContent,'Horários da semana');
 });
 await check({...base,reason:'manual_closed'},(w,d,get)=>assert.equal(get('storeToday').textContent,'Hoje, domingo: veja a situação da loja acima'));
 await check({...base,reason:'emergency_closed'},(w,d,get)=>assert.equal(get('storeToday').textContent,'Hoje, domingo: veja a situação da loja acima'));
 await check({...base,unknown:true},(w,d,get)=>{assert.equal(get('storeToday').hidden,true);assert.equal(get('storeWeek').hidden,true);assert.equal(w.storeOperationStatus.open,false);},false);
 await check({...base,date:'2026-02-31'},(w,d,get)=>assert.equal(get('storeToday').hidden,true));
 await check({...base,weeklySchedule:{...schedule,0:[{start:'11:30',end:'14:00'},{start:'19:00',end:'23:00'}]}},(w,d,get)=>assert.equal(get('storeToday').textContent,'Hoje, domingo: 11h30 às 14h e 19h às 23h'));
 console.log('PASS horários: hoje e calendário clicável, feriados, bloqueios manuais e múltiplas faixas.');
})().catch(e=>{console.error(e);process.exitCode=1});
