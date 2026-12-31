# Short Lab R1 — Pre-08:28 Audit & Isolated Hypothesis Report

- **Generated:** `2026-12-29`
- **Hard temporal cutoff:** `< 2026-12-29T12:28:00.000Z` (`08:28 AST`, epoch `1798547280000`). **Zero** fresh `v4_3` live-trial tape or outcomes were read.
- **Isolation:** ALL new scripts, pre-reg, results, and tests live solely under `research/vanilla_timing_lab/short_lab_r1/`. Zero changes to `src/`, live wallets, `v4_3` (`C1`/`C2`/`S1`), `leaderboard/`, `leaderboard_v2/`, or running daemons (`PID 12883`, `PID 14595`, `PID 8711`). Zero network calls, zero new daemon, zero API keys.
- **Verdict:** **NO PASS / NO PROMOTION.** Every non-tiny short arm lost money after realistic costs (`0.40%` RT + `2.0%` SL overshoot + real funding), tripped the permanent `15%` MTM drawdown kill across almost all exit models, failed `HOLDOUT_INT` (`Dec 21–26`), and failed `top-5%` trade removal.

---

## 1. Phase 1 Real Audit — Pre-08:28 AST Live `STRONG_SHORT` (& `FLIP_SHORT`)

Source: `sl1_01_audit_live_shorts.mjs` → `results/sl1_01_audit.json` (`10.43s`, `11,080` scan cycles, `32` post-08:28 cycles skipped without inspection, `190,543` rows, span `2026-12-27T04:02:28Z → 2026-12-29T12:27:14Z`).

### 1.1 Data Provenance & Venue Mix (`190,543` rows)
| Venue | Rows | Share | Key Missingness / Contamination | Count % |
|---|---:|---:|---|---:|
| `MEXC` | `151,601` | `79.6%` | `topTraderLongShortRatio === 1` (dead `+20` bonus!) | **`87.62%`** |
| `GATE` | `19,159` | `10.1%` | `noOrderBook` | **`31.03%`** |
| `OKX` | `15,325` | `8.0%` | `noSpotData` | **`25.02%`** |
| `BINANCE` | `4,436` | `2.3%` | `perpSpotBasisPct === 0` | `11.67%` |
| `HYPERLIQUID` | `21` | `0.0%` | `equityLike` stock perps (e.g. `ZHIPUSTOCK`, `NVD`, `MUU`, `SNXX`) | **`4.72%`** |
| `BITGET` | `1` | `0.0%` | `fr === 0` / `noOiData` / `candles < 48` | `4.09% / 0.01% / 0.34%` |

Re-evaluation parity (`evaluateToken` on `38,059` 1-in-5 sampled rows vs stored `liveEval`): **`99.93%` exact state**, **`87.96%` exact state + score** (median diff `0`, p05/p95 `±3pt`).

### 1.2 Exact Native `STRONG_SHORT` Waterfall (`src/engine/stateMachine.js:93–284`)
Weights (`!hasOnChainData`): Derivatives `30%`, OrderFlow `30%`, Liquidity/Structure `30%`, OnChain `0%`, Context `10%`.
In the unbiased 1-in-5 sample (`38,059` rows):

| Cumulative Gate | Passing Rows | % of Sample | Near-Miss (Only Gate Missing) |
|---|---:|---:|---:|
| All rows | `38,059` | `100.0%` | — |
| `!shortVetoed` (`VETO_SQUEEZE_TRAP`: `1,448`; `VETO_FUNDING_CLOCK`: `453`) | `36,336` | `95.5%` | `0` |
| `+ belowVwap` | `21,914` | `57.6%` | `22` |
| `+ (inAirPocket \|\| bosBearish)` | `7,535` | `19.8%` | `4` |
| `+ spotCvdSlope <= -6` | **`4,164`** | **`10.9%`** | `1` |
| **`+ shortScore >= 75`** | **`17`** | **`0.04%`** | **`4,147` (`99.3%`!)** |

- **Last gate turning true on live `STRONG_SHORT` transitions (`n=35`):** `condScore75 = 15`, `MULTIPLE_SIMULTANEOUS = 5`, `condAirOrBos = 2`, `UNKNOWN = 13`, `condSpotCvd = 0`, `condBelowVwap = 0`.
- **Why it happens:** `shortScore` starts at `42` (`40/40/40/50`), and `topTrader === 1` (`87.6%`) + `noOrderBook` (`31.0%`) strip `+20` from `derivBear` and `+10` from `flowBear`. Reaching `75` requires a late stacked binary jackpot.

### 1.3 Live Pre-08:28 Paper Short Reconciliation & Cross-Venue Audit
| Cohort | n | WR | Logged Avg (0.12% RT) | Logged PF | Stress Avg (0.40% RT + 2% SL) | Stress PF | Ex-Worst-1 Avg | SL≤15% Cap Ablation* | Matched Pre-Entry ≤120s |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `STRONG_SHORT` (all) | `14` | `57.14%` | `-0.695%` | `0.82` | `-1.404%` | `0.68` | `+1.970%` | `+0.749%` (`PF 1.32`) | `13/14` (`11` stored, `10` re-eval)** |
| `STRONG_SHORT` (ex-equity) | `12` | `58.33%` | `-1.079%` | `0.76` | `-1.859%` | `0.63` | `+2.036%` | `+0.606%` (`PF 1.22`) | — |
| `FLIP_SHORT` (all) | `12` | `58.33%` | `+0.480%` | `1.29` | `-0.467%` | `0.81` | `+1.030%` | `+0.480%` (`PF 1.29`) | `11/12` (`11` stored, `11` re-eval)** |

\*Risk-sizing ablation only, NOT signal alpha.
\*\*The 2 unmatched trades (`我踏马来了USDT-1798339562066` & `SKYAIUSDT-1798326147818`) both entered **before** `live_tape` began (`2026-12-27T04:02Z`). So **100% (`13/13` SS, `11/11` FS)** inside the tape window matched.

**Critical autopsies:**
- **Uncapped SL squeeze wreck:** `MAGMAUSDT-1798482058379` (`MEXC`, `chg24 = +15.71%`, `obi = +7.7%`, `ATR ~ 12.6%`): `2.8 * ATR` in `stateMachine.js:385` set **`SL = +35.22%`** → `-35.341%` single loss (fixed afterward in `paperLogger.js` via `WALLET_A_SL_CAP_FRAC = 0.15`).
- **Pump-fading vs breakdown on live tape:** Among `17` unique live `STRONG_SHORT` calls (@ 2h CD), `chg24 >= +15%` (`n=4`, `obs4h=2`) averaged **`-23.401%`** at 4h (`WR 0%`, `50%` squeezed `>= +5%`); `chg24 < -5%` (`n=11`, `obs4h=5`) averaged **`+6.216%`** (`WR 80%`) — tiny `n` and `58.8%` 4h censoring due to top-18 dropout!
- **Cross-venue exit contamination (`r4d_strict_cross_venue_audit.json`):** `ZHIPUSTOCKUSDT-1798422075815` (`MEXC`, `FLIP_SHORT`) logged `TP2_HIT +2.663%` via Binance sync even though Binance returned `HTTP_400` and strict `MEXC` bars hit **`HARD_SL`** (`56.896`). `ZILUSDT-1798428833798` (`MEXC`, `STRONG_SHORT`) logged `HARD_SL -3.412%` while `bnFirstReason=BE_STOP` (ambiguous boundary). All `6` `GATE` and `1` `OKX` short trades had incomplete venue bar coverage from this host.
- **Timing vs objective clean `-5%` drops (`59` episodes, measurement-only):** Live `STRONG_SHORT` (`17` unique) captured **`8/59` (`13.56%` recall)** with **`63.74m` median lag** (p75 `86.65m`), **`5.95%` median move already gone**, `47.06%` precision, and **`4/17` (`23.53%`)** overlapped `+5%` upside squeezes.

### 1.4 Anti-Duplication Check (Round 3's 25 Failed Proxy Arms)
All 25 arms in `v2_1/results/r3_01_short_summary.json` (Binance 18M archive, `48h` hold, `15%` SL, no `spot1m`, `OI >= 0/+3%`) lost **`-0.515%` to `-4.967%`** with **`kill15 = true`** (`R3_CTRL_A15_SS`: `n=251, WR=31.47%, -4.953%, dPF=0.49, 4/18 posM`; `R3_CTRL_RAND_ELIG_S`: `-0.624%`). Short Lab R1 tested **genuinely different mechanisms**: non-pump breakdown (`chg24 < 10–12%`), real `spot1m + perp1m` taker-buy acceleration, `OI UNWIND (<= -1%)` instead of build, `8h` ATR/capped-SL and `6%/9%` fixed tactical exits, and continuous scoring without dead `topTrader=1`.

---

## 2. Phase 2 Evaluation Results (`PREREG_SHORT_LAB_R1`, Locked Before Run)

### 2.1 Dataset B — Contiguous `1m` OHLC (`329` coins, `133` w/ OI, `2026-11-26 → 2026-12-26`)
*Label:* **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**. `908,698` 15m bars (`spot1m` on `21.87%`), `77,113` eligible coin-hours, **`4,460` clean `-5%` episodes** (base rate **`5.78` per 100 coin-hours**). `TRAIN`: Nov 27–Dec 11 | `PURGE`: Dec 11–13 | `DEV`: Dec 13–19 | `PURGE`: Dec 19–21 | `HOLDOUT_INT`: Dec 21–26. `H4` TRAIN-frozen key: **`H4_CONT_GE_3.0`** (`TRAIN avg -0.293%`). Portfolio: `\$1,000`, `5%` slot, `20` max conc, `1x` gross, permanent unreset `15%` MTM kill.

#### Primary Tactical Short Exit: `EXIT_SHORT_8H_FIXED` (`8h` hold, `SL 6%`, `TP 9%`, `0` censors, `0` unverified funding)
| Arm | n | WR% | Base Avg% | fAvg% | pPF | \$Eq | DD% | K15 | Top5% Rem | Holdout% | 2× Stress Avg% | Rec% | LagM | Gone% |
|---|---:|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---:|
| `CTRL_VANILLA_SS` | `17` | `35.3` | `-2.475` | `0.003` | `0.55` | `979.01` | `2.94` | `false` | `-3.169` | `-8.515` | `-4.247` | `0.25` | `120.0` | `7.40` |
| `CTRL_VANILLA_SS_NOPUMP` | `7` | `28.6` | `-3.623` | `0.006` | `0.40` | `987.32` | `1.41` | `false` | `-5.666` | `-8.515` | `-5.537` | `0.13` | `112.5` | `5.88` |
| `BASE_SIMPLE_RED_BREAK` | `4,034` | `47.1` | `-0.568` | `0.006` | `0.74` | `914.86` | `16.47` | **`true`** | `-1.052` | `-1.212` | `-1.351` | `35.45` | `165.0` | `3.97` |
| **`BASE_RAND_ELIG_S`** | **`338`** | **`52.4`** | **`-0.389`** | `-0.008` | **`0.81`** | `933.13` | `9.32` | `false` | `-0.865` | `-0.512` | **`-1.191`** | `1.66` | `127.5` | `2.34` |
| `H1_WEAK_FAIL_TAKER` | `4,166` | `48.1` | `-0.475` | `0.003` | `0.77` | `912.62` | `15.02` | **`true`** | `-0.954` | `-1.005` | `-1.223` | `32.17` | `150.0` | `3.75` |
| `H2_LH_SWEEP_RECLAIM_FAIL` | `3,777` | `47.7` | `-0.606` | `0.004` | `0.70` | `851.94` | `16.14` | **`true`** | `-1.091` | `-0.695` | `-1.332` | `23.77` | `105.0` | `2.93` |
| `H3_OI_UNWIND_VS_CROWDING` | `1,253` | `44.5` | `-0.809` | `0.011` | `0.66` | `910.83` | `15.33` | **`true`** | `-1.308` | `-1.514` | `-1.644` | `9.96` | `180.0` | `4.23` |
| `H4_CONT_GE_3.0` (frozen) | `4,447` | `46.8` | `-0.659` | `-0.005` | `0.73` | `899.64` | `16.51` | **`true`** | `-1.148` | `-0.974` | `-1.504` | `38.61` | `165.0` | `4.30` |

#### Live-Parity Exit: `EXIT_WALLET_A_CAP15` (`8h`, ATR/struct SL cap `15%`, TP1 `1.5×ATR` BE, TP2 `3.2×ATR`, `0` censors, `0` unvF)
- **Every non-tiny arm performed worse** (`BASE_RAND_ELIG_S`: `-0.910%`, `pPF 0.52`, `k15=true`; `H1`: `-1.014%`, `pPF 0.44`; `H2`: `-1.212%`, `pPF 0.36`; `H3`: `-1.198%`, `pPF 0.41`; `H4_CONT_GE_3.0`: `-1.148%`, `pPF 0.46`; all `2× stress` `-2.15%` to `-2.46%`).
- `CTRL_VANILLA_SS_NOPUMP` (`n=7` only — too tiny to trust!) showed `+1.587%` base, `-0.198%` 2× stress, `-7.353%` top-5% removed, and `-9.802%` on `HOLDOUT_INT`.

#### R3 Apples-to-Apples Exit: `EXIT_R3_48H_SL15` (`48h`, `SL 15%`, no TP; `~5%` censored, `~30%` unverified funding)
- **Macro regime flip dominates every arm:** `TRAIN` (Nov 27–Dec 11) was `+1.1%` to `+1.5%` even for **`BASE_RAND_ELIG_S` (`+1.130%`)**, while `DEV` (Dec 13–19) was `-2.8%` to `-4.2%` and `HOLDOUT_INT` (Dec 21–26) was `-2.4%` to `-4.4%`!
- Even `H4_CONT_GE_3.0` (`base -0.287%`, `eq $1,013.15` before kill stopped entries) hit **`k15=true`**, fell to **`-2.018%`** ex-top-5%, **`-1.176%`** under 2× stress, **`-2.903%`** on `HOLDOUT_INT`, and **`$953.41`** ex-top-10 coins.

### 2.2 Dataset A — Real Multi-Venue `live_tape` Pre-08:28 Timing (`59` clean `-5%`, `52` clean `+5%` squeezes)
| Arm | Unique n | Rec% | LagM | Gone% | Prec% | +5% Squeeze% | 1-to-1 Paired | LeadM vs SS | Cen4h% | Avg4h% |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|
| `CTRL_VANILLA_SS` | `17` | `13.56` | `63.74` | `5.95` | `47.06` | `23.53` | `17` | `0.00` | `58.82` | `-2.246` |
| `CTRL_VANILLA_SS_NOPUMP` | `13` | `10.17` | `74.04` | `5.08` | `46.15` | `15.38` | `13` | `0.00` | `61.54` | `+6.216` |
| `BASE_SIMPLE_RED_BREAK` | `139` | `40.68` | `65.86` | `3.41` | `17.27` | `4.32` | `11` | `+6.96` | `72.66` | `+2.688` |
| `H1_WEAK_FAIL_TAKER` | `146` | `38.98` | `114.26` | `3.09` | `15.75` | `5.48` | `10` | `+3.00` | `72.60` | `+1.850` |
| `H2_LH_SWEEP_RECLAIM_FAIL` | `66` | `28.81` | `80.68` | `4.17` | `25.76` | `15.15` | `6` | `+29.54` | `71.21` | `+1.213` |
| `H3_OI_UNWIND_VS_CROWDING` | `99` | `27.12` | `70.13` | `3.46` | `16.16` | `5.05` | `11` | `+38.99` | `72.73` | `+1.937` |
| `H4_CONT_GE_3_0` | `301` | `74.58` | `99.97` | `3.27` | `14.62` | `6.64` | `12` | `+32.99` | `68.11` | `+1.702` |

*Takeaway:* Earlier variants **do** cut `moveGone` (`5.95% → 3.09%–4.17%`), cut `+5%` squeeze overlap (`23.5% → 5.1%–6.6%` on `H1`/`H3`/`H4`), and fire `3–39m` earlier on paired episodes — **but** precision collapses (`47% → 15%–26%`), and across 30 days of contiguous `1m` data **none** achieves positive net expectancy after realistic costs.

---

## 3. Classification & Next Research Hypothesis (Rough-Diamond Rule)

- Status: **`RAW_MISS` / `WATCH` (NOT promoted, NOT permanently `KILLED` yet)** for `H1`, `H2`, `H3`, `H4` because Dataset B lacked real `OB`/`retail`/`topTrader` data (`spot1m` only `21.87%`) and we did NOT yet isolate macro-regime-gated shorts.
- **Concrete next hypothesis (Short Lab R2, only after more `v2.2` real multi-venue `20`-lvl OB + spot/perp CVD accumulates):**
  1. **Macro-regime-gated relative-weakness shorts:** ONLY short when `BTC 4h <= -2%` AND eligible breadth is flushing (no shorting during bounce regimes like `DEV`/`HOLDOUT_INT`!), ranked cross-sectionally by weakest `spotCvd` + failed reclaim, excluding stock/equity perps (`*STOCK*`, `NVD`, `MUU`, `SNXX`).
  2. **Pure timing/risk hardening on Vanilla `STRONG_SHORT` (keep frozen `S1` running untouched!):** test `SL <= 15%` (or `<= 8%`) cap + excluding `chg24 >= +15%` active pumps + excluding stock perps once prospective `v4_3` reaches `>= 100` clean closed trades.
  3. **Stop wasting cycles on unconditioned standalone altcoin short triggers** — both R3 (`25` arms, 18M) and Short Lab R1 (`8` arms, 30d contiguous `1m`) confirm unconditioned crypto-alt shorting loses `-0.4%` to `-1.2%`/trade after realistic fees + SL overshoot.

---

## 4. Reproducible Commands & Verification

```bash
# 1. Offline regression suite (10/10 PASS — cutoff, causal lookups, contiguity, SL-first, gap-open, funding, 15% kill, 1-to-1, top-5%)
node research/vanilla_timing_lab/short_lab_r1/test_short_lab_r1.mjs

# 2. Phase 1 pre-08:28 live short audit (~10s, strictly < 1798547280000)
node research/vanilla_timing_lab/short_lab_r1/sl1_01_audit_live_shorts.mjs

# 3. Phase 2 hypothesis evaluation (~54s, Dataset B 329 coins 1m + Dataset A live_tape pre-08:28)
node research/vanilla_timing_lab/short_lab_r1/sl1_02_eval_hypotheses.mjs
```

- Artifacts: `PREREG_SHORT_LAB_R1.json`, `PREREG_SHORT_LAB_R1.md`, `sl1_01_audit_live_shorts.mjs`, `sl1_02_eval_hypotheses.mjs`, `test_short_lab_r1.mjs`, `results/sl1_01_audit.json`, `results/sl1_02_eval.json`, `SHORT_LAB_R1_REPORT.md`.
- Live PIDs verified untouched: `12883` (`server.js` + `v3_5` recording-only), `14595` (`v4_3` frozen live trial), `8711` (`v2.1` forward shadow collector).
