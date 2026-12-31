# Long Trigger Lab R5 — Fresh-Evidence Forward Prep Report (`INACTIVE / BLOCKED`)

> **Status: `INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR` — Offline Preparation Only.**
>
> Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r5_forward/` (**`~104 KB` total**, well under `1 MB`). Zero edits outside this directory; **`25/25` protected baseline SHA-256 hashes verified unchanged (`mismatches = 0`)**. Zero network calls, collectors, schedulers, live tape writers, restarts, trades, Git actions, archive scans, or post-`2026-12-29T12:28:00Z` pilot outcome reads.
>
> **Note:** All tests use **synthetic fixtures strictly for code verification — NOT research results.**

---

## 1. Honest Blocked Status: Why Existing `live_tape_v2_2` Is Insufficient (`0/10` Exact Equivalence)

Source-code audit ([v2_2_schema_audit.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/v2_2_schema_audit.json)) proves `live_tape_v2_2` (`src/engine/liveTape.js`, `src/exchanges/binance.js`, `src/exchanges/mexc.js`) **cannot** reproduce frozen `R4 H3 E1` or `R3 M2B E1` without approximate substitution:

| Required Contract | `hires_s3` / `18M` Archive | Existing `live_tape_v2_2` | Verdict |
|---|---|---|---|
| **Order-book bands (`±0.2%`, `±1%`, `±2%`, `±5%`)** | Last-closed-min cumulative `%`-band USD depth from 30s `bookDepth` CSV | Top-20 discrete levels at scan wall time (`depth?limit=20`); `obSummary` computes `±2%` only — frequently truncates before `±0.2%/±1%`, no completeness flags | **`BLOCKED`** |
| **1m bars + quoteVol + taker flow** | Full-universe closed `1m` OHLCV + `quoteVol` + `tradeCount` + `takerBuyBase/Quote` | Only last `60` **`15m`** `[t,o,h,l,c,v]` bars; `1m` OHLCV fetched only for `<=8` open paper trades | **`BLOCKED`** |
| **OI (base units)** | `metrics5m.oiBase` (exact base-token units, zero price inflation) | `oiUsd` only (`sumOpenInterestValue` / `holdVol*contractSize*price`); drops `oiBase`, unit tag, and event ts | **`BLOCKED`** |
| **Funding settlements** | Continuous settlement arrays deduped & verified across `(execTs, exitTs]` | Point-in-time `fundingRate` + `nextFundingTimeMs` only; MEXC light poll skips funding | **`BLOCKED`** |
| **Mark / index / premium `1m`** | Closed `1m` `mark1m`, `index1m`, `premium1m` | Scalar `perpSpotBasisPct` only; raw prices dropped | **`BLOCKED`** |
| **Event vs receipt timestamps** | Archive bar open/close UTC ms | Cycle-level `evaluatedAtMs` / `observedWallMs`; no per-field `eventTsMs` or `receiptWallMs` | **`BLOCKED`** |
| **Spot/perp flow integrity** | Exact perp `takerBuyBase/baseVol` | `binance.js:139-141` silently substitutes `perpCvdSlope * 0.72` when spot klines missing | **`BLOCKED`** |
| **Universe breadth & `BTCUSDT` sep** | Full `qv24 >= $5M` non-equity roster incl. flat coils; `BTCUSDT` separate | Top-N absolute movers only (`minAbs24hChangePct`) — drops quiet coils & matched controls | **`BLOCKED`** |
| **Instrument mapping & equity flag** | `isExcludedLongSym()` on Binance USD-M perp | Drops `nativeSymbol`, `marginAsset`, `contractType`, `isEquityLinked` provenance | **`BLOCKED`** |
| **Passive FIFO queue fills** | Unavailable | Unavailable | **`BLOCKED` (permanent)** |

---

## 2. Economic Attribution & `$2,000` (2× Equity) 6-Month Feasibility

Derived purely from saved `R4` & `R3` summary JSONs ([economic_feasibility_attribution.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/economic_feasibility_attribution.json); zero archive scans):

### 2.1 Why `R4 H3 E1` (`+0.305%` standalone) Ended at `$975.62` Portfolio
- **Standalone (`n = 508`, `9` cens):** `+0.305%` net (`+0.339%` dir, `+$77.47 ± $0.13` rounding at `$50` slot; `avgPriceNoSlip = +0.792%`, `avgSlSlip = -0.054%`, `avgFee = -0.400%`, `avgFund = -0.034%`).
- **Portfolio (`n = 325`, `22` coins):** **`$975.62` (`-$24.38`, `avg = -0.150%`/trade)**; `skippedConc = 0`, `skippedGross = 0`, `skippedKilled = 0`, **`skippedSym = 183` (`36.02%` of all `508` executed signals!)**.
- **Exact root cause (dual failure):**
  1. **Collision / concentration distortion:** `12h` cooldown vs `48h` `E1` hold dropped `183` same-symbol re-fires whose **implied residual PnL was `+$101.85` (`+1.113%`/trade)** — *more than 100% of standalone profit* sat inside repeated continuation fires on already-open winners (`SLXUSDT +$33.93`, top-5 coins `+$80.01`), NOT independent breadth!
  2. **Underlying signal weakness:** Even standalone, UTC day-equal mean is **`-0.210%` net / `-0.172%` dir** (`tDir = -0.36`, `p = 0.7201`, Bonferroni CI `[-2.043%, +1.699%]`), **`exTop5 = -0.853%` net / `-0.822%` dir**, **`exTop10 = $877.74`**, and **`2×` cost stress killed the book (`$900.89`, `2026-12-05`)**.
- **`R3 M2B E1` contrast:** `$1,050.76` portfolio came purely from `226` pre-kill trades before `MTM_PEAK_15` killed it (`2025-07-31`, `skippedKilled = 3,388`); full `n = 3,720` standalone lost `-0.517%` net (`-0.617%` dir, `tDir = -3.51`).

### 2.2 Exact `$2,000` (2× Equity) 6-Month Math (Locked `$1,000`, Fixed `$50` Slot, `20` Max Conc, `1.0×` Gross)
- Fixed `$50` slots require `+$1,000` profit → **`N_trades × avgNetPct = 2,000` percentage-point-trades** (`182.5` days).
- **Hard `E1` (`48h` hold) capacity ceiling:** `20 × 182.5 / 2 = 1,825` trades max (`91.25×` turnover).

| Trades (6m) | Turnover | Fixed `$50` Req Net%/tr | Req Gross (`0.40%` RT + `0.05%` slip) | Req Gross (`0.10%` VIP0 + `0.05%`) | Req Gross (`2×` Stress) | Compound `5%` Diag Net%/tr | Multiple vs H3 `+0.305%` |
|---:|---:|---:|---:|---:|---:|---:|---:|
| `150` | `7.5×` | `+13.333%` | `+13.783%` | `+13.483%` | `+14.243%` | `+9.46%` | **`43.7×`** |
| `300` | `15.0×` | `+6.667%` | `+7.117%` | `+6.817%` | `+7.577%` | `+4.63%` | **`21.9×`** |
| `600` | `30.0×` | `+3.333%` | `+3.783%` | `+3.483%` | `+4.243%` | `+2.31%` | **`10.9×`** |
| `1,200` | `60.0×` | `+1.667%` | `+2.117%` | `+1.817%` | `+2.577%` | `+1.16%` | **`5.5×`** |
| `1,825` *(E1 max)* | `91.3×` | **`+1.096%`** | **`+1.546%`** | **`+1.246%`** | **`+2.006%`** | `+0.76%` | **`3.6×`** |
| `3,650` *(E2 24h max)* | `182.5×` | `+0.548%` | `+0.998%` | `+0.698%` | `+1.458%` | `+0.38%` | `1.8×` |

> **Reality check:** No tested signal across Long R1–R4 approaches `$2,000` in 6 months under locked fixed-`$50` risk (at `300–600` trades, `+3.33%..+6.67%` net/trade implies annualized uncorrelated Sharpe `> 4–6`!). `$2,000` remains an **aspirational target only** — the realistic first milestone is passing the mandatory robustness gates (`positive dir & net` at `1×` and `2×`, `exTop5 > 0`, `exTop10 > $1,000`, `adjCI > 0`, `pDirBeatsMc >= 99%`, zero `15%` kill).

---

## 3. Prospective Compact Schema (`long_r5_forward_tape_v1`) & Budget

Full spec: [PROSPECTIVE_SCHEMA_V2_3.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/PROSPECTIVE_SCHEMA_V2_3.json).
- **Method:** Synchronized local Binance USD-M diff-depth WS (`limit=1000` initial snapshot + `@depth@500ms`) emitted once per closed minute with `maxBidCoveredBps`, `maxAskCoveredBps`, `band02Complete`, `band1Complete`, `bookSynced`, `eventTsMs`, `receiptWallMs`, plus closed `1m` OHLCV + `quoteVol` + `takerBuyBase/Quote`, `MARK_1M`, `INDEX_1M`, `PREM_1M`, `OI_5M` (`oiBase` + `oiQuoteUsd` + explicit `oiUnit`), `FUNDING_SETTLE`, optional raw `FLOW_SPOT_1M` (zero synthetic fallback), `INST_META` (non-equity flag, `BTCUSDT` separate), and `GAP_EVENT`.
- **6-Month Resource Budget (`50` coins default, `182.5` days, append-only multi-member gzip JSONL):**
  - Storage: **`6.1 MB/day` → `1.11 GB` (`9.9%` of `11 GiB` free disk)**; `40` coins = `890 MB`, `60` coins = `1.34 GB`. Hard pause at **`< 5.0 GiB` free disk**.
  - RAM / CPU / REST: **`heap <= 128 MB`, `RSS <= 220 MB`**, `< 3%` of 1 core, steady-state REST `<= 30 weight/min` (abort at `x-mbx-used-weight-1m >= 1200`).

---

## 4. Pure Offline Evaluator, Verification & Execution Plan

- **Evaluator:** [forward_evaluator.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/forward_evaluator.mjs) — defaults to **`INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR`**, zero network/writes, exact frozen `R4 H3 E1` (`M3` + `C3_NO_BOOK`) & `R3 M2B E1` state machine (incl. exact `if/else-if` re-arm semantics!), forward contiguous `1m` simulator (no historical upper cutoff; enforces `>= activationCutoffMs`), `execTs = ceil(max(decisionCloseTsMs, maxFieldReceiptWallMs) / 60000) * 60000`, separate collision share diagnostic, and `PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA` hardcoded.
- **Fixture tests:** [test_long_r5_forward.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/test_long_r5_forward.mjs) → **`7/7 PASS`** (`SYNTHETIC FIXTURES ONLY`, peak **RSS `48.0 MB`**, footprint `17.9 MB`, `0.34s`, `--max-old-space-size=128`).
- **Protected hashes:** **`25/25` SHA-256 unchanged (`mismatches = 0`)** ([protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/protected_hashes_before.json), [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/protected_hashes_after.json)).
- **Preregistration:** [PREREG_LONG_LAB_R5_FORWARD.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/PREREG_LONG_LAB_R5_FORWARD.md) · [PREREG_LONG_LAB_R5_FORWARD.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r5_forward/PREREG_LONG_LAB_R5_FORWARD.json).

### Execution Plan (DO NOT START Until Explicit Owner Approval)
1. Owner reviews & approves building the isolated read-only `long_r5_forward_tape_v1` WS collector (`<= 128 MB` heap, disk pause `< 5 GiB`, zero interaction with live bot / `v4_3`).
2. Run a 24h shadow equivalence check verifying `>= 99%` complete `±1%` bands, `0` conflicts, `<= 15s` receipt latency, and non-zero `skippedSym` tracking.
3. Lock `activationCutoffMs` and collect untouched for **`6 months` (`182.5` days)** across **`>= 40` non-equity coins**, **zero retuning**.
4. Run `evaluateForwardDataset(..., { collectorApproved: true, activationCutoffMs })` once after `>= 150` fresh episodes accrue.
