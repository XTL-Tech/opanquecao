# XTL Fiscal — controle mensal por CNPJ
Status: especificação proposta; sem emissão fiscal em produção.
Data: 2026-12-14.

## Regra de negócio
O atendente autenticado confirma o estabelecimento que efetivamente realiza a venda, antes de sua confirmação comercial. A escolha é restrita aos vendedores habilitados para aquela operação, conforme a estrutura empresarial e comercial validada pelo responsável e pelo contador. Não há alternância, escolha por saldo de limite, rateio artificial ou transferência de receita. Se houver apenas um vendedor efetivo, não há seleção entre CNPJs. Não associar pedidos históricos a um CNPJ sem evidência.

## Fluxo
1. Identificar vendedor efetivo e conferir correspondência com operação, estoque, recebimento e documento fiscal.
2. Registrar identificador do vendedor no pedido e, para consumo presencial, manter a mesma identidade fiscal na comanda.
3. Registrar atendente, data/hora e motivo auditável da confirmação; impedir troca silenciosa após confirmação. Corrigir divergências mediante procedimento fiscal apropriado.
4. Emitir somente após habilitação fiscal, parametrização contábil e homologação por estabelecimento, no momento exigido pela legislação. Mostrar estado real da SEFAZ.
5. Entregar documento autorizado ao cliente por acesso privado. CPF informado para fidelidade não é automaticamente autorização de inclusão na nota; observar base legal, necessidade e segurança do tratamento.
6. Nunca contabilizar solicitação, nota rejeitada, ambiente de homologação ou cupom operacional como nota autorizada.

## Painel mensal
Filtro por mês em America/Sao_Paulo, mês corrente por padrão. Por CNPJ:
- Quantidade e valor de documentos autorizados de produção no período, usando data de emissão fiscal e valor do XML autorizado.
- Cancelamentos efetivamente autorizados, separados do valor bruto emitido; apurar valor líquido com regra contábil explícita e rastrear ajustes de períodos anteriores.
- Faturamento bruto comercial atribuído ao vendedor efetivo, incluindo vendas sem nota e vendas de outros canais conciliadas. Não usar o escopo dos relatórios gerenciais nem apenas os valores emitidos para apuração fiscal.
- Solicitações pendentes, rejeitadas e divergências, separadas dos totais autorizados.
- Acumulado anual e alertas de conformidade para gestão, sem recomendar outro CNPJ para uma venda.
- Se não houver fonte fiscal conciliada, mostrar "Não configurado" ou "Dados incompletos", jamais simular R$ 0 como faturamento real.
Totais consolidados apenas para acompanhamento, não como limite tributário conjunto.

## Segurança e limites
Permissões por estabelecimento e função, credenciais isoladas por emissor, trilha imutável de auditoria, segredos somente em ambiente seguro, idempotência, XML/protocolo vinculados ao documento, tratamento de rejeição e contingência, e nenhum envio de CPF completo a grupos do Telegram.
O módulo existente em lib/annual-ranking-fiscal.js registra solicitações fiscais, mas não é um emissor. A especificação não habilita emissão nem muda dados históricos.

## Gate de ativação
- Confirmação contábil da estrutura real das duas atividades e do vínculo de cada operação com seu vendedor; caso sejam um único negócio, validar a formalização adequada antes da implantação.
- CNPJs, inscrições estaduais, CNAEs, modalidade documental, habilitação, configuração tributária e credenciais verificadas individualmente.
- Validar regras vigentes, inclusive alterações do MEI previstas para 2027, e tratamento dos PanqueCoins.
- Testes isolados de autorização, rejeição, cancelamento, duplicidade, conciliação, controle de acesso e mudança de período.
- Aprovação explícita para produção.

Referências oficiais para validação: LC 123/2006; Resolução CGSN 140/2018 e alterações (https://normas.receita.fazenda.gov.br/sijut2consulta/link.action?idAto=92278); Receita Estadual RS, Nota Fiscal Fácil (https://receita.fazenda.rs.gov.br/servicos-a-empresas/servicos?servico=1972).
