# M7 — Homologação HTTPS protegida e expansão de rotas Rust

01/01/2027. Base d887295f6c95a1443478170ded7c76b1bb6eab8d.

## Evidência de implantação M6
- CI Rust/WASM: https://github.com/XTL-Tech/opanquecao/actions/runs/53132207405 (success).
- CI integrada: https://github.com/XTL-Tech/opanquecao/actions/runs/53132207480 (success).
- Artefato 18398028698 SHA256 d383821026dd7bef006500911fdf125be31d8611b6b3b7310bdfb58861fe6fe7. Edge tar SHA256 886a473b859963a2babcde8b04a4275d56d673231f271802ef58001b3c7913fd. 366 assets (25.056.011 bytes), todos enviados via API e token de conclusão confirmado.
- Worker opanquecao-hml: versão 4 16b535b0-46fc-4f61-9f1f-fc468c3f7d80; versão 5 25d3a0a9-3e5f-42b9-b9f6-6019831f9e4a, deployment dd633e05-db04-4b69-90c0-f50e0f597b2c. Mesmos módulos/arquivos; v5 habilita exclusivamente leitura do catálogo e estado da loja no Neon dedicado.
- Origem https://opanquecao-hml.xtl-tech-br.workers.dev habilitada com acesso Basic de alta entropia, previews desligados, nenhum DNS alterado. Nenhuma credencial em logs ou GitHub. A primeira suíte teve 31/32 por expectativa incorreta de 200 para /index.html (redirecionamento canônico 307); após correção, 41/41 verificações remotas aprovadas. 26 tentativas sem credencial ou credencial inválida (401), 13 rotas autenticadas com respostas previstas, 2 POSTs de segurança (403 origem incorreta, 410 writer legado). Todas sem cache compartilhado.
- Neon sintético: 1 catálogo, 1 estado da loja, zero pedidos e clientes, loja fechada. GET /api/catalog 200 (1 categoria sintética), GET /api/store-status 200 (open false, unknown false, emergency_closed). Configuração de pedidos digitalOrders false; painel enabled false, console Asaas e Telegram 503. Sem pagamentos, mensagens ou dados comerciais reais. Não compartilhar segredo pelo chat; rotacionar via painel Cloudflare para distribuir acesso de teste.
- Para reverter, desabilitar workers.dev e previews ou voltar para versão 4 (também protegida, sem leituras Neon). Vercel, main, DNS e produção intocados.

## Código M7
- GET /api/backoffice?action=catalog autentica via mesma sessão Rust, preserva o contrato JSON aninhado do legado, verifica papel e usa segredo exclusivo XTL_PANEL_CATALOG_DATABASE_URL. Papel de leitura deve receber SELECT somente de id,data,revision,updated_at em dp.catalog. Nenhum acesso de escrita, pedidos ou staff.
- POST /api/backoffice action logout encaminhado ao Rust após limite de corpo e proteção de origem no adaptador. Rust valida origem, JSON e ação, tenta revogar sessão no provedor de staff isolado e expira exclusivamente cookies de staff (sem cookies de cliente nem portão HML). Mantém política de revogação upstream best-effort e limpeza local.
- Flag XTL_PUBLIC_PLAYLIST_ENABLED separa leitura pública de anúncios do painel administrativo (desligada no perfil padrão), permitindo teste remoto na origem protegida sem habilitar o dispatcher administrativo.
- Testes descartáveis acrescentam role negativo, contrato do catálogo, sessão inativa, isolamento de cookies, origem de logout e mock de sign-out. Validar CI antes de nova implantação.

## Ainda não homologado integralmente
Login/OTP de staff e mutações administrativas, integrações inbound Telegram, console Asaas, checkout e conta cliente no ambiente remoto com provedores isolados. Não ligar esses recursos sem credenciais de mínimo privilégio, fixtures sintéticas, testes de contrato e rollback. As rotas JS de referência permanecem na branch.
