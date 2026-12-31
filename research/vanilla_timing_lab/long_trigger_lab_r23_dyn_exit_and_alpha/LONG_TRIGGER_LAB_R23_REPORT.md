# Long / Short Trigger Lab R23 — Dynamic Funding-Collapse Exit, `3` Orthogonal `1m` Tests & Forward Shadow Spec

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/` (strictly additive; `0` edits to `src/`, `data/`, `docs/`, `v4_3/`, wallets, prior labs `R1–R22`, or Git)
- **Protected hashes:** **`8/8` matched, `mismatches = 0`** ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/protected_hashes_after.json)).
- **Data fidelity:** Exact `1-MINUTE` candles & decisions across `24` months (`2025-01 .. 2026-12`) in Cycle 1 + `178` coins / `93,520,581` `1m` bars (`2025-07 .. 2026-09`) in Cycle 2 (`0` swaps, peak RSS `353 MB`).
- **Trial ledger:** `701 / 570` (post-R22) + `2` Cycle 1 upgrades (`DYN_FUND_M20BP`, `C6_FNG_LIQ25K`) + `3` Cycle 2 mechanisms = **`706` global / `575` Long** conservative count.
- **Verdict:** **`NO_LIVE_PROMOTION`** (`2025-01..2026-12` is now SEEN; promotion requires fresh unseen `2027` evidence or live borrow proof). Both Cycle 1 structural upgrades worked cleanly across `24` months!

---

## 1. Cycle 1 — `24`-Month Structural Exit & Liquidity Upgrades ([r23_cycle1_dyn_exit_24m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/r23_cycle1_dyn_exit_24m.json))

### A. `R20C` Dynamic Funding-Collapse Exit (`norm8h <= -20 bps/8h -> close at ft+1m open`)

| Variant (`24m`: `2025-01 .. 2026-12`) | `n` (`liqs`, `fundEx`) | `WR%` / `PF` | **`mean%`** (`dir%` / `fund%`) | `med%` / `trm5%` | `dayT` | `exTop5` / **`exTop10`** | `R21 (21m)` / `R22 (Q4)` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `12h_base` | `377` (`4`, `0`) | `64.5%` / `1.24` | `+1.566%` (`+2.09%` / `-0.54%`) | `+5.45%` / `+3.04%` | `+2.15` | `+0.432%` / `-0.249%` | `+2.278%` / `-2.274%` |
| **`12h_m20bp`** | `377` (**`2`**, `118`) | `64.2%` / **`1.34`** | **`+1.912%`** (`+2.08%` / **`-0.17%`**) | `+3.97%` / `+2.83%` | **`+2.42`** | **`+0.868%`** / **`+0.217%`** | **`+2.632%`** / `-1.968%` |
| `24h_base` | `373` (`10`, `0`) | `68.1%` / `1.29` | `+2.263%` (`+3.21%` / `-0.97%`) | `+7.89%` / `+4.53%` | `+2.51` | `+1.086%` / `+0.313%` | `+3.528%` / `-4.612%` |
| **`24h_m20bp`** | `373` (**`6`**, `126`) | `64.9%` / **`1.35`** | `+2.250%` (`+2.43%` / **`-0.18%`**) | `+5.03%` / `+3.80%` | `+2.51` | **`+1.140%`** / **`+0.383%`** | `+3.538%` / `-4.746%` |

Cut liquidations **`4 -> 2`** (`12h`) and **`10 -> 6`** (`24h`), slashed funding bleed **`3.2×`**, raised `PF` **`1.24 -> 1.34`** (`12h`) and flipped `24m` **`exTop10` positive (`-0.249% -> +0.217%`)**. Still lost in `Q4 2026` (`-1.97% / -4.75%`) because `PORTAL`/`BLESS` squeezed on price without funding crossing `-20 bps` first!

### B. `C6_12H_FNG_LT40` Liquidity Floor (`qv1m >= $25k` at Entry)

| Bucket (`24m`, **`0` liqs**) | `n` | `WR%` / `PF` | **`mean%`** (`med%` / `trm5%`) | `dayT` | `exTop5` / **`exTop10`** | `R21 (21m)` / `R22 (Q4)` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| `all` | `1,285` | `57.0%` / `1.63` | `+2.334%` (`+1.55%` / `+1.50%`) | `+1.88` | `+1.574%` / `+1.125%` | `+3.333%` / `-0.063%` |
| **`ge25k`** | **`1,151`** | **`57.9%`** / **`1.67`** | **`+2.567%`** (`+1.76%` / `+1.66%`) | `+1.88` | **`+1.750%`** / **`+1.271%`** | **`+3.421%`** / **`+0.133%`** |
| `lt25k` | `134` | `50.0%` / `1.13` | `+0.331%` (`-0.07%` / `+0.12%`) | `+0.17` | `-0.667%` / `-1.318%` | `+1.961%` / `-0.804%` |

*(Improved both `R21` AND `R22`, flipping blind `Q4 2026` positive `+0.133%`!)*

---

## 2. Cycle 2 — `3` Brand-New Orthogonal `1m` Mechanisms (`178` Coins, `93.5M` Bars; [r23_cycle2_orthogonal_15m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/r23_cycle2_orthogonal_15m.json))

| Mechanism (`1×` iso `NO SL`, `maxPer60m=3`) | `n` (`c`, `liqs`) | `WR%` / `PF` | `mean%` (`med%`) | `dayT` | `PF2_C` (`DD`, `k`) | `FNG <40 / >=40` | `INV` | Verdict |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |
| `R23_Z4_VOL_SHOCK_LONG` (`-4σ` `60m`) | `2,686` (`176`, `0`) | `50.7%` / `1.04` | `+0.079%` (`+0.07%`) | `+0.02` | `$955.91` (`10.8%`, `false`) | `+0.76% / -1.00%` | `-0.967%` | **REJECTED** (`C6` abs `-5%/15m` beats rel `-4σ`!) |
| `R23_BASE_ABSORP_LONG` (`4h` shelf) | `282` (`116`, `0`) | `43.6%` / `0.90` | `-0.277%` (`-1.21%`) | `-0.25` | `$985.40` (`4.1%`, `false`) | `+0.69% / -1.34%` | `-0.523%` | **KILLED** (both sides lose) |
| **`R23_POS_FUND_BRKDN_SH`** (`<lo24h`) | `1,661` (`73`, `5`) | `46.2%` / `0.73` | **`-1.215%`** (`-0.47%`) | **`-3.73`** | `$884.70` (`15.0%`, **K**) | `-1.24% / -1.17%` | **`+0.400%`** | **KILLED** (`3/3` eras neg; `INV=+0.40%` stop-hunt clue!) |

**Cross-round law confirmed again:** Mean-reversion Longs consistently outperform inside `FNG < 40` fear (`+0.69%..+3.59%`) and lose in `FNG >= 40` (`-1.00%..-1.34%`), while shorting `24h`-low breakdowns loses (`dayT = -3.73`) — **even when longs pay positive funding**.

---

## 3. Artifacts & Ready-to-Approve Next Actions
- [01_r23_r20c_dynamic_funding_exit_24m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/01_r23_r20c_dynamic_funding_exit_24m.mjs) · [02_r23_brand_new_orthogonal_alpha_24m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/02_r23_brand_new_orthogonal_alpha_24m.mjs)
- [SHADOW_SPEC_AND_BORROW_CHECKLIST.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r23_dyn_exit_and_alpha/SHADOW_SPEC_AND_BORROW_CHECKLIST.md) — frozen spec for `C6_12H_FNG_LT40_LIQ25K`, `R20C_12H_FV_DYN_M20BP`, and the 10-second `DN_CARRY` Binance Margin borrow/APR check.
