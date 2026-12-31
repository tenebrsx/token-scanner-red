# `v4` Pre-Registration Lock — Prospective `v2.2` Forward Comparison

- **Locked before inspecting live `v2.2` outcomes** (`2026-12-29T12:08:00Z` / `08:08 AST`).
- **Prospective start boundary:** `2026-12-29T12:02:00.000Z` (`1798545720000`, `v3_5` deployment by Dot on `PID 12883`). Any earlier cycle is excluded; all prior `v1` tape remains development diagnostics only.
- **Frozen hashes:** see [PREREG_LOCK_v4.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/v4/PREREG_LOCK_v4.json).
- **Arms (zero tuning, zero new indicators):**
  - **Primary `STRONG_LONG`:** `CTRL_LIVE_VANILLA_SL` (exact recorded `liveEval.stateCode === 'STRONG_LONG'`) vs frozen `C1_SL_SCORE72_EARLY` vs frozen `C2_HOLD_PRE_BOS_68`.
  - **Separate `STRONG_SHORT` diagnostic (isolated section, never mixed with LONG):** `CTRL_LIVE_VANILLA_SS` vs frozen `S1_SS_SCORE72_EARLY`.
- **Fail-closed missingness:** `v2.2` preserves `null`s; every numeric challenger condition requires `Number.isFinite(...)` (missing `spotCvdSlope`, `perpCvdSlope`, `fundingRate`, `oiChangePct`, or `longScore`/`shortScore` fails closed instead of coercing `null` to `0`).
- **Strict separation of layers:**
  1. **Signal timing & recall:** bijective 1-to-1 matching on same `(venue, symbol)` within `[ctrl.sigTs - 4h, ctrl.sigTs + 15s]`; never reuses a control episode; reports `both`, `ctrlOnly`, `chalOnly`, `leadSec`/`leadMin`, `recall`, `precision`.
  2. **Tradable outcomes (equal risk `$10` = `1R` = `1%` of `$1,000`, `maxNotional = $1,000`, `0.40%` RT primary + `0.12%` RT secondary):** strictly next observed same-venue quote (`<= 60s`), staleness check (`observedWallMs - lastCandleOpenTs <= 20m`), adverse gap-through / market stop fill, same-bar stop-first, permanent `>15m` gap censor, explicit `MISSING_SAME_VENUE_FOLLOWUP` (never proxied to another venue!).
- **Verdict gate:** `INSUFFICIENT_SAMPLE` until **at least `100` cleanly closed trades per arm** with meaningful regime coverage.
