'use strict';
const {timingSafeEqual,createHmac}=require('node:crypto');
const db=require('./backoffice-neon'),core=require('./backoffice-core');
const boards=require('./telegram-boards');
const areas={
 pedidos:['Pedidos','Conferir canais de venda','Verificar pedidos em aberto','Resolver pedidos pendentes'],
 producao:['Produção','Conferir higiene e equipamentos','Revisar fila e insumos','Higienizar e desligar equipamentos'],
 logistica:['Logística','Conferir escala e bolsas','Revisar entregas em rota','Conferir retornos e prestação de contas'],
 estoque:['Estoque','Conferir validade e mínimos','Lançar compras e perdas','Conferir inventário'],
 financeiro:['Financeiro','Conferir fundo de caixa','Verificar recebimentos e despesas','Conciliar e fechar caixa'],
 gestao:['Gestão','Revisar escala e pendências','Conferir filas e atrasos','Revisar resultado e divergências'],
 equipe:['Equipe','Confirmar escala e presença','Conferir postos e intervalos','Revisar ocorrências com a gestão'],
 relacionamento:['Relacionamento','Revisar contatos vencidos','Tratar reclamações','Revisar retornos pendentes'],
 treinamento:['Treinamento','Abrir simulação','Executar pedido fictício','Revisar o exercício']
};
const routes={pedidos:['pedidos','producao','logistica'],gestao:['gestao','financeiro','estoque','equipe','relacionamento'],treinamento:['treinamento']};
const ops={
 estoque:{ingredient_purchases:'Compras',ingredient_purchase_save:'Registrar compra',operating_cost_save:'Registrar custo ou perda'},
 financeiro:{operating_costs:'Despesas',operating_cost_save:'Lançar despesa',treasury:'Tesouraria',treasury_save:'Registrar obrigação',cash_close:'Fechar caixa'},
 gestao:{management_reports:'Relatórios',live_bi:'Indicadores',store_operations:'Horários',store_operations_save:'Alterar horários'}
};
const steps=['Aceitar pedido','Conferir Pix','Iniciar preparo','Marcar pronto','Assumir entrega','Confirmar entrega','Concluir exercício'];
const button=(text,callback_data)=>[{text,callback_data}];
const home=button('Voltar ao início','dia');
function config(area){
 const e=process.env;
 if(!Object.hasOwn(areas,area)||!['preview','production'].includes(e.VERCEL_ENV)||e.TELEGRAM_DAILY_ENV!==e.VERCEL_ENV)return;
 const route=Object.keys(routes).find(k=>routes[k].includes(area));
 const prefix=k=>k==='pedidos'?'TELEGRAM_':'TELEGRAM_'+k.toUpperCase()+'_';
 const token=k=>e[prefix(k)+'BOT_TOKEN'];
 const secret=k=>k==='pedidos'?require('./telegram-pairing').secret(token(k)):e[prefix(k)+'WEBHOOK_SECRET'];
 const chat=k=>e[k==='pedidos'?'TELEGRAM_CHAT_ID':'TELEGRAM_'+k.toUpperCase()+'_CHAT_ID'];
 const bot=token(route)?.split(':')[0];
 if(!/^[1-9]\d{0,15}:[\w-]{20,}$/.test(token(route))||!Number.isSafeInteger(Number(bot))||!Number.isSafeInteger(Number(chat(area)))||!secret(route)||!/^[-\w]{32,256}$/.test(secret(route))||!/^-[1-9]\d{1,15}$/.test(chat(area)))return;
 if(Object.keys(areas).some(k=>k!==area&&chat(k)===chat(area)))return;
 if(Object.keys(routes).some(k=>k!==route&&(bot===token(k)?.split(':')[0]||secret(k)===secret(route))))return;
 let users;
 try{users=JSON.parse(e.TELEGRAM_DAILY_USERS)[area]}catch{return;}
 if(!users||typeof users!=='object'||Array.isArray(users)||!Object.keys(users).length||Object.entries(users).some(([k,v])=>!/^[1-9]\d{0,15}$/.test(k)||!Number.isSafeInteger(Number(k))||typeof v!=='string'||v.startsWith('service:')||!/^[-\w.:]{1,150}$/.test(v)))return;
 if(new Set(Object.values(users)).size!==Object.keys(users).length)return;
 return {route,area,bot,users,chat:chat(area),token:token(route),secret:secret(route)};
}
async function call(c,method,body){
 const r=await fetch('https://api.telegram.org/bot'+c.token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(5000)});
 const result=await r.json();
 if(r.ok&&result.ok===true)return result.result;
 const rejected=result.ok===false&&r.status>=400&&r.status<500;
 if(rejected&&r.status===400&&method==='editMessageText'&&/message is not modified/i.test(result.description))return true;
 throw Object.assign(Error('Telegram indisponível'),{rejected,retryAfter:result.parameters?.retry_after,
  missing:rejected&&r.status===400&&/message to edit not found|message to pin not found/i.test(result.description)});
}
function permits(area,role){
 if(['producao','logistica'].includes(area))return role===(area==='producao'?'kitchen':'courier');
 if(['admin','manager'].includes(role))return true;
 if(['pedidos','relacionamento'].includes(area))return role==='attendant';
 return ['treinamento','equipe'].includes(area)&&['attendant','kitchen','courier'].includes(role);
}
const day=()=>core.businessDate();
async function board(c,send){
 const a=c.area,[title,...tasks]=areas[a],date=day();
 const list=await db.run('SELECT task FROM dp.telegram_daily WHERE area=$1 AND business_day=$2',[a,date]);
 const done=new Set(list.map(r=>r.task));
 const rows=tasks.map((t,i)=>button((done.has(String(i))?'✅ ':'☐ ')+t,'task:'+date+':'+i));
 if(['producao','logistica'].includes(a))rows.push(button('Abrir fila','fila:0'));
 if(a==='pedidos')rows.push(button('Atender pedidos','bo:home'));
 if(a==='equipe')rows.push(button('Registrar chegada','entrada:'+date),button('Registrar saída','saida:'+date));
 if(a==='estoque')rows.push(button('Saldo estimado e validade','saldo'));
 if(a==='treinamento')rows.push(button('Simular pedido','sim:0'));
 if(a==='relacionamento')rows.push(button('Fila de pós-venda','pos'));
 if(['gestao','financeiro'].includes(a))rows.push(button('Resumo do caixa','caixa'));
 if(a==='gestao')rows.push(button('Pendências dos setores','resumo'));
 for(const [op,label] of Object.entries(ops[a]||{}))if(require('./telegram-panel').available(op))rows.push(button(label,'op:'+op));
 if(boards.enabled()&&boards.manager(c))rows.push(button('Fixar painel do setor','fixar'));
 rows.push(button('Atualizar','dia'));
 let extra='';
 if(['gestao','producao','logistica','pedidos'].includes(a)){
  const stages={producao:['accepted','preparing'],logistica:['completed','out_for_delivery'],pedidos:['pending_customer','awaiting_acceptance']};
  const states=stages[a]||Object.values(stages).flat();
  const [stats]=await db.run("SELECT count(*) AS open_count,count(*) FILTER(WHERE created_at<now()-interval '45 minutes') AS delayed FROM dp.orders WHERE status=ANY($1::text[]) AND (NOT $2::boolean OR fulfillment->>'type'='delivery')",[states,a==='logistica']);
  extra='\nNa fila · '+stats.open_count+' · Criados há mais de 45 min · '+stats.delayed;
 }
 return send(title+' · '+date.split('-').reverse().join('/')+extra+'\nAbra uma tarefa para confirmar a conclusão.'+(a==='pedidos'?'\nUse /menu para atender pedidos.':''),rows);
}
async function handler(req,res,legacy){
 let code=200,body;
 const response={setHeader:(...args)=>res.setHeader(...args),status(n){code=n;return this},json(v){body=v;}};
 const state={changed:false};
 try{
  await routeUpdate(req,response,legacy,state);
 }catch{code=503;body={ok:false};}
 // Um erro ao sincronizar avisos não invalida uma operação já registrada.
 if(state.changed&&boards.enabled()){
  try{if(await boards.refresh())console.warn('telegram_board_pending');}
  catch{console.warn('telegram_board_refresh_failed');}
 }
 return res.status(code).json(body||{ok:code===200});
}
async function routeUpdate(req,res,legacy,state){
 const end=(code=200)=>res.status(code).json({ok:code===200});
 res.setHeader('Cache-Control','no-store');
 const {message:m,callback_query:q}=req.body||{},msg=q?.message||m,from=q?.from||m?.from;
 const route=req.query?.bot??'pedidos';
 if(typeof route!=='string'||!Object.hasOwn(routes,route)||req.method!=='POST')return end(400);
 const area=routes[route].find(a=>msg?.chat?.id!=null&&String(msg?.chat?.id)===process.env[a==='pedidos'?'TELEGRAM_CHAT_ID':'TELEGRAM_'+a.toUpperCase()+'_CHAT_ID']);
 const data=typeof q?.data==='string'?q.data:'',cmd=typeof m?.text==='string'?m.text.split(/[@\s]/)[0]:undefined;
 const daily=cmd==='/rotina'||/^(dia$|abrir$|fixar$|pin:|task:|done:)/.test(data);
 if(msg?.chat?.type==='private')return end();
 if(!area)return end();
 const c=config(area);
 if(!c||!db.configured())return end(503);
 const h=req.headers?.['x-telegram-bot-api-secret-token'];
 if(typeof h!=='string'||Buffer.byteLength(h)!==c.secret.length||!timingSafeEqual(Buffer.from(h),Buffer.from(c.secret)))return end(403);
 if((m&&q)||m?.sender_chat||!['group','supergroup'].includes(msg.chat.type)||!Number.isSafeInteger(msg.message_id)||msg.message_id<1||!Number.isSafeInteger(from?.id)||from.id<1||from.is_bot!==false||!Object.hasOwn(c.users,from.id))return end();
 if(q&&(msg.from?.is_bot!==true||String(msg.from.id)!==c.bot||typeof q.id!=='string'||!q.id||q.id.length>128||typeof q.data!=='string'))return end();
 const role={producao:'kitchen',logistica:'courier'}[area];
 const sector=role&&!daily&&(cmd==='/fila'||/^(fila|ver|confirmar|endereco):/.test(data));
 if(role&&!sector&&!daily&&!['/menu','/start','/painel'].includes(cmd))return end();
 if(!q&&!m?.reply_to_message&&!/^\/(rotina|menu|start|painel|limpar|fila|frete|caixa)$/.test(cmd))return end();
 if(q&&msg.text?.startsWith(boards.heading)&&data!=='abrir')return end();
 const updateId=req.body.update_id;
 if(!Number.isSafeInteger(updateId)||updateId<0)return end();
 const id=c.users[from.id];
 let answered=false;
 async function answer(text){
  if(!q||answered)return;
  answered=true;
  await call(c,'answerCallbackQuery',{callback_query_id:q.id,text}).catch(()=>{});
 }
 const edit=q&&data!=='abrir';
 const send=(text,rows=[home])=>call(c,edit?'editMessageText':'sendMessage',{chat_id:c.chat,message_id:edit?msg.message_id:undefined,text,protect_content:true,reply_markup:{inline_keyboard:rows}});
 try{
  const staff=await db.staff(id);
  if(!staff?.active)return end();
  c.actor={id,role:staff.role};
  const installOnly=role&&role!==staff.role&&boards.manager(c)&&boards.enabled();
  if(!installOnly&&!permits(area,staff.role))return end();
  const claim=await db.run(`INSERT INTO dp.telegram_updates(bot_id,update_id) VALUES($1,$2)
   ON CONFLICT(bot_id,update_id) DO UPDATE SET received_at=now()
   WHERE dp.telegram_updates.received_at<now()-interval '48 hours' RETURNING update_id`,[c.bot,updateId]);
  if(!claim.length){await answer('Solicitação já recebida. Atualize o painel.');return end();}
  if(installOnly){
   if(data==='fixar'||data.startsWith('pin:'))await boards.pin(c,q,send,answer);
   else if(cmd==='/rotina'||data==='abrir'||data==='dia'){
    await send('Administração · '+areas[area][0]+'\nA fila exige o perfil do setor.',[button('Fixar painel do setor','fixar')]);
    await answer('Administração do painel');
   }
   return end();
  }
  state.changed=/^(done|entrada|saida|confirmar|assumir|accept|reject|finish|pay_\w+|pix_confirm|bo:yes|bo:step|!\d):/.test(data)||
   cmd==='/frete'||!!m?.reply_to_message||data==='dia'||data==='abrir'||cmd==='/rotina';
  if(data==='fixar'||data.startsWith('pin:')){
   await boards.pin(c,q,send,answer);
   return end();
  }
  if(sector)return await require('./telegram-sectors')(req,res,{...c,role},call);
  if(area==='pedidos'&&!daily)return await legacy(req,res,c);
  const allowed=Object.keys(ops[area]||{});
  if(allowed.length&&(data.startsWith('bo:step:')||m?.reply_to_message&&!cmd?.startsWith('/')||data.startsWith('op:')&&allowed.includes(data.slice(3)))){
   await require('./telegram-panel').scoped(c,req.body,answer,allowed,data.startsWith('op:')?data.slice(3):null);
   return end();
  }
  const task=/^(task|done):(\d{4}-\d\d-\d\d):([012])$/.exec(data);
  if(task){
   if(task[2]!==day()){await answer('Dia encerrado. Abra /rotina.');return end();}
   if(task[1]==='task')await send('Concluir esta tarefa?\n'+areas[area][1+Number(task[3])],[button('Confirmar','done:'+task[2]+':'+task[3]),home]);
   else{
    await db.run('INSERT INTO dp.telegram_daily(business_day,area,task,actor) VALUES($1,$2,$3,$4) ON CONFLICT DO NOTHING',[task[2],area,task[3],id]);
    await board(c,send);
   }
  }else if(['dia','abrir','bo:home'].includes(data)||['/menu','/start','/rotina','/painel'].includes(cmd))await board(c,send);
  else if(area==='equipe'&&['entrada:'+day(),'saida:'+day()].includes(data)){
   const enter=data.startsWith('entrada');
   const rows=await db.run(enter?'INSERT INTO dp.telegram_attendance(business_day,actor) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING actor':'UPDATE dp.telegram_attendance SET left_at=now() WHERE business_day=$1 AND actor=$2 AND left_at IS NULL RETURNING actor',[day(),id]);
   await answer(rows.length?(enter?'Chegada registrada.':'Saída registrada.'):'Sem alteração. Confira o registro.');
  }else if(area==='estoque'&&data==='saldo'){
   const rows=await db.run('SELECT *,balance<minimum AS low,expires_on<=$1::date AS expired FROM dp.daily_stock_balance ORDER BY balance<minimum DESC,expires_on,name LIMIT 40',[day()]);
   await send(('Estimativa por ficha técnica · até 40 itens\n'+(rows.map(v=>[v.name,v.balance,v.base_unit,v.low?'· Repor':'',v.expired?'· Verificar validade':''].filter(Boolean).join(' ')).join('\n')||'Cadastre o inventário e as fichas técnicas.')).slice(0,3900));
  }
  else if(area==='treinamento'&&/^sim:[0-7]$/.test(data)){
   const i=Number(data.slice(4));
   await send('🧪 SIMULAÇÃO · Sem produção ou cobrança\nPedido fictício · 1 panqueca · Parobé\n'+(steps[i]?'Próxima etapa · '+steps[i]:'Exercício concluído.'),steps[i]?[button(steps[i],'sim:'+(i+1)),home]:[home]);
  }else if(data==='caixa'&&['gestao','financeiro'].includes(area)){
   const cash=require('./telegram-cash');
   await send(cash.render(await cash.snapshot(day())));
  }else if(area==='gestao'&&data==='resumo'){
   const s=await boards.snapshot();
   await send('Pendências de hoje\n'+boards.summary('gestao',s)+'\n\nRotinas por setor\n'+
    Object.keys(areas).map(k=>areas[k][0]+' · '+(s.tasks[k]||0)+'/3 concluídas').join('\n'),
    [button('Atualizar pendências','resumo'),home]);
  }else if(area==='relacionamento'&&(data==='pos'||data.startsWith('assumir:'))){
   const post=require('./after-sales'),actor={id,role:staff.role};
   const {tasks}=await post.queue(actor);
   const tag=o=>createHmac('sha256',c.secret).update(id+':'+o.request_id).digest('hex').slice(0,24);
   const pending=tasks.filter(o=>o.due&&o.state==='pending');
   if(data==='pos')await send('Contatos vencidos · '+pending.length+'\nProblemas · '+tasks.filter(o=>o.state==='issue').length+'\nUse o painel para o contato.',[...pending.slice(0,8).map(o=>button('Assumir #'+o.ref_code,'assumir:'+tag(o))),home]);
   else{
    const o=pending.find(v=>'assumir:'+tag(v)===data);
    if(o)await post.change(actor,{id:o.request_id,next:'claimed',note:''});
    await send(o?'Atendimento assumido. Continue no painel.':'Atualize a fila.',[button('Atualizar','pos'),home]);
   }
  }else{await answer('Use /rotina.');return end();}
  await answer('Atualizado');
 }catch{await answer('Consulte /rotina antes de repetir.');return end(q?200:503);}
 return end();
}
module.exports={handler,config,areas,board,call,routes,permits};

// Reserva atômica por setor e horário. Uma resposta ambígua jamais dispara um segundo envio.
const claimReminder=`INSERT INTO dp.telegram_reminders AS r(business_day,area,slot)
 VALUES($1,$2,$3) ON CONFLICT(business_day,area,slot) DO UPDATE
 SET state='claimed',attempts=r.attempts+1,updated_at=now(),retry_at=NULL
 WHERE r.state='retry' AND r.attempts<3 AND r.retry_at<=now() RETURNING attempts`;
async function reminders(){
 const schedule=JSON.parse(process.env.TELEGRAM_DAILY_SCHEDULE||'{}');
 const hour=new Intl.DateTimeFormat('pt-BR',{timeZone:'America/Sao_Paulo',hour:'2-digit',hourCycle:'h23'}).format(new Date());
 const date=day();
 let sent=0,failed=0;
 await db.run("DELETE FROM dp.telegram_updates WHERE received_at<now()-interval '48 hours'");
 await db.run("UPDATE dp.telegram_reminders SET state='uncertain',updated_at=now() WHERE state='claimed' AND updated_at<now()-interval '2 minutes'");
 await Promise.all(Object.keys(areas).map(async area=>{
  if(!Array.isArray(schedule[area])||!schedule[area].includes(hour))return;
  const c=config(area);
  if(!c){failed++;return;}
  const args=[date,area,hour];
  const [claim]=await db.run(claimReminder,args);
  if(!claim)return;
  let attempted=false;
  try{
   await board(c,(text,rows)=>{
    attempted=true;
    return call(c,'sendMessage',{chat_id:c.chat,text,protect_content:true,reply_markup:{inline_keyboard:rows}});
   });
   await db.run("UPDATE dp.telegram_reminders SET state='sent',updated_at=now() WHERE business_day=$1 AND area=$2 AND slot=$3 AND state='claimed'",args);
   sent++;
  }catch(e){
   failed++;
   const state=attempted&&!e.rejected?'uncertain':claim.attempts>=3?'failed':'retry';
   const delay=Math.max(60,Math.min(86400,Number(e.retryAfter)||0));
   await db.run(`UPDATE dp.telegram_reminders SET state=$4,updated_at=now(),retry_at=now()+make_interval(secs=>$5)
    WHERE business_day=$1 AND area=$2 AND slot=$3 AND state='claimed'`,[...args,state,delay]);
  }
 }));
 failed+=await boards.refresh();
 return {sent,failed};
}
module.exports.reminders=reminders;
module.exports.tick=async(req,res)=>{
 res.setHeader('Cache-Control','no-store');
 if(req.method!=='GET'||!require('./telegram-cash').cronAuthorized(req))return res.status(401).json({ok:false});
 if(!['preview','production'].includes(process.env.VERCEL_ENV)||process.env.TELEGRAM_DAILY_ENV!==process.env.VERCEL_ENV||!db.configured())return res.status(503).json({ok:false});
 try{
  const result=await reminders();
  return res.status(result.failed?503:200).json(result);
 }catch{return res.status(503).json({ok:false});}
};
