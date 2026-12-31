# Long / Short Trigger Lab R22 — Blind `Q4 2026` Reality Check & Unified `24`-Month (`154.2M`-Bar) Ledger

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/` (strictly additive; `0` edits to `src/`, `data/`, `docs/`, `v4_3/`, wallets, prior labs `R1–R21`, or Git)
- **Protected hashes:** **`8/8` matched, `mismatches = 0`** ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/protected_hashes_after.json)).
- **Data fidelity:** **ZERO overlap with R21 (`2025-01 .. 2026-09`)!** **`341` non-equity coins**, **`16,479,748` exact chronological `1-MINUTE` bars** (`2026-09-28 .. 2026-12-26`: `2.22M` from `hires_s3` `Sep28–Nov25` + `14.26M` from `30d_1m_coins` `Nov26–Dec26`), **`0` missing marks**, `0` swaps, peak RSS `226 MB`, lab dir **`388 KB`**.
- **Trial ledger:** `+0` new strategies (frozen blind OOS test of R21 arms -> stays **`701` global / `570` Long**).
- **Verdict:** **`NO_LIVE_PROMOTION`.** Blind `Q4 2026` **validated our `DSR = 0.391` caution**: `R20C` lost to post-entry negative-funding short squeezes (`EUL`, `IOTX`, `MEME` paying `-11%..-30%` funding!) and `C6_12H_FNG_LT40` sat flat (`-0.063%`, `0` liqs, `DD=5.62%`). Across **ALL `24` months (`154,158,062` exact `1m` bars)**, **`C6_12H_FNG_LT40` (`0` liqs / `1,285` trades, `PF=1.63`, `exT10=+1.125%`)** remains the **most durable borrow-free directional shadow candidate**, while **`DN_CARRY` (`61/62 = 98.4%` WR, blocked on live borrow inventory/APR)** remains the #1 sharpest edge found across `22` rounds.

---

## 1. Sacred Blind `Q4 2026` Results (`2026-09-28 .. 2026-12-26`, `341` Coins, `16.48M` `1m` Bars)

| Frozen Arm (`1×` iso `NO SL`, `maxPer60m=3`) | `n` (`c`, `liqs`) | `WR%` | `mean%` (`dir%` / `fund%`) | `med%` / `trm5%` | `dayT` | `2×` / `+1m` / `INV` | `exT1` / `exT3` / `exT5` | `PF2_C` (`DD_C / ADV`, `k`) / `PF3_C` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `C6_12H_RAW` | `386` (`253`, **`0`**) | `49.2%` | `+0.012%` (`-0.07%` / `+0.08%`) | `-0.12%` / `+0.14%` | `-0.57` | `-0.39%` / `-0.38%` / `-1.01%` | `-0.18% / -0.53% / -0.81%` | `$962.05` (`6.06/6.08%`, `false`) / `$943.07` |
| `C6_12H_FNG_LT40` | `378` (`251`, **`0`**) | `48.7%` | `-0.063%` (`-0.15%` / `+0.08%`) | `-0.16%` / `+0.08%` | `-1.23` | `-0.46%` / `-0.47%` / `-0.94%` | `-0.26% / -0.62% / -0.91%` | `$961.09` (`5.62/5.64%`, `false`) / `$941.64` |
| `R20C_12H_RAW` | `66` (`54`, `1`) | `62.1%` | `-1.779%` (`-0.33%` / **`-1.45%`**) | `+6.01%` / `+0.82%` | `-0.57` | `-2.17%` / `-1.67%` / `+0.87%` | `-2.61% / -3.76% / -4.69%` | `$976.51` (`4.83/4.90%`, `false`) / `$964.77` |
| `R20C_12H_FV` | `59` (`48`, `1`) | `62.7%` | `-2.274%` (`-1.17%` / **`-1.11%`**) | **`+6.38%`** / `-0.21%` | `-0.75` | `-2.67%` / `-2.37%` / `+1.34%` | `-3.23% / -4.58% / -5.68%` | `$973.17` (`4.95/5.02%`, `false`) / `$959.75` |
| `R20C_24H_FV` | `58` (`47`, `3`) | `65.5%` | `-4.612%` (`-2.60%` / **`-2.00%`**) | **`+6.95%`** / `-2.20%` | `-0.66` | `-4.99%` / `-4.98%` / `+1.14%` | `-5.63% / -6.94% / -8.18%` | `$946.50` (`7.58/7.64%`, `false`) / `$919.76` |

- **`COMBO_12H_Q4` (`PF2`):** `$938.83` (`-6.12%`, `DD = 8.30% / 8.32%`, `kill = false`, `d3 = $906.98`, `PF3 = $908.25`).
- **`COMBO_24H_Q4` (`PF2`):** `$906.38` (`-9.36%`, `DD = 11.61%`, `kill = false`, `PF3 = $863.28` **KILLED**).
- *Chained fixed-`$1k` `24m` diagnostic (`R21 × R22` `COMBO_12H` `PF2`):* `$1,473.15 × 0.93883 = $1,383.04` (`+38.3%` in `24m`, `~+1.36%/mo`).

---

## 2. Q4 2026 Forensic Autopsy ([r22_cycle2_autopsy_24m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/r22_cycle2_autopsy_24m.json))

1. **Why `R20C_12H_FV` lost `-2.27%` despite `WR = 62.7%` and `med = +6.38%`:**
   - The **`prevNorm8h >= -5 bps`** filter did **NOT** stop **post-entry** funding collapses! `15.25%` of `R20C_12H_FV` trades in Q4 paid `<= -2%` funding over the next `12h` (up from `8.81%` in R21; `maxNegFund = -13.48%` in `12h`, `-30.29%` in `24h`!).
   - Look at the exact culprits — **the SAME coins that made `DN_CARRY_80BP` rich in R19!**
     - `PORTALUSDT` (`prevN8=+0.01%`): **`-100%` liq!**
     - `EULUSDT` (`prevN8=+0.01%`): **`-78.57%` (`-65.1%` dir + `-13.48%` fund!)**
     - `BLESSUSDT` (`prevN8=+0.01%`): `-64.00%`
     - `IOTXUSDT` (`prevN8=+0.01%`): **`-55.41%` (`-44.0%` dir + `-11.43%` fund!)**
     - `MEMEUSDT` (`prevN8=+0.01%`): **`-27.25%` (`-13.8%` dir + `-13.49%` fund!)**
   - Even excluding the single liquidation (`n=58`), `R20C_12H_FV` in Q4 was `-0.589%` mean (`med=+6.79%`, `WR=63.8%`). Unhedged climax-fade Shorts stay fatally exposed to **post-entry negative-funding squeezes** (dynamic exit if live funding flips deeply negative is an untested future candidate!).
2. **Why `C6_12H_FNG_LT40` sat flat (`-0.063%`, `0` liqs):**
   - `205 / 378` trades (`54%`!) occurred on **`2026-12-04`** (`+0.87%`, `+$35.62`).
   - Low-liquidity entries `qvEn < $25k` (`n=79`) lost `-0.804%` while `qvEn >= $25k` (`n=299`) printed `+0.133%`. Worst day: `2026-11-28` (`-$15.13`).

---

## 3. Unified `24`-Month Scorecard (`2025-01-01 .. 2026-12-26`, **`154,158,062`** Exact `1m` Bars)

| Arm (`1×` iso `NO SL`) | `n` (`coins`, `days`, `liqs`) | `WR%` / `PF` | **`mean%`** (`dir%` / `fund%`) | `med%` / `trm5%` | `dayT` | `exTop5` (`med`) | `exTop10` (`med`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `C6_12H_RAW` | `2,551` (`462`, `546`, **`0`**) | `52.6%` / `1.32` | `+1.130%` (`+0.99%` / `+0.14%`) | `+0.44%` / `+0.61%` | `+1.66` | `+0.665%` (`+0.36%`) | `+0.362%` (`+0.27%`) |
| **`C6_12H_FNG_LT40`** | `1,285` (`365`, `311`, **`0`**) | **`57.0%`** / **`1.63`** | **`+2.334%`** (`+2.17%` / `+0.17%`) | **`+1.55%`** / **`+1.50%`** | `+1.88` | **`+1.574%`** (`+1.59%`) | **`+1.125%`** (`+1.44%`) |
| `R20C_12H_RAW` | `449` (`225`, `275`, `6`) | `63.0%` / `1.11` | `+0.756%` (`+1.58%` / `-0.88%`) | `+4.53%` / `+2.38%` | `+1.80` | `-0.235%` (`+3.81%`) | `-0.871%` (`+3.44%`) |
| `R20C_12H_FV` | `377` (`205`, `252`, `4`) | `64.5%` / `1.24` | `+1.566%` (`+2.09%` / `-0.54%`) | `+5.45%` / `+3.04%` | `+2.15` | `+0.432%` (`+4.65%`) | **`-0.249%`** (`+4.15%`) |
| `R20C_24H_FV` | `373` (`205`, `251`, `10`) | `68.1%` / `1.29` | `+2.263%` (`+3.21%` / `-0.97%`) | `+7.89%` / `+4.53%` | `+2.51` | `+1.086%` (`+7.11%`) | `+0.313%` (`+6.34%`) |

---

## 4. Bottom Line After `22` Rounds & `701` Conservative Global Trials
- **Original engine & wallets:** `8/8` protected hashes matched — 100% untouched.
- **Honest verdict on borrow-free directional trading (`154.2M` `1m` bars):**
  - Vanilla `8h` (`0.72` fb) bleeds (`-0.955%`, `dayT=-7.29`, `0/9` green).
  - Unhedged negative-funding Longs sit at an efficient no-arbitrage zero (`dir=-6.53%`, `fund=+6.53%`, `tot=+0.004%`).
  - Climax-spike Shorts (`R20C`) have a real `+5.45%..+7.89%` median fade **but** suffer lethal **post-entry negative-funding squeezes** (`-13%..-30%` funding + `1–2.7%` liquidations).
  - **Only durable borrow-free Long across `24` months:** **`C6_12H_FNG_LT40`** (`0` liqs / `2,551` raw trades, `PF=1.63`, `exTop10=+1.125%`, `med=+1.55%`, flat `-0.06%` / `DD=5.62%` in blind `Q4 2026`, `dayT=+1.88` — **`FORWARD_SHADOW_ONLY`**, never promoted live without fresh `2027` evidence!).
- **#1 overall edge discovered (`DN_CARRY`: `LONG perp + SHORT spot`, `prevNorm8h <= -0.8%` & `basis < -1%`):** **`61/62 = 98.4%` WR** (`46/47` real `spot1m` `Nov–Dec` + `15/15` `index1m` `May–Nov`), `13/14` notable coins margin-eligible (`FRAX`, `ID`, `ZRX` currently live at `10–31 bps` half-spread!). **Next real-world verification step:** check actual **borrow inventory & hourly borrow APR** on Binance Margin UI (or via owner-approved read-only authenticated check).

### Artifacts
- [01_r22_blind_q4_2026_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/01_r22_blind_q4_2026_1m.mjs) · [r22_blind_q4_2026_1m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/r22_blind_q4_2026_1m.json) · [02_r22_q4_autopsy_and_24m_ledger.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/02_r22_q4_autopsy_and_24m_ledger.mjs) · [r22_cycle2_autopsy_24m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/r22_cycle2_autopsy_24m.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r22_blind_q4_2026_and_scale/protected_hashes_after.json).
