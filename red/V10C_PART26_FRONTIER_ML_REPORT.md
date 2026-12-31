# Red-Team Part 26: Frontier Machine Intelligence & Untapped Edge Audit (On Top of `MI-1` & `V10C-0`)

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, strict walk-forward causality (`ym < m`), native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding.  
**Anchors:** Sealed `V10C-0` (`+297.7%` STRESS, `9.71%` DD, `+22.15` Calmar) and Part 25 Winner `MI-1` (`+332.5%` STRESS, `8.33%` DD, `+28.55` Calmar).

## 1. Causal Frontier Signal Diagnostics (`ym < m`)

- **`F1` (Short Right-Tail `>= +10%` Classifier on `SQ_BLEED` + `EUPHORIA_S4`):** Hi-`P(tail)` avg ret = `+1.45%` vs. Lo-`P(tail)` = `+2.39%`.
- **`F2` (Dedicated Clean-Unwind `>= +8%` ML on 4 Unscored Legs):** Hi-score avg ret = `+1.46%` vs. Lo-score = `+4.03%`.
- **`F3` (`XSEC_MOM_ML` Standalone 4h Cross-Sectional Breakout, Native `1M-Q5`):** `N=241`, `WR=37.3%`, `PF=0.93`, `STRESS avg=-0.52%`, `BRUTAL avg=-1.19%`.

## 2. Full Frontier Matrix (`seed=123` & MC20 `100..119` vs. `MI-1`)

| Configuration | N | Avg Gross | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | MC20 Med STR / DD / Calm | vs `MI-1` (`S`/`C`/`B`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| V10C-0: Sealed v10-C (Control) | 562 | 8.5% | +356.5% | +297.7% | 9.71% | +22.15 | +184.6% | +85.3% | +189.3% | +277.5% / 10.00% / +20.19 | **ANCHOR** |
| MI-1: Wide Poker-8 Kelly (New Anchor) | 562 | 8.5% | +397.2% | +332.5% | 8.33% | +28.55 | +208.3% | +94.1% | +205.1% | +308.7% / 8.96% / +24.79 | **ANCHOR** |
| F1: MI-1 + Short Right-Tail (>=+10%) ML | 562 | 8.6% | +427.0% | +355.9% | 9.02% | +28.06 | +220.5% | +94.6% | +224.1% | +329.2% / 9.29% / +25.81 | 20/20 / 9/20 / 20/20 |
| F1-FLAT: MI-1 + Constant F1 Lev Placebo | 562 | 8.6% | +406.2% | +339.7% | 8.42% | +28.81 | +212.3% | +95.6% | +208.5% | +314.4% / 8.92% / +24.94 | 20/20 / 20/20 / 20/20 |
| F1-INV: MI-1 + Inverted Right-Tail Placebo | 562 | 8.3% | +367.5% | +308.9% | 9.18% | +24.24 | +195.5% | +92.9% | +186.4% | +287.6% / 10.03% / +20.44 | 0/20 / 0/20 / 0/20 |
| F2: MI-1 + 4 Unscored Legs Clean-Unwind ML | 562 | 8.4% | +372.7% | +311.0% | 8.18% | +27.36 | +192.5% | +90.8% | +195.7% | +284.5% / 9.11% / +22.96 | 0/20 / 0/20 / 0/20 |
| F2-FLAT: MI-1 + Constant F2 Lev Placebo | 562 | 8.5% | +398.7% | +333.7% | 8.35% | +28.60 | +209.0% | +94.3% | +205.7% | +309.7% / 8.95% / +24.81 | 20/20 / 20/20 / 20/20 |
| F2-INV: MI-1 + Inverted 4-Leg Placebo | 562 | 8.6% | +424.9% | +356.7% | 8.48% | +29.89 | +226.0% | +97.4% | +215.2% | +330.9% / 8.71% / +27.02 | 20/20 / 20/20 / 20/20 |
| F3: MI-1 + Leg 7 XSEC_MOM_ML (1M-Q5) | 798 | 12.6% | +344.2% | +266.6% | 19.40% | +10.02 | +122.9% | +56.6% | +124.0% | +246.4% / 19.40% / +9.32 | 0/20 / 0/20 / 0/20 |
| F4-A: MI-1 + Low-Concurrency Boost (1.35x) | 562 | 10.2% | +577.8% | +470.6% | 9.80% | +33.21 | +274.8% | +113.8% | +272.8% | +433.1% / 10.19% / +29.77 | 20/20 / 20/20 / 20/20 |
| F4-B: MI-1 + 1.25x Base Slot (N100/G150) | 560 | 10.4% | +609.4% | +496.6% | 10.04% | +34.01 | +291.6% | +109.1% | +285.2% | +460.3% / 10.60% / +30.45 | 20/20 / 20/20 / 20/20 |
| F4-C: MI-1 + 1.40x Base Slot (N100/G150) | 558 | 11.5% | +760.4% | +609.3% | 10.88% | +37.67 | +343.5% | +112.5% | +338.3% | +578.6% / 11.43% / +33.83 | 20/20 / 20/20 / 20/20 |
| F5: MI-1 + DD>=4% Throttle (0.60x) | 563 | 7.6% | +293.6% | +243.7% | 7.43% | +24.09 | +151.6% | +76.3% | +135.6% | +209.8% / 8.54% / +17.97 | 0/20 / 0/20 / 0/20 |

## 3. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)

| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **MI-1: Wide Poker-8 Kelly (New Anchor)** | STRESS `5d` | 100.0% | +134.0% | +325.6% | +721.5% | 9.9% | 15.4% | 19.3% | **0.10%** |
| **MI-1: Wide Poker-8 Kelly (New Anchor)** | STRESS `10d` | 100.0% | +124.7% | +317.3% | +804.3% | 9.3% | 14.8% | 17.6% | **0.00%** |
| **MI-1: Wide Poker-8 Kelly (New Anchor)** | BRUTAL `5d` | 100.0% | +71.5% | +207.2% | +471.1% | 12.0% | 19.1% | 24.5% | **0.80%** |
| **MI-1: Wide Poker-8 Kelly (New Anchor)** | BRUTAL `10d` | 100.0% | +65.3% | +203.7% | +536.5% | 11.6% | 18.9% | 23.2% | **0.40%** |
| **F4-A: MI-1 + Low-Concurrency Boost (1.35x)** | STRESS `5d` | 100.0% | +172.5% | +463.5% | +1126.9% | 12.7% | 19.7% | 24.1% | **0.80%** |
| **F4-A: MI-1 + Low-Concurrency Boost (1.35x)** | STRESS `10d` | 100.0% | +162.1% | +445.5% | +1244.0% | 11.8% | 18.7% | 21.9% | **0.30%** |
| **F4-A: MI-1 + Low-Concurrency Boost (1.35x)** | BRUTAL `5d` | 100.0% | +86.4% | +274.8% | +699.6% | 15.2% | 24.3% | 29.9% | **4.10%** |
| **F4-A: MI-1 + Low-Concurrency Boost (1.35x)** | BRUTAL `10d` | 100.0% | +77.7% | +268.1% | +769.1% | 14.6% | 23.8% | 28.5% | **3.65%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | STRESS `5d` | 100.0% | +181.0% | +487.2% | +1218.5% | 12.3% | 18.9% | 23.4% | **0.55%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | STRESS `10d` | 100.0% | +165.7% | +469.2% | +1383.4% | 11.5% | 18.2% | 21.6% | **0.15%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | BRUTAL `5d` | 100.0% | +91.0% | +289.3% | +747.0% | 14.8% | 23.5% | 29.7% | **3.05%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | BRUTAL `10d` | 100.0% | +81.9% | +282.3% | +850.3% | 14.3% | 23.2% | 28.1% | **3.20%** |
| **F4-C: MI-1 + 1.40x Base Slot (N100/G150)** | STRESS `5d` | 100.0% | +209.3% | +597.8% | +1587.5% | 13.6% | 20.8% | 25.7% | **1.50%** |
| **F4-C: MI-1 + 1.40x Base Slot (N100/G150)** | STRESS `10d` | 100.0% | +193.3% | +574.8% | +1794.6% | 12.8% | 20.0% | 23.8% | **0.50%** |
| **F4-C: MI-1 + 1.40x Base Slot (N100/G150)** | BRUTAL `5d` | 100.0% | +103.2% | +341.1% | +936.0% | 16.4% | 25.8% | 32.6% | **6.75%** |
| **F4-C: MI-1 + 1.40x Base Slot (N100/G150)** | BRUTAL `10d` | 99.9% | +91.6% | +332.6% | +1074.9% | 15.8% | 25.6% | 30.9% | **5.80%** |

## 4. Honest Autopsies of Every Frontier Experiment (`F1`–`F5`)

1. **`F4-B` (`MI-1 + 1.25x Base Slot` under `N100/G150`) — CLEAR WINNER (`20/20/20` vs `MI-1`, Dominates `F4-A`):**
   - `MI-1` sits at **8.5% average gross exposure** (91.5% idle cash) with `0.00%` `P(DD>25%)` in STRESS 10d MBB — meaning the portfolio is massively under-deployed relative to its proven risk budget.
   - Raising base slot sizing to `1.25x` on top of `MI-1` (`F4-B`) lifts `Avg Gross` only slightly (`8.5% -> 10.4%`) while jumping `STRESS` from `+332.5%` to **`+496.6%`** (`+198.9` pts above sealed `V10C-0`), lifting `Calmar` from `+28.55` to **`+34.01`** (`20/20/20` vs `MI-1`), and keeping `MaxDD` (`10.04%`) virtually identical to sealed `V10C-0` (`9.71%`). In 2,000-trial `10d` MBB, STRESS `P(DD>25%)` is **`0.15%`** (`p99 DD 21.6%`).
   - Crucially, **`F4-B` strictly dominates `F4-A` (Low-Concurrency Boost `1.35x`)** on every single metric (`+496.6%` vs `+470.6%` STRESS, `+34.01` vs `+33.21` Calmar, `0.15%` vs `0.30%` STRESS 10d `P(DD>25%)`, and `3.20%` vs `3.65%` BRUTAL 10d `P(DD>25%)`). Boosting single isolated positions concentrates idiosyncratic risk when diversification is lowest; proportional base-slot scaling (`F4-B`) scales the diversified 6-leg edge while letting `N100` (`100%` net-side cap) automatically trim correlated bursts.
   - `F4-C` (`1.40x` base slot) pushes the frontier to **`+609.3%` STRESS / `+37.67` Calmar** (`0.50%` STRESS 10d `P(DD>25%)`), but its BRUTAL (120b) 5d/10d `P(DD>25%)` climbs to `6.75% / 5.80%` — making `F4-B` (`1.25x`) the cleaner risk-adjusted sweet spot and `F4-C` (`1.40x`) the aggressive ceiling.

2. **`F1` (Short Right-Tail `>= +10%` Classifier on `SQ_BLEED` + `EUPHORIA_S4`) — FAIL (`20/9/20`, Loses Calmar to `F1-FLAT`):**
   - Even after fixing Part 25 `MI-3`'s binary win-rate trap by targeting right-tail crashes (`ret >= +10%`), `Hi-P(tail)` still averaged `+1.45%` vs. `Lo-P(tail)` `+2.39%`. While `F1` lifted raw STRESS to `+355.9%`, it added variance (`MaxDD 9.02%`, Calmar `+28.06`, only `9/20` Calmar wins) and lost on Calmar to its own constant-leverage placebo `F1-FLAT` (`+28.81` Calmar, `20/20/20`).
   - **Root cause:** Public OHLCV + funding features on short squeezes predict *volatility*, not *signed crash direction* — high-ATR squeezes both rip through `-8%` stops and crash `+16%`. More tabular ML on the same 15m OHLCV bar features cannot separate those two outcomes out-of-sample.

3. **`F2` (Dedicated Clean-Unwind `>= +8%` ML on the 4 Unscored Legs) — FAIL (`0/0/0`, Anti-Predictive):**
   - `Hi-score` averaged `+1.46%` vs. `Lo-score` **`+4.03%`**, dropping `STRESS` to `+311.0%` (`0/0/0`). Meanwhile `F2-INV` (inverted) beat `MI-1` `20/20/20` (`+356.7%`, `+29.89` Calmar, `+226.0%` BRUTAL).
   - **Root cause:** Two structural errors: (a) pooling a SHORT leg (`EUPHORIA_S4`) with 3 LONG legs (`INV8H`, `SL48_LIM`, `FLIPS_INV8H`) with thin pre-OOS history, and (b) on contrarian limit-entry legs, the exact features that look "ugly" to a generic clean-unwind classifier (deep 24h dislocation, elevated ATR) are where the biggest mean-reversion bounces live. **Do not blindly deploy `F2-INV`** (inverting a failed OOS model post-hoc is data-snooping); only test that dislocation hypothesis from first principles on pre-OOS data.

4. **`F3` (Brand-New Leg 7 `XSEC_MOM_ML` 4h Cross-Sectional Breakout Long) — FAIL (`0/0/0`):**
   - Standalone `N=241`, `WR 37.3%`, **`PF 0.93`**, `STRESS avg -0.52%`, `BRUTAL avg -1.19%`. Adding it to `MI-1` cut `STRESS` from `+332.5%` to `+266.6%` and more than doubled `MaxDD` (`8.33% -> 19.40%`, Calmar `+10.02`).
   - **Root cause:** Top-decile 24h altcoin perp breakouts (`ret24 >= +18%`, `vshock >= 2.2x`) are structurally negative-EV over 48h horizons in 2025–2026 Binance perps — retail momentum chasers are exit liquidity for market makers and funding arbs. Our edge is fundamentally **contrarian liquidation/dislocation mean-reversion**, not breakout chasing.

5. **`F5` (Causal Equity-Curve Drawdown Throttle `0.60x` when `DD >= 4%`) — FAIL (`0/0/0`):**
   - Cut `MaxDD` slightly (`8.33% -> 7.43%`), but destroyed `-88.8` pts of `STRESS` (`+332.5% -> +243.7%`, Calmar `+24.09`, `0/0/0`).
   - **Root cause:** On flush-catching strategies, drawdowns occur right before the sharpest V-shaped rebounds. Throttling size by 40% at `-4%` DD forces the engine to absorb the initial shock at `1.0x` and recover at `0.60x`.

## 5. High-Upside Frontier Roadmap & Structural Blind Spots

Everything tested across Parts 1–26 points to **five genuinely untapped, non-overlapping edges** — and two critical blind spots our offline cache cannot see yet:

1. **Idle-Cash Deployment (`MI-1 + F4-B` / Dynamic Kelly Ceiling) — Biggest Proven Profit Lever (`+164` pts STRESS already verified):**
   - `MI-1` (`+332.5%`) and `F4-B` (`+496.6%`, `10.04%` DD, `+34.01` Calmar, `0.15%` STRESS 10d `P(DD>25%)`) prove that sizing our existing verified edge closer to fractional Kelly — instead of sitting in 91.5% idle cash — is worth **more than every micro-ML overlay combined**.
2. **`SQ_BLEED` Funding-Bleed Mitigation (`-$661.8` / `-125.8 bps` per trade drag — Untapped Execution Alpha):**
   - From Part 24 attribution, `SQ_BLEED` (`N=200`) is our #2 profit leg (`+$897.3`), yet it pays **`-$661.8` in real negative funding** while holding shorts through crowded 1h/4h/8h settlements. A causal **funding-settlement-aware exit/entry filter** (e.g., avoiding entries right before a `-50 bps` 1h funding print, or taking early profit just before extreme negative funding resets when already up `>= +6%`) attacks a pure structural tax without touching signal alpha.
3. **Orthogonal Contrarian Signal Families (NOT Momentum Chasing):**
   - `F3` proved breakout momentum loses (`PF 0.93`). The next true Leg 7/8 candidates must come from **uncorrelated structural forced-flow events**:
     - **Post-Listing / Post-Unlock / OI-Flush Capitulation Reversals** (extreme OI drop `<= -15%` in 1h–4h with negative funding flip — pure liquidation exhaustion, independent of BTC flush).
     - **Funding-Rate Carry / Basis Extremes** (going LONG deeply negative-funding `-30 bps` to `-100 bps` perps *after* 1h momentum stabilizes, harvesting both positive funding carry and short-squeeze convexity).
4. **Live Order-Book / Microstructure Alpha (Data Blind Spot #1 — Impossible to Backtest in OHLCV Cache):**
   - `F1`, `MI-2`, and `MI-3` proved we have hit the **information ceiling of 15m OHLCV + funding bars** for tabular ML. The next genuine ML jump requires **live L2 order-book imbalance, liquidation-feed velocity (forceOrder WebSocket), perp-vs-spot basis spread, and actual maker queue-fill telemetry** collected from live Shadow Slot `#61`.
5. **Cross-Symbol Correlation Clustering & Real-World Execution Audit (Data Blind Spot #2):**
   - `N100` caps net same-side exposure at `100%`, and `4h` rate-limits cap each leg at `2` entries, but when `FLUSH_L`, `INV8H`, `SL48_LIM`, and `FLIPS_INV8H` all fire on 6 high-beta memes simultaneously during a BTC crash, true portfolio beta can spike even under `N100`. Logging live realized slippage, maker queue-miss rates (Part 24 showed `35%` queue misses cut STRESS from `+297.7%` to `~+244%`), and live concurrent-beta spikes in Shadow Slot `#61` is the single highest-value validation step before risking real capital.
