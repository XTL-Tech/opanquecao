use serde_json::{json,Value};
use worker::{Env,Headers,Method,Request,RequestInit,RequestRedirect,Response,Fetch,AbortController,Delay};
use futures_util::future::{select,Either};
use std::time::Duration;

fn provider_link(id:&str)->Option<String>{
    ((5..=200).contains(&id.len())&&id.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)))
      .then(||format!("https://sandbox.asaas.com/000/checkoutSession/show/{id}"))
}
fn checkout_payload(site:&str,scenario:&str,external:&str,amount:i32)->Option<Value>{
    let url=super::checkout_identity::https_url(site)?;
    if site!=url.origin().ascii_serialization()||url.path()!="/"||amount!=500||
       !opanquecao_core::commerce::request_id(external.strip_prefix("dp-sandbox-")?){return None;}
    let billing=match scenario{"pix"=>json!(["PIX"]),"credit_card"=>json!(["CREDIT_CARD"]),"both"=>json!(["PIX","CREDIT_CARD"]),_=>return None};
    let base=format!("{site}/backoffice/asaas-return.html?result=");
    Some(json!({"billingTypes":billing,"chargeTypes":["DETACHED"],"minutesToExpire":30,"externalReference":external,
        "callback":{"successUrl":format!("{base}success"),"cancelUrl":format!("{base}cancel"),"expiredUrl":format!("{base}expired")},
        "items":[{"name":"Disk Panquecão — Teste Sandbox","description":"Pedido fictício de homologação, não preparar","quantity":1,"value":5.0}]}))
}
struct ProviderResult{status:u16,data:Option<Value>}
async fn provider(key:&str,operation:&str,body:Option<Value>)->Option<ProviderResult>{
    let (method,url)=match operation{
        "check"=> (Method::Get,"https://api-sandbox.asaas.com/v3/myAccount/status/"),
        "checkout"=>(Method::Post,"https://api-sandbox.asaas.com/v3/checkouts"),_=>return None};
    let headers=Headers::new();headers.set("accept","application/json").ok()?;
    headers.set("access_token",key).ok()?;headers.set("user-agent","XTL-DiskPanquecao-Checkout-Sandbox/1.0").ok()?;
    let mut init=RequestInit::new();init.with_method(method).with_redirect(RequestRedirect::Manual);
    if let Some(payload)=body{headers.set("content-type","application/json").ok()?;init.with_body(Some(payload.to_string().into()));}
    init.with_headers(headers);
    let abort=AbortController::default();let signal=abort.signal();
    let req=Request::new_with_init(url,&init).ok()?;
    let action=async{
        let mut response=Fetch::Request(req).send_with_signal(&signal).await.ok()?;
        let status=response.status_code();
        let data=match response.stream(){Ok(stream)=>super::reads::bounded(stream,65536).await,Err(_)=>None};
        Some(ProviderResult{status,data})
    };
    let timeout=Delay::from(Duration::from_secs(9));
    futures_util::pin_mut!(action,timeout);
    match select(action,timeout).await{Either::Left((result,_))=>result,Either::Right(_)=>{abort.abort();None}}
}
fn provider_code(data:Option<&Value>)->String {
    data.and_then(|d|d["errors"][0]["code"].as_str().or_else(||d["error"]["code"].as_str()))
      .filter(|s|(1..=64).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)))
      .unwrap_or("provider_error").into()
}
fn enabled(env:&Env,k:&str)->bool{env.var(k).is_ok_and(|v|v.to_string()=="true")}
fn credentials(env:&Env)->Option<String>{
    if !enabled(env,"ASAAS_SANDBOX_ENABLED"){return None;}
    let key=env.secret("ASAAS_SANDBOX_API_KEY").ok()?.to_string();
    let webhook=env.secret("ASAAS_SANDBOX_WEBHOOK_TOKEN").ok()?.to_string();
    if !(8..=512).contains(&key.len())||key.bytes().any(|b|b.is_ascii_control())||!(32..=256).contains(&webhook.len()){return None;}
    Some(key)
}
fn failure(status:u16,msg:&str)->worker::Result<Response>{super::reads::reply(status,json!({"error":msg}))}
async fn finish(db:&tokio_postgres::Client,actor:&str,email:&str,id:&str,state:&str,provider_id:Option<&str>)->bool{
    let Ok(row)=db.query_one("SELECT xtl_asaas_console.finish($1,$2,$3::text::uuid,$4,$5)",&[&actor,&email,&id,&state,&provider_id]).await else{return false;};
    row.try_get::<_,bool>(0).unwrap_or(false)
}
pub(super) async fn response(mut req:Request,env:&Env)->worker::Result<Response>{
    if !enabled(env,"XTL_ASAAS_CONSOLE_ENABLED")||!enabled(env,"XTL_ASAAS_CONSOLE_NATIVE_SANDBOX"){
        return failure(503,"Painel Sandbox indisponível neste ambiente.")
    }
    let Some(site)=super::panel_reads::origin(&req,env)else{return failure(403,"Origem inválida.");};
    let actor=match super::panel_reads::actor(&req,env,&site).await?{Ok(a)=>a,Err(r)=>return Ok(r)};
    if actor["role"]!="admin"{return failure(403,"Teste de pagamentos disponível somente para superadministrador.");}
    let (Some(id),Some(email))=(actor["id"].as_str(),actor["email"].as_str())else{return failure(403,"Acesso não autorizado.");};
    let url=req.url()?;
    let query=url.query().unwrap_or("");
    let Ok(db)=super::postgres::connect(env,"XTL_ASAAS_CONSOLE_DATABASE_URL").await else{return failure(503,"Operação de teste temporariamente indisponível.");};
    if req.method()==Method::Get {
        if !matches!(query,""|"view=history"){return failure(400,"Consulta inválida.");}
        let Ok(row)=db.query_one("SELECT xtl_asaas_console.history($1,$2)",&[&id,&email]).await else{return failure(503,"Histórico indisponível.");};
        let Ok(result)=row.try_get::<_,Value>(0)else{return failure(503,"Histórico indisponível.");};
        if result["status"]==403{return failure(403,"Acesso não autorizado.");}
        let Some(recent)=result["recent"].as_array()else{return failure(503,"Histórico indisponível.");};
        if query=="view=history"{
            let checkouts:Vec<_>=recent.iter().map(|r|json!({"external_ref":r["external_ref"],"scenario":r["scenario"],"status":r["status"],
                "amount_cents":r["amount_cents"],"created_at":r["created_at"],"changed_at":r["changed_at"],"reviewed_at":r["reviewed_at"]})).collect();
            return super::reads::reply(200,json!({"mode":"sandbox","checkouts":checkouts,"events":result["events"]}));
        }
        return super::reads::reply(200,json!({"mode":"sandbox","enabled":credentials(env).is_some(),"recent":recent}));
    }
    if req.method()!=Method::Post{return failure(405,"Método inválido.");}
    if !query.is_empty()||req.headers().get("origin")?.as_deref()!=Some(site.as_str()){return failure(403,"Origem inválida.");}
    let content=req.headers().get("content-type")?.unwrap_or_default();
    if !content.split(';').next().is_some_and(|s|s.trim().eq_ignore_ascii_case("application/json")){return failure(415,"Envie JSON.");}
    let Some(data)=super::reads::bounded(req.stream()?,4096).await else{return failure(400,"Dados inválidos.");};
    let Some(key)=credentials(env)else{return failure(503,"Sandbox ainda não configurado no servidor.");};
    match data["action"].as_str(){
        Some("confirm_absent_sandbox_checkout")=>{
            let Some(record)=data["recordId"].as_str().filter(|r|opanquecao_core::commerce::request_id(r))else{return failure(400,"Identificador de teste inválido.");};
            let Some(confirmation)=data["confirmation"].as_str().filter(|s|*s=="CONFIRMO_AUSENCIA_NO_ASAAS")else{return failure(400,"Confirmação explícita necessária.");};
            let Ok(row)=db.query_one("SELECT xtl_asaas_console.confirm_absent($1,$2,$3::text::uuid,$4)",&[&id,&email,&record,&confirmation]).await else{return failure(503,"Reconciliação indisponível.");};
            if !row.try_get::<_,bool>(0).unwrap_or(false){return failure(409,"Tentativa não conciliável.");}
            super::reads::reply(200,json!({"reviewed":true}))
        },
        Some("check_sandbox_connection")=>{
            let result=provider(&key,"check",None).await;
            let connected=result.as_ref().is_some_and(|x|(200..300).contains(&x.status));
            let code=if connected{"OK".into()}else{result.as_ref().map(|r|provider_code(r.data.as_ref())).unwrap_or_else(||"NETWORK_ERROR".into())};
            super::reads::reply(200,json!({"connected":connected,"httpStatus":result.map(|r|r.status),"providerCode":code,"environment":"sandbox"}))
        },
        Some("create_sandbox_checkout")=>{
            let scenario=data["scenario"].as_str().unwrap_or("both");
            if !matches!(scenario,"pix"|"credit_card"|"both"){return failure(400,"Modalidade de checkout inválida.");}
            let Ok(row)=db.query_one("SELECT xtl_asaas_console.claim($1,$2,$3)",&[&id,&email,&scenario]).await else{return failure(503,"Reserva indisponível.");};
            let Ok(claim)=row.try_get::<_,Value>(0)else{return failure(503,"Reserva indisponível.");};
            match claim["status"].as_u64(){
                Some(403)=>return failure(403,"Acesso não autorizado."),
                Some(409)=>return failure(409,"Checkout de teste pendente de reconciliação."),
                Some(200)=>{
                    let Some(link)=claim["provider_id"].as_str().and_then(provider_link)else{return failure(409,"Checkout pendente de reconciliação.");};
                    return super::reads::reply(200,json!({"sandbox":true,"reused":true,"link":link}));
                },Some(201)=>{},_=>return failure(503,"Reserva indisponível.")
            }
            let Some(record)=claim["id"].as_str()else{return failure(503,"Reserva não confirmada.");};
            let payload=claim["external_ref"].as_str().and_then(|reference|checkout_payload(&site,scenario,reference,claim["amount_cents"].as_i64().and_then(|n|i32::try_from(n).ok()).unwrap_or(-1)));
            let Some(payload)=payload else{
                let _=finish(&db,id,email,record,"uncertain",None).await;
                return failure(503,"Reserva requer reconciliação.");
            };
            let result=provider(&key,"checkout",Some(payload)).await;
            let provider_id=result.as_ref().filter(|r|(200..300).contains(&r.status))
                .and_then(|r|r.data.as_ref()?.get("id")?.as_str()).filter(|i|provider_link(i).is_some());
            if let Some(provider_id)=provider_id{
                if finish(&db,id,email,record,"active",Some(provider_id)).await{
                    return super::reads::reply(201,json!({"sandbox":true,"scenario":scenario,"amountCents":500,"link":provider_link(provider_id)}));
                }
            }
            let _=finish(&db,id,email,record,"uncertain",None).await;
            let code=result.as_ref().filter(|r|!(200..300).contains(&r.status)).map(|r|provider_code(r.data.as_ref())).unwrap_or_else(||"UNCONFIRMED".into());
            super::reads::reply(503,json!({"error":"Checkout não confirmado. Confira a conta Asaas Sandbox antes de repetir.","providerStatus":result.map(|r|r.status),"providerCode":code}))
        },_=>failure(400,"Operação inválida.")
    }
}


#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn sandbox_checkout_is_fixed_amount_and_exact_allowed_scenario(){
        let p=checkout_payload("https://checkout.example","pix","dp-sandbox-aaaaaaaa-1111-4111-8111-111111111111",500).unwrap();
        assert_eq!(p["billingTypes"],json!(["PIX"]));assert_eq!(p["items"][0]["value"],5.0);
        assert_eq!(p["items"][0]["quantity"],1);assert_eq!(p["chargeTypes"],json!(["DETACHED"]));
        assert_eq!(p["callback"]["successUrl"],"https://checkout.example/backoffice/asaas-return.html?result=success");
        assert!(checkout_payload("http://checkout.example","pix","dp-sandbox-aaaaaaaa-1111-4111-8111-111111111111",500).is_none());
        assert!(checkout_payload("https://checkout.example","production","dp-sandbox-aaaaaaaa-1111-4111-8111-111111111111",500).is_none());
        assert!(checkout_payload("https://checkout.example","pix","dp-sandbox-aaaaaaaa-1111-4111-8111-111111111111",600).is_none());
        assert!(checkout_payload("https://checkout.example","pix","unsafe-reference",500).is_none());
        assert_eq!(provider_link("checkout_fixture").as_deref(),Some("https://sandbox.asaas.com/000/checkoutSession/show/checkout_fixture"));
        assert!(provider_link("evil/../production").is_none());
    }
}
