// Claim once; scoped detail can be enabled only for receipt-bound sandbox messages.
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
        if !enabled("XTL_NOTIFY_ENABLED") || !enabled("XTL_TELEGRAM_ENABLED")
            || (enabled("XTL_TELEGRAM_DETAIL_SANDBOX") && !enabled("XTL_TELEGRAM_RECEIPTS_SANDBOX")) {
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

async fn claimed_detail(db:&tokio_postgres::Client,chat:i64,id:&str)->Option<Value>{
    let order:Option<Value>=db.query_one("SELECT xtl_notify.order_message($1::text::uuid)",&[&id])
        .await.ok()?.try_get(0).ok()?;
    super::telegram_render::render(chat,&order?)
}
fn rich(env:&Env)->bool{env.var("XTL_TELEGRAM_DETAIL_SANDBOX").is_ok_and(|v|v.to_string()=="true")}
async fn send(target: &Target, body: Value) -> Option<i64> {
    let headers = Headers::new();
    headers.set("content-type", "application/json").ok()?;
    let Ok((response, _)) = checkout_identity::exchange(
        &target.endpoint, Method::Post, headers, Some(body)
    ).await else { return None; };
    if response["ok"] != true || response["result"]["chat"]["id"].as_i64() != Some(target.chat) {return None;}
    response["result"]["message_id"].as_i64().filter(|id|(1..=9_007_199_254_740_991).contains(id))
}

async fn record(env:&Env,db:&tokio_postgres::Client,target:&Target,id:&str,message:Option<i64>)->worker::Result<String>{
    let fail=|_|worker::Error::RustError("Notification reconciliation required".into());
    let outcome=if message.is_some(){"sent"}else{"uncertain"};
    let receipts=env.var("XTL_TELEGRAM_RECEIPTS_SANDBOX").is_ok_and(|v|v.to_string()=="true");
    let row=if let Some(message)=message.filter(|_|receipts){
        db.query_one("SELECT xtl_notify.finish_order_confirmed($1::text::uuid,$2,$3)",&[&id,&target.chat,&message]).await
    }else{
        db.query_one("SELECT xtl_notify.finish_order($1::text::uuid,$2)",&[&id,&outcome]).await
    }.map_err(fail)?;
    let recorded:bool=row.try_get(0).map_err(fail)?;
    if !recorded{return Err(worker::Error::RustError("Notification reconciliation required".into()));}
    Ok(outcome.into())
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
    let body = if rich(env) {claimed_detail(&db,target.chat,&id).await} else {
        payload(target.chat, &id, row.try_get(1).map_err(fail)?, &row.try_get(2).map_err(fail)?,
                       row.try_get(3).map_err(fail)?, row.try_get(4).map_err(fail)?,
                       row.try_get(5).map_err(fail)?)
    };
    let message = match body { Some(data) => send(&target, data).await, None => None };
    match record(env,&db,&target,&id,message).await {
        Ok(outcome)=>worker::Response::ok(outcome),
        Err(_)=>worker::Response::error("Reconcile notification",409),
    }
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
    let body = if rich(env) {claimed_detail(&db,target.chat,&claimed).await} else {
        payload(target.chat, &claimed, row.try_get(1).map_err(fail)?, &row.try_get(2).map_err(fail)?,
                       row.try_get(3).map_err(fail)?, row.try_get(4).map_err(fail)?, row.try_get(5).map_err(fail)?)
        .and_then(|mut value| {
            let text=value["text"].as_str()?;
            value["text"]=json!(format!("Pré-pedido WhatsApp · aguardando cliente\n{text}"));
            Some(value)
        })
    };
    let message = match body { Some(data) => send(&target, data).await, None => None };
    record(env,&db,&target,id,message).await
}
