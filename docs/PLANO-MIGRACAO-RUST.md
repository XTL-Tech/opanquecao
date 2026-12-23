# O Panquecão | Plano de migração e reversão

**23/12/2026 · Planejamento para execução posterior · Troca bloqueada**

Objetivo: preservar a compra e a operação da loja, com evidência em celular de entrada. Segurança tem precedência sobre estabilidade, simplicidade e escala. Este plano não autoriza publicar ou transferir tráfego.

## Ponto de partida

| Referência | Evidência e limite |
|---|---|
| main em f4fe6d6 | Base de comparação. A versão efetiva da Vercel deve ser confirmada antes da decisão. |
| migration/rust-cloudflare em e7e8dcc | [Rust](https://github.com/XTL-Tech/opanquecao/actions/runs/51140953911) e [QA isolado](https://github.com/XTL-Tech/opanquecao/actions/runs/51140953828) aprovados. Artefato 17580499499 disponível na revisão, com retenção curta. |
| d1a4c75, bdf2dc0 e 2180895 | Visual, checkout/rastreio e navegação. Comparar diferenças antes de reaproveitar mudanças. Não substituir arquivos atuais por cópias dessas branches. |
| Cloudflare opanquecao-hml | Versão 2, 77f018b6-9fe9-4ec0-a44a-157635b1c1c2, oriunda de 24577bd. Sem tráfego. Versão anterior 13a7e099-6500-423b-9ad8-4b896cf03eb2 com 100% da alocação de homologação. Endereços públicos desativados. |
| Neon | Projeto opanquecao-rust-homologacao, branch homologacao, banco panquecao_worker_hml. Em dp há 17 tabelas e uma visão. Quatro grupos sem login. CONNECT negado a PUBLIC e ao aplicativo de demonstração. Auth desativado. |

Ver [ensaio de desempenho](../rust/worker/tests/VALIDACAO-2026-12-21.md), [provisionamento](../rust/worker/tests/HML-2026-12-21.md), [conferência do pacote](../rust/worker/tests/HML-2026-12-22.md) e [permissões](../rust/worker/hml/114_service_groups.sql). A contagem correta é 82 produtos, 83 cartões e 12 categorias. O açaí gera dois cartões.

## Como conduzir os marcos

Quem executa registra SHA, ambiente, roteiro, valores observados, falhas e reversão em cada marco. Samuel decide sobre publicação. Só avançar nas dependências de uma etapa aprovada. Se Auth travar, prosseguir com catálogo, interface, integrações locais e ensaios de falha. Reportar cada marco. Nunca usar dados reais, credenciais de produção, banco de demonstração, envio de mensagens, pagamentos ou pedidos comerciais. Não contratar serviços, alterar main, Vercel ou DNS.

### M0 · Reproduzir a base

1. Conferir os dois SHAs no remoto e o estado da cópia local. Preservar mudanças existentes. Se a ponta mudou, revisar a diferença e atualizar a matriz antes de editar. Fazer commits pequenos na branch de migração sem envio forçado.
2. Em checkout limpo com histórico completo, seguir [.github/workflows/worker-isolated.yml](../.github/workflows/worker-isolated.yml). Usar Node 24 e lockfiles. Executar os dois projetos Rust com cargo test --locked, build release wasm32 do Worker e worker-build. Executar local-checkout.sh apenas no PostgreSQL descartável. Depois executar visual-preview.sh, customer-journey.mjs e visual-compare.mjs.
3. Exigir ambos os workflows verdes para o SHA de código. Conferir SHA256SUMS antes de extrair hml.tar.gz, revisar manifest.txt e rejeitar segredos, links simbólicos, arquivos locais, baseline, rotas de QA ou WASM na pasta pública. Artefato expirado exige recompilação. Registrar o digest real de cada versão.
4. Separar a montagem da interface do roteiro de testes. Hoje visual-preview.sh extrai a release e prepare-mobile.mjs transforma HTML e carrinho. Tornar essa geração reproduzível, com testes de divergência. Nenhum script de teste deve ser necessário em tempo de execução.

### M1 · Conta, isolamento e acesso protegido

1. Confirmar banco e proprietário com leitura de metadados. O nome demo_owner é compartilhado. Jamais fornecer essa identidade ao Worker. Não reaplicar 114, que já foi instalada. Não criar ramo por clonagem de uma base com dados da demonstração.
2. Neon Auth retornou authentication failed e deixou esquemas vazios. A causa continua desconhecida. Conferir estado do serviço, propriedade, dependências e identidade usada no provisionamento. Preservar neon_auth e hml_auth_incomplete_01. Não repetir criação, renomear ou apagar esquemas às cegas. Se o provedor exigir privilégio amplo, interromper e preparar solicitação técnica sem segredos para aprovação antes de enviar. Alternativa sujeita a decisão: ambiente gratuito totalmente separado, vazio e sem cópia de dados.
3. Preparar identidades de serviço específicas, restritas ao banco dedicado. Papéis são compartilhados pela branch. Antes de criar logins, comprovar por metadados que não receberão acesso implícito a outros bancos. Se impossível, bloquear o vínculo. Não alterar permissões da demonstração.
4. Configurar uma origem HTTPS de homologação protegida, com acesso só para testadores autorizados, sem domínio comercial. Verificar cobertura de arquivos estáticos e APIs, inclusive URLs alternativas. Sem URL pública desprotegida. Se a proteção não estiver disponível sem custo, manter a versão inativa. Validar primeiro rejeição anônima e depois acesso autorizado. Qualquer publicação exige aprovação.
5. Corrigir a política de conteúdo da prévia. Hoje frame-src 'none' e scripts restritos à própria origem impedem o desafio externo. Permitir somente os recursos indispensáveis do Turnstile na origem de teste, validar scripts e frames e impedir rastreadores, contatos externos e redirecionamentos comerciais. Manter validação de origem, finalidade do desafio e sessão no servidor.
6. Validar login com identidades sintéticas e desafio de teste, sem envio real de e-mail. Se não houver caixa isolada ou método oficial sem envio, registrar bloqueio de OTP externo. Não introduzir código fixo na versão distribuída. Comprovar recarga, logout, expiração, código inválido e repetido, limitação, cookies seguros, distinção entre equipe e cliente e rejeição de origem incorreta.
7. Testar duas contas A/B. Criar, editar, paginar e remover endereços, rejeitar revisão antiga e acesso cruzado. Preservar carrinho ao entrar e retornar. Confirmar histórico vazio e com pedidos sintéticos, ordenação e isolamento. Verificar que dados pessoais não aparecem nos logs. Um 503 com configuração ausente é proteção esperada, não comprovação de login.

### M2 · Catálogo, horários e compra

- Manter Rust no servidor e HTML/CSS na apresentação. JS apenas para comportamento necessário do navegador. Inventariar scripts, justificar os mantidos e remover duplicação. Manter o slogan fixo “Mais que uma panqueca, é o Panquecão”, sem avatares, PanqueCoins ou avisos duplicados.
- Conferir catálogo e preços por item, variante, adicionais e indisponibilidade. Comparar busca sem acentos, categorias, links diretos, voltar, foto ampliada, dois sabores, açaí e itens sob consulta. Testar teclado, foco e zoom. Preservar fotos originais nas fichas.
- Validar horário de São Paulo pelo servidor, calendário semanal, feriados, virada de dia, pausas e fechamento no meio da compra. Na falha de leitura, manter consulta e bloquear confirmação. Separar cache do arquivo imutável de preços dinâmicos.
- Testar adicionar, editar, remover, alterar quantidades e recuperar após interrupção. Entrega exige conta e endereço válidos. Testar dentro e fora da área, frete pendente e GPS recusado. Retirada sem frete. Mesa com identificação. Conferir regras locais de Pix antecipado e frete com a operação antes de habilitar.
- Recalcular totais em centavos no Rust. Uma chave por tentativa. Duplo toque e reenvio idêntico produzem um registro. Conteúdo divergente com a mesma chave retorna conflito. Se a resposta se perder após gravação, consultar a tentativa antes de repetir. Confirmar atomicidade entre pedido, histórico de eventos e fila.
- A configuração atual exige sandbox e retorna test=true e tracking=false. Definir contrato de confirmação e rastreio antes de ativar vendas. Teste nunca deve limpar o carrinho como venda ou gerar recibo real. Validar acompanhamento do pedido sintético em modo isolado, expiração em 24 h e estados finais sem revelar dados pessoais.

### M3 · Operação e integrações

O roteador normal em rust/worker/src/lib.rs não oferece todas as rotas do legado. Local-checkout injeta módulos só na cópia de teste. Não distribuir essa cópia. Antes da troca, identificar consumidores de cada rota e comprovar paridade ou obter decisão explícita sobre a descontinuação.

| Área | Entrega necessária | Evidência mínima |
|---|---|---|
| /api/customer-account | Integração do Worker com identidade de cliente, perfil, endereços e histórico | M1 concluído por HTTPS protegido |
| /api/catalog, /api/store-status e /api/order-config | Leitura consistente, horários e modos corretos | Preço alterado e loja fechada durante checkout não geram cobrança incorreta |
| /api/order e /api/whatsapp-intent | Mapear consumidores e contratos, integrar um único registro idempotente e preservar retorno do cliente | Entrega, retirada e mesa com o mesmo identificador em todas as etapas, sem abrir WhatsApp real |
| /api/delivery-status | Consultar somente estado público pelo identificador válido | Pedido desconhecido, expirado, cancelado e entregue |
| /api/backoffice | Migrar ou integrar de forma explícita o painel. Cobrir autenticação da equipe, fila, aceite, cozinha, entrega, cancelamento, caixa, relatórios e PDF onde usado | Gerente, atendente e cozinha com acesso mínimo. Cozinha sem dados de contato. Duas ações simultâneas não avançam o estado duas vezes |
| /api/asaas-sandbox e webhook | Adaptador Rust separado dos testes. Validar evento, referência, moeda, valor, frete, estado e autorização. Reconciliar respostas incertas | Uma baixa para duas confirmações concorrentes. Recusar divergência e expiração tardia. Sem pagamento externo |
| /api/telegram-approval e notificações | Separar remetente da fila e retorno de aprovação. Validar origem, ator, grupo, pedido e ação. Inventariar avisos de abertura, fechamento e rotinas existentes | Destino simulado, sem dados pessoais. Aprovação repetida sem efeito. Resposta incerta vai à revisão. Nenhum disparo real |
| Saúde e rotinas | Distinguir processo vivo de dependências disponíveis. Mapear /health, /api/health/supabase e tarefas agendadas | Sem segredos nas respostas. Nenhuma rotina executada por dois sistemas |

Repetir a jornada do pedido de R$ 20,50 em uma única sessão integrada, acompanhando cliente, painel, fila, pagamento simulado e histórico final. O teste atual usa componentes separados e painel legado. Manter a distinção entre integração sintética e validação externa. Se o provedor não oferecer teste sem efeito externo, manter essa etapa bloqueada.

### Matriz de configuração

| Vínculo | Destino e restrição |
|---|---|
| XTL_ACCOUNT_DATABASE_URL | opq_hml_account, seis funções de conta e leitura |
| XTL_ORDER_DATABASE_URL | opq_hml_checkout, seis funções e permissões por coluna de checkout |
| XTL_DELIVERY_DATABASE_URL | opq_hml_delivery, apenas consulta de status |
| XTL_NOTIFY_DATABASE_URL | opq_hml_notify, três funções de fila. Vincular somente após integrar o consumidor fora da cópia de testes |
| DATABASE_URL | Criar perfil exclusivo de leitura das colunas usadas por neon.rs e store.rs. Validar BACKOFFICE_ENABLED e BACKOFFICE_PROVIDER sem expor painel. Não reutilizar proprietário ou login de escrita |
| CUSTOMER_ACCOUNT_ORIGIN, CUSTOMER_AUTH_BASE_URL, NEON_AUTH_BASE_URL | Origem exata e provedores distintos para cliente e equipe |
| TURNSTILE_SITE_KEY, TURNSTILE_SECRET_KEY, CUSTOMER_OTP_HMAC_KEY, CUSTOMER_CPF_HMAC_KEY | Chaves exclusivas de homologação. Separar as duas chaves HMAC. Guardar valores privados apenas no cofre de segredos. Prever rotação e revogação |
| XTL_ACCOUNT_SANDBOX, CUSTOMER_ACCOUNTS_ENABLED | Ativar em ambiente protegido após M1 técnico, antes do ensaio funcional |
| XTL_CHECKOUT_ENABLED, XTL_CHECKOUT_SANDBOX, CPF_COMANDA_ENABLED | Padrão desligado. Checkout sintético só com os dois primeiros ativos e o último desativado. Não remover as travas para simular produção |

Testar cada vínculo com sua identidade real de serviço em homologação, sem imprimir credenciais. Negar leitura direta de contatos, alteração financeira e acesso entre perfis. Conferir TLS. O conector HTTP de leitura e o cliente PostgreSQL de escrita precisam de ensaios separados. A conferência de privilégios no banco não substitui esses ensaios.

### M4 · Celular, desempenho e recuperação

Comparar a main congelada e a candidata pelo mesmo caminho de rede. Registrar revisão, aparelho, navegador, memória, densidade, CPU, cache, condições de rede e estado da loja. Alternar ordem. Fazer pelo menos cinco sessões frias por cenário e registrar também retorno com cache quente. Guardar as amostras e medianas. Usar percentis de interações apenas com volume representativo.

| Cenário | Roteiro |
|---|---|
| Desktop 1366 × 800 | Navegação completa com mouse e teclado, zoom de 200%, formulário e painel |
| 320, 360, 390 e 412 px | Toque, foco, rotação, teclado virtual, botão voltar, rolagem, carrinho e campos de endereço |
| Android físico de entrada | Repetir compra sintética, alternar aplicativos, suspender e retomar a aba, recarregar e recuperar sessão |
| Rede limitada | 150 ms, 200.000 bytes/s de download, 90.000 bytes/s de upload. CPU 4× mais lenta somente na emulação. Cortar a rede antes e após confirmação e testar reconexão |

Referência da rodada 4d38fa2: LCP mediano em rede limitada de 4,22 s para 1,516 s e transferência inicial de 772 para 617 KiB. A primeira pintura passou de 1,212 s para 1,312 s. Desktop de 956 para 981 KiB. A API de arquivo foi mais lenta no Worker local. O aviso modal do legado e as fotos alteram a comparação. Não atribuir o ganho exclusivamente ao Rust.

Critérios internos propostos, sujeitos à revisão de Samuel: LCP mediano até 2,5 s na rede limitada, soma de deslocamentos inesperados até 0,10, busca até ficha mediana até 250 ms, sem estouro horizontal ou controles encobertos. Investigar regressão acima de 10% em tempo ou bytes e documentar causa antes da decisão. Comparar também disponibilidade do menu e tempo até conseguir comprar. Emulação não substitui Android físico.

### M5 · Decisão e reversão

1. Gerar candidata imutável. Registrar SHA, digest, ID do Worker, matriz de rotas, migrações, versões dos contratos, dependências e resultado de cada teste. Revalidar qualquer alteração posterior. Não misturar o artefato de e7e8dcc com a versão 2 de 24577bd.
2. Definir quem recebe novos pedidos e como pedidos em curso permanecem acessíveis. Uma única autoridade de escrita e um consumidor por fila. Documentar compatibilidade de sessões, endereços, histórico, caixa e webhooks. Ensaiar migração e restauração só com dados sintéticos, comparar contagens e totais e medir tempo de recuperação. Nenhuma cópia de produção neste escopo.
3. Bloquear troca se houver fluxo crítico ausente, acesso indevido, perda ou duplicidade de pedido, total incorreto, integração incerta, falha de recuperação ou ausência de evidência em Android físico. Apresentar resultados, riscos e janela de reversão a Samuel. Aguardar aprovação explícita. Qualquer ação em main, DNS ou Vercel requer autorização nova e específica.
4. Se houver futura autorização, confirmar no momento da troca qual é o destino legado recuperável. Monitorar falhas de login, códigos 5xx, pedidos sem confirmação, divergências de valor, filas atrasadas e duplicidades. Não registrar CPF, telefone, endereço, token ou corpo integral de pedidos.
5. Em falha crítica, suspender novas escritas e consumidores da candidata, preservar filas e eventos, restaurar o destino anterior autorizado e conferir a loja. Reconciliar por identificador de tentativa, pedido e evento do provedor. Não repetir pagamentos ou mensagens incertas. Retomar um consumidor por vez após conferir totais e pendências. Não substituir o banco por backup que elimine pedidos posteriores.
6. Hoje não há tráfego a reverter. Desativar a prévia protegida e revogar somente vínculos temporários se a homologação for interrompida. A versão anterior de homologação não é o destino de produção.

## Registro obrigatório por marco

| Campo | Preencher antes de avançar |
|---|---|
| Identificação | Data, responsável, ambiente, SHA, versão e digest |
| Evidência | Link de execução, entrada sintética, esperado, observado e amostras sem dados pessoais |
| Decisão | Aprovado, reprovado ou bloqueado, impacto, responsável e ação necessária |
| Recuperação | Estado anterior, simulação de reversão, tempo medido, contagens e totais reconciliados |

**Primeira tarefa na retomada** — conferir a ponta e resolver o isolamento da identidade de homologação. Em paralelo, separar o pacote de testes, preparar o perfil de leitura e levantar consumidores do painel e de /api/order. Não ativar o checkout para contornar o bloqueio de login.
