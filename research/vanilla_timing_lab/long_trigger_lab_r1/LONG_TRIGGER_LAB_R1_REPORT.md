# Strong Long Trigger Lab R1 — Final Report

> **Verdict: `NO_LIVE_PROMOTION` — Hold one research candidate (`A4_SMOOTH_EQ1H` as calibrated `EARLY_LONG_LEAD` + carry-aware forward shadow only) and keep live Vanilla untouched.**
>
> Smooth `1h`-equivalent Vanilla scoring (**`A4_SMOOTH_EQ1H`**) dramatically outperforms frozen `STRONG_LONG` (`V0_NATIVE_TOP18`, `V0_NATIVE_UNMASK`, `V0_EQ1H_15M`) and `REF_5L_TREND_60` on **coverage, opportunity recall, `OPP_12_7_24H` precision, excess return vs `BTC`/peers, monotonic score calibration, and `2025-H1` unseen-coin net return** — **yet NONE of the preregistered families passes full torture gates for live promotion**:
> - On **`18M`** (previously mined diagnostic!), every preregistered broad family lost net after `0.40%` RT + `2%` SL (`A4_SMOOTH_EQ1H = -0.395%`, `A3_SMOOTH_15M = -0.419%`, `D3_PULLBACK_SCORE = -0.750%`, `B1 = -0.918%`, `C1 = -0.753%`), triggered the permanent `15%` DD kill, and `DIAG_A4_FRNEG` (`+0.734%`) proved mostly negative-funding carry (`+$759` funding vs `+$46` price PnL, `EX-TOP-10 = $199`, `EX-TOP-5% = -2.43%`).
> - On **`2025-H1`** (`2025-01-01 → 2025-05-31`, `458` coins incl. unseen & delisted `EOSUSDT`, missing OI = `UNKNOWN`), **`B25_A4_SMOOTH_EQ1H_NOOI`** was the top arm (**`+1.908%`**, unseen **`+1.813%`**, `$1,387.03`, `PF 1.18`, `2x stress $1,076.53`, `opp12 = 20.92%` vs rand `14.26%`), yet 5-day clustered `t = +0.13` (`p = 0.896`), `EX-TOP-5% = -1.494%`, `EX-TOP-10 = $906.10`, and `DD = 22.73%`.
> - **`SQUEEZE_TRAP` priority #2 unmasking (`A1_UNMASK_SQZ`) made returns worse** (`-2.588% → -3.123%`, `PF 0.36 → 0.28`), disproving the naive unmasking theory.
> - **All mined historical datasets are diagnostic, NOT fresh holdouts.** Zero live files, wallets, short labs, C1/C2/S1, `v4_3` coordinator, pilot data, or dashboards were modified.

---

## 1. Safety, Isolation & Integrity Verification

- **Additive directory only:** `research/vanilla_timing_lab/long_trigger_lab_r1/` (**60 MB** total disk footprint; `12 GiB` free on disk; zero archive duplication).
- **Zero existing edits:** **`28/28` baseline SHA-256 hashes match identically** (`source_hashes_before.json` vs `source_hashes_after.json`, `mismatches = 0`). *(Per explicit no-edit instruction, `docs/PROJECT_DIARY.md` and `docs/CRACK_REGISTER.md` were NOT modified.)*
- **Strict UTC cutoff:** Pre-08:28 AST Dec 29 live tape only (`< 2026-12-29T12:28:00Z`, `1798547280000` ms). Verified `maxIso = 2026-12-29T12:27:14.768Z`; **`85` post-cutoff cycles on Dec 29 skipped**; zero `v4_3` / dashboard / current live comparison outcomes inspected.
- **No restarts, network polling, secrets, API keys, trades, or deployment.**
- **Automated unit tests:** `test_long_trigger_lab_r1.mjs` → **`8/8 PASS`** (purged splits, funding dedupe/interval normalization/sign/causality, `SL`-before-`TP`, gap fill, overshoot, censor guard without dropping early stops, `UNKNOWN` missingness, fixed-qty accounting invariant, deterministic tie-break, permanent `15%` kill).
- **Portfolio accounting invariant:** max `|equity - (start + price + fund + fee)|` across all 23 `18M` arms = **`3.95e-11` USD**.
- **Trial registry:** `trial_registry.jsonl` logs **`29` arm summary rows** (`N_trials = 69` core arm×exit trials in `03_18m_analysis.json`, updated to **`81`** including post-hoc funding-sign diagnostics in `06_diagnostics_funding_decomp.json`).

---

## 2. Exact Current `STRONG_LONG` Trigger Map, Venue Missingness & Live Reconciliation

### 2.1 Canonical Equations & Priority Branches (`src/engine/stateMachine.js:27-379`, `src/config.js:22`)
Effective weights when `hasOnChainData = false` (all live venues): `w = (deriv: 0.30, flow: 0.30, struct: 0.30, onChain: 0.00, ctx: 0.10)`. Base score = `41.0` (`40×0.9 + 50×0.1`).
- **`derivBull = clamp(40 + [30 if oi>3 ∧ fr≤2bp ∧ ¬extPosFr else 15 if oi≥1 ∧ fr≤2.5bp ∧ ¬extPosFr] + [25 if fr≤-20bp ∧ oi>4] + [15 if basis<-0.05 ∧ spotCvd>5], 0, 100)`**
- **`flowBull = clamp(40 + [35 if spot≥10 ∧ perp≥5 else 20 if spot≥5 ∧ perp≥3] + [15 if spot≥12 ∧ spot>perp] + [10 if obi≥15], 0, 100)`**
- **`structBull = clamp(40 + [35 if isSqueeze ∧ bosBullish] + [20 if aboveVwap ∧ trend==UPTREND] + [25 if sfpLow ∨ liqFlush], 0, 100)`** (`isSqueeze`: `BB20 < 4.5%`; `bosBullish`: `close > priorHigh[-24..-4] ∧ prevClose ≥ 0.99×priorHigh`; `UPTREND`: `SMA5 > 1.015×SMA14`; `vwap`: 48-bar anchored VWAP with midpoint snap)
- **`ctxBull = clamp(50 + [30 if btcRS≥3] + [-15 if pumpAgeLegs≥3 (chg24>60)] + [15 if fundingClock≤30m ∧ fr<-20bp], 0, 100)`**
- **Decision priority (mutually exclusive):** `1. FORCE_EXIT` → `2. SQUEEZE_TRAP` (`shortVetoed ∧ (chg24≥20 ∨ z≥1.5 ∨ domMagnet==SHORT_LIQS_ABOVE)`) → `3. CAPITULATION_FLIP` → `4. STRONG_SHORT` → `5. FLIP_SHORT` → `6. NEAR_EXHAUSTION` → **`7. STRONG_LONG`** (`spotCvdSlope ≥ 10 ∧ (bosBullish ∨ isSqueeze ∨ REAL_MOMENTUM) ∧ fundingRate ≤ +0.00025 ∧ longScore ≥ 75`) → `8. HOLD_TRAIL` → `9. CHOP_NO_TRADE`.
- **Cooldown / Roster / Forming-Bar Mechanics:**
  - `paperLogger.js`: max `1` open trade per symbol, **NO post-close cooldown** (`VETO_COOLDOWN_MS = 1h` only for logging vetoes).
  - `scanner.js`: `previousStateBySymbol` tracks transitions; `CACHE_TTL_MS = 12s`; `server.js:587`: `BACKGROUND_SCAN_MS = 60s`.
  - `aggregator.js`: `auto` mode uses `qv24 ≥ $1M`, `|chg24| ≥ 5%`, `SCAN_LIMIT = 18` (`binance` mode: `$5M`, `8%`, `18`).
  - Also noted: separate `src/engine/strategies/strongLong.js` (`5L_TREND_60` & `V3_COMBO_12H`) runs alongside `evaluateToken`; **`5L_TREND_60` fired `0` times across all 184 coins × 18 months!**

### 2.2 Pre-Cutoff Live Tape Venue Completeness (`2026-12-27T04:02Z → 2026-12-29T12:27Z`, `11,080` scans, `190,543` snaps)

| Venue | Snaps (`Share%`) | `hasSpot%` | `hasOB%` | `hasWhale%` | `hasRealLiq%` | `hasTaker%` | `obi=0%` | `retail ∈ {35,52,68}%` | `topRatio=1%` | `spot≈0.72×perp%` | `SL` Snaps |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `MEXC` | 151,601 (`79.6%`) | 86.1% | 61.0% | **0.0%** | **0.0%** | 22.6% | **39.1%** | **77.5%** | **100.0%** | 3.5% | **138** (`41/55` 2h ev) |
| `GATE` | 19,159 (`10.1%`) | 37.5% | 100.0% | 90.3% | 90.3% | 90.3% | 0.2% | 1.0% | 0.0% | **68.7%** | 33 (`11/55` 2h ev) |
| `OKX` | 15,325 (`8.0%`) | 4.5% | 99.9% | **0.0%** | **0.0%** | 97.5% | 0.2% | 0.1% | **100.0%** | **97.8%** | 1 (`1/55` 2h ev) |
| `BINANCE` | 4,436 (`2.3%`) | 99.7% | 100.0% | 0.0%* | 0.0% | 0.0% | 0.1% | 0.0% | 0.0% | 55.5% | 3 (`2/55` 2h ev) |
| `HYPERLIQUID` | 21 (`0.01%`) | 90.5% | 100.0% | 0.0% | 0.0% | 9.5% | 0.0% | 0.0% | 100.0% | 9.5% | 0 |
| `BITGET` | 1 (`0.00%`) | 0.0% | 0.0% | 0.0% | 0.0% | 0.0% | 100.0% | 0.0% | 100.0% | 0.0% | 0 |

*\*`binance.js` does not attach `dataSources` metadata; native `topLongShortPositionRatio` is fetched separately.*
- **Live Replay Parity (`49,282` checked snaps):** `exactState = 99.809%`, **`exactLongScore = 86.141%`**, `strongLongLiveVsReplay = { both: 153, liveOnly: 22, replayOnly: 39 }`. **Why?** `live_tape` stores top-10 book levels (vs 20 live) and 60 candles (vs 290 live) — changing `obiPct` across the `±15%` cliff flips `longScore` between `74 (HOLD_TRAIL) ↔ 77 (STRONG_LONG)`!
- **Cross-Venue Discrepancy & Thin-Book Examples Observed Pre-Cutoff:**
  - `AXISUSDT` (`GATE`, `qv24 = $26,703`), `BANUSDT` (`GATE`, `qv24 = $170,160`), `ARXUSDT` (`MEXC`, `qv24 = $384,728`, `obiPct = 0`).
  - `AIOTUSDT` fired `STRONG_LONG` on `GATE` (`+40.81%` 24h, `-2.57bp` fr, `obi +10.2%`) and **`5 min` later on `MEXC`** (`+8.33%` 24h, `+0.50bp` fr, `obi -16.1%`)!
  - `85.5%` of 2h-deduped live `STRONG_LONG` events fired mid-candle (`p50 = 7.36m`); `minsSinceFirstSeen p50 = 138.1m` (`p90 = 2,069.2m`).
  - **Transitions:** into `STRONG_LONG`: `HOLD_TRAIL (93)`, `CHOP (21)`, `NEAR_EXH (2)`, `SQZ_TRAP (2)`; out: `HOLD_TRAIL (98)`, `CHOP (17)`, `NEAR_EXH (5)`, `SQZ_TRAP (1)`.
- **Archive Replay Is a PROXY, NOT Native Parity:** Historical `18M` lacks Spot CVD, L2 `orderBook`/`obiPct`, live sub-minute `aggTrades`, and `mark/index` basis, and uses closed `1h` OI vs live `15m`/rolling OI.

### 2.3 Gate Bottleneck Waterfall — Live Tape vs `18M` Archive (`C-LAB-02` Fixed!)

| Gate Stage | Live Tape Replayed (`49,282` checked / `190,543` snaps) | `18M` Archive (`5,514,172` `FULL_ELIG` / `8,389,776` bars) |
|---|---:|---:|
| `spotCvdSlope ≥ 10` | 26,422 | 375,346 |
| `structAny` (`bosBull ∨ isSqueeze ∨ REAL_MOM`) | 19,724 (`bos:11,157 / sqz:7,869 / rm:2,815`) | 4,244,216 (`bos:431,499 / sqz:4,089,558 / rm:28,992`) |
| `fr ≤ +2.5bp` | 42,406 | 5,355,927 |
| **`corePass` (all 3 above, ignoring score)** | **9,866** | **340,943** |
| `longScore` in `65–74` | **8,882** | **80,615** |
| `longScore ≥ 75` | **424** | **98** |
| `corePass ∧ longScore ≥ 75` | **315** (`3.2%` of core!) | **77** (`0.023%` of core!) |
| **`nearMissBlockedBy.onlyScore`** | **9,551 (`96.8%`!)** | **340,866 (`99.98%`!)** |
| Masked by higher priority | `123` (`SQZ:111, NE:11, CAP:1`) | `30` (`SQZ:25, NE:5`) |
| **Fired `STRONG_LONG` (raw / dedup / Top-18)** | `192` raw (`55` 2h-dedup) | `47` raw / `46` 12h-dedup / **`7` Top-18** |

### 2.4 Alpha, Delisted & Stock-Linked Exclusion Audit
- **Live tape (`isExcludedResMomSymbol`):** caught `16` non-crypto tickers (`GPROSTOCKUSDT`, `GPROUSDT`, `INTWUSDT`, `MINIMAXSTOCKUSDT`, `MINIMAXUSDT`, `MSTUUSDT`, `MUUUSDT`, `OPENAIUSDT`, `SNXXUSDT`, `SOXLUSDT`, `SOXSUSDT`, `USARSTOCKUSDT`, `USARUSDT`, `UVXYUSDT`, `ZHIPUSTOCKUSDT`, `ZHIPUUSDT`). **NEW leak missed by current regex:** **`GATE:MINIMAXHKDUSDT`** (HKD stock-perp suffix).
- **`18M` (`186` raw → `184` loaded):** excluded `BTCUSDT` (separate), `PAXGUSDT`. Contains 5 symbols present in `h2_2025` but absent in `90d` (`API3USDT`, `AXSUSDT`, `GRTUSDT`, `SAGAUSDT`, `XAIUSDT`).
- **`2025-H1` (`458` 15m-zip coins, `2025-01-01 → 2025-05-31`):** excluded `BTCDOMUSDT`, `BTCUSDT`, `DEFIUSDT`, `PAXGUSDT`, `USDCUSDT`, `USTCUSDT`, and **`CVXUSDT` *(flagged ambiguity: Convex Finance crypto token collides with Chevron stock ticker in `NON_CRYPTO_EXACT`!)***. Includes **delisted `EOSUSDT`**. (`blind_2025_06` was not included in `05_run_blind_2025h1.mjs` so exact covered window is Jan 1–May 31, 2025.)

---

## 3. Causal Opportunity Base Rates (`18M`, Unbiased Hourly Samples, `n=104,434`)

Total `12h`-deduped `OPP_12_7_24H` episodes across `18M`: **`16,550`** (`TRAIN: 7,856`, `DEV: 3,431`, `HOLDOUT_INT: 5,118`, `PURGE: 145`; `highVol: 11,664`, `alpha ($5M–$50M): 9,334`). `OPP_8_5_8H`: **`17,933`**.

| Cohort | Sample `n` | `OPP_8_5_8H` | `OPP_12_7_24H` | `OPP_15_8_48H` | `OPP_SUST_24H` | `ret24h` | `exBtc24h` | `net48h` (48h SL15) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| `FULL_ELIG` (`qv24 ≥ $5M`) | 104,434 | 6.26% | **8.48%** | 10.34% | 4.24% | -0.060% | +0.066% | **-0.675%** |
| `HIGH_VOL_BROAD` (`\|chg24\|≥5% ∨ atr15≥1.5%`) | 38,200 | 12.25% | **15.41%** | 17.39% | 7.02% | +0.131% | +0.231% | **-0.389%** |
| `ALPHA_LOW_MID` (`$5M–$50M`) | 63,417 | 5.45% | **7.91%** | 10.00% | 3.97% | -0.022% | +0.096% | **-0.613%** |

> **Volatility Simpson's Paradox Warning:** High-volatility coins exhibit nearly **2× higher raw `OPP_12_7_24H` rate (`15.41%` vs `8.48%`)** simply from dispersion — which is why EVERY arm below is benchmarked against a **matched-regime random null** (`split × isHighVol × isAlpha`, `500` draws).

---

## 4. `18M` Results — Signal Metrics vs Fixed-Quantity Portfolio P&L (`48h SL15`, `0.40%` RT + `2%` SL)

### 4.1 Signal-Level Metrics (Completely Separate From Portfolio P&L; `12h`-Deduped)

| Arm | `sig` | `cens` | `α%` | `OPP12%` (`null%`) | `FP12%` | `exBtc24%` | `exPeer24%` | `recE%` / `lagE` | `spent%` / `cap%` | `TR / DEV / HO net48%` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `V0_NATIVE_TOP18` | 7 | 0 | 85.7 | **0.00%** (14.48) | 100.0 | -3.346 | -2.677 | 0.00% / — | — / — | `-1.13 / +0.71 / -10.00` |
| `V0_NATIVE_UNMASK` | 46 | 5 | 76.1 | **4.88%** (9.25) | 95.1 | -0.868 | -0.592 | 0.05% / 255m | 17.4 / -2.9 | `-2.36 / -1.19 / -4.17` |
| `V0_EQ1H_15M` | 23 | 3 | 69.6 | **0.00%** (6.86) | 100.0 | -3.032 | -1.830 | 0.02% / 255m | 41.0 / -72.5 | `-2.26 / -6.81 / -2.42` |
| `REF_5L_TREND_60` | 0 | 0 | — | — | — | — | — | 0.00% / — | — / — | — |
| `BASE_SIMPLE_MOM` | 40,177 | 921 | 60.7 | 15.13% (10.09) | 84.9 | +0.193 | +0.340 | 85.8% / 240m | 21.6 / 23.0 | `-0.87 / -0.43 / +0.20` |
| `A1_UNMASK_SQZ` | 56 | 6 | 75.0 | 4.00% (10.06) | 96.0 | -1.716 | -1.605 | 0.08% / 195m | 23.9 / -7.9 | `-2.71 / -1.19 / -4.86` |
| `A2_RELAX_STRUCT` | 46 | 5 | 76.1 | 4.88% (9.01) | 95.1 | -0.868 | -0.592 | 0.05% / 255m | 17.4 / -2.9 | `-2.36 / -1.19 / -4.17` |
| **`A3_SMOOTH_15M`** | 3,831 | 23 | 65.6 | **17.57%** (12.81) | 82.4 | +0.299 | +0.566 | 14.0% / 375m | 39.7 / 5.1 | `-0.37 / -0.57 / -0.44` |
| **`A4_SMOOTH_EQ1H`** | 3,553 | 20 | 66.4 | **15.84%** (12.95) | 84.2 | **+0.439** | **+0.760** | 11.6% / 420m | 40.4 / 8.1 | `-0.26 / -0.70 / -0.41` |
| `B1_RS_ACCEL_COIL` | 6,609 | 81 | 67.3 | 13.57% (7.30) | 86.4 | +0.203 | +0.560 | 12.2% / 300m | 14.9 / 30.6 | `-1.37 / -0.55 / -0.33` |
| `B2_PRE_BREAK_IGN` | 40,193 | 2,104 | 64.5 | 9.10% (7.32) | 90.9 | +0.042 | +0.204 | 52.1% / 270m | — | `-1.14 / -0.33 / -0.61` |
| `B3_COIL_SCORE` | 7,161 | 282 | 68.7 | 11.91% (7.27) | 88.1 | +0.111 | +0.440 | 11.3% / 315m | 16.2 / 23.3 | `-1.46 / -0.31 / -0.82` |
| `C1_ABSORB_DEMAND` | 31,488 | 194 | 65.6 | 6.23% (7.75) | 93.8 | +0.043 | +0.161 | 24.8% / 120m | 5.9 / 43.7 | `-1.07 / -0.39 / -0.45` |
| `C2_CROWD_FUND_OI` | 26,859 | 1,081 | 62.7 | 7.93% (8.47) | 92.1 | -0.041 | +0.147 | 27.2% / 180m | 10.0 / 33.8 | `-0.70 / -0.48 / -0.60` |
| `C3_FLOW_CROWD_SCORE` | 18,438 | 130 | 72.3 | 7.97% (8.24) | 92.0 | -0.121 | +0.057 | 22.0% / 240m | 13.8 / 27.0 | `-0.78 / -0.47 / -0.34` |
| `D1_TREND_PB_RECLAIM` | 14,665 | 348 | 59.6 | 12.46% (9.66) | 87.5 | +0.040 | +0.523 | 22.3% / 195m | 8.6 / 27.3 | `-1.62 / -0.45 / -0.49` |
| `D2_FAILED_BD_RECLAIM` | 21,548 | 1,246 | 56.6 | 9.35% (8.14) | 90.7 | -0.051 | +0.484 | 23.9% / 150m | 3.2 / 32.8 | `-1.40 / -0.46 / -0.42` |
| **`D3_PULLBACK_SCORE`** | 9,536 | 134 | 50.8 | **17.56%** (11.91) | 82.4 | +0.315 | **+0.795** | 22.1% / 255m | 13.6 / 20.6 | `-1.36 / -0.61 / +0.19` |

*(Unfiltered `EARLY_*` ranking tiers: `EARLY_A3 n=18,990 o12=16.15% net=-0.593%`; `EARLY_A4 n=17,054 o12=16.20% net=-0.618%`; `EARLY_B3 n=51,843 o12=9.53% net=-0.836%`; `EARLY_C3 n=58,715 o12=7.86% net=-0.643%`; `EARLY_D3 n=44,596 o12=10.87% net=-0.860%`.)*

### 4.2 Fixed-Quantity Portfolio P&L, Stress, Concentration & Permanent 15% Kill (`$1,000` Start, `$100` Fixed Notional, Max 10 Concurrent)

| Arm | `avgNet48` (`px / fund`) | `PortEq` | `PF` | `DD%` | `SR` | `DSR(69)` | `EX-TOP-10` | `2× Stress` | `24h SL10` | `KillInit / KillTrail` | `HHI` / `Top1` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|---|
| `V0_NATIVE_TOP18` | -4.669% (`-4.20 / -0.07`) | $967.31 | 0.13 | 3.6% | -1.27 | 0.0% | $1,000.00 | $962.81 | $963.03 | N / N | 0.248 / ESPORTS $3.5 |
| `V0_NATIVE_UNMASK` | -2.588% (`-2.24 / +0.05`) | $893.89 | 0.36 | 10.9% | -1.84 | 0.0% | $839.70 | $870.69 | $951.32 | N / N | 0.048 / UNI $15.5 |
| `V0_EQ1H_15M` | -3.221% (`-2.95 / +0.13`) | $935.58 | 0.41 | 9.2% | -1.13 | 0.1% | $913.23 | $924.18 | $918.83 | N / N | 0.094 / MAGIC $30.0 |
| `BASE_SIMPLE_MOM` | -0.483% (`-0.21 / +0.13`) | -$669.02 | 0.90 | 158.7% | -1.19 | 0.0% | -$1,707.93 | -$2,819.12 | -$2,601.06 | Y@569 / Y@188 | 0.011 / LAB $425 |
| `A1_UNMASK_SQZ` | -3.123% (`-2.90 / +0.18`) | $843.85 | 0.28 | 15.9% | -2.27 | 0.0% | $791.08 | $813.65 | — | Y@50 / Y | — |
| `A3_SMOOTH_15M` | -0.419% (`-0.39 / +0.37`) | -$102.04 | 0.90 | 112.8% | -1.12 | 0.0% | -$1,496.54 | -$1,545.24 | -$503.96 | Y@487 / Y@340 | 0.010 / SYN $328 |
| `A4_SMOOTH_EQ1H` | -0.395% (`-0.27 / +0.28`) | -$112.69 | 0.88 | 108.2% | -1.19 | 0.0% | -$1,226.74 | -$1,390.99 | -$420.42 | Y@1196 / Y@439 | 0.010 / LAB $175 |
| `B1_RS_ACCEL_COIL` | -0.918% (`-0.62 / +0.11`) | -$115.27 | 0.90 | 135.1% | -1.05 | 0.0% | -$2,069.80 | -$1,615.17 | -$1,097.11 | Y@355 / Y@197 | 0.012 / AKE $641 |
| `C1_ABSORB_DEMAND` | -0.753% (`-0.41 / +0.06`) | -$1,126.42 | 0.79 | 197.1% | -2.10 | 0.0% | -$1,406.09 | -$2,657.92 | -$2,110.20 | Y@511 / Y@161 | 0.008 / FIL $157 |
| `D3_PULLBACK_SCORE` | -0.750% (`-0.59 / +0.24`) | $42.22 | 0.93 | 127.9% | -0.80 | 0.1% | -$1,155.79 | -$1,720.08 | -$888.97 | Y@503 / Y@315 | 0.011 / RIVER $317 |

*(Negative uncapped fixed-qty `PortEq` indicates cumulative losses exceeded `$1,000` when `killMode = NONE`; `KillInit / KillTrail` permanently halt trading at `-15%`.)*

---

## 5. Calibration (`EARLY_LONG_LEAD` Evidence Ranks), Matched-Rate & Carry Decomposition

### 5.1 Unbiased Calibration Across `52,055` Hourly `FULL_ELIG` Samples *(Calibrated Evidence Ranks — NOT Win Probabilities!)*

| Family (`mono` / `baseOpp12`) | `0–44` | `45–54` | `55–64` | `65–74` | `75–100` |
|---|---|---|---|---|---|
| **`A3`** (`0.90` / `8.30%`) | 7.54% (`-0.61%`) | 12.59% (`-1.03%`) | 17.33% (`-1.03%`) | **20.28% (`+0.26%`, n=434)** | 18.00% (`-2.00%`, n=50) |
| **`A4`** (**`1.00`** / `8.27%`) | 7.52% (`-0.62%`) | 12.04% (`-0.82%`) | 16.99% (`-0.79%`) | 17.48% (`-1.09%`, n=515) | **18.75% (`-0.62%`, n=48)** |
| `B3` (`0.80` / `8.30%`) | 8.56% (`-0.56%`) | 6.75% (`-0.71%`) | 8.39% (`-1.18%`) | 12.79% (`-1.05%`, n=1,173) | 14.58% (`-0.10%`, n=96) |
| `C3` (`0.70` / `8.30%`) | 8.04% (`-0.66%`) | 9.36% (`-0.61%`) | 8.60% (`-0.61%`) | 8.57% (`-0.58%`, n=1,179) | 9.93% (`-0.57%`, n=151) |
| **`D3`** (**`1.00`** / `8.26%`) | 7.53% (`-0.56%`) | 7.85% (`-0.74%`) | 10.20% (`-0.97%`) | **18.79% (`-0.20%`, n=1,325)** | **19.74% (`-2.40%`, n=380)** |

### 5.2 Matched-Rate Comparison (`top_100 / top_300 / top_600` Highest-Scored Events)

| Rate Tier | `EARLY_A3` | `EARLY_A4` | `EARLY_B3` | `EARLY_C3` | `EARLY_D3` | Ref: `V0_UNMASK` (`n=46`) |
|---|---|---|---|---|---|---|
| **`top_100`** | `o12=22.3%`, `net=+0.11%`, `$1,010`, `px=-0.63% / f=+1.14%` | **`o12=20.2%`, `net=+0.94%`, `$1,059`, `px=-0.37% / f=+1.71%`** | `o12=17.5%`, `net=-4.72%`, `$560` | `o12=13.3%`, `net=+0.46%`, `$984` | `o12=15.0%`, `net=-2.49%`, `$797` | `o12=4.9%`, `net=-2.59%`, `$894` |
| `top_300` | `o12=24.1%`, `net=-0.54%`, `$922` | `o12=23.7%`, `net=-0.46%`, `$876` | `o12=15.7%`, `net=-1.92%`, `$469` | `o12=8.2%`, `net=-0.91%`, `$684` | `o12=23.7%`, `net=-0.71%`, `$866` | — |
| `top_600` | `o12=21.0%`, `net=-0.59%`, `$906` | `o12=21.4%`, `net=-0.40%`, `$842` | `o12=17.0%`, `net=-1.07%`, `$461` | `o12=9.4%`, `net=-0.97%`, `$507` | `o12=22.7%`, `net=-1.15%`, `$330` | — |

### 5.3 Funding Carry vs Pure Price Alpha (`06_diagnostics_funding_decomp.json` — **POST-HOC DIAGNOSTIC**)
- **`EARLY_A4 top_100`** (`+$59` net) had **`px48 = -0.37%`, `fund48 = +1.71%`**, `DEV = -2.40%`, dominated by `INITUSDT (+97.2%)`, `AIOTUSDT (+79.6%)`, `CLOUSDT (+79.0%)`.
- **`A3_SMOOTH_15M`** funding split: `≤-10bp (n=405): px=+0.10%, f=+2.59%, net=+2.29%` | `(-10,0) (n=865): px=+0.14%, f=+0.36%, net=+0.10%` | `≥0 (n=2,538): px=-0.64%, net=-1.03%`.
- **`A4_SMOOTH_EQ1H`** funding split: `≤-10bp (n=291): px=+0.92%, f=+2.55%, net=+3.07%` | `(-10,0) (n=761): px=-0.06%, f=+0.30%, net=-0.16%` | `≥0 (n=2,481): px=-0.48%, net=-0.87%`.
- **Full torture on `POST-HOC` slices** *(NOT preregistered, NOT promoted!)*:
  - `DIAG_A3_FRNEG` (`n=1,270`): `$1,454.82` (`px -$152.04` / **`fund +$1,021.66`** / `fee -$414.80`), `tNet=+0.27`, `tPx=-0.69`, `EX5%=-2.51%`, **`EX-TOP-10=$129.80`**, `2x=$764.62`, `killT=Y`, `DSR(81)=3.49%`.
  - `DIAG_A4_FRNEG` (`n=1,052`): `$1,450.92` (`px +$46.21` / **`fund +$759.11`** / `fee -$354.40`), `tNet=+0.31`, `tPx=-0.22`, `EX5%=-2.43%`, **`EX-TOP-10=$198.60`**, `2x=$902.72`, `killT=Y`, `DSR(81)=4.05%`.
  - `A4_SMOOTH_EQ1H` on `HiLiq ≥$50M` (`n=1,188`): `$1,501.40`, `exPeer24h=+1.607%`, **yet `tNet=-0.63`, `tPx=-0.74`, `EX-TOP-10=$343.61`, `top5=$697.22` (`RIVERUSDT +$218`), `EX5%=-2.09%`.**
- **Key scientific insight:** Removing the `longScore ≥ 75` cliff yields a **real, monotonic `OPP_12_7_24H` and peer-relative ranking signal** (`A3`, `A4`, `D3`), **but standalone directional price edge after `0.40%` RT + `2%` SL is weak/outlier-concentrated** — the dramatic `$1,451–$1,455` headline PnL in `fr < 0` slices comes overwhelmingly from **short-squeeze funding carry**, NOT directional chart alpha!

---

## 6. Independent Cross-Checks: `2025-H1` (`458` Coins, Unseen + `EOSUSDT`) & `hires_s3` (`25` Alts)

### 6.1 `2025-H1` Cross-Check (`2025-01-01 → 2025-05-31`, OI/Whale/Retail = `UNKNOWN`, Never Imputed!)
*Note: `1m` zips cover ~40% of coin-months (`481` Q1 / `495` Q2 vs `2,110` 15m coin-months); missing `1m` zips fail closed (`censored`).*

| Arm | `sig` / `filled` (`unseen`) | `OPP12%` | `exBtc24%` | `net48%` (`unseen%`) | `tNet (30 cl)` | `PortEq` | `PF` | `DD%` | `EX-TOP-10` | `2× Stress` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `B25_V0_NOOI_PROXY` / `EQ1H` | `0` / `0` | — | — | — | — | $1,000 | — | 0.0% | $1,000 | $1,000 |
| `__RAND__` (hourly baseline) | 1,325 / 1,325 (`919`) | 14.26% | +0.260 | -0.338% (`-0.189`) | -0.63 | $219.07 | 0.78 | 84.3% | -$387.55 | -$270.53 |
| `B25_BASE_SIMPLE_MOM` | 36,932 / 21,190 (`25,273`) | 19.01% | +0.031 | -0.291% (`-0.460`) | -1.04 | $543.62 | 0.91 | 105.2% | -$546.82 | -$146.48 |
| `B25_A3_SMOOTH_NOOI` | 4,868 / 2,304 (`3,370`) | 19.08% | +0.422 | +1.052% (`+1.111`) | -0.83 | $924.31 | 0.98 | 48.5% | $523.40 | $493.31 |
| **`B25_A4_SMOOTH_EQ1H_NOOI`** | 2,191 / 1,034 (`1,509`) | **20.92%** | **+0.671** | **+1.908% (`+1.813`)** | **+0.13** | **$1,387.03** | **1.18** | **22.7%** | **$906.10** | **$1,076.53** |
| `B25_B1_RS_ACCEL_COIL` | 5,715 / 3,679 (`3,894`) | 16.19% | -0.642 | -1.604% (`-1.369`) | -2.84 | -$409.75 | 0.67 | 156.3% | -$498.99 | -$969.05 |
| `B25_B3_COIL_SCORE` | 5,341 / 3,270 (`3,671`) | 15.41% | -0.584 | -1.706% (`-1.795`) | -3.07 | $109.22 | 0.77 | 125.9% | -$318.32 | -$408.18 |
| `B25_C1_ABSORB_DEMAND` | 26,003 / 12,175 (`17,175`) | 11.99% | -0.399 | -1.412% (`-1.496`) | -0.96 | -$18.07 | 0.75 | 120.3% | -$351.80 | -$597.57 |
| `B25_C3_NOOI_FLOW_SCORE` | 16,745 / 8,046 (`11,841`) | 13.50% | -0.012 | +0.105% (`+0.024`) | -0.70 | $1,036.35 | 1.01 | 78.2% | $557.99 | $539.25 |
| `B25_D1_TREND_PB_RECLAIM` | 12,079 / 7,030 (`8,123`) | 17.18% | +0.095 | -0.626% (`-0.929`) | -2.05 | $549.06 | 0.89 | 98.3% | -$255.75 | $0.66 |
| `B25_D2_FAILED_BD_RECLAIM` | 15,162 / 7,779 (`9,835`) | 14.36% | -0.262 | -1.039% (`-1.412`) | -2.37 | $182.54 | 0.81 | 82.2% | -$304.81 | -$396.86 |
| `B25_D3_PULLBACK_SCORE` | 8,046 / 5,733 (`5,273`) | 20.79% | +0.176 | -0.209% (`-0.644`) | -1.84 | $155.54 | 0.81 | 126.4% | -$38.77 | -$415.36 |

### 6.2 `hires_s3` Venue-Rich Family C Diagnostic (`2026-11-26 → 2026-12-25`, `25` Alts, `43,089` Bars, `100%` L2/Basis/5m-OI Coverage)
- `H_C3_BASE` (`n=62, 7 coins`): `opp12=4.92%`, `exBtc24h=-1.88%`, `net=-1.526%`, `$874.44`, `PF=0.57`
- `H_C3_PLUS_L2_BASIS_5MOI` (`n=33, 6 coins`): `opp12=12.50%`, `exBtc24h=-1.98%`, `net=-0.555%`, `$947.03`, `PF=0.68` *(tiny improvement, still negative after costs and behind `H_BASE_MOM` `-0.449%`!)*
- Standalone `H_C_L2_OBI_POS` (`-1.820%`), `H_C_NEG_BASIS_ACCUM` (`-1.008%`), and `H_C_5MOI_FLUSH_RECLAIM` (`-0.861%`) all lost net after costs.

---

## 7. Simple Verdict & Forward-Validation Candidate (No Live Changes)

1. **Rejected / Closed for standalone R1:** Unconditioned **`B1/B2/B3`**, **`C1/C2/C3`**, **`D1/D2/D3`**, **`A1_UNMASK_SQZ`**, **`A2_RELAX_STRUCT`**, **`V0_NATIVE_TOP18`**, **`V0_EQ1H_15M`**, and **`REF_5L_TREND_60`**. (Note: `D3` showed monotonic `OPP12` ranking `mono=1.00` and best `exPeer24h=+0.795%` on `18M`, yet failed `2025-H1` net/ex10 — keep strictly as a watch telemetry metric, not a trade trigger!)
2. **One Candidate for Later *Isolated* Forward Shadow Validation ONLY (if owner approves):**
   - **`A4_SMOOTH_EQ1H`** (`1h`-equivalent smooth ramps over Vanilla's own factors, **missing = `UNKNOWN`**, **NO `MEXC` fake ratios**, **NO `longScore ≥ 75` cliff**, **explicit stock-linked exclusion incl. `HKD` suffix**):
     - Log **two clearly separated outputs**: `EARLY_LONG_LEAD` (`score ≥ 60`, watch/ranking only with calibrated empirical band metadata) vs `CONFIRMED` (`score ≥ 70 ∧ fund8hEq ≤ 2.5bp ∧ realTakerImb3h ≥ 5`).
     - Log **`price_pnl` and `funding_pnl` separately**, plus `qv24`, venue provenance, and `fr < 0` vs `fr ≥ 0` telemetry tags — so future forward evaluation (`≥ 100` fresh closed trades on clean Binance/Gate/OKX feeds, `EX-TOP-10`, `2×` slippage, `1m` wick fills) proves whether `A4_SMOOTH_EQ1H` delivers genuine **non-carry** alpha or purely negative-funding carry.
     - Do **NOT** alter live `stateMachine.js`, `paperLogger.js`, existing wallets, `SCAN_LIMIT=18`, or running daemons without explicit owner sign-off.

---

## 8. Reproducible Artifacts (`research/vanilla_timing_lab/long_trigger_lab_r1/`)
- Preregistration: [PREREG_LONG_LAB_R1.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/PREREG_LONG_LAB_R1.md), [PREREG_LONG_LAB_R1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/PREREG_LONG_LAB_R1.json)
- Hashes & Registry: [source_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/source_hashes_before.json), [source_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/source_hashes_after.json), [trial_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/trial_registry.jsonl)
- Scripts & Tests: [lib_long_lab.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/lib_long_lab.mjs), [test_long_trigger_lab_r1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/test_long_trigger_lab_r1.mjs), [01_live_reconcile_and_inventory.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/01_live_reconcile_and_inventory.mjs), [02_run_18m_long_lab.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/02_run_18m_long_lab.mjs), [03_analyze_18m_and_controls.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/03_analyze_18m_and_controls.mjs), [04_run_hires_s3_family_c.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/04_run_hires_s3_family_c.mjs), [05_run_blind_2025h1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/05_run_blind_2025h1.mjs), [06_diagnostics_funding_decomp_and_gates.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/scripts/06_diagnostics_funding_decomp_and_gates.mjs)
- Result JSONs: [01_live_reconcile_and_inventory.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/results/01_live_reconcile_and_inventory.json), [02_18m_collection_meta.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/results/02_18m_collection_meta.json), [03_18m_analysis.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/results/03_18m_analysis.json), [04_hires_s3_family_c.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/results/04_hires_s3_family_c.json), [05_blind_2025h1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/results/05_blind_2025h1.json), [06_diagnostics_funding_decomp.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r1/results/06_diagnostics_funding_decomp.json)
