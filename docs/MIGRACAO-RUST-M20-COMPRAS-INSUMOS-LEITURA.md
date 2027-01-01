# M20 — Consulta de compras de insumos

Migra somente GET `ingredient_purchases` no painel lite/digital. Formulário, gravação, correção/estorno, Telegram e demais regras não mudam. Rota nativa sem fallback JS e respostas privadas/no-store.

- Sessão staff ativa, administrador/gerente e owner configurado. `129_panel_ingredient_purchases.sql` leitura STABLE, SECURITY DEFINER, search_path vazio, papel separado com EXECUTE apenas. Sem ler diretamente tabelas, inserir, modificar ou excluir compras.
- Mês no formato YYYY-MM entre 2000-01 e 2100-12; vazio/ausente usa a data do banco no fuso America/Sao_Paulo. Ordem data da compra/registro decrescente e ID; limite de 200 linhas. Totais do mês inteiro, estornadas continuam visíveis com motivo e data mas não compõem compras válidas/valor total. Total em texto decimal conforme contrato legado.
- Campos explícitos da resposta administrativa existente, sem `payload_hash`. Referências por unidade ou 100/500/1000 g/ml no Rust, aritmética inteira e arredondamento meio para cima, sem float e com limites do banco. Nenhuma alteração de catálogo ou receita.
- `XTL_PANEL_PURCHASES_READ_ENABLED=false` por padrão; não provisiona credencial, não aplica SQL remoto, não publica HML ou produção.
- Red: GET adapter retornou 503 e Rust não tinha validação/referências; fixture SQL sem esquema esperado. Green: 27 Worker + 17 núcleo, edge e SQL PGlite com 001/004/123 em banco descartável (pgcrypto omitido apenas na fixture local por UUID nativo). SQL testou 201 compras, limite 200, total completo, estorno, ordenação, mês BRT, acesso negado e privilégios negativos. CI inclui PostgreSQL real isolado, Worker e mesma fixture; HML HTTPS positivo ainda é gate separado.
