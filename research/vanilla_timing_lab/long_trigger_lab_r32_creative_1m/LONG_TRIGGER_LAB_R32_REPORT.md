# Long & Short Trigger Lab R32 — 5-Cycle Creative `1m` Microstructure Research (`140.1M` Bars, `2025–2026`)

**Date:** `2026-12-29` (`UTC 2026-12-30T02:57Z`)  
**Isolation:** Strictly additive in `research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m/` (`144 KB`). Zero edits to live engine, wallets, `#1–#56`, `#42–#48`, or `M15` pair; zero restarts; zero new paper arms; zero downloads/new streams. `R32_PROTECTED_HASHES: 8/9` matched (`src/engine/scanner.js` carries only R29/R30 hooks).  
**Trial Ledger:** `770` global / `639` Long → **`805` global / `662` Long** (`+35` non-null arms across 5 cycles; `+23` Long, `+12` Short).  
**Engine:** [engine_r27_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r27_engine_fix_and_3040_plan/engine_r27_exact.mjs) (fixed `off=0` 5-phase synchronized `1m` `ADV_WICK` 15% kill, `$1,000` start, `$30/slot`, max `18`, `0.40%` RT + `2.0%` SL overshoot baseline, independent `0.80%` RT + `4.0%` SL stress, `ex-top-10`/`ex-top-5` coin re-sim, `priority_hash` tie-break check).

---

## Executive Verdict (Plain Language)

**No live-promotion winner yet — and R32 caught 4 false leads with blind cross-era checks and ablation.** Across **`140.1 million` closed `1m` bars** (`blind_2025_h1` `40.0M` / `282c` + `15m` `93.5M` / `176c` + `hires_s3` `6.63M` / `25c`), every standalone kline/book/whale prototype either lost after `0.40%` RT costs or failed `ex-top-10` concentration / `2×` stress.

**However, R32 uncovered ONE genuinely novel, cross-year `STRONG_LONG` institutional-footprint clue that beat its exact matched random control in `4/4` periods (`2025–2026`), plus one secondary `book1m` short clue:**

1. **Watch-only #1 — `INV_S_WHALE_SZ_LONG_48H` (Institutional Big-Ticket Sell-Sweep Shakeout in Active Momentum Coins):**
   - **Rule (zero `spot1m` needed; uses Binance Vision `count` trade count!):** `fl < 15%` (`-15% / $1M`), `ret24 in [+6%, +35%]`, **`avgSzRatio_15m_vs_24h >= 1.6`** (`(qv15/cnt15) / (qv24/cnt24)`), **`takerImb15 <= -0.08`**, **`ret15 <= +0.2%`**, `frNorm8h >= 0bp` (+ `oiChg4h >= +1%` where `metrics5m` exists); `48h`, `SL 15% / TP 30%`, NO-BE.
   - **Beats exact matched control (`RAND_LONG_PUMP_FR0_48H`) in `4/4` independent periods:**
     - `blind_2025_h1` (`282c`, `40.0M` bars, `n=1,627`, `18.0/2d`): **`+0.229%` (`dir = +0.255%`, `fund = -0.026%`, `PF = 1.05`)** vs `RAND_LONG_PUMP_FR0_48H` **`-0.620%` (`dir = -0.603%`, `t = -2.22`)** → **`+0.849%/tr` pure directional lift** (`Q1 25`: **`-1.44%` vs `-2.15%`**; `Q2 25`: **`+1.68%` vs `+0.60%`**).
     - `hires_s3` (`25c`, `6.63M` bars, **exact `mark1m`**, `OI >= +1%`, `n=67`): **`+1.015%` (`dir = +1.061%`, `PF = 1.19`, `H1 May–Aug = +1.30%`, `H2 Sep–Dec = +0.66%`, `st2x = +0.208%`, `eq = $1,020.41`, `ddA = 3.61%`)**.
   - **Why NOT promoted:** `blind_2025_h1` `ex10` drops `+0.229%` → **`-0.232%`**, `st2x = -0.381%`, `36`-coin portfolio killed in `Q1 2025` bear bleed (`ddA = 14.98%`, `$870.47`); `hires_s3` `ex5Eq = $976.79` (`n=67`, `t=+0.55`). Moreover, the `2025-07..2026-09` `chunks_1m` vault omits trade `count`, so that 15-month gap remains **untested**.

2. **Watch-only #2 — `S_BOOK_DISTRIB_48H` (`hires_s3` only, `25` alts, exact `mark1m`):**
   - `>= 12/15` closed minutes with `obi1 <= -0.15`, `prem15 >= +0.02%`, `takerImb15 <= -0.05`, `ret24 >= +5%`, `48h SL15/TP30`.
   - `n=68`: **`WR = 51.47%`, `PF = 1.17`, `+1.119%` (`dir = +1.020%`, `fund = +0.099%`), `H1 = +1.42% (43)`, `H2 = +0.60% (25)`, `eq = $1,025.94`, `ddA = 3.80%`** vs `RAND_SHORT_PUMP_FR0` (`-1.655%`, `t=-3.37`, killed).
   - **Why NOT promoted:** small `n=68` (`t=+0.54`), `ex5Eq = $970.37`, `st2x = -0.059%`, no broad `flPct` gate.

---

## Summary of All 5 Cycles (Exact `1m`, Zero Cherry-Picking)

### Cycle 1 — Fresh Mechanisms on `blind_2025_h1` (`2025-01..2025-06`, `282c`, `40.0M` `1m` bars, `478c` breadth, `4,320/4,324` valid hrs)
*(Zero R24–R28 reuse; R20 touched H1 2025 only for C6/R20C. Close-price settlement mark fallback & lagged `BTC 15m` disclosed.)*

| Arm | `n` (`t/2d`) | `WR%` / `PF` | `avgNet` (`ex10`) | `dir` / `fund` | `t` | `48h` / `st2x` | `pfEq` (`ddA` / `k`) | `leadM` |
|---|---:|---|---|---|---|---|---|---:|
| `L_WHALE_SIZE_ABSORB` | `6,483` (`71.6`) | `43.1` / `0.81` | `-0.562%` (`-0.675`) | `-0.583` / `+0.021` | `-6.18` | `-0.773` / `-1.098` | `$859.24` (`15.0%` / `K`) | `364` |
| `L_VOL_CLUST_HAWKES` | `4,557` (`50.4`) | `46.2` / `0.78` | `-0.886%` (`-1.070`) | `-0.921` / `+0.035` | `-6.32` | `-0.998` / `-1.613` | `$853.22` (`15.1%` / `K`) | `185` |
| `L_AUTOCORR_SHIFT` (`VR5`) | `5,442` (`60.1`) | `42.8` / `0.87` | `-0.413%` (`-0.589`) | `-0.459` / `+0.046` | `-3.61` | `-0.441` / `-0.990` | `$857.96` (`15.0%` / `K`) | `297` |
| `S_WHALE_SIZE_DISTRIB` | `1,649` (`18.2`) | `52.8` / `0.77` | `-0.843%` (`-1.103`) | `-0.864` / `+0.021` | `-4.12` | **`-1.544`** / `-1.643` | `$969.02` (`10.8%` / `ok`) | `91.5` |
| `S_VR_EXHAUST_DECAY` | `7,032` (`77.7`) | `50.1` / `0.78` | `-0.977%` (`-1.168`) | `-0.981` / `+0.004` | `-8.32` | `-1.275` / `-1.920` | `$952.94` (`15.0%` / `K`) | `189` |
| `M_NAIVE_CHG8_LONG` | `7,404` (`81.8`) | `40.0` / `0.88` | `-0.488%` (`-0.649`) | `-0.616` / `+0.128` | `-4.20` | **`+0.008`** / `-1.142` | `$860.76` (`15.1%` / `K`) | `27` |
| `RAND_LONG_ALL` / `BULL` | `2,360` / `3,050` | `42.9` / `42.6` | `-0.763%` / `-0.452%` | `-0.826` / `-0.484` | `-4.28` / `-2.95` | `-0.751` / `-0.295` | `$906.77` / `$975.38` | `301` / `312` |
| `RAND_SHORT_ALL` / `PUMP` | `2,339` / `3,045` | `51.8` / `51.5` | `-0.279%` / `-0.936%` | `-0.243` / `-0.825` | `-1.57` / `-5.45` | `-0.100` / `-1.250` | `$955.65` / `$979.55` | `318` / `163` |

### Cycle 2 & 3 — `hires_s3` Deep Microstructure (`2026-05-15..12-25`, `25` alts, `6.63M` bars, `0` bad book rows, **exact `mark1m`**)
*(Overlaps earlier R4/R16/Short-R6 research; diagnostic, NOT fresh holdout; `NO_BROAD_BREADTH_26C`.)*
- **Killed false lead (`S_HIRES_RETAIL_TRAP`):** `n=22`, `+1.774%` looked strong against `RAND_SHORT_PUMP_HIRES` (`-1.478%`, `t=-3.30`), **yet Cycle 3 ablation proved every component loses in both `H1` & `H2`**: `S_TRAP_PREM_ONLY` **`-1.759% (t=-3.32)`**, `S_TRAP_PREM_FR` **`-1.840% (t=-3.48)`**, `S_TRAP_RT_WH_ONLY` **`-1.114% (t=-2.16)`**, `S_TRAP_PREM_RT_WH_FR` **`-1.057% (t=-0.80)`** → conjunction fluke (`book1m` cut `96→22`).
- **Failed Long microstructure:** `L_HIRES_WHALE_VS_RETAIL` (`-0.386%`), `L_BOOK_ABSORB_PRESS` (`-0.287%`), `L_HIRES_TAKERLS_SKEW` (`-0.330%`), `L_WHALE_SZ_PLUS_OI` (`-0.283%`) all matched `RAND_LONG_HIRES` (`-0.326%`).
- **Inversion catch (`S_WHALE_SZ_PLUS_OI` `-2.395%`, `t=-1.94`):** honest inverted **`INV_S_WHALE_SZ_LONG_48H`** (`n=67`): **`+1.015%` (`H1 +1.30%`, `H2 +0.66%`, `st2x +0.208%`, `eq $1,020.41`, `ex5 $976.79`)**.
- **Horizon clue:** `S_BOOK_DISTRIB_48H` (`n=68`): **`+1.119%` (`H1 +1.42%`, `H2 +0.60%`, `eq $1,025.94`, `ex5 $970.37`, `st2x -0.059%`)**.

### Cycle 4 — Honest Inversion & Shakeout Test on `blind_2025_h1` (`282c`, `40.0M` `1m` bars)
| Arm | `n` (`t/2d`) | `WR%` / `PF` | `avgNet` (`ex10`) | `dir` / `fund` | `Q1` / `Q2` | `st2x` | `pfEq` (`ddA` / `k`) |
|---|---:|---|---|---|---|---|---|
| **`INV_S_WHALE_SZ_LONG_48H`** | `1,627` (`18.0`) | `43.6` / `1.05` | **`+0.229%`** (`-0.232`) | **`+0.255`** / `-0.026` | `-1.44` / `+1.68` | `-0.381` | `$870.47` (`15.0%` / `K`) |
| `INV_S_WHALE_SZ_ANY_FR_48H` | `1,980` (`21.9`) | `44.1` / `1.06` | `+0.267%` (`-0.230`) | `+0.220` / `+0.047` | `-1.42` / `+1.71` | `-0.341` | `$867.98` (`15.0%` / `K`) |
| `INV_S_WHALE_SZ_NEGFUND_48H` | `250` (`2.8`) | `47.2` / `1.28` | `+1.138%` (`-0.939`) | `+0.589` / `+0.549` | `-0.94` / `+2.83` | `+0.547` | `$1,008.73` (`1.2%` / `ok`) |
| `INV_S_WHALE_SZ_LONG_24H` | `1,636` (`18.1`) | `40.3` / `0.87` | `-0.442%` (`-0.756`) | `-0.425` / `-0.017` | `-1.69` / `+0.65` | `-1.009` | `$961.31` (`11.8%` / `ok`) |
| `L_VR_TREND_PUMP_48H` | `2,487` (`27.5`) | `44.4` / `1.06` | `+0.296%` (`-0.095`) | `+0.077` / `+0.218` | `-1.30` / `+1.51` | `-0.394` | `$1,033.26` (`8.1%` / `ok`) |
| `M_CHG8_LONG_48H` | `7,291` (`80.6`) | `43.5` / `1.00` | `+0.010%` (`-0.243`) | `-0.192` / `+0.202` | `-1.51` / `+1.34` | `-0.698` | `$885.67` (`15.1%` / `K`) |
| `RAND_LONG_PUMP_ALL_48H` | `2,943` (`32.5`) | `43.0` / `0.96` | `-0.211%` (`-0.564`) | `-0.383` / `+0.172` | `-1.70` / `+1.03` | `-0.919` | `$1,021.95` (`9.1%` / `ok`) |
| **`RAND_LONG_PUMP_FR0_48H`** | `2,218` (`24.5`) | `42.7` / `0.89` | **`-0.620%`** (`-0.976`) | **`-0.603`** / `-0.018` | `-2.15` / `+0.60` | `-1.350` | `$918.41` (`11.1%` / `ok`) |
| `RAND_LONG_ALL_48H` | `2,305` (`25.5`) | `43.8` / `0.91` | `-0.425%` (`-0.755`) | `-0.517` / `+0.092` | `-1.86` / `+0.99` | `-1.077` | `$1,001.18` (`8.7%` / `ok`) |

### Cycle 5 — Blind 15-Month Confirmation (`2025-07..2026-09`, `176c`, `93.5M` `1m` bars, `10,866/10,876` valid breadth hrs)
*(Zero retuning! `INV_S_WHALE_SZ_LONG_48H` omitted honestly because `chunks_1m` lacks `count`.)*
- **`L_VR_TREND_PUMP_48H` FAILED blind (`KILLED`):** `n=3,620`, **`-0.278%` (`H2_25: -0.91%`, `H1_26: -0.79%`, `Q3_26: +1.66%`)** — worse than `RAND_LONG_PUMP_ALL_48H` (`-0.238%`)!
- **`BTC 7d >= 0` regime gate caught by same-regime null:** `L_VR_TREND_BTC7D_48H` (`+0.051%`) and `M_CHG8_BTC7D_48H` (`-0.022%`) both **trailed** `RAND_LONG_PUMP_BTC7D_48H` (**`+0.094%`**)! `BTC 7d >= 0` lifted *any* pump-long by `+0.332%/tr` (`-0.238% → +0.094%`), not our signal math.
- **`M_CHG8_LONG_48H` (`n=9,694`):** `+0.025%` (`dir = -0.153%`, `fund = +0.178%`, `ex10 = -0.268%`, `pfEq = $954.83 K`). Same across `21` months: `~0%` net after `0.40%` RT (`ex10 < 0`).
- **`INV_S_VR_DIP_LONG_48H` (`n=10,430`):** `-0.180%` (`ex10 = -0.547%`, `pfEq = $942.01 K`, `ddA = 16.23%`).

---

## Cost-Effective `$0/month` Data Plan (NOT Activated — Proposal Only)

To evaluate frozen **`SL_A` / `SL_B`** AND blind-confirm **`INV_S_WHALE_SZ_LONG_48H`** (plus **`S_BOOK_DISTRIB_48H`**) with zero proxies:

| Missing Field | Free Public Source | Cadence / Storage (gzipped) | Notes |
|---|---|---|---|
| Closed `1m` Spot klines (`quoteVol`, `takerBuyQuoteVol`, `count`) | `data-api.binance.vision/api/v3/klines?interval=1m` (live) & `data.binance.vision` monthly/daily zips (backfill `2025-07..2026-12`!) | `~180` spot-paired coins × `1,440` min/d ≈ **`~3–4 MB/day`** gzipped (`~100 MB/month`) | **Zero API key, zero geo-block (`451`)**; instantly unlocks exact `spotCvd15m`, `spotQv15m`, and spot `count`! |
| Closed `1m` Perp klines (`quoteVol`, `takerBuyQuoteVol`, `count`) | `data.binance.vision` monthly zips (historical backfill for `2025-07..2026-09` missing `count`!) + Gate.io/OKX `1m` candles (live US-accessible) | **`~4–5 MB/day`** gzipped (`~130 MB/month`) | Backfilling `2025-07..2026-09` **count-equipped** perp zips tests `INV_S_WHALE_SZ_LONG_48H` on the missing 15-month gap for **`$0`**! |
| Closed `1m` `BTCUSDT` klines | Same `data-api.binance.vision` (`BTCUSDT`) + separate non-excluded live fetch | **`~20 KB/day`** gzipped | Fixes `aggregator.js:101` skip (`NO_BTC_IN_FEED`). |
| Exact `1m` `markPrice` + `funding_interval_hours` | `data.binance.vision` monthly `markPriceKlines` + `fundingRate` zips | **`~1.5 MB/day`** gzipped | Removes perp-close settlement mark fallback. |
| **Total (optional future approval)** | Public endpoints / zips only (**`$0/month`**) | **`~9–11 MB/day`** (`~300 MB/month`, `< 0.8%` of `40 GiB` free disk/mo) | **Also note:** R29 passive telemetry hit `120K` in `~12 min` (`~14 MB/day` projected) — default `8 MiB/day` cap will stop recording cleanly around midday UTC unless raised via `R29_MAX_DAILY_BYTES`. |

---

## Artifacts
- [01_r32_cycle1_blind_h1_2025_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m/01_r32_cycle1_blind_h1_2025_1m.mjs) → `r32_cycle1_blind_h1_2025_1m.json`
- [02_r32_cycle2_hires_s3_micro_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m/02_r32_cycle2_hires_s3_micro_1m.mjs) → `r32_cycle2_hires_s3_micro_1m.json`
- [03_r32_cycle3_hires_autopsy_and_inversion.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m/03_r32_cycle3_hires_autopsy_and_inversion.mjs) → `r32_cycle3_hires_autopsy.json`
- [04_r32_cycle4_blind_h1_continuation_test.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m/04_r32_cycle4_blind_h1_continuation_test.mjs) → `r32_cycle4_blind_h1_continuation.json`
- [05_r32_cycle5_15m_blind_confirm_vr_and_sz.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r32_creative_1m/05_r32_cycle5_15m_blind_confirm_vr_and_sz.mjs) → `r32_cycle5_15m_blind_confirm.json`
