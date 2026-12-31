# Strong Long Trigger Lab R2 — Final Diagnostic Replay Report

> **Verdict: `NO_LIVE_PROMOTION`.** Stage 1 (`184/184` coins) and Stage 2 (`19/19` arms) of the preregistered 18M offline replay are **COMPLETE** on cached Binance-only archives (`BINANCE_ARCHIVE_SINGLE_VENUE`, diagnostic history — **not** a fresh holdout). None of the three preregistered mechanism changes beat `A4_BASE_E0` reliably after costs, concentration removal, matched controls, and the permanent 15% intrabar MTM kill. `T2_BLIND_SCORE74` (`scA4 >= 74`) is the only arm with positive 18M mean net/directional return, but fails clustered significance, `EX-TOP-10`, `DEV`, `DSR`, and the `MTM_LOW15` kill — **research-only forward shadow candidate at best (owner approval required; no live change).**
>
> Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r2/` (`292 KB` total; temporary `_ckpt_r2/` removed). **`25/25` preserved baseline SHA-256 hashes verified unchanged (`mismatches = 0`)**. Zero network calls, restarts, trades, or deployments. Zero post-`2026-12-29T12:28:00Z` pilot outcomes inspected.

---

## 1. Execution Summary, Resource Safety & Verification

| Check | Value / Result |
|---|---|
| Pre-run headroom (`2026-12-29 13:07:11 AST`) | Load `2.21 / 2.80 / 3.89`, `13 GiB` disk free (`94%`), swap `3251.12M / 4096.00M`, zero competing short/squeeze jobs |
| **Stage 1** (`02_run_r2_18m_replay.mjs --headroom-verified`) | Completed all **`184/184` coins** in `113.6s` (`nice -n 15`, `--max-old-space-size=1024`, `heap = 39–67 MB`, `rss = 324–440 MB`); saved 19 gzipped checkpoints |
| Memory guard recovery | Stage 2 tripped the memory guard cleanly on `BASE_SIMPLE_MOM_E0` (`heap = 923 MB`, `rss = 1088 MB`) when unpacking marks for ~40k rows |
| **Stage 2** (`03_run_r2_stage2_from_ckpt.mjs`) | Reused Stage 1 checkpoints with **zero Stage 1 rerun**; unpacked marks only for the mathematically identical uncapped accepted prefix. All **`19/19` arms** finished in **`67.3s`**, peak `heap = 204 MB` |
| Matched-random pool | `randPoolSize = 6,394` across `288` strata (`month \| isHighVol \| qv24Tier \| btcRet4hSign`, `0.005` sample rate, `E0_BASE_48H_SL15`, seed `20261231` — rebuilt independently in Stage 2 after Stage 1's guard exit) |
| Trials / accounting / tests | `nTrials = 38` · Unit tests: **`7/7 PASS`** (`test_long_trigger_lab_r2.mjs`) · Max `accountingErrUsd` across all 19 arms: **`3.88e-11`** (`E1_TIME_24H_SL10.uncappedDiagFixedRisk`) |
| Post-run hashes & disk | **`25/25` SHA-256 matched (`mismatches = 0`)** · R2 folder: **`292 KB`** · `13 GiB` free disk · Live services (`12883`, `14595`, `15189`, `8711`) healthy |

*Portfolio settings across all arms:* `$1,000` starting equity, `EQUAL_FIXED_RISK` (`$10 = 1R`, `$250` slot cap, `$1,000` gross cap, max `10` concurrent, same-symbol dedupe), closed candles only, next same-venue `1m` open, conservative stop-first/gap fills, `0.40%` RT fee + `2.0%` SL overshoot (`2×` stress = `0.80%` RT + `4.0%` SL). Primary gate is permanent `15%` peak-to-trough **MTM adverse-low** kill (`MTM_LOW15`); `MTM_CLOSE` (`MTM_CLS15`), uncapped (`UNCAP_1R`), `EX-TOP-10`, `2×` stress, and fixed-`$100` notional are labeled diagnostics.

> **Diagnostic note on `maxMtmDD`:** `uncappedDiagFixedRisk` (`UNCAP_1R`) did not receive intrabar `15m` marks in Stage 2, so its `maxMtmDdPct` equals `maxRealDdPct` (e.g., `13.80%` on `T2_BLIND_SCORE74`). `primaryMtmLowKill15` (`MTM_LOW15`) evaluated synchronized `15m` adverse lows and caught the extra intrabar drawdown (`15.53%`), triggering the permanent kill on `2025-12-08T19:00:00Z`.

---

## 2. Prior `TRAIN`-Only Root-Cause Dissection & Audits (R1 `A4_SMOOTH_EQ1H`, `n = 1,702`)

*Summary from [01_train_dissection_and_audits.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/results/01_train_dissection_and_audits.json) (zero `DEV`/`HOLDOUT_INT` peeking used to design R2 tests):*

- **Headline `TRAIN`:** `WR_net = 37.37%` (`WR_dir = 37.13%`), `SL = 11.10%`, `avgNet48 = -0.262%`, `medNet48 = -2.294%`, `avgDirNet48 = -0.624%` (`price = -0.224%`, `fund = +0.362%`, `fee = -0.400%`), `avgMfe = +10.44%`, `avgMae = -6.99%`. `12` carry-only winners (`net > 0`, `dirNet <= 0`, `avgFund = +5.524%`).
- **Key failure slices feeding Tests 1–3:**
  - `rImb1h >= 18` (`n = 390`): `net = -1.056%`, `dirNet = -1.107%`, `opp12 = 7.95%` (climax exhaustion) vs `0–8` (`n = 526`): `net = +0.409%`, `dirNet = -0.273%`, `opp12 = 21.48%` → **Test 1**.
  - `chg24` `8–18%` (`n = 747`): `dirNet = -1.132%` and `30%+` (`n = 40`): `SL = 45.0%`, `med = -7.944%` vs `18–30%` (`n = 112`): `net = +3.619%` right tail; `bbPct7d` `0.85–1.00` = `71.8%` of fires → **Test 2**.
  - `SL` exits (`n = 189`, `11.1%`): `net = -16.514%`, `dirNet = -17.10%` despite `avgMfe = +5.96%` → **Test 3**.
  - Score band `70–71.9` (`-0.677%`) & `72–73.9` (`-0.844%`) vs `74–75.9` (`+1.085%`, `dir +0.752%`) & `76+` (`+2.013%`, `dir +0.900%`) → `T2_BLIND_SCORE74` comparator.
- **Audits:**
  - **Realized vs MTM kill gap (`TRAIN`):** realized-only 15% kill tripped at `n = 439` (`$1,274.34`), whereas MAE-implied MTM proxy tripped at `n = 271` (`$1,143.08`) — `168` trades earlier.
  - **Censoring (`A4_SMOOTH_EQ1H`):** `TRAIN = 0/1,702`, `DEV = 4/818`, `HOLDOUT_INT = 16/980` (`15/16` in final 48h archive boundary `>= 2026-12-23T23:45Z`).
  - **Full-sample `top_100` hindsight bias (`EARLY_A4`):** causal `TRAIN`-frozen cut (`76.02`) applied blind: `TRAIN (n=51): +2.50% (dir +1.16%)` → `DEV (n=16): -2.74% (dir -3.90%)` → `HOLDOUT_INT (n=31): +1.15% (dir -1.08%, fund +2.24%)`. Both out-of-train splits had negative pure directional net.

---

## 3. R2 18M Replay Results (`19/19` Arms)

*All metrics copied verbatim from [02_r2_18m_replay_summary.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/results/02_r2_18m_replay_summary.json). `net = price + fund + fee`; `dir = price + fee` (pure directional net).*

### 3.1 Test 1 — Causal `EARLY_A4` Demand-Persistence / Failed-Breakout Confirmation

| Arm | Sig / Fill / Cens | Exits (`TIME` / `SL`) | `avgNet` / `avgDir` / `fund` | `exTop5Dir` | `tNet` (`p`) / `tDir` (`p`) | `P>null` net / dir | `ep12` recE (lagE) / recS | `MTM_LOW15` Eq (`n`, killed?) | `UNCAP_1R` Eq (`dirEq`, `PF`, `SR`, `DSR`) | `ex10` / `2×` / `fix100` | Splits `TR` / `DV` / `HO` (`net` / `dir`) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `A4_BASE_E0` | `3553 / 3533 / 20` | `3125 / 408` | `-0.395% / -0.670% / +0.275%` | `-2.789%` | `-2.07 (0.0382)` / `-2.80 (0.0051)` | `93.4% / 86.4%` | `11.64% (420m)` / `9.97%` | `$1,143.47` (`442`, `K@2025-11-15`, `DD 16.76%`) | `$258.21` (`-$203.44`, `0.88`, `-1.19`, `0.02%`) | `-$484.49` / `-$593.99` / `-$112.69` | `-0.262/-0.624` \| `-0.697/-0.876` \| `-0.414/-0.605` |
| `BASE_SIMPLE_MOM_E0` | `40177 / 39256 / 921` | `33841 / 5415` | `-0.483% / -0.613% / +0.131%` | `-2.782%` | `-2.04 (0.0411)` / `-2.53 (0.0114)` | `100% / 100%` | `85.78% (240m)` / `79.20%` | `$1,078.97` (`281`, `K@2025-08-25`, `DD 15.07%`) | `-$112.68` (`-$473.73`, `0.90`, `-1.19`, `0.02%`) | `-$805.28` / `-$1,546.08` / `-$669.02` | `-0.865/-1.024` \| `-0.425/-0.538` \| `+0.196/+0.108` |
| `T1_PERSIST_W4` | `5000 / 4969 / 31` | `4330 / 639` | `-0.389% / -0.789% / +0.400%` | `-2.986%` | `-2.50 (0.0125)` / `-3.59 (0.0003)` | `98.2% / 86.4%` | `15.01% (375m)` / `13.02%` | `$940.66` (`120`, `K@2025-08-01`, `DD 16.31%`) | `$318.09` (`-$366.32`, `0.90`, `-1.08`, `0.03%`) | `-$734.43` / `-$675.31` / `-$22.86` | `-0.336/-0.843` \| `-0.170/-0.486` \| `-0.638/-0.904` |
| `T1_HOLD_NO_CAP` | `5478 / 5445 / 33` | `4777 / 668` | `-0.368% / -0.753% / +0.386%` | `-2.913%` | `-2.57 (0.0103)` / `-3.68 (0.0002)` | `98.6% / 82.4%` | `15.96% (375m)` / `13.81%` | `$952.07` (`119`, `K@2025-08-01`, `DD 16.31%`) | `-$20.21` (`-$730.94`, `0.86`, `-1.65`, `0.00%`) | `-$796.60` / `-$1,028.21` / `-$530.31` | `-0.397/-0.882` \| `-0.213/-0.514` \| `-0.409/-0.679` |
| `T1_PERSIST_W2` | `5372 / 5340 / 32` | `4597 / 743` | `-0.320% / -0.733% / +0.413%` | `-3.066%` | `-2.44 (0.0145)` / `-3.65 (0.0003)` | `99.4% / 84.6%` | `17.78% (375m)` / `15.40%` | `$980.53` (`128`, `K@2025-07-31`, `DD 17.64%`) | `$231.54` (`-$541.65`, `0.91`, `-1.01`, `0.04%`) | `-$796.01` / `-$873.92` / `-$152.69` | `-0.326/-0.850` \| `-0.335/-0.660` \| `-0.300/-0.580` |
| `T1_PERSIST_W8` | `3230 / 3211 / 19` | `2858 / 353` | `-0.234% / -0.592% / +0.359%` | `-2.711%` | `-1.78 (0.0758)` / `-2.70 (0.0069)` | `97.0% / 89.4%` | `8.88% (375m)` / `7.70%` | `$1,104.77` (`336`, `K@2025-10-21`, `DD 15.11%`) | `$817.07` (`$295.87`, `0.97`, `-0.28`, `0.57%`) | `-$72.13` / `$46.80` / `$725.61` | `-0.075/-0.548` \| `-0.351/-0.632` \| `-0.429/-0.618` |

- **Causal Matched-Frequency Test 1 (`TRAIN`-frozen cut at `A4` count `1,702` → `cut = 60.5`):** `t1AllAtCut n = 3,392`, `avgNet = -0.220%`, `avgDirNet = -0.674%`. `MTM_LOW15`: **killed** (`MTM_PEAK_15`, `n = 455`, `$1,073.37`, `dir = $1,021.28`, `maxMtmDD = 17.40%`). `UNCAP_1R`: `n = 2,012`, `$411.01` (`dir = -$263.76`). Splits: `TRAIN (1702): -0.030% / -0.594%` · `DEV (787): -0.356% / -0.718%` · `HOLDOUT_INT (852): -0.432% / -0.749%`.
- **Decomp (`UNCAP_1R` price / fund / fee):** `A4_BASE_E0` (`-$662.90 / +$461.64 / -$540.53`, `top1 = LABUSDT $116.36`, `top5 = $477.74`) · `BASE_SIMPLE_MOM_E0` (`-$685.19 / +$361.05 / -$788.53`, `top1 = LABUSDT $283.63`, `top5 = $919.43`) · `T1_PERSIST_W4` (`-$754.85 / +$684.41 / -$611.47`, `top1 = SYNUSDT $135.76`, `top5 = $494.61`) · `T1_PERSIST_W8` (`-$203.59 / +$521.20 / -$500.53`, `top1 = TNSRUSDT $192.93`, `top5 = $543.49`).
- **Outcome: Test 1 FAILED.** Demand-persistence slightly raised funding carry (`+0.36%..+0.41%`) and trimmed `ep12` lag by `45m`, but **failed to produce positive directional edge** across any window (`W2`, `W4`, `W8`, `NO_CAP`, or matched-frequency). `W2`/`W4` killed within 2–3 weeks; `W8` still had negative directional mean (`tDir = -2.70`, `p = 0.0069`), `ex10 = -$72.13`, and `2× dir = -$474.39`.

### 3.2 Test 2 — Causal Overstretch & R:R Viability vs Blind Score Raise (`scA4 >= 74`)

| Arm | Sig / Fill / Cens | Exits (`TIME` / `SL`) | `avgNet` / `avgDir` / `fund` | `exTop5Dir` | `tNet` (`p`) / `tDir` (`p`) | `P>null` net / dir | `ep12` recE (lagE) | `MTM_LOW15` Eq (`n`, killed?) | `UNCAP_1R` Eq (`dirEq`, `PF`, `SR`, `DSR`) | `ex10` / `2×` / `fix100` | Splits `TR` / `DV` / `HO` (`net` / `dir`) |
|---|---|---|---|---|---|---|---|---|---|---|---|
| `T2_STRETCH_RR` | `124 / 124 / 0` | `104 / 20` | `-1.704% / -2.287% / +0.583%` | `-4.336%` | `-0.11 (0.9149)` / `-0.44 (0.6633)` | `31.4% / 16.2%` | `0.31% (352.5m)` | `$940.02` (`57`, `K@2026-03-24`, `DD 15.21%`) | `$881.11` (`$833.38`, `0.68`, `-0.97`, `0.22%`) | `$698.38` / `$827.84` / `$821.66` | `-1.912/-2.435` \| `-2.001/-2.355` \| `-2.301/-3.277` |
| `T2_Z15_RR15` | `95 / 95 / 0` | `78 / 17` | `-2.663% / -3.300% / +0.637%` | `-5.259%` | `-0.79 (0.4283)` / `-1.14 (0.2525)` | `7.6% / 2.4%` | `0.22% (352.5m)` | `$936.24` (`52`, `K@2026-04-17`, `DD 15.05%`) | `$837.89` (`$797.75`, `0.49`, `-1.43`, `0.18%`) | `$705.12` / `$794.09` / `$756.84` | `-1.836/-2.451` \| `-3.796/-4.053` \| `-3.358/-4.440` |
| `T2_Z25_RR15` | `151 / 151 / 0` | `129 / 22` | `-0.916% / -1.754% / +0.838%` | `-3.738%` | `+0.19 (0.8517)` / `-0.29 (0.7700)` | `57.4% / 26.6%` | `0.42% (360m)` | `$938.81` (`143`, **not killed**, `DD 14.90%`) | `$938.81` (`$855.82`, `0.86`, `-0.47`, `0.50%`) | `$707.80` / `$876.87` / `$908.21` | `-0.174/-1.295` \| `-1.688/-2.026` \| `-2.735/-3.515` |
| `T2_Z20_RR12` | `141 / 141 / 0` | `118 / 23` | `-1.065% / -1.618% / +0.553%` | `-3.945%` | `+0.37 (0.7124)` / `+0.08 (0.9354)` | `58.2% / 41.8%` | `0.37% (367.5m)` | `$961.32` (`51`, `K@2026-02-13`, `DD 15.06%`) | `$916.33` (`$864.77`, `0.80`, `-0.57`, `0.37%`) | `$684.51` / `$855.40` / `$874.50` | `-1.628/-2.116` \| `-0.481/-0.859` \| `-1.721/-2.613` |
| `T2_Z20_RR20` | `107 / 107 / 0` | `91 / 16` | `-1.132% / -1.765% / +0.634%` | `-3.925%` | `+0.01 (0.9916)` / `-0.31 (0.7580)` | `61.2% / 41.0%` | `0.29% (352.5m)` | `$929.44` (`99`, `K@2026-12-04`, `DD 15.47%`) | `$929.83` (`$885.11`, `0.77`, `-0.59`, `0.46%`) | `$743.63` / `$884.23` / `$894.75` | `-0.872/-1.418` \| `-1.933/-2.287` \| `-2.392/-3.514` |
| **`T2_BLIND_SCORE74`** | **`1451 / 1446 / 5`** | **`1291 / 155`** | **`+0.741% / +0.263% / +0.477%`** | **`-2.109%`** | **`+0.48 (0.6318)` / `-0.33 (0.7390)`** | **`100% / 100%`** | **`5.08% (405m)`** | **`$1,239.81` (`306`, `K@2025-12-08`, `DD 15.53%`)** | **`$1,541.77` (`$1,186.16`, `1.17`, `1.21`, `21.75%`)** | **`$810.56` / `$1,076.97` / `$1,812.66`** | **`+1.281/+0.623` \| `-0.104/-0.343` \| `+0.473/+0.127`** |

- **`T2_BLIND_SCORE74` `UNCAP_1R` decomposition:** `price = +$505.89`, `fund = +$355.61`, `fee = -$319.73`, `PF_dir = 1.06`, `top1 = ZECUSDT $144.97`, `top5 = $526.06`, `ex10 dirNetEq = $543.99`, `2× dirNetEq = $721.36`. `MTM_CLS15`: `$1,242.89` (`n = 304`, `maxMtmDD = 15.11%`).
- **`T2_BLIND_SCORE74` monthly `avgNet` (`avgDir`):** `2025-07: +0.633 (+0.616)` · `08: +1.696 (+1.519)` · `09: +9.310 (+9.382)` · `10: +4.730 (+4.619)` · `11: -1.442 (-1.699)` · `12: +1.494 (+0.563)` · `2026-01: +0.747 (-0.875)` · `02: +1.909 (+0.613)` · `03: -0.910 (-1.525)` · `04: +1.344 (+1.206)` · `05: +0.845 (+0.664)` · `06: -1.724 (-2.144)` · `07: -1.585 (-1.879)` · `08: +1.456 (+1.178)` · `09: +3.031 (+2.923)` · `10: -1.424 (-1.504)` · `11: -1.393 (-2.393)` · `12: -0.275 (-0.655)`.
- **Outcome: Structural overstretch/R:R filter (`T2_STRETCH_RR` + entire plateau) FAILED badly.** Root cause: gating out `z48h >= 2.0`, `chg24 > 20%`, and `bbPct7d > 0.65` with `<1.5R` to the 7d high **stripped away the right-tail breakout winners**, leaving stagnant mean-reverting longs with `avgNet = -0.92%..-2.66%` and `0.22–0.42%` episode recall.
- **Why `T2_BLIND_SCORE74` is NOT promoted:** Although it beat every other arm (`+$505.89` price, `$1,541.77` uncapped, `$1,076.97` at `2×`), it **fails** clustered directional significance (`tDir = -0.33`, `p = 0.739`), carry-inclusive significance (`tNet = +0.48`, `p = 0.632`), `EX-TOP-10` (`$810.56`, `dirNetEq = $543.99`), `exTop5Dir = -2.109%`, `DEV` (`-0.104%`, `dir = -0.343%`), `DSR(38) = 21.75%`, and `MTM_LOW15` kill (`n = 306`, `2025-12-08`), and rests on previously mined 18M data (`ep12` recall drops to `5.08%`). Huge gains concentrate in `2025-09/10` and `2026-09` (`+9.31%`, `+4.73%`, `+3.03%`).

### 3.3 Test 3 — Exit Isolation on Unchanged `A4_SMOOTH_EQ1H` Trigger (`3,553` Signals)

| Arm | Fill / Cens | Exits (`TIME` / `SL` / `TRAIL` or `BE`) | `avgNet` / `avgDir` / `fund` | `tNet` / `tDir` | `P>null` net / dir | `MTM_LOW15` Eq (`n`, killed?) | `UNCAP_1R` Eq (`dirEq`, `PF`, `SR`) | `ex10` / `2×` / `fix100` |
|---|---|---|---|---|---|---|---|---|
| **`E0_BASE_48H_SL15`** (`A4_BASE_E0`) | `3533 / 20` | `3125 / 408 / 0` | `-0.395% / -0.670% / +0.275%` | `-2.07 / -2.80` | `93.4% / 86.4%` | `$1,143.47` (`442`, `K@2025-11-15`) | `$258.21` (`-$203.44`, `0.88`, `-1.19`) | `-$484.49` / `-$593.99` / `-$112.69` |
| `E1_TIME_24H_SL10` | `3547 / 6` | `3011 / 536 / 0` | `-0.339% / -0.495% / +0.156%` | `-2.69 / -3.35` | `96.0% / 96.0%` | `$919.07` (`143`, `K@2025-07-31`) | `-$420.42` (`-$887.03`, `0.85`, `-1.73`) | `-$1,326.84` / `-$2,313.82` / `-$420.42` |
| `E2_STRUCT_ATR_TRAIL` | `3541 / 12` | `797 / 1707 / 1037` | `-1.694% / -1.771% / +0.077%` | `-9.18 / -9.49` | `0.0% / 0.0%` | `$853.99` (`62`, `K@2025-07-22`) | `-$5,022.09` (`-$5,262.53`, `0.55`, `-7.36`) | `-$5,677.18` / `-$11,303.25` / `-$3,529.29` |
| `E2_TRAIL_R10` | `3542 / 11` | `546 / 1534 / 1462` | `-1.938% / -1.995% / +0.057%` | `-11.33 / -11.57` | `0.0% / 0.0%` | `$844.87` (`70`, `K@2025-07-22`) | `-$5,876.44` (`-$6,073.33`, `0.48`, `-8.60`) | `-$6,551.34` / `-$13,214.31` / `-$4,211.86` |
| `E2_TRAIL_R20` | `3541 / 12` | `974 / 1783 / 784` | `-1.579% / -1.674% / +0.095%` | `-7.92 / -8.30` | `0.0% / 0.0%` | `$861.99` (`60`, `K@2025-07-22`) | `-$4,672.93` (`-$4,951.04`, `0.59`, `-6.57`) | `-$5,554.09` / `-$10,458.06` / `-$3,301.66` |
| `E3_PARTIAL_BE_48H` | `3538 / 15` | `1462 / 1783 / 293` | `-1.226% / -1.367% / +0.141%` | `-5.74 / -6.28` | `1.2% / 1.2%` | `$913.04` (`67`, `K@2025-07-29`) | `-$3,588.16` (`-$3,954.21`, `0.64`, `-5.36`) | `-$4,477.58` / `-$7,657.32` / `-$2,507.36` |
| `E3_PARTIAL_R15` | `3538 / 15` | `1332 / 1707 / 499` | `-1.309% / -1.435% / +0.125%` | `-6.72 / -7.25` | `0.2% / 0.6%` | `$906.58` (`71`, `K@2025-07-31`) | `-$3,401.80` (`-$3,739.11`, `0.63`, `-5.44`) | `-$4,255.76` / `-$7,535.36` / `-$2,548.25` |
| `E3_PARTIAL_R25` | `3538 / 15` | `1527 / 1837 / 174` | `-1.232% / -1.384% / +0.152%` | `-5.45 / -5.99` | `1.0% / 1.0%` | `$913.28` (`67`, `K@2025-07-29`) | `-$3,565.68` (`-$3,958.50`, `0.64`, `-5.17`) | `-$4,531.20` / `-$7,579.65` / `-$2,615.46` |

- **Outcome: Test 3 FAILED decisively.** `E0_BASE_48H_SL15` outperformed every tighter/trailing/partial alternative across `MTM_LOW15`, `UNCAP_1R`, `ex10`, and `2×`. Under `1m` intrabar wicks + `2%` (`4%` at `2×`) SL overshoot, equal-risk sizing (`$10 / slDist`) scales up notional `1.5×–3×` on tighter structural stops (`5–10%`), triggering `1,534–1,837` stop-outs vs `408` in `E0` while clipping right-tail winners (`E2`/`E3` hit `P>null = 0.0%–1.2%` and killed inside `3–4` weeks).

---

## 4. Bottom-Line Conclusion & Artifacts

- **Overall verdict:** **`NO_LIVE_PROMOTION`.** Raw directional long breakout edge in altcoin perps after `0.40%` RT + `2%` SL overshoot is **weak, right-tail concentrated, and regime-cyclic** (rally months `2025-09/10`, `2026-09` carry the sample; alt-bleed months `2025-11`, `2026-03/07/10/11` break `15%` MTM kill). Tighter stops (`E1–E3`) and anti-overstretch gating (`T2_STRETCH_RR`) strictly hurt. Demand persistence (`T1_PERSIST_W2/W4/W8`) does not rescue directional expectancy.
- **Only candidate worth optional forward-only shadow observation (if owner wants):** `T2_BLIND_SCORE74` (`scA4 >= 74`) vs `A4_BASE_E0` control — strictly non-trading shadow tracking on **fresh post-cutoff data**, explicitly acknowledging its `DEV` dip, `EX-TOP-10` failure (`$810.56`), low episode recall (`5.08%`), and `MTM_LOW15` kill (`n = 306`).
- **Artifacts & scripts:**
  - [PREREG_LONG_LAB_R2.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/PREREG_LONG_LAB_R2.md) · [PREREG_LONG_LAB_R2.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/PREREG_LONG_LAB_R2.json)
  - [01_train_dissection_and_audits.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/scripts/01_train_dissection_and_audits.mjs) → [01_train_dissection_and_audits.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/results/01_train_dissection_and_audits.json)
  - [02_run_r2_18m_replay.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/scripts/02_run_r2_18m_replay.mjs) (Stage 1) · [03_run_r2_stage2_from_ckpt.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/scripts/03_run_r2_stage2_from_ckpt.mjs) (Stage 2) → [02_r2_18m_replay_summary.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/results/02_r2_18m_replay_summary.json) · [r2_stage_status.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/results/r2_stage_status.json)
  - [lib_long_lab_r2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/scripts/lib_long_lab_r2.mjs) · [test_long_trigger_lab_r2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/scripts/test_long_trigger_lab_r2.mjs) (`7/7 PASS`)
  - [source_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/source_hashes_before.json) · [source_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r2/source_hashes_after.json) (`25/25` matched)
