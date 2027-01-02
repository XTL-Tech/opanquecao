# M55 — qualificação do runtime e corte de produção

M54 (60545b1079750dc4a4e50f724793c04461af35d0): os dois workflows passaram e o ZIP publicado teve SHA-256 e ambos os tarballs conferidos. Os 368 recursos públicos são idênticos à M53. O checkout HML M52 registrou um pedido sintético real; não comprova venda em produção.

A M55 acrescenta ao pipeline a execução do pacote Worker com configuração compactada válida e inválida. O teste usa somente loopback, uma senha pública fictícia, catálogo empacotado e nenhuma conexão de banco. Com flags habilitadas, Rust deve negar a origem errada do painel; configuração duplicada deve falhar antes de servir qualquer página. A compilação isolada e a execução deste teste são provas distintas.

## Bloqueios verificáveis de produção (M54)
- `edge/index.mjs` envolve todo tráfego no Basic Auth HML; `hml-guard.mjs` impõe noindex e no-store; `edge/assemble.sh` usa a vitrine de testes, que injeta recibo/banner fictício. É necessário entrypoint e montagem **separados**, sem proteção HML nem código de simulação na versão pública, preservando segurança e SEO.
- `checkout.rs` exige XTL_CHECKOUT_SANDBOX e retorna test=true/tracking=false; `order_config.rs` retorna testMode=true. Portanto trocar DNS ou habilitar o sinalizador existente não habilita vendas reais. O contrato de produção precisa de modo explícito, origem exata, credenciais segregadas e metadados de recibo/rastreamento reais, com testes de ambos os modos.
- `account.rs` também requer XTL_ACCOUNT_SANDBOX; contas e login da equipe precisam de provedores e sessões segregados, autorização negativa, restauração, e teste de autenticação ponta a ponta.
- `edge/operations.mjs` ainda carrega adaptadores JavaScript de backoffice, Telegram e Asaas. Obter paridade dos comandos realmente ativos, incluindo transição, caixa, callbacks, deduplicação, abertura/fechamento e rotina das 23h; remover fallback somente após prova equivalente. Asaas sandbox não é cobrança real; integração definitiva é uma etapa distinta.
- Confirmar DDL, grants mínimos, compatibilidade e recuperação em cópia isolada; preservar operações entre snapshot e corte. Um único escritor, um único webhook/cron responsável, fila reconciliada, sem pedidos ou notificações duplicados.
- Verificar origens, redirecionamento do domínio alternativo, assets/CSP, rastreamento condicionado a consentimento e testes de desempenho móvel. Medir consumo real e quota gratuita antes de abrir vendas.
- Só depois: candidato com checksums, provas reais do ambiente de homologação e plano reversível; corte autorizado fora do expediente e verificação da loja, sem desligar a infraestrutura anterior antes da estabilidade.

As verificações não autorizam aplicar flags sandbox a um banco ou domínio real. Não remover código ou controles de produção para fazer este candidato funcionar.
