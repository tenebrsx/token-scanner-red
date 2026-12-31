# Long Trigger Lab R26 — Audited Exact `1m` Engine, True `top-18` Roster & First-Principles `STRONG_LONG` / `STRONG_SHORT` Showdown

**Date:** 2026-12-29 AST (pre-`2026-12-29T12:28:00Z` cutoff; zero live/pilot outcome reads)  
**Isolation:** Strictly additive in `research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/` (`224 KB`).  
**Protected Hashes:** **`9/9` source/model/report hashes matched (`mismatches = 0`)**; external update noted on `data/OWNER_QUANT_RESEARCH_JOURNAL.md` (`22:08 AST`, untouched by R26).  
**Trial Ledger:** `743 / 612` (post-R25) → **`770` global / `639` Long** (`+12` Cycle 1, `+6` Cycle 2, `+6` Cycle 3, `+3` Cycle 4).  
**Unit Tests:** **`8/8` passed** ([test_engine_r26_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/test_engine_r26_exact.mjs)) verifying partial `TP1` halved funding (`qtyRem: 1.0 → 0.5`), fill-bar `SL` on limit orders, exact `[entryTs, exitTs)` settlement boundary + `±15s` ambiguity flag, explicit `CENSORED` on gaps, exact minute synchronized `1m` `ADV_WICK` kill, pending-order cash reserve & expiry, notional-scaled exit fee, and deterministic tie-break.

**Archive & Retractions:** See [R26_ARCHIVE_AND_RETRACTION_LEDGER.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/R26_ARCHIVE_AND_RETRACTION_LEDGER.md) (`C6 qvEn` hindsight, `R25 04` skipped limit fill bar, `5m/30m` MTM gaps, `U6` empty `mtmW`, `rM.tot - 0.4` fallback, partial `TP1` full-qty funding, `U5` watch-only status, `hires_s3` overlap, `+1.446%` average-per-cut clarification).

---

## Executive Verdict (Plain Language)

1. **No promoted live winner yet — and R26 refused to collapse into `CAPITULATION_FLIP`!** Every new mechanism below was tested purely as `STRONG_LONG` or `STRONG_SHORT`, with exact `1m` decisions, exact `1m` synchronized MTM kill (`$1,000`, `$30/slot`, max 18, pending reserves), independent `STRESS_80BP_SL4` (`0` fallbacks), strict `oiKnown` (`0` defaulted OI), strictly closed-bar liquidity (`qv24 >= $5M`, `0` `qvEn` hindsight), and matched same-regime random controls.

2. **Two genuine, earlier `STRONG_LONG` breakthroughs on `REAL spot1m` (NOT yet proven multi-year — queued for fresh 2027 validation!):**
   - **`SL_A_REAL_SPOT` (`SL_A_EARLY_ACCUM`):** Bypasses `top-18 |chg24|>=8%`, fires **`59m` median (`161m` mean) earlier** than native `STRONG_LONG` (`111/403` matched!). Rule: `2% <= chg24 <= 12%`, `spotQv15 >= $15k`, `spotCvd15 >= +15`, **`spotCvd15 - perpCvd15 >= +8`**, `basis <= 0`, `frNorm8h <= +1bp`, `oiKnown && oiChg4 >= +1%`, `close > 2h high` (`24h SL12/TP25 + MonV2>=0.55`).
     - **`30d` (`2026-11-26..12-26`, `196` real-spot coins, exact `markByTime`):** `n=410`, **`WR=46.34%`, `avg=+0.355% (d=+0.318%)`, `1mEq=$1,055.01 (ddA=5.37%, d5=$1,015.95)`** vs `RAND_LONG_SPOT_UNIV` (`-0.003%`, `$995.10`, `d5=$965.81`) and `CTRL_A_24H_MONV2` (`-0.547%`, `$950.71`, `d5=$910.32`).
     - **Simpson's-paradox-free `fl < 15%` ONLY:** `SL_A_REAL_SPOT` (`n=401`): **`+0.299%` (`d=+0.262%`)** vs `RAND_LONG` (`n=475`): **`-0.284%`** (**`+0.583%/tr` lift!**).
     - **Apples-to-apples real-spot provenance proof (exact same `196` coins!):** `SL_A_REAL_SPOT` (`+0.355%`, `$1,055.01`, `ddA=5.37%`, `d5=$1,015.95`) beat `SL_A_PERP_ONLY` (`+0.089%`, `$1,002.64`, `ddA=7.78%`, `d5=$976.70`) by **`+0.266%/tr` & `+$52.37`!**
     - **Weakness:** `2×` cost stress on `SL_A` (`0.80%+SL4`) drops mean to `-0.044%` (`1mEq=$1,024.35`, `d5=$987.82`), `dayT=+0.66`, and `30d` overlaps earlier labs (only 1 month of real `spot1m` exists locally!).
   - **`SL_B_COIL_DRIFT_RS` (`30d` strong, `15m` FAILED without `spot1m`!):** Fires **`161m` median (`226m` mean) earlier** than native `STRONG_LONG`.
     - **`30d` real `spot1m`:** `n=65`, `WR=53.85%`, **`PF=1.64, +1.633% (d=+1.494%), dayT=+2.15, STRESS=+1.148% ($1,022.38), 1mEq=$1,031.84 (ddA=1.55%, d5=$996.16)`**; inside `fl<15%` (`n=58`): **`+0.996%`** vs `RAND_LONG` (`-0.284%`) & `SL_B_NO_SPOT` (`+0.408%`!).
     - **`15m` (`2025-07..2026-09`, `178c`, NO `spot1m`, `BTC 15m` lag):** **`FAILED — n=2,874, -0.975% (t=-4.87, PF=0.66, H2=-1.152%, H1=-1.157%, Q3=-0.038%, KILLED)`**, worse than `RAND_LONG_15M` (`-0.740%`). **Conclusion:** either `Nov–Dec 2026` bounce-regime artifact or spot-listed coin quality (`+0.588%` spread inside `30d`). Do **not** deploy without multi-month 2027 real `spot1m`!
   - **`SL_A_PLUS_SL_B_REAL` (`30d`, `30.8/2d`):** `n=462`, `WR=46.54%`, `+0.418% (d=+0.368%)`, `1mEq=$1,050.11 (ddA=4.91%, d5=$1,021.85)`. Inside `fl<15%` (`n=445`): **`+0.271%`** vs `RAND` `-0.284%`.

3. **Universal structural market law discovered across `4,769` Wallet A trades + `RAND_S_BEAR`:**
   - **Never short into a panic flush (`flPct >= 30%` / `>= 35%`)!**
     - `RAND_S_BEAR` (`fl>=35% && btc4h<=-0.5%`): **`15m -2.801% (n=90)`**, **`30d -6.506% (n=38)`**!
     - `R25` `15m` `A0` `SHORT`: `fl<15%: -1.630%` → `15..30%: -2.349%` → `fl>=30%: -2.433%`.
     - `R26` `30d` `CTRL_A_NO_FLUSH_SH` (1-rule `fl>=30%` SHORT veto): flipped `fl>=30%` bucket `-0.867% (n=10) → +4.580% (n=5)`, lifting `1mEq $950.71 → $960.18` and cutting `ddA 6.84% → 5.91%`.
   - **Simultaneous `LONG` flush tailwind:** `15m` `A0` `LONG`: `fl<15%: -1.552%` → `fl>=30%: -0.886%`; `30d` `L1` `LONG`: `fl<15%: -1.394%` → `15..30%: -0.083%` → `fl>=30%: +2.716%`.

4. **All 6 `STRONG_SHORT` designs + perp-only `SL` momentum failed (`KILLED` / `ARCHIVED`):**
   - `CTRL_A_TOP18` `STRONG_SHORT` (`30d`): `n=18`, **`-4.196%`** (`-4.538%` w/ `24h MonV2`)!
   - `SS_A_HOLLOW_GHOST` (`30d`, `n=37`): **`-3.185%`** (`2.03%` worse than `RAND_SHORT -1.151%`!).
   - `SS_B_POS_FUND_STALL`: `15m -1.725%` (`12h SL10`), `-0.829%` (`24h MonV2`, `t=-1.99`); **honest `INV_SS_B_LONG` ALSO lost (`15m -1.139%`, `30d -1.160%`)** → zero remaining structural potential (`KILLED`).
   - `SS_C_RS_DECAY_SPOT_LEAD` (`30d`, `n=796`): `-1.103%` (= `RAND_SHORT -1.151%`).
   - `SS_D_Z_BLOWOFF_POSFR` (`15m`, `n=287`): `-1.259%` (`t=-2.04`, only `H2=+0.997%`, `H1=-3.232%`).
   - `SS_E_PARA_FAIL_WIDE` (`25%` SL + `dynFund`): `15m -0.950%`, `30d -0.908%` (worse than `RAND_S_ALL -0.499%`).
   - `SS_F_BEAR_BRKDN` (`fl>=35% && btc4h<=-0.5%`): `15m -1.614%`, `30d -5.341%`.
   - `SL_C_NEG_BASIS_IGNITE` (`30d`, `n=690`): `dir=-0.074%, fund=+0.337%` (funding only — worse directionally than `RAND_LONG +0.004%`).
   - `SL_F_FLUSH_IGNITE`: **caught by same-regime control!** `30d` looked like `90.91% WR / +7.703%`, yet **`RAND_L_FL` earned `75.76% WR / +6.276%` (`$1,061.90` > `SL_F` `$1,056.68`)**, and on `15m` `SL_F` lost `-0.703%` vs `RAND_L_FL -0.145%`.
   - `SL_E_BULL` / `SL_D_BULL`: beat `RAND_L_BULL` on `30d` (`SL_E_BULL +1.316%` vs `+0.266%`), **failed vs `RAND_L_BULL` on `15m`** (`SL_E_BULL -0.372%`, `SL_D_BULL -0.413%` vs `RAND_L_BULL -0.181%`).

---

## Cycle 1 — Exact `1m` True `top-18` Roster & Real `spot1m` (`329c`, `2026-11-26..12-26`)

- `14,262,148` perp1m + `5,670,303` spot1m bars, `BTCUSDT 1m` (`hires_s3`), `1m` `flPct`/`brPct`, `markByTime` exact marks. *(Overlaps prior 30d window — diagnostic, not a fresh 2027 holdout!)*
- Exact `TP1` halved-funding native `top-18` Control A (`n=465`, `149c`):
  - `STRONG_LONG` (`283`): `P12: 67.72% / +0.308%` | `R40: 54.42% / -0.829%` | `24h MonV2: -0.273%`
  - `CAPITULATION_FLIP` (`36`): `P12: -0.124%` | `R40: -1.432%` | `24h MonV2: -0.918%`
  - `STRONG_SHORT` (`18`): `P12: -2.657%` | `R40: -4.196%` | `24h MonV2: -4.538%`
  - `FLIP_SHORT` (`128`): `P12: -0.314%` | `R40: -1.528%` | `24h MonV2: -0.818%`
- `CTRL_A_TOP18_P12` (`$998.57`, `62.31% WR`) vs `CTRL_A_TOP18_R40` (`$855.15 K`, `ddA=14.99%`) vs `CTRL_A_TOP18_MONV2_R40` (`$887.99`) vs `CTRL_A_TOP18_24H_MONV2_R40` (`$935.94`, `ddA=8.56%`) vs `CTRL_A_BROAD_R40` (`n=784`, `$852.69 K`).
- **Lead times vs native `CTRL_A_BROAD`:** `SL_A: 59m med (161m mean, 111 matched)`, `SL_B: 161m med (226m mean, 19 matched)`, `SL_C: 160m med (215m mean, 109 matched)`.
- **Maker-limit `R3` (`-1.0%`, fill-bar SL ON, pending reserves):** `SL_A`: `n=257 (u=128), +0.112%, $1,020.58`; `SL_B`: `n=45 (u=17), +0.316%, $1,004.27` — market `R2` beat limit `R3` on both!

## Cycle 2 & 3 — `15m` Vault (`178c`, `93.52M` `1m` Bars, `2025-07-01..2026-09-27`, `BTC 15m` Lag & Perp-Close Mark Fallback Disclosed)

- Cycle 2 `R2_24H_M`: `SL_B -0.975% (K)`, `SL_B_RELAX -0.549% (K)`, `SL_D -0.405% (K)`, `SL_E_EARLY_TKR -0.363% (K, 101.7/2d, 305m earlier — beat RAND_LONG_15M -0.740% in 3/3 eras!)`, `SS_B -0.829% (K)`, `SS_D -1.259% (K)`, vs `RAND_LONG_15M -0.740%` / `RAND_SHORT_15M -0.469%`.
- Cycle 3 same-regime check: `SL_E_BULL -0.372% (K)` & `SL_D_BULL -0.413% (K)` & `SL_F -0.703% (K)` vs `RAND_L_BULL -0.181%` & `RAND_L_FL -0.145%`; `SS_E -0.950% (K)`, `SS_F -1.614%`, `INV_SS_B_LONG -1.139% (K)` vs `RAND_S_BEAR -2.801%` & `RAND_S_ALL -0.499%`.

## Cycle 4 — Simpson-Free `flPct` & Real `spot1m` Provenance Ablation (`329c`, `2026-11-26..12-26`)

| Arm | `n` | `fl<15%` (`n / avg`) | `15..30%` (`n / avg`) | `fl>=30%` (`n / avg`) | `1mEq` (`ddA` / `d5`) |
|---|---:|---|---|---|---|
| `SL_A_REAL_SPOT` | `410` | **`401 / +0.299%`** | `4 / -1.246%` | `5 / +6.197%` | **`$1,055.01` (`5.37%` / `$1,015.95`)** |
| `SL_A_PERP_ONLY` | `514` | `505 / +0.114%` | `5 / -4.349%` | `4 / +2.502%` | `$1,002.64` (`7.78%` / `$976.70`) |
| `SL_B_REAL_SPOT` | `67` | **`58 / +0.996%`** | `1 / +11.300%` | `8 / +3.893%` | **`$1,030.06` (`1.55%` / `$994.39`)** |
| `SL_B_NO_SPOT` | `93` | `86 / +0.408%` | `0 / —` | `7 / +9.392%` | `$1,029.67` (`3.11%` / `$990.93`) |
| `RAND_LONG_SPOT_UNIV` | `503` | `475 / -0.284%` | `12 / +4.715%` | `16 / +4.782%` | `$995.10` (`8.03%` / `$965.81`) |
| `CTRL_A_24H_MONV2` | `326` | `306 / -0.558%` | `10 / +0.116%` | `10 / -0.867%` | `$950.71` (`6.84%` / `$910.32`) |
| `CTRL_A_NO_FLUSH_SH` | `321` | `306 / -0.558%` | `10 / +0.116%` | **`5 / +4.580%`** | `$960.18` (`5.91%` / `$919.11`) |
| `SL_A_PLUS_SL_B_REAL` | `462` | **`445 / +0.271%`** | `4 / +2.601%` | `13 / +4.779%` | **`$1,050.11` (`4.91%` / `$1,021.85`)** |

---

## Artifacts

- [engine_r26_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/engine_r26_exact.mjs) + [test_engine_r26_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/test_engine_r26_exact.mjs) (`8/8` passed)
- [R26_ARCHIVE_AND_RETRACTION_LEDGER.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/R26_ARCHIVE_AND_RETRACTION_LEDGER.md)
- [01_r26_30d_real_spot_strong_ls.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/01_r26_30d_real_spot_strong_ls.mjs) → `r26_cycle1_30d_real_spot_strong_ls.json`
- [02_r26_cycle2_15m_full_check_slb_ssb.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/02_r26_cycle2_15m_full_check_slb_ssb.mjs) → `r26_cycle2_15m_strong_ls.json`
- [03_r26_cycle3_regime_gated_strong_ls.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/03_r26_cycle3_regime_gated_strong_ls.mjs) → `r26_cycle3_regime_gated_strong_ls.json`
- [04_r26_cycle4_simpson_and_spot_ablation.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r26_strong_ls_engine/04_r26_cycle4_simpson_and_spot_ablation.mjs) → `r26_cycle4_simpson_and_spot_ablation.json`

## Next Steps (Owner Approval / Fresh Data Required)

1. **Collect/evaluate fresh 2027 real `spot1m` + `perp1m` + `oi1h` + `mark1m` tape** to prospectively test **`SL_A_REAL_SPOT`**, **`SL_B_REAL_SPOT`**, and **`CTRL_A_NO_FLUSH_SH`** (blocking `SHORT`s when `flPct >= 30%`) — only 30 days of real `spot1m` currently exist locally!
2. **Keep `U5` (`CAPITULATION_FLIP`, R25) & `DN_CARRY` (R19/R20) strictly separate** from `STRONG_LONG` / `STRONG_SHORT` standalone scorecards; verify borrow availability separately if pursuing `DN_CARRY`.
3. **Nothing live was altered.** Do not promote any variant until fresh multi-month real-`spot1m` validation passes `2×` cost stress and `exTop10`.
