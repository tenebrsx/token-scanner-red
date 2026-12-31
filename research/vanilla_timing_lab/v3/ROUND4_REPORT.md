# Round 4 Report — Real Live Vanilla Timing (`v3` Lab, Development Diagnostics Only)

> **Isolation & Scope:** Strictly inside `research/vanilla_timing_lab/v3/`. **ZERO** edits to production (`src/`, `server.js`, `data/`, `models/`), live daemon `PID 15868`, or `v2.1` forward shadow collector `PID 8711`. Proposed logger is **lab-only and NOT installed**. The `55.3h` `live_tape` (`2026-12-27T04:02:28Z → 2026-12-29T11:20:40Z`, `10,986` cycles, `188,851` entries) is strictly **development diagnostics ONLY** — NOT fresh out-of-sample evidence.

## 1. Authoritative `liveEval` Audit & Archive Limitations (`v3_01_live_eval_audit.json`)

- **Cadence & gaps:** scan gap `p10 = 3.4s`, `p50 = 14.2s`, `p90 = 20.4s`, `p99 = 60.2s`, **`max = 30,109,972 ms` (`8.36h` outage/restart gap!)**; `45.71%` of cycles `> 15s`, `3.91% > 30s`.
- **Stored `liveEval` state counts by venue (`188,851` entries):**
  - `STRONG_LONG` (`175` raw, `84` unique 15m buckets): `MEXC: 138`, `GATE: 33`, `BINANCE: 3`, `OKX: 1`.
  - `STRONG_SHORT` (`49` raw, `21` unique 15m buckets): `MEXC: 32`, `GATE: 17`, `BINANCE: 0`.
  - `SQUEEZE_TRAP`: `MEXC: 3,933`, `OKX: 672`, `GATE: 393`, `BINANCE: 350`.
- **Missingness & archive limitations quantified:**
  - `obLevelsHist`: **`100%` of stored books are either `0` levels (`58,598`, `31.0%`) or truncated `10` levels (`130,253`, `69.0%`)** — zero `20`-level books archived!
  - `noSpot`: `47,332` (`25.1%`) · `whaleEq1`: `165,257` (`87.5%`) · `noOi`: `14` (`0.007%`) · `retailEq50`: `295` (`0.16%`) · `hasDataSources`: `80,987` (`42.9%`).
  - No read-only cache stores full 20-level snapshots (`indicator_monitor.json` stores summary calls/cooldowns only).
- **Strict nearest-before (`0 <= dtMs <= 120s`), same-symbol AND same-venue reconciliation:**
  - **`STRONG_LONG` (`57` live entries: `5` before tape, `52/52` matched inside tape):**
    - **`47 / 52`** exact **stored `liveEval`** state + score match; **`35 / 52`** exact stored AND frozen 10-level re-eval match.
    - **`12 / 12`** (`storedExactBoth`, `replayDiff = ±3`, `dt = 5–512ms`) **directly reproduced `obiCrossedThreshold = true` (`100%`!)** — live `tradeObiPct` vs truncated 10-level `tapeObi10Pct` crossed `>= 15%` (e.g., `BEATUSDT`: `+18.8%` vs `+0.1%`; `VTHOUSDT`: `+65.3%` vs `-25.8%`; `MAGMAUSDT`: `-2.1%` vs `+61.4%`; `VVVUSDT`: `+35.2%` vs `-91.8%`).
    - **`5 / 52`** `storedDiff` (`BANUSDT 802ms`, `MAGMAUSDT 7.9s`, `AEVOUSDT 3.2s`, `KMNOUSDT 14.6s`, `BTWUSDT 14.8s`): all fall inside `< 15_000ms` (consistent with `LIVE_TAPE_DEDUPE_MS = 15_000`; exact dropped scan payload is unrecoverable).
  - **`STRONG_SHORT` (`15` live entries: `1` before tape, `14/14` matched inside tape):**
    - **`12 / 14`** exact **stored `liveEval`** state + score match; **`8 / 14`** exact stored AND re-eval match.
    - **`4 / 4`** (`storedExactBoth`, `replayDiff != 0`: `ZILUSDT -3`, `PIPPINUSDT -3`, `NVDUSDT +3`, `OUSDT -27`, `dt = 13–304ms`) **directly reproduced `obiCrossedThreshold = true` (`100%`!)** (`OUSDT`: `-15.3%` vs `+1.3%` crossed `-15%` and flipped state!).
    - **`2 / 14`** `storedDiff` (`SKYAIUSDT 14.2s`, `HOMEUSDT 12.3s`): both `< 15_000ms`.

## 2. Proposed Higher-Fidelity Logger (Lab Only — NOT Installed)

Files: [proposed_live_tape_v2.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3/proposed_logger/proposed_live_tape_v2.mjs) · [test_proposed_logger.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3/proposed_logger/test_proposed_logger.mjs) (**`3/3` tests PASS**):
- Stores full `20`-level order book (`L1` proved `82 == 82` exact parity vs 10-lvl truncated `79`!), deterministic `decisionId`, dual `evaluatedAtMs` / `observedWallMs`, `lastCandleOpenTs` + `lastCandleClosed`, input provenance flags, and full `liveEval` + `tradePlan` (`direction`, `stopLoss`, `tp1`, `tp2`).
- Smart dedupe (`L2`): idle `CHOP` deduped (`< 15s`); actionable/transition/entry/exit cycles **never** suppressed. *(Fixed `lastIdleAt.has()` edge case for small epoch timestamps during unit testing.)*
- **Measured overhead (`L3`, `18` coins, `7,535` cycles/day):**
  - `10`-lvl (`v1`-like): `84.7 KB` raw / `2.8 KB` gz per cycle (`20.4 MB/day` gz, `1.24 ms`/cycle)
  - `20`-lvl (`v2`): `89.2 KB` raw / `2.8 KB` gz per cycle (`20.9 MB/day` gz, `1.07 ms`/cycle)
  - **Delta:** **`+0.5 MB/day` compressed (`+2.4%`), zero extra exchange API calls.** *(Also recommended: pass open-position symbols in `activeEntries` so positions exiting Top-18 remain observable until close!)*

## 3. Pre-Registered Live-Tape Challengers (Development Diagnostics ONLY)

Pre-registered in [PRE_REGISTERED_CHALLENGERS.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3/PRE_REGISTERED_CHALLENGERS.md) before running [v3_02_pre_reg_and_early_mom_eval.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3/scripts/v3_02_pre_reg_and_early_mom_eval.mjs) → [v3_02_live_tape_challengers.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3/results/v3_02_live_tape_challengers.json). Uses **stored `liveEval` baselines**, **actual Wallet A position gate** (`1` open per `(venue, sym)`, no `4h` CD), exact `evaluateToken` ATR `TP1/TP2/BE/SL/8h` exits on subsequent observed tape prices only, and honest censoring when symbols leave Top-18 (`> 15m` absent → `CENSORED_LEFT_TAPE`). *(Caught & fixed `ev.metrics.vwap` numeric-vs-object schema bug + non-entry `tradePlan` null `tp2` before accepting final run!)*

| Arm | `tot` | `cl` | `cens` | `WR` | `avg@0.12%` | `avg@0.40%` | `pPF` | `rec%` | `prec%` | `lead` | `pxA%` | `chOnly (avg@0.12%)` |
|---|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---:|---|
| `CTRL_STORED_LIVEEVAL_SL` | 53 | 26 | 27 | 80.77 | +2.476 | +2.196 | 2.69 | — | — | — | — | — |
| `C1_SL_SCORE72_EARLY` | 124 | 64 | 60 | 71.88 | +1.193 | +0.913 | 1.63 | 98.11 | 47.58 | **-6.02m** | 0.000 | 65 (`-0.235%`) |
| `C2_HOLD_PRE_BOS_68` | 133 | 75 | 58 | 74.67 | +1.342 | +1.062 | 1.70 | 84.91 | 37.59 | **-6.83m** | **+0.518** | 83 (`-0.005%`) |
| `C3_SPOT_LED_IGNITION` | 53 | 31 | 22 | 45.16 | -0.972 | -1.252 | 0.68 | 30.19 | 33.96 | -0.16m | 0.000 | 35 (`-3.811%`) |
| `C4_NO_OB_SCORE72` | 113 | 56 | 57 | 71.43 | +1.187 | +0.907 | 1.58 | 98.11 | 51.33 | -0.73m | 0.000 | 55 (`-0.960%`) |
| `CTRL_STORED_LIVEEVAL_SS` | 15 | 9 | 6 | 77.78 | -0.244 | -0.524 | 0.95 | — | — | — | — | — |
| `S1_SS_SCORE72_EARLY` | 38 | 17 | 21 | 58.82 | -1.213 | -1.493 | 0.72 | 100.0 | 42.11 | -0.17m | 0.000 | 22 (`-0.599%`) |

- **Censoring honesty note:** **`50.9%`** of `CTRL_STORED_LIVEEVAL_SL` entries left Top-18 tape before exit (making closed-only `avg@0.12% = +2.476%` higher than `data/paper_trades.json`'s untruncated `n=53` closed **`+0.804%`**!).
- **Early-onset dev readout:** `C2_HOLD_PRE_BOS_68` got **`-6.83m` lead & `+0.518%` cheaper entry** at `84.91%` recall with break-even `chalOnly` (`-0.005%` @ `0.12%`, `-0.285%` @ `0.40%`), and `C1_SL_SCORE72_EARLY` got **`-6.02m` lead** at `98.11%` recall (`chalOnly -0.235%`). **Both remain frozen research candidates only — NOT promoted** — until tested on an untouched observation window (ideally with the proposed 20-level logger capturing full exit paths). `C3` failed (`-0.972%`); `C4` (stripping OB) gave near-zero lead (`-0.73m`) and negative `chalOnly` (`-0.960%`).

## 4. Real Live `STRONG_SHORT` Cohort (No Proxy Inference)

- **`data/paper_trades.json` (`14` closed, `1` open):**
  - ALL (`n=14`): `WR 57.14%`, `avg @ 0.12% = -0.695%`, `avg @ 0.40% = -0.975%` (`TIME:4, TP2:4, HARD_SL:3, BE:2, ML_MON_V2_CUT:1`).
  - `MEXC` (`n=9`): `WR 55.56%`, `avg012 = -2.884%` (`avg040 = -3.164%`).
  - `GATE` (`n=4`): `WR 50.0%`, `avg012 = +2.744%` (`avg040 = +2.465%`).
  - `BINANCE` (`n=1`): `+5.245%` (`+4.965%` `@ 0.40%`).
- **Verdict:** Sample is **far too small (`n=14`)** — do **NOT** infer failure on `GATE`/`BINANCE` or claim inversion from these numbers alone. Unavailable historical inputs (`20`-level OB, `spot` aggTrades, deduped scans) remain `n/a`.
