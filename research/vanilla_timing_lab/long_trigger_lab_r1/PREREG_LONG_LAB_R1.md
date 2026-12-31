# Preregistration — Strong Long Trigger Lab R1

> **Frozen BEFORE running any historical candidate or outcome evaluations.**
> **Isolation:** Strictly inside `research/vanilla_timing_lab/long_trigger_lab_r1/`. Zero edits to existing files, wallets, production code, short labs, C1/C2/S1, v4_3 coordinator, pilot data, or dashboards. Zero restarts, network polling, secrets, API keys, trades, or deployment.
> **Cutoff:** Pre-08:28 AST Dec 29 live tape only (`2026-12-29T12:28:00Z` exclusive = `1798547280000` ms). Zero current live comparison outcomes inspected.
> **Mining Disclosure:** All cached historical datasets (`18M`, `2025-H1`, `hires_s3`) were previously present in this repository and are **diagnostic**, NOT a fresh holdout. Promotion requires a separate, untouched future forward-validation window.

---

## 1. Datasets, Missingness Policy & Chronological Splits

| Dataset | Window | Resolution & Verified Fields | Missing = `UNKNOWN` (Never Imputed) | Splits (Purged 48h) |
|---|---|---|---|---|
| **Primary `18M`** (`h2`, `h1`, `90d_oos`, `90d`) | `2025-07-01 → 2026-12-25` (~184 clean Binance USDT-M perps, `BTCUSDT` separate) | `15m` OHLCV+QV, `1m` OHLCV+real `takerBuyBaseVol`, closed `1h` `oi1h/whale1h/retail1h`, real funding | Spot CVD, L2 `orderBook`/`obiPct`, live sub-minute `aggTrades`, `mark/index` basis | `TRAIN`: `2025-07-01..2026-03-29T23:45Z` · purge `03-30..04-01` · `DEV`: `2026-04-01..2026-07-29T23:45Z` · purge `07-30..08-01` · `HOLDOUT_INT`: `2026-08-01..2026-12-25` (also purge overlapping 48h trade/label horizons!) |
| **Cross-Check `2025-H1`** (`blind_q1/q2/06`) | `2025-01-01 → 2025-06-30` (~485 perps incl. delisted `EOSUSDT` & `362` unseen vs 18M) | `15m` & `1m` zips with real `quote_volume` & `taker_buy_volume`, real funding (`archive_2021_2025h1_funding` + `mega_7y/funding`) | `oi1h`, `whale1h`, `retail1h`, Spot CVD, L2 book, basis | OI-free families + missing-safe smooth scores only! Separate unseen-coin & delisted slice reported. |
| **Venue-Rich `hires_s3`** | `2026-11-26 → 2026-12-25` (25 alts + `BTCUSDT`, 30d common window) | `1m` klines+takerBuy, `mark1m/index1m/premium1m`, `metrics5m` (5m OI, top/global LS, takerLS), `book1m` (L2 depth & OBI) | Spot CVD | Dedicated small-sample diagnostic isolating true L2 OBI + basis + 5m OI increment for Family C. |

- **Start index:** `k = 48` (`12h` minimum lookback; never silently skip early listings with `k = 336`). Log exact warm-up `null` counts for longer features (`7d` BB width percentile, `EMA48h`).
- **Stock-linked / non-crypto exclusion:** explicit `isExcludedResMomSymbol` (flags `PAXGUSDT`, `BTCDOMUSDT`, `DEFIUSDT`, `USDCUSDT`, `USTCUSDT`, `BTCUSDT` separate, and explicitly notes `CVXUSDT` collision ambiguity!). Live tape audit additionally checks `STOCK_EXTRA_RE`.

## 2. Opportunity Definitions (Causal Discovery → Independent Realized Outcomes)

**Causal cohorts (evaluated strictly at closed `15m` bar `k`, `decisionTs = barOpenTs + 15m`, using data `<= decisionTs`):**
- `FULL_ELIG`: non-excluded crypto perp, `qv24 >= $5M` (primary).
- `HIGH_VOL_BROAD`: `FULL_ELIG` with `|chg24| >= 5%` OR `atr14_15mPct >= 1.5%`.
- `ALPHA_LOW_MID`: `FULL_ELIG` with `qv24 ∈ [$5M, $50M)`.
- `LIVE_TOP18`: `FULL_ELIG` with `|chg24| >= 5%` ranked Top-18 by `|chg24|` DESC (tie-break: `qv24` DESC, `sym` ASC).

**Realized outcome labels (never visible to signals; computed from next executable `1m` open at `execTs = barCloseTs`):**
- `OPP_8_5_8H`: `+8%` before `-5%` within `8h` (`SL` checked before `TP`, gap fill `min(SL, open)`).
- `OPP_12_7_24H`: `+12%` before `-7%` within `24h`.
- `OPP_15_8_48H`: `+15%` before `-8%` within `48h`.
- `OPP_SUST_24H`: `ret_24h >= +10%` AND `max_drawdown_before_peak_24h > -7%` AND `ret_24h >= 0.5 * MFE_24h`.
- **Markouts:** `1h`, `4h`, `12h`, `24h` raw return, excess vs `BTCUSDT`, and excess vs cross-sectional median of `FULL_ELIG` at identical `ts` (and vs `qv24`-tier peer median).
- **Episode matching (`12h`-deduped `t0` onset of `OPP_12_7_24H`):** report both strict `[t0, t0+12h]` and early-anticipation `[t0-4h, t0+12h]` recall, median lag `signalExecTs - t0`, fraction of move spent `(entryPx - px_t0)/(peak24h - px_t0)`, and fraction of move captured `(exitPx - entryPx)/(peak24h - px_t0)`.
- **`EARLY_LONG_LEAD` vs `CONFIRMED_STRONG_LONG`:** every smooth family (`A3, A4, B3, C3, D3`) outputs a continuous `0..100` calibrated evidence rank (`score >= 60` = `EARLY_LEAD`, watch/ranking only; `CONFIRMED` = frozen stricter trigger gate). Scores are **calibrated evidence ranks**, NOT win probabilities (calibration tables report realized `OPP` rates, net returns, excess returns, and 95% CIs per score bin!).

## 3. Preregistered Bounded Mechanism Families (Frozen Thresholds — Zero Fishing)

- **Baselines / Controls:** `V0_NATIVE_TOP18`, `V0_NATIVE_UNMASK`, `V0_EQ1H_15M`, `REF_5L_TREND_60`, `BASE_SIMPLE_MOM` (`ret4h>=3%, c>SMA20_15m, RS4h>0, chg24<=30%`), `CTRL_RAND_MATCHED` (regime- and rate-matched random leads), and **matched-rate** comparisons across family scores.
- **Family A — Vanilla Gate Ablation + Smooth Score:** `A1_UNMASK_SQZ`, `A2_RELAX_STRUCT` (1-bar BOS + coin-relative 7d BB pctile `<= 0.25`), `A3_SMOOTH_15M` (continuous ramps over same Vanilla factors, `CONFIRMED >= 70 & fund8hEq <= 2.5bp & takerImb3h >= 5`), `A4_SMOOTH_EQ1H` (same on `1h`-equivalent windows).
- **Family B — RS Acceleration + Volatility Compression / Breakout Anticipation:** `B1_RS_ACCEL_COIL`, `B2_PRE_BREAK_IGN`, `B3_COIL_SCORE` (`CONFIRMED >= 72 & clv >= 0.55 & chg24 <= 18%`).
- **Family C — Causal Accumulation / Absorption, Rising Demand, OI / Funding / Crowding & Same-Venue Flow:** `C1_ABSORB_DEMAND` (OI-free real taker demand surge + absorption), `C2_CROWD_FUND_OI` (real closed `1h` OI + real funding only; skipped if missing), `C3_FLOW_CROWD_SCORE` (re-weighted strictly over non-null features, `cov >= 0.60`, `CONFIRMED >= 70 & takerImb1h >= 3`). Dedicated `hires_s3` test adds `book1m OBI`, `premium1m basis`, and `metrics5m OI`.
- **Family D — Reclaim / Pullback Continuation (Not Chasing Pumps):** `D1_TREND_PB_RECLAIM`, `D2_FAILED_BD_RECLAIM`, `D3_PULLBACK_SCORE` (`CONFIRMED >= 70 & chg24 < 25% & z48h < 2.0`).

*Signal dedup cooldown (identical across arms):* `12h` per symbol for signal-level metrics; 1 open position per symbol inside portfolio sim.

## 4. Common Execution, Portfolio, Controls & Torture Gates

- **Primary exit (identical across ALL arms):** `48h` max hold, `SL = -15%`, no TP cap.
- **Secondary sensitivity exit (identical across ALL arms):** `24h` max hold, `SL = -10%`.
- **Execution:** next executable same-venue `1m` open (`execTs = barCloseTs`), `SL` before `TP`, gap fill `min(stopPx, open)`, **`2.0%` SL overshoot**, **`0.40%` RT fees+slippage** (2x stress: **`0.80%` RT + `4.0%` SL overshoot**).
- **Funding:** strict post-entry `execTs < fundTs <= exitTs`, deduped timestamps; longs pay positive / receive negative (`fundPnl = -sum(rate)*100`).
- **Data gaps:** if `< 75%` of expected `1m` bars exist up to the exit minute (for `TIME`, `holdMin`; for `SL`, `exitM + 1`), mark **`CENSORED_DATA_GAP`** (fail closed, NEVER silently drop early stops!).
- **Portfolio:** `$1,000` start, **fixed quantity** = `$100` fixed USD notional per trade (max 10 concurrent = `1.0x` max gross, no leverage, no averaging down), deterministic tie-break `qv24 DESC, sym ASC`. Also track **permanent 15% kill** (both `equity <= $850` from initial AND `peakDD >= 15%`, halting new entries permanently after breach!).
- **Anti-overfit & concentration:** `DSR(N_trials)` over ALL trials in `trial_registry.jsonl`, paired block bootstrap (`B = 2000`, `14d` blocks), episode-clustered `t`-stat (5d clusters), `EX-TOP-5%` trades, `EX-TOP-10-COINS` portfolio re-sim, HHI / top-1 / top-5 coin concentration, matched-rate & matched-regime controls, chronological split consistency (`TRAIN / DEV / HOLDOUT_INT`).
- **Promotion bar (forward validation ONLY — never live wiring!):** Must beat `V0_NATIVE_TOP18`, `BASE_SIMPLE_MOM`, AND `CTRL_RAND_MATCHED` on signal excess return & calibrated `OPP` rate AND survive `2x` costs, `EX-TOP-5%`, `EX-TOP-10-COINS`, `HOLDOUT_INT`, and `2025-H1` (for OI-free arms) without disappearing under matched-rate/regime controls.
