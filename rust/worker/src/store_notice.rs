use serde_json::{json,Value};
use opanquecao_core::commerce::{store_status,StoreClock};
use worker::{Env,Headers,Method};
struct Observation{open:bool,minute:u16,epoch_ms:i64,revision:i32}
fn observe(v:&Value)->Option<Observation>{
    let date=v["date"].as_str()?;
    if date.len()!=10||chrono::NaiveDate::parse_from_str(date,"%Y-%m-%d").is_err(){return None;}
    let weekday=u8::try_from(v["weekday"].as_u64()?).ok()?;
    let minute=u16::try_from(v["minute"].as_u64()?).ok()?;
    if weekday>6||minute>=1440{return None;}
    let epoch_ms=v["epoch_ms"].as_i64().filter(|n|*n>0)?;
    let revision=i32::try_from(v["revision"].as_i64()?).ok().filter(|n|*n>0)?;
    let until=if v["override_ms"].is_null(){None}else{Some(v["override_ms"].as_i64()?)};
    let status=store_status(&v["config"],Some(StoreClock{date,weekday,minute,epoch_ms}),until);
    if !matches!(status.reason,"emergency_closed"|"manual_open"|"manual_closed"|"scheduled_open"|"scheduled_closed"|"exception_open"|"exception_closed"){return None;}
    Some(Observation{open:status.open,minute,epoch_ms,revision})
}
pub(super) fn current_open(v:&Value)->Option<bool>{observe(v).map(|s|s.open)}
fn message(open:bool,minute:u16)->Option<String>{
    if minute>=1440{return None;}
    let time=format!("{:02}:{:02}",minute/60,minute%60);
    Some(if open{format!("🟢 Panquecão aberto · {time}\nJá estamos aceitando pedidos.")}else{format!("🔴 Panquecão fechado · {time}\nNovos pedidos encerrados.")})
}
struct Target{chat:i64,endpoint:String}
impl Target{
    fn configured(env:&Env)->Option<Self>{
        let chat=env.secret("XTL_STORE_NOTICE_CHAT_ID").ok()?.to_string().parse::<i64>().ok()?;
        if !(-9_007_199_254_740_991..=-1).contains(&chat){return None;}
        let token=env.secret("XTL_STORE_NOTICE_BOT_TOKEN").ok()?.to_string();
        let (id,key)=token.split_once(':')?;
        if id.is_empty()||!id.bytes().all(|b|b.is_ascii_digit())||!(30..=100).contains(&key.len())||
            !key.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)){return None;}
        Some(Self{chat,endpoint:format!("https://api.telegram.org/bot{token}/sendMessage")})
    }
    async fn send(&self,text:&str)->Option<i64>{
        let headers=Headers::new();headers.set("content-type","application/json").ok()?;
        let (res,_)=super::checkout_identity::exchange(&self.endpoint,Method::Post,headers,
            Some(json!({"chat_id":self.chat,"text":format!("🧪 TESTE\n{text}")}))).await.ok()?;
        if res["ok"]!=true||res["result"]["chat"]["id"].as_i64()!=Some(self.chat){return None;}
        res["result"]["message_id"].as_i64().filter(|id|(1..=9_007_199_254_740_991).contains(id))
    }
}
fn unavailable()->worker::Error{worker::Error::RustError("Store notice requires reconciliation".into())}
async fn finish(db:&tokio_postgres::Client,id:i64,state:&str,receipt:Option<i64>)->worker::Result<()>{
    let recorded:bool=db.query_one("SELECT xtl_notice.finish($1,$2,$3)",&[&id,&state,&receipt])
        .await.map_err(|_|unavailable())?.try_get(0).map_err(|_|unavailable())?;
    if !recorded{return Err(unavailable());}Ok(())
}
pub(super) async fn process(env:&Env)->worker::Result<()>{
    let enabled=|k|env.var(k).is_ok_and(|v|v.to_string()=="true");
    if !enabled("XTL_STORE_NOTICE_ENABLED")||!enabled("XTL_STORE_NOTICE_SANDBOX")||!enabled("XTL_TELEGRAM_ENABLED")||
        !env.var("XTL_CRON_OWNER").is_ok_and(|v|v.to_string()=="cloudflare"){return Err(unavailable());}
    let target=Target::configured(env).ok_or_else(unavailable)?;
    let mut db=super::postgres::connect(env,"XTL_STORE_NOTICE_DATABASE_URL").await?;
    let tx=db.transaction().await.map_err(|_|unavailable())?;
    tx.batch_execute("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s';").await.map_err(|_|unavailable())?;
    let data:Option<Value>=tx.query_one("SELECT xtl_notice.snapshot()",&[]).await.map_err(|_|unavailable())?.try_get(0).map_err(|_|unavailable())?;
    let state=observe(&data.ok_or_else(unavailable)?).ok_or_else(unavailable)?;
    let claim:Option<i64>=tx.query_one("SELECT xtl_notice.claim($1,$2,$3)",&[&state.open,&state.revision,&state.epoch_ms])
        .await.map_err(|_|unavailable())?.try_get(0).map_err(|_|unavailable())?;
    tx.commit().await.map_err(|_|unavailable())?;
    let Some(id)=claim else{return Ok(());};
    // The state may have changed after committing the claim. Recheck the source;
    // no send has occurred yet, so a mismatch/unknown can safely revert it.
    let recheck=async{
        let row=db.query_one("SELECT xtl_notice.snapshot()",&[]).await.ok()?;
        let data:Option<Value>=row.try_get(0).ok()?;
        observe(&data?)
    }.await;
    let Some(actual)=recheck else {
        finish(&db,id,"skipped",None).await?;
        return Err(unavailable());
    };
    if actual.open!=state.open{finish(&db,id,"skipped",None).await?;return Ok(());}
    let text=message(actual.open,actual.minute).ok_or_else(unavailable)?;
    let receipt=target.send(&text).await;
    // Never retry a message that may already have reached Telegram.
    finish(&db,id,if receipt.is_some(){"sent"}else{"uncertain"},receipt).await?;
    if receipt.is_none(){return Err(unavailable());}
    Ok(())
}

#[cfg(test)]
mod tests {
    use super::*;
    fn snapshot()->Value{
        json!({"config":{"time_zone":"America/Sao_Paulo","accepting_orders":true,"enforce_opening_hours":true,
            "weekly_schedule":{"0":[],"1":[],"2":[],"3":[],"4":[],"5":[{"start":"18:00","end":"23:00"}],"6":[]},
            "holiday_exceptions":{},"manual_state":"auto"},
            "date":"2027-01-01","weekday":5,"minute":1080,"epoch_ms":1798837200000i64,"override_ms":null,"revision":1})
    }
    #[test]
    fn clock_and_known_state_use_authoritative_config(){
        let s=snapshot();assert_eq!(observe(&s).unwrap().open,true);
        let mut closed=s.clone();closed["minute"]=json!(1380);assert!(!observe(&closed).unwrap().open);
        let mut unknown=s.clone();unknown["config"]["time_zone"]=json!("Wrong");assert!(observe(&unknown).is_none());
        unknown=s.clone();unknown["weekday"]=json!(9);assert!(observe(&unknown).is_none());
        unknown=s.clone();unknown["config"]["weekly_schedule"]=json!(null);assert!(observe(&unknown).is_none());
    }
    #[test]
    fn notice_uses_database_minute_and_clear_state(){
        assert_eq!(message(true,1080).as_deref(),Some("🟢 Panquecão aberto · 18:00\nJá estamos aceitando pedidos."));
        assert_eq!(message(false,1380).as_deref(),Some("🔴 Panquecão fechado · 23:00\nNovos pedidos encerrados."));
        assert!(message(false,1440).is_none());
    }
}
