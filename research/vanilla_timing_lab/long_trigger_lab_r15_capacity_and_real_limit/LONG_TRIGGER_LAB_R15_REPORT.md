# Strong Long Trigger Lab R15 — Real Data Limit, Capacity Frontier & 4 Executed Destroy/Autopsy/Fix Cycles

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r15_capacity_and_real_limit/` (strictly additive; `0` edits to R1–R14, production, wallets, `docs/`, `v4_3`, or Git)
- **Roadmap:** `ROADMAP_R15_REAL_LIMIT.md` (explicitly drops the capacity-impossible `$262M` target to measure the **real** limit!)
- **Status:** `4_OF_4_R15_CYCLES_EXECUTED` · `0_PROMOTABLE_LONG_WINNERS` · `1_ROUGH_DIAMOND_TO_TEST_FROZEN_ON_6Y` (`M2 + fng>=40`)
- **Cutoff respected:** `2026-12-29T12:28:00Z` exclusive (`08:28 AST`). Zero reads of live tape, daily audits, ML dataset, `data/paper_trades*`, or the 6 saved blocks of the uncleanly ended 24h pilot. Zero network calls.
- **Trial ledger:** Cycle 3 adds `+3` preregistered mechanisms (`M1`, `M2`, `M3`). Conservative global count moves **`668 -> 671`** (**`537 -> 540` Long**). Cycle 4 adds `+0` new strategies (pure autopsy of `M1` & `M2`).
- **Protected hashes:** **`9/9` matched, `mismatches = 0`** (`protected_hashes_before.json` -> `protected_hashes_after.json`).

---

## Cycle 1 — Major Data Cracks Found Across Unused Caches

| Dataset | Verified Crack | Impact |
| :--- | :--- | :--- |
| `frontier_data/multivenue_1d/` (`284` files) | **`gate_`: `10,863 / 32,235` (`33.7%`) rows have `col2 > col1`!** **`okx_`: `2,694 / 25,768` (`10.5%`) rows have `col2 > col1` AND `25,682 / 25,682` (`100%`) reversed DESC** (`UTC+8` `16:00Z`). Only `bspot_` has `0` `col2 > col1` (`2` empty files). | `gate_` & `okx_` are **NOT** `[ts, qv, tbq]`! Treating them like `bspot_` breaks `33.7%` of Gate and `10.5%` of OKX. Confirmed dimensionless `[-1,+1]` imbalance only (`short_lab_r5/PREREG_SHORT_LAB_R5.md:12`). |
| `unseen_2025_2026_listings/` (`224` -> `223` non-equity, `BZUSDT` excluded, `2025-01-02 .. 2026-11-30`, `2.41M` `1h` bars, `0` post-cutoff) | **`242,082 / 2,413,259` (`10.03%`) zero-volume dead bars (`qv <= 0`)!** **`38` single-hour `>=5×` wicks!** **`566,381` funding rows: `1` duplicate-rate conflict, `28` non-standard intervals, `91.7%` `4h` (`518,954`), `7.1%` `1h` (`40,312`), `1.2%` `8h` (`6,737`), `0.02%` `2h` (`126`)!** | Any `8h` funding assumption on new 2025–26 listings is off by **`2×–8×`**! Dead flatlines fake `ATR -> 0` coils unless rejected. |
| `frontier_data/fng.json` | **`maxGapD = 4`** (`3`-day missing span). `dvol_BTC`, `dvol_ETH`, `defillama_stables` have `0` dup/badOrder/badVal/postCut (`maxGapD = 1`). | Never assume contiguous daily `fng` without lagged lookup. |
| `frontier_data/metrics_5y_weekly/` | Confirmed column layout in `phase187_out_of_box_6y_695c_lab.mjs:72`: `[dStr, col1, col2, gLS (global retail L/S), oiUsd, col5]` (`+24h` weekly-mean lag required). | Zero column guessing going forward. |

---

## Cycle 2 — R15 Engine Fixes (`engine_r15_limit.mjs`) & Analytical Capacity Frontier

`test_r15_engine_and_capacity.mjs`: **`3/3` passed** (`0.19s`, `47.6 MB` max RSS, `16.7 MB` footprint, `0` swaps):
- **Pathway A V4 (`createPathwayATrappedShortV4R15`):** wires R14 Cycle 2's winning **`R14A_NW8` (`nwLag=8, h=4.44`)** directly + clears `qvHist`/`premHist` on gap.
- **Destroyed R14's empty-`mtmMarks` flatten lie:** R14 silently flattened unmarked `NOMARK` at `entryPx` (`$0` price loss, `flat=2`); R15 converts it to fail-closed **`UNKNOWN_FLATTEN_LOCK`** (`flat=1, unknownLock=1, err=0.0e+0`).
- **Exact `resolvedAtTs` kill stamping:** stamps `killedConsAt` at exact `+3h` `EXTERNAL_LOCK_RECON_INIT_15` instead of late next-event arrival.

### Square-Root Almgren-Chriss Liquidity Limit (`dailySigma=8%, eta=0.5, feeRT=40bps, 40 tr/mo, maxConc=20`)
Scaling law: **`maxMonthlyProfit ∝ ADV × (netEdgeAt0)³`** (halving net edge cuts dollar profit **`8×`**!).

| Hypothetical Gross Edge (`Net@0`) | `$0.5M` ADV | `$2.0M` ADV | `$10M` ADV | `$50M` ADV | `$200M` ADV |
| :--- | :---: | :---: | :---: | :---: | :---: |
| `+0.80%` (`+0.40%` net) | `AUM* $11k` / `$30/mo` | `AUM* $44k` / `$119/mo` | `AUM* $222k` / `$593/mo` | `AUM* $1.11M` / `$2,963/mo` | `AUM* $4.44M` / `$11,852/mo` |
| `+1.50%` (`+1.10%` net) | `AUM* $84k` / `$616/mo` | `AUM* $336k` / `$2,465/mo` | `AUM* $1.68M` / `$12,324/mo` | `AUM* $8.40M` / `$61,620/mo` | `AUM* $33.6M` / `$246,481/mo` |
| `+2.50%` (`+2.10%` net) | `AUM* $306k` / `$4,287/mo` | `AUM* $1.23M` / `$17,150/mo` | `AUM* $6.13M` / `$85,750/mo` | `AUM* $30.6M` / `$428,750/mo` | `AUM* $122.5M` / `$1.72M/mo` |

---

## Cycle 3 — 3 Orthogonal Mechanisms on `223` Unseen 2025–2026 Listings (`k=48`, `48h`, `SL-15%`, `40bps RT + 2% SL over`)

Caveat: `DIAGNOSTIC_1H_NO_1M_WICK_PARITY_NO_EXACT_SETTLE_MARK` (funding rate-only via `1h` close proxy, reported separately from pure direction). Footprint: `8.80s`, `184.8 MB` max RSS, `145.5 MB` footprint, `0` swaps.

| Arm | `n` (`coins`) | `SL%` | `tot` (`dir` / `fund`) | `dayT` (`tot`/`dir`) | `2x` | `PF` (`kill`) | `exT10` | `H25` / `H1_26` / `H2_26` | `SHORT` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`M1_NEG_FUND_FLUSH_RECLAIM`** | `111` (`82`) | `35.1%` | `+3.927%` (`+2.363%` / `+1.564%`) | **`+0.05`/`-0.58`** | `+2.927%` | `$1,140.17` (no) | **`$958.80`** | `+6.89%` / **`-5.93%`** / `+0.24%` | `-4.818%` |
| **`M2_VOL_COMPRESS_RS_BREAK`** | `153` (`105`) | `16.3%` | `-0.248%` (`-0.188%` / `-0.059%`) | `-1.26`/`-1.21` | `-0.925%` | `$952.78` (no) | `$855.49` | `+0.41%` / `+0.88%` / **`-2.73%`** | `-2.040%` |
| `M3_POST_LISTING_BASE_BREAK` | `3,390` (`190`) | `19.4%` | `-0.926%` (`-1.059%` / `+0.134%`) | `-3.60`/`-3.87` | `-1.653%` | `$825.54` (**KILLED**) | `$825.54` | `-0.98%` / `-0.32%` / `-2.36%` | `-1.004%` |
| `C_RAW_NEG_FUND` | `6,530` (`214`) | `20.9%` | `-0.460%` (`-1.835%` / `+1.374%`) | `-1.99`/`-6.28` | `-1.211%` | `$855.16` (**KILLED**) | `$928.48` | `+0.62%` / `-1.22%` / `-2.18%` | — |
| `C_SIMPLE_MOM_24H` | `28,545` (`223`) | `16.6%` | `-0.619%` (`-0.759%` / `+0.141%`) | `-4.64`/`-5.44` | `-1.298%` | `$850.50` (**KILLED**) | `$850.50` | `-0.32%` / `-0.64%` / `-1.05%` | — |
| `C_AGE_3_45_ALL` | `9,505` (`223`) | `20.4%` | `-0.978%` (`-1.190%` / `+0.212%`) | `-4.49`/`-5.29` | `-1.722%` | `$824.14` (**KILLED**) | `$824.14` | `-0.85%` / `-0.94%` / `-2.02%` | — |

**`M3_POST_LISTING_BASE_BREAK`:** **KILLED** (loses BOTH Long `-0.926%` and Short `-1.004%`, negative in all 3 eras, killed in portfolio).

---

## Cycle 4 — Exhaustive Autopsy Destroys **BOTH** Cycle 3 Mirages (`cycle4_destroy_m1_m2.mjs`)

Footprint: `5.82s`, `177.9 MB` max RSS, `124.2 MB` footprint, `0` swaps. **Own methodological bug caught:** Cycle 3's `0.8%` `hourPools` sample created a **`+2.18%` phantom alpha illusion** on `M2` (`-2.006%` sampled vs **`+0.173%` exhaustive all-223-coin same-hour mean**!). Always use exhaustive same-hour benchmarks.

### 1. `M1_NEG_FUND_FLUSH_RECLAIM` -> **`MIRAGE_EXPOSED_SINGLE_OUTLIER_NO_COIN_ALPHA`**
- **Exhaustive same-hour universe:** `M1` `+3.927%` (`dir +2.363%`) vs ALL coins **`+4.139%` (`dir +4.014%`)** -> **`exUnivTot = -0.211%` (`dayT = +0.23`), `exUnivDir = -1.651%` (`dayT = -0.36`)!**
- **Single-day dependency:** **`2025-10-14` (`n=1`) printed `+191.39%`!** Drop top 1/3/5 days -> `dir`: **`+0.879%` / `-0.146%` / `-0.703%`**, `exUnivTot`: **`-1.919%` / `-3.035%` / `-3.764%`**!
- **Simpson's paradox on `vix >= 20`:** `H2_25` `vix>=20` (`n=5`) = `+38.223%` vs `H1_26` `vix>=20` (`n=5`) = **`-6.694%` (`exUniv = -7.116%`)**!
- **Real clue worth noting:** negative-funding carry exploded linearly across horizons (`h12 +0.589% -> h24 +0.982% -> h48 +1.564% -> h72 +2.807% -> h96 +3.518%`), yet unhedged Long direction collapsed (`drop5 dir = -0.703%`). Pure unhedged carry fails; *hedged/delta-neutral* carry is the only place that carry lives cleanly.

### 2. `M2_VOL_COMPRESS_RS_BREAK` -> **Standalone `RAW_MISS`, ONE Rough Diamond (`fng >= 40`)!**
- **Exhaustive same-hour universe:** `M2` `-0.248%` (`dir -0.188%`) vs ALL coins **`+0.173%` (`dir +0.115%`)** -> **`exUnivTot = -0.421%` (`dayT = -1.00`)!** Dropping top 3 days collapses `tot` to **`-1.833%` (`exUniv = -2.032%`)**.
- **Real ADV:** `p25 = $1.9M/day`, `med = $7.4M/day` (even *with* hypothetical `+1.5%` gross, optimal AUM is only **`~$320k–$1.2M`**).
- **HOWEVER — check Simpson's paradox on `fng >= 40` (`exUnivDir` spread `fng>=40` minus `fng<40`):**
  - `H2_25`: `fng<40` (`n=61`) **`-1.725%`** vs `fng>=40` (`n=22`) **`+2.813%`** (**`+4.538%` spread!**)
  - `H1_26`: `fng<40` (`n=30`) `+1.485%` vs `fng>=40` (`n=3`) **`+2.348%`** (**`+0.863%` spread!**)
  - `H2_26`: `fng<40` (`n=18`) **`-2.629%`** vs `fng>=40` (`n=19`) **`-0.391%`** (**`+2.238%` spread!**)
- Consistent `3/3` eras, **but** tiny `H1_26` `n=3` and `H2_26` still negative (`-0.391%`). Do **NOT** promote — queue **one frozen zero-tuning check** of `M2` gated by lagged `fng >= 40` on the separate **`archive_2021_2024_1h` (`395` coins, 4 full earlier years!)** in R16!

---

## Next Step (R16)
1. **Test `M2_VOL_COMPRESS_RS_BREAK` + lagged `fng >= 40` (frozen parameters, zero sweeps!)** on the completely separate **`archive_2021_2024_1h` (`395` coins, `2021–2024`, exhaustive same-hour benchmark, BTC separate, `2×` costs, `exTop10`, `15%` kill, day-clustered `t`-stats)** — proves or permanently kills the **one** surviving `3/3`-era rough diamond!
2. Also note: **all historical caches fail exact settlement `markPrice` and `1m` depth bands**; true `R15` live-ready validation still requires owner-approved `long_r5_forward_tape_v1` collection (`>=150` fresh episodes, `>=40` verified crypto coins).
