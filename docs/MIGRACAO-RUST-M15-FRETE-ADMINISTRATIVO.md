# M15 — frete administrativo em Rust

Escopo: POST `/api/backoffice` action `order_fee` do painel lite/digital.
O painel web continua aceitando o contrato existente de ID e valor inteiro
de zero a R$ 100,00, com confirmação do estado/frete anterior opcional,
como no legado. A resposta projeta somente os campos de confirmação;
o painel recarrega a lista após a operação. Telegram conserva o
dispatcher anterior neste marco.

O Worker valida origem HTTPS, JSON, limites, sessão do titular, perfil
admin/manager e modo lite/digital. Não há fallback JavaScript para a
operação web. A função SQL `xtl_panel_fee.change_fee` usa credencial
EXECUTE-only própria, valida o papel novamente e serializa a alteração
da linha antes do aceite/pagamento. Não altera estado ou pagamento.
Confirmação obsoleta retorna 409; sem confirmação, edições válidas
sequenciais continuam possíveis como no painel legado. A alteração usa
o mecanismo de auditoria existente do banco. A flag
`XTL_PANEL_FEE_WRITE_ENABLED=false` e a credencial separada asseguram
que a funcionalidade não é ativada automaticamente.

Qualificação: teste Rust de validação e teste do roteamento falharam
antes da implementação. Testes descartáveis abrangem valor inválido,
sessão de cliente, perfil revogado, pedido inexistente, concorrência
com confirmação (200/409), retirada, entrega já aceita/paga e auditoria.
Uma execução local adicional em PostgreSQL/WASM (PGlite 0.6.4), com
fixture mínima, confirmou a função SQL, as permissões negativas,
frete, confirmação obsoleta, pagamento e revogação.
A validação integrada PostgreSQL/Worker depende do CI, não da
compilação local. Nenhuma credencial real, banco remoto, pagamento,
deploy, DNS, main ou produção foi alterada.
