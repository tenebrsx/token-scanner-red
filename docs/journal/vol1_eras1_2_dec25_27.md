# `token-scanner` Lab Notebook — Volume I: Acts I–III (`2026-12-25 → 2026-12-28 01:18Z`)

> **Coverage:** Transcript `L1 → L2,550` (Turns `#1–#146`) · Cross-checked against `RESEARCH_PAPER_V1.md`, `quant_deep_analysis_and_roadmap.md`, `low_cap_binance_deep_analysis.md`, and `alpha_hunt_750_trials_report.md`.
>
> **How to read this notebook:** This is a **living lab diary — NOT a bible.** Every entry documents what happened, what the numbers actually showed on that day, what fooled us, what turned out to be genuinely real, and what *might* matter again later. Past beliefs can always be challenged or overturned by newer data.
>
> **Index:** [CHRONOLOGICAL_JOURNAL.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CHRONOLOGICAL_JOURNAL.md) · [chronological_diary_roadmap.md](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/chronological_diary_roadmap.md)

---

## Chapter 1 — Christmas Evening & The First Scanner Fleet (`Dec 25–26`, `L1–L174`, Turns `#1–#19`)

### 1.1 Starting Line
- **`2026-12-25 20:51Z` (`L1`):** First message: *"yo, check the current porject and see whats up"*. The repo was already a clean zero-dependency Node.js ESM perpetual futures scanner watching the **Top-18 rotating movers** (`>= \$5M` 24h volume, `>= 8%` 24h move) every 60 seconds with a 7-layer score and 9 active-read states (`FLIP_SHORT`, `STRONG_SHORT`, `STRONG_LONG`, `CAPITULATION_FLIP`, `WATCHLIST_SHORT`, `FUNDING_UNWIND`, `POS_FUND_PRE`, `SQUEEZE_TRAP`, `FORCE_EXIT`).
- **First runs & learning curve:** `SKYAIUSDT` (MEXC), `TAOUSDT` (Binance), `SIMUSDT`, and `universeBacktest.js 200 14 0.12`. Even asking `"what is be_stop"` (`L67`) mattered — from Day 1, every concept got explained in plain English instead of hidden behind jargon.

### 1.2 The `8%` Short SL Cap & Short-Window Fireworks (`RESEARCH_PAPER_V1.md`)
- **The first real engineering catch:** Parabolic altcoin shorts with uncapped volatility stops (`15%–40%` distances, e.g., `FIGHTUSDT`-style blowouts) wrecked the `30d 15m` baseline (`-12.01%, PF 0.95, DD 48.44%`). Adding **`cap short SL <= 8%`** + **`10%` realized-equity compounding (`\$60` floor, `\$250` cap)** + `TP1 1.5×ATR → BE` + `PROFIT_LOCK (MFE >= 2.2×ATR → +1.0×ATR)` transformed all three short windows:
  - **`30d 15m` (`329` coins):** `+3.94%` uncapped (`DD 33.02%`) → **`+43.17%` (`PF 1.24, DD 19.84%`)**; fee break-even `0.644%` RT.
  - **`7d 15m` (`329` coins):** **`+40.59%` (`PF 2.10, DD 10.02%`)**; fee break-even `2.248%` RT.
  - **`7d 1m` (`159` coins, Dec 19–25):** **`+143.59%` (`\$1,000 → \$2,381.90` realized + `\$53.97` open = `\$2,435.87`, `PF 1.68, DD 15.28%, 7/7` green days, `50/77` green coins, all 7 states green)**. Fee break-even `1.557%` RT.
- **Full `30d 1m` Replay (`2026-11-26 → 2026-12-26`, `329/329` coins, `43,335` min, `benchmark30d1m.js`):**
  - `Vanilla Wallet A`: `748` trades, `WR 59.1%`, `PF 1.12`, **`\$1,782.14 (+78.21%, DD 21.42%)`**
  - `Wallet B Core`: `552` trades, `WR 56.2%`, **`PF 1.28`**, **`\$2,345.99 (+134.60%, 22/31 green days)`**
  - `Champion Flat Uncapped`: `874` trades, `PF 1.25`, **`\$2,456.69 (+145.67%, DD 20.37%, 109/186 green coins)`**
  - `Wallet C Live (SL<=8%, Comp \$250)`: `891` trades, `WR 51.7%`, `PF 1.18`, **`\$2,627.87 (+162.79%, DD 25.51%, 0.20% stress +131.61%)`**
  - **Surprise reversal inside `30d 1m`:** On real `1m` ticks (where `SQUEEZE_EXIT` + `THESIS_DEAD` already act fast), **removing the `8%` short SL cap jumped Wallet C from `+162.79% → +240.19%` (`\$3,401.90`)!** And `HARD_SL` drove **`86.1%–90.4%`** of all gross losses.
  - **The `V4B` 5-State candidate (`30d 1m`):** Dropping decaying `WATCHLIST_SHORT` (`-\$3` / `193` trades) and `FUNDING_UNWIND` (bled `3/4` weeks; together they caused **`78/84 = 92.9%` of all `SQUEEZE_EXIT` losses!**) plus exempting `STRONG_LONG` from 2m `THESIS_DEAD` and adding Step-2 profit lock (`75%→50% TP2`) hit **`593` trades, `WR 56.0%`, `PF 1.34`, `\$3,982.50 (+298.25%, DD 22.41%, 25/31 green days)`**.

### 1.3 Early Honest Warnings & Rejections (Worth Remembering)
- `RESEARCH_PAPER_V1.md §2.2` honestly flagged **multiple-testing risk** (`15+` knobs tuned on the same `7d/30d` windows).
- **`FUNDING_UNWIND`** went `+\$139.44` (`7d 1m`) → `-\$47.70` (`30d 15m`) → **`-0.42%, PF 0.73, t = -7.40` on `12M 15m`** (dead mirage!).
- **Early rejections:** `SQUEEZE_RIDER_LONG` (`PF 0.49`), `VWAP_REJECT_SHORT` (`PF 0.93`), `POS_FUND_POST` (`PF 0.64`), skipping `>8%` SL shorts, same-dir caps `3/4/5`, `1.25×` short edge sizing (`DD 42.89%`), and `\$10M–\$40M` qv floors.
- **Frozen live fleet born:** `Wallet A`, `B`, `C`, `C-1m`, `D`, `D-1m`, `E`, `E-1m`, `E-manual`, `M`. *(By `Dec 29` live check: `A +40.36%`, `E-1m +7.91%`, `E +2.14%`, while `B -36.45%`, `D -31.55%`, `C -10.99%` — proof short-window winners aren't automatically forever winners!)*

---

## Chapter 2 — "Is That Actually Blind?": `S / S2 / K`, Krutons, `COMBO C`, & The `\$82` Cliff (`Dec 27`, `L175–L1,562`, Turns `#20–#111`)

### 2.1 The Question That Changed Everything (`L247`)
After moving caches safely into `~/token_scanner_cache/`, the user asked the sharpest question of the whole project:
> *"is that an actual blind test? did it use the live engine's data or whatever and that's how it would work on the live engine?"*

From that moment on, every test had to face **unseen windows**, **shared live functions**, and **zero hindsight**.

### 2.2 `Wallet S` (`SQUEEZE_SURGE_15M`) & `Wallet S2` (`5m → 10m`) (`L318–L1,025`)
- User intuition (`L318`): focus `STRONG_LONG` on explosive alpha-perp momentum surges instead of slow `5L_TREND`.
- **`919` real `>= +8%` `15m` surge events** (`477` `H1 2026` + `442` blind `H2 2025`, `SL -5% / TP1 +8% @ 50% → BE / TP2 +18% / 8h hold / 12h CD`):
  - `>= +8%` unfiltered: **`H1 2026 PF 1.17 (+0.47%, STRESS 1.08)`** · **blind `H2 2025 PF 1.16 (+0.46%, STRESS 1.07)`**!
  - `>= +10%`: `H1 PF 1.23` / `H2 PF 1.20` · `>= +12%`: `H1 PF 1.20` / `H2 PF 1.68 (+1.55%)`.
- Deployed **`Wallet S`** (`squeezeSurge15m.js`) and optimized **`Wallet S2`** (`5m >= +5% → 10m/15m > +5% + fund < 0% + upperWick <= 20%`, ignoring flat/`<= +2%` moves).
- *Note to future self:* `S` & `S2` were **never** stress-tested across `6Y` or `Q3/Q4 2026` blind — live check on `Dec 29` shows `S: \$909.31` (`0W/3L`), `S2: \$1,053.32` (`2` closed). **Rough-diamond / unverified status!**

### 2.3 Exhaustion Alerts & Why `23 of 24` Classic "Top" Signals Failed (`L398–L820`)
- **Blind shorting on `NEAR_EXHAUSTION` (`3,791` trades, `12M`, `24h` max hold):** Lost money across **every** SL/TP combo!
- **`24`-feature MR discovery (`14,422` events: `7,645` `H1 2026` + `6,777` blind `H2 2025`, `SL+6%/TP-6%, 12h`):** **`23 of 24` classic "top" signals failed to beat random!**
  - `RSI rolled over (drop >= 15)`: `H1 PF 0.85 | H2 PF 0.91` (`DEAD`)
  - `Lower high + below EMA20`: `0.84 | 0.99` (`DEAD`)
  - `Below EMA50 + below VWAP`: `0.86 | 1.01` (`DEAD`)
  - `Volume fading (<0.6×)`: `0.84 | 0.99` (`DEAD`)
  - `Retail longs crowded (>=65%)`: `0.87 | 0.89` (`DEAD`)
  - `Funding positive (>=+0.02%)`: `0.81 | 0.96` (`DEAD`)
- Built **`Mean Reversion v2`** (`46,663` events validated) and later **`v3`** (`mean_reversion_v3_plan.md`) after catching a hilarious live UI bug recommending `"near short"` on a non-extended coin (`L807`).

### 2.4 Krutons Metrics, `WIDE-H` Top-Gainer Short, `tpSystem.js` & `slSystem.js` (`L1,026–L1,250`)
- Tested user's `top gainer >= +15% drops -5% off peak (confirm 15m)` short rule + Krutons components (`volRegime` sweet spot, `volScore` w/ `0.9×` carry, `momTrend`).
- **Best short rule of Day 2 (`L1104`, `L1125`):** `OB-MR >= 70 + volScore >= 70 + (-0.05% < fund < 0%)` (blocking `<= -0.05%` squeezes!):
  - **Passed blind `Q3 2026` (`n=26, WR 73.1%, PF 1.50, S:1.09`) AND blind `Q4 2026` (`n=33, WR 63.6%, PF 1.05` on `-5/-12` / `PF 1.44, S:1.35, +13.6%` on `-8/-18`)!** Combined 6m blind: `WR 67.8%, PF 1.21–1.36`.
- Built reusable **`tpSystem.js`** (`FLAT_TP` + `NEAR_TP_BOUNCE`) and **`slSystem.js`** (`VWAP_RECLAIM_SL`, `TIME_DECAY_SL`, `VOL_PUSH_SL`, `STEP_TRAIL_SL`, `FLAT_LOSS_SL`), unit-tested and ready for reuse!

### 2.5 The Two Brutal Truth Bombs That Ended Act II (`L1,310–L1,562`)
1. **`SNIPER v2` (`Wallet K`) Overfit Crash:** Crushed `H2'25–Q4'26` (**`PF 2.36, +1,153%`**) — then entered **blind `Q1 2025` (`-39.8%`) and `Q2 2025` (`-36.6%`)**! Proof that `100` tweaks on one regime create mirages. Live `Dec 29`: `Wallet K \$944.56` (`1` closed).
2. **The Forgotten Ancestor of Market Weather (`COMBO C + Alt Breadth <= 65%`, `L1,441`, `L1,524`):**
   - `COMBO C RAW` (`10%/33%`): `24M \$5,202`, `DD 84%`, halves `[0.59, 2.56, 1.31, 3.07]`, **blind `2025 H1`: `-78%`!**
   - **Adding `Alt Breadth <= 65% green`:** `24M \$3,350 (Stress +145%), n=132, WR 58.3%, PF 1.50 (S:1.38), DD 43%` — cut blind `2025 H1` loss **`-78% → -24%`**! *(Re-discovered `2` days later on `6Y 695c` in `phase201` as the exact same Market Weather law!)*
3. **The `MR >= 80 → < 25` SMA-Catchup Death Spiral (`L1,465–L1,509`):**
   - Full-year `2026` at `3×`: **`\$10,000 → \$82.02` (`-99.18%`, `97` liquidations)!**
   - Why? `<12h` holds won **`85.6% WR` (`+\$13,217`)**, while `12–24h` holds won **`8.2% WR` (`-\$17,906`)**! Going sideways/up let the `20h` SMA drift up into price and collapse `overboughtMR < 25` at a catastrophic loss.
   - Raising entry filter to `>= +80%` in `24–48h` actually **hurt** PF even further (stepping in front of parabolic squeezes!).
4. **The Pivot to `3,000+` Trades & The Birth of `DipLong` (`L1,526–L1,562`):**
   - User asked for `3,000+` trades over `24M` so small samples couldn't lie anymore — that exact sweep uncovered **`DipLong` (`t = +5.1..+5.4`)**, which launched Act III!

---

## Chapter 3 — The 6-Year Awakening: `10` Errors, `C1/C3`, `T1`, `L1`, & `RM50_7T` (`Dec 27 PM → Dec 28 01:18Z`, `L1,563–L2,550`, Turns `#112–#146`)

### 3.1 Zero-Survivorship `6-Year` Reality (`quant_deep_analysis_and_roadmap.md`)
- Downloaded **`395/395` Binance USDT-M perp `1h` archives (`9,197` zips, `0` fails, containing delisted `LUNAUSDT`, `LUNA2USDT`, `FTTUSDT`)** + **`11,418` funding zips** (`480` merged symbols), later expanded to **`697` unique zero-survivorship symbols** (`data.binance.vision` S3: `935` prefixes, `232` non-crypto stocks/metals/FX stripped!).
- **Diagnosed `10` Fundamental Past Errors** (full table in [quant_deep_analysis_and_roadmap.md §4](file:///Users/tenebrisx/Downloads/token-scanner/docs/quant_deep_analysis_and_roadmap.md#L140-L175)):
  1. **Mean vs Median Skew Trap** (`overboughtMR D10` Med `-0.995%` vs Mean **`+0.410%`**)
  2. **Naive CLT vs Clustered `t`-stat** (`DipLong t = +5.43 → +2.23` daily-clustered)
  3. **Multiple-Testing `DSR`** (`M = 100` null peak `SR0 = 1.84`)
  4. **Survivorship Bias** (`H1'25 D10` gap = **`+1.67%/48h`**!)
  5. **Halted/Flat Bars** (`64,376` frozen bars = **`7.28%`** purged!)
  6. **Krutons v1 Math Flaws** (SMA-14 vs Wilder RMA-14 = `6.69` pts avg / `16.93` p95; pop-std Z vs MAD-Z = `1.17 σ`; oscillators `ρ = 0.80–0.87`)
  7. **Direction-Blind `volScore`** (`IC = -0.004..-0.006`)
  8. **`MR < 25` SMA-Catchup Bug** (`\$10k → \$82.02`)
  9. **`maxOpen = 5` Slot Starvation** (`+\$11,100` uncapped vs **`-\$877`** capped at `5` slots!)
  10. **Gaussian Kelly & `2×` Ruin (`2025-10-10T20:00Z`)** (Kurtosis `96.5` tricked Kelly into `8.93×`; at just **`2×`**, `26/26` legs liquidated → **`-95.48%` in 1 hour**, `medMAE = 68.4%`!)

### 3.2 `C1 / C3` & `T1` Certified Zero-Survivorship (`697` Coins)
- **`C1 DROP50 h48`:** `84` ep, `PF 2.16`, `\$30,244`, `DD 25.7%`, `SR 1.02` (`25:+22%, 26:+11%`).
- **`C3 LIQ20 h96` (`Wallet C1` live):** **`72` ep, `PF 2.76`, `\$46,958`, `DD 15.4%`, `SR 1.28`** (`6/6` yrs green even excluding `TACUSDT +225.8%` real crash rebound: `\$43,441, SR 1.22, 26:+3%`!). `~95%` of edge is genuine price dislocation rebound, not funding (`+0.045%/leg` avg funding, `+1.043%` during FTX `2022-11-08`).
- **`T1` (`Liquid-10 SMA(50) Vol25% TSMOM`, `Wallet T1` live):** Cash-gated trend sleeve; **`72%` of trades (`<=14d`) whipsawed (`-784%`)**, while **`28%` (`>14d`) made `+1,393%`**. Perp funding dragged `~2%/yr`.
- **Rejected inside `C1/T1` hunt:** Extreme negative-funding long squeeze (`dayT = -0.15..+1.66`), `C3` 24h thesis-fail stop (`DD 15.4% → 24.8%`, unlocked cooldown early and re-entered crash!).

### 3.3 Low-Cap Binance Deep Analysis (`L1`, `575` Unique Listings, `low_cap_binance_deep_analysis.md`)
- **`8/10` popular low-cap strategies DIED brutally:** `Dormant Wake` (`-0.85%..-2.02%`), **`Post-Pump Watchlist Fade` (`-2.06%..-8.23%, PF 0.38–0.76`)**, **`HV Junk Short` (`-4.92%..-6.44%, PF 0.34`)**, **`30d-Low Breakdown Short` (`PF 0.46`)**, `Extreme Pos-Funding Short` (`PF 0.38`), `Coin Age Factor` (`\$8,969, SR 0.04, 26:-30%`).
- **`L1B` (`D14 → 60d`, `1:1 BTC` hedge, `SL+75%` gap-filled `+80%`):**
  - Initial `442` listings: **`\$10k → \$20,928` (`+13.1%/yr, 71% WR, PF 1.90, 0 liqs, 31/36` plateau cells `PF >= 1.30`)**.
  - Full zero-survivorship `575` listings (`LC-6/LC-7`): `2021–24: +12.1% (PF 1.87)` → **`2025: +1.2% (PF 1.05)`** → **`2026: -3.3% (PF 0.87)`**! Autopsy proved it wasn't survivorship bias — `ORIG` and `UNSEEN` matched inside `2025-Q3` (`SL 50%/-24.4%` vs `SL 46%/-19.1%`), it was the **`2025-Q3 → 2026-Q2` perp-squeeze regime** (rebounded `+23.6%` in `2026-Q3`!).
  - **`SL+75%` wasn't wick-hunted:** `90/138` (`65.2%`) stopped coins stayed *above* entry at Day 60 (mean `-68.5%`, e.g., `MUSDT -477%`, `VELVET -238%`).
  - **Inverted-U launch funding discovery (`f7d <= +0.21%` Binance default rate):** `0%..+0.25%`: **`+14.18%, PF 2.11`** vs `> +0.25%` (real crowded long demand): **`+0.50%, PF 1.02 (25:-14.9%, 26:-5.8%)`**.
  - **Status:** **`NOT wired live yet`** (strong candidate for an isolated paper-only `Wallet L1` tab).

### 3.4 The `750`-Trial Literature Alpha Hunt & `RM50_7T` (`alpha_hunt_750_trials_report.md`)
- Tested **`32+` published academic crypto strategies** — **`31` died or were mirages!**
  - **The `t = -10.47` Mirage Caught at `1m`:** Shorting right after extreme negative funding (`<= -0.5% / -1.0%`) printed `t = -10.47` on `1h` bars! **`1m` check killed it dead:** the *entire* drop happened inside the **first 60 seconds** (`mean r = -1.50%` → 1st-min drop **`-1.547%`** ex-funding adjustment!). Entering at `t+15m` lost **`-0.42%` (`PF 0.73, t=-7.40`)**.
  - **Short-Liquidation Clipping Bug Fixed:** `hunt_phase4` flagged `blown = true` *before* charging the `-100%` loss (inflating `Top-100` from `\$36.6k → \$46.5k`). Fixed to exact intra-day `HIGH >= 1.90× entry`!
  - **Graveyard:** `RES_REV_1D–3D` (`\$43–\$593`, `99.8%` DD!), `XS_CARRY` (`2026:-32%..-66%`), `SIZE/LOW_MAX/LOW_VOL/LOW_BETA/LOW_IVOL` (`\$1.4k–\$4.6k`), `Connors RSI(2)`, `BB Squeeze`, `BTC Lead-Lag` (`21–23:+2.22% → 24–26:-0.76%`), `UTC Hours` (`0/24`), `DoW/TOM`.
- **The ONE Genuine Survivor — `RM50` (`RES_MOM_2_21` Top-50 Liquid Perps, `Wallet R1` live):**
  - `r_2..21d − β_30d · r_BTC`, `10L/10S`, `7` staggered daily tranches, `SL+60% (+5% gap)` → **`0` liqs**: **`\$10k → \$66,717` (`39.9%/yr, DD 41.0%, SR 0.99`)**, `20/20` plateau green, `6/7` weekday shifts `SR >= 0.50`, survives `50bp` RT (`\$38,949, SR 0.76`), `|ρ| < 0.09` against `C3`, `T1`, and `L1`!
  - **`TRI` (`C3+T1+RM50`, zero post-hoc filters):** **`\$61,788 (38.0%/yr, DD 22.4%, SR 1.64, DSR750 77.9%, P(Loss) 0.00%, 26:+44%)`**.
  - **`QUAD` (`C3+T1+L1_BASE*+RM50`):** **`\$56,059 (35.6%/yr, DD 15.7%, Cal 2.28, SR 1.80, DSR750 88.0%, P(Loss) 0.00%)`** (`lb=28`: `SR 1.82, DD 13.5%, Cal 2.59`).

---

## Things From Volume I We Might Re-Visit Someday (Not Dead Forever!)
1. **`Wallet L1` (`D14→60d BTCH SL+75%`)** — still the only Era-2 survivor not wired into a live shadow tab. Watch how it behaves if a new alt-listing bleed regime returns!
2. **`tpSystem.js` & `slSystem.js`** — clean, tested composable exit libraries sitting in `src/engine/`, reusable for future prototypes.
3. **`WIDE-H` Top-Gainer Short (`OB>=70, vol>=70, -0.05%<fund<0%`)** — passed blind `Q3/Q4 2026` (`PF 1.21–1.36`), worth checking if a `6Y` OHLC+funding bear-weather version pairs with `#38`!
4. **`C3` post-cascade momentum** — autopsy noticed back-to-back cascades (`<=7d`) won *more* (`77%W, +2.82%` vs `60%W, +2.20%`) and `RM50` made *more* after `C3` flush weeks (`+0.95%/wk` vs `+0.69%/wk`) — opposite of textbook Daniel–Moskowitz!

*Next volume: **Volume II — Deep-Mine Acts IV–V (`L2,551 → L6,250`, `PCVD`, `5.12M` `1m`, `P1/U1`, `ADAPT v3`, Executioner R1–R3, `V3–V5`)** — ready whenever you say `"continue"`!*
