# Qualificação para o corte definitivo — 2027-01-01

A migração deve substituir o serviço em produção sem transformar o ambiente de demonstração em produção. O Worker de homologação é deliberadamente protegido, usa dados fictícios e não pode originar cobranças ou mensagens reais. Não remover esses controles para acelerar o corte.

| Fluxo | Evidência atual | Qualificação ainda exigida |
|---|---|---|
| Catálogo, busca, carrinho e visual | CI e navegador 360/1366; catálogo 12 categorias/82 itens | Comparar versão final, dispositivos, rede lenta e acessibilidade |
| Pedido de retirada | M52: navegador do titular, registro PostgreSQL real de R$ 25 no banco isolado; tentativa inválida recusada | Reteste com versão candidata e recuperação |
| Gestão e caixa | SQL HML restrito: transições, concorrência e pagamento/caixa reconstituídos, revertidos | Login real, permissões por perfil, clique a clique, histórico, fechamento |
| Entrega e Pix antecipado | Ensaio HML revertido: frete obrigatório, Pix antes do preparo, despacho antes da entrega, total R$ 60 | Conta real de homologação, rastreio, mapa, falhas, recuperação |
| Cliente / sessão | CI com provedor isolado | Autenticação real de homologação, recuperação, histórico, endereços e revogação |
| Telegram / cobrança | CI com provedor simulado, outbox e regras de idempotência | Destinos de teste autorizados, sem contatos/cobranças reais |
| Caixa noturno | SQL e CI agregados isolados | Relógio 23h, execução real, exclusão de duplicatas e reconciliação de pagamentos tardios |
| Infraestrutura | Worker HML publicado; domínio público atual isolado | Candidato de produção distinto, não HML; compatibilidade sem guard HML; segredos separados, planos gratuitos, domínio/origens certificados |
| Dados e recuperação | Snapshot HML, migrações ensaiadas | Backup do ambiente real, restauração comprovada, sincronização de pedidos, rollback e janela de corte |

**Gate de custo:** conferir orçamento de bindings e recursos do Worker Free. O ambiente de produção não pode simplesmente ativar todas as dezenas de credenciais/flags herdadas da fase de qualificação. Definir contrato versionado de configuração e agrupar credenciais somente por fronteiras de responsabilidade e privilégio comprovadas. Não elevar privilégios ou ativar plano pago por conveniência.

Antes do corte: comparar baseline público e candidato; validar dados, integrações, erros, desempenho e recuperação por fluxo. Manter o serviço atual disponível, preservar histórico e filas, combinar janela, reconciliação e rollback explícitos. Solicitar autorização específica do titular quando todos os gates passarem. O objetivo não é declarar 100% pela quantidade de testes, mas comprovar o comportamento que a loja utiliza.
