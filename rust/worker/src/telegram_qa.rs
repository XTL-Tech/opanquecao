use serde_json::{json,Value};
use worker::{Env,Headers,Method,Response};
const SAFE:i64=9_007_199_254_740_991;
struct Click<'a>{id:&'a str,action:&'a str,mid:i64,sender:i64,callback:&'a str}
fn parse(data:&Value,chat:i64,bot:i64)->Option<Click<'_>>{
    if !(-SAFE..=-1).contains(&chat)||!(1..=SAFE).contains(&bot)||data.get("message").is_some(){return None;}
    let q=data.get("callback_query")?;let m=&q["message"];
    if q["from"]["is_bot"]!=false||m["from"]["is_bot"]!=true||m["from"]["id"].as_i64()!=Some(bot)||
        m["chat"]["id"].as_i64()!=Some(chat)||!matches!(m["chat"]["type"].as_str(),Some("group"|"supergroup")){return None;}
    let mid=m["message_id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
    let sender=q["from"]["id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
    let callback=q["id"].as_str().filter(|x|(1..=128).contains(&x.len()))?;
    let (action,id)=q["data"].as_str()?.strip_prefix("qa:")?.split_once(':')?;
    if !opanquecao_core::commerce::request_id(id)||!matches!(action,"accept"|"reject"|"prepare"|"ready"|"dispatch"|"deliver"|"refresh"){return None;}
    Some(Click{id,action,mid,sender,callback})
}
fn ref_code(id:&str)->Option<String>{
    opanquecao_core::commerce::request_id(id).then(||format!("QA-{}",id[..8].to_ascii_uppercase()))
}
fn render(id:&str,state:&str)->Option<Value>{
    let label=match state{"awaiting_acceptance"=>"⏳ Aguardando decisão","accepted"=>"✅ Aceito","preparing"=>"👨‍🍳 Em preparo",
        "completed"=>"🍽️ Pronto","out_for_delivery"=>"🛵 Saiu para entrega","delivered"=>"🏁 Concluído","cancelled"=>"❌ Negado",_=>return None};
    let b=|text:&str,action:&str|json!({"text":text,"callback_data":format!("qa:{action}:{id}")});
    let mut rows=match state{
        "awaiting_acceptance"=>vec![json!([b("Aceitar teste","accept"),b("Negar teste","reject")])],
        "accepted"=>vec![json!([b("Em preparo","prepare"),b("Pronto","ready")])],
        "preparing"=>vec![json!([b("Pronto","ready")])],
        "completed"=>vec![json!([b("Saiu para entrega","dispatch")])],
        "out_for_delivery"=>vec![json!([b("Concluir teste","deliver")])],_=>vec![]
    };
    rows.push(json!([b("Atualizar teste","refresh")]));
    Some(json!({"text":format!("🧪 HOMOLOGAÇÃO — {label}\nNÃO PRODUZIR · NÃO COBRAR · NÃO ENTREGAR\n\n{}\nCLIENTE FICTÍCIO\n1 × Panqueca de demonstração M\nComplemento de teste\nEntrega fictícia · Nova Hartz\nPagamento simulado — sem cobrança",ref_code(id)?),
        "reply_markup":{"inline_keyboard":rows},"link_preview_options":{"is_disabled":true}}))
}
fn enabled(env:&Env)->bool{
    ["XTL_TELEGRAM_ENABLED","XTL_TELEGRAM_CALLBACK_SANDBOX","XTL_TELEGRAM_PAIRING_SANDBOX","XTL_TELEGRAM_QA_SANDBOX"].iter().all(|k|env.var(k).is_ok_and(|v|v.to_string()=="true"))
}
async fn provider(token:&str,method:&str,payload:Value)->Option<Value>{
    if !matches!(method,"sendMessage"|"editMessageText"|"answerCallbackQuery"|"deleteMessage"){return None;}
    let headers=Headers::new();headers.set("content-type","application/json").ok()?;
    let (data,_)=super::checkout_identity::exchange(&format!("https://api.telegram.org/bot{token}/{method}"),Method::Post,headers,Some(payload)).await.ok()?;
    if data["ok"]!=true{return None;}data.get("result").cloned()
}
fn error(status:u16,msg:&str)->worker::Result<Response>{super::reads::reply(status,json!({"error":msg}))}
pub(super) async fn launch(env:&Env,actor:&str,email:&str,token:&str)->worker::Result<Response>{
    if !enabled(env){return error(503,"Teste indisponível neste ambiente.");}
    let Some(chat)=env.secret("TELEGRAM_CHAT_ID").ok().and_then(|s|s.to_string().parse::<i64>().ok()).filter(|n|(-SAFE..=-1).contains(n))else{return error(503,"Grupo de teste indisponível.");};
    let Ok(db)=super::postgres::connect(env,"XTL_TELEGRAM_QA_DATABASE_URL").await else{return error(503,"Teste indisponível.");};
    let Ok(row)=db.query_one("SELECT xtl_tg_qa.reserve($1,$2,$3)",&[&actor,&email,&chat]).await else{return error(503,"Teste indisponível.");};
    let Ok(r)=row.try_get::<_,Value>(0)else{return error(503,"Teste indisponível.");};
    match r["status"].as_u64(){Some(403)=>return error(403,"Vincule uma conta de gestor antes do teste."),Some(409)=>return error(409,"Teste já solicitado neste intervalo."),Some(201)=>{},_=>return error(503,"Teste indisponível.")}
    let Some(id)=r["id"].as_str()else{return error(503,"Reserva não confirmada.");};
    let Some(mut payload)=render(id,"awaiting_acceptance")else{return error(503,"Reserva não confirmada.");};
    payload["chat_id"]=json!(chat);payload["protect_content"]=json!(true);
    let result=provider(token,"sendMessage",payload).await;
    let message=result.as_ref().filter(|v|v["chat"]["id"].as_i64()==Some(chat))
        .and_then(|v|v["message_id"].as_i64()).filter(|n|(1..=SAFE).contains(n));
    let state=if message.is_some(){"sent"}else{"uncertain"};
    let recorded=db.query_one("SELECT xtl_tg_qa.finish($1::text::uuid,$2,$3,$4)",&[&id,&chat,&state,&message]).await
        .is_ok_and(|r|r.try_get::<_,bool>(0).unwrap_or(false));
    if !recorded||message.is_none(){return error(503,"Envio não confirmado. Confira o grupo antes de repetir.");}
    let image=match message{Some(mid)=>super::telegram_coupon::supplement(env,token,chat,mid,id).await,None=>false};
    super::reads::reply(200,json!({"id":id,"reference":ref_code(id),"messageConfirmed":true,"imageConfirmed":image}))
}
fn deletion_confirmed(value:Option<&Value>)->bool{value==Some(&json!(true))}
pub(super) async fn cleanup(env:&Env,actor:&str,email:&str,token:&str)->worker::Result<Response>{
    if !enabled(env)||!env.var("XTL_TELEGRAM_QA_CLEANUP_SANDBOX").is_ok_and(|v|v.to_string()=="true"){return error(503,"Limpeza indisponível neste ambiente.");}
    let Some(chat)=env.secret("TELEGRAM_CHAT_ID").ok().and_then(|s|s.to_string().parse::<i64>().ok()).filter(|n|(-SAFE..=-1).contains(n))else{return error(503,"Grupo de teste indisponível.");};
    let Ok(db)=super::postgres::connect(env,"XTL_TELEGRAM_QA_CLEANUP_DATABASE_URL").await else{return error(503,"Limpeza indisponível.");};
    let Ok(row)=db.query_one("SELECT xtl_qa_cleanup.reserve($1,$2,$3)",&[&actor,&email,&chat]).await else{return error(503,"Limpeza indisponível.");};
    let Ok(r)=row.try_get::<_,Value>(0)else{return error(503,"Limpeza indisponível.");};
    if r["status"]==403{return error(403,"Vincule uma conta de gestor antes da limpeza.");}
    let Some(claims)=r["claims"].as_array().filter(|v|v.len()<=10)else{return error(503,"Reserva não confirmada.");};
    let mut valid=Vec::with_capacity(claims.len());
    for claim in claims{
        let Some(id)=claim["removal_id"].as_str().filter(|s|opanquecao_core::commerce::request_id(s))else{return error(503,"Reserva não confirmada.");};
        let Some(mid)=claim["message_id"].as_i64().filter(|n|(1..=SAFE).contains(n))else{return error(503,"Reserva não confirmada.");};
        valid.push((id,mid));
    }
    use futures_util::{stream,StreamExt};
    let results=stream::iter(valid.into_iter().map(|(id,mid)|{
        let db=&db;
        async move{
            let confirmation=provider(token,"deleteMessage",json!({"chat_id":chat,"message_id":mid})).await;
            let deleted=deletion_confirmed(confirmation.as_ref());
            let state=if deleted{"removed"}else{"uncertain"};
            let recorded=db.query_one("SELECT xtl_qa_cleanup.finish($1::text::uuid,$2,$3,$4)",&[&id,&chat,&mid,&state]).await
                .is_ok_and(|r|r.try_get::<_,bool>(0).unwrap_or(false));
            deleted&&recorded
        }
    })).buffer_unordered(3).collect::<Vec<_>>().await;
    let removed=results.iter().filter(|v|**v).count();
    let uncertain=results.len()-removed;
    super::reads::reply(if uncertain==0{200}else{503},json!({"removed":removed,"uncertain":uncertain}))
}
pub(super) async fn callback(env:&Env,data:&Value,chat:i64,token:&str)->std::result::Result<bool,u16>{
    if !enabled(env){return Ok(false);}
    let bot=token.split_once(':').and_then(|(n,_)|n.parse::<i64>().ok()).ok_or(503u16)?;
    let Some(q)=parse(data,chat,bot)else{return Ok(false);};
    let db=super::postgres::connect(env,"XTL_TELEGRAM_QA_DATABASE_URL").await.map_err(|_|503u16)?;
    let r:Value=db.query_one("SELECT xtl_tg_qa.step($1::text::uuid,$2,$3,$4,$5)",&[&q.id,&chat,&q.mid,&q.sender,&q.action])
        .await.map_err(|_|503u16)?.try_get(0).map_err(|_|503u16)?;
    if r["status"]!=200 {
        let _=provider(token,"answerCallbackQuery",json!({"callback_query_id":q.callback,"text":"Teste não autorizado ou expirado.","show_alert":true})).await;
        return Ok(true);
    }
    let mut payload=render(q.id,r["state"].as_str().ok_or(503u16)?).ok_or(503u16)?;
    payload["chat_id"]=json!(chat);payload["message_id"]=json!(q.mid);
    let result=provider(token,"editMessageText",payload).await;
    if !result.as_ref().is_some_and(|v|v["chat"]["id"].as_i64()==Some(chat)&&v["message_id"].as_i64()==Some(q.mid)){
        worker::console_warn!("telegram_qa_edit_unconfirmed");
    }
    let text=if r["applied"]==true{"TESTE: etapa registrada."}else{"TESTE: estado atual consultado."};
    let _=provider(token,"answerCallbackQuery",json!({"callback_query_id":q.callback,"text":text,"show_alert":true})).await;
    Ok(true)
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn qa_coupon_explicitly_synthetic_and_state_specific(){
        let id="a1234567-1111-4111-8111-111111111111";
        let v=render(id,"awaiting_acceptance").unwrap();
        let text=v["text"].as_str().unwrap();assert!(text.contains("NÃO PRODUZIR"));assert!(text.contains("NÃO COBRAR"));assert!(text.contains("NÃO ENTREGAR"));
        assert!(v.to_string().contains("qa:accept:"));assert!(!v.to_string().contains("pay_pix"));
        let ready=render(id,"completed").unwrap();assert!(ready.to_string().contains("qa:dispatch:"));assert!(!ready.to_string().contains("qa:accept:"));
        assert!(render(id,"unknown").is_none());assert!(render("bad","accepted").is_none());
    }
    #[test]
    fn qa_click_is_bound_to_configured_group_and_bot_message(){
        let q=json!({"callback_query":{"id":"fixture","from":{"id":123,"is_bot":false},"message":{"message_id":42,"chat":{"id":-1001234567890i64,"type":"supergroup"},"from":{"id":1,"is_bot":true}},"data":"qa:accept:a1234567-1111-4111-8111-111111111111"}});
        let p=parse(&q,-1001234567890,1).unwrap();assert_eq!(p.mid,42);assert_eq!(p.sender,123);assert_eq!(p.action,"accept");
        assert!(parse(&q,-1001234567891,1).is_none());assert!(parse(&q,-1001234567890,2).is_none());
        let mut bad=q;bad["callback_query"]["data"]=json!("qa:pay_pix:a1234567-1111-4111-8111-111111111111");assert!(parse(&bad,-1001234567890,1).is_none());
    }
}

#[cfg(test)]
mod cleanup_tests{
    use super::*;
    #[test]
    fn deletion_receipt_is_exact_boolean(){
        assert!(deletion_confirmed(Some(&json!(true))));
        assert!(!deletion_confirmed(Some(&json!({"ok":true}))));
        assert!(!deletion_confirmed(Some(&json!("true"))));
        assert!(!deletion_confirmed(None));
    }
}
