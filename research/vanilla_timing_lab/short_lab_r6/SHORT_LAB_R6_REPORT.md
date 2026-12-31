# Strong Short Lab R6 — Real Single-Venue `book1m` Supply Absorption & Economic Edge Report

> **Verdict: `0/3` Mechanisms Pass Promotion Gates — `NO_LIVE_PROMOTION`, Zero Retuning, Zero Sweeps.**
>
> Strictly additive inside `research/vanilla_timing_lab/short_lab_r6/` (zero heavy checkpoints). **`32/32` protected baseline SHA-256 hashes verified unchanged (`mismatches = 0`)**. **`9/9` offline regression & integrity tests PASS** ([test_short_lab_r6.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/test_short_lab_r6.mjs)). Preregistration SHA-256 locked *before* code execution (`prereg_lock_sha256.txt`: `OK`). Zero network calls, zero downloads, zero API keys, zero edits to frozen R1–R5B / Long R1–R4 / `src/` / `docs/` / Git, and zero post-`2026-12-29T12:28:00Z` (`08:28 AST`) pilot outcome reads.
>
> **Data label:** **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**.

---

## 1. Plain-English Findings

1. **`H1_MIRROR_ASK_ABSORP` (Exact directional mirror of frozen Long R4 `H3`) — `FAIL` (Long asymmetry does NOT mirror to Shorts):**
   - Ask-heavy persistent flat coils are **5.8× rarer** than bid-heavy persistent flat coils in this `25`-alt May–Dec 2026 cache: only **`n = 88`** executed trades (`2` censored, `18` coins) vs Long R4 `H3`'s `508`.
   - On **`E1` (`48h/SL15`)**, per-signal averages barely cleared zero (**`pxNS = +0.792%`, `slSl = -0.314%`, `fund = +0.005%`, `dir = +0.078%`, `net = +0.084%`**, `binRefDir = +0.378%`, `WR = 40.91%`, `PF = 1.02`) and beat both **`C1_NO_BOOK_PRICE_OI_ONLY`** (`-0.740%` dir, `Δ = +0.819%`, `k15 = true`) and **`C1_RAW_ABSORP_NO_BOOK`** (`-0.700%` dir, `k15 = true`).
   - **Why it STILL fails decisively:**
     - **Lost to matched random shorts** (`C1_EXACT_TS_LIQ_VOL_REG_RAND`: `n = 75`, `dir = +0.245%`, `net = +0.257%`; MC beat rate `84.0%` `< 95%`).
     - **Portfolio lost money:** `$974.90` (`$50` slot, `dd = 6.54%`, no kill) and `$983.26` (`$5` fixed-risk sizing).
     - **Extreme concentration:** **`LABUSDT` alone contributed `+$49.20`** (top 5 coins `+$66.59`); removing top 10 coins drops equity to **`$914.20`** (`n = 53`).
     - Fails `2×` stress (`-0.635%` dir, `$949.40`), `ex-best 5%` (`-2.242%`), Bonferroni (`tDir = +0.03`, `p = 0.9789`, `adjCiShort = [-6.291%, +6.379%]`), and purged `F1_TEST` (`-0.457%`, `n = 45`) / `F2_TEST` (`-3.061%`, `n = 2`).
   - On **`E2` (`24h/SL8/TP16`)**, it lost **`-0.651%` dir / `-0.637%` net** (`$957.43`, `s2xDir = -1.395%`, `ex5Dir = -1.630%`, `tDir = -0.93`, MC beat `67.5%`).

2. **`H2_AGG_ASK_RECOVERY_REV` (Aggregate ask-band recovery proxy + BTC-relative stall + adverse reversal) — `FAIL` (Cleanly separated from `H1`, but adds NEGATIVE value vs no-book):**
   - Structural separation **verified**: `n = 1,031` (`E1`) / `1,038` (`E2`), **`0` exact-bar overlaps** with `H1`, only `4` overlaps within `±60m` (`Jaccard = 0.0035`), median `a1` depletion `0.801×` early baseline, median recovery `1.058×` early (`1.351×` trough), and **`92.75%`** had `obi1 > -0.10` (**`74.20%` positive `obi1`!**) — definitely *not* a duplicate of `H1`.
   - **Outcome:** **`E1`: `dir = -0.860%`, `net = -0.889%`, `$889.56` (`k15 = true`, `dd = 15.30%`)**; **`E2`: `dir = -0.792%`, `net = -0.793%`, `$846.52` (`k15 = true`, `dd = 15.44%`)**.
   - **Adding the aggregate `book1m` recovery filter actually *hurt* performance** versus the identical flow/stall/reversal rule without `book1m` (`C2_NO_BOOK`: **`-0.643%` E1**, **`-0.672%` E2** → `ΔnoBook = -0.217%` E1, `-0.121%` E2!).
   - Beat matched random (`-1.385%` E1 / `-0.907%` E2; `pMC = 98%–100%`) solely because raw random shorts bled heavily in May–Sep 2026 (`271` unmatched entries also limit precision). Lost in `6/8` months on `E1` (positive only Oct `+0.61%` and Nov `+0.89%`).
   - *Label reminder:* Aggregate `%`-band recovery proxy only — NOT individual order replenishment or manipulation attribution.

3. **`H3_COST_AWARE_NET_EXPECTANCY` (48h-purged expanding walk-forward Huber-Ridge) — `FAIL` net edge, *exposes a critical short funding-carry trap*:**
   - Primary **`M3A_HUBER_RIDGE_DIRNET` (`E1`, top 10%, `n = 180`, `19` coins):** **`pxNS = +0.192%`, `slSl = -0.166%`, `fee = -0.400%` → `dir = -0.375%`, `fund = -0.553%`, `net = -0.927%`** (`$925.87`, no kill, `ex10 = $896.96`, `s2xDir = -0.941%`, `ex5Dir = -1.667%`, `tDir = -0.43`). Beat matched random (`-1.659%` dir / `-1.644%` net; **`pMC = 100%`**) and avoided volatility (`atr15mPct` weight `-1.70 / -1.47`), yet still failed positive expectancy.
   - **Dramatic direction-vs-carry proof (`M3A_H1FREQ_DIRNET`, `E1`, `n = 70`, `15` coins):** **`pxNS = +1.951%`, `dir = +1.420%`, `s2xDir = +0.888%`** — **but `fund = -1.427%` wiped out 100% of directional profit (`net = -0.007%`, `$969.05`, `ex5Dir = -0.989%`, `ex10 = $951.24`, `tDir = +0.45`)!** In December 2026 alone (`n = 19`), shorts earned `+8.716%` directional **while paying `-5.056%` in negative funding carry** (`net = +3.660%`). Why? Because Huber-Ridge targeting `dirNetPct` learned **`frBps = -0.96 / -0.63`** and **`premClosePct = -0.81 / -0.56`** — concentrating on heavily negative-funding, perp-discounted coins!
   - When total net (incl. funding) was targeted (**`M3B_HUBER_RIDGE_TOTNET`**), it dropped `frBps` as a selector (`fund = +0.028%`), **but `dir` fell to `-1.169%` (`net = -1.141%`, `$902.91`)**.
   - **`C3_BARRIER_SHORT_LOGREG`** achieved high ranking **`AUC = 0.739`** (`F1 = 0.780`, `F2 = 0.728`), yet lost **`-1.186%` dir / `-2.598%` net** (`slSl = -1.070%`, `fund = -1.412%`, `k15 = true`) — confirming again that **barrier AUC ≠ after-cost economic edge**.
   - **Mark-price diagnostic:** Across triggered `SL`/`SL_GAP` exits in the 28 arms, `mark1m` simultaneously crossed the stop **`50%–92%`** of the time (`H1 E1: 58.33%`, `H2 E1: 64.10%`, `H3 M3A E1: 76.92%`) — meaning `8%–50%` of last-price stops were wick-only divergences vs Binance mark price.

---

## 2. Provenance, Integrity, Funding & Resource Verification

- **`~/token_scanner_cache/hires_s3` (read directly, zero downloads):** `26` symbol dirs, `4,649` coin-day JSONs (`2,293.7 MB`), **`0` post-cutoff (`>= 2026-12-29T12:28:00Z`) files or bars**, `25` non-BTC alts scanned (`BTCUSDT` loaded separately: `34,729` `15m` bars), `320,910` eligible `15m` bars (`qv24 >= $5M`).
- **Stream totals & integrity:** `klines1m = 6,669,630`, `mark1m = 6,668,232` (`99.98%`), `index1m = 6,647,183` (`99.66%`), `premium1m = 6,443,376` (`96.61%`), `metrics5m = 1,288,265` (`96.22%`), `book1m = 6,360,342` (`95.36%`, `0` non-minute timestamps, `0` duplicates, **`86` corrupt/OBI-mismatch rows (`0.0014%`) rejected**).
- **`book1m` indexing & receipt-time proof:** Schema verified `[minuteOpen, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]` (`obi` formula exact to `5e-5`; **positive = bid-heavy, negative = ask-heavy**). **No `receiptTs` field exists in `hires_s3`**; all rules enforce `minuteOpen <= execTs - 60_000` (strictly closed prior minute). These are single-venue last-in-minute `30s` cumulative `%`-band snapshots, NOT resting quotes/queue/trades.
- **Funding audit:** Merged `mega_7y/funding` + `_funding_monthly` + 4 vaults with minute-bucket ms-jitter dedupe → **`fundingConflicts = 0`, `fundingJitterDeduped = 18,630`, `0` internal gaps `> 10h` in window**. Dynamic `1h/2h/4h/8h` cadences verified. Truncated tails (`STG` `09-24`, `EPIC` `10-20`, `AXS/DYDX/OPG/PIPPIN/SLX/TAC/TRB/UB` `11-30`) strictly gap-censored (`BLOCKED_UNVERIFIED_FUNDING`: `H1: 1`, `H2: 17`, `Naive: 112`, `H3 cand pool blocked: 7,412`).
- **Other missingness blocks:** `h1BlockedNoBook = 1,197`, `h2BlockedNoBook = 360`, `h3BlockedNoBook = 2,000`, `h3BlockedNoOi = 0`, `h3BlockedNoPrem = 5,415`, `h3Censored = 1,882`.
- **Exact match quality (`[gi, liqTier, volTier, btcReg]`, `200`-draw MC):**
  - `H1 E1/E2`: `38.89%` exact-4, `50.00%` exact-3 (`noVol`), `83.33%` same-hour, `15` unmatched.
  - `H2 E1/E2`: `26.74%` exact-4, `42.56%` exact-3, `74.48%` same-hour, `271` unmatched.
  - `H3 E1`: `33.33%` exact-4, `43.33%` exact-3, `79.44%` same-hour, `37` unmatched.
  - `H3 E2`: `44.27%` exact-4, `54.20%` exact-3, `90.84%` same-hour, `24` unmatched.
- **Multiplicity registry (no double-counting):**
  - Shared Round 1–3 / `v2.1` prior: **`247`**
  - Short R1–R5 new (`30+39+15+14+6`): **`104`** → Short prior = **`351`** (`R5B` parity = `0` new models)
  - Long R1–R4 new (`81+90+38+26+24`): **`259`** → Long prior = **`506`**
  - Global prior: **`610`**
  - **Short Lab R6 new evaluations:** `H1 (8) + H2 (6) + H3 (14) = ` **`28`**
  - **Post-R6 Cumulative:** Short = **`379` (`z_adj = 3.82`)**, Global = **`638` (`z_adj = 3.95`)**.
- **Accounting, tests, hashes & host health:**
  - `test_short_lab_r6.mjs`: **`9/9 PASS`** (incl. future-leakage mutation invariance, H1/H2 disjointness, SHORT funding sign, SL-first + `SL_GAP` + conservative `TP_GAP`, adverse-HIGH kill).
  - Max `accountingErrUsd` across all `28 × 5 = 140` portfolio runs: **`2.39e-11`**.
  - Protected baseline hashes: **`32/32 OK`, `0` mismatches** (`protected_hashes_after.json`).
  - Preregistration lock check (`prereg_lock_sha256.txt`): **`OK`**.
  - Runtime: **`161.2s`**, peak logged RSS **`377 MB`** (`<= 740 MB` abort), heap **`274 MB`** (`<= 490 MB` abort), disk **`10.77 GiB`** (`11Gi` in `df -h`).
  - Post-run host: `3040:200`, `3043:200`, mem free **`39%`**, swap free **`940.31 MiB` (`0.92 GiB`)** — noted honestly; no further heavy jobs launched.
- **Note on intermediate bug catch:** First run had `dirNetPct`/`netPct` unattached when `H3` `M3A` called `matchPoolExactTsLiqVolReg` (and non-matched `H3` comparators reused `M3A`'s timestamp buckets). Fixed strictly in `run_short_lab_r6.mjs` (zero rule/threshold/fold edits) and re-run cleanly; numbers below are from the verified second run.

---

## 3. Complete Results Tables (`$1,000`, `$50` Slot / `1.0x` Gross / Permanent `15%` Synced `15m` Adverse-HIGH Kill)

*Archival cost basis: `0.40%` RT + `2.0%` SL overshoot (`2×` = `0.80%` RT + `4.0%`). `FR$` = fixed **`$5.00` nominal stop risk** comparator (`$33.33` E1 / `$62.50` E2). `binD` = `0.10%` RT Binance VIP0 sensitivity only.*

### 3.1 `H1` — Exact Mirror of Long R4 `H3` (`E1: 48h/SL15`, `E2: 24h/SL8/TP16`)

| Exit | Arm | `n` (`c`, `cens`) | `WR%` / `PF` | `pxNS / slSl / fund` | `dir% / net%` (`binD`) | `2× dir%` | `ex5 dir%` | `MFE / MAE%` | `tDir` (`p`) | `Eq15` (`DD%`, `k`) | `FR$` | `ex10` (`n`) | `ΔNB / ΔMC` (`pMC%`) | Verdict |
|---|---|---:|---|---|---|---|---|---|---|---:|---:|---|---|---|
| `E1` | `H1_MIRROR_ASK_ABSORP` | `88 (18, 2)` | `40.9 / 1.02` | `+0.792 / -0.314 / +0.005` | `+0.078 / +0.084` (`+0.378`) | `-0.635` | `-2.242` | `+7.79 / -5.91` | `+0.03 (0.98)` | `$974.90 (6.5, N)` | `$983.26` | `$914.20 (53)` | `+0.82 / +0.23 (84.0%)` | **FAIL** |
| `E1` | `C1_NO_BOOK_PRICE_OI_ONLY` | `5,710 (23, 200)` | `48.7 / 0.77` | `-0.067 / -0.274 / -0.062` | `-0.740 / -0.802` (`-0.440`) | `-1.414` | `-1.882` | `+6.09 / -5.56` | `-2.46 (0.01)` | `$863.61 (16.7, Y)` | `$823.07` | `$835.93 (43)` | `—` | CTRL |
| `E1` | `C1_RAW_ABSORP_NO_BOOK` | `6,114 (23, 214)` | `48.8 / 0.78` | `-0.025 / -0.275 / -0.071` | `-0.700 / -0.771` (`-0.400`) | `-1.375` | `-1.887` | `+6.20 / -5.64` | `-2.24 (0.03)` | `$912.86 (15.2, Y)` | `$848.11` | `$881.94 (54)` | `—` | CTRL |
| `E1` | `C1_EXACT_TS_LIQ_VOL_REG_RAND` | `75 (18, 0)` | `61.3 / 1.11` | `+0.798 / -0.153 / +0.012` | `+0.245 / +0.257` (`+0.545`) | `-0.309` | `-0.660` | `+5.21 / -4.65` | `+0.18 (0.86)` | `$992.62 (5.0, N)` | `$995.08` | `$940.79 (37)` | `—` | CTRL |
| `E2` | `H1_MIRROR_ASK_ABSORP` | `88 (18, 2)` | `42.1 / 0.76` | `+0.092 / -0.344 / +0.014` | `-0.651 / -0.637` (`-0.351`) | `-1.395` | `-1.630` | `+4.35 / -3.53` | `-0.93 (0.35)` | `$957.43 (5.3, N)` | `$946.78` | `$933.51 (60)` | `+0.14 / +0.07 (67.5%)` | **FAIL** |
| `E2` | `C1_NO_BOOK_PRICE_OI_ONLY` | `5,742 (23, 168)` | `45.9 / 0.69` | `-0.028 / -0.360 / -0.007` | `-0.788 / -0.795` (`-0.488`) | `-1.548` | `-1.537` | `+4.01 / -3.52` | `-4.48 (0.00)` | `$862.88 (15.4, Y)` | `$857.79` | `$867.09 (97)` | `—` | CTRL |
| `E2` | `C1_RAW_ABSORP_NO_BOOK` | `6,146 (24, 182)` | `45.5 / 0.69` | `-0.034 / -0.369 / -0.010` | `-0.804 / -0.814` (`-0.504`) | `-1.573` | `-1.579` | `+4.06 / -3.56` | `-4.36 (0.00)` | `$861.27 (15.3, Y)` | `$861.94` | `$856.24 (95)` | `—` | CTRL |
| `E2` | `C1_EXACT_TS_LIQ_VOL_REG_RAND` | `75 (17, 0)` | `49.3 / 0.72` | `+0.123 / -0.317 / +0.005` | `-0.594 / -0.589` (`-0.294`) | `-1.311` | `-1.344` | `+3.43 / -3.17` | `-0.62 (0.54)` | `$972.07 (3.6, N)` | `$965.09` | `$952.10 (38)` | `—` | CTRL |

### 3.2 `H2` — Aggregate Ask-Band Recovery Proxy + BTC Stall + Adverse Reversal

| Exit | Arm | `n` (`c`, `cens`) | `WR%` / `PF` | `pxNS / slSl / fund` | `dir% / net%` (`binD`) | `2× dir%` | `ex5 dir%` | `MFE / MAE%` | `tDir` (`p`) | `Eq15` (`DD%`, `k`) | `FR$` | `ex10` (`n`) | `ΔNB / ΔMC` (`pMC%`) | Verdict |
|---|---|---:|---|---|---|---|---|---|---|---:|---:|---|---|---|
| `E1` | `H2_AGG_ASK_RECOVERY_REV` | `1,031 (23, 31)` | `48.5 / 0.74` | `-0.199 / -0.261 / -0.029` | `-0.860 / -0.889` (`-0.560`) | `-1.521` | `-1.984` | `+5.86 / -5.63` | `-1.43 (0.15)` | `$889.56 (15.3, Y)` | `$852.27` | `$854.57 (80)` | `-0.22 / +0.45 (100%)` | **FAIL** |
| `E1` | `C2_NO_BOOK_FLOW_STALL_REV` | `3,966 (23, 110)` | `49.2 / 0.78` | `-0.033 / -0.210 / -0.024` | `-0.643 / -0.667` (`-0.343`) | `-1.253` | `-1.594` | `+5.46 / -5.06` | `-1.99 (0.05)` | `$851.46 (16.3, Y)` | `$859.95` | `$853.71 (56)` | `—` | CTRL |
| `E1` | `C2_EXACT_TS_LIQ_VOL_REG_RAND` | `791 (23, 0)` | `43.9 / 0.63` | `-0.656 / -0.329 / -0.090` | `-1.385 / -1.475` (`-1.085`) | `-2.113` | `-2.592` | `+6.03 / -5.83` | `-2.95 (0.00)` | `$845.71 (16.6, Y)` | `$857.94` | `$851.98 (50)` | `—` | CTRL |
| `E2` | `H2_AGG_ASK_RECOVERY_REV` | `1,038 (23, 24)` | `44.6 / 0.68` | `-0.066 / -0.327 / 0.000` | `-0.792 / -0.793` (`-0.492`) | `-1.519` | `-1.533` | `+3.91 / -3.55` | `-1.94 (0.05)` | `$846.52 (15.4, Y)` | `$852.40` | `$850.03 (115)` | `-0.12 / +0.15 (98.0%)` | **FAIL** |
| `E2` | `C2_NO_BOOK_FLOW_STALL_REV` | `3,982 (23, 94)` | `45.5 / 0.70` | `+0.008 / -0.280 / +0.001` | `-0.672 / -0.671` (`-0.372`) | `-1.351` | `-1.341` | `+3.62 / -3.24` | `-3.45 (0.00)` | `$852.79 (15.4, Y)` | `$858.71` | `$855.26 (71)` | `—` | CTRL |
| `E2` | `C2_EXACT_TS_LIQ_VOL_REG_RAND` | `791 (23, 0)` | `45.5 / 0.65` | `-0.119 / -0.388 / -0.037` | `-0.907 / -0.944` (`-0.607`) | `-1.695` | `-1.717` | `+3.98 / -3.66` | `-3.78 (0.00)` | `$859.19 (15.2, Y)` | `$851.20` | `$862.47 (127)` | `—` | CTRL |

### 3.3 `H3` — Cost-Aware Walk-Forward Expectancy Models (`48h` Purge, OOF `n = 3,028`)

| Exit | Arm | `n` (`c`, `cens`) | `WR%` / `PF` | `pxNS / slSl / fund` | `dir% / net%` (`binD`) | `2× dir%` | `ex5 dir%` | `MFE / MAE%` | `tDir` (`p`) | `Eq15` (`DD%`, `k`) | `FR$` | `ex10` (`n`) | `ΔMC` (`pMC%`) | Verdict |
|---|---|---:|---|---|---|---|---|---|---|---:|---:|---|---|---|
| `E1` | `M3A_HUBER_RIDGE_DIRNET` | `180 (19, 0)` | `42.2 / 0.67` | `+0.192 / -0.166 / -0.553` | `-0.375 / -0.927` (`-0.075`) | `-0.941` | `-1.667` | `+4.89 / -4.71` | `-0.43 (0.67)` | `$925.87 (9.3, N)` | `$950.58` | `$896.96 (74)` | `+1.28 (100%)` | **FAIL** |
| `E1` | `M3B_HUBER_RIDGE_TOTNET` | `235 (17, 0)` | `44.7 / 0.58` | `-0.623 / -0.147 / +0.028` | `-1.169 / -1.141` (`-0.869`) | `-1.716` | `-1.745` | `+3.74 / -4.48` | `-1.98 (0.05)` | `$902.91 (13.2, N)` | `$935.27` | `$898.60 (92)` | `—` *(not matched)* | **FAIL** |
| `E1` | `M3A_H1FREQ_DIRNET` | `70 (15, 0)` | `47.1 / 1.00` | `+1.951 / -0.131 / -1.427` | **`+1.420`** `/ -0.007` (`+1.720`) | `+0.888` | `-0.989` | `+7.06 / -5.10` | `+0.45 (0.65)` | `$969.05 (4.2, N)` | `$979.37` | `$951.24 (32)` | `—` *(not matched)* | **FAIL** |
| `E1` | `C3_BARRIER_SHORT_LOGREG` | `144 (13, 0)` | `44.4 / 0.71` | `+0.284 / -1.070 / -1.412` | `-1.186 / -2.598` (`-0.886`) | `-2.656` | `-4.029` | `+15.69 / -11.30` | `-0.55 (0.58)` | `$866.76 (16.1, Y)` | `$918.39` | `$851.09 (42)` | `—` | CTRL |
| `E1` | `C3_SIMPLE_SHORT_SCORE` | `379 (19, 0)` | `50.9 / 0.77` | `-0.096 / -0.140 / +0.032` | `-0.636 / -0.604` (`-0.336`) | `-1.175` | `-1.306` | `+4.71 / -4.61` | `-0.94 (0.35)` | `$855.37 (15.2, Y)` | `$916.59` | `$905.45 (165)` | `—` | CTRL |
| `E1` | `C3_NAIVE_SHORT_MOM` | `4,138 (23, 135)` | `48.4 / 0.83` | `+0.173 / -0.263 / -0.116` | `-0.490 / -0.606` (`-0.190`) | `-1.153` | `-1.789` | `+6.69 / -5.60` | `-2.59 (0.01)` | `$877.47 (15.9, Y)` | `$848.36` | `$840.75 (46)` | `—` | CTRL |
| `E1` | `C3_EXACT_TS_LIQ_VOL_REG_RAND` | `143 (20, 0)` | `49.7 / 0.55` | `-0.937 / -0.306 / -0.053` | `-1.643 / -1.696` (`-1.343`) | `-2.349` | `-2.627` | `+5.39 / -5.58` | `-1.63 (0.10)` | `$926.19 (8.9, N)` | `$950.80` | `$902.78 (54)` | `—` | CTRL |
| `E2` | `M3A_HUBER_RIDGE_DIRNET` | `262 (15, 0)` | `39.7 / 0.53` | `-0.301 / -0.115 / +0.010` | `-0.817 / -0.807` (`-0.517`) | `-1.332` | `-1.208` | `+2.39 / -2.49` | `-3.29 (0.00)` | `$909.97 (10.3, N)` | `$887.46` | `$939.26 (84)` | `+0.24 (98.5%)` | **FAIL** |
| `E2` | `M3B_HUBER_RIDGE_TOTNET` | `281 (15, 0)` | `39.9 / 0.55` | `-0.230 / -0.092 / +0.010` | `-0.723 / -0.712` (`-0.423`) | `-1.215` | `-1.101` | `+2.33 / -2.39` | `-3.23 (0.00)` | `$924.74 (9.3, N)` | `$905.93` | `$943.44 (99)` | `—` *(not matched)* | **FAIL** |
| `E2` | `M3A_H1FREQ_DIRNET` | `120 (11, 0)` | `39.2 / 0.66` | `-0.068 / -0.090 / +0.010` | `-0.558 / -0.548` (`-0.258`) | `-1.048` | `-0.994` | `+2.47 / -2.35` | `-1.89 (0.06)` | `$959.08 (6.3, N)` | `$948.85` | `$989.45 (2)*` | `—` *(not matched)* | **FAIL** |
| `E2` | `C3_BARRIER_SHORT_LOGREG` | `144 (13, 0)` | `40.3 / 0.68` | `+0.039 / -1.200 / -0.377` | `-1.561 / -1.939` (`-1.261`) | `-3.161` | `-2.571` | `+8.75 / -6.58` | `-1.54 (0.12)` | `$902.08 (15.0, N)` | `$850.01` | `$882.01 (57)` | `—` | CTRL |
| `E2` | `C3_SIMPLE_SHORT_SCORE` | `379 (19, 0)` | `44.3 / 0.64` | `-0.134 / -0.199 / +0.016` | `-0.733 / -0.717` (`-0.433`) | `-1.333` | `-1.280` | `+3.13 / -2.96` | `-1.33 (0.18)` | `$870.33 (13.6, N)` | `$850.18` | `$869.66 (247)` | `—` | CTRL |
| `E2` | `C3_NAIVE_SHORT_MOM` | `4,154 (23, 119)` | `45.4 / 0.78` | `+0.215 / -0.334 / -0.024` | `-0.519 / -0.543` (`-0.219`) | `-1.253` | `-1.347` | `+4.37 / -3.54` | `-4.52 (0.00)` | `$859.60 (15.6, Y)` | `$851.02` | `$847.99 (143)` | `—` | CTRL |
| `E2` | `C3_EXACT_TS_LIQ_VOL_REG_RAND` | `238 (16, 0)` | `40.8 / 0.56` | `-0.327 / -0.263 / -0.006` | `-0.990 / -0.997` (`-0.690`) | `-1.653` | `-1.565` | `+3.15 / -3.17` | `-1.84 (0.07)` | `$903.82 (11.1, N)` | `$879.77` | `$921.78 (80)` | `—` | CTRL |

*\*`M3A_H1FREQ_DIRNET` `E2` `exTop10` left only `n = 2` trades — explicitly flagged **`NOT_PASS_EMPTY_OR_TINY`**.*

### 3.4 Key Monthly, Purged-Split, Lead-Time & Regime Highlights (`E1`)
- **`H1` monthly `dir%` (`n`):** `05: -2.05 (4)` · `06: -7.62 (10)` · `07: +4.30 (20)` · `08: +0.14 (18)` · `09: +0.02 (24)` · `10: +0.55 (11)` · `12: -3.91 (1)`. Purged: `F1_TR +0.82 (41)`, `F1_TE -0.46 (45)`, `F2_TE -3.06 (2)`. `-5%` episode recall `0.93%` strict / `1.19%` early (`lead vs naive = -180m`).
- **`H2` monthly `dir%` (`n`):** `05: -3.48 (46)` · `06: -0.79 (181)` · `07: -0.27 (166)` · `08: -2.27 (178)` · `09: -1.88 (115)` · `10: +0.61 (121)` · `11: +0.89 (104)` · `12: -0.70 (120)`. BTC regime: `DN -0.97 (75)`, `FLAT -0.50 (830)`, `UP -3.18 (126)`. Recall `14.76%` strict / `18.64%` early (`lead vs naive = 0m`).
- **`H3 M3A` monthly `dir / fund / net%` (`n`):** `08: -6.53 / -0.03 / -6.57 (18)` · `09: -2.10 / +0.02 / -2.07 (50)` · `10: +0.44 / +0.02 / +0.46 (47)` · `11: -0.06 / -0.14 / -0.21 (31)` · `12: +4.01 / -2.84 / +1.17 (34)`. BTC: `DN +2.05/-1.83/+0.22 (16)`, `FLAT -0.78/-0.22/-0.99 (137)`, `UP +0.23/-1.50/-1.27 (27)`. Vol: `L -1.10/+0.01/-1.09 (156)`, `M +6.19/-3.56/+2.63 (19)`, `H -2.68/-6.56/-9.24 (5)`.

---

## 4. What To Freeze (Stop Sweeping `hires_s3`!)
1. **Do NOT run more short threshold/feature sweeps on `hires_s3` (`379` Short / `638` Global trials already consumed).**
2. **Freeze for fresh prospective observation only (no live promotion, no tuning):**
   - Short-side **direction-vs-carry interaction**: verify on fresh data whether `frBps`/`premClosePct` negative-funding short squeezes explain *why* directional short models fail total net return (explicitly separating directional alpha from carry cost!).
   - **`H1_MIRROR_ASK_ABSORP`** may stay as an inactive read-only symmetry control beside frozen Long R4 `H3` during any future forward capture — expected low frequency (`~5.8×` rarer than Long `H3`).
   - **`H2_AGG_ASK_RECOVERY_REV`** can be retired as an aggregate-snapshot trigger (lost to its own no-book control on both exits!).
3. **Next data needed (design-only, NOT launched):** See [MULTI_VENUE_LEAD_LAG_AND_LIQ_ACQ_SPEC.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/MULTI_VENUE_LEAD_LAG_AND_LIQ_ACQ_SPEC.md) (`<= 1.50 GiB` rolling cap, `exchangeEventTsMs` + `localRecvWallMs`, Binance/OKX/Gate/Bybit + Binance Spot, real throttled liquidation prints flagged explicitly).

---

## 5. Artifacts & Source SHA-256 Hashes
- [PREREG_SHORT_LAB_R6.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/PREREG_SHORT_LAB_R6.json): `ba60e4d73c8a97303c301b2a64c9e0e720583e59b8bf417a05ef9c4be17ae036`
- [PREREG_SHORT_LAB_R6.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/PREREG_SHORT_LAB_R6.md): `5939af1b1f250d07e4f79c891da00ae4f4bd9ada2d5f59e764b01c912234dff8`
- [lib_short_lab_r6.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/lib_short_lab_r6.mjs): `23bb30045640a447ef7352bd68fa622860145d9f364803f0a3da819236e30f16`
- [run_short_lab_r6.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/run_short_lab_r6.mjs): `13df6b6e2330d35d7b6108cc396fa0ba010d9f745819fb83f786b3e571408f19`
- [test_short_lab_r6.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/test_short_lab_r6.mjs): `db77b88074aec761ef90152a486501a3bde525631a09c13b643f3c2c28477e2d`
- [MULTI_VENUE_LEAD_LAG_AND_LIQ_ACQ_SPEC.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/MULTI_VENUE_LEAD_LAG_AND_LIQ_ACQ_SPEC.md): `cae0e80c43e559b235b0cfc1d19abe5317730b09425c1bfe84910f5e416bfa6c`
- [trial_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/trial_registry.jsonl): `ddb1fc67cb0ca7fa94b43034cbf5dc57a00a57ba06853d2b4d2ddcc68e97a2e0`
- [short_r6_summary.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/results/short_r6_summary.json): `d7283afa902d674faa06dacbf98f43f12d955ccb663900a0e2e7f80085727b9b`
- [prereg_lock_sha256.txt](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/prereg_lock_sha256.txt) · [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/protected_hashes_before.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6/protected_hashes_after.json) (`32/32` matched)
