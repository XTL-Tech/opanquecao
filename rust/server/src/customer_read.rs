//! Isolated customer read endpoints. Not a replacement for the full account API.
use crate::{checkout_identity::{self,Rejection},policy};
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json,Value};
use std::time::Duration;
use tokio_postgres::{Config,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody};

#[derive(Debug,PartialEq,Eq)]
enum Action{Orders,Addresses(Option<String>)}
fn uuid(s:&str)->bool{
 let b=s.as_bytes();
 b.len()==36&&b.iter().enumerate().all(|(i,c)|match i{8|13|18|23=>*c==b'-',14=>matches!(c,b'1'..=b'8'),19=>matches!(c,b'8'|b'9'|b'a'|b'A'|b'b'|b'B'),_=>c.is_ascii_hexdigit()})
}
fn action(query:&str)->Option<Action>{
 let mut kind=None;let mut after=None;
 for (key,value) in reqwest::Url::parse(&format!("https://localhost/?{query}")).ok()?.query_pairs(){
  match key.as_ref(){
   "action" if kind.is_none()=>kind=Some(value.into_owned()),
   "after" if after.is_none()&&uuid(&value)=>after=Some(value.into_owned()),
   _=>return None,
  }
 }
 match (kind.as_deref(),after){(Some("orders"),None)=>Some(Action::Orders),(Some("addresses"),a)=>Some(Action::Addresses(a)),_=>None}
}
async fn read(subject:&str,action:Action)->Result<Value,()>{
 let url=std::env::var("XTL_CUSTOMER_READ_DATABASE_URL").map_err(|_|())?;
 let mut cfg:Config=url.parse().map_err(|_|())?;
 cfg.ssl_mode(SslMode::Require);cfg.connect_timeout(Duration::from_secs(3));
 let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(|_|())?);
 let(c,connection)=cfg.connect(tls).await.map_err(|_|())?;
 tokio::spawn(async move{let _=connection.await;});
 let row=match action{
  Action::Orders=>c.query_one("SELECT jsonb_build_object('orders',xtl_customer_read.orders($1))",&[&subject]).await,
  Action::Addresses(after)=>c.query_one("SELECT xtl_customer_read.addresses($1,$2::text::uuid)",&[&subject,&after]).await
 }.map_err(|_|())?;
 row.try_get(0).map_err(|_|())
}
fn reply(status:u16,body:Value)->Result<Response<ResponseBody>,Error>{
 Ok(Response::builder().status(status).header("content-type","application/json; charset=utf-8")
 .header("cache-control","private, no-store, max-age=0").header("x-content-type-options","nosniff")
 .header("x-robots-tag","noindex,nofollow,noarchive").body(body.to_string().into())?)
}
fn rejection(r:Rejection)->Result<Response<ResponseBody>,Error>{
 match r{
  Rejection::Forbidden=>reply(403,json!({"error":"Origem não autorizada."})),
  Rejection::Unauthenticated=>reply(401,json!({"error":"Entre na sua conta."})),
  Rejection::Unavailable=>reply(503,json!({"error":"Serviço temporariamente indisponível."}))
 }
}
pub async fn handler(req:Request)->Result<Response<ResponseBody>,Error>{
 if req.method().as_str()!="GET"{return reply(405,json!({"error":"Método inválido."}));}
 if policy().is_none()||std::env::var("XTL_CUSTOMER_READ_ENABLED").as_deref()!=Ok("true")||std::env::var("CUSTOMER_ACCOUNTS_ENABLED").as_deref()!=Ok("true"){return rejection(Rejection::Unavailable);}
 let origin=match checkout_identity::read_origin_guard(&req){Ok(v)=>v,Err(e)=>return rejection(e)};
 let Some(a)=req.uri().query().filter(|s|s.len()<=256).and_then(action)else{return reply(400,json!({"error":"Operação inválida."}));};
 if a==Action::Orders&&!["DELIVERY_ACCOUNT_REQUIRED","DIGITAL_ORDERS_ENABLED","PANQUECOINS_ENROLLMENT_ENABLED"].iter().any(|key|std::env::var(key).as_deref()==Ok("true")){return reply(404,json!({"error":"Operação desconhecida."}));}
 let actor=match checkout_identity::actor(&req,&origin).await{Ok(Some(v))=>v,Ok(None)=>return rejection(Rejection::Unauthenticated),Err(e)=>return rejection(e)};
 match tokio::time::timeout(Duration::from_secs(5),read(actor.subject(),a)).await{
  Ok(Ok(v))=>reply(200,v),_=>rejection(Rejection::Unavailable)
 }
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn no_client_supplied_subject(){
 assert_eq!(action("action=orders"),Some(Action::Orders));
 assert_eq!(action("action=addresses"),Some(Action::Addresses(None)));
 assert!(action("action=orders&subject=other").is_none());
 assert!(action("action=orders&action=addresses").is_none());
 assert!(action("action=addresses&after=bad").is_none());
 assert!(action("action=addresses&after=00000000-0000-4000-8000-000000000001").is_some());
 }
}
