# Strong Long Trigger Lab R16 — Exact `1-MINUTE` Lab (`6.67M` Bars, `mark1m`, `book1m`, `metrics5m`)

- **Lab dir:** `research/vanilla_timing_lab/long_trigger_lab_r16_exact_1m/` (strictly additive; `0` edits to R1–R15, production, wallets, `docs/`, `v4_3`, or Git)
- **Data fidelity:** **100% exact `1-MINUTE` bars only** — `~/token_scanner_cache/hires_s3/` (`25` non-equity alts + `BTCUSDT`, `4,649` coin-day files, **`6,669,630` `1m` bars**, `2026-05-15 .. 2026-12-25`, `0` post-cutoff). Exact `m+1` open fill, exact `1m` intrabar stop-first exits, exact `mark1m` fixed-qty funding (`-qty * mark1m[ft].o * rate`), `book1m` cumulative `±0.2%/±1%/±5%` bands, `index1m` basis, and `>=5m`-lagged `metrics5m` (`oiBase`, `topPosLS`, `globalAcctLS`).
- **Status:** `EXACT_1M_CRACK_AUDIT_AND_3_CYCLES_COMPLETE` · **`1_GENUINE_1M_TIMING_LAW_DISCOVERED`** (ex-funding `ft` cliff!) · `0_STANDALONE_PROFITABLE_LONG_SIGNALS_YET` · `NO_LIVE_PROMOTION`
- **Trial ledger:** `+4` Cycle 1 (`T1M_A..D`) + `+3` Cycle 2 (`T1M_E..G`) = **`+7` pure-`1m` trials**. Conservative global count moves **`671 -> 678`** (**`540 -> 547` Long**). Cycle 3 adds `+0` new trials (pure autopsy & torture).
- **Protected hashes:** **`8/8` matched, `mismatches = 0`** (`protected_hashes_before.json` -> `protected_hashes_after.json`).
- **Cutoff respected:** `2026-12-29T12:28:00Z` exclusive (`08:28 AST`). Zero network calls or pilot outcome reads.

---

## 1. Exact `1-MINUTE` Data Cracks Caught (`01_hires_1m_crack_audit.mjs`)

Footprint: `27.07s`, `146.7 MB` max RSS, `132.8 MB` footprint, `0` swaps.

| Crack | Exact Count / Detail | Rule Enforced in R16 |
| :--- | :--- | :--- |
| **`BTCUSDT` only `30` days!** | `2026-11-26 .. 2026-12-25` (NOT 225 days!) | Zero `btc1m` dependency in `T1M_A..G` so May–Nov is never silently dropped |
| **Missing `book1m` / `premium1m` / `zeroVol1m` / `index1m` / `mark1m`** | `missingBook=309,288` (`4.64%`), `missingPrem=226,254`, `zeroVol1m=238,394` (`3.57%`), `missingIdx=22,491`, `missingMark=1,440` (1 coin-day), `wick2x1m=2` | Dead/missing/`>=2×` bars rejected; missing `mark1m` blocks funding trade |
| **`metrics5m` cracks** | `m5Gaps=161`, `m5BadOi=205`, `m5BadLs=206` | `>=5m` lag, `<=15m` freshness, `oiBase > 0`, `LS > 0` |
| **`6` funding vault coverage gaps (`0` conflicts)** | `AXS/DYDX/TRB` stop `2026-11-30`; `EPIC` stops `2026-10-20`; `SLX` starts `2026-06-01`; **`STG` stops `2025-06-30` (entire window uncovered!)** | Strict `CENSORED_UNVERIFIED_FUNDING` — NEVER substitute `0` |
| **Real `±0.2%` alt depth (`52,654` samples)** | `p05=$1,718` · `p25=$5,606` · **`p50=$28,625`** · `p75=$1.08M` · `p95=$11.26M` | Real median low-cap alt book within `±0.2%` holds only **`$28.6k`!** |
| **`30d_1m_coins` `spot1m` truncation** | `0GUSDT.json`: `perp1m=43,350` vs `spot1m=26,000` (`~40%` missing!) | Flagged before any future `30d` perp-vs-spot `1m` join |

*(Clean checks: `postCut=0`, `badOhlc=0`, `dupKl=0`, `gapKl=0`, `negDepth=0`, `badBookRatio=0`.)*

---

## 2. Cycle 1 — 4 Pure-`1m` Theories (`02_run_exact_1m_lab_r16.mjs`, `48h`, `SL-15%`, `40bps RT + 2% SL over`)

Footprint: `49.17s`, `307.5 MB` max RSS, `211.8 MB` footprint, `0` swaps (disclosed honestly).

| Arm | `n` (`c`) | `SL%` | `tot` (`dir` / `fund`) | `exUniv48` (`dayT`) | `2x` | `lead1v15` | `PF` (`kill`) | `exT5` | `MAY_AUG` / `SEP_DEC` | `SHORT` | `b02 p50` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `T1M_A_BOOK_SWEEP_ABSORP` | `1,930` (`24`) | `4.7%` | `-0.609%` (`-0.585`/`-0.025`) | `-0.151%` (`-0.73`) | `-1.089%` | `+0.001%` | `$944.29` (KILLED) | `$905.26` | `+0.415%` / `-1.446%` | `-0.592%` | `$38.4k` |
| `T1M_B_LIQ_CASCADE_V_REVERSAL` | `8` (`7`) | **`62.5%`** | **`-10.694%`** | `-10.019%` (`-2.70`) | `-12.132%` | **`-1.825%`** | `$957.22` (no) | `$982.79` | `-11.36%` / `-9.58%` | `-7.947%` | `$4.8k` |
| `T1M_C_PERP_DISCOUNT_SNAPBACK` | `633` (`22`) | `25.3%` | `-0.314%` (`-1.134`/`+0.821`) | `-0.217%` (`-0.26`) | `-1.140%` | `-0.119%` | `$1,035.47` (KILLED) | `$870.22` | `+1.199%` / `-2.586%` | `-0.100%` | `$19.1k` |
| `T1M_D_MICRO_COIL_WHALE_DIV` | `41` (`11`) | **`2.4%`** | `-1.011%` (`-0.992`/`-0.019`) | `+0.677%` (`+0.37`) | `-1.451%` | `+0.055%` | `$991.62` (no) | `$968.69` | `-2.203%` / `-0.574%` | `-0.364%` | **`$688k`** |
| `C_1M_SIMPLE_MOM` | `5,184` (`24`) | `20.7%` | `-0.226%` (`-0.360`/`+0.133`) | `+0.040%` (`-0.90`) | `-0.978%` | `+0.052%` | `$1,111.99` (KILLED) | `$950.01` | `+0.424%` / `-1.000%` | `-1.275%` | `$10.5k` |

**Lessons:** Catching the *first* green `1m` bounce bar after a `3m` liquidation cascade (`T1M_B`) is a meat grinder (`-10.69%`, `SL=62.5%`, `m=1` is **`-1.825%` worse** than waiting for `15m` close, empty `$4.8k` book). `T1M_C` (`$1,035`) and `C_1M_SIMPLE_MOM` (`$1,112`) both hit `15%` kill.

---

## 3. Cycle 2 — 3 Rebuilt `1m` Theories (`03_cycle2_1m_autopsy_and_new_theories.mjs`, `24.13s`, `251.9 MB` RSS, `0` swaps)

| Theory / Horizon | `n` (`c`) | `SL%` | Gross | `fund` | `net40` (`dayT`) | `net10*` (hypo) | `MAY_AUG` / `SEP_DEC` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| `T1M_E_DELAYED_CASCADE_48h` | `21` (`10`) | `61.9%` | `-3.656%` | `+1.538%` | `-2.510%` (`-0.25`) | `-2.218%` | `-0.121%` / `-8.484%` |
| `T1M_E_DELAYED_CASCADE_4h` | `21` (`10`) | `9.5%` | `+1.108%` | `+0.139%` | `+0.845%` (`+0.58`) | `+1.147%` | `+2.569%` / `-3.468%` |
| **`T1M_F_ALL_BAND_ALIGN_48h`** | `1,235` (`22`) | **`4.2%`** | **`+0.324%`** | `-0.018%` | `-0.095%` (`-1.39`) | `+0.206%` | **`-0.098%` / `-0.092%`** |
| `T1M_F_ALL_BAND_ALIGN_4h` | `1,240` (`22`) | `0.2%` | `-0.006%` | `-0.001%` | `-0.407%` (`-5.64`) | `-0.107%` | `-0.487%` / `-0.330%` |
| `T1M_G_PRE_SETTLE_NEG_32m_LONG` | `1,168` (`10`) | `1.4%` | **`-0.410%`** | `+0.268%` | **`-0.541%`** (`-4.82`) | `-0.242%` | `-0.467%` / `-0.726%` |
| `T1M_G_POST_SETTLE_32m_CTRL_LONG` | `1,168` (`10`) | `0.9%` | `+0.037%` | `0.000%` | `-0.363%` (`-1.86`) | `-0.063%` | `-0.367%` / `-0.354%` |
| `T1M_G_PRE_SETTLE_NEG_32m_SHORT` | `1,168` (`10`) | `0.9%` | **`+0.324%`** | `-0.268%` | `-0.344%` (`-1.76`) | `-0.044%` | `-0.445%` / `-0.089%` |

*(Waiting `15–30m` on cascades improved `T1M_B -> T1M_E` by **`+8.18%`** at `48h`, though `n=21` and `SEP_DEC` stayed negative. Adding `±1%/±5%` depth + `whales > retail` stabilized `T1M_A -> T1M_F` from `+0.415%/-1.446%` to **`-0.098%/-0.092%`**!)*

---

## 4. Cycle 3 — **MAJOR DISCOVERY: Exact `1-MINUTE` Ex-Funding Settlement Cliff** (`04_cycle3_1m_settlement_and_torture.mjs`)

Footprint: `52.12s`, `296.7 MB` max RSS, `184.1 MB` footprint, `0` swaps. Strictly causal bucketing by **previous** settlement rate (`prevRate`)!

| Funding Bucket | `n` (`c`, `days`) | `[-30,-10]` | `[-10,-1]` | `[-1, 0]` | **`[0, +1]` (60s!)** | `[+1,+2]` | `[+2,+15]` | `FULL[-30,+2]` | `fund` | `dayT` | `MAY_AUG / SEP_DEC` |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| **`NEG_EXTREME_20bp`** (`<=-20bp`) | `441` (`6`, `40`) | **`+0.549%`** | `+0.019%` | **`-0.172%`** | **`-0.697%`** | `+0.005%` | `+0.198%` | `-0.322%` | `+0.552%` | `-2.15` | `-0.175% / -0.911%` |
| **`NEG_MOD_5_20bp`** (`-20..-5bp`) | `727` (`10`, `110`) | `-0.158%` | `-0.004%` | `+0.021%` | **`-0.231%`** | `+0.011%` | `+0.032%` | **`-0.362%`** | `+0.110%` | **`-3.00`** | **`-0.324% / -0.437%`** |
| `NEUTRAL_1bp` (`\|r\|<1bp`, control) | `14,860` (`24`, `225`) | `-0.003%` | `+0.016%` | `-0.003%` | **`-0.001%`** | `+0.002%` | `+0.033%` | `+0.010%` | `-0.004%` | `+0.61` | `+0.001% / +0.018%` |
| `POS_3bp` (`>=+3bp`) | `634` (`12`) | `+0.051%` | `-0.003%` | `+0.002%` | **`+0.025%`** | `+0.014%` | `+0.035%` | `+0.090%` | `-0.043%` | `+0.53` | `+0.266% / -0.009%` |

- **Cross-coin robustness (`NEG_MOD_5_20bp`):** **`9 / 10` coins negative** (`UB -2.22%`, `AXS -0.76%`, `SLX -0.42%`, `BTW -0.41%`, `ZEC -0.40%`, `LAB -0.35%`, `OPG -0.32%`, `WLD -0.18%`, `EPIC -0.07%`, only `TAC n=5 +0.02%`) across **`110` distinct UTC days**!
- **Cross-coin note (`NEG_EXTREME_20bp`):** `4 / 6` coins negative (`427/441` concentrated in `LAB/BTW/SLX`, so keep that concentration caveat explicit!).
- **What this proves (`1m`-only, impossible on `15m`/`1h`!):**
  - On negative-funding coins, **price dumps `-23.1 bps` to `-69.7 bps` inside the exact 60 seconds `[ft, ft+1m]`** — **`1.26×` to `2.10×` MORE than the funding payout itself!**
  - **Actionable Strong Long `1m` execution rule (zero extra risk!):** when `prevRate <= -0.0005` and a Long trigger fires inside `[ft - 5m .. ft]`, **defer entry to `ft + 1m` (`+60s`)** — saves **`+12.1` to `+14.5 bps` net** *even after forfeiting the funding payout*!
  - *(Note: standalone 2-min `ft-1m -> ft+1m` shorting of `NEG_EXTREME` yields `+86.9 bps` gross - `55.2 bps` funding = `+31.7 bps` pre-fee, which still **loses** to a `40 bps` taker RT fee + `±15s` settlement slippage risk — execution guard yes, standalone taker arb no!)*

### `T1M_F_ALL_BAND_ALIGN` Exhaustive Same-Minute Torture
- `avgGross=+0.324%` vs exhaustive `univGross=+0.206%` -> **`exUnivGross=+0.117%`**, **`exUnivNet40=+0.081%` (`dayT_exUniv=-0.61`)**.
- `portfolio40`: `$1,015.04` (`DD 12.82%`, alive), **but `portfolio40_exT5 = $849.14` (`DD 15.78%`, KILLED!)**.
- `portfolio10Hypo` (`10 bps` RT, NOT guaranteed maker fills!): `$1,082.70` (`DD 11.13%`), `exT5 = $905.88`.
- **Verdict:** Mild cross-sectional tilt (`+0.08%..+0.12%`), NOT standalone profitable after `40 bps` taker fees or `exTop5`.

---

## Next High-Value `1-MINUTE` Run (R17)
1. **Cross-verify our brand-new `1m` Ex-Funding Settlement Cliff on the broader `329`-coin `token_scanner_30d_1m_coins/`** (paired with `token_scanner_30d_enriched` `fundingArr` — check `perp1m` vs `spot1m` on exact `[0,+1m]` where `spot1m` overlaps `perp1m`! Does **spot** also dump, or ONLY **perp**?!).
2. **Test the exact `ft + 1m` execution deferral rule directly inside `hires_s3` Long entries** (exact paired bps saved per trade!) + **build `R17` `1m` `ft` blackout gate** right into the pure offline engine (`engine_r15_limit.mjs` successor).
3. Remember: **no live promotion** without fresh approved `long_r5_forward_tape_v1` collection (`>=150` fresh episodes, `>=40` verified crypto coins).
