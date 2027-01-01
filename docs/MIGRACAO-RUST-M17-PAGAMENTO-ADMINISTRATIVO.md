# M17 — confirmação administrativa de pagamento recebido

Escopo: POST /api/backoffice, ação order_paid no painel lite/digital,
admin/gerente. Registra um pagamento já recebido; não gera Pix, não
cobra, não faz estorno nem habilita integração comercial. Telegram
continua legado e novos setores não fazem parte deste marco.

Métodos existentes: dinheiro, Pix, crédito, débito, outro. Exige confirmação
booleana de recebimento, pedido em estado aceito/preparo/pronto/em rota/entregue,
pagamento pendente, frete definido para entrega e Pix nas cidades de
pré-pagamento. Lista de cidades confrontada com delivery-areas.json no CI.
Confirmação opcional de estado/frete validada dentro do lock; pagamento
duplicado não altera a operação. A função revalida o operador ativo, preserva
o estado e o valor do pedido, deixa o trigger de caixa definir a liquidação
quando entregue e registra auditoria atômica. Caixa fechado bloqueia a operação.

A função SQL 126 usa credencial exclusiva EXECUTE + USAGE no schema
xtl_panel_paid, sem acesso direto a pedidos/staff. A flag
XTL_PANEL_PAID_WRITE_ENABLED fica false e o adaptador falha fechado, sem
fallback JS no POST web. Banco remoto, produção e homologação não alterados.

## Evidência
- Vermelho: teste do adaptador 503 em vez de 200; compilação do teste Rust
  falhou porque paid_args ainda não existia.
- Verde local: 23 testes Worker + 17 do núcleo; teste de despacho.
  SQL 126 com PGlite 0.6.4 e migrations 001/004 (pgcrypto dispensado localmente,
  UUID nativo): privilégios negativos, estágio, frete, snapshot, confirmação,
  Pix antecipado, duplicata, caixa fechado, liquidação, auditoria e revogação.
- CI integrado usa PostgreSQL descartável e Worker, incluindo concorrência
  na confirmação, reconciliação do caixa e nenhuma cobrança real.
  Não equivale a homologação remota.

Próximo: paridade das operações administrativas restantes, sem ampliar
escopo nem trocar a produção antes dos testes e autorização.
