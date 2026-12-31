#!/usr/bin/env bash
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
export WRANGLER_SEND_METRICS=false
node rust/worker/edge/test.mjs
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
"$wrangler" dev --local --ip 127.0.0.1 --port 8796 --config "$work/wrangler.json" &
pid=$!
curl -fsS --retry 20 --retry-delay 1 --retry-connrefused http://127.0.0.1:8796/health >/dev/null
node rust/worker/edge/smoke.mjs
