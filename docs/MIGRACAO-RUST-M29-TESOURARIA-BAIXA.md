# M29 — Baixa de obrigações da tesouraria
- POST `/api/backoffice`, ação `treasury_settle`: UUIDs, vencimento da baixa até a data comercial BRT, valores inteiros principal/encargos 0..10¹⁰ e total positivo.
- SQL 138: EXECUTE exclusivo, autorização de gestão/owner, bloqueio compartilhado de funcionário e função original `dp.treasury_settle` com bloqueio da obrigação. Baixas parciais, replay idêntico, saldo e correção preservados; colisão de UUID em obrigações distintas retorna 409 sem gravar duplicatas.
- Testes: paridade, concorrência, permissão negativa, projeção e saldo desatualizado após movimento. Flag `XTL_PANEL_TREASURY_SETTLE_ENABLED=false`, conexão dedicada `XTL_PANEL_TREASURY_SETTLE_DATABASE_URL`. Nenhum deploy, DDL remoto ou alteração de produção.
