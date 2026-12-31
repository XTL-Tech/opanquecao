'use strict';
const {createHash,randomBytes,createHmac}=require('node:crypto');
const db=require('./backoffice-neon');
const enabled=()=>process.env.TELEGRAM_OPERATOR_PAIRING_ENABLED==='true';
function webhookUrl(){return require('./edge-runtime').origin()+'/api/telegram-approval';}
function secret(token){return process.env.TELEGRAM_APPROVAL_WEBHOOK_SECRET||((enabled()&&token)?createHmac('sha256',token).update('opanquecao:telegram:webhook:v1').digest('hex'):'');}
const hash=value=>createHash('sha256').update(value).digest('hex');
async function call(method,body={}){
 const token=process.env.TELEGRAM_BOT_TOKEN;
 if(!token)throw Object.assign(Error('Bot não configurado.'),{status:503});
 const r=await fetch('https://api.telegram.org/bot'+token+'/'+method,{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(8000)});
 const result=await r.json();
 if(!r.ok||result.ok!==true)throw Object.assign(Error('Telegram indisponível.'),{status:503});
 return result.result;
}
function guard(actor){if(!enabled()||process.env.VERCEL_ENV!=='production')throw Object.assign(Error('Integração indisponível.'),{status:503});if(!['admin','manager'].includes(actor.role))throw Object.assign(Error('Acesso restrito.'),{status:403});}
async function canConfigure(actor){
 if(actor.role==='admin')return true;
 if(actor.role!=='manager')return false;
 const rows=await db.run("SELECT EXISTS(SELECT 1 FROM dp.staff WHERE active AND role='admin') AS has_admin");
 return rows[0]?.has_admin===false;
}
async function status(actor){
 guard(actor);
 const rows=await db.run('SELECT telegram_user_id IS NOT NULL AS linked FROM dp.telegram_operator_links WHERE staff_id=$1',[actor.id]);
 const info=await call('getWebhookInfo');
 return {linked:rows[0]?.linked===true,webhook:info.url===webhookUrl()?'active':info.url?'other':'missing',canConfigure:await canConfigure(actor)};
}
async function begin(actor){
 guard(actor);
 const info=await call('getWebhookInfo');
 if(info.url&&info.url!==webhookUrl())throw Object.assign(Error('O bot já possui outro webhook. Preserve a integração existente e revise a configuração.'),{status:409});
 const configure=await canConfigure(actor);
 if(!info.url&&!configure)throw Object.assign(Error('O administrador deve ativar o bot primeiro.'),{status:403});
 // Existing authorized management can bootstrap when no active admin exists.
 // Never replace a different webhook and never change staff roles.
 if(configure){
  const s=secret(process.env.TELEGRAM_BOT_TOKEN);
  if(!/^[A-Za-z0-9_-]{32,256}$/.test(s))throw Object.assign(Error('Segredo do webhook inválido.'),{status:503});
  await call('setWebhook',{url:webhookUrl(),secret_token:s,allowed_updates:['message','callback_query'],drop_pending_updates:false});
 }
 const bot=await call('getMe');
 if(!/^[A-Za-z0-9_]{5,64}$/.test(bot.username||''))throw Object.assign(Error('Identidade do bot inválida.'),{status:503});
 const code=randomBytes(32).toString('base64url');
 await db.run("INSERT INTO dp.telegram_operator_links(staff_id,pairing_hash,pairing_expires_at) VALUES($1,$2,now()+interval '10 minutes') ON CONFLICT(staff_id) DO UPDATE SET pairing_hash=excluded.pairing_hash,pairing_expires_at=excluded.pairing_expires_at",[actor.id,hash(code)]);
 return {url:'https://t.me/'+bot.username+'?start='+code,expiresMinutes:10};
}
async function redeem(message){
 if(!enabled()||message?.chat?.type!=='private'||message.from?.is_bot===true||String(message.chat.id)!==String(message.from?.id))return false;
 const match=/^\/start ([A-Za-z0-9_-]{43})$/.exec(message.text||'');
 if(!match)return false;
 const id=String(message.from.id);if(!/^[0-9]{1,20}$/.test(id))return false;
 let linked=false;
 try{
  const rows=await db.run("UPDATE dp.telegram_operator_links l SET telegram_user_id=$2,pairing_hash=NULL,pairing_expires_at=NULL,linked_at=now() FROM dp.staff s WHERE l.staff_id=s.user_id AND s.active AND s.role IN ('admin','manager') AND l.pairing_hash=$1 AND l.pairing_expires_at>now() AND (l.telegram_user_id IS NULL OR l.telegram_user_id=$2) AND NOT EXISTS(SELECT 1 FROM dp.telegram_operator_links x WHERE x.telegram_user_id=$2 AND x.staff_id<>l.staff_id) RETURNING l.staff_id",[hash(match[1]),id]);linked=rows.length===1;
 }catch{/* No credential or user data in logs. */}
 try{await call('sendMessage',{chat_id:id,text:linked?'✅ Conta vinculada ao Panquecão. Você pode operar os pedidos no grupo autorizado.':'Vínculo não confirmado. Gere outro link no painel ou solicite a revisão do administrador.'});}catch{}
 return true;
}
async function operator(id){if(!enabled()||!/^[0-9]{1,20}$/.test(id))return null;const rows=await db.run('SELECT l.staff_id FROM dp.telegram_operator_links l JOIN dp.staff s ON s.user_id=l.staff_id WHERE l.telegram_user_id=$1 AND s.active AND s.role IN (\'admin\',\'manager\')',[id]);return rows[0]?.staff_id||null;}
async function hasOperator(){if(!enabled())return false;try{const rows=await db.run("SELECT 1 FROM dp.telegram_operator_links l JOIN dp.staff s ON s.user_id=l.staff_id WHERE l.telegram_user_id IS NOT NULL AND s.active AND s.role IN ('admin','manager') LIMIT 1");return rows.length>0;}catch{return false;}}
async function revoke(actor){guard(actor);await db.run('UPDATE dp.telegram_operator_links SET telegram_user_id=NULL,pairing_hash=NULL,pairing_expires_at=NULL,linked_at=NULL WHERE staff_id=$1',[actor.id]);return {linked:false};}
module.exports={enabled,secret,status,begin,redeem,operator,hasOperator,revoke};
