# Gate de paridade funcional XTL — migração Rust

Baseline imutável: produção original, commit eaddbc9350520979f4ab959d72d36e994f673716. A suíte antiga contém 42 entradas; elas servem como catálogo de requisitos, não como runtime da nova aplicação. Não presumir que toda função experimental ou desabilitada está ativa na produção. Preservar as funções efetivamente oferecidas e os respectivos limites de autorização.

## Regras de aprovação
- Lógica de negócio em Rust nativo/servidor e WASM, adaptadores mínimos para APIs do navegador; nenhum fallback para motor comercial legado.
- Todo requisito com teste independente e evidência registrada no commit/deploy testado. Cobrir fluxo feliz, erro, falta de rede, estado fechado e permissões quando aplicável.
- UI desktop/mobile, inventário de controles, screenshots e comparação visual da produção original; nenhum botão órfão. Teste de leitura não prova operação de escrita.
- Dados comerciais e identidade visual preservados; nenhuma operação real de teste, cobrança, Telegram, CPF ou pedido em ambiente público de homologação.
- Validar horário real com gestão. Desconhecido = fechado. Abertura por servidor, agenda e override autorizados; bloqueio na API e interface.
- RustSec, lockfiles versionados, testes nativos, Clippy e avisos revisados; corrigir avisos sem silenciar. As dependências chrono e chrono-tz têm avisos de manutenção observados na auditoria do deploy; tratar antes da liberação.
- Comparar catálogo/preços/estoque/contas e integridade dos pedidos. Backup/PITR, recuperação e rollback, isolamento de credenciais e aprovação de integração real conforme docs/pilot-release-runbook.md.
- A produção original permanece disponível até aprovação da paridade. READY não significa homologação comercial.

## Cobertura de referência (42 entradas)

| Teste de referência | Grupo | Evidência Rust |
|---|---|---|
| `tests/panquecoins.cjs` | cliente | Pendente de associação e prova |
| `tests/customer-account.cjs` | cliente | Pendente de associação e prova |
| `tests/catalog-availability.cjs` | loja | Pendente de associação e prova |
| `tests/customer-cpf.cjs` | cliente | Pendente de associação e prova |
| `tests/digital-orders.cjs` | pedidos | Pendente de associação e prova |
| `tests/lite-admin.cjs` | operacao | Pendente de associação e prova |
| `tests/digital-flow.cjs` | pedidos | Pendente de associação e prova |
| `tests/partners.mjs` | loja | Pendente de associação e prova |
| `tests/partners-contracts-ranking.cjs` | loja | Pendente de associação e prova |
| `tests/xtl-food.mjs` | operacao | Pendente de associação e prova |
| `tests/asaas-sandbox-matrix.cjs` | operacao | Pendente de associação e prova |
| `tests/backoffice-otp.cjs` | operacao | Pendente de associação e prova |
| `tests/neon-backoffice.cjs` | operacao | Pendente de associação e prova |
| `tests/backoffice-ingest.cjs` | operacao | Pendente de associação e prova |
| `tests/telegram-approval.cjs` | operacao | Pendente de associação e prova |
| `tests/operational-roles.cjs` | operacao | Pendente de associação e prova |
| `tests/after-sales.cjs` | cliente | Pendente de associação e prova |
| `tests/management-reports.cjs` | operacao | Pendente de associação e prova |
| `tests/live-bi-comandas.cjs` | operacao | Pendente de associação e prova |
| `tests/meta-pixel.cjs` | loja | Pendente de associação e prova |
| `tests/seo-share.cjs` | loja | Pendente de associação e prova |
| `tests/catalog-integrity.cjs` | loja | Pendente de associação e prova |
| `tests/fulfillment.cjs` | pedidos | Pendente de associação e prova |
| `tests/whatsapp-order.cjs` | pedidos | Pendente de associação e prova |
| `tests/whatsapp-intent.cjs` | pedidos | Pendente de associação e prova |
| `tests/order-flow.cjs` | pedidos | Pendente de associação e prova |
| `tests/catalog-source.cjs` | loja | Pendente de associação e prova |
| `tests/supabase-health.cjs` | seguranca | Pendente de associação e prova |
| `tests/order-idempotency.cjs` | pedidos | Pendente de associação e prova |
| `tests/ai-discovery.cjs` | loja | Pendente de associação e prova |
| `tests/order-qr.cjs` | pedidos | Pendente de associação e prova |
| `tests/order-barcode.cjs` | pedidos | Pendente de associação e prova |
| `tests/checkout-steps.cjs` | pedidos | Pendente de associação e prova |
| `tests/delivery-triage.cjs` | pedidos | Pendente de associação e prova |
| `tests/performance.cjs` | loja | Pendente de associação e prova |
| `tests/baguete-names.cjs` | loja | Pendente de associação e prova |
| `tests/store-hours.cjs` | loja | Pendente de associação e prova |
| `tests/store-hours-api.cjs` | loja | Pendente de associação e prova |
| `tests/store-hours-order.cjs` | loja | Pendente de associação e prova |
| `tests/store-hours-preview.cjs` | loja | Pendente de associação e prova |
| `tests/demo-full-flow.cjs` | pedidos | Pendente de associação e prova |
| `tests/security-hardening.cjs` | seguranca | Pendente de associação e prova |

## Bloqueios observados em 09/12/2026
- RC1 e auditoria RustSec falharam por avisos de manutenção de dependências. Não aprovado.
- Testes RPC/UI do ERP anterior passaram em modo demonstrativo; não equivalem a ERP real.
- Checkout Rust ainda não comprovou o fluxo real completo (Turnstile, persistência, Telegram/WhatsApp, idempotência, cupom, cobrança, autorização).
- Gate de loja fechada enviado ao deploy dpl_D9iJ7568rC5mDH2EYPXgzm2LLtEg, estado ainda não comprovado como READY neste registro.
- Teste de navegador anterior falhou antes da navegação devido ao runner Ubuntu 26.04; corrigido para 24.04 no commit de5b950efd03183e0315da9f3ac3f86c3d4e3f6f.

Este documento é um gate de aceitação, não uma declaração de conclusão da migração.
