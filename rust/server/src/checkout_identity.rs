//! Real identity and anti-abuse verification for checkout. No local bypass.
use reqwest::{Client,Url};
use serde_json::{json,Value};
use std::time::Duration;
use vercel_runtime::Request;

#[derive(Debug,Clone,Copy,PartialEq,Eq)]
pub enum Rejection { Forbidden, Unauthenticated, Unavailable }
#[derive(Debug)]
pub(super) struct Actor { subject: String }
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
fn http()->Result<Client,Rejection>{
    Client::builder().timeout(Duration::from_secs(8)).redirect(reqwest::redirect::Policy::none()).build().map_err(|_|Rejection::Unavailable)
}
async fn read_json(mut response:reqwest::Response)->Result<Value,Rejection>{
    if !response.status().is_success(){return Err(if matches!(response.status().as_u16(),401|403){Rejection::Unauthenticated}else{Rejection::Unavailable});}
    let mut body=Vec::new();
    while let Some(chunk)=response.chunk().await.map_err(|_|Rejection::Unavailable)?{
        if body.len()+chunk.len()>65536{return Err(Rejection::Unavailable);}
        body.extend_from_slice(&chunk);
    }
    serde_json::from_slice(&body).map_err(|_|Rejection::Unavailable)
}
pub(super) fn read_origin_guard(req:&Request)->Result<Url,Rejection>{
    let origin=std::env::var("CUSTOMER_ACCOUNT_ORIGIN").map_err(|_|Rejection::Unavailable)?;
    let url=https_url(&origin).filter(|u|u.path()=="/"&&u.port().is_none()).ok_or(Rejection::Unavailable)?;
    if origin!=url.origin().ascii_serialization(){return Err(Rejection::Unavailable);}
    let host=req.headers().get("host").and_then(|h|h.to_str().ok());
    if host!=url.host_str(){return Err(Rejection::Forbidden);}
    if let Some(from)=req.headers().get("origin"){if from.to_str().ok()!=Some(origin.as_str()){return Err(Rejection::Forbidden);}}
    Ok(url)
}
pub(super) fn origin_guard(req:&Request)->Result<Url,Rejection>{
    let origin=std::env::var("CUSTOMER_ACCOUNT_ORIGIN").map_err(|_|Rejection::Unavailable)?;
    let url=https_url(&origin).filter(|u|u.path()=="/"&&u.port().is_none()).ok_or(Rejection::Unavailable)?;
    if origin!=url.origin().ascii_serialization(){return Err(Rejection::Unavailable);}
    let host=req.headers().get("host").and_then(|h|h.to_str().ok());
    let from=req.headers().get("origin").and_then(|h|h.to_str().ok());
    if host!=url.host_str()||from!=Some(origin.as_str()){return Err(Rejection::Forbidden);}
    Ok(url)
}
pub(super) async fn verify_challenge(token:&str,origin:&Url)->Result<(),Rejection>{
    if token.is_empty()||token.len()>2048{return Err(Rejection::Forbidden);}
    let secret=std::env::var("TURNSTILE_SECRET_KEY").map_err(|_|Rejection::Unavailable)?;
    if secret.is_empty(){return Err(Rejection::Unavailable);}
    let response=http()?.post("https://challenges.cloudflare.com/turnstile/v0/siteverify")
        .json(&json!({"secret":secret,"response":token})).send().await.map_err(|_|Rejection::Unavailable)?;
    let result=read_json(response).await?;
    if result["success"]!=true||result["action"]!="order_intent"||result["hostname"].as_str()!=origin.host_str(){return Err(Rejection::Forbidden);}
    Ok(())
}
pub(super) async fn actor(req:&Request,origin:&Url)->Result<Option<Actor>,Rejection>{
    let raw=match req.headers().get("cookie"){Some(v)=>v.to_str().map_err(|_|Rejection::Forbidden)?,None=>""};
    let Some(cookie)=cookies(raw)? else{return Ok(None);};
    if std::env::var("CUSTOMER_ACCOUNTS_ENABLED").as_deref()!=Ok("true"){return Err(Rejection::Unavailable);}
    let raw=std::env::var("CUSTOMER_AUTH_BASE_URL").map_err(|_|Rejection::Unavailable)?;
    let staff=std::env::var("NEON_AUTH_BASE_URL").map_err(|_|Rejection::Unavailable)?;
    let base=https_url(&raw).ok_or(Rejection::Unavailable)?;
    let staff=https_url(&staff).ok_or(Rejection::Unavailable)?;
    if base.as_str().trim_end_matches('/')==staff.as_str().trim_end_matches('/')||base.path()=="/"{return Err(Rejection::Unavailable);}
    let endpoint=format!("{}/get-session",base.as_str().trim_end_matches('/'));
    let response=http()?.get(endpoint).header("accept","application/json").header("origin",origin.origin().ascii_serialization()).header("cookie",cookie).send().await.map_err(|_|Rejection::Unavailable)?;
    let value=read_json(response).await?;
    let subject=value["user"]["id"].as_str().filter(|s|(4..=150).contains(&s.len())).ok_or(Rejection::Unauthenticated)?;
    if value["user"]["emailVerified"]!=true||!value["session"].is_object()||value["session"]["userId"].as_str()!=Some(subject){return Err(Rejection::Unauthenticated);}
    Ok(Some(Actor{subject:subject.into()}))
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
