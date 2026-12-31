# Round 4 Pre-Registered Early-Momentum Challengers (Development Diagnostics ONLY)

Frozen **before** running `v3_02_pre_reg_and_early_mom_eval.mjs` on the `55.22h` `live_tape` (`2026-12-27T04:02Z → 2026-12-29T11:15Z`, `10,980` cycles, `188,743` snapshots). **Zero tuning allowed on these 55 hours** — treat strictly as development diagnostics, never as fresh out-of-sample evidence!

## Baseline (Authoritative Label)
- **`CTRL_STORED_LIVEEVAL_SL`**: Actual stored `item.liveEval.stateCode === 'STRONG_LONG'` (NOT reconstructed 10-level re-eval!). Uses actual Wallet A position gate (`1` open position per `(venue, symbol)`, no `4h` cooldown!), exiting via `evaluateToken` `tradePlan` (`TP1` 50% scale-out → move SL to BE, `TP2`, `HARD_SL`, or `8h` `TIME_EXIT`) strictly on **subsequent observed `live_tape` prices** (honestly flagging `CENSORED_DROPPED_FROM_TAPE` when a symbol leaves Top-18 or tape ends before exit!).
- **`CTRL_STORED_LIVEEVAL_SS`**: Same for stored `item.liveEval.stateCode === 'STRONG_SHORT'` (separate short cohort evaluation — zero inference from historical proxy!).

## Pre-Registered LONG Challengers (Causal Real Tape Inputs Only)
1. **`C1_SL_SCORE72_EARLY`**: Exact `STRONG_LONG` conditions (`spotCvdSlope >= 10`, `bosBullish || isSqueeze || REAL_MOMENTUM`, `fundingRate <= 0.00025`, NOT blocked by `SQUEEZE_TRAP` / `CAPITULATION_FLIP` / `STRONG_SHORT` / `FLIP_SHORT` / `NEAR_EXHAUSTION`), lowering `longScore` gate **`75 → 72`** (tests the 3-point threshold cliff).
2. **`C2_HOLD_PRE_BOS_68`**: Early momentum inside `HOLD_TRAIL` before full breakout (`aboveVwap`, `structure.trend === 'UPTREND'`, `spotCvdSlope >= 10`, `perpCvdSlope >= 5`, `fundingRate <= 0.00025`, `oiChangePct >= 1`, `longScore >= 68`, `!oiDivergenceBearish`, `!chochBearish`, not blocked by higher-priority states).
3. **`C3_SPOT_LED_IGNITION`**: Spot-led ignition before blow-off (`spotCvdSlope >= 12`, `spotCvdSlope > perpCvdSlope`, `perpCvdSlope >= 5`, `fundingRate <= 0.0002`, `oiChangePct >= 2`, `obSummary.obiPct >= 10`, `vwapZ < 2.5`, not vetoed `SQUEEZE_TRAP`).
4. **`C4_NO_OB_SCORE72`**: Exact `STRONG_LONG` trigger gates with `obiPct >= 15` (`+3.0 pts`) stripped from `longScore` and threshold `72` (tests whether L2 book imbalance adds signal or just latency/noise on live venues).

## Pre-Registered SHORT Probe (Real Tape Cohort Only)
1. **`S1_SS_SCORE72_EARLY`**: Exact `STRONG_SHORT` conditions (`!shortVetoed`, `belowVwap`, `inAirPocket || bosBearish`, `spotCvdSlope <= -6`), lowering `shortScore` gate **`75 → 72`**.

## Pairing & Friction Rules
- **Same `(venue, symbol)` exact episode matching**: An episode begins at each stored `liveEval` `STRONG_LONG` (or `STRONG_SHORT`) Wallet A open; a challenger matches that **exact same episode** if it opened within `[entryTs - 4h, entryTs]` on the **same `(venue, symbol)`**! Reports `both`, `ctrlOnly`, `chalOnly`, paired lead time (`sec`/`min`, negative = earlier!), paired entry price advantage (`%`, positive = cheaper!), recall, precision, false triggers, and forward markouts (`1m/5m/15m/1h`, exact observed-only, censored honestly when symbol leaves tape!).
- **Friction scenarios:** `0.12%` RT (matching live `paper_trades.json` logging) AND `0.40%` RT (realistic taker stress).
