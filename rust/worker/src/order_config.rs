use serde_json::json;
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

    let body = json!({
        "siteKey": null,
        "deliveryAccountRequired": true,
        "digitalOrders": false,
        "cpfComanda": false,
        "panqueCoinsEnrollment": false,
        "panqueCoinsIssuance": false,
        "testMode": true,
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
