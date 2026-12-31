# Round 4B Report — Strict 1-to-1 Measurement Fix & Hardened Logger Proposal (`v3_1`)

> **Isolation:** Strictly inside `research/vanilla_timing_lab/v3_1/`. `v3/`, `v2_1/`, `v2/`, and Round 1 artifacts preserved read-only. **ZERO** production edits, **ZERO** daemon restarts (`PID 15868` and `v2.1` collector `PID 8711` untouched). **`C1_SL_SCORE72_EARLY` and `C2_HOLD_PRE_BOS_68` remain 100% FROZEN unchanged** (zero reranking or tuning).

## 1. Strict `SIGNAL_PROXY_EVAL` Results (`v3_1_live_tape_eval.json`)

**Label: `SIGNAL_PROXY_EVAL` (NOT tradable P&L!)** — production `paperLogger.js` uses ML monitor exits, `15%` SL cap, and `1m` bars; `live_tape` has sparse Top-18 ticks and **`fundingProvenance = UNAVAILABLE_IN_LIVE_TAPE`**.

Fixes applied vs `v3_02`:
- **Strict bijective `1`-to-`1` episode matching** (both `usedCtrl` & `usedChal` verified `true` — zero control reuse!) on same `(venue, symbol)` within `[ctrl.entryTs - 4h, ctrl.entryTs + 15s]`.
- **Actual production `paperLogger.js:249/279/321` per-`symbol` position gate** (`openSymbols`), separating signal `(venue, sym)` counts from execution routing.
- **Next-executable-observation fill** (`t_fill > t_sig && <= 60s`, else `NO_NEXT_OBS_FILL`), **adverse market/gap stop fills** (actual `px`, not optimistic `pos.sl`), fixed coin qty (`1 / entryFillPx`), **permanent gap censor** (`>15m` absent → `CENSORED_GAP_GT15M`, never resumed!).
- **Identical outcome-coverage cohorts** (comparing `CTRL` vs challenger on exact bijective pairs where **BOTH** arms closed cleanly!) + worst/best censored bounds.

| Arm (`C1..S1` frozen) | `tot` | `cl` | `cens` | `noFill` | `fillLag` | `cl@0.40%` | `[worst..best @0.40%]` | `1:1` (`rec%`) | `prec%` | `lead` (`%earl`) | `pxA%` | `sameCov (n: ctrl vs ch @0.40%)` |
|---|---:|---:|---:|---:|---:|---:|---|---:|---:|---|---:|---|
| `CTRL_STORED_LIVEEVAL_SL` | 51 | 27 | 24 | 13 | 20.2s | +2.216 | `[-5.186..+5.007]` | — | — | — | — | — |
| `C1_SL_SCORE72_EARLY` | 109 | 57 | 52 | 22 | 20.1s | +1.186 | `[-4.952..+3.643]` | 48/51 (94.1) | 44.0 | **`-1.00m`** (62.5) | 0.000 | `n=25`: `+2.071` vs **`+2.325`** |
| `C2_HOLD_PRE_BOS_68` | 119 | 66 | 53 | 17 | 19.9s | +1.176 | `[-5.209..+3.814]` | 43/51 (84.3) | 36.1 | **`-2.41m`** (72.1) | 0.000 | `n=24`: `+2.237` vs **`+2.766`** |
| `C3_SPOT_LED_IGNITION` | 50 | 31 | 19 | 5 | 20.1s | -1.951 | `[-5.754..+1.515]` | 15/51 (29.4) | 30.0 | `0.00m` (46.7) | 0.000 | `n=8`: `+3.037` vs `+2.790` |
| `C4_NO_OB_SCORE72` | 98 | 51 | 47 | 21 | 20.1s | +1.407 | `[-5.177..+3.864]` | 49/51 (96.1) | 50.0 | `-0.27m` (51.0) | 0.000 | `n=26`: `+2.033` vs `+2.610` |
| `CTRL_STORED_LIVEEVAL_SS` | 14 | 9 | 5 | 5 | 20.0s | -0.753 | `[-6.983..+4.567]` | — | — | — | — | — |
| `S1_SS_SCORE72_EARLY` | 33 | 16 | 17 | 7 | 20.7s | -2.575 | `[-8.683..+2.960]` | 13/14 (92.9) | 39.4 | `0.00m` (38.5) | 0.000 | `n=8`: `-1.827` vs `-1.825` |

- **Key audit correction vs `v3_02`:** Fixing non-bijective control reuse shrank the apparent lead time from `-6.02m` → **`-1.00m`** (`C1`) and `-6.83m` → **`-2.41m`** (`C2`), and `pxA` from `+0.518%` → **`0.000%`**. Yet on **identical closed outcome coverage**, `C2` (`n=24: +2.766% vs +2.237%`) and `C1` (`n=25: +2.325% vs +2.071%`) were slightly positive vs `CTRL`, while **wide censored bounds (`[-5.2%, +5.0%]`) and `25–36%` `noFill` rates make adjudication impossible on current `live_tape`**.

## 2. Hardened `v2.1` Logger & Real-Data Benchmark (`v3_1/proposed_logger/`)

- [proposed_live_tape_v2_1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_1/proposed_logger/proposed_live_tape_v2_1.mjs) · [test_proposed_logger_v2_1.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_1/proposed_logger/test_proposed_logger_v2_1.mjs) (**`3/3` PASS**):
  - `H1`: Preserves `null` missingness (`topRatio`, `retailPct`, `oiUsd` never coerced to `1.0`/`50`/`0`), records transitions **including `→ CHOP_NO_TRADE`**, links entries/exits via `decisionId`.
  - `H2`: Bounded queue (`maxQueueItems`, `maxQueueBytes`, drop-idle-first backpressure) + injected `ENOSPC` disk-failure containment (zero throw, zero stall, `diskErrors: 3`, `queueItems: 0`).
  - `H3` (**200 REAL `2026-12-28` cycles, `7,535` cycles/day** — replacing `v3`'s unrealistic `20.4 MB/day` synthetic candle estimate!):
    - `v1` (`10`-lvl, **measured**): `79.1 KB` raw / `19.6 KB` gz → **`144.1 MiB/day`** (matches real `152 MiB` Dec 28 file!).
    - `v2.1` w/ `10`-lvl (**measured**): `79.7 KB` raw / `19.9 KB` gz → **`146.6 MiB/day`** (`+2.5 MiB/day`, `2.46 ms`/cycle CPU).
    - Missing `10→20` levels (**explicitly estimated** from measured `3.6 KB` raw `10`-lvl OB × gz ratio × `1.15`): `+1.0 KB` gz/cycle → **`~154.1 MiB/day` (`+10.0 MiB/day` / `+6.9%` over `v1`)**; `~155–170 MiB/day` incl. open-position telemetry & un-deduped actionable cycles.
- Review-ready patch & open-position telemetry wiring plan: [PROPOSED_PATCH_PLAN.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v3_1/proposed_logger/PROPOSED_PATCH_PLAN.md).

## 3. Decision on Prospective Validation
- **Clean prospective validation of `C1`/`C2` CANNOT start on existing `live_tape`** (45–51% censoring, 25–36% `noFill`, 10-lvl OB truncation, 15s dedupe, no `decisionId`, no same-venue `MEXC`/`GATE` exit telemetry). Approve `PROPOSED_PATCH_PLAN.md` (`LIVE_TAPE_VERSION=v2_1`) first — **zero production edits made now**.
- Note: Existing `v2.1` broad-flush forward collector (`PID 8711`) remains **separate and unaffected**.
