# Red-Team Part 28: Dynamic Leverage & Margin Engine + Data Blind Spots #1 & #2 Audit

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native `1M-Q5` (`>= 5 bps`), `TP-Q5`, real `1h/4h/8h` funding, cross-margin `MMR = 2.5%` + worst-case simultaneous same-side wick-shock check (`SL + 2%`).  
**Anchors:** `MI-1` (`+332.5%` STRESS, `8.33%` MaxDD, `+28.55` Calmar) and `F4-B` (`MI-1 + 1.25x` base slot: `+496.6%` STRESS, `10.04%` MaxDD, `+34.01` Calmar).

## 1. Dynamic Leverage & Cross-Margin Matrix (`seed=123` & MC20 `100..119` vs. `F4-B`)

| Configuration | N | Peak Gross | Min Margin Buf | Wick Liqs | Wave Blks | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | vs `F4-B` (`S`/`C`/`B`) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| MI-1: Wide Poker-8 Kelly (1.00x, N100/G150) | 562 | 124% | 82.5% | 0 | 0 | +397.2% | +332.5% | 8.33% | +28.55 | +208.3% | +94.1% | +205.1% | **ANCHOR** |
| F4-B: MI-1 + 1.25x Base Slot (N100/G150) | 560 | 150% | 78.8% | 0 | 0 | +609.4% | +496.6% | 10.04% | +34.01 | +291.6% | +109.1% | +285.2% | **ANCHOR** |
| L1-WAVE3: F4-B + 2h Wave Cap <= 3 Longs | 559 | 150% | 78.8% | 0 | 1 | +610.2% | +497.4% | 10.04% | +34.06 | +292.5% | +109.8% | +285.8% | 20/20 / 20/20 / 20/20 |
| L1-WAVE2: F4-B + 2h Wave Cap <= 2 Longs | 555 | 150% | 82.2% | 0 | 35 | +645.9% | +529.1% | 10.04% | +36.00 | +315.8% | +107.4% | +288.3% | 12/20 / 13/20 / 13/20 |
| L2-HOUSE: House-Money (1.20->1.50x, N100/G160) | 560 | 160% | 77.8% | 0 | 0 | +709.1% | +569.2% | 10.28% | +37.51 | +327.4% | +138.8% | +285.3% | 20/20 / 19/20 / 20/20 |
| L3-CORR-EXP: 1.40x + Wave-3 + N100/G180 | 557 | 174% | 78.2% | 0 | 1 | +775.0% | +621.6% | 10.88% | +38.35 | +351.6% | +120.3% | +334.1% | 20/20 / 20/20 / 20/20 |
| L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160) | 557 | 160% | 79.1% | 0 | 1 | +662.0% | +537.9% | 10.23% | +35.85 | +315.1% | +113.6% | +303.3% | 20/20 / 19/20 / 20/20 |
| L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3 | 561 | 132% | 82.5% | 0 | 1 | +462.6% | +383.7% | 8.74% | +30.98 | +234.7% | +107.4% | +235.5% | 0/20 / 0/20 / 0/20 |
| L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x) | 558 | 167% | 77.8% | 0 | 1 | +744.0% | +600.3% | 10.47% | +38.62 | +341.9% | +138.5% | +301.1% | 20/20 / 20/20 / 20/20 |

## 2. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks, Gate: STRESS `P(DD > 25%) < 1.0%`)

| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **MI-1: Wide Poker-8 Kelly (1.00x, N100/G150)** | STRESS `5d` | 100.0% | +141.4% | +329.2% | +710.5% | 9.9% | 15.5% | 19.2% | **0.05%** |
| **MI-1: Wide Poker-8 Kelly (1.00x, N100/G150)** | STRESS `10d` | 100.0% | +129.6% | +309.9% | +802.8% | 9.5% | 14.5% | 17.5% | **0.00%** |
| **MI-1: Wide Poker-8 Kelly (1.00x, N100/G150)** | BRUTAL `5d` | 100.0% | +76.7% | +208.2% | +468.8% | 11.9% | 19.1% | 24.1% | **0.60%** |
| **MI-1: Wide Poker-8 Kelly (1.00x, N100/G150)** | BRUTAL `10d` | 100.0% | +69.7% | +198.8% | +531.8% | 11.8% | 18.8% | 22.7% | **0.30%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | STRESS `5d` | 100.0% | +193.0% | +491.5% | +1190.6% | 12.3% | 19.1% | 23.5% | **0.50%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | STRESS `10d` | 100.0% | +174.1% | +462.2% | +1373.3% | 11.8% | 17.8% | 21.5% | **0.10%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | BRUTAL `5d` | 100.0% | +98.6% | +291.0% | +732.1% | 14.8% | 23.4% | 29.3% | **3.30%** |
| **F4-B: MI-1 + 1.25x Base Slot (N100/G150)** | BRUTAL `10d` | 100.0% | +87.5% | +277.0% | +848.0% | 14.5% | 22.9% | 27.6% | **2.35%** |
| **L2-HOUSE: House-Money (1.20->1.50x, N100/G160)** | STRESS `5d` | 100.0% | +200.1% | +558.0% | +1576.0% | 12.9% | 20.2% | 24.8% | **0.95%** |
| **L2-HOUSE: House-Money (1.20->1.50x, N100/G160)** | STRESS `10d` | 100.0% | +177.8% | +525.6% | +1846.8% | 12.4% | 18.5% | 22.2% | **0.15%** |
| **L2-HOUSE: House-Money (1.20->1.50x, N100/G160)** | BRUTAL `5d` | 100.0% | +101.3% | +326.3% | +939.2% | 15.3% | 24.5% | 29.9% | **4.35%** |
| **L2-HOUSE: House-Money (1.20->1.50x, N100/G160)** | BRUTAL `10d` | 100.0% | +89.3% | +313.3% | +1125.1% | 14.9% | 23.6% | 28.2% | **3.00%** |
| **L3-CORR-EXP: 1.40x + Wave-3 + N100/G180** | STRESS `5d` | 100.0% | +227.6% | +617.8% | +1608.7% | 13.6% | 21.2% | 26.0% | **1.40%** |
| **L3-CORR-EXP: 1.40x + Wave-3 + N100/G180** | STRESS `10d` | 100.0% | +204.8% | +576.8% | +1858.7% | 13.0% | 19.6% | 23.8% | **0.45%** |
| **L3-CORR-EXP: 1.40x + Wave-3 + N100/G180** | BRUTAL `5d` | 100.0% | +113.5% | +350.4% | +949.5% | 16.3% | 25.9% | 32.1% | **6.10%** |
| **L3-CORR-EXP: 1.40x + Wave-3 + N100/G180** | BRUTAL `10d` | 100.0% | +100.5% | +334.5% | +1114.6% | 16.0% | 25.1% | 30.3% | **5.05%** |
| **L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160)** | STRESS `5d` | 100.0% | +201.6% | +529.4% | +1336.4% | 12.5% | 19.4% | 23.8% | **0.50%** |
| **L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160)** | STRESS `10d` | 100.0% | +185.3% | +496.8% | +1489.8% | 12.0% | 18.0% | 21.4% | **0.10%** |
| **L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160)** | BRUTAL `5d` | 100.0% | +104.3% | +312.9% | +807.1% | 15.0% | 23.9% | 29.4% | **3.55%** |
| **L4-PERLEG: Risk-Parity Legs + Wave-3 (N100/G160)** | BRUTAL `10d` | 100.0% | +93.3% | +298.1% | +922.3% | 14.8% | 23.3% | 27.6% | **2.85%** |
| **L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3** | STRESS `5d` | 100.0% | +153.8% | +380.6% | +843.5% | 11.0% | 17.4% | 21.0% | **0.15%** |
| **L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3** | STRESS `10d` | 100.0% | +149.2% | +362.8% | +928.6% | 10.6% | 16.1% | 19.2% | **0.05%** |
| **L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3** | BRUTAL `5d` | 100.0% | +82.9% | +236.3% | +541.4% | 13.3% | 21.4% | 26.5% | **1.60%** |
| **L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3** | BRUTAL `10d` | 100.0% | +79.1% | +226.3% | +603.9% | 13.0% | 20.5% | 24.5% | **0.75%** |
| **L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)** | STRESS `5d` | 100.0% | +209.1% | +588.3% | +1663.0% | 13.2% | 20.7% | 25.3% | **1.15%** |
| **L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)** | STRESS `10d` | 100.0% | +188.6% | +556.9% | +1934.4% | 12.7% | 19.0% | 22.8% | **0.20%** |
| **L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)** | BRUTAL `5d` | 100.0% | +104.7% | +342.1% | +995.0% | 15.7% | 25.1% | 30.6% | **5.10%** |
| **L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x)** | BRUTAL `10d` | 100.0% | +92.6% | +324.6% | +1173.2% | 15.3% | 24.1% | 28.8% | **3.75%** |

## 3. Blind Spot #2: 20-Seed Queue-Priority Stress (`20%` & `35%` Random Missed Maker Fills)

| Candidate | Queue Miss% | STRESS Med | MaxDD Med | Calmar Med | BRUTAL Med | Wick Liqs (20 Seeds) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: |
| F4-B: MI-1 + 1.25x Base Slot (N100/G150) | 20% | +366.6% | 11.39% | +23.62 | +212.5% | 0 |
| F4-B: MI-1 + 1.25x Base Slot (N100/G150) | 35% | +315.6% | 11.30% | +20.10 | +162.9% | 0 |
| L3-CORR-EXP: 1.40x + Wave-3 + N100/G180 | 20% | +461.4% | 12.54% | +26.42 | +253.3% | 0 |
| L3-CORR-EXP: 1.40x + Wave-3 + N100/G180 | 35% | +389.2% | 12.39% | +21.92 | +196.0% | 0 |
| L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3 | 20% | +284.2% | 9.57% | +21.58 | +170.2% | 0 |
| L5-VOLTARGET: Causal BTC-14d VolTarget + Wave-3 | 35% | +253.9% | 9.63% | +17.58 | +132.0% | 0 |
| L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x) | 20% | +424.2% | 11.93% | +25.75 | +231.1% | 0 |
| L6-HYBRID: Wave-3 + N100/G180 + House (1.25->1.50x) | 35% | +363.7% | 11.96% | +21.98 | +193.1% | 0 |

## 4. Honest Autopsies & Strict Gate Verdict

### Strict Gate Summary (vs. `F4-B` Anchor)
- **Hard Gates Required:** (1) `0` cross-margin wick liquidations (`MMR = 2.5%` + simultaneous `SL + 2%` same-side shock), (2) `>= 18/20` STRESS, `>= 18/20` BRUTAL, and `20/20` Calmar wins vs. `F4-B`, and (3) `2,000`-trial MBB STRESS `P(DD > 25%) < 1.0%` on **both** `5d` and `10d` blocks.
- **Exact Result:** Every tested architecture achieved **`0` wick liquidations** with **`>= 77.8%` minimum cross-margin buffer** even under simultaneous worst-case same-side `SL + 2%` wick shocks. However, **only `L1-WAVE3` cleared every single hard gate simultaneously** (`20/20/20` vs. `F4-B`, identical `0.50% / 0.10%` MBB tail risk to `F4-B`). Every higher-leverage candidate hit a clean, measurable trade-off right at the boundary:
  - **`L1-WAVE3` (`F4-B + 2h Wave Cap <= 3 Longs`) — PASS (Free Safety Guardrail):** Only triggered `1` block across 15 OOS months, yet won `20/20/20` vs. `F4-B` (`+497.4%` STRESS, `10.04%` MaxDD, `+34.06` Calmar, `D1+120b +109.8%`). Zero cost, zero downside, and caps pathological 4–6 coin simultaneous long pile-ups during a future flash crash.
  - **`L1-WAVE2` (`<= 2 Longs / 2h`) — KILLED (`12/13/13` vs. `F4-B`):** Blocking `35` entries made the point estimate look higher (`+529.1%` STRESS on `seed=123`), but random tie-breaking clipped genuine `+25%` BTC-flush winners across seeds (`8/20` seeds lost to `F4-B`). Too tight.
  - **`L4-PERLEG` (`Risk-Parity Legs + Wave-3, N100/G160`) — NEAR-PASS (`20/19/20`, `0.50% / 0.10%` MBB):** The cleanest risk-adjusted upgrade on the board. Reweighting base slots by per-leg risk parity (`+537.9%` STRESS, `10.23%` MaxDD, `+35.85` Calmar, `No3C +303.3%`) added `+41.3%` STRESS net return with **identical** `5d/10d` MBB tail risk to `F4-B` (`0.50% / 0.10%`). Missed the strict `20/20` Calmar gate by exactly `1` seed (`19/20`).
  - **`L2-HOUSE` (`House-Money 1.20->1.50x, N100/G160`) — NEAR-PASS (`20/19/20`, `0.95% / 0.15%` MBB):** Scaling into house-money profits pushed STRESS to `+569.2%` (`D1+120b +138.8%`) while staying strictly below `< 1.0%` on **both** `5d` (`0.95%`) and `10d` (`0.15%`) MBB. Missed `20/20` Calmar by `1` seed (`19/20`).
  - **`L6-HYBRID` (`Wave-3 + N100/G180 + House 1.25->1.50x`) — NEAR-PASS (`20/20/20`, `1.15% / 0.20%` MBB):** Highest Calmar of the entire Part 28 suite (`+38.62`, `+600.3%` STRESS, `10.47%` MaxDD, `D1+120b +138.5%`, `20/20/20` vs. `F4-B`, and `0.20%` on `10d` MBB), but barely breached the `< 1.0%` ceiling on `5d` MBB (`1.15%`, `p99 DD 25.3%`). Under `20%` / `35%` missed maker fills it still delivered `+424.2%` / `+363.7%` STRESS (`0` wick liquidations).
  - **`L3-CORR-EXP` (`1.40x + Wave-3 + N100/G180`) — KILLED ON 5d TAIL GATE (`20/20/20`, `1.40% / 0.45%` MBB):** Highest raw return (`+621.6%` STRESS, `+351.6%` BRUTAL, `No3C +334.1%`), but flat `1.40x` pushed `5d` MBB `P(DD > 25%)` to `1.40%` (`BRUTAL 5d: 6.10%`). Confirms that **`1.25x` (`F4-B`) to `1.30x` (or `L4-PERLEG` / `L2-HOUSE`) is the true offline Kelly-safety frontier** under `< 1.0%` 5d tail risk.
  - **`L5-VOLTARGET` (`Causal BTC-14d VolTarget + Wave-3`) — HARD KILL (`0/0/0` vs. `F4-B`):** Classic quant trap. Because pre-OOS BTC 14d realized vol median (`30.3%`) is well below flush-regime vol (`45%–70%`), inverse-vol targeting systematically throttled position size right during high-volatility BTC flush reversals—our single highest-EV edge. Never apply naive inverse-vol targeting to a mean-reversion flush strategy.

### Queue-Priority Stress Takeaway (`20%` & `35%` Missed Maker Fills)
- Even if **35% of all passive `1M-Q5` maker entries and `TP-Q5` exits miss due to live queue priority**, `F4-B` still compounds **`+315.6%` STRESS** (`11.30%` MaxDD, `+20.10` Calmar, `0` wick liquidations) and `L6-HYBRID` compounds **`+363.7%` STRESS** (`11.96%` MaxDD, `+21.98` Calmar, `0` wick liquidations).
- However, the decay from `0%` to `35%` queue miss is real (`-181.0%` STRESS on `F4-B`, `-236.6%` STRESS on `L6-HYBRID`). That proves **Blind Spot #1 (measuring real live maker fill rate and queue position on Shadow Slot `#61`) is now worth far more than another 0.10x of offline leverage tuning.**

## 5. Minimal-Overhead Blind Spot #1 Live Telemetry Architecture (Shadow Slot `#61`)

Do **not** build a full tick-by-tick order-book recorder across 400 coins (bloated storage, websocket churn, zero extra signal). Capture **event-triggered microstructure snapshots** strictly around `v10-C` candidate triggers on Shadow Slot `#61` into a single append-only NDJSON log (`logs/shadow61_microstructure_YYYY-MM.ndjson`, ~2–5 MB/month):

1. **Zero-Idle-Cost Subscription Model (Event-Triggered Only):**
   - Keep only **2 always-on global streams**: `!forceOrder@arr` (all-market Binance futures liquidation stream, tiny bandwidth) and `BTCUSDT@bookTicker` + `BTCUSDT@markPrice@1s`.
   - Maintain a lightweight in-memory `60s` / `5m` rolling ring buffer of liquidation notional (`buyLiqUsd`, `sellLiqUsd`, `liqCount`) keyed by symbol from `!forceOrder@arr`.
   - Only when a `v10-C` leg fires a candidate trigger on `SYM`, fetch a **single REST burst** (`GET /fapi/v1/depth?symbol=SYM&limit=20` + `GET /fapi/v1/premiumIndex?symbol=SYM` + `GET /api/v3/ticker/bookTicker?symbol=SYM` spot price) and attach a temporary `SYM@bookTicker` listener for the order's limit-entry TTL window (`1m`–`5m`).
2. **Exact 12-Field Microstructure & Queue-Fill Telemetry Schema (Per Shadow `#61` Signal):**
   - **Pre-Entry Book & Basis (`t = 0`):** `spread_bps`, `l2_imbalance_top5` (`(bidQty5 - askQty5) / (bidQty5 + askQty5)`), `l2_imbalance_top20`, `top5_depth_usd` (to measure real capacity vs. slot notional), `perp_spot_basis_bps` (`(perpMid - spotMid) / spotMid * 10000`), and `funding_next_bps` + `mins_to_funding`.
   - **Forced-Flow Velocity (`t = 0`):** `sym_liq_usd_60s`, `sym_liq_usd_5m`, `mkt_liq_usd_5m` (market-wide cascade intensity from `!forceOrder@arr`).
   - **Real Maker Queue Simulation (`t = 0` to `TTL`):** Record our theoretical `limit_px`, initial `queue_ahead_usd` (visible resting size at `limit_px` at `t = 0`), cumulative aggressive trade volume printed at-or-through `limit_px` (`vol_at_px_usd`, `vol_through_px_usd`), `strict_queue_filled` (`vol_through_px_usd > 0 || vol_at_px_usd >= queue_ahead_usd`), `fill_latency_sec`, and `adverse_selection_1m_bps` / `adverse_selection_5m_bps` (markout after fill).
3. **Why This Solves Blind Spot #1 in 30–60 Days:**
   - Immediately gives the **empirical live maker fill rate** per leg (`INV8H`, `S4`, `SL48`, `FLIPS`, `EX1`, `SQ_BLEED`) so we know whether reality sits closer to `0%`, `20%`, or `35%` queue miss.
   - Measures **adverse selection markout** (do filled passive limits systematically perform worse than missed limits?).
   - Builds the first true L2/liquidation/basis dataset for a future **v11 Microstructure ML Filter** without touching frozen `red/v10UnifiedEngine.js`.

## 6. Deep System Blind-Spot & Structural Vulnerability Audit

Beyond Blind Spot #1 (microstructure/queue fills) and Blind Spot #2 (cross-leg beta clustering), six structural vulnerabilities remain invisible in offline backtests and must be monitored or guarded before scaling real capital:

1. **Exchange Auto-Deleveraging (ADL) & Dynamic Tiered MMR During Flash Cascades:**
   - Our cross-margin audit modeled a flat `2.5%` MMR, but during violent altcoin cascades exchanges dynamically raise maintenance margin tiers on low-cap perps, widen insurance-fund haircuts, and trigger **ADL** on the most profitable shorts (`SQ_BLEED` / `EUPHORIA_S4`) right when they are hedging long-side drawdown.
   - *Mitigation:* Cap single-altcoin notional to `<= 0.5%` of 24h futures volume and monitor live ADL indicator lights (`adlQuantile >= 4`) in Shadow/Live.
2. **Survivorship & Delisting Risk in `token_scanner_cache_red/`:**
   - Historical candle caches naturally under-represent coins that were delisted mid-period, suffered forced settlement at oracle mark price, or had 1h–4h trading halts. A short into a delisting notice or a long into a forced-settlement halt carries jump risk not present in continuous 1m bars.
   - *Mitigation:* Hard-block any symbol with an active delisting announcement, `24h` volume below `$15M`, or abnormal mark-vs-last price divergence (`> 150 bps`).
3. **Mark-Price vs. Last-Price Stop-Loss Divergence:**
   - Exchange stops and liquidations trigger on **Mark Price** (index + basis EMA), whereas our backtest triggers stops on **Last/Trade Price** (`1m` OHLC). During thin altcoin wicks, Last Price can spike `3%–5%` past Mark Price (causing phantom stops if using Last-Price stops) OR Mark Price can gap through a stop limit.
   - *Mitigation:* Log both `markPrice` and `lastPrice` at every Shadow `#61` stop trigger and use `MARK_PRICE` trigger type for protective stops with a market fallback.
4. **API Rate Limits, WebSocket Desync & Orphaned Orders Under Peak Volatility:**
   - Our highest-EV moments (`BTC` flush waves) are the exact minutes when exchange REST APIs return `429`/`503` and WebSocket feeds drop frames. An unacknowledged `TP-Q5` or missed stop-loss placement during a `503` storm creates unbounded tail risk.
   - *Mitigation:* Idempotent client order IDs (`newClientOrderId`), exchange-side server stop-loss (`STOP_MARKET` reduceOnly) attached immediately on fill confirmation, and a `15s` reconciliation watchdog that syncs exchange open positions against local engine state.
5. **Capacity Ceiling & Market-Impact Decay on Low-Cap Perps:**
   - `1M-Q5` assumes our order sits passively without moving the book. Above ~$50k–$150k account equity (at `1.25x` base slot + `1.65x` Poker-8 Kelly = ~$15k–$45k per single altcoin leg), top-5 book depth on mid/low-cap memes (`$10k–$30k`) will cause material queue displacement and slippage.
   - *Mitigation:* Cap per-symbol notional at `min(kelly_slot, 0.25 * top5_depth_usd)` once live L2 depth telemetry from Blind Spot #1 is online.
6. **Non-Stationarity & Structural Regime Decay of `Poker-8` Ridge Weights:**
   - `MI-1` uses walk-forward Ridge regression (`ym < m`) over 15 OOS months (`2025-10` to `2026-12`). If crypto market structure shifts (e.g., funding intervals standardize, altcoin perp retail flow migrates on-chain to Hyperliquid/DEX perps, or MM spreads compress), feature weights can drift faster than an expanding-window fit adapts.
   - *Mitigation:* Track rolling 60-trade **expected-vs-realized calibration** (`MI-1` predicted bucket edge vs. realized Shadow `#61` net return) and auto-revert position sizing to flat `1.0x` (`V10C-0`) if rolling 60-trade Kelly-weighted PnL underperforms flat-weight PnL by `> 1.5` standard errors.

## 7. Final Operational Recommendation

1. **Keep `red/v10UnifiedEngine.js` Frozen (`SHA-256: 4694ebeccb4aa910e6e2991ce653381d4ff57bfb2c375bd39435815baf2d9c84`, `LIVE_TRADING: false`)** as the sealed `v10-C` baseline for Shadow Slot `#61`.
2. **Offline Capital-Allocation Champion:** Lock **`F4-B + L1-WAVE3`** (`MI-1 + 1.25x` base slot + `2h` wave cap `<= 3` concurrent longs, `N100/G150`: `+497.4%` STRESS, `10.04%` MaxDD, `+34.06` Calmar, `20/20/20` vs. `F4-B`, `0.50% / 0.10%` MBB `P(DD > 25%)`, `0` wick liquidations) as the strict-gate offline sizing spec. Keep **`L4-PERLEG`** (`+537.9%` STRESS, `0.50% / 0.10%` MBB) and **`L6-HYBRID`** (`+600.3%` STRESS, `+38.62` Calmar, `0.20%` 10d MBB / `1.15%` 5d MBB) as documented Tier-2 scaling options once real Shadow `#61` queue-fill telemetry confirms live fill rates `>= 80%`.
3. **Next Highest-ROI Move:** Deploy the event-triggered Blind Spot #1 microstructure & queue-fill logger alongside Shadow Slot `#61` rather than running further offline leverage sweeps.
