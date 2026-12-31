# Strong Long Trigger Lab R18 — Master Exact `1-MINUTE` Audit & `93.5M`-Bar Replay

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/` (strictly additive; `0` edits to `src/`, `data/`, `docs/`, `v4_3`, wallets, prior labs `R1–R17`, or Git)
- **Data fidelity:** **Exact chronological `1-MINUTE` candles AND `1-MINUTE` signal evaluation** across `2` vaults:
  1. `hires_s3` (`25` non-BTC alts, `225d`, `6,318,101` evaluated `1m` bars, `mark1m` + `book1m` + `metrics5m`) — Vanilla parity audit (`01_vanilla_1m_parity_and_cliff.mjs`).
  2. `15`-month vault (`token_scanner_2025_h2` + `token_scanner_2026_h1` + `token_scanner_90d_oos`, **`178` non-equity coins**, `2025-07-01 .. 2026-09-27`, **`93,520,581` `1m` bars**, `91,662,534` evaluated minutes/arm, `44,263` total fills logged in [r18_15m_archive_results_trades.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_15m_archive_results_trades.jsonl)).
- **Verdict:** **`NO_LIVE_PROMOTION`** — Zero standalone Long alpha signal survives costs, `2×` stress, `exT10`/`drop1`, and the `15%` permanent kill on `178` coins / `15` months at exact `1m` resolution.
- **Trial ledger:** `679 / 548` (post-R17) + `4` new `1m` mechanisms (`H1` `1m` rebuild, `H2`, `H3`, `H4`) + `1` Cycle-2 combo (`CONFLUENCE_2OF3_60M`) = **`684` global / `553` Long** conservative count (`V1M_*` & `H5` are controls; Step 1 parity is `+0`).
- **Protected hashes:** **`7/8` matched** ([protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/protected_hashes_after.json)). All `7` code & prior-report hashes (`stateMachine.js`, `liveTape.js`, `paperLogger.js`, `shadowWalletResMom.js`, `engine_r15_limit.mjs`, `engine_r17_exact_1m.mjs`, `LONG_TRIGGER_LAB_R17_REPORT.md`) match SHA-256 identically. **Single external change:** `data/OWNER_QUANT_RESEARCH_JOURNAL.md` changed from `8fb5ec7b...` (`20:28 AST`) to `b818bcc3...` (`mtime 20:36 AST`) externally — never written by any R18 script (and left untouched).
- **Resource telemetry & disk:** `01`: `43.92s`, `237 MB` RSS, `0` swaps. `02`: `215.88s` (`216.42s` wall), `343.5 MB` max RSS (`229.5 MB` footprint), `0` swaps. `03`: `0.53s`, `120 MB` RSS, `0` swaps. Lab directory total: **`8.6 MB`** (`8,784 KB`, of which `7.8 MB` is the reproducible `44,263`-trade JSONL ledger).

> **Important Scope Disclosures**
> - All mined archives (`2025-07 .. 2026-12-26`) are **diagnostic only — NOT a fresh holdout**. Zero post-`2026-12-29T12:28:00Z` (`08:28 AST`) pilot/live outcomes were read.
> - `BTCUSDT` `klines15m` was loaded separately (never passed through `isExcludedLongSym`), strictly closed `15m` bars (`openTs + 15m <= barCloseTs`). `fng.json` lagged `>= 1d`. `oi1h` keyed strictly causally (`h <= floor((execTs - 55m)/1h)`).
> - **Not-in-archive fields explicitly exposed (zero invented parity):** `book1m/L2`, `mark1m` (`chunks_1m` uses `1m` close at the exact settlement minute as funding-mark proxy), `index1m`, `aggTrades(100)`, and `spot1m` (`spot = 0.72 * perp` fallback used **only** inside `V1M_LIVE_072_*` mirroring `binance.js:141`).
> - **`pfSim` kill-switch limitation:** Both `01` and `02` run fixed `$30` (`3%`) / `$50` (`5%`) notional slots on `$1,000` (`maxConc=20`, `1` open/coin) with permanent `15%` kill evaluated at **trade exits** (not continuous `1m` intrabar MTM equity). Continuous `1m` MTM could trigger the kill slightly earlier on losing clusters.
> - **Original `$1,000 -> $2,000 / 30d × 18m` target (`$262,144,000`):** remains `UNPROVEN` and capacity-impossible in late months; this report evaluates defensible realistic-capacity returns (`$30`/`$50` slots).

---

## 1. Verified R17 Foundation Recap & Deferral Quote-Reuse Caveat

Full record: [LONG_TRIGGER_LAB_R17_REPORT.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r17_cliff_and_329c_1m/LONG_TRIGGER_LAB_R17_REPORT.md) (`6/6` hashes matched, `14.26M` perp + `8.45M` spot `1m` bars across `329` coins, `30,999` spot-paired settlements):

- **Ex-funding `1-MINUTE` cliff confirmed OOS:** `NEG_EXTREME_20bp` (`n=1,054`, `97c`, `77` neg) drops `perp[0,+1m] = -0.417%` (`dayT=-10.76`, `exT5Worst=-0.377%`, `H1=-0.40% / H2=-0.44%`, `1h/4h/8h = -0.47% / -0.38% / -0.23%`) vs **`spot[0,+1m] = +0.003%`** (`sn=907`). `NEG_MOD_5_20bp` (`n=1,960`, `162c`, `103` neg) drops `perp[0,+1m] = -0.081%` (`dayT=-4.63`) vs **`spot = +0.003%`** (`sn=1,640`). `POS_3bp` (`n=3,168`, `140c`) steps `+0.046%` (`dayT=+2.90`).
- **Paired deferral correction (`hires_s3` `n=1,139`/`10c` trade-`t` vs `329c` `n=3,014`/`165c` UTC day-clustered `t`):**
  - `ft+1m` vs `ft-5m` WITH funding: `hires_s3 +0.177%` vs **`329c -0.042%` (`dayT=-1.71`)** -> do **not** defer at `ft-5m..ft-2m`.
  - `ft+1m` vs `ft-1m` WITH funding: **`329c +0.015%` (`dayT=+1.60`, `H1:+0.001%`, `H2:+0.033%`)**.
  - `ft+1m` vs `ft` WITH funding: **`329c -0.038%` (`dayT=-1.57`; ext20 `-0.071%`, `dayT=-2.66`)**.
  - **`ft+1m` vs `ft` NO funding (late/missed settlement):** `hires_s3 +0.394%` (`tradeT=+13.50`) / **`329c +0.191%` (`dayT=+11.51`; ext20 `+0.396%`)** -> tightened [engine_r17_exact_1m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r17_cliff_and_329c_1m/engine_r17_exact_1m.mjs) to **`[ft - 1m, ft + 1m)`**.
- **R17 kills:** `S1_PERP_POST_SETTLE_DISCOUNT` (`n=578`, `67c`, `gross15m=-0.038%`, `gross60m=-0.161%`, `net40=-0.438%`, `dayT=-0.88`) and `POS_3bp 1h` (`n=85`, `+0.617%` — only `2` coins `BULLAUSDT n=43` / `EVAAUSDT n=42`, `H2=null`).
- **Interface caveat on `applySettlementCliffDeferralR17`:** Lines 65–75 spread `...base` and shift `fillTs` to `ft+1m`, leaving `base.quote` (`observedAskQuote`) untouched! **Callers MUST fetch a fresh `ft+1m` open/quote and never reuse the pre-deferral price.** R18 Step 2 (`02_run_15m_archive_exact_1m_r18.mjs:408–409`) **does** re-simulate at the fresh `defIdx` open (`d.o[defIdx]`).

---

## 2. Why Live Vanilla Fires `~50 / 2d` vs `43–51 / 18m` in Coarse Tests

Source facts (`src/engine/stateMachine.js`, `src/config.js`, `src/exchanges/binance.js`, `src/backtest/paperLogger.js`): live evaluates rolling `15m` candles **including the developing bar** every scan cycle, `hasOnChainData=false` (`30/30/30/0/10`), `aggTrades(100)` weighted `70%` into CVD + `perpCvdSlope * 0.72` spot fallback, `MAX_HOLD_MS=8h` (`TP1 1.5*ATR / BE / TP2 3.2*ATR / SL 1.1..2.8*ATR capped 15%`), **NO `12h` cooldown** (`1 open/sym`), top `18` hot movers (`|chg24|>=8%`, `$5M` Binance / `$500k` MEXC `5%`) across multiple venues.

Tested on `hires_s3` (`25` non-BTC alts, `225d`, `6,318,101` evaluated `1m` bars; [step1_vanilla_parity_and_cliff.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/step1_vanilla_parity_and_cliff.json)):

| Layer | `evalSteps` | `raw` | `ep` | `fills` (`fills/2d`) | `tot%` (`dir%` / `fund%`) | `WR%` | `dayT` | `PF` (`DD%`) | `cliff` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `V_LEG_15M_48H_CD12` | `420,604` | `79` | `53` | `34` (**`0.30/2d`**) | `-2.376%` (`-5.191%` / `+2.815%`) | `38.24%` | `-1.06` | `$959.61` (`5.35%`) | `0` |
| `V_1M_STRICT_8H_CD0` (no proxy) | `6,318,101` | `0` | `0` | `0` (`0/2d`) | — | — | — | `$1,000.00` (`0%`) | `0` |
| **`V_1M_FB072_8H_CD0`** (`0.72` fb) | `6,318,101` | `1,191` | `413` | **`153` (`1.36/2d`)** | `-1.446%` (`-1.849%` / `+0.403%`) | `38.56%` | **`-3.23`** | `$889.38` (`12.09%`) | `0` |
| `V_1M_AGGPROXY_8H_CD0` (`70%` 2m) | `6,318,101` | `530` | `313` | `124` (`1.10/2d`) | `-1.405%` (`-1.805%` / `+0.400%`) | `38.71%` | `-2.93` | `$912.88` (`9.57%`) | `0` |

- **Top gate bottlenecks (`V_1M_FB072_8H_CD0`):** `HOT_CHG8 = 5,383,529`, `SPOT_CVD_LT10 = 613,537`, `HOT_QV5M = 151,817`, `SCORE_LT75 = 102,336` (penalized by missing pre-Nov26 `BTCUSDT` RS in `hires_s3`), `NO_BOS_SQ_MOM = 48,042`, `FUND_GT_2.5BP = 17,649`.
- **Frequency reconciliation:** Moving from closed-`15m` + `48h` + `CD12` to `1m` developing-bar + `8h` + `CD0` multiplies **`fills` `4.5×` (`0.30 -> 1.36/2d`) and `episodes` `7.8×` (`53 -> 413`) on just `25` coins**. Scaling across `~500–935` Binance + MEXC hot movers (plus live `btcRS` unlocking `102,336` `SCORE_LT75` minutes) directly explains `~50 trades / 2d`.
- **Missing live fields exposed:** `aggTrades(100)` raw tick tape, `spot 15m/1m` klines, MEXC/Gate/other venues, on-chain flows (live also `false`), and `BTCUSDT` pre-`2026-11-26` inside `hires_s3`.

---

## 3. Master `15`-Month Exact `1-MINUTE` Replay (`178` Coins, `93,520,581` Bars)

**Data audit (`02_run_15m_archive_exact_1m_r18.mjs`, `2025-07-01 .. 2026-09-27`):** `coinsProcessed=178`, `totalBars=93,520,581`, `evalMins=91,662,534`/arm (warmup + tail + dead bars), `totalDeadBars=439,077`, `totalWick2x=20` dropped, `totalFundConflicts=0`. `token_scanner_90d_oos/chunks_1m/c1..c3` are uncompressed `.json` with `20m` chunk overlaps (deduped by timestamp). Costs: `40 bps` RT + `2%` SL overshoot (`2×` = `80 bps` + `4%`).

| Arm (`48h/-15%` except `V8`) | `ep` / `fills` (`fills/2d`, `c`) | `WR%` / `SL%` | `tot%` (`dir%` / `fund%`) | `avg2x%` | `MAE / MFE` | `dayT` (`tot/dir`) | `PF3` (`DD%`, `kill`) | `2×` / `exT10` / `PF5` | `SHRT` (`tot%`) | `cliff` (`n`, `Δ%`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`V1M_LIVE_072_8H`** | `971` / `953` (`4.20/2d`, `135`) | **`54.56%`** / `29.49%` | **`-0.955%`** (`-1.526%` / `+0.571%`) | `-2.190%` | `-5.05 / +5.80` | **`-7.29 / -9.51`** | **`$849.61`** (`15.13%`, **K**) | `$843.59` / `$848.58` / `$850.60` | — | `12` (`+0.324%`) |
| **`V1M_LIVE_072_48H`** | `971` / `603` (`2.66/2d`, `135`) | `36.65%` / `34.33%` | **`+0.957%`** (**`-2.234%`** / **`+3.191%`**) | `-0.020%` | `-10.16 / +18.28` | **`-0.23 / -2.92`** | `$1,106.37` (`9.30%`, alive\*) | **`$969.08`**(K) / **`$883.28`**(K) / `$1,177.28` | `-1.984%` | `8` (`-14.291%`) |
| `H1_VOL_COMP_RS_BREAK` | `29` / `29` (`0.13/2d`, `23`) | `44.83%` / `13.79%` | `-0.445%` (`-0.406%` / `-0.039%`) | `-1.078%` | `-6.80 / +11.14` | `-0.18 / -0.16` | `$996.13` (`2.34%`, alive) | `$990.62` / `$968.82` / `$993.55` | `-1.329%` | `0` (—) |
| `H2_PULLBACK_RECLAIM` | `8,991` / `8,957` (`39.46/2d`, `177`) | `38.54%` / `21.76%` | `-0.450%` (`-0.824%` / `+0.374%`) | `-1.218%` | `-8.79 / +14.41` | `-1.46 / -2.61` | `$960.53` (`16.12%`, **K**) | `$945.24` / `$949.36` / `$1,036.06`(K) | `-1.623%` | `9` (`+0.173%`) |
| `H3_NEG_FUND_QUIET_IGNITION` | `2,607` / `2,598` (`11.44/2d`, `146`) | `41.11%` / `14.20%` | `+0.041%` (`-1.098%` / `+1.138%`) | `-0.598%` | `-7.28 / +10.19` | `+0.15 / -1.93` | `$899.05` (`15.13%`, **K**) | `$879.38` / `$826.47` / `$926.46`(K) | `-1.069%` | `18` (`-0.093%`) |
| `H4_SFP_LOW_SWEEP` | `14,749` / `14,604` (`64.33/2d`, `177`) | `44.70%` / `6.54%` | `-0.435%` (`-0.491%` / `+0.056%`) | `-0.946%` | `-5.47 / +6.70` | `+0.69 / +0.46` | `$909.78` (`17.58%`, **K**) | `$891.39` / `$895.04` / `$987.55`(K) | `-0.755%` | `2` (`+0.219%`) |
| `H5_MOM_1M_CTRL` | `17,752` / `16,519` (`72.77/2d`, `178`) | `38.81%` / `17.88%` | `-0.245%` (`-0.478%` / `+0.232%`) | `-0.948%` | `-8.07 / +13.47` | `-1.99 / -3.09` | `$1,006.56` (`15.20%`, **K**) | `$941.92` / `$934.23` / `$1,037.06`(K) | `-1.593%` | `15` (`+12.078%`) |

\*`V1M_LIVE_072_48H` is alive ONLY because of **1 single coin (`TNSRUSDT`)** — see Section 4.3!

### Eras & Monthly `30d` Account Returns (`PF3`, `$1,000` Start, `$30` Slot, `15%` Kill)

| Arm | `H2_25` (`tot%`) | `H1_26` (`tot%`) | `Q3_26` (`tot%`) | `posMonths / n` | `min / med / max %` | Exact Monthly `30d` Returns (`%` of `$1,000`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :--- |
| `V1M_LIVE_072_8H` | `-0.810%` | `-0.859%` | `-1.652%` | **`0 / 9`** | `-4.67 / -1.40 / -0.16` | `25-07:-0.81`, `08:-0.16`, `09:-1.66`, `10:-2.14`, `11:-1.28`, `12:-1.40`, `26-01:-0.99`, `02:-4.67`, `03:-1.94` (K) |
| `V1M_LIVE_072_48H` | `+1.650%` | `+1.732%` | `-3.224%` | `6 / 15` | `-4.72 / -0.54 / +11.32` | `25-07:+3.36`, `08:+0.77`, `09:-2.98`, `10:-4.72`, `11:+11.32`, `12:-3.15`, `26-01:+9.98`, `02:+3.28`, `03:-0.54`, `04:-4.10`, `05:-0.52`, `06:+4.30`, `07:-3.72`, `08:-1.51`, `09:-1.12` |
| `H2_PULLBACK_RECLAIM` | `-1.233%` | `-0.378%` | `+0.693%` | `1 / 3` | `-6.61 / -3.77 / +6.43` | `25-07:+6.43`, `08:-3.77`, `09:-6.61` (K) |
| `H3_NEG_FUND_QUIET_IGNITION` | `-0.163%` | `+0.354%` | `-0.635%` | `2 / 5` | `-7.98 / -2.30 / +2.65` | `25-07:+2.65`, `08:+1.03`, `09:-3.49`, `10:-2.30`, `11:-7.98` (K) |
| `H4_SFP_LOW_SWEEP` | `-0.808%` | `-0.620%` | `+0.956%` | `1 / 4` | `-6.48 / -0.15 / +2.42` | `25-07:+2.42`, `08:-0.15`, `09:-4.81`, `10:-6.48` (K) |
| `H5_MOM_1M_CTRL` | `-0.438%` | `-0.787%` | `+1.224%` | `1 / 3` | `-2.27 / -0.52 / +3.45` | `25-07:+3.45`, `08:-2.27`, `09:-0.52` (K) |

### Actual Locked-Entry Cliff Deferral Impact (`[ft - 1m, ft + 1m)`)
Across **`44,263`** locked `1m` trades, only **`64` trades (`0.145%`)** entered inside the 2-minute hazard window (`0` missed fills!): `V8: 12 (+0.324%)`, `V48: 8 (-14.291%)`, `H2: 9 (+0.173%)`, `H3: 18 (-0.093%)`, `H4: 2 (+0.219%)`, `H5: 15 (+12.078%)`. At portfolio level, 2-minute window incidence is too rare (`0.145%`) and 48h `±15%` variance dominates small `n` — the gate's true justification remains R17's `3,014`-settlement proof (`+19.1` to `+39.6 bps`, `dayT=+11.51` against missed-settlement latency).

---

## 4. Cycle 2 Autopsy ([r18_cycle2_autopsy.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_cycle2_autopsy.json))

### 4.1 Exit-Reason Proof: Why Live Vanilla `8h` Hits `54.56%` WR Yet Dies
- **`V1M_LIVE_072_8H` (`n=953`):** `TP2 = 264 (27.70%, +6.819% tot, +6.455% dir)`, `BE = 286 (30.01%, +1.324% tot, +0.841% dir)`, **`SL = 281 (29.49%, -10.050% tot, -10.614% dir)`**, `TIME = 122 (12.80%, -2.170% tot, -3.409% dir)`. Classic asymmetric payoff trap: tight partial/BE wins mask `-10.05%` stops.
- **`V1M_LIVE_072_48H` (`n=603`):** `TIME = 396 (65.67%, +9.070% tot, +5.519% dir)`, `SL = 207 (34.33%, -14.564% tot, -17.067% dir)`.
- **`H2`:** `TIME 78.24% (+4.051%)` / `SL 21.76% (-16.635%)`. **`H3`:** `TIME 85.80% (+2.644%)` / `SL 14.20% (-15.685%)`. **`H4`:** `TIME 93.46% (+0.726%)` / `SL 6.54% (-17.029%)`. **`H5`:** `TIME 82.12% (+3.350%)` / `SL 17.88% (-16.760%)`.

### 4.2 `FNG < 40` vs `FNG >= 40` Simpson's Paradox Check

| Arm | `H2_25`: `<40` / `>=40` (`n`) | `H1_26`: `<40` / `>=40` (`n`) | `Q3_26`: `<40` / `>=40` (`n`) | `PF3_fngGe40` (`DD%`, `kill`) |
| :--- | :---: | :---: | :---: | :---: |
| `V1M_LIVE_072_8H` | `-0.775%` / `-0.875%` (`197/109`) | `-0.911%` / `-0.426%` (`458/55`) | `-2.597%` / `-0.375%` (`77/57`) | `$957.93` (`4.47%`, alive) |
| `V1M_LIVE_072_48H` | `+1.977%` / `+1.184%` (`117/82`) | `+2.039%` / `-0.630%` (`277/36`) | `-5.275%` / `-0.610%` (`51/40`) | `$991.61` (`6.38%`, alive) |
| `H1_VOL_COMP_RS_BREAK` | `-2.782%` / `-0.931%` (`7/5`) | `-2.778%` / `+0.046%` (`9/3`) | `-8.156%` / **`+30.279%` (`n=2`!)** | `$1,016.81` (`n=10`, artifact) |
| `H2_PULLBACK_RECLAIM` | `-1.824%` / `-0.316%` (`1877/1209`) | `-0.497%` / `+0.693%` (`3612/398`) | `-2.226%` / `+3.039%` (`829/1032`) | `$965.03` (`15.61%`, **K**) |
| `H3_NEG_FUND_QUIET_IGNITION` | `-0.718%` / **`+0.964%`** (`667/328`) | `+0.329%` / **`+0.679%`** (`1208/92`) | `-1.394%` / **`+1.053%`** (`209/94`) | `$997.63` (`8.86%`, alive) |
| `H4_SFP_LOW_SWEEP` | `-1.217%` / `-0.461%` (`2610/3085`) | `-0.521%` / `-1.511%` (`5868/652`) | `+0.194%` / `+1.896%` (`1319/1070`) | `$897.90` (`18.66%`, **K**) |
| `H5_MOM_1M_CTRL` | `-1.293%` / `+0.419%` (`3201/3195`) | `-0.851%` / `-0.211%` (`6105/675`) | `-0.519%` / `+2.306%` (`1280/2063`) | `$974.07` (`15.53%`, **K**) |

`FNG >= 40` lifts `H2`, `H3`, and `H5` in `3/3` eras (not Simpson noise), and `H1`'s `+5.60%` overall `>=40` headline **is** exposed as a `Q3_26 n=2` (`+30.28%`) artifact — yet even `FNG >= 40` fails to push `H2`, `H3`, or `H5` above `$1,000`.

### 4.3 Funding-Carry Concentration & `1`-Coin Kill on `V1M_LIVE_072_48H`
**Drop-top-N coins on `V1M_LIVE_072_48H` (`$30` slot, `135` coins):**
- `d0` (all): `n=483`, **`$1,106.37`** (`DD=9.30%`, alive)
- **`d1` (drop `TNSRUSDT` only — `16` trades, `+$118.71`, avg `+18.976%` dir / `+5.756%` fund):** `n=152`, **`$883.53` (`DD=15.81%`, KILLED!)**
- `d3`: `n=149`, **`$853.04`** (`DD=16.58%`, **KILLED**) · `d5`: `n=149`, **`$853.04`** (**KILLED**) · `d10`: `n=112`, **`$883.28`** (`DD=15.16%`, **KILLED**).
- Top 10 coins (`$30`/slot): `TNSRUSDT (+$118.71)`, `DIAUSDT (+$62.81)`, `SYNUSDT (+$60.43)`, `LABUSDT (+$50.04)`, `AXSUSDT (+$46.29)`, `VVVUSDT (+$43.50)`, `POWERUSDT (+$43.25)`, `RIVERUSDT (+$39.31)`, `AIOTUSDT (+$35.08)`, `CHIPUSDT (+$32.59)`.

**Realized-funding buckets (NOTE: ex-post path diagnostic — NOT tradable directly!):**

| Arm (`medF / p90 / p99 / max`) | `fund <= 0` (`n`: `tot` / `dir`) | `0 < fund <= 0.5%` | `0.5 < fund <= 2%` | **`fund > 2%`** (`tot` / **`dir`** / `fund`) |
| :--- | :---: | :---: | :---: | :---: |
| `V1M_48H` (`1.46 / 7.92 / 27.27 / 50.91%`) | `117`: `-1.322%` / `-1.273%` | `86`: `-7.711%` / `-7.960%` | `145`: `-8.436%` / `-9.600%` | `255`: **`+10.268%`** / **`+3.445%`** / `+6.823%` |
| `H2` (`-0.04 / 0.80 / 8.08 / 58.59%`) | `6,013`: `-0.750%` / `-0.653%` | `1,832`: `-2.814%` / `-2.954%` | `620`: `-0.624%` / `-1.695%` | `492`: **`+12.230%`** / **`+6.108%`** / `+6.122%` |
| `H3` (`0.33 / 2.81 / 13.24 / 34.27%`) | `194`: `-0.387%` / `-0.343%` | `1,374`: `-2.152%` / `-2.352%` | `656`: `-0.618%` / `-1.628%` | `374`: **`+9.474%`** / **`+4.048%`** / `+5.426%` |
| `H4` (`-0.03 / 0.14 / 1.78 / 32.23%`) | `10,163`: `-0.319%` / `-0.260%` | `3,934`: `-1.698%` / `-1.794%` | `375`: `+2.806%` / `+1.864%` | `132`: **`+19.040%`** / **`+13.884%`** / `+5.156%` |

Every single tested arm loses directionally in mild/moderate negative funding (`0 < fund <= 2%`) while showing large positive directional squeeze + carry in extreme `fund > 2%`. Because realized funding is ex-post, **R19 must test strictly ex-ante `8h`-normalized `prevFund` thresholds** (and delta-neutral/spot-hedged carry vs directional Long) with `drop1/3/5/10` and `1m` intrabar MTM kill.

### 4.4 Cycle 2 Confluence Combination (`CONFLUENCE_2OF3_60M`) — **FAILED**
Requiring `>= 2` distinct arms among `H2`, `H3`, `H4` on the same coin within `60m`: `n=202` (`82c`), `WR=36.14%`, **`tot=-0.807%` (`dir=-2.781%`, `fund=+1.974%`), `dayT=-0.83`**, `PF3=$949.14` (`DD=8.04%`), **`exT10=$846.18` (`DD=15.38%`, KILLED)**, negative in **all 3 eras** (`H2_25=-0.071%`, `H1_26=-0.763%`, `Q3_26=-3.973%`).

---

## 5. Reproducible Artifacts & Next Queue

- Scripts: [01_vanilla_1m_parity_and_cliff.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/01_vanilla_1m_parity_and_cliff.mjs), [02_run_15m_archive_exact_1m_r18.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/02_run_15m_archive_exact_1m_r18.mjs), [03_cycle2_autopsy_and_rebuild_r18.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/03_cycle2_autopsy_and_rebuild_r18.mjs).
- Outputs: [step1_vanilla_parity_and_cliff.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/step1_vanilla_parity_and_cliff.json), [smoke_10c_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/smoke_10c_results.json), [r18_15m_archive_results.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_15m_archive_results.json), [r18_15m_archive_results_trades.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_15m_archive_results_trades.jsonl) (`44,263` rows), [r18_cycle2_autopsy.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/r18_cycle2_autopsy.json).
- Integrity & log: [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/protected_hashes_before.json), [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/protected_hashes_after.json), [CUMULATIVE_RESEARCH_LOG.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r18_master_1m/CUMULATIVE_RESEARCH_LOG.md).
- **Immediate next offline steps:** (1) test **ex-ante `8h`-normalized `prevFund`** squeeze-carry vs spot-hedged carry on the `15m` `1m` vault with `drop1/3/5/10` and `1m` intrabar MTM kill; (2) patch `applySettlementCliffDeferralR17` to forbid reusing `base.quote` after deferral; (3) keep `long_r5_forward_tape_v1` collection strictly gated behind explicit owner approval.
