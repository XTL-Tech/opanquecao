# M30 — Correção de obrigações da tesouraria
- POST `/api/backoffice`, ação `treasury_void`: UUID da obrigação e motivo normalizado de 3 a 300 unidades UTF-16. Mantém resposta `{id}`.
- SQL 139: EXECUTE exclusivo, autorização de gestão/owner, bloqueio compartilhado do funcionário e função original `dp.treasury_void`. Motivo inicial preservado em replay, inclusive se novo motivo divergir; obrigação inexistente ou com baixa retorna 409.
- Concorrência com baixa: bloqueio comum do registro original e somente uma operação elegível; correção exclui da projeção sem modificar valores ou apagar registros. Testes negativos, privilégios, replay, concorrência, saldo e histórico no PostgreSQL descartável.
- Flag `XTL_PANEL_TREASURY_VOID_ENABLED=false`, conexão dedicada `XTL_PANEL_TREASURY_VOID_DATABASE_URL`. Nenhuma migração remota ou publicação de HML.
