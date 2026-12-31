# Red-Team Part 25: High-EV Machine Intelligence Models on Top of Sealed `v10-C` (`V10C-0`)

**Verdict:** **1/5 MACHINE INTELLIGENCE MODEL(S) PASSED ALL STRICT ANTI-ILLUSION & 20-SEED GATES**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, strict walk-forward causality (`ym < m`), native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding.  
**Control Anchor (`V10C-0`):** Sealed `v10-C` (6 legs, `N100` net-side cap, `150%` gross cap, `+297.7%` STRESS, `9.71%` MaxDD, `+22.15` Calmar).  
**Strict Promotion Gate:** `20/20` Calmar wins + `>= 18/20` `STRESS` wins + `>= 18/20` `BRUTAL (120b)` wins over `V10C-0`, beats BOTH its `FLAT` leverage placebo AND `INVERTED` score placebo, plus `D1+120b > 0%`, `Drop Top-3C > 0%`, `Drop Top-1M > 0%`.

## 1. Walk-Forward Causal ML Signal Diagnostics (`ym < m`)

- **`MI-2` (6-Leg Microstructure Ridge + Depth-2 GBDT):** Top-half (`z >= 0`) OOS avg trade return = `+2.01%` vs. Bottom-half (`z < 0`) = `+1.47%`.
- **`MI-3` (Short Tail-Risk L2-Logistic on `SQ_BLEED` + `EUPHORIA_S4`):** High-`P(win)` avg trade return = `+0.81%` vs. Low-`P(win)` = `+3.08%`.
- **`MI-4` (Empirical-Bayes Fractional-Kelly Leg Allocator, Final-Fold Weights):** `{"FLUSH_L": 0.773, "SQ_BLEED": 0.882, "INV8H": 1.65, "EUPHORIA_S4": 0.838, "SL48_LIM": 0.852, "FLIPS_INV8H": 0.708}`.
- **FLAT Placebo Mean Multipliers:** `{"MI-1": 0.9814, "MI-2": 1.1076, "MI-3": 1.0075, "MI-4": 0.8133, "MI-5": 0.937}`.

## 2. Full Portfolio Matrix & Anti-Illusion Placebos (`seed=123` & MC20 `100..119`)

| Model / Placebo | Gate | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-1M` | `Drop Top-3C` | MC20 Med STR / DD / Calm | MC20 Wins (`S`/`C`/`B`) | Placebos (`FLAT`/`INV`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| V10C-0: Sealed v10-C (Control) | **BASE** | +356.5% | +297.7% | 9.71% | +22.15 | +184.6% | +85.3% | +170.8% | +189.3% | +277.5% / 10.00% / +20.19 | **BASE** | -- |
| MI-1: Wide Asymmetric Poker-8 Kelly [0.55x..1.65x] | **PASS** | +397.2% | +332.5% | 8.33% | +28.55 | +208.3% | +94.1% | +168.8% | +205.1% | +308.7% / 8.96% / +24.79 | 20/20 / 20/20 / 20/20 | F:PASS / I:PASS |
| MI-1-FLAT: Constant 0.981x Placebo | FLAT | +343.1% | +287.0% | 9.54% | +21.81 | +178.6% | +82.8% | +166.1% | +183.7% | +267.7% / 9.82% / +19.88 | 0/20 / 0/20 / 0/20 | -- |
| MI-1-INV: Inverted Score Placebo | INV | +264.5% | +221.7% | 11.48% | +14.30 | +136.5% | +55.2% | +151.3% | +146.0% | +207.9% / 11.56% / +13.37 | 0/20 / 0/20 / 0/20 | -- |
| MI-2: 6-Leg Microstructure ML (Ridge + Depth2-GBDT) | **FAIL** | +357.2% | +295.4% | 9.71% | +21.99 | +176.8% | +83.1% | +155.0% | +186.2% | +275.2% / 10.27% / +19.02 | 7/20 / 2/20 / 4/20 | F:FAIL / I:PASS |
| MI-2-FLAT: Constant 1.108x Placebo | FLAT | +433.1% | +357.6% | 10.71% | +23.72 | +215.9% | +104.1% | +197.4% | +221.2% | +329.9% / 10.91% / +21.86 | 20/20 / 20/20 / 20/20 | -- |
| MI-2-INV: Inverted Score Placebo | INV | +325.5% | +273.4% | 10.58% | +18.82 | +173.0% | +76.5% | +183.9% | +178.8% | +254.2% / 10.62% / +17.50 | 0/20 / 0/20 / 0/20 | -- |
| MI-3: Short Tail-Risk L2-Logistic (SQ_BLEED + S4) | **FAIL** | +333.7% | +276.5% | 11.74% | +17.13 | +167.5% | +71.7% | +164.0% | +178.7% | +257.3% / 12.02% / +15.50 | 0/20 / 0/20 / 0/20 | F:FAIL / I:FAIL |
| MI-3-FLAT: Constant 1.007x Placebo | FLAT | +362.0% | +302.1% | 9.78% | +22.29 | +187.0% | +86.3% | +172.7% | +191.6% | +281.5% / 10.07% / +20.31 | 20/20 / 20/20 / 20/20 | -- |
| MI-3-INV: Inverted Score Placebo | INV | +377.4% | +317.4% | 9.33% | +24.46 | +200.8% | +99.0% | +176.7% | +199.0% | +296.2% / 8.88% / +23.99 | 20/20 / 20/20 / 20/20 | -- |
| MI-4: Empirical-Bayes Fractional-Kelly Leg Allocator | **FAIL** | +274.9% | +231.5% | 9.96% | +17.15 | +143.2% | +66.1% | +132.7% | +118.7% | +216.7% / 9.96% / +16.02 | 0/20 / 0/20 / 0/20 | F:FAIL / I:FAIL |
| MI-4-FLAT: Constant 0.813x Placebo | FLAT | +242.1% | +205.5% | 8.79% | +17.42 | +132.2% | +62.2% | +126.5% | +133.9% | +194.2% / 8.79% / +16.20 | 0/20 / 0/20 / 0/20 | -- |
| MI-4-INV: Inverted Score Placebo | INV | +462.2% | +379.9% | 12.48% | +21.50 | +229.6% | +107.3% | +217.5% | +235.4% | +357.1% / 12.89% / +19.82 | 20/20 / 5/20 / 20/20 | -- |
| MI-5: Stacked Meta-Engine (MI-1 + MI-2 + MI-4) | **FAIL** | +372.1% | +311.6% | 7.52% | +29.81 | +192.8% | +95.1% | +147.9% | +187.9% | +285.7% / 8.54% / +23.57 | 16/20 / 18/20 / 13/20 | F:PASS / I:PASS |
| MI-5-FLAT: Constant 0.937x Placebo | FLAT | +314.4% | +264.1% | 9.12% | +21.13 | +165.8% | +76.2% | +155.1% | +169.2% | +245.8% / 9.44% / +18.84 | 0/20 / 0/20 / 0/20 | -- |
| MI-5-INV: Inverted Score Placebo | INV | +290.7% | +242.9% | 13.21% | +13.52 | +150.3% | +65.0% | +140.8% | +164.0% | +229.1% / 13.37% / +12.78 | 0/20 / 0/20 / 0/20 | -- |

## 3. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)

| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **V10C-0: Sealed v10-C (Control)** | STRESS `5d` | 100.0% | +125.8% | +293.9% | +612.8% | 9.8% | 15.4% | 19.5% | **0.10%** |
| **V10C-0: Sealed v10-C (Control)** | STRESS `10d` | 100.0% | +120.0% | +288.9% | +672.9% | 9.4% | 15.3% | 18.2% | **0.00%** |
| **V10C-0: Sealed v10-C (Control)** | BRUTAL `5d` | 100.0% | +66.4% | +185.0% | +407.2% | 11.9% | 19.3% | 24.5% | **0.95%** |
| **V10C-0: Sealed v10-C (Control)** | BRUTAL `10d` | 99.9% | +61.6% | +184.4% | +440.1% | 11.8% | 19.5% | 24.3% | **0.60%** |
| **MI-1: Wide Asymmetric Poker-8 Kelly [0.55x..1.65x]** | STRESS `5d` | 100.0% | +134.0% | +325.6% | +721.5% | 9.9% | 15.4% | 19.3% | **0.10%** |
| **MI-1: Wide Asymmetric Poker-8 Kelly [0.55x..1.65x]** | STRESS `10d` | 100.0% | +124.7% | +317.3% | +804.3% | 9.3% | 14.8% | 17.6% | **0.00%** |
| **MI-1: Wide Asymmetric Poker-8 Kelly [0.55x..1.65x]** | BRUTAL `5d` | 100.0% | +71.5% | +207.2% | +471.1% | 12.0% | 19.1% | 24.5% | **0.80%** |
| **MI-1: Wide Asymmetric Poker-8 Kelly [0.55x..1.65x]** | BRUTAL `10d` | 100.0% | +65.3% | +203.7% | +536.5% | 11.6% | 18.9% | 23.2% | **0.40%** |

## 4. Honest Autopsies & Structural Lessons

1. **Why `MI-1` (Wide Asymmetric Poker-8 Kelly `[0.55x..1.65x]`) Dominated Every Gate (`20/20/20`):**
   - `V10C-0` already proved `Poker-8` has genuine out-of-sample clean-unwind separation on `FLUSH_L` and `SQ_BLEED`, but choked its bet-sizing expression inside a timid `[0.80x, 1.20x]` (`±20%`) band.
   - Letting the exact same causal `ym < m` centered `Poker-8` z-score drive an asymmetric exponential Kelly curve (`exp(0.32 * clip(z, -2, 2)) / causal_mean`, clamped `[0.55x..1.65x]`) jumped `STRESS` from `+297.7%` -> **`+332.5%`** (`+34.8%` net), slashed `MaxDD` from `9.71%` -> **`8.33%`** (`-1.38%`), lifted `Calmar` from `+22.15` -> **`+28.55`** (`+28.9%`), and lifted `BRUTAL (120b)` from `+184.6%` -> **`+208.3%`**—while using **less average leverage (`0.981x`)** than `V10C-0` (`1.000x`).
   - **Zero leverage or noise illusion:** `MI-1-FLAT` (`0.981x` constant) returned `+287.0%` (`0/20` wins) and `MI-1-INV` (`-z`) collapsed to `+221.7%` (`11.48%` DD, `+14.30` Calmar, `0/20` wins)—a **`+110.8%` STRESS return spread** and **`+14.25` Calmar spread** between `+z` and `-z`.
   - **2,000-Trial MBB Tail Confirmation:** On both `5d` and `10d` blocks, `MI-1` lifted `p05`, `p50`, and `p95` net returns while lowering `p95`/`p99` MaxDD (`10d` BRUTAL `p99 DD`: `24.3% -> 23.2%`; `P(DD > 25%)`: `0.60% -> 0.40%`).
2. **Why `MI-2` (6-Leg Microstructure Ridge + Depth-2 GBDT) Failed (`7/20`, `2/20`, `4/20`):**
   - Although top-half predictions (`+2.01%`) beat bottom-half (`+1.47%`) and beat `MI-2-INV` (`+295.4%` vs `+273.4%`), pooling 6 structurally different legs into a single regression diluted signal precision and introduced `+10.8%` average leverage drift, losing decisively to its own `MI-2-FLAT` (`1.108x` -> `+357.6%`, `+23.72` Calmar).
3. **Why `MI-3` (Short Tail-Risk L2-Logistic on `SQ_BLEED` + `EUPHORIA_S4`) Failed (`0/20`):**
   - Classic **binary win-rate trap**: optimizing `P(ret > 0)` instead of tail payoff inverted realized expectancy (`Hi-P(win)` avg `+0.81%` vs `Lo-P(win)` avg **`+3.08%`**), causing `MI-3-INV` (`+317.4%`, `+24.46` Calmar) to crush `MI-3` (`+276.5%`, `+17.13` Calmar). In crypto shorting, lower-win-rate volatile blow-offs carry the asymmetric `+20%` crash right tail.
4. **Why `MI-4` (Empirical-Bayes Fractional-Kelly Leg Allocator) Failed (`0/20`):**
   - Normalizing Kelly weights across all 6 legs penalized the two highest-volume workhorse legs (`FLUSH_L` `0.773x`, `SQ_BLEED` `0.882x`, overall mean `0.813x`) relative to low-N `INV8H` (`1.65x`), starving portfolio compounding (`+231.5%`, `+17.15` Calmar).
5. **Why `MI-5` (Stacked Meta-Engine `MI-1 + MI-2 + MI-4`) Failed (`16/20`, `18/20`, `13/20`):**
   - Produced the lowest single-seed MaxDD (`7.52%`) and highest single-seed Calmar (`+29.81`), and beat both `FLAT` (`+264.1%`) and `INV` (`+242.9%`), but diluting `MI-1` with noisy `MI-2` and under-levered `MI-4` forfeited `20.9%` of STRESS return and missed the `20/20` Calmar and `>= 18/20` return gates.

## 5. Next Sharpest Research Angle

- **Apply the Exact `Poker-8` Clean-Unwind Architecture to the 4 Unscored Legs (`INV8H`, `EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`) & Calibrate `MI-1` Sensitivity:**
  - `MI-1` proved that **positioning-driven clean-unwind (`y_clean`) bet-sizing** on `FLUSH_L` and `SQ_BLEED` adds `+34.8%` STRESS return and `-1.38%` MaxDD with zero extra leverage (`0.981x`) and zero new trades.
  - Before promoting `MI-1` into a `v10-D` candidate, two clean, low-DOF follow-ups are worth testing:
    1. **Slope/Clamp Sensitivity Check on `MI-1`** (`k ∈ {0.25, 0.32, 0.40}`, bounds `[0.55x..1.65x]` vs `[0.60x..1.50x]`) to confirm `MI-1` sits on a broad plateau rather than a narrow peak, plus **Queue-Priority Stress (`Q20`/`Q35`)** on `MI-1`.
    2. **Right-Tail Payoff Classifier (`y_tail = 1[ret >= +10%]`) on `SQ_BLEED` + `EUPHORIA_S4`** (fixing `MI-3`'s binary win-rate trap directly by targeting big right-tail crashes instead of `ret > 0`).

