# R27 — Event-Order Bug Fix, `3040` Live-Engine Audit & Shadow Integration Plan

**Date:** 2026-12-29 AST | **Size:** `40 KB` | **Protected Hashes:** **`8/8` matched (`mismatches = 0`)**  
**Isolation:** Strictly additive in `research/vanilla_timing_lab/long_trigger_lab_r27_engine_fix_and_3040_plan/`. Zero edits to `src/`, `models/`, `data/`, prior labs, or Git. Zero heavy backtests, zero downloads, zero activation.  
**Trial Ledger:** `770 / 639` (unchanged — `+0` new mined trials; `SL_A`, `SL_B` frozen as **experimental**, `flPct >= 30%` SHORT veto frozen as **hypothesis**).

---

## 1. Fixed Event-Order & Kill Accounting Bugs (`engine_r27_exact.mjs`)

- **Reproduced `off=0` bug fixed:** In `engine_r26_exact.mjs`, market events admitted at `t = orderPlacedTs = entryTs` were pushed after `advanceTo`, skipping index `0` (`mtmAdvPct = [-20, 0]` returned `killed=false, maxDdAdvPct=0, finalEq=1000`). Fixed via explicit **5-phase same-minute loop**:
  1. Close positions maturing at `exitTs <= t` (exact realized `netPct`)
  2. Convert pending limit fills with `entryTs <= t` into `active`
  3. Expire/cancel unfilled/censored pending orders at `pendingEndTs <= t`
  4. Admit new orders placed at `orderPlacedTs === t` (**bar-open admission BEFORE bar-`t` close/adv MTM** — zero future bar close before admission!)
  5. Evaluate bar-`t` MTM across ALL active positions **including `off === 0`**.
- **Kill force-liquidation fixed:** Uses exact `killNextOpenPct` (`o[k+1]` minus exit fee & gap, labeled `KILL_NEXT_OPEN`), or explicit conservative `mtmClosePct[off] - 20bp` bound (`KILL_CONSERVATIVE_BOUND`) — never free hindsight same-bar close.
- **Tie-break auditability:** Added deterministic `tieMode: 'priority_sym' | 'priority_hash'` so results never silently rely on alphabetical order.
- **Verification:** **`6/6`** test groups passed in [test_engine_r27_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r27_engine_fix_and_3040_plan/test_engine_r27_exact.mjs), incl. Dot's exact `[-20, 0]` repro (`killed=true, maxDdAdvPct=20, killMode=ADV_WICK, finalEq=998`), `KILL_NEXT_OPEN` gap (`95` open → `946.10`), same-minute Phase 1→4 cash reuse, `priority_hash`, TP1 halved funding, fill-bar SL, `< exitTs` boundary, `CENSORED` gaps, pending cash reserve, and fail-closed `3040` shadow-group fixtures.

---

## 2. Actual `3040` Roster Audit vs R26 Proxy & Lead-Time Caveat

- **Actual `auto` roster (`src/exchanges/aggregator.js:466-470`):**
  - Default filter: `AUTO_MIN_24H_QUOTE_VOLUME || 1_000_000` (`$1M`), `AUTO_MIN_ABS_24H_CHANGE_PCT || 5` (`5%`), `limit = SCAN_LIMIT || 18` sorted by `|ret24Pct|` descending across merged **5-venue mesh (`gate`, `mexc`, `bitget`, `okx`, `hyperliquid`)**.
  - R26's **`8% / $5M` Binance-only** proxy is **NOT** literal `auto`-mesh parity (matches `CONFIG.min24hQuoteVolume` / `minAbs24hChangePct` for Binance single-venue mode, not `auto`).
- **Lead-time vs missed opportunities (R26 Cycle 1 JSON):**
  - `SL_A`: `111 / 403` matched a broad native `STRONG_LONG` within `12h` (`med 59m`, `mean 161.27m` earlier) → **`292` (`72.5%`) unmatched** (non-overlapping early candidates, NOT guaranteed recall of vanilla!).
  - `SL_B`: `19 / 67` matched (`med 161m`, `mean 226.32m` earlier) → **`48` (`71.6%`) unmatched**.
  - `CTRL_A_TOP18` produced `467` four-state episodes (`283` `STRONG_LONG`) vs `788` in `CTRL_A_BROAD` (`321` blocked by `top-18`). Do **not** generalize matched lead time to overall universe recall until paired episode-level precision/recall is measured prospectively.

---

## 3. Exact `3040` Live-Feed Availability Matrix & Candidate Readiness

| Field / Requirement | Already in `3040` (`aggregator.js` / `scanner.js`)? | Gap / Action Needed |
|---|---|---|
| `systemicBreadth.flushBreadthPct` (`flPct`) | **YES** (`scanner.js:64`, every cycle, 0 extra calls) | None |
| Real Binance spot price, `perpSpotBasisPct`, `spotCvdSlope`, `spotTakerBuySharePct`, `hasSpotData` | **YES** (`aggregator.js:330`, `binance-spot` enrichment on top-18) | Top-18 only; `spotCvdSlope` blends trade + `3h` candle proxy (not exact `15m` taker CVD) |
| `oiUsd`, `oiChangePct`, `hasOiData` | **YES** (multi-venue) | Lookback window varies by venue (e.g., Binance `5` recent bars, not guaranteed `4h` or `1h`!) |
| `spotQuoteVol15m >= $15k`, exact `spotCvd15m` / `perpCvd15m`, `prior2hHigh` | **NO** | Need narrow read-only `15m`/rolling `1m` cache or Binance Spot Vision klines |
| Broad `2%..12%` candidate scan (rank #19+) | **NO** (`auto` keeps top-18 by `\|ret24\|>=5%`) | Separate lightweight candidate pass over `universeRows` (respecting rate limits) |
| `btcRet1hPct`, `btcRet4hPct`, `rv1h/rv24h`, `volRatio15m4h`, `prior4hHigh` | **NO** (`auto` passes `btcChangePct` 24h median only) | Need `BTCUSDT` `1m`/`15m` 4h history + coin 24h 1m/15m bars |

| Shadow Group (frozen, zero tuning) | Faithfully Evaluable on Current `3040` Feeds? | Status |
|---|---|---|
| **`WA_CTRL_IMMUTABLE`** (existing Wallet A) | **YES** | Control — untouched |
| **`WA_CH_NO_FLUSH_SHORT`** (`flPct >= 30%` SHORT veto) | **YES — 100% ready (0 extra API calls)** | Ready for shadow approval |
| **`WA_CH_SL_A_EXPERIMENTAL`** (`SL_A` real-spot) | **PARTIAL / BLOCKED** | Needs `spotQv15m`, exact `15m` spot/perp taker CVD, guaranteed `4h` OI, and `2%..12%` non-top-18 scan |
| **`WA_CH_SL_B_EXPERIMENTAL`** (`SL_B` coil RS) | **BLOCKED** | Needs `BTC 1h/4h`, `rv1h/rv24h`, `volRatio15m4h`, guaranteed `1h` OI |

---

## 4. Narrow Additive `3040` Integration Plan (Owner Approval Required — NOT Applied)

1. **New isolated file (future, after owner says go):** `src/backtest/shadowWalletAR27.js` — copies `paperLogger.js` + `walletAMlMonitor.js` pure execution/TP/SL/`MonV2` bones, **separate persistent ledger `data/paper_trades_r27_groups.json`**, identical `$1,000` start, identical fees/funding/ML/risk rules across all books:
   - `WA_CTRL_IMMUTABLE` (mirrors exact native Wallet A control entries)
   - `WA_CH_NO_FLUSH_SHORT` (exact same entries, veto `STRONG_SHORT`/`FLIP_SHORT` when `systemicBreadth.flushBreadthPct >= 30`)
   - `WA_CH_SL_A_EXPERIMENTAL` / `WA_CH_SL_B_EXPERIMENTAL` (**fail-closed** `BLOCKED_MISSING_DATA` until exact required fields above are wired with provenance!)
2. **Single-line non-blocking hook (future):** call `recordShadowWalletAR27Scan(feed.source, results, { snapshots, systemicBreadth, universeRows }).catch(() => {})` inside `src/engine/scanner.js` (zero edits to `stateMachine.js`, `paperLogger.js`, `aggregator.js`, `walletAMlMonitor.js`, or any existing `#1–#56` wallet).
3. **Read-only UI tab (future):** display the new `R27` group inside the existing `3040` dashboard alongside Wallet A-Lab — same engine, same window, zero duplicate writers.
4. **Strongest next experiment (once owner approves):** Activate **`WA_CTRL_IMMUTABLE` vs `WA_CH_NO_FLUSH_SHORT`** immediately in `3040` (zero extra API calls, tests our strongest cross-era `4,769`-trade hypothesis prospectively on real live feeds), **and** record compact `15m` spot/perp taker CVD + `4h` OI + `BTC 1h/4h` telemetry so `WA_CH_SL_A_EXPERIMENTAL` and `WA_CH_SL_B_EXPERIMENTAL` flip from `BLOCKED_MISSING_DATA` to live shadow proof on fresh 2027 data.

**Files:** [engine_r27_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs), [test_engine_r27_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r27_engine_fix_and_3040_plan/test_engine_r27_exact.mjs), `protected_hashes_{before,after}.json`.
