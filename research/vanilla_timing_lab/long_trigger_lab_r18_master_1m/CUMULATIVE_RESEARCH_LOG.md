# Cumulative Long Trigger Research Log (R1–R18)

**Updated:** 2026-12-29 AST (`long_trigger_lab_r18_master_1m`)  
**Status:** Living empirical log — no live promotion (`NO_LIVE_PROMOTION`).  
**Conservative cumulative trial ledger:** **`684` global / `553` Long** (`679` global / `548` Long through R17 + `4` new `1m` mechanisms in R18 Step 2 + `1` confluence combination in R18 Cycle 2; `V1M_*` and `H5` are untouched controls, Step 1 parity is `+0`).

> **Scope & Honesty Note:** All historical archives mined through R18 (`2021–2026-12-26`) are **diagnostic only** — never a fresh holdout. Post-`2026-12-29T12:28:00Z` (`08:28 AST`) live/pilot outcomes were never read. Original `$1,000 -> $2,000 / 30d × 18m = $262,144,000` remains recorded in history as `UNPROVEN` and capacity-impossible at late sizes; current objective (updated journal charter) is to find the **true defensible upper limit of consistent net return at realistic capacity**.

---

## 1. Round-by-Round Progression (Compounding Lessons)

| Round | Focus & Data | Key Result / Discovery | Trial Delta (`G / L`) | Status |
| :--- | :--- | :--- | :---: | :--- |
| **R1–R5** | Vanilla gate ablation (`A4`), overstretch/exits, `18m` & `hires_s3` depth labs, prospective schema (`long_r5_forward_tape_v1`) | Exposed weak standalone directional edge, `183` refire-overlap Mirage in R4 `H3`, and `top20` vs Binance cumulative depth-band mismatch; built offline fresh-tape admission evaluator. | -> `638` pre-R6B | Frozen |
| **R6–R11** | Episode state machine, causal receipts, fixed-qty funding, `2×2` factorial critique, resettable CUSUM (`R9D` -> `R11A`), multi-cycle adversarial fixtures | Replaced naive factorial subset comparisons; fixed `UNKNOWN` / gap carryovers; uncovered noise-vs-detection-delay tradeoff (`ARL₀` matching required). | -> `666 / 535` | Frozen |
| **R12** | Full crack audit of R9–R11 & raw caches (`72 KB`, `6/6` tests) | Caught `10` real cracks: `R9D` wired instead of `R9C`/`R11A`, missing `oi4hObs` receipt gate, unscoped `maxRx`, fail-open `CENSORED`, `OLS_LEVERAGE_TRAP` masked by `hi24*0.98`, `11/11` TradFi leaks (+`12` more in `um.allUsdt`), `okx_` `86/86` DESC, `bspot_` empty files, `302` FRED `"."` rows, zero historical exact settlement `markPrice`. | `+0` (`666 / 535`) | Frozen |
| **R13** | Hardened multi-coin engine + `l10` 6Y spot-vs-perp diagnostic (`5/5` tests) | Fixed R12 off-grid `T1_BAYES_V2`, alphabetical tie-break -> FNV-1a, `UNKNOWN_OPEN_LOCK`, `staleEvalCount=0`, `±15s` kill. `R11A_MAD_GARCH` cut FAs `4.25–4.6×`. `SPOT_ABSORP_POS` `-0.189%`. | `+1` (`667 / 536`) | Frozen |
| **R14** | 3-cycle roadmap: `l10` day-clustered checks + `R14A_NW8` + `engine_r14_multicoin.mjs` | `OPP_SPOT_WEAK_PERP_BUY` trailed `RAW_PERP_BUY_POS` by `-0.180%` but decayed `4.9×` (`+0.265% -> +0.054%`). `COIL_6H_SPOT_LED_ACCUM` flipped `+0.387% -> -0.528%`. **`R14A_NW8` (`nwLag=8, h=4.44`)** beat `R11A_NW4` and crushed `R9D` (`6.8×` `SLOW`, `4.4×` `DEC8`) at matched `ARL₀`. | `+1` (`668 / 537`) | Frozen |
| **R15** | Capacity engine (`engine_r15_limit.mjs`) + `223` unseen 2025–26 listings (`3/3` tests) | Caught `gate_` `33.7%` & `okx_` `10.5%` column flips (`col2 > col1`), `10.03%` dead bars, `91.7%` `4h` / `7.1%` `1h` / `1.2%` `8h` funding; proved Almgren-Chriss `maxMonthlyProfit ∝ ADV × (netEdgeAt0)³`. Killed `M1` (single-day `+191.39%`), `M3` (both sides lose); caught `0.8%` pool phantom-alpha bug on `M2` (`exUnivTot=-0.421%`; `fng>=40` rough diamond `3/3` eras positive delta). | `+3` (`671 / 540`) | Frozen |
| **R16** | Exact `1-MINUTE` microstructure on `hires_s3` (`25` alts + `BTC` `30d`, `6.67M` bars) | Killed `T1M_A/B/C/D/E` (`T1M_B -10.69%`, `SL=62.5%`). `T1M_F` mild stable tilt (`-0.098%/-0.092%`, `exT5=$849.14`). **Discovered exact `1m` ex-funding settlement cliff** (`NEG_EXTREME_20bp [0,+1m] = -0.697%`; `NEG_MOD_5_20bp = -0.231%`, `9/10` coins neg, `dayT=-3.00`; `NEUTRAL = -0.001%`). | `+7` (`678 / 547`) | Frozen |
| **R17** | **`329`-coin** OOS `1m` cliff verification (`14.26M` perp + `8.45M` spot `1m` bars, `30,999` pairs) | **Confirmed ex-dividend law OOS:** `NEG_EXTREME_20bp` `perp[0,+1m]=-0.417%` (`dayT=-10.76`) vs `spot=+0.003%`; `NEG_MOD` `-0.081%` (`dayT=-4.63`) vs `spot=+0.003%`. Self-corrected deferral window (`ft-5m` hurts `-4.2 bps`! Tightened `engine_r17_exact_1m.mjs` to `[ft-1m, ft+1m)` -> shields **`+19.1..+39.6 bps`**, `dayT=+11.51` against missed-settlement latency!). Killed `S1_PERP_POST_SETTLE_DISCOUNT` & `POS_3bp 1h`. | `+1` (`679 / 548`) | Frozen |
| **R18** | **Master `1m` Lab:** Vanilla `50/2d` parity proof + **`93,520,581` `1m` bar / `178`-coin / `15`-month** replay + Cycle 2 autopsy | Solved `50/2d` vs `43–51/18m` gap (`0.30/2d -> 1.36/2d` on `25` coins, `4.5×` fills / `7.8×` episodes). Disproved live Vanilla `8h` (`WR=54.56%` trap, **`tot=-0.955%`, `dayT=-7.29`, `0/9` pos months, KILLED**). Exposed `V1M_LIVE_072_48H` (`$1,106.37`) as **1-coin carry tail** (`drop1 TNSRUSDT -> $883.53` KILLED!). Killed `H1`, `H2`, `H3`, `H4`, `CONFLUENCE_2OF3_60M`. Quantified actual cliff deferral incidence (`64 / 44,263 = 0.145%`). Found consistent `fund>2%` squeeze-carry tail across `4/4` arms (ex-post diagnostic -> needs ex-ante `prevFund` test). | `+5` (`684 / 553`) | **Done (`NO_LIVE_PROMOTION`)** |

---

## 2. Verified Genuine Discoveries (Keep & Build On)

1. **`R14A_NW8` Sequential Detector (`engine_r15_limit.mjs`):** At matched `ARL₀`, Newey-West lag-8 CUSUM outperforms `R11A_NW4` and `R9D` by `4.4–6.8×` on slow/decaying drifts without extra false alarms.
2. **Hardened Causal Execution Engine (`engine_r17_exact_1m.mjs` -> `R15` -> `R14` -> `R12`):** Fail-closed `UNKNOWN_OPEN_LOCK` / `UNKNOWN_FLATTEN_LOCK`, deterministic FNV-1a tie-breaking, `±15s` settlement-boundary dual-bound kill, Almgren-Chriss capacity math, and `1m` ex-funding cliff gate `[ft-1m, ft+1m)`.
   - *Known interface crack to patch next:* `applySettlementCliffDeferralR17` advances `fillTs` to `ft+1m` while spreading `...base` (leaving `base.quote` untouched); callers **must** re-quote at `ft+1m` open (R18 Step 2 already re-simulates at `d.o[defIdx]`).
3. **Ex-Funding `1-MINUTE` Cliff Law (OOS-confirmed across `329` coins & `30,999` spot pairs):** Perpetual prices step ex-dividend inside `[ft, ft+1m]` (`-0.417%` extreme, `-0.081%` moderate, `+0.046%` positive) while paired spot stays flat (`+0.003%`). Avoiding late-fill execution inside `[ft-1m, ft+1m)` shields `+19.1` to `+39.6 bps` (`dayT=+11.51`) when a fill risks missing settlement — though actual incidence on locked `1m` strategy entries is tiny (`0.145%`, `64 / 44,263`).
4. **Vanilla `50/2d` vs `43–51/18m` Mystery Solved:** Closed-`15m` + `48h` + `12h` CD gave `0.30 fills/2d` on `25` coins; exact `1m` developing-bar + `binance.js` `0.72` spot fallback + `8h` TP/SL + `0` CD gave `1.36 fills/2d` (`4.5×` fills, `7.8×` episodes), scaling straight into `~50/2d` across `~500–935` Binance+MEXC hot movers (plus live `btcRS` unlocking `102,336` `SCORE_LT75` minutes in `hires_s3`).
5. **The Live Vanilla `8h` Win-Rate Illusion:** Across `953` exact `1m` trades on `178` coins / `15` months, `V1M_LIVE_072_8H` prints an appealing **`54.56%` WR** (`TP2 27.7%` at `+6.82%` + `BE 30.0%` at `+1.32%`), yet `SL 29.5%` loses **`-10.05%`** and `TIME 12.8%` loses `-2.17%`, producing **`-0.955%`/trade (`dir=-1.526%`, `dayT=-7.29 / -9.51`), `0/9` positive months, and `$849.61` KILLED** (`2×=$843.59`, `exT10=$848.58`).
6. **`FNG >= 40` Consistent Regime Lift (`3/3` Eras) — Still Insufficient Alone:** On `H2`, `H3`, and `H5`, lagged `FNG >= 40` beat `FNG < 40` in every era (`H2_25`, `H1_26`, `Q3_26`), and `H3` turned positive in `3/3` eras (`+0.96%, +0.68%, +1.05%`) — **but** portfolio `PF3` still failed to beat `$1,000` (`H2=$965.03` killed, `H3=$997.63` alive, `H5=$974.07` killed).
7. **Extreme Negative-Funding Squeeze-Carry Tail (Strongest Remaining Clue — Ex-Post Diagnostic Only):** In `fund > 2%` realized-carry buckets, **pure directional return** turned strongly positive across ALL 4 audited arms: `V1M_48H +3.445%` (`n=255`, tot `+10.268%`), `H2 +6.108%` (`n=492`, tot `+12.230%`), `H3 +4.048%` (`n=374`, tot `+9.474%`), `H4 +13.884%` (`n=132`, tot `+19.040%`), while neutral/mild-carry buckets (`0 < fund <= 0.5%`, `0.5 < fund <= 2%`) bled `-0.6%` to `-9.6%` directionally. **Caveat:** realized `fund > 2%` is **ex-post** (future path dependent!); must be tested strictly with **ex-ante `prevFund`** thresholds and `drop1/3/5/10` concentration tests!

---

## 3. Killed / Rejected Ideas (Do Not Re-Run Aliases)

- `M1` & `M3` (R15 unseen listings), `T1M_A..E` (R16 `hires_s3`), `S1_PERP_POST_SETTLE_DISCOUNT` & `POS_3bp 1h` (R17 `329c`).
- `V1M_LIVE_072_8H` (`953` trades, `tot=-0.955%`, `dayT=-7.29`, `0/9` pos months, KILLED).
- `V1M_LIVE_072_48H` (appears `+$106.37`, **fails** `dir=-2.234%`, `dayT=-0.23/-2.92`, `2×=$969.08` killed, `exT10=$883.28` killed, **`drop1 TNSRUSDT -> $883.53` killed!**).
- `H1_VOL_COMP_RS_BREAK` `1m` (`n=29`, `tot=-0.445%`, `PF3=$996.13`; `Q3_26 FNG>=40` `+30.28%` is `n=2` noise).
- `H2_PULLBACK_RECLAIM` `1m` (`n=8,957`, `tot=-0.450%`, `dir=-0.824%`, `PF3=$960.53` killed; inverted Short `-1.623%`).
- `H3_NEG_FUND_QUIET_IGNITION` `1m` (`n=2,598`, `tot=+0.041%`, `dir=-1.098%`, `PF3=$899.05` killed; inverted Short `-1.069%`).
- `H4_SFP_LOW_SWEEP` `1m` (`n=14,604`, `tot=-0.435%`, `dir=-0.491%`, `PF3=$909.78` killed; inverted Short `-0.755%`).
- `H5_MOM_1M_CTRL` (`n=16,519`, `tot=-0.245%`, `dir=-0.478%`, `PF3=$1,006.56` killed; inverted Short `-1.593%`).
- `CONFLUENCE_2OF3_60M` (`n=202`, `tot=-0.807%`, `dir=-2.781%`, `PF3=$949.14`, `exT10=$846.18` killed, negative in `3/3` eras).
- Deferring at `ft-5m..ft-2m` (hurts `-4.2 bps` on `329c`; replaced by `[ft-1m, ft+1m)`).

---

## 4. Open Questions & Next Highest-EV Tests

1. **Ex-ante extreme negative-funding carry + squeeze test (`R19` candidate):** Replace ex-post `fund > 2%` autopsy with **strictly causal `prevFund`** (`<= -0.001 / -0.002 / -0.005` per interval, normalized to `8h`-equivalent rate so `1h`/`4h`/`8h` schedules aren't conflated!), combined with `1m` spot-perp spread/basis, `OI` trend, and `drop1/3/5/10` coin-concentration + **`1m` intrabar MTM kill**! Also evaluate **delta-neutral or spot-hedged negative-funding carry** vs directional Long.
2. **Patch `applySettlementCliffDeferralR17` quote handling:** Clear or require a fresh `observedAskQuote` callback whenever `deferred === true` so no caller can accidentally reuse a pre-deferral quote price.
3. **Add `1m` intrabar MTM kill to `pfSim`:** Upgrade R18's realized-exit portfolio simulator to enforce continuous `1m` adverse MTM equity checks (closing the minor gap vs `engine_r14_multicoin.mjs`).
4. **Fresh prospective tape (`long_r5_forward_tape_v1`):** Requires explicit owner approval before launching any collector; until then, every historical `2021–2026` result stays `DIAGNOSTIC_NOT_FRESH`.
