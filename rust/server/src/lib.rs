//! Real read-only PostgreSQL adapter. No file, mock or demo fallback.
//! Provision a separate least-privilege database role before deployment.
use opanquecao_core::{commerce::{store_status, StoreClock}, public_catalog, runtime_policy::RuntimePolicy};
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json,Value};
use std::time::Duration;
use tokio_postgres::{Client,Config,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody};

const CATALOG_SQL:&str = "SELECT data, revision FROM xtl_read.catalog WHERE id=$1";
const STORE_SQL:&str = "SELECT jsonb_build_object('time_zone',time_zone,'accepting_orders',accepting_orders,'enforce_opening_hours',enforce_opening_hours,'weekly_schedule',weekly_schedule,'holiday_exceptions',holiday_exceptions,'manual_state',manual_state) AS config,to_char(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS local_date,extract(dow FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::int AS weekday,(extract(hour FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::int*60+extract(minute FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::int) AS minute,floor(extract(epoch FROM statement_timestamp())*1000)::bigint AS epoch_ms,floor(extract(epoch FROM manual_override_until)*1000)::bigint AS override_ms FROM xtl_read.store_operations WHERE restaurant_id=$1";

fn policy()->Option<RuntimePolicy>{
    let stage=std::env::var("XTL_STAGE").ok();
    let backend=std::env::var("XTL_BACKEND").ok();
    let platform=std::env::var("VERCEL_ENV").ok();
    if stage.as_deref()!=Some("production")||backend.as_deref()!=Some("real"){return None;}
    RuntimePolicy::from_config(stage.as_deref(),backend.as_deref(),platform.as_deref()).ok()
}
async fn db()->Option<Client>{
    // This variable must belong to a dedicated read-only role, not the legacy owner.
    let url=std::env::var("XTL_READ_DATABASE_URL").ok()?;
    let mut cfg:Config=url.parse().ok()?;
    cfg.ssl_mode(SslMode::Require);
    cfg.connect_timeout(Duration::from_secs(3));
    let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().ok()?);
    let(client,connection)=cfg.connect(tls).await.ok()?;
    tokio::spawn(async move{let _=connection.await;});
    Some(client)
}
fn closed()->Value{
    json!({"enabled":true,"open":false,"unknown":true,"reason":"status_unavailable","canSubscribe":false,"demoAvailable":false,"timeZone":"America/Sao_Paulo","message":"Não foi possível confirmar o funcionamento da loja."})
}
fn reply(status:u16,body:Value)->Result<Response<ResponseBody>,Error>{
    Ok(Response::builder().status(status).header("content-type","application/json; charset=utf-8").header("cache-control","no-store").header("x-content-type-options","nosniff").body(body.to_string().into())?)
}
async fn load_catalog()->Option<Value>{
    policy()?;
    let c=db().await?;
    let row=c.query_opt(CATALOG_SQL,&[&"opanquecao"]).await.ok()??;
    let data:Value=row.try_get("data").ok()?;
    if data["categorias"].as_array()?.is_empty(){return None;}
    let revision:i32=row.try_get("revision").ok()?;
    if revision<1{return None;}
    public_catalog(&data).ok()
}
async fn load_store()->Option<Value>{
    policy()?;
    let c=db().await?;
    let row=c.query_opt(STORE_SQL,&[&"opanquecao"]).await.ok()??;
    let cfg:Value=row.try_get("config").ok()?;
    let date:String=row.try_get("local_date").ok()?;
    let weekday=u8::try_from(row.try_get::<_,i32>("weekday").ok()?).ok()?;
    let minute=u16::try_from(row.try_get::<_,i32>("minute").ok()?).ok()?;
    let epoch_ms:i64=row.try_get("epoch_ms").ok()?;
    let until:Option<i64>=row.try_get("override_ms").ok()?;
    let s=store_status(&cfg,Some(StoreClock{date:&date,weekday,minute,epoch_ms}),until);
    let known=matches!(s.reason,"emergency_closed"|"manual_open"|"manual_closed"|"scheduled_open"|"scheduled_closed"|"exception_open"|"exception_closed");
    if !known{return None;}
    Some(json!({"enabled":true,"open":s.open,"unknown":false,"reason":s.reason,"date":date,"weeklySchedule":cfg["weekly_schedule"],"canSubscribe":false,"demoAvailable":false,"timeZone":"America/Sao_Paulo","message":if s.open{"Loja aberta"}else{"Loja fechada no momento. Consulte o cardápio."}}))
}
pub async fn catalog(req:Request)->Result<Response<ResponseBody>,Error>{
    if req.method().as_str()!="GET"{return reply(405,json!({"error":"Método inválido."}));}
    match tokio::time::timeout(Duration::from_secs(5),load_catalog()).await{
        Ok(Some(v))=>reply(200,v),
        _=>reply(503,json!({"error":"Cardápio temporariamente indisponível. Tente novamente."}))
    }
}
pub async fn store(req:Request)->Result<Response<ResponseBody>,Error>{
    if req.method().as_str()!="GET"{return reply(405,json!({"open":false,"error":"Método inválido."}));}
    match tokio::time::timeout(Duration::from_secs(5),load_store()).await{
        Ok(Some(v))=>reply(200,v),_=>reply(503,closed())
    }
}
/// Readiness of the two real read-side adapters. Never claims checkout readiness.
fn read_health(catalog_ok:bool,store_ok:bool)->(u16,Value){
    let ok=catalog_ok && store_ok;
    (if ok{200}else{503},json!({"ok":ok,"scope":"read_adapters","status":if ok{"online"}else{"unavailable"}}))
}
pub async fn health(req:Request)->Result<Response<ResponseBody>,Error>{
    if req.method().as_str()!="GET"{return reply(405,json!({"ok":false,"error":"method_not_allowed"}));}
    let checks=tokio::time::timeout(Duration::from_secs(5),async{
        tokio::join!(load_catalog(),load_store())
    }).await;
    let (status,body)=match checks{
        Ok((catalog,store))=>read_health(catalog.is_some(),store.is_some()),
        Err(_)=>read_health(false,false),
    };
    reply(status,body)
}
#[cfg(test)]
mod tests{
    #[test]
    fn health_requires_both_real_adapters(){
        for (catalog,store) in [(false,false),(true,false),(false,true),(true,true)]{
            let (status,body)=super::read_health(catalog,store);
            assert_eq!(status,if catalog && store{200}else{503});
            assert_eq!(body["ok"],catalog && store);
            assert_eq!(body["scope"],"read_adapters");
        }
    }
    use super::*;
    #[test]fn unavailable_never_opens_or_offers_demo(){
        let v=closed();
        assert_eq!(v["open"],false);
        assert_eq!(v["unknown"],true);
        assert_eq!(v["demoAvailable"],false);
    }
    #[test]fn queries_are_parameterized_reads(){
        for q in [CATALOG_SQL,STORE_SQL]{assert!(q.starts_with("SELECT "));assert!(q.contains("=$1"));}
        assert!(STORE_SQL.contains("America/Sao_Paulo"));
        assert!(STORE_SQL.contains("statement_timestamp()"));
    }
}

mod checkout_identity;
pub mod checkout;

pub mod notification;

pub mod approval;

pub mod customer_read;

pub mod customer_auth;
