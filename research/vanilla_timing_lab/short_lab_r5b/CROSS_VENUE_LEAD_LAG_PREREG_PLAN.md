# Pre-Registered Forward Plan — Cross-Venue Sub-Daily Lead/Lag Capture

**Status:** Design only · **NOT launched · ZERO network calls · ZERO collectors started**  
**Why needed:** Local caches contain **zero** timestamped sub-daily (`1m`/`5m`/`15m`/tick) cross-exchange flow/order-book archives before `2026-12-29T12:28:00Z`. `multivenue_1d` is daily aggregated (and OKX has only `100` non-zero days `2026-09-19..12-27`), and `hires_s3` (`26` symbols, `4,649` files) is Binance single-venue only.

## 1. Universe & Venues (Pre-Registered, Fixed Before Capture)
- **Symbols:** Intersection of active non-equity perpetuals across **Binance USDT-M**, **OKX USDT-SWAP**, **Gate USDT futures**, and **Bybit USDT perp** (plus Binance Spot for perp-vs-spot basis/flow), starting with the `11` liquid symbols already in `hires_s3 ∩ mv69` (`AXS, BNB, DOGE, ETH, HYPE, LINK, NEAR, SOL, WLD, XRP, ZEC`) plus `BTCUSDT` recorded separately as macro reference.
- **Hard exclusions:** Zero API keys, zero real orders, zero writes to production/wallets/`v4_3`/`v2_1`. Separate standalone collector + isolated disk budget cap (`<= 2 GiB`, auto-stop if free disk `< 5 GiB`).

## 2. Synchronized Timestamp & Schema Contract
Every captured record must store **both** exchange event timestamp (`exchangeEventTsMs`) and local receipt timestamp (`localRecvWallMs`, monotonic clock delta audited via NTP skew check `< 250ms`), normalized to **UTC `1m` closed boundaries** with explicit `missing` flags (never zero-fill):
1. **Trade / taker flow (`1m`):** `{ buyQuoteUsd, sellQuoteUsd, tradeCount, firstTradeTs, lastTradeTs }` — **quote-USD normalized** (never mix raw contract counts across Gate/OKX/Binance).
2. **Top-of-book & band depth (`1m`):** `{ bestBid, bestAsk, mid, spreadBps, b02Usd, a02Usd, b1Usd, a1Usd, bookTs }` (cumulative `%` bands — explicitly NOT queue-position fills).
3. **Basis & funding:** `{ markPx, indexPx, premClose, fundingRate, nextFundingTime }` + actual settlement-time marks on every exchange.
4. **Forced liquidations (for R5 `H3`):** Public WebSocket print streams where available (`Binance forceOrder`, `OKX liquidation-orders`, `Bybit allLiquidation`), logged as raw prints — never proxied by OI.

## 3. Pre-Registered Lead/Lag Hypotheses (Locked Before First Byte Collected)
- **L1 (Cross-perp lead/lag):** Lagged `1m` / `5m` / `15m` quote-USD taker imbalance shock on `Gate` or `OKX` predicting subsequent `Binance` perp mid-price drift (net of Binance taker spread + `0.40%` RT fees + funding), vs matched same-minute random alt and same-venue self-lag AR(1) baseline.
- **L2 (Perp-vs-spot distribution):** `Binance+Gate` perp aggressive buying coinciding with `Binance Spot` aggressive selling and flat/falling `ask` depletion over `15m`, tested strictly on **next executable quote/1m open after `localRecvWallMs`**.
- **L3 (Liquidation cascade follow-through / exhaustion):** Forced-long vs forced-short print imbalance spikes normalized by trailing `24h` quote volume, tested strictly post-print (no intrabar leakage).

## 4. Promotion / Stopping Gate
- **Minimum untouched forward window:** `>= 6 months` (at least `100` closed unique episodes per arm across `>= 2` volatility/BTC regimes), purged chronological splits, `100%` contiguous `1m` verification, exact same-venue quotes/marks, `2×` cost stress, permanent `15%` MTM kill, and Bonferroni multiplicity accounting on top of `351` prior trials.
- **Go/no-go:** Approve deployment of a read-only collector **only** after separate owner review of CPU/RAM/disk/IP-weight budget.
