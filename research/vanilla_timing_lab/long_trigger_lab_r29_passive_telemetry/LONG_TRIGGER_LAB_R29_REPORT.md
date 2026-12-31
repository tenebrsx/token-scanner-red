# Long Trigger Lab R29 — Passive Telemetry Hook (Recording Only)

**Date:** `2026-12-29` (`UTC 2026-12-30T02:25Z`)  
**Scope:** Strictly **RECORDING ONLY**. Zero new paper trades, zero veto activation, zero changes to existing Wallet A, `#1–#56` books, strategy/ML/risk logic, `liveTape.js`, or prior labs (`R1–R28`). Zero extra HTTP/WS connections. No restart performed on live `server.js` (`PID 76224`).

---

## 1. Files Added / Edited

| Action | File | SHA-256 | Notes |
| --- | --- | --- | --- |
| **Added** | `src/engine/r29PassiveTelemetry.js` | `0fec256836804820596165acc5d6b6db6e7686177c47c9a7219c0f50e2e61275` | Pure passive telemetry writer; reuses existing in-memory `feed`, `results`, `systemicBreadth` without mutating them |
| **Edited (+2 lines)** | `src/engine/scanner.js` | `49219c65...be6833` → `d7f8f64f93a8bab77aea9c6580edf9e8ea3ee0192d1b458e41780e056963a287` | Line `11`: `import { recordR29PassiveTelemetryCycle } from './r29PassiveTelemetry.js';`<br>Line `212`: `recordR29PassiveTelemetryCycle({ feed, results, systemicBreadth, nowMs }).catch(() => {});` (inside `if (!feed.isFallback && feed.source !== 'sim')`, right after `recordLiveTapeCycle`) |
| **Added** | `research/vanilla_timing_lab/long_trigger_lab_r29_passive_telemetry/test_r29_passive_telemetry.mjs` | `3ab001d891809613ae31cf69bf8099a8584d7145fdf947a4e054812ef938c807` | Offline unit test suite (run under `--max-old-space-size=64`) |
| **Added** | `research/vanilla_timing_lab/long_trigger_lab_r29_passive_telemetry/protected_hashes_before.json` / `protected_hashes_after.json` | — | `8/9` protected files unchanged; only `src/engine/scanner.js` changed by the 2-line passive hook |

### Unchanged Protected Files (`8/9` exact SHA-256 match)
- `src/engine/stateMachine.js` (`636ff6fd...21fd8`)
- `src/engine/walletAMlMonitor.js` (`040d4247...23be`)
- `src/engine/mathIndicators.js` (`b8d49ce0...a664`)
- `src/exchanges/aggregator.js` (`4a6e3d28...7ca`)
- `src/backtest/paperLogger.js` (`8dce9762...a681`)
- `src/engine/liveTape.js` (`fa3415d9...776`)
- `src/config.js` (`9501347f...cacf`)
- `models/wallet_a_monitor_v2.json` (`59fb29b1...376af`)

---

## 2. Schema & Provenance (No Proxies, Explicit Gaps)

Output path: `~/token_scanner_cache/r29_passive_telemetry/YYYY-MM-DD.r29.jsonl.gz` (multi-member RFC-1952 gzip; one JSON line per cycle, `schema: "r29_passive_telemetry_v1"`).

Complements `live_tape_v2_2` (`2026-12-29.v2_2.jsonl.gz`: `25M`, `2026-12-30.v2_2.jsonl.gz`: `8.6M` so far) without duplicating candles or order books:
- **`nativeBreadth`**: existing `systemicBreadth` (`activeCount`, `flushBreadthPct`, `regime`).
- **`breadthM15Strict` / `breadthM8Strict`**: fail-closed dual breadth (`-15% / qv24 >= $1M / flatBars < 6` and `-8% / qv24 >= $1M`). Excludes unknown `ret24Pct`/`quoteVolume24h`/`flatBars` (logged in `excludedUnknown`, `excludedLowQv`, `excludedFlat`), requires `activeCount >= 20`, and **blocks `feed.snapshots` fallback** (`flushBreadthPct: null`). Never substitutes `33.3%`.
- **`roster` / `rosterCount`**: broader eligible `feed.universeRows` with `qv24 >= $1M` as compact tuples `[sym, source, price, ret24Pct, round(qv24), oiUsd, fundingRate, flatBars]`, hard-capped at `400` rows (`rosterCount` preserves the uncapped count so any truncation is visible).
- **`btcCtx`**: causal `ret1hPct` / `ret4hPct` computed ONLY if `BTCUSDT` is genuinely present in `feed.universeRows`. Because `src/exchanges/aggregator.js:101` executes `if (sym === 'BTCUSDT') continue;` inside `mergeUniverseMaps`, `btcCtx` will honestly log `{ available: false, reason: "NO_BTC_IN_FEED" }` under `auto` mode — zero fabrication.
- **`snapshots`**: per-snapshot provenance (`hasSpot`, `spotSrc`, `spotCvdBlend`, `spotTakerBuySharePct`, `perpCvdBlend`, `basisPct`, `oiUsd`, `oiChgVenueNative`, `oiChg1hCausal`, `oiChg4hCausal`, `fr`, `nextFtMs`, `stateCode`, `missing`). Missing real spot sets `spotCvdBlend: null` and `basisPct: null`; missing prior same-venue samples set `oiChg1hCausal` / `oiChg4hCausal` to `null`.
- **`schemaGaps`** (always explicitly emitted):
  - `NO_CLOSED_1M_SPOT_TAKER_STREAM`
  - `NO_CLOSED_1M_PERP_TAKER_STREAM`
  - `NO_15M_SPOT_QUOTE_VOL`
  - `NO_CLOSED_1M_BTC_KLINES`
  - `ROSTER_SNAPSHOT_ONLY_NOT_OHLCV`

**What this means for frozen `SL_A` / `SL_B`:** Passive recording alone unlocks strict live breadth parity, broader roster visibility (`2%..12%` non-top-18 names), and causal same-venue `1h`/`4h` OI deltas — it does **NOT** yet supply the closed `1m` spot/perp taker streams, `spotQv15m`, or `BTCUSDT` `1m` klines required to faithfully evaluate frozen `SL_A`/`SL_B` without proxies. Adding those requires a separate owner-approved stream/collector decision.

---

## 3. Resource Guards & Disk Impact

| Guard | Default (env override) | Effect |
| --- | --- | --- |
| Kill switch | `R29_TELEMETRY_ENABLED=0` | Immediate no-op without code edits |
| Per-source dedupe | `55s` (`R29_DEDUPE_MS`) | `<= ~1,570` cycles/day/source |
| Daily byte cap | `8 MiB/day` (`R29_MAX_DAILY_BYTES`) | Drops writes once reached (`lastError: "DAILY_BYTE_CAP"`); max `~240 MiB/month` worst case vs **`40 GiB` free disk** |
| Free-disk floor | `5 GiB` (`R29_MIN_FREE_DISK_BYTES`) | Drops writes if free space `< 5 GiB` (`lastError: "LOW_FREE_DISK"`) |
| Bounded queue | `16` items | Oldest item dropped on backpressure (`droppedCount++`) |
| Causal history ring | `200` keys × `320` pts | `< 5 MB` RAM worst case; retains `>= 4.88h` at `55s` cadence (`>= 5.33h` at `60s`) |
| Network overhead | `0` extra requests | Purely consumes existing `scanner.js` objects |

**Measured compressed fixture size:** `863 bytes/cycle` (23-row roster + 1 snapshot). Live cycles with up to `400` roster rows + `~18` snapshots will be larger; at `8 MiB/day` hard cap (~`5.1 KiB/cycle` sustained across `1,570` cycles/day), if real gzipped records exceed `~5.1 KiB/cycle`, the writer cleanly stops for the remainder of the UTC day with `lastError: "DAILY_BYTE_CAP"` (tunable via `R29_MAX_DAILY_BYTES` if desired later).

---

## 4. Verification & Two Bugs Caught During Testing

Command run:
```bash
node --check src/engine/r29PassiveTelemetry.js && node --check src/engine/scanner.js
node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r29_passive_telemetry/test_r29_passive_telemetry.mjs
```
Result: **PASS** (`ALL R29 PASSIVE TELEMETRY TESTS PASSED! (compressed sample bytes/cycle = 863 )`).

Verified checks:
1. Strict breadth excludes unknown `qv`/`flatBars`, low `qv`, and flat rows; fails closed to `null` on fallback or `< 20` active symbols.
2. Non-live (`sim` / `isFallback`) skipped; `55s` dedupe enforced; zero mutation to input `feed` object.
3. Missing real spot writes `spotCvdBlend: null` and `basisPct: null`; missing prior `1h` sample writes `oiChg1hCausal: null`; real `+5%` `1h` OI delta and `+5%` `btcCtx.ret1hPct` computed when prior samples exist.
4. `4h` causal retention verified across `251` cycles at `58s` cadence (`h4Lines[248].snapshots[0].oiChg4hCausal === 10`).
5. Multi-member RFC-1952 gzip round-trips cleanly via `zlib.gunzipSync`.
6. Daily byte cap (`DAILY_BYTE_CAP`, `droppedCount === 1`) and low free-disk floor (`LOW_FREE_DISK`) fail closed safely.

**Two real bugs caught & fixed during verification:**
1. `MAX_HISTORY_PTS` was initially `240`, which at `55s` dedupe covers only `220 min` (`3.67h`) — evicting the `4h` lookback sample early. Raised to `320` pts (`4.89h` at `55s`, `5.33h` at `60s`) and added the `251`-cycle regression test.
2. `flush()` previously returned immediately if `flushing === true`, letting callers observe an incomplete write (`ENOTEMPTY` caught by the new `251`-cycle test cleanup). Switched to awaiting the shared `flushPromise` (with `if (queue.length) void flush();` in `finally`).

---

## 5. Live Arrival Status (Restart Required — Not Performed)

- Live process: `PID 76224 node server.js` (`~47 MB` RSS, elapsed `27m29s`, running since before the edit).
- Directory `~/token_scanner_cache/r29_passive_telemetry` **does not exist yet**, confirming:
  - the offline unit test wrote zero stray live files, and
  - Node.js ES-module cache keeps `PID 76224` on the pre-edit `scanner.js` until restarted.
- **No disruptive restart was executed.** Live recording begins automatically only after an owner-approved graceful restart of `server.js`.

---

## 6. Exact Rollback Instructions

### Option A — Instant Disable (Zero Code Edits)
Start/restart `server.js` with:
```bash
R29_TELEMETRY_ENABLED=0 node server.js
```

### Option B — Full Code Rollback
1. Remove the 2 lines added to `src/engine/scanner.js`:
   - Line `11`: `import { recordR29PassiveTelemetryCycle } from './r29PassiveTelemetry.js';`
   - Line `212`: `recordR29PassiveTelemetryCycle({ feed, results, systemicBreadth, nowMs }).catch(() => {});`
2. Delete `src/engine/r29PassiveTelemetry.js`.
3. *(Optional)* Remove recorded telemetry files if any were written after a restart:
   ```bash
   rm -rf ~/token_scanner_cache/r29_passive_telemetry
   ```
4. Restart `server.js` when convenient. Note: do **not** run `git checkout -- src/engine/scanner.js`, as `scanner.js` already holds pre-existing uncommitted `LIVE_TAPE_VERSION=v2_2` and shadow-wallet wiring.
