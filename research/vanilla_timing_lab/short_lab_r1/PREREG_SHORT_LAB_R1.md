# Short Lab R1 — Pre-Registration Lock

- **Locked:** `2026-12-29T12:41:00Z` (before running `sl1_02_eval_hypotheses.mjs`)
- **Hard Temporal Cutoff:** `< 2026-12-29T12:28:00Z` (`08:28 AST`, epoch `1798547280000`). **Zero** fresh `v4_3` live-trial tape or outcomes are ever read.
- **Isolation:** writes strictly under `research/vanilla_timing_lab/short_lab_r1/`. Zero production/daemon/network changes.
- **Classification:** **Both** Dataset A (`live_tape` pre-08:28, 11,080 cycles) and Dataset B (`token_scanner_30d_1m_coins`, 329 coins, `2026-11-26 → 2026-12-26`) are **`DIAGNOSTIC_ONLY` (dev / previously mined)** — **not** fresh prospective OOS.

## What Phase 1 (`sl1_01_audit.json`) Just Proved (Input to Hypothesis Design)
- Across `190,543` live rows (`79.6%` MEXC), `topTraderLongShortRatio === 1` on **`87.62%`**, `noSpotData` **`25.02%`**, `noOrderBook` **`31.03%`**, and `equityLike` stock perps **`4.72%`**.
- `shortScore >= 75` is the **#1 bottleneck**: `4,164` rows in a 1-in-5 sample (`38,059` rows) passed all 4 veto/VWAP/air-pocket-or-BOS/spot-CVD checks, yet only **`17`** cleared `shortScore >= 75` (**`4,147 / 4,147` near-misses** on score alone — `99.3%`!).
- On `59` clean `-5%` downside episodes in pre-08:28 tape, live `STRONG_SHORT` (`17` unique @ 2h CD) captured **`8/59` (`13.56%`)** with **`63.74m` median lag** and **`5.95%` of the move already gone** — and **`4/17` (`23.53%`)** overlapped `+5%` upside squeezes.
- Pre-08:28 paper `STRONG_SHORT` (`n=14`): **`-0.695%` avg logged (`PF 0.82`)**, **`-1.404%` stressed (`PF 0.68`)**, dominated by uncapped `MAGMAUSDT` (`SL +35.22%`, `-35.341%`). Hypothetical `SL <= 15%` cap ablation lifted logged avg to `+0.749%` (`PF 1.32`).

## Locked Hypotheses (Zero Duplication of R3's 25 Failed 48h/15%-SL Arms)
1. `CTRL_VANILLA_SS` — authoritative live `STRONG_SHORT` (Dataset A) / `evaluateToken` (Dataset B).
2. `CTRL_VANILLA_SS_NOPUMP` — `CTRL_VANILLA_SS` minus `chg24 >= +15%` active pumps.
3. `BASE_SIMPLE_RED_BREAK` — naive `close < prior 4h low && red bar && fr >= 0 && chg24 < 10%` (base-rate benchmark).
4. `BASE_RAND_ELIG_S` — seeded random eligible short null.
5. `H1_WEAK_FAIL_TAKER` — non-pump weakness (`chg24 < 10%`, below VWAP & prior 2h low, `atr15m <= 6%`) + **real `perp1m` taker-sell acceleration** (plus `spot1m` taker-sell confirmation when available, `fr >= -2bps`).
6. `H2_LH_SWEEP_RECLAIM_FAIL` — 2-stage causal lower-high / failed reclaim + SFP/upper-wick rejection (`chg24 < 12%`, `atr15m <= 6%`, `fr >= -2bps`).
7. `H3_OI_UNWIND_VS_CROWDING` — **`133` OI-covered coins only**: `fr >= +0.5bps` + **`oiChg4h <= -1.0%` (unwind, NOT OI build!)** + below VWAP & 2h low + taker sell (`chg24 < 10%`).
8. `H4_REGIME_CONT_SCORE` — continuous regime/liquidity score dropping dead `topTrader=1` weight, penalizing pumps/high ATR/deep-negative FR; threshold frozen strictly on **`TRAIN` (`2026-11-27 → 2026-12-11`)**.

## Locked Exit Models, Costs & Splits (Dataset B)
- **Splits:** `TRAIN` Nov 27–Dec 11 | `PURGE_1` Dec 11–13 | `DEV` Dec 13–19 | `PURGE_2` Dec 19–21 | `HOLDOUT_INT` Dec 21–26.
- **Exits:** `EXIT_WALLET_A_CAP15` (8h, ATR/struct SL capped 15%, TP1 1.5×ATR BE, TP2 3.2×ATR), `EXIT_SHORT_8H_FIXED` (8h, SL 6%, TP 9%), `EXIT_R3_48H_SL15` (48h, SL 15%, no TP — R3 apples-to-apples).
- **Costs:** Base `0.40%` RT + `2.0%` SL overshoot + exact settlement funding (`mega_7y/funding`); 2× Stress `0.80%` RT + `4.0%` SL overshoot + funding.
- **Portfolio:** `\$1,000` start, `5%` slot, `20` max concurrent, `1x` gross, no averaging down, **permanent `15%` MTM DD kill (incl. open marks, unreset)**.
- **No promotion** from this study; requires winning stress + baseline + null + top-5% removal + `HOLDOUT_INT` + later `>= 100` clean closed trades in a separate owner-approved forward trial.
