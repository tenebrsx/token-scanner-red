# Strong Long Trigger Lab R3 — Orthogonal Reclaim, Real Flow/OI Absorption & Calibrated Barrier ML Report

> **Verdict: `0/3` Mechanisms Pass — `NO_LIVE_PROMOTION`, No Fabricated Winners.**
>
> Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r3/` (**`404 KB` final**; temporary checkpoints deleted). **`23/23` protected baseline SHA-256 hashes verified unchanged (`mismatches = 0`)**. **`8/8` regression tests PASS** ([test_long_lab_r3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/test_long_lab_r3.mjs)). Zero network calls, API keys, restarts, trades, deployment, extra paper accounts, or post-`2026-12-29T12:28:00Z` (`08:28 AST`) pilot outcome reads.
>
> **Data label:** **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**.

---

## 1. Plain-Language Findings & Critical Bug Catch

1. **Every preregistered mechanism (`M1`, `M2A`, `M2B`, `M3`) and unchanged Vanilla reference (`V0_VANILLA_A4_REF`, `V0_NATIVE_UNMASK_REF`) lost money on pure directional net (`priceNoSlip + slSlip - fee < 0`) and carry-inclusive net after costs.** All large-sample arms tripped the permanent `15%` synchronized `15m` adverse-low MTM kill (`V0_NATIVE` `n = 41` and `M3_LOGREG_P_GE_040` `n = 48` stayed unkilled only because they fired `< 50` times, losing `-$53.06` / `-$23.20` and `-$61.74` / `-$31.46` respectively).
2. **`M2B_PRICE_OI_ABSORP_BREAK` (`18M` stealth OI-build before breakout, zero funding-sign filter) — logged `WATCH` (relative clue only, NOT promoted):** Beat **`200/200` (`100.0%` net & `100.0%` dir)** exact same-`15m`-bar OI-verified random coins on `E1` (`net = -0.517%` vs `-0.995%`, `Δnet = +0.478%`; `dir = -0.617%` vs `-1.044%`, `Δdir = +0.426%`; `98.10%` exact-bar match; `E2`: `92.5%` net / `85.5%` dir). Still fails net edge because `pxNoSlip = -0.053%` (`E1`) / `-0.047%` (`E2`) cannot clear `0.40%` RT fees + `0.16%–0.35%` SL slippage (`k15 = true` on `2025-07-29/31`, `adjCiLong = [-2.262%, +0.115%]`).
3. **`M3_BARRIER_LOGREG_LONG` (`AUC = 0.5919`, `Brier = 0.0900`) exposed an upside-volatility/negative-funding mirage:** Train-only top-6 feature selection repeatedly picked `res72s4`, `ret4h`, `chg24`, `distEma16Pct`, `bbPct7d` (+ `oiBaseChg4h` in F1/F3, `frBps -0.10` in F2) — selecting surging, volatile, negative-funding alts that hit `+12%` before `-6%` `2.29×` as often (`23.36%` vs `10.22%` base rate) **but suffered `2.6×–4.8×` worse SL slippage (`-0.707%` on `TOP10 E2`, `-1.303%` on `p >= 0.40`, vs `-0.272%` random)** and overconfident top calibration (`[0.40, 0.50)`: `meanP = 0.439` vs `obs = 0.229`, `E2 net = -2.572%`). `TOP10 E2` lost to `200/200` exact-bar random coins (`0.0%` net / `0.0%` dir); `TOP10 E1` had `noKEq = $993.50` (`noKDirEq = $239.97`, `pDirBeatsMc = 49.0%`).
4. **`M1_REL_DISLOC_STAB_RECLAIM` (`72h` underperformers stabilizing) failed vs both random and raw dislocation:** Waiting for a green reclaim bar lost bounce carry and bought local bounce tops (`E1 dir = -0.851%` vs `C1_DISLOC_NO_STAB = -0.737%`; `E2` beaten by `99.5%` of exact-bar random coins, `pDirBeatsMc = 0.5%`).
5. **`M2A_REAL_SPOT_PERP_ACCUM` (`30d` real Binance `spotCompact` + `perp1m`, `196/329` coins) showed a weaker relative clue than Short R4 and no net edge:** `E1: -1.285%` (`Δdir = +0.102%`, `pDirBeatsMc = 72.0%`), `E2: -0.832%` (`Δdir = +0.101%`, `pDirBeatsMc = 89.0%`), both killed on `2026-12-03/04` (`$806.11` / `$822.98`). Single bearish month inside `HOLDOUT_INT`.
6. **Critical Pre-Report Bug Catch (Fixed & Re-Run Cleanly):** Initial R3 audit spotted `V0_VANILLA_A4_REF` `fund = +0.430%` vs R1/R2's `+0.275%`. Root cause: Binance vault `funding/` JSONs carry **`+3..+16 ms` timestamp jitter** vs `mega_7y/funding` `:000` timestamps (`632/1,116` entries on `1000BONKUSDT`), causing exact-ms dedupe to double-count overlapping settlements. Fixed `mergeFundingVaults` in [lib_long_lab_r3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs) to bucket timestamps to nearest minute (`Math.round(rawT / 60_000) * 60_000`), verified **`0/3,533` diffs `> 0.005%`** vs R1 `A4_SMOOTH_EQ1H` (`mean = +0.2746%`), added a regression assertion in `test_long_lab_r3.mjs`, and **re-ran all stages cleanly** (`242,897` `18M` + `13,513` `30d` jittered dupes removed, **`0` conflicts**).

---

## 2. Execution Integrity, Missingness & Trial Budget

- **Cumulative trial adjustment:** `456` prior Long/Round-3 trials (`247` Round 3 + `81` Long R1 + `90` Squeeze R1 + `38` Long R2) + `26` R3 evaluations = **`482` cumulative Long** (`z_adj = 3.88`). Adding `98` Short R1–R4 trials = **`580` global** (`z_adj = 3.93`).
- **Runtime & memory safety:** `nice -n 15`, `--max-old-space-size=640/768`, Stage 1A `10.5s` (`13,008` hrs `>= 20` coins) + Stage 1B `144.6s` (`184/184` coins, `rss = 264–307 MB`) + Continuation (Stages 2/1C/1D/4A/3) `260.9s` (peak `rss = 435 MB`, final `rss = 228 MB`, `10.8 GiB` free disk). Earlier attempts tripped RSS/heap caps before switching to disk-streamed accepted-prefix marks (`_ckpt_r3/ctrl_m3_marks.jsonl.gz`, deleted cleanly after completion).
- **Accounting invariant:** Max `|finalEq - (1000 + priceNoSlip + slSlip + fund + fee)|` across all portfolios = **`1.98e-10` USD** (`M3_LOGREG_TRAIN_TOP10.diagNoKill`). Live services (`42907`, `14595`, `44818`, `8711`) healthy at `0.0%` CPU.
- **Missingness & censor counts (zero synthetic proxies, zero fake `0` funding):**
  - `18M` (`184` coins, `eps12 = 16,276`, `epsOof = 11,749`, `fundingConflicts = 0`, `fundingJitterDeduped = 242,897`): `m2bBlockedNoOi = 8,863`, `m3BlockedNoOi = 63`, `m3BlockedNoFund = 0`, `m3BlockedNoImb = 74,062`, `m3BarrierCensored = 14,227`, `m1SetupBars = 945,578`.
  - `30d` (`329` coins, `196` w/ real `spotCompact`, `eps30 = 1,986`, `fundingConflicts = 0`, `fundingJitterDeduped = 13,513`): `spotVerifiedBars = 228,359` (`spot1mMatched = 175,802`, `spotCompactOnly = 52,557`), **`blockedNoRealSpot = 125,193` (`35.4%`)**. `M2A` funding blocks: `47` (`E2`) / `54` (`E1`) `BLOCKED_UNVERIFIED_FUNDING`; `77` / `155` `CENSORED_GAP_1M`.
- **Exact `(gi, liq, reg)` match quality:**
  - `18M`: `M1 = 98.23%` exact (`98.45%` same-hr, `92` unmatched) · `M2B = 98.10%` (`98.26%`, `65` unmatched) · `M3_T10 = 98.41%` (`98.58%`, `111` unmatched).
  - `30d` `M2A`: `52.92%` exact (`81.42%` same-hr, `446` unmatched).
- **Note on `diagNoKill` marks:** For checkpointed arms `> 0` kill-skip (`C1NOS`, etc.), `loadScalars` / `summarizeCkptPair` hydrated exact `15m` adverse-low marks strictly for `primaryKill15`, `stress2xKill15`, and `exTop10Kill15` accepted prefixes (`diagNoKill` is a diagnostic-only no-kill equity check).

---

## 3. Full Results Tables (`$1,000` Start, `$50` Slot, Max `20` Conc, `1.0x` Gross, Permanent `15%` Synced `15m` Adverse-Low Kill)

*`pxNS` = price excl. SL slip; `slSl` = SL overshoot slip; `fee` = `-0.40%` RT (`-0.80%` at `2×`); `fund` = verified exact LONG carry (pays `+`, receives `-`); `dir = pxNS + slSl + fee`; `net = dir + fund`. `adjL` = Bonferroni CI (`482` Long trials, `z = 3.88`).*

### 3.1 `M1` & `M2B` — `18M`, Primary `E1_48H_SL15_NOTP`
| Arm | `n` (`cens`) | `opp12%` | `pxNS / slSl / fund` | `dir% / net%` | `2× dir% / net%` | `ex5 dir%` | `tDir` (`adjLDir`) | `Δdir%` (`pMC%`) | `Eq15` (`dirEq`, `DD%`, `kAt`) | `ex10 Eq15` | `noKEq` (`dirEq`) | `recS% / leadV` |
|---|---:|---:|---|---|---|---|---|---|---|---:|---|---|
| `M1_REL_DISLOC_STAB_RECLAIM` | `5,894 (30)` | `10.59` | `-0.255 / -0.196 / +0.090` | **`-0.851 / -0.761`** | `-1.447 / -1.357` | `-2.524` | `-4.65 ([-2.250,-0.202])` | `+0.018 (29.5%)` | `$1,121.32` (`$1,123.65`, `15.03%`, `2025-07-30`) | `$980.98` | `-$588.78` (`-$786.11`) | `9.46% / +240m` |
| `C1_RAW_CONTRARIAN_RANK` | `4,044 (21)` | `8.28` | `-0.283 / -0.148 / +0.062` | `-0.831 / -0.769` | `-1.378 / -1.317` | `-2.331` | `-4.17 ([-2.212,-0.079])` | `+0.038 (—)` | `$1,046.06` (`$1,048.75`, `16.23%`, `2025-08-01`) | `$936.70` | `-$175.00` (`-$297.01`) | `5.09% / +150m` |
| `C1_DISLOC_NO_STAB` | `28,633 (760)` | `11.20` | `-0.102 / -0.235 / +0.160` | `-0.737 / -0.577` | `-1.372 / -1.212` | `-2.779` | `-3.68 ([-1.605,+0.043])` | `+0.132 (—)` | `$1,154.01` (`$1,148.90`, `17.26%`, `2025-07-31`) | `$1,043.76` | `-$577.91` (`-$1,051.55`) | `34.64% / +300m` |
| `C1_EXACT_TS_LIQ_REG_RAND` | `5,832 (0)` | `—` | `-0.331 / -0.138 / +0.039` | `-0.869 / -0.830` | `-1.407 / -1.368` | `-2.250` | `-4.93 ([-2.328,-0.277])` | `—` | `$1,051.25` (`$1,050.10`, `15.97%`, `2025-08-01`) | `$936.94` | `-$86.73` (`-$166.73`) | `3.78% / +45m` |
| **`M2B_PRICE_OI_ABSORP_BREAK`** | `3,720 (18)` | `11.37` | `-0.053 / -0.164 / +0.100` | **`-0.617 / -0.517`** | `-1.182 / -1.081` | `-2.310` | `-3.51 ([-2.262,+0.115])` | **`+0.426 (100%)`** | `$1,050.76` (`$1,050.97`, `18.11%`, `2025-07-31`) | `$1,007.11` | `$223.58` (`$61.39`) | `6.01% / +75m` |
| `C2B_OI_VERIF_RAND` | `3,673 (0)` | `—` | `-0.509 / -0.135 / +0.048` | `-1.044 / -0.995` | `-1.578 / -1.530` | `-2.397` | `-5.97 ([-2.680,-0.569])` | `—` | `$1,061.06` (`$1,056.28`, `15.32%`, `2025-08-27`) | `$903.98` | `$60.26` (`-$5.25`) | `2.78% / +60m` |
| `V0_VANILLA_A4_REF` | `3,532 (20)` | `15.32` | `-0.074 / -0.196 / +0.275` | `-0.670 / -0.395` | `-1.267 / -0.992` | `-2.789` | `-3.77 ([-2.716,+0.039])` | `—` | `$1,106.55` (`$1,090.15`, `19.17%`, `2025-11-19`) | `$989.26` | `$498.72` (`$119.34`) | `10.06% / 0m` |
| `V0_NATIVE_UNMASK_REF` | `41 (5)` | `4.88` | `-2.076 / -0.166 / +0.054` | `-2.642 / -2.588` | `-3.208 / -3.154` | `-3.771` | `-2.37 ([-7.176,+1.732])` | `—` | `$946.94` (`$945.83`, `5.84%`, no kill) | `$919.85` | `$946.94` (`$945.83`) | `0.04% / +45m` |

### 3.2 `M1` & `M2B` — `18M`, Secondary `E2_24H_SL8_TP16`
| Arm | `n` (`cens`) | `opp12%` | `pxNS / slSl / fund` | `dir% / net%` | `2× dir% / net%` | `ex5 dir%` | `tDir` (`adjLDir`) | `Δdir%` (`pMC%`) | `Eq15` (`DD%`, `kAt`) | `ex10 Eq15` | `noKEq` (`dirEq`) |
|---|---:|---:|---|---|---|---|---|---|---|---:|---|
| `M1_REL_DISLOC_STAB_RECLAIM` | `5,903 (21)` | `10.57` | `-0.137 / -0.356 / +0.027` | `-0.892 / -0.865` | `-1.648 / -1.621` | `-1.763` | `-8.04 ([-1.760,-0.615])` | `-0.047 (0.5%)` | `$1,063.37` (`15.39%`, `2025-07-30`) | `$940.62` | `-$1,285.37` (`-$1,362.77`) |
| `C1_RAW_CONTRARIAN_RANK` | `4,055 (10)` | `8.29` | `-0.220 / -0.283 / +0.015` | `-0.903 / -0.888` | `-1.586 / -1.571` | `-1.765` | `-7.67 ([-1.775,-0.582])` | `-0.058 (—)` | `$950.11` (`15.33%`, `2025-08-01`) | `$842.20` | `-$669.48` (`-$698.37`) |
| `C1_DISLOC_NO_STAB` | `28,698 (695)` | `11.19` | `-0.177 / -0.415 / +0.061` | `-0.991 / -0.930` | `-1.806 / -1.745` | `-1.865` | `-7.87 ([-1.372,-0.465])` | `-0.147 (—)` | `$1,068.50` (`16.74%`, `2025-07-24`) | `$984.13` | `-$5,583.57` (`-$6,011.85`) |
| `C1_EXACT_TS_LIQ_REG_RAND` | `5,832 (0)` | `—` | `-0.181 / -0.264 / +0.020` | `-0.845 / -0.825` | `-1.509 / -1.489` | `-1.692` | `-6.99 ([-1.718,-0.492])` | `—` | `$982.30` (`16.63%`, `2025-08-01`) | `$903.89` | `-$212.53` (`-$254.70`) |
| `M2B_PRICE_OI_ABSORP_BREAK` | `3,732 (6)` | `11.33` | `-0.047 / -0.348 / +0.031` | `-0.795 / -0.764` | `-1.543 / -1.512` | `-1.660` | `-6.72 ([-1.946,-0.522])` | `+0.057 (85.5%)` | `$993.80` (`15.34%`, `2025-07-29`) | `$919.31` | `-$341.86` (`-$398.36`) |
| `C2B_OI_VERIF_RAND` | `3,673 (0)` | `—` | `-0.196 / -0.256 / +0.011` | `-0.852 / -0.841` | `-1.508 / -1.497` | `-1.693` | `-7.34 ([-1.930,-0.595])` | `—` | `$948.80` (`15.05%`, `2025-08-01`) | `$897.43` | `$93.40` (`$72.13`) |
| `V0_VANILLA_A4_REF` | `3,548 (4)` | `15.30` | `+0.192 / -0.409 / +0.071` | `-0.617 / -0.546` | `-1.425 / -1.355` | `-1.473` | `-6.35 ([-2.128,-0.513])` | `—` | `$967.00` (`15.66%`, `2025-11-20`) | `$891.13` | `$71.79` (`-$46.55`) |
| `V0_NATIVE_UNMASK_REF` | `41 (5)` | `4.88` | `-0.493 / -0.269 / +0.030` | `-1.162 / -1.131` | `-1.831 / -1.801` | `-1.998` | `-1.31 ([-4.727,+2.342])` | `—` | `$976.80` (`3.05%`, no kill) | `$948.01` | `$976.80` (`$976.18`) |

- **`M2B` chronological split stability (`E1`):** `TRAIN (2,177): net -0.753% (dir -0.864%)` → `DEV (694): -0.432% (-0.519%)` → `HOLDOUT_INT (813): +0.028% (dir -0.051%, fund +0.080%)`.

### 3.3 `M3_BARRIER_LOGREG_LONG` — Purged 3-Fold Expanding Walk-Forward (`61,850` OOF, `baseRate = 0.1022`)
- **OOF calibration:** `AUC = 0.5919`, `Brier = 0.0900`, `logLoss = 0.3239`.
  - `[0.00,0.25)`: `n = 61,290` (`meanP = 0.104`, `obs = 0.100`)
  - `[0.25,0.35)`: `n = 449` (`meanP = 0.287`, `obs = 0.339`)
  - `[0.35,0.40)`: `n = 63` (`meanP = 0.374`, `obs = 0.286`)
  - `[0.40,0.50)`: `n = 48` (`meanP = 0.439`, `obs = 0.229`) — **sharply overconfident right at trade threshold!**
- **Folds:** `F1` (`tr 26,833 → te 15,475`, `cut 0.1236`, `AUC 0.5954`, `res72s4 +0.1623, ret4h +0.1009, chg24 +0.0725, distEma16 +0.0611, bbPct7d +0.0406, oiBaseChg4h +0.0379`) · `F2` (`42,743 → 18,586`, `cut 0.1288`, `AUC 0.6142`, `frBps -0.1006` replaced `oiBaseChg4h`) · `F3` (`61,686 → 27,789`, `cut 0.1344`, `AUC 0.5761`, `res72s4 +0.2312, ret4h +0.1065, chg24 +0.0662, distEma16 +0.0612, bbPct7d +0.0528, oiBaseChg4h +0.0530`).

| Exit / Arm | `n` | `opp12%` | `pxNS / slSl / fund` | `dir% / net%` | `2× dir% / net%` | `ex5 dir%` | `tDir` (`adjLDir`) | `Δdir%` (`pMC%`) | `Eq15` (`DD%`, `kAt`) | `ex10 Eq15` | `noKEq` (`dirEq`) | `recS% / leadV` |
|---|---:|---:|---|---|---|---|---|---|---|---:|---|---|
| `E2` `M3_LOGREG_P_GE_040` | `48` | `22.92` | `-1.000 / -1.303 / +0.131` | `-2.703 / -2.572` | `-4.407 / -4.276` | `-3.924` | `-1.84 ([-9.826,+3.496])` | `-1.911 (—)` | `$938.26` (`8.01%`, no kill) | `$870.70` | `$938.26` (`$935.12`) | `0.40% / -202.5m` |
| `E2` `M3_LOGREG_TRAIN_TOP10` | `7,843` | `23.36` | `+0.006 / -0.707 / +0.115` | `-1.101 / -0.986` | `-2.207 / -2.092` | `-1.981` | `-7.82 ([-1.980,-0.667])` | `-0.308 (0.0%)` | `$860.88` (`15.74%`, `2025-12-15`) | `$855.22` | `-$1,635.13` (`-$2,010.40`) | `33.11% / -75m` |
| `E2` `C3_SIMPLE_RULE_BASE` | `7,306` | `10.21` | `-0.191 / -0.290 / +0.021` | `-0.881 / -0.859` | `-1.571 / -1.550` | `-1.750` | `-8.03 ([-1.938,-0.676])` | `-0.089 (—)` | `$872.77` (`15.26%`, `2025-12-15`) | `$858.26` | `-$1,237.88` (`-$1,303.40`) | `13.90% / +45m` |
| `E2` `C3_EXACT_TS_LIQ_REG_RAND` | `7,732` | `—` | `-0.120 / -0.272 / +0.023` | `-0.792 / -0.769` | `-1.464 / -1.441` | `-1.656` | `-6.39 ([-1.650,-0.404])` | `—` | `$857.89` (`15.44%`, `2025-12-17`) | `$837.20` | `-$400.10` (`-$456.55`) | `7.13% / -30m` |
| `E2` `C3_ALL_CANDIDATES` | `61,850` | `10.22` | `-0.105 / -0.345 / +0.043` | `-0.850 / -0.807` | `-1.596 / -1.552` | `-1.716` | `-6.49 ([-1.296,-0.327])` | `—` | *(scalars only)* | `—` | `—` | `—` |
| `E1` `M3_LOGREG_P_GE_040` | `48` | `22.92` | `-1.740 / -1.240 / +0.896` | `-3.379 / -2.483` | `-5.019 / -4.123` | `-9.669` | `-0.29 ([-20.549,+17.710])` | `-2.344 (—)` | `$968.54` (`14.92%`, no kill) | `$852.72` | `$968.54` (`$953.10`) | `0.40% / -202.5m` |
| `E1` `M3_LOGREG_TRAIN_TOP10` | `7,843` | `23.36` | `-0.209 / -0.448 / +0.401` | `-1.056 / -0.655` | `-1.904 / -1.503` | `-4.313` | `-3.21 ([-2.599,+0.247])` | `-0.021 (49.0%)` | `$865.14` (`15.61%`, `2025-12-11`) | `$843.35` | `$993.50` (`$239.97`) | `33.11% / -75m` |
| `E1` `C3_SIMPLE_RULE_BASE` | `7,306` | `10.21` | `-0.497 / -0.149 / +0.089` | `-1.045 / -0.956` | `-1.594 / -1.505` | `-2.745` | `-3.75 ([-2.804,+0.046])` | `-0.010 (—)` | `$873.07` (`18.70%`, `2025-12-17`) | `$849.03` | `-$455.42` (`-$620.11`) | `13.90% / +45m` |
| `E1` `C3_EXACT_TS_LIQ_REG_RAND` | `7,732` | `—` | `-0.481 / -0.154 / +0.054` | `-1.035 / -0.981` | `-1.589 / -1.535` | `-2.557` | `-4.35 ([-2.282,-0.130])` | `—` | `$863.02` (`16.73%`, `2025-12-14`) | `$862.50` | `-$320.97` (`-$461.56`) | `6.84% / -75m` |

### 3.4 `M2A_REAL_SPOT_PERP_ACCUM` — `30d` Real `spotCompact` + `perp1m` (`2026-11-26 → 12-26`, Inside `HOLDOUT_INT`)
| Exit / Arm | `n` (`cens`) | `opp12%` | `pxNS / slSl / fund` | `dir% / net%` | `2× dir% / net%` | `ex5 dir%` | `tDir` (`adjLDir`) | `Δdir%` (`pMC%`) | `Eq15` (`DD%`, `kAt`) | `ex10 Eq15` | `noKEq` (`dirEq`) | `recS% / leadV` |
|---|---:|---:|---|---|---|---|---|---|---|---:|---|---|
| `E1` `M2A_REAL_SPOT_PERP_ACCUM` | `2,191 (209)` | `10.04` | `-0.853 / -0.245 / +0.214` | `-1.498 / -1.285` | `-2.144 / -1.930` | `-2.709` | `-1.86 ([-6.568,+2.319])` | `+0.102 (72.0%)` | `$806.11` (`25.50%`, `2026-12-04`) | `$827.99` | `$816.01` (`$774.51`) | `22.10% / +105m` |
| `E1` `C2A_SPOT_VERIF_RAND` | `1,954 (0)` | `—` | `-0.965 / -0.236 / +0.240` | `-1.600 / -1.360` | `-2.236 / -1.996` | `-2.776` | `-1.64 ([-6.020,+2.440])` | `—` | `$785.55` (`22.58%`, `2026-12-03`) | `$827.07` | `$687.67` (`$653.88`) | `12.08% / -45m` |
| `E2` `M2A_REAL_SPOT_PERP_ACCUM` | `2,276 (124)` | `9.84` | `-0.171 / -0.346 / +0.085` | `-0.917 / -0.832` | `-1.663 / -1.578` | `-1.788` | `-1.81 ([-3.286,+1.192])` | `+0.101 (89.0%)` | `$822.98` (`18.76%`, `2026-12-03`) | `$810.37` | `$560.41` (`$523.80`) | `22.66% / +135m` |
| `E2` `C2A_SPOT_VERIF_RAND` | `1,954 (0)` | `—` | `-0.238 / -0.379 / +0.101` | `-1.018 / -0.917` | `-1.797 / -1.696` | `-1.891` | `-2.00 ([-3.546,+1.132])` | `—` | `$865.79` (`16.14%`, `2026-12-03`) | `$824.51` | `$669.09` (`$628.40`) | `11.83% / +30m` |

---

## 4. Genuinely Novel Next Directions (For Owner Review — NOT Auto-Launched)

1. **Cost-aware regression target (not binary barrier classification):** Across `Long R1–R3`, aggressive taker-entry longs (`0.40%` RT + `0.16%–0.71%` SL overshoot) face a `~0.6%–1.1%` hurdle *before* price alpha. Rather than predicting `+12%/-6%` hits (which selects SL-slippage rockets), any future ML model should predict **continuous realized net return after modeled SL slippage**, or **maker/limit pullback entry fills** that lower RT fee + adverse selection — verified strictly with queue/fill realism!
2. **Test `M2B` (quiet OI absorption) & Short R4 `M2A` (real spot/perp divergence) *prospectively* on fresh `v2.2` multi-venue tape:** Those two microstructure signals are the only mechanisms across all Long (`R1–R3`) and Short (`R1–R4`) labs that beat `97%–100%` of exact-time random coins on pure relative price. Do **not** keep mining Binance OHLC histories; wait for `>= 100` clean prospective `v2.2` episodes with real resting OB + spot/perp CVD + true multi-venue execution costs.
3. **Market-neutral / cross-sectional pair legs (long `M2B` absorption vs short `C2B`/crowded cohort):** Because `M2B` beat `C2B_OI_VERIF_RAND` by **`+0.426%` dir / `+0.478%` net (`100%` MC!)** while naked alt beta dragged both legs negative (`-0.5%` to `-1.0%`), a **beta-neutral long/short spread** removes the systematic alt-bleed drag — though it must clear `2×` leg fees (`0.80%` RT) unless executed passively.

---

## 5. Artifacts & Reproducible Scripts

- [PREREG_LONG_LAB_R3.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/PREREG_LONG_LAB_R3.md) · [PREREG_LONG_LAB_R3.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/PREREG_LONG_LAB_R3.json)
- [lib_long_lab_r3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/lib_long_lab_r3.mjs) · [test_long_lab_r3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/test_long_lab_r3.mjs) (`8/8 PASS`)
- [run_long_lab_r3.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/run_long_lab_r3.mjs) (`--headroom-verified --stage1b-only`) · [run_long_lab_r3_from_ckpt.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/run_long_lab_r3_from_ckpt.mjs)
- [long_r3_18m.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/results/long_r3_18m.json) · [long_r3_30d_spot.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/results/long_r3_30d_spot.json) · [r3_status.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/results/r3_status.json) · [trial_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/trial_registry.jsonl)
- [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/protected_hashes_before.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r3/protected_hashes_after.json) (`23/23` matched)
