# Master Diagnostic & Roadmap — The Smartest Verified Bot We Can Build

*Compiled from `1,120+` trials across `694` zero-survivorship Binance USDT-M perps (`2021-04 → 2026-11`), `5Y` S3 `daily/metrics` (`2022–2026`), `18M` `1m` execution audits, `5.12M`-frame Anti-Cheat V2 (`bookDepth` + `1m` mark/index + `4h/8h` exact funding + future-poisoning proofs), `9M` strictly causal multi-exchange live data (`OKX`, `Gate.io`, `Bitget`, `Hyperliquid`, `Binance Spot Vision`), and live `Wallet E` forensics.*

> [!IMPORTANT]
> **Core Lesson:** What looks "intelligent" on `20` coins × `5` months (`COIN_DIR_MEMORY`, `WHALE/RET DIV`, `ONLINE SGD ML`) frequently **blows up or stalls** over `5–6` years. The smartest bot is NOT the most complex neural net — it is the one where **every single piece survived `5–6` years, strict anti-cheat execution, real `bookDepth` friction, and `PRE4Y` out-of-sample checks.**

---

## 1. Master Scorecard: What Survived `5–6Y` vs. What Died

### Verified Survivors (Keep & Build Around)

| Component / Strategy | Evidence Horizon | Key Verified Result (`$10k` Start) | Why It Works |
|---|---|---|---|
| **Dynamic `PCVD_RANK_DAILY` (`q10% 3T`)** | `6Y` (`694` perps) + `1m` audit | **`$793,298 (+116.6%/yr), DD 28.3%, SR 2.01, DSR 94.4%`** · `6/6` green · `PO: +68.3%, SR 1.42` · `1m`: `0` extra wicks | Persistent leveraged taker flow (`takerBuyQuoteVol`) cross-sectionally ranked daily inside live `Top-75` active alts |
| **`CHAMP-B`: `EWM10 + BUF25 + adv^0.25 + REV_3D(0.15) + BTC BH`** | `6Y` (`694` perps, `M=1,380`) | **`$156,562 (+62.6%/yr), DD 24.7%, SR 2.36 (2.22/2.74), DSR 98.9%, adv=$1,306M`** · `lag+2d [S3]`: **`SR 2.09, DSR 95.0%`** | **#1 single sleeve!** Pullback/pop entry timing + capacity-aware sizing cut DD & raised `PRICE-ONLY` to `SR 1.96` (`REV20`) |
| **`U1 DYN <= 1.0×` (`CHAMP-A/C + C3 + T1`)** | `6Y` (`694` perps, `M=1,380`) | **`$252k–$325k (+77–85%/yr), DD 26.8–30.0%, SR 2.33–2.37, DSR 98.6–99.0%`** · `lag+2d`: **`SR 2.15`** | Live in `Wallet U1` (`GET /api/paper/u1`); `PCVD–T1 corr=-0.094`, `PCVD–C3=-0.030`, `P(Loss)=0.00%` |
| **`EWM(hl=10d)` + `BTC BETA-HEDGE` (`q15 7T`)** | `6Y` (`694` perps, `M=1,240`) | **`$175,788–$253,462 (+66–77%/yr), DD 21.6–22.4%, SR 2.22–2.23, DSR 97.6–97.9%`** · `lag+2d [S3]`: **`SR 1.95`** | Previous `P1 v2` anchor, now upgraded to `CHAMP-B` |
| **`q15% 7T + invVol + peakDef + linWt + chopExit + BTC_VOL_CAP`** | `6Y` (`694` perps, `M=1,150`) | **`$194,241 (+68.9%/yr), DD 24.6%, Calm 2.80, SR 2.11 (1.91/2.63), DSR 95.8%`** (`21:+83, 22:+19, 23:+64, 24:+27, 25:+113, 26:+102`) | Previous `mRank` baseline superseded by `EWM(hl=10d)` |
| **`ENSEMBLE 50/50 q15Smart + q10Inv`** | `6Y` (`694` perps, `M=1,150`) | **`$225,439 (+73.4%/yr), DD 25.1%, Calm 2.92, SR 2.10 (1.94/2.55), DSR 95.7%`** (`21:+88, 22:+20, 23:+72, 24:+35, 25:+114, 26:+101`) | Combines `q15` steadiness with `q10` tail capture cleanly |
| **`PCVD_RANK_DAILY` (`q15% 7T`)** | `6Y` (`694` perps) | **`$219,994 (+72.7%/yr), DD 23.0%, SR 1.95, DSR 92.2%`** · `6/6` green | Smoother breadth (`11L/11S`), lower turnover, higher capacity |
| **`+ INVERSE_VOL (1 / rv20d)`** | `6Y` (`694` perps) | `q10% 3T`: **`SR 2.05, DD 26.2%, DSR 94.6%`** · `q15% 7T`: **`SR 1.99, DD 18.8%, DSR 93.0%`** | Stops putting the same dollar risk on chaotic micro-caps as on `ETH`/`SOL` |
| **`+ LINEAR_RANK_WT` *(on `q15% 7T`)* ** | `6Y` (`694` perps) | **`SR 2.00 (2.01/2.07), DSR 93.1%`** · `22:+25%, 24:+24%` | Emphasizes stronger tails without dropping breadth below `11L/11S` |
| **`q15% + invVol + peakDef + linWt`** | `6Y` (`694` perps) | **`$121,968 (+55.6%/yr), DD 18.9%, SR 2.03 (2.01/2.08), DSR 94.0%`** (`21:+98, 22:+29, 23:+36, 24:+35, 25:+76, 26:+48`) | **Steadiest single sleeve across every crypto regime (`2021–2026`)** |
| **`+ EARLY_CHOP_EXIT`** *(decay across `0.50`)* | `6Y` (`694` perps) | `q15% 7T`: `$220.0k → $226.2k (SR 1.97)` · `q10% 3T`: neutral (`SR 2.01`) | Never hurt; cuts underwater legs once taker-flow edge evaporates |
| **Uncorrelated `C3_LIQ20` *(96h cascade)* ** | `18M` `1m` + `6Y` | `18M 1m`: `+18.0% (DD 4.8%, PF 1.69)` · `30DB`: `+4.9% (PF 12.45)` · `0` flash-crash liqs | Fires only when `>=15%` of market dumps `<= -15%` — monetizes forced liquidations |
| **Uncorrelated `T1_SPOT` *(BTC/ETH/SOL SMA50)* ** | `18M` `1m` + `6Y` | `5M HO: +14.1% (SR 1.95)` · `18M: +10.1%` | Captures macro spot beta trend; sits in cash during bear/chop |
| **`DYN <= 1.0×` Idle-Cash Allocator** | `6Y` w/ explicit swFees | `q15% 7T`: **`$556,831 (+103.5%, DD 24.5%, SR 2.25)`** · `q10% 3T`: **`$1,674,272 (+147.2%, DD 27.6%, SR 2.28, DSR 99.0%)`** | Eliminates `~58.5%` dead cash in static `TRI_RANK` with zero leverage above `1.0×` |
| **Multi-Exchange Live Taker Mesh** | `9M` strict causal | `OKX + Gate + Binance Spot` (`0%` Bin perp): **`+91.2% (SR 2.08, 30D +3.6%)`** · `HYBRID_S3_GATESPOT q15% 7T`: **`+101.5% (SR 2.70)`** | Cuts single-venue noise & bridges geo-blocked `fapi.binance.com` (`451`) legally |
| **`MARK`-Price Stop Triggers** | `30D` `1m` (`8,628` win) | Eliminates **`10.1%` phantom `LAST`-price wick stops** (`MARK-only = 0`) | Matches real perp exchange liquidation/stop mechanics |
| **`RETAIL FADE (-globalAcctLS)` + `PCVD` Rank Blend** *(FALSIFIED on `150c`!)* | `5Y` S3 (`150` coins, `2022–2026`) | `60c`: `SR 1.47` → **`150c`: `SR 0.70 (H1 1.12 / H2 0.04)`, `EX-TOP-10 SR 0.08`, `LAG+1WK SR 0.01`** | Solo `RETAIL_FADE` collapsed to **`-7.2%/yr (SR -0.30, 26:-35%)`**. Kept only as paper challenger; NOT promoted! |
| **`q10 3T PCVD+CARRY`, `CVD ACCEL`, `VW-CVD`, `CVD T-STAT`, `CARRY SOLO`** | `6Y` (`694` perps, `M=1,240`) | `CARRY`: `PO OOS SR 0.99→0.31` · `ACCEL`: `SR 0.01` · `VW`: `SR 1.74` · `T-STAT`: `SR 1.67` · `CARRY SOLO`: `SR 0.26` | All cleanly rejected by multi-year lag/price-only stress checks |

### Confirmed Failures & Mirages (Kill / Do Not Ship)

| Hypothesis / Feature | Short-Window Illusion | Multi-Year / Anti-Cheat Reality | Diagnosis |
|---|---|---|---|
| **`COIN_DIR_MEMORY` *(per-coin grudges)* ** | `+28.6%` boost on `20` coins × `164d` | **`q10% 3T`: `$793k → $31.0k (DD 52.8%, SR 0.75, DSR 6.2%)`!!** | Blocking coins after losses throws away their biggest mean-reversion rebounds |
| **`WHALE/RET DIV` *(solo `topPosLS/glob`)* ** | **`+33.1% (SR 1.63)` `#1` on `20` coins × `164d`!** | **`5Y`: `$8,510 (-3.2%/yr, DD 63.1%, SR -0.04)`** (`24:-45%, 25:-21%`) | Regime-dependent (`2023/2026` hot, `2024–25` crushed). Never run standalone! |
| **`topPosLS` / `topAcctLS` / `takerLS 5m`** | Looks intuitive | `5Y`: **`-21.1% / -22.9% / -21.2%/yr` (`SR -1.10 to -0.64`)** | Crowded raw ratios mean-revert inconsistently across coins |
| **Online SGD ML (`V6` / `V7`)** | `V6`: `+51.1% (SR 2.11)` overall | `V6 H2`: **`-5.1%`** (vs `V1 Rules +20.2%`) · `V7 Pure ML`: **`-35.5%`** | Overfits `~120–250` matured trades; needs thousands of independent episodes |
| **`SPOT_ONLY` Taker CVD** | `+14.6% (SR 1.37)` on `9M` | **`6Y`: `$8,812 (-2.2%/yr, SR 0.03)`** (`q15%: -3.5%`, `q20%: 0.0%`) | Spot flow is NOT perp leverage/squeeze flow |
| **`OBI ±1% / ±5% FADE`** | `-620 bp` on `12` coins × `30D` | **`6M` Anti-Cheat V2: `-10.1% / -23.1%`** | `30D` sample noise |
| **`INTRADAY 15M OB + OI`** | `+0.031` raw `15m` IC | **`6M` Anti-Cheat V2: `-99.6%` (`$40`, `34,489` trades)** | Real `bookDepth` impact + `5bp` fee (`25.2 bp` RT) obliterates fast churn |
| **`PURE_RET_EPS` (`RET_21d ⊥ CVD_21d`)** | Proxy looked like momentum | **`6Y` price-only: `-13.4%/yr (DD 75.3%, SR -0.31)`** | Price momentum was a noisy proxy for taker order flow (`PCVD`) |
| **Wallet E `POS_FUND_PRE` + `CHOP` Gap** | `+$39.75` realized overall | `POS_FUND_PRE 0W/4L (-$60.05)` · `V0` emu **`-53.0%`** | Fixed thresholds, ignores `CHOP_NO_TRADE`, `60m` cooldown re-shorts winners/losers |
| **`VOL_SCALED_SL (30–90%)` / `q5% (3L/3S)`** | Looks adaptive / huge raw `$` | `volSL`: `SR 2.01 → 1.92` · `q5%`: **`DD 52.2%, 2022: -32%`** | Flat `SL=60%` + `q10%–q15%` beats both |
| **Blind-Window Anecdotes (`slCd 7/14d`, `coinAge≤365d`, `shortVol≤150%`, `skipLong r21<-10%`, `60/40 L/S`)** | Looked clean in `2026-07..12` | ALL degraded `6Y` Sharpe (`1.90 → 1.39–1.87`) | Overfit to `ESPORTS×6` and one `5M` window |

---

## 2. Architecture of the Smartest Verified Bot

**Name:** `Unified Adaptive Tri-Sleeve Engine v1` *(strictly `<= 1.0×` gross, zero curve-fit ML, zero hidden leverage)*

```mermaid
flowchart TD
    A["Multi-Exchange Live Mesh (6 Venues: Gate, MEXC, OKX, Bitget, HL DEX, Binance Spot Vision)"] --> B["Causal Feature & Hygiene Engine"]
    S3["data.binance.vision S3 (d-2 Perp klines + metrics + 30s bookDepth)"] --> B

    B --> C["Regime & Liquidity Filter (Active Top-75 7d Vol, real bookDepth RT cost hurdle, Mark-Price stop feed)"]
    C --> D1["Sleeve 1: PCVD_RANK_DAILY (Core Alpha: q15% 7T + InvVol + LinWt, or q10% 3T)"]
    C --> D2["Sleeve 2: C3_LIQ20 Cascade Bounce (Activates ONLY when >=15% perps <=-15% / 24h, 96h hold)"]
    C --> D3["Sleeve 3: T1_SPOT Macro Trend (BTC/ETH/SOL SMA50 + Vol25% target)"]

    D1 --> E["Dynamic Idle-Cash Allocator (<= 1.0x Gross Cap, C3 reserve during cascades, T1 target 0.35, PCVD fills remainder)"]
    D2 --> E
    D3 --> E

    E --> F["Execution & Risk Guard (MARK-price SL +60%, Early CHOP_BLEED cut on 0.50 decay, 25% of ±1% bookDepth order cap, >=1m latency)"]
    F --> G["Live Tape Recorder (Top-20 L2 Books + Cross-Exchange dataSources + Exact 4h/8h Funding)"]
    G --> H["Paper-Only Head-to-Head Scorecard (Wallet P1 vs C3 vs T1 vs R1 vs E)"]
```

### Why This Beats Every Previous Bot
1. **No single-coin emotional memory** (fixed the `COIN_DIR_MEMORY` trap), **but real per-coin risk normalization** (`1 / rv20d` inverse-vol sizing + real `bookDepth` cost ceiling + `4h/8h` exact funding).
2. **No dead cash** (`DYN <= 1.0×` puts `~58.5%` idle capital into the `6/6`-green `PCVD` sleeve, lifting `STATIC TRI +31.5%` → **`+103.5%` (`q15% 7T`, `DD 24.5%, SR 2.25`)** or **`+147.2%` (`q10% 3T`, `DD 27.6%, SR 2.28`)** — *without exceeding `1.0×` leverage*).
3. **No single-venue blind spot** (routes around geo-blocked `fapi.binance.com 451` and `bybit 403` cleanly using `6` public `HTTP 200` exchanges covering `1,755` unique perps).
4. **No phantom stop-outs** (`MARK`-price triggers cut `10.1%` of `LAST`-only wick stops) and **no stuck-exit traps** (risk-reducing closes always execute even during `bookDepth` dropouts).

---

## 3. Honest Failure Modes & Reality Limits
- **Thin-alt real book-depth ceiling:** On `SIREN`, `PIPPIN`, `LAB`, `TAC`, `OPG`, `STG`, median `±0.2%` depth is **`$3k–$14k`**. Practical market-order size before slippage spikes past `30–50 bp` is **`~$2k–$5k` per thin-alt leg** (total realistic capacity far tighter than `1%` ADV `$4.0M`!). Use **limit/TWAP execution** before ever scaling past `$50k–$100k`.
- **Tail concentration:** Removing the `Top-10` coins over `6Y` keeps `q10% 3T` `6/6` green (`$78,564, +44.0%, DD 34.6%`), **but drops Sharpe from `2.01 → 1.13`**. Expect lumpy months.
- **No `6Y` public OKX/Gate taker archive:** `ALL_LIVE_NO_BIN_PERP` (`+91.2%, SR 2.08` over `9M`) and `HYBRID_S3_GATESPOT` (`+101.5%, SR 2.70`) **must** earn their `6Y` trust forward on paper.
- **Drawdown tradeoff on `DYN <= 1.0×`:** `STATIC TRI` (`DD 8.6%`, `P(DD≥30%) = 0%`) vs `DYN <= 1.0× q10% 3T` (`DD 27.6%`, bootstrap `DD Med 32.5%`, `P95 47.3%`, `P(DD≥30%) = 64.7%`). Pick the tier matching your actual pain tolerance.
- **Remaining simulation gap:** Free S3 lacks `bookTicker` tick-level spread & FIFO resting queue priority (`liveTape.js` captures exact top-20 live books forward from today).

---

## 4. Phased Build Roadmap

```mermaid
flowchart LR
    P1["Phase 1: Wire Paper Wallet P1 (BIN_LAG2 vs HYBRID_S3_GATESPOT vs ALL_LIVE_NO_BIN_PERP)"] --> P2["Phase 2: Dynamic Top-75 Test of RETAIL_FADE (-globalAcctLS) + PCVD Tiebreaker"]
    P2 --> P3["Phase 3: Upgrade/Prune Wallet E (Retire POS_FUND_PRE, add CHOP_BLEED, switch R1/T1 to auto mesh)"]
    P3 --> P4["Phase 4: Paper Wallet U1 (Unified DYN <= 1.0x Allocator w/ bookDepth Caps + MARK Stops)"]
    P4 --> P5["Phase 5: 30-90D Live-Tape Audit (Real L2 Fills, Real Funding, Zero Bugs Before Any Real $)"]
```

1. **Phase 1 — Isolated Paper-Only `Wallet P1` *(LIVE — `83/83` tests passing, browser-verified `0` errors)*:**
   Deployed in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) (`data/paper_trades_wallet_p1.json`, `GET /api/paper/perpcvd`) with `4` side-by-side paper sleeves (`<= 1.0×` gross, `q15% 7T + InvVol + PeakDef(-5%) + LinWt + ChopExit + BTC_VOL_CAP`, `SL+60%`, `14bp` RT, plus `±35%` cross-venue spot ticker collision guard). First live refresh: Pool `90` (`S3:80, Gate:84, OKX:75, Spot:61, LSR:84`, `18–20` legs open per sleeve, exact `$1.00` tranche fee, screenshot [final_step_20.png](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/browser_evidence/ff78bd0b-801a-495c-80e8-6fbe258e905d/final_step_20.png)):
   - `P1_SMART_S3`: `BIN_LAG2 [S3]` (`6Y`-proven anchor, `SR 2.11, DSR 95.8%`)
   - `P1_HYB_GATESPOT`: `S3 d-2..d-29` + live exact-UTC `Gate + Spot` `d-1..d-0`
   - `P1_LIVE_NONBIN`: `OKX (causal UTC+8) + Gate + Spot` (`0%` Binance perp)
   - `P1_CROWD_BLEND`: Live `PCVD` + `RETAIL_FADE (-log(lsr_account) * 0.25)`
2. **Phase 2 — `6Y` Smart Upgrades & `5Y` `60`-Coin `RETAIL FADE` Test *(COMPLETED — `M = 1,150`)*:**
   - Verified `BTC_VOL_CAP (4%/d)` lifted `q15 7T smart` to **`SR 2.11 (DSR 95.8%)`** and `ENSEMBLE 50/50 q15Smart+q10Inv` to **`$225,439 (+73.4%/yr), SR 2.10 (DSR 95.7%)`**.
   - Rejected `FUND_GUARD` (dropped `q15` `SR 2.08 → 2.00`, `q10` `2.05 → 1.95`, `ENSEMBLE` `2.10 → 2.01`).
   - Verified **`RANK BLEND PCVD + RETAIL_FADE`** across `60` coins × `5Y`: **`SR 0.68 → 1.47`, `DD 29.8% → 16.4%`, `5/5` green years (`corr = 0.199`)**. *Next sensitivity check:* sweep `retailFadeWeight` `0.10–0.50` and dynamic `Top-75`.
3. **Phase 3 — Multi-Venue Failover & Legacy Cleanup:**
   - *Done:* Switched `Wallet T1` and `Wallet R1` background refresh ticks in [server.js](file:///Users/tenebrisx/Downloads/token-scanner/server.js) from `'mexc'` to `'auto'` (`6`-venue failover); left frozen `Wallet E` untouched for clean A/B comparison.
   - *Optional next:* Create an isolated `Wallet E-v2` (retiring `POS_FUND_PRE 0W/4L` and adding `CHOP_BLEED`) if you want to keep testing short-term intraday setups.
4. **Phase 4 — Unified Paper Portfolio `Wallet U1` (`DYN <= 1.0×`):**
   - Wire dynamic allocator (`C3` `0.50×` reserve during cascades, `T1_SPOT` `0.35` target, `PCVD` fills remaining `<= 1.0×`), **`MARK`-price stops**, real **live `bookDepth` / L2 order-book impact estimator**, **limit/TWAP execution simulation** (compare taker vs maker fees!), and **exact `1h/4h/8h` funding**.
5. **Phase 5 — `30–90D` Live-Tape Gate Before Any Real Capital:**
   - Replay accumulated `~/token_scanner_cache/live_tape/*.jsonl.gz` (real top-20 books, real cross-exchange spreads, real liquidations, zero missing `bookTicker`) and require: **live `SR > 1.0`**, **actual fill slip within `±30%` of model**, **`0` stuck exits / `0` leverage leaks**, and **realized drawdown consistent with bootstrap `P50`**.

---

1. **Phases 1–13 Complete (`SUPER-X` / `SUPER-D` / `SUPER-G` Live + `Wallet P1` 8-Sleeve + `17/18` Live `Lim30` Proof):**
   - **Flagship One-Wallet (`Wallet U1`, [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js), `GET /api/paper/u1` — `4` live books):**
     - **`U1_SUPER_X` *(PROMOTED LIVE primary · `C1 48h`!)*:** `C1(br>=15%, 48h) <= 20%` + `T1-10 <= 20%` + `G 50/50 ENS(+CLV15)` — **`7Y` (`M=1,980`, `20/20` cell plateau `SR 2.73–2.98`): `~$1.26M (+103%/yr), DD ~32%, SR 2.98 (3.15 / 2.76)`, `65/82` (`79.3%`) green months, `23/24` positive rolling `12M` windows**; **true daily-staggered `5.12M` `1m` `bookDepth` (`164d`, `PASS 344/344`): `+32.9% MKT / +34.4% LIM30, DD 25.4–25.8%, SR 1.66–1.72` (swept pure `CVD` `7/7`, `94.0%` maker fills, `+$126.3k` saved @ `$1M`)**. Zero edits to frozen `C1/C3`!
     - **`U1_SUPER_D` *(LIVE pure-CVD runner-up)*:** `C3(96h) <= 20%` + `T1-10 <= 20%` + `50/50 ENS(P1_HYB_NOBH + P1_FAST_Q10_3T)` (`T1-3` ref `$867,289, SR 2.70, DSR 100.0%`; `1m` staggered `LIM30`: `+31.3%, DD 30.2%, SR 1.56`).
     - **`U1_SUPER_G` *(LIVE challenger `+CLV15`)*:** `C3(96h) <= 20%` + `T1-10 <= 20%` + `50/50 ENS(P1_CLV_BLEND + P1_FAST_Q10_3T_CLV)` (**actual live `T1-10` `7Y`: `$999,643, +96.3%/yr, DD 30.0%, SR 2.80, DSR 100.0%`**).
     - **`U1_BAL_LEGACY` *(migrated baseline)*:** `30/25 + P1 v6 BH` (`7Y`: `$422,237, +73.0%/yr, DD 36.7%, SR 2.37, DSR 99.6%`).
   - [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) now runs `8` isolated paper sleeves (`4` original `P1 v6` + `P1_HYB_NOBH`, `P1_FAST_Q10_3T`, `P1_CLV_BLEND`, `P1_FAST_Q10_3T_CLV`) using **`Multi-EWM(3/7/21d) MAD Robust-Z(±4.0) + √|z| + adv^0.25 + peakDef(-5%) + CHOP_EXIT(0.50)`** — `P1 v6` **`7Y`: `$297,182 (+64.3%/yr), SR 2.55, DSR 99.9%`** & **`5.12M` `1m` `bookDepth`: `+56.7%, DD 18.4%, SR 2.73, SL: 0 []`** (`LIMIT 30m`: **`+58.3%–+58.6%, SR 2.79–2.80, +$321.5k saved @ $1M`**).
   - **First complete `18/18` live `Lim30` shadow batch (`0` pending):** **`17/18` (`94.4%`) real `MAKER_FILL`**, `1/18` (`XRPUSDT`) `MARKET_FALLBACK` (`+7.05 bp` real adverse drift deducted), **`+5.57 bp` net avg saved/order (`+$0.81`)**.
   - [executionIntelligence.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/executionIntelligence.js) (`limit=50`, `maxSafeOrder20bpUsd`, venue-pinned `markP1Live` fixing `INITUSDT`, perp dislocation entry guard) + [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js) + `GET /api/paper/health`.
   - [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js) tracks **`U1 BAL` (`C3 <= 30%`, `T1 SMA50 <= 25%`, `P1 Hybrid RobZ √|z|` remainder `<= 1.0×`)** (`7Y`: `$422,237, +73.0%/yr, SR 2.37, P(DD>=50%) 1.0%`) with strictly causal `wPrev` scaling and honest drift monitor (`WARMING_UP` until `14` UTC days).
2. **Final Gate — `30–90D` Live Forward-Test (before any real capital):**
   - Let `Wallet P1 v6 (RobZ ±4.0 √|z|)`, `Wallet U1 BAL`, `Lim30`, and `live_tape/*.jsonl.gz` (`99.94%` state parity across `16,467` tokens) collect `30–90` real UTC rotations (next rotation fires `2026-12-29T00:00Z`): confirm live `makerFillRate%`, adverse drift, `fundingClocks`, `0` stuck exits, and forward `SR > 1.0`.
   - Cleanly rejected along the way: `ROBZ(-funding) carry` (`SR -0.14, 26:-70%`), `Z_THR >= 1.0..1.5`, `REL-VOL robz`, `raw_m`, `DIV_WT`, `TP +30/+45%`, `T1 multi-SMA`, `IDIO_REV`, `SHIFT`, `Z60`, `CONVICTION WT`, `VOL-PARITY L/S`, `SQZ_EXIT`, `CORR_CAP / DISP_FLOOR / SPREAD_MIN`, `topN >= 150`, `WHALE CLIP / TRADE INTENSITY / WHALE-SIGNED FLOW`, `POST-LIST SHORT`, `BASIS MR`, `RETAIL_FADE`, `COIN_DIR_MEMORY`, `WHALE/RET DIV`, `ONLINE SGD ML`, `SPOT_ONLY`, `OBI FADE`, `INTRADAY 15M OB+OI`.


### Phases 15–17 Update (Adversarial Red-Team, Real `CLV` Cache Bug Fix & Isolated `V2G` Challengers)
- **Live bugs caught & fixed:**
  - `fetchS3DailyCvd()` served `1,134/2,226 (50.9%)` pre-Phase-11 cached files missing `l`/`clv` -> invalidated legacy entries in [shadowWalletPerpCvd.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletPerpCvd.js) and purged all `1,134` stale JSONs for clean backfill.
  - Observed live `INITUSDT` `~36–41%` cross-venue perp dislocation (`OKX 0.245` / `Spot 0.255` vs `Bitget/MEXC 0.181`); already blocked from new entries by `perpDislocSkipped`.
- **Phase 15–17 findings (`M_total = 2,120`, see `§29` of `frontier_non_ohlcv_alpha_report.md`):**
  - Actual live `C1(DROP50, 48h)` beat `DROP6` proxy (`$1,275,813, DD 29.1%, SR 3.04, 200bp SR 2.96`); `P1` alone cleared `EX-ETH (SR 2.36)`, `EX-TOP5 (SR 2.20)`, `lag2d (SR 2.35)`, `delist -90% (SR 2.56)`, `LOYO SR 2.64–3.46`, `EX-TOP-10-DAYS SR 2.80`.
  - `1m` (`5.12M` bars) caught that daily-close short SL (`SL+100c`) bled vs intraday `mark` wick `SL+100w` (`+34.1% SR 1.68` vs `+35.3% SR 1.73`). Shipped **`V2G`** (`rvFloor 3.0%`, `SL+100%w`, `longSL -50%c`, `minDeltaW 0.5%`): **`7Y $1,599,876 (+110.3%), DD 21.1%, Cal 5.22, SR 3.15 (3.42/2.82), P(DD>=30%) 0.7%, SRP5 2.54`** + **`1m +35.3% (SR 1.73, SL:3)`** (`PASS 402/402` poison check).
- **Wired live on paper (`97/97` tests):** `P1_CLV_7T_V2`, `P1_FAST_3T_V2` + `U1_SUPER_X2` (`V2G`) and `U1_SUPER_X2G` (`V2G + 12% -> 0.6×` DD-Brake). Zero edits to frozen wallets or `V1` live track records (`U1_SUPER_X` remains primary until forward live-paper parity confirms `V2G`).
- **ML & Audit live:** [mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js) (`GET /api/ml/dataset`, `executions.jsonl` + `trades.jsonl`), [dailyAudit.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/dailyAudit.js) (`GET /api/paper/audit`, hourly schedule).


### Phases 18–19 Update (`V2G` `EX-LUNA` Check, 10-Family Alpha Hunt, Execution ML Verdict & `REPEG 30+30m`)
- **`EX-LUNA` `longSL -50%c` check:** costs only `-0.01 SR` (`2.69 → 2.68`, identical `18.6%` DD) without `LUNA`, while saving `-7.1 pts` DD (`28.2% → 21.1%`) and `10×` `P30` when a `LUNA`-scale crash hits (kept!). `Self-VolTarget 15%/yr` reached **`DD 14.6%, Cal 5.56, SR 3.22 (3.46/2.92), P30 0.1%, SRP5 2.59`**.
- **All `10` new 4th-sleeve families + flipped signs rejected** (`MAX20`, `SKEW20`, `BAB`, `LOW_VOL`, `CARRY_FUND7 H2 -0.36`, `RES_REV_3D`, `MOM_3D/7D`, `REL_VOL_FADE`, `CVD_PERSIST`, `T1_LS_50` flipped `rho(V2G)` `-0.116 → +0.118`).
- **Execution ML honesty verdict (`39,120` real `bookDepth` orders, strict OOS):** `P(fill)` logistic (`AUC 0.882`) = `+0.000 bp` vs `LIM 30m`; two-stage `EV-ML` = `-0.343 bp`. **Parameter-free `REPEG 30+30m` beat both** (`+0.65 bp` @ `$10k`, `+3.86 bp` @ `$100k` on `4h` OOS; `+$6,636` over `LIM 30m` / `+$135,982` over `MKT` at `$1M` on full `V2G` `00:00Z` rebalances, `PASS 402/402` poison check). Live `Lim30` small-size fill rate rose to **`25/26 = 96.2%`**.
- Added optional additive `repegMax` support (default `0`, preserving pure `LIM 30m` baseline) in [limitExecutionSim.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/limitExecutionSim.js).


### Phases 20–23 Update (Zero-Beta Kill, Live 4-Venue & `ex-MEXC` `SOR`, Chaos Suite, Meta-Labeler Autopsy & Funding-Bleed Veto)
- **Kept `50/50` inside `SUPER-X2`:** `50/50`'s mild `-0.064` short BTC beta acts as a crash hedge (`+0.88%/d` on `BTC<=-5%` days). `55/45` (`DD 24.6%, 22:+1%`) and dynamic `βS/(βL+βS)` (`SR 2.97, DD 26.5%`) were cleanly rejected.
- **Early-boom & fragility cleared (`P1 V2G` / `SUPER-X2`):** `EX-2020 SR 2.78 ($501k)`, `MODERN 5Y SR 2.56`, `RECENT 3Y SR 2.82 (DD 11.1%)`. Funding carry earned rose from `+1.8–5.8%/yr` (`2020–22`) to `+17.1–20.5%/yr` (`2023/25/26`). Worst DD was `2022-04-30→09-23 (-21.1%, BTC -48.7%)`.
- **Both Macro & Per-Coin ML rejected for live sizing (strict OOS `2024–26`):** Macro Logistic/Ridge lost to raw `1.0x` (`SR 2.65/2.71 vs 2.82`); per-coin Ridge inverted (`+1.18% < +1.68%`); per-coin Logistic `AUC 0.5794` was actually just `isShort` alone (`AUC 0.5827`). Non-ML `Self-VolTarget 15%` beat raw SR both `7Y` (`3.19`, `DD 11.6%`, `P30 0.0%`) and OOS `24–26` (`2.89`, `DD 8.8%`).
- **`7d` Funding-Bleed Veto (`30–50 bp/d`) held pending wider `1m` / live proof:** strong `7Y` plateau (`>40 bp/d`: `SR 3.22, H2 2.94, PO 2.30, EX-E 2.53, EX5 2.33, 50bp 2.04`), but jagged `1m` small-sample flip (`>30 bp/d: +37.5% SR 1.84` vs `>40 bp/d: +33.1% SR 1.66`, `PASS 404/404` poison check).
- **Local infrastructure deployed (uncommitted — NO GitHub push!):** [smartOrderRouter.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/smartOrderRouter.js) (4v + zero-extra-call `exMEXC` stats, `GET /api/paper/sor`), [preTradeReconcile.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/preTradeReconcile.js) (`GET`/`POST /api/paper/reconcile`), offline trainers (`scripts/train_exec_ml.mjs`, `scripts/train_meta_labeler.mjs`), `tests/chaosResilience.test.js`, and 7th hourly check `sor_multi_venue` in [dailyAudit.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/dailyAudit.js).
- **Verified health:** `npm test` **`106/106`** passing · `Audit PASS (7 PASS · 0 WARN · 0 FAIL)` · `Lim30 39/40 (97.5%, +6.17 bp)` · `REPEG 14/14 (100%, +6.08 bp)` · `live_tape 67.45 MB` (`0` bad JSON, `0` NaN, `100%` funding).


### Phases 24–26 Update (`24h` Microstructure, Real `2026-12-05` Crash Replay, Capacity Wall, `DD-Brake` Hysteresis Fix & `CHASE-CAP` Kill)
- **Live bug fixed:** Added missing `exitPct: 6` hysteresis to `U1_SUPER_X2G` `DD-Brake` in [shadowWalletU1.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletU1.js) (`12%` enter → `0.6×`, hold inside `6–12%`, release `<= 6%`), added unit tests in [shadowWalletU1.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletU1.test.js), re-verified `npm test` `106/106`, restarted server (`task-4310`).
- **Real `2026-12-05` `C1`/`C3` `1m` crash replay (`14/20` flushed `<= -15%`, real depth collapsed to `40–54%` of calm):** `$10k` **`+5.21% / +7.67%`**, `$100k` **`+5.14% / +7.61%`**, `$1M` **`+4.76% / +7.24%`** (`11–56 bp` 1-way slip).
- **Capacity wall (`P1 V2G`, sqrt impact):** stays `SR > 2.0` through `$5M` (`$2.73M/yr`), `SR 1.78` at `$10M` (`$4.74M/yr`), hits ceiling around `$25M` (`SR 1.28`), breaks at `$50M` (`SR 0.79`). Survives **full `-1.0×` inverted funding** (`SR 1.87`, `+58.5%/yr`).
- **Debiased `2022–2026` cohorts & `7Y` `topN`:** `TOP-50 / 75 / 100` form a flat plateau (`SR 2.31–2.34` on `2022–26`; `60: SR 2.73`, live `75: SR 2.67` w/ highest `H2` & `lag2` `2.49`). `TOP-25` alone collapsed in `2024–26` (`SR 0.92`).
- **`24h` UTC microstructure:** deepest/lowest-drift hour is **`12Z`** (`imp100k 42.9 bp`, `drft 27.1 bp`); worst drift `14Z–16Z` (US open); `00:05Z` slightly calmer than `00:01Z`.
- **Live `BTWUSDT` `-495.66 bp` event & `CHASE-CAP` kill (`39,360` real `1m` orders):** real `OKX` move (`+4.96%` in `30m`, Gate funding `-22.9 bp/interval`). Every `CHASE-CAP` (`25–200 bp`) performed **monotonically worse** than `LIM30 (NO CAP)`. **`REPEG 30+30 (NO CAP)` swept every metric** (`$10k: 12.75 bp, P95 71.3 bp, max 650 bp` · `$100k: 25.48 bp, P95 289.4 bp, max 702 bp`).


### Phase 27 Update (`C1` Plateau, `VT 15%` Band, Crash Correlation, Black-Swan Contagion, Passive Offset & Deduped Audit)
- **`C1` plateau (`SR 3.13–3.16`)**, **`X2G` (`DD-Brake 12%/6%`, `6` flips, `Cal 5.92`, `$1.37M`)** beat `VT 15%` on Calmar & equity while `VT 15% band=0.05` (`405` flips, `DD 11.6%, P20 0.7%, P30 0.0%`) remains the clean low-vol dial.
- **Crash orthogonality verified:** `rho(P1, C1)` deepened from `-0.114` (all days) to **`-0.228`** on `BTC <= -5%` crash days (`n=107`). Black-swan `3× -15%` contagion still held **`SR 2.68, DD 32.8%`**.
- **Passive offset (`39,360` real `1m` orders):** rejected crossing-limit artifact `off=-2 bp`; `REPEG 30+30+60 +5 bp` passive cut mean cost to `$10k: 11.77 bp` / `$100k: 24.39 bp` (`94.8%` maker), while `off=0 bp` keeps tighter `P95` (`71.3 / 233.5 bp`).
- **Live hygiene upgraded:** S3 cache `2,184` files (`0` missing `clv`, `0` bad JSON). Added `summarizeUniqueExecutionRows()` ([mlDatasetLogger.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/mlDatasetLogger.js)) -> `[uniq ..., med ...bp]` in `dailyAudit.js` `exec_lim30_parity`.


### Phase 28 Update (Nested Blind Walk-Forward, `lag2d + 50bp` Torture & Full Live Audit)
- **Strict expanding walk-forward (`2022–2026`, `9`-cell grid `(topN, wClv)` picked from `< year` only):** **`$168,241 (+76.1%/yr), DD 17.9%, SR 2.12`** (vs fixed live `N75_C15`: **`$168,456, DD 18.2%, SR 2.34`** — staying fixed beats chasing last year's winner).
- **`SUPER-X2` double-torture:** `lag2d + 7 bp`: **`$1.16M, SR 3.00`** · `lag2d + 50 bp`: **`$402k, SR 2.36`**. Live gross stays hard-capped `<= 1.00×`.
- **Full integrity verified:** `18/18` `data/paper_trades*.json` stores `0` `NaN`/`Infinity`; `V2G` call sites audited line-by-line; offline ML trainers refuse cleanly (`44/500`, `0/500`); `npm test` `106/106`; `Audit PASS (7 PASS · 0 WARN · 0 FAIL)`.


### Phase 29 Update (Forward Expectation Bands, All-Wallet Live Audit & ML Trainer Smoke Tests)
- **Empirical `20k`-path forward bands (`SUPER-X2` `2022–26` modern):** `30d`: `P50 +4.4%` (`P5 -5.3%`, `P(Loss) 23.6%`) · `90d`: `P50 +14.4%` (`P5 -4.1%`, `P(Loss) 10.7%`) · `365d`: `P50 +75.8%` (`P5 +22.6%`, `DD P95 19.0%`, `P(Loss) 0.5%`). Full `7Y`: `365d P50 +109.3%` (`P(Loss) 0.1%`).
- **Live wallet contrast (`data/*.json`):** legacy intraday/flip wallets bled (`Wallet E -$6.31`, `E-1m -$24.69`, `E-Manual -$153.36 / 1 LIQ`, `C-1m -$36.04`, `D-1m -$34.04`, `S -$54.20`, `S2 -$39.68`; only `A +3.98%` & `C +$18.15` positive).
- **Operational readiness:** both offline ML trainers smoke-tested cleanly (`600` synthetic rows, `72`-row purge gap verified); `stepP1Daily` turnover/stop accounting and `stepU1State` same-day restart idempotency verified.


### Phase 30 Capstone (Alpha-Decay Test, `BTC` Regimes & `verify_readiness.mjs`)
- **Zero statistically significant alpha decay:** `2020–26` return slope `t = -1.16` (SR `t = -0.53`); `2022–26` return slope **`+0.114%/mo (t = +2.00)`** (`65/82 = 79.3%` green months, worst `-14.2%`).
- **All-weather regimes:** `BTC > SMA50` `SR 3.52` · `BTC <= SMA50` **`SR 2.77`**; all `4` quarters `SR 1.90–4.88`; all `7` days of week positive (`+0.09%` to `+0.36%/d`).
- **Weekly check CLI:** `node scripts/verify_readiness.mjs` -> **`READINESS: OK`** (`7P/0W/0F`, `RECONCILE: READY`, `2,184` S3 files clean, `18/18` paper stores clean).
