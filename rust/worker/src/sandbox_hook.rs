// Provider callbacks may only affect standalone sandbox sessions.
// A dedicated role must have no privileges over real orders or payments.
use super::postgres;
use serde_json::json;
use worker::{Env, Method, Response};

fn valid_id(s: &str) -> bool {
    (1..=200).contains(&s.len()) && s.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b))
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
    if !env.var("ASAAS_SANDBOX_ENABLED").is_ok_and(|v| v.to_string() == "true")
        || !env.var("XTL_ASAAS_HOOK_ENABLED").is_ok_and(|v| v.to_string() == "true") {
        return Err(down);
    }
    let secret = env.secret("ASAAS_SANDBOX_WEBHOOK_TOKEN").map_err(|_| down)?.to_string();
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
    let mut db = postgres::connect(env,"XTL_ASAAS_DATABASE_URL").await.map_err(|_|down)?;
    let tx = db.transaction().await.map_err(|_|down)?;
    let row = tx.query_opt("SELECT status FROM dp.asaas_sandbox WHERE provider_checkout_id=$1
        AND order_id IS NULL AND ($2::text IS NULL OR external_ref=$2) FOR UPDATE", &[&provider,&reference])
        .await.map_err(|_|down)?.ok_or(409u16)?;
    let status: String = row.try_get(0).map_err(|_|down)?;
    let added = tx.execute("INSERT INTO dp.asaas_events(event_id,provider_checkout_id,event_type)
        VALUES($1,$2,$3) ON CONFLICT(event_id) DO NOTHING", &[&event,&provider,&kind])
        .await.map_err(|_|down)?;
    if added == 0 {
        tx.query_opt("SELECT 1 FROM dp.asaas_events WHERE event_id=$1 AND provider_checkout_id=$2 AND event_type=$3",
            &[&event,&provider,&kind]).await.map_err(|_|down)?.ok_or(409u16)?;
    } else if matches!(status.as_str(),"active"|"creating"|"uncertain") {
        tx.execute("UPDATE dp.asaas_sandbox SET status=$1,changed_at=now() WHERE provider_checkout_id=$2 AND order_id IS NULL",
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
    super::reads::reply(status, json!({"ok": status == 200}))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn validates_provider_ids_and_credentials() {
        let token = "test-only-0123456789abcdef0123456789abcdef";
        assert!(token_matches(token, token));
        assert!(!token_matches(token, "different"));
        assert!(!token_matches("short", "short"));
        assert!(event_id("evt_123&789"));
        for invalid in ["", "&9", "evt&", "evt&1&2", "evt&x", "event/123"] {
            assert!(!event_id(invalid));
        }
        assert!(valid_id("co_123-abc"));
        assert!(!valid_id("co_123&1"));
        assert!(!valid_id(&"a".repeat(201)));
    }
}
