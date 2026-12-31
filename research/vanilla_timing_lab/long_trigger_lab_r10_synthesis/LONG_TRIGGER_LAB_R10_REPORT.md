# Long R10 — Synthesis Showdown, Rank-Block SR, Pathway C V2 & Split-Scout Trigger Autopsy

> **Status: `SYNTHETIC_MULTICYCLE_COMPLETE_NO_MARKET_PROOF`.** Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/` (**`~60 KB` total**). Post-reboot host calm (`load 2.65`, `44 GiB` disk free). **`9/9` protected SHA-256 hashes unchanged (`mismatches = 0`)**. Peak **`RSS = 77.0 MB`** (`14.9s`, `--max-old-space-size=64`). Zero network, archive/pilot reads, restarts, collectors, live/paper changes, or orders.
>
> **Conservative Trial Ledger:** `662` global (`531` Long). **Target (`$262,144,000` compounding):** `UNPROVEN`.

---

## 1. Cycle 1 — 5 Changepoint Architectures Incl. `CRYPTO_HELL_NULL` (`AR1 0.65 + GARCH + 3% Jumps`)

| Architecture | `h` | `IID` | `AR(1)` | `t(3)` | `GARCH` | **`CRYPTO_HELL`** | `FAST +1.0` | `MED +0.6` | `SLOW +0.3` | `DEC8` | `1-BAR FA` |
|---|---:|---:|---:|---:|---:|---:|---|---|---|---|---:|
| **`R8_CONTAM_CUSUM`** | `4.02` | `620` | **`1,008`** | **`8,064`** | `576` | **`1,008`** | `100% / 5.36` | `100% / 8.46` | `92% / 30.09` | `82%` | **`2.0%`** |
| `R9C_MULTISCALE_SR` | `5.58` | `404` | `307` | `7,680` | `366` | `334` | **`100% / 4.86`** | **`100% / 8.24`** | **`100% / 20.40`** | **`92%`** | `12.0%` |
| **`R10A_HYBRID_MAX_NW_SR_2BAR`** | `5.28` | `853` | `404` | `7,680` | `480` | `404` | `100% / 5.92` | `100% / 8.56` | **`100% / 24.68`** | `80%` | **`2.0%`** |
| `R10B_RANK_2BAR_SR` *(abandoned!)* | `5.46` | `576` | **`58`** | `1,008` | `672` | **`81`** | `100% / 6.00` | `100% / 8.60` | `94% / 20.34` | `78%` | `8.0%` |
| **`R10C_RANK_NW_SR`** | `4.68` | `896` | `269` | `1,613` | **`1,152`** | `197` | `100% / 7.88` | `100% / 11.20` | `86% / 22.74` | `64%` | `4.0%` |

**Key structural discoveries (no single magic bullet!):**
- **`R10A_HYBRID_MAX_NW_SR_2BAR` cleanly fixed `R9C`'s safety flaws:** `IID ARL₀ 404 → 853`, `GARCH 366 → 480`, `HELL 334 → 404`, **`1-BAR FA 12% → 2%`**, while keeping **`100%` slow-grind recall (`24.68` vs `R8 92% / 30.09`!)**.
- **`R10C_RANK_NW_SR` proved distribution-free ranks are the strongest `GARCH` shield (`1,152`, `2×` `R8`)** — **but** lost `AR(1)`/`HELL` (`197`) and slow-grind power (`86%`).
- **`R10B_RANK_2BAR_SR` ABANDONED:** collapsed on `AR(1)` (`58`) and `HELL` (`81`) because rank autocorrelation `ρ_rank ≈ 0.73` breaks i.i.d. `1/6` variance!
- **`R8_CONTAM_CUSUM` remains the strongest `AR(1)` + `CRYPTO_HELL` shield (`1,008`)** — test `R8` vs `R10A` head-to-head on real fresh data (do NOT force one on synthetic noise alone!).

---

## 2. Cycle 2 — Exact Diagonal Orthogonality (`8/8` Adversarial Archetypes Clean!)

| Archetype | `A: TRAPPED_SHORT_V3` | `B: FLUSH_RECLAIM_V1` | `C2: DOWNSIDE_BETA_RS_V2` | `ABANDONED_MOM` |
|---|---:|---:|---:|---:|
| `FLAT_OI_RANGE_BOUNCE` | `0` | `0` | `0` | `0` |
| **`TRAPPED_SHORT_COIL`** | **`1`** | `0` | `0` | `0` |
| **`LIQUIDATION_FLUSH_RECLAIM`** | `0` | **`1`** | `0` | `0` |
| `DEAD_CAT_OI_BUILD` *(C V1 leak fixed!)* | `0` | `0` | **`0`** | `0` |
| `WHIPSAW_FLUSH_NO_EXHAUST` | `0` | **`0`** | `0` | `0` |
| **`BTC_RS_LEADER`** | `0` | `0` | **`1`** | `0` |
| `HIGH_BETA_PUMP` | `0` | `0` | `0` | `1` |
| `FAKE_BTC_CHOP_CORR` | `0` | `0` | **`0`** | `0` |

- *(Fixture bug catch disclosed: in run 1 of R10, `DEAD_CAT_OI_BUILD` bars `i >= 30` reverted to `100` instead of staying crashed at `97`, falsely letting `C2` fire; fixed fixture to stay crashed at `96.5–97.2` and confirmed exact `0`!)*

---

## 3. Cycle 3 — Split Scout-Confirm (`T3A` / `T3B`) vs `T0` & `T1` (`7` Archetypes, Exact Per-Tranche Fees!)

| Archetype | `T0_IMMEDIATE` | **`T1_BAYES_V2`** | `T3A_SPLIT_NOSTOP` | `T3B_SPLIT_COILSTOP` |
|---|---:|---:|---:|---:|
| `CLEAN_LIFT` | `+7.08%` | `+6.55%` (`m=2`) | `+6.76%` | `+6.76%` |
| `SHALLOW_SHAKEOUT_THEN_LIFT` | `+7.08%` | `+6.76%` (`m=6`) | `+6.89%` | `+6.89%` |
| `VERTICAL_GAPOUT` | **`+7.33%`** | `0.00%` | `+2.93%` | `+2.93%` |
| `CHOP_WHIPSAW_FAIL` | `-7.14%` | **`0.00%`** | `-2.85%` | `-0.70%` (`M8`) |
| `ICEBERG_FAKEOUT` | `-4.36%` | **`0.00%`** | `-1.74%` | `-0.70%` (`M11`) |
| `FALSE_BREAK_STOP_HUNT_RECLAIM` | **`+7.48%`** | `0.00%` | `+2.99%` | `-0.70%` (`M1`) |
| `DRIFT_BLEED_SLOW_SL` | `-6.99%` | **`0.00%`** | `-2.79%` | `-0.70%` (`M6`) |
| **Mean ITT (`0.2%` stop slip)** | `+1.50%` | **`+1.90%`** | `+1.74%` | **`+1.97%`** |

**Brutal second-order check on `T3B` (DO NOT fall for `+1.97%`!):**
- `T3B`'s `+0.07%` edge over `T1` assumed `0.20%` scout stop slip! Under our repo's conservative **`2.0%` SL overshoot**, each of the `4` coil-stopped archetypes loses `40% × 1.8% = -0.72%` extra (`4/7 × -0.72% = -0.41%` mean drag → **`T3B` drops from `+1.97%` to `+1.56%`, LOSING cleanly to `T1_BAYES_V2` (`+1.90%`)!**).
- Real-world **archetype base rates** + **actual stop-overshoot slippage** decide between `T0`, `T1`, and `T3B` — NOT synthetic equal-weight averages!

---

## 4. Strongest Frozen Prospective Spec Ready for Fresh Data (NO Live Changes!)
- **Signals (`3` disjoint pathways):** `P_TRAPPED_SHORT_V3` (`R8_CONTAM_CUSUM` vs `R10A_HYBRID_MAX_NW_SR_2BAR`), `P_FLUSH_RECLAIM_V1`, `P_DOWNSIDE_BETA_RS_V2` (24h non-crash high gate, `BTCUSDT` separate).
- **Triggers:** `T0_IMMEDIATE` (gapout/stop-hunt benchmark), **`T1_BAYES_V2`** (cleanest zero-overshoot selective trigger), `T3B_SPLIT_COILSTOP` (only admissible if real `1m`/quote stop slip proves `< 0.5%`).
- **Artifacts:** [lab_r10.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/lab_r10.mjs) · [run_and_test_r10.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/run_and_test_r10.mjs) · [r10_experiment_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/r10_experiment_results.json) · [PREREG_LONG_LAB_R10.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/PREREG_LONG_LAB_R10.md) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r10_synthesis/protected_hashes_after.json) (`9/9` matched).
- **Note:** Prior `R9` [RESEARCH_LOG_CUMULATIVE.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/RESEARCH_LOG_CUMULATIVE.md) preserved untouched (hash-locked!).
