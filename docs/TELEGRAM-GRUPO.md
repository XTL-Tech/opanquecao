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
