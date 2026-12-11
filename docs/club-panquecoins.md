# Clube PanqueCoins — temporada informativa
- Conta autenticada e CPF vinculado: classificação automática privada. Avatar disponível para qualquer conta.
- 2026: compras elegíveis desde 01/01/2026 até 31/12/2026, sem prêmio. A temporada corrente é calculada no fuso America/Sao_Paulo; em 01/01/2027 o placar corrente consulta apenas 2027, sem apagar compras de 2026. Histórico recalculável, não instantâneo imutável.
- Três categorias: gasto em panquecas, compras distintas, visitas (comandas fechadas distintas). Pagos e concluídos, CPF vinculado, pedidos com vínculo de conta explícito ou cliente formalmente vinculado. Conflito de vínculos excluído. Estornos aprovados/processando/confirmados/incertos excluídos. Sem aproximação por telefone.
- Apelido aleatório e avatar só são exibidos a outros clientes autenticados mediante autorização revogável. Nome real, valores e CPF não aparecem. Nome público personalizado e página aberta pendentes de avaliação.
- 34 SVG locais: 12 cozinheiros, 12 cozinheiras, 10 estilos livres. Coleção inicial em estilo ilustrativo inspirado na marca, não artes finais homologadas.
- Flag PANQUECOINS_CLUB_ENABLED false por padrão; habilitar apenas após migration 112, teste SQL em banco descartável, revisão visual, verificação dos vínculos reais e homologação. Não ativar prêmio, cashback, resgate ou créditos.
- Sem migração automática do banco comercial. Não vincular cadastros presenciais por telefone/CPF parcial: chaves HMAC distintas. Reconciliar identidade presencial com evidência e autorização em missão própria.

## Rollout
Perfil e ranking têm flags separadas. A configuração do cliente verifica tabela protegida e permissões antes de expor o perfil, e função protegida antes de exibir o ranking. Em indisponibilidade, os recursos ficam ocultos sem bloquear o login. A fase de ranking exige comandas e estornos no banco comercial; não ativar por aproximação.

## Produção — vínculo de compra
O checkout envia apenas uma intenção booleana de associar à conta; o backend valida sessão, CPF e contato. Ranking usa exclusivamente orders.account_subject, nunca herança retroativa pelo cliente. Migration 114 cria dependências ausentes sem habilitar operações financeiras; 115 reforça o vínculo explícito. Visitas aguardam o fluxo de comanda autenticado pela equipe. A classificação informativa não significa que haja dados classificados.

## Visitas identificadas
Flag PANQUECOINS_PRESENTIAL_ENABLED separada. Usa o mesmo HMAC da conta, confirmação de identidade pelo atendente, sem inferência por telefone. Vínculo no momento de abrir comanda e inserir pedido; bloqueio transacional de comanda fechada, vínculo imutável e fechamento somente após liquidação/cancelamento. CPF não cadastrado segue atendimento manual sem ranking. Não atribui histórico nem garante titularidade do CPF por si só. Sem ativação financeira.
