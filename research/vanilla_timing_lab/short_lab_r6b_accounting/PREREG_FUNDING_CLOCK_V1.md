# Preregistration — Prospective Funding-Clock Decision Experiment (`V1`)

- **Status:** **`BLOCKED_PENDING_FRESH_EXACT_MARK_QUOTES_AND_RECEIPT_PROVENANCE`** (design only, ZERO execution, ZERO network/collectors launched).
- **Owner target (recorded transparently):** `$1,000 → $2,000` in **one 30-day month** (`+100%`), sustained across **18 consecutive months compounded without reset** (`$1,000 × 2^18 = $262,144,000`). **No strategy tested to date is close to this target**, and order-book depth (`AXSUSDT ±0.2% ≈ $52.3k`, `±1% ≈ $332.1k`) breaks fixed-bps impact assumptions well before month 12 (`$4.1M` equity).

## 1. Exact Hypothesis (1 Baseline vs 1 Fixed Policy — Zero Sweeps)
- **Baseline (`FC_BASE_FIXED_48H_SL15`):** Hold every frozen short entry to `48h` `TIME` or `+15%` `SL` at executable ask with explicit entry/exit fees, overshoot, and **exact** `sideSign * qty * settlementMark * rate`.
- **Single Fixed Policy (`FC_POLICY_PRE_SETTLE_EXIT_V1`):** Every `15s` (`maxAge = 60s`) inside `[nextFundingMs - 15m, nextFundingMs - 2m]`, compute the conservative USD lower-bound improvement from holding across the upcoming settlement using **only** already-announced rate/cadence + `localRecvWallMs` receipt time + audited NTP skew (`|offset| <= 250ms`) + executable BBO `exitAsk` (`askSizeQty >= qty`) + strictly past-only upper-bound continuation forecast `estimatedExitAskUpper`:
  - Exit at next observed executable ask after `localRecvWallMs` if `improvementLowerBoundUsd <= 0`.
  - **No reentry** until an independent new episode fires. **Zero post-settlement information** allowed.
- **Matched control:** Exact same entries with random pre-settlement exit timing (`200` draws) controlling for mere holding-time reduction.

## 2. Hard Gate Before Running Any Byte of This Experiment
Blocked until fresh forward capture provides: (1) exact exchange settlement `markPrice` stored with each rate event, (2) real executable BBO quotes & sizes, (3) `exchangeEventTsMs + localRecvWallMs` with verified NTP sync, and (4) timestamped pre-settlement announced funding rates. Missing fields → `BLOCKED` (retained in denominator, never `0`).

## 3. Splits, Risk, Costs & Multiplicity
- Chronological purged `TRAIN` (first 50%, min 3m) → **`48h` purge** → untouched fresh `VALIDATION` (`18` consecutive 30d months without reset; `6m` interim diagnostic only).
- `$1,000`, `5%` slot (`$50`), `20` max conc, `1.0x` gross, permanent `15%` synced `15m` adverse-HIGH MTM kill.
- Explicit entry & exit notional fees (`0.20%/side` base, `2×` stress `0.40%/side` + `4%` SL overshoot + `2×` slip bounds).
- All prior robustness rules (`ex-best 5%`, `ex-top 10` non-empty, direction vs carry separated, capacity vs live BBO depth).
- Multiplicity once executed: **`379 + 2 = 381` Short / `638 + 2 = 640` Global**.
