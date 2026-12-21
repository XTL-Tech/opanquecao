# O Panquecão · ensaio de 21/12/2026

**Decisão** — manter o legado. O código de homologação passou nos ensaios locais. A substituição depende de homologação externa, aparelho físico e aprovação.

Amostra [4d38fa2](https://github.com/XTL-Tech/opanquecao/commit/4d38fa2a9d6ecf0ba96a630bfa34cb7efcf77658) com [build Rust](https://github.com/XTL-Tech/opanquecao/actions/runs/50803024671) e [QA isolado](https://github.com/XTL-Tech/opanquecao/actions/runs/50803024575). Referências de QA bdf2dc0 e 2180895. Interface d1a4c75 com transformações do preparo local. Comparação com main f4fe6d6 congelada, sem acessar a Vercel.

## Medianas do Chromium

Cinco sessões novas por versão e cenário, alternadas. Desktop 1366 × 800. Celular emulado 360 × 800, densidade 2×, toque, CPU limitada em 4×. Rede limitada com 150 ms, 200.000 bytes/s de download e 90.000 bytes/s de upload. Movimento reduzido e cache desabilitado. As colunas mostram legado → prévia.

| Cenário | LCP (ms) | Primeira pintura com conteúdo (ms) | KiB iniciais | Busca até ficha (ms) |
|---|---:|---:|---:|---:|
| Desktop | 124 → 116 | 124 → 116 | 956 → 981 | 44,7 → 61,5 |
| Celular | 184 → 156 | 184 → 156 | 955 → 820 | 146,5 → 140,3 |
| Celular limitado | 4.220 → 1.516 | 1.212 → 1.312 | 772 → 617 | 138,7 → 137,3 |

Contagem de respostas locais concluídas 3,5 s após as 83 fotos entrarem no DOM. A janela exclui downloads em andamento e o restante da navegação. Nos 15 acessos ao legado foi preciso fechar o aviso da loja antes da busca. Nenhum na prévia. O elemento principal pode variar entre interfaces. A medição não isola o efeito da linguagem nem representa a CDN ou um celular real.

O catálogo em arquivo foi idêntico nas duas versões. Em 30 consultas aquecidas por versão, com um salto HTTP local para cada servidor, medianas de 1,30 ms em Node e 4,46 ms no Worker via Wrangler. O cache do Worker só cobre o catálogo imutável. As demais APIs do benchmark são compartilhadas. A conversão de 85 WebP gerou variantes de 1.310.196 bytes no total, frente a 2.035.290 bytes nos originais. A foto original continua disponível na ficha.

## O que foi exercitado

- 25 testes Rust do núcleo e Worker. Build de release, WASM no servidor e navegador sem WASM adicional.
- Comparação de 83 itens, 12 categorias, slogan, navegação, busca, ficha, horários, carrinho, quantidade e escolha de entrega, retirada e mesa. Resposta de teste no formulário mantém o carrinho e não grava rastreio real.
- Conta em HTTPS local com identidade e desafio sintéticos. Login, recarga, endereço, histórico e saída em 360 px. Banco PostgreSQL descartável com papéis separados.
- Mesmo pedido em checkout, fila de notificação, aceite pelo código do painel legado, Pix de R$ 20,50 e baixa única. Verificação de mudança de frete, repetição, retirada sem frete, acompanhamento e expiração. Asaas e Telegram substituídos por respostas locais. Os testes de formulário e de API são distintos.
- No Neon, ensaio transacional no banco panquecao_worker_hml com reversão confirmada. Esquemas e funções sem criação de papéis, concessões ou extensão. Reserva e limite de OTP, isolamento de endereço e histórico vazio. Nenhum acesso ao banco de demonstração.

## Condições para nova avaliação

1. Isolar o provisionamento dos papéis do banco de demonstração na mesma branch. O banco dedicado permaneceu vazio. A branch não tem Neon Auth habilitado. Validar autenticação de clientes separada da equipe, Turnstile e conexões TLS com contas sintéticas.
2. Preparar configurações e arquivos de homologação separados. O Worker remoto opanquecao-hml não tinha vínculos ou assets ao ser consultado. A prévia padrão recusa a conta sem configuração. O pacote de testes inclui o legado em /baseline e não deve ser publicado. Os módulos Asaas e Telegram são exclusivos da cópia descartável. Falta homologar os adaptadores externos e a autorização do painel.
3. Repetir em Android físico de entrada com rede limitada, incluindo teclado, rotação, recuperação após desconexão e os três modos de compra. Rever primeira pintura em rede limitada, latência da API e volume desktop.
4. Antes da troca, confirmar versão anterior recuperável, backup e restauração do banco isolado, compatibilidade de escrita e conciliação de pedidos em trânsito. Solicitar aprovação específica para publicar.

## Reversão

Hoje basta descartar o ambiente local. Não houve mudança em produção. Em uma futura troca autorizada, diante de erro de login, divergência de total, duplicidade ou falha de rastreio, interromper novas escritas e consumidores da versão nova, preservar filas e registros, restaurar o encaminhamento anterior e validar a loja legada. Conciliar por identificador do pedido e do provedor antes de retomar as filas. Não reenviar cobranças ou mensagens com resultado incerto. Evitar restauração que apague pedidos posteriores ao backup.
