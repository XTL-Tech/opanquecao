import os
import time
import json
import statistics
from pathlib import Path

fixture = "core-benchmark-fixture.json"
commands = {
    "javascript": ["node", "scripts/core-benchmark.mjs",
                   "measure", fixture, "5000"],
    "rust": ["rust/target/release/examples/core_benchmark",
             fixture, "5000"],
    "wasm": ["node", "scripts/core-benchmark-wasm.mjs",
             fixture, "5000"]
}

def measure(cmd):
    start = time.perf_counter()
    pid = os.posix_spawnp(
        cmd[0], cmd, os.environ,
        file_actions=[
            (os.POSIX_SPAWN_OPEN, 1, "/dev/null", os.O_WRONLY, 0)
        ]
    )
    _, status, usage = os.wait4(pid, 0)
    elapsed = time.perf_counter() - start

    if os.waitstatus_to_exitcode(status) != 0:
        raise RuntimeError("Benchmark process failed")

    return {
        "elapsed_ms": elapsed * 1000,
        "cpu_total_ms": (usage.ru_utime + usage.ru_stime) * 1000,
        "cpu_user_ms": usage.ru_utime * 1000,
        "cpu_system_ms": usage.ru_stime * 1000,
        "peak_rss_mib": usage.ru_maxrss / 1024,
        "minor_page_faults": usage.ru_minflt,
        "major_page_faults": usage.ru_majflt,
        "voluntary_context_switches": usage.ru_nvcsw,
        "involuntary_context_switches": usage.ru_nivcsw
    }

samples = {name: [] for name in commands}
names = list(commands)

for i in range(9):
    for name in names[i % 3:] + names[:i % 3]:
        samples[name].append(measure(commands[name]))

summary = {
    name: {
        metric: statistics.median(row[metric] for row in rows)
        for metric in rows[0]
    }
    for name, rows in samples.items()
}

report = {
    "scope": "Full process lifecycle, sequential execution, Linux wait4",
    "rounds_per_implementation": 9,
    "timed_operations_per_process": 10000,
    "warmup_operations_per_process": 3000,
    "samples": samples,
    "summary": summary
}

Path("core-benchmark-resources-report.json").write_text(
    json.dumps(report, indent=2)
)

print(json.dumps(summary, indent=2))
