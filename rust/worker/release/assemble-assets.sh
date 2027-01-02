#!/usr/bin/env bash
# Unpublished release-candidate assets only; no Worker config, credentials or deploy.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
[[ $# == 1 && -n $1 ]]
out=$(realpath -m -- "$1")
[[ ! -e "$out" && ! -L "$1" ]]
parent=$(dirname -- "$out")
test -d "$parent"
work=$(mktemp -d -- "$parent/.xtl-release.XXXXXXXX")
trap 'rm -rf -- "$work"' EXIT
read -r ref < rust/worker/hml/storefront-source.ref
[[ $ref =~ ^[0-9a-f]{40}$ ]]
bash rust/worker/hml/assemble-storefront.sh --public-candidate "$work/public"
git archive HEAD backoffice/{index.html,style.css,app.js,telegram.html,telegram.css,telegram.js,asaas-return.html} anuncios/{index.html,tv.css,tv.js} | tar -x -C "$work/public"
test -z "$(find "$work/public" -type l -print -quit)"
git show "$ref:vercel.json" > "$work/production-header-source.json"
node --input-type=module - "$work" "$ref" <<'JS'
import fs from 'node:fs';
import {compileAssetPolicy} from './rust/worker/release/asset-policy.mjs';
const [root,ref]=process.argv.slice(2);
const source=JSON.parse(fs.readFileSync(root+'/production-header-source.json'));
const policy=compileAssetPolicy(source);
fs.writeFileSync(root+'/public-header-policy.json',JSON.stringify({version:1,source:ref,policy},null,2)+'\n',{flag:'wx'});
fs.unlinkSync(root+'/production-header-source.json');
JS
node rust/worker/tests/brand-parity.mjs "$work/public"
[[ ! -e "$out" && ! -L "$out" ]]
mv -T --no-clobber -- "$work" "$out"
test ! -e "$work"
