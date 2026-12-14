'use strict';

const backoffice=require('../lib/backoffice-neon');
const digital=require('../lib/digital-orders');
const cpfComanda=require('../lib/cpf-comanda');
const {sendOrderImages}=require('../lib/order-image');
const { loadCatalog } = require('../lib/catalog-source');
const { loadStoreStatus } = require('../lib/store-hours-source');
const deliveryAreas = require('../delivery-areas.json');

const REQUEST_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const clean = (value, max = 160) => String(value ?? '')
    .replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim().slice(0, max);
const normalizePhone = value => {
    let phone = String(value ?? '').replace(/\D/g, '');
    if (phone.startsWith('55') && (phone.length === 12 || phone.length === 13)) phone = phone.slice(2);
    return /^(?:[1-9]\d)(?:9\d{8}|\d{8})$/.test(phone) ? phone : null;
};

module.exports = async function handler(req, res) {
    res.setHeader('Cache-Control', 'no-store');
    if (req.method !== 'POST') return res.status(405).json({ error: 'Método inválido.' });

    const config = {
        token: process.env.TELEGRAM_BOT_TOKEN,
        chat: process.env.TELEGRAM_CHAT_ID,
        secret: process.env.TURNSTILE_SECRET_KEY
    };
    if (!config.token || !config.chat || !config.secret) {
        return res.status(503).json({ error: 'Registro de pré-pedido indisponível. Continue pelo WhatsApp.' });
    }
    const raw = req.body || {};
    if (typeof raw !== 'object' || Array.isArray(raw) ||
        JSON.stringify(raw).length > 16000) {
        return res.status(400).json({ error: 'Pedido inválido ou muito grande.' });
    }
    const { requestId, name, phone, challenge, lines, note, fulfillment } = raw;
    const unified=cpfComanda.enabled()&&fulfillment?.type==='table';
    const guest=!unified&&digital.enabled()&&fulfillment?.type==='table'&&!phone;
    const normalizedPhone = guest?null:normalizePhone(phone);
    if (!REQUEST_ID.test(requestId) || typeof name !== 'string' || !clean(name, 80) ||
        name.length > 80 || /[\r\n]/.test(name) || (!guest&&!normalizedPhone) ||
        typeof note !== 'string' || note.length > 400 ||
        typeof challenge !== 'string' || challenge.length < 1 || challenge.length > 2048) {
        return res.status(400).json({ error: 'Confira nome, WhatsApp e dados do pré-pedido.' });
    }
    let deliveryDetails, deliveryFeeCents=null;
    try {
        const functions = await import('../fulfillment.mjs');
        deliveryDetails = functions.normalizeFulfillment(fulfillment, deliveryAreas,{cpfComanda:unified});
        if(deliveryDetails.type==='delivery')deliveryFeeCents=functions.standardDeliveryFee(deliveryDetails.city,fulfillment.neighborhood,deliveryAreas);
    } catch (error) {
        return res.status(400).json({ error: error?.message || 'Confira o endereço e a modalidade do pedido.' });
    }
    let accountSubject=null;
    const accountIdentity=require('../lib/customer-cpf');
    const requiresAccount=unified||(deliveryDetails.type==='delivery'&&(digital.enabled()||accountIdentity.enabled()));
    const requestedAccount=raw.linkAccount===true&&process.env.PANQUECOINS_CLUB_ENABLED==='true';
    try{accountSubject=await accountIdentity.orderAccount(req,deliveryDetails,clean(name,80),normalizedPhone,requiresAccount,requestedAccount);}
    catch(e){return res.status([401,403].includes(e.status)?e.status:503).json({error:[401,403].includes(e.status)?e.message:'Não foi possível validar sua conta.'});}
    // Fail closed: nunca informar a equipe de que um pedido é válido sem
    // conferir catálogo e horário no servidor.
    try {
        const status = await loadStoreStatus();
        if((digital.enabled()||unified)&&!status.enabled)return res.status(503).json({error:'Horário de atendimento não configurado.'});
        if (status.enabled && !status.open) {
            return res.status(423).json({ error: 'A loja está fechada para novos pedidos.' });
        }
    } catch {
        return res.status(503).json({ error: 'Não foi possível verificar o horário da loja.' });
    }
    let validated;
    try {
        const catalog = await loadCatalog();
        const { priceOrder } = await import('../order-catalog.mjs');
        validated = priceOrder(catalog, lines);
    } catch {
        return res.status(400).json({ error: 'Um produto ou preço mudou. Atualize o cardápio antes de continuar.' });
    }

    // Cloudflare Turnstile é obrigatório: impede que uma API pública
    // seja usada para bombardear o Telegram com alertas falsos.
    let checked;
    try {
        const response = await fetch('https://challenges.cloudflare.com/turnstile/v0/siteverify', {
            method: 'POST',
            body: new URLSearchParams({ secret: config.secret, response: challenge }),
            signal: AbortSignal.timeout(6500)
        });
        if (!response.ok) throw new Error('Verificação indisponível');
        checked = await response.json();
    } catch {
        return res.status(503).json({ error: 'Verificação indisponível. Tente novamente ou abra o WhatsApp diretamente.' });
    }
    const host = String(req.headers?.host || '').split(':')[0].toLowerCase();
    if (!checked.success || (checked.action && checked.action !== 'order_intent') ||
        (checked.hostname && (!host || checked.hostname.toLowerCase() !== host))) {
        return res.status(403).json({ error: 'Não foi possível verificar esta tentativa. Tente novamente.' });
    }

    const id = requestId.slice(0, 8).toUpperCase();
    const preview = process.env.VERCEL_ENV !== 'production';
    if(digital.enabled()||unified){
        // Preview never writes to the restaurant DB or sends actual Telegram messages.
        if(preview||!backoffice.configured()||process.env.CATALOG_SOURCE!=='neon')return res.status(503).json({error:'Pedidos digitais indisponíveis neste ambiente.'});
        if(deliveryDetails.type==='delivery'&&!accountSubject)return res.status(403).json({error:'Entre na sua conta.'});
        let claimed;
        try{
            if(!await digital.preflight())return res.status(423).json({error:'Loja fechada ou atendimento digital indisponível.'});
            const tab=unified?await cpfComanda.forOrder(accountSubject,requestId):null;
            if(tab)deliveryDetails=cpfComanda.fulfillment(tab);
            const customer=tab?{id:tab.customer_id,name:clean(name,80),phone:null}:accountSubject?await digital.customerForAccount(accountSubject,clean(name,80),normalizedPhone):guest?await digital.guestCustomer(requestId,clean(name,80)):await backoffice.upsertCustomer({name:clean(name,80),phone:normalizedPhone});
            claimed=await backoffice.createOrder({requestId,customer,items:validated,fulfillment:deliveryDetails,note:clean(note,400),origin:'site',status:'awaiting_acceptance',telegramState:'pending',deliveryFeeCents,accountSubject,comandaId:tab?.tab_id,contact:{name:clean(name,80),phone:normalizedPhone}});
        }catch(e){return res.status(e.status===409?409:503).json({error:'Não foi possível confirmar o registro. Confira antes de reenviar.'});}
        const reply={id,status:'registered',digital:true,test:false,tracking:true,prepaidPix:digital.prepaid(deliveryDetails),deliveryFeeCents:claimed.record.delivery_fee_cents??null};
        if(!claimed.created)return res.status(200).json({...reply,replayed:true,telegramConfirmed:claimed.record.telegram_state==='sent'});
        try{
            const keyboard=[];
            const canDecide=await require('../lib/telegram-approval').approvalAvailable();
            if(canDecide)keyboard.push([{text:'✅ Aceitar pedido',callback_data:'accept:'+requestId},{text:'❌ Negar pedido',callback_data:'reject:'+requestId}]);
            if(normalizedPhone)keyboard.push([{text:'💬 Contato WhatsApp',url:'https://wa.me/55'+normalizedPhone}]);
            const loc=deliveryDetails.location;
            if(loc)keyboard.push([{text:'📍 Ver rota de entrega',url:'https://www.google.com/maps?q='+loc.latitude+','+loc.longitude}]);
            const text=digital.orderText({id,name,phone:normalizedPhone,items:validated,fulfillment:unified?{type:'table'}:deliveryDetails,note,deliveryFeeCents,canDecide});
            if(!text)throw Error('Pedido extenso');
            if(text.includes('Pedido extenso. Consulte'))keyboard.splice(0,keyboard.length,...keyboard.filter(row=>!row.some(b=>b.callback_data)));
            const response=await fetch('https://api.telegram.org/bot'+config.token+'/sendMessage',{method:'POST',headers:{'Content-Type':'application/json'},body:JSON.stringify({chat_id:config.chat,text,reply_markup:{inline_keyboard:keyboard},link_preview_options:{is_disabled:true}}),signal:AbortSignal.timeout(12000)});
            const sent=await response.json();
            if(!response.ok||sent.ok!==true)throw Error('telegram');
            await backoffice.patchOrder(requestId,{telegram_state:'eq.pending'},{telegram_state:'sent'});
            const imageConfirmed=await sendOrderImages(config,{id,name,phone:normalizedPhone,items:validated,fulfillment:unified?{type:'table'}:deliveryDetails,note,deliveryFeeCents},sent.result?.message_id);
            return res.status(201).json({...reply,telegramConfirmed:true,imageConfirmed});
        }catch{
            try{await backoffice.patchOrder(requestId,{telegram_state:'eq.pending'},{telegram_state:'uncertain'});}catch{}
            // The database has already committed. Do not ask the customer to reorder.
            return res.status(201).json({...reply,telegramConfirmed:false});
        }
    }
    const whatsAppLink = 'https://wa.me/55' + normalizedPhone +
        '?text=' + encodeURIComponent('Olá, ' + clean(name, 60) + '! Aqui é o Disk Panquecão. ' +
            'Vimos seu pré-pedido #' + id + ' no nosso cardápio. ' +
            'Você chegou a enviar a mensagem com o pedido no WhatsApp? Podemos confirmar os detalhes por aqui?');
    // Backoffice: persistir e reivindicar referência ANTES de emitir o alerta.
    // Em produção, se habilitado, banco indisponível => fail-closed, sem
    // notificações soltas e sem dois pedidos com o mesmo requestId.
    // Preview NÃO cria cliente/pedido real, mesmo com variáveis configuradas.
    let persisted = false;
    if (backoffice.configured() && !preview) {
        try {
            const customer=await backoffice.upsertCustomer({name:clean(name,80),phone:normalizedPhone});
            const claimed=await backoffice.createOrder({
                requestId,customer,items:validated,fulfillment:deliveryDetails,
                note:clean(note,400),origin:'site',status:'pending_customer',telegramState:'pending',deliveryFeeCents,accountSubject
            });
            if (!claimed.created) {
                return claimed.record.telegram_state==='sent'
                    ? res.status(201).json({id,status:'registered',test:false,replayed:true,tracking:true,deliveryFeeCents:claimed.record.delivery_fee_cents??null})
                    : res.status(202).json({id,pending:true,
                        error:'Este pré-pedido já existe, mas o envio ao Telegram requer conferência. Não reenvie automaticamente.'});
            }
            persisted=true;
        } catch {
            console.warn(JSON.stringify({event:'whatsapp_intent',id,status:'database_unavailable'}));
            return res.status(503).json({
                error:'Não foi possível registrar o pedido com segurança. Fale com a loja no WhatsApp.'
            });
        }
    }
    let started = false;
    try {
        const canDecide = persisted && await require('../lib/telegram-approval').approvalAvailable();
        const keyboard = [[{ text: '💬 Confirmar pedido com cliente', url: whatsAppLink }]];
        const text = digital.orderText({id,name,phone:normalizedPhone,items:validated,fulfillment:deliveryDetails,note,deliveryFeeCents,preview,legacy:true,canDecide});
        if (!text) return res.status(400).json({error:'Pedido extenso demais para envio digital. Divida o pedido ou fale com a loja.'});
        if (canDecide && !text.includes('Pedido extenso. Consulte')) {
            keyboard.unshift([{text:'✅ Aceitar pedido',callback_data:'accept:'+requestId},{text:'❌ Negar pedido',callback_data:'reject:'+requestId}]);
        }
        const loc=deliveryDetails.location;
        if(loc)keyboard.push([{text:'📍 Ver rota de entrega',url:'https://www.google.com/maps?q='+loc.latitude+','+loc.longitude}]);
        started = true;
        const sentReceipt = await fetch('https://api.telegram.org/bot' + config.token + '/sendMessage', {
            method: 'POST',headers:{'Content-Type':'application/json'},
            body:JSON.stringify({chat_id:config.chat,text,reply_markup:{inline_keyboard:keyboard},link_preview_options:{is_disabled:true}}),
            signal: AbortSignal.timeout(12000)
        });
        const receiptResult = await sentReceipt.json();
        if (!sentReceipt.ok || receiptResult.ok !== true) throw new Error('Falha no Telegram');
        if(persisted){
            try {
                await backoffice.patchOrder(requestId,{telegram_state:'eq.pending'},{telegram_state:'sent'});
            }catch{
                return res.status(202).json({id,pending:true,
                    error:'A loja pode ter recebido o pré-pedido, mas o registro no painel requer conferência. Não reenvie.'});
            }
        }
        const imageConfirmed=await sendOrderImages(config,{id,name,phone:normalizedPhone,items:validated,fulfillment:deliveryDetails,note,deliveryFeeCents,preview,legacy:true},receiptResult.result?.message_id);
        console.info(JSON.stringify({ event: 'whatsapp_intent', id, status: 'registered', notification: 'text', preview }));
        return res.status(201).json({ id, status: 'registered', test: preview, tracking: persisted,deliveryFeeCents,imageConfirmed });
    } catch {
        if(persisted){
            try { await backoffice.patchOrder(requestId,{telegram_state:'eq.pending'},{telegram_state:'uncertain'}); }
            catch { /* Status incerto deve ser conferido manualmente. */ }
        }
        console.warn(JSON.stringify({ event: 'whatsapp_intent', id, status: 'uncertain', preview }));
        // Pode ter chegado ao Telegram mesmo se a resposta falhar. Não reenviar automaticamente.
        return res.status(202).json({
            id, pending: true,
            error: started
                ? 'Seu pré-pedido pode ter chegado à loja. Confirme pelo WhatsApp antes de tentar novamente.'
                : 'Não foi possível registrar seu pré-pedido. Fale com a loja pelo WhatsApp.'
        });
    }
};
