//! Durable Telegram delivery, separate from the order write role.
//! A claimed or uncertain notification is never automatically sent again.
use crate::{policy,reply};
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::time::Duration;
use tokio_postgres::{Client,Config,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody};

#[derive(Debug)]
struct Job { id:String, reference:String, items:Value, fulfillment:Value, subtotal:i32, fee:Option<i32>, name:Option<String> }
#[derive(Debug,Clone,Copy,PartialEq,Eq)]
enum Outcome{Sent,Uncertain}
fn money(n:i32)->String{format!("R$ {},{:02}",n/100,n%100)}
fn clean(s:&str,max:usize)->String{s.chars().filter(|c|!c.is_control()).take(max).collect()}
fn message(j:&Job)->String{
    let mode=match j.fulfillment["type"].as_str(){Some("table")=>format!("PRESENCIAL · Mesa {}",clean(j.fulfillment["table"].as_str().unwrap_or(""),12)),Some("pickup")=>"RETIRADA".into(),Some("delivery")=>"ENTREGA".into(),_=>"Modalidade a conferir".into()};
    let mut lines=vec![format!("NOVO PEDIDO #{}",j.reference),mode,clean(j.name.as_deref().unwrap_or(""),80)];
    if let Some(items)=j.items.as_array(){for item in items{
        let name=clean(item["product"].as_str().unwrap_or(""),120);
        let option=clean(item["option"].as_str().unwrap_or(""),80);
        lines.push(format!("{}x {} · {}",item["quantity"].as_u64().unwrap_or(0),name,option));
        for key in ["flavors","freeExtras","paidExtras"]{if let Some(values)=item[key].as_array(){for v in values{if let Some(s)=v.as_str(){lines.push(clean(s,150));}}}}
        if let Some(s)=item["note"].as_str().filter(|s|!s.is_empty()){lines.push(format!("Obs.: {}",clean(s,160)));}
    }}
    lines.push(format!("Subtotal: {}",money(j.subtotal)));
    if j.fulfillment["type"]=="delivery"{lines.push(format!("Frete: {}",j.fee.map(money).unwrap_or_else(||"A confirmar".into())));}
    lines.push("Confira endereço, pagamento e todos os detalhes no painel antes de aceitar.".into());
    let text=lines.join("\n");
    if text.encode_utf16().count()>3900{format!("NOVO PEDIDO #{}\nPedido extenso. Consulte todos os detalhes no painel.\nSubtotal: {}",j.reference,money(j.subtotal))}else{text}
}
fn secret_equal(got:&str,want:&str)->bool{
    let a=Sha256::digest(got.as_bytes());let b=Sha256::digest(want.as_bytes());
    a.iter().zip(b.iter()).fold(0u8,|acc,(x,y)|acc|(x^y))==0
}
async fn connect()->Result<Client,()>{
    let url=std::env::var("XTL_NOTIFICATION_DATABASE_URL").map_err(|_|())?;
    let mut cfg:Config=url.parse().map_err(|_|())?;
    cfg.ssl_mode(SslMode::Require);
    cfg.connect_timeout(Duration::from_secs(3));
    let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(|_|())?);
    let(c,connection)=cfg.connect(tls).await.map_err(|_|())?;
    tokio::spawn(async move{let _=connection.await;});
    Ok(c)
}
async fn claim(c:&Client)->Result<Option<Job>,tokio_postgres::Error>{
    let row=c.query_opt("SELECT request_id::text,ref_code,items,fulfillment,subtotal_cents,delivery_fee_cents,contact_name FROM xtl_notify.claim_order()", &[]).await?;
    row.map(|r|Ok(Job{id:r.try_get(0)?,reference:r.try_get(1)?,items:r.try_get(2)?,fulfillment:r.try_get(3)?,subtotal:r.try_get(4)?,fee:r.try_get(5)?,name:r.try_get(6)?})).transpose()
}
async fn finalize(c:&Client,id:&str,outcome:Outcome)->Result<bool,tokio_postgres::Error>{
    let status=match outcome{Outcome::Sent=>"sent",Outcome::Uncertain=>"uncertain"};
    let r=c.query_one("SELECT xtl_notify.finish_order($1::text::uuid,$2)",&[&id,&status]).await?;
    r.try_get(0)
}
fn telegram_confirmed(status:bool,data:&Value)->Outcome{
    if status&&data["ok"]==true&&data["result"]["message_id"].as_i64().is_some_and(|v|v>0){Outcome::Sent}else{Outcome::Uncertain}
}
async fn deliver(http:&reqwest::Client,token:&str,chat:&str,j:&Job)->Outcome{
    // No automatic retry after the HTTP request is initiated.
    let url=format!("https://api.telegram.org/bot{token}/sendMessage");
    let mut body=json!({"chat_id":chat,"text":message(j)});
    if std::env::var("TELEGRAM_APPROVAL_ENABLED").as_deref()==Ok("true")&&std::env::var("XTL_APPROVAL_READY").as_deref()==Ok("true"){
        body["reply_markup"]=json!({"inline_keyboard":[[{"text":"Aceitar","callback_data":format!("accept:{}",j.id)},{"text":"Rejeitar","callback_data":format!("reject:{}",j.id)}]]});
    }
    let Ok(mut res)=http.post(url).json(&body).send().await else{return Outcome::Uncertain;};
    let ok=res.status().is_success();
    let mut bytes=Vec::new();
    loop{match res.chunk().await{Ok(Some(chunk))=>{if bytes.len()+chunk.len()>65536{return Outcome::Uncertain;}bytes.extend_from_slice(&chunk);},Ok(None)=>break,Err(_)=>return Outcome::Uncertain}}
    let Ok(data)=serde_json::from_slice::<Value>(&bytes) else{return Outcome::Uncertain;};
    telegram_confirmed(ok,&data)
}
async fn process(token:&str,chat:&str)->Result<Value,()>{
    let http=reqwest::Client::builder().timeout(Duration::from_secs(8)).redirect(reqwest::redirect::Policy::none()).build().map_err(|_|())?;
    let c=connect().await?;
    // Recover abandoned claims without replaying an ambiguous send.
    c.execute("SELECT xtl_notify.expire_claims()", &[]).await.map_err(|_|())?;
    let Some(job)=claim(&c).await.map_err(|_|())? else{return Ok(json!({"ok":true,"processed":0}));};
    let result=deliver(&http,token,chat,&job).await;
    let done=finalize(&c,&job.id,result).await.map_err(|_|())?;
    if !done{return Err(());}
    Ok(json!({"ok":true,"processed":1,"notification":match result{Outcome::Sent=>"sent",Outcome::Uncertain=>"uncertain"}}))
}
pub async fn worker(req:Request)->Result<Response<ResponseBody>,Error>{
    if req.method().as_str()!="POST"{return reply(405,json!({"ok":false}));}
    if policy().is_none()||std::env::var("XTL_NOTIFICATION_ENABLED").as_deref()!=Ok("true"){return reply(503,json!({"ok":false,"code":"WORKER_DISABLED"}));}
    let secret=std::env::var("XTL_NOTIFICATION_SECRET").unwrap_or_default();
    let got=req.headers().get("authorization").and_then(|v|v.to_str().ok()).and_then(|v|v.strip_prefix("Bearer ")).unwrap_or("");
    if secret.len()<32||!secret_equal(got,&secret){return reply(403,json!({"ok":false}));}
    let token=std::env::var("TELEGRAM_BOT_TOKEN").unwrap_or_default();
    let chat=std::env::var("TELEGRAM_CHAT_ID").unwrap_or_default();
    if !token.split_once(':').is_some_and(|(id,key)|!id.is_empty()&&id.bytes().all(|b|b.is_ascii_digit())&&key.len()>=20&&key.bytes().all(|b|b.is_ascii_alphanumeric()||b"_-".contains(&b)))||!chat.strip_prefix('-').unwrap_or(&chat).bytes().all(|b|b.is_ascii_digit())||chat.trim_start_matches('-').is_empty(){return reply(503,json!({"ok":false,"code":"TELEGRAM_CONFIG_INVALID"}));}
    match tokio::time::timeout(Duration::from_secs(18),process(&token,&chat)).await{
        Ok(Ok(v))=>reply(200,v),_=>reply(503,json!({"ok":false,"code":"NOTIFICATION_UNCONFIRMED"}))
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn actual_confirmation_required(){
        assert_eq!(telegram_confirmed(true,&json!({"ok":true,"result":{"message_id":1}})),Outcome::Sent);
        for data in [json!({"ok":true}),json!({"ok":false}),json!({"ok":true,"result":{"message_id":0}})]{assert_eq!(telegram_confirmed(true,&data),Outcome::Uncertain);}
        assert_eq!(telegram_confirmed(false,&json!({"ok":true,"result":{"message_id":1}})),Outcome::Uncertain);
    }
    #[test]fn message_is_bounded(){
        let j=Job{id:"id".into(),reference:"ABCDEF12".into(),items:json!([{"product":"Panqueca","quantity":2,"option":"M","note":"sem cebola"}]),fulfillment:json!({"type":"pickup"}),subtotal:2300,fee:None,name:Some("Cliente".into())};
        let text=message(&j);assert!(text.contains("2x Panqueca"));assert!(text.contains("R$ 23,00"));assert!(text.contains("ABCDEF12"));assert!(text.encode_utf16().count()<=3900);
    }
    #[test]fn secret_check(){assert!(secret_equal("abc","abc"));assert!(!secret_equal("abc","abcd"));}
}
