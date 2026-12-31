# Short Lab R4 — Reversal, Real Spot/Perp & OI Flow, and Walk-Forward ML Report

- **Generated:** `2026-12-29`
- **Isolation:** Strictly additive inside `research/vanilla_timing_lab/short_lab_r4/`. **11/11** protected file SHA-256 hashes verified unchanged (`protected_hashes_before.txt` via `test_short_lab_r4.mjs`). Zero edits to `src/`, `short_lab_r1/`–`r3/`, `v4_3`, wallets, or daemons. Zero network calls; zero post-`08:28 AST Dec 29` pilot outcome reads; **no promotion, no extra paper accounts, no auto-launch of further tests**.
- **Data Label:** **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**.
- **Cumulative Trial Adjustment:** `345` prior+R4 trials (`247` Round 3/prior + `30` R1 + `39` R2 + `15` R3 + `14` R4) → Bonferroni conservative `z_adj = 3.80` reported alongside standard UTC day-blocked 95% CI.
- **Runtime & Resources:** `nice -n 15 --max-old-space-size=1024`, **`285.54s`**, peak RSS **`506 MB`** (safety abort `900 MB`). Post-run health: `main_3040=200`, `leaderboard_3043=200`, `PID 14595` & `8711` running, disk `11 GiB` free, swap `3.67 / 5.12 GiB` (`1.45 GiB` free).

---

## Plain-Language Verdict: **0/3 Mechanisms Pass — No Winner, Do Not Retune**

1. **`M1_REL_REVERSAL_72H` (relative reversal after 72h outperformance + failed retest, no active pumps):** Lost **`-0.839%`** (`E2`) and **`-0.858%`** (`E3`), tripped the `15%` kill, and lost to matched random same-time liquidity/regime coins (`E2 pBeatsMc = 3.0%`, `E3 pBeatsMc = 0.0%`). Slightly ahead of raw contrarian rank (`-0.875% / -0.973%`), yet **all three reversal variants lost significantly**. Lead time vs Vanilla proxy was `+150m` earlier, just negative expectancy.
2. **`M2B_OI_ABSORP_EXHAUST` (18M verified `oi1h` hollow-top absorption):** Lost **`-0.834%`** (`E2`) and **`-0.659%`** (`E3`), tripped the `15%` kill, and lost to `200/200` matched OI-available random coins (`pBeatsMc = 0.0%` on both exits).
3. **`M2A_REAL_SPOT_PERP_DIV` (30d strictly real `spot1m` + `perp1m` divergence; `50.25%` = `176,898` bars honestly `BLOCKED_NO_REAL_SPOT`):**
   - `E2`: **`-0.530%`** (`pBeatsMc = 50.5%`, coin flip vs random `-0.500%`, `k15=true`).
   - `E3`: **`-0.364%`** (`s2x = -1.129%`, `top5 = -1.687%`, `k15=true`, `adjCI [-5.92%, +5.19%]`), **yet beat `97.0%` of matched spot-verified random coins** (`α = +0.300%` vs `-0.664%`, `ex10 = $1,027.88` vs `$969.29`, `recall = 4.55%` vs `1.68%`). **Still fails net expectancy & kill15** (and `189/736` trades had unverified funding; `30d` only, `2` months inside `HOLDOUT_INT`). Logged **`WATCH` (only real microstructure clue in R1–R4!)** — NOT promoted.
4. **`M3_CALIB_DIST_LOGREG` (3-fold purged expanding walk-forward L2 logistic regression, `20,748` OOF predictions):**
   - **Zero predictive power:** OOF **`AUC = 0.506`**, **`Brier = 0.249`** (`0.5² = 0.250`), **`logLoss = 0.692`** (`ln(2) = 0.693`). Weights flipped sign across folds (`res72s4`: `+0.033 → -0.034 → -0.075`).
   - `M3_LOGREG_TRAIN_TOP15` (`n=3,029`): **`-1.280%`** (`pBeatsMc = 0.0%` vs random `-0.801%`, worse than simple rule `-0.883%` and unfiltered dislocations `-0.998%`).
   - `M3_LOGREG_P_GE_055` (`n=54`, `0.26%` tail): `+0.316%` base, **`-0.924%` 2× stress**, **`-0.594%` top-5% removed**, **`\$936.14` ex-top-10**, `adjCI [-5.51%, +6.15%]` — tiny-tail noise inside a `0.506` AUC model.

---

## 1. Missingness, Match Quality & Trial Calibration

- **18M missing-input blocks (never proxied):** `m2bBlockedNoOi = 5`, `m3BlockedNoOi = 7`, `m3BlockedNoFund = 0`, `m3BlockedNoImb = 9,450`.
- **30d real `spot1m` blocks (never proxied):** `spotVerifiedBars = 175,162`, **`blockedNoRealSpot = 176,898` (`50.25%`)**. Note `M2A` unverified funding: `170/759` (`E2`), `189/736` (`E3`).
- **Matched-control quality (`(ts, liqTier, btc4hReg)`):** 18M `M1` `30.2%` exact bar / `97.9%` same-hour; `M2B` `26.9%` / `93.7%`; `M3` `94.4%`–`96.6%` same-hour; `30d` `M2A` `23.7%` exact / `58.1%` same-hour.
- **M3 OOF calibration (`n=20,748`, base pos rate `0.483`):** `0.00..0.35`: `n=9` (`p=0.337, y=0.111`) | `0.35..0.45`: `n=877` (`0.426 / 0.363`) | `0.45..0.50`: `n=17,225` (`0.484 / 0.493`) | `0.50..0.55`: `n=2,583` (`0.509 / 0.456`) | `0.55..1.00`: `n=54` (`0.563 / 0.519`).
- **M3 folds:** `F1` (`9,073 → 4,692`, `AUC 0.469`) | `F2` (`13,883 → 6,295`, `AUC 0.535`) | `F3` (`20,178 → 9,761`, `AUC 0.515`).

---

## 2. Full Results Tables (`\$1,000`, `5%` Slot, `20` Max Conc, `1.0x` Gross, Permanent `15%` Kill)

### `M1` & `M2B` — `18M`, `E2_24H_SL8_TP16`
| Arm | n | Cen | WR% | Net% | 2× Stress% | pPF | Trial-Adj CI | α vs Ctrl | pMC% | Top5% Rem | \$Eq | DD% | K15 | Ex10 \$Eq | Rec% | LeadV |
|---|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| `M1_REL_REVERSAL_72H` | `1,120` | `1` | `49.0` | `-0.839` | `-1.772` | `0.74` | `[-1.76, +0.09]` | `-0.449` | `3.0%` | `-1.681` | `847.33` | `15.28` | `true` | `847.64` | `0.68` | `+150m` |
| `C1_RAW_CONTRARIAN_RANK` | `1,103` | `1` | `48.1` | `-0.875` | `-1.820` | `0.73` | `[-1.74, -0.01]` | `-0.485` | — | `-1.735` | `851.70` | `15.12` | `true` | `850.51` | `0.69` | `+150m` |
| `C1_REVERSAL_NO_CONFIRM` | `24,701` | `51` | `47.5` | `-0.904` | `-1.869` | `0.73` | `[-1.37, -0.44]` | `-0.514` | — | `-1.774` | `811.87` | `18.81` | `true` | `821.08` | `24.42` | `-75m` |
| `C1_MATCHED_LIQ_REG_RAND` | `1,043` | `78` | `52.0` | `-0.390` | `-1.192` | `0.85` | `[-1.29, +0.51]` | — | — | `-1.178` | `850.37` | `15.34` | `true` | `859.83` | `0.49` | `0m` |
| `M2B_OI_ABSORP_EXHAUST` | `441` | `1` | `51.7` | `-0.834` | `-1.881` | `0.77` | `[-2.28, +0.61]` | `-0.564` | `0.0%` | `-1.729` | `847.19` | `15.28` | `true` | `845.84` | `0.66` | `—` |
| `C2B_OI_AVAIL_RAND` | `414` | `28` | `52.2` | `-0.270` | `-1.046` | `0.90` | `[-1.66, +1.12]` | — | — | `-1.059` | `942.61` | `13.04` | `false` | `849.66` | `0.25` | `—` |
| `C4_VANILLA_SS_PROXY` | `59` | `0` | `37.3` | `-1.784` | `-3.429` | `0.71` | `[-7.35, +3.78]` | — | — | `-2.745` | `947.81` | `7.79` | `false` | `906.60` | `0.13` | `0m` |

### `M1` & `M2B` — `18M`, `E3_48H_SL15_NOTP`
| Arm | n | WR% | Net% | 2× Stress% | pPF | Trial-Adj CI | α vs Ctrl | pMC% | Top5% Rem | \$Eq | K15 | Ex10 \$Eq |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---:|
| `M1_REL_REVERSAL_72H` | `1,118` | `50.2` | `-0.858` | `-1.672` | `0.80` | `[-2.27, +0.55]` | `-0.798` | `0.0%` | `-2.128` | `853.26` | `true` | `855.83` |
| `C1_RAW_CONTRARIAN_RANK` | `1,102` | `50.0` | `-0.973` | `-1.790` | `0.78` | `[-2.42, +0.48]` | `-0.913` | — | `-2.243` | `850.09` | `true` | `856.91` |
| `C1_REVERSAL_NO_CONFIRM` | `24,631` | `51.0` | `-0.844` | `-1.675` | `0.81` | `[-1.58, -0.11]` | `-0.784` | — | `-2.130` | `772.88` | `true` | `790.50` |
| `M2B_OI_ABSORP_EXHAUST` | `441` | `53.7` | `-0.659` | `-1.612` | `0.87` | `[-3.52, +2.20]` | `-0.721` | `0.0%` | `-1.950` | `925.92` | `true` | `842.78` |
| `C4_VANILLA_SS_PROXY` | `59` | `32.2` | `-6.186` | `-8.106` | `0.47` | `[-15.59, +3.22]` | — | — | `-9.330` | `891.68` | `true` | `850.98` |

### `M2A` — Strictly Real `spot1m` + `perp1m` Flow Divergence (`30d`, `2026-11-26 → 12-26`)
| Exit / Arm | n | UnvF | WR% | Net% | 2× Stress% | pPF | Trial-Adj CI | α vs Ctrl | pMC% | Top5% Rem | \$Eq | K15 | Ex10 \$Eq | Rec% |
|---|---:|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---:|
| `E2` `M2A_REAL_SPOT_PERP_DIV` | `759` | `170` | `48.6` | `-0.530` | `-1.419` | `0.83` | `[-3.23, +2.17]` | `-0.030` | `50.5%` | `-1.380` | `972.79` | `true` | `942.64` | `4.66` |
| `E2` `C2A_SPOT_AVAIL_RAND` | `613` | `162` | `46.2` | `-0.500` | `-1.404` | `0.85` | `[-4.29, +3.29]` | — | — | `-1.358` | `971.00` | `true` | `893.67` | `1.57` |
| **`E3` `M2A_REAL_SPOT_PERP_DIV`** | `736` | `189` | `48.5` | `-0.364` | `-1.129` | `0.92` | `[-5.92, +5.19]` | `+0.300` | **`97.0%`** | `-1.687` | `1,061.63` | `true` | `1,027.88` | `4.55` |
| `E3` `C2A_SPOT_AVAIL_RAND` | `593` | `194` | `48.9` | `-0.664` | `-1.425` | `0.86` | `[-6.64, +5.32]` | — | — | `-2.003` | `1,041.67` | `true` | `969.29` | `1.68` |

### `M3` — Purged 3-Fold Walk-Forward L2 LogReg (`18M`, `E2_24H_SL8_TP16`)
| Arm | n | WR% | Net% | 2× Stress% | pPF | Trial-Adj CI | α vs Ctrl | pMC% | Top5% Rem | \$Eq | DD% | K15 | Ex10 \$Eq | Rec% | LeadV |
|---|---:|---:|---:|---:|---:|---|---:|---:|---:|---:|---:|---|---:|---:|---:|
| `M3_LOGREG_P_GE_055` | `54` | `51.9` | `+0.316` | `-0.924` | `1.07` | `[-5.51, +6.15]` | `+2.774` | `100%` | `-0.594` | `1,017.85` | `2.99` | `false` | `936.14` | `0.06` | `—` |
| `M3_LOGREG_TRAIN_TOP15` | `3,029` | `46.4` | `-1.280` | `-2.416` | `0.69` | `[-2.10, -0.46]` | `-0.479` | `0.0%` | `-2.172` | `858.72` | `15.68` | `true` | `857.59` | `2.47` | `-142.5m` |
| `C3_MATCHED_TOP15_RAND` | `2,764` | `46.4` | `-0.801` | `-1.635` | `0.72` | `[-1.72, +0.12]` | — | — | `-1.626` | `881.91` | `15.59` | `true` | `868.79` | `1.20` | `-45m` |
| `C3_SIMPLE_DISLOC_RED` | `3,271` | `49.3` | `-0.883` | `-1.876` | `0.75` | `[-1.74, -0.03]` | — | — | `-1.745` | `847.73` | `17.97` | `true` | `848.41` | `2.77` | `-30m` |
| `C3_ALL_DISLOC_CAND` | `20,748` | `48.3` | `-0.998` | `-2.052` | `0.73` | `[-1.64, -0.36]` | — | — | `-1.874` | `900.72` | `15.98` | `true` | `851.12` | `14.42` | `+45m` |

---

## Orthogonal Next Ideas (For Owner/Dot Review — NOT Auto-Launched)

1. **Wait for real prospective multi-venue `v2.2` microstructure data** (don't run another Binance-OHLC short tweak!): `M2A` (`real spot1m vs perp1m divergence`) was the **only** idea across all `4` Short Lab studies (`R1`–`R4`) to beat `97%` of matched random coins (`E3`, `30d`), and `v2.2` adds real `20`-level OB + real spot/perp CVD + true multi-venue fills. Re-test `spot/perp` divergence **prospectively** once `>= 100` clean episodes accumulate.
2. **Orthogonal data classes not yet in our 18M archive:** (a) **post-listing unlock / token-emission supply dumps** (event-driven, causal calendar!), (b) **cross-venue funding-rate dislocation / extreme perp-spot basis spikes** (true arbitrage/forced-convergence events rather than directional chart shorts), and (c) **real liquidation-cascade print feeds** (if ever collected read-only).
3. **Hand back to Dot** for the next separate **Strong Long** batch.

---

## Exact Reproducible Commands

```bash
# Offline regression suite + 11/11 protected SHA-256 checks (6/6 PASS)
node research/vanilla_timing_lab/short_lab_r4/test_short_lab_r4.mjs

# Full 4-stage memory-safe run (~4.8 min, peak RSS 506 MB, nice -n 15, <= 1GB heap)
nice -n 15 node --max-old-space-size=1024 research/vanilla_timing_lab/short_lab_r4/sl4_run.mjs
```
