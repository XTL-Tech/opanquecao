# M64 — modalidades efetivamente usadas

Consulta pública, somente leitura: a versão comercial existente oferece
pré-pedidos WhatsApp, retirada/entrega sem obrigatoriedade de conta e
comanda CPF identificada por conta. O modo digital geral está desligado.
A conta está habilitada; flags antigos de clube/adesão/ranking continuam
na configuração legada, mas a retirada pública de PanqueCoins permanece
uma decisão explícita de produto. O vínculo opcional da conta ao pedido
é função útil e independente de pontos; não reintroduzir recompensas.

O perfil comercial descartável reproduz essa combinação sem ativar
flags de sandbox no domínio oficial: dois logins de pedido/conta e um
login notificador no mesmo PostgreSQL local, identidade/revisão da barreira
e fornecedor Telegram fictício exato. Retirada, entrega visitante,
comanda CPF e vínculo de conta usam os contratos Rust existentes.

Para pré-pedido, a fila é reivindicada e confirmada em transação com
autorização antes do envio. O envio ocorre **depois** do commit da
reivindicação, não se repete automaticamente se incerto. O recebimento
da confirmação é registrado em uma nova transação autorizada, com
recibo vinculado ao grupo e mensagem. Se a autorização for revogada após
o envio, a reivindicação permanece para reconciliação; não volta a pendente.

Teste de integração Workerd/PostgreSQL: configuração equivalente,
retirada confirmada, erro de confirmação, tentativa repetida sem nova
notificação, entrega sem conta, comanda exigindo CPF, vínculo opcional
sem pontos e pausa negando pedidos. Todo envio é simulado localmente.
Teste CI necessário para qualificar o fluxo.

Ainda faltam a notificação/comanda digital após commit com as permissões
comerciais, identidade de sessão real e recuperação/ativação operacionais,
inclusive Asaas somente conforme escopo aprovado, cron e webhook do bot.
O envio externo legada precisa ser drenado antes da troca; a barreira SQL
não cancela mensagens HTTP em andamento. Não há configuração real,
credenciais nem publicação nesta fase.
