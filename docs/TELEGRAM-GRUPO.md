# Operação pelo Telegram

O bot do Panquecão deve ser simples para quem nunca usou o sistema. Use português cotidiano, botões com ações claras, uma pergunta por vez, datas brasileiras e dinheiro em reais. Evite pedir códigos internos, JSON ou comandos com parâmetros. Reaproveite a mensagem em vez de encher o grupo. Sempre mostre o resumo antes de salvar mudanças no fluxo guiado.

## Para usar

1. Envie /menu ou /painel no grupo da loja.
2. Escolha a área e toque no que deseja fazer.
3. Quando aparecer uma pergunta, toque em uma opção ou use Responder na mensagem do bot. O grupo consegue ver as respostas.
4. Confira os dados antes de confirmar. Cancelar descarta o rascunho. O tempo para cada etapa é de dez minutos.

Use /limpar como resposta a uma mensagem deste bot para apagar apenas aquela mensagem, quando o Telegram permitir. A limpeza pelo painel do titular usa apenas identificadores registrados pelo bot. Nunca deduza o número de uma mensagem pelo número anterior.

## Validação

Execute node tests/telegram-guide.cjs, node tests/telegram-panel.cjs e node tests/telegram-approval.cjs. Verifique que o botão de outra pessoa não confirma a alteração e que repetir a confirmação não grava de novo.

## Operação do dia

Abra /menu. Se uma tela antiga não tiver os atalhos, abra um menu novo.

- **Novo pedido** reúne retirada, entrega e consumo em mesa aberta. Escolha o produto, o tamanho e a quantidade. Use Adicionar produto para continuar ou Retirar último item para corrigir a cesta. Confira o total antes de confirmar. A criação deixa o pedido aguardando aceite.
- **Em aberto** permite consultar itens e informar o frete antes de aceitar. Para Parobé e Sapiranga, confira o Pix antes do preparo.
- **Cozinha** mostra os pedidos aceitos e em preparo. **Entregas** reúne os que estão prontos para sair e os que já saíram.
- **Mesas** permite abrir a comanda, adicionar consumo e resolver cada pendência. Quando todos os pedidos válidos estiverem concluídos e pagos, aparece Fechar comanda.
- **Falta receber** permite registrar um pagamento que você já conferiu. O bot não transfere dinheiro.
- **Contas a pagar** lista as despesas operacionais pendentes. Obrigações financeiras de empréstimos e fornecedores ficam em Tesouraria.
- **Resumo do dia** mostra entradas, despesas, compras e perdas separadamente. Os registros de compras e despesas podem se sobrepor.
- **Abrir e fechar loja** permite pausar pedidos, abrir por um período ou voltar ao horário normal quando o site usa a agenda integrada.

Ao receber um aviso de alteração concorrente, reabra o pedido e confira os dados. Se o envio de uma confirmação falhar, consulte a fila antes de repetir a venda.

O teste local adicional é node tests/telegram-sales.cjs. O cenário usa banco e mensagens simulados.

## Rotinas dos nove grupos

O modo diário é opcional. /rotina abre as três tarefas do dia em cada grupo. A confirmação registra o funcionário e a data em São Paulo. Uma tarefa concluída não movimenta caixa nem altera pedidos. O botão Atualizar recupera a situação atual. A contagem acima de 45 minutos usa a criação do pedido e serve como aviso, não como prazo de entrega.

| Bot e rota | Grupo | Uso |
|---|---|---|
| Pedidos | pedidos | /menu mantém o atendimento existente. /rotina mostra pendências. |
| Pedidos | producao | /fila para iniciar e concluir preparo. Perfil kitchen. |
| Pedidos | logistica | /fila para assumir a entrega e concluir a própria rota. Perfil courier. |
| Gestão | gestao | Andamento dos setores, caixa, indicadores e horários. |
| Gestão | estoque | Estimativa de saldo, validade, compras e custos. |
| Gestão | financeiro | Caixa, despesas e tesouraria. |
| Gestão | equipe | Chegada e saída individual uma vez por dia. |
| Gestão | relacionamento | Consultar vencidos e assumir um retorno. Contato e resolução no painel. |
| Treinamento | treinamento | Exercício guiado fictício sem gravar pedidos ou movimentar caixa. |

### Ativação em ambiente isolado

1. Usar um banco Neon de teste com as migrações anteriores e aplicar neon/migrations/132_telegram_daily.sql em homologação. Conferir privilégios do papel de execução. Não usar dados de clientes. Executar node tests/telegram-daily.cjs e as demais suítes Telegram antes de registrar webhooks.
2. Usar grupos privados e bots de teste. Confirmar o ID atual dos supergrupos depois de migrações. Não copiar o ID da barra de endereços. Todos os membros conseguem ler as respostas. Conferir os participantes e remover acessos indevidos.
3. Preservar TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID e o segredo atual do webhook de Pedidos. Para Gestão e Treinamento definir TELEGRAM_GESTAO_BOT_TOKEN, TELEGRAM_GESTAO_WEBHOOK_SECRET, TELEGRAM_TREINAMENTO_BOT_TOKEN e TELEGRAM_TREINAMENTO_WEBHOOK_SECRET. Usar segredos exclusivos aleatórios com 32 a 256 caracteres alfanuméricos, hífen ou sublinhado. Para cada grupo adicional definir TELEGRAM_<GRUPO>_CHAT_ID usando a chave da tabela em maiúsculas sem acentos.
4. TELEGRAM_DAILY_USERS é um objeto JSON com uma chave por grupo. Exemplo parcial fictício `{"producao":{"123":"funcionario-1"},"logistica":{"456":"funcionario-2"}}`. Cada ID Telegram deve corresponder a um user_id ativo. Gestão, Estoque e Financeiro exigem manager ou admin. Pedidos e Relacionamento aceitam também attendant. Equipe e Treinamento exigem vínculo ativo. A lista restringe também o grupo principal quando o modo estiver ativo. As operações antigas do painel mantêm o usuário de serviço e os limites do modo Lite.
5. Definir TELEGRAM_DAILY_ENV igual a VERCEL_ENV (preview ou production) somente após conferir a configuração. Manter TELEGRAM_SECTORS_ENV ausente no modo de três bots. O menu original de Pedidos mantém as condições anteriores de ativação em produção.
6. Registrar apenas um webhook HTTPS por bot, usando secret_token e eventos message e callback_query. Pedidos usa /api/telegram-approval, Gestão usa /api/telegram-approval?bot=gestao e Treinamento usa /api/telegram-approval?bot=treinamento. Conferir getWebhookInfo, testar grupo trocado, funcionário inativo, Pix pendente, reenvio de confirmação e troca de turno.
7. Lembretes opcionais dependem de agendador externo autorizado. Exemplo de TELEGRAM_DAILY_SCHEDULE com horas locais de dois dígitos `{"estoque":["15","22"],"gestao":["16","23"]}`. Chamar GET /api/telegram-approval?daily=1 a cada hora com Authorization Bearer usando CRON_SECRET de pelo menos 32 caracteres. Um envio por grupo e hora. Verificar registros claimed antes de qualquer reenvio manual. O cron noturno existente continua separado. Não há envio automático a clientes.
8. Para reverter, suspender o agendador, desregistrar os dois webhooks adicionais e retirar TELEGRAM_DAILY_ENV na reimplantação. Isso restaura as permissões anteriores do grupo principal. Preservar o histórico.

### Limites do inventário

Cadastrar em daily_stock_base o ID textual do ingrediente, saldo no início de since_day, mínimo e validade. Em daily_recipe cadastrar quantidades na unidade base por produto e opção exatos. Registrar ajustes físicos em daily_stock_adjustment com motivo e responsável. A consulta recalcula o saldo com compras válidas e pedidos em preparo, prontos, em rota ou entregues. Produtos sem ficha, sabores e adicionais sem composição não geram baixa própria. Cancelamento após preparo exige ajuste de perda. Mudanças de ficha recalculam o período, portanto reconciliar e atualizar a base ao trocar a receita. O saldo é estimado e não bloqueia vendas.
