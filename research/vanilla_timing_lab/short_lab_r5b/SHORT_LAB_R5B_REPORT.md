# Short Lab R5B Report — H2 Parity, True 1m Execution Audit & Cross-Venue Lead/Lag Feasibility

**Status:** Complete · **Zero retuning / Zero new signal selection / Zero promotion**  
**Run:** `2026-12-29T21:55:53Z` (`15.36s`, final RSS `90.8 MB`, strict cutoff `2026-12-29T12:28:00Z`)  
**Label:** `R5B_PARITY_AND_1M_EXECUTION_AUDIT_NO_RETUNING_NO_LIVE_CANDIDATE`

## 1. Frozen R5 H2 Parity Check
Re-ran `H2_MV_FLOW_DIV_1D` strictly using frozen `short_lab_r5/sl5_harness.mjs` read-only. **`8/8` parity checks = `true`:**
- `rawSignals = 12` (`CROSS_PERP = 2`, `PERP_VS_SPOT = 10`), `executed = 11`, `censoredGap = 1` (`AXSUSDT 2026-11-29`).
- `avgPriceOnlyPct = +4.721%`, `avgFundingPct = +0.083%`, `avgNetPct = +4.405%`, `wrPct = 81.82%`.

## 2. True Binance 1m Replay of Those Exact 12 Signals (`5d` / `7,200m` Hold, `15%` SL, SL-First)
- **`9/12` signals:** **`CENSORED_NO_1M_CACHE`** (`BARDUSDT 10-11`, `ENJUSDT 10-20/10-26`, `KATUSDT 10-13`, `KITEUSDT 11-06`, `ONTUSDT 10-28`, `ROBOUSDT 10-15/11-19`, `TURBOUSDT 11-19`). Zero bars fetched or invented.
- **`AXSUSDT 2026-11-29`:** Remains **`CENSORED_GAP`** in R5 daily (`all697_perp_1d` ends `2026-11-30`; **zero daily bars invented**). Separately audited on real `hires_s3` `1m` (`2026-11-29..12-04`, `7,211` `book1m` snapshots, avg `±0.2%` band `\$52.3k`, `±1%` band `\$332.1k`, entry `obi02=+0.181 / obi1=+0.163 / obi2=+0.195`). **Funding flagged `PARTIAL_TAIL_MISSING` (`fundingVerified=false`)** because `mega_7y/funding/AXSUSDT.json` stops at `2026-11-30T20:00Z` (`11` settlements only; Dec 1–4 funding absent).

| Signal (Daily Status) | 1m Source | `LAT_0M` Entry (Δ vs 1d) | Exit (`1m` vs `1d`) | Price % (`1m` vs `1d`) | Fund % (Settles · Verified) | Net % (`LAT_0M` / `1M` / `5M`) | 2× Stress (`0M`) | MFE / MAE % |
| --- | --- | --- | --- | ---: | --- | --- | ---: | --- |
| `ZROUSDT 2026-09-22` (EXEC) | `chunks_1m/c3` | `1.1778` (`0.00 bps`) | `HARD_SL 09-22 16:25Z` (1d: `09-23 00:00Z`) | `-17.300` vs `-17.300` | `+0.020` (`4` vs `6` · **YES**) | **`-17.680`** / `-17.680` / `-17.680` | `-20.380` | `+2.27 / -15.53` |
| `LINKUSDT 2026-11-13` (EXEC) | `chunks_v2/c2` | `10.142` (`0.00 bps`) | `TIME_EXIT 11-18 00:00Z` (exact) | `+8.065` vs `+8.065` | `+0.036` (`15` vs `15` · **YES**) | **`+7.701`** / `+7.872` / `+8.068` | `+7.301` | `+15.54 / -1.00` |
| `AXSUSDT 2026-11-29` (1d CENS) | `hires_s3` (6/6) | `0.6203` (`0.00 bps`) | `TIME_EXIT 12-04 00:00Z` | `+4.740` vs `null` | `-0.015` (`11` · **NO — tail**) | **`+4.324`** / `+3.973` / `+4.250` | `+3.924` | `+8.30 / -7.17` |

### Cohort & Matched `1m` Control Summary (`\$1,000`, `5%` slot, `20` max conc, `15%` permanent kill)
| Cohort | n (UnvF) | `LAT_0M` Net % (2×) | `LAT_1M` / `LAT_5M` | Port Eq `0M` (2×) · MTM DD | `mv69` Full-`1m` Peers | Matched `1m` Random (`pBeatsMc` · `α`) |
| --- | --- | ---: | --- | --- | --- | --- |
| `PARITY_1M_INTERSECT_DAILY_2` (`ZRO`, `LINK`) | `2` (`0`) | **`-4.989%`** (`-6.539%`) | `-4.904%` / `-4.806%` | `\$994.98` (`\$993.42`) · `0.99%` | `51–52` peers (`100%` exact) | `-0.801%` (`24.0%` · `-4.188%`) |
| `ALL_REAL_1M_INCL_HIRES_AXS_3` (+ `AXS`) | `3` (`1`) | **`-1.885%`** (`-3.051%`) | `-1.945%` / `-1.787%` | `\$997.13` (`\$995.37`) · `0.99%` | `48–52` peers (`66.7%` exact) | `+1.378%` (`18.5%` · `-3.263%`) |

**What the `1m` audit actually proved (without over-claiming on `n=2–3`):**
1. Entry opens match daily `0.00 bps` at `LAT_0M`; `+1m`/`+5m` latency shifts returns only `-0.06%..+0.37%`.
2. Daily resolution missed exact SL timing: `ZROUSDT` stopped out at **`2026-09-22T16:25Z`** (`7h35m` earlier than daily close), trimming `2` post-stop funding settlements (`+0.020%` vs `+0.031%`).
3. The 2–3 `1m`-verifiable trades lost to same-day `mv69` full-`1m` random peers (`-4.188%` and `-3.263%` alpha), reinforcing that `H2` (`n=11` daily) is **not** a proven winner (`WATCH` / underpowered only).

## 3. Cross-Venue Sub-Daily Lead/Lag Feasibility Audit — **BLOCKED**
- **Sub-daily cross-exchange flow archives locally (pre-cutoff `2026-12-29T12:28:00Z`):** **`0` found.**
- **`multivenue_1d`:** Daily aggregates only (OKX `UTC+8`, only `100` non-zero days `2026-09-19..12-27`) — cannot measure minute/second lead/lag.
- **`hires_s3`:** `26` symbol dirs, `4,649` coin-day files (`24/26` last-day `book1m >= 1,400`), **Binance single-venue only** (`30s` cumulative `%` band depth snapshots — NOT resting queue fills). Intersects `11/69` `mv69` symbols (`AXS, BNB, DOGE, ETH, HYPE, LINK, NEAR, SOL, WLD, XRP, ZEC`), and only `AXSUSDT` overlaps an `H2` trade window (`LINKUSDT` starts `2026-11-26`, missing `11-13..11-18`).
- **Pre-cutoff `live_tape`:** `2026-12-27` (`1,403` cycles, `binance / mexc`, `04:02Z..23:59Z`) and `2026-12-28` (`7,535` cycles, `mexc / auto`, `00:00Z..23:59Z`) — single-source top-18 scans only, zero synchronized OKX/Gate/Bybit flow.
- **Forward plan:** See [CROSS_VENUE_LEAD_LAG_PREREG_PLAN.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r5b/CROSS_VENUE_LEAD_LAG_PREREG_PLAN.md) (design only, not launched).

## 4. Verification & Isolation
- `test_short_lab_r5b.mjs`: **`5/5 PASS`** (gap/missing censor, SL-first + gap-open + `2×` stress + funding sign, `PARTIAL_TAIL_MISSING`, `hires_s3 mark1m` priority, `12/12` protected hashes).
- Post-run `shasum -a 256 -c`: **`12/12 OK`** (incl. frozen `short_lab_r5` code & summary). HTTP `3040:200` / `3043:200`, disk `11 GiB`, mem free `38%`, swap free `1.19 GiB`.
