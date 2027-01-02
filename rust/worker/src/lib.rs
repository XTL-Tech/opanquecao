mod account;
mod checkout;
mod checkout_identity;
mod neon;
mod order_config;
mod release_policy;
mod hml_guest_policy;
mod hml_staff_policy;
mod hml_customer_policy;
mod postgres;
mod reads;
mod store;
mod store_notice;
mod sandbox_hook;
mod asaas_console;
mod telegram;
mod telegram_callback;
mod telegram_render;
mod telegram_group;
mod telegram_pairing;
mod telegram_qa;
mod telegram_coupon;
mod telegram_panel;
mod nightly;
mod panel_reads;
mod treasury;
mod panel_store;

#[event(scheduled)]
pub async fn scheduled(event: ScheduledEvent, env: Env, _ctx: ScheduleContext) {
    if event.cron()=="5 2 * * *" {
        if nightly::process(&env).await.is_err() {console_error!("nightly_reconciliation_required");}
        return;
    }
    if event.cron()=="* * * * *" && env.var("XTL_CRON_OWNER").is_ok_and(|v| v.to_string() == "cloudflare") {
        if env.var("XTL_NOTIFY_ENABLED").is_ok_and(|v|v.to_string()=="true") &&
            !matches!(telegram::process(&env).await,Ok(r) if r.status_code()==200){
            console_error!("notification_reconciliation_required");
        }
        if env.var("XTL_STORE_NOTICE_ENABLED").is_ok_and(|v|v.to_string()=="true") &&
            store_notice::process(&env).await.is_err(){
            console_error!("store_notice_reconciliation_required");
        }
    }
}

use worker::*;

#[event(fetch)]
pub async fn main(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    if req.path() == "/api/telegram-approval" {
        // The edge adapter keeps the legacy route until native parity is proved.
        if req.url()?.query()==Some("setup=1"){return telegram_pairing::response(req,&env).await;}
        return telegram_callback::response(req,&env).await;
    }
    if req.path() == "/api/backoffice" {
        return panel_reads::response(req, &env).await;
    }
    if req.path() == "/api/asaas-sandbox" {
        return asaas_console::response(req,&env).await;
    }
    if req.path() == "/api/asaas-sandbox-webhook" {
        return sandbox_hook::webhook(req, &env).await;
    }
    if req.path() == "/api/order" {
        // The digital storefront has exactly one order writer.
        return reads::reply(410, serde_json::json!({"error":"Utilize o checkout digital atualizado."}));
    }
    if req.path() == "/api/customer-account" {
        return account::response(req, &env).await;
    }
    let method = req.method();
    if req.path() == "/api/whatsapp-intent" {
        let response = checkout::response(req, &env).await?;
        if response.status_code() == 201
            && env.var("XTL_NOTIFY_AFTER_COMMIT").is_ok_and(|v| v.to_string() == "true")
            && env.var("XTL_NOTIFY_ENABLED").is_ok_and(|v| v.to_string() == "true")
        {
            _ctx.wait_until(async move {
                if !matches!(telegram::process(&env).await, Ok(r) if r.status_code() == 200) {
                    console_error!("notification_reconciliation_required");
                }
            });
        }
        return Ok(response);
    }
    if req.path() == "/api/delivery-status" {
        return reads::delivery(req, &env).await;
    }
    if req.path() == "/api/health/supabase" {
        return reads::health(method, &env).await;
    }

    if req.path() == "/api/store-status" {
        return store::response(method, &env).await;
    }

    if req.path() == "/api/order-config" {
        return order_config::response(method, &env).await;
    }

    if req.path() == "/api/catalog" {
        return catalog_response(method, &env).await;
    }

    let (status, body) = if method != Method::Get && method != Method::Head {
        (405, r#"{"error":"method_not_allowed"}"#)
    } else if req.path() == "/health" {
        (
            200,
            r#"{"status":"ok","environment":"homologacao","integrations":"disabled"}"#,
        )
    } else {
        (404, r#"{"error":"not_available"}"#)
    };

    let headers = Headers::new();

    headers.set("content-type", "application/json; charset=utf-8")?;
    headers.set("cache-control", "no-store")?;
    headers.set("x-robots-tag", "noindex, nofollow, noarchive")?;
    headers.set("x-content-type-options", "nosniff")?;
    headers.set("referrer-policy", "no-referrer")?;
    headers.set(
        "content-security-policy",
        "default-src 'none'; frame-ancestors 'none'",
    )?;

    if status == 405 {
        headers.set("allow", "GET, HEAD")?;
    }

    let response = if method == Method::Head {
        Response::empty()?
    } else {
        Response::ok(body)?
    };

    Ok(response.with_status(status).with_headers(headers))
}

async fn catalog_response(method: Method, env: &Env) -> Result<Response> {
    let headers = Headers::new();
    headers.set("content-type", "application/json; charset=utf-8")?;
    headers.set("cache-control", "no-store")?;
    headers.set("x-content-type-options", "nosniff")?;
    headers.set("x-robots-tag", "noindex, nofollow, noarchive")?;

    if method != Method::Get {
        headers.set("allow", "GET")?;
        return Ok(Response::from_json(&serde_json::json!({
            "error": "Método inválido."
        }))?
        .with_status(405)
        .with_headers(headers));
    }

    let source = env.var("CATALOG_SOURCE").ok().map(|v| v.to_string());
    let catalog = match source.as_deref() {
        Some("neon") => neon::load_catalog(env).await.ok(),
        Some("file") => {
            // The bundled file is immutable for the lifetime of this Worker.
            static PUBLIC: std::sync::OnceLock<(u16, Vec<u8>)> = std::sync::OnceLock::new();
            let (status, bytes) = PUBLIC.get_or_init(|| {
                let (status, body) = catalog_payload(bundled_catalog());
                (status, body.to_string().into_bytes())
            });
            return Ok(Response::from_bytes(bytes.clone())?
                .with_status(*status)
                .with_headers(headers));
        }
        _ => None,
    };
    let (status, body) = catalog_payload(catalog);
    Ok(Response::from_json(&body)?
        .with_status(status)
        .with_headers(headers))
}

fn bundled_catalog() -> Option<serde_json::Value> {
    serde_json::from_str(include_str!("../../../cardapio.json")).ok()
}

fn catalog_payload(catalog: Option<serde_json::Value>) -> (u16, serde_json::Value) {
    match catalog.and_then(|value| opanquecao_core::public_catalog(&value).ok()) {
        Some(public) => (200, public),
        None => (
            503,
            serde_json::json!({
                "error": "Cardápio temporariamente indisponível. Tente novamente."
            }),
        ),
    }
}

#[cfg(test)]
mod catalog_tests {
    use super::*;
    use serde_json::json;

    #[test]
    fn returns_plain_filtered_catalog() {
        let input = json!({"categorias":[{"itens":[{"nome":"A"},{"nome":"B","available":false}]}]});
        assert_eq!(
            catalog_payload(Some(input)),
            (200, json!({"categorias":[{"itens":[{"nome":"A"}]}]}))
        );
    }

    #[test]
    fn missing_or_invalid_source_never_falls_back_to_file() {
        for input in [
            None,
            Some(json!({})),
            Some(json!({"categorias":[{"itens":null}]})),
        ] {
            let (status, body) = catalog_payload(input);
            assert_eq!(status, 503);
            assert!(body["error"].is_string());
            assert!(body.get("Err").is_none());
        }
    }

    #[test]
    fn bundled_menu_has_categories() {
        let (status, body) = catalog_payload(bundled_catalog());
        assert_eq!(status, 200);
        assert!(!body["categorias"].as_array().unwrap().is_empty());
    }
}

