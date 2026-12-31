#!/usr/bin/env python3
"""
Trade Reviewer Engine v4 — Confirmation Stop-Entry, BTC Flush Throttle & Causal BE Ratchet
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12
Baseline: v3-0 (ML Top25% LONG + SQ_BLEED SHORT, 10s, Pace2, RND-Tie, 1.0x equal sizing, 48h max hold)
Fee Tiers: REAL = 0.40% RT (0.20% taker/side), STRESS = 0.70% RT (0.35% taker/side)
"""

import os
import math
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
LAB_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/signal_remodel_lab"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v4.csv")
REPORT_V4_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V4.md")
AUTOPSY_V4_PATH = os.path.join(LAB_DIR, "AUTOPSY_LOG_V4.md")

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


def run_portfolio_v4(
    df_trades: pd.DataFrame,
    use_stop_entry: bool = False,
    use_btc_throttle: bool = False,
    use_be_ratchet: bool = False,
    max_slots: int = 10,
    max_per_4h: int = 2,
    stress: bool = False,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["sort_key"] = rng.random(len(df_s))
    df_s = df_s.sort_values(["ts", "sort_key"]).reset_index(drop=True)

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

    # Audits
    placed_stops = []
    blocked_longs = []

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
    open_counts = []
    next_sample_ts = t_min + DAY_MS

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

        if len(active) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in active):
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

        # Causal BTC Macro-Flush Long Throttle (strictly historical BTC 4h & 24h returns up to signalBar)
        if use_btc_throttle and row.side == "LONG":
            if float(row.btc4h) < -3.0 or float(row.btc24) < -6.0:
                blocked_longs.append({
                    "ym": row.ym,
                    "ret_mkt": float(row.ret_none) - (0.30 if stress else 0.0),
                    "btc4h": float(row.btc4h),
                    "btc24": float(row.btc24),
                })
                continue

        notional = eq / max_slots
        if notional <= 10.0:
            continue

        if row.side == "LONG" and use_stop_entry:
            trig = int(row.trig_stop) == 1
            fb = int(row.fb_stop)
            fbar_sl = int(row.fbar_sl_stop) == 1
            eb = int(row.eb_stop_be) if use_be_ratchet else int(row.eb_stop)
            ret_real = float(row.ret_stop_be) if use_be_ratchet else float(row.ret_stop)
            ret = ret_real - (0.30 if stress else 0.0)  # TAKER fees: 0.40% REAL / 0.70% STRESS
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
                    "sym": row.sym, "side": "LONG", "order_ts": ts,
                    "fill_ts": fill_ts, "exit_ts": exit_ts, "filled": True,
                    "notional": notional, "ret": ret, "ym": row.ym
                })
                n_long += 1
                recent_filled_long.append(fill_ts)
            else:
                expiry_ts = ts + 4 * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "order_ts": ts,
                    "fill_ts": expiry_ts, "exit_ts": expiry_ts, "filled": False,
                    "notional": 0.0, "ret": 0.0, "ym": row.ym
                })
        else:
            ret_real = float(row.ret_mkt_be) if use_be_ratchet else float(row.ret_none)
            eb = max(1, int(row.eb_mkt_be) if use_be_ratchet else int(row.eb_none))
            ret = ret_real - (0.30 if stress else 0.0)
            exit_ts = ts + eb * M15_MS
            active.append({
                "sym": row.sym, "side": row.side, "order_ts": ts,
                "fill_ts": ts, "exit_ts": exit_ts, "filled": True,
                "notional": notional, "ret": ret, "ym": row.ym
            })
            if row.side == "LONG":
                n_long += 1
                recent_filled_long.append(ts)
            else:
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

    stop_audit = None
    if placed_stops:
        trig_l = [x for x in placed_stops if x["trig"]]
        exp_l = [x for x in placed_stops if not x["trig"]]
        stop_audit = {
            "placed": len(placed_stops),
            "triggered": len(trig_l),
            "expired": len(exp_l),
            "fill_pct": round(100.0 * len(trig_l) / len(placed_stops), 1),
            "trig_avg_stop": round(float(np.mean([x["ret_stop"] for x in trig_l])), 2) if trig_l else 0.0,
            "trig_avg_mkt": round(float(np.mean([x["ret_mkt"] for x in trig_l])), 2) if trig_l else 0.0,
            "exp_avg_mkt": round(float(np.mean([x["ret_mkt"] for x in exp_l])), 2) if exp_l else 0.0,
            "trig_wr_stop": round(100.0 * sum(1 for x in trig_l if x["ret_stop"] > 0) / len(trig_l), 1) if trig_l else 0.0,
            "exp_wr_mkt": round(100.0 * sum(1 for x in exp_l if x["ret_mkt"] > 0) / len(exp_l), 1) if exp_l else 0.0,
            "fbar_sl_cnt": sum(1 for x in trig_l if x["fbar_sl"]),
            "fbar_sl_pct": round(100.0 * sum(1 for x in trig_l if x["fbar_sl"]) / len(trig_l), 2) if trig_l else 0.0,
        }

    btc_audit = None
    if use_btc_throttle:
        br = np.array([x["ret_mkt"] for x in blocked_longs], dtype=np.float64)
        bw = br[br > 0]
        bl = br[br <= 0]
        btc_audit = {
            "blocked_n": len(br),
            "avg_ret": round(float(br.mean()), 2) if len(br) else 0.0,
            "wr": round(100.0 * len(bw) / len(br), 1) if len(br) else 0.0,
            "pf": round(float(bw.sum() / np.abs(bl.sum())), 2) if len(bl) and np.abs(bl.sum()) > 0 else 99.0,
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
        "fill_pct": f"{stop_audit['fill_pct']:.1f}%" if stop_audit else "100.0%",
        "avg_open": round(avg_open, 2),
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
        "stop_audit": stop_audit,
        "btc_audit": btc_audit,
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)

    oos_l = walk_forward_longs(df_l)
    oos_l_top25 = oos_l[oos_l["ml_pct"] >= 0.75].copy()
    df_sq["ml_score"] = (-df_sq["chg24"].values / 10.0)

    comb = pd.concat([oos_l_top25, df_sq], ignore_index=True)

    # Full pool BTC flush counterfactual (before slot/pace filtering)
    pool_flush = oos_l_top25[(oos_l_top25["btc4h"] < -3.0) | (oos_l_top25["btc24"] < -6.0)]
    pf_w = pool_flush[pool_flush["ret_none"] > 0]["ret_none"].sum()
    pf_l = abs(pool_flush[pool_flush["ret_none"] <= 0]["ret_none"].sum())
    pool_flush_stats = {
        "n": len(pool_flush),
        "pct_of_pool": round(100.0 * len(pool_flush) / len(oos_l_top25), 1),
        "avg_real": round(float(pool_flush["ret_none"].mean()), 2) if len(pool_flush) else 0.0,
        "wr_real": round(100.0 * (pool_flush["ret_none"] > 0).mean(), 1) if len(pool_flush) else 0.0,
        "pf_real": round(float(pf_w / pf_l), 2) if pf_l > 0 else 99.0,
    }

    variants = [
        ("v4-0: Control (v3-0 Mkt, 10s, Pace2, RND)",    False, False, False),
        ("v4-A: +0.75% Buy-Stop Confirm (4b TTL)",       True,  False, False),
        ("v4-B: BTC Macro-Flush Throttle (Mkt)",         False, True,  False),
        ("v4-C: Causal BE Ratchet (+6%->+0.6%, Mkt)",    False, False, True),
        ("v4-D: Combined (Stop + BTC Throttle + BE)",    True,  True,  True),
    ]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER ENGINE v4 — CONFIRMATION STOP, BTC THROTTLE & CAUSAL BE RATCHET (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log(f"OOS Pool: {len(oos_l_top25):,} Walk-Forward ML Top25% LONGs + {len(df_sq):,} SQ_BLEED SHORTs | Fees: REAL 0.40% RT / STRESS 0.70% RT\n")

    hdr = f"{'Config':44s} | {'Fee':4s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'WR%':5s} | {'Trades(L/S)':14s} | {'Fill%':6s} | {'AvgOp':5s} | {'GrnM':5s}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, u_stop, u_btc, u_be in variants:
        pr = run_portfolio_v4(comb, use_stop_entry=u_stop, use_btc_throttle=u_btc, use_be_ratchet=u_be, stress=False)
        ps = run_portfolio_v4(comb, use_stop_entry=u_stop, use_btc_throttle=u_btc, use_be_ratchet=u_be, stress=True)
        results[name] = (pr, ps)
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            tstr = f"{p['n']:4d}({p['n_long']}/{p['n_short']})"
            log(f"{name:44s} | {tag:4s} | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['pf']:4.2f} | {p['wr']:4.1f}% | {tstr:14s} | {p['fill_pct']:6s} | {p['avg_open']:5.2f} | {p['green_m']:5s}")

    # Confirmation Stop Audit (v4-A & v4-D)
    log("\n=== CONFIRMATION BUY-STOP AUDIT (+0.75%, 4-BAR TTL, TAKER FEES) ===")
    shdr = f"{'Variant':44s} | {'Fee':4s} | {'Placed':6s} | {'Fill%':6s} | {'TrigStop%':9s} | {'TrigMkt%':8s} | {'ExpMkt%':8s} | {'TrigWR':6s} | {'ExpWR':6s} | {'FBarSL':10s}"
    log(shdr)
    log("-" * len(shdr))
    for name in ("v4-A: +0.75% Buy-Stop Confirm (4b TTL)", "v4-D: Combined (Stop + BTC Throttle + BE)"):
        for tag, p in [("REAL", results[name][0]), ("STR ", results[name][1])]:
            a = p["stop_audit"]
            fsl = f"{a['fbar_sl_cnt']}({a['fbar_sl_pct']:.2f}%)"
            log(f"{name:44s} | {tag:4s} | {a['placed']:6d} | {a['fill_pct']:5.1f}% | {a['trig_avg_stop']:+8.2f}% | {a['trig_avg_mkt']:+7.2f}% | {a['exp_avg_mkt']:+7.2f}% | {a['trig_wr_stop']:5.1f}% | {a['exp_wr_mkt']:5.1f}% | {fsl:10s}")

    # BTC Throttle Audit (v4-B)
    b_r = results["v4-B: BTC Macro-Flush Throttle (Mkt)"][0]["btc_audit"]
    b_s = results["v4-B: BTC Macro-Flush Throttle (Mkt)"][1]["btc_audit"]
    log("\n=== BTC MACRO-FLUSH LONG THROTTLE AUDIT (BTC_4h < -3.0% OR BTC_24h < -6.0%) ===")
    log(f"Full OOS Top25% Pool: {pool_flush_stats['n']} blocked ({pool_flush_stats['pct_of_pool']}% of 6,111) | Counterfactual Market REAL: Avg {pool_flush_stats['avg_real']:+.2f}%, WR {pool_flush_stats['wr_real']:.1f}%, PF {pool_flush_stats['pf_real']:.2f}")
    log(f"Portfolio-Eligible (v4-B): {b_r['blocked_n']} blocked | Counterfactual Market REAL: Avg {b_r['avg_ret']:+.2f}%, WR {b_r['wr']:.1f}%, PF {b_r['pf']:.2f} | STRESS: Avg {b_s['avg_ret']:+.2f}%, WR {b_s['wr']:.1f}%, PF {b_s['pf']:.2f}")

    # Monthly PnL comparison across all 5 variants (REAL)
    log("\n=== MONTHLY OOS PNL BREAKDOWN (REAL 0.40% RT, USD from $1,000 start) ===")
    m_keys = sorted(results["v4-0: Control (v3-0 Mkt, 10s, Pace2, RND)"][0]["m_pnl"].keys())
    mhdr = f"{'Month':8s} | {'v4-0(Ctrl)':10s} | {'v4-A(Stop)':10s} | {'v4-B(BTC)':10s} | {'v4-C(BE)':10s} | {'v4-D(Comb)':10s}"
    log(mhdr)
    log("-" * len(mhdr))
    for ym in m_keys:
        vals = [results[v[0]][0]["m_pnl"].get(ym, 0.0) for v in variants]
        mark = " <-- DD" if ym in ("2026-01", "2026-10") else ""
        log(f"{ym:8s} | {vals[0]:+10.1f} | {vals[1]:+10.1f} | {vals[2]:+10.1f} | {vals[3]:+10.1f} | {vals[4]:+10.1f}{mark}")

    # Write REVIEWER_REPORT_V4.md
    with open(REPORT_V4_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v4 — Confirmation Stop, BTC Flush Throttle & Causal BE Ratchet Report\n\n")
        f.write("**Window:** 15 strict OOS months (`2025-10` to `2026-12`), Walk-Forward ML Top25% LONG + `SQ_BLEED` SHORT (`BTC < EMA30d`).  \n")
        f.write("**Fee Tiers:** `REAL 0.40%` RT (`0.20%`/side taker) / `STRESS 0.70%` RT (`0.35%`/side taker).\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    # Write AUTOPSY_LOG_V4.md
    c0_r, c0_s = results["v4-0: Control (v3-0 Mkt, 10s, Pace2, RND)"]
    ca_r, ca_s = results["v4-A: +0.75% Buy-Stop Confirm (4b TTL)"]
    cb_r, cb_s = results["v4-B: BTC Macro-Flush Throttle (Mkt)"]
    cc_r, cc_s = results["v4-C: Causal BE Ratchet (+6%->+0.6%, Mkt)"]
    cd_r, cd_s = results["v4-D: Combined (Stop + BTC Throttle + BE)"]

    sa_r = ca_r["stop_audit"]
    autopsy = [
        "# Signal Remodel Lab — Trade Reviewer v4 Autopsy Log",
        "",
        f"**Control (`v4-0`):** REAL `{c0_r['net_pct']:+.1f}%` / MaxDD `{c0_r['max_dd']:.1f}%` / PF `{c0_r['pf']:.2f}` / `{c0_r['n']}` trades | STRESS `{c0_s['net_pct']:+.1f}%` / MaxDD `{c0_s['max_dd']:.1f}%` / PF `{c0_s['pf']:.2f}`.",
        "",
        "## Variant Verdicts",
        f"- **v4-A (+0.75% Buy-Stop Confirm, 4b TTL):** REAL `{ca_r['net_pct']:+.1f}%` / MaxDD `{ca_r['max_dd']:.1f}%` / Calmar `{ca_r['calmar']:+.2f}` / PF `{ca_r['pf']:.2f}` | STRESS `{ca_s['net_pct']:+.1f}%` / MaxDD `{ca_s['max_dd']:.1f}%` / PF `{ca_s['pf']:.2f}`.",
        f"- **v4-B (BTC Macro-Flush Long Throttle):** REAL `{cb_r['net_pct']:+.1f}%` / MaxDD `{cb_r['max_dd']:.1f}%` / Calmar `{cb_r['calmar']:+.2f}` / PF `{cb_r['pf']:.2f}` | STRESS `{cb_s['net_pct']:+.1f}%` / MaxDD `{cb_s['max_dd']:.1f}%` / PF `{cb_s['pf']:.2f}`.",
        f"- **v4-C (Causal BE Ratchet +6% -> +0.6%):** REAL `{cc_r['net_pct']:+.1f}%` / MaxDD `{cc_r['max_dd']:.1f}%` / Calmar `{cc_r['calmar']:+.2f}` / PF `{cc_r['pf']:.2f}` | STRESS `{cc_s['net_pct']:+.1f}%` / MaxDD `{cc_s['max_dd']:.1f}%` / PF `{cc_s['pf']:.2f}`.",
        f"- **v4-D (Combined Stop + BTC Throttle + BE):** REAL `{cd_r['net_pct']:+.1f}%` / MaxDD `{cd_r['max_dd']:.1f}%` / Calmar `{cd_r['calmar']:+.2f}` / PF `{cd_r['pf']:.2f}` | STRESS `{cd_s['net_pct']:+.1f}%` / MaxDD `{cd_s['max_dd']:.1f}%` / PF `{cd_s['pf']:.2f}`.",
        "",
        "## Confirmation Stop Audit (`v4-A`, REAL 0.40% RT)",
        f"- Placed: `{sa_r['placed']}` | Triggered: `{sa_r['triggered']}` (`{sa_r['fill_pct']}%`) | Expired: `{sa_r['expired']}`.",
        f"- Triggered signals: Avg Stop-Entry `{sa_r['trig_avg_stop']:+.2f}%` (WR `{sa_r['trig_wr_stop']}%`) | Avg Market `{sa_r['trig_avg_mkt']:+.2f}%`.",
        f"- Expired signals: Avg Market `{sa_r['exp_avg_mkt']:+.2f}%` (WR `{sa_r['exp_wr_mkt']}%`).",
        f"- Fill-bar SL hit rate: `{sa_r['fbar_sl_cnt']}` trades (`{sa_r['fbar_sl_pct']}%` of triggered).",
        "",
        "## BTC Macro-Flush Throttle Audit (`v4-B`)",
        f"- Full Top25% Pool blocked: `{pool_flush_stats['n']}` (`{pool_flush_stats['pct_of_pool']}%`) -> Counterfactual REAL Avg `{pool_flush_stats['avg_real']:+.2f}%`, WR `{pool_flush_stats['wr_real']}%`, PF `{pool_flush_stats['pf_real']}`.",
        f"- Portfolio-eligible blocked: `{b_r['blocked_n']}` -> Counterfactual REAL Avg `{b_r['avg_ret']:+.2f}%`, WR `{b_r['wr']}%`, PF `{b_r['pf']}` (STRESS Avg `{b_s['avg_ret']:+.2f}%`, PF `{b_s['pf']}`).",
        "",
        "## Worst Drawdown Months Check (`2026-01` & `2026-10`, REAL USD)",
        f"- `2026-01`: v4-0 `{c0_r['m_pnl'].get('2026-01', 0):+.1f}` | v4-A `{ca_r['m_pnl'].get('2026-01', 0):+.1f}` | v4-B `{cb_r['m_pnl'].get('2026-01', 0):+.1f}` | v4-C `{cc_r['m_pnl'].get('2026-01', 0):+.1f}` | v4-D `{cd_r['m_pnl'].get('2026-01', 0):+.1f}`.",
        f"- `2026-10`: v4-0 `{c0_r['m_pnl'].get('2026-10', 0):+.1f}` | v4-A `{ca_r['m_pnl'].get('2026-10', 0):+.1f}` | v4-B `{cb_r['m_pnl'].get('2026-10', 0):+.1f}` | v4-C `{cc_r['m_pnl'].get('2026-10', 0):+.1f}` | v4-D `{cd_r['m_pnl'].get('2026-10', 0):+.1f}`.",
        "",
        "## Full Monthly OOS PnL Table (REAL USD)",
        "```",
        mhdr,
        "-" * len(mhdr),
    ]
    for ym in m_keys:
        vals = [results[v[0]][0]["m_pnl"].get(ym, 0.0) for v in variants]
        autopsy.append(f"{ym:8s} | {vals[0]:+10.1f} | {vals[1]:+10.1f} | {vals[2]:+10.1f} | {vals[3]:+10.1f} | {vals[4]:+10.1f}")
    autopsy.append("```")
    autopsy.append("")

    with open(AUTOPSY_V4_PATH, "w") as f:
        f.write("\n".join(autopsy))

    print(f"\nSaved -> {REPORT_V4_PATH}\nSaved -> {AUTOPSY_V4_PATH}")


if __name__ == "__main__":
    main()
