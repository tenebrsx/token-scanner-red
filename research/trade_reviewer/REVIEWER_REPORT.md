# Trade Reviewer Engine v1 — Quantitative Autopsy & Walk-Forward ML Report

```
=== TRADE REVIEWER ENGINE v1 — FULL 18M QUANT AUTOPSY & CAUSAL WALK-FORWARD ML ===
Dataset: 51,279 total trades (23,770 LONG [SL12/TP25 48h] + 27,509 SHORT [SL8/TP16 24h]) across 18 months

--- 1. MISTAKE & FAILURE-MODE AUTOPSY (WHY TRADES LOSE) ---
LONG  (48h): 14,021/23,770 losers (59.0%) | AvgWin +11.86% vs AvgLoss -8.24%
  -> Wicked-Out Winners (hit SL, MFE>=10%): 1,763 (12.6% of losses)
  -> Instant Rugs (hit SL, MFE<1.5%):       1,824 (13.0% of losses)
  -> Funding-Eaten (price green, fund red): 10 (0.1% of losses)
  -> Chop Bleed (TIME exit red):            7,514 (53.6% of losses)
SHORT (24h): 15,250/27,509 losers (55.4%) | AvgWin +6.40% vs AvgLoss -6.41%
  -> Wicked-Out Winners (hit SL, MFE>=10%): 1,700 (11.1% of losses)
  -> Instant Rugs (hit SL, MFE<1.5%):       3,574 (23.4% of losses)
  -> Funding-Eaten (price green, fund red): 71 (0.5% of losses)
  -> Chop Bleed (TIME exit red):            6,020 (39.5% of losses)

--- 2. TOP 3/3-HALF CONSISTENT PREDICTIVE FEATURES (SPEARMAN IC) ---
LONG (ret48) Top 10:
  atrPct         | IC -0.1196 (-0.091 / -0.103 / -0.154) | Hi-Lo -0.04% ★3/3
  chg24          | IC -0.0927 (-0.131 / -0.073 / -0.077) | Hi-Lo -1.15% ★3/3
  bbWidth        | IC -0.0922 (-0.073 / -0.065 / -0.128) | Hi-Lo -0.01% ★3/3
  rsBtc          | IC -0.0895 (-0.126 / -0.060 / -0.085) | Hi-Lo -0.66% ★3/3
  distEma7d      | IC -0.0847 (-0.112 / -0.071 / -0.075) | Hi-Lo -0.92% ★3/3
  isSqueeze      | IC +0.0784 (+0.055 / +0.061 / +0.111) | Hi-Lo +0.17% ★3/3
  frBps          | IC -0.0709 (-0.070 / -0.083 / -0.072) | Hi-Lo +0.50% ★3/3
  chg4h          | IC -0.0632 (-0.079 / -0.031 / -0.075) | Hi-Lo -0.41% ★3/3
  chg1h          | IC -0.0546 (-0.042 / -0.035 / -0.079) | Hi-Lo -0.22% ★3/3
  oiChg1h        | IC -0.0513 (-0.060 / -0.036 / -0.054) | Hi-Lo -0.38% ★3/3
SHORT (ret24) Top 10:
  atrPct         | IC -0.0742 (-0.040 / -0.098 / -0.079) | Hi-Lo +0.27% ★3/3
  bbWidth        | IC -0.0715 (-0.042 / -0.091 / -0.077) | Hi-Lo +0.06% ★3/3
  isSqueeze      | IC +0.0538 (+0.035 / +0.067 / +0.057) | Hi-Lo +0.02% ★3/3
  whaleLS        | IC +0.0525 (+0.064 / +0.069 / +0.029) | Hi-Lo +0.12% ★3/3
  frBps          | IC +0.0443 (+0.067 / +0.056 / +0.019) | Hi-Lo -0.20% ★3/3
  btcVsEma7      | IC +0.0386 (+0.080 / +0.027 / +0.023) | Hi-Lo +0.12% ★3/3
  retailLong     | IC +0.0367 (+0.035 / +0.040 / +0.031) | Hi-Lo +0.36% ★3/3
  btcVsEma30     | IC +0.0351 (+0.101 / +0.029 / +0.007) | Hi-Lo -0.16% ★3/3
  qv24Log        | IC -0.0342 (-0.013 / -0.050 / -0.053) | Hi-Lo +0.13% ★3/3
  btc24          | IC +0.0324 (+0.070 / +0.012 / +0.022) | Hi-Lo +0.09% ★3/3

--- 3. AUTOMATED 2-WAY INTERACTION DISCOVERY (ALL 3 HALVES GREEN, n >= 250) ---
LONG Top 2-Way Interactions:
  atrPct<=0.97 AND btcVsEma7<=-2.28      |  887t | WR 54.7% | PF 1.53 | Avg +1.36% | EX10 +1.09% | 25H2:2.17 (+2.82%) | 26H1:1.07 (+0.21%) | 26H2:1.41 (+1.01%)
  distEma7d<=-3.92 AND btcVsEma7<=-2.28  | 3159t | WR 55.2% | PF 1.46 | Avg +1.66% | EX10 +1.58% | 25H2:1.66 (+2.31%) | 26H1:1.17 (+0.70%) | 26H2:1.52 (+1.72%)
  isSqueeze>=1.00 AND btcVsEma7<=-2.28   | 1564t | WR 52.9% | PF 1.46 | Avg +1.46% | EX10 +1.30% | 25H2:1.82 (+2.32%) | 26H1:1.03 (+0.12%) | 26H2:1.69 (+2.01%)
  bbWidth<=3.79 AND btcVsEma7<=-2.28     | 1087t | WR 53.6% | PF 1.45 | Avg +1.39% | EX10 +1.16% | 25H2:1.84 (+2.44%) | 26H1:1.06 (+0.20%) | 26H2:1.54 (+1.54%)
  chg24<=-8.13 AND btcVsEma7<=-2.28      | 2816t | WR 56.2% | PF 1.44 | Avg +1.64% | EX10 +1.55% | 25H2:1.68 (+2.37%) | 26H1:1.14 (+0.56%) | 26H2:1.50 (+1.79%)
  rsBtc<=-2.25 AND btcVsEma7<=-2.28      | 2644t | WR 55.0% | PF 1.41 | Avg +1.53% | EX10 +1.43% | 25H2:1.67 (+2.33%) | 26H1:1.11 (+0.47%) | 26H2:1.42 (+1.55%)
SHORT Top 2-Way Interactions:

--- 4. STRICTLY CAUSAL WALK-FORWARD ML (15 UNSEEN OOS MONTHS: 2025-10 to 2026-12) ---

LONG (SL12/TP25 48h) OOS Walk-Forward Tiers (REAL 0.40% / STRESS 0.70%):
  ALL OOS (No ML)          | 20561t | WR 41.1% | PF 1.01 | Avg  +0.03% (STR  -0.27%) | EX10  +0.01% | 25Q4:0.98(-0.08%) | 26H1:0.96(-0.21%) | 26H2:1.06(+0.31%)
  ML Top 50% (pct>=0.50)   | 11144t | WR 43.9% | PF 1.09 | Avg  +0.43% (STR  +0.13%) | EX10  +0.41% | 25Q4:1.09(+0.44%) | 26H1:1.04(+0.22%) | 26H2:1.13(+0.62%)
  ML Top 35% (pct>=0.65)   |  8149t | WR 45.4% | PF 1.13 | Avg  +0.66% (STR  +0.36%) | EX10  +0.63% | 25Q4:1.14(+0.71%) | 26H1:1.07(+0.33%) | 26H2:1.19(+0.94%)
  ML Top 25% (pct>=0.75)   |  6111t | WR 47.1% | PF 1.17 | Avg  +0.85% (STR  +0.55%) | EX10  +0.80% | 25Q4:1.19(+0.93%) | 26H1:1.09(+0.44%) | 26H2:1.24(+1.17%)
  ML Top 15% (pct>=0.85)   |  4008t | WR 49.0% | PF 1.21 | Avg  +1.03% (STR  +0.73%) | EX10  +0.96% | 25Q4:1.29(+1.37%) | 26H1:1.06(+0.28%) | 26H2:1.28(+1.30%)
  ML Top 10% (pct>=0.90)   |  2773t | WR 51.5% | PF 1.27 | Avg  +1.23% (STR  +0.93%) | EX10  +1.13% | 25Q4:1.38(+1.67%) | 26H1:1.08(+0.37%) | 26H2:1.33(+1.42%)
  [LEAKAGE CHECK] Shuffled-Label Top 25%:  4731t | PF 0.97 | Avg  -0.16% (should match baseline!)

SHORT (SL8/TP16 24h) OOS Walk-Forward Tiers (REAL 0.40% / STRESS 0.70%):
  ALL OOS (No ML)          | 24254t | WR 44.1% | PF 0.81 | Avg  -0.70% (STR  -1.00%) | EX10  -0.71% | 25Q4:0.85(-0.52%) | 26H1:0.81(-0.67%) | 26H2:0.77(-0.86%)
  ML Top 50% (pct>=0.50)   | 10659t | WR 44.2% | PF 0.78 | Avg  -0.80% (STR  -1.10%) | EX10  -0.82% | 25Q4:0.85(-0.52%) | 26H1:0.81(-0.67%) | 26H2:0.73(-0.99%)
  ML Top 35% (pct>=0.65)   |  7697t | WR 43.8% | PF 0.78 | Avg  -0.81% (STR  -1.11%) | EX10  -0.83% | 25Q4:0.85(-0.52%) | 26H1:0.85(-0.54%) | 26H2:0.71(-1.09%)
  ML Top 25% (pct>=0.75)   |  5744t | WR 43.6% | PF 0.78 | Avg  -0.83% (STR  -1.13%) | EX10  -0.86% | 25Q4:0.76(-0.86%) | 26H1:0.89(-0.38%) | 26H2:0.71(-1.14%)
  ML Top 15% (pct>=0.85)   |  3692t | WR 43.4% | PF 0.80 | Avg  -0.76% (STR  -1.06%) | EX10  -0.80% | 25Q4:0.72(-1.02%) | 26H1:0.92(-0.28%) | 26H2:0.75(-0.99%)
  ML Top 10% (pct>=0.90)   |  2642t | WR 43.0% | PF 0.80 | Avg  -0.76% (STR  -1.06%) | EX10  -0.82% | 25Q4:0.72(-0.96%) | 26H1:0.88(-0.42%) | 26H2:0.77(-0.92%)
  [LEAKAGE CHECK] Shuffled-Label Top 25%:  5953t | PF 0.77 | Avg  -0.87% (should match baseline!)

--- 5. 15-MONTH OUT-OF-SAMPLE HIGH-FREQUENCY PORTFOLIO SIM ($1,000 START, 10 SLOTS) ---
  ML Top 25% L + Top 15% S (1x)  | REAL: $ 732.73 ( -26.7%) DD  65.9% Calmar -0.41 | 2471t WR 43.7% PF 0.99 | GrnM 5/15 | STRESS: $ 347.89 ( -65.2%)
  ML Top 15% L + Top 10% S (1x)  | REAL: $ 576.15 ( -42.4%) DD  68.4% Calmar -0.62 | 2044t WR 42.8% PF 0.96 | GrnM 5/15 | STRESS: $ 310.84 ( -68.9%)
  ML Top 15% L + Top 10% S (2x)  | REAL: $ 234.91 ( -76.5%) DD  92.3% Calmar -0.83 | 2044t WR 42.8% PF 0.96 | GrnM 5/15 | STRESS: $  48.15 ( -95.2%)
  ML Top 15% LONG ONLY     (1x)  | REAL: $ 805.58 ( -19.4%) DD  59.1% Calmar -0.33 |  957t WR 39.6% PF 0.99 | GrnM 9/15 | STRESS: $ 602.58 ( -39.7%)
  ML Top 10% SHORT ONLY    (1x)  | REAL: $ 429.01 ( -57.1%) DD  64.0% Calmar -0.89 | 1450t WR 44.3% PF 0.86 | GrnM 5/15 | STRESS: $ 276.65 ( -72.3%)
```

## Trade Reviewer Engine v2 — Fixed OOS Portfolio & Causal Chop-Cut Audit

```
=== TRADE REVIEWER ENGINE v2 — FIXED OOS PORTFOLIO & CAUSAL CHOP-CUT AUDIT (15 OOS MONTHS: 2025-10 to 2026-12) ===
OOS Pools: 20,561 Walk-Forward LONGs + 449 SQ_BLEED SHORTs (BTC < EMA30d)
Causal In-Window Selected Chop-Cut by Month: {'2025-10': 'NONE', '2025-11': 'NONE', '2025-12': 'NONE', '2026-01': 'NONE', '2026-02': 'NONE', '2026-03': 'NONE', '2026-04': 'NONE', '2026-05': 'NONE', '2026-06': 'NONE', '2026-07': 'NONE', '2026-08': 'NONE', '2026-09': 'NONE', '2026-10': 'NONE', '2026-11': 'NONE', '2026-12': 'NONE'}

Config                                             | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | WR%   | Trades(L/S)   | AvgOp | GrnM 
-----------------------------------------------------------------------------------------------------------------------------------------------------
1. ML Top25% L + SQ_BLEED | 10s | Pace2 | ML-Rank  | REAL | +126.2% |  +94.4% | +1.39 |  38.2% | +2.47 | 1.09 | 42.2% | 2005(1781/224) |  5.13 | 9/15 
1. ML Top25% L + SQ_BLEED | 10s | Pace2 | ML-Rank  | STR  |  +24.1% |  +19.2% | +0.63 |  45.4% | +0.42 | 1.04 | 41.5% | 2005(1781/224) |  5.13 | 8/15 
2. ML Top25% L + SQ_BLEED | 10s | Pace2 | RND-Tie  | REAL | +138.5% | +103.0% | +1.46 |  33.2% | +3.10 | 1.10 | 42.1% | 2009(1783/226) |  5.14 | 9/15 
2. ML Top25% L + SQ_BLEED | 10s | Pace2 | RND-Tie  | STR  |  +30.7% |  +24.4% | +0.69 |  40.9% | +0.60 | 1.04 | 41.5% | 2009(1783/226) |  5.14 | 7/15 
3. ML Top25% L + SQ_BLEED | 15s | Pace2 | ML-Rank  | REAL |  +63.1% |  +48.9% | +1.12 |  33.6% | +1.46 | 1.08 | 41.9% | 2217(1961/256) |  5.68 | 10/15
3. ML Top25% L + SQ_BLEED | 15s | Pace2 | ML-Rank  | STR  |   +4.7% |   +3.8% | +0.34 |  39.7% | +0.10 | 1.02 | 41.0% | 2217(1961/256) |  5.68 | 7/15 
4. ML Top15% L + SQ_BLEED | 10s | Pace2 | ML-Rank  | REAL |  +35.1% |  +27.8% | +0.77 |  48.6% | +0.57 | 1.06 | 42.1% | 1395(1139/256) |  3.30 | 9/15 
4. ML Top15% L + SQ_BLEED | 10s | Pace2 | ML-Rank  | STR  |  -11.2% |   -9.2% | +0.13 |  56.4% | -0.16 | 1.01 | 41.5% | 1395(1139/256) |  3.30 | 8/15 
5. ML Top15% L + SQ_BLEED | 10s | Pace2 | RND-Tie  | REAL |  +62.1% |  +48.2% | +1.05 |  39.7% | +1.21 | 1.09 | 42.5% | 1394(1139/255) |  3.31 | 8/15 
5. ML Top15% L + SQ_BLEED | 10s | Pace2 | RND-Tie  | STR  |   +6.7% |   +5.4% | +0.41 |  49.0% | +0.11 | 1.03 | 41.9% | 1394(1139/255) |  3.31 | 8/15 
6. ML Top15% L + SQ_BLEED | 15s | Pace2 | ML-Rank  | REAL |  +30.4% |  +24.1% | +0.82 |  32.7% | +0.74 | 1.06 | 42.5% | 1491(1223/268) |  3.56 | 8/15 
6. ML Top15% L + SQ_BLEED | 15s | Pace2 | ML-Rank  | STR  |   -3.2% |   -2.6% | +0.15 |  42.9% | -0.06 | 1.01 | 41.8% | 1491(1223/268) |  3.56 | 8/15 
7. ML Top15% L + SQ_BLEED | 10s | CausalChopCut    | REAL |  +35.1% |  +27.8% | +0.77 |  48.6% | +0.57 | 1.06 | 42.1% | 1395(1139/256) |  3.30 | 9/15 
7. ML Top15% L + SQ_BLEED | 10s | CausalChopCut    | STR  |  -11.2% |   -9.2% | +0.13 |  56.4% | -0.16 | 1.01 | 41.5% | 1395(1139/256) |  3.30 | 8/15 
8. ML Top15% L + SQ_BLEED | 15s | CausalChopCut    | REAL |  +30.4% |  +24.1% | +0.82 |  32.7% | +0.74 | 1.06 | 42.5% | 1491(1223/268) |  3.56 | 8/15 
8. ML Top15% L + SQ_BLEED | 15s | CausalChopCut    | STR  |   -3.2% |   -2.6% | +0.15 |  42.9% | -0.06 | 1.01 | 41.8% | 1491(1223/268) |  3.56 | 8/15 
9. ML Top15% LONG ONLY    | 10s | Pace2 | ML-Rank  | REAL |  +12.0% |   +9.7% | +0.48 |  52.9% | +0.18 | 1.04 | 40.1% | 1173(1173/0)  |  3.06 | 8/15 
9. ML Top15% LONG ONLY    | 10s | Pace2 | ML-Rank  | STR  |  -21.2% |  -17.7% | -0.05 |  62.7% | -0.28 | 0.99 | 39.5% | 1173(1173/0)  |  3.06 | 6/15 
10. ML Top15% LONG ONLY   | 15s | Pace2 | ML-Rank  | REAL |   +6.0% |   +4.8% | +0.35 |  39.0% | +0.12 | 1.03 | 40.2% | 1240(1240/0)  |  3.26 | 7/15 
10. ML Top15% LONG ONLY   | 15s | Pace2 | ML-Rank  | STR  |  -17.3% |  -14.4% | -0.20 |  49.3% | -0.29 | 0.98 | 39.6% | 1240(1240/0)  |  3.26 | 7/15 
11. SQ_BLEED SHORT ONLY   | 10s | Pace2 | No-ML-L  | REAL |  +20.7% |  +17.0% | +1.20 |  13.4% | +1.26 | 1.18 | 51.6% |  287(0/287)   |  0.37 | 10/14
11. SQ_BLEED SHORT ONLY   | 10s | Pace2 | No-ML-L  | STR  |  +10.8% |   +8.9% | +0.71 |  15.5% | +0.57 | 1.10 | 50.9% |  287(0/287)   |  0.37 | 9/14 
12. [LEAKAGE] SHUFFLED Top15% L + SQ_BLEED | 10s   | REAL |  -72.7% |  -65.2% | -1.35 |  80.6% | -0.81 | 0.91 | 37.6% | 2023(1764/259) |  5.39 | 4/15 
12. [LEAKAGE] SHUFFLED Top15% L + SQ_BLEED | 10s   | STR  |  -85.2% |  -78.8% | -2.13 |  88.2% | -0.89 | 0.86 | 36.8% | 2023(1764/259) |  5.39 | 4/15 
13. [LEAKAGE] SHUFFLED Top15% LONG ONLY    | 10s   | REAL |  -69.1% |  -61.5% | -1.21 |  77.4% | -0.79 | 0.91 | 35.9% | 1794(1794/0)  |  5.12 | 5/15 
13. [LEAKAGE] SHUFFLED Top15% LONG ONLY    | 10s   | STR  |  -82.0% |  -75.2% | -1.91 |  85.3% | -0.88 | 0.87 | 35.1% | 1794(1794/0)  |  5.12 | 4/15 

--- MONTHLY PNL BREAKDOWN (4. ML Top15% L + SQ_BLEED | 10s | Pace2 | ML-Rank, REAL 0.40% RT) ---
  2025-10:  +211.3 USD
  2025-11:    +3.8 USD
  2025-12:  +109.3 USD
  2026-01:   -65.1 USD
  2026-02:  +139.9 USD
  2026-03:  -181.7 USD
  2026-04:   +47.0 USD
  2026-05:   -33.2 USD
  2026-06:  -124.4 USD
  2026-07:  -240.8 USD
  2026-08:   +15.4 USD
  2026-09:   +89.6 USD
  2026-10:   -38.1 USD
  2026-11:  +126.7 USD
  2026-12:  +291.1 USD
```
