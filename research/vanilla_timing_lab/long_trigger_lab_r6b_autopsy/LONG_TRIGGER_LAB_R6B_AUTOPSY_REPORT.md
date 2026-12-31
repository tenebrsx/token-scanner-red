# Long R6B — Autopsy → Break → Rebuild → Torture Test Report (`QUEUED`)

> **Status: `QUEUED_FRESH_EVIDENCE_ONLY_INACTIVE`.** Frozen R6 (`long_trigger_lab_r6_episode/`) preserved untouched; strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/` (**`~76 KB` total**). **`12/12` protected SHA-256 hashes unchanged (`mismatches = 0`)**. **`6/6` hand-computed synthetic torture tests PASS** (`peak RSS = 45.9 MB`, footprint `16.4 MB`, `0.09s`, `--max-old-space-size=64`). Zero archive/market/pilot reads, network calls, collectors, or live/paper orders.
>
> **Note:** All fixtures are **synthetic hand-computed tests — NOT research results.**

---

## 1. Exact Target Correction & Reconciled Global Trial Ledger

- **Owner Target (corrected verbatim):** **`$1,000 → $2,000` EVERY 30 days for 18 consecutive months compounding without reset** = **`$1,000 × 2¹⁸ = $262,144,000`** (`262,144×`, `540` days, `+2.3374%` geometric/day).
  - At `1.0×` gross, max `20` slots of `5%` equity, `48h` `E1` hold (`300` trades/30d ceiling), requires **`+4.626%` net/trade every single trade** (`15.2×` R4 H3 standalone `+0.305%`).
  - **Capacity wall ([target_262m_feasibility.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/target_262m_feasibility.json)):** `5%` slots reach `$3.2K` (Month 6), `$204.8K` (Month 12), `$1.64M` (Month 15), and **`$13.11M` per coin** (Month 18) — **`UNPROVEN_AND_CAPACITY_IMPOSSIBLE_LATE_MONTHS`**.
- **Reconciled Global Trial Ledger** (verified against `short_lab_r6/PREREG_SHORT_LAB_R6.json:25`):
  - `247` shared Round-3 + `259` Long R1–R4 + `104` Short R1–R5 + `28` Short R6 = **`638` confirmed prior global trials** before R6B.
  - `+6` queued Long R5/R6 reserved + `+4` R6B `2×2` factorial cells = **`648` conservative global trials** (`517` Long) for Bonferroni CIs.

---

## 2. R6 Autopsy → Break → Rebuild Summary

| Confirmed Defect in Frozen `episode_r6.mjs` | Broken Check (`Test 1` / Source) | Exact Repair in [engine_r6b.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/engine_r6b.mjs) |
|---|---|---|
| **Equal-boundary fill & quote ts / size / venue / freshness** | `R6.resolveExecutableEntry(T0, T0)` returned `execTs === T0` (zero latency); returned `quoteTsMs` even if receipt was later; no venue/size/staleness check; off-grid quote mixed with `1m` open sim | `resolveExecutableEntryR6b`: strictly `> readyTs` (`(Math.floor(readyTs/M1)+1)*M1`), checks `venue`, `availBase >= orderQty`, `maxQuoteAgeMs`, `receiptWallMs >= quoteTsMs`, fills live quotes at `Math.max(readyTs, receiptWallMs) + minExecLatencyMs`, flags `LIVE_QUOTE_PARTIAL_FIRST_BAR` (`BLOCKED_PARTIAL_FIRST_BAR_UNOBSERVED` without explicit ticks) |
| **`markGrid` pushed `funding = 0` & old portfolio used half-RT fee** | `R6.simulateExactLongR6(...).mtmMarks[3] === 0`; `simulateLongPortfolio1x` deducted `0.5 × RT fee` and skipped accrued funding & exit fee from MTM kill | Self-contained `simulatePortfolioR6b` + `mtmMarks`: carries **real** accrued fixed-qty funding (`accruedConservativeAsOf`), **actual** entry fee (`qty*entryPx*entryFeeFrac`), and **estimated mark exit fee** (`qty*markPx*exitFeeFrac`). Hand-computed check: `-13.0%` price + `-$19` funding + `-$2` entry fee + `-$1.74` exit fee = **`$847.26 <= $850` (`15.27%` DD, `MTM_INIT_15` fires, `accountingErrUsd < 1e-9`)** |
| **Intrabar TP settlement ambiguity & partial-first-bar SL/TP** | R6 only flagged `isIntrabarStop`, omitting `isIntrabarTp` and off-grid partial first bars | Passes `isIntrabarStop \|\| isIntrabarTp` into `verifyExactFixedQtyFundingR6b` (`±15s` + full bar window), stresses both include & exclude, picks conservative bound; blocks unobserved partial first bars |
| **Interval-switch gap loophole (`1h → 8h`), dup conflicts & rate domain** | `Math.max(prevIv, curIv)` hid missing `1h` settlements during `1h → 8h` switch; no minute-bucket duplicate conflict check or `|rate| <= 10%` domain guard | Enforces **active interval `lastIv`** on every step + entry/exit, counts `intervalSwitches`, quarantines conflicts (`BLOCKED_FUNDING_DUPLICATE_CONFLICT`), rejects `|rate| > 0.10` / non-finite marks |
| **12h signal reset while 48h position still open** | `createEpisodeStateMachine` returned `IDLE` after `12h + 4` inactive bars regardless of open trade | Decoupled `SignalEpisodeState` from `AuthoritativePositionState` (`isPositionOpenFn(sym, readyTs)`): emits `SIGNAL_EPISODE_FIRED_BUT_BLOCKED_OPEN_POS`, `tradeAllowed: false` |
| **Accumulator stale carryover, dup/gap/out-of-order & unbounded state** | Missing book left `evScore > 0` unchanged; no contiguous `15m` clock check; unbounded `events` array | `createHardenedAccumAndEpisodeController`: enforces strict `decisionCloseTsMs === prev + M15` (rejects dupes/out-of-order), **hard-resets `evScore = 0`, `prevTakerImb = null`, `inactiveStreak = 0`** on gap / missing / stale / wrong-venue / incomplete `<14/15` book, checks per-field causal receipts, bounds ring buffer to `64` |

---

## 3. Queued `2×2` Factorial Protocol & Next Distinct Alternative
- **`2×2` Design ([PREREG_LONG_LAB_R6B_AUTOPSY.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/PREREG_LONG_LAB_R6B_AUTOPSY.json)):** `Y00` (orig sig + orig trig), `Y10` (`M_ACCUM` freq-matched sig + orig trig), `Y01` (orig sig + causal first-episode post-receipt trig), `Y11` (both). `evaluateFactorial2x2R6b` separates Signal Effect (`Y10 - Y00`), Timing Effect (`Y01 - Y00`), Interaction (`Y11 - Y10 - Y01 + Y00`), paired lead minutes, and independent event prediction (`AUC`/`Brier`) from net P&L.
- **Independent stress matrix wired:** sign-flip (`SHORT` funding tested), missing data, dup/conflict, stale/timestamp shift, low liquidity (`availBase < qty`, partial bands), `ex-best-5%` / `ex-top-10`, `2×` costs, permanent `15%` synced MTM kill.
- **If `M_ACCUM` fails fresh test:** No threshold sweeps — pivot to genuinely distinct **`M_CROSS_VENUE_SPOT_PERP_LIQ_EXHAUSTION_V1`** (design-only; requires real liquidation feed + unblended spot `aggTrades` + synced perp book bands).

---

## 4. Verification & Files Created
- **Tests:** [test_long_r6b_autopsy.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/test_long_r6b_autopsy.mjs) → **`6/6 PASS`** (`peak RSS = 45.9 MB`, `16.4 MB` footprint, `0.09s`, `--max-old-space-size=64`).
- **Hashes:** **`12/12` matched (`mismatches = 0`)** ([protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/protected_hashes_before.json), [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/protected_hashes_after.json)).
- **Files:** [engine_r6b.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/engine_r6b.mjs) · [target_262m_feasibility.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/target_262m_feasibility.json) · [PREREG_LONG_LAB_R6B_AUTOPSY.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/PREREG_LONG_LAB_R6B_AUTOPSY.md) · [PREREG_LONG_LAB_R6B_AUTOPSY.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/PREREG_LONG_LAB_R6B_AUTOPSY.json) · [LONG_TRIGGER_LAB_R6B_AUTOPSY_REPORT.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6b_autopsy/LONG_TRIGGER_LAB_R6B_AUTOPSY_REPORT.md).

### Next Real-Test Queue (Blocked Until Owner Approval + Fresh Collector + Host Clear)
1. Owner approves `long_r5_forward_tape_v1` collector extended with exact settlement `markPrice`, `fundingIntervalHours`, executable top-of-book `availBase` + `venue` + `quoteTsMs` + `receiptWallMs`, and observed `partialFirstBarTicks`.
2. Verify 24h equivalence (`>= 99%` complete `±1%` bands, `0` conflicts, `<= 15s` latency), lock `activationCutoffMs`, collect untouched fresh episodes (`>= 150` across `>= 40` non-equity coins), then run the frozen `2×2` factorial + stress matrix once via `engine_r6b.mjs`.
