# Red-Team Part 23: Offline Beta-Neutral / Pair-Hedged Short Experiment

**Verdict:** **ZERO PAIR-HEDGE CANDIDATES PASSED 20/20 GATE — KEEP SEALED `v10-C` UNCHANGED**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`.  
**Anti-Illusion Accounting:** Native `1M-Q5` altcoin execution paired with `15m` `BTCUSDT` bars (`52,393` bars) and `7,656` real merged `1h/4h/8h` `BTCUSDT` funding settlements, double-leg fees (`BTCUSDT` RT `14b` REAL / `24b` STRESS / `40b` BRUTAL on top of Alt leg), and honest `(1 + h) * N` gross exposure under the `150%` gross cap and `100%` net-side cap.

## 1. Standalone Pair-Hedge Attribution (`STRESS`)

| Leg & Hedge | N | WR% | PF | Total% | Alt Leg% | BTC Hedge% | BTC Fund | Eras (`STRESS`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `EUPHORIA_S4 [H0 (Unhedged)]` | 64 | 45.3% | 1.42 | +2.42% | +2.42% | +0.00% | +0.0b | Q4 +5.86% (15) / H1 -0.84% (31) / H2 +5.16% (18) |
| `EUPHORIA_S4 [H50 (0.5x BTC)]` | 64 | 46.9% | 1.42 | +2.40% | +2.42% | -0.02% | -0.2b | Q4 +5.62% (15) / H1 -0.99% (31) / H2 +5.56% (18) |
| `EUPHORIA_S4 [H100 (1.0x BTC)]` | 64 | 45.3% | 1.42 | +2.38% | +2.42% | -0.04% | -0.4b | Q4 +5.37% (15) / H1 -1.15% (31) / H2 +5.97% (18) |
| `SQ_BLEED [H0 (Unhedged)]` | 281 | 49.5% | 1.41 | +1.36% | +1.36% | +0.00% | +0.0b | Q4 -1.29% (65) / H1 +1.38% (113) / H2 +3.02% (103) |
| `SQ_BLEED [H50 (0.5x BTC)]` | 281 | 48.8% | 1.34 | +1.14% | +1.36% | -0.23% | -0.2b | Q4 -1.32% (65) / H1 +0.93% (113) / H2 +2.91% (103) |
| `SQ_BLEED [H100 (1.0x BTC)]` | 281 | 46.6% | 1.26 | +0.91% | +1.36% | -0.45% | -0.5b | Q4 -1.35% (65) / H1 +0.48% (113) / H2 +2.81% (103) |
| `P1_CARRY_10_15 [H0 (Unhedged)]` | 147 | 36.1% | 0.58 | -3.17% | -3.17% | +0.00% | +0.0b | Q4 -2.03% (38) / H1 -4.64% (58) / H2 -2.36% (51) |
| `P1_CARRY_10_15 [H50 (0.5x BTC)]` | 147 | 34.7% | 0.57 | -3.31% | -3.17% | -0.14% | -0.2b | Q4 -2.37% (38) / H1 -4.89% (58) / H2 -2.21% (51) |
| `P1_CARRY_10_15 [H100 (1.0x BTC)]` | 147 | 30.6% | 0.56 | -3.44% | -3.17% | -0.27% | -0.4b | Q4 -2.71% (38) / H1 -5.14% (58) / H2 -2.07% (51) |
| `P2_EXTREME_DISJ [H0 (Unhedged)]` | 11 | 45.5% | 0.71 | -2.00% | -2.00% | +0.00% | +0.0b | Q4 +0.69% (4) / H1 -1.98% (6) / H2 -12.89% (1) |
| `P2_EXTREME_DISJ [H50 (0.5x BTC)]` | 11 | 45.5% | 0.67 | -2.39% | -2.00% | -0.38% | -0.2b | Q4 +0.68% (4) / H1 -2.53% (6) / H2 -13.77% (1) |
| `P2_EXTREME_DISJ [H100 (1.0x BTC)]` | 11 | 36.4% | 0.62 | -2.77% | -2.00% | -0.77% | -0.5b | Q4 +0.66% (4) / H1 -3.08% (6) / H2 -14.64% (1) |
| `P3_OUTPERF_DISJ [H0 (Unhedged)]` | 127 | 40.9% | 0.98 | -0.15% | -0.15% | +0.00% | +0.0b | Q4 +4.90% (33) / H1 -3.29% (47) / H2 -0.57% (47) |
| `P3_OUTPERF_DISJ [H50 (0.5x BTC)]` | 127 | 42.5% | 0.96 | -0.27% | -0.15% | -0.12% | -0.2b | Q4 +4.53% (33) / H1 -3.48% (47) / H2 -0.44% (47) |
| `P3_OUTPERF_DISJ [H100 (1.0x BTC)]` | 127 | 40.2% | 0.94 | -0.39% | -0.15% | -0.24% | -0.4b | Q4 +4.17% (33) / H1 -3.67% (47) / H2 -0.31% (47) |

## 2. Portfolio Integration vs. Sealed `v10-C` (`seed=123` & MC20 `100..119`)

| Configuration | Gate | N | REAL | STRESS | MaxDD | Calmar | BRUTAL | `D1+120b` (DD) | `No3C` | `Q4_25` ($) | MC20 Wins (`S`/`C`/`B`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| V10C-0: Sealed v10-C (Control) | **BASE** | 562 | +356.5% | +297.7% | 9.71% | +22.15 | +184.6% | +85.3% (19.5%) | +189.3% | $+98.0 | **BASE** |
| A1: S4 Hedged 0.5x BTC | **FAIL** | 562 | +356.2% | +296.2% | 9.72% | +22.04 | +182.0% | +84.0% (19.9%) | +186.6% | $+93.9 | **0/20 / 0/20 / 0/20** |
| A2: S4 Hedged 1.0x BTC | **FAIL** | 562 | +351.8% | +291.1% | 9.72% | +21.69 | +177.0% | +82.7% (20.2%) | +185.1% | $+89.9 | **0/20 / 0/20 / 0/20** |
| A3: SQ Hedged 0.5x BTC | **FAIL** | 562 | +335.8% | +273.9% | 10.96% | +18.20 | +161.0% | +69.5% (21.1%) | +173.8% | $+102.9 | **0/20 / 0/20 / 0/20** |
| A4: SQ Hedged 1.0x BTC | **FAIL** | 561 | +297.5% | +235.6% | 13.57% | +12.80 | +128.4% | +51.4% (25.3%) | +147.7% | $+59.4 | **0/20 / 0/20 / 0/20** |
| A5: S4+SQ Both Hedged 0.5x BTC | **FAIL** | 562 | +335.5% | +272.4% | 10.96% | +18.10 | +158.6% | +68.4% (21.5%) | +171.3% | $+98.8 | **0/20 / 0/20 / 0/20** |
| B1: + P1_CARRY_10_15 (1.0x BTC Pair) | **FAIL** | 686 | +174.0% | +128.8% | 23.96% | +4.13 | +47.1% | +29.2% (35.9%) | +72.7% | $+6.4 | **0/20 / 0/20 / 0/20** |
| B2: + P2_EXTREME_DISJ (Unhedged 1.0x) | **FAIL** | 571 | +344.7% | +286.6% | 9.71% | +21.39 | +174.8% | +78.3% (19.9%) | +179.7% | $+94.7 | **4/20 / 5/20 / 4/20** |
| B3: + P2_EXTREME_DISJ (1.0x BTC Pair) | **FAIL** | 571 | +341.8% | +283.7% | 9.71% | +21.20 | +172.3% | +76.8% (20.3%) | +177.6% | $+95.6 | **4/20 / 5/20 / 1/20** |
| B4: + P3_OUTPERF_DISJ (Unhedged 1.0x) | **FAIL** | 686 | +316.7% | +253.4% | 14.91% | +12.46 | +132.9% | +75.4% (24.2%) | +155.3% | $+283.0 | **0/20 / 0/20 / 0/20** |
| B5: + P3_OUTPERF_DISJ (1.0x BTC Pair) | **FAIL** | 686 | +310.0% | +243.4% | 14.42% | +12.41 | +121.8% | +69.6% (25.5%) | +148.3% | $+253.0 | **0/20 / 0/20 / 0/20** |

## 3. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)

| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **V10C-0: Sealed v10-C (Control)** | STRESS `5d` | 100.0% | +125.8% | +293.9% | +612.8% | 9.8% | 15.4% | 19.5% | **0.10%** |
| **V10C-0: Sealed v10-C (Control)** | STRESS `10d` | 100.0% | +120.0% | +288.9% | +672.9% | 9.4% | 15.3% | 18.2% | **0.00%** |
| **V10C-0: Sealed v10-C (Control)** | BRUTAL `5d` | 100.0% | +66.4% | +185.0% | +407.2% | 11.9% | 19.3% | 24.5% | **0.95%** |
| **V10C-0: Sealed v10-C (Control)** | BRUTAL `10d` | 99.9% | +61.6% | +184.4% | +440.1% | 11.8% | 19.5% | 24.3% | **0.60%** |
| **A1: S4 Hedged 0.5x BTC** | STRESS `5d` | 100.0% | +125.1% | +292.3% | +611.2% | 9.8% | 15.5% | 19.6% | **0.10%** |
| **A1: S4 Hedged 0.5x BTC** | STRESS `10d` | 100.0% | +118.5% | +286.8% | +671.2% | 9.5% | 15.3% | 18.3% | **0.00%** |
| **A1: S4 Hedged 0.5x BTC** | BRUTAL `5d` | 100.0% | +64.8% | +182.3% | +401.6% | 12.0% | 19.6% | 24.7% | **0.95%** |
| **A1: S4 Hedged 0.5x BTC** | BRUTAL `10d` | 99.9% | +59.6% | +181.2% | +437.7% | 11.8% | 19.8% | 24.7% | **0.85%** |

## 4. Honest Autopsies

1. **Why Hedging `EUPHORIA_S4` (`A1`/`A2`) and `SQ_BLEED` (`A3`/`A4`) Failed (`0/20` Across Every Metric):**
   - **Negative Hedge Carry:** Across all 5 legs, the `BTCUSDT` Long hedge leg posted negative average PnL (`-0.02%` to `-0.77%` per trade) plus `-0.2b` to `-0.5b` funding drag and double-leg fees (`24b` STRESS / `40b` BRUTAL). Both proven short legs fire during localized exhaustion or market-wide distribution where BTC itself tends to drift flat-to-down; going long BTC simultaneously gives back directional crash alpha while paying extra fees.
   - **Gross Cap Crowding & Worse Tail DD:** Because a hedged pair honestly consumes `(1 + h) * N` of the `150%` gross cap, hedging `SQ_BLEED` (`281` trades) at `1.0x` (`A4`) raised `STRESS` MaxDD from `9.71%` to `13.57%`, pushed `D1+120b` MaxDD from `19.5%` to `25.3%` (breaching the `25%` kill-switch), and cut `STRESS` return from `+297.7%` to `+235.6%`. Even the least harmful hedge (`A1: S4 0.5x BTC`) lost `0/20` on STRESS, Calmar, and BRUTAL and trailed `V10C-0` on every 2,000-trial MBB metric (`BRUTAL 10d P(DD > 25%)`: `0.85%` vs `0.60%`).
2. **Why New High-Funding / Outperformance Short Legs (`P1`–`P3`) Failed:**
   - **`P1_CARRY_10_15` (`N=147`):** Strictly negative in all three eras (`PF 0.58`, `-3.17%` unhedged; `PF 0.56`, `-3.44%` hedged), confirming mid-tier funding carry (`10–15b`) without structural exhaustion is a short-squeeze trap.
   - **`P2_EXTREME_DISJ` (`N=11` disjoint from `S4`):** Once overlapping `EUPHORIA_S4` timestamps (`±24h`) are removed, almost no independent extreme-funding edge remains (`PF 0.71` unhedged, `PF 0.62` hedged). `EUPHORIA_S4` already captures the real tail.
   - **`P3_OUTPERF_DISJ` (`N=127` disjoint from `S4`):** Regime-dependent (`Q4_25 +4.90%`, `H1_26 -3.29%`, `H2_26 -0.57%`; overall `PF 0.98` unhedged, `0.94` hedged). Adding it lifted `Q4_25` (`+$283.0` vs `+$98.0`), but at the cost of slashing full-sample `STRESS` (`+253.4%` vs `+297.7%`) and spiking `MaxDD` to `14.91%` (`0/20` wins).

## 5. Next Sharpest Research Observation

Sealed `v10-C` (`V10C-0`) has now survived six consecutive offline adversarial gauntlets (Parts 18–23: 1m queue clearance, orthogonal short legs, BTC regime throttling, inverse-ATR sizing, trailing/partial/limit short refinements, and beta-neutral BTC pair-hedging). Adding further short-side complexity or hedging overlays is producing diminishing or negative returns and risks overfitting our 15-month OOS archive.

The highest-EV remaining offline check before live paper-shadow deployment is a **Pre-Shadow Operational & Execution-Fragility Audit** on `V10C-0`:
1. **Per-Month & Per-Leg Attribution + Underwater Duration Profile:** Quantify longest underwater streaks, worst single-week loss, and monthly return concentration across all 15 OOS months.
2. **Asymmetric Maker Fill-Rate Degradation:** Simulate `20%–35%` random missed Maker fills (and partial-fill slippage) on the limit legs (`SL48_LIM`, `FLIPS_INV8H`, `INV8H_REVERSAL`, `FLUSH_L`) to measure live-vs-backtest expectancy decay before turning on a paper-shadow slot (`LIVE_TRADING: false`).
