use serde_json::{json,Value};
use worker::{Env,Method,Request,Response,Headers};
const SAFE:i64=9_007_199_254_740_991;
struct Callback<'a>{
    request_id:&'a str,action:&'a str,sender:i64,message:i64,callback_id:&'a str
}
fn parse(q:&Value,expected_chat:i64,expected_bot:i64)->Option<Callback<'_>>{
    if !(-SAFE..=-1).contains(&expected_chat) || !(1..=SAFE).contains(&expected_bot) || q.get("message").is_some(){return None;}
    let q=q.get("callback_query")?;
    let id=q["id"].as_str().filter(|x|(1..=128).contains(&x.len()))?;
    let from=&q["from"];let msg=&q["message"];
    if from["is_bot"]!=false || msg["from"]["is_bot"]!=true || msg["from"]["id"].as_i64()!=Some(expected_bot) || !matches!(msg["chat"]["type"].as_str(),Some("group"|"supergroup")) ||
        msg["chat"]["id"].as_i64()!=Some(expected_chat) {return None;}
    let sender=from["id"].as_i64().filter(|x|(1..=SAFE).contains(x))?;
    let message=msg["message_id"].as_i64().filter(|x|(1..=SAFE).contains(x))?;
    let raw=q["data"].as_str().filter(|s|s.len()<=64)?;
    let (action,request_id)=raw.split_once(':')?;
    if !matches!(action,"accept"|"reject"|"prepare"|"ready"|"dispatch"|"finish"|"deliver"|"pix_confirm"|
        "pay_cash"|"pay_pix"|"pay_credit"|"pay_debit"|"pay_other"|"refresh") ||
        !opanquecao_core::commerce::request_id(request_id) {return None;}
    Some(Callback{request_id,action,sender,message,callback_id:id})
}
fn token_matches(expected:&str,provided:&str)->bool{
    use hmac::{Hmac,KeyInit,Mac};
    if !(32..=256).contains(&expected.len())||provided.len()>256||provided.is_empty() ||
        !expected.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)) {return false;}
    let Ok(mut known)=Hmac::<sha2_new::Sha256>::new_from_slice(expected.as_bytes()) else{return false;};
    let mut candidate=known.clone();
    known.update(expected.as_bytes());candidate.update(provided.as_bytes());
    candidate.verify_slice(&known.finalize().into_bytes()).is_ok()
}
async fn answer(endpoint:&str,callback_id:&str,message:&str){
    let headers=Headers::new();
    if headers.set("content-type","application/json").is_ok(){
        // Best effort after the committed decision; never retry the state mutation
        // merely because the client-facing callback answer was not confirmed.
        let _=super::checkout_identity::exchange(endpoint,Method::Post,headers,
            Some(json!({"callback_query_id":callback_id,"text":message,"show_alert":true}))).await;
    }
}
async fn refresh_message(db:&tokio_postgres::Client,token:&str,chat:i64,command:&Callback<'_>)->Option<()>{
    let order:Option<Value>=db.query_one("SELECT xtl_telegram.order_message($1::text::uuid,$2,$3)",
        &[&command.request_id,&chat,&command.message]).await.ok()?.try_get(0).ok()?;
    let mut payload=super::telegram_render::render(chat,&order?)?;
    payload["message_id"]=json!(command.message);
    let headers=Headers::new();
    headers.set("content-type","application/json").ok()?;
    let (result,_)=super::checkout_identity::exchange(&format!("https://api.telegram.org/bot{token}/editMessageText"),Method::Post,headers,Some(payload)).await.ok()?;
    if result["ok"]!=true || result["result"]["chat"]["id"].as_i64()!=Some(chat) ||
        result["result"]["message_id"].as_i64()!=Some(command.message){return None;}
    Some(())
}
async fn process(mut req:Request,env:&Env)->std::result::Result<(),u16>{
    let enabled=|k|env.var(k).is_ok_and(|v|v.to_string()=="true");
    if !enabled("XTL_TELEGRAM_CALLBACK_SANDBOX") || !enabled("XTL_TELEGRAM_ENABLED") {
        return Err(503);
    }
    let test_only=enabled("XTL_HML_TELEGRAM_TEST");
    if test_only&&!super::panel_reads::telegram_hml_allowed(env){return Err(503);}
    if req.method()!=Method::Post {return Err(405);}
    let origin=env.var("XTL_PUBLIC_ORIGIN").map_err(|_|503u16)?.to_string();
    let url=req.url().map_err(|_|400u16)?;
    if url.scheme()!="https" || url.origin().ascii_serialization()!=origin || url.query().is_some(){return Err(403);}
    let secret=env.secret("XTL_TELEGRAM_CALLBACK_SECRET").map_err(|_|503u16)?.to_string();
    let supplied=req.headers().get("x-telegram-bot-api-secret-token").map_err(|_|400u16)?.unwrap_or_default();
    if !token_matches(&secret,&supplied){return Err(403);}
    let content=req.headers().get("content-type").map_err(|_|400u16)?.unwrap_or_default();
    if !content.split(';').next().is_some_and(|s|s.trim().eq_ignore_ascii_case("application/json")){return Err(415);}
    let chat=env.secret("TELEGRAM_CHAT_ID").map_err(|_|503u16)?.to_string().parse::<i64>().map_err(|_|503u16)?;
    if !(-SAFE..=-1).contains(&chat){return Err(503);}
    let token=env.secret("TELEGRAM_BOT_TOKEN").map_err(|_|503u16)?.to_string();
    let (id,key)=token.split_once(':').ok_or(503u16)?;
    if id.is_empty() || !id.bytes().all(|b|b.is_ascii_digit()) || !(30..=100).contains(&key.len()) ||
        !key.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)){return Err(503);}
    let data=super::reads::bounded(req.stream().map_err(|_|400u16)?,262144).await.ok_or(400u16)?;
    if super::telegram_qa::callback(env,&data,chat,&token).await?{return Ok(());}
    // A dedicated test receiver has no route to real order handlers.
    if test_only {let _=super::telegram_pairing::redeem(env,&data,&token).await?;return Ok(());}
    if super::telegram_panel::process(env,&data,chat,&token).await?{return Ok(());}
    if data.get("message").is_some() && data.get("callback_query").is_none(){
        if super::telegram_pairing::redeem(env,&data,&token).await?{return Ok(());}
        return super::telegram_group::process(env,&data,chat,&token).await;
    }
    let bot=id.parse::<i64>().ok().filter(|n|(1..=SAFE).contains(n)).ok_or(503u16)?;
    let Some(command)=parse(&data,chat,bot) else{return Ok(());};
    let db=super::postgres::connect(env,"XTL_TELEGRAM_CALLBACK_DATABASE_URL").await.map_err(|_|503u16)?;
    let result:Value=db.query_one("SELECT xtl_telegram.order_action($1::text::uuid,$2,$3,$4,$5)",
        &[&command.request_id,&chat,&command.message,&command.sender,&command.action]).await.map_err(|_|503u16)?.try_get(0).map_err(|_|503u16)?;
    let text=match (result["status"].as_u64(),result["applied"].as_bool(),command.action){
        (Some(200),Some(false),"refresh")=>"Status consultado.",
        (Some(200),Some(true),"accept")=>"Pedido aceito. Confira as condições de pagamento antes de preparar.",
        (Some(200),Some(true),"reject")=>"Pedido rejeitado.",
        (Some(200),Some(true),"pix_confirm"|"pay_cash"|"pay_pix"|"pay_credit"|"pay_debit"|"pay_other")=>"Pagamento registrado como recebido pelo operador.",
        (Some(200),Some(true),_)=>"Etapa registrada.",
        (Some(409),_,_)=>"Etapa indisponível. Consulte o painel e o pagamento.",
        (Some(403),_,_)=>"Operação não autorizada.",
        _=>return Err(503)
    };
    answer(&format!("https://api.telegram.org/bot{token}/answerCallbackQuery"),command.callback_id,text).await;
    // Read the authoritative order again after commit; never rewrite it from
    // caller-supplied message text or stale callback data. Edits are best effort.
    if enabled("XTL_TELEGRAM_DETAIL_SANDBOX") && matches!(result["status"].as_u64(),Some(200|409)) &&
        refresh_message(&db,&token,chat,&command).await.is_none(){
        worker::console_warn!("telegram_message_refresh_unconfirmed");
    }
    Ok(())
}
pub(super) async fn response(req:Request,env:&Env)->worker::Result<Response>{
    let status=process(req,env).await.map(|_|200).unwrap_or_else(|code|code);
    super::reads::reply(status,json!({"ok":status==200}))
}


#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn callback()->Value {
        json!({"callback_query":{"id":"fixture-callback","from":{"id":1234,"is_bot":false},
          "message":{"message_id":22,"chat":{"id":-1001234567890i64,"type":"supergroup"},"from":{"id":1,"is_bot":true}},
          "data":"accept:aaaaaaaa-1111-4111-8111-111111111111"}})
    }
    #[test]
    fn secret_is_required_and_compared_exactly(){
        assert!(!token_matches("short","short"));
        assert!(token_matches(&"a".repeat(40),&"a".repeat(40)));
        assert!(!token_matches(&"a".repeat(40),&"A".repeat(40)));
        assert!(!token_matches(&"a".repeat(40),&"a".repeat(39)));
    }
    #[test]
    fn order_callbacks_are_bound_to_expected_chat_and_human_sender() {
        let q=callback();
        let p=parse(&q,-1001234567890,1).unwrap();
        assert_eq!(p.request_id,"aaaaaaaa-1111-4111-8111-111111111111");
        assert_eq!(p.action,"accept");
        assert_eq!(p.sender,1234);
        assert_eq!(p.message,22);
        assert_eq!(p.callback_id,"fixture-callback");
        assert!(parse(&q,-1001234567891,1).is_none());
        let mut bad=q.clone();bad["callback_query"]["from"]["is_bot"]=json!(true);assert!(parse(&bad,-1001234567890,1).is_none());
        bad=q.clone();bad["callback_query"]["message"]["chat"]["type"]=json!("private");assert!(parse(&bad,-1001234567890,1).is_none());
        bad=q.clone();bad["callback_query"]["message"]["message_id"]=json!(0);assert!(parse(&bad,-1001234567890,1).is_none());
        bad=q.clone();bad["message"]=json!({});assert!(parse(&bad,-1001234567890,1).is_none());
    }
    #[test]
    fn callback_rejects_non_bot_message() {
        let mut q=callback();
        q["callback_query"]["message"]["from"]["is_bot"]=json!(false);
        assert!(parse(&q,-1001234567890,1).is_none());
        q["callback_query"]["message"]["from"]["is_bot"]=json!(true);
        assert!(parse(&q,-1001234567890,2).is_none());
    }
    #[test]
    fn unknown_actions_wrong_uuid_and_unbounded_callbacks_are_not_order_commands() {
        for action in ["bo:foo","qa:foo","delete:aaaaaaaa-1111-4111-8111-111111111111",
                       "accept:aaaaaaaa-1111-1111-8111-111111111111","accept:bad"] {
            let mut q=callback();q["callback_query"]["data"]=json!(action);assert!(parse(&q,-1001234567890,1).is_none());
        }
        let mut q=callback();q["callback_query"]["id"]=json!("x".repeat(129));assert!(parse(&q,-1001234567890,1).is_none());
    }
}
