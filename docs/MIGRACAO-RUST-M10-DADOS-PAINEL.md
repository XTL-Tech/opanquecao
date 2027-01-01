# M10 — Leituras protegidas de clientes, pedidos e eventos

## Evidências M8 em Cloudflare
- CI Rust/WASM https://github.com/XTL-Tech/opanquecao/actions/runs/53134472180 e QA integrada https://github.com/XTL-Tech/opanquecao/actions/runs/53134471949: success.
- Artifact 18399807014 ZIP SHA256 a1cc430a3199c32c417d9bf0d2812b5c6bf6e1ed159ca6586f3404a8e3185e7a, Edge tar SHA256 ba60bb6fd92ba2c1b4c39e14727fad5c1d5580543a9f9eb916d94d0e108933b1. Todos os 366 assets idênticos ao M6.
- Worker versão 6 6069f862-de22-4c4a-aaf7-242a21f19b2a, deployment b9b55ab1-d508-4c3f-877d-008a22ca8bb5. 50/50 verificações na origem HTTPS protegida: 32 bloqueios 401 sem chave/com chave inválida, 16 GET autenticados com respostas esperadas, dois POSTs de segurança. Catálogo e estado da loja via Neon HTTP, playlist pública via PostgreSQL TLS nativo, todas respostas privadas sem cache. Playlist tem somente a posição padrão XTL, nenhum contato. Painel, Auth, pagamentos, Telegram, checkout e cron desativados. Banco isolado segue com zero clientes, zero pedidos, um staff sintético e loja fechada. Nenhuma assinatura paga, DNS ou Vercel alterados.
- A validação local visual com Chromium não pôde iniciar (binário ausente no executor). A CI integrada anterior passou; inspeção visual ao vivo no celular permanece pendente.

## Implementação
- GET customers/orders/events passa a Rust. Validação de sessão e papel, normalização da pesquisa, UUID, filtros de status/canal e paginação. Limites 51 registros de clientes/pedidos, 30 eventos, cursor de clientes até 10000. Retorna projeções JSON sem hashes/senhas. Cursor de pedidos somente timestamp canônico ISO UTC com UUID válido; invalidez descarta cursor (fail-safe).
- Função 120_panel_data.sql revalida ator/identidade no PostgreSQL e usa consultas estáticas, projeções explícitas e ordenação determinística. Papel dedicado com EXECUTE apenas, não lê tabelas diretamente e não escreve.
- Corrigido comportamento legado permissivo da pesquisa de clientes: termo alfabético sem dígitos não implica telefone LIKE '%' e não retorna toda a base; caracteres curinga escapados/removidos. Divergência de segurança intencional.
- Perfil com XTL_PANEL_DATA_ENABLED=false; nenhum dado pessoal de produção acessado. O segredo XTL_PANEL_DATA_DATABASE_URL só deve ser provisionado depois de CI e necessidade de autenticação com fixture isolada.
- Fixture verifica retorno vazio, sessão, pedido sintético e seus eventos, inativação e privilégios negativos.

As demais leituras gerenciais, operações transacionais e integrações ainda precisam de migração/validação; o dispatcher JS permanece como referência nesta fase.

## Neon Auth isolado
A organização Neon org-still-credit-93761820 reporta plano free. O projeto de homologação já possuía uma integração Better Auth na branch dedicada e banco panquecao_worker_hml. Foi endurecida sem criar contas nem enviar e-mails: localhost desativado, cadastro aberto desativado, verificação de e-mail obrigatória, auto-login após verificação desativado, revogação de sessões após reset e única origem confiável https://opanquecao-hml.xtl-tech-br.workers.dev. Configuração conferida pela API. Ainda não existe segunda origem Auth independente para clientes; não reutilizar o mesmo provedor/identidade nem ativar o painel ou o checkout. A solicitação OTP sintética no endpoint remoto recebeu 503 (bloqueio esperado).
