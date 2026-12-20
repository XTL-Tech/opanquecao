// Isolated outbound adapter. Only the disposable Worker is wired to this module.
// No public handler, production endpoint, token or cron.
use super::{checkout_identity, postgres};
use serde_json::{json, Value};
use worker::{Env, Headers, Method};

const DESTINATION: i64 = -1001234567890;
const ENDPOINT: &str = "https://telegram.invalid/botfixture/sendMessage";

fn amount(cents: i32) -> String {
    format!("R$ {},{:02}", cents / 100, cents % 100)
}

fn payload(id: &str, reference: &str, items: &Value, mode: &str,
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
        "chat_id": DESTINATION,
        "text": format!("O Panquecão · #{reference}\n{channel} · Quantidade {count}\n{total}\nConfira os detalhes no painel."),
        "reply_markup":{"inline_keyboard":[[
            {"text":"✅ Aceitar pedido","callback_data":format!("accept:{id}")},
            {"text":"❌ Negar pedido","callback_data":format!("reject:{id}")}
        ]]}
    }))
}

async fn send(body: Value) -> bool {
    let headers = Headers::new();
    if headers.set("content-type", "application/json").is_err() { return false; }
    let Ok((response, _)) = checkout_identity::exchange(
        ENDPOINT, Method::Post, headers, Some(body)
    ).await else { return false; };
    response["ok"] == true
        && response["result"]["chat"]["id"].as_i64() == Some(DESTINATION)
        && response["result"]["message_id"].as_u64().is_some_and(|id| id > 0)
}

pub(super) async fn process(env: &Env) -> worker::Result<worker::Response> {
    let db = postgres::connect(env,"XTL_NOTIFY_DATABASE_URL").await?;
    let fail = |_| worker::Error::RustError("Notification unavailable".into());
    let row = db.query_opt(
        "SELECT request_id::text,ref_code,items,fulfillment->>'type',subtotal_cents,delivery_fee_cents FROM xtl_notify.claim_order()",
        &[]
    ).await.map_err(fail)?;
    let Some(row) = row else { return worker::Response::ok("empty"); };
    let id: String = row.try_get(0).map_err(fail)?;
    let body = payload(&id, row.try_get(1).map_err(fail)?, &row.try_get(2).map_err(fail)?,
                       row.try_get(3).map_err(fail)?, row.try_get(4).map_err(fail)?,
                       row.try_get(5).map_err(fail)?);
    let sent = match body { Some(data) => send(data).await, None => false };
    let outcome = if sent { "sent" } else { "uncertain" };
    let recorded: bool = db.query_one(
        "SELECT xtl_notify.finish_order($1::text::uuid,$2)", &[&id,&outcome]
    ).await.map_err(fail)?.try_get(0).map_err(fail)?;
    if !recorded { return worker::Response::error("Reconcile notification",409); }
    worker::Response::ok(outcome)
}
