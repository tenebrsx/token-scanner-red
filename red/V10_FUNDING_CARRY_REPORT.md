# Red-Team Part 17: Historical Perpetual Funding-Rate Carry Audit (`C5: V10-Q5-N100-MTP`)

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  
**Forensic Discovery:** Our prior `v10` simulators (`p1.load_funding`) already included funding from `mega_7y/funding` inside `r0`, **but** `mega_7y/funding` only covered `179/761` symbols into `2026-12`. Merging all 6 isolated funding vaults inside `token_scanner_cache_red/` (`mega_7y`, `token_scanner_2025_h2`, `token_scanner_2026_h1`, `token_scanner_90d_oos`, `token_scanner_90d`, `unseen_2025_2026_listings`) restores near-complete settlement coverage—and stripping out `mega_7y` funding first guarantees **zero double-counting**.

## 1. Per-Leg Funding Carry Breakdown (`seed=123`, All Actual Exchange `1h/4h/8h` Settlements)

| Leg | N | Avg Settlements | Mean Carry | Median | p05 | Worst Trade | Best Trade | Total Carry ($) | Vault Coverage (Mega -> Merged) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **FLUSH_L** | 144 | 6.01 | +21.45 bps | -0.81 bps | -11.77 bps | -42.23 bps | +1639.29 bps | $+40.01 | 100% -> 100% |
| **SQ_BLEED** | 202 | 4.06 | -124.06 bps | -68.28 bps | -447.66 bps | -1265.86 bps | +1.28 bps | $-614.50 | 100% -> 100% |
| **INV8H** | 45 | 1.78 | +1.50 bps | -1.00 bps | -13.22 bps | -16.70 bps | +105.89 bps | $+1.16 | 100% -> 100% |
| **EUPHORIA_S4** | 64 | 2.30 | +21.37 bps | +12.94 bps | +0.00 bps | -80.37 bps | +128.80 bps | $+20.26 | 100% -> 100% |
| **TOTAL** | 455 | 4.21 | -45.14 bps | -3.00 bps | -261.18 bps | -1265.86 bps | +1639.29 bps | $-553.07 | 100% -> 100% |

### Strict 8-Hour UTC Settlements Only (`00:00`, `08:00`, `16:00` UTC)

| Leg | N | Avg 8h Settlements | Mean Carry | Median | Worst Trade | Total Carry ($) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **FLUSH_L** | 144 | 2.94 | +3.76 bps | -0.50 bps | -39.41 bps | $+6.05 |
| **SQ_BLEED** | 202 | 1.36 | -40.38 bps | -25.06 bps | -258.95 bps | $-196.90 |
| **INV8H** | 45 | 0.89 | +1.67 bps | -0.50 bps | -8.25 bps | $+1.31 |
| **EUPHORIA_S4** | 64 | 1.20 | +12.22 bps | +0.75 bps | -22.87 bps | $+11.57 |
| **TOTAL** | 455 | 1.79 | -14.85 bps | -1.00 bps | -258.95 bps | $-177.97 |

### Worst Single-Trade Funding Drains (`FC1-ALL`, `seed=123`)

| Date (UTC) | Symbol | Leg | Hold (h) | Settlements | Entry FR | Funding Carry | Trade Net Ret% |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| 2026-06-29 11:00 | `LABUSDT` | SQ_BLEED | 22.0h | 22 | -59.9 bps | **-1265.9 bps** ($-28.18) | +3.14% |
| 2026-07-07 13:00 | `GWEIUSDT` | SQ_BLEED | 19.2h | 19 | -140.4 bps | **-1108.3 bps** ($-25.87) | +4.72% |
| 2026-06-07 18:30 | `HOMEUSDT` | SQ_BLEED | 12.0h | 12 | -58.6 bps | **-913.5 bps** ($-21.81) | -10.84% |
| 2026-06-11 23:15 | `HOMEUSDT` | SQ_BLEED | 24.0h | 24 | -39.0 bps | **-889.4 bps** ($-20.84) | -9.84% |
| 2026-07-08 15:00 | `GWEIUSDT` | SQ_BLEED | 24.0h | 24 | -55.1 bps | **-777.7 bps** ($-16.25) | -1.04% |

## 2. Portfolio Comparison (`seed=123`)

| Configuration | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| FC0: C5 Control (mega_7y embedded) | 455 | +255.5% | +217.0% | 9.83% | +16.37 | +3.50 | +143.4% | +131.9% | +118.8% |
| FC0-NF: C5 Price-Only (Zero Funding) | 455 | +405.4% | +350.8% | 9.41% | +26.53 | +4.44 | +246.3% | +218.1% | +197.7% |
| FC1-8H: C5 + Merged 8h UTC Settlements | 455 | +352.1% | +303.2% | 10.00% | +21.87 | +4.16 | +209.7% | +187.6% | +170.8% |
| FC1-ALL: C5 + Merged All 1h/4h/8h Settle | 455 | +255.5% | +217.0% | 9.83% | +16.37 | +3.50 | +143.4% | +131.9% | +118.8% |
| FC2: FC1-ALL + SQ_BLEED Entry FR >= -15b | 256 | +136.6% | +123.4% | 11.49% | +8.28 | +2.91 | +93.2% | +72.9% | +67.2% |
| FC2b: FC1-ALL + SQ_BLEED Entry FR >= -25b | 310 | +123.0% | +107.2% | 11.57% | +7.19 | +2.72 | +73.5% | +66.8% | +59.6% |

## 3. 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs FC0 (S/C/B) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| FC0: C5 Control (mega_7y embedded) | +200.2% [+172.1% .. +223.4%] | 10.11% [10.82%] | +14.83 | +131.8% | **BASE-FC0** |
| FC0-NF: C5 Price-Only (Zero Funding) | +326.6% [+285.7% .. +359.9%] | 9.38% [10.11%] | +25.12 | +229.6% | **20/20 / 20/20 / 20/20** |
| FC1-8H: C5 + Merged 8h UTC Settlements | +282.0% [+245.7% .. +311.7%] | 10.17% [11.04%] | +20.29 | +194.9% | **20/20 / 20/20 / 20/20** |
| FC1-ALL: C5 + Merged All 1h/4h/8h Settle | +200.2% [+172.1% .. +223.4%] | 10.11% [10.82%] | +14.83 | +131.8% | **0/20 / 0/20 / 0/20** |
| FC2: FC1-ALL + SQ_BLEED Entry FR >= -15b | +109.8% [+89.6% .. +129.1%] | 11.66% [12.83%] | +7.20 | +81.4% | **0/20 / 0/20 / 0/20** |
| FC2b: FC1-ALL + SQ_BLEED Entry FR >= -25b | +97.7% [+79.4% .. +118.6%] | 11.80% [12.94%] | +6.40 | +65.5% | **0/20 / 0/20 / 0/20** |

## 4. Honest Verdict & Next Research Observation

### Honest Verdict
1. **Zero Unmodeled Funding Blind Spot (`FC0 == FC1-ALL`, `100%` Coverage):** Our existing `v10` simulator (`p1.load_funding` from `mega_7y/funding`) already had `100%` settlement coverage across all `455` executed trades in `C5` (`FC0` and `FC1-ALL` match identically: `+255.5%` REAL / `+217.0%` STRESS / `9.83%` MaxDD / `+16.37` Calmar / `+143.4%` BRUTAL, `MC20` STRESS Med `+200.2%`). Our backtests were already paying the **strictest actual Binance UM `1h/4h/8h` settlement cadence**, not omitting funding.
2. **Per-Leg Carry Economics:** Three of the four legs are **net funding earners** (`FLUSH_L +21.45 bps`, `+$40.01`; `EUPHORIA_S4 +21.37 bps`, `+$20.26`; `INV8H +1.50 bps`, `+$1.16`). Only `SQ_BLEED` pays heavy negative funding (`-124.06 bps/trade`, `-$614.50` across `202` trades at `4.06` settlements/trade under actual `1h/4h/8h` cadence, vs `-40.38 bps/trade` under strict `8h`-only cadence).
3. **Why `FC2` Funding Floors Fail (`0/20` Seeds — REJECT):** Filtering out `SQ_BLEED` trades with entry funding `< -15 bps` (`FC2`) or `< -25 bps` (`FC2b`) collapses STRESS from `+217.0%` to `+123.4%` / `+107.2%` (`0/20` seeds vs `FC0`) and worsens MaxDD from `9.83%` to `11.49%` / `11.57%`. Deep negative funding **is** the crowded short-squeeze signature that drives `SQ_BLEED`'s price-unwind edge—even after paying `-124.06 bps/trade` in real funding, `SQ_BLEED` remains strongly net-profitable. **Keep `C5` (`V10-Q5-N100-MTP`) clean without any funding floor.**

### Next Sharpest Research Observation
- **Freeze `v10-B` (`C5: V10-Q5-N100-MTP`) Offline in `red/v10UnifiedEngine.js` & Run Final 2,000-Trial Moving Block Bootstrap:** Every execution, granularity, exposure, and funding-carry stress test on `C5` is now passed with zero remaining unmodeled cost leaks (`EX1-STRICT-5B` 1m entry, `S4-1M-Q5` 1m entry, `TP-Q5` 1m Post-Only Maker-TP, `N100` 100% net-side cap, and `100%` actual `1h/4h/8h` funding settlements). The sharpest next step is to upgrade `red/v10UnifiedEngine.js` + `red/verify_v10_unified_engine.mjs` offline to **`v10-B`** (`N100` net-side cap + `TP-Q5` Maker-TP + `S4-1M-Q5` spec) and verify its `2,000`-trial Moving Block Bootstrap (`5d/10d` blocks) tail-risk distribution against `v10-A`.
