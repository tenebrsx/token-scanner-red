# Long R8 — Destroy R7, Rebuild First-Principles Machine & Pass-2 Self-Destruction Report

> **Status: `FIXTURE_VERIFIED_QUEUED_NO_MARKET_PROOF`.** Strictly additive inside `research/vanilla_timing_lab/long_trigger_lab_r8_machine/` (**`~68 KB` total**). Post-reboot host check: `44 GiB` disk free, `34%` RAM free, `49.9 MB` swap; uncleanly ended 24h pilot's 6 saved blocks untouched and unread. **`10/10` protected SHA-256 hashes unchanged (`mismatches = 0`)**. **`5/5` synthetic torture & self-destruction tests PASS** (`peak RSS = 59.3 MB`, footprint `30.8 MB`, `2.54s`, `--max-old-space-size=64`). Zero network, archive reads, restarts, collectors, live/paper activation, or orders.
>
> **Target:** `$1,000 → $2,000` every `30d` for `18` consecutive months compounding (`$262,144,000`) remains **`UNPROVEN`**. Conservative trial ledger: **`652` global (`521` Long)**.

---

## 1. What Broke in R7 (5 Confirmed Live Exploits in Test 1)

Importing frozen `research_r7.mjs` read-only proved ALL five chronology/integrity failures:
1. **Future OI leak:** `oiNow.eventTsMs = G0 + 10m` was silently accepted (`WARMUP`, zero rejection), and `oiNow - oiPrev15` spacing was never verified.
2. **Untimestamped/future `premClose` & `p1`:** bare scalar `0.0002` and `100` sailed through with no venue, timestamp, domain, or receipt checks.
3. **Untimestamped `prior60Bars1m` baseline:** `T_MICRO_HAZARD_TRIGGER_V1.arm()` accepted bare objects with zero `barCloseTsMs`, contiguity, venue, or receipt checks.
4. **Skipped `1m` gaps in trigger:** `step()` accepted `bc = G0 + 15m` (missing `14` bars silently!) and kept the coin armed.
5. **Inconsistent OHLC & impossible flow:** `h = 99 < l = 101` and `tbq = 1500 > qv = 1000` were silently accepted as `WAIT_IN_COIL`.

**R8 repairs ([machine_r8.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/machine_r8.mjs)):** `validateOhlcFlowBar` (`h >= max(o,c)`, `l <= min(o,c)`, `0 <= tbq <= qv`, exact duration, `isClosed`, venue, receipt), `validateOiPair` (`<= decisionClose`, `<= 10m` age, exact `15m` spacing, `BASE_TOKEN`, receipt), `validatePremObs` (`<= decisionClose`, `|val| <= 0.20`, receipt), `validateRefPxObs` (exact `t - 1h`), `validatePrior1mBaseline` (`60` exact contiguous timestamped `1m` bars).

---

## 2. Destroying the Naive Wald False-Alarm Claim — Exact `ARL₀` Evidence (Test 2)

Wald's `A = ln(80) = 4.382` is a **one-shot** bound — NOT valid for a **resettable CUSUM** or **dependent/fat-tailed data**. Pass-1 testing exposed `nwHuber` still leaking `45–46` fires on `AR(1)` and `t(3)` because (a) clipping shrank variance denominator, (b) `L=6` under-estimated `AR(1)` long-run variance, (c) Jensen's inequality `E[1/σ̂²] > 1/σ²` inflated step sizes on random low-variance windows, and (d) Siegmund's continuous bound omitted the discrete `0.583` overshoot term.

**Pass-2 Mathematical Upgrade (`NW_HUBER`):** unclipped **Newey–West Bartlett (`L = 10`)** + finite-sample bias `n / (n - 2L)` + **Jensen inverse-χ² effective-df guard** `n_eff / (n_eff - 2)` + **MAD-consistent adaptive Huber clip (`±2.0 · 1.4826 · MAD`)** + **Siegmund (1985) `0.583` overshoot term** (`targetArl0 = 2,000` bars ≈ `20.8d/coin`):

| Null / Shift World (`60` streams × `400` bars = `24,000` bars) | `naiveWald` Fires (`ARL₀`) | Pass-1 `nwHuber` | **Pass-2 `nwHuber` Fires (`ARL₀`)** | Avg NW Inflation |
|---|---:|---:|---:|---:|
| **i.i.d. Gaussian** (`σ = 0.50`) | `62` (`387` bars) | `21` (`1,143`) | **`0` (`>24,000`)** | `1.02×` |
| **AR(1) `ρ = 0.75`** (`7×` true LR var) | **`526` (`46` bars!)** | `45` (`533`) | **`5` (`4,800` — `105×` fewer!)** | `4.22×` |
| **Unit-var Student-`t(3)`** (fat tails) | `81` (`296` bars) | `46` (`522`) | **`0` (`>24,000`)** | `0.89×` |
| **Power check (`+0.60` shift, `40` streams)** | — | — | **`39/40` (`97.5%`) in `<= 60` bars** (mean **`28.3` bars = `7.1h`**) | — |

---

## 3. Machine Upgrades & Pass-2 Self-Destruction Findings

1. **`S_NW_CUSUM_KYLE_V2` (Signal):** Spoof-immune executed Kyle `λ⁺ / λ⁻` asymmetry + non-double-negative OI fuel + MAD basis z-score + Pass-2 `NW-Huber` Page-CUSUM + **Vol-Adjusted Cost Hurdle** (`rtCostFrac / σ_48h <= 0.35`, blocking low-vol dead coins cleanly).
   - **Test 3:** Blocked dead low-vol coin (`SUPPRESSED_BY_COST_HURDLE`), blocked falling knife (`0` fires), fired sustained trapped-short absorption.
   - **Pass-2 Self-Destruction Catch (honest!):** *Flat-OI range-edge sell-bounce probe* still fired **`1` time** because additive `0.55 * zAbs` alone exceeded `μ₁/2 = 0.25` with **`oiPos = 0`**! Pure Kyle-`λ` absorption without rising OI cannot separate trapped-short fuel from passive range-edge mean-reversion.
2. **`T_BAYES_IGNITION_V2` (Timing):** Replaces brittle 6-AND cliff checks with a **2-state Bayesian log-odds `1m` filter** (`priorLogOdds = -2.4`, `decay = 0.65`, `fire >= 2.0`, `barsSeen >= 2`, `c > coilHigh15m`, `zClv >= 0`) strictly inside contiguous `1m` chronology.
   - **Test 4:** Rejected **1-tick upper-wick ask-iceberg fakeout** (`CLV = 0.19`), disarmed on **skipped `1m` gap** *(also caught & fixed a 1-line `armed = null` dereference bug!)*, fired 2-bar sustained lift strictly post-receipt (`>= 11m` earlier than next `15m` close).
3. **`evaluateMachineR8` (Evaluator):** Exposes **"fewer trades = better avg%" mirages** via **`expectedDailyCapitalReturnBps`** (`avgNetPct * tradesPerDay * 0.05 * 100`), sweeps trimmed-support tail sensitivity `U ∈ {30, 60, 100}%`, computes exact **Manski breakdown frontier `U*`**, separates `SKIPPED_NO_SIGNAL` / `SKIPPED_COLLISION` / `CENSORED_MISSING`, keeps `algebraicErr === 0` Walsh–Hadamard identity, and reports missing-label prediction counts. (Test 5 confirmed Cell `B` had `+0.80%` avg vs Cell `A`'s `+0.50%` yet **`6.2×` worse** capital growth!)

---

## 4. Remaining Unknowns (Honest Self-Critique — Fixture Pass != Market Proof)
1. **Detection lag / over-conservatism:** `mean delay = 28.3` bars (`7.1h`) under `+0.60` shift — fast crypto squeezes may already be over before `NW-Huber` crosses `h` (AND a sustained shift gradually enters `uHist`, inflating `σ̂_LR` against itself — classic CUSUM masking!).
2. **Flat-OI mean-reversion conflation:** `S_NW_CUSUM_KYLE_V2` fired once on zero-OI range bounce; whether rising OI should be multiplicative (or additive) is an **empirical** question for untouched fresh data — DO NOT sweep now.
3. **True `ITT` vs conditional fill of `T_BAYES_IGNITION_V2`:** unknown without real `1m` data; could miss vertical gap-out rallies.
4. **Portfolio mark granularity:** intra-15m unrealized wicks between exits/15m marks remain coarser than tick-level MTM; `capToCurrentEquity` uses `clsEq`, not `advEq`.
5. **No market profitability proven** and `$262,144,000` compounding target remains unproven / late-month capacity-impossible.

---

## 5. Verification, Hashes & Next Independent Prospective Test
- **Tests:** [test_long_r8_machine.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/test_long_r8_machine.mjs) → **`5/5 PASS`** (`peak RSS = 59.3 MB`, `30.8 MB` footprint, `2.54s`, `--max-old-space-size=64`).
- **Hashes:** **`10/10` unchanged (`mismatches = 0`)** ([protected_hashes_before.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/protected_hashes_before.json), [protected_hashes_after.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/protected_hashes_after.json)).
- **Files:** [machine_r8.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/machine_r8.mjs) · [PREREG_LONG_LAB_R8_MACHINE.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/PREREG_LONG_LAB_R8_MACHINE.md) · [PREREG_LONG_LAB_R8_MACHINE.json](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/PREREG_LONG_LAB_R8_MACHINE.json) · [LONG_TRIGGER_LAB_R8_MACHINE_REPORT.md](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r8_machine/LONG_TRIGGER_LAB_R8_MACHINE_REPORT.md).
- **Next independent prospective test (queued, owner approval required):** Run an approved read-only `long_r5_forward_tape_v1` collector (full-universe closed `1m` OHLCV + `quoteVol` + `takerBuyQuote`, `5m` `oiBase`, `1m` `mark`/`index`/`premium`, exact funding settlement `markPrice` + `1/2/4/8h` interval, executable quotes + `<= 5s` partial ticks, per-field receipts), verify 24h equivalence, then accrue `>= 150` fresh independent episodes across `>= 40` non-equity coins (`BTCUSDT` separate) and evaluate frozen `2×2` (`{ORIG, S_NW_CUSUM_KYLE_V2} × {15m-close, T_BAYES_IGNITION_V2}`) **once** via `evaluateMachineR8` + `simulatePortfolioR7`.
