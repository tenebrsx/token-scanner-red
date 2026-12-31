# Short Lab R3 — Slow BTC Trend Gates, Dollar-Neutral Pairs & BTC-Hedged Shorts

- **Generated:** `2026-12-29`
- **Isolation:** Strictly additive inside `research/vanilla_timing_lab/short_lab_r3/`. **12/12** protected file SHA-256 hashes verified unchanged (`protected_hashes_before.txt` via `test_short_lab_r3.mjs`). Zero edits to `src/`, `short_lab_r1/`, `short_lab_r2/`, `v4_3`, wallets, or live daemons (`PID 12883`, `14595`, `8711` untouched; `main_3040=200`, `leaderboard_3043=200`). Zero network calls; zero post-`2026-12-29T12:28:00Z` outcomes.
- **Data Label:** `18M` Binance UM Perp archive (`2025-07-01 → 2026-12-26`), **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**. `BTCUSDT` daily EMA20/EMA50 warmed from `2021-01-01` via `frontier_data/all697_perp_1d/BTCUSDT.json` + stitched `klines15m` (`518` overlap checks, **`maxDiff = 0.000%`**).
- **Important Caveat:** `BTCUSDT` `1m` chunks are absent (`0/18` across vaults). `M3` BTC hedge legs use exact contiguous **`15m`** bars (`BTC_HEDGE_15M_ONLY_NO_1M_CACHE`; conservative stress lag `+15m`, minor mid-bar `15m` close alignment on alt-SL exits). All altcoin legs use exact contiguous **`1m`** bars.
- **Runtime & Resources:** `nice -n 15 --max-old-space-size=1024`, completed in **`331.87s`**, peak RSS **`318 MB`** (safety abort `900 MB`), disk `11.66–12 GiB` free, swap `2.74 / 4.00 GiB` after completion.

---

## Plain-Language Verdict: **All 3 Mechanisms Fail — No Promotion, No Retuning, Do Not Auto-Launch R4**

1. **Exact R2 `A2` parity passed to the last digit** (`n=463`, `avg=+0.553%`, `wr=53.35%`, `fAvg=-0.107%`).
2. **`M1` (`A2` + slow BTC `< EMA20` / `< EMA50`):** Avoided the `15%` kill (`DD 10.11% / 8.67%`, `\$1,059.84 / \$1,122.40`), **yet failed selection alpha and stress completely.** Random eligible coins at the **exact same timestamps** crushed `A2`:
   - `A2` all (`+0.553%`) vs `200`-draw MC null (`+1.239%`, p95 `+1.767%`): **`pBeatsMc = 3.5%`**
   - `A2 < EMA20` (`+0.118%`) vs `C1` (`+0.823%`) & MC null (`+0.813%`): **`pBeatsMc = 7.5%`**
   - `A2 < EMA50` (`+0.394%`) vs `C1` (`+1.485%`, `\$1,180.42`, `k15=false`!) & MC null (`+1.113%`): **`pBeatsMc = 4.0%`**
   - Even worse, `BTC < EMA20/50` wasn't even the better standalone `A2` slice (`>= EMA20` was `+2.608%`, though tiny `n=81` and `-6.29%` holdout), `2×` stress was negative (`-0.619%` / `-0.334%`), and top-5% removal was negative (`-1.053%` / `-0.730%`).
3. **`M3_A2_BTC_HEDGED_15M` solves the mystery of `A2` forever:** During those exact `463` `A2` windows, **`BTC` fell `-2.151%` (Long hedge leg `-2.151%`) while `A2` alt shorts gained only `+1.281%`!** Hedged dollar-neutral net return was **`-0.893%`** (`ci95 [-1.627%, -0.084%]`, `k15=true`, `hld=-1.483%`, `s2x=-1.266%`). **`A2`'s `+0.553%` was 100% unhedged `BTC` crash beta — its coin selection actually *lost* `-0.435%` gross vs BTC.**
4. **`M2_RV_BETA_PAIR` (dollar-neutral `72h` skip-`4h` beta-adjusted Long-Strong / Short-Weak liquid alts) lost badly and lost to random pairs:** **`-0.927%`** (`s2x + 1m leg delay = -1.968%`, `ci95 [-1.637%, -0.244%]`, `k15=true`, `top5=-3.134%`) vs random pairs **`C2_RV_RAND_PAIR` `-0.646%`** (`α = -0.280%`, `p=24.2%`). At `48h`, `72h` winners **reversed DOWN (`L = -0.938%`)** while `72h` losers **bounced UP (`S = -0.291%`)** — short-horizon mean reversion, NOT momentum. *(Note: even inverting raw price legs `-(0.5*(-0.938-0.291)) = +0.615%` gross gets wiped out by `0.80%` stress fees + funding + SL overshoot.)*

---

## 1. Mechanism 1 — `A2` Failed-Reclaim + Causal Prior-Closed-Day BTC EMA (`E3`: `48h`, `SL 15%`, `5%` Gross Slot)

*All arms `0` unverified funding; `cen` = `0.4–0.5%` on `A2`, `6.3–8.6%` on random/basket.*

| Arm | n | Cen | WR% | Px% | Fund% | Net% | 2× Stress% | CI95% (day-blk) | α vs C1 (p%) | Top5% Rem | Port Ex | \$Eq | DD% | K15 | Ex10 \$Eq | Hld% | PosM |
|---|---:|---:|---:|---:|---:|---:|---:|---|---|---:|---:|---:|---:|---|---:|---:|---:|
| `M1_A2_E3_CTRL` | `463` | `2` | `53.4` | `+1.060` | `-0.107` | `+0.553` | `-0.184` | `[-2.03, +2.91]` | `-0.733` (`10.6%`) | `-0.703` | `303` | `1,060.46` | `17.05` | `true` | `996.07` | `+1.14` | `6/16` |
| `M1_A2_BTC_LT_EMA20` | `382` | `2` | `49.7` | `+0.633` | `-0.116` | `+0.118` | `-0.619` | `[-2.63, +2.55]` | `-0.706` (`13.4%`) | `-1.053` | `305` | `1,059.84` | `10.11` | `false` | `972.46` | `+2.16` | `6/15` |
| `M1_A2_BTC_GE_EMA20` | `81` | `0` | `70.4` | `+3.075` | `-0.067` | `+2.608` | `+1.867` | `[-2.39, +6.55]` | — | `+0.743` | `81` | `1,104.55` | `6.76` | `false` | `985.75` | `-6.29` | `7/11` |
| `M1_A2_BTC_LT_EMA50` | `392` | `2` | `53.6` | `+0.911` | `-0.116` | `+0.394` | `-0.334` | `[-2.15, +3.13]` | `-1.090` (`4.6%`) | `-0.730` | `314` | `1,122.40` | `8.67` | `false` | `1,028.58` | `+2.08` | `5/12` |
| `M1_A2_BTC_GE_EMA50` | `71` | `0` | `52.1` | `+1.888` | `-0.056` | `+1.432` | `+0.643` | `[-3.79, +6.77]` | — | `-0.439` | `71` | `1,046.63` | `6.10` | `false` | `935.41` | `-8.45` | `5/10` |
| `C1_A2_EMA20_RAND` | `360` | `24` | `54.4` | `+1.306` | `-0.082` | `+0.823` | `+0.091` | `[-1.94, +3.60]` | — | `-0.785` | `152` | `1,079.49` | `15.90` | `true` | `963.53` | `+2.94` | `7/15` |
| `C1_A2_EMA50_RAND` | `368` | `26` | `60.6` | `+2.001` | `-0.117` | **`+1.485`** | **`+0.816`** | `[-1.08, +4.20]` | — | `-0.200` | `269` | **`1,180.42`** | `9.74` | `false` | `1,008.75` | `+3.08` | `7/12` |
| `C2_EMA20_BASKET` | `1,115` | `105` | `47.7` | `-0.466` | `-0.159` | `-1.025` | `-1.739` | `[-2.11, +0.19]` | — | `-2.213` | `88` | `911.11` | `15.47` | `true` | `885.93` | `-0.57` | `5/16` |
| `C2_EMA50_BASKET` | `1,146` | `94` | `47.3` | `-0.128` | `-0.157` | `-0.686` | `-1.391` | `[-1.64, +0.48]` | — | `-1.950` | `76` | `874.62` | `17.03` | `true` | `855.85` | `-0.63` | `3/14` |

Splits (`TRAIN / DEV / HOLDOUT_INT`): `M1_A2_BTC_LT_EMA20`: `-0.567% / -0.950% / +2.164%`; `M1_A2_BTC_LT_EMA50`: `-0.064% / -0.661% / +2.075%`; `C1_A2_EMA50_RAND`: `+1.777% / -0.666% / +3.081%`.

---

## 2. Mechanisms 2 & 3 — Dollar-Neutral Pairs & BTC-Hedged Shorts (Equal `5%` Gross Slot, `48h`, Sync `15%` SL)

*`C2_RV_RAND_PAIR` censored `231/1,614` (`14.31%`, `6` unvF) when either random leg lacked contiguous `1m` bars; all other arms censored `0.37%–0.56%` (`0–1` unvF). Stress = `0.80%` RT/leg + `4%` SL overshoot + `+1m` delay (alt pairs) or `+15m` delay (BTC 15m hedge).*

| Arm | n | WR% | Px% | L% | S% | Fund% | Net% | Stress% | CI95% (day-blk) | Top5% Rem | Port Ex | \$Eq | DD% | K15 | Ex10 \$Eq | Hld% | PosM |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---:|---:|
| `M2_RV_BETA_PAIR` | `1,608` | `33.6` | `-0.615` | `-0.938` | `-0.291` | `+0.088` | `-0.927` | `-1.968` | `[-1.64, -0.24]` | `-3.134` | `339` | `908.27` | `15.62` | `true` | `865.39` | `-0.74` | `7/18` |
| `C2_RV_RAW_RANK_PAIR` | `1,605` | `34.7` | `-0.666` | `-1.134` | `-0.197` | `+0.078` | `-0.988` | `-2.030` | `[-1.66, -0.33]` | `-3.087` | `338` | `895.00` | `16.32` | `true` | `874.73` | `-0.60` | `6/18` |
| `C2_RV_RAND_PAIR` | `1,383` | `41.7` | `-0.261` | `-0.153` | `-0.370` | `+0.015` | `-0.646` | `-1.273` | `[-0.94, -0.30]` | `-1.520` | `607` | `853.25` | `15.03` | `true` | `852.50` | `-0.78` | `2/18` |
| `C2_RV_UNHEDGED_SHORT` | `1,608` | `47.1` | `-0.682` | — | — | `-0.365` | `-1.447` | `-2.571` | `[-2.24, -0.72]` | `-3.503` | `246` | `856.77` | `15.85` | `true` | `874.68` | `-0.70` | `4/18` |
| `M3_A2_BTC_HEDGED_15M` | `463` | `45.1` | `-0.435` | `-2.151` | `+1.281` | `-0.058` | `-0.893` | `-1.266` | `[-1.63, -0.08]` | `-1.403` | `315` | `880.44` | `15.03` | `true` | `862.14` | `-1.48` | `4/16` |
| `M3_RV_SHORT_BTC_HEDGED_15M` | `1,608` | `44.9` | `-0.497` | `-0.270` | `-0.724` | `-0.191` | `-1.088` | `-1.810` | `[-1.45, -0.74]` | `-2.069` | `330` | `855.75` | `15.23` | `true` | `856.56` | `-0.64` | `3/18` |

`M2_RV_BETA_PAIR` vs `C2_RV_RAND_PAIR`: **`α = -0.280%`**, CI95 `[-0.942%, +0.376%]`, `p(α>0) = 24.2%`. `C2_RV_RAW_RANK_PAIR` vs `C2_RV_RAND_PAIR`: `α = -0.342%`, `p = 17.0%`.

---

## 3. Plain-English Explanation of Next Evidence Needed

Across **four independent archive studies** (Round 3 `25` arms + R1 `8` arms + R2 `11` arms + R3 `3` mechanisms / `15` rows):
- **Archive Binance OHLC + perp taker flow + funding has failed to yield a standalone OR `48h` dollar-neutral short edge that survives realistic fees and beats random same-time controls.**
- The **one** genuine finding across R1–R3 is **timing**, not coin selection: rare peak-flush timestamps (`MACRO_ON` + failed bounce) coincided with **`BTC` dropping `-2.15%`**, yet random liquid alts fell *harder* than `A2`'s picked coins.
- **What evidence would actually change our mind (no R4 auto-launch!):**
  1. **Real multi-venue microstructure data** (not Binance OHLC archives!): wait for the untouched **`v4_3` live pilot** and **`v2.2` recorder** to collect `>= 100` clean closed `STRONG_SHORT` trades with real `20`-level order book, real spot vs perp CVD, real MEXC/Gate/OKX venue fills, and stock-perp exclusion.
  2. **Longer-horizon relative value stays in the already-locked `R1`/`ResMom` lane** (`21d` skip-`2d` / `7d` hold at `14 bps` RT), NOT `72h / 48h` at `40–80 bps` RT where short-term reversal and fees dominate.

---

## 4. Exact Reproducible Commands & Artifacts

```bash
# Offline tests + 12/12 protected file SHA-256 verification (8/8 PASS)
node research/vanilla_timing_lab/short_lab_r3/test_short_lab_r3.mjs

# Full 3-stage memory-safe eval (~5.5 min, peak RSS 318 MB, nice -n 15, <= 1GB heap)
nice -n 15 node --max-old-space-size=1024 research/vanilla_timing_lab/short_lab_r3/sl3_run.mjs
```

- Files: `PREREG_SHORT_LAB_R3.json`, `PREREG_SHORT_LAB_R3.md`, `protected_hashes_before.txt`, `sl3_harness.mjs`, `sl3_run.mjs`, `test_short_lab_r3.mjs`, `results/sl3_stage1_plans.json`, `results/sl3_stage2_m1.json`, `results/sl3_stage3_pairs.json`, `results/sl3_summary.json`, `SHORT_LAB_R3_REPORT.md`.
