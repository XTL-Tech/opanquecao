//! Real Telegram approval webhook. Database state, not Telegram UI, is authoritative.
use crate::{policy,reply};
use http_body_util::{BodyExt,Limited};
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::time::Duration;
use tokio_postgres::{Config,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody};

fn uuid(s:&str)->bool{
 let b=s.as_bytes();
 b.len()==36&&b.iter().enumerate().all(|(i,c)|match i{8|13|18|23=>*c==b'-',14=>matches!(c,b'1'..=b'8'),19=>matches!(c,b'8'|b'9'|b'a'|b'A'|b'b'|b'B'),_=>c.is_ascii_hexdigit()})
}
fn equal(a:&str,b:&str)->bool{
 Sha256::digest(a.as_bytes()).iter().zip(Sha256::digest(b.as_bytes()).iter()).fold(0u8,|acc,(x,y)|acc|(x^y))==0
}
fn secret_valid(s:&str)->bool{(32..=256).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b"_-".contains(&b))}
fn token_valid(s:&str)->bool{s.split_once(':').is_some_and(|(id,key)|!id.is_empty()&&id.bytes().all(|b|b.is_ascii_digit())&&key.len()>=20&&key.bytes().all(|b|b.is_ascii_alphanumeric()||b"_-".contains(&b)))}
#[derive(Debug,PartialEq,Eq)]
struct Decision<'a>{id:&'a str,actor:&'a str,action:&'a str,message:i64,callback:&'a str}
fn parse<'a>(q:&'a Value,users:&'a Value,chat:i64)->Option<Decision<'a>>{
 let callback=q["id"].as_str().filter(|s|!s.is_empty()&&s.len()<=128)?;
 let (action,id)=q["data"].as_str()?.split_once(':')?;
 if !matches!(action,"accept"|"reject")||!uuid(id)||q["message"]["chat"]["id"].as_i64()!=Some(chat){return None;}
 let message=q["message"]["message_id"].as_i64().filter(|n|*n>0)?;
 let user=q["from"]["id"].as_i64().filter(|n|*n>0)?.to_string();
 let actor=users.get(user)?.as_str().filter(|s|uuid(s))?;
 Some(Decision{id,actor,action,message,callback})
}
async fn decide(d:&Decision<'_>)->Result<bool,()>{
 let url=std::env::var("XTL_APPROVAL_DATABASE_URL").map_err(|_|())?;
 let mut cfg:Config=url.parse().map_err(|_|())?;
 cfg.ssl_mode(SslMode::Require);
 cfg.connect_timeout(Duration::from_secs(3));
 let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(|_|())?);
 let(c,connection)=cfg.connect(tls).await.map_err(|_|())?;
 tokio::spawn(async move{let _=connection.await;});
 let row=c.query_one("SELECT xtl_approval.decide($1::text::uuid,$2,$3)",&[&d.id,&d.actor,&d.action]).await.map_err(|_|())?;
 row.try_get(0).map_err(|_|())
}
async fn telegram(http:&reqwest::Client,token:&str,method:&str,body:Value){
 // Best effort only: never repeat a database decision because Telegram failed.
 let _=http.post(format!("https://api.telegram.org/bot{token}/{method}")).json(&body).send().await;
}
pub async fn handler(req:Request)->Result<Response<ResponseBody>,Error>{
 if req.method().as_str()!="POST"{return reply(405,json!({"error":"Método inválido"}));}
 if policy().is_none()||std::env::var("DIGITAL_ORDERS_ENABLED").as_deref()!=Ok("true")||std::env::var("TELEGRAM_APPROVAL_ENABLED").as_deref()!=Ok("true")||std::env::var("XTL_APPROVAL_READY").as_deref()!=Ok("true"){return reply(503,json!({"error":"Aprovação desabilitada"}));}
 let secret=std::env::var("TELEGRAM_APPROVAL_WEBHOOK_SECRET").unwrap_or_default();
 let token=std::env::var("TELEGRAM_BOT_TOKEN").unwrap_or_default();
 let chat=std::env::var("TELEGRAM_CHAT_ID").ok().and_then(|s|s.parse::<i64>().ok()).filter(|n|*n!=0);
 let users=std::env::var("TELEGRAM_APPROVAL_USERS").ok().and_then(|s|serde_json::from_str::<Value>(&s).ok());
 let (Some(chat),Some(users))=(chat,users)else{return reply(503,json!({"error":"Aprovação desabilitada"}));};
 if !secret_valid(&secret)||!token_valid(&token)||!users.as_object().is_some_and(|m|!m.is_empty()&&m.len()<=1000&&m.iter().all(|(k,v)|!k.is_empty()&&k.len()<=20&&k.bytes().all(|b|b.is_ascii_digit())&&v.as_str().is_some_and(uuid))){return reply(503,json!({"error":"Aprovação desabilitada"}));}
 let got=req.headers().get("x-telegram-bot-api-secret-token").and_then(|v|v.to_str().ok()).unwrap_or("");
 if !equal(got,&secret){return reply(403,json!({"error":"Origem não autorizada"}));}
 let bytes=match Limited::new(req.into_body(),65536).collect().await{Ok(b)=>b.to_bytes(),Err(_)=>return reply(400,json!({"error":"Dados inválidos"}))};
 let v:Value=match serde_json::from_slice(&bytes){Ok(v)=>v,Err(_)=>return reply(400,json!({"error":"Dados inválidos"}))};
 let q=&v["callback_query"];
 let Some(callback)=q["id"].as_str().filter(|s|!s.is_empty()&&s.len()<=128)else{return reply(200,json!({"ok":true}));};
 let http=reqwest::Client::builder().timeout(Duration::from_secs(3)).redirect(reqwest::redirect::Policy::none()).build()?;
 let Some(d)=parse(q,&users,chat)else{
 telegram(&http,&token,"answerCallbackQuery",json!({"callback_query_id":callback,"text":"Operação não autorizada.","show_alert":true})).await;
 return reply(200,json!({"ok":true}));
 };
 let decision=tokio::time::timeout(Duration::from_secs(6),decide(&d)).await;
 let (code,message)=match decision{
 Ok(Ok(true))=>(200,if d.action=="accept"{"Pedido aceito. Confira o pagamento antes de preparar."}else{"Pedido rejeitado."}),
 Ok(Ok(false))=>(200,"Decisão indisponível. Consulte o painel."),
 _=>(503,"Decisão não confirmada. Consulte o painel."),
 };
 telegram(&http,&token,"answerCallbackQuery",json!({"callback_query_id":d.callback,"text":message,"show_alert":true})).await;
 if matches!(decision,Ok(Ok(true))){
 telegram(&http,&token,"editMessageReplyMarkup",json!({"chat_id":chat,"message_id":d.message,"reply_markup":{"inline_keyboard":[]}})).await;
 }
 reply(code,if code==200{json!({"ok":true})}else{json!({"error":"Decisão não confirmada"})})
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn rejects_unmapped_staff_and_wrong_chat(){
 let id="00000000-0000-4000-8000-000000000001";
 let users=json!({"42":id});
 let q=json!({"id":"cb","data":format!("accept:{id}"),"message":{"chat":{"id":-123},"message_id":5},"from":{"id":42}});
 assert_eq!(parse(&q,&users,-123).unwrap().action,"accept");
 assert!(parse(&q,&users,-124).is_none());
 assert!(parse(&q,&json!({}),-123).is_none());
 let mut bad=q.clone();bad["data"]=json!(format!("pay:{id}"));assert!(parse(&bad,&users,-123).is_none());
 assert!(equal("a","a"));assert!(!equal("a","b"));
 }
}
