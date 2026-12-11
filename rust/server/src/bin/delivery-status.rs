//! Public tracking by opaque order UUID; never return personal or payment data.
use http_body_util::{BodyExt,Limited};
use opanquecao_core::runtime_policy::RuntimePolicy;
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json,Value};
use std::time::Duration;
use tokio_postgres::{Config,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody,run,service_fn};

fn valid_id(id:&str)->bool{
    let b=id.as_bytes();
    b.len()==36 && b.iter().enumerate().all(|(i,c)|match i{
        8|13|18|23=>*c==b'-',
        14=>matches!(c,b'1'..=b'8'),
        19=>matches!(c,b'8'|b'9'|b'a'|b'A'|b'b'|b'B'),
        _=>c.is_ascii_hexdigit(),
    })
}
fn allowed_status(s:&str)->bool{
    matches!(s,"pending_customer"|"awaiting_acceptance"|"accepted"|"preparing"|"returned_to_attendant"|"completed"|"out_for_delivery"|"delivered"|"cancelled")
}
fn permitted()->bool{
    let stage=std::env::var("XTL_STAGE").ok();
    let backend=std::env::var("XTL_BACKEND").ok();
    let platform=std::env::var("VERCEL_ENV").ok();
    stage.as_deref()==Some("production") && backend.as_deref()==Some("real")
        && RuntimePolicy::from_config(stage.as_deref(),backend.as_deref(),platform.as_deref()).is_ok()
}
async fn query_status(id:&str)->Result<Option<String>,()>{
    let url=std::env::var("XTL_DELIVERY_DATABASE_URL").map_err(|_|())?;
    let mut cfg:Config=url.parse().map_err(|_|())?;
    cfg.ssl_mode(SslMode::Require);
    cfg.connect_timeout(Duration::from_secs(3));
    let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(|_|())?);
    let (client,connection)=cfg.connect(tls).await.map_err(|_|())?;
    let task=tokio::spawn(async move{let _=connection.await;});
    let result=client.query_one("SELECT xtl_delivery.status_for($1::text::uuid)",&[&id]).await
        .map_err(|_|()).and_then(|row|row.try_get::<_,Option<String>>(0).map_err(|_|()));
    drop(client);
    task.abort();
    result.and_then(|v|if v.as_deref().is_none_or(allowed_status){Ok(v)}else{Err(())})
}
fn reply(status:u16,body:Value)->Result<Response<ResponseBody>,Error>{
    Ok(Response::builder().status(status).header("content-type","application/json; charset=utf-8")
      .header("cache-control","private, no-store, max-age=0").header("x-content-type-options","nosniff")
      .body(body.to_string().into())?)
}
fn unavailable(status:u16)->Result<Response<ResponseBody>,Error>{reply(status,json!({"error":"Acompanhamento indisponível"}))}
async fn handler(req:Request)->Result<Response<ResponseBody>,Error>{
    if req.method().as_str()!="POST"{return reply(405,json!({"error":"Método inválido"}));}
    if !permitted()||std::env::var("XTL_DELIVERY_ENABLED").as_deref()!=Ok("true"){return unavailable(503);}
    let media=req.headers().get("content-type").and_then(|v|v.to_str().ok()).unwrap_or("");
    if media.split(';').next().map(str::trim)!=Some("application/json"){return reply(400,json!({"error":"Pedido inválido"}));}
    let body=match Limited::new(req.into_body(),1024).collect().await{Ok(b)=>b.to_bytes(),Err(_)=>return reply(400,json!({"error":"Pedido inválido"}))};
    let value:Value=match serde_json::from_slice(&body){Ok(v)=>v,Err(_)=>return reply(400,json!({"error":"Pedido inválido"}))};
    let Some(id)=value["id"].as_str().filter(|s|valid_id(s))else{return reply(400,json!({"error":"Pedido inválido"}));};
    match tokio::time::timeout(Duration::from_secs(5),query_status(id)).await{
        Ok(Ok(Some(status)))=>reply(200,json!({"status":status})),
        Ok(Ok(None))=>unavailable(404),
        _=>unavailable(503),
    }
}
#[tokio::main]
async fn main()->Result<(),Error>{run(service_fn(handler)).await}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn capability_uuid_matches_legacy(){
        assert!(valid_id("00000000-0000-4000-8000-000000000001"));
        assert!(valid_id("ABCDEF12-ABCD-8BCD-BBCD-ABCDEF123456"));
        for s in ["","00000000-0000-0000-8000-000000000001","00000000-0000-4000-7000-000000000001","' OR 1=1","00000000-0000-4000-8000-000000000001x"]{assert!(!valid_id(s));}
    }
    #[test]fn only_known_states(){assert!(allowed_status("out_for_delivery"));assert!(!allowed_status("unknown"));}
}
