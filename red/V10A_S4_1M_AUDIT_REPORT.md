# Red-Team Part 15: Native 1-Minute `EUPHORIA_S4` Queue-Clearance & Net-Directional Exposure Audit

**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  
**Objective:** Verify whether `EUPHORIA_S4` (`+0.25*ATR14`, `4h` TTL) survives native 1-minute bar replay with strict `5 bps` queue clearance and minute-by-minute SL ordering—and audit whether capping single-direction net exposure (`100%`, `115%`, `130%` vs. `150%` uncapped) improves `v10-A` tail risk.

## 1. Native 1-Minute `EUPHORIA_S4` Granularity & Queue-Clearance Diagnostics

- **1m Bar Coverage on `15m` S4 Fills:** `64/64` (`100.0%`)
- **Failed Exact 1m Touch (`high > lim_px`):** `0` | **Failed Strict `5 bps` Queue Clearance (`high >= lim_px * 1.0005`):** `0`
- **Same-Bar `SL_FBAR` Whipsaws:** `15m` = `3` | `1m-TOUCH` = `3` | `1m-Q5` = `3` (new intra-bar whipsaws = `0`, false pessimistic 15m `SL_FBAR` resolved on 1m = `0`)

| S4 Execution Granularity | N | WR (STR) | PF (STR) | Breakeven | REAL (25b) | STRESS (50b) | BRUTAL (120b) | MaxDD (STR) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| S4-15M (Baseline 15m high > lim) | 64 | 46.9% | 1.36 | +254.2b | +15.0% | +13.2% | +8.2% | 8.97% |
| S4-1M-TOUCH (1m high > lim + 1m SL order) | 64 | 46.9% | 1.36 | +254.2b | +15.0% | +13.2% | +8.2% | 8.97% |
| S4-1M-Q5 (1m >= 5 bps thru + 1m SL order) | 64 | 45.3% | 1.35 | +253.4b | +14.9% | +13.1% | +8.2% | 8.97% |

## 2. Full `v10-A` Portfolio Audit: `1m` Queue Clearance & Net-Directional Exposure Caps (`seed=123`)

| Configuration | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Peak Gross | Peak Net-S | Peak Net-L | Net Cap T/B |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| V10-0: Control Anchor (S4-15M, Uncapped Net) | 456 | +226.9% | +187.2% | 11.82% | +11.88 | +3.21 | +117.0% | 149% | 64% | 132% | 0/0 |
| V10-1M-T: S4-1M-TOUCH (Uncapped Net 150%) | 456 | +232.8% | +192.4% | 11.82% | +12.19 | +3.25 | +121.0% | 149% | 64% | 132% | 0/0 |
| V10-1M-Q5: S4-1M-Q5 5b (Uncapped Net 150%) | 456 | +232.6% | +192.3% | 11.82% | +12.18 | +3.25 | +120.9% | 149% | 64% | 132% | 0/0 |
| V10-Q5-N130: S4-1M-Q5 + 130% Net-Side Cap | 456 | +233.2% | +192.8% | 11.63% | +12.41 | +3.25 | +121.4% | 148% | 64% | 130% | 1/0 |
| V10-Q5-N115: S4-1M-Q5 + 115% Net-Side Cap | 455 | +240.1% | +199.0% | 9.87% | +15.06 | +3.33 | +126.3% | 134% | 64% | 115% | 1/5 |
| V10-Q5-N100: S4-1M-Q5 + 100% Net-Side Cap | 455 | +243.3% | +202.0% | 9.87% | +15.26 | +3.35 | +128.8% | 124% | 64% | 100% | 4/5 |

## 3. 20-Seed Monte Carlo Stability (`seeds 100..119`)

| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Peak Net-S Med [Max] | Peak Net-L Med [Max] | Wins vs Q5 (STR/Calm/BRUT) |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| V10-0: Control Anchor (S4-15M, Uncapped Net) | +176.3% [+150.9% .. +198.5%] | 11.13% [11.89%] | +11.82 | +108.9% | 64.3% [64.4%] | 131.9% [136.3%] | — |
| V10-1M-T: S4-1M-TOUCH (Uncapped Net 150%) | +181.3% [+153.7% .. +203.5%] | 11.13% [11.89%] | +12.02 | +112.6% | 64.3% [64.4%] | 132.2% [137.7%] | — |
| V10-1M-Q5: S4-1M-Q5 5b (Uncapped Net 150%) | +181.1% [+153.6% .. +203.4%] | 11.13% [11.89%] | +12.01 | +112.5% | 64.3% [64.4%] | 132.2% [137.7%] | **BASE-Q5** |
| V10-Q5-N130: S4-1M-Q5 + 130% Net-Side Cap | +181.8% [+153.6% .. +202.3%] | 10.92% [11.76%] | +12.29 | +113.0% | 64.3% [64.4%] | 130.0% [130.0%] | **10/20 / 14/20 / 10/20** |
| V10-Q5-N115: S4-1M-Q5 + 115% Net-Side Cap | +182.8% [+155.5% .. +202.2%] | 10.19% [10.86%] | +13.46 | +113.8% | 64.3% [64.4%] | 115.0% [115.0%] | **17/20 / 20/20 / 19/20** |
| V10-Q5-N100: S4-1M-Q5 + 100% Net-Side Cap | +186.1% [+159.4% .. +208.2%] | 10.15% [10.86%] | +13.75 | +117.9% | 64.3% [64.4%] | 100.0% [100.0%] | **20/20 / 20/20 / 20/20** |

## 4. Honest Verdict & Next Research Observation

- **`EUPHORIA_S4` 1-Minute Audit — 100% CLEAN PASS:** Every single `15m` S4 fill (`64/64`) had native 1m coverage, cleared strict `5 bps` queue-clearance (`0/64` failed), and incurred **`0` new intra-bar whipsaws** (`SL_FBAR = 3` on both 15m and 1m). Standalone `S4-1M-Q5` held `+13.1%` STRESS (`+253.4b` BE, `8.97%` MaxDD), and exact 1m fill timing lifted the full `v10-A` stack slightly (`+187.2%` -> **`+192.3%`** STRESS, `MC20` Med `+176.3%` -> **`+181.1%`**).
- **Net-Directional Exposure Discovery — Net-Long, Not Net-Short:** Contrary to our initial hypothesis, peak **net-short** (`SQ_BLEED + EUPHORIA_S4`) never exceeded **`64.4%`** across all 15 OOS months and 20 seeds because bear-dump shorts (`SQ_BLEED`) and euphoria blowoff shorts (`EUPHORIA_S4`) fire in opposite market regimes. Instead, **net-long** (`FLUSH_L + INV8H`) stacked to **`132%`–`137.7%`** during multi-wave BTC capitulation cascades.
- **`100%` Net-Side Cap (`V10-Q5-N100`) — Unanimous `20/20` Upgrade (with One Honest Caveat):** Capping single-direction net exposure at `100%` (while keeping gross cap at `150%`) triggered only `4` trims and `5` blocks out of `455` trades, yet cut MaxDD by **`-1.95 pts`** (`11.82%` -> **`9.87%`**; `MC20` Max DD `11.89%` -> **`10.86%`**), pushed `STRESS` past **`+200%`** (`+202.0%` `seed=123`, `+186.1%` `MC20` Med), lifted Calmar to **`+15.26`** (`+13.75` `MC20` Med), and won **`20/20` STRESS / `20/20` Calmar / `20/20` BRUTAL** over uncapped `V10-1M-Q5`. **Caveat:** Because `N100` only intervenes on ~9 events across 15 months, it should be verified for concentration stability (`Drop Top-1M` / `Drop Top-3C`) and a quick 2,000-trial block bootstrap before updating the frozen `v10UnifiedEngine.js` default.

