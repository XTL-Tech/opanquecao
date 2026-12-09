# Migração Rust — O Panquecão

Estado: fundação não integrada, não homologada e não apta a produção.

Esta crate inicia a substituição das regras puras de customer-cpf, PanqueCoins, store-hours, catalog-availability e order-catalog. Não altera a aplicação em funcionamento, banco, domínio ou credenciais. O valor cents retornado pelo precificador é unitário, como no JavaScript atual. Não reimplementar HMAC sem biblioteca criptográfica auditada e teste de vetor cruzado.

## Verificar
```sh
cargo test --manifest-path rust/Cargo.toml
cargo clippy --manifest-path rust/Cargo.toml --all-targets -- -D warnings
```

## Gates obrigatórios
- Ampliar testes de paridade com execução diferencial JS/Rust sobre catálogo e fixtures reais sem PII; congelar contratos HTTP, erros e comportamento de cada rota.
- Portar autenticação cliente/equipe, HMAC, idempotência, regras de entrega e horários completos, armazenamento Neon/Postgres, catálogo e checkout transacional. Preservar flags e contratos de dados.
- Portar Asaas, webhook, Telegram, comanda, PDF, QR, BI e backoffice. Sem cobranças e notificações reais em homologação.
- Portar UI pública e administrativa para Rust SSR/WASM; preservar SEO, HTML/CSS e assets. Glue gerado para WebAssembly e SDKs externos documentados separadamente.
- Validar hospedagem com runtime Rust compatível; não trocar DNS nem banco até verificar todos os gates existentes e a possibilidade de rollback.
- Fixar Cargo.lock, revisar dependências, passar testes de browser, autorização e isolamento, executar backup/restore e publicar somente o candidato validado. Referência: docs/pilot-release-runbook.md.
