# Long Trigger Lab R6 — Causal Episode Machine & Exact Financing Audit (`QUEUED`)

> **Status: `QUEUED_FRESH_EVIDENCE_ONLY_INACTIVE`.** Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r6_episode/` (**`~76 KB` total**). Pilot PID `55030` untouched & unread; zero backtests, cache scans, network calls, new collection, or Git/live changes. **`15/15` protected SHA-256 hashes unchanged (`mismatches = 0`)**. **`8/8` synthetic asymmetric fixture tests PASS** (`peak RSS = 46.6 MB`, footprint `16.6 MB`, `0.23s`, `--max-old-space-size=64`).
>
> **Note:** All test outputs are **synthetic fixtures strictly for code verification — NOT research results.**

---

## 1. Independent Source Audit of Inherited R3 / R4 / R5 Defects

| # | Defect | Exact Source Location | Root Cause | R6 Fix (`episode_r6.mjs`) |
|---|---|---|---|---|
| **F1** | **Entry-notional funding proxy** | `long_trigger_lab_r3/lib_long_lab_r3.mjs:158` (re-exported by R4), `long_trigger_lab_r5_forward/forward_evaluator.mjs:198,241` | Used `fundPct = -sum(rate) * 100`, ignoring `settlementMarkPx / entryPx`. On a `+50%` rally, understates funding cash by `33.3%` (`-$0.50` vs `-$0.75` on `0.5` qty @ `$150`, `1%` rate). | Exact `cashUsd = -qty * settlementMarkPx * fundingRate`. Missing exact mark (rate-only cache) → **`BLOCKED_MISSING_SETTLEMENT_MARK`** (zero substitution!). |
| **F2** | **Fixed entry-notional RT fee** | `long_trigger_lab_r3/lib_long_lab_r3.mjs:291`, `long_trigger_lab_r4/lib_long_lab_r4.mjs:119`, `long_trigger_lab_r5_forward/forward_evaluator.mjs:245` | Charged fixed `entryNotional * rtFeePct`. At `20 bps/side`, `+50%` winner pays `$0.25` actual vs `$0.20` proxy (`+$0.05` understatement); `-15%` SL pays `$0.185` vs `$0.20`. | `computeActualFillFees`: `qty * entryPx * entryFeeFrac + qty * exitPx * exitFeeFrac`. |
| **F3** | **Intra-bar stop vs settlement & `±15s` jitter** | `long_trigger_lab_r3/lib_long_lab_r3.mjs:260-275`, `long_trigger_lab_r5_forward/forward_evaluator.mjs:225-238` | SL exits set `exitTs = mts + M1` and break before funding loop, while verifier sums `<= exitTs` — silently assuming settlement beat the stop. Binance settles `±15s` around nominal `HH:00:00`. | Flags `AMBIGUOUS_STOP_AT_SETTLEMENT` & `±15s` boundaries; computes **both** `include` and `exclude` bounds, reports **conservative (worse)** primary PnL. |
| **F4** | **Dynamic `1h/2h/4h/8h` interval gaps** | `long_trigger_lab_r3/lib_long_lab_r3.mjs:131`, `long_trigger_lab_r5_forward/forward_evaluator.mjs:188` | R3 hardcoded `maxGapMs = 10h` (misses `1h/2h/4h` gaps). R5 kept `defaultMaxGapMs = 10h` on entry/first/exit boundaries and didn't validate `1/2/4/8h` transitions. | Enforces active interval `max(iv*1h+5m, iv*1h*1.05)` on entry, internal, switch, and exit boundaries; unknown interval → `BLOCKED_UNKNOWN_INTERVAL`. |
| **F5** | **R4 H1 future filter before cooldown** | **`long_trigger_lab_r4/run_long_lab_r4.mjs:539-545`** | `if (br.status !== 'OK' \|\| e2B.status !== 'EXECUTED' \|\| e1B.status !== 'EXECUTED') { audit.h1Censored++; continue; }` executes **before** `cdH1 = execTs;`. Future censoring bypasses the `12h` cooldown (re-fires `15m` later), alters `trainTop10Cut`/denominator, and couples `24h E2` eligibility to `48h E1` gaps. | Prepared spec only ([R4_H1_PARITY_REPLAY_SPEC.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/R4_H1_PARITY_REPLAY_SPEC.json)) + `selectCandidatesCausalBeforeCensor` locking `cdH1` before any future outcome inspection (**NO backtest run!**). |

---

## 2. Causal Episode-State Machine & Distinct Hypothesis

- **Episode-State Machine (`createEpisodeStateMachine`):** `IDLE → ACTIVE_FIRST` (single tradeable entry) `→ ACTIVE_CONT` (repeated qualifying bars emit **`CONTINUATION_TELEMETRY_ONLY`**, zero duplicate trade, zero averaging, zero extra leverage) `→ IDLE` **only** after observed causal reset: **`>= 4` consecutive valid closed `15m` bars (`1h`)** strictly inactive (**missing data resets the streak to `0`!**) **AND** `>= 12h` elapsed since `ACTIVE_FIRST`. Eliminates R4 H3's `183/508` (`36.02%`) same-symbol overlapping-refire illusion honestly.
- **Frozen `H3` precursor (`evalFrozenH3Precursor`):** Exact R4 `H3 E1` criteria unchanged (zero retuning), fed into the episode-state machine.
- **Single distinct earlier transition hypothesis (`M_ACCUM_TRANSITION_V1`):**
  - *Redundancy check:* Distinct from `C1_SL_SCORE72_EARLY` (`spotCvd>=10`, `trigStruct`, `longScore>=72`), `C2_HOLD_PRE_BOS_68` (`UPTREND`, `aboveVwap`, `perpCvd>=5`, `longScore>=68`), and `R4 H3` (binary `12/15` count + static `takerImb<=-5%`).
  - *Frozen equations:* Inside coil (`qv24 >= $5M`, `|ret15m| <= 1.2%`, `|ret1h| <= 2.5%`; missing book/OI blocks without forward-fill), `E_t = clamp(0.75 * E_{t-1} + 0.40 * bidPersist_t + 0.35 * demandShift_t + 0.25 * oiBuild_t, 0, 3.0)`. Fires first crossing at `E_t >= 1.50 && demandShift_t > 0` (impossible in 1 bar: max delta = `+1.00`); resets at `4` valid bars with `E_t < 0.50` (+ `12h`).
- **Actionable entry & lead vs Vanilla:** `resolveExecutableEntry` enforces `execTs >= max(decisionCloseTsMs, maxFieldReceiptWallMs)` (either next `1m` open OR observed ask quote strictly after receipt and before next open — never earlier open fill!). `computeActionableLeadMin = (vanillaExecTs - candidateExecTs) / 60000`.
- **Targets explicitly `UNPROVEN`:**
  - `$1,000 → $2,000` in **30 days**: **`UNPROVEN`** (`+100%`/mo; no tested edge remotely approaches this).
  - `$1,000 → $2,000` in **18 months compounded**: **`UNPROVEN`** (`+3.93%`/mo geometric; still requires fresh net edge after `2×` costs, `ex-winners`, zero `15%` kill, and Bonferroni CI across `513` Long / `617` Global trials).

---

## 3. Verification & Artifacts
- **Synthetic fixture tests:** [test_long_r6_episode.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/test_long_r6_episode.mjs) → **`8/8 PASS`** (`peak RSS = 46.6 MB`, `0.23s`, `--max-old-space-size=64`).
- **Core module:** [episode_r6.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/episode_r6.mjs)
- **Preregistration:** [PREREG_LONG_LAB_R6_EPISODE.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/PREREG_LONG_LAB_R6_EPISODE.md) · [PREREG_LONG_LAB_R6_EPISODE.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/PREREG_LONG_LAB_R6_EPISODE.json)
- **Prepared-only parity spec:** [R4_H1_PARITY_REPLAY_SPEC.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/R4_H1_PARITY_REPLAY_SPEC.json)
- **Protected hashes:** [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/protected_hashes_before.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r6_episode/protected_hashes_after.json) (`15/15` matched)

### Queued Next Step (DO NOT START Until Fresh Evidence + Owner Approval + Mac Safe)
1. After `long_r5_forward_tape_v1` (with exact settlement `markPrice` + `fundingIntervalHours` + `±1%` book bands + per-field receipt timestamps) is owner-approved and collects fresh data (`>= 150` independent episodes, `>= 40` non-equity coins), evaluate frozen `H3_FIRST_ENTRY_EPISODE`, `M_ACCUM_TRANSITION_V1`, and Vanilla matched episodes with `episode_r6.mjs`.
2. Separately, only when pilot is idle / Mac headroom verified and owner approves, run the prepared `R4_H1_PARITY_REPLAY_SPEC.json` same-fill parity diff (flagging rate-only missing `settlementMarkPx`).
