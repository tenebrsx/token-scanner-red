# Strong Long Trigger Lab R4 — Execution-Aware `hires_s3` Report

> **Verdict: `0/3` Hypotheses Pass Promotion Gates — `NO_LIVE_PROMOTION`, No Fabricated Winners.**
>
> Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r4/` (**`236 KB` total**; zero heavy checkpoints). **`26/26` protected baseline SHA-256 hashes verified unchanged (`mismatches = 0`)**. **`7/7` regression tests PASS** ([test_long_lab_r4.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/test_long_lab_r4.mjs)). Zero network calls, API keys, restarts, trades, deployment, extra paper accounts, or post-`2026-12-29T12:28:00Z` (`08:28 AST`) pilot outcome reads.
>
> **Data label:** **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**.

---

## 1. Plain-Language Findings

1. **`H3_BOOK_ABSORP_PERSIST` (quiet pre-discovery cumulative-band absorption vs price/OI only) — Logged `WATCH` (strongest *prospective* microstructure clue across Long R1–R4, NOT promoted!):**
   - Unlike Squeeze R1's failed sweep/reclaim `C2/C3`, quiet pre-discovery bid-depth persistence (`>= 12/15` closed `book1m` mins with `obi02 >= +0.10 && obi1 >= +0.10`, rising `bid1/ask1`, `takerImb15m <= -5%`, flat/coiled, non-shrinking `oiBase`) **beat BOTH `C3_NO_BOOK_PRICE_OI_ONLY` and `C3_EXACT_TS_LIQ_REG_RAND` decisively**:
     - **`E1` (`48h/SL15`):** `n = 508` (`9` cens), **`pxNS = +0.792%`, `slSl = -0.054%`, `fund = -0.034%`, `dir = +0.339%`, `net = +0.305%`** (`binRefDir = +0.639%` at `5 bps/side` taker!) vs `C3_NO_BOOK` (`dir = -0.703%`, `k15 = true`) & `C3_RAND` (`dir = -0.918%`, `k15 = true`) → **`Δdir = +1.257%`, `pDirBeatsMc = 100.0%` (`200/200`)**, `k15 = false` (`dd = 10.38%`), `leadV = +45m` earlier than Vanilla. Beat `C3_NO_BOOK` in `5/8` months and `C3_RAND` in `5/8` months (incl. `2026-09` `n=185: +0.927% vs -0.324%`, `2026-10: -0.806% vs -1.150%`, `2026-11: -3.522% vs -5.494%`).
     - **`E2` (`24h/SL8/TP16`):** `n = 510`, `pxNS = +0.116%`, `dir = -0.446%`, `net = -0.461%` vs `C3_NO_BOOK` (`-0.693%`, `k15 = true`) & `C3_RAND` (`-0.655%`) → **`pDirBeatsMc = 99.5%`**, `k15 = false` (`dd = 14.21%`).
   - **Why STILL NOT promoted:** Portfolio `E1 eq15 = $975.62` (`PF = 0.94`, `n15 = 325` — negative due to slot/concurrent bursts), **`tDir = -0.36 (p = 0.7201)`** (`adjLDir = [-2.043%, +1.699%]`), **`ex5Dir = -0.822%`**, **`ex10Eq15 = $877.74`**, `s2xDir = -0.115%` (`s2xEq = $900.89`), small `24`-alt universe (`exactPct = 38.30%`), and `book1m` is **last-30s cumulative `%`-band snapshots, NOT resting queue/trades**.
2. **`H1_COST_ADJ_NET_EXPECTANCY` (robust Huber-Ridge targeting realized `dirNetPct` / `netPct`) — FAILED net edge, *proved* slippage avoidance:**
   - Targeting realized net flipped weights to **`atr15mPct = -1.54`, `logDepth02Ratio = +0.20`, `frBps = +0.76`, `premClosePct = +0.60`**, **cutting SL slippage `10×–29×`** vs `C1_BARRIER_LOGREG_REF` (`E2: -0.079%..-0.099%` vs `-1.020%`; `E1: -0.026%..-0.035%` vs `-0.758%`).
   - On `E2`, `M1A` (`-0.507%` dir) and `M1B` (`-0.400%` dir) beat both `C1_BARRIER` (`-1.060%`, despite `AUC = 0.616 / 0.814`!) and `C1_RAND` (`-0.736%`) — **but over-avoided volatility** (`opp12 = 1.48%–1.71%`), leaving `pxNS ≈ 0` unable to clear `0.40%` RT fees (`tDir = -2.75..-3.17`, `pDirBeatsMc = 26.5%` on `E2`, `0.0%` on `E1`). Zero-fit `C1_COST_ADJ_SIMPLE` (`E2: pxNS +0.352%, dir -0.146%, binRefDir +0.154%, eq15 $977.68`) also failed `adjLDir` (`[-1.866%, +1.006%]`), `ex5Dir` (`-0.767%`), and `ex10` (`$935.51`).
   - *(Forensic note on `C1_LEGACY_A4_REF` inside `hires_s3`: `n = 137`, `E1 dir = +2.986%` looks strong solely due to a `17`-trade May 2026 spike `[+16.673%]` and `LABUSDT +$61.02`; `ex5Dir = -0.876%`, `ex10 = $940.48`, `tDir = +1.23`, and on full `18M` [`n = 3,532`] `A4` is `-0.670%` dir.)*
3. **`H2_DEPTH_VOL_EXEC_CHOICE` (strict prev closed-min `book1m` execution choice) — No passive rescue; cost gating misses rallies:**
   - For a `$50` slot on `hires_s3`, `±0.2%` band upper-bound impact is tiny (`MOM`: `0.169 bps` entry / `0.085 bps` exit; `A4`: `0.327` / `0.030 bps`).
   - **`EXEC_COST_GATE` (`<= 45 bps`)** slightly lifted filled `MOM` return (`-0.478%` vs `-0.565%`), **but missed `152/382` (`39.79%`) of `+12%` rallies** (and **`13/22 = 59.09%`** on `A4`, worsening `dirEqOpp` to `-0.225%` vs `-0.181%`).
   - **`EXEC_DELAY_1M_CTRL`:** `MOM -0.551%` vs `-0.565%` taker.
   - **`EXEC_PASSIVE_BOUND` — `PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA`:** Even optimistic touch-only maker fills still lost `-0.253%` filled (`-0.198%` eq-opp, `11.52%` missed rallies) on `MOM` and `-0.148%` (`-0.135%` eq-opp) on `A4`; pessimistic trade-through lower bound gave `-0.297%` filled (`-0.205%` eq-opp, `16.49%` missed) on `MOM`.

---

## 2. Provenance, Coverage, Integrity & Resource Checks

- **`hires_s3` audited (`26` dirs, `4,649` coin-day JSONs, `2026-05-15 .. 2026-12-25`):** `25` non-BTC alts scanned (`BTCUSDT` loaded separately: `34,729` `15m` bars), `320,910` eligible bars, `eps12All = 1,097` (`eps12Oof = 490`).
- **Pre-coding `book1m` column-index catch:** Confirmed raw tuple on `SOLUSDT/2026-12-01.json` is `[mTs, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]` (`b[7]=obi02`, `b[8]=obi1`, `b[9]=obi2`, `b[10]=obi5`). Strictly prev closed minute (`mTs === execTs - 60_000`) enforced.
- **Funding:** Minute-bucket ms-jitter dedupe across `mega_7y/funding` + `_funding_monthly` + 4 vaults → **`fundingConflicts = 0`, `fundingJitterDeduped = 18,630`**.
- **Missingness blocks (zero synthetic proxies / zero fake `0` funding):** `h1BlockedNoBook = 1,944`, `h1BlockedNoOi = 0`, `h1BlockedNoPrem = 5,416`, `h1BlockedNoFund = 7,414`, `h1Censored = 1,687`; `h2BlockedNoBook = 24`, `h2ExitBookMissing = 27`; `h3NoBookCandidates = 53,119`, `h3BlockedNoBook = 1,205`, `h3Fired = 517`.
- **Match quality (`exact (gi, liq, reg)`):** `H1_E2: 51.08%` exact (`89.73%` same-hr, `38` unmatched) · `H1_E1: 52.52%` (`89.32%`, `36` unmatched) · `H3_E2/E1: 38.30%` (`74.85%`, `130` unmatched).
- **Cumulative trials:** `506` Long (`482 + 24`, `z_adj = 3.89`) · `610` Global (`+ 104` Short R1–R5, `z_adj = 3.94`).
- **Accounting / tests / hashes / runtime:** `7/7` unit tests PASS · max `accountingErrUsd = 1.4e-11` (`C1_PLAIN_MOMENTUM.diagNoKill`) · **`26/26` protected SHA-256 hashes unchanged (`mismatches = 0`)** · runtime **`48.8s`**, peak **`rss = 460 MB`, `heap = 282 MB`**, `11 GiB` free disk · live services (`14595`, `42907`, `44818`, `8711`) healthy at `0.0%` CPU.

---

## 3. Exact Results Tables (`$1,000`, `$50` Slot, Max `20` Conc, `1.0x` Gross, Permanent `15%` Synced `15m` Adverse-Low Kill)

*Archival fee benchmark: `0.40%` RT (`20 bps/side`) + `2%` SL overshoot (`2× = 0.80%` RT + `4%`); `binDir` = `dir` adjusted to `0.10%` RT Binance VIP0 taker reference (`5 bps/side`, sensitivity only). `adjL` = Bonferroni CI (`506` Long trials).*

### 3.1 `H1` — Cost-Adjusted Expectancy Models vs Barrier/Simple/Controls (`hires_s3`, Purged 2-Fold OOF `n = 3,033`)

- **OOF Regression Diagnostics (`E2`):** `M1A_dir`: `MAE = 4.758`, `RMSE = 6.523`, `r = 0.0019`, `ρ = 0.0394` (`Q1..Q5: -0.467, -1.069, -0.745, -0.310, -0.850`) · `M1B_net`: `ρ = 0.0405` (`-0.462, -0.934, -0.896, -0.377, -0.794`) · `simple_dir`: `ρ = 0.0591` (**monotonic!** `-1.048, -0.808, -0.685, -0.462, -0.439`) · `C1_BARRIER`: `F1 AUC = 0.6157`, `F2 AUC = 0.8138` (`opp12 = 28.8%`!).

| Exit / Arm | `n` (`cens`) | `opp12%` | `pxNS / slSl / fund` | `dir% / net%` (`binDir`) | `2× dir%` | `ex5 dir%` | `tDir` (`adjLDir`) | `Δdir%` (`pMC%`) | `Eq15` (`DD%`, `kAt`) | `ex10 Eq15` | `noKEq` (`dirEq`) |
|---|---:|---:|---|---|---|---|---|---|---|---:|---|
| `E2` `M1A_HUBER_RIDGE_DIRNET` | `370 (0)` | `1.62` | `-0.008 / -0.099 / -0.016` | `-0.507 / -0.523` (`-0.207`) | `-1.007` | `-1.045` | `-3.17 ([-2.239,+0.230])` | `+0.228 (26.5%)` | `$907.94` (`14.18%`, N) | `$934.46` | `$907.94` (`$910.10`) |
| `E2` `M1B_HUBER_RIDGE_TOTNET` | `350 (0)` | `1.71` | `+0.079 / -0.079 / -0.015` | `-0.400 / -0.415` (`-0.100`) | `-0.879` | `-0.935` | `-2.75 ([-2.086,+0.359])` | `+0.336 (—)` | `$944.41` (`10.90%`, N) | `$1,000.00` | `$944.41` (`$946.25`) |
| `E2` `C1_BARRIER_LOGREG_REF` | `184 (0)` | `28.80` | `+0.360 / -1.020 / +0.046` | `-1.060 / -1.014` (`-0.760`) | `-2.480` | `-2.017` | `-0.82 ([-4.951,+3.218])` | `-0.324 (—)` | `$894.10` (`11.81%`, N) | `$869.47` | `$894.10` (`$890.27`) |
| `E2` `C1_COST_ADJ_SIMPLE` | `338 (0)` | `3.55` | `+0.352 / -0.098 / -0.014` | `-0.146 / -0.160` (`+0.154`) | `-0.644` | `-0.767` | `-1.16 ([-1.866,+1.006])` | `+0.590 (—)` | `$977.68` (`9.51%`, N) | `$935.51` | `$977.68` (`$979.73`) |
| `E2` `C1_PLAIN_MOMENTUM` | `3,872 (117)` | `9.94` | `+0.119 / -0.286 / +0.010` | `-0.567 / -0.557` (`-0.267`) | `-1.253` | `-1.419` | `-5.23 ([-1.910,-0.280])` | `—` | `$975.89` (`15.25%`, `2026-07-19`) | `$858.38` | `$299.80` (`$279.61`) |
| `E2` `C1_LEGACY_A4_REF` | `137 (0)` | `16.06` | `+0.626 / -0.403 / +0.106` | `-0.177 / -0.071` (`+0.123`) | `-0.980` | `-1.027` | `-0.67 ([-3.499,+2.465])` | `—` | `$1,008.06` (`7.97%`, N) | `$950.69` | `$1,008.06` (`$1,000.72`) |
| `E2` `C1_EXACT_TS_LIQ_REG_RAND` | `332 (0)` | `—` | `-0.120 / -0.216 / -0.010` | `-0.736 / -0.746` (`-0.436`) | `-1.352` | `-1.427` | `-2.93 ([-2.808,+0.394])` | `—` | `$885.51` (`15.32%`, `2026-12-12`) | `$926.12` | `$876.10` (`$877.15`) |
| `E1` `M1A_HUBER_RIDGE_DIRNET` | `337 (0)` | `1.48` | `-0.437 / -0.035 / -0.038` | `-0.872 / -0.911` (`-0.572`) | `-1.308` | `-1.628` | `-2.60 ([-3.118,+0.619])` | `-0.720 (0.0%)` | `$955.36` (`11.16%`, N) | `$958.28` | `$955.36` (`$958.86`) |
| `E1` `M1B_HUBER_RIDGE_TOTNET` | `321 (0)` | `1.56` | `-0.359 / -0.026 / -0.034` | `-0.786 / -0.820` (`-0.486`) | `-1.212` | `-1.554` | `-2.53 ([-2.985,+0.632])` | `-0.633 (—)` | `$972.49` (`9.80%`, N) | `$982.58` | `$972.49` (`$975.43`) |
| `E1` `C1_BARRIER_LOGREG_REF` | `184 (0)` | `28.80` | `+0.695 / -0.758 / +0.155` | `-0.463 / -0.308` (`-0.163`) | `-1.620` | `-5.362` | `-0.19 ([-11.164,+10.107])` | `-0.310 (—)` | `$1,003.45` (`9.50%`, N) | `$905.50` | `$1,003.45` (`$996.76`) |
| `E1` `C1_COST_ADJ_SIMPLE` | `338 (0)` | `3.55` | `+0.084 / -0.035 / -0.028` | `-0.351 / -0.379` (`-0.051`) | `-0.786` | `-1.318` | `-0.78 ([-2.513,+1.670])` | `-0.198 (—)` | `$1,002.24` (`11.44%`, N) | `$951.19` | `$1,002.24` (`$1,005.39`) |
| `E1` `C1_PLAIN_MOMENTUM` | `3,846 (143)` | `9.98` | `0.000 / -0.182 / +0.041` | `-0.582 / -0.542` (`-0.282`) | `-1.165` | `-2.386` | `-3.02 ([-2.572,+0.325])` | `—` | `$1,115.65` (`16.70%`, `2026-07-27`) | `$868.57` | `$800.69` (`$754.12`) |
| `E1` `C1_LEGACY_A4_REF` | `137 (0)` | `16.06` | `+3.597 / -0.211 / +0.579` | `+2.986 / +3.565` (`+3.286`) | `+2.375` | `-0.876` | `+1.23 ([-5.144,+9.892])` | `—` | `$1,105.96` (`7.55%`, N) | `$940.48` | `$1,105.96` (`$1,083.96`) |
| `E1` `C1_EXACT_TS_LIQ_REG_RAND` | `301 (0)` | `—` | `+0.327 / -0.079 / +0.006` | `-0.153 / -0.146` (`+0.147`) | `-0.632` | `-1.345` | `-0.64 ([-2.862,+2.053])` | `—` | `$988.97` (`12.78%`, N) | `$968.24` | `$988.97` (`$986.41`) |

### 3.2 `H2` — Execution Choice on Frozen Signals (`E2`, Equal-Opportunity Denominator, Skipped/Unfilled = `0`)
| Group (`n`, `opp12`) | `EXEC_TAKER_ALL` (`dir%` / `binRef%` / `2×%`, `impBps`) | `EXEC_COST_GATE <=45bp` (`taken`, `dirFill` / `dirEqOpp`, missed `+12%`) | `EXEC_DELAY_1M` (`dirEqOpp`) | `PASSIVE_LO` *(BLOCKED)* (`fill`, `dirFill` / `dirEqOpp`, missed) | `PASSIVE_HI` *(BLOCKED)* (`fill`, `dirFill` / `dirEqOpp`, missed) |
|---|---|---|---|---|---|
| `MOM` (`3,848`, `382`) | `-0.565% / -0.265% / -0.684%` (`0.169/0.085`) | `3,209`, `-0.478% / -0.398%`, **`152 (39.79%)`** | `-0.551%` | `2,656`, `-0.297% / -0.205%`, `63 (16.49%)` | `3,012`, `-0.253% / -0.198%`, `44 (11.52%)` |
| `A4` (`137`, `22`) | `-0.181% / +0.119% / -0.181%` (`0.327/0.030`) | `87`, `-0.355% / -0.225%`, **`13 (59.09%)`** | `+0.127%` | `121`, `-0.282% / -0.249%`, `1 (4.55%)` | `125`, `-0.148% / -0.135%`, `0 (0.00%)` |

### 3.3 `H3` — Quiet Pre-Discovery Book-Pressure Absorption Persistence vs Price/OI Only
| Exit / Arm | `n` (`cens`) | `opp12%` | `pxNS / slSl / fund` | `dir% / net%` (`binDir`) | `2× dir%` | `ex5 dir%` | `tDir` (`adjLDir`) | `Δdir%` (`pMC%`) | `Eq15` (`DD%`, `kAt`) | `ex10 Eq15` | `noKEq` (`dirEq`) | `recS% / leadV` |
|---|---:|---:|---|---|---|---|---|---|---|---:|---|---|
| **`E1` `M3_BOOK_ABSORP_PERSIST`** | `508 (9)` | `6.50` | **`+0.792 / -0.054 / -0.034`** | **`+0.339 / +0.305` (`+0.639`)** | `-0.115` | `-0.822` | `-0.36 ([-2.043,+1.699])` | **`+1.257 (100%)`** | `$975.62` (`10.38%`, N) | `$877.74` | `$975.62` (`$980.91`) | `4.65% / +45m` |
| `E1` `C3_NO_BOOK_PRICE_OI_ONLY` | `5,708 (200)` | `7.92` | `-0.147 / -0.156 / +0.024` | `-0.703 / -0.679` (`-0.403`) | `-1.259` | `-2.197` | `-2.74 ([-2.062,+0.357])` | `+0.215 (—)` | `$952.32` (`19.84%`, `2026-06-04`) | `$848.65` | `$383.66` (`$335.79`) | `73.38% / -45m` |
| `E1` `C3_EXACT_TS_LIQ_REG_RAND` | `387 (0)` | `—` | `-0.399 / -0.119 / +0.042` | `-0.918 / -0.877` (`-0.618`) | `-1.437` | `-1.966` | `-2.04 ([-3.691,+1.152])` | `—` | `$873.04` (`15.08%`, `2026-12-11`) | `$848.92` | `$885.17` (`$875.55`) | `3.65% / -270m` |
| `E2` `M3_BOOK_ABSORP_PERSIST` | `510 (7)` | `6.47` | `+0.116 / -0.162 / -0.015` | `-0.446 / -0.461` (`-0.146`) | `-1.008` | `-1.172` | `-2.60 ([-1.916,+0.381])` | **`+0.209 (99.5%)`** | `$879.15` (`14.21%`, N) | `$860.11` | `$879.15` (`$882.38`) | `4.65% / +45m` |
| `E2` `C3_NO_BOOK_PRICE_OI_ONLY` | `5,737 (171)` | `7.90` | `-0.021 / -0.272 / +0.007` | `-0.693 / -0.687` (`-0.393`) | `-1.365` | `-1.551` | `-4.03 ([-1.408,-0.025])` | `-0.038 (—)` | `$901.01` (`16.45%`, `2026-06-05`) | `$854.78` | `-$103.25` (`-$126.25`) | `73.75% / -45m` |
| `E2` `C3_EXACT_TS_LIQ_REG_RAND` | `387 (0)` | `—` | `-0.056 / -0.200 / +0.027` | `-0.655 / -0.628` (`-0.355`) | `-1.255` | `-1.424` | `-1.73 ([-2.246,+0.862])` | `—` | `$905.27` (`11.25%`, N) | `$870.49` | `$905.27` (`$899.62`) | `4.28% / -210m` |

- **`H3 E1` monthly `dir%` (`M3` vs `C3_NOBOOK` vs `C3_RAND`):** `05: -1.28 vs +1.68 vs +5.84` · `06: +4.23 vs -0.63 vs -1.75` · `07: -1.38 vs -1.19 vs -0.85` · `08: +1.27 vs +0.34 vs -0.23` · **`09 (n=185): +0.93 vs +0.75 vs -0.32`** · `10: -0.81 vs -1.77 vs -1.15` · `11: -3.52 vs -2.09 vs -5.49` · `12: -0.84 vs -2.00 vs -0.28`.

---

## 4. Fresh Prospective Validation Plan (Owner Approval Required — NOT Auto-Launched)

1. **Freeze `M3_BOOK_ABSORP_PERSIST` (`E1 48h/SL15` + `C3_NO_BOOK_PRICE_OI_ONLY` control) verbatim** on incoming `v2.2` live multi-venue tape (true 20-level resting OB + real spot/perp CVD + trades) — **zero retuning**.
2. Require **`>= 150` fresh independent episodes across `>= 40` non-equity coins**, **positive pure directional net after true multi-venue taker/maker fees + queue-verified passive fills**, `ex5Dir > 0`, `ex10 > $1,000`, `tDir` clearing Bonferroni, and zero `15%` synced MTM kill.
3. Combine cleanly with Long R3's `M2B` (quiet OI build) and Short R4's `M2A` (spot/perp divergence) strictly inside a **non-trading prospective shadow scoreboard**; keep live engine untouched.

---

## 5. Artifacts
- [PREREG_LONG_LAB_R4.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/PREREG_LONG_LAB_R4.md) · [PREREG_LONG_LAB_R4.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/PREREG_LONG_LAB_R4.json)
- [lib_long_lab_r4.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/lib_long_lab_r4.mjs) · [test_long_lab_r4.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/test_long_lab_r4.mjs) (`7/7 PASS`) · [run_long_lab_r4.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/run_long_lab_r4.mjs)
- [long_r4_summary.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/results/long_r4_summary.json) · [trial_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/trial_registry.jsonl)
- [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/protected_hashes_before.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r4/protected_hashes_after.json) (`26/26` matched)
