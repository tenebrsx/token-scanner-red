# Long R9 — First-Principles Multi-Cycle Research & Honest Autopsy Report

> **Status: `SYNTHETIC_MULTICYCLE_COMPLETE_NO_MARKET_PROOF`.** Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/` (**`~80 KB` total**). Post-reboot host clean (`44 GiB` disk free, `34%` RAM free, load `4.12`); uncleanly ended 24h pilot's 6 saved blocks untouched and unread. **`10/10` protected SHA-256 hashes unchanged (`mismatches = 0`)**. Peak RSS **`89.1 MB`** (`21.6s`, `--max-old-space-size=64`). Zero network, archive reads, restarts, collectors, live/paper changes, or orders.
>
> **Cumulative Research Log:** [RESEARCH_LOG_CUMULATIVE.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/RESEARCH_LOG_CUMULATIVE.md) · **Conservative Trial Ledger:** `656` global (`525` Long). **Target (`$262,144,000` compounding):** `UNPROVEN`.

---

## 1. Cycle 1 — Matched-`ARL₀` Changepoint Ablation (Seed `1001` Null Cal → Seed `2002` OOS)

| Architecture | `h` | `IID` `ARL₀` | `AR(1) 0.75` | `t(3)` | `GARCH` | `FAST +1.0` Rec/Del | `MED +0.6` Rec/Del | `SLOW +0.3` Rec/Del | `DEC8` Rec | `1-BAR FA` |
|---|---:|---:|---:|---:|---:|---|---|---|---|---:|
| **`R8_CONTAM_CUSUM`** | `4.01` | `537` | **`1,025`** | **`11,280`** | **`513`** | `100% / 5.37` | `100% / 8.38` | `90.0% / 27.87` | `85.0%` | **`1.67%`** |
| `R9A_LAGGED_CUSUM` | `4.05` | `491` | `514` | `3,600` | `327` | `100% / 5.03` | `100% / 8.38` | `88.3% / 27.66` | `93.3%` | `10.00%` |
| **`R9B_LAGGED_SR`** | `5.16` | `432` | `257` | `3,600` | `309` | **`100% / 4.80`** | **`100% / 7.62`** | `93.3% / 22.71` | **`96.7%`** | `10.00%` |
| **`R9C_MULTISCALE_SR`** | `5.57` | `450` | `257` | `3,600` | `309` | `100% / 4.97` | `100% / 8.38` | **`100% / 20.88`** | `93.3%` | `11.67%` |
| `R9D_MSSD_SR` *(Pass-2)* | `4.41` | `491` | **`204`** *(worst!)* | `10,800` | `432` | `100% / 5.53` | `100% / 8.40` | `90.0% / 23.52` | `85.0%` | `8.33%` |

**What Cycle 1 actually proved (destroyed 2 of my own hypotheses!):**
- **Shiryaev–Roberts + multi-scale bank WON speed & recall** (`R9C`: `100%` slow-grind recall & **`-7.0` bars faster** than `R8`; `R9B`: `96.7%` decaying-squeeze recall).
- **Lagged variance guard-gap LOST robustness** (`3.5×–5×` worse `AR(1)` and **`6×–7×` worse 1-bar transient fakeout** vs `R8_CONTAM_CUSUM`!).
- **Von-Neumann `MSSD` FAILED specifically on `AR(1) 0.75` (`ARL₀ = 204`)** because `Var(Δu)/2 = (1 - ρ)σ²` collapses by `4×` on smooth positively autocorrelated runs — even while fixing `t(3)` (`10,800`) and `GARCH` (`432`)! *(Real lesson: keep `R8`'s self-consistent NW floor alongside `R9C`'s multi-scale SR bank + `2`-bar transient guard, NOT `MSSD` alone!)*

---

## 2. Cycle 2 — 3 Orthogonal Pathways vs Market Archetypes

| Synthetic Archetype | `A: TRAPPED_SHORT_V3` | `B: FLUSH_RECLAIM_V1` | `C: DOWNSIDE_BETA_RS_V1` | `ABANDONED_MOM` |
|---|---:|---:|---:|---:|
| `FLAT_OI_RANGE_BOUNCE` *(R8 crack!)* | **`0`** *(fixed!)* | `0` | `0` | `0` |
| `TRAPPED_SHORT_COIL` | **`1`** | `0` | `0` | `0` |
| `LIQUIDATION_FLUSH_RECLAIM` | `0` | **`1`** | `1` | `0` |
| `DEAD_CAT_OI_BUILD` | `0` | **`0`** *(blocked!)* | **`1`** *(crack found!)* | `0` |
| `BTC_RS_LEADER` | `0` | `0` | **`1`** | `0` |
| `HIGH_BETA_PUMP` | `0` | `0` | **`0`** *(blocked!)* | `1` |

- **Fixed R8's flat-OI crack cleanly** via multiplicative `oiPos` (`FLAT_OI_RANGE_BOUNCE: 1 → 0`), and caught/fixed a `lamPosAge > 16` warmup deadlock inside `P_TRAPPED_SHORT_V3` (`→ 32` bars).
- **Honest crack caught in Pathway C:** `b.c >= p4hC` still allowed **`1` fire on `DEAD_CAT_OI_BUILD`** after a `-6% → -2.8%` bounce lifted price above its `4h` close; requires a longer `24h` drawdown/non-crash gate before fresh validation (no retuning now!).

---

## 3. Cycle 3 — Optimal-Stopping Trigger (`T2`) Destroyed by `T1` & `T0` (ITT Net After `0.40%` RT)

| Synthetic Path Archetype | `T0_IMMEDIATE` (`m=0`) | **`T1_BAYES_V2` (R8)** | `T2_STOP_UTILITY_V3` *(abandoned!)* |
|---|---:|---:|---:|
| `CLEAN_LIFT` | `+7.10%` | **`+6.57%` (`m=2`)** | `0.00%` (`INVALIDATED_CHASE_EXHAUSTED`) |
| `SHALLOW_SHAKEOUT_THEN_LIFT` | `+7.10%` | **`+6.78%` (`m=6`)** | `0.00%` (`INVALIDATED_CHASE_EXHAUSTED`) |
| `VERTICAL_GAPOUT` | **`+7.35%`** | `0.00%` (`INVALIDATED_CHASE_CEILING`) | `0.00%` (`INVALIDATED_CHASE_EXHAUSTED`) |
| `CHOP_WHIPSAW_FAIL` | `-7.15%` | **`0.00%`** (`INVALIDATED_ABSORP_FAILED`) | `0.00%` (`INVALIDATED_ABSORP_FAILED`) |
| `ICEBERG_FAKEOUT` | `-4.37%` | **`0.00%`** (`INVALIDATED_ABSORP_FAILED`) | `0.00%` (`INVALIDATED_ABSORP_FAILED`) |
| **Mean ITT (`5` archetypes)** | `+2.01%` (`5/5`) | **`+2.67%` (`2/5`)** | **`0.00%` (`0/5` — ABANDONED!)** |

**Why `T2` died (`0/5` fills):** Anchoring `eMove = 4.0 * σ_coil` to quiet `1m` coil volatility (`0.39% → eMove = 1.55% → chase cap = 0.70%`) aborted EVERY real `+7.5%` breakout right after `+0.75%`! **Lesson:** constant-`σ` scaling fails across compression-to-expansion phase transitions. **Carry forward `T1_BAYES_V2` alongside `T0_IMMEDIATE` baseline; abandon `T2`.**

---

## 4. Strongest Defensible Prototype (Queued for Fresh Evidence — NOT Live!)
- **Signals (3 disjoint archetypes, frozen specs pending owner approval):** `P_TRAPPED_SHORT_V3` (hybridizing `R9C`'s multi-scale SR bank with `R8`'s self-consistent NW floor + `2`-bar transient confirmation in next prospective spec), `P_FLUSH_RECLAIM_V1` (anti-coil forced-liquidation reclaim), and `P_DOWNSIDE_BETA_RS_V1` (flagging `24h` non-crash gate fix).
- **Triggers:** `T0_IMMEDIATE` (captures vertical gapouts) vs `T1_BAYES_V2` (blocks chops/icebergs).
- **Artifacts:** [lab_r9.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/lab_r9.mjs) · [run_and_test_r9.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/run_and_test_r9.mjs) · [r9_experiment_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/r9_experiment_results.json) · [RESEARCH_LOG_CUMULATIVE.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/RESEARCH_LOG_CUMULATIVE.md) · [PREREG_LONG_LAB_R9.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/PREREG_LONG_LAB_R9.md) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r9_first_principles/protected_hashes_after.json) (`10/10` matched).
