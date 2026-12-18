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

## Grupos opcionais de Cozinha e Entregas

O grupo principal continua atendendo os pedidos, o caixa e a gestão. Os dois bots opcionais consultam a mesma fila operacional do painel quando o funcionário pede. Sem envio automático. Cada setor precisa de um bot exclusivo e um grupo privado só com a equipe autorizada. Todos os membros podem ler as mensagens, inclusive observações de preparo.

| Setor | Perfil ativo no backoffice | Caminho do webhook |
| --- | --- | --- |
| Cozinha | kitchen | /api/telegram-approval?sector=cozinha |
| Entregas | courier | /api/telegram-approval?sector=entregas |

1. Em homologação use banco Neon isolado, pedidos fictícios, bots e grupos de teste. Confirme o ambiente Vercel efetivo. Não compartilhe recursos com produção.
2. Para cada prefixo TELEGRAM_COZINHA_ e TELEGRAM_ENTREGAS_ configure BOT_TOKEN, CHAT_ID negativo, WEBHOOK_SECRET aleatório exclusivo de 32 a 256 caracteres alfanuméricos, hífen ou sublinhado, e USERS com um objeto JSON que associa o ID Telegram de cada pessoa ao user_id do funcionário. Use contas individuais. Guarde os valores no gerenciador de segredos. O backoffice Neon precisa estar habilitado.
3. Defina TELEGRAM_SECTORS_ENV igual ao VERCEL_ENV do destino (preview ou production). Ausente ou divergente desativa os setores. Uma implantação de produção de outro projeto também pode usar production. Confira o projeto e o banco antes de habilitar.
4. Registre cada webhook no domínio HTTPS do ambiente com seu secret_token e atualizações message e callback_query. Mantenha intacto o webhook principal. Confira getWebhookInfo e eventuais erros de autenticação da implantação.
5. Use /fila ou /menu no grupo certo. Toque no pedido, confira o resumo e confirme a próxima etapa. Cada operador deve abrir a própria fila. Atualize para consultar mudanças. São oito registros por página, até os 80 mais antigos disponíveis. Para ver endereço e contato use o painel restrito.
6. Valide o ciclo com dois funcionários e pedidos fictícios. Teste grupo trocado, usuário revogado, botão de outra pessoa, duplo clique, disputa pela entrega e Pix pendente em Parobé e Sapiranga. Confira no banco de teste que apenas o entregador vinculado consegue concluir pelo bot e que a baixa ocorre uma vez. Se faltar confirmação, consulte a fila antes de repetir.
7. Para desativar, remova TELEGRAM_SECTORS_ENV, reimplante e desregistre somente os dois webhooks setoriais. Em caso de perda de acesso, revogue o funcionário no backoffice e remova-o do grupo e do mapa USERS.

O teste local node tests/telegram-sectors.cjs simula o Telegram e o banco. O controle de frete e Pix nas transições de cozinha e entregas também se aplica ao painel operacional. A devolução ao atendente permanece disponível para corrigir pendências.
