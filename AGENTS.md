---
description: Quant research discipline for token-scanner — never kill rough diamonds after a single unconditioned test; preserve locked live wallets.
---

# `token-scanner` Quant Research & Safety Rules

## 1. No Premature Kills (Rough-Diamond Incubation Rule)
Never permanently classify a metric, signal, or hypothesis as `KILLED` solely because it failed **one** raw, unconditioned test or **one** arbitrary exit. Every metric in our cache (`OI`, `retail`, `whale`, `funding`, `BTC`/`ETH` shock, breadth, `VIX`, `DVOL`, `FNG`, `stables`, `15m`/`1m` microstructure, volume/volatility) may hold conditional edge (just as `S3_WF` emerged from raw `N7`, `PD_dR0` emerged from `dRet24<0 + greenBr>=25%`, and `Carry+CVD` beat pure funding by `7.2×`).

Before marking anything permanently `KILLED`, verify at least:
1. **Exit & hold horizon:** check multiple horizons (`36h/48h/72h/96h`) and appropriate SL/TP (never judge a mean-reversion or squeeze signal solely on one tight exit).
2. **Structural conditioning:** check key regime gates (`BTC 4h` shock, `dRet24 < 0`, flush breadth `flPct`, `greenBrPct`, `VIX` macro regime, listing age, liquidity `qv24`).
3. **Direction / sign check:** check the inverted side **simulated honestly** with real funding paid/received, SL/TP, and `0.40%` RT + `2.0%` SL overshoot.
4. **Joint interaction:** test pairing with orthogonal metrics before discarding a factor that looks weak in a standalone linear sort.

Reserve **`KILLED`** for ideas with **zero remaining structural potential** (e.g., loses significantly both ways after costs, post-2022 regime died, fake-WR exit that destroys `PF` and `Sharpe`, or fails repeatedly across horizons and regimes). Label single-pass misses as **`WATCH` / `RAW_MISS` (incubate)** instead.

## 2. Anti-Overfit & Honest Torture Gates (No Mirages!)
Exploration must be paired with brutal honesty before anything enters live shadow books:
- Always include **unseen listings** (`unseen_2025_2026_listings` → `695c 6Y` for OHLC/funding signals) and **blind/split periods** (`H2_25 / H1_26 / H2_26`, `2021–23 vs 2024–26`, `UNSEEN_224`).
- Start `18M` scans at honest **`k=48`** (never silently skip early listings with `k=336` without logging it).
- Always run **deterministic tie-break checks** (never rely on alphabetical/API ticker order), **Simpson's paradox period splits** (check `VIX`/`FNG` across eras), **exact `1m` intrabar wick parity** (`SL` before `TP`), **`EX-TOP-10-COINS` portfolio re-sim** (never raw list filtering), **`DSR`**, and **paired bootstrap / permutation nulls**.
- Never optimize solely for Win Rate at the expense of `PF`, `$Eq`, `DDw`, and `SRm`.

## 3. Hard Safety Constraints
- **Locked / untouched:** `#27–#29`, `Wallet A-Lab #1–#26`, `P1/V5`, `U1`, `Q-10K`, `stateMachine.js`, `shadowCarryApex.js`, `shadowWalletALab.js`, `shadowWalletPerpCvd.js`, `shadowWalletU1.js`, `riskEngine.js`, `dailyAudit.js`, and `aggregator.js`. *(Note: `paperLogger.js` / `Wallet A (Control)` was explicitly unlocked by the user for the active ML monitor & close-writer test via `src/engine/walletAMlMonitor.js`; `#35 VANILLA_MIRROR_BLIND` remains the blind control.)* All other Wallet A dev prototyping stays isolated in `shadowCore25.js` / `shadowVanillaMl.js`.
- **Never commit or push to GitHub** without explicit user permission.
- **No Telegram alerts.** **Never touch `/Users/tenebrisx/Downloads/paper trading pump.fun`.**
- Always load **`BTCUSDT` separately** (never pass it through `isExcludedResMomSymbol`).

## 4. Living Research Diary & Lab Notes (Not a Bible)
After **every** meaningful discovery, potential lead, negative result, bug catch, or trade autopsy, append an entry to [docs/PROJECT_DIARY.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/PROJECT_DIARY.md) (and log any newly exposed flaw/discrepancy in [docs/CRACK_REGISTER.md](file:///Users/tenebrisx/Downloads/token-scanner/docs/CRACK_REGISTER.md)):
- Record the **exact math** (sample size `n`, coin count, time span, `WR`, `PF`, `avg%/tr`, `t`-stat / `p`-value / `DSR`, `$Eq`, `DDw`, `SRm`, `EX-TOP-10`, fees/slippage assumptions, era splits like `2021–23 vs 2024–26`, and exact formulas/thresholds).
- Record **what worked, what didn't, what might work conditionally, how each autopsy came out, and what it actually proved** (plus open questions to test next).
- **Treat the diary as a living lab journal — NOT a bible.** Every past entry reflects the data, code, and assumptions on the day it was run; always stay willing to re-test, challenge, retract, or overturn a diary entry when better data, longer history, causal fixes, or `1m` parity proves otherwise (note retractions explicitly instead of silently rewriting history).
