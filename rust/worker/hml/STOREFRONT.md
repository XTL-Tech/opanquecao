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

## M32 — reconciliação da release pública de 01/01/2027

A fonte congelada passa a ser `9331f957dd8bd41b6e1a74dc659b80f7687c3e56`.
O checkout legado de desenvolvimento também recebe os arquivos públicos e
testes de interface dessa revisão, sem trocar backend, integrações
operacionais, esquemas, catálogo, preços, área de entrega, adaptadores Rust,
webhooks ou credenciais. O baseline comparativo deriva da mesma fonte
pristine completa, em vez de outra revisão ou de uma seleção incompleta de
assets. O benchmark utiliza estado aberto sintético compartilhado, sem
tráfego comercial nem pedidos.

- Hero estático e slogan original, navegação de categorias, horários semanais,
  loja fechada sem modal/acesso de compra, identidade independente, histórico
  e turismo com fotos/atribuições preservadas e ícone simplificado.
- Controles de privacidade e consentimento permanecem. Conta segue contrato
  de login existente; a futura troca deve configurar a origem oficial
  exata, previamente homologada (não wildcard).
- Transformação adicional das quatro fotos de história/turismo, utilizando
  dimensões decodificadas reais. As fotos originais permanecem para telas
  maiores e o zoom. Resposta de teste continua sem limpar carrinho, enviar
  pedido ou persistir rastreamento.
- Local: suíte `npm test` integral passou; Chromium responsivo passou em nove
  tamanhos (320 a 2560 px), com 83 cards, 83 fotos, duas consultas e 12 páginas
  de categoria. Duas montagens independentes geraram 357 arquivos com hashes
  idênticos; 86 imagens, de 2.127.472 para 1.334.546 bytes na geração de
  variantes (-37,27%). Não equivale à economia na transferência completa
  da página, pois originais são preservadas.
- Montagem edge aprovada no teste de marca independente em 16 páginas +
  painel e TV. Jornada 360/1366 em Chromium contra servidor fixture local:
  status desconhecido sem compra/modal, pesquisa, carrinho, retirada/mesa/
  entrega, recibo sintético sem persistência nem venda. A checagem dos
  endpoints indisponíveis nesse fixture não comprova sua implementação
  Rust: execução do Worker real, conta e PostgreSQL permanecem gate de CI.
- Nenhum deploy, merge, alteração de DNS, produção, dados reais ou segredos
  ocorreu nesta etapa. O build Worker local não estava disponível; M32
  requer execução da CI e revalidação do artefato exato antes da promoção.
  Os testes anteriores de outras versões não autorizam o corte.

## M33 — SEO e políticas de 2027
Fonte pública congelada em 593146791489f82cadf6647282ca2d4a8c60b45d. Inclui URLs canônicas oficiais, documentos para buscadores/IA, política de privacidade e termos de atendimento. Termos e privacidade entram na lista explícita de assets; nenhum dado operacional ou administrativo entra na montagem. A implementação Node de referência recebe a correção do domínio oficial do cadastro e teste negativo, mas a conta nativa mantém origem exata por ambiente. Sem alteração de configuração de produção, preço, pagamento ou pedido no Worker.
