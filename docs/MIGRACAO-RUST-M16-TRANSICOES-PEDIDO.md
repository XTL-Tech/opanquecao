# M16 — transições administrativas de pedidos

Escopo: POST `/api/backoffice`, ação `order_status`, modo lite/digital,
administrador/gerente. Não inclui novas funções de cozinha, copa, garçom,
motoboy ou novos perfis; a integração Telegram mantém o caminho legado nesta etapa.
O adaptador encaminha para o Worker Rust e falha fechado sem o handler nativo.

Contrato: os estados e transições atuais, frete antes do aceite/preparo,
Pix antecipado em Parobé e Sapiranga (lista confrontada com delivery-areas.json
no CI), saída antes da entrega, proibição de cancelar pedido pago.
A confirmação opcional de estado e frete é comparada sob lock do pedido.
A função bloqueia o registro ativo do operador durante a transação, usa
a auditoria e as proteções existentes do banco e não altera pagamento ou
frete. Retorna confirmação mínima sem PII ou hash de pedido.

## Isolamento
A migração SQL 125 é candidata e não foi aplicada no banco remoto.
`XTL_PANEL_STATUS_WRITE_ENABLED=false` por padrão. O serviço só precisa de
USAGE no schema xtl_panel_status e EXECUTE em transition; sem SELECT/UPDATE
direto em dp.orders, dp.staff ou outros recursos. Sem fallback JS para esta
ação web. O papel, a sessão, o host, a origem e o tamanho do corpo são
verificados antes da operação. Sem implantação em homologação/produção.

## Evidência local
- Vermelho: teste de despacho voltou 503 em vez de 200, antes da
  implementação; teste Rust falhou por ausência de transition_args.
- Verde: 22 testes do Worker + 17 do núcleo, build release wasm32,
  npm test, testes de despacho e sintaxe JS.
- PGlite 0.6.4 descartável: migrations base 001/004 (extensão pgcrypto
  dispensada apenas nesta execução, UUID nativo), SQL 125, ordem sintética,
  privilégios negativos, frete, confirmação desatualizada, Pix, cancelamento
  pago, fluxo de entrega, timestamps, auditoria e revogação aprovados.
- CI PostgreSQL descartável: casos adicionais ponta a ponta no Worker, incluindo
  concorrência de confirmação, testes de papel e contrato da lista de cidades.
  Resultado depende da execução do CI; sem alegação de homologação ainda.

Próxima etapa: migração do registro de pagamento (order_paid), sem
criar novos fluxos nem ligar os serviços comerciais.
