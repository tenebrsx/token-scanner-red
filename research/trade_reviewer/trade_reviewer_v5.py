#!/usr/bin/env python3
"""
Trade Reviewer Engine v5 — Buy-Stop Sensitivity, Regime-Weighted Sizing & Regime-Gated ML Tiers
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12
Baseline: v4-A (ML Top25% LONG +0.75% buy-stop 4b TTL + SQ_BLEED SHORT market, 10s, Pace2, RND-Tie, 1.0x, 48h hold)
Causal Regime Flag: is_btc_flush = (btc4h < -3.0%) OR (btc24 < -6.0%) strictly from historical BTCUSDT 15m bars up to signalBar.
Fee Tiers: REAL = 0.40% RT (0.20% taker/side), STRESS = 0.70% RT (0.35% taker/side).
"""

import os
import math
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
LAB_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v5.csv")
REPORT_V5_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V5.md")
AUTOPSY_V5_PATH = os.path.join(LAB_DIR, "AUTOPSY_LOG_V5.md")

FEATURES = [
    "longScore", "shortScore", "chg24", "chg4h", "chg1h", "qv24Log",
    "btc1h", "btc24", "btc7d", "btcVsEma7", "btcVsEma30", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "oiDiv", "whaleLS", "retailLong",
    "cvd", "zScore", "stretch", "rsi14", "atrPct", "bbWidth", "distEma7d",
    "belowVwap", "inAirPocket", "bosBull", "bosBear", "chochBear",
    "sfpHi", "sfpLo", "wickAbs", "isSqueeze"
]

M15_MS = 900_000
HOUR_MS = 3_600_000
DAY_MS = 86_400_000


class StumpGBDT:
    def __init__(self, n_trees=45, lr=0.08, n_bins=8):
        self.n_trees = n_trees
        self.lr = lr
        self.n_bins = n_bins
        self.base = 0.0
        self.trees = []

    def fit(self, X: np.ndarray, y: np.ndarray):
        self.base = float(y.mean())
        pred = np.full_like(y, self.base, dtype=np.float64)
        self.trees = []
        n_samples, n_feats = X.shape
        qs = np.linspace(0.12, 0.88, self.n_bins)
        thresholds = [np.unique(np.quantile(X[:, j], qs)) for j in range(n_feats)]
        for _ in range(self.n_trees):
            resid = y - pred
            best_gain = -1.0
            best_stump = None
            total_sum = resid.sum()
            for j in range(n_feats):
                col = X[:, j]
                for thr in thresholds[j]:
                    left = col <= thr
                    nl = int(left.sum())
                    nr = n_samples - nl
                    if nl < 40 or nr < 40:
                        continue
                    sl = resid[left].sum()
                    sr = total_sum - sl
                    gain = (sl * sl) / nl + (sr * sr) / nr
                    if gain > best_gain:
                        best_gain = gain
                        best_stump = (j, float(thr), float(sl / nl), float(sr / nr))
            if best_stump is None:
                break
            j, thr, vl, vr = best_stump
            self.trees.append(best_stump)
            pred += self.lr * np.where(X[:, j] <= thr, vl, vr)
        return self

    def predict(self, X: np.ndarray) -> np.ndarray:
        pred = np.full(X.shape[0], self.base, dtype=np.float64)
        for j, thr, vl, vr in self.trees:
            pred += self.lr * np.where(X[:, j] <= thr, vl, vr)
        return pred


def fit_ridge(X: np.ndarray, y: np.ndarray, alpha: float = 300.0):
    mu = X.mean(axis=0)
    sd = X.std(axis=0)
    sd[sd < 1e-8] = 1.0
    Xn = (X - mu) / sd
    Xb = np.column_stack([np.ones(len(Xn)), Xn])
    reg = np.eye(Xb.shape[1]) * alpha
    reg[0, 0] = 0.0
    w = np.linalg.solve(Xb.T @ Xb + reg, Xb.T @ y)
    return mu, sd, w


def pred_ridge(X: np.ndarray, model) -> np.ndarray:
    mu, sd, w = model
    Xn = (X - mu) / sd
    Xb = np.column_stack([np.ones(len(Xn)), Xn])
    return Xb @ w


def walk_forward_longs(df_l: pd.DataFrame):
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]
    X_all = df_l[FEATURES].values.astype(np.float64)
    y_all = np.clip(df_l["ret_none"].values.astype(np.float64), -15.0, 25.0)
    ym_all = df_l["ym"].values

    out_rows = []
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if tr_mask.sum() < 200 or te_mask.sum() == 0:
            continue
        X_tr, y_tr = X_all[tr_mask], y_all[tr_mask]
        X_te = X_all[te_mask]

        rm = fit_ridge(X_tr, y_tr, alpha=300.0)
        p_r_tr, p_r_te = pred_ridge(X_tr, rm), pred_ridge(X_te, rm)

        gb = StumpGBDT(n_trees=45, lr=0.08, n_bins=8).fit(X_tr, y_tr)
        p_g_tr, p_g_te = gb.predict(X_tr), gb.predict(X_te)

        z_r_tr = (p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_tr = (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_tr = 0.45 * z_r_tr + 0.55 * z_g_tr

        z_r_te = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g_te = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens_te = 0.45 * z_r_te + 0.55 * z_g_te

        pct_rank = np.searchsorted(np.sort(ens_tr), ens_te) / len(ens_tr)

        te_df = df_l.iloc[np.where(te_mask)[0]].copy()
        te_df["ml_score"] = ens_te
        te_df["ml_pct"] = pct_rank
        out_rows.append(te_df)

    return pd.concat(out_rows, ignore_index=True)


def run_portfolio_v5(
    df_trades: pd.DataFrame,
    stop_type: str = "stop75",          # "stop75" (+0.75%) or "stop50" (+0.50%)
    flush_priority: bool = False,       # True: prioritize is_btc_flush signals first on within-bar ties
    mult_flush_l: float = 1.0,          # slot multiplier for is_btc_flush LONG
    mult_calm_l: float = 1.0,           # slot multiplier for !is_btc_flush LONG
    mult_short: float = 1.0,            # slot multiplier for SQ_BLEED SHORT
    notional_capped: bool = False,      # False: hard 10-position count; True: open_notional + new_notional <= 10 * (eq/10)
    max_slots: int = 10,
    max_per_4h: int = 2,
    stress: bool = False,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["rnd_tie"] = rng.random(len(df_s))
    if flush_priority:
        df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
        df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)
    else:
        df_s = df_s.sort_values(["ts", "rnd_tie"]).reset_index(drop=True)

    start_eq = 1000.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0

    active = []
    recent_filled_long = []
    recent_filled_short = []
    exec_rets = []
    n_long, n_short = 0, 0
    m_pnl = {}

    # Bucket attribution: FLUSH_L, CALM_L, SQ_BLEED
    buckets = {
        "FLUSH_L":  {"rets": [], "pnl": 0.0},
        "CALM_L":   {"rets": [], "pnl": 0.0},
        "SQ_BLEED": {"rets": [], "pnl": 0.0},
    }
    placed_stops = []

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
    open_counts = []
    next_sample_ts = t_min + DAY_MS

    trig_col = f"trig_{stop_type}"
    fb_col = f"fb_{stop_type}"
    fsl_col = f"fbar_sl_{stop_type}"
    eb_col = f"eb_{stop_type}"
    ret_col = f"ret_{stop_type}"

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                if p["filled"]:
                    pnl = p["notional"] * (p["ret"] / 100.0)
                    eq += pnl
                    m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                    buckets[p["bucket"]]["rets"].append(p["ret"])
                    buckets[p["bucket"]]["pnl"] += pnl
                    if eq > peak:
                        peak = eq
                    dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                    if dd > max_dd:
                        max_dd = dd
                    exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while next_sample_ts <= ts:
            advance_to(next_sample_ts)
            daily_eq.append(eq)
            open_now = sum(1 for p in active if p["filled"] and p["fill_ts"] <= next_sample_ts < p["exit_ts"])
            open_counts.append(open_now)
            next_sample_ts += DAY_MS

        advance_to(ts)

        if any(p["sym"] == row.sym for p in active):
            continue

        # Determine sizing multiplier & bucket
        if row.side == "LONG":
            is_fl = int(row.is_btc_flush) == 1
            mult = mult_flush_l if is_fl else mult_calm_l
            bucket = "FLUSH_L" if is_fl else "CALM_L"
        else:
            mult = mult_short
            bucket = "SQ_BLEED"

        single_slot = eq / max_slots
        notional = single_slot * mult
        if notional <= 10.0:
            continue

        # Capacity gate: count-based (10 slots) vs notional-capped (<= 10.0x single-slot notional)
        if notional_capped:
            cur_notional = sum(p["reserved_notional"] for p in active)
            if cur_notional + notional > (max_slots * single_slot) + 1e-6:
                continue
        else:
            if len(active) >= max_slots:
                continue

        # Rolling 4h pacing per side
        if max_per_4h > 0:
            if row.side == "LONG":
                recent_filled_long = [t for t in recent_filled_long if ts - t < 4 * HOUR_MS]
                pending_l_4h = sum(1 for p in active if p["side"] == "LONG" and p["order_ts"] > ts - 4 * HOUR_MS and (not p["filled"] or p["fill_ts"] > ts))
                if len(recent_filled_long) + pending_l_4h >= max_per_4h:
                    continue
            else:
                recent_filled_short = [t for t in recent_filled_short if ts - t < 4 * HOUR_MS]
                if len(recent_filled_short) >= max_per_4h:
                    continue

        if row.side == "LONG":
            trig = int(getattr(row, trig_col)) == 1
            fb = int(getattr(row, fb_col))
            fbar_sl = int(getattr(row, fsl_col)) == 1
            eb = int(getattr(row, eb_col))
            ret = float(getattr(row, ret_col)) - (0.30 if stress else 0.0)
            ret_mkt = float(row.ret_none) - (0.30 if stress else 0.0)

            placed_stops.append({
                "trig": trig,
                "fbar_sl": fbar_sl,
                "ret_stop": ret,
                "ret_mkt": ret_mkt,
            })

            if trig:
                fill_ts = ts + fb * M15_MS
                exit_ts = ts + max(fb, eb) * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "bucket": bucket, "order_ts": ts,
                    "fill_ts": fill_ts, "exit_ts": exit_ts, "filled": True,
                    "notional": notional, "reserved_notional": notional, "ret": ret, "ym": row.ym
                })
                n_long += 1
                recent_filled_long.append(fill_ts)
            else:
                expiry_ts = ts + 4 * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "bucket": bucket, "order_ts": ts,
                    "fill_ts": expiry_ts, "exit_ts": expiry_ts, "filled": False,
                    "notional": 0.0, "reserved_notional": notional, "ret": 0.0, "ym": row.ym
                })
        else:
            ret = float(row.ret_none) - (0.30 if stress else 0.0)
            eb = max(1, int(row.eb_none))
            exit_ts = ts + eb * M15_MS
            active.append({
                "sym": row.sym, "side": "SQ_BLEED", "bucket": "SQ_BLEED", "order_ts": ts,
                "fill_ts": ts, "exit_ts": exit_ts, "filled": True,
                "notional": notional, "reserved_notional": notional, "ret": ret, "ym": row.ym
            })
            n_short += 1
            recent_filled_short.append(ts)

    while next_sample_ts <= t_max + 2 * DAY_MS:
        advance_to(next_sample_ts)
        daily_eq.append(eq)
        open_now = sum(1 for p in active if p["filled"] and p["fill_ts"] <= next_sample_ts < p["exit_ts"])
        open_counts.append(open_now)
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - start_eq) / start_eq) * 100.0

    days = max(1.0, (t_max - t_min) / DAY_MS)
    years = days / 365.0
    cagr = (((eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0

    eq_arr = np.array(daily_eq, dtype=np.float64)
    d_rets = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(d_rets.mean()) / float(d_rets.std())) * math.sqrt(365.0) if len(d_rets) > 10 and d_rets.std() > 1e-9 else 0.0
    avg_open = float(np.mean(open_counts)) if open_counts else 0.0
    green_m = sum(1 for v in m_pnl.values() if v > 0)

    # Bucket attribution summary
    attrib = {}
    for bk, d in buckets.items():
        ba = np.array(d["rets"], dtype=np.float64)
        bw = ba[ba > 0]
        bl = ba[ba <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else (99.0 if len(bw) else 0.0)
        attrib[bk] = {
            "n": len(ba),
            "wr": round(100.0 * len(bw) / len(ba), 1) if len(ba) else 0.0,
            "avg": round(float(ba.mean()), 2) if len(ba) else 0.0,
            "pf": round(bpf, 2),
            "pnl": round(d["pnl"], 1),
        }

    trig_l = [x for x in placed_stops if x["trig"]]
    exp_l = [x for x in placed_stops if not x["trig"]]
    stop_audit = {
        "placed": len(placed_stops),
        "triggered": len(trig_l),
        "expired": len(exp_l),
        "fill_pct": round(100.0 * len(trig_l) / len(placed_stops), 1) if placed_stops else 0.0,
        "trig_avg_stop": round(float(np.mean([x["ret_stop"] for x in trig_l])), 2) if trig_l else 0.0,
        "trig_avg_mkt": round(float(np.mean([x["ret_mkt"] for x in trig_l])), 2) if trig_l else 0.0,
        "exp_avg_mkt": round(float(np.mean([x["ret_mkt"] for x in exp_l])), 2) if exp_l else 0.0,
        "trig_wr_stop": round(100.0 * sum(1 for x in trig_l if x["ret_stop"] > 0) / len(trig_l), 1) if trig_l else 0.0,
        "exp_wr_mkt": round(100.0 * sum(1 for x in exp_l if x["ret_mkt"] > 0) / len(exp_l), 1) if exp_l else 0.0,
        "fbar_sl_cnt": sum(1 for x in trig_l if x["fbar_sl"]),
        "fbar_sl_pct": round(100.0 * sum(1 for x in trig_l if x["fbar_sl"]) / len(trig_l), 2) if trig_l else 0.0,
    }

    return {
        "final_eq": round(eq, 2),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "pf": round(pf, 2),
        "wr": round(wr, 1),
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "fill_pct": f"{stop_audit['fill_pct']:.1f}%",
        "avg_open": round(avg_open, 2),
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
        "attrib": attrib,
        "stop_audit": stop_audit,
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)
    df_sq["ml_score"] = (-df_sq["chg24"].values / 10.0)

    oos_l = walk_forward_longs(df_l)
    oos_l_top25 = oos_l[oos_l["ml_pct"] >= 0.75].copy()

    # v5-D gated long pool: Top25% during BTC flush, Top10% during calm
    oos_l_v5d = oos_l[
        ((oos_l["is_btc_flush"] == 1) & (oos_l["ml_pct"] >= 0.75)) |
        ((oos_l["is_btc_flush"] == 0) & (oos_l["ml_pct"] >= 0.90))
    ].copy()

    comb_std = pd.concat([oos_l_top25, df_sq], ignore_index=True)
    comb_v5d = pd.concat([oos_l_v5d, df_sq], ignore_index=True)

    variants = [
        # (Name, df_in, stop_type, flush_prio, mult_fl, mult_cm, mult_sh, notional_cap)
        ("v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)",     comb_std, "stop75", False, 1.0, 1.0, 1.0, False),
        ("v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)",    comb_std, "stop50", False, 1.0, 1.0, 1.0, False),
        ("v5-B: Regime Tilt (1.0x Flush / 0.5x Calm, 10s)",  comb_std, "stop75", True,  1.0, 0.5, 1.0, False),
        ("v5-C: Asym Sizing (1.5x Fl / 0.5x Cm, NotlCap)",   comb_std, "stop75", True,  1.5, 0.5, 1.0, True),
        ("v5-D: Regime ML Gate (Top25% Fl / Top10% Calm)",   comb_v5d, "stop75", False, 1.0, 1.0, 1.0, False),
    ]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER ENGINE v5 — REGIME-WEIGHTED ALLOCATION & BUY-STOP SENSITIVITY (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log(f"OOS Pools: Top25%={len(oos_l_top25):,} (Flush={int((oos_l_top25['is_btc_flush']==1).sum()):,}, Calm={int((oos_l_top25['is_btc_flush']==0).sum()):,}) | v5-D Gated={len(oos_l_v5d):,} | SQ_BLEED={len(df_sq):,}")
    log("Fees: REAL 0.40% RT / STRESS 0.70% RT (Taker on all entries & exits)\n")

    hdr = f"{'Config':48s} | {'Fee':4s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'WR%':5s} | {'Trades(L/S)':14s} | {'Fill%':6s} | {'AvgOp':5s} | {'GrnM':5s}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, df_in, stype, fprio, mfl, mcm, msh, ncap in variants:
        pr = run_portfolio_v5(df_in, stop_type=stype, flush_priority=fprio, mult_flush_l=mfl, mult_calm_l=mcm, mult_short=msh, notional_capped=ncap, stress=False)
        ps = run_portfolio_v5(df_in, stop_type=stype, flush_priority=fprio, mult_flush_l=mfl, mult_calm_l=mcm, mult_short=msh, notional_capped=ncap, stress=True)
        results[name] = (pr, ps)
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            tstr = f"{p['n']:4d}({p['n_long']}/{p['n_short']})"
            log(f"{name:48s} | {tag:4s} | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['pf']:4.2f} | {p['wr']:4.1f}% | {tstr:14s} | {p['fill_pct']:6s} | {p['avg_open']:5.2f} | {p['green_m']:5s}")

    # Regime Attribution Table
    log("\n=== REGIME ATTRIBUTION TABLE (is_btc_flush LONG vs !is_btc_flush LONG vs SQ_BLEED SHORT) ===")
    ahdr = f"{'Variant':48s} | {'Fee':4s} | {'Bucket':8s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'NetPnL$':9s}"
    log(ahdr)
    log("-" * len(ahdr))
    for name, _, _, _, _, _, _, _ in variants:
        for tag, p in [("REAL", results[name][0]), ("STR ", results[name][1])]:
            for bk in ("FLUSH_L", "CALM_L", "SQ_BLEED"):
                a = p["attrib"][bk]
                log(f"{name:48s} | {tag:4s} | {bk:8s} | {a['n']:4d} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['pnl']:+9.1f}")

    # Buy-Stop Audit (+0.50% vs +0.75%)
    log("\n=== BUY-STOP SENSITIVITY AUDIT (+0.75% v5-0 vs +0.50% v5-A, 4-BAR TTL) ===")
    shdr = f"{'Variant':48s} | {'Fee':4s} | {'Placed':6s} | {'Fill%':6s} | {'TrigStop%':9s} | {'TrigMkt%':8s} | {'ExpMkt%':8s} | {'TrigWR':6s} | {'ExpWR':6s} | {'FBarSL':10s}"
    log(shdr)
    log("-" * len(shdr))
    for name in ("v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)", "v5-A: +0.50% Buy-Stop Sensitivity (1.0x, 10s)"):
        for tag, p in [("REAL", results[name][0]), ("STR ", results[name][1])]:
            a = p["stop_audit"]
            fsl = f"{a['fbar_sl_cnt']}({a['fbar_sl_pct']:.2f}%)"
            log(f"{name:48s} | {tag:4s} | {a['placed']:6d} | {a['fill_pct']:5.1f}% | {a['trig_avg_stop']:+8.2f}% | {a['trig_avg_mkt']:+7.2f}% | {a['exp_avg_mkt']:+7.2f}% | {a['trig_wr_stop']:5.1f}% | {a['exp_wr_mkt']:5.1f}% | {fsl:10s}")

    # Monthly PnL breakdown (REAL)
    log("\n=== MONTHLY OOS PNL BREAKDOWN (REAL 0.40% RT, USD from $1,000 start) ===")
    m_keys = sorted(results["v5-0: Control (v4-A, +0.75% Stop, 1.0x, 10s)"][0]["m_pnl"].keys())
    mhdr = f"{'Month':8s} | {'v5-0(Ctrl)':10s} | {'v5-A(.50%)':10s} | {'v5-B(1/.5)':10s} | {'v5-C(1.5/.5)':12s} | {'v5-D(T10C)':10s}"
    log(mhdr)
    log("-" * len(mhdr))
    for ym in m_keys:
        vals = [results[v[0]][0]["m_pnl"].get(ym, 0.0) for v in variants]
        mark = " <-- CHK" if ym in ("2026-01", "2026-10", "2026-11") else ""
        log(f"{ym:8s} | {vals[0]:+10.1f} | {vals[1]:+10.1f} | {vals[2]:+10.1f} | {vals[3]:+12.1f} | {vals[4]:+10.1f}{mark}")

    # Write REVIEWER_REPORT_V5.md
    with open(REPORT_V5_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v5 — Regime-Weighted Allocation & Buy-Stop Sensitivity Report\n\n")
        f.write("**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  \n")
        f.write("**Causal Regime:** `is_btc_flush = (btc4h < -3.0%) OR (btc24 < -6.0%)` strictly from historical BTCUSDT 15m bars up to `signalBar`.  \n")
        f.write("**Fee Tiers:** `REAL 0.40%` RT / `STRESS 0.70%` RT (Taker on all entries & exits).\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    # Write AUTOPSY_LOG_V5.md
    with open(AUTOPSY_V5_PATH, "w") as f:
        f.write("# Signal Remodel Lab — Trade Reviewer v5 Autopsy Log\n\n")
        f.write("## Variant Summary\n")
        for name, _, _, _, _, _, _, _ in variants:
            pr, ps = results[name]
            f.write(f"- **{name}:** REAL `{pr['net_pct']:+.1f}%` (CAGR `{pr['cagr']:+.1f}%`, Sharpe `{pr['sharpe']:+.2f}`, MaxDD `{pr['max_dd']:.1f}%`, Calmar `{pr['calmar']:+.2f}`, PF `{pr['pf']:.2f}`, WR `{pr['wr']:.1f}%`, `{pr['n']}` trades `{pr['n_long']}L/{pr['n_short']}S`, `{pr['green_m']}` green) | STRESS `{ps['net_pct']:+.1f}%` (MaxDD `{ps['max_dd']:.1f}%`, Calmar `{ps['calmar']:+.2f}`, PF `{ps['pf']:.2f}`, `{ps['green_m']}` green).\n")
        f.write("\n## Regime Attribution, Buy-Stop Audit & Monthly Breakdown\n\n```\n")
        # Include the 3 audit sections directly
        start_idx = next(i for i, ln in enumerate(lines) if "=== REGIME ATTRIBUTION TABLE" in ln)
        f.write("\n".join(lines[start_idx:]))
        f.write("\n```\n")

    print(f"\nSaved -> {REPORT_V5_PATH}\nSaved -> {AUTOPSY_V5_PATH}")


if __name__ == "__main__":
    main()
