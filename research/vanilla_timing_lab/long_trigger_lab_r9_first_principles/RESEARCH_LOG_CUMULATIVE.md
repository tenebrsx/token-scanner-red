# Cumulative Strong Long Research Log (R1 → R9)

> Living synthesis inside `long_trigger_lab_r9_first_principles/` (does NOT modify `docs/PROJECT_DIARY.md`). Every historical result is `DIAGNOSTIC_ONLY_PREVIOUSLY_MINED_NOT_FRESH`; every R5–R9 test is `SYNTHETIC_ONLY_NOT_MARKET_PROOF`. **Zero live promotion.**

## 1. Demonstrated Findings (Empirical or Proven by Exact Counterexample)
- **R1–R2 (18M mined):** Vanilla/A4 directional edge weak after `0.40%` RT + `2%` SL overshoot; tight gates and blind score raises fail `15%` synced MTM kill, `ex-top-10`, and `2×` costs.
- **R3 (18M + 30d spot, mined):** Minute-bucket ms-jitter funding dedupe removed double-counting. `M2B` beat exact-bar OI-matched random (`200/200`), yet standalone lost `-0.517%` net (`killed 2025-07-31`). Barrier `LogReg` (`AUC=0.59`) still lost net money due to volatility/SL slippage.
- **R4 (`hires_s3`, 25 alts, mined):** `H3_BOOK_ABSORP_PERSIST` (`E1`, `n=508`) beat `C3_NO_BOOK` and `C3_RAND` (`pMC=100%`, `+0.305%` standalone) — **but** finished `$975.62` portfolio (`n=325`) because **`183/508` (`36.02%`)** dropped to `skippedSym` same-symbol collisions holding `+$101.85` (`+1.113%`/tr) implied residual! `dayMean=-0.210%`, `tDir=-0.36`, `exTop5=-0.853%`, `exTop10=$877.74`, `2×` killed (`$900.89`). Huber-Ridge cut SL slippage `10×–29×` yet over-avoided volatility.
- **R5 (source audit):** Existing `live_tape_v2_2` fails `0/10` exact equivalence vs `hires_s3` (top-20 scan-time != cumulative `±0.2%/±1%` bands; no full-universe `1m`/quoteVol/takerBuy; no `oiBase`; silent `0.72` spot proxy in `binance.js:139-141`; top-N mover filter drops quiet coils).
- **R6 / R6B (source audits):** Fixed entry-notional funding proxy (`-qty*mark*rate`), fixed RT fee (`qty*exitPx*exitFee`), `±15s` + intrabar SL/TP settlement ambiguity, dynamic `1/2/4/8h` active-interval (`lastIv`) gaps, `run_long_lab_r4.mjs:544-545` future-filter-before-cooldown leak, `markGrid` `funding=0` omission, `12h` signal vs `48h` open-position decoupling, and target reconciliation (`$1,000 × 2¹⁸ = $262,144,000`, `UNPROVEN` & late-month capacity-impossible).
- **R7 (adversarial proof):** R6B's separate-subset factorial reported a **FAKE `+5.0%` interaction** on a zero-edge dataset; fixed via Dual-Estimand ITT/Manski + exact Walsh–Hadamard (`algebraicErr === 0`). R6B missed an intra-15m realized breach (`$840 <= $850`); fixed in `simulatePortfolioR7` + `capToCurrentEquity`. Caught double-negative `zFuel` bug and stale Kyle baseline.
- **R8 (chronology & `ARL₀` proof):** Fixed 5 live R7 chronology exploits (`future OI`, bare `prem`/`p1`, untimestamped `prior60Bars1m`, skipped `1m` gaps, `h<l`/`tbq>qv`). Proved naive Wald `A=ln(80)` collapses to **`ARL₀ ≈ 46` bars** on `AR(1) ρ=0.75` (`526` fires/24k bars); Pass-2 `NW-Huber` cut `AR(1)` `105×` (`5` fires, `ARL₀ ≈ 4,800`), `i.i.d.` & `t(3)` to `0` (`>24,000`).
- **R9 (multi-cycle ablation — exact evidence from `r9_experiment_results.json`):**
  1. **Cycle 1 (Changepoint):** At matched IID `ARL₀` (`432–537`), `R9C_MULTISCALE_SR` achieved **`100%` slow-grind recall (`20.88` bars vs `R8 90% / 27.87`)**, and `R9B_LAGGED_SR` achieved **`96.67%` `DECAYING_8BAR` recall** and fastest `FAST`/`MED` (`4.80/7.62`) — **yet** `R8_CONTAM_CUSUM` crushed ALL lagged variants on `AR(1)` (`1,025` vs `204–514`), `t(3)` (`11,280` vs `3,600`), `GARCH` (`513` vs `309–432`), and **1-bar transient fakeout (`1.67%` vs `8.33–11.67%`)**.
  2. **Cycle 2 (Orthogonal Pathways):** Multiplicative `oiPos` in `P_TRAPPED_SHORT_V3` eliminated R8's flat-OI range-edge false fire (`0` fires) while hitting `TRAPPED_SHORT_COIL` (`1`). `P_FLUSH_RECLAIM_V1` fired `LIQUIDATION_FLUSH_RECLAIM` (`1`) and blocked `DEAD_CAT_OI_BUILD` (`0`). `P_DOWNSIDE_BETA_RS_V1` fired `BTC_RS_LEADER` (`1`) and blocked `HIGH_BETA_PUMP` (`0`) — **but leaked `1` fire into `DEAD_CAT_OI_BUILD`!**
  3. **Cycle 3 (Entry Triggers):** `T1_BAYES_V2` beat `T0_IMMEDIATE` across the 5 synthetic archetypes (`+2.67%` [`2/5`] vs `+2.01%` [`5/5`]), avoiding both `CHOP_WHIPSAW_FAIL` (`0%` vs `-7.15%`) and `ICEBERG_FAKEOUT` (`0%` vs `-4.37%`), while missing `VERTICAL_GAPOUT` (`0%` vs `+7.35%`).

## 2. Failed & Abandoned Ideas (Keep Out of Future Fishing Loops!)
- **Heuristic constant-scale accumulators (`M_ACCUM_TRANSITION_V1`):** spoofable static resting wall + `/20` non-scale-invariant noise + blind `oiBuild`. *(Abandoned in favor of executed Kyle `λ` + multiplicative OI.)*
- **Naive static Wald `A = ln((1-β)/α)` on resettable CUSUM:** mathematically wrong framing (`ARL₀ ≈ 46` on `AR(1)`). *(Abandoned.)*
- **Von-Neumann `MSSD` guard alone for `AR(1)` (`R9D_MSSD_SR`):** `Var(Δu)/2 = (1-ρ)σ²` shrinks under positive autocorrelation (`AR(1) ARL₀ = 204` — worst of all 5!). *(Rejected as standalone `AR(1)` guard; useful only against `GARCH`/`t(3)`.)*
- **Pure coil-only `H3` (`4.65%` recall):** too starved as the sole Long engine. *(Expanded via orthogonal Pathways B & C.)*
- **`T2_STOP_UTILITY_V3` constant-coil-`σ` chase cap (`0.45 * 4.0 * σ_coil`):** **`0/5` fills (`0.00%` ITT!)** — compressed quiet coil `1m` `σ` understates breakout expansion by `3×–5×`, prematurely aborting `CLEAN_LIFT` and `SHALLOW_SHAKEOUT` at `+0.70%`! *(Abandoned — do NOT tweak constants!)*
- **Naive momentum chase (`P_ABANDONED_VOL_MOM`):** fires late on high-beta pumps (`HIGH_BETA_PUMP = 1`, `A=B=C=0`). *(Control only.)*
- **Passive limit fills without exchange L3 queue:** permanently `PASSIVE_EXECUTION_BLOCKED_NO_QUEUE_DATA`.

## 3. Unresolved Questions
1. Does a **hybrid `max(R8_CONTAM_NW, lagged_NW)` + `2`-bar confirmation** on `R9C_MULTISCALE_SR` retain `100%` slow-grind recall *and* `1.67%` 1-bar fakeout immunity — **on real crypto autocorrelation**?
2. Which of Pathways **A** (`TRAPPED_SHORT_V3`), **B** (`FLUSH_RECLAIM_V1`), or **C** (`DOWNSIDE_BETA_RS_V1` with a `24h` non-crash gate) carries positive **out-of-sample net directional edge after `2×` costs**?
3. On real `1m` tapes, does `T1_BAYES_V2` beat `T0_IMMEDIATE` once **missed vertical gapouts** are weighed against avoided chops/icebergs?
4. What is the real empirical distribution of **post-signal expansion volatility / `σ_coil`**, needed before *any* optimal-stopping utility trigger can be validly parameterized?

## 4. Next Experiment (Single Clean Fresh-Data Test — Owner Approval Required)
Build & run the read-only `long_r5_forward_tape_v1` collector (exact `1m` OHLCV + `quoteVol` + `takerBuyQuote`, `5m` `oiBase`, `1m` `mark`/`index`/`premium`, `BTCUSDT` separate, exact funding `settlementMarkPrice` + `1/2/4/8h` interval, executable quotes + `<= 5s` partial ticks, per-field receipts). After 24h equivalence, collect `>= 150` fresh independent episodes across `>= 40` non-equity coins (`6m+`) and test:
- Signals: frozen `ORIG`, **`P_TRAPPED_SHORT_V3`**, **`P_FLUSH_RECLAIM_V1`**, **`P_DOWNSIDE_BETA_RS_V1`** (each separately + disjoint union!)
- Triggers: **`T0_IMMEDIATE`** vs **`T1_BAYES_V2`** (evaluated via `evaluateMachineR8` + `simulatePortfolioR7`, Bonferroni CI across `656` global / `525` Long trials).
