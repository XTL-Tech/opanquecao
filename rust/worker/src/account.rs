// Sandbox only. The subject always comes from the verified provider session.
use super::{checkout_identity as id, postgres, reads};
use hmac::{Hmac, KeyInit, Mac};
use opanquecao_core::commerce::{fulfillment, normalize_phone, request_id, Fulfillment};
use serde_json::{json, Value};
use tokio_postgres::{types::ToSql, Client};
use worker::{Env, Headers, Method, Request, Response};

type Outcome<T> = Result<T, u16>;
const DOWN: u16 = 503;
const BAD: u16 = 400;
const DENIED: u16 = 403;
const LOGIN: u16 = 401;
const CONFLICT: u16 = 409;

fn rejection(e: id::Rejection) -> u16 {
    match e {
        id::Rejection::Forbidden => DENIED,
        id::Rejection::Unauthenticated => LOGIN,
        id::Rejection::Unavailable | id::Rejection::RateLimited => DOWN,
    }
}

fn secret(env: &Env, name: &str) -> Outcome<String> {
    let key = env.secret(name).map_err(|_| DOWN)?.to_string();
    if key.len() != 64 || !key.bytes().all(|c| c.is_ascii_hexdigit()) { return Err(DOWN); }
    Ok(key)
}

fn digest(key: &[u8], text: &str) -> Outcome<String> {
    let mut mac = Hmac::<sha2_new::Sha256>::new_from_slice(key).map_err(|_| DOWN)?;
    mac.update(text.as_bytes());
    Ok(mac.finalize().into_bytes().iter().map(|b| format!("{b:02x}")).collect())
}

fn cpf_fingerprint_key(raw:&str,key:Option<&str>)->Outcome<String> {
    let cpf=opanquecao_core::normalize_cpf(raw).map_err(|_|BAD)?;
    let key=key.filter(|k|k.len()==64&&k.bytes().all(|b|b.is_ascii_hexdigit())).ok_or(DOWN)?;
    let bytes=(0..64).step_by(2).map(|i|u8::from_str_radix(&key[i..i+2],16))
        .collect::<Result<Vec<_>,_>>().map_err(|_|DOWN)?;
    digest(&bytes,&format!("opanquecao:cpf:v1:{cpf}"))
}

pub(super) fn cpf_fingerprint(env:&Env,raw:&str)->Outcome<String> {
    let key=env.secret("CUSTOMER_CPF_HMAC_KEY").ok().map(|key|key.to_string());
    cpf_fingerprint_key(raw,key.as_deref())
}

fn email(v: &Value) -> Outcome<String> {
    let s = v.as_str().ok_or(BAD)?.trim().to_lowercase();
    let (user, host) = s.split_once('@').ok_or(BAD)?;
    if user.is_empty() || host.contains('@') || !host.contains('.') || host.ends_with('.')
        || s.len() > 254 || s.chars().any(|c| c.is_control() || c.is_whitespace()) {
        return Err(BAD);
    }
    Ok(s)
}

fn cookie(raw: &str, clear: bool) -> Option<String> {
    let mut parts = raw.split(';');
    let (name, value) = parts.next()?.trim().split_once('=')?;
    if !id::auth_cookie_name(name) || name.len() > 128 { return None; }
    let hex: String = name.bytes().map(|b| format!("{b:02x}")).collect();
    let key = format!("__Host-dpc_{hex}");
    let ttl = if clear { 0 } else {
        id::cookies(&format!("{key}={value}")).ok()??;
        if value.contains(',') { return None; }
        parts.filter_map(|a| a.trim().split_once('='))
            .find(|(k,_)| k.eq_ignore_ascii_case("max-age"))
            .map(|(_,v)| v.parse::<i64>().unwrap_or(0).clamp(0,604800))
            .unwrap_or(604800)
    };
    let value = if ttl == 0 { "" } else { value };
    Some(format!("{key}={value}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={ttl}"))
}

async fn query(db: &Client, sql: &str, params: &[&(dyn ToSql + Sync)]) -> Outcome<Value> {
    db.query_one(sql, params).await.map_err(|_| DOWN)?
        .try_get::<_, Option<Value>>(0).map_err(|_| DOWN)?.ok_or(CONFLICT)
}

async fn state(db: &Client, subject: &str, email: &str) -> Outcome<Value> {
    let profile = query(db, "SELECT xtl_account.profile($1,true,false)", &[&subject]).await?;
    Ok(json!({"email":email,"profile":profile}))
}

fn address(body: &Value) -> Outcome<Value> {
    let mut raw = body["address"].clone();
    if !raw.is_object() { return Err(BAD); }
    raw["type"] = json!("delivery");
    let areas = serde_json::from_str(include_str!("../../../delivery-areas.json")).map_err(|_| DOWN)?;
    let Fulfillment::Delivery { city, neighborhood, street, number, complement, reference, .. }
        = fulfillment(&raw, &areas).map_err(|_| BAD)? else { return Err(BAD); };
    let other = raw["neighborhood"] == "__other__";
    Ok(json!({"city":city,"street":street,"number":number,"complement":complement,
        "reference":reference,"neighborhood":if other {"__other__"} else {&neighborhood},
        "otherNeighborhood":if other {&neighborhood} else {""}}))
}

async fn operation(db: &Client, subject: &str, action: &str, v: &Value, env: &Env) -> Outcome<Value> {
    match action {
        "orders" => {
            let orders = query(db, "SELECT xtl_customer_read.orders($1)", &[&subject]).await?;
            Ok(json!({"orders":orders}))
        }
        "addresses" => {
            let after = v["after"].as_str().filter(|s| !s.is_empty());
            if after.is_some_and(|s| !request_id(s)) { return Err(BAD); }
            query(db, "SELECT xtl_customer_read.addresses($1,$2::text::uuid)", &[&subject,&after]).await
        }
        "address_save" | "address_delete" => {
            let remove = action == "address_delete";
            let key = v["id"].as_str().filter(|s| !s.is_empty());
            if key.is_some_and(|s| !request_id(s)) || (key.is_none() && (remove || !v["revision"].is_null() || (!v["id"].is_null() && v["id"] != ""))) {
                return Err(BAD);
            }
            let revision = if key.is_some() {
                i32::try_from(v["revision"].as_i64().filter(|n| *n > 0).ok_or(CONFLICT)?).map_err(|_| BAD)?
            } else { 0 };
            let label = v["label"].as_str().unwrap_or("").trim();
            if !remove && !(1..=50).contains(&label.encode_utf16().count()) { return Err(BAD); }
            let data = if remove { Value::Null } else { address(v)? };
            let result = query(db,"SELECT xtl_account.address($1,$2::text::uuid,$3,$4,$5,$6)",
                &[&subject,&key,&revision,&label,&data,&remove]).await?;
            if remove { Ok(result) } else { Ok(json!({"address":result})) }
        }
        "profile_save" => {
            let name = v["name"].as_str().ok_or(BAD)?.split_whitespace().collect::<Vec<_>>().join(" ");
            if !(2..=80).contains(&name.encode_utf16().count()) { return Err(BAD); }
            let phone = normalize_phone(v["phone"].as_str().ok_or(BAD)?).ok_or(BAD)?;
            let (hash,last) = match v["cpf"].as_str().filter(|s| !s.is_empty()) {
                None => (None,None),
                Some(raw) => {
                    let cpf = opanquecao_core::normalize_cpf(raw).map_err(|_| BAD)?;
                    (Some(cpf_fingerprint(env,&cpf)?),Some(cpf[9..].to_owned()))
                }
            };
            let profile = query(db,"SELECT xtl_account.save_profile($1,$2,$3,$4,$5,NULL,false,true,false)",
                &[&subject,&name,&phone,&hash,&last]).await?;
            Ok(json!({"profile":profile}))
        }
        _ => Err(404),
    }
}

fn hml_email_allowed(env:&Env,mail:&str)->bool{
    !super::release_policy::hml_customer_requested(env) ||
        env.var("XTL_HML_CUSTOMER_EMAIL").ok().is_some_and(|v|
            super::hml_customer_policy::email_matches(&v.to_string(),mail))
}

async fn run(mut req: Request, env: &Env, output: &mut Vec<String>) -> Outcome<Value> {
    let method = req.method();
    if !matches!(method, Method::Post | Method::Get) { return Err(405); }
    let var = |name: &str| env.var(name).map(|s| s.to_string()).map_err(|_| DOWN);
    if !super::release_policy::account_allowed(env) {
        return Err(DOWN);
    }
    let origin = var("CUSTOMER_ACCOUNT_ORIGIN")?;
    let url = req.url().map_err(|_| BAD)?;
    if url.scheme() != "https" || url.origin().ascii_serialization() != origin { return Err(DENIED); }
    let header = |name: &str| req.headers().get(name).map_err(|_| BAD);
    if header("origin")?.is_some_and(|s| s != origin)
        || header("sec-fetch-site")?.is_some_and(|s| s != "same-origin") { return Err(DENIED); }
    let base = id::https_url(&var("CUSTOMER_AUTH_BASE_URL")?).ok_or(DOWN)?;
    let staff = id::https_url(&var("NEON_AUTH_BASE_URL")?).ok_or(DOWN)?;
    if base.path() == "/" || base.origin() == staff.origin() { return Err(DOWN); }
    let site = var("TURNSTILE_SITE_KEY")?;
    if site.is_empty() || env.secret("TURNSTILE_SECRET_KEY").map_err(|_| DOWN)?.to_string().is_empty()
        || env.secret("XTL_ACCOUNT_DATABASE_URL").is_err() { return Err(DOWN); }
    let otp_key = secret(env,"CUSTOMER_OTP_HMAC_KEY")?;
    if otp_key == secret(env,"CUSTOMER_CPF_HMAC_KEY")? { return Err(DOWN); }
    let post = method == Method::Post;
    let (action, data) = if post {
        id::origin_guard(&req,env).map_err(rejection)?;
        let mime = header("content-type")?.ok_or(BAD)?;
        if !mime.split(';').next().unwrap_or("").trim().eq_ignore_ascii_case("application/json") {
            return Err(415);
        }
        let body = reads::bounded(req.stream().map_err(|_| BAD)?,12000).await.ok_or(BAD)?;
        (body["action"].as_str().ok_or(BAD)?.to_owned(), body)
    } else {
        let get = |k: &str| url.query_pairs().find(|(name,_)| name == k).map(|(_,v)| v.into_owned());
        (get("action").unwrap_or_else(|| "state".into()),json!({"after":get("after")}))
    };
    let action = action.as_str();
    if post != matches!(action,"otp_request"|"otp_verify"|"logout"|"address_save"|"address_delete"|"profile_save") {
        return Err(405);
    }
    if action == "config" {
        return Ok(json!({"enabled":true,"siteKey":site,"cpfRequired":true,"enrollmentEnabled":false}));
    }
    let headers = Headers::new();
    headers.set("origin",&origin).map_err(|_| DOWN)?;
    headers.set("content-type","application/json").map_err(|_| DOWN)?;
    let endpoint = |path: &str| format!("{}/{path}",base.as_str().trim_end_matches('/'));
    if action == "logout" {
        let raw = req.headers().get("cookie").map_err(|_| BAD)?.unwrap_or_default();
        if let Some(pairs) = id::cookies(&raw).map_err(rejection)? {
            output.extend(pairs.split("; ").filter_map(|p| cookie(p,true)));
            headers.set("cookie",&pairs).map_err(|_| DOWN)?;
            id::exchange(&endpoint("sign-out"),Method::Post,headers,Some(json!({}))).await.map_err(rejection)?;
        }
        return Ok(json!({"signedOut":true}));
    }
    if action == "otp_request" {
        let mail = email(&data["email"])?;
        if !hml_email_allowed(env,&mail){return Err(DENIED);}
        id::challenge(data["challenge"].as_str().ok_or(DENIED)?,&url,env,"customer_otp")
            .await.map_err(rejection)?;
        let hash = digest(otp_key.as_bytes(),&mail)?;
        let db = postgres::account(env).await.map_err(|_| DOWN)?;
        let reserved: bool = db.query_one("SELECT xtl_account.otp_reserve($1)",&[&hash])
            .await.map_err(|_| DOWN)?.try_get(0).map_err(|_| DOWN)?;
        if !reserved { return Err(429); }
        id::exchange(&endpoint("email-otp/send-verification-otp"),Method::Post,headers,
            Some(json!({"email":mail,"type":"sign-in"}))).await.map_err(rejection)?;
        return Ok(json!({"requested":true}));
    }
    if action == "otp_verify" {
        let mail = email(&data["email"])?;
        if !hml_email_allowed(env,&mail){return Err(DENIED);}
        let otp = data["otp"].as_str().ok_or(BAD)?;
        if !(6..=8).contains(&otp.len()) || !otp.bytes().all(|b| b.is_ascii_digit()) { return Err(BAD); }
        let (value, cookies) = id::exchange(&endpoint("sign-in/email-otp"),Method::Post,headers,
            Some(json!({"email":mail,"otp":otp}))).await.map_err(rejection)?;
        let user = &value["user"];
        let subject = user["id"].as_str().filter(|s| (4..=150).contains(&s.len())).ok_or(LOGIN)?;
        if user["emailVerified"] != true || email(&user["email"])? != mail { return Err(LOGIN); }
        let issued: Vec<_> = cookies.iter().filter_map(|s| cookie(s,false)).collect();
        if !issued.iter().any(|s| !s.ends_with("Max-Age=0")) { return Err(DOWN); }
        let db = postgres::account(env).await.map_err(|_| DOWN)?;
        let result = state(&db,subject,&mail).await?;
        *output = issued;
        return Ok(result);
    }
    let actor = id::actor(&req,&url,env).await.map_err(rejection)?.ok_or(LOGIN)?;
    if super::release_policy::hml_customer_requested(env) && !hml_email_allowed(env,actor.email.as_deref().ok_or(LOGIN)?){return Err(DENIED);}
    let db = postgres::account(env).await.map_err(|_| DOWN)?;
    if action == "state" {
        return state(&db,actor.subject(),actor.email.as_deref().ok_or(LOGIN)?).await;
    }
    operation(&db,actor.subject(),action,&data,env).await
}

pub(super) async fn response(req: Request, env: &Env) -> worker::Result<Response> {
    let mut cookies = Vec::new();
    let (status, body) = match run(req,env,&mut cookies).await {
        Ok(data) => (200,data),
        Err(status) => {
            let msg = match status {
                DOWN => "Serviço temporariamente indisponível.",
                LOGIN => "Entre na sua conta ou confira o código.",
                DENIED => "Verificação não autorizada.",
                CONFLICT => "Confira os dados e atualize a lista.",
                429 => "Aguarde 90 segundos para solicitar outro código.",
                _ => "Dados inválidos.",
            };
            (status,json!({"error":msg}))
        }
    };
    let mut res = reads::reply(status,body)?;
    if status == 405 { res.headers_mut().set("Allow","GET, POST")?; }
    for s in cookies { res.headers_mut().append("Set-Cookie",&s)?; }
    Ok(res)
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cpf_search_hmac_matches_legacy_and_requires_key() {
        assert_eq!(cpf_fingerprint_key("529.982.247-25",Some(&"b".repeat(64))).unwrap(),"e0f524e07a30d6e99ebf091a43ed4f6cfa36242829492d5854631232627904ae");
        assert_eq!(cpf_fingerprint_key("52998224725",None),Err(DOWN));
        assert_eq!(cpf_fingerprint_key("52998224725",Some("bad")),Err(DOWN));
        assert_eq!(cpf_fingerprint_key("11111111111",Some(&"b".repeat(64))),Err(BAD));
    }
    #[test]
    fn restricted_session_cookies() {
        assert!(cookie("staff=token",false).is_none());
        let c = cookie("better-auth.session_token=abc; Max-Age=999999; Domain=example.test",false).unwrap();
        assert!(c.ends_with("Secure; HttpOnly; SameSite=Strict; Max-Age=604800"));
        assert_eq!(id::cookies(&c).unwrap().as_deref(),Some("better-auth.session_token=abc"));
        assert!(cookie("better-auth.session_token=abc",true).unwrap().ends_with("Max-Age=0"));
    }
    #[test]
    fn strips_location_and_unknown_fields() {
        let v = address(&json!({"address":{"city":"Nova Hartz","neighborhood":"Centro",
            "street":"Rua Sintética","number":"1","latitude":-29,"longitude":-50,"owner":"other"}})).unwrap();
        assert!(v.get("latitude").is_none() && v.get("owner").is_none());
    }
}

