# Preregistration — Strong Long Trigger Lab R2

> **Frozen BEFORE any R2 replay outcomes are executed.**
> **Isolation:** Strictly inside `research/vanilla_timing_lab/long_trigger_lab_r2/`. Zero edits to R1, Short R2, Squeeze R1, production code, current wallets, `v4_3`, pilot data, dashboards, or `docs/`.
> **Cutoff & Mining Disclosure:** Zero post-08:28 AST Dec 29 live tape outcomes (`< 2026-12-29T12:28:00Z` exclusive). Mined historical archives (`18M`, `2025-H1`) are **diagnostic**, NOT fresh holdouts. No live promotion.

## 1. Root Causes From R1 `TRAIN`-Only Dissection (`A4_SMOOTH_EQ1H`, `n=1,702`, `0` censored)
- **Negative directional edge masked by carry:** `avgNet48 = -0.262%`, **`avgDirNet48 (price+fee) = -0.624%`**, `fund48 = +0.362%`, `medNet48 = -2.294%`, `WR_dir = 37.13%`.
- **Exhaustion-demand inversion:** `rImb1h 0–8`: `opp12 = 21.48%, net +0.409%` vs **`rImb1h 18+`: `opp12 = 7.95%, net -1.056%, dirNet -1.107%`**.
- **Late vol-expansion & stretch bimodality:** `71.8%` (`1,222/1,702`) fire at `bbPct7d ∈ [0.85, 1.00]`; `chg24 8–18%` loses `-0.842%` (`dirNet -1.132%`), while `chg24 30%+` hits **`45%` SL rate** (`med -7.944%`).
- **Exit give-back / tail bleed:** `SL` exits (`11.1%`) average `-16.514%` (`dirNet -17.10%`) despite **`avgMfe = +5.96%`**; `TIME` exits reach **`avgMfe = +11.00%`** yet finish `med -1.224%`.
- **Liquidity / regime fragility:** `5–20M` loses `-1.244%` (`dirNet -1.503%`), `OUTSIDE_TOP18` loses `-1.297%`, `flPct 5–15%` hits `25.3%` SL rate (`-1.849%`), `2025-11` loses `-2.873%`, `2026-03` loses `-2.473%`.
- **R1 `top_100` hindsight & drift:** `TRAIN`-frozen cut `76.02` → `TRAIN +2.50% (dir +1.16%)`, **`DEV -2.74% (dir -3.90%)`**, **`HOLDOUT_INT +1.15% (dir -1.08%, fund +2.24%)`**.
- **Cap & MTM kill gap:** `realizedKill15` tripped at `n=439`; MAE-implied MTM proxy tripped at **`n=271`** (`168` trades earlier!). `HOLDOUT_INT` had `15/16` censored trades inside the final 48h archive boundary.

## 2. Three Bounded Preregistered Tests

### Test 1 — `A4` Watch Rank → Causal Demand Persistence / Failed-Breakout Confirmation
- **Watch pool:** `EARLY_A4` (`scA4 >= 60 ∧ fund8hEq <= 0.00025`).
- **Primary (`T1_PERSIST_W4`):** over next `W = 4` closed `15m` bars (`[t_w+1 .. t_w+4]`):
  - `≥ 3/4` closed bars with `realTakerImb15m > 0`, AND `realTakerImb1h_confirm ∈ [0, 18]` (rejecting climax exhaustion `> 18%`).
  - `min(low[t_w+1..t_w+4]) >= low[t_w] * 0.995`, `close[confirm] >= close[t_w]`, and `(close[confirm]/close[t_w] - 1) <= +4.0%`.
  - **Executable entry:** next `1m` open AFTER confirming bar close (`execTs = barOpenTs[confirm] + 15m`).
- **Ablation & nearby plateau:** `T1_HOLD_NO_CAP` (drops `rImb1h <= 18`), `T1_PERSIST_W2` (`2/2` bars), `T1_PERSIST_W8` (`≥5/8` bars).
- **Matched frequency:** evaluate `T1_PERSIST_W4` using causal `TRAIN`-frozen `scA4` cut matching unchanged `A4_SMOOTH_EQ1H` rate (applied blind to `DEV`/`HOLDOUT_INT`).

### Test 2 — Causal Price-Overstretch & R:R Viability (vs Blindly Raising Score)
- **Base:** unchanged `A4_SMOOTH_EQ1H`.
- **Primary (`T2_STRETCH_RR`):**
  - Overstretch guard: `z48h < 2.0 ∧ distVwap24Atr <= 2.5 ∧ chg24 <= 20`.
  - Causal risk `slDist = clamp(max(0.05, (c - min(low_12h)*0.998)/c), 0.05, 0.15)` (with `atr1hPct >= 1.2` floor so fees `0.40%` stay `<= 10%` of risk).
  - R:R viability: `((high7d - c)/c >= 1.5 * slDist) ∨ bbPct7d <= 0.65` (rejects exhausted high-vol breakouts at `bbPct7d > 0.65` with `< 1.5R` room to prior 7d high!).
- **Comparison arm:** `T2_BLIND_SCORE74` (`scA4 >= 74`, tests blindly raising score instead of structure!).
- **Nearby plateau:** `z48h < {1.5, 2.0, 2.5}` and `rrMin ∈ {1.2, 1.5, 2.0}`.

### Test 3 — Unchanged `A4_SMOOTH_EQ1H` Trigger with Structure/Time-Aware Exits (Exit Isolation)
- **Exact same `A4_SMOOTH_EQ1H` entry timestamps.** Only exit rules vary (`1m` conservative, `SL`-before-`TP`, gap fill, `2%` overshoot, `0.40%` RT + `2×` stress `0.80%` RT / `4%` SL):
  - `E0_BASE_48H_SL15`: `48h`, `SL -15%`, no TP (R1 baseline).
  - `E1_TIME_24H_SL10`: `24h`, `SL -10%`, no TP.
  - `E2_STRUCT_ATR_TRAIL`: structural SL `clamp(max(low12h*0.998, ePx - 2.5*atr1h), ePx*0.85, ePx*0.95)`; after prior closed `1m` bar reaches `+1.5R`, trail for **next** `1m` bar at `max(ePx*1.004, peakSoFar * (1 - clamp(2.0*atr1h/ePx, 0.04, 0.12)))`; max hold `48h`.
  - `E3_PARTIAL_BE_48H`: scale out 50% at `+2.0R` (same `E2` structural `R`), move remaining 50% SL to `ePx * 1.004` strictly starting **next `1m` bar**, hold remainder to `48h`.
- **Nearby plateau:** `E2` trail activation `{1.0R, 1.5R, 2.0R}`, `E3` partial target `{1.5R, 2.0R, 2.5R}`.

## 3. Common Sizing, Kill Switch, Controls & Stress
- **Equal fixed-risk (primary):** `$1,000` start, `riskUsd = $10` (`1%`), `notional = min($250, $10 / slDistFrac)`, max `10` concurrent, max gross `$1,000`, deterministic tie-break `qv24 DESC, sym ASC`. Also report fixed `$100` notional secondary.
- **Primary permanent `15%` MTM kill ON:** evaluated at every `15m` mark (conservative adverse open-bar low mark AND close mark reported!), permanently blocks new entries if `mtmEq <= $850` OR `peakMtmDd >= 15%`. Uncapped results explicitly tagged `UNCAPPED_DIAGNOSTIC`.
- **Controls:** unchanged `A4_SMOOTH_EQ1H`, `BASE_SIMPLE_MOM`, and **`CTRL_RAND_MATCHED`** (`month × isHighVol × qv24Tier × btcRet4hSign`, single-venue `BINANCE_ARCHIVE`).
- **Metrics:** separate **pure directional net (`price+fee`)** vs **carry-inclusive net (`price+fund+fee`)**, signal metrics separate from portfolio P&L, `2×` costs, `EX-TOP-5%`, `EX-TOP-10-COINS`, month/regime breakdown, episode matching, true fills vs signals, `censored` counts, 5d-clustered `t`-stats, `DSR(N_trials)`, purged `TRAIN / DEV / HOLDOUT_INT` (`48h` purge).
