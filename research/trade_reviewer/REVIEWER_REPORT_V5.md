# Trade Reviewer Engine v5 — Regime-Weighted Allocation & Buy-Stop Sensitivity Report

**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  
**Causal Regime:** `is_btc_flush = (btc4h < -3.0%) OR (btc24 < -6.0%)` strictly from historical BTCUSDT 15m bars up to `signalBar`.  
**Fee Tiers:** `REAL 0.40%` RT / `STRESS 0.70%` RT (Taker on all entries & exits).

```
=== TRADE REVIEWER ENGINE v5 — REGIME-WEIGHTED ALLOCATION & BUY-STOP SENSITIVITY (15 OOS MONTHS: 2025-10 to 2026-12) ===
OOS Pools: Top25%=6,111 (Flush=1,169, Calm=4,942) | v5-D Gated=2,859 | SQ_BLEED=449
Fees: REAL 0.40% RT / STRESS 0.70% RT (Taker on all entries & exits)

Config                                           | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | WR%   | Trades(L/S)    | Fill%  | AvgOp | GrnM 
-------------------------------------------------------------------------------------------------------------------------------------------------------------
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | REAL | +137.5% | +102.3% | +1.48 |  30.5% | +3.35 | 1.11 | 43.3% | 1755(1507/248) | 72.0%  |  4.17 | 10/15
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | STR  |  +40.4% |  +31.9% | +0.78 |  42.5% | +0.75 | 1.05 | 42.5% | 1755(1507/248) | 72.0%  |  4.17 | 9/15 
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | REAL | +113.9% |  +85.7% | +1.33 |  34.7% | +2.47 | 1.10 | 42.8% | 1819(1577/242) | 79.8%  |  4.47 | 11/15
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | STR  |  +24.0% |  +19.1% | +0.61 |  49.1% | +0.39 | 1.04 | 42.4% | 1819(1577/242) | 79.8%  |  4.47 | 7/15 
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | REAL |  +77.9% |  +59.9% | +1.54 |  21.4% | +2.80 | 1.11 | 43.3% | 1753(1506/247) | 72.0%  |  4.17 | 10/15
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | STR  |  +30.0% |  +23.8% | +0.80 |  24.3% | +0.98 | 1.05 | 42.4% | 1753(1506/247) | 72.0%  |  4.17 | 7/15 
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | REAL |  +45.6% |  +35.8% | +1.00 |  27.5% | +1.30 | 1.10 | 42.8% | 1807(1558/249) | 72.2%  |  4.33 | 8/15 
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | STR  |   +4.2% |   +3.4% | +0.30 |  33.3% | +0.10 | 1.04 | 42.0% | 1807(1558/249) | 72.3%  |  4.33 | 4/15 
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | REAL |  +67.1% |  +51.9% | +1.29 |  29.4% | +1.77 | 1.13 | 45.0% |  908(639/269)  | 75.0%  |  1.99 | 8/15 
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | STR  |  +27.4% |  +21.8% | +0.73 |  37.7% | +0.58 | 1.07 | 44.2% |  908(639/269)  | 75.0%  |  1.99 | 8/15 

=== REGIME ATTRIBUTION TABLE (is_btc_flush LONG vs !is_btc_flush LONG vs SQ_BLEED SHORT) ===
Variant                                          | Fee  | Bucket   | N    | WR%   | Avg%    | PF    | NetPnL$  
---------------------------------------------------------------------------------------------------------------
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | REAL | FLUSH_L  |   96 | 42.7% |  +0.21% |  1.04 |     +68.2
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | REAL | CALM_L   | 1411 | 41.6% |  +0.60% |  1.10 |    +920.3
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | REAL | SQ_BLEED |  248 | 53.2% |  +0.89% |  1.24 |    +386.3
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | STR  | FLUSH_L  |   96 | 40.6% |  -0.09% |  0.99 |     -17.9
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | STR  | CALM_L   | 1411 | 40.8% |  +0.30% |  1.05 |    +260.6
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | STR  | SQ_BLEED |  248 | 52.4% |  +0.59% |  1.15 |    +161.7
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | REAL | FLUSH_L  |  100 | 44.0% |  +0.31% |  1.06 |     +90.5
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | REAL | CALM_L   | 1477 | 41.3% |  +0.55% |  1.09 |    +803.0
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | REAL | SQ_BLEED |  242 | 51.2% |  +0.55% |  1.14 |    +245.0
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | STR  | FLUSH_L  |  100 | 43.0% |  +0.01% |  1.00 |      -2.7
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | STR  | CALM_L   | 1477 | 41.0% |  +0.25% |  1.04 |    +182.1
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | STR  | SQ_BLEED |  242 | 51.2% |  +0.25% |  1.06 |     +60.6
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | REAL | FLUSH_L  |   96 | 41.7% |  -0.12% |  0.98 |      -7.3
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | REAL | CALM_L   | 1410 | 41.6% |  +0.61% |  1.10 |    +462.7
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | REAL | SQ_BLEED |  247 | 53.4% |  +0.94% |  1.25 |    +323.4
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | STR  | FLUSH_L  |   96 | 39.6% |  -0.42% |  0.93 |     -51.6
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | STR  | CALM_L   | 1410 | 40.9% |  +0.31% |  1.05 |    +182.5
v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)  | STR  | SQ_BLEED |  247 | 52.6% |  +0.64% |  1.16 |    +168.7
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | REAL | FLUSH_L  |   88 | 37.5% |  -1.59% |  0.76 |    -268.7
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | REAL | CALM_L   | 1470 | 41.5% |  +0.65% |  1.11 |    +485.4
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | REAL | SQ_BLEED |  249 | 52.6% |  +0.80% |  1.21 |    +239.8
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | STR  | FLUSH_L  |   88 | 35.2% |  -1.89% |  0.72 |    -267.7
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | STR  | CALM_L   | 1470 | 40.7% |  +0.35% |  1.06 |    +205.1
v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)   | STR  | SQ_BLEED |  249 | 51.8% |  +0.50% |  1.13 |    +104.4
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | REAL | FLUSH_L  |   99 | 45.5% |  +0.65% |  1.11 |     +73.8
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | REAL | CALM_L   |  540 | 41.7% |  +0.74% |  1.13 |    +401.1
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | REAL | SQ_BLEED |  269 | 51.7% |  +0.54% |  1.13 |    +196.0
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | STR  | FLUSH_L  |   99 | 44.4% |  +0.35% |  1.06 |     +18.3
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | STR  | CALM_L   |  540 | 40.7% |  +0.44% |  1.07 |    +202.4
v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)   | STR  | SQ_BLEED |  269 | 50.9% |  +0.24% |  1.06 |     +52.8

=== BUY-STOP SENSITIVITY AUDIT (+0.75% v5-0 vs +0.50% v5-A, 4-BAR TTL) ===
Variant                                          | Fee  | Placed | Fill%  | TrigStop% | TrigMkt% | ExpMkt%  | TrigWR | ExpWR  | FBarSL    
------------------------------------------------------------------------------------------------------------------------------------------
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | REAL |   2092 |  72.0% |    +0.57% |   +1.38% |   -2.26% |  41.7% |  31.8% | 10(0.66%) 
v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)     | STR  |   2092 |  72.0% |    +0.27% |   +1.08% |   -2.56% |  40.8% |  30.9% | 10(0.66%) 
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | REAL |   1976 |  79.8% |    +0.53% |   +1.09% |   -1.96% |  41.5% |  33.3% | 11(0.70%) 
v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)    | STR  |   1976 |  79.8% |    +0.23% |   +0.79% |   -2.26% |  41.1% |  32.1% | 11(0.70%) 

=== MONTHLY OOS PNL BREAKDOWN (REAL 0.40% RT, USD from $1,000 start) ===
Month    | v5-0(Ctrl) | v5-A(.50%) | v5-B(1/.5) | v5-C(1.5/.5) | v5-D(T10C)
---------------------------------------------------------------------------
2025-10  |     +279.2 |     +165.7 |     +109.6 |       +137.6 |     +251.3
2025-11  |      -69.5 |     -158.2 |       +1.6 |         -5.4 |     +247.0
2025-12  |     +101.9 |     +158.7 |      +21.4 |        +19.9 |      -68.2
2026-01  |      -67.7 |      -80.8 |      -40.0 |        -70.6 |     -179.0 <-- CHK
2026-02  |     +142.5 |      +95.3 |      +92.1 |        +31.6 |     +167.3
2026-03  |       +9.0 |      +11.8 |       -1.5 |        +15.1 |      -45.5
2026-04  |      +29.8 |       +2.7 |       +8.3 |         +7.9 |      +34.8
2026-05  |      -45.2 |       +9.1 |       -8.2 |        -15.0 |      -61.5
2026-06  |      +75.0 |      +24.4 |       +6.9 |         -7.8 |     -122.1
2026-07  |      -91.7 |      -55.6 |       -9.7 |         -9.0 |      -57.7
2026-08  |      -60.9 |      -57.9 |       -9.8 |         -9.2 |      +14.0
2026-09  |     +232.9 |     +299.1 |     +103.8 |       +101.1 |     +126.1
2026-10  |     +257.4 |     +150.6 |     +128.4 |       +117.4 |      -17.7 <-- CHK
2026-11  |     +298.2 |     +373.2 |     +202.5 |       +209.3 |     +143.3 <-- CHK
2026-12  |     +283.9 |     +200.6 |     +173.3 |        -66.5 |     +238.9
```
