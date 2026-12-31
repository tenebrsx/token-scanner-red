#!/usr/bin/env python3
"""
Trade Reviewer v7 — Final Adversarial Validation of Champion Engine v6-B
Engine: ML Top25% LONG + SQ_BLEED SHORT, 10 slots, Pace2, 48h max hold,
        1.0x Market FLUSH_L / 0.5x +0.75% Buy-Stop CALM_L / 1.5x Market SQ_BLEED,
        flush-priority tie-break then RND-Tie.
Checks:
  1. 100-Seed RND-Tie Monte Carlo (seed = 1..100, REAL 0.40% & STRESS 0.70% RT)
  2. 1-Minute Intrabar Execution Parity on 90-Day 1m Vault (token_scanner_90d/chunks_v2/{c1,c2,c3})
  3. Shuffled-Score Leakage & Attribution Sanity Check (within-bar + within-month + shuffled-label)
  4. Live Slippage Ceiling (0.20%..0.90% RT sweep) & Per-Bucket Breakeven RT Fee Audit
"""

import os
import json
import math
import bisect
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
CACHE_DIR = "/Users/tenebrisx/token_scanner_cache"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m_v5.csv")
REPORT_PATH = os.path.join(BASE_DIR, "ADVERSARIAL_REPORT_V6B.md")

FEATURES = [
    "longScore", "shortScore", "chg24", "chg4h", "chg1h", "qv24Log",
    "btc1h", "btc24", "btc7d", "btcVsEma7", "btcVsEma30", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "oiDiv", "whaleLS", "retailLong",
    "cvd", "zScore", "stretch", "rsi14", "atrPct", "bbWidth", "distEma7d",
    "belowVwap", "inAirPocket", "bosBull", "bosBear", "chochBear",
    "sfpHi", "sfpLo", "wickAbs", "isSqueeze"
]

M1_MS = 60_000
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


def walk_forward_longs(df_l: pd.DataFrame, shuffle_labels: bool = False, seed: int = 99):
    months = sorted(df_l["ym"].unique())
    oos_months = months[3:]
    rng = np.random.default_rng(seed)
    X_all = df_l[FEATURES].values.astype(np.float64)
    y_all = np.clip(df_l["ret_none"].values.astype(np.float64), -15.0, 25.0)
    ym_all = df_l["ym"].values

    out_rows = []
    for m in oos_months:
        tr_mask = ym_all < m
        te_mask = ym_all == m
        if tr_mask.sum() < 200 or te_mask.sum() == 0:
            continue
        X_tr, y_tr = X_all[tr_mask], y_all[tr_mask].copy()
        if shuffle_labels:
            rng.shuffle(y_tr)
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


def run_v6b_portfolio(
    df_trades: pd.DataFrame,
    rt_fee_pct: float = 0.40,
    seed: int = 123,
    use_1m_cols: bool = False,
):
    """
    Exact champion v6-B engine:
      - 10 slots, Pace2 (max 2 entries/4h per side), exact exitBar/exitTs release
      - 1.0x Market FLUSH_L / 0.5x +0.75% Buy-Stop CALM_L (4b TTL) / 1.5x Market SQ_BLEED
      - Flush-priority tie-break then RND-Tie(seed)
      - rt_fee_pct adjusts from baked-in 0.40% REAL baseline: delta = rt_fee_pct - 0.40
    """
    fee_delta = rt_fee_pct - 0.40
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    start_eq = 1000.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0

    active = []
    recent_filled_long = []
    recent_filled_short = []
    exec_rets = []
    exec_pnls = []
    n_long, n_short = 0, 0
    m_pnl = {}

    buckets = {
        "FLUSH_L":  {"rets": [], "pnls": []},
        "CALM_L":   {"rets": [], "pnls": []},
        "SQ_BLEED": {"rets": [], "pnls": []},
    }

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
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
                    buckets[p["bucket"]]["rets"].append(p["ret"])
                    buckets[p["bucket"]]["pnls"].append(pnl)
                    if eq > peak:
                        peak = eq
                    dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                    if dd > max_dd:
                        max_dd = dd
                    exec_rets.append(p["ret"])
                    exec_pnls.append(pnl)
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while next_sample_ts <= ts:
            advance_to(next_sample_ts)
            daily_eq.append(eq)
            next_sample_ts += DAY_MS

        advance_to(ts)

        if len(active) >= 10:
            continue
        if any(p["sym"] == row.sym for p in active):
            continue

        if row.side == "LONG":
            recent_filled_long = [t for t in recent_filled_long if ts - t < 4 * HOUR_MS]
            pending_l_4h = sum(1 for p in active if p["side"] == "LONG" and p["order_ts"] > ts - 4 * HOUR_MS and (not p["filled"] or p["fill_ts"] > ts))
            if len(recent_filled_long) + pending_l_4h >= 2:
                continue
        else:
            recent_filled_short = [t for t in recent_filled_short if ts - t < 4 * HOUR_MS]
            if len(recent_filled_short) >= 2:
                continue

        if row.side == "LONG":
            is_fl = int(row.is_btc_flush) == 1
            mult = 1.0 if is_fl else 0.5
            bucket = "FLUSH_L" if is_fl else "CALM_L"
        else:
            is_fl = False
            mult = 1.5
            bucket = "SQ_BLEED"

        notional = (eq / 10.0) * mult
        if notional <= 10.0:
            continue

        use_stop = (row.side == "LONG") and (not is_fl)

        if use_stop:
            if use_1m_cols:
                trig = int(row.trig_1m) == 1
                fill_ts = int(row.fill_ts_1m)
                exit_ts = int(row.exit_ts_1m)
                ret = float(row.ret_1m) - fee_delta
            else:
                trig = int(row.trig_stop75) == 1
                fb = int(row.fb_stop75)
                eb = int(row.eb_stop75)
                fill_ts = ts + fb * M15_MS
                exit_ts = ts + max(fb, eb) * M15_MS
                ret = float(row.ret_stop75) - fee_delta

            if trig:
                active.append({
                    "sym": row.sym, "side": "LONG", "bucket": bucket, "order_ts": ts,
                    "fill_ts": fill_ts, "exit_ts": exit_ts, "filled": True,
                    "notional": notional, "ret": ret, "ym": row.ym
                })
                n_long += 1
                recent_filled_long.append(fill_ts)
            else:
                expiry_ts = ts + 4 * M15_MS
                active.append({
                    "sym": row.sym, "side": "LONG", "bucket": bucket, "order_ts": ts,
                    "fill_ts": expiry_ts, "exit_ts": expiry_ts, "filled": False,
                    "notional": 0.0, "ret": 0.0, "ym": row.ym
                })
        else:
            if use_1m_cols:
                fill_ts = int(row.fill_ts_1m)
                exit_ts = int(row.exit_ts_1m)
                ret = float(row.ret_1m) - fee_delta
            else:
                eb = max(1, int(row.eb_none))
                fill_ts = ts
                exit_ts = ts + eb * M15_MS
                ret = float(row.ret_none) - fee_delta

            active.append({
                "sym": row.sym, "side": row.side, "bucket": bucket, "order_ts": ts,
                "fill_ts": fill_ts, "exit_ts": exit_ts, "filled": True,
                "notional": notional, "ret": ret, "ym": row.ym
            })
            if row.side == "LONG":
                n_long += 1
                recent_filled_long.append(fill_ts)
            else:
                n_short += 1
                recent_filled_short.append(fill_ts)

    while next_sample_ts <= t_max + 2 * DAY_MS:
        advance_to(next_sample_ts)
        daily_eq.append(eq)
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    uw_pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0

    parr = np.array(exec_pnls, dtype=np.float64)
    pw = parr[parr > 0]
    pl = parr[parr <= 0]
    nw_pf = float(pw.sum() / np.abs(pl.sum())) if len(pl) and np.abs(pl.sum()) > 0 else 99.0

    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - start_eq) / start_eq) * 100.0

    days = max(1.0, (t_max - t_min) / DAY_MS)
    years = days / 365.0
    cagr = (((eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0

    eq_arr = np.array(daily_eq, dtype=np.float64)
    d_rets = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(d_rets.mean()) / float(d_rets.std())) * math.sqrt(365.0) if len(d_rets) > 10 and d_rets.std() > 1e-9 else 0.0

    attrib = {}
    for bk, d in buckets.items():
        ba = np.array(d["rets"], dtype=np.float64)
        bp = np.array(d["pnls"], dtype=np.float64)
        bw = ba[ba > 0]
        bl = ba[ba <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else (99.0 if len(bw) else 0.0)
        attrib[bk] = {
            "n": len(ba),
            "wr": round(100.0 * len(bw) / len(ba), 1) if len(ba) else 0.0,
            "avg": round(float(ba.mean()), 3) if len(ba) else 0.0,
            "pf": round(bpf, 2),
            "pnl": round(float(bp.sum()), 1) if len(bp) else 0.0,
        }

    return {
        "net_pct": net_pct,
        "cagr": cagr,
        "sharpe": sharpe,
        "max_dd": max_dd,
        "calmar": calmar,
        "uw_pf": uw_pf,
        "nw_pf": nw_pf,
        "wr": wr,
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "attrib": attrib,
    }


# ---------- 1m Vault Helpers (Check 2) ----------
def load_funding(sym: str):
    fp = os.path.join(CACHE_DIR, "mega_7y/funding", f"{sym}.json")
    if not os.path.exists(fp):
        return [], [0.0]
    with open(fp, "r") as f:
        arr = json.load(f)
    mp = {}
    if isinstance(arr, list):
        for e in arr:
            t = int(e[0]) if isinstance(e, list) else int(e.get("time", 0))
            r = float(e[1]) if isinstance(e, list) else float(e.get("rate", 0))
            if t > 0 and math.isfinite(r):
                mp[round(t / M1_MS) * M1_MS] = r
    items = sorted(mp.items())
    ts = [x[0] for x in items]
    pref = [0.0]
    acc = 0.0
    for _, r in items:
        acc += r
        pref.append(acc)
    return ts, pref


def f_sum(f_ts, f_pref, s_ts, e_ts):
    if not f_ts or e_ts <= s_ts:
        return 0.0
    i1 = bisect.bisect_right(f_ts, s_ts)
    i2 = bisect.bisect_right(f_ts, e_ts)
    return f_pref[i2] - f_pref[i1]


def load_1m_klines(sym: str):
    mp = {}
    for c in ("c1", "c2", "c3"):
        fp = os.path.join(CACHE_DIR, "token_scanner_90d/chunks_v2", c, f"{sym}.json")
        if not os.path.exists(fp):
            continue
        with open(fp, "r") as f:
            arr = json.load(f)
        if isinstance(arr, list):
            for r in arr:
                t = int(r[0])
                c_px = float(r[4])
                if t > 0 and c_px > 0:
                    mp[t] = (t, float(r[1]), float(r[2]), float(r[3]), c_px)
    if not mp:
        return None, None
    kl = [mp[t] for t in sorted(mp.keys())]
    ts_list = [x[0] for x in kl]
    return kl, ts_list


def load_15m_close_map(sym: str):
    fp = os.path.join(CACHE_DIR, "token_scanner_90d/klines15m", f"{sym}.json")
    if not os.path.exists(fp):
        return {}
    with open(fp, "r") as f:
        arr = json.load(f)
    return {int(r[0]): float(r[4]) for r in arr if len(r) >= 5}


def sim_1m_trade(kl1m, ts1m, f_ts, f_pref, sig_ts, sig_close, is_long, is_stop, sl, tp, max_h):
    """
    Exact 1-minute ground-truth replay starting at sig_ts + 15m.
    Returns dict: trig, fill_ts, exit_ts, ret (0.40% RT REAL), reason, gap_slip_bps, surge_bps
    """
    start_ts = sig_ts + M15_MS
    lo = bisect.bisect_left(ts1m, start_ts)
    if lo >= len(kl1m) or ts1m[lo] > start_ts + 5 * M1_MS:
        return None

    gap_slip_bps = 0.0
    surge_bps = 0.0
    if is_stop:
        stop_trig = sig_close * 1.0075
        fill_idx = -1
        end_w = min(len(kl1m), lo + 60)  # 4 x 15m = 60 1m bars
        for i in range(lo, end_w):
            if kl1m[i][2] >= stop_trig:  # 1m high >= stopPrice
                fill_idx = i
                break
        if fill_idx < 0:
            return {
                "trig": 0, "fill_ts": start_ts + 60 * M1_MS, "exit_ts": start_ts + 60 * M1_MS,
                "ret": 0.0, "reason": "EXP", "gap_slip_bps": 0.0, "surge_bps": 0.0
            }
        b0 = kl1m[fill_idx]
        fill_px = max(b0[1], stop_trig)
        gap_slip_bps = ((fill_px - stop_trig) / stop_trig) * 10000.0
        surge_bps = max(0.0, ((b0[4] - stop_trig) / stop_trig) * 10000.0)
        fill_ts = b0[0]
        stop_px = fill_px * (1.0 - sl)
        tp_px = fill_px * (1.0 + tp)

        # Fill bar SL check
        if b0[3] <= stop_px:
            xp = stop_px * 0.996
            ret = max(-100.0, ((xp - fill_px) / fill_px) * 100.0 - 0.40)
            return {
                "trig": 1, "fill_ts": fill_ts, "exit_ts": fill_ts + M1_MS,
                "ret": ret, "reason": "SL", "gap_slip_bps": gap_slip_bps, "surge_bps": surge_bps
            }
        scan_start = fill_idx + 1
    else:
        fill_idx = lo
        b0 = kl1m[fill_idx]
        fill_px = b0[1]
        fill_ts = b0[0]
        stop_px = fill_px * (1.0 - sl) if is_long else fill_px * (1.0 + sl)
        tp_px = fill_px * (1.0 + tp) if is_long else fill_px * (1.0 - tp)
        scan_start = fill_idx

    max_bars = max_h * 60
    end_idx = min(len(kl1m), fill_idx + max_bars)
    for idx in range(scan_start, end_idx):
        bt, o, h, l, c = kl1m[idx]
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * f_sum(f_ts, f_pref, fill_ts, bt) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            rem = (((xp - fill_px) if is_long else (fill_px - xp)) / fill_px) * 100.0
            return {
                "trig": 1, "fill_ts": fill_ts, "exit_ts": bt + M1_MS,
                "ret": max(-100.0, rem + f_acc - 0.40), "reason": "SL",
                "gap_slip_bps": gap_slip_bps, "surge_bps": surge_bps
            }
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * f_sum(f_ts, f_pref, fill_ts, bt) * 100.0
            return {
                "trig": 1, "fill_ts": fill_ts, "exit_ts": bt + M1_MS,
                "ret": tp * 100.0 + f_acc - 0.40, "reason": "TP",
                "gap_slip_bps": gap_slip_bps, "surge_bps": surge_bps
            }

    b_end = kl1m[end_idx - 1]
    f_end = (-1.0 if is_long else 1.0) * f_sum(f_ts, f_pref, fill_ts, b_end[0] + M1_MS) * 100.0
    rem = (((b_end[4] - fill_px) if is_long else (fill_px - b_end[4])) / fill_px) * 100.0
    return {
        "trig": 1, "fill_ts": fill_ts, "exit_ts": b_end[0] + M1_MS,
        "ret": max(-100.0, rem + f_end - 0.40), "reason": "TIME",
        "gap_slip_bps": gap_slip_bps, "surge_bps": surge_bps
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)
    df_sq["ml_score"] = (-df_sq["chg24"].values / 10.0)

    oos_l = walk_forward_longs(df_l, shuffle_labels=False)
    oos_l_top25 = oos_l[oos_l["ml_pct"] >= 0.75].copy()
    comb_v6b = pd.concat([oos_l_top25, df_sq], ignore_index=True)

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER v7 — FINAL ADVERSARIAL VALIDATION OF CHAMPION ENGINE v6-B ===")
    log("Engine: ML Top25% LONG + SQ_BLEED SHORT | 10s | Pace2 | 48h | 1.0x Mkt FLUSH_L / 0.5x +0.75% Stop CALM_L / 1.5x Mkt SQ_BLEED")

    # Sanity check seed=123 matches v6-B
    chk_r = run_v6b_portfolio(comb_v6b, rt_fee_pct=0.40, seed=123)
    chk_s = run_v6b_portfolio(comb_v6b, rt_fee_pct=0.70, seed=123)
    log(f"Control Verification (seed=123): REAL {chk_r['net_pct']:+.1f}% (MaxDD {chk_r['max_dd']:.1f}%, UW-PF {chk_r['uw_pf']:.2f}, NW-PF {chk_r['nw_pf']:.2f}) | STRESS {chk_s['net_pct']:+.1f}% (MaxDD {chk_s['max_dd']:.1f}%, UW-PF {chk_s['uw_pf']:.2f}, NW-PF {chk_s['nw_pf']:.2f})\n")

    # =========================================================================
    # CHECK 1: 100-SEED RND-TIE MONTE CARLO (seed = 1..100)
    # =========================================================================
    log("=== CHECK 1: 100-SEED RND-TIE MONTE CARLO (seed = 1..100, 15 OOS MONTHS) ===")
    metrics = ["net_pct", "cagr", "sharpe", "max_dd", "calmar", "uw_pf", "nw_pf"]
    mc_res = {}
    for fee_lbl, fee_val in [("REAL (0.40% RT)", 0.40), ("STRESS (0.70% RT)", 0.70)]:
        runs = [run_v6b_portfolio(comb_v6b, rt_fee_pct=fee_val, seed=s) for s in range(1, 101)]
        mc_res[fee_lbl] = runs
        log(f"\n[{fee_lbl}]")
        log(f"{'Metric':18s} | {'Median':9s} | {'Mean':9s} | {'p05 (Worst)':11s} | {'p95 (Best)':11s}")
        log("-" * 68)
        for m in metrics:
            vals = np.array([r[m] for r in runs], dtype=np.float64)
            med, mn, p05, p95 = np.median(vals), np.mean(vals), np.percentile(vals, 5), np.percentile(vals, 95)
            # Note: for max_dd, p95 is worst drawdown and p05 is best; still report exact p05 and p95 cleanly
            suf = "%" if m in ("net_pct", "cagr", "max_dd") else ""
            sgn = "+" if m in ("net_pct", "cagr", "sharpe", "calmar") else ""
            log(f"{m:18s} | {med:{sgn}8.2f}{suf:1s} | {mn:{sgn}8.2f}{suf:1s} | {p05:{sgn}10.2f}{suf:1s} | {p95:{sgn}10.2f}{suf:1s}")
        pct_pos = 100.0 * sum(1 for r in runs if r["net_pct"] > 0) / len(runs)
        pct_dd25 = 100.0 * sum(1 for r in runs if r["max_dd"] < 25.0) / len(runs)
        log(f"  -> Seeds Profitable: {pct_pos:.0f}/100 | Seeds with MaxDD < 25%: {pct_dd25:.0f}/100")

    # =========================================================================
    # CHECK 2: 1-MINUTE INTRABAR EXECUTION PARITY (90-DAY 1M VAULT)
    # =========================================================================
    log("\n=== CHECK 2: 1-MINUTE INTRABAR EXECUTION PARITY (90-DAY 1M VAULT, ts >= 2026-09-25) ===")
    w90_start = int(pd.Timestamp("2026-09-25", tz="UTC").timestamp() * 1000)
    sub90 = comb_v6b[comb_v6b["ts"] >= w90_start].copy().reset_index(drop=True)
    syms90 = sorted(sub90["sym"].unique())

    rows_parity = []
    slip_gaps = []
    slip_surges = []
    stop_15_trig = 0
    stop_1m_trig = 0
    stop_both_trig = 0
    outcome_flips = 0
    same_bar_15m_vs_1m_diff = []

    for sym in syms90:
        kl1m, ts1m = load_1m_klines(sym)
        if kl1m is None:
            continue
        c15_map = load_15m_close_map(sym)
        f_ts, f_pref = load_funding(sym)
        s_rows = sub90[sub90["sym"] == sym]
        for r in s_rows.itertuples():
            sig_ts = int(r.ts)
            sig_close = c15_map.get(sig_ts)
            if not sig_close:
                continue
            is_long = (r.side == "LONG")
            is_fl = (int(r.is_btc_flush) == 1)
            is_stop = is_long and (not is_fl)
            sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)
            res1m = sim_1m_trade(kl1m, ts1m, f_ts, f_pref, sig_ts, sig_close, is_long, is_stop, sl, tp, max_h)
            if res1m is None:
                continue

            d_row = r._asdict()
            d_row["trig_1m"] = res1m["trig"]
            d_row["fill_ts_1m"] = res1m["fill_ts"]
            d_row["exit_ts_1m"] = res1m["exit_ts"]
            d_row["ret_1m"] = res1m["ret"]
            rows_parity.append(d_row)

            if is_stop:
                t15 = int(r.trig_stop75) == 1
                t1m = res1m["trig"] == 1
                if t15:
                    stop_15_trig += 1
                if t1m:
                    stop_1m_trig += 1
                    slip_gaps.append(res1m["gap_slip_bps"])
                    slip_surges.append(res1m["surge_bps"])
                if t15 and t1m:
                    stop_both_trig += 1
                    diff = res1m["ret"] - float(r.ret_stop75)
                    same_bar_15m_vs_1m_diff.append(diff)
                    if (res1m["ret"] > 0) != (float(r.ret_stop75) > 0):
                        outcome_flips += 1
            else:
                diff = res1m["ret"] - float(r.ret_none)
                same_bar_15m_vs_1m_diff.append(diff)
                if (res1m["ret"] > 0) != (float(r.ret_none) > 0):
                    outcome_flips += 1

    df_p90 = pd.DataFrame(rows_parity)
    p15_r = run_v6b_portfolio(df_p90, rt_fee_pct=0.40, seed=123, use_1m_cols=False)
    p1m_r = run_v6b_portfolio(df_p90, rt_fee_pct=0.40, seed=123, use_1m_cols=True)
    p15_s = run_v6b_portfolio(df_p90, rt_fee_pct=0.70, seed=123, use_1m_cols=False)
    p1m_s = run_v6b_portfolio(df_p90, rt_fee_pct=0.70, seed=123, use_1m_cols=True)

    log(f"Overlapping 90d Signals Audited: {len(df_p90):,} across {df_p90['sym'].nunique()} coins")
    log(f"(a) CALM_L +0.75% Buy-Stop Trigger Match: 15m={stop_15_trig} vs 1m={stop_1m_trig} (Overlap={stop_both_trig})")
    log(f"    1m Gap-Slippage beyond stopPrice: Mean {np.mean(slip_gaps):.2f} bps | Median {np.median(slip_gaps):.2f} bps | p95 {np.percentile(slip_gaps, 95):.2f} bps")
    log(f"    1m Trigger-Bar Close Surge above stopPrice (worst-case intrabar): Mean {np.mean(slip_surges):.1f} bps | Median {np.median(slip_surges):.1f} bps")
    log(f"(b) 15m vs 1m Per-Trade Return Delta (1m - 15m): Mean {np.mean(same_bar_15m_vs_1m_diff):+.3f}% | Win/Loss Sign Flips: {outcome_flips}/{len(same_bar_15m_vs_1m_diff)} ({100.0*outcome_flips/max(1,len(same_bar_15m_vs_1m_diff)):.2f}%)")
    log(f"(c) 90d Portfolio Replay Comparison (seed=123):")
    log(f"    15m Sim (REAL 0.40%):   Net {p15_r['net_pct']:+6.1f}% | MaxDD {p15_r['max_dd']:5.1f}% | UW-PF {p15_r['uw_pf']:.2f} | NW-PF {p15_r['nw_pf']:.2f} | {p15_r['n']}t ({p15_r['n_long']}L/{p15_r['n_short']}S)")
    log(f"    1m  Truth (REAL 0.40%): Net {p1m_r['net_pct']:+6.1f}% | MaxDD {p1m_r['max_dd']:5.1f}% | UW-PF {p1m_r['uw_pf']:.2f} | NW-PF {p1m_r['nw_pf']:.2f} | {p1m_r['n']}t ({p1m_r['n_long']}L/{p1m_r['n_short']}S) | Delta: Net {p1m_r['net_pct']-p15_r['net_pct']:+.1f}%, MaxDD {p1m_r['max_dd']-p15_r['max_dd']:+.1f}%")
    log(f"    15m Sim (STR  0.70%):   Net {p15_s['net_pct']:+6.1f}% | MaxDD {p15_s['max_dd']:5.1f}% | UW-PF {p15_s['uw_pf']:.2f} | NW-PF {p15_s['nw_pf']:.2f}")
    log(f"    1m  Truth (STR  0.70%): Net {p1m_s['net_pct']:+6.1f}% | MaxDD {p1m_s['max_dd']:5.1f}% | UW-PF {p1m_s['uw_pf']:.2f} | NW-PF {p1m_s['nw_pf']:.2f} | Delta: Net {p1m_s['net_pct']-p15_s['net_pct']:+.1f}%, MaxDD {p1m_s['max_dd']-p15_s['max_dd']:+.1f}%")

    # =========================================================================
    # CHECK 3: SHUFFLED-SCORE LEAKAGE & ATTRIBUTION SANITY CHECK
    # =========================================================================
    log("\n=== CHECK 3: SHUFFLED-SCORE LEAKAGE & ATTRIBUTION SANITY CHECK (SQ_BLEED INTACT) ===")
    rng_sh = np.random.default_rng(777)

    # 3A: Shuffle ML scores across symbols strictly WITHIN each timestamp ts (for bars with >=2 signals)
    oos_wb = oos_l.copy()
    for _, grp_idx in oos_wb.groupby("ts").groups.items():
        if len(grp_idx) > 1:
            perm = rng_sh.permutation(grp_idx)
            oos_wb.loc[grp_idx, "ml_pct"] = oos_wb.loc[perm, "ml_pct"].values
            oos_wb.loc[grp_idx, "ml_score"] = oos_wb.loc[perm, "ml_score"].values
    comb_wb = pd.concat([oos_wb[oos_wb["ml_pct"] >= 0.75], df_sq], ignore_index=True)

    # 3B: Full within-month cross-sectional shuffle of ML scores across all symbols in month m (eliminates single-bar survival)
    oos_wm = oos_l.copy()
    for _, grp_idx in oos_wm.groupby("ym").groups.items():
        perm = rng_sh.permutation(grp_idx)
        oos_wm.loc[grp_idx, "ml_pct"] = oos_wm.loc[perm, "ml_pct"].values
        oos_wm.loc[grp_idx, "ml_score"] = oos_wm.loc[perm, "ml_score"].values
    comb_wm = pd.concat([oos_wm[oos_wm["ml_pct"] >= 0.75], df_sq], ignore_index=True)

    # 3C: Full Shuffled-Label Walk-Forward Retrain (v2-style)
    shuf_lbl_l = walk_forward_longs(df_l, shuffle_labels=True, seed=99)
    comb_sl = pd.concat([shuf_lbl_l[shuf_lbl_l["ml_pct"] >= 0.75], df_sq], ignore_index=True)

    for lbl, cdf in [
        ("Real v6-B (Unshuffled)", comb_v6b),
        ("3A. Within-Bar Score Shuffle (same-ts)", comb_wb),
        ("3B. Within-Month Score Shuffle (all L)", comb_wm),
        ("3C. Shuffled-Label Walk-Forward Retrain", comb_sl),
    ]:
        pr = run_v6b_portfolio(cdf, rt_fee_pct=0.40, seed=123)
        ps = run_v6b_portfolio(cdf, rt_fee_pct=0.70, seed=123)
        fl_p = pr["attrib"]["FLUSH_L"]["pnl"]
        cm_p = pr["attrib"]["CALM_L"]["pnl"]
        sq_p = pr["attrib"]["SQ_BLEED"]["pnl"]
        fl_pf = pr["attrib"]["FLUSH_L"]["pf"]
        cm_pf = pr["attrib"]["CALM_L"]["pf"]
        log(f"{lbl:40s} | REAL {pr['net_pct']:+6.1f}% (DD {pr['max_dd']:4.1f}%, NW-PF {pr['nw_pf']:.2f}) | STR {ps['net_pct']:+6.1f}% | L-PnL: FL {fl_p:+6.1f}(PF {fl_pf:.2f}), CM {cm_p:+6.1f}(PF {cm_pf:.2f}) | SQ {sq_p:+6.1f}")

    # =========================================================================
    # CHECK 4: LIVE SLIPPAGE CEILING & BUCKET BREAKEVEN AUDIT (0.20% .. 0.90% RT)
    # =========================================================================
    log("\n=== CHECK 4: LIVE SLIPPAGE CEILING & PER-BUCKET BREAKEVEN AUDIT (0.20% to 0.90% RT) ===")
    log(f"{'RT Fee':7s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'UW-PF':5s} | {'NW-PF':5s} | {'FLUSH_L Avg/PnL':17s} | {'CALM_L Avg/PnL':17s} | {'SQ_BLEED Avg/PnL':17s}")
    log("-" * 124)
    for fee in [0.20, 0.30, 0.40, 0.50, 0.60, 0.70, 0.80, 0.90]:
        p = run_v6b_portfolio(comb_v6b, rt_fee_pct=fee, seed=123)
        a = p["attrib"]
        s_fl = f"{a['FLUSH_L']['avg']:+.2f}%/{a['FLUSH_L']['pnl']:+.0f}$"
        s_cm = f"{a['CALM_L']['avg']:+.2f}%/{a['CALM_L']['pnl']:+.0f}$"
        s_sq = f"{a['SQ_BLEED']['avg']:+.2f}%/{a['SQ_BLEED']['pnl']:+.0f}$"
        log(f"{fee:6.2f}% | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['uw_pf']:5.2f} | {p['nw_pf']:5.2f} | {s_fl:17s} | {s_cm:17s} | {s_sq:17s}")

    # Exact Breakeven RT Fee per bucket (from REAL 0.40% avg + 0.40% gross)
    be_fl = chk_r["attrib"]["FLUSH_L"]["avg"] + 0.40
    be_cm = chk_r["attrib"]["CALM_L"]["avg"] + 0.40
    be_sq = chk_r["attrib"]["SQ_BLEED"]["avg"] + 0.40
    # Combined portfolio breakeven fee via fine sweep
    be_port = 0.0
    for f_test in np.linspace(0.40, 2.00, 161):
        pt = run_v6b_portfolio(comb_v6b, rt_fee_pct=float(f_test), seed=123)
        if pt["net_pct"] <= 0:
            be_port = float(f_test)
            break
    log(f"\nExact Breakeven Round-Trip Friction Ceiling (Max Allowable Total RT Fee + Slippage):")
    log(f"  - FLUSH_L (Market 1.0x):       {be_fl:.2f}% RT ({be_fl/2:.2f}% per side)")
    log(f"  - CALM_L (+0.75% Stop 0.5x):   {be_cm:.2f}% RT ({be_cm/2:.2f}% per side)")
    log(f"  - SQ_BLEED (Market 1.5x):      {be_sq:.2f}% RT ({be_sq/2:.2f}% per side)")
    log(f"  - Combined v6-B Portfolio:     {be_port:.2f}% RT ({be_port/2:.2f}% per side)")

    with open(REPORT_PATH, "w") as f:
        f.write("# Trade Reviewer v7 — Adversarial Validation Report (`v6-B` Champion Engine)\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")
    print(f"\nSaved -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
