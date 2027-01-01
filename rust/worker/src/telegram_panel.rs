use serde_json::{json,Value};
use worker::{Env,Headers,Method};
const SAFE:i64=9_007_199_254_740_991;
struct PanelRequest<'a>{update:i64,sender:i64,view:&'static str,edit:Option<i64>,callback:Option<&'a str>}
fn view(key:&str)->Option<&'static str>{Some(match key{
    "home"=>"home","d:fila"=>"fila","d:cozinha"=>"cozinha","d:entrega"=>"entrega","d:receber"=>"receber",
    "d:caixa"=>"caixa","d:dia"=>"dia","d:loja"=>"loja","d:ajuda"=>"ajuda",_=>return None
})}
fn parse<'a>(data:&'a Value,chat:i64,bot:i64,username:Option<&str>)->Option<PanelRequest<'a>>{
    if !(-SAFE..=-1).contains(&chat)||!(1..=SAFE).contains(&bot){return None;}
    let update=data["update_id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
    let (message,from,key,edit,callback)=if let Some(q)=data.get("callback_query"){
        if data.get("message").is_some(){return None;}
        let m=q.get("message")?;
        if m["from"]["id"].as_i64()!=Some(bot)||m["from"]["is_bot"]!=true{return None;}
        let mid=m["message_id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
        let id=q["id"].as_str().filter(|x|(1..=128).contains(&x.len()))?;
        let key=q["data"].as_str()?.strip_prefix("bo:")?;
        (m,&q["from"],view(key)?,Some(mid),Some(id))
    }else{
        let m=data.get("message")?;
        let mut words=m["text"].as_str()?.split_whitespace();
        let raw=words.next()?;
        if words.next().is_some(){return None;}
        let command=if let Some((base,suffix))=raw.split_once('@'){
            if !username.is_some_and(|u|u.eq_ignore_ascii_case(suffix)){return None;}base
        }else{raw};
        if !matches!(command,"/painel"|"/menu"){return None;}
        (m,&m["from"],"home",None,None)
    };
    if from["is_bot"]!=false||!message["sender_chat"].is_null()||
        message["chat"]["id"].as_i64()!=Some(chat)||!matches!(message["chat"]["type"].as_str(),Some("group"|"supergroup")) {return None;}
    let sender=from["id"].as_i64().filter(|n|(1..=SAFE).contains(n))?;
    Some(PanelRequest{update,sender,view:key,edit,callback})
}
fn button(text:&str,key:&str)->Value{json!({"text":text,"callback_data":format!("bo:{key}")})}
fn render_expenses(data:&Value)->Option<String>{
    let n=|k:&str|super::nightly::integer(data.get(k)?).map(super::nightly::money);
    Some(format!("Despesas pagas: {}\nDespesas vencidas ou para hoje: {}\nCompras lançadas: {}\nPerdas: {}\nCompras e despesas podem se sobrepor. Este resumo não calcula lucro.",n("spent")?,n("due")?,n("purchases")?,n("losses")?))
}
fn render(view:&str,data:&Value)->Option<Value>{
    let mut rows=vec![];
    let text=match view{
        "home"=>{
            rows.push(json!([button("📋 Pedidos","d:fila"),button("🍳 Cozinha","d:cozinha")]));
            rows.push(json!([button("🛵 Entregas","d:entrega"),button("💵 Receber","d:receber")]));
            rows.push(json!([button("💰 Caixa","d:caixa"),button("📊 Resumo de hoje","d:dia")]));
            rows.push(json!([button("🏪 Loja","d:loja"),button("Como usar","d:ajuda")]));
            "🍽️ O PANQUECÃO · INÍCIO\nEscolha uma consulta.".into()
        },
        "ajuda"=>"Pedidos, cozinha, entregas, recebimento e situação da loja. Consulte o painel autenticado para ações administrativas.".into(),
        "caixa"=>super::nightly::render(&data["snapshot"]).unwrap_or_else(||"⚠️ Resumo indisponível. Nenhum valor foi confirmado.".into()),
        "dia"=>match (super::nightly::render(&data["snapshot"]),render_expenses(&data["expenses"])){
            (Some(cash),Some(costs))=>{
                let s=&data["snapshot"];
                let n=|key|super::nightly::integer(&s[key]);
                format!("{}\n\n📊 Operação de hoje\n{} pedidos · {} concluídos · {} cancelados\n{}",cash,n("received_orders")?,n("delivered")?,n("cancelled")?,costs)
            },
            _=>"⚠️ Resumo diário incompleto. Nenhum total foi confirmado.".into()
        },
        "loja"=>match super::store_notice::current_open(&data["store"]){
            Some(true)=>"🟢 Loja aberta".into(),Some(false)=>"🔴 Loja fechada".into(),None=>"⚠️ Situação da loja indisponível.".into()
        },
        "fila"|"cozinha"|"entrega"|"receber"=>{
            let orders=data["orders"].as_array()?;
            if orders.len()>9{return None;}
            let mut text=match view{"fila"=>"📋 Pedidos em aberto","cozinha"=>"🍳 Cozinha","entrega"=>"🛵 Entregas",_=>"💵 Falta receber"}.to_owned();
            if orders.is_empty(){text.push_str("\nNenhum pedido nesta consulta.");}
            for o in orders.iter().take(8){
                let reference=o["ref"].as_str().filter(|r|r.len()==8&&r.bytes().all(|b|b.is_ascii_hexdigit()))?;
                let stage=match o["status"].as_str()?{
                    "pending_customer"=>"A confirmar","awaiting_acceptance"=>"Aguardando aceite","accepted"=>"Aceito",
                    "preparing"=>"Em preparo","completed"=>"Pronto","out_for_delivery"=>"Em entrega","delivered"=>"Concluído",
                    "returned_to_attendant"=>"Devolvido",_=>return None};
                let modality=match o["type"].as_str()?{"delivery"=>"Entrega","pickup"=>"Retirada","table"|"local"=>"Salão",_=>return None};
                let amount=if o["total"].is_null(){"Frete a definir".into()}else{super::nightly::money(o["total"].as_u64()?)};
                text.push_str(&format!("\n#{reference} · {stage} · {modality} · {amount}"));
            }
            if orders.len()==9{text.push_str("\nMais pedidos no painel autenticado.");}
            text
        },_=>return None
    };
    if view!="home"{
        if view!="ajuda"{rows.push(json!([button("Atualizar",&format!("d:{view}"))]));}
        rows.push(json!([button("↩ Início","home")]));
    }
    Some(json!({"text":text,"reply_markup":{"inline_keyboard":rows},"link_preview_options":{"is_disabled":true}}))
}
pub(super) async fn process(env:&Env,data:&Value,chat:i64,token:&str)->std::result::Result<bool,u16>{
    if !env.var("XTL_TELEGRAM_PANEL_READ_SANDBOX").is_ok_and(|v|v.to_string()=="true"){return Ok(false);}
    let bot=token.split_once(':').and_then(|(n,_)|n.parse::<i64>().ok()).ok_or(503u16)?;
    let user=env.var("XTL_TELEGRAM_BOT_USERNAME").ok().map(|v|v.to_string());
    let Some(req)=parse(data,chat,bot,user.as_deref())else{return Ok(false);};
    let db=super::postgres::connect(env,"XTL_TELEGRAM_PANEL_READ_DATABASE_URL").await.map_err(|_|503u16)?;
    let row=if req.view=="dia"{
        db.query_one("SELECT xtl_tg_panel.daily($1,$2,$3,$4)",&[&chat,&req.update,&req.sender,&req.edit]).await
    }else{
        db.query_one("SELECT xtl_tg_panel.view($1,$2,$3,$4,$5)",&[&chat,&req.update,&req.sender,&req.edit,&req.view]).await
    }.map_err(|_|503u16)?;
    let result:Value=row.try_get(0).map_err(|_|503u16)?;
    if result["status"]!=200||result["duplicate"]==true{return Ok(true);}
    let mut payload=render(req.view,&result).ok_or(503u16)?;
    payload["chat_id"]=json!(chat);
    let method=if let Some(mid)=req.edit{payload["message_id"]=json!(mid);"editMessageText"}else{payload["protect_content"]=json!(true);"sendMessage"};
    let headers=Headers::new();headers.set("content-type","application/json").map_err(|_|503u16)?;
    if let Some(id)=req.callback{
      let _=super::checkout_identity::exchange(&format!("https://api.telegram.org/bot{token}/answerCallbackQuery"),Method::Post,headers.clone(),Some(json!({"callback_query_id":id,"text":"Consulta"}))).await;
    }
    let sent=super::checkout_identity::exchange(&format!("https://api.telegram.org/bot{token}/{method}"),Method::Post,headers,Some(payload)).await.ok();
    if let Some((v,_))=sent{
        if v["ok"]==true&&v["result"]["chat"]["id"].as_i64()==Some(chat){
            if let Some(mid)=v["result"]["message_id"].as_i64().filter(|n|(1..=SAFE).contains(n)){
                if req.edit.is_none(){
                    if !db.query_one("SELECT xtl_tg_panel.receipt($1,$2)",&[&chat,&mid]).await
                       .is_ok_and(|r|r.try_get::<_,bool>(0).unwrap_or(false)){
                        worker::console_warn!("telegram_panel_receipt_unconfirmed");
                    }
                }
                return Ok(true);
            }
        }
    }
    worker::console_warn!("telegram_panel_read_unconfirmed");
    Ok(true)
}

#[cfg(test)]
mod tests{
    use super::*;
    fn message(raw:&str)->Value{json!({"update_id":17,"message":{"message_id":3,"chat":{"id":-1001234567890i64,"type":"supergroup"},"from":{"id":4321,"is_bot":false},"text":raw}})}
    #[test]
    fn group_menu_requires_correct_chat_and_human_sender(){
        let m=message("/painel");let req=parse(&m,-1001234567890,1,Some("Panquecao_Bot")).unwrap();
        assert_eq!(req.view,"home");assert_eq!(req.update,17);assert_eq!(req.sender,4321);assert_eq!(req.edit,None);
        assert!(parse(&m,-99,1,None).is_none());
        assert!(parse(&message("/menu@OtherBot"),-1001234567890,1,Some("Panquecao_Bot")).is_none());
        let mut bad=m.clone();bad["message"]["sender_chat"]=json!({"id":-1001234567890i64});assert!(parse(&bad,-1001234567890,1,None).is_none());
        assert!(parse(&message("/painel customer_save"),-1001234567890,1,None).is_none());
    }
    #[test]
    fn callback_requires_original_bot_and_allowlisted_read_view(){
        let mut q=json!({"update_id":22,"callback_query":{"id":"fixture-panel","from":{"id":4321,"is_bot":false},"message":{"message_id":44,"chat":{"id":-1001234567890i64,"type":"supergroup"},"from":{"id":1,"is_bot":true}},"data":"bo:d:cozinha"}});
        let req=parse(&q,-1001234567890,1,None).unwrap();assert_eq!(req.edit,Some(44));assert_eq!(req.view,"cozinha");
        assert!(parse(&q,-1001234567890,9,None).is_none());
        q["callback_query"]["data"]=json!("bo:op:customer_save");assert!(parse(&q,-1001234567890,1,None).is_none());
    }
    #[test]
    fn response_has_no_sensitive_fields_or_mutating_buttons(){
        let payload=render("fila",&json!({"orders":[{"ref":"AB12CD34","status":"accepted","total":1234,"type":"delivery","cpf":"111","name":"private"}]})).unwrap();
        let result=payload.to_string();assert!(result.contains("AB12CD34"));assert!(!result.contains("private"));assert!(!result.contains("cpf"));assert!(!result.contains("customer_save"));
    }
}

#[cfg(test)]
mod daily_tests{
    use super::*;
    #[test]
    fn daily_costs_require_exact_complete_nonnegative_amounts(){
        let d=json!({"spent":"5000","due":2000,"purchases":3000,"losses":100});
        let text=render_expenses(&d).unwrap();
        assert!(text.contains("Despesas pagas: R$\u{a0}50,00"));
        assert!(text.contains("não calcula lucro"));
        let mut bad=d.clone();bad["spent"]=json!(null);assert!(render_expenses(&bad).is_none());
        bad=d.clone();bad["losses"]=json!(-1);assert!(render_expenses(&bad).is_none());
        bad=d;bad["due"]=json!(9007199254740992u64);assert!(render_expenses(&bad).is_none());
    }
}
