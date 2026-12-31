# PREREG — Long R6B Autopsy & 2×2 Factorial Protocol (`QUEUED`)

- **Reconciled Global Trial Ledger:** Confirmed **`638`** prior global trials before R6B (`short_lab_r6/PREREG_SHORT_LAB_R6.json:25`, zero double-count of shared `247` Round-3 baseline). Adding `6` queued Long R5/R6 arms + `4` R6B factorial cells = **`648`** conservative global trials (`517` Long).
- **Target Correction:** `$1,000 → $2,000` **every 30 days for 18 consecutive months compounding without reset** = **`$262,144,000`** (`262,144×`, `+2.3374%` geometric/day, `+4.626%` net/trade at `300` trades/30d on `5%` slots, **`$13.11M`/slot** in Month 18) — **`UNPROVEN_AND_CAPACITY_IMPOSSIBLE_LATE_MONTHS`**.
- **2×2 Factorial (Signal Quality × Trigger Timing):**
  - `Y00`: Original signal + original trigger
  - `Y10`: New `M_ACCUM` continuous evidence score (frequency-matched) + original trigger *(Signal effect = `Y10 - Y00`)*
  - `Y01`: Original signal + new causal first-episode post-receipt timing *(Timing effect = `Y01 - Y00`)*
  - `Y11`: Both *(Interaction = `Y11 - Y10 - Y01 + Y00`)*
- **Independent Stress Matrix:** sign flip (SHORT funding), missingness, duplicate/conflict, stale/timestamp shift, low liquidity (`availBase < qty`, partial band), top-winner removal (`ex-best-5%`, `ex-top-10`), `2×` costs, permanent `15%` synced MTM kill **with exact accrued funding + entry fee + mark exit fee**.
- **If `M_ACCUM` fails fresh test:** No threshold sweeps — pivot to genuinely distinct `M_CROSS_VENUE_SPOT_PERP_LIQ_EXHAUSTION_V1` (design-only).
- **Status:** Queued until owner approves fresh collector (`long_r5_forward_tape_v1` + exact settlement mark + executable top-of-book size/venue/receipt timestamps) and host is clear.
