# M24 — lançamento de custos operacionais
- POST `operating_cost_save` nativo Rust, preserva contrato de resposta `{id}`, UUID, categorias e classificação de despesa/equipamento/perda/venda perdida.
- Valores em centavos inteiros; datas válidas, competência/pagamento sem futuro no fuso de São Paulo, vencimento futuro permitido. Perdas/vendas perdidas não geram pagamento.
- Normalização de textos e CNPJ; hash SHA-256 reproduz a ordem JSON do legado. Replay mantém o registro; identificador com conteúdo diferente retorna 409; teste concorrente no PostgreSQL descartável.
- SQL 133 usa sessão ativa, proprietário configurado e admin/manager; função transacional SECURITY DEFINER com search_path vazio e EXECUTE exclusivo, sem grants diretos de alteração. A função não altera nem corrige registros existentes.
- Flag `XTL_PANEL_COST_SAVE_ENABLED=false`, credencial própria `XTL_PANEL_COST_SAVE_DATABASE_URL`. Nenhuma alteração de Neon remoto, main, DNS, produção ou deploy. Homologação real ainda pendente.
