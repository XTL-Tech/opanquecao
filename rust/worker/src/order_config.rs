use serde_json::json;
use opanquecao_core::commerce::CheckoutPolicy;
use worker::*;

fn estimate(value: Option<String>) -> Option<u16> {
    let raw = value?;
    let raw = raw.trim();

    if raw.is_empty() || !raw.bytes().all(|b| b.is_ascii_digit()) {
        return None;
    }

    raw.parse::<u16>()
        .ok()
        .filter(|v| (5..=240).contains(v))
}

pub(super) fn compat_policy(env: &Env) -> Option<CheckoutPolicy> {
    let enabled = |key| env.var(key).is_ok_and(|v| v.to_string() == "true");
    if super::release_policy::commercial_parity_rehearsal(env) {
        return Some(CheckoutPolicy{digital:false,cpf_comanda:true,delivery_account_required:false,optional_account_links:true});
    }
    // Explicit sandbox opt-in. No policy change or activation in deployed environments.
    if !super::release_policy::checkout_sandbox(env) || !enabled("XTL_CHECKOUT_COMPAT_SANDBOX") {
        return None;
    }
    Some(CheckoutPolicy {
        digital: enabled("DIGITAL_ORDERS_ENABLED"),
        cpf_comanda: enabled("UNIFIED_CPF_COMANDA_ENABLED"),
        delivery_account_required: enabled("DELIVERY_ACCOUNT_REQUIRED"),
        optional_account_links: enabled("PANQUECOINS_CLUB_ENABLED"),
    })
}
// The interactive HML guest checkout must use its dedicated database role and
// exact preview hostname. Missing or mismatched configuration fails closed.
pub(super) fn hml_guest_requested(env: &Env) -> bool {
    env.var("XTL_HML_CHECKOUT_GUEST").is_ok_and(|v| v.to_string()=="true")
}
pub(super) fn hml_guest_allowed(env: &Env) -> bool {
    let get=|key: &str| env.var(key).ok().map(|v|v.to_string());
    let db_ok=env.secret("XTL_ORDER_DATABASE_URL").ok()
        .and_then(|v|Url::parse(&v.to_string()).ok())
        .is_some_and(|u| matches!(u.scheme(),"postgres"|"postgresql")
            && u.username()=="opq_hml_checkout_api"
            && u.password().is_some_and(|p| !p.is_empty())
            && u.path()=="/panquecao_worker_hml"
            && u.port().unwrap_or(5432)==5432
            && u.host_str().is_some_and(|h|h.ends_with(".neon.tech")
                && get("XTL_HML_DB_HOST").as_deref()==Some(h)));
    let guard=env.secret("XTL_HML_ACCESS_SECRET").ok()
        .is_some_and(|v|{let s=v.to_string();s.len()==64 && s.bytes().all(|b| b.is_ascii_hexdigit())});
    super::hml_guest_policy::allowed(get,db_ok&&guard)
}
pub async fn response(method: Method, env: &Env) -> Result<Response> {
    let headers = Headers::new();

    headers.set("cache-control", "no-store")?;
    headers.set("x-content-type-options", "nosniff")?;
    headers.set("x-robots-tag", "noindex, nofollow, noarchive")?;

    if method != Method::Get {
        headers.set("allow", "GET")?;
        return Ok(Response::empty()?
            .with_status(405)
            .with_headers(headers));
    }

    let get = |key: &str| env.var(key).ok().map(|v| v.to_string());

    // The preview stays read-only until the isolated checkout is provisioned.
    let active = |key| get(key).as_deref() == Some("true");
    let present = |key| env.secret(key).is_ok_and(|v| !v.to_string().trim().is_empty());
    let policy = compat_policy(env);
    let hml_guest = hml_guest_requested(env) && hml_guest_allowed(env);
    let mut site = get("TURNSTILE_SITE_KEY").filter(|v| {
        !v.trim().is_empty()
            && super::release_policy::checkout_allowed(env)
            && ((!active("CPF_COMANDA_ENABLED") && !active("UNIFIED_CPF_COMANDA_ENABLED")) || policy.is_some())
            && (policy.is_none_or(|p| p.digital) || super::telegram::available(env))
            && present("XTL_ORDER_DATABASE_URL")
            && present("TURNSTILE_SECRET_KEY")
            && get("CUSTOMER_ACCOUNT_ORIGIN").is_some_and(|s| s.starts_with("https://"))
            && (hml_guest || (!hml_guest_requested(env)
                && super::release_policy::account_allowed(env)
                && present("XTL_ACCOUNT_DATABASE_URL")
                && present("CUSTOMER_OTP_HMAC_KEY")
                && present("CUSTOMER_CPF_HMAC_KEY")))
    });

    if site.is_some() {
        if let Some(expected)=super::release_policy::checkout_fence(env) {
            let permitted=match super::postgres::connect_checkout(env).await {
                Ok(client)=>super::postgres::authorize_fence(&client,&expected).await,
                Err(_)=>false,
            };
            if !permitted { site=None; }
        }
    }

    if site.is_some() && policy.is_some_and(|p| !p.digital)
        && !super::telegram::preorder_available(env).await { site=None; }

    let body = json!({
        "siteKey": site.as_deref(),
        "deliveryAccountRequired": policy.map_or(true, |p| p.delivery_account_required || p.digital),
        "digitalOrders": site.is_some() && policy.is_none_or(|p| p.digital),
        "cpfComanda": site.is_some() && policy.is_some_and(|p| p.cpf_comanda),
        "panqueCoinsEnrollment": site.is_some() && policy.is_some_and(|p| p.optional_account_links) && !super::release_policy::commercial_parity_rehearsal(env),
        "optionalAccountLink": site.is_some() && policy.is_some_and(|p| p.optional_account_links),
        "panqueCoinsIssuance": false,
        "testMode": !super::release_policy::commercial_rehearsal(env),
        "rehearsal": super::release_policy::commercial_rehearsal(env),
        "hmlGuestCheckout": hml_guest && site.is_some(),
        "deliveryEstimateMinutes": estimate(get("ORDER_ESTIMATE_DELIVERY_MIN")),
        "pickupEstimateMinutes": estimate(get("ORDER_ESTIMATE_PICKUP_MIN"))
    });

    headers.set("content-type", "application/json; charset=utf-8")?;

    Ok(Response::from_json(&body)?.with_headers(headers))
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn estimates_are_bounded() {
        for value in ["", "4", "241", "5.5", "-1", "NaN", "1e2", "999999"] {
            assert_eq!(estimate(Some(value.into())), None);
        }

        assert_eq!(estimate(Some("5".into())), Some(5));
        assert_eq!(estimate(Some("240".into())), Some(240));
        assert_eq!(estimate(None), None);
    }
}
