# Red-Team Part 9B: `EX1` Strict Queue-Clearance & 1m Latency Verification

**Verdict:** **CONFIRMED REAL — EX1 SURVIVES STRICT 5 BPS QUEUE CLEARANCE (20/20 SEEDS)**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, native 1m closed bars inside `token_scanner_cache_red/`.  
**Strictness Test:** Even when price must trade `5 bps` or `10 bps` strictly *through* `signalBar.close` to clear the top-of-book queue (with fill price conservatively capped at `sig_close`), or when the order arrives 1 full minute late (`bar[t+2..t+4]`), does `EX1` still dominate `EX0` across `20/20` seeds?

## 1. Portfolio Results Across Queue-Clearance & Latency Stress (`seed=123`)

| Variant | Gate | N | Maker% | Taker FB% | Avg Saved (STR) | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| EX0: v9-UNIFIED-C3M2 Taker Control | **BASE** | 390 | 0.0% | 100.0% | +0.0b | +174.8% | +135.7% | 11.95% | +8.70 | +2.90 | +78.8% | +86.0% | +85.3% |
| EX1-TOUCH: 3m Post-Only (0 bps touch) | **PASS** | 390 | 98.3% | 1.7% | +23.1b | +193.9% | +163.6% | 11.72% | +10.57 | +3.23 | +109.3% | +103.9% | +105.6% |
| EX1-STRICT-5B: 3m Post-Only (5 bps thru) | **PASS** | 392 | 89.6% | 10.4% | +15.6b | +186.9% | +156.1% | 11.82% | +10.03 | +3.12 | +102.2% | +101.9% | +103.3% |
| EX1-STRICT-10B: 3m Post-Only (10 bps thru) | **FAIL** | 392 | 81.0% | 19.0% | +6.8b | +159.3% | +130.4% | 11.82% | +8.48 | +2.84 | +81.2% | +82.0% | +82.9% |
| EX1-LAT1M-5B: +1m Latency + 5 bps thru | **FAIL** | 390 | 77.1% | 22.9% | -14.2b | +159.5% | +130.3% | 12.60% | +7.95 | +2.97 | +81.0% | +83.7% | +77.4% |

## 2. 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Seed Wins vs EX0 (STR / Calm / BRUT) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| EX0: v9-UNIFIED-C3M2 Taker Control | +128.5% [+103.0% .. +148.8%] | 11.60% [14.38%] | +8.54 | +73.5% | **BASE** |
| EX1-TOUCH: 3m Post-Only (0 bps touch) | +155.3% [+126.9% .. +178.2%] | 11.12% [11.80%] | +10.51 | +102.7% | **20/20 / 20/20 / 20/20** |
| EX1-STRICT-5B: 3m Post-Only (5 bps thru) | +147.8% [+120.3% .. +170.1%] | 11.20% [12.31%] | +9.96 | +95.7% | **20/20 / 20/20 / 20/20** |
| EX1-STRICT-10B: 3m Post-Only (10 bps thru) | +129.7% [+98.2% .. +152.1%] | 11.21% [12.89%] | +8.93 | +80.5% | **14/20 / 15/20 / 20/20** |
| EX1-LAT1M-5B: +1m Latency + 5 bps thru | +123.5% [+99.3% .. +143.6%] | 12.93% [17.34%] | +7.34 | +75.6% | **1/20 / 0/20 / 12/20** |

## 3. Per-Bucket Breakdown (STRESS, `seed=123`)

| Variant | FLUSH_L (N / WR / PF / Avg) | SQ_BLEED (N / WR / PF / Avg) | INV8H (N / WR / PF / Avg) | Status Counts |
| :--- | :---: | :---: | :---: | :--- |
| EX0: v9-UNIFIED-C3M2 Taker Control | 145 / 48.3% / 1.35 / +1.57% | 200 / 48.0% / 1.33 / +1.15% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'TAKER': 345}` |
| EX1-TOUCH: 3m Post-Only (0 bps touch) | 145 / 48.3% / 1.41 / +1.81% | 200 / 49.5% / 1.42 / +1.40% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'MAKER': 339, 'NO_1M_FALLBACK': 2, 'TAKER_FB': 4}` |
| EX1-STRICT-5B: 3m Post-Only (5 bps thru) | 145 / 48.3% / 1.40 / +1.78% | 202 / 49.5% / 1.40 / +1.34% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'MAKER': 311, 'NO_1M_FALLBACK': 2, 'TAKER_FB': 34}` |
| EX1-STRICT-10B: 3m Post-Only (10 bps thru) | 145 / 47.6% / 1.31 / +1.41% | 202 / 48.5% / 1.36 / +1.21% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'MAKER': 281, 'TAKER_FB': 64, 'NO_1M_FALLBACK': 2}` |
| EX1-LAT1M-5B: +1m Latency + 5 bps thru | 144 / 46.5% / 1.33 / +1.47% | 201 / 49.3% / 1.31 / +1.06% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'MAKER': 266, 'TAKER_FB': 77, 'NO_1M_FALLBACK': 2}` |
