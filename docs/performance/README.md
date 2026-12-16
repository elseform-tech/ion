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

## Full package series

| Phase | Fresh / restart ms | Idle RSS MiB / CPU % | Staged bytes | Archive Δ previous / base | First open bytes | Worker / chief / project |
|---|---|---|---|---|---|---|
| [0 Baseline](phase-0.json) | 337 / 312 | 141.1 / 0.1 | 251,914,931 | +0 / +0 | 8,749,094 | 472 / 814 / 789 |
| [1 Subscriptions and reports](phase-1.json) | 310 / 328 | 141.1 / 0.0 | 252,971,510 | +256,000 / +256,000 | 8,749,094 | 472 / 814 / 789 |
| [2 Connected Apps](phase-2.json) | 391 / 631 | 92.0 / 0.0 | 252,989,508 | +0 / +256,000 | 8,749,094 | 334 / 814 / 789 |
| [3 Packaging](phase-3.json) | 506 / 359 | 140.2 / 0.0 | 162,212,618 | -26,880,000 / -26,624,000 | 8,749,094 | 334 / 814 / 789 |
| [4 Recent history](phase-4.json) | 429 / 437 | 118.4 / 0.6 | 162,213,671 | +0 / -26,624,000 | 135,975 | 334 / 814 / 789 |
| [5 Paged rebuild](phase-5.json) | 6817 / 3408 | 108.6 / 1.5 | 162,213,890 | +0 / -26,624,000 | 135,975 | 334 / 814 / 789 |
| [6 Delegation](phase-6.json) | 460 / 445 | 141.4 / 0.0 | 162,214,230 | +0 / -26,624,000 | 135,975 | 366 / 815 / 790 |

These are synthetic local macOS arm64 measurements. Phases 2–6 use an isolated copy rebuilt from phase 1 with the full package runtime and cumulative source changes. The UI lazy import was already present in that copy at phase 2. UI code is outside the staged daemon and CLI workload. Later routing hardening, tests and review copy edits postdate that series. Other builds, tests and model evaluations ran concurrently. Phase 5 in particular was heavily loaded. A single fresh home and one restart cannot establish a startup improvement.

The subscription test went from 100 stale sends to zero in phase 1. The final worker reply changed from missing to DONE and stayed present. Phase 3 removed 26,880,000 archive bytes from phase 2. Phase 4 sent a single 500-event batch, about 64 times fewer encoded bytes for first open than the original 30,002-event stream. Explicit older retrieval still requests the whole log. Full-history encoding and initial batch encoding are distinct measurements. The replay check preserved all 1,001 events across three pages. The fixture database remained 11,350,016 bytes throughout. No records were purged.

The archive is the staged runtime, excluding the native app, signing and DMG. Idle samples are medians after restart, summing daemon and descendant RSS and CPU. RSS can double count shared pages. No GUI idle or end-to-end rendering speed claim follows. Token counts estimate static instructions only. New tool schemas and app-specific instructions cost additional context. These data do not establish an overall 10× gain or a need for a Rust rewrite.

## Sequential repeat

One additional pair per staged runtime, in order. Other work was running on this machine. Values are fresh / restart in milliseconds. RSS sums the process tree at restart and uses the median of five samples.

| Phase | Ready | Δ previous | Δ baseline | RSS MiB |
|---|---|---|---|---|
| 0 | 1174 / 527 | +0 / +0 | +0 / +0 | 140.8 |
| 1 | 650 / 842 | -524 / +315 | -524 / +315 | 148.5 |
| 2 | 746 / 452 | +96 / -390 | -428 / -75 | 106.6 |
| 3 | 970 / 322 | +224 / -130 | -204 / -205 | 141.6 |
| 4 | 725 / 380 | -245 / +58 | -449 / -147 | 141.5 |
| 5 | 572 / 420 | -153 / +40 | -602 / -107 | 141.5 |
| 6 | 576 / 374 | +4 / -46 | -598 / -153 | 141.2 |

[Final combined build](phase-6-final.json) after search, worker tool recognition and generated package update fixes measured 330 / 361 ms. Its archive remained 49,367,040 bytes, down 35.0% from baseline. The repeat did not reproduce the phase 5 spike. Readiness time and RSS remain inconclusive. The 64.3× reduction applies to the initial history payload only. Loading older events requests the full history.

### Review build 75382be5

[Three paired runs and native package sizes](../design/evidence/ion-performance/bench86.txt) compare the release .67 runtime to 3ad9305b after the live suites finished. Median fresh daemon readiness changed from 309 to 328 ms and restart from 329 to 319 ms. Compressed runtime fell 35%. The recent-history query and encoding fell from 81.81 to 22.00 ms. Idle RSS stayed close. This measures the daemon. Native first paint and rendering remain open.
