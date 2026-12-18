# Runtime benchmarks

On macOS arm64 with Python and tiktoken 0.14.0, run the following from the checkout.

```sh
pnpm build
scratch=$(mktemp -d)
bash scripts/stage-desktop-runtime.sh "$scratch/runtime"
python3 scripts/benchmark.py "$scratch/runtime" > "$scratch/result.json"
```

The staged Node 24.23.0 daemon starts with a temporary home, system PATH, tour mode and no providers. Fresh and restart measure a new database and a second process using that database. Neither flushes OS caches or includes the desktop. Each has five one-second samples after five seconds of settling. Triples give process count, summed RSS in KiB (shared pages may count twice) and summed ps CPU percentage. Treat small changes in timings and CPU as noise. Runtime bytes count logical files and the tar gzip estimate excludes the native shell. A cached baseline build omitted tsbuildinfo files present after compilation.

The synthetic in-memory store has no views. The socket stand-in counts sends after closing 100 subscriptions. A worker completes after 30,000 100-character deltas. Five samples time backlog retrieval and JSON encoding, excluding network and rendering. Token estimates use o200k_base for static instructions only. They exclude provider formatting, tool definitions, history and caching.

| Phase | Fresh / restart ms | Stale sends | Reply | Runtime gzip bytes | Worker / chief / project tokens |
|---|---|---|---|---|---|
| [0 baseline 3ad9305b](phase-0.json) | 337 / 312 | 100 | missing | 75,991,040 | 472 / 814 / 789 |
| [1 subscriptions and evidence](phase-1.json) | 310 / 328 | 0 | DONE | 76,247,040 | 472 / 814 / 789 |

Phase 1 eliminated all 100 stale sends and restored the reply. Relative to phase 0, fresh start changed by −27 ms and restart by +16 ms in single samples. The runtime archive grew by 256,000 bytes. Initial backlog remained 8,749,094 bytes.

[Phase 1 under load](phase-1-loaded.json) repeats the benchmark after shortening the latest-run lookup for the source-size check. The full test suite was running concurrently. Fresh/restart rose to 687/865 ms, so exclude this sample from idle timing comparisons. Both functional outcomes and compressed size matched.
