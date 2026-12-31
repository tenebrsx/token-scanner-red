# PREREG — Long Trigger Lab R6: Causal Episode Machine & Exact Financing (`QUEUED`)

> **Status: `QUEUED_FRESH_EVIDENCE_ONLY_INACTIVE`.** Pilot PID `55030` untouched and unread; zero replay, cache scans, network calls, collection, or live edits.

- **Inherited accounting fixes (audited from source):**
  1. Fixed-quantity funding: `-qty * settlementMarkPx * rate` (missing exact mark → `BLOCKED_MISSING_SETTLEMENT_MARK`; rate-only cache never substituted).
  2. Actual exit fee: `qty * entryPx * entryFeeRate + qty * exitPx * exitFeeRate` (not fixed entry-notional RT fee).
  3. Intra-bar SL vs settlement & `±15s` boundary ambiguity: stress **both** include and exclude, report conservative bound.
  4. Dynamic `1h/2h/4h/8h` settlement gaps: enforced on entry, internal, interval-switch, and exit boundaries (no hardcoded `10h` ceiling on `1h` coins!).
  5. `run_long_lab_r4.mjs:544-545` future-filter-before-cooldown bug: candidate-preservation helper prepared ONLY (locks `cdH1 = execTs` **before** checking future censoring; per-horizon censoring tracked separately; no backtest run!).
- **Causal episode-state machine (`IDLE -> ACTIVE_FIRST -> ACTIVE_CONT -> IDLE`):**
  - First qualifying event ONLY enters a trade (`ACTIVE_FIRST`); repeated qualifying bars emit `CONTINUATION_TELEMETRY` only (no fake duplicate trade / no averaging / no extra leverage).
  - Independent new episode requires **observed causal reset**: `>= 4` consecutive valid closed `15m` bars (`1h`) strictly inactive (missing bars break the reset streak!) **AND** `>= 12h` elapsed since `ACTIVE_FIRST`.
- **Single distinct earlier transition hypothesis (`M_ACCUM_TRANSITION_V1`, frozen before fresh data):**
  - Audited distinct vs `C1_SL_SCORE72_EARLY`, `C2_HOLD_PRE_BOS_68`, and `R4 H3`.
  - Inside coil (`qv24 >= $5M`, `|ret15m| <= 1.2%`, `|ret1h| <= 2.5%`): `E_t = clamp(0.75*E_{t-1} + 0.40*bidPersist_t + 0.35*demandShift_t + 0.25*oiBuild_t, 0, 3.0)`, fires once at `E_t >= 1.50 && demandShift_t > 0` (impossible in 1 bar); resets at `4` valid bars with `E_t < 0.50` (+ `12h`).
- **Cumulative trials:** `Long = 513`, `Global = 617`.
- **Targets explicitly UNPROVEN:** `$1,000 → $2,000` in **30d** (`+100%`/mo) and **18m compounded** (`+3.93%`/mo) are both **UNPROVEN**; promotion requires fresh admissible evidence only (`>= 150` episodes, `>= 40` non-equity coins, `2×` stress, `ex-winners`, `15%` kill, Bonferroni CI).
