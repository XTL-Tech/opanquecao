# M3 — contratos e consumidores legados

Inventário estático da main `f4fe6d6f96deb9b0e1d68b3daaf560a289aeb32d`,
conferida em 24/12/2026; o código legado da branch de migração mantém
os mesmos consumidores. Isso não identifica por si só o deployment
efetivo na Vercel nem clientes externos. Não é autorização para remover
rotas ou habilitar integrações.

| Consumidor/rota | Comportamento legado observado | Pendência na candidata Rust |
|---|---|---|
| `cart.mjs` → /api/order-config, /api/whatsapp-intent | Configuração e confirmação do checkout; rota digital em uso pelo frontend | Ativar somente após teste protegido com DB e identidade reais |
| /api/order | Handler de checkout anterior; retorna 410 quando digital habilitado. Nenhuma chamada direta no frontend versionado encontrada | Verificar consumidores externos, preservar bloqueio 410 se comprovadamente descontinuado; não reativar caminho paralelo |
| `backoffice/app.js` → /api/backoffice | Painel e fila, cadastro/cardápio, operações, mapa, comandas, pós-venda, relatórios, despesas, tesouraria, publicidade, contas e histórico | Rota ausente no roteador normal; portar controle de acesso e contratos por operação antes de liberar o painel |
| `anuncios/tv.js` → /api/backoffice?action=ad_playlist | Playlist solicitada sem credenciais | Contrato público específico, separado das operações internas |
| `lib/telegram-panel.js` → dispatch do painel | Operações da equipe e permissões setoriais, inclusive horários, caixa e pedidos | Adaptador de comandos e mapeamento de atores; teste de segregação de setores |
| `backoffice/telegram.js`, `lib/telegram-pairing.js`, `lib/telegram-check.js` → /api/telegram-approval | Configuração autenticada, pareamento, validação do webhook e diagnóstico | Não alterar webhooks ou grupos durante HML; validar fluxo com destino descartável e autorização separada |
| /api/telegram-approval?daily=1 | GET autorizado por segredo, ambiente compatível; lembretes, revisão de respostas incertas e atualização dos quadros | Rotina isolada, sem disparos reais; preservar idempotência, revisão e segregação |
| /api/telegram-approval GET | Cron Vercel versionado às 03:00 UTC (meia-noite em São Paulo), fechamento e lembretes | Uma autoridade de agendamento somente; não duplicar frente ao legado |
| /api/telegram-approval POST | Webhooks de aprovação/bots setoriais; `sector` legado bloqueado | Rota ausente no Worker normal; validar remetente, origem, dados do pedido e reenvio |
| `backoffice/app.js` → /api/asaas-sandbox | Histórico, status, diagnóstico, checkout sandbox e reconciliação admin | Módulo Rust só compilado no fixture de QA; falta roteamento/autorização da operação real |
| /api/asaas-sandbox-webhook | Webhook sandbox | Validar identidade e estado em HML; sem pagamento ou baixa de produção |
| /api/customer-account, /api/catalog, /api/store-status, /api/order-config, /api/delivery-status, /api/health/supabase | Conta, leitura, horário, parâmetros, rastreio e saúde | Rotas existentes na candidata; validação local não comprova Neon/Auth externos |

A abertura/fechamento da loja deve ser um evento de transição do estado
efetivo, incluindo pausa manual, meia-noite e feriados. O cron versionado
não comprova aviso em cada transição; é necessário levantar agendamento
externo e versão publicada antes de portar. Reservar atomicamente cada
transição, repetir apenas rejeições comprovadas, encaminhar respostas
incertas para revisão. Não duplicar notificações entre sistemas.

Sequência recomendada: (1) proteção HTTPS e identidades HML; (2) paridade
de painel somente leitura com papéis segregados; (3) comandos de
operação idempotentes e auditoria; (4) adaptadores Telegram e Asaas com
rotas reais protegidas, ensaios sem efeito externo; (5) agendadores e
reconciliação. O teste local injeta rotas QA; o artefato normal não deve
contê-las. Não descontinuar funcionalidades por inferência.

## Candidata verificada em 24/12/2026

Código d2e1fafd5a0ec3e0c7ab80d657911870cb418b6a: [Rust/WASM](https://github.com/XTL-Tech/opanquecao/actions/runs/51643988902) e [QA isolado](https://github.com/XTL-Tech/opanquecao/actions/runs/51643988924) concluídos com sucesso. Artefato 17792063009, ZIP SHA-256 confirmado `7c909746467bec5981f7ceb5e590a901b1c45f3f52ee3197e96b094ed603e134`, tar SHA-256 `bb3176c87255cdabe66d6c772c8200cf8540245b757df804d11a56ab2bf72b41`. Foram conferidas 377 entradas sem links, dispositivos, traversal, WASM público, nomes de segredos/QA/baseline e quatro marcadores de rotas privativas de QA ausentes do WASM. Configuração fechada, sem rotas públicas nem escrita de pedidos. O artefato expira em 31/12/2026 e não constitui autorização de publicação.

Próximo gate: projeto Neon vazio e exclusivo para HML, sujeito a autorização; configurar Auth, logins mínimos e origem HTTPS protegida. O plano gratuito da organização tem capacidade nominal para outro projeto, mas a criação e o Auth não foram testados. Não usar a demonstração compartilhada nem o proprietário comum. Não houve deploy ou alteração de produção.
