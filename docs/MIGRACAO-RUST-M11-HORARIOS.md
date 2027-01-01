# M11 — Operação de loja em Rust

## Escopo
- GET `store_operations` e POST `store_operations_save` passam pelo Worker Rust.
- Calendário e validação de janelas em Rust; horário de São Paulo calculado no PostgreSQL.
- Leitura e escrita separadas em funções restritas, com revisão otimista (409) e autorização admin/manager.
- Exceções de calendário municipal precisam de confirmação oficial; nenhuma data comemorativa abre a loja automaticamente.
- Flags de leitura e escrita desligadas por padrão; não habilitar em homologação pública até validar autenticação externa isolada.
- Testes de agenda inválida, conflito de revisão, alteração de estado e privilégio restrito no PostgreSQL descartável.

## Evidências anteriores
- M9: `ab3ae4e4572839ef19aeb67d7526bd5d8e781c26`, CI 53135215543 e 53135215544 aprovadas, artefato 18399673043; Cloudflare versão `5f375596-7525-4e7a-b56e-6d63f57cb201`; 50/50 verificações remotas protegidas aprovadas.
- M10: `211c0bd11b5e2726c01516b3a59322f2fb22cf08`, CI 53135927780 e 53135927737 concluídas com sucesso.
- Nenhuma alteração em main, DNS ou Vercel; sem dados reais na homologação.
- M11: validação integrada pendente no momento deste commit; não ativar flags por antecipação.

## Lacunas
Ainda faltam paridade de mutações de pedidos, operações financeiras, painel completo, integrações externas e validação de autenticação segregada com dados exclusivamente sintéticos. Não é uma autorização de corte de produção.
