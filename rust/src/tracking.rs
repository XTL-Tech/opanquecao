//! Public read contracts. Never serialize raw database rows to the caller.
use serde_json::{json, Value};

pub fn tracking_id(value: &Value) -> Option<&str> {
    let id = value.get("id")?.as_str()?;
    let b = id.as_bytes();
    (b.len() == 36
        && matches!(b[14], b'1'..=b'8')
        && matches!(b[19], b'8' | b'9' | b'a' | b'A' | b'b' | b'B')
        && b.iter().enumerate().all(|(i, c)| {
            if matches!(i, 8 | 13 | 18 | 23) {
                *c == b'-'
            } else {
                c.is_ascii_hexdigit()
            }
        }))
    .then_some(id)
}

pub const TRACKING_SQL:&str="SELECT status FROM dp.orders WHERE request_id=$1 AND origin='site' AND fulfillment->>'type' IN ('delivery','pickup','table') AND created_at>now()-interval '24 hours' LIMIT 1";

pub fn tracking_result(data: &Value) -> (u16, Value) {
    let unavailable = json!({"error":"Acompanhamento indisponível"});
    match data
        .get("rows")
        .and_then(Value::as_array)
        .map(Vec::as_slice)
    {
        Some([]) => (404, unavailable),
        Some([row]) => match row.get(0).and_then(Value::as_str) {
            Some(s) if !s.is_empty() => (200, json!({"status":s})),
            _ => (503, unavailable),
        },
        _ => (503, unavailable),
    }
}

pub fn catalog_host(raw: &str) -> bool {
    let lower = raw.to_ascii_lowercase();
    lower
        .strip_prefix("https://")
        .and_then(|s| s.strip_suffix(".supabase.co"))
        .is_some_and(|s| !s.is_empty() && s.bytes().all(|b| b.is_ascii_alphanumeric() || b == b'-'))
}

pub fn catalog_present(data: &Value) -> bool {
    matches!(data.as_array().map(Vec::as_slice),Some([row]) if row.get("restaurant_id").and_then(Value::as_str)==Some("opanquecao"))
}

#[cfg(test)]
mod tests {
    use super::*;
    #[test]
    fn legacy_uuid_versions() {
        for v in 0..=9 {
            for variant in ['8', '9', 'a', 'B', 'c', '7'] {
                let input = json!({"id":format!("F0000000-1234-{v}000-{variant}000-000000000000")});
                assert_eq!(
                    tracking_id(&input).is_some(),
                    (1..=8).contains(&v) && !matches!(variant, 'c' | '7')
                );
            }
        }
    }
    #[test]
    fn invalid_id() {
        for id in [
            json!(false),
            Value::Null,
            json!(""),
            json!("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaZ"),
            json!("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa "),
        ] {
            assert!(tracking_id(&json!({"id":id})).is_none());
        }
    }
    #[test]
    fn projection() {
        assert_eq!(
            tracking_result(&json!({"rows":[["ready","private"]],"extra":"private"})),
            (200, json!({"status":"ready"}))
        );
        assert_eq!(tracking_result(&json!({"rows":[]})).0, 404);
        for data in [json!({}), json!({"rows":[[null]]}), json!({"rows":[[],[]]})] {
            assert_eq!(tracking_result(&data).0, 503);
        }
    }
    #[test]
    fn endpoint() {
        assert!(catalog_host("https://shop-123.supabase.co"));
        for host in [
            "http://x.supabase.co",
            "https://bad@x.supabase.co",
            "https://x.supabase.co.evil",
            "https://x/y.supabase.co",
            "https://.supabase.co",
        ] {
            assert!(!catalog_host(host));
        }
    }
    #[test]
    fn catalog() {
        let row = json!({"restaurant_id":"opanquecao"});
        assert!(catalog_present(&json!([row])));
        for data in [
            json!([]),
            json!([row, row]),
            json!([{"restaurant_id":"other"}]),
        ] {
            assert!(!catalog_present(&data));
        }
    }
}
