use serde_json::{json,Value};
use worker::Url;
const LIMIT:usize=3900;
const SAFE:i64=9_007_199_254_740_991;
fn clean(v:&Value,max:usize)->Option<String>{
    if v.is_null(){return Some(String::new());}
    let s=v.as_str()?;
    let out:String=s.chars().map(|c|if c.is_control(){' '}else{c}).collect();
    if out.encode_utf16().count()>max{return None;}
    Some(out.trim().to_string())
}
fn money(n:u64)->String{
    let whole=(n/100).to_string();
    let mut out=String::new();
    for (i,c) in whole.chars().enumerate(){
        if i>0 && (whole.len()-i)%3==0{out.push('.');}out.push(c);
    }
    format!("R$\u{a0}{out},{:02}",n%100)
}
fn extra(item:&Value,key:&str,max:usize)->Option<String>{
    if item[key].is_null(){return Some(String::new());}
    let arr=item[key].as_array()?;
    if arr.len()>32{return None;}
    let values=arr.iter().map(|v|clean(v,max)).collect::<Option<Vec<_>>>()?;
    Some(values.join(", "))
}
fn button(label:&str,action:&str,id:&str)->Value{json!({"text":label,"callback_data":format!("{action}:{id}")})}
fn links(o:&Value,mode:&str,status:&str,id:&str)->Option<Vec<Vec<Value>>>{
    let phone=clean(&o["contact_phone"],20)?;
    let mut rows=Vec::new();
    if !phone.is_empty(){
        if !(10..=11).contains(&phone.len())||phone.starts_with('0')||!phone.bytes().all(|b|b.is_ascii_digit()){return None;}
        let prefix=format!("Olá! Aqui é O Panquecão. Pedido #{}: ",&id[..8].to_ascii_uppercase());
        let prepaid=mode=="delivery"&&matches!(o["fulfillment"]["city"].as_str(),Some("Sapiranga"|"Parobé"));
        let message=match status{
            "pending_customer"=>"vimos seu pré-pedido. Você chegou a enviar a mensagem com o pedido no WhatsApp?",
            "accepted" if prepaid && (o["payment_status"]!="paid"||o["payment_method"]!="pix")=>"pedido aceito. Aguardamos a confirmação do Pix antes de preparar.",
            "accepted"=>"pedido aceito! Vamos preparar seus itens.",
            "preparing"=>"estamos preparando seu pedido.",
            "completed" if mode=="delivery"=>"seu pedido está pronto e aguarda a saída para entrega.",
            "completed" if mode=="table"=>"seu pedido está pronto para ser servido.",
            "completed"=>"seu pedido está pronto para retirada.",
            "out_for_delivery"=>"seu pedido saiu para entrega!",
            "delivered" if mode=="delivery"=>"pedido entregue. Obrigado pela preferência!",
            "delivered" if mode=="table"=>"pedido servido. Obrigado pela preferência!",
            "delivered"=>"pedido retirado. Obrigado pela preferência!",
            "cancelled"=>"pedido cancelado ou não aceito. Fale conosco se precisar.",
            _=>"confira os detalhes do seu pedido com a loja."
        };
        let mut url=Url::parse(&format!("https://wa.me/55{phone}")).ok()?;
        url.query_pairs_mut().append_pair("text",&format!("{prefix}{message}"));
        rows.push(vec![json!({"text":if status=="pending_customer"{"💬 Confirmar pedido com cliente"}else{"💬 Avisar cliente no WhatsApp"},"url":url.as_str()})]);
    }
    let loc=&o["fulfillment"]["location"];
    if !loc.is_null(){
        if mode!="delivery"{return None;}
        let lat=loc["latitude"].as_f64().filter(|n|n.is_finite()&&n.abs()<=90.)?;
        let lng=loc["longitude"].as_f64().filter(|n|n.is_finite()&&n.abs()<=180.)?;
        let mut url=Url::parse("https://www.google.com/maps").ok()?;
        url.query_pairs_mut().append_pair("q",&format!("{lat},{lng}"));
        rows.push(vec![json!({"text":"📍 Ver rota de entrega","url":url.as_str()})]);
    }
    Some(rows)
}
pub(super) fn render(chat:i64,o:&Value)->Option<Value>{
    if !(-SAFE..=-1).contains(&chat){return None;}
    let id=o["request_id"].as_str()?;
    if !opanquecao_core::commerce::request_id(id)||o["ref_code"].as_str()?!=id[..8].to_ascii_uppercase(){return None;}
    let status=o["status"].as_str()?;
    let label=match status{
        "pending_customer"|"awaiting_acceptance"=>"⏳ AGUARDANDO DECISÃO",
        "accepted"=>"✅ PEDIDO ACEITO","preparing"=>"👨‍🍳 EM PREPARO","completed"=>"🍽️ PEDIDO PRONTO",
        "out_for_delivery"=>"🛵 SAIU PARA ENTREGA","delivered"=>"🏁 PEDIDO CONCLUÍDO",
        "cancelled"=>"❌ PEDIDO NEGADO","returned_to_attendant"=>"⏳ RETORNOU AO ATENDIMENTO",_=>return None
    };
    let payment=o["payment_status"].as_str()?;
    if !matches!(payment,"pending"|"paid"){return None;}
    let method=o["payment_method"].as_str();
    let payment_label=if payment=="paid"{match method{
        Some("cash")=>"Dinheiro",Some("pix")=>"Pix",Some("credit")=>"Crédito",Some("debit")=>"Débito",Some("other")=>"Outro",_=>return None
    }}else{"a confirmar"};
    let f=&o["fulfillment"];
    let mode=f["type"].as_str()?;
    let channel=match mode{
        "pickup"=>"🛍️ RETIRADA".into(),"table"=>{
            let table=clean(&f["table"],12)?;
            if table.is_empty(){"🍽️ COMER NO LOCAL · Comanda vinculada ao cadastro".into()}else{format!("🍽️ PRESENCIAL · Mesa {table}")}
        },"delivery"=>"🛵 ENTREGA".into(),_=>return None
    };
    let prepaid=mode=="delivery"&&matches!(f["city"].as_str(),Some("Parobé"|"Sapiranga"));
    let name=clean(&o["contact_name"],80)?;
    if name.is_empty(){return None;}
    let phone=clean(&o["contact_phone"],20)?;
    let address=if mode=="delivery"{
        ["street","number","neighborhood","city","complement","reference","postalCode"].into_iter()
        .map(|k|clean(&f[k],140)).collect::<Option<Vec<_>>>()?.into_iter().filter(|s|!s.is_empty()).collect::<Vec<_>>().join(", ")
    }else{String::new()};
    let subtotal=o["subtotal_cents"].as_u64().filter(|n|*n<=1_000_000)?;
    let fee=if o["delivery_fee_cents"].is_null(){None}else{Some(o["delivery_fee_cents"].as_u64().filter(|v|*v<=10000)?)};
    if mode!="delivery"&&fee.is_some_and(|x|x!=0){return None;}
    let items=o["items"].as_array()?;
    if items.is_empty()||items.len()>100{return None;}
    let(mut sum,mut details)=(0u64,Vec::new());
    for i in items{
        let quantity=i["quantity"].as_u64().filter(|n|(1..=100).contains(n))?;
        let cents=i["cents"].as_u64().filter(|n|*n<=1_000_000)?;
        let total=cents.checked_mul(quantity)?;sum=sum.checked_add(total)?;
        let product=clean(&i["product"],120)?;
        if product.is_empty(){return None;}
        let option=clean(&i["option"],80)?;
        let option=if option.is_empty()||option=="Único"{String::new()}else{format!(" · {option}")};
        let mut line=format!("• {quantity}x {product}{option} — {}",money(total));
        for (key,label) in [("flavors","Sabores"),("freeExtras","Complementos"),("paidExtras","Adicionais pagos")]{
            let values=extra(i,key,150)?;
            if !values.is_empty(){line.push_str(&format!("\n   {label}: {values}"));}
        }
        let note=clean(&i["note"],400)?;
        if !note.is_empty(){line.push_str(&format!("\n   Obs.: {note}"));}
        details.push(line);
    }
    if sum!=subtotal{return None;}
    let mut header=vec!["🧪 TESTE — NÃO PREPARAR!".to_string(),label.into(),format!("🔔 PEDIDO #{}",o["ref_code"].as_str()?),channel,format!("👤 {name}")];
    if !phone.is_empty(){header.push(format!("📱 Contato: {phone}"));}
    if !address.is_empty(){header.push(format!("📍 {address}"));}
    let note=clean(&o["note"],400)?;
    let fee_line=if mode=="delivery"{format!("🛵 Tele-entrega: {}",fee.map(money).unwrap_or_else(||"A confirmar".into()))}else{"Sem frete".into()};
    let total=if mode=="delivery"&&fee.is_none(){"Frete a confirmar".into()}else{money(subtotal.checked_add(fee.unwrap_or(0))?)};
    let mut summary=vec![format!("💰 Subtotal: {}",money(subtotal)),fee_line,format!("💵 Total: {total}"),
        format!("💳 Pagamento: {payment_label}")];
    if prepaid&&!(payment=="paid"&&method==Some("pix")){summary.push("⚠️ Pix obrigatório antes do preparo; confirme cobertura e pagamento.".into());}
    if status=="pending_customer"{summary.push("⚠️ Aguardando confirmação pelo WhatsApp.".into());}
    let mut text=format!("{}\n\n🧾 ITENS DO PEDIDO\n{}",header.join("\n"),details.join("\n\n"));
    if !note.is_empty(){text.push_str(&format!("\n\n📝 Observação geral: {note}"));}
    text.push_str(&format!("\n\n{}",summary.join("\n")));
    let complete=text.encode_utf16().count()<=LIMIT;
    if !complete{text=format!("{}\n\n⚠️ Pedido extenso. Consulte todos os itens e observações no painel antes de decidir.\n\n{}",header.join("\n"),summary.join("\n"));}
    if text.encode_utf16().count()>LIMIT{return None;}
    let mut rows=Vec::new();
    if complete{
        if matches!(status,"pending_customer"|"awaiting_acceptance"){
            let mut row=Vec::new();
            if mode!="delivery"||fee.is_some(){row.push(button("✅ Aceitar pedido","accept",id));}
            if payment=="pending"{row.push(button("❌ Negar pedido","reject",id));}
            if !row.is_empty(){rows.push(row);}
        }
        if status=="accepted"&&prepaid&&!(payment=="paid"&&method==Some("pix")){
            if fee.is_some()&&payment=="pending"{rows.push(vec![button("💳 Confirmar Pix recebido","pix_confirm",id)]);}
        }else if matches!(status,"accepted"|"preparing")&&(!prepaid||(payment=="paid"&&method==Some("pix")))&&(mode!="delivery"||fee.is_some()){
            rows.push(vec![button("🍽️ Pedido pronto","ready",id)]);
        }
        if status=="completed"&&(!prepaid||(payment=="paid"&&method==Some("pix")))&&(mode!="delivery"||fee.is_some()){
            rows.push(vec![if mode=="delivery"{button("🛵 Saiu para entrega","dispatch",id)}else{button(if mode=="table"{"✅ Servido / concluir"}else{"✅ Retirado / concluir"},"finish",id)}]);
        }
        if status=="out_for_delivery"&&mode=="delivery"&&fee.is_some()&&(!prepaid||(payment=="paid"&&method==Some("pix"))){rows.push(vec![button("✅ Entregue","deliver",id)]);}
        if !prepaid&&payment=="pending"&&(mode!="delivery"||fee.is_some())&&matches!(status,"accepted"|"preparing"|"completed"|"out_for_delivery"|"delivered"){
            rows.extend([
                vec![button("💵 Recebi dinheiro","pay_cash",id),button("📱 Recebi Pix","pay_pix",id)],
                vec![button("💳 Recebi crédito","pay_credit",id),button("💳 Recebi débito","pay_debit",id)],
                vec![button("Recebi outro","pay_other",id)]
            ]);
        }
    }
    if !matches!(status,"delivered"|"cancelled")||(status=="delivered"&&payment=="pending"){rows.push(vec![button("🔄 Atualizar status","refresh",id)]);}
    rows.extend(links(o,mode,status,id)?);
    Some(json!({"chat_id":chat,"text":text,"reply_markup":{"inline_keyboard":rows},"link_preview_options":{"is_disabled":true}}))
}


#[cfg(test)]
mod tests {
    use super::*;
    fn order()->Value {
        json!({"request_id":"aaaaaaaa-1111-4111-8111-111111111111","ref_code":"AAAAAAAA",
            "status":"pending_customer","payment_status":"pending","payment_method":null,
            "contact_name":"Cliente QA","contact_phone":"51999999999","note":"Sem talher",
            "items":[{"product":"Suco","option":"Único","quantity":2,"cents":1050,"flavors":["Morango"],"freeExtras":["Gelo"],"paidExtras":["Extra"],"note":"Nota QA","cpf":"NAO MOSTRAR"}],
            "fulfillment":{"type":"delivery","city":"Sapiranga","street":"Rua QA","number":"10","neighborhood":"Centro","location":{"latitude":-29.6,"longitude":-50.9},"cpf_hash":"NAO MOSTRAR"},
            "subtotal_cents":2100,"delivery_fee_cents":3500})
    }
    #[test]
    fn authorized_message_contains_order_details_and_only_safe_urls() {
        let body=render(-1001234567890,&order()).unwrap();
        let text=body["text"].as_str().unwrap();
        for part in ["Cliente QA","Rua QA","2x Suco","Sabores: Morango","Complementos: Gelo","Adicionais pagos: Extra","Sem talher","Total: R$\u{a0}56,00","Pix obrigatório","Aguardando confirmação pelo WhatsApp"] {
            assert!(text.contains(part),"{part}");
        }
        assert!(!text.contains("NAO MOSTRAR"));
        assert!(body.get("parse_mode").is_none());
        let buttons=body["reply_markup"]["inline_keyboard"].to_string();
        assert!(buttons.contains("accept:aaaaaaaa-1111-4111-8111-111111111111"));
        assert!(buttons.contains("https://wa.me/5551999999999"));
        assert!(buttons.contains("https://www.google.com/maps?q="));
    }
    #[test]
    fn buttons_follow_state_and_prepaid_guards() {
        let mut o=order();o["status"]=json!("accepted");
        let b=render(-1001234567890,&o).unwrap()["reply_markup"].to_string();
        assert!(b.contains("pix_confirm:"));assert!(!b.contains("ready:"));assert!(!b.contains("pay_cash:"));
        o["payment_status"]=json!("paid");o["payment_method"]=json!("pix");
        let b=render(-1001234567890,&o).unwrap()["reply_markup"].to_string();
        assert!(b.contains("ready:"));assert!(!b.contains("pix_confirm:"));
        o["status"]=json!("completed");let b=render(-1001234567890,&o).unwrap()["reply_markup"].to_string();
        assert!(b.contains("dispatch:"));assert!(!b.contains("finish:"));
        o["status"]=json!("delivered");assert!(!render(-1001234567890,&o).unwrap()["reply_markup"].to_string().contains("refresh:"));
    }
    #[test]
    fn incomplete_oversized_or_corrupt_order_never_exposes_decision_buttons() {
        let mut o=order();o["subtotal_cents"]=json!(0);assert!(render(-1001234567890,&o).is_none());
        o=order();o["contact_phone"]=json!("https://evil.invalid");assert!(render(-1001234567890,&o).is_none());
        o=order();o["fulfillment"]["location"]["latitude"]=json!(200);assert!(render(-1001234567890,&o).is_none());
        o=order();o["items"]=json!((0..70).map(|_| json!({"product":"x".repeat(118),"option":"Único","quantity":1,"cents":10,"note":"x".repeat(200)})).collect::<Vec<_>>());
        o["subtotal_cents"]=json!(700);
        let body=render(-1001234567890,&o).unwrap();
        assert!(body["text"].as_str().unwrap().contains("Pedido extenso"));
        let buttons=body["reply_markup"].to_string();assert!(!buttons.contains("accept:"));assert!(!buttons.contains("reject:"));
    }
}
