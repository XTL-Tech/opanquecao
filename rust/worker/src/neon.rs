use serde_json::{json, Value};
use worker::*;

pub(crate) async fn query_read(env: &Env, statement: &str, params: Value) -> Result<Value> {
    query_with_secret(env, statement, params, "DATABASE_URL").await
}

pub(crate) async fn tracking(env: &Env, id: &str) -> Result<Value> {
    query_with_secret(
        env,
        opanquecao_core::tracking::TRACKING_SQL,
        json!([id]),
        "XTL_DELIVERY_DATABASE_URL",
    )
    .await
}

// Customer qualification has a dedicated read-only database credential. It
// must never depend on whether the administration panel is enabled or fall
// back to an owner/checkout credential. Other modes preserve the legacy gate.
fn database_read_enabled(
    provider:&str, backoffice:bool, customer_hml:bool, customer_gate:bool,
    secret:&str, connection:&str, hml_host:Option<&str>,
)->bool {
    if provider!="neon"{return false;}
    if !customer_hml{return backoffice;}
    if !customer_gate||secret!="DATABASE_URL"{return false;}
    let Some(host)=hml_host else{return false;};
    let Ok(url)=Url::parse(connection) else{return false;};
    matches!(url.scheme(),"postgres"|"postgresql")
        && url.host_str()==Some(host) && host.starts_with("ep-") && host.ends_with(".neon.tech")
        && url.username()=="opq_hml_read_login" && url.password().is_some_and(|p|!p.is_empty())
        && url.path()=="/panquecao_worker_hml" && url.port().unwrap_or(5432)==5432
        && url.fragment().is_none()
        && url.query_pairs().all(|(key,value)|key=="sslmode"&&value=="require")
        && url.query_pairs().filter(|(key,_)|key=="sslmode").count()<=1
}

async fn query_with_secret(
    env: &Env,
    statement: &str,
    params: Value,
    secret: &str,
) -> Result<Value> {
    let unavailable = || Error::RustError("Database unavailable".into());

    let connection = env.secret(secret)?.to_string();
    let customer_hml=super::release_policy::hml_customer_requested(env);
    let provider=env.var("BACKOFFICE_PROVIDER")?.to_string();
    let backoffice=env.var("BACKOFFICE_ENABLED").is_ok_and(|v|v.to_string()=="true");
    let hml_host=env.var("XTL_HML_DB_HOST").ok().map(|v|v.to_string());
    if !database_read_enabled(&provider,backoffice,customer_hml,
        customer_hml&&super::release_policy::account_allowed(env),secret,&connection,hml_host.as_deref()){
        return Err(unavailable());
    }
    let parsed = Url::parse(&connection).map_err(|_| unavailable())?;

    if !matches!(parsed.scheme(), "postgres" | "postgresql")
        || parsed.username().is_empty()
        || parsed.password().is_none()
    {
        return Err(unavailable());
    }

    let host = parsed.host_str().ok_or_else(unavailable)?;

    if !host.ends_with(".neon.tech") {
        return Err(unavailable());
    }

    let (_, suffix) = host.split_once('.').ok_or_else(unavailable)?;
    let endpoint = format!("https://api.{suffix}/sql");

    let headers = Headers::new();
    headers.set("Content-Type", "application/json")?;
    headers.set("Neon-Connection-String", &connection)?;
    headers.set("Neon-Raw-Text-Output", "true")?;
    headers.set("Neon-Array-Mode", "true")?;

    let body = json!({
        "query": statement,
        "params": params
    });

    let mut init = RequestInit::new();
    init.with_method(Method::Post)
        .with_headers(headers)
        .with_redirect(RequestRedirect::Manual)
        .with_body(Some(body.to_string().into()));

    let request = Request::new_with_init(&endpoint, &init).map_err(|_| unavailable())?;

    let mut response = Fetch::Request(request)
        .send()
        .await
        .map_err(|_| unavailable())?;

    if response.status_code() != 200 {
        return Err(unavailable());
    }

    let result: Value = response.json().await.map_err(|_| unavailable())?;

    Ok(result)
}

pub async fn load_catalog(env: &Env) -> Result<Value> {
    let unavailable = || Error::RustError("Catalog unavailable".into());

    let result = query_read(
        env,
        "SELECT data::text FROM dp.catalog WHERE id=$1 LIMIT 1",
        json!(["opanquecao"]),
    )
    .await?;

    let raw = result
        .get("rows")
        .and_then(Value::as_array)
        .filter(|rows| rows.len() == 1)
        .and_then(|rows| rows.first())
        .and_then(Value::as_array)
        .and_then(|row| row.first())
        .and_then(Value::as_str)
        .ok_or_else(unavailable)?;

    let catalog: Value = serde_json::from_str(raw).map_err(|_| unavailable())?;

    if !catalog
        .get("categorias")
        .and_then(Value::as_array)
        .is_some_and(|categories| !categories.is_empty())
    {
        return Err(unavailable());
    }

    Ok(catalog)
}

#[cfg(test)]
mod read_boundary_tests {
    use super::*;
    const HOST:&str="ep-preview.c-2.sa-east-1.aws.neon.tech";
    const READ:&str="postgresql://opq_hml_read_login:fixture@ep-preview.c-2.sa-east-1.aws.neon.tech/panquecao_worker_hml?sslmode=require";
    #[test]
    fn customer_only_keeps_public_reads_without_granting_private_api(){
        assert!(database_read_enabled("neon",false,true,true,"DATABASE_URL",READ,Some(HOST)));
        assert!(database_read_enabled("neon",true,true,true,"DATABASE_URL",READ,Some(HOST)));
        assert!(!database_read_enabled("neon",true,true,false,"DATABASE_URL",READ,Some(HOST)));
        for bad in [READ.replace("opq_hml_read_login","opq_hml_owner"),READ.replace("panquecao_worker_hml","neondb"),
                    READ.replace("ep-preview","ep-other"),READ.replace("sslmode=require","sslmode=disable")]{
            assert!(!database_read_enabled("neon",true,true,true,"DATABASE_URL",&bad,Some(HOST)));
        }
        assert!(!database_read_enabled("neon",true,true,true,"XTL_DELIVERY_DATABASE_URL",READ,Some(HOST)));
        assert!(!database_read_enabled("neon",false,true,true,"DATABASE_URL",READ,None));
        assert!(!database_read_enabled("legacy",true,true,true,"DATABASE_URL",READ,Some(HOST)));
        assert!(!database_read_enabled("neon",false,false,false,"DATABASE_URL",READ,Some(HOST)));
        assert!(database_read_enabled("neon",true,false,false,"DATABASE_URL",READ,None));
        assert!(database_read_enabled("neon",true,false,false,"XTL_DELIVERY_DATABASE_URL",READ,None));
    }
}
