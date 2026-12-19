import json
import statistics
import subprocess
import sys
from pathlib import Path

levels = (10000, 25000, 50000, 100000)
iterations = int(sys.argv[1])

if iterations not in levels:
    raise SystemExit("Invalid scale level")

fixture = "core-benchmark-fixture.json"
rounds = 3

commands = {
    "javascript": [
        "node", "scripts/core-benchmark.mjs",
        "measure", fixture, str(iterations)
    ],
    "rust": [
        "rust/target/release/examples/core_benchmark",
        fixture, str(iterations)
    ],
    "wasm": [
        "node", "scripts/core-benchmark-wasm.mjs",
        fixture, str(iterations)
    ]
}

samples = {name: [] for name in commands}
names = list(commands)
reference = None

for i in range(rounds):
    for name in names[i % 3:] + names[:i % 3]:
        print(
            f"XTL SCALE | {iterations} | "
            f"round {i + 1}/{rounds} | {name}",
            flush=True
        )

        result = json.loads(subprocess.check_output(
            commands[name], text=True, timeout=180
        ))

        current = (result["outputs"], result["sink"])

        if reference is None:
            reference = current

        if current != reference:
            raise SystemExit(f"FAIL: parity | {name}")

        for operation in ("catalog", "price"):
            metric = result["metrics"][operation]
            if metric["iterations"] != iterations:
                raise SystemExit("FAIL: iteration count")

        samples[name].append(result["metrics"])

summary = {}

for operation in ("catalog", "price"):
    medians = {
        name: statistics.median(
            row[operation]["ns_per_op"]
            for row in rows
        )
        for name, rows in samples.items()
    }

    summary[operation] = {
        "median_ns_per_op": medians,
        "rust_speedup": medians["javascript"] / medians["rust"],
        "wasm_speedup": medians["javascript"] / medians["wasm"]
    }

report = {
    "scope": "Sequential computational scale benchmark",
    "iterations_per_operation": iterations,
    "rounds_per_implementation": rounds,
    "timed_operations": iterations * 2 * rounds * 3,
    "warmup_operations": 1500 * 2 * rounds * 3,
    "parity": True,
    "samples": samples,
    "summary": summary
}

path = Path(
    "docs/benchmarks/2026-12-19-xtl-mini"
) / f"scale-{iterations}.json"

with path.open("x") as output:
    json.dump(report, output, indent=2)

print(json.dumps(summary, indent=2))
print(f"PASS: {report['timed_operations']} timed operations")
print(f"PASS: evidence saved to {path}")
