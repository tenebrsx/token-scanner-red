# Trade Reviewer Engine v3 — OOS Execution, Vol-Sizing & Adverse Selection Report

**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML Top25% LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  
**Fee Tiers:** Market `REAL 0.40%` / `STRESS 0.70%` RT; Maker Limit Entry `REAL 0.25%` (`0.05% + 0.20%`) / `STRESS 0.50%` (`0.15% + 0.35%`) RT.

```
=== TRADE REVIEWER ENGINE v3 — EXECUTION, VOL-SIZING & DEDICATED SHORT ABLATIONS (15 OOS MONTHS: 2025-10 to 2026-12) ===
OOS Pool: 6,111 Walk-Forward ML Top25% LONGs + 449 SQ_BLEED SHORTs | Warmup Med ATR: L=1.07%, S=1.22%
Targets: STRESS PF > 1.12 AND MaxDD < 25.0%

Config                                         | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | WR%   | Trades(L/S)    | Fill%  | AvgOp
---------------------------------------------------------------------------------------------------------------------------------------------------
v3-0: Control (RND-Tie, 1.0x, Mkt, 10s)        | REAL | +138.5% | +103.0% | +1.46 |  33.2% | +3.10 | 1.10 | 42.1% | 2009(1783/226) | 100.0% |  5.14
v3-0: Control (RND-Tie, 1.0x, Mkt, 10s)        | STR  |  +30.7% |  +24.4% | +0.69 |  40.9% | +0.60 | 1.04 | 41.5% | 2009(1783/226) | 100.0% |  5.14
v3-A: Low-ATR Tie-Break (1.0x, Mkt, 10s)       | REAL | +129.0% |  +96.4% | +1.41 |  37.1% | +2.60 | 1.10 | 42.2% | 1991(1768/223) | 100.0% |  5.17
v3-A: Low-ATR Tie-Break (1.0x, Mkt, 10s)       | STR  |  +26.2% |  +20.9% | +0.65 |  44.2% | +0.47 | 1.04 | 41.6% | 1991(1768/223) | 100.0% |  5.17
v3-B: + Inv-Vol Sizing [0.35x-1.5x] (Mkt, 10s) | REAL | +108.7% |  +82.1% | +1.47 |  42.2% | +1.94 | 1.10 | 42.2% | 1991(1768/223) | 100.0% |  5.17
v3-B: + Inv-Vol Sizing [0.35x-1.5x] (Mkt, 10s) | STR  |  +29.6% |  +23.5% | +0.69 |  47.8% | +0.49 | 1.04 | 41.6% | 1991(1768/223) | 100.0% |  5.17
v3-C: + Maker Dip -1.0% (4b TTL, 10s)          | REAL |   +5.5% |   +4.4% | +0.32 |  41.0% | +0.11 | 1.04 | 41.9% | 1667(1421/246) | 68.8%  |  4.16
v3-C: + Maker Dip -1.0% (4b TTL, 10s)          | STR  |  -24.0% |  -20.1% | -0.36 |  50.2% | -0.40 | 0.99 | 41.1% | 1667(1421/246) | 68.8%  |  4.16
v3-D: + Dedicated Short (8L/2S, Dip -1.0%)     | REAL |   -0.4% |   -0.3% | +0.19 |  39.5% | -0.01 | 1.02 | 41.4% | 1593(1353/240) | 68.8%  |  3.95
v3-D: + Dedicated Short (8L/2S, Dip -1.0%)     | STR  |  -27.1% |  -22.7% | -0.51 |  50.0% | -0.45 | 0.97 | 40.4% | 1593(1353/240) | 68.8%  |  3.95
v3-E: + Aggressive Dip -1.5% (8L/2S, 4b TTL)   | REAL |  +17.4% |  +14.0% | +0.57 |  26.5% | +0.53 | 1.05 | 41.7% | 1483(1244/239) | 55.4%  |  3.50
v3-E: + Aggressive Dip -1.5% (8L/2S, 4b TTL)   | STR  |  -11.2% |   -9.2% | -0.10 |  37.2% | -0.25 | 1.00 | 41.1% | 1483(1244/239) | 55.4%  |  3.50

=== ADVERSE SELECTION AUDIT (PASSIVE MAKER LIMIT ENTRIES — REAL 0.25% RT / STRESS 0.50% RT) ===
Variant                                        | Fee  | Placed | Fill%  | MissVBnc% | MissMkt% | FillMkt% | FillLim% | WR_Lim | dWR(All) | dWR(Fil)
---------------------------------------------------------------------------------------------------------------------------------------------------
v3-C: + Maker Dip -1.0% (4b TTL, 10s)          | REAL |   2066 |  68.8% |     52.9% |   +3.21% |   -1.07% |   +0.13% |  40.3% |    -1.2% |    +4.0%
v3-C: + Maker Dip -1.0% (4b TTL, 10s)          | STR  |   2066 |  68.8% |     51.8% |   +2.91% |   -1.37% |   -0.12% |  39.3% |    -1.1% |    +4.0%
v3-D: + Dedicated Short (8L/2S, Dip -1.0%)     | REAL |   1966 |  68.8% |     53.7% |   +3.40% |   -1.23% |   -0.02% |  39.5% |    -1.5% |    +4.2%
v3-D: + Dedicated Short (8L/2S, Dip -1.0%)     | STR  |   1966 |  68.8% |     52.7% |   +3.10% |   -1.53% |   -0.27% |  38.5% |    -1.6% |    +4.1%
v3-E: + Aggressive Dip -1.5% (8L/2S, 4b TTL)   | REAL |   2246 |  55.4% |     50.8% |   +2.68% |   -1.43% |   +0.13% |  39.4% |    -2.0% |    +5.5%
v3-E: + Aggressive Dip -1.5% (8L/2S, 4b TTL)   | STR  |   2246 |  55.4% |     50.0% |   +2.38% |   -1.73% |   -0.12% |  38.8% |    -1.9% |    +5.6%

--- MONTHLY PNL BREAKDOWN (BEST STRESS VARIANT: v3-0: Control (RND-Tie, 1.0x, Mkt, 10s)) ---
REAL (9/15 green) | STRESS (7/15 green):
  2025-10: REAL  +308.2 USD | STRESS  +240.6 USD
  2025-11: REAL   -65.4 USD | STRESS  -135.5 USD
  2025-12: REAL  +166.6 USD | STRESS  +107.5 USD
  2026-01: REAL  -128.1 USD | STRESS  -146.2 USD
  2026-02: REAL  +338.1 USD | STRESS  +229.3 USD
  2026-03: REAL   -38.9 USD | STRESS   -68.6 USD
  2026-04: REAL  +161.7 USD | STRESS  +102.6 USD
  2026-05: REAL   +88.5 USD | STRESS   +22.6 USD
  2026-06: REAL   +98.8 USD | STRESS   -10.1 USD
  2026-07: REAL    -2.4 USD | STRESS   -58.7 USD
  2026-08: REAL   +15.9 USD | STRESS   -29.5 USD
  2026-09: REAL  +259.2 USD | STRESS  +112.7 USD
  2026-10: REAL  -163.7 USD | STRESS  -142.4 USD
  2026-11: REAL   -38.8 USD | STRESS   -85.0 USD
  2026-12: REAL  +385.1 USD | STRESS  +167.9 USD
```
