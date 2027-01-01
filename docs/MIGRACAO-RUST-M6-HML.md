# M6 — Origem protegida e estado nativo do painel (01/01/2027)
Base M5: d6209db7bae625d44d11187cb0497760e2f0c7ef.

## Alterações
- GET /api/backoffice (sem ação, ação vazia ou status) responde pelo Worker Rust, preservando o contrato {enabled,provider}. O estado exige flags habilitadas e credencial de staff Neon distinta da credencial pública, além do endpoint Auth HTTPS.
- Proteção externa ao roteamento: todos os assets e APIs passam primeiro pelo Worker. Basic Auth de homologação exclusiva com segredo aleatório de 256 bits, comparação de comprimento fixo, HTTPS e origem exata, credencial ausente falha fechada. Nenhuma credencial é registrada nem encaminhada ao dispatcher. Mutações exigem Origin correspondente. Respostas sem cache compartilhado e sem indexação.
- O modo de fixture permite exclusivamente loopback local com configuração separada descartável; o perfil e artefato de entrega não contêm o segredo de teste ou a flag local.
- O shared secret é um portão provisório, não autenticação individual nem substituto das permissões do staff. Manter integrações externas, pagamentos, webhook, notificações e checkout desligados. Não usar Basic para integrações comerciais.

## Evidências remotas
- Projeto Neon super-dust-74134119, branch br-summer-dew-b6kdaygq, banco panquecao_worker_hml. Loja fechada, zero clientes/pedidos/outbox antes da configuração. Aplicada 117_panel_reads.sql.
- Três logins de serviço exclusivos: opq_hml_read_login (papel de leitura existente), opq_hml_session_login (apenas colunas user_id/email/role/active de dp.staff), opq_hml_playlist_login (apenas função xtl_public.ad_playlist). Verificados privilégios negativos e ausência de superuser, criação de outros papéis e bypass de RLS. Sem dados comerciais reais.
- Cloudflare opanquecao-hml, versão 3 f76744c2-8e64-4d7d-8e45-cbee8ccbda52: versão de guarda em espera, sem aplicação, com quatro bindings secret_text (DATABASE_URL, XTL_SESSION_DATABASE_URL, XTL_PLAYLIST_DATABASE_URL, XTL_HML_ACCESS_SECRET). Confirmados por consulta de metadata, não seus valores. Ainda não implantada. workers.dev e previews desabilitados.
- Cloudflare Access não habilitado; não foi criada assinatura. Nenhum DNS, main ou Vercel alterado.
- Teste local de guarda executado com sucesso. O build completo e o teste integrado do novo commit exigem a CI Rust/WASM e são gates de implantação; conferir os respectivos resultados no GitHub.

## Critérios antes de expor a origem
1. CI verde no mesmo commit, artefato autenticado por SHA256 e upload completo (módulos e todos os assets).
2. Implantar a versão integrada com run_worker_first=true e importar os bindings de segredo sem imprimir valores. Verificar origem canônica e todas as flags comerciais desativadas.
3. Testar sem credencial e com credencial incorreta (incluindo arquivos, /health, painel e APIs), validar resposta 401 e cache privado; testar credencial correta, rota Rust e conectividade Neon com dados sintéticos. Rotas de preview não devem ficar acessíveis.
4. Distribuir credencial de homologação por canal seguro, rotacionável. Preparar rollback para versão fechada. Caso qualquer gate falhe, manter origem desativada.
5. Validar sessão de staff e cliente com Auth isolado, nenhuma identidade comercial real. Ainda faltam migração e paridade de mutações administrativas, OTP/login/logout, console Asaas e inbound Telegram.

A versão de guarda em espera não representa o deploy da aplicação inteira e não deve ser usada como prova de homologação HTTPS funcional.
