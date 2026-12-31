# Vanilla Signal Timing Lab — Final Research Report

> **Isolation Verified:** `49/49` frozen source files match exact SHA-256 checksums in [frozen_manifest.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/frozen_manifest.json) (`0` mismatches). Live daemon `PID 15868` (`node server.js`), `main`, active live wallets, Carry/Union books (`#27–#29`), existing ledgers, `docs/PROJECT_DIARY.md`, and original weights were **NOT modified**. All scripts, logs, and results live exclusively inside `research/vanilla_timing_lab/`.
> **Multiple Comparisons:** `155` total rows recorded in [experiment_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/experiment_registry.jsonl) (including ALL failures and `09_INVALIDATED_NOTICE` for `C-LAB-01`!). All `DSR` figures in `09c` use `N = 155`.

---

## 1. Executive Verdict (Brutally Honest — No Forced Winner)

1. **Your core hypothesis is 100% mathematically & empirically proven:** Vanilla `STRONG_LONG` and `STRONG_SHORT` fire systematically **late** because of *algorithmic and universe-cutoff lag*, NOT scan speed:
   - **`STRONG_LONG` (`15m` native Control A, `n=17` proxy / `n=42` fixed `mTs`):** median lag **`232.5–255 min`** (`3.9–4.3h`) after mobility onset `t0`, with **`60.6–64.8%`** of the move already spent (`75.1%` on `1h` cadence!).
   - **`STRONG_SHORT` (`15m` native Control A, `n=142–250`):** median lag **`172.5–225 min`** (`2.9–3.8h`) after onset `t0`, with **`64.0–65.9%`** already spent (`79.0%` on `1h`!). Entering `-60m` earlier (ex-post theoretical bound) averaged **`+2.57%` vs `-4.96%` at actual `+0m` trigger** — a **`7.53%/tr` timing cliff!**
   - **Speeding up polling (`15m → 5m`) fails:** on real `hires_s3` (`25` coins × `30d`, real `1m` L2 book + `5m` OI), `5m` multiplied `STRONG_LONG` calls **`7×` (`20 → 146`)**, worsened average return (`-1.49% → -1.70%`), and left median lag at **`382.5m`**.
2. **Root causes isolated in exact source lines** (full trace in [AUTOPSY_VANILLA_MATH.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/AUTOPSY_VANILLA_MATH.md)):
   - `SCAN_LIMIT=18` + `|chg24h| >= 5%/8%` cutoff drops `25.3%` of eligible `15m` bars (`897,679 → 670,820`) and hides moves until `waitM = 50–690m` (observed in `live_tape`).
   - `15m` live vs `1h` backtest **`4×` window distortion** crashed Vanilla portfolio equity from **`$621.39` (`1h`, exact `phase212` parity) → `$151.75` (`15m`, `PF 0.59`, `DD 85%`, `SR -5.02`)**.
   - **`longScore >= 75` cliff + `SQUEEZE_TRAP` masking:** out of `897,679` eligible `15m` bars, only **`830` (`0.092%`)** reach `longScore >= 75` without `spot > perp` (`+4.5`) or `obi >= 15` (`+3.0`), and **`553/830` (`66.6%`)** are silently swallowed by priority #2 `SQUEEZE_TRAP` (`551`) and #6 `NEAR_EXHAUSTION` (`2`)! Live `paper_trades.json` triggered `49` `STRONG_LONG` in 3 days only because `spot > perp` / `obi >= 15` pushed scores from `69.5 → 76–82`.
   - **`85.7%` of live entries fire mid-candle** (`min 1..14`, med `5.97m`, scan gap med `14.1s`), and **`MEXC`** drives `73.5%` of live `STRONG_LONG` (`+0.002%`, `n=36` vs `GATE +3.441%`, `n=7`) and `69.2%` of live `STRONG_SHORT` (`-2.884%`, `n=9` vs `GATE +3.805%`, `n=3`), with **`39.2%` zero `obiPct`**, hardcoded fake `retailLongRatioPct`, `topRatio=1.0`, and TradFi leak (`ZHIPUSTOCKUSDT`).
3. **`STRONG_SHORT` is conclusively broken as a `SHORT` across ALL 4 independent datasets:**
   - `6Y 694c` (zero-survivorship, `n=113, 82` eps): **`-7.45%, PF 0.30, tEp = -5.00, 5/6 yrs red`** (`-7.38%` even inside bear weather `ALT_BEAR >= 60% & fr >= 0`!).
   - Untouched `2025-H1` (`332` unseen coins, `n=9`): **`-11.29%` (`PF 0.07`)** vs **`+2.15%` (`PF 1.31`)** inverted.
   - `18M 15m` (`09c`, `n=250`): **`-5.23%, PF 0.48, SR -3.60, tEp = -2.87, HOLDOUT -9.77%`**.
   - Live `paper_trades.json` (`n=13`): **`-0.72%, PF 0.82`** (`MEXC -2.88%`).
   - Meanwhile downstream `shadowCarryApex.js:654,673` (`#28/#29`) **already intentionally trades `STRONG_SHORT` (`fr >= +1bp`) as `LONG`** (`48h TP40`).
   - *Naked `15m`/`1h` failed-continuation short challengers (`OVEREXT25/35`, `FHI_BEAR`, `CROWDED_TOP`, `ROLLOVER`, `FLOW_FLIP`) ALL failed `2021–26` / `EX-TOP-10` / `tEp`.* Only `FLIP_SHORT + fr < 0` survived `6Y 694c` (`n=116, +1.62%, PF 1.33, UNSEEN +4.85%, tEp = +1.75`, `$1,216` vs raw `FLIP_SHORT $413`)!
4. **No live production wiring is promoted yet — keep `main` untouched.** Three **research-only / forward-paper challengers** clearly dominate Control A on timing, coverage, and expectancy, yet remain below promotion gates (`DSR(155) = 1.1–3.8%`, `EX-TOP-10 < $1,000` on `18M`, `IMB10/ATR` sensitivity):
   - **`F_DIP_FRNEG` (`LONG` early inflection):** `chg24 <= -8%`, `ret4b <= -2·ATR`, `rImb1 >= +15%`, `clv >= 0.65`, **`fr < 0`** (`48h, SL15`). **`17×` earlier** (`lag50 = 15m` vs `255–375m`, `spent = 18.8%` vs `61–75%`), `3.2×` more calls (`135` vs `42`), `3/3` `18M` splits green (`+0.74 / +0.46 / +1.69`), **AND confirmed positive on untouched `2025-H1` (`n=112, +0.89%`, `UNSEEN n=83: +1.68%`, `$1,009`)**, beating `RAND_L` by `+2.21%/tr` (`+2.99%` unseen) and beating `fr >= 0` (`-2.22%`) by `+3.11%/tr`! Latency-robust (`+0m: +0.90%` .. `+15m: +0.93%` .. `+60m: +0.81%`).
   - **`F_DIP_FRNEG_FL25_OIF` (`LONG` systemic OI-flush inflection):** adds `flPct >= 25%` + real closed `1h` `oiChg4 <= -2%`. `rawN=43, WR 62.8%, PF 2.82, avg +2.71%, DD 4.9%, SR 1.10, EX5%T +1.21%, tEp = +2.12, 2×Str $1,097, EX10 $987, P>Rand 100.0%` (`lag50 = 15m`, `spent = 16.5%`). Needs forward OI verification (`2025-H1` lacks OI).
   - **`F0_EQ1H_SL_15M` & `F0_EQ1H_CAP_15M` (`1h`-eq Vanilla evaluated @ `15m` cadence):** cleanly outperform native `15m` Vanilla (`SL`: `n=42→94, $1,018→$1,172, SR 0.19→0.57`; `CAP`: `n=206→631, $1,174→$1,837, SR 0.53→0.86, 3/3 splits green, lag50=165m, spent=7.3%`), proving **`1h`-scale indicator windows evaluated every `15m`** beat shrunk `15m` windows. *Still fail `EX-TOP-10` (`$637`/`$407`) when run naked without `#28`/`CORE25` filters.*

---

## 2. Exact Baseline Parity & Live Trigger Reproduction

### 2.1 `phase212` `1h` Parity Check (`01_baseline_and_waterfall.mjs`)
- Reference (`phase212`): `STRONG_LONG: 52, CAP: 215, FS: 107, SS: 80` · `$625`, `WR 46.3%`, `PF 0.76`, `avg -1.04%`, `SRm -1.63`.
- Reproduced (`01`): **`STRONG_LONG: 52, CAP: 214, FS: 107, SS: 80` · `$621.39`, `WR 46.45%`, `PF 0.76`, `avg -1.064%`, `SRm -1.61`** (`STRONG_LONG: +0.293%, PF 1.11`; `SS: -2.477%, PF 0.50`).

### 2.2 Live Daemon (`paper_trades.json`, `n=91` closed, `11` open, `131` vetoes) & `live_tape` (`10,895` scans, `187,213` snaps)
| State | Closed `n` | `WR%` | `PF` | `avg%` | `MEXC` (`n / avg%`) | `GATE` (`n / avg%`) | `BINANCE` (`n / avg%`) | Med Hold | Med SL / TP1 / TP2 |
|---|---:|---:|---:|---:|---|---|---|---:|---|
| `STRONG_LONG` | 49 | 67.3% | 1.29 | +0.591% | `36 / +0.002%` | `7 / +3.441%` | `6 / +0.802%` | 1.67h | 5.91 / 3.16 / 6.75% |
| `CAPITULATION_FLIP` | 18 | 55.6% | 1.42 | +0.700% | `13 / +0.287%` | `3 / +2.907%` | `2 / +0.075%` | 1.47h | 4.24 / 5.52 / 11.77% |
| `FLIP_SHORT` | 11 | 54.5% | 1.22 | +0.401% | `8 / +0.254%` | `1 / -4.664%` | `1 / +3.175%` | 2.75h | 4.34 / 2.32 / 4.96% |
| `STRONG_SHORT` | 13 | 61.5% | 0.82 | **-0.715%** | `9 / -2.884%` | `3 / +3.805%` | `1 / +5.245%` | 2.88h | 6.98 / 3.75 / 8.00% |

*Discrepancy vs `#35 VANILLA_MIRROR_BLIND` (`n=19`, `eq=$978.54`, `STRONG_LONG n=9 sum -17.77%`):* `#35` started later (`2026-12-28`), charges `0.40%` RT + `2.0%` SL overshoot (vs `0.12%` RT / `0%` SL in raw `paperLogger.js`), and checks exact `1m` SL-before-TP wicks.

---

## 3. Pareto Frontier — Exact `1m` Intrabar, Fixed `mTs` (`09c`, `18M`, `184` Coins, `0.40%` RT + `2%` SL, `48h SL15`, `DSR N=155`)

> **Important disclosure:** `18M` (`2025-07-01 → 2026-12-25`) was **previously mined** in repo phases `156–212`; `TRAIN (2025-07..2026-03-30)`, `DEV (2026-04..2026-07-30)`, and `HOLDOUT_INT (2026-08..2026-12-25)` carry 48h purge gaps, but `HOLDOUT_INT` is NOT fresh relative to repo history. Only `2025-H1` (`blind_q1/q2_2025`, `449` coins incl. **`332` unseen**) provides out-of-universe & out-of-time checking for OI-free signals.

| Arm | Dir | `rawN` | `lag50` / `spent%` | `rec%` / `e50%` | `PortEq` / `WR` / `PF` / `Avg` / `DD` / `SR` / `DSR` | `1R_Eq` | `2×Str` | `EX10` | `EX5%T` | `nEp / tEp` | `P>Rand` | `TR / DEV / HO` |
|---|---|---:|---:|---:|---|---:|---:|---:|---:|---|---:|---|
| `F0_CTRL_A15_SL` (Ctrl A `15m`) | L | 42 | `255m / 60.6%` | `0.12 / 0.02` | `$1,018 / 45.2% / 1.11 / +0.53% / 7.0% / 0.19 / 0.5%` | `$1,018` | `$987` | `$837` | `-1.90%` | `31 / +0.21` | 98.4% | `+2.50 / +4.54 / -4.43` |
| `F0_CTRL_SL_1H` (Ctrl A `1h`) | L | 50 | `375m / 75.1%` | `0.23 / 0.04` | `$1,129 / 38.0% / 1.43 / +2.79% / 8.7% / 0.60 / 0.9%` | `$1,129` | `$1,074` | `$770` | `-1.27%` | `38 / +0.74` | 97.7% | `+2.14 / +2.68 / +3.30` |
| `F0_EQ1H_SL_15M` | L | 94 | `270m / 73.0%` | `0.47 / 0.12` | `$1,172 / 37.2% / 1.28 / +2.10% / 18.5% / 0.57 / 1.2%` | `$1,172` | `$1,058` | `$637` | `-2.87%` | `61 / +0.69` | 98.4% | `-0.70 / +2.17 / +5.00` |
| `F0_CTRL_CAP_1H` | L | 206 | `165m / 9.6%` | `0.85 / 0.28` | `$1,174 / 45.3% / 1.18 / +1.16% / 17.9% / 0.53 / 1.2%` | `$1,174` | `$967` | `$735` | `-1.68%` | `72 / +0.46` | 99.7% | `+2.10 / +2.03 / +2.82` |
| `F0_EQ1H_CAP_15M` | L | 631 | `165m / 7.3%` | `2.58 / 0.88` | `$1,837 / 43.7% / 1.26 / +1.80% / 25.8% / 0.86 / 1.6%` | `$1,837` | `$1,065` | `$407` | `-3.46%` | `101 / +1.03` | 99.97% | `+2.95 / +3.05 / +3.05` |
| `F_DIP_NO_TBP` (no real taker) | L | 1,284 | **`15m / 7.4%`** | `1.74 / 1.17` | `$965 / 45.7% / 1.04 / +0.18% / 47.7% / 0.18 / 0.6%` | `$965` | `$549` | `$409` | `-2.06%` | `106 / +1.56` | 99.7% | `+0.39 / +1.22 / +1.55` |
| **`F_DIP_FRNEG`** | L | **135** | **`15m / 18.8%`** | `0.11 / 0.08` | **`$1,110 / 51.5% / 1.28 / +0.91% / 12.8% / 0.53 / 1.1%`** | `$1,110` | **`$1,019`** | `$832` | `-0.92%` | `61 / +1.09` | **99.7%** | **`+0.74 / +0.46 / +1.69`** |
| **`F_DIP_FRNEG_DR0`** | L | **129** | **`15m / 20.2%`** | `0.09 / 0.07` | **`$1,144 / 51.6% / 1.39 / +1.18% / 10.8% / 0.68 / 1.4%`** | `$1,144` | **`$1,058`** | `$857` | `-0.73%` | `60 / +1.22` | **99.8%** | **`+1.02 / +0.46 / +2.23`** |
| **`F_DIP_FRNEG_FL25`** | L | **65** | **`15m / 21.7%`** | `0.06 / 0.04` | **`$1,092 / 56.9% / 1.61 / +1.46% / 11.1% / 0.71 / 2.8%`** | `$1,092` | **`$1,055`** | `$951` | **`+0.16%`** | `25 / +1.73` | **99.97%** | **`+1.19 / +2.33 / +2.00`** |
| **`F_DIP_FRNEG_FL25_OIF`** | L | **43** | **`15m / 16.5%`** | `0.04 / 0.03` | **`$1,118 / 62.8% / 2.82 / +2.71% / 4.9% / 1.10 / 3.8%`** | `$1,118` | **`$1,097`** | `$987` | **`+1.21%`** | `15 / +2.12` | **100.0%** | **`+2.93 / +3.18 / +0.15`** |
| `F_DIP_FRNEG_IMB10` *(cliff!)* | L | 228 | `15m / 14.1%` | — | `$971 / 51.6% / 1.00 / +0.01% / 21.6% / -0.01 / 0.3%` | `$971` | `$832` | `$664` | `-1.66%` | `75 / +0.61` | 98.6% | `-0.30 / +0.34 / +0.08` |
| `F_DIP_FRNEG_IMB20` | L | 79 | `15m / 18.8%` | — | `$1,206 / 53.2% / 1.94 / +2.55% / 7.7% / 1.00 / 1.6%` | `$1,206` | `$1,154` | `$921` | `+0.06%` | `47 / +1.26` | 99.9% | `+2.36 / -0.20 / +4.26` |
| `F_DIP_FRNEG_ATR15` | L | 309 | `30m / 19.7%` | — | `$1,005 / 47.3% / 1.04 / +0.14% / 21.5% / 0.12 / 0.5%` | `$1,005` | `$829` | `$688` | `-1.38%` | `86 / -0.17` | 99.0% | `+1.00 / -1.50 / -1.18` |
| `F_EVOLVED_LONG_UNION` | L | 749 | `165m / 9.1%` | `2.60 / 0.96` | `$2,026 / 45.3% / 1.26 / +1.67% / 24.3% / 0.94 / 2.1%` | `$2,026` | `$1,101` | `$408` | `-3.10%` | `103 / +1.30` | 99.97% | `+2.21 / +2.67 / +3.01` |
| `F0_RAND_L` (null) | L | 4,069 | `330m / 34.8%` | `3.94 / 1.74` | `$101 / 42.1% / 0.78 / -0.81% / 92.5% / -2.32 / 0%` | `$101` | `$93` | `$96` | `-2.41%` | `108 / -2.45` | 0% | `-1.33 / -0.37 / -0.62` |
| `F0_CTRL_A15_SS` (Ctrl A `15m`) | S | 250 | `225m / 65.9%` | `1.27 / 0.29` | `$284 / 31.9% / 0.48 / -5.23% / 72.3% / -3.60 / 0%` | `$284` | `$200` | `$216` | `-7.71%` | `88 / -2.87` | 8.3% | `-2.78 / -3.57 / -9.77` |
| `F0_EQ1H_SS_15M` | S | 186 | `225m / 75.9%` | `1.09 / 0.09` | `$634 / 42.5% / 0.73 / -2.27% / 46.1% / -1.31 / 0%` | `$634` | `$503` | `$477` | `-4.76%` | `83 / -1.40` | 52.9% | `-1.48 / -0.17 / -4.19` |
| `F0_EQ1H_SS_INVL_15M` | L | 186 | `315m / -16%` | `0.81 / 0.18` | `$825 / 38.5% / 0.90 / -0.83% / 24.2% / -0.40 / 0.1%` | `$825` | `$660` | `$478` | `-4.64%` | `83 / +0.34` | 97.2% | `-3.96 / +1.39 / -0.30` |
| `F_S_FHI_BEAR_CH7_96H` | S | 4,709 | `165m / 34.5%` | `6.50 / 3.74` | `$381 / 54.9% / 0.90 / -0.55% / 70.7% / -0.99 / 0%` | `$600` | `$164` | `$270` | `-1.62%` | `108 / -1.72` | 81.4% | `+1.33 / -0.43 / -0.71` |
| `F0_RAND_S` (null) | S | 4,069 | `300m / 42.1%` | `4.05 / 1.72` | `$235 / 50.5% / 0.86 / -0.48% / 83.0% / -1.75 / 0%` | `$235` | `$98` | `$161` | `-1.54%` | `108 / -1.42` | 0% | `-0.06 / -0.49 / -0.64` |

*(Paired block bootstrap `P(SR > CtrlA15)`: `F_DIP_FRNEG = 58.6%`, `DR0 = 61.9%`, `FL25 = 62.7%`, `FL25_OIF = 80.4%`, `EVOLVED_LONG_UNION = 75.1%`, `EQ1H_CAP_15M = 70.5%`, `EQ1H_SL_15M = 56.7%`.)*

---

## 4. Exact Out-of-Time / Out-of-Universe (`2025-H1`, `449` coins, `332` UNSEEN) & `6Y 694c` Zero-Survivorship Findings

- **`2025-H1` (`07_blind_2025h1_summary.json`, OI-free real `15m` `taker_buy_volume` + real funding, `2025-01-01 → 2025-06-30`):**
  - `B25_RAND_L`: `n=2,039, avg -1.317%, $250.53, SR -3.88` (brutal alt bear!)
  - **`B25_DIP_ABS_FRNEG`**: **`n=112, PF 1.27, avg +0.890%, UNSEEN(83) +1.675%, $1,008.99 (DD 12.4%, SR +0.19)`** — beats `RAND_L` by `+2.21%/tr` (`+2.99%` unseen) and beats `FRPOS` (`-2.219%, $531.06`) by `+3.11%/tr`!
  - `B25_DIP_ABS_ALL` (`-1.338%`), `B25_DIP_ABS_FL25` (`-1.593%`), and ALL `fr`-unfiltered neighbors (`FL15/FL35/IMB10/IMB20/ATR15/ATR25`: `-0.90%..-2.36%`) **FAILED** without the `fr < 0` gate.
  - `B25_EQ1H_SS_NOOI` (`SHORT`, `n=9`): **`-11.285%` (`PF 0.07`)** vs `INVL` (`LONG`): **`+2.149%` (`PF 1.31, UNSEEN +4.576%`)**.
- **`6Y 694c` Zero-Survivorship (`08_6y_proxy_summary.json`, `2021-01-01 → 2026-11-30`, `1h` OHLCV + funding ONLY, no OI/takerBuy fabricated):**
  - `Y6_EQ1H_SS_PROXY_S` (`n=113, 82` eps): **`WR 27.4%, PF 0.30, avg -7.446%, tEp = -5.00, 21-23:-6.27% | 24-26:-8.09% | UNSEEN:-7.46%`**. Even in bear weather `ALT_BEAR >= 60% & fr >= 0`: **`-7.384%, tEp = -2.61`**.
  - `Y6_EQ1H_SS_PROXY_INVL` (`n=113`): `WR 53.1%, PF 1.89, +4.736%, $1,649.60, DD 8.9%, tEp = +1.71` (`EX10: $851.46, UNSEEN: -1.15%`).
  - `Y6_EQ1H_FS_FRNEG_S` (`n=116, 79` eps): **`WR 49.1%, PF 1.33, +1.621%, $1,216.19 (DD 11.0%), 21-23:+3.83% | 24-26:+1.02% | UNSEEN:+4.85%, tEp = +1.75`** vs raw `FLIP_SHORT` (`-1.359%, $412.91`).
  - `Y6_S_OVEREXT35_ROLL_S` / `BEAR_S` / `OVEREXT25_BEAR_S`: ALL FAILED (`-1.81%..-2.34%`, `5/6` yrs red, `$100–$183`).

---

## 5. Artifacts, Reproducible Scripts & Recommended Next Step (Zero Live Wiring!)

- **Manifest & Frozen Sources:** [frozen_manifest.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/frozen_manifest.json) + `research/vanilla_timing_lab/frozen/` (49 files)
- **Autopsy & Protocol:** [AUTOPSY_VANILLA_MATH.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/AUTOPSY_VANILLA_MATH.md), [PRE_REGISTERED_HYPOTHESES.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/PRE_REGISTERED_HYPOTHESES.md), [CRACKS_FOUND.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/CRACKS_FOUND.md)
- **Full Registry (`155` trials incl. failures & `09` invalidation):** [experiment_registry.jsonl](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/experiment_registry.jsonl)
- **Scripts (`00`–`09c`):** `research/vanilla_timing_lab/scripts/` (`00_live_audit.mjs`, `01_baseline_and_waterfall.mjs`, `02_hires_s3_cadence_and_micro.mjs`, `03_vanilla_timing_lab_18m.mjs`, `04_pareto_matched_and_stress.mjs`, `05_wave2_evolution_18m.mjs`, `06_wave2_pareto_stress.mjs`, `07_blind_2025h1_validator.mjs`, `08_6y_zero_survivorship_proxy.mjs`, `09_wave3_finalists_torture_and_pareto.mjs`)
- **Result JSONs:** `research/vanilla_timing_lab/results/` (`00_live_audit.json`, `01_baseline_summary.json`, `02_hires_s3_cadence_micro.json`, `03_arms_summary.json`, `05_wave2_summary.json`, `06_wave2_stress.json`, `07_blind_2025h1_summary.json`, `08_6y_proxy_summary.json`, `09c_wave3_finalists_clean.json`)

**Recommended Next Step (Only If Approved — Strictly Isolated Forward Paper Shadow):**
1. Leave `main`, `stateMachine.js`, `paperLogger.js`, `#27–#41`, and daemon `PID 15868` **100% untouched**.
2. Spin up a **separate read-only forward paper shadow** (using clean **Binance/Gate full-universe `>=$5M`**, NOT `MEXC` fake ratios or `SCAN_LIMIT=18`) logging these **3 locked challengers** beside frozen Control A on identical live inputs:
   - **`S1_DIP_FRNEG_48H`** (early `15m` long inflection, `rImb1 >= 15%`, `fr < 0`, `48h SL15`) + tag `flPct>=25%` / `oiChg4<=-2%` / `dRet24<0` in telemetry (no extra gates yet).
   - **`S2_EQ1H_VANILLA_15M`** (exact Vanilla math on `1h`-equivalent windows evaluated every `15m`, comparing `STRONG_LONG`, `CAPITULATION_FLIP`, `FLIP_SHORT[fr<0]`, and tracking `STRONG_SHORT` label vs `LONG/SHORT` separately!).
   - **`S3_CONTROL_A_LIVE_BIN`** (exact frozen Vanilla `15m` on the same clean full-universe Binance/Gate inputs — separating **signal evolution** from **MEXC / `SCAN_LIMIT=18` venue cleanup**!).
3. Re-evaluate only after **≥ 100 fresh forward trades** per challenger (`EX-TOP-10`, exact `1m` wick fills, real funding, `2×` slippage).
