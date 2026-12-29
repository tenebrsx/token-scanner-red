# Profit & TP/SL Engine Roadmap (`M10 / M5 8h` + Standalone `Wallet A`)

**Hard Isolation Rule:** Zero edits to frozen `Wallet A` (`data/paper_trades.json`), `P1`, `U1`, `V1–V5`, `Q-10K`, `ml_dataset/`, `execMlShadow.js`, `riskEngine.js`, `dailyAudit.js`, `aggregator.js`, `stateMachine.js`, or GitHub (`HEAD = 1deb9d6`, uncommitted).

```mermaid
flowchart LR
  S0["Blind Spot Fixed: 686c 5.9Y 1h"] --> S1["Stage 1: Verify lR7 + 15m/1m Fill Parity"]
  S1 --> S2["Stage 2: Pre-Settlement & Asym TP/SL Engine"]
  S2 --> S3["Stage 3: Live Volatility & Funding-Interval Armor"]
  S3 --> S4["Stage 4: Isolated Shadow Books (Wallet A-Lab)"]
  S4 --> S5["Stage 5: 45-90d Forward Paper SPRT Gate"]
```

## 1. Exact Profit Leaks Exposed & Fixed (`phase140–145`, `686` Coins, `5.9Y`, `51,840` `1h` Bars)

| # | Profit Leak / TP/SL Flaw | Forensic Evidence | Fix Applied | Verified Impact (`nextOpen 7bp` unless noted) |
|---|---|---|---|---|
| 1 | **Missing `224` new-listing coins** (`unseen_2025_2026_listings`) | Earlier `5.5Y` missed `MYX`, `AIA`, `GIGGLE`, `F`, `BTW`, `BLESS`, `ESPORTS`, `POWER`, `SLX` — masked real DD | Merged full `686`-coin `5.9Y` (`2021-01 → 2026-11`) `1h` OHLC + variable `8h/4h/1h` funding | Naked `M10` exposed as **`DD 69.9% / SR 1.55 / 26:-35%`** (saved from a live `-70%` blowup) |
| 2 | **Illiquid `$25–50M` bleed** | `12,500` legs averaged **`-10.3 bp/leg`** (`px -14.8 bp`) vs `$50–500M` (`+33 to +63 bp`) | Raise `minQv` `$25M → $50M` | `M10`: `$333k → $774k`, **`DD 69.9% → 46.4%`**, `SR 1.55 → 1.91`, `26: -35% → 0%` |
| 3 | **Unbounded `SHORT` squeezes** | `15/15` worst 48h legs were `SHORT` (`-140%` to `-476%`, `MAE -651%`, `rv20 = 13–41%`) | Asymmetric `SHORT SL -40% + 48h cooldown` (NO tight SL on longs) | `M10 qv50`: `$774k → $980k`, `SR 1.91 → 2.03` |
| 4 | **`SHORT` winning-leg reversal** | `r16 +8..+15% → -85 bp`, `+15..+25% → -151 bp`, `> +25% → -166 bp` (`LONG` > +25% continued `+628 bp`!) | Asymmetric **`SHORT TP +12%`** (leave `LONG` uncapped!) | `M10`: `$980k → $2.51M` (`SR 2.37`) **`nextOpen 7bp`** · **`$4.82M` (`SR 2.58`) `wick 3bp`**; post-TP hold lost `-199 to -233 bp` (`57–60%` WR); blind `2020`: `+34% → +45..+52%` |
| 5 | **Death-spiral `LONG`s + blowoff `SHORT`s (`rv20 > 18–20%`)** | `7/8` worst crash days were `LONG` death spirals (`POWER -19.5%`, `LUNA -16.6%`, `BULLA -10.7%`, `SLX -11.1%`, `VIDT -8.6%`, `SRM -6.2%`, `FTT -5.9%`) | Single regime cap **`maxRv <= 18%`** (wide plateau `12–25%`) | `M10 nextOpen 7bp`: **`$2.55M` (`DD 34.3%`, `SR 2.74`, `H1: 2.71 / H2: 2.77`, `26:+65%`)**; paired bootstrap **`P(SR > no cap) = 97.2%`**! (`lR7 >= -35%` pushed to **`$3.07M, SR 2.94, wD -10.8%`** — pending audit!) |
| 6 | **`Wallet A` `CAP` soft-SL & `SS` giveback** | `CAP` `slL/slDist < 0.35` lost **`-2.96%`** on real `18M 1m` (`+13.2%` drift left @ `18h` in `21–24`); `SS` `18M 1m` `MFE med +23.1%` vs `net48 +2.50%` | `capSoftOff` (`+2.23% → +3.06%`, `n=2,560`) + `CAP TP +40%` (`3/3` eras) + `SS TP +40%` (`+3.12% → +3.87%`) | `A_20S(FIX40) + M5 rv18`: **`$1.35M` (`DD 23.9%`, `SR 3.21`, `wD -10.5%`, `6/6` yrs green)** `nextOpen` · **`$2.15M` (`SR 3.42`) `wick 3bp`** |

## 2. Cleanly Killed Ideas (Do Not Re-Test)
- Tight symmetric `SL -25%` (`$112k, SR 1.29`) and `LONG SL -40% / -55%` (`$232k–$243k`, cuts `+242 bp` dips)
- `LONG TP +15% / +25% / +40%` (`$135k–$530k`, kills `+628 bp` winners)
- Vol-scaled `SHORT TP = k × rv20` (`$1.25M–$1.62M` vs fixed `12%` `$2.51M`)
- `SHORT` trailing stop (`@+12% / +18%`: `$434k–$536k` vs fixed `TP12` `$1.71M–$2.51M`)
- `maxSlotsPerCoin = 2/3` (dropped equity `$333k → $69k–$75k` by evicting top-3 carry coins)
- Portfolio `VOL-TGT 30–40%` (`$1.00M–$1.50M`, `DD 42–43%`, strictly dominated by `maxRv <= 18%`)
- Skipping `4h / 1h` accelerated-settlement coins (they hold the `-4.79 bp/8h` carry edge!)
- `EQ6`, `6-feat` / `16-feat` walk-forward Ridge, `50/50 COMBO`, `1/sqrt(rv20)`, `equal-vol`, `skip SHORT f8p1 < 0`, `CAP TR25/30`, `SS TR25/30`

## 3. Five-Stage Roadmap to Maximize Live Profit & Harden TP/SL

### Stage 1 — Audit Remaining Edge Candidates & `15m / 1m` Micro-Fill Parity (`1–2` scripts)
- **Verify `lR7 >= -35%` (`LONG` 7-day crash filter)** — in `phase145A` it lifted `M10 rv18` from **`$2.55M (DD 34.3%, SR 2.74, wD -18.2%, 22:-1%)` → `$3.07M (DD 32.6%, SR 2.94, wD -10.8%, 22:+19%, H1: 2.95 / H2: 2.93)`**. Run split-half plateau (`r7 = -20%, -25%, -30%, -35%, -40%, -50%`), `EX-TOP-10`, `blind 2020`, and paired bootstrap before adopting.
- **Verify `TP` & `SL` on `15m` / `1m` resolution** (`2025-H1`, `2025-H2`, `2026-H1` `klines15m`, plus `hires_s3` `1m` coins) to quantify exact limit-fill rate vs `nextOpen` gap and adverse selection on `S-TP12` and `S-SL40`.
- **Solve `maxRv` sudden-gap lag:** `LUNA`/`FTT`-style day-1 collapses can start when `rv20 < 18%` and blow through before `rv20` catches up. Test **intraday realized-vol (`rv_24h` / `r_24h`) emergency de-risk** on `LONG` legs (only exiting when `r_24h < -30%` AND `f8h < -0.5%` = true death spiral, NOT normal dip!).
- **Quantify `Wallet A` `CAP` `slDist < 15%` floor (`max(15%, 4×ATR)` vs `1.0×` sizing)** — `phase140b` showed `30%` of `21–24` `CAP` trades stopped out `44–65%` at `slDist < 15%`. Test `slFloor = 15%` vs `0.35×` sizing across `21–24`, `H1_25`, and `18M 1m`.

### Stage 2 — Production Pre-Settlement & Asymmetric `TP/SL` Execution Engine
- **Pre-settlement window:** place post-only limit orders at **`23:55Z / 07:55Z / 15:55Z`** with taker fallback at **`23:59Z / 07:59Z / 15:59Z`** (missing `25%` of funding drops `M10 rv18` from `$2.55M → $1.03M`).
- **Bracket order architecture on exchange:**
  - **`SHORT` legs:** native `reduce-only` limit **buy TP at `-12%`** (earns maker fee `2–3 bp` instead of `7 bp` taker!) + native `mark-price` **`STOP_MARKET` SL at `+40%`** + **`48h` per-coin cooldown** on SL hit.
  - **`LONG` legs:** **NO fixed TP** and **NO tight SL** (preserve `+628 bp` continuation & `+242 bp` dip rebound). Optional emergency kill-switch only if exchange halts / delisting notice / `mark-vs-index` divergence > `10%`.
- **Re-entry vs cash after `TP`:** currently closed `TP` legs sit in cash until the `48h` slot rotates. Benchmark **slot-recycling** (`re-enter next highest ranked coin` after `TP` with `cooldown`) vs **holding cash** (current winner's lower DD may actually be *from* that automatic de-risking!).

### Stage 3 — Real-Time Data Feeds That Protect Profit & TP/SL
- **De-risk `fundingIntervalHours` acceleration:** subscribe to live Binance `fundingInfo` / `premiumIndex` so `8h → 4h → 1h` changes are tracked in real time (never drop these coins — they carry `-4.79 bp/8h` — but track `hourly` realized funding accrual live so `mark` vs `perp` premium blowouts trigger alerts).
- **Order-book depth & `Almgren-Chriss` capacity gate:** cap per-order size at `<= 0.5%` of `qv24h` (above `$100k–$250k` equity, `M5` scales cleaner than `M10`: at `$1M`, `M5 rv18` held `$380k, SR 2.18, 26:+9%` vs `M10` `$545k, SR 2.03, 26:-3%`).
- **Delisting & announcement guard:** auto-exclude any coin flagged for delisting / contract migration / maintenance (prevents `FTT`/`VIDT`/`SRM`/`ALPACA`-style tail shocks).

### Stage 4 — Isolated Live Shadow Books Inside `Wallet A-Lab`
Add 4 strictly isolated books inside `shadowWalletALab.js` (zero impact on frozen `Wallet A` or `P1/V5/U1/Q-10K`):
- `#27`: `M5_8H_TR2_RV18_STP12_SSL40` (`q=0.15, b=0.25, qv>=50M, rv<=18%, spS>=0.5, S-TP12/S-SL40/CD48`) — lowest DD / highest `$1M` capacity / `6/6` yrs green.
- `#28`: `M10_8H_TR2_RV18_STP12_SSL40` (`q=0.10, b=0.20, qv>=50M, rv<=18%, spS>=0.5, S-TP12/S-SL40/CD48`) — highest raw CAGR (`155–186%`).
- `#29`: `A_20S_FIX40_PLUS_M5_RV18` (`HB20/u40, mc2, capSoftOff, CAP/SS TP40, 0% V5`) — cleanest risk-adjusted unlevered book (**`DD 23.9%, SR 3.21, wD -10.5%`** `nextOpen 7bp`; **`$2.15M, SR 3.42`** `wick 3bp`).
- `#30`: `A_20S_FIX40_PLUS_M10_RV18` (`HB20/u40, mc2, capSoftOff, CAP/SS TP40, 0% V5`) — aggressive unified frontier (**`$2.74M, DD 28.4%, SR 3.16`** `nextOpen 7bp`; **`$4.63M, SR 3.37`** `wick 3bp`).

### Stage 5 — Untouched `45–90d` Forward Paper Gate
- Track live **executed fill drift vs `nextOpen` vs `wick`**, **exact `00Z/08Z/16Z` funding capture rate (`target >= 95%`)**, **live `S-TP12` maker fill %**, **live `S-SL40` stop slippage**, and **Wald `SPRT` / Betting E-Process** (`promote >= +2.89`, `kill <= -2.25`).
- **Hard stop-live rule:** if live realized `fundingCapture < 80%`, `avgStopSlip > 3%`, or `DD > 35%` (`M5` / `A_20S+M5`) / `> 40%` (`M10`), halt automatically and re-audit.

## 4. Honest Unresolved Risks
1. **Concentration risk (`EX-TOP-10`):** even with `rv <= 18%`, `M10 nextOpen` drops from `$2.55M (SR 2.74)` to **`$270k (SR 1.78, DSR 81%)`** (`wick3: $532k, SR 2.07`); `M5 wick3` holds `$311k (SR 2.08)`. Edge relies on capturing the top tail of high-carry altcoins.
2. **Capacity wall (`> $500k–$1M`):** `AC $1M` pulls `M10` down to `SR 2.03 (26:-3%)` and `M5` to `SR 2.18 (26:+9%)`. Scaling past `$1M` requires splitting across Venues (`Binance + Bybit + OKX`) + adding `M5` slots.
3. **Bear-market `QUAD` (`2022`):** under `2×` fee + `3%` SL gap + `G20+5s+50bp` on `Wallet A`, `A_20S + M10 rv18` still made **`$569k (98%, SR 2.29)`**, but `2022` was **`-17%`** (`M5`: **`-11%`**).
4. **Sudden day-1 black swans:** `rv20` is a 20-day backward window; `lR7 >= -35%` partially closes the lag and must be tested in Stage 1.
