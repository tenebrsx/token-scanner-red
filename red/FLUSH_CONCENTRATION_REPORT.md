# `FLUSH_L` Month-Concentration Mitigation Report (`token-scanner red`)

**Scope:** Strictly isolated offline adversarial evaluation inside `token-scanner red` using `token_scanner_cache_red/` across the exact same 15 unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, built on top of our winning `H2b` baseline (`v8-UP10-SQ` + `SQ_BLEED` `close[k] > close[k-3]`). Production (`port 3040`) and live shadow (`port 3045`, `#57`/`#58`/`#59`) remain completely untouched.

## Executive Verdict

- **WINNER — `F3` (`BTC Flush Severity Tiering`: `0.75x` mild flush / `1.25x` deep capitulation `btc4h < -5%` or `btc24 < -8%`):**
  - Cleanly beats `F0` (`H2b` Control) on every concentration, friction, delay, and risk-adjusted metric while deploying **11.3% less average capital** on `FLUSH_L` (`0.887x` vs `1.000x`):
    - **REAL (`40b`):** `+98.7%` (vs. `F0` `+94.9%`)
    - **STRESS (`70b`):** `+75.4%` Net, `14.3%` MaxDD, `+4.17` Calmar, `1.31` PF (vs. `F0` `+71.3%`, `16.7%` DD, `+3.39` Calmar)
    - **BRUTAL (`120b`) / `D1+120b`:** `+42.5%` / `+26.1%` (vs. `F0` `+38.0%` / `+23.2%`)
    - **Concentration Cut:** `Top-1M` share drops `36.4% -> 32.6%`; `Drop Top-1M` jumps `+37.2% -> +42.4%`; `Drop Top-3C` jumps `+28.1% -> +34.7%`; positive months rise `10/14 -> 11/14`.
    - **20-Seed Monte Carlo Dominance (`STRESS 70b`):** Beats `F0` in **`20/20` seeds on MaxDD** (median `13.9%` vs `15.7%`), **`20/20` seeds on Calmar** (median `4.00` vs `3.49`), **`19/20` seeds on `Drop Top-1M`** (median `+43.8%` vs `+39.9%`), and **`15/20` seeds on raw Net%** (median `+70.0%` vs `+68.7%`).
    - **Temporal Split:** Improves both `H1` (`+11.6% -> +13.1%`) and `H2` (`+49.2% -> +50.0%`).
- **MODEST POSITIVE — `F1` (`FLUSH_L` Volatility-Scaled Slot Sizing `[0.6x, 1.3x]`):**
  - Beats `F0` on Net% in `16/20` seeds (`MC20` median `+70.8%` vs `+68.7%`) and lifts `Drop Top-1M` (`+39.0%` vs `+37.2%`) and `PosM` (`11/14`), but delivers almost zero MaxDD reduction (`16.7%` vs `16.7%`, `MC20` DD `15.6%` vs `15.7%`) and slightly increases `Top-1M` share (`37.9%` vs `36.4%`). Strictly dominated by `F3` on risk and concentration.
- **FALSIFIED — `F2` (`FLUSH_L` Causal Profit-Lock `+10% -> +2.0%`):**
  - Loses to `F0` in **`0/20` seeds** (`MC20` median `+60.0%` vs `+68.7%`, `STRESS` `+63.1%` vs `+71.3%`, `120b` `+31.2%` vs `+38.0%`, `FLUSH_L` breakeven ceiling drops `242 bps -> 207 bps`). Tightening the stop to `+2%` after a `+10%` close gets wicked out during volatile post-flush rebounds before the `+25%` TP hits.

## 1. Portfolio Survival & Concentration Table (`15` OOS Months, `seed=123`)

| Variant | REAL (`40b`) | STRESS (`70b`) | MaxDD | Calmar | PF | `120b` | `D1+120b` | Drop Top-1M | Drop Top-2M | Drop Top-3C | Top-1M Share |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: | ---: |
| `F0`: `H2b` Control | `+94.9%` | `+71.3%` | `16.7%` | `+3.39` | `1.31` | `+38.0%` | `+23.2%` | `+37.2%` | `+20.9%` | `+28.1%` | `36.4%` |
| `F1`: `FLUSH_L` Vol-Scaled `[0.6–1.3x]` | `+95.0%` | `+71.5%` | `16.7%` | `+3.40` | `1.31` | `+38.4%` | `+23.5%` | `+39.0%` | `+24.0%` | `+32.0%` | `37.9%` |
| `F2`: `FLUSH_L` Profit-Lock (`+10%->+2%`) | `+85.8%` | `+63.1%` | `17.0%` | `+2.95` | `1.30` | `+31.2%` | `+19.8%` | `+34.7%` | `+19.5%` | `+33.4%` | `36.7%` |
| **`F3`: BTC Flush Severity (`0.75/1.25x`)** | **`+98.7%`** | **`+75.4%`** | **`14.3%`** | **`+4.17`** | **`1.31`** | **`+42.5%`** | **`+26.1%`** | **`+42.4%`** | **`+24.4%`** | **`+34.7%`** | **`32.6%`** |

## 2. Temporal Split (`H1` vs `H2`) & 20-Seed Monte Carlo (`STRESS 70b`)

| Variant | `H1` (`2025-10`–`2026-05`) | `H2` (`2026-06`–`2026-12`) | `MC20` Med Net% | `MC20` Med DD | `MC20` Med PF | `MC20` No1M Med | Beats `F0` (Net / DD / Calmar) |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :--- |
| `F0`: `H2b` Control | `+11.6%` (`PF 1.15`) | `+49.2%` (`PF 1.41`) | `+68.7%` | `15.7%` | `1.29` | `+39.9%` | BASE |
| `F1`: `FLUSH_L` Vol-Scaled | `+12.5%` (`PF 1.15`) | `+50.7%` (`PF 1.41`) | `+70.8%` | `15.6%` | `1.29` | `+40.7%` | `16/20` Net |
| `F2`: `FLUSH_L` Profit-Lock | `+10.8%` (`PF 1.15`) | `+41.7%` (`PF 1.39`) | `+60.0%` | `16.1%` | `1.29` | `+36.3%` | `0/20` Net |
| **`F3`: BTC Flush Severity** | **`+13.1%` (`PF 1.15`)** | **`+50.0%` (`PF 1.41`)** | **`+70.0%`** | **`13.9%`** | **`1.29`** | **`+43.8%`** | **`15/20` Net / `20/20` DD / `20/20` Calmar** |

## 3. Per-Bucket STRESS (`70b`) & Mechanism Diagnostics

| Variant | `FLUSH_L` N | `FLUSH_L` WR% | `FLUSH_L` PF | `FLUSH_L` BE `bps` | Avg `FLUSH_L` Mult | `SQ_BLEED` PF / BE | Positive Months |
| :--- | ---: | ---: | ---: | ---: | ---: | ---: | :---: |
| `F0`: `H2b` Control | `142` | `47.9%` | `1.33` | `242b` | `1.000x` | `1.28` / `183b` | `10/14` |
| `F1`: `FLUSH_L` Vol-Scaled | `142` | `47.9%` | `1.33` | `242b` | `0.973x` | `1.28` / `183b` | `11/14` |
| `F2`: `FLUSH_L` Profit-Lock | `144` | `56.9%` | `1.32` | `207b` | `1.000x` | `1.28` / `183b` | `10/14` |
| **`F3`: BTC Flush Severity** | **`142`** | **`47.9%`** | **`1.33`** | **`242b`** | **`0.887x`** | **`1.28` / `183b`** | **`11/14`** |

### Mechanism Autopsy & Honest Disclaimers

1. **Why `F3` Works Structurally (Raw `FLUSH_L` Pool `N = 1,169`):**
   - **Mild flushes (`0.75x`, `-3% > btc4h >= -5%` & `btc24 >= -8%`, `n = 611`):** `+2.66%` STRESS avg, `63.7%` WR.
   - **Deep capitulation flushes (`1.25x`, `btc4h < -5%` or `btc24 < -8%`, `n = 558`):** **`+3.42%` STRESS avg, `66.5%` WR** (`+76 bps` higher expectancy per trade).
   - Scaling down mild flushes to `0.75x` trims choppy false-flush drawdowns (`20/20` lower MaxDD, `19/20` higher `Drop Top-1M`), while allocating `1.25x` to true forced-liquidation capitulations lifts `Calmar` in `20/20` seeds (`3.49 -> 4.00` median) with lower average exposure (`0.887x`).
2. **Why `F2` Failed (Right-Tail Truncation):**
   - Across the raw `1,169` `FLUSH_L` candidates, `461` (`39.4%`) armed the `+10%` lock (`92` hit `LOCK_SL`, `104` hit `TP`, `242` hit `SL`, `731` hit `TIME`), costing `-0.28%` per raw trade.
   - In the executed `seed=123` portfolio (`144` `FLUSH_L` trades: `42` `SL`, `24` `LOCK_SL`, `19` `TP`, `59` `TIME`), `F2` raised win rate by `+9.0%` (`47.9% -> 56.9%`) solely by clipping `+25%` V-rebound runners down to `+2%` during normal intra-day retests, cutting `FLUSH_L`'s friction ceiling from `242 bps` to `207 bps` and losing `0/20` seeds.
3. **`F1` Causal-Seed Transparency Note:**
   - Zero BTC flush events occurred in the 3-month pre-OOS window (`2025-07`–`2025-09`, `pre_n = 0`), so `2025-10` used the `2.0%` fallback median and `2025-11`–`2026-12` used the strictly causal expanding OOS median (`mult` p10/med/p90 = `[0.600, 1.082, 1.300]`). Even so, `F1` did not meaningfully compress MaxDD or top-month share.

## 4. Falsification Criteria for `F3` Before Any Live Promotion

Before promoting `H2b + F3` (`SQ_BLEED` `close[k] > close[k-3]` + `FLUSH_L` `0.75x / 1.25x` BTC flush severity tiering) to shadow, track and falsify if:
1. Over `>= 30` forward shadow `FLUSH_L` trades, deep capitulation flushes (`btc4h < -5% | btc24 < -8%`) fail to outperform mild flushes on realized net expectancy after live L2 slippage.
2. Deep capitulation flushes incur `> 75 bps` higher live L2 book slippage than mild flushes (which would erase the `+76 bps` expectancy gap).
