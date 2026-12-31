# `v10-B` Unified Engine Specification (`C5: V10-Q5-N100-MTP`, Frozen Offline Artifact)

**Status:** Frozen Offline Research & Paper Artifact (`LIVE_TRADING: false` hard-locked)  
**Engine Implementation:** `red/v10UnifiedEngine.js` (`schemaVersion: 'v10-b-unified-1'`, `ENGINE_VERSION: 'v10-B-UNIFIED'`)  
**Offline Verification Suite:** `red/verify_v10_unified_engine.mjs` (`17/17` unit tests passing, zero HTTP servers)  
**Frozen Model Artifact:** `red/poker8ModelArtifact.json` (zero-leakage 2025-05..09 train fold)  
**Final Bootstrap Seal:** `red/V10_B_FINAL_BOOTSTRAP.md` (`red/redteam_bootstrap_v10b.py`)

## 1. Upgrade Delta: `v10-A` -> `v10-B` (`C5`)

`v10-B` locks in three independently audited, zero-lookahead upgrades on top of `v10-A` while preserving every core signal, model artifact, and safety breaker:

1. **`N100` Single-Direction Net Exposure Cap (`maxSingleSideNetExposureFrac = 1.00`):** Caps total open Long notional at `100%` of equity and total open Short notional at `100%` of equity, alongside the `150%` two-sided gross exposure cap (`maxGrossExposureFrac = 1.50`). Partially trims an incoming leg if remaining single-side capacity is positive (`>= minNotional`) and blocks if `<= 0`. Preserves balanced two-sided hedging up to `150%` gross while preventing single-direction crash/squeeze pileups (`2026-02-07`, `2026-12-04..05`).
2. **`TP-Q5` 1-Minute Post-Only Maker Take-Profit (`makerTpEnabled = true`, `makerTpQueueClearBps = 5`):** On `FLUSH_L` (`+25%`), `SQ_BLEED` (`-16%`), and `EUPHORIA_S4` (`-20%`), rests a Post-Only Maker Take-Profit limit order at `tpPrice` evaluated on native 1-minute closed bars. Requires strict **`>= 5 bps` trade-through queue clearance** beyond `tpPrice` (`high >= tpPrice * 1.0005` for Longs; `low <= tpPrice * 0.9995` for Shorts) before crediting a `TP_MAKER` exit (`5 bps` Maker exit fee instead of Taker exit fee). If price touches `tpPrice` within `0–4 bps` without clearing `5 bps`, the engine logs a `missedTpTouch` event, does **not** falsely close the position on 15m bar overlap, and leaves the position subject to subsequent Stop-Loss, Stagnation, or Time exits.
3. **`S4-1M-Q5` Native 1-Minute `EUPHORIA_S4` Queue Clearance (`s4QueueClearBps = 5`, `s4TtlMinutes = 240`):** Evaluates `EUPHORIA_S4` passive Sell-Limits (`+0.25 * ATR14`) on native 1-minute closed bars starting at minute `t + 1`. Requires strict **`>= 5 bps` trade-through** (`high >= limitPrice * 1.0005`) to fill Maker, checks `high >= slPrice` strictly minute-by-minute on and after the fill minute (eliminating 15m fill-then-stop ordering ambiguity), and expires cleanly after `240` 1-minute bars (`4h`) with zero Taker chase.

## 2. Hard Safety Locks & Isolation

- **`LIVE_TRADING: false` Default & Hard Guard:** `V10UnifiedEngine` defaults to `LIVE_TRADING: false`. Attempting to instantiate with `LIVE_TRADING: true` without an explicit `liveAdapter` throws immediately.
- **No Server / No Production Touch:** Pure deterministic ES/CommonJS module with zero HTTP listeners, zero timers, and atomic temp-file-plus-rename persistence (`*.tmp.<pid>.<ts>` -> `fs.renameSync`).
- **Frozen `EUPHORIA_S4` Funding Floor:** Constructor enforces `s4MinFundingBps >= 15` (throws if lowered below `15 bps`).
- **`CALM_L` Permanently Disabled:** Long entries outside a BTC Flush regime (`!isBtcFlush`) are structurally blocked (`CALM_L_PERMANENTLY_DISABLED`).

## 3. Four-Leg Architecture & Execution Rules

| Leg | Direction | Regime & Trigger | Base Size & Overlay | Entry Execution & Queue Clearance | Exit & Stagnation Rules |
| :--- | :---: | :--- | :--- | :--- | :--- |
| **`FLUSH_L`** | LONG | BTC Flush (`btcDrop <= -3.5%` / `btcFlush`), `drop4h <= -10%`, `volZ`, `rsi14` | `1.00x` (`12%` equity) * Poker-8 `[0.80x, 1.20x]` | **`EX1-STRICT-5B`**: 1m passive Buy-Limit (`sig_close - 0.05*ATR14`), `3m` TTL, requires `low <= lim * 0.9995` (`>= 5 bps` clearance), fill capped at `sig_close`. Minute `4` Market Taker fallback if un-cleared. | `TP +25%` (`TP-Q5` 1m Maker-TP `>= 5 bps` beyond `tpPrice`), `SL -12%`, Stagnation `< +3.0%` at `96` 15m bars (`24h`), Max Hold `192` bars (`48h`). |
| **`SQ_BLEED`** | SHORT | Squeeze Exhaustion (`pump4h >= +15%`, negative funding exhaustion) | `1.00x` (`12%` equity) * Poker-8 `[0.80x, 1.20x]` | **`EX1-STRICT-5B`**: 1m passive Sell-Limit (`sig_close + 0.05*ATR14`), `3m` TTL, requires `high >= lim * 1.0005` (`>= 5 bps` clearance), fill floored at `sig_close`. Minute `4` Market Taker fallback if un-cleared. | `TP -16%` (`TP-Q5` 1m Maker-TP `>= 5 bps` beyond `tpPrice`), `SL +10%`, Stagnation `< +3.0%` at `48` 15m bars (`12h`), Max Hold `96` bars (`24h`). |
| **`INV8H_REVERSAL`** | LONG | Post-crash 8h inverted reversal setup | `1.50x` (`18%` equity), fixed (`1.00x` overlay) | Passive Buy-Limit at `sig_close - 0.50*ATR14`, active `t + 1`, `16` 15m-bar (`4h`) TTL, `8%` max distance cap. Expires cleanly if unfilled (no Taker chase). | `TP +18%`, `SL -10%`, Max Hold `96` bars (`24h`). |
| **`EUPHORIA_S4`** | SHORT | Extreme Euphoria (`frBps >= +15 bps`, overheated 4h/24h rally) | `1.00x` (`12%` equity), fixed (`1.00x` overlay) | **`S4-1M-Q5`**: 1m passive Sell-Limit at `sig_close + 0.25*ATR14`, active minute `t + 1`, `240` 1m-bar (`4h`) TTL, requires `high >= lim * 1.0005` (`>= 5 bps` clearance). Minute-by-minute SL check on/after fill minute. Expires cleanly at `240m` (no Taker chase). | `TP -20%` (`TP-Q5` 1m Maker-TP `>= 5 bps` beyond `tpPrice`), `SL +12%`, Stagnation `< +3.0%` at `96` 15m bars (`24h`), Max Hold `192` bars (`48h`). |

## 4. Exact Fallback & Imputation Rules

- **`EX1-STRICT-5B` TTL & Missing-1m Fallback:**
  1. During minutes `1..3` after signal close, a Maker fill requires strict `5 bps` trade-through (`low <= limitPrice * 0.9995` for Long; `high >= limitPrice * 1.0005` for Short). A `0–4 bps` touch does **not** fill.
  2. If un-cleared after `3` closed 1m bars, minute `4` executes a Market Taker fallback at `bar.open` (plus Taker slippage/fee).
  3. If the 1-minute bar feed is unavailable on a given candle (`fallback15mBar`), `EX1` degrades gracefully to conservative 15m execution with an immediate fill-bar Stop-Loss check (`SL_FILL_BAR`).
- **`TP-Q5` Missed-TP & Fallback Handling:**
  1. On 1m bars, `TP_MAKER` triggers only when `high >= tpPrice * 1.0005` (Long) or `low <= tpPrice * 0.9995` (Short).
  2. If `high >= tpPrice` (Long) or `low <= tpPrice` (Short) without clearing the `5 bps` buffer, `pos.missedTpTouches += 1` is recorded and the position stays open.
  3. On 15m bar updates, when `makerTpEnabled` is active for `FLUSH_L`, `SQ_BLEED`, or `EUPHORIA_S4`, 15m bars **never** credit a TP exit (preventing false Maker credit on un-cleared touches); only `SL`, `STAG`, and `TIME` are evaluated on 15m bars, while `TP_MAKER` is exclusively settled by 1m bars.
- **Missing-Feature Imputation (`ridge.mu[i]`):**
  - When computing the Poker-8 Ridge sizing overlay (`[0.80x, 1.20x]`), any `null`, `undefined`, or non-finite feature `x[i]` is strictly imputed with the frozen training-fold mean `ridge.mu[i]` (zero standardized contribution: `(ridge.mu[i] - ridge.mu[i]) / ridge.sigma[i] = 0`).
  - If all Poker-8 features are absent or invalid, the overlay returns exact `1.00x` neutral sizing.

## 5. Portfolio Risk Guardrails & Circuit Breakers

1. **Single-Direction Net Exposure Cap (`N100`):** `longNotional <= 1.00 * equity` and `shortNotional <= 1.00 * equity`.
2. **Two-Sided Gross Exposure Cap (`150%`):** `longNotional + shortNotional <= 1.50 * equity`.
3. **Rolling Friction Circuit Breaker (`85 bps`):** Computes realized round-trip friction (fees + slippage) over the trailing `25` closed trades. If rolling mean exceeds `85 bps`, trips `frictionBreakerTripped = true` and blocks all new entries across all 4 legs until explicitly reset.
4. **Hard Peak-to-Trough Drawdown Kill-Switch (`25.0%`):** Tracks running `peakEquity`. If `(peakEquity - equity) / peakEquity >= 0.25`, sets `killSwitchTripped = true`, immediately cancels all `pendingLimits` and `pendingEx1Orders`, and halts all new entries.

## 6. Sealed OOS Performance, Funding Verification & 2,000-Trial MBB (`2025-10` to `2026-12`)

- **100% Real Perpetual Funding Verified (`red/V10_FUNDING_CARRY_REPORT.md`):** All headline `v10-B` numbers are already **net of 100% actual historical Binance UM `1h/4h/8h` funding settlements** (`455/455` trades covered; net funding carry `-45.14 bps` / `-$553.07` across the 15-month window; `SQ_BLEED` negative funding is structurally embedded in its squeeze-exhaustion alpha and must not be filtered out).
- **Control Anchor (`seed=123`, `N=455`, 15 OOS months):**
  - **REAL (`25b M / 40b T / 25b Lim`):** **`+255.5%`**, `MaxDD 9.26%`, `Calmar +20.20`, `Sharpe +3.81`, `PF 1.57`
  - **STRESS (`45b M / 70b T / 50b Lim`):** **`+217.0%`**, `MaxDD 9.83%`, `Calmar +16.37`, `Sharpe +3.50`, `PF 1.51`
  - **BRUTAL (`85b M / 120b T / 120b Lim`):** **`+143.4%`**, `MaxDD 12.17%`, `Calmar +9.00`, `Sharpe +2.77`, `PF 1.36`
  - **20-Seed Consistency (`MC20`):** `STRESS` median **`+200.2%`** (`[+172.1%..+223.4%]`), `MaxDD` median **`10.11%`** (worst seed `10.82%`), `20/20` seeds beating `v10-A` on Return, MaxDD, and Calmar.
- **2,000-Trial Moving Block Bootstrap (`red/V10_B_FINAL_BOOTSTRAP.md`):**
  - **STRESS `5d` Block:** `P(>0%) = 100.0%`, `p05 Net = +89.0%` (`+11.3%` vs `v10-A`), `p50 Net = +210.6%` (`+29.1%`), `p95 DD = 15.8%`, `p99 DD = 19.6%` (`-1.4%`), `P(DD > 25%) = 0.10%` (`-0.15%`).
  - **STRESS `10d` Block:** `P(>0%) = 100.0%`, `p05 Net = +83.7%` (`+10.5%` vs `v10-A`), `p50 Net = +204.8%` (`+27.0%`), `p95 DD = 15.6%`, `p99 DD = 18.3%` (`-1.9%`), `P(DD > 25%) = 0.00%` (`-0.10%`, `0/2000` breaches).
  - **BRUTAL `5d` Block:** `P(>0%) = 100.0%`, `p05 Net = +49.5%` (`+13.1%` vs `v10-A`), `p99 DD = 23.6%` (`-1.4%`), `P(DD > 25%) = 0.50%` (`-0.55%`).
  - **BRUTAL `10d` Block:** `P(>0%) = 99.8%`, `p05 Net = +46.0%`, `p99 DD = 24.0%` (`-2.1%`), `P(DD > 25%) = 0.70%` (`-0.90%`).
