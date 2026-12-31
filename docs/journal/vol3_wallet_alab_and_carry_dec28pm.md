# `token-scanner` Lab Notebook — Volume III: Acts VI–VII (`2026-12-28 18:15Z → 2026-12-29 00:31Z`)

> **Coverage:** Transcript `L6,251 → L8,500` (Turns `#265–#333`) · Cross-checked against `frontier_non_ohlcv_alpha_report.md` **`§52–§90`** (`phase54–phase155`).
>
> **How to read this notebook:** Living lab diary — **NOT a bible.** Every figure below comes straight from what the code, data, and cost assumptions produced on the day it ran. Our own bugs (`B-93`, `B-97`, `B-115-OVL-LEAK`, `B-126`, `B-132`, `B-140`, `B-146`), overturned illusions (`phase154 → phase155`), and calm-week realities (`#1–#26` sitting at `$1,000.00`) are kept right next to the winners so we never fool ourselves twice.
>
> **Index:** [CHRONOLOGICAL_JOURNAL.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CHRONOLOGICAL_JOURNAL.md) · [Volume I](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol1_eras1_2_dec25_27.md) · [Volume II](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol2_eras3_executioner_dec28am.md) · [Volume IV](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol4_cracks_ml_beast_dec29.md) · [Field Guide](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/field_guide_glossary_and_rough_diamonds.md)

---

## Chapter 6 — Birth of Isolated `Wallet A-Lab (#1–#26)`, Math Proofs `P1–P26`, & The `1.30×` Leak Save (`§52–§78`)

### 6.1 The Slaughter of `Wallets A–E` & Creating a Quarantine Wall (`§52–§60`, `phase54–61D`)
Before we could build anything better for `Wallet A`, we tore down `Wallets A–E` honestly across `18M` (`155` common coins, `2,210` causal `evaluateToken()` events across `H2_25 | H1_26 | H2_26`, next-`15m` open, gap-aware `SL`-first, `0.12%` RT + `20 bp` stop-slip + exact funding). **The results were brutal:**
- **`A BASE` (`REAL`):** `$251` (`-75%`, `DD 93%`, `SR -0.28`, `PF 0.93`)
- **`B BASE`:** `$272` (`-73%`, `DD 93%`) · **`C BASE`:** `$451` (`-55%`) · **`D BASE`:** `$365` (`-64%`)
- **`E BASE 5x`:** **`$26` (`-97%`, `DD 98%`, `19` liquidations!)**
- **`STRONG_SHORT` solo:** `$397` (`-60%`, `PF 0.68`, `SR -1.19`) · **`STRONG_LONG` solo:** `$835` (`-16%`, `PF 0.44`, `SR -1.50`, `n=43`)
- **First trap caught (`phase57B`):** `CAP_FLIP 72h NO-SL` Logistic ML posted **`AUC 0.690` (`+3,166%`)** — autopsy proved **`301/746 = 40.3%`** of trades sat on just **3 systemic crash days** (`2026-12-05`: `193`, `2026-02-06`: `58`, `2025-11-21`: `50`). The model just rediscovered `Wallet C1`!
- **Real `riskEngine.js` v2 upgrades (`phase56–56B`, `756` coins, `7Y`):**
  - Kept **`DD-Brake 12/6 → 0.6×` + `DL -5%/-10%`** (`$884,950`, `DD 19.7%`, `Cal 4.64` vs no-brake `DD 24.3%, Cal 4.18`).
  - **Downgraded Vol-Targeting (`VT 12–25%`) to `ADVISORY_ONLY`** (`VT 15%` cratered `$1.26M → $188k`, `339` whipsaws!) and loosened coin caps from `12%/20% → 25% warn / 35% block` (`P95 = 25.2%`, `P99 = 33.9%`).
  - **Live outage bug fixed:** Gate returned `0` (`cooldown`), leaving `btcCloses = []` and **`50/50` open `P1` legs stuck at `beta = 1.0`**. Fixed via `Gate → OKX 1Dutc → Binance Spot Vision` failover + added missing `GPROUSDT` (GoPro stock swap!) to `NON_CRYPTO_EXACT`.
- **Re-built the 4 `Wallet A` triggers (`phase58–61D`) inside a quarantine wall:**
  - User insisted (`L6578`): *"remember to keep the stratergies that we've already worked on to be safe, and completely seperate from the prototyping that we're doing for Control Group 1 (a)"*.
  - So we created **`shadowWalletALab.js`** (`data/paper_trades_wallet_a_lab.json`, `/api/paper/a_lab`) — leaving frozen `Wallet A`, `P1/V5`, `U1`, `Q-10K`, and `stateMachine.js` untouched!
  - Found the **`0.0 bp` funding cliff** on `FLIP_SHORT` (`[-10, 0) bp`: `5/6` quarters green, `PF 1.79`, `+1.18%` vs `[0, +0.6) bp: -0.78%` `0/3`), killed `utcSin/utcCos` on blind `329`-coin `30d 1m` (`14.26M` bars — `hour % 8` flipped completely!), and built **`A_REBORN`** (`FS48 fund<0 + CAP48 oi<0`, `SL = min(35%, 6×ATR)`, `48h NO-TP`): `18M $2,904` (`MTM DD 8.1%`, `SR 3.25`, `6/6` quarters green, `rho(V5) = +0.04`).
  - **Deployed first `4` isolated books (`§60`):** `A_REBORN`, `A_MON_1`, `A_ML_NOUTC` (`models/wallet_a_ml_shadow.json`, `p65`), and `SS_INV_WATCH` (watch-only inverted `STRONG_SHORT`).

### 6.2 `A_REBORN_PRO` → `APEX_V2` & Math Proofs `P1–P26` (`§61–§71`, `phase62–91b`)
We scaled `Wallet A-Lab` from `4 → 17` books by solving first-principles math problems rather than guessing:
- **`A_REBORN_PRO` (`20s, 5% comp, Cd24h, TP+100%` on `LONG CAP`, `phase62`):** `$2,843`, **`MTM-W 8.2%`, `SR 3.22`, `Cal 12.49`, `DSR40 98%`, `rho(V5) = -0.01`** — and realized **`93.7%` of cash sat idle** (`6.3%` utilization!). Notice `50% V5 + 50% PRO` hit **`$29,795, DD 6.7%, SR 4.13, Cal 16.11`**.
- **Killed `3` fake `30d 1m` "goldmines" on `18M` (`phase65–66`):** `SQUEEZE_TRAP_SHORT` (`PF 2.02 → 1.05`, `GAP+10% -3.48%`), `NEAR_EXH_SHORT fund<0` (`PF 1.28 → 0.81`), and `HOLD_TRAIL_LONG` (`DD 10.4% → 49.4%`).
- **Key Theorems (`P1–P26`):**
  - **Kelly & Tail Convexity (`P1–P3`):** `PRO 10%×10s` has **super-heavy *right* tail** (`α_R = 1.88 < 2`, `skew +3.4`, `CVaR99 -4.40%` — convex upside, not hidden short-vol ruin!). `SL8/50` thinned the left tail even further (`α_L = 3.73`).
  - **Optimal Stopping (`P2`):** `CAP48` stays positive in almost every `(t, pnl)` cell from `t = 4h..24h` — proving mathematically why BE ratchets, `MidCut`, and `DeadCut` all bled EV.
  - **`MinTRL` Gate (`P5`):** A `30d` paper test is **mathematically too short** to prove `SR > 0` at `95%` confidence. Minimum live forward gate = **`45–90` days** (`100–155d` for `SR > 1.5`).
  - **Conditional Fallback Drift Bug Caught (`P6 → P15`):** `5.5 bp` was the *unconditional* mean across `95%` maker + `5%` fallback fills — so **conditional `d_miss | unfilled ≈ 110 bp`**! Maker loses `~1.2 bp` on tight `3bp` books and wins `~2.1 bp` on wide `10bp` books.
  - **`FS48` Exact `0.0 bp` Cliff (`P9`):** `[-5,-2) +3.20%`, `[-2,-0.5) +1.29%`, `[-0.5,0) +5.41%` vs `[0,+1) -1.57%`, `[+1,+3) -1.72%`.
  - **Tail Copula & Gamma (`P7, P10`):** `λ_L(2%) = 0.0%` vs `V5`; `E[PRO | V5 <= VaR95] = +1.20%`; free long-gamma `γ = +0.339`.
  - **`FS` `6/6` Years & `CAP` Breadth Law (`P13`):** `FS (fund<0)` won every year `2021–2026`. `CAP` breadth was **strictly monotonic `4/4` datasets** (`br [0,30)` green `+1.38%..+9.10%` vs `br >= 55%` negative `-5.15% / -8.49%` on `21–24` & `H1_25`!).
  - **4 Live Production Bugs Fixed in `phase76`:** (1) cross-venue `oiUsd` mixing Binance `$5.7B` vs OKX `$1.6B` (fake `-72%` crash!) → keyed strictly `VENUE:SYMBOL`; (2) `rollingHistory.js` fake `5m` OI → `requireOi4h: true`; (3) `estimateLiveBreadthPct` top-16 mover illusion → all-market `fetchMarketBreadthPct`; (4) fat-tail `SPRT` → lagged-`σ` winsorized `±4σ` + **WSR Betting E-Process**.
  - **`P18` Systemic `flushRatePct >= 50%` (`phase78–81`):** `3/3` datasets, **`p = 0.003` each!** (`SAFE_20S_F50` beat `SAFE_20S_C5` on `3/3` `GAP+20%` stress tests and cut `30d 1m` trades `23 → 9`, DD `1.7% → 1.3%`).
  - **`P25` Deepest-Flush Rubber-Band (`phase82–84`):** Inside `flushRate >= 50%`, `chg24h <= -20%` (`A_REBORN_APEX_20S_F50D20`) became our **first `6/6` calendar-year-green full strategy** (`2021:+$69 | 2022:+$5 | 2023:+$17 | 2024:+$193 | 2025:+$101 | 2026:+$88`, `21–24 G20 $1,143` vs `PHYS_10S $66` = **`17.3×` more survival capital**!).
  - **`P26` Vindication of `stateMachine.js`:** Raw `chg24h >= +15..+25% & fundBps <= -1..-10 bp` *without* `stateMachine.js` lost `-0.3%..-2.8%` (`G20 -8.2%..-10.5%`) on **every single row** — `FLIP_SHORT`'s CVD/exhaustion logic genuinely turns `-1.5%` into `+2.9%..+4.6%`.
  - **`APEX_V2` (`phase85–91b`):** Autopsy exposed `CAP` (`PF 2.79–9.38`) starved at `2.5%` while `FS` (`SL 15–35%`) got `5%`, plus `ALPACAUSDT` funding bleed (`price +16.1%, MFE +49.2%, funding -37.2% → net -21.2%`!). Fixed to `CAP=5% / FS=5% + FS cumFundBleedCut 5%` (`21–24 $1,514 / G20 $1,282`). Also shipped `models/wallet_a_exit_logit.json` (`APEX_ML_EXIT`, `SAFE20_ML_EXIT`) and excluded `CRMLUSDT`.

### 6.3 Three Massive Bug Catches (`B-93`, `B-97`, `B-115-OVL-LEAK`) & `ARMOR V5` (`§72–§77`)
1. **`B-93-LIVE70-CVD` (`§72`, `113.94M` real `1m` bars!):**
   - Global `aggregator.js` blended `30%` raw `takerFlowSlope` into `perpCvdSlope` — **silently killing `41%` of `CAPITULATION_FLIP` hammer reversals (`596 → 354`)** and costing **`-27% to -30%` across `9/9` books**!
   - `PHYS_10S`: `PROXY $7,691` vs `LIVE70 $5,375` vs `TAKER $995`.
   - Fixed *locally* in `shadowWalletALab.js` via `computeCandleCVDProxy` (leaving `aggregator.js` untouched!). Launched **`A_REBORN_APEX_V3`** (`#13`, adding `SS_INV_48H fund>=+1bp` + `skipFS fl>=50%` + `PASS25`: `18M 1m $2,344 / G20 $1,159`).
2. **`B-97-EXIT-DRIFT` (`§73`):**
   - `models/wallet_a_exit_logit.json` used non-scale-free `slLeftPct` and `atrPct`, shifting across `2021–24 1h` vs `18M 1m` and firing **`168/376` (`45%`) false exits** (`CAP avg0 +7.39% → +5.47%`).
   - Replaced with **scale-free `models/wallet_a_monitor_v2.json`** (`MonV2`, normalizing by `slDistPct`, trained `100%` on `2021–2024`, `thr = 0.55`, closed `1h` gate) + `RED72` (`FS` + `CAP` only — `SS_INV` reversed negative under `RED72`!) → Books **`MON_V2_10S` & `MON_V2_20S` (`18M 1m G20 $3,833 / $2,494`, `SL 6% vs 19%`, `200`-trial null `p = 0.005`)**.
   - **Killed raw-universe depth-2 GBDT (`§74`, `123k` events):** `UP→SHORT` lost `6/6` yrs; nonlinear GBDT IS `+7.64%` → blind `H1_25 -0.35% / New223 +0.37%`. Built **`HYB_V4_10S / 20S`** (`SOFT_CLOSE_SL < 0.30` on `FS/CAP` + `MonV2 >= 0.55` on `SS_INV` + `RED72`: `18M 1m $14,976 / $4,937`).
   - **Built `ARMOR V5` (`§75–§76`, `phase109–114`):** `phase109` exposed a low-vol leak (`slDist < 15%` averaged `-0.76%` on `21–24` vs `>=25%` `+10.38%` on `18M`!) + same-day crash craters (`2021-02-23 -$258`). Fixed with `computeArmorSizeMult` (`slDist<15% → 0.35×`, `CAP` calm `fl<50 → 0.40×`, `12h` cluster decay, `SOFT < 0.35`) + `TRAIL MFE>=50% → lock+20%` (`ARMOR_V5_20S` stayed **positive across `2021–24` incl. Luna/FTX even at `GAP+20%`: `$1,001`, `P(DD>=30%) = 2.0%`!**).
3. **`B-115-OVL-LEAK` (`§77`, `phase115–118` — HUGE HONEST SAVE):**
   - Our `§76` `OVL 30%` overlay set `wV = 1 - min(0.30, u00)` at midnight, letting intraday `ARMOR` trades stack *on top* of `V5` — hitting **`maxExp = 1.30×` across `481 / 2,184` days!**
   - Enforcing one single cash balance (**`HARD_BUF 10%`, `maxExp === 1.0000×, leakD === 0`**) dropped the fake `$1,541,258` → honest **`$787,464–$803,060` (`108% CAGR`, `DD 18.8%`, `SR 2.88–2.89`, `Cal 5.75`, `DSR200 100%`, `5k` boot `P(Eq>V5)=99.7% / P(SR>V5)=100.0%`)**!
   - Also honestly recorded: true MTM correlation vs `V5` was higher than lump-sum booking (`+0.110` `21–24`, `+0.404` `H1_25`), `2022` `CAP` without OI lost `-$1,523` (`2022-05-11` Luna), and `83.4%` of `18M 1m` PnL came from `10` real liquid perps (`FIGHT $708M`, `EVAA $639M`, `POWER $383M`, `AKE $285M`, etc.).

### 6.4 Why `#1–#26` Sat Quietly at `$1,000.00` (Screenshot Moment, `L8369–L8387`)
User uploaded two screenshots asking: *"I don't know if it's by design that none of the A lab wallets have moved a single dollar! why is that?"*
- Verified live on `http://localhost:3040/api/scan?source=auto`: **`100%` by design!** Out of `18` scanned coins, `16` were `CHOP_NO_TRADE`, `1` `SQUEEZE_TRAP`, `1` `HOLD_TRAIL`, `flushBreadthPct = 0.91%`, `0` actionable signals.
- Yearly historical raw signal counts explain calm weeks completely: `2021: 733 (2.01/d)` · **`2022: 100 (0.27/d)`** · **`2023: 50 (0.14/d)`** · `2024: 1,250 (3.42/d)` · `2025: 340 (0.93/d)` · `2026: 597 (1.64/d)`. *(Frozen `Wallet A` also took `0` trades since `19:08Z`.)*

---

## Chapter 7 — The `686`-Coin Carry+`CVD` Monster (`#27–#29`, `$5.8M–$15.2M`), `\$15M` Question, & `phase155` Reversal (`§78–§90`)

### 7.1 Four Data Bugs Caught Before They Fooled Us (`§79–§85`)
After `phase119–125` discovered `FC1_7_Q20` and a `3-Sleeve` `SR 3.06–3.09` frontier, we caught **four separate data traps** in rapid succession:
1. **`B-126-FUND-DBL` (`§79`, `phase126–127`):** `phase123–126` accidentally merged `token_scanner_*/klines15m + funding` on top of `mega_7y`, double-counting funding timestamps! Once switched to pure single-source `mega_7y` (`Set`-deduped), **pure funding `FC1_7_Q20` died on blind `18M`: `$5,972` (`-29% CAGR, DD 42.4%, SR -1.20`)!**
2. **`B-132-CLAMP` (`§82`, `phase132–133`):** `clamp(-0.5, 1.5)` hid `264` extreme coin-day losses (`FC_M5` `$612k/DD 19.6% → $519k/DD 24.2%, SR 2.28`). Removed forever — every test from `§82` onward is **100% uncapped**!
3. **`B-140-MISSING-224` (`§84`, `phase140–141` — HUGE SAVE):** Adding `unseen_2025_2026_listings/klines1h` (`+224` coins → **`686` coins, `51,840` `1h` bars**) blew up naked `M10 8h tr=2d qv25`: **`DD 69.9%, SR 1.55, H2 1.09, 26:-35%`** (naked `M5`: `DD 69.3%, 26:-50%`). Single-day wrecks: `BLESSUSDT -531.9%`, `FTTUSDT -75.2%/-67.4%`, `MYXUSDT -216.3%`, `AIAUSDT -332.3%`, `GIGGLEUSDT -161%×2`.
4. **`B-146-FNG-PATH` (`§85`, `phase147`):** Looked in wrong path `fear_greed.json` instead of `frontier_data/fng.json` (`3,249d`).

### 7.2 Six Load-Bearing Physics Upgrades That Built `#27–#29` (`§80–§87`)
User kept pushing (`L7965–L8196`): *"let's take this win and multiply it by a thousand"*, *"build to profit the fuck out of it"*, *"find any critical data that might be eating our profits"*. Every iteration found real structural physics:
1. **`8h` Cadence (`00Z/08Z/16Z`, `tr=2d`, `6` slots) + KEEP `4h/1h` Accelerated Coins (`§83`):** Accelerated-interval coins averaged `f8 = -4.79 bp/8h` (`-52%/yr` vs `-0.17 bp` normal)! Skipping them crushed `M5` (`$110k → $74k`). Missing `00Z` crushed `M5` (`$110k → $62k`).
2. **`minQv $25M → $50M / $65M` (`§84, §87`):** `$25–50M` (`n=12,500` legs) bled **`-10.3 bp/leg`** vs `$50–150M +33.2 bp` and `$150–500M +63.4 bp`. `$65M` peaks modern `AC $1M` capacity (`$1.17M–$1.26M`) and `EX-T10/15`; `$50M` is better for thin `2020`.
3. **Asymmetric `TP/SL` (`79,900` legs, `§84–§86`):**
   - `SHORT`: `15/15` worst 48h legs were shorts (`-140%..-476%`), and post-drop shorts mean-reverted hard (`r16 > +25% → -166.3 bp`). Fix: **`SL +40% / CD 48h` + partial `TP 50@10% / 50@15%`, hold cash** (`2.56×` wealth vs no TP!).
   - `LONG`: U-shaped (`r16 < -15% → +241.8 bp`, `r16 > +25% → +628.0 bp`). Tight `SL` or `TP` kills longs (`LONG TP+15%: $135k vs $980k`!). Fix: **`rv <= 18%` + `lR7 >= -35%` + intraday `LONG_KILL(-25% & f8 < -0.5%)`**.
4. **`CVD` Alpha Dominance (`§87`, `phase149–152b`):** **Pure funding `(1,0,0)` collapsed post-`2023`: `$253,712 (DD 38.8%, SR 1.72, H1 2.57 → H2 0.96, 26:-29%)`.** Elevating equal-day `14d` taker-buy imbalance (`C(.60,.40)`) launched **`H2 SR 0.96 → 3.49–3.68`**, survived **`t-2` (`SR 3.22`) & `t-3` (`SR 3.03`) lags**, **`15m == 60m` exact parity (`TP=614/526, SL=37/21`)**, **`40`-trial `±20%` jitter (`SR min=2.87–2.88`)**, **blind `2020 +62%–+73%` (`qv50`)**, and **`ρBTC = -0.01..-0.04`!**
5. **`STABLES 30d < 0 = 0.75×` (`t-1` causal) + Single-Balance `buf=10 / u=40` Allocator (`§86–§87`):** Freed **`+$1.51M`** idle cash vs `buf=20` with `maxExp === 1.0000×, leakD === 0`.
6. **`Wallet A FIX40` (`capSoftOff + CAP/SS TP40`, `§84`):** `CAP +2.23% → +3.06%/tr (n=2,560)`, `SS +3.12% → +3.87%/tr (n=203)`.
- **Live deployment (`2026-12-29T00:01Z`, `158/158` tests PASS):** **`shadowCarryApex.js`** + **`carryAlphaEngine.js`**:
  - **`#27 M10_APEX_STBL_QV65`:** `N7 $3,816,050 (173%, DD 18.0%, SR 3.35, Cal 9.61)` · `W3 $6.72M (SR 3.60)` · `AC $1M $1.17M`.
  - **`#28 A20_FIX40_PLUS_M10_STBL_QV65`:** **`N7 $5,680,939 (192%, DD 18.6%, SR 3.72, Cal 10.32, wD -7.4%)`** · **`W3 $9,423,087 (218%, DD 20.2%, SR 3.95, Cal 10.82)`** · `FULL QUAD 1.00× $1.76M–$2.12M` (`22:+2%..+5%`).
  - *(Note: `stablecoins.llama.fi` hit `ECONNREFUSED`, so `fetchStablesChg30d` falls back strictly to fresh `<=72h` local `defillama_stables.json` — `chg30d = -0.76% → 0.75×`.)*

### 7.3 The `"$15,000,000"` Anti-Stacking Check (`§88`, `phase153`, `L8362–L8408`)
- Funny human moment (`L8388 → L8407`): user asked *"What was that 15m winner?"* — assistant answered about `15-minute` candles before user laughed: *"I meant the `$15,000,000` winner btw when we combined everything together."*
- **Brutally honest verdict (`phase153`, `686c 5.9Y`):**
  - **`A20 + UNION-A (q=.08, STBL0.75, qv65, PART 50@10/15)`** → wired live as **`#29`**! `N7 $9,259,257 (DD 22.5%, SR 3.72)` · **`W3 $15,231,931 (245%, DD 23.7%, SR 3.94)`** · `EX-T15 SR 2.09` · `40`-trial jitter `min SR 3.05`. **Honest caveat:** zero Sharpe lift vs `#28` (`P(SR)=49.3%`, coin flip, `+3.9%` DD, `FULL QUAD 22:-2%`).
  - **`A20 + UNION-B (convPow=1.0)` (`$12.77M`):** **REJECTED** (`P(SR) = 5.2%`!).
  - **`A20 + UNION-C (FNG>75 = 1.5×)` (`$15.02M*`):** **REJECTED** (`P(SR) = 10.6%`!).
  - **`A20 + UNION-F (50/50 M10+M5)` (`$4.03M`) & `A10 + UNION-A` (`$6.55M`):** dominated.
  - **Core insight:** stacking every "winner" together **did NOT make a Sharpe god-model** — concentration/leverage hurts risk-adjusted odds.

### 7.4 `phase154 → phase155`: When Portfolio Physics Reversed a Per-Trade Illusion (`§89–§90`)
- **`phase154` (unweighted per-trade):** Paranoid monitors got obliterated (Carry `L-15 & S+15`: **`$502,956, DD 28.0%` vs `#27 $3.82M, DD 18.0%`**; Wallet A `cut red @12h`: **`+4,361%` vs `+9,667%`**). **Surprise:** `RED72-only` (`+9,894%`) *seemed* to beat `#28`'s 4-part monitor (`+9,667%`)!
- **`phase155` (real `20`-slot portfolio MTM + `FULL QUAD` + `5k` bootstrap) COMPLETELY REVERSED `phase154`:**
  - Dropping `MonV2 SS>=0.55` got **crushed** inside `#28` (`W2 P(SR)=2.8%, Q:0.0%`; `W3 P(SR)=1.3%, Q:0.2%`) and `#29` (`W2 P(SR)=3.4%`; `W3 P(SR)=1.4%`)!
  - `LONG_KILL` won Sharpe in `67%–80%` of resamples (`P(SR for OFF) = 22.2%` on `#28`, `19.8%` on `#29` — *later softened to `WATCH C-36` in `phase207`, see Volume IV!*).
  - **Takeaway burned into our playbook:** *Never cut or add a monitor using per-trade sums alone — always simulate the full slot-capped portfolio!*

---

## Things From Volume III We Might Re-Visit Someday (Not Dead Forever!)
1. **Spread-adaptive maker-vs-taker switch for `CAP` (`P6 / P15`):** Wait until `Wallet A-Lab` collects enough live `CAP` spreads + conditional fallback drift (`d_miss | unfilled`) — tight `3bp` books favor taker, wide `10bp` books favor maker.
2. **`#27 / #28 / #29` `45–90d` live execution telemetry:** Watch real funding capture (`target >= 95%`), `S-TP` maker fill %, `S-SL40` slippage (`target <= 3%`), and `defillama_stables` live recovery (`ECONNREFUSED`).
3. **`CAP cool 24h` (`§78.1`):** Paused `24h` after a `CAP <= -10%` loss — first tweak making `HB10` beat `V5` on *all 4* metrics in `2021–24` (`6.0Y Cal 6.16`, slight `18M` drag `$70.2k → $65.8k`).
4. **`UNION-E (q=.08, qv80)` (`§88`):** `$7.42M N7, AC $1M $1.70M, EX-T15 SR 2.05` — worth watching once equity clears `\$250k+` and liquidity matters more than thin-`2020` coverage.
5. **`M5` carry sleeve (`$1.30M–$2.29M`, `DD 21.1%`):** Safer low-impact alternative past `~$1M` capacity (`AC $1M: 26:+9%`).
6. **`P18` / `P25` / `MonV2` / `ARMOR V5` live forward verification:** `#1–#26` need real systemic crash weeks (`fl >= 50%`) to accumulate trades past `MinTRL` (`45–90d`).

*Next volume: **[Volume IV — Act VIII (`L8,501 → L10,022`, `C-01..C-36`, ML Writer Plain-English Overhaul, `Market Weather`, Beast `#38–#40`, & Unseen `Dec 2026`)](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol4_cracks_ml_beast_dec29.md)***
