//! Customer authentication and profile, without legacy or synthetic fallback.
use crate::{checkout_identity as identity,policy};
use http_body_util::{BodyExt,Limited};
use openssl::{hash::MessageDigest,pkey::PKey,sign::Signer};
use postgres_native_tls::MakeTlsConnector;
use reqwest::{Client as Http,Url};
use serde_json::{json,Value};
use std::time::Duration;
use tokio_postgres::{Client,Config,config::SslMode};
use vercel_runtime::{Error,Request,Response,ResponseBody};

#[derive(Debug)]
struct Fail(u16,&'static str);
type ResultA<T>=Result<T,Fail>;
fn unavailable()->Fail{Fail(503,"Serviço temporariamente indisponível.")}
fn invalid()->Fail{Fail(400,"Dados inválidos.")}
fn forbidden()->Fail{Fail(403,"Origem ou verificação não autorizada.")}
fn unauthorized()->Fail{Fail(401,"Entre na sua conta.")}
fn flag(key:&str)->bool{std::env::var(key).as_deref()==Ok("true")}
struct Settings{base:Url,origin:Url,key:String,site:String,secret:String,cpf:bool,loyalty:bool}
fn key_valid(s:&str)->bool{s.len()==64&&s.bytes().all(|b|b.is_ascii_hexdigit())}
fn settings(req:&Request)->ResultA<Settings>{
 if policy().is_none()||!flag("XTL_CUSTOMER_AUTH_ENABLED")||!flag("CUSTOMER_ACCOUNTS_ENABLED"){return Err(unavailable());}
 let origin=if req.method().as_str()=="POST"{identity::origin_guard(req)}else{identity::read_origin_guard(req)}.map_err(|e|match e{identity::Rejection::Forbidden=>forbidden(),_=>unavailable()})?;
 let get=|key|std::env::var(key).ok().filter(|s|!s.trim().is_empty()).ok_or_else(unavailable);
 let base=identity::https_url(&get("CUSTOMER_AUTH_BASE_URL")?).filter(|u|u.path()!="/"&&u.port().is_none()).ok_or_else(unavailable)?;
 let staff=identity::https_url(&get("NEON_AUTH_BASE_URL")?).ok_or_else(unavailable)?;
 if base.as_str().trim_end_matches('/')==staff.as_str().trim_end_matches('/'){return Err(unavailable());}
 let key=get("CUSTOMER_OTP_HMAC_KEY")?;if !key_valid(&key){return Err(unavailable());}
 let _=get("XTL_ACCOUNT_DATABASE_URL")?;
 Ok(Settings{base,origin,key,site:get("TURNSTILE_SITE_KEY")?,secret:get("TURNSTILE_SECRET_KEY")?,cpf:flag("DELIVERY_ACCOUNT_REQUIRED")||flag("DIGITAL_ORDERS_ENABLED"),loyalty:flag("PANQUECOINS_ENROLLMENT_ENABLED")})
}
fn email(v:&Value)->ResultA<String>{
 let e=v.as_str().ok_or_else(invalid)?.trim().to_lowercase();
 let (local,host)=e.split_once('@').ok_or_else(invalid)?;
 if e.len()>254||local.is_empty()||host.is_empty()||!host.contains('.')||host.contains('@')||e.chars().any(|c|c.is_whitespace()||c.is_control()){return Err(Fail(400,"E-mail inválido."));}
 Ok(e)
}
fn hex(b:&[u8])->String{b.iter().map(|x|format!("{x:02x}")).collect()}
fn hmac(key:&[u8],message:&[u8])->ResultA<String>{
 let key=PKey::hmac(key).map_err(|_|unavailable())?;
 let mut signer=Signer::new(MessageDigest::sha256(),&key).map_err(|_|unavailable())?;
 signer.update(message).map_err(|_|unavailable())?;
 Ok(hex(&signer.sign_to_vec().map_err(|_|unavailable())?))
}
fn cpf_hash(cpf:&str,key:&str)->ResultA<(String,String)>{
 if !key_valid(key){return Err(unavailable());}
 let cpf=opanquecao_core::normalize_cpf(cpf).map_err(|_|Fail(400,"Informe um CPF válido."))?;
 let bytes=(0..key.len()).step_by(2).map(|i|u8::from_str_radix(&key[i..i+2],16)).collect::<Result<Vec<_>,_>>().map_err(|_|unavailable())?;
 let hash=hmac(&bytes,format!("opanquecao:cpf:v1:{cpf}").as_bytes())?;
 Ok((hash,cpf[9..].to_string()))
}
fn clean_name(v:&Value)->ResultA<String>{
 let s=v.as_str().ok_or_else(invalid)?.chars().map(|c|if c.is_control(){' '}else{c}).collect::<String>();
 let s=s.split_whitespace().collect::<Vec<_>>().join(" ");
 if !(2..=80).contains(&s.encode_utf16().count()){return Err(Fail(400,"Informe o nome com 2 a 80 caracteres."));}Ok(s)
}
fn phone(v:&Value)->ResultA<String>{
 let mut s=v.as_str().ok_or_else(invalid)?.chars().filter(char::is_ascii_digit).collect::<String>();
 if s.starts_with("55")&&matches!(s.len(),12|13){s=s[2..].to_string();}
 if !matches!(s.len(),10|11)||s.starts_with('0'){return Err(Fail(400,"Telefone com DDD inválido."));}Ok(s)
}
fn cookie_value(s:&str)->bool{s.len()<=3900&&s.bytes().all(|b|matches!(b,0x21|0x23..=0x2b|0x2d..=0x3a|0x3c..=0x5b|0x5d..=0x7e))}
fn rewritten_cookie(raw:&str)->Option<(String,bool)>{
 let mut parts=raw.split(';');
 let (name,val)=parts.next()?.split_once('=')?;
 if !identity::auth_cookie_name(name)||name.len()>128||!cookie_value(val){return None;}
 let mut ttl=604800_i64;
 for attr in parts{if let Some((k,v))=attr.trim().split_once('='){if k.eq_ignore_ascii_case("max-age"){ttl=v.parse::<i64>().ok()?.clamp(0,604800);}}}
 if val.is_empty(){ttl=0;}
 Some((format!("__Host-dpc_{}={val}; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age={ttl}",hex(name.as_bytes())),ttl>0))
}
fn original_cookies(req:&Request)->ResultA<Option<String>>{
 let raw=req.headers().get("cookie").map(|v|v.to_str().map_err(|_|forbidden())).transpose()?.unwrap_or("");
 identity::cookies(raw).map_err(|_|forbidden())
}
fn clearing(cookies:&Option<String>)->Vec<String>{
 cookies.as_deref().unwrap_or("").split("; ").filter_map(|p|p.split_once('=')).map(|(name,_)|format!("__Host-dpc_{}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0",hex(name.as_bytes()))).collect()
}
async fn json_body(mut r:reqwest::Response)->ResultA<Value>{
 let mut bytes=Vec::new();
 while let Some(c)=r.chunk().await.map_err(|_|unavailable())?{
 if bytes.len()+c.len()>65536{return Err(unavailable());}bytes.extend_from_slice(&c);}
 serde_json::from_slice(&bytes).map_err(|_|unavailable())
}
#[derive(Clone,Copy,PartialEq)]
enum Endpoint{Session,Request,Verify,Logout}
async fn upstream(http:&Http,cfg:&Settings,e:Endpoint,body:Option<Value>,cookie:Option<&str>)->ResultA<(Value,Vec<(String,bool)>)>{
 let path=match e{Endpoint::Session=>"get-session",Endpoint::Request=>"email-otp/send-verification-otp",Endpoint::Verify=>"sign-in/email-otp",Endpoint::Logout=>"sign-out"};
 let url=format!("{}/{path}",cfg.base.as_str().trim_end_matches('/'));
 let mut req=if let Some(body)=body{http.post(url).json(&body)}else{http.get(url)};
 req=req.header("accept","application/json").header("origin",cfg.origin.origin().ascii_serialization());
 if let Some(c)=cookie{req=req.header("cookie",c);}
 let r=req.send().await.map_err(|_|unavailable())?;
 let status=r.status();if status.as_u16()==429{return Err(Fail(429,"Muitas tentativas. Aguarde."));}
 if !status.is_success(){return Err(if e==Endpoint::Verify&&status.is_client_error(){Fail(401,"Código inválido ou expirado.")}else if e==Endpoint::Session&&matches!(status.as_u16(),401|403){unauthorized()}else{unavailable()});}
 let cookies=r.headers().get_all("set-cookie").iter().filter_map(|h|h.to_str().ok().and_then(rewritten_cookie)).collect::<Vec<_>>();
 let value=json_body(r).await?;
 if !value["error"].is_null(){return Err(if e==Endpoint::Verify{Fail(401,"Código inválido ou expirado.")}else{unavailable()});}
 Ok((value,cookies))
}
struct Who{subject:String,email:String}
fn who(v:&Value,session:bool)->ResultA<Who>{
 let user=&v["user"];
 let subject=user["id"].as_str().filter(|s|(4..=150).contains(&s.len())).ok_or_else(unauthorized)?;
 if user["emailVerified"]!=true||(session&&(!v["session"].is_object()||v["session"]["userId"].as_str()!=Some(subject))){return Err(unauthorized());}
 Ok(Who{subject:subject.to_owned(),email:email(&user["email"]).map_err(|_|unauthorized())?})
}
async fn db()->ResultA<Client>{
 let url=std::env::var("XTL_ACCOUNT_DATABASE_URL").map_err(|_|unavailable())?;
 let mut cfg:Config=url.parse().map_err(|_|unavailable())?;cfg.ssl_mode(SslMode::Require);cfg.connect_timeout(Duration::from_secs(3));
 let tls=MakeTlsConnector::new(native_tls::TlsConnector::new().map_err(|_|unavailable())?);
 let (c,connection)=cfg.connect(tls).await.map_err(|_|unavailable())?;
 tokio::spawn(async move{let _=connection.await;});Ok(c)
}
async fn profile(cfg:&Settings,subject:&str)->ResultA<Value>{
 let c=db().await?;
 let row=c.query_one("SELECT xtl_account.profile($1,$2,$3)",&[&subject,&cfg.cpf,&cfg.loyalty]).await.map_err(|_|unavailable())?;
 row.try_get(0).map_err(|_|unavailable())
}
async fn save(cfg:&Settings,subject:&str,v:&Value)->ResultA<Value>{
 let name=clean_name(&v["name"])?;let phone=phone(&v["phone"])?;
 let mut hash=None;let mut last=None;
 if cfg.cpf||cfg.loyalty{if let Some(cpf)=v["cpf"].as_str().filter(|s|!s.is_empty()){
 let key=std::env::var("CUSTOMER_CPF_HMAC_KEY").map_err(|_|unavailable())?;
 let (h,l)=cpf_hash(cpf,&key)?;hash=Some(h);last=Some(l);}}
 let birth=if cfg.loyalty{Some(v["birthDate"].as_str().filter(|s|s.len()==10).ok_or_else(invalid)?.to_string())}else{None};
 let terms=v["termsAccepted"]==true;
 let c=db().await?;
 let row=c.query_one("SELECT xtl_account.save_profile($1,$2,$3,$4,$5,$6,$7,$8,$9)",&[&subject,&name,&phone,&hash,&last,&birth,&terms,&cfg.cpf,&cfg.loyalty]).await.map_err(|_|unavailable())?;
 let value:Option<Value>=row.try_get(0).map_err(|_|unavailable())?;
 value.ok_or(Fail(409,"Confira os dados, CPF e condições do cadastro ou contate a loja."))
}
async fn reserve(hash:&str)->ResultA<()>{
 let c=db().await?;let row=c.query_one("SELECT xtl_account.otp_reserve($1)",&[&hash]).await.map_err(|_|unavailable())?;
 if !row.try_get::<_,bool>(0).map_err(|_|unavailable())?{return Err(Fail(429,"Aguarde 90 segundos para solicitar outro código."));}Ok(())
}
async fn challenge(http:&Http,cfg:&Settings,v:&Value)->ResultA<()>{
 let token=v.as_str().filter(|s|!s.is_empty()&&s.len()<=2048).ok_or_else(forbidden)?;
 let r=http.post("https://challenges.cloudflare.com/turnstile/v0/siteverify").json(&json!({"secret":cfg.secret,"response":token})).send().await.map_err(|_|unavailable())?;
 if !r.status().is_success(){return Err(unavailable());}
 let v=json_body(r).await?;
 if v["success"]!=true||v["action"]!="customer_otp"||v["hostname"].as_str()!=cfg.origin.host_str(){return Err(forbidden());}Ok(())
}
fn response(status:u16,value:Value,cookies:Vec<String>)->Result<Response<ResponseBody>,Error>{
 let mut b=Response::builder().status(status).header("content-type","application/json; charset=utf-8").header("cache-control","private, no-store, max-age=0").header("x-robots-tag","noindex,nofollow,noarchive").header("x-content-type-options","nosniff");
 for cookie in cookies{b=b.header("set-cookie",cookie);}
 Ok(b.body(value.to_string().into())?)
}
async fn run_action(req:Request,cfg:Settings)->ResultA<(u16,Value,Vec<String>)>{
 let http=Http::builder().timeout(Duration::from_secs(7)).redirect(reqwest::redirect::Policy::none()).build().map_err(|_|unavailable())?;
 let cookie=original_cookies(&req)?;
 let method=req.method().as_str().to_owned();
 let (action,v)=if method=="GET"{
  let query=req.uri().query().unwrap_or("");
  let action=match query{""|"action=state"=>"state","action=config"=>"config",_=>return Err(Fail(404,"Operação desconhecida."))};(action.to_owned(),Value::Null)
 }else{
  let media=req.headers().get("content-type").and_then(|x|x.to_str().ok()).unwrap_or("");
  if media.split(';').next().map(str::trim)!=Some("application/json"){return Err(invalid());}
  let bytes=Limited::new(req.into_body(),12000).collect().await.map_err(|_|invalid())?.to_bytes();
  let v:Value=serde_json::from_slice(&bytes).map_err(|_|invalid())?;
  let action=v["action"].as_str().ok_or_else(invalid)?.to_string();(action,v)
 };
 match (method.as_str(),action.as_str()){
 ("GET","config")=>Ok((200,json!({"enabled":true,"siteKey":cfg.site,"cpfRequired":cfg.cpf||cfg.loyalty,"enrollmentEnabled":cfg.loyalty}),vec![])),
 ("POST","otp_request")=>{
 let address=email(&v["email"])?;challenge(&http,&cfg,&v["challenge"]).await?;
 let hash=hmac(cfg.key.as_bytes(),address.as_bytes())?;reserve(&hash).await?;
 upstream(&http,&cfg,Endpoint::Request,Some(json!({"email":address,"type":"sign-in"})),None).await?;
 Ok((200,json!({"requested":true}),vec![]))
 }
 ("POST","otp_verify")=>{
 let address=email(&v["email"])?;let otp=v["otp"].as_str().filter(|s|(6..=8).contains(&s.len())&&s.bytes().all(|c|c.is_ascii_digit())).ok_or_else(invalid)?;
 let (data,cs)=upstream(&http,&cfg,Endpoint::Verify,Some(json!({"email":address,"otp":otp})),None).await?;
 let who=who(&data,false)?;
 if who.email!=address||!cs.iter().any(|(_,active)|*active){return Err(unavailable());}
 let p=profile(&cfg,&who.subject).await?;
 Ok((200,json!({"email":who.email,"profile":p}),cs.into_iter().map(|(s,_)|s).collect()))
 }
 ("POST","logout")=>{
 let clear=clearing(&cookie);
 let ok=if let Some(c)=cookie.as_deref(){upstream(&http,&cfg,Endpoint::Logout,Some(json!({})),Some(c)).await.is_ok()}else{true};
 Ok(if ok{(200,json!({"signedOut":true}),clear)}else{(503,json!({"error":"Saída remota não confirmada."}),clear)})
 }
 ("GET","state")|("POST","profile_save")=>{
 let cookie=cookie.as_deref().ok_or_else(unauthorized)?;
 let (data,_)=upstream(&http,&cfg,Endpoint::Session,None,Some(cookie)).await?;
 let who=who(&data,true)?;
 if action=="state"{Ok((200,json!({"email":who.email,"profile":profile(&cfg,&who.subject).await?}),vec![]))}
 else{Ok((200,json!({"profile":save(&cfg,&who.subject,&v).await?}),vec![]))}
 }
 _=>Err(Fail(404,"Operação desconhecida."))
 }
}
pub async fn handler(req:Request)->Result<Response<ResponseBody>,Error>{
 if !matches!(req.method().as_str(),"GET"|"POST"){return response(405,json!({"error":"Método inválido."}),vec![]);}
 let cfg=match settings(&req){Ok(v)=>v,Err(Fail(code,msg))=>return response(code,json!({"error":msg}),vec![])};
 match tokio::time::timeout(Duration::from_secs(14),run_action(req,cfg)).await{
 Ok(Ok((code,v,c)))=>response(code,v,c),
 Ok(Err(Fail(code,msg)))=>response(code,json!({"error":msg}),vec![]),
 Err(_)=>response(503,json!({"error":"Serviço temporariamente indisponível."}),vec![])
 }
}
#[cfg(test)]
mod tests{
 use super::*;
 #[test]fn legacy_hmac_vector(){assert_eq!(hmac(b"key",b"The quick brown fox jumps over the lazy dog").unwrap(),"f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");}
 #[test]fn cookie_scope(){
 let (s,active)=rewritten_cookie("better-auth.session_token=abc; Domain=example.com; Max-Age=9999999").unwrap();
 assert!(active);assert!(s.starts_with("__Host-dpc_"));assert!(s.contains("Secure; HttpOnly; SameSite=Strict; Max-Age=604800"));assert!(!s.contains("Domain"));
 assert!(rewritten_cookie("staff=abc").is_none());assert!(!rewritten_cookie("better-auth.session_token=; Max-Age=0").unwrap().1);
 }
 #[test]fn validated_identity(){assert!(who(&json!({"user":{"id":"test","email":"a@example.invalid","emailVerified":true},"session":{"userId":"other"}}),true).is_err());}
 #[test]fn profile_values(){assert_eq!(phone(&json!("+55 (51) 99999-9999")).unwrap(),"51999999999");assert!(cpf_hash("11111111111",&"a".repeat(64)).is_err());assert_eq!(clean_name(&json!("  Nome  Teste ")).unwrap(),"Nome Teste");}
}
