# Red-Team Part 12: Short-Side Blowoff & Overheated-Long Fade Discovery (`S1`–`S4`)

**Verdict:** **SHORT-SIDE LEG 4 APPROVED (v9 + S4)**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, scanned `186` coins natively inside `token_scanner_cache_red/`.  
**Standalone Gate:** Positive `REAL`, `STRESS`, and `BRUTAL (120b)`, `STRESS PF >= 1.25`, `Breakeven >= +120 bps`.  
**Portfolio Synergy Gate:** Beat `v9-UNIFIED-C3M2` (`+135.7%` STRESS, `+8.70` Calmar, `+78.8%` 120b), `MaxDD <= 12.5%`, and `20/20` seed dominance.

## 1. Standalone Short-Side Blowoff Performance (`seed=123`)

| Candidate Leg | Gate | N | WR (STR) | PF (STR) | Breakeven | REAL | STRESS | BRUTAL (120b) | MaxDD (STR) | Corr vs v9 |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| S1: INV_SL_8H Mirror Short (+0.50*ATR 1m) | **FAIL** | 33 | 54.5% | 0.81 | **-27.3b** | -1.8% | -2.6% | -4.9% | 5.19% | -0.04 |
| S2: Blowoff Pump+PosFR Exhaustion (+0.35*ATR) | **FAIL** | 204 | 38.2% | 1.04 | **+78.4b** | +9.1% | +3.7% | -10.1% | 18.12% | +0.02 |
| S3: Parabolic Climax Vol+CLV Fade (+0.35*ATR) | **FAIL** | 353 | 37.4% | 0.95 | **+14.7b** | -6.8% | -14.7% | -33.3% | 40.76% | +0.08 |
| S4: Extreme PosFR (>=+15b) 45m Stall (+0.25*ATR) | **PASS** | 64 | 46.9% | 1.36 | **+254.2b** | +15.0% | +13.2% | +8.2% | 8.97% | +0.02 |

## 2. Unified Portfolio Synergy with `v9-UNIFIED-C3M2` (`seed=123` & 20-Seed MC)

| Portfolio | Gate | Total N | +Leg N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL (120b) | MC20 Wins (STR / Calm / 120b) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **B0: v9-UNIFIED-C3M2 Control** | **BASE** | 390 | 0 | +174.8% | +135.7% | 11.95% | +8.70 | +2.90 | +78.8% | **BASE** |
| v9 + S1 | **FAIL** | 420 | +30 | +172.4% | +131.8% | 11.95% | +8.46 | +2.77 | +72.3% | **0/20 / 1/20 / 0/20** |
| v9 + S2 | **FAIL** | 593 | +203 | +203.8% | +147.7% | 16.12% | +6.98 | +2.47 | +63.2% | **20/20 / 0/20 / 0/20** |
| v9 + S3 | **FAIL** | 740 | +352 | +147.9% | +95.0% | 22.81% | +3.25 | +1.56 | +16.0% | **0/20 / 0/20 / 0/20** |
| v9 + S4 | **PASS** | 454 | +64 | +213.2% | +164.4% | 11.95% | +10.41 | +3.00 | +92.1% | **20/20 / 20/20 / 20/20** |
