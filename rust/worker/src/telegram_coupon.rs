fn glyph(c:char)->&'static [u8]{match c{
    'A'=>b"01110100011000111111100011000110001",
    'B'=>b"11110100011000111110100011000111110",
    'C'=>b"01111100001000010000100001000001111",
    'D'=>b"11110100011000110001100011000111110",
    'E'=>b"11111100001000011110100001000011111",
    'F'=>b"11111100001000011110100001000010000",
    'G'=>b"01111100001000010111100011000101111",
    'H'=>b"10001100011000111111100011000110001",
    'I'=>b"11111001000010000100001000010011111",
    'J'=>b"00111000100001000010100101001001100",
    'K'=>b"10001100101010011000101001001010001",
    'L'=>b"10000100001000010000100001000011111",
    'M'=>b"10001110111010110101100011000110001",
    'N'=>b"10001110011010110011100011000110001",
    'O'=>b"01110100011000110001100011000101110",
    'P'=>b"11110100011000111110100001000010000",
    'Q'=>b"01110100011000110001101011001001101",
    'R'=>b"11110100011000111110101001001010001",
    'S'=>b"01111100001000001110000010000111110",
    'T'=>b"11111001000010000100001000010000100",
    'U'=>b"10001100011000110001100011000101110",
    'V'=>b"10001100011000110001100010101000100",
    'W'=>b"10001100011000110101101011010101010",
    'X'=>b"10001100010101000100010101000110001",
    'Y'=>b"10001100010101000100001000010000100",
    'Z'=>b"11111000010001000100010001000011111",
    '0'=>b"01110100011001110101110011000101110",
    '1'=>b"00100011000010000100001000010001110",
    '2'=>b"01110100010000100010001000100011111",
    '3'=>b"11110000010000101110000010000111110",
    '4'=>b"00010001100101010010111110001000010",
    '5'=>b"11111100001000011110000010000111110",
    '6'=>b"01110100001000011110100011000101110",
    '7'=>b"11111000010001000100010000100001000",
    '8'=>b"01110100011000101110100011000101110",
    '9'=>b"01110100011000101111000010000101110",
    ' '=>b"00000000000000000000000000000000000",
    '-'=>b"00000000000000011111000000000000000",
    '.'=>b"00000000000000000000000000011000110",
    ','=>b"00000000000000000000001100011000100",
    ':'=>b"00000001100011000000001100011000000",
    '/'=>b"00001000100001000100010000100010000",
    '('=>b"00010001000100001000010000010000010",
    ')'=>b"01000001000001000010000100010001000",
    '#'=>b"01010010101111101010111110101001010",
    '$'=>b"00100011111010001110001011111000100",
    '+'=>b"00000001000010011111001000010000000",
    '?'=>b"01110100010000100010001000000000100",
    '!'=>b"00100001000010000100001000000000100",
    '%'=>b"11001110100001000100010000101110011",
    '&'=>b"01100100101010001000101011001001101",
    '@'=>b"01110100011011110101101111000001110",
    '='=>b"00000000001111100000111110000000000",
    '_'=>b"00000000000000000000000000000011111",
    _=>b"01110000010000100010001000000000100"
}}
// Code 128-B patterns from lib/order-barcode.js (JsBarcode MIT; lib/barcode-code128.LICENSE).
const PATTERNS:[&str;107]=[
"11011001100",
"11001101100",
"11001100110",
"10010011000",
"10010001100",
"10001001100",
"10011001000",
"10011000100",
"10001100100",
"11001001000",
"11001000100",
"11000100100",
"10110011100",
"10011011100",
"10011001110",
"10111001100",
"10011101100",
"10011100110",
"11001110010",
"11001011100",
"11001001110",
"11011100100",
"11001110100",
"11101101110",
"11101001100",
"11100101100",
"11100100110",
"11101100100",
"11100110100",
"11100110010",
"11011011000",
"11011000110",
"11000110110",
"10100011000",
"10001011000",
"10001000110",
"10110001000",
"10001101000",
"10001100010",
"11010001000",
"11000101000",
"11000100010",
"10110111000",
"10110001110",
"10001101110",
"10111011000",
"10111000110",
"10001110110",
"11101110110",
"11010001110",
"11000101110",
"11011101000",
"11011100010",
"11011101110",
"11101011000",
"11101000110",
"11100010110",
"11101101000",
"11101100010",
"11100011010",
"11101111010",
"11001000010",
"11110001010",
"10100110000",
"10100001100",
"10010110000",
"10010000110",
"10000101100",
"10000100110",
"10110010000",
"10110000100",
"10011010000",
"10011000010",
"10000110100",
"10000110010",
"11000010010",
"11001010000",
"11110111010",
"11000010100",
"10001111010",
"10100111100",
"10010111100",
"10010011110",
"10111100100",
"10011110100",
"10011110010",
"11110100100",
"11110010100",
"11110010010",
"11011011110",
"11011110110",
"11110110110",
"10101111000",
"10100011110",
"10001011110",
"10111101000",
"10111100010",
"11110101000",
"11110100010",
"10111011110",
"10111101110",
"11101011110",
"11110101110",
"11010000100",
"11010010000",
"11010011100",
"1100011101011"
];
const W:usize=576;
const STRIDE:usize=W/8+1;
const MAX_HEIGHT:usize=760;
fn crc32(bytes:&[u8])->u32{
    let mut crc=0xffff_ffffu32;
    for &b in bytes{crc^=u32::from(b);for _ in 0..8{crc=(crc>>1)^if crc&1!=0{0xedb88320}else{0};}}
    !crc
}
fn chunk(out:&mut Vec<u8>,name:&[u8;4],data:&[u8]){
    out.extend_from_slice(&(data.len() as u32).to_be_bytes());
    let at=out.len();out.extend_from_slice(name);out.extend_from_slice(data);
    let crc=crc32(&out[at..]);out.extend_from_slice(&crc.to_be_bytes());
}
fn zlib_stored(data:&[u8])->Vec<u8>{
    let mut out=vec![0x78,0x01];
    let count=data.len().div_ceil(65535);
    for (index,b) in data.chunks(65535).enumerate(){
        out.push(u8::from(index+1==count));
        let n=b.len() as u16;
        out.extend_from_slice(&n.to_le_bytes());out.extend_from_slice(&(!n).to_le_bytes());out.extend_from_slice(b);
    }
    let (mut a,mut b)=(1u32,0u32);
    for &x in data{a=(a+u32::from(x))%65521;b=(b+a)%65521;}
    out.extend_from_slice(&((b<<16)|a).to_be_bytes());
    out
}
fn barcode(value:&str)->Option<Vec<u8>>{
    if !(1..=20).contains(&value.len())||!value.bytes().all(|b|(32..=126).contains(&b)){return None;}
    let mut checksum=104usize;let mut result=PATTERNS[104].as_bytes().to_vec();
    for (i,b) in value.bytes().enumerate(){
        let x=usize::from(b-32);checksum+=(i+1)*x;result.extend_from_slice(PATTERNS[x].as_bytes());
    }
    result.extend_from_slice(PATTERNS[checksum%103].as_bytes());result.extend_from_slice(PATTERNS[106].as_bytes());
    Some(result)
}
struct Paper{raw:Vec<u8>,height:usize}
impl Paper{
    fn new(height:usize)->Option<Self>{
        if height==0||height>MAX_HEIGHT{return None;}
        let mut raw=vec![255u8;STRIDE*height];
        for y in 0..height{raw[y*STRIDE]=0;}
        Some(Self{raw,height})
    }
    fn black(&mut self,x:usize,y:usize,w:usize,h:usize){
        for y in y..(y+h).min(self.height){for x in x..(x+w).min(W){
            self.raw[y*STRIDE+1+x/8]&=!(1<<(7-x%8));
        }}
    }
    fn text(&mut self,text:&str,y:usize,scale:usize){
        for (i,c) in text.chars().take((W-48)/(6*scale)).enumerate(){
            for (j,&pixel) in glyph(c).iter().enumerate(){
                if pixel==b'1'{self.black(24+i*6*scale+(j%5)*scale,y+(j/5)*scale,scale,scale);}
            }
        }
    }
    fn png(self)->Vec<u8>{
        let mut out=b"\x89PNG\r\n\x1a\n".to_vec();let mut hdr=Vec::with_capacity(13);
        hdr.extend_from_slice(&(W as u32).to_be_bytes());hdr.extend_from_slice(&(self.height as u32).to_be_bytes());
        hdr.extend_from_slice(&[1,0,0,0,0]);chunk(&mut out,b"IHDR",&hdr);
        chunk(&mut out,b"IDAT",&zlib_stored(&self.raw));chunk(&mut out,b"IEND",&[]);out
    }
}
pub(super) fn qa_png(id:&str)->Option<Vec<u8>>{
    if !opanquecao_core::commerce::request_id(id){return None;}
    let reference=format!("QA-{}",id[..8].to_ascii_uppercase());
    let mut p=Paper::new(576)?;
    p.text("TESTE - NAO PREPARAR",20,3);
    p.text("NAO COBRAR - NAO ENTREGAR",52,3);
    p.black(24,83,W-48,2);
    p.text("O PANQUECAO",99,3);
    p.text(&format!("PEDIDO #{}",reference),132,3);
    let bits=barcode(&reference)?;let scale=((W-48)/(bits.len()+20)).max(1);
    let x=(W-bits.len()*scale)/2;
    for (i,b) in bits.iter().enumerate(){if *b==b'1'{p.black(x+i*scale,170,scale,70);}}
    p.black(24,254,W-48,2);
    for (i,line) in ["1X PANQUECA DE DEMONSTRACAO - M","COMPLEMENTO DE TESTE","CLIENTE FICTICIO","ENTREGA FICTICIA - NOVA HARTZ","ENDERECO DE TESTE - S/N",
        "VALOR SIMULADO: R$ 30,00","PAGAMENTO NAO CONFIRMADO","SEM COBRANCA REAL"].iter().enumerate(){
        p.text(line,270+i*28,2);
    }
    p.black(24,506,W-48,2);
    p.text("SIMULACAO SEM VALOR FISCAL",525,3);
    Some(p.png())
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn test_coupon_png_is_bounded_and_valid_header(){
        let png=qa_png("a1234567-1111-4111-8111-111111111111").unwrap();
        assert_eq!(&png[..8],b"\x89PNG\r\n\x1a\n");
        assert_eq!(&png[12..16],b"IHDR");
        assert_eq!(u32::from_be_bytes(png[16..20].try_into().unwrap()),576);
        assert_eq!(png[24],1);
        assert!(png.len()<65536);
        assert!(qa_png("wrong").is_none());
        assert_ne!(png,qa_png("b1234567-1111-4111-8111-111111111111").unwrap());
    }
    #[test]
    fn multipart_keeps_photo_and_reply_bound(){
        let id="a1234567-1111-4111-8111-111111111111";
        let png=qa_png(id).unwrap();
        let body=multipart("aabbccddeeff1234",-1001234567890,92,id,&png).unwrap();
        assert!(body.windows(png.len()).any(|b|b==png));
        assert!(body.windows(b"image/png".len()).any(|b|b==b"image/png"));
        assert!(multipart("bad\nheader",-1001234567890,92,id,&png).is_none());
        assert!(multipart("aabbccddeeff1234",123,92,id,&png).is_none());
    }
    #[test]
    fn reference_only_barcode_and_crc(){
        assert_eq!(crc32(b"123456789"),0xcbf43926);
        assert!(barcode("QA-A1234567").is_some());
        assert!(barcode("a\n").is_none());
    }
}

fn multipart(boundary:&str,chat:i64,mid:i64,id:&str,png:&[u8])->Option<Vec<u8>>{
    if !(16..=64).contains(&boundary.len())||!boundary.bytes().all(|b|b.is_ascii_alphanumeric())||
        !(-9_007_199_254_740_991..=-1).contains(&chat)||!(1..=9_007_199_254_740_991).contains(&mid)||
        !opanquecao_core::commerce::request_id(id)||png.len()>65536||!png.starts_with(b"\x89PNG\r\n\x1a\n"){return None;}
    if png.windows(boundary.len()).any(|b|b==boundary.as_bytes()){return None;}
    let reply=serde_json::json!({"message_id":mid,"allow_sending_without_reply":false});
    let mut body=Vec::with_capacity(png.len()+1000);
    for (key,value) in [("chat_id",chat.to_string()),("caption",format!("TESTE - NAO PREPARAR | Cupom QA-{}",id[..8].to_ascii_uppercase())),("protect_content","true".into()),("reply_parameters",reply.to_string())]{
        body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"{key}\"\r\n\r\n{value}\r\n").as_bytes());
    }
    body.extend_from_slice(format!("--{boundary}\r\nContent-Disposition: form-data; name=\"photo\"; filename=\"cupom-qa-{}.png\"\r\nContent-Type: image/png\r\n\r\n",&id[..8]).as_bytes());
    body.extend_from_slice(png);body.extend_from_slice(format!("\r\n--{boundary}--\r\n").as_bytes());Some(body)
}
async fn send(token:&str,chat:i64,mid:i64,id:&str)->Option<i64>{
    use worker::{Headers,Method,Request,RequestInit,RequestRedirect,Fetch,AbortController,Delay};
    use futures_util::future::{select,Either};
    use std::time::Duration;
    let png=qa_png(id)?;let mut random=[0u8;24];getrandom::fill(&mut random).ok()?;
    let boundary:String=random.iter().map(|b|format!("{b:02x}")).collect();
    let body=multipart(&boundary,chat,mid,id,&png)?;
    let h=Headers::new();h.set("content-type",&format!("multipart/form-data; boundary={boundary}")).ok()?;
    let mut init=RequestInit::new();
    init.with_method(Method::Post).with_headers(h).with_redirect(RequestRedirect::Manual)
        .with_body(Some(worker::js_sys::Uint8Array::from(body.as_slice()).into()));
    let abort=AbortController::default();let signal=abort.signal();
    let req=Request::new_with_init(&format!("https://api.telegram.org/bot{token}/sendPhoto"),&init).ok()?;
    let work=async{
        let mut r=Fetch::Request(req).send_with_signal(&signal).await.ok()?;
        if !(200..300).contains(&r.status_code()){return None;}
        let v=super::reads::bounded(r.stream().ok()?,65536).await?;
        if v["ok"]!=true||v["result"]["chat"]["id"].as_i64()!=Some(chat)||
          v["result"]["reply_to_message"]["message_id"].as_i64()!=Some(mid)||
          !v["result"]["photo"].as_array().is_some_and(|p|!p.is_empty()){return None;}
        v["result"]["message_id"].as_i64().filter(|n|(1..=9_007_199_254_740_991).contains(n)&&*n!=mid)
    };
    let timeout=Delay::from(Duration::from_secs(7));
    futures_util::pin_mut!(work,timeout);
    match select(work,timeout).await{Either::Left((r,_))=>r,Either::Right(_)=>{abort.abort();None}}
}
pub(super) async fn supplement(env:&worker::Env,token:&str,chat:i64,mid:i64,id:&str)->bool{
    if !env.var("XTL_TELEGRAM_QA_IMAGE_SANDBOX").is_ok_and(|v|v.to_string()=="true"){return false;}
    let Ok(db)=super::postgres::connect(env,"XTL_TELEGRAM_QA_IMAGE_DATABASE_URL").await else{return false;};
    if !db.query_one("SELECT xtl_tg_qa_image.claim($1::text::uuid,$2,$3)",&[&id,&chat,&mid]).await.is_ok_and(|r|r.try_get::<_,bool>(0).unwrap_or(false)){return false;}
    let message=send(token,chat,mid,id).await;
    let state=if message.is_some(){"sent"}else{"uncertain"};
    let recorded=db.query_one("SELECT xtl_tg_qa_image.finish($1::text::uuid,$2,$3,$4,$5)",&[&id,&chat,&mid,&state,&message]).await
        .is_ok_and(|r|r.try_get::<_,bool>(0).unwrap_or(false));
    recorded&&message.is_some()
}
