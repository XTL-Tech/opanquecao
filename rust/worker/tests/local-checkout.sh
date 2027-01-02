#!/usr/bin/env bash
# From repository root, after npm ci. No remote database or deploy.
set -euo pipefail
umask 077
root=$PWD
bash rust/worker/edge/verify.sh
tmp=$(mktemp -d)
export PATH="$root/node_modules/.bin:$PATH"
export ESBUILD_BIN="$root/node_modules/.bin/esbuild"
export CARGO_TARGET_DIR="$tmp/target"
cleanup() {
  if [[ -f "$tmp/data/postmaster.pid" ]]; then
    pg_ctl -D "$tmp/data" -m fast stop || return 1
  fi
  rm -rf -- "$tmp"
}
trap cleanup EXIT
mkdir -p "$tmp/rust/worker"
cp -r rust/{Cargo.*,src} "$tmp/rust/"
cp -r rust/worker/{Cargo.*,src} "$tmp/rust/worker/"
cp cardapio.json delivery-areas.json "$tmp/"
# Test-only transport in an untracked copy. No runtime switch in the Worker.
sed -i 's/const LOCAL_FIXTURE_BUILD: bool = false;/const LOCAL_FIXTURE_BUILD: bool = true;/' "$tmp/rust/worker/src/release_policy.rs"
sed -i 's/!host.ends_with(".neon.tech")/host != "127.0.0.1"/;s/5432/55433/g;s/SslMode::Require/SslMode::Disable/;s/SecureTransport::StartTls/SecureTransport::Off/' "$tmp/rust/worker/src/postgres.rs"
sed -i 's|https://api.telegram.org/bot{token}/sendMessage|https://telegram.invalid/botfixture/sendMessage|' "$tmp/rust/worker/src/telegram.rs"
sed -i 's|https://api.telegram.org/bot{token}/answerCallbackQuery|https://telegram.invalid/botfixture/answerCallbackQuery|' "$tmp/rust/worker/src/telegram_callback.rs"
sed -i 's|https://api.telegram.org/bot{token}/editMessageText|https://telegram.invalid/botfixture/editMessageText|' "$tmp/rust/worker/src/telegram_callback.rs"
sed -i 's|https://api.telegram.org/bot{token}/sendMessage|https://telegram.invalid/botfixture/sendMessage|' "$tmp/rust/worker/src/telegram_group.rs"
sed -i 's|https://api.telegram.org/bot{token}/sendMessage|https://telegram.invalid/botfixture/storeNotice|' "$tmp/rust/worker/src/store_notice.rs"
sed -i 's|https://api-sandbox.asaas.com/v3/|https://asaas-console.invalid/v3/|g' "$tmp/rust/worker/src/asaas_console.rs"
sed -i 's|https://api.telegram.org/bot{token}/{method}|https://telegram.invalid/botfixture/pairing/{method}|' "$tmp/rust/worker/src/telegram_pairing.rs"
sed -i 's|https://api.telegram.org/bot{token}/{method}|https://telegram.invalid/botfixture/panel/{method}|;s|https://api.telegram.org/bot{token}/answerCallbackQuery|https://telegram.invalid/botfixture/panel/answerCallbackQuery|' "$tmp/rust/worker/src/telegram_panel.rs"
sed -i 's|https://api.telegram.org/bot{token}/{method}|https://telegram.invalid/botfixture/qa/{method}|' "$tmp/rust/worker/src/telegram_qa.rs"
sed -i 's|https://api.telegram.org/bot{token}/sendPhoto|https://telegram.invalid/botfixture/qa/sendPhoto|' "$tmp/rust/worker/src/telegram_coupon.rs"
# Private QA trigger exists only in the disposable build.
sed -i '1i mod asaas;' "$tmp/rust/worker/src/lib.rs"
sed -i '/^pub async fn main(req: Request, env: Env, _ctx: Context)/a\    if req.path() == "/__qa/hook" { return asaas::webhook(req,&env).await; } if req.path() == "/__qa/review" { let id = req.headers().get("x-record")?.unwrap_or_default(); return asaas::confirm_absent(&env,"fixture",&id).await; } if req.path() == "/__qa/asaas" { let scenario = req.headers().get("x-fixture")?.unwrap_or_default(); return asaas::checkout(&env, &scenario).await; } if req.path() == "/__qa/notify" { return telegram::process(&env).await; } if req.path() == "/__qa/store-notice" { return match store_notice::process(&env).await { Ok(())=>worker::Response::ok("ok"),Err(_)=>worker::Response::error("uncertain",503) }; }' "$tmp/rust/worker/src/lib.rs"
sed -i 's/^async fn connect(/pub(super) async fn connect(/' "$tmp/rust/worker/src/postgres.rs"
(cd "$tmp/rust/worker" && worker-build --release --no-opt)
openssl rand -hex 24 >"$tmp/password"
initdb -D "$tmp/data" -U fixture --pwfile="$tmp/password" --auth=scram-sha-256 --locale=C -E UTF8
pg_ctl -D "$tmp/data" -l "$tmp/postgres.log" -o "-h 127.0.0.1 -p 55433 -k ''" start
node rust/worker/tests/read-profile-contract.mjs "$tmp"
node rust/worker/tests/read-worker-contract.mjs "$tmp"
node rust/worker/tests/local-checkout.mjs "$tmp"
