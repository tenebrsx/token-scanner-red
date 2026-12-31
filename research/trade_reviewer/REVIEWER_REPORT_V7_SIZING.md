# Trade Reviewer Engine v7-A2 — Sizing & Slot-Concentration Sweep Report

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  
**Architecture:** `v7-A2` (`FLUSH_L` Top25% Market + `SQ_BLEED` Market, `CALM_L` Disabled, `Pace2`).  
**Target Gate:** Maximize `STRESS` CAGR and Calmar while keeping `STRESS MaxDD < 25.0%` and `STRESS PF > 1.18`.  
**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`).

```
=== TRADE REVIEWER v7-A2 SIZING & SLOT-CONCENTRATION SWEEP (15 OOS MONTHS: 2025-10 to 2026-12) ===
Universe: FLUSH_L Top25% (1,169 candidates) + SQ_BLEED (449 candidates) | CALM_L Disabled
Target Gate: STRESS MaxDD < 25.0% AND STRESS PF > 1.18 (Maximize STRESS CAGR & Calmar)

Config                                                | Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | NWPF | WR%   | Trades(L/S)   | PkFL | Blk | Gate
-------------------------------------------------------------------------------------------------------------------------------------------------------------------
v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)    | REAL |  +80.9% |  +63.8% | +1.86 |  19.6% | +3.26 | 1.29 | 1.29 | 51.1% | 423(142/281)  |   10 |   0 | —
v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)    | STR  |  +53.0% |  +42.5% | +1.37 |  22.1% | +1.92 | 1.21 | 1.20 | 50.4% | 423(142/281)  |   10 |   0 | PASS
v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)   | REAL |  +62.8% |  +50.1% | +1.36 |  24.5% | +2.04 | 1.20 | 1.22 | 50.4% | 393(110/283)  |    4 | 501 | —
v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)   | STR  |  +34.9% |  +28.3% | +0.89 |  30.1% | +0.94 | 1.13 | 1.13 | 49.9% | 393(110/283)  |    4 | 501 | FAIL
v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)   | REAL |  +74.3% |  +58.8% | +1.36 |  28.0% | +2.10 | 1.20 | 1.22 | 50.4% | 393(110/283)  |    4 | 501 | —
v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)   | STR  |  +40.2% |  +32.5% | +0.89 |  34.4% | +0.94 | 1.13 | 1.13 | 49.9% | 393(110/283)  |    4 | 501 | FAIL
v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)      | REAL |  +61.2% |  +48.8% | +1.22 |  27.1% | +1.80 | 1.17 | 1.19 | 50.0% | 388(109/279)  |    4 | 458 | —
v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)      | STR  |  +30.3% |  +24.7% | +0.75 |  34.6% | +0.71 | 1.10 | 1.10 | 49.5% | 388(109/279)  |    4 | 458 | FAIL
v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)  | REAL | +124.5% |  +96.0% | +1.88 |  27.4% | +3.50 | 1.29 | 1.30 | 51.1% | 423(142/281)  |   10 |   0 | —
v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)  | STR  |  +78.4% |  +61.9% | +1.40 |  30.6% | +2.02 | 1.21 | 1.21 | 50.4% | 423(142/281)  |   10 |   0 | FAIL

=== PER-BUCKET ATTRIBUTION (REAL 0.40% RT / STRESS 0.70% RT) ===
Config                                                | Fee  | Bucket   | N    | WR%   | Avg%    | PF    | BE_bps | NetPnL$  
-----------------------------------------------------------------------------------------------------------------------------
v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)    | REAL | FLUSH_L  |  142 | 48.6% |  +2.02% |  1.40 |   242b |    +383.2
v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)    | REAL | SQ_BLEED |  281 | 52.3% |  +0.83% |  1.21 |   123b |    +425.6
v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)    | STR  | FLUSH_L  |  142 | 47.9% |  +1.72% |  1.33 |   242b |    +296.4
v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)    | STR  | SQ_BLEED |  281 | 51.6% |  +0.53% |  1.13 |   123b |    +233.3
v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)   | REAL | FLUSH_L  |  110 | 45.5% |  +1.09% |  1.19 |   149b |    +215.3
v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)   | REAL | SQ_BLEED |  283 | 52.3% |  +0.78% |  1.20 |   118b |    +413.0
v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)   | STR  | FLUSH_L  |  110 | 45.5% |  +0.79% |  1.14 |   149b |    +145.3
v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)   | STR  | SQ_BLEED |  283 | 51.6% |  +0.48% |  1.12 |   118b |    +203.3
v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)   | REAL | FLUSH_L  |  110 | 45.5% |  +1.09% |  1.19 |   149b |    +268.6
v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)   | REAL | SQ_BLEED |  283 | 52.3% |  +0.78% |  1.20 |   118b |    +473.9
v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)   | STR  | FLUSH_L  |  110 | 45.5% |  +0.79% |  1.14 |   149b |    +178.2
v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)   | STR  | SQ_BLEED |  283 | 51.6% |  +0.48% |  1.12 |   118b |    +223.6
v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)      | REAL | FLUSH_L  |  109 | 45.0% |  +0.87% |  1.15 |   127b |    +205.5
v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)      | REAL | SQ_BLEED |  279 | 52.0% |  +0.73% |  1.18 |   113b |    +406.7
v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)      | STR  | FLUSH_L  |  109 | 45.0% |  +0.57% |  1.10 |   127b |    +126.2
v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)      | STR  | SQ_BLEED |  279 | 51.3% |  +0.43% |  1.10 |   113b |    +176.9
v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)  | REAL | FLUSH_L  |  142 | 48.6% |  +2.02% |  1.40 |   242b |    +632.4
v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)  | REAL | SQ_BLEED |  281 | 52.3% |  +0.83% |  1.21 |   123b |    +612.1
v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)  | STR  | FLUSH_L  |  142 | 47.9% |  +1.72% |  1.33 |   242b |    +468.8
v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)  | STR  | SQ_BLEED |  281 | 51.6% |  +0.53% |  1.13 |   123b |    +314.9

=== MONTHLY OOS PNL BREAKDOWN (STRESS 0.70% RT, USD from $1,000 start) ===
Month    | A2-0(Ctrl) | A2-S1      | A2-S2      | A2-S3(7s)  | A2-S4(Unc)
-------------------------------------------------------------------------
2025-10  |      +40.4 |      +26.2 |      +33.3 |      -27.6 |      +65.5
2025-11  |      +28.1 |       +8.8 |       +9.0 |       +9.0 |      +39.4
2025-12  |      -55.8 |      -81.2 |      -91.3 |      -87.8 |      -69.4
2026-01  |      -70.8 |      -81.3 |      -97.3 |      -87.3 |     -108.5
2026-02  |      +57.7 |       +7.4 |       +5.3 |       -2.8 |      +72.4
2026-03  |      -37.2 |      -39.6 |      -45.2 |      -41.3 |      -52.6
2026-04  |      -16.5 |      -16.8 |      -18.6 |      -17.4 |      -21.6
2026-05  |       +1.9 |       +1.9 |       +2.1 |       +1.9 |       +2.4
2026-06  |       +1.3 |       -1.3 |       -3.7 |       -1.9 |       -4.3
2026-07  |      +62.6 |      +63.3 |      +69.6 |      +65.3 |      +80.9
2026-08  |      +31.6 |      +32.3 |      +35.8 |      +33.6 |      +41.6
2026-10  |      +42.2 |      +42.2 |      +46.1 |      +44.0 |      +53.6
2026-11  |     +274.7 |     +251.4 |     +293.5 |     +268.0 |     +412.4
2026-12  |     +169.5 |     +135.2 |     +163.4 |     +147.3 |     +271.8

=== GATE EVALUATION (STRESS MaxDD < 25.0% & STRESS PF > 1.18) ===
Passing Variants (1/5): v7-A2-0
Max STRESS CAGR Winner:   v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap) -> STRESS CAGR +42.5%, MaxDD 22.1%, Calmar +1.92, PF 1.21
Max STRESS Calmar Winner: v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap) -> STRESS Calmar +1.92, CAGR +42.5%, MaxDD 22.1%, PF 1.21
```
