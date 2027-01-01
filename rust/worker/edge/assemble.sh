#!/usr/bin/env bash
# From a clean checkout. The destination must be new. Never copy api/ or lib/.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
out=${1:-.xtl-hml-public}
[[ ! -e "$out" && ! -L "$out" ]]
bash rust/worker/hml/assemble-storefront.sh "$out"
git archive HEAD backoffice/{index.html,style.css,app.js,telegram.html,telegram.css,telegram.js,asaas-return.html} anuncios/{index.html,tv.css,tv.js} | tar -x -C "$out"
test -z "$(find "$out" -type l -print -quit)"
node rust/worker/edge/headers.mjs "$out"
node rust/worker/tests/brand-parity.mjs "$out"
