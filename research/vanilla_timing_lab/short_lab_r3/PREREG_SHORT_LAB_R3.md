# Short Lab R3 — Pre-Registration Lock

- **Locked:** `2026-12-29T20:41:00Z` (before running any R3 outcomes)
- **Isolation:** Strictly additive under `research/vanilla_timing_lab/short_lab_r3/`. Zero edits to `src/`, `short_lab_r1/`, `short_lab_r2/`, `v4_3`, wallets, or live daemons. Zero network calls, zero post-`2026-12-29T12:28:00Z` outcomes.
- **Data:** `18M` Binance UM Perp archive (`2025-07-01 → 2026-12-26`), **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**. `BTCUSDT` daily EMA20/EMA50 warmed from `2021-01-01` via `frontier_data/all697_perp_1d/BTCUSDT.json`, stitched with `token_scanner_90d/klines15m/BTCUSDT.json` (`2026-12-01..25`). **`BTCUSDT` `1m` is absent (`0/18` chunks)** — `M3` BTC hedge legs run on exact contiguous **`15m`** bars (explicitly labeled `BTC_HEDGE_15M_ONLY_NO_1M_CACHE`), while alt legs run on exact contiguous **`1m`** bars.

## Three Locked Mechanisms (Zero Threshold Search)
1. **`M1_A2_SLOW_BTC_EMA`**: Exact R2 `A2_MACRO_FAIL_RECLAIM` / `E3_48H_SL15_NOTP` (reproduce R2 parity first: `n=463, avg=+0.553%, wr=53.35%, fAvg=-0.107%`) vs causal prior-closed-UTC-day **`BTC < EMA20`** and separately **`BTC < EMA50`**, complements (`>= EMA20/50`), exact same-timestamp random controls (`C1_A2_EMA20_RAND`, `C1_A2_EMA50_RAND` + `200`-draw MC nulls), and pure short-beta baskets (`C2_EMA20_BASKET`, `C2_EMA50_BASKET`).
2. **`M2_RV_BETA_PAIR`**: Dollar-neutral Long-Strong / Short-Weak liquid alts (`qv24 >= \$15M`, non-equity, `BTC` excluded, valid `72h` OLS beta w/ min `48` paired `1h` bars). Daily UTC `00:00`, `K=3` pairs/day (`1 vs N`, `2 vs N-1`, `3 vs N-2`) by trailing **`72h` skip-`4h` beta-adjusted residual**. Exact `48h` hold, synchronized `15%` per-leg SL (close BOTH legs together), simultaneous `1m` next-open (censor BOTH if either leg missing/gap). Comparators: `C2_RV_RAW_RANK_PAIR` (no beta adj), `C2_RV_RAND_PAIR` (exact UTC `00:00` random pairs + `200`-draw MC null), `C2_RV_UNHEDGED_SHORT` (same Short leg alone at `5%` gross slot).
3. **`M3_BTC_HEDGED_SHORT`**: Exact weak-alt Short (`1m` contiguous, `2.5%` eq) + Long `BTCUSDT` (`15m` contiguous, `2.5%` eq) = same `5%` gross slot (`M3_A2_BTC_HEDGED` & `M3_RV_SHORT_BTC_HEDGED`).

## Fixed Risk, Costs & Splits
- `\$1,000` start, `5%` gross slot (`2.5%` Long + `2.5%` Short for pairs — ZERO leverage amplification!), max `20` concurrent slots (`1.0x` gross cap), no averaging down, **permanent unreset `15%` synchronized adverse MTM kill**.
- **Base:** `0.40%` RT/leg, `2.0%` SL overshoot, `0m` leg delay, fixed-qty settlement funding.
- **Full Realistic Stress:** `0.80%` RT/leg, `4.0%` SL overshoot, **`+1m` legging delay** on alt pairs (**`+15m`** on `BTC` 15m hedge — conservative!).
- **Splits:** `TRAIN` `2025-07..2026-02` | `PURGE` `48h` | `DEV` `2026-03..2026-06` | `PURGE` `48h` | `HOLDOUT_INT` `2026-07..2026-12-26`.
