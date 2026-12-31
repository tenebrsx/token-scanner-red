# Trade Reviewer Engine v8 — Low-Cap Universe Expansion Report

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  
**Architecture:** `v7-A2-0` (`FLUSH_L` 1.00x + `SQ_BLEED` 1.50x, `CALM_L` Disabled, `10s`, Uncapped, `Pace2`).  
**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`) / `LOWCAP_STRESS 1.20%` RT (`120 bps`).

```
=== TRADE REVIEWER v8 — LOW-CAP UNIVERSE EXPANSION (15 OOS MONTHS: 2025-10 to 2026-12) ===
Architecture: v7-A2-0 (FLUSH_L 1.00x + SQ_BLEED 1.50x, CALM_L Disabled, 10s, Uncapped, Pace2)
Fee Tiers: REAL = 0.40% RT (40 bps) | STR = 0.70% RT (70 bps) | LC120 = 1.20% RT (120 bps)
v8-C Extra Liquidity Guard: 15m signal-bar vol >= $50k + inverse-vol RT slippage penalty (+0 to +35 bps for $1.5M-$5M)

Candidate Pools (OOS 2025-10 to 2026-12):
  v8-0: Control ($5M vol, >=200b)        -> FLUSH_L=1169, SQ_BLEED=449 (sub-$5M cands=  0, 96-199b fresh cands= 0, uniq coins=182)
  v8-A: LowCap ($1.5M vol, >=200b)       -> FLUSH_L=1370, SQ_BLEED=457 (sub-$5M cands=214, 96-199b fresh cands= 0, uniq coins=182)
  v8-B: FastList ($1.5M vol, >=96b)      -> FLUSH_L=1369, SQ_BLEED=461 (sub-$5M cands=214, 96-199b fresh cands= 6, uniq coins=182)
  v8-C: LiqGuard ($1.5M, >=96b, >=50k)   -> FLUSH_L=1160, SQ_BLEED=452 (sub-$5M cands= 86, 96-199b fresh cands= 6, uniq coins=182)

Config                                 | Fee   | Net%    | CAGR    | Shrp  | MaxDD  | Calm  | PF   | NWPF | WR%   | Trades(L/S)   | GrnM
----------------------------------------------------------------------------------------------------------------------------------------
v8-0: Control ($5M vol, >=200b)        | REAL  |  +80.9% |  +63.8% | +1.86 |  19.6% | +3.26 | 1.29 | 1.29 | 51.1% | 423(142/281)  | 10/14
v8-0: Control ($5M vol, >=200b)        | STR   |  +53.0% |  +42.5% | +1.37 |  22.1% | +1.92 | 1.21 | 1.20 | 50.4% | 423(142/281)  | 10/14
v8-0: Control ($5M vol, >=200b)        | LC120 |  +15.6% |  +12.8% | +0.54 |  31.0% | +0.41 | 1.09 | 1.06 | 48.9% | 423(142/281)  | 8/14
v8-A: LowCap ($1.5M vol, >=200b)       | REAL  |  +51.7% |  +41.4% | +1.43 |  20.2% | +2.05 | 1.18 | 1.19 | 49.7% | 437(151/286)  | 10/14
v8-A: LowCap ($1.5M vol, >=200b)       | STR   |  +27.6% |  +22.5% | +0.95 |  26.9% | +0.84 | 1.11 | 1.11 | 49.0% | 437(151/286)  | 7/14
v8-A: LowCap ($1.5M vol, >=200b)       | LC120 |   -4.4% |   -3.7% | +0.14 |  36.8% | -0.10 | 1.00 | 0.98 | 47.4% | 437(151/286)  | 6/14
v8-B: FastList ($1.5M vol, >=96b)      | REAL  |  +66.4% |  +52.8% | +1.68 |  20.5% | +2.58 | 1.25 | 1.24 | 51.1% | 436(148/288)  | 10/14
v8-B: FastList ($1.5M vol, >=96b)      | STR   |  +40.0% |  +32.4% | +1.21 |  26.5% | +1.22 | 1.17 | 1.15 | 50.5% | 436(148/288)  | 7/14
v8-B: FastList ($1.5M vol, >=96b)      | LC120 |   +5.0% |   +4.1% | +0.40 |  36.5% | +0.11 | 1.05 | 1.02 | 48.6% | 436(148/288)  | 6/14
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | REAL  |  +53.5% |  +42.8% | +1.40 |  20.3% | +2.11 | 1.20 | 1.19 | 49.9% | 427(144/283)  | 10/14
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | STR   |  +29.6% |  +24.1% | +0.92 |  22.9% | +1.05 | 1.13 | 1.11 | 49.2% | 427(144/283)  | 8/14
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | LC120 |   -2.4% |   -2.0% | +0.12 |  33.8% | -0.06 | 1.02 | 0.99 | 47.8% | 427(144/283)  | 7/14

=== PER-BUCKET ATTRIBUTION (REAL 40b / STRESS 70b / LOWCAP_STRESS 120b) ===
Config                                 | Fee   | Bucket   | N    | WR%   | Avg%    | PF    | BE_bps | NetPnL$  
---------------------------------------------------------------------------------------------------------------
v8-0: Control ($5M vol, >=200b)        | REAL  | FLUSH_L  |  142 | 48.6% |  +2.02% |  1.40 |   242b |    +383.2
v8-0: Control ($5M vol, >=200b)        | REAL  | SQ_BLEED |  281 | 52.3% |  +0.83% |  1.21 |   123b |    +425.6
v8-0: Control ($5M vol, >=200b)        | STR   | FLUSH_L  |  142 | 47.9% |  +1.72% |  1.33 |   242b |    +296.4
v8-0: Control ($5M vol, >=200b)        | STR   | SQ_BLEED |  281 | 51.6% |  +0.53% |  1.13 |   123b |    +233.3
v8-0: Control ($5M vol, >=200b)        | LC120 | FLUSH_L  |  142 | 46.5% |  +1.22% |  1.22 |   242b |    +180.6
v8-0: Control ($5M vol, >=200b)        | LC120 | SQ_BLEED |  281 | 50.2% |  +0.03% |  1.01 |   123b |     -24.5
v8-A: LowCap ($1.5M vol, >=200b)       | REAL  | FLUSH_L  |  151 | 45.0% |  +0.93% |  1.18 |   133b |    +181.5
v8-A: LowCap ($1.5M vol, >=200b)       | REAL  | SQ_BLEED |  286 | 52.1% |  +0.74% |  1.19 |   114b |    +335.1
v8-A: LowCap ($1.5M vol, >=200b)       | STR   | FLUSH_L  |  151 | 44.4% |  +0.63% |  1.12 |   133b |    +118.1
v8-A: LowCap ($1.5M vol, >=200b)       | STR   | SQ_BLEED |  286 | 51.4% |  +0.44% |  1.11 |   114b |    +157.7
v8-A: LowCap ($1.5M vol, >=200b)       | LC120 | FLUSH_L  |  151 | 43.0% |  +0.13% |  1.02 |   133b |     +35.2
v8-A: LowCap ($1.5M vol, >=200b)       | LC120 | SQ_BLEED |  286 | 49.7% |  -0.06% |  0.99 |   114b |     -79.6
v8-B: FastList ($1.5M vol, >=96b)      | REAL  | FLUSH_L  |  148 | 50.7% |  +1.86% |  1.38 |   226b |    +353.1
v8-B: FastList ($1.5M vol, >=96b)      | REAL  | SQ_BLEED |  288 | 51.4% |  +0.64% |  1.16 |   104b |    +311.3
v8-B: FastList ($1.5M vol, >=96b)      | STR   | FLUSH_L  |  148 | 50.0% |  +1.56% |  1.31 |   226b |    +273.8
v8-B: FastList ($1.5M vol, >=96b)      | STR   | SQ_BLEED |  288 | 50.7% |  +0.34% |  1.08 |   104b |    +126.6
v8-B: FastList ($1.5M vol, >=96b)      | LC120 | FLUSH_L  |  148 | 48.0% |  +1.06% |  1.20 |   226b |    +169.0
v8-B: FastList ($1.5M vol, >=96b)      | LC120 | SQ_BLEED |  288 | 49.0% |  -0.16% |  0.96 |   104b |    -119.5
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | REAL  | FLUSH_L  |  144 | 46.5% |  +1.35% |  1.25 |   176b |    +218.1
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | REAL  | SQ_BLEED |  283 | 51.6% |  +0.65% |  1.16 |   105b |    +316.3
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | STR   | FLUSH_L  |  144 | 45.8% |  +1.05% |  1.19 |   176b |    +160.3
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | STR   | SQ_BLEED |  283 | 50.9% |  +0.35% |  1.08 |   105b |    +135.2
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | LC120 | FLUSH_L  |  144 | 45.1% |  +0.55% |  1.10 |   176b |     +83.7
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | LC120 | SQ_BLEED |  283 | 49.1% |  -0.15% |  0.97 |   105b |    -107.4

=== PER-LIQUIDITY-TIER BREAKDOWN ($1.5M-$5M LOW-CAPS vs >$5M BASELINE) ===
Config                                 | Fee   | VolTier        | N(L/S)      | WR%   | Avg%    | PF    | ExSlip | BE_bps | NetPnL$  
-------------------------------------------------------------------------------------------------------------------------------------
v8-0: Control ($5M vol, >=200b)        | REAL  | BASE_5M_PLUS   | 423(142/281) | 51.1% |  +1.23% |  1.29 |  +0.0b |   163b |    +808.8
v8-0: Control ($5M vol, >=200b)        | STR   | BASE_5M_PLUS   | 423(142/281) | 50.4% |  +0.93% |  1.21 |  +0.0b |   163b |    +529.7
v8-0: Control ($5M vol, >=200b)        | LC120 | BASE_5M_PLUS   | 423(142/281) | 48.9% |  +0.43% |  1.09 |  +0.0b |   163b |    +156.0
v8-A: LowCap ($1.5M vol, >=200b)       | REAL  | BASE_5M_PLUS   | 407(126/281) | 50.6% |  +1.04% |  1.24 |  +0.0b |   144b |    +610.6
v8-A: LowCap ($1.5M vol, >=200b)       | REAL  | LOWCAP_1.5M_5M |  30(25/5)   | 36.7% |  -2.44% |  0.52 |  +0.0b |  -204b |     -94.0
v8-A: LowCap ($1.5M vol, >=200b)       | STR   | BASE_5M_PLUS   | 407(126/281) | 49.9% |  +0.74% |  1.17 |  +0.0b |   144b |    +368.7
v8-A: LowCap ($1.5M vol, >=200b)       | STR   | LOWCAP_1.5M_5M |  30(25/5)   | 36.7% |  -2.74% |  0.48 |  +0.0b |  -204b |     -92.9
v8-A: LowCap ($1.5M vol, >=200b)       | LC120 | BASE_5M_PLUS   | 407(126/281) | 48.6% |  +0.24% |  1.05 |  +0.0b |   144b |     +46.2
v8-A: LowCap ($1.5M vol, >=200b)       | LC120 | LOWCAP_1.5M_5M |  30(25/5)   | 30.0% |  -3.24% |  0.42 |  +0.0b |  -204b |     -90.6
v8-B: FastList ($1.5M vol, >=96b)      | REAL  | BASE_5M_PLUS   | 407(124/283) | 52.1% |  +1.29% |  1.31 |  +0.0b |   169b |    +751.6
v8-B: FastList ($1.5M vol, >=96b)      | REAL  | LOWCAP_1.5M_5M |  29(24/5)   | 37.9% |  -2.30% |  0.56 |  +0.0b |  -190b |     -87.2
v8-B: FastList ($1.5M vol, >=96b)      | STR   | BASE_5M_PLUS   | 407(124/283) | 51.4% |  +0.99% |  1.23 |  +0.0b |   169b |    +487.3
v8-B: FastList ($1.5M vol, >=96b)      | STR   | LOWCAP_1.5M_5M |  29(24/5)   | 37.9% |  -2.60% |  0.52 |  +0.0b |  -190b |     -86.8
v8-B: FastList ($1.5M vol, >=96b)      | LC120 | BASE_5M_PLUS   | 407(124/283) | 49.9% |  +0.49% |  1.11 |  +0.0b |   169b |    +134.9
v8-B: FastList ($1.5M vol, >=96b)      | LC120 | LOWCAP_1.5M_5M |  29(24/5)   | 31.0% |  -3.10% |  0.46 |  +0.0b |  -190b |     -85.4
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | REAL  | BASE_5M_PLUS   | 408(130/278) | 50.7% |  +1.06% |  1.24 |  +0.0b |   146b |    +614.0
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | REAL  | LOWCAP_1.5M_5M |  19(14/5)   | 31.6% |  -2.77% |  0.52 |  +7.6b |  -229b |     -79.5
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | STR   | BASE_5M_PLUS   | 408(130/278) | 50.0% |  +0.76% |  1.17 |  +0.0b |   146b |    +371.4
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | STR   | LOWCAP_1.5M_5M |  19(14/5)   | 31.6% |  -3.07% |  0.49 |  +7.6b |  -229b |     -76.0
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | LC120 | BASE_5M_PLUS   | 408(130/278) | 48.8% |  +0.26% |  1.05 |  +0.0b |   146b |     +46.8
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | LC120 | LOWCAP_1.5M_5M |  19(14/5)   | 26.3% |  -3.57% |  0.44 |  +7.6b |  -229b |     -70.5

=== FRESH LISTING HISTORY BREAKDOWN (96-199 BARS vs >=200 BARS, STRESS 70b) ===
Config                                 | AgeTier        | N    | WR%   | Avg%    | PF    | NetPnL$  
----------------------------------------------------------------------------------------------------
v8-B: FastList ($1.5M vol, >=96b)      | ESTAB_200_PLUS |  434 | 50.7% |  +0.80% |  1.18 |    +431.7
v8-B: FastList ($1.5M vol, >=96b)      | FRESH_96_199   |    2 |  0.0% |  -9.68% |  0.00 |     -31.2
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | ESTAB_200_PLUS |  425 | 49.4% |  +0.63% |  1.14 |    +326.0
v8-C: LiqGuard ($1.5M, >=96b, >=50k)   | FRESH_96_199   |    2 |  0.0% |  -9.68% |  0.00 |     -30.5
```
