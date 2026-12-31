# Strong Long Squeeze Lab R1 — Preregistration

**Frozen:** `2026-12-29T13:42:00Z` (before any outcome evaluation)  
**Cutoff:** Pre-`08:28 AST` Dec 29 (`< 2026-12-29T12:28:00Z`, `1798547280000` ms)  
**Scope:** Additive directory `research/vanilla_timing_lab/long_squeeze_lab_r1/` only. Zero edits to production, live wallets, `short_lab_r1`/`r2`, `long_trigger_lab_r1`, `v4_3`, leaderboard, or diary files.

## Scientific Question
Distinguish **genuine upward short-squeeze price movement** from **costly false breakouts** and **funding-only carry** — without repeating Long Trigger R1 (`A4` smooth score, naive `SQUEEZE_TRAP` unmasking, generic `C2_CROWD_FUND_OI`, or chasing extreme negative funding).

## Key Forensic Safeguards Built In Before Testing
1. **55-Minute Lookahead Fix (`18M` `metrics`):** Raw audit proved `oi1h[h]`, `whale1h[h]`, `retail1h[h]` in `token_scanner_{2025_h2,2026_h1,90d_oos,90d}` actually store the **`:55` snapshot of hour `h`** keyed at `h:00`. Every read in this lab uses `h_causal = floor((execTs - 55m) / 1h) * 1h`, guaranteeing zero future leakage.
2. **Account Ratio ≠ Position Size:** Confirmed `whale1h` = Binance `topLongShortPositionRatio` (size ratio), `retail1h` = `globalLongShortAccountRatio` (account count ratio, NOT size), and `hires_s3.metrics5m` separates `topPosLS` vs `topAcctLS` vs `globalAcctLS`. Tested explicitly (`SETUP_A_CROWD` vs `SETUP_A_ACCT_DIAG_HIRES`).
3. **OI Price-Inflation Mirage Guard:** `oiUsd` rises mechanically with price during a squeeze even with zero new contracts. `hires_s3` uses exact `oiBase` (contracts); `18M` uses causal `oiBaseProxy = oiUsd / px_at_h55` (labeled proxy!).
4. **True Exact Aggressive Taker Flow:** Verified `chunks_1m[6]` across all four `18M` vaults equals Binance `takerBuyBase` (exact match to `hires_s3.klines1m[8]`).
5. **Merged Funding + Missingness Fail-Closed:** `mega_7y/funding` alone misses `STGUSDT` post-`2025-06` and stops early on `EPICUSDT` (`2026-10-20`). We merge all local Binance funding vaults by timestamp (checking overlaps for conflicts) and **censor** trades with missing funding coverage rather than silently setting funding = `0`.
6. **Honest L2 Label:** `hires_s3.book1m` is 1m-downsampled 30s cumulative percentage-band depth (`±0.2%/±1%/±2%/±5%`), NOT resting price-level order-queue or spoofing. `18M` has no L2/basis -> explicitly **`UNKNOWN`**, never fabricated.
7. **Primary Portfolio = Permanent `15%` MTM Kill Always On:** Hourly mark-to-market equity includes unrealized price PnL, accrued strict post-entry funding, and entry fees; permanently halts new entries at `<= $850` or trailing `>= 15%` MTM DD. Uncapped equity is strictly labeled `DIAGNOSTIC_UNCAPPED`.
8. **Pure Price Alpha vs Funding Carry:** Every arm reports `pricePnl%` (no-funding), `fundPnl%` (actual settled funding), `feePnl%`, `netPnl%`, `EX-TOP-5%` (both price & net), `EX-TOP-10-COINS`, `2×` cost stress, `5%` SL tail-gap check, matched controls, and chronological regime splits.
9. **Prior-Mining Disclosure:** All cached historical archives (`18M` and `hires_s3` `225d`) were previously mined in repo research = **DIAGNOSTIC ONLY**, NOT independent OOS.

## Preregistered Bounded Arms
- **(A) Short Crowding Setups:** `SETUP_A_CROWD`, `SETUP_A_NO_FUND`, plus `hires_s3`-only `SETUP_A_DISC_HIRES` (uses `premium1m`) and `SETUP_A_ACCT_DIAG_HIRES` (`topAcctLS` vs `topPosLS`).
- **(B) Staged Confirmations (`setup -> confirm` within `4h` -> next `1m` open):** `B1_SQZ_COVERING` (falling real OI), `B2_SQZ_MOM_BUILD` (rising real OI), `B3_SQZ_CONFIRM_NOOI`, `B4_CONFIRM_UNSTAGED`, `B5_NOFUND_COVERING`, `B6_NOFUND_MOM_BUILD`.
- **(C) Failed Sweep / Reclaim:** `C1_SWEEP_RECLAIM_FLOW` (no L2), plus `hires_s3`-only `C2_SWEEP_RECLAIM_OBI_PERSIST` (`obi1` avg `>= +8%` & `>= 10/15` snaps `> +5%`), `C3_SWEEP_CROWD_OBI`, and band sensitivities `C2_SENS_OBI02_HIRES` / `C2_SENS_OBI2_HIRES`.
- **(D) Controls:** `CTRL_SIMPLE_MOM`, `CTRL_NEG_FUND_CARRY` (`≤ -5bp/8h`), `CTRL_FUND_EXTREME_CARRY` (`≤ -20bp/8h`), and `CTRL_RAND_MATCHED` (`split × BTC4hSign × ATR15mTercile × LiqTier × exact count N`).

All JSON parameter thresholds are frozen verbatim in [PREREG_LONG_SQUEEZE_LAB_R1.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_squeeze_lab_r1/PREREG_LONG_SQUEEZE_LAB_R1.json). No threshold tuning after seeing outcomes.
