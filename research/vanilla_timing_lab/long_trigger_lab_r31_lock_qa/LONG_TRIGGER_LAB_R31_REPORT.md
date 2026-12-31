# Long Trigger Lab R31 — Concurrency Lock, Read-Only GET & Final Pre-Activation QA

**Date:** `2026-12-29` (`UTC 2026-12-30T02:39Z`)  
**Status:** **CLEAN & READY FOR COORDINATED RESTART — NOT RESTARTED YET.** Live `server.js` (`PID 76224`, `LIVE_TAPE_VERSION=v2_2`, elapsed `40m21s`) remains running untouched. All `28` existing `data/paper_trades*.json` files, `#1–#56`, `paperLogger.js`, and `live_tape_v2_2` are untouched. `SL_A`/`SL_B` remain **BLOCKED** pending exact closed `1m` spot/perp taker and `BTCUSDT` feeds.

---

## 1. Root Cause Fixed (QA Lost-Update Race)

R30's `recordShadowWalletAM15Scan()` read the JSON store, awaited `monModelLoader` / `breadthLoader` / `telemetryFetcher`, and wrote back with no per-store mutex — so two overlapping calls both read stale state and the second overwrote the first (`scansSeen=1`, only `BBBUSDT` open). Separately, `getWalletAM15LabScorecard()` invoked `syncM15LabOpenPrices()`, allowing dashboard polling to overwrite a completed scan.

### Fixes Applied
1. **Per-store single authoritative serialized queue** ([shadowWalletAM15Lab.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletAM15Lab.js), `sha256: e76088ad47238d9df07c76406f28e1263649a52957aaf3fd936d942e35922788`):
   - `withStoreLock(storePath, fn)` keyed by `path.resolve(storePath)` wraps the **entire** read → fetch → mutate → atomic write cycle for both `recordShadowWalletAM15Scan()` and `syncM15LabOpenPrices()`.
   - Bounded queue depth (`MAX_LOCK_QUEUE = 8`; overflow returns `{ skipped: true, reason: 'QUEUE_FULL' }`). Errors release the lock cleanly in `finally` without wedging subsequent jobs.
   - Wrapped `vetoPhase2` in `try/finally` so `store.veto.openTrades` is always restored.
   - Bounded shared telemetry fetch (`<= 24` open symbols, `4s` timeout, `10s` TTL cache capped at `200` keys).
2. **Strictly read-only GET scorecard:** `getWalletAM15LabScorecard()` performs **zero** writes, **zero** HTTP fetches, and **zero** lock contention with dashboard polling.
3. **Single-owner price grading scheduler** ([server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js), `sha256: 37322c9bf2540933ddfc8979addf081e132d4d5227640a4697812b713643d9fa`): added `syncM15LabOpenPrices()` solely inside the background loop (`setTimeout 38s`, `setInterval 60s`), sharing the same `withStoreLock` and skipping immediately when uninitialized or when no trades are open.
4. **Idempotent ordered scan IDs & monotonic guards:** persisted `processedScanIds` ring buffer (last `128`), `lastProcessedScanMs`, and `lastSyncMs`; duplicate IDs return `DUPLICATE_SCAN_ID`, older timestamps return `OUT_OF_ORDER_SCAN` / `OUT_OF_ORDER_SYNC`.
5. **Auto-only initialization & advancement:** `recordShadowWalletAM15Scan()` requires `feed.source === 'auto' && feed.isFallback !== true` so manual single-venue UI clicks (`?source=gate`), fallbacks, and `sim` never initialize or drift the pair.

---

## 2. Verified `feed.providers` / `activeVenues` Shape & Native Capital Limitations

- **Actual `feed.providers` shape (`src/exchanges/http.js:150-165`):** `{ id, label, kind, status, lastStatus, latencyMs, contractCount, consecutiveErrors, totalOk, totalErrors, lastError, lastOkAt, cooldownRemainingSec, capabilities }`. Confirmed all `5/5` perp venues (`gate.js:90`, `mexc.js:192`, `bitget.js:80`, `okx.js:118`, `hyperliquid.js:89`) call `recordProviderOk(...)` to populate `lastOkAt`.
- **Actual `feed.activeVenues`:** `[...activePerpVenues, ...(spotTickerMap.size > 0 ? ['binance-spot'] : [])]`.
- **Honest native Wallet A capital limitations (preserved intentionally in `M15_WA_CTRL` / `M15_WA_VETO30` for exact parity; exposed in `config.capitalLimitations` and [app.js](file:///Users/tenebrisx/Downloads/token-scanner/public/app.js), `sha256: 1d5ff6be...66df2`):**
  - `paperLogger.js` has **no** cash/margin cap and **no** max-concurrent-position cap — if `>10` signals fire simultaneously on `$1,000` (`$100 × 3x = $300` each), `availableBalance` turns negative while trades keep opening.
  - **No** liquidation engine and **no** funding accrual.
  - Flat `0.12%` RT fee/slippage (vs `0.40%` RT conservative offline torture assumption).

---

## 3. Verification Results (Offline, `<= 64 MB` Heap)

```text
ALL_SYNTAX_OK (m15BreadthGate.js, r29PassiveTelemetry.js, shadowWalletAM15Lab.js, scanner.js, server.js, app.js)
ALL R29/R30 PASSIVE TELEMETRY GUARD TESTS PASSED! (compressed sample bytes/cycle = 1122 )
ALL R30 M15 FLUSH-VETO PAPER LAB TESTS PASSED!
ALL R31 CONCURRENCY, IDEMPOTENCY, READ-ONLY & QUEUE TESTS PASSED!
PROTECTED_HASHES 8/9 changed: ["src/engine/scanner.js"]
```

[test_r31_concurrency_and_sync.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r31_lock_qa/test_r31_concurrency_and_sync.mjs) (`sha256: f77a39fa...88ca9`) proved:
1. Exact QA race (`AAAUSDT` @ `T0`, `BBBUSDT` @ `T0+1`, delayed `monModelLoader`): `maxInFlight === 1`, both fulfilled, persisted `scansSeen === 2`, **both** open in both books.
2. Concurrent `sync` (closing `AAAUSDT` at `TP2`) vs `scan` (opening `CCCUSDT`): zero lost updates (`scansSeen === 3`, `syncCyclesApplied === 1`, `closedCount === 1`, `BBBUSDT`+`CCCUSDT` open).
3. Duplicate `scanId`/timestamp (`DUPLICATE_SCAN_ID`), out-of-order scan (`OUT_OF_ORDER_SCAN`), out-of-order sync (`OUT_OF_ORDER_SYNC`).
4. Overflow guard (`maxQueueDepth: 2` under 4 calls → `2` `QUEUE_FULL`, `2` applied) and lock recovery after thrown `monModelLoader` error.
5. `getWalletAM15LabScorecard()` is strictly read-only (`mtimeMs` and bytes identical).
6. Non-`auto` (`gate`) and `isFallback: true` calls do **not** create the store.
7. Protected hashes ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r31_lock_qa/protected_hashes_after.json)): `8/9` unchanged (`paperLogger.js`, `stateMachine.js`, `walletAMlMonitor.js`, `mathIndicators.js`, `aggregator.js`, `liveTape.js`, `config.js`, `wallet_a_monitor_v2.json` untouched; only `scanner.js` carries the `+4` additive R29/R30 hook lines).

Neither `data/paper_trades_m15_veto_lab.json` nor `~/token_scanner_cache/r29_passive_telemetry` exists yet.

---

## 4. Single Graceful Activation Plan (Preserving `LIVE_TAPE_VERSION=v2_2` & All 28 Ledgers)

1. Wait until no temporary `.tmp.*` write is mid-flight (`ls -lt data/paper_trades*.json* | head`), then stop `PID 76224` gracefully:
   ```bash
   kill -TERM 76224
   ```
   Confirm exit with `ps -p 76224` (takes ~1–5s; avoid `kill -9` unless stuck).
2. Restart with **`LIVE_TAPE_VERSION=v2_2`** preserved:
   ```bash
   LIVE_TAPE_VERSION=v2_2 node server.js
   ```
3. Verify after ~65s (first `auto` scan):
   - `curl -s http://127.0.0.1:3040/api/paper/m15_veto_lab` shows `"initialized": true`, `"scansSeen": >= 1`, and `capitalLimitations` disclosed.
   - `ls -lh ~/token_scanner_cache/r29_passive_telemetry/` shows today's `.r29.jsonl.gz` created and growing (capped `8 MiB/day`, `5 GiB` free-disk floor).
   - `ls -lh ~/token_scanner_cache/live_tape_v2_2/` continues advancing.
   - Expand **Wallet A-Lab** on `http://127.0.0.1:3040` and inspect both **M15 Mirror Ctrl (Native A)** and **M15 Veto ≥30% (Native A)**.
4. Once activated, shift straight back to fresh creative isolated research (new orthogonal mechanisms / genuinely untouched out-of-sample evidence, not re-mining the same month).
