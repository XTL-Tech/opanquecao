# Prévia isolada da versão visual 1db18837

Reprodução em Linux na raiz da branch, com o pacote WASM original de 07eec63 compilado como em worker-hml-20261220.md, Node 24 e dependências de npm ci. O repositório local precisa conter o commit visual. Para clones rasos, buscar a branch release/panquecao-visual-20261220. O script fixa o SHA e extrai apenas arquivos públicos em diretório temporário. Não modifica o frontend da branch. Usa Wrangler local na porta 8795, catálogo em arquivo, gravação desligada e CSP restrita à própria origem. Não usar para publicação.

```sh
npm install --no-save --package-lock=false --ignore-scripts playwright-core@1.66.1 @sparticuz/chromium@158.0.1
bash rust/worker/tests/visual-preview.sh
# Em outro terminal
node rust/worker/tests/visual-compare.mjs
# Encerrar a prévia. Repetir o teste com
XTL_SMALL_HERO=1 bash rust/worker/tests/visual-preview.sh
```

O comparador usa Chromium 158 em ambiente descartável. Limitar o teste à página local e não usar um perfil pessoal. Alterna JS, WASM, WASM, JS, JS, WASM com contexto novo a cada medição. O proxy em 127.0.0.1:8796 encaminha o mesmo frontend e varia somente /api/catalog entre o handler JavaScript da release em modo arquivo e o Worker Rust/WASM local. Comparação JSON exata aprovada. As demais rotas continuam no Worker. Rede simulada de 200000 bytes/s de download, 90000 de upload e 150 ms de latência, CPU 4x mais lenta, 360 × 800, movimento reduzido. Observação de LCP até 3,5 s após os 83 cartões aparecerem. Valores em ms.

| Primeiro slide | Catálogo | LCP observado | LCP mediano | FCP mediano |
|---|---|---|---:|---:|
| Original | JS | 5036, 5004, 5016 | 5016 | 1452 |
| Original | WASM | 4988, 5052, 5008 | 5008 | 1436 |
| Responsivo | JS | 1692, 1436, 1516 | 1516 | 1420 |
| Responsivo | WASM | 1516, 1600, 1520 | 1520 | 1424 |

A redução de cerca de 70% no LCP apareceu com a seleção da foto de 560 × 420 (32 KiB) no lugar de 1448 × 1086 (306 KiB). As amostras não mostram vantagem consistente do runtime. O proxy local inclui custos próprios e não reproduz CDN, compressão, Android físico ou o ambiente Vercel.

Os testes visual-release e store-hours-display passaram na referência. Os dois tamanhos de tela (1366 × 768 e 360 × 800) mostraram 83 cartões sem transbordamento horizontal. As capturas da primeira tela foram idênticas no desktop. No celular, a diferença de pixels ficou restrita à foto entre y=192 e y=320. O experimento remove srcset na primeira troca do carrossel para não sobrepor o próximo slide. Após retomar a rotação sem foco ou ponteiro no carrossel, a segunda foto c03-p08.webp apareceu nos dois tamanhos.

A loja retorna 503 sem a configuração de horário e a conta retorna 404. A prévia mostra a indisponibilidade. Não houve autenticação, compra, Pixel, pagamento ou Telegram. Faltam validar esses fluxos em interfaces isoladas, revisar as demais páginas e dispositivos e testar uma candidata integrada antes de qualquer troca.
