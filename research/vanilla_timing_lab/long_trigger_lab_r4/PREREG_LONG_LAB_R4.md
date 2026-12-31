# Strong Long Trigger Lab R4 — Preregistration (Frozen Before Outcomes)

- **Frozen at:** `2026-12-29T21:56:00Z` · **Cutoff:** `< 2026-12-29T12:28:00Z` (`08:28 AST`)
- **Label:** **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`** — zero network, zero post-`08:28 AST` pilot outcomes, zero live changes, no promotion.
- **Isolation:** Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r4/`. `26/26` protected SHA-256 baseline hashes captured in `protected_hashes_before.json`.
- **Cumulative Trial Ledger:** `482` prior Long/Round-3 (`247 + 81 + 90 + 38 + 26`) + `24` R4 = **`506` cumulative Long** (`+ 104` Short R1–R5 = **`610` global**). Bonferroni `z_adj` reported alongside UTC day-blocked 95% CI.

## Verified `hires_s3` Provenance & Book Limitation
- `26` symbol dirs (`4,649` coin-day JSONs, `2026-05-15 .. 2026-12-25`, `24` non-equity alts + `BTCUSDT` ref loaded from `18M` vaults + `30d` `hires_s3`).
- **`book1m` tuple verified directly on `SOLUSDT/2026-12-01.json`:** `[mTs, bid02Usd, ask02Usd, bid1Usd, ask1Usd, bid5Usd, ask5Usd, obi02, obi1, obi2, obi5]` (`b[7]=obi02`, `b[8]=obi1`, `b[9]=obi2`, `b[10]=obi5`). These are **last-30s cumulative `%`-band snapshots aggregated by minute** — strictly available **after minute close (`t - 1m`)**, **NOT** resting L2 quotes, order queue, or trades.
- **Funding:** Merged `mega_7y/funding` + `hires_s3/_funding_monthly` + 4 vault `funding/` dirs using **minute-bucket ms-jitter dedupe** (`0` conflicts required; missing = `BLOCKED_UNVERIFIED_FUNDING`).

## Three Bounded Orthogonal Hypotheses
1. **`H1_COST_ADJ_NET_EXPECTANCY`:** Train-only robust Huber-Ridge regression (`top k=6/11`, `λ = 25`, `δ = 4%`, `lr = 0.05`, `300` steps) targeting **realized `dirNetPct` (`M1A`)** and **total `netPct` (`M1B`)** across 2 purged expanding folds (`F1: May 15–Aug 15 → Aug 18–Oct 15`, `F2: May 15–Oct 15 → Oct 18–Dec 25`, `48h` purge). Frozen top-`10%` frequency compared against `C1_BARRIER_LOGREG_REF`, `C1_COST_ADJ_SIMPLE`, `C1_PLAIN_MOMENTUM`, `C1_EXACT_TS_LIQ_REG_RAND`, and unchanged `C1_LEGACY_A4_REF`.
2. **`H2_DEPTH_VOL_EXEC_CHOICE`:** Causal prev-minute `book1m` (`t - 1m`) execution choice on frozen signals (`C1_PLAIN_MOMENTUM` & `C1_LEGACY_A4_REF`), separating `±0.2%` band impact upper/lower bounds from fees (`0.40%` RT primary, `0.80%` `2×`, plus `0.10%` Binance VIP0 taker reference note). Compares `EXEC_TAKER_ALL`, `EXEC_COST_GATE` (`estCostBps <= 45`), `EXEC_DELAY_1M_CTRL`, and **`EXEC_PASSIVE_BOUND` (explicitly `PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA` — theoretical trade-through lower bound vs touch upper bound only)**. Equal-opportunity denominator counts skipped/unfilled trades as `0` and logs missed `+12%` rallies.
3. **`H3_BOOK_ABSORP_PERSISTENCE`:** Quiet pre-discovery cumulative-band absorption (non-duplicate of Squeeze R1 sweep/reclaim `C2/C3`): flat/coiled (`|ret15m| <= 1.0%`, `|ret1h| <= 2.5%`), `>= 14/15` valid closed `book1m` mins (`missing = BLOCKED_NO_BOOK`), `obi02 >= +0.10 && obi1 >= +0.10` for `>= 12/15` closed mins, rising `bid1/ask1` ratio over 15m, `takerImb15m <= -5%`, non-shrinking `oiBase`. Controls: `C3_NO_BOOK_PRICE_OI_ONLY` & `C3_EXACT_TS_LIQ_REG_RAND`.

## Common Portfolio & Safety Gates
- `$1,000` start, `$50` slot (`5%`), max `20` conc, **`1.0x` gross**, permanent **`15%` synced `15m` adverse-low MTM kill**, `exTop5%` & `exTop10` re-sim, empty / `< 30` sample = `NOT PASS`.
- Resource ceiling: single process `nice -n 15`, `--max-old-space-size=512`, `RSS <= 768 MB`, zero heavy checkpoints (`11 GiB` free disk `< 12 GiB` heavy-checkpoint threshold).
