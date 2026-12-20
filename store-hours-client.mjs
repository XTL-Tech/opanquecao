// Consulta dinâmica do horário; não adota o relógio local para decidir se aceita pedido.
const label = document.getElementById('storeOpenStatus');
let refreshing = false;
function publishStatus(detail) {
  window.storeOperationStatus = detail;
  const closed = detail.enabled === true && detail.open !== true;
  document.documentElement.classList.toggle('store-lights-off', closed);
  document.dispatchEvent(new CustomEvent('store-operation-status',{detail}));
}
async function refreshStatus() {
  if(refreshing)return;
  refreshing=true;
  try {
    const response = await fetch('/api/store-status',{cache:'no-store',signal:AbortSignal.timeout(8000)});
    let data = await response.json();
    const demoMode = new URLSearchParams(window.location.search).get('xtl_demo_loja');
    if (data.demoAvailable && ['aberta','fechada'].includes(demoMode)) {
      data = {
        enabled:true, open:demoMode === 'aberta', reason:'demo_'+demoMode,
        date:'demonstracao', canSubscribe:false, simulated:true
      };
    }
    if (response.ok && data.enabled === false) {
      label.hidden = true;
      publishStatus({enabled:false,open:true});
      return;
    }
    label.hidden = false;
    if(data.weeklySchedule&&typeof data.weeklySchedule==='object'){
      const names=['Dom','Seg','Ter','Qua','Qui','Sex','Sáb'];
      const list=names.map((name,i)=>{const w=data.weeklySchedule[i]||[];return name+' '+(w.length?w.map(r=>r.start+'–'+r.end).join(', '):'fechado');});
      const text=list.join(' · ');
      document.querySelectorAll('[data-store-weekly]').forEach(node=>node.textContent=text);
    }
    const open = (response.ok || data.simulated) && data.enabled === true && data.open === true;
    publishStatus({enabled:true,open,unknown:!!data.unknown,simulated:!!data.simulated});
    if (data.unknown || (!response.ok && !data.simulated)) {
      label.textContent = 'Não foi possível confirmar o horário da loja. Pedidos temporariamente indisponíveis.';
    } else if (open) {
      label.textContent = data.simulated ? 'DEMONSTRAÇÃO: loja aberta (simulada) • envio de pedidos desativado' : 'Loja aberta • pré-pedidos sujeitos à confirmação';
    } else {
      label.textContent = data.simulated ? 'DEMONSTRAÇÃO: loja fechada (simulada) • envio de pedidos desativado' : 'Loja fechada no momento • você pode consultar o cardápio';
    }
  } catch {
    publishStatus({enabled:true,open:false,unknown:true});
    label.hidden = false;
    label.textContent = 'Não foi possível verificar o funcionamento. Você pode consultar o cardápio.';
  } finally { refreshing=false; }
}
publishStatus({enabled:true,open:false,unknown:true});
refreshStatus();
document.addEventListener('visibilitychange', () => {
  if (!document.hidden) refreshStatus();
});
setInterval(() => { if (!document.hidden) refreshStatus(); }, 60000);
