#!/usr/bin/env bash
# Separate offline candidate: never invoke Wrangler deploy or publish static files.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
read -r ref < rust/worker/hml/storefront-source.ref
[[ $ref =~ ^[0-9a-f]{40}$ ]]
git show "$ref:vercel.json" > "$work/source.json"
bash rust/worker/hml/assemble-storefront.sh --pristine "$work/pristine"
for mode in first second; do
  bash rust/worker/release/assemble-assets.sh "$work/$mode"
  node rust/worker/release/asset-test.mjs "$work/$mode" "$work/pristine" "$work/source.json"
  (cd "$work/$mode"; find . -type f -print0 | LC_ALL=C sort -z | xargs -0 sha256sum) > "$work/$mode.sha"
done
cmp "$work/first.sha" "$work/second.sha"
echo "Public candidate: $(wc -l < "$work/first.sha") byte-identical files across two builds"
node rust/worker/release/verify-commercial-core-plan.mjs
bash rust/worker/release/verify-candidate-runtime.sh "$work/first"
# Only the distinct candidate artifact; it has no worker entrypoint or deploy configuration.
if [[ -n ${XTL_RELEASE_ASSET_OUTPUT:-} ]]; then
  mkdir -m 700 "$XTL_RELEASE_ASSET_OUTPUT"
  out=$(realpath "$XTL_RELEASE_ASSET_OUTPUT")
  tar -C "$work/first" -czf "$out/public-assets-candidate.tar.gz" public public-header-policy.json
  cp "$work/first.sha" "$out/FILES-SHA256SUMS"
  (cd "$out"; sha256sum public-assets-candidate.tar.gz > SHA256SUMS; sha256sum -c SHA256SUMS)
fi
