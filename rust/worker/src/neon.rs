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

async fn query_with_secret(
    env: &Env,
    statement: &str,
    params: Value,
    secret: &str,
) -> Result<Value> {
    let unavailable = || Error::RustError("Database unavailable".into());

    if env.var("BACKOFFICE_ENABLED")?.to_string() != "true"
        || env.var("BACKOFFICE_PROVIDER")?.to_string() != "neon"
    {
        return Err(unavailable());
    }

    let connection = env.secret(secret)?.to_string();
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
