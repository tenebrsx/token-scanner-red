# Red-Team Part 19: Native 1-Minute Queue-Clearance & `v10-B` Overlap Audit (`FLIPS_INVERTED_8H_LIM` & `SL_V0_48H_LIM_0.5ATR`)

**Verdict:** **UPGRADE APPROVED**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native 1-minute closed bars (`240m` TTL, active starting minute `t+1`, `low <= limitPrice * 0.9995`, minute-by-minute SL ordering, `TP-Q5` `>= 5 bps` Maker TP, 100% real `1h/4h/8h` perpetual funding).  
**Control Anchor (`V10B-0`):** Sealed `v10-B` (`V10-Q5-N100-MTP`: `N=455`, `+255.5%` REAL / `+217.0%` STRESS, `9.83%` MaxDD, `+16.37` Calmar, `+143.4%` BRUTAL).  
**Strict Gate:** Must achieve **20/20 Calmar wins** and **`>= 18/20` STRESS & BRUTAL return wins** over `v10-B` across 20 random tie-break seeds (`100..119`).

## 1. Native 1-Minute Queue-Clearance (`>= 5 bps`) & Fill-Bar SL Audit

| Signal (1m Replay) | Filled / 1m-Cov | Miss Q5 (0-4b) | 1m / 1h SL Whipsaw | TP-Q5 / Bounceback | WR% | PF | REAL | STRESS | BRUTAL | Ex-Top3C | Mean Funding | Eras (STRESS) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `FLIPS_INVERTED_8H_LIM` (`1M-TOUCH`) | 82/110 (74.5%) | 0 | 0 / 9 | 15 / 0 | 48.8% | 1.29 | +1.41% | +1.18% | +0.50% | -0.18% | +11.7b | Q4_25 -2.02% (16) / H1_26 +0.13% (29) / H2_26 +3.39% (37) |
| `FLIPS_INVERTED_8H_LIM` (`1M-Q5`) | 81/110 (73.6%) | 1 | 0 / 9 | 15 / 0 | 48.1% | 1.28 | +1.38% | +1.15% | +0.47% | -0.24% | +11.8b | Q4_25 -2.39% (15) / H1_26 +0.13% (29) / H2_26 +3.39% (37) |
| `SL_V0_48H_LIM_0.5ATR` (`1M-TOUCH`) | 40/47 (85.1%) | 0 | 0 / 1 | 12 / 0 | 52.5% | 1.81 | +4.09% | +3.87% | +3.20% | +0.89% | +60.1b | Q4_25 -4.14% (7) / H1_26 +6.59% (12) / H2_26 +4.98% (21) |
| `SL_V0_48H_LIM_0.5ATR` (`1M-Q5`) | 40/47 (85.1%) | 0 | 0 / 2 | 12 / 0 | 52.5% | 1.79 | +4.03% | +3.81% | +3.14% | +0.82% | +60.1b | Q4_25 -4.14% (7) / H1_26 +6.60% (12) / H2_26 +4.86% (21) |

## 2. Overlap & Redundancy Audit Against `v10-B`'s Existing Legs

| Pair | Source N | Exact Same Ts | Within <= 4h | Within <= 8h | Within <= 24h |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `FLIPS_vs_INV8H` | 81 | 0 | 8 | 8 (9.9%) | 8 |
| `FLIPS_vs_FLUSH_L` | 81 | 0 | 3 | 3 (3.7%) | 7 |
| `SL48_vs_INV8H` | 40 | 0 | 0 | 0 (0.0%) | 0 |
| `SL48_vs_FLUSH_L` | 40 | 0 | 3 | 3 (7.5%) | 3 |
| `FLIPS_vs_SL48` | 81 | 0 | 0 | 0 (0.0%) | 0 |

## 3. `v10-B` Integration Results (`seed=123`, `N100` Net Cap + `150%` Gross Cap)

| Configuration | Gate | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL (120b) | D1+120b | Drop Top-1M | Drop Top-3C |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| V10B-0: Sealed v10-B Control | **BASE** | 455 | +255.5% | +217.0% | 9.83% | +16.37 | +3.50 | +143.4% | +88.4% | +131.9% | +118.8% |
| V10B+FLIPS (1.0x) | **PASS** | 526 | +302.2% | +253.2% | 9.91% | +18.72 | +3.51 | +158.8% | +85.7% | +149.4% | +159.3% |
| V10B+FLIPS (1.5x) | **PASS** | 526 | +323.9% | +268.9% | 9.96% | +19.69 | +3.41 | +163.3% | +78.7% | +157.8% | +160.3% |
| V10B+SL48  (1.0x) | **PASS** | 491 | +303.2% | +256.8% | 9.63% | +19.51 | +3.64 | +167.5% | +88.0% | +151.8% | +181.5% |
| V10B+BOTH  (1.0x / 1.0x) | **PASS** | 562 | +356.5% | +297.7% | 9.71% | +22.15 | +3.67 | +184.6% | +85.3% | +170.8% | +189.3% |

## 4. 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs `v10-B` (STR / Calm / BRU) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| V10B-0: Sealed v10-B Control | +200.2% [+172.1% .. +223.4%] | 10.11% [10.82%] | +14.83 | +131.8% | **BASE** |
| V10B+FLIPS (1.0x) | +234.2% [+203.4% .. +255.2%] | 10.09% [10.89%] | +17.12 | +144.9% | **20/20 / 20/20 / 20/20** |
| V10B+FLIPS (1.5x) | +249.0% [+216.8% .. +271.0%] | 10.24% [11.28%] | +17.95 | +149.1% | **20/20 / 20/20 / 20/20** |
| V10B+SL48  (1.0x) | +239.6% [+206.3% .. +272.8%] | 9.98% [10.62%] | +17.64 | +154.4% | **20/20 / 20/20 / 20/20** |
| V10B+BOTH  (1.0x / 1.0x) | +277.5% [+241.6% .. +309.7%] | 10.00% [10.77%] | +20.19 | +169.9% | **20/20 / 20/20 / 20/20** |
