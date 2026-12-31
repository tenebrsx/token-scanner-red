# `token-scanner` Lab Notebook — Volume IV: Act VIII (`2026-12-29 00:31Z → 06:17Z`)

> **Coverage:** Transcript `L8,496 → L10,022` (Turns `#334–#389`) · Cross-checked against `frontier_non_ohlcv_alpha_report.md` **`§91–§105`**, `PROJECT_DIARY.md` **`§106–§110`**, and `CRACK_REGISTER.md` **`C-01..C-36`**.
>
> **How to read this notebook:** Living lab diary — **NOT a bible.** This single six-hour stretch on `Dec 29` produced the sharpest engineering, bug-hunting, and intellectual honesty of the entire project: we caught fake exchange data, a silent `BTCUSDT` deletion, a `24`-hour timestamp leak, an alphabetical tie-break inflation, a Simpson's paradox trap — AND built our **No Premature Kills** rule, plain-English ML writer, `CORE25 V3.1 (#30–#34)`, `Vanilla ML (#35–#37)`, `Market Weather` + `Beast (#38–#40)`, and re-verified `#28/#29` on `25` unseen `Dec 2026` days.
>
> **Index:** [CHRONOLOGICAL_JOURNAL.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CHRONOLOGICAL_JOURNAL.md) · [Volume I](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol1_eras1_2_dec25_27.md) · [Volume II](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol2_eras3_executioner_dec28am.md) · [Volume III](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol3_wallet_alab_and_carry_dec28pm.md) · [Field Guide](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/field_guide_glossary_and_rough_diamonds.md)

---

## Chapter 8 — Vanilla `Wallet A` Forensics, `C-01..C-32`, & Building `CORE25 V3.1` (`§91–§105`)

### 8.1 Starting With Total Honesty About Vanilla `Wallet A` (`§91–§92`, `phase156–157`)
At `L8496`, the user asked straight-up: *"I like high risk trading... I like the amount of trades that vanilla wallet A enters... can we turn vanilla wallet A into an absolute market beast?"* Before touching anything, we checked safety: **`#27`, `#28`, `#29`, `P1/V5`, and `U1` use `0%` `STRONG_LONG` and `0%` `STRONG_SHORT`** (`L8540`). Then we pushed backup commit **`5bde50b`** to GitHub (`412` files, `158/158` tests PASS) and dissected live `Wallet A` + `B/C/D/E` (`n = 535+` closed live paper trades!).

**What the Live Fleet Autopsy Exposed (`C-17` & `C-18`, `L8862`):**
- **`Wallet A` (`n = 63` closed):** `WR 66.7%, PF 1.25, +33.7%`
  - By state: `STRONG_LONG +43.9% (PF 1.73, WR 69.7%)` · `FLIP_SHORT +6.6% (PF 1.38)` · `CAP +1.8% (PF 1.15)` · **`STRONG_SHORT -18.6% (PF 0.61)`**
  - By order-book quality: **`obiPct !== 0`: `+58.0% (WR 71.7%, PF 1.54)`** vs **`obiPct === 0`: `-24.4% (WR 40.0%, PF 0.19)`** — **all `10` `obiPct === 0` trades were `MEXC` (`100%` of `MEXC` loss on `Wallet A`!)**.
- **`B / C / D / E` (`n = 472` closed in `~2.5d`):**
  - **`GATE` (`n = 57`):** **`WR 68.4%, PF 2.45, +94.6%`**
  - **`BINANCE` (`n = 101`):** **`WR 53.5%, PF 1.90, +86.0%`**
  - **`MEXC` (`n = 287`, `61%` of all trades!):** **`WR 42.5%, PF 0.54, -321.9%`**
  - **`OKX` (`n = 27`):** `WR 40.7%, PF 0.62, -12.7%`
  - By state: `STRONG_LONG +49.7% (PF 3.57)` · `WATCHLIST_SHORT -169.5% (PF 0.46)` · `POS_FUND_PRE -57.1% (WR 13%, PF 0.07)`.
- **Four ugly live bugs found in one pass:**
  1. **`MAGMAUSDT` (`STRONG_SHORT`, `MEXC`, `1.6h`):** `-35.34%` — uncapped `35.2%` SL (`2.8× ATR`), `SHORT_COVERING`, `z = -0.51`, `conv = 82` (caused **`>100%`** of `SS` losses!).
  2. **`mexc.js:392`:** Fake hardcoded `retailLongRatioPct` (`35 / 52 / 68` derived from funding alone!), missing `whaleRatio`, silent `obiPct === 0` depth failures, plus TradFi equity tickers leaking (`ZHIPUSTOCKUSDT`, `MUUUSDT`, `SNXXUSDT`, `GPROSTOCKUSDT -31.0%`).
  3. **`paperLogger.js:107`:** Zero-slippage SL fills!
  4. **`src/config.js:4` (`C-18`):** `SCAN_LIMIT = 18` — legacy `Wallet A–E` only watch `18` hyped movers at a time (dominated by `MEXC` pumpers!).
- **Exact Vanilla `Wallet A` (`8h TP1->BE, 3x`, `phase156`):** `5.9Y` `$1,000 → $149 (DD 92.6%, SR -0.49, PF 0.93)` (`2×` `$96 RUIN`). Causal online `Ridge(pool)` lifted it to `$1,515 (SR 0.30)` — *only by throwing away `85%–93%` of trades (`0.1/d`)*!
- **`phase157` bucket autopsy (`4,094` cands):** `184/184` `STRONG_SHORT` fired at `z < 0`! Inverting `SS → LONG 8h` hit `PF 2.00 (+2.18%/tr)` (`$135 → $1,066`). `C12` (`CAP fl>=50% & chg<=-20%, 48h 4ATR/TP40, 2x`) hit **`$6,810 (DD 17.3%, SR 1.28, WR 66.3%, PF 3.71)`**; **`3x C13`: `$14,862 (DD 25.4%, SR 1.27)`** (~`28` trades/yr, clustered crisis alpha).

### 8.2 The Squeeze & Retail Law + `C-01..C-19` (`§93–§99`, `phase158–178`)
- **`phase158–159`:** **`0/20` naked directional `SHORT` hypotheses** survived `4/4` eras. Discovered orthogonal pair `L7_CRASH_FLUSH_REV` + `L3_NEGFUND_SQUEEZE` (`ρ = 0.0106`, `2x $10,725, 6/6` yrs green).
- **`phase160–162`:** **`1,490 / 1,490` exact `1m` wick parity!** Discovered the **monotonic Retail Positioning Law**: `SQZ_IGNITE_L24` (`oi24 >= +15% & retail <= 40% & fund <= -2bp`) crushed `18M` (`$5,633, SR 3.63`, blind `H2_26 +35.9%`) **AND** `5Y` blind `2022–24` (`+13.75%/wk, px +6.71%, n=34`)!
- **`phase163–167`:** Real **`ΔoiCoins = Δ(oiUsd/price)`** beat fake USD price-pump OI (`5Y` blind `+15.38%/wk, px +8.42%`); `M5` loss-catcher beat `M0` (`P(SR) = 95.0%`); `TRIO 40/30/30 3x` hit `$7,210 (DD 11.4%, SR 3.92)`.
- **THEN WE OPENED `CRACK_REGISTER.md` AND TRIED TO BREAK IT (`phase172–178`, `C-01..C-19`):**
  - **`C-01` (CRITICAL):** `BTCUSDT` was **silently dropped** (`isExcludedResMomSymbol('BTCUSDT')` + missing `metrics/BTCUSDT.json`)! `btc24 > -3` was evaluating `0 > -3` (always true!). Fixing it **killed `L7_BTC_CALM` (`$1,144, SR 0.23, EX-10C PF 0.77`)** and proved **`L7_ALL` (`$3,494, 5/6 yrs green`)** wins *inside* BTC crashes!
  - **`C-02` & `C-05` (CRITICAL):** Daily-blend sub-accounts faked `15% 3x DD 15.9% / P30 = 2.4%` — real single shared-margin hourly `simMTM()` exposed **`DDw 45.7% / P30 = 95.2%`!** Safe sizing = **`8%–10% 2x`**.
  - **`C-03` & `C-04`:** Strict `fl.t > entryTs` only shaved `-0.10%/tr`. Under **`LAG_BOTH` (`oi[ts-1h]` + `k+2` open)**, `UNI_dR0` survived (`PF 2.46, $4,088, SRm 3.31`), while `PD` short stumbled (`PF 1.14`, execution-delay sensitive).
  - **`C-06` (`dRet24 < 0` Law!):** Early `UNI` leaned heavily on `RIVERUSDT` and `SYNUSDT` (`EX-10C $1,129 / PF 1.16`). Adding **`dRet24 < 0`** (`ρ = -0.306`, retail chasing *less* long over 24h) lifted **`SHARED UNI_dR0+S3_ALL 8% 2x`** to **`EX-10C $3,210 / PF 1.79 / SRm 2.31`!!**
  - **`C-08`:** Exact `18M 1m` parity (`S1 145/145`, `UNI 186/186`, `S3 43/43`, **`PD 215/215`**, `0` flips!).
  - **`C-10`:** Bootstrap **killed `ML4` inside core (`P(SR) = 3.3%`)** — parked read-only as `#34 ML4_OBSERVER`.
  - **`C-13` (HIGH):** `phase175` filtered `list` instead of re-simulating portfolio, inflating `S3` `EX-10C` to `PF 4.02` → fixed to real `simMTM(..., dropSyms)` (`S3_ALL $1,127, PF 1.18`).
  - **`C-19`:** Fixed 3 audit bugs in new `shadowCore25.js` (`>=` vs `>` limit expiry, flat neg-funding candidates for `ML4`, `S3` blocked on `rt0<=0`).
- **Deployed isolated `#30–#34` (`shadowCore25.js`, `162+` clean Binance perps, `173` TradFi blocked, `2.0%` SL slip, `0.40%` RT / `0.25%` maker, `BTCUSDT` loaded separately).**

### 8.3 Burial Destruction, `C-20..C-32`, **`S3_WF`**, & "No Premature Kills" (`§100–§105`, `phase179–195b`)
User (`L8760–L9000`): *"continue finding the cracks... don't come back to me until they are burried to the ground."*
- **`phase179–181` (`V2`):** `S3` peaked at **`72h` (`+15.1%`)**, doubling `6Y 472c` wealth (`$3,387 → $6,631`). `PD_dR<0` blind `2022–24` rose `+2.54% (1d) → +4.90% (4d)`.
- **`phase182–183` (`C-20..C-24`):**
  - **`C-20` (CRITICAL):** Solo `S3_fl25 (72h)` on `6Y 472c` hid **`DDw 56.1%, 991d` (`2.7y`) underwater**, `DSR500 = 23.3%`, `-45%` gap `$452 / $170` → upgraded to **`S3_fl35 (0.65×)`**!
  - **`C-21`:** `PD dRet24<0` `18M` perm `p = 0.0819` (hedge-only `<=33%`, never solo!).
  - **`C-22` (HIGH):** `phase180` (`k=336`) silently skipped `43` early-listing trades (mostly new perps like `4USDT`, `ALLOUSDT`, `AIGENSYNUSDT`) → honest `k=48` `V2 BASE = $15,494 (SRm 3.84)` vs `$19,463`.
  - **`C-23` & `C-24`:** Fixed crash-truncation of `|frBps|`-sorted API candidates + missing `realizedFundingUsd` sync on `1m` wick closes.
- **`phase184–186` (`C-25` — MASSIVE `UNSEEN_224` SAVE → `S3_WF`!):**
  - Adding `223` unseen `2025–2026` listings (`472c → 695c`) **broke old `S3_fl35 lW>=0.35`**: on `UNSEEN_224` alone it **lost (`WR 41.5%, PF 0.91, $785, SRm -0.13, 25:-6%, 26:-16%`)**!
  - **Built `S3_WF` (`fl>=35, chg24<=-20, green, NO-HAMMER, chg4<=-4%, btc4<=-1%, 72h`):** **`6Y 695c WR 60.6%, PF 1.92, $5,174 (2.01×), SRm 1.18, EX10 $2,497, UNSEEN_224 PF 1.59 (DDw 12.6%), 27/27 plateau green, 1m parity 213/213 (0 flips)`**!
  - Promoted **`CORE25 V3c`** (`UNI_dR0+DC12 + S3_WF*0.65 + PD_dR<0[gr>=25%]`): **`18M k=48 n=240, WR 59.2%, PF 2.95, $15,356, DDw 12.9%, SRm 4.89, boot P(SR) = 97.0% vs V2`**!
- **`phase187–189` (`C-26..C-28`):**
  - **`C-26`:** Fixed `M5Y` column decode bug (`rows[i][3]` `globalLS_ratio` vs `rows[i][2]` `topAcctLS`) → confirmed `PD_BLIND_2d_all = +3.08% (WR 65.4%, t=2.18)`.
  - **`C-27`:** **`A→Z` alphabetical coin ordering inflated `S3_WF` to `$5,188`** vs `60`-shuffle `MED $3,768 (P10 $3,303, Z→A $2,753)`! Fixed deterministically: `qv24Usd` desc for `S3_WF`, `frBps` asc for `UNI`/`PD`.
  - **`C-28` (Simpson's Paradox!):** `VIX >= 22` averaged **`-3.45%` in `2021–23`** vs **`+12.55%` in `2024–26`**! Refused a hard `0.0×` ban → **`0.5×` half-scale** (fail-open if FRED stale `>10d`).
  - **Orthogonality confirmed:** `ρ(UNI, S3_WF) = -0.014`, `ρ(UNI, PD) = -0.055`, `ρ(S3_WF, PD) = -0.031`.
- **The Cultural Turning Point (`L9227–L9231`, Turn `#356`):**
  > User: *"do you think that we are killing rough diamonds way too early? be honest"*
  > *"we don't need to kill out rough diamonds... I honestly think that every single metric of data that we currently have has potential for future development"*
  - Codified **Rule 1 ("No Premature Kills")** in `AGENTS.md`: check exit/horizon, conditioning, sign inversion, and joint pairing before stamping `KILLED`; otherwise label **`WATCH` / `RAW_MISS`**.
- **`phase190–195b` (`C-29..C-32`):**
  - **`C-29`:** Clarified `NO-HAMMER` shorthand = `lW >= 0` (live exact). `lW < 0.40` hit `6Y 695c PF 2.13, $4,527, DDw 21.9%, 6/6 yrs green, P(SR) = 89%`, yet event-level `lW >= 0.35` beat `<0.35` (`t = -3.98`) and `18M P(SR) = 27.8%` → **`WATCH`** (`lowerWickRatio` logged in `autopsy`).
  - **`C-30`:** Fixed `applyCore25Wicks1m()` dropping `useDeadCut12` & `deadCutChecked` on `#33` limit fills.
  - **`C-31` & `C-32` (CRITICAL `M5Y` Timestamp Leak Catch!):** `metrics_5y_weekly` stores the **full-day mean (`00:00Z..23:55Z`)** of `dStr`! Entering strictly causally at `tDayStart + 24h` **RETRACTED `N2_dR0` blind `M5Y` (`WR 84.6% +7.49% → WR 35.3% -7.66%, n=17`!)** — **AND CONFIRMED `PD_W + gr>=25%` blind `2022–24` (`n=38, WR 73.7%, +6.09%, t = 4.30`)!** *(Though `phase197` later flagged `PD_W` `EX-10C = -3.39%`, dominated by `LAB/AKE/COLLECT/FARTCOIN/EVAA/RIVER/ESPORTS/SIREN` → parked as `WATCH`, not solo!)*

---

## Chapter 9 — Plain-English ML Writer, `Market Weather`, Beast `#38–#40`, & Unseen `Dec 2026` (`§106–§110`)

### 9.1 Unlocking `Wallet A (Control)` + Plain-English Overhaul (`L9378–L9673`)
- User explicitly unlocked `Wallet A (Control)` (`paperLogger.js`) — *"why would I keep it frozen tho... go all in on machine learning for control group A as a monitor and writer"* — while keeping **`#35 VANILLA_MIRROR_BLIND`** as the blind control alongside `#36` (`8h`) and `#37` (`24h`) in `shadowVanillaMl.js`!
- Built `src/engine/walletAMlMonitor.js` (4-layer active ML monitor & close-writer, cold-started on `70` live trades, upgraded to live Binance `1m` wicks + `premiumIndex` funding) — **with brutal honesty (`L9489`):** `70` trades ÷ `16` features = **`4.4` trades/feature** (severely under-sampled; `1–2` outliers dominate!).
- **Screenshot Comedy & UX Rescue (`L9614–L9673`):** User posted a screenshot showing `HUSDT`, `BELUSDT`, `KMNOUSDT`, `INITUSDT`, `BANKUSDT` plastered with `ML WRITER: WARN · pSL 48.4% · Pwin 26% · E[R] -3.1% · dOi4 -10.9% · fr -54.4bp`:
  > *"bro what is this lol, can you explain in human language?... I'm also not a coder"*
  - Rewrote every ML status line into plain human English, added **`ML brain activity`** box (later catching & removing duplicate `#mlActivityCard` ID **`C-35`**), and made **all `40` Wallet A-Lab rows clickable** with plain-English detail modals!

### 9.2 `STRONG_SHORT` Structural Autopsy → `Market Weather` → `Beast #38–#40` (`§106–§108`, `phase196–203`)
- **`phase196–198` (`18M`):** `stateMachine.js:166` `SHORT_COVERING` bug loses in **both** downtrends (`-0.56%`) and uptrends (`-0.84%`). Tight wick stops wrecked `FAIL_HI72` (`WICK+1.5% -1.23%`), maker limits adverse-selected (`-0.74%`), and shorting weekly winners (`ch7 >= +10%`) got smoked (`-1.30%`). Only downtrend lower-highs drifted positive: **`LH1e + BTC24>0`** hit `18M $1,617 (WR 61.2%, PF 1.49, 1m 683/683)`. *(Fixed `phase199` RAM OOM by streaming `1m` chunks in `phase199b`.)*
- **`phase200` (`6Y 695c` reality check):** **Always-on `LH1e + BTC24>0` DIED (`$565, DD 70.8%, TORT $199`)!** Yet it still beat `INV_LONG` by `+0.61%/tr`, pointing straight to a regime gate.
- **`phase201` (User quote `L9678`: *"so basically it's smart to simply just disable strong shorts during bull seasons lmfao"*):** Classic **Market Weather** proven on `6Y 695c`! `FHI96_dt14_b>0` inside `BTC < SMA50d & ALT_BEAR >= 60%` turned **`+1.15%` (`21–23:+1.93%, 24–26:+0.42%`)** vs bull weather `-0.65%`! *(Full circle: echoes Volume I's forgotten `COMBO C + Alt Breadth <= 65%` from `Dec 27`!)*
- **`phase202–203` (`beast_indicator_system_roadmap.md` approved):**
  - `l10` Top-10 hourly flow: **`0/20`** profitable (`RAW_MISS / WATCH`).
  - `18M FHI96_BEAR` `1m` parity: **`349/349` exact (`Δ = 0.00%`, `0` flips)!**
  - **Simpson's-SAFE Beast gates (`21–23` AND `24–26` same sign!):** **`Stables30d <= +2%`** and **`DVOL 5d Δ <= +3`** on `FHI96`; **`10Y 20d Δ <= +0.10`** on `S3_WF` (`<=0: +11.20%` vs `>+0.10: -3.43%`). Rejected `DXY20d`, `VIX>=20`, raw `DVOL` level, and `10Y` on `FHI96`.
  - **Deployed isolated `#38–#40` (`shadowBeast.js` + `contextEngine.js`, `176/176` tests PASS):**
    - **`#38 FHI96_BEAR_WEATHER`:** `6Y 695c n=512, WR 67.6%, PF 1.95, $1,696, DD 12.1%, TORT $1,582 (DD 8.2%, SRm 1.22, DSR 46%)` — sat out `2021` automatically (`0` trades)!
    - **`#39 FHI96_MACRO_LIQ`:** `$1,995 (PF 1.51, DD 19.3%, TORT $1,735)`.
    - **`#40 BEAST_UNIFIED` (`80/20`).**

### 9.3 Testing Beast on Our Biggest Winners + Unseen `Dec 2026` (`§109–§110`, `phase204–207`)
- **Speed catch (`L9807`):** Running `phase204` + `phase205` in parallel with inner-loop `toISOString()` dragged `13m+`. Solo + integer day buckets slashed `phase206 → 164.5s`, `phase207 → 53.6s`!
- **`phase204` (`#31 CORE25 V3.1`, `18M`):** Direct filtering hurt `#31` (`P = 17.4%`), leave untouched! Non-competing `85/15 #31 + #39` hit **`SRm 4.44 (P>31 = 96.7%)`**. *(New lead: `UNI 10Y20d <= +0.10` `WR 54.7% +9.81%` vs `>+0.10` `WR 35.4% +1.70%`.)*
- **`phase206` (`#27–#29`, `686c 5.9Y`, exact reproduction):**
  - Existing **`Stables30d < 0 → 0.75×` is load-bearing** — removing it wrecked `#28` (`P = 4.0%`, DD `18.6% → 23.2%`).
  - Adding `DVOL`, `BTC<50d`, or `ALT_BEAR` directly hurt `#27–#29`.
  - **`C-33` (Simpson's + Portfolio Trap on `A20`):** `10Y20d > +0.10` lost in *both* eras (`-1.38% / -0.76%`), **yet halving `A20` inside `#28` crashed Sharpe odds to `P>28 = 2.9%`!**
  - **`C-34`:** Looser `#38` rebuild (`942` evs, `SR 0.63`) still improved `90/10 #28/#29` Sharpe odds (`92.5%/92.3%, ρ=-0.026, DD 18.6%→15.4%`) while shrinking compounded `$`.
- **`phase207` (`692c / 2,185d`, `+25` unseen `Dec 1–25, 2026` carry days, `C-36`!):**
  - Unseen `Dec 1–25, 2026` pure carry: **`#27 +3.76%` · `#29 +3.17%` · `UNION-B +6.20%`**.
  - **`#28 LK_ON+W6` (LIVE):** **`$5,820,516` (`W3 $9.88M, DD 18.6%, SR 3.63, Cal 10.19, 22:+21%, Dec26:+8.4%, Q2x $1.73M`)** — still #1 safest!
  - **`#29 LK_ON+W6` (LIVE):** **`$8,930,757` (`DD 22.5%, SR 3.59, Dec26:+7.8%, P(Eq)=98.9%, P(SR)=34.0%`)** — still valid aggressive twin!
  - `W2/W3` (`P(SR) = 1.1%–4.9%`), `UNION-B` (`1.9%`), `UNION-C` (`8.1%`), `UNION-F` (`P(Eq) = 0.1%`), and `A10` (`1.0%`) — **all still crushed!**
  - **`C-36` (`WATCH`):** `#28 LK_OFF+W6` jumped from `$5.95M / P(SR)=22.2%` → **`$6,498,778` (`DD 17.6%, SR 3.62, Cal 11.07, Dec26:+9.0%, P(SR)=44.5%, Q:58.5%`)**! Still under `95%` Sharpe proof, so `#28` stays untouched — proving once again why **this journal is NOT a bible!**
- **First live trade opened (`2026-12-29T06:05Z`):** `#28` & `#29` opened **`FRAXUSDT CAPITULATION_FLIP LONG`** at `$0.3606` (`$124.92` margin, SL `$0.317328`, live `-4.77%`), with first `8h` carry rotation at `08:00Z`.
- **Server & tests verified:** `http://localhost:3040` live (`task-9737`), `npm test` **`176/176` PASS**, all `8` locked files `LOCKED_CLEAN`.

---

## Things From Volume IV We Might Re-Visit Someday (Not Dead Forever!)
1. **`C-36` `LONG_KILL` ON vs OFF** — track forward triggers live on `#27–#29` (softened from "indisputable" to `WATCH`!).
2. **`C-34` exact `512`-trade `#38` parity blend** vs `#28` and `#29` (test whether exact `phase203` `#38` crosses `95%` Sharpe odds at `90/10` or `95/5`).
3. **`UNI_dR0` half-size on `10Y20d > +0.10`** (`18M` lead: `WR 54.7% +9.81%` vs `35.4% +1.70%` — untested as a standalone sizing rule!).
4. **`S3_WF` `lowerWickRatio < 0.40` (`C-29`)** — logged in `autopsy` (`6Y 695c PF 2.13, 6/6y, P(SR)=89%`).
5. **`#34 ML4_OBSERVER` + `#35–#37` (`Vanilla A + Machine`) + `Wallet A (Control)`** — let real forward trades reach `300–500+` clean Binance samples before retraining any ML model (avoiding the `4.4` trades/feature trap!).
6. **`PD_W + gr>=25%` (`C-32`) & `N2_dR0` (`C-31`) & `l10` Top-10 hourly flow (`phase202`)** — parked cleanly on the Rough-Diamond Shelf (see [Field Guide](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/field_guide_glossary_and_rough_diamonds.md)).

### 9.4 Follow-Up Round 1–2 Torture of Beast & Simpler Rebuild (`phase208–210`, `C-37..C-40`)
- **Live bugs caught (no edits yet!):** `shadowBeast.js` capped scans at `top-32 + c.chg<=8` (killed `86.5%` of `#38` trades!), hardcoded `hasOrderBook/hasRealCvd: false`, and `contextEngine.js` `isPanic` blocked the **strongest** bear cascades (`altBear>=88%: +4.19%`, `perm p = 1.0000`!).
- **Simpler beat `#38`:** Dropping `BTC < SMA50d` (**`B_SIMPLE_3`: `ALT>=60% + Stables<=+2% + DVOL5d<=+3`**) jumped `72h` `$1,696 → $2,023 (SRm 1.11, P(SR)=97.8%)` and **`96h 25/20` / `20/15` → `$2,307 / $2,296 (SRm 1.20–1.25, DSR 44–49%, P(SR)=98.8–99.1%, 20/20 table plateau green, 148/148 1m parity Δ=0.00%)`**! Still honest: `UNSEEN_224` flat (`$991–$1,013`), `+45%` squeeze gap breaks to `$854`.
- **Saved `S3_WF` from a macro mirage (`C-40`):** `10Y20d <= +0.10` dropped from `perm p = 0.0000` → **`Welch t_ep = 1.27`** across `60` independent 5-day crash episodes. Back to `WATCH`!

### 9.5 Deep Autopsy, Round 3 Rejections & Live Upgrade (`§112`, `phase211` — `#41 B_SIMPLE_3_96H`)
- **Why `#41` wins cleanly by subtraction:** Trade autopsy (`n=633`: `TP 50 / SL 27 / TIME 556`, winners peaked `+11.25%` vs losers `-11.38%`, `32.3%` losers hit `+5%+` first) led to `17` simple Round 3 tests (`BE`, `TRAIL`, `EarlyCut`, `ATR`, `fr`, `age`, `uWick`, `ch24`, `2× size`). **All lost or added noise** (`TRAIL` was a classic fake-WR trap: `WR 71.0%`, `$2,177`, `DD 13.6%`, `P(SR)=15.5%`). `SL20/TP15` tied `SL25/TP20` (`$2,296` vs `$2,307`, `SRm 1.25` vs `1.20`, `DDw 12.9%` vs `11.4%`); kept **`SL25/TP20`** for zero extra tuning.
- **Full waterfall (`OLD LIVE #38` → `#41`):** `$1,082 (n=68, SRm 0.79)` → `+C-37` `$1,325 (n=306)` → `+C-38` `$1,696 (n=512, SRm 0.88)` → `+C-39` `$2,023 (n=638, SRm 1.11)` → **`+96h #41` `$2,307 (n=633, WR 68.2%, PF 2.11, DDw 11.4%, SRm 1.20, DSR 44%, UN $1,013)`**.
- **Shipped live (isolated Beast files only, `178/178` tests PASS, `8` locked files untouched):** `C-37` (`1h`-kline prefilter across all `>=$10M` clean Binance perps + real `hasTakerVol`), `C-38` (`PANIC` display-only), `C-39` (`#41 B_SIMPLE_3_96H` side-by-side with `#38–#40`).

### 9.6 `A20`, `#28`, & `#29` vs New Beast Indicators — Base Wins! (`§113`, `phase212`, `C-41`, `C-42`)
- **Direct test (`686c`, `2021-01 → 2026-11`, `3,070` `A20` trades, `5,000` bootstrap, `5d` episode-clustering):** **ALL `12/12` Beast/macro indicators failed episode-clustering on `A20` (`|t_ep| <= 0.86`, `10Y20d: t = 0.12`!).** Base standalone `A20` (`$3,435, SR 1.91`) beat `17/18` variants; halving `A20` on `10Y>+0.10` wrecked `#28` (`$5.55M → $4.60M, P(SR)=2.7%`). Only `SKIP PANIC` nudged `#28` (`$5.67M, DD 16.7%, SR 3.76, P(SR)=86.7%` — `WATCH`, flipped eras).
- **Non-competing blends (`ρ ≈ -0.02`):** Cut drawdown (`#28` `18.6% → 13.0%–17.0%`, `95/5` `P(SR)=94.8%`) **at heavy compounding cost** (`$5.55M → $4.17M..$1.79M`).
- **New honesty catch (`C-42`):** Swapping `#41`'s `ch7/ch14` from exact hourly bars (`phase211`) to lagged daily closes (`phase212`) dropped `#41` `$2,307 / SR 1.20 → $1,538 / SR 0.80` (`26:-5%`). Keep `#41` paper-only and leave `A20/#27/#28/#29` untouched!
