# Long Trigger Lab R30 — R29 Guard Fixes + Native Wallet A M15 Flush-Veto Pair

**Date:** `2026-12-29` (`UTC 2026-12-30T02:32Z`)  
**Status:** **STAGED & OFFLINE-VERIFIED — NOT RESTARTED YET.** Live `server.js` (`PID 76224`, `LIVE_TAPE_VERSION=v2_2`, `~130 MiB` RSS) remains untouched and healthy. Zero real orders, keys, paid services, heavy sweeps, or changes to existing wallets/`#1–#56` books. `SL_A` / `SL_B` remain explicitly **BLOCKED** until exact closed `1m` spot/perp taker and `BTCUSDT` feeds exist.

---

## 1. Files Created / Edited

| Action | File | SHA-256 | Summary |
| --- | --- | --- | --- |
| **Added** | `src/engine/m15BreadthGate.js` | `da0f3ee2792d46e7284f0598fdbd89cbe201baca2fd9e9916c8f3904b624f13f` | Shared fail-closed native `-15% / qv24 >= $1M / flatBars < 6` breadth & `5/5` `auto`-universe completeness/freshness gate (single source of truth for R29 & R30) |
| **Edited (R30 fix)** | `src/engine/r29PassiveTelemetry.js` | `40668e3d1af3609fe1556f246547fae8c721c572ccd70c58865221798ebdc17c` | Fixed both QA-reproduced guard bugs + emits `universeHealth` & `FLAT_BARS_24H_RANGE_PROXY_HL_ZERO` |
| **Added** | `src/backtest/shadowWalletAM15Lab.js` | `4485e0895e966c9d78e3436ba3b66631c1efedc2dd7ef256a766228727b7e4dc` | Simultaneous fresh `$1,000` `M15_WA_CTRL` vs `$1,000` `M15_WA_VETO30` reusing native `paperLogger.js` (`processScanIntoPaperStore`, `buildPaperScorecard`); isolated store `data/paper_trades_m15_veto_lab.json` |
| **Edited (+2 lines)** | `src/engine/scanner.js` | `de4c86b3fba15ba14414001c5a1705391382801a5d931d24b462607021434aa9` | Added `import { recordShadowWalletAM15Scan }` and non-blocking call right after `recordR29PassiveTelemetryCycle` (total `+4` lines vs pre-R29) |
| **Edited (additive)** | `server.js` | `0deb75897515a776b189f3b8e03c31323326a3a2988f35927668e5096684b985` | Added `GET /api/paper/m15_veto_lab` and attached `m15VetoLab` onto `GET /api/paper/a_lab` (zero new polling timers) |
| **Edited (additive)** | `public/app.js` | `8f09911e5668ea481ce60c4e49a3069c8249d4b505a99c0f337ee9173c2ef60d` | Added `M15_WA_CTRL` / `M15_WA_VETO30` rows in the existing `3040` Wallet A-Lab table, footer status, and inspectable modal (open positions, closed trades, matched exposure, veto log, invalid-breadth no-veto log) |
| **Updated** | `research/vanilla_timing_lab/long_trigger_lab_r29_passive_telemetry/test_r29_passive_telemetry.mjs` | — | Added strict cap, boundary, throwing-`statfsFn` + recovery, and non-`ENOENT` `statFn` tests |
| **Added** | `research/vanilla_timing_lab/long_trigger_lab_r30_m15_veto_paper/test_r30_m15_veto_lab.mjs` | `f1c6369c25e7fd77e3f664143696ee914173ef8829ab9882d0a5eb49e6dc3e5b` | Complete gate matrix, parity, selective veto, open-position grading, same-scan re-entry, invalid no-veto, persistence & `.bak` tests |

**Protected hashes (`protected_hashes_after.json`):** `8/9` exact SHA-256 match (`stateMachine.js`, `walletAMlMonitor.js`, `mathIndicators.js`, `aggregator.js`, `paperLogger.js`, `liveTape.js`, `config.js`, `models/wallet_a_monitor_v2.json` all untouched); only `src/engine/scanner.js` changed by the additive R29+R30 hooks.

---

## 2. R29 QA Guard Fixes (Both Reproduced Issues Closed)

1. **Pre-append daily byte cap (`maxDailyBytes=1` wrote `470` bytes):** `ensureDiskOk(day, nextBytes)` now checks `dailyBytesCache.bytes + item.gz.length > maxDailyBytes` (and rejects invalid/negative limits and `freeBytes - nextBytes < minFreeDiskBytes`). Tested: `maxDailyBytes=1` writes **`0` bytes** (`writtenBytes === 0`, `lastError === 'DAILY_BYTE_CAP'`, `droppedByReason.DAILY_BYTE_CAP === 1`), and exact-boundary test caps at `1` written record without overshooting.
2. **Unavailable disk probe (`statfsFn` throwing still wrote with `freeBytes=null`):** catching `statfsFn` errors (or invalid non-finite `bavail`/`bsize`, or `mkdirFn` errors) now sets `freeBytes = null`, **`lastDiskCheckMs = 0`**, records `lastDiskError`, and returns `{ ok: false, reason: 'DISK_PROBE_UNAVAILABLE' }` (**`0` bytes written**). Non-`ENOENT` `statFn` failures also fail closed (`DISK_STAT_UNAVAILABLE`). On the next cycle once `statfsFn` succeeds, `lastError` and `lastDiskError` clear and writing **automatically resumes**.

---

## 3. Audit of `auto` Universe Completeness & `flatBars` Provenance

Verified directly in source (no edits to `src/exchanges/*`):
- `src/exchanges/aggregator.js:43`: `PRIMARY_PRIORITY = ['gate', 'mexc', 'bitget', 'okx', 'hyperliquid']`. In `fetchAutoUniverseWithMeta`, `Promise.allSettled` silently drops failing/cooling-down venues without setting any `partialSource` flag. `m15BreadthGate.js` now requires **all `5/5` expected perp venues** present in `feed.activeVenues`, with `status === 'ok'` and finite `lastOkAt` within `180s` (ticker TTLs are `20–30s`, background scan is `60s`), zero future clock skew (`<= 60s`), `source === 'auto'`, and `isFallback === false`.
- **`flatBars` reality:** `hyperliquid.js:84,219` hardcodes `flatBars: 0`; `gate.js:84`, `bitget.js:75`, `okx.js:113`, `mexc.js:187`, and `binance.js:50` set `flatBars = (high24 === low24) ? 24 : 0` (24h range equality, NOT 1h candle `flatBars`), and `aggregator.js:129` defaults absent `flatBars` to `0`. This is disclosed explicitly as `flatBarsProvenance: "TICKER_24H_H_EQ_L_PROXY_HL_ZERO"` and in R29's `schemaGaps`.
- **`BTCUSDT`:** `aggregator.js:101` skips `BTCUSDT` in `mergeUniverseMaps`; `r29PassiveTelemetry.js` honestly logs `btcCtx.available = false` (`NO_BTC_IN_FEED`). R29 snapshots remain scan-time snapshots, **not** closed `1m` spot/perp taker streams.

---

## 4. R30 Native Wallet A M15 Flush-Veto Pair (`M15_WA_CTRL` vs `M15_WA_VETO30`)

- **Simultaneous fresh start:** `data/paper_trades_m15_veto_lab.json` is NOT created until the first live post-restart `auto` scan (`GET /api/paper/m15_veto_lab` returns read-only `{ initialized: false }` beforehand). Both books start simultaneously at `$1,000` (`$100` margin × `3x` = `$300` notional, `0.12%` RT fee/slippage, `8h` max hold, `TP1 50% -> BE`, `15%` SL cap, exact `enableMl: true`, `WALLET_A_MON_V2`, and `fitOnlineWalletABrain`).
- **Zero drift / zero pollution:** One shared `monModel`, `breadth`, and Binance Futures telemetry fetch (`klines?interval=1m&limit=3`, `premiumIndex`, `openInterestHist?period=1h&limit=8`) feeds both books per cycle. Never calls `recordV22SyncEvent`.
- **Real bug caught & fixed during R30 testing (same-scan close + re-entry leak):** Initially masking only `!vetoOpenBefore.has(sym)` allowed an already-open `STRONG_SHORT` (`OPENSHORTUSDT`) that closed at `TP2` in Step 1 to immediately re-open on the SAME scan inside `M15_WA_VETO30` even when `M15 >= 30%`. Fixed via a strict **2-phase challenger call** (Phase 2a grades/closes open trades once on price-only tokens — zero double-pass on `bars1m` or `TP1->BE`; Phase 2b evaluates new entries/re-entries strictly on symbols not in `openAfterClose`, masking eligible `STRONG_SHORT`/`FLIP_SHORT` to `M15_FLUSH_VETOED` when `gate.valid && gate.vetoActive`).
- **Dashboard visibility:** Appears in the existing `3040` **Wallet A-Lab** table and click-to-inspect modal (`Open positions`, `Recent closed trades`, `Gross exposure`, `Delta vs ctrl`, `Last breadth`, `Vetoed entries / matched ctrl`, `Invalid-breadth no-veto log`).

---

## 5. Offline Verification Results

```bash
node --check src/engine/m15BreadthGate.js src/engine/r29PassiveTelemetry.js src/backtest/shadowWalletAM15Lab.js src/engine/scanner.js server.js public/app.js
node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r29_passive_telemetry/test_r29_passive_telemetry.mjs
node --max-old-space-size=64 research/vanilla_timing_lab/long_trigger_lab_r30_m15_veto_paper/test_r30_m15_veto_lab.mjs
```
- **Syntax check:** `ALL_SYNTAX_OK`
- **R29/R30 passive telemetry guard suite:** **PASS** (`1122` compressed bytes/cycle fixture; `maxDailyBytes=1` -> `0` bytes; boundary cap holds; throwing `statfsFn` -> `0` bytes + clean recovery; non-`ENOENT` `statFn` -> fail closed; `4h` ring retention holds at `251` cycles; partial/unknown provenance sets `validForVeto: false`)
- **R30 M15 veto pair suite:** **PASS** (`5/5` fresh ok gate matrix, `<30%` parity, `>=30%` selective veto incl. same-scan close+re-entry `3/3` matched vs ctrl, `STRONG_LONG`/`CAPITULATION_FLIP` pass-through, open `STRONG_SHORT` exact grading parity, partial `4/5` no-veto + logging, atomic persistence + `.bak` recovery, uninitialized read-only check)
- **Live isolation check:** Neither `data/paper_trades_m15_veto_lab.json` nor `~/token_scanner_cache/r29_passive_telemetry` exists yet. `28` existing `data/paper_trades*.json` files remain untouched. `40 GiB` free disk.

---

## 6. Safe Graceful Restart Plan (Not Executed Yet)

**Critical env flag preserved:** running `PID 76224` was started with **`LIVE_TAPE_VERSION=v2_2`**. Preserve it on restart so `~/token_scanner_cache/live_tape_v2_2/` continues recording uninterrupted.

1. Confirm no `.tmp.*` write is mid-flight (`ls -lt data/paper_trades*.json* | head`), then gracefully stop `PID 76224`:
   ```bash
   kill -TERM 76224
   ```
   Wait 3–5 seconds until `ps -p 76224` exits cleanly (do **not** use `kill -9` unless hung). All `28` existing `data/paper_trades*.json` files already use atomic temp+rename + `.bak` (`safeJsonStore.js`).
2. Restart with `LIVE_TAPE_VERSION=v2_2` preserved (from repo root):
   ```bash
   LIVE_TAPE_VERSION=v2_2 node server.js
   ```
3. Verify within ~65 seconds (after first `auto` scan):
   - `curl -s http://127.0.0.1:3040/api/paper/m15_veto_lab | node -e "const d=JSON.parse(require('fs').readFileSync(0,'utf8')); console.log(d.initialized, d.comparison);"` -> `initialized: true`, `scansSeen >= 1`.
   - `ls -lh ~/token_scanner_cache/r29_passive_telemetry/` -> today's `.r29.jsonl.gz` created and growing (capped at `8 MiB/day`, `>= 5 GiB` free disk floor).
   - `ls -lh ~/token_scanner_cache/live_tape_v2_2/` -> today's `.v2_2.jsonl.gz` continues updating.
   - Open `http://127.0.0.1:3040`, expand **Wallet A-Lab**, and click **M15 Mirror Ctrl (Native A)** / **M15 Veto ≥30% (Native A)**.

### Rollback
- **Instant telemetry disable:** restart with `R29_TELEMETRY_ENABLED=0 LIVE_TAPE_VERSION=v2_2 node server.js`.
- **Full code rollback:** revert the additive lines in `src/engine/scanner.js` (R29+R30 imports/calls), `server.js` (`m15VetoLab` import/route/field), and `public/app.js` (`m15veto` blocks); remove `src/engine/m15BreadthGate.js`, `src/engine/r29PassiveTelemetry.js`, and `src/backtest/shadowWalletAM15Lab.js`. Do **not** `git checkout --` modified shared files (`scanner.js`, `server.js`, `public/app.js`), as they carry pre-existing uncommitted `v2_2` and shadow-wallet changes.
