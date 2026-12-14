# XTL Food — compras, custos e tesouraria
Status: especificação de escopo; implementação e homologação por etapas.

## Dimensões
Cada lançamento identifica o CNPJ efetivamente responsável, data de competência, data de vencimento, data de pagamento/recebimento, valor em centavos, origem, documento e operador. Não presumir atribuição de passivos históricos. Consolidação gerencial não altera titularidade jurídica.

## Compras e insumos
Registrar fornecedor, produto, unidade, quantidade, custo total e documento. Converter massa em gramas, líquido em mililitros e unidades em inteiros. Exibir custos de referência 100/500/1000 g ou ml, ou por unidade, preservando a razão exata de custo/quantidade. Não confundir compras com consumo. Ficha técnica futura usa custo médio ponderado do estoque efetivo, rendimento, perdas e embalagem. CMV = estoque inicial + entradas - estoque final, com ajustes de perdas segregados, sem contabilização em duplicidade.

## Custos, despesas e perdas
Funcionários e encargos, extras, água, energia, aluguel, gás, internet, limpeza, manutenção, entregas, marketing, tributos, tarifas Asaas, equipamentos e outros. Investimentos em ativos, principal de dívidas e retiradas não são despesas operacionais. Distinguir competência e fluxo de caixa. Perdas (deterioração, dano, furto, desperdício) avaliadas pelo custo, com quantidade e motivo; receita potencial de vendas perdidas é indicador separado, nunca saída de caixa ou despesa. Correções e baixas auditáveis.

## Tesouraria e endividamento
- Contas a pagar/receber: credor/devedor, documento, CNPJ, categoria, saldo inicial, vencimento, parcelas, juros, multas, descontos, pagamentos e recebimentos parciais, saldo em aberto, renegociação e conciliação.
- Empréstimos: instituição, contrato, principal, data de liberação, taxa/CET quando disponível, cronograma de amortização, juros, tarifas, IOF quando aplicável, garantias e saldo devedor. Entrada do principal é financiamento, não receita. Amortização do principal reduz passivo, não despesa; juros e encargos são custos financeiros. Não inventar encargos nem oferecer contratação automática.
- Créditos a receber: recebíveis Asaas, vendas a prazo, adiantamentos recuperáveis, valores a receber de terceiros. Diferenciar confirmado, disponível, vencido, recebido e incerto. Créditos promocionais PanqueCoins são obrigações de benefícios, não caixa. Limite de crédito não utilizado não é dinheiro disponível.
- Aportes dos titulares e retiradas registrados separadamente; transferência entre contas da mesma empresa não é receita/despesa. Movimentos entre CNPJs distintos exigem fundamento e conciliação próprios, sem compensação artificial de faturamento.
- Capital de giro: saldo de caixa/banco conciliado, estoque, contas a receber, fornecedores, tributos, salários e demais obrigações de curto prazo. Indicadores: capital circulante líquido = ativo circulante - passivo circulante; necessidade operacional = estoque + contas a receber operacionais - contas a pagar operacionais; caixa projetado = saldo inicial + entradas previstas - saídas previstas, com cenários e horizonte de 7/30/60/90 dias. Evitar dupla contagem de recebíveis/depósitos e de parcelas/principal. Valores planejados não são transações realizadas.
- Painel de vencimentos e alertas; saldo devedor por contrato; projeção de caixa e déficit; separação de contas por CNPJ e acesso restrito a gestão.

## Gatilhos de implementação
Primeiro cadastro seguro de compras e custos, com testes e auditoria. Depois cadastro de obrigações e baixas parciais, conciliação bancária, cronogramas e projeções. DRE e fluxo de caixa só usam fontes conciliadas e classificação explícita; não calcular lucro a partir de compras totais ou ignorar dinheiro. Informar cobertura e lacunas. Não alterar registros históricos ou movimentar dinheiro automaticamente. Aprovação da gestão/contador antes de escrituração oficial.
