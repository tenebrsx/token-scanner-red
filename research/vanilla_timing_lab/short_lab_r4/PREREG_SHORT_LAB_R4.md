# Short Lab R4 — Pre-Registration Lock

- **Locked:** `2026-12-29T20:56:00Z` (before any R4 outcomes)
- **Isolation:** Strictly additive inside `research/vanilla_timing_lab/short_lab_r4/`. Zero edits to production, frozen `R1`/`R2`/`R3`, `v4_3`, wallets, or daemons. Zero network, zero post-`08:28 AST Dec 29` pilot reads, zero promotion, zero extra paper accounts, **no auto-launch of further batches**.
- **Prior Trial Inventory (anti-aliasing):** Round 3 (`247` DSR trials / `25` short arms) + R1 (`30`) + R2 (`39`) + R3 (`15`) + R4 (`14`) = **`345` cumulative trials** (`z_adj = 3.79` conservative Bonferroni-adjusted CI alongside standard day-blocked 95% CI).
- **Missing-data rule:** Never proxy missing `spot1m`, `oi1h`, or `funding`; mark blocked (`BLOCKED_NO_REAL_SPOT`, `BLOCKED_NO_OI`, `BLOCKED_NO_FUND`).

## Three Genuinely Distinct Mechanisms (Zero `A2` Retuning)
1. **`M1_REL_REVERSAL_72H`** *(18M archive, `184` non-equity coins)*: Top-20% `72h` skip-`4h` beta-adjusted outperformers, `ret4h <= 0%` (no active pumps!), causal failed continuation/retest (`wick > max(prior8High, ema16)`, red close `< ema16` & `< prior4High`, `clv <= 0.35`, `perpImb <= -10%`, `fr >= -2bps`). Controls: raw contrarian rank, no-confirm fade, and same-timestamp/liq-tier/BTC-regime matched random (+ `200`-draw MC null).
2. **`M2_REAL_FLOW_DIV_AND_OI_EXHAUST`**:
   - `M2A_REAL_SPOT_PERP_DIV` *(30d real `spot1m`+`perp1m`, `>= 12/15` spot bars required)*: `ret4h >= +2%` + real perp-buying / spot-selling divergence preceding causal breakdown confirmation. Matched spot-verified random control.
   - `M2B_OI_ABSORP_EXHAUST` *(18M verified `oi1h` only)*: near `24h` high + `ret4h >= +3%` + `oiChg4h <= -1%` preceding causal breakdown confirmation. Matched OI-verified random control.
3. **`M3_CALIB_DIST_LOGREG`** *(18M purged 3-fold walk-forward, `48h` purge)*: Fixed L2 logistic regression (`lambda=10.0`, `8` causal features, train-only scaler & fit, `p >= 0.55` & train-top-15% cutoff) predicting `P(E2 net > 0%)` on upside dislocations (`chg24 >= +5% || res72s4 >= +8%`, 1/coin/12h). Comparators: simple red-bar dislocation rule & matched-timing random.

## Fixed Risk, Costs & Splits
- `\$1,000`, `5%` slot, `20` max conc, `1.0x` gross, permanent unreset `15%` adverse MTM kill, `0.40%` RT + `2%` SL + exact funding (`2×` stress: `0.80%` RT + `4%` SL), top-5% & top-10-coin removals, precision/recall/lead time vs clean `-5%` episodes & Vanilla proxy.
- **Label:** `DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`.
