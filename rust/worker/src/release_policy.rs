// Release boundary: sandbox execution is restricted to the dedicated guest HML
// or the separately compiled disposable fixture. A production-shaped profile is
// PRE-FLIGHT ONLY; this module cannot grant the right to execute a write.
use worker::{Env, Url};

const PUBLIC: &str = "https://opanquecao.com.br";
const HML: &str = "https://opanquecao-hml.xtl-tech-br.workers.dev";
const FIXTURE: &str = "https://checkout.example";
// The isolated integration script replaces this constant in its disposable copy.
// Never enable it in a packaged Worker or from an environment binding.
const LOCAL_FIXTURE_BUILD: bool = false;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum SandboxContext {
    HmlGuest,
    LocalFixture,
}

fn off(get: &impl Fn(&str) -> Option<String>, name: &str) -> bool {
    matches!(get(name).as_deref(), None | Some("false"))
}

fn sandbox_context(
    get: impl Fn(&str) -> Option<String>,
    local_fixture_build: bool,
) -> Option<SandboxContext> {
    let account_origin = get("CUSTOMER_ACCOUNT_ORIGIN")?;
    if get("XTL_PUBLIC_ORIGIN").as_deref() != Some(account_origin.as_str())
        || !off(&get, "XTL_HML_STAFF_TEST")
        || !matches!(get("XTL_RELEASE_STAGE").as_deref(), None | Some("sandbox"))
    {
        return None;
    }
    if account_origin == HML
        && get("VERCEL_ENV").as_deref() == Some("preview")
        && get("XTL_HML_CHECKOUT_GUEST").as_deref() == Some("true")
    {
        Some(SandboxContext::HmlGuest)
    } else if local_fixture_build
        && account_origin == FIXTURE
        && matches!(get("VERCEL_ENV").as_deref(), None | Some("preview"))
        && off(&get, "XTL_HML_CHECKOUT_GUEST")
    {
        Some(SandboxContext::LocalFixture)
    } else {
        None
    }
}

fn configured(env: &Env, key: &str) -> Option<String> {
    env.var(key).ok().map(|value| value.to_string())
}

pub(super) fn checkout_sandbox(env: &Env) -> bool {
    let get = |key: &str| configured(env, key);
    if get("XTL_CHECKOUT_ENABLED").as_deref() != Some("true")
        || get("XTL_CHECKOUT_SANDBOX").as_deref() != Some("true")
    {
        return false;
    }
    match sandbox_context(get, LOCAL_FIXTURE_BUILD) {
        Some(SandboxContext::HmlGuest) => super::order_config::hml_guest_allowed(env),
        Some(SandboxContext::LocalFixture) => true,
        None => false,
    }
}

pub(super) fn account_sandbox(env: &Env) -> bool {
    let get = |key: &str| configured(env, key);
    get("XTL_ACCOUNT_SANDBOX").as_deref() == Some("true")
        && get("CUSTOMER_ACCOUNTS_ENABLED").as_deref() == Some("true")
        && sandbox_context(get, LOCAL_FIXTURE_BUILD) == Some(SandboxContext::LocalFixture)
}

// This path exercises commercial receipts and SQL in the same disposable
// Workerd build as the isolated integration suite. No configuration can turn
// it on in a distributed binary, and it cannot access a remote database.
fn commercial_fixture(
    get: impl Fn(&str) -> Option<String>,
    order: &str,
    account: &str,
    disposable: bool,
    hml_secret: bool,
) -> bool {
    if !disposable || hml_secret
        || [
            ("VERCEL_ENV", "preview"), ("XTL_RELEASE_STAGE", "commercial-rehearsal-v1"),
            ("CUSTOMER_ACCOUNT_ORIGIN", FIXTURE), ("XTL_PUBLIC_ORIGIN", FIXTURE),
            ("XTL_CHECKOUT_ENABLED", "true"), ("CUSTOMER_ACCOUNTS_ENABLED", "true"),
            ("DIGITAL_ORDERS_ENABLED", "true"), ("CATALOG_SOURCE", "neon"),
            ("CUSTOMER_AUTH_BASE_URL", "https://customer.example/auth"),
            ("NEON_AUTH_BASE_URL", "https://staff.example/auth"),
        ].iter().any(|(key,value)| get(key).as_deref()!=Some(*value))
        || [
            "XTL_CHECKOUT_SANDBOX", "XTL_ACCOUNT_SANDBOX", "XTL_CHECKOUT_COMPAT_SANDBOX",
            "XTL_HML_CHECKOUT_GUEST", "XTL_HML_STAFF_TEST", "XTL_HML_LOCAL_TEST",
            "CPF_COMANDA_ENABLED", "UNIFIED_CPF_COMANDA_ENABLED",
            "PANQUECOINS_CLUB_ENABLED", "PANQUECOINS_ISSUANCE_ENABLED", "PANQUECOINS_ENROLLMENT_ENABLED",
            "ASAAS_SANDBOX_ENABLED", "XTL_ASAAS_HOOK_ENABLED", "XTL_ASAAS_CONSOLE_ENABLED",
            "XTL_NOTIFY_ENABLED", "XTL_NOTIFY_AFTER_COMMIT", "XTL_TELEGRAM_ENABLED",
            "XTL_NIGHTLY_ENABLED", "XTL_STORE_NOTICE_ENABLED", "XTL_TELEGRAM_CALLBACK_SANDBOX",
        ].iter().any(|key| !off(&get,key))
        || get("XTL_HML_DB_HOST").is_some()
    { return false; }
    fn local_database(raw: &str, role: &str) -> Option<String> {
        let url=Url::parse(raw).ok()?;
        let path=url.path().strip_prefix("/migrations")?;
        if !matches!(url.scheme(),"postgres"|"postgresql")
            || url.host_str()!=Some("127.0.0.1") || url.port()!=Some(55433)
            || url.username()!=role || url.password().is_none_or(|v|v.is_empty())
            || url.query().is_some() || url.fragment().is_some()
            || path.is_empty() || path.len()>20 || !path.bytes().all(|b|b.is_ascii_digit())
        { return None; }
        Some(url.path().to_owned())
    }
    matches!(
        (local_database(order,"checkout_login"),local_database(account,"account_login")),
        (Some(o),Some(a)) if o==a
    )
}

#[derive(Debug,Clone,PartialEq,Eq)]
pub(super) struct FenceExpectation {
    pub revision: i64,
    pub database: String,
    pub role: String,
}

fn exact_revision(value: &str) -> Option<i64> {
    if value.is_empty() || value.starts_with('0') || !value.bytes().all(|b| b.is_ascii_digit()) { return None; }
    value.parse::<i64>().ok().filter(|v| *v>0)
}

fn rehearsal_settings(env: &Env, fenced: bool) -> bool {
    if !LOCAL_FIXTURE_BUILD { return false; }
    let stage=if fenced { "commercial-fenced-rehearsal-v1" } else { "commercial-rehearsal-v1" };
    if configured(env,"XTL_RELEASE_STAGE").as_deref()!=Some(stage) { return false; }
    if fenced && configured(env,"XTL_CUTOVER_REVISION").as_deref().and_then(exact_revision).is_none() { return false; }
    if !fenced && configured(env,"XTL_CUTOVER_REVISION").is_some() { return false; }
    let Ok(order)=env.secret("XTL_ORDER_DATABASE_URL") else { return false; };
    let Ok(account)=env.secret("XTL_ACCOUNT_DATABASE_URL") else { return false; };
    commercial_fixture(|key|if key=="XTL_RELEASE_STAGE" {Some("commercial-rehearsal-v1".into())}else{configured(env,key)},
        &order.to_string(),&account.to_string(),LOCAL_FIXTURE_BUILD,env.secret("XTL_HML_ACCESS_SECRET").is_ok())
}

pub(super) fn commercial_rehearsal(env: &Env) -> bool {
    rehearsal_settings(env,false) || rehearsal_settings(env,true)
}

pub(super) fn checkout_fence(env: &Env) -> Option<FenceExpectation> {
    if !rehearsal_settings(env,true) { return None; }
    let revision=exact_revision(&configured(env,"XTL_CUTOVER_REVISION")?)?;
    let order=env.secret("XTL_ORDER_DATABASE_URL").ok()?.to_string();
    let url=Url::parse(&order).ok()?;
    Some(FenceExpectation{revision,database:url.path().strip_prefix('/')?.to_owned(),role:url.username().to_owned()})
}

pub(super) fn checkout_allowed(env: &Env) -> bool {
    checkout_sandbox(env) || commercial_rehearsal(env)
}

pub(super) fn account_allowed(env: &Env) -> bool {
    account_sandbox(env) || commercial_rehearsal(env)
}

// Shape qualification does not prove grants, endpoint ownership, authentication,
// single-writer cutover or restore. No request handler calls this as authorization.
#[derive(Debug, Clone, Copy, PartialEq, Eq)]
#[allow(dead_code)]
pub(super) enum ProductionPreflight {
    Denied,
    ConfigShapeOnly,
}

#[allow(dead_code)]
fn postgres_scope(raw: &str, host: &str, database: &str, role: &str) -> bool {
    let Ok(url) = Url::parse(raw) else { return false; };
    let expected_path = format!("/{database}");
    matches!(url.scheme(), "postgres" | "postgresql")
        && url.host_str() == Some(host)
        && url.port().unwrap_or(5432) == 5432
        && url.path() == expected_path.as_str()
        && url.username() == role
        && url.password().is_some_and(|s| !s.is_empty())
        && url.fragment().is_none()
        && url.query_pairs().all(|(key, value)| key == "sslmode" && value == "require")
        && url.query_pairs().filter(|(key, _)| key == "sslmode").count() <= 1
}

#[allow(dead_code)]
pub(super) fn production_preflight(
    get: impl Fn(&str) -> Option<String>,
    order_url: &str,
    account_url: &str,
    hml_secret_present: bool,
) -> ProductionPreflight {
    use ProductionPreflight::*;
    if hml_secret_present
        || [
            ("VERCEL_ENV", "production"),
            ("XTL_RELEASE_STAGE", "production-preflight-v1"),
            ("XTL_PUBLIC_ORIGIN", PUBLIC),
            ("CUSTOMER_ACCOUNT_ORIGIN", PUBLIC),
            ("CATALOG_SOURCE", "neon"),
            ("BACKOFFICE_PROVIDER", "neon"),
            ("BACKOFFICE_ENABLED", "true"),
            ("DIGITAL_ORDERS_ENABLED", "true"),
            ("CUSTOMER_ACCOUNTS_ENABLED", "true"),
        ].iter().any(|(key, value)| get(key).as_deref() != Some(*value))
        || ["XTL_CHECKOUT_ENABLED", "XTL_CHECKOUT_SANDBOX", "XTL_ACCOUNT_SANDBOX",
            "XTL_HML_CHECKOUT_GUEST", "XTL_HML_STAFF_TEST", "XTL_HML_LOCAL_TEST",
            "XTL_CHECKOUT_COMPAT_SANDBOX", "ASAAS_SANDBOX_ENABLED", "PANQUECOINS_CLUB_ENABLED",
            "PANQUECOINS_ISSUANCE_ENABLED", "PANQUECOINS_ENROLLMENT_ENABLED",
            "XTL_NOTIFY_ENABLED", "XTL_NOTIFY_AFTER_COMMIT", "XTL_TELEGRAM_ENABLED",
            "XTL_NIGHTLY_ENABLED", "XTL_STORE_NOTICE_ENABLED", "XTL_ASAAS_HOOK_ENABLED",
            "XTL_ASAAS_CONSOLE_ENABLED", "XTL_TELEGRAM_CALLBACK_SANDBOX"]
            .iter().any(|key| !off(&get, key))
        || get("XTL_HML_DB_HOST").is_some()
        || get("XTL_CRON_OWNER").as_deref() != Some("disabled")
    {
        return Denied;
    }
    let (Some(host), Some(db)) = (get("XTL_PRODUCTION_DB_HOST"), get("XTL_PRODUCTION_DB_NAME")) else {
        return Denied;
    };
    if !host.starts_with("ep-") || !host.ends_with(".neon.tech") || host.contains("-pooler")
        || !host.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'-' || b == b'.')
        || db.is_empty() || db.len() > 63 || db.contains("hml")
        || !db.bytes().all(|b| b.is_ascii_lowercase() || b.is_ascii_digit() || b == b'_')
    {
        return Denied;
    }
    // Proposed service-specific roles are distinct and intentionally never owner.
    if !postgres_scope(order_url, &host, &db, "opq_prod_checkout_api")
        || !postgres_scope(account_url, &host, &db, "opq_prod_account_api")
    {
        return Denied;
    }
    let (Some(customer), Some(staff)) = (get("CUSTOMER_AUTH_BASE_URL"), get("NEON_AUTH_BASE_URL")) else {
        return Denied;
    };
    let (Some(customer), Some(staff)) = (
        super::checkout_identity::https_url(&customer),
        super::checkout_identity::https_url(&staff),
    ) else {
        return Denied;
    };
    if customer.origin() == staff.origin() || customer.path() == "/" || staff.path() == "/"
        || ![&customer, &staff].iter().all(|url| url.host_str().is_some_and(|h|
            h.starts_with("ep-") && h.contains(".neonauth.") && h.ends_with(".neon.tech")
            && !h.contains("hml") && !h.contains("example")))
    {
        return Denied;
    }
    ConfigShapeOnly
}

// Explicit typed production candidate. This is not an execution token and
// cannot activate a route. The actual gate must be checked on the same SQL
// transaction as the commercial operation; packaged routes remain disabled.
#[allow(dead_code)]
fn production_checkout_candidate(
    get: impl Fn(&str)->Option<String>,
    order: &str,
    account: &str,
    hml_secret: bool,
) -> Option<FenceExpectation> {
    if production_preflight(&get,order,account,hml_secret)!=ProductionPreflight::ConfigShapeOnly { return None; }
    Some(FenceExpectation {
        revision:exact_revision(&get("XTL_CUTOVER_REVISION")?)?,
        database:get("XTL_PRODUCTION_DB_NAME")?,
        role:"opq_prod_checkout_api".into(),
    })
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub(super) struct ReceiptPresentation {
    pub test: bool,
    pub tracking: bool,
}

pub(super) fn sandbox_receipt() -> ReceiptPresentation {
    ReceiptPresentation { test: true, tracking: false }
}

// Candidate projection of legacy real-receipt semantics, only after a committed
// success. Deliberately not reachable from current sandbox or candidate router.
#[allow(dead_code)]
pub(super) fn live_receipt_projection(status: u16, committed: bool) -> Option<ReceiptPresentation> {
    if !committed || !matches!(status, 200 | 201 | 202) { return None; }
    Some(ReceiptPresentation { test: false, tracking: matches!(status, 200 | 201) })
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::collections::BTreeMap;
    type Settings = BTreeMap<&'static str, &'static str>;
    fn fixture() -> Settings {
        Settings::from([("CUSTOMER_ACCOUNT_ORIGIN", FIXTURE), ("XTL_PUBLIC_ORIGIN", FIXTURE)])
    }
    fn shape() -> Settings {
        Settings::from([
            ("VERCEL_ENV", "production"), ("XTL_RELEASE_STAGE", "production-preflight-v1"),
            ("XTL_PUBLIC_ORIGIN", PUBLIC), ("CUSTOMER_ACCOUNT_ORIGIN", PUBLIC),
            ("CATALOG_SOURCE", "neon"), ("BACKOFFICE_PROVIDER", "neon"),
            ("BACKOFFICE_ENABLED", "true"), ("DIGITAL_ORDERS_ENABLED", "true"),
            ("CUSTOMER_ACCOUNTS_ENABLED", "true"), ("XTL_CRON_OWNER", "disabled"),
            ("XTL_PRODUCTION_DB_HOST", "ep-release.c-2.sa-east-1.aws.neon.tech"),
            ("XTL_PRODUCTION_DB_NAME", "panquecao"),
            ("CUSTOMER_AUTH_BASE_URL", "https://ep-customer.neonauth.c-2.sa-east-1.aws.neon.tech/panquecao/auth"),
            ("NEON_AUTH_BASE_URL", "https://ep-staff.neonauth.c-2.sa-east-1.aws.neon.tech/panquecao/auth"),
        ])
    }
    const ORDER: &str = "postgresql://opq_prod_checkout_api:fixture@ep-release.c-2.sa-east-1.aws.neon.tech/panquecao?sslmode=require";
    const ACCOUNT: &str = "postgresql://opq_prod_account_api:fixture@ep-release.c-2.sa-east-1.aws.neon.tech/panquecao?sslmode=require";

    fn preflight(s: &Settings, order: &str, account: &str, secret: bool) -> ProductionPreflight {
        production_preflight(|key| s.get(key).map(|value| value.to_string()), order, account, secret)
    }

    #[test]
    fn fixture_is_available_only_in_disposable_compilation() {
        let s = fixture();
        assert_eq!(sandbox_context(|key| s.get(key).map(|v| v.to_string()), false), None);
        assert_eq!(sandbox_context(|key| s.get(key).map(|v| v.to_string()), true), Some(SandboxContext::LocalFixture));
        let mut s = s;
        s.insert("VERCEL_ENV", "production");
        assert_eq!(sandbox_context(|key| s.get(key).map(|v| v.to_string()), true), None);
    }

    #[test]
    fn sandbox_never_accepts_production_or_unknown_hosts() {
        for host in [PUBLIC, "https://diskpanquecao.com.br", "https://opanquecao.com.br.evil.invalid", "https://another.example"] {
            let s = Settings::from([("CUSTOMER_ACCOUNT_ORIGIN", host), ("XTL_PUBLIC_ORIGIN", host), ("VERCEL_ENV", "preview")]);
            assert_eq!(sandbox_context(|key| s.get(key).map(|v| v.to_string()), true), None);
        }
        let mut s = Settings::from([("CUSTOMER_ACCOUNT_ORIGIN", HML), ("XTL_PUBLIC_ORIGIN", HML), ("VERCEL_ENV", "preview"), ("XTL_HML_CHECKOUT_GUEST", "true")]);
        assert_eq!(sandbox_context(|key| s.get(key).map(|v| v.to_string()), false), Some(SandboxContext::HmlGuest));
        s.insert("XTL_HML_STAFF_TEST", "true");
        assert_eq!(sandbox_context(|key| s.get(key).map(|v| v.to_string()), false), None);
    }

    #[test]
    fn shape_is_not_execution_and_rejects_missing_or_unsafe_fields() {
        let s = shape();
        assert_eq!(preflight(&s, ORDER, ACCOUNT, false), ProductionPreflight::ConfigShapeOnly);
        assert_eq!(preflight(&s, ORDER, ACCOUNT, true), ProductionPreflight::Denied);
        for key in s.keys() {
            let mut bad = s.clone(); bad.remove(key);
            assert_eq!(preflight(&bad, ORDER, ACCOUNT, false), ProductionPreflight::Denied, "{key}");
        }
        for key in ["XTL_CHECKOUT_ENABLED", "XTL_CHECKOUT_SANDBOX", "XTL_ACCOUNT_SANDBOX", "XTL_HML_CHECKOUT_GUEST",
                    "XTL_NOTIFY_ENABLED", "XTL_TELEGRAM_ENABLED", "XTL_NIGHTLY_ENABLED", "ASAAS_SANDBOX_ENABLED"] {
            let mut bad = s.clone(); bad.insert(key, "true");
            assert_eq!(preflight(&bad, ORDER, ACCOUNT, false), ProductionPreflight::Denied, "{key}");
        }
        let mut bad = s.clone(); bad.insert("CUSTOMER_AUTH_BASE_URL", s["NEON_AUTH_BASE_URL"]);
        assert_eq!(preflight(&bad, ORDER, ACCOUNT, false), ProductionPreflight::Denied);
    }

    #[test]
    fn roles_endpoint_and_no_insecure_connection_options() {
        let s = shape();
        for order in [
            ORDER.replace("opq_prod_checkout_api", "neondb_owner"),
            ORDER.replace("opq_prod_checkout_api", "opq_hml_checkout_api"),
            ORDER.replace("ep-release", "ep-release-pooler"),
            ORDER.replace("/panquecao?", "/panquecao_worker_hml?"),
            ORDER.replace("sslmode=require", "sslmode=disable"),
            format!("{ORDER}&options=-csearch_path%3Dpublic"),
            format!("{ORDER}&sslmode=require"),
        ] {
            assert_eq!(preflight(&s, &order, ACCOUNT, false), ProductionPreflight::Denied);
        }
        assert_eq!(preflight(&s, ORDER, ORDER, false), ProductionPreflight::Denied);
    }

    #[test]
    fn commercial_rehearsal_is_separate_from_sandbox_and_only_disposable() {
        let mut s = fixture();
        s.extend([
            ("VERCEL_ENV", "preview"),
            ("XTL_RELEASE_STAGE", "commercial-rehearsal-v1"),
            ("XTL_CHECKOUT_ENABLED", "true"),
            ("CUSTOMER_ACCOUNTS_ENABLED", "true"),
            ("DIGITAL_ORDERS_ENABLED", "true"),
            ("CATALOG_SOURCE", "neon"),
            ("CUSTOMER_AUTH_BASE_URL", "https://customer.example/auth"),
            ("NEON_AUTH_BASE_URL", "https://staff.example/auth"),
        ]);
        let order="postgresql://checkout_login:fixture@127.0.0.1:55433/migrations123";
        let account="postgresql://account_login:fixture@127.0.0.1:55433/migrations123";
        let check=|s: &Settings, o: &str, a: &str, disposable, hml|
            commercial_fixture(|key|s.get(key).map(|v|v.to_string()), o, a, disposable, hml);
        assert!(check(&s,order,account,true,false));
        assert!(!check(&s,order,account,false,false));
        assert!(!check(&s,order,account,true,true));
        assert!(!check(&s,account,order,true,false));
        assert!(!check(&s,order,&account.replace("migrations123","migrations124"),true,false));
        assert!(!check(&s,&order.replace("127.0.0.1","example.com"),account,true,false));
        assert!(!check(&s,&format!("{order}?sslmode=disable"),account,true,false));
        for (key,value) in [("CUSTOMER_ACCOUNT_ORIGIN",PUBLIC),("VERCEL_ENV","production"),("XTL_CHECKOUT_SANDBOX","true"),
            ("XTL_ACCOUNT_SANDBOX","true"),("XTL_CHECKOUT_COMPAT_SANDBOX","true"),("XTL_HML_CHECKOUT_GUEST","true"),
            ("XTL_NOTIFY_ENABLED","true"),("ASAAS_SANDBOX_ENABLED","true"),("PANQUECOINS_CLUB_ENABLED","true")] {
            let mut bad=s.clone();bad.insert(key,value);
            assert!(!check(&bad,order,account,true,false),"{key}");
        }
    }

    #[test]
    fn commercial_candidate_requires_exact_cutover_revision() {
        let mut s=shape();
        s.insert("XTL_CUTOVER_REVISION","7");
        let gate=production_checkout_candidate(|key|s.get(key).map(|v|v.to_string()),ORDER,ACCOUNT,false).unwrap();
        assert_eq!(gate.revision,7);
        assert_eq!(gate.database,"panquecao");
        assert_eq!(gate.role,"opq_prod_checkout_api");
        for bad in ["","0","-1","01"," 7","7.0","9223372036854775808"]{
            s.insert("XTL_CUTOVER_REVISION",bad);
            assert!(production_checkout_candidate(|key|s.get(key).map(|v|v.to_string()),ORDER,ACCOUNT,false).is_none());
        }
        s.insert("XTL_CUTOVER_REVISION","7");
        assert!(production_checkout_candidate(|key|s.get(key).map(|v|v.to_string()),ACCOUNT,ORDER,false).is_none());
    }

    #[test]
    fn receipt_flags_do_not_cross_modes_or_claim_unconfirmed_commit() {
        assert_eq!(sandbox_receipt(), ReceiptPresentation { test: true, tracking: false });
        for status in [200, 201] {
            assert_eq!(live_receipt_projection(status, true), Some(ReceiptPresentation { test: false, tracking: true }));
        }
        assert_eq!(live_receipt_projection(202, true), Some(ReceiptPresentation { test: false, tracking: false }));
        assert_eq!(live_receipt_projection(201, false), None);
        assert_eq!(live_receipt_projection(503, true), None);
    }
}
