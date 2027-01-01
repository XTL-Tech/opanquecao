# M23 — Consulta de custos operacionais

Migra somente GET `operating_costs` existente no modo lite/digital para execução nativa Worker Rust, sem fallback JS. Nenhuma despesa, pagamento, correção ou baixa é criada por esta rota.

- Sessão staff ativa, owner configurado, admin/manager. `132_panel_operating_costs_read.sql` função STABLE, SECURITY DEFINER e search_path vazio; credencial dedicada com EXECUTE apenas, sem acesso direto aos registros ou escrita.
- Mês no fuso America/Sao_Paulo quando ausente, validação YYYY-MM 2000-01 a 2100-12. Ordena por data/registro decrescente e ID, limite 200; mantém a sobreposição da baixa paga, datas e motivo da correção. `records` e totais incluem somente registros não corrigidos, enquanto a lista mantém o histórico corrigido (contrato legado).
- Despesas (sem equipamentos), equipamentos, perdas ao custo e vendas perdidas são agregadas separadamente, em centavos inteiros como texto decimal. Valores do mês inteiro, não somente a página. Projeção explícita remove hash e campos não previstos no contrato; resposta privada/no-store.
- `XTL_PANEL_COSTS_READ_ENABLED=false` e conexão dedicada não provisionada remotamente. Branch isolada, sem mudança de main, produção, DNS, dados ou banco remoto.
- Red: adaptador GET 503, projeção Rust ausente, fixture SQL sem esquema. Green local: 30 Worker +17 núcleo, edge, SQL PGlite 001/004/123/124/132 descartável (pgcrypto omitido exclusivamente na fixture local por UUID nativo). Testa 201 registros, quatro totais, pagamentos, correção, mês BRT, limites e privilégios. CI PostgreSQL real + Worker é gate separado; HML publicado permanece anterior.
