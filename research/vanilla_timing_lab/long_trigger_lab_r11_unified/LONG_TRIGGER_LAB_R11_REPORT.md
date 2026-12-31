# Long R11 — Unified Single-Account Engine & Stronger-Than-R10 Showdown Report

> **Status: `UNIFIED_PIPELINE_FIXTURE_VERIFIED_NO_MARKET_PROOF`.** Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r11_unified/` (**`~60 KB` total**). Post-reboot host calm (`load 3.41`, `43 GiB` disk free). **`9/9` protected SHA-256 hashes unchanged (`mismatches = 0`)**. Peak **`RSS = 85.4 MB`** (`22.8s`, `--max-old-space-size=64`). Zero network, archive/pilot reads, restarts, collectors, live/paper changes, or orders.
>
> **Conservative Trial Ledger:** `666` global (`535` Long). **Target (`$262,144,000` compounding):** `UNPROVEN`.

---

## 1. Changepoint Showdown (`R8` vs `R10A` vs `R11A` vs `R11B`, Seed `1001` Cal → `2002` OOS)

| Architecture | `h` | `IID` | `AR(1)` | `t(3)` | `GARCH` | **`CRYPTO_HELL`** | `FAST` | `MED` | **`SLOW`** | `DEC8` | `1-BAR FA` |
|---|---:|---:|---:|---:|---:|---:|---|---|---|---|---:|
| **`R8_REF`** *(CUSUM)* | `4.01` | `620` | **`1,008`** | **`8,064`** | **`576`** | **`1,008`** | `100%/5.36` | **`100%/8.46`** | `92%/31.85` | `82%` | **`2.0%`** |
| **`R10A_HYBRID`** *(max-NW SR 2b)* | `5.29` | **`853`** | `404` | `7,680` | `480` | `404` | `100%/5.92` | `100%/8.56` | **`100%/24.68`** | `80%` | **`2.0%`** |
| **`R11A_MAD_GARCH_2SCALE_CUSUM_2BAR`** | `2.88` | `349` | **`853`** | `7,680` | `404` | **`853`** | **`100%/5.04`** | `100%/10.36` | `100%/27.82` | **`84%`** | `6.0%` |
| `R11B_CONSENSUS_PARAM_RANK` *(IUT)* | `2.38` | `591` | `591` | `7,680` | `512` | `452` | `100%/5.98` | `100%/8.60` | `86%/26.05` | `78%` | `4.0%` |

- **`R11A` doubled `R10A`'s `AR(1)` & `CRYPTO_HELL` safety (`404 → 853`)** while beating `R8` on `FAST` (`5.04` vs `5.36`), `SLOW` (`100%/27.82` vs `92%/31.85`), and `DEC8` (`84%` vs `82%`). *Honest tradeoff:* `R11A` had lower OOS `IID` (`349`), slower `MED` (`10.36`), and `6%` `1-BAR FA` vs `R8`/`R10A` (`2%`).
- **`R11B` (param ∩ rank IUT)** achieved exact `IID = AR(1)` stability (`591 / 591`) — cleanest invariance, lower `SLOW` recall (`86%`).
- **Carry forward the Pareto pair (`R8_REF` + `R11A` / `R10A`)** to real fresh data rather than forcing a synthetic winner.

---

## 2. Nasty Pathway Stress Suite (`6/6` Clean) & Robust `C3` Upgrade
- `OLS_LEVERAGE_TRAP`: `C2_OLS = 0`, **`C3_ROBUST = 0`** *(uses `median(altR/btcR)`, structurally immune to single-bar leverage spikes regardless of size!)*.
- `NOISY_RS_LEADER`: **`C3_ROBUST = 1`** (fires cleanly under Gaussian jitter!).
- `SPOOF_PREM_FLUSH` (`-80 bps` panic discount): `B = 0` (blocked!).
- `STALE_OI` (`20m` old) & `VENUE_MIX` (`MEXC` inside `BINANCE_USDM`): both **`HARD_RESET_INVALID`**!

---

## 3. Entry Trigger Showdown at `0.20%` vs Harsh `2.0%` SL Overshoot (`7` Archetypes)

| Stop Overshoot Slip | `T0_IMMEDIATE` | **`T1_BAYES_V2`** | `T3B_SPLIT_COILSTOP` | `T4_ADAPTIVE_MICRO_SCOUT` *(abandoned!)* |
|---|---:|---:|---:|---:|
| **`0.20%` slip (optimistic)** | `+1.50%` | `+1.90%` | **`+1.97%`** | `+1.65%` |
| **`2.00%` slip (repo stress!)** | `+1.50%` | **`+1.90%`** | `+1.56%` | `+1.55%` |

- **`T4_ADAPTIVE_MICRO_SCOUT_V1` ABANDONED:** waiting 1m missed `+3.4%` on `VERTICAL_GAPOUT` while `m=1` still let `CHOP_WHIPSAW` and `ICEBERG_FAKEOUT` scouts enter and hit `2.0%` stop overshoot (`+1.55%` vs `T1`'s `+1.90%`).
- **`T1_BAYES_V2` stands UNDEFEATED** under conservative `2.0%` SL overshoot (`+1.90%` across the 7 synthetic archetypes; pair with `T0_IMMEDIATE` baseline on fresh data to measure real vertical-gapout base rate!).

---

## 4. Unified Single-Account End-to-End Pipeline ([pipeline_r11.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/pipeline_r11.mjs))
- **Zero-silo E2E smoke test:** validated `15m` + `BTCUSDT` bars → `3` orthogonal pathways (`A_TRAPPED_SHORT_V3`, `B_FLUSH_RECLAIM_V1`, `C3_ROBUST_RS_V3`) → decoupled `isPositionOpenFn` lock → strictly post-receipt `resolveExecutableEntryR6b` → exact fixed-qty settlement-mark funding (`1/2/4/8h` active `iv`, `±15s` + intrabar SL/TP bounds) + actual exit fees (`simulateExactPositionR6b`) → immediate `closePosAt` `15%` synced MTM kill + `capToCurrentEquity` (`simulatePortfolioR7`).
- **Result:** `E2E_TRADES = 1 | port.n = 1 | finalEq = $999.96 |` **`accountingErr = 0.00e+0`**!

### Artifacts
- [LONG_TRIGGER_LAB_R11_REPORT.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/LONG_TRIGGER_LAB_R11_REPORT.md) · [r11_experiment_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/r11_experiment_results.json)
- [lab_r11.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/lab_r11.mjs) · [pipeline_r11.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/pipeline_r11.mjs) · [run_and_test_r11.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/run_and_test_r11.mjs)
- [PREREG_LONG_LAB_R11.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/PREREG_LONG_LAB_R11.md) · [PREREG_LONG_LAB_R11.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/PREREG_LONG_LAB_R11.json)
- [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/protected_hashes_before.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r11_unified/protected_hashes_after.json) (`9/9` matched)
