# Long R7 — Free-Research Autopsy, First-Principles Math & Second Autopsy Report

> **Status: `FIXTURE_VERIFIED_REAL_EVAL_QUEUED_NOT_MARKET_PROOF`.** Strictly additive under `research/vanilla_timing_lab/long_trigger_lab_r7_free_research/` (**`~68 KB` total**). **`9/9` protected SHA-256 hashes unchanged (`mismatches = 0`)**. **`6/6` adversarial synthetic torture & self-critique tests PASS** (`peak RSS = 64.0 MB`, footprint `34.3 MB`, `0.40s`, `--max-old-space-size=64`). Active 24h pilot, live engine, wallets, prior labs, and Git untouched; zero network/archive/pilot reads or orders.
>
> **Target status:** `$1,000 → $2,000` every `30d` for `18` consecutive months compounding without reset (`$262,144,000`) remains **`UNPROVEN` and capacity-impossible in late months**. Conservative trial ledger: **`650` global (`519` Long)**.

---

## 1. What Broke in R6B (Adversarial Proofs in Tests 1–2)

1. **R6B Factorial Simpson's / Selection-Bias Mirage (`engine_r6b.mjs:465-483`):**
   - Computing `interaction_dirPct` from 4 separately executed cell means (`Y00, Y10, Y01, Y11`) and pairwise deltas on mismatched subsets creates phantom interactions whenever censoring/skipping correlates with regime.
   - **Test 1 proof:** On a **zero-edge** dataset (`true signal = 0`, `true timing = 0`, `true interaction = 0`; `-5%` bad / `+5%` good) where `Y11` was simply censored on bad regimes, frozen `R6B.evaluateFactorial2x2R6b` reported a **FAKE `+5.0%` interaction**!
   - **R7 fix (`evaluateFactorialDualR7`):** Dual-estimand evaluator:
     - **ITT + Manski bounds** on full common episode denominator `N_all` (`SKIPPED_NO_FIRE = 0`, `CENSORED_MISSING = [minBound, maxBound]`).
     - **Complete-4-cell paired Walsh–Hadamard contrasts** on `S_4` guaranteeing exact algebraic identity `Δ_joint === Δ_signal + Δ_timing + Δ_interaction` (`algebraicIdentityErr === 0`), paired SE/t-stat, AND explicit `attritionPct` (`HIGH_ATTRITION_RELY_ON_ITT_MANSKI` at `<80%` retention).
     - **Test 1 result:** Exposed `complete4Cell interaction = 0`, `attrition = 50%`, Manski bounds straddling `0`.
2. **R6B Portfolio Inter-15m Realized-Dip Masking & Leverage Creep (`engine_r6b.mjs:341,349`):**
   - Only checking MTM kill at `15m` ticks/entries let `4` stops (`-$160 → $840` at `T+5m`) be masked by a winning trade (`+$25 → $865` at `T+12m`) before the `T+15m` tick!
   - Capping gross exposure against `startEquityUsd` (`$1,000`) let drawdowns silently exceed `1.0×` current equity.
   - **Test 2 proof:** Frozen `R6B.simulatePortfolioR6b` reported `killed = false`; `R7.simulatePortfolioR7` caught `$840 <= $850` immediately inside `closePosAt`, blocked the post-breach trade, and `capToCurrentEquity` blocked fee-adjusted `> 1.0×` slots (`clsEq = $893.60 < $900` → blocked 9th & 10th `$100` slots).
3. **Partial-First-Bar Mid-Window Tick Gaps:** Added `verifyPartialFirstBarTicks` enforcing `maxTickGapMs <= 5s` after fill, internally, and before next `1m` open.
4. **Structural Cracks in `M_ACCUM_TRANSITION_V1` (My Own R6B Accumulator):** Fixed constant `/20` noise scale, spoofable static resting `bidPersist` wall (could drift to `1.60` with zero executed absorption!), noisy `√2`-amplified first-difference `demandShift`, `15m` bar-boundary aliasing, and blind `oiBuild` that couldn't tell short-piling from long absorption.

---

## 2. Original First-Principles Math Invented in R7 ([research_r7.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/research_r7.mjs))

### A. Signal / Score — `S_ABSORP_KYLE_SPRT_V1`
1. **Scale-invariant executed Kyle `λ` asymmetry (spoof-immune):** On each closed `15m` bar, compute dimensionless signed square-root impact driver `imp = sign(q) * |q| * sqrt(QV / median(QV))` (`q = (2*TBQ - QV)/QV`, own-coin trailing `96`-bar median), update EWMA buy/sell impact slopes `λ⁺`, `λ⁻` (`α = 0.25`), and take `asym = ln(λ⁺ / λ⁻)`. Fake resting walls pulled when hit spike `λ⁻` upward (`asym < 0`), rejecting spoofs automatically!
2. **Flow–OI–Basis joint innovation:** `zAbs = tanh(asym/0.8) * tanh((sellShare-0.5)/0.12)` (active on sell-pressure bars), `zFuel` couples rising `oiBase` strictly with `zAbs` sign (**fixed in 2nd autopsy** so falling OI during a dump cannot double-negative into positive fuel!), and `zBasis = tanh((prem - premMed)/(1.4826*premMad))`. Composite `u_t = 0.55*zAbs + 0.30*zFuel + 0.15*zBasis`.
3. **Exact Wald SPRT log-likelihood ratio:** `dΛ = (μ₁/σ₀²)(u_t - μ₁/2) = 2(u_t - 0.25)`, CUSUM barrier at `0`, threshold **`A = ln((1 - β)/α) = ln(80) ≈ 4.382`** (`α = 0.01, β = 0.20`). Drift penalty `-μ₁/2 = -0.25` drives neutral noise back to `0` automatically — unlike heuristic leaky integrators. Hard-resets on gaps, missing/stale/wrong-venue fields, coil exit, or `lamPosAge/lamNegAge > 16`.

### B. Entry Timing — `T_MICRO_HAZARD_TRIGGER_V1`
- Armed by *any* causal signal (`120m` watch window) on closed `1m` bars; computes prior `60m` causal `σ_1m` (`1.4826*MAD`), `σ_coil = √60 * σ_1m`, `medQV_1m`, `coilHigh15m`, and `medSellLam_1m`.
- Fires strictly on **first ask-side vacuum release**: `r_1m > 1.5*σ_1m && q_1m >= 0.20 && QV_1m >= 2*medQV_1m && CLV >= 0.70 && close > coilHigh15m && (r_1m/q_1m) >= medSellLam_1m`.
- Hard-disarms on **coil breakdown** (`l < armPx*(1 - 2*σ_coil)`), **anti-chase ceiling** (`c > armPx*(1 + 1.5*σ_coil)`), or **`120m` timeout**; strictly post-receipt positive latency via `resolveExecutableEntryR6b`.

---

## 3. Second Autopsy — Cracks Exposed & Remaining Honest Limits

- **Caught & Fixed Immediately (Test 6):**
  1. **Double-negative `zFuel` bug:** `oiLogChg < 0 && zAbs < 0` produced `(-1)*(-1) = +1`, flipping a de-leveraging liquidation cascade positive! Fixed to `oiPos = tanh(max(0, oiLogChg)/0.005); zFuel = zAbs > 0 ? oiPos : (zAbs < 0 ? -oiPos : 0);`.
  2. **Stale `ewmLamPos` / `ewmLamNeg`:** During 20+ sell-only bars, `ewmLamPos` froze indefinitely. Added `lamPosAge > 16 || lamNegAge > 16 → STALE_LAMBDA_BASELINE_RESET`.
- **Remaining Open Cracks (Require Real Fresh Data — Do NOT Mistake Fixtures for Market Proof!):**
  1. **Low-recall risk on Kyle-SPRT:** Synthetic `60`-bar noise false-alarm rate was `0.0%` (i.i.d.) and `0.0%` (AR(1) `ρ = 0.75`) vs Wald's nominal `1.0%` — which warns it may be **too strict** and miss real rallies in noisy crypto flow, OR still misfire in range-oscillation regimes. Must measure empirical precision **and** recall on fresh data!
  2. **One-tick ask-iceberg trap in `T_MICRO_HAZARD_TRIGGER_V1`:** A single thin spread print can pass `r_1m / q_1m >= medSellLam_1m` right underneath a hidden iceberg ask; true `ITT` vs conditional-on-fill value is unknown until real `1m` forward testing.
  3. **Intra-15m unrealized open-position wicks:** `simulatePortfolioR7` checks kills at every `closePosAt` + `15m` mark + `entryTs`, NOT tick-level unrealized MTM; `capToCurrentEquity` uses `clsEq`, not `advEq`.
  4. **Zero market evidence yet:** All `6/6` tests are synthetic fixtures. Real edge, capacity, and `$262.144M` compounding remain completely unproven.

---

## 4. Exact Data Needed Next (Queued — No Collection Started)
1. Full-universe closed **`1m`** perp klines with `quoteVol` + `takerBuyQuote` (for both Kyle `λ` and `T_MICRO_HAZARD_TRIGGER_V1`!).
2. Closed `5m` `oiBase`, closed `1m` `mark`/`index`/`premium` with per-field `eventTsMs` + `receiptWallMs`.
3. Exact funding settlement stream with **`settlementMarkPrice`**, **`fundingIntervalHours` (`1/2/4/8h`)**, and `receiptWallMs`.
4. Top-of-book executable quotes (`venue, px, availBase, quoteTsMs, receiptWallMs`) + `partialFirstBarTicks` (`<= 5s` spacing).
5. Untouched `6`-month+ forward window (`>= 150` independent episodes, `>= 40` non-equity coins, `BTCUSDT` separate) evaluated once via `evaluateFactorialDualR7` + `simulatePortfolioR7`.

### Files Created
- [LONG_TRIGGER_LAB_R7_FREE_RESEARCH_REPORT.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/LONG_TRIGGER_LAB_R7_FREE_RESEARCH_REPORT.md)
- [research_r7.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/research_r7.mjs) · [test_long_r7_free_research.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/test_long_r7_free_research.mjs) (`6/6 PASS`)
- [PREREG_LONG_LAB_R7_FREE_RESEARCH.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/PREREG_LONG_LAB_R7_FREE_RESEARCH.md) · [PREREG_LONG_LAB_R7_FREE_RESEARCH.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/PREREG_LONG_LAB_R7_FREE_RESEARCH.json)
- [protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/protected_hashes_before.json) · [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r7_free_research/protected_hashes_after.json) (`9/9` matched)
