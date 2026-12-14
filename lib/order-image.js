'use strict';
// Monochrome receipt PNG: local rasterizer, no native packages, external APIs or PDF conversion.
const {deflateSync}=require('node:zlib');
const {code128b}=require('./order-barcode');
const {createDirectionsQr}=require('./location-qr');
const FONT={
 A:'01110 10001 10001 11111 10001 10001 10001',B:'11110 10001 10001 11110 10001 10001 11110',C:'01111 10000 10000 10000 10000 10000 01111',D:'11110 10001 10001 10001 10001 10001 11110',E:'11111 10000 10000 11110 10000 10000 11111',F:'11111 10000 10000 11110 10000 10000 10000',G:'01111 10000 10000 10111 10001 10001 01111',H:'10001 10001 10001 11111 10001 10001 10001',I:'11111 00100 00100 00100 00100 00100 11111',J:'00111 00010 00010 00010 10010 10010 01100',K:'10001 10010 10100 11000 10100 10010 10001',L:'10000 10000 10000 10000 10000 10000 11111',M:'10001 11011 10101 10101 10001 10001 10001',N:'10001 11001 10101 10011 10001 10001 10001',O:'01110 10001 10001 10001 10001 10001 01110',P:'11110 10001 10001 11110 10000 10000 10000',Q:'01110 10001 10001 10001 10101 10010 01101',R:'11110 10001 10001 11110 10100 10010 10001',S:'01111 10000 10000 01110 00001 00001 11110',T:'11111 00100 00100 00100 00100 00100 00100',U:'10001 10001 10001 10001 10001 10001 01110',V:'10001 10001 10001 10001 10001 01010 00100',W:'10001 10001 10001 10101 10101 10101 01010',X:'10001 10001 01010 00100 01010 10001 10001',Y:'10001 10001 01010 00100 00100 00100 00100',Z:'11111 00001 00010 00100 01000 10000 11111',
 '0':'01110 10001 10011 10101 11001 10001 01110','1':'00100 01100 00100 00100 00100 00100 01110','2':'01110 10001 00001 00010 00100 01000 11111','3':'11110 00001 00001 01110 00001 00001 11110','4':'00010 00110 01010 10010 11111 00010 00010','5':'11111 10000 10000 11110 00001 00001 11110','6':'01110 10000 10000 11110 10001 10001 01110','7':'11111 00001 00010 00100 01000 01000 01000','8':'01110 10001 10001 01110 10001 10001 01110','9':'01110 10001 10001 01111 00001 00001 01110',
 ' ':'00000 00000 00000 00000 00000 00000 00000','-':'00000 00000 00000 11111 00000 00000 00000','.':'00000 00000 00000 00000 00000 00110 00110',',':'00000 00000 00000 00000 00110 00110 00100',':':'00000 00110 00110 00000 00110 00110 00000','/':'00001 00010 00010 00100 01000 01000 10000','(':'00010 00100 01000 01000 01000 00100 00010',')':'01000 00100 00010 00010 00010 00100 01000','#':'01010 01010 11111 01010 11111 01010 01010','$':'00100 01111 10100 01110 00101 11110 00100','+':'00000 00100 00100 11111 00100 00100 00000','?':'01110 10001 00001 00010 00100 00000 00100','!':'00100 00100 00100 00100 00100 00000 00100','%':'11001 11010 00010 00100 01000 01011 10011','&':'01100 10010 10100 01000 10101 10010 01101','@':'01110 10001 10111 10101 10111 10000 01110','=':'00000 00000 11111 00000 11111 00000 00000','_':'00000 00000 00000 00000 00000 00000 11111'
};
const W=576,M=24,S=2,COLS=Math.floor((W-2*M)/(6*S)),ROW=22,MAX_ROWS=170;
const clean=v=>String(v??'').normalize('NFD').replace(/\p{M}/gu,'').toUpperCase().replace(/[\u0000-\u001f\u007f]/g,' ').replace(/[–—]/g,'-').replace(/×/g,'X').replace(/\s+/g,' ').trim();
const money=c=>'R$ '+(c/100).toFixed(2).replace('.',',');
function wrap(text){let result=[],line='';for(let word of clean(text).split(' ')){while(word.length>COLS){if(line){result.push(line);line='';}result.push(word.slice(0,COLS));word=word.slice(COLS);}if(!word)continue;if(line&&line.length+1+word.length>COLS){result.push(line);line='';}line+=(line?' ':'')+word;}if(line)result.push(line);return result;}
const crcTable=Array.from({length:256},(_,n)=>{for(let k=0;k<8;k++)n=n&1?0xedb88320^(n>>>1):n>>>1;return n>>>0;});
function chunk(type,data){const name=Buffer.from(type);let crc=0xffffffff;for(const b of Buffer.concat([name,data]))crc=crcTable[(crc^b)&255]^(crc>>>8);const header=Buffer.alloc(8),tail=Buffer.alloc(4);header.writeUInt32BE(data.length);name.copy(header,4);tail.writeUInt32BE((crc^0xffffffff)>>>0);return Buffer.concat([header,data,tail]);}
function raster(rows){
 const height=M*2+rows.reduce((n,r)=>n+(typeof r==='string'?ROW:r.height),0),stride=W+1,raw=Buffer.alloc(stride*height,255);
 for(let y=0;y<height;y++)raw[y*stride]=0;
 const rect=(x,y,w,h)=>{for(let j=Math.max(0,y);j<Math.min(height,y+h);j++)raw.fill(0,j*stride+1+Math.max(0,x),j*stride+1+Math.min(W,x+w));};
 let y=M;
 for(const r of rows){if(typeof r==='string'){for(let i=0;i<r.length;i++){const glyph=(FONT[r[i]]||FONT['?']).split(' ');for(let j=0;j<7;j++)for(let k=0;k<5;k++)if(glyph[j][k]==='1')rect(M+i*6*S+k*S,y+j*S,S,S);}y+=ROW;}
 else{if(r.barcode){const bits=r.barcode.modules,scale=Math.max(1,Math.floor((W-2*M)/(bits.length+20))),x=Math.floor((W-bits.length*scale)/2);for(let i=0;i<bits.length;i++)if(bits[i]==='1')rect(x+i*scale,y+8,scale,r.height-16);}
 if(r.qr){const scale=Math.min(7,Math.floor((W-2*M)/(r.qr.size+8))),x=Math.floor((W-r.qr.size*scale)/2);for(let j=0;j<r.qr.size;j++)for(let k=0;k<r.qr.size;k++)if(r.qr.isDark(j,k))rect(x+k*scale,y+4*scale+j*scale,scale,scale);}
 y+=r.height;}}
 const ihdr=Buffer.alloc(13);ihdr.writeUInt32BE(W);ihdr.writeUInt32BE(height,4);ihdr[8]=8;ihdr[9]=0;
 return Buffer.concat([Buffer.from([137,80,78,71,13,10,26,10]),chunk('IHDR',ihdr),chunk('IDAT',deflateSync(raw)),chunk('IEND',Buffer.alloc(0))]);
}
function orderImages({id,name,phone,items,fulfillment,note,deliveryFeeCents,payment,preview=false,legacy=false}){
 const rows=[],add=v=>rows.push(...wrap(v)),rule=()=>rows.push('-'.repeat(COLS));
 if(preview)add('TESTE - NAO PREPARAR');
 add('O PANQUECAO');add('PEDIDO #'+id);const barcode=code128b(id);if(barcode)rows.push({barcode,height:76});
 add('AGUARDANDO DECISAO DA LOJA');if(legacy)add('CONFIRMAR COM CLIENTE ANTES DO PREPARO');rule();
 for(const i of items){add(i.quantity+'X '+i.product+(i.option&&i.option!=='Único'?' - '+i.option:''));if(i.flavors?.length)add('Sabores: '+i.flavors.join(' / '));if(i.freeExtras?.length)add('Complementos: '+i.freeExtras.join(', '));if(i.paidExtras?.length)add('Adicionais: '+i.paidExtras.join(', '));if(i.note)add('Obs: '+i.note);add(money(i.quantity*i.cents));rule();}
 if(note){add('Obs geral: '+note);rule();}
 add('CLIENTE: '+name);if(phone)add('FONE: '+phone);
 const f=fulfillment;add(f.type==='table'?(f.table?'MESA: '+f.table:'COMER NO LOCAL - COMANDA VINCULADA'):f.type==='pickup'?'RETIRADA':'ENTREGA');
 if(f.type==='delivery'){for(const [label,key] of [['Cidade','city'],['Bairro','neighborhood'],['Rua','street'],['Numero','number'],['Complemento','complement'],['Referencia','reference'],['CEP','postalCode']])if(f[key])add(label+': '+f[key]);const qr=createDirectionsQr(f.location);if(qr){add('ESCANEIE PARA ABRIR A ROTA');rows.push({qr,height:(qr.size+8)*7+10});}}
 rule();const subtotal=items.reduce((n,i)=>n+i.quantity*i.cents,0);add('SUBTOTAL: '+money(subtotal));if(f.type==='delivery')add('ENTREGA: '+(deliveryFeeCents==null?'A CONFIRMAR':money(deliveryFeeCents)));
 add('TOTAL: '+(f.type==='delivery'&&deliveryFeeCents==null?'A CONFIRMAR':money(subtotal+(deliveryFeeCents||0))));add('PAGAMENTO: '+(payment?.label||'A CONFIRMAR'));if(payment?.changeForCents!=null)add('TROCO PARA: '+money(payment.changeForCents));add('PAGAMENTO NAO CONFIRMADO');
 const pages=[];let page=[],height=0;for(const r of rows){const h=typeof r==='string'?ROW:r.height;if(height+h>MAX_ROWS*ROW&&page.length){pages.push(page);page=wrap('CONTINUACAO PEDIDO #'+id);height=page.length*ROW;}page.push(r);height+=h;}if(page.length)pages.push(page);
 return pages.map(raster);
}
async function sendOrderImages(config,order,messageId){
 // Image is supplemental. A failure must never resend or invalidate the operational order.
 try{const pages=orderImages(order);for(let i=0;i<pages.length;i++){
 const form=new FormData();form.set('chat_id',config.chat);form.set('caption',(order.preview?'TESTE - NAO PREPARAR | ':'')+'Cupom #'+order.id+(pages.length>1?' ('+(i+1)+'/'+pages.length+')':'')+' - conferência');
 if(Number.isSafeInteger(messageId))form.set('reply_parameters',JSON.stringify({message_id:messageId,allow_sending_without_reply:true}));
 form.set('photo',new Blob([pages[i]],{type:'image/png'}),'cupom-'+order.id+'-'+(i+1)+'.png');
 const r=await fetch('https://api.telegram.org/bot'+config.token+'/sendPhoto',{method:'POST',body:form,signal:AbortSignal.timeout(6000)});const data=await r.json();if(!r.ok||data.ok!==true)throw Error('telegram photo');}
 return true;}catch{console.warn(JSON.stringify({event:'order_image',id:order.id,status:'unconfirmed'}));return false;}
}
module.exports={orderImages,sendOrderImages};
