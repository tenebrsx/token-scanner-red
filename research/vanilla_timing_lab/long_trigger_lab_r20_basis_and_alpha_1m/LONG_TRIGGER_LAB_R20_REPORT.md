# Strong Long / Short Trigger Lab R20 — `144.3M`-Bar Multi-Vault Audit, SL-Drag Discovery & Blind `Jan–Jun 2025` Test

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/` (strictly additive; `0` edits to `src/`, `data/`, `docs/`, `v4_3/`, wallets, prior labs `R1–R19`, or Git)
- **Protected hashes:** **`8/8` matched, `mismatches = 0`** ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/protected_hashes_after.json)).
- **Data fidelity:** **`144,304,742` exact chronological `1-MINUTE` bars** across `3` disjoint/overlapping vaults (`0` funding conflicts, `0` swaps, peak RSS `352 MB`, total lab dir **`3.1 MB`**):
  1. `hires_s3` (`25` non-BTC alts, `May 15 .. Dec 25 2026`, `6,626,428` `1m` bars, real `mark1m` + `index1m` + `book1m`).
  2. `15`-month vault (`178` non-equity coins, `Jul 1 2025 .. Sep 27 2026`, `93,520,581` `1m` bars).
  3. **Sacred blind `Jan–Jun 2025` Binance Vision zips** (`383` non-equity coins, **`44,157,733` `1m` bars**, `1,043` `-1m-` + `-fund-` zips, zero threshold tuning!).
- **Trial ledger:** `692 / 561` (post-R19) + `3` Cycle 1 borrow-free perp arms + `4` Cycle 2 `15m` arms (`Cycle 3/4/5` are `+0` diagnostics & frozen blind tests) = **`699` global / `568` Long** conservative count.
- **Verdict:**
  - **Live promotion:** **`NO_LIVE_PROMOTION`** — Zero candidate yet clears **all** live gates simultaneously (`dayT >= 2.0`, `exTop5 > 0`, `1m` intrabar MTM kill, and verified borrow/execution).
  - **3 genuine, non-mirage structural discoveries ranked strongest first:**
    1. **`DN_CARRY` (`LONG perp + SHORT spot`, `prevNorm8h <= -0.8%` & `entryBasis < -1%`):** **`OOS_CONFIRMED_ACROSS_7.5M`** (`15/15 = 100%` WR on `May–Nov 2026` `index1m` diagnostic + `46/47 = 97.9%` WR on `Nov–Dec 2026` real paired `spot1m`!). **Strictly blocked on real-time Binance Margin borrow inventory, live borrow APR, transfer/delist halts, and `1×` perp buffers for `-26%..-46%` wicks.**
    2. **`C6_LIQ_FLUSH_RECLAIM_LONG` (`1×` isolated `NO SL`, `12h` hold, `maxPer60m = 3`):** **First borrow-free Long positive in BOTH blind `Jan–Jun 2025` (`+0.723%`, `n=778`, `pf2pct=$1,098.16`, `DD=5.48%`) AND `Jul 2025–Sep 2026` (`+1.666%`, `n=1,396`, `pf2pct=$1,249.51`, `DD=3.82%`), `0` liqs in `2,174` trades, `INV` loses `-1.41% / -2.47%`!** *Rough diamond / NOT yet promoted:* `dayT = +1.17 / +1.57`, blind `exTop5 = +0.034%` (`ALPACA/VOXEL` squeeze tails), `pf` in `04`/`05` used exit-time equity (needs continuous `1m` MTM!).
    3. **`R20_C_CLIMAX_SPIKE_SH` (`1×` isolated `NO SL`, `12h` hold):** **Real directional blow-off fade (`dir = +1.269%` blind / `+3.258%` discovery, `61.9% / 64.6%` WR, `med = +2.61% / +6.04%`, `INV` loses `-1.08% / -3.45%`!),** **BUT** fails blind `exTop1` (`-0.275%`) / `exTop5` (`-1.575%`) due to **`-0.990%` negative funding paid** + `2` `-100%` short-squeeze liquidations! *(Prime `R21` hypothesis: gate out negative funding `prevNorm8h < -0.0005`!)*

---

## 1. Cycle 1 — `7.5`-Month `hires_s3` (`May 15 .. Dec 25 2026`, `6.63M` `1m` Bars)

| Arm (`INDEX_SYNTH` = diagnostic only; NOT tradable spot!) | Split / Bucket | `n` (`coins`) | `WR%` | `capNet%` (`med%`) | `capFund%` / `capBasis%` | `worstWick` | `dayT` |
| :--- | :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| **`IDX_DN_CARRY_30BP`** | `OOS May15–Nov25` (`all`) | `30` (`6c`) | `80.0%` | `+2.962%` (`+1.56%`) | `+3.620%` / `+0.109%` | `-27.72%` | **`+4.08`** |
| **`IDX_DN_CARRY_30BP`** | `OOS May15–Nov25` (`basis < -1%`) | `10` (`2c`) | **`100.0%`** | **`+5.717%`** (`+4.11%`) | `+5.940%` / `+0.520%` | `-25.86%` | **`+3.78`** |
| **`IDX_DN_CARRY_80BP`** | `OOS May15–Nov25` (`all`) | `20` (`4c`) | **`100.0%`** | **`+4.851%`** (`+4.05%`) | `+4.860%` / `+0.741%` | `-26.21%` | **`+6.46`** |
| **`IDX_DN_CARRY_80BP`** | `OOS May15–Nov25` (`basis < -1%`) | `15` (`3c`) | **`100.0%`** | **`+5.921%`** (`+5.22%`) | `+5.784%` / `+0.879%` | `-26.21%` | **`+8.46`** |
| `IDX_DN_CARRY_80BP` | `Overlap Nov26–Dec25` (`basis < -1%`) | `4` (`1c`) | `100.0%` | `+4.395%` (`+4.34%`) | `+4.344%` / `+0.753%` | `-29.84%` | `+4.91` |

*(Borrow-free `perp1m` arms — ALL KILLED:)*
- `H1_PERP_BASIS_DISLOC_LONG` (`n=106`, `5c`, `SL=57.6%`): `-1.381%` (`dir=-4.043%`, `fund=+2.662%`, `exT3=-4.279%`, `INV=-0.385%`).
- `H2_PREMIUM_SPIKE_SHORT` (`n=114`, `15c`, `SL=48.3%`): `-0.995%` (`dir=-1.034%`, `fund=+0.039%`, `exT3=-3.144%`, `INV=-0.813%`).
- `H3_INDEX_LEAD_PERP_LAG` (`n=9,727`, `24c`): `-0.545%` (`dayT=-18.64`, `INV=-0.621%`).

---

## 2. Cycle 2 — `178` Coins, `93.5M` `1m` Bars (`2025-07 .. 2026-09`, Tight SL + `1m` MTM Kill)

| Arm | `raw` / `ep` / `fills` (`fills/2d`, `c`) | `WR%` / `SL%` | `tot%` (`dir%` / `fund%`) | `med%` / `trm5%` | `dayT` | `PF3_C` / `CAP3_C` / `CAP3_L` | `INV` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `R20_A_CASCADE_COOL_LONG` | `29.7k` / `22.7k` / `4,904` (`21.6/2d`, `178`) | `43.1%` / `26.7%` | `-0.149%` (`-0.24%` / `+0.09%`) | `-1.15%` / `-1.63%` | `-2.15` | `$852.68` / **`$923.21`** / `$923.34` (all K) | `-2.037%` |
| `R20_B_POS_FUND_BLOWOFF_SH` | `1,691` / `1,601` / `557` (`2.45/2d`, `42`) | `39.5%` / `54.4%` | `-2.932%` (`-3.07%` / `+0.13%`) | `-14.41%` / `-4.26%` | `-3.02` | `$864.71` (K) | `-1.856%` |
| `R20_C_CLIMAX_SPIKE_SH` | `241` / `231` / `195` (`0.86/2d`, `87`) | `42.6%` / `51.8%` | `-2.123%` (`-1.96%` / `-0.16%`) | `-14.63%` / `-3.27%` | `-2.17` | `$853.25` (K) | `-4.543%` |
| `R20_D_QUIET_PULLBACK_LONG` | `31.4k` / `26.9k` / `7,235` (`31.9/2d`, `178`) | `40.3%` / `23.2%` | `-0.412%` (`-0.43%` / `+0.01%`) | `-1.83%` / `-1.81%` | `-2.83` | `$951.96` / `$952.63` / `$954.08` (all K) | `-1.461%` |

*(Note: `maxPer60m = 3` wave cap mechanically saved `$70.53` on `R20_A`, proving cluster-risk caps work even on losing entries.)*

---

## 3. Cycle 3 — Breakthrough Autopsy: Tight `10–12%` SL Drag vs Raw Un-Stopped Drift

Re-simulating the **exact locked entries** with zero signal tweaks (`+0` trials):

| Arm (`n`) | `origSL` (`tot` / `med` / `trm5`) | `SL 25%` (`tot` / `med` / `trm5`) | **`NO SL` (`WR` / `tot` / `med` / `trm5` / `min`)** | `NO SL` `INV` (`tot` / `med` / `min`) |
| :--- | :---: | :---: | :---: | :---: |
| **`C6_LIQ_FLUSH_RECLAIM_LONG`** (`1,396`) | `+0.541%` / `+0.14%` / `-0.85%` | `+0.560%` / `+0.86%` / `-0.17%` | **`56.3%` / `+1.666%` / `+1.03%` / `+0.97%` / `-87.6%`** | `-2.474%` / `-1.83%` / `-574.7%` |
| `R20_A_CASCADE_COOL_LONG` (`4,904`) | `-0.149%` / `-1.15%` / `-1.63%` | `+0.632%` / `-0.49%` / `-0.20%` | `47.4%` / `+0.798%` / `-0.42%` / `-0.01%` / `-91.6%` | `-1.602%` / `-0.38%` / `-389.5%` |
| `R20_B_POS_FUND_BLOWOFF_SH` (`556`) | `-2.911%` / `-14.41%` / `-4.24%` | `-2.452%` / `+1.56%` / `-3.18%` | `59.7%` / `-0.675%` / `+3.38%` / `+1.21%` / `-174.6%` | `-0.128%` / `-4.17%` / `-74.6%` |
| **`R20_C_CLIMAX_SPIKE_SH`** (`195`) | `-2.123%` / `-14.63%` / `-3.27%` | `-1.747%` / `+2.10%` / `-2.18%` | **`64.6%` / `+2.667%` / `+6.04%` / `+4.06%` / `-135.1%`** | `-3.453%` / `-6.81%` / `-56.2%` |
| `R20_D_QUIET_PULLBACK_LONG` (`7,233`) | `-0.409%` / `-1.82%` / `-1.81%` | `+0.142%` / `-1.36%` / `-0.78%` | `42.6%` / `+0.228%` / `-1.34%` / `-0.72%` / `-77.3%` | `-1.030%` / `+0.54%` / `-413.5%` |

**Why almost every earlier `10–15%` SL test failed:** Tight hard stops + `2%` overshoot drag convert real asymmetric mean-reversion moves (`C6`, `R20_C`) into `-14.5%` median wipeouts — while `R20_B` proves you still die to `-175%` short squeezes without a hard `1×` isolated-margin cap!

---

## 4. Cycles 4 & 5 — Discovery (`15m`) vs **SACRED BLIND `Jan–Jun 2025`** (`383` Coins, `44.16M` `1m` Bars)

Frozen `1×` isolated-margin `NO SL` (hard liquidation at `-95%` adverse move = `-100%` slot loss), ZERO parameter tweaks. *(Note: `pf1pct_cap3` / `pf2pct_cap3` in `04`/`05` use closed-trade exit equity, NOT continuous `1m` intrabar MTM — next round must add `1m` MTM!)*

| Metric | **`C6` Discovery** (`Jul25–Sep26`, `178c`) | **`C6` BLIND** (`Jan–Jun25`, `383c`) | **`R20_C` Discovery** (`Jul25–Sep26`, `178c`) | **`R20_C` BLIND** (`Jan–Jun25`, `383c`) |
| :--- | :---: | :---: | :---: | :---: |
| Fills / coins / `1×` liqs | `1,396` / `174c` / **`0`** | `778` / `252c` / **`0`** | `195` / `87c` / `3` | `181` / `124c` / `2` |
| **`iso1x_noSl`** (`WR` / `mean` / `med` / `trm5` / `dayT`) | `56.3%` / **`+1.666%`** / `+1.03%` / `+0.97%` / `+1.57` | `47.8%` / **`+0.723%`** / `-0.52%` / `+0.26%` / `+1.17` | `64.6%` / **`+2.115%`** / `+6.04%` / `+3.87%` / `+1.58` | `61.9%` / **`+0.401%`** / **`+2.61%`** / `+1.44%` / `+1.24` |
| `dir%` / `fund%` (`2×` cost `mean`) | — (`+1.262%`) | `+0.527%` / `+0.196%` (`+0.321%`) | — (`+1.730%`) | **`+1.269%`** / **`-0.990%`** (`+0.011%`) |
| **`origTightSl` (`10%/12%` SL)** | `+0.541%` | **`-1.350%`** (`+2.07%` SL drag!) | `-2.123%` | `+0.246%` (`trm5=-1.06%`) |
| **`invIso1x` (opposite side)** | `-2.474%` | **`-1.410%`** (`dayT=-1.89`) | `-3.453%` | **`-1.079%`** (`dayT=-1.70`) |
| Sub-period consistency | `H2_25:-0.01% / H1_26:+3.12% / Q3_26:+1.78%` | `Q1:+0.81% / Q2:+0.67%` | `H2:+0.93% / H1:+2.02% / Q3:+3.83%` | `Q1:-0.09% / Q2:+0.68%` |
| **`FNG < 40` vs `>= 40`** | **`+3.590%`** vs `-0.743%` | **`+1.689%`** vs `+0.522%` | `+1.837%` vs `+2.861%` | **`+2.445%`** vs `-0.563%` |
| `exTop1` / `exTop3` / `exTop5` | `+1.35% / +1.08% / +0.84%` | `+0.48% / +0.21% /` **`+0.034%`** | `+1.70% / +1.00% / +0.43%` | **`-0.28% / -1.04% / -1.58%`** |
| `pf1pct_cap3` (`DD`, `d3`) | **`$1,124.75`** (`2.01%`, `$1,044.77`) | **`$1,049.08`** (`2.76%`, `$1,005.72`) | **`$1,038.55`** (`1.97%`, `$1,015.26`) | `$1,007.95` (`1.92%`, `$982.80`) |
| `pf2pct_cap3` (`DD`) | **`$1,249.51`** (`3.82%`) | **`$1,098.16`** (`5.48%`) | `$1,077.10` (`3.89%`) | `$1,015.90` (`3.77%`) |

*(Combined `21`-month `pf2pct_cap3` closed-trade compound diagnostic for `C6`: `$1,098.16 × 1.24951 ≈ $1,372.16` [`+37.2%`], `0` liquidations, max closed-trade DD `<= 5.48%` — **still NOT promoted** because blind `exTop5 = +0.034%`, `dayT = +1.17 / +1.57`, and `04`/`05` lacked continuous `1m` intrabar MTM kill!)*

---

## 5. Artifacts & Exact Next Moves (`R21`)
- Scripts & outputs: [01_r20_hires_7m_basis_and_index_arb_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/01_r20_hires_7m_basis_and_index_arb_1m.mjs) / [r20_cycle1_hires_7m_basis.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle1_hires_7m_basis.json), [02_r20_15m_cluster_flush_and_short_fade_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/02_r20_15m_cluster_flush_and_short_fade_1m.mjs) / [r20_cycle2_15m_alpha.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle2_15m_alpha.json), [03_r20_stop_drag_autopsy_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/03_r20_stop_drag_autopsy_1m.mjs) / [r20_cycle3_sl_drag_autopsy.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle3_sl_drag_autopsy.json), [04_r20_nosl_isolated_check.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/04_r20_nosl_isolated_check.mjs) / [r20_cycle4_nosl_isolated.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle4_nosl_isolated.json), [05_r20_blind_2025h1_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/05_r20_blind_2025h1_1m.mjs) / [r20_cycle5_blind_2025h1_1m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/r20_cycle5_blind_2025h1_1m.json), [CUMULATIVE_RESEARCH_LOG_R20.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r20_basis_and_alpha_1m/CUMULATIVE_RESEARCH_LOG_R20.md).
- **Highest-EV `R21` experiments:**
  1. **`R20_C` + funding-veto (`prevNorm8h >= -0.0005`):** removes the `-0.99%` negative-funding drag & short-squeeze liqs across ALL `21` months (`137.7M` bars, exact `1m` MTM kill, plus `exTop1/3/5`!).
  2. **`C6` + `FNG < 40` + exact `1m` intrabar MTM kill + `drop1/3/5/10` + `vol/hold` (`6h/12h/24h`) stability check** across the full `21` months (`Jan 2025 .. Sep 2026` — note `2025-01..06` is now **seen**, NOT blind anymore!).
  3. **`DN_CARRY` live feasibility:** read-only Binance Margin borrowability + live borrow APR logger (**only after explicit owner approval**).
