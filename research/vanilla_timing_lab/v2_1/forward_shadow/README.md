# `v2.1` Audited Read-Only Forward Shadow Collector (`STRONG_LONG`)

Supersedes frozen `v2/forward_shadow/` (stopped at `11:00Z`, `0` signals, `0` trades).

## Audit Fixes Verified (`8/8` fixtures in `test_collector_v2_1.mjs`)
1. **Wall-time executable entry (`F1`):** `execTs = Math.ceil(observedWallTs / 60_000) * 60_000` (e.g., `11:00:43.225Z` → `11:01:00.000Z`, never retroactively fills past `1m` open).
2. **Contiguous paginated `1m` updater (`F2a/F2b`):** `limit=90`, multi-page backlog, deduped, strictly rejects missing minutes (`CENSORED_GAP`) and `>12h` restart downtime (`CENSORED_DOWNTIME_GAP`).
3. **Reconciled paginated funding (`F3`):** Uses `/fapi/v1/fundingInfo` real intervals (`1/2/4/8h`), per-event provenance (`EXCHANGE_FUNDING_MARK` / `MARK_PRICE_1M_OPEN` / `MISSING_MARK`), never substitutes `entryFillPx`, never erases outcomes on missing funding (`netPctKnownFunding` vs `netPctVerifiedComplete`).
4. **Honest controls & strict missingness (`F4`):** `CTRL_A15_HIST_PROXY` explicitly labeled as historical proxy; `CTRL_A15_OBS_BINANCE` uses observed Binance `topLongShortPositionRatio` + `globalLongShortAccountRatio` + real perp taker CVD and fails closed on missing metrics (spot CVD unavailable on fapi → flagged). Complete breadth fail-closed (`>= 95%` eligible `qv24 >= $5M` fetched). `CHAL_2..4` fail closed if OI missing.
5. **Finite `$1,000` MTM portfolio books + crash safety (`F5a/F5b`):** 8 shared-observation books (`5%` slot × `20` max conc `1.0×` gross for all 6 arms + `2%`/`3%` risk scales for `CHAL_2`), fixed qty, no averaging, permanent unreset `15%` DD kill, state-first idempotent outbox flush, single-instance PID lock (`collector.pid`), and shared IP weight guard (`/fapi/v1/time` pre-check, sleep `>= 1500`, abort cycle without mutating state `>= 1900`).

## Hard Safety
- Writes ONLY inside `research/vanilla_timing_lab/v2_1/forward_shadow/`.
- Zero API keys, zero orders, zero public ports, zero production edits.
- Promotion gate: **`>= 100` closed forward trades per viable arm** with verified funding & regime coverage.
