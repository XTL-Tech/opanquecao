#!/usr/bin/env python3
"""Hard gate for commercial release. Does not deploy or change any data."""
import argparse
import json
import re
import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[1]
REQUIRED = {
    "catalog", "store-status", "customer-account", "backoffice",
    "delivery-status", "order-config", "whatsapp-intent", "telegram-approval",
    "payments", "health", "customer-interface", "erp-interface",
}
REQUIRED_GATES = {
    "visual_parity", "complete_control_tests", "security_audit",
    "production_configuration", "data_integrity", "backup_restore", "release_artifact",
}
DENIED_NAME = re.compile(r"(^|[._/-])(demo(?:nstration)?|mock|fixtures?|seed|sandbox)([._/-]|$)", re.I)
DENIED_MARKER = re.compile(rb'["\x27](?:/api/demo-(?:orders|operations)|__Host-panq_hml)["\x27]|["\x27]simulated["\x27]\s*:\s*true|Somente demonstra\xc3\xa7\xc3\xa3o|Dados fict\xc3\xadcios', re.I)
parser = argparse.ArgumentParser()
parser.add_argument("--artifact", type=Path, help="Final assembled deployment root, not the source repository")
args = parser.parse_args()
manifest = json.loads((ROOT / "rust/production-release.json").read_text(encoding="utf-8"))
errors = []
if manifest.get("stage") != "production" or manifest.get("backend") != "real":
    errors.append("Production requires explicit real backend.")
caps = manifest.get("capabilities", [])
names = [c.get("name") for c in caps]
if set(names) != REQUIRED or len(names) != len(REQUIRED):
    errors.append("Capability inventory is missing, duplicated or unexpected.")
for c in caps:
    n = c.get("name")
    if c.get("state") != "verified_real":
        errors.append(f"{n}: {c.get('state')} (not verified real)")
    src = c.get("source")
    if not isinstance(src, str) or not (ROOT / src).is_file():
        errors.append(f"{n}: real source missing")
    evidence = c.get("evidence")
    if not isinstance(evidence, dict) or not all(evidence.get(k) for k in ("commit", "test_run", "deployment", "integration")):
        errors.append(f"{n}: missing release-specific integration evidence")
gates = manifest.get("gates", {})
for name in sorted(REQUIRED_GATES):
    if gates.get(name) is not True:
        errors.append(f"Release gate not approved: {name}")
for path in ("rust/Cargo.lock", "rust/server/Cargo.lock"):
    if not (ROOT / path).is_file():
        errors.append(f"Reproducible dependency lock missing: {path}")
if args.artifact is None:
    errors.append("Final release artifact missing; source approval alone is insufficient.")
elif not args.artifact.is_dir():
    errors.append("Final artifact root does not exist.")
else:
    count = 0
    for f in args.artifact.rglob("*"):
        rel = f.relative_to(args.artifact).as_posix()
        if DENIED_NAME.search(rel):
            errors.append(f"Forbidden demonstration/test artifact: {rel}")
        if f.is_symlink():
            errors.append(f"Symlink requires explicit review: {rel}")
            continue
        if not f.is_file():
            continue
        count += 1
        if f.suffix.lower() in {".js", ".mjs", ".html", ".json", ".wasm", ".rs", ".txt"}:
            with f.open("rb") as h:
                previous = b""
                while chunk := h.read(65536):
                    if DENIED_MARKER.search(previous + chunk):
                        errors.append(f"Forbidden demonstration runtime marker: {rel}")
                        break
                    previous = chunk[-256:]
    if count == 0:
        errors.append("Final artifact is empty.")
if errors:
    print("XTL PRODUCTION RELEASE BLOCKED")
    for e in errors:
        print(" -", e)
    sys.exit(1)
print("XTL release evidence and static artifact preflight passed. Separate live smoke and authorized promotion remain required.")
