# Montagem isolada da interface

A fonte congelada é `storefront-source.ref` (commit da release visual), não a
ponta mutável de main. Requer histórico Git com essa revisão e Node 24. As
dependências da montagem são as mesmas versões do workflow Worker isolated QA
(Playwright Core 1.66.1 / Chromium 158.0.1). A montagem não inicia Worker, não
acessa Neon, não envia mensagens e não faz deploy.

```bash
npm ci --ignore-scripts --no-audit --no-fund
npm install --ignore-scripts --no-save --package-lock=false playwright-core@1.66.1 @sparticuz/chromium@158.0.1
bash rust/worker/hml/assemble-storefront.sh /tmp/panquecao-public
bash rust/worker/tests/storefront-assembly.sh /tmp/panquecao-public
```

O destino precisa ser novo. Um diretório temporário é usado para montagem;
a publicação local do diretório só acontece depois de verificar o conteúdo.
O modo `--pristine` extrai a mesma fonte sem transformações e serve aos
contratos congelados de visual e horários. A montagem normal gera as imagens
responsivas, preserva originais para a ampliação do produto e impede a resposta
de pedido de teste de ser tratada como venda. Os scripts de teste não são
incluídos no diretório público.

Na retomada de 24/12, em checkout isolado de f8c37ee e com Node 24.24.0 /
Rust 1.101.0:

- 17 testes do núcleo Rust e 8 testes do Worker passaram; build release
  wasm32-unknown-unknown concluído.
- Os contratos congelados de visual e horário passaram.
- O gerador anterior e o novo produziram 355 arquivos byte a byte idênticos;
  duas execuções independentes do novo gerador também produziram 355 hashes
  SHA-256 iguais. Os destinos já existentes e links simbólicos foram recusados.
- Foram processadas 85 imagens: 2.035.290 bytes de entrada para 1.310.196 bytes
  de saída (não é uma medição de carregamento da página).

`visual-preview.sh` usa o gerador e, quando XTL_HML_OUTPUT é definido no CI,
exige a comparação determinística antes de empacotar. Os arquivos públicos não
são uma candidata de produção; continuam faltando a jornada completa de conta,
identidade isolada de Neon e a integração das rotas operacionais. Esta etapa
não autoriza publicação ou troca de tráfego.
