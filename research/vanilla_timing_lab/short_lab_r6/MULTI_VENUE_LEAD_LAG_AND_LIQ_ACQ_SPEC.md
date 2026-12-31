# Design-Only Specification — Fresh Multi-Venue Lead/Lag & Liquidation Data Acquisition

> **Status:** `DESIGN_ONLY_NOT_LAUNCHED` · **ZERO collectors started · ZERO network calls · ZERO API keys · ZERO edits to production/services.**
>
> Extends [CROSS_VENUE_LEAD_LAG_PREREG_PLAN.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r5b/CROSS_VENUE_LEAD_LAG_PREREG_PLAN.md) with explicit **quote vs flow vs real-print taxonomy**, **exchange throttling caveats**, and **host-safe storage budgets** sized for a constrained Mac host (~`11 GiB` free disk).

---

## 1. Why Existing Local Caches Cannot Answer Lead/Lag or Liquidation Questions
- **`hires_s3` (May–Dec 2026, `26` dirs, `4,649` files):** Binance **single-venue only**; `book1m` stores **last-in-minute 30s cumulative `%`-band depth** with **no `receiptTs`**, no resting queue/L2 diffs, no spot flow, no cross-venue alignment, and no liquidation prints.
- **`multivenue_1d`:** Daily aggregates only (OKX has only `100` non-zero days `2026-09-19..12-27`, `UTC+8` day boundaries) — cannot resolve minute/second lead/lag.
- **Pre-cutoff `live_tape`:** Single-source rotating top-18 scans only, zero synchronized Binance/OKX/Gate/Bybit streams.
- **Forced liquidations:** **`0` historical print archives exist locally** (OI drops are *not* valid liquidation proxies).

---

## 2. Strict Data-Type Taxonomy (Never Conflate!)

| Class | What It Actually Measures | Required Schema Fields (Per Record) | What It **Cannot** Claim |
| --- | --- | --- | --- |
| **A. Quotes / BBO & Resting Depth** | Actionable bid/ask price, size, spread, and (if captured) L2 price-level diffs | `venue, sym, exchangeEventTsMs, localRecvWallMs, monotonicNs, seqId, prevSeqId, seqGapFlag, bestBid, bestBidQtyUsd, bestAsk, bestAskQtyUsd, mid, spreadBps, l2BandsOrTop5` | Cumulative `%`-band snapshots (`b02/a02/b1/a1`) **cannot** establish queue priority, order cancellations, or maker fill probability. Full tick L2 order-by-order diffs are required for queue claims. |
| **B. Aggressive Flow (Taker Prints)** | Executed trade prints split by initiator side (`takerBuyQuoteUsd` vs `takerSellQuoteUsd`), **quote-USD normalized** across venues | `venue, sym, barStartMs, barCloseMs, firstTradeTsMs, lastTradeTsMs, localRecvLastMs, buyQuoteUsd, sellQuoteUsd, buyTrades, sellTrades, maxSingleTradeUsd, tradeGapFlag` | Raw contract counts cannot be summed across Binance/OKX/Gate/Bybit (different contract multipliers). OHLCV close-location proxies are *not* taker flow. |
| **C. Real Forced-Liquidation Prints** | Exchange-reported forced liquidation executions (side, fill price, quote USD) | `venue, sym, exchangeEventTsMs, localRecvWallMs, liqSide (LONG_LIQ/SHORT_LIQ), price, quoteUsd, isThrottledFeed: true/false, burstTruncatedFlag` | **OI drops are NOT liquidations** (cannot separate voluntary exits/ADL). **Important feed caveat:** Binance public `forceOrder` pushes **at most 1 snapshot per symbol per 1,000 ms** (latest order in that window), NOT 100% of fills — must be labeled `THROTTLED_LIQ_SNAPSHOT`. OKX/Bybit public WS semantics must be verified before launch and tagged identically. |
| **D. Basis / Mark / Index / Funding** | Same-venue mark/index/premium + real settlement rates & intervals | `venue, sym, tsMs, localRecvWallMs, markPx, indexPx, premBps, fundingRate, fundingIntervalH, nextFundingTsMs, isSettledEvent` | Never cross-substitute one venue's funding or mark price onto another venue's execution P&L. Missing settlement windows remain `BLOCKED_UNVERIFIED_FUNDING`. |
| **E. Aggregate `%`-Band Snapshots** *(for `H1`/`H2` prospective replication)* | Cumulative USD depth within `±0.2%, ±1%, ±2%, ±5%` of mid | `venue, sym, snapTsMs, localRecvWallMs, b02, a02, b1, a1, b2, a2, b5, a5, obi02, obi1, obi2, obi5` | Aggregate recovery proxy only — **never** attribute individual order replenishment, spoofing, or "market maker" intent from aggregate snapshots. |

---

## 3. Scope, Clock Contract & Budget-Capped Storage (`<= 1.50 GiB` Hard Cap)

### Universe & Streams
- **Fixed roster (`12` non-equity symbols):** `AXS, BNB, DOGE, ETH, HYPE, LINK, NEAR, SOL, WLD, XRP, ZEC` (the `11` symbols in `hires_s3 ∩ mv69`) + **`BTCUSDT`** recorded separately as macro reference.
- **Venues (`5` public read-only feeds, zero API keys):**
  1. `Binance USD-M` perp (flow, BBO/top-5 + `%` bands, mark/index/funding, `forceOrder`)
  2. `Binance Spot` (flow + BBO only — for true perp-vs-spot divergence)
  3. `OKX USDT-SWAP` (flow, BBO + `%` bands, mark/index/funding, `liquidation-orders`)
  4. `Gate USDT Futures` (flow, BBO + `%` bands, mark/index/funding, public liquidation feed if verified)
  5. `Bybit USDT Perp` (flow, BBO + `%` bands, mark/index/funding, `allLiquidation`)

### Clock & Receipt-Time Integrity
- Every record MUST store **both** `exchangeEventTsMs` and `localRecvWallMs` (plus NTP offset check logged once/hour; flag `CLOCK_SKEW_UNVERIFIED` if `|offset| > 250 ms`).
- No signal may read any bar until `localRecvWallMs <= decisionTsMs` — eliminates the missing-`receiptTs` limitation discovered in `hires_s3.book1m`.
- Explicit `seqGapFlag` / `wsReconnectId` / `missing` markers (zero forward-fill, zero zero-imputation).

### Explicit Storage Budget Math (`gzip` Daily NDJSON / Columnar Rotation)
Assuming `12 syms × 5 streams = 60` stream-keys, `1,440` minute bars/day (`86,400` rows/day/class):

| Data Stream | Granularity | Est. Raw/Day | Est. `gzip`/Day | 180d (6 Months) | Budget Verdict |
| --- | --- | ---: | ---: | ---: | --- |
| **B. Flow aggregates** | `1m` UTC closed | `~12.1 MB` | `~2.4 MB` | **`~432 MB`** | **IN BUDGET** |
| **A. Top-of-book BBO** (no tick L2) | `1m` snapshot + `min/max` spread | `~10.4 MB` | `~2.1 MB` | **`~378 MB`** | **IN BUDGET** |
| **E. `%`-band depth snapshots** | `1m` closed (or `5m` on low-tier) | `~11.0 MB` | `~2.2 MB` | **`~396 MB`** | **IN BUDGET** *(cap `1m` to core 6 or `2m` all 12 → `~198 MB`)* |
| **D. Mark/Index/Funding** | `1m` + settlements | `~6.9 MB` | `~1.0 MB` | **`~180 MB`** | **IN BUDGET** |
| **C. Real Liquidation Prints** | Event-driven (capped `50k`/venue/day) | `~0.5–3 MB` | `~0.1–0.6 MB` | **`~20–108 MB`** | **IN BUDGET** *(extreme cascade day auto-aggregates after cap)* |
| **Total Proposed (with `2m` `%`-bands)** | — | `~36–39 MB/d` | **`~6.7–7.2 MB/d`** | **`~1.21–1.30 GiB`** | **FITS `1.50 GiB` CAP** |
| *Full Tick L2 Order-Book Diffs (100ms)* | *Event-driven* | *`500–5,000 MB/d`* | *`100–1,000 MB/d`* | *`18–180 GiB`* | **OUT OF BUDGET** *(requires external disk / cloud)* |

### Hard Operational Guardrails (Before Owner Ever Approves Launch)
- **Disk cap:** Standalone directory outside repo (`~/token_scanner_fresh_mv/`), **hard cap `1.50 GiB`** (rotate/stop gracefully at `1.45 GiB`) + **auto-pause if host free disk `< 7.5 GiB`**.
- **CPU / RAM / IP cap:** Single lightweight Node/Python WS process (`<= 128 MB` RSS, `nice -n 15`), zero REST polling storms (exponential backoff, hard stop on `429/418`), zero interference with ports `3040`/`3043` or existing recorders.
- **No silent overwrites:** Daily immutable `.ndjson.gz` files + SHA-256 manifest generated at `00:05Z`.

---

## 4. Prospective Test Protocol & Promotion Gate
1. **Zero retuning:** Freeze exact rules *before* Day 1 byte 1 (`Short R6 H1` & `H2` verbatim on Binance + cross-venue `L1/L2/L3` from R5B).
2. **Minimum untouched forward sample:** `>= 6` months (`>= 100` closed independent episodes per arm, `>= 2` BTC volatility regimes).
3. **Execution truth:** Entry strictly at executable **BBO bid** (for short taker) at first quote strictly *after* `localRecvWallMs` + verified same-venue fees + real slippage/overshoot + exact same-venue settlement funding. Passive maker fills remain **`BLOCKED`** unless real tick L2 diffs/queue position are separately funded and captured.
4. **Statistical gates:** Beats same-timestamp liquidity/vol/BTC-regime matched random (`200` draws) AND no-book/single-venue control; `ex-best 5% > 0`; `ex-top coins` non-empty `> $1,000`; `2×` stress positive; zero `15%` permanent MTM kill; Bonferroni accounting on top of **`638` global / `379` short prior trials**.
