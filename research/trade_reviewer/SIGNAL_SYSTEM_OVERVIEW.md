# Signal System Overview (`v6-B` Champion Shadow Architecture)

**Scope:** Live sandbox engine (`#57 V6B_CHAMPION_SHADOW`, port `3045`, `LIVE_TRADING: false`) and offline 18-month walk-forward research baseline (`dataset_18m_v5.csv`, 184 USDT perpetual symbols).

## 1. Universe Selection & Filtering

The live loop (`src/engine/v6bLiveLoop.js`) dynamically discovers and tracks USDT perpetual contracts on each cycle rather than using a static watchlist.

1. **Contract & Asset Exclusions (`isExcludedResMomSymbol` in `src/backtest/shadowWalletResMom.js`):**
   - Must end in `USDT`, contain no `_` (excludes quarterly delivery contracts), and not equal `BTCUSDT` (used solely as the macro benchmark).
   - Excludes stablecoins, gold-pegged tokens, and index contracts (`STABLES_EXCLUDED`: `BTCUSDT`, `USDCUSDT`, `BUSDUSDT`, `TUSDUSDT`, `FDUSDUSDT`, `USDPUSDT`, `EURUSDT`, `DAIUSDT`, `USTCUSDT`, `PAXGUSDT`, `XAUTUSDT`, `BTCDOMUSDT`, `DEFIUSDT`).
   - Excludes tokenized equities, commodities, and ETF perpetuals (`NON_CRYPTO_EXACT` and `NON_CRYPTO_RE`).

2. **Liquidity, Volatility & Tracking Cap (`v6bLiveLoop.js`):**
   - **Warmup / Tracking Filter:** 24h quote volume `>= $5,000,000` (`minQuoteVolUsd = 5e6`) AND `|24h price change| >= 5.0%` (`warmupMinMovePct = 5.0`), sorted descending by `|24h price change|` and capped at `maxTrackedSymbols = 45` (plus any symbol with an active open position or pending buy-stop).
   - **Candidate Evaluation Filter (`buildV6bClosedBarCandidates`):** Rolling 24h quote volume `>= $5,000,000` AND `|24h price change| >= 8.0%`.

3. **Age / Warmup Filter & Impact on Fast-Moving Low-Cap Perpetuals:**
   - Every tracked symbol must supply at least **`200` closed 15m bars** (`warmupMinBars = 200`, i.e., **50 hours** of continuous 15m history; the loop fetches 290 bars = 72.5h).
   - **Are fast-moving low-cap perpetuals excluded?** Yes, in three specific cases:
     - **Sub-$5M 24h volume micro-caps** are excluded entirely to prevent severe market-order slippage and thin-book liquidation cascades.
     - **Brand-new listings (< 50 hours old)** are excluded until they accumulate 200 closed 15m candles (required for EMA/RSI/BB/ATR/structure indicator stability).
     - **Rank > 45 movers** are clipped during broad market volatility spikes when more than 45 symbols simultaneously exceed `$5M` volume and `5%` 24h move.
   - In the current live sandbox run (Bybit failover feed), **34 symbols** simultaneously pass the exclusion list, `>= $5M` volume, `>= 5%` move, and `>= 200` closed 15m bars.

## 2. Exact Bucket Triggers, Execution, TP/SL & Sizing Rules

All evaluations run strictly on **closed 15m candles** (`closeTime <= Date.now()`).

### Causal Macro Regime Flag
- `is_btc_flush = (btc4h < -3.0%) OR (btc24 < -6.0%)` computed strictly from closed `BTCUSDT` 15m bars up to `signalBar`.

### Bucket Rules Summary

| Bucket | Side | Pre-Filter & Gate | Entry Execution | Position Sizing | SL / TP (from Fill) | Max Hold | Cooldown |
| :--- | :--- | :--- | :--- | :--- | :--- | :--- | :--- |
| **`FLUSH_L`** | LONG | `(longScore >= 58 OR CAPITULATION_FLIP OR STRONG_LONG)` + ML ensemble `>= top25_q75` (`0.42929`) + `is_btc_flush == true` | Immediate **Market Buy** | `1.0x` base slot (`equity / 10`) | SL `-12%` / TP `+25%` (NO BE ratchet) | `48h` (192 bars) | `8h` / symbol |
| **`CALM_L`** | LONG | Same LONG pre-filter & ML `>= top25_q75` (`0.42929`) + `is_btc_flush == false` | **`+0.75%` Buy-Stop** (`signalClose * 1.0075`), strict **4-bar (60m) TTL** auto-cancel | `0.5x` base slot (`0.5 * equity / 10`) | SL `-12%` / TP `+25%` (NO BE ratchet) | `48h` (192 bars) | `8h` / symbol |
| **`SQ_BLEED`** | SHORT | `code == SQUEEZE_TRAP` AND `chg24 < 0` AND `!isBlockedSL` AND `btcVsEma30 < 0` (no ML gate in `v6-B`) | Immediate **Market Sell** | `1.5x` base slot (`1.5 * equity / 10`) | SL `+8%` / TP `-16%` | `24h` (96 bars) | `4h` / symbol |

### Additional Guardrails & Portfolio Constraints (`v6bExecutionEngine.js`)
- **`isBlockedSL` (Short-Squeeze Guard):** Blocks `SQ_BLEED` when bullish momentum is active: `cvd >= 10` AND (`bosBullish || isSqueeze || REAL_MOMENTUM`) AND `fundingRate <= 0.00025` AND `longScore >= highConvictionScore`.
- **ML Ensemble Score (`LONG` only):** `score = 0.45 * z_ridge + 0.55 * z_gbdt`, where Ridge (`alpha = 300`) and StumpGBDT (`45` depth-1 stumps, `lr = 0.08`, `8` quantile bins) are standardized against training-set prediction mean/std (`pred_mu`, `pred_sd`).
- **Portfolio Limits:** Hard cap of **`10` concurrent slots** (open positions + pending `CALM_L` buy-stops), **`Pace2`** (max `2` entries/orders per rolling 4h window per side), and priority tie-breaking (`FLUSH_L` first, then seeded `RND-Tie`).
- **Live Calibrated Friction Ceilings (`v6-B` REAL `0.40%` RT baseline):** `FLUSH_L` `188 bps` (`+1.48%` avg net), `CALM_L` `99 bps` (`+0.59%` avg net, `72.0%` stop-fill baseline), `SQ_BLEED` `146 bps` (`+1.06%` avg net).

## 3. Feature Importance Breakdown (34 Features in `v6bModelArtifact.json`)

Extracted from `models.latest_live` (`train_samples = 23,770`, `train_max_ym = 2026-12`, `45` total depth-1 GBDT stumps, Ridge `intercept` + 34 standardized weights).

### Key Diagnosis
- **Macro Dominance:** Only **3 BTC macro features** (`btcVsEma30`: 14 stumps, `btcVsEma7`: 13 stumps, `btc24`: 5 stumps) account for **32 of 45 GBDT stumps (71.1%)**, and `btcVsEma7` alone carries the largest Ridge weight (`-1.0126`). The `v6-B` Long model acts primarily as a BTC dip-timing filter rather than a cross-sectional coin picker.
- **Sparsity / Noise:** Only **8 of 34 features (23.5%)** receive at least 1 GBDT split. The remaining **26 of 34 features (76.5%)** have **0 GBDT splits**, and several binary structure flags (`wickAbs`, `cvd`, `chochBear`, `sfpHi`, `bosBear`) carry near-zero Ridge weights (`|w| < 0.025`).

### Active GBDT Features (8 Features, 45 / 45 Stumps)

| Idx | Feature | Group | GBDT Splits | Share of Stumps | Ridge Weight (`w`) | Train Mean (`mu`) | Train Std (`sd`) |
| ---: | :--- | :--- | ---: | ---: | ---: | ---: | ---: |
| 10 | `btcVsEma30` | BTC Macro | 14 | 31.1% | +0.1212 | -2.4509 | 8.4748 |
| 9 | `btcVsEma7` | BTC Macro | 13 | 28.9% | -1.0126 | -0.5910 | 4.4683 |
| 7 | `btc24` | BTC Macro | 5 | 11.1% | -0.1311 | 0.1709 | 3.4305 |
| 24 | `distEma7d` | Coin Trend | 4 | 8.9% | +0.1831 | 6.4241 | 20.8536 |
| 2 | `chg24` | Coin Momentum | 3 | 6.7% | -0.1883 | 7.2621 | 19.0328 |
| 16 | `whaleLS` | Positioning | 3 | 6.7% | -0.1963 | 1.6949 | 0.7274 |
| 17 | `retailLong` | Positioning | 2 | 4.4% | -0.1812 | 55.2375 | 11.4395 |
| 19 | `zScore` | Coin Mean-Rev | 1 | 2.2% | +0.0703 | 1.2403 | 1.4342 |

### Zero-Split GBDT Features (26 Features, Sorted by `|Ridge w|`)

| Idx | Feature | Group | GBDT Splits | Ridge Weight (`w`) | Status / Role in `v7` |
| ---: | :--- | :--- | ---: | ---: | :--- |
| 3 | `chg4h` | Coin Momentum | 0 | -0.4331 | Active in Ridge; retained in `v7-B` pruned set |
| 8 | `btc7d` | BTC Macro | 0 | +0.4309 | Macro regime; dropped in `v7-B` cross-sectional ranker |
| 12 | `frBps` | Funding | 0 | +0.4141 | Active in Ridge; retained in `v7-B` pruned set |
| 25 | `belowVwap` | Structure Flag | 0 | -0.3136 | Binary flag; excluded from continuous demeaned ranker |
| 23 | `bbWidth` | Volatility | 0 | +0.2771 | Active in Ridge; retained in `v7-B` pruned set |
| 33 | `isSqueeze` | Structure Flag | 0 | +0.1968 | Binary flag; zero GBDT splits |
| 31 | `sfpLo` | Structure Flag | 0 | +0.1848 | Binary flag; zero GBDT splits |
| 11 | `rsBtc` | Coin Relative | 0 | -0.1711 | Retained in `v7-B` pruned set |
| 21 | `rsi14` | Coin Mean-Rev | 0 | +0.1694 | Retained in `v7-B` pruned set |
| 27 | `bosBull` | Structure Flag | 0 | -0.1572 | Binary flag; zero GBDT splits |
| 20 | `stretch` | Coin Mean-Rev | 0 | +0.1470 | Retained in `v7-B` pruned set |
| 0 | `longScore` | Composite Score | 0 | +0.1449 | Redundant composite; pruned in `v7-B` |
| 1 | `shortScore` | Composite Score | 0 | +0.1364 | Redundant composite; pruned in `v7-B` |
| 13 | `fVelBps` | Funding | 0 | -0.1262 | Retained in `v7-B` pruned set |
| 4 | `chg1h` | Coin Momentum | 0 | -0.1052 | Retained in `v7-B` pruned set |
| 6 | `btc1h` | BTC Macro | 0 | +0.0896 | Macro regime; dropped in `v7-B` |
| 15 | `oiDiv` | Positioning | 0 | -0.0831 | Sparse binary (`mu = 0.0329`); pruned |
| 5 | `qv24Log` | Liquidity | 0 | -0.0800 | Weak linear noise; pruned |
| 26 | `inAirPocket` | Structure Flag | 0 | +0.0618 | Weak binary flag; pruned |
| 22 | `atrPct` | Volatility | 0 | -0.0598 | Weak noise; pruned |
| 14 | `oiChg1h` | Positioning | 0 | -0.0557 | Retained in `v7-B` for OI-expansion interactions |
| 28 | `bosBear` | Structure Flag | 0 | +0.0229 | Zero-split noise (`mu = 0.0141`) |
| 30 | `sfpHi` | Structure Flag | 0 | -0.0163 | Zero-split noise |
| 29 | `chochBear` | Structure Flag | 0 | +0.0131 | Zero-split noise (`mu = 0.0048`) |
| 18 | `cvd` | Microstructure | 0 | -0.0061 | Zero-split noise |
| 32 | `wickAbs` | Structure Flag | 0 | +0.0022 | Zero-split noise |
