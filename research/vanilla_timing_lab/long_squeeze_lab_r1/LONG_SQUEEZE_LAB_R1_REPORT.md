# Strong Long Squeeze Lab R1 — Final Report

> **Verdict: `NO_LIVE_PROMOTION` — Zero preregistered squeeze mechanisms produced genuine, repeatable, fee-cleared upward *price* alpha.**
>
> Across **both** non-pooled Binance USD-M diagnostic tiers — **`hires_s3` 225-day** (`25` alts, `325,978` eligible bars, exact `5m oiBase`, `topPosLS` vs `topAcctLS`, `premium1m`, `bookDepth` cumulative `%`-band OBI, `1m takerBuyBase`) and **`18M`** (`184` alts, `5,517,072` eligible bars, causal-shifted `oiBaseProxy`, `topPosLS`, exact `1m takerBuyBase`) — **every single arm had negative average price-only (`no-funding`) P&L at the primary `24h / SL 10%` horizon** (except tiny underpowered `hires_s3` `B1 n=2` / `B3 n=15` / `B6 n=16` / `B4 n=514 +0.13%` — all statistically indistinguishable from zero and negative net after `0.40%` RT fees on `18M`).
>
> Three concrete mechanistic findings emerged:
> 1. **Negative funding / crowding ≠ squeeze price alpha.** Extreme negative funding (`≤ -20bp/8h`) produced higher raw `+12%/-6%` impulse hit rates (`16.52%` hires / `11.23%` 18M) **simultaneously with catastrophic false-break trap rates (`43.48%` hires / `25.26%` 18M)** and severe price losses (**`-4.735%` hires `t=-2.94, p=0.0033`** / **`-1.932%` 18M `t=-4.90, p<0.0001`**). The sole arm surviving `MTM15` kill on `18M` (**`B2_SQZ_MOM_BUILD`**, `$1,050.65`, `DD 12.65%`) had **negative price-only P&L (`-$49.78`, `noFundEq = $852.62`)** — 100%+ of its `+$50.65` net came from **`+$198.03` funding carry**, and it failed `EX-TOP-10` (`$706.63` uncapped / `$864.07` MTM15), `EX-TOP-5%` (`-1.341%`), `2×` stress (`$860.47`), and `HOLDOUT_INT` (`-1.219%`).
> 2. **Rising OI beats falling OI after crowding — yet still misses fees on price.** Contrary to the naive "falling OI = covering squeeze fuel" story, **`B2_SQZ_MOM_BUILD` (rising OI) beat `B1_SQZ_COVERING` (falling OI)** by `+1.80%` price / `+1.93%` net on `18M` (`B6` beat `B5` by `+0.65%` price on `18M` and `+4.59%` on tiny `hires_s3`). Still, neither cleared fees on price (`B2 px = -0.195%`, `B6 px = -0.110%` on `18M`).
> 3. **Persistent cumulative `bookDepth` bid-OBI weakened sweep/reclaim.** On `hires_s3` (225d), `C1_SWEEP_RECLAIM_FLOW` (`-0.391%` px) deteriorated to **`-1.203%` px** when adding persistent `±1%` bid-OBI (`C2_SWEEP_RECLAIM_OBI_PERSIST`, `n=57`) and **`0.00%` `sqz12` / `-1.002%` px** with funding/discount added (`C3`, `n=35`). Note: `book1m` is cumulative `%`-band depth, NOT resting L2 price-level queue/spoofing.
>
> **All cached archives are previously mined = DIAGNOSTIC ONLY, NOT fresh holdouts.** Zero edits were made to production, live wallets, `long_trigger_lab_r1`, `short_lab_r1`/`r2`, `v4_3`, leaderboard, or diary files.

---

## 1. Isolation, Safety, Forensic Safeguards & Integrity Checks

- **Additive directory only:** `research/vanilla_timing_lab/long_squeeze_lab_r1/` (**312 KB** total disk footprint; `11 GiB` free on disk; zero duplicate raw caches; peak RAM `351 MB` under `--max-old-space-size=768`, sequential single-process execution while `short_lab_r2` ran).
- **Zero existing edits:** **`23/23` baseline SHA-256 hashes match identically** (`mismatches = 0`, see [source_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/source_hashes_before.json) / [source_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/source_hashes_after.json)). *(Per explicit no-edit instruction, `docs/PROJECT_DIARY.md` and `docs/CRACK_REGISTER.md` were NOT modified.)*
- **Strict UTC cutoff:** Pre-08:28 AST Dec 29 tape only (`< 2026-12-29T12:28:00Z`, `1798547280000` ms). Verified `maxIso = 2026-12-29T12:27:14.768Z`; **`134` post-cutoff cycles skipped**; zero `v4_3` / pilot / leaderboard outcomes inspected.
- **Forensic catches fixed *before* outcome evaluation:**
  1. **55-minute lookahead trap in `18M` `metrics` JSONs:** Verified directly against `hires_s3.metrics5m` (`SOLUSDT` `2026-05-15`, `2026-07-03`, `2026-11-26`) and `download2025H2.js:235-238` that hour key `h:00` actually stores the **`:55` snapshot of hour `h`**. Fixed via `causal18mHourKey(execTs) = floor((execTs - 55m) / 1h) * 1h`.
  2. **Account ratio ≠ position size:** Verified `whale1h = topLongShortPositionRatio` (size-weighted top-20% ratio) and `retail1h = globalLongShortAccountRatio` (account count ratio, NOT size). On `hires_s3`, `topPosLS <= 1.30` and `topAcctLS <= 1.30` **disagreed on `85,647 / 325,851` (`26.3%`) eligible bars**!
  3. **OI price-inflation mirage:** `oiUsd` rises mechanically with price during squeezes even with zero new contracts. **`11,552` `hires_s3` bars (`3.5%`)** and **`164,763` `18M` bars (`3.0%`)** had `oiUsd4h ≥ +2%` while real `oiBase` / `oiBaseProxy` was `≤ 0%`!
  4. **Exact aggressive taker flow verified:** `chunks_1m[6]` across all four `18M` vaults matches Binance `takerBuyBase` (`hires_s3.klines1m[8]`) identically — zero OHLCV candle-CVD proxy needed.
  5. **Funding truncation fail-closed:** `mega_7y/funding` alone misses `STGUSDT` post-`2025-06` and stops early on `EPICUSDT` (`2026-10-20`), `STGUSDT` (`2026-09-24`), and 8 coins (`2026-11-30`). Merged all local Binance funding vaults (**`0` conflicts** on both tiers) and **censored** trades lacking continuous funding coverage (`MISSING_FUNDING_COVERAGE` — never faked as `0`).
  6. **Stock-perp & ambiguous ticker guard:** Patched `HKD` suffix leak (`GATE:MINIMAXHKDUSDT` caught alongside 22 other non-crypto tickers on pre-cutoff `live_tape`), excluded `BTCUSDT` (separate ref) and `PAXGUSDT` on `18M`, flagged `CVXUSDT` as ambiguous (`NON_CRYPTO_EXACT` equity collision).
- **Tests & invariants:** `test_long_squeeze_lab_r1.mjs` **`10/10 PASS`**; max fixed-qty accounting error across all 30 tier×arm portfolios (primary `MTM_15` + `DIAGNOSTIC_UNCAPPED`) = **`2.08e-10` USD**.

---

## 2. True Data & L2 / OI / Positioning Inventory

| Tier | Window & Universe | Truly Measured Same-Venue Fields | Explicitly `UNKNOWN` (Never Faked) | Verdict |
|---|---|---|---|---|
| **`hires_s3` (225d)** | `2026-05-15 → 2026-12-25` (`18` alts × 225d, `DYDXUSDT` 194d, `5` alts × 30d + `BTCUSDT` ref; `325,978` elig bars) | `1m` OHLCV + exact `takerBuyBase`; `mark1m/index1m/premium1m` (`98.2%`); `5m` exact `oiBase/oiUsd/topPosLS/topAcctLS/globalAcctLS/takerLS` (`99.96%`); `book1m` (`30s` cumulative `±0.2%/±1%/±2%/±5%` depth, `99.2%`); merged Binance funding (`0` conflicts) | Resting L2 price-level queue / spoofing / cancellations; spot CVD | Diagnostic (small 25-alt universe, mined archive) |
| **`18M`** | `2025-07-01 → 2026-12-25` (`184` Binance USD-M alts; `5,517,072` elig bars) | `15m` OHLCV; `1m` OHLC + `baseVol` + exact `takerBuyBase` (`94.7%` 1h cov); causal-shifted `1h` `oiUsd` (`oiBaseProxy = oiUsd/px_at_h55`), `topPosLS`, `globalAcctLS` (`99.8%`); merged Binance funding (`0` conflicts) | `bookDepth` / L2 OBI; `mark/index/premium` basis; `topAcctLS`; exact `5m oiBase`; spot CVD | Diagnostic (mined archive, NOT independent OOS) |
| **`live_tape` pre-cutoff** | `2026-12-27T04:02Z → 2026-12-29T12:27Z` (`56.41h`, `11,080` cycles, `190,543` snaps, `134` post-cutoff skipped) | `MEXC 79.6%` (`topRatioNot1=0%`, `retailReal=22.5%`, `OB=61%`), `GATE 10.1%` (`OB=100%`, `topRatioNot1=99.8%`, `spot=37.6%`), `OKX 8.0%` (`topRatioNot1=0%`, `spot=4.5%`, `basis=2.1%`), `BINANCE 2.3%` (`4,436` snaps, `~100%` complete). Only **`11,565`** non-MEXC snaps have OB+nonzero OBI+OI+topRatio+spot | Full `MEXC`/`OKX` positioning, `MEXC` resting flow; `1m` execution archive | **`DATA_LIMITED`** for statistical squeeze test (schema audit only) |

*(Note: `frontier_data/metrics_5y_weekly` are coarse full-day weekly means requiring `+24h` lag; `l10_*_1h` covers only 10 majors at 1h without OI/L2/positioning — neither supports staged 1m/15m squeeze execution.)*

---

## 3. Tier 1 — `hires_s3` 225-Day Microstructure, Basis & L2 Study (`25` Alts)

**Primary execution:** next same-venue `1m` open, `H24_SL10` (`24h`, `SL 10%`, `0.40%` RT + `2%` SL overshoot), **`$1,000` start, `$100` fixed qty, max 10 concurrent, permanent `15%` hourly MTM kill ALWAYS ON**. `752` deduped `SQZ_IMPULSE_15_8_24H` episodes; `nTrials = 54`. *(EX-TOP-10 marked `—` when unique coins `≤ 10`.)*

| Arm | `cand → fill (cens)` | `coins` | `sqz12%` (`rand`) | `trap12%` (`rand`) | `px24%` (`t`, `p`) | `fund24%` | `net24%` (`ex5%`) | `MTM15 Eq` (`noFund`, `DD%`, `kill`) | `UNCAP Eq` (`ex10`) *(diag)* |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `SETUP_A_CROWD` | 62 → 62 (0) | 9 | 6.45 (9.85) | 30.65 (17.82) | -2.237 (-2.02, 0.044) | +1.311 | -1.326 (-2.872) | **$865.77** ($804.83, 15.0%, **Y**) | $859.04 (—) |
| `SETUP_A_NO_FUND` | 193 → 182 (11) | 18 | 6.04 (9.51) | 29.67 (17.42) | -0.766 (-2.15, 0.031) | +0.424 | -0.742 (-2.424) | **$889.57** ($845.39, 15.4%, **Y**) | $693.55 ($683.55) |
| `SETUP_A_DISC_HIRES` | 124 → 118 (6) | 17 | 3.39 (8.33) | 24.58 (15.56) | -1.434 (-2.20, 0.028) | +0.659 | -1.174 (-1.939) | **$875.04** ($831.33, 15.0%, **Y**) | $811.14 ($794.75) |
| `SETUP_A_ACCT_DIAG` | 93 → 93 (0) | 13 | 6.45 (10.55) | 21.51 (18.16) | -1.983 (-2.27, 0.023) | +0.861 | -1.522 (-2.785) | **$860.17** ($800.03, 15.9%, **Y**) | $865.23 ($882.27) |
| `B1_SQZ_COVERING` | 2 → 2 (0) | 2 | 0.00 (—) | 0.00 (—) | +1.005 (+0.24, 0.808) | +0.065 | +0.670 (—) | $1,001.34 ($1,001.21, 0.9%, N) | $1,001.34 (—) |
| `B2_SQZ_MOM_BUILD` | 5 → 5 (0) | 2 | 20.00 (11.10) | 40.00 (22.50) | -0.261 (-0.08, 0.936) | +0.425 | -0.236 (—) | $998.82 ($996.69, 2.0%, N) | $998.82 (—) |
| `B3_SQZ_CONFIRM_NOOI` | 15 → 15 (0) | 6 | 6.67 (12.20) | 13.33 (20.57) | +0.009 (-0.82, 0.413) | +0.377 | -0.014 (—) | $1,003.78 ($998.48, 2.5%, N) | $1,003.78 (—) |
| `B4_CONFIRM_UNSTAGED` | 542 → 514 (28) | 23 | 8.56 (8.04) | 14.01 (15.55) | +0.130 (+0.17, 0.867) | +0.107 | -0.163 (-1.592) | **$919.24** ($900.51, 16.6%, **Y**) | $985.70 ($662.82) |
| `B5_NOFUND_COVERING` | 11 → 10 (1) | 6 | 0.00 (11.90) | 10.00 (21.50) | -2.819 (-1.02, 0.309) | +0.012 | -3.207 (—) | $967.93 ($967.81, 3.4%, N) | $967.93 (—) |
| `B6_NOFUND_MOM_BUILD` | 19 → 16 (3) | 7 | 18.75 (12.16) | 12.50 (20.34) | +1.773 (+0.65, 0.513) | +0.091 | +1.464 (—) | $1,021.81 ($1,020.39, 2.0%, N) | $1,021.81 (—) |
| `C1_SWEEP_RECLAIM_FLOW` | 241 → 230 (11) | 24 | 5.65 (6.75) | 18.26 (13.85) | -0.391 (-0.53, 0.599) | +0.093 | -0.698 (-1.914) | **$884.64** ($868.82, 15.7%, **Y**) | $852.69 ($747.90) |
| **`C2_SWEEP_OBI_PERSIST`** | 60 → 57 (3) | 18 | 7.02 (4.96) | 14.04 (10.26) | **-1.203** (-1.03, 0.301) | -0.021 | **-1.623** (-2.469) | **$919.69** ($920.85, 10.4%, N) | $919.69 ($876.03) |
| `C3_SWEEP_CROWD_OBI` | 37 → 35 (2) | 10 | **0.00** (2.46) | 11.43 (6.50) | -1.002 (-0.90, 0.368) | -0.004 | -1.406 (-1.922) | **$950.81** ($950.93, 5.6%, N) | $950.81 (—) |
| `C2_SENS_OBI02` (`±0.2%`) | 31 → 29 (2) | 15 | 6.90 (8.10) | 17.24 (16.07) | -0.344 (-0.42, 0.671) | -0.021 | -0.765 (-2.810) | $977.82 ($978.43, 6.6%, N) | $977.82 ($912.29) |
| `C2_SENS_OBI2` (`±2%`) | 110 → 104 (6) | 20 | 4.81 (6.05) | 21.15 (12.32) | -0.016 (+0.71, 0.481) | +0.015 | -0.401 (-1.953) | $970.45 ($968.90, 10.3%, N) | $970.45 ($824.59) |
| `CTRL_SIMPLE_MOM` | 2,938 → 2,811 (127) | 25 | 8.19 (7.94) | 15.62 (15.17) | -0.042 (-0.97, 0.331) | +0.080 | -0.363 (-1.846) | $1,068.69* ($1,034.85, 19.6%, **Y**) | **$531.91 ($147.90)** |
| `CTRL_NEG_FUND_CARRY` | 267 → 265 (2) | 14 | 13.21 (11.93) | 29.43 (21.17) | -1.525 (-1.41, 0.160) | +1.325 | -0.600 (-2.488) | **$923.03** ($876.71, 15.2%, **Y**) | $977.63 ($766.04) |
| **`CTRL_FUND_EXTREME`** | 117 → 115 (2) | 7 | **16.52** (13.60) | **43.48** (23.92) | **-4.735** (-2.94, **0.003**) | +2.774 | **-2.361** (-4.537) | **$884.46** (**$658.47**, 15.9%, **Y**) | $863.69 (—) |

*\*`CTRL_SIMPLE_MOM` stopped via `MTM_TRAIL_15` on `2026-06-05` after an early lucky swing — uncapped loss is `-$468` (`ex10 = $147.90`). Note also `C2_SENS_OBI02` `h48 = +8.726%` (`n=29`, outlier-driven; `h12 = -1.193%`, `h24 = -0.765%`, `ex5 = -2.810%`).*

- **Key `hires_s3` takeaway:** `topPosLS` (`SETUP_A_CROWD`) vs `topAcctLS` (`SETUP_A_ACCT_DIAG`) both failed on price (`-2.24%` vs `-1.98%`). `SETUP_A_CROWD` decayed further in `H_LATE` (`n=9, px=-7.72%, net=-4.69%`). Family B was too rare on 25 alts (`B1 n=2`, `B2 n=5`, `B6 n=16`) — tested with real power on `18M` below.

---

## 4. Tier 2 — Broad `18M` Study (`184` Binance USD-M Alts, Causal-Shifted `oiBaseProxy` + Exact `1m` Taker Flow)

**Primary execution:** `H24_SL10`, `0.40%` RT + `2%` SL overshoot, permanent `15%` hourly MTM kill ALWAYS ON. `7,944` deduped `SQZ_IMPULSE_15_8_24H` episodes; `214,081` unbiased 6-hourly control pool; `nTrials = 36`. *(L2/basis/`topAcctLS` = `UNKNOWN`.)*

| Arm | `fill (cens)` | `coins` | `sqz12%` (`rand`) | `trap12%` (`rand`) | `px24%` (`t`, `p`, `ex5%`) | `fund24%` | `net24%` (`t`, `p`, `ex5%`) | `MTM15 Eq` (`noFund`, `DD%`, `kill`, `DSR`) | `UNCAP Eq` (`ex10`, `2×`) *(diag)* |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|
| `SETUP_A_CROWD` | 2,000 (49) | 148 | 6.10 (6.03) | 16.20 (12.86) | -0.540 (-1.88, 0.060, -1.86) | +0.671 | -0.270 (-0.82, 0.413, -1.70) | $932.12 ($850.85, 15.2%, **Y**, 0.4%) | $574.29 (-$371, -$624) |
| `SETUP_A_NO_FUND` | 4,883 (165) | 169 | 6.37 (5.81) | 15.05 (12.47) | -0.417 (-1.85, 0.065, -1.66) | +0.264 | -0.553 (-2.78, 0.005, -1.84) | $934.45 ($909.87, 16.6%, **Y**, 0.5%) | -$1,308.72 (-$2,178, -$3,662) |
| **`B1_SQZ_COVERING`** | 144 (0) | 70 | 7.64 (7.66) | 19.44 (15.25) | **-1.996** (-1.40, 0.162, -3.43) | +0.707 | **-1.689** (-0.98, 0.325, -3.28) | $837.11 ($776.72, 16.7%, **Y**, 0.0%) | $740.71 ($547, $627) |
| **`B2_SQZ_MOM_BUILD`** | 250 (0) | 91 | 10.00 (7.64) | 16.00 (15.82) | **-0.195** (+0.09, 0.928, -1.65) | **+0.840** | **+0.245** (+0.62, 0.535, -1.34) | **$1,050.65** (**$852.62**, 12.7%, **N**, 2.8%) | $1,050.65 (**$707**, $877) |
| `B3_SQZ_CONFIRM_NOOI` | 521 (0) | 114 | 9.02 (7.09) | 15.55 (14.38) | -0.810 (-0.78, 0.433, -2.09) | +0.714 | -0.496 (-0.06, 0.953, -1.92) | $892.01 ($839.36, 15.9%, **Y**, 0.1%) | $821.86 ($375, $479) |
| `B4_CONFIRM_UNSTAGED` | 14,368 (39) | 184 | 7.30 (7.13) | 13.61 (14.33) | -0.240 (-1.66, 0.096, -1.62) | +0.099 | -0.542 (-3.65, 0.000, -1.94) | $1,176.09* ($1,168.56, 15.9%, **Y**, 6.4%) | **-$1,634.55 (-$3,462, -$5,249)** |
| `B5_NOFUND_COVERING` | 395 (1) | 113 | 10.89 (7.80) | 17.72 (15.78) | -0.755 (-1.85, 0.064, -2.33) | +0.266 | -0.888 (-2.04, 0.041, -2.54) | $953.22 ($947.83, 15.7%, **Y**, 0.7%) | $652.69 ($206, $360) |
| `B6_NOFUND_MOM_BUILD` | 595 (1) | 131 | 11.60 (7.80) | 17.82 (15.83) | -0.110 (-0.47, 0.638, -1.58) | +0.343 | -0.167 (-0.69, 0.493, -1.69) | $935.93 ($903.70, 15.2%, **Y**, 0.6%) | $890.33 ($401, $452) |
| `C1_SWEEP_RECLAIM_FLOW` | 5,738 (7) | 184 | 4.34 (5.57) | **11.76** (12.23) | -0.094 (+1.05, 0.296, -1.23) | +0.070 | -0.424 (-0.73, 0.468, -1.58) | $894.76 ($894.25, 15.1%, **Y**, 0.0%) | -$147.88 (-$1,500, -$2,239) |
| `CTRL_SIMPLE_MOM` | 51,159 (1,369) | 184 | 6.91 (6.24) | 13.67 (12.84) | -0.315 (-2.19, 0.029, -1.61) | +0.086 | -0.629 (-4.57, 0.000, -1.95) | $1,005.62* ($993.86, 17.1%, **Y**, 1.5%) | -$2,343.25 (-$3,816, -$6,747) |
| `CTRL_NEG_FUND_CARRY` | 9,703 (128) | 161 | 7.88 (6.73) | 16.18 (13.95) | -0.867 (-4.67, 0.000, -2.34) | +0.889 | -0.377 (-2.10, 0.035, -1.96) | $980.79 ($898.27, 15.6%, **Y**, 1.1%) | -$1,382.00 (-$2,548, -$4,745) |
| `CTRL_FUND_EXTREME` | 3,599 (31) | 131 | 11.23 (8.67) | 25.26 (17.30) | **-1.932** (-4.90, 0.000, -3.68) | +1.838 | -0.494 (-1.03, 0.301, -2.40) | $916.95 ($730.94, 15.4%, **Y**, 0.6%) | -$353.99 (-$1,435, -$2,561) |

*\*Early lucky streak before `MTM_TRAIL_15` permanently halted trading in July 2025 (`B4`: `n=259`, killed `2025-07-29`; `CTRL_SIMPLE_MOM`: `n=310`, killed `2025-07-31`) — underlying uncapped paths collapsed to `-$1,635` and `-$2,343`!*

### 4.1 Period, Regime, Recall, Stress & Bootstrap Breakdown (Key Arms)

| Arm | `TRAIN / DEV / HO` (`px%` / `net%`) | `Liq LOW / MID / HIGH` (`px%`) | `recall strict/early` (`med lead`) | `2× net%` / `tail5%` | `bootVsMom` `pMeanGt` (`CI bps`) | `bootVsNegFund` `pMeanGt` |
|---|---|---|---|---|---|---|
| `B1_SQZ_COVERING` | `-2.39/-2.05` · `-0.57/-0.33` · `-0.47/-0.21` | `-1.61 / -2.21 / -2.18` | 0.24% / 0.33% (`420m`) | `-2.501` / `-2.308` | 20.4% (`[-9.8, +3.5]`) | 13.5% |
| `B2_SQZ_MOM_BUILD` | `-0.77/-0.16` · `+3.65/+3.89` · **`-1.35/-1.22`** | `-1.30 / -0.05 / +0.92` | 0.38% / 0.70% (`488m`) | `-0.457` / `-0.209` | 61.5% (`[-6.7, +8.5]`) | 65.3% |
| `B6_NOFUND_MOM_BUILD` | `-0.23/-0.23` · `+1.20/+1.03` · **`-0.74/-0.90`** | `-1.18 / +0.85 / -0.29` | 1.13% / 1.81% (`413m`) | `-0.924` / `-0.703` | 46.1% (`[-10.4, +7.9]`) | 44.9% |
| `C1_SWEEP_RECLAIM_FLOW` | `-0.36/-0.67` · `+0.00/-0.33` · `+0.34/-0.02` | `-0.22 / +0.10 / -0.13` | 4.95% / 6.47% (`270m`) | `-1.040` / `-0.748` | 26.5% (`[-6.0, +2.1]`) | 11.8% |
| `CTRL_FUND_EXTREME` | `-1.60/-0.16` · `-2.26/-0.83` · `-2.47/-1.06` | `-0.71 / -2.37 / -2.58` | 7.02% / 8.55% (`315m`) | `-1.389` / `-1.236` | 29.4% (`[-8.0, +4.0]`) | 27.7% |

- **Additional horizon check (`H12_SL07` / `H48_SL15`, signal `px% / net%`):** `B2` `h12: -0.33% / -0.29%`, `h48: -0.55% / +0.65%` (`+1.60%` funding!). `CTRL_FUND_EXTREME` `h12: -1.55% / -0.94%`, `h48: -2.43% / +0.43%` (`+3.26%` funding!). Longer holding horizons only amplified the **funding-carry illusion**, never price alpha.
- **Stop-loss tail slippage:** `p50 = p95 = 1.80%` of entry (2% overshoot on `-10%` SL); `CTRL_SIMPLE_MOM` `max = 1.881%` (true 1m gap open below stop).
- **Stage lead time:** `B1` avg `137.7m`, `B2` avg `48.8m`, `B5` avg `134.7m`, `B6` avg `56.1m` (within frozen `4h` armed window).
- **Calibration note:** All `sqz12%` figures above are empirical conditional impulse rates with Wilson 95% CIs (`B2: [6.87%, 14.35%]`, `B1: [4.32%, 13.16%]`, `C1: [3.84%, 4.90%]`), NOT win probabilities.

---

## 5. Verdict & What NOT to Promote

1. **NO live promotion, NO strategy edits, NO forward shadow promotion for any R1 squeeze trigger.** None passed pure price alpha, `EX-TOP-5%`, `EX-TOP-10`, `2×` cost stress, chronological robustness, `DSR`, or paired bootstrap against `CTRL_SIMPLE_MOM` / `CTRL_NEG_FUND_CARRY`.
2. **Do NOT chase:** `SETUP_A_CROWD`, `B1_SQZ_COVERING` (falling OI after crowding performed *worse*, not better!), `CTRL_FUND_EXTREME_CARRY`, or `C2/C3` persistent cumulative `bookDepth` bid-OBI sweep/reclaims.
3. **Research notes worth preserving (not trade triggers):**
   - `C1_SWEEP_RECLAIM_FLOW` had the **lowest trap rate (`11.76%`)** and beat matched-random price/net (`pBeat = 97%` on `18M`, `px = -0.094%` vs `-0.355%`), though still negative net after `0.40%` RT fees and negative on `hires_s3` (`-0.391%` px).
   - `B2_SQZ_MOM_BUILD` beat `B1_SQZ_COVERING` consistently — meaning **if** squeeze research is ever revisited on **fresh forward multi-venue data**, test *rising-OI momentum confirmation* paired with **maker/post-only fee reduction** and explicit **price-vs-funding separation**, NOT falling-OI covering or negative-funding chasing.
   - Permanent repo hygiene note: **always shift `18M` `oi1h/whale1h/retail1h` causally by `-55m` (`causal18mHourKey`)**, **always distinguish `oiBase` vs `oiUsd`**, **always distinguish `topPosLS` vs `topAcctLS`/`globalAcctLS`**, **always fail closed on truncated funding histories (`STGUSDT`, `EPICUSDT`, Nov-30 endpoints)**, and **patch `HKD` stock-perp regex (`GATE:MINIMAXHKDUSDT`)** when production edits are next approved.

---

## 6. Artifacts & Reproducibility (`research/vanilla_timing_lab/long_squeeze_lab_r1/`)
- Preregistration: [PREREG_LONG_SQUEEZE_LAB_R1.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/PREREG_LONG_SQUEEZE_LAB_R1.md) · [PREREG_LONG_SQUEEZE_LAB_R1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/PREREG_LONG_SQUEEZE_LAB_R1.json)
- Hashes & Registry: [source_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/source_hashes_before.json) · [source_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/source_hashes_after.json) · [trial_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/trial_registry.jsonl)
- Scripts & Tests: [lib_squeeze_lab.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/scripts/lib_squeeze_lab.mjs) · [test_long_squeeze_lab_r1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/scripts/test_long_squeeze_lab_r1.mjs) · [01_inventory_and_tape_audit.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/scripts/01_inventory_and_tape_audit.mjs) · [02_run_hires_s3_squeeze.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/scripts/02_run_hires_s3_squeeze.mjs) · [03_run_18m_squeeze.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/scripts/03_run_18m_squeeze.mjs) · [04_verify_and_summarize.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/scripts/04_verify_and_summarize.mjs)
- Results: [01_inventory_and_tape_audit.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/results/01_inventory_and_tape_audit.json) · [02_hires_s3_225d_squeeze.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/results/02_hires_s3_225d_squeeze.json) · [03_18m_squeeze.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/results/03_18m_squeeze.json)
