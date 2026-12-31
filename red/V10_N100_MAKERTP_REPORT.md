# Red-Team Part 16: `N100` Concentration Audit & 1-Minute Post-Only Maker-TP (`TP-Q5`) Audit

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  
**Objective:** (1) Audit every trim/block triggered by the `100%` single-direction net exposure cap (`N100`) across dates, symbols, and concentration kills (`Drop Top-1M`, `Drop Top-3C`), and (2) test resting Post-Only Maker Take-Profit orders (`TP-Q5`: strict `5 bps` 1m trade-through beyond `tp_px`) on `FLUSH_L`, `SQ_BLEED`, and `EUPHORIA_S4`, explicitly logging every missed-TP bounceback.

## 1. Part A: `N100` Intervention Log & Multi-Episode Concentration Audit

- **`N130`:** `1` events on `seed=123` | MC20 distinct days: `2` (`2026-12-04, 2026-12-05`)
- **`N115`:** `6` events on `seed=123` | MC20 distinct days: `2` (`2026-12-04, 2026-12-05`)
- **`N100`:** `9` events on `seed=123` | MC20 distinct days: `3` (`2026-02-07, 2026-12-04, 2026-12-05`)

| Date (UTC) | Action | Symbol | Leg | Notional Trim | Trade Ret% | Avoided PnL ($) |
| :--- | :---: | :--- | :---: | :---: | :---: | :---: |
| 2026-12-04 02:15 | **TRIM** | `ERAUSDT` | FLUSH_L | $327.6 -> $279.1 | -12.77% | +6.20 |
| 2026-12-04 06:15 | **TRIM** | `INITUSDT` | FLUSH_L | $343.9 -> $41.6 | -1.09% | +3.29 |
| 2026-12-04 07:00 | **BLOCK** | `IDOLUSDT` | FLUSH_L | $392.0 -> $0.0 | -13.15% | +51.53 |
| 2026-12-04 07:15 | **BLOCK** | `MOVEUSDT` | FLUSH_L | $384.7 -> $0.0 | -11.73% | +45.12 |
| 2026-12-04 07:30 | **BLOCK** | `HANAUSDT` | FLUSH_L | $294.7 -> $0.0 | -12.82% | +37.78 |
| 2026-12-04 08:00 | **BLOCK** | `FIGHTUSDT` | FLUSH_L | $395.5 -> $0.0 | -12.80% | +50.64 |
| 2026-12-04 09:15 | **BLOCK** | `FFUSDT` | FLUSH_L | $273.4 -> $0.0 | -12.83% | +35.06 |
| 2026-12-04 22:15 | **TRIM** | `WLFIUSDT` | FLUSH_L | $277.3 -> $256.4 | -13.05% | +2.73 |
| 2026-12-05 21:00 | **TRIM** | `IDOLUSDT` | FLUSH_L | $407.5 -> $58.4 | -4.59% | +16.04 |

## 2. Part B: 1-Minute Post-Only Maker-TP (`TP-Q5`) & Missed-TP Bounceback Audit

- **Maker-TP Q5 Fills (`C4`, `seed=123`):** `103` trades credited Maker-TP exit savings (`+15b` REAL / `+25b` STRESS / `+35b` BRUTAL).
- **Missed-TP Touches (`0–4 bps` without `5 bps` clearance):** `3` trades.

| Date (UTC) | Symbol | Leg | Final Exit After Missed TP | Base r0% | Maker-TP r0% | Delta r0% |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: |
| 2026-02-04 10:30 | `ZILUSDT` | SQ_BLEED | **TIME** | +11.89% | +10.35% | -1.54% |
| 2026-08-15 07:15 | `HOMEUSDT` | SQ_BLEED | **TP_M** | +14.33% | +14.07% | -0.26% |
| 2026-11-27 22:00 | `MMTUSDT` | SQ_BLEED | **TP_M** | +14.60% | +14.60% | +0.00% |

## 3. Full Portfolio Comparison (`seed=123`)

| Configuration | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| C0: V10-1M-Q5 Control (Taker-TP, Uncapped) | 456 | +232.6% | +192.3% | 11.82% | +12.18 | +3.25 | +120.9% | +122.5% | +112.3% |
| C1: V10-Q5-N115 (115% Net Cap, Taker-TP) | 455 | +240.1% | +199.0% | 9.87% | +15.06 | +3.33 | +126.3% | +122.5% | +112.3% |
| C2: V10-Q5-N100 (100% Net Cap, Taker-TP) | 455 | +243.3% | +202.0% | 9.87% | +15.26 | +3.35 | +128.8% | +122.5% | +113.5% |
| C3: V10-Q5-N90  (90%  Net Cap, Taker-TP) | 454 | +246.6% | +205.0% | 9.87% | +15.47 | +3.36 | +131.2% | +120.9% | +115.4% |
| C4: V10-Q5-MTP  (Uncapped Net + Maker-TP Q5) | 456 | +244.5% | +206.8% | 11.81% | +13.03 | +3.39 | +135.0% | +131.9% | +117.5% |
| C5: V10-Q5-N100-MTP (100% Net + Maker-TP Q5) | 455 | +255.5% | +217.0% | 9.83% | +16.37 | +3.50 | +143.4% | +131.9% | +118.8% |

## 4. 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs C0 (S/C/B) | Wins vs C2 (S/C/B) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| C0: V10-1M-Q5 Control (Taker-TP, Uncapped) | +181.1% [+153.6% .. +203.4%] | 11.13% [11.89%] | +12.01 | +112.5% | **BASE-C0** | — |
| C1: V10-Q5-N115 (115% Net Cap, Taker-TP) | +182.8% [+155.5% .. +202.2%] | 10.19% [10.86%] | +13.46 | +113.8% | **17/20 / 20/20 / 19/20** | — |
| C2: V10-Q5-N100 (100% Net Cap, Taker-TP) | +186.1% [+159.4% .. +208.2%] | 10.15% [10.86%] | +13.75 | +117.9% | **20/20 / 20/20 / 20/20** | **BASE-C2** |
| C3: V10-Q5-N90  (90%  Net Cap, Taker-TP) | +188.5% [+155.2% .. +207.1%] | 10.15% [10.86%] | +13.89 | +117.7% | **19/20 / 20/20 / 19/20** | **7/20 / 7/20 / 5/20** |
| C4: V10-Q5-MTP  (Uncapped Net + Maker-TP Q5) | +195.0% [+166.0% .. +218.3%] | 11.06% [11.89%] | +12.89 | +126.0% | **20/20 / 20/20 / 20/20** | **19/20 / 0/20 / 19/20** |
| C5: V10-Q5-N100-MTP (100% Net + Maker-TP Q5) | +200.2% [+172.1% .. +223.4%] | 10.11% [10.82%] | +14.83 | +131.8% | **20/20 / 20/20 / 20/20** | **20/20 / 20/20 / 20/20** |

## 5. Honest Verdict & Next Research Observation

### Honest Verdict
1. **`N100` (`100%` Single-Direction Net Exposure Cap) — Adopt Strictly as a Structural Tail-Risk Guardrail (Not Monthly Alpha):**
   - The intervention log exposes the truth immediately: on `seed=123`, **all 9 `N100` interventions (`4` trims, `5` blocks)** occurred during a **single 48-hour correlated altcoin flush (`2026-12-04` to `2026-12-05`)**, and across all `20` MC seeds it only triggered on `3` distinct calendar days (`2026-02-07`, `2026-12-04`, `2026-12-05`). `Drop Top-1M` is unchanged (`+122.5%` for `C0`, `C1`, and `C2`).
   - That means `N100`'s `+9.7 pts` STRESS lift (`+192.3% -> +202.0%`) and `-1.95 pts` MaxDD drop (`11.82% -> 9.87%`) are **one-crash tail protection**, not recurring monthly alpha. Even so, capping single-side net exposure at `100%` of equity (while allowing `150%` two-sided gross) is a sound, un-overfit risk rule: it blocked `0` winners outside crash days, sits on a clean plateau with `N115` (`9.87%` MaxDD, `10.86%` MC MaxDD), and marks the exact floor before `N90` degrades (`7/20` STRESS wins vs `N100`, `Drop Top-1M` drops to `+120.9%`).
2. **1-Minute Post-Only Maker Take-Profit (`TP-Q5`) — Genuine, Broad-Based Execution Edge (Strong PASS):**
   - Unlike `N100`, `TP-Q5` is distributed across the entire 15-month OOS window (`103` Maker-TP fills on `seed=123`), lifting `Drop Top-1M` by **`+9.4 pts`** (`+122.5% -> +131.9%`) and `Drop Top-3C` by **`+5.2 pts`** (`+112.3% -> +117.5%`).
   - **Missed-TP bounceback risk is negligible:** Only `3` trades touched `tp_px` within `0–4 bps` without clearing `5 bps`, and **zero (`0`)** reversed into a Stop-Loss or Stagnation loss (`ZILUSDT` still exited `+10.35%` at `TIME`, while `HOMEUSDT` and `MMTUSDT` later cleared `TP_M` at `+14.07%` and `+14.60%`).
   - Alone (`C4`), `TP-Q5` beats `C0` on **`20/20` STRESS, `20/20` Calmar, and `20/20` BRUTAL** (`+13.9 pts` STRESS median, `+13.5 pts` BRUTAL median). Combined with `N100` (`C5: V10-Q5-N100-MTP`), the portfolio reaches **`+255.5%` REAL / `+217.0%` STRESS / `9.83%` MaxDD / `+16.37` Calmar / `+143.4%` BRUTAL** (`MC20` STRESS Med `+200.2%`, `20/20` vs both `C0` and `C2`).

### Next Sharpest Research Observation
- **Actual Perpetual Funding-Rate Carry Audit (`FR-CARRY`):** Our `REAL / STRESS / BRUTAL` cost tiers model entry/exit fees, spread, and slippage, but do **not** yet debit or credit real historical funding settlements accrued over `48h–72h` holding windows. `EUPHORIA_S4` (`SHORT` at `>= +15 bps` funding) should collect a positive carry tailwind, whereas `SQ_BLEED` (`SHORT` post-squeeze) risks paying heavy negative funding on crowded altcoin shorts. Auditing true historical funding PnL across every held bar of `C5` will reveal whether funding carry is a net tailwind or a hidden drag before upgrading `red/v10UnifiedEngine.js` to `v10-B` (`N100` + `TP-Q5`).
