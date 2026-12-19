'use strict';
const assert=require('node:assert/strict');
const db=require('../lib/backoffice-neon'),daily=require('../lib/telegram-daily'),api=require('../api/telegram-approval');
const env=process.env,names=Object.keys(daily.areas);
env.VERCEL_ENV=env.TELEGRAM_DAILY_ENV='preview';
env.TELEGRAM_DAILY_USERS=JSON.stringify(Object.fromEntries(names.map(a=>[a,{11:'staff'}])));
for(const [i,a] of names.entries()){
 const p=a==='pedidos'?'TELEGRAM_':'TELEGRAM_'+a.toUpperCase()+'_';
 env[p+'CHAT_ID']='-100'+i;
 if(['pedidos','gestao','treinamento'].includes(a)){
  env[p+'BOT_TOKEN']=(100+i)+':'+'x'.repeat(30);
  env[p+(i?'':'APPROVAL_')+'WEBHOOK_SECRET']=String(i).repeat(40);
 }
}
const calls=[],tasks=new Set(),slots=new Set();
let role='manager',active=true;
db.staff=async()=>({active,role});
db.configured=()=>true;
db.run=async(sql,p)=>{
 if(sql.startsWith('INSERT INTO dp.telegram_updates'))return [{}];
 if(sql.startsWith('DELETE FROM dp.telegram_updates'))return [];
 if(sql.includes('AS open_count'))return [{open_count:3,delayed:1}];
 if(sql.startsWith('SELECT task'))return [];
 if(sql.startsWith('INSERT INTO dp.telegram_daily')){tasks.add(p.join());return [];}
 if(sql.startsWith('INSERT INTO dp.telegram_reminders')){if(slots.has(p.join()))return [];slots.add(p.join());return [{}];}
 if(sql.startsWith('UPDATE dp.telegram_reminders'))return [];
 if(sql.includes('daily_stock_balance'))return [{name:'Queijo',balance:3,low:true}];
 if(sql.includes('telegram_attendance'))return [{}];
 throw Error('SQL fora do escopo');
};
global.fetch=async(url,opt)=>{calls.push(JSON.parse(opt.body));return {ok:true,json:async()=>({ok:true})}};
const res={setHeader(){},status(s){this.code=s;return this},json(){return this.code}};
let sequence=0;
async function request(area,data,opts={}){
 const c=daily.config(area),from={id:opts.uid||11,is_bot:false};
 const msg={message_id:1,chat:{id:Number(c.chat),type:'supergroup'},from};
 const body=data?{callback_query:{id:'q',from,data,message:{...msg,from:{id:Number(c.bot),is_bot:true}}}}:{message:{...msg,text:'/rotina'}};
 body.update_id=opts.updateId??++sequence;
 return api({method:'POST',query:{bot:opts.bot||c.route},headers:{'x-telegram-bot-api-secret-token':opts.secret||c.secret},body},res);
}
const last=()=>calls.filter(x=>x.chat_id).at(-1);
(async()=>{
 assert.equal(names.length,9);
 for(const a of names){
  role=a==='producao'?'kitchen':a==='logistica'?'courier':'manager';
  calls.length=0;
  assert.equal(await request(a),200);
  assert.ok(last().text.startsWith(daily.areas[a][0]));
  const task=last().reply_markup.inline_keyboard[0][0].callback_data;
  await request(a,task);
  const done=last().reply_markup.inline_keyboard[0][0].callback_data;
  assert.match(done,/^done:/);
  await request(a,done);await request(a,done);
 }
 assert.equal(tasks.size,9);
 calls.length=0;
 await request('estoque',null,{bot:'treinamento'});
 await request('financeiro',null,{uid:44});
 active=false;await request('gestao');active=true;
 assert.equal(await request('gestao',null,{secret:'bad'}),403);
 role='courier';await request('financeiro');role='manager';
 assert.equal(calls.length,0);
 await request('treinamento','op:cash_close');
 assert.equal(last(),undefined);
 for(let i=0;i<=7;i++){await request('treinamento','sim:'+i);assert.match(last().text,/SIMULAÇÃO/);}
 await request('estoque','saldo');assert.match(last().text,/Repor/);
 await request('equipe','entrada:'+require('../lib/backoffice-core').businessDate());
 assert.match(calls.at(-1).text,/Chegada/);
 env.CRON_SECRET='z'.repeat(40);
 env.TELEGRAM_DAILY_SCHEDULE=JSON.stringify({gestao:Array.from({length:24},(_,i)=>String(i).padStart(2,'0'))});
 const tick={method:'GET',query:{daily:'1'},headers:{}};
 assert.equal(await api(tick,res),401);
 tick.headers.authorization='Bearer '+env.CRON_SECRET;
 calls.length=0;
 for(let i=0;i<2;i++)assert.equal(await api(tick,res),200);
 assert.equal(calls.length,1);
 console.log('PASS nove grupos, perfis, tarefas, treinamento, estoque, presença e lembrete único');
})().catch(e=>{console.error(e);process.exitCode=1});
