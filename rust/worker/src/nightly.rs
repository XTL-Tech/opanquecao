use serde_json::{json, Value};
use chrono::NaiveDate;
use worker::{Env, Headers, Method};

const SAFE: u64 = 9_007_199_254_740_991;
const TOTALS: [&str; 6] = ["cash","pix","credit","debit","other","unclassified"];
const FIELDS: [&str; 20] = ["received_orders","cancelled","delivered","open_orders","unpaid","unknown_fee","unpaid_cents",
    "payments","paid_cancelled","paid_total","cash","pix","credit","debit","other","unclassified","settled_orders",
    "settled_total","late_payments","undated_payments"];
pub(super) fn integer(v:&Value) -> Option<u64> {
    let n = v.as_u64().or_else(|| {
        let s=v.as_str()?;
        if s.is_empty() || (s.len()>1 && s.starts_with('0')) || !s.bytes().all(|b|b.is_ascii_digit()) {return None;}
        s.parse().ok()
    })?;
    (n<=SAFE).then_some(n)
}
pub(super) fn money(n:u64)->String {
    let whole=(n/100).to_string();
    let mut grouped=String::new();
    for (i,ch) in whole.chars().enumerate() {
        if i>0 && (whole.len()-i)%3==0 {grouped.push('.');}
        grouped.push(ch);
    }
    format!("R$\u{a0}{grouped},{:02}",n%100)
}
pub(super) fn render(s:&Value)->Option<String> {
    let date=s["date"].as_str()?;
    if date.len()!=10 || date.starts_with("0000") {return None;}
    let day=NaiveDate::parse_from_str(date,"%Y-%m-%d").ok()?;
    if day.format("%Y-%m-%d").to_string()!=date {return None;}
    for key in FIELDS.into_iter().chain(["excluded_payments"]) {integer(&s[key])?;}
    let n=|key| integer(&s[key]);
    let sum=TOTALS.into_iter().try_fold(0u64,|total,k| total.checked_add(n(k)?))?;
    if sum>SAFE || sum!=n("paid_total")? || (n("payments")?==0 && sum!=0) {return None;}
    let mut lines=vec![
        "🌙 O PANQUECÃO — RESUMO DE CAIXA".to_string(),format!("📅 {}",day.format("%d/%m/%Y")),String::new(),
        format!("💵 Dinheiro: {}",money(n("cash")?)),format!("📱 Pix: {}",money(n("pix")?)),
        format!("💳 Crédito: {}",money(n("credit")?)),format!("💳 Débito: {}",money(n("debit")?))];
    if n("other")?>0 {lines.push(format!("Outros: {}",money(n("other")?)));}
    if n("unclassified")?>0 {lines.push(format!("Sem classificação: {}",money(n("unclassified")?)));}
    lines.extend([String::new(),format!("💰 Total registrado (recebido): {}",money(sum)),String::new()]);
    if n("payments")?==0 {lines.push("Nenhum pagamento confirmado nesta data.".into());}
    if n("unpaid")?>0 {lines.push(format!("⏳ {} pedido(s) sem pagamento confirmado · {}\nNão compõe o caixa.",n("unpaid")?,money(n("unpaid_cents")?)));}
    if n("unknown_fee")?>0 {lines.push(format!("Fretes a definir: {} pedido(s).",n("unknown_fee")?));}
    if n("open_orders")?>0 {lines.push(format!("Pedidos em aberto: {}",n("open_orders")?));}
    if n("paid_cancelled")?>0 {lines.push(format!("Pagamentos em pedidos cancelados: {}; confira.",n("paid_cancelled")?));}
    if n("late_payments")?>0 {lines.push(format!("{} pagamento(s) confirmados fora desta data.",n("late_payments")?));}
    if n("undated_payments")?>0 {lines.push(format!("{} pagamento(s) sem data de confirmação; confira.",n("undated_payments")?));}
    if n("excluded_payments")?>0 {lines.push(format!("{} pagamento(s) fora do escopo do relatório; confira.",n("excluded_payments")?));}
    lines.push("Valores registrados até esta consulta.".into());
    Some(lines.join("\n"))
}
fn unavailable()->worker::Error {worker::Error::RustError("Nightly reconciliation required".into())}
struct Target { chat:i64, endpoint:String }
impl Target {
    fn configured(env:&Env)->Option<Self> {
        let chat=env.secret("XTL_NIGHTLY_CHAT_ID").ok()?.to_string().parse::<i64>().ok()?;
        let token=env.secret("XTL_NIGHTLY_BOT_TOKEN").ok()?.to_string();
        let (id,key)=token.split_once(':')?;
        if chat>=0 || id.is_empty() || !id.bytes().all(|b|b.is_ascii_digit()) ||
            !(30..=100).contains(&key.len()) || !key.bytes().all(|b|b.is_ascii_alphanumeric()||b"-_".contains(&b)) {return None;}
        Some(Self{chat,endpoint:format!("https://api.telegram.org/bot{token}/sendMessage")})
    }
    async fn send(&self,text:&str)->Option<i64> {
        let headers=Headers::new();
        headers.set("content-type","application/json").ok()?;
        let (result,_)=super::checkout_identity::exchange(&self.endpoint,
            Method::Post,headers,Some(json!({"chat_id":self.chat,"text":text}))).await.ok()?;
        if result["ok"]!=true || result["result"]["chat"]["id"].as_i64()!=Some(self.chat) {return None;}
        result["result"]["message_id"].as_i64().filter(|x|*x>0)
    }
}
pub(super) async fn process(env:&Env)->worker::Result<()> {
    let enabled=|k|env.var(k).is_ok_and(|v|v.to_string()=="true");
    if !enabled("XTL_NIGHTLY_ENABLED") || !enabled("XTL_NIGHTLY_SANDBOX") ||
        !enabled("XTL_TELEGRAM_ENABLED") || !env.var("XTL_CRON_OWNER").is_ok_and(|v|v.to_string()=="cloudflare") {
        return Err(unavailable());
    }
    // Dedicated credential for claim/finish only; no raw customer or order reads.
    // Validate destination before claiming the business day to avoid needless ambiguity.
    let target=Target::configured(env).ok_or_else(unavailable)?;
    let db=super::postgres::connect(env,"XTL_NIGHTLY_DATABASE_URL").await?;
    let snapshot:Option<Value>=db.query_one("SELECT xtl_nightly.claim()",&[]).await.map_err(|_|unavailable())?.try_get(0).map_err(|_|unavailable())?;
    let Some(snapshot)=snapshot else {return Ok(());};
    let day=snapshot["date"].as_str().ok_or_else(unavailable)?;
    let message=match render(&snapshot) {
        Some(text)=>target.send(&text).await,
        None=>None,
    };
    let state=if message.is_some(){"sent"}else{"uncertain"};
    let recorded:bool=db.query_one("SELECT xtl_nightly.finish($1::text::date,$2,$3)",&[&day,&state,&message])
        .await.map_err(|_|unavailable())?.try_get(0).map_err(|_|unavailable())?;
    if !recorded || message.is_none() {return Err(unavailable());}
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;
    fn sample() -> Value {
        json!({"date":"2027-01-01","received_orders":3,"cancelled":0,"delivered":1,"open_orders":2,
            "unpaid":2,"unknown_fee":1,"unpaid_cents":3000,"payments":1,"paid_cancelled":0,
            "paid_total":125050,"cash":125050,"pix":0,"credit":0,"debit":0,"other":0,"unclassified":0,
            "settled_orders":1,"settled_total":125050,"late_payments":1,"undated_payments":0,"excluded_payments":2})
    }
    #[test]
    fn report_renders_received_separately_from_pending_orders() {
        let text=render(&sample()).unwrap();
        assert!(text.contains("01/01/2027"));
        assert!(text.contains("Dinheiro: R$\u{a0}1.250,50"));
        assert!(text.contains("Total registrado (recebido): R$\u{a0}1.250,50"));
        assert!(text.contains("2 pedido(s) sem pagamento confirmado · R$\u{a0}30,00"));
        assert!(text.contains("Não compõe o caixa."));
        assert!(text.contains("Fretes a definir: 1 pedido(s)."));
        assert!(text.contains("1 pagamento(s) confirmados fora desta data."));
        assert!(text.contains("2 pagamento(s) fora do escopo do relatório; confira."));
    }
    #[test]
    fn report_never_turns_missing_invalid_or_inconsistent_data_into_zero() {
        let mut s=sample(); s["cash"]=json!("125050");
        assert!(render(&s).is_some());
        for v in [json!(null),json!(-1),json!(1.25),json!(""),json!("01"),json!(9_007_199_254_740_992u64)] {
            s["cash"]=v; assert!(render(&s).is_none());
        }
        s=sample();s["cash"]=json!(0);assert!(render(&s).is_none());
        s=sample();s["payments"]=json!(0);assert!(render(&s).is_none());
        s=sample();s["date"]=json!("2027-02-29");assert!(render(&s).is_none());
        s=sample();s["cash"]=json!(0);s["paid_total"]=json!(0);s["payments"]=json!(0);
        let text=render(&s).unwrap();assert!(text.contains("Nenhum pagamento confirmado nesta data."));
        assert!(text.contains("2 pedido(s) sem pagamento confirmado"));
    }
}
