# M1/M2 — banco exclusivo de homologação · 24/12/2026

A candidata executável d2e1fafd segue validada pelos dois workflows de CI. O projeto Neon de homologação exclusivo, criado separadamente da demonstração, foi conferido na região São Paulo, com um único branch sem ancestral e um banco comercial vazio sob proprietário próprio. O Auth gerenciado já existia; não foi reconfigurado, nem seus esquemas modificados. Não houve deploy, alteração de DNS, main, Vercel, contratação, criação de credenciais ou cópia de dados reais.

## Preparação realizada

Aplicação em uma transação única, com guarda de banco dedicado, proprietário exclusivo, nove tabelas Auth existentes e inexistência de schemas/roles comerciais. A primeira tentativa foi revertida integralmente por uma restrição de horário (nenhuma estrutura ou ACL persistiu). Na segunda, usamos estado automático sem aceitar pedidos, com a semana vazia, em vez de override manual sem expiração.

Base versionada: neon/migrations 001, 004, 013, 014, 100–104, 121, 002, 003; contratos de rust/worker/tests 105–108 e 110–112. Retirados apenas BEGIN/COMMIT individuais, instalação da extensão pgcrypto (gen_random_uuid existe no núcleo) e DROP TRIGGER redundantes em banco vazio. Nomes dos grupos substituídos pelos opq_hml_* previstos em 114, unificando as duas permissões da conta em um único grupo; 115 adaptou a guarda para exigir proprietário exclusivo e ausência do aplicativo compartilhado, mantendo a auditoria de privilégios. EXECUTE de funções dp revogado de PUBLIC. CONNECT/TEMP revogado de PUBLIC no banco dedicado; preservadas as permissões efetivas anteriores do serviço neon_auth.

Resultado pós-commit:

- 17 tabelas comerciais e nove tabelas Auth originais.
- Cinco grupos sem login, superusuário, criação de banco/papel ou bypass de RLS: account, checkout, delivery, notify e read. Nenhum integrante operacional. Só o proprietário aparece com admin option e sem INHERIT/SET.
- Sem acesso direto a contas/telefone ou UPDATE de pedidos pelos cinco grupos. Funções de cada área acessíveis apenas ao grupo correspondente; somente checkout/read leem catálogo e horários.
- Uma linha de catálogo sintético (Suco, R$ 10,50), uma configuração de loja fechada, um administrador de fixture sem identidade Auth; zero contas, endereços, pedidos, outbox e efeitos externos.
- Consulta real ao banco pelo proprietário retornou o catálogo e horário sintéticos; histórico/endereço vazios, rastreio desconhecido nulo. O endpoint Auth existente respondeu HTTP 200 com sessão anônima nula; configuração Auth segue sem erros. Isso não é confirmação de login positivo, nem teste externo de checkout.

## Bloqueios restantes

Nenhum Worker está vinculado ao banco exclusivo. O Worker HML permanece sem bindings de banco, com workers.dev e previews desativados. As consultas acima foram executadas pelo proprietário; tentativa SET ROLE para grupo de leitura foi negada (42501), sem ampliar permissões para contornar a restrição.

O banco de sistema postgres é reservado e pertence a cloud_admin; ACL padrão inclui CONNECT/TEMP via PUBLIC. O conector Neon recusa consulta a esse banco, indicando apenas o banco de aplicação. A [documentação oficial Neon](https://neon.com/docs/security/security-overview) confirma que o proprietário gerenciado controla postgres/template1 e que neon_superuser não pode revogar esses privilégios de sistema. Não tentaremos modificá-los. Os grupos NOLOGIN não permitem autenticação, portanto permanecem sem usuários operacionais. O próximo gate é aceitar explicitamente o isolamento por projeto dedicado, sem dados comerciais em bancos de sistema, com papéis SQL sem neon_superuser e teste de acesso efetivo com logins sintéticos restritos (ou obter alternativa garantida do provedor caso o requisito seja negar CONNECT inclusive aos bancos de sistema). Só após autorização provisionar os logins, proteger origem HTTPS, validar Auth e executar jornada sintética real, com a loja fechada antes/depois e sem pagamentos ou notificações comerciais. Nenhuma publicação de produção está autorizada por este registro.
