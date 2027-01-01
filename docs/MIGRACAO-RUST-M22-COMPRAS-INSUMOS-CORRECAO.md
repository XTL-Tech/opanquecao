# M22 — Correção administrativa de compras de insumos

Migra somente POST `ingredient_purchase_void` no painel lite/digital, sem fallback JS. Sem apagar compras, alterar valor/quantidade original, executar estorno bancário ou introduzir funcionalidade nova.

- Rust valida UUID e motivo normalizado (3–300 unidades UTF-16, espaços/controles como no cadastro legado), com resposta `{ok:true}` apenas após confirmação do banco. Sessão staff ativa, admin/manager e owner configurado. Ação indisponível por padrão.
- `131_panel_ingredient_purchase_void.sql` executa inserção única em `dp.ingredient_purchase_voids`, registrando motivo, ator e data. `ON CONFLICT DO NOTHING` garante exatamente uma confirmação; inexistente/repetida retorna 409 sem reescrever o motivo. A compra original permanece imutável. Privilégio dedicado EXECUTE-only, sem seleção/alteração/exclusão direta de dados.
- Consulta M20 mantém histórico e exclui a compra corrigida dos totais/contagem de compras válidas. M21 e o restante do sistema mantêm seus contratos.
- `XTL_PANEL_PURCHASE_VOID_ENABLED=false` e credencial própria ainda não provisionada remotamente. Nenhuma alteração em produção, DNS, Neon remoto, ou HML publicado.
- Red: dispatch retornou 503, parser Rust ausente, fixture SQL sem esquema. Green local: 29 Worker +17 núcleo, edge, SQL PGlite 001/004/123/129/131 (pgcrypto omitido exclusivamente no fixture local), comprovando motivo imutável, valores originais, total recalculado e bloqueio de privilégios. CI testa duas solicitações concorrentes e resultado 200/409 com PostgreSQL isolado; runtime HML real é gate separado.
