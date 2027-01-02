# M60 — Telegram e recuperação isolada

Fase C da qualificação estrutural, cumulativa com M59, sem aplicação automática
no banco de produção. O inventário privado contém somente metadados, não dados de
clientes, e não pertence ao repositório.

- Nove migrações ordenadas, seis tabelas novas e 22 funções para o bot.
- Seis perfis NOLOGIN de ensaio com operações específicas; duas concessões
  adicionais ao perfil de notificações. As funções internas permanecem privadas.
- Ensaio na estrutura vazia capturada do PostgreSQL: associação e revogação de
  operador, bloqueio de desconhecidos e recibos inexistentes, valor recebido de
  R$ 10,50, deduplicação do fechamento e comandos, resultado incerto sem reenvio,
  estado inicial silencioso e mudança de horário; nenhum envio externo.
- Backup físico sintético PGlite e recuperação em instância separada: dois pedidos,
  valores de caixa, estado incerto do fechamento e negação de leitura indevida
  preservados. Não equivale a recuperação Neon nem backup de dados reais.

## Antes do corte

Provar recuperação do ambiente de destino, permissões efetivas e configuração
de segredos sem expô-los. Conciliar pedidos ainda abertos, recibos e estado de
notificações/fechamento já existentes: não deduzir recibos a partir de IDs sem
evidência. Testar autenticação e integrações reais em homologação, validar o
comportamento de operadores associados e grupos autorizados. Manter a integração
Asaas de testes, QA e legados fora das concessões comerciais. Confirmar os fluxos
que faltam em produção, plano de reversão e janela de troca. Não modificar
webhooks, dados, DNS ou a aplicação em operação durante este ensaio.
