# Operação pelo Telegram

O bot do Panquecão deve ser simples para quem nunca usou o sistema. Use português cotidiano, botões com ações claras, uma pergunta por vez, datas brasileiras e dinheiro em reais. Evite pedir códigos internos, JSON ou comandos com parâmetros. Reaproveite a mensagem em vez de encher o grupo. Sempre mostre o resumo antes de salvar mudanças no fluxo guiado.

## Para usar

1. Abra o painel fixado ou envie /rotina no grupo do setor. No atendimento, /menu também abre os pedidos.
2. Escolha a área e toque no que deseja fazer.
3. Quando aparecer uma pergunta, toque em uma opção ou use Responder na mensagem do bot. O grupo consegue ver as respostas.
4. Confira os dados antes de confirmar. Cancelar descarta o rascunho. O tempo para cada etapa é de dez minutos.

Fora do modo setorial, use /limpar como resposta a uma mensagem deste bot para apagar apenas aquela mensagem, quando o Telegram permitir. A limpeza pelo painel do titular usa apenas identificadores registrados pelo bot. Nunca deduza o número de uma mensagem pelo número anterior.

## Validação

Execute node tests/telegram-guide.cjs, node tests/telegram-panel.cjs e node tests/telegram-approval.cjs. Verifique que o botão de outra pessoa não confirma a alteração e que repetir a confirmação não grava de novo.

## Operação do dia

No modo setorial, entre no grupo responsável. O menu completo continua disponível na configuração de grupo único. Os dois modos exigem funcionário ativo com vínculo individual. Administrar o grupo no Telegram não concede permissão de caixa.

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

O modo diário é opcional. /rotina abre as três tarefas do dia em cada grupo. A confirmação registra o funcionário e a data em São Paulo. Uma tarefa concluída não movimenta caixa nem altera pedidos. O botão Atualizar recupera a situação atual. O alerta de 45 minutos conta o tempo desde a criação do pedido.

| Bot e rota | Grupo | Uso |
|---|---|---|
| Pedidos | pedidos | Vendas, frete e confirmação de recebimento. Despesas e caixa em Financeiro. |
| Pedidos | producao | /fila para iniciar e concluir preparo. Perfil kitchen. |
| Pedidos | logistica | /fila para assumir a entrega e concluir a própria rota. Perfil courier. Ver endereço mostra o destino apenas para quem assumiu a entrega e enquanto ela estiver em rota. |
| Gestão | gestao | Pendências, caixa, resumo noturno e horários. Indicadores conforme o modo Lite. |
| Gestão | estoque | Estimativa de saldo, validade, compras e custos. |
| Gestão | financeiro | Caixa, despesas e tesouraria. |
| Gestão | equipe | Chegada e saída individual uma vez por dia. |
| Gestão | relacionamento | Consultar vencidos e assumir um retorno. Contato e resolução no painel. |
| Treinamento | treinamento | Exercício guiado fictício sem gravar pedidos ou movimentar caixa. |

### Do pedido ao pós-venda

1. Em Pedidos, o atendente pode lançar uma venda guiada e aceitar pedidos do site pela mensagem original. A gestão define o frete antes do aceite e pode recusar ou registrar o recebimento. Uma confirmação de pagamento ou recusa iniciada no cartão vale por dez minutos e exige o mesmo operador, mensagem, etapa e valor.
2. Produção abre a fila com perfil kitchen. Parobé e Sapiranga exigem Pix antes do preparo. A cozinha vê os itens e observações sem campos de contato ou preço. Evite dados pessoais nas observações.
3. Marcar pronto libera a fila de Logística para entrega ou a conclusão no atendimento para retirada e mesa. Só o entregador que assumiu a rota pode consultar o endereço e confirmar a entrega pelo grupo.
4. Relacionamento assume os retornos vencidos. A gestão confere pedidos concluídos sem baixa, atrasos e rotinas em **Pendências dos setores**. As tarefas de Treinamento usam pedidos fictícios.

### Ativação em ambiente isolado

1. Usar um banco Neon de teste com as migrações anteriores e aplicar as migrações 132 e 133. A 133 desativa o gerente de serviço preservando o histórico. A conta de execução precisa acessar as tabelas e visões de operação. Conferir privilégios do papel de execução. Não usar dados de clientes. Executar `node tests/telegram-critical.cjs`, as demais suítes Telegram e `tests/telegram-hml.sql` somente no banco de teste. O cenário SQL reverte as linhas criadas. Conferir o resultado antes de registrar webhooks.
2. Usar grupos privados e bots de teste. Confirmar o ID atual dos supergrupos depois de migrações. Não copiar o ID da barra de endereços. Todos os membros conseguem ler as respostas. Conferir os participantes e remover acessos indevidos.
3. Preservar TELEGRAM_BOT_TOKEN, TELEGRAM_CHAT_ID e o segredo atual do webhook de Pedidos. Para Gestão e Treinamento definir TELEGRAM_GESTAO_BOT_TOKEN, TELEGRAM_GESTAO_WEBHOOK_SECRET, TELEGRAM_TREINAMENTO_BOT_TOKEN e TELEGRAM_TREINAMENTO_WEBHOOK_SECRET. Usar segredos exclusivos aleatórios com 32 a 256 caracteres alfanuméricos, hífen ou sublinhado. Para cada grupo adicional definir TELEGRAM_<GRUPO>_CHAT_ID usando a chave da tabela em maiúsculas sem acentos.
4. TELEGRAM_DAILY_USERS é um objeto JSON com uma chave por grupo. Exemplo parcial fictício `{"producao":{"123":"funcionario-1"},"logistica":{"456":"funcionario-2"}}`. Cada ID Telegram deve corresponder a um user_id ativo. Gestão, Estoque e Financeiro exigem manager ou admin. Pedidos e Relacionamento aceitam também attendant. Equipe e Treinamento exigem vínculo ativo. A lista restringe também o grupo principal quando o modo estiver ativo. O mesmo funcionário só pode ter um vínculo por grupo. Manter um gerente em Pedidos para tratar pagamentos. No grupo único, conferir TELEGRAM_APPROVAL_USERS ou o pareamento individual antes da mudança.
5. Definir TELEGRAM_DAILY_ENV igual a VERCEL_ENV (preview ou production) somente após conferir a configuração. Produção e Logística compartilham o webhook de Pedidos. O menu original de Pedidos mantém as condições anteriores de ativação em produção.
6. Registrar apenas um webhook HTTPS por bot, usando secret_token e eventos message e callback_query. Pedidos usa /api/telegram-approval, Gestão usa /api/telegram-approval?bot=gestao e Treinamento usa /api/telegram-approval?bot=treinamento. Conferir getWebhookInfo, testar grupo trocado, funcionário inativo, Pix pendente, reenvio de confirmação e troca de turno.
7. Usar `GET /api/telegram-approval?check=1` com Authorization Bearer e CRON_SECRET de pelo menos 32 caracteres antes e depois do registro. A consulta verifica banco, identidade dos bots, URL, grupos, perfil dos operadores e direito de fixar. Retorna 503 em caso de pendência. Não envia mensagens nem modifica webhooks. Antes de trocar qualquer destino, conferir a integração existente. Testar o segredo de entrada com um evento real de homologação.
8. O título dos grupos deve conter o nome do setor. No preview usar VERCEL_URL como host e informar os nomes sem @ dos bots de teste em TELEGRAM_PREVIEW_PEDIDOS_USERNAME, TELEGRAM_PREVIEW_GESTAO_USERNAME e TELEGRAM_PREVIEW_TREINAMENTO_USERNAME. Nunca redirecionar bots em operação para o preview.
9. Para voltar ao grupo único, interromper chamadas agendadas setoriais, retirar TELEGRAM_DAILY_ENV e TELEGRAM_BOARDS_ENABLED e preservar o histórico e o webhook principal. Revisar separadamente os dois webhooks adicionais. Manter desativado o acesso compartilhado.

### Painel e recuperação

- Com TELEGRAM_BOARDS_ENABLED=true, a gestão vinculada abre /rotina e confirma **Fixar painel do setor**. Em Produção e Logística, o gerente pode fixar o resumo. O uso da fila exige o perfil operacional correto. O bot reutiliza a mensagem registrada. **Abrir meu painel** abre outra mensagem de trabalho visível para o grupo.
- As filas consultam o mesmo banco. Ações setoriais, /rotina e agendamentos atualizam os resumos fixados quando os números mudam. Alterações externas aparecem na próxima atualização. Falhas na edição passam para nova tentativa na mesma mensagem e não desfazem pedidos. Se alguém apagar o painel, repita a fixação após a detecção da falha.
- O agendamento noturno existente chama a rotina diária e envia o relatório à Gestão no modo setorial. Para outros horários, use TELEGRAM_DAILY_SCHEDULE com horas locais de dois dígitos, por exemplo `{"estoque":["15","22"],"gestao":["16","23"]}`. Chame `GET /api/telegram-approval?daily=1` com a mesma autorização nos horários escolhidos. Nenhum agendador adicional foi criado.
- Cada lembrete é reservado por dia, grupo e hora. Se a preparação falhar ou houver recusa explícita, uma chamada dentro da mesma hora pode repetir após a espera indicada, com até três tentativas. Em caso de resposta ambígua ou reserva abandonada, confira o grupo. A rotina marca o envio como `uncertain` e evita repetições automáticas. O sistema descarta atualizações com o mesmo update_id por bot por 48 horas e o agendamento remove os identificadores antigos.
- Na falta de confirmação, consulte a fila e o histórico antes de repetir a venda. Não há envio automático a clientes.

### Limites do inventário

Cadastrar em daily_stock_base o ID textual do ingrediente, saldo no início de since_day, mínimo e validade. Em daily_recipe cadastrar quantidades na unidade base por produto e opção exatos. Registrar ajustes físicos em daily_stock_adjustment com motivo e responsável. A consulta recalcula o saldo com compras válidas e pedidos em preparo, prontos, em rota ou entregues. Produtos sem ficha, sabores e adicionais sem composição não geram baixa própria. Cancelamento após preparo exige ajuste de perda. Mudanças de ficha recalculam o período, portanto reconciliar e atualizar a base ao trocar a receita. O saldo é estimado e não bloqueia vendas.
