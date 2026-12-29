# `token-scanner` Complete Project Diary & Master History

> **Purpose:** One permanent, brutally honest chronological diary capturing everything built, discovered, broken, killed, fixed, and deployed across the entire history of `token-scanner` — so we never lose a lesson, repeat a dead idea, or fall for a mirage.
> **Companion files:** [RESEARCH_MASTER_SHEET.csv](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_MASTER_SHEET.csv) (`46` filterable rows), [RESEARCH_SECTION_MAP.csv](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_SECTION_MAP.csv) (`88` sections, `357` archived scripts), [RESEARCH_INDEX.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_INDEX.md) (dataset schemas & repo map).
> **Updated:** `2026-12-29T00:12Z` · **Git `HEAD`:** `1deb9d6` (local uncommitted work preserved) · **Tests:** `158/158` passing.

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
