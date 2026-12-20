// Linked only in the disposable integration build. No public payment endpoint.
use super::{checkout_identity, postgres};
use serde_json::json;
use worker::{Env, Headers, Method, Response};

fn valid_id(s: &str) -> bool {
    (5..=200).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

pub(super) async fn checkout(env: &Env, scenario: &str) -> worker::Result<Response> {
    let types = match scenario {
        "pix" => vec!["PIX"],
        "credit_card" => vec!["CREDIT_CARD"],
        "both" => vec!["PIX","CREDIT_CARD"],
        _ => return Response::error("Invalid scenario",400),
    };
    let actor = "fixture";
    let mut db = postgres::connect(env,"XTL_ASAAS_TEST_DATABASE_URL").await?;
    let fail = |_| worker::Error::RustError("Checkout unavailable".into());
    let tx = db.transaction().await.map_err(fail)?;
    // Serialize reservations, never hold the lock across an HTTP request.
    tx.query_one("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        &[&format!("asaas:{actor}:{scenario}")]).await.map_err(fail)?;
    let old = tx.query_opt(
        "SELECT status,provider_checkout_id FROM dp.asaas_sandbox
         WHERE created_by=$1 AND scenario=$2 AND
         ((status IN ('creating','uncertain') AND reviewed_at IS NULL)
          OR (status='active' AND created_at>now()-interval '10 minutes'))
         ORDER BY (status='active'),created_at DESC LIMIT 1",
        &[&actor,&scenario]).await.map_err(fail)?;
    if let Some(row) = old {
        let status: String = row.try_get(0).map_err(fail)?;
        let id: Option<String> = row.try_get(1).map_err(fail)?;
        tx.commit().await.map_err(fail)?;
        if let Some(id) = id.filter(|s| status=="active" && valid_id(s)) {
            return Response::from_json(&json!({"sandbox":true,"reused":true,"id":id}));
        }
        return Response::error("Reconciliation required",409);
    }
    let reference: String = tx.query_one(
        "INSERT INTO dp.asaas_sandbox(external_ref,amount_cents,created_by,scenario)
         VALUES('dp-sandbox-'||gen_random_uuid()::text,500,$1,$2) RETURNING external_ref",
        &[&actor,&scenario]).await.map_err(fail)?.try_get(0).map_err(fail)?;
    tx.commit().await.map_err(fail)?;
    let base = "https://checkout.example/backoffice/asaas-return.html?result=";
    let body = json!({"billingTypes":types,"chargeTypes":["DETACHED"],"minutesToExpire":30,
        "externalReference":reference,"callback":{"successUrl":format!("{base}success"),
        "cancelUrl":format!("{base}cancel"),"expiredUrl":format!("{base}expired")},
        "items":[{"name":"Disk Panquecão — Teste Sandbox","description":"Pedido fictício de homologação, não preparar","quantity":1,"value":5}]});
    let headers = Headers::new();
    headers.set("content-type","application/json")?;
    headers.set("access_token","fixture-only")?;
    headers.set("user-agent","XTL-DiskPanquecao-Checkout-Sandbox/1.0")?;
    let result = checkout_identity::exchange("https://asaas.invalid/v3/checkouts",
        Method::Post,headers,Some(body)).await;
    let id = result.as_ref().ok().and_then(|(v,_)|v["id"].as_str()).filter(|s|valid_id(s));
    let state = if id.is_some() { "active" } else { "uncertain" };
    let written = db.execute("UPDATE dp.asaas_sandbox SET status=$2,provider_checkout_id=$3,
        changed_at=now() WHERE external_ref=$1 AND status='creating'",
        &[&reference,&state,&id]).await;
    if let (Ok(1), Some(id)) = (written,id) {
        return Ok(Response::from_json(&json!({"sandbox":true,"id":id,"amountCents":500}))?.with_status(201));
    }
    // A failed attachment leaves the committed reservation blocking duplicates.
    Response::error("Reconciliation required",503)
}
