// Schedule validation: local calendar data is advisory, never automatically opens the store.
use serde_json::{json, Value};
use opanquecao_core::commerce::{store_status, StoreClock};
use worker::{Env,Response,Result};
use super::{postgres,reads};
fn fail(status:u16,message:&str)->Result<Response>{reads::reply(status,json!({"error":message}))}
fn days(y:i32,m:i32)->i32 {
    match m {1|3|5|7|8|10|12=>31,4|6|9|11=>30,2 if y%4==0&&(y%100!=0||y%400==0)=>29,2=>28,_=>0}
}
fn date_valid(s:&str)->bool {
    let b=s.as_bytes();
    if b.len()!=10||b[4]!=b'-'||b[7]!=b'-'||!b.iter().enumerate().all(|(i,c)|matches!(i,4|7)||c.is_ascii_digit()){return false;}
    let (Ok(y),Ok(m),Ok(d))=(s[..4].parse::<i32>(),s[5..7].parse::<i32>(),s[8..].parse::<i32>()) else{return false;};
    (2026..=2100).contains(&y)&&d>0&&d<=days(y,m)
}
fn easter(y:i32)->(i32,i32) {
    let a=y%19;let b=y/100;let c=y%100;let d=b/4;let e=b%4;let f=(b+8)/25;let g=(b-f+1)/3;
    let h=(19*a+b-d-g+15)%30;let i=c/4;let k=c%4;let l=(32+2*e+2*i-h-k)%7;let m=(a+11*h+22*l)/451;
    let n=h+l-7*m+114;(n/31,n%31+1)
}
fn shifted(y:i32,month:i32,day:i32,offset:i32)->String {
    let mut ordinal=(1..month).map(|m|days(y,m)).sum::<i32>()+day+offset;
    let mut m=1;
    while ordinal>days(y,m)&&m<12 {ordinal-=days(y,m);m+=1;}
    format!("{y:04}-{m:02}-{ordinal:02}")
}
fn calendar(y:i32)->Vec<Value> {
    if !(2026..=2100).contains(&y){return Vec::new();}
    let mut out=Vec::new();
    for (date,name) in [("01-01","Confraternização Universal"),("04-21","Tiradentes"),("05-01","Dia do Trabalho"),("09-07","Independência do Brasil"),("10-12","Nossa Senhora Aparecida"),("11-02","Finados"),("11-15","Proclamação da República"),("11-20","Consciência Negra"),("12-25","Natal")] {
        out.push(json!({"date":format!("{y}-{date}"),"name":name,"scope":"nacional","review":false}));
    }
    for (date,name,scope) in [("09-20","Revolução Farroupilha","estadual RS"),("12-24","Véspera de Natal","data especial"),("12-31","Véspera de Ano-Novo","data especial")] {
        out.push(json!({"date":format!("{y}-{date}"),"name":name,"scope":scope,"review":false}));
    }
    let (m,d)=easter(y);
    for (offset,name,scope,review) in [(-47,"Carnaval","ponto facultativo",false),(-2,"Sexta-feira Santa","religioso",true),(0,"Páscoa","comemorativo",false),(60,"Corpus Christi","ponto facultativo / local",true)] {
        out.push(json!({"date":shifted(y,m,d,offset),"name":name,"scope":scope,"review":review}));
    }
    out.push(if y==2026{json!({"date":"2026-12-07","name":"Aniversário de Nova Hartz (feriado transferido)","scope":"municipal","review":false})}
      else{json!({"date":format!("{y}-12-02"),"name":"Aniversário de Nova Hartz — confirmar data oficial","scope":"municipal","review":true})});
    out.sort_by(|a,b|a["date"].as_str().cmp(&b["date"].as_str()));out
}
fn minutes(s:&str)->Option<u16> {
    let b=s.as_bytes();
    if b.len()!=5||b[2]!=b':'||!b.iter().enumerate().all(|(i,c)|i==2||c.is_ascii_digit()){return None;}
    let h=s[..2].parse::<u16>().ok()?;let m=s[3..].parse::<u16>().ok()?;
    (h<24&&m<60).then_some(h*60+m)
}
fn windows(v:&Value)->Option<Value>{
    let raw=v.as_array().filter(|v|v.len()<=4)?;
    let mut sorted=Vec::new();
    for x in raw {
        let (start,end)=(x["start"].as_str()?,x["end"].as_str()?);
        let (a,b)=(minutes(start)?,minutes(end)?);
        if a>=b{return None;}
        sorted.push((a,b,json!({"start":start,"end":end})));
    }
    sorted.sort_by_key(|x|x.0);
    if sorted.windows(2).any(|p|p[0].1>p[1].0){return None;}
    Some(Value::Array(sorted.into_iter().map(|x|x.2).collect()))
}
fn agenda(v:&Value)->Option<Value>{
    let obj=v.as_object().filter(|v|v.len()==7)?;
    let mut out=serde_json::Map::new();
    for d in 0..7 {let k=d.to_string();out.insert(k.clone(),windows(obj.get(&k)?)?);}
    Some(Value::Object(out))
}
fn exceptions(v:&Value)->Option<Value>{
    let obj=v.as_object().filter(|v|v.len()<=200)?;
    let mut out=serde_json::Map::new();
    for (date,w) in obj{if !date_valid(date){return None;}out.insert(date.clone(),windows(w)?);}
    Some(Value::Object(out))
}
fn int(v:&Value)->Option<i32>{v.as_i64().and_then(|n|i32::try_from(n).ok()).or_else(||v.as_str()?.parse().ok())}
pub(super) async fn get(env:&Env,id:&str,owner:&str)->Result<Response>{
    let Ok(db)=postgres::connect(env,"XTL_PANEL_STORE_READ_DATABASE_URL").await else{return fail(503,"Horários indisponíveis.");};
    let Ok(row)=db.query_one("SELECT xtl_panel_store.get($1,$2)",&[&id,&owner]).await else{return fail(503,"Horários indisponíveis.");};
    let Ok(v)=row.try_get::<_,Value>(0) else{return fail(503,"Horários indisponíveis.");};
    if v["status"]==403{return fail(403,"Horários restritos à administração.");}
    let c=&v["clock"];let Some(date)=c["date"].as_str().filter(|s|date_valid(s)) else{return fail(503,"Horários indisponíveis.");};
    let Some(year)=date[..4].parse::<i32>().ok() else{return fail(503,"Horários indisponíveis.");};
    let mut holidays=calendar(year);holidays.extend(calendar(year+1));
    let config=&v["config"];
    let status=if config.is_null(){Value::Null}else{
        let clock=match (c["weekday"].as_u64(),c["minute"].as_u64(),c["epoch_ms"].as_i64()){
            (Some(d),Some(m),Some(e)) if d<7&&m<1440=>Some(StoreClock{date,weekday:d as u8,minute:m as u16,epoch_ms:e}),_=>None
        };
        let status=store_status(config,clock,c["override_ms"].as_i64());
        json!({"open":status.open,"reason":status.reason,"date":date})
    };
    let integrated=env.var("STORE_HOURS_MODE").is_ok_and(|v|v.to_string()=="required")&&env.var("STORE_HOURS_SOURCE").is_ok_and(|v|v.to_string()=="neon");
    reads::reply(200,json!({"config":config,"holidays":holidays,"status":status,"integrated":integrated}))
}
pub(super) async fn save(env:&Env,id:&str,owner:&str,body:&Value)->Result<Response>{
    let Some(week)=agenda(&body["weeklySchedule"]) else{return fail(400,"Configure os sete dias e os períodos de atendimento.");};
    let Some(accepting)=body["acceptingOrders"].as_bool() else{return fail(400,"Selecione o modo de atendimento.");};
    let mode=body["manualState"].as_str().unwrap_or("auto");
    if !matches!(mode,"auto"|"open"|"closed"){return fail(400,"Modo inválido.");}
    let n=if mode=="auto"{None}else{let Some(n)=int(&body["overrideMinutes"]).filter(|n|(5..=1440).contains(n)) else{return fail(400,"Exceção de 5 minutos a 24 horas.");};Some(n)};
    let Some(rev)=int(&body["revision"]).filter(|n|*n>=0) else{return fail(400,"Revisão inválida.");};
    let special=if let Some(v)=body.get("holidayExceptions"){let Some(v)=exceptions(v) else{return fail(400,"Confira as datas especiais.");};Some(v)}else{None};
    let Ok(db)=postgres::connect(env,"XTL_PANEL_STORE_WRITE_DATABASE_URL").await else{return fail(503,"Horários indisponíveis.");};
    let Ok(row)=db.query_one("SELECT xtl_panel_store.save($1,$2,$3,$4,$5,$6,$7,$8)",&[&id,&owner,&rev,&week,&accepting,&mode,&n,&special]).await else{return fail(503,"Horários indisponíveis.");};
    let Ok(v)=row.try_get::<_,Value>(0) else{return fail(503,"Horários indisponíveis.");};
    match v["status"].as_u64(){Some(200) if v["revision"].is_i64()=>reads::reply(200,json!({"ok":true,"revision":v["revision"]})),
      Some(403)=>fail(403,"Horários restritos à administração."),Some(400)=>fail(400,"Agenda inválida."),Some(409)=>fail(409,"Horários alterados por outro operador. Recarregue."),_=>fail(503,"Horários indisponíveis.")}
}
#[cfg(test)]
mod tests {
    use super::*;
    #[test]fn calendar_and_windows(){
        assert_eq!(easter(2027),(3,28));
        assert!(calendar(2027).iter().any(|v|v["date"]=="2027-03-28"&&v["name"]=="Páscoa"));
        assert!(date_valid("2028-02-29"));assert!(!date_valid("2027-02-29"));
        assert!(windows(&json!([{"start":"09:00","end":"11:00"},{"start":"10:00","end":"12:00"}])).is_none());
        assert_eq!(windows(&json!([{"start":"14:00","end":"16:00"},{"start":"09:00","end":"11:00"}])).unwrap()[0]["start"],"09:00");
    }
}
