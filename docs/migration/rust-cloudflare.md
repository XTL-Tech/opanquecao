# XTL — Migração Rust / Cloudflare

Status: planejamento aprovado; implementação e homologação pendentes.

## Invariantes
SECURE > STABLE > SIMPLE > SCALABLE. Preservar main, DNS, Vercel e dados de produção até aprovação explícita do corte. Não contratar serviços pagos. Não incluir segredos no Git (repositório público).

## Arquitetura
Monólito modular Rust com domínio independente do runtime, adaptador workers-rs/WASM, contratos HTTP versionados, adaptadores de persistência e integrações. Preservar Neon inicialmente; verificar compatibilidade WASM antes de escolher driver. Preservar interface e contratos existentes; JavaScript de interoperabilidade somente quando necessário.

## Gates
- M001: inventário de rotas, regras, integrações, dados, tarefas agendadas e testes existentes; matriz de paridade com evidência por funcionalidade.
- M002: workspace Rust, lockfile, toolchain fixada, Wrangler, CI com fmt, clippy, testes, build WASM e auditoria de dependências. Sem deploy automático em produção.
- M003: catálogo, pedidos, clientes, PanqueCoins, pagamentos, Telegram, WhatsApp, backoffice e relatórios; migração incremental com testes de contrato.
- M004: homologação isolada, dados sintéticos, segredos exclusivos, webhooks de teste, idempotência, autenticação, autorização, limites, logs sanitizados, testes de falha e recuperação.
- M005: backup e restauração verificados, comparação funcional e de desempenho, plano de rollback, aprovação do responsável antes de alterar DNS ou webhooks de produção.
- M006: monitoramento pós-corte; desativar Vercel apenas após janela de estabilidade aprovada.

## Bloqueios conhecidos
Worker opanquecao-hml associado ao repositório XTL-Tech/xtl incorretamente; corrigir associação e apontar para a branch migration/rust-cloudflare antes de habilitar builds. Não alterar recursos de outros projetos. Configuração Wrangler não localizada na raiz da main. Inventário completo e compilação ainda não realizados.
