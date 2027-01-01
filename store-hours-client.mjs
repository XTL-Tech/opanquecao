// O relógio e as permissões de pedido continuam vindo do servidor.
const label = document.getElementById('storeOpenStatus');
const today = document.getElementById('storeToday');
const week = document.getElementById('storeWeek');
const weekList = document.getElementById('storeWeekList');
const weekSummary = document.getElementById('storeWeekSummary');
const days = ['domingo','segunda','terça','quarta','quinta','sexta','sábado'];
const mondayFirst = [1,2,3,4,5,6,0];
const shortDays = ['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
const fullDays = ['Domingo','Segunda-feira','Terça-feira','Quarta-feira','Quinta-feira','Sexta-feira','Sábado'];
let selectedDay=null,currentDay=null,calendarDate=null,calendarData=null,calendarHours=null;
let refreshing = false;
function publishStatus(detail) {
  window.storeOperationStatus = detail;
  const closed = detail.enabled === true && detail.open !== true;
  document.documentElement.classList.toggle('store-lights-off', closed);
  document.dispatchEvent(new CustomEvent('store-operation-status',{detail}));
}
function displayTime(raw) {
  if(typeof raw!=='string'||!/^(?:[01]\d|2[0-3]):[0-5]\d$/.test(raw))return null;
  const [h,m]=raw.split(':');
  return Number(h)+'h'+(m==='00'?'':m);
}
function dayShift(windows) {
  if(!Array.isArray(windows)||windows.length>16)return null;
  const periods=windows.map(range=>{
    const a=displayTime(range?.start),b=displayTime(range?.end);
    return a&&b&&range.start<range.end?a+' às '+b:null;
  });
  return periods.includes(null)?null:periods.join(' e ');
}
function dayIndex(date) {
  if(typeof date!=='string'||!/^\d{4}-\d{2}-\d{2}$/.test(date))return null;
  const day=new Date(date+'T00:00:00Z');
  return Number.isFinite(day.getTime())&&day.toISOString().slice(0,10)===date?day.getUTCDay():null;
}
function closedForNewYear(data) {
  return data.date==='2026-12-31' && data.reason==='exception_closed' && data.open===false;
}
function showStatus(text,state) {
  label.hidden=false;
  if(label.textContent!==text)label.textContent=text;
  label.dataset.state=state;
}
function renderSelectedDay() {
  for(const btn of weekList.querySelectorAll('button')){
    const day=Number(btn.dataset.day);
    btn.setAttribute('aria-pressed',String(day===selectedDay));
    if(day===currentDay)btn.setAttribute('aria-current','date');
    else btn.removeAttribute('aria-current');
  }
  if(selectedDay===null||!calendarHours){today.hidden=true;return;}
  const shift=calendarHours[selectedDay], isToday=selectedDay===currentDay;
  const reason=calendarData.reason;
  let text;
  if(isToday&&closedForNewYear(calendarData))text='Quinta-feira, 31/12 · Fechado o dia todo';
  else if(isToday&&['exception_open','exception_closed'].includes(reason))text='Hoje, '+days[selectedDay]+': horário especial';
  else if(isToday&&['manual_closed','manual_open','emergency_closed'].includes(reason))text='Hoje, '+days[selectedDay]+': veja a situação da loja acima';
  else if(isToday&&['scheduled_open','scheduled_closed'].includes(reason))text='Hoje, '+days[selectedDay]+': '+(shift||'não abre');
  else text=fullDays[selectedDay]+': '+(shift||'fechado');
  if(today.textContent!==text)today.textContent=text;
  today.hidden=false;
}
function renderHours(data) {
  calendarHours=days.map((_,i)=>dayShift(data?.weeklySchedule?.[i]));
  if(calendarHours.includes(null)){
    calendarHours=null;week.hidden=true;week.open=false;today.hidden=true;return;
  }
  currentDay=dayIndex(data.date);
  if(data.date!==calendarDate){selectedDay=currentDay;calendarDate=data.date;}
  calendarData=data;
  if(!weekList.children.length){
    const cells=mondayFirst.map(day=>{
      const button=document.createElement('button');
      button.type='button';button.dataset.day=String(day);
      button.setAttribute('aria-label',fullDays[day]);
      button.setAttribute('aria-controls','storeToday');
      button.textContent=shortDays[day];
      return button;
    });
    weekList.replaceChildren(...cells);
  }
  for(const btn of weekList.querySelectorAll('button'))btn.classList.toggle('regular-closed',!calendarHours[Number(btn.dataset.day)]);
  const regular=['scheduled_open','scheduled_closed'].includes(data.reason);
  const text=regular&&currentDay!==null?'Hoje: '+(calendarHours[currentDay]||'não abre'):'Horários da semana';
  if(weekSummary.textContent!==text)weekSummary.textContent=text;
  week.hidden=false;
  renderSelectedDay();
}
weekList.addEventListener('click',event=>{
  const button=event.target.closest('button[data-day]');
  if(!button||!calendarHours)return;
  selectedDay=Number(button.dataset.day);
  renderSelectedDay();
});
async function refreshStatus() {
  if(refreshing)return;
  refreshing=true;
  try {
    const response=await fetch('/api/store-status',{cache:'no-store',signal:AbortSignal.timeout(8000)});
    let data=await response.json();
    const demoMode=new URLSearchParams(window.location.search).get('xtl_demo_loja');
    if(data.demoAvailable&&['aberta','fechada'].includes(demoMode)){
      data={enabled:true,open:demoMode==='aberta',reason:'demo_'+demoMode,date:'demonstracao',canSubscribe:false,simulated:true};
    }
    if(response.ok&&data.enabled===false){
      label.hidden=true;renderHours(null);publishStatus({enabled:false,open:true});return;
    }
    const open=(response.ok||data.simulated===true)&&!data.unknown&&data.enabled===true&&data.open===true;
    publishStatus({enabled:true,open,unknown:!!data.unknown,simulated:!!data.simulated});
    if(data.unknown||(!response.ok&&!data.simulated)){
      renderHours(null);showStatus('Não foi possível confirmar o horário da loja.','unknown');return;
    }
    renderHours(data);
    if(data.simulated){
      showStatus(open?'DEMONSTRAÇÃO: loja aberta (simulada) • envio de pedidos desativado':'DEMONSTRAÇÃO: loja fechada (simulada) • envio de pedidos desativado',open?'open':'closed');
      return;
    }
    if(closedForNewYear(data)){
      showStatus('Hoje, 31/12, o Panquecão não abre. Feliz Ano Novo!', 'closed');
      return;
    }
    const special=data.reason==='exception_open'||data.reason==='exception_closed';
    const text=open?'Loja aberta agora':'Loja fechada agora';
    showStatus(text+(special?' · horário especial':''),open?'open':'closed');
  } catch {
    publishStatus({enabled:true,open:false,unknown:true});
    renderHours(null);
    showStatus('Não foi possível confirmar o horário da loja.','unknown');
  } finally { refreshing=false; }
}
publishStatus({enabled:true,open:false,unknown:true});
refreshStatus();
document.addEventListener('visibilitychange',()=>{if(!document.hidden)refreshStatus();});
setInterval(()=>{if(!document.hidden)refreshStatus();},60000);
