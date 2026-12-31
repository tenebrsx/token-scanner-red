# `v4_2` Final Launch-Readiness Handoff (Ready for Dot Review — NOT Launched)

**Status:** **ISOLATED LAB ONLY — ZERO network calls, ZERO live edits, ZERO restarts, NOT launched.** `v4_1/`, `v4/`, `PID 12883`, `PID 8711`, and frozen `C1`/`C2`/`S1` remain untouched. No new indicator variants.

- **Prospective start (contingent on Dot review):** **`2026-12-29T18:00:00.000Z` (`14:00 AST`)**. If review passes after `14:00 AST`, update `prospectiveStartUtc`/`prospectiveStartMs` **before** ingesting any outcomes.

## 1. Files & SHA-256 Hashes (`6/6` lock hashes verified; `v4_1` `6/6` immutable)

| File | SHA-256 |
| --- | --- |
| [PREREG_LOCK_v4_2.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_2/PREREG_LOCK_v4_2.json) | `aef3db367ab0ab212ff4756e371a3d33daeb3f87f8451ff29465ddeee7bd531e` |
| [funding_reconciler_v4_2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_2/funding_reconciler_v4_2.mjs) | `4fdf3cd516b23e05b561a1c96be1a948b2d5168e8b5128b995cb7983874bc21b` |
| [followup_runner_v4_2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_2/followup_runner_v4_2.mjs) | `a3bd5a724a1d6ffd9618853c40cf952d1bfcf9e2569cc644f77e3269aa60cc66` |
| [observer_v4_2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_2/observer_v4_2.mjs) | `0ec4be3ecfbee29d18b84cd083290d0efce2a1d8b7c94120307e17a5058c86b0` |
| [test_v4_2_suite.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_2/test_v4_2_suite.mjs) | `33a23ea0eaeef8426edad0913b48d959a8a333ee29d74b3c45f42468745ac986` |
| [bench_v4_2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_2/bench_v4_2.mjs) | `d80b79df2d3119296de23567236cc259fa7261dd86fa249e417ef3a26744438e` |

## 2. All Four Blockers Fixed

1. **Causal observed-time merge, interval-specific funding & bounded cursors:**
   - Every snapshot/sync/followup record enters with `availableAtMs` (`observedWallMs` / `finishedWallMs`) and merges strictly in `(availableAtMs, kindRank, tieKey)` order (`kindRank`: `0` telemetry/followup, `1` snapshot cycle). Zero future preloading.
   - Funding coverage uses exact merged intervals (`coverageRanges: [[startMs, endMs, availableAtMs]]`); disjoint holds never leak booleans. Closed trades awaiting delayed funding stay in `pendingFundingTradeIdxs` (up to `24h`) and upgrade via append-only `FUNDING_RECONCILED`.
   - `readGzipIncremental` tracks per-file `{ byteOffset, inode }` RFC-1952 multi-member gzip cursors (stops cleanly before truncated trailing member); `scanExistingEventIdsStreaming` streams via `readline` on crash recovery.
2. **Fill-bar wicks & unobservable mid-bar remainder:**
   - `NEXT_FULL_1M_OPEN_SLIP` precommits `precommittedFirstFullOpenTs = Math.ceil(sigTs / M1) * M1` strictly before seeing the bar and sets **`entryBarFloorTs = firstFullOpen`** (entire fill bar stepped stop-first!).
   - Mid-bar `BID_ASK_DEPTH_VWAP` (`entryTs % M1 !== 0`) explicitly tags **`entryMidBarRemainder: 'UNOBSERVABLE_MID_BAR_REMAINDER'`**, **`midBarGapMs`**, **`continuousPathVerified: false`**, **`strictFullBarVerified: false`**.
3. **Runnable single-instance follow-up orchestrator (`followup_runner_v4_2.mjs`):**
   - Atomic `wx` PID lockfile (`followup.pid`, dead-PID stale cleanup, `SIGINT`/`SIGTERM` release).
   - Incremental byte cursors on observer `events.jsonl` and `v2_2_sync.jsonl.gz` (no full replay).
   - Tracks open/pending tickets **and** already-closed trades missing verified funding; dedupes across arms by `(venue, symbol)`; reuses recorded bars first; verifies same-venue `bookSourceVenue` & `bookAgeMs`.
   - Hard `maxTotalRequestsPerCycle = 32` counting **`3` req/Binance ticket on settlement** (`klines` + `fundingRate` + `markPriceKlines`), passive `isProviderCoolingDown`, weight soft cap `1500/2400`, zero Gate/OKX proxy, MEXC missing mark stays `UNVERIFIED_MISSING_MARK`. Refuses live network without `--allow-network-reviewed` (exit `2`).
4. **Measured RAM / Storage / CPU (`bench_v4_2.mjs`, copied/anonymized real-density `v2.2` fixture, `200` cycles, `19` symbols):**
   - Avg compressed cycle: **`25,386 B`** → **`182.42 MiB/day`** (`7,535` cycles) → **`~334.2 MiB/day` combined** with continuing `151.8 MiB/day` `v1` (`12 GiB` currently free → `5 GiB` warning in ~`21` days assuming no other disk growth).
   - Pass 1 (`200` cycles): **`282.6 ms`** wall (`1.41 ms`/cycle), **`518.5 ms`** CPU, **`200.5 MiB` RSS**, **`82.7 MiB` heapUsed**.
   - Pass 2 (incremental idle): **`2.53 ms`**, **`0` delta events read** (`112×` faster).
   - Worst-case `16` Binance open + settlement tickets (`48` uncapped reqs) vs hard cap `32`: **`actualHttpCalls: 30`** (`10 × 3`), **`6` tickets deferred (`CAP_TRUNCATED_REQUEST_BUDGET`)**.

## 3. Offline Test Results (`10/10 PASS`)
- `L1` batch vs incremental prefix equality with delayed bars & delayed funding (0 leak).
- `L2` true `availableAtMs` gates visibility.
- `L3` interval-specific funding coverage + MEXC missing mark stays `UNVERIFIED_MISSING_MARK`.
- `L4` `NEXT_FULL_1M_OPEN_SLIP` steps entire fill bar stop-first (wick inside fill bar triggers `HARD_SL_BAR`).
- `L5` mid-bar depth fill flags `UNOBSERVABLE_MID_BAR_REMAINDER` & `continuousPathVerified=false`.
- `L6` incremental RFC-1952 gzip cursor truncated-tail safety (0 lost/dup).
- `L7` PID lock, CLI refusal (`exit 2`), reuse recorded bars, closed-pos missing funding, `3`-req cap, Gate unmapped.
- `L8` non-coop timeout holds lock until settle (`maxConc=1`).
- `L9` benchmark verified separately (`bench_v4_2.mjs`).
- `L10` streaming crash recovery (0 dups, corrupt tail safe) + `14:00 AST` start gate.

## 4. Explicit Startup Commands (Do NOT Run Until Dot Approves!)

```bash
# Offline verification (safe now — zero network)
node research/vanilla_timing_lab/v4_2/test_v4_2_suite.mjs
node research/vanilla_timing_lab/v4_2/bench_v4_2.mjs

# Single read-only observer pass (safe offline)
node --input-type=module -e "
import { runObserverV42Once } from './research/vanilla_timing_lab/v4_2/observer_v4_2.mjs';
const r = await runObserverV42Once({
  tapeDir: process.env.HOME + '/token_scanner_cache/live_tape_v2_2',
  followupDir: 'research/vanilla_timing_lab/v4_2/followup_bars',
  stateDir: 'research/vanilla_timing_lab/v4_2/state'
});
console.log(JSON.stringify(r, null, 2));
"

# Single follow-up collector tick (REQUIRES Dot approval; NOT launched!)
node research/vanilla_timing_lab/v4_2/followup_runner_v4_2.mjs \
  --allow-network-reviewed \
  --events research/vanilla_timing_lab/v4_2/state/events.jsonl \
  --sync-dir "$HOME/token_scanner_cache/live_tape_v2_2" \
  --out-dir research/vanilla_timing_lab/v4_2/followup_bars \
  --state-dir research/vanilla_timing_lab/v4_2/followup_state
```
