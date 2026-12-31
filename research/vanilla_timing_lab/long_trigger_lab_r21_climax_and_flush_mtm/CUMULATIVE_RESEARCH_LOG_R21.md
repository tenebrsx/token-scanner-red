# Cumulative Research Log — Through Long / Short R21

**Updated:** 2026-12-29 AST (`long_trigger_lab_r21_climax_and_flush_mtm`)  
**Trial ledger:** **`701` global / `570` Long** (`699 / 568` post-R20 + `2` variants).  
**Status:** `COMBO (C6_12H_FNG_LT40 + R20C_12H_FV)` = `STRONGEST_BORROW_FREE_FORWARD_SHADOW_CANDIDATE` (`DSR = 0.391` vs `N=701` / `T=21m` -> NOT `PROMOTED_LIVE` yet!).

## Key Milestones (R21)
1. **First Full `21`-Month Unified Exact `1m` + Exact `1m` MTM Replay (`463` coins, `137,678,314` bars, `0` funding conflicts):**
   - `C6_12H_FNG_LT40`: `n=907`, `230c`, **`0` liqs**, `WR=60.5%`, **`PF=1.93`**, **`+3.333%`** (`2×=+2.93%`, `3×=+2.52%`, `+2m=+3.27%`), `boot p=0.014`, **`5/5` sub-periods positive AND `FNG < 40` beat `>= 40` in `5/5`**, `exTop10=+1.836%`, `PF2=$1,330.55` (`DD=6.49%/6.56%`, `d10=$1,002.18`).
   - `R20C_12H_FV` (`prevNorm8h >= -5 bps`): `n=318`, `175c`, `3` liqs (removed `TNSR`/`LPT`!), `WR=64.8%`, **`PF=1.38`**, **`+2.278%`** (`med=+5.36%`, `2×=+1.89%`, `3×=+1.50%`, `+2m=+1.86%`), `boot p=0.004`, **`5/5` sub-periods positive**, `exTop10=+0.165%`, `PF2=$1,146.30` (`DD=3.39%/3.47%`, `d10=$1,012.15`).
   - `R20C_24H_FV_NB` (neighborhood clue): `n=315`, `7` liqs, `WR=68.6%`, `PF=1.51`, `+3.528%` (`med=+8.18%`, `boot p=0.002`, `exTop10=+1.367%`, `5/5` positive!).
   - **`COMBO` (`r = +0.245`):** **`PF2 = $1,473.15` (`+47.3%`, `DD=5.20%/5.22%`, `16/21` green months, `SR_ann = 2.28`, `d5 = $1,231.76`), `PF3 = $1,709.73` (`+71.0%`, `d5 = $1,347.64`)**.
2. **Public Binance Margin Eligibility Checked (Read-Only, `0` Keys):** `13/14` notable R19 `DN_CARRY_80BP` coins are `isMarginTradingAllowed === true`; `3` live `basis < -1%` candidates (`FRAXUSDT`, `IDUSDT`, `ZRXUSDT`) with `10.3–31.5 bps` 2-leg half-spread. Actual borrow inventory & live APR remain unverified.
3. **Massive Untested Opportunity Noticed:** **`2026-09-28 .. 2026-12-26`** (`329` coins in `token_scanner_30d_1m_coins` + `25` alts in `hires_s3` Oct–Dec 2026!) was **NOT** inside our `2025-01 .. 2026-09` `21`-month replay — making **`R22`** an immediate **brand-new untouched `3`-month `1m` out-of-sample test** for `C6_12H_FNG_LT40`, `R20C_12H_FV`, `R20C_24H_FV`, and `COMBO`!
