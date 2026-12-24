# Leitura do cardápio e horário (M2)

O perfil `opq_hml_read` é uma função PostgreSQL sem LOGIN. A configuração
preparada concede somente as colunas consumidas pelas rotas de leitura
`/api/catalog` e `/api/store-status`; não concede acesso a pedidos,
contas, funções ou sequences privadas. Não compartilhe com o perfil de checkout.

A migração `115_read_profile.sql` exige o banco dedicado
`panquecao_worker_hml`, com CONNECT revogado de PUBLIC e do usuário da
demonstração. Executar somente após auditar privilégios e isolamento;
a configuração rejeita permissões efetivas excedentes no schema dp.

`tests/local-checkout.sh` inclui um contrato de permissões e o Worker compilado
contra um PostgreSQL descartável em loopback. A ponte HTTP de teste limita
as consultas de leitura às duas consultas exatas e não chama Neon. A
produção e todos os serviços externos continuam desabilitados.

A homologação remota ainda depende de um banco vazio verdadeiramente
isolado e do provisionamento de logins/segredos restritos. Não aplicar
a migração ao banco de demonstração, não reutilizar o proprietário
compartilhado, e não considerar o contrato local como prova da conexão Neon.
