# Round 2B (`v2.1` Forward Fix + `STRONG_LONG` Risk/Union/Onset) & Round 3 (`STRONG_SHORT`)

> **Isolation:** Strictly inside `research/vanilla_timing_lab/v2_1/`. All Round 1 (`09c`) and `v2` logs preserved read-only. **ZERO** edits to `main`, `src/`, `server.js`, `data/`, `models/`, Carry/Union (`#27–#29`), cloud staging, or live daemon `PID 15868`. **NO promotion**; `18M` (`2025-07 → 2026-12`) is previously mined retrospective data. Cumulative trials in [experiment_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/experiment_registry.jsonl): **`247`**.

## 1. `v2.1` Forward Shadow Collector Fixes & Verification

Old `v2` collector (`PID 7973`) was stopped cleanly after verifying `2` cycles, `0` signals, `0` open positions, and `0` trades, and frozen with [AUDIT_STATUS.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2/forward_shadow/AUDIT_STATUS.md).

New [forward_shadow_collector_v2_1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2_1/forward_shadow/forward_shadow_collector_v2_1.mjs) passes **`8/8` strict fixtures** in [test_collector_v2_1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2_1/forward_shadow/test_collector_v2_1.mjs):
1. **Wall-time executable entry (`F1`):** `execTs = Math.ceil(observedWallTs / 60_000) * 60_000` (fixture verified `11:00:43.225Z` → `11:01:00.000Z`; exact boundary stays `11:01:00.000Z`; `+1ms` advances to `11:02:00.000Z`).
2. **Contiguous paginated `1m` updater (`F2a/F2b`):** `limit=90` multi-page backlog, deduped, catches `SL` at minute `75` of an `85m` backlog; missing middle `1m` bar immediately emits `CENSORED_GAP` (never skips!); `>12h` restart downtime emits `CENSORED_DOWNTIME_GAP`.
3. **Paginated reconciled funding (`F3`):** Uses `/fapi/v1/fundingInfo` real intervals (`1/2/4/8h`), dedupes by `fundingTime`, stores per-event `markSrc` (`EXCHANGE_FUNDING_MARK` / `MARK_PRICE_1M_OPEN` / `MISSING_MARK`), never substitutes `entryFillPx`, distinguishes `VERIFIED_ZERO_SETTLEMENTS` from `UNVERIFIED_EMPTY_FUNDING`, and never erases outcomes when funding is incomplete (`netPctKnownFunding` vs `netPctVerifiedComplete`).
4. **Honest controls & strict missingness (`F4`):** `CTRL_A15_HIST_PROXY` explicitly labeled as historical approximation (`topRatio=1`, retail from funding, `spot=perp` candle CVD, `OI→0`). Separate `CTRL_A15_OBS_BINANCE` fetches real Binance `topLongShortPositionRatio` + `globalLongShortAccountRatio` + real perp taker CVD and fails closed on missing metrics (spot CVD unavailable on `fapi` → flagged). Complete breadth fail-closed (`>= 95%` eligible `qv24 >= $5M` fetched). `CHAL_2..4` fail closed when OI is missing (`obs_skippedNoOiWouldFire` logged observationally only).
5. **Finite `$1k` MTM books, atomicity & guards (`F5a/F5b`):** 8 shared-observation books (`CTRL_A15_HIST_PROXY__S5`, `CTRL_A15_OBS_BINANCE__S5`, `CHAL_1_DIP_FRNEG_BASE__S5`, `CHAL_2_CONT_NOFR_38__S5/__S3/__S2`, `CHAL_3_CONT_WITHFR_549__S5`, `CHAL_4_DIP_FRNEG_FL25_OIF__S5`), fixed qty, no averaging, permanent unreset `15%` DD kill, state-first idempotent outbox flush, single-instance PID lock (`collector.pid`), and shared IP weight guard (`/fapi/v1/time` pre-check, `conc=2 / 220ms`, sleep `>= 1500`, zero-mutation abort `>= 1900`).
- **Live proof:** First attempt caught a real shared-IP burst (`RATE_BUDGET_HOLD weight=2028`, zero state mutation). Next `--once` cycle (`2026-12-29T11:00:00Z`) succeeded cleanly: `510` trading USDT perps, `148/148` eligible fetched (`breadthComplete: true`), `37` candidates checked, `peakCycleWeight1m: 1532`, `0` errors, `0` signals. Now running as detached daemon.

## 2. Round 2B — Risk Scales, Complementary Union, Concentration & Same-Episode Onset

Source: [r2b_sizing_union_and_same_ep_onset.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2_1/results/r2b_sizing_union_and_same_ep_onset.json) (`C-LAB-05` fixed, `maxConc=20`, `1.0×` max gross, `N_trials=230`).

| Book (`slot × 20`) | `n` | `Eq$` | `dPF` | `DDc / DDw` | `SR` | `DSR%` | `2x$` | `EX10$` | `kill15` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `NOFR_38__S2` | 508 | 1287.09 | 2.06 | 7.95 / 8.95 | 1.72 | 17.82 | 1220.03 | 1186.16 | **N** (`$1287.09`) |
| **`NOFR_38__S3`** | 508 | **1451.78** | **2.05** | 11.77 / 13.21 | **1.73** | **17.91** | **1340.09** | **1285.49** | **N** (`$1451.78`) |
| `NOFR_38__S5` | 506 | 1832.95 | 2.04 | 18.27 / 20.14 | 1.76 | 18.97 | 1606.79 | 1517.32 | Y (`$1140.73`, `26-01-31`) |
| `CONT_45__S3` | 412 | 1346.22 | 1.95 | 11.96 / 14.79 | 1.58 | 14.39 | 1255.19 | 1158.51 | **N** (`$1346.22`) |
| `CONT_549__S5` | 96 | 1093.37 | 1.80 | 7.68 / 8.15 | 0.68 | 2.32 | 1067.41 | 975.61 | **N** (`$1093.37`) |
| `A2_FL25_OIF__S5` | 43 | 1058.86 | 2.76 | 3.25 / 4.37 | 0.98 | 4.28 | 1048.76 | 993.66 | **N** (`$1058.86`) |
| `SOLO_CTRL_A15__S5` | 43 | 1014.38 | 1.14 | 4.57 / 4.59 | 0.24 | 0.45 | 997.64 | 913.76 | N |
| **`UNION_A15+NOFR38__S3`** | 551 | **1470.52** | **1.92** | 10.99 / 12.63 | **1.78** | **19.81** | — | **1269.58** | **N** (`P>A15=99.50%`) |
| `UNION_A15+NOFR38__S5` | 550 | 1872.20 | 1.91 | 17.18 / 19.51 | 1.81 | 20.94 | — | 1471.08 | Y (`P>A15=99.62%`) |
| `UNION_1H+NOFR38__S3` | 555 | 1446.40 | 1.83 | 11.52 / 12.97 | 1.68 | 16.41 | — | 1236.54 | **N** (`P>1H=94.48%`) |

- **Concentration (`NOFR_38` vs `CONT_549` vs `A1`):**
  - `NOFR_38`: **`130` active days**, `top1DayShare = 22.42%`, `top3DaysShare = 55.21%`; `exTop1D = $1,608.11`, `exTop3D = $1,302.07`, `exTop5D = $1,234.24`, `exOct10 = $1,521.72`, `exJan19 = $1,894.38`.
  - `CONT_549`: `28` active days, `top1DayShare = 53.95%`, `top3DaysShare = 100.75%`.
  - `A1_BASE`: `93` active days, `top1DayShare = 113.36%`, `top3DaysShare = 188.60%`.
- **Regime truth (`NOFR_38`):** `BTC < -5%`: `n=264, +5.525%` · `BTC -5..-2%`: `n=373, +0.439%` · `BTC -2..+2%`: `n=103, -0.004%` · `BTC > +2%`: `n=4, -3.647%`. `FL >= 50%`: `n=464, +3.240%` · `25..50%`: `n=167, -0.345%`. Strictly a **panic-flush liquidation-absorption alpha**.
- **Same-episode earlier onset verdict:** **NO** causal arm achieved positive-expectancy earlier detection on Vanilla's own `UP8` episodes (`CTRL_A15 = 16`, `CTRL_EQ1H = 30`). `NOFR_38`/`CONT_45`/`CONT_549`/`A1`/`A2` share **`both = 0` episodes** with both controls. Only lowering `EQ1H` cadence (`1h → 15m`, `R2_B1`: `-30m`, `+0.26%`, `EX10=$636.47`) or loosening `longScore` (`68/70`: `-45m`, `+1.34%`, `12k–13k` trades, `avg -0.47%..-0.54%`) overlapped.

## 3. Round 3 — Strictly Isolated `STRONG_SHORT` Research (`0/25` Arms Profitable)

Source: [r3_01_short_summary.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2_1/results/r3_01_short_summary.json) (`184` clean perps, `5%` slot × `20` = `1.0×` gross, `C-LAB-05` fixed, anti-squeeze `fr >= 0`, `N_trials=247`). **No label inversion claimed.**

- `SS` Waterfall: `ss_score>=75`: `737` · `ss_cvd<=-10`: `279,857` · `ss_fr>=-2.5bp`: `760,362` · blocked (`270`): `NEAR_EXHAUSTION 177`, `FLIP_SHORT 50`, `CHOP_NO_TRADE 43` · fired: `378` raw bars.

| Arm (all `SHORT`, `0.40%` RT + `2%` SL ov) | `ex` | `avg%` | `fund%` | `b24` | `Eq$` | `dPF` | `DDw%` | `SR` | `EX10$` | `tEp` | `posM` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `R3_CTRL_RAND_ELIG_S` | 3595 | -0.624 | -0.070 | -0.064 | 351.78 | 0.83 | 69.72 | -1.39 | 249.09 | -2.05 | 6/18 |
| `R3_CTRL_A15_SS` | 251 | -4.953 | +0.105 | -3.268 | 528.69 | 0.49 | 48.02 | -3.69 | 461.67 | -2.96 | 4/18 |
| `R3_CTRL_EQ1H_SS_1H` | 80 | -2.735 | -0.049 | -2.813 | 893.25 | 0.68 | 14.39 | -1.16 | 794.82 | -1.51 | 9/17 |
| `R3_CTRL_A15_FS` | 973 | -1.163 | -0.103 | +0.124 | 553.09 | 0.83 | 51.21 | -1.62 | 385.81 | -1.56 | 5/18 |
| `R3_ALT_FRPOS_ONLY` (`fr>=2bp`) | 1530 | -2.137 | +0.234 | -0.816 | 298.77 | 0.72 | 71.41 | -3.48 | 254.31 | -4.11 | 3/18 |
| `R3_SA1_FAIL_CONT_BASE` | 3071 | -1.613 | +0.060 | -0.681 | 192.38 | 0.73 | 82.04 | -2.79 | 197.30 | -2.42 | 5/18 |
| `R3_SA2_FAIL_CONT_FRPOS_OIB` | 772 | -2.339 | +0.110 | -1.072 | 461.28 | 0.65 | 56.69 | -2.49 | 385.88 | -1.78 | 6/18 |
| `R3_SA3_FAIL_CONT_BROAD_WEAK` | 838 | -1.793 | +0.084 | -1.692 | 491.76 | 0.70 | 52.41 | -2.74 | 387.81 | -1.90 | 5/18 |
| `R3_SA4_CONT_GE_4.0` *(b24 omitted)* | 1608 | -2.862 | +0.165 | — | 194.33 | 0.68 | 80.68 | -4.48 | 199.32 | **-7.34** | **1/18** |
| `R3_SB1_LH_ROLLOVER` | 4529 | -2.698 | +0.082 | -1.546 | 198.99 | 0.69 | 81.23 | -3.43 | 194.11 | **-6.61** | **0/18** |
| `R3_SB3_LH_ROLLOVER_BTC_BEAR` | 1293 | -3.332 | +0.078 | -2.365 | 265.41 | 0.61 | 74.19 | -3.10 | 217.70 | **-5.84** | 3/18 |
| `R3_SC1_WATCH_FAIL_24H` | 9068 | -1.101 | +0.023 | -0.477 | 199.09 | 0.75 | 80.29 | -2.96 | 195.30 | -3.94 | 3/18 |
| `R3_SC1_WATCH_FAIL_48H` | 9030 | -1.360 | +0.040 | -0.493 | 198.83 | 0.78 | 81.28 | -2.28 | 193.48 | -2.52 | 4/18 |
| `R3_SC1_WATCH_FAIL_72H` | 9013 | -1.538 | +0.052 | -0.496 | 195.38 | 0.77 | 81.67 | -2.02 | 197.51 | -2.46 | 4/18 |
| `R3_SC2_OVRXT_CROWD_ROLL` | 595 | -2.139 | +0.192 | -1.007 | 592.05 | 0.76 | 44.64 | -2.22 | 489.70 | -1.64 | 4/18 |
| `R3_SC3_BEAR_RELWEAK_BRK` | 7413 | -0.630 | +0.022 | -0.407 | 321.29 | 0.73 | 73.48 | -1.29 | 281.09 | -4.91 | 4/18 |

**Verdict:** Decisive **NEGATIVE** for shorting `STRONG_SHORT` and every tested anti-squeeze failed-continuation / lower-high breakdown / crowded-funding rollover setup across `24h`, `48h`, and `72h` horizons (`0/25` arms positive; `R3_SB1_LH_ROLLOVER` hit `0/18` positive months, `tEp = -6.61` even while *receiving* `+0.082%` funding!). Textbook `15m` lower-high + bearish CLV + negative taker flip + positive funding in `2025–2026` crypto perps acts as a **short-trap / squeeze-fuel signature** rather than a clean short entry. Note: `R3_SA4_CONT` (`b24`) logged `0` because `contPool` omitted `mkBtcAdj24` (flagged honestly, not claimed as `0%`). Any future test of the *opposite* long squeeze-absorption trade must be independently simulated with real funding paid and fresh out-of-sample gates — never claimed by inverting a short label.


## 4. Urgent Live-vs-Historical Parity Reconciliation (`r2c_live_parity_reconcile.json`)

**CRITICAL CORRECTION:** `R2_CTRL_A15_SL` (`43` trades / 18M) and `CTRL_A15_HIST_PROXY` are **NOT** faithful replicas of live Wallet A `STRONG_LONG` (`57` entries in `2.7d`: `53` closed + `4` open; `40 MEXC / 11 GATE / 6 BINANCE`; `46` in rolling 48h = `35 MEXC / 11 GATE`). **Relabel `R2_CTRL_A15_SL` as `RESTRICTED_15M_NO_OB_NO_SPOT_PROXY`. DO NOT alter production's `SQUEEZE_TRAP` veto based on the historical `97.4%` waterfall.**

Source: [r2c_live_parity_reconcile.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v2_1/results/r2c_live_parity_reconcile.json) (`10,980` `live_tape` cycles, `188,743` snapshots, `2026-12-27T04:02:28Z → 2026-12-29T11:15:37Z`, `55.22h`).

### 57-Trade Replay Reconciliation
- `5` entries occurred **before** `live_tape` start (`4 BINANCE`, `1 MEXC`).
- `52 / 52` inside tape window matched within `120s` (`0` missing inside tape): **`39 MEXC / 11 GATE / 2 BINANCE`**.
- Exact state + score match: **`35 / 52`** (`41 / 52` exact state).
- **`17 / 52` mismatches — ALL accounted for:**
  - `12 / 17` (`dt = 5–512ms`, same scan): **exact `±3` pts** (`9` at `-3`, `3` at `+3`) — `liveTape.js:34-35` truncates `orderBook` from `20` levels (live) to `10` levels (tape), flipping `obiPct >= 15` (`+3.0 pts`).
  - `4 / 17` (`dt = 3.2–14.8s`) + `1 / 17` (`BANUSDT`, `dt = 802ms`, `diff = 0`): trigger scan skipped by `LIVE_TAPE_DEDUPE_MS = 15_000` (`liveTape.js:18`).

### One-Factor-at-a-Time Ablations on Real `188,743` Live Tape Snapshots
| Ablation | `bars` | `>=75` | `pre` | `SL raw` | `cd4h` | `og8h` | `SQUEEZE_TRAP` block | Venues (`SL raw`) |
|---|---:|---:|---:|---:|---:|---:|---:|---|
| `A0_EXACT_LIVE_TAPE` | 188,743 | 424 | 315 | **192** | 46 | 42 | **111 / 315 (35.2%)** | `M:149 G:39 B:4` |
| `A1_DROP_ORDERBOOK` | 188,743 | 285 | 205 | 101 | 27 | 27 | 101 / 205 (49.3%) | `M:79 G:21 B:1` |
| `A2_SPOT_EQ_PERP` | 188,743 | 411 | 307 | 120 | 33 | 30 | 179 / 307 (58.3%) | `M:76 G:33 B:11` |
| **`A3_DROP_OB_AND_SPOT`** | 188,743 | 250 | 180 | **13** | 4 | 4 | **167 / 180 (92.8%)** | `M:5 G:8 B:0` |
| `A4_CANDLE_CVD_NO_AGGTRADES` | 188,743 | 520 | 404 | 187 | 36 | 32 | 195 / 404 (48.3%) | `M:100 G:65 B:22` |
| `A5_SYNTH_WHALE_RETAIL` | 188,743 | 424 | 315 | 192 | 46 | 42 | 111 / 315 (35.2%) | `M:149 G:39 B:4` |
| `A6_ZERO_OI` | 188,743 | 0 | 0 | **0** | 0 | 0 | 0 | `{}` |
| `A7_FULL_HIST_PROXY_ON_TAPE` | 188,743 | 267 | 193 | **15** | 4 | 4 | **178 / 193 (92.2%)** | `M:2 G:13 B:0` |
| `A8_CLOSED_15M_SNAP_ONLY` | 3,797 | 11 | 5 | **3** | 3 | 3 | 2 / 5 (40.0%) | `M:3 G:0 B:0` |
| **`A9_HIST_PROXY_AND_15M_ONLY`** | 3,797 | 8 | 3 | **0** | 0 | 0 | **3 / 3 (100%)** | `{}` |

### Realized Live `paper_trades.json` `STRONG_LONG` Cohort (`53` closed, `2.7d`)
- **ALL (`n=53`):** `WR 67.9%`, `avg @ 0.12% RT = +0.804%` (`@ 0.40% RT = +0.524%`), `pPF = 1.40` (`TP2:20, BE:15, HARD_SL:11, TIME:4, ML_MON_V2_CUT:3`).
- **`MEXC` (`n=38`):** `WR 68.4%`, `avg @ 0.12% = +0.263%` (**`@ 0.40% = -0.017%`**), `pPF = 1.12`.
- **`GATE` (`n=9`):** `WR 77.8%`, `avg @ 0.12% = +3.086%` (`@ 0.40% = +2.806%`), `pPF = 3.29`.
- **`BINANCE` (`n=6`):** `WR 50.0%`, `avg @ 0.12% = +0.802%` (`@ 0.40% = +0.522%`), `pPF = 1.48` (`inside live_tape n=2`: `AIOTUSDT +6.473%`, `XAIUSDT -4.999%` `@ 0.40% RT`).
- **Same window note:** `v2.1` forward shadow collector fired `0` signals at `11:00Z / 11:15Z` (`flPct = 8.16%–8.78%`, `btc24 = -0.26%..+0.41%`, calm tape).
