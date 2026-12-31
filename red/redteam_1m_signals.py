#!/usr/bin/env python3
"""
RED-TEAM PART 10: 1-Minute Signal Generation Stress Test (`M1-A`, `M1-A-ML`, `M1-B`) vs `v9-UNIFIED-C3M2`

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Tests across the exact 15 unseen OOS months (`2025-10` to `2026-12`) using native 1m closed bars:
  1. `M1-A` (1-Minute Stretch + Volume Spike Scalper):
       qv24 >= $10M, z60 <= -3.0, ret15m <= -2.5%, vol_mult >= 4.0x (vs trailing 60m avg),
       buy at bar[k+1].open, SL -2.5% / TP +4.5%, 60m max hold, 60m per-symbol cooldown.
  2. `M1-A-ML` (Walk-Forward Causal 1m ML Filter on `M1-A`):
       Causal expanding-window Ridge trained strictly on `ym < m` over 8 causal 1m features
       (z60, ret1m, ret15m, vol_mult, clv, lower_wick, taker_buy_ratio, qv24_log), top-25% (q75) gate.
  3. `M1-B` (1-Minute Liquidation Wick Snapback):
       Single closed 1m bar crashes <= -4.5% on >= 8x trailing 60m avg 1m volume, qv24 >= $10M,
       buy at bar[k+1].open, SL -4.0% / TP +6.0%, 30m max hold, 30m per-symbol cooldown.

Compares directly against locked 15m `v9-UNIFIED-C3M2` (+174.8% REAL / +135.7% STRESS, 11.95% MaxDD, +8.70 Calmar, 390 trades).
"""

import os
import json
import gzip
import math
import time
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from importlib.machinery import SourceFileLoader

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
CACHE_RED = os.path.join(RED_ROOT, "token_scanner_cache_red")
OUT_DIR = os.path.join(RED_ROOT, "red")
OUT_JSON = os.path.join(OUT_DIR, "one_minute_signal_results.json")
OUT_MD = os.path.join(OUT_DIR, "ONE_MINUTE_SIGNAL_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()

M1_MS = p1.M1_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS

# Include 2025-07..2025-09 for causal warm-up / ML training only; evaluation is strictly 2025-10..2026-12
TRAIN_YMS = ["2025-07", "2025-08", "2025-09"]
OOS_YMS = [
    "2025-10", "2025-11", "2025-12",
    "2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06",
    "2026-07", "2026-08", "2026-09", "2026-10", "2026-11", "2026-12",
]
ALL_YMS = TRAIN_YMS + OOS_YMS


def discover_1m_symbols():
    """Find all unique USDT symbols with 1m data in token_scanner_cache_red across OOS."""
    syms = set()
    for ym in ["2025-10", "2025-11", "2025-12"]:
        d = os.path.join(CACHE_RED, "token_scanner_2025_h2", "chunks_1m", ym)
        if os.path.isdir(d):
            for f in os.listdir(d):
                if f.endswith(".json.gz"):
                    syms.add(f[:-8])
    for ym in ["2026-01", "2026-02", "2026-03", "2026-04", "2026-05", "2026-06"]:
        d = os.path.join(CACHE_RED, "token_scanner_2026_h1", "chunks_1m", ym)
        if os.path.isdir(d):
            for f in os.listdir(d):
                if f.endswith(".json.gz"):
                    syms.add(f[:-8])
    for ch in ("c1", "c2", "c3"):
        d1 = os.path.join(CACHE_RED, "token_scanner_90d_oos", "chunks_1m", ch)
        if os.path.isdir(d1):
            for f in os.listdir(d1):
                if f.endswith(".json"):
                    syms.add(f[:-5])
        d2 = os.path.join(CACHE_RED, "token_scanner_90d", "chunks_v2", ch)
        if os.path.isdir(d2):
            for f in os.listdir(d2):
                if f.endswith(".json"):
                    syms.add(f[:-5])
    return sorted(syms)


def sim_1m_long_0b(ts, o, h, l, c, fts, fpref, e_idx: int, sl: float, tp: float, max_bars: int):
    """
    Strictly causal 1m long simulation returning `(raw_ret_0b, exit_bars_1m, reason)` with ZERO fee deducted.
    Uses conservative 40 bps stop-slippage (`0.996`) matching `v9-UNIFIED-C3M2`.
    """
    n = len(ts)
    if e_idx < 0 or e_idx >= n:
        return None
    e_px = float(o[e_idx])
    if not (e_px > 0):
        return None
    e_ts = int(ts[e_idx])
    stop_px = e_px * (1.0 - sl)
    tp_px = e_px * (1.0 + tp)
    end_i = min(n, e_idx + max_bars)

    for idx in range(e_idx, end_i):
        # Stop if data gap > 5 minutes (missing bars)
        if idx > e_idx and (ts[idx] - ts[idx - 1]) > 5 * M1_MS:
            prev_i = idx - 1
            f_acc = -p1.fsum(fts, fpref, e_ts, int(ts[prev_i]) + M1_MS) * 100.0
            r0 = max(-100.0, ((float(c[prev_i]) - e_px) / e_px) * 100.0 + f_acc)
            return r0, max(1, prev_i - e_idx + 1), "GAP"
        if l[idx] <= stop_px:
            f_acc = -p1.fsum(fts, fpref, e_ts, int(ts[idx])) * 100.0
            xp = min(stop_px, float(o[idx])) * 0.996
            r0 = max(-100.0, ((xp - e_px) / e_px) * 100.0 + f_acc)
            return r0, idx - e_idx + 1, "SL"
        if h[idx] >= tp_px:
            f_acc = -p1.fsum(fts, fpref, e_ts, int(ts[idx])) * 100.0
            return tp * 100.0 + f_acc, idx - e_idx + 1, "TP"

    last_i = end_i - 1
    f_end = -p1.fsum(fts, fpref, e_ts, int(ts[last_i]) + M1_MS) * 100.0
    r0 = max(-100.0, ((float(c[last_i]) - e_px) / e_px) * 100.0 + f_end)
    return r0, max(1, last_i - e_idx + 1), "TIME"


def scan_symbol_1m(sym: str):
    """Vectorized strictly causal 1m scan for M1-A and M1-B candidates on one symbol."""
    bars = p1.load_1m_for_59(sym, ALL_YMS)
    if not bars or len(bars) < 1500:
        return [], []

    arr = np.asarray(bars, dtype=np.float64)
    ts = arr[:, 0].astype(np.int64)
    o = arr[:, 1]
    h = arr[:, 2]
    l = arr[:, 3]
    c = arr[:, 4]
    vol = arr[:, 5]
    tbv = arr[:, 6] if arr.shape[1] > 6 else (vol * 0.5)

    n = len(ts)
    qv1m = vol * c

    # Rolling 1440-bar (24h) USD volume (causal up to bar k inclusive)
    cs_qv = np.concatenate(([0.0], np.cumsum(qv1m)))
    qv24 = np.zeros(n, dtype=np.float64)
    qv24[1440:] = cs_qv[1441:] - cs_qv[1 : n - 1439]

    # Trailing 60m average 1m USD volume strictly BEFORE bar k: mean(qv1m[k-60 : k])
    vol_ma60 = np.full(n, np.nan, dtype=np.float64)
    vol_ma60[60:] = (cs_qv[60:n] - cs_qv[0 : n - 60]) / 60.0
    vol_mult = np.divide(qv1m, np.maximum(1.0, vol_ma60), out=np.zeros(n), where=np.isfinite(vol_ma60))

    # Rolling 60m close SMA & STD strictly up to bar k
    cs_c = np.concatenate(([0.0], np.cumsum(c)))
    cs_c2 = np.concatenate(([0.0], np.cumsum(c * c)))
    sma60 = np.full(n, np.nan, dtype=np.float64)
    std60 = np.full(n, np.nan, dtype=np.float64)
    sma60[60:] = (cs_c[61:] - cs_c[1 : n - 59]) / 60.0
    var60 = np.maximum(1e-18, (cs_c2[61:] - cs_c2[1 : n - 59]) / 60.0 - sma60[60:] ** 2)
    std60[60:] = np.sqrt(var60)
    z60 = np.divide(c - sma60, std60, out=np.zeros(n), where=np.isfinite(std60) & (std60 > 1e-12))

    # 1m bar return & 15m return
    ret1m = np.divide(c - o, o, out=np.zeros(n), where=o > 0) * 100.0
    ret15m = np.zeros(n, dtype=np.float64)
    ret15m[15:] = np.divide(c[15:] - c[:-15], c[:-15], out=np.zeros(n - 15), where=c[:-15] > 0) * 100.0

    # Valid contiguous next bar (`ts[k+1] == ts[k] + M1_MS`)
    next_ok = np.zeros(n, dtype=bool)
    next_ok[:-1] = (ts[1:] - ts[:-1]) == M1_MS

    # Masks
    liq_ok = (qv24 >= 10_000_000.0) & next_ok & (ts <= OOS_END_MS)
    m1a_idx = np.flatnonzero(liq_ok & (z60 <= -3.0) & (ret15m <= -2.5) & (vol_mult >= 4.0))
    m1b_idx = np.flatnonzero(liq_ok & (ret1m <= -4.5) & (vol_mult >= 8.0) & (ts >= OOS_START_MS))

    if len(m1a_idx) == 0 and len(m1b_idx) == 0:
        return [], []

    fts, fpref = p1.load_funding(sym)

    # Extract M1-A trades with 60m per-symbol cooldown
    out_a = []
    last_a_ts = -10**18
    for k in m1a_idx:
        tk = int(ts[k])
        if tk - last_a_ts < 60 * M1_MS:
            continue
        sim = sim_1m_long_0b(ts, o, h, l, c, fts, fpref, int(k) + 1, sl=0.025, tp=0.045, max_bars=60)
        if sim is None:
            continue
        r0, eb, reason = sim
        last_a_ts = tk
        rng_hl = max(1e-12, float(h[k] - l[k]))
        clv = float((c[k] - l[k]) / rng_hl)
        lower_wick = float((min(o[k], c[k]) - l[k]) / rng_hl)
        tbr = float(tbv[k] / max(1e-9, vol[k]))
        ym = datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m")
        out_a.append({
            "sym": sym, "ts": tk, "ym": ym, "raw_ret_0b": r0, "eb_1m": eb, "reason": reason,
            "z60": float(z60[k]), "ret1m": float(ret1m[k]), "ret15m": float(ret15m[k]),
            "vol_mult": float(min(vol_mult[k], 50.0)), "clv": clv, "lower_wick": lower_wick,
            "tbr": tbr, "qv24_log": float(math.log10(max(1.0, qv24[k]))),
        })

    # Extract M1-B trades with 30m per-symbol cooldown
    out_b = []
    last_b_ts = -10**18
    for k in m1b_idx:
        tk = int(ts[k])
        if tk - last_b_ts < 30 * M1_MS:
            continue
        sim = sim_1m_long_0b(ts, o, h, l, c, fts, fpref, int(k) + 1, sl=0.040, tp=0.060, max_bars=30)
        if sim is None:
            continue
        r0, eb, reason = sim
        last_b_ts = tk
        ym = datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m")
        out_b.append({
            "sym": sym, "ts": tk, "ym": ym, "raw_ret_0b": r0, "eb_1m": eb, "reason": reason,
            "ret1m": float(ret1m[k]), "vol_mult": float(vol_mult[k]), "qv24_usd": float(qv24[k]),
        })

    return out_a, out_b


def apply_causal_ml_m1a(df_a: pd.DataFrame):
    """Strictly causal expanding-window Ridge (ym < m) on M1-A, keeping top-25% (q75) OOS signals."""
    feats = ["z60", "ret1m", "ret15m", "vol_mult", "clv", "lower_wick", "tbr", "qv24_log"]
    oos_frames = []
    for m in OOS_YMS:
        tr = df_a[df_a["ym"] < m]
        te = df_a[df_a["ym"] == m].copy()
        if len(te) == 0:
            continue
        if len(tr) < 100:
            te["ml_score"] = 0.0
            te["pass_q75"] = True
            oos_frames.append(te)
            continue
        X_tr = tr[feats].to_numpy(dtype=np.float64)
        y_tr = tr["raw_ret_0b"].to_numpy(dtype=np.float64)
        mu = np.nanmean(X_tr, axis=0)
        sd = np.nanstd(X_tr, axis=0) + 1e-8
        X_tr_z = np.clip((X_tr - mu) / sd, -4.0, 4.0)
        # Ridge regression (alpha = 50.0)
        lam = 50.0 * np.eye(X_tr_z.shape[1])
        w = np.linalg.solve(X_tr_z.T @ X_tr_z + lam, X_tr_z.T @ (y_tr - y_tr.mean()))
        tr_scores = X_tr_z @ w
        q75 = float(np.percentile(tr_scores, 75))

        X_te = te[feats].to_numpy(dtype=np.float64)
        X_te_z = np.clip((X_te - mu) / sd, -4.0, 4.0)
        te_scores = X_te_z @ w
        te["ml_score"] = te_scores
        te["pass_q75"] = te_scores >= q75
        oos_frames.append(te)
    if not oos_frames:
        return pd.DataFrame()
    out = pd.concat(oos_frames, ignore_index=True)
    return out[out["pass_q75"]].reset_index(drop=True)


def run_1m_portfolio(df_trades: pd.DataFrame, fee_bps: float, grid: np.ndarray, max_slots: int = 10, seed: int = 123):
    """
    Exact 10-slot unified equity pool simulator ($1,000 start, 1.0x slot = eq / 10, symbol dedupe)
    for 1-minute strategies across 15 unseen OOS months.
    """
    if df_trades.empty:
        return {"n": 0, "wr": 0.0, "pf": 0.0, "avg_ret": 0.0, "be_bps": 0.0, "net_pct": 0.0, "max_dd": 0.0, "calmar": 0.0, "sharpe": 0.0}

    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["tie"] = rng.random(len(df_s))
    df_s = df_s.sort_values(["ts", "tie"]).reset_index(drop=True)

    fee_pct = fee_bps / 100.0
    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active = []
    exec_rets = []
    exec_raw0 = []
    reasons = {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                pnl = p["notional"] * (p["ret"] / 100.0)
                eq += pnl
                if eq > peak:
                    peak = eq
                if peak > 0:
                    max_dd = max(max_dd, ((peak - eq) / peak) * 100.0)
                exec_rets.append(p["ret"])
                exec_raw0.append(p["raw0"])
                reasons[p["reason"]] = reasons.get(p["reason"], 0) + 1
            else:
                keep.append(p)
        active = keep

    for r in df_s.itertuples():
        ts = int(r.ts)
        while gi < len(grid) and grid[gi] <= ts:
            advance_to(int(grid[gi]))
            daily_eq[gi] = eq
            gi += 1
        advance_to(ts)

        if eq <= 10.0:
            break
        if len(active) >= max_slots or any(p["sym"] == r.sym for p in active):
            continue
        notional = eq / float(max_slots)
        net_ret = max(-100.0, float(r.raw_ret_0b) - fee_pct)
        active.append({
            "sym": r.sym,
            "exit_ts": ts + max(1, int(r.eb_1m)) * M1_MS,
            "notional": notional,
            "ret": net_ret,
            "raw0": float(r.raw_ret_0b),
            "reason": r.reason,
        })

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gi += 1
    advance_to(10**18)
    daily_eq[-1] = eq

    arr = np.array(exec_rets, dtype=np.float64)
    raw0 = np.array(exec_raw0, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0

    return {
        "n": len(arr),
        "wr": round(wr, 1),
        "pf": round(pf, 2),
        "avg_ret": round(float(arr.mean()), 3) if len(arr) else 0.0,
        "be_bps": round(float(raw0.mean()) * 100.0, 1) if len(raw0) else 0.0,
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "sharpe": round(sharpe, 2),
        "reasons": reasons,
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 10: 1-MINUTE SIGNAL GENERATION STRESS TEST (M1-A, M1-A-ML, M1-B) ===")
    syms = discover_1m_symbols()
    print(f"Discovered {len(syms)} symbols with 1m data in token_scanner_cache_red")

    all_a, all_b = [], []
    for idx, sym in enumerate(syms):
        oa, ob = scan_symbol_1m(sym)
        if oa:
            all_a.extend(oa)
        if ob:
            all_b.extend(ob)
        if (idx + 1) % 50 == 0 or idx + 1 == len(syms):
            print(f"  Scanned {idx+1}/{len(syms)} symbols ({time.time()-t0:.1f}s) -> M1-A raw={len(all_a)}, M1-B OOS={len(all_b)}")

    df_a_all = pd.DataFrame(all_a)
    df_a_oos = df_a_all[df_a_all["ts"] >= OOS_START_MS].copy().reset_index(drop=True) if not df_a_all.empty else pd.DataFrame()
    df_a_ml = apply_causal_ml_m1a(df_a_all) if not df_a_all.empty else pd.DataFrame()
    df_b_oos = pd.DataFrame(all_b)

    grid = p4.build_daily_grid(OOS_START_MS, OOS_END_MS)

    configs = [
        ("M1-A: 1m Stretch+Vol Scalper (-2.5%/+4.5%, 60m)", df_a_oos),
        ("M1-A-ML: Causal 1m Ridge Top-25% Scalper",        df_a_ml),
        ("M1-B: 1m Liq Wick Snapback (<= -4.5%, >=8x Vol)", df_b_oos),
    ]

    # Reference anchor from locked v9-UNIFIED-C3M2 (reproduced across Parts 7, 8, 9)
    v9_anchor = {
        "name": "v9-UNIFIED-C3M2 (15m Locked Champion)",
        "n": 390,
        "wr_str": 48.7,
        "pf_str": 1.44,
        "be_bps": 235.0,
        "REAL":   {"n": 390, "wr": 49.5, "pf": 1.54, "net_pct": 174.8, "max_dd": 11.40, "calmar": 11.15, "sharpe": 3.16},
        "STRESS": {"n": 390, "wr": 48.7, "pf": 1.44, "net_pct": 135.7, "max_dd": 11.95, "calmar": 8.70,  "sharpe": 2.90},
        "BRUTAL": {"n": 390, "wr": 47.4, "pf": 1.29, "net_pct": 78.8,  "max_dd": 13.80, "calmar": 4.75,  "sharpe": 2.15},
    }

    results = []
    for name, df_c in configs:
        r0   = run_1m_portfolio(df_c, 0.0,   grid, seed=123)
        r40  = run_1m_portfolio(df_c, 40.0,  grid, seed=123)
        r70  = run_1m_portfolio(df_c, 70.0,  grid, seed=123)
        r120 = run_1m_portfolio(df_c, 120.0, grid, seed=123)
        results.append({
            "name": name,
            "raw_candidates": int(len(df_c)),
            "RAW_0b": r0,
            "REAL_40b": r40,
            "STRESS_70b": r70,
            "BRUTAL_120b": r120,
        })

    print("\n=== 1-MINUTE SIGNAL GENERATION VS 15M v9-UNIFIED-C3M2 (15 UNSEEN OOS MONTHS) ===")
    print(f"{'Strategy':48s} | {'N':5s} | {'WR(40)':6s} | {'PF(40)':6s} | {'PF(70)':6s} | {'BE_bps':7s} | {'RAW(0b)':8s} | {'REAL(40b)':9s} | {'STR(70b)':9s} | {'MaxDD70':7s} | {'Calm70':6s}")
    print("-" * 144)
    print(f"{'v9-UNIFIED-C3M2 (15m Locked Champion)':48s} | {390:5d} | {'49.5%':>6s} | {'1.54':>6s} | {'1.44':>6s} | {'+235.0b':>7s} | {'N/A':>8s} | {'+174.8%':>9s} | {'+135.7%':>9s} | {'11.95%':>7s} | {'+8.70':>6s}")
    for r in results:
        r0, r40, r70 = r["RAW_0b"], r["REAL_40b"], r["STRESS_70b"]
        print(f"{r['name']:48s} | {r70['n']:5d} | {r40['wr']:5.1f}% | {r40['pf']:6.2f} | {r70['pf']:6.2f} | {r70['be_bps']:+6.1f}b | {r0['net_pct']:+7.1f}% | {r40['net_pct']:+8.1f}% | {r70['net_pct']:+8.1f}% | {r70['max_dd']:6.2f}% | {r70['calmar']:+6.2f}")

    with open(OUT_JSON, "w") as f:
        json.dump({"symbols_scanned": len(syms), "v9_anchor": v9_anchor, "results": results}, f, indent=2)

    # Determine verdict
    any_pass = any(r["STRESS_70b"]["net_pct"] > 0 and r["STRESS_70b"]["pf"] >= 1.25 and r["STRESS_70b"]["be_bps"] >= 100.0 for r in results)
    verdict = (
        "1M COMPLEMENT FOUND — FURTHER RED-TEAMING WARRANTED"
        if any_pass
        else "REJECT 1M SIGNAL GENERATION — FEE DRAG & NOISE CRUSH 1M EXPECTANCY VS 15M `v9-UNIFIED-C3M2`"
    )

    lines = [
        "# Red-Team Part 10: 1-Minute Signal Generation vs. Locked 15m `v9-UNIFIED-C3M2`",
        "",
        f"**Verdict:** **{verdict}**  ",
        f"**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, scanned `{len(syms)}` coins natively on 1m closed bars inside `token_scanner_cache_red/`.  ",
        "**Execution & Sizing:** 10-slot equity pool (`eq / 10`), `t+1` open entry, conservative `40 bps` stop-slippage (`0.996`), exact funding accrual, `$10M+` rolling 24h volume filter.",
        "",
        "## 1. Head-to-Head Comparison (`2025-10` to `2026-12` OOS)",
        "",
        "| Strategy | Trades (N) | WR (40b) | PF (40b) | PF (70b) | Breakeven Ceiling | RAW (0b) Net% | REAL (40b) Net% | STRESS (70b) Net% | MaxDD (70b) | Calmar (70b) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        "| **v9-UNIFIED-C3M2 (15m Locked Champion)** | 390 | 49.5% | 1.54 | 1.44 | ~+235 bps | — | **+174.8%** | **+135.7%** | **11.95%** | **+8.70** |",
    ]
    for r in results:
        r0, r40, r70 = r["RAW_0b"], r["REAL_40b"], r["STRESS_70b"]
        lines.append(
            f"| {r['name']} | {r70['n']} | {r40['wr']:.1f}% | {r40['pf']:.2f} | {r70['pf']:.2f} | **{r70['be_bps']:+.1f} bps** | "
            f"{r0['net_pct']:+.1f}% | {r40['net_pct']:+.1f}% | {r70['net_pct']:+.1f}% | {r70['max_dd']:.2f}% | {r70['calmar']:+.2f} |"
        )

    lines += [
        "",
        "## 2. Structural Autopsy (Why 1m Signals Fail vs. 15m Signals)",
        "",
    ]
    for r in results:
        r0, r40, r70, r120 = r["RAW_0b"], r["REAL_40b"], r["STRESS_70b"], r["BRUTAL_120b"]
        lines.append(
            f"- **`{r['name']}`** (raw candidates=`{r['raw_candidates']}`, executed=`{r70['n']}`): "
            f"Gross 0-bps avg trade = `{r70['be_bps']:+.1f}` bps (`RAW 0b = {r0['net_pct']:+.1f}%`), "
            f"collapsing to `{r40['net_pct']:+.1f}%` at `REAL (40b)`, `{r70['net_pct']:+.1f}%` at `STRESS (70b)`, "
            f"and `{r120['net_pct']:+.1f}%` at `BRUTAL (120b)`. Exit breakdown: `{r70['reasons']}`."
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
