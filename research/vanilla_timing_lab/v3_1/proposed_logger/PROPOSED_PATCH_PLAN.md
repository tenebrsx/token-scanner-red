# Review-Ready Proposed Patch Plan — `liveTape v2.1` (NOT INSTALLED)

> **Status:** Proposal only. Zero production files modified, daemon `PID 15868` untouched. User approval required before applying any patch.

## 1. Can Clean Prospective Validation Begin on Existing `live_tape`?
**NO.** Measured evidence across `55.3h` (`10,987` cycles) proves existing `live_tape` cannot produce an unbiased verdict on frozen `C1_SL_SCORE72_EARLY` / `C2_HOLD_PRE_BOS_68`:
1. **`45–51%` exit censoring** (`24/51` `CTRL_SL`, `52/109` `C1`, `53/119` `C2`) once symbols leave Top-18 → censored bounds span **`[-5.2%, +5.0%]`** (wider than any candidate edge!).
2. **`13/51` (`25.5%`)** `CTRL_SL` triggers (`22/109` `C1`, `17/119` `C2`) lack any subsequent Top-18 observation within `60s` (`noFill`).
3. **`10`-level book truncation** flipped `16/16` boundary `±3pt` cases (`12` `STRONG_LONG`, `4` `STRONG_SHORT`) vs live `20`-level `depth?limit=20`.
4. **`LIVE_TAPE_DEDUPE_MS = 15_000`** coincided with `5/52` `SL` and `2/14` `SS` missing exact stored trigger scans.
5. **No `decisionId` linkage**, no `funding` provenance, no transitions *to* `CHOP_NO_TRADE`, and `null` inputs coerced to `0`/`1.0`/`50`.

## 2. Minimal Isolated Patch Scope (If Approved Later)
1. **Replace writer internals in `src/engine/liveTape.js`** with [proposed_live_tape_v2_1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_1/proposed_logger/proposed_live_tape_v2_1.mjs):
   - Store `maxObLevels = 20`, preserve `null` missingness, record `evaluatedAtMs` + `observedWallMs` + `lastCandleOpenTs` + `lastCandleClosed`, record `transitions` (including `→ CHOP_NO_TRADE`), emit deterministic `decisionId` per `(cycleId, venue, symbol)`.
   - Use `createBoundedV21Writer` (`maxQueueItems = 64`, `maxQueueBytes = 4 MiB`, drop-idle-first backpressure, non-throwing disk-error containment) so logging can **never** stall or crash `server.js`.
   - Zero dedupe suppression on actionable states, transitions, entries, exits, or vetoes (keep `15s` dedupe only for pure idle `CHOP` cycles).
2. **Thread `decisionId` & `entryExitEvents` read-only from `src/engine/scanner.js` + `src/backtest/paperLogger.js`:**
   - Attach `decisionId` to each newly opened trade / veto / exit inside `paper_trades.json` (additive field only — zero math changes to Wallet A!).
3. **Wire Existing Open-Position Telemetry Read-Only (`paperLogger.js:452,480,502`):**
   - `fetchLiveTelemetryForOpen()` **already polls** every open Wallet A trade for `bars1m`, `frBps`, and `dOi4Pct` on `CONFIG.endpoints.binanceFuturesBase`!
   - Pass the already-fetched `liveTelemetryBySym` map (including exact `1m` close/event timestamp `lastBarCloseMs = Number(k.at(-1)[0]) + 60_000`, `priceSource`, `frBps`, `dOi4Pct`) into `openPosTelemetry` on each `v2.1` tape record.
   - **API Overhead Quantification (HONEST cross-venue split!):**
     - **Binance-listed symbols (existing `fetchLiveTelemetryForOpen`):** **`0` extra exchange API calls**!
     - **CRITICAL:** `40/57` (`70.2%`) live Wallet A trades enter on **`MEXC`** and `11/57` (`19.3%`) on **`GATE`**, yet `fetchLiveTelemetryForOpen()` polls **Binance**, NOT `MEXC`/`GATE`! True **same-venue** `1m` exit telemetry requires **`1` public `1m` kline request per open non-Binance position per scan** (typically `4–10` extra calls/scan on `MEXC`/`GATE` public APIs — or explicitly tagging `binance_1m_cross_venue` as proxy when not added!).
4. **Measured vs Estimated Storage & CPU Overhead (200 REAL `2026-12-28` cycles, `7,535` cycles/day):**
   - Existing `v1` (`10`-lvl, **measured**): `79.1 KB` raw / `19.6 KB` gz per cycle → **`144.1 MiB/day`** (matches actual `152 MiB` Dec 28 archive).
   - Proposed `v2.1` w/ `10`-lvl (**measured**): `79.7 KB` raw / `19.9 KB` gz per cycle → **`146.6 MiB/day`** (`+2.5 MiB/day`, **`2.46 ms`/cycle** CPU).
   - Extra `10→20` book levels (**explicitly estimated**, `3.6 KB` raw observed `10`-lvl × gz ratio × `1.15`): **`+1.0 KB` gz/cycle → `~154.1 MiB/day` estimated total (`+10.0 MiB/day` / `+6.9%` over `v1`)**, plus ~`1–3 MiB/day` for `openPosTelemetry` (`4–10` open positions) and `~0–10 MiB/day` from un-deduping actionable cycles (`<1%` of cycles). **Total budget estimate: `~155–170 MiB/day` gz.**
   - **Retention plan:** keep rolling `14–30` days (`~2.4–5.0 GiB` gzipped) with daily rotation.

## 3. Rollback Plan
- Feature-flag behind `LIVE_TAPE_VERSION=v2_1` (default `v1` until verified over 24h). Revert = unset flag; zero state schema migration required.
