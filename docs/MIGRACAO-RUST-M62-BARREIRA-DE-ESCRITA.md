# M62 — barreira de escrita e retorno

Proposta de preparação do corte: nenhum comando executado no banco real.
O instalador é explícito e separado da criação das funções. Não concede
credenciais nem altera privilégios existentes.

- As cinco tabelas críticas do fluxo de pedidos, eventos, fila, recibos
  Telegram e fechamento diário recebem um gatilho por instrução SQL.
- A identidade é o login PostgreSQL (session_user), inclusive quando uma
  função SECURITY DEFINER altera uma tabela. Não se confia em uma flag do
  navegador, cabeçalho de requisição ou current_user da função.
- A transação de escrita mantém o registro de controle bloqueado em modo
  compartilhado. A troca do operador aguarda a saída dessas transações.
  Modos permitidos: legado -> pausado -> Rust e a sequência inversa.
  Revisão desatualizada, salto direto e gatilho ausente/desativado recusados.
- Ensaio PGlite local: somente o escritor ativo pode inserir, ninguém
  escreve na pausa, retorno não apaga registros e identificadores repetidos
  não criam nova linha. Teste PostgreSQL no CI verifica concorrência nos
  dois sentidos e escrita através de função com privilégios do definidor.

## Limites do corte

A barreira protege apenas as cinco tabelas especificadas e logins comuns;
administradores do banco permanecem capazes de gerir a configuração.
Não é uma barreira para todos os fluxos financeiros, cadastros ou serviços;
eles precisam parar/transferir suas rotas e permissões na mesma janela.

No código legado, /api/whatsapp-intent registra primeiro no banco e depois
chama Telegram fora da transação; portanto, bloquear SQL não garante que
um envio externo já iniciado terminou. Antes da troca de webhook/cron,
fechar entrada de pedidos, drenar as chamadas legadas e conferir os
recibos/estados pendentes e incertos sem reenviar automaticamente. O
fingerprint legado e o Rust são diferentes; uma repetição de UUID antigo
deve ser reconhecida ou devolvida como conflito, nunca gerar novo pedido.
A barreira não prova o backup/retorno no Neon nem autoriza implantação.

Antes de aplicar ao servidor, confirmar qual login legado está efetivamente
em uso, provisionar os logins Rust restritos, validar as permissões negativas,
testar as integrações no ambiente apropriado, escolher janela de manutenção
e obter autorização para o corte. Não instalar a barreira no horário de
atendimento: instalação de gatilhos é DDL e pode bloquear transações.
