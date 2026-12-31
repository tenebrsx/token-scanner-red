# PREREG — Long Trigger Lab R5 Forward Evidence Protocol (`INACTIVE / BLOCKED`)

> **Status: `INACTIVE_BLOCKED_NO_APPROVED_COLLECTOR`.** No collector, scheduler, network poll, live writer, or trade is active. Zero post-`2026-12-29T12:28:00Z` pilot outcomes read.

- **Fixed evaluation window:** `6 months` (`182.5` days) starting strictly after explicit owner approval and collector activation (`activationCutoffMs >= 2026-12-29T12:28:00Z`).
- **Minimum fresh sample:** `>= 150` fresh independent episodes across `>= 40` non-equity Binance USD-M perp coins (`BTCUSDT` separate; `isExcludedLongSym` enforced).
- **Frozen arms (zero retuning, zero new untested variants):**
  1. `M3_BOOK_ABSORP_PERSIST_E1` (exact R4 `H3 E1` equations)
  2. `C3_NO_BOOK_PRICE_OI_ONLY_E1` (exact R4 `H3 E1` no-book control)
  3. `M2B_PRICE_OI_ABSORP_BREAK_E1` (exact R3 `M2B E1` equations)
  4. `CTRL_VANILLA_A4_MATCHED_E1` (external vanilla trigger matched on identical universe/window)
  5. `CTRL_EXACT_TS_LIQ_REG_RAND_E1` (exact `(15m bar, liq tier, BTC 4h regime)` admissible pool, 200 MC draws)
- **Execution & risk (locked):** `$1,000` start, `5%` (`$50`) fixed slot, max `20` concurrent, `1.0×` gross, fixed quantity, no averaging down, entry strictly at next actual `1m` open `>= ceil(max(decisionCloseTsMs, maxFieldReceiptWallMs) / 60000) * 60000`, gap/SL-first, `0.40%` RT + `2%` SL overshoot (`2×` = `0.80%` RT + `4%`), verified settlement funding tracked separately, permanent `15%` synchronized `15m` adverse-low MTM kill. Passive fills permanently `PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA`.
- **Rejection gates (fail-closed, zero approximate substitution):** rejects pre-cutoff, future-skewed (`eventTs > receiptWallMs + 2000`), late arrival, partial band coverage (`!band02Complete || !band1Complete || !bookSynced`), stale data, duplicate/conflicting rows, missing/mismatched units, unclosed bars, unverified funding settlements, and equity/excluded symbols.
- **Ambitious target vs mandatory gates:** `$2,000` (`2×`) ending equity in 6 months is an aspirational fixed-period target only (NOT fabricated or expected — requires `+1.096%` net/trade at the `1,825`-trade `E1` slot ceiling vs `+0.305%` R4 `H3` standalone). Mandatory gates require `>= 150` episodes / `>= 40` coins, positive directional & total net after `1×` and `2×` costs, `ex-best-5% > 0`, `ex-top-10 > $1,000` (`n >= 30`), Bonferroni-adjusted day-blocked CI `> 0` (`511` Long / `615` Global trials), `pDirBeatsMc >= 99%`, and zero `15%` kill.
