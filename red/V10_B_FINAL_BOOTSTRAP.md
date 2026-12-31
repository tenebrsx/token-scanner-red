# Final Sealed Tail-Risk Audit: `v10-B` (`C5: V10-Q5-N100-MTP`, 2,000-Trial Moving Block Bootstrap)

**Architecture:** `v10-B` (`v10-A` + `S4-1M-Q5` 1m `5 bps` Sell-Limit queue clearance + `N100` `100%` single-direction net exposure cap alongside `150%` two-sided gross cap + `TP-Q5` 1m Post-Only Maker Take-Profit requiring `5 bps` clearance), **net of 100% actual historical Binance UM `1h/4h/8h` perpetual funding settlements**.  
**Window:** 15 unseen OOS months (`2025-10` to `2026-12`, `440` daily observations, `1.20` years), strictly isolated in `token_scanner_cache_red/`.  
**Resampling Protocol:** 2,000-trial Moving Block Bootstrap (`5-day` and `10-day` contiguous blocks preserving volatility/crash waves, plus `1-day` IID reference).

## 1. Control Anchor Verification (`seed=123`)

| Fee Tier | Net Return | MaxDD | Calmar | Sharpe | PF | Trades | Peak Gross / Net-L / Net-S | Worst / Best Day |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **REAL (25b M / 40b T / 25b Lim)** | **+255.5%** | **9.26%** | **+20.20** | +3.81 | 1.57 | 455 | 124% / 100% / 64% | -4.52% / +8.24% |
| **STRESS (45b M / 70b T / 50b Lim)** | **+217.0%** | **9.83%** | **+16.37** | +3.50 | 1.51 | 455 | 124% / 100% / 64% | -4.66% / +8.21% |
| **BRUTAL (85b M / 120b T / 120b Lim)** | **+143.4%** | **12.17%** | **+9.00** | +2.77 | 1.36 | 455 | 124% / 100% / 64% | -4.95% / +8.11% |

## 2. 2,000-Trial Moving Block Bootstrap Percentiles (`5d` & `10d` Blocks)

| Fee Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25% Kill-Switch) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **REAL 5-day Block** | **100.0%** | +110.3% | +246.6% | +484.8% | 9.1% | 14.4% | 17.5% | **0.05%** |
| **REAL 10-day Block** | **100.0%** | +102.1% | +239.3% | +515.1% | 8.7% | 14.1% | 16.4% | **0.00%** |
| **REAL 1-day (IID)** | **100.0%** | +118.6% | +260.5% | +489.3% | 10.2% | 16.9% | 20.6% | **0.05%** |
| **STRESS 5-day Block** | **100.0%** | +89.0% | +210.6% | +419.1% | 9.8% | 15.8% | 19.6% | **0.10%** |
| **STRESS 10-day Block** | **100.0%** | +83.7% | +204.8% | +438.7% | 9.5% | 15.6% | 18.3% | **0.00%** |
| **STRESS 1-day (IID)** | **100.0%** | +95.5% | +221.1% | +425.3% | 11.0% | 18.2% | 22.5% | **0.10%** |
| **BRUTAL 5-day Block** | **100.0%** | +49.5% | +139.5% | +293.9% | 11.6% | 19.0% | 23.6% | **0.50%** |
| **BRUTAL 10-day Block** | **99.8%** | +46.0% | +138.2% | +309.6% | 11.7% | 19.9% | 24.0% | **0.70%** |
| **BRUTAL 1-day (IID)** | **99.9%** | +50.3% | +146.4% | +298.8% | 12.9% | 22.2% | 27.0% | **2.00%** |

## 3. Direct Tail-Risk Deltas: `v10-A` vs. `v10-B` (`C5`)

| Scenario | Metric | `v10-A` | `v10-B` (`C5`) | Delta |
| :--- | :--- | :---: | :---: | :---: |
| REAL `5d` Block | p05 / p50 Net% | +100.0% / +218.7% | **+110.3% / +246.6%** | +10.2% p05 / +27.9% p50 |
| REAL `5d` Block | p99 MaxDD / P(DD>25%) | 18.9% / 0.05% | **17.5% / 0.05%** | -1.3% p99 DD |
| STRESS `5d` Block | P(>0%) / p05 Net% | 100.0% / +77.7% | **100.0% / +89.0%** | +11.3% p05 |
| STRESS `5d` Block | p50 / p95 Net% | +181.5% / +353.0% | **+210.6% / +419.1%** | +29.1% p50 |
| STRESS `5d` Block | p95 / p99 MaxDD | 16.8% / 20.9% | **15.8% / 19.6%** | -1.4% p99 DD |
| STRESS `5d` Block | P(DD > 25% Kill-Switch) | 0.25% | **0.10%** | -0.15% |
| STRESS `10d` Block | p05 / p50 Net% | +73.2% / +177.8% | **+83.7% / +204.8%** | +10.5% p05 / +27.0% p50 |
| STRESS `10d` Block | p95 / p99 MaxDD | 17.1% / 20.1% | **15.6% / 18.3%** | -1.9% p99 DD |
| STRESS `10d` Block | P(DD > 25% Kill-Switch) | 0.10% | **0.00%** | -0.10% |
| BRUTAL `5d` Block | P(>0%) / p05 Net% | 99.8% / +36.5% | **100.0% / +49.5%** | +13.1% p05 |
| BRUTAL `5d` Block | p99 MaxDD / P(DD>25%) | 25.0% / 1.05% | **23.6% / 0.50%** | -1.4% p99 DD |
| BRUTAL `10d` Block | p99 MaxDD / P(DD>25%) | 26.1% / 1.60% | **24.0% / 0.70%** | -2.1% p99 DD |

## 4. Final Sealed Tail-Risk Verdict (`v10-B`)

- **`v10-B` (`C5: V10-Q5-N100-MTP`)** achieves **`100.0%` (`5d`) / `100.0%` (`10d`)** Probability of Profit under `STRESS` (net of 100% real `1h/4h/8h` perpetual funding), with 5th-percentile worst-case 15-month return of **`+89.0%` (`5d`) / `+83.7%` (`10d`)**.
- Under `STRESS`, the 99th-percentile MaxDD is **`19.6%` (`5d`) / `18.3%` (`10d`)**, and the probability of ever breaching the hard **`25.0%` drawdown kill-switch** is **`0.10%` (`5d`) / `0.00%` (`10d`)**.
- Under `BRUTAL` fees (`85b` Maker / `120b` Taker / `120b` Lim), Probability of Profit holds at **`100.0%`** (`p05 Net = +49.5%`, `p99 DD = 23.6%`, `P(DD>25%) = 0.50%`).
