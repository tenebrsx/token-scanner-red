# Unified Multi-Strategy Portfolio Synergy & `#59` Throughput/Symmetry Report (`token-scanner red`)

**Scope:** Strictly isolated offline evaluation inside `token-scanner red` using `token_scanner_cache_red/` across the exact same 15 unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage. Production (`port 3040`) and live shadow (`port 3045`, `#57`/`#58`/`#59`) remain completely untouched.

## Executive Verdict

1. **Zero Correlation Between `H2b+F3` and `#59`:**
   - Daily return correlation (STRESS): **`-0.0385`** across all calendar days and **`-0.0571`** across active trading days. The two engines are genuinely orthogonal.
2. **WINNER — `P2` (Shared 10-Slot Unified Capital Pool: `H2b+F3` + `#59`):**
   - Because `#59` fires only ~3 times/month for an 8h hold, sharing a single 10-slot equity pool produces **zero `#59` slot contention** (`45/45` fills executed; `0` blocked by slots or symbol overlap) and negligible `H2b+F3` contention (`338` executed; `2` blocked by slots, `1` by symbol overlap).
   - **Performance Jump (`seed=123`):**
     - **REAL:** `+134.7%` (vs. `P0-A` `+98.7%`, `P1` `+74.5%`)
     - **STRESS:** **`+104.9%`** Net, **`14.28%`** MaxDD (zero extra DD vs `P0-A` `14.31%`!), **`+5.71` Calmar** (`+37%` higher than `P0-A` `+4.16`), **`+2.52` Sharpe**
     - **BRUTAL (`120b`) / `D1+120b`:** **`+61.4%`** / **`+38.5%`** (vs. `P0-A` `+42.5%` / `+26.1%`)
     - **Concentration Resilience:** `Drop Top-1M` jumps to **`+69.3%`** (`+42.4%` in `P0-A`); `Drop Top-3C` nearly doubles to **`+64.3%`** (`+34.7%` in `P0-A`).
     - **20-Seed Monte Carlo (`STRESS`):** Median Net% `+98.6%`, median MaxDD `13.7%`, median Calmar `5.64` — **beats `P0-A` on Calmar in `20/20` seeds (`100%`)**.
   - **Why `P2` Beats `P1` (`70/30` Independent Sub-Accounts):** `P1` trims MaxDD to `9.54%` (`Calmar +4.83`, `Sharpe +2.20`), but traps `30%` of capital idle inside `#59`'s sub-account between rare signals, cutting `STRESS` return to `+57.8%`. `P2` dominates `P1` on Calmar (`+5.71` vs `+4.83`), Sharpe (`+2.52` vs `+2.20`), and `120b` / `D1+120b` survival.
3. **BOTH `#59` Expansions (`I1` & `I2`) Cleanly FALSIFIED — Keep `#59` Untouched at `SS -> LONG (-0.50*ATR)`:**
   - **FALSIFIED — `I1` (`-0.25*ATR` Shallow Pullback):** Adds `21` extra fills (`45 -> 66`) but degrades every risk-adjusted metric (`50b` PF `2.73 -> 1.91`, MaxDD `2.75% -> 3.79%`, `D1+120b` collapses `+12.7% -> +4.7%`).
   - **HARD FALSIFIED — `I2` (`STRONG_LONG -> SHORT` `+0.50*ATR` Bounce Fade):** Negative expectancy at every fee tier (`-1.9%` at `25b`, `-2.6%` at `50b`, `-4.9%` at `120b`, PF `0.67`). Crypto perp reversal alpha is asymmetric: exhausted short-flush air-pockets snap back violently, while strong-long breakouts continue trending through short limit orders.

## 1. Standalone Control Anchors & Multi-Strategy Portfolio Table (`15` OOS Months, `seed=123`)

*Fee alignment:* `REAL` uses `40b` taker for `H2b+F3` / `25b` maker for `#59`; `STRESS` uses `70b` / `50b`; `120b` and `D1+120b` apply `120b` brutally to both engines.

| Portfolio | REAL | STRESS | MaxDD | Calmar | Sharpe | `120b` | `D1+120b` | Drop Top-1M | Drop Top-3C | N |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `P0-A`: `H2b+F3` Standalone | `+98.7%` | `+75.4%` | `14.31%` | `+4.16` | `+2.00` | `+42.5%` | `+26.1%` | `+42.4%` | `+34.7%` | `338` |
| `P0-B`: `#59` Standalone (`-0.50*ATR`) | `+17.9%` | `+16.6%` | `2.75%` | `+4.94` | `+2.16` | `+12.9%` | `+12.7%` | `+11.7%` | `+4.2%` | `45` |
| `P1`: `70/30` Independent Blend | `+74.5%` | `+57.8%` | `9.54%` | `+4.83` | `+2.20` | `+33.6%` | `+22.1%` | `+34.5%` | `+29.3%` | `383` |
| **`P2`: Shared `10`-Slot Unified Pool** | **`+134.7%`** | **`+104.9%`** | **`14.28%`** | **`+5.71`** | **`+2.52`** | **`+61.4%`** | **`+38.5%`** | **`+69.3%`** | **`+64.3%`** | **`383`** |

**Daily Return Correlation Matrix (`STRESS`, aligned 15-month OOS grid):**
- `corr(H2b+F3, #59)` across all calendar days: **`-0.0385`**
- `corr(H2b+F3, #59)` across active trading days: **`-0.0571`**

**`P2` Slot Contention & 20-Seed Monte Carlo (`STRESS`):**
- Executed trades: `338` (`H2b+F3`) + `45/45` (`#59`).
- Blocked counts: `#59` blocked by 10-slot cap = `0`; `#59` blocked by symbol overlap = `0`; `H2b+F3` blocked by `#59` occupying a slot = `2`; `H2b+F3` blocked by `#59` same-symbol overlap = `1`.
- 20-seed MC (`seeds 100..119`): median Net% **`+98.6%`**, median MaxDD **`13.7%`**, median Calmar **`5.64`** (beats `P0-A` on Calmar in **`20/20` seeds**).

## 2. `#59` Throughput & Symmetry Check (`15` OOS Months, Strictly Causal 1m Limit)

*Rules enforced:* Resting limit order activates on bar `t+1` (`eTs`, never signal bar `sigTs`), `4h` TTL, fill-bar SL checked strictly after fill (`2%` stop slippage), `8h` max hold.

| Variant | Fills | `25b` REAL (PF) | `50b` STRESS (PF) | `100b` Maker-BRU (PF) | `120b` BRU (PF) | `D1+120b` (PF) | `50b` MaxDD |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| **`P0-B`: `SS->L` (`-0.50*ATR` Control)** | **`45`** | **`+17.9%` (`2.96`)** | **`+16.6%` (`2.73`)** | **`+14.0%` (`2.31`)** | **`+12.9%` (`2.17`)** | **`+12.7%` (`1.99`)** | **`2.75%`** |
| `I1`: `SS->L` (`-0.25*ATR` Shallow) | `66` | `+17.3%` (`2.05`) | `+15.4%` (`1.91`) | `+11.6%` (`1.65`) | `+10.2%` (`1.55`) | `+4.7%` (`1.26`) | `3.79%` |
| `I2-SL`: `SL->S` (`+0.50*ATR` Solo) | `33` | `-1.9%` (`0.87`) | `-2.6%` (`0.81`) | `-4.2%` (`0.71`) | `-4.9%` (`0.67`) | `-5.0%` (`0.67`) | `5.19%` |
| `I2-ALL`: `SS->L` + `SL->S` Combined | `78` | `+15.7%` (`1.68`) | `+13.4%` (`1.57`) | `+9.1%` (`1.37`) | `+7.4%` (`1.30`) | `+7.0%` (`1.26`) | `5.13%` |

### Adverse Selection & Falsification Autopsy

| Variant | Fill Rate | Filled Mkt (`40b`) Avg | Filled Limit (`25b`) Avg | Missed-Trade Mkt (`40b`) Avg | Verdict |
| :--- | ---: | ---: | ---: | ---: | :--- |
| `P0-B`: `SS->L` (`-0.50*ATR`) | `59.2%` (`45/76`) | `-0.59%` | **`+3.71%`** | `+5.00%` | **KEEP (Control)** |
| `I1`: `SS->L` (`-0.25*ATR`) | `86.8%` (`66/76`) | `+0.23%` | `+2.46%` | `+11.34%` | **FALSIFIED** (dilutes expectancy `-125 bps`, breaks `D1+120b`) |
| `I2-SL`: `SL->S` (`+0.50*ATR`) | `73.3%` (`33/45`) | `-3.89%` | **`-0.52%`** | `+1.68%` | **HARD FALSIFIED** (negative expectancy at all fee tiers) |

- **Why `I1` Failed:** Tightening the dip from `-0.50*ATR` to `-0.25*ATR` catches `21` shallow non-capitulation fills that drag average limit expectancy from `+3.71%` down to `+2.46%`, raise MaxDD by `+38%` (`2.75% -> 3.79%`), and cut `+1` bar delay + `120b` profit by `-63%` (`+12.7% -> +4.7%`).
- **Why `I2` Failed:** Shorting exhausted `STRONG_LONG` breakouts on a `+0.50*ATR` bounce suffers `-3.89%` average market return on filled signals — even with `+0.50*ATR` limit price improvement, filled trades still lose `-0.52%` at `25 bps`. Unlike `STRONG_SHORT` forced-liquidation air-pockets that snap back sharply, `STRONG_LONG` momentum spikes frequently trend through the `rawSl` stop.

## 3. Recommended `red` Architecture Blueprint (Frozen Offline Candidate)

Do **not** expand `#59` into `I1` or `I2`. The strongest verified, non-overfitted architecture discovered in `token-scanner red` is **`P2` (Shared 10-Slot Unified Pool)**:
- **Leg 1 (`FLUSH_L`):** `#58` ML Top-25% during BTC flush (`>= $5M` 24h vol), tiered by BTC flush severity (`0.75x` mild / `1.25x` deep `btc4h < -5% | btc24 < -8%`), `Pace2`.
- **Leg 2 (`SQ_BLEED`):** `>= $10M` 24h vol + Bounce-Fade Gate (`close[k] > close[k-3]`), `1.5x` slot size, `Pace2`.
- **Leg 3 (`#59 INV8H_L`):** `STRONG_SHORT -> LONG` (`-0.50*ATR` 4h limit, `8h` max hold), `1.0x` slot size drawing from the same 10-slot equity pool.
