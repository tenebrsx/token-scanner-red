# Signal Remodel Lab — Trade Reviewer v7 Autopsy Log

## Ablation Summary (REAL vs STRESS)
- **v7-0: Baseline Control (Exact v6-B):** REAL `+138.9%` (CAGR `+103.3%`, Sharpe `+2.00`, MaxDD `23.2%`, Calmar `+4.45`, PF `1.13`, NW-PF `1.15`, WR `44.0%`, `1753` trades `1515L/238S`, `12/15` green) | STRESS `+68.4%` (CAGR `+52.9%`, Sharpe `+1.28`, MaxDD `24.4%`, Calmar `+2.17`, PF `1.07`, NW-PF `1.09`).
- **v7-A1: CALM_L Top10% (q90, 0.5x):** REAL `+73.2%` (CAGR `+56.4%`, Sharpe `+1.60`, MaxDD `21.6%`, Calmar `+2.62`, PF `1.13`, NW-PF `1.15`, WR `45.5%`, `914` trades `653L/261S`, `9/15` green) | STRESS `+37.2%` (CAGR `+29.4%`, Sharpe `+1.00`, MaxDD `25.3%`, Calmar `+1.16`, PF `1.07`, NW-PF `1.09`).
- **v7-A2: CALM_L Disabled (FLUSH_L + SQ_BLEED):** REAL `+80.9%` (CAGR `+63.8%`, Sharpe `+1.86`, MaxDD `19.6%`, Calmar `+3.26`, PF `1.29`, NW-PF `1.29`, WR `51.1%`, `423` trades `142L/281S`, `10/14` green) | STRESS `+53.0%` (CAGR `+42.5%`, Sharpe `+1.37`, MaxDD `22.1%`, Calmar `+1.92`, PF `1.21`, NW-PF `1.20`).
- **v7-B: Demeaned 14f Depth-2 Long (Top25%):** REAL `+10.2%` (CAGR `+8.2%`, Sharpe `+0.37`, MaxDD `40.0%`, Calmar `+0.21`, PF `1.03`, NW-PF `1.01`, WR `41.0%`, `2449` trades `2226L/223S`, `8/15` green) | STRESS `-29.6%` (CAGR `-24.8%`, Sharpe `-0.50`, MaxDD `53.1%`, Calmar `-0.47`, PF `0.97`, NW-PF `0.95`).
- **v7-B+A1: Demeaned Long + CALM_L Top10%:** REAL `+9.6%` (CAGR `+7.7%`, Sharpe `+0.39`, MaxDD `25.2%`, Calmar `+0.31`, PF `1.00`, NW-PF `1.02`, WR `42.0%`, `1638` trades `1395L/243S`, `7/15` green) | STRESS `-21.5%` (CAGR `-17.9%`, Sharpe `-0.34`, MaxDD `36.2%`, Calmar `-0.49`, PF `0.95`, NW-PF `0.96`).
- **v7-B+A2: Demeaned Long + CALM_L Disabled:** REAL `+18.6%` (CAGR `+15.2%`, Sharpe `+0.63`, MaxDD `21.4%`, Calmar `+0.71`, PF `1.06`, NW-PF `1.08`, WR `48.8%`, `406` trades `122L/284S`, `8/14` green) | STRESS `+0.7%` (CAGR `+0.6%`, Sharpe `+0.17`, MaxDD `25.1%`, Calmar `+0.02`, PF `1.00`, NW-PF `1.00`).
- **v7-C: v6-B + Causal SQ_BLEED Filter (Cut Bot30%):** REAL `+74.0%` (CAGR `+57.0%`, Sharpe `+1.35`, MaxDD `29.5%`, Calmar `+1.93`, PF `1.10`, NW-PF `1.10`, WR `43.0%`, `1716` trades `1525L/191S`, `10/15` green) | STRESS `+24.9%` (CAGR `+19.9%`, Sharpe `+0.67`, MaxDD `36.2%`, Calmar `+0.55`, PF `1.04`, NW-PF `1.04`).
- **v7-Combo1: v7-A2 (No CALM_L) + v7-C (SQ Filter):** REAL `+53.2%` (CAGR `+42.7%`, Sharpe `+1.47`, MaxDD `23.9%`, Calmar `+1.79`, PF `1.25`, NW-PF `1.23`, WR `49.5%`, `374` trades `142L/232S`, `9/14` green) | STRESS `+32.4%` (CAGR `+26.3%`, Sharpe `+1.00`, MaxDD `28.6%`, Calmar `+0.92`, PF `1.17`, NW-PF `1.15`).
- **v7-Combo2: v7-B+A2 (Demeaned No CALM) + v7-C:** REAL `+1.6%` (CAGR `+1.3%`, Sharpe `+0.18`, MaxDD `29.3%`, Calmar `+0.05`, PF `1.00`, NW-PF `1.01`, WR `46.9%`, `354` trades `121L/233S`, `5/14` green) | STRESS `-11.8%` (CAGR `-9.9%`, Sharpe `-0.25`, MaxDD `34.2%`, Calmar `-0.29`, PF `0.94`, NW-PF `0.94`).
- **v7-Combo3: v7-A1 (CALM Top10%) + v7-C (SQ Filter):** REAL `+45.7%` (CAGR `+35.9%`, Sharpe `+1.17`, MaxDD `28.0%`, Calmar `+1.28`, PF `1.11`, NW-PF `1.11`, WR `44.3%`, `871` trades `654L/217S`, `10/15` green) | STRESS `+17.7%` (CAGR `+14.2%`, Sharpe `+0.60`, MaxDD `33.7%`, Calmar `+0.42`, PF `1.05`, NW-PF `1.05`).

## Per-Bucket Attribution & SQ_BLEED Filter Diagnostics

```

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
