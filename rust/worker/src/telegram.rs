// Claim once, send a minimal summary, leave ambiguous outcomes for manual review.
use super::{checkout_identity, postgres};
use serde_json::{json, Value};
use worker::{Env, Headers, Method};

struct Target {
    chat: i64,
    endpoint: String,
}

impl Target {
    fn configured(env: &Env) -> Option<Self> {
        let enabled = |key: &str| env.var(key).is_ok_and(|v| v.to_string() == "true");
        if !enabled("XTL_NOTIFY_ENABLED") || !enabled("XTL_TELEGRAM_ENABLED") {
            return None;
        }
        let chat = env.secret("TELEGRAM_CHAT_ID").ok()?.to_string().parse::<i64>().ok()?;
        let token = env.secret("TELEGRAM_BOT_TOKEN").ok()?.to_string();
        let (id, key) = token.split_once(':')?;
        if chat >= 0 || id.is_empty() || !id.bytes().all(|b| b.is_ascii_digit())
            || !(30..=100).contains(&key.len())
            || !key.bytes().all(|b| b.is_ascii_alphanumeric() || b"-_".contains(&b)) {
            return None;
        }
        Some(Self { chat, endpoint: format!("https://api.telegram.org/bot{token}/sendMessage") })
    }
}

fn amount(cents: i32) -> String {
    format!("R$ {},{:02}", cents / 100, cents % 100)
}

fn payload(chat: i64, id: &str, reference: &str, items: &Value, mode: &str,
           subtotal: i32, fee: Option<i32>) -> Option<Value> {
    if !opanquecao_core::commerce::request_id(id)
        || reference != id[..8].to_ascii_uppercase() || subtotal < 0 {
        return None;
    }
    let channel = match mode {
        "pickup" => "Retirada",
        "table" => "Mesa",
        "delivery" => "Entrega",
        _ => return None,
    };
    let count = items.as_array()?.iter().try_fold(0u64, |sum, item| {
        sum.checked_add(item["quantity"].as_u64()?)
    })?;
    if count == 0 { return None; }
    // Never forward customer fields, free text, address, phone or GPS to a group.
    let total = match (mode, fee) {
        ("delivery", None) => format!("Subtotal {} · frete a confirmar", amount(subtotal)),
        ("delivery", Some(n)) if n >= 0 => format!("Total {}", amount(subtotal.checked_add(n)?)),
        ("table" | "pickup", None | Some(0)) => format!("Total {}", amount(subtotal)),
        _ => return None,
    };
    Some(json!({
        "chat_id": chat,
        "text": format!("O Panquecão · #{reference}\n{channel} · Quantidade {count}\n{total}\nConfira os detalhes no painel."),
        "reply_markup":{"inline_keyboard":[[
            {"text":"✅ Aceitar pedido","callback_data":format!("accept:{id}")},
            {"text":"❌ Negar pedido","callback_data":format!("reject:{id}")}
        ]]}
    }))
}

async fn send(target: &Target, body: Value) -> bool {
    let headers = Headers::new();
    if headers.set("content-type", "application/json").is_err() { return false; }
    let Ok((response, _)) = checkout_identity::exchange(
        &target.endpoint, Method::Post, headers, Some(body)
    ).await else { return false; };
    response["ok"] == true
        && response["result"]["chat"]["id"].as_i64() == Some(target.chat)
        && response["result"]["message_id"].as_u64().is_some_and(|id| id > 0)
}

pub(super) async fn process(env: &Env) -> worker::Result<worker::Response> {
    let target = Target::configured(env)
        .ok_or_else(|| worker::Error::RustError("Notification disabled".into()))?;
    let db = postgres::connect(env,"XTL_NOTIFY_DATABASE_URL").await?;
    let fail = |_| worker::Error::RustError("Notification unavailable".into());
    let row = db.query_opt(
        "SELECT request_id::text,ref_code,items,fulfillment->>'type',subtotal_cents,delivery_fee_cents FROM xtl_notify.claim_order()",
        &[]
    ).await.map_err(fail)?;
    let Some(row) = row else { return worker::Response::ok("empty"); };
    let id: String = row.try_get(0).map_err(fail)?;
    let body = payload(target.chat, &id, row.try_get(1).map_err(fail)?, &row.try_get(2).map_err(fail)?,
                       row.try_get(3).map_err(fail)?, row.try_get(4).map_err(fail)?,
                       row.try_get(5).map_err(fail)?);
    let sent = match body { Some(data) => send(&target, data).await, None => false };
    let outcome = if sent { "sent" } else { "uncertain" };
    let recorded: bool = db.query_one(
        "SELECT xtl_notify.finish_order($1::text::uuid,$2)", &[&id,&outcome]
    ).await.map_err(fail)?.try_get(0).map_err(fail)?;
    if !recorded { return worker::Response::error("Reconcile notification",409); }
    worker::Response::ok(outcome)
}

/// Prerequisite check only; does not contact service or read any messages.
pub(super) fn available(env: &Env) -> bool {
    Target::configured(env).is_some() &&
        env.secret("XTL_NOTIFY_DATABASE_URL").is_ok_and(|v| !v.to_string().trim().is_empty())
}

/// A pre-order may report successful submission only for its own confirmed
/// notification. The ordinary digital notification worker cannot claim it.
pub(super) async fn process_preorder(env: &Env, id: &str) -> worker::Result<String> {
    let fail = |_| worker::Error::RustError("Preorder notification unavailable".into());
    let target = Target::configured(env)
        .ok_or_else(|| worker::Error::RustError("Notification disabled".into()))?;
    let db = postgres::connect(env,"XTL_NOTIFY_DATABASE_URL").await?;
    let row = db.query_opt(
        "SELECT request_id::text,ref_code,items,fulfillment->>'type',subtotal_cents,delivery_fee_cents FROM xtl_notify.claim_preorder($1::text::uuid)",
        &[&id]
    ).await.map_err(fail)?;
    let Some(row) = row else { return Ok("pending".into()); };
    let claimed: String = row.try_get(0).map_err(fail)?;
    if claimed != id { return Ok("uncertain".into()); }
    let body = payload(target.chat, &claimed, row.try_get(1).map_err(fail)?, &row.try_get(2).map_err(fail)?,
                       row.try_get(3).map_err(fail)?, row.try_get(4).map_err(fail)?, row.try_get(5).map_err(fail)?);
    let body = body.and_then(|mut value| {
        let text = value["text"].as_str()?;
        value["text"] = json!(format!("Pré-pedido WhatsApp · aguardando cliente\n{text}"));
        Some(value)
    });
    let sent = match body { Some(data) => send(&target, data).await, None => false };
    let outcome = if sent { "sent" } else { "uncertain" };
    let recorded: bool = db.query_one(
        "SELECT xtl_notify.finish_order($1::text::uuid,$2)", &[&id,&outcome]
    ).await.map_err(fail)?.try_get(0).map_err(fail)?;
    if !recorded { return Ok("uncertain".into()); }
    Ok(outcome.into())
}
