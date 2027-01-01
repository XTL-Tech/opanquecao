# M14 — leituras administrativas leves

Escopo: migrar os endpoints GET `delivery_map` e `account_history`
do painel lite/digital para o Worker Rust. As operações de escrita,
cozinha/motoboy e demais contratos permanecem em etapas separadas.
A proteção de origem, sessão do titular, perfil ativo e regras do painel
continuam obrigatórias. Apenas admin/manager em modo lite ou digital.
A rota nativa não recorre ao adaptador JavaScript em caso de falha.

A nova função SQL `xtl_panel_lite.read` é limitada a 500 entregas e
100 pedidos da conta solicitada, ordenados por data e ID. Não concede
acesso direto a tabelas nem modifica pedidos. O SQL valida o perfil de
novo; Rust valida o identificador de conta, projeta endereço e
coordenadas válidas sem dados pessoais adicionais. O histórico mantém
o contrato legado do painel autorizado.

## Qualificação

- Teste Rust de parâmetros inicialmente falhou (ação ausente);
  passou depois da implementação. Teste de projeção GPS cobre
  coordenadas inválidas, strings, ausência e campos privados.
- 20 testes do Worker executados localmente.
- A suíte de integração descartável inclui sessão ausente, cookie de
  cliente, identificador inválido, mapa/histórico vazios, pedido
  sintético, isolamento de contas e revogação do perfil. O serviço
  não pode selecionar/alterar diretamente tabelas. A homologação
  remota só pode ocorrer após resultado verde dessa suíte.
- Flag `XTL_PANEL_LITE_READ_ENABLED=false` por padrão.
  A credencial separada `XTL_PANEL_LITE_READ_DATABASE_URL` não é
  provisionada neste marco. Não aplicar SQL ou criar credenciais em
  bancos ativos como efeito colateral.
- Nenhum deploy, alteração de main/DNS, dados reais ou custo novo.

Resultados locais adicionais: 17 testes do núcleo, compilação release
wasm32-unknown-unknown, suíte npm e adaptador de operações aprovados.
A aprovação do PostgreSQL e Worker integrado depende do CI deste commit.
