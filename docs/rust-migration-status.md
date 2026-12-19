# Rust Migration Quality Gate — 19/12/2026

## Evidências verificadas

- `main`: README histórico JavaScript; package.json com pdf-lib, driver Neon e testes Node.js.
- Cargo.toml não localizado na raiz de main; isso não exclui manifests em subdiretórios.
- Branches encontradas: migration/rust-core, migration/rust-native-parity, qa/rust-store-gate, qa/xtl-rust-benchmark, qa/xtl-rust-customer-auth, qa/xtl-rust-customer-read, qa/xtl-rust-delivery-status, qa/xtl-rust-health, qa/xtl-rust-lockfiles, qa/xtl-rust-order-config, qa/xtl-rust-release-hardening, qa/xtl-rust-telegram-approval.
- Existência das branches não comprova paridade, merge ou implantação.

## Gate pendente

- [ ] Inventariar manifests, linguagens, rotas, bots, drivers e workflows por branch.
- [ ] Comparar main com migration/rust-core e migration/rust-native-parity.
- [ ] Executar cargo fmt --all -- --check, cargo check --workspace --all-targets, cargo clippy --workspace --all-targets -- -D warnings, cargo test --workspace e cargo build --release --workspace nos workspaces aplicáveis.
- [ ] Validar paridade: catálogo, checkout, pedidos, comandas, Telegram, fidelidade, autenticação, backoffice, Neon, Asaas e relatórios.
- [ ] Validar segurança, desempenho, idempotência e rollback em homologação com dados fictícios.
- [ ] Registrar commit, resultados CI e evidências de runtime em produção.
- [ ] Revisar README, demais Markdown, instruções de agentes e CI/CD conforme arquitetura comprovada.

## Governança

SECURE > STABLE > SIMPLE > SCALABLE. Não remover JavaScript funcional nem manipular classificação de linguagens para aparentar migração. Não mesclar ou implantar sem homologação e aprovação. Não publicar credenciais ou dados pessoais. Estado atual: auditoria inicial; compilação, paridade e produção não verificadas nesta revisão.
