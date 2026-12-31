# Trade Reviewer Engine v4 — Confirmation Stop, BTC Flush Throttle & Causal BE Ratchet Report

**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML Top25% LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  
**Fee Tiers:** `REAL 0.40%` RT (`0.20%`/side taker) / `STRESS 0.70%` RT (`0.35%`/side taker).

```
=== TRADE REVIEWER ENGINE v4 — CONFIRMATION STOP, BTC THROTTLE & CAUSAL BE RATCHET (15 OOS MONTHS: 2025-10 to 2026-12) ===
OOS Pool: 6,111 Walk-Forward ML Top25% LONGs + 449 SQ_BLEED SHORTs | Fees: REAL 0.40% RT / STRESS 0.70% RT

Config                                       | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | WR%   | Trades(L/S)    | Fill%  | AvgOp | GrnM 
---------------------------------------------------------------------------------------------------------------------------------------------------------
v4-0: Control (v3-0 Mkt, 10s, Pace2, RND)    | REAL | +138.5% | +103.0% | +1.46 |  33.2% | +3.10 | 1.10 | 42.1% | 2009(1783/226) | 100.0% |  5.14 | 9/15 
v4-0: Control (v3-0 Mkt, 10s, Pace2, RND)    | STR  |  +30.7% |  +24.4% | +0.69 |  40.9% | +0.60 | 1.04 | 41.5% | 2009(1783/226) | 100.0% |  5.14 | 7/15 
v4-A: +0.75% Buy-Stop Confirm (4b TTL)       | REAL | +137.5% | +102.3% | +1.48 |  30.5% | +3.35 | 1.11 | 43.3% | 1755(1507/248) | 72.0%  |  4.17 | 10/15
v4-A: +0.75% Buy-Stop Confirm (4b TTL)       | STR  |  +40.4% |  +31.9% | +0.78 |  42.5% | +0.75 | 1.05 | 42.5% | 1755(1507/248) | 72.0%  |  4.17 | 9/15 
v4-B: BTC Macro-Flush Throttle (Mkt)         | REAL | +110.8% |  +83.6% | +1.31 |  43.9% | +1.90 | 1.09 | 41.4% | 1961(1728/233) | 100.0% |  5.04 | 11/15
v4-B: BTC Macro-Flush Throttle (Mkt)         | STR  |  +17.1% |  +13.8% | +0.55 |  50.3% | +0.27 | 1.04 | 40.7% | 1961(1728/233) | 100.0% |  5.04 | 9/15 
v4-C: Causal BE Ratchet (+6%->+0.6%, Mkt)    | REAL |  -53.3% |  -46.2% | -0.84 |  70.5% | -0.66 | 0.94 | 27.7% | 2219(1961/258) | 100.0% |  4.21 | 6/15 
v4-C: Causal BE Ratchet (+6%->+0.6%, Mkt)    | STR  |  -76.1% |  -68.8% | -1.81 |  83.5% | -0.82 | 0.87 | 26.0% | 2219(1961/258) | 100.0% |  4.21 | 4/15 
v4-D: Combined (Stop + BTC Throttle + BE)    | REAL |   -3.8% |   -3.1% | +0.16 |  44.1% | -0.07 | 1.02 | 28.0% | 1818(1539/279) | 71.8%  |  3.08 | 9/15 
v4-D: Combined (Stop + BTC Throttle + BE)    | STR  |  -44.3% |  -37.9% | -0.79 |  60.7% | -0.62 | 0.94 | 26.8% | 1818(1539/279) | 71.8%  |  3.08 | 4/15 

=== CONFIRMATION BUY-STOP AUDIT (+0.75%, 4-BAR TTL, TAKER FEES) ===
Variant                                      | Fee  | Placed | Fill%  | TrigStop% | TrigMkt% | ExpMkt%  | TrigWR | ExpWR  | FBarSL    
--------------------------------------------------------------------------------------------------------------------------------------
v4-A: +0.75% Buy-Stop Confirm (4b TTL)       | REAL |   2092 |  72.0% |    +0.57% |   +1.38% |   -2.26% |  41.7% |  31.8% | 10(0.66%) 
v4-A: +0.75% Buy-Stop Confirm (4b TTL)       | STR  |   2092 |  72.0% |    +0.27% |   +1.08% |   -2.56% |  40.8% |  30.9% | 10(0.66%) 
v4-D: Combined (Stop + BTC Throttle + BE)    | REAL |   2142 |  71.8% |    +0.02% |   +1.33% |   -2.02% |  25.4% |  33.5% | 12(0.78%) 
v4-D: Combined (Stop + BTC Throttle + BE)    | STR  |   2142 |  71.8% |    -0.28% |   +1.03% |   -2.32% |  24.2% |  32.5% | 12(0.78%) 

=== BTC MACRO-FLUSH LONG THROTTLE AUDIT (BTC_4h < -3.0% OR BTC_24h < -6.0%) ===
Full OOS Top25% Pool: 1169 blocked (19.1% of 6,111) | Counterfactual Market REAL: Avg +3.33%, WR 65.0%, PF 2.03
Portfolio-Eligible (v4-B): 935 blocked | Counterfactual Market REAL: Avg +2.97%, WR 63.6%, PF 1.87 | STRESS: Avg +2.67%, WR 63.2%, PF 1.76

=== MONTHLY OOS PNL BREAKDOWN (REAL 0.40% RT, USD from $1,000 start) ===
Month    | v4-0(Ctrl) | v4-A(Stop) | v4-B(BTC)  | v4-C(BE)   | v4-D(Comb)
-------------------------------------------------------------------------
2025-10  |     +308.2 |     +279.2 |     +228.2 |     +241.7 |     +121.8
2025-11  |      -65.4 |      -69.5 |     -217.2 |     -462.6 |     -159.4
2025-12  |     +166.6 |     +101.9 |      +68.5 |      -51.7 |      +26.7
2026-01  |     -128.1 |      -67.7 |     -112.1 |     -194.7 |     -114.2 <-- DD
2026-02  |     +338.1 |     +142.5 |     +152.1 |      +16.0 |      -11.0
2026-03  |      -38.9 |       +9.0 |      +46.2 |      -13.7 |       +3.6
2026-04  |     +161.7 |      +29.8 |     +119.2 |       +4.6 |       +5.0
2026-05  |      +88.5 |      -45.2 |      +65.3 |      +67.2 |      +49.2
2026-06  |      +98.8 |      +75.0 |     +401.4 |       -3.3 |       +4.0
2026-07  |       -2.4 |      -91.7 |       -2.2 |       -6.1 |      -92.7
2026-08  |      +15.9 |      -60.9 |      +14.4 |      +42.6 |      -16.1
2026-09  |     +259.2 |     +232.9 |     +235.3 |      +41.0 |      +98.7
2026-10  |     -163.7 |     +257.4 |      +49.6 |     -155.9 |      -38.3 <-- DD
2026-11  |      -38.8 |     +298.2 |     -143.6 |      -42.1 |      +59.5
2026-12  |     +385.1 |     +283.9 |     +202.7 |      -15.8 |      +25.2
```
