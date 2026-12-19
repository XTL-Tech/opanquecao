import json,statistics,subprocess,sys
from pathlib import Path
fixture=Path("core-benchmark-fixture.json")
subprocess.run(["node","scripts/core-benchmark.mjs","prepare",str(fixture)],check=True)
cmd={"javascript":["node","scripts/core-benchmark.mjs","measure",str(fixture),"5000"],"rust":["rust/target/release/examples/core_benchmark",str(fixture),"5000"]}
cmd["wasm"]=["node","scripts/core-benchmark-wasm.mjs",str(fixture),"5000"]
samples={k:[] for k in cmd}
ref=None
sink=None
for i in range(9):
    for lang in (list(cmd)[i%3:]+list(cmd)[:i%3]):
        r=json.loads(subprocess.check_output(cmd[lang],text=True,timeout=60))
        if ref is None:
            ref=r["outputs"]
            sink=r["sink"]
        assert r["outputs"]==ref and r["sink"]==sink, "functional parity failed"
        samples[lang].append(r["metrics"])
report={"scope":"pure catalog projection and cart pricing, in-memory, Node JS vs native Rust release vs Rust WASI release on Node V8, same runner; no HTTP, database, UI, concurrency or commercial traffic","parity":True,"carts":len(ref["carts"]),"lines":sum(map(len,ref["carts"])),"samples":samples,"summary":{}}
for operation in ("catalog","price"):
    old=statistics.median(r[operation]["ns_per_op"] for r in samples["javascript"])
    new=statistics.median(r[operation]["ns_per_op"] for r in samples["rust"])
    report["summary"][operation]={"javascript_ns":old,"rust_ns":new,"speedup":old/new,"latency_reduction_pct":100*(1-new/old)}
    wasm=statistics.median(r[operation]["ns_per_op"] for r in samples["wasm"])
    report["summary"][operation].update({"wasm_ns":wasm,"wasm_speedup":old/wasm,"wasm_latency_reduction_pct":100*(1-wasm/old),"wasm_vs_native_speedup":new/wasm})
print(json.dumps(report,indent=2))
Path("core-benchmark-report.json").write_text(json.dumps(report,indent=2))
