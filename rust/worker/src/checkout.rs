use opanquecao_core::commerce::{
    request_id, store_status, validate_intent_for_mode, fulfillment_for_mode, CheckoutIntent, CheckoutMode, CheckoutPolicy, Fulfillment, StoreClock, StoreStatus,
};
use serde_json::{json, Value};
use sha2::{Digest, Sha256};
use tokio_postgres::{Client, Transaction};

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
enum Failure {
    Invalid,
    Closed,
    Forbidden,
    Login,
    Conflict,
    Unavailable,
    Uncertain,
}
impl Failure {
    fn response(self) -> worker::Result<worker::Response> {
        let(status,code,message)=match self{
            Self::Invalid=>(400,"INVALID_ORDER","Confira os dados e os itens do pedido."),
            Self::Closed=>(423,"STORE_CLOSED","A loja está fechada para novos pedidos."),
            Self::Forbidden=>(403,"FORBIDDEN","Não foi possível autorizar esta tentativa."),
            Self::Login=>(401,"LOGIN_REQUIRED","Entre na sua conta para continuar."),
            Self::Conflict=>(409,"ORDER_CONFLICT","Identificador já utilizado ou pedido em conflito. Confira antes de reenviar."),
            Self::Unavailable=>(503,"UNAVAILABLE","Não foi possível confirmar o atendimento."),
            Self::Uncertain=>(503,"COMMIT_UNCONFIRMED","Registro não confirmado. Consulte a loja antes de repetir; mantenha o mesmo identificador."),
        };
        Ok(
            worker::Response::from_json(&json!({"ok":false,"code":code,"error":message}))?
                .with_status(status),
        )
    }
}
impl From<tokio_postgres::Error> for Failure {
    fn from(e: tokio_postgres::Error) -> Self {
        if e.code() == Some(&tokio_postgres::error::SqlState::UNIQUE_VIOLATION) {
            Self::Conflict
        } else {
            Self::Unavailable
        }
    }
}
#[derive(Debug, Clone, Copy)]
struct CheckoutPlan {
    mode: CheckoutMode,
    requires_cpf: bool,
    compat: bool,
}
impl CheckoutPlan {
    fn select(policy: Option<CheckoutPolicy>, raw: &Value, link: bool) -> Result<Self, Failure> {
        let (mode, requires_cpf) = match policy {
            Some(p) => {
                let mode = p.mode(raw).map_err(|_| Failure::Invalid)?;
                (mode, p.account_required(mode, raw, link))
            }
            None => (CheckoutMode::Digital, raw["type"] == "delivery"),
        };
        Ok(Self {mode, requires_cpf, compat:policy.is_some()})
    }
    fn needs_exact_notification(self) -> bool {
        self.mode == CheckoutMode::WhatsAppPreorder
    }
    fn initial_status(self) -> &'static str {
        if self.needs_exact_notification() { "pending_customer" } else { "awaiting_acceptance" }
    }
    fn receipt_status(self, notification: &str, replayed: bool) -> u16 {
        if self.needs_exact_notification() {
            if notification == "sent" { 201 } else { 202 }
        } else if replayed { 200 } else { 201 }
    }
    fn mode_name(self) -> &'static str {
        match self.mode {
            CheckoutMode::WhatsAppPreorder => "whatsapp_preorder",
            CheckoutMode::Digital => "digital",
            CheckoutMode::CpfComanda => "cpf_comanda",
        }
    }
}
fn fingerprint(raw: &CheckoutIntent, actor: Option<&str>, plan: CheckoutPlan) -> String {
    // Omit the single-use challenge and server-derived prices. A retry with an
    // identical payload gets the same fingerprint even after catalog changes.
    let mut stable = json!({"contract":"xtl-checkout-v1","name":raw.name,"phone":raw.phone,"lines":raw.lines,"note":raw.note,"fulfillment":raw.fulfillment,"subject":actor});
    if plan.compat {
        stable["contract"] = json!("xtl-checkout-v2");
        stable["mode"] = json!(plan.mode_name());
    }
    format!("{:x}", Sha256::digest(stable.to_string().as_bytes()))
}
async fn actual_store(tx: &Transaction<'_>) -> Result<StoreStatus, Failure> {
    // Caller holds a shared row lock on the authoritative store configuration.
    // Use a single fresh database clock, not the start of the transaction.
    let row=tx.query_one("WITH t AS MATERIALIZED (SELECT clock_timestamp() AS n) SELECT jsonb_build_object('time_zone',time_zone,'accepting_orders',accepting_orders,'enforce_opening_hours',enforce_opening_hours,'weekly_schedule',weekly_schedule,'holiday_exceptions',holiday_exceptions,'manual_state',manual_state) AS config,to_char(t.n AT TIME ZONE 'America/Sao_Paulo','YYYY-MM-DD') AS local_date,extract(dow FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int AS weekday,(extract(hour FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int*60+extract(minute FROM t.n AT TIME ZONE 'America/Sao_Paulo')::int) AS minute,floor(extract(epoch FROM t.n)*1000)::bigint AS epoch_ms,floor(extract(epoch FROM manual_override_until)*1000)::bigint AS override_ms FROM dp.store_operations CROSS JOIN t WHERE restaurant_id=$1",&[&"opanquecao"]).await?;
    let cfg: Value = row.try_get("config")?;
    let date: String = row.try_get("local_date")?;
    let weekday =
        u8::try_from(row.try_get::<_, i32>("weekday")?).map_err(|_| Failure::Unavailable)?;
    let minute =
        u16::try_from(row.try_get::<_, i32>("minute")?).map_err(|_| Failure::Unavailable)?;
    let epoch_ms: i64 = row.try_get("epoch_ms")?;
    let until: Option<i64> = row.try_get("override_ms")?;
    let status = store_status(
        &cfg,
        Some(StoreClock {
            date: &date,
            weekday,
            minute,
            epoch_ms,
        }),
        until,
    );
    if !matches!(
        status.reason,
        "emergency_closed"
            | "manual_open"
            | "manual_closed"
            | "scheduled_open"
            | "scheduled_closed"
            | "exception_open"
            | "exception_closed"
    ) {
        return Err(Failure::Unavailable);
    }
    Ok(status)
}
#[derive(Debug)]
struct Registration {
    plan: CheckoutPlan,
    request_id: String,
    fee: Option<i32>,
    prepaid: bool,
    replayed: bool,
    reference: String,
    notification: String,
    payment_status: String,
    order_status: String,
}
async fn register(
    client: &mut Client,
    raw: CheckoutIntent,
    actor: Option<&str>,
    areas: &Value,
    plan: CheckoutPlan,
    fence: Option<super::release_policy::FenceExpectation>,
) -> Result<Registration, Failure> {
    if !request_id(&raw.request_id) {
        return Err(Failure::Invalid);
    }
    if plan.requires_cpf && actor.is_none() {
        return Err(Failure::Login);
    }
    let fulfillment = fulfillment_for_mode(&raw.fulfillment, areas, plan.mode)
        .map_err(|_| Failure::Invalid)?;
    let prepaid = opanquecao_core::commerce::prepaid(&fulfillment, areas);
    let id = raw.request_id.to_ascii_lowercase();
    let reference = id[..8].to_ascii_uppercase();
    let digest = fingerprint(&raw, actor, plan);
    let subject = actor;
    let tx = client.transaction().await?;
    tx.batch_execute("SET LOCAL lock_timeout='3s'; SET LOCAL statement_timeout='5s';")
        .await?;
    if let Some(expected)=fence.as_ref() {
        if !super::postgres::authorize_fence(&tx,expected).await { return Err(Failure::Unavailable); }
    }
    // Serialize repeated IDs. Existing legacy hashes intentionally conflict
    // rather than creating a duplicate or silently accepting a different payload.
    tx.query_one(
        "SELECT pg_advisory_xact_lock(hashtextextended($1,0))",
        &[&id],
    )
    .await?;
    if let Some(row)=tx.query_opt("SELECT payload_sha256,account_subject,ref_code,telegram_state,payment_status,status,delivery_fee_cents FROM xtl_checkout.replay($1::text::uuid)",&[&id]).await?{
        let hash:String=row.try_get("payload_sha256")?;
        let owner:Option<String>=row.try_get("account_subject")?;
        if hash!=digest||owner.as_deref()!=subject{return Err(Failure::Conflict);}
        let reference=row.try_get("ref_code")?;
        let notification=row.try_get("telegram_state")?;
        let payment_status=row.try_get("payment_status")?;
        let fee=row.try_get("delivery_fee_cents")?;
        let order_status=row.try_get("status")?;
        tx.commit().await.map_err(|_|Failure::Uncertain)?;
        return Ok(Registration{plan,request_id:id,fee,prepaid,replayed:true,reference,notification,payment_status,order_status});
    }
    if !tx
        .query_one("SELECT xtl_checkout.lock_sources()", &[])
        .await?
        .try_get::<_, bool>(0)?
    {
        return Err(Failure::Unavailable);
    }
    let status = actual_store(&tx).await?;
    if !status.open {
        return Err(Failure::Closed);
    }
    let row = tx
        .query_one(
            "SELECT data,revision FROM dp.catalog WHERE id=$1",
            &[&"opanquecao"],
        )
        .await?;
    let catalog: Value = row.try_get("data")?;
    let revision: i32 = row.try_get("revision")?;
    if revision < 1 {
        return Err(Failure::Unavailable);
    }
    let order = validate_intent_for_mode(raw, &catalog, areas, status, plan.mode).map_err(|e| {
        if e == "STORE_CLOSED" {
            Failure::Closed
        } else {
            Failure::Invalid
        }
    })?;
    if order.name.chars().count() < 2 || order.subtotal_cents > 1_000_000 {
        return Err(Failure::Invalid);
    }
    let customer_id: Option<String> = if let Some(subject) = subject {
        let p = tx
            .query_opt(
                "SELECT name,phone,has_cpf FROM xtl_checkout.profile($1)",
                &[&subject],
            )
            .await?
            .ok_or(Failure::Forbidden)?;
        let name: String = p.try_get("name")?;
        let phone: String = p.try_get("phone")?;
        let has_cpf: bool = p.try_get("has_cpf")?;
        if name != order.name
            || order.phone.as_deref() != Some(phone.as_str())
            || plan.requires_cpf && !has_cpf
        {
            return Err(Failure::Forbidden);
        }
        if plan.mode == CheckoutMode::CpfComanda {
            // The database obtains the tab and its customer under the same transaction.
            None
        } else {
        Some(tx.query_one(
            "SELECT xtl_checkout.account_customer($1,$2)::text",
            &[&subject, &name],
        )
        .await?
        .try_get::<_, Option<String>>(0)?
        .ok_or(Failure::Forbidden)?)
        }
    } else if let Some(phone) = order.phone.as_deref() {
        Some(tx.query_one(
            "SELECT xtl_checkout.phone_customer($1,$2)::text",
            &[&order.name, &phone],
        )
        .await?
        .try_get::<_, Option<String>>(0)?
        .ok_or(Failure::Forbidden)?)
    } else {
        if !matches!(order.fulfillment, Fulfillment::Table { .. }) {
            return Err(Failure::Invalid);
        }
        Some(tx.query_one(
            "SELECT xtl_checkout.guest_customer($1::text::uuid,$2)::text",
            &[&id, &order.name],
        )
        .await?
        .try_get::<_, Option<String>>(0)?
        .ok_or(Failure::Conflict)?)
    };
    let items = serde_json::to_value(&order.lines).map_err(|_| Failure::Invalid)?;
    let fulfillment = serde_json::to_value(&order.fulfillment).map_err(|_| Failure::Invalid)?;
    let subtotal = i32::try_from(order.subtotal_cents).map_err(|_| Failure::Invalid)?;
    let fee = if matches!(order.fulfillment, Fulfillment::Delivery { .. }) {
        order
            .delivery_fee_cents
            .map(i32::try_from)
            .transpose()
            .map_err(|_| Failure::Invalid)?
    } else {
        None
    };
    let phone = order.phone.as_deref();
    // DB constraints, request ID uniqueness and the outbox are part of one transaction.
    let initial = plan.initial_status();
    let count = if plan.mode == CheckoutMode::CpfComanda {
        let inserted: bool = tx.query_one("SELECT xtl_checkout.insert_account_order($1,$2,$3,$4,$5,$6,$7,$8)", &[&id,&subject,&order.name,&phone,&items,&order.note,&subtotal,&digest]).await?.try_get(0)?;
        u64::from(inserted)
    } else {
        let customer_id = customer_id.ok_or(Failure::Forbidden)?;
        tx.execute("INSERT INTO dp.orders(request_id,ref_code,customer_id,origin,status,telegram_state,items,fulfillment,note,subtotal_cents,delivery_fee_cents,payload_sha256,account_subject,contact_name,contact_phone) VALUES($1::text::uuid,$2,$3::text::uuid,'site',$13,'pending',$4,$5,$6,$7,$8,$9,$10,$11,$12) ON CONFLICT(request_id) DO NOTHING",&[&id,&reference,&customer_id,&items,&fulfillment,&order.note,&subtotal,&fee,&digest,&subject,&order.name,&phone,&initial]).await?
    };
    if count != 1 {
        return Err(Failure::Conflict);
    }
    tx.execute("INSERT INTO dp.order_events(request_id,actor_id,next_status,next_payment) VALUES($1::text::uuid,$2,$3,'pending')",&[&id,&subject,&initial]).await?;
    tx.execute("INSERT INTO dp.xtl_order_outbox(request_id,event_type) VALUES($1::text::uuid,'order_registered')",&[&id]).await?;
    if !actual_store(&tx).await?.open {
        return Err(Failure::Closed);
    }
    tx.commit().await.map_err(|_| Failure::Uncertain)?;
    Ok(Registration {
        plan,
        request_id:id,
        fee,
        prepaid,
        replayed: false,
        reference,
        notification: "pending".into(),
        payment_status: "pending".into(),
        order_status: initial.into(),
    })
}

use super::checkout_identity as identity;
use worker::{Env, Method, Request, Response};

impl From<identity::Rejection> for Failure {
    fn from(error: identity::Rejection) -> Self {
        match error {
            identity::Rejection::Forbidden => Self::Forbidden,
            identity::Rejection::Unauthenticated => Self::Login,
            identity::Rejection::Unavailable | identity::Rejection::RateLimited => Self::Unavailable,
        }
    }
}

async fn submit(mut req: Request, env: &Env) -> Result<Registration, Failure> {
    let enabled = |key| env.var(key).is_ok_and(|v| v.to_string() == "true");
    // Only isolated integration environments with a dedicated database.
    if !super::release_policy::checkout_allowed(env)
        || ((enabled("CPF_COMANDA_ENABLED") || enabled("UNIFIED_CPF_COMANDA_ENABLED")) && !enabled("XTL_CHECKOUT_COMPAT_SANDBOX") && !super::release_policy::commercial_parity_rehearsal(env))
    {
        return Err(Failure::Unavailable);
    }
    let hml_guest = super::order_config::hml_guest_requested(env);
    if hml_guest && !super::order_config::hml_guest_allowed(env) {
        return Err(Failure::Unavailable);
    }
    let origin = identity::origin_guard(&req, env)?;
    let content_type = req
        .headers()
        .get("content-type")
        .map_err(|_| Failure::Invalid)?
        .unwrap_or_default();
    if !content_type
        .split(';')
        .next()
        .unwrap_or("")
        .trim()
        .eq_ignore_ascii_case("application/json")
    {
        return Err(Failure::Invalid);
    }
    let stream = req.stream().map_err(|_| Failure::Invalid)?;
    let value = super::reads::bounded(stream, 16000)
        .await
        .ok_or(Failure::Invalid)?;
    let raw: CheckoutIntent = serde_json::from_value(value).map_err(|_| Failure::Invalid)?;
    if hml_guest && !super::hml_guest_policy::fixture_identity(&raw.name,raw.phone.as_deref(),
        raw.fulfillment["type"].as_str().unwrap_or(""),raw.link_account) {
        return Err(Failure::Forbidden);
    }
    if !request_id(&raw.request_id) {
        return Err(Failure::Invalid);
    }
    let areas: Value = serde_json::from_str(include_str!("../../../delivery-areas.json"))
        .map_err(|_| Failure::Unavailable)?;
    let policy = super::order_config::compat_policy(env);
    let plan = CheckoutPlan::select(policy, &raw.fulfillment, raw.link_account)?;
    if (plan.needs_exact_notification() || super::release_policy::commercial_parity_rehearsal(env)) && !super::telegram::preorder_available(env).await {
        return Err(Failure::Unavailable);
    }
    fulfillment_for_mode(&raw.fulfillment, &areas, plan.mode)
        .map_err(|_| Failure::Invalid)?;
    identity::verify_challenge(&raw.challenge, &origin, env).await?;
    let actor = if !plan.compat || plan.requires_cpf {
        identity::actor(&req, &origin, env).await?
    } else { None };
    if plan.requires_cpf && actor.is_none() {
        return Err(Failure::Login);
    }
    let mut client = super::postgres::connect_checkout(env)
        .await
        .map_err(|_| Failure::Unavailable)?;
    register(
        &mut client,
        raw,
        actor.as_ref().map(identity::Actor::subject),
        &areas,
        plan,
        super::release_policy::checkout_fence(env),
    )
    .await
}

pub(super) async fn response(req: Request, env: &Env) -> worker::Result<Response> {
    let mut response = if req.method() != Method::Post {
        let mut res = Response::from_json(&json!({"error":"Método inválido."}))?.with_status(405);
        res.headers_mut().set("Allow", "POST")?;
        res
    } else {
        match submit(req, env).await {
            Err(failure) => failure.response()?,
            Ok(mut order) => {
                if order.plan.needs_exact_notification() && !order.replayed && order.notification == "pending" {
                    if let Ok(result) = super::telegram::process_preorder(env, &order.request_id).await {
                        order.notification = result;
                    }
                }
                if !order.plan.needs_exact_notification() && super::release_policy::commercial_parity_rehearsal(env)
                    && !order.replayed && order.notification=="pending" {
                    if let Ok(result)=super::telegram::process_digital_exact(env,&order.request_id).await {
                        order.notification=result;
                    }
                }
                let status = order.plan.receipt_status(&order.notification, order.replayed);
                let rehearsal=super::release_policy::commercial_rehearsal(env);
                let receipt=if rehearsal {
                    super::release_policy::live_receipt_projection(status,true)
                        .ok_or_else(|| worker::Error::RustError("Invalid receipt status".into()))?
                } else { super::release_policy::sandbox_receipt() };
                if status == 202 {
                    Response::from_json(&json!({"id":order.reference,"pending":true,"test":receipt.test,"rehearsal":rehearsal,
                        "error":"Pré-pedido registrado. Confirme o envio com a loja antes de repetir."}))?.with_status(202)
                } else {
                    Response::from_json(&json!({
                        "id":order.reference,"status":"registered","digital":!order.plan.needs_exact_notification(),"test":receipt.test,"rehearsal":rehearsal,
                        "tracking":receipt.tracking,"replayed":order.replayed,"telegramConfirmed":order.notification=="sent",
                        "prepaidPix":order.prepaid,"deliveryFeeCents":order.fee,
                        "paymentStatus":order.payment_status,"orderStatus":order.order_status
                    }))?.with_status(status)
                }
            },
        }
    };
    response
        .headers_mut()
        .set("Cache-Control", "private, no-store")?;
    response
        .headers_mut()
        .set("X-Content-Type-Options", "nosniff")?;
    response
        .headers_mut()
        .set("X-Robots-Tag", "noindex, nofollow, noarchive")?;
    Ok(response)
}


#[cfg(test)]
mod checkout_modes_tests {
    use super::*;
    #[test]
    fn checkout_plan_preserves_guest_preorder_and_requires_verified_cpf_when_linked() {
        let policy = CheckoutPolicy {
            digital: false, cpf_comanda: true,
            delivery_account_required: false, optional_account_links: true
        };
        let delivery = json!({"type":"delivery"});
        let guest = CheckoutPlan::select(Some(policy), &delivery, false).unwrap();
        assert_eq!(guest.mode, CheckoutMode::WhatsAppPreorder);
        assert!(!guest.requires_cpf);
        assert_eq!(guest.initial_status(), "pending_customer");
        assert!(guest.needs_exact_notification());
        assert!(CheckoutPlan::select(Some(policy), &delivery, true).unwrap().requires_cpf);
        let table = CheckoutPlan::select(Some(policy), &json!({"type":"table"}), false).unwrap();
        assert_eq!(table.mode, CheckoutMode::CpfComanda);
        assert!(table.requires_cpf);
        assert_eq!(table.initial_status(), "awaiting_acceptance");
        assert!(!table.needs_exact_notification());
        let legacy = CheckoutPlan::select(None, &delivery, false).unwrap();
        assert_eq!(legacy.mode, CheckoutMode::Digital);
        assert!(legacy.requires_cpf);
        assert!(CheckoutPlan::select(Some(policy), &json!({"type":"bogus"}), false).is_err());
    }
    #[test]
    fn preorders_only_succeed_after_confirmed_notification() {
        let plan = CheckoutPlan::select(Some(CheckoutPolicy {
            digital:false,cpf_comanda:true,delivery_account_required:false,optional_account_links:true
        }), &json!({"type":"pickup"}), false).unwrap();
        assert_eq!(plan.receipt_status("pending", false), 202);
        assert_eq!(plan.receipt_status("uncertain", true), 202);
        assert_eq!(plan.receipt_status("sent", true), 201);
        assert_eq!(plan.receipt_status("sent", false), 201);
        let legacy = CheckoutPlan::select(None,&json!({"type":"pickup"}),false).unwrap();
        assert_eq!(legacy.receipt_status("pending",false),201);
        assert_eq!(legacy.receipt_status("pending",true),200);
    }
}
