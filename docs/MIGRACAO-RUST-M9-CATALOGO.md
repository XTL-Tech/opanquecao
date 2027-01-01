# M9 — Identidade sintética e catálogo transacional em Rust

## Identidade
XTL_STAFF_OWNER_EMAIL passa a ser obrigatório para autenticação Rust, sem identidade real hardcoded no Worker. O ambiente de homologação usa somente staff sintético e a produção futura deve configurar explicitamente sua identidade. Ausência ou formato inválido falha fechado. A fixture agora usa owner@example.test. Os provedores de staff e clientes continuam distintos.

## Mutações administrativas do catálogo
- catalog_price e catalog_availability encaminhados ao Rust após proteção de origem e limite JSON. Validação de papel admin/manager, valor inteiro em centavos até R$ 10.000, revisão otimista, produto e variante. Disponibilidade continua restrita ao modo lite/digital.
- A função 119_catalog_write.sql aplica somente o caminho JSON do item selecionado, dentro de uma transação, bloqueia revisão concorrente e registra price_changes ou catalog_availability_events. Revalida ator ativo e papel no PostgreSQL, não aceita substituição arbitrária do catálogo. Não altera pedidos/clientes/estoque.
- Papel dedicado deve receber somente EXECUTE da função e USAGE no schema; nenhum acesso direto às tabelas. Duplicidade de categoria/item falha fechada; operações sem mudança de disponibilidade não incrementam revisão nem criam evento.
- XTL_PANEL_CATALOG_WRITE_ENABLED=false por padrão; segredo XTL_PANEL_CATALOG_WRITE_DATABASE_URL exclusivo, ainda não provisionado. Nenhuma mutação comercial remota autorizada a operar antes da CI e Auth sintético.
- Fixture testa centavos, sessão, alteração/restauração de preço, conflito por revisão, indisponibilidade/restauração, no-op, eventos e limites negativos de privilégios.

## Estado
M6 remota permanece protegida e somente leitura enquanto as etapas M7–M9 são validadas. Não ativar checkout, pagamentos, cron, Telegram, painel ou Auth em origem de homologação antes de dados e identidade sintéticos, testes de contrato e credenciais segregadas.
