# Short Lab R6B — Independent Dot/Gemini Accounting Audit & Funding-Clock Experiment Prep

> **Status:** `AUDIT_AND_PREP_ONLY_NO_HEAVY_RUN_NO_LIVE_PROMOTION` · **Pilot & Parity Replay: `BLOCKED`** (host free swap `567.56 MiB < 1.0 GiB`).
>
> Strictly additive under `research/vanilla_timing_lab/short_lab_r6b_accounting/`. **`44/44` protected SHA-256 hashes unchanged** (incl. Dot's `dot_funding_clock_lab/`, frozen `short_lab_r6/`, `Short R1–R5B`, `Long R1–R4`, `src/`, `docs/`, `v4_3`). **ZERO** heavy runs, network calls, downloads, live trades, API keys, Git operations, or post-`2026-12-29T12:28:00Z` (`08:28 AST`) pilot outcome reads.
>
> **Data/Target Label:** **`TARGET_UNMET_AND_BLOCKED_PENDING_FRESH_EVIDENCE`**.

---

## 1. Plain-English Summary of Independent Audit Findings

### A. Fixed-Quantity Linear Perp Funding Cashflow Bug (`PROVEN` in Source)
- **Root cause:** Frozen `short_lab_r6/lib_short_lab_r6.mjs:91–125` (`verifyAndSumFundingShort`) returns `fundPct = sumRate * 100`, line `338` (`closePos`) computes `fndUsd = entryNotional * sum(rate)`, and `evalMtmAt` accrues `cumFundRate * 100` on `p.notional`. The identical approximation was inherited from frozen `long_trigger_lab_r3/lib_long_lab_r3.mjs:133–166`.
- **Exchange semantics (Binance USD-M linear perpetuals, verified from documented formula; zero network calls):**
  - True cashflow at settlement `k` for fixed quantity `qty = entryNotional / entryPx` is `sideSign * qty * settlementMark_k * rate_k` (`SHORT: +1`, `LONG: -1`).
  - Both directions can differ: for `SHORT qty=1, entry=100, rate=-1%`, settlement mark `80` yields **`-$0.80`** (R6 `-$1.00` **overstates** cost by `$0.20`), while mark `120` yields **`-$1.20`** (R6 `-$1.00` **understates** cost by `$0.20`).
  - **Why this matters for R6 `H3`:** In Dec 2026, `M3A_H1FREQ_DIRNET` shorts paid `-5.056%` entry-notional funding on coins that dropped sharply (`+8.716%` directional), so lower settlement marks likely *reduced* realized funding drag on winners — whereas on squeezed stops (mark rising into negative funding), R6 *understated* funding drag. Exact net delta across R6 is **unquantified** until the queued parity replay runs under healthy host headroom.
- **Hard limitation:** Local rate files (`mega_7y/funding` and `hires_s3/_funding_monthly`) store 2-tuples **`[tsMs, rate]` only** — **zero exact exchange settlement `markPrice`** exists in cache. Therefore `hires_s3.mark1m` open at the rounded settlement minute is strictly **`MARK_1M_OPEN_DIAG_PROXY`**, never exact settlement cashflow.

### B. Explicit Entry vs Exit Fee Basis (`PROVEN` in Source)
- **Root cause:** `lib_short_lab_r6.mjs:262–264, 339` uses `entryNotional * rtFeePct / 100` instead of `entryNotional * entryFeeRate + qty * exitPx * exitFeeRate`.
- **Exact divergence (`$50` short, `0.20%/side`):**
  - `-16%` TP (`exitPx = 84`): **`$0.1840`** vs legacy `$0.2000` (`-$0.0160`).
  - `+15%` SL + `2%` overshoot (`exitPx = 117.3`): **`$0.2173`** vs legacy `$0.2000` (`+$0.0173`).
  - Sept 1 raw: `ETHUSDT` **`$0.198011`** vs `$0.200000` (`-$0.001989`); `AXSUSDT` **`$0.201203`** vs `$0.200000` (`+$0.001203`).

### C. Stop-vs-Funding Boundary Ordering & Dynamic Cadence Gaps (`PROVEN` Extra Catches!)
1. **Intrabar `SL`/`TP` before settlement boundary (`lib_short_lab_r6.mjs:211, 229, 108`):**
   - An intrabar `SL` during `[07:59:00, 07:59:59]` sets `exitTs = mts + M1 = 08:00:00`, and `verifyAndSumFundingShort` tests **`list[i][0] <= exitTs`** — **erroneously including the `08:00:00` settlement** after the stop already executed! Same bug affects intrabar `TP` (and frozen Long R3/R4).
   - Gap opens (`SL_GAP`/`TP_GAP`) exactly at `08:00:00` are ambiguous boundary ties.
   - **Fix in [lib_r6b_parity.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/lib_r6b_parity.mjs):** intrabar `SL`/`TP` use `includeExitBoundary = false` (`< exitTs`); any exact tie flags `exitBoundaryTie = true` and also computes `altTieFundUsd` (`INCLUDE_TIE`).
2. **Cadence gaps masked by `maxGapMs = 10h` (`lib_short_lab_r6.mjs:91, 110`):**
   - `10h` catches a missed `8h` settlement, **but silently allows** 1 missed `4h` (`8h <= 10h`), 1–3 missed `2h`, or 1–9 missed `1h` settlements (and `hires_s3` contains active `1h`/`2h`/`4h` coins: `BTW, EPIC, LAB, SLX`, plus 12 `4h` coins).
   - **Fix in `lib_r6b_parity.mjs`:** `inferCausalCadenceMs` flags `FUNDING_CADENCE_GAP` if `dt > 1.25 × trailingCadenceMs` (logging clean shifts to standard UTC `2h/4h/8h` boundaries explicitly).
3. **Conflict handling in `mergeFundingVaults` (`lib_long_lab_r3.mjs:100–103`):**
   - Increments `conflicts++` while silently keeping first-seen rate. Although `conflicts = 0` on `hires_s3`, `mergeFundingFailClosed` now marks conflicting buckets `conflicted = true` and blocks affected trades (`FUNDING_CONFLICT_AT_SETTLEMENT`).

### D. `H3` Future Availability Bias (`PROVEN` Mechanism, `UNQUANTIFIED` Impact)
- **Exact trace (`run_short_lab_r6.mjs:698–703`):**
  - `if (br.status !== 'OK' || e1B.status !== 'EXECUTED' || e2B.status !== 'EXECUTED') { audit.h3Censored++; continue; }` drops `1,882` candidates **before** advancing `cdH3 = execTs` and **before** slicing `te` test folds (and `poolE1`/`poolE2` at line `578` similarly filters on joint execution availability).
  - **Training vs Test distinction:** Censoring missing targets inside **`TRAIN`** fit is valid; excluding future-censored candidates **before `TEST` ranking** induces availability bias near `1m` gaps, `11-30` funding truncation tails, and `12-24..25` cutoff edges.
  - **Honest statement:** This is **not** claimed as a proven return leak — actual impact on `H3` returns/ranks is **`UNQUANTIFIED_PENDING_QUEUED_PARITY`**. [run_r6b_parity_queued.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/run_r6b_parity_queued.mjs) fixes this cleanly by advancing `cdH3AsOf` strictly on as-of features, keeping all as-of candidates in `te`, and censoring outcomes post-selection.

---

## 2. Independent Verification of Sept 1 Raw ETH/AXS Sample (vs Dot's `ACCOUNTING_SAMPLE.json`)

All **6 source file SHA-256 hashes matched Dot's `ACCOUNTING_SAMPLE.json` verbatim (`srcHashOk = true`)**, and `EXACT_SETTLEMENT_MARK` correctly returned **`MISSING_EXACT_SETTLEMENT_MARK`** (because cached funding rows are 2-tuples `[tsMs, rate]`). Using `MARK_1M_OPEN_DIAG_PROXY` only:

| Symbol (`2026-09-01`, `\$50` Short) | Entry Open / Qty (`n` Settles) | Legacy Entry-Notional Fund | `mark1m` Open Proxy Fund | Δ vs Dot Sample | Explicit Entry+Exit Fee vs `\$0.200` Legacy |
| --- | --- | ---: | ---: | ---: | ---: |
| `ETHUSDT` (`8h`) | `2466.52` / `0.02027148` (`3`) | `\$0.0048805` | `\$0.0048839847` | `8.67e-19` | `\$0.198011` (`-\$0.001989`) |
| `AXSUSDT` (`4h`) | `0.8977` / `55.69789462` (`6`) | `\$0.0150000` | `\$0.0153369913` | `1.73e-18` | `\$0.201203` (`+\$0.001203`) |

*Confirmed `+5 ms` raw API jitter in `hires_s3/_funding_monthly/ETHUSDT-2026-09.json` (`1788220800005` vs `1788249600000`).*

---

## 3. Code Review & Suggested Corrections for Dot's `dot_funding_clock_lab` (Dot Files Untouched!)

Dot's `funding_clock.mjs` is clean, pure, and **`11/11` fixtures pass** read-only. Suggested hardenings (implemented as reference `fundingClockDecisionV2` inside `lib_r6b_parity.mjs`):
1. **Explicit `side` guard:** `fundingClockDecision` hardcodes `side: 'SHORT'` internally — add explicit `side` validation so it cannot be silently misused for `LONG`.
2. **Domain / unit guards:** Reject `announcedAtMs > nextFundingMs`, `Math.abs(fundingRateLower) > 0.25`, `feeRate > 0.05` (catches accidental `%` or `bps` inputs), and split `remaining <= 0` into `SETTLEMENT_ALREADY_PASSED` rather than `INSUFFICIENT_EXECUTION_MARGIN`.
3. **Worst-case slippage asymmetry & BBO depth:** Split point `immediateSlipUsd` / `expectedSlipUsd` into upper bounds (`immediateSlipUpperUsd`, `expectedHoldSlipUpperUsd`), allow separate `feeRateNow` vs `feeRateHold` (`2×` stress), and check `topAskSizeQty >= qty` before assuming full fill at `exitAsk`.
4. **Clock-skew, provenance & no-reentry:** Require `markSourceMode === 'EXACT_LIVE_MARK_AND_QUOTES'`, `|ntpOffsetMs| <= 250`, and `episodeId` / `alreadyExitedEpisode` state so an exited position cannot reenter on the same episode.
5. **Polling jitter race in Dot `PREREG.json`:** `decisionCadenceSeconds: 60` equals `maxAgeSeconds: 60` — recommend polling `<= 15s` so minor scheduling jitter doesn't randomly flip fresh inputs to `STALE`.

---

## 4. Target Reality Check & Queued Execution Policy
- **`\$1,000 → \$2,000` in one 30-day month (`+100%`), sustained 18 consecutive months compounded without reset = `\$1,000 × 2^18 = \$262,144,000` (`\$262.1M`).**
- Current `hires_s3` depth (e.g., `AXSUSDT ±0.2% ≈ \$52.3k`, `±1% ≈ \$332.1k`) breaks fixed-bps impact assumptions well before month 12 (`\$4.1M` equity / `\$204.8k` per `5%` slot). Across `638` prior global trials, **zero** strategies show positive sustainable edge — status remains **`BLOCKED`**.
- **Do NOT launch `run_r6b_parity_queued.mjs` or the pilot right now:** current host swap free is **`567.56 MiB` (`0.55 GiB < 1.0 GiB` guard!)**, mem free `30%`, disk free `37 GiB`, `3040:200 / 3043:200`. Script refuses execution without `--headroom-verified` AND enforces live `disk >= 10 GiB`, `swap >= 1,024 MiB`, `rss <= 740 MB`, `heap <= 490 MB`.

---

## 5. Verification, Tests & Artifact Hashes
- `nice -n 15 node --max-old-space-size=64 test_short_lab_r6b.mjs`: **`9/9 PASS`** (`rss = 63 MB`, `heap = 14 MB`).
- `run_r6b_parity_queued.mjs`: `node --check` OK; refuses execution without `--headroom-verified` (confirmed).
- Dot `test_funding_clock.mjs` (read-only): **`11/11 PASS`**.
- Protected SHA-256 baseline (`protected_hashes_before.json`): **`44/44 OK`, `0` mismatches**.
- Files created solely in `research/vanilla_timing_lab/short_lab_r6b_accounting/`:
  - [lib_r6b_parity.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/lib_r6b_parity.mjs)
  - [run_r6b_parity_queued.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/run_r6b_parity_queued.mjs) *(queued only, NOT launched)*
  - [test_short_lab_r6b.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/test_short_lab_r6b.mjs)
  - [PREREG_FUNDING_CLOCK_V1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/PREREG_FUNDING_CLOCK_V1.json)
  - [PREREG_FUNDING_CLOCK_V1.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/PREREG_FUNDING_CLOCK_V1.md)
  - [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/protected_hashes_before.json)
  - [SHORT_LAB_R6B_AUDIT_AND_PREP_REPORT.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/short_lab_r6b_accounting/SHORT_LAB_R6B_AUDIT_AND_PREP_REPORT.md)
