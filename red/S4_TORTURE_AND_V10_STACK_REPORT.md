# Red-Team Part 13: `S4` Adversarial Torture Test & `v10` Combined Champion Stack

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  
**Objective:** Verify whether `S4` (`EXTREME_FR_BLEED_S`: `frBps >= +15`, `ret24h >= +15%`, `c[k] < c[k-3]`, `+0.25*ATR14` passive limit) survives concentration kills, `+1` bar delay, market-taker fallback, and parameter perturbations—then measure the combined **`v10` stack (`v9-UNIFIED-C3M2 + EX1-STRICT-5B + S4`)** across 20 seeds.

## 1. Part A: `S4` Standalone Adversarial Torture Suite

| Torture Scenario | N | WR% | PF | Breakeven | Net% | MaxDD | Calmar |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| S4 Baseline (STRESS 50b) | 64 | 46.9% | 1.36 | +254.2b | +13.2% | 8.97% | +1.17 |
| S4 Baseline (BRUTAL 120b) | 64 | 45.3% | 1.22 | +254.2b | +8.2% | 9.68% | +0.68 |
| Kill: Drop Top-1 Month (50b) | 57 | 43.9% | 1.19 | +163.2b | +6.0% | 9.07% | +0.53 |
| Kill: Drop Top-1 Coin (50b) | 62 | 45.2% | 1.25 | +197.5b | +8.9% | 8.97% | +0.79 |
| Kill: Drop Top-3 Coins (50b) | 52 | 40.4% | 1.06 | +88.0b | +1.5% | 10.29% | +0.11 |
| Kill: +1 Bar (15m) Delay (50b) | 64 | 43.8% | 1.39 | +276.1b | +14.8% | 11.46% | +1.03 |
| Kill: +1 Bar Delay + BRUTAL (120b) | 64 | 43.8% | 1.25 | +276.1b | +9.8% | 13.43% | +0.58 |
| Kill: Pure Market Taker (STRESS 70b) | 65 | 41.5% | 1.11 | +141.5b | +4.0% | 11.36% | +0.29 |
| Kill: Pure Market Taker (BRUTAL 120b) | 65 | 41.5% | 1.03 | +141.5b | +0.7% | 12.49% | +0.05 |
| Plateau: fr >= +12 bps (50b) | 109 | 33.9% | 0.81 | -83.2b | -14.3% | 21.63% | -0.54 |
| Plateau: fr >= +18 bps (50b) | 45 | 48.9% | 1.50 | +326.4b | +12.7% | 7.05% | +1.44 |
| Plateau: ret24 >= +12% (50b) | 68 | 47.1% | 1.30 | +223.1b | +11.7% | 8.91% | +1.05 |
| Plateau: ret24 >= +20% (50b) | 58 | 46.6% | 1.35 | +253.8b | +11.9% | 9.53% | +1.00 |
| Plateau: lim +0.15*ATR (50b) | 65 | 43.1% | 1.23 | +185.8b | +8.5% | 9.85% | +0.69 |
| Plateau: lim +0.35*ATR (50b) | 61 | 41.0% | 1.20 | +175.5b | +7.3% | 8.59% | +0.68 |

## 2. Part B: Combined `v10` Champion Stack (`seed=123`)

| Stack | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C | Peak Lev |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| B0: v9-UNIFIED-C3M2 Control | 390 | +174.8% | +135.7% | 11.95% | +8.70 | +2.90 | +78.8% | +86.0% | +85.3% | 149% |
| B1: v9 + EX1-STRICT-5B | 392 | +186.9% | +156.1% | 11.82% | +10.03 | +3.12 | +102.2% | +101.9% | +103.3% | 149% |
| B2: v9 + S4 (1.0x) | 454 | +213.2% | +164.4% | 11.95% | +10.41 | +3.00 | +92.1% | +105.0% | +91.5% | 149% |
| B3: v10-A (v9 + EX1-STRICT-5B + S4 1.0x) | 456 | +226.9% | +187.2% | 11.82% | +11.88 | +3.21 | +117.0% | +122.5% | +110.1% | 149% |
| B4: v10-B (v9 + EX1-STRICT-5B + S4 1.5x) | 456 | +248.3% | +203.6% | 12.68% | +11.97 | +3.11 | +124.4% | +132.5% | +137.6% | 149% |

## 3. Part B: 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Stack | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs B0 (STR/Calm/BRUT) | Wins vs B1 (STR/Calm/BRUT) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| B0: v9-UNIFIED-C3M2 Control | +128.5% [+103.0% .. +148.8%] | 11.60% [14.38%] | +8.54 | +73.5% | **BASE** | **—** |
| B1: v9 + EX1-STRICT-5B | +147.8% [+120.3% .. +170.1%] | 11.20% [12.31%] | +9.96 | +95.7% | **20/20 / 20/20 / 20/20** | **—** |
| B2: v9 + S4 (1.0x) | +154.9% [+131.3% .. +175.2%] | 11.52% [12.02%] | +10.25 | +85.2% | **20/20 / 20/20 / 20/20** | **20/20 / 15/20 / 0/20** |
| B3: v10-A (v9 + EX1-STRICT-5B + S4 1.0x) | +176.3% [+150.9% .. +198.5%] | 11.13% [11.89%] | +11.82 | +108.9% | **20/20 / 20/20 / 20/20** | **20/20 / 20/20 / 20/20** |
| B4: v10-B (v9 + EX1-STRICT-5B + S4 1.5x) | +192.1% [+165.5% .. +212.9%] | 12.68% [12.68%] | +11.34 | +115.9% | **20/20 / 20/20 / 20/20** | **20/20 / 20/20 / 20/20** |
