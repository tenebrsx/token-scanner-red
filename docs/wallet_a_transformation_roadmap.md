# Wallet A Transformation Roadmap (Isolated Challenger Program)

**Hard Isolation Rule:** Zero shared state, zero edits to frozen `Wallet A` (`data/paper_trades.json`), `P1`, `U1`, `V1–V5`, `Q-10K`, `ml_dataset/`, `execMlShadow.js`, `riskEngine.js`, or GitHub (`HEAD = 1deb9d6`). Every prototype lives in its own namespace (`wallet_a_max` / `wallet_a_ml`).

```mermaid
flowchart LR
  P0["Phase 0: Baseline Lock (Frozen A)"] --> P1["Phase 1: Core Signal Engine v2 (Per-State Autopsy)"]
  P1 --> P2["Phase 2: ML Entry & Tail-Veto (MoE GBDT noUTC)"]
  P2 --> P3["Phase 3: 8h Execution Lab (Fill vs Cancel vs Repeg)"]
  P3 --> P4["Phase 4: Dedicated A-Risk Engine (Vol-Risk, Caps, Brake)"]
  P4 --> P5["Phase 5: Executioner Torture (18M + 30d 1m + Ex-Top)"]
  P5 --> P6["Phase 6: Live Isolated Shadow (A-MAX, 30-90d Gate)"]
```

## Phase 0 — Baseline Lock (Done)
- Frozen `Wallet A` (`18M REAL`): `$1,000 → $251 (-75%, 0/3 green in 26H2)` (`CAP` & `NON-CAP` both negative on `8h TP1/TP2`).
- Frozen `Wallet A` (`30d 1m`, `329` coins, `14.26M` bars): `A_1M_REAL $831.07 (-16.9%, DD 24.8%, SR -3.00, PF 0.80)`.
- TradFi gap identified: scanner & `A–E` lacked `isExcludedResMomSymbol` (allowing `GPROSTOCKUSDT` / `GPROUSDT`).

## Phase 1 — Core Signal Engine v2 (Separate From `P1 V5`)
Keep all 4 core strategy identities, dissect and rebuild *each* state independently across `H2_25 | H1_26 | H2_26`:
- **`FLIP_SHORT` v2:** `MoE GBDT noBigLoss` (`noUTC`) tail-loser veto + `fundBps` curve check (`[-10, 0) bp` vs `>= 0 bp` vs `< -15 bp` squeeze).
- **`STRONG_SHORT` v2:** diagnose why `18M` lost `-401%` (`PF 0.63`) — test `fundBps`, `oiChg4h`, `breadth`, `btcChg24`, `hold 8h → 24/48h`, `V5`-style TP.
- **`STRONG_LONG` v2:** diagnose `0/3` halves (`-62%`, `PF 0.41`, `n=45`) — test `btcAboveSma50`, `oiChg4h`, chase cap, hold horizon; kill/pause if structurally negative.
- **`CAPITULATION_FLIP` v2:** `oiChg4h < 0` + `48h` hold (`NO-TP+SL` vs `+60% TP` vs `NO-SL`), split systemic (`breadth`) vs idiosyncratic crashes (verify no silent duplication of `C1`).

## Phase 2 — ML Entry & Tail-Veto (`MoE GBDT noBigLoss`, `noUTC`)
- **Proven baseline (`Phase 58–59`):** Trained strictly `< 2026-11-23` (`152` coins), blind `30d 1m` (`329` coins, `14.26M` bars): `FLIP_SHORT KEPT +1.80% (69.6% WR)` vs `SKIPPED -2.09% (44.8% WR)` (`+3.89%/trade`, `EX-TOP1: +1.62%`, `TORT: PF 5.13, DD 2.0%`).
- **Iteration targets:** test ensemble regularization, `R-multiple` vs `noBigLoss`, threshold plateau (`p50/p60/p65/p75`), **no `utcSin/utcCos`** (killed blind!), plus **strict nested validation** inside `18M` + **live feature parity** (only features live scanner computes identically).
- **Kill gate:** must improve `3/3` halves vs unfiltered base, survive `EX-TOP3`, `TORT`, and **zero-lookahead feature audit**.

## Phase 3 — Execution Engine Tailored for `8h` Holds (Separate From `P1`'s `ADAPT v3`)
`P1` holds `3–7d`, so `[30, 30, 60]m` re-pegging works. On `Wallet A`'s `8h` window, waiting `2h` wastes 25% of the trade and chases winners/losers. Test on `14.26M` real `1m` bars (`strict trade-through fill`, NOT touch!):
- `TAKER` (`next-1m open`)
- `LIM 2m / 5m / 10m / 15m / 30m` (fallback taker at timeout, charging real adverse drift)
- **`LIM-CANCEL`** (`5m / 10m / 15m / 30m`: **drop unfilled missed entries** instead of chasing!)
- `REPEG 5+5m` / `10+10m` and `CHASE-CAP` (`cancel if adverse move >= 30/60/100 bp`)
- Chronological `H1 → H2` `P(fill in 10m)` execution ML check vs static winner (promote ML ONLY if it beats static `LIM` / `LIM-CANCEL` out-of-sample).

## Phase 4 — Dedicated `Wallet A` Risk Engine (`A-Risk v1`)
- **Mandatory hygiene:** TradFi exclusion (`isExcludedResMomSymbol`), `NaN`/stale-feed halt, `>=15%` perp dislocation veto.
- **Sizing & leverage sweep (`18M REAL + TORT`):** fixed `$100` vs **`SL`-normalized vol-risk (`0.5% / 1% / 1.5% / 2%` equity risk per trade!)**, `1× / 2× / 3×` leverage (confirm `0` liquidations!).
- **Cluster & correlation controls:** `maxOpen` (`4 / 6 / 10`), `maxSameSide` (`2 / 3 / 5`), `perSymCooldown` (`12h / 24h / 48h`), `dailyLossBrake` (`-4% / -6%`), `DD-Brake` (`12/6`, `15/7.5 → 0.5×/0.6×`).

## Phase 5 — Executioner Destruction & Rebuild
- Run winning combo `A-MAX` across `18M` (`H2_25 | H1_26 | H2_26`), `TORTURE` (`0.25% RT + 45 bp stop-slip`), `EX-TOP-3-COINS`, `EX-TOP-3-DAYS`, **and** blind `30d 1m` (`329` coins) with real `1m` execution model.
- Compare head-to-head against frozen `Wallet A`, `C1`, and `P1_ENS_V5` (`U1_SUPER_X` / `X6`). Be honest if `A-MAX` still trails `P1` — `A-MAX` only earns its slot if standalone `3/3` halves green, `0` liqs, `EX-TOP-3 > 0`, and beats `Wallet A` dramatically.

## Phase 6 — Isolated Live Shadow (`30–90d` Gate)
Only after Phases 1–5 produce a verified survivor:
- `scripts/train_wallet_a_ml.mjs` → `models/wallet_a_ml_shadow.json` (versioned, deterministic seed ensemble)
- `src/backtest/shadowWalletAMax.js` → `data/paper_trades_wallet_a_max.json` (`GET /api/paper/a_max`)
- Append-only `~/token_scanner_cache/ml_dataset_wallet_a/` for live retraining after `300–500+` real closed trades
- Zero impact on `Wallet A`, `P1`, `U1`, `Q-10K`, or `riskEngine.js`.
