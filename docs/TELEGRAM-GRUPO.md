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

