use opanquecao_core::*;
use serde_json::{json, Value};

#[test]
fn cpf_and_currency() {
    assert_eq!(normalize_cpf("529.982.247-25"), Ok("52998224725".into()));
    for invalid in [
        "00000000000",
        "11111111111",
        "52998224724",
        "529x98224725",
        "",
    ] {
        assert!(normalize_cpf(invalid).is_err());
    }
    assert_eq!(reward_cents(10000), Ok(500));
    assert_eq!(reward_cents(999), Ok(49));
    assert_eq!(reward_cents(0), Ok(0));
    assert!(reward_cents(u64::MAX).is_err());
    assert_eq!(parse_brl_cents("R$ 23,00"), Some(2300));
    for invalid in ["R$ 1,2", "R$ -1,00", "R$ 1.000,00", "R$ 2,00 ", "23,00"] {
        assert_eq!(parse_brl_cents(invalid), None);
    }
}
#[test]
fn hours_fail_closed() {
    assert_eq!(parse_minutes("23:59"), Some(1439));
    assert_eq!(parse_minutes("24:00"), None);
    let windows = vec![("18:00".into(), "22:00".into())];
    assert_eq!(in_windows(&windows, 1080), Ok(true));
    assert_eq!(in_windows(&windows, 1320), Ok(false));
    assert!(in_windows(&[("22:00".into(), "01:00".into())], 1300).is_err());
}
#[test]
fn real_catalog_minimum() {
    let catalog: Value = serde_json::from_str(include_str!("../../cardapio.json")).unwrap();
    assert_eq!(minimum_reward_cents(&catalog), Some(2300));
}
#[test]
fn prices_and_paused_products() {
    let mut catalog =
        json!({"categorias":[{"id":"bebidas","itens":[{"nome":"Suco","preco":"R$ 10,50"}]}]});
    let line: OrderLine = serde_json::from_value(json!({"category":"bebidas","product":"Suco","option":"Único","quantity":2,"note":" sem gelo "})).unwrap();
    let out = price_order(&catalog, std::slice::from_ref(&line)).unwrap();
    assert_eq!(out[0].cents, 1050);
    assert_eq!(out[0].note, "sem gelo");
    assert_eq!(out[0].quantity, 2);
    catalog["categorias"][0]["itens"][0]["available"] = json!(false);
    assert!(price_order(&catalog, &[line]).is_err());
    assert_eq!(
        public_catalog(&catalog).unwrap()["categorias"][0]["itens"],
        json!([])
    );
}
#[test]
fn acai_rejects_duplicate_and_forged_extras() {
    let catalog = json!({"categorias":[{"id":"acai","itens":[{"nome":"Açaí","tags":["Banana"],"tamanhos_acai":[{"tamanho":"300ml","preco":"R$ 12,00","obs":"1 complementos grátis"},{"tamanho":"Paçoca","preco":"R$ 2,00","obs":"Adicional pago"}]}]}]});
    let mut line: OrderLine = serde_json::from_value(json!({"category":"acai","product":"Açaí","option":"300ml","quantity":1,"note":"","freeExtras":["Banana"],"paidExtras":["Paçoca"]})).unwrap();
    assert_eq!(
        price_order(&catalog, std::slice::from_ref(&line)).unwrap()[0].cents,
        1400
    );
    line.free_extras = Some(vec!["Banana".into(), "Banana".into()]);
    assert!(price_order(&catalog, std::slice::from_ref(&line)).is_err());
    line.free_extras = None;
    line.paid_extras = Some(vec!["Inventado".into()]);
    assert!(price_order(&catalog, &[line]).is_err());
}
