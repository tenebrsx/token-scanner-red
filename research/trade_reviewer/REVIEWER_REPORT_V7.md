# Trade Reviewer Engine v7 — Walk-Forward Ablation Report

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  
**Baseline (`v7-0`):** Exact `v6-B` (`FLUSH_L` 1.0x Market + `CALM_L` 0.5x `+0.75%` Buy-Stop + `SQ_BLEED` 1.5x Market, `10s`, `Pace2`).  
**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`).

```
=== TRADE REVIEWER ENGINE v7 — WALK-FORWARD ABLATION STUDY (15 OOS MONTHS: 2025-10 to 2026-12) ===
OOS Pools: v6 Long Top25%=6,111 | v7-B Demeaned Top25%=5,980 | SQ_BLEED Raw=449 -> v7-C Kept=350 (Cut=99)
SQ_BLEED Signal-Level Filter Check (REAL 0.40% RT): Raw Avg=+1.27% | Kept Avg=+0.77% | Cut Bot30% Avg=+3.03%

Config                                             | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | NWPF | WR%   | Trades(L/S)    | GrnM 
-----------------------------------------------------------------------------------------------------------------------------------------------------
v7-0: Baseline Control (Exact v6-B)                | REAL | +138.9% | +103.3% | +2.00 |  23.2% | +4.45 | 1.13 | 1.15 | 44.0% | 1753(1515/238) | 12/15
v7-0: Baseline Control (Exact v6-B)                | STR  |  +68.4% |  +52.9% | +1.28 |  24.4% | +2.17 | 1.07 | 1.09 | 43.2% | 1753(1515/238) | 9/15 
v7-A1: CALM_L Top10% (q90, 0.5x)                   | REAL |  +73.2% |  +56.4% | +1.60 |  21.6% | +2.62 | 1.13 | 1.15 | 45.5% |  914(653/261)  | 9/15 
v7-A1: CALM_L Top10% (q90, 0.5x)                   | STR  |  +37.2% |  +29.4% | +1.00 |  25.3% | +1.16 | 1.07 | 1.09 | 44.5% |  914(653/261)  | 8/15 
v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED)        | REAL |  +80.9% |  +63.8% | +1.86 |  19.6% | +3.26 | 1.29 | 1.29 | 51.1% |  423(142/281)  | 10/14
v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED)        | STR  |  +53.0% |  +42.5% | +1.37 |  22.1% | +1.92 | 1.21 | 1.20 | 50.4% |  423(142/281)  | 10/14
v7-B: Demeaned 14f Depth-2 Long (Top25%)           | REAL |  +10.2% |   +8.2% | +0.37 |  40.0% | +0.21 | 1.03 | 1.01 | 41.0% | 2449(2226/223) | 8/15 
v7-B: Demeaned 14f Depth-2 Long (Top25%)           | STR  |  -29.6% |  -24.8% | -0.50 |  53.1% | -0.47 | 0.97 | 0.95 | 40.2% | 2449(2226/223) | 7/15 
v7-B+A1: Demeaned Long + CALM_L Top10%             | REAL |   +9.6% |   +7.7% | +0.39 |  25.2% | +0.31 | 1.00 | 1.02 | 42.0% | 1638(1395/243) | 7/15 
v7-B+A1: Demeaned Long + CALM_L Top10%             | STR  |  -21.5% |  -17.9% | -0.34 |  36.2% | -0.49 | 0.95 | 0.96 | 41.0% | 1638(1395/243) | 7/15 
v7-B+A2: Demeaned Long + CALM_L Disabled           | REAL |  +18.6% |  +15.2% | +0.63 |  21.4% | +0.71 | 1.06 | 1.08 | 48.8% |  406(122/284)  | 8/14 
v7-B+A2: Demeaned Long + CALM_L Disabled           | STR  |   +0.7% |   +0.6% | +0.17 |  25.1% | +0.02 | 1.00 | 1.00 | 48.3% |  406(122/284)  | 7/14 
v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%)   | REAL |  +74.0% |  +57.0% | +1.35 |  29.5% | +1.93 | 1.10 | 1.10 | 43.0% | 1716(1525/191) | 10/15
v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%)   | STR  |  +24.9% |  +19.9% | +0.67 |  36.2% | +0.55 | 1.04 | 1.04 | 42.2% | 1716(1525/191) | 8/15 
v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter)    | REAL |  +53.2% |  +42.7% | +1.47 |  23.9% | +1.79 | 1.25 | 1.23 | 49.5% |  374(142/232)  | 9/14 
v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter)    | STR  |  +32.4% |  +26.3% | +1.00 |  28.6% | +0.92 | 1.17 | 1.15 | 48.7% |  374(142/232)  | 8/14 
v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C       | REAL |   +1.6% |   +1.3% | +0.18 |  29.3% | +0.05 | 1.00 | 1.01 | 46.9% |  354(121/233)  | 5/14 
v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C       | STR  |  -11.8% |   -9.9% | -0.25 |  34.2% | -0.29 | 0.94 | 0.94 | 46.3% |  354(121/233)  | 5/14 
v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter)  | REAL |  +45.7% |  +35.9% | +1.17 |  28.0% | +1.28 | 1.11 | 1.11 | 44.3% |  871(654/217)  | 10/15
v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter)  | STR  |  +17.7% |  +14.2% | +0.60 |  33.7% | +0.42 | 1.05 | 1.05 | 43.3% |  871(654/217)  | 9/15 

=== PER-BUCKET PF & FRICTION CEILING (REAL 0.40% RT) ===
Config                                             | Bucket   | N    | WR%   | Avg%    | PF    | BE_bps | NetPnL$  
-------------------------------------------------------------------------------------------------------------------
v7-0: Baseline Control (Exact v6-B)                | FLUSH_L  |  116 | 50.9% |  +1.48% |  1.30 |   188b |    +273.5
v7-0: Baseline Control (Exact v6-B)                | CALM_L   | 1399 | 41.7% |  +0.59% |  1.10 |    99b |    +476.2
v7-0: Baseline Control (Exact v6-B)                | SQ_BLEED |  238 | 54.6% |  +1.06% |  1.29 |   146b |    +639.1
v7-A1: CALM_L Top10% (q90, 0.5x)                   | FLUSH_L  |  124 | 49.2% |  +1.42% |  1.28 |   182b |    +223.0
v7-A1: CALM_L Top10% (q90, 0.5x)                   | CALM_L   |  529 | 41.0% |  +0.52% |  1.09 |    92b |    +121.7
v7-A1: CALM_L Top10% (q90, 0.5x)                   | SQ_BLEED |  261 | 52.9% |  +0.76% |  1.19 |   116b |    +386.9
v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED)        | FLUSH_L  |  142 | 48.6% |  +2.02% |  1.40 |   242b |    +383.2
v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED)        | CALM_L   |    0 |   N/A |     N/A |   N/A |    N/A |      +0.0
v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED)        | SQ_BLEED |  281 | 52.3% |  +0.83% |  1.21 |   123b |    +425.6
v7-B: Demeaned 14f Depth-2 Long (Top25%)           | FLUSH_L  |   98 | 40.8% |  -0.96% |  0.85 |   -56b |     -83.7
v7-B: Demeaned 14f Depth-2 Long (Top25%)           | CALM_L   | 2128 | 40.0% |  +0.19% |  1.03 |    59b |    +128.7
v7-B: Demeaned 14f Depth-2 Long (Top25%)           | SQ_BLEED |  223 | 50.2% |  +0.27% |  1.07 |    67b |     +57.5
v7-B+A1: Demeaned Long + CALM_L Top10%             | FLUSH_L  |  108 | 42.6% |  -1.12% |  0.82 |   -72b |    -139.9
v7-B+A1: Demeaned Long + CALM_L Top10%             | CALM_L   | 1287 | 39.8% |  -0.04% |  0.99 |    36b |     -76.3
v7-B+A1: Demeaned Long + CALM_L Top10%             | SQ_BLEED |  243 | 53.5% |  +0.87% |  1.23 |   127b |    +312.3
v7-B+A2: Demeaned Long + CALM_L Disabled           | FLUSH_L  |  122 | 41.8% |  -0.71% |  0.89 |   -31b |     -98.6
v7-B+A2: Demeaned Long + CALM_L Disabled           | CALM_L   |    0 |   N/A |     N/A |   N/A |    N/A |      +0.0
v7-B+A2: Demeaned Long + CALM_L Disabled           | SQ_BLEED |  284 | 51.8% |  +0.71% |  1.18 |   111b |    +285.0
v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%)   | FLUSH_L  |  117 | 51.3% |  +1.68% |  1.34 |   208b |    +241.2
v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%)   | CALM_L   | 1408 | 41.2% |  +0.47% |  1.08 |    87b |    +328.2
v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%)   | SQ_BLEED |  191 | 51.3% |  +0.41% |  1.10 |    81b |    +170.4
v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter)    | FLUSH_L  |  142 | 48.6% |  +2.02% |  1.40 |   242b |    +343.8
v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter)    | CALM_L   |    0 |   N/A |     N/A |   N/A |    N/A |      +0.0
v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter)    | SQ_BLEED |  232 | 50.0% |  +0.52% |  1.13 |    92b |    +188.7
v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C       | FLUSH_L  |  121 | 41.3% |  -0.88% |  0.86 |   -48b |    -108.1
v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C       | CALM_L   |    0 |   N/A |     N/A |   N/A |    N/A |      +0.0
v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C       | SQ_BLEED |  233 | 49.8% |  +0.46% |  1.11 |    86b |    +124.0
v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter)  | FLUSH_L  |  124 | 49.2% |  +1.42% |  1.28 |   182b |    +203.1
v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter)  | CALM_L   |  530 | 40.8% |  +0.49% |  1.08 |    89b |    +116.7
v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter)  | SQ_BLEED |  217 | 50.2% |  +0.38% |  1.09 |    78b |    +137.0

=== CAUSAL SQ_BLEED FILTER MONTHLY DIAGNOSTICS (v7-C) ===
Month    | TrainN | TestN | KeptN | Mode
2025-10  |     19 |    45 |    45 | PASSTHROUGH (<60 tr)
2025-11  |     64 |    22 |    17 | FILTERED (0 trees)
2025-12  |     86 |    36 |    25 | FILTERED (25 trees)
2026-01  |    122 |    40 |    32 | FILTERED (25 trees)
2026-02  |    162 |    71 |    47 | FILTERED (25 trees)
2026-03  |    233 |    19 |    17 | FILTERED (25 trees)
2026-04  |    252 |     3 |     2 | FILTERED (25 trees)
2026-05  |    255 |     5 |     3 | FILTERED (25 trees)
2026-06  |    260 |    64 |    44 | FILTERED (25 trees)
2026-07  |    324 |    31 |    26 | FILTERED (25 trees)
2026-08  |    355 |    16 |    13 | FILTERED (25 trees)
2026-10  |    371 |    12 |    11 | FILTERED (25 trees)
2026-11  |    383 |    43 |    34 | FILTERED (25 trees)
2026-12  |    426 |    42 |    34 | FILTERED (25 trees)
```
