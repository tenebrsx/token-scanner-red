# Final Sealed Tail-Risk Audit: `v9-UNIFIED-C3M2` (2,000-Trial Moving Block Bootstrap)

**Architecture:** `v9-UNIFIED-C3M2` (`FLUSH_L` `0.85x/1.40x` + `SQ_BLEED` `1.50x` with causal `Poker-8` `[0.80x, 1.20x]` overlay + untouched `#59 INV8H` `1.50x`, hard `150%` gross cap, `24h/12h` `< +3.0%` stagnation exit).  
**Window:** 15 unseen OOS months (`2025-10` to `2026-12`, `450` daily observations, `1.23` years), strictly isolated in `token_scanner_cache_red/`.  
**Resampling Protocol:** 2,000-trial Moving Block Bootstrap (`5-day` and `10-day` contiguous blocks preserving volatility/crash waves, plus `1-day` IID reference).

## 1. Control Anchor Verification (`seed=123`)

| Fee Tier | Net Return | MaxDD | Calmar | Sharpe | PF | Trades | Peak Gross Lev | Worst / Best Day |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **REAL (40b / 25b #59)** | **+174.8%** | **11.67%** | **+11.29** | +3.35 | 1.53 | 390 | 149% | -4.64% / +8.14% |
| **STRESS (70b / 50b #59)** | **+135.7%** | **11.95%** | **+8.70** | +2.90 | 1.43 | 390 | 149% | -4.85% / +8.04% |
| **BRUTAL (120b / 120b #59)** | **+78.8%** | **16.06%** | **+3.87** | +2.05 | 1.27 | 390 | 150% | -5.22% / +7.88% |

## 2. 2,000-Trial Moving Block Bootstrap Percentiles (`5d` & `10d` Blocks)

| Fee Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25% Kill-Switch) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **REAL 5-day Block** | **100.0%** | +75.5% | +166.7% | +314.7% | 8.8% | 13.8% | 17.1% | **0.00%** |
| **REAL 10-day Block** | **100.0%** | +70.4% | +160.8% | +326.4% | 8.3% | 13.8% | 17.1% | **0.00%** |
| **REAL 1-day (IID)** | **100.0%** | +74.7% | +174.6% | +332.0% | 10.0% | 17.5% | 21.4% | **0.25%** |
| **STRESS 5-day Block** | **100.0%** | +52.8% | +128.8% | +253.1% | 9.8% | 15.7% | 19.4% | **0.05%** |
| **STRESS 10-day Block** | **99.9%** | +48.4% | +125.6% | +257.7% | 9.5% | 16.3% | 20.8% | **0.20%** |
| **STRESS 1-day (IID)** | **100.0%** | +50.4% | +135.5% | +269.3% | 11.1% | 19.8% | 24.1% | **0.75%** |
| **BRUTAL 5-day Block** | **99.2%** | +18.8% | +75.9% | +166.2% | 12.2% | 20.5% | 25.2% | **1.10%** |
| **BRUTAL 10-day Block** | **98.6%** | +16.6% | +74.0% | +165.6% | 12.1% | 21.3% | 27.7% | **2.25%** |
| **BRUTAL 1-day (IID)** | **98.6%** | +13.8% | +79.1% | +181.9% | 13.8% | 24.7% | 30.8% | **4.60%** |

## 3. Tail-Risk Evolution: `P2` Baseline vs. Locked `v9-UNIFIED-C3M2`

| Scenario | Metric | `P2` Baseline | `v9-UNIFIED-C3M2` | Delta |
| :--- | :--- | :---: | :---: | :---: |
| STRESS `5d` Block | P(Net > 0%) / p05 Net% | 99.8% / +32.0% | **100.0% / +52.8%** | +20.8% p05 |
| STRESS `5d` Block | p95 / p99 MaxDD | 18.7% / 23.5% | **15.7% / 19.4%** | -4.0% p99 DD |
| STRESS `5d` Block | P(DD > 25% Kill-Switch) | 0.65% | **0.05%** | -0.60% |
| STRESS `10d` Block | p95 / p99 MaxDD | 20.2% / 25.4% | **16.3% / 20.8%** | -4.7% p99 DD |
| BRUTAL `120b` `5d` | P(Net > 0%) / p05 Net% | 97.5% / +6.1% | **99.2% / +18.8%** | +12.7% p05 |

## 4. Kill-Switch Calibration Verdict

- Even at `149%` peak gross exposure, **`v9-UNIFIED-C3M2`** achieves **`100.0%`–`99.9%`** Probability of Profit under `STRESS` (`70b`/`50b`) with 5th-percentile worst-case 15-month return of **`+52.8%` (`5d`) / `+48.4%` (`10d`)**.
- Under `STRESS`, the 99th-percentile MaxDD is **`19.4%` (`5d`) / `20.8%` (`10d`)**, and the probability of ever breaching our hard **`25.0%` drawdown kill-switch** is only **`0.05%` (`5d`) / `0.20%` (`10d`)**.
- Under `BRUTAL 120 bps`, Probability of Profit stays at **`99.2%`** (`p05 Net = +18.8%`), confirming `v9-UNIFIED-C3M2` is sealed and ready for future offline/shadow validation.
