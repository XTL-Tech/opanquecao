// Qualification of the customer account only. Never shares staff identity,
// credentials, checkout, messaging or production state.
fn auth_origin(host:&str)->Option<String>{
    let (endpoint,suffix)=host.split_once('.')?;
    if !endpoint.starts_with("ep-") || !suffix.ends_with(".neon.tech")
        || !host.bytes().all(|b|b.is_ascii_lowercase()||b.is_ascii_digit()||b==b'-'||b==b'.') {return None;}
    Some(format!("https://{endpoint}.neonauth.{suffix}/panquecao_worker_hml/auth"))
}
pub(super) fn email_matches(expected:&str,actual:&str)->bool{
    let Some((local,host))=expected.split_once('@') else{return false;};
    !local.is_empty() && !host.is_empty() && host.contains('.') && !host.contains('@')
        && expected.len()<=254 && !expected.chars().any(|c|c.is_whitespace()||c.is_control())
        && expected.eq_ignore_ascii_case(actual)
}
pub(super) fn allowed(get:impl Fn(&str)->Option<String>,isolated_db:bool,guard:bool)->bool{
    if !isolated_db||!guard{return false;}
    let (Some(staff),Some(customer))=(get("XTL_HML_DB_HOST"),get("XTL_HML_CUSTOMER_AUTH_HOST")) else{return false;};
    let (Some(staff_base),Some(customer_base))=(auth_origin(&staff),auth_origin(&customer)) else{return false;};
    if staff==customer||get("NEON_AUTH_BASE_URL").as_deref()!=Some(staff_base.as_str())
        ||get("CUSTOMER_AUTH_BASE_URL").as_deref()!=Some(customer_base.as_str())
        ||!get("XTL_HML_CUSTOMER_EMAIL").is_some_and(|s|email_matches(&s,&s)){return false;}
    [
        ("XTL_HML_CUSTOMER_TEST","true"),("VERCEL_ENV","preview"),
        ("XTL_PUBLIC_ORIGIN","https://opanquecao-hml.xtl-tech-br.workers.dev"),
        ("CUSTOMER_ACCOUNT_ORIGIN","https://opanquecao-hml.xtl-tech-br.workers.dev"),
        ("CUSTOMER_ACCOUNTS_ENABLED","true"),("XTL_ACCOUNT_SANDBOX","true"),
        ("XTL_CRON_OWNER","disabled"),("XTL_CHECKOUT_ENABLED","false"),
        ("XTL_CHECKOUT_SANDBOX","false"),("XTL_STAFF_AUTH_ENABLED","false"),
        ("XTL_PANEL_ENABLED","false"),("XTL_NOTIFY_ENABLED","false"),
        ("XTL_NOTIFY_AFTER_COMMIT","false"),("XTL_TELEGRAM_ENABLED","false"),
        ("XTL_ASAAS_CONSOLE_ENABLED","false"),("ASAAS_SANDBOX_ENABLED","false")
    ].iter().all(|(k,v)|get(k).as_deref()==Some(*v))
    && ["XTL_HML_CHECKOUT_GUEST","XTL_HML_STAFF_TEST","XTL_HML_LOCAL_TEST",
        "XTL_PANEL_STORE_WRITE_ENABLED","XTL_PANEL_CATALOG_WRITE_ENABLED","XTL_ASAAS_HOOK_ENABLED",
        "XTL_ASAAS_CONSOLE_NATIVE_SANDBOX","XTL_NIGHTLY_ENABLED","XTL_STORE_NOTICE_ENABLED",
        "XTL_TELEGRAM_QA_SANDBOX","XTL_TELEGRAM_CALLBACK_SANDBOX","XTL_TELEGRAM_GROUP_SANDBOX",
        "XTL_TELEGRAM_PAIRING_SANDBOX","PANQUECOINS_ENROLLMENT_ENABLED","PANQUECOINS_ISSUANCE_ENABLED"]
        .iter().all(|k|matches!(get(k).as_deref(),None|Some("false")))
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    fn fields()->BTreeMap<&'static str,&'static str>{
        BTreeMap::from([
            ("XTL_HML_CUSTOMER_TEST","true"),("VERCEL_ENV","preview"),
            ("XTL_PUBLIC_ORIGIN","https://opanquecao-hml.xtl-tech-br.workers.dev"),
            ("CUSTOMER_ACCOUNT_ORIGIN","https://opanquecao-hml.xtl-tech-br.workers.dev"),
            ("XTL_HML_DB_HOST","ep-staff.c-2.sa-east-1.aws.neon.tech"),
            ("XTL_HML_CUSTOMER_AUTH_HOST","ep-customer.c-2.sa-east-1.aws.neon.tech"),
            ("NEON_AUTH_BASE_URL","https://ep-staff.neonauth.c-2.sa-east-1.aws.neon.tech/panquecao_worker_hml/auth"),
            ("CUSTOMER_AUTH_BASE_URL","https://ep-customer.neonauth.c-2.sa-east-1.aws.neon.tech/panquecao_worker_hml/auth"),
            ("XTL_HML_CUSTOMER_EMAIL","customer@example.test"),
            ("CUSTOMER_ACCOUNTS_ENABLED","true"),("XTL_ACCOUNT_SANDBOX","true"),
            ("XTL_CRON_OWNER","disabled"),("XTL_CHECKOUT_ENABLED","false"),
            ("XTL_CHECKOUT_SANDBOX","false"),("XTL_STAFF_AUTH_ENABLED","false"),
            ("XTL_PANEL_ENABLED","false"),("XTL_NOTIFY_ENABLED","false"),
            ("XTL_NOTIFY_AFTER_COMMIT","false"),("XTL_TELEGRAM_ENABLED","false"),
            ("XTL_ASAAS_CONSOLE_ENABLED","false"),("ASAAS_SANDBOX_ENABLED","false")
        ])
    }
    fn check(f:&BTreeMap<&str,&str>,db:bool,guard:bool)->bool {
        allowed(|k|f.get(k).map(|s|s.to_string()),db,guard)
    }
    #[test]
    fn customer_only_requires_separate_neon_auth_and_isolated_database(){
        let f=fields();assert!(check(&f,true,true));assert!(!check(&f,false,true));assert!(!check(&f,true,false));
        for k in f.keys(){let mut bad=f.clone();bad.remove(k);assert!(!check(&bad,true,true),"{k} absent");}
        for k in ["XTL_HML_CHECKOUT_GUEST","XTL_HML_STAFF_TEST","XTL_PANEL_STORE_WRITE_ENABLED","XTL_PANEL_CATALOG_WRITE_ENABLED","XTL_ASAAS_HOOK_ENABLED","XTL_NIGHTLY_ENABLED","XTL_STORE_NOTICE_ENABLED","XTL_TELEGRAM_QA_SANDBOX"] {
            let mut bad=f.clone();bad.insert(k,"true");assert!(!check(&bad,true,true),"{k} on");
        }
        let mut bad=f.clone();bad.insert("XTL_HML_CUSTOMER_AUTH_HOST",f["XTL_HML_DB_HOST"]);bad.insert("CUSTOMER_AUTH_BASE_URL",f["NEON_AUTH_BASE_URL"]);assert!(!check(&bad,true,true));
        let mut bad=f.clone();bad.insert("CUSTOMER_AUTH_BASE_URL","https://other.example/auth");assert!(!check(&bad,true,true));
        let mut bad=f.clone();bad.insert("VERCEL_ENV","production");assert!(!check(&bad,true,true));
        assert!(email_matches("customer@example.test","customer@example.test"));
        assert!(!email_matches("customer@example.test","other@example.test"));
        assert!(!email_matches("invalid","invalid"));
    }
}
