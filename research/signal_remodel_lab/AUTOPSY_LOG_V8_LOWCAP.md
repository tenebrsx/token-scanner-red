# Trade Reviewer v8 Low-Cap Universe Expansion — Autopsy Log

**Date:** 2026-12-30  
**Scope:** 15 unseen OOS months (`2025-10` to `2026-12`) on `v7-A2-0` (`FLUSH_L 1.0x` + `SQ_BLEED 1.5x`, `CALM_L` disabled, `10s`, `Pace2`).  
**Verdict:** **KEEP v7-A2-0 ($5M / 200b)**

## Key Findings

1. **Control Verification (`v8-0`):** Exact match to `v7-A2-0` (`+80.9%` REAL / `+53.0%` STRESS, `22.1%` STRESS MaxDD, `1.21` STRESS PF, `423` trades). Under `LOWCAP_STRESS` (`120 bps` RT), `v8-0` still prints `+15.6%` Net (`PF 1.09`, `MaxDD 31.0%`).
2. **Sub-$5M Low-Cap Contribution (`$1.5M–$5M` Tier):**
   - `v8-A` (`$1.5M`, `>=200b`) at `STRESS 70b`: sub-`$5M` tier executed `30` trades (`25L/5S`), `WR 36.7%`, `Avg -2.74%`, `PF 0.48`, `BE -204 bps`, Net `$-92.9`. Overall portfolio: `+27.6%` Net (`MaxDD 26.9%`, `PF 1.11`).
   - `v8-B` (`$1.5M`, `>=96b`) at `STRESS 70b`: sub-`$5M` tier executed `29` trades (`24L/5S`), `PF 0.52`, Net `$-86.8`. Fresh listings (`96–199` bars): `2` trades, `WR 0.0%`, `Avg -9.68%`, `PF 0.00`, Net `$-31.2`.
   - `v8-C` (Liquidity-Guarded `>= $50k` 15m bar vol + volume-scaled slippage) at `STRESS 70b`: sub-`$5M` tier executed `19` trades (avg extra slippage `+7.6 bps`), `PF 0.49`, Net `$-76.0`. At `LOWCAP_STRESS 120b`: sub-`$5M` tier `PF 0.44`, Net `$-70.5`, overall `-2.4%` Net (`PF 1.02`, `MaxDD 33.8%`).
3. **Production Takeaway for `#57` & `#58`:** Keep live port `3045` (`#57` and `#58`) untouched unless low-cap expansion demonstrably improves `STRESS` and `LOWCAP_STRESS` Calmar & PF without eroding the `123 bps` `SQ_BLEED` liquidity ceiling.
