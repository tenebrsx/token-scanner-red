# Final Sealed Tail-Risk Audit: `v10-A` (2,000-Trial Moving Block Bootstrap)

**Architecture:** `v10-A` (`v9-UNIFIED-C3M2` + `EX1-STRICT-5B` 3m Post-Only maker execution requiring `5 bps` trade-through + Leg 4 `S4` `EXTREME_FR_BLEED_S` at `1.0x`, hard `150%` gross cap).  
**Window:** 15 unseen OOS months (`2025-10` to `2026-12`, `440` daily observations, `1.20` years), strictly isolated in `token_scanner_cache_red/`.  
**Resampling Protocol:** 2,000-trial Moving Block Bootstrap (`5-day` and `10-day` contiguous blocks preserving volatility/crash waves, plus `1-day` IID reference).

## 1. Control Anchor Verification (`seed=123`)

| Fee Tier | Net Return | MaxDD | Calmar | Sharpe | PF | Trades | Peak Gross Lev | Worst / Best Day |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **REAL (25b M / 40b T / 25b Lim)** | **+226.9%** | **11.59%** | **+14.47** | +3.56 | 1.53 | 456 | 149% | -4.52% / +8.19% |
| **STRESS (45b M / 70b T / 50b Lim)** | **+187.2%** | **11.82%** | **+11.88** | +3.21 | 1.46 | 456 | 149% | -4.66% / +8.13% |
| **BRUTAL (85b M / 120b T / 120b Lim)** | **+117.0%** | **12.23%** | **+7.40** | +2.43 | 1.31 | 456 | 149% | -4.95% / +7.99% |

## 2. 2,000-Trial Moving Block Bootstrap Percentiles (`5d` & `10d` Blocks)

| Fee Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25% Kill-Switch) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **REAL 5-day Block** | **100.0%** | +100.0% | +218.7% | +417.8% | 9.6% | 15.5% | 18.9% | **0.05%** |
| **REAL 10-day Block** | **100.0%** | +94.0% | +213.6% | +432.6% | 9.4% | 15.3% | 18.2% | **0.05%** |
| **REAL 1-day (IID)** | **100.0%** | +98.6% | +228.7% | +445.6% | 10.8% | 17.9% | 22.0% | **0.15%** |
| **STRESS 5-day Block** | **100.0%** | +77.7% | +181.5% | +353.0% | 10.3% | 16.8% | 20.9% | **0.25%** |
| **STRESS 10-day Block** | **100.0%** | +73.2% | +177.8% | +365.1% | 10.3% | 17.1% | 20.1% | **0.10%** |
| **STRESS 1-day (IID)** | **100.0%** | +74.5% | +189.6% | +374.2% | 11.5% | 19.5% | 24.1% | **0.60%** |
| **BRUTAL 5-day Block** | **99.8%** | +36.5% | +115.4% | +241.5% | 12.3% | 20.4% | 25.0% | **1.05%** |
| **BRUTAL 10-day Block** | **99.7%** | +35.7% | +113.5% | +245.8% | 12.6% | 21.6% | 26.1% | **1.60%** |
| **BRUTAL 1-day (IID)** | **99.5%** | +32.9% | +118.5% | +256.2% | 13.8% | 24.0% | 30.2% | **3.90%** |

## 3. Tail-Risk Evolution: Locked `v9-UNIFIED-C3M2` vs. `v10-A`

| Scenario | Metric | `v9-UNIFIED-C3M2` | `v10-A` | Delta |
| :--- | :--- | :---: | :---: | :---: |
| STRESS `5d` Block | P(Net > 0%) / p05 Net% | 100.0% / +52.8% | **100.0% / +77.7%** | +24.9% p05 |
| STRESS `5d` Block | p50 Net% / p95 Net% | +128.8% / +253.1% | **+181.5% / +353.0%** | +52.7% p50 |
| STRESS `5d` Block | p95 / p99 MaxDD | 15.7% / 19.4% | **16.8% / 20.9%** | +1.5% p99 DD |
| STRESS `5d` Block | P(DD > 25% Kill-Switch) | 0.05% | **0.25%** | +0.20% |
| STRESS `10d` Block | p95 / p99 MaxDD | 16.3% / 20.8% | **17.1% / 20.1%** | -0.6% p99 DD |
| STRESS `10d` Block | P(DD > 25% Kill-Switch) | 0.20% | **0.10%** | -0.10% |
| BRUTAL `5d` Block | P(Net > 0%) / p05 Net% | 99.2% / +18.8% | **99.8% / +36.5%** | +17.7% p05 |
| BRUTAL `5d` Block | p95 / p99 MaxDD | 20.5% / 25.2% | **20.4% / 25.0%** | -0.2% p99 DD |

## 4. Kill-Switch Calibration Verdict

- **`v10-A`** achieves **`100.0%` (`5d`) / `100.0%` (`10d`)** Probability of Profit under `STRESS`, with 5th-percentile worst-case 15-month return of **`+77.7%` (`5d`) / `+73.2%` (`10d`)**.
- Under `STRESS`, the 99th-percentile MaxDD is **`20.9%` (`5d`) / `20.1%` (`10d`)**, and the probability of ever breaching the hard **`25.0%` drawdown kill-switch** is **`0.25%` (`5d`) / `0.10%` (`10d`)**.
- Under `BRUTAL` fees (`85b` Maker / `120b` Taker / `120b` Lim), Probability of Profit holds at **`99.8%`** (`p05 Net = +36.5%`, `p99 DD = 25.0%`).
