use serde_json::{json,Value};
use base64::{Engine,engine::general_purpose::URL_SAFE_NO_PAD};
use sha2::{Digest,Sha256};
use worker::{Env,Headers,Method,Request,Response};
const SAFE:i64=9_007_199_254_740_991;
fn valid_code(code:&str)->bool {code.len()==43&&code.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b))}
fn generate()->Option<String>{let mut random=[0u8;32];getrandom::fill(&mut random).ok()?;Some(URL_SAFE_NO_PAD.encode(random))}
fn hash(code:&str)->String {format!("{:x}",Sha256::digest(code.as_bytes()))}
fn parse(data:&Value)->Option<(i64,&str)>{
    if data.get("callback_query").is_some(){return None;}
    let m=data.get("message")?;
    if m["chat"]["type"]!="private"||m["from"]["is_bot"]!=false||m.get("sender_chat").is_some(){return None;}
    let id=m["from"]["id"].as_i64().filter(|id|(1..=SAFE).contains(id))?;
    if m["chat"]["id"].as_i64()!=Some(id){return None;}
    let code=m["text"].as_str()?.strip_prefix("/start ").filter(|c|valid_code(c))?;
    Some((id,code))
}
fn enabled(env:&Env)->bool{
    ["XTL_TELEGRAM_ENABLED","XTL_TELEGRAM_CALLBACK_SANDBOX","XTL_TELEGRAM_PAIRING_SANDBOX"].iter()
    .all(|k|env.var(k).is_ok_and(|v|v.to_string()=="true"))
}
fn token(env:&Env)->Option<String>{
    let token=env.secret("TELEGRAM_BOT_TOKEN").ok()?.to_string();
    let (id,key)=token.split_once(':')?;
    if id.is_empty()||!id.bytes().all(|b|b.is_ascii_digit())||!(30..=100).contains(&key.len())||
        !key.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)){return None;}
    Some(token)
}
async fn provider(token:&str,method:&str,payload:Value)->Option<Value>{
    if !matches!(method,"getWebhookInfo"|"getMe"|"getChat"|"getChatMemberCount"|"setWebhook"|"sendMessage"){return None;}
    let headers=Headers::new();headers.set("content-type","application/json").ok()?;
    let (data,_)=super::checkout_identity::exchange(&format!("https://api.telegram.org/bot{token}/{method}"),Method::Post,headers,Some(payload)).await.ok()?;
    if data["ok"]!=true{return None;}data.get("result").cloned()
}
fn hml_provider_identity(bot:&Value,chat:&Value,count:&Value,bot_id:i64,username:&str,chat_id:i64,title:&str)->bool{
    bot["id"].as_i64()==Some(bot_id)&&bot["is_bot"]==true&&bot["username"].as_str()==Some(username)
        &&chat["id"].as_i64()==Some(chat_id)&&matches!(chat["type"].as_str(),Some("group"|"supergroup"))
        &&chat["title"].as_str()==Some(title)&&chat["username"].is_null()
        &&chat["active_usernames"].as_array().is_none_or(|v|v.is_empty())&&count.as_i64()==Some(2)
}
async fn hml_provider_confirmed(env:&Env,token:&str)->bool {
    let Some(bot_id)=env.var("XTL_HML_TELEGRAM_BOT_ID").ok().and_then(|v|v.to_string().parse::<i64>().ok())else{return false;};
    let Some(chat_id)=env.var("XTL_HML_TELEGRAM_CHAT_ID").ok().and_then(|v|v.to_string().parse::<i64>().ok())else{return false;};
    let Some(username)=env.var("XTL_HML_TELEGRAM_BOT_USERNAME").ok().map(|v|v.to_string())else{return false;};
    let Some(title)=env.var("XTL_HML_TELEGRAM_GROUP_TITLE").ok().map(|v|v.to_string())else{return false;};
    let Some(bot)=provider(token,"getMe",json!({})).await else{return false;};
    let Some(chat)=provider(token,"getChat",json!({"chat_id":chat_id})).await else{return false;};
    let Some(count)=provider(token,"getChatMemberCount",json!({"chat_id":chat_id})).await else{return false;};
    hml_provider_identity(&bot,&chat,&count,bot_id,&username,chat_id,&title)
}
fn failure(code:u16,msg:&str)->worker::Result<Response>{super::reads::reply(code,json!({"error":msg}))}
pub(super) async fn response(mut req:Request,env:&Env)->worker::Result<Response>{
    if !enabled(env)|| (env.var("XTL_HML_TELEGRAM_TEST").is_ok_and(|v|v.to_string()=="true")&&!super::panel_reads::telegram_hml_allowed(env)){return failure(503,"Integração temporariamente indisponível.");}
    let Some(site)=super::panel_reads::origin(&req,env)else{return failure(403,"Origem inválida.");};
    let actor=match super::panel_reads::actor(&req,env,&site).await?{Ok(a)=>a,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return failure(403,"Acesso restrito.");}
    let (Some(id),Some(email))=(actor["id"].as_str(),actor["email"].as_str())else{return failure(403,"Acesso restrito.");};
    let Some(token)=token(env)else{return failure(503,"Integração temporariamente indisponível.");};
    if env.var("XTL_HML_TELEGRAM_TEST").is_ok_and(|v|v.to_string()=="true")&&!hml_provider_confirmed(env,&token).await{return failure(503,"Bot ou grupo de homologação não confirmado.");}
    let Ok(db)=super::postgres::connect(env,"XTL_TELEGRAM_PAIR_DATABASE_URL").await else{return failure(503,"Integração temporariamente indisponível.");};
    let Ok(row)=db.query_one("SELECT xtl_pair.status($1,$2)",&[&id,&email]).await else{return failure(503,"Integração temporariamente indisponível.");};
    let Ok(status)=row.try_get::<_,Value>(0)else{return failure(503,"Integração temporariamente indisponível.");};
    if status["status"]!=200{return failure(403,"Acesso restrito.");}
    let target=format!("{site}/api/telegram-approval");
    if req.method()==Method::Get {
        let Some(info)=provider(&token,"getWebhookInfo",json!({})).await else{return failure(503,"Integração temporariamente indisponível.");};
        let Some(url)=info["url"].as_str()else{return failure(503,"Integração temporariamente indisponível.");};
        return super::reads::reply(200,json!({"linked":status["linked"],"canConfigure":status["canConfigure"],"webhook":if url==target {"active"}else if url.is_empty(){"missing"}else{"other"}}));
    }
    if req.method()!=Method::Post{return failure(405,"Método inválido.");}
    if req.headers().get("origin")?.as_deref()!=Some(site.as_str()){return failure(403,"Origem inválida.");}
    let content=req.headers().get("content-type")?.unwrap_or_default();
    if !content.split(';').next().is_some_and(|s|s.trim().eq_ignore_ascii_case("application/json")){return failure(415,"Envie JSON.");}
    let Some(data)=super::reads::bounded(req.stream()?,4096).await else{return failure(400,"Dados inválidos.");};
    match data["action"].as_str(){
        Some("revoke") if data["confirmed"]==true=>{
            let Ok(row)=db.query_one("SELECT xtl_pair.revoke($1,$2,$3)",&[&id,&email,&true]).await else{return failure(503,"Integração temporariamente indisponível.");};
            if row.try_get::<_,bool>(0).unwrap_or(false){super::reads::reply(200,json!({"linked":false}))}else{failure(403,"Acesso restrito.")}
        },
        Some("clean_qa") if data["confirmed"]==true=>{
            if status["linked"]!=true{return failure(409,"Vincule o Telegram antes da limpeza.");}
            super::telegram_qa::cleanup(env,id,email,&token).await
        },
        Some("test") if data["confirmed"]==true=>{
            let Some(info)=provider(&token,"getWebhookInfo",json!({})).await else{return failure(503,"Integração temporariamente indisponível.");};
            if status["linked"]!=true||info["url"].as_str()!=Some(target.as_str()){return failure(409,"Vincule o Telegram e ative o bot antes do teste.");}
            super::telegram_qa::launch(env,id,email,&token).await
        },
        Some("begin")=>{
            let Some(info)=provider(&token,"getWebhookInfo",json!({})).await else{return failure(503,"Integração temporariamente indisponível.");};
            let Some(url)=info["url"].as_str()else{return failure(503,"Integração temporariamente indisponível.");};
            if !url.is_empty()&&url!=target{return failure(409,"O bot já possui outro webhook. Preserve a integração existente.");}
            if url.is_empty(){
                if status["canConfigure"]!=true{return failure(403,"O administrador deve ativar o bot primeiro.");}
                let Ok(secret)=env.secret("XTL_TELEGRAM_CALLBACK_SECRET")else{return failure(503,"Integração temporariamente indisponível.");};
                let secret=secret.to_string();
                if !(32..=256).contains(&secret.len())||!secret.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)){return failure(503,"Integração temporariamente indisponível.");}
                if provider(&token,"setWebhook",json!({"url":target,"secret_token":secret,"allowed_updates":["message","callback_query"],"drop_pending_updates":false})).await!=Some(json!(true)){
                    return failure(503,"Integração temporariamente indisponível.");
                }
            }
            let Some(bot)=provider(&token,"getMe",json!({})).await else{return failure(503,"Integração temporariamente indisponível.");};
            let Some(username)=bot["username"].as_str().filter(|u|(5..=64).contains(&u.len())&&u.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'))else{return failure(503,"Integração temporariamente indisponível.");};
            let Some(code)=generate()else{return failure(503,"Integração temporariamente indisponível.");};
            let Ok(row)=db.query_one("SELECT xtl_pair.begin_pair($1,$2,$3)",&[&id,&email,&hash(&code)]).await else{return failure(503,"Integração temporariamente indisponível.");};
            if !row.try_get::<_,bool>(0).unwrap_or(false){return failure(403,"Acesso restrito.");}
            super::reads::reply(200,json!({"url":format!("https://t.me/{username}?start={code}"),"expiresMinutes":10}))
        },_=>failure(400,"Ação inválida.")
    }
}
pub(super) async fn redeem(env:&Env,data:&Value,token:&str)->std::result::Result<bool,u16>{
    if !enabled(env){return Ok(false);}
    if env.var("XTL_HML_TELEGRAM_TEST").is_ok_and(|v|v.to_string()=="true")&&!super::panel_reads::telegram_hml_allowed(env){return Err(503);}
    let Some((id,code))=parse(data)else{return Ok(false);};
    let db=super::postgres::connect(env,"XTL_TELEGRAM_PAIR_DATABASE_URL").await.map_err(|_|503u16)?;
    let linked:bool=db.query_one("SELECT xtl_pair.redeem($1,$2)",&[&id.to_string(),&hash(code)]).await.map_err(|_|503u16)?.try_get(0).map_err(|_|503u16)?;
    let text=if linked {"✅ Conta vinculada ao Panquecão. Você pode operar os pedidos no grupo autorizado."}else{"Vínculo não confirmado. Gere outro link no painel ou solicite revisão do administrador."};
    let _=provider(token,"sendMessage",json!({"chat_id":id,"text":text})).await;
    Ok(true)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn private_pairing_rejects_groups_and_impersonation(){
        let code="a".repeat(43);
        let data=json!({"message":{"chat":{"type":"private","id":123},"from":{"id":123,"is_bot":false},"text":format!("/start {code}")}});
        let pair=parse(&data).unwrap();assert_eq!(pair.0,123);assert_eq!(pair.1,code);
        let mut bad=data.clone();bad["message"]["chat"]["id"]=json!(124);assert!(parse(&bad).is_none());
        bad=data.clone();bad["message"]["chat"]["type"]=json!("group");assert!(parse(&bad).is_none());
        bad=data.clone();bad["message"]["from"]["is_bot"]=json!(true);assert!(parse(&bad).is_none());
        bad=data.clone();bad["message"]["sender_chat"]=json!({"id":123});assert!(parse(&bad).is_none());
        bad=data;bad["message"]["text"]=json!("/start short");assert!(parse(&bad).is_none());
    }
    #[test]
    fn pairing_code_is_exact_urlsafe_and_not_derived_from_identity(){
        let a=generate().unwrap();let b=generate().unwrap();
        assert_eq!(a.len(),43);assert_ne!(a,b);assert!(valid_code(&a));
        assert_eq!(hash(&a).len(),64);assert_ne!(hash(&a),a);
        assert!(!valid_code(&"a/".repeat(22)));
    }
}

#[cfg(test)]
mod hml_identity_tests{
    use super::*;
    #[test]
    fn provider_identity_must_match_the_private_fixture_group(){
        let bot=json!({"id":345,"username":"fixture_bot","is_bot":true});
        let chat=json!({"id":-123,"type":"group","title":"Grupo de teste"});
        assert!(hml_provider_identity(&bot,&chat,&json!(2),345,"fixture_bot",-123,"Grupo de teste"));
        assert!(!hml_provider_identity(&bot,&chat,&json!(3),345,"fixture_bot",-123,"Grupo de teste"));
        assert!(!hml_provider_identity(&bot,&chat,&json!(2),346,"fixture_bot",-123,"Grupo de teste"));
        assert!(!hml_provider_identity(&bot,&chat,&json!(2),345,"fixture_bot",-124,"Grupo de teste"));
        assert!(!hml_provider_identity(&bot,&chat,&json!(2),345,"other_bot",-123,"Grupo de teste"));
        let public=json!({"id":-123,"type":"supergroup","title":"Grupo de teste","username":"publico"});
        assert!(!hml_provider_identity(&bot,&public,&json!(2),345,"fixture_bot",-123,"Grupo de teste"));
    }
}
