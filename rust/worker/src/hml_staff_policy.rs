// This isolated staff qualification never weakens the production auth boundary.
pub(super) fn allowed(get: impl Fn(&str)->Option<String>, isolated_db: bool, guard: bool) -> bool {
    if !isolated_db || !guard {return false;}
    let Some(host)=get("XTL_HML_DB_HOST") else{return false;};
    let Some((endpoint,suffix))=host.split_once('.') else{return false;};
    if !endpoint.starts_with("ep-") || !suffix.ends_with(".neon.tech")
        || !host.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'-'||b==b'.') {
        return false;
    }
    let expected=format!("https://{endpoint}.neonauth.{suffix}/panquecao_worker_hml/auth");
    if get("NEON_AUTH_BASE_URL").as_deref()!=Some(expected.as_str()) ||
      get("CUSTOMER_AUTH_BASE_URL").is_some_and(|s|!s.is_empty()) {return false;}
    [
        ("XTL_HML_STAFF_TEST","true"),("VERCEL_ENV","preview"),
        ("XTL_PUBLIC_ORIGIN","https://opanquecao-hml.xtl-tech-br.workers.dev"),
        ("XTL_PANEL_ENABLED","true"),("XTL_STAFF_AUTH_ENABLED","true"),
        ("BACKOFFICE_ENABLED","true"),("BACKOFFICE_PROVIDER","neon"),
        ("XTL_CRON_OWNER","disabled"),("CUSTOMER_ACCOUNTS_ENABLED","false"),
        ("XTL_CHECKOUT_ENABLED","false"),("XTL_CHECKOUT_SANDBOX","false"),
        ("XTL_NOTIFY_ENABLED","false"),("XTL_NOTIFY_AFTER_COMMIT","false"),
        ("XTL_TELEGRAM_ENABLED","false"),("XTL_ASAAS_CONSOLE_ENABLED","false"),
        ("ASAAS_SANDBOX_ENABLED","false")
    ].iter().all(|(k,v)|get(k).as_deref()==Some(*v))
    && ["XTL_HML_CHECKOUT_GUEST","XTL_HML_CUSTOMER_TEST","XTL_ACCOUNT_SANDBOX","XTL_TELEGRAM_CALLBACK_SANDBOX",
        "XTL_TELEGRAM_QA_SANDBOX","XTL_ASAAS_HOOK_ENABLED","XTL_ASAAS_CONSOLE_NATIVE_SANDBOX",
        "XTL_NIGHTLY_ENABLED","XTL_STORE_NOTICE_ENABLED","XTL_PANEL_STORE_WRITE_ENABLED","XTL_PANEL_CATALOG_WRITE_ENABLED"]
        .iter().all(|k|matches!(get(k).as_deref(),None|Some("false")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    fn fields()->BTreeMap<&'static str,&'static str>{
        BTreeMap::from([
            ("XTL_HML_STAFF_TEST","true"),("VERCEL_ENV","preview"),
            ("XTL_PUBLIC_ORIGIN","https://opanquecao-hml.xtl-tech-br.workers.dev"),
            ("XTL_HML_DB_HOST","ep-example.c-2.sa-east-1.aws.neon.tech"),
            ("NEON_AUTH_BASE_URL","https://ep-example.neonauth.c-2.sa-east-1.aws.neon.tech/panquecao_worker_hml/auth"),
            ("XTL_PANEL_ENABLED","true"),("XTL_STAFF_AUTH_ENABLED","true"),
            ("BACKOFFICE_ENABLED","true"),("BACKOFFICE_PROVIDER","neon"),
            ("XTL_CRON_OWNER","disabled"),("CUSTOMER_ACCOUNTS_ENABLED","false"),
            ("XTL_CHECKOUT_ENABLED","false"),("XTL_CHECKOUT_SANDBOX","false"),
            ("XTL_NOTIFY_ENABLED","false"),("XTL_NOTIFY_AFTER_COMMIT","false"),
            ("XTL_TELEGRAM_ENABLED","false"),("XTL_ASAAS_CONSOLE_ENABLED","false"),
            ("ASAAS_SANDBOX_ENABLED","false")
        ])
    }
    fn check(f:&BTreeMap<&str,&str>,db:bool,guard:bool)->bool { allowed(|k|f.get(k).map(|v|v.to_string()),db,guard) }
    #[test]
    fn hml_staff_uses_its_actual_neon_auth_host_and_never_real_integrations(){
        let f=fields();
        assert!(check(&f,true,true));assert!(!check(&f,false,true));assert!(!check(&f,true,false));
        for k in f.keys(){let mut bad=f.clone();bad.remove(k);assert!(!check(&bad,true,true),"{k} absent");bad.insert(k,"unexpected");assert!(!check(&bad,true,true),"{k} wrong");}
        for k in ["XTL_HML_CHECKOUT_GUEST","XTL_HML_CUSTOMER_TEST","XTL_ACCOUNT_SANDBOX","XTL_TELEGRAM_CALLBACK_SANDBOX",
            "XTL_TELEGRAM_QA_SANDBOX","XTL_ASAAS_HOOK_ENABLED","XTL_ASAAS_CONSOLE_NATIVE_SANDBOX",
            "XTL_NIGHTLY_ENABLED","XTL_STORE_NOTICE_ENABLED","XTL_PANEL_STORE_WRITE_ENABLED","XTL_PANEL_CATALOG_WRITE_ENABLED"] {
            let mut bad=f.clone();bad.insert(k,"true");assert!(!check(&bad,true,true),"{k} on");
        }
        let mut bad=f.clone();bad.insert("CUSTOMER_AUTH_BASE_URL","https://other.invalid/auth");
        assert!(!check(&bad,true,true));
    }
}
