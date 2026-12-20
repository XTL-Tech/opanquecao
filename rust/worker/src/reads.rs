use futures_util::{
    future::{select, Either},
    StreamExt,
};
use opanquecao_core::tracking::*;
use serde_json::{json, Value};
use std::time::Duration;
use worker::*;

fn reply(status: u16, body: Value) -> Result<Response> {
    let h = Headers::new();
    h.set("Content-Type", "application/json; charset=utf-8")?;
    h.set("Cache-Control", "private, no-store, max-age=0")?;
    h.set("X-Content-Type-Options", "nosniff")?;
    h.set("X-Robots-Tag", "noindex, nofollow, noarchive")?;
    Ok(Response::from_json(&body)?
        .with_status(status)
        .with_headers(h))
}

pub(super) async fn bounded(mut stream: ByteStream, limit: usize) -> Option<Value> {
    let mut bytes = Vec::new();
    while let Some(chunk) = stream.next().await {
        let part = chunk.ok()?;
        if part.len() > limit - bytes.len() {
            return None;
        }
        bytes.extend_from_slice(&part);
    }
    serde_json::from_slice(&bytes).ok()
}

pub async fn delivery(mut req: Request, env: &Env) -> Result<Response> {
    if req.method() != Method::Post {
        return reply(405, json!({"error":"Método inválido"}));
    }
    let unavailable = || reply(503, json!({"error":"Acompanhamento indisponível"}));
    if !env
        .var("BACKOFFICE_ENABLED")
        .is_ok_and(|v| v.to_string() == "true")
        || !env
            .var("BACKOFFICE_PROVIDER")
            .is_ok_and(|v| v.to_string() == "neon")
        || !env.secret("DATABASE_URL").is_ok_and(|s| {
            Url::parse(&s.to_string()).is_ok_and(|u| {
                matches!(u.scheme(), "postgres" | "postgresql")
                    && u.host_str().is_some_and(|h| h.ends_with(".neon.tech"))
                    && !u.username().is_empty()
                    && u.password().is_some()
            })
        })
    {
        return unavailable();
    }
    let body = match req.stream() {
        Ok(stream) => bounded(stream, 4096).await,
        _ => None,
    };
    let Some(id) = body.as_ref().and_then(tracking_id) else {
        return reply(400, json!({"error":"Pedido inválido"}));
    };
    let Ok(data) = super::neon::query_read(env, TRACKING_SQL, json!([id])).await else {
        return unavailable();
    };
    let (code, payload) = tracking_result(&data);
    reply(code, payload)
}

pub async fn health(method: Method, env: &Env) -> Result<Response> {
    if method != Method::Get {
        return reply(405, json!({"ok":false,"error":"method_not_allowed"}));
    }
    let fail = |status: &str| reply(503, json!({"ok":false,"status":status}));
    let url = env
        .var("SUPABASE_URL")
        .map(|v| v.to_string())
        .unwrap_or_default();
    let key = env
        .secret("SUPABASE_PUBLISHABLE_KEY")
        .map(|v| v.to_string())
        .unwrap_or_default();
    if !catalog_host(&url) || key.is_empty() {
        return fail("not_configured");
    }
    let abort = AbortController::default();
    let signal = abort.signal();
    let read = async {
        let h = Headers::new();
        h.set("apikey", &key).ok()?;
        h.set("Accept", "application/json").ok()?;
        h.set("Cache-Control", "no-store").ok()?;
        let mut init = RequestInit::new();
        init.with_method(Method::Get)
            .with_headers(h)
            .with_redirect(RequestRedirect::Manual);
        let req=Request::new_with_init(&format!("{url}/rest/v1/restaurant_catalogs?select=restaurant_id&restaurant_id=eq.opanquecao&limit=1"),&init).ok()?;
        let mut res = Fetch::Request(req).send_with_signal(&signal).await.ok()?;
        if !(200..300).contains(&res.status_code()) {
            return None;
        }
        bounded(res.stream().ok()?, 4096).await
    };
    let timeout = Delay::from(Duration::from_millis(7500));
    futures_util::pin_mut!(read, timeout);
    match select(read, timeout).await {
        Either::Left((Some(data), _)) if catalog_present(&data) => {
            reply(200, json!({"ok":true,"status":"catalog_online"}))
        }
        Either::Left((Some(_), _)) => fail("catalog_missing"),
        Either::Left((None, _)) => fail("database_unavailable"),
        Either::Right(_) => {
            abort.abort();
            fail("database_unavailable")
        }
    }
}
