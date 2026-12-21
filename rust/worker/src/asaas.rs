// Linked only in the disposable integration build. No public payment endpoint.
use super::{checkout_identity, postgres};
use serde_json::json;
use worker::{Env, Headers, Method, Response};

fn valid_id(s: &str) -> bool {
    (5..=200).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

pub(super) async fn checkout(env: &Env, scenario: &str) -> worker::Result<Response> {
    let order = scenario.strip_prefix("order:");
    let types = match scenario {
        _ if order.is_some() => vec!["PIX"],
        "pix" => vec!["PIX"],
        "credit_card" => vec!["CREDIT_CARD"],
        "both" => vec!["PIX","CREDIT_CARD"],
        _ => return Response::error("Invalid scenario",400),
    };
    let actor = "fixture";
    let mut db = postgres::connect(env,"XTL_ASAAS_TEST_DATABASE_URL").await?;
    let fail = |_| worker::Error::RustError("Checkout unavailable".into());
    let tx = db.transaction().await.map_err(fail)?;
    let (reference,amount): (String,i32) = if let Some(id) = order {
        let Some(row) = tx.query_opt("SELECT ref,cents FROM dp.reserve_fixture($1::text::uuid)",
            &[&id]).await.map_err(fail)? else {
            return Response::error("Order unavailable",409);
        };
        (row.try_get(0).map_err(fail)?,row.try_get(1).map_err(fail)?)
    } else {
        // Serialize reservations, never hold the lock across an HTTP request.
        tx.query_one("SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
            &[&format!("asaas:{actor}:{scenario}")]).await.map_err(fail)?;
        let old = tx.query_opt(
            "SELECT status,provider_checkout_id FROM dp.asaas_sandbox
             WHERE order_id IS NULL AND created_by=$1 AND scenario=$2 AND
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
        (reference,500)
    };
    tx.commit().await.map_err(fail)?;
    let base = "https://checkout.example/backoffice/asaas-return.html?result=";
    let body = json!({"billingTypes":types,"chargeTypes":["DETACHED"],"minutesToExpire":30,
        "externalReference":reference,"callback":{"successUrl":format!("{base}success"),
        "cancelUrl":format!("{base}cancel"),"expiredUrl":format!("{base}expired")},
        "items":[{"name":"Disk Panquecão — Teste Sandbox","description":"Pedido fictício de homologação, não preparar","quantity":1,"value":f64::from(amount)/100.0}]});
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
        return Ok(Response::from_json(&json!({"sandbox":true,"id":id,"amountCents":amount}))?.with_status(201));
    }
    // A failed attachment leaves the committed reservation blocking duplicates.
    Response::error("Reconciliation required",503)
}

fn token_matches(expected: &str, provided: &str) -> bool {
    use hmac::{Hmac, KeyInit, Mac};
    if expected.len() < 32 || provided.is_empty() || provided.len() > 256 { return false; }
    let Ok(mut known) = Hmac::<sha2_new::Sha256>::new_from_slice(expected.as_bytes()) else {
        return false;
    };
    let mut candidate = known.clone();
    known.update(expected.as_bytes());
    candidate.update(provided.as_bytes());
    candidate.verify_slice(&known.finalize().into_bytes()).is_ok()
}

fn event_id(s: &str) -> bool {
    let (base, suffix) = s.split_once('&').unwrap_or((s,"0"));
    s.len() <= 180 && !base.is_empty() && !suffix.is_empty()
        && suffix.bytes().all(|b| b.is_ascii_digit())
        && base.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
}

async fn receive(mut req: worker::Request, env: &Env) -> Result<u16,u16> {
    let down = 503u16;
    let bad = 400u16;
    if req.method() != Method::Post { return Err(405); }
    let secret = env.secret("XTL_TEST_HOOK_TOKEN").map_err(|_| down)?.to_string();
    let token = req.headers().get("asaas-access-token").map_err(|_| bad)?.unwrap_or_default();
    if !token_matches(&secret,&token) { return Err(401); }
    let data = super::reads::bounded(req.stream().map_err(|_| bad)?,24000).await.ok_or(bad)?;
    let event = data["id"].as_str().filter(|v| event_id(v)).ok_or(bad)?;
    let provider = data["checkout"]["id"].as_str().filter(|v| valid_id(v)).ok_or(bad)?;
    let reference = match data["checkout"].get("externalReference") {
        None => None,
        Some(v) => Some(v.as_str().filter(|s| !s.is_empty() && s.len() <= 200).ok_or(bad)?),
    };
    let kind = data["event"].as_str().ok_or(bad)?;
    let next = match kind {
        "CHECKOUT_CREATED" => "active",
        "CHECKOUT_PAID" => "paid",
        "CHECKOUT_CANCELED" => "canceled",
        "CHECKOUT_EXPIRED" => "expired",
        _ => return Err(bad),
    };
    let mut db = postgres::connect(env,"XTL_ASAAS_TEST_DATABASE_URL").await.map_err(|_|down)?;
    let tx = db.transaction().await.map_err(|_|down)?;
    let row = tx.query_opt("SELECT status,order_id IS NOT NULL FROM dp.asaas_sandbox WHERE provider_checkout_id=$1
        AND (($2::text IS NULL AND order_id IS NULL) OR external_ref=$2) FOR UPDATE", &[&provider,&reference])
        .await.map_err(|_|down)?.ok_or(409u16)?;
    let status: String = row.try_get(0).map_err(|_|down)?;
    let added = tx.execute("INSERT INTO dp.asaas_events(event_id,provider_checkout_id,event_type)
        VALUES($1,$2,$3) ON CONFLICT(event_id) DO NOTHING", &[&event,&provider,&kind])
        .await.map_err(|_|down)?;
    if added == 0 {
        tx.query_opt("SELECT 1 FROM dp.asaas_events WHERE event_id=$1 AND provider_checkout_id=$2 AND event_type=$3",
            &[&event,&provider,&kind]).await.map_err(|_|down)?.ok_or(409u16)?;
    } else if matches!(status.as_str(),"active"|"creating"|"uncertain") {
        if next == "paid" && row.try_get::<_,bool>(1).map_err(|_|down)? {
            let applied: bool = tx.query_one("SELECT dp.settle_fixture($1)", &[&provider])
                .await.map_err(|_|down)?.try_get(0).map_err(|_|down)?;
            if !applied {
                tx.rollback().await.map_err(|_|down)?;
                return Err(409);
            }
        }
        tx.execute("UPDATE dp.asaas_sandbox SET status=$1,changed_at=now() WHERE provider_checkout_id=$2",
            &[&next,&provider]).await.map_err(|_|down)?;
    }
    if matches!(status.as_str(),"paid"|"expired"|"canceled") && next != "active" && status != next {
        // Preserve the contradictory event for review without undoing a terminal state.
        tx.commit().await.map_err(|_|down)?;
        return Err(409);
    }
    tx.commit().await.map_err(|_|down)?;
    Ok(200)
}

pub(super) async fn webhook(req: worker::Request, env: &Env) -> worker::Result<Response> {
    let status = receive(req,env).await.unwrap_or_else(|code| code);
    let mut res = Response::from_json(&json!({"ok":status==200}))?.with_status(status);
    res.headers_mut().set("Cache-Control","no-store")?;
    Ok(res)
}

// Only the disposable harness supplies the authenticated manager identity.
pub(super) async fn confirm_absent(env: &Env, actor: &str, id: &str) -> worker::Result<Response> {
    if !opanquecao_core::commerce::request_id(id) { return Response::error("Invalid id",400); }
    let db = postgres::connect(env,"XTL_ASAAS_TEST_DATABASE_URL").await?;
    let n = db.execute("UPDATE dp.asaas_sandbox SET reviewed_at=now(),reviewed_by=$2,
        review_note='verified_absent_by_manager',changed_at=now()
        WHERE id=$1::text::uuid AND created_by=$2 AND status='uncertain' AND reviewed_at IS NULL
        AND provider_checkout_id IS NULL AND created_at < now()-interval '2 minutes'",
        &[&id,&actor]).await.map_err(|_|worker::Error::RustError("Review unavailable".into()))?;
    if n != 1 { return Response::error("Review conflict",409); }
    Response::from_json(&json!({"reviewed":true}))
}
