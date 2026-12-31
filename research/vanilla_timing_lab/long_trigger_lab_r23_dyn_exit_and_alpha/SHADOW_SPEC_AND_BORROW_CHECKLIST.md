# Frozen Forward Shadow Spec & `DN_CARRY` Manual Check (R23)

**Status:** Proposal only — **NOT active**, **NO production/wallet changes**, awaiting explicit owner approval.

## 1. Frozen Borrow-Free Forward Paper-Shadow Spec (`2027` Unseen Validation)
*(Run strictly isolated from `Vanilla`, `C1/C2/S1`, `Wallet A-Lab`, and real orders. Zero retuning during evaluation window!)*

### Leg A — `C6_12H_FNG_LT40_LIQ25K` (Primary Long Shadow)
- **Universe:** Binance USDT-M non-equity perpetuals (`!isExcludedLongSym`), excluding `BTCUSDT` only if non-alt desired (included in R21/R22 history).
- **Decision cadence:** Every closed `1-MINUTE` bar `m`; execute at `m + 1` open (or first observed ask after receipt).
- **Exact frozen entry:** `(c[m] - c[m-15]) / c[m-15] <= -0.05` AND `qv1m >= 4.0 * mean(qv1m[m-60..m-1])` AND `qv1m >= $25,000` AND `(c[m]-l[m])/(h[m]-l[m]) >= 0.65` AND `c[m] > o[m]` AND lagged `FNG (>=24h old) < 40`.
- **Cooldown & wave cap:** `6h` per-coin cooldown (`1` open/coin), **max `3` new entries per rolling `60m` wave** (`maxPer60m=3`), `maxConc=20`.
- **Exit & sizing:** `1×` isolated margin (`-95%` adverse = `-100%` slot loss), `12h` pure time exit (`NO` tight SL!), `2%` fixed slot (`$20` on `$1,000`), permanent `15%` `1m` MTM kill.
- **24m historical baseline (`SEEN`, NOT guarantee):** `n=1,151`, `0` liqs, `WR=57.9%`, `PF=1.67`, `+2.57%` (`exTop10=+1.27%`, `R22 Q4=+0.13%`).

### Leg B — `R20C_12H_FV_DYN_M20BP` (Optional Secondary Short Shadow — Higher Tail Risk)
- **Exact frozen entry:** `(c[m] - c[m-60]) / c[m-60] >= +0.15` AND `qv1m >= 5.0 * mean(qv1m[m-60..m-1])` AND `clv <= 0.25` AND `c[m] < o[m]` AND causal `prevNorm8h >= -0.0005`.
- **Exit & sizing:** `1×` isolated margin (`+95%` = `-100%` slot loss), `12h` time exit **OR** immediately close at `ft + 1m` open after ANY observed settlement prints `norm8h <= -0.002` (`-20 bps/8h`). `6h` CD, `maxPer60m=3`, `2%` slot.
- **24m historical baseline (`SEEN`):** `n=377`, `2` liqs, `WR=64.2%`, `PF=1.34`, `+1.91%` (`exTop10=+0.22%`, `Q4=-1.97%`).

## 2. `DN_CARRY` 10-Second Real-World Borrow Check (Owner Manual Step)
Before building ANY `DN_CARRY` tooling, check these `4` live margin-eligible pairs from `2026-12-30T01:08Z` inside Binance Spot Margin (Borrow tab):
- **`FRAXUSDT`** (`norm8h=-1.67%`, `basis=-2.23%`, `10.3 bps` half-spread)
- **`ZRXUSDT`** (`norm8h=-0.89%`, `basis=-4.83%`, `20.8 bps` half-spread)
- **`IDUSDT`** (`norm8h=-1.34%`, `basis=-1.81%`, `31.5 bps` half-spread)
- **`MEMEUSDT`** (`norm8h=-0.50%`, `basis=-1.15%`, `25.3 bps` half-spread)

Record for each: **(1) Is borrow inventory `> $1,000` available right now?** **(2) Exact displayed annual borrow APR (`< 300%` = huge positive cushion; `> 600–1,000%` = edge consumed!)** **(3) Are deposits/withdrawals open (no halt/maintenance)?**

Promotion bar for **either** track: `>= 100` fresh unseen `2027` trades (or `>= 50` real-borrow `DN_CARRY` pairs), `dayT >= 2.0`, `exTop5 > 0`, `2×` cost positive, `1m` MTM kill intact.
