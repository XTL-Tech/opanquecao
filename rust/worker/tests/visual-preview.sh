#!/usr/bin/env bash
# Local visual baseline only. No secrets, deploy, or commercial backend.
set -euo pipefail
ref=d1a4c756e31a02a3de106cdca0d9fa38a71d741b
git cat-file -e "$ref^{commit}"
test -s rust/worker/build/index_bg.wasm
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
mkdir "$tmp/public"
git archive "$ref" ai categorias favicons img accessibility.css cardapio.json cart.mjs category-page.css category-page.js customer-account-client.mjs customer-account.css customer-account.mjs customer-club.mjs customer-wallet.mjs delivery-areas.json franquias.html fulfillment.mjs gourmet-slider.js gourmet.css index.html llms-full.txt llms.txt local-icon.svg local-order.css local-worker.js local.webmanifest meta-pixel.js minha-conta.html order-catalog.mjs partners-config.mjs partners.mjs payment.mjs privacidade.html robots.txt sitemap.xml store-hours-client.mjs turismo-nova-hartz.css turismo-nova-hartz.html visual-release.css whatsapp-order.mjs | tar -x -C "$tmp/public"
git archive "$ref" tests/visual-release.cjs tests/store-hours-display.cjs | tar -x -C "$tmp"
export NODE_PATH="$PWD/node_modules"
(cd "$tmp/public" && node ../tests/visual-release.cjs && node ../tests/store-hours-display.cjs)
node rust/worker/tests/prepare-mobile.mjs "$tmp/public"
# Static comparison only. Keep backend code and configuration outside public.
main_ref=f4fe6d6f96deb9b0e1d68b3daaf560a289aeb32d
git cat-file -e "$main_ref^{commit}"
mkdir "$tmp/public/baseline"
git archive "$main_ref" img favicons index.html cardapio.json delivery-areas.json \
  partners.mjs partners-config.mjs accessibility.css local-order.css gourmet.css cart.mjs customer-account-client.mjs fulfillment.mjs order-catalog.mjs payment.mjs store-hours-client.mjs whatsapp-order.mjs gourmet-slider.js meta-pixel.js local-icon.svg local.webmanifest \
  | tar -x -C "$tmp/public/baseline"
cat >"$tmp/public/_headers" <<'HEADERS'
/*
  X-Robots-Tag: noindex, nofollow
  Content-Security-Policy: default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; connect-src 'self'; form-action 'none'; frame-src 'none'
HEADERS
cp -R rust/worker/build "$tmp/build"
cat >"$tmp/wrangler.json" <<'CONFIG'
{
  "name": "panquecao-local-preview",
  "main": "build/worker/shim.mjs",
  "compatibility_date": "2026-12-16",
  "assets": {"directory": "public"},
  "vars": {"CATALOG_SOURCE": "file", "XTL_CHECKOUT_ENABLED": "false", "XTL_CHECKOUT_SANDBOX": "false", "BACKOFFICE_ENABLED": "false"}
}
CONFIG
# Archive the normal build before Wrangler creates local state.
if [[ -n ${XTL_HML_OUTPUT:-} ]]; then
  mkdir -m 700 "$XTL_HML_OUTPUT"
  out=$(realpath "$XTL_HML_OUTPUT")
  (
    cd "$tmp"
    node -e 'const c=require("./wrangler.json"); Object.assign(c,{name:"opanquecao-hml",workers_dev:false,preview_urls:false});require("fs").writeFileSync("hml.json",JSON.stringify(c,null,2))'
    test -s build/worker/shim.mjs
    test -s build/index_bg.wasm
    test -s public/index.html
    test -z "$(find build public -type l -print -quit)"
    if grep -aFrq '/__qa/' build; then exit 1; fi
    tar --exclude=public/baseline --exclude='*.map' -czf "$out/hml.tar.gz" hml.json build public
    cd "$out"
    tar -tzf hml.tar.gz > manifest.txt
    if grep -Eq '(^|/)(baseline|__qa|\.env|\.dev.vars|\.wrangler)(/|$)|^public/.*\.wasm$' manifest.txt; then exit 1; fi
    sha256sum hml.tar.gz > SHA256SUMS
    sha256sum -c SHA256SUMS
  )
fi
wrangler=$PWD/node_modules/.bin/wrangler
cd "$tmp"
WRANGLER_SEND_METRICS=false "$wrangler" dev --local --config wrangler.json --ip 127.0.0.1 --port 8795
