# Red-Team Part 11: Orthogonal Leg 4 & Leg 5 Discovery Report

**Verdict:** **NO FULL 20/20 GATE PASS — SEE STANDALONE & SYNERGY AUTOPSIES BELOW**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, scanned `186` coins natively inside `token_scanner_cache_red/`.  
**Standalone Gate:** Positive `REAL`, `STRESS`, and `BRUTAL (120b)`, `STRESS PF >= 1.25`, `Breakeven >= +120 bps`.  
**Portfolio Synergy Gate:** Beat `v9-UNIFIED-C3M2` (`+135.7%` STRESS, `+8.70` Calmar, `+78.8%` 120b), `MaxDD <= 12.5%`, and `20/20` seed dominance.

## 1. Standalone Candidate Leg Performance (10-Slot Pool, `seed=123`)

| Candidate Leg | Gate | N | WR (STR) | PF (STR) | Breakeven | REAL | STRESS | BRUTAL (120b) | MaxDD (STR) | Corr vs v9 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| L4A: Bull Squeeze Pullback Long (fr<=-10, Poker8) | **FAIL** | 123 | 23.6% | 0.58 | **-209.6b** | -27.1% | -29.7% | -33.9% | 31.47% | -0.03 |
| L4B: Bull SFP/Wick Pullback Long (fr<=0) | **FAIL** | 403 | 33.0% | 0.90 | **+28.1b** | -7.7% | -18.2% | -33.1% | 42.69% | -0.02 |
| L5A: 15m 24h-Low Sweep Reclaim Long (0.35*ATR) | **FAIL** | 2534 | 38.4% | 0.61 | **-20.0b** | -70.2% | -84.2% | -90.0% | 86.18% | -0.03 |
| L5B: 15m Blowoff 24h-High Sweep Short (0.35*ATR) | **FAIL** | 32 | 40.6% | 1.08 | **+91.6b** | +1.9% | +1.1% | -1.1% | 5.20% | -0.05 |

## 2. Unified Portfolio Synergy with `v9-UNIFIED-C3M2` (`seed=123` & 20-Seed MC)

| Portfolio | Gate | Total N | +Leg N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL (120b) | MC20 Wins (STR / Calm / 120b) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **B0: v9-UNIFIED-C3M2 Control** | **BASE** | 390 | 0 | +174.8% | +135.7% | 11.95% | +8.70 | +2.90 | +78.8% | **BASE** |
| v9 + L4A | **FAIL** | 507 | +122 | +87.8% | +55.5% | 18.46% | +2.40 | +1.42 | +11.4% | **0/20 / 0/20 / 0/20** |
| v9 + L4B | **FAIL** | 757 | +371 | +157.8% | +98.2% | 27.07% | +2.83 | +1.70 | +25.3% | **0/20 / 0/20 / 0/20** |
| v9 + L5A | **FAIL** | 1858 | +1478 | +50.7% | -10.4% | 47.54% | -0.18 | -0.12 | -75.8% | **0/20 / 0/20 / 0/20** |
| v9 + L5B | **FAIL** | 422 | +32 | +180.5% | +138.6% | 11.95% | +8.88 | +2.92 | +77.1% | **20/20 / 18/20 / 0/20** |
