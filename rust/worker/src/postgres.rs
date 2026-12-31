use tokio_postgres::{config::SslMode, Client, Config};
use wasm_bindgen_futures::spawn_local;
use worker::{
    postgres_tls::PassthroughTls,
    Env, Error, Result, SecureTransport, Socket, Url,
};

pub async fn connect_checkout(env: &Env) -> Result<Client> {
    let unavailable = || {
        Error::RustError("PostgreSQL checkout unavailable".into())
    };

    if env.var("XTL_CHECKOUT_ENABLED")?.to_string() != "true" {
        return Err(unavailable());
    }

    connect(env, "XTL_ORDER_DATABASE_URL").await
}

pub(super) async fn account(env: &Env) -> Result<Client> {
    if env.var("XTL_ACCOUNT_SANDBOX")?.to_string() != "true" {
        return Err(Error::RustError("Account disabled".into()));
    }
    connect(env, "XTL_ACCOUNT_DATABASE_URL").await
}

pub(super) async fn connect(env: &Env, secret: &str) -> Result<Client> {
    let unavailable = || Error::RustError("Database unavailable".into());
    let connection = env
        .secret(secret)
        .map_err(|_| unavailable())?
        .to_string();

    let url = Url::parse(&connection).map_err(|_| unavailable())?;

    if !matches!(url.scheme(), "postgres" | "postgresql")
        || url.username().is_empty()
        || url.password().is_none()
    {
        return Err(unavailable());
    }

    let host = url.host_str().ok_or_else(unavailable)?;

    if !host.ends_with(".neon.tech")
        || url.port().unwrap_or(5432) != 5432
    {
        return Err(unavailable());
    }

    let mut config: Config = connection
        .parse()
        .map_err(|_| unavailable())?;

    config.ssl_mode(SslMode::Require);

    let socket = Socket::builder()
        .secure_transport(SecureTransport::StartTls)
        .connect(host, 5432)
        .map_err(|_| unavailable())?;

    let (client, connection) = config
        .connect_raw(socket, PassthroughTls)
        .await
        .map_err(|_| unavailable())?;

    spawn_local(async move {
        let _ = connection.await;
    });

    Ok(client)
}
