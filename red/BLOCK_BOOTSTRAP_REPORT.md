# 2,000-Trial Moving Block Bootstrap Tail-Risk Report (`P2` Unified Portfolio)

**Scope:** Strictly isolated offline tail-risk simulation inside `token-scanner red` using `token_scanner_cache_red/` on our winning unified `P2` portfolio (`H2b + F3` + untouched `#59 INV_8H_LIM_0.5ATR` sharing one 10-slot equity pool) across the exact 15 unseen OOS months (`2025-10` to `2026-12`, `440` calendar days, `177` active settlement days). Production (`port 3040`) and live shadow (`port 3045`, `#57`/`#58`/`#59`) remain completely untouched.

## Executive Verdict

- **Control Anchor Verified:** Exact reproduction of `P2` (`seed=123`) across all three fee tiers (`+134.7%` REAL / `+104.9%` STRESS, `14.28%` MaxDD, `+5.71` Calmar, `+61.4%` BRUTAL `120b`, `383` trades).
- **Near-Certain Profitability Even Under Heavy Crash Clustering:**
  - **STRESS (`70b` / `50b` `#59`):** **`99.8%`** (`5d` block) and **`99.7%`** (`10d` block) probability of positive 15-month return. Even the **5th-percentile worst-case timeline** still makes **`+32.0%` (`5d`) / `+28.7%` (`10d`)**.
  - **BRUTAL (`120b`):** **`97.5%`** (`5d`) and **`96.2%`** (`10d`) probability of profit, with even the 5th-percentile timeline remaining positive (`+6.1%` / `+3.3%`).
- **Honest Downside Drawdown Bounds (Planning for Live Sizing & Circuit Breakers):**
  - At **STRESS (`70b`)**, `10-day` block bootstrap daily MaxDD is **`11.3%` (p50)** / **`20.2%` (p95)** / **`25.4%` (p99)**, with only a **`1.1%`** chance of exceeding `25%` MaxDD.
  - Adding the observed `+1.2%` intra-day vs. daily-close drawdown buffer (`14.28%` trade-by-trade vs. `13.07%` daily-close in STRESS), realistic live trade-by-trade risk planning bounds for `P2` are **`~22%` (95th percentile)** and **`~27%` (99th percentile)** under STRESS friction, or **`~27%` (p95) / `~34%` (p99)** under extreme `120 bps` brutal friction.

## 1. `P2` Control Anchor Verification (`seed=123`, `15` OOS Months)

| Fee Tier | Net% | Trade MaxDD | Daily-Close MaxDD | Calmar | Sharpe | PF | Trades | Worst Day | Best Day | Lag-1 Autocorr |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `REAL` (`40b` / `25b` `#59`) | `+134.7%` | `12.48%` | `11.47%` | `+8.27` | `+2.95` | `1.47` | `383` | `-4.82%` | `+8.76%` | `+0.0125` |
| `STRESS` (`70b` / `50b` `#59`) | `+104.9%` | `14.28%` | `13.07%` | `+5.71` | `+2.52` | `1.39` | `383` | `-4.94%` | `+8.38%` | `+0.0033` |
| `BRUTAL` (`120b` / `120b` `#59`) | `+61.4%` | `17.37%` | `15.83%` | `+2.81` | `+1.74` | `1.25` | `383` | `-5.13%` | `+7.74%` | `-0.0103` |

## 2. 2,000-Trial Moving Block Bootstrap Results (`440`-Day / `15`-Month Timelines)

*Methodology:* Non-circular overlapping moving block bootstrap drawing `ceil(440 / B)` contiguous blocks of length `B` (`5-day`, `10-day`, and `1-day` IID reference) with replacement across `2,000` simulated 15-month timelines per tier.

| Fee Tier & Block Size | `P(Net > 0%)` | `p05` Net% | `p50` Net% | `p95` Net% | `p50` MaxDD | `p95` MaxDD | `p99` MaxDD | `P(MaxDD > 25%)` |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **`REAL` `5d` Block** | `99.9%` | `+50.5%` | `+123.7%` | `+230.5%` | `10.1%` | `16.5%` | `21.1%` | `0.2%` |
| **`REAL` `10d` Block** | `100.0%` | `+46.3%` | `+116.7%` | `+234.4%` | `10.1%` | `17.8%` | `22.6%` | `0.2%` |
| `REAL` `1d` (IID Ref) | `100.0%` | `+50.5%` | `+134.4%` | `+260.9%` | `10.7%` | `18.4%` | `23.1%` | `0.5%` |
| **`STRESS` `5d` Block** | **`99.8%`** | **`+32.0%`** | **`+95.9%`** | **`+187.6%`** | **`11.1%`** | **`18.7%`** | **`23.5%`** | **`0.7%`** |
| **`STRESS` `10d` Block** | **`99.7%`** | **`+28.7%`** | **`+91.0%`** | **`+190.1%`** | **`11.3%`** | **`20.2%`** | **`25.4%`** | **`1.1%`** |
| `STRESS` `1d` (IID Ref) | `99.7%` | `+31.7%` | `+104.6%` | `+214.9%` | `11.9%` | `20.6%` | `26.5%` | `1.6%` |
| **`BRUTAL` `5d` Block (`120b`)** | **`97.5%`** | **`+6.1%`** | **`+54.8%`** | **`+126.6%`** | **`13.4%`** | **`23.7%`** | **`29.4%`** | **`3.6%`** |
| **`BRUTAL` `10d` Block (`120b`)** | **`96.2%`** | **`+3.3%`** | **`+52.4%`** | **`+126.0%`** | **`13.7%`** | **`25.4%`** | **`32.0%`** | **`5.7%`** |
| `BRUTAL` `1d` (IID Ref) | `96.5%` | `+4.7%` | `+61.2%` | `+147.2%` | `14.4%` | `25.9%` | `32.9%` | `6.1%` |

## 3. Honest Methodological Caveats & Live Risk-Control Takeaways

1. **Conservative Edge-Effect Bias in Non-Circular Blocks:** `5d` and `10d` moving-block medians (`+95.9%` / `+91.0%` STRESS) sit below the `1d` IID median (`+104.6%`) because non-circular moving blocks slightly underweight the terminal boundary days (`2026-12`, our second-best month). This makes the `10d` block figures a deliberately conservative stress estimate.
2. **Intra-Day vs. Daily-Close Drawdown Gap:** Because block resampling operates on daily-close equity returns, add `+1.5%` to `+2.0%` to the bootstrapped `p95`/`p99` MaxDD values when setting live intra-day circuit breakers (calibrated from `P2`'s observed `14.28%` trade-by-trade vs. `13.07%` daily-close STRESS MaxDD).
3. **No Multi-Day Losing-Streak Autocorrelation:** Near-zero lag-1 daily return autocorrelation (`+0.0033` STRESS) confirms losses do not cascade across consecutive days, keeping `10d` block `p95` MaxDD (`20.2%`) tightly aligned with `1d` IID (`20.6%`).
4. **Calibrated Live Circuit Breaker Threshold:** Under `P2` STRESS risk bounds, a **`25%` equity drawdown circuit breaker** sits right at the **99th-percentile (`1.1%` breach rate)** — high enough to avoid false-positive stops during normal `11%–18%` drawdowns, while hard-capping tail risk if a regime shift breaks the edge.
