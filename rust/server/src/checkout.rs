//! Real checkout transaction. This route must not be deployed/enabled until the
//! write-role, outbox consumer and production integration tests are approved.
use crate::{checkout_identity::{self,Actor,Rejection},policy,reply};
use http_body_util::{BodyExt,Limited};
use opanquecao_core::commerce::{request_id,store_status,validate_intent,CheckoutIntent,Fulfillment,StoreClock,StoreStatus};
use postgres_native_tls::MakeTlsConnector;
use serde_json::{json,Value};
use sha2::{Digest,Sha256};
use std::time::Duration;
use tokio_postgres::{Client,Config,Transaction,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody};

#[derive(Debug,Clone,Copy,PartialEq,Eq)]
enum Failure{Invalid,Closed,Forbidden,Login,Conflict,Unavailable,Uncertain}
impl Failure{
    fn response(self)->Result<Response<ResponseBody>,Error>{
        let(status,code,message)=match self{
            Self::Invalid=>(400,"INVALID_ORDER","Confira os dados e os itens do pedido."),
            Self::Closed=>(423,"STORE_CLOSED","A loja está fechada para novos pedidos."),
            Self::Forbidden=>(403,"FORBIDDEN","Não foi possível autorizar esta tentativa."),
            Self::Login=>(401,"LOGIN_REQUIRED","Entre na sua conta para continuar."),
            Self::Conflict=>(409,"ORDER_CONFLICT","Identificador já utilizado ou pedido em conflito. Confira antes de reenviar."),
            Self::Unavailable=>(503,"UNAVAILABLE","Não foi possível confirmar o atendimento."),
            Self::Uncertain=>(503,"COMMIT_UNCONFIRMED","Registro não confirmado. Consulte a loja antes de repetir; mantenha o mesmo identificador."),
        };
        reply(status,json!({"ok":false,"code":code,"error":message}))
    }
}
impl From<Rejection> for Failure{
    fn from(e:Rejection)->Self{match e{Rejection::Forbidden=>Self::Forbidden,Rejection::Unauthenticated=>Self::Login,Rejection::Unavailable=>Self::Unavailable}}
}
impl From<tokio_postgres::Error> for Failure{
    fn from(e:tokio_postgres::Error)->Self{
        if e.code()==Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION){Self::Conflict}else{Self::Unavailable}
    }
}
fn fingerprint(raw:&CheckoutIntent,actor:Option<&Actor>)->String{
    // Omit the single-use challenge and server-derived prices. A retry with an
    // identical payload gets the same fingerprint even after catalog changes.
    let stable=json!({"contract":"xtl-checkout-v1","name":raw.name,"phone":raw.phone,"lines":raw.lines,"note":raw.note,"fulfillment":raw.fulfillment,"subject":actor.map(Actor::subject)});
    format!("{:x}",Sha256::digest(stable.to_string().as_bytes()))
}
async fn write_db()->Result<Client,Failure>{
    let url=std::env::var("XTL_ORDER_DATABASE_URL").map_err(|_|Failure::Unavailable)?;
    let mut cfg:Config=url.parse().map_err(|_|Failure::Unavailable)?;
    cfg.ssl_mode(SslMode::Require);
    cfg.connect_timeout(Duration::from_secs(4));
    let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(|_|Failure::Unavailable)?);
    let(client,connection)=cfg.connect(tls).await.map_err(|_|Failure::Unavailable)?;
    tokio::spawn(async move{let _=connection.await;});
    Ok(client)
}
async fn actual_store(tx:&Transaction<'_>)->Result<StoreStatus,Failure>{
    // Caller holds a shared row lock on the authoritative store configuration.
    // Use a single fresh database clock, not the start of the transaction.
    let row=tx.query_one("WITH t AS MATERIALIZED (SELECT clock_timestamp() AS n) SELECT jsonb_build_object('time_zone',time_zone,'accepting_orders',accepting_orders,'enforce_opening_hours',enforce_opening_hours,'weekly_schedule',weekly_schedule,'holiday_exceptions',holiday_exceptions,'manual_state',manual_state) AS config,to_char(t.n AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS local_date,extract(dow FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int AS weekday,(extract(hour FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int*60+extract(minute FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int) AS minute,floor(extract(epoch FROM t.n)*1000)::bigint AS epoch_ms,floor(extract(epoch FROM manual_override_until)*1000)::bigint AS override_ms FROM dp.store_operations CROSS JOIN t WHERE restaurant_id=$1",&[&"opanquecao"]).await?;
    let cfg:Value=row.try_get("config")?;
    let date:String=row.try_get("local_date")?;
    let weekday=u8::try_from(row.try_get::<_,i32>("weekday")?).map_err(|_|Failure::Unavailable)?;
    let minute=u16::try_from(row.try_get::<_,i32>("minute")?).map_err(|_|Failure::Unavailable)?;
    let epoch_ms:i64=row.try_get("epoch_ms")?;
    let until:Option<i64>=row.try_get("override_ms")?;
    let status=store_status(&cfg,Some(StoreClock{date:&date,weekday,minute,epoch_ms}),until);
    if !matches!(status.reason,"emergency_closed"|"manual_open"|"manual_closed"|"scheduled_open"|"scheduled_closed"|"exception_open"|"exception_closed"){return Err(Failure::Unavailable);}
    Ok(status)
}
#[derive(Debug,PartialEq)]
struct Registration{replayed:bool,reference:String,notification:String,payment_status:String,order_status:String}
async fn register(client:&mut Client,raw:CheckoutIntent,actor:Option<&Actor>,areas:&Value)->Result<Registration,Failure>{
    if !request_id(&raw.request_id){return Err(Failure::Invalid);}
    if raw.fulfillment["type"]=="delivery"&&actor.is_none(){return Err(Failure::Login);}
    let id=raw.request_id.to_ascii_lowercase();
    let reference=id[..8].to_ascii_uppercase();
    let digest=fingerprint(&raw,actor);
    let subject=actor.map(Actor::subject);
    let tx=client.transaction().await?;
    tx.batch_execute("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s';").await?;
    // Serialize repeated IDs. Existing legacy hashes intentionally conflict
    // rather than creating a duplicate or silently accepting a different payload.
    tx.query_one("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",&[&id]).await?;
    if let Some(row)=tx.query_opt("SELECT payload_sha256,account_subject,ref_code,telegram_state,payment_status,status FROM xtl_checkout.replay($1::text::uuid)",&[&id]).await?{
        let hash:String=row.try_get("payload_sha256")?;
        let owner:Option<String>=row.try_get("account_subject")?;
        if hash!=digest||owner.as_deref()!=subject{return Err(Failure::Conflict);}
        let reference=row.try_get("ref_code")?;
        let notification=row.try_get("telegram_state")?;
        let payment_status=row.try_get("payment_status")?;
        let order_status=row.try_get("status")?;
        tx.commit().await.map_err(|_|Failure::Uncertain)?;
        return Ok(Registration{replayed:true,reference,notification,payment_status,order_status});
    }
    if !tx.query_one("SELECT xtl_checkout.lock_sources()",&[]).await?.try_get::<_,bool>(0)? {return Err(Failure::Unavailable);}
    let status=actual_store(&tx).await?;
    if !status.open{return Err(Failure::Closed);}
    let row=tx.query_one("SELECT data,revision FROM dp.catalog WHERE id=$1",&[&"opanquecao"]).await?;
    let catalog:Value=row.try_get("data")?;
    let revision:i32=row.try_get("revision")?;
    if revision<1{return Err(Failure::Unavailable);}
    let order=validate_intent(raw,&catalog,areas,status,true).map_err(|e|if e=="STORE_CLOSED"{Failure::Closed}else{Failure::Invalid})?;
    if order.name.chars().count()<2||order.subtotal_cents>1_000_000{return Err(Failure::Invalid);}
    let customer_id:String=if let Some(subject)=subject{
        let p=tx.query_opt("SELECT name,phone,has_cpf FROM xtl_checkout.profile($1)",&[&subject]).await?.ok_or(Failure::Forbidden)?;
        let name:String=p.try_get("name")?;
        let phone:String=p.try_get("phone")?;
        let has_cpf:bool=p.try_get("has_cpf")?;
        if name!=order.name||order.phone.as_deref()!=Some(phone.as_str())||matches!(order.fulfillment,Fulfillment::Delivery{..})&&!has_cpf{return Err(Failure::Forbidden);}
        tx.query_one("SELECT xtl_checkout.account_customer($1,$2)::text",&[&subject,&name]).await?.try_get::<_,Option<String>>(0)?.ok_or(Failure::Forbidden)?
    }else if let Some(phone)=order.phone.as_deref(){
        tx.query_one("SELECT xtl_checkout.phone_customer($1,$2)::text",&[&order.name,&phone]).await?.try_get::<_,Option<String>>(0)?.ok_or(Failure::Forbidden)?
    }else{
        if !matches!(order.fulfillment,Fulfillment::Table{..}){return Err(Failure::Invalid);}
        tx.query_one("SELECT xtl_checkout.guest_customer($1::text::uuid,$2)::text",&[&id,&order.name]).await?.try_get::<_,Option<String>>(0)?.ok_or(Failure::Conflict)?
    };
    let items=serde_json::to_value(&order.lines).map_err(|_|Failure::Invalid)?;
    let fulfillment=serde_json::to_value(&order.fulfillment).map_err(|_|Failure::Invalid)?;
    let subtotal=i32::try_from(order.subtotal_cents).map_err(|_|Failure::Invalid)?;
    let fee=if matches!(order.fulfillment,Fulfillment::Delivery{..}){order.delivery_fee_cents.map(i32::try_from).transpose().map_err(|_|Failure::Invalid)?}else{None};
    let phone=order.phone.as_deref();
    // DB constraints, request ID uniqueness and the outbox are part of one transaction.
    let count=tx.execute("INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone) VALUES($1::text::uuid,$2,$3::text::uuid,'site','awaiting_acceptance','pending',$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(request_id) DO NOTHING",&[&id,&reference,&customer_id,&items,&fulfillment,&order.note,&subtotal,&fee,&digest,&subject,&order.name,&phone]).await?;
    if count!=1{return Err(Failure::Conflict);}
    tx.execute("INSERT INTO dp.order_events(request_id,actor_id,next_status,next_payment) VALUES($1::text::uuid,$2,'awaiting_acceptance','pending')",&[&id,&subject]).await?;
    tx.execute("INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES($1::text::uuid,'order_registered')",&[&id]).await?;
    if !actual_store(&tx).await?.open{return Err(Failure::Closed);}
    tx.commit().await.map_err(|_|Failure::Uncertain)?;
    Ok(Registration{replayed:false,reference,notification:"pending".into(),payment_status:"pending".into(),order_status:"awaiting_acceptance".into()})
}
pub async fn checkout(req:Request)->Result<Response<ResponseBody>,Error>{
    if req.method().as_str()!="POST"{return reply(405,json!({"ok":false,"error":"Método inválido."}));}
    // Default disabled, even if the route is accidentally packaged.
    if policy().is_none()||std::env::var("XTL_CHECKOUT_ENABLED").as_deref()!=Ok("true")||std::env::var("XTL_NOTIFICATION_WORKER_READY").as_deref()!=Ok("true"){return Failure::Unavailable.response();}
    let origin=match checkout_identity::origin_guard(&req){Ok(v)=>v,Err(e)=>return Failure::from(e).response()};
    let content_type=req.headers().get("content-type").and_then(|v|v.to_str().ok()).unwrap_or("");
    if content_type.split(';').next().map(str::trim)!=Some("application/json"){return Failure::Invalid.response();}
    let actor=match checkout_identity::actor(&req,&origin).await{Ok(v)=>v,Err(e)=>return Failure::from(e).response()};
    let bytes=match Limited::new(req.into_body(),16000).collect().await{Ok(v)=>v.to_bytes(),Err(_)=>return Failure::Invalid.response()};
    let raw:CheckoutIntent=match serde_json::from_slice(&bytes){Ok(v)=>v,Err(_)=>return Failure::Invalid.response()};
    if let Err(e)=checkout_identity::verify_challenge(&raw.challenge,&origin).await{return Failure::from(e).response();}
    let areas:Value=match serde_json::from_str(include_str!("../../../delivery-areas.json")){Ok(v)=>v,Err(_)=>return Failure::Unavailable.response()};
    let result=tokio::time::timeout(Duration::from_secs(14),async{
        let mut c=write_db().await?;
        register(&mut c,raw,actor.as_ref(),&areas).await
    }).await;
    match result{
        Ok(Ok(r))=>reply(if r.replayed{200}else{201},json!({"ok":true,"id":r.reference,"status":"registered","digital":true,"replayed":r.replayed,"telegramConfirmed":r.notification=="sent","paymentStatus":r.payment_status,"orderStatus":r.order_status})),
        Ok(Err(e))=>e.response(),
        Err(_)=>Failure::Uncertain.response(),
    }
}
#[cfg(test)]
mod tests{
    use super::*;
    fn raw()->CheckoutIntent{serde_json::from_value(json!({"requestId":"00000000-0000-4000-8000-000000000001","name":"Teste CI","phone":"51999999999","lines":[{"category":"bebidas","product":"Suco","option":"Único","quantity":1,"note":""}],"note":"","challenge":"token1","fulfillment":{"type":"pickup"}})).unwrap()}
    #[test]fn hash_is_stable_across_challenge_retries(){
        let a=raw();let mut b=raw();b.challenge="token2".into();
        assert_eq!(fingerprint(&a,None),fingerprint(&b,None));
        b.lines[0].quantity=2;assert_ne!(fingerprint(&a,None),fingerprint(&b,None));
    }

    async fn local_client(url:&str)->Client{
        let parsed=reqwest::Url::parse(url).unwrap();
        assert_eq!(parsed.host_str(),Some("127.0.0.1"));
        assert_eq!(parsed.path(),"/xtl_checkout_test");
        assert_eq!(parsed.username(),"xtl_test");
        let(c,connection)=tokio_postgres::connect(url,tokio_postgres::NoTls).await.unwrap();
        tokio::spawn(async move{connection.await.unwrap();});
        c
    }
    #[tokio::test]
    #[ignore = "requires disposable local PostgreSQL; explicitly run by dedicated CI job"]
    async fn transaction_in_postgres(){
        let url=std::env::var("XTL_TEST_DATABASE_URL").expect("local CI database required");
        let mut a=local_client(&url).await;
        let mut b=local_client(&url).await;
        a.batch_execute(include_str!("../tests/checkout-schema.sql")).await.unwrap();
        a.batch_execute(include_str!("../../../neon/migrations/105_xtl_order_outbox.sql")).await.unwrap();
        a.batch_execute(include_str!("../../../neon/migrations/106_xtl_notification_worker.sql")).await.unwrap();
        a.batch_execute(include_str!("../../../neon/migrations/107_xtl_checkout_permissions.sql")).await.unwrap();
        let permissions=a.query_one("SELECT has_table_privilege('xtl_checkout_access','dp.customer_accounts','SELECT') AS broad_profile,has_table_privilege('xtl_checkout_access','dp.orders','UPDATE') AS order_update,has_table_privilege('xtl_checkout_access','dp.catalog','UPDATE') AS price_update,has_table_privilege('xtl_notify_access','dp.orders','SELECT') AS broad_order,has_table_privilege('xtl_notify_access','dp.orders','UPDATE') AS worker_update",&[]).await.unwrap();
        for key in ["broad_profile","order_update","price_update","broad_order","worker_update"]{assert!(!permissions.get::<_,bool>(key));}
        a.batch_execute("SET ROLE xtl_checkout_access").await.unwrap();
        b.batch_execute("SET ROLE xtl_checkout_access").await.unwrap();
        let areas=json!({});
        let (first,second)=tokio::join!(register(&mut a,raw(),None,&areas),register(&mut b,raw(),None,&areas));
        let first=first.unwrap();let second=second.unwrap();
        a.batch_execute("RESET ROLE").await.unwrap();
        b.batch_execute("RESET ROLE").await.unwrap();
        assert_ne!(first.replayed,second.replayed);
        let row=a.query_one("SELECT (SELECT count(*) FROM dp.orders) AS orders,(SELECT count(*) FROM dp.order_events) AS events,(SELECT count(*) FROM dp.xtl_order_outbox) AS notifications,(SELECT subtotal_cents FROM dp.orders LIMIT 1) AS subtotal",&[]).await.unwrap();
        assert_eq!(row.get::<_,i64>("orders"),1);assert_eq!(row.get::<_,i64>("events"),1);assert_eq!(row.get::<_,i64>("notifications"),1);assert_eq!(row.get::<_,i32>("subtotal"),1050);
        let mut changed=raw();changed.lines[0].quantity=2;
        assert_eq!(register(&mut a,changed,None,&areas).await,Err(Failure::Conflict));
        a.execute("UPDATE dp.store_operations SET accepting_orders=false",&[]).await.unwrap();
        let mut closed=raw();closed.request_id="00000001-0000-4000-8000-000000000001".into();
        assert_eq!(register(&mut a,closed,None,&areas).await,Err(Failure::Closed));
        a.execute("UPDATE dp.store_operations SET accepting_orders=true",&[]).await.unwrap();
        let mut delivery=raw();delivery.request_id="00000002-0000-4000-8000-000000000001".into();delivery.fulfillment=json!({"type":"delivery"});
        assert_eq!(register(&mut a,delivery,None,&areas).await,Err(Failure::Login));
        // Force a failure after order and event insertion, solely inside CI.
        a.batch_execute("ALTER TABLE dp.xtl_order_outbox ADD CONSTRAINT reject_new_test_events CHECK(event_type <> 'order_registered') NOT VALID").await.unwrap();
        let mut failed=raw();failed.request_id="00000003-0000-4000-8000-000000000001".into();failed.phone=Some("51999999998".into());
        assert!(register(&mut a,failed,None,&areas).await.is_err());
        let row=a.query_one("SELECT (SELECT count(*) FROM dp.orders) AS orders,(SELECT count(*) FROM dp.order_events) AS events,(SELECT count(*) FROM dp.customers) AS customers,(SELECT count(*) FROM dp.xtl_order_outbox) AS notifications",&[]).await.unwrap();
        for key in ["orders","events","customers","notifications"]{assert_eq!(row.get::<_,i64>(key),1);}
        // Remove the test-only fault injection before exercising normal notification updates.
        a.batch_execute("ALTER TABLE dp.xtl_order_outbox DROP CONSTRAINT reject_new_test_events").await.unwrap();
        println!("PASS concurrent replay, price, closed store, auth required, atomic rollback");
        a.batch_execute("SET ROLE xtl_notify_access").await.unwrap();
        b.batch_execute("SET ROLE xtl_notify_access").await.unwrap();
        let (one,two)=tokio::join!(
            a.query_opt("SELECT request_id::text FROM xtl_notify.claim_order()",&[]),
            b.query_opt("SELECT request_id::text FROM xtl_notify.claim_order()",&[])
        );
        let one=one.unwrap();let two=two.unwrap();
        assert_ne!(one.is_some(),two.is_some());
        let id:String=one.or(two).unwrap().get(0);
        assert!(a.query_one("SELECT xtl_notify.finish_order($1::text::uuid,'uncertain')",&[&id]).await.unwrap().get::<_,bool>(0));
        assert!(!b.query_one("SELECT xtl_notify.finish_order($1::text::uuid,'sent')",&[&id]).await.unwrap().get::<_,bool>(0));
        assert!(a.query_opt("SELECT * FROM xtl_notify.claim_order()",&[]).await.unwrap().is_none());
        a.batch_execute("RESET ROLE").await.unwrap();
        b.batch_execute("RESET ROLE").await.unwrap();
        let row=a.query_one("SELECT o.telegram_state,q.state,q.attempts FROM dp.orders o JOIN dp.xtl_order_outbox q USING(request_id)",&[]).await.unwrap();
        assert_eq!(row.get::<_,String>(0),"uncertain");assert_eq!(row.get::<_,String>(1),"uncertain");assert_eq!(row.get::<_,i32>(2),1);
        println!("PASS atomic notification claim, no retry after uncertainty, consistent order state");

    }

}
