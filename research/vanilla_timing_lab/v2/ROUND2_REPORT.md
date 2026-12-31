# Round 2 Report — `STRONG_LONG` Timing Evolution (Isolated `v2` Lab)

> **Isolation & Status:** Executed strictly under `research/vanilla_timing_lab/v2/`. All Round 1 (`09c` and prior) artifacts are preserved untouched. **ZERO** changes to `main`, `src/`, `server.js`, `public/`, `data/`, `models/`, Carry/Union books (`#27–#29`), cloud artifacts, or live daemon `PID 15868`. **NO promotion** — both `18M` (`2025-07 → 2026-12`, phases 156–212) and `2025-H1` (`110` repo files reference `blind_q1/q2_2025`) are **previously mined retrospective data**. Verdict gate is the fresh standalone forward shadow ledger (`>= 100` closed trades per viable arm).

## 1. Audit Fixes Completed & Verified (`v2_harness.mjs`)

1. **Causal Signal/Cooldown Decoupling:** `createCausalEmitter()` updates per-arm/symbol cooldown strictly at decision time before touching future `1m` bars; every signal carries a unique `signalId` and separate outcome status (`EXECUTED`, `CENSORED_GAP`, `CENSORED_END`, `NO_FILL_DATA`).
2. **Contiguous `1m` Execution & Funding Provenance:** `executeSignalContiguous1m()` rejects gaps (`CENSORED_GAP`) with conservative worst-case/best-case bounds (no 75% bar-skipping!). Zero gaps occurred on any core finalist (`R2_CTRL_A15_SL`, `R2_CTRL_EQ1H_SL_1H`, `R2_A1`, `R2_A2`, `R2_A4`, `R2_B1..B3`). Fixed-quantity settlement funding uses explicit provenance (`PROVISIONAL_TRADE_PX_FUNDING` across 18M); markouts strictly segregate `1m` exact vs `15m` proxy + **phase-exact** BTC-adjusted excess markouts (`barOpenTs - M15` close lookup).
3. **True Hourly MTM Portfolio + `C-LAB-05` Fix:** `simulateMtmPortfolio()` tracks cash + open positions, fixed quantities, accrued settlement funding, ledger reconciliation (`reconcileDiffUsd = $0`), separate `dollarPF` & `pctPF`, intra-hour wick `DDw`, close `DDc`, permanent unreset `15%` DD kill switch, verified `DSR` probability units (`[0,100%]`), matched-date 14d paired block bootstrap (`B=5,000`), coin-cluster bootstrap (`B=2,000`), effective sample sizes (`nEffCoins`, `nEffEp`), transparent removals (`EX-TOP-5%` trades `$`/`%`, `EX-TOP-5%` days `$`, `EX-TOP-10` coins re-sim, `EX-OCT-10-11-2025`), and LOO checks.
   - **New Lab Bug Caught (`C-LAB-05`):** Partial entry hours initially charged pre-entry flash-crash wicks (e.g., Oct 10, 2025 `21:45` entries marked against `21:00–21:44` lows of `-40%` to `-69%`, falsely inflating `CONT_4.5` `DDw` from `28.54%` to `57.81%` and `NO_FR_3.8` from `21.71%` to `59.11%`). Fixed in `v2_harness.mjs` by clamping partial-hour wicks to each trade's exact `1m` `maePct` and verified by regression test `T11`.
4. **Regression Suite (`v2/tests/r2_00_regression_tests.mjs`):** **11/11 deterministic tests PASS** (`T1`–`T11`).
5. **Fixed-OI Lookup (`closedPriorHourTs`):** Restored OI coverage on eligible `|chg24| >= 8%` bars from partial (`:00` only) to **`893,609 / 893,640` (`99.997%`)**; funding `100%`, BTC `100%`, real perp taker `99.09%`.

## 2. Recomputed Fixed-OI Waterfall (`184` clean perps, `2025-07-01 → 2026-12-25`)

- Total `15m` bars: `8,371,272` → `qv24 >= $5M`: `5,501,011` → exact phase-aligned 24h bar: `5,500,723` → `|chg24| >= 8%`: `893,640` → inside `SCAN_LIMIT=18`: `666,714` (**`25.4%` dropped**).
- Control A `15m` native (`evaluateToken`): `cvd>=10`: `246,118` · `bosBull`: `81,542` · `isSqueeze`: `319,618` · `REAL_MOMENTUM`: `69,380` · `fr<=2.5bp`: `817,286` · **`longScore>=75`: `2,935`** (up `3.54×` from Round 1's broken-OI `830`!).
- `allCondPrePriority`: **`1,943` bars** → blocked by **`SQUEEZE_TRAP`: `1,892` (`97.38%`!)**, `NEAR_EXHAUSTION`: `4` → fired raw `STRONG_LONG` bars: **`47` (`2.42%`)**.
- Last-rule becoming true: `longScore>=75` (`20`), `ENTERED_ELIG_CH8` (`13`), `bos/sqz/REAL_MOM+score>=75+unblocked` (`3`), `cvd>=10+score>=75` (`3`), `UNKNOWN` (`3`), `unblocked_priority` (`2`), other (`3`).
- Real perp taker CVD (`R2_CTRL_A15_SL_REALCVD`): `longScore>=75`: `32`, `SQUEEZE_TRAP` blocked `12`, `NEAR_EXHAUSTION` blocked `1` → only **`7` raw bars** fired (`ex=7, avg=-0.498%, BTCa24=-1.175%`).

## 3. Mark-Price vs Trade-Price Funding Audit (`hires_s3`, `20` coins, `7,566` settlements)

- All settlements (`2026-07 → 2026-11`): `|trade - mark| / mark` median `1.66 bps` (mean `3.20 bps`, p95 `10.18 bps`, max `153.39 bps`); **`fundingCashErrBps` mean `-0.0013 bps` (`absMean 0.0016 bps`, p01 `-0.0122`, p99 `+0.0020`, maxAbs `2.36 bps`)**.
- Extreme negative funding (`r <= -5 bps`, `n=271`, mean `-22.56 bps`): **`fundingCashErrBps` mean `-0.0337 bps` (`absMean 0.0371 bps`, maxAbs `2.36 bps`)**.
- **Conclusion:** `PROVISIONAL_TRADE_PX_FUNDING` introduces negligible bias (`< 0.04 bps` per extreme settlement) on 18M backtests.

## 4. `18M` Hourly MTM Results (`C-LAB-05` Fixed, `N_trials = 212`, `0.40%` RT + `2.0%` SL overshoot)

*(Every arm logged in [experiment_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/experiment_registry.jsonl) — `212` cumulative trials.)*

| Arm | `ex` | `portN` | `avg%` | `BTCa24` | `Eq$` | `dPF` | `DDc` / `DDw` | `SR` | `DSR%` | `2x$` | `EX5$` | `EX10$` | `tEp` | `kill15` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `R2_CTRL_RAND_ELIG_L` | 3545 | — | -0.763 | +0.079 | 130.91 | 0.77 | 92.1 / 92.1 | -1.79 | 0.00 | 99.43 | 92.33 | 129.40 | -2.39 | Y |
| `R2_CTRL_A15_SL` (Control A) | 43 | — | +0.718 | +0.633 | 1026.62 | 1.12 | 9.0 / 9.0 | 0.25 | 0.48 | 992.93 | 897.97 | 834.33 | +0.34 | N |
| `R2_CTRL_EQ1H_SL_1H` | 51 | — | +2.592 | +0.302 | 1121.33 | 1.35 | 13.6 / 13.8 | 0.62 | 1.48 | 1063.56 | 890.44 | 774.71 | +0.60 | N |
| `R2_A1_DIP_FRNEG_BASE` | 135 | — | +0.957 | +1.041 | 1117.24 | 1.25 | 18.7 / 18.8 | 0.62 | 1.57 | 1024.61 | 872.17 | 832.25 | +1.08 | Y (`26-01`) |
| `R2_A2_DIP_FRNEG_FL25_OIF` | 43 | — | +2.712 | +2.318 | 1118.79 | 2.70 | 6.4 / 8.6 | 0.99 | 4.63 | 1097.57 | 1031.47 | 987.05 | +2.12 | N |
| `R2_A4_DIP_SOFT_OIF_SCALE` | 135 | — | +0.957 | +1.041 | 1116.25 | 1.28 | 12.8 / 16.3 | 0.64 | 1.80 | — | — | 858.66 | +1.08 | Y (`26-01`) |
| `R2B_CONT_AT_A1TH_5.49` (`TRAIN`-frozen) | 98 | 76 | +1.779 | +1.407 | 1201.73 | 2.08 | 9.7 / 10.4 | 1.01 | 4.31 | 1154.88 | 1079.71 | 993.51 | +1.83 | N |
| `R2B_CONT_4.5` (plateau) | 528 | 293 | +1.903 | +1.348 | 1924.85 | 1.80 | 23.8 / 28.5 | 1.58 | 14.01 | 1627.85 | 1229.62 | 1326.92 | +1.61 | Y (`25-10`) |
| `R2B_CONT_4.5_M10_EX_OCT10` | 504 | 282 | +1.244 | +1.088 | 1603.41 | 1.64 | 23.8 / 28.5 | 1.26 | 6.71 | 1365.53 | 1022.20 | 1088.62 | +1.44 | Y (`26-01`) |
| `R2B_CONT_4.8` (plateau) | 326 | 203 | +2.342 | +1.711 | 1948.88 | 2.43 | 20.3 / 22.5 | 1.65 | 14.85 | 1746.77 | 1330.70 | 1345.34 | +1.41 | Y (`25-10`) |
| **`R2B_CONT_NO_FR_3.8` (`10%` slot)** | 744 | 345 | +2.160 | +1.515 | **1827.84** | 1.65 | 17.7 / 21.7 | 1.54 | 12.93 | 1511.59 | 1232.59 | **1425.61** | **+2.57** | Y (`25-10`) |
| **`R2B_CONT_NO_FR_3.8_S5PCT` (`5%`×20)** | 744 | 506 | +2.160 | +1.515 | **1832.95** | **2.04** | 18.3 / 20.1 | **1.76** | **19.86** | **1606.79** | **1299.37** | **1517.32** | **+2.57** | Y (`26-01`) |
| `R2B_CONT_NO_FR_3.8_EX_OCT10` | 714 | 334 | +1.563 | +1.282 | 1540.09 | 1.52 | 17.7 / 21.7 | 1.21 | 6.02 | 1282.28 | 1028.51 | 1151.74 | +2.29 | Y (`26-01`) |
| `R2_B1_EQ1H_BASE` | 95 | — | +1.980 | -0.622 | 1161.38 | 1.22 | 20.7 / 20.9 | 0.57 | 1.27 | — | — | 636.47 | — | Y (`25-12`) |
| `R2_B2_EQ1H_UNMASK` | 803 | — | +0.195 | -1.279 | 1056.28 | 1.01 | 55.2 / 55.4 | 0.33 | 0.59 | 563.60 | 281.00 | 346.76 | -0.57 | Y (`25-10`) |
| `R2_C1_MATCH_A1FREQ` | 195 | — | -1.036 | -0.646 | 795.31 | 0.58 | 25.0 / 25.1 | -1.76 | 0.00 | 727.30 | 684.55 | 685.34 | -1.38 | Y (`26-07`) |
| `R2_C2_MATCH_A1FREQ` | 171 | — | +0.475 | +0.352 | 1066.12 | 1.15 | 10.4 / 10.4 | 0.54 | 1.55 | 980.39 | 856.35 | 846.16 | -0.44 | N |
| `R2_EX_CAP_1H_EQ15` | 634 | — | +3.012 | +0.449 | 1930.60 | 1.20 | 29.2 / 29.7 | 1.08 | 4.34 | 1113.80 | 192.18 | 421.88 | +0.99 | Y (`25-09`) |

## 5. Key Scientific Findings (What Worked, What Failed, What Actually Drives Lift)

1. **Same-Opportunity-Cohort Pairing Corrects Round 1 Claim:**
   - Against `R2_CTRL_A15_SL`, **`R2_A1`, `R2_A2`, and `R2_A3` ALL had `both = 0` shared `UP8` episodes!** Round 1's "lag `255m → 15m` = `240m` earlier" was **NOT** a paired advance on the same episode — they detect **orthogonal setups** (Control A = late momentum breakout; Family A = early `lag50=15m` dip-absorption during market flushes). On `R2_A3` vs `R2_A1` (`both=2`), paired lag delta was `-7.5m` (`+3.58%` cheaper entry).
2. **Component Ablation (Equal `3.8` Score Cutoff on `R2_A3_POOL`) — Clear Mechanism:**
   - `R2B_CONT_NO_FR_3.8` (`flowShiftZ + dipZ + clvZ + oiBonus + flBonus >= 3.8`, `fr < 0`): **`$1,827.84`, `b24=+1.515%`, `EX10=$1,425.61`, `tEp=+2.57`, `15/18` pos months** (`TRAIN 438: +1.351%`, `DEV 106: +2.580%`, `HO 198: +3.680%`).
   - Drop **flush breadth** (`NO_FL_3.8`): collapses to `$1,030.36`, `b24=-0.165%`, `EX10=$628.95`, `tEp=+0.13`.
   - Drop **OI flush** (`NO_OI_3.8`): drops to `$1,382.02`, `b24=+0.987%`, `EX10=$1,189.35`, `tEp=+0.41`.
   - Drop **taker flow shift** (`NO_SHIFT_3.8`): drops to `$1,485.63`, `b24=+1.217%`, `EX10=$1,184.63`, `tEp=+1.29`.
   - **Removing `negFrZ` magnitude** (keeping only `fr < 0`!) improved `tEp` (`1.61 → 2.57`) and `EX-TOP-10` (`$1,327 → $1,426`, `$1,517` at `5%` slot!).
3. **Regime Truth (Honest Limitation!):**
   - `R2B_CONT_4.5_BTC_LT_M2` (`btc24 < -2%`): `ex=445, $1,838.59, dPF=2.17, EX10=$1,376.98, BTCa24=+1.667%`.
   - `R2B_CONT_4.5_BTC_GE_M2` (`btc24 >= -2%`): `ex=86, $1,013.68, dPF=1.04, EX10=$838.03, BTCa24=-0.417%`.
   - This is **NOT** an all-weather breakout signal — it is a **broad-flush liquidation-absorption alpha** that fires primarily when `BTC` is down `>2%`. And `DSR` is still `19.86%` at `N=212` trials (`< 95%`), so forward data is mandatory!
4. **Simple Alternatives & Watch/Confirm & Unmasking:**
   - Standalone `fr<0` (`$468.44`), `dip` only (`$395.60`), `dip+CLV` (`$373.50` — classic crash-clustering divergence despite `+1.14%` raw avg!), `flow` only (`$97.02`), `coil` no-floor (`$205.11`), and `R2_C1` watch-reclaim (`$795.31` matched) all **failed** MTM execution.
   - **Unmasking Vanilla `SQUEEZE_TRAP` (`R2_B2_EQ1H_UNMASK`)** collapsed `BTCa24` to **`-1.279%`** and `EX10` to **`$346.76`**.
   - **Cross-sectional `SCAN_LIMIT=18`:** `R2_A3_CONT_A1_OUT_TOP18` (`n=77, avg=+2.392%, Eq=$1,220.89, dPF=3.14, EX10=$1,014.92`) beat `IN_TOP18` (`n=21, avg=-0.467%, Eq=$989.14`) — expanding past top-18 captures cleaner broad-flush rebounds instead of idiosyncratic `-20%` knives.

## 6. `2025-H1` OI-Free Retrospective Check (`RETROSPECTIVE_MINED_REPO`, `470` clean perps, `357` unseen outside 18M)

- `H1_RAND_ELIG_L`: `ALL n=2,405, -1.108%, PF 0.75, CI [-1.562, -0.654]` | `UNSEEN: -0.870%` | `IN18: -1.558%`.
- `H1_A1_DIP_FRNEG_BASE`: `ALL n=161, +0.374%, PF 1.09, CI [-1.294, +2.069]` | `UNSEEN (115): +1.211%, PF 1.34` | `IN18 (46): -1.718%, PF 0.65`.
- `H1_A1_DIP_FRNEG_FL25`: `ALL n=116, +0.753%, PF 1.20, CI [-1.246, +2.768]` | `UNSEEN (78): +1.759%, PF 1.56` | `IN18 (38): -1.313%, PF 0.74`.
- `H1_A3_NOOI_AT_A1FREQ` (`no OI!` `th=4.659`): `ALL n=115, -0.366%, PF 0.93` | `UNSEEN (73): +2.252%, PF 1.55` | `IN18 (42): -4.915%, PF 0.27` (confirms OI-free degradation + non-zero dispersion across cohorts!).
- `H1_A3_NOOI_AT_A2FREQ` (`no OI!` `th=5.014`): `ALL n=44, -2.636%, PF 0.52` (consistent with extreme `negFrZ` magnitude degrading tails!).
- `H1_C1_WATCH_DIP_RECLAIM`: `ALL -0.382%` · `H1_C2_WATCH_COIL_NOFLOOR`: `ALL -1.283%`.

## 7. Standalone Read-Only Forward Shadow Collector (`v2/forward_shadow/`)

- **Script:** [forward_shadow_collector.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/forward_shadow/forward_shadow_collector.mjs) (`5/5` unit tests PASS in [test_collector.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/forward_shadow/test_collector.mjs)).
- **3 Pre-Frozen Arms (identical live Binance USDT-M public inputs, `48h` hold, `SL 15%`, `0.40%` RT + `2%` SL overshoot, zero backfill):**
  1. `CTRL_A_VANILLA_15M` — exact frozen `evaluateToken()` direct `STRONG_LONG` (`4h` CD)
  2. `CHAL_1_DIP_FRNEG_BASE` — `R2_A1` (`6h` CD)
  3. `CHAL_2_CONT_NOFR_38` — `R2B_CONT_NO_FR_3.8` continuous 5-factor liquidation-absorption (`6h` CD)
- **Safety:** Zero API keys, zero public ports, zero production writes, verifies frozen SHA-256 on startup, checks `x-mbx-used-weight-1m` on every request (`>1500` sleep, `>1900` abort cycle without shrinking universe!). First `--once` live cycle (`2026-12-29T10:45Z`): `510` trading USDT perps, `148` eligible (`qv24 >= $5M`), `147/148` fetched cleanly in `40.8s`, `0` errors.
- **Note on Sample Gate:** `STRONG_LONG` and flush-absorption triggers are episodic (`~10–40` portfolio trades/mo in 18M); accumulating `>= 100` closed shadow trades per viable arm will realistically take **2–6+ months** depending on market volatility/flush frequency.

## 8. Key Files

- [v2_harness.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/v2_harness.mjs) · [r2_00_regression_tests.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/tests/r2_00_regression_tests.mjs)
- [r2_01_emit_and_execute.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/scripts/r2_01_emit_and_execute.mjs) · [r2_01_waterfall_and_status.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/results/r2_01_waterfall_and_status.json)
- [r2_02_analysis_pairing_mtm.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/scripts/r2_02_analysis_pairing_mtm.mjs) · [r2_02_full_report_data.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/results/r2_02_full_report_data.json)
- [r2_02b_fixed_mtm_and_plateau.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/scripts/r2_02b_fixed_mtm_and_plateau.mjs) · [r2_02b_fixed_mtm_and_plateau.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/results/r2_02b_fixed_mtm_and_plateau.json)
- [r2_03_hires_mark_and_2025h1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/scripts/r2_03_hires_mark_and_2025h1.mjs) · [r2_03_hires_mark_and_2025h1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/results/r2_03_hires_mark_and_2025h1.json)
- [forward_shadow_collector.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/forward_shadow/forward_shadow_collector.mjs) · [experiment_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/experiment_registry.jsonl) (`212` trials)
