use vercel_runtime::{Error,run,service_fn};
#[tokio::main]
async fn main()->Result<(),Error>{run(service_fn(opanquecao_server::customer_auth::handler)).await}
