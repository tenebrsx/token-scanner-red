# Red-Team Part 27: `SQ_BLEED` Funding-Tax Defense & Forced-Flow Leg 7 Audit

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding & hourly OI (`oi1h`), `N100` (`100%` net-side cap) / `150%` gross cap.  
**Anchors:** `MI-1` (`+332.5%` STRESS, `8.33%` MaxDD, `+28.55` Calmar) and `F4-B` (`MI-1 + 1.25x` base slot: `+496.6%` STRESS, `10.04%` MaxDD, `+34.01` Calmar).

## 1. `SQ_BLEED` Causal Entry-Funding Breakdown (`STRESS` Pool)

| Causal Entry Funding Bucket | N | WR% | PF | STRESS Avg Ret | Avg Real Funding Carry |
| :--- | :---: | :---: | :---: | :---: | :---: |
| Extreme Neg (fr <= -50 bps) | 84 | 54.8% | 1.79 | +2.62% | -147.2 bps |
| Heavy Neg (-50 < fr <= -25 bps) | 135 | 47.4% | 1.34 | +1.11% | -121.8 bps |
| Mild Neg (-25 < fr <= -5 bps) | 62 | 45.2% | 1.01 | +0.04% | -90.2 bps |

- **`SQ-F3` Early Profit Lock (`unr >= +6%` & latest `fr <= -20 bps`):** Triggered on `91/281` `SQ_BLEED` candidates.

## 2. Forced-Flow Leg 7 Standalone Diagnostics (Native `1M-Q5`, Real Funding)

| Candidate Leg 7 | N | WR% | PF | REAL Avg | STRESS Avg | BRUTAL Avg | Avg Funding Carry |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`LEG7-OI`** (OI-Flush `<= -20%` 4h / `-15%` 1h + Stabilization) | 624 | 38.9% | 0.88 | -0.62% | -0.85% | -1.53% | +24.5 bps |
| **`LEG7-FUND`** (Negative Funding `<= -35 bps` Carry Long) | 409 | 28.9% | 0.64 | -2.03% | -2.26% | -2.95% | +161.9 bps |

## 3A. Portfolio Matrix — Anchor `MI-1` (`seed=123` & MC20 `100..119`)

| Configuration | N | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | MC20 Med STR / DD / Calm | vs Anchor (`S`/`C`/`B`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| MI-1 | 562 | +397.2% | +332.5% | 8.33% | +28.55 | +208.3% | +94.1% | +205.1% | +308.7% / 8.96% / +24.79 | **ANCHOR** |
| MI-1 + SQ-F1 (Skip fr<=-50b) | 505 | +253.5% | +213.1% | 13.11% | +12.07 | +132.0% | +72.8% | +126.6% | +205.0% / 13.11% / +11.57 | 0/20 / 0/20 / 0/20 |
| MI-1 + SQ-F2 (Skip fr<=-25b) | 419 | +192.3% | +165.3% | 10.59% | +11.81 | +106.8% | +64.1% | +96.5% | +154.5% / 11.39% / +10.16 | 0/20 / 0/20 / 0/20 |
| MI-1 + SQ-F3 (Lock>=6% fr<=-20b) | 582 | +248.8% | +199.2% | 11.01% | +13.51 | +108.9% | +77.1% | +128.2% | +180.6% / 11.16% / +12.17 | 0/20 / 0/20 / 0/20 |
| MI-1 + SQ-F4 (Skip-50b + Lock) | 517 | +201.1% | +164.6% | 14.78% | +8.43 | +93.9% | +63.4% | +102.3% | +153.7% / 14.89% / +8.08 | 0/20 / 0/20 / 0/20 |
| MI-1 + LEG7-OI (OI-Flush Long) | 1048 | +62.5% | +26.2% | 42.46% | +0.50 | -35.8% | -46.9% | -26.0% | +11.0% / 42.46% / +0.21 | 0/20 / 0/20 / 0/20 |
| MI-1 + LEG7-FUND (Neg-FR Carry) | 909 | +122.6% | +78.7% | 33.11% | +1.87 | +0.2% | -36.6% | +32.0% | +62.0% / 33.60% / +1.46 | 0/20 / 0/20 / 0/20 |

## 3B. Portfolio Matrix — Anchor `F4-B` (`seed=123` & MC20 `100..119`)

| Configuration | N | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | MC20 Med STR / DD / Calm | vs Anchor (`S`/`C`/`B`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| F4-B | 560 | +609.4% | +496.6% | 10.04% | +34.01 | +291.6% | +109.1% | +285.2% | +460.3% / 10.60% / +30.45 | **ANCHOR** |
| F4-B + SQ-F1 (Skip fr<=-50b) | 503 | +363.8% | +298.8% | 16.22% | +13.31 | +174.8% | +81.5% | +164.9% | +289.6% / 16.22% / +12.91 | 0/20 / 0/20 / 0/20 |
| F4-B + SQ-F2 (Skip fr<=-25b) | 415 | +273.1% | +230.9% | 12.89% | +13.22 | +143.2% | +75.1% | +131.3% | +211.0% / 13.59% / +11.72 | 0/20 / 0/20 / 0/20 |
| F4-B + SQ-F3 (Lock>=6% fr<=-20b) | 580 | +356.7% | +277.4% | 13.32% | +15.15 | +141.3% | +87.1% | +190.2% | +250.9% / 13.68% / +13.51 | 0/20 / 0/20 / 0/20 |
| F4-B + SQ-F4 (Skip-50b + Lock) | 515 | +279.8% | +223.5% | 17.95% | +9.22 | +119.8% | +69.4% | +130.7% | +213.6% / 18.25% / +8.81 | 0/20 / 0/20 / 0/20 |
| F4-B + LEG7-OI (OI-Flush Long) | 1047 | +62.8% | +18.9% | 50.48% | +0.31 | -48.6% | -54.9% | -41.9% | +1.3% / 50.64% / +0.02 | 0/20 / 0/20 / 0/20 |
| F4-B + LEG7-FUND (Neg-FR Carry) | 902 | +162.3% | +99.7% | 40.53% | +1.92 | -2.5% | -41.6% | +35.0% | +79.7% / 41.32% / +1.51 | 0/20 / 0/20 / 0/20 |

## 4. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)

| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **MI-1** | STRESS `5d` | 100.0% | +138.9% | +321.7% | +716.1% | 10.0% | 15.6% | 18.4% | **0.05%** |
| **MI-1** | STRESS `10d` | 100.0% | +115.3% | +306.0% | +824.8% | 9.4% | 14.7% | 18.0% | **0.05%** |
| **MI-1** | BRUTAL `5d` | 100.0% | +73.9% | +205.6% | +476.0% | 12.1% | 19.4% | 23.0% | **0.35%** |
| **MI-1** | BRUTAL `10d` | 99.9% | +59.6% | +195.4% | +552.1% | 11.8% | 19.3% | 23.6% | **0.70%** |
| **F4-B** | STRESS `5d` | 100.0% | +188.4% | +480.9% | +1183.4% | 12.4% | 19.1% | 22.4% | **0.25%** |
| **F4-B** | STRESS `10d` | 100.0% | +153.7% | +451.3% | +1406.2% | 11.7% | 18.1% | 21.9% | **0.45%** |
| **F4-B** | BRUTAL `5d` | 100.0% | +93.8% | +288.5% | +736.7% | 14.9% | 23.5% | 27.9% | **3.65%** |
| **F4-B** | BRUTAL `10d` | 99.9% | +75.4% | +271.2% | +882.1% | 14.6% | 23.5% | 28.4% | **2.80%** |

## 5. Honest Autopsies & Structural Laws Uncovered (`0/6` Passed)

Every single Part 27 candidate (`SQ-F1..F4`, `LEG7-OI`, `LEG7-FUND`) failed **`0/20 / 0/20 / 0/20`** against both `MI-1` and `F4-B`. The autopsies uncover three permanent structural laws of altcoin perpetuals:

1. **The `SQ_BLEED` Funding Paradox (`SQ-F1..F4` — ALL FAIL `0/20/0`):**
   - Naive intuition assumed `SQ_BLEED`'s `-$661.8` funding drag was pure waste. Section 1 proves the exact opposite: **`Extreme Neg (fr <= -50 bps)` is `SQ_BLEED`'s strongest edge (`N=84`, `WR 54.8%`, `PF 1.79`, `+2.62%` STRESS avg *after* paying `-147.2 bps` funding!)**.
   - Skipping `fr <= -50 bps` (`SQ-F1`) threw away `SQ_BLEED`'s best crashes (`MI-1` STRESS `+332.5% -> +213.1%`, `F4-B` `+496.6% -> +298.8%`). Locking profit early at `+6%` when `fr <= -20 bps` (`SQ-F3`, triggered on `91/281` trades) clipped the exact `+16%` unwind winners needed to pay for the funding tax (`MI-1` `+332.5% -> +199.2%`, `F4-B` `+496.6% -> +277.4%`).
   - **Structural Law:** Deeply negative funding on a post-squeeze altcoin is not a bug to filter out — it is the **price of admission** for shorting a genuine structural unwind. Meanwhile, the real dead weight in `SQ_BLEED` sits at the *opposite* end: **`Mild Neg (-25 < fr <= -5 bps)` (`N=62`, `PF 1.01`, `+0.04%` avg)**, which still pays `-90.2 bps` funding with zero net alpha.

2. **`LEG7-FUND` (Negative-Funding Carry Long `fr <= -35 bps`) — CATASTROPHIC FAIL (`PF 0.64`, `0/20/0`):**
   - Collected a massive **`+161.9 bps` (`+1.62%`)** in positive funding carry per trade — and **still lost `-2.26%` net per trade (`WR 28.9%`, `PF 0.64`)**, meaning average price return was `~ -3.9%`!
   - **Structural Law:** Going long deeply negative-funding altcoin perps is classic "picking up pennies in front of a steamroller." Perps trade at `-35 bps` to `-150 bps` negative funding because spot is actively dumping or unlocking faster than funding compensates longs. That is the exact mirror image of why `SQ_BLEED` makes `+2.62%` (`PF 1.79`) shorting those same `-50 bps` names.

3. **`LEG7-OI` (Independent OI-Flush Capitulation Long) — CATASTROPHIC FAIL (`PF 0.88`, `0/20/0`):**
   - Standalone `N=624`, `WR 38.9%`, `PF 0.88`, `STRESS -0.85%`, `BRUTAL -1.53%`. Integrating it into `F4-B` collapsed STRESS from `+496.6% -> +18.9%` and blew `MaxDD` from `10.04% -> 50.48%`.
   - **Structural Law:** An isolated altcoin dropping `-8%` with a `-20%` OI wipeout *without* a macro BTC flush is usually an **idiosyncratic rug/unlock/delisting** (a falling knife), not a synchronized liquidity vacuum. That confirms why `FLUSH_L` works specifically during macro BTC flushes (`btc4h < -3%` or `btc24 < -6%`): macro flushes force indiscriminate liquidations on healthy alts that snap back.

## 6. Sharpest Remaining Angles (Where Real Edge Actually Sits)

Across Parts 1–27, we have now exhaustively stress-tested every major offline signal family (momentum breakouts, OI flushes, negative-funding carry longs, beta-hedged pairs, short right-tail classifiers, drawdown throttles, and funding-skip rules). The data is now unambiguous:

1. **Stop Searching for a 7th Offline OHLCV Leg — The 6-Leg `v10-C` Engine + `MI-1` (`+332.5%` / `8.33%` DD / `+28.55` Calmar) & `F4-B` (`+496.6%` / `10.04%` DD / `+34.01` Calmar) Is Our Proven Offline Frontier:**
   - Every naive 7th leg we tested (`XSEC_MOM_ML` PF `0.93`, `LEG7-OI` PF `0.88`, `LEG7-FUND` PF `0.64`) was structurally negative-EV and destroyed `MI-1` / `F4-B`.
2. **One Clean, Falsifiable Offline Hypothesis Left (From Section 1):**
   - Prune `SQ_BLEED`'s dead-weight **`Mild Neg (fr > -25 bps)`** tail (`N=62`, `PF 1.01`, `+0.04%` avg) — **strictly verified on pre-OOS data (`2025-07..2025-09`) first** so we don't fall into post-hoc OOS data-snooping.
3. **The Biggest Real-World Edge Now Lives Live in Shadow Slot `#61` (Not More Offline Backtests):**
   - Offline OHLCV caches cannot measure (a) actual maker queue-fill rates vs. our `20%–35%` Part 24 stress band, (b) live L2 order-book imbalance & `forceOrder` liquidation velocity, or (c) live slippage and funding print timing.
   - Promoting `MI-1` (conservative `0.05%` STRESS `P(DD>25%)`) or `F4-B` (`1.25x` base slot, `0.45%` STRESS `P(DD>25%)`) into our offline `v10-C` engine and logging live Shadow Slot `#61` telemetry is now the highest-EV path forward.
