# `token-scanner` Lab Notebook — Volume II: Acts IV–V (`2026-12-28 01:18Z → 11:45Z`)

> **Coverage:** Transcript `L2,551 → L6,250` (Turns `#147–#264`) · Cross-checked against `frontier_non_ohlcv_alpha_report.md` **`§1–§51`**.
>
> **How to read this notebook:** Living lab diary — **NOT a bible.** Every number below reflects the code, archives, and cost assumptions on the day it ran. Bugs we caught in our *own* backtests are kept front and center right next to the winners — because catching a fake `\$2,887` exit bug or a `|| 1` contract bomb is worth *more* than ten shiny backtests.
>
> **Index:** [CHRONOLOGICAL_JOURNAL.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CHRONOLOGICAL_JOURNAL.md) · [Volume I](file:///Users/tenebrisx/Downloads/token-scanner/docs/journal/vol1_eras1_2_dec25_27.md) · [chronological_diary_roadmap.md](file:///Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/chronological_diary_roadmap.md)

---

## Chapter 4 — Moving Beyond Candles: `PCVD_EQ75_MULTI`, `5.12M` `1m` Parity, `P1`, & `U1` (`01:18Z → 06:00Z`, `L2,551–L3,873`, `§1–§28`)

### 4.1 The Non-OHLCV Breakthrough (`PCVD_EQ75_MULTI`)
After `750+` pure-price trials hit a ceiling at `TRI_OLD` (`\$30,237, DD 15.3%, SR 1.37, DSR 51.0%`), we downloaded genuinely non-OHLCV historical layers into `~/token_scanner_cache/frontier_data/`:
- **`696/696` Binance S3 zero-survivorship perp `1d` klines** with `takerBuyQuoteVolume` (`2021-01 → 2026-11`).
- `l10` Top-10 `1h` spot/perp/premium (`51,648–51,840h`), `t85` Top-85 `1d` spot/perp/basis, Deribit `DVOL` (`2,106d`), DefiLlama `stables` (`3,030–3,317d`), `FRED` macro, `FNG`, and `18M` `OI/whale/retail`.

**The breakthrough formula (parameter-free average of `L ∈ {7, 14, 21, 28}d`, `Top-75`, `15L/15S`, `7` staggered tranches, `SL+60%+5gap`):**
- Daily taker imbalance: `CVD = (2 * takerBuyQuoteVol - quoteVol) / quoteVol`.
- **Huge physics law:** **Equal-day mean crushed volume-weighted CVD (`SR 1.87 vs 1.18`)** because a single blow-off spike day hijacks a 3-week volume-weighted sum!
- **Standalone (`\$10k`, `1.0×`, `14bp` RT, `694` coins):** **`\$135,224 (+58.5%/yr, DD 20.0%, Cal 2.93, SR 1.87 [1.98 / 1.87], DSR950 89.4%, 6/6 yrs green: +95/+14/+31/+26/+92/+93%)`**.
  - **Strip `100%` of funding (price-only!):** **`\$60,315 (+37.4%/yr, DD 22.7%, SR 1.33, 6/6 yrs green)`** — real aggressive order-flow alpha!
  - **Even at `lag+1d` / `lag+2d` (matching live Binance S3 daily archive lag!):** `SR 1.77 (\$110,872)` / `SR 1.74 (\$102,070)`.
  - **Capacity (`1%` of `P10` 24h ADV at `3.33%/leg`):** `\$9.2M` equity.
  - **Honest concentration caveat:** `ex-TOP-10 coins` drops to `\$32,625 (SR 0.96, 2026: -10%)` — real edge, still watch coin concentration!
- **`TRI_EQ75M` (`C3 + T1_SPOT + PCVD_EQ75_MULTI <= 1.0×`):** **`\$48,694 (+32.3%/yr, DD 9.0%, Cal 3.59, SR 2.45 [2.33 / 2.56], DSR950 99.7%, 6/6 yrs green)`** (`PRICE-ONLY`: `\$37,204, SR 2.04`).

### 4.2 What Got Killed & What Caught Us Lying (`§3`, `L2,757–L2,866`)
- **`SPOT − PERP CVD Divergence` (dashboard headline!):** **DEAD** on both `L10` (`-25%..-64%`) and `Top-85` (`-61%..-69%, SR -0.92..-1.02`).
- **`SPOT_ONLY_6Y`:** `\$8,187–\$9,998 (SR -0.10..+0.08)` — perp taker flow ≠ spot taker flow!
- **`Top-85` Selection Trap:** Inflated `PERP_CVD_21d` from **`\$83,078 (SR 1.18)` → `\$188,860 (SR 2.24)`** (and `PRICE-ONLY` `SR 0.54 → 2.02`)! Permanent lesson: **never trust a pre-selected survivor list.**
- **Rank-IC Skew-Paradox Catches (`oiValToVol24`, `spotToPerpSzRatio_24h`):** `oiValToVol24` posted **`t = +16.3` Rank IC** — yet real L/S broke even (`SR -0.00`)! `SmartMoneyDiv` (`whales buying while retail sells`) **lost `-57.7%` (`SR -1.65`)**!
- **`WHALE/RET DIV` (`5Y`):** `-\$8,510 (-3.2%/yr, DD 63.1%)`. `topPosLS`, `topAcctLS`, `takerLS_5m` all `-21% to -23%/yr`.
- **The `EPICUSDT` Anti-Cheat Simulator Bug (`L2,820`):** Our own forensic check caught `4` bugs in the early `1m` simulator — including `EPICUSDT` stuck-exit trapping **`+\$2,887` (`62%` of the `+\$4,661` profit!)**.
- **Wallet E Live Audit (`L2,847`):** Confirmed live Wallet E *did* let losers ride into `CHOP_NO_TRADE`.
- **Why no black-box ML brain traded live (`L3,606`):** Every early adaptive ML (`CoinBrain V6/V7`, `30d` rule tree) failed to beat clean deterministic math once checked out-of-sample.

### 4.3 Building `5.12M` `1m` Live-Parity & Wiring `Wallet P1` + `Wallet U1` (`§11–§28`)
- User pushed for **`>= 99%` live-parity backtesting** (`L2,758`) → built `hires_s3` (`5.12M` real `1m` bars w/ mark/index/premium, `5m` OI/whale/retail, `30s→1m` L2 `bookDepth`), plus multi-exchange live fallback (`OKX`, `Gate.io`, `MEXC`, `Bitget`, `Binance S3`).
- Stacked verified math upgrades (`§22–§28`):
  - **`MAD Robust-Z ±4.0`** (`7Y DSR 99.9%`, `1m SR 2.70, SL: 0`)
  - **`√|robz|` conviction sizing** (`1m SR 2.73–2.80`)
  - **`CLV 85/15` wick absorption** (`SUPER-G / SUPER-X`: `7/7` sweep on `5.12M` `1m`!)
  - Live-tape replay (`924` cycles, `16,467` tokens): **`99.94%` state parity, `100%` Strong Long / V3 Combo parity**.
- **Wired live (`05:37Z–05:58Z`):** `Wallet P1` (`PerpCVD`) & `Wallet U1` (`U1_SUPER_D`, `U1_SUPER_G`, `U1_SUPER_X`, `U1_BAL_LEGACY`), fixed `swFee` rollover bug (`L3,857`), and documented plain-English live coin tables so the dashboard actually made sense to a human.

---

## Chapter 5 — Execution ML, 3 Rounds of Executioner Demolition, & `V5` (`06:00Z → 11:45Z`, `L3,874–L6,250`, `§29–§51`)

### 5.1 Execution ML (`Q-10K`, `ADAPT v1 → v2 → v3`) & `CARRY_ACCEL` (`§33–§43`)
- Built **`dailyAudit.js`**, multi-venue **`SOR`** (catching `ANTUSDT`-style cross-venue ticker collisions!), Stage 1 4-way shadow arena, and Stage 2 real-trade FIFO queue probe **`Q-10K`**.
- **Column-index bug caught in `Phase 36A` (`L4,849`):** `all697_perp_1d` stores `tbq` at **`r[7]`, NOT `r[6]`**! Fixing that single index jumped `BASE V2G` from **`\$13k / SR 0.41` → `\$59,504 / SR 1.76` (`5/5` yrs green)**!
- **`ADAPT v3`** (patient wide-spread SOR + symmetric child re-peg, `156,480` real `1m` `bookDepth` orders):
  - Won **`7/8`** stress worlds (`BASE 20.29 bp` vs `TWAP30 33.02 bp` vs `TAKER 54.17 bp`, saving **`+\$448k` at `\$10M`**!).
  - **Only broke in 4-way `APOCALYPSE`** (`thr10 + q=0.12 + rst15 + rej25% cross`: `33.81 bp` vs `TWAP30 33.02 bp`).
  - Upgraded `train_exec_ml.mjs → v4` (median imputation, Huber IRLS `δ=15bp`, seeded day-block bootstrap, `Q90` calibration `0.82–0.96`).
- **`CARRY_ACCEL (1/45)` (`§41–§42`, `25/25` positive plateau):** Orthogonal carry sleeve wired as `P1_CARRY_1_45` & `U1_SUPER_X3`. **Executioner honesty check (`phase46b–47`):** `SUPER-X3` lifted Sharpe (`2.81 → 2.97`) and `EX-TOP-10` (`2.05 → 2.30`), **but triggered `5.4×` more short liquidations (`49` vs `9`)**, cut raw `$` `-42.7%` (`\$1.18M` vs `\$2.05M`), and fell in `2026 PRICE-ONLY` (`SR 1.64` vs `2.13`) → stayed challenger while `SUPER-X2` stayed primary!

### 5.2 The 3 Rounds of Executioner Demolition (`§44–§46`, `phase46–48`)
**Three real FIFO bugs killed in `limitExecutionSim.js`:**
1. **Re-peg lookback leak:** Window-1 prints older than the re-peg could falsely fill Window-2 limits → fixed via `windowPlacedAtMs` + clearing seen-IDs on re-peg.
2. **Re-peg partial-fill drift misallocation:** Early fills inherited the *final* window's limit drift → fixed via cumulative `filledMakerDriftSum`.
3. **Same-millisecond burst truncation** (`-60` ID cap → `-500` `lastTsSeenIds` cleared strictly on `ts > lastTs`) + ascending sort guard.

**Seven silent live bugs killed in Round 2 (`phase47`):**
1. **Crossed order book illusion** (`bitget MAGMAUSDT`: `BUY > mid`!) → `CROSSED_BOOK` rejection.
2. **Legacy re-peg `initLimitPrice` poisoning** (`9` poisoned rows, e.g., `BEATUSDT spr 329.42 bp`!) → never copy post-repeg price into `initLimitPrice`.
3. **`100×–10,000×` silent `|| 1` contract multiplier bomb** (OKX `BTC = 0.01`, MEXC `BTC = 0.0001`!) + trade-poll cap `40 → 80` oldest-first.
4. **Train/serve `-4σ` imputation skew & broken ML `promoted` gate** → exported `featureImputeMedians`, flagged **`65.7%` MEXC share**, locked `promoted: false`.
5. **Over-optimistic missing-`band02` fallback** (`0.25 → 0.12` matching live thin alts `0.116–0.163`).
6. **Four `preTradeReconcile.js` gaps** (sign-flip blocks, `C1/C3` `ep.legCount` division, drop exact net-zero crosses, `U1`/`T1` freshness).
7. **Live illusion double-check:** Verified **`BIGTIMEUSDT` `-8.3%..-11.9%/day` funding was REAL** (`collectCycle: 1` hourly squeeze!) — AND proved live **`queue_executions.jsonl` (`35/35`, `100%` `MAKER_FILL`, `0` fallbacks)** had zero negative examples (`trainNeg = 0, testNeg = 0`), so paper `\$50–\$150` clips **cannot** yet train `P(MAKER_FILL)`!

**Bonus Round 3 catch (`phase48`):** Fixed a bogus `2-leg` `C1` backtest bug (`X2` jumped `\$2.00M/DD 36.1% → \$2.13M/DD 24.3%, SR 2.92`; `X3` jumped `DD 30.7% → 20.3%, SR 3.14`) and audited **`115` `mega_7y/1d` gaps (`103` in `2022`!) + ticker collisions (`BNXUSDT -98.1%`, `ANTUSDT +996.9%`)**.

### 5.3 Signal Engine Lab & Dimensionless `V5` Champion (`§47–§50`, `phase49–52`)
- **The user's seed quote (`L5,531`, Turn `#243`):** *"geniunly don't kill something that has potential tho, I know I said to kill it, but I lowkey..."* — planted the culture that later became `AGENTS.md` Rule 1!
- **Fake illusions caught & killed in `phase50a–50c`:**
  - `LONG_SL close 35%` faked `\$3.97M (SR 3.37)` by capping gap-downs at `-35%` → honest uncapped gap-through dropped it to **`\$1.95M (SR 3.18)`** (kept `50%`!).
  - `SHORT_TP wick` daily re-trigger artifact → replaced with 1-shot SL-first limit!
  - `ENS 5+2T`, `LONG_KNIFE` (`-\$395k..-\$961k`), `LONG_CHASE`, `CARRY + TP`, `2-tier TP 25/45%`, and **`8` new perp factors** (`F1_FLOW_ACCEL..F8_DONCHIAN_20`) all lost or overlapped.
- **Dimensionless `V5` (`shortRet7ZCap = -1.5σ` + `shortTpRvMult = 6` clamped `[15%, 55%]`, `pen=2%`, `7Y <= 1.0×`):**
  - **`SUPER-X6` (`V5`):** **`\$3,327,283 (134.2%/yr, DD 13.8%, SR 3.30 [3.38/3.21], Cal 9.72)`** *(beat `X5` on all 5 stress tests!)*
  - **`SUPER-X6_15` (`+15% C2/60 V3`):** **`\$2,443,429 (123.8%/yr, DD 12.1%, SR 3.47, Cal 10.22)`**
  - **`SUPER-X6_25` (`+25% C2/60 V3`):** **`\$1,955,455 (116.6%/yr, DD 11.9%, SR 3.55, Cal 9.77)`**
  - **Independent `223` unseen `2025–2026` listings (`1h`, SL-first):** `HOLD 7d -0.14%` → **`z >= -1.5σ + 6×rv20: +0.14%` (`+27 bp/leg`!)**.
- **Adversarial CIO Audit (`phase52`):**
  - **Almgren-Chriss capacity (`X6`):** `\$10k SR 3.29` → **`\$1M SR 3.24 (DD 14.2%)`** → **`\$10M SR 3.12 (DD 15.0%)`**!
  - **Purged `6` bad tickers (`BNX, ANT, LUNA, FTT, USTC, LUNA2`) + `-50%` gap haircut:** `X6` **`\$2.44M (SR 3.07)`**, `CLEAN 2023+: SR 3.14 (DD 10.7%)`, `CLEAN 2025+: SR 3.20 (DD 7.9%)`!
  - **Blind WF (`zCap × rvMult`):** `2020–22` pick → **`2023–26 SR 3.19`**; `2023–24` pick → **`2025–26 SR 3.20`**!
  - **Latent live bug fixed:** `markP1Live` cross-venue `>35%` ticker-collision skip guard!

---

## Things From Volume II We Might Re-Visit Someday
1. **`ADAPT v3` live execution** — still waiting on `Q-10K` queue fills (`trainNeg = 0` problem on tiny clips; needs real partial/fallback observations or larger-size queue logs).
2. **`DVOL_ETH − DVOL_BTC` spread (`§3.1`)** — `<= 13.1 → ETH/BTC -1.67%` vs `> 13.1 → +2.81%` across `68` 30d windows; never tested as a dedicated pair-timing sleeve!
3. **`SEMI_VAR` (`RS+ − RS−`, `§3.4`)** — `\$38,053 (+26.6%, SR 0.88)` intraday realized semivariance factor (parked, never tested inside `CORE25` or Bear Weather!).
4. **`C1/T1` standalone drawdown trade-off** — `PURE P1 X3` runs **`DD 15.2%, Cal 5.49`** vs `SUPER-X3` `DD 30.7%` (remember `phase47`!).

*Next volume: **Volume III — Deep-Mine Acts VI–VII (`L6,251 → L8,500`, `Wallet A-Lab #1–#26`, `B-93`, `B-97`, `B-115-OVL-LEAK`, & the `686`-Coin `\$5.8M–\$15.2M` Carry+`CVD` Monster `#27–#29`)** — ready whenever you say `"continue"`!*
