//! Public checkout configuration; no credentials, database writes or simulation.
use opanquecao_core::runtime_policy::RuntimePolicy;
use serde_json::{json,Value};
use vercel_runtime::{Error,Request,Response,ResponseBody,run,service_fn};

fn estimate(value:Option<String>)->Option<u16>{
    let raw=value?;
    let raw=raw.trim();
    if raw.is_empty()||!raw.bytes().all(|b|b.is_ascii_digit()){return None;}
    raw.parse::<u16>().ok().filter(|v|(5..=240).contains(v))
}

fn configuration(get:impl Fn(&str)->Option<String>)->Option<Value>{
    let stage=get("XTL_STAGE");
    let backend=get("XTL_BACKEND");
    let platform=get("VERCEL_ENV");
    if stage.as_deref()!=Some("production")||backend.as_deref()!=Some("real"){return None;}
    RuntimePolicy::from_config(stage.as_deref(),backend.as_deref(),platform.as_deref()).ok()?;
    // Never advertise a legacy or simulated fallback when checkout is disabled.
    for key in ["DIGITAL_ORDERS_ENABLED","XTL_CHECKOUT_ENABLED","XTL_NOTIFICATION_WORKER_READY","XTL_NOTIFICATION_ENABLED","CUSTOMER_ACCOUNTS_ENABLED"]{
        if get(key).as_deref()!=Some("true"){return None;}
    }
    for key in ["XTL_ORDER_DATABASE_URL","XTL_NOTIFICATION_DATABASE_URL","XTL_NOTIFICATION_SECRET","TELEGRAM_BOT_TOKEN","TELEGRAM_CHAT_ID","TURNSTILE_SECRET_KEY","CUSTOMER_ACCOUNT_ORIGIN","CUSTOMER_AUTH_BASE_URL","NEON_AUTH_BASE_URL"]{
        if get(key).is_none_or(|v|v.trim().is_empty()){return None;}
    }
    let site_key=get("TURNSTILE_SITE_KEY").filter(|v|!v.trim().is_empty())?;
    Some(json!({
        "siteKey":site_key,
        "deliveryAccountRequired":true,
        "digitalOrders":true,
        "testMode":false,
        "deliveryEstimateMinutes":estimate(get("ORDER_ESTIMATE_DELIVERY_MIN")),
        "pickupEstimateMinutes":estimate(get("ORDER_ESTIMATE_PICKUP_MIN"))
    }))
}

async fn handler(req:Request)->Result<Response<ResponseBody>,Error>{
    let (status,body)=if req.method().as_str()!="GET"{
        (405,json!({"error":"method_not_allowed"}))
    }else{
        match configuration(|key|std::env::var(key).ok()){
            Some(v)=>(200,v),
            None=>(503,json!({"error":"checkout_unavailable"}))
        }
    };
    Ok(Response::builder().status(status)
        .header("content-type","application/json; charset=utf-8")
        .header("cache-control","no-store")
        .header("x-content-type-options","nosniff")
        .body(body.to_string().into())?)
}

#[tokio::main]
async fn main()->Result<(),Error>{run(service_fn(handler)).await}

#[cfg(test)]
mod tests{
    use super::*;
    fn configured(key:&str)->Option<String>{
        let value=match key{
            "XTL_STAGE"|"VERCEL_ENV"=>"production",
            "XTL_BACKEND"=>"real",
            "DIGITAL_ORDERS_ENABLED"|"XTL_CHECKOUT_ENABLED"|"XTL_NOTIFICATION_WORKER_READY"|"XTL_NOTIFICATION_ENABLED"|"CUSTOMER_ACCOUNTS_ENABLED"=>"true",
            "TURNSTILE_SITE_KEY"=>"public-key",
            "ORDER_ESTIMATE_DELIVERY_MIN"=>"45",
            "ORDER_ESTIMATE_PICKUP_MIN"=>"20",
            _=>"private-test-value",
        };
        Some(value.into())
    }
    #[test]
    fn public_contract_and_no_secret_disclosure(){
        let v=configuration(configured).unwrap();
        assert_eq!(v,json!({"siteKey":"public-key","deliveryAccountRequired":true,"digitalOrders":true,"testMode":false,"deliveryEstimateMinutes":45,"pickupEstimateMinutes":20}));
        assert!(!v.to_string().contains("private-test-value"));
    }
    #[test]
    fn unavailable_or_simulation_never_advertises_checkout(){
        for key in ["XTL_STAGE","XTL_BACKEND","VERCEL_ENV","DIGITAL_ORDERS_ENABLED","XTL_CHECKOUT_ENABLED","XTL_NOTIFICATION_WORKER_READY","XTL_NOTIFICATION_ENABLED","CUSTOMER_ACCOUNTS_ENABLED","TURNSTILE_SITE_KEY","TURNSTILE_SECRET_KEY","XTL_ORDER_DATABASE_URL"]{
            assert!(configuration(|k|if k==key{None}else{configured(k)}).is_none());
        }
        assert!(configuration(|k|if k=="XTL_BACKEND"{Some("simulation".into())}else{configured(k)}).is_none());
    }
    #[test]
    fn estimates_are_bounded(){
        for v in ["","4","241","5.5","-1","NaN","1e2","999999"]{assert_eq!(estimate(Some(v.into())),None);}
        assert_eq!(estimate(Some("5".into())),Some(5));
        assert_eq!(estimate(Some("240".into())),Some(240));
        assert_eq!(estimate(None),None);
    }
}
