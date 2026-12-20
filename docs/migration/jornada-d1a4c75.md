# Jornada pública da release d1a4c75

A prévia extrai o frontend real de d1a4c756e31a02a3de106cdca0d9fa38a71d741b. Inclui category-page.css e category-page.js. A release já usa picture no primeiro slide. Removemos a alteração experimental de srcset. O cardapio.json da referência é idêntico ao da migração d3edacd.

## Reproduzir em Linux isolado

Usar as ferramentas Rust e Node de checkout-rastreio-local-20261220.md. Na raiz da branch QA, com o commit visual disponível localmente:

```sh
git fetch origin release/panquecao-visual-20261220
npm ci --ignore-scripts
npm install --no-save --package-lock=false --ignore-scripts playwright-core@1.66.1 @sparticuz/chromium@158.0.1
cargo test --locked --manifest-path rust/worker/Cargo.toml
export ESBUILD_BIN="$PWD/node_modules/.bin/esbuild"
export WASM_BINDGEN_BIN="$(command -v wasm-bindgen)"
(cd rust/worker && worker-build --release --no-opt)
bash rust/worker/tests/visual-preview.sh
# Em outro terminal na raiz
node rust/worker/tests/customer-journey.mjs
```

## Resultado

Passaram os 6 testes do Worker, visual-release e store-hours-display da release e a jornada Chromium em 360 × 800 com toque emulado e 1366 × 800. Nos dois tamanhos, 83 cartões, 12 categorias, 19 links internos da página inicial com resposta final 200 e nenhum erro JavaScript não tratado. Sem transbordamento horizontal na página inicial, ficha, categoria de açaí e conta. O teste verifica o slogan no cabeçalho, busca Panquetudo, abre a ficha, verifica o botão de compartilhamento e o aviso de retorno ao checkout. Também confere os campos de frete e referência e a ausência da oferta de fidelidade. Capturas locais em /tmp/panquecao-{360,1366}.png.

A rota de conta antes ausente responde 503 privado sem cache para config e state com o serviço desativado. O painel permanece oculto. Não há autenticação, gravação de cadastro ou envio de OTP. O horário segue indisponível sem fonte autorizada. Checkout verificado estruturalmente nesta rodada, sem envio. Faltam Android físico, loja aberta com dados sintéticos, sessão, endereços e histórico. Para TLS real faltam confirmação de isolamento e autorização da base Neon e logins exclusivos de checkout e rastreio. Nenhuma conexão a banco remoto.
