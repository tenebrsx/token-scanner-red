# Trade Reviewer v7 — Adversarial Validation Report (`v6-B` Champion Engine)

```
=== TRADE REVIEWER v7 — FINAL ADVERSARIAL VALIDATION OF CHAMPION ENGINE v6-B ===
Engine: ML Top25% LONG + SQ_BLEED SHORT | 10s | Pace2 | 48h | 1.0x Mkt FLUSH_L / 0.5x +0.75% Stop CALM_L / 1.5x Mkt SQ_BLEED
Control Verification (seed=123): REAL +138.9% (MaxDD 23.2%, UW-PF 1.13, NW-PF 1.15) | STRESS +68.4% (MaxDD 24.3%, UW-PF 1.07, NW-PF 1.09)

=== CHECK 1: 100-SEED RND-TIE MONTE CARLO (seed = 1..100, 15 OOS MONTHS) ===

[REAL (0.40% RT)]
Metric             | Median    | Mean      | p05 (Worst) | p95 (Best) 
--------------------------------------------------------------------
net_pct            |  +136.83% |  +138.47% |    +103.39% |    +180.92%
cagr               |  +101.84% |  +102.80% |     +78.30% |    +131.95%
sharpe             |    +2.03  |    +2.02  |      +1.66  |      +2.38 
max_dd             |    21.43% |    22.36% |      18.62% |      27.87%
calmar             |    +4.58  |    +4.70  |      +3.09  |      +6.48 
uw_pf              |     1.12  |     1.13  |       1.10  |       1.15 
nw_pf              |     1.15  |     1.15  |       1.12  |       1.19 
  -> Seeds Profitable: 100/100 | Seeds with MaxDD < 25%: 81/100

[STRESS (0.70% RT)]
Metric             | Median    | Mean      | p05 (Worst) | p95 (Best) 
--------------------------------------------------------------------
net_pct            |   +66.76% |   +68.00% |     +43.17% |     +98.12%
cagr               |   +51.67% |   +52.46% |     +33.95% |     +74.53%
sharpe             |    +1.29  |    +1.29  |      +0.94  |      +1.64 
max_dd             |    25.08% |    25.22% |      21.12% |      30.98%
calmar             |    +2.12  |    +2.15  |      +1.15  |      +3.39 
uw_pf              |     1.07  |     1.07  |       1.04  |       1.09 
nw_pf              |     1.09  |     1.09  |       1.06  |       1.12 
  -> Seeds Profitable: 100/100 | Seeds with MaxDD < 25%: 49/100

=== CHECK 2: 1-MINUTE INTRABAR EXECUTION PARITY (90-DAY 1M VAULT, ts >= 2026-09-25) ===
Overlapping 90d Signals Audited: 1,459 across 166 coins
(a) CALM_L +0.75% Buy-Stop Trigger Match: 15m=584 vs 1m=584 (Overlap=584)
    1m Gap-Slippage beyond stopPrice: Mean 0.00 bps | Median 0.00 bps | p95 0.00 bps
    1m Trigger-Bar Close Surge above stopPrice (worst-case intrabar): Mean 20.2 bps | Median 0.0 bps
(b) 15m vs 1m Per-Trade Return Delta (1m - 15m): Mean +0.035% | Win/Loss Sign Flips: 4/1107 (0.36%)
(c) 90d Portfolio Replay Comparison (seed=123):
    15m Sim (REAL 0.40%):   Net  +52.4% | MaxDD  12.1% | UW-PF 1.26 | NW-PF 1.33 | 349t (286L/63S)
    1m  Truth (REAL 0.40%): Net  +57.3% | MaxDD  16.1% | UW-PF 1.32 | NW-PF 1.35 | 347t (282L/65S) | Delta: Net +5.0%, MaxDD +4.0%
    15m Sim (STR  0.70%):   Net  +41.0% | MaxDD  12.5% | UW-PF 1.20 | NW-PF 1.26
    1m  Truth (STR  0.70%): Net  +45.6% | MaxDD  16.5% | UW-PF 1.26 | NW-PF 1.28 | Delta: Net +4.6%, MaxDD +4.0%

=== CHECK 3: SHUFFLED-SCORE LEAKAGE & ATTRIBUTION SANITY CHECK (SQ_BLEED INTACT) ===
Real v6-B (Unshuffled)                   | REAL +138.9% (DD 23.2%, NW-PF 1.15) | STR  +68.4% | L-PnL: FL +273.5(PF 1.30), CM +476.2(PF 1.10) | SQ +639.1
3A. Within-Bar Score Shuffle (same-ts)   | REAL +110.7% (DD 25.6%, NW-PF 1.13) | STR  +47.9% | L-PnL: FL +131.5(PF 1.21), CM +446.1(PF 1.09) | SQ +529.2
3B. Within-Month Score Shuffle (all L)   | REAL   +1.8% (DD 50.4%, NW-PF 1.00) | STR  -31.7% | L-PnL: FL +134.9(PF 1.36), CM -210.0(PF 0.96) | SQ  +93.2
3C. Shuffled-Label Walk-Forward Retrain  | REAL  -31.9% (DD 43.8%, NW-PF 0.94) | STR  -55.0% | L-PnL: FL  +16.4(PF 1.04), CM -483.0(PF 0.90) | SQ +147.5

=== CHECK 4: LIVE SLIPPAGE CEILING & PER-BUCKET BREAKEVEN AUDIT (0.20% to 0.90% RT) ===
RT Fee  | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | UW-PF | NW-PF | FLUSH_L Avg/PnL   | CALM_L Avg/PnL    | SQ_BLEED Avg/PnL 
----------------------------------------------------------------------------------------------------------------------------
  0.20% | +201.5% | +145.7% | +2.48 |  22.5% | +6.49 |  1.17 |  1.20 | +1.68%/+373$      | +0.79%/+748$      | +1.26%/+894$     
  0.30% | +168.4% | +123.5% | +2.24 |  22.8% | +5.41 |  1.15 |  1.18 | +1.58%/+320$      | +0.69%/+604$      | +1.16%/+759$     
  0.40% | +138.9% | +103.3% | +2.00 |  23.2% | +4.45 |  1.13 |  1.15 | +1.48%/+274$      | +0.59%/+476$      | +1.06%/+639$     
  0.50% | +112.6% |  +84.8% | +1.76 |  23.6% | +3.60 |  1.11 |  1.13 | +1.38%/+232$      | +0.49%/+362$      | +0.96%/+532$     
  0.60% |  +89.2% |  +68.1% | +1.52 |  24.0% | +2.84 |  1.09 |  1.11 | +1.28%/+196$      | +0.39%/+260$      | +0.86%/+436$     
  0.70% |  +68.4% |  +52.9% | +1.28 |  24.3% | +2.17 |  1.07 |  1.09 | +1.18%/+165$      | +0.29%/+169$      | +0.76%/+350$     
  0.80% |  +49.8% |  +39.0% | +1.04 |  24.7% | +1.58 |  1.05 |  1.07 | +1.08%/+137$      | +0.19%/+88$       | +0.66%/+274$     
  0.90% |  +33.3% |  +26.4% | +0.80 |  27.0% | +0.98 |  1.04 |  1.05 | +0.98%/+112$      | +0.09%/+16$       | +0.56%/+205$     

Exact Breakeven Round-Trip Friction Ceiling (Max Allowable Total RT Fee + Slippage):
  - FLUSH_L (Market 1.0x):       1.88% RT (0.94% per side)
  - CALM_L (+0.75% Stop 0.5x):   0.99% RT (0.49% per side)
  - SQ_BLEED (Market 1.5x):      1.46% RT (0.73% per side)
  - Combined v6-B Portfolio:     1.15% RT (0.57% per side)
```
