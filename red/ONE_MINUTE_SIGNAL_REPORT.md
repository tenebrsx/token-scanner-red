# Red-Team Part 10: 1-Minute Signal Generation vs. Locked 15m `v9-UNIFIED-C3M2`

**Verdict:** **REJECT 1M SIGNAL GENERATION — FEE DRAG & NOISE CRUSH 1M EXPECTANCY VS 15M `v9-UNIFIED-C3M2`**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, scanned `185` coins natively on 1m closed bars inside `token_scanner_cache_red/`.  
**Execution & Sizing:** 10-slot equity pool (`eq / 10`), `t+1` open entry, conservative `40 bps` stop-slippage (`0.996`), exact funding accrual, `$10M+` rolling 24h volume filter.

## 1. Head-to-Head Comparison (`2025-10` to `2026-12` OOS)

| Strategy | Trades (N) | WR (40b) | PF (40b) | PF (70b) | Breakeven Ceiling | RAW (0b) Net% | REAL (40b) Net% | STRESS (70b) Net% | MaxDD (70b) | Calmar (70b) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **v9-UNIFIED-C3M2 (15m Locked Champion)** | 390 | 49.5% | 1.54 | 1.44 | ~+235 bps | — | **+174.8%** | **+135.7%** | **11.95%** | **+8.70** |
| M1-A: 1m Stretch+Vol Scalper (-2.5%/+4.5%, 60m) | 5760 | 42.8% | 0.66 | 0.51 | **-9.2 bps** | -74.0% | -99.0% | -99.0% | 99.00% | -0.99 |
| M1-A-ML: Causal 1m Ridge Top-25% Scalper | 3791 | 42.4% | 0.66 | 0.53 | **-12.2 bps** | -38.4% | -86.5% | -95.7% | 95.68% | -0.96 |
| M1-B: 1m Liq Wick Snapback (<= -4.5%, >=8x Vol) | 1447 | 46.6% | 0.79 | 0.67 | **-6.5 bps** | -10.8% | -50.0% | -67.6% | 67.69% | -0.88 |

## 2. Structural Autopsy (Why 1m Signals Fail vs. 15m Signals)

- **`M1-A: 1m Stretch+Vol Scalper (-2.5%/+4.5%, 60m)`** (raw candidates=`16519`, executed=`5760`): Gross 0-bps avg trade = `-9.2` bps (`RAW 0b = -74.0%`), collapsing to `-99.0%` at `REAL (40b)`, `-99.0%` at `STRESS (70b)`, and `-99.0%` at `BRUTAL (120b)`. Exit breakdown: `{'TIME': 2759, 'SL': 2196, 'TP': 805}`.
- **`M1-A-ML: Causal 1m Ridge Top-25% Scalper`** (raw candidates=`4153`, executed=`3791`): Gross 0-bps avg trade = `-12.2` bps (`RAW 0b = -38.4%`), collapsing to `-86.5%` at `REAL (40b)`, `-95.7%` at `STRESS (70b)`, and `-99.0%` at `BRUTAL (120b)`. Exit breakdown: `{'TIME': 1482, 'SL': 1644, 'TP': 665}`.
- **`M1-B: 1m Liq Wick Snapback (<= -4.5%, >=8x Vol)`** (raw candidates=`1563`, executed=`1447`): Gross 0-bps avg trade = `-6.5` bps (`RAW 0b = -10.8%`), collapsing to `-50.0%` at `REAL (40b)`, `-67.6%` at `STRESS (70b)`, and `-84.3%` at `BRUTAL (120b)`. Exit breakdown: `{'SL': 620, 'TP': 320, 'TIME': 507}`.
