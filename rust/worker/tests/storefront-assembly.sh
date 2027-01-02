#!/usr/bin/env bash
# Assembly can run without the Worker, external services, or local credentials.
set -euo pipefail
cd "$(git -C "$(dirname "${BASH_SOURCE[0]}")" rev-parse --show-toplevel)"
tmp=$(mktemp -d)
trap 'rm -rf -- "$tmp"' EXIT
assembler=rust/worker/hml/assemble-storefront.sh
node rust/worker/hml/checkout-preview-test.mjs
first=${1:-"$tmp/first"}
if [[ $# == 0 ]]; then bash "$assembler" "$first"; fi
bash "$assembler" "$tmp/second"
for name in first second; do
  dir=$tmp/second
  if [[ $name == first ]]; then dir=$first; fi
  (cd "$dir"; find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > "$tmp/$name.sha"
  test -z "$(find "$dir" -type l -print -quit)"
  test ! -e "$dir/baseline"
  test ! -e "$dir/.dev.vars"
  test ! -e "$dir/.wrangler"
  test ! -e "$dir/tests"
  test -s "$dir/termos.html"
  test -s "$dir/privacidade.html"
  grep -q "https://opanquecao.com.br/termos.html" "$dir/sitemap.xml"
  test -s "$dir/img/cardapio-small/c02-p01.webp"
  for photo in cidade panquecao-fachada portal cascata; do
    test -s "$dir/img/nova-hartz-small/$photo.webp"
  done
done
cmp "$tmp/first.sha" "$tmp/second.sha"
# Do not overwrite an output, including a symlink to an absent path.
if bash "$assembler" "$first"; then exit 1; fi
ln -s "$tmp/missing" "$tmp/link"
if bash "$assembler" "$tmp/link"; then exit 1; fi
printf 'Storefront deterministic: %s identical files\n' "$(wc -l < "$tmp/first.sha")"
