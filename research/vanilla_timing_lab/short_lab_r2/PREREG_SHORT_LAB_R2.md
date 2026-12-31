# Short Lab R2 — Pre-Registration Lock

- **Locked:** `2026-12-29T12:48:00Z` (before running any R2 backtest!)
- **Scope:** Archives only (`18M`, `2025-07-01 → 2026-12-26`, Binance UM Perp `1m` + `mega_7y/funding`, **`DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`**). Zero live `v4_3` outcomes, zero API calls, zero changes to `src/` or `short_lab_r1/`.
- **Question:** When we condition on **macro regime (`BTC 4h <= -2%` + breadth flush)** and **causal cross-sectional relative weakness (beta-adjusted residual vs BTC & market median)**, is there **structural short alpha above matched short-beta controls** — or just simple short beta?

## Locked Bounded Arm Set
- **(A) Macro-Crash + Breadth Flush:**
  - `A1_MACRO_WEAK_PCTL`: `MACRO_ON` + bottom-20% `res4h_btc` + `chg24 > -22%` + below 48-bar VWAP + `perpTakerImb15m <= -10%` + active pump veto.
  - `A1_NOREGIME`: exact same rule *without* `MACRO_ON`.
  - `A2_MACRO_FAIL_RECLAIM`: `MACRO_ON` + failed reclaim (`high > max(ema16, prior4High)`, red close below `ema16` & VWAP, `clv <= 0.35`) + `perpTakerImb15m <= -10%` + `chg24 > -22%` + active pump veto.
  - `A2_NOREGIME`: exact same rule *without* `MACRO_ON`.
- **(B) Continuous Residual Weakness (BTC-flat allowed!):**
  - `B1_RW_RESID_CONT_BR`: `resZ + takerZ + structZ + oiFrZ + breadthBoost >= TH_TRAIN` (no hard BTC gate; `TH` frozen strictly on `TRAIN` from `{1.8, 2.3, 2.8}`!).
  - `B2_RW_RESID_NO_BREADTH`: exact ablation minus `breadthBoost` (`TH` frozen strictly on `TRAIN` from `{1.6, 2.1, 2.6}`).
- **(C) Matched Controls (alpha vs short beta):**
  - `C1_MACRO_MATCHED_RAND`: exact `MACRO_ON` timestamps & monthly count as `A1`, random eligible coin (+ 200-draw paired date-block MC null).
  - `C2_MACRO_BROAD_BASKET`: pure short-beta basket (`10` liquid coins at `MACRO_ON` timestamps, 12h cooldown).
  - `C3_B1_MATCHED_RAND`: exact `B1` timestamps & count, random other eligible coin (pure selection-alpha control).
  - `C4_VANILLA_SS_PROXY`: frozen `evaluateToken` `STRONG_SHORT` Binance proxy (unrestricted + `MACRO_ON` slice).

## Locked Rules
- **Exclusions:** `BTCUSDT` loaded separately; equity/stock/commodity/stable perps excluded via `isExcludedResMomSymbol(sym)` + `/STOCK|^NVDUSDT$/i`.
- **Active pump veto (all A/B arms):** if `ret4h > +3% || chg24 >= +15%`, block short unless actual failure/rollover (`close < prior4Low && red && perpTakerImb15m <= -10%`).
- **Exits (3 only):** `E1_8H_SL6_TP9`, `E2_24H_SL8_TP16`, `E3_48H_SL15_NOTP`.
- **Costs:** Base `0.40%` RT + `2.0%` SL overshoot + exact settlement funding; `2×` Stress `0.80%` RT + `4.0%` SL overshoot + funding.
- **Portfolio:** `\$1,000`, `5%` slot, `20` max concurrent, `1x` gross, max 1/symbol, no averaging down, **permanent unreset `15%` MTM DD kill**. Always report **standalone** vs **executed portfolio** separately.
- **Splits:** `TRAIN` `2025-07..2026-02` | `PURGE` `48h` | `DEV` `2026-03..2026-06` | `PURGE` `48h` | `HOLDOUT_INT` `2026-07..2026-12-26`.
