# R28 — Exact Breadth-Parity Audit (`-8%` vs Native `-15%`) & Fail-Closed Guard

**Date:** 2026-12-29 AST | **Size:** `36 KB` | **Protected Hashes:** **`6/6` matched (`mismatches = 0`)**  
**Isolation:** Strictly additive in `research/vanilla_timing_lab/long_trigger_lab_r28_breadth_parity/`. Zero edits to `src/`, `data/`, prior labs, or Git. Zero retuning, zero downloads, zero activation. Trial ledger unchanged: **`770 / 639`**.

---

## Key Findings (Exact Parity vs R26)

1. **Confirmed critical definition & missingness mismatch:**
   - R26 (`01/02/04`) counted `ch <= -8%` and **defaulted missing breadth to `33.3%`**, manufacturing fake `>= 30%` flush vetoes whenever breadth was unavailable.
   - Native `src/engine/mathIndicators.js` `computeSystemicBreadth` uses **`flushDropPct = -15%`, `minQv24 = $1M`, `maxFlatBars = 6`**.
   - [breadth_r28_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r28_breadth_parity/breadth_r28_exact.mjs) separates both modes explicitly (`M8_HIST_LEGACY` vs `NATIVE_M15`) and **fails closed to `flushBreadthPct: null`** when `activeCount < 20` (veto returns `vetoed: false, provenanceOk: false`, never `33.3%`). Unit fixture proved: on `20` coins at `-10%` + `10` flat-halted (`flatBars=8`) + `5` illiquid (`$500k`), `M8 = 100% (30 active)` vs `NATIVE_M15 = 0% (20 active)`, empty → `null`.

2. **Bounded `30d` diagnostic (`2026-11-26..12-26`, `329c`, exact `R27` `1m` MTM w/ `off=0` fix):**
   - Breadth coverage: `698 / 748` valid hours (**`50` missing hours = `6.7%`**, previously filled with fake `33.3%` in R26!), `meanActive = 284.58` (both modes after `$1M` filter).
   - Firing rate: `M8 >= 30%`: **`38` hrs (`5.44%`, max `93.31%`)** vs `NATIVE_M15 >= 30%`: **`23` hrs (`3.30%`, max `79.64%`)** vs `NATIVE_M15 >= 15%`: **`24` hrs (`3.44%`)**. *(Note: Binance-only `329c` cache still differs from live 5-venue `auto` mesh denominator!)*

| Case (`CTRL_A_TOP18`, `24h MonV2`, `R40+SL2`) | `n` | Vetoed | `avg` | `1mEq` | `ddC / ddA` | Kill |
|---|---:|---:|---:|---:|---|---|
| `B0_NO_VETO` (control) | `326` | `0` | `-0.484%` | `$956.90` | `6.19% / 6.23%` | `false` |
| `B1_LEGACY_M8_FL30` (`-8%`, `>=30%`, no `33.3`) | `322` | `4` | `-0.424%` | `$963.24` | `5.57% / 5.61%` | `false` |
| **`B2_NATIVE_M15_FL30`** (`-15%/$1M/flat<6`, `>=30%`) | `324` | **`2`** | `-0.448%` | **`$960.62`** | `5.83% / 5.86%` | `false` |
| `B3_NATIVE_M15_FL15_DIAG` (`-15%`, `>=15%`) | `324` | **`2`** | `-0.448%` | **`$960.62`** | `5.83% / 5.86%` | `false` |

3. **Verdict:** `B2_NATIVE_M15_FL30` moved equity **`+$3.72`** on **`n = 2` vetoed shorts** — directionally consistent, **NOT validated** (`n=2` is far too small). Do **NOT** equate `-8%` with native `-15%` or deploy the veto as proven. `SL_A` and `SL_B` remain frozen experimental.

---

## Recommended Exact Native `3040` Paper Experiment & Approval Needed

- **Architecture:** Single new isolated shadow module (`src/backtest/shadowWalletAR27.js`) + 1-line non-blocking hook in `src/engine/scanner.js` → separate `data/paper_trades_r27_groups.json` inside the **existing `3040` engine and dashboard** (zero edits to `stateMachine.js`, `paperLogger.js`, `mathIndicators.js`, `aggregator.js`, `walletAMlMonitor.js`, or `#1–#56`).
- **3 parallel paper-only books (`$1,000` start each, identical native feeds/execution/TP/SL/`MonV2`/risk, separate ledgers):**
  1. `WA_CTRL_IMMUTABLE` (untouched control mirroring live Wallet A)
  2. `WA_CH_NO_FLUSH_SHORT_M15` (blocks `STRONG_SHORT`/`FLIP_SHORT` **only** when `computeSystemicBreadth` has `activeCount >= 20 && flushBreadthPct >= 30%`, **fail-open if breadth invalid**, zero fake `33.3%`)
  3. *(Telemetry-only until feeds exist)* `WA_CH_SL_A_EXPERIMENTAL` & `WA_CH_SL_B_EXPERIMENTAL` stay `BLOCKED_MISSING_DATA` until exact `15m` spot/perp taker CVD, `spotQv15m`, guaranteed `4h`/`1h` OI, non-top-18 `2%..12%` scan, and `BTC 1h/4h` are logged.
- **Specific owner approval needed:** (a) approve adding `shadowWalletAR27.js` + 1-line hook in `scanner.js` (paper-only, zero real trades/credentials/API keys) and (b) confirm whether you also want passive logging of the missing `SL_A`/`SL_B` fields for fresh 2027 evaluation.

**Files:** [breadth_r28_exact.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r28_breadth_parity/breadth_r28_exact.mjs), [01_r28_30d_breadth_parity_diag.mjs](file:///Users/tenebrisx/Downloads/token-scanner/research/vanilla_timing_lab/long_trigger_lab_r28_breadth_parity/01_r28_30d_breadth_parity_diag.mjs), `r28_30d_breadth_parity.json`, `protected_hashes_{before,after}.json`.
