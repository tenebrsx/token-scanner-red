# Short Lab R5 Report — Diagnostic Lower-Resolution & Cross-Venue Flow Audit

**Status:** Complete · **No winner / No promotion** · `DIAGNOSTIC_LOWER_RESOLUTION_MINED_NOT_FRESH_NOT_LIVE_CANDIDATE`  
**Run:** `2026-12-29T21:41:29Z` (`4.42s`, peak RSS `249.44 MB`, free disk `10.95 GiB`, strict cutoff `2026-12-29T12:28:00Z`)  
**Multiplicity:** `351` cumulative trials (`345` prior through R4 + `6` R5 arms incl. matched controls; Bonferroni `z_adj = 3.80`)

## 1. Pre-Run Headroom & Post-Run Verification
- **Pre-run gates:** Disk `11 GiB` (`>=10 GiB`), memory free `34%` (`>=30%`), swap free `1.32 GiB` (`>=1 GiB`), HTTP `3040:200` / `3043:200`, PIDs `42907 / 44818 / 14595 / 8711` healthy, zero competing heavy jobs.
- **Post-run checks:** `9/9` protected SHA-256 hashes unchanged; HTTP `3040:200` / `3043:200`; disk `11 GiB`, memory free `36%`, swap free `1.32 GiB`.
- **Funding normalization audit (`mega_7y/funding` across 134/135 union symbols, 603,342 rows):** `arrayFmt=603,342`, `objFmt=0`, **`0` exact duplicates, `0` near-duplicates (`<60s`), `maxJit=0ms`, `0` conflicts**. (Only `BZUSDT` lacks funding; excluded as Brent oil.)
- **Root cause of `H1B` `unverifiedFunding = 80`:** 6 `t85_prem_1d` symbols have funding-vs-perp span mismatches (`FTMUSDT`, `NEIROETHUSDT`, `TONUSDT`, `UXLINKUSDT`, `WAVESUSDT` funding ends `2025-06-19/30` while perp continues to `2026-11-30`; `ICPUSDT` funding starts `2022-09-01` vs perp `2021-05-11`).
- **Root cause of `H2` `TRAIN=0 / DEV=0 / HOLDOUT_INT=11`:** OKX files store 300 rows where only the latest **`100` days (`2026-09-19..2026-12-27`) are non-zero**; older rows are `[ts, 0, 0]` and correctly excluded. Overlap with `all697_perp_1d` (ends `2026-11-30`) is only `4,559` eligible coin-days (`2026-09: 624`, `2026-10: 2,070`, `2026-11: 1,865`).
- **Sample accounting reconciliation:** `H1A` (`ETHUSDT 2021-02-02T10:00Z`, `HARD_SL -17.300%` price + `+0.847%` funding - `0.400%` fee = `-16.853%`, 5 settlements), `H1B` (`ETHUSDT 2021-03-15`, `TIME_EXIT +2.132%` price + `+0.633%` funding - `0.400%` fee = `+2.365%`, 15 settlements), and all `12` `H2` trades independently reproduced (`mean price +4.721%`, `fund +0.083%`, `net +4.405%`, `WR 81.82%`, `10` `PERP_VS_SPOT` / `2` `CROSS_PERP`, `1` censored `AXSUSDT 2026-11-29`).

## 2. All Six Arms (Plus Blocked H3)

| Arm | Raw / Exec (Cens / NoFill / UnvF) | Price % | Funding % | Fee % | Net % (2× Stress %) | WR / pctPF | Port Eq (2×) · MTM DD · Kill15 | exBest5% · exTop10Eq | Matched Control (`pBeatsMc` · `α`) | Day-Block CI95 (`t` vs `3.80`) | Verdict |
| --- | --- | ---: | ---: | ---: | ---: | --- | --- | --- | --- | --- | --- |
| `H1A_L10_PREM_COLLAPSE_1H` | `1,840 / 1,836` (`4 / 0 / 0`) | `-0.870` | `+0.121` | `0.40` | **`-1.149`** (`-1.750`) | `48.09% / 0.65` | `\$884.90` (`\$872.51`) · `15.57%` · **KILLED** `2021-04-06` | `-1.972%` · `\$1,000.00`* | `C1A`: `-1.221%` (`75.0%` · `+0.072%`, `95.16%` exact) | `[-1.386, -0.489]` (`t=-4.01`) | **FAIL** |
| `C1A_L10_MATCHED_RAND` | 200 draws (same `ts`, `volTier`, `btc4h`) | — | — | `0.40` | **`-1.221`** (`P5 -1.416, P95 -1.006`) | — | — | — | Baseline null for `H1A` | — | **NULL** |
| `H1B_T85_PREM_COLLAPSE_1D` | `1,209 / 1,208` (`1 / 0 / 80`) | `-2.632` | `+0.267` | `0.40` | **`-2.765`** (`-3.879`) | `43.96% / 0.58` | `\$860.79` (`\$864.82`) · `15.70%` · **KILLED** `2021-04-03` | `-4.128%` · `\$845.56` | `C1B`: `-2.536%` (`16.5%` · `-0.229%`, `98.51%` exact) | `[-2.964, -0.837]` (`t=-3.49`) | **FAIL** |
| `C1B_T85_MATCHED_RAND` | 200 draws (same `day`, `liq`, `vol`, `btc1d`) | — | — | `0.40` | **`-2.536`** (`P5 -2.991, P95 -2.125`) | — | — | — | Baseline null for `H1B` | — | **NULL** |
| `H2_MV_FLOW_DIV_1D` | `12 / 11` (`1 / 0 / 0`) | `+4.721` | `+0.083` | `0.40` | **`+4.405`** (`+3.796`) | `81.82% / 3.08` | `\$1,024.28` (`\$1,020.86`) · `1.03%` · No kill | `+3.375%` · `\$1,000.00`* | `C2`: `+3.393%` (`68.5%` · `+1.012%`, `100%` exact) | `[-2.311, +8.742]` (`t=+1.33`) | **WATCH / UNDERPOWERED** |
| `C2_MV_MATCHED_RAND` | 200 draws (same `day`, `liq`, `vol`, `btc1d`) | — | — | `0.40` | **`+3.393`** (`P5 -0.284, P95 +6.953`) | — | — | — | Baseline null for `H2` | — | **NULL** |
| `H3_LIQUIDATION_CASCADES` | — | — | — | — | — | — | — | — | — | — | **BLOCKED** (0 files) |

\*`exTop10Eq = \$1,000.00` on `H1A` (9 total tradeable alts) and `H2` (9 distinct coins across 11 executed trades) because dropping the top 10 winning coins removes the entire sample.

## 3. Purged Split Breakdown (`TRAIN / DEV / HOLDOUT_INT / PURGE_OR_WARMUP`)
- **`H1A`:** `TRAIN` `n=1,109` `-1.140%` (`s2x -1.764%`, `fund +0.152%`) · `DEV` `n=451` `-1.698%` (`s2x -2.307%`, `fund +0.099%`) · `HOLDOUT_INT` `n=264` `-0.558%` (`s2x -1.054%`, `fund +0.029%`) · `PURGE` `n=12` `+5.645%`.
- **`H1B`:** `TRAIN` `n=587` `-3.796%` (`s2x -4.909%`, `fund +0.358%`) · `DEV` `n=418` `-3.166%` (`s2x -4.375%`, `fund +0.255%`) · `HOLDOUT_INT` `n=186` `+1.026%` (`s2x +0.107%`, `fund +0.023%`) · `PURGE` `n=17` `+1.209%`.
- **`H2`:** `TRAIN` `n=0` · `DEV` `n=0` · `HOLDOUT_INT` `n=11` `+4.405%` (`s2x +3.796%`, `fund +0.083%`, `9` coins, `10` days).

## 4. What This Proves & What Is Needed Next
1. **Self-normalized premium collapse (`H1A`, `H1B`) fails as a directional short.** Funding carry (`+0.121%` / `+0.267%`) is positive, but directional price losses (`-0.870%` / `-2.632%`) overwhelm it, both hit the permanent `15%` MTM kill in April 2021, and `H1B` actually **underperformed** matched random shorts (`-0.229%`, `pBeatsMc = 16.5%`). Both `H1A` and `H1B` should NOT advance to live/paper.
2. **Cross-venue flow divergence (`H2`) is NOT a proven winner yet.** Across only `72` active overlapping days (`2026-09-20..2026-11-29`, zero train/dev), `11` trades earned `+4.405%` — **but** random shorts on the exact same 10 days earned **`+3.393%`** (`α = +1.012%`, `pBeatsMc = 68.5%`, `CI95 [-2.311, +8.742]`, `t = 1.33 < 3.80`). It also relied on `10/12` `PERP_VS_SPOT` triggers driven largely by Gate perp buying (`+0.17..+0.52`) vs Binance spot selling. Keep as `WATCH` only — do not promote or tune on these `11` trades.
3. **Evidence needed before any fresh Short R6:**
   - **Forward read-only multi-venue capture (`>= 6–12` months):** timestamped Binance/Gate/OKX/MEXC taker flow, mark/index basis, and funding on aligned clocks (plus real forced-liquidation WebSocket prints for `H3`).
   - **Do not run more short sweeps on the same mined `2021–2026` archives** (`351` trials already consumed).
