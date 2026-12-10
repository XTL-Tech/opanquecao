# Inventário técnico e operacional — O Panquecão / XTL Food

Data de referência: 09/12/2026. Snapshot verificável dos ambientes e fontes consultados; não é certificação de completude funcional. Nenhum segredo ou registro pessoal foi extraído. Estado dinâmico deve ser reconfirmado antes do corte.

## 1. Ambientes e rastreabilidade

| Ambiente | Identificador | Situação |
|---|---|---|
| Produção comercial | [opanquecao.vercel.app](https://opanquecao.vercel.app), deploy dpl_GEcHpYRk8HdHAYSfoaaZ2WccZjBT | READY, código JS/HTML original, commit eaddbc9350520979f4ab959d72d36e994f673716 |
| HML Rust público | [opanquecao-rust-preview.vercel.app](https://opanquecao-rust-preview.vercel.app), deploy dpl_D9iJ7568rC5mDH2EYPXgzm2LLtEg | READY, target production técnico de projeto separado, NÃO produção comercial; contém demonstração |
| RC1 | dpl_CxGFWHMqgkCMqjW7E4VsZcmcb | ERROR, RustSec bloqueou |
| RustSec inicial | dpl_3aAMewp33RVo9XFiyTzgpGdgct34 | ERROR, avisos de manutenção observados para chrono e chrono-tz |
| Código Rust versionado | branch migration/rust-native-parity | Núcleo comercial e política de ambiente: CI [48441824922](https://github.com/XTL-Tech/opanquecao/actions/runs/48441824922) aprovada. Novo adaptador real de leitura em CI; não publicado |
| QA browser | branch qa/rust-store-gate, [48435638538](https://github.com/XTL-Tech/opanquecao/actions/runs/48435638538) | Gate fechado HTTP + smoke desktop/mobile aprovado; inventário não equivale a teste individual de todos os controles |

A conta Vercel pessoal hospeda HML, enquanto a conta legada hospeda produção comercial. Deploy HML direto por arquivos não equivale a GitHub sincronizado. Não promover ou transferir domínio antes da validação.

## 2. Dados e integrações

Neon comercial disk-panquecao (polished-brook-99513726): catálogo id opanquecao, revisão 5, 12 categorias e 82 produtos cadastrados; contagem inclui indisponíveis. Tabelas dp: asaas_events, asaas_sandbox, cash_closings, catalog, catalog_availability_events, customer_accounts, customer_addresses, customer_otp_limits, customers, order_events, orders, price_changes, staff, store_operation_events, store_operations. Neon Auth no projeto comercial e projeto disk-panquecao-customer-auth (green-union-84563726): account, invitation, jwks, member, organization, project_config, session, user, verification. Nenhuma identidade, contato, CPF ou senha consultados.

Neon HML (round-snow-50777173): hml.demo_order_events, demo_orders, demo_sessions, schema_versions, xtl_store_gate. Gate accepting_orders=false verificado. Comercial: accepting_orders=true, enforce_opening_hours=true, manual_state=auto, sem override ativo; agenda domingo e quarta a sábado 19h–23h, segunda e terça fechadas. A agenda cadastrada não comprova funcionamento físico; divergência informada pelo proprietário exige confirmação operacional. Não alterei o banco comercial.

Configuração Vercel HML: somente PANQUECAO_HML_DATABASE_URL listado. Produção: chaves de DATABASE_URL, CATALOG_SOURCE, STORE_HOURS_MODE/SOURCE, Neon Auth, cadastro/OTP/CPF, Turnstile, Telegram, backoffice, Asaas Sandbox e fidelidade. Presença de chave NÃO prova integração ativa, valores válidos ou credenciais utilizáveis. Não copiar credenciais reais ao HML.

## 3. Matriz de paridade

| Área | Evidência atual | Estado e ação |
|---|---|---|
| Cardápio e estoque | catálogo real Neon, Rust HML snapshot | Parcial: API Rust real implementada em branch, compilar, provisionar role restrita e integrar UI |
| Horários | gate HML fechado e testes HTTP; agenda comercial real consultada | Parcial: API real Rust implementada em branch; validar fonte e overrides com gestão |
| Carrinho, sabores e adicionais | núcleo puro, testes de preços | Parcial: ligar UI a catálogo e preço real |
| Entrega, retirada, mesas, GPS, taxas, Pix antecipado | regras Rust versionadas, testes nativos | Parcial: conectar ao fluxo real |
| Checkout | HML simulado, contratos puros Rust | Bloqueante: integrar validação, Turnstile, sessão, horário e transação idempotente |
| Pedidos e histórico | dp.orders e dp.order_events existem; HML demo | Bloqueante: persistência real e autorização por conta, trilha auditável |
| Telegram/WhatsApp | código anterior e nomes de configuração | Bloqueante: implementar adaptadores Rust, deduplicação, reconciliação; sem testes reais não autorizados |
| Conta/CPF/OTP/endereços | esquema dp e Neon Auth | Bloqueante: validação de sessão, escopos, proteção CPF e OTP em Rust |
| Pagamentos | regras de valor/troco; tabelas Asaas Sandbox | Bloqueante: PSP e webhooks reais somente após autorização, sem tratar sandbox como cobrança real |
| Backoffice e ERP | 19 telas e RPC passaram em simulação | Bloqueante: dados reais, RBAC, operações auditáveis, remover demo |
| Caixa e relatórios | tabela cash_closings | Bloqueante: fluxo real e conciliação |
| Impressão, PDF, QR/barcode | referência funcional original | Pendente: gerador Rust e homologação impressão física |
| Fidelidade, pós-venda, anúncios, parceiros, ranking, BI | referências e flags no código anterior | Pendente: confirmar quais estão ativos, migrar contratos e testes sem ativar recursos desabilitados |
| Visual, acessibilidade, SEO, privacidade e compartilhamento | smoke desktop/mobile aprovado | Parcial: comparar snapshots e todos os controles, sem confundir navegação com paridade visual |
| Segurança e dependências | política Rust e Clippy do núcleo aprovados | Bloqueante: RustSec anterior reprovado, lockfiles não listados, CI novo em execução, revisar WASM FFI/unsafe e integrações |
| Build e GitHub | HML direto em Vercel, branch Rust separada | Bloqueante: consolidar fonte, lockfiles e artefato reproduzível versionado |

## 4. Correções realizadas nesta auditoria

- Novos binários Rust catalog e store-status em rust/server, consultando dp.catalog e dp.store_operations. SQL de leitura conferido contra o esquema comercial. TLS exigido, parâmetros SQL, timeout, sem fallback de catálogo ou abertura simulada. Hora civil calculada pelo PostgreSQL, regras em Rust, sem adicionar chrono/chrono-tz diretamente.
- Política XTL_STAGE=production, XTL_BACKEND=real, VERCEL_ENV=production. XTL_READ_DATABASE_URL deve usar papel restrito a leitura. Não criada credencial nem publicado o adaptador real nesta auditoria.
- CI de compilação/testes/Clippy/build release e RustSec do novo servidor. A aprovação do núcleo não prova integração real. Lockfiles devem ser versionados antes de release.
- Nenhuma mudança na produção comercial. Não habilitar pedidos na HML por engano; não simular sucesso na versão comercial.

## 5. Sequência de release

P0: segurança/ambientes, role leitura restrita, fonte de catálogo/horários e CI verde; P0: identidade/autorização + checkout transacional com fechamento conferido na mesma transação e idempotência; P1: Telegram/WhatsApp, pagamentos e ERP real; P1: demais contratos ativos, interface e comparação visual; P2: regressão completa, RustSec/Clippy/lockfiles, rollback/PITR, corte autorizado do domínio. Excluir demo do artefato comercial (rotas, recursos, contas e dados), não apenas esconder botão. Teste de integração real usa HML isolada; não gerar pedidos, mensagens ou cobranças reais sem autorização.

## 6. Inventário de fontes e rotas do deploy HML

Listagem da Vercel completa na resposta do conector: 90 entradas, sem truncamento. 7 manifestos Cargo, nenhum Cargo.lock listado, 6 endpoints compilados. Arquivo listado como src não garante presença no output público. JS residual inclui adaptadores e referências de testes; distinguir antes de excluir.

- `src/Cargo.toml`
- `src/advanced/Cargo.toml`
- `src/advanced/src/lib.rs`
- `src/api/catalog.rs`
- `src/api/checkout.rs`
- `src/api/demo-operations.rs`
- `src/api/demo-orders.rs`
- `src/api/operations.rs`
- `src/api/store-status.rs`
- `src/build-quality.sh`
- `src/build-rust-clean.sh`
- `src/build-store-gate.sh`
- `src/build.sh`
- `src/core/Cargo.toml`
- `src/core/catalog.json`
- `src/core/delivery.json`
- `src/core/src/lib.rs`
- `src/engine/catalog.json`
- `src/engine/delivery.json`
- `src/engine/Cargo.toml`
- `src/engine/photos.json`
- `src/engine/src/lib.rs`
- `src/office/catalog.json`
- `src/office/Cargo.toml`
- `src/office/src/lib.rs`
- `src/erp-compat.mjs`
- `src/erp-ui-test.mjs`
- `src/erp/Cargo.toml`
- `src/erp/reference.mjs`
- `src/erp/src/lib.rs`
- `src/erp/src/ui.rs`
- `src/fix-build.sh`
- `src/fix-erp-export.py`
- `src/generate-erp.mjs`
- `src/generate-fixtures.mjs`
- `src/generate-hours.cjs`
- `src/ops/Cargo.toml`
- `src/ops/src/lib.rs`
- `src/package.json`
- `src/public/anuncios/index.html`
- `src/public/anuncios/tv.css`
- `src/public/anuncios/tv.js`
- `src/public/backoffice/bridge.js`
- `src/public/backoffice/index.html`
- `src/public/backoffice/style.css`
- `src/public/bridge.js`
- `src/public/categorias/acai.html`
- `src/public/categorias/batatas-fritas.html`
- `src/public/categorias/bebidas.html`
- `src/public/categorias/cocktails-com-alcool.html`
- `src/public/categorias/cocktails-sem-alcool.html`
- `src/public/categorias/frango-frito-crocrante-no-pote.html`
- `src/public/categorias/lasanhas-de-massa-de-panqueca.html`
- `src/public/categorias/massas.html`
- `src/public/categorias/panquecas-2-sabores.html`
- `src/public/categorias/panquecas-doces.html`
- `src/public/categorias/panquecas-salgadas.html`
- `src/public/categorias/paokecao.html`
- `src/public/customer-account.css`
- `src/public/franquias.html`
- `src/public/gourmet.css`
- `src/public/index.html`
- `src/public/local-icon.svg`
- `src/public/local-order.css`
- `src/public/local-worker.js`
- `src/public/local.webmanifest`
- `src/public/minha-conta.html`
- `src/public/privacidade.html`
- `src/public/robots.txt`
- `src/public/store-gate.css`
- `src/public/store-gate.mjs`
- `src/public/turismo-nova-hartz.css`
- `src/public/turismo-nova-hartz.html`
- `src/public/xtl-food/app.mjs`
- `src/public/xtl-food/core.mjs`
- `src/public/xtl-food/index.html`
- `src/public/xtl-food/style.css`
- `src/public/xtl-food/ui-loader.mjs`
- `src/reference-delivery.mjs`
- `src/reference-hours.cjs`
- `src/reference-order.mjs`
- `src/reference-payment.mjs`
- `src/store_gate.rs`
- `src/vercel.json`
- `out/api/catalog`
- `out/api/checkout`
- `out/api/demo-operations`
- `out/api/demo-orders`
- `out/api/operations`
- `out/api/store-status`

## 7. Cobertura de referência do sistema original

- `tests/panquecoins.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/customer-account.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/catalog-availability.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/customer-cpf.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/digital-orders.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/lite-admin.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/digital-flow.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/partners.mjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/partners-contracts-ranking.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/xtl-food.mjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/asaas-sandbox-matrix.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/backoffice-otp.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/neon-backoffice.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/backoffice-ingest.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/telegram-approval.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/operational-roles.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/after-sales.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/management-reports.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/live-bi-comandas.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/meta-pixel.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/seo-share.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/catalog-integrity.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/fulfillment.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/whatsapp-order.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/whatsapp-intent.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/order-flow.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/catalog-source.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/supabase-health.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/order-idempotency.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/ai-discovery.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/order-qr.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/order-barcode.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/checkout-steps.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/delivery-triage.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/performance.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/baguete-names.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/store-hours.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/store-hours-api.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/store-hours-order.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/store-hours-preview.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/demo-full-flow.cjs` — comportamento a mapear para teste Rust/E2E independente.
- `tests/security-hardening.cjs` — comportamento a mapear para teste Rust/E2E independente.

## 8. Critério de conclusão

Não existe versão estável enquanto algum bloqueante estiver aberto. 100% da lógica de negócio em Rust não significa eliminar HTML/CSS nem impedir adaptadores mínimos das APIs do navegador. Não declarar 100% funcional ou seguro com base somente em READY, testes puros ou demonstração.
