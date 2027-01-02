# M63 — autorização do checkout na transação

O contrato comercial exige revisão positiva e canônica da troca, identidade
do banco e login específico. Não se deduz autorização de flags, de um
resultado HTTP 200 ou da existência de uma conexão.

O PostgreSQL verifica login efetivo, banco efetivo, autorização para o lado
Rust, revisão exata, cinco gatilhos ativos, ausência de privilégios de
superusuário/gerência de roles/criação de banco/bypass de RLS e propriedade
da tabela. A função mantém o bloqueio compartilhado até o fim da transação.
O checkout Rust chama essa função **antes de consultar repetição de ID e
antes de qualquer alteração**. A consulta de disponibilidade para a interface
também falha fechada, mas não substitui a prova na transação.

A integração usa o modo comercial com barreira exclusivamente no Worker
descartável, banco localhost e login de testes. O contrato de configuração
para o destino real é tipado e separado; a configuração não ativa nenhuma
rota comercial no pacote distribuído.

Qualificação: ensaio PGlite de revisão, identidade/distinto banco, pausa,
gatilho desativado e retorno. Testes Rust da revisão canônica. CI testa o
fluxo completo com PostgreSQL/Workerd, inclui repetição, revogação da
concessão, alteração da revisão e desativação de gatilho. Não usa dados reais.

Antes de liberar: homologar identidade e permissões reais; qualificar o
modo comercial de contas, administração, integrações externas e roteamento,
fechar as lacunas de outros escritores e provar a recuperação Neon.
A publicação continua bloqueada; não foram modificados DNS, ambiente,
segredos, dados ou infraestrutura de produção.
