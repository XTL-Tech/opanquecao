// Qualification-only guard. No path here grants production authorization.
pub(super) const ORIGIN: &str = "https://opanquecao-hml.xtl-tech-br.workers.dev";
pub(super) fn allowed(get: impl Fn(&str) -> Option<String>, isolated_db: bool) -> bool {
    isolated_db && [
        ("VERCEL_ENV","preview"), ("XTL_PUBLIC_ORIGIN",ORIGIN),
        ("CUSTOMER_ACCOUNT_ORIGIN",ORIGIN), ("XTL_HML_CHECKOUT_GUEST","true"),
        ("XTL_CHECKOUT_ENABLED","true"), ("XTL_CHECKOUT_SANDBOX","true"),
        ("DIGITAL_ORDERS_ENABLED","true"), ("CATALOG_SOURCE","neon"),
        ("XTL_CRON_OWNER","disabled"), ("CUSTOMER_ACCOUNTS_ENABLED","false"),
        ("XTL_TELEGRAM_ENABLED","false"), ("XTL_NOTIFY_ENABLED","false"),
        ("XTL_NOTIFY_AFTER_COMMIT","false"), ("XTL_ASAAS_CONSOLE_ENABLED","false"),
        ("ASAAS_SANDBOX_ENABLED","false"),
    ].iter().all(|(key,value)| get(key).as_deref()==Some(*value))
    && ["XTL_HML_CUSTOMER_TEST","XTL_CHECKOUT_COMPAT_SANDBOX","XTL_ACCOUNT_SANDBOX","CPF_COMANDA_ENABLED",
        "UNIFIED_CPF_COMANDA_ENABLED","XTL_TELEGRAM_CALLBACK_SANDBOX","XTL_TELEGRAM_QA_SANDBOX",
        "XTL_ASAAS_HOOK_ENABLED","XTL_ASAAS_CONSOLE_NATIVE_SANDBOX","XTL_NIGHTLY_ENABLED",
        "XTL_STORE_NOTICE_ENABLED","XTL_PANEL_ENABLED","XTL_STAFF_AUTH_ENABLED",
        "XTL_PANEL_STORE_WRITE_ENABLED","XTL_PANEL_CATALOG_WRITE_ENABLED"]
        .iter().all(|key| matches!(get(key).as_deref(),None|Some("false")))
}

pub(super) fn fixture_identity(name: &str, phone: Option<&str>, kind: &str, linked: bool) -> bool {
    !linked && name=="Cliente de teste" && phone==Some("51900000000")
        && matches!(kind,"pickup"|"table")
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    fn settings() -> BTreeMap<&'static str, &'static str> {
        BTreeMap::from([
            ("VERCEL_ENV", "preview"),
            ("XTL_PUBLIC_ORIGIN", "https://opanquecao-hml.xtl-tech-br.workers.dev"),
            ("CUSTOMER_ACCOUNT_ORIGIN", "https://opanquecao-hml.xtl-tech-br.workers.dev"),
            ("XTL_HML_CHECKOUT_GUEST", "true"),
            ("XTL_CHECKOUT_ENABLED", "true"),
            ("XTL_CHECKOUT_SANDBOX", "true"),
            ("DIGITAL_ORDERS_ENABLED", "true"),
            ("CATALOG_SOURCE", "neon"),
            ("XTL_CRON_OWNER", "disabled"),
            ("CUSTOMER_ACCOUNTS_ENABLED", "false"),
            ("XTL_TELEGRAM_ENABLED", "false"),
            ("XTL_NOTIFY_ENABLED", "false"),
            ("XTL_NOTIFY_AFTER_COMMIT", "false"),
            ("XTL_ASAAS_CONSOLE_ENABLED", "false"),
            ("ASAAS_SANDBOX_ENABLED", "false"),
        ])
    }
    fn check(s: &BTreeMap<&str,&str>, db: bool) -> bool {
        allowed(|key| s.get(key).map(|v| v.to_string()), db)
    }
    #[test]
    fn exact_hml_fixture_configuration_required() {
        let s=settings();
        assert!(check(&s,true));
        assert!(!check(&s,false));
        for key in s.keys() {
            let mut bad=s.clone();
            bad.remove(key);
            assert!(!check(&bad,true),"{key} omitted");
            bad.insert(key,"unexpected");
            assert!(!check(&bad,true),"{key} incorrect");
        }
        for key in ["XTL_HML_CUSTOMER_TEST","XTL_CHECKOUT_COMPAT_SANDBOX","XTL_ACCOUNT_SANDBOX","CPF_COMANDA_ENABLED",
          "UNIFIED_CPF_COMANDA_ENABLED","XTL_TELEGRAM_CALLBACK_SANDBOX","XTL_TELEGRAM_QA_SANDBOX",
          "XTL_ASAAS_HOOK_ENABLED","XTL_ASAAS_CONSOLE_NATIVE_SANDBOX","XTL_NIGHTLY_ENABLED",
          "XTL_STORE_NOTICE_ENABLED"] {
            let mut bad=s.clone();bad.insert(key,"true");assert!(!check(&bad,true),"{key} on");
        }
    }
    #[test]
    fn only_synthetic_guest_can_submit_pickup_or_table() {
        assert!(fixture_identity("Cliente de teste",Some("51900000000"),"pickup",false));
        assert!(fixture_identity("Cliente de teste",Some("51900000000"),"table",false));
        assert!(!fixture_identity("Cliente de teste",Some("51900000000"),"delivery",false));
        assert!(!fixture_identity("Cliente de teste",Some("51900000001"),"pickup",false));
        assert!(!fixture_identity("Outra pessoa",Some("51900000000"),"pickup",false));
        assert!(!fixture_identity("Cliente de teste",Some("51900000000"),"pickup",true));
    }
}
