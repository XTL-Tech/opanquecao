'use strict';
const $=id=>document.getElementById(id),status=$('status'),begin=$('begin'),pair=$('pair'),revoke=$('revoke'),refresh=$('refresh'),test=$('test');
async function request(action){
 const r=await fetch('/api/telegram-approval?setup=1',{credentials:'same-origin',cache:'no-store',...(action?{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify(action)}:{})});
 const data=await r.json();if(!r.ok)throw Error(data.error||'Não foi possível consultar.');return data;
}
async function load(){
 try{const r=await request();status.textContent=(r.webhook==='active'?'Bot conectado.':r.webhook==='other'?'Outro webhook está configurado.':'Bot ainda não ativado.')+' '+(r.linked?'Sua conta está vinculada.':'Sua conta ainda não está vinculada.');begin.disabled=r.webhook==='other';revoke.hidden=!r.linked;test.hidden=!r.linked||r.webhook!=='active';if(r.linked){pair.hidden=true;pair.removeAttribute('href');}}
 catch(e){status.textContent=e.message+' Entre no painel com sua conta de gestão.';begin.disabled=true;test.hidden=true;}
}
begin.onclick=async()=>{begin.disabled=true;pair.hidden=true;try{const r=await request({action:'begin'});if(!/^https:\/\/t\.me\/[A-Za-z0-9_]+\?start=[A-Za-z0-9_-]{43}$/.test(r.url))throw Error('Link inválido.');pair.href=r.url;pair.hidden=false;status.textContent='Abra o Telegram, toque em Iniciar e depois atualize a situação.';}catch(e){status.textContent=e.message;}finally{begin.disabled=false;}};
test.onclick=async()=>{test.disabled=true;try{const r=await request({action:'test',confirmed:true});status.textContent='Teste '+r.reference+' enviado. Cupom: '+(r.imageConfirmed?'confirmado.':'não confirmado. Confira o grupo.');}catch(e){status.textContent=e.message;}finally{test.disabled=false;}};
refresh.onclick=()=>void load();
revoke.onclick=async()=>{if(!confirm('Desvincular sua conta do Telegram?'))return;try{await request({action:'revoke',confirmed:true});pair.hidden=true;pair.removeAttribute('href');await load();}catch(e){status.textContent=e.message;}};
void load();

$('cleanup').onclick=async()=>{
 const button=$('cleanup');button.disabled=true;
 try{const r=await request({action:'clean_qa',confirmed:true});status.textContent='Mensagens de teste removidas agora: '+r.removed;}
 catch{status.textContent='Não foi possível confirmar a remoção das mensagens.';}
 finally{button.disabled=false;}
};

$('cleanbot').onclick=async()=>{
 const button=$('cleanbot');button.disabled=true;
 try{const r=await request({action:'clean_bot',confirmed:true});status.textContent='Mensagens removidas: '+r.removed+'. Sem confirmação: '+r.failed+'.';}
 catch{status.textContent='Não foi possível confirmar a limpeza.';}
 finally{button.disabled=false;}
};
