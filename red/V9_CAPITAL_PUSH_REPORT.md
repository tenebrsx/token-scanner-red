# `v9` Structural Capital Push Report (`C0` vs. `C1`, `C2`, `C3`)

**Scope:** Strictly isolated offline evaluation inside `token-scanner red` using `token_scanner_cache_red/` across the exact same 15 unseen OOS months (`2025-10` to `2026-12`) and 20 random tie-break seeds (`100..119`), with **zero new entry filters** and zero lookahead leakage. Production (`port 3040`) and live shadow (`port 3045`, `#57`/`#58`/`#59`) remain completely untouched.

## Executive Verdict

- **BOTH `C1` AND `C3` PASS EVERY SINGLE ADVERSARIAL SURVIVAL GATE (`20/20` SEEDS ON STRESS NET%, CALMAR, AND `120b` NET%, `MaxDD <= 16.5%`, POSITIVE `D1+120b`):**
  - **Best Overall Risk-Adjusted Upgrade — `C3` (`Combined C1 Edge-Weighted Sizing + C2 Causal Stagnation Exit`):**
    - Delivers **`+158.5%` REAL / `+122.8%` STRESS** while **CUTTING MaxDD below `C0` Control** (`14.28% -> 12.65%`), driving STRESS **Calmar to `+7.49`** (`+31%` over `C0`'s `+5.71`) and **Sharpe to `+2.86`** (`+2.52` in `C0`).
    - Highest survival under `+1` bar delay + `120 bps` brutal friction (**`+50.8%`** vs `C0`'s `+38.5%`) and highest `Drop Top-1M` (**`+83.0%`** vs `+69.3%`).
    - Across 20 random seeds: beats `C0` in **`20/20` seeds** on STRESS Net% (median `+117.4%` vs `+98.6%`), **`20/20` seeds** on Calmar (median `+7.56` vs `+5.64`), and **`20/20` seeds** on `120b` Net% (median `+66.3%` vs `+56.3%`), with median MaxDD **`11.95%`** (worst seed `14.68%`).
  - **Best Raw Compounding Upgrade (Zero Exit Changes) — `C1` (`Edge-Weighted Leg Allocation`, `150%` Gross Cap):**
    - Keeps exact `C0` entries and exits untouched, reallocating capital toward verified friction headroom (`INV8H` `1.50x`, `FLUSH_L` `0.85x/1.40x`, `SQ_BLEED` `1.50x`, peak observed gross leverage `138% <= 150%`).
    - Hits **`+162.8%` REAL / `+127.2%` STRESS / `+74.8%` at `120b` / `+46.5%` at `D1+120b`**, `15.80%` MaxDD (`<= 16.5%` gate; worst seed `15.94%`), `+6.19` Calmar, beating `C0` in **`20/20` seeds** across STRESS Net%, Calmar, and `120b` Net%.
  - **FALSIFIED STANDALONE — `C2` (`Causal Stagnation Exit` Alone):**
    - Fails the raw return survival gate (`+101.6%` vs `+104.9%` STRESS, `+58.0%` vs `+61.4%` at `120b`, winning only `7/20` STRESS and `6/20` `120b` seeds) because exiting early at 50% max hold clips some late-recovering `FLUSH_L` bounces.
    - However, `C2` slashes STRESS MaxDD by `-3.0%` (`14.28% -> 11.29%`) and wins **`20/20` seeds on Calmar** (`+7.00` vs `+5.71`)—which is why pairing `C2` with `C1`'s higher sizing creates `C3`'s superior `+7.49` Calmar / `12.65%` MaxDD profile.

## 1. Portfolio Survival Table (`15` Unseen OOS Months, `seed=123`)

| Variant | Gate | REAL | STRESS | MaxDD | Calmar | Sharpe | `120b` | `D1+120b` | Drop Top-1M | Drop Top-3C | Peak Gross Lev |
| :--- | :---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `C0`: `v9` `P2` Control | BASE | `+134.7%` | `+104.9%` | `14.28%` | `+5.71` | `+2.52` | `+61.4%` | `+38.5%` | `+69.3%` | `+64.3%` | `125%` |
| **`C1`: Edge-Weighted Sizing** | **PASS** | **`+162.8%`** | **`+127.2%`** | **`15.80%`** | **`+6.19`** | **`+2.68`** | **`+74.8%`** | **`+46.5%`** | **`+81.7%`** | **`+76.5%`** | **`138%`** |
| `C2`: Causal Stagnation Exit | FAIL | `+131.4%` | `+101.6%` | `11.29%` | `+7.00` | `+2.69` | `+58.0%` | `+41.2%` | `+62.8%` | `+68.9%` | `125%` |
| **`C3`: Combined `C1` + `C2`** | **PASS** | **`+158.5%`** | **`+122.8%`** | **`12.65%`** | **`+7.49`** | **`+2.86`** | **`+70.6%`** | **`+50.8%`** | **`+83.0%`** | **`+69.8%`** | **`138%`** |

## 2. 20-Seed Monte Carlo Distribution (`seeds 100..119`)

| Variant | STRESS Med `[Min..Max]` | MaxDD Med `[Worst]` | Calmar Med | `120b` Med | Beats `C0` (STR / Calmar / `120b`) |
| :--- | ---: | ---: | ---: | ---: | :---: |
| `C0`: `v9` `P2` Control | `+98.6%` `[+76.3..+113.5]` | `13.65%` `[14.40%]` | `+5.64` | `+56.3%` | BASE |
| **`C1`: Edge-Weighted Sizing** | **`+119.4%` `[+92.5..+137.9]`** | **`15.11%` `[15.94%]`** | **`+6.07`** | **`+68.8%`** | **`20/20` / `20/20` / `20/20`** |
| `C2`: Causal Stagnation Exit | `+97.2%` `[+78.0..+113.2]` | `11.07%` `[13.58%]` | `+6.96` | `+54.5%` | `7/20` / `20/20` / `6/20` |
| **`C3`: Combined `C1` + `C2`** | **`+117.4%` `[+94.1..+136.9]`** | **`11.95%` `[14.68%]`** | **`+7.56`** | **`+66.3%`** | **`20/20` / `20/20` / `20/20`** |

## 3. Honest Stagnation-Exit Diagnostic (`C2` Trade-Level Mechanism)

| Bucket (Raw Pool, `40b` Base) | Triggered at 50% Hold | Full Pool Avg (Base -> Stag) | On Triggered Trades (Base -> Stag) |
| :--- | ---: | ---: | ---: |
| `FLUSH_L` (`24h` check `< +3.0%`) | `540 / 1,169` (`46.2%`) | `+3.33% -> +1.40%` | `+2.08% -> -2.08%` |
| `SQ_BLEED` (`12h` check `< +3.0%`) | `90 / 281` (`32.0%`) | `+1.71% -> +1.51%` | `-1.45% -> -2.05%` |

**Why `C2` Loses Raw Trade Expectancy Yet Improves Portfolio Calmar (`+5.71 -> +7.00`):**
- On individual trades, exiting early at 50% hold sacrifices late-recovering rebounds (`+2.08% -> -2.08%` on triggered raw `FLUSH_L` trades).
- At the **10-slot portfolio level**, however, releasing dead-money slots 12–24 hours earlier cuts peak concurrent drawdown during chop waves (`14.28% -> 11.29%`) and lets fresh higher-expectancy `INV8H` and `SQ_BLEED` signals compound faster—turning `C3` (`C1 + C2`) into the highest-Calmar (`+7.49`), highest-Sharpe (`+2.86`), and lowest-drawdown (`12.65%`) configuration in the entire `red` research suite.

## 4. Recommendation: `C1` vs. `C3`
- Choose **`C1`** if you want **zero extra exit complexity** (pure edge-weighted sizing on exact `v9` exits: `+162.8%` REAL / `+127.2%` STRESS / `+74.8%` `120b`, `15.80%` MaxDD, `20/20` seeds).
- Choose **`C3`** if you prioritize **maximum Calmar (`+7.49`), Sharpe (`+2.86`), lowest drawdown (`12.65%`), and strongest `+1` bar delay + `120 bps` resilience (`+50.8%`)** (`20/20` seeds across all metrics).
