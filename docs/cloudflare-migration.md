# Cloudflare migration — 2026-12-19

SECURE > STABLE > SIMPLE > SCALABLE. Production stays on Vercel until approved cutover.

## Evidence
- Cloudflare XTL Tech zone opanquecao.com.br active; no Panquecão Worker identified in account inventory.
- main: Node.js APIs, pdf-lib, Neon HTTP driver, Vercel headers and cron. No root Wrangler config.
- Rust core at rust/Cargo.toml uses serde and serde_json; WASM build not yet tested.
- Rust native server at rust/server/Cargo.toml uses vercel_runtime, tokio multithread, tokio-postgres, native-tls and OpenSSL. Do not assume Workers WASM compatibility.
- Compared to main: migration/rust-core +2/-89 commits; migration/rust-native-parity +55/-89; qa/xtl-rust-release-hardening +45/-89. Reconcile selectively; no blind merge.
- Rust production-release.json records missing adapters and unpassed release gates; claims of earlier CI are not independently verified here.

## Proposed implementation
1. Inventory tracked public assets and all API routes; explicit asset allowlist, never publish repository root, tests, migrations or secrets.
2. Isolated Worker preview with no production secrets, no real orders, no cron, no indexing. Default-deny API routes until adapters tested.
3. Evaluate portable Rust core separately from runtime-specific adapters; use Workers-compatible HTTP database access and preserve Neon initially.
4. Preserve CSP, no-store, auth, Turnstile, idempotency, PDF, Telegram, Asaas sandbox and canonical SEO behavior; test route parity.
5. Connect GitHub builds only after build and asset isolation tests pass. No paid services without approval.
6. Validate synthetic end-to-end tests, rollback, backups, security, performance and operational approval before changing DNS. Keep Vercel available during seven-day observation.

## Status
Branch created; initial inventory and dependency analysis performed. No Worker deployed, no tests executed, no DNS changes, no production secrets copied. Full inventory, runtime prototype and compatibility tests pending.
