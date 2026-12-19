# XTL — Rust/Cloudflare migration gate

SECURE > STABLE > SIMPLE > SCALABLE.

## Scope
Work exclusively on migration/rust-cloudflare. Preserve main, Vercel, production DNS and webhooks. No paid services or production data in homologation. Production cutover requires explicit approval.

## Audit findings (2026-12-19)
Compared with migration/rust-cloudflare before this document: migration/rust-core is 2 commits ahead and 95 behind; migration/rust-native-parity is 55 ahead and 95 behind; qa/xtl-rust-release-hardening is 45 ahead and 95 behind. All diverged. Do not blindly merge. Existing rust/Cargo.toml on native-parity uses serde and serde_json; rust/server/Cargo.toml uses Vercel runtime, Tokio PostgreSQL and native TLS. Reuse domain code after review; replace runtime-specific adapters. Existing release manifest is historical evidence, not proof of current parity.

## Migration sequence
1. Pin baseline commit and inventory routes, assets, workflows, database schemas, integrations and tests.
2. Capture desktop/mobile/tablet screenshots and behavioral contracts using synthetic fixtures.
3. Import reviewed domain modules and tests; pin toolchain and lockfiles.
4. Implement Workers adapter and isolated Neon HTTP access; verify WASM dependencies. Keep HTML/CSS and minimize JS glue.
5. Migrate every feature, including checkout, loyalty, customers, ERP, payments, bots, reports, SEO, PDF, QR and barcode. Track each legacy route and test against Rust equivalents; no feature removal.
6. Verify existing opanquecao-hml Worker association and isolation before changing only its homologation configuration.
7. Run CI: fmt, clippy, locked builds, unit/integration/contract/E2E, security audit, coverage >=90%, visual regression, performance, idempotency, backup/restore and recovery. Record actual run IDs and artifacts.
8. Deploy homologation only after gates pass. Use synthetic data and sandbox integrations; prevent production side effects.
9. Prepare backup, synchronization, webhook switch, reconciliation and rollback; retain JS production until explicit approval and validated cutover.

## Evidence policy
No simulated test outcomes. Missing evidence blocks release. Current state: preliminary repository audit only; no new Rust build, deployment, coverage or security result established by this document.
