use opanquecao_core::commerce::*;
use serde_json::{json, Value};
fn catalog() -> Value {
    serde_json::from_str(include_str!("../../cardapio.json")).unwrap()
}
fn areas() -> Value {
    serde_json::from_str(include_str!("../../delivery-areas.json")).unwrap()
}
fn cfg() -> Value {
    json!({"time_zone":"America/Sao_Paulo","accepting_orders":true,"enforce_opening_hours":true,"manual_state":"auto","weekly_schedule":{"0":[],"1":[],"2":[],"3":[{"start":"19:00","end":"23:00"}],"4":[],"5":[],"6":[]},"holiday_exceptions":{}})
}
fn clock(minute: u16) -> StoreClock<'static> {
    StoreClock {
        date: "2026-12-09",
        weekday: 3,
        minute,
        epoch_ms: 100,
    }
}
#[test]
fn closed_at_boundaries_and_fail_closed() {
    let mut c = cfg();
    assert!(!store_status(&c, Some(clock(1139)), None).open);
    assert!(store_status(&c, Some(clock(1140)), None).open);
    assert!(store_status(&c, Some(clock(1379)), None).open);
    assert!(!store_status(&c, Some(clock(1380)), None).open);
    assert!(!store_status(&c, None, None).open);
    c["accepting_orders"] = json!(false);
    assert!(!store_status(&c, Some(clock(1200)), None).open);
}
#[test]
fn manual_and_holiday() {
    let mut c = cfg();
    c["manual_state"] = json!("closed");
    assert!(!store_status(&c, Some(clock(1200)), Some(101)).open);
    assert!(store_status(&c, Some(clock(1200)), Some(100)).open);
    assert!(!store_status(&c, Some(clock(1200)), None).open);
    c["manual_state"] = json!("auto");
    c["holiday_exceptions"] = json!({"2026-12-09":[]});
    assert!(!store_status(&c, Some(clock(1200)), None).open);
    c["holiday_exceptions"] = json!({"2026-02-30":[]});
    assert!(!store_status(&c, Some(clock(1200)), None).open);
}
#[test]
fn fulfillment_and_payment() {
    let a = json!({"cities":{"Nova Hartz":[{"name":"Centro","feeCents":700}],"Parobé":[]},"defaultFeeCents":{"Parobé":3500},"cityWideFeeCities":["Parobé"],"prepaidPixCities":["Parobé"]});
    let mut f = json!({"type":"delivery","city":"Nova Hartz","neighborhood":"Centro","street":"Rua Teste","number":"12","latitude":"-29.5","longitude":"-50.9"});
    assert!(matches!(
        fulfillment(&f, &a).unwrap(),
        Fulfillment::Delivery {
            location: Some(_),
            ..
        }
    ));
    assert_eq!(delivery_fee("Nova Hartz", "Centro", &a), Some(700));
    assert_eq!(delivery_fee("Nova Hartz", "__other__", &a), None);
    f["longitude"] = Value::Null;
    assert!(fulfillment(&f, &a).is_err());
    f["longitude"] = json!(181);
    assert!(fulfillment(&f, &a).is_err());
    assert!(fulfillment(&json!({"type":"table","table":"M1","latitude":0}), &a).is_err());
    assert_eq!(
        payment(&json!({"method":"cash","changeForCents":5000}), 3000, true)
            .unwrap()
            .change_cents,
        Some(2000)
    );
    assert_eq!(
        payment(&json!({"method":"cash","changeForCents":5000}), 3000, false)
            .unwrap()
            .change_cents,
        None
    );
    assert!(payment(&json!({"method":"pix","changeForCents":5000}), 3000, true).is_err());
    assert!(payment(&json!({"method":"cash","changeForCents":100}), 3000, true).is_err());
}
#[test]
fn actual_catalog_and_intent() {
    let c = catalog();
    let a = areas();
    assert!(c["categorias"].as_array().unwrap().len() >= 12);
    let mut raw = json!({"requestId":"00000000-0000-4000-8000-000000000001","name":"Cliente Teste","phone":"(51) 99999-9999","lines":[],"note":"","challenge":"synthetic","fulfillment":{"type":"pickup"}});
    assert!(request_id(raw["requestId"].as_str().unwrap()));
    assert!(!request_id("00000000-0000-3000-8000-000000000001"));
    let synthetic =
        json!({"categorias":[{"id":"bebidas","itens":[{"nome":"Suco","preco":"R$ 10,50"}]}]});
    raw["lines"] =
        json!([{"category":"bebidas","product":"Suco","option":"Único","quantity":2,"note":""}]);
    let closed = store_status(&cfg(), Some(clock(1000)), None);
    assert_eq!(
        validate_intent(
            serde_json::from_value(raw.clone()).unwrap(),
            &synthetic,
            &a,
            closed,
            true
        )
        .unwrap_err(),
        "STORE_CLOSED"
    );
    let open = store_status(&cfg(), Some(clock(1200)), None);
    let validated = validate_intent(
        serde_json::from_value(raw.clone()).unwrap(),
        &synthetic,
        &a,
        open,
        true,
    )
    .unwrap();
    assert_eq!(validated.subtotal_cents, 2100);
    assert_eq!(validated.total_cents, Some(2100));
    raw["lines"][0]["quantity"] = json!(11);
    assert!(validate_intent(
        serde_json::from_value(raw).unwrap(),
        &synthetic,
        &a,
        open,
        true
    )
    .is_err());
}

#[test]
fn production_checkout_modes_preserve_whatsapp_and_cpf_table() {
    let policy=CheckoutPolicy{digital:false,cpf_comanda:true,delivery_account_required:false,optional_account_links:true};
    let a=areas();
    let pickup=json!({"type":"pickup"});
    let table=json!({"type":"table"});
    let delivery=json!({"type":"delivery","city":"Nova Hartz","neighborhood":"Centro","street":"Rua Teste","number":"12"});
    assert_eq!(policy.mode(&pickup),Ok(CheckoutMode::WhatsAppPreorder));
    assert_eq!(policy.mode(&delivery),Ok(CheckoutMode::WhatsAppPreorder));
    assert_eq!(policy.mode(&table),Ok(CheckoutMode::CpfComanda));
    assert!(!policy.account_required(CheckoutMode::WhatsAppPreorder,&delivery,false));
    assert!(policy.account_required(CheckoutMode::WhatsAppPreorder,&delivery,true));
    assert!(policy.account_required(CheckoutMode::CpfComanda,&table,false));
    assert!(policy.account_required(CheckoutMode::Digital,&delivery,false));
    assert!(!policy.account_required(CheckoutMode::Digital,&pickup,false));
    let f=fulfillment_for_mode(&table,&a,CheckoutMode::CpfComanda).unwrap();
    assert_eq!(serde_json::to_value(f).unwrap(),table);
    assert!(fulfillment_for_mode(&json!({"type":"table","table":"UNTRUSTED"}),&a,CheckoutMode::CpfComanda).is_err());
    assert!(fulfillment_for_mode(&json!({"type":"table","latitude":0}),&a,CheckoutMode::CpfComanda).is_err());
    assert!(fulfillment_for_mode(&table,&a,CheckoutMode::Digital).is_err());
    let id="00000000-0000-4000-8000-000000000001";
    let catalog=json!({"categorias":[{"id":"bebidas","itens":[{"nome":"Suco","preco":"R$ 10,50"}]}]});
    let raw=json!({"requestId":id,"name":"Cliente Teste","phone":"51999999999","lines":[{"category":"bebidas","product":"Suco","option":"Único","quantity":2,"note":""}],"note":"","challenge":"test","fulfillment":table});
    let order=validate_intent_for_mode(serde_json::from_value(raw.clone()).unwrap(),&catalog,&a,store_status(&cfg(),Some(clock(1200)),None),CheckoutMode::CpfComanda).unwrap();
    assert_eq!(order.subtotal_cents,2100);
    assert!(matches!(order.fulfillment,Fulfillment::AccountTable));
    let mut no_phone=raw; no_phone["phone"]=Value::Null;
    assert!(validate_intent_for_mode(serde_json::from_value(no_phone).unwrap(),&catalog,&a,store_status(&cfg(),Some(clock(1200)),None),CheckoutMode::CpfComanda).is_err());
}
