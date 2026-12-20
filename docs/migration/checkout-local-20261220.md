# Checkout local em 20/12/2026

Base c099b00917d22ca1a94422f7face1df093fc92c4. Sem deploy. No clone inicial 8f81da1 passaram npm ci --ignore-scripts e npm test (50 comandos), 17 testes do núcleo e 3 do Worker. Após incorporar o catálogo, passaram os 6 testes do Worker e 15 verificações HTTP (incluindo as 12 categorias filtradas).

## Reprodução em Linux sem privilégios

Na raiz, usar Node 24, Rust 1.100.1 com wasm32-unknown-unknown, worker-build 0.9.0, wasm-bindgen 0.2.130 e PostgreSQL 17.12 com initdb e pg_ctl no PATH. Usamos os binários de @embedded-postgres/linux-x64@17.12.0-beta.19. Indicar o executável local em WASM_BINDGEN_BIN.

```sh
npm ci --ignore-scripts
npm install --no-save --package-lock=false --ignore-scripts pg@8.23.1
bash rust/worker/tests/local-checkout.sh
```

Para testar o pacote original, seguir worker-hml-20261220.md com mais um Wrangler local na porta 8794 com --var CATALOG_SOURCE:file --inspector-port 9231 e executar XTL_TEST_FILE_CATALOG=1 node tests/rust-hml.mjs. Neste executor a enumeração de interfaces falhou com EPERM. Um preload Node local informou apenas o loopback em os.networkInterfaces. O servidor e as conexões TCP foram reais.

## Escopo observado

A ausência de dp.orders, dp.xtl_order_outbox e xtl_checkout na demonstração vem do levantamento anterior. Não houve nova consulta à base compartilhada. Em bases descartáveis, checkout-schema cria as tabelas sintéticas, 105 cria a fila, 106 instala claim_order, finish_order e expire_claims, 107 instala lock_sources, profile, account_customer, phone_customer, guest_customer e replay e aplica as permissões. O teste separado 108 verifica status_for e a janela de 24 horas.

O teste recompila uma cópia temporária para TCP sem TLS exclusivamente em 127.0.0.1:55433 com SCRAM. Preserva o bloqueio Neon/TLS no código da branch. Miniflare executa o shim e o fetch do Worker, com resposta sintética do Siteverify. O login de checkout herda apenas xtl_checkout_access. Resultados observados em duas execuções, antes e após atualizar o catálogo:

- Origem incorreta e desafio recusado retornaram 403.
- Duas requisições concorrentes de mesa retornaram 201 e 200 com a mesma referência, test=true e tracking=false.
- Alterar a nota mantendo o identificador retornou 409.
- Revogar INSERT na fila provocou 503 em outro pedido. Restaram um pedido, um evento e uma única entrada pendente.

Não cobre TLS Neon, Turnstile remoto, dados comerciais, entrega autenticada, pagamento ou envio Telegram. Manter flags desligadas. A comparação com 1db18837 encontrou diferenças em index.html, 12 páginas de categorias, visual-release.css, accessibility.css, customer-account.css, turismo-nova-hartz.css, gourmet-slider.js e meta-pixel.js. Faltam validação visual, desempenho e fluxos operacionais. Próximo teste de checkout deve usar uma base Neon exclusiva, dados sintéticos, dois logins restritos e Siteverify de teste.
