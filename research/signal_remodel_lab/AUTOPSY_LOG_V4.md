# Signal Remodel Lab — Trade Reviewer v4 Autopsy Log

**Control (`v4-0`):** REAL `+138.5%` / MaxDD `33.2%` / PF `1.10` / `2009` trades | STRESS `+30.7%` / MaxDD `40.9%` / PF `1.04`.

## Variant Verdicts
- **v4-A (+0.75% Buy-Stop Confirm, 4b TTL):** REAL `+137.5%` / MaxDD `30.5%` / Calmar `+3.35` / PF `1.11` | STRESS `+40.4%` / MaxDD `42.5%` / PF `1.05`.
- **v4-B (BTC Macro-Flush Long Throttle):** REAL `+110.8%` / MaxDD `43.9%` / Calmar `+1.90` / PF `1.09` | STRESS `+17.1%` / MaxDD `50.3%` / PF `1.04`.
- **v4-C (Causal BE Ratchet +6% -> +0.6%):** REAL `-53.3%` / MaxDD `70.5%` / Calmar `-0.66` / PF `0.94` | STRESS `-76.1%` / MaxDD `83.5%` / PF `0.87`.
- **v4-D (Combined Stop + BTC Throttle + BE):** REAL `-3.8%` / MaxDD `44.1%` / Calmar `-0.07` / PF `1.02` | STRESS `-44.3%` / MaxDD `60.7%` / PF `0.94`.

## Confirmation Stop Audit (`v4-A`, REAL 0.40% RT)
- Placed: `2092` | Triggered: `1507` (`72.0%`) | Expired: `585`.
- Triggered signals: Avg Stop-Entry `+0.57%` (WR `41.7%`) | Avg Market `+1.38%`.
- Expired signals: Avg Market `-2.26%` (WR `31.8%`).
- Fill-bar SL hit rate: `10` trades (`0.66%` of triggered).

## BTC Macro-Flush Throttle Audit (`v4-B`)
- Full Top25% Pool blocked: `1169` (`19.1%`) -> Counterfactual REAL Avg `+3.33%`, WR `65.0%`, PF `2.03`.
- Portfolio-eligible blocked: `935` -> Counterfactual REAL Avg `+2.97%`, WR `63.6%`, PF `1.87` (STRESS Avg `+2.67%`, PF `1.76`).

## Worst Drawdown Months Check (`2026-01` & `2026-10`, REAL USD)
- `2026-01`: v4-0 `-128.1` | v4-A `-67.7` | v4-B `-112.1` | v4-C `-194.7` | v4-D `-114.2`.
- `2026-10`: v4-0 `-163.7` | v4-A `+257.4` | v4-B `+49.6` | v4-C `-155.9` | v4-D `-38.3`.

## Full Monthly OOS PnL Table (REAL USD)
```
Month    | v4-0(Ctrl) | v4-A(Stop) | v4-B(BTC)  | v4-C(BE)   | v4-D(Comb)
-------------------------------------------------------------------------
2025-10  |     +308.2 |     +279.2 |     +228.2 |     +241.7 |     +121.8
2025-11  |      -65.4 |      -69.5 |     -217.2 |     -462.6 |     -159.4
2025-12  |     +166.6 |     +101.9 |      +68.5 |      -51.7 |      +26.7
2026-01  |     -128.1 |      -67.7 |     -112.1 |     -194.7 |     -114.2
2026-02  |     +338.1 |     +142.5 |     +152.1 |      +16.0 |      -11.0
2026-03  |      -38.9 |       +9.0 |      +46.2 |      -13.7 |       +3.6
2026-04  |     +161.7 |      +29.8 |     +119.2 |       +4.6 |       +5.0
2026-05  |      +88.5 |      -45.2 |      +65.3 |      +67.2 |      +49.2
2026-06  |      +98.8 |      +75.0 |     +401.4 |       -3.3 |       +4.0
2026-07  |       -2.4 |      -91.7 |       -2.2 |       -6.1 |      -92.7
2026-08  |      +15.9 |      -60.9 |      +14.4 |      +42.6 |      -16.1
2026-09  |     +259.2 |     +232.9 |     +235.3 |      +41.0 |      +98.7
2026-10  |     -163.7 |     +257.4 |      +49.6 |     -155.9 |      -38.3
2026-11  |      -38.8 |     +298.2 |     -143.6 |      -42.1 |      +59.5
2026-12  |     +385.1 |     +283.9 |     +202.7 |      -15.8 |      +25.2
```
