# Long Trigger Lab R25 — Actual Live Wallet A ML Ensemble (`#35/#36/#37`) Exact `1m` Replay, Ablations & Upgrades

**Date:** 2026-12-29 (pre-`2026-12-29T12:28:00Z` cutoff; zero live/pilot outcome reads)
**Isolation:** Strictly additive in `research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m/` (`3.5 MB`, **`9/9` protected hashes matched, `mismatches = 0`**).
**Read-Only Imports:** Actual unmodified `evaluateToken()` (`src/engine/stateMachine.js`), `fitOnlineWalletABrain()`, `evaluateWalletAMlMonitor()`, `scoreScaleFreeMonV2()` (`src/engine/walletAMlMonitor.js`), and blind 2021–2024 `models/wallet_a_monitor_v2.json` (`57,524` rows, zero leak into 2025–2026).
**Datasets:**
- `15m` vault (`2025-07-01..2026-09-27`, `178` coins, `3,986` matched `A0` entries, causal hourly `flPct`/`brPct`, `0.72` spot proxy)
- Blind `30d` real `spot1m` (`2026-11-26..12-26`, `329` coins / `196` real spot, `783` matched `L1` live-parity entries, causal hourly `flPct`/`brPct`, exact `markByTime` settlements)
**Trial Ledger:** `714 / 583` (post-R24) → **`743` global / `612` Long** (`+9` Cycle 1, `+9` Cycle 2, `+7` Cycle 3, `+4` Cycle 4; Cycle 4b `+0` sanity check).

---

## Executive Verdict (Plain Language)

1. **`models/wallet_a_monitor_v2.json` (`MonV2`, trained blind on 2021–2024) is genuinely strong out-of-sample — it saves `+1.40%..+1.45%` on EVERY cut in BOTH datasets!**
   - `W4_MONV2_ONLY` (`P(SL) >= 0.55` alone, paired vs `#35 W0_BLIND_8H`):
     - `15m` (`3,986` trades): **`1,152` cuts saved `+1.446%` each (`+1,665.27%` total)** → `R40` `-1.407% → -0.989%` (`+0.418%/tr`).
     - Blind `30d` real `spot1m` (`783` trades): **`214` cuts saved `+1.401%` each (`+299.73%` total)** → `R40` `-1.281% → -0.898%` (`+0.383%/tr`).
   - **`SL_CAP_15` (`W3`)** also helped in both datasets (`15m`: `135` cuts, `+0.375%` each; `30d`: `11` cuts, **`+2.532%`** each).
   - **`#37` (`W2_LIVE_ML_24H_NOBE`)** is the best unmodified live Wallet A book (`15m`: **`+0.598%/tr`**, `+2,384.76%` total saved; `30d`: **`+0.619%/tr`**, `+484.73%` total saved). Critically, **`24h NO-BE` *without* `MonV2` (`W7`) is WORSE (`-0.232%/tr` on `15m`)** — the edge comes from **`MonV2` cutting bleeders while `NO-BE` lets winners reach `TP2`!**
   - **`M5` positioning-flip cut (`W5`)** was inconsistent (`15m`: `+162.83%` saved; blind `30d`: **`-45.49%` lost**; inside `W2` lost in both `-69.75%` / `-15.54%`).
   - **Live 16-feature online `Ridge+Logit` brain (`W6` trained on `R40+SL2`)** had **zero rank ordering on `15m` proxy** (`Q1=-0.894%` vs `Q4=-1.044%`), and only weak noisy ordering on `30d` real `spot1m` (`Q1=-1.472%` vs `Q4=-0.448%`).

2. **All Shorts & `#55 SS_INV_LONG_LIM10_8H` failed; black-box 13-feature Ridge failed random null:**
   - Every `STRONG_SHORT` and `FLIP_SHORT` execution upgrade (`E0..E8`) lost `-0.71% .. -3.79%` across both datasets.
   - `ShortClue` (`FLIP_SHORT` + `oiChg4>0` + `retailLS>=1.22` on `E6`): **`-0.717%` (`15m, t=-2.38, $866.46 K`)**, **`-2.201%` (`30d`)** → `KILLED`.
   - `#55` (`E9_SS_INV_LONG_LIM10_8H`): **`-1.328%` (`15m, n=680, $869.51 K`)**, `+0.141%` (`30d, n=43, exT1=-1.926%`) → `KILLED`.
   - Zero-peek 13-feature Ridge ML (`U2_MKT`, `U4_LIM10`, `pred > trainMedian`) **failed 1,000-draw random-half null** (`U2`: `randP=0.959` `OOS9m`, `0.932` `30d`; `U4`: `randP=0.428` `OOS9m`, `0.200` `30d`)!

3. **Biggest breakthrough — turning Wallet A `LONG` (`#53` + `#36 MonV2` + flushed/neg-funding `U5`) positive across BOTH `15m` AND blind `30d` real `spot1m`:**
   - Combining `#53` (`-1.5%` limit `4h`, `48h NO-BE`, `SL 12% / TP 25%`) + **`MonV2 >= 0.55` (`E6_LONG`)** lifted Wallet A `LONG` from **`-1.261% → +0.112%` (`15m`, `n=836`, `mk=+0.262%`)** and **`-1.048% → +0.918%` (`30d`, `n=397`, `mk=+1.069%`, `PF=1.31`)** — **BUT** notice limit-order adverse selection (`299` unfilled `15m` signals would have made **`+3.992%`** at market; `119` unfilled `30d` signals would have made **`+5.655%`** at market!).
   - **`U5_SIMPLE_RULE`** (`rsi14 <= 55 && norm8hBps <= 1 && oiChg4 <= 0` — selects **100% `CAPITULATION_FLIP`: `588/588` in `15m`, `36/36` in `30d`**, zero `STRONG_LONG`!), **`-1.0%` limit `4h`, `48h SL12/TP25`, `MonV2>=0.55`**:
     - `OOS9m` (`H1_26+Q3_26`, `n=356`): **`PF=1.35`, `+1.125%`, `t=+2.10`, `exT5=+0.239%`, `PF3w=$1,101.91 (DD=4.70%, 7/9 mo)`, `PF5w=$1,141.72`, `d10=$990.92`**.
     - `30d` real `spot1m` (`n=36`): **`PF=3.28`, `+4.230%`, `d40=+4.047%`, `p2x=+3.821%`, `exT5=+1.321%`, `PF3w=$1,041.50 (DD=1.10%)`, `PF5w=$1,069.16`, `d10=$993.40`**.
     - **`9/9` cells of the `3×3` grid (`rsi 50/55/60 × fr 0/1/2bp`) are positive in BOTH `15m` AND blind `30d`!** Especially **`fr <= 0` (`norm8hBps <= 0`)**: **`rsi55_fr0` → `+2.438% (n=228)` `15m` AND `+3.513% (n=25)` `30d`!**
     - **Random null:** `15m` `p=0.079`, blind `30d` `p=0.025`.
     - **Honesty caveats (NO premature live promotion!):** `H2_25` was **`-0.485%` (`n=232`, `exT5=-1.472%`)**, `ALL_15M` `p2x` was `-0.025%` (`exT5=-0.175%`), and the 3 feature names were inspired by Cycle 3's Ridge weights. **Queue for 2027 prospective forward validation alongside `CAPITULATION_FLIP + realSpot + basis <= -0.25%` (from R24).**

---

## Cycle 1 — Exact Live Wallet A Trio (`#35/#36/#37`) & Layer Ablation (`R40+SL2`, paired vs `W0`)

| Arm | `15m` (`n=3,986`) `P12 / R40 / ΔBlind / $PF3` | Blind `30d` (`n=783`) `P12 / R40 / ΔBlind / $PF3` |
|---|---|---|
| `W0_BLIND_8H` (`#35`) | `58.15% -0.177%` / `46.14% -1.407%` / `0` / `$848.79 (K)` | `62.71% -0.089%` / `46.36% -1.281%` / `0` / `$844.55 (K)` |
| `W1_LIVE_ML_8H` (`#36`) | `50.25% -0.133%` / `39.64% -0.964%` / **`+0.443%`** / `$863.38 (K)` | `54.92% -0.118%` / `40.74% -0.943%` / **`+0.338%`** / `$851.28 (K)` |
| **`W2_LIVE_ML_24H_NOBE` (`#37`)** | `29.25% -0.216%` / `27.95% -0.808%` / **`+0.598%`** / `$861.23 (K)` | `32.18% -0.111%` / `31.42% -0.662%` / **`+0.619%`** / `$878.22` |
| `W3_SLCAP15_ONLY` | `-0.144%` / `-1.394%` / `+0.013%` (`135` cuts, `+0.375%/cut`) | `-0.048%` / `-1.245%` / `+0.036%` (`11` cuts, `+2.532%/cut`) |
| **`W4_MONV2_ONLY`** | `-0.169%` / `-0.989%` / **`+0.418%`** (`1,152` cuts, `+1.446%/cut`) | `-0.085%` / `-0.898%` / **`+0.383%`** (`214` cuts, `+1.401%/cut`) |
| `W5_M5_FLIP_ONLY` | `-0.159%` / `-1.366%` / `+0.041%` (`94` cuts, `+1.732%/cut`) | `-0.150%` / `-1.339%` / **`-0.058%`** (`11` cuts, `-4.135%/cut`) |
| `W6_BRAIN_R40_ABORT` | `-0.132%` / `-0.960%` / `+0.446%` (Q1 `-0.894%`, Q4 `-1.044%`) | `-0.109%` / `-0.931%` / `+0.350%` (Q1 `-1.472%`, Q4 `-0.448%`) |
| `W7_BLIND_24H_NOBE` | `-0.256%` / `-1.639%` / **`-0.232%`** | `+0.016%` / `-1.210%` / `+0.071%` |
| `W8_ML_12H_NOBE` | `-0.214%` / `-0.851%` / `+0.556%` | `-0.141%` / `-0.723%` / `+0.558%` |
| `W9_GATE_R40_M05` | `n=519`: `-0.188%` / `-0.777%` / `$884.77` | `n=203`: `-0.173%` / `-0.813%` / `$964.64` |

---

## Cycle 2 — Execution × `MonV2` × `#53–#55` Limit-Pullback Upgrades (`LONG` vs `SHORT`, `R40+SL2`)

- Conservative maker-limit fill: strict `5bps` cross-through within `4h` (queue unobservability disclosed).

| Arm | `15m` (`ALL / LONG / SHORT`) | Blind `30d` (`ALL / LONG / SHORT`) |
|---|---|---|
| `E0_CTRL_W2_24H` | `-0.840%` / `-0.416%` / `-1.010%` | `-0.793%` / `-0.307%` / `-1.879%` |
| `E1_MONV2_24H_NOTP` | `-0.999%` / `-0.524%` / `-1.188%` (`SL=+0.831%`) | `-0.713%` / `-0.173%` / `-1.919%` (`CF=+0.362%`) |
| `E2_MONV2_48H_NOTP` | `-0.942%` / `-0.251%` / `-1.218%` | `-0.318%` / `+0.261%` / `-1.588%` |
| `E5_LIM10_48H_SL12_TP25` (no MonV2) | `-1.286%` / `-0.028%` / `-1.782%` | `-1.132%` / `+0.151%` / `-3.910%` |
| **`E6_LIM15_48H_SL12_TP25_M`** (`#53`+`MonV2`) | `-0.713%` / **`+0.112%`** (`mk=+0.262%`, `SL=+0.191%`, `CF=+0.096%`, `#54 fr>-2=+0.591%`) / `-1.041%` | `-0.084%` / **`+0.918%`** (`mk=+1.068%`, `SL=+0.611%`, `CF=+4.000%`, `#54=+0.232%`) / `-2.268%` |
| `E7_LIM15_48H_NOTP_MONV2` | `-0.985%` / `-0.230%` (`SL=+2.987%, exT1=+1.182%`, `CF=-0.855%`) / `-1.284%` | `-0.054%` / `+0.829%` (`SL=+0.678%`, `CF=+2.347%`) / `-1.980%` |
| `E8_DYN_FUND_24H_NOTP_M` | `-1.029%` / `-0.524%` / `-1.230%` | `-0.674%` / `-0.173%` / `-1.793%` |
| `E9_SS_INV_LONG_LIM10_8H` (`#55`) | `n=680`: `-1.328%` (`mk=-1.178%`, `$869.51 K`) | `n=43`: `+0.141%` (`exT1=-1.926%`) |

*(MonV2 threshold plateau on `E1` `24h` NO-TP: `T40=-0.912%/-0.622%`, `T55=-0.999%/-0.713%`, `T65=-1.107%/-0.625%`.)*

---

## Cycle 3 & 4 — Torture, Adverse Selection, Random-Null Test & `U5` `3×3` Plateau

- **Unfilled adverse selection on `E6_LONG` (`-1.5%` limit):** `15m` unfilled `n=299` would have returned **`+3.992%`** (`57.53% WR`) at market; `30d` unfilled `n=119` would have returned **`+5.655%`** (`71.43% WR`) at market.
- **`E6_LONG` worst-`1m`-wick MTM:** `15m R40`: `PF3w=$1,010.21 (dd=9.90%, 7/15 mo)`, `PF5w=$874.50 (K)`, `2× cost=-0.403% (K)`, `d5=$923.10`, `d10=$851.38`. `H2_25=-0.544%`, `H1_26=+0.092%`, `Q3_26=+1.600%`. Blind `30d R40`: `PF3w=$1,057.02 (dd=5.43%)`, `PF5w=$1,090.87`, `2× cost=+0.458%`, `d10=$975.68`.
- **Zero-peek `Ridge(13)` ML gate (`pred > trainMedian`) vs `U5_SIMPLE_RULE` (`rsi14<=55 && norm8hBps<=1 && oiChg4<=0`, `-1.0%` limit, `48h SL12/TP25`, `MonV2>=0.55`):**
  - `U2_MKT_RIDGE`: `OOS9m=-0.475% (randP=0.959)` | `30d=+0.345% (randP=0.932)` → `KILLED`
  - `U4_LIM10_RIDGE`: `OOS9m=+0.596% (randP=0.428)` | `30d=+1.627% (randP=0.200)` → `KILLED`
  - **`U5_SIMPLE_RULE` (`LIM -1.0%`):** `OOS9m`: `n=356, PF=1.35, +1.125%, t=+2.10, PF3w=$1,101.91 (7/9 mo), PF5w=$1,141.72, d10=$990.92` | `30d`: `n=36, PF=3.28, +4.230%, p2x=+3.821%, PF3w=$1,041.50 (dd=1.10%), PF5w=$1,069.16, d10=$993.40` | `H2_25`: `n=232, -0.485%` | `randNull`: `15m p=0.079`, `30d p=0.025`.
  - **`U5` `3×3` plateau (`rsi 50/55/60 × fr 0/1/2bp`, `15m / 30d`):** `rsi50_fr0: +2.578% / +0.839%`, **`rsi55_fr0: +2.438% / +3.513%`**, `rsi60_fr0: +2.438% / +3.405%`, `rsi50_fr1: +0.546% / +2.781%`, `rsi55_fr1: +0.490% / +4.230%`, `rsi60_fr1: +0.439% / +3.640%`, `rsi50_fr2: +0.522% / +2.781%`, `rsi55_fr2: +0.460% / +4.230%`, `rsi60_fr2: +0.411% / +3.640%`.
- **`U6_OOS9M_HYBRID` (`U2_MKT_RIDGE + R21 C6_LIQ25K + R21 R20C_FV`, `2026-01..09`, exit-time PnL for R21 rows):** `n=982, WR=50.61%, PF=1.57, +2.276%, t=+2.37, exT10=+1.349%, PF3w=$1,353.22 (9/9 mo!), PF5w=$1,593.15, d10=$999.02`. *(Note: R22/R23 showed Q4 2026 weakness in `C6`/`R20C`; requires fresh 2027 validation.)*

---

## Artifacts & Integrity

- [01_r25_wallet_a_ml_exact_replay.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m/01_r25_wallet_a_ml_exact_replay.mjs) → `r25_cycle1_wallet_a_ml_ablation.json`, `r25_cycle1_features_{15m,30d}.jsonl`
- [02_r25_cycle2_ml_monv2_plus_slss_exec.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m/02_r25_cycle2_ml_monv2_plus_slss_exec.mjs) → `r25_cycle2_exec_monv2.json`
- [03_r25_cycle3_torture_e6_long_and_ml.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m/03_r25_cycle3_torture_e6_long_and_ml.mjs) → `r25_cycle3_torture_and_ml.json`
- [04_r25_cycle4_upgraded_wallet_a_final.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m/04_r25_cycle4_upgraded_wallet_a_final.mjs) → `r25_cycle4_upgraded_wallet_a_final.json`
- [05_r25_u5_sanity_and_hashes.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r25_wallet_a_ml_1m/05_r25_u5_sanity_and_hashes.mjs) → `r25_cycle4b_u5_sanity.json`, `protected_hashes_after.json` (**`9/9` matched, `mismatches = 0`**).
