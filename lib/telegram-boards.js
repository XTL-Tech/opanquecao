'use strict';
const {createHash,createHmac,randomUUID}=require('node:crypto');
const db=require('./backoffice-neon');
const {businessDate}=require('./backoffice-core');
const cities=require('../delivery-areas.json').prepaidPixCities;
const enabled=()=>process.env.TELEGRAM_BOARDS_ENABLED==='true'&&
 ['production','preview'].includes(process.env.VERCEL_ENV)&&
 process.env.TELEGRAM_DAILY_ENV===process.env.VERCEL_ENV;
const manager=c=>['manager','admin'].includes(c.actor?.role);
const button=(text,callback_data)=>[{text,callback_data}];
const heading='📌 O Panquecão · ';
const keyboard=[[{text:'Abrir meu painel',callback_data:'abrir'}]];
const sha=text=>createHash('sha256').update(text).digest('hex');

// Uma leitura para todos os setores. Nunca encaminhar dados do cliente no painel compartilhado.
const totalsSQL=`WITH work AS (
 SELECT status,created_at,payment_status,delivery_fee_cents,
  fulfillment->>'type'='delivery' AS delivery,
  fulfillment->>'city'=ANY($2::text[]) AND
   (payment_status IS DISTINCT FROM 'paid' OR payment_method IS DISTINCT FROM 'pix') AS pix
 FROM dp.orders WHERE status NOT IN ('delivered','cancelled') OR
  (status='delivered' AND payment_status='pending')
)
SELECT
 count(*) FILTER(WHERE status IN ('pending_customer','awaiting_acceptance','returned_to_attendant')) AS waiting,
 count(*) FILTER(WHERE status='returned_to_attendant') AS returned,
 count(*) FILTER(WHERE delivery AND delivery_fee_cents IS NULL AND status<>'delivered') AS fee,
 count(*) FILTER(WHERE delivery AND pix AND status IN ('accepted','preparing')) AS pix,
 count(*) FILTER(WHERE status='accepted' AND NOT (delivery AND (pix OR delivery_fee_cents IS NULL))) AS ready,
 count(*) FILTER(WHERE status='preparing') AS cooking,
 count(*) FILTER(WHERE status='completed' AND NOT delivery) AS counter,
 count(*) FILTER(WHERE status='completed' AND delivery) AS dispatch,
 count(*) FILTER(WHERE status='out_for_delivery') AS moving,
 count(*) FILTER(WHERE status='delivered' AND payment_status='pending') AS unpaid,
 count(*) FILTER(WHERE status<>'delivered' AND created_at<now()-interval '45 minutes') AS late,
 (SELECT count(*) FROM dp.daily_stock_balance WHERE balance<minimum OR expires_on<=$1::date) AS stock,
 (SELECT count(*) FROM dp.daily_stock_base) AS tracked,
 (SELECT count(*) FROM dp.after_sales WHERE state='pending' AND due_at<=now()) AS contacts,
 (SELECT count(*) FROM dp.after_sales WHERE state='issue') AS issues,
 (SELECT count(*) FROM dp.telegram_attendance WHERE business_day=$1 AND left_at IS NULL) AS present,
 (SELECT count(*) FROM dp.telegram_reminders WHERE business_day=$1 AND
   (state IN ('retry','failed','uncertain') OR (state='claimed' AND updated_at<now()-interval '2 minutes'))) AS alerts,
 (SELECT count(*) FROM dp.telegram_boards WHERE failures>0) AS failures,
 (SELECT coalesce(jsonb_object_agg(area,n),'{}'::jsonb) FROM
  (SELECT area,count(*) AS n FROM dp.telegram_daily WHERE business_day=$1 GROUP BY area) t) AS tasks
 FROM work`;
async function snapshot(){
 const date=businessDate();
 const [s]=await db.run(totalsSQL,[date,cities]);
 return {...s,date};
}
function summary(a,s){
 const stock=Number(s.tracked)?'Reposição ou validade · '+s.stock:'Estoque sem saldo inicial cadastrado';
 const queue='Aguardando atendimento · '+s.waiting+' · Devolvidos · '+s.returned;
 const checkout='Falta frete · '+s.fee+' · Pix pendente · '+s.pix;
 const kitchen='Liberados para preparo · '+s.ready+' · Em preparo · '+s.cooking;
 const delivery='Prontos para entrega · '+s.dispatch+' · Em rota · '+s.moving;
 const pending='Concluídos sem baixa · '+s.unpaid;
 const care='Retornos vencidos · '+s.contacts+' · Problemas · '+s.issues;
 return {
  pedidos:[queue,checkout,'Prontos para servir ou retirar · '+s.counter],
  producao:[kitchen,'Aguardando Pix · '+s.pix],
  logistica:[delivery],financeiro:[pending,'Aguardando Pix · '+s.pix],
  gestao:['Em aberto há mais de 45 min · '+s.late,queue,checkout,kitchen,delivery,pending,stock,care,
    'Lembretes a revisar · '+s.alerts+' · Painéis com falha · '+s.failures],
  equipe:['No turno · '+s.present],estoque:[stock],relacionamento:[care],
  treinamento:['Pratique com um pedido fictício, sem cobrança.']
 }[a].join('\n');
}
function render(c,s){
 const title=require('./telegram-daily').areas[c.area][0];
 return heading+title+' · '+s.date.split('-').reverse().join('/')+'\n'+summary(c.area,s)+
  '\nTarefas concluídas · '+(s.tasks[c.area]||0)+'/3\nAbra o painel para consultar a fila atual.';
}
// Só editar a mensagem previamente registrada, sem criar uma cópia em caso de erro.
async function sync(c,row,s,force=false){
 const text=render(c,s),digest=sha(text),lease=randomUUID();
 if(!force&&row.pinned&&row.digest===digest&&!row.failures)return;
 const values=[c.area,c.chat,c.bot,row.message_id,lease];
 const claim=await db.run(`UPDATE dp.telegram_boards SET lease=$5,lease_until=now()+interval '25 seconds'
  WHERE area=$1 AND chat_id=$2 AND bot_id=$3 AND message_id=$4
  AND (lease_until IS NULL OR lease_until<now()) AND ($6::boolean OR retry_at IS NULL OR retry_at<=now())
  AND ($6::boolean OR digest IS DISTINCT FROM $7 OR NOT pinned OR failures>0)
  RETURNING pinned`,[...values,force,digest]);
 if(!claim.length)return;
 const args={chat_id:c.chat,message_id:Number(row.message_id)};
 const call=require('./telegram-daily').call;
 try{
  await call(c,'editMessageText',{...args,text,reply_markup:{inline_keyboard:keyboard}});
  if(!claim[0].pinned||force)await call(c,'pinChatMessage',{...args,disable_notification:true});
  await db.run(`UPDATE dp.telegram_boards SET digest=$6,pinned=true,lease=NULL,lease_until=NULL,
   failures=0,retry_at=NULL,updated_at=now() WHERE area=$1 AND chat_id=$2 AND bot_id=$3 AND message_id=$4 AND lease=$5`,[...values,digest]);
  return true;
 }catch(error){
  await db.run(`UPDATE dp.telegram_boards SET failures=failures+1,lease=NULL,lease_until=NULL,
   digest=CASE WHEN $6::boolean THEN 'missing' ELSE digest END,
   retry_at=now()+make_interval(secs=>least(3600,30*power(2,least(7,failures)))),updated_at=now()
   WHERE area=$1 AND chat_id=$2 AND bot_id=$3 AND message_id=$4 AND lease=$5`,[...values,error.missing===true]);
  throw Error('Painel pendente');
 }
}
async function refresh(){
 if(!enabled())return 0;
 const rows=await db.run('SELECT area,chat_id,bot_id,message_id,pinned,digest,failures FROM dp.telegram_boards WHERE retry_at IS NULL OR retry_at<=now()');
 if(!rows.length)return 0;
 const s=await snapshot();
 const results=await Promise.allSettled(rows.map(row=>{
  const c=require('./telegram-daily').config(row.area);
  if(!c||String(row.chat_id)!==c.chat||String(row.bot_id)!==c.bot)return false;
  return sync(c,row,s);
 }));
 return results.filter(r=>r.status==='rejected'||r.value===false).length;
}
async function pin(c,q,send,answer){
 if(!enabled()||!manager(c))return answer('Somente a gestão pode fixar o painel.');
 const mid=q.message.message_id;
 const sign=t=>createHmac('sha256',c.secret).update([c.area,c.chat,c.bot,mid,c.actor.id,t].join('|')).digest('hex').slice(0,24);
 const time=Math.floor(Date.now()/1000);
 if(q.data==='fixar'){
  await send('Fixar o resumo deste setor para todos no grupo? O bot reutilizará a mesma mensagem.',
   [button('Confirmar fixação','pin:'+time+':'+sign(time)),button('Cancelar','dia')]);
  return answer('Confira o grupo antes de confirmar.');
 }
 const [,stamp,signature]=q.data.split(':');
 if(!/^\d{10}$/.test(stamp)||Number(stamp)>time||time-Number(stamp)>600||sign(stamp)!==signature)
  return answer('Confirmação expirada ou de outro operador.');
 const [row]=await db.run(`INSERT INTO dp.telegram_boards AS b(area,chat_id,bot_id,message_id,actor)
  VALUES($1,$2,$3,$4,$5) ON CONFLICT(area) DO UPDATE SET
  chat_id=excluded.chat_id,bot_id=excluded.bot_id,actor=excluded.actor,
  message_id=CASE WHEN b.chat_id=excluded.chat_id AND b.bot_id=excluded.bot_id AND b.digest IS DISTINCT FROM 'missing'
    THEN b.message_id ELSE excluded.message_id END,
  pinned=false,updated_at=now() WHERE b.lease_until IS NULL OR b.lease_until<now() RETURNING message_id`,
  [c.area,c.chat,c.bot,mid,c.actor.id]);
 if(!row)return answer('Atualização em andamento. Consulte a rotina.');
 const ok=await sync(c,row,await snapshot(),true);
 if(Number(row.message_id)!==mid)await send('O painel deste grupo foi mantido.',[button('Voltar ao início','dia')]);
 return answer(ok?'Painel fixado.':'Atualização em andamento.');
}
module.exports={enabled,manager,heading,summary,snapshot,refresh,pin,totalsSQL};
