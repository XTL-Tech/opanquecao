use crate::neon::query_read;
use opanquecao_core::commerce::{store_status, StoreClock};
use serde_json::{json, Value};
use worker::*;

const SQL: &str = "
SELECT
    jsonb_build_object(
        'time_zone', time_zone,
        'accepting_orders', accepting_orders,
        'enforce_opening_hours', enforce_opening_hours,
        'weekly_schedule', weekly_schedule,
        'holiday_exceptions', holiday_exceptions,
        'manual_state', manual_state
    )::text,
    to_char(statement_timestamp() AT TIME ZONE 'America/Sao_Paulo', 'YYYY-MM-DD'),
    extract(dow FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::int,
    (extract(hour FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::int * 60
     + extract(minute FROM statement_timestamp() AT TIME ZONE 'America/Sao_Paulo')::int),
    floor(extract(epoch FROM statement_timestamp()) * 1000)::bigint,
    floor(extract(epoch FROM manual_override_until) * 1000)::bigint
FROM dp.store_operations
WHERE restaurant_id = $1
";

async fn load(env: &Env) -> Option<Value> {
    let result = query_read(env, SQL, json!(["opanquecao"])).await.ok()?;
    let rows = result["rows"].as_array()?;

    if rows.len() != 1 {
        return None;
    }

    let row = rows.first()?.as_array()?;

    if row.len() != 6 {
        return None;
    }

    let config: Value = serde_json::from_str(row[0].as_str()?).ok()?;
    let date = row[1].as_str()?;

    let clock = StoreClock {
        date,
        weekday: row[2].as_str()?.parse().ok()?,
        minute: row[3].as_str()?.parse().ok()?,
        epoch_ms: row[4].as_str()?.parse().ok()?,
    };

    let until = if row[5].is_null() {
        None
    } else {
        Some(row[5].as_str()?.parse::<i64>().ok()?)
    };

    let status = store_status(&config, Some(clock), until);

    if !matches!(
        status.reason,
        "emergency_closed" | "manual_open" | "manual_closed"
        | "scheduled_open" | "scheduled_closed"
        | "exception_open" | "exception_closed"
    ) {
        return None;
    }

    Some(json!({
        "enabled": true,
        "open": status.open,
        "unknown": false,
        "reason": status.reason,
        "date": date,
        "weeklySchedule": config["weekly_schedule"],
        "canSubscribe": false,
        "demoAvailable": false,
        "timeZone": "America/Sao_Paulo",
        "message": if status.open {
            "Loja aberta"
        } else {
            "Loja fechada no momento. Consulte o cardápio."
        }
    }))
}

pub async fn response(method: Method, env: &Env) -> Result<Response> {
    let headers = Headers::new();
    headers.set("content-type", "application/json; charset=utf-8")?;
    headers.set("cache-control", "no-store")?;
    headers.set("x-content-type-options", "nosniff")?;
    headers.set("x-robots-tag", "noindex, nofollow, noarchive")?;

    let (status, body) = if method != Method::Get {
        headers.set("allow", "GET")?;
        (405, json!({"error": "Método inválido"}))
    } else {
        match load(env).await {
            Some(body) => (200, body),
            None => (503, json!({
                "enabled": true,
                "open": false,
                "unknown": true,
                "canSubscribe": false,
                "demoAvailable": false,
                "timeZone": "America/Sao_Paulo",
                "message": "Não foi possível confirmar o horário da loja."
            }))
        }
    };

    Ok(Response::from_json(&body)?
        .with_status(status)
        .with_headers(headers))
}
