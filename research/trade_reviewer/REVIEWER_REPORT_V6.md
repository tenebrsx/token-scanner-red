# Trade Reviewer Engine v6 — Hybrid Execution & SQ_BLEED Overweight Report

**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  
**Causal Regime:** `is_btc_flush = (btc4h < -3.0%) OR (btc24 < -6.0%)` strictly from historical BTCUSDT 15m bars up to `signalBar`.  
**Fee Tiers:** `REAL 0.40%` RT / `STRESS 0.70%` RT (Taker on all entries & exits).

```
=== TRADE REVIEWER ENGINE v6 — HYBRID EXECUTION & SQ_BLEED OVERWEIGHT (15 OOS MONTHS: 2025-10 to 2026-12) ===
OOS Pools: Top25%=6,111 (Flush=1,169, Calm=4,942) | v6-D Gated=2,859 | SQ_BLEED=449
Fees: REAL 0.40% RT / STRESS 0.70% RT (Taker on all entries & exits) | Targets: MaxDD < 25% & STRESS PF > 1.12

Config                                             | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | WR%   | Trades(L/S)    | Fill%  | AvgOp | GrnM 
---------------------------------------------------------------------------------------------------------------------------------------------------------------
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | REAL |  +77.9% |  +59.9% | +1.54 |  21.4% | +2.80 | 1.11 | 43.3% | 1753(1506/247) | 72.0%  |  4.17 | 10/15
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | STR  |  +30.0% |  +23.8% | +0.80 |  24.3% | +0.98 | 1.05 | 42.4% | 1753(1506/247) | 72.0%  |  4.17 | 7/15 
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | REAL | +112.7% |  +84.9% | +1.86 |  22.8% | +3.72 | 1.13 | 44.0% | 1753(1515/238) | 72.0%  |  4.23 | 10/15
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | STR  |  +55.2% |  +43.1% | +1.17 |  23.8% | +1.81 | 1.07 | 43.2% | 1753(1515/238) | 72.0%  |  4.23 | 9/15 
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | REAL | +138.9% | +103.3% | +2.00 |  23.2% | +4.45 | 1.13 | 44.0% | 1753(1515/238) | 72.0%  |  4.23 | 12/15
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | STR  |  +68.4% |  +52.9% | +1.28 |  24.4% | +2.17 | 1.07 | 43.2% | 1753(1515/238) | 72.0%  |  4.23 | 9/15 
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | REAL | +161.5% | +118.8% | +1.94 |  26.3% | +4.51 | 1.13 | 44.0% | 1753(1515/238) | 72.0%  |  4.23 | 10/15
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | STR  |  +73.1% |  +56.4% | +1.21 |  27.5% | +2.05 | 1.07 | 43.2% | 1753(1515/238) | 72.0%  |  4.23 | 9/15 
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | REAL |  +81.3% |  +62.4% | +1.53 |  23.3% | +2.68 | 1.13 | 45.5% |  914(653/261)  | 75.2%  |  2.05 | 8/15 
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | STR  |  +38.1% |  +30.1% | +0.92 |  29.2% | +1.03 | 1.07 | 44.5% |  914(653/261)  | 75.2%  |  2.05 | 8/15 

=== REGIME ATTRIBUTION TABLE (FLUSH_L vs CALM_L vs SQ_BLEED) ===
Variant                                            | Fee  | Bucket   | N    | WR%   | Avg%    | PF    | NetPnL$  
-----------------------------------------------------------------------------------------------------------------
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | REAL | FLUSH_L  |   96 | 41.7% |  -0.12% |  0.98 |      -7.3
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | REAL | CALM_L   | 1410 | 41.6% |  +0.61% |  1.10 |    +462.7
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | REAL | SQ_BLEED |  247 | 53.4% |  +0.94% |  1.25 |    +323.4
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | STR  | FLUSH_L  |   96 | 39.6% |  -0.42% |  0.93 |     -51.6
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | STR  | CALM_L   | 1410 | 40.9% |  +0.31% |  1.05 |    +182.5
v6-0: Control (v5-B, Stop All, 1.0/0.5/1.0)        | STR  | SQ_BLEED |  247 | 52.6% |  +0.64% |  1.16 |    +168.7
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | REAL | FLUSH_L  |  116 | 50.9% |  +1.48% |  1.30 |    +250.2
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | REAL | CALM_L   | 1399 | 41.7% |  +0.59% |  1.10 |    +468.3
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | REAL | SQ_BLEED |  238 | 54.6% |  +1.06% |  1.29 |    +408.2
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | STR  | FLUSH_L  |  116 | 50.0% |  +1.18% |  1.23 |    +153.3
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | STR  | CALM_L   | 1399 | 40.9% |  +0.29% |  1.05 |    +169.0
v6-A: Hybrid (Mkt Fl 1.0 / Stop Cm 0.5 / S 1.0)    | STR  | SQ_BLEED |  238 | 53.8% |  +0.76% |  1.20 |    +230.2
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | REAL | FLUSH_L  |  116 | 50.9% |  +1.48% |  1.30 |    +273.5
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | REAL | CALM_L   | 1399 | 41.7% |  +0.59% |  1.10 |    +476.2
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | REAL | SQ_BLEED |  238 | 54.6% |  +1.06% |  1.29 |    +639.1
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | STR  | FLUSH_L  |  116 | 50.0% |  +1.18% |  1.23 |    +164.6
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | STR  | CALM_L   | 1399 | 40.9% |  +0.29% |  1.05 |    +168.9
v6-B: + Overweight SQ_BLEED 1.5x (1.0/0.5/1.5)     | STR  | SQ_BLEED |  238 | 53.8% |  +0.76% |  1.20 |    +350.0
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | REAL | FLUSH_L  |  116 | 50.9% |  +1.48% |  1.30 |    +294.4
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | REAL | CALM_L   | 1399 | 41.7% |  +0.59% |  1.10 |    +624.8
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | REAL | SQ_BLEED |  238 | 54.6% |  +1.06% |  1.29 |    +695.9
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | STR  | FLUSH_L  |  116 | 50.0% |  +1.18% |  1.23 |    +166.7
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | STR  | CALM_L   | 1399 | 40.9% |  +0.29% |  1.05 |    +202.2
v6-C: Balanced CAGR (Mkt Fl 1.0 / Cm 0.65 / 1.5)   | STR  | SQ_BLEED |  238 | 53.8% |  +0.76% |  1.20 |    +362.2
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | REAL | FLUSH_L  |  124 | 49.2% |  +1.42% |  1.28 |    +230.4
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | REAL | CALM_L   |  529 | 41.0% |  +0.52% |  1.09 |    +172.4
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | REAL | SQ_BLEED |  261 | 52.9% |  +0.76% |  1.19 |    +410.3
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | STR  | FLUSH_L  |  124 | 48.4% |  +1.12% |  1.21 |    +149.6
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | STR  | CALM_L   |  529 | 39.9% |  +0.22% |  1.04 |     +43.4
v6-D: Select-Calm Top10% (Fl 1.0 / Cm 0.75 / 1.5)  | STR  | SQ_BLEED |  261 | 52.1% |  +0.46% |  1.11 |    +187.8

=== MONTHLY OOS PNL BREAKDOWN (REAL 0.40% RT, USD from $1,000 start) ===
Month    | v6-0(Ctrl) | v6-A(Hyb)  | v6-B(1.5S) | v6-C(.65C) | v6-D(T10C)
-------------------------------------------------------------------------
2025-10  |     +109.6 |     +208.6 |     +184.6 |     +240.4 |     +157.4
2025-11  |       +1.6 |      +46.8 |      +70.1 |      +61.5 |     +234.6
2025-12  |      +21.4 |      +54.1 |      +30.0 |      +53.4 |      -36.5
2026-01  |      -40.0 |      -16.1 |       -6.6 |       -7.7 |     -141.6 <-- CHK
2026-02  |      +92.1 |      +67.5 |     +112.6 |     +122.3 |     +181.4
2026-03  |       -1.5 |       -2.2 |      -12.4 |       -1.0 |      -81.8
2026-04  |       +8.3 |       +9.5 |       +2.3 |       +9.2 |      +14.3
2026-05  |       -8.2 |       -9.4 |       -1.3 |      -11.6 |      -32.2
2026-06  |       +6.9 |      +67.5 |      +70.0 |     +106.1 |      -48.9
2026-07  |       -9.7 |      -11.6 |      +18.8 |       -5.7 |      -27.3
2026-08  |       -9.8 |      -11.8 |       +4.4 |      -11.8 |      +32.1
2026-09  |     +103.8 |     +124.4 |     +130.6 |     +179.8 |      +99.7
2026-10  |     +128.4 |     +117.6 |     +155.0 |     +197.0 |      -14.8 <-- CHK
2026-11  |     +202.5 |     +222.1 |     +288.4 |     +312.7 |     +229.7 <-- CHK
2026-12  |     +173.3 |     +259.5 |     +342.4 |     +370.4 |     +246.8 <-- CHK
```
