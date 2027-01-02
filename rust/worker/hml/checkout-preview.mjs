// Qualification preview only. This file is not part of the public production build.
function once(source, before, after) {
  if(source.split(before).length!==2)throw Error("HML fixture source differs");
  return source.replace(before,after);
}
export function decorateCheckout(html,cart) {
  html=once(html,'<body>','<body><aside role="status" style="padding:10px 14px;text-align:center;background:#fff3cd;color:#402b00;font-size:14px;font-weight:700">HOMOLOGAÇÃO • teste apenas com dados fictícios. Não envia pedidos à loja.</aside>');
  cart='let hmlGuestCheckout=false;\n'+cart;
  cart=once(cart,' if(cpfComanda&&localMode){',` if(c.hmlGuestCheckout===true){
  hmlGuestCheckout=true;
  const e=checkoutForm.elements;
  e.customerName.value='Cliente de teste';e.customerName.readOnly=true;
  e.customerPhone.value='51900000000';e.customerPhone.readOnly=true;
  checkoutForm.querySelector('input[name="fulfillmentType"][value="delivery"]').disabled=true;
  e.fulfillmentType.value='pickup';setDeliveryMode();
  byId('checkoutAccount').hidden=true;
  e.orderNote.placeholder='Observação fictícia (sem dados pessoais)';
 }
 if(cpfComanda&&localMode){`);
  cart=once(cart,"byId('sendOrder').textContent='Enviar pedido à loja';",
    "byId('sendOrder').textContent=c.hmlGuestCheckout===true?'Enviar pedido de teste':'Enviar pedido à loja';");
  cart=once(cart,"orderStatus.textContent = 'Pré-pedido de teste registrado.';",
    "orderStatus.textContent = hmlGuestCheckout ? 'Pedido de teste #' + registration.id + ' registrado. Nada será enviado à loja.' : 'Pré-pedido de teste registrado.';");
  return {html,cart};
}
