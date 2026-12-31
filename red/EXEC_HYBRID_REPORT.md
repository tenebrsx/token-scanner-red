# Red-Team Part 9: Hybrid 1m-Bar Execution Alpha Report (`EX0`–`EX3`)

**Verdict:** **UPGRADE APPROVED (EX1)**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), native 1m closed bars inside `token_scanner_cache_red/` (`1387/1450 = 95.7%` exact 1m coverage; missing bars fall back conservatively to `EX0` market taker).  
**Fee Schedule:** Maker-entry RT `25b` REAL / `45b` STRESS / `85b` BRUTAL; Taker-entry RT `40b` REAL / `70b` STRESS / `120b` BRUTAL; `#59 INV8H` untouched (`25b` / `50b` / `120b`).  
**Mandatory Gates:** Must beat `EX0` (`+135.7%` STRESS, `+8.70` Calmar, `+78.8%` BRUTAL), keep `STRESS MaxDD <= 12.5%`, and achieve **20/20 seed dominance** on `STRESS`, `Calmar`, and `BRUTAL`.

## 1. Portfolio Execution Comparison (`seed=123`)

| Variant | Gate | N | Maker Fill% | Taker FB% | Avg Bps Saved (STR) | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| EX0: v9-UNIFIED-C3M2 Taker Control | **BASE** | 390 | 0.0% | 100.0% | +0.0b | +174.8% | +135.7% | 11.95% | +8.70 | +2.90 | +78.8% | +86.0% | +85.3% |
| EX1: 3m Post-Only 0.00*ATR -> Taker FB | **PASS** | 390 | 98.3% | 1.7% | +23.1b | +193.9% | +163.6% | 11.72% | +10.57 | +3.23 | +109.3% | +103.9% | +105.6% |
| EX2: 15m Post-Only 0.15*ATR -> Taker FB | **FAIL** | 388 | 77.8% | 22.2% | +4.1b | +150.0% | +122.1% | 11.85% | +7.95 | +3.08 | +74.7% | +80.3% | +72.5% |
| EX3: 50/50 Split Taker + 15m 0.20*ATR Lim | **FAIL** | 390 | 72.8% | 27.2% | +28.8b | +148.9% | +121.1% | 10.09% | +9.26 | +3.09 | +76.1% | +76.7% | +70.8% |

## 2. 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Seed Wins vs EX0 (STR / Calm / BRUT) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| EX0: v9-UNIFIED-C3M2 Taker Control | +128.5% [+103.0% .. +148.8%] | 11.60% [14.38%] | +8.54 | +73.5% | **BASE** |
| EX1: 3m Post-Only 0.00*ATR -> Taker FB | +155.3% [+126.9% .. +178.2%] | 11.12% [11.80%] | +10.51 | +102.7% | **20/20 / 20/20 / 20/20** |
| EX2: 15m Post-Only 0.15*ATR -> Taker FB | +139.9% [+114.1% .. +154.6%] | 11.88% [12.08%] | +9.05 | +88.7% | **17/20 / 16/20 / 20/20** |
| EX3: 50/50 Split Taker + 15m 0.20*ATR Lim | +113.4% [+94.9% .. +133.8%] | 10.49% [13.93%] | +8.38 | +69.9% | **0/20 / 4/20 / 1/20** |

## 3. Per-Bucket Breakdown (STRESS, `seed=123`)

| Variant | FLUSH_L (N / WR / PF / Avg) | SQ_BLEED (N / WR / PF / Avg) | INV8H (N / WR / PF / Avg) | Executed Status Counts |
| :--- | :---: | :---: | :---: | :--- |
| EX0: v9-UNIFIED-C3M2 Taker Control | 145 / 48.3% / 1.35 / +1.57% | 200 / 48.0% / 1.33 / +1.15% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'TAKER': 345}` |
| EX1: 3m Post-Only 0.00*ATR -> Taker FB | 145 / 48.3% / 1.41 / +1.81% | 200 / 49.5% / 1.42 / +1.40% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'MAKER': 339, 'NO_1M_FALLBACK': 2, 'TAKER_FB': 4}` |
| EX2: 15m Post-Only 0.15*ATR -> Taker FB | 144 / 47.2% / 1.25 / +1.16% | 199 / 48.2% / 1.37 / +1.23% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'MAKER': 267, 'TAKER_FB': 75, 'NO_1M_FALLBACK': 1}` |
| EX3: 50/50 Split Taker + 15m 0.20*ATR Lim | 145 / 49.0% / 1.43 / +1.88% | 200 / 50.5% / 1.46 / +1.49% | 45 / 53.3% / 2.73 / +3.46% | `{'INV8H_MAKER': 45, 'SPLIT_FULL': 251, 'SPLIT_HALF': 92, 'NO_1M_FALLBACK': 2}` |

## 4. Raw Candidate-Pool Execution Telemetry (`1,450` OOS Candidates)

- **1m Bar Coverage:** `1387/1450` (`95.7%`) exact 1m bar matches at `k+1` open (`NO_1M_FALLBACK` defaults conservatively to `EX0` market taker).
- **`EX1` (3m Post-Only `0.00*ATR`):** `{'MAKER': 1371, 'NO_1M_FALLBACK': 63, 'TAKER_FB': 16}` | Avg entry price improvement vs market open: `-1.2` bps.
- **`EX2` (15m Post-Only `0.15*ATR`):** `{'MAKER': 1063, 'NO_1M_FALLBACK': 63, 'TAKER_FB': 321, 'CANCELLED': 3}` | Avg entry price improvement vs market open: `+1.2` bps.
- **`EX3` (50/50 Split + 15m `0.20*ATR`):** `{'SPLIT_FULL': 980, 'NO_1M_FALLBACK': 63, 'SPLIT_HALF': 407}` | Avg entry price improvement vs market open: `+17.6` bps.
