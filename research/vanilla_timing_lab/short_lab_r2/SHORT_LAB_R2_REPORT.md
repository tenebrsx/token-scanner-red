# Short Lab R2 — Macro Regime & Cross-Sectional Relative Weakness Report

- **Generated:** `2026-12-29`
- **Isolation:** ALL work lives strictly inside `research/vanilla_timing_lab/short_lab_r2/`. Zero edits to `src/`, `short_lab_r1/`, `v4_3`, `leaderboard/`, live wallets, or running daemons (`PID 12883`, `PID 14595`, `PID 8711`). Zero live `v4_3` outcomes touched; zero API traffic.
- **Archive & Label:** `18M` Binance USDT-M perp `1m` OHLC + taker-buy + `mega_7y/funding` (`2025-07-01 → 2026-12-26`, `184` non-equity coins, `BTCUSDT` loaded separately, `0` funding-missing coins). **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**.
- **Pre-registration:** Locked before running outcomes in `PREREG_SHORT_LAB_R2.json` / `.md`.

---

## Plain-Language Verdict: **No pass / no promotion**

**None of the tested arms cleared the pre-registered gates.** Across `184` coins and `18` months (`8 BEAR`, `4 RANGE`, `6 BULL`), the data cleanly separated **structural edge** from **simple short beta**:

1. **Shorting the weakest bottom-20% coins during BTC crashes (`A1`) is *worse* than picking a random coin at the exact same crash time (`p = 0.0%` across `200/200` Monte Carlo draws on `E2`).** Chasing already-dumped names into a `BTC 4h <= -2%` flush just walks straight into violent short-covering snap-bounces.
2. **Continuous cross-sectional residual weakness (`B1` & `B2`, `110k–152k` trades) has *essentially zero* selection alpha above random same-timestamp coins (`Δ = +0.008%` to `+0.027%`/trade, all `p > 62%`, CI spans zero).** Every threshold (`TRAIN` `50k–72k` trades each) lost `-0.49%` to `-0.86%`/trade — roughly equal to `0.40%` RT fee + SL overshoot (zero-alpha walk minus friction). Continuous breadth conditioning (`B1` vs `B2`) added only `+0.003%` to `+0.013%`.
3. **Pure crash beta (`C2_MACRO_BROAD_BASKET`, 10 liquid coins at `MACRO_ON`) also lost on every exit** (`-0.932%`, `-1.027%`, `-0.543%`). Reactive `BTC 4h <= -2%` chasing is not free short beta.
4. **One narrow rough diamond (`WATCH` only — NOT frozen/promoted):** **`A2_MACRO_FAIL_RECLAIM`** (`n=463–465`, shorting *failed bounce reclaims* instead of oversold knives during `MACRO_ON`) swung `+1.12%` above `A2_NOREGIME` on `E3` (`+0.553%` vs `-0.565%`) and `+0.559%` above matched random `C1`. **However**, it **failed** four hard gates: `2×` stress = **`-0.184%`**, top-5% removed = **`-0.703%`**, permanent **`15%` MTM kill triggered (`DD 17.05%`)**, only `6/16` positive months (`BULL` months `-6.713%`), and date-block bootstrap **CI95 `[-1.407%, +2.510%]` (`p = 69.0%`)** cannot reject random chance.

---

## 1. Universe, Splits & Data Honesty

- **Non-equity universe:** `184` symbols (`isExcludedResMomSymbol` + `/STOCK|^NVDUSDT$/i`), all `184` with valid causal `72h` OLS rolling beta (min `48` paired `1h` returns, no silent defaults). `BTCUSDT` loaded separately.
- **Bar-level BTC 4h regimes (`52,128` 15m slots):** `CRASH (<= -2%)`: `1,407` | `FLAT`: `49,501` | `RALLY (>= +2%)`: `1,220` | `MACRO_ON` (`BTC 4h <= -2%` + breadth flush): **`1,282`** bars.
- **Monthly BTC regimes (`18` months):** `8 BEAR (< -5%)`, `4 RANGE`, `6 BULL (> +5%)`.
- **Splits (`48h` purges):** `TRAIN` `2025-07..2026-02` | `DEV` `2026-03..2026-06` | `HOLDOUT_INT` `2026-07..2026-12-26`.
- **`TRAIN`-frozen thresholds (no DEV/HOLDOUT peek):** `B1 = B1_TH_1.8` (`TRAIN -0.504%`), `B2 = B2_TH_2.6` (`TRAIN -0.489%`). Every grid cell (`B1` `1.8/2.3/2.8`, `B2` `1.6/2.1/2.6`) was negative in `TRAIN`, `DEV`, and `HOLDOUT_INT`.
- **Missingness (honestly kept, never imputed):** `0` funding-missing coins; `unverifiedFunding` `0–4` trades total. `noFill` (missing `1m` entry bar): `0` on `A/B/C4` (`116` on `C2`, `250` on `C1`, `7,970` on `C3` randomly picked bars). `censoredGap` (interior missing `1m` bar): `0–1%` (`< 965` on `152k` trades).
- **200-draw Monte Carlo null (`A1_MACRO_WEAK_PCTL` vs random same-`MACRO_ON` coin, `E2`):** `A1 = -0.910%`, `MC mean = -0.669%`, `MC p95 = -0.537%`, **`p(A1 > MC) = 0.0%`**.

---

## 2. Standalone Signal vs Executed Portfolio Results (Base `0.40%` RT + `2%` SL + Funding)

*Portfolio: `\$1,000` start, `5%` slot, `20` max conc, `1x` gross, max 1/symbol, no averaging down, **permanent unreset `15%` MTM kill**.*

### `E1_8H_SL6_TP9` (`8h`, `SL 6%`, `TP 9%`)
| Arm | Standalone n | WR% | Avg% | 2× Stress% | pPF | α vs Ctrl (p%) | Top5% Rem | Port Ex (pre-kill) | \$Eq | DD% | K15 | Ex10 \$Eq | Holdout% | PosM |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---:|---:|
| `A1_MACRO_WEAK_PCTL` | `4,451` | `40.4` | `-0.856` | `-1.599` | `0.62` | `-0.197` (`0.8%`) | `-1.355` | `904` | `874.45` | `15.05` | `true` | `851.62` | `-1.374` | `1/18` |
| `A1_NOREGIME` | `79,239` | `44.5` | `-0.637` | `-1.298` | `0.65` | `+0.022` (`56.6%`) | `-1.112` | `460` | `863.71` | `16.28` | `true` | `866.66` | `-0.689` | `0/18` |
| `A2_MACRO_FAIL_RECLAIM` | `465` | `40.4` | `-0.579` | `-1.275` | `0.72` | `+0.080` (`55.6%`) | `-1.079` | `403` | `874.61` | `15.80` | `true` | `855.49` | `-1.079` | `4/16` |
| `A2_NOREGIME` | `20,175` | `42.0` | `-0.650` | `-1.244` | `0.59` | `+0.009` (`53.2%`) | `-1.072` | `363` | `859.92` | `16.47` | `true` | `859.08` | `-0.663` | `0/18` |
| `B1_TH_1.8` (frozen) | `152,122` | `43.5` | `-0.584` | `-1.195` | `0.64` | `+0.008` (`78.2%`) | `-1.031` | `494` | `885.75` | `15.10` | `true` | `870.60` | `-0.644` | `0/18` |
| `B2_TH_2.6` (frozen) | `110,646` | `44.0` | `-0.589` | `-1.210` | `0.65` | `+0.004` (`62.2%`) | `-1.044` | `471` | `866.86` | `16.02` | `true` | `875.97` | `-0.649` | `0/18` |
| `C1_MACRO_MATCHED_RAND` | `4,202` | `40.7` | `-0.659` | `-1.315` | `0.66` | — | `-1.149` | `789` | `881.62` | `16.60` | `true` | `893.39` | `-1.033` | `3/18` |
| `C2_MACRO_BROAD_BASKET` | `1,443` | `40.8` | `-0.932` | `-1.648` | `0.56` | — | `-1.440` | `492` | `864.02` | `15.36` | `true` | `842.13` | `-1.217` | `2/18` |
| `C3_B1_MATCHED_RAND` | `144,177` | `44.3` | `-0.592` | `-1.225` | `0.65` | — | `-1.051` | `349` | `882.21` | `15.21` | `true` | `872.75` | `-0.632` | `0/18` |
| `C4_VANILLA_SS_PROXY` | `108` | `42.6` | `-1.055` | `-2.515` | `0.76` | — | `-1.626` | `108` | `943.81` | `6.64` | `false` | `896.16` | `-2.105` | `6/18` |
| `C4_VANILLA_SS_MACRO` | `3` | `33.3` | `-2.810` | `-4.623` | `0.50` | — | `-8.515` | `3` | `995.77` | `0.58` | `false` | `1,000` | `null` | `1/3` |

### `E2_24H_SL8_TP16` (`24h`, `SL 8%`, `TP 16%`)
| Arm | Standalone n | WR% | Avg% | 2× Stress% | pPF | α vs Ctrl (p%) | Top5% Rem | Port Ex (pre-kill) | \$Eq | DD% | K15 | Ex10 \$Eq | Holdout% | PosM |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---:|---:|
| `A1_MACRO_WEAK_PCTL` | `4,450` | `42.5` | `-0.910` | `-1.821` | `0.73` | `-0.481` (`0.0%`) | `-1.782` | `140` | `845.86` | `15.56` | `true` | `851.50` | `-1.675` | `2/18` |
| `A1_NOREGIME` | `79,090` | `47.4` | `-0.744` | `-1.573` | `0.74` | `-0.315` (`27.8%`) | `-1.542` | `193` | `856.04` | `17.56` | `true` | `837.27` | `-0.871` | `1/18` |
| `A2_MACRO_FAIL_RECLAIM` | `465` | `53.1` | `-0.026` | `-0.895` | `0.99` | `+0.403` (`79.4%`) | `-0.877` | `335` | `1,001.69` | `15.74` | `true` | `957.07` | `-0.410` | `6/16` |
| `A2_NOREGIME` | `20,130` | `46.7` | `-0.697` | `-1.432` | `0.73` | `-0.269` (`30.0%`) | `-1.404` | `172` | `901.32` | `15.50` | `true` | `870.27` | `-0.738` | `2/18` |
| `B1_TH_1.8` (frozen) | `151,772` | `47.3` | `-0.655` | `-1.415` | `0.75` | `+0.012` (`80.0%`) | `-1.409` | `199` | `841.97` | `19.44` | `true` | `852.32` | `-0.786` | `1/18` |
| `B2_TH_2.6` (frozen) | `110,396` | `47.4` | `-0.658` | `-1.432` | `0.75` | `+0.010` (`65.8%`) | `-1.426` | `200` | `840.13` | `19.80` | `true` | `833.80` | `-0.801` | `1/18` |
| `C1_MACRO_MATCHED_RAND` | `4,201` | `44.4` | `-0.428` | `-1.220` | `0.85` | — | `-1.277` | `638` | `969.45` | `15.05` | `true` | `920.58` | `-0.771` | `5/18` |
| `C2_MACRO_BROAD_BASKET` | `1,443` | `42.7` | `-1.027` | `-1.889` | `0.68` | — | `-1.912` | `423` | `881.26` | `16.88` | `true` | `845.00` | `-1.647` | `4/18` |
| `C3_B1_MATCHED_RAND` | `143,874` | `47.5` | `-0.668` | `-1.442` | `0.75` | — | `-1.434` | `205` | `851.45` | `19.59` | `true` | `877.69` | `-0.798` | `0/18` |
| `C4_VANILLA_SS_PROXY` | `108` | `39.8` | `-1.517` | `-3.157` | `0.75` | — | `-2.530` | `108` | `919.72` | `10.87` | `false` | `855.39` | `-2.838` | `8/18` |
| `C4_VANILLA_SS_MACRO` | `3` | `66.7` | `+2.498` | `+1.378` | `1.71` | — | `-4.053` | `3` | `1,003.71` | `0.53` | `false` | `1,000` | `null` | `2/3` |

### `E3_48H_SL15_NOTP` (`48h`, `SL 15%`, no TP)
| Arm | Standalone n | WR% | Avg% | 2× Stress% | pPF | α vs Ctrl (p%) | Top5% Rem | Port Ex (pre-kill) | \$Eq | DD% | K15 | Ex10 \$Eq | Holdout% | PosM |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---:|---:|
| `A1_MACRO_WEAK_PCTL` | `4,424` | `49.3` | `-0.624` | `-1.365` | `0.85` | `-0.619` (`0.0%`) | `-1.936` | `137` | `854.97` | `15.26` | `true` | `823.88` | `-1.381` | `5/18` |
| `A1_NOREGIME` | `78,849` | `50.7` | `-0.659` | `-1.377` | `0.83` | `-0.654` (`12.4%`) | `-1.792` | `105` | `853.18` | `19.52` | `true` | `816.07` | `-0.888` | `5/18` |
| **`A2_MACRO_FAIL_RECLAIM`** | `463` | `53.4` | **`+0.553`** | `-0.184` | `1.14` | `+0.559` (`69.0%`) | `-0.703` | `303` | `1,060.46` | `17.05` | `true` | `996.07` | `+1.141` | `6/16` |
| `A2_NOREGIME` | `20,057` | `50.1` | `-0.565` | `-1.197` | `0.83` | `-0.560` (`16.2%`) | `-1.537` | `99` | `850.67` | `20.12` | `true` | `850.34` | `-0.707` | `6/18` |
| `B1_TH_1.8` (frozen) | `151,284` | `50.4` | `-0.552` | `-1.207` | `0.84` | `+0.027` (`83.8%`) | `-1.602` | `102` | `828.25` | `20.62` | `true` | `810.24` | `-0.742` | `5/18` |
| `B2_TH_2.6` (frozen) | `110,031` | `50.7` | `-0.565` | `-1.239` | `0.84` | `+0.015` (`65.8%`) | `-1.640` | `103` | `811.75` | `22.68` | `true` | `812.25` | `-0.813` | `5/18` |
| `C1_MACRO_MATCHED_RAND`* | `4,169` | `51.4` | `-0.005` | `-0.639` | `1.00` | — | `-1.274` | `642` | `1,467.13` | `15.27` | `true` | `1,238.37` | `-0.139` | `6/18` |
| `C2_MACRO_BROAD_BASKET` | `1,433` | `49.5` | `-0.543` | `-1.240` | `0.86` | — | `-1.801` | `326` | `1,071.56` | `15.78` | `true` | `923.19` | `-0.897` | `7/18` |
| `C3_B1_MATCHED_RAND` | `143,399` | `50.6` | `-0.580` | `-1.250` | `0.84` | — | `-1.663` | `99` | `806.27` | `23.85` | `true` | `785.78` | `-0.769` | `5/18` |
| `C4_VANILLA_SS_PROXY` | `108` | `30.6` | `-6.754` | `-8.645` | `0.42` | — | `-9.511` | `69` | `869.40` | `15.27` | `true` | `846.28` | `-10.976` | `4/18` |
| `C4_VANILLA_SS_MACRO` | `3` | `33.3` | `-3.008` | `-4.175` | `0.63` | — | `-12.117` | `3` | `995.42` | `1.87` | `false` | `1,000` | `null` | `1/3` |

\*Notice why **standalone + matched-null CI** beats one portfolio path: `C1_MACRO_MATCHED_RAND` (`E3`) has standalone avg `-0.005%` (`PF 1.00`, `2×` stress `-0.639%`, `k15=true`), yet concurrency/path timing alone produced `\$1,467.13` pre-kill!

### `B1_TH_1.8` BTC-Flat Check (`E2` & `E3`)
- `E2`: `BTC_FLAT (n=144,513) = -0.649%` vs `C3 FLAT = -0.661%` (`Δ = +0.012%`); `CRASH = -0.835%` vs `C3 = -0.767%`; `RALLY = -0.654%` vs `C3 = -0.913%`.
- `E3`: `BTC_FLAT = -0.544%` vs `C3 FLAT = -0.569%`; `BEAR` months `-0.017%`, `RANGE` `-0.248%`, `BULL` `-1.492%`.

### `A2_MACRO_FAIL_RECLAIM` (`E3`) Regime Breakdown (`163` coins, top-10 positive coin share `31.3%`)
- `BEAR` (`8` mo): `+0.447%` | `RANGE` (`4` mo): `+3.032%` | `BULL` (`6` mo): **`-6.713%`**
- Best months: `2026-01` (`+10.419%`, `n=36`), `2026-05` (`+6.981%`, `n=2`), `2025-10` (`+6.185%`, `n=44`), `2026-12` (`+3.371%`, `n=65`).
- Worst months: `2026-08` (`-17.688%`, `n=1`), `2026-04` (`-9.114%`, `n=8`), `2026-09` (`-8.645%`, `n=7`), `2026-10` (`-8.059%`, `n=2`).

---

## 3. What This Proves & What To Do Next

Across **three independent short studies** — Round 3 (`25` arms, 18M), Short Lab R1 (`8` arms, 30d contiguous `1m` + live pre-08:28 audit), and Short Lab R2 (`11` arms + `200`-draw MC + `152k` exact matched-timestamp random pairs, 18M):
1. **Directional altcoin shorting on Binance OHLC + perp taker flow + funding has NO standalone structural edge above random coins after realistic friction.**
2. **Stop adding more filters to try to rescue standalone directional shorts.**
3. **Only two honest paths remain for shorts:**
   - **Research path (separate future R3, NOT now):** test **failed-reclaim (`A2`) paired with an *actual higher-timeframe downtrend filter* (e.g., BTC < 20d/50d EMA to cut the `-6.7%` bull-month losses!) OR dollar-neutral long-strong / short-weak legs** (like locked `R1`/`ResMom`, where short beta is hedged by the long leg rather than exposed to raw short squeezes).
   - **Live path:** keep frozen `v4_3` `S1` running untouched; wait for `>= 100` clean prospective `v2.2` trades (with real `20`-level OB + spot/perp CVD + equity-perp exclusion) before judging whether real multi-venue `STRONG_SHORT` microstructure has edge that Binance archives lack.

---

## 4. Exact Reproducible Commands

```bash
# 1. Offline regression suite (8/8 PASS — cutoff, exclusions, rolling beta, pump veto, rwScore, SL-first/gap/funding, packMarks parity, kill15, top-5%, concentration, date-block alpha, monthly regimes)
node research/vanilla_timing_lab/short_lab_r2/test_short_lab_r2.mjs

# 2. Full 18M evaluation (~30m with --max-old-space-size=6144; writes sl2_pass2_checkpoint.json + sl2_18m_eval.json)
node --max-old-space-size=6144 research/vanilla_timing_lab/short_lab_r2/sl2_run_18m.mjs
```

- Verified untouched PIDs: `12883` (`server.js` + `v3_5`), `14595` (`v4_3`), `8711` (`v2.1` forward collector).
