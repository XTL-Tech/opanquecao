# M66 — qualificação isolada da conta do cliente

A versão M65 foi instalada somente na homologação protegida e o fluxo administrativo
foi validado com o provedor de identidade real e um pedido fictício. Não se altera
a produção neste marco. O ambiente de contas do cliente usa um terceiro modo
explícito, mutuamente exclusivo com o checkout convidado e com o painel de equipe.

- A URL pública, o banco de dados, a credencial de conta com execução restrita,
  o host de identidade da equipe e o host de identidade do cliente precisam
  corresponder à homologação. Provedores de identidade jamais coincidem.
- Qualquer tentativa de ativar outras integrações permanece negada: pedidos,
  painel, Telegram, cobrança e tarefas agendadas ficam desabilitados.
- Apenas o e-mail autorizado para esta homologação pode pedir código, validar
  código ou usar uma sessão; dados de clientes reais não são copiados.
- O Turnstile real permanece obrigatório; a política de conteúdo só libera seu
  domínio na página específica de conta, não no painel ou no cardápio.
- A configuração compacta rejeita a ativação simultânea dos três modos.
- O ambiente real ainda precisa ser configurado e testado com o provedor do
  cliente isolado, o código de acesso autorizado e dados sintéticos. Este
  commit não ativa a conta em produção nem autoriza mais envios.

O próximo resultado exigido é login real, perfil e endereços, histórico restrito,
saída de sessão e negativa de acesso à equipe com a sessão de cliente.
