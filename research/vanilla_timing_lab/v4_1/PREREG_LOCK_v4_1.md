# `v4_1` Pre-Registration Lock (Future Start After Review)

- **Status:** `LOCKED_PENDING_REVIEW_START` — new prospective start is **strictly in the future** (`2026-12-29T18:00:00.000Z` / `14:00 AST`, adjustable only *before* start upon Dot approval).
- **`v4/` preserved immutable:** all `08:02 AST → review` smoke logs in `research/vanilla_timing_lab/v4/` remain **`DIAGNOSTIC_ONLY`** (used `snapshot.price`, unverified funding).
- **Frozen arms (zero tuning, zero new indicators):** `CTRL_LIVE_VANILLA_SL` vs `C1_SL_SCORE72_EARLY` & `C2_HOLD_PRE_BOS_68`; isolated short diagnostic `CTRL_LIVE_VANILLA_SS` vs `S1_SS_SCORE72_EARLY`.
- **Executable fills only:** `BID_ASK_DEPTH_VWAP` (walking 20-level L2 book for exact target notional; fails closed on empty/crossed/insufficient depth) or explicit fallback `NEXT_FULL_1M_OPEN_SLIP` (`bar1mOpenTs >= ceil(sigTs/M1)*M1`, `5 bps` adverse slip). Never last price.
- **Verified path & funding:** contiguous closed `1m` bars strictly after entry (`bar1mOpenTs >= entryBarFloorTs`, no pre-entry intrabar wick, missing minute → permanent `CENSORED_GAP_MISSING_1M`), same-bar stop-first + gap-through, reconciled funding (`fixed remaining qty × settlement mark × rate`, unverified never mixed into verified net).
- **Equal portfolio constraints across all arms:** `$1,000` base, `$10` = `1R` (`1%`), `1x` gross cap (`$1,000`), max `10` concurrent, per-symbol gate, actual MTM DD (close & worst intrabar), **permanent unreset `15%` risk kill switch**.
- **Verdict gate:** `minClosedCleanPerArm = 100` (no claims from early sample).
- Exact SHA-256 hashes are recorded in [PREREG_LOCK_v4_1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4_1/PREREG_LOCK_v4_1.json).
