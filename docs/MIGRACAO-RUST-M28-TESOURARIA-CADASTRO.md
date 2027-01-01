# M28 — Cadastro de obrigações da tesouraria
- POST `/api/backoffice`, ação `treasury_save`: normalização Rust, CNPJ, tipo, vencimento, valores inteiros até 10¹⁰, contrato obrigatório para empréstimo. Hash SHA-256 com ordem de campos equivalente ao legado.
- SQL 137: transação append-only, papel de gestão ativo, owner, privilégio EXECUTE isolado, repetição idêntica retorna o mesmo id; UUID com dados divergentes retorna 409 sem alteração. Testes concorrentes, leitura da projeção, negativas e isolamento de CNPJ em PostgreSQL descartável.
- Flag `XTL_PANEL_TREASURY_SAVE_ENABLED=false`; conexão dedicada `XTL_PANEL_TREASURY_SAVE_DATABASE_URL`. Nenhuma migração remota ou publicação. Baixas, correções e saldos ainda pendentes.
