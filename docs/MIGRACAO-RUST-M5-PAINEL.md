# M5 — Leituras administrativas nativas e preparação protegida
01/01/2027. Base 62913d0. A Vercel continua em produção.

## Implementação
- GET /api/backoffice?action=session passa ao Worker Rust no adaptador integrado. Valida origem, cookies de staff, sessão do provedor, id, e-mail proprietário, verificação de e-mail, vínculo ativo e função. Auth de clientes e staff devem permanecer separados. Exige XTL_SESSION_DATABASE_URL exclusivamente de leitura.
- GET /api/backoffice?action=ad_playlist passa ao Rust. A projeção SQL xtl_public.ad_playlist() expõe apenas anúncios ativos dentro da vigência de São Paulo, sem contatos, notas ou valores. Valida mídia local e destino HTTPS. Exige XTL_PLAYLIST_DATABASE_URL.
- Demais ações administrativas, login/OTP/logout, webhooks e console Asaas continuam no adaptador atual. A validação Rust é mais restritiva para sessão: exige e-mail verificado, userId coerente e rejeita cookies repetidos. Validar sessão gerenciada real antes da ativação.
- A migração 117_panel_reads.sql define função de leitura, sem criar login ou conceder acesso. No teste descartável, o papel da playlist só recebe EXECUTE da função e USAGE do schema; o papel de sessão recebe SELECT das quatro colunas necessárias de dp.staff. Nenhum dos dois recebe acesso a pedidos.
- O teste Miniflare usa provedores simulados, cookies fictícios e banco local descartável. Verifica sessão ativa/inativa, isolamento de cookie de cliente, parâmetros repetidos, playlist e privilégios negativos.

## Homologação remota
Enquanto não houver autorização, não executar a migração 117 no Neon remoto, criar logins, deploy ou habilitar origem. O perfil wrangler.hml.jsonc permanece fechado. Após autorização, verificar projeto exclusivo, criar papéis mínimos, aplicar 117, configurar segredos sem registrá-los, e testar autenticação de acesso à origem antes de liberar qualquer endpoint. Não usar a conta proprietária como credencial de serviço. O endereço e o mecanismo de proteção devem funcionar sem DNS novo e sem custo; se inviável manter fechado. Confirmar primeiro a segregação de Auth e as credenciais exclusivas de teste. Não ligar pagamentos, cron, webhooks comerciais nem checkout real.

## Limitações
Ainda não há paridade integral do painel, especialmente mutações, comanda integrada, emissão de notificações completas, permissões de operação e rotas de fidelidade legadas. O pacote continua de homologação. Não remover implementações de referência até a cobertura comportamental e aprovação.
