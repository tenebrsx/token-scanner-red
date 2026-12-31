# Short Lab R6 — Preregistration Lock (Frozen Before Outcome Evaluation)

- **Status:** `FROZEN_BEFORE_OUTCOME_EVAL` · **Frozen:** `2026-12-29T22:07:30Z`
- **Scope:** Strictly additive under `research/vanilla_timing_lab/short_lab_r6/`. Zero edits to frozen controls (`Short R1–R5B`, `Long R1–R4`, `src/`, `docs/`, `v4_3`, Git). Zero network calls, downloads, API keys, or post-`2026-12-29T12:28:00Z` (`08:28 AST`) reads.
- **Data Label:** **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**. No live promotion from a mined backtest alone.

## 1. Pre-Outcome Provenance & Matched Coverage Audit (`~/token_scanner_cache/hires_s3`)
- **`26` symbol dirs, `4,649` coin-day files (`2,293.7 MB`), `0` post-cutoff files/bars.**
- Span: `2026-05-15..2026-12-25` (`18` alts × 225d, `DYDXUSDT` × 194d from `2026-06-15`, `5` alts + `BTCUSDT` × 30d from `2026-11-26`; `25` non-BTC alts scanned, `BTCUSDT` loaded separately).
- Totals: `klines1m = 6,669,630`, `mark1m = 6,668,232` (`99.98%`), `index1m = 6,647,183` (`99.66%`), `premium1m = 6,443,376` (`96.61%`), `metrics5m = 1,288,265` (`96.22%`), `book1m = 6,360,342` (`95.36%`, `100%` aligned to `klines1m` minute opens, `0` non-minute timestamps, `0` duplicates, **`86` corrupt/OBI-mismatch rows (`0.0014%`) rejected**).
- **`book1m` indexing & receipt-time caveat:** Schema verified `[minuteOpen, b02, a02, b1, a1, b5, a5, obi02, obi1, obi2, obi5]` (`obi = (bid - ask) / (bid + ask)` to `5e-5`). These are Binance single-venue **last-in-minute 30s cumulative `%`-band snapshots** — NOT resting quotes, order queue, individual cancellations, or trades. **No explicit receipt timestamp exists in `hires_s3`**; we strictly enforce `mTs <= execTs - 60_000` (closed before entry bar opens).
- **Funding:** Merged across `mega_7y/funding`, `hires_s3/_funding_monthly`, and 4 vault `funding/` dirs with minute-bucket ms-jitter dedupe (`0` conflicts `> 1e-8`, `0` internal gaps `> 10h` in `2026-05-15..2026-12-26`). Dynamic `1h/2h/4h/8h` cadences verified. Truncated tails (`STGUSDT` `09-24`, `EPICUSDT` `10-20`, `AXS/DYDX/OPG/PIPPIN/SLX/TAC/TRB/UB` `11-30`) are strictly gap-censored (`BLOCKED_UNVERIFIED_FUNDING`), never filled with `0`.

## 2. Multiplicity Registry (No Double-Counting)
- Shared Round 1–3 / `v2.1` prior: **`247`**
- Short R1–R5 incremental (`30+39+15+14+6`): **`104`** → Short-track prior = **`351`** (`R5B` parity audit = **`0`** new models)
- Long R1–R4 incremental (`81+90+38+26+24`): **`259`** → Long-track prior = **`506`**
- Global prior (no double-count): `247 + 104 + 259 = ` **`610`**
- **Short Lab R6 new evaluations:** `H1 (8) + H2 (6) + H3 (14) = ` **`28`**
- **Post-R6 Cumulative:** Short = **`379`**, Global = **`638`**.

## 3. Bounded 3-Mechanism Family (Locked Mathematical Rules)

### `H1_MIRROR_ASK_ABSORP` (Exact Directional Mirror of Frozen Long R4 `H3`)
- `|ret15m| <= 1.0%`, `|ret1h| <= 2.5%`, `takerImb15m >= +5.0%`, `oiAsOf(execTs) >= oiAsOf(execTs - 15m)`.
- `>= 14/15` valid closed `book1m` mins in `[execTs-15m .. execTs-1m]`; `obi02 <= -0.10` AND `obi1 <= -0.10` on `>= 12/15` valid mins; `>= 6` finite `a1/b1` ratios with `mean(last3) > mean(first3)`.
- `12h` cooldown, `qv24 >= $5M`, next `1m` open `execTs`.
- Controls: `C1_NO_BOOK_PRICE_OI_ONLY`, `C1_RAW_ABSORP_NO_BOOK`, `C1_EXACT_TS_LIQ_VOL_REG_RAND` (`[gi, liqTier, volTier, btcReg]`, 200-draw MC).

### `H2_AGG_ASK_RECOVERY_REV` (Aggregate Supply-Recovery Proxy + BTC-Relative Stall + Adverse Reversal)
- **Label:** Aggregate recovery proxy only — NOT individual order replenishment or manipulation attribution.
- Setup `W1 = [execTs-60m .. execTs-16m]` (`>= 40/45` valid `book1m`), early baseline `W1_early = [execTs-60m .. execTs-46m]`, trigger `W2 = [execTs-15m .. execTs-1m]` (`>= 14/15` valid `book1m`):
  - `takerImb_W1 >= +5.0%` (aggressive buying consumed supply)
  - `min(a1Usd in W1) <= 0.85 * median(a1Usd in W1_early)` (≥15% aggregate ask-band contraction)
  - `a1Rec = median(a1Usd in W2) >= 1.00 * median(a1Usd in W1_early)` AND `a1Rec >= 1.20 * min(a1Usd in W1)` (recovery/persistence without requiring negative OBI)
  - `ret_W1_alt - ret_W1_btc <= +0.50%` (price stalled vs BTC)
  - `ret15m < 0%` AND `(ret15m - btcRet15m) < 0%` AND `clv15m <= 0.35` (`h15 > l15`) AND `takerImb15m <= 0.0%` (confirmed adverse momentum reversal)
  - `oiAsOf(execTs) >= 0.99 * oiAsOf(execTs - 60m)` (non-collapsing OI base)
- `12h` cooldown, `qv24 >= $5M`, disjoint from `H1` at bar `t` (`takerImb15m <= 0%` vs `>= +5%`); ±60m overlap audited explicitly.
- Controls: `C2_NO_BOOK_FLOW_STALL_REV`, `C2_EXACT_TS_LIQ_VOL_REG_RAND` (200-draw MC).

### `H3_COST_AWARE_NET_EXPECTANCY` (Short-Side Regularized Net Expectancy Regression)
- Expanding walk-forward Huber-Ridge (`topK=6, lambda=25, delta=4.0%, lr=0.05, iters=300, zClip=[-4,4]`), `48h` purge (`F1: train May15–Aug16 / test Aug18–Oct16`, `F2: train May15–Oct16 / test Oct18–Dec26`).
- 13 strictly closed causal features: `res72s4, ret4h, chg24, distEma16Pct, atr15mPct, bbPct7d, takerImb15m, oiBaseChg4h, frBps, premClosePct, logDepth02Ratio, obi02Prev15, obi1Slope15` (missing = `BLOCKED`, zero imputation).
- Targets: `M3A` (`dirNetPct`, no funding), `M3B` (`netPct`, incl. verified funding).
- Fixed frequency: train-frozen top `10%` across `M3A, M3B, C3_BARRIER_SHORT_LOGREG, C3_SIMPLE_SHORT_SCORE`; plus `M3A_H1FREQ_DIRNET` matching train-only empirical `H1` fire rate clamped to `[5%, 25%]`. Naive comparator: `C3_NAIVE_SHORT_MOM` (`ret4h<0 && chg24<0 && takerImb15m<0`).

## 4. Fixed Exits, Costs, Portfolios & Pass Gates
- Exits: `E1_48H_SL15_NOTP`, `E2_24H_SL8_TP16`.
- Costs: `0.40%` RT + `2.0%` SL overshoot (`2×` stress: `0.80%` RT + `4.0%` SL overshoot); VIP0 `0.10%` RT sensitivity only.
- Primary portfolio: `$1,000`, `5%` slot (`$50`), `20` max conc, `1.0x` gross, permanent `15%` synced `15m` adverse-HIGH MTM kill.
- Fixed-risk comparator: `$5.00` nominal stop risk (`min($100, $5 / slFrac)` = `$33.33` E1 / `$62.50` E2), `1.0x` gross, permanent `15%` kill.
- Pass gates: `n >= 30`, `>= 10` coins, empty/tiny = NOT PASS, positive base & `2×` stress `dirNetPct`/`netPct`, `ex-best 5% > 0`, `ex-top 10` re-sim `> $1,000` (non-empty), no `15%` kill, beats matched random (`>= 95%` MC) and no-book control, clears Bonferroni day-blocked CI (`379` Short / `638` Global). Even if passed: `NOT_FRESH`, no promotion.
