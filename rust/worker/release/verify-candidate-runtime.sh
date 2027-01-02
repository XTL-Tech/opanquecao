#!/usr/bin/env bash
# Build a NON-DEPLOYABLE candidate using the same Rust WASM already compiled by CI.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"
candidate=$(realpath "$1")
rustbuild=$(realpath "${XTL_RELEASE_RUST_BUILD:-rust/worker/build}")
[[ -f "$rustbuild/worker/shim.mjs" && -s "$rustbuild/index_bg.wasm" ]]
cmp cardapio.json "$candidate/public/cardapio.json"
work=$(mktemp -d)
trap 'rm -rf -- "$work"' EXIT
node --input-type=module - "$work" "$candidate" "$rustbuild" <<'JS'
import fs from 'node:fs';
import path from 'node:path';
const [root,candidate,rustbuild]=process.argv.slice(2);
const policy=JSON.parse(fs.readFileSync(candidate+'/public-header-policy.json'));
const list=dir=>fs.readdirSync(dir,{withFileTypes:true}).flatMap(e=>{
 const p=path.join(dir,e.name);if(e.isSymbolicLink())throw Error('Asset symlink');return e.isDirectory()?list(p):[p];
});
const paths=list(candidate+'/public').map(f=>'/'+path.relative(candidate+'/public',f)).sort();
const gate=path.resolve('rust/worker/release/candidate-gate.mjs');
const shim=rustbuild+'/worker/shim.mjs';
const entry='import RustWorker from '+JSON.stringify(shim)+';\nimport {createCandidateHandler} from '+JSON.stringify(gate)+';\n'+
 'const fetch=createCandidateHandler({policy:'+JSON.stringify(policy.policy)+',paths:'+JSON.stringify(paths)+
 ',nativeCatalog:(req,env,ctx)=>new RustWorker(ctx,env).fetch(req)});\nexport default {fetch};\n';
fs.writeFileSync(root+'/entry.mjs',entry);
fs.writeFileSync(root+'/wrangler.json',JSON.stringify({name:'opanquecao-public-candidate-offline',main:root+'/entry.mjs',
  compatibility_date:'2026-12-19',compatibility_flags:['nodejs_compat'],workers_dev:false,preview_urls:false,
  vars:{XTL_RELEASE_STAGE:'candidate-readonly-v1',XTL_PUBLIC_ORIGIN:'https://opanquecao.com.br'},
  assets:{directory:candidate+'/public',binding:'ASSETS',run_worker_first:true,html_handling:'none',not_found_handling:'none'}}));
JS
node rust/worker/release/candidate-gate-test.mjs
WRANGLER_SEND_METRICS=false "$PWD/node_modules/.bin/wrangler" deploy --dry-run --config "$work/wrangler.json" --outdir "$work/bundle"
node rust/worker/release/candidate-runtime-test.mjs "$work/bundle" "$candidate/public"
