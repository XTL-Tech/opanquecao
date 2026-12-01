'use strict';
const message = 'Bora comer no Panquecão? 😋\nVamos marcar uma panqueca juntos?\n\nConfira o cardápio e a localização:\nhttps://opanquecao.vercel.app/';
const dialog = document.getElementById('inviteDialog');
document.getElementById('inviteText').textContent = message;
document.getElementById('shareWhatsApp').href = 'https://wa.me/?text=' + encodeURIComponent(message);
document.getElementById('invite').addEventListener('click', () => dialog.showModal());
document.getElementById('closeInvite').addEventListener('click', () => dialog.close());
document.getElementById('copyInvite').addEventListener('click', async () => {
  const status = document.getElementById('inviteStatus');
  try { await navigator.clipboard.writeText(message); status.textContent = 'Convite copiado!'; }
  catch { status.textContent = 'Selecione o texto do convite para copiar.'; }
});
