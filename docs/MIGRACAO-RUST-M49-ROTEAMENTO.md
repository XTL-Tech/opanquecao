# M49 — Roteamento nativo de integrações (homologação)

O pacote integrado usava o adaptador JS para o console Asaas e o webhook/setup Telegram, mesmo com os módulos Rust presentes. Quando os flags já existentes `XTL_ASAAS_CONSOLE_NATIVE_SANDBOX` ou `XTL_TELEGRAM_CALLBACK_SANDBOX` forem habilitados em ambiente isolado, o adaptador agora entrega a requisição ao Worker Rust, sem fallback para JS em caso de erro. Os flags continuam desligados na configuração distribuída. Mantidos os limites do corpo, verificação de origem, método, parâmetros duplicados e autorização interna do Rust. Para Telegram, só há despacho do setup exato e POST sem query; rotas setoriais/cron legado não podem ser acionadas por esse modo. O guard de acesso HML continua externo e não é removido.

Evidência local: teste de roteamento falhou antes da mudança (401 do caminho legado); depois passou com o retorno nativo simulado, inclusive ausência de fallback, origem errada e rota setorial recusada. Testes do guard e suite npm também passaram. CI completo e execução do pacote integrado ainda são necessários.

## Lacunas e gates da troca

- Console e callbacks migrados não significam que pagamentos/Telegram estão configurados no ambiente real. Nenhum envio ou cobrança real autorizado neste marco. O modo setorial legado não é habilitado por este patch.
- O guard HML exige acesso protegido inclusive para APIs, por isso um webhook externo não foi homologado. O desenho de produção deve separar rotas autenticadas de cliente/equipe dos webhooks oficiais com validação de segredo, grupo e destino, sem desproteger HML.
- Antes de retirar adaptadores JS, comparar os fluxos efetivos habilitados no legado, inclusive comandos administrativos do Telegram, lote sintético, cupom comercial, comandas/manuais e limpeza de mensagens do próprio bot. Não tratar funcionalidade descontinuada como requisito ativo sem confirmação.
- HML necessita artefato novo, origens oficiais, credenciais exclusivas e privilégio mínimo por operação, verificação positiva de acesso, teste sintético ponta a ponta, medição com rede e aparelho limitado, ensaio de recuperação e aprovação específica.
- Nenhuma alteração na produção, DNS, Vercel, credenciais, banco remoto ou serviços durante esta etapa.
