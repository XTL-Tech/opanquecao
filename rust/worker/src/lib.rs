mod reads;
mod checkout_identity;
mod checkout;
mod neon;
mod postgres;
mod order_config;
mod store;

use worker::*;

#[event(fetch)]
pub async fn main(
    req: Request,
    env: Env,
    _ctx: Context,
) -> Result<Response> {
    let method = req.method();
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
        (200, r#"{"status":"ok","environment":"homologacao","integrations":"disabled"}"#)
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
        }))?.with_status(405).with_headers(headers));
    }

    let result = match env.var("CATALOG_SOURCE") {
        Ok(source) if source.to_string() == "neon" => {
            neon::load_catalog(env).await
        }
        _ => Err(Error::RustError("Catalog source unavailable".into()))
    };

    match result {
        Ok(catalog) => {
            let public = opanquecao_core::public_catalog(&catalog);
            Ok(Response::from_json(&public)?.with_headers(headers))
        }
        Err(_) => {
            Ok(Response::from_json(&serde_json::json!({
                "error": "Cardápio temporariamente indisponível. Tente novamente."
            }))?.with_status(503).with_headers(headers))
        }
    }
}
