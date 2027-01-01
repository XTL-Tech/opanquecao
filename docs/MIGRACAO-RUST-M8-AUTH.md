# M8 — Autenticação administrativa nativa

## Escopo
- Login por senha, solicitação OTP e login OTP passam ao Rust pelo adaptador de transporte JSON já limitado e protegido por origem. Não encaminham cookies de cliente ou credencial do portão HML ao provedor. Sessão local staff somente após e-mail verificado, identidade titular e vínculo ativo no banco. Respostas do provedor não são retransmitidas integralmente.
- Cookies exclusivamente Better Auth/Neon Auth com Secure, HttpOnly, SameSite=Strict, Path=/; Domain e atributos não confiáveis descartados. Expiração máxima 7 dias, rejeição de duplicados e valores inválidos. Token não exposto ao JavaScript.
- 118_staff_otp.sql fornece função SECURITY DEFINER de claim atômico, janela de 90 segundos, search_path vazio e EXECUTE revogado para PUBLIC. Papel dedicado recebe apenas EXECUTE. Não liberar claim diante de erro/timeout do provedor: a entrega pode ter acontecido. Divergência intencional mais conservadora que o legado, reduz repetição indevida.
- XTL_STAFF_AUTH_ENABLED=false no perfil HML. Ativação exige provedores isolados distintos, função de throttle, segredo específico XTL_STAFF_OTP_DATABASE_URL, serviço de sessão existente e CI. Nenhum e-mail real enviado. As credenciais e contas de produção não devem ser conectadas.
- Testes locais descartáveis cobrem validação de origem, e-mail não autorizado, senha inválida, OTP inválido, 429, cooldown, login permitido, vínculo desativado, cookies e privilégios negativos.

## Gates
A execução de M8 em produção ou HML remota real requer validar Neon Auth isolado com identidade de teste e canal de entrega sintético. Não habilitar painel ou autenticação comercial apenas porque o código compilou. O código da Vercel permanece inalterado. A homologação M6 permanece leitura protegida até novo artefato aprovado.
