#!/usr/bin/env bash
# Reproducible storefront assembly. No server, QA tests, secrets or deploy.
set -euo pipefail
root=$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)
cd "$root"
read -r ref < rust/worker/hml/storefront-source.ref
[[ $ref =~ ^[0-9a-f]{40}$ ]]
mode=optimized
if [[ ${1:-} == --pristine ]]; then mode=pristine; shift; fi
if [[ ${1:-} == --public-candidate ]]; then mode=public-candidate; shift; fi
if [[ $# != 1 || -z $1 ]]; then
  echo "Usage: $0 [--pristine|--public-candidate] <new-output-directory>" >&2
  exit 2
fi
out=$(realpath -m -- "$1")
if [[ -e $out || -L $1 ]]; then
  echo "Output directory must not already exist" >&2
  exit 2
fi
parent=$(dirname -- "$out")
test -d "$parent"
git cat-file -e "$ref^{commit}"
tmp=$(mktemp -d -- "$parent/.xtl-storefront.XXXXXXXX")
trap 'rm -rf -- "$tmp"' EXIT
git archive "$ref" ai categorias favicons img accessibility.css cardapio.json cart.mjs category-page.css category-page.js customer-account-client.mjs customer-account.css customer-account.mjs customer-club.mjs customer-wallet.mjs delivery-areas.json franquias.html fulfillment.mjs gourmet-slider.js gourmet.css index.html llms-full.txt llms.txt local-icon.svg local-order.css local-worker.js local.webmanifest meta-pixel.js minha-conta.html order-catalog.mjs partners-config.mjs partners.mjs payment.mjs privacidade.html termos.html robots.txt sitemap.xml store-hours-client.mjs turismo-nova-hartz.css turismo-nova-hartz.html visual-release.css whatsapp-order.mjs | tar -x -C "$tmp"
test -s "$tmp/index.html"
test -z "$(find "$tmp" -type l -print -quit)"
if [[ $mode == optimized ]]; then
  node rust/worker/hml/prepare-mobile.mjs "$tmp"
elif [[ $mode == public-candidate ]]; then
  node rust/worker/hml/prepare-mobile.mjs "$tmp" --public-candidate
fi
if [[ -e $out || -L $out ]]; then exit 2; fi
mv -T --no-clobber -- "$tmp" "$out"
test ! -e "$tmp"
