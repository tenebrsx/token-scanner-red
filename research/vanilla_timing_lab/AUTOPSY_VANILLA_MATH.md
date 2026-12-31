# Mathematical & Architectural Autopsy — Vanilla `STRONG_LONG` / `STRONG_SHORT`

> **Isolation:** Read-only forensic trace of frozen baseline hashes recorded in [frozen_manifest.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/frozen_manifest.json) (`git HEAD 5bde50b`, 49 files SHA-256 frozen at `2026-12-29`). Zero live code, ledgers, configs, or daemons were modified.
> **Note on `paperLogger.js`:** As documented in `AGENTS.md`, `Wallet A (Control)` (`paperLogger.js`) was previously unlocked to enable `walletAMlMonitor.js` (`enableMl: true` on live `recordLiveScan`), while **`#35 VANILLA_MIRROR_BLIND`** in `shadowVanillaMl.js` preserves pure Vanilla `8h TP1→BE` exits with `0` machine cuts. **Control A** in this lab freezes the *signal generation* (`stateMachine.js:evaluateToken`) AND pure Vanilla exit mechanics (`8h`, `TP1 50%→BE`, `TP2`, `SL` before `TP`).

---

## 1. End-to-End Pipeline & Exact Latency Map

```
Exchange REST APIs (15m klines, forming tail bar included!)
  │  server.js:587  BACKGROUND_SCAN_MS = 60,000 ms (60s)
  │  scanner.js:36  CACHE_TTL_MS = 12,000 ms (12s; live_tape shows ~19.8s median actual gap due to UI polling)
  ▼
Universe Ticker Fetch & Truncation (aggregator.js:444-456 / binance.js:24-62 / gate.js:295-320 / mexc.js:186-225)
  │  auto:     AUTO_MIN_24H_QUOTE_VOLUME = $1M, AUTO_MIN_ABS_24H_CHANGE_PCT = 5%
  │  binance:  MIN_24H_QUOTE_VOLUME = $5M,      MIN_ABS_24H_CHANGE_PCT = 8%
  │  mexc:     MEXC_MIN_24H_QUOTE_VOLUME = $500k, MEXC_MIN_ABS_24H_CHANGE_PCT = 5%
  │  RANKING:  sort(|change24hPct| DESC).slice(0, SCAN_LIMIT = 18)   <-- HARD TOP-18 CUTOFF!
  ▼
Per-Coin Parallel Enrichment (aggregator.js:458, ENRICH_CONCURRENCY = 5; binance.js:84; gate.js:180; mexc.js:235)
  │  Candles: 290 × 15m bars (72.5h) [bitget: 200 × 15m = 50h], **INCLUDES FORMING BAR candles.at(-1)**
  │  Trades:  last 100 aggTrades/fills -> 70% tradeCVD + 30% candleCVDProxy(12 bars)
  │  SpotCVD: binanceSpotVision 15m klines(36) + aggTrades(100) OR perp * 0.72 fallback!
  │  OI:      binance 15m×12 (compare [-1] vs [-5] = ~1h!), gate 15m×16 (~1h), mexc/okx/hl rollingHistory (1..6 scans = 1..6 min!)
  │  Whale:   binance topLongShortPositionRatio (15m×4), gate top_lsr_size, **mexc/okx/bitget/hl hardcoded 1.0!**
  │  Retail:  binance globalLongShortAccountRatio (15m×4), gate lsr_account, okx 1H, bitget 15m, **mexc HARDCODED 35/52/68 from funding!**
  │  Book:    depth limit=20 (±2% band around mid)
  │  HTTP timeout: 4.5s–8.5s per call, retries 0–1 (wall-clock enrichment ~1–8s across 18 coins)
  ▼
evaluateToken(snapshot)  [src/engine/stateMachine.js:27-379]
  │  Returns state code, convictionScore, longScore, shortScore, tradePlan (SL, TP1, TP2)
  ▼
Execution Handoff  [paperLogger.js:230-310]
  │  Entry price = snapshot.price (ticker lastPrice fetched before klines/enrichment — zero modeled slippage!)
  │  Cooldown: 1 open trade max per symbol (NO post-close cooldown in paperLogger.js!)
  │  No bar-close confirmation; fires immediately mid-candle on forming bar!
  │  Next-scan SL/TP grading: every 60s (19.8s w/ UI poll); live paperLogger.js adds 1m wick check when enableMl=true
```

### Key Latency Sources Separated
| Layer | Source | Exact Mechanism | Quantified Lag |
|---|---|---|---|
| **1. Universe Cutoff Lag** | `config.js:4`, `aggregator.js:449-456` | Only coins with `\|chg24h\| >= 5%` (auto) / `8%` (binance) AND ranked in **top 18 by `\|chg24h\|` DESC** are even fetched! | **STRUCTURAL / INFINITE** until a coin has *already* moved 5–8%+ AND outranked the 18th biggest mover! A fresh breakout starting at +2%→+5% is literally invisible. |
| **2. Historical Backtest vs Live Window Mismatch** | `phase212:153`, `binance.js:107` | Live feeds **`15m` candles** (`lookback=48` bars = **12h**). Prior `phase156/212` backtests aggregated to **`1h` candles** (`lookback=48` bars = **48h** — **4× slower!**). | **4× algorithmic window distortion** between live and historical tests! This lab evaluates BOTH live-native `15m` AND `1h` parity. |
| **3. Algorithmic Lag (Indicators)** | `indicators.js`, `microstructure.js` | Exact windows below — e.g. `priceChangeRecentPct` uses 4 bars (`1h` on 15m / `4h` on 1h); `bosBullish` requires **2 consecutive bars** near/above `priorHigh` (`[-2] >= 0.99×priorHigh` AND `[-1] > priorHigh`); `bosBearish` requires breaking **lowest low of bars `[-24..-4]`** (`6h` on 15m / `24h` on 1h!); `cvd` averages **12 bars** (`3h` on 15m / `12h` on 1h!); `BB` uses `20`-bar SMA (`5h` on 15m / `20h` on 1h); `Volume Profile` uses `60` bars (`15h` on 15m / `60h` on 1h). | Quantified empirically per rule in `01_baseline_and_waterfall.mjs` ("last-rule-to-fire" + bar lag vs mobility onset). |
| **4. Candle Closure vs Arrival Lag** | `binance.js:107`, `server.js:587` | Live API returns the **currently forming `15m` bar** as `candles.at(-1)`. On closed-bar historical parity (`15m`), decision fires at `barClose = t + 15m` → executable at `t + 15m` `1m open` (plus arrival/scan delay `+0m/+1m/+2m/+5m`). | Live wall-clock scan lag: `p50 ≈ 19.8s` (w/ UI polling) or `~30s` mean / `60s` worst-case (`BACKGROUND_SCAN_MS=60s`). |
| **5. Stale / Misaligned Auxiliary Data** | `binance.js:110`, `okx.js:145`, `mexc.js:392`, `rollingHistory.js` | `oiChangePct` compares **different windows across venues**: Binance/Gate `~1h` (`4×15m`), MEXC/OKX/HL `1..6` live scans (`~20s–2m` or volume-ratio fallback on first scan!). Historical `metrics` vaults only store **`1h` OI/whale/retail** (strictly `ts - 1h` closed bar in causal replay). | Cross-venue OI deltas are **NOT in consistent units**! `15m` OI history vs `1h` OI history vs `2m` rolling diff. |
| **6. Non-Symmetric Fallback Bias** | `mexc.js:392`, `aggregator.js:244-294`, `binance.js:132` | Live `MEXC` fakes `retailLongRatioPct ∈ {35, 52, 68}` purely from funding and sets `topTraderLongShortRatio = 1.0`. Live `spotCvdSlope` falls back to `perpCvdSlope * 0.72` when spot market is absent — note **`isGhostPump` (`perp >= 12 && spot <= 3`) can NEVER trigger on perp-only coins!** | Breaks `derivBear` (`retail >= 65 && topRatio < 0.95` fires constantly on MEXC if `fr > +3bp`? Wait: `topRatio=1.0` so `<0.95` is FALSE -> permanently disables that +20 bear score on MEXC!). |

---

## 2. Exact Equations, Windows & Units (Frozen Source Trace)

Let bar index `n = candles.length` (`candles[n-1]` is the latest bar `last`, `candles[n-2]` is `prev`). All units are **15m bars** in live feeds (`Δt = 15m`), or **1h bars** in `phase212` parity (`Δt = 1h`).

### 2.1 Indicator Layer (`src/engine/indicators.js`)
- **`computeAnchoredVWAP(candles, lookback=48)`** (`indicators.js:24-66`):
  - Slice `S = candles[-48:]` (`12h` on `15m`; `48h` on `1h`).
  - Find `minLow` at `minIdx` and `maxHigh` at `maxIdx`. `mid = (minLow + maxHigh)/2`.
  - Anchor: `anchorIdx = (last.close >= mid) ? minIdx : maxIdx`. If `|S| - anchorIdx < 6`, clamp `anchorIdx = max(0, |S| - 12)`.
  - Typical price `tp_i = (h_i + l_i + c_i)/3`, `vol_i = max(v_i, 1e-9)`.
  - `vwap = Σ(tp_i · vol_i) / Σ(vol_i)` over `[anchorIdx, |S|-1]`.
  - `sd = popStdDev(tp_anchor..end)` (fallback `0.01·vwap`). **`zScore = (last.close - vwap) / sd`**, rounded 2dp.
  - Note: `belowVwap` (`stateMachine.js:97`): `vwap > 0 && price < vwap`; `aboveVwap`: `vwap > 0 && price >= vwap`.
  - **Subtle unit bug / quirk:** `sd` is unweighted *population* std of typical prices, while `vwap` is *volume-weighted*; when `anchorIdx` snaps from `minIdx` to `maxIdx` across `midpoint`, `vwap` and `zScore` jump discontinuously!
- **`computeVolatilityRegime(candles, period=20)`** (`indicators.js:71-106`):
  - `mid = SMA(close, 20)`, `sd = popStdDev(close, 20)` (`5h` on `15m`; `20h` on `1h`).
  - `bbWidthPct_frac = (4 · sd) / mid`. **`isSqueeze = (bbWidthPct_frac < 0.045)`** (4.5% — **scale-unadjusted!** On `15m` alts this is much tighter/more common than on `1h`!).
  - `ATR = SMA_{14}(TrueRange)` (`3.5h` on `15m`; `14h` on `1h`).
- **`computeVolumeProfile(candles, bins=24)`** (`indicators.js:126-184`):
  - Slice `candles[-60:]` (`15h` on `15m`; `60h` on `1h`).
  - Equal-width price bins between `[minP, maxP]`. Volume assigned by `tp_i = (h+l+c)/3`.
  - `avgBinVol = totalVol / 24`. **`inAirPocket = (profile[curBin] < 0.45 · avgBinVol)`**.
  - **Subtle behavior:** Any sharp dump into fresh lows naturally lands in a sparse bin (`profile[curBin] < 0.45·avg`) — often AFTER the drop already broke out of the high-volume shelf!
- **`analyzeStructure(candles)`** (`indicators.js:191-263`):
  - `recent = candles[-24:]` (`6h` on `15m`; `24h` on `1h`).
  - `priorWindow = recent[0..20]` (bars `[-24 .. -4]`, excluding last 3 bars!).
  - `priorHigh = max(high in priorWindow)`, `priorLow = min(low in priorWindow)`.
  - `last3 = recent[-3:]`.
  - `sfpHigh = ∃c ∈ last3 : c.high > priorHigh ∧ c.close < priorHigh`.
  - `sfpLow = ∃c ∈ last3 : c.low < priorLow ∧ c.close > priorLow`.
  - `midWindow = recent[-12 .. -3]` (10 bars: `[-12 .. -3]`): `lastHigherLow = min(low in midWindow)`.
  - `recentPeak = max(high in recent[-12:])`.
  - **`chochBearish = last.close < lastHigherLow ∧ recentPeak >= 0.995 · priorHigh`**.
  - **`bosBullish = last.close > priorHigh ∧ prev.close >= 0.99 · priorHigh`** *(2-bar confirmation lag! Forces waiting for `prev` to already be within 1% of the 21-bar high AND `last` to close above it!)*.
  - **`bosBearish = last.close < priorLow`** *(waits for full close below the 21-bar low — massive lag after breakdown from a top!)*.
  - `avgVol = SMA(volume, 14)` over `recent`. `upperWickAbsorption = ∃c ∈ last3 : (h - max(o,c))/(h-l) >= 0.48 ∧ v >= 1.25·avgVol`.
  - `trend`: `SMA(close,5) > 1.015·SMA(close,14)` → `UPTREND`; `< 0.985×` → `DOWNTREND`; else `RANGE`.
- **`computeCandleCVDProxy(candles, lookback=12)`** (`microstructure.js:116-132`):
  - `buyShare_i = clamp((c_i - l_i)/(h_i - l_i), 0, 1)`.
  - `normalizedSlope = 100 · (Σ v_i·buyShare_i - Σ v_i·(1-buyShare_i)) / Σ v_i ∈ [-100, +100]` (`3h` window on `15m`; `12h` on `1h`).
  - **Note on real taker CVD:** Live feeds blend `0.7 × computeTradeCVD(last 100 trades) + 0.3 × computeCandleCVDProxy(12 bars)`. In `chunks_1m`, we have exact `takerBuyBaseVol` so we can measure BOTH `proxy` and `real perp taker CVD`!

### 2.2 Derived Flags & Hard Veto (`src/engine/stateMachine.js:68-115`)
- `priceChangeRecentPct = 100 · (candles[-1].close - candles[-5].close) / candles[-5].close` (`1h` on `15m`; `4h` on `1h`).
- `isGhostPump = priceChangeRecentPct > 3 ∧ perpCvdSlope >= 12 ∧ spotCvdSlope <= 3`.
- `isDeepNegFunding = fundingRate <= -0.002` (`-20 bps` per interval — **UNNORMALIZED across 1h/4h/8h funding intervals!**).
- `isExtremePosFunding = fundingRate >= +0.0005` (`+5 bps` per interval).
- `isOverextended = zScore >= 2.3 ∨ change24hPct >= 35`.
- `isFundingClockTrap = minsRemaining <= 30 ∧ fundingRate <= -0.003` (`-30 bps`).
- `shortVetoed = (isDeepNegFunding ∧ (oiChangePct > 4 ∨ spotCvdSlope > 5)) ∨ isFundingClockTrap`.
- **`classifyQuadrant`** (`microstructure.js:184-233`):
  - `REAL_MOMENTUM`: `priceChangeRecentPct >= 1.2 ∧ oiChangePct >= 2.0 ∧ spotCvdSlope >= 8 ∧ perpCvdSlope >= 5`.
  - `SHORT_COVERING`: `priceChangeRecentPct >= 1.2 ∧ oiChangePct <= -2.0`.

### 2.3 Scoring Buckets (`src/engine/stateMachine.js:154-224`)
Since live feeds set `hasOnChainData = false` (`binance.js:228`, `gate.js:272`, `mexc.js:399`, `okx.js:264`, `bitget.js:208`, `hyperliquid.js:192`), effective weights (`stateMachine.js:199-207`) are:
$$w = (\text{deriv}: 0.30,\; \text{flow}: 0.30,\; \text{struct}: 0.30,\; \text{onChain}: 0.00,\; \text{ctx}: 0.10)$$
Each raw bucket is clamped to `[0, 100]` before multiplying by `w`, then rounded (`Math.round`):

**`longScore` (base = `40·0.3 + 40·0.3 + 40·0.3 + 50·0.1 = 41.0`):**
- `derivBull = clamp(40 + [30 if oi>3 ∧ ¬extPosFr ∧ fr≤2bp else 15 if oi≥1 ∧ ¬extPosFr ∧ fr≤2.5bp] + [25 if fr≤-20bp ∧ oi>4] + [15 if basis<-0.05 ∧ spotCvd>5], 0, 100)`
- `flowBull = clamp(40 + [35 if spot≥10 ∧ perp≥5 else 20 if spot≥5 ∧ perp≥3] + [15 if spot≥12 ∧ spot>perp] + [10 if obi≥15], 0, 100)`
- `structBull = clamp(40 + [35 if isSqueeze ∧ bosBullish] + [20 if aboveVwap ∧ trend==UPTREND] + [25 if sfpLow ∨ liqFlush], 0, 100)`
- `ctxBull = clamp(50 + [30 if btcRS≥3] + [15 if fundingClock≤30m ∧ fr<-20bp], 0, 100)`

> **CRITICAL MATHEMATICAL PROOF — `STRONG_LONG` IS NEARLY UNREACHABLE WITHOUT `btcRS ≥ 3%` OR `sfpLow` OR `isSqueeze ∧ bosBullish`!**
> Check the threshold: `longScore >= 75` (`config.js:22`)!
> With `hasOnChainData = false` and `perpCvd = spotCvd` (so `spot > perp` = 0!) and `obi = 0`:
> - Max `flowBull` = `40 + 35 = 75` → contributes `22.5` (with `obi >= 15`: `85 → 25.5`; with `spot > perp`: `90 → 27.0`).
> - Typical `derivBull` (`oi > 3%`, `fr ≤ 2bp`): `40 + 30 = 70` → contributes `21.0` (max `100 → 30.0` only with `fr ≤ -20bp`!).
> - `structBull` in a clean breakout (`aboveVwap ∧ UPTREND`, NOT in tight `BB < 4.5%` squeeze, NOT `sfpLow`): `40 + 20 = 60` → contributes `18.0`!
> - `ctxBull` (`btcRS < 3%`): `50` → contributes `5.0`; with `btcRS >= 3%`: `80` → contributes `8.0`!
> - **SUM without `btcRS ≥ 3%`:** `21.0 + 22.5 + 18.0 + 5.0 = 66.5` (**FAILS 75!**).
> - **SUM with `btcRS ≥ 3%`:** `21.0 + 22.5 + 18.0 + 8.0 = 69.5` (**STILL FAILS 75!!**).
> - **To hit `75` without `isSqueeze ∧ bosBullish` or `sfpLow` or `fr ≤ -20bp`, a coin must simultaneously have `spot > perp` (`+4.5`) AND `obi >= 15` (`+3.0`) AND `btcRS >= 3%` (`+3.0`) — OR already be in a deep `fr <= -20bp` squeeze (`+7.5`)!**
> - **Notice the timing trap:** `bosBullish` + `trend==UPTREND` (`SMA5 > 1.015·SMA14`) + `btcRS >= 3%` + `change24h >= 8%` + `priceChangeRecent >= 1.2%` + `spotCvd(12 bars) >= 10` ALL fire **AFTER** a massive expansion leg — and **`isSqueeze ∧ bosBullish`** requires `BB < 4.5%` (rare on volatile movers!) while `trend==UPTREND` requires a **1.5% SMA5/SMA14 spread**!

**`shortScore` (base = `41.0`):**
- `derivBear = clamp(40 + [25 if fr≥5bp] + [25 if oiDivBear ∨ quad==SHORT_COVERING] + [15 if basis>0.15] + [20 if retail≥65 ∧ topRatio<0.95] + [-35 if fr≤-20bp], 0, 100)`
- `flowBear = clamp(40 + [25 if isGhostPump] + [30 if spot≤-8] + [20 if upperWickAbs] + [15 if spoofFlip] + [10 if obi≤-15], 0, 100)`
- `structBear = clamp(40 + [20 if isOverextended] + [25 if sfpHigh] + [25 if chochBearish] + [20 if belowVwap ∧ inAirPocket] + [10 if dominantMagnet==LONG_LIQS_BELOW], 0, 100)`
- `ctxBear = clamp(50 + [25 if pumpAgeLegs≥3 (chg24>60%)] + [20 if sectorLaggard], 0, 100)`

> **CRITICAL MATHEMATICAL PROOF — `STRONG_SHORT` CHASES `bosBearish` INTO ALREADY-DUMPED AIR POCKETS!**
> `STRONG_SHORT` rule (`stateMachine.js:244-252`):
> 1. `!shortVetoed`
> 2. **`belowVwap`** (`price < anchoredVWAP` over `48` bars)
> 3. **`inAirPocket ∨ bosBearish`** (`last.close < minLow([-24..-4])` OR `profile[curBin] < 0.45·avgBinVol`)
> 4. **`spotCvdSlope <= -6`** (averaged over 12 bars!)
> 5. **`shortScore >= 75`**!
> - **Notice the structural contradiction:** On a breakdown (`belowVwap ∧ bosBearish`), `isOverextended` (`z ≥ 2.3 ∨ chg24 ≥ 35`) is usually FALSE, `sfpHigh` / `upperWickAbs` happened bars ago and rotated out of `last3`, and `change24h >= 8%` means `dominantMagnet == LONG_LIQS_BELOW` (`price < swingLow * 1.03`) only fires right at the **bottom** of the range — *after* the move already dumped!
> - Meanwhile in a **`+10%..+40%` pump reversal** (`shortScore` boosted by `isOverextended` + `chochBearish` + `pumpAgeLegs>=3`), `inAirPocket` triggers **inside an already-dumped vertical red candle**, meaning `STRONG_SHORT` routinely **sells the hole** — which explains why **`phase212` found `STRONG_SHORT` lost `-2.48%` (`PF 0.50`) as SHORT and MADE `+1.90%` (`PF 1.73`) inverted as LONG**, AND live `paper_trades.json` shows `STRONG_SHORT` at **`-0.715%/tr` (`sum -9.30%`, `n=13`)**!

### 2.4 Decision-Tree Priority Order (`stateMachine.js:217-305`)
States are checked **mutually exclusively, top-to-bottom**:
1. `FORCE_EXIT` (only if `activePosition` passed — `scanner.js` passes `null`!)
2. `SQUEEZE_TRAP` (`shortVetoed ∧ (chg24 >= 20 ∨ z >= 1.5 ∨ domMagnet == SHORT_LIQS_ABOVE)`) — **note: silently blocks `CAPITULATION_FLIP` AND `STRONG_LONG` too!** (A deeply negative funding squeeze breakout with `chg24 >= 20` and `oi > 4` gets labeled `SQUEEZE_TRAP` instead of `STRONG_LONG`!!)
3. `CAPITULATION_FLIP`
4. **`STRONG_SHORT`** *(takes priority over `FLIP_SHORT`, `NEAR_EXHAUSTION`, `STRONG_LONG`!)*
5. `FLIP_SHORT`
6. `NEAR_EXHAUSTION`
7. **`STRONG_LONG`** *(can be masked by #2 `SQUEEZE_TRAP`! Also masked by #4–#6 if bearish triggers co-fire!)*
8. `HOLD_TRAIL`
9. `CHOP_NO_TRADE`

### 2.5 Trade Plan Units (`stateMachine.js:336-412`)
- `ATR = volRegime.atr` (14-bar simple avg True Range; fallback `1.5%`).
- **`STRONG_LONG`:** `SL = clamp(lastHigherLow · 0.998, px - 2.8·ATR, px - 1.1·ATR)`; **`TP1 = px + 1.5·ATR`**, **`TP2 = px + 3.2·ATR`**.
- **`STRONG_SHORT`:** `SL = clamp(recentSwingHigh · 1.002, px + 1.1·ATR, px + 2.8·ATR)`; **`TP1 = px - 1.5·ATR`**, **`TP2 = px - 3.2·ATR`**.
- Note: On `15m` candles, `1.5·ATR` is typically `~1.0%–2.5%` (tiny vs `0.40%` RT fee + `2.0%` SL overshoot!!). On `1h` candles (`phase212`), `1.5·ATR` is `~2%–6%`.

---

## 3. Label Accuracy vs Downstream Trade-Mapping Matrix

| Module / Wallet | `STRONG_LONG` Mapped Side | `STRONG_SHORT` Mapped Side | Notes / Veto / Horizon |
|---|---|---|---|
| `src/config.js:47,87` & `stateMachine.js:350,372` | `LONG` | `SHORT` | Canonical label & `tradePlan.direction` |
| `paperLogger.js` (`Wallet A Control`) | `LONG` | `SHORT` | `8h`, `TP1 50%→BE`, `enableMl:true` live (`0.12%` RT in raw logger) |
| `shadowVanillaMl.js` (`#35–#37`) | `LONG` | `SHORT` | `#35` blind control (`8h TP1→BE`, `0.40%` RT, `2%` SL slip) |
| `shadowWalletB.js` | `LONG` (filtered) | `SHORT` | Adds `STRONG_LONG` gate (`spot<90, Z>=1, OI>=10%, fr<=0.01%`) |
| `shadowWalletC/D/E.js` (+ `1m`/`Core`) | `LONG` (`C/D`; dropped in `E`) | `SHORT` (vetoed if `br>70%`) | `E` is Core-5 (no `STRONG_LONG`) |
| `shadowWalletALab.js` (`A_ML_NOUTC`) | `LONG` | `SHORT` | Gated by `wallet_a_ml_shadow.json` `p65` |
| `shadowWalletALab.js` (`SS_INV_WATCH`, `L1571`) | — | **`LONG` (INVERTED!)** | Watch-only `8h`, wide `6×ATR` SL |
| `shadowWalletALab.js` (`isRebornFamily`, `L1553`) | — | **`LONG` (INVERTED when `ssInvLong48`)** | `48h`, `fundBps >= ssInvMinFundBps` |
| `shadowCarryApex.js` (`#28/#29`, `L654, L673`) | — | **`LONG` (INVERTED when `fr >= +1bp`!)** | `isS = (code === 'FLIP_SHORT')` -> `STRONG_SHORT` enters **`LONG`** `48h` `TP40`! |

---

## 4. Exact Missingness & Prior-Mining Audit of Cached Datasets

| Dataset | Window | Resolution & Real Fields | Missing Fields (NEVER Fabricated!) | Prior Mining Status |
|---|---|---|---|---|
| **18M High-Res (`h2`, `h1`, `90d_oos`, `90d`)** | `2025-07-01 → 2026-12-25` (`542d`, ~160–181 Binance clean perps, `BTCUSDT` separate) | `15m` OHLCV+QV, **`1m` OHLCV + real `takerBuyBaseVol`**, real `1h` `oi1h/whale1h/retail1h`, real `funding` | Spot CVD, L2 `orderBook`/`obiPct`, live perp/spot basis, live `aggTrades` sub-minute imbalance | **PREVIOUSLY MINED** (`phase156–212`). Split here: `TRAIN 2025-07..2026-03`, `DEV 2026-04..2026-07`, `HOLDOUT_INT 2026-08..2026-12-25` (48h purge gaps), still flagged **not fresh!** |
| **`blind_q1/q2_2025` + `blind_2025_06`** | `2025-01-01 → 2025-06-30` (`181d`, ~420–465 perps incl. delisted + `btc_2025_h1`) | `15m` & `1m` CSV zips incl. **`taker_buy_volume` & `quote_volume`**, `archive_2021_2025h1_funding` + `blind_2025_06` fund | **`1h` OI, whale, retail**, Spot CVD, L2 book | Less mined for `15m` timing; **proxy-free OHLCV+takerFlow+funding sleeve only!** |
| **`archive_2021_2024_1h` + `unseen_2025_2026_listings`** | `2021-01-01 → 2026-11-30` (`695` coins incl. delisted!) | `1h` OHLCV+QV, real `funding` | OI, whale, retail, takerBuy, Spot CVD, L2 book | Previously mined in `6Y` studies (`C3/T1/S3/Carry/Beast`); **price+funding only!** |
| **`hires_s3`** | `2026-11-26 → 2026-12-25` (`30d`, `26` coins) | **`1m` klines+takerBuy**, **`mark1m/index1m/premium1m`**, **`metrics5m` (real 5m OI/topAcct/topPos/globalAcct/takerLS)**, **`book1m` (real 1m L2 depth & OBI)** | Spot CVD (perp-only) | Used in `§11–12/§53` for execution/Carry; **untouched for Vanilla timing!** |
| **`live_tape` + `paper_trades.json`** | `2026-12-26 → 2026-12-29` (`91` closed, `11` open, `1,403+` scans/day) | Real live Gate/MEXC/OKX/Bitget/HL/Binance-Spot snapshots, exact wall-clock timestamps | Historical pre-Dec-26 live tape | Live daemon control record |
