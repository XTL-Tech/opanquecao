use futures_util::{
    future::{select, Either},
    StreamExt,
};
use serde_json::{json, Value};
use std::time::Duration;
use worker::{
    AbortController, Delay, Env, Fetch, Headers, Method,
    Request, RequestInit, RequestRedirect, Url,
};

#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Rejection { Forbidden, Unauthenticated, Unavailable, RateLimited }
#[derive(Debug)]
pub(super) struct Actor { subject: String, pub(super) email: Option<String> }
impl Actor { pub(super) fn subject(&self)->&str {&self.subject} }
pub(super) fn auth_cookie_name(s:&str)->bool{
    let s=s.to_ascii_lowercase();
    let s=s.strip_prefix("__secure-").or_else(||s.strip_prefix("__host-")).unwrap_or(&s);
    (s.starts_with("better-auth")||s.starts_with("neon-auth")) &&
        s.bytes().all(|b|b.is_ascii_alphanumeric()||b"-._".contains(&b))
}
fn hex_decode(s:&str)->Option<String>{
    if s.is_empty()||s.len()>256||s.len()%2!=0||!s.bytes().all(|b|b.is_ascii_hexdigit()){return None;}
    let bytes=(0..s.len()).step_by(2).map(|i|u8::from_str_radix(&s[i..i+2],16).ok()).collect::<Option<Vec<_>>>()?;
    String::from_utf8(bytes).ok()
}
pub(super) fn cookies(header:&str)->Result<Option<String>,Rejection>{
    if header.len()>16384{return Err(Rejection::Forbidden);}
    let mut out=std::collections::BTreeMap::new();
    for part in header.split(';'){
        let part=part.trim();
        let Some((name,value))=part.split_once('=') else{continue;};
        let Some(encoded)=name.strip_prefix("__Host-dpc_") else{continue;};
        let original=hex_decode(encoded).filter(|s|auth_cookie_name(s)).ok_or(Rejection::Forbidden)?;
        if value.is_empty()||value.len()>3900||!value.bytes().all(|b|matches!(b,0x21|0x23..=0x2b|0x2d..=0x3a|0x3c..=0x5b|0x5d..=0x7e)){return Err(Rejection::Forbidden);}
        if out.insert(original,value).is_some(){return Err(Rejection::Forbidden);}
    }
    if out.is_empty(){return Ok(None);}
    Ok(Some(out.into_iter().map(|(k,v)|format!("{k}={v}")).collect::<Vec<_>>().join("; ")))
}
pub(super) fn https_url(raw:&str)->Option<Url>{
    let url=Url::parse(raw).ok()?;
    if url.scheme()!="https"||url.host_str().is_none()||!url.username().is_empty()||url.password().is_some()||url.query().is_some()||url.fragment().is_some(){return None;}
    Some(url)
}

async fn fetch_json(
    endpoint: &str,
    method: Method,
    headers: Headers,
    body: Option<Value>,
) -> Result<Value, Rejection> {
    exchange(endpoint, method, headers, body).await.map(|r| r.0)
}

pub(super) async fn exchange(
    endpoint: &str, method: Method, headers: Headers, body: Option<Value>,
) -> Result<(Value, Vec<String>), Rejection> {
    let mut init = RequestInit::new();

    init.with_method(method)
        .with_headers(headers)
        .with_redirect(RequestRedirect::Manual);

    if let Some(body) = body {
        init.with_body(Some(body.to_string().into()));
    }

    let abort = AbortController::default();
    let signal = abort.signal();

    let request = Request::new_with_init(endpoint, &init)
        .map_err(|_| Rejection::Unavailable)?;

    let operation = async {
        let mut response = Fetch::Request(request)
            .send_with_signal(&signal)
            .await
            .map_err(|_| Rejection::Unavailable)?;

        match response.status_code() {
            200..=299 => {}
            401 | 403 => return Err(Rejection::Unauthenticated),
            429 => return Err(Rejection::RateLimited),
            _ => return Err(Rejection::Unavailable),
        }

        let cookies = response.headers().get_all("set-cookie")
            .map_err(|_| Rejection::Unavailable)?;
        let mut stream = response.stream()
            .map_err(|_| Rejection::Unavailable)?;

        let mut bytes = Vec::new();

        while let Some(chunk) = stream.next().await {
            let chunk = chunk.map_err(|_| Rejection::Unavailable)?;

            if chunk.len() > 65536 - bytes.len() {
                return Err(Rejection::Unavailable);
            }

            bytes.extend_from_slice(&chunk);
        }

        serde_json::from_slice(&bytes).map(|value| (value, cookies))
            .map_err(|_| Rejection::Unavailable)
    };

    let timeout = Delay::from(Duration::from_secs(8));

    futures_util::pin_mut!(operation, timeout);

    match select(operation, timeout).await {
        Either::Left((result, _)) => result,
        Either::Right(_) => {
            abort.abort();
            Err(Rejection::Unavailable)
        }
    }
}

pub(super) fn origin_guard(
    req: &Request,
    env: &Env,
) -> Result<Url, Rejection> {
    let origin = env.var("CUSTOMER_ACCOUNT_ORIGIN")
        .map_err(|_| Rejection::Unavailable)?
        .to_string();

    let url = https_url(&origin)
        .filter(|u| u.path() == "/" && u.port().is_none())
        .ok_or(Rejection::Unavailable)?;

    if origin != url.origin().ascii_serialization() {
        return Err(Rejection::Unavailable);
    }

    let actual = req.url()
        .map_err(|_| Rejection::Forbidden)?;

    let from = req.headers().get("origin")
        .map_err(|_| Rejection::Forbidden)?;

    if actual.origin() != url.origin()
        || from.as_deref() != Some(origin.as_str())
    {
        return Err(Rejection::Forbidden);
    }

    Ok(url)
}

pub(super) async fn verify_challenge(
    token: &str,
    origin: &Url,
    env: &Env,
) -> Result<(), Rejection> {
    challenge(token, origin, env, "order_intent").await
}

pub(super) async fn challenge(
    token: &str, origin: &Url, env: &Env, action: &str,
) -> Result<(), Rejection> {
    if token.is_empty() || token.len() > 2048 {
        return Err(Rejection::Forbidden);
    }

    let secret = env.secret("TURNSTILE_SECRET_KEY")
        .map_err(|_| Rejection::Unavailable)?
        .to_string();

    if secret.is_empty() {
        return Err(Rejection::Unavailable);
    }

    let headers = Headers::new();

    headers.set("Content-Type", "application/json")
        .map_err(|_| Rejection::Unavailable)?;

    let result = fetch_json(
        "https://challenges.cloudflare.com/turnstile/v0/siteverify",
        Method::Post,
        headers,
        Some(json!({
            "secret": secret,
            "response": token
        })),
    ).await?;

    if result["success"] != true
        || result["action"] != action
        || result["hostname"].as_str() != origin.host_str()
    {
        return Err(Rejection::Forbidden);
    }

    Ok(())
}

pub(super) async fn actor(
    req: &Request,
    origin: &Url,
    env: &Env,
) -> Result<Option<Actor>, Rejection> {
    let raw = req.headers().get("cookie")
        .map_err(|_| Rejection::Forbidden)?
        .unwrap_or_default();

    let Some(cookie) = cookies(&raw)? else {
        return Ok(None);
    };

    if env.var("CUSTOMER_ACCOUNTS_ENABLED")
        .map_err(|_| Rejection::Unavailable)?
        .to_string() != "true"
    {
        return Err(Rejection::Unavailable);
    }

    let raw = env.var("CUSTOMER_AUTH_BASE_URL")
        .map_err(|_| Rejection::Unavailable)?
        .to_string();

    let staff = env.var("NEON_AUTH_BASE_URL")
        .map_err(|_| Rejection::Unavailable)?
        .to_string();

    let base = https_url(&raw)
        .ok_or(Rejection::Unavailable)?;

    let staff = https_url(&staff)
        .ok_or(Rejection::Unavailable)?;

    if base.as_str().trim_end_matches('/')
        == staff.as_str().trim_end_matches('/')
        || base.path() == "/"
    {
        return Err(Rejection::Unavailable);
    }

    let endpoint = format!(
        "{}/get-session",
        base.as_str().trim_end_matches('/')
    );

    let headers = Headers::new();

    for (name, value) in [
        ("accept", "application/json".to_string()),
        ("origin", origin.origin().ascii_serialization()),
        ("cookie", cookie),
    ] {
        headers.set(name, &value)
            .map_err(|_| Rejection::Unavailable)?;
    }

    let value = fetch_json(
        &endpoint,
        Method::Get,
        headers,
        None,
    ).await?;

    let subject = value["user"]["id"]
        .as_str()
        .filter(|s| (4..=150).contains(&s.len()))
        .ok_or(Rejection::Unauthenticated)?;

    if value["user"]["emailVerified"] != true
        || !value["session"].is_object()
        || value["session"]["userId"].as_str() != Some(subject)
    {
        return Err(Rejection::Unauthenticated);
    }

    Ok(Some(Actor {
        email: value["user"]["email"].as_str().map(str::to_owned),
        subject: subject.into()
    }))
}

#[cfg(test)]
mod tests{
    use super::*;
    #[test]fn only_customer_cookies_are_forwarded(){
        assert_eq!(cookies("better-auth.session_token=staff; __Host-dpc_6265747465722d617574682e73657373696f6e5f746f6b656e=customer"),Ok(Some("better-auth.session_token=customer".into())));
        assert_eq!(cookies("better-auth.session_token=staff"),Ok(None));
        assert_eq!(cookies("__Host-dpc_zz=x"),Err(Rejection::Forbidden));
        assert_eq!(cookies("__Host-dpc_6265747465722d61757468=x; __Host-dpc_6265747465722d61757468=y"),Err(Rejection::Forbidden));
    }
    #[test]fn https_and_no_embedded_credentials(){
        assert!(https_url("http://example.com").is_none());
        assert!(https_url("https://user:pass@example.com").is_none());
        assert!(https_url("https://example.com/?token=x").is_none());
    }
}

