mod checkout;
mod checkout_identity;
mod neon;
mod order_config;
mod postgres;
mod reads;
mod store;

use worker::*;

#[event(fetch)]
pub async fn main(req: Request, env: Env, _ctx: Context) -> Result<Response> {
    let method = req.method();
    // Account provider remains disabled. Never accept OTP or profile writes.
    if req.path() == "/api/customer-account" {
        let (status, error) = match method {
            Method::Get | Method::Post => (503, "Serviço temporariamente indisponível."),
            _ => (405, "Método inválido."),
        };
        let mut res = Response::from_json(&serde_json::json!({"error": error}))?.with_status(status);
        let h = res.headers_mut();
        h.set("Cache-Control", "private, no-store, max-age=0")?;
        h.set("X-Content-Type-Options", "nosniff")?;
        h.set("X-Robots-Tag", "noindex, nofollow, noarchive")?;
        if status == 405 {
            h.set("Allow", "GET, POST")?;
        }
        return Ok(res);
    }
    if req.path() == "/api/whatsapp-intent" {
        return checkout::response(req, &env).await;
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
        Some("file") => bundled_catalog(),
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
