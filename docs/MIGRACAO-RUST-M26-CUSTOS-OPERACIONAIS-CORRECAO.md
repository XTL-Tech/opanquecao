# M26 — correção de custos operacionais
- POST `operating_cost_void` nativo Rust, UUID e motivo normalizado (3–300 unidades UTF-16), gestão ativa admin/manager e proprietário configurado.
- SQL135 compartilha o bloqueio da linha original com SQL134. Corrigir primeiro impede baixa posterior; se o pagamento já ocorreu, a correção mantém ambos os eventos históricos. Registro ausente ou já corrigido retorna 409, sem edição/exclusão; resposta `{ok:true}`.
- Corrige apenas por inclusão única em `dp.operating_cost_voids`, sem modificar o registro ou pagamento. M23 mantém as linhas históricas e exclui corrigidos dos totais.
- Função SECURITY DEFINER, search_path vazio, EXECUTE exclusivo e credencial separada. Testes de permissões, conciliação, concorrência entre correções e corrida pagamento/correção em PostgreSQL descartável.
- `XTL_PANEL_COST_VOID_ENABLED=false`, `XTL_PANEL_COST_VOID_DATABASE_URL` não provisionada remotamente. Todas as operações de custos foram migradas em código, com teste integrado/qualificação e homologação ainda necessários. Nenhuma alteração de produção, DNS, main ou Neon remoto.
