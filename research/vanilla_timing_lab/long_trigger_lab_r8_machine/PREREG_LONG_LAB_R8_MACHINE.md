# PREREG — Long R8 Machine: NW-Huber Page-CUSUM & Bayesian Ignition (`QUEUED`)

- **Post-reboot safety:** Mac just rebooted; `44 GiB` free disk, `34%` free RAM, uncleanly ended 24h pilot's 6 saved blocks untouched/unread. Synthetic tests strictly `<= 64 MB` heap / `<= 128 MB` RSS.
- **Trial ledger:** `652` conservative global (`521` Long).
- **Upgrades over R7:**
  1. Strict chronology validators for `OI`, `premium`, `p1`, `OHLC/flow`, and exact contiguous `60`-bar `1m` baseline.
  2. **Honest `ARL_0`-calibrated Newey–West Huber Page-CUSUM** (`S_NW_CUSUM_KYLE_V2`, target `ARL_0 = 2,000` bars ≈ `20.8d/coin`, replacing naive one-shot Wald `α = 0.01`).
  3. **Vol-Adjusted Cost Hurdle** (`costHurdleZ = rtCost / σ_48h <= 0.35`).
  4. **2-State Bayesian Log-Odds `1m` Ignition Filter** (`T_BAYES_IGNITION_V2`, immune to 1-tick iceberg wicks, strict contiguous `1m` clock).
  5. **Exposure-Adjusted Evaluator** (`expectedDailyCapitalReturnBps`, `U ∈ {30, 60, 100}%` tail sensitivity, Manski breakdown frontier `U*`).
- **Target:** `$262,144,000` compounding target remains **unproven**. Fixture pass != market proof.
