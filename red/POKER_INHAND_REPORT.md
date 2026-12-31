# Red-Team Part 8: Phase 2 Poker Play — In-Hand Active Position Management Report

**Verdict:** **REJECT ALL — KEEP LOCKED `v9-UNIFIED-C3M2` UNCHANGED**  
**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  
**Control Anchor (`IH0`):** Locked `v9-UNIFIED-C3M2` (`+174.8%` REAL / `+135.7%` STRESS, `11.95%` MaxDD, `+8.70` Calmar, `+78.8%` at `120b`, `390` trades).  
**Mandatory Gates:** Must beat `IH0` on `STRESS Net% > +135.7%`, `STRESS Calmar > +8.70`, and `120b Net% > +78.8%`, stay profitable on `D1+120b > 0%`, keep `STRESS MaxDD <= 12.5%`, and win **20/20 random seeds** across STRESS Net%, Calmar, and `120b` Net%.

## 1. Portfolio Performance & Adversarial Stress Comparison (`seed=123`)

| Variant | Gate | N | REAL (40b) | STRESS (70b) | MaxDD | Calmar | Sharpe | BRUTAL (120b) | D1+120b | Drop Top-1M | Drop Top-3C | Peak Lev |
| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |
| IH0: v9-UNIFIED-C3M2 Control | **BASE** | 390 | +174.8% | +135.7% | 11.95% | +8.70 | +2.90 | +78.8% | +55.7% | +86.0% | +85.3% | 149% |
| IH1: 50% Pot-Banking + BE Ratchet | **FAIL** | 392 | +137.7% | +103.6% | 13.29% | +6.06 | +2.75 | +54.2% | +29.3% | +56.5% | +51.4% | 150% |
| IH2: Early Fold on BTC Breakdown | **FAIL** | 390 | +159.6% | +122.5% | 10.04% | +9.41 | +2.70 | +68.7% | +45.9% | +84.6% | +65.0% | 123% |
| IH3: 2-Tranche SQ_BLEED (fr>0) | **FAIL** | 390 | +130.9% | +105.5% | 12.48% | +6.57 | +2.94 | +65.9% | +50.7% | +64.8% | +57.7% | 143% |
| IH3b: 2-Tranche SQ_BLEED (no fr) | **FAIL** | 390 | +150.4% | +120.4% | 12.48% | +7.44 | +3.03 | +74.6% | +46.1% | +72.7% | +81.1% | 143% |

## 2. 20-Seed Monte Carlo Tie-Break Stability (`seeds 100..119`)

| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | 120b Med | Seed Wins vs IH0 (STR / Calm / 120b) |
| :--- | :---: | :---: | :---: | :---: | :---: |
| IH0: v9-UNIFIED-C3M2 Control | +128.5% [+103.0% .. +148.8%] | 11.60% [14.38%] | +8.54 | +73.5% | **BASE** |
| IH1: 50% Pot-Banking + BE Ratchet | +103.9% [+76.3% .. +120.2%] | 13.50% [17.79%] | +5.96 | +54.5% | **0/20 / 0/20 / 0/20** |
| IH2: Early Fold on BTC Breakdown | +110.0% [+88.0% .. +120.8%] | 10.48% [13.44%] | +8.03 | +59.3% | **0/20 / 3/20 / 0/20** |
| IH3: 2-Tranche SQ_BLEED (fr>0) | +99.4% [+78.0% .. +117.1%] | 12.46% [12.69%] | +6.19 | +61.1% | **0/20 / 0/20 / 0/20** |
| IH3b: 2-Tranche SQ_BLEED (no fr) | +115.9% [+96.5% .. +133.6%] | 12.46% [12.69%] | +7.22 | +71.1% | **0/20 / 1/20 / 4/20** |

## 3. Trade-Level In-Hand Autopsy (40b Base Pool)

- **`IH1` (50% Pot-Banking + Entry+0.5% BE Ratchet):**
  - `FLUSH_L`: triggered on `269` trades (`23.0%`), changing average return on those trades from `+14.60%` to `+14.08%` (BE-stopped=39, reached full TP=91).
  - `SQ_BLEED`: triggered on `108` trades (`38.4%`), changing average return on those trades from `+10.43%` to `+8.85%` (BE-stopped=14, reached full TP=62).
- **`IH2` (Turn/River Early Fold on Fresh `btc4h < -3.5%` Breakdown while `< -2.0%` Underwater):**
  - `FLUSH_L`: folded `309` trades (`26.4%`), changing average return on folded trades from `-1.92%` to `-4.00%` (of folded trades, `81` would have hit `-12%` SL and `17` would have recovered to `+25%` TP).
- **`IH3` (2-Tranche `SQ_BLEED` 60/40 Scaling Into Trapped Squeezes, exact `frBps > 0` gate):**
  - `SQ_BLEED`: Tranche 2 triggered on `0/281` (`0.0%`) candidates because `SQUEEZE_TRAP` enters exclusively on deeply negative funding (`min -200.0 bps`, `median -36.7 bps`, `max -20.1 bps`), so funding never flips `> 0` within 4 hours. Effectively ran `SQ_BLEED` at 60% size (`0.90x`).
- **`IH3b` (Diagnostic — 2-Tranche `SQ_BLEED` 60/40 without `frBps > 0` gate):**
  - `SQ_BLEED`: Tranche 2 triggered on `87/281` (`31.0%`) candidates (changing raw average on triggered trades from `-4.04%` to `-1.87%`; outcomes: `{'T2_STAG': 33, 'T2_SL': 32, 'T2_TP': 13, 'T2_TIME': 9}`).
  - Portfolio `seed=123` STRESS: Tranche 2 fired `59` times (`0` blocked by 150% gross cap).

## 4. Per-Bucket Breakdown (STRESS `70b`/`50b`, `seed=123`)

| Variant | FLUSH_L (N / WR / PF / Avg) | SQ_BLEED (N / WR / PF / Avg) | INV8H (N / WR / PF / Avg) |
| :--- | :---: | :---: | :---: |
| IH0: v9-UNIFIED-C3M2 Control | 145 / 48.3% / 1.35 / +1.57% | 200 / 48.0% / 1.33 / +1.15% | 45 / 53.3% / 2.73 / +3.46% |
| IH1: 50% Pot-Banking + BE Ratchet | 145 / 53.1% / 1.37 / +1.49% | 202 / 51.0% / 1.23 / +0.73% | 45 / 53.3% / 2.73 / +3.46% |
| IH2: Early Fold on BTC Breakdown | 145 / 41.4% / 1.33 / +1.36% | 200 / 48.0% / 1.33 / +1.15% | 45 / 53.3% / 2.73 / +3.46% |
| IH3: 2-Tranche SQ_BLEED (fr>0) | 145 / 48.3% / 1.35 / +1.57% | 200 / 48.0% / 1.33 / +1.15% | 45 / 53.3% / 2.73 / +3.46% |
| IH3b: 2-Tranche SQ_BLEED (no fr) | 145 / 48.3% / 1.35 / +1.57% | 200 / 50.0% / 1.60 / +1.87% | 45 / 53.3% / 2.73 / +3.46% |
