# R26 Archive & Retraction Ledger (Prior Misleading / Buggy Claims)

**Date:** 2026-12-29 AST  
**Policy:** Append-only archive documenting prior bugs, retractions, and downgraded claims **without deleting or overwriting any earlier report or evidence file**.

| Origin | Claim / Artifact | Issue Found in QA Autopsy | R26 Status |
|---|---|---|---|
| **R21 / R22 / R23 / R24 / R25** | `C6_LIQ25K` (`qvEn >= $25k`) `+2.567%` (`24m`), `Q4 +0.133%`, `V5` `+$655.87`, `U6` `$1,353.22` | `qvEn = d.bv[eIdx] * ep` uses the **entire future fill-minute volume** (unknown at entry open `eIdx`). | **DIAGNOSTIC / HINDSIGHT ONLY — NOT EXECUTABLE** |
| **R25 `04`** | `simLong48` limit-pullback arms (`E5/E6/E7`, `U3/U4`, `U5` limit) | Limit crossed in bar `k` set `eIdx = k + 1` at `ep = min(o[k], limPx)`, **silently skipping bar `k`'s adverse wick/stop risk**. | **RETRACTED AS EXACT — RETESTED W/ FILL-BAR SL IN `engine_r26_exact.mjs`** |
| **R25 `03` / `04`** | `pfWick` / `pfMtm` ("exact 1m MTM") | Used **5-minute worst-wick buckets** and checked every **30 minutes** (not true synchronized `1m` MTM); `U6` combined R21 rows with **empty `mtmW: []`**. | **DOWNGRADED TO COARSE DIAGNOSTIC** |
| **R25 `04`** | `p2x` fallback `rM.tot - 0.4` | Approximated missing `2×` cost stress instead of censoring/re-simulating. | **REMOVED — ZERO STRESS FALLBACKS IN R26** |
| **R25 `01`** | `simOneArm` funding after `TP1` | Accrued funding on **full `qty0` even after `50%` `TP1` scale-out** (`qtyRem` should be `0.5 × qty0`), used `<= exitTs` cumulative index boundary instead of `< exitTs`. | **FIXED IN `engine_r26_exact.mjs` (UNIT TEST 1 & 3)** |
| **R25 `01`** | "`+1.446%` saved per cut" | `+1.446%` is the **mean** saved per `MonV2` cut across `1,152` paired `15m` trades (`+1,665%` summed standalone deltas) — **NOT** every individual cut and **NOT** a compounded portfolio return. | **CLARIFIED** |
| **R25 `04b`** | `U5_SIMPLE_RULE` (`rsi<=55 && fr<=1bp && oiChg4<=0`) | `100%` `CAPITULATION_FLIP` (**`0` `STRONG_LONG`s!**); `H2_25` negative (`-0.485%`), full `15m` `2×` cost (`-0.025%`) & `exTop5` (`-0.175%`) negative; only `36` trades in `30d`; post-hoc feature selection on mined data; missing `oi` could default in `stateMachine.js`. | **WATCH-ONLY (DO NOT COLLAPSE R26 INTO `CAPITULATION_FLIP`)** |
| **R24 / R25** | `hires_s3` `May–Nov 2026` called "OOS / independent" | Overlaps R16, R17, R20 experiments and uses `index1m`, NOT tradable `spot1m`. | **OVERLAPPING DIAGNOSTIC — NOT A FRESH HOLDOUT** |
| **R24 / R25** | `V0_CTRL_A` "`58–63%` WR" paper parity | Produced by `0.12%` RT / `0%` stop slip grading `BE` stops at `99.9% WR` (+`1.83%`); collapses to `45.6–46.7% WR` & `-1.15%..-1.40%` under `R40+SL2`. | **CONFIRMED PAPER-PARITY ARTIFACT** |
| **R25** | `U2/U4` Ridge(13) ML gate, `#55 SS_INV_LONG_LIM10_8H`, `ShortClue` | Failed `1,000`-draw random-half null (`randP=0.959/0.932/0.428/0.200`) or lost sharply on `15m` (`-1.328%`, `-0.717%`) and `30d` (`-2.201%`). | **KILLED / ARCHIVED** |
| **R24 / R25** | `W0` / `L1` "exact live Control A" | Reused `evaluateToken()` on exact `1m` rolling bars, **NOT** the full `auto`-mesh aggregator / `top-18 |chg24|` scanner queue / live order book depth / async race timing. | **FIXED IN R26 (`top-18` VS BROAD ROSTER SEPARATED)** |
