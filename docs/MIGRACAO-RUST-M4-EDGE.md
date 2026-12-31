# Candidata integrada do Panquecão — 31/12/2026

A configuração de integração é wrangler.hml.jsonc. O arquivo wrangler.jsonc continua sendo o perfil mínimo de diagnóstico Rust. Ambos ficam sem workers.dev e sem preview público. A produção da Vercel continua sendo a única autoridade comercial. Não ligar o cron, trocar DNS, cadastrar webhooks ou apontar para dados reais durante os testes.

## Construção em checkout limpo

Usar versões fixadas no workflow Worker isolated QA. Após npm ci, ferramentas de montagem e worker-build --release --no-opt em rust/worker, executar na raiz:

```bash
bash rust/worker/edge/verify.sh
bash rust/worker/edge/assemble.sh
node_modules/.bin/wrangler dev --local --config wrangler.hml.jsonc --ip 127.0.0.1
```

A montagem recusa sobrescrever uma pasta existente. Apenas a lista explícita de arquivos do painel e da TV é adicionada à vitrine congelada. A verificação usa uma pasta descartável e faz a compilação do pacote sem publicação. O tar de comparação visual anterior continua limitado à vitrine e ao Worker mínimo. Ele não contém o adaptador do painel.

## Rotas e responsabilidades

- Rust/WASM recebe saúde, catálogo, horário, configuração, intenção digital, conta, rastreio e retorno de sandbox. O POST antigo de pedido retorna 410 no perfil digital. Confirmar consumidores externos antes de encerrar o caminho legado.
- A integração JavaScript com nodejs_compat reutiliza o dispatcher e permissões do painel, playlist, bots e console de sandbox. A configuração habilita process.env por compatibilidade do runtime. Os segredos do painel e do banco de leitura devem ser diferentes. O endereço público confiável é XTL_PUBLIC_ORIGIN, HTTPS sem caminho. Manter NEON_AUTH_BASE_URL e CUSTOMER_AUTH_BASE_URL separados.
- A conexão de leitura usa DATABASE_URL. Painel usa XTL_STAFF_DATABASE_URL. O callback usa XTL_ASAAS_DATABASE_URL, papel exclusivo sem acesso a pedidos. Exige ASAAS_SANDBOX_ENABLED, XTL_ASAAS_HOOK_ENABLED e ASAAS_SANDBOX_WEBHOOK_TOKEN com no mínimo 32 bytes. Requer a coluna order_id da migração 113. O callback só reconhece sessões independentes e nunca quita pedidos. Testar tokens inválidos, duplicatas concorrentes, eventos contraditórios e reconciliação.
- O consumidor Rust usa XTL_NOTIFY_DATABASE_URL com acesso restrito a xtl_notify. XTL_TELEGRAM_ENABLED e XTL_NOTIFY_ENABLED controlam o processamento. TELEGRAM_CHAT_ID e TELEGRAM_BOT_TOKEN devem corresponder ao bot receptor. XTL_NOTIFY_AFTER_COMMIT permite processar uma pendência após registro 201. Respostas incertas exigem revisão, sem reenvio cego.
- O agendamento não foi cadastrado. Com XTL_CRON_OWNER=cloudflare, o manipulador prevê uma pendência por minuto e o resumo às 03h UTC com CRON_SECRET. Validar capacidade, ambiente dos bots e ausência de outra autoridade antes de habilitar. A rotina de resumo comercial continua exigindo perfil de produção. A prévia é restrita e não chama pixels externos.

## Critérios para prosseguir

Validar isolamento dos logins Neon, origem protegida, Auth real de teste, Turnstile e jornada sintética em celular. A política de conteúdo da prévia bloqueia provedores externos. Criar perfil controlado para Turnstile antes do teste completo. O checkout atual é sandbox, com rastreio desativado na resposta. Verificar paridade de conta, CPF, mensagens, pagamentos, horários e consumidores externos antes de criar perfil de produção. O pacote não é uma autorização de corte.

Para reversão durante homologação, retirar somente o acesso de teste, preservar o registro de pedidos e reconciliar a fila antes de qualquer retomada. Nenhuma alteração de banco faz parte desta entrega.
