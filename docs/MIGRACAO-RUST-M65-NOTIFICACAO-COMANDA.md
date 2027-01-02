# M65 — confirmação exata da comanda

Para o modo comercial descartável que reproduz pré-pedidos e comanda CPF,
a comanda gravada deve notificar o próprio pedido, nunca o mais antigo da
fila. A nova função SQL reivindica o UUID solicitante se estiver pendente,
com origem site e aguardando aceite; não aceita pré-pedido, UUID ausente,
notificação já reivindicada ou finalizada. Concessão apenas ao perfil
notificador. O plano mínimo Telegram inclui esta definição; não aplica DDL
automaticamente em nenhuma base.

O Worker compartilha a execução segura de notificação exata com os
pré-pedidos: reivindica sob a barreira e **confirma a transação antes do
envio**. A confirmação do Telegram é registrada em nova transação válida.
A comanda digital já registrada retorna 201 mesmo quando o envio exige
reconciliação; não declara mensagem confirmada sem recibo. Repetição retorna
200, sem novo envio. Pré-pedido continua exigindo confirmação para retornar
201. Provider e credenciais são exclusivamente sintéticos no ensaio;
nenhum envio ocorre em produção ou homologação real.

No PostgreSQL descartável do CI, outra ordem pendente permanece intocada,
a comanda tem recibo próprio, resposta ambígua não se repete e o retorno da
barreira preserva o registro. O ensaio PGlite com a estrutura vazia real
verifica a concessão, UUID exato e não reenvio, além dos testes anteriores
de caixa, gestão e recuperação.

## Condições restantes para ativação

| Área | Estado demonstrado | Evidência necessária antes do corte |
| --- | --- | --- |
| Site e checkout | Candidato público identificado, 369 arquivos; modalidades de negócio e proteção testadas no Worker descartável | Publicar versão protegida com configuração HML equivalente, validar UI/fluxos em navegador móvel e comparar desempenho real |
| Conta e gestão | Sessões simuladas, regras e funções de menor privilégio | Autenticação real de titular/funcionário/cliente em HML, sem usar dados reais de clientes ou enviar códigos sem autorização |
| Banco e recuperação | Metadados da estrutura real reproduzidos vazios, ensaio SQL e restore sintético | Roles reais de cada serviço, ACL negativa, backup e recuperação no serviço Neon, inventário e compatibilidade das alterações legadas |
| Telegram e caixa | Recibo e fluxo de confirmação simulados; resumo da Vercel verificado | Bot/grupo de teste autorizado, associação real de operador, cron/alertas, conciliação e drenagem antes de alternar webhook |
| Roteamento e corte | Barreira SQL, concorrência e retorno comprovados em teste | Configuração comercial completa, rotas e segredos segregados, encerramento do escritor legado, plano de reversão e aprovação em janela segura |
| Asaas | Sandbox legado habilitado; funções de teste não equivalem a cobrança real | Preservar comportamento acordado e homologar sandbox sem cobranças; integração definitiva conforme autorização própria |

O modo comercial continua bloqueado no pacote distribuído; ativação não é
consequência automática de CI verde. A versão anterior permanece em serviço.
Não se pede autorização para enviar OTP repetidamente; aguarda-se a decisão
específica do titular para a etapa de login real.
