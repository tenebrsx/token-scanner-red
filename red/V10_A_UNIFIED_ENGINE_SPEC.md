# Trade Reviewer v10-A Unified Shadow Execution Engine Specification (`v10-A-UNIFIED`)

**Status:** Frozen Champion Architecture (`v9-UNIFIED-C3M2` + `EX1-STRICT-5B` 3m Post-Only Maker Execution + Leg 4 `EUPHORIA_S4` `EXTREME_FR_BLEED_S` at `1.0x`)  
**Default Mode:** `PAPER_SANDBOX` (`LIVE_TRADING: false` hard-locked)  
**Module:** `red/v10UnifiedEngine.js` | **Poker-8 Model Artifact:** `red/poker8ModelArtifact.json` | **Offline Verification:** `red/verify_v10_unified_engine.mjs` | **State Schema:** `v10-a-unified-1`

## 1. Validated 15-Month Unseen OOS & Tail-Risk Performance (`2025-10` to `2026-12`)

| Metric | `v10-A` (Frozen Champion) | `v9-UNIFIED-C3M2` (Prior Control) | Delta |
| :--- | :---: | :---: | :---: |
| **Total Trades (`seed=123`) / Monthly Avg** | **456** (`30.4`/mo) | 390 (`26.0`/mo) | +66 (+4.4/mo) |
| **REAL Net Return (`25b` M / `40b` T / `25b` Lim)** | **+226.9%** | +174.8% | +52.1 pts |
| **STRESS Net Return (`45b` M / `70b` T / `50b` Lim)** | **+187.2%** | +135.7% | +51.5 pts |
| **STRESS Max Drawdown / Calmar / Sharpe** | **11.82% / +11.88 / +3.21** | 11.95% / +8.70 / +2.90 | -0.13% DD / +3.18 Calm |
| **BRUTAL Net Return (`85b` M / `120b` T / `120b` Lim)** | **+117.0%** | +78.8% | +38.2 pts |
| **Drop Top-1 Month / Drop Top-3 Coins (STRESS)** | **+122.5% / +110.1%** | +86.0% / +85.3% | +36.5 / +24.8 pts |
| **Peak Gross Exposure (`<= 150%` hard cap)** | **149%** | 149% | Flat |
| **20-Seed MC Wins vs `v9` & `v9+EX1` (STR/Calm/BRUT)** | **20/20 / 20/20 / 20/20** | BASE | Unanimous |
| **2,000-Trial MBB STRESS `5d`: P(>0%) / p05 / p50** | **100.0% / +77.7% / +181.5%** | 100.0% / +52.8% / +128.8% | +24.9 / +52.7 pts |
| **2,000-Trial MBB STRESS `10d`: p99 MaxDD / P(DD>25%)** | **20.1% / 0.10%** | 20.8% / 0.20% | -0.7% DD / -0.10% |
| **2,000-Trial MBB BRUTAL `5d`: P(>0%) / p05 / p99 DD** | **99.8% / +36.5% / 25.0%** | 99.2% / +18.8% / 25.2% | +17.7 pts p05 |

## 2. Unified 10-Slot Capital Pool & 4-Leg Architecture

All four orthogonal legs share a single `maxSlots: 10` equity pool (`openPositions.length + pendingLimits.length + pendingEx1Orders.length <= 10`) with a hard **`150%` gross portfolio exposure cap** (`openNotional + pendingLimitsNotional + pendingEx1Notional + newOrderNotional <= 1.50 * currentEquity`). Orders exceeding remaining headroom are trimmed to exact headroom (`grossCapTrims`) or blocked when headroom `<= $10` (`grossCapBlocks`). One active/pending order per symbol at any time. `CALM_L` is permanently disabled.

1. **Leg 1 — `FLUSH_L` (BTC Capitulation Long, Priority `0`):**
   - **Gates:** `btc4h < -3%` OR `btc24 < -6%`, `qv24 >= $5M`, `v6` ML `>= q75` (`0.42929`).
   - **Sizing:** `0.85x` mild flush / `1.40x` deep capitulation (`btc4h < -5%` or `btc24 < -8%`), scaled by the `M2` Poker-8 overlay (`[0.80x, 1.20x]`).
   - **Entry & Exits:** `EX1-STRICT-5B` 3m Post-Only Buy @ `sig_close` -> `t+4m` Market Taker fallback. SL `-12%`, TP `+25%`, **24h (`96` bars) `< +3.0%` stagnation exit**, `48h` max hold, `8h` cooldown, `Pace2` LONG (`max 2` per rolling `4h`).
2. **Leg 2 — `SQ_BLEED` (Squeeze-Trap Bounce Fade Short, Priority `1`):**
   - **Gates:** `SQUEEZE_TRAP + chg24 < 0 + !isBlockedSL + btcVsEma30 < 0`, `qv24 >= $10M`, natural-zero 45m green bounce (`close[k] > close[k-3]`).
   - **Sizing:** `1.50x` base slot, scaled by the `M2` Poker-8 overlay (`[0.80x, 1.20x]`).
   - **Entry & Exits:** `EX1-STRICT-5B` 3m Post-Only Sell @ `sig_close` -> `t+4m` Market Taker fallback. SL `+8%`, TP `-16%`, **12h (`48` bars) `< +3.0%` stagnation exit**, `24h` max hold, `4h` cooldown, `Pace2` SHORT (`max 2` per rolling `4h`).
3. **Leg 3 — `INV8H_REVERSAL` (`STRONG_SHORT -> LONG`, Priority `0`):**
   - **Gates & Sizing:** `qv24 >= $5M`, untouched `1.50x` base slot (no Poker-8 overlay).
   - **Entry & Exits:** Resting `-0.50 * ATR` Buy-Limit (pullback capped at `8%`, `16`-bar / `4h` TTL, active strictly starting 15m bar `t+1`), `rawSl` and `tp2D` recalculated from `fillPrice` (fill-bar SL check enforced), `8h` (`32` bars) max hold, `4h` cooldown.
4. **Leg 4 — `EUPHORIA_S4` (`EXTREME_FR_BLEED_S` Short, Priority `1`):**
   - **Gates:** Excludes `BTCUSDT`, `qv24 >= $10M`, **HARD FLOOR `frBps >= +15.0`** (constructor throws if loosened below `+15.0 bps`—`+12 bps` flips negative due to `+10 bps` neutral funding), `ret24h >= +15.0%`, strictly causal 45m momentum stall (`close[k] < close[k-3]`), `atr14 > 0`.
   - **Sizing:** Untouched `1.00x` base slot (no Poker-8 overlay).
   - **Entry & Exits:** Passive Maker Sell-Limit `close[k] + 0.25 * ATR14` (`16`-bar / `4h` TTL, strict trade-through `high > limitPrice`, active strictly starting 15m bar `t+1`), SL `+10%`, TP `-20%`, **24h (`96` bars) `< +3.0%` stagnation exit**, `48h` (`192` bars) max hold, `24h` per-symbol cooldown, `Pace2` S4 (`max 2` per rolling `4h`).

## 3. Exact Entry / Limit Queue-Clearance & TTL Fallback Rules

- **`EX1-STRICT-5B` (`FLUSH_L` & `SQ_BLEED`):**
  - **Live Placement Latency Boundary:** Must fire immediately on the 15m candle-close WebSocket event (`< 2–5s`). A `+1m` polling delay destroys the maker edge (`-14.2 bps` saved, `1/20` STRESS seeds).
  - **Queue-Clearance Rule (Minutes `1..3`):** Resting Post-Only order at `limitPrice = signalClose` (`0.00 * ATR`) is evaluated on each closed 1-minute bar (`onClosed1mBarUpdate`):
    - **LONG fills as Maker iff** `bar1m.low <= limitPrice * (1 - 5 / 10_000)` (`5 bps` trade-through).
    - **SHORT fills as Maker iff** `bar1m.high >= limitPrice * (1 + 5 / 10_000)` (`5 bps` trade-through).
    - **Conservative Fill Price:** Capped at `limitPrice` (`signalClose`) with `makerFeeBpsPerSide = 5 bps` and `entrySlipBps = 0`. Fill-bar SL check (`SL_FILL_BAR`) is enforced immediately; TP on fill bar is never allowed.
  - **TTL -> Market Taker Fallback (Minute `4`):** If still unfilled after `ex1WaitMins = 3` closed 1m bars, the order transitions to `TAKER_FALLBACK_PENDING` and executes as a Market Taker on minute 4 at `bar1m.open` (`takerFeeBpsPerSide = 20 bps`, realized slippage vs. `signalClose` logged).
  - **Missing 1m Feed Safety Fallback:** If the next 15m bar closes (`onClosedBarMarketUpdate`) while an `EX1` order is still pending (e.g., 1m WebSocket dropout), the engine flushes it conservatively as a Market Taker at the 15m bar open/close so zero orders ever hang.
- **`EUPHORIA_S4` Passive Sell-Limit (`+0.25 * ATR14`):**
  - Placed at 15m bar `t` close; active strictly starting bar `t+1` (`barCloseTs > placedTs`).
  - **Strict Trade-Through Fill:** Fills as Maker (`5 bps`) iff `bar.high > limitPrice` (strict `>`, never exact touch). Fill price = `Math.max(bar.open, limitPrice)`. Conservative fill-bar SL check (`bar.high >= slPrice` -> `SL_FILL_BAR`) enforced.
  - **TTL:** Expires cleanly after `16` closed 15m bars (`4h`) with zero fallback chase.
- **`INV8H_REVERSAL` Passive Buy-Limit (`-0.50 * ATR`, `8%` pullback cap):**
  - Placed at 15m bar `t` close; active strictly starting bar `t+1`. Fills as Maker (`5 bps`) iff `bar.low <= limitPrice` at `Math.min(bar.open, limitPrice)`. Fill-bar SL check enforced; expires cleanly after `16` closed 15m bars (`4h`).

## 4. Missing-Feature Imputation Fallbacks (`ridge.mu[i]`) & `Poker-8` Overlay

- **`scoreV10MlLong` (`FLUSH_L` ML Gate):** Any `null`, `undefined`, `''`, or non-finite feature is imputed strictly to `model.ridge.mu[i]` (never `0`), guaranteeing exact standardized z-score `0.0` in Ridge and zero GBDT split corruption.
- **`scorePoker8Overlay` (`FLUSH_L` & `SQ_BLEED`, `red/poker8ModelArtifact.json`):**
  - Uses only the 8 positioning/regime features (`btcVsEma30`, `btcVsEma7`, `btc24`, `distEma7d`, `whaleLS`, `retailLong`, `oiChg1h`, `frBps`) with smooth bounded multiplier `1.0 + 0.20 * Math.tanh(z_causal)` (`[0.80x, 1.20x]`).
  - **Partial Missingness:** Any missing/non-finite subset of the 8 features is imputed strictly to `legModel.ridge.mu[i]`.
  - **Complete Metadata Absence / Unloaded Artifact:** When all 8 features are missing/non-finite (`finiteCount === 0`) or no model is loaded, returns exact `zCausal === 0.0 -> pokerMult === 1.00` (`fallbackNeutral: true`).

## 5. Risk, Friction & Execution Guardrails

- **Rolling Friction Circuit Breaker:** Halts all new entries if average realized round-trip friction across the rolling `25` closed trades exceeds `85 bps` (breakeven ceilings: `FLUSH_L 242b`, `SQ_BLEED 183b`, `INV8H_REVERSAL 427b`, `EUPHORIA_S4 254b`).
- **Hard `25.0%` Drawdown Kill-Switch:** Trips at `>= 25.0%` peak-to-trough equity drawdown (realized + mark-to-market unrealized), immediately cancelling all resting `pendingLimits` AND `pendingEx1Orders` and halting all new entries.
- **Atomic Persistence & Hard Constructor Safety Locks:** Atomic tmp-plus-rename JSON state snapshots (`v10-a-unified-1`), structured JSONL audit logging, and constructor safety locks throwing if `LIVE_TRADING: true` is passed without a verified `liveAdapter` or if `s4MinFundingBps < 15.0`.
