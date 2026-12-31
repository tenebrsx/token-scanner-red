# Red-Team Adversarial Master Report (`token-scanner red`)

**Scope:** Isolated offline adversarial research across 15 unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, using `token_scanner_cache_red/` only. Production (`port 3040`) and live shadow (`port 3045`, `#57`/`#58`/`#59`) remain completely untouched.

## Executive Verdict

1. **Autopsy Exposed Three Real Cracks in `#58` (`v8-UP10-SQ`):**
   - **`SQ_BLEED` is the fragile leg under friction & coin concentration:** At `120 bps` brutal friction, `SQ_BLEED` collapses to `PF 1.03` (`+0.12%` avg/trade, `132 bps` breakeven ceiling) and turns negative at `150 bps` (`PF 0.96`). Dropping the top 3 coins drops `SQ_BLEED` to `PF 0.99` and spikes portfolio MaxDD from `19.5%` to `29.8%`.
   - **Temporal concentration in H1 vs. H2:** `#58` Control actually **lost `-2.5%`** (`PF 1.02`) across the first 8 OOS months (`2025-10` to `2026-05`), with `$458` of its `$577` STRESS profit concentrated in `2026-11` (`+$283.3`) and `2026-12` (`+$174.8`).
   - **Random tie-break dispersion:** Across 20 random tie-break seeds (`Pace2` / `10` slots), `#58` STRESS Net% ranges from `+40.8%` to `+71.2%` (median `+54.5%`, median PF `1.21`).
2. **`#59` (`INV_8H_LIM_0.5ATR`) Is Friction-Proof but Thin:**
   - Survives `120 bps` (`PF 2.17`, `+12.9%` net), `150 bps` (`PF 1.98`), and `+1` bar (`15m`) delay + `120 bps` (`PF 1.99`, `+12.7%` net).
   - Main structural weakness is low throughput (`45` fills in 15 months, `3/month`) and top-3 coin sensitivity (dropping top 3 coins cuts net from `+17.9%` to `+5.1%`, though PF stays `1.65`).
3. **Adversarial Survival Gate Outcome (1 PASS, 2 FALSIFIED):**
   - **FALSIFIED — `H1` (Causal Footprint Priority Ranking) & `H2a` (`FLUSH_L chg24 < 0`):** Strong raw candidate-level IC (`-0.221`) fails at portfolio level because ranking/filtering for extreme flushes concentrates `Pace2` slots into correlated liquidation-cascade losers (`FLUSH_L` STRESS PF drops `1.33 -> 1.23`).
   - **FALSIFIED — `H3` (Passive `±0.5*ATR` Limit Entry):** Destroyed by severe **adverse selection**. Missed rockets averaged `+6.17%` (`FLUSH_L`) and `+5.09%` (`SQ_BLEED`), while filled trades averaged `-1.17%` market (`+0.49%` limit) on `SQ_BLEED`. Portfolio collapses to `+2.7%` STRESS (`-23.4%` at `120 bps`).
   - **PASSED — `H2b` (`SQ_BLEED` Bounce-Fade Gate: `prev3_ret_pct > 0.0%`):** A single, zero-parameter natural-zero rule—never short `SQ_BLEED` while chasing a red 45m dump; only short into a live green bounce—**passes every single adversarial gate**:
     - **REAL (`40b`):** `+94.9%` (vs. `+85.8%` Control)
     - **STRESS (`70b`):** `+71.3%` Net, `16.7%` MaxDD, `1.31` PF, `N = 338` (vs. `+57.7%`, `19.5%` DD, `1.23` PF)
     - **BRUTAL (`120b`):** `+38.0%` (nearly 2x Control's `+19.9%`); **EXTREME (`150b`):** `+21.2%` (vs. `+1.7%`)
     - **`+1` Bar Delay + `120b`:** `+23.2%` (vs. `+13.2%`)
     - **Concentration Resilience:** Drop Top-1 Month `+37.2%` (vs. `+18.3%`); Drop Top-3 Coins `+28.1%` (vs. `+12.6%`)
     - **20-Seed Monte Carlo:** Beats `#58` Control in **20/20 seeds** (median `+68.7%` vs. `+54.5%`, median MaxDD `15.7%` vs. `18.8%`) and flips H1 (`2025-10`–`2026-05`) from `-2.5%` to `+11.6%` (`PF 1.15`).

## Part 1: Adversarial Autopsy & Crack-Hunting

### 1A. `#58 V7_SNIPER_SHADOW` (`v8-UP10-SQ`) Stress Suite (15 OOS Months)

| Scenario | Net% | CAGR% | MaxDD | Calmar | PF | WR% | N | `FLUSH_L` PF | `SQ_BLEED` PF |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline REAL (`40b`) | `+85.8%` | `+67.5%` | `16.9%` | `+3.99` | `1.30` | `51.6%` | `415` | `1.40` | `1.24` |
| Baseline STRESS (`70b`) | `+57.7%` | `+46.1%` | `19.5%` | `+2.37` | `1.23` | `50.8%` | `415` | `1.33` | `1.16` |
| BRUTAL (`120b`) | `+19.9%` | `+16.3%` | `28.3%` | `+0.58` | `1.11` | `49.4%` | `415` | `1.22` | `1.03` |
| EXTREME (`150b`) | `+1.7%` | `+1.4%` | `35.2%` | `+0.04` | `1.04` | `48.2%` | `415` | `1.16` | `0.96` |
| `+1` Bar Delay REAL (`40b`) | `+75.3%` | `+59.6%` | `14.8%` | `+4.03` | `1.27` | `50.8%` | `415` | `1.31` | `1.24` |
| `+1` Bar Delay STRESS (`70b`) | `+48.8%` | `+39.2%` | `17.1%` | `+2.30` | `1.20` | `50.1%` | `415` | `1.25` | `1.16` |
| `+1` Bar Delay BRUTAL (`120b`) | `+13.2%` | `+10.8%` | `25.0%` | `+0.43` | `1.08` | `48.2%` | `415` | `1.15` | `1.03` |
| Adverse Funding (`-20b`/tr) STR | `+41.4%` | `+33.4%` | `21.8%` | `+1.54` | `1.18` | `50.8%` | `415` | `1.29` | `1.10` |
| Adverse Funding (`-40b`/tr) STR | `+26.7%` | `+21.8%` | `25.8%` | `+0.84` | `1.13` | `50.4%` | `415` | `1.24` | `1.05` |
| Drop Top-1 Month (`2026-11`) STR | `+18.3%` | `+15.0%` | `19.5%` | `+0.77` | `1.09` | `48.1%` | `368` | `1.10` | `1.08` |
| Drop Top-2 Months (`2026-11/12`) STR | `+13.8%` | `+13.1%` | `19.5%` | `+0.67` | `1.08` | `49.2%` | `301` | `1.03` | `1.11` |
| Drop Top-1 Coin (`PLAYUSDT`) STR | `+31.8%` | `+25.8%` | `26.7%` | `+0.97` | `1.15` | `49.8%` | `410` | `1.24` | `1.08` |
| Drop Top-3 Coins STR | `+12.6%` | `+10.3%` | `29.8%` | `+0.35` | `1.09` | `49.0%` | `388` | `1.25` | `0.99` |
| Perturb: ML Top 30% (`0.70`) STR | `+50.1%` | `+40.1%` | `18.6%` | `+2.15` | `1.20` | `51.0%` | `418` | `1.28` | `1.14` |
| Perturb: ML Top 20% (`0.80`) STR | `+38.6%` | `+31.3%` | `17.9%` | `+1.75` | `1.15` | `50.1%` | `415` | `1.16` | `1.14` |
| Perturb: `SQ >= $8M` STR | `+59.1%` | `+47.2%` | `20.6%` | `+2.30` | `1.23` | `50.8%` | `417` | `1.33` | `1.16` |
| Perturb: `SQ >= $12M` STR | `+57.7%` | `+46.1%` | `18.2%` | `+2.53` | `1.23` | `50.9%` | `411` | `1.33` | `1.16` |

**Key `#58` Autopsy Diagnostics:**
- **Execution Delay Slippage:** `+1` bar (`15m`) delay costs `FLUSH_L` `40 bps` of expectancy (`242 -> 202 bps` BE, PF `1.33 -> 1.25`), while `SQ_BLEED` actually holds steady (`132 bps` BE, PF `1.16 -> 1.16`, median delay shift `+6.7 bps`, mean `+29.7 bps`) because waiting 15m on a post-squeeze bounce often catches a slightly better short entry.
- **Top / Worst Months (STRESS):** Best: `2026-11` (`+$283.3`), `2026-12` (`+$174.8`), `2026-07` (`+$69.5`). Worst: `2026-01` (`-$52.3`), `2025-12` (`-$41.1`), `2026-03` (`-$23.6`).
- **Top Coins (STRESS):** `PLAYUSDT` (`+$127.3`), `OUSDT` (`+$117.4`), `LABUSDT` (`+$91.4`), `CLOUSDT` (`+$88.3`), `BIRBUSDT` (`+$68.0`).
- **20-Seed Tie-Break Variance (`STRESS 70b`):** Net% min `+40.8%` / median `+54.5%` / max `+71.2%`; PF min `1.16` / median `1.21` / max `1.28`; MaxDD min `17.2%` / median `18.8%` / max `21.7%`.

### 1B. `#59 INV8H_REVERSAL_SHADOW` (`INV_8H_LIM_0.5ATR`) Stress Suite (15 OOS Months)

Raw `STRONG_SHORT` (`ss`) signals in the 15 unseen OOS months: `76` (`45` fills at `0.5*ATR` 4h limit = `59.2%` fill rate).

| Scenario | N | WR% | PF | Avg% | Net% | MaxDD |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| Baseline (`25b` maker) | `45` | `53.3%` | `2.96` | `+3.71%` | `+17.9%` | `2.65%` |
| STRESS (`50b`) | `45` | `53.3%` | `2.73` | `+3.46%` | `+16.6%` | `2.75%` |
| BRUTAL (`120b`) | `45` | `48.9%` | `2.17` | `+2.76%` | `+12.9%` | `3.02%` |
| EXTREME (`150b`) | `45` | `46.7%` | `1.98` | `+2.46%` | `+11.4%` | `3.14%` |
| `+1` Bar (`15m`) Delay (`25b`) | `51` | `66.7%` | `2.62` | `+3.35%` | `+18.2%` | `3.23%` |
| `+1` Bar Delay + `120b` | `51` | `51.0%` | `1.99` | `+2.40%` | `+12.7%` | `3.67%` |
| Adverse Funding (`-20b`/tr) | `45` | `53.3%` | `2.77` | `+3.51%` | `+16.8%` | `2.73%` |
| Perturb: `0.35*ATR` limit | `58` | `58.6%` | `2.52` | `+3.07%` | `+19.2%` | `3.24%` |
| Perturb: `0.65*ATR` limit | `40` | `60.0%` | `3.20` | `+4.06%` | `+17.3%` | `2.39%` |
| Drop Top-1 Coin | `43` | `51.2%` | `2.40` | `+2.77%` | `+12.4%` | `2.65%` |
| Drop Top-3 Coins | `37` | `48.6%` | `1.65` | `+1.39%` | `+5.1%` | `2.30%` |
| Drop Top-1 Month | `40` | `52.5%` | `2.54` | `+3.07%` | `+12.8%` | `2.65%` |

**`#59` Autopsy Verdict:** Structurally robust across friction (`150b`), delay (`+15m`), and limit-offset perturbations (`0.35–0.65*ATR`). Do not touch `#59`'s core rules; its only real risk is low trade count (`3/month`) and coin-concentration drag if a few outlier reversals are missed.

## Part 2: Strictly Causal Microstructure & Whale-Footprint Discovery

To prevent OOS data-snooping, every causal feature was evaluated both across the full 15-month OOS pool (`Q4 - Q1` spread and Spearman IC) AND checked for **sign consistency across temporal halves** (`H1: 2025-10..2026-05` vs. `H2: 2026-06..2026-12`).

### 2A. `FLUSH_L` Raw Candidate Pool (`N = 1,169`)

| Feature | Full IC | Q1 Avg | Q4 Avg | Q4 - Q1 | H1 IC | H2 IC | Regime Stable? |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `chg24` | `-0.221` | `+6.25%` | `+0.74%` | `-5.51%` | `-0.304` | `-0.108` | Yes |
| `cvd` (taker absorption proxy) | `+0.128` | `+0.56%` | `+4.50%` | `+3.94%` | `+0.096` | `+0.173` | Yes |
| `retailLong` | `+0.099` | `+1.27%` | `+4.41%` | `+3.14%` | `+0.064` | `+0.143` | Yes |
| `oiChg1h` (OI purge) | `-0.101` | `+4.59%` | `+2.11%` | `-2.48%` | `-0.145` | `-0.039` | Yes |
| `frBps` (funding flush) | `-0.116` | `+4.18%` | `+2.62%` | `-1.56%` | `-0.106` | `-0.132` | Yes |
| `whaleLS` | `-0.075` | `+3.67%` | `+2.50%` | `-1.17%` | `-0.072` | `-0.077` | Yes |

### 2B. `SQ_BLEED` Raw Candidate Pool (`N = 437`)

| Feature | Full IC | Q1 Avg | Q4 Avg | Q4 - Q1 | H1 IC | H2 IC | Regime Stable? |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `prev3_ret_pct` (45m return into signal) | `+0.101` | `+0.44%` | `+3.28%` | `+2.84%` | `+0.152` | `+0.041` | **Yes** |
| `chg24` | `-0.137` | `+1.52%` | `-0.53%` | `-2.05%` | `-0.029` | `-0.220` | **Yes** |
| `frBps` | `-0.098` | `+2.21%` | `+0.27%` | `-1.94%` | `-0.092` | `-0.073` | **Yes** |
| `clv` (close location value) | `+0.048` | `+0.37%` | `+2.08%` | `+1.71%` | `+0.076` | `+0.012` | **Yes** |
| `whaleLS` | `-0.037` | `+1.82%` | `-0.01%` | `-1.83%` | `-0.220` | `+0.268` | **NO (Regime Flip Trap)** |
| `oiChg1h` | `+0.036` | `+0.62%` | `+1.50%` | `+0.88%` | `-0.102` | `+0.173` | **NO (Regime Flip Trap)** |

**Critical Anti-Overfitting Catch:** `whaleLS` and `oiChg1h` looked tempting on `SQ_BLEED` in aggregate (`-1.83%` and `+0.88%` spreads), but flipped signs violently between H1 (`2025-10`–`2026-05`) and H2 (`2026-06`–`2026-12`). Both were immediately rejected as `SQ_BLEED` filters before backtesting.

## Part 3: Structural Hypotheses & Adversarial Survival Gate

**Survival Gate Criteria (All Required to PASS):**
1. Beat `#58` Control on REAL (`> +85.8%`), STRESS (`> +57.7%`), STRESS MaxDD (`<= 19.5%`), and STRESS PF (`> 1.23`).
2. Remain profitable under `120 bps` brutal friction (`> 0%`), `+1` bar (`15m`) delay (`> 0%`), AND `+1` bar delay + `120 bps` combined (`> 0%`).

### 3A. Portfolio Comparison Table (15 Unseen OOS Months, `seed=123`)

| Variant | Gate | REAL | STRESS | MaxDD | PF | N | `120b` | `D1+70b` | `D1+120b` | Drop Top-1M | Drop Top-3C |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `CTRL` (`#58 v8-UP10-SQ`) | BASE | `+85.8%` | `+57.7%` | `19.5%` | `1.23` | `415` | `+19.9%` | `+48.8%` | `+13.2%` | `+18.3%` | `+12.6%` |
| `H1`: Causal Footprint Priority | FAIL | `+77.3%` | `+50.6%` | `17.8%` | `1.19` | `413` | `+14.7%` | `+46.2%` | `+10.9%` | `+20.1%` | `+8.9%` |
| `H2a`: `FLUSH_L` `chg24 < 0` | FAIL | `+66.3%` | `+42.0%` | `18.3%` | `1.19` | `394` | `+9.0%` | `+32.1%` | `+1.3%` | `+19.9%` | `-1.1%` |
| **`H2b`: `SQ_BLEED` `prev3_ret > 0`** | **PASS** | **`+94.9%`** | **`+71.3%`** | **`16.7%`** | **`1.31`** | **`338`** | **`+38.0%`** | **`+53.2%`** | **`+23.2%`** | **`+37.2%`** | **`+28.1%`** |
| `H2c`: `H1` + `H2a` + `H2b` | FAIL | `+65.0%` | `+45.9%` | `14.2%` | `1.22` | `316` | `+18.8%` | `+29.9%` | `+5.3%` | `+23.9%` | `+14.9%` |
| `H3`: Passive `±0.5*ATR` Limit | FAIL | `+14.1%` | `+2.7%` | `26.0%` | `1.05` | `322` | `-23.4%` | `+7.1%` | `-20.1%` | `-15.0%` | `-19.8%` |
| `H3+H1`: Limit + Causal Prio | FAIL | `+2.2%` | `-7.9%` | `26.1%` | `0.97` | `321` | `-31.3%` | `+2.0%` | `-24.1%` | `-22.1%` | `-25.4%` |

### 3B. Per-Bucket STRESS (`70b` / `50b` maker) Attribution

| Variant | `FLUSH_L` N | `FLUSH_L` PF | `FLUSH_L` BE `bps` | `SQ_BLEED` N | `SQ_BLEED` PF | `SQ_BLEED` BE `bps` |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: |
| `CTRL` (`#58 v8-UP10-SQ`) | `142` | `1.33` | `242b` | `273` | `1.16` | `132b` |
| `H1`: Causal Footprint Priority | `142` | `1.23` | `194b` | `271` | `1.17` | `137b` |
| `H2a`: `FLUSH_L` `chg24 < 0` | `122` | `1.26` | `192b` | `272` | `1.15` | `130b` |
| **`H2b`: `SQ_BLEED` `prev3_ret > 0`** | **`142`** | **`1.33`** | **`242b`** | **`196`** | **`1.28`** | **`183b`** |
| `H3`: Passive `±0.5*ATR` Limit | `127` | `1.15` | `125b` | `195` | `0.97` | `38b` |

### 3C. Explicit Falsification Autopsy of Failed Hypotheses

1. **Why `H3` (Passive `±0.5*ATR` Limit) Failed — Classic MM Adverse Selection:**
   - `FLUSH_L` fill rate: `63.5%` (`742/1169`). Filled trades averaged `+1.69%` market (`+3.00%` limit), while **missed rockets averaged `+6.17%`**.
   - `SQ_BLEED` fill rate: `59.5%` (`260/437`). Filled trades averaged **`-1.17%` market** (`+0.49%` limit), while **missed collapses averaged `+5.09%`**.
   - **Takeaway:** Resting passive limits in alpha-perp mean-reversion lets market makers selectively dump toxic continuation sweeps onto your resting orders while front-running the clean reversals. Market-on-close execution beats passive limits decisively here.
2. **Why `H1` & `H2a` Failed on `FLUSH_L` — Cross-Sectional Cascade Correlation:**
   - Although `chg24` (`IC -0.221`), `cvd` (`+0.128`), and `oiChg1h` (`-0.101`) separate winners in the raw 1,169-signal pool, deterministically picking the most extreme flush coins under `Pace2` (`2` entries / `4h`) concentrates slots into high-beta liquidation cascades that stop out together during sustained selloffs. On `FLUSH_L`, diversified selection outperformed extreme-flush ranking.

### 3D. Deep Adversarial Validation of the Sole Winner: `H2b` (`SQ_BLEED` `prev3_ret_pct > 0.0%`)

**Economic / MM-Inventory Mechanism:** In a `SQ_BLEED` setup (crowded short-squeeze rolling over with negative funding, median `-36 bps`), market makers run violent downward stop-hunts followed by dead-cat bounces to trap late short-chasers. Shorting when the last 45 minutes (`3` closed 15m bars) is already red (`prev3_ret_pct <= 0%`) means you are **selling into the MM stop-hunt low** (`n = 156` cut candidates: only `+0.45%` STRESS avg). Requiring `prev3_ret_pct > 0%` forces you to **short into a live green bounce** (`n = 281` kept candidates: **`+1.41%` STRESS avg**, >3x the expectancy) and lifts `SQ_BLEED`'s breakeven friction ceiling by **`+51 bps`** (`132 -> 183 bps`).

1. **20-Seed Monte Carlo (`STRESS 70b`):**
   - `H2b` beats `#58` Control in **20 / 20 random seeds (`100%`)**.
   - `H2b` Net%: min `+48.2%` / median **`+68.7%`** / max `+84.4%` (vs. Control median `+54.5%`).
   - `H2b` PF: min `1.20` / median **`1.29`** / max `1.37` (vs. Control median `1.21`).
   - `H2b` MaxDD: min `14.3%` / median **`15.7%`** / max `16.9%` (vs. Control median `18.8%`).
2. **Smooth Neighborhood Plateau (No Magic Parameter Overfitting):**

| Lookback / Threshold Perturbation | STRESS Net% | MaxDD | PF | N | `SQ_BLEED` PF | `SQ_BLEED` BE | `120b` Net% | `150b` Net% |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `CTRL` (no gate) | `+57.7%` | `19.5%` | `1.23` | `415` | `1.16` | `132b` | `+19.9%` | `+1.7%` |
| `SQ prev1_ret > 0.0%` (`15m`) | `+88.0%` | `22.5%` | `1.37` | `327` | `1.42` | `223b` | `+52.7%` | `+34.8%` |
| `SQ prev2_ret > 0.0%` (`30m`) | `+62.7%` | `21.0%` | `1.29` | `337` | `1.24` | `166b` | `+31.1%` | `+15.2%` |
| `SQ prev3_ret > -0.25%` (`45m`) | `+70.1%` | `16.9%` | `1.30` | `349` | `1.24` | `168b` | `+36.0%` | `+18.8%` |
| **`SQ prev3_ret > 0.0%` (`H2b`, `45m`)** | **`+71.3%`** | **`16.7%`** | **`1.31`** | **`338`** | **`1.28`** | **`183b`** | **`+38.0%`** | **`+21.2%`** |
| `SQ prev3_ret > +0.25%` (`45m`) | `+98.0%` | `13.1%` | `1.40` | `324` | `1.44` | `238b` | `+61.3%` | `+42.5%` |
| `SQ prev4_ret > 0.0%` (`60m`) | `+75.0%` | `15.9%` | `1.32` | `338` | `1.31` | `190b` | `+41.0%` | `+23.8%` |

Every single neighbor across `15m`–`60m` lookbacks and `-0.25%` to `+0.25%` thresholds beats Control on STRESS Net%, PF, `120b`, and `150b`. We lock the **natural-zero `prev3_ret > 0.0%`** (not the higher `+0.25%` peak) specifically to eliminate parameter tuning bias.

3. **Temporal Split & Adverse Funding Resilience:**
   - **H1 (`2025-10`–`2026-05`):** Control `-2.5%` (`PF 1.02`, `N = 208`) -> **`H2b` `+11.6%` (`PF 1.15`, `N = 165`)**.
   - **H2 (`2026-06`–`2026-12`):** Control `+57.4%` (`PF 1.40`, `N = 208`) -> **`H2b` `+49.2%` (`PF 1.41`, `N = 174`)**.
   - **STRESS + `-40 bps` Adverse Funding (`110b` total):** Control `+26.7%` (`PF 1.13`) -> **`H2b` `+44.1%` (`PF 1.21`)**.

### 3E. What Would Falsify `H2b` in Live Shadow / Forward OOS?

Promote `H2b` (`SQ_BLEED` `close[k] > close[k-3]`) ONLY as a candidate upgrade after verifying in forward shadow that:
1. Realized live round-trip friction on `SQ_BLEED` stays below its new **`183 bps`** breakeven ceiling (alerting at `> 140 bps`).
2. Over the next `>= 30` live shadow `SQ_BLEED` signals, blocked (`prev3_ret <= 0%`) shadow-logged signals do NOT outperform kept (`prev3_ret > 0%`) signals on net PnL.
3. If `SQ_BLEED` rolling live PF drops below `1.05` over `>= 40` trades with realized friction `< 100 bps`, the bounce-fade edge has decayed and should be rolled back.
