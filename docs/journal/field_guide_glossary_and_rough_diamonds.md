# `token-scanner` Plain-English Field Guide & Parked Rough-Diamond Shelf

> **Why this page exists:** Over 4 days we invented `40+` wallet nicknames, dozens of signal codes, `36` crack IDs (`C-01..C-36`), and heavy quant jargon. This is your **zero-jargon cheat sheet** + **one single shelf** holding every parked *"maybe later"* idea (`WATCH` / `RAW_MISS`) from Volumes I–IV so nothing promising ever disappears into old chats.
>
> **Living Notebook Rule:** Not a bible! Whenever a metric, rule, or nickname changes in live testing, update it here and link the exact diary section.

---

## 1. Plain-English Glossary of Every Wallet & Live Tab (`http://localhost:3040`)

### Original Era-1 Fleet & Core Survivors (Top Wallet Tabs)
| Name | Plain-English Meaning | Status (`Dec 29`) |
| :--- | :--- | :--- |
| **`Wallet A` (Control)** | The original scanner bot (`8h` max hold, moves stop to break-even at `TP1`). **Explicitly unlocked by you** to run the 4-layer active ML monitor & close-writer (`walletAMlMonitor.js`). | Live (`+40.36%`), ML active |
| **`B / C / D / E` (`-1m`) / `M`** | Early variations of the original 7-layer scanner (`B` Core, `C` `8%` short stop + `10%` comp, `D`, `E` `5×`, `M` manual). | Frozen controls (`B -36.45%`, `D -31.55%`, `C -10.99%`, `E-1m +7.91%`) |
| **`Wallet S` & `S2`** | Retail momentum surge experiments (`S`: `>= +8%` `15m` jump; `S2`: `5m→10m` jump + neg funding). | Live paper (`S $909.31`, `S2 $1,053.32`), unverified long-term |
| **`Wallet K` (`SNIPER v2`)** | Old curve-fitted sniper (`+1,153%` IS → `-39.8% / -36.6%` blind `Q1/Q2 2025`). | Live paper (`$944.56`), known overfit |
| **`Wallet C1`** | Buys market-wide panic crashes (`C3 LIQ20`, `96h`, `1.0×` max) — real crash-rebound alpha. | Live (locked) |
| **`Wallet T1`** | Simple trend follower on the Top-10 biggest coins (`SMA(50)`, `Vol25%`). | Live (locked) |
| **`Wallet R1` (`RM50_7T`)** | Buys recent winners / shorts losers *minus* BTC beta across Top-50 liquid coins (only survivor of `750+` academic tests!). | Live (`$9,868.19`, `38` open, locked) |
| **`Wallet P1` (`19` sleeves)** | Our big non-OHLCV order-flow winner (`PerpCVD` equal-day taker buy/sell imbalance + `MAD Robust-Z` + `CLV` + `V5` dimensionless `TP`/`z`-cap). Lives at `/api/paper/perpcvd`. | Live (`$9,979.66`, locked) |
| **`Wallet U1` (`15` books)** | Unified `<=1.0×` combinations of `C1 + T1 + P1` (`U1_SUPER_X2`, `X6`, `X6_15`, `X6_25`). | Live (`$9,957.97`, locked) |
| **`Q-10K` (`Q-SOR`)** | Tiny live order-queue tester checking whether passive limit orders actually get filled. | Live telemetry (locked) |
| **`Wallet L1`** | Shorts brand-new Binance perp listings (`Day 14 → Day 60`, hedged `1:1` with BTC, `SL+75%`). | **NOT wired live yet** (rough diamond!) |

### All `40` Isolated `Wallet A-Lab` Books (Clickable Rows!)
- **`#1 A_REBORN` → `#6 A_REBORN_PHYS_10S`:** First wave of rebuilt `Wallet A` (`FS48 fund<0 + CAP48 oi<0`, `48h NO-TP`, `SL 6–8×ATR`). `#2 PRO` cuts DD; `#6 PHYS` sizes bigger when `FS` volatility is higher or market breadth is bloodier.
- **`#7 A_REBORN_SAFE_7Y` → `#10 A_REBORN_SAFE_20S_F50`:** Built to survive `2022` Luna/FTX crashes and `+20%` flash gaps (`br < 55%`, `DD-Brake`, `flushRate >= 50%` systemic panic gate).
- **`#11 A_REBORN_APEX_20S_F50D20` → `#13 A_REBORN_APEX_V3`:** Adds deepest-drop rubber-band (`chg24 <= -20%`, first `6/6` yrs green!), `CAP=FS` equal sizing + funding bleed cut (`V2`), and local `PROXY` CVD + `SS_INV_48H` (`V3`, fixes `B-93`).
- **`#14–#15 MON_V2` & `#16–#17 HYB_V4`:** Adds scale-free crash-exit model `MonV2` (`RED72` holds underwater losers patiently until `72h`!) and soft-close exits (`SL<0.30`).
- **`#18–#21 ARMOR_V5` (`10s/20s` + `TR50`):** Our strongest `Wallet A-Lab` fortress (fixes low-vol leak, cluster decay, `TRAIL +50% → lock +20%`). Positive across `2021–24` even at `GAP+20%`!
- **`#22–#23` (`APEX_ML_EXIT`, `SAFE20_ML_EXIT`), `#24 A_MON_1`, `#25 A_ML_NOUTC`, `#26 SS_INV_WATCH`:** Legacy comparison shadows (`#22–#23` hold the old non-scale-free `exit_logit` so we can measure drift live; `#26` watches inverted `STRONG_SHORT`).
- **`#27 M10_APEX_STBL_QV65` (Locked!):** Pure `8h` Carry+`CVD` engine (`minQv $65M`, `S-SL40`, partial `S-TP 50@10/15`, `LONG_KILL`, `Stables30d<0 → 0.75×`). `5.9Y N7: $3.82M` (`SR 3.35`).
- **`#28 A20_FIX40_PLUS_M10_STBL_QV65` (Locked — #1 Safest Flagship!):** Single-balance (`1.00×` max) fusion of `Wallet A (FIX40)` + `#27`. **`5.9Y/692c N7: $5.82M (DD 18.6%, SR 3.63, Dec26 +8.4%)`**. First live trade: `FRAXUSDT`.
- **`#29 A20_FIX40_PLUS_UNION_A` (Locked — Aggressive Twin!):** Same as `#28`, with slightly tighter top/bottom `8%` carry tail (`q=.08`). **`N7: $8.93M (DD 22.5%, SR 3.59, Dec26 +7.8%)`**.
- **`#30–#34` (`CORE25 V3.1`, `shadowCore25.js`):** High-risk clean-Binance-only (`162+` perps, `173` TradFi blocked) squeeze & crash engine: **`#30` (`UNI_dR0+DC12 + S3_WF*0.65`)**, **`#31` (`+PD_dR<0` hedge)**, **`#32` (`10% 2x`)**, **`#33` (`Limit -1%`)**, **`#34` (`ML4` read-only observer)**.
- **`#35–#37` (`shadowVanillaMl.js`):** Side-by-side control test of original `Wallet A` entries — **`#35` Blind Mirror** (no ML cuts), **`#36` + Machine (`8h`)**, **`#37` + Machine (`24h NO-BE`)**.
- **`#38–#40` (`shadowBeast.js`):** **Market Weather** bear-only short engine — **`#38 FHI96_BEAR_WEATHER`** (`BTC<50d + ALT>=60% + Stables<=+2% + DVOL5d<=+3`, `6Y PF 1.95, DD 12.1%`), **`#39 FHI96_MACRO_LIQ`** (macro only), **`#40 BEAST_UNIFIED (80/20)`**.

---

## 2. Plain-English Glossary of Signal Codes & Metrics

### Strategy / Signal Nicknames
| Code | Human Translation |
| :--- | :--- |
| **`CVD` / `PCVD`** | *Who is hitting the buy button vs sell button harder* (`(2*takerBuyVol - totalVol) / totalVol`). Positive = aggressive buyers. |
| **`SQUEEZE_IGNITE` / `UNI_dR0`** | Short-squeeze hunter: coins where fresh futures bets pile in (`ΔoiCoins`), retail is heavily short (`retail <= 40%`), funding is negative, and retail is *backing off* longs (`dRet24 < 0`). |
| **`dRet24 < 0`** | Retail long-percentage **dropped** over the last 24 hours (meaning fewer retail folks are betting up — fuel for a squeeze!). |
| **`S3_WF`** | *Waterfall Crash Rebound*: buys a coin after a massive market-wide crash (`fl >= 35%`, coin down `>= -20%` 24h, green reversal hour, BTC dumping too). Replaced old `S3_fl35 lW>=0.35`. |
| **`PD_dR<0` / `PD_W`** | *Crowded Pump-Dump Short*: shorts coins where futures bets jumped while retail is heavily crowded long (`>=60%`), funding positive, and `>=25%` of market is green. Hedge sleeve only! |
| **`FHI96_BEAR`** | *Failed-High Breakdown Short in Bear Weather*: only shorts coins making lower highs (`96h` failed peak inside a `14d` downtrend) when BTC is below its 50-day average, most alts are bearish, stablecoin cash isn't pouring in, and crypto volatility isn't exploding. |
| **`CAP48` / `FS48` / `SS_INV48`** | Rebuilt `Wallet A` triggers: `CAP48` buys violent sell-offs when futures bets flush out (`oi < 0`); `FS48` shorts stretched pumps only when funding is negative (`< 0 bp`); `SS_INV48` buys the old `STRONG_SHORT` signal because it fired *too late* after dumps. |
| **`RED72`** | *Be patient with underwater losers*: closes winners at `48h`, gives red `FS`/`CAP` trades up to `72h` to recover. |
| **`DC12` (`DeadCut 12h`)** | Cut a `UNI_dR0` trade at hour `12` if it's already clearly dead instead of riding to SL. |
| **`LONG_KILL` (`LK_ON/OFF`)** | Carry emergency eject: dumps a LONG if it drops `-25%` *while* funding turns fiercely negative (`< -0.5%`). |
| **`FIX40`** | Turns off premature soft-close on `CAP` and adds a `+40%` take-profit cap on `CAP` and `SS`. |
| **`Market Weather`** | Checks if crypto is in Bull, Bear, or Chop (`BTC` vs `SMA50`, `%` alts below trend, `Stables30d`, `DVOL5d`) so we stop shorting into roaring bull markets. |
| **`M5` (on `UNI_dR0`)** | Early-exit monitor: cuts a losing `UNI_dR0` trade after `4h` if down `>5%` and funding turns positive or OI flushes out. *(Note: **`M5` in Carry** means the smaller `5`-coin carry basket!)* |

### Metrics & Torture-Test Terms
| Term | Human Translation |
| :--- | :--- |
| **`n` / `WR` / `PF`** | Number of trades / Win Rate (`%` winning) / Profit Factor (total dollars won ÷ total dollars lost; `1.0` = break-even, `2.0` = made `$2` per `$1` lost). |
| **`DDc` / `DDw`** | Worst peak-to-valley drop measured at **hour closes (`DDc`)** vs **worst scary mid-hour wick (`DDw`)**. `DDw` is the honest number! |
| **`SR` / `SRm` / `Cal`** | **Sharpe Ratio** (smoothness of returns per unit of daily wobble; `>1` good, `>2` great, `>3` elite), `SRm` = measured honestly hour-by-hour including open swings. **Calmar (`Cal`)** = yearly return ÷ worst drop. |
| **`DSR` (`DSR500/3500`)** | *Anti-lucky-coin-flip score* (`0–100%`). Penalizes you for how many ideas you tried — `95%+` means it almost certainly isn't luck. |
| **`EX-10C` / `EX-T10`** | Throw out the **10 luckiest coins** and **re-run the entire portfolio**. Proves one meme rocket didn't fake the whole backtest. |
| **`FULL QUAD` (`Q2×`)** | Double-torture stress test: `2×` fees + harsh stop slippage + extra switching costs + flash-gap haircuts all at once. |
| **`1m` Parity (`0` flips)** | Replaying every trade minute-by-minute using real `1`-minute candles (assuming stop-loss hits *before* take-profit inside the same minute!). |
| **`Simpson's Paradox`** | When an overall average looks positive (or negative) across `6` years, **but flips sign** when you split `2021–23` vs `2024–26` (fake pattern!). |
| **`MinTRL` / `SPRT`** | Minimum live days needed to trust a Sharpe ratio statistically (`45–90d` minimum — `30d` is too short!). |
| **`Boot P(Eq) / P(SR)`** | Shuffling historical 2-week blocks `5,000` times: what `%` of timelines did the new bot beat the old bot on dollars (`Eq`) or smoothness (`SR`)? |
| **`pSL` / `Pwin` / `E[R]`** | Plain-English ML watcher readouts: chance of hitting stop-loss / `%` similar past trades that finished green / average expected result per trade. |

### The `40` Cataloged Cracks (Quick Lookup)
- **`C-01..C-05`:** `BTCUSDT` silent-drop fix, MTM `DDw`, causal funding boundary, `LAG_BOTH` timing, shared-wallet sizing (`15% 3x → 8–10% 2x`).
- **`C-06..C-16`:** `dRet24<0` law, survivorship limits, `18M 1m` parity, `DSR`, `ML4` kill, funding intervals, `Limit -1%`, raw-list `EX-10C` shortcut, `S3_fl25`, `PD 1m` parity, `CORE25` deploy.
- **`C-17..C-19`:** Live `MEXC` fake `retailLongRatioPct` / `obiPct===0` / `GPROSTOCKUSDT` / zero-slip SL, `SCAN_LIMIT=18`, `shadowCore25` boundary bugs.
- **`C-20..C-24`:** Solo `S3` `6Y` `DDw 56.1%` mitigation, `PD` perm `p=0.0819`, `k=48` vs `k=336` early listings, `|frBps|` crash truncation, `realizedFundingUsd` sync.
- **`C-25..C-32`:** `UNSEEN_224` broke old `S3 → S3_WF`, `M5Y` column decode, `A→Z` tie-break fix, `VIX>=22` Simpson's `0.5×`, `NO-HAMMER` wording / `lW<0.40`, `#33` `useDeadCut12`, `N2_dR0` slot cannibalization, **`M5Y` full-day mean timestamp leak**.
- **`C-33..C-40`:** `A20` `10Y20d` portfolio trap, `phase206` looser `#38` drift, `#mlActivityCard` DOM fix, `LONG_KILL` sensitivity (`C-36`), **live `shadowBeast.js` `top-32` cap (`C-37`), backwards `isPanic` gate (`C-38`), simpler `B_SIMPLE_3` beating `#38` (`C-39`), and `S3_WF` `10Y20d` episode-clustering mirage (`C-40`, `t_ep = 1.27`)**.

---

## 3. Master Parked Rough-Diamond / `WATCH` Shelf (Volumes I–IV)

*Nothing on this shelf is permanently dead — every item here showed partial signal, worked conditionally, or hasn't been tested in its best habitat yet!*

| Idea / Lead | Origin | Why It's Parked (`WATCH` / `RAW_MISS`) | Exact Next Test To Try |
| :--- | :---: | :--- | :--- |
| **`Wallet L1`** (`D14→60d BTCH SL+75%`) | Vol I | Only Era-2 survivor **not** wired live (`442c +13.1%/yr`, `575c 2025–26` squeeze dip then `+23.6% Q3'26`). | Wire isolated paper-only tab `Wallet L1` (watch `f7d <= +0.21%` launch funding filter!). |
| **`WIDE-H` Top-Gainer Short** | Vol I | `OB>=70, vol>=70, -0.05%<fund<0%` passed blind `Q3/Q4 2026` (`PF 1.21–1.36`). | Test `6Y` OHLC+funding bear-weather version paired with `#38`. |
| **`C3` post-cascade momentum** | Vol I | Back-to-back cascades won *more* (`77%W` vs `60%W`); `RM50` gained more post-flush. | Check sizing multiplier after recent `C3` cascade inside isolated test. |
| **`tpSystem.js` / `slSystem.js`** | Vol I | Clean unit-tested exit libraries sitting unused in `src/engine/`. | Reuse if prototyping intraday/high-turnover alt strategies. |
| **`ADAPT v3` live routing** | Vol II | Saved `+$448k` @ `$10M` in `1m` sim; live `Q-10K` has `0` fallback examples (`trainNeg=0`). | Wait for real partial/fallback fills on larger queue clips. |
| **`DVOL_ETH − DVOL_BTC` spread** | Vol II | `<=13.1` vs `>13.1` flipped `ETH/BTC` `-1.67% → +2.81%` across `68` `30d` windows. | Test as standalone pair-timing or regime-tilt sleeve. |
| **`SEMI_VAR` (`RS+ − RS−`)** | Vol II | `$38,053 (+26.6%, SR 0.88)` intraday realized semivariance factor. | Pair inside Bear Weather or `CORE25` as orthogonal factor. |
| **Spread-adaptive `CAP` maker/taker** | Vol III | `P6/P15` math shows maker loses on `3bp` books, wins on `10bp` books. | Wait for `Wallet A-Lab` live `CAP` spread & conditional fallback logs. |
| **`CAP cool 24h` (`§78.1`)** | Vol III | Made `HB10` beat `V5` on all 4 metrics in `21–24` (`Cal 6.16`), slight `18M` dip. | Re-check after live `Wallet A-Lab` sees a real crash cluster. |
| **`UNION-E (qv80)` & `M5` carry** | Vol III | `UNION-E` hits `AC $1M $1.70M`; `M5` keeps `26:+9%` at `$1M`. | Re-visit when simulated/real capital scales past `$250k–$1M`. |
| **`C-36` `LONG_KILL` ON vs OFF** | Vol IV | `phase207` swung `LK_OFF` up to `\$6.50M, DD 17.6%, P(SR)=44.5%`. | Keep tracking live `LONG_KILL` fires on `#27–#29` forward! |
| **`C-34` exact `512`-trade `#38` blend** | Vol IV | Looser `942`-event `#38` already hit `92.5%/92.3%` Sharpe odds w/ `#28/#29`. | Re-run exact `phase203` `512`-trade parity blend at `90/10` & `95/5`. |
| **`UNI_dR0` half-size on `10Y20d>+0.10`** | Vol IV | `18M` lead: `WR 54.7% +9.81%` vs `35.4% +1.70%` *(note: `C-40` showed `S3_WF` `10Y` collapsed to `t_ep=1.27` across `60` episodes!)*. | Run **episode-clustered** sizing test across `18M` + `5Y` proxy before trusting. |
| **`S3_WF` `10Y20d <= +0.10` (`C-40`)** | Vol IV | Event `perm p=0.0000` vanished across `60` independent 5d episodes (**`t_ep = 1.27`**). | Wait for `30+` new live crash episodes before ever gating `#30–#33`! |
| **`S3_WF` `lW < 0.40` (`C-29`)** | Vol IV | `6Y 695c PF 2.13, DDw 21.9%, 6/6y, P(SR)=89%`, conflicting `18M` (`27.8%`). | Monitor logged `lowerWickRatio` inside `#30–#33` live `autopsy`. |
| **`PD_W + gr>=25%` (`C-32`)** | Vol IV | Blind `2022–24`: `WR 73.7%, +6.09%, t=4.30` (`n=38`), **but `18M EX-10C = -3.39%`**. | Needs more independent coins (`100+` live events) before ever going live. |
| **`N2_dR0` (`C-31`)** | Vol IV | `18M +7.16% (t=6.80)`, slot-cannibalized `#31`, `M5Y` `84.6%` retracted (`C-32`). | Only re-test outside `#31`'s slots after `18M+` extra forward data. |
| **`l10` Top-10 hourly flow** | Vol IV | `0/20` profitable on majors (`phase202`), no altcoin `l10` archive yet. | Re-test on small/mid-cap alts once we accumulate months of live `l10` data. |
| **`Wallet A` ML (`#34–#37`, Control)** | Vol IV | Currently under-sampled (`4.4` trades/feature on live `70` trades!). | Let clean Binance live paper trades hit `300–500+` before retraining. |

---

*Remember: every single word in Volumes I–IV and this Field Guide is a timestamped lab note — challenge it whenever new data speaks!*
