"""Low-volume, read-only HTTP observation. Never sends orders or authentication."""
import hashlib
import json
import math
import pathlib
import statistics
import subprocess
import tempfile
import time

TARGETS = {
    "legacy_site": ("https://opanquecao.vercel.app", ["/", "/api/catalog", "/api/store-status"]),
    "rust_preview": ("https://opanquecao-rust-preview.vercel.app", ["/"]),
    "rust_read_api": ("https://opanquecao-rust-real-api.vercel.app", ["/api/catalog", "/api/store-status"]),
}
ROUNDS = 5

def probe(base, path):
    with tempfile.TemporaryDirectory() as directory:
        body = pathlib.Path(directory) / "body"
        cmd = ["curl", "--silent", "--show-error", "--max-time", "10", "--connect-timeout", "4",
               "--proto", "=https", "--request", "GET", "--compressed",
               "--output", str(body), "--write-out",
               "%{http_code} %{time_starttransfer} %{time_total} %{size_download} %{content_type}", base+path]
        r = subprocess.run(cmd, capture_output=True, text=True, timeout=12, check=False)
        if r.returncode or not body.exists():
            return {"ok": False, "curl_exit": r.returncode}
        status, ttfb, total, size, *mime = r.stdout.split()
        raw = body.read_bytes()
        kind = " ".join(mime)
        valid = False
        signature = None
        if path == "/":
            valid = "text/html" in kind and b"<html" in raw.lower()
        elif "application/json" in kind:
            try:
                v = json.loads(raw)
                if path.endswith("catalog"):
                    valid = isinstance(v, dict) and isinstance(v.get("categorias"), list) and bool(v["categorias"])
                    if valid:
                        signature = hashlib.sha256(json.dumps(v["categorias"], sort_keys=True, ensure_ascii=False).encode()).hexdigest()
                else:
                    valid = isinstance(v, dict) and isinstance(v.get("open"), bool) and v.get("unknown") is not True
                    if valid:
                        signature = json.dumps({k:v.get(k) for k in ("open","reason")},sort_keys=True)
            except (ValueError, TypeError):
                pass
        return {"ok": status=="200" and valid, "status":int(status), "ttfb_ms":round(float(ttfb)*1000,1),
                "total_ms":round(float(total)*1000,1), "bytes":int(float(size)),
                "contract_ok":valid,"signature":signature}

def summarize(rows):
    good = [r for r in rows if r["ok"]]
    result = {"valid":len(good),"attempts":len(rows),"status":[r.get("status",r.get("curl_exit")) for r in rows]}
    if good:
        for key in ("ttfb_ms","total_ms","bytes"):
            x = sorted(r[key] for r in good)
            result[key] = {"median":statistics.median(x),"max":max(x)}
        result["signatures"] = sorted({r["signature"] for r in good if r["signature"] is not None})
    return result

def main():
    series = {name+path: [] for name,(_,paths) in TARGETS.items() for path in paths}
    entries = [(n,b,p) for n,(b,ps) in TARGETS.items() for p in ps]
    for i in range(ROUNDS):
        for name,base,path in (entries if i%2==0 else list(reversed(entries))):
            series[name+path].append(probe(base,path))
            time.sleep(0.5)
    results={k:summarize(v) for k,v in series.items()}
    pairs={}
    for path in ("/api/catalog","/api/store-status"):
        old=results["legacy_site"+path];new=results["rust_read_api"+path]
        comparable = old["valid"]==new["valid"]==ROUNDS and len(old.get("signatures",[]))==1 and old.get("signatures")==new.get("signatures")
        pairs[path]={"equivalent_public_response":comparable}
        if comparable:
            a=old["total_ms"]["median"];b=new["total_ms"]["median"]
            if a>0:pairs[path]["median_latency_change_pct"]=round((b/a-1)*100,2)
    report={"method":"sequential HTTPS GET, fresh curl processes, 5 interleaved rounds, one runner; no load or browser metrics",
            "results":results,"pairs":pairs}
    print(json.dumps(report,ensure_ascii=False,indent=2))
    pathlib.Path("xtl-http-benchmark.json").write_text(json.dumps(report,ensure_ascii=False,indent=2))
if __name__=="__main__":
    main()
