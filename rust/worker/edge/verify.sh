#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export WRANGLER_SEND_METRICS=false
node rust/worker/edge/test.mjs
node rust/worker/edge/hml-guard-test.mjs
node rust/worker/edge/release-features-test.mjs
for test in after-sales asaas-sandbox-matrix backoffice-otp live-bi-comandas management-reports neon-backoffice operational-roles telegram-approval telegram-daily telegram-panel; do
  node "tests/$test.cjs"
done
work=$(mktemp -d)
pid=''
cleanup() {
  if [[ -n $pid ]]; then kill "$pid" 2>/dev/null || true; wait "$pid" || true; fi
  rm -rf -- "$work"
}
trap cleanup EXIT
bash rust/worker/edge/assemble.sh "$work/public"
node - "$work" <<'JS'
const fs=require('node:fs'),work=process.argv[2];
const c=JSON.parse(fs.readFileSync('wrangler.hml.jsonc','utf8'));
c.assets.directory=work+'/public';
c.main=process.cwd()+'/'+c.main;
fs.writeFileSync(work+'/wrangler.json',JSON.stringify(c));
JS
wrangler="$PWD/node_modules/.bin/wrangler"
"$wrangler" deploy --dry-run --config "$work/wrangler.json" --outdir "$work/bundle"
node - "$work" <<'JS'
const fs=require("node:fs"),work=process.argv[2];
const c=JSON.parse(fs.readFileSync(work+"/wrangler.json","utf8"));
c.vars.XTL_HML_LOCAL_TEST="true";
c.vars.XTL_HML_ACCESS_SECRET="a".repeat(64);
fs.writeFileSync(work+"/wrangler-local.json",JSON.stringify(c));
JS
"$wrangler" dev --local --ip 127.0.0.1 --port 8796 --config "$work/wrangler-local.json" &
pid=$!
curl -fsS -u "xtl-hml:$(printf 'a%.0s' {1..64})" --retry 20 --retry-delay 1 --retry-connrefused http://127.0.0.1:8796/health >/dev/null
node rust/worker/edge/smoke.mjs
# Exercise the actual Rust/WASM boundary with packed flags, and fail closed
# before any asset or API when the packed document is invalid. No network/DB
# secrets are used; local origin checks still prevent panel access.
kill "$pid"; wait "$pid" || true; pid=''
node rust/worker/edge/release-runtime-smoke.mjs prepare "$work/wrangler-local.json"
for mode in compact invalid; do
  "$wrangler" dev --local --ip 127.0.0.1 --port 8796 --config "$work/wrangler-local-$mode.json" &
  pid=$!
  curl -sS --retry 20 --retry-delay 1 --retry-connrefused http://127.0.0.1:8796/health >/dev/null
  node rust/worker/edge/release-runtime-smoke.mjs "$mode"
  kill "$pid"; wait "$pid" || true; pid=''
done
# Preserve the exact integrated dry-run alongside the separate visual baseline.
if [[ ${GITHUB_ACTIONS:-} == true && -n ${RUNNER_TEMP:-} ]]; then
  node - "$work" <<'JS'
const fs=require('node:fs'),work=process.argv[2];
const c=JSON.parse(fs.readFileSync(work+'/wrangler.json','utf8'));
const entry=fs.readdirSync(work+'/bundle').filter(name=>/\.(?:mjs|js)$/.test(name));
if (entry.length!==1) throw Error('Missing bundled entry');
c.main='./bundle/'+entry[0];
c.assets.directory='./public';
c.no_bundle=true;
c.find_additional_modules=true;
c.rules=[{type:'CompiledWasm',globs:['**/*.wasm'],fallthrough:true}];
fs.writeFileSync(work+'/wrangler.json',JSON.stringify(c,null,2));
JS
  test -z "$(find "$work/public" "$work/bundle" -type l -print -quit)"
  if grep -aFrq '/__qa/' "$work/bundle"; then exit 1; fi
  tar -C "$work" --exclude='*.map' -czf "$RUNNER_TEMP/edge-hml.tar.gz" wrangler.json public bundle
fi
