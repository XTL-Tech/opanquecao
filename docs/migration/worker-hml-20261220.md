# O Panquecão — validação local do Worker em 20/12/2026

A produção continua no legado. A configuração em wrangler.jsonc desativa catálogo remoto, backoffice e gravação de pedidos. O site completo ainda não é servido pelo Worker.

## Evidências e reprodução

- Node 24.24.0, npm ci --ignore-scripts e npm test. As 50 suítes JavaScript da branch passaram. Algumas usam dependências simuladas e isso limita a evidência ao comportamento coberto por cada suíte.
- Rust 1.100.1. Executar cargo test --locked --manifest-path rust/Cargo.toml e cargo test --locked --manifest-path rust/worker/Cargo.toml. Passaram 17 testes de núcleo e 3 do Worker.
- Com o alvo wasm32-unknown-unknown instalado, em rust/worker executar worker-build --release --no-opt. Versões locais usadas foram worker-build 0.9.0, wasm-bindgen 0.2.130 e esbuild 0.28.2. As variáveis WASM_BINDGEN_BIN e ESBUILD_BIN podem indicar os executáveis locais.
- Na raiz, executar npx --no-install wrangler dev --local --ip 127.0.0.1 --port 8793 sem secrets. Em outro terminal, executar node tests/rust-hml.mjs. Passaram 13 verificações no runtime local, incluindo respostas 405 e 503 esperadas. Não comprovam sucesso de uma integração externa.
- PostgreSQL 17.12 local, sem dados reais. Em duas bases descartáveis vazias e distintas executar respectivamente psql -X -v ON_ERROR_STOP=1 -f rust/worker/tests/delivery-status.sql e psql -X -v ON_ERROR_STOP=1 -f rust/worker/tests/checkout-contract.sql. Os testes foram executados localmente com o cliente pg expandindo os arquivos incluídos. Ambos passaram. Verificam permissões, projeção, janela de 24 horas, registros, consulta de repetição, fila, transição incerta e rollback. Não validam o caminho de rede do Worker até o PostgreSQL.
- Os scripts SQL foram adaptados de migration/rust-native-parity e ficam restritos a testes. A função de repetição inclui o frete persistido. Não aplicar esses arquivos de teste em bases compartilhadas.

## Bloqueios para a troca

A base padrão panquecao_demo do projeto Neon de homologação contém o esquema hml. Faltam dp.orders, dp.xtl_order_outbox e xtl_checkout. Preservar a demonstração. Preparar uma base exclusiva de integração validando todas as migrações e permissões, inclusive o contrato de replay com delivery_fee_cents. Usar logins separados para XTL_DELIVERY_DATABASE_URL (xtl_delivery_access) e XTL_ORDER_DATABASE_URL (xtl_checkout_access). Não reutilizar um login de proprietário.

O checkout exige XTL_CHECKOUT_ENABLED e XTL_CHECKOUT_SANDBOX, origem, Turnstile e banco isolado. As flags sozinhas não garantem isolamento. O retorno de homologação tem test=true e tracking=false. O fluxo CPF/comanda continua bloqueado. Manter os dois controles de checkout desligados até validar as dependências e a fila.

Ainda faltam paridade de conta, backoffice, pagamentos, aprovação e envio Telegram, regras comerciais restantes, frontend, testes de integração e regressão visual em dispositivos, cobertura, recuperação e ensaio da troca. Seguir docs/xtl-cloudflare-migration-gate.md antes de qualquer publicação.
