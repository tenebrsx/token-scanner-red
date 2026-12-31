# Trade Reviewer `v10-C` Unified Shadow Execution Engine Specification (`V10B+BOTH-RAW`)

**Engine File:** `red/v10UnifiedEngine.js` (`engineLabel: 'v10-C-UNIFIED'`, `schemaVersion: 'v10-c-unified-1'`)  
**Verification Suite:** `red/verify_v10_unified_engine.mjs`  
**Execution Mode:** Hard-locked `LIVE_TRADING: false` (`PAPER_SANDBOX` only). Attempting to set `LIVE_TRADING: true` without an explicitly verified `liveAdapter` throws a hard `SAFETY LOCK` error.  
**Control Anchor Retained:** Sealed `v10-B` (`V10-Q5-N100-MTP`, 4 legs) remains untouched in our research baselines and audit logs.

## 1. Architecture Overview (6 Orthogonal Legs, 10-Slot Unified Pool)

`v10-C` promotes `V10B+BOTH-RAW` by adding two native 1-minute queue-cleared (`1M-Q5`) `-0.50 * ATR` Buy-Limit legs (`SL48_LIM` and `FLIPS_INV8H`) alongside `v10-B`'s four existing legs under the same `10`-slot equity pool, `150%` two-sided gross cap, `N100` (`100%`) single-direction net exposure cap, `85 bps` rolling 25-trade friction circuit breaker, and `25.0%` peak-to-trough equity drawdown kill-switch. `CALM_L` remains permanently disabled.

| Leg | Bucket | Side | Entry Trigger & Execution | Base Size & Overlay | SL / TP & Exit Rules | Cooldown & Pace |
| :--- | :--- | :---: | :--- | :--- | :--- | :--- |
| **Leg 1** | `FLUSH_L` | LONG | BTC Flush (`btc4h < -3%` or `btc24 < -6%`), `qv24 >= $5M`, ML `>= 0.42929`; `EX1-STRICT-5B` 3m Post-Only Buy @ `sig_close` (`>= 5 bps` 1m clearance -> `m=4` Taker fallback) | `0.85x` mild / `1.40x` deep (`btc4h < -5%` or `btc24 < -8%`) × Poker-8 `[0.80x, 1.20x]` | SL `-12%` (40b slip) / Maker-TP `+25%` (`TP-Q5`), `24h` (`< +3.0%`) stagnation, `48h` max hold | `8h` cooldown, `Pace2` (2 / 4h) |
| **Leg 2** | `SQ_BLEED` | SHORT | `SQUEEZE_TRAP + chg24 < 0 + !isBlockedSL + btcVsEma30 < 0`, `qv24 >= $10M`, 45m green bounce (`close[k] > close[k-3]`); `EX1-STRICT-5B` 3m Post-Only Sell @ `sig_close` | `1.50x` × Poker-8 `[0.80x, 1.20x]` | SL `+8%` (40b slip) / Maker-TP `-16%` (`TP-Q5`), `12h` (`< +3.0%`) stagnation, `24h` max hold | `4h` cooldown, `Pace2` (2 / 4h) |
| **Leg 3** | `INV8H_REVERSAL` | LONG | `STRONG_SHORT -> LONG`, `qv24 >= $5M`; resting `-0.50 * ATR` Buy-Limit (capped `8%` pullback, `16 x 15m` TTL, active `t+1`) | `1.50x` (no overlay) | `rawSl` (`2%` stop slip) / `tp2D` recalculated from `fillPrice`, `8h` max hold | `4h` cooldown |
| **Leg 4** | `EUPHORIA_S4` | SHORT | `EXTREME_FR_BLEED_S` (excl. `BTCUSDT`), `qv24 >= $10M`, HARD FLOOR `frBps >= +15.0`, `ret24h >= +15.0%`, 45m stall (`close[k] < close[k-3]`); `S4-1M-Q5` Sell-Limit `close[k] + 0.25 * ATR14` (`>= 5 bps` 1m clearance, `240m` TTL) | `1.00x` (no overlay) | SL `+10%` (40b slip) / Maker-TP `-20%` (`TP-Q5`), `24h` (`< +3.0%`) stagnation, `48h` max hold | `24h` cooldown, `Pace2` (2 / 4h) |
| **Leg 5** | `SL48_LIM` | LONG | `STRONG_LONG` (`SL_V0_48H_LIM_0.5ATR`), `qv24 >= $5M`; resting `-0.50 * ATR` Buy-Limit (capped `8%` pullback, `240m` TTL active minute `t+1`, strict `>= 5 bps` 1m clearance `low <= limitPrice * 0.9995`) | `1.00x` (no overlay) | SL `-12%` (`2%` stop slip) / Maker-TP `+25%` (`TP-Q5`), **full `48h` max hold (NO stagnation cut)** | `6h` cooldown, `Pace2` (2 / 4h) |
| **Leg 6** | `FLIPS_INV8H` | LONG | `FLIP_SHORT -> LONG` (`FLIPS_INVERTED_8H_LIM`), `qv24 >= $5M`; resting `-0.50 * ATR` Buy-Limit (capped `8%` pullback, `240m` TTL active minute `t+1`, strict `>= 5 bps` 1m clearance `low <= limitPrice * 0.9995`) | `1.00x` (no overlay) | SL `-10%` (`2%` stop slip) / Maker-TP `+20%` (`TP-Q5`), **full `8h` max hold (NO stagnation cut)** | `6h` cooldown, `Pace2` (2 / 4h) |

## 2. Execution, Imputation & Risk Safeguards

1. **Strict `1M-Q5` Queue Clearance (`>= 5 bps` trade-through):** Both `SL48_LIM` and `FLIPS_INV8H` require `bar1m.low <= limitPrice * 0.9995` on closed 1-minute bars strictly after `placedTs` (`bar1mCloseTs > ord.placedTs`) within `240` closed 1-minute bars (`4h` TTL). Touches within `0–4 bps` never fill. If 1m bars are unavailable, the engine degrades cleanly to a 15m `>= 5 bps` check (`16`-bar TTL) without double-evaluating when 1m bars are active.
2. **Minute-by-Minute SL-First Ordering & `TP-Q5` Maker Take-Profit:** On every closed 1m bar (including the fill bar itself), Stop-Loss is evaluated strictly before Take-Profit (`TP` is never credited on the fill bar). On `FLUSH_L`, `SQ_BLEED`, `EUPHORIA_S4`, `SL48_LIM`, and `FLIPS_INV8H`, `TP_MAKER` (`5 bps` exit fee) requires `>= 5 bps` trade-through beyond `tpPrice` (`high >= tpPrice * 1.0005` LONG; `low <= tpPrice * 0.9995` SHORT). Sub-5 bps touches log `TP_Q5_MISSED_TOUCH` and keep the position open.
3. **Why Zero Stagnation Cut on `SL48_LIM`:** Adding a `24h < +3.0%` stagnation exit (`SL48-STAG24`) degraded standalone Profit Factor (`1.79 -> 1.72`), standalone STRESS return (`+3.81% -> +3.27%`), and portfolio STRESS return (`+256.8% -> +248.3%`). `SL48_LIM` therefore runs the full `48h` (`192 x 15m` bars) hold unmodified.
4. **Exposure Caps & Circuit Breakers:**
   - **Gross Cap:** `open + pendingLimits + pendingEx1 <= 150%` of current equity (trims to headroom, blocks if headroom `<= $10`).
   - **Net-Side Cap (`N100`):** `netLong <= 100%` and `netShort <= 100%` of current equity (trims to headroom, blocks if headroom `<= $10`), while allowing opposite-side hedges up to `150%` gross.
   - **Friction Circuit Breaker:** Halts all new entries if rolling `25`-trade round-trip friction exceeds `85 bps`.
   - **Drawdown Kill-Switch:** Hard `25.0%` peak-to-trough equity drawdown kill-switch that halts all entries and cancels all resting `pendingLimits` and `pendingEx1Orders`.
5. **Strict `ridge.mu[i]` Imputation:** Missing/null/NaN features in `scoreV10MlLong` and `scorePoker8Overlay` are imputed strictly to `ridge.mu[i]`. When all 8 Poker-8 features are missing, `scorePoker8Overlay` returns exact `zCausal = 0.0 -> pokerMult = 1.00`.

## 3. Verified OOS & 2,000-Trial MBB Benchmarks (`2025-10` to `2026-12`, Net of 100% `1h/4h/8h` Funding)

### Standalone Native `1M-Q5` Audit (`red/FLIPS_SL_1M_AUDIT_REPORT.md`)

| Leg (`1M-Q5`) | Filled / 1m-Cov | Miss Q5 | 1m / 1h SL | TP-Q5 / Bounce | WR% | PF | REAL | STRESS | BRUTAL | Ex-Top3C | Mean Fund | Overlap `<= 8h` (`INV8H` / `FLUSH_L`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `SL48_LIM` | `40/47` (`85.1%`) | `0` | `0 / 2` | `12 / 0` | `52.5%` | `1.79` | `+4.03%` | `+3.81%` | `+3.14%` | `+0.82%` | `+60.1b` | `0.0%` / `7.5%` |
| `FLIPS_INV8H` | `81/110` (`73.6%`) | `1` | `0 / 9` | `15 / 0` | `48.1%` | `1.28` | `+1.38%` | `+1.15%` | `+0.47%` | `-0.24%` | `+11.8b` | `9.9%` / `3.7%` |

### Portfolio Comparison vs. Sealed `v10-B` (`red/V10C_TAIL_BOOTSTRAP_REPORT.md`)

| Metric (15 Unseen OOS Months) | Sealed `v10-B` (`V10B-0`, 4 Legs) | Promoted `v10-C` (`V10B+BOTH-RAW`, 6 Legs) |
| :--- | :---: | :---: |
| Executed Trades (`N`, `seed=123`) | `455` | `562` |
| `REAL` / `STRESS` / `BRUTAL (120b)` | `+255.5%` / `+217.0%` / `+143.4%` | **`+356.5%` / `+297.7%` / `+184.6%`** |
| `MaxDD` / `Calmar` / `Sharpe` (`STRESS`) | `9.83%` / `+16.37` / `+3.54` | **`9.71%` / `+22.15` / `+3.68`** |
| `D1+120b` / `Drop Top-1M` / `Drop Top-3C` | `+88.4%` / `+131.9%` / `+118.8%` | `+85.3%` / **`+170.8%` / `+189.3%`** |
| `Worst 1d` / `Worst 5d` / `Q4_25 PnL` | `-4.66%` / `-5.33%` / `+$158.5` | **`-4.32%`** / `-5.51%` / `+$98.0` |
| `MC20` (`seeds 100..119`) `STR Med` / `Calm` | `+200.2%` / `+14.83` | **`+277.5%` / `+20.19`** (**`20/20`** STR/Calm/BRU wins) |
| `MBB 2,000` (`STRESS 5d/10d`) `p05` / `p50` | `+89.0% / +83.7%` \| `+210.6% / +204.8%` | **`+125.8% / +120.0%` \| `+293.9% / +288.9%`** |
| `MBB 2,000` (`STRESS 5d/10d`) `p99 DD` / `P(>25%)` | `19.6% / 18.3%` \| `0.10% / 0.00%` | **`19.5% / 18.2%` \| `0.10% / 0.00%`** |
| `MBB 2,000` (`BRUTAL 5d/10d`) `p05` / `P(>0%)` | `+49.5% / +46.0%` \| `100.0% / 99.8%` | **`+66.4% / +61.6%` \| `100.0% / 99.9%`** |
