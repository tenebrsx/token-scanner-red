# `token-scanner` Complete Project Diary & Master History

> **Purpose:** One living, brutally honest chronological lab journal capturing what we built, discovered, tested, broke, fixed, kept on `WATCH`, killed, and wired live across the history of `token-scanner` — including exact math, autopsies, and retractions. **Treat this as a working diary, NOT a bible:** every conclusion reflects the data, code, and assumptions on the day it was run, and any entry may be challenged, re-tested, or overturned when cleaner data, longer history, causal fixes, or `1m` parity proves otherwise.
> **Companion files:** [RESEARCH_MASTER_SHEET.csv](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_MASTER_SHEET.csv), [RESEARCH_SECTION_MAP.csv](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_SECTION_MAP.csv), [CRACK_REGISTER.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CRACK_REGISTER.md), [RESEARCH_INDEX.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_INDEX.md).
> **Updated:** `2026-12-29T06:00Z` · **Git `HEAD`:** `5bde50b` (local uncommitted work preserved) · **Tests:** `176/176` passing.

---

## Timeline Overview

```mermaid
flowchart LR
  E1["Era 1: 7-Layer State Machine (Wallets A–E, 7d/30d 15m & 1m)"] --> E2["Era 2: 6Y Zero-Survivorship Forensics (C1/C3, T1, L1, RM50)"]
  E2 --> E3["Era 3: Non-OHLCV Order Flow & P1/V1–V5 + U1 + Q-10K/ADAPT v3"]
  E3 --> E4["Era 4: Executioner Audits & Wallet A-Lab (#1–#26)"]
  E4 --> E5["Era 5: 686c 5.9Y Carry+CVD Engine & Live #27–#28"]
```

---

## Era 1 — Active-Read 7-Layer State Machine & Short-Window Benchmarks (`RESEARCH_PAPER_V1.md`)

- **Core system built:** Zero-dependency Node.js ESM perp futures scanner (`src/engine/stateMachine.js`, `scanner.js`, `server.js`, dashboard `http://localhost:3040`) tracking 7–9 active-read states (`FLIP_SHORT`, `STRONG_SHORT`, `STRONG_LONG`, `CAPITULATION_FLIP`, `WATCHLIST_SHORT`, `FUNDING_UNWIND`, `POS_FUND_PRE`, `SQUEEZE_TRAP`, `FORCE_EXIT`).
- **Frozen live control fleet (`2026-12-26`):** `Wallet A` (`paper_trades.json`, baseline), `B`, `C`, `C1m`, `D`, `D1m`, `E`, `E1m`, `E_manual`, `M` (manual), later joined by `K`, `S` (`squeezeSurge15m`), `S2`, `C-Core`, `E-Core`, `Cascade`, `Trend`, `ResMom`, `P1`, `U1`.
- **Headline short-window results (`Wallet C`: `10%` comp, `$250` cap, `3×`, `8%` short SL cap):**
  - `30d 15m` (`329` coins): **`+43.17%`**, `PF 1.24`, `DD 19.84%` (uncapped was `+3.94% / DD 33.02%`)
  - `7d 15m` (`329` coins): **`+40.59%`**, `PF 2.10`, `DD 10.02%`
  - `7d 1m` (`159` coins): **`+143.59%`**, `PF 1.68`, `DD 15.28%` (`7/7` green days)
  - `30d 1m` (`329` coins, `43,335` min): `Wallet C` **`+162.79%` (`$2,627.87`, `PF 1.18`, `DD 25.51%`)**, `Wallet B Core` **`+134.60%` (`$2,345.99`, `PF 1.28`)**, `Vanilla A` `+78.21%` (`$1,782.14`, `PF 1.12`).
- **Honest verdict on Era 1 `15m` winners:** `15+` variations were tuned on the same `7d/30d` windows, creating real multiple-testing risk. **`FUNDING_UNWIND` reversed on `30d 15m` (`-$47.70`)** and was later debunked as a **`12M 15m` mirage (`-0.42%, PF 0.73, t=-7.40`)**. Live **`Wallet S` (`squeezeSurge15m`)** and **`Wallet S2`** are unverified/red live so far (`-$54.20 0W/2L`, `-$39.68 0W/1L`).
- **Era 1 rejections:** `SQUEEZE_RIDER_LONG` (`PF 0.49`), `VWAP_REJECT_SHORT` (`PF 0.93`), `POS_FUND_POST` (`PF 0.64`), breadth `<30%` veto on `STRONG_LONG`, breadth `>70%` veto on `FLIP_SHORT`, `1.25×` edge-weighted sizing (`DD 42.9%`), skipping `>8%` SL shorts, max same-direction caps `3/4/5`, `$10M–$40M` qv floors.

---

## Era 2 — 6-Year Zero-Survivorship Forensics, Low-Cap Decay & Alpha Hunt (`quant_deep_analysis_and_roadmap.md`, `low_cap_binance_deep_analysis.md`, `alpha_hunt_750_trials_report.md`)

- **Major pivot:** Downloaded full `2021–2026` zero-survivorship Binance USDT-M history (`~694–697` coins incl. delisted `LUNA/FTT/SRM/FTM/MATIC`). Exposed **10 past project errors** and falsified fragile short-window heuristics over `72` months.
- **Survivors built in Era 2:**
  - **`C1` / `C3` (`SYS_FLUSH_LONG` / `LIQ20`, `h=96h`):** Systemic liquidation-cascade liquidity provision.
  - **`T1` (`Liquid-10 Vol25% TSMOM`):** Gap-free trend sleeve; paired with `C3` inside `<=1.0×` budget.
  - **`L1` (New Binance Perp Listing Decay Short, `n=442`, `low_cap_binance_deep_analysis.md`):** Only survivor out of `9` low-cap families (`8` failed).
  - **`RM50` / `RM50_7T` (`RES_MOM_2_21` Top-50 Liquid Perps, `alpha_hunt_750_trials_report.md`):** Only published-literature 4th uncorrelated alpha out of `750–795` cumulative trials.
- **Major Era 2 catches & kills:**
  - **Post-settlement funding unwind (`1m/15m/1h`):** `12M 15m` audit (`t+15m → 2h`, `n=8,165`): **`-0.42%` (`PF 0.73, t=-7.40`)** — killed as mirage!
  - `TRI_OLD` (`C3+T1+RM50_7T`, `694` coins): topped out at `$30,237 (+21.6%, DD 15.3%, SR 1.37, DSR940 51%)`.

---

## Era 3 — Non-OHLCV Order Flow, `P1/V1–V5`, `U1`, & Execution ML (`frontier_non_ohlcv_alpha_report.md` `§1–§55`)

- **First Non-OHLCV Breakthrough (`§1–§10`):** **`PCVD_EQ75_MULTI`** — *equal-day mean* perp taker buy/sell imbalance `(2*tbq-qv)/qv` across `L={7,14,21,28}d`, `Top-75`, `15L/15S`, `7` tranches: **`$135,224 (+58.5% CAGR, DD 20.0%, SR 1.87, DSR950 89.4%, 6/6 yrs green)`**, price-only `$60,315 (SR 1.33)`. Key law discovered: **equal-day mean crushed volume-weighted CVD (`SR 1.87 vs 1.18`)** because blow-off volume spikes hijack multi-week signals!
- **Spot vs Perp discovery (`§10`):** **`SPOT_ONLY_6Y` FAILED (`$8,187–$9,998, SR -0.10..+0.08`)** — perp taker-buy flow ≠ spot taker-buy flow.
- **`WHALE/RET DIV` killed (`§14`, `5Y`):** `-$8,510 (-3.2%/yr, DD 63.1%)`. `topPosLS`, `topAcctLS`, `takerLS_5m` all `-21% to -23%/yr`.
- **High-res `5.12M–6.16M` `1m` live-parity engine (`§11–§12`, `§53`):** Built `hires_s3` (`1m` mark/index/premium + `5m` OI/whale/retail + `30s→1m` L2 `bookDepth`).
- **`P1` (`V1–V5`) & `U1` fleet deployed (`§15–§48`):**
  - `MAD Robust-Z` (`§22`), `√|robz|` conviction sizing (`§23`), `CLV` wick absorption (`§24–§28`), `SUPER-D / SUPER-G / SUPER-X` (`§25–§28`), `V2G` (`§29`), `CARRY_ACCEL(1/45)` (`§41–§42`), `V3–V5` `SHORT_WATERFALL_DEFERRAL` (`§47`).
  - Live `Wallet P1` (`10` sleeves, `V5` dimensionless `z-cap=-1.5σ` + `shortTpRvMult=6` clamped `[15%,55%]`) and `Wallet U1` (`SUPER_X/D/G/X2`).
  - Frozen `6.0Y` `V5` baseline (`§77`): **`$373,042 (83%, DD 25.8%, SR 2.38, Cal 3.21)`**.
- **Execution ML (`Q-10K` / `ADAPT v1–v3`, `§33–§46`):**
  - Stage 1 (4-way shadow arena) & Stage 2 (real-trade FIFO queue probe `Q-10K`) live.
  - `ADAPT v3` (`patient wide-spread SOR + symmetric child re-peg`): `BASE 20.29 bp` vs `TWAP30 33.02 bp` vs `TAKER 54.17 bp` (`+$448k` @ `$10M`). Status: **`WATCH`** awaiting live `Q-10K` queue fills.
  - **Executioner Rounds 1–2 (`§44–§45`):** Caught **`7` silent live bugs + `3` real FIFO bugs** before locking `P1/V5/U1`.
- **Risk Engine v2 (`§54`):** Stress-tested `7Y` and fixed live gate-outage failover (`riskEngine.js`).

---

## Era 4 — Isolated `Wallet A-Lab` (`#1–#26`), Math Proofs `P1–P26`, & Forensic Destroyers (`§56–§78`)

- **Isolation rule established:** All `Wallet A` R&D moved into strictly isolated `shadowWalletALab.js` (`data/paper_trades_wallet_a_lab.json`, `26` books, `started 2026-12-28T19:08Z`) so frozen `Wallet A`, `P1`, `U1`, `V5`, and `Q-10K` stay 100% untouched.
- **Key `Wallet A` physics & ML discoveries:**
  - `P1–P12`: Kelly/EVT tail convexity (`PRO α_R=1.88`), optimal stopping (`CAP48` stays positive `4–24h`), `FS48` exact `0.0 bp` funding cliff (`[-5,0) bp` green vs `[0,+3) bp -1.6%`), `d_miss*` conditional fallback drift bug caught, `P18` systemic `flushRatePct >= 50%` (`3/3 p=0.003`), `P25` `CAP chg24h <= -20%` rubber-band (`6/6` yrs green in `APEX_20S_F50D20`).
  - **Two critical bugs caught:**
    1. **`B-93-LIVE70-CVD` (`§72`):** Global `aggregator.js` `LIVE70` CVD dropped **`41%` of `CAPITULATION_FLIP` hammers** (`596→354`, `-30%` PnL) vs local `computeCandleCVDProxy` (`113.94M` real `1m` bars). Fixed locally inside `Wallet A-Lab`.
    2. **`B-97-EXIT-DRIFT` (`§73`):** `models/wallet_a_exit_logit.json` non-scale-free features fired **`45%` false exits** on `18M 1m`. Replaced by scale-free **`models/wallet_a_monitor_v2.json`**.
  - **Raw-universe ML GBDT killed (`§74`, `123k` events):** `DN` depth-2 GBDT IS `+7.64%` → blind `H1_25 -0.35% / New223 +0.37%`. `stateMachine.js` `CHoCH` proved load-bearing!
  - **Torture-hardened `ARMOR V5` (`#23–#26`, `§75–§76`):** Low-vol `slDist<15% → 0.35×`, `CAP` calm `fl<50 → 0.4×`, `12h` cluster decay, `TRAIL MFE>=50% → lock+20%`.
  - **HUGE `§77` leak caught (`B-115-OVL-LEAK`):** `§76` `OVL 30%` allowed intraday `ARMOR` trades to stack *on top* of `V5` (`maxExp = 1.30×`, `481` leak days). Enforcing single-balance **`HARD_BUF 10%`** (`maxExp === 1.0000×, leakD === 0`) dropped `6.0Y` `$1.54M →` **`$787k–$803k (108%, DD 18.8%, SR 2.88–2.89, Cal 5.75)`** (`P(Eq>V5)=99.7%, P(SR>V5)=100.0%`).
  - **Why `Wallet A-Lab` looks quiet in calm markets (`2021–2026` raw counts):** `2021: 733 (2.01/d)` · **`2022: 100 (0.27/d)`** · **`2023: 50 (0.14/d)`** · `2024: 1,250 (3.42/d)` · `2025: 340 (0.93/d)` · `2026: 597 (1.64/d)`. On `2026-12-28/29` (`flush=0.9%–8%`, `16/18 CHOP_NO_TRADE`), `0` live triggers fired (frozen `Wallet A` also took `0` since `19:08Z`).

---

## Era 5 — `686`-Coin `5.9Y` Carry+`CVD` Breakthrough, Asymmetric `TP/SL`, & Live `#27–#28` (`§79–§88`)

- **Data bugs caught & permanently fixed:**
  - **`B-126-FUND-DBL` (`§79`):** Deduplicate funding timestamps in `Set` before summing (pure `FC1_7_Q20` failed blind `18M SR -1.20` once fixed!).
  - **`B-132-CLAMP` (`§82`):** Removed `clamp(-0.5, 1.5)` that hid `264` extreme coin-day losses; all `§82+` runs are **100% UNCAPPED**.
  - **`B-140-MISSING-224` (`§84`, MASSIVE SAVE):** Adding **`unseen_2025_2026_listings/klines1h` (`224` coins → `686` total, `51,840` `1h` bars `2021-01→2026-11`)** exposed naked `M10 8h tr=2d` as **`DD 69.9% / SR 1.55 / 26:-35%`** (naked `M5`: `DD 69.3% / 26:-50%`).
  - **`B-146-FNG-PATH` (`§85`):** Correct filename is `frontier_data/fng.json` (`3,249d`), NOT `fear_greed.json`.
- **Six Load-Bearing Upgrades Discovered (`§83–§87`):**
  1. **`8h` cadence (`00Z/08Z/16Z`, `tr=2d`, `6` slots) + keeping `4h/1h` accelerated coins** (`f8 = -4.79 bp/8h`).
  2. **`minQv $25M → $50M / $65M`** (`$25–50M` bled `-10.3 bp/leg`; `$65M` peaks modern `AC $1M` capacity & `EX-T10/15`, `$50M` best for thin `2020`).
  3. **Asymmetric `TP/SL` physics (`79,900` legs):** `SHORT` squeezes (`15/15` worst legs) & mean-reverts after drops → **`SL +40% / CD 48h` + `TP -12%` (or partial `50@10% / 50@15%`), hold cash** (`2.56×` vs no TP). `LONG` is U-shaped (`+628 bp` cont / `+242 bp` dip) → **no fixed TP / no tight SL**, only **`rv <= 18%` + `lR7 >= -35%` + intraday `LONG_KILL(-25% & f8 < -0.5%)`**.
  4. **`CVD` Dominance (`§87`, `phase149–152b`):** **`PURE FUND (0,0)` collapsed post-`2023` (`$254k, DD 38.8%, SR 1.72, H2 0.96, 26:-29%`).** Elevating equal-day `14d` taker-buy imbalance (`C(.60,.40) / C(.75,.25) / Occam cvd14(1.0)`) pushed `H2 SR 0.96 → 3.49–3.68`, survived **`t-2` (`SR 3.22`) & `t-3` (`SR 3.03`) lags**, **`15m == 60m` exact parity (`TP=614/526, SL=37/21`)**, **`40`-trial `±20%` jitter (`SR min=2.87–2.88`)**, **blind `2020 +62%–+73%`**, **`ρBTC = -0.01..-0.04`**, **`5k` boot `P(SR>REF) = 92.3–95.0%`**.
  5. **`STABLES 30d < 0 = 0.75×` (`t-1` causal)** & **`buf=10 / u=40` single-balance allocator** (`+$1.51M` freed idle cash, `maxExp === 1.0000×, leakD === 0`).
  6. **`Wallet A FIX40` (`capSoftOff + CAP/SS TP40`):** `CAP +2.23% → +3.06%/trade (n=2,560)`, `SS +3.12% → +3.87%/trade (n=203)`.
- **Clean `§88` Anti-Stacking Reality Check (`phase153`):**
  - Stacking `convPow=1.0` (`P(SR)=5.2%`), `FNG>75=1.5×` (`P(SR)=10.6%`), or `A_10S` (`SR 3.44–3.51`) **hurt Sharpe** — killed!
  - `UNION-A (q=.08)` core impressed (`$6.51M N7, SR 3.35, EX-T15 SR 2.09, jitter min SR 3.05, AC $1M $1.48M`), but on fusion vs `#28` it's a **`49.3%` Sharpe coin flip** (`DD 22.5% vs 18.6%`, `FULL QUAD 22:-2% vs +5%`) → logged as **`WATCH`**.
- **Final Live Deployment (`2026-12-29T00:01Z`, `158/158` tests PASS):**
  - Engine: [carryAlphaEngine.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/carryAlphaEngine.js)
  - Live isolated runner: [shadowCarryApex.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowCarryApex.js) (`data/paper_trades_carry_apex.json`, `/api/paper/carry_apex`, attached to `/api/paper/a_lab` & `#aLabTableBody`).
  - **`#27 M10_APEX_STBL_QV65`** (`$10k` start, first `8h` tranche **`2026-12-29T08:00:00Z`**): `5.9Y N7 $3,816,050 (173%, DD 18.0%, SR 3.35, Cal 9.61)` · `W3 $6.72M (SR 3.60)` · `AC $1M $1.17M (SR 2.71)` · `EX-T10 SR 2.29 / EX-T15 SR 1.89`.
  - **`#28 A20_FIX40_PLUS_M10_STBL_QV65`** (`$10k` start, `buf=10/u=40, 0% V5, maxExp=1.0000×`): `5.9Y N7 $5,680,939 (192%, DD 18.6%, SR 3.72, Cal 10.32, wD -7.4%)` · `W3 $9,423,087 (218%, DD 20.2%, SR 3.95, Cal 10.82)` · `FULL QUAD 1.00×`: **`$1.76M–$2.12M` (`6/6` yrs green incl. `22:+2%..+5%`)**.
  - **Live feed catch:** `stablecoins.llama.fi` returned `ECONNREFUSED`, so `fetchStablesChg30d` falls back strictly to fresh (`<=72h`) `~/token_scanner_cache/frontier_data/defillama_stables.json` (`2026-12-28`, `chg30d = -0.76%` → `0.75×`).

---

- **Clean `§89` Pure vs Surgical vs Paranoid Monitor Ablation (`phase154`, `task-8310`):**
  - **Carry (`#27 qv65 STBL0.75`, `686c 5.9Y N7`):** `PURE NAKED` `$1.60M (DD 42.1%, SR 2.22)` → `STRUCT ONLY` `$2.08M (DD 23.6%, SR 2.96)` → `+S-SL40 + S-TP 50@10/15 (NO L-K)` **`$4,013,652 (175%, DD 18.0%, SR 3.32)`** vs `#27 SURGICAL (+L-K)` **`$3,816,050 (173%, DD 18.0%, SR 3.35)`**. Paranoid cuts destroyed returns & worsened DD (`L-SL -20%` `$1.75M / DD 25.1%`, `L-SL -15%` `$761k / DD 29.2%`, `FULL PARANOID L-15 & S+15` **`$502,956, DD 28.0%, SR 2.55`** = `-87%` wealth, `+10 pts` worse DD).
  - **`Wallet A` (`n=3,070`):** `PURE 48h` `+2.46% (+7,567%, WR 58.1%, SL 18.9%)` → **`+FIX40 + RED72 ONLY` `+3.22% (+9,894%, WR 66.1%, 0 cuts!)`** vs `#28 SURGICAL COMBO` `+3.15% (+9,667%, WR 65.2%, SL 16.8%, 121 cuts)`. Individual drags vs `+FIX40` (`+8,046%`): `FS_SOFT35` `+3 pp` (free `-1.1 pt` SL), `MonV2 SS>=0.55` `-110 pp`, `TRAIL50/20` `-67 pp`. Paranoid cuts looked "safe" on `SL%` (`3.3–5.1%`) while torching sums (`+4,227%` to `+4,361%`). Next check if wanted: `20`-slot portfolio `RED72-only` vs `#28` before touching any live book.

- **Clean `§90` Portfolio-Level Monitor Ablation (`phase155`, `task-8344`) — REVERSED `§89` Per-Trade Illusion!:**
  - **Carry `LONG_KILL` ON vs OFF:** `LK_ON` won Sharpe in **`67–80%`** of `5k` paired bootstraps (`q10 P(SR for OFF)=26.2%, q08=23.7%, #28=22.2%, #29=19.8%`) and improved `w5` + `EX-T10/15`. **KEEP `LONG_KILL`.**
  - **`Wallet A` `20`-slot MTM + `FULL QUAD` + `5k` bootstrap:** Dropping `MonV2 SS>=0.55` got **destroyed** — Standalone `W5` (`$34,984, DD 9.3%, SR 1.93, Q2x $15.7k`) vs `W3` (`$33,958, DD 13.5%, SR 1.75, Q2x $13.0k`); `#28` live `W6` (`$5.68M, SR 3.72, Q2x $1.76M`) crushed `W2` (`$5.06M, Q2x $1.23M, P(SR)=2.8%, QUAD 0.0%`) & `W3` (`$5.02M, Q2x $1.39M, P(SR)=1.3%, QUAD 0.2%`). Identical inside `#29`.
  - **Honest caveats:** `MonV2 SS>=0.55` lift came from blind `18M 1m` (`DD 13.5%→7.1%, SR 3.28→3.74`); `TRAIL50/20` fired only `2–3×` in `5.9Y` (`W5` `+$106k` on `$5.68M` — too tiny to edit live bots, and `TRAIL` also caught the same `DD` spike independently when `MonV2` was off!). **DECISION: Leave live `#27/#28/#29` 100% untouched.**

- **Clean `§91` Exact Vanilla `Wallet A` Online ML Brain Lab (`phase156`, `task-8381`):**
  - Exact `evaluateToken()` `tradePlan` (`FS+CAP+SS`, `8h TP1->BE, 3x`, `4` eras incl. `UNSEEN_224`): **`$1,000 -> $149 (DD 92.6%, SR -0.49, PF 0.93)`**, `2x` torture `$96 RUIN`, `1x` `$626`. `STRONG_SHORT` = `PF 0.46 (-2.51%/tr, $279)` (mirrors live `-18.63%`!). `STRONG_LONG` fired `n=0` without live OI/on-chain data.
  - `24h NO-BE` lifted `CAP` alone to **`$4,473 (PF 1.29, SR 0.56)`**; causal online `Ridge(pool) gate>0` lifted vanilla `3x` to **`$1,515 (DD 25.6%, SR 0.30, PF 1.32)`** — but only by cutting `90%` of trades (`0.1/d`), and `5x` made less than `3x` (`$1,431, DD 57.4%`). `Mon8/Mon24>=0.55` fired `0` cuts; `Logit P(SL)` hurt EV.
  - **Takeaway:** Keep frozen live `Wallet A` collecting `snapshotMetrics` (esp. `STRONG_LONG` w/ live OI) — real edge lives in `CAP 24h NO-BE`, live OI-backed `STRONG_LONG`, and `#27/#28/#29` (`SR 3.35–3.72`).

- **Backup `5bde50b` pushed to GitHub + Clean `§92` Losing-Signal Autopsy (`phase157`, `task-8419`):**
  - Live data gaps caught: `MAGMAUSDT -35.34%` uncapped SL + `SHORT_COVERING`; all `10` `obiPct===0` trades were `MEXC` (`-24.38%` = 100% of `MEXC` loss, incl. TradFi tickers); `fundingVelocity===0` on `29/61`; `conv` inverted.
  - `5.9Y` (`4,094` cands): `184/184 STRONG_SHORT` fired at `z<0` (`sl>=12% PF 0.42`); **inverting `SS -> LONG` hit `PF 2.00 (+2.18%/tr 8h)`** (`$135 -> $1,066`)! `FS -10..0bp` was the only winning `FS` bucket (`PF 1.29`). `CAP` failed on `sl<6%` (`PF 0.63`) & `chg -20..-14%` (`PF 0.81`), crushed on `chg<-30%` (`PF 1.89`).
  - `C12/C13 CAP fl>=50% & chg<=-20% (48h 4ATR/TP40)`: **`2x: $6,810 (DD 17.3%, SR 1.28, WR 66.3%, PF 3.71)`** / **`3x: $14,862 (DD 25.4%, SR 1.27)`**, `4/4` eras green (`UNSEEN_224 WR 82.6%, PF 5.40`), boot `100.0%/100.0%` vs Vanilla `E0`. All gainers locked untouched!

- **Clean `§93` Full Signal Destruction & Rebuild (`phase158–159`, `task-8441/8449`):**
  - `0/20` naked directional `SHORT` hypotheses passed `4/4` eras; all chase-breakout `STRONG_LONG`s lost (`L1/L2/L6/L10`). `5x` un-capped blew up `$0 RUIN`.
  - **NEW `4/4`-Era Orthogonal Pair (`ρ=0.0106`!):** **`L7_CRASH_FLUSH_REV`** (`24h`, `19/19` plateau cells green, `SAFE 2x $3,376/DD 27.4%/SR 1.02`, `EX-T10 SR 0.90`) + **`L3_NEGFUND_SQUEEZE`** (real `STRONG_LONG`, `48h`, `~1/d`, `SAFE 2x $22,957/SR 1.23`, `EX-T10 $2,469/SR 0.53` right-tail skew).
  - **`50/50 BLEND L7+L3`:** **`SAFE 2x $10,725 (49%, DD 36.0%, SR 1.52)`**, **`SAFE 3x $10,477 (DD 32.9%, SR 1.54)`**, **`TORTURE 2x $7,697 (SR 1.32)`**, **`6/6` yrs green (`21:+54, 22:+8, 23:+63, 24:+36, 25:+135, 26:+23%`)**. All gainers & `stateMachine.js` locked untouched!

- **Clean `§94` MM Cracks, `1m` Parity & Retail Positioning Law (`phase160–162`):**
  - **`L7_BTC_CALM_24`:** `5.9Y SAFE 2x $5,151 (DD 20%, SR 1.29, TORTURE 1.18, EX-T10 $3,851/SR 1.12)`; **`L3_REG_8H_48`** crushed `4h/1h` (`SR 1.49, 6/6 yrs green`).
  - **`1m` Wick Parity (`phase161`):** **`1,490 / 1,490 (100.0%)` exact, `0` `TP->SL` flips** (`-3bp..+7bp`).
  - **BREAKTHROUGH `SQZ_IGNITE_L24` (`oi24>=+15% & retail<=40% & f<=-2bp, 24h SL15/TP25`):** **`18M SAFE 2x $1,000 -> $5,633 (DD 12%, SR 3.63, TORTURE 3.49, EX-T10 $1,411/SR 1.11, 4/4 Qs green, BLIND Q3+Q4 26 +35.9%/SR 1.38)`** AND **`5Y BLIND 2022–24: +13.75%/wk (n=34, px +6.71%!)`**! Monotonic cliff above `retail 45%` (`ret<=50% BLIND -0.30%`).
  - **Killed blind:** `L3_RET_SHORT45`, `WHALE_TRAP_BROAD_S48`, `RETAIL_FLUSH_L48`, `MM5/6/7/8/9`. **All gainers & `stateMachine.js` locked 100% untouched!**

- **Clean `§95` 5-Phase High-Risk Squeeze & Crash Foundation (`phase163–167`, `0.40% RT + 2% SL`!):**
  - `ΔoiCoins` truth-tested & beat `ΔoiUsd` (`5Y blind +15.38%/wk, px +8.42%`); liquid `$30M–$50M+` stronger; `whale0<1.00` stronger (`PF 3.07`); `M5` loss-catcher beat `M0` (`P(SR)=95.0%`, `SL 19->13`); `L7 X4 ATR 4/8/48h` beat `X0` (`P(SR)=98.3%, EX-T10 SR 1.52`).
  - **`TRIO 40/30/30 (3x HEAT25)`:** **`$1,000 -> $7,210 (277% CAGR, DD 11.4%, SR 3.92, P(DD>=30%)=0.0%, P(Ruin)=0.0%)`**, `4/4` Qs green (`H2:+84, H1:+143, Q3:+31, Q4:+23%`), `ρ(S1,S3)=-0.038`, `Trio vs S1 P(SR)=95.0%, vs S2 100.0%`! **All locked gainers & `stateMachine.js` 100% untouched.**

## Complete Graveyard (Do Not Re-Test)
- Pure funding carry post-`2023` (`H2 SR 0.96, 26:-29%`) · `vwCVD` (`EX-T10 SR 1.77`) · `RANK` scoring (`$1.33M` vs `$4.32M`) · `50/50` separate `FUND+CVD` books (`$596k` vs `$4.32M`) · `only cvd1` (`SR 2.57`) · `+r28(0.20)` (`EX-T10 SR 1.87`) · `z_clv3`, `z_fAcc`, `z_qvRatio`, `consec2xFlipExit`, `sR7<=+40..+150%`
- Tight symmetric `SL -25%` · `LONG SL -40/-55%` · `LONG TP +15/25/40%` · vol-scaled `SHORT TP` · `SHORT` trailing stop · `TP RECYCLE` · `maxSlotsPerCoin = 2/3` · portfolio `VOL-TGT 30–40%` · skipping `4h/1h` coins
- `SPOT_ONLY_6Y`, `SPOT_CVD`, `SPOT-PERP`, `SPOT_SHARE`, `PREM_CARRY`, `WHALE/RETAIL`, `TAKER_RATIO_5Y`, `OI_CHG_5Y`, `EQ6`, `6/16-feat` panel Ridge, raw-event depth-2 GBDT, `UP→SHORT`, `NO-CHoCH`, `WAIT_CONFIRM 1m`, `FUNDING_UNWIND` (`12M 15m PF 0.73`), `convPow=1.0`, `FNG>75=1.5×` (bootstrap Sharpe drop), `A_10S` (dominated by `A_20S`), Gaussian full Kelly (`10–12×`).

---

## Open Gates & Next Milestones
1. **Observe `#27` & `#28` untouched for `45–90` days:** measure real live `fundingCapture%` (`target >= 95%`), `S-TP` maker fill %, `S-SL40` slippage (`target <= 3%`), `stables` feed uptime, and `Wallet A (FIX40)` incremental lift over `#27`.
2. **Observe `Wallet A-Lab (#1–#26)` + `P1/V5` + `U1` + `Q-10K`:** wait for `MinTRL` / `SPRT` gates (`+2.89` promote / `-2.25` kill) and real `Q-10K` FIFO fills (`ADAPT v3`).
3. **Capacity rule:** past `~$250k–$1M`, split across venues (`Binance + Bybit + OKX`) + blend `M5`; never deploy `>1.50×` unhedged.
4. **Optional later:** promote `UNION-A (q=.08)` as `#29` challenger *only* after `#27/#28` prove live execution parity; commit/push to GitHub only on explicit user go-ahead.

- **Clean `§96` HF Trade Count, `FAST6`, `15m` Parity, `EX-10C` & `PD 1–2d` Short (`phase168–171`):**
  - `S1 ∩ S2 = 83.4%`; `S2` flat non-overlap (`chg<=3%`, `n=194`) was dead weight (`PF 1.05, EX10 $703`); dropping it lifted `S2` to **`PF 3.08/+8.21%`**. `F6` without `ret<=40%` blew up (`$147, DD 88%, PF 0.82`).
  - **NEW `F6_CHG>3_QV15 (X2+M5)` (`16/16` plateau `PF 1.97–3.53`):** `n=148 (0.27/d), WR 52.0%, PF 2.86, +7.81%, $5,817, DD 8.0%, SR 3.71, EX-10C $1,277/SR 0.82`. **`UNI_SQZ = S1 ∪ F6`**: `n=170 (0.31/d), WR 52.4%, PF 2.48, $5,770, DD 8.9%, SR 3.58, EX-10C $1,218/SR 0.66`. **`1,023/1,023` exact `15m` wick parity (`0` flips)!**
  - **Fixed `ρBTC`:** `S1 0.070`, `S2 -0.035`, `S3 0.084`, `PD -0.101`. **`$200M+` volume effect:** `S1/F6/UNI` average **`+12.1%–+13.7%/tr`** on `$200M+` vs `+3.1%–+3.4%` on `$15–50M`; `S3` reverses (`+9.1%` on `$15–50M`).
  - **`PD_QV15_24` (`WATCH` short hedge):** `5Y` blind `2022–24` failed `7d` (`-2.95%`) **but beat random shorts at `1d` (`+0.64%` vs `-0.52%`, `t_diff=2.39`) & `2d` (`+1.27%`, `t_diff=2.14`)**; `EX-10C` negative (`$883, PF 0.91`), `ρS3=-0.143`.
  - **Higher utilization (`15% 3x H30`, `$1k` start, `18M`):** **`UPG_TRIO 35/30/35` `$37,448 (1,042%, DD 13.6%, SR 4.07, P30=1.7%)`** · **`UPG_QUAD 30/25/30/15` `$28,280 (846%, DD 11.4%, SR 4.36, P30=0.2%, boot P(SR)=98.2%)`** · **`485` exec trades (`0.89/d`, `~323/yr`)**. All locked gainers & `stateMachine.js` untouched.

- **Clean `§97` Crack Audit, `BTCUSDT` Fix, `dRet24` Law, Causal Online ML & `6Y` Torture (`phase172–176`, [CRACK_REGISTER.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CRACK_REGISTER.md)):**
  - **CRITICAL `C-01` caught:** `BTCUSDT` was silently dropped in `phase163–171` (`isExcludedResMomSymbol` + no `metrics/BTCUSDT.json`)! Fixing it on `472c 6Y (2021–26)` **killed `L7_BTC_CALM` (`$1,144, SR 0.23, EX10C PF 0.77`)** and proved **`L7_ALL` (`$3,494, 5/6 yrs green, 22:-12%`) & `L7_BTC_CRASH` (`22:-3%`)** win *because* of systemic BTC crashes! Killed `6Y L3_RAW` (`$121, 5/6 yrs red`).
  - **Caught `C-02/C-05` MTM/shared-wallet:** old `15% 3x` daily-blend (`DD 15.9%/P30=2.4%`) was really **`DDw 45.7%/P30=95.2%`**! Safe sizing = `8%–10% 2x`. Caught `C-13` `phase175` raw-list `EX10C` shortcut (`S3_ALL` real = `$1,127, PF 1.18`).
  - **Survived:** `C-03` `fl>entryTs` (`-0.10%/tr`); `C-04` `LAG_BOTH` (`UNI_dR0 $4,088, SRm 3.31`; `PD` failed `k+2` `PF 1.14`); `C-08` **`18M 1m` parity** (`S1 145/145`, `UNI 186/186`, `S3 43/43`, `0` flips, `Δ=-0.04%..-0.06%`).
  - **NEW #1 LAW `dRet24 < 0` (`ρ=-0.306`, blind `2022–24 t=4.03`, plateau `<+4..<-5`):** `UNI_dR0` **`n=116, WR 54.3%, PF 2.78, +8.88%, $4,807, DDw 13.6%, SRm 3.72, DSR500=97%, EX-10C $1,410/PF 1.62`**. Low-cap surge confirmed (`qv14<$15M PF 2.97`, `vr>=6x +10.62%`). `Limit -1%` lifted `avg` `+10.01%→+10.79%`.
  - **Causal Online ML Brain (`exitTs<t`):** `$125 (PF 0.87)` broad pool → **`$2,419, n=275 (0.51/d), PF 1.46, SR 1.77, EX10C PF 1.26/WR 54%, 4/4 Qs green`**.
  - **FINAL `SHARED UNI_dR0+S3_ALL (8% 2x)` (single wallet, hourly MTM, `LAG1 OI`):** **`n=229 (0.42/d), WR 57.2%, PF 2.42, $12,323 (443%), DDw 19.4%, SRm 3.76, DSR500=98%, EX-10C $3,210/PF 1.79/SRm 2.31, P30=0.0%`**. Torture (`+0.35% chase, 5%SL, .60%RT`): **`$8,794, SRm 3.27, DSR500=88%, EX-10C $2,405`**. With `PD` `WATCH`: `$20,081 (0.81/d, SRm 4.23, DSR500=100%)`. All locked gainers & `stateMachine.js` untouched.

- **Clean `§98` Live Fleet Autopsy (`C-17/C-18`), `PD 1m` Parity, `S3_fl25` & `CORE25` Final Torture (`phase177–178`):**
  - **Live fleet (`n=535+`, `~2.5d`):** `GATE +94.6% (PF 2.45)` + `BINANCE +86.0% (PF 1.90)` vs **`MEXC -321.9% (PF 0.54, 61% of trades)`**; `Wallet A` `obiPct!==0 +58.0%` vs `obiPct===0 -24.4%`; `STRONG_LONG` crushed live (`A: PF 1.73`, `B/C/D/E: PF 3.57`). **Caught `mexc.js:392` fake `retailLongRatioPct`, `GPROSTOCKUSDT` TradFi leak, `paperLogger.js:107` zero-slip SL, and `SCAN_LIMIT=18`!**
  - **Closed `C-14/C-15`:** `PD 1m` parity **`215/215` (`0` flips)**! `S3_fl25`: `WR 64.3%, PF 2.59, $2,620, EX-10C $1,139/PF 1.28`. **Bootstrap killed `ML4` in core (`P(SR)=3.3%`)** & `ML_CLOSE` (`0` cuts). Keep `M5` on `UNI_dR0` only!
  - **FINAL `CORE25` (`UNI_dR0 + S3_fl25`, `8% 2x`, MTM, `LAG1 OI`, `DSR500=100%`):** **`$13,487 (477%, WR 60.9%, PF 2.91, DDw 16.7%, SRm 4.01, EX-10C $3,404/PF 2.11, TORT $10,062, EX-RIVER $10,879)`**.
  - **FINAL `CORE25 + PD_dR<0` (`8% 2x`, `DSR500=100%`):** **`n=301 (0.55/d), $15,792 (541%, WR 58.5%, PF 2.48, DDw 19.2%, SRm 4.23, EX-10C $3,463/PF 1.83, TORT $10,080, DOUBLE-LAG $12,022, P30=0.0%)`**. `10% 2x`: **`$29,978 (887%, DDw 23.5%, P30=0.1%)`**. All locked gainers & `stateMachine.js` untouched.

- **Clean `§99` Isolated Wallet A-Dev `CORE25 (#30–#34)` Live Shadow Deployed + Bug Audit (`C-19`):**
  - Built [shadowCore25.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowCore25.js) (`data/paper_trades_core25.json`, `/api/paper/core25`, `5m` background loop) + [shadowCore25.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowCore25.test.js) (**`npm test` `161/161` PASS, `833 ms`**).
  - **Bugs caught & fixed during audit (`C-19`):** `pendingLimits` exact-4h expiry boundary (`>= → >`), `candidates` filter missing flat negative-funding coins for `ML4_OBSERVER`, `S3_fl25` requiring `rt0Pct > 0`. Also flagged `6` harmless orphaned `data/paper_trades*.tmp.*` files and legacy `Wallet A–E` missing `isExcludedResMomSymbol` (untouched!).
  - **Live smoke test:** `162` clean Binance USDT-M perps, **`173` TradFi/stables blocked**, `0` errors, **`BTCUSDT` `+0.38%` loaded separately**, `ML4_OBSERVER` already opened `3` live real-data trades (`BARDUSDT`, `MEMEUSDT`, `HOLOUSDT`).
  - **Zero edits** to any locked gainer (`#27–#29`, `Wallet A-Lab #1–#26`, `P1/V5`, `U1`, `Q-10K`), `stateMachine.js`, or frozen `Wallet A` (`server.js` received only 9 isolated hook lines).

- **Clean `§100` Winner/Loser Autopsy & `CORE25 V2` Deployed (`phase179–181`, `6Y` Proven!):**
  - **Hold-time crack exposed:** `UNI_dR0` (`1/62` winners dipped `<-15%`), `S3_fl25` (`89%` hit `TIME 48h`, peaked `72h +15.1%`), `PD_dR<0` (`0/60` dipped `<-15%`; **`5Y` blind `2022–24`: `1d +2.54% → 2d +3.08% → 3d +3.57% → 4d +4.90%`, `65.4% WR, t=2.37`!**).
  - **`6Y 472c` proof (`phase181`):** **`S3_fl25 72h` DOUBLED wealth `$3,387 → $6,631` (`PF 1.44→1.61, SR 0.68→0.91, EX10C $1,644→$2,737`)**! Rejected `btc24<=-2%` (`$6,631→$5,473`).
  - **Killed:** `UNI BE@+15%` (`P(SR)=2.5%`), `UNI 72h NO-TP` (`DDw 34.3%`), `UNI TP50`, `PD 48h/72h`.
  - **PROMOTED `V2f`: `UNI(SL16/48h/TP35+M5) + S3_fl25(72h) + PD_dR<0(36h/SL12/TP25)` (`8% 2x`):** **`$19,463 (+$3,530!), DDw 19.1%, SRm 4.28, DSR500=100%, EX-10C $4,251/PF 1.89, TORT $10,933/SRm 3.44`** — deployed live in `#30–#33`. All locked gainers & `stateMachine.js` untouched.


- **Clean `§101` Burial Destruction Suite (`phase182–183`), `C-20..C-24` Caught & `S3_fl35 (0.65×)` Hardened Live:**
  - **Honest baseline correction (`C-22`):** `phase180` (`k=336` `14d` warmup) hid `43` early-listing trades (`UNI -1.9%, PD -4.3%, S3 +4.2%`). True `k=48` `V2 BASE` (`18M`, `8% 2x`): **`$15,494 (n=324, WR 55.9%, PF 2.12, DDw 20.4%, SRm 3.84)`**.
  - **`phase182` survived:** `518/518` exact `1m` parity (`0` flips), `RT` break-even `~6%`, `SL` break-even `~30%`, `k+12h $4,933/PF 1.60`, `27/27` `UNI` plateau, `EX-TOP-10 coins $3,391/PF 1.64`, `EX-TOP-20 trades $3,877/PF 1.55`, `16/18` green months, random null `p=0.0033`, `$5M` capacity. **Killed `3x`:** `10% 3x -45%` simultaneous gap hit **`-$3,423`**.
  - **`phase183` `6Y 472c` buried solo `S3_fl25` (`C-20`):** `DDw 56.1%, 991d` underwater, `DSR500=23.3%`, `LUNA -4.15%`, `FTX -4.59%`, dies at `RT>=4%`/`SL>=25%`/`EX-30C`. Permutation nulls (`1,000` draws): `UNI rt0<=40` **`p=0.0010`**, `S3 fl>=25` **`p=0.0010`** (`+12.10%` vs `-0.64%`), `UNI dRet24<0` **`p=0.0270`**, crash-day null **`p=0.0020`** — while **`C-21` `PD dRet24<0` only hit `p=0.0819`** (hedge-only!).
  - **Live `#30–#34` fixes & hardening (`162/162` PASS):** Upgraded **`S3_fl35 (0.65×)`** (`18M DDw 20.4%→13.2%, SRm 3.81→4.24, -45%:$464→$715`; `6Y` solo `5%2x mc6`: `PF 1.81, DDw 31.5%, SRm 1.09, 22:-3%`), fixed **`C-23`** (`candidates` priority buckets so crashes never truncate `S3/PD/UNI`) & **`C-24`** (`realizedFundingUsd` synced on `1m` closes), logged `bars1hLoaded`/`age14d` (`limit=340`). Zero edits to locked gainers or `stateMachine.js`.


- **Clean `§102` `46`-Feature Autopsy, `C-25` Catch, **`S3_WF`** Breakthrough & `CORE25 V3c` Live (`phase184–186`):**
  - **Win leaks:** `UNI 49%`, `S3 67%`, `PD 45%` of losers were `>=+5%` green first; `LOCK/PARTIAL/TRAIL` fake-WR exits **destroyed PnL** (`P(SR) 0.1%–2.7%`). Killed `N3–N9` (`N6 -2.30%`, `N9 -0.39%`, `N4 -0.17%`). Rejected `PD fng<45` (`5Y` blind `31.6% vs 48.3%`).
  - **MASSIVE `C-25` catch:** Adding `223` unseen `2025–2026` listings (`472c → 695c`) **broke old `S3_fl35 lW>=0.35`** (`UNSEEN_224: WR 41.5%, PF 0.91, $785, SRm -0.13`!).
  - **`S3_WF` (`fl>=35, chg24<=-20, green, NO-HAMMER, chg4<=-4%, btc4<=-1%, 72h`):** **`6Y 695c WR 60.6%, PF 1.92, $5,174 (2.01×), SRm 1.18, DSR 43%, EX10 $2,497, UNSEEN_224 PF 1.59, 27/27 plateau green, 1m parity 213/213 (0 flips), RT=4% $1,625!`**
  - **`CORE25 V3c` LIVE (`UNI_dR0+DC12 [P=97.3%] + S3_WF*.65 + PD_dR<0[greenBr>=25%]`):** **`18M k=48 n=240, WR 59.2%, PF 2.95, $15,356, DDw 12.9%, SRm 4.89, EX10 $3,454, -45%:$838, boot P(SR)=97.0% vs V2`**! (`V3e +dOi4>0&dRet1<0`: `WR 62.4%, PF 3.60, SRm 5.24` → `WATCH` in `autopsy`). Zero edits to locked gainers or `stateMachine.js`.


- **Clean `§103` Outside-the-Box `6Y 695c` & `18M` Micro Lab (`phase187–189`, `C-26..C-28`):**
  - **Resolved `C-26`:** `PD_BLIND_2d_all` confirmed **`n=52, WR 65.4%, +3.08%, t=2.18`** (`fng>=45 +3.86%, t=2.80`; `VIX<22 +3.60%, t=2.49`).
  - **Orthogonality (`18M` daily MTM):** `ρ(UNI,S3_WF)=-0.014`, `ρ(UNI,PD)=-0.055`, `ρ(S3_WF,PD)=-0.031`.
  - **Killed (`NO MERCY`):** `N15` pre-settlement neg-funding (lost BOTH ways: `L t=-14.72`, `S t=-6.92`), `N13` BTC lead-lag (BOTH ways), `N14`, `N16`, `N17`, `N18` (`2020–22 +4.57% → 2023–26 -1.23%`), `N19`, `N20`, `15m` micro filters, `SL` cooldowns, `DVOL`/`relVol`/`bodyPct`/`distFundH`.
  - **Caught & shipped live (`#30–#34`):** **`C-27`** (`60`-shuffle `S3_WF MED $3,768 / P10 $3,303` vs `A→Z $5,188` → deterministic **`qv24Usd` desc** for `S3_WF`, **`frBps` asc** for `UNI`/`PD`); **`C-28`** (`VIX<20–22` `PF 2.44–2.89`, split `21–23 -3.45%` vs `24–26 +12.55%` → **`VIX>=22` half-scales `S3_WF` `0.5×`**, live `FRED` CSV fail-open). Zero edits to locked gainers or `stateMachine.js`.


- **Clean `§104` Rough-Diamond Re-Audit, Universal `dRet24 < 0` Law & `C-29..C-31` (`phase190–193`):**
  - **No Premature Kills rule saved in [AGENTS.md](file:///Users/tenebrisx/Downloads/token-scanner/AGENTS.md).** Re-audited rough diamonds + `92,754`-row `2D` cube (`phase190`), tortured `N2_PANIC_SQZ` (`phase191`), `6Y 695c` + `18M` + `5Y` blind `M5Y` destruction (`phase192–193`).
  - **`N2_PANIC_SQZ` / `N2_PROXY`:** `18M` passed `27/27` plateau, `41/41` `1m` parity, `TORT 3/3`; **HOWEVER `6Y 695c` `N2_PROXY` solo failed portfolio gates** (`n=734, PF 1.07, $1,183, DDw 33.8%, EX-10C $682, UNSEEN $884, DSR500=0.7%, ρ=0.405` w/ `S3_WF, P(SR)=0.5%`; `1m` parity `265/265`; `fr<=-8 -1.43%`). `rt0<=45` inside `N2` was pure noise (`p=0.4825`, `n=0` in `M5Y`). Inverted `RD5` `LONG` failed (`PF5_L +0.21%, PF10_L +1.11%, PARA_L -0.67%`).
  - **Universal `dRet24 < 0` breakthrough (no `rt0<=45`):** `N2_dR0` jumped `18M WR 65.5%→72.4%, +5.55%→+7.16% (t=6.80, Welch t=2.55, perm p=0.0859, EX-10C +6.50%)`, **blind `2022–24 M5Y` `WR 84.6% / +7.49% (t=3.82, n=26)`** (`ch15+fl20+dRetW<0`: `n=107, WR 85.0%, +5.51%, t=6.04`). **NOT promoted live** — slot cannibalization inside `#31` (`P(SR)=34.4%, EX-10C $3,153→$2,576`) → **`WATCH`**.
  - **`C-29` (`S3_WF` `lW` plateau) & `C-30` (live fix):** Clarified `NO-HAMMER` = `lW>=0` (live `shadowCore25.js` exact!). `lW<0.40` hit `6Y 695c PF 2.13, $4,527, DDw 21.9%, SRm 1.46, 6/6 yrs green, P(SR)=89%`, yet event-level `lW>=0.35` (`+7.2%`) beat `lW<0.35` (`+3.7%, t=-3.98`) & `18M P(SR)=27.8%` → **`WATCH` + `lowerWickRatio` logged in `autopsy`**. Fixed **`C-30`** (`useDeadCut12`/`deadCutChecked` preserved on 1m-wick `#33` fills). Zero edits to locked gainers or `stateMachine.js`.


- **Clean `§105` `STRONG_SHORT V2` Lab & CRITICAL `C-32` `metrics_5y_weekly` Timestamp Audit (`phase194–195b`):**
  - **Also launched isolated `#35–#37` (`shadowVanillaMl.js`, `167/167` PASS)** + unlocked `paperLogger.js` (`Wallet A (Control)`) with explicit user approval for the **4-layer active ML Monitor & Close-Writer** (`src/engine/walletAMlMonitor.js`, `169/169` PASS, cold-started on `70` live trades, `#35` stays blind control!).
  - **`STRONG_SHORT V2` (`phase194`, `18M` + `92,945` `2D` `SHORT` cube + `6Y 695c`):** Base dump-chase `8h BE` = **`-0.59% (PF 0.65, t=-28.95, 0/3)`** (inverted `LONG` also `-0.45%`); full V2 (`fr>=1, sl<=12%, noShortCover, gr>=25, dOi>=8, rt>=60, dRet<0`) still `-0.71%` (`36h`) / `-0.10%` (`72h`); `DIST_S` (`z>=1`) `-0.43%` (`18M`) / `-1.26%` (`6Y`); **`0` `2D` `SHORT` cube corners cleared `3/3`**; **`12/12` `6Y` OHLC+funding short proxies lost (`-0.57%..-1.40%`)** — OI + retail crowding is mandatory for any altcoin short!
  - **CRITICAL `C-32` catch (`phase195–195b`):** `metrics_5y_weekly` stores the **full-day mean** of `dStr` (`00:00Z..23:55Z`). Entering at `tDayStart + 24h` (strictly causal!) reversed `N2_dR0` blind `M5Y` (`84.6% +7.49%` → **`35.3% -7.66%, n=17`**, `fr<=-2: -3.45%, n=6`, though `dRetW<0` still beat `>=0` `-13.74% / -14.65%`!) AND **CONFIRMED `PD_W` (`7d` drop `<=-5%`, `dOiW>=8%`, `rt0>=60%`, `dRetW<0`, `7d avg fr>=+1bp`) blind `2022–24` with real `1h` `SL12/TP25 36h` + `2%` slip + funding:** **`n=50 WR 68.0% +4.45% (t=3.53)` → with `greenBr>=25%`: `n=38 WR 73.7% +6.09% (t=4.30)`!** *(Live `PD_24` flipped `-1.14% → +1.88%` w/ `gr>=25%`.)*

---

## §106 — `STRONG_SHORT` Structural Autopsy, `FAIL_HI`, `PD_W` vs `PD_24`, & `LH1e` (`phase196–199b`)

> *Working lab notes — NOT a bible. Standard cost model across `phase196–203`: `0.40%` RT fee + `2.0%` SL overshoot + exact realized funding, `k=48` honest warmup, `SL` checked before `TP`. `H225 / H126 / H226` = 3 half-years.*

- **`phase196` — 6 Structural Short Architectures (`18M`, `185c`, `36h`, high count, `task-9396`):**
  - Breakdown chasing died unconditionally: `A1_BRK_LO72` (`n=9,540, WR 45.5%, PF 0.83, -0.50%, t=-6.30 [0/3]`); adding `dOi24>=5 + fr>=0` (`A3`) got worse (`-1.03%, t=-3.43 [0/3]`).
  - Literal `stateMachine.js:166` `SHORT_COVERING` bug vs fixed `OI_BUILDING_DN`: `BUG_SHORT_COVERING` (`n=16,708, WR 50.7%, PF 0.82, -0.65%, t=-9.38 [0/3]`) vs `FIX_OI_BUILDING_DN` (`n=16,834, WR 50.1%, PF 0.87, -0.47%, t=-6.76 [0/3]`). Fixing the label alone still loses `-0.47%`.
  - Crowd unwind (`C3: +dOi>=3 + ch24<=0, n=3,279`): `SL12` **`-0.27% (PF 0.91)`**, `SL8/TP10` `-0.38%`, `SL12/TP8` `-0.27%`, `72h SL15/TP30` `-0.27%`, vs `NO-SL 36h` **`+0.01% (PF 1.00, t=0.06 [2/3])`** — tight stops chop out alts.
  - Pump-7d stall (`F1`): `-1.30% (t=-9.71 [0/3])`; `+fr>=2` (`F2`): **`-2.24% (t=-5.21 [0/3])`** (shorting strong trends gets squeezed).
  - **Only curve drifting upward with time:** `B1_FAIL_HI72` (`n=7,265`): `1h:-0.39% → 12h:-0.34% → 24h:-0.16% → 36h:-0.08% → 48h:+0.03% → 72h:+0.12%` (every other architecture bled flat or down through `72h`).
- **`phase197` — `FAIL_HI` Stops, Maker Limits, Top-Picking vs Downtrend, & `PD_W` vs `PD_24` (`18M`, `185c`, `1,113,067` bars, `task-9418`):**
  - Tight wick stops wrecked `FAIL_HI72`: `WICK+1.5%` **`-1.23% (SL 55%, t=-11.27)`**, `WICK+3.0%` **`-1.04% (SL 48%, t=-8.90)`**.
  - Maker limits adverse-selected: `LIM1%` (`fill 68%, f20`): **`-0.74%`** (`f40: -0.94%`), `LIM1.5%` (`fill 56%`): **`-0.78%`**, `LIM_W50` (`SL20`): `-0.62%` (vs taker `72h SL20 -0.47%`).
  - **Huge structural discovery:** `FHI72 + ch7d >= +10%` (shorting weekly winners) **`-1.30% (SL 21%, t=-4.54)`** vs `FHI72 + ch7d <= 0%` (lower-high in downtrend) **`+0.37% (WR 58.0%, PF 1.09, SL 10%, [3/3])`**.
  - `PD_W` vs `PD_24` (`18M` real `1h` OI/retail, `C-32` follow-up — **`EX-10C` coin-concentration warning**):
    - `P2_PD24 + gr>=25` (`n=112`): `36h SL12 +0.54% (PF 1.10)` → **`ex10c: -3.94% (n=69, WR 39.1%, t=-3.04 [0/3])`**.
    - `P2_PDW + gr>=25` (`n=163`): `72h NO-SL +3.45% (WR 62.6%, PF 1.84, t=2.59 [1/3])` / `72h SL20 +1.27% (PF 1.21 [2/3])` → **`ex10c: -3.39% (n=73)`** (`INV_PDW_LONG`: `-2.44%`, losing both ways under coin removal). **Status: `WATCH` (sparse `32–34c`, dominated by `LAB/AKE/COLLECT/FARTCOIN/EVAA/RIVER/ESPORTS/SIREN`).**
- **`phase198` — Downtrend Lower-High Family (`LH1–LH6`, `18M`, `185c`, `task-9427`):**
  - **`LH1e_FHI72 + ch7<=0 + ch14<=0 (72h SL20)`**: **`n=1,370 (162c), WR 59.2%, PF 1.28, avg +0.93%, cEq +0.99%, tW=0.75 [3/3], SL 8%, exTop10 +0.49%, trim±10c +0.96%`** (`H225:+0.6%, H126:+0.3%, H226:+2.2%`). Inverted `LH1_INV_LONG`: **`-1.79% (PF 0.65, tW=-2.40 [0/3])`** (`+2.36%..+2.72%/tr` directional spread).
  - `LH2_REJ_SMA168` (`120h SL25`): `n=6,154, WR 55.4%, PF 1.09, +0.39%, exTop10 +0.03% [3/3]`. `LH4_DCAT` (`72h SL20`): `+0.01% (PF 1.00)` (`NOSL: +0.58%, exTop10 +0.29%`).
  - `PDW_gr25_7dCD (72h SL20)`: `n=73 (32c), WR 53.4%, PF 1.00, -0.00%, SL 32%, exTop10 -4.59%` — confirmed `WATCH`, NOT a core sleeve.
- **`phase199` & `phase199b` — `18M` Portfolios, `BTC24>0` Condition, & Streaming `1m` Parity (`task-9450/9459`):**
  - `phase199` hit **OOM (`exit 134`)** in Part 3 because an unbounded `m1Cache` retained every `1m` chunk in RAM → fixed in `phase199b` by streaming one `(sym, ym)` chunk at a time.
  - Conditional bug check: `SC_DOWNTREND` (`n=8,365`): **`-0.56% (tW=-2.77)`**; `SC_UPTREND` (`n=9,379`): **`-0.84% (tW=-2.22)`** — `SHORT_COVERING` loses in both trends (structural bug confirmed).
  - `18M` slot-capped `$1,000` MTM (`20s 1x`, `k=48`):
    - `CTRL_DT_b>0`: `$642 (PF 0.96, DDw 61.9%)` · `LH4+BTC24>0`: `$670 (TORT $370)` · `SS_RW14_b>0`: `$799 (TORT $479)`.
    - **`LH1e (all)`**: `$1,494 (WR 59.9%, PF 1.26, DDw 24.8%, SRm 1.08, Mo 13/18, EX10 $1,151, TORT $1,209, 1m 924/924 Δ=+0.02% 0 flips)`.
    - **`LH1e + BTC24>0`**: **`$1,617 (WR 61.2%, PF 1.49, DDw 21.4%, SRm 1.53, P0 97%, Mo 13/18, EX10 $1,283, TORT $1,419, 1m 683/683 Δ=+0.02% 0 flips)`**. Broad plateau: `BTC>-1: $1,821 | >0: $1,617 | >+1: $1,292 | >+2: $1,193`. Non-competing `80/20 #31 + LH1e+BTC>0`: `SRm 4.34 → 4.52, ρ=-0.008, P>31=93.8%` (`70/30: SRm 4.59`).
  - **Key lesson:** `18M` (`H2 2025–H2 2026`) was mostly bear/chop — stopping here would have shipped a bull-market bomb (`phase200`).

---

## §107 — `6Y 695c` Reality Check & The "Market Weather" Switch (`phase200–201`)

- **`phase200` — Always-On `LH1e + BTC24>0` Died on `6Y 695c` (`684c`, `223` unseen, `task-9523`):**
  - **Retracts always-on `LH1e` hype from `§106`:** `$1,000` (`20s 1x`, `qv24↓`) → **`$565 (n=3,256, WR 53.0%, PF 0.94, DD 70.8%, SRm -0.19, P0 33%, EX10 $430, UN $872)`** · `TORT (k+2, 5%SL, .60%RT)`: **`$199 (DD 81.4%, SRm -1.40)`**. Yearly: `21:-1.3% | 22:+0.3% | 23:-1.2% | 24:-0.6% | 25:+0.8% | 26:+0.8%`.
  - **Why kept on `WATCH` instead of `KILLED`:** `LH1e_b>0` (`-0.29%/tr`) still **crushed** `INV_LONG` (`-0.90%, tW=-4.72`) by **`+0.61%/tr`**, and **`FHI96_dt14_b>0`** (`96h` failed-high breakdown in `14d` downtrend while `BTC24>0`) hit event-level **`+0.09% (PF 1.03, WR 54.5%, n=3,883)`** — pointing to a regime-gated rough diamond.
  - Controls bled even worse: `0_UNCOND_SHORT $182`, `0_DT14_ONLY $193`, `0_DT14_b>0 $197`, `TOP_FHI72_ch7>=10 $181` (`-1.55%/tr`).
- **`phase201` — Classic Market Weather Switch (`6Y 695c`, `2021–23 vs 2024–26`, `task-9534`):**
  - **What it proved:** *Don't short altcoins in bull weather.* On **`FHI96_dt14_b>0` (`72h SL25/TP20`, `n=3,883`)**:
    - `BTC < SMA50d`: **`+0.86% (WR 57.3%, PF 1.27 | 21–23:+1.30%, 24–26:+0.36%)`** vs `BTC >= SMA50d (BULL)`: **`-0.65% (PF 0.83 | 21–23:-2.10%, 24–26:+0.31%, UN:-2.8%)`**.
    - `BTC < SMA50d & ALT_BEAR >= 60%`: **`+1.15% (WR 58.3%, PF 1.39 | 21–23:+1.93%, 24–26:+0.42%)`** → `$1,000` portfolio (`20s 1x`): **`$1,302 (n=1,159, WR 57.1%, PF 1.16, DD 34.3%, SRm 0.35, 4/6y, EX10 $1,121, EX20 $1,011, ex22 $1,037, UN $967, TORT $976)`** · `80/20 S3_WF + FHI96_BEAR`: `SRm 1.07 → 1.12 (ρ=-0.043, P>S3=77.1%)`.
    - `VIX >= 20` **flipped bad** (`-0.48%, 21–23:+0.64% vs 24–26:-2.40%`).
    - Controls **still died** inside `BTC < SMA50d`: `0_RAND $191`, `BASE_BRK $198`, `DT14 $496` — both the weather gate *and* `FHI96` structure are load-bearing.

---

## §108 — "Beast" Macro/Flow Discovery, `1m` Parity, & `#38–#40` Live Build (`phase202–203`)

- **Approved roadmap:** [beast_indicator_system_roadmap.md](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/beast_indicator_system_roadmap.md).
- **`phase202` — Top-10 Hourly Flow (`l10`), `18M FHI96 1m` Parity, & Simpson's Macro Check (`task-9564`):**
  - **Part A (`l10` Top-10 majors `2021–26`, `0.20% RT + 2% SL + funding`):** **0/20 hypotheses profitable** (`GHOST_LONG -0.30%`, `GHOST_SHORT -0.48%..-0.60%`, `SPOTACC_LONG -0.29%..-0.46%`, `SPOTACC_SHORT -0.75%`, `PREM<=-10 S -1.12%`, `PREM>=+10 S -1.61%..-2.11%`, `SYNC_BUY/SELL -0.14%..-0.82%`). Parked as `RAW_MISS / WATCH` (no altcoin `l10` history beyond Top-10).
  - **Part B (`18M` exact `1m` parity on `FHI96_BEAR`):** **`349/349` exact match, `0` SL flips (`nonSL→SL=0, SL→nonSL=0`), `avg1h=+2.59%, avg1m=+2.59%, Δ=0.00%`.** Also `Stables30d <= +2%`: `n=464, WR 69.0%, +2.57% [3/3]` vs `> +2%`: `n=190, WR 48.4%, -0.74% [0/3]`.
  - **Part C (`6Y 695c` Simpson's paradox test, `2021–23 vs 2024–26`):**
    - **Simpson's-SAFE on `FHI96` (`n=3,885`):** **`Stables30d <= +2%`** (`+0.98% | 21–23:+0.91%, 24–26:+1.04%`, `<=0%: +1.50% | +1.34%/+1.98%`) vs `> +2%` (`-0.82% | -1.29%/-0.47%`); **`DVOL 5d Δ > +3`** (**`-1.78% | -1.43%/-2.18%`**) vs `<= 0` (`+0.28% | +0.28%/+0.28%`).
    - **Rejected (flipped sign across eras):** `DXY20d`, `VIX>=20`, raw `DVOL` level (`>=60 / <60`), and `10Y` on `FHI96` — telemetry-only.
    - **Simpson's-SAFE on `S3_WF` (`n=2,022`):** **`10Y 20d Δ <= 0`**: **`WR 78.3%, +11.20% | 21–23:+5.40%, 24–26:+18.23%`** vs `> +0.10` (`-3.43% | -6.94%/+0.47%`).
- **`phase203` — `6Y 695c` Portfolio Verification of `Stables30d`, `DVOL5d`, & `S3_WF 10Y` (`task-9578`):**
  - **`#39 FHI96 | St<=2 & DVOL5d<=3` (`20s 1x`):** `n=1,062, WR 62.3%, PF 1.51, $1,995, DD 19.3%, SRm 0.86, DSR 15%, P0 98% [4/6y], EX10 $1,808, EX20 $1,631, ex22 $1,474, UN $982(78)` · `TORT (k+2, 5%SL, .60%RT)`: **`$1,735 (PF 1.39, DD 20.7%, SRm 0.93, P0 99%)`**.
  - **`#38 FHI96 | Bear (BTC<50d & ALT>=60%) + St<=2 + DVOL5d<=3` (`20s 1x`):** **`n=512, WR 67.6%, PF 1.95, $1,696, DD 12.1%, SRm 0.88, DSR 14%, P0 99% [4/6y], EX10 $1,565, EX20 $1,465, ex22 $1,272, UN $1,005(39)`** · **`TORT`: `$1,582 (PF 1.77, DD 8.2%, SRm 1.22, DSR 46%, P0 100%)`**. Automatically sat out `2021` (`0` trades). `<=0%` plateau: `PF 2.27, DD 10.5%, TORT DD 5.7%, DSR 51%`.
  - **Non-competing `S3_WF` blends (`6Y`):** `80/20 S3_WF + #38`: **`SRm 0.94 → 1.02, ρ=-0.020, P>S3=99.3%`** (`70/30: SRm 1.07, P=98.2%`); `70/30 S3_WF + #39`: **`SRm 0.94 → 1.11, ρ=-0.016, P>S3=97.7%`**.
  - **`S3_WF | 10Y20d > +0.10 half-size` (`6Y 695c`):** `$3,783 → $3,924, DD 44.4% → 41.3%, SRm 0.94 → 1.09, DSR 21% → 33%, EX10 $2,016 → $2,251, EX20 $1,187 → $1,482, UN $1,145 → $1,182`. (Hard-skip `<=+0.10` gave `6/6y` green `$3,558`, `EX10 $1,953` — half-size dominated.)
- **Live isolated build wired (`176/176` tests PASS, `0` locked files edited):**
  - [contextEngine.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/contextEngine.js) (`Market Weather`, multi-day context, overcrowding score `0–100`, data-quality check flagging `MEXC` zeros, `loadMacroSnapshot` w/ 6h TTL).
  - [shadowBeast.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowBeast.js) (`#38 FHI96_BEAR_WEATHER`, `#39 FHI96_MACRO_LIQ`, `#40 BEAST_UNIFIED 80/20`).
  - Dashboard UI: **`Market weather`** banner + **`Show diary`**, **`ML brain activity`** box on `Wallet A (Control)` (duplicate `#mlActivityCard` ID fixed `C-35`), plain-English ML lines, and **clickable modal for all `40` Wallet A-Lab rows**.

---

## §109 — Beast Tests on Our Most Profitable Machines: `#31 CORE25 V3.1`, `#27`, `#28`, & `#29` (`phase204–206`)

- **`phase204` — `#31 CORE25 V3.1` (`18M`, `8% 2x`, `185c`, `task-9641`, `821s` — ran alongside `phase205`):**
  - Per-sleeve splits:
    - **`UNI` (`n=226, +7.48%`):** `10Y20d <= +0.10`: `n=161, WR 54.7%, +9.81%` vs `> +0.10`: **`n=65, WR 35.4%, +1.70%`** *(strong `18M` lead — NOT yet tested as a standalone half-size rule)*; `Stables30d`/`DVOL5d` near-flat.
    - **`S3` (`n=173, +16.06%`):** `10Y20d <= +0.10`: `n=165, WR 87.3%, +16.52%` vs `> +0.10`: `n=8, WR 75.0%, +6.55%` (tiny `n=8`).
    - **`PD` (`n=90, +4.37%`):** `DVOL5d <= +3`: `n=82, WR 63.4%, +4.90%` vs `> +3`: `n=8, WR 50.0%, -1.05%` (tiny `n=8`).
  - **Direct filtering hurt `#31` → leave `#31` untouched:** Base `$10,544 (SRm 4.34, EX10 $1,808)` vs `+S3 10Y half` `$10,309 (SRm 4.32, P=29.3%)`, `+PD St<=2 & DV<=3` `$10,140 (SRm 4.22, P=20.1%)`, `+ALL Beast` `$9,914 (SRm 4.20, P=17.4%; TORT $5,464 → $4,849)`.
  - **Non-competing blends beat `#31` (`18M`):** `#38` solo `n=185, WR 70.3%, PF 2.30, $1,267, DD 9.2%, SRm 1.48, EX10 $1,175`; `#39` solo `n=328, WR 67.4%, PF 1.77, $1,350, DD 15.4%, SRm 1.42, EX10 $1,237`. **`85/15 #31+#38`**: **`SRm 4.41 (ρ=+0.016, P>31=96.5%, DDd 10.2%)`**; **`85/15 #31+#39`**: **`SRm 4.44 (ρ=-0.039, P>31=96.7%, DDd 9.8%)`**; **`70/30 #31+#39`**: **`SRm 4.54 (DDd 7.7%, P=94.3%)`**.
- **`phase205` (canceled mid-run by restart, `task-9642`) → superseded by `phase206` (`686c`, `5.9Y`, `6,480` 8h epochs, `164.5s` solo w/ integer day memoization, `task-9702`):**
  - **Speed lesson:** Never run two heavy `6Y`/`18M` scripts in parallel, and replace inner-loop `new Date().toISOString()` calls with integer day buckets (`5×` speedup: `698s` load → `67.6s` load, `164.5s` total).
  - **Exact `#27–#29` baselines reproduced (`maxExp = 1.0000x, leakD = 0`):**
    - `#27 M10 q=.10`: **`N7 $3,818,451 (173%, DD 18.0%, SR 3.35, Cal 9.61)`** · **`W3 $6,725,660 (200%, DD 19.5%, SR 3.60)`**.
    - `UNION-A q=.08`: **`N7 $6,518,998 (199%, DD 22.2%, SR 3.35, Cal 8.95)`** · **`W3 $11,382,418 (228%, DD 23.5%, SR 3.60)`**.
    - **`#28 A20+q=.10`:** **`N7 $5,550,101 (191%, DD 18.6%, SR 3.71, Cal 10.28)`** · **`W3 $9,211,440 (217%, DD 20.1%, SR 3.94)`** · **`QUAD $1,769,782 (140%, DD 21.9%, SR 3.04, 22:+5%)`**.
    - **`#29 A20+q=.08`:** **`N7 $9,048,114 (216%, DD 22.5%, SR 3.71, Cal 9.60)`** · **`W3 $14,893,482 (244%, DD 23.7%, SR 3.93)`** · **`QUAD $2,849,439 (160%, DD 26.0%, SR 3.09, 22:-2%)`**.
  - **Direct Beast scaling inside `#27/#28/#29` — keep existing `Stables30d < 0 = 0.75×`, leave rest untouched:**
    - **Removing `Stables30d < 0`** blew up DD & got crushed (`#27: SR 3.35→3.27, DD 18.0%→23.0%, P=7.2%`; **`#28: SR 3.71→3.63, DD 18.6%→23.2%, P=4.0%`**).
    - Tightening `Stables30d<0 → 0.50×`: `#28 $4.38M, DD 16.2%, SR 3.74, P=70.7%` (`WATCH`, under `95%`).
    - `DVOL5d>+3 → 0.75×`: `#27 $3.10M, SR 3.33, P=30.6%`; `#28 $4.60M, SR 3.71, P=42.4%` (market-neutral carry *profits* from vol spreads).
    - `BTC<50d → 0.75×`: `#27 $2.00M, P=23.8%`; `#28 $3.09M, P=32.5%` (hurt).
    - `ALT_BEAR>=60% → 0.75×`: `#28 $3.11M, SR 3.73, P=60.0%` (`-44%` `$Eq` for flat Sharpe).
    - `10Y20d>+0.10 → 0.75×`: `#28 $3.95M, DD 15.7%, SR 3.73, P=65.5%` · `#29 $6.33M, DD 18.9%, SR 3.75, P=78.8%` (`WATCH` risk-off dial).
  - **Simpson's Paradox Catch on `A20` (`3,070` Wallet A trades, `2021–23 vs 2024–26`, `C-33`):**
    - `Stables30d < 0` flipped `-3.32% → +6.42%`; `Stables30d > +2%` flipped `+1.07% → +1.15%` vs `NO -2.38% → +6.87%`; `DVOL5d > +3` flipped `-0.03% → +9.05%` — **never hard-filter `A20` on those.**
    - `10Y20d > +0.10` was negative in BOTH eras (`21–23:-1.38%, 24–26:-0.76%` vs `NO +2.07%/+6.33%`), **yet halving `A20` inside `#28` crashed portfolio Sharpe odds to `P>28 = 2.9%` (`$5.55M→$4.60M, SR 3.71→3.65`).** Classic per-trade vs portfolio trap!
    - Halving `A20` on `BTC<50d`: `#28 $5.47M, DD 17.9%, SR 3.74, P=81.1%` (`WATCH`).
  - **Non-competing `#28/#29 + #38/#39` blends (`C-34` caveat):** `phase206`'s looser `#38` approximation (`942` events, no `8/12h` cap → `$13,634, SR 0.63`) still improved **risk-adjusted** `#28` (`90/10: DD 18.6%→15.4%, SR 3.71→3.73, Cal 10.64, P=92.5%, ρ=-0.026`) and `#29` (`90/10: DD 22.5%→19.1%, SR 3.71→3.73, P=92.3%`), **at the cost of shrinking compounded dollars** (`$5.55M→$3.12M`, `$9.05M→$4.87M`). `#39` was pure drag (`P=47.2%/49.5%`). Exact `phase203` `512`-trade `#38` parity blend remains open.

---

## Live Wiring Snapshot (`2026-12-29T05:57Z`, `http://localhost:3040`)
- **Wired & running live in dashboard + background loops:**
  - `Wallet A (Control)` (`paperLogger.js`, unlocked w/ active ML monitor/writer `walletAMlMonitor.js`) + `B/C/D/E/M/S/S2/K/C1/T1/R1`
  - **`Wallet P1` (`V5` + `19` sleeves, `/api/paper/perpcvd`, `$9,979.66`)** · **`Wallet U1` (`/api/paper/u1`, `$9,957.97`)**
  - **`Wallet A-Lab` (`40` clickable books in UI via `/api/paper/a_lab`):** `#1–#26` (`shadowWalletALab.js`) · **`#27–#29` (`shadowCarryApex.js`, `nextRebalanceAt 2026-12-29T08:00Z`, `$10,000 / $9,993.30 / $9,993.30`)** · **`#30–#34` (`shadowCore25.js`, `ML4` `6` open)** · **`#35–#37` (`shadowVanillaMl.js`, `#35:$1,014.47 / #36:$1,016.91 / #37:$1,031.04`)** · **`#38–#40` (`shadowBeast.js`, live Market Weather banner + `Show diary`)**.
- **NOT wired live (research-only / `WATCH`):** `LH1e + BTC24>0` (failed always-on `6Y`), `PD_W` (`EX-10C` coin-concentrated), `N2_dR0` (slot cannibalization + `C-32` retraction), `S3_WF lW<0.40` (logged in `autopsy` only), `UNI 10Y` half-size (untested), `ADAPT v3` (awaiting `Q-10K` fills).

---

## §110 — Re-Audit of Historical `#28` / `#29` Tables + `25` Brand-New Unseen `Dec 2026` Days (`phase207`, `53.6s`)

> *Working lab notes — NOT a bible. Exact `phase153`/`phase155` `clamp(mult, 0.25, 1.80)` parity, `maxExp === 1.0000x`, `leakD === 0`, `5,000`-path paired block bootstrap (`B=14d`). Extended `686c / 2,160d` → **`692c / 2,185d` (`2021-01-01 → 2026-12-25`, `+25` unseen carry days via `token_scanner_90d/klines15m` + `mega_7y/1d` + `mega_7y/funding`, `Dec26 avg 33.2` eligible `qv>=65M` coins)**. Note: `raw18` already reached `2026-12-24T20:14`, so `UNSEEN_DEC26` added `0` extra `Wallet A` trades; `token_scanner_90d` also sharpened `Sep–Nov 2026` `1h` highs/lows (`C-36`: orig-window `2026-11-30` parity shifted `#28 N7 $5.68M → $5.37M`, `#29 N7 $9.26M → $8.28M`).*

- **Pure carry core unseen `2026-12-01 → 2026-12-25` (`N7`):** `#27 (q=.10)` **`+3.76%`** · `#29 (q=.08)` **`+3.17%`** · `UNION-B (cp=1.0)` **`+6.20%`**.
- **Table 1 (`phase155` monitor ablation, `692c / 2,185d`):**
  - **`#28 LK_ON+W6` (LIVE):** `N7` **`$5,820,516 (190%, DD 18.6%, SR 3.63, Cal 10.19, wD -7.4%, 22:+21%, Dec26:+8.4%)`** · `W3: $9.88M` · `Q2x: $1.73M / SR 2.94`.
  - `#28 LK_ON+W2 (RED72)`: `$5,228,168 (SR 3.56, Q2x $1.21M, P(Eq)=6.9%, P(SR)=3.9%, Q:0.0%)` — **still crushed.**
  - `#28 LK_ON+W3 (R72+FS)`: `$5,146,687 (SR 3.55, Q2x $1.37M, P(Eq)=2.7%, P(SR)=1.3%, Q:0.1%)` — **still crushed (`MonV2` essential!).**
  - `#28 LK_ON+W5 (no TRAIL)`: `$5,929,530 (SR 3.64, Q2x $1.76M, P(Eq)=95.6%, P(SR)=88.8%, Q:91.9%)` — only `+$109k` (`+1.9%`) from `2` trades; keep `TRAIL` as redundant backstop.
  - **`#28 LK_OFF+W6` (`C-36` WATCH):** `$6,498,778 (195%, DD 17.6%, SR 3.62, Cal 11.07, 22:+24%, Dec26:+9.0%, Q2x $1.93M/SR 2.95)` · `P(Eq)=83.1% / P(SR)=44.5% (Q:58.5%)` — swung sharply higher vs `phase155` (`$5.95M, P(SR)=22.2%`); still under `95%` Sharpe proof, so **leave live `#28` untouched** and monitor forward `LONG_KILL` triggers!
  - **`#29 LK_ON+W6` (LIVE):** **`$8,930,757 (211%, DD 22.5%, SR 3.59, Cal 9.37, wD -8.1%, 22:+13%, Dec26:+7.8%, Q2x $2.61M/SR 2.95)`** · `W2` (`P(SR)=4.9%, Q:0.0%`) & `W3` (`P(SR)=1.1%, Q:0.1%`) still crushed.
- **Table 2 (`phase153` union table, `692c / 2,185d`):**
  - `A20+UNION-A (q=.08)`: `$8,930,757 (SR 3.59, Dec26:+7.8%, P(Eq)=98.9%, P(SR)=34.0%)` — **still holds up** as higher-dollar, higher-DD twin.
  - `A20+UNION-B (cp=1.0)`: `$12,081,915 (SR 3.42, Dec26:+10.7%, Q2x $3.43M, P(Eq)=99.5%, P(SR)=1.9%)` — **still rejected on Sharpe.**
  - `A20+UNION-C (FNG1.5×)*`: `$14,493,952 (SR 3.47, wD -10.6%, Dec26:+7.8%, P(Eq)=100.0%, P(SR)=8.1%)` — **still rejected on Sharpe.**
  - `A20+UNION-F (50/50 M10+M5)`: `$3,998,488 (SR 3.60, Dec26:+6.5%, P(Eq)=0.1%, P(SR)=33.6%)` — **still dominated.**
  - `A10+UNION-A`: `$5,942,154 (SR 3.36, Dec26:+1.1%, P(Eq)=55.5%, P(SR)=1.0%)` — **still dominated by `A20`.**
- **Live check (`2026-12-29T06:05Z`):** `#28` & `#29` are live inside `data/paper_trades_carry_apex.json` (`$9,993.30`) and **already opened their first trade** (`FRAXUSDT CAPITULATION_FLIP LONG`, entry `$0.3606`, `$124.92` margin, SL `$0.317328`, live `-4.77%`), with first `8h` carry tranche scheduled `2026-12-29T08:00Z`.

---

## §111 — Beast / Market Weather Torture, Simpler Rebuild (`B_SIMPLE_3`), & `10Y` Episode Catch (`phase208–210`, `C-37..C-40`)

> *Working lab notes — NOT a bible. Zero live or locked files touched. `687` coins (`+BTCUSDT` separate), `2021-01-01 → 2026-12-25` (incl. `Dec 2026`), `0.40%` RT + `2.0%` SL overshoot + real funding, `qv24↓` tie-break.*

- **Live bugs exposed in `shadowBeast.js` / `contextEngine.js` (`C-37`, `C-38`):**
  - `maxDetailSymbols = 32` + `c.chg <= +8%` killed **`86.5%`** of `#38` trades (`512 → 69`, `$1,696 → $1,085`, `UNSEEN_224: 39 → 0`, `EX20: $975`). `top-60` `ALT_BEAR` alone matched full-universe (`$1,693, DD 10.7%, SRm 0.89`).
  - `isPanic` (`altBear>=88% || dvolChg5>=8`) was **backwards (`perm p = 1.0000`)**: `altBear>=88%` averaged **`+4.19%` (`n=348, 21–23:+5.14%, 24–26:+1.38%`)** vs `<88% +2.26%`; `dvolChg5>=8` averaged **`+2.92%`** vs `(3,8) -0.44%`. Blocking `isPanic` cut `#38` `$1,696 → $1,325 (SRm 0.75)`.
- **Round 1 ablation (`phase208`) — Simpler beat `#38` (`C-39`):**
  - `LOO` proved **`FHI96`**, **`red close`**, **`ch7<=0`**, **`ch14<=0`**, **`BTC24>0`**, **`Stables30d<=+2%` (`perm p=0.0000`, `21–23:+2.20%, 24–26:+1.51%`)**, and **`DVOL5d<=+3` (`perm p=0.0000`, `21–23:+2.17%, 24–26:+3.34%`)** are ALL load-bearing. `USDT30d` (`p=0.012`) drove `Stables30d` while `USDC30d` was noise (`p=0.819`); `DVOL_ETH5d` matched (`p=0.003`), though `USDT+DVOL_ETH` portfolio trailed (`$1,651, SRm 0.79`).
  - **`BTC < SMA50d` HURT `#38`:** `2×2` inside `St<=2 & DV<=3` showed `BTC>=50d & ALT>=60%` (dropped by `#38`!) won **`+3.32%` (`n=223, 21–23:+1.46%, 24–26:+4.83%, 24:+6.6%`)**, matching `BTC<50d & ALT>=60%` (`+3.19%`). Meanwhile `BTC>=50d & ALT<60%` bled `-2.05%` in `21–23`.
  - **Simpler 3-gate rebuild `B_SIMPLE_3` (`ALT>=60% + Stables<=+2% + DVOL5d<=+3`, NO `BTC<50d`, NO `isPanic`):**
    - `72h 25/20`: **`n=638, WR 67.6%, PF 2.05, $2,023, DDw 10.6%, SRm 1.11, DSR 33%, [5/6y], EX10 $1,843, EX20 $1,701, ex22 $1,522, UN $999(46), 24:+2.2%`** (`3k` boot vs `#38`: `P(Eq)=98.4%, P(SR)=97.8%`).
    - **`96h 25/20`**: **`n=633, WR 68.2%, PF 2.11, $2,307, DDw 11.4%, SRm 1.20, DSR 44%, [5/6y], EX10 $2,071, EX20 $1,942, ex22 $1,618, UN $1,013(45)`** (`P(Eq)=99.7%, P(SR)=99.1%`).
    - **`96h 20/15`**: **`n=636, WR 68.2%, PF 2.13, $2,296, DDw 12.9%, SRm 1.25, DSR 49%, [5/6y], EX10 $2,097, EX20 $1,959, ex22 $1,604, UN $991(46), Dec26 WR 75.0%/+4.17%(16)`** (`P(Eq)=99.3%, P(SR)=98.8%`; vs `#39`: `P(SR)=91.9%`).
- **Round 2 re-destruction & `1m` parity (`phase209–210`):**
  - `20/20` green table mountain (`hold=72..120h × SL/TP=15/15..25/20` ALL `$1,986–$2,378`, `SRm 1.03–1.25`, `DDw 11–17%`).
  - `INV_LONG` crushed (`$280, PF 0.35, WR 29.6%, DDw 73.0%, SRm -1.68, [0/6y]`).
  - `BS3_96h_2015`: `RT=3.00% $1,014` · `SL+20% $1,525` (**breaks at `+45%`: `$854, DDw 44.4%`**) · `k+12h $1,905 (SRm 1.03)` · `fund=0x $2,300 / -1x $2,305` · `lag+2d $2,147 (SRm 1.25)` · `lag+3d $1,681 (SRm 0.87)` · `EX-LUNA $1,730` · `EX-FTX $2,270` · `2023–26 $1,604 (SRm 1.19)` · `2024–26 $1,559 (WR 71.4%, PF 1.99, SRm 1.38)` · `40`-trial `±20%` jitter `min $1,837 / MED $2,080 / SRm min 0.83 / MED 1.09` · `75/25 S3_WF+BS3`: **`SRm 0.98→1.15, ρ=-0.017, P(SR>S3)=99.9%`**.
  - **Exact `18M` `1m` intrabar wick parity (`SL` before `TP`):** `#38` `143/143 (miss=129)` · **`B_SIMPLE_3 (72h / 96h 25/20 / 96h 20/15)` `148/148 (miss=174–176), 0 flips, Δ=-0.00%`!** *(Missing count = coins outside `185`-coin `1m` vault.)*
  - **Honest weaknesses:** `DSR500 = 44%–49%`, `UNSEEN_224` flat (`$991–$1,013, n=45–46`), `2021` `0` trades, `+45%` gap breaks to `$854`.
- **Demoted `10Y20d <= +0.10` on `S3_WF` (`C-40`):** Event-level `perm p=0.0000` collapsed to **`Welch t_ep = 1.27`** across **`60` independent 5-day crash episodes** (`40` eps `<=+0.10`: `+9.14%`, `32/40` green vs `20` eps `>+0.10`: `+4.82%`, `11/20` green; driven by `2021-02-21`, `2022-05-05`, `2024-04-12`). Keep `10Y` on `WATCH`, NOT a live gate!

---

## §112 — `phase211` Trade-by-Trade Autopsy, Round 3 Rejections & Live `C-37/C-38/C-39` Upgrade (`#41 B_SIMPLE_3_96H`)

> *Working lab notes — NOT a bible. `687c + BTCUSDT`, `2021-01-01 → 2026-12-25`, `0.40%` RT + `2.0%` SL overshoot + real funding. Zero locked files touched.*

- **Trade-by-trade autopsy (`B_SIMPLE_3 96h SL25/TP20`, `n=633` executed):**
  - **Exit split:** `TP = 50 (7.9%)` · `SL = 27 (4.3%)` · **`TIME = 556 (87.8%)`**.
  - **Payoff shape:** `Avg Win = +7.74% (med +6.11%)` · `Avg Loss = -7.88% (med -3.69%)` · `Avg Price = +3.20%/tr` · `Avg Funding = -0.020%/tr`.
  - **MFE / MAE & givebacks:** Winners peaked **`+11.25% (med +10.17%)`** with MAE **`-3.71% (med -2.59%)`**. Losers peaked `+4.34% (med +3.39%)` with MAE **`-11.38% (med -8.50%)`**. `65/201 (32.3%)` losers were green `>=+5%` first (`18/201 >=+10%`, `14/201 >=+12%`).
  - **Worst losses:** all `SL` squeeze rips (`JASMY -29.90%`, `ZORA -29.52%`, `MTL -28.60%`, `LINA -28.42%`, `INJ -28.27%`, `RIVER -28.26%`, `MASK -28.06%`, `RNDR -28.00%`, `MAVIA -27.97%`, `M -27.89%`). **Best wins:** all `TP` (`+19.70%..+19.81%`, incl. `UAI`, `ARIA`, `COLLECT`, `PTB`, `RVV`, `SAGA`, `PLAY`, `USELESS`, `EIGEN`, `SPORTFUN`).
  - **`UNSEEN_224` autopsy (why flat `$1,013, n=46, WR 65%, avg +1.11%`):** **100% of `UNSEEN_224` (`46/46`) are `4h/1h`-funding coins (`0` 8h coins!)**; younger coins (`30–90d`, `n=15`) made **`WR 80% / +5.26%`** while older (`>=90d`, `n=30`) lost **`-1.58%` (WR 57%)**; `ch24 > +5%` (`n=35`) made **`+3.50% (WR 71%)`** vs `ch24 <= +5%` (`n=11`) **`-6.50% (WR 45%)`**!
- **Round 3 simple iterations (`R3a..R3q`) — ALL rejected vs plain `BS3 96h SL25/TP20` (`$2,307, SRm 1.20, EX20 $1,942, ex22 $1,618`):**
  - `BE@+8%` (`$2,197, P(SR)=20.7%`), `BE@+10%` (`$2,241, 22.8%`), `TRAIL +10→+3` (fake-WR trap: `WR 71.0%`, **`$2,177, DD 13.6%, P(SR)=15.5%`**), `ATR SL/TP` (`$2,171, PF 1.97, 45.9%`), `EarlyCut 24h<=-8%` (`$2,223, EX20 $1,820, 71.5%`), `EarlyCut -5%&BTC+3` (`$2,293, EX20 $1,859, 74.1%`), `Skip fr<=-10bp` (`$2,209, 0.4%`), `Skip fr<=-5bp` (`$2,302, 70.4%`), `Skip age<30d/60d` (`$2,243/$2,161, 8.0%/8.2%`), `Skip 4h/1h fund` (`UNSEEN 0, EX20 $1,632, 65.8%`), `uWick>=0.25/0.40` (`EX20 $1,865/$1,627, 53%/66%`), `Skip ch24>+8%` (`EX20 $1,598, UN $976, 75.0%`), `10s 10%` (`PF 1.72, DD 18.6%, EX20 $1,581, 7.7%`). **`8s/12h` cap had zero effect (`$2,307`).**
  - `SL20/TP15` tied cleanly (`$2,296, PF 2.13, SRm 1.25, DSR 49%, DDw 12.9%, EX20 $1,959, UN $991, 2026:+0.4%, P(SR)=76.2%`); **kept `SL25/TP20` live** for lower `DDw` (`11.4%`), better `2026` (`+1.1%`), better `UNSEEN` (`$1,013`), and zero extra SL/TP tuning vs `#38/#39`.
- **Full Before → After Fix Waterfall (`OLD LIVE #38` → `#41 B_SIMPLE_3_96H`):**
  1. `OLD LIVE #38 (t32+chg<=8+isPanic)`: `n=68, WR 77.9%, PF 2.77, $1,082, DDw 3.3%, SRm 0.79, DSR 8%, [4/6y], EX20 $977, UN $1,000(0)`.
  2. `+Fix C-37 (all >=$10M, no chg<=8)`: `n=306, WR 69.0%, PF 1.85, $1,325, DDw 12.1%, SRm 0.75, DSR 9%, [5/6y], EX20 $1,118, UN $1,004(32)` (`P(Eq)=96.1%, P(SR)=43.3%`).
  3. `+Fix C-38 (drop isPanic block)`: `n=512, WR 67.6%, PF 1.95, $1,696, DDw 12.1%, SRm 0.88, DSR 14%, [4/6y], EX20 $1,465, UN $1,005(39)` (`P(Eq)=97.6%, P(SR)=58.8%`).
  4. `+Fix C-39 (drop BTC<50d = BS3 72h)`: `n=638, WR 67.6%, PF 2.05, $2,023, DDw 10.6%, SRm 1.11, DSR 33%, [5/6y], EX20 $1,701, ex22 $1,522, UN $999(46)` (`P(Eq)=99.7%, P(SR)=80.3%`).
  5. **`+Hold 96h (#41 B_SIMPLE_3_96H SL25/TP20)`:** **`n=633, WR 68.2%, PF 2.11, $2,307, DDw 11.4%, SRm 1.20, DSR 44%, [5/6y], EX20 $1,942, ex22 $1,618, UN $1,013(45)`** (`P(Eq)=99.7%, P(SR)=84.4%` vs old).
  6. `Alt SL20/TP15`: `n=636, WR 68.2%, PF 2.13, $2,296, DDw 12.9%, SRm 1.25, DSR 49%, [5/6y], EX20 $1,959, ex22 $1,604, UN $991(46)` (`P(Eq)=99.8%, P(SR)=88.2%` vs old).
- **Live minimal fixes shipped (isolated Beast files only; all `8` locked files `LOCKED_CLEAN`):**
  - `src/engine/contextEngine.js`: `PANIC` display-only (`panicAlert`), added `simpleShortAllowed` (`ALT>=60% + Stables<=+2% + DVOL5d<=+3`), added `hasTakerVol` from Binance kline `r[9]`.
  - `src/backtest/shadowBeast.js`: 2-stage full-universe `>= $10M` scan (`1h` klines first, OI/retail/funding only after `FHI96` triggers or open trades), added **`#41 B_SIMPLE_3_96H`** side-by-side with `#38–#40`.
  - `public/app.js`: added `#41` tooltip, `SIMPLE_3` badge status, and scan count readout.
  - `tests/contextEngine.test.js` & `tests/shadowBeast.test.js`: updated `PANIC` test, added `#41` & `C-37` prefilter tests (`npm test`: **`178/178` PASS**).
  - Open honest caveats: `DSR500 = 44%`, `UNSEEN_224` flat (`$1,013`), `2021` `0` trades, `+45%` gap breaks to `$854` — paper shadow only!

---

## §113 — Do Top Gainers (`A20`, `#27`, `#28`, `#29`) Perform Better Listening to the New Beast Indicators? (`phase212`, `C-41`, `C-42`)

> *Working lab notes — NOT a bible. `686` coins (`+BTCUSDT` separate), `2021-01-01 → 2026-11-30` (`2,160` days), `3,070` `A20` trades, `maxExp === 1.0000x`, `leakD === 0`, `5,000`-path paired block bootstrap (`B=14d`). Zero live or locked files touched.*

- **Answer: NO — BASE (`A20`, `#28`, `#29`) performed BETTER ALONE than listening to the new Beast indicators!**
- **Episode-clustering check on `A20` (`5d` clusters, `C-41`):** **ALL `12/12` Beast/macro indicators had `|Welch t_ep| <= 0.86`!** (`Stables30d<0: -0.22`, `Stables30d>+2%: 0.29`, `DVOL5d>+3: 0.72`, `10Y20d>+0.10: 0.12`, `DXY20d>+1.5%: 0.49`, `VIX>=22: -0.37`, `FNG<=30: 0.86`, `BTC<50d: 0.20`, `ALT>=60%: 0.47`, `PANIC: 0.45`, `#38 ON: 0.85`, `#41 ON: 0.80`). Even `10Y20d>+0.10` (which looked scary raw: `-0.98%` vs `+5.26%`) vanished to **`t = 0.12`** across `58/78` episodes! Most also flipped sign across `2021–23 vs 2024–26` (Simpson's paradox).
- **Standalone `A20` (`$1,000` start, `20s 5% 1×`, `n=769`):**
  - **BASE (no Beast):** **`$3,435 (23% CAGR, DD 9.3%, SR 1.91, Cal 2.49, 21:+15% 22:-2% 23:+2% 24:+12% 25:+34% 26:+99%)`**.
  - **Every single Beast gate/half-scale hurt** (`SKIP Stables>+2%: $2,216, P(SR)=4.4%` · `SKIP BTC>=50d: $1,684, 0.1%` · `ONLY #38: $1,486, 1.8%` · `ONLY #41: $1,457, 0.7%` · `HALF 10Y>+0.10: $2,829, 9.4%` · `HALF DVOL>+3: $3,125, 39.2%` · `HALF VIX>=22: $3,142, 53.7%` · `HALF #41 ON: $2,875, 23.6%`).
  - **One `WATCH` outlier:** `SKIP PANIC` nudged `A20` `$3,435 → $3,494 (SR 2.05, 22:+6%, P(SR)=88.4%)` and `#28` `$5.55M → $5.67M (DD 18.6%→16.7%, SR 3.76, P(SR)=86.7%)` — **NOT wired**, because `PANIC` flipped sign (`21–23:-1.28%` vs `24–26:+9.69%`), `t_ep = 0.45`, and `<95%` proof.
- **`#28` (`$5,550,101, SR 3.71`) & `#29` (`$9,048,114, SR 3.71`) direct filters:** `HALF 10Y>+0.10` crushed `#28` (`$4.60M, P(Eq)=0.2%, P(SR)=2.7%`); `SKIP Stables>+2%` (`$4.62M, 31.4%`); `HALF VIX>=22` (`$5.28M, 26.6%`); `HALF DVOL>+3` (`$5.39M, 57.0%`); `HALF #41 ON` (`$5.38M, 48.4%`).
- **Non-competing blends (`C-34` checked with `#38 FIXED` & `#41`):** Daily `ρ(A20,#38/#41) = +0.008/+0.005`, `ρ(#28,#38/#41) = -0.021/-0.016`.
  - `95/5 #28+#38`: **`DD 18.6%→17.0%, SR 3.71→3.72, P(SR)=94.8%`**, but dollars dropped **`$5.55M → $4.17M`**.
  - `80/20 #28+#41`: **`DD 18.6%→13.0%, SR 3.71→3.77 (W3: 4.00), 22:+27%, P(SR)=87.3%`**, dollars dropped **`$5.55M → $1.79M`**.
  - **Bottom line:** Leave `A20`, `#27`, `#28`, and `#29` **100% alone**! Beast shorts are low-correlation **drawdown dampeners** (worth holding as tiny separate sleeves if you want smoother dips), NOT upgrades to our compounding engines.
- **BONUS HONESTY CATCH (`C-42` — `#38/#41` sensitivity to daily vs hourly `ch7/ch14`):** Using `dayMap` daily lagged closes for `ch7/ch14` + daily `ALT_BEAR` (`Nov 30` end) dropped `#38 FIXED` from **`$1,696 / SR 0.88 (n=512)` → `$1,379 / SR 0.79 (n=565)`** and `#41` from **`$2,307 / SR 1.20 (n=633)` → `$1,538 / SR 0.80 (n=677)` (`H1:1.11 → H2:0.50`, `2026:-5%`)**! Confirms `#41` is still real (`+53.8%` over `6Y`, uncorrelated `-0.02`, `2022:+50%`), **yet more sensitive to exact `ch7/ch14` window timing than `phase210`'s `SL/TP` grid suggested** — double proof to keep `#41` strictly paper-only!

---

## §113 — `phase212` Exact `18M` Torture Test of `#35`, `#36`, & `#37` (`shadowVanillaMl.js`, Real `1h` OI + `1m` Parity)

> *Working lab notes — NOT a bible. Zero live or locked files touched. Script: [phase212_torture_vanilla_ml_35_36_37_18m.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/archive_scripts/phase212_torture_vanilla_ml_35_36_37_18m.mjs) (`79.2s`). `185` clean Binance USDT-M perps (`BTCUSDT` separate, `hasOnChainData:false`, `qv>=$5M`, `|chg24|>=8%`, `cvd12` proxy, real closed `1h` `oi1h/whale1h/retail1h`, `k=48`), `2025-07-01 → 2026-12-25`, `$1,000` start, `10%×1×`, `maxConc=10`, `qv24↓` tie-break, `0.40%` RT + `2.0%` SL overshoot, strict `fl.t>eTs`, true hourly MTM `DDc/DDw`.*

- **Signal universe (`223,423` bar snaps, `zeroOi=7`, `4h` dedup, `n=454`):** `CAPITULATION_FLIP 215` · `FLIP_SHORT 107` · `STRONG_SHORT 80` · **`STRONG_LONG 52`** *(first `1h` real-OI backtest including `STRONG_LONG`!)*.
- **Exact `#35` vs `#36` vs `#37` Portfolio Results (`1×`, `0.40%` RT + `2%` SL):**
  - **`#35 BLIND_8H (ctrl)`:** `n=423, WR 46.3%, PF 0.76, avg -1.04%, $625, DDc 39.8%, DDw 40.2%, SRm -1.63, DSR 0%` (`H2_25:-0.6%, H1_26:-0.9%, H2_26:-1.4%`). `EX-10C: $455 (PF 0.55)` · `TORT(k+2,5%SL,.6%): $448` · `.12%RT/0SL: $872 (SRm -0.43)` · `3×: $204`.
  - **`#36 LIVE_8H (100-fl)`:** **`n=426, WR 43.7%, PF 0.73, avg -1.12%, $608, DDw 40.2%, SRm -1.92, DSR 0%`** (`boot vs #35: P(Eq)=45.5%, P(SR)=22.0%`). `EX-10C: $460` · `TORT: $567` · `.12%RT/0SL: $847` · `3×: $199`. (`#36 GREENBR_8H`: `$583, SRm -2.18, P(SR)=10.7%`.)
  - **`#37 LIVE_24H (100-fl)`:** **`n=424, WR 29.5%, PF 0.73, avg -1.55%, $500, DDw 50.4%, SRm -2.01, DSR 0%`** (`vs #35: P(Eq)=11.8%, P(SR)=27.5%`; `vs 24h NO-BE $480/SRm -1.65: P(Eq)=57.5%, P(SR)=21.8%`). `EX-10C: $351` · `TORT: $501` · `.12%RT/0SL: $698` · `3×: $98`. (`#37 GREENBR_24H`: `$562, DDw 46.2%, SRm -1.75, P(SR vs 24h)=34.8%`.)
  - **Best Vanilla horizon (`AGENTS.md` §1):** `48h NO-BE (ctrl)`: `$659, PF 0.90, avg -0.79%, DDw 39.7%, SRm -0.68` (**`P(SR vs #35)=95.1%`**, `.12%RT/0SL: $1,115, PF 1.07, +0.46%, SRm +0.39`); `+SL15+Mon+M5`: `$736, PF 0.86, SRm -0.78`.
  - **Causal online `Ridge(100) > 0` (`mlBrain`):** poisoned by `H2_25` noise — `#36: n=27, $974 (-0.97%, skip=427)`, `#37: n=25, $910 (-3.72%, skip=429)`, `24h NO-BE: n=26, $894 (-4.24%)`, taking `0` trades in `H1_26`.
- **Component ablation & counterfactual `savedVsBlindPct` (matched by signal ID):**
  - **`SL_CAP_15`:** `#35+$SL15` `$623 (SRm -1.87, P(SR)=27.5%)`; `#36` vs `#35`: `n=31, saved=18, hurt=13, -0.59%/tr (-18.4%)`; `#37` vs `24h`: `+0.79%/tr` live / `-0.87%/tr` greenBr.
  - **`M5_FLIP_CUT`:** `#36` vs `#35`: **`n=14, saved=3, hurt=8, -3.12%/tr (-43.7%)`**; `#37` vs `24h`: `n=13, saved=8, hurt=4, +1.82%/tr` (`24h+$M5`: `$480→$517, SRm -1.65→-1.52`).
  - **`MonV2>=0.55` (`C-41` bug caught!):** `shadowVanillaMl.js:552` feeds `brPct = 100 - flPct` instead of `greenBrPct`, halving `MonV2` cuts (`69→30` on `8h`, `196→128` on `24h`). On `8h`, `greenBr` hurt (`n=77, -0.35%/tr, $583`); on `24h`, `greenBr` saved `$500→$562` (`n=193, +0.64%/tr, +123% sum`), still below `#35` (`$625`).
- **Per-state breakdown + exact inverted sign checks (`0.40%` RT + `2%` SL, real funding):**
  - **`STRONG_LONG (n=52)`:** **POSITIVE** (`8h: $1,013, PF 1.10, +0.27%` · `24h: $1,018, PF 1.08, +0.40%` · **`48h NO-BE: $1,052, WR 50%, PF 1.22, +1.05%, SRm +0.52, DSR 1%`**). Inverted SHORT died (`8h: $834/PF 0.39/-3.45%`, `24h: $804/PF 0.44/-4.12%`). Both `#36` (`$1,009`) and `#37` (`$1,002`) hurt `STRONG_LONG`.
  - **`CAPITULATION_FLIP (n=200)`:** negative at `8h` (`$846/-0.77%`) & `24h` (`$835/-0.75%`), **positive at `48h NO-BE` (`$1,040, PF 1.06, +0.46%, SRm +0.23`)**; inverted lost both ways (`8h: $742`, `24h: $671`). `#37` hurt (`$807`).
  - **`FLIP_SHORT (n=107)`:** negative at `8h` (`$847/-1.47%`), `24h` (`$725/-2.86%`), `48h` (`$733/-2.66%`); `#36` (`$814`) & `#37` (`$693`) worsened it. Inverted LONG reached `$981` (`8h`) / `$1,033 (PF 1.07, +0.44%)` (`24h`).
  - **`STRONG_SHORT (n=80)`:** collapsed across horizons (`8h: $817/PF 0.50/-2.48%`, `24h: $738/-3.65%`, `48h: $687/-4.43%`). **Inverted `LONG`:** **`8h $1,159 (WR 52.5%, PF 1.73, +1.90%, DDw 4.8%, SRm 1.46, DSR 8%)`**, `24h $1,209 (PF 1.52, +2.51%, SRm 1.14)` — independently confirming `§92` `phase157` on real-OI `18M` data (`WATCH`, small `n=80`).
- **Streaming `1m` intrabar wick parity (`SL` before `TP`):** `#35`: `402/405` (`miss=18, nonSL→SL=1, SL→nonSL=1, Δ=+0.05%`) · `#36`: `397/399` (`miss=27, nonSL→SL=0, SL→nonSL=1, Δ=+0.07%`) · `#37`: `402/403` (`miss=21, nonSL→SL=0, SL→nonSL=1, Δ=+0.08%`).
- **Verdict:** **DO NOT trust `#36` or `#37` as profit engines or promote them!** Keep `#35–#37` strictly as diagnostic shadows (or note `C-41`/`C-42` before deciding whether to adjust `brPct`, drop `M5` on `8h`, or watch `STRONG_LONG` + `CAP` at `48h` vs `FLIP_SHORT` / `STRONG_SHORT` kills). *(Also note `cvd12` proxy was used because `klines15m` lacks `tbq`; `MEXC` excluded.)*



---

## §114 — Port-3043 (`v4_3`) vs Port-3040 Full-Engine Audit, R18 `93.5M` `1m` Sync & Isolated Shadow Suite `#42–#48` (`shadowLongLab3043.js`)

> *Working lab notes — NOT a bible. Zero locked/live files touched (`stateMachine.js`, `riskEngine.js`, `aggregator.js`, `#27–#29`, `Wallet A-Lab #1–#26`, `P1/V5`, `U1`, `Q-10K`, `paperLogger.js`, `research/vanilla_timing_lab/`, port `3043` `v4_3` all untouched).*

- **Port-3043 (`v4_3` / `leaderboard_v2`) vs Native Port-3040 (`Wallet A Control`) Forensic Gap Audit (`cyclesProcessed=993`, `skipped=65`, `late=0`):**
  1. **Zero depth fills (`filledBidAskDepth = 0/79`):** `depthFallbackReasons: { BOOK_PROVENANCE_MISSING: 73 }`. Every single trade filled via `NEXT_FULL_1M_OPEN_SLIP` (`5 bps` adverse slip).
  2. **100% `MEXC` trade concentration (`75/75`) & telemetry gaps:** `unmappedVenueTelemetrySeen` logged `OKX_UNAVAILABLE_FROM_HOST=1,807`, `GATE_UNAVAILABLE_OR_UNWIRED=1,511`, `MEXC:REUSED_EXISTING_SNAPSHOT=302`, `MEXC:CAP_TRUNCATED=198`, `MEXC:EMPTY_OR_UNLISTED=15`, `MEXC:ERR_23=7`.
  3. **Heavy censoring:** `13/75` (`17.3%`) closed `CENSORED_GAP_MISSING_1M` (`CTRL_SL 2/15`, `C1 2/24`, `C2 3/27`, `CTRL_SS 2/3`, `S1 4/6`).
  4. **Incomplete execution engine vs `3040` Vanilla A-Control:** `v4_3` runs fixed `$10` risk sizing, `0.40%` RT, **zero** `walletAMlMonitor` active cuts (`SL_CAP_15`, `MonV2`, `M5`, `ML_BRAIN_ABORT`, `ML_STAGNANT_CUT`), and **zero** online `Ridge(100)+Logit(25)` brain.
  5. **Current `3043` forward scoreboard (price-only/unreconciled realized, tiny sample):** `CTRL_SL -$27.32 (DD 5.50%)`, `C1 -$54.86 (DD 7.98%)`, `C2 -$40.39 (DD 5.53%)`, `CTRL_SS -$10.38 (DD 1.85%)`, `S1 -$8.25 (DD 1.69%)`.
- **R17 + R18 Master `15M` Exact `1-MINUTE` Sync (`93,520,581` bars, `178` coins, `2025-07-01 → 2026-09-27`, `215.88s`, `0` funding conflicts, `439,077` dead bars, `20` `wick2x`, `0.40%` RT + `2.0%` SL overshoot):**
  - **R17 confirmed OOS (`329c`, `30,999` spot-paired settlements):** `spot1m[0,+1]` flat (`+0.003%`) while `perp1m[0,+1]` dumps `-0.417%` (`t=-10.76`) on `NEG_EXTREME_20bp` / `-0.081%` (`t=-4.63`) on `NEG_MOD_5_20bp`. Deferring at `ft-5m..ft-2m` hurts (`-4.2 bps`); tightening cliff guard to **`[ft - 1m, ft + 1m)`** shields `+19.1..+39.6 bps` (`dayT=+11.51`) latency hazard.
  - **`V1M_LIVE_072_8H`:** `n=953 (135c), WR 54.56%, SL 29.49%, avg -0.955% (dir -1.526%, fund +0.571%), dayT=-7.29/-9.51, PF3=$849.61 (DD 15.13%, KILLED), EX-T10=$848.58 (KILLED)`, cliff `n=12: -3.489% → -3.164% (Δ=+0.324%)`.
  - **`V1M_LIVE_072_48H`:** `n=603, WR 36.65%, avg +0.957% (dir -2.234%, fund +3.191%), PF3=$1,106.37 (DD 9.30%)`, **but `2×=$969.08 (KILLED)` & `EX-T10=$883.28 (KILLED)`** (`invShort=-1.984%, dir -0.022%`) — pure unhedged negative-funding carry skew.
  - **`H1_VOL_COMP_RS_BREAK`:** `n=29 (23c), WR 44.83%, avg -0.445%`; `FNG<40 -3.629% (n=19)` vs `FNG>=40 +5.604% (n=10, PF3=$1,016.81, DD 0.28%; Q3_26 +30.279% on n=2)` → tiny-sample `WATCH`.
  - **`H2_PULLBACK_RECLAIM`:** `n=8,957, avg -0.450% (dir -0.824%), PF3=$960.53 (KILLED)`, `FNG>=40 +1.148%` (`PF_ge40=$965.03 KILLED`).
  - **`H3_NEG_FUND_QUIET_IGNITION`:** `n=2,598, avg +0.041% (dir -1.098%, fund +1.138%), PF3=$899.05 (KILLED)`, `FNG>=40 +0.929%` (`3/3` eras `+0.964% / +0.679% / +1.053%`, `PF_ge40=$997.63 DD 8.86%`).
  - **`H4_SFP_LOW_SWEEP`:** `n=14,604, avg -0.435%, PF3=$909.78 (KILLED)`, `invShort=-0.755%`.
  - **`H5_MOM_1M_CTRL`:** `n=16,519, avg -0.245%, PF3=$1,006.56 (KILLED)`, `FNG>=40 +1.003% (PF_ge40=$974.07 KILLED)`, cliff `n=15: Δ=+12.078%`.
  - **Honest verdict:** `0` standalone live-promotable Long alphas across `683` conservative global trials (`552` Long); `FNG >= 40` consistently helps `H1/H2/H3/H5` (`WATCH` inside `#48`).
- **Built & Wired Full-Engine Copy `#42–#48` ([shadowLongLab3043.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowLongLab3043.js), `data/paper_trades_long_lab_3043.json`, `/api/paper/long_lab_3043`, attached to `/api/paper/a_lab` & `#aLabTableBody`):**
  - Exact native `3040` Vanilla A-Control sizing/exits (`$1,000`, `$100×3×`, `max 10`, `8h TP1→BE`, `0.12%` RT parity + **dual `honestEquity040` `0.40%` RT + `2.0%` SL overshoot**), full 4-layer `walletAMlMonitor` (`SL_CAP_15`, `MonV2`, `M5`, `ML_BRAIN_ABORT`, `ML_STAGNANT_CUT`), seeded read-only from `data/paper_trades.json`'s `130`-trade matured brain until each book hits `25` own trades.
  - Books: `#42 Ctrl Copy`, `#43 C1 Early72`, `#44 C2 Pre-BOS 68`, `#45 S1 Short72`, `#46 C1+C2+S1 + R17 Cliff`, `#47 R18 Suite (15m proxy) + R17`, `#48 R18 (FNG>=40) + R17`.
  - **Tests:** [shadowLongLab3043.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowLongLab3043.test.js) (`4/4` PASS) · full repo **`186/186` PASS (`1.88s`)**.

---

## §115 — Phase 213 / `R19`: Ex-Ante `8h`-Normalized Negative-Funding Squeeze-Carry (`6Y 695c` Kill) vs Paired Spot+Perp Delta-Neutral Carry (`DN_NEG50_FFLIP` / `DN_NEG100_FFLIP` Survivor + Limits-to-Arb Audit)

> *Working lab notes — NOT a bible. Strictly isolated under `research/phase213_r19_exante_squeeze_carry_lab/`. Zero edits to locked/protected files (`#27–#29`, `Wallet A-Lab #1–#26`, `P1/V5`, `U1`, `Q-10K`, `stateMachine.js`, `riskEngine.js`, `aggregator.js`, `shadowCarryApex.js`, `carryAlphaEngine.js`, `shadowWalletPerpCvd.js`, `shadowWalletALab.js`, `shadowWalletU1.js`, `dailyAudit.js`, `paperLogger.js`), `research/vanilla_timing_lab/` / port `3043`, or Stage 4 `cloud_stage`.*

- **Hypothesis & Bridge (`R17/R18` → `#27–#29` Carry):** Since extreme negative funding (`<= -50bp / -100bp` normalized `8h`-equiv) creates an enormous funding transfer, test (1) **unhedged directional Long perp** (with `CORE25` `dRet24 < 0`, `FNG >= 40`, `OI up`, `BTC` hedge, inverted Short, positive-funding Short) across **`15M` exact `1m` (`178c`, `93.5M` bars)** and **`6Y 695c` (`759c`, `2021-01 → 2026-11`, `1d/1h` resolution)**; and (2) **true paired `LONG PERP + SHORT SPOT` delta-neutral carry** on **`329c` paired `perp1m + spot1m` (`196` paired coins, `30d`, `2026-11-26 → 2026-12-26`)**.
- **Part A — Directional Ex-Ante Squeeze-Carry: KILLED in `6Y 695c` (Both Sides Lose!):**
  - *In `15M` (`93.5M` `1m` bars, `0.40%` RT + `2%` SL + `15%` MTM kill, post-`R17` `ft+1m`):*
    - `EXANTE_F100_DR0` looked promising locally: `n=377(71c), WR 40.05%, SL 36.6%, tot +3.015% (dir -1.547%, fund +4.561%), t=1.35 / tDir=-0.02, PF5=$1,579.61 (DD 7.54%, k=false), 2×=$1,423.07, d1=$1,262.41, d3=$1,065.58, d5=$929.67, d10=$861.25` — **but already faded across eras (`H2_25 +7.038% / H1_26 +2.726% / Q3_26 -1.113%`)!**
    - `EXANTE_F100_FNG40`: `n=105(41c), WR 43.81%, tot +1.044% (dir -2.185%, fund +3.229%), t=0.67, PF5=$1,088.16 (DD 9.94%, k=false), 2×=$1,046.55, d1=$1,041.87, d3=$988.92, d5=$957.08, d10=$891.45, 3/3 eras (+1.371% / +0.750% / +0.927%)`.
    - `EXANTE_F100_OI_UP`: `n=525(84c), tot +1.138%, PF5=$1,337.49 (k=false), d1=$886.62 (k=true)`.
    - `EXANTE_F100_CVD14POS`: hurt (`-0.775%, PF5=$992.70 k=true`; absolute `cvd14>0` chases pumps, unlike `#27–#29`'s cross-sectional rank).
    - `EXANTE_F100_BTC_HDG`: `tot +0.118%, PF5=$1,087.48 (k=true), d1=$933.80`.
    - `EXANTE_F100_SHORT_INV` (inverted short): **`dir +2.121% (tDir=+2.30)`, `fund -3.089%`, `tot -0.968%`, `t=-1.31`, `PF5=$849.47 (k=true)`**.
    - `EXANTE_POS100_SHORT`: `n=11(5c), tot +10.562% (H2_25 +25.483% / H1_26 -1.873%), d1=$993.19`.
  - *In `6Y 695c` zero-survivorship (`759c`, `2021-01 → 2026-11`, `0` separate unseen coins since `mega_7y/1d` already covers them; `1d` bar resolution — note resolution difference vs `15M` `1m`):*
    - **`Y6_F100_DR0_2D` SLAUGHTERED:** `n=320(164c), WR 37.19%, tot -1.959% (dir -6.605%, fund +4.646%), t=-2.34, 21-23 -2.504%(n=40) / 24-26 -1.881%(n=280), PF5=$850.69 (DD 19.96%, k=true), 2×=$846.63, EX10=$843.07`.
    - **`Y6_F100_DR0_3D`:** `-1.328% (t=-1.56), PF5=$841.01 (k=true)` · **`Y6_F50_DR0_2D`:** `-1.42% (t=-2.87), PF5=$847.74 (k=true)` · **`Y6_F100_FNG40_2D`:** `-0.617% (t=-1.10), PF5=$857.90 (k=true)` · **`Y6_F100_DR0_FNG40`:** `-4.278% (t=-2.46), PF5=$842.70 (k=true)` · **`Y6_F100_DR0_BTCHDG`:** `-1.096% (t=-2.49), PF5=$847.13 (k=true)`.
    - **`Y6_F100_2D_SL20`:** `n=715(268c), tot +0.114% (dir -4.529%, fund +4.643%), t=-0.61, 21-23 -1.473% / 24-26 +0.378%, PF5=$1,168.25 (k=true), 2×=$838.76, d3=$849.63, EX10=$832.48` (1-coin 2025 lottery).
    - **`Y6_F100_SHORT_INV`:** `n=715(268c), WR 50.49%, tot -1.303% (dir +2.389%, fund -3.691%), t=-1.65, 21-23 -1.128% / 24-26 -1.332%, PF5=$837.05 (k=true)` — **BOTH unhedged directions lose after funding + costs!**
    - **`Y6_POS100_SHORT` / `Y6_POS50_SHORT` / `Y6_POS50_DRUP_SHORT`:** noise/flat (`n=20 t=0.18 $1,016.81`; `n=108 t=0.20 $1,026.02 2×=$955.13`; `n=59 t=0.05 $1,010.69 24-26=-0.396%`).
    - **Mechanism proven:** Negative funding (`<= -100bp/8h`) is an *equilibrium risk premium* compensating longs for `-4.5%..-6.6%` directional dumps. **Directional unhedged negative-funding carry (`EXANTE_F100_DR0` & variants) = `KILLED` for standalone `6Y` deployment.**
- **Part B — Paired `LONG PERP + SHORT SPOT` Delta-Neutral Carry (`196` paired coins, `30d` exact `1m`, `02/03/05/06`): GENUINE SURVIVOR WITH EXPLICIT LIMITS-TO-ARB!**
  - **Theoretical `6Y` funding-only ceiling (`basis=0, borrow=0`, NOT realized P&L — `mega_7y` lacks spot):** `n=715(268c), WR 90.21%, tot +2.753% (fund +3.153%, fee -0.40%), t=+16.81, 21-23 +2.218%(n=102) / 24-26 +2.843%(n=613), 6/6 yrs green` (`PF5=$2,669.35 DD 0.75%`; split by *current 2026* Binance margin flag — point-in-time caveat: `MARGIN_YES n=415 +2.281% WR 92.05% t=18.53 [2022:11, 2023:41, 2024:22, 2025:145, 2026:196]` vs `MARGIN_NO n=119 +3.381% t=4.30` vs `NO_BINANCE_SPOT n=200 +3.338% t=10.95`).
  - **Exact `30d` `1m` paired results (`equal-coin qty`, true `Δ=0`, `0.40%` RT fees, `B100/B200/B365` = annual short-borrow APR, live read-only `data-api.binance.vision/api/v3/exchangeInfo` `803` USDT symbols):**
    - **`DN_NEG50_FFLIP` (`<= -50bp/8h`, exit `> -10bp/8h` or `96h`, avg `1.91d`):** `61/66` (**`92.4%`**) coins `isMarginTradingAllowed: true`! On **`MARGIN_YES` ONLY (`n=165, 61c`):** **`WR 78.18%, eqQtyGross +2.953% (all), B100 +2.208%, B200 +1.947%, B365 +1.515%, F80 +1.888% (all), dayT=+6.95, H1 +2.625% / H2 +1.534%, PF10(B100)=$1,246.10 (DD 0.07%), d3=$1,178.60, d10=$1,094.51`** (`BE_APR=937.8%` on all `178`). `DN_NEG50_48H MARGIN_YES` (`n=164, 61c`): `B100 +1.952%, dayT=+7.02, PF10=$1,219.45, d10=$1,093.98`.
    - **`DN_NEG100_FFLIP` (`<= -100bp/8h`, exit `> -20bp/8h` or `96h`, avg `1.68d`):** **`MARGIN_YES` (`n=101, 45c`):** **`WR 89.11%, B100 +3.105%, B200 +2.872%, B365 +2.488%, capAdj(2×) +1.552%, dayT=+6.22, H1 +3.562% / H2 +2.280%, PF10=$1,235.25 (DD 0.11%), d3=$1,164.04, d10=$1,078.93`** (`BE_APR=1,449.14%` on all `108`).
    - **`DN_POS10/25` (Short perp + Long spot on positive funding):** dead/tiny in `30d` (`n=34 TKR40 -0.238%`; `n=4 -0.26%`).
    - **Entry latency torture (NOT a settlement-cliff race!):** `DN_NEG50_D5M MARGIN_YES B100 +2.220% (t=7.14)` · **`D15M +2.171% (t=7.44, WR 80.61%)`** · **`D60M +2.048% (t=6.64, PF10=$1,226.53, d10=$1,081.87)`** · `DN_NEG100_D60M +2.879% (t=6.01, WR 87.00%)` — `93%` of edge survives entering a full hour late!
    - **Basis-blowout force-unwind stress (`DN_NEG50_FFLIP MARGIN_YES`, `n=165`, `+2%` emergency slip):** `Stop=NONE` `0` hits `$1,243.79` · `-25%/-20%` `0` hits `$1,243.79` · `-15%` `1` hit (`CFGUSDT`) `+2.071% (t=6.52), $1,221.61 (DD 1.49%)` · `-10%` `7` hits `+1.419% (t=4.41), $1,170.21 (DD 1.30%)`.
    - **`#27` (`qv >= $65M`) overlap & utilization:** `53/165` (`32.1%`) have `perpQv24 >= $65M` (`avgB100 +2.995%`); `89/165` (`53.9%`) have `>= $30M` (`+2.900%`); avg concurrent `8.12 / 10` (`81.2%` utilized, raw max `19`) across `30.13d` (Fear regime `FNG ~13` caveat — `2025–2026` sees `3–10×` more events than `2022–2024`).
- **Three Real Limits-to-Arb Caught (Logged in `C-45..C-47`):**
  1. **Real spot-leg short squeeze (`ARKUSDT` `2026-12-15`):** `13:00Z` basis `-0.36%` → `16:00Z` perp `0.1432` vs spot `0.3138` (`basis -54.37%`, `16:17Z` `wickMAE=-101.94%, closeMAE=-99.77%, 169` consecutive `>25%` dislocation bars, `maxSpotUp=+236.81%`) → converged next morning `02:00Z` (`-1.56%`). Also `CKBUSDT` `+118.24%/+124.92%` spot spikes (`2/165` trades `>100%`, `3.37% >50%`, `15.17% >25%`). Requires **2×+ collateral buffer + cross-margin/hard basis unwind**, halving ROC (`DN_NEG50` `capAdj 2× = +1.104%` on `MARGIN_YES`; `DN_NEG100` `+1.552%`).
  2. **Tiny `1m` spot liquidity:** `DN_NEG50_FFLIP` median `1m` spot entry quote vol = **`$3.57k`** (`69.66% < $10k`; `DN_NEG100` `$6.31k`, `59.41% < $10k`; `D60M` `$2.48k`). Small-capacity (`$500–$5k` maker/TWAP slice), NOT large market orders.
  3. **Unobservable borrow inventory & hourly APR:** `sapi/v1/margin/next-hourly-interest-rate` and `priceIndex` return `HTTP 400 -2014` without API keys; `isMarginTradingAllowed: true` does NOT guarantee borrow pool availability during a squeeze.
- **Exact Sample Math Verified:** `1000CHEEMSUSDT` (`4h`), `ACEUSDT` (`1h`, `2026-11-26` `+8.178%` fund, `-0.415%` basis, `+6.811%` net; `2026-11-27` `+9.911%` fund, `-1.018%` basis, `+7.94%` net) — zero double-counting, exact `ft+1m` ex-dividend timestamps.
- **Verdict:** **Directional `EXANTE_F100_DR0` = `KILLED` (`6Y 695c`).** **`DN_NEG50_FFLIP` / `DN_NEG100_FFLIP` (`MARGIN_YES` delta-neutral) = `WATCH / TOP NEW CANDIDATE` for an *isolated read-only paper shadow* logging public spot+perp book depth + `B15/B100/B200/B365` borrow-APR ladder** (do NOT deploy real money or modify `#27–#29` without live borrow-availability/inventory verification across a non-Fear regime).

---

## §116 — Phase 214 / `R20`: 6-Year Real `Spot+Perp 1h` Destroy-and-Rebuild (`1,123` Windows, `0` Failed), `99.46% WR` Mirage Caught & `CAP50` Classic `2.5×` Rebuild

> *Working lab notes — NOT a bible. Strictly isolated under `research/phase214_dn_destroy_and_rebuild/` (`event_cache/` cached permanently). Zero edits to locked/protected files, port `3043`, or Stage 4 `cloud_stage`.*

- **Data Expansion (`00`/`02`, zero keys, `failed=0`):** Fetched **`1,123` real Binance `spot 1h` + `perp 1h` windows (`2021-01 → 2026-11`, `230.2s`, `31` empty spot)** covering **`2,452` `NEG <= -50bp/8h` `MARGIN_YES` events (`258c`: `2021:94, 2022:98, 2023:164, 2024:145, 2025:903, 2026:1048`)** and **`533` `POS >= +30bp/8h` events (`97c`: `2021:487, 2022:1, 2024:19, 2025:25, 2026:1`)**. Excluded/caveat: `1,624` `NEG <= -50bp` events on non-`TRADING` or perp-only coins (`PIPPIN, RIVER, MYX, SOON, M, IP, ICNT, BTW, H, DOOD, AIA, AIOT` + delisted `BLZ, XEM, STMX, UXLINK`).
- **Round 1 — `30d` Deep Crack Autopsy (`01`) + Live Cross-Venue Probe (`04`/`05`):**
  - **`basis0` structural split discovered (`30d 1m`):** `<-4%` `n=17 +9.442% WR 100%` · `-4..-2%` `n=31 +2.448% WR 100% (0% sp>25%)` · `-2..-1%` `n=52 +2.151% WR 96.15%` · `-1..0%` `n=62 +0.279% WR 50%` · `>=0%` `n=3 -0.382% WR 0%`.
  - **Interval split (`30d 1m`):** Works across ALL intervals (`1h`: `n=45 +3.702%`, `4h`: `n=106 +1.676% t=4.48`, `8h`: `n=14 +1.436% t=3.90`; stable-interval `n=157 +1.816%`).
  - **`1h TWAP` (`12×5m`, sqrt impact):** `\$1k/leg` `imp=0.054%, net=+2.355%` · `\$5k/leg` `imp=0.083%, net=+2.326%` · `\$25k/leg` `imp=0.148%, net=+2.261% (9.73/24 thin slices)`. Sweet spot: `\$1k–\$10k/leg`.
  - **Live spot spread crack (`04`, `C-48`):** Extreme-funding alts show `24–57 bp` Binance spot bid-ask spreads (`ID 57.14bp, POWR 47.73bp, ZRX 45.39bp, DIA 32.85bp, HYPER 28.17bp, MEME 24.21bp`) vs `FRAX 6.91bp, EDEN 9.52bp` → crossing taker spread adds `+0.50%–1.00%` RT unless using maker limits / spread cap.
  - **Cross-venue `Binance vs Bybit` perp-vs-perp (`05`, `32` paired perps, `60d`, zero borrow):** `RAW_MISS` / killed at `1h` delay (`XV_25_FF10`: `n=90, h=7.69h, basis=-0.019%, fund=+0.037%, M20=-0.182%, T44=-0.422%, WR 3.33%, t=-15.13`; `XV_50_FF10`: `n=37, WR 0%, T44=-0.498%, t=-12.93`; `XV_50_48H`: `T44=-0.591%`). Verified raw `BTWUSDT` intervals/rates cleanly — HFT eats borrow-free perp spreads in hours; borrow friction is *why* spot+perp persists.
- **Round 2 — `6Y` Real `Spot+Perp 1h` Destroy Attempt (`03`/`06`): Caught the `99.46% WR` Mirage (`C-49`)!**
  - Unpenalized `NEG50_B1_FF10` (`<= -50bp/8h, basis0 <= -1.0%, FFLIP > -10bp/96h`): `n=1,111 (183c), WR 99.46%, B100 +3.154% (b=+0.994%, f=+2.872%), dayT=+24.46, 21-23 +3.639% / 24-26 +3.086%, FNG<40 +3.162% / >=40 +3.139%, 6/6 yrs +2.88%..+4.12%, PF10=\$8,615.72 (DD 0.10%, EX10=\$4,911.55)` (`NEG50_B2_FF10`: `n=547, WR 100%, +4.893%`; control `basis0 > -1.0%`: `n=2,011, WR 58.58%, +0.871%, F150=-0.229%`; strict `fjt > eh`: `+3.122%, t=+30.20, 6` losers).
  - **Missing borrow-pool stress (drop top `10/20/30/50%` best funding trades):** `Drop 50% (n=556)`: **`+1.087%, WR 98.92%, t=+25.46`**.
  - **Extreme borrow/cost stress (`NEG50_B1_FF10` strict):** `B365/F40 +2.294%` · `B500/F40 +1.872%` · `B1000/F40 +0.310% (t=+3.55)` · `B2000/F40 -2.814%` · `B365/F150 +1.194% (t=+12.38)`.
  - **BUT naive two-wallet margin BLOWS UP (`06`):** `26` spot-side `liq10` (`2.0×`) & `7` `liq15` (`2.5×`, `0` perp-side!): `TNSR +311.96% (wCB -0.51%)`, `ENSO +226.23% (wCB -7.77%)`, `RARE +222.45% (wCB -23.56%)`, `TRB +167.18%/+140.80% (wCB -27.5%/-24.7%)`, `RE +150.87% (wCB -3.19%)`, `MAGIC +130.70% (wCB -5.58%)`. Charging liquidation wipeouts collapsed `2.0×` `\$10k` to **`\$10,021` (`-50%` pen, `DD 28.36%, SRm 0.04`)** or **`\$3,587` (`-100%` pen, `CAGR -15.92%, DD 68.96%, SRm -0.75`)**!
- **Round 3 — Rebuild (`07`/`08`, `\$10k` start, `1h` gap-aware, next-bar open + `1.5%` emergency slip!):**
  - **Classic Two-Wallet `2.5×` + `SPOT_CAP +50%` + `BASIS_SL -15%` (`N50_B1_CAP50_96`, `0` single-bar gaps in `6Y`!):**
    - **`6Y` (`2021–2026`, `n=744, util=6.64%`):** `B100/F40` **`\$20,004.16 (CAGR 12.45%, DD 0.93%, SRm 2.22, 60/71m, EX10=\$16,527.07)`** · `B200/F100` **`\$15,454.74 (CAGR 7.64%, DD 1.08%, SRm 2.05, 53/71m, EX10=\$13,333.89)`** · `B365/F150` **`\$11,678.84 (CAGR 2.66%, DD 1.99%, SRm 1.34, 41/71m)`**.
    - **`2025–2026` (`1.91Y`, `n=601, util=17.39%`, `0` gaps):** `B100/F40` **`\$18,121.62 (CAGR 36.43%, DD 0.71%, SRm 5.06, 23/23m)`** · `B200/F100` **`\$14,666.27 (CAGR 22.15%, DD 0.74%, SRm 4.59, 22/23m)`** · `B365/F150` **`\$11,635.87 (CAGR 8.24%, DD 1.02%, SRm 2.83, 20/23m)`**.
    - **`N100_B1_CAP50_168` (`2025–2026`, `n=416, util=15.38%`, `0` gaps):** `B100/F40` `\$17,500.22 (CAGR 33.97%, DD 0.41%, SRm 4.87, 22/23m)` · `B200/F100` `\$14,921.61 (CAGR 23.26%, DD 0.51%, SRm 4.56, 22/23m)` · `B365/F150` **`\$12,442.94 (CAGR 12.10%, DD 0.68%, SRm 3.73, 21/23m)`**.
    - **Flat `basis0` plateau (`6Y`, `0` gaps across all):** `-0.50%` `\$19,608 (SRm 2.29)` · `-0.75%` `\$19,547 (SRm 2.22)` · `-1.00%` `\$20,004 (SRm 2.22)` · `-1.25%` `\$19,666 (SRm 2.20)` · `-1.50%` `\$19,440 (SRm 2.24)` · `-2.00%` `\$18,635 (DD 0.47%, SRm 2.26)`.
    - **Exact `30d 1m` parity (`N50_B1_CAP50_96`, `n=111`):** `{"CAP50":5,"TIME":22,"FF":84}`, `B100/F40 +2.317% (WR 91.89%, roc2.5×=+0.927%/tr)`, `B200/F100 +1.420% (WR 69.37%)`.
  - **Classic Two-Wallet `2.0×` + `SPOT_CAP +35%`:** hit `2` single-bar `1h` gaps (`HYPERUSDT 2025-07-10 +94.87%`, `YGGUSDT 2023-08-07 +83.03%`) → `N50_B1_CAP35_96` `B100/F40 \$20,207.68 (DD 5.07%, SRm 1.78)`; `N100_B1_CAP35_168` `B365/F150 \$12,040.80 (DD 5.46%, SRm 0.95)`.
  - **`POS30` (`LONG spot + SHORT perp`, zero borrow):** `6Y` `n=477 (466 in 2021!)`, `+0.583% (B100=B365, F80=+0.183%, F150=-0.517%)`. Combining `POS30 + N50_B1` slightly **hurt** at `F100` (`\$15,836` vs `\$16,091`) because `CAP35` stopped out on `2021` bull pumps → drop `POS30` at `F100`.
  - **Unified Portfolio Margin (`1.5×`, `BASIS_SL -15%`, `0` gaps):** `UNIF_N50B1_96` `B100/F40 \$38,671.89 (CAGR 25.72%, DD 1.59%, SRm 2.32, EX10=\$27,292)` · `UNIF_N50B1_168` `B100/F100 \$29,853.16 (CAGR 20.33%, DD 1.69%, SRm 2.23, 6/6 yrs green: +\$62/+\$481/+\$647/+\$591/+\$5,671/+\$12,400)`. **Caveat (`C-50`):** Binance PM requires `\$100k+` equity and applies `0–50%` mid-cap collateral haircuts — NOT modeled here.
- **Verdict:** **`N50_B1_CAP50_96` & `N100_B1_CAP50_168` (`2.5×` Classic Two-Wallet + `SPOT_CAP +50%` + `BASIS_SL -15%` + `basis0 <= -1.0%`) = STRONGEST NEW CANDIDATE (`WATCH` → ready for isolated live read-only paper shadow logging live public spot+perp bid-ask spreads, `\$1k/\$5k` depth, `CAP50`/`BSL15` exits, and `B100/B200/B365` APR ladder).** Zero real capital until live borrow inventory/APR + real maker fill rates are logged.

---

## §117 — Phase 215 Sizing/Plateau Lab + Live Isolated Shadow Suite `#49–#51` (`shadowDnBasisCarry.js`)

> *Working lab notes — NOT a bible. Zero locked/protected files touched (`git status --short` clean on all 10 protected files), port `3043` (`HTTP 200`) and Stage 4 `cloud_stage` untouched.*

- **Phase 215 (`research/phase215_dn_capacity_sizing_and_overlay/01_phase215_sizing_qv_and_conviction.mjs`, `6Y` real `1h`, `2.5×` Classic, `0` gaps everywhere):**
  - **Slot-sizing frontier (`N50_B1_CAP50_96`):**
    - `max 10 (10%)`: `6Y B100/F40 \$20,004 (CAGR 12.44%, DD 0.93%, SRm 2.22)` · `6Y B200/F100 \$15,455 (7.64%, DD 1.08%, SRm 2.05, util 6.64%)` · `25–26 B200/F100 \$14,666 (22.15%, DD 0.74%, SRm 4.59)`.
    - `max 6 (16.7%)`: `6Y B200/F100 \$20,480 (12.89%, DD 1.79%, SRm 2.07)` · `25–26 \$18,772 (38.97%, SRm 4.68)`.
    - **`max 5 (20%)`:** `6Y B100/F40 \$37,428 (25.00%, DD 1.86%, SRm 2.33)` · **`6Y B200/F100 \$23,070 (15.18%, DD 2.15%, SRm 2.12, util 12.48%)`** · **`25–26 \$20,784 (46.56%, DD 1.49%, SRm 4.92)`**.
    - `max 4 (25%)`: `6Y B200/F100 \$26,610 (18.00%, DD 2.68%, SRm 2.20)` · `25–26 \$23,362 (55.80%, SRm 5.25)`.
    - `max 3 (33.3%)`: `6Y B200/F100 \$34,145 (23.08%, DD 3.58%, SRm 2.22)` · `25–26 \$28,719 (73.54%, DD 2.48%, SRm 5.30)` *(single un-stopped delisting/withdrawal-halt hits `3×` harder — prefer `max 5–10` or `2×` conviction cap)*.
  - **Spot liquidity plateau (`max 5, B200/F100`):** `>=\$0M \$23,070 (SRm 2.12)` · `>=\$2M \$23,117 (2.12)` · `>=\$5M \$22,912 (2.12)` · `>=\$10M \$21,286 (2.17)` · `>=\$20M \$18,669 (2.08)`.
  - **Conviction scaling (`max 10 base, B200/F100`):** Equal `1×` `\$15,455 (SRm 2.05)` vs **`2×` if `basis0 <= -2%` `\$22,061 (CAGR 14.32%, DD 1.21%, SRm 2.15, util 9.43%)`** vs `2×` if `r8h <= -100bp` `\$21,707 (SRm 2.06)`.
  - **Exit ridge (`max 5, B200/F100`, `0` gaps across all):** `ff-20_96h \$22,757 (SRm 2.06)` · `ff-10_72h \$23,068 (2.08)` · `ff-10_96h \$23,070 (2.12)` · `ff-10_168h \$23,627 (2.07)` · `ff-10_240h \$23,279 (2.07)` · `ff-5_168h \$23,007 (2.12)` · `ff0_168h \$19,749 (2.17)`.
  - **Delisted sample check:** `BLZUSDT, XEMUSDT, STMXUSDT = { status: "BREAK", isMargin: false }`, `UXLINKUSDT = HTTP_400`.
- **Built & Wired Isolated Live Shadow Suite `#49–#51` ([shadowDnBasisCarry.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowDnBasisCarry.js), `data/paper_trades_dn_basis_carry.json`, `/api/paper/dn_basis_carry`, attached to `/api/paper/a_lab` & `#aLabTableBody` modal):**
  - Books (`\$10,000` each, `2.5×` Classic, `max 10`, equal-coin qty `Δ=0`, live side-of-book `l2_depth_20` VWAP fills for `\$1k` & `\$5k`, settled-only `fapi/v1/fundingRate` minute-bucket dedupe, `24h` post-close cooldown, `B100/B200/B365/MakerB100` parallel equity ladders, `fail-closed` margin check): `#49 DN_N50_B1_CAP50_96`, `#50 DN_N100_B1_CAP50_168`, `#51 DN_N50_B1_SP20_CAP50` (`spotSpread <= 20bp`).
  - **Tests:** [shadowDnBasisCarry.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowDnBasisCarry.test.js) (`4/4` PASS — caught & fixed close-bar re-entry churn bug!) · full repo **`190/190` PASS (`1.76s`)**.
  - **First live poll (`2026-12-30T01:17:32Z`, `err: null`, `512` margin symbols, `3040` restarted w/ `LIVE_TAPE_VERSION=v2_2`):**
    - `#49` & `#50` opened `FRAXUSDT` (`r8h -166.05bp, b0 -1.80%, spSpr 13.70bp, l2_1k 0.96bp, l2_5k 9.69bp`), `IDUSDT` (`r8h -134.76bp, b0 -1.13%, spSpr 116.28bp!!, l2_1k 0bp, l2_5k 2.14bp`), `ZRXUSDT` (`r8h -110.25bp, b0 -3.28%, spSpr 27.40bp, l2_1k 2.33bp, l2_5k 17.98bp`).
    - `#51` (`SP20`) opened **only `FRAXUSDT`** — cleanly filtering `IDUSDT (116.28bp)` and `ZRXUSDT (27.40bp)`! `HYPERUSDT (-0.60%)` and `MEMEUSDT (-0.38%)` cleanly blocked by `basis0 <= -1.0%`.

---

## §118 — Phase 216: 10-Vector Nuclear Torture on `DN_N50/N100_B1_CAP50` (`EX-TOP-30`, `DSR 99.99%`, 2D Death Contour & Black-Swan `C-51`!)

> *Working lab notes — NOT a bible. Strictly isolated under `research/phase216_nuclear_torture_dn/01_nuclear_destroy_dn.mjs`. Zero locked/protected files touched.*

- **9 Titanium Passes (`6Y` real `spot+perp 1h`, `2.5×` Classic, `0` single-bar gaps baseline):**
  1. **`EX-TOP-30-COINS` (portfolio re-sim, `B200/F100`):**
     - `N50 max10`: `ex0 \$15,455` · `ex10 \$13,334 (SRm 2.02)` · `ex20 \$12,271 (1.73)` · **`ex30 \$11,509 (SRm 1.46, DD 1.05%)`**.
     - `N50 max5`: `ex0 \$23,070` · `ex10 \$17,611 (2.04)` · `ex20 \$14,986 (1.62)` · **`ex30 \$13,157 (SRm 1.47, DD 2.09%)`**.
     - **`N100 max5`**: `ex0 \$24,649` · `ex10 \$18,159 (2.15)` · `ex20 \$15,525 (2.00)` · **`ex30 \$13,858 (SRm 1.90, DD 1.10%)`**.
     - *Nuclear `N50 max5 B365/F150`:* `ex0 \$13,639 (1.36)` · `ex10 \$11,199 (0.70)` · `ex20 \$10,157 (0.11)` · `ex30 \$9,485 (-0.40)`.
  2. **Regime / Quarterly Stability (zero Simpson's paradox):** `BTC30<0` `n=690 +0.682% (WR 74.2%)` · `BTC30>=0` `n=423 +0.613% (70.9%)` · `2021–23 +0.596%` · `2024–25 +0.617%` · `2026 +0.692%` · **`20/23` quarters positive (`2023Q2→2026Q4` = 100% green!)**; worst 3Q: `2021Q3 -0.409% (n=3)`, `2022Q2 -0.103% (n=6)`, `2023Q1 -0.012% (n=10)`. *(Caveat: `vix_fred.json` unavailable — `VIX` split `n=0`, not claimed.)*
  3. **Execution Hell (`max5, B200/F100`):** `CAP FREEZE +2h/+4h/+6h`: `\$25,504 (0 gaps)` / `\$23,532 (1 gap, DD 10.2%)` / `\$21,568 (2 gaps, DD 10.1%)` · `ENTRY +4h/+8h/+12h/+24h`: `\$18,219` / `\$15,485 (1 gap)` / `\$16,238` / `\$13,290 (1 gap)` · `MISSED FF +4h/+8h`: `\$22,115 (SRm 2.12)` / `\$21,294 (SRm 2.07)` · `WORST-WICK CAP (simultaneous spotHi/perpLo + 2% slip)`: **`\$11,940 (CAGR 3.04%, DD 15.07%, SRm 0.46)`** · **`INVERTED (S-perp + L-spot)`**: **`\$769.13 (CAGR -35.19%, DD 92.31%, SRm -2.61)`**.
  4. **2D Death Contour (`6Y, max5`):** `N50_B1_CAP50_96` survives up to `2.0% RT + 365% APR (\$10,317)` and `1.0% RT + 750% APR (\$10,135)`; dies at `>=2.5% RT + 200% APR (\$9,988)` or `1,000% APR`. **`N100_168` is tougher:** survives `2.0% RT + 500% APR (\$11,470)` and `3.0% RT + 200% APR (\$11,519)`.
  5. **`100`-seed Tie-Break Shuffle (`C-27`):** `min \$22,574 · med \$22,838 · max \$23,073` (`2.2%` total range over `6Y`).
  6. **`DSR` & `14d` Block Boot (`5,000` draws):** `DSR (6Y, 71mo) N200=99.99% / N500=99.96%` · `DSR (25–26, 23mo) N200=99.96% / N500=99.92%` · `P(mean>0)=100%`, `P(SR>=1.5)=100%`.
  7. **Perp-crash safety (`2.5×` = `-95%` liq floor):** worst 3 were `STOUSDT -79.10% (FF)`, `LUNAUSDT 2022-05-12 -76.03% (CAP)`, `SOPHUSDT -60.47% (FF)` — `0` perp liquidations. Live `#49` history: `FRAXUSDT (n=6, +0.621%, 6/6 FF)`, `IDUSDT (n=6, +0.801%, 6/6 FF)`, `ZRXUSDT (n=0)`.
- **1 Real-World Achilles' Heel Exposed (`C-51` — Black-Swan Wipeout MC, `2,000` trials, `-100%` slot loss at `p_wipe`):**
  - `N50` avg edge per `2.5×` slot is `+0.65%`, so **`p_wipe >= ~0.65%` (~1 in 154 trades) zeroes EV**:
    - `p=0.5%`: `max10` med `\$12,118 (pLose 33.9%, pRuin50 0.55%)` · `max5` med `\$13,836 (pLose 34.2%, pRuin50 11.7%)` · `max3` med `\$9,820 (pLose 51.6%, pRuin50 36.8%)`.
    - `p=1.0%`: ALL tiers lose (`max10 \$6,449 pLose 93.2%` · `max5 \$4,770 pRuin50 76.1%` · `max3 \$4,361 pRuin50 92.9%`).
- **Verdict: `KEEP & TRACK #49–#51` (STRONGEST REAL-DATA STATISTICAL EDGE IN THE LAB OUTSIDE `#27–#29`, *with strict engineering guardrails*):** Never use `max 3 (33%)`; prefer **`max 10 (10%)` + `N100_B1_CAP50_168` (`#50`)** + **`SP20`/maker fills (`#51`)** + **zero monitoring-tag/delisting-risk tokens** to push `p_wipe` far below `0.5%` and keep RT costs `<= 1.0%`.

---

## §119 — Phase 217: Direct `STRONG_LONG` & `STRONG_SHORT` Execution Lab (`18M` Real-OI + Exact `1m` + `3.5Y` Blind `2021–2024`) & Live Shadow Suite `#52–#56`

> *Working lab notes — NOT a bible. Refocused 100% on direct `STRONG_LONG` & `STRONG_SHORT` execution per user request. Zero locked/protected files touched (`stateMachine.js`, `paperLogger.js`, `#1–#26`, `#27–#29`, `#30–#34`, `#35–#37`, `#38–#41`, `#42–#48`, `#49–#51`, port `3043` all untouched).*

- **Live Audit Ground Truth (`data/paper_trades.json` & `data/paper_trades_vanilla_ml.json`):**
  - `WA_CTRL`: `STRONG_LONG` `n=73 (WR 63%, PF 1.16, +0.34%, sum +25.0%, avgSl 2.87%, avgTp2 8.46%, BE_STOP 22/73)` · `ex-MEXC (n=17) +24.3% (+1.43%/tr)` vs `MEXC (n=56) +0.7% (+0.01%/tr)`. `STRONG_SHORT` `n=18 (WR 50%, PF 0.62, -1.74%, sum -31.2%, avgSl 6.89%, HARD_SL avg -14.12%)` · `ex-MEXC (n=6) +22.6% (+3.77%/tr)` vs `MEXC (n=12) -53.9% (-4.49%/tr)`.
  - **`MAGMAUSDT` `STRONG_SHORT` root-cause catches:** `2026-12-28` entered with `+35.2%` raw SL during `SHORT_COVERING (oiChg -8.96%)` (`net -35.34%`!); earlier `MAGMAUSDT` shorted at `zScore = -3.36` (`-7.07%`).
  - Live `#35 → #36 → #37` on `STRONG_LONG`: `#35 BLIND (n=29)` `PF 0.48, -1.60% (-46.46%)` → `#36 ML 8h (n=31)` `PF 0.65, -0.83% (-25.58%)` → **`#37 ML 24h NO-BE (n=31)` `PF 1.01, +0.04% (+1.16%, TP2 doubled 6→11, HARD_SL halved 8→4)`**. On `STRONG_SHORT`: `#35 -27.52% (PF 0.41)` → `#37 -7.04% (PF 0.73)` (`PLAY +11.28%, MAGMA +9.72%` saved; `BANANA` cut early `-12.83%/-16.87%`).
- **`18M` Real-OI (`01`, `184c`, `SL=50/40c`, `SS=80/46c`) + Exact `1m` Intrabar (`02`, `H2_25+H1_26`, `hit1m=61`, `SL`-before-`TP`, same-minute limit fill check):**
  - **`STRONG_LONG` (`18M 1h` → Exact `1m`):**
    - `BASE_8H_BE (#35)`: `1h PF 1.02 (+0.070%, \$1,002)` · **`1m n=24 PF 0.94 (-0.172%, \$995.38, DD 5.25%)`**.
    - `ML_8H_BE (#36)` `1h \$975.67` · `ML_24H_NOBE (#37)` `1h \$985.94` (MonV2>=0.55 choked winners on clean Binance).
    - `48H_NOBE`: `1h PF 1.26 (+1.257%, \$1,061)` · `1m PF 1.02 (+0.105%, \$1,001)`.
    - `48H_FIX_SL12_TP25`: `1h PF 1.63 (+3.148%, \$1,163)` · `1m PF 1.26 (+1.335%, \$1,030)`.
    - `48H_LIM15 (4h wait, maker 0.25% RT)`: `1h PF 2.00 (+3.925%, t=2.36, 3/3 eras)` · **`1m n=23 WR 56.5%, PF 1.59 (+2.709%, \$1,062, d1=\$1,015, H2_25 +0.62%/H1_26 +4.62%)`** (even `taker 0.40%` `PF 1.55`, `2×` cost `PF 1.33`).
    - **`48H_LIM15_SL12_TP25`**: `1m n=23 WR 56.5%, PF 2.00 (+3.919%, t=1.30, \$1,091.64, DD 5.41%, H2_25 +0.49% / H1_26 +7.06%)`.
    - **`48H_LIM15_SL12TP25_fr>-2bp`**: `1m n=18 WR 61.1%, PF 3.06 (+6.249%, t=1.80, \$1,116.61, DD 2.93%, d1=\$1,037.85, H2_25 +3.47% / H1_26 +9.03%)`.
    - `INVERTED (SHORT)`: crushed (`1h 8h PF 0.43, -3.048%, t=-2.22, \$857`).
  - **`STRONG_SHORT` (`18M 1h` → Exact `1m`):** **`0 / 30` SHORT executions profitable!** (`BASE_8H_BE`: `1h PF 0.50, -2.478%, t=-2.41, \$816`; `1m PF 0.77, -0.986%, \$962`; best `SHORT` was `48H_SLCAP12 1h \$857`). **Root cause (`C-52`):** **`80 / 80` (`100%`!) of `STRONG_SHORT` triggers fired with `zScore < 0` (already dumped below VWAP!)** — `NO SHORT_COVERING` actually made it worse (`n=13, PF 0.24, -8.54%`)!
    - **`INVERTED (BUY LONG!)`:** `18M 1h INV_8H`: **`n=80, WR 52.5%, PF 1.73, +1.900% (t=+2.05, \$1,158.99, DD 3.88%)`** · `1m INV_8H_LIM10`: **`n=33, WR 51.5%, PF 1.57, +1.755% (t=+1.54, \$1,057.28, DD 2.69%, d1=\$1,019, H2_25 +3.15% / H1_26 +0.08%)`**.
- **Blind `3.5Y` Out-of-Sample (`2021–2024`, `386` coins, `03`/`04`, `oiUsd=0` caveat):**
  - **`STRONG_LONG` structural proxy (`n=21,975`, relaxed `longScore >= 58` since `oi=0` strips 25pt):** monotonic execution lift confirmed! `BASE_8H_BE PF 0.65 (-0.684%)` → `48H_NOBE PF 0.68 (-1.368%)` → `48H_LIM15 (.40) PF 0.73 (-1.180%)` → `48H_FIX_SL12_TP25 PF 0.89 (-0.460%)` → **`48H_LIM15_SL12TP25 PF 0.96 (-0.189%, +1.18% lift vs 48H_NOBE, 2021 +0.57% / 2023 +0.01%)`**. **Honest catch:** `fr > -2bp` did NOT beat `fr <= -2bp` in `2021–2024` (`PF 0.74` vs `0.87`) — kept strictly as an A/B challenger (`#54` vs `#53`).
  - **`STRONG_SHORT` (`n=49, 39c` exact `stateMachine` match!):** **`SHORT` lost `4/4` blind years (`BASE_8H_BE PF 0.23, -3.61%, t=-2.12, \$839`; `48H_NOBE PF 0.15, -8.49%, t=-4.34, \$662`)!** **`INVERTED (LONG)` won ALL `4/4` blind years AND passed `ex-2022` + `drop1/3`:** `INV_8H_RAW PF 2.87 (+2.78%, d1=\$1,092, d3=\$1,044, ex22 PF 2.50 +2.23%)` · `INV_8H_LIM10 PF 2.09 (+1.47%, d1=\$1,037, d3=\$1,009, ex22 PF 2.15 +1.55%)` · `INV_24H_RAW PF 3.78 (+5.36%, t=+2.02, EX10=\$1,006, ex22 PF 5.54 +5.65%)`.
- **Built & Deployed Isolated Live Shadow Suite `#52–#56` ([shadowSlSsExecLab.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowSlSsExecLab.js), [shadowSlSsExecLab.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowSlSsExecLab.test.js) `4/4` PASS, full repo `194/194` PASS, `/api/paper/sl_ss_exec_lab`):** `#52 SLSS_CTRL_BLIND`, `#53 SL_LIM15_SL12TP25_48H`, `#54 SL_LIM15_FR_48H`, `#55 SS_INV_LONG_8H_LIM10`, `#56 SLSS_COMBO_EX_MEXC`.






---

## §120. Phase 218 — Isolated `STRONG_LONG` & `STRONG_SHORT` Deep Cook (`130/130` Exact `1m`, `INV_8H_LIM_0.5ATR` `6Y` Survival, `C-53`/`C-54`)

> *Working lab notes — NOT a bible. 100% isolated inside `research/phase218_isolated_sl_ss_deep_cook/` (`0` edits to `server.js`, `src/engine/scanner.js`, `public/app.js`, any locked/protected file, `#52–#56`, or port `3043` so the user's parallel chat stayed untouched).*

- **Data Loader Catch (`C-54`):** Fixed `token_scanner_90d_oos/chunks_1m` & `token_scanner_90d/chunks_v2` loader from `.json.gz` → uncompressed **`c1/c2/c3/${sym}.json`**, achieving **`hit1m=130, miss1m=0` (`100.00%` exact `1-minute` intrabar parity across all `18` months, `2025-07` → `2026-12`!)**. Also logged `MARSCOINUSDT:2026-09` month-boundary difference (`01_` `96h` load `n=47` vs `04_` `52h` load `n=46`).
- **Full `18M` Exact `1m` Plateau — `STRONG_LONG` (`n=50`, `100%` `REAL_MOMENTUM`, `SL`-before-`TP`, `5,000`-draw paired boot vs `#52`):**
  - `BASE_8H_BE (#52)`: `n=50, WR 56%, PF 1.07, +0.185%, t=0.24, \$1,008.17 (DD 5.25%), d1=\$990.45, d3=\$962.43, EX10=\$907.94 | -2.07/+1.43/+0.51` (`DSR(M=24)=3.4%`).
  - Smooth pullback limit plateau (`48H_NOBE`, `0.25%` maker RT, `4h` wait): `RAW 0%` `PF 1.26 (+1.257%, \$1,061.05, P>B 79.12%)` → `LIM05` `PF 1.45 (+1.977%, P>B 93.38%)` → `LIM10` `PF 1.85 (+3.42%, t=2.12, P>B 99.58%)` → `LIM15` `PF 1.99 (+3.909%, t=2.35, \$1,197.13, P>B 99.86%, 3/3 eras +0.62/+4.62/+5.06)` (taker `0.40%` still `PF 1.94, +3.759%, P>B 99.84%`; wait `2h` vs `4h` vs `8h`: `PF 2.00 / 1.99 / 1.99`) → **`LIM20` `n=45, WR 64.44%, PF 2.26, +4.389%, t=2.74, P>B 99.96%, \$1,214.22 (DD 4.87%), EX10=\$971.72 | +1.01/+4.67/+5.71`** → `LIM25` `PF 2.27 (P>B 100%)` → `LIM30` `PF 2.04 (P>B 99.96%)`. Dynamic `0.5×ATR`: `PF 1.83 (+3.211%, P>B 99.94%, 3/3 eras)`.
  - Smooth `SL/TP` plateau (`48H_LIM15`): `SL8/TP16` `PF 1.50 (\$1,106.56)` → **`SL10/TP20` `n=47, WR 55.32%, PF 2.19, +4.813%, t=2.33, P>B 99.94%, \$1,247.65 (DD 5.74%, EX10=\$964.30, DSR(M=24)=65.32%)`** → **`SL12/TP25 (#53)` `PF 2.14, +4.709%, t=2.03, P>B 99.68%, \$1,240.68 (DD 5.41%, 2× cost PF 1.85 \$1,200.25, DSR(M=24)=56.85%)`** → `SL15/TP30` `PF 2.12 (\$1,274.91, DD 8.22%)` · `72H/96H` `\$1,267.83 / \$1,268.73`.
  - **Funding split inside `#53` (`04_`, `n=46`):** `fr <= -2bp (n=7)` `WR 28.57%, PF 0.22, -6.798%` vs **`fr > -2bp (#54, n=39)` `WR 61.54%, PF 3.07, +6.955% (+3.47/+9.03/+7.56)`** (`5k-perm p=0.009`; `01_ n=40`: `PF 3.01, +6.723%, t=2.76, \$1,301.70, DD 2.93%, 2× cost PF 2.64 \$1,272.81, DSR(M=24)=80.07%`). Works in both `chg24 8..15%` (`PF 2.45, +5.794%`) & `>=15%` (`PF 1.79, +3.539%`), and `btc4h <= 0` (`PF 2.65`) & `> 0` (`PF 1.63`). **Caveat:** `2021–24 oi=0` proxy did not replicate `fr > -2bp` — keep A/B `#53` vs `#54` paper-only until forward `n` builds.
- **Expansion Catch (`C-53`, `02_`/`03_`, `18M` real-OI `1h`):** Loosening `STRONG_LONG` kills it! `SL_S65 (n=12,604)`: `-0.804%, t=-12.55, \$0.54` (`LIM15+SL12 -0.58%, t=-2.95`). `SL_S70 (n=9,823)`: `-0.824%, t=-11.42, \$1.28`. `SL_S75 (|chg24|>=4%, bypassing waterfall, n=439)`: `48H_LIM15_SL12 +0.43% (DD 38.59%)` — dominated by `312` `fr <= -10bp` traps (`PF 1.00, -0.019%, DD 41.15%`). Even inside the waterfall, `CHG4_8 fr>-2 (n=14)` lost `-4.169% (PF 0.41, 0/3 eras)`. Exact `CHG8+` `fr>-2 (n=39)`: `PF 2.90, +6.394%, t=2.59, \$1,276.85 (DD 2.93%, 3/3 eras)`. **Verdict: do NOT loosen `|chg24|>=8%` or bypass `REAL_MOMENTUM`.**
- **Full `18M` Exact `1m` (`n=80`) + Blind `2021–2024` (`n=48`, `oi=0` caveat) — `STRONG_SHORT` & `INV_8H_LIM_0.5ATR` BREAKTHROUGH:**
  - **Original `SHORT` dead:** `18M 1m BASE_8H_BE (#52)` `PF 0.53, -2.153%, t=-2.13, \$837.88 (DD 17.02%, DSR(M=12)=0.01%)` · `48H_SLCAP12` `PF 0.75, -1.817%`. Blind `2021–24`: `PF 0.23, -3.608%, t=-2.12, \$838.90`.
  - **6 classic above-VWAP short repairs (`02_`/`03_`, `18M` real-OI) ALL lost (`WATCH` low-priority, `0` strong conditional wins across `48h/72h/96h`, `btc4h`, `greenBr`, `dRet24`, `fr`):** `SS_Z15_CVD (n=796)`: `SHORT_8H -1.67% (t=-7.38)`, `SHORT_48H_SL12 -1.299% (t=-3.32)`, `INV_LONG -0.676%` · `SS_Z20_CVD (n=845)`: `SHORT_8H -1.413% (t=-7.30)`, `SHORT_48H_SL12 -0.896%`, `SHORT_72H -1.24% (t=-2.31)`, `SHORT_96H -0.938%`, `INV_LONG -1.225%` · `SS_SFPHI_CVD (n=4,764)`: `SHORT_8H -1.087% (t=-7.98)`, `SHORT_48H_SL12 -0.86%`, `SHORT_72H -0.925% (t=-4.44)`, `INV_LONG -0.824%` · `SS_AIR_OIUP_Z0 (n=3,313)`: `SHORT_8H -1.12% (t=-7.14)`, `INV_LONG -0.835%` · `SS_SCR80_FRPOS (n=60)`: `SHORT_8H -2.374% (t=-2.21)`, `SHORT_48H_SL12 -3.606%`, `INV_LONG +0.419%`. *(Proves `INV_LONG` edge specifically buys `STRONG_SHORT`'s forced `belowVwap` flush: `46/80 z<-2`, `34/80 z in [-2,0)`!)*
  - **`INV_8H_LIM10 (#55)` `18M 1m`:** `n=74, WR 58.11%, PF 2.00, +2.577%, t=2.41, P>B 97.04%, \$1,204.51 (DD 4.26%, 2× cost PF 1.81 \$1,174.29, DSR(M=12)=64.13%, 3/3 eras +3.15/+0.08/+3.24)`. Works in `z<-2` (`PF 1.71`) & `z[-2,0)` (`PF 2.51`), stronger when `greenBr>=20` (`n=48, PF 2.51, +3.718%`) vs `<20` (`n=26, PF 1.17, +0.47%`).
  - **NEW STANDOUT — `INV_8H_LIM_0.5ATR` (buy `STRONG_SHORT` at `-0.5×ATR` 4h limit, `8h` NO-BE, raw swing SL, TP2; `CAP12` hurt `PF 3.22→1.70`):**
    - `18M 1m`: **`n=48 (32c), WR 54.17%, PF 3.22, +4.02%, t=3.02, \$1,209.46 (DD 2.65%), d1=\$1,153.58, d3=\$1,078.92, EX10=\$982.37 | H2_25:+1.67 H1_26:+3.46 H2_26:+5.47`**, `DSR(M=12)=86.54% (M=24: 78.03%)`. Survived `THRU10` (`PF 3.21, +4.01%, t=3.01`), `NEXT1M` (`PF 3.24, +4.197%, t=3.04`), `ADV05` (`PF 2.45, +3.053%, t=2.52`), `2× cost` (`PF 2.91, +3.736%, t=2.81`). Smooth across `0.3 ATR` (`n=66, PF 2.69, t=3.22`) / `0.5 ATR` / `0.8 ATR` (`n=34, PF 3.82`) / `1.0 ATR` (`n=30, PF 4.10`).
    - **Blind `2021–2024` `1h` (`oi=0` caveat):** `ORIG`: `n=31 (29c), WR 58.06%, PF 7.28, +3.366%, t=2.95, \$1,109.13 (DD 0.81%), EX10=\$995.11 | 2021:+2.86(20) 2023:+4.75(4) 2024:+4.02(7)`. Survived **`THRU20`** (`PF 4.93, +2.668%, t=2.34`), **`ADV05`** (`PF 3.59, +2.151%, t=2.26`), **`NEXT1H` open** (`PF 1.73, +1.024%, t=1.29`, 3/3 active yrs green!).
    - **Combined `6Y` (`2021–24` blind `1h` + `2025–26` exact `1m`):** `ORIG` **`n=79 (60c), WR 55.7%, PF 3.87, +3.763%, t=4.05, \$1,341.44 (DD 2.65%), d1=\$1,279.47, d3=\$1,196.66, EX10=\$1,049.85`** · `STRICT` **`n=75 (57c), WR 54.67%, PF 3.51, +3.527%, t=3.69, \$1,298.54 (DD 2.73%), EX10=\$1,029.50`**. (`INV_24H_LIM_0.5ATR` was lumpier in `18M 1m`: `H2_25 -2.62%, H1_26 -2.03%, H2_26 +10.93%, DD 7.62%` — `8H` is much cleaner!)
- **Live Snapshot (`2026-12-30T01:40Z`):** `#52–#56` armed at `\$1,000.00` (`0` open/pending/closed yet); `#35 BLIND=\$914.56 / #36 ML 8h=\$957.27 / #37 ML 24h NO-BE=\$995.38`; `#49–#51` healthy (`err: null, margin=512, open=3/3/2, 0 closed/funding yet`).
- **Open Next Step (only with user OK after parallel chat finishes):** optionally add `INV_8H_LIM_0.5ATR` (and `SL_LIM20` / `SL10/TP20`) as isolated forward paper challengers — nothing wired yet to keep 100% isolation.

### §120b Addendum — `C-55` Catch: True `15m` Live Wallet A Parity Audit (`06_live_15m_parity_audit.mjs`)
- **User caught a `250×` trade-count discrepancy** (`WA_CTRL`: `74` `STRONG_LONG` in `3.25d` = **`159.2/wk`**, `40` on Dec 29 alone; `MEXC: 57 [77%], GATE: 11 [15%], BINANCE: 6 [12.9/wk]`; `VML #35`: `30` in `24.4h`, `27 MEXC / 3 GATE / 0 BINANCE`; `avgSl=2.87%`) vs `phase217/218` `1h` Binance backtest (`0.64/wk` across `18M`, `1.11/wk` in `H2_26`, `avgSl=11.22%`).
- **Exact `H2_26` (`184c, 25.29 wks, 763,038` `15m` bars) ablation — BINANCE only, candle-CVD:**
  - `A_1h_4hOi_4hCd_5M_8`: `SL=28 (1.11/wk)` | `SS=43 (1.70/wk)` | `avgSl=11.22%`
  - `B_15m_1hOi_0Cd_5M_8`: `SL=21 (0.83/wk)` | `SS=57 (2.25/wk)` | `avgSl=5.18%`
  - `C_15m_1hOi_0Cd_500k_5`: `SL=49 (1.94/wk)` | `SS=81 (3.20/wk)`
  - `D_15m_1hOi_4hCd_5M_8`: `SL=21 (0.83/wk)` | `SS=56 (2.21/wk)`
- **What explains the remaining `0.83 → 12.9/wk` (`~15×`) Binance gap and `~159/wk` total?** **`0.7 × last-100-aggTrades` CVD polled every ~15–60s** (`binance.js:138`, `mexc.js:323,340` — short taker-buy bursts flip `spotCvdSlope >= +10` on any micro-rally, whereas closed-bar candle CVD rarely does!), **zero post-close cooldown** (`paperLogger.js:288` re-entered `TAOUSDT` `100s` after closing!), and **`77% MEXC` + `15% GATE` micro-cap venue mix** (`config.js:8–9` `\$500k / 5%` floors).
- **CRITICAL RETRACTION / REFINEMENT on `STRONG_LONG` (`H2_26`):** `#53/#54` (`48H_LIM15_SL12TP25`) worked on **`1h` `STRONG_LONG`** (`BASE PF 1.49 +1.14% → #53 PF 2.02 +4.79% → #54 PF 2.58 +6.30%`), **NOT on `15m` `STRONG_LONG`:** `B 15m 5M/8% (n=21)`: `BASE PF 0.88 (-0.215%), 48H_NOBE PF 0.84 (-0.542%), #53 PF 0.85 (-0.774%), #54 PF 0.94 (-0.299%)`; `C 15m 500k/5% (n=49)`: `BASE PF 0.49 (-0.893%, t=-1.69), #53 PF 0.87 (-0.531%), #54 PF 0.93 (-0.275%)`. **Live `#52–#56` receives `15m` tick-CVD signals from `scanner.js`, NOT the `1h` closed-bar signals we backtested!**
- **`STRONG_SHORT → INV_LONG` SURVIVED `1h`, `15m 5M/8%`, AND `15m 500k/5%`!**
  - `A 1h (n=43)`: `SHORT PF 0.32 (-3.708%, t=-2.29)` vs `INV_RAW PF 2.23 (+2.589%)` · `INV_LIM10 PF 2.56 (+3.328%)` · `INV_0.5ATR PF 4.07 (+5.34%, t=2.21)`.
  - `B 15m 5M/8% (n=57, 2.25/wk)`: `SHORT PF 0.26 (-6.772%, t=-2.82, \$675.18, DD 33.29%)` vs `INV_RAW PF 2.36 (+5.254%, \$1,339.08, DD 5.58%)` · `INV_LIM10 PF 2.38 (+5.501%, \$1,314.32)` · `INV_0.5ATR PF 2.28 (+5.401%, \$1,260.07)`.
  - `C 15m 500k/5% (n=81, 3.20/wk)`: `SHORT PF 0.32 (-4.763%, t=-2.53, \$675.20)` vs `INV_RAW PF 1.93 (+3.295%, \$1,295.70)` · `INV_LIM10 PF 1.96 (+3.677%, \$1,274.44)` · `INV_0.5ATR PF 1.85 (+3.232%, \$1,225.39)`.
- **Next hypothesis:** Measure live `indicator_monitor` / `paper_trades.json` `100`-trade CVD burst rate directly (and check `MEXC` vs `BINANCE` `STRONG_LONG` in `data/paper_trades.json`), and test whether true `1h` closed-bar `STRONG_LONG` vs live `15m` tick-burst `STRONG_LONG` explains why `WA_CTRL` (`n=74`: `WR 63%, PF 1.16`) beat `VML #35` (`n=30`: `WR 37.9%, PF 0.48`).

### §120c Live Experiment — Wallet C: `WATCHLIST_SHORT` Disabled + Wallet A `STRONG_LONG` Copied (`2026-12-30T01:55Z`)
- **Pre-change baseline (`data/paper_trades_wallet_c.json`):** `eq=\$998.41`, `open=6` (`PUMPFUNUSDT:WATCHLIST_SHORT`, `AXISUSDT:FUNDING_UNWIND`, `CLOUSDT/FRAXUSDT/TRUSTUSDT/SKYAIUSDT:CAPITULATION_FLIP`), `closed=131` (`WATCHLIST_SHORT:42`, `CAPITULATION_FLIP:27`, `FUNDING_UNWIND:23`, `STRONG_SHORT:17`, `STRONG_LONG:15`, `FLIP_SHORT:4`, `POS_FUND_PRE:3`).
- **`STRONG_LONG` comparison before switch:** Wallet C (`15` closed, filtered `spotCvd<90, z>=1.0, oi>=10%, fr<=0.01%`, `1.8×ATR` SL cap, Profit Lock): `6/15` wins (`40.0%`), **`-7.39%` (`-\$20.61`)**. Wallet A (`74` closed, unfiltered, raw SL capped `15%`): `46/74` wins (`62.2%`), **`+21.11%`**.
- **Applied in [shadowWalletC.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletC.js) (only live `recordShadowWalletCScan` / `buildLiveWalletCScorecard` — `C-1m`, `C-Core`, and default `processScanIntoWalletC` unchanged):**
  - `WATCHLIST_SHORT`: already disabled via `LIVE_EXCLUDE_STATES = ['WATCHLIST_SHORT']` (`watchlistCount=0`, `0` new arms/fires; `6` legacy inert rows + `1` legacy open `PUMPFUNUSDT` + `42` closed trades preserved cleanly).
  - `STRONG_LONG`: `walletAStrongLongMode: true` — bypasses `spotCvd/z/oi/funding` filter, drops `1.8×ATR` SL cap (uses raw `tradePlan.stopLoss` capped only at `15%` / `SL_CAP_15`), tags new trades `strongLongMode: 'WALLET_A'`, and skips `PROFIT_LOCK`, `NEAR_EXHAUSTION` trail, and `FORCE_EXIT` (exits purely via `TP1→BE`, `TP2`, `HARD_SL`/`SL_CAP_15`, `TIME_EXIT 8h`). Keeps Wallet C's `10%` equity comp sizing (`\$60–\$250 × 3×`); does **not** copy Wallet A's separate `ML_MON_V2_CUT` monitor.
- **Verification:** [shadowWalletCLiveStrongLongA.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletCLiveStrongLongA.test.js) + [shadowWalletCLiveNoWatchlist.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletCLiveNoWatchlist.test.js) — full repo **`npm test`: `196/196` PASS (`1.76s`)**. Live server restarted (`task-11080`), `/api/paper/c` returns `wlEnabled: false, waSL: true, wlCount: 0, eq: \$998.41`.

### §120d Live Experiment — Wallet C: Added Raw Wallet A ML Monitor & Close-Writer (`2026-12-30T01:57Z`)
- **Wired [walletAMlMonitor.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/walletAMlMonitor.js) directly into live Wallet C ([shadowWalletC.js](file:///Users/tenebrisx/Downloads/token-scanner/src/backtest/shadowWalletC.js)) — `enableMl: true` ONLY inside live `recordShadowWalletCScan` & `syncWalletCOpenPrices` (`C-1m`, `C-Core`, `Wallet A`, `paperLogger.js`, `walletAMlMonitor.js` untouched):**
  - Cold-starts `fitOnlineWalletABrain` causally on Wallet C's own `closedTrades` (`>=25` trades; refits on every close).
  - Runs `evaluateWalletAMlMonitor` (`models/wallet_a_monitor_v2.json` `P(SL)` + online `Ridge(100)+Logit(25)` + `M5` funding-flip / `dOi4 <= -10%` + stagnant cut) with live Binance `1m` klines, `premiumIndex`, and `openInterestHist` (`period=1h&limit=8`).
  - Tracks `mfePct` / `maePct` (including `1m` wicks) and persists `snapshotMetrics` on new live trades so `buildWalletAFeatureVec` receives real funding/OI/CVD/zScore/OBI features.
  - Persists `mlBrain`, `mlDecisions` (last `200`), and `mlExitsCount`, and exposes them on `/api/paper/c`.
- **Honest caveats carried verbatim from Wallet A raw ML:** (1) `C-41` (`brPct = 100 - flPct` from `loadMarketBreadthFromCore25`), (2) Wallet C's `131` pre-existing closed trades lack `snapshotMetrics` (so `buildWalletAFeatureVec` sees `0` for missing historical funding/OI/CVD/zScore on those old rows until new live trades replace/dilute them!), (3) `C-42` showed `MonV2` / `M5` hurt `8h` holds in `18M` backtest (`#36/37` vs `#35`), so treat this strictly as a live forward A/B test vs `Wallet C-1m` and `#35`.
- **Verification:** [shadowWalletCLiveMl.test.js](file:///Users/tenebrisx/Downloads/token-scanner/tests/shadowWalletCLiveMl.test.js) PASS · full repo **`npm test`: `197/197` PASS (`4.61s`)** · server restarted cleanly (`task-11106`).
