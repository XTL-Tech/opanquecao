// Read-only native panel endpoints. Mutations remain in the existing dispatcher.
use super::{checkout_identity as identity, postgres, reads};
use serde_json::{json, Value};
use worker::{Env, Headers, Method, Request, Response, Result, Url};

const DOWN: &str = "Operação indisponível. Nenhuma alteração foi confirmada.";

fn enabled(env: &Env, name: &str) -> bool {
    env.var(name).is_ok_and(|v| v.to_string() == "true")
}

fn fail(status: u16, message: &str) -> Result<Response> {
    reads::reply(status, json!({"error":message}))
}

pub(super) fn origin(req: &Request, env: &Env) -> Option<String> {
    let raw = env.var("XTL_PUBLIC_ORIGIN").ok()?.to_string();
    let url = identity::https_url(&raw)?;
    if url.path() != "/" || url.port().is_some() || raw != url.origin().ascii_serialization()
        || req.url().ok()?.origin() != url.origin() {
        return None;
    }
    Some(raw)
}

fn staff_cookie(raw: &str) -> Option<String> {
    if raw.len() > 16384 { return None; }
    let mut pairs = std::collections::BTreeMap::new();
    for segment in raw.split(';') {
        if let Some((name,value)) = segment.trim().split_once('=') {
            if !identity::auth_cookie_name(name) { continue; }
            if value.is_empty() || value.len() > 3900 ||
                !value.bytes().all(|b| matches!(b,0x21|0x23..=0x2b|0x2d..=0x3a|0x3c..=0x5b|0x5d..=0x7e))
                || pairs.insert(name.to_ascii_lowercase(),(name,value)).is_some() {
                return None;
            }
        }
    }
    if pairs.is_empty() { return None; }
    Some(pairs.values().map(|(n,v)|format!("{n}={v}")).collect::<Vec<_>>().join("; "))
}

fn owner_role(role: &str, lite: bool) -> bool {
    matches!(role,"admin"|"manager") || (!lite && matches!(role,"attendant"|"kitchen"|"courier"))
}

fn configured_owner(env:&Env)->Option<String> {
    let raw=env.var("XTL_STAFF_OWNER_EMAIL").ok()?.to_string();
    let email=email_input(&json!({"email":raw}))?;
    (email==raw).then_some(email)
}

fn session_actor<'a>(value: &'a Value, owner:&str) -> Option<(&'a str,&'a str)> {
    let id = value["user"]["id"].as_str().filter(|id| (4..=150).contains(&id.len()))?;
    let email = value["user"]["email"].as_str().filter(|email| email.eq_ignore_ascii_case(owner))?;
    if value["user"]["emailVerified"] != true || value["session"]["userId"].as_str() != Some(id) {
        return None;
    }
    Some((id,email))
}

pub(super) async fn actor(req: &Request, env: &Env, site: &str) -> Result<std::result::Result<Value, Response>> {
    let Some(cookie) = req.headers().get("cookie")?.as_deref().and_then(staff_cookie) else {
        return Ok(Err(fail(401,"Faça login para continuar.")?));
    };
    let Some(owner)=configured_owner(env) else {return Ok(Err(fail(503,DOWN)?));};
    let Some(base)=auth_base(env) else { return Ok(Err(fail(503,DOWN)?)); };
    let headers=Headers::new();
    headers.set("accept","application/json")?;
    headers.set("origin",site)?;
    headers.set("cookie",&cookie)?;
    let endpoint=format!("{}/get-session",base.as_str().trim_end_matches('/'));
    let (value,_) = match identity::exchange(&endpoint,Method::Get,headers,None).await {
        Ok(result)=>result,
        Err(identity::Rejection::Unauthenticated)=>return Ok(Err(fail(401,"Sessão expirada.")?)),
        Err(_)=>return Ok(Err(fail(503,DOWN)?)),
    };
    let Some((id,email))=session_actor(&value,&owner) else { return Ok(Err(fail(403,"Acesso não autorizado.")?)); };
    staff_record(env,id,email,value["user"]["name"].as_str(),&owner).await
}

async fn staff_record(env: &Env,id: &str,email: &str,name: Option<&str>,owner:&str) -> Result<std::result::Result<Value, Response>> {
    let Ok(db)=postgres::connect(env,"XTL_SESSION_DATABASE_URL").await else { return Ok(Err(fail(503,DOWN)?)); };
    let row=match db.query_opt("SELECT email,role FROM dp.staff WHERE user_id=$1 AND active=true LIMIT 1",&[&id]).await {
        Ok(Some(row))=>row,
        Ok(None)=>return Ok(Err(fail(403,"Acesso não autorizado.")?)),
        Err(_)=>return Ok(Err(fail(503,DOWN)?)),
    };
    let stored: String=row.try_get(0).map_err(|_|worker::Error::RustError("Invalid staff record".into()))?;
    let role: String=row.try_get(1).map_err(|_|worker::Error::RustError("Invalid staff record".into()))?;
    if !stored.eq_ignore_ascii_case(owner) || !owner_role(&role,enabled(env,"LITE_ADMIN_ENABLED")||enabled(env,"DIGITAL_ORDERS_ENABLED")) {
        return Ok(Err(fail(403,"Acesso não autorizado.")?));
    }
    let name=name.filter(|n|!n.is_empty()).unwrap_or("Atendente");
    Ok(Ok(json!({"id":id,"role":role,"email":email,"name":name})))
}

async fn session(req: &Request, env: &Env, site: &str) -> Result<Response> {
    match actor(req,env,site).await? {
        Ok(actor)=>reads::reply(200,json!({"actor":actor})),
        Err(response)=>Ok(response),
    }
}

fn catalog_role(role: &str) -> bool {
    matches!(role,"admin"|"manager"|"attendant")
}

fn catalog_payload(data: Value, revision: i32, updated: String) -> Option<Value> {
    if !data["categorias"].is_array() || revision < 0 || updated.is_empty() { return None; }
    Some(json!({"catalog":{"catalog":data,"revision":revision,"updated_at":updated}}))
}

async fn catalog(req: &Request, env: &Env, site: &str) -> Result<Response> {
    let actor=match actor(req,env,site).await? {
        Ok(actor)=>actor,
        Err(response)=>return Ok(response),
    };
    if !actor["role"].as_str().is_some_and(catalog_role) {
        return fail(403,"Acesso não autorizado para este perfil.");
    }
    let Ok(db)=postgres::connect(env,"XTL_PANEL_CATALOG_DATABASE_URL").await else {return fail(503,DOWN);};
    let Ok(Some(row))=db.query_opt(
        "SELECT data,revision,to_char(updated_at AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"') FROM dp.catalog WHERE id=$1 LIMIT 1",
        &[&"opanquecao"]
    ).await else {return fail(503,DOWN);};
    let (Ok(data),Ok(revision),Ok(updated))=(row.try_get::<_,Value>(0),row.try_get::<_,i32>(1),row.try_get::<_,String>(2)) else {
        return fail(503,DOWN);
    };
    match catalog_payload(data,revision,updated) {
        Some(body)=>reads::reply(200,body),
        None=>fail(503,DOWN),
    }
}

async fn panel_dashboard(req:&Request,env:&Env,site:&str)->Result<Response>{
    if !enabled(env,"XTL_PANEL_DASHBOARD_ENABLED"){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !actor["role"].as_str().is_some_and(catalog_role){return fail(403,"Acesso não autorizado.");}
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let digital=enabled(env,"DIGITAL_ORDERS_ENABLED")||enabled(env,"UNIFIED_CPF_COMANDA_ENABLED");
    let Ok(db)=postgres::connect(env,"XTL_PANEL_DASHBOARD_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_dashboard.get($1,$2,$3)",&[&id,&owner,&digital]).await else{return fail(503,DOWN);};
    let Ok(v)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    if v["status"]==403{return fail(403,"Acesso não autorizado.");}
    if v["status"]!=200{return fail(503,DOWN);}
    let Some(mut out)=v["data"].as_object().cloned() else{return fail(503,DOWN);};
    for k in ["orders","customers","closings"]{if !out.get(k).is_some_and(Value::is_array){return fail(503,DOWN);}}
    for k in ["cash","formalCash","queueCounts"]{if !out.get(k).is_some_and(Value::is_object){return fail(503,DOWN);}}
    out.insert("actor".into(),actor);
    out.insert("lite".into(),json!(enabled(env,"LITE_ADMIN_ENABLED")||enabled(env,"DIGITAL_ORDERS_ENABLED")));
    out.insert("presentialClub".into(),json!(enabled(env,"PANQUECOINS_PRESENTIAL_ENABLED")));
    out.insert("unifiedCpf".into(),json!(enabled(env,"UNIFIED_CPF_COMANDA_ENABLED")));
    reads::reply(200,Value::Object(out))
}

async fn panel_store(req:&Request,env:&Env,site:&str,body:Option<&Value>)->Result<Response>{
    let flag=if body.is_some(){"XTL_PANEL_STORE_WRITE_ENABLED"}else{"XTL_PANEL_STORE_READ_ENABLED"};
    if !enabled(env,flag){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Horários restritos à administração.");}
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    match body{Some(body)=>super::panel_store::save(env,id,&owner,body).await,None=>super::panel_store::get(env,id,&owner).await}
}

fn valid_panel_uuid(s:&str)->bool {
    let b=s.as_bytes();
    b.len()==36 && matches!(b[14],b'1'..=b'8') && matches!(b[19],b'8'|b'9'|b'a'|b'A'|b'b'|b'B') &&
      b.iter().enumerate().all(|(i,c)|if matches!(i,8|13|18|23){*c==b'-'}else{c.is_ascii_hexdigit()})
}

fn panel_term(s:&str,max:usize)->String {
    s.split(|c:char|c.is_whitespace()||c.is_control()).filter(|s|!s.is_empty()).collect::<Vec<_>>().join(" ")
      .to_lowercase().chars().take(max).filter(|c|!matches!(*c,'%'|'_'|'\\')).collect()
}

fn panel_data_args(url:&Url,action:&str)->Option<Value> {
    let params:std::collections::BTreeMap<String,String>=url.query_pairs().map(|(k,v)|(k.into_owned(),v.into_owned())).collect();
    let get=|key:&str|params.get(key).map(String::as_str).unwrap_or("");
    match action {
        "customers"=>Some(json!({"term":panel_term(get("term"),71),"cursor":get("cursor").parse::<i64>().unwrap_or(0).clamp(0,10000)})),
        "delivery_map"=>Some(json!({})),
        "account_history"=>(4..=150).contains(&get("subject").encode_utf16().count()).then(||json!({"subject":get("subject")})),
        "events"=>valid_panel_uuid(get("id")).then(||json!({"id":get("id")})),
        "orders"=>{
            let channel=get("channel");let status=get("status");
            let before=get("before");let before_id=get("beforeId");
            let cursor=valid_panel_uuid(before_id)&&before.len()<=40&&before.contains('T')&&before.ends_with('Z');
            Some(json!({"term":panel_term(get("term"),66),"channel":if matches!(channel,"delivery"|"pickup"|"table"){channel}else{""},
              "status":if matches!(status,"pending_customer"|"awaiting_acceptance"|"accepted"|"preparing"|"returned_to_attendant"|"completed"|"out_for_delivery"|"delivered"|"cancelled"){status}else{""},
              "before":cursor.then_some(before),"beforeId":cursor.then_some(before_id)}))
        },
        _=>None
    }
}

// Only admin/manager in the existing lite/digital mode. No legacy fallback.
async fn panel_lite_read(req:&Request,env:&Env,site:&str,action:&str)->Result<Response> {
    if !enabled(env,"XTL_PANEL_LITE_READ_ENABLED"){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !(enabled(env,"LITE_ADMIN_ENABLED")||enabled(env,"DIGITAL_ORDERS_ENABLED")) ||
        !matches!(actor["role"].as_str(),Some("admin"|"manager")) {return fail(403,"Acesso restrito à administração.");}
    let Some(args)=panel_data_args(&req.url()?,action) else {return fail(400,"Conta inválida.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_LITE_READ_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_lite.read($1,$2,$3,$4)",&[&id,&owner,&action,&args]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64() {
        Some(200) if result["data"].is_array()=>{
            let field=if action=="delivery_map"{"points"}else{"orders"};
            let max=if action=="delivery_map"{500}else{100};
            let Some(rows)=result["data"].as_array().filter(|r|r.len()<=max) else{return fail(503,DOWN);};
            let data=if action=="delivery_map"{rows.iter().map(lite_map_point).collect::<Option<Vec<_>>>()}else{Some(rows.clone())};
            let Some(data)=data else{return fail(503,DOWN);};
            let mut out=serde_json::Map::new();out.insert(field.to_string(),json!(data));reads::reply(200,Value::Object(out))
        },
        Some(400)=>fail(400,"Conta inválida."),
        Some(403)=>fail(403,"Acesso restrito à administração."),
        _=>fail(503,DOWN),
    }
}

// Only the public reference, address components, and valid coordinates enter the response.
fn lite_map_point(row:&Value)->Option<Value>{
    let reference=row["ref_code"].as_str()?;
    let f=&row["fulfillment"];
    let mut parts=Vec::new();
    for key in ["street","number","neighborhood","city"] {
        match &f[key] {
            Value::String(s) if !s.is_empty()=>parts.push(s.clone()),
            Value::Number(n) if n.as_f64()!=Some(0.0)=>parts.push(n.to_string()),
            _=>{},
        }
    }
    parts.extend(["RS".to_string(),"Brasil".to_string()]);
    let loc=&f["location"];
    let location=match (loc["latitude"].as_f64(),loc["longitude"].as_f64()){
        (Some(lat),Some(lon)) if lat.is_finite()&&lon.is_finite()&&lat.abs()<=90.0&&lon.abs()<=180.0=>json!({"latitude":lat,"longitude":lon}),
        _=>Value::Null,
    };
    Some(json!({"ref":reference,"address":parts.join(", "),"location":location}))
}

async fn panel_data(req:&Request,env:&Env,site:&str,action:&str)->Result<Response> {
    if !enabled(env,"XTL_PANEL_DATA_ENABLED"){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !actor["role"].as_str().is_some_and(catalog_role){return fail(403,"Acesso não autorizado para este perfil.");}
    let Some(args)=panel_data_args(&req.url()?,action) else {return fail(400,"Identificador de pedido inválido.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else {return fail(503,DOWN);};
    let digital=enabled(env,"DIGITAL_ORDERS_ENABLED")||enabled(env,"UNIFIED_CPF_COMANDA_ENABLED");
    let Ok(db)=postgres::connect(env,"XTL_PANEL_DATA_DATABASE_URL").await else {return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_data.read($1,$2,$3,$4,$5)",&[&id,&owner,&action,&args,&digital]).await else {return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else {return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["data"].is_array()=>{let mut out=serde_json::Map::new();out.insert(action.to_string(),result["data"].clone());reads::reply(200,Value::Object(out))},
        Some(400)=>fail(400,"Identificador de pedido inválido."),
        Some(403)=>fail(403,"Acesso não autorizado."),
        _=>fail(503,DOWN),
    }
}

fn formatted_price(raw:&Value)->Option<String>{
    let cents=raw.as_u64().filter(|v|(1..=1_000_000).contains(v))?;
    Some(format!("R$ {},{:02}",cents/100,cents%100))
}

// Only the established lite/digital administrative delivery-fee operation.
type FeeArgs<'a> = (&'a str, i32, bool, Option<&'a str>, Option<i32>);
fn fee_args(body: &Value) -> Option<FeeArgs<'_>> {
    let id=body["id"].as_str().filter(|id|valid_panel_uuid(id))?;
    let cents=|v:&Value|v.as_i64().and_then(|n|i32::try_from(n).ok()).filter(|n|(0..=10000).contains(n));
    let fee=cents(&body["feeCents"])?;
    if let Some(status)=body.get("expectedStatus") {
        let status=status.as_str().filter(|s|!s.is_empty()&&s.len()<=32)?;
        let expected=body.get("expectedFee")?;
        let expected=if expected.is_null(){None}else{Some(cents(expected)?)};
        Some((id,fee,true,Some(status),expected))
    } else {Some((id,fee,false,None,None))}
}
async fn change_fee(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response> {
    if !enabled(env,"XTL_PANEL_FEE_WRITE_ENABLED") {return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED") {
        return fail(403,"Acesso restrito à administração.");
    }
    let actor=match actor(req,env,site).await? {Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")) {
        return fail(403,"Acesso restrito à administração.");
    }
    let (Some(actor_id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else {return fail(503,DOWN);};
    if body.to_string().len()>30000 {return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((order_id,fee,confirmed,expected_status,expected_fee))=fee_args(body) else {
        return fail(400,"Dados de frete inválidos.");
    };
    let Ok(db)=postgres::connect(env,"XTL_PANEL_FEE_WRITE_DATABASE_URL").await else {return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_fee.change_fee($1,$2,$3,$4,$5,$6,$7)",
        &[&actor_id,&owner,&order_id,&fee,&confirmed,&expected_status,&expected_fee]).await else {return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else {return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["order"]["request_id"].as_str().is_some_and(|id|id.eq_ignore_ascii_case(order_id))
            && result["order"]["delivery_fee_cents"].as_i64()==Some(i64::from(fee))
            =>reads::reply(200,json!({"order":result["order"]})),
        Some(400)=>fail(400,"Taxa só pode ser definida antes do aceite da entrega."),
        Some(403)=>fail(403,"Acesso restrito à administração."),
        Some(404)=>fail(404,"Pedido não encontrado."),
        Some(409)=>fail(409,"O pedido mudou. Abra a fila e confira antes de confirmar."),
        _=>fail(503,DOWN),
    }
}

type TransitionArgs<'a> = (&'a str, &'a str, bool, Option<&'a str>, Option<i32>);
fn transition_args(body:&Value)->Option<TransitionArgs<'_>> {
    let id=body["id"].as_str().filter(|id|valid_panel_uuid(id))?;
    let next=body["next"].as_str().filter(|s|matches!(*s,"awaiting_acceptance"|"accepted"|"preparing"|"returned_to_attendant"|"completed"|"out_for_delivery"|"delivered"|"cancelled"))?;
    if let Some(status)=body.get("expectedStatus") {
        let status=status.as_str().filter(|s|!s.is_empty()&&s.len()<=32)?;
        let expected=body.get("expectedFee")?;
        let fee=if expected.is_null(){None}else{
            Some(expected.as_i64().and_then(|n|i32::try_from(n).ok()).filter(|n|(0..=10000).contains(n))?)
        };
        Some((id,next,true,Some(status),fee))
    } else {Some((id,next,false,None,None))}
}

async fn transition_order(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response> {
    if !enabled(env,"XTL_PANEL_STATUS_WRITE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){
        return fail(403,"Acesso restrito à administração.");
    }
    let actor=match actor(req,env,site).await? {Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à administração.");}
    let (Some(actor_id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else {return fail(503,DOWN);};
    if body.to_string().len()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((order_id,next,confirmed,expected_status,expected_fee))=transition_args(body) else {
        return fail(400,"Dados de pedido inválidos.");
    };
    let Ok(db)=postgres::connect(env,"XTL_PANEL_STATUS_WRITE_DATABASE_URL").await else {return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_status.transition($1,$2,$3,$4,$5,$6,$7)",
        &[&actor_id,&owner,&order_id,&next,&confirmed,&expected_status,&expected_fee]).await else {return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else {return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["order"]["request_id"].as_str().is_some_and(|id|id.eq_ignore_ascii_case(order_id))
            && result["order"]["status"].as_str()==Some(next)
            =>reads::reply(200,json!({"order":result["order"]})),
        Some(400)=>fail(400,result["error"].as_str().unwrap_or("Transição de pedido inválida.")),
        Some(403)=>fail(403,"Acesso restrito à administração."),
        Some(404)=>fail(404,"Pedido não encontrado."),
        Some(409)=>fail(409,"O pedido mudou. Abra a fila e confira antes de confirmar."),
        _=>fail(503,DOWN),
    }
}

type PaidArgs<'a> = (&'a str, &'a str, bool, bool, Option<&'a str>, Option<i32>);
fn paid_args(body:&Value)->Option<PaidArgs<'_>> {
    let id=body["id"].as_str().filter(|id|valid_panel_uuid(id))?;
    let method=body["method"].as_str().filter(|method|matches!(*method,"cash"|"pix"|"credit"|"debit"|"other"))?;
    let received=body["received"].as_bool().filter(|v|*v)?;
    if let Some(status)=body.get("expectedStatus") {
        let status=status.as_str().filter(|s|!s.is_empty()&&s.len()<=32)?;
        let expected=body.get("expectedFee")?;
        let fee=if expected.is_null(){None}else{
            Some(expected.as_i64().and_then(|n|i32::try_from(n).ok()).filter(|n|(0..=10000).contains(n))?)
        };
        Some((id,method,received,true,Some(status),fee))
    } else {Some((id,method,received,false,None,None))}
}

async fn register_paid(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response> {
    if !enabled(env,"XTL_PANEL_PAID_WRITE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){
        return fail(403,"Acesso restrito à administração.");
    }
    let actor=match actor(req,env,site).await? {Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à administração.");}
    let (Some(actor_id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else {return fail(503,DOWN);};
    if body.to_string().len()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((order_id,method,received,confirmed,expected_status,expected_fee))=paid_args(body) else {
        return fail(400,"Informe a forma de pagamento e confirme o recebimento.");
    };
    let Ok(db)=postgres::connect(env,"XTL_PANEL_PAID_WRITE_DATABASE_URL").await else {return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_paid.register_received($1,$2,$3,$4,$5,$6,$7,$8)",
        &[&actor_id,&owner,&order_id,&method,&received,&confirmed,&expected_status,&expected_fee]).await else {return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else {return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["order"]["request_id"].as_str().is_some_and(|id|id.eq_ignore_ascii_case(order_id))
            && result["order"]["payment_status"]=="paid" && result["order"]["payment_method"].as_str()==Some(method)
            =>reads::reply(200,json!({"order":result["order"]})),
        Some(400)=>fail(400,result["error"].as_str().unwrap_or("Pagamento inválido.")),
        Some(403)=>fail(403,"Acesso restrito à administração."),
        Some(404)=>fail(404,"Pedido não encontrado."),
        Some(409)=>fail(409,"O pedido mudou. Abra a fila e confira antes de confirmar."),
        _=>fail(503,DOWN),
    }
}

type CustomerArgs<'a> = (Option<&'a str>,String,String,String);
fn customer_text(value:&Value,min:usize,max:usize)->Option<String> {
    let raw=if value.is_null(){""}else{value.as_str()?};
    // Match JS tidy: ASCII controls plus ECMAScript whitespace, not arbitrary Unicode separators.
    let mut clean=String::new(); let mut pending=false;
    for c in raw.chars(){
        if matches!(c,'\u{0000}'..='\u{0020}'|'\u{007f}'|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'|'\u{feff}') {
            pending=!clean.is_empty();
        }else{
            if pending {clean.push(' ');pending=false;} clean.push(c);
        }
    }
    (min..=max).contains(&clean.encode_utf16().count()).then_some(clean)
}
fn customer_args(body:&Value)->Option<CustomerArgs<'_>> {
    let id=match &body["id"] { Value::Null=>None,Value::String(s) if s.is_empty()=>None,Value::String(s) if valid_panel_uuid(s)=>Some(s.as_str()),_=>return None };
    let name=customer_text(&body["name"],2,80)?;
    let mut phone:String=body["phone"].as_str()?.bytes().filter(u8::is_ascii_digit).map(char::from).collect();
    if phone.starts_with("55")&&matches!(phone.len(),12|13){phone.drain(..2);}
    if !matches!(phone.len(),10|11)||phone.starts_with('0'){return None;}
    let notes=customer_text(&body["notes"],0,500)?;
    Some((id,name,phone,notes))
}
async fn save_customer(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response> {
    if !enabled(env,"XTL_PANEL_CUSTOMER_WRITE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à administração.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à administração.");}
    let (Some(actor_id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((id,name,phone,notes))=customer_args(body) else{return fail(400,"Confira o nome, telefone e observação do cliente.");};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_CUSTOMER_WRITE_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_customer.save($1,$2,$3,$4,$5,$6)",&[&actor_id,&owner,&id,&name,&phone,&notes]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    let c=&result["customer"];
    match result["status"].as_u64(){
        Some(200) if c["id"].as_str().is_some_and(|v|valid_panel_uuid(v)&&id.is_none_or(|expected|v.eq_ignore_ascii_case(expected))) && c["phone"].as_str()==Some(phone.as_str()) && c["name"].is_string() && c["notes"].is_string()=>reads::reply(200,json!({"customer":c})),
        Some(400)=>fail(400,"Dados do cliente inválidos."),
        Some(403)=>fail(403,"Acesso restrito à administração."),
        Some(404)=>fail(404,"Cliente não encontrado."),
        Some(409)=>fail(409,"Conflito de dados. Atualize o painel e reconcilie antes de tentar novamente."),
        _=>fail(503,DOWN),
    }
}

type AccountSearchArgs=(bool,String,String,Option<String>);
fn account_search_args(value:&Value)->Option<AccountSearchArgs>{
    let raw=if value.is_null(){""}else{value.as_str()?};
    let trimmed=raw.trim_matches(|c:char|matches!(c,'\u{0009}'..='\u{000d}'|'\u{0020}'|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'|'\u{feff}'));
    let mut units=0;let raw:String=trimmed.chars().take_while(|c|{units+=c.len_utf16();units<=80}).collect();
    if raw.chars().any(|c|c.is_control()){return None;}
    if raw.is_empty(){return Some((true,String::new(),String::new(),None));}
    let b=raw.as_bytes();
    let formatted=b.len()==14&&b[3]==b'.'&&b[7]==b'.'&&b[11]==b'-'&&b.iter().enumerate().all(|(i,c)|matches!(i,3|7|11)||c.is_ascii_digit());
    let plain=b.len()==11&&b.iter().all(u8::is_ascii_digit);
    let cpf=if formatted||plain{opanquecao_core::normalize_cpf(&raw).ok()}else{None};
    // Formatted CPF is unambiguously a CPF, never a plaintext SQL parameter or phone lookup.
    if formatted{return Some((false,String::new(),String::new(),cpf));}
    let digits=raw.bytes().filter(u8::is_ascii_digit).map(char::from).collect();
    let name=if plain{String::new()}else{raw.to_lowercase()};
    Some((false,name,digits,cpf))
}
fn account_search_projection(rows:&Value)->Option<Vec<Value>> {
    rows.as_array().filter(|rows|rows.len()<=100)?.iter().map(|r|{
        let subject=r["subject"].as_str().filter(|s|(4..=150).contains(&s.encode_utf16().count()))?;
        let name=r["name"].as_str()?;let phone=r["phone"].as_str()?;
        let suffix=r["cpf_last2"].as_str().filter(|s|s.len()==2&&s.bytes().all(|b|b.is_ascii_digit()))?;
        let count=r["orders"].as_u64()?;
        let last=r.get("last_order")?;if !last.is_null()&&!last.is_string(){return None;}
        let verified=r.get("phone_verified")?;if !verified.is_null()&&!verified.is_boolean(){return None;}
        Some(json!({"subject":subject,"name":name,"phone":phone,"cpf_last2":suffix,"phone_verified":verified,"orders":count,"last_order":last}))
    }).collect()
}
async fn account_search(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    let retired=body["action"]=="account_verify_phone";
    if !retired&&!enabled(env,"XTL_PANEL_ACCOUNT_SEARCH_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à administração.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à administração.");}
    if retired{return fail(410,"A confirmação por WhatsApp não é necessária para participar do PanqueCoins.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((all,name,digits,cpf))=account_search_args(&body["term"]) else{return fail(400,"Pesquisa inválida.");};
    let hash=match cpf{Some(cpf)=>match super::account::cpf_fingerprint(env,&cpf){Ok(h)=>Some(h),Err(_)=>return fail(503,DOWN)},None=>None};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let verified=enabled(env,"PANQUECOINS_ENROLLMENT_ENABLED");
    let Ok(db)=postgres::connect(env,"XTL_PANEL_ACCOUNT_SEARCH_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_account_search.search($1,$2,$3,$4,$5,$6,$7)",&[&id,&owner,&name,&digits,&hash,&all,&verified]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
      Some(200)=>match account_search_projection(&result["accounts"]){Some(rows)=>reads::reply(200,json!({"accounts":rows})),None=>fail(503,DOWN)},
      Some(403)=>fail(403,"Acesso restrito à administração."),Some(400)=>fail(400,"Pesquisa inválida."),_=>fail(503,DOWN),
    }
}

fn purchase_month_valid(s:&str)->bool {
    let b=s.as_bytes();
    b.len()==7&&b[4]==b'-'&&b.iter().enumerate().all(|(i,c)|i==4||c.is_ascii_digit())
        && ("2000-01"..="2100-12").contains(&s)&&matches!(&s[5..],"01"|"02"|"03"|"04"|"05"|"06"|"07"|"08"|"09"|"10"|"11"|"12")
}
fn purchase_refs(total:u64,quantity:u64,unit:&str)->Option<Value> {
    if !(1..=100000000).contains(&total)||!(1..=100000000).contains(&quantity){return None;}
    let value=|n:u64|(total*n*2+quantity)/(2*quantity);
    match unit{"un"=>Some(json!({"one":value(1)})),"g"|"ml"=>Some(json!({"hundred":value(100),"fiveHundred":value(500),"thousand":value(1000)})),_=>None}
}
fn purchases_projection(result:&Value,requested:Option<&str>)->Option<Value>{
    let month=result["month"].as_str().filter(|m|purchase_month_valid(m)&&requested.is_none_or(|s|s==*m))?;
    let records=result["records"].as_u64()?;let purchases=result["purchases"].as_u64().filter(|n|*n<=records)?;
    let total=result["total_cents"].as_str().filter(|s|!s.is_empty()&&s.bytes().all(|b|b.is_ascii_digit())&&s.parse::<u64>().is_ok())?;
    let rows=result["rows"].as_array().filter(|r|r.len()<=200&&r.len() as u64<=records)?;
    if result["limit"]!=200{return None;}
    let mut projected=Vec::with_capacity(rows.len());
    for row in rows{
        let refs=purchase_refs(row["total_cents"].as_u64()?,row["quantity_base"].as_u64()?,row["base_unit"].as_str()?)?;
        let mut out=serde_json::Map::new();
        for field in ["id","ingredient_id","purchased_on","supplier","buyer_cnpj","document_ref","quantity_base","total_cents","created_by","created_at","name","base_unit","voided_at","void_reason"]{
            out.insert(field.into(),row.get(field)?.clone());
        }
        out.insert("references".into(),refs);projected.push(Value::Object(out));
    }
    Some(json!({"month":month,"rows":projected,"purchases":purchases,"total_cents":total,"records":records,"limit":200}))
}
async fn ingredient_purchases(req:&Request,env:&Env,site:&str)->Result<Response>{
    if !enabled(env,"XTL_PANEL_PURCHASES_READ_ENABLED"){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !(enabled(env,"LITE_ADMIN_ENABLED")||enabled(env,"DIGITAL_ORDERS_ENABLED"))||!matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Somente a gestão pode acessar compras.");}
    let url=req.url()?;let month=url.query_pairs().find(|(k,_)|k=="month").map(|(_,v)|v.into_owned()).filter(|v|!v.is_empty());
    if month.as_deref().is_some_and(|s|!purchase_month_valid(s)){return fail(400,"Mês inválido.");}
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_PURCHASES_READ_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_purchases.list($1,$2,$3)",&[&id,&owner,&month]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){Some(200)=>match purchases_projection(&result,month.as_deref()){Some(v)=>reads::reply(200,v),None=>fail(503,DOWN)},Some(400)=>fail(400,"Mês inválido."),Some(403)=>fail(403,"Somente a gestão pode acessar compras."),_=>fail(503,DOWN)}
}

struct PurchaseSave<'a>{id:&'a str,name:String,name_key:String,supplier:String,unit:&'a str,quantity:u64,total:u64,date:&'a str,buyer_cnpj:Option<String>,document:String}
impl PurchaseSave<'_>{
    fn payload(&self)->Value{json!({"name":self.name,"nameKey":self.name_key,"supplier":self.supplier,"baseUnit":self.unit,"quantityBase":self.quantity,"totalCents":self.total,"purchasedOn":self.date,"buyerCnpj":self.buyer_cnpj,"documentRef":self.document})}
    fn hash(&self)->String{
        use sha2::Digest;
        // Legacy JSON.stringify uses insertion order; a sorted serde_json map would change stored hashes.
        let serialized=format!("{{\"name\":{},\"nameKey\":{},\"supplier\":{},\"baseUnit\":{},\"quantityBase\":{},\"totalCents\":{},\"purchasedOn\":{},\"buyerCnpj\":{},\"documentRef\":{}}}",
            json!(self.name),json!(self.name_key),json!(self.supplier),json!(self.unit),self.quantity,self.total,json!(self.date),json!(self.buyer_cnpj),json!(self.document));
        format!("{:x}",sha2::Sha256::digest(serialized.as_bytes()))
    }
}
fn purchase_date_valid(s:&str)->bool{
    let b=s.as_bytes();if b.len()!=10||b[4]!=b'-'||b[7]!=b'-'||!b.iter().enumerate().all(|(i,c)|matches!(i,4|7)||c.is_ascii_digit()){return false;}
    let (Ok(y),Ok(m),Ok(d))=(s[..4].parse::<u32>(),s[5..7].parse::<u32>(),s[8..].parse::<u32>()) else{return false;};
    let max=match m{1|3|5|7|8|10|12=>31,4|6|9|11=>30,2 if y%4==0&&(y%100!=0||y%400==0)=>29,2=>28,_=>0};
    y>0&&d>0&&d<=max
}
fn purchase_save_args(body:&Value)->Option<PurchaseSave<'_>>{
    use unicode_normalization::UnicodeNormalization;
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s))?;
    let name=customer_text(&body["name"],2,100)?;let name_key=name.nfc().collect::<String>().to_lowercase();
    if !(2..=100).contains(&name_key.chars().count()){return None;}
    let supplier=customer_text(&body["supplier"],2,120)?;
    let (unit,scale)=match body["unit"].as_str()?{"g"=>("g",1),"kg"=>("g",1000),"ml"=>("ml",1),"l"=>("ml",1000),"un"=>("un",1),_=>return None};
    let raw=match &body["quantity"]{Value::String(v)=>v.clone(),Value::Number(v)=>v.to_string(),_=>return None};
    let q=raw.trim().replacen(',',".",1);let (whole,frac)=match q.split_once('.') {Some((w,f)) if !f.is_empty()=>(w,f),Some(_)=>return None,None=>(q.as_str(),"")};
    if !(1..=9).contains(&whole.len())||frac.len()>3||!whole.bytes().chain(frac.bytes()).all(|b|b.is_ascii_digit()){return None;}
    let whole=whole.parse::<u64>().ok()?;let fractional=if frac.is_empty(){0}else{frac.parse::<u64>().ok()?*10u64.pow(3-frac.len() as u32)};
    let scaled=(whole*1000+fractional)*scale;if scaled%1000!=0||!(1000..=100000000000).contains(&scaled){return None;}
    let quantity=scaled/1000;
    let total=body["totalCents"].as_u64().or_else(||body["totalCents"].as_f64().filter(|v|v.fract()==0.0&&(1.0..=100000000.0).contains(v)).map(|v|v as u64)).filter(|v|(1..=100000000).contains(v))?;
    let date=body["date"].as_str().filter(|s|purchase_date_valid(s))?;
    let buyer_raw=if body["buyerCnpj"].is_null(){String::new()}else if let Some(s)=body["buyerCnpj"].as_str(){s.into()}else if let Some(n)=body["buyerCnpj"].as_number(){n.to_string()}else{return None;};
    let buyer:String=buyer_raw.chars().filter(|c|!matches!(c,'.'|'/'|'-'|'\u{0009}'..='\u{000d}'|'\u{0020}'|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'|'\u{feff}')).collect();
    let buyer_cnpj=if buyer.is_empty(){None}else if buyer.len()==14&&buyer.bytes().all(|b|b.is_ascii_digit()){Some(buyer)}else{return None;};
    let document=customer_text(&body["documentRef"],0,100)?;
    Some(PurchaseSave{id,name,name_key,supplier,unit,quantity,total,date,buyer_cnpj,document})
}
async fn ingredient_purchase_save(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_PURCHASES_WRITE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Somente a gestão pode acessar compras.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Somente a gestão pode acessar compras.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some(v)=purchase_save_args(body) else{return fail(400,"Confira os dados da compra.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_PURCHASES_WRITE_DATABASE_URL").await else{return fail(503,DOWN);};
    let payload=v.payload();let hash=v.hash();
    let Ok(row)=db.query_one("SELECT xtl_panel_purchase_save.save($1,$2,$3,$4,$5)",&[&id,&owner,&v.id,&payload,&hash]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
       Some(200)=>{
         let row=&result["purchase"];
         if !row["id"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(v.id))||row["total_cents"].as_u64()!=Some(v.total)||row["quantity_base"].as_u64()!=Some(v.quantity)||row["base_unit"].as_str()!=Some(v.unit){return fail(503,DOWN);}
         let Some(refs)=purchase_refs(v.total,v.quantity,v.unit)else{return fail(503,DOWN);};let mut out=serde_json::Map::new();
         for field in ["id","ingredient_id","purchased_on","supplier","buyer_cnpj","document_ref","quantity_base","total_cents","created_by","created_at","name","base_unit"]{let Some(value)=row.get(field)else{return fail(503,DOWN);};out.insert(field.into(),value.clone());}
         out.insert("references".into(),refs);reads::reply(200,json!({"purchase":out}))
       },Some(400)=>fail(400,"Confira os dados da compra e a data."),Some(403)=>fail(403,"Somente a gestão pode acessar compras."),Some(409)=>fail(409,"Identificador de compra já utilizado com outros dados."),_=>fail(503,DOWN),
    }
}

fn purchase_void_args(body:&Value)->Option<(&str,String)>{
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s))?;
    let reason=customer_text(&body["reason"],3,300)?;
    Some((id,reason))
}
async fn ingredient_purchase_void(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_PURCHASE_VOID_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Somente a gestão pode acessar compras.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Somente a gestão pode acessar compras.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((purchase_id,reason))=purchase_void_args(body) else{return fail(400,"Informe a compra e o motivo da correção.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_PURCHASE_VOID_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_purchase_void.void_purchase($1,$2,$3,$4)",&[&id,&owner,&purchase_id,&reason]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["ok"]==true=>reads::reply(200,json!({"ok":true})),
        Some(400)=>fail(400,"Informe a compra e o motivo da correção."),
        Some(403)=>fail(403,"Somente a gestão pode acessar compras."),
        Some(409)=>fail(409,"Compra não encontrada ou já cancelada."),_=>fail(503,DOWN),
    }
}

fn costs_projection(result:&Value,requested:Option<&str>)->Option<Value>{
    let month=result["month"].as_str().filter(|m|purchase_month_valid(m)&&requested.is_none_or(|s|s==*m))?;
    let records=result["records"].as_u64()?;
    let rows=result["rows"].as_array().filter(|r|r.len()<=200)?;
    let mut projected=Vec::with_capacity(rows.len());
    for row in rows{
        if !row["id"].as_str().is_some_and(valid_panel_uuid)||!row["amount_cents"].as_u64().is_some_and(|n|(1..=100000000).contains(&n))
           ||!matches!(row["payment_status"].as_str(),Some("paid"|"pending"|"not_applicable")){return None;}
        let mut out=serde_json::Map::new();
        for field in ["id","occurred_on","category","description","counterparty","buyer_cnpj","amount_cents","payment_status","paid_on","due_on","document_ref","note","void_reason"]{
            out.insert(field.into(),row.get(field)?.clone());
        }
        projected.push(Value::Object(out));
    }
    let mut out=serde_json::Map::new();out.insert("month".into(),json!(month));out.insert("records".into(),json!(records));out.insert("rows".into(),json!(projected));
    for field in ["expenses_cents","equipment_cents","losses_cents","lost_sales_cents"]{
        let value=result[field].as_str().filter(|v|!v.is_empty()&&v.bytes().all(|b|b.is_ascii_digit())&&v.parse::<u64>().is_ok())?;
        out.insert(field.into(),json!(value));
    }
    Some(Value::Object(out))
}
async fn operating_costs(req:&Request,env:&Env,site:&str)->Result<Response>{
    if !enabled(env,"XTL_PANEL_COSTS_READ_ENABLED"){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !(enabled(env,"LITE_ADMIN_ENABLED")||enabled(env,"DIGITAL_ORDERS_ENABLED"))||!matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    let url=req.url()?;let month=url.query_pairs().find(|(k,_)|k=="month").map(|(_,v)|v.into_owned()).filter(|v|!v.is_empty());
    if month.as_deref().is_some_and(|s|!purchase_month_valid(s)){return fail(400,"Mês inválido.");}
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_COSTS_READ_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_costs.list($1,$2,$3)",&[&id,&owner,&month]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){Some(200)=>match costs_projection(&result,month.as_deref()){Some(v)=>reads::reply(200,v),None=>fail(503,DOWN)},Some(400)=>fail(400,"Mês inválido."),Some(403)=>fail(403,"Acesso restrito à gestão."),_=>fail(503,DOWN)}
}

struct CostSave<'a>{id:&'a str,payload:Value}
impl CostSave<'_>{
    fn hash(&self)->String{
        use sha2::Digest;
        let keys=["category","occurredOn","description","amountCents","buyerCnpj","counterparty","documentRef","note","paymentStatus","paidOn","dueOn"];
        let serialized=format!("{{{}}}",keys.iter().map(|k|format!("{}:{}",json!(k),self.payload[*k])).collect::<Vec<_>>().join(","));
        format!("{:x}",sha2::Sha256::digest(serialized.as_bytes()))
    }
}
fn cost_save_args(body:&Value)->Option<CostSave<'_>>{
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s))?;
    let category=body["category"].as_str()?;
    let non_cash=match category{
        "staff"|"staff_extra"|"water"|"electricity"|"rent"|"gas"|"internet"|"maintenance"|"cleaning"|"delivery"|"payment_fee"|"tax"|"marketing"|"equipment"|"other"=>false,
        "spoilage"|"damage"|"theft"|"waste"|"lost_sale"=>true,_=>return None};
    let date=body["date"].as_str().filter(|s|purchase_date_valid(s))?;
    let description=customer_text(&body["description"],2,200)?;
    let amount=body["amountCents"].as_u64().or_else(||body["amountCents"].as_f64().filter(|v|v.fract()==0.0&&(1.0..=100000000.0).contains(v)).map(|v|v as u64)).filter(|v|(1..=100000000).contains(v))?;
    let buyer_raw=if body["buyerCnpj"].is_null(){String::new()}else if let Some(s)=body["buyerCnpj"].as_str(){s.into()}else if let Some(n)=body["buyerCnpj"].as_number(){n.to_string()}else{return None;};
    let buyer:String=buyer_raw.chars().filter(|c|!matches!(c,'.'|'/'|'-'|'\u{0009}'..='\u{000d}'|'\u{0020}'|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'|'\u{feff}')).collect();
    let buyer_cnpj=if buyer.is_empty(){None}else if buyer.len()==14&&buyer.bytes().all(|b|b.is_ascii_digit()){Some(buyer)}else{return None;};
    let status=if non_cash{"not_applicable"}else{body["paymentStatus"].as_str().filter(|s|matches!(*s,"paid"|"pending"))?};
    let paid=if status=="paid"{Some(body["paidOn"].as_str().filter(|s|purchase_date_valid(s))?)}else{None};
    let due=if non_cash||body["dueOn"].is_null()||body["dueOn"]==""{None}else{Some(body["dueOn"].as_str().filter(|s|purchase_date_valid(s))?)};
    let counterparty=customer_text(&body["counterparty"],0,120)?;
    let document=customer_text(&body["documentRef"],0,100)?;
    let note=customer_text(&body["note"],0,500)?;
    Some(CostSave{id,payload:json!({"category":category,"occurredOn":date,"description":description,"amountCents":amount,"buyerCnpj":buyer_cnpj,"counterparty":counterparty,"documentRef":document,"note":note,"paymentStatus":status,"paidOn":paid,"dueOn":due})})
}
async fn operating_cost_save(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_COST_SAVE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some(v)=cost_save_args(body) else{return fail(400,"Confira os dados do custo.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_COST_SAVE_DATABASE_URL").await else{return fail(503,DOWN);};
    let hash=v.hash();
    let Ok(row)=db.query_one("SELECT xtl_panel_cost_save.save($1,$2,$3,$4,$5)",&[&id,&owner,&v.id,&v.payload,&hash]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
      Some(200) if result["id"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(v.id))=>reads::reply(200,json!({"id":result["id"]})),
      Some(400)=>fail(400,"Confira os dados do custo e suas datas."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Identificador já utilizado com dados diferentes."),_=>fail(503,DOWN),
    }
}

fn cost_pay_args(body:&Value)->Option<(&str,&str)>{
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s))?;
    let paid=body["paidOn"].as_str().filter(|s|purchase_date_valid(s))?;
    Some((id,paid))
}
async fn operating_cost_pay(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_COST_PAY_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    let Some((cost_id,paid))=cost_pay_args(body) else{return fail(400,"Confira o registro e a data do pagamento.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_COST_PAY_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_cost_pay.pay($1,$2,$3,$4)",&[&id,&owner,&cost_id,&paid]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
      Some(200) if result["ok"]==true=>reads::reply(200,json!({"ok":true})),
      Some(400)=>fail(400,"Confira o registro e a data do pagamento."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Registro não elegível ou já baixado."),_=>fail(503,DOWN),
    }
}

fn cost_void_args(body:&Value)->Option<(&str,String)>{
    purchase_void_args(body)
}
async fn operating_cost_void(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_COST_VOID_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((cost_id,reason))=cost_void_args(body) else{return fail(400,"Informe o registro e o motivo da correção.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_COST_VOID_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_cost_void.void_record($1,$2,$3,$4)",&[&id,&owner,&cost_id,&reason]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
      Some(200) if result["ok"]==true=>reads::reply(200,json!({"ok":true})),
      Some(400)=>fail(400,"Informe o registro e o motivo da correção."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Registro não encontrado ou já corrigido."),_=>fail(503,DOWN),
    }
}

struct TreasurySave<'a>{id:&'a str,payload:Value}
impl TreasurySave<'_>{
    fn hash(&self)->String{
        use sha2::Digest;
        let keys=["cnpj","kind","description","counterparty","contractRef","dueOn","principal","charges"];
        let serialized=format!("{{{}}}",keys.iter().map(|k|format!("{}:{}",json!(k),self.payload[*k])).collect::<Vec<_>>().join(","));
        format!("{:x}",sha2::Sha256::digest(serialized.as_bytes()))
    }
}
fn treasury_cents(v:&Value)->Option<i64>{
    v.as_u64().or_else(||v.as_f64().filter(|n|n.fract()==0.0&&(0.0..=10000000000.0).contains(n)).map(|n|n as u64)).filter(|n|*n<=10000000000).map(|n|n as i64)
}
fn treasury_save_args(body:&Value)->Option<TreasurySave<'_>>{
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s))?;
    let kind=body["kind"].as_str().filter(|s|matches!(*s,"loan"|"supplier"|"other_payable"|"receivable"))?;
    let raw=match &body["cnpj"]{Value::String(s)=>s.clone(),Value::Number(n)=>n.to_string(),_=>return None};
    let cnpj=super::treasury::cnpj(&raw)?;
    let description=customer_text(&body["description"],2,200)?;
    let counterparty=customer_text(&body["counterparty"],2,120)?;
    let contract_ref=customer_text(&body["contractRef"],if kind=="loan"{1}else{0},100)?;
    let due=body["dueOn"].as_str().filter(|s|purchase_date_valid(s))?;
    let principal=treasury_cents(&body["principalCents"]).filter(|n|*n>0)?;
    let charges=if body["chargesCents"].is_null(){0}else{treasury_cents(&body["chargesCents"])?};
    Some(TreasurySave{id,payload:json!({"cnpj":cnpj,"kind":kind,"description":description,"counterparty":counterparty,"contractRef":contract_ref,"dueOn":due,"principal":principal,"charges":charges})})
}
async fn treasury_save(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_TREASURY_SAVE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some(v)=treasury_save_args(body) else{return fail(400,"Confira os dados da obrigação.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_TREASURY_SAVE_DATABASE_URL").await else{return fail(503,DOWN);};
    let hash=v.hash();
    let Ok(row)=db.query_one("SELECT xtl_panel_treasury_save.save($1,$2,$3,$4,$5)",&[&id,&owner,&v.id,&v.payload,&hash]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["id"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(v.id))=>reads::reply(200,json!({"id":result["id"]})),
        Some(400)=>fail(400,"Confira os dados da obrigação."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Identificador já utilizado com dados diferentes."),_=>fail(503,DOWN),
    }
}

fn treasury_settle_args(body:&Value)->Option<(&str,&str,&str,i64,i64)>{
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s))?;
    let obligation=body["obligationId"].as_str().filter(|s|valid_panel_uuid(s))?;
    let settled_on=body["settledOn"].as_str().filter(|s|purchase_date_valid(s))?;
    let principal=treasury_cents(&body["principalCents"])?;
    let charges=if body["chargesCents"].is_null(){0}else{treasury_cents(&body["chargesCents"])?};
    (principal+charges>0).then_some((id,obligation,settled_on,principal,charges))
}
async fn treasury_settle(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_TREASURY_SETTLE_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    let Some((settlement_id,obligation_id,on,principal,charges))=treasury_settle_args(body) else{return fail(400,"Confira data e valor da baixa.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_TREASURY_SETTLE_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_treasury_settle.settle($1,$2,$3,$4,$5,$6,$7)",&[&id,&owner,&settlement_id,&obligation_id,&on,&principal,&charges]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["id"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(settlement_id))=>reads::reply(200,json!({"id":result["id"]})),
        Some(400)=>fail(400,"Confira data e valor da baixa."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Baixa incompatível com o saldo ou registro corrigido."),_=>fail(503,DOWN),
    }
}

async fn treasury_void(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_TREASURY_VOID_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    if body.to_string().encode_utf16().count()>30000{return fail(400,"Dados inválidos ou muito extensos.");}
    let Some((obligation_id,reason))=purchase_void_args(body) else{return fail(400,"Informe o registro e o motivo da correção.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_TREASURY_VOID_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_treasury_void.void_record($1,$2,$3,$4)",&[&id,&owner,&obligation_id,&reason]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["id"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(obligation_id))=>reads::reply(200,json!({"id":result["id"]})),
        Some(400)=>fail(400,"Informe o registro e o motivo da correção."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Registro inexistente ou com baixas; reconcilie antes de corrigir."),_=>fail(503,DOWN),
    }
}

fn treasury_snapshot_args(body:&Value)->std::result::Result<(&str,String,i64,i64),&'static str>{
    let id=body["id"].as_str().filter(|s|valid_panel_uuid(s)).ok_or("Identificador inválido.")?;
    let raw=match &body["cnpj"]{Value::String(s)=>s.clone(),Value::Number(n)=>n.to_string(),_=>return Err("Informe o CNPJ responsável com 14 dígitos.")};
    let company=super::treasury::cnpj(&raw).ok_or("Informe o CNPJ responsável com 14 dígitos.")?;
    let reserve=if body["reserveCents"].is_null(){0}else{treasury_cents(&body["reserveCents"]).ok_or("Valor monetário inválido.")?};
    let v=&body["amountCents"];
    let amount=v.as_i64().or_else(||v.as_f64().filter(|n|n.fract()==0.0&&(-10000000000.0..=10000000000.0).contains(n)).map(|n|n as i64))
        .filter(|n|(-10000000000..=10000000000).contains(n)).ok_or("Saldo inválido.")?;
    Ok((id,company,amount,reserve))
}
async fn treasury_snapshot(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response>{
    if !enabled(env,"XTL_PANEL_TREASURY_SNAPSHOT_ENABLED"){return fail(503,DOWN);}
    if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED"){return fail(403,"Acesso restrito à gestão.");}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    let (snapshot_id,company,amount,reserve)=match treasury_snapshot_args(body){Ok(v)=>v,Err(message)=>return fail(400,message)};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_TREASURY_SNAPSHOT_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_treasury_snapshot.save($1,$2,$3,$4,$5,$6)",&[&id,&owner,&snapshot_id,&company,&amount,&reserve]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200) if result["id"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(snapshot_id))=>reads::reply(200,json!({"id":result["id"]})),
        Some(400)=>fail(400,"Saldo inválido."),Some(403)=>fail(403,"Acesso restrito à gestão."),Some(409)=>fail(409,"Identificador de saldo já utilizado."),_=>fail(503,DOWN),
    }
}
async fn treasury(req:&Request,env:&Env,site:&str)->Result<Response>{
    if !enabled(env,"XTL_PANEL_TREASURY_READ_ENABLED"){return fail(503,DOWN);}
    let actor=match actor(req,env,site).await?{Ok(actor)=>actor,Err(r)=>return Ok(r)};
    if !(enabled(env,"LITE_ADMIN_ENABLED")||enabled(env,"DIGITAL_ORDERS_ENABLED"))||!matches!(actor["role"].as_str(),Some("admin"|"manager")){return fail(403,"Acesso restrito à gestão.");}
    let url=req.url()?;let Some(company)=url.query_pairs().find(|(k,_)|k=="cnpj").and_then(|(_,v)|super::treasury::cnpj(&v)) else{return fail(400,"Informe o CNPJ responsável com 14 dígitos.");};
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else{return fail(503,DOWN);};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_TREASURY_READ_DATABASE_URL").await else{return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_treasury.list($1,$2,$3)",&[&id,&owner,&company]).await else{return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else{return fail(503,DOWN);};
    match result["status"].as_u64(){
        Some(200)=>match super::treasury::projection(&result,&company){Some(v)=>reads::reply(200,v),None=>fail(503,DOWN)},
        Some(400)=>fail(400,"Informe o CNPJ responsável com 14 dígitos."),Some(403)=>fail(403,"Acesso restrito à gestão."),
        Some(413)=>fail(413,"Volume de registros excede o limite seguro da consulta. Nenhum total parcial foi apresentado."),
        _=>fail(503,DOWN),
    }
}

async fn change_catalog(req:&Request,env:&Env,site:&str,body:&Value)->Result<Response> {
    if !enabled(env,"XTL_PANEL_CATALOG_WRITE_ENABLED") {return fail(503,DOWN);}
    if !env.var("CATALOG_SOURCE").is_ok_and(|v|v.to_string()=="neon"){return fail(409,"Cardápio não vinculado ao banco.");}
    let actor=match actor(req,env,site).await? {Ok(actor)=>actor,Err(response)=>return Ok(response)};
    if !matches!(actor["role"].as_str(),Some("admin"|"manager")) {return fail(403,"Acesso restrito à administração.");}
    let (Some(id),Some(owner))=(actor["id"].as_str(),configured_owner(env)) else {return fail(503,DOWN);};
    let (Some(category),Some(product))=(body["category"].as_str().filter(|s|!s.is_empty()&&s.len()<=256),body["product"].as_str().filter(|s|!s.is_empty()&&s.len()<=512)) else {return fail(400,"Seleção de produto inválida.");};
    let Some(revision)=body["revision"].as_i64().and_then(|v|i32::try_from(v).ok()).filter(|v|*v>=0) else {return fail(409,"Cardápio alterado em outra sessão.");};
    let (variant,price,available)=if body["action"]=="catalog_availability" {
        if !enabled(env,"LITE_ADMIN_ENABLED")&&!enabled(env,"DIGITAL_ORDERS_ENABLED") {return fail(403,"Acesso restrito à administração.");}
        let Some(value)=body["available"].as_bool() else {return fail(400,"Seleção de disponibilidade inválida.");};
        (None,None,Some(value))
    } else {
        let Some(variant)=body["variant"].as_str().filter(|s|s.len()<=256 && (*s=="preco"||s.starts_with("size:")||s.starts_with("acai:"))) else {return fail(400,"Opção de preço inválida.");};
        let Some(price)=formatted_price(&body["priceCents"]) else {return fail(400,"Valor monetário inválido.");};
        (Some(variant),Some(price),None)
    };
    let Ok(db)=postgres::connect(env,"XTL_PANEL_CATALOG_WRITE_DATABASE_URL").await else {return fail(503,DOWN);};
    let Ok(row)=db.query_one("SELECT xtl_panel_catalog.change_item($1,$2,$3,$4,$5,$6,$7,$8)",
      &[&id,&owner,&revision,&category,&product,&variant,&price,&available]).await else {return fail(503,DOWN);};
    let Ok(result)=row.try_get::<_,Value>(0) else {return fail(503,DOWN);};
    match result["status"].as_u64() {
        Some(200) if result["catalog"]["catalog"]["categorias"].is_array()=>reads::reply(200,json!({"catalog":result["catalog"]})),
        Some(code @ (400|403|404|409))=>fail(code as u16,result["error"].as_str().unwrap_or("Operação inválida.")),
        _=>fail(503,DOWN),
    }
}

fn logout_cookies(raw: &str) -> Vec<String> {
    if raw.len()>16384 {return Vec::new();}
    let names:std::collections::BTreeSet<&str>=raw.split(';').filter_map(|part| {
        let (name,_)=part.trim().split_once('=')?;
        (name.len()<=256 && identity::auth_cookie_name(name)).then_some(name)
    }).collect();
    names.into_iter().map(|name|format!("{name}=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0")).collect()
}

async fn logout(req: &Request, env: &Env, site: &str) -> Result<Response> {
    let raw=req.headers().get("cookie")?.unwrap_or_default();
    // Revocation is best effort; expiring local staff cookies is unconditional.
    if let (Some(cookie),Some(base))=(staff_cookie(&raw),auth_base(env)) {
        if base.path()!="/" {
            let headers=Headers::new();
            headers.set("accept","application/json")?;
            headers.set("content-type","application/json")?;
            headers.set("origin",site)?;
            headers.set("cookie",&cookie)?;
            let endpoint=format!("{}/sign-out",base.as_str().trim_end_matches('/'));
            let _=identity::exchange(&endpoint,Method::Post,headers,Some(json!({}))).await;
        }
    }
    let mut response=reads::reply(200,json!({"ok":true}))?;
    for cookie in logout_cookies(&raw) {response.headers_mut().append("Set-Cookie",&cookie)?;}
    Ok(response)
}

// The staff-only HML uses the managed auth service for its isolated database,
// never a simulated user/session or a fabricated second auth provider.
pub(super) fn hml_staff_allowed(env:&Env)->bool {
    let get=|key:&str|env.var(key).ok().map(|v|v.to_string());
    let db=|binding:&str,role:&str|env.secret(binding).ok()
        .and_then(|v|Url::parse(&v.to_string()).ok())
        .is_some_and(|u|matches!(u.scheme(),"postgres"|"postgresql") && u.username()==role
            && u.password().is_some_and(|p|!p.is_empty()) && u.path()=="/panquecao_worker_hml"
            && u.port().unwrap_or(5432)==5432
            && u.host_str().is_some_and(|host|get("XTL_HML_DB_HOST").as_deref()==Some(host)));
    let telegram=enabled(env,"XTL_HML_TELEGRAM_TEST");
    let (session_role,otp_role)=if telegram{("opq_hml_telegram_session_login","opq_hml_telegram_otp_login")}else{("opq_hml_session_login","opq_hml_staff_otp_login")};
    let bindings_ok=db("XTL_SESSION_DATABASE_URL",session_role)
        && db("XTL_STAFF_OTP_DATABASE_URL",otp_role)
        && [
            ("XTL_PANEL_DASHBOARD_ENABLED","XTL_PANEL_DASHBOARD_DATABASE_URL","opq_hml_panel_dashboard_api"),
            ("XTL_PANEL_LITE_READ_ENABLED","XTL_PANEL_LITE_READ_DATABASE_URL","opq_hml_panel_lite_api"),
            ("XTL_PANEL_DATA_ENABLED","XTL_PANEL_DATA_DATABASE_URL","opq_hml_panel_data_login"),
            ("XTL_PANEL_FEE_WRITE_ENABLED","XTL_PANEL_FEE_WRITE_DATABASE_URL","opq_hml_panel_fee_api"),
            ("XTL_PANEL_STATUS_WRITE_ENABLED","XTL_PANEL_STATUS_WRITE_DATABASE_URL","opq_hml_panel_status_api"),
            ("XTL_PANEL_PAID_WRITE_ENABLED","XTL_PANEL_PAID_WRITE_DATABASE_URL","opq_hml_panel_paid_api"),
        ].iter().all(|(flag,binding,role)|!enabled(env,flag)||db(binding,role));
    let guard=env.secret("XTL_HML_ACCESS_SECRET").ok().is_some_and(|v|{
        let x=v.to_string();x.len()==64&&x.bytes().all(|b|b.is_ascii_hexdigit())
    });
    super::hml_staff_policy::allowed(get,bindings_ok,guard)
}
pub(super) fn telegram_hml_allowed(env:&Env)->bool {
    if !enabled(env,"XTL_HML_TELEGRAM_TEST") || !hml_staff_allowed(env) {return false;}
    let get=|key:&str|env.var(key).ok().map(|v|v.to_string());
    let db=|binding:&str,role:&str|env.secret(binding).ok()
        .and_then(|v|Url::parse(&v.to_string()).ok())
        .is_some_and(|u|matches!(u.scheme(),"postgres"|"postgresql") && u.username()==role
            && u.password().is_some_and(|p|!p.is_empty()) && u.path()=="/panquecao_worker_hml"
            && u.port().unwrap_or(5432)==5432
            && u.host_str().is_some_and(|host|get("XTL_HML_DB_HOST").as_deref()==Some(host)));
    let chat=env.secret("TELEGRAM_CHAT_ID").ok().map(|v|v.to_string());
    let token=env.secret("TELEGRAM_BOT_TOKEN").ok().map(|v|v.to_string());
    let expected_chat=get("XTL_HML_TELEGRAM_CHAT_ID");
    let expected_bot=get("XTL_HML_TELEGRAM_BOT_ID");
    let safe=9_007_199_254_740_991i64;
    chat.as_deref()==expected_chat.as_deref() && chat.as_deref().and_then(|v|v.parse::<i64>().ok()).is_some_and(|v|(-safe..=-1).contains(&v))
        && token.as_deref().and_then(|v|v.split_once(':')).is_some_and(|(id,_)|Some(id)==expected_bot.as_deref()&&id.parse::<i64>().ok().is_some_and(|v|(1..=safe).contains(&v)))
        && db("XTL_TELEGRAM_PAIR_DATABASE_URL","opq_hml_telegram_pair_api")
        && db("XTL_TELEGRAM_QA_DATABASE_URL","opq_hml_telegram_qa_api")
}
fn auth_base(env: &Env) -> Option<Url> {
    let base=identity::https_url(&env.var("NEON_AUTH_BASE_URL").ok()?.to_string())?;
    if enabled(env,"XTL_HML_STAFF_TEST") {return hml_staff_allowed(env).then_some(base);}
    let customer=identity::https_url(&env.var("CUSTOMER_AUTH_BASE_URL").ok()?.to_string())?;
    (base.path()!="/" && base.as_str().trim_end_matches('/')!=customer.as_str().trim_end_matches('/')).then_some(base)
}

fn email_input(body:&Value)->Option<String> {
    let email=body["email"].as_str()?.trim().to_ascii_lowercase();
    let (local,domain)=email.split_once('@')?;
    (!local.is_empty() && !domain.is_empty() && domain.contains('.') && !domain.contains('@') &&
     email.encode_utf16().count()<=254 && !email.chars().any(|c|c.is_whitespace()||c.is_control())).then_some(email)
}

fn staff_response_cookies(raw:&[String])->Option<Vec<String>> {
    if raw.len()>32 {return None;}
    let mut used=std::collections::BTreeSet::new();
    let mut result=Vec::new();
    for line in raw {
        let mut parts=line.split(';');
        let Some((name,value))=parts.next().and_then(|p|p.trim().split_once('=')) else {continue;};
        if !identity::auth_cookie_name(name) {continue;}
        if name.len()>256 || value.is_empty() || value.len()>3900 || !value.bytes().all(|b|matches!(b,0x21|0x23..=0x2b|0x2d..=0x3a|0x3c..=0x5b|0x5d..=0x7e)) || !used.insert(name.to_ascii_lowercase()) {return None;}
        let age=parts.filter_map(|part|{
            let (key,v)=part.trim().split_once('=')?;
            if !key.eq_ignore_ascii_case("max-age") {return None;}
            v.parse::<i64>().ok()
        }).next();
        if age.is_some_and(|v|v<=0) {continue;}
        let mut cookie=format!("{name}={value}; Path=/; Secure; HttpOnly; SameSite=Strict");
        if let Some(max)=age {cookie.push_str(&format!("; Max-Age={}",max.min(604800)));}
        result.push(cookie);
    }
    (!result.is_empty()).then_some(result)
}

async fn staff_auth(env:&Env,site:&str,body:Value)->Result<Response> {
    if !enabled(env,"XTL_STAFF_AUTH_ENABLED") || !enabled(env,"BACKOFFICE_ENABLED") ||
        !env.var("BACKOFFICE_PROVIDER").is_ok_and(|v|v.to_string()=="neon") {
        return fail(503,DOWN);
    }
    let Some(base)=auth_base(env) else {return fail(503,DOWN);};
    let Some(owner)=configured_owner(env) else {return fail(503,DOWN);};
    let action=body["action"].as_str().unwrap_or("");
    let Some(email)=email_input(&body) else {return fail(400,"E-mail inválido.");};
    let (endpoint,payload)=match action {
        "request_otp"=>{
            // No enumeration or upstream delivery for an unapproved address.
            if email!=owner {return reads::reply(200,json!({"requested":true}));}
            let Ok(db)=postgres::connect(env,"XTL_STAFF_OTP_DATABASE_URL").await else {return fail(503,DOWN);};
            let Ok(row)=db.query_one("SELECT xtl_staff_auth.claim_otp($1)",&[&email]).await else {return fail(503,DOWN);};
            let Ok(claimed)=row.try_get::<_,bool>(0) else {return fail(503,DOWN);};
            if !claimed {return reads::reply(200,json!({"requested":true}));}
            ("email-otp/send-verification-otp",json!({"email":email,"type":"sign-in"}))
        },
        "login"=>{
            let Some(password)=body["password"].as_str().filter(|p|(8..=256).contains(&p.encode_utf16().count())) else {return fail(400,"Informe e-mail e senha válidos.");};
            if email!=owner {return fail(403,"Acesso restrito ao titular.");}
            ("sign-in/email",json!({"email":email,"password":password}))
        },
        "login_otp"=>{
            let Some(otp)=body["otp"].as_str().map(str::trim).filter(|s|(6..=8).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_digit())) else {return fail(400,"Informe e-mail e código de acesso válidos.");};
            if email!=owner {return fail(403,"Acesso restrito ao titular.");}
            ("sign-in/email-otp",json!({"email":email,"otp":otp}))
        },
        _=>return fail(404,"Recurso não encontrado."),
    };
    let headers=Headers::new();
    headers.set("accept","application/json")?;
    headers.set("content-type","application/json")?;
    headers.set("origin",site)?;
    let url=format!("{}/{}",base.as_str().trim_end_matches('/'),endpoint);
    let (value,cookies)=match identity::exchange(&url,Method::Post,headers,Some(payload)).await {
        Ok((v,c)) if v.get("error").is_none_or(Value::is_null)=>(v,c),
        Err(identity::Rejection::RateLimited)=>return fail(429,"Muitas tentativas. Tente mais tarde."),
        Err(identity::Rejection::Unauthenticated) if action!="request_otp"=>return fail(401,"Credenciais inválidas ou sessão expirada."),
        _=>return fail(503,DOWN),
    };
    // Never release the claim on uncertain provider failure; a code may have been sent.
    if action=="request_otp" {return reads::reply(200,json!({"requested":true}));}
    let user=&value["user"];
    let Some(id)=user["id"].as_str().filter(|s|(4..=150).contains(&s.len())) else {return fail(401,"Sessão inválida.");};
    if user["emailVerified"]!=true || !user["email"].as_str().is_some_and(|s|s.eq_ignore_ascii_case(&owner)) {return fail(403,"Acesso não autorizado.");}
    let actor=match staff_record(env,id,user["email"].as_str().unwrap_or(""),user["name"].as_str(),&owner).await? {
        Ok(actor)=>actor,Err(response)=>return Ok(response),
    };
    let Some(cookies)=staff_response_cookies(&cookies) else {return fail(503,"Sessão não recebida do provedor.");};
    let mut response=reads::reply(200,json!({"actor":actor}))?;
    for cookie in cookies {response.headers_mut().append("Set-Cookie",&cookie)?;}
    Ok(response)
}

fn safe_destination(value: &str) -> Option<String> {
    if value.is_empty() { return Some(String::new()); }
    if value.encode_utf16().count()>500 { return None; }
    let u=Url::parse(value).ok()?;
    (u.scheme()=="https" && u.host_str().is_some() && u.username().is_empty() && u.password().is_none()).then(||u.to_string())
}

fn safe_media(value: &str) -> bool {
    if value.is_empty() { return true; }
    if value.len()>180 { return false; }
    let lower=value.to_ascii_lowercase();
    let Some(file)=lower.strip_prefix("/img/parceiros/") else { return false; };
    let Some((name,ext))=file.rsplit_once('.') else { return false; };
    !name.is_empty() && name.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)) && matches!(ext,"webp"|"png"|"jpg")
}

fn playlist(rows: &Value, now: &str) -> Option<Value> {
    let rows=rows.as_array().filter(|r|r.len()<=2)?;
    let mut ads=Vec::with_capacity(rows.len());
    let mut previous=1;
    for row in rows {
        let slot=row["slot"].as_i64().filter(|s| (2..=3).contains(s) && *s>previous)?;
        previous=slot;
        let media=row["media"].as_str().filter(|s|safe_media(s))?;
        let url=safe_destination(row["url"].as_str()?)?;
        ads.push(json!({"slot":slot,"name":row["name"].as_str()?,"headline":row["headline"].as_str()?,
            "description":row["description"].as_str()?,"url":url,"media":media,
            "seconds":row["seconds"].as_i64().filter(|s|(5..=60).contains(s))?,
            "tv":row["tv"].as_bool()?,"checkout":row["checkout"].as_bool()?,"expiresAt":row["expiresAt"].as_str()?}));
    }
    Some(json!({"ads":ads,"generatedAt":now}))
}

async fn ads(env: &Env) -> Result<Response> {
    let Ok(db)=postgres::connect(env,"XTL_PLAYLIST_DATABASE_URL").await else { return fail(503,"Programação indisponível."); };
    let Ok(row)=db.query_one("SELECT xtl_public.ad_playlist(),to_char(now() AT TIME ZONE 'UTC','YYYY-MM-DD\"T\"HH24:MI:SS.MS\"Z\"')",&[]).await else {
        return fail(503,"Programação indisponível.");
    };
    let Ok(rows)=row.try_get::<_,Value>(0) else { return fail(503,"Programação indisponível."); };
    let Ok(now)=row.try_get::<_,String>(1) else { return fail(503,"Programação indisponível."); };
    match playlist(&rows,&now) {
        Some(body)=>reads::reply(200,body),
        None=>fail(503,"Programação indisponível."),
    }
}

fn status_configured(staff: &str, public: &str, auth: &str) -> bool {
    let Ok(db)=Url::parse(staff) else { return false; };
    let Some(auth)=identity::https_url(auth) else { return false; };
    matches!(db.scheme(),"postgres"|"postgresql")
        && db.host_str().is_some_and(|host|host.ends_with(".neon.tech"))
        && !db.username().is_empty() && db.password().is_some_and(|pw|!pw.is_empty())
        && staff!=public && auth.path()!="/"
}

fn status(env: &Env) -> Result<Response> {
    let hml=enabled(env,"XTL_HML_STAFF_TEST");
    let staff_binding=if hml {"XTL_SESSION_DATABASE_URL"} else {"XTL_STAFF_DATABASE_URL"};
    let staff=env.secret(staff_binding).ok().map(|v|v.to_string()).unwrap_or_default();
    let public=env.secret("DATABASE_URL").ok().map(|v|v.to_string()).unwrap_or_default();
    let auth=env.var("NEON_AUTH_BASE_URL").ok().map(|v|v.to_string()).unwrap_or_default();
    let enabled=enabled(env,"XTL_PANEL_ENABLED") && enabled(env,"XTL_STAFF_AUTH_ENABLED") && enabled(env,"BACKOFFICE_ENABLED")
        && env.var("BACKOFFICE_PROVIDER").is_ok_and(|v|v.to_string()=="neon")
        && status_configured(&staff,&public,&auth) && configured_owner(env).is_some()
        && (!hml||hml_staff_allowed(env));
    reads::reply(200,json!({"enabled":enabled,"provider":"neon"}))
}

pub(super) async fn response(mut req: Request, env: &Env) -> Result<Response> {
    let url=req.url()?;
    let mut seen=std::collections::BTreeSet::new();
    let mut actions=Vec::new();
    for (key,value) in url.query_pairs() {
        if !seen.insert(key.to_string()) { return fail(400,"Parâmetro repetido."); }
        if key=="action" { actions.push(value.into_owned()); }
    }
    if actions.len()>1 { return fail(400,"Parâmetro repetido."); }
    if req.method()==Method::Post {
        if !enabled(env,"XTL_PANEL_ENABLED") {return fail(503,DOWN);}
        let Some(site)=origin(&req,env) else {return fail(403,"Origem inválida.");};
        if req.headers().get("origin")?.as_deref()!=Some(site.as_str()) {return fail(403,"Origem inválida.");}
        if !req.headers().get("content-type")?.is_some_and(|v|v.split(';').next().is_some_and(|x|x.trim().eq_ignore_ascii_case("application/json"))) {return fail(415,"Envie JSON.");}
        let Ok(stream)=req.stream() else {return fail(400,"Dados inválidos.");};
        let Some(body)=reads::bounded(stream,120000).await else {return fail(400,"Dados inválidos.");};
        if enabled(env,"XTL_HML_STAFF_TEST") && (!hml_staff_allowed(env) ||
            !matches!(body["action"].as_str(),Some("logout"|"login"|"request_otp"|"login_otp"|"order_fee"|"order_status"|"order_paid"))) {
            return fail(503,DOWN);
        }
        if enabled(env,"XTL_HML_TELEGRAM_TEST") && !matches!(body["action"].as_str(),Some("logout"|"login"|"request_otp"|"login_otp")) {return fail(503,DOWN);}
        if body["action"]=="logout" {return logout(&req,env,&site).await;}
        if body["action"]=="order_fee" {return change_fee(&req,env,&site,&body).await;}
        if body["action"]=="order_status" {return transition_order(&req,env,&site,&body).await;}
        if body["action"]=="order_paid" {return register_paid(&req,env,&site,&body).await;}
        if body["action"]=="customer_save" {return save_customer(&req,env,&site,&body).await;}
        if body["action"]=="treasury_void" {return treasury_void(&req,env,&site,&body).await;}
        if body["action"]=="treasury_snapshot" {return treasury_snapshot(&req,env,&site,&body).await;}
        if body["action"]=="treasury_settle" {return treasury_settle(&req,env,&site,&body).await;}
        if body["action"]=="treasury_save" {return treasury_save(&req,env,&site,&body).await;}
        if body["action"]=="operating_cost_void" {return operating_cost_void(&req,env,&site,&body).await;}
        if body["action"]=="operating_cost_pay" {return operating_cost_pay(&req,env,&site,&body).await;}
        if body["action"]=="operating_cost_save" {return operating_cost_save(&req,env,&site,&body).await;}
        if body["action"]=="ingredient_purchase_save" {return ingredient_purchase_save(&req,env,&site,&body).await;}
        if body["action"]=="ingredient_purchase_void" {return ingredient_purchase_void(&req,env,&site,&body).await;}
        if matches!(body["action"].as_str(),Some("account_search"|"account_verify_phone")){return account_search(&req,env,&site,&body).await;}
        if body["action"]=="store_operations_save" {return panel_store(&req,env,&site,Some(&body)).await;}
        if matches!(body["action"].as_str(),Some("catalog_price"|"catalog_availability")) {return change_catalog(&req,env,&site,&body).await;}
        return staff_auth(env,&site,body).await;
    }
    if req.method()!=Method::Get { return fail(405,"Método inválido."); }
    if actions.is_empty() || actions[0].is_empty() || actions[0]=="status" {
        return status(env);
    }
    let public_playlist=actions[0]=="ad_playlist" && enabled(env,"XTL_PUBLIC_PLAYLIST_ENABLED");
    if (!enabled(env,"XTL_PANEL_ENABLED") && !public_playlist) || !enabled(env,"BACKOFFICE_ENABLED")
        || !env.var("BACKOFFICE_PROVIDER").is_ok_and(|v|v.to_string()=="neon") {
        return fail(503,DOWN);
    }
    let Some(site)=origin(&req,env) else { return fail(403,"Origem inválida."); };
    if enabled(env,"XTL_HML_STAFF_TEST") && !public_playlist && (!hml_staff_allowed(env)
       || !matches!(actions[0].as_str(),"session"|"catalog"|"dashboard"|"customers"|"orders"|"events"|"delivery_map"|"account_history"|"store_operations")) {
        return fail(503,DOWN);
    }
    if enabled(env,"XTL_HML_TELEGRAM_TEST") && actions[0]!="session" {return fail(503,DOWN);}
    match actions[0].as_str() {
        "session"=>session(&req,env,&site).await,
        "catalog"=>catalog(&req,env,&site).await,
        "dashboard"=>panel_dashboard(&req,env,&site).await,
        "store_operations"=>panel_store(&req,env,&site,None).await,
        "delivery_map"|"account_history"=>panel_lite_read(&req,env,&site,actions[0].as_str()).await,
        "ingredient_purchases"=>ingredient_purchases(&req,env,&site).await,
        "operating_costs"=>operating_costs(&req,env,&site).await,
        "treasury"=>treasury(&req,env,&site).await,
        "customers"|"orders"|"events"=>panel_data(&req,env,&site,actions[0].as_str()).await,
        "ad_playlist"=>ads(env).await,
        _=>fail(404,"Recurso não encontrado."),
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn cost_projection_preserves_void_history_and_decimal_totals() {
        let result=json!({"status":200,"month":"2027-01","records":0,"expenses_cents":"0","equipment_cents":"0","losses_cents":"0","lost_sales_cents":"0","rows":[{"id":"12345678-1234-4123-8123-123456789abc","occurred_on":"2027-01-03","category":"water","description":"Conta QA","counterparty":"", "buyer_cnpj":null,"amount_cents":100,"payment_status":"paid","paid_on":"2027-01-04","due_on":null,"document_ref":"","note":"","void_reason":"Erro QA","payload_hash":"should-not-return"}]});
        let out=costs_projection(&result,Some("2027-01")).unwrap();assert_eq!(out["records"],0);assert_eq!(out["rows"][0]["void_reason"],"Erro QA");assert!(out["rows"][0].get("payload_hash").is_none());assert_eq!(out["expenses_cents"],"0");
        assert!(costs_projection(&result,Some("2027-02")).is_none());
        let mut invalid=result.clone();invalid["expenses_cents"]=json!("-1");assert!(costs_projection(&invalid,None).is_none());
        invalid=result.clone();invalid["rows"]=json!(vec![result["rows"][0].clone();201]);assert!(costs_projection(&invalid,None).is_none());
    }
    #[test]
    fn purchase_void_requires_valid_id_and_normalized_reason() {
        let id="12345678-1234-4123-8123-123456789abc";
        assert_eq!(purchase_void_args(&json!({"id":id,"reason":"  Erro\n \u{00a0}QA  "})),Some((id,"Erro QA".into())));
        for bad in [json!({"id":"bad","reason":"Erro QA"}),json!({"id":id,"reason":"x"}),json!({"id":id,"reason":" ".repeat(301)}),json!({"id":id,"reason":"😀".repeat(151)}),json!({"id":id,"reason":null})]{assert!(purchase_void_args(&bad).is_none());}
        assert_eq!(purchase_void_args(&json!({"id":id,"reason":"a".repeat(300)})).unwrap().1.len(),300);
    }
    #[test]
    fn cost_void_normalizes_reason_and_rejects_invalid_uuid_or_length() {
        let id="62345678-1234-4123-8123-123456789abc";
        let b=json!({"id":id,"reason":"  Erro\n QA "});
        assert_eq!(cost_void_args(&b),Some((id,"Erro QA".into())));
        for (key,value) in [("id",json!("bad")),("reason",json!("x")),("reason",json!("😀".repeat(151))),("reason",json!(null))]{let mut bad=b.clone();bad[key]=value;assert!(cost_void_args(&bad).is_none());}
    }
    #[test]
    fn cost_pay_requires_uuid_and_real_calendar_date() {
        let b=json!({"id":"62345678-1234-4123-8123-123456789abc","paidOn":"2000-02-29"});
        assert_eq!(cost_pay_args(&b),Some(("62345678-1234-4123-8123-123456789abc","2000-02-29")));
        for (key,value) in [("id",json!("bad")),("paidOn",json!("2027-02-29")),("paidOn",json!("0000-01-01")),("paidOn",json!(null))]{let mut bad=b.clone();bad[key]=value;assert!(cost_pay_args(&bad).is_none());}
    }
    #[test]
    fn treasury_snapshot_validates_signed_balance_reserve_and_identity(){
        let b=json!({"id":"a4234567-1234-4123-8123-123456789abc","cnpj":"12.345.678/0006-00","amountCents":-10000000000i64});
        assert_eq!(treasury_snapshot_args(&b),Ok(("a4234567-1234-4123-8123-123456789abc","12345678000600".into(),-10000000000,0)));
        for (key,value) in [("id",json!("bad")),("cnpj",json!("11111111111111")),("amountCents",json!(-10000000001i64)),("amountCents",json!(10000000001i64)),("amountCents",json!(1.5)),("amountCents",json!("10")),("amountCents",json!(null)),("reserveCents",json!(-1)),("reserveCents",json!(10000000001i64)),("reserveCents",json!(1.5)),("reserveCents",json!("10"))]{
            let mut bad=b.clone();bad[key]=value;assert!(treasury_snapshot_args(&bad).is_err(),"{key}");
        }
        let mut good=b;good["amountCents"]=json!(10000000000.0);good["reserveCents"]=json!(10000000000.0);
        assert_eq!(treasury_snapshot_args(&good).unwrap().2,10000000000);
        assert_eq!(treasury_snapshot_args(&good).unwrap().3,10000000000);
    }
    #[test]
    fn treasury_settle_requires_exact_nonnegative_amounts_and_real_date() {
        let b=json!({"id":"c1234567-1234-4123-8123-123456789abc","obligationId":"d1234567-1234-4123-8123-123456789abc","settledOn":"2024-02-29","principalCents":10000000000u64,"chargesCents":0});
        assert_eq!(treasury_settle_args(&b),Some(("c1234567-1234-4123-8123-123456789abc","d1234567-1234-4123-8123-123456789abc","2024-02-29",10000000000,0)));
        for (key,value) in [("id",json!("bad")),("obligationId",json!("bad")),("settledOn",json!("2025-02-29")),("principalCents",json!(-1)),("principalCents",json!(0)),("principalCents",json!(10000000001u64)),("principalCents",json!("100")),("chargesCents",json!(1.5))] {
            let mut bad=b.clone();bad[key]=value;assert!(treasury_settle_args(&bad).is_none(),"{key}");
        }
        let mut charges=b; charges["principalCents"]=json!(0);charges["chargesCents"]=json!(500);
        assert_eq!(treasury_settle_args(&charges).unwrap().4,500);
        charges["chargesCents"]=Value::Null;charges["principalCents"]=json!(5);
        assert_eq!(treasury_settle_args(&charges).unwrap().4,0);
    }
    #[test]
    fn treasury_save_preserves_legacy_hash_and_limits() {
        let b=json!({"id":"72345678-1234-4123-8123-123456789abc","kind":"loan","cnpj":"12.345.678/0002-76","description":"  Parcela\n QA ","counterparty":" Banco QA ","contractRef":" 1/2 ","dueOn":"2099-02-28","principalCents":10000000000u64,"chargesCents":500});
        assert_eq!(treasury_save_args(&b).unwrap().hash(),"70031bb4b7ac35d6fd9a1d643d003ca0409833e161986dffd1645a9e8940fe03");
        for (key,value) in [("kind",json!("unknown")),("cnpj",json!("11111111111111")),("description",json!("x")),("counterparty",json!("x")),("contractRef",json!("")),("dueOn",json!("2099-02-29")),("principalCents",json!(0)),("principalCents",json!(10000000001u64)),("chargesCents",json!(-1)),("chargesCents",json!(1.5)),("id",json!("bad"))] {
            let mut bad=b.clone();bad[key]=value;assert!(treasury_save_args(&bad).is_none(),"{key}");
        }
        let mut supplier=b; supplier["kind"]=json!("supplier");supplier["contractRef"]=Value::Null;supplier["chargesCents"]=Value::Null;
        assert_eq!(treasury_save_args(&supplier).unwrap().payload["charges"],0);
    }
    #[test]
    fn cost_save_hash_matches_node_and_rejects_invalid() {
        let b=json!({"id":"62345678-1234-4123-8123-123456789abc","category":"equipment","date":"2000-05-03","description":"  Equipamento\n QA ","amountCents":7500,"buyerCnpj":"00.000.000/0000-00","counterparty":" Loja QA ","documentRef":"NF 1","note":" teste  QA ","paymentStatus":"paid","paidOn":"2000-05-04","dueOn":"2099-01-01"});
        let v=cost_save_args(&b).unwrap();
        assert_eq!(v.hash(),"78f9f3eae0c747022ffbef21ce65a42f5e746b71e72f5bf5e900ac0b0074dfde");
        for (key,value) in [("category",json!("unknown")),("date",json!("2027-02-29")),("amountCents",json!(0)),("amountCents",json!(1.1)),("buyerCnpj",json!("123")),("paymentStatus",json!("unknown")),("paidOn",json!(null)),("description",json!("x"))]{let mut bad=b.clone();bad[key]=value;assert!(cost_save_args(&bad).is_none(),"{key}");}
        let mut loss=b.clone();loss["category"]=json!("lost_sale");let v=cost_save_args(&loss).unwrap();assert_eq!(v.payload["paymentStatus"],"not_applicable");assert!(v.payload["paidOn"].is_null()&&v.payload["dueOn"].is_null());
    }
    #[test]
    fn purchase_save_normalizes_exactly_and_hash_matches_node() {
        let body=json!({"id":"12345678-1234-4123-8123-123456789abc","name":"  Ac\u{0327}u\u{0301}car   QA ","supplier":"Fornecedor\u{00a0}QA","unit":"kg","quantity":"0,125","totalCents":1300,"date":"2000-01-03","buyerCnpj":"00.000.000/0000-00","documentRef":" NF\n 1 "});
        let v=purchase_save_args(&body).unwrap();
        assert_eq!(v.name_key,"açúcar qa");assert_eq!(v.quantity,125);assert_eq!(v.total,1300);assert_eq!(v.buyer_cnpj.as_deref(),Some("00000000000000"));
        assert_eq!(v.hash(),"e8591b3b2d076c300cdf9ded5c63e662b2444b9aabd100e3e207290c528a0a38");
        let mut other=body.clone();other["unit"]=json!("g");other["quantity"]=json!("125");assert_eq!(purchase_save_args(&other).unwrap().hash(),v.hash());
        for (key,value) in [("quantity",json!("0.0001")),("quantity",json!("0")),("quantity",json!("100000001")),("totalCents",json!(0)),("date",json!("2027-02-29")),("buyerCnpj",json!("123")),("id",json!("bad")),("unit",json!("__proto__"))]{let mut bad=body.clone();bad[key]=value;assert!(purchase_save_args(&bad).is_none(),"{key}");}
        let mut bad=body.clone();bad["unit"]=json!("un");bad["quantity"]=json!("1,5");assert!(purchase_save_args(&bad).is_none());
    }
    #[test]
    fn purchase_month_validation_and_exact_unit_references() {
        assert!(purchase_month_valid("2000-01"));assert!(purchase_month_valid("2100-12"));
        for bad in ["1999-12","2101-01","2027-00","2027-13","2027-1","2027-01-01","x"]{assert!(!purchase_month_valid(bad));}
        assert_eq!(purchase_refs(15000,5000,"g"),Some(json!({"hundred":300,"fiveHundred":1500,"thousand":3000})));
        assert_eq!(purchase_refs(1000,3000,"ml"),Some(json!({"hundred":33,"fiveHundred":167,"thousand":333})));
        assert_eq!(purchase_refs(1,2,"un"),Some(json!({"one":1})));
        assert_eq!(purchase_refs(100000000,1,"g").unwrap()["thousand"],100000000000_u64);
        assert!(purchase_refs(1,0,"un").is_none());assert!(purchase_refs(1,1,"kg").is_none());
    }
    #[test]
    fn account_search_distinguishes_cpf_phone_and_name() {
        assert_eq!(account_search_args(&json!("  Cliente TESTE ")),Some((false,"cliente teste".into(),"".into(),None)));
        assert_eq!(account_search_args(&json!("(51) 80000-0001")),Some((false,"(51) 80000-0001".into(),"51800000001".into(),None)));
        assert_eq!(account_search_args(&json!("529.982.247-25")),Some((false,"".into(),"".into(),Some("52998224725".into()))));
        assert_eq!(account_search_args(&json!("111.111.111-11")),Some((false,"".into(),"".into(),None)));
        assert_eq!(account_search_args(&json!("52998224725")),Some((false,"".into(),"52998224725".into(),Some("52998224725".into()))));
        assert_eq!(account_search_args(&json!("")),Some((true,"".into(),"".into(),None)));
        assert!(account_search_args(&json!("%_")).is_some());
        assert!(account_search_args(&json!({"term":"x"})).is_none());
    }
    #[test]
    fn customer_input_preserves_legacy_normalization_and_limits() {
        let body=json!({"id":null,"name":"  Cliente\u{00a0}\n Fictício ","phone":"+55 (51) 80000-0001","notes":"  A\u{007f}  B "});
        assert_eq!(customer_args(&body),Some((None,"Cliente Fictício".into(),"51800000001".into(),"A B".into())));
        for bad in [json!({"name":"X","phone":"51900000001"}),json!({"name":"Cliente","phone":"01900000001"}),json!({"name":"Cliente","phone":"51900000001","id":"bad"}),json!({"name":"😀".repeat(41),"phone":"51900000001"}),json!({"name":"Cliente","phone":"51900000001","notes":"a".repeat(501)})] {
            assert!(customer_args(&bad).is_none());
        }
    }
    #[test]
    fn payment_input_requires_actual_confirmation_and_valid_method() {
        let id="12345678-1234-4123-8123-123456789abc";
        for method in ["cash","pix","credit","debit","other"] {
            let body=json!({"id":id,"method":method,"received":true});
            assert_eq!(paid_args(&body),Some((id,method,true,false,None,None)));
        }
        let body=json!({"id":id,"method":"pix","received":true,"expectedStatus":"accepted","expectedFee":1000});
        assert_eq!(paid_args(&body),Some((id,"pix",true,true,Some("accepted"),Some(1000))));
        for bad in [json!({"id":"bad","method":"pix","received":true}),json!({"id":id,"method":"transfer","received":true}),
            json!({"id":id,"method":"pix","received":false}),json!({"id":id,"method":"pix","received":"true"}),
            json!({"id":id,"method":"pix"}),json!({"id":id,"method":"pix","received":true,"expectedStatus":"accepted"}),
            json!({"id":id,"method":"pix","received":true,"expectedStatus":"accepted","expectedFee":-1})] {
            assert!(paid_args(&bad).is_none());
        }
    }
    #[test]
    fn transition_input_checks_id_state_and_snapshot() {
        let id="12345678-1234-4123-8123-123456789abc";
        let body=json!({"id":id,"next":"accepted"});
        assert_eq!(transition_args(&body),Some((id,"accepted",false,None,None)));
        let body=json!({"id":id,"next":"preparing","expectedStatus":"accepted","expectedFee":1000});
        assert_eq!(transition_args(&body),Some((id,"preparing",true,Some("accepted"),Some(1000))));
        for bad in [json!({"id":"bad","next":"accepted"}),json!({"id":id,"next":"paid"}),
            json!({"id":id,"next":"accepted","expectedStatus":"awaiting_acceptance"}),
            json!({"id":id,"next":"accepted","expectedStatus":"awaiting_acceptance","expectedFee":-1})] {
            assert!(transition_args(&bad).is_none());
        }
    }
    #[test]
    fn fee_input_preserves_legacy_bounds_and_confirmation() {
        let id="12345678-1234-4123-8123-123456789abc";
        let body=json!({"id":id,"feeCents":0});
        assert_eq!(fee_args(&body),Some((id,0,false,None,None)));
        let body=json!({"id":id,"feeCents":10000,"expectedStatus":"awaiting_acceptance","expectedFee":null});
        assert_eq!(fee_args(&body),Some((id,10000,true,Some("awaiting_acceptance"),None)));
        let body=json!({"id":id,"feeCents":1200,"expectedStatus":"awaiting_acceptance","expectedFee":1000});
        assert_eq!(fee_args(&body),Some((id,1200,true,Some("awaiting_acceptance"),Some(1000))));
        for val in [json!(-1),json!(10001),json!("100"),json!(12.5),Value::Null] {
            assert!(fee_args(&json!({"id":id,"feeCents":val})).is_none());
        }
        assert!(fee_args(&json!({"id":"bad","feeCents":100})).is_none());
        assert!(fee_args(&json!({"id":id,"feeCents":100,"expectedStatus":"accepted"})).is_none());
    }
    #[test]
    fn lite_queries_reject_invalid_subject_and_ignore_extra_map_args() {
        let url=Url::parse("https://hml.invalid/api/backoffice?action=account_history&subject=fixture-alpha").unwrap();
        assert_eq!(panel_data_args(&url,"account_history"),Some(json!({"subject":"fixture-alpha"})));
        let url=Url::parse("https://hml.invalid/api/backoffice?action=account_history&subject=x").unwrap();
        assert!(panel_data_args(&url,"account_history").is_none());
        let url=Url::parse("https://hml.invalid/api/backoffice?action=delivery_map&subject=private").unwrap();
        assert_eq!(panel_data_args(&url,"delivery_map"),Some(json!({})));
    }
    #[test]
    fn map_projection_validates_coordinates_and_drops_unrelated_fields() {
        let row=json!({"ref_code":"AABBCCDD","customer_phone":"private","fulfillment":{"street":"Rua","number":"1","city":"Nova Hartz","location":{"latitude":-29.5,"longitude":-50.9,"accuracy":2},"reference":"private"}});
        assert_eq!(lite_map_point(&row),Some(json!({"ref":"AABBCCDD","address":"Rua, 1, Nova Hartz, RS, Brasil","location":{"latitude":-29.5,"longitude":-50.9}})));
        for loc in [json!({"latitude":91,"longitude":0}),json!({"latitude":"-29","longitude":50}),json!({"latitude":0,"longitude":181}),Value::Null]{
            assert!(lite_map_point(&json!({"ref_code":"AABBCCDD","fulfillment":{"location":loc}})).unwrap()["location"].is_null());
        }
        assert!(lite_map_point(&json!({})).is_none());
    }
    #[test]
    fn panel_query_bounds() {
        assert_eq!(panel_term("  BOB  %_\\  smith ",71),"bob  smith");
        let url=Url::parse("https://hml.invalid/api/backoffice?action=orders&channel=invalid&status=bogus").unwrap();
        let q=panel_data_args(&url,"orders").unwrap();
        assert_eq!(q["status"],"");assert_eq!(q["channel"],"");assert!(q["before"].is_null());
        assert!(!valid_panel_uuid("invalid"));
        assert!(valid_panel_uuid("12345678-1234-4123-8123-123456789abc"));
    }
    #[test]
    fn catalog_cents_are_integer_and_bounded() {
        assert_eq!(formatted_price(&json!(1150)).as_deref(),Some("R$ 11,50"));
        assert_eq!(formatted_price(&json!(1)).as_deref(),Some("R$ 0,01"));
        for value in [json!(0),json!(-1),json!("100"),json!(1.5),json!(1000001)] {assert!(formatted_price(&value).is_none());}
    }
    #[test]
    fn staff_login_cookie_projection() {
        assert_eq!(email_input(&json!({"email":" FIXTURE@EXAMPLE.TEST "})).as_deref(),Some("fixture@example.test"));
        assert!(email_input(&json!({"email":"a@b@c.test"})).is_none());
        let cookies=staff_response_cookies(&["better-auth.session_token=fixture; Domain=evil.test; Max-Age=999999; SameSite=None".into(),"unrelated=private".into()]).unwrap();
        assert_eq!(cookies,vec!["better-auth.session_token=fixture; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=604800"]);
        assert!(staff_response_cookies(&["better-auth.session_token=a".into(),"Better-auth.session_token=b".into()]).is_none());
        assert!(staff_response_cookies(&["better-auth.session_token=; Max-Age=0".into()]).is_none());
    }
    #[test]
    fn catalog_and_logout_projection() {
        assert!(catalog_role("manager"));
        assert!(catalog_role("attendant"));
        assert!(!catalog_role("courier"));
        assert!(!catalog_role("kitchen"));
        assert_eq!(catalog_payload(json!({"categorias":[]}),1,"2027-01-01T00:00:00.000Z".into()).unwrap()["catalog"]["revision"],1);
        assert!(catalog_payload(json!({}),0,"now".into()).is_none());
        let cookies=logout_cookies("better-auth.session_token=one; __Host-dpc_0102=customer; other=a; better-auth.session_token=two");
        assert_eq!(cookies,vec!["better-auth.session_token=; Path=/; Secure; HttpOnly; SameSite=Strict; Max-Age=0"]);
    }
    #[test]
    fn status_configuration_isolated() {
        let staff="postgres://staff:fixture@db.neon.tech/hml";
        let public="postgres://reader:fixture@db.neon.tech/hml";
        let auth="https://auth.example.test/staff";
        assert!(status_configured(staff,public,auth));
        assert!(!status_configured(staff,staff,auth));
        assert!(!status_configured(staff,public,"https://auth.example.test/"));
        assert!(!status_configured("postgres://staff:fixture@db.example.test/hml",public,auth));
        assert!(!status_configured("",public,auth));
    }
    #[test]
    fn cookies_and_roles_are_isolated() {
        assert_eq!(staff_cookie("better-auth.session_token=abc; __Host-dpc_0102=customer").as_deref(),Some("better-auth.session_token=abc"));
        assert!(staff_cookie("better-auth.session_token=a; Better-auth.session_token=b").is_none());
        assert!(staff_cookie("__Host-dpc_0102=customer").is_none());
        assert!(owner_role("manager",true));
        assert!(!owner_role("courier",true));
        assert!(!owner_role("unknown",false));
        assert!(session_actor(&json!({"user":{"id":"abcd","email":"owner@example.test","emailVerified":true},"session":{"userId":"other"}}),"owner@example.test").is_none());
        assert!(session_actor(&json!({"user":{"id":"abcd","email":"owner@example.test","emailVerified":true},"session":{"userId":"abcd"}}),"owner@example.test").is_some());
    }
    #[test]
    fn empty_playlist_has_no_permanent_sponsor() {
        assert_eq!(playlist(&json!([]),"now").unwrap()["ads"], json!([]));
    }
    #[test]
    fn public_projection_rejects_unsafe_media_and_hides_private_fields() {
        assert!(safe_media("/img/parceiros/logo.webp"));
        assert!(!safe_media("/img/parceiros/../logo.webp"));
        assert!(safe_destination("https://user:pass@example.test/").is_none());
        let data=json!([{"slot":2,"name":"Teste","headline":"Teste","description":"","url":"https://example.test/","media":"","seconds":10,"tv":true,"checkout":false,"expiresAt":"2027-01-02T03:00:00.000Z","contact":"private"}]);
        let result=playlist(&data,"now").unwrap();
        assert_eq!(result["ads"].as_array().unwrap().len(),1);
        assert_eq!(result["ads"][0]["slot"],2);
        assert!(result["ads"][0].get("contact").is_none());
        assert!(playlist(&json!([data[0].clone(),data[0].clone()]),"now").is_none());
    }
}
