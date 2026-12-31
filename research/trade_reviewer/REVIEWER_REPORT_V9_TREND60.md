# Trade Reviewer v9 — Trend & Breakout Candidate Report (Slot #60)

**Window:** 15 unseen OOS months (`2025-10-01` to `2026-12-25`), strictly causal Chandelier ATR trailing stop (zero intra-bar lookahead).  
**Universe:** USDT perpetuals (`>= $15M` 24h quote volume, `>= 200` closed 15m bars, excl. BTCUSDT/stables/TradFi).  
**Portfolio Rules:** `10` max slots (`1.0x` equal), `Pace2` (max 2 entries per rolling 4h per side), `8h` per-symbol cooldown.

## Existing Repo Books Audited (No Duplication)
- `#52 SLSS_CTRL_BLIND` (`shadowSlSsExecLab.js`): `STRONG_LONG`/`STRONG_SHORT` 8h TP1->BE reversal control.
- `Shadow Wallet T1` (`shadowWalletTrend.js`): Daily `SMA(50)` long-only trend overlay on 10 majors only (25% vol target).
- `Shadow Wallet R1` (`shadowWalletResMom.js`): Weekly cross-sectional residual momentum (`RM50_7T`, dollar-neutral).
- `labStrongLong5Layer2026.js` (`TREND_60`/`TREND_75`): Uptrend dip-buying near VWAP/EMA20, not a breakout/Chandelier trail.

## OOS Results & Portfolio Synergy

```
=== TRADE REVIEWER v9 — TREND & BREAKOUT CANDIDATE FOR SLOT #60 ===
Window: 15 unseen OOS months (2025-10-01 to 2026-12-25) | Strictly Causal Chandelier ATR Trail
Universe: USDT Perps >= $15M 24h vol, >= 200 closed 15m bars (excl BTC/stables/TradFi)
Portfolio: 10 max slots (1.0x equal), Pace2 (max 2/4h/side), 8h per-symbol cooldown

Variant                  | Fee    | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | WR%   | Trades(L/S)  | AvgW%  | AvgL% 
------------------------------------------------------------------------------------------------------------------------------
T60-A (72h Brk Mkt)      | REAL40 |  -39.0% |  -33.0% | -1.83 |  46.5% | -0.71 | 0.82 | 28.0% | 1304(1304/0) | +5.72% | -2.73%
T60-A (72h Brk Mkt)      | STR 70 |  -58.7% |  -51.1% | -3.31 |  62.7% | -0.82 | 0.70 | 25.2% | 1304(1304/0) | +6.05% | -2.92%
T60-B (7d Brk Mkt)       | REAL40 |  -45.2% |  -38.5% | -2.41 |  51.2% | -0.75 | 0.75 | 28.8% | 1139(1139/0) | +5.39% | -2.90%
T60-B (7d Brk Mkt)       | STR 70 |  -61.1% |  -53.4% | -3.76 |  64.5% | -0.83 | 0.64 | 26.3% | 1139(1139/0) | +5.60% | -3.09%
T60-C (72h -0.5ATR Lim)  | REAL25 |  -35.5% |  -29.9% | -1.94 |  39.9% | -0.75 | 0.80 | 28.5% | 1207(1207/0) | +4.79% | -2.40%
T60-C (72h -0.5ATR Lim)  | STR 50 |  -52.3% |  -45.1% | -3.30 |  54.1% | -0.83 | 0.68 | 25.6% | 1207(1207/0) | +5.06% | -2.55%
T60-D (72h Bi-Dir Mkt)   | REAL40 |  -59.0% |  -51.4% | -2.49 |  62.0% | -0.83 | 0.83 | 30.0% | 2830(1304/1526) | +4.91% | -2.53%
T60-D (72h Bi-Dir Mkt)   | STR 70 |  -82.4% |  -75.5% | -4.99 |  83.3% | -0.91 | 0.70 | 26.7% | 2830(1304/1526) | +5.21% | -2.71%

=== T60-C (-0.5*ATR RETEST LIMIT) ADVERSE SELECTION AUDIT ===
Signals: 4436 | Filled (4-bar TTL): 3505 (79.0%) | Missed: 931 (21.0%)
Hypothetical Market Avg Ret (Filled signals): -1.13% | (Missed-rocket signals): +2.03%
Actual Limit-Filled Avg Ret (25 bps RT):      -0.40%

=== PORTFOLIO SYNERGY CHECK: #58 V7_SNIPER_SHADOW (v8-UP10-SQ) + 50/50 T60 BLENDS ===
Portfolio                          | Fee  | Corr   | Net%    | CAGR    | Shrp  | MaxDD  | Calm 
-----------------------------------------------------------------------------------------------
#58 Standalone (v8-UP10-SQ)        | REAL |  1.000 |  +85.8% |  +65.1% | +1.92 |  16.9% | +3.85
#58 Standalone (v8-UP10-SQ)        | STR  |  1.000 |  +57.7% |  +44.6% | +1.46 |  19.5% | +2.29
50/50 #58 + T60-A (72h Brk Mkt)    | REAL | +0.014 |  +23.4% |  +18.6% | +0.97 |  16.6% | +1.12
50/50 #58 + T60-A (72h Brk Mkt)    | STR  | +0.017 |   -0.5% |   -0.4% | +0.08 |  29.5% | -0.01
50/50 #58 + T60-B (7d Brk Mkt)     | REAL | +0.021 |  +20.3% |  +16.1% | +0.86 |  17.9% | +0.90
50/50 #58 + T60-B (7d Brk Mkt)     | STR  | +0.022 |   -1.7% |   -1.4% | +0.03 |  29.0% | -0.05
50/50 #58 + T60-C (72h -0.5ATR Lim) | REAL | +0.007 |  +25.1% |  +19.9% | +1.06 |  15.5% | +1.29
50/50 #58 + T60-C (72h -0.5ATR Lim) | STR  | +0.010 |   +2.7% |   +2.2% | +0.21 |  27.1% | +0.08
50/50 #58 + T60-D (72h Bi-Dir Mkt) | REAL | -0.084 |  +13.4% |  +10.7% | +0.59 |  23.8% | +0.45
50/50 #58 + T60-D (72h Bi-Dir Mkt) | STR  | -0.082 |  -12.4% |  -10.1% | -0.38 |  40.0% | -0.25

=== SLOT #60 PROMOTION GATE VERDICT ===
Best T60 Variant: T60-A (72h Brk Mkt)
  1. STRESS PF > 1.15:              0.70  -> FAIL
  2. STRESS MaxDD < 25%:            62.67% -> FAIL
  3. 50/50 Blend Calmar > #58 (2.29): -0.01  -> FAIL
VERDICT: REJECT — DO NOT PROMOTE TO SLOT #60
```
