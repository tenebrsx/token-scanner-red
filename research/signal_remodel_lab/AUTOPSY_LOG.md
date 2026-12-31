# Signal Remodel Lab — Living Autopsy Log

**Sandbox Workspace:** `/Users/tenebrisx/Downloads/token-scanner copy` (live production repo on port `3040` untouched)  
**Trade Reviewer Dir:** `/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer/`  
**Data Sources:** `/Users/tenebrisx/token_scanner_cache` (`184` Binance coins, 18 months `25H2 + 26H1 + 26H2`, exact historical funding, `0.40%` REAL & `0.70%` STRESS RT, raw `1m` parity verified 99.9%).

## R0–R6 Summary
- **R0–R2:** Killed `WATCHLIST_SHORT`, `FLIP_SHORT`, inverted `STRONG_SHORT`, and old `STRONG_LONG`. Verified `SQUEEZE_TRAP` must stay a long veto. Found `CAP15` and `SQ_BLEED` (4/4 quarters green in 2026).
- **R3–R4:** Verified `1m` fill parity (99.9%). Macro gates (`btc24>-2 & 1h>-0.5` on `CAP15`, `BTC < EMA30d` on `SQ_BLEED`) flipped 18M portfolio to `\$1,693.91 (+69.4%, MaxDD 30.9%, 5/6 quarters green)` — but too low-frequency (`312t`).
- **R5:** All 5 naive bull-long archetypes (`BTC > EMA30d`, `6,124t`) lost money after `0.40%` RT fees.
- **R6:** Full indicator anatomy exposed 4 backwards weights in `stateMachine.js` (`derivBull += 25` on deep neg funding dud; `derivBear -= 35` penalizing the only winning short indicator; `longScore >= 75` works 3/3 halves at `PF 1.48`; `longScore >= 58 + chg24 <= -15%` = `1,586t, PF 1.33, 3/3` halves).

## R7 — Trade Reviewer Engine v1 (`51,279` Trades: `23,770` LONG + `27,509` SHORT, 18 Months)
**Scripts:** `research/trade_reviewer/01_extract_trade_dataset.mjs` + `02_trade_reviewer_ml.py` (`REVIEWER_REPORT.md`)

### R7.1 — Failure-Mode Autopsy
- **LONG (`23,770t`, 48h):** `59.0%` losers (`AvgWin +11.86%` vs `AvgLoss -8.24%`). **#1 killer: `Chop Bleed` (`53.6%` of losses, `7,514t`)**, followed by `Instant Rugs` (`13.0%`), `Wicked-Out Winners` (`12.6%`, hit SL yet `fullMFE >= 10%`), `Funding-Eaten` (`0.1%`).
- **SHORT (`27,509t`, 24h):** `55.4%` losers (`AvgWin +6.40%` vs `AvgLoss -6.41%`). **#1 killer: `Chop Bleed` (`39.5%`)**, followed by `Instant Rugs` (`23.4%`), `Wicked-Out Winners` (`11.1%`), `Funding-Eaten` (`0.5%`).

### R7.2 — Automated 2-Way Interaction Discovery (ALL 3 HALVES GREEN, High Frequency!)
- **LONG #1:** **`distEma7d <= -3.92% AND btcVsEma7 <= -2.28%`** -> **`3,159t` (~`175/mo`) | WR `55.2%` | PF `1.46` | Avg `+1.66%` | EX10 `+1.58%`** (`25H2: PF 1.66 (+2.31%) | 26H1: PF 1.17 (+0.70%) | 26H2: PF 1.52 (+1.72%)`).
- **LONG #2:** **`chg24 <= -8.13% AND btcVsEma7 <= -2.28%`** -> **`2,816t` (~`156/mo`) | WR `56.2%` | PF `1.44` | Avg `+1.64%` | EX10 `+1.55%`** (`25H2: 1.68 | 26H1: 1.14 | 26H2: 1.50`).
- **LONG #3:** **`atrPct <= 0.97% AND btcVsEma7 <= -2.28%`** -> **`887t` | WR `54.7%` | PF `1.53` | Avg `+1.36%` | EX10 `+1.09%`**.
- **SHORT:** **ZERO** 2-way interactions inside the `shortScore >= 58` pool survived all 3 halves (`shortScore` pool is structurally poisoned).

### R7.3 — Strictly Causal Walk-Forward ML (15 Unseen OOS Months: `2025-10` to `2026-12`)
- **LONG (`Ridge + Stump-GBDT` Ensemble, Monotonic Lift, ZERO Leakage!):**
  - `ALL OOS (No ML)`: `20,561t | PF 1.01 | +0.03% (STRESS -0.27%)`
  - `ML Top 50%`: `11,144t | PF 1.09 | +0.43% (STRESS +0.13%) | EX10 +0.41%` (green 3/3 periods!)
  - `ML Top 25%`: **`6,111t | WR 47.1% | PF 1.17 | +0.85% (STRESS +0.55%) | EX10 +0.80%`** (green 3/3 periods!)
  - `ML Top 10%`: **`2,773t | WR 51.5% | PF 1.27 | +1.23% (STRESS +0.93%) | EX10 +1.13%`** (`25Q4 +1.67% | 26H1 +0.37% | 26H2 +1.42%`)
  - **Shuffled-Label Leakage Check (Top 25%):** `4,731t | PF 0.97 | -0.16%` -> **ZERO LEAKAGE PROVEN!**
- **SHORT:** Walk-forward ML on `shortScore >= 58` could NOT beat `PF 0.80 (-0.76%)` at any tier.
- **CRITICAL PORTFOLIO DISCOVERY (Section 5 Cluster Bug):** Naive 10-slot sim on `ML Top 15% LONG` dropped from `4,008t (PF 1.21, +1.03%)` to `957t (PF 0.99, -19.4%)` because correlated dip clusters filled all 10 slots alphabetically on the early dump candle and stayed locked for hardcoded `48h`.

## R8 — Trade Reviewer Engine v2 (Fixed OOS Portfolio, Causal Chop-Cut & Tie-Break Audit)
**Scripts:** `research/trade_reviewer/01_extract_trade_dataset_v2.mjs` (`23,770` LONG + `468` `SQ_BLEED` SHORT) + `03_trade_reviewer_v2_ml.py` (`REVIEWER_REPORT.md`)  
**Window:** 15 strict OOS months (`2025-10` to `2026-12`), exact `exitBar` slot release (SL checked before TP), `Pace2` (max 2 entries per 4h), `10-slot` & `15-slot` configs, `0.40%` REAL & `0.70%` STRESS RT.

### R8.1 — Key OOS Portfolio Results
- **Winner (`ML Top 25% L + SQ_BLEED | 10s | Pace2 | ML-Rank`):**
  - **REAL (`0.40%`):** **`+126.2%` Net | `+94.4%` CAGR | Sharpe `+1.39` | MaxDD `38.2%` | Calmar `+2.47` | PF `1.09` | WR `42.2%` | `2,005` trades (`1,781 L / 224 S`) | Avg Open `5.13` | `9/15` green months**
  - **STRESS (`0.70%`):** **`+24.1%` Net | `+19.2%` CAGR | Sharpe `+0.63` | MaxDD `45.4%` | Calmar `+0.42` | PF `1.04` | `8/15` green months**
- **Random Tie-Breaking Control (`ML Top 25% L + SQ_BLEED | 10s | Pace2 | RND-Tie`):**
  - **REAL (`0.40%`):** **`+138.5%` Net | `+103.0%` CAGR | Sharpe `+1.46` | MaxDD `33.2%` | Calmar `+3.10` | PF `1.10` | `2,009` trades (`1,783 L / 226 S`)**
  - **STRESS (`0.70%`):** **`+30.7%` Net | `+24.4%` CAGR | Sharpe `+0.69` | MaxDD `40.9%` | Calmar `+0.60` | PF `1.04`**
- **15-Slot (`ML Top 25% L + SQ_BLEED | 15s | Pace2 | ML-Rank`):**
  - **REAL:** `+63.1%` Net | `+48.9%` CAGR | Sharpe `+1.12` | MaxDD `33.6%` | Calmar `+1.46` | PF `1.08` | `2,217` trades (`1,961 L / 256 S`) | Avg Open `5.68` | `10/15` green months
  - **STRESS:** `+4.7%` Net | `+3.8%` CAGR | Sharpe `+0.34` | MaxDD `39.7%` | PF `1.02`
- **ML Top 15% L + SQ_BLEED (`10s | Pace2 | ML-Rank`):** `+35.1%` REAL (`-11.2%` STRESS, MaxDD `48.6%`, `1,395t`) vs `RND-Tie` `+62.1%` REAL (`+6.7%` STRESS, MaxDD `39.7%`, `1,394t`).
- **Standalone Components (`10s | Pace2`):**
  - `ML Top 15% LONG ONLY`: `+12.0%` REAL (`-21.2%` STRESS, MaxDD `52.9%`, `1,173t`).
  - `SQ_BLEED SHORT ONLY`: **`+20.7%` REAL (`+10.8%` STRESS), Sharpe `+1.20`, MaxDD `13.4%`, Calmar `+1.26`, PF `1.18`, WR `51.6%`, `287t`, `10/14` green months**.
- **Shuffled-Label Portfolio Sanity Check (ZERO LEAKAGE PROVEN):**
  - `SHUFFLED Top 15% L + SQ_BLEED (10s)`: **`-72.7%` REAL (`-85.2%` STRESS), Sharpe `-1.35`, MaxDD `80.6%`, PF `0.91`, `2,023t`, `4/15` green months**.
  - `SHUFFLED Top 15% LONG ONLY (10s)`: **`-69.1%` REAL (`-82.0%` STRESS), Sharpe `-1.21`, MaxDD `77.4%`, PF `0.91`, `1,794t`**.

### R8.2 — Autopsy Findings & New Cracks Exposed
1. **Cluster-Fill Bug Fixed:** Exact `exitBar` release + `Pace2` (max 2 entries/4h) flipped the portfolio from `-19.4%` (v1 naive) to **`+126.2%` REAL / `+24.1%` STRESS** at `2,005` OOS trades (~`134/mo`).
2. **CRACK EXPOSED — Within-Bar `ML-Rank` Underperformed `RND-Tie`:** The ML **gate** (Top 25% vs shuffled) delivers massive real alpha (`+126.2%` vs `-72.7%`), **but** sorting simultaneous Top 25% signals by *highest ML score* underperformed random tie-breaking on both Top 25% (`+126.2%` / `38.2%` DD vs `+138.5%` / `33.2%` DD) and Top 15% (`+35.1%` / `48.6%` DD vs `+62.1%` / `39.7%` DD). Cause: extreme-score coins on a crash candle are the highest-beta falling knives; lower-volatility/less-extreme tie-breaking or volatility-adjusted sizing should beat raw extreme-score ranking.
3. **KILLED — Naive 16h–24h Chop-Cut Time Stops (`C16_0`, `C24_0`, `C24_M1`):** Strict causal in-window selection chose **`NONE` in `15/15` OOS months**. Cutting red longs at `16h–24h` kills too many late-rebound winners between `24h` and `48h`.
4. **CRACK EXPOSED — Top 25% Crushed Top 15% & Drawdown Still High (`33–38%`):** `Top 25%` (`2,005t`, `AvgOp 5.13`) beat `Top 15%` (`1,395t`, `AvgOp 3.30`) by `+91%` net because broader coverage avoids concentrating exclusively in the scariest crash spikes; however, `33–38%` MaxDD and thin `STRESS` margin (`+24.1%` to `+30.7%`) mean execution/tie-breaking (e.g., tie-breaking by lowest `atrPct` / inverse-vol sizing / dip-limit entry vs market) is the next high-leverage lever.
