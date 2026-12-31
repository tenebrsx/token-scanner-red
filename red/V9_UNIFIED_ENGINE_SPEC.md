# Trade Reviewer v9 Unified Shadow Execution Engine Specification (`v9-UNIFIED-C3M2`)

**Status:** Frozen Champion Architecture (`C3M2`: Edge-Weighted Allocation + `M2` Poker-8 Bet-Sizing Overlay + Hard `150%` Gross Cap + Causal Stagnation Exits)  
**Default Mode:** `PAPER_SANDBOX` (`LIVE_TRADING: false` hard-locked)  
**Module:** `red/v9UnifiedEngine.js` | **Poker-8 Model Artifact:** `red/poker8ModelArtifact.json` | **Offline Verification:** `red/verify_v9_unified_engine.mjs` | **State Schema:** `v9-unified-c3m2-1`

## 1. Validated 15-Month Unseen OOS Performance (`2025-10` to `2026-12`)

| Metric | `v9-UNIFIED-C3M2` (`M2` Winner) | `v9-UNIFIED-C3` (`M0` Control) | `M2-INV` (Inverted Placebo) | `M2-FLAT` (Flat Leverage Placebo) |
| :--- | :---: | :---: | :---: | :---: |
| **REAL Net Return (`40b`/`25b`)** | **+174.8%** | +158.5% | +142.8% | +160.9% |
| **STRESS Net Return (`70b`/`50b`)** | **+135.7%** | +122.8% | +110.4% | +124.5% |
| **STRESS Max Drawdown** | **11.95%** | 12.65% | 13.34% | 12.81% |
| **STRESS Calmar Ratio** | **+8.70** | +7.49 | +6.42 | +7.48 |
| **STRESS Annualized Sharpe** | **+2.90** | +2.86 | +2.77 | +2.86 |
| **BRUTAL `120 bps` Net Return** | **+78.8%** | +70.6% | +62.6% | +71.3% |
| **+1 Bar Delay + `120 bps`** | **+55.7%** | +50.8% | +45.8% | +51.2% |
| **Drop Top-3 Coins (STRESS)** | **+85.3%** | +69.8% | +65.7% | +70.7% |
| **Peak Gross Exposure** | **149%** (`<= 150%` cap) | 138% | 128% | 140% |
| **20-Seed MC Wins vs `C3` (STR / Calm / 120b)** | **20/20 / 20/20 / 20/20** | BASE | 0/20 / 0/20 / 0/20 | 20/20 / 0/20 / 20/20 |

## 2. Unified 10-Slot Capital Pool & `C3M2` Leg Architecture

All three orthogonal legs share a single `maxSlots: 10` equity pool (`openPositions.length + pendingLimits.length <= 10`) with a hard **`150%` gross portfolio exposure cap** (`openNotional + pendingNotional + newOrderNotional <= 1.50 * currentEquity`). Orders exceeding remaining headroom are trimmed to exact headroom (`grossCapTrims`) or blocked when headroom `<= $10` (`grossCapBlocks`). `CALM_L` is permanently disabled.

1. **Leg 1 — `FLUSH_L` (BTC Capitulation Long):**
   - **Gates:** `btc4h < -3%` OR `btc24 < -6%`, `qv24 >= $5M`, `v6` ML `>= q75` (`0.42929`, strict `ridge.mu[i]` imputation).
   - **Base Sizing:** `0.85x` mild flush / `1.40x` deep capitulation (`btc4h < -5%` or `btc24 < -8%`), scaled by the `M2` Poker-8 overlay (`[0.80x, 1.20x]`).
   - **Exits & Throttle:** Market Buy, SL `-12%`, TP `+25%`, **24h (`96` bars) `< +3.0%` stagnation exit**, `48h` max hold, `8h` cooldown, `Pace2` LONG (`max 2` per rolling `4h`).
2. **Leg 2 — `SQ_BLEED` (Squeeze-Trap Bounce Fade Short):**
   - **Gates:** `SQUEEZE_TRAP + chg24 < 0 + !isBlockedSL + btcVsEma30 < 0`, `qv24 >= $10M`, natural-zero 45m green bounce (`close[k] > close[k-3]`).
   - **Base Sizing:** `1.50x` base slot, scaled by the `M2` Poker-8 overlay (`[0.80x, 1.20x]`).
   - **Exits & Throttle:** Market Sell, SL `+8%`, TP `-16%`, **12h (`48` bars) `< +3.0%` stagnation exit**, `24h` max hold, `4h` cooldown, `Pace2` SHORT (`max 2` per rolling `4h`).
3. **Leg 3 — `INV8H_REVERSAL` (`STRONG_SHORT -> LONG` Reversal):**
   - **Gates & Entry:** `qv24 >= $5M`, resting `-0.50 * ATR` Buy-Limit (pullback capped at `8%`, `16`-bar / `4h` TTL, active strictly starting bar `t+1`).
   - **Sizing:** Untouched `1.50x` base slot (`equity / 10 * 1.50`, no Poker-8 overlay).
   - **Exits & Throttle:** `rawSl` and `tp2D` recalculated strictly from `fillPrice` (fill-bar SL check enforced), `8h` max hold, `4h` cooldown.

## 3. `M2` Poker-8 Bet-Sizing Overlay (`red/poker8ModelArtifact.json`)

- **Feature Set (Zero Candlestick Noise):** `btcVsEma30`, `btcVsEma7`, `btc24`, `distEma7d`, `whaleLS`, `retailLong`, `oiChg1h`, `frBps`.
- **Architecture:** Frozen L2 Ridge + Shallow Stumps (`FLUSH_L`: `n_train=23,770`, `alpha=300`, `35` stumps, `45%/55%`; `SQ_BLEED`: `n_train=468`, `alpha=500`, `20` stumps, `50%/50%`) trained on Triple-Barrier Clean-Unwind targets (`y_clean`) and recentered to each leg's distribution (`z_causal = (ens - recenter.median) / recenter.sd`).
- **Smooth Bounded Multiplier:** `pokerMult = 1.0 + 0.20 * Math.tanh(z_causal)` (`[0.80x, 1.20x]`), zero trade removal.
- **Imputation & Neutral Fallback:** Partial missing features are imputed strictly to `ridge.mu[i]`; when metadata is absent (all 8 features missing/non-finite) or no model is loaded, the scorer returns exact `zCausal === 0.0 -> pokerMult === 1.00`.

## 4. Risk, Friction & Execution Guardrails

- **Rolling Friction Circuit Breaker:** Halts new entries if average realized round-trip friction across the rolling `25` closed trades exceeds `85 bps` (breakeven ceilings: `FLUSH_L 242 bps`, `SQ_BLEED 183 bps`, `INV8H_REVERSAL 427 bps`).
- **Hard Drawdown Kill-Switch:** Trips at `>= 25.0%` peak-to-trough equity drawdown (calibrated to 99th-percentile block bootstrap), immediately cancelling resting `INV8H_REVERSAL` limit orders and halting new entries.
- **Atomic Persistence & Safety Lock:** Atomic tmp-plus-rename JSON state snapshots (`v9-unified-c3m2-1`), structured JSONL audit logging, and a constructor safety lock throwing if `LIVE_TRADING: true` is passed without a verified `liveAdapter`.
