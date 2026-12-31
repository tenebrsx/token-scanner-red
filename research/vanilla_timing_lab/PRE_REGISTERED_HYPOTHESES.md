# Pre-Registered Hypotheses & Research Protocol — Vanilla Timing Lab

> **Frozen BEFORE viewing any challenger experiment results.**
> **Objective:** Evolve Vanilla `STRONG_LONG` and `STRONG_SHORT` for genuinely smarter, earlier detection of actionable mobility — NOT smaller sample size, NOT cosmetic Win Rate inflation, and NOT replacing Vanilla with an unrelated strategy.

## 1. Chronological Splits & Prior-Mining Flags
- **Primary 18M (`15m` + `1m` + real `1h` OI/whale/retail + real `1m` perp takerBuy + real funding):** `2025-07-01 → 2026-12-25` (`~160–185` clean Binance USDT-M perps, `BTCUSDT` separate).
  - **`TRAIN`**: `2025-07-01 → 2026-03-30` (48h purge: `03-30..04-01`)
  - **`DEV`** (selection / cap tuning): `2026-04-01 → 2026-07-30` (48h purge: `07-30..08-01`)
  - **`HOLDOUT_INT`**: `2026-08-01 → 2026-12-25` (untouched by this lab's selection; **FLAG: previously mined in repo phases 156–212 — NOT fresh!**)
- **Secondary 6M (`15m` + `1m` + real `taker_buy_volume` + real funding; NO OI/whale/retail!):** `blind_q1_2025` + `blind_q2_2025` (`2025-01-01 → 2025-06-30`, `~389–440` coins incl. **`284` unseen coins outside the 18M vault!**). Proxy-free OHLCV+takerFlow+funding sleeve only!
- **Tertiary 6Y (`1h` OHLCV + real funding; NO OI/whale/retail/takerBuy!):** `archive_2021_2024_1h` + `unseen_2025_2026_listings` (`2021-01-01 → 2026-11-30`, `695` coins incl. delisted). Price+funding sleeve only, split `2021–2023` vs `2024–2026`.
- **Quaternary `hires_s3` (30d `2026-11-26 → 2026-12-25`, 26 coins):** True `1m` klines+takerBuy, `mark1m`/`index1m`/`premium1m`, `metrics5m` (real 5m OI/topAcct/topPos/globalAcct/takerLS), `book1m` (real 1m L2 depth/OBI). Cadence (`1m` vs `5m` vs `15m`) & real microstructure test only!

## 2. Objective Mobility Events (Measurement ONLY — Never Visible to Signals!)
- **`MOB_UP_8H`**: Executable `1m` open after `15m` bar close hits **MFE ≥ `+8%`** within `8h` before **MAE ≤ `-5%`** (12h episode dedup; `t0` = first qualifying bar).
- **`MOB_UP_24H`**: Executable `1m` open hits **MFE ≥ `+12%`** within `24h` before **MAE ≤ `-7%`** (12h dedup).
- **`MOB_DN_8H` / `MOB_DN_24H`**: Symmetric bearish (`-8%` before `+5%` in `8h`; `-12%` before `+7%` in `24h`).

## 3. Execution, Cost & Anti-Overfit Protocol
- Entry: **next executable `1m` open** after closed decision bar (never same-bar close/open leakage!), plus sensitivity lags `+1m/+2m/+5m/+15m`.
- Stop/TP ordering: **SL checked BEFORE TP2 and TP1**, gap fills at `min(SL, open)` / `max(SL, open)`, **`2.0%` SL overshoot**, **`0.40%` RT fee+slippage** (also report `0.12%` RT / `0%` SL parity + `2×` stress `0.80%` RT / `4%` SL!), strict post-entry funding (`fl.t > execTs`, deduped timestamps). Missing data fails closed.
- Portfolio: `$1,000` start, fixed fractional equity sizing (`10%×1×`, max 10 concurrent, deterministic `qv24` desc tie-break), **no averaging down**, PLUS **matched-risk** (`1R` fixed-risk sizing) and **matched-frequency** (identical call count `n` to Control A per split!).
- Multiple comparisons tracked explicitly in `experiment_registry.jsonl` (ALL attempted arms including failures!) with `DSR(N_trials)`, paired block bootstrap (`B=5,000`, `14d` blocks), `EX-TOP-5%` trades & days, `EX-TOP-10-COINS` portfolio re-sim, nearby parameter stability, and randomized time/direction causal nulls.

## 4. Pre-Declared Hypothesis Arms (Max Grid Capped on TRAIN)
| ID | Family | Hypothesis | Competing Alternative | Primary Falsification Criterion |
|---|---|---|---|---|
| `H_A1` | Universe/Cutoff | Removing `SCAN_LIMIT=18` and testing `\|chg24\|>=4%/8%` lowers onset lag & increases early-50% capture | Lowering floor only adds chop that loses after `0.40%` RT | Fails to improve early-50% recall OR net expectancy collapses at matched-frequency |
| `H_A2` | Cadence | Faster cadence (`1m` / `5m` vs `15m` vs `1h` on `hires_s3` / `18M`) detects breakouts earlier with higher net expectancy | Faster cadence increases false positives & fee burn | Lead gain negated by lower net%/tr or worse precision |
| `H_B1` | Ablation (Long) | Relaxing `bosBullish` 2-bar lag + shorter `priorWindow` (12/16b) accelerates `STRONG_LONG` | 2-bar confirm filters fakeouts; faster break drops PF | Worse net%/tr & worse matched-risk Sharpe than Control A |
| `H_B2` | Ablation (Long) | Unmasking `STRONG_LONG` from `SQUEEZE_TRAP` priority #2 recovers valid squeeze breakouts | Those are toxic late-pump blow-offs | Recovered trades average `< 0%` net after costs |
| `H_B3` | Ablation (Score) | Replacing hard `>=75` cliff with continuous score/velocity improves lead & recall | Score buckets are noisy; loosening admits trash | Worse markouts & worse PF at matched frequency |
| `H_B4` | Ablation (Short) | Replacing `bosBearish/inAirPocket` hole-chasing with failed-continuation rollover eliminates squeeze blow-ups | Breakdown chasing captures cascade tails | Still loses as SHORT across splits (or fails inverted check!) |
| `H_C1` | Leading (Price) | ATR-normalized price acceleration/curvature leads `SMA5/SMA14` trend lag | Acceleration chases noise spikes | No earlier `t0` lead or lower 1h–8h markout vs Control A |
| `H_C2` | Leading (Flow) | Real perp taker-flow imbalance/acceleration (`1b–4b` vs `12b`) + vol shock beats lagged `cvdProxy(12)` | Candle-close proxy is equally informative / less noisy | Zero conditional lift on `TRAIN+DEV` |
| `H_C3` | Leading (Vol/Struct) | Coin-relative BB compression percentile + directional range expansion + CLV replaces fixed `BB<4.5%` | Fixed threshold works fine | Worse precision/recall Pareto vs Control A |
| `H_C4` | Leading (RS/Ctx) | `BTC`-relative strength acceleration & breadth regime conditioning lifts early precision | Standalone coin dynamics dominate | No lift after controlling for coin vol/momentum |
| `H_C5` | Leading (Pos/L2) | Real `1h` OI acceleration (and `5m` OI + `book1m` OBI + `mark/index` basis on `hires_s3`) adds incremental lead | Positioning lags price or is noisy | Zero incremental value conditional on price+flow state |
| `H_D1` | State Machine | `WATCH → CONFIRM` 2-stage with hysteresis beats single-bar firing on both lead & FP rate | Extra state adds lag identical to Control A | Worse lead OR worse expectancy at matched frequency |
| `H_D2` | Asymmetric | Asymmetric LONG (coil/RS/flow ignition) + SHORT (failed continuation, NEVER short active squeeze) | Symmetric rule matches or beats | Fails to beat Control A on BOTH directions independently |
| `H_D3` | Horizon | Matching hold horizon (`8h/24h/48h`) and ATR-scaled TP/SL to actual mobility duration unlocks expectancy | `8h TP1→BE` already optimal | Fails `DEV` + `HOLDOUT_INT` stability vs `8h` |
| `H_D4` | Calibration | Rolling quantile score thresholds (`TRAIN`-fit) stabilize trade frequency across calm/wild regimes | Fixed thresholds better avoid calm chop | Inflates chop losses during calm months |
| `CTRL_*` | Nulls | Naive early/late shift (`-60m/-30m/+15m/+60m`), random timestamps, random direction | — | Challengers must clearly beat random nulls (`p < 0.01`) |
