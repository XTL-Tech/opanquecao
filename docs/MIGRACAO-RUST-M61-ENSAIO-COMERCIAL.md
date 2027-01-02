# M61 — caminho comercial em execução descartável

A configuração comercial não é autorização de produção. M61 conecta o caminho
de pedido e conta ao perfil de ensaio comercial, separado do sandbox. O perfil
só existe na compilação descartável de integração; a compilação distribuída
rejeita o perfil mesmo se todas as configurações forem fornecidas.

Perfil restrito ao domínio fictício checkout.example, banco local 127.0.0.1:55433,
mesmo banco de migrações de teste para os dois perfis de serviço distintos,
autenticação fictícia separada e integrações externas desligadas. Recibos
comerciais são exercitados com marca explícita `rehearsal: true`: não são vendas.
O perfil não modifica o sandbox ou o catálogo público do candidato.

Teste Workerd/PostgreSQL descartável: configuração, conta, pedido digital,
origem e desafio inválidos, loja fechada, confirmação de registro e repetição
idempotente, fila de notificação pendente com zero tentativas e rejeição de
mistura de configurações. A aprovação CI é necessária para qualificar esse
teste ponta a ponta; os testes Rust e a compilação WASM não o substituem.

Pendentes do lançamento: perfil de execução realmente comercial com credenciais
de serviço limitadas, autorização e cutover comprovados; paridade de modalidades
legadas, integrações (incluindo mensagens/fechamento), recuperação Neon,
conciliação dos pedidos/recibos existentes, teste real de autenticação.
Não há publicação de produção nesta etapa.
