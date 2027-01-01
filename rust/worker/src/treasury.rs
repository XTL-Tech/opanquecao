// Treasury rules in native Rust. All arithmetic remains exact within JS safe integer limits.
use chrono::{Days, NaiveDate};
use serde_json::{json, Value};
use std::collections::BTreeMap;

const SAFE:i64=9_007_199_254_740_991;
pub(crate) const ROW_LIMIT:usize=5000;
fn safe(n:i64)->Option<i64>{(-SAFE..=SAFE).contains(&n).then_some(n)}
fn add(a:i64,b:i64)->Option<i64>{safe(a.checked_add(b)?)}
fn cents(v:&Value)->Option<i64>{safe(v.as_i64().or_else(||v.as_str()?.parse().ok())?)}
fn date(v:&str)->Option<NaiveDate>{
    let b=v.as_bytes();
    if b.len()!=10||b[4]!=b'-'||b[7]!=b'-'||!b.iter().enumerate().all(|(i,c)|matches!(i,4|7)||c.is_ascii_digit())||v.starts_with("0000"){return None;}
    NaiveDate::parse_from_str(v,"%Y-%m-%d").ok()
}
pub(crate) fn cnpj(raw:&str)->Option<String>{
    let cleaned:String=raw.chars().filter(|c|!matches!(c,'.'|'/'|'-'|'\u{0009}'..='\u{000d}'|'\u{0020}'|'\u{00a0}'|'\u{1680}'|'\u{2000}'..='\u{200a}'|'\u{2028}'|'\u{2029}'|'\u{202f}'|'\u{205f}'|'\u{3000}'|'\u{feff}')).collect();
    (cleaned.len()==14&&cleaned.bytes().all(|b|b.is_ascii_digit())&&cleaned.bytes().any(|b|b!=cleaned.as_bytes()[0])).then_some(cleaned)
}
fn alert(alerts:&mut Vec<Value>,level:&str,code:&str,message:impl Into<String>){alerts.push(json!({"level":level,"code":code,"message":message.into()}));}
pub(crate) fn compute(rows:&[Value],snap:&Value,today:&str,stale:bool)->Option<Value>{
    if rows.len()>ROW_LIMIT{return None;}
    let today=date(today)?;let soon=today.checked_add_days(Days::new(7))?;
    let mut alerts=Vec::new();let mut points=Vec::new();
    let(mut payables,mut receivables,mut loan_principal,mut overdue,mut unknown)=(0i64,0i64,0i64,0i64,0usize);
    let mut schedule:BTreeMap<NaiveDate,(i64,i64)>=BTreeMap::new();
    for row in rows{
        let a=cents(&row["remaining_cents"])?;
        let principal=cents(&row["remaining_principal"])?;
        if a<0||principal<0||principal>a{return None;}
        let k=row["kind"].as_str()?;if !matches!(k,"loan"|"supplier"|"other_payable"|"receivable"){return None;}
        let description=row["description"].as_str()?;
        let due=if row["due_on"].is_null(){None}else{Some(date(row["due_on"].as_str()?)?)};
        if a==0{continue;}
        let incoming=k=="receivable";
        if incoming{receivables=add(receivables,a)?;}else{payables=add(payables,a)?;}
        if k=="loan"{loan_principal=add(loan_principal,principal)?;}
        let Some(due)=due else{unknown+=1;continue;};
        if due<today{
            if !incoming{overdue=add(overdue,a)?;}
            alert(&mut alerts,if incoming{"warning"}else{"critical"},"overdue",format!("{} — {}",description,if incoming{"recebimento vencido"}else{"pagamento vencido"}));
        }else if due==today&&!incoming{alert(&mut alerts,"critical","due_today",format!("{description} — vence hoje"));}
        else if due<=soon{alert(&mut alerts,"warning","due_soon",format!("{description} — vence nos próximos 7 dias"));}
        if !snap.is_null()&&!stale&&!(incoming&&due<today){
            let flow=schedule.entry(due.max(today)).or_default();
            if incoming{flow.0=add(flow.0,a)?;}else{flow.1=add(flow.1,a)?;}
        }
    }
    if unknown>0{alert(&mut alerts,"warning","no_due",format!("{unknown} registro(s) sem vencimento: projeção incompleta."));}
    if snap.is_null(){alert(&mut alerts,"warning","no_snapshot","Informe o saldo atual conciliado para projetar caixa.");}
    else if stale{alert(&mut alerts,"warning","stale_snapshot","Saldo desatualizado: reconcilie o caixa após os movimentos registrados.");}
    else{
        let initial=cents(&snap["amount_cents"])?;let reserve=cents(&snap["reserve_cents"])?;
        if reserve<0{return None;}
        let(mut balance,mut minimum,mut projected_in,mut projected_out)=(initial,initial,0i64,0i64);
        let mut flows=schedule.into_iter().peekable();
        for days in [0,7,30,60,90]{
            let end=today.checked_add_days(Days::new(days))?;
            if end.format("%Y-%m-%d").to_string().len()!=10{return None;}
            while flows.peek().is_some_and(|(d,_)|*d<=end){
                let (_, (incoming,outgoing))=flows.next()?;
                let before=add(balance,-outgoing)?;minimum=minimum.min(before);balance=add(before,incoming)?;
                projected_in=add(projected_in,incoming)?;projected_out=add(projected_out,outgoing)?;
            }
            points.push(json!({"days":days,"date":end.format("%Y-%m-%d").to_string(),"balanceCents":balance,"inCents":projected_in,"outCents":projected_out,"minimumCents":minimum}));
        }
        if minimum<0{alert(&mut alerts,"critical","cash_negative","Déficit previsto em até 90 dias (saídas antes das entradas do mesmo dia).");}
        else if minimum<reserve{alert(&mut alerts,"warning","reserve_low","Caixa projetado abaixo da reserva mínima.");}
    }
    alerts.sort_by_key(|a|a["level"]!="critical");
    Some(json!({"payables":payables,"receivables":receivables,"loanPrincipal":loan_principal,"overdue":overdue,"points":points,"alerts":alerts}))
}
fn select_fields(input:&Value,keys:&[&str])->Option<Value>{
    let mut out=serde_json::Map::new();
    for key in keys{out.insert((*key).into(),input.get(key)?.clone());}
    Some(Value::Object(out))
}
pub(crate) fn projection(input:&Value,company:&str)->Option<Value>{
    if input["cnpj"]!=company{return None;}
    let today=input["today"].as_str()?;date(today)?;
    let stale=input["stale"].as_bool()?;
    let raw=input["rows"].as_array()?;
    if raw.len()>ROW_LIMIT||input["totalRecords"].as_u64()?!=raw.len() as u64{return None;}
    let snap=if input["snapshot"].is_null(){if stale{return None;}Value::Null}else{
        let s=&input["snapshot"];
        let amount=cents(&s["amount_cents"])?;let reserve=cents(&s["reserve_cents"])?;
        if !(-10_000_000_000..=10_000_000_000).contains(&amount)||!(0..=10_000_000_000).contains(&reserve){return None;}
        let business=s["business_date"].as_str()?;date(business)?;
        if stale!=(business!=today||s["changed"].as_bool()?){return None;}
        select_fields(s,&["id","amount_cents","reserve_cents","created_at","business_date","changed"])?
    };
    let mut rows=Vec::with_capacity(raw.len());
    for r in raw{
        let keys:&[&str]=match r["source"].as_str()?{
          "treasury"=>&["id","kind","description","counterparty","contract_ref","due_on","principal_cents","charges_cents","remaining_principal","remaining_charges","remaining_cents","source"],
          "cost"=>&["id","kind","description","counterparty","due_on","remaining_cents","remaining_principal","remaining_charges","source"],_=>return None};
        rows.push(select_fields(r,keys)?);
    }
    let mut report=compute(&rows,&snap,today,stale)?;
    alert(report["alerts"].as_array_mut()?,"warning","manual_scope","Projeção manual: confirme compras, recebíveis, saldos e obrigações não integrados. Não registre novamente despesas já incluídas.");
    report["cnpj"]=json!(company);report["today"]=json!(today);report["snapshot"]=snap;report["stale"]=json!(stale);
    report["totalRecords"]=json!(rows.len());rows.truncate(300);report["rows"]=json!(rows);Some(report)
}
#[cfg(test)]
mod tests{
    use super::*;
    #[test]
    fn matches_node_projection_fixtures(){
        let fixtures:Value=serde_json::from_str(include_str!("../tests/fixtures/treasury-projection.json")).unwrap();
        for f in fixtures.as_array().unwrap(){assert_eq!(compute(f["rows"].as_array().unwrap(),&f["snap"],f["today"].as_str().unwrap(),f["stale"].as_bool().unwrap()).unwrap(),f["expected"]);}
    }
    #[test]
    fn rejects_bad_cnpj_dates_and_overflow(){
        assert_eq!(cnpj("12.345.678/0001-95"),Some("12345678000195".into()));
        assert!(cnpj("11.111.111/1111-11").is_none());assert!(cnpj("x12345678000195").is_none());
        let row=json!({"kind":"supplier","due_on":"2027-01-01","remaining_cents":SAFE,"remaining_principal":SAFE,"description":"QA"});
        assert!(compute(&[row.clone(),row],&Value::Null,"2027-01-01",false).is_none());
        assert!(compute(&[],&Value::Null,"2027-02-29",false).is_none());
    }
}
