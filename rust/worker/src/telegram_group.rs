use serde_json::{json,Value};
use chrono::NaiveDate;
use worker::{Env,Headers,Method};
const SAFE:i64=9_007_199_254_740_991;
struct Command {
    message:i64,sender:i64,action:&'static str,argument:String,cents:Option<i32>
}
fn parse(data:&Value,chat:i64,username:Option<&str>)->Option<Command>{
    if !(-SAFE..=-1).contains(&chat)||data.get("callback_query").is_some(){return None;}
    let m=data.get("message")?;
    if !m["sender_chat"].is_null()||m["from"]["is_bot"]!=false||
       !matches!(m["chat"]["type"].as_str(),Some("group"|"supergroup"))||m["chat"]["id"].as_i64()!=Some(chat){return None;}
    let message=m["message_id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
    let sender=m["from"]["id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
    let text=m["text"].as_str().filter(|s|s.len()<=256)?;
    let mut words=text.split_whitespace();
    let cmd=words.next()?;
    let cmd=if let Some((base,suffix))=cmd.split_once('@'){
        if !username.is_some_and(|x|x.eq_ignore_ascii_case(suffix))||suffix.is_empty()||
            !suffix.bytes().all(|b|b.is_ascii_alphanumeric()||b==b'_'){return None;}
        base
    }else{cmd};
    let help=||Command{message,sender,action:"help",argument:String::new(),cents:None};
    match cmd.to_ascii_lowercase().as_str(){
        "/caixa"=>{
            let day=words.next().unwrap_or("hoje").to_ascii_lowercase();
            if words.next().is_some(){return Some(help());}
            if !matches!(day.as_str(),"hoje"|"ontem") &&
               !(day.len()==10&&NaiveDate::parse_from_str(&day,"%Y-%m-%d").is_ok_and(|d|d.format("%Y-%m-%d").to_string()==day)){return Some(help());}
            Some(Command{message,sender,action:"cash",argument:day,cents:None})
        },
        "/frete"=>{
            let(Some(reference),Some(raw))=(words.next(),words.next())else{return Some(help());};
            if words.next().is_some()||reference.len()!=8||!reference.bytes().all(|b|b.is_ascii_hexdigit()){return Some(help());}
            let amount=raw.replace(',',".");
            let (whole,fraction)=amount.split_once('.').map_or((amount.as_str(),None),|(a,b)|(a,Some(b)));
            if !(1..=3).contains(&whole.len())||!whole.bytes().all(|b|b.is_ascii_digit()) {return Some(help());}
            let whole=whole.parse::<i32>().ok()?;
            let frac=match fraction{
                None=>0,Some(s) if (1..=2).contains(&s.len())&&s.bytes().all(|b|b.is_ascii_digit())=>{
                    s.parse::<i32>().ok()?*if s.len()==1{10}else{1}
                },_=>return Some(help())
            };
            let cents=whole*100+frac;
            if cents>10000{return Some(help());}
            Some(Command{message,sender,action:"fee",argument:reference.to_ascii_uppercase(),cents:Some(cents)})
        },
        _=>None
    }
}
pub(super) async fn process(env:&Env,data:&Value,chat:i64,token:&str)->std::result::Result<(),u16>{
    if !env.var("XTL_TELEGRAM_GROUP_SANDBOX").is_ok_and(|v|v.to_string()=="true"){return Ok(());}
    let username=env.var("XTL_TELEGRAM_BOT_USERNAME").ok().map(|v|v.to_string());
    let Some(command)=parse(data,chat,username.as_deref()) else{return Ok(());};
    let db=super::postgres::connect(env,"XTL_TELEGRAM_GROUP_DATABASE_URL").await.map_err(|_|503u16)?;
    let result:Value=db.query_one("SELECT xtl_telegram.group_command($1,$2,$3,$4,$5,$6)",
        &[&chat,&command.message,&command.sender,&command.action,&command.argument,&command.cents])
        .await.map_err(|_|503u16)?.try_get(0).map_err(|_|503u16)?;
    if result["duplicate"]==true{return Ok(());}
    let text=match (result["status"].as_u64(),command.action){
        (Some(200),"cash")=>super::nightly::render(&result["snapshot"])
            .unwrap_or_else(||"⚠️ Resumo de caixa indisponível. Consulte novamente; nenhum valor foi confirmado.".into()),
        (Some(200),"fee")=>{
            let reference=result["ref"].as_str().filter(|x|*x==command.argument).ok_or(503u16)?;
            let fee=result["fee"].as_u64().filter(|n|*n<=10000).ok_or(503u16)?;
            let total=result["total"].as_u64().filter(|n|*n<=1_010_000&&*n>=fee).ok_or(503u16)?;
            format!("✅ Frete registrado no pedido #{reference}: {}\nTotal atualizado: {}\nVolte à mensagem original, toque em Aceitar ou Atualizar status.",super::nightly::money(fee),super::nightly::money(total))
        },
        (Some(400),"cash")=>"Data inválida. Use /caixa hoje ou /caixa ontem.".into(),
        (Some(400),_)=>"Comandos: /caixa hoje · /caixa ontem · /frete CÓDIGO 10,00. Frete máximo R$ 100,00.".into(),
        (Some(404),"fee")=>"Pedido não localizado ou frete não editável nessa etapa.".into(),
        (Some(403),_)=>return Ok(()),
        _=>return Err(503)
    };
    // The command is durably claimed; never resend automatically if Telegram
    // may have received an ambiguous reply. A fresh command can be requested.
    let headers=Headers::new();headers.set("content-type","application/json").map_err(|_|503u16)?;
    let sent=super::checkout_identity::exchange(&format!("https://api.telegram.org/bot{token}/sendMessage"),Method::Post,headers,
        Some(json!({"chat_id":chat,"text":format!("🧪 TESTE\n{text}")}))).await.is_ok_and(|(v,_)|
            v["ok"]==true&&v["result"]["chat"]["id"].as_i64()==Some(chat)&&v["result"]["message_id"].as_i64().is_some_and(|n|n>0));
    if !sent{worker::console_warn!("telegram_group_reply_unconfirmed");}
    Ok(())
}


#[cfg(test)]
mod tests {
    use super::*;
    use serde_json::json;
    fn message(text:&str)->Value{
        json!({"message":{"message_id":55,"chat":{"id":-1001234567890i64,"type":"supergroup"},"from":{"id":1234,"is_bot":false},"text":text}})
    }
    #[test]
    fn recognizes_cash_and_fee_without_floats_or_cross_group_commands(){
        let q=message("/caixa ontem");
        let x=parse(&q,-1001234567890,None).unwrap();
        assert_eq!(x.action,"cash");assert_eq!(x.argument,"ontem");assert_eq!(x.cents,None);
        assert!(parse(&q,-1001234567891,None).is_none());
        let q=message("/frete ab123456 10,5");let x=parse(&q,-1001234567890,None).unwrap();
        assert_eq!(x.action,"fee");assert_eq!(x.argument,"AB123456");assert_eq!(x.cents,Some(1050));
        let q=message("/frete AB123456 100,01");assert_eq!(parse(&q,-1001234567890,None).unwrap().action,"help");
        let q=message("/caixa 2027-02-29");assert_eq!(parse(&q,-1001234567890,None).unwrap().action,"help");
    }
    #[test]
    fn bot_suffix_and_sender_are_checked(){
        let q=message("/caixa@panquecao_bot hoje");assert!(parse(&q,-1001234567890,None).is_none());
        assert!(parse(&q,-1001234567890,Some("Panquecao_Bot")).is_some());
        let mut q=message("/caixa");q["message"]["from"]["is_bot"]=json!(true);assert!(parse(&q,-1001234567890,None).is_none());
        let mut q=message("/frete AB123456 10");q["message"]["sender_chat"]=json!({"id":-1});assert!(parse(&q,-1001234567890,None).is_none());
        let q=message("/teste 10");assert!(parse(&q,-1001234567890,None).is_none());
    }
}
