# `v4_3` Launch Coordinator Operational Handoff (DO NOT LAUNCH NOW — Dot Launches at `14:00 AST`)

**Status:** **ISOLATED LAB ONLY — ZERO network calls, NOT launched, zero production edits/restarts.** `v4_2/`, `v4_1/`, `v4/`, `PID 12883`, `PID 8711`, and frozen `C1`/`C2`/`S1` are completely untouched.

- **Scheduled prospective start:** **`2026-12-29T18:00:00.000Z` (`14:00 AST`)**.
- **Dashboard health URL verified against `server.js:110` & `src/config.js:2`:** `http://127.0.0.1:3040/api/health`.

## 1. Exact One-Line `START` and `STOP` Commands (Run From Repo Root After Dot Verification)

```bash
# START (single persistent coordinator, observer -> followup tick -> observer, >=60s spacing, rolling <=32 req/60s):
nohup node research/vanilla_timing_lab/v4_3/coordinator_v4_3.mjs --allow-network-reviewed --prereg research/vanilla_timing_lab/v4_3/PREREG_LOCK_v4_3.json --root-dir research/vanilla_timing_lab/v4_3/run_state --tape-dir "$HOME/token_scanner_cache/live_tape_v2_2" --dashboard-url http://127.0.0.1:3040/api/health --interval-ms 60000 >> research/vanilla_timing_lab/v4_3/run_state/coordinator.out.log 2>&1 &

# STOP (graceful SIGTERM — waits for active tick, flushes checkpoint/logs, releases coordinator.pid, leaves PID 12883 & PID 8711 untouched):
kill -TERM "$(cat research/vanilla_timing_lab/v4_3/run_state/coordinator.pid)"
```

*(Coordinator refuses to start without `--allow-network-reviewed` [exit `2`], refuses on hash mismatch [exit `3`], blocks duplicate instances via atomic `wx` `coordinator.pid`, and makes zero network calls before `2026-12-29T18:00:00.000Z` even if started early.)*

## 2. Files & SHA-256 Hashes (`v4_3` `6/6` lock verified; `v4_2` `6/6` immutable)

| File | SHA-256 |
| --- | --- |
| [PREREG_LOCK_v4_3.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/PREREG_LOCK_v4_3.json) | `437389477ce689d37aba91dd8ea63661b7ce9ab142b32785e2a1b055cc71bb4b` |
| [funding_reconciler_v4_3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/funding_reconciler_v4_3.mjs) | `4fdf3cd516b23e05b561a1c96be1a948b2d5168e8b5128b995cb7983874bc21b` |
| [followup_runner_v4_3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/followup_runner_v4_3.mjs) | `9d9b4742dfbe0eec754382116d505218fdfd9efe74d578823cb85336ee22754c` |
| [observer_v4_3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/observer_v4_3.mjs) | `58ad94c4c27c1d9d15cf2c0762f8ee892551f6ff00dadf7bb754973fc1e171e6` |
| [coordinator_v4_3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/coordinator_v4_3.mjs) | `a24b464074c23d29a7314fe4729641d846daeec7952fb75b3fc5a3a138b62bfa` |
| [test_v4_3_suite.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/test_v4_3_suite.mjs) | `2bb24414784183ed1a655014899002ca185259caabb79b1ba1fd411d5d556172` |
| [bench_v4_3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_3/bench_v4_3.mjs) | `fd14b7397f7509ba62ec0783c570306fef2b8696d172978d6049cb5141aec174` |

## 3. Fixes Verified (`9/9 PASS` + `20`-Tick Sustained Bench)
- **Bug caught & fixed during `K3`:** `emit('LATE_EVENT_DETECTED', ..., { kind: ev.kind })` had `...payload` overwrite `kind`; renamed to `eventKind`.
- **Response-completion timestamp (`K2`):** `followup_runner_v4_3.mjs` stamps `responseReceivedWallMs` and `availableAtMs` **after** `res.json()` resolves (batch `observedWallMs = finishedWallMs`); `fundingCoverageRanges` uses exact request horizon `[fStart, fEnd, recvMs]`.
- **Late older event guard (`K3`):** monotone `lastAvailableAtMs` watermark + explicit `LATE_EVENT_DETECTED` event; never silently rewrites earlier decisions.
- **Book acquisition provenance (`K4`):** strictly reads explicit `bookObservedWallMs` / `obFetchedAtMs` / `obSummary.fetchedAtMs` (never candle age!); missing/stale/cross-venue falls back transparently to precommitted `NEXT_FULL_1M_OPEN_SLIP` (primary cohort = `strictFullBarVerified`, `depthMidBarDiagnostics` kept separate).
- **Rolling `32 req/60s` + `60s` launch spacing + backoff persisted across restarts (`K5`).**
- **Single lock, CLI refusal (`exit 2`), hash gate (`K1`, `K6`), health/disk/RSS self-stop (`K7`), `14:00 AST` start gate (`K8`), full `observer → followup tick → observer` loop (`K9`).**
- **Sustained `20`-tick benchmark (`bench_v4_3.mjs`, `80` real-density anonymized `v2.2` cycles):** `avgGzBytesPerCycle = 25,307`, `rssStart = 87.3 MiB → rssEnd = 113.9 MiB` (`heapUsedEnd = 24.5 MiB`), `avgTickWallMs = 7.45 ms` (`max = 14.02 ms`), `totalCpu = 466.4 ms`, `rollingCap32Respected = true`.
