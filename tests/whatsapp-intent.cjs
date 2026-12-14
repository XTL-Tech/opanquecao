'use strict';
const assert=require('node:assert/strict');
const fs=require('node:fs');
const catalog=JSON.parse(fs.readFileSync('cardapio.json','utf8'));
const handler=require('../api/whatsapp-intent');
const {randomUUID}=require('node:crypto');
const response=()=>({code:0,setHeader(k,v){if(k==='Cache-Control')assert.equal(v,'no-store')},
    status(code){this.code=code;return this},json(data){this.data=data;return this}});
const base={
    requestId:randomUUID(),name:'Cliente de teste',phone:'(51) 99999-9999',
    lines:[{category:'bebidas',product:'Coca-Cola Lata',option:'Único',quantity:2,note:'',
        flavors:[],freeExtras:[],paidExtras:[],cents:1}],
    note:'Separar para retirada',challenge:'token-ficticio',fulfillment:{type:'pickup'}
};
Object.assign(process.env,{
    VERCEL_ENV:'preview',TELEGRAM_BOT_TOKEN:'fake-token',
    TELEGRAM_CHAT_ID:'fake-chat',TURNSTILE_SECRET_KEY:'fake-secret'
});
delete process.env.STORE_HOURS_MODE;
let checks=0,alerts=0,documents=0,valid=true,action='order_intent',hostname='opanquecao.vercel.app';
let sent,photos=0,photoOk=true,documentAvailable=true;
global.fetch=async(url,init)=>{
    if(url.endsWith('/siteverify')){
        checks++;
        assert.equal(init.method,'POST');
        assert.equal(init.body.get('secret'),'fake-secret');
        return {ok:true,json:async()=>({success:valid,action,hostname})};
    }
    if(url.endsWith('/sendMessage')){
        alerts++;
        assert.equal(init.method,'POST');
        const body=JSON.parse(init.body);
        assert.equal(body.chat_id,'fake-chat');
        assert.match(body.text,/🧪 TESTE — NÃO PREPARAR!/);
        assert.match(body.text,/Cliente de teste/);
        assert.match(body.text,/2x Coca-Cola Lata/);
        assert.match(body.text,/R\$/);
        assert.match(body.reply_markup.inline_keyboard[0][0].url,/^https:\/\/wa\.me\/5551999999999\?text=/);
        assert.ok(!body.reply_markup.inline_keyboard.flat().some(b=>b.callback_data),'Preview não pode aceitar pedidos reais');
        sent=body;
        return {ok:documentAvailable,json:async()=>({ok:documentAvailable,result:{message_id:101}})};
    }
    if(url.endsWith('/sendPhoto')){
        photos++;
        assert.equal(init.body.get('chat_id'),'fake-chat');
        assert.equal(JSON.parse(init.body.get('reply_parameters')).message_id,101);
        const photo=init.body.get('photo');assert.equal(photo.type,'image/png');
        const png=Buffer.from(await photo.arrayBuffer());assert.equal(png.subarray(0,8).toString('hex'),'89504e470d0a1a0a');
        assert.equal(png.readUInt32BE(16),576);assert.ok(png.readUInt32BE(20)>100);
        return {ok:photoOk,json:async()=>({ok:photoOk})};
    }
    if(url.endsWith('/sendDocument')){documents++;throw new Error('Cupom proibido neste fluxo');}
    throw new Error('Unexpected URL '+url);
};
const run=async(payload=base,method='POST',host='opanquecao.vercel.app')=>{
    const out=response();
    await handler({method,headers:{host},body:payload},out);
    return out;
};
(async()=>{
    let result=await run({},'GET');
    assert.equal(result.code,405); assert.equal(alerts,0);assert.equal(documents,0);
    result=await run({...base,name:'',requestId:randomUUID()});
    assert.equal(result.code,400);assert.equal(checks,0);
    result=await run({...base,phone:'123',requestId:randomUUID()});
    assert.equal(result.code,400);assert.equal(checks,0);
    result=await run({...base,lines:[{...base.lines[0],quantity:999}],requestId:randomUUID()});
    assert.equal(result.code,400);assert.equal(checks,0);
    valid=false;
    result=await run({...base,requestId:randomUUID()});
    assert.equal(result.code,403);assert.equal(alerts,0);
    valid=true;action='login';
    result=await run({...base,requestId:randomUUID()});
    assert.equal(result.code,403);assert.equal(alerts,0);
    action='order_intent';hostname='evil.example';
    result=await run({...base,requestId:randomUUID()});
    assert.equal(result.code,403);assert.equal(alerts,0);
    hostname='opanquecao.vercel.app';
    result=await run({...base,requestId:randomUUID()});
    assert.equal(result.code,201);assert.equal(result.data.status,'registered');
    assert.equal(result.data.test,true);assert.equal(alerts,1);assert.equal(documents,0);
    assert.match(sent.text,/Separar para retirada/);assert.equal(photos,1);assert.equal(result.data.imageConfirmed,true);
    const delivery = {type:'delivery',city:'Nova Hartz',neighborhood:'Centro',
        street:'Rua das Flores',number:'123',complement:'Casa 2',reference:'Portão azul',
        latitude:-29.585,longitude:-50.938};
    result=await run({...base,fulfillment:delivery,requestId:randomUUID()});
    assert.equal(result.code,201);
    assert.match(sent.text,/Rua das Flores, 123, Centro/);assert.match(sent.text,/Portão azul/);assert.match(sent.text,/R\$/);
    const beforeInvalid=alerts;
    result=await run({...base,fulfillment:{...delivery,number:''},requestId:randomUUID()});
    assert.equal(result.code,400);assert.equal(alerts,beforeInvalid);
    result=await run({...base,fulfillment:{...delivery,neighborhood:'Bairro inexistente'},requestId:randomUUID()});
    assert.equal(result.code,400);assert.equal(alerts,beforeInvalid);
    result=await run({...base,fulfillment:{...delivery,latitude:999},requestId:randomUUID()});
    assert.equal(result.code,400);assert.equal(alerts,beforeInvalid);
    result=await run({...base,fulfillment:{type:'table',table:'Mesa 03'},requestId:randomUUID()});
    assert.equal(result.code,201);
    assert.match(sent.text,/Mesa 03/);assert.doesNotMatch(sent.text,/CPF|Localização GPS/);
    result=await run({...base,fulfillment:{type:'table',table:''},requestId:randomUUID()});
    assert.equal(result.code,400);
    // Se o envio da mensagem falhar, não marcar como registrado
    // nem tentar reenviar automaticamente (evita mensagens duplicadas).
    documentAvailable=false;
    const beforePdfFailure=alerts,docsBeforePdfFailure=documents;
    result=await run({...base,requestId:randomUUID()});
    assert.equal(result.code,202);assert.equal(result.data.pending,true);
    assert.match(result.data.error,/confirme pelo WhatsApp antes de tentar novamente/i);
    assert.equal(alerts,beforePdfFailure+1);
    assert.equal(documents,docsBeforePdfFailure);
    documentAvailable=true;
    photoOk=false;const prevPhotos=photos,prevAlerts=alerts;
    result=await run({...base,requestId:randomUUID()});assert.equal(result.code,201);assert.equal(result.data.imageConfirmed,false);assert.equal(photos,prevPhotos+1);assert.equal(alerts,prevAlerts+1);
    delete process.env.TURNSTILE_SECRET_KEY;
    result=await run({...base,requestId:randomUUID()});
    assert.equal(result.code,503);
    console.log('PASS: mensagem única formatada com botão WhatsApp, sem PDF, proteção Turnstile e falha incerta.');
})().catch(e=>{console.error(e);process.exitCode=1});
