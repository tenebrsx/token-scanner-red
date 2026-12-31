# Signal Remodel Lab — Trade Reviewer v3 Autopsy Log

**Baseline Control (`v3-0`):** Reproduces v2 Config 2 (`ML Top25% L + SQ_BLEED`, `10s`, `Pace2`, `RND-Tie`, Equal `1.0x`, Market).
- Verified `v3-0`: REAL `+138.5%` (MaxDD `33.2%`, PF `1.10`, `2009` trades) | STRESS `+30.7%` (MaxDD `40.9%`, PF `1.04`).

## Incremental Ablation Verdict
- **v3-A (Low-ATR Tie-Break):** REAL `+129.0%` / MaxDD `37.1%` / PF `1.10` | STRESS `+26.2%` / MaxDD `44.2%` / PF `1.04`.
- **v3-B (+ Causal Inverse-Vol Sizing `[0.35x–1.50x]`):** REAL `+108.7%` / MaxDD `42.2%` / PF `1.10` | STRESS `+29.6%` / MaxDD `47.8%` / PF `1.04`.
- **v3-C (+ Passive Maker Dip `-1.0%`, 4b TTL):** REAL `+5.5%` / MaxDD `41.0%` / PF `1.04` / Fill `68.8%` | STRESS `-24.0%` / MaxDD `50.2%` / PF `0.99`.
- **v3-D (+ Dedicated Short Reserve `8L/2S`, Dip `-1.0%`):** REAL `-0.4%` / MaxDD `39.5%` / PF `1.02` / Fill `68.8%` | STRESS `-27.1%` / MaxDD `50.0%` / PF `0.97`.
- **v3-E (+ Aggressive Dip `-1.5%`, `8L/2S`, 4b TTL):** REAL `+17.4%` / MaxDD `26.5%` / PF `1.05` / Fill `55.4%` | STRESS `-11.2%` / MaxDD `37.2%` / PF `1.00`.

## Adverse Selection Findings (REAL)
- **v3-C (`-1.0%` dip):** Fill `68.8%`, Missed V-Bounce `52.9%` (missed avg mkt `+3.21%` vs filled avg mkt `-1.07%`, filled avg lim `+0.13%`), WR delta vs all mkt `-1.2%`.
- **v3-D (`-1.0%` dip, `8L/2S`):** Fill `68.8%`, Missed V-Bounce `53.7%` (missed avg mkt `+3.40%` vs filled avg mkt `-1.23%`, filled avg lim `-0.02%`), WR delta vs all mkt `-1.5%`.
- **v3-E (`-1.5%` dip, `8L/2S`):** Fill `55.4%`, Missed V-Bounce `50.8%` (missed avg mkt `+2.68%` vs filled avg mkt `-1.43%`, filled avg lim `+0.13%`), WR delta vs all mkt `-2.0%`.

## Target Check (`STRESS PF > 1.12` and `MaxDD < 25%`)
- Best STRESS variant: **v3-0: Control (RND-Tie, 1.0x, Mkt, 10s)** -> STRESS PF `1.04` (FAIL), REAL MaxDD `33.2%` / STRESS MaxDD `40.9%` (FAIL).
