# Long / Short Trigger Lab R21 — `21`-Month Unified Exact `1m` MTM Validation, Red-Team `DSR` & Public `DN_CARRY` Margin Check

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/` (strictly additive; `0` edits to `src/`, `data/`, `docs/`, `v4_3/`, wallets, prior labs `R1–R20`, or Git)
- **Protected hashes:** **`8/8` matched, `mismatches = 0`** ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/protected_hashes_after.json)).
- **Data fidelity:** **`463` non-equity coins**, **`137,678,314` exact chronological `1-MINUTE` bars**, `2025-01-01 .. 2026-09-27` (`21` full months, `0` funding conflicts, `0` swaps, peak RSS `406 MB`, lab dir **`3.1 MB`**).
- **Trial ledger:** `699 / 568` (post-R20) + `2` variants (`C6_12H_FNG_LT40`, `R20C_12H_FV`; neighborhoods & red-team audit `+0`) = **`701` global / `570` Long** conservative count.
- **Disclosures:**
  - `Jan–Jun 2025` is now **SEEN** (it was blind in R20). R21 is a **retrospective diagnostic refinement**, NOT a fresh holdout.
  - `blind_*` and `chunks_1m` lack `mark1m` (uses `1m` close at settlement minute).
  - Exact **`1-MINUTE` synchronized portfolio MTM kill (`15%` permanent)** evaluated every minute for **both** `CLOSE` and `ADV` (worst `1m` low for Long / high for Short vs close peak).
- **Verdict:**
  - **`COMBO` (`C6_12H_FNG_LT40` Long + `R20C_12H_FV` Short):** **`STRONGEST_BORROW_FREE_FORWARD_SHADOW_CANDIDATE`** — **`$1,473.15` (`+47.3%`, `DD=5.20%` close / `5.22%` adv, `16/21` green months, `SR_ann = 2.28`, `d5 = $1,231.76`, `PF3 = $1,709.73`)** — **NOT promoted live** because `DSR(N=701, T=21m) = 0.391 < 0.95`! Requires **frozen prospective forward paper-shadow validation** (`0` live activation without owner approval).
  - **`DN_CARRY` (`LONG perp + SHORT spot`, `prevNorm8h <= -0.8%` & `basis < -1%`):** **`13/14` (`92.9%`)** notable R19 coins are `isMarginTradingAllowed === true` on Binance; `3` live candidates exist right now (`FRAXUSDT`, `IDUSDT`, `ZRXUSDT`) at `10.3–31.5 bps` 2-leg half-spread — **still blocked on authenticated borrow-inventory & live hourly borrow-APR verification**.

---

## 1. Live Public Read-Only Binance Margin Check (`2026-12-30T01:08Z`)

Source: [r21_public_dncarry_feasibility.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_public_dncarry_feasibility.json) (`0` API keys, `0` orders, `5/5` HTTP `200`, `813` USDT margin-trading pairs):
- **R19 notable coins (`n=14`):** **`13 / 14` (`92.9%`) margin-enabled** (`ARKUSDT`, `EULUSDT`, `MEMEUSDT`, `BARDUSDT`, `CFGUSDT`, `EDENUSDT`, `ACEUSDT`, `MEUSDT`, `CKBUSDT`, `1000CHEEMSUSDT`, `PHAUSDT`, `RAREUSDT`, `TLMUSDT`). Only `IOTXUSDT` is NOT margin-enabled.
- **Live right now (`norm8h <= -0.3%`):** `14` coins total -> `9` w/ spot book -> `8` margin-enabled -> **`4` margin-enabled AND `basis < -1%`** (`3` at `<= -0.8%/8h`):
  - `FRAXUSDT` (`4h`): `norm8h=-1.668%`, **`basis=-2.228%`**, perp `7.0 bps` / spot `13.7 bps` (`10.3 bps` 2-leg half-spread).
  - `IDUSDT` (`4h`): `norm8h=-1.336%`, **`basis=-1.805%`**, perp `5.8 bps` / spot `57.3 bps` (`31.5 bps` half).
  - `ZRXUSDT` (`4h`): `norm8h=-0.890%`, **`basis=-4.830%`**, perp `14.3 bps` / spot `27.2 bps` (`20.8 bps` half).
  - `MEMEUSDT` (`4h`): `norm8h=-0.500%`, **`basis=-1.147%`**, perp `2.4 bps` / spot `48.3 bps` (`25.3 bps` half).
- *Limit:* `isMarginTradingAllowed` confirms eligibility only — **NOT** lendable borrow inventory (`> $0`) or live hourly borrow APR (both require authenticated `/sapi/v1/margin/*`, not queried).

---

## 2. `21`-Month Exact `1-MINUTE` + Exact `1m` MTM Kill Scorecard (`463` Coins, `137.7M` Bars)

| Arm (`1×` isolated `NO SL`, `maxPer60m=3`) | `n` (`c`, `liqs`) | `WR%` / `PF` | `mean%` (`dir%` / `fund%`) | `med%` / `trm5%` | `dayT` (`boot 95% CI`, `p`) | `2×` / `3×` / `+1m` / `+2m` | `exT5` / `exT10` | `5/5` Periods (`Q1_25 / Q2_25 / H2_25 / H1_26 / Q3_26`) | `PF2_C` (`DD_C/A`, `pos`) / `d10` / `PF3_C` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `C6_12H_RAW` | `2,165` (`368`, `0`) | `53.2%` / `1.38` | `+1.329%` (`+1.18%` / `+0.15%`) | `+0.58%` / `+0.69%` | `+1.80` (`[-0.06, +2.35]`, `.031`) | `+0.93%` / — / — / — | `+0.81%` / `+0.50%` | `+0.81 / +0.67 / +0.18 / +3.04 / +1.65%` | `$1,345.69` (`6.11/6.62%`, `13/21`) / `$983.31` / `$1,518.53` |
| **`C6_12H_FNG_LT40`** | `907` (`230`, **`0`**) | **`60.5%`** / **`1.93`** | **`+3.333%`** (`+3.13%` / `+0.20%`) | `+2.27%` / `+2.11%` | `+2.10` (`[+0.20, +3.86]`, **`.014`**) | `+2.93%` / `+2.52%` / `+3.12%` / `+3.27%` | **`+2.36%` / `+1.84%`** | **`+1.10 / +2.06 / +3.23 / +3.92 / +3.31%`** | **`$1,330.55`** (`6.49/6.56%`, `10/15`) / **`$1,002.18`** / **`$1,495.82`** |
| `R20C_12H_RAW` | `383` (`196`, `5`) | `63.2%` / `1.18` | `+1.193%` (`+1.91%` / `-0.78%`) | `+3.97%` / `+2.59%` | `+2.13` (`[+0.18, +4.13]`, `.016`) | `+0.81%` / — / — / — | `+0.05%` / `-0.72%` | `-0.09 / +0.68 / +0.46 / +2.00 / +3.83%` | `$1,092.80` (`5.53%`, `13/21`) / `$952.15` / `$1,139.21` |
| **`R20C_12H_FV`** | `318` (`175`, `3`) | **`64.8%`** / **`1.38`** | **`+2.278%`** (`+2.70%` / `-0.43%`) | **`+5.36%`** / **`+3.45%`** | **`+2.53`** (`[+0.72, +5.36]`, **`.004`**) | `+1.89%` / `+1.50%` / `+1.87%` / `+1.86%` | **`+0.97%` / `+0.17%`** | **`+0.49 / +2.39 / +1.09 / +3.04 / +4.34%`** | **`$1,146.30`** (`3.39/3.47%`, `15/21`) / **`$1,012.15`** / **`$1,219.46`** |
| `C6_6H_NB` (`nb`) | `2,209` (`368`, `0`) | `53.0%` | `+0.776%` | `+0.38%` / `+0.36%` | `+2.20` | — | `+0.16%` / `-0.08%` | `-0.76 / +0.13 / -0.41 / +2.54 / +1.89%` | — |
| `C6_24H_NB` (`nb`) | `2,068` (`368`, `0`) | `52.5%` | `+2.097%` | `+0.47%` / `+0.94%` | `+1.50` | — | `+1.43%` / `+1.11%` | `+6.86 / +0.24 / -1.46 / +5.31 / +0.21%` | — |
| `R20C_6H_FV_NB` (`nb`) | `321` (`175`, `3`) | `61.4%` | `+1.518%` | `+3.97%` / `+2.76%` | `+1.57` | — | `+0.34%` / `-0.39%` | `-0.69 / +3.25 / -0.63 / +1.69 / +3.13%` | — |
| **`R20C_24H_FV_NB`** (`nb`) | `315` (`175`, `7`) | **`68.6%`** / **`1.51`** | **`+3.528%`** (`+4.28%` / `-0.78%`) | **`+8.18%`** / **`+5.35%`** | **`+2.96`** (`[+1.34, +6.98]`, **`.002`**) | — | **`+2.22%` / `+1.37%`** | **`+2.79 / +4.65 / +1.33 / +3.75 / +4.72%`** | — *(note for `R22`!)* |

### Key Red-Team Verification Checks ([r21_redteam_audit.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_redteam_audit.json))
- **Simpson's Paradox Check (`C6` `FNG < 40` vs `>= 40`):** `FNG < 40` beat `FNG >= 40` in **`5 / 5` sub-periods** (`Q1_25: +1.10% vs +0.75%`, `Q2_25: +2.06% vs +0.37%`, `H2_25: +3.23% vs -2.22%`, `H1_26: +3.92% vs +0.19%`, `Q3_26: +3.31% vs +0.56%`).
- **Funding-Veto Lift (`R20C_12H_RAW` -> `FV`):** Eliminated `TNSRUSDT` (`prevN8=-2.158%`) and `LPTUSDT` (`-0.102%`) liquidations (`5 -> 3`); remaining `3` liqs (`BNXUSDT 2025-02-08`, `DYMUSDT 2025-11-20`, `PLAYUSDT 2025-08-07`) all occurred at non-negative funding (`+0.004%..+0.01%`).
- **Entry `1m` Dollar Liquidity:** `C6_12H_FNG_LT40`: **`852/907` (`93.9%`)** at `qv1m >= $25k` (`mean=+3.421%`). `R20C_12H_FV`: **`318/318` (`100%`)** at `qv1m >= $25k`!
- **`COMBO` (`C6_12H_FNG_LT40` + `R20C_12H_FV`, shared `$1,000`, `maxPer60m=3`, exact `1m` MTM kill):**
  - Monthly correlation `r = +0.245`.
  - **`PF2_C` (`2%`/slot):** **`$1,473.15` (`+47.3%`, `DD = 5.20%` close / `5.22%` adv, `kill = false`, `16/21` positive months, `min=-2.10%`, `med=+1.18%`, `max=+11.47%`)**, `d3 = $1,289.90`, `d5 = $1,231.76`!
  - **`PF3_C` (`3%`/slot):** **`$1,709.73` (`+71.0%`, `kill = false`, `d5 = $1,347.64`)**!
  - **21 Monthly `30d` Returns (`PF2_C`, `%`):** `25-01:+1.18`, `02:+1.06`, `03:-0.30`, `04:+6.86`, `05:-0.78`, `06:+0.53`, `07:+0.83`, `08:-1.90`, `09:-1.22`, `10:+11.47`, `11:+3.82`, `12:-2.10`, `26-01:+3.07`, `02:+1.96`, `03:+0.79`, `04:+1.96`, `05:+1.31`, `06:+4.55`, `07:+8.06`, `08:+5.38`, `09:+0.79`.
- **Honest `DSR` Reality Check (`N = 701` cumulative trials, `T = 21` months -> hurdle `SR0_m = 0.70` / `2.42` ann.):**
  - `COMBO`: `SR_m = 0.66` (`2.28` ann., `skew=+1.02`, `kurt=3.41`) -> **`DSR = 0.391`**.
  - `C6_12H_FNG_LT40`: `SR_m = 0.57` (`1.96` ann.) -> `DSR = 0.190`.
  - `R20C_12H_FV`: `SR_m = 0.51` (`1.75` ann.) -> `DSR = 0.165`.
  - Because `T = 21` months cannot clear `N = 701` trials retroactively without `SR_ann >= ~3.1`, **no retrospective claim of `DSR >= 0.95` is made** — the honest verdict is **frozen prospective forward paper-shadow validation**.

---

## 3. Artifacts & Next Step
- [01_r21_21m_c6_and_r20c_exact_mtm.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/01_r21_21m_c6_and_r20c_exact_mtm.mjs) · [r21_21m_exact_mtm_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_21m_exact_mtm_results.json)
- [02_r21_public_dncarry_feasibility.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/02_r21_public_dncarry_feasibility.mjs) · [r21_public_dncarry_feasibility.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_public_dncarry_feasibility.json)
- [03_r21_redteam_audit_and_dsr.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/03_r21_redteam_audit_and_dsr.mjs) · [r21_redteam_audit.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/r21_redteam_audit.json)
- [CUMULATIVE_RESEARCH_LOG_R21.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/CUMULATIVE_RESEARCH_LOG_R21.md) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r21_climax_and_flush_mtm/protected_hashes_after.json) (`8/8` matched).
- **Recommended next steps (awaiting explicit owner approval before any live/shadow wiring):**
  1. Freeze `C6_12H_FNG_LT40` + `R20C_12H_FV` (`12h` primary; also shadow-log `24h` as **diagnostic only** — never swap retroactively!) into an isolated forward paper-shadow spec (still NOT touching existing live wallets!).
  2. Manually check Binance Margin borrow availability & hourly APR on `FRAXUSDT`, `ZRXUSDT`, `IDUSDT`, `MEMEUSDT` before investing any engineering into `DN_CARRY`.
  3. Optional `R22`: verify `R20C_24H_FV` with exact `1m` MTM kill, **and** test **orthogonal cross-sectional `1m` momentum/relative-strength** vs `COMBO` on a **fresh `2026-10 .. 2026-12` vault** (`hires_s3` / `30d`!) — **`Oct–Dec 2026` was NOT inside our `2025-01 .. 2026-09` `21`-month replay! We can run a brand-new `90`-day untouched forward check (`2026-09-28 .. 2026-12-26`) on `329` coins RIGHT NOW in `R22`!**
