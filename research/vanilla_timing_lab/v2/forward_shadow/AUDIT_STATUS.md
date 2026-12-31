# AUDIT STATUS — `v2` Forward Shadow Collector (SUPERSEDED BY `v2.1`)

- **Status:** STOPPED & FROZEN READ-ONLY on `2026-12-29T11:06Z` (PID `7973` stopped; live daemon `PID 15868` untouched).
- **Verified Activity Prior to Stop:** Exactly `2` closed-bar cycles (`2026-12-29T10:45:00Z`, `2026-12-29T11:00:00Z`), `0` signals emitted, `0` open positions, `0` closed trades.
- **Reason Superseded (Round 2B Audit Findings):**
  1. `execTs = targetCloseTs` filled retroactively on already-past `1m` open while `observedWallTs` was 19–41s later (fixed in `v2.1`: `ceil(obsWallTs / M1) * M1`).
  2. Live `1m` updater skipped missing bars / capped at `limit=60` without censoring gaps or restart downtime (fixed in `v2.1`: contiguous paginated `1m` verification + `CENSORED_GAP` / `DOWNTIME_GAP`).
  3. Funding provenance overwritten by last settlement, missing marks substituted entry price, empty response labeled `NO_SETTLE_IN_HOLD` without reconciling expected intervals, `limit=20` cap (fixed in `v2.1`: paginated deduped reconciliation + per-event provenance + mark-price verification).
  4. Control arm used synthetic `topRatio=1.0`, funding-heuristic retail, `spot=perp` CVD proxy, and `OI->0` fallback without labeling as proxy or enforcing `inScan18` (fixed in `v2.1`: labeled `CTRL_A15_HIST_PROXY`, plus separate observed same-venue Binance `topPosition`/`globalLongShort` metric fetch & explicit partial-breadth fail-closed).
  5. No finite `$1k` MTM portfolio books, no permanent `15%` DD kill, non-atomic append-before-state persistence, no PID lock (fixed in `v2.1`).
- **DO NOT restart this collector.** Use `../../v2_1/forward_shadow/forward_shadow_collector_v2_1.mjs`.
