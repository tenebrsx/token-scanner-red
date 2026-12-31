# Cumulative Research Log — Through Long R19

**Updated:** 2026-12-29 AST (`long_trigger_lab_r19_exante_carry_and_mtm`)  
**Trial ledger:** **`692` global / `561` Long** (`684 / 553` post-R18 + `6` Cycle 1 + `2` Cycle 2).  
**Status:** Standalone Strong Long = `NO_LIVE_PROMOTION`. New cash-and-carry discovery `DN_CARRY` (`entryBasis < -1%`) = `PROMISING_BLOCKED_ON_BORROW_DATA`.

## What R19 Proved (Compound on Top of R1–R18)

1. **R18's `fund > 2%` tail is officially DEAD as an unhedged Long signal:** On `178` coins / `93,520,581` `1m` bars with ALL 4 Dot QA fixes + exact `1m` MTM kill, **all 5 strictly ex-ante `prevNorm8h` arms (`C1–C5`) hit the permanent `15%` kill**, and `C1–C3` relied on **`TNSRUSDT` alone (`+$136..+$226`)**.
2. **Textbook No-Arbitrage Equilibrium Exposed:** At `prevNorm8h <= -2.0%/8h` (`n=96`), Long earns `fund = +6.530%` and loses `dir = -6.526%` (`tot = +0.004%`, `med = -9.257%`). At `<= -0.8%/8h` (`C2`, `n=566`), Short earns `dir = +2.994%` and pays `fund = -3.048%` (`tot = -0.054%`). Persistent negative funding (`C4`) is a death spiral (`dir = -5.153%`, `dayT = -7.58`).
3. **`C6_LIQ_FLUSH_RECLAIM_LONG` (pure `1m` panic flush, zero funding gate):** `+0.541%` mean (`+0.469%` dir, `INV = -2.769%`, `FNG < 40 = +2.06%` vs `>= 40 = -1.36%`), **but** is really `~15` correlated market-wide flash-crash clusters (`2025-10-10 = -$250`, killed `PF3 LOW` at `21:31Z`; `2026-02-06 = +$292`; `BLESSUSDT = +$139`). Trimmed `5%` each side = `-0.851%` (`dayT = -7.01`). Keep on `WATCH_CLUSTER_CONVEXITY_ONLY` (needs cluster-level risk cap + finished-cascade wait).
4. **THE BREAKTHROUGH (Cash-and-Carry, NOT Standalone Long):** On `329` coins (`196` w/ `spot1m`, `14.26M` perp + `8.45M` spot `1m` bars, `0` missing `markByTime`), hedging the **exact same crashing entries (`-1.75% / -2.33%` unhedged)** with equal-coin-quantity `SHORT spot1m` flips them to:
   - **`DN_CARRY_30BP`:** `+1.658%` of total 2-leg cash / 48h (`dayT=+3.62`, **`+21.87%`/30d**, `wick DD=2.11%`, `drop3=+12.25%`), breakeven **`605%` APR**.
   - **`DN_CARRY_80BP`:** `+3.118%` of total 2-leg cash / 48h (`dayT=+4.12`, **`+22.76%`/30d**, `wick DD=1.99%`, `drop3=+13.00%`), **`exTop5=+1.518%` (`WR=72.1%`)**, **`liquidOnly=+4.850%` (`WR=80.6%`)**, **`1h/4h/8h` all positive**, breakeven **`1,138%` APR**.
   - **Real Mechanism Isolated:** **`entryBasis < -1%`** -> `DN_30`: **`94.23%` WR, `+4.299%`** (`n=52`); `DN_80`: **`97.87%` WR (`46/47`), `+4.867%`** (`n=47`). **`entryBasis >= -1%`** -> **`-0.037% / -0.042%` (ZERO edge!)**.
   - **Real-World Blocker:** Low-cap spot borrow inventory is often unavailable, rates spike to `300–1,000%+`, transfers halt, and `CFGUSDT` wicked `-46.28%` in basis (safe unlevered `1×` cross, lethal at `>= 3×`!). Only `30d` window — **NOT live-promotable until borrow availability & multi-month paired data are verified!**

## Open Questions for R20
1. Can we verify **real-time Binance Margin borrowability + live borrow APR + real order-book spread** on `entryBasis < -1% & prevNorm8h <= -0.3%` events (needs explicit owner approval before any network call)?
2. For **unhedged pure directional** Strong Long / Short: test **per-cluster-capped finished-cascade reclaim** (solving `C6`'s `Oct 10` blowup) and **non-funding/positive-funding structural alpha** (avoiding the `-6.5%` negative-funding bleed trap!), plus check whether `hires_s3` / any local folder has additional multi-month `spot1m` pairs for `DN_CARRY`.
3. Also note R19 `01` caveat: `pf3_2xClosed` was closed-trade exit only, and `04` `illiquid_sQvEnLt1k` missed labeling `2` trades (`sQv24 < $1M`, `sQv1m >= $1k`).
