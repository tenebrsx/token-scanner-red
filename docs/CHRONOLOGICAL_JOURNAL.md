# `token-scanner` Master Chronological Journal (Volume I — Complete Spine + Methodology)

> **Status:** Complete chronological spine written from our full **`9,956`-line / `389`-user-turn chat transcript** (`2026-12-25 20:51Z → 2026-12-29 06:08Z`, `17.5 MB`), cross-checked against `RESEARCH_PAPER_V1.md`, `quant_deep_analysis_and_roadmap.md`, `low_cap_binance_deep_analysis.md`, `alpha_hunt_750_trials_report.md`, `frontier_non_ohlcv_alpha_report.md` (`§1–§105`), `CRACK_REGISTER.md` (`C-01..C-36`), and `PROJECT_DIARY.md` (`§1–§110`).
>
> **NOT A BIBLE:** This is a **living lab notebook**. Every claim below reflects what the data, code, and cost model showed on the day it ran. Any belief here can — and should — be challenged, re-tested, retracted, or overturned whenever cleaner data, longer history, causal fixes, or `1m` intrabar parity proves otherwise. Old mistakes are **kept and marked `RETRACTED`**, never erased, so we remember *how* markets and backtests fool humans and computers alike.
>
> **Companion Docs:** [PROJECT_DIARY.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/PROJECT_DIARY.md) (compact math log) · [CRACK_REGISTER.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CRACK_REGISTER.md) (`C-01..C-36`) · [chronological_diary_roadmap.md](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/chronological_diary_roadmap.md) (deep-mining roadmap) · [AGENTS.md](file:///Users/tenebrisx/Downloads/token-scanner/AGENTS.md) (rules).

---

## Quick Bookmark Tracker (Deep-Mining Progress)

- **Stage 0 (Transcript Indexed):** `DONE` (`389` turns, `9,956 → 10,022` lines → `scratch/all_user_msgs.json`)
- **Stage 1 (Full Master Spine + Playbook):** `DONE` *(this file)*
- **Stage 2 (Line-by-Line Deep-Mine Acts I–III, `L1–L2,550`):** **`DONE`** → [vol1_eras1_2_dec25_27.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol1_eras1_2_dec25_27.md)
- **Stage 3 (Line-by-Line Deep-Mine Acts IV–V, `L2,551–L6,250`):** **`DONE`** → [vol2_eras3_executioner_dec28am.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol2_eras3_executioner_dec28am.md)
- **Stage 4 (Line-by-Line Deep-Mine Acts VI–VII, `L6,251–L8,500`):** **`DONE`** → [vol3_wallet_alab_and_carry_dec28pm.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol3_wallet_alab_and_carry_dec28pm.md)
- **Stage 5 (Line-by-Line Deep-Mine Act VIII, `L8,501–L10,022`):** **`DONE`** → [vol4_cracks_ml_beast_dec29.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol4_cracks_ml_beast_dec29.md)
- **Stage 5.5 (Plain-English Glossary + Parked Rough-Diamond Shelf):** **`DONE`** → [field_guide_glossary_and_rough_diamonds.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/field_guide_glossary_and_rough_diamonds.md)
- **Stage 6 (Ongoing Auto-Append Forever):** `ACTIVE` (`AGENTS.md` §4)

### Activity Heat Across Four Non-Stop Days
| UTC Date | Transcript Events | What Happened That Day |
| :--- | ---: | :--- |
| **`2026-12-25`** | `75` | First look at the repo, first server runs, first `SKYAIUSDT/TAOUSDT` backtests, `"what is be_stop"` |
| **`2026-12-26`** | `99` | Building `Wallet B/C/D/E`, `30d 1m` (`329` coins), freezing live control fleet, `RESEARCH_PAPER_V1.md` |
| **`2026-12-27`** | `1,914` | Persistent cache move, blind tests, `MR v3`, `S/S2/K`, **the 6-year awakening (`10` errors)**, `C1/C3`, `T1`, `L1`, `RM50_7T` |
| **`2026-12-28`** | `6,230` | `PCVD_EQ75_MULTI`, `5.12M` `1m` parity, `P1/U1`, `ADAPT v3`, Executioner R1–R3, `Wallet A-Lab (#1–#26)`, `\$5.8M–\$15.2M` Carry+`CVD` (`#27–#29`) |
| **`2026-12-29`** | `1,638` | `C-01..C-36` burial & rebuild, `CORE25 V3.1 (#30–#34)`, **No Premature Kills**, ML Writer & `#35–#37`, `Market Weather` & Beast (`#38–#40`), unseen `Dec 2026` check |

---

## Prologue — What This Project Actually Became

On Christmas evening (`2026-12-25 20:51Z`), this started as a simple question: *"yo, check the current porject and see whats up"*. We had a zero-dependency Node.js perp futures scanner (`http://localhost:3040`) watching 18 hyped altcoins at a time with a 7-layer rulebook (`FLIP_SHORT`, `STRONG_SHORT`, `STRONG_LONG`, `CAPITULATION_FLIP`, etc.).

Four days and **`389` user messages** later, we hadn't just tweaked a scanner — we had built an entire **institutional-style research laboratory** from scratch on a Mac:
- Zero-survivorship Binance USDT-M history spanning **`692–697` coins** across **`2020–2026`** (including dead/delisted wrecks like `LUNAUSDT` and `FTTUSDT`).
- **`5.12M–6.16M+` real `1m` live-parity frames** with mark/index/premium, `5m` OI/whale/retail, and `30s→1m` L2 `bookDepth`.
- Over **`357+` archived phase scripts**, **`105+` report sections**, **`36` cataloged bugs/cracks**, **`176/176` passing unit tests**, **`40` isolated `Wallet A-Lab` books**, plus live paper-trading `Wallet A–E`, `M`, `K`, `S`, `S2`, `C1`, `T1`, `R1`, `P1` (`19` sleeves), `U1` (`15` books), and `Q-10K` queue probes.

And the single biggest lesson of all wasn't any single magic formula. It was **how we learned to think together**:
1. **Test brutally first** — assume every gorgeous backtest is lying to you until it survives torture.
2. **Do the autopsy** — when something fails, ask *which trades* killed it, *why*, and *which market weather* it broke in.
3. **Never prematurely bury rough diamonds** — a messy raw signal might just need the right exit, condition, or partner.
4. **Keep everything written down, and never treat the diary as gospel.**

---

## Act I — Birth of the Active-Read Scanner & Short-Window Euphoria (`Dec 25–26`, Turns `#1–#19`, `L1–L174`)

### What We Built & Did
- Fired up `node server.js` (`http://localhost:3040`), ran our first single-coin backtests (`SKYAIUSDT`, `TAOUSDT`, `SIMUSDT`) and `universeBacktest.js 200 14 0.12`.
- Built and froze the original Era-1 paper fleet (`Wallet A` control, `B`, `C`, `C-1m`, `D`, `D-1m`, `E`, `E-1m`, `E-manual`, `M` manual), grounded in [RESEARCH_PAPER_V1.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/RESEARCH_PAPER_V1.md).
- Discovered that an uncapped `8%–40%` volatility stop on parabolic shorts (`FIGHTUSDT`-style blowouts) wrecked the baseline (`-12.01%, DD 48.44%`). Adding an **asymmetric `8%` short SL cap** + **`10%` realized-equity compounding (`\$250` cap, `\$60` floor)** + `TP1 → BE` + `PROFIT_LOCK` lit up the short windows:
  - `7d 15m`: `+40.59%`, `PF 2.10`, `DD 10.02%`
  - `7d 1m` (`159` coins): **`+143.59%`, `PF 1.68`, `DD 15.28%` (`7/7` green days)**
  - `30d 15m` (`329` coins): **`+43.17%`, `PF 1.24`, `DD 19.84%`**
  - `30d 1m` (`329` coins, `43,335` min): `Wallet C` **`+162.79% (PF 1.18, DD 25.51%)`**, `Wallet B Core` **`+134.60% (PF 1.28)`**, `Vanilla A` `+78.21% (PF 1.12)`.

### What Went Wrong (Caught Later!)
- **Huge illusion in hindsight:** We tuned `15+` knobs on the **same `7d` and `30d` windows** — classic overfitting risk (even `RESEARCH_PAPER_V1.md` warned about it in §2.2).
- **`FUNDING_UNWIND`** looked like a star on `7d 1m` (`+\$139.44`) before flipping **`-\$47.70`** on `30d 15m` and later getting **annihilated on `12M 15m` (`-0.42%, PF 0.73, t = -7.40`)**.
- **Today's live reality check (`Dec 29`):** While `A` (`+40.36%`) and `E-1m` (`+7.91%`) are green live so far, `B` (`-36.45%`), `D` (`-31.55%`), and `C` (`-10.99%`) proved how tough Era-1 hype-chasing gets once the window changes.
- **First rejected ideas:** `SQUEEZE_RIDER_LONG` (`PF 0.49`), `VWAP_REJECT_SHORT` (`PF 0.93`), `POS_FUND_POST` (`PF 0.64`), skipping `>8%` SL shorts instead of capping, same-direction caps `3/4/5`, and raising qv floors to `\$10M–\$40M`.

---

## Act II — Blind Tests, Exhaustion Reality, `Sniper v2`, & The `\$82` Wake-Up Call (`Dec 27 AM–Mid`, Turns `#20–#111`, `L175–L1,562`)

### What Happened
- Moved backtest caches somewhere safe and permanent (`~/token_scanner_cache/`) and started questioning **everything**: *"is that an actual blind test? did it use the live engine's data?"* (Turn `#27`, `L247`). That single question set the tone for the rest of the entire project!
- Tested **"Near Exhaustion"** and **"Watch"** alerts honestly over `365d 1m` — caught that hitting "watch" wasn't a reliable short button on its own (~40% accuracy). Rebuilt the visual Mean Reversion score (`mean_reversion_v3_plan.md`) after the user laughed out loud at a live screenshot recommending `"near short"` on a coin that wasn't even overextended (Turn `#60`, `L807`!).
- Prototyped rapid-fire retail ideas: **`Wallet S` (`5m→15m` surge)**, **`Wallet S2` (`5m→10m` step)**, **Krutons indicators**, **Flat-TP** (take profit if sideways on green for `x` minutes), **Dud-SL** (cut stagnant underwater trades), and **`SNIPER v2` (`Wallet K`)** + **`COMBO C`**.
- User explicitly caught a huge testing trap at Turn `#95`: *"I meant to say to run a blindtest"* — and then noticed: *"wait were these the actual blind tests? it only profitted \$234?"*

### What Went Brutally Wrong (The Famous Lessons!)
1. **The `SNIPER v2` Mirage:** Looked like a monster on `H2 2025–Q4 2026` (**`PF 2.36, +1,153%`**), then stepped into **blind `Q1 2025` (`-39.8%`) and `Q2 2025` (`-36.6%`)** and got obliterated! That proved curve-fitting `100` variants on one year gives fake gods.
2. **The `MR < 25` SMA-Catchup Death Spiral (`\$10,000 → \$82.02`!):** Exiting shorts whenever `overboughtMR < 25` looked smart — until the coin simply went sideways/up, letting the `20h` moving average drift upward to meet price and reset the oscillator *at a massive loss*! (`<12h` hold: `WR 85.6%, +\$13,217`; `12–24h`: **`WR 8.2%, -\$17,906`**; full 2026 `3×`: **`-99.18%`, `97` liquidations**!).
3. **Why Shorts Kept Exploding:** Post-pump watchlist fade shorts (`+30%/+50% → -10%/-15%`) averaged **`-2.06% to -8.23%`/trade** (`PF 0.38–0.76`) due to violent low-cap short squeezes.
4. **Live check (`Dec 29`):** `Wallet S` (`\$909.31`) and `Wallet K` (`\$944.56`) are red live; `S2` (`\$1,053.32`) has only `2` closed trades.

---

## Act III — The 6-Year Awakening: `10` Past Errors, `C1/C3`, `T1`, `L1`, & `RM50_7T` (`Dec 27 PM – Dec 28 01:18Z`, Turns `#112–#146`, `L1,563–L2,549`)

### The Turning Point
At Turn `#112` (`L1,563`), the user slammed the brakes and demanded **real math, zero shortcuts, and full historical truth**. We downloaded **zero-survivorship `2021–2026` Binance USDT-M perp histories** (`395/395` archives, `9,197` monthly zips, **containing dead `LUNAUSDT`, `LUNA2USDT`, `FTTUSDT`**) plus `11,418` funding zips (`0` failures).

### The 10 Past Project Errors We Exposed ([quant_deep_analysis_and_roadmap.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/quant_deep_analysis_and_roadmap.md#L140-L175))
1. **Mean vs. Median Skew Trap:** Visually eyeing charts picks *high win rate* (median), while accounts compound on *mean*. (`overboughtMR D10`: Med `-0.995%` short-win `56.9%`, yet Mean **`+0.410%` against shorts**!)
2. **Fake `t`-stats (Ignoring Same-Day Crash Correlation):** Naive `DipLong` `t = +5.43` (`n = 2,154`) shrank to **daily-clustered `t = +2.23`** because altcoins crash together (`ρ → 0.85+`).
3. **Multiple-Testing Bias (`DSR`):** Checking `100` variants expects a fake `SR0 ≈ 1.84` by pure coin-flip luck.
4. **Survivorship Bias (`+1.67%/48h` in `D10`!):** Testing only surviving `2026` coins hid delisted corpses.
5. **Halted/Flat Bar Contamination:** Purged **`64,376` frozen bars (`7.28%`)** where `H = L` poisoned ranks.
6. **Bad Indicator Math in Krutons v1:** SMA-14 RSI differed from Wilder RMA-14 by `6.69` pts (`p95 = 16.93` pts); population-std Z blew up on spikes vs **MAD Robust-Z** (`1.17 σ` error); `3` correlated oscillators triple-counted one signal (`ρ = 0.80–0.87`).
7. **Direction-Blind `volScore` (`22%` weight):** Treated panic liquidation spikes and breakout buying the exact same (`IC = -0.004 to -0.006`).
8. **The `MR < 25` Exit Bug** (`\$10,000 → \$82.02`, above).
9. **`maxOpen = 5` Slot Starvation:** Small slot cap filled up with solo slow-bleeders (`+0.09%`), leaving **\$0 cash** when true market-wide liquidation cascades (`>= 25%` flush, **`+10.56%` mean!**) hit (`+\$11,100` uncapped vs **`-\$877`** capped at `5` slots!).
10. **Gaussian Kelly & `2×` Liquidation Ruin (`2025-10-10`):** Naive Kelly shouted `"BET 8.93×!"` (ignoring kurtosis `96.5`). At just `2×`, **`2025-10-10T20:00Z` liquidated `26/26` legs → `-95.48%` in 1 hour** (`medMAE = 68.4%`)!

### The 4 True Era-2 Survivors
- **`C1` / `C3` (`SYS_FLUSH_LONG` / `LIQ20`, `96h`, `1.0×` max leverage):** Buys systemic market-wide liquidation panics. `~95%` of edge is real rebound, not funding mirage. Live in **`Wallet C1`**.
- **`T1` (`Liquid-10 SMA(50) Vol25% TSMOM`):** Gap-free trend sleeve. Live in **`Wallet T1`**.
- **`L1` (New Binance Perp Listing Decay Short, `D14→60d BTCH SL+75%`, `n=442`):** Only survivor of **`10`** low-cap families (`\$10k → \$20,928`, `+13.1%/yr`, `0` liqs — though **`2026: -5%`**, and `LC-6` on `220` unseen `2025–26` listings dropped to `+1.69%, PF 1.08, DD 31.5%`). **NOT wired live.** *(8 other low-cap families died brutally: `Dormant Wake`, `Post-Pump Fade -8.23%`, `HV Junk Short PF 0.34`, `30d-Low Breakdown Short PF 0.46`, `Extreme Funding PF 0.38`.)*
- **`RM50_7T` (Residual Momentum Top-50 Liquid Perps, `alpha_hunt_750_trials_report.md`):** Only survivor out of **`32+` academic strategies** and **`750–795` cumulative trials**! Live in **`Wallet R1`** (`38` open). *(Graveyard: `RES_REV_1D–3D`, classic equity factors `SIZE/LOW_VOL/LOW_BETA/BAB`, `Day-of-Week`, and `XS_CARRY` which died in `2025–26`!)*

---

## Act IV — Beyond Candles: Order Flow, `5.12M` `1m` Parity, `P1`, & `U1` (`Dec 28 01:18–06:00Z`, Turns `#147–#187`, `L2,550–L3,873`)

### The Breakthrough
When the user asked *"are we even using 1m data?"* and *"we have to make these tests resemble what would really happen in the live tests with at least 99% accuracy"* (Turns `#147, #155`), we built the **high-fidelity `hires_s3` `1m` engine** (`5.12M–6.16M` real `1m` bars with mark/index/premium, `5m` OI/whale/retail, and `30s→1m` L2 `bookDepth`) and hunted **non-OHLCV data** (`frontier_non_ohlcv_alpha_report.md §1–§28`):
- **`PCVD_EQ75_MULTI` (First Non-OHLCV Breakthrough):** Equal-day mean perp taker buy/sell imbalance `(2*tbq-qv)/qv` across `L={7,14,21,28}d`, `Top-75`, `15L/15S`, `7` tranches: **`\$135,224 (+58.5%/yr, DD 20.0%, SR 1.87, DSR950 89.4%, 6/6 yrs green)`** — vs price-only `\$60,315 (SR 1.33)`.
  - **Key physics law learned:** *Equal-day mean crushed volume-weighted CVD (`SR 1.87 vs 1.18`)* because one blow-off spike day hijacks multi-week volume-weighted signals!
- **What FAILED brutally:**
  - **`SPOT_ONLY_6Y`:** `\$8,187–\$9,998 (SR -0.10..+0.08)` — perp taker flow ≠ spot taker flow!
  - **`WHALE/RET DIV` (`5Y`):** `-\$8,510 (-3.2%/yr, DD 63.1%)`. `topPosLS`, `topAcctLS`, and `takerLS_5m` all lost **`-21% to -23%/yr`**.
- **Stacking Real Math Upgrades (`§22–§28`):**
  - `MAD Robust-Z` (`7Y DSR 99.9%`, `1m SR 2.70, SL: 0`), `√|robz|` conviction sizing (`1m SR 2.73–2.80`), **`CLV` wick absorption (`85/15`)**, `SUPER-D`, `SUPER-G`, and `SUPER-X` (`C1 48h + T1-10 + G CLV15`).
  - Wired live as **`Wallet P1` (`19` sleeves)** and **`Wallet U1` (`15` books ≤1.0×)** — **still running live today!**

---

## Act V — Execution ML (`Q-10K`/`ADAPT v3`), Executioner Rounds 1–3, & `V3–V5` (`Dec 28 06:00–11:45Z`, Turns `#188–#264`, `L3,874–L6,250`)

### What We Built & Tortured
- **Automated Daily Live Audit** (`dailyAudit.js`), **Multi-Venue `SOR`** (catching `ANTUSDT`-style ticker collisions across exchanges!), **Stage 1** 4-way shadow execution arena, and **Stage 2** real-trade FIFO queue probe **`Q-10K`**.
- **`ADAPT v3`** (patient wide-spread SOR + symmetric child re-peg): **`BASE 20.29 bp`** vs `TWAP30 33.02 bp` vs `TAKER 54.17 bp` (`+\$448k` saved at `\$10M`!). Status: **`WATCH`** waiting for live `Q-10K` queue fills before ever executing real orders.
- **Orthogonal `CARRY_ACCEL (1/45)` & `V3–V5`:**
  - `V3/V4`: `SHORT_WATERFALL_DEFERRAL` + resting `SHORT_TP -35%` + `CARRY 2/60 V2`.
  - **`V5` (Dimensionless Frozen Champion):** `shortRet7ZCap = -1.5σ`, `shortTpRvMult = 6` clamped `[15%, 55%]` → **`6.0Y \$373,042 (83%/yr, DD 25.8%, SR 2.38, Cal 3.21)`**. Live in `P1_CLV_7T_V5` and `U1_SUPER_X6_25`.
- **Executioner Rounds 1–2 (`phase46–47`) — Massive Saves:** Caught **`7` silent live bugs + `3` real FIFO bugs** before locking `P1/V5/U1`. That taught us: *silent coding bugs hide in live plumbing far more often than in signal math!*
- **User's reminder that planted a seed (Turn `#243`, `L5,531`):** *"geniunly don't kill something that has potential tho, I know I said to kill it, but I lowkey..."* — the first spark of our **No Premature Kills** rule!

---

## Act VI — Isolated `Wallet A-Lab (#1–#26)`, Math Proofs `P1–P26`, & The `1.30×` Leak Save (`Dec 28 Afternoon`, `§56–§78`)

- **Isolation boundary created:** All `Wallet A` experiments moved into `shadowWalletALab.js` (`#1–#26`), locking `Wallet A`, `P1/V5`, `U1`, `Q-10K`, and `stateMachine.js` untouched.
- **First-principles `Wallet A` discoveries (`P1–P26`):**
  - `PRO α_R = 1.88` fat-tail convexity; `CAP48` stays positive `4–24h`; `FS48` exact `0.0 bp` funding cliff (`[-5, 0) bp` green vs `[0, +3) bp -1.6%`); **`P18` systemic `flushRatePct >= 50%` (`3/3 p = 0.003`)**; **`P25` `CAP chg24h <= -20%`** (`6/6` yrs green in `APEX_20S_F50D20`).
- **Three massive bug catches:**
  1. **`B-93-LIVE70-CVD` (`§72`):** Global `aggregator.js` `LIVE70` CVD silently dropped **`41%` of `CAPITULATION_FLIP` hammers** (`596 → 354`, `-30%` PnL) vs `computeCandleCVDProxy` (`113.94M` real `1m` bars). Fixed locally in `Wallet A-Lab`.
  2. **`B-97-EXIT-DRIFT` (`§73`):** `models/wallet_a_exit_logit.json` used non-scale-free features, firing **`45%` false exits** on `18M 1m`. Replaced with scale-free **`models/wallet_a_monitor_v2.json`** (`MonV2`).
  3. **`B-115-OVL-LEAK` (`§77`):** Our early `OVL 30%` overlay accidentally stacked intraday `ARMOR` trades *on top* of `V5` (`maxExp = 1.30×`, **`481` leak days**!). Enforcing strict single-balance **`HARD_BUF 10%`** (`maxExp === 1.0000×, leakD === 0`) brought reality back from `\$1.54M` → **`\$787k–\$803k (108%, DD 18.8%, SR 2.88–2.89, Cal 5.75)`** (`P(SR>V5) = 100.0%`).
- **Killed:** Raw-universe depth-2 GBDT (`123k` events: IS `+7.64%` → blind `H1_25 -0.35%` / `New223 +0.37%`). `stateMachine.js`'s `CHoCH` proved genuinely load-bearing!
- **Why `#1–#26` sit at `\$1,000.00` during calm weeks:** `2022` averaged only `0.27` raw signals/day; `2023` averaged `0.14`/day (`1` trade every `4–7` days!).

---

## Act VII — The `686`-Coin Carry+`CVD` Monster (`#27–#29`, `\$5.82M–\$15.23M`) & `phase155` Reversal (`Dec 28 Late PM`, Turns `#316–#333`, `§79–§90`)

### Four Data Bugs Caught Before They Fooled Us
- **`B-126-FUND-DBL` (`§79`):** Duplicate funding timestamps inflated carry (`FC1_7_Q20` died blind `18M SR -1.20` once deduplicated!).
- **`B-132-CLAMP` (`§82`):** `clamp(-0.5, 1.5)` hid `264` extreme coin-day losses — removed forever (`100%` uncapped since `§82`!).
- **`B-140-MISSING-224` (`§84`, MASSIVE SAVE):** Adding **`224` unseen `2025–2026` listings** (`→ 686` coins) exposed naked `M10 8h` as **`DD 69.9%, 2026:-35%`** (naked `M5`: `DD 69.3%, 2026:-50%`).
- **`B-146-FNG-PATH` (`§85`):** Wrong filename (`fear_greed.json` instead of `frontier_data/fng.json`).

### Six Load-Bearing Upgrades That Built `#27–#29`
1. `8h` cadence (`tr = 2d`, `6` slots) + keeping `4h/1h` accelerated coins (`f8 = -4.79 bp/8h`).
2. `minQv \$65M` (`\$25–50M` bled `-10.3 bp/leg`; `\$65M` peaks `AC \$1M` capacity & `EX-T10/15`).
3. **Asymmetric `TP/SL` (`79,900` legs):** `SHORT` squeezes (`15/15` worst legs) → **`SL +40% / CD 48h` + partial `TP 50@10% / 50@15%` (hold cash)**; `LONG` is U-shaped → no fixed TP/tight SL, only `rv <= 18%` + `lR7 >= -35%` + `LONG_KILL(-25% & f8 < -0.5%)`.
4. **`CVD` Dominance:** **Pure funding carry collapsed post-`2023` (`\$254k, DD 38.8%, SR 1.72, H2 0.96, 26:-29%`).** Elevating equal-day `14d` taker-buy imbalance (`C(.60,.40)`) launched **`H2 SR 0.96 → 3.49–3.68`**, survived `t-2` (`SR 3.22`) / `t-3` (`SR 3.03`), exact `15m == 60m` parity, `40`-trial `±20%` jitter (`min SR 2.87–2.88`), blind `2020 +62%–+73%`, and `ρBTC ≈ -0.01..-0.04`!
5. **`STABLES 30d < 0 = 0.75×`** *(later re-proven load-bearing in `phase206`: removing it dropped `#28` `P = 4.0%`, DD `18.6% → 23.2%`!)* + single-balance **`buf = 10% / u = 40%`** allocator.
6. **`Wallet A FIX40`** (`capSoftOff + CAP/SS TP40`).

### `phase153` Reality Check & `phase155` Reversal
- **Anti-stacking (`phase153`):** Adding `convPow = 1.0` (`UNION-B`, **`\$12.8M`**, `P(SR) = 5.2%`) and `FNG > 75 = 1.5×` (`UNION-C`, **`\$15.0M`**, `P(SR) = 10.6%`) **both degraded Sharpe** — cleanly rejected! Only **`UNION-A (q=.08)`** (`#29`) earned its live twin slot (`\$9.26M N7 / \$15.23M W3`, `SR 3.72 / 3.94`, `EX-T15 SR 2.09`, jitter `min SR 3.05`).
- **Paranoid vs Surgical Monitor (`phase154 → phase155`):** Per-trade sums in `phase154` made `RED72-only` look better than `MonV2`. **Full `20`-slot portfolio MTM simulation in `phase155` completely reversed that illusion:** dropping `MonV2 SS >= 0.55` crushed `#28` (`P(SR) = 1.3%–2.8%, Q2x: 0.0%–0.2%`) and `#29` (`P(SR) = 1.4%–3.4%`)! `LONG_KILL` won Sharpe in `67–80%` of resamples *(note `phase207` `C-36` update below!)*.

---

## Act VIII — High-Risk `Wallet A`, `C-01..C-36`, ML Writer, `Market Weather`, & Unseen `Dec 2026` (`Dec 29`, Turns `#334–#389`, `L8,496–L9,956`)

### The Crack-Hunting Marathon (`phase156–195b`, `C-01..C-32`)
- **Live fleet autopsy (`C-17/C-18`):** Caught **`mexc.js:392` fake hardcoded `retailLongRatioPct`**, missing `whaleRatio`, silent `obiPct === 0` depth failures (**`100%` of `MEXC` losses on `A`**), `GPROSTOCKUSDT` TradFi leaks, zero-slippage SL in `paperLogger.js:107`, **`SCAN_LIMIT = 18`**, and `MAGMAUSDT -35.34%`! On live data (`n=535+`), `BINANCE + GATE` were **`+180.6%`** while **`MEXC` was `-321.9%`**!
- **The `BTCUSDT` Silent-Drop Bug (`C-01`):** `isExcludedResMomSymbol('BTCUSDT')` silently erased BTC in `phase163–171`! Fixing it reversed `L7_BTC_CALM` (`\$1,144, SR 0.23`) and proved `L7` wins *because* of systemic BTC crashes (`L7_ALL \$3,494`).
- **The `dRet24 < 0` Law & `CORE25 V3.1 (#30–#34)`:** Built strictly isolated on `162+` clean Binance perps (`173` TradFi blocked, real coin-unit OI, `0.40% RT + 2.0% SL overshoot`, `1m` wick checks):
  - `UNI_dR0 + M5 + DC12` (`rt0 <= 40%`, `dRet24 < 0`), **`S3_WF`** *(built after **`C-25`**: adding `223` unseen listings broke old `S3_fl35 lW>=0.35` to `PF 0.91`! `S3_WF` jumped `6Y 695c` to **`WR 60.6%, PF 1.92, \$5,174, 1m 213/213 exact`**!)*, and **`PD_dR<0 (gr>=25%)`** (hedge only, `p = 0.0819`).
  - Also caught & fixed **`C-22`** (`k=336` hiding `43` early-listing trades → honest `k=48`), **`C-23`** (`|frBps|` crash truncation), **`C-24`** (`realizedFundingUsd` sync), **`C-27`** (alphabetical tie-break `A→Z \$5,188` vs `MED \$3,768` → deterministic `qv24↓` / `frBps↑`), **`C-28`** (`VIX>=22` Simpson's split `-3.45%` vs `+12.55%` → `0.5×` half-scale), and **`C-30`** (`#33` limit `useDeadCut12`).
- **No Premature Kills Rule (`AGENTS.md` §1):** Sparked by Turn `#356`: *"do you think that we are killing rough diamonds way too early? be honest"*. Re-audited rough diamonds, codified 4 checks before any permanent `KILLED` label!
- **CRITICAL `C-32` Timestamp Catch (`phase195–195b`):** Caught that `metrics_5y_weekly` stores the **full-day mean** of `dStr` (`00:00Z..23:55Z`). Entering strictly causally (`tDayStart + 24h`) **retracted `N2_dR0`'s blind `84.6%`** (`→ 35.3% -7.66%, n=17`!) while **confirming `PD_W + gr>=25%` blind `2022–24` (`n=38, WR 73.7%, +6.09%, t = 4.30`)** — though `phase197` flagged `PD_W`'s `EX-10C` coin concentration (`-3.39%`!).

### Plain-English ML, `Market Weather`, & Beast Indicators (`phase196–207`)
- **Unlocked `Wallet A (Control)`** (explicit user request) with active 4-layer ML Monitor/Writer (`walletAMlMonitor.js`), plus isolated **`#35–#37`** (`shadowVanillaMl.js`: currently `#35: \$1,014.47 · #36: \$1,016.91 · #37: \$1,031.04`). User laughed at cockpit jargon (`"bro what is this lol, can you explain in human language?"`) → rewrote ML lines into plain English, added **ML brain activity** card (duplicate `#mlActivityCard` fixed `C-35`), and made **all `40` Wallet A-Lab rows clickable**!
- **`STRONG_SHORT` Structural Autopsy (`phase196–201`):**
  - `SHORT_COVERING` bug loses in **both** downtrends (`-0.56%`) and uptrends (`-0.84%`); tight wick stops (`-1.23%`) & maker limits (`-0.74%`) hurt; shorting weekly winners (`ch7 >= +10%`) got smoked (`-1.30%`).
  - **`LH1e + BTC24 > 0`** looked awesome on `18M` (`\$1,617, 1m 683/683`) — **then died always-on in `6Y 695c` (`\$565, DD 70.8%, TORT \$199`)!**
  - **Classic Market Weather proved (`phase201–203`):** Never short alts in bull weather, fresh stablecoin inflows (`> +2%/30d`), or crypto vol spikes (`DVOL 5d Δ > +3`). Built isolated **`contextEngine.js`** + **`#38–#40`** (`shadowBeast.js`): **`#38 FHI96_BEAR`** (`6Y 695c: n=512, WR 67.6%, PF 1.95, \$1,696, DD 12.1%, TORT \$1,582 / DD 8.2%, 1m 349/349 exact Δ=0.00%`!).
- **Testing Beast on `#31`, `#27`, `#28`, `#29` (`phase204–206`):**
  - Direct filtering hurt `#31` (`P=17.4%`) and carry (`DVOL` scaling hurt because market-neutral carry *profits* from vol spreads; removing existing `Stables30d<0 → 0.75×` wrecked `#28` `P=4.0%`, DD `18.6%→23.2%`).
  - `A20` Simpson's trap (`C-33`): `10Y20d>+0.10` looked bad in both eras (`-1.38%/-0.76%`), **yet halving `A20` in `#28` crashed Sharpe odds to `P = 2.9%`!**
  - Non-competing blends: **`85/15 #31 + #39`** (`18M SRm 4.34 → 4.44, P = 96.7%`) and **`90/10 #28/#29 + #38`** (`6Y` smoother DD `18.6%→15.4%, P = 92.5%/92.3%`, less total compounded dollars — `C-34` noted).
- **Speed catch:** Running `phase204` + `phase205` in parallel with `toISOString()` inside inner loops dragged `13m+`. Solo integer-day memoization cut `phase206` to **`164.5s`** and `phase207` to **`53.6s`**.
- **Unseen `Dec 1–25, 2026` Check (`phase207`, `692c / 2,185d`, `C-36`):**
  - `#28` **still #1 safest** (`\$5,820,516 N7 / \$9.88M W3, DD 18.6%, SR 3.63, 22:+21%, Dec26:+8.4%`); `#29` **still valid high-dollar twin** (`\$8,930,757 N7, DD 22.5%, SR 3.59, Dec26:+7.8%`). Pure carry unseen Dec 2026: `#27 +3.76%`, `#29 +3.17%`.
  - **`UNION-B` (`P(SR)=1.9%`), `UNION-C` (`8.1%`), `W2/W3` (`1.1%–4.9%`), `A10` (`1.0%`)** ALL still crushed!
  - **Surprising shift (`C-36`):** `#28 LK_OFF+W6` jumped to `\$6.50M, DD 17.6%, Cal 11.07, P(SR)=44.5% (Q:58.5%)` — still a coin flip, keep live `#28` untouched, **keep watching `LONG_KILL`!**
  - **First live trade opened on `#28` & `#29` (`2026-12-29`):** `FRAXUSDT CAPITULATION_FLIP LONG` at `\$0.3606` (`\$124.92`, currently `-4.77%`), first carry rebalance `08:00Z`.

---

## Our 12-Step "How to Kill a Strategy & Rebuild It Stronger" Playbook

This is the repeatable forge we invented over `207` phases. Whenever we test a new idea (or try to crack an old one), run it through this exact gauntlet:

1. **Isolate & Protect Winners:** Never touch locked live engines while prototyping (`shadow*.js` + isolated JSON ledger). Load `BTCUSDT` separately!
2. **Start With Brutally Honest Plumbing:** Deduplicate funding timestamps, require `fl.t > entryTs`, purge halted/flat bars (`H=L`), remove return clamps, check exact `k=48` warmup (log early listings), block TradFi/stablecoins, and run **solo** scripts with integer day keys.
3. **Always Test Both Directions + Naive Controls:** Test the signal, its **inverted side** (with real funding paid/received + SL/TP), and dumb controls (`0_RAND`, `0_DT14`) under the exact same cost model (`0.40%` RT + `2.0%` SL overshoot, `SL` checked before `TP`).
4. **Never Kill a Rough Diamond on One Test (`AGENTS.md` §1):** Before stamping `KILLED`, check multiple horizons (`36h/48h/72h/96h`), structural conditioning (`BTC 4h/50d`, `dRet24 < 0`, `flPct`, `greenBr`, `VIX`, `Stables30d`, `DVOL5d`), sign inversion, and orthogonal pairing. Otherwise label **`WATCH` / `RAW_MISS`**.
5. **Run the Trade-by-Trade Autopsy:** Split winners vs losers by `MFE`/`MAE`, hold hour, listing age, coin volume tier, funding interval (`1h/4h/8h`), exchange (`MEXC` vs `Binance`/`Gate`), and `obiPct===0`. Look for *why* losers bled and *which* exact trades carried PnL.
6. **Check Real Portfolio Physics (Not Just Per-Trade Averages!):** Simulate **hourly Mark-to-Market (`DDc` close & `DDw` worst wick)** inside a **single shared-margin wallet** (`maxExp <= 1.0000×`, slot caps, cooldowns, switching fees). Remember `phase154 → 155` and `C-33`: *per-trade winners can destroy portfolios, and per-trade losers can stabilize them!*
7. **Eliminate Lucky Ordering & Concentration:** Run **deterministic tie-breaks** (never alphabetical/API order — `C-27`!), **`EX-TOP-10-COINS` / `EX-TOP-20-COINS` portfolio re-sim** (never raw list filtering — `C-13`!), symmetric trimmed mean, and `EX-2022` / `EX-OCT25`.
8. **Zero-Survivorship & Blind Splits:** Include **`unseen_2025_2026_listings`** (`692–697c 6Y` for OHLC/funding), **`2021–23 vs 2024–26` Simpson's paradox splits**, and untouched windows (`Q1/Q2 2025`, `2020`, `Dec 2026`).
9. **Exact `1m` Intrabar Wick Parity:** Stream real `1m` chunks (`SL` before `TP`, `0` hidden `TP→SL` flips) before trusting any `15m`/`1h` result.
10. **Execution & Regime Torture:** Delay entries (`k+2h..k+12h`), spike fees (`0.60%–2.0%` RT / `FULL QUAD 2×` fee + `3%–5%` SL slip), test `-45%` simultaneous flash gaps, and `±20%` `40`-trial parameter jitter (look for wide **plateaus**, never single spikes).
11. **Statistical Honesty:** Clustered/Welch `t`-stats (never naive CLT on crash days), **`1,000`-perm feature nulls**, **`5,000`-path paired block bootstrap (`B=14d`)** vs the current champion (`P(SR)` not just `P(Eq)`!), and **`DSR`** (`M = 500–3,500`).
12. **Rebuild Clean, Shadow Live `45–90d`, Keep Auditing:** Promote only verified upgrades into an isolated forward-paper book, log everything with exact numbers, and **stay willing to retract your own winners when live data or better archives speak!**

---

## Master Retractions & Reversals Table (Proof This Diary Is NOT a Bible)

| Old Belief / Result | What Overturned It | Honest Current Verdict |
| :--- | :--- | :--- |
| `FUNDING_UNWIND` (`+\$139` on `7d 1m`) | `12M 15m` (`n=8,165`): `-0.42%, PF 0.73, t=-7.40` | **`KILLED` (mirage)** |
| `SNIPER v2` (`PF 2.36, +1,153%`) | Blind `Q1/Q2 2025`: **`-39.8% / -36.6%`** | **`KILLED` (data snooping)** |
| `MR < 25` exit | `2026 3×`: **`\$10,000 → \$82.02` (`97` liqs)** | **`KILLED` (SMA-catchup bug)** |
| `L7_BTC_CALM` (`btc24 > -3`) | `C-01` (`BTCUSDT` silent-drop fix): `\$1,144, SR 0.23` | **`RETRACTED` (`L7` wins IN crashes!)** |
| `15% 3x` daily-blend (`DD 15.9%`) | `C-05` shared-wallet MTM: **`DDw 45.7%, P30=95.2%`** | **`RETRACTED` (use `8%–10% 2x`)** |
| `OVL 30% ARMOR` (`\$1.54M`) | `B-115-OVL-LEAK` (`1.30×`, `481` leak days) | **`RETRACTED` → `\$787k–\$803k` at `1.00×`** |
| `FC1_7_Q20` pure carry | `B-126` dedup + `B-140` `686c`: post-`23` `H2 SR 0.96, 26:-29%` | **`RETRACTED` (replaced by Carry+`CVD`)** |
| `phase154` `RED72-only` > `MonV2` | `phase155` `20`-slot MTM: `P(SR)=1.3%–2.8%` | **`RETRACTED` (keep `MonV2`)** |
| `S3_fl35 lW>=0.35` (`6Y 472c`) | `C-25` (`+223` unseen coins): `UNSEEN PF 0.91` | **`RETRACTED` → replaced by `S3_WF`** |
| `N2_dR0` blind `M5Y` `WR 84.6%` | `C-32` (`dStr` full-day mean leak → `+24h`): **`35.3% -7.66%`** | **`RETRACTED` (`WATCH`, not live)** |
| `LH1e + BTC24>0` `18M` (`\$1,617`) | `phase200` `6Y 695c`: **`\$565, TORT \$199`** | **`RETRACTED` always-on → bear-gated `#38`** |
| `A20` `10Y20d>+0.10` (`-1.38%/-0.76%`) | `phase206` portfolio test: **`P>#28 = 2.9%`** | **`RETRACTED` as `A20` filter** |
| `LK_ON` indisputable (`P(SR) for OFF=22.2%`) | `phase207` (`692c + Dec 2026`): `LK_OFF` jumped to **`\$6.50M, DD 17.6%, P(SR)=44.5%`** | **Softened to `WATCH` (`C-36`)** |

---

## Open Rough-Diamond `WATCH` Queue & Next Experiments
1. **Monitor live `#27–#40`, `P1`, `U1`, `C1`, `T1`, `R1`, `Q-10K`** (`45–90d` forward paper gates — `#28/#29` took first trade `FRAXUSDT` today, `08:00Z` carry starts!).
2. **`L1` New Listing Decay Short** — only non-A-Lab survivor not yet wired into a live shadow tab (`low_cap_binance_deep_analysis.md`).
3. **`UNI_dR0` half-size on `10Y20d > +0.10`** (`18M` lead from `phase204`: `WR 54.7% +9.81%` vs `35.4% +1.70%` — untested as sizing rule!).
4. **Exact `phase203` `512`-trade `#38` blend vs `#28` / `#29`** (`C-34` follow-up).
5. **Continue `LONG_KILL` live tracking (`C-36`)** & `S3_WF` `lowerWickRatio` (`C-29`).
6. **Chronological Journal Volumes I–IV + Field Guide:** **ALL `DONE`!** See links in the Quick Bookmark Tracker above. *(Stage 6 stays ongoing forever — every future test, bug catch, retraction, or live trade observation gets appended under `AGENTS.md` §4.)*
