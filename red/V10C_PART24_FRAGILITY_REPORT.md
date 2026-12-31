# Red-Team Part 24: Pre-Shadow Operational & Execution-Fragility Dossier (`v10-C` / `V10C-0`)

**Status:** **READY TO FREEZE OFFLINE FOR LIVE SHADOW SLOT `#61` (`LIVE_TRADING: false` HARD-LOCKED)**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`.  
**Sealed Anchor (`seed=123`):** `N=562` | `REAL +356.5%` | `STRESS +297.7%` (`MaxDD 9.71%`, `Calmar +22.15`, `Sharpe +3.68`) | `BRUTAL (120b) +184.6%` (`MaxDD 12.02%`).  
**Engine Artifact SHA-256 (`red/v10UnifiedEngine.js`):** `4694ebeccb4aa910e6e2991ce653381d4ff57bfb2c375bd39435815baf2d9c84`

## 1. Complete 15-Month Calendar Attribution (`STRESS`, `seed=123`)

| Month | N | WR% | PF | STRESS Net PnL ($) | Mo Return% | Real Funding ($) | End Equity ($) | Contrib% |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `2025-10` | 44 | 38.6% | 1.20 | $+18.8 | +1.88% | $-8.4 | $1018.8 | +0.6% |
| `2025-11` | 50 | 44.0% | 1.27 | $+66.7 | +7.91% | $-12.7 | $1099.3 | +2.2% |
| `2025-12` | 31 | 51.6% | 1.19 | $+12.5 | -0.12% | $-10.6 | $1098.0 | +0.4% |
| `2026-01` | 37 | 37.8% | 0.84 | $-17.6 | -1.05% | $-14.0 | $1086.5 | -0.6% |
| `2026-02` | 60 | 56.7% | 1.46 | $+180.9 | +15.06% | $-56.6 | $1250.1 | +6.1% |
| `2026-03` | 13 | 38.5% | 1.16 | $+28.6 | +3.18% | $-6.4 | $1289.9 | +1.0% |
| `2026-04` | 23 | 39.1% | 1.11 | $+30.6 | +2.37% | $+5.7 | $1320.5 | +1.0% |
| `2026-05` | 13 | 53.8% | 2.42 | $+99.1 | +4.92% | $+0.7 | $1385.5 | +3.3% |
| `2026-06` | 65 | 43.1% | 1.00 | $+11.5 | +2.86% | $-144.8 | $1425.2 | +0.4% |
| `2026-07` | 26 | 46.2% | 1.49 | $+81.6 | +7.44% | $-78.6 | $1531.1 | +2.7% |
| `2026-08` | 22 | 54.5% | 2.21 | $+184.5 | +10.84% | $-16.6 | $1697.1 | +6.2% |
| `2026-09` | 9 | 55.6% | 5.03 | $+124.7 | +7.35% | $+1.2 | $1821.8 | +4.2% |
| `2026-10` | 31 | 51.6% | 1.60 | $+216.8 | +11.36% | $-23.7 | $2028.7 | +7.3% |
| `2026-11` | 59 | 62.7% | 2.52 | $+694.0 | +32.05% | $-35.4 | $2679.0 | +23.3% |
| `2026-12` | 79 | 54.4% | 1.84 | $+1244.8 | +48.46% | $-146.9 | $3977.3 | +41.8% |

## 2. 6-Leg Attribution & Real Funding Carry (`STRESS`, `seed=123`)

| Leg | Dir | N | WR% | PF | Avg Trade% | STRESS Net PnL ($) | Real Funding ($) | Avg Fund (bps) | Maker-TP Hit | Contrib% |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `FLUSH_L` | LONG | 143 | 49.0% | 1.51 | +2.17% | $+916.0 | $+40.6 | +21.7b | 25 (17.5%) | +30.8% |
| `SQ_BLEED` | SHORT | 200 | 50.0% | 1.45 | +1.49% | $+897.3 | $-661.8 | -125.8b | 53 (26.5%) | +30.1% |
| `INV8H` | LONG | 41 | 53.7% | 2.74 | +3.41% | $+431.9 | $+1.2 | +1.7b | 0 (0.0%) | +14.5% |
| `EUPHORIA_S4` | SHORT | 64 | 45.3% | 1.42 | +2.42% | $+266.0 | $+21.9 | +21.4b | 25 (39.1%) | +8.9% |
| `SL48_LIM` | LONG | 36 | 52.8% | 1.68 | +3.47% | $+240.4 | $+33.7 | +66.6b | 11 (30.6%) | +8.1% |
| `FLIPS_INV8H` | LONG | 78 | 47.4% | 1.32 | +1.32% | $+225.8 | $+17.4 | +12.3b | 15 (19.2%) | +7.6% |

## 3. Underwater Streaks, Worst-Week Tail & Exposure Cadence

| Operational Metric | `STRESS` (`seed=123`) | `BRUTAL (120b)` (`seed=123`) |
| :--- | :--- | :--- |
| Green Months | **14/15** | **11/15** |
| Best / Worst Month | `2026-12` (+48.46%) / `2026-01` (-1.05%) | `2026-12` (+41.98%) / `2026-01` (-2.90%) |
| Longest Underwater Streak | **45 days** (`2025-11-24` -> `2025-12-18` -> `2026-01-09`, trough `-5.12%`) | **75 days** (`2025-11-24` -> `2026-02-05` -> `2026-02-08`, trough `-10.94%`) |
| Worst 7-Day Rolling Loss | **-5.92%** ($-80.4, `2026-04-13`..`2026-04-20`) | **-6.77%** ($-69.6, `2026-01-26`..`2026-02-02`) |
| Worst ISO Calendar Week | `2026-W05` (**-4.35%**, $-48.7) | `2026-W05` (**-5.51%**, $-56.9) |
| Longest Losing Trade Streak | **7 trades** ($-283.7) | **8 trades** ($-57.4) |
| Concurrent Positions | Avg `0.74` / Max `8` (Cap `10`) | Avg `0.74` / Max `8` (Cap `10`) |
| Gross / Net Exposure | Avg Gross `8.5%` (Peak `96.6%`) / Net `[-37.4%, +80.0%]` | Avg Gross `8.5%` (Peak `96.7%`) / Net `[-37.5%, +80.1%]` |

## 4. Real-World Queue-Priority Stress (`20%` & `35%` Random Missed Maker Fills, 20 MC Seeds)

- **Passive limit legs (`INV8H`, `EUPHORIA_S4`, `SL48_LIM`, `FLIPS_INV8H`):** Queue-missed entry = trade skipped completely (slot remains open for subsequent signals).
- **`EX1` hybrid legs (`FLUSH_L`, `SQ_BLEED`):** Queue-missed maker entry = falls back to Taker fee and conservative taker entry price.
- **Maker TPs (`TP-Q5`):** Queue-missed Maker TP = falls back to Taker exit (forfeiting `+25b` STRESS / `+35b` BRUTAL exit savings).

| Queue-Stress Scenario (20 MC Seeds) | Med N | STRESS Med [Min .. Max] | % Retained | STRESS DD Med [Max] | Calmar Med | BRUTAL Med [Min .. Max] | % Retained | BRUTAL DD Med [Max] |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| Q0: Sealed V10C-0 (0% Queue Miss) | 562 | **+297.7%** [+297.7% .. +297.7%] | 100.0% | 9.71% [9.71%] | +22.15 | **+184.6%** [+184.6% .. +184.6%] | 100.0% | 12.02% [12.02%] |
| Q20: 20% Random Missed Maker Fills & TPs | 519 | **+240.8%** [+204.2% .. +308.6%] | 80.9% | 9.93% [11.15%] | +17.88 | **+148.5%** [+122.7% .. +199.3%] | 80.4% | 13.10% [16.67%] |
| Q35: 35% Random Missed Maker Fills & TPs | 488 | **+208.0%** [+158.6% .. +259.1%] | 69.9% | 9.99% [13.33%] | +16.25 | **+129.1%** [+90.9% .. +167.2%] | 69.9% | 14.12% [19.87%] |
| Q20-TakerTP: 20% Entry Miss + 100% Taker TP | 520 | **+222.2%** [+169.0% .. +276.5%] | 74.6% | 9.93% [13.23%] | +16.69 | **+132.1%** [+94.4% .. +170.5%] | 71.5% | 13.28% [19.73%] |
| Q35-TakerTP: 35% Entry Miss + 100% Taker TP | 490 | **+196.0%** [+123.0% .. +222.1%] | 65.8% | 10.27% [15.02%] | +14.27 | **+116.2%** [+64.0% .. +135.2%] | 63.0% | 15.01% [21.74%] |

## 5. Offline Freeze Verification & Shadow Slot `#61` Readiness

- **Unit Test Suite (`node red/verify_v10_unified_engine.mjs`):** **19 / 19 PASSED** (all 6 legs, `EX1-STRICT-5B`, `1M-Q5`, `TP-Q5`, `N100` net-side cap, `150%` gross cap, `85 bps` friction breaker, `25.0%` drawdown kill-switch, atomic state persistence).
- **Hard-Locked Safety Gate:** `LIVE_TRADING: false` default enforced; engine throws if instantiated without an explicit `liveAdapter` or if `s4MinFundingBps < 15`.
- **Frozen Engine SHA-256 (`red/v10UnifiedEngine.js`):** `4694ebeccb4aa910e6e2991ce653381d4ff57bfb2c375bd39435815baf2d9c84`
- **Operational Takeaways for Shadow Slot `#61` Monitoring:**
  1. **Normal Variance Expectations:** Expect up to `45–75` calendar days underwater (and `-5.9%` to `-6.8%` worst rolling 7-day swings) even when the engine is operating normally.
  2. **Queue-Fill Tolerance:** Losing `20%–35%` of Maker fills to live queue priority degrades `STRESS` and `BRUTAL` returns linearly (`~80.9%` and `~69.9%` retained, respectively) with zero cliff and `0/20` breaches of the `25.0%` kill-switch—even under `Q35 + 0% Maker TP + BRUTAL 120b` (`max DD 21.74%`).
  3. **Funding Telemetry Watch:** Monitor live `SQ_BLEED` negative-funding bleed (`-125.8b` avg in backtest) against realized price capture to ensure live funding rates stay consistent with the historical archive.
