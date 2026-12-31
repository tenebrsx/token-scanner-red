#!/usr/bin/env python3
"""
Trade Reviewer Engine — Step 2: Ground-Up Quantitative Autopsy & Strictly Causal Walk-Forward ML
Reads:  research/trade_reviewer/dataset_18m.csv
Writes: research/trade_reviewer/REVIEWER_REPORT.md + oos_predictions.csv
"""

import os
import math
import numpy as np
import pandas as pd

BASE_DIR = "/Users/tenebrisx/Downloads/token-scanner copy/research/trade_reviewer"
CSV_PATH = os.path.join(BASE_DIR, "dataset_18m.csv")
REPORT_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT.md")
PRED_PATH = os.path.join(BASE_DIR, "oos_predictions.csv")

FEATURES = [
    "longScore", "shortScore", "chg24", "chg4h", "chg1h", "qv24Log",
    "btc1h", "btc24", "btc7d", "btcVsEma7", "btcVsEma30", "rsBtc",
    "frBps", "fVelBps", "oiChg1h", "oiDiv", "whaleLS", "retailLong",
    "cvd", "zScore", "stretch", "rsi14", "atrPct", "bbWidth", "distEma7d",
    "belowVwap", "inAirPocket", "bosBull", "bosBear", "chochBear",
    "sfpHi", "sfpLo", "wickAbs", "isSqueeze"
]


def period_of(ym: str) -> str:
    if ym < "2026-01":
        return "25H2"
    if ym < "2026-07":
        return "26H1"
    return "26H2"


def perf_stats(arr: np.ndarray) -> dict:
    arr = arr[np.isfinite(arr)]
    n = len(arr)
    if n == 0:
        return {"n": 0, "wr": 0.0, "pf": 0.0, "avg": 0.0, "ex10": 0.0, "sum": 0.0}
    w = arr[arr > 0]
    l = arr[arr <= 0]
    gw = float(w.sum()) if len(w) else 0.0
    gl = float(np.abs(l.sum())) if len(l) else 0.0
    pf = gw / gl if gl > 0 else 99.0
    s = np.sort(arr)[::-1]
    drop = min(10, max(1, int(n * 0.15))) if n > 10 else 0
    ex10 = float(s[drop:].mean()) if drop < n else float(arr.mean())
    return {
        "n": n,
        "wr": round(100.0 * len(w) / n, 1),
        "pf": round(pf, 2),
        "avg": round(float(arr.mean()), 2),
        "ex10": round(ex10, 2),
        "sum": round(float(arr.sum()), 1),
    }


def failure_autopsy(df: pd.DataFrame, horizon: str) -> dict:
    ret = df[f"ret{horizon}"].values
    mfe = df[f"mfe{horizon}"].values
    full_mfe = df[f"fullMfe{horizon}"].values
    fund = df[f"fund{horizon}"].values
    reason = df[f"reason{horizon}"].values

    losers = ret <= 0
    n_loss = int(losers.sum())
    if n_loss == 0:
        return {}
    sl_mask = losers & (reason == "SL")
    wicked_winner = sl_mask & (full_mfe >= 10.0)
    instant_rug = sl_mask & (mfe < 1.5)
    # Price move was positive before funding/fees, but negative funding flipped it negative
    fund_eaten = losers & (fund < -0.5) & ((ret - fund) > 0)
    chop_bleed = losers & (reason == "TIME")
    return {
        "total_trades": len(df),
        "losers": n_loss,
        "loss_pct": round(100.0 * n_loss / len(df), 1),
        "wicked_out_winners": int(wicked_winner.sum()),
        "wicked_out_pct_of_losses": round(100.0 * wicked_winner.sum() / n_loss, 1),
        "instant_rugs": int(instant_rug.sum()),
        "instant_rug_pct_of_losses": round(100.0 * instant_rug.sum() / n_loss, 1),
        "funding_eaten": int(fund_eaten.sum()),
        "funding_eaten_pct_of_losses": round(100.0 * fund_eaten.sum() / n_loss, 1),
        "chop_bleed": int(chop_bleed.sum()),
        "chop_bleed_pct_of_losses": round(100.0 * chop_bleed.sum() / n_loss, 1),
        "avg_loser_ret": round(float(ret[losers].mean()), 2),
        "avg_winner_ret": round(float(ret[~losers].mean()), 2) if (~losers).any() else 0.0,
    }


def feature_ic_scan(df: pd.DataFrame, target_col: str) -> pd.DataFrame:
    rows = []
    for f in FEATURES:
        vals = df[f]
        if vals.nunique() < 2:
            continue
        ic_all = vals.rank().corr(df[target_col].rank())
        ics = {}
        for p in ["25H2", "26H1", "26H2"]:
            sub = df[df["period"] == p]
            ics[p] = sub[f].rank().corr(sub[target_col].rank()) if len(sub) > 30 and sub[f].nunique() > 1 else 0.0
        same_sign = (ics["25H2"] > 0 and ics["26H1"] > 0 and ics["26H2"] > 0) or (
            ics["25H2"] < 0 and ics["26H1"] < 0 and ics["26H2"] < 0
        )
        # Top 20% vs Bottom 20% spread
        q20, q80 = vals.quantile(0.20), vals.quantile(0.80)
        if q80 > q20:
            hi = df.loc[vals >= q80, target_col].mean()
            lo = df.loc[vals <= q20, target_col].mean()
            spread = hi - lo
        else:
            hi = df.loc[vals == vals.max(), target_col].mean()
            lo = df.loc[vals == vals.min(), target_col].mean()
            spread = hi - lo
        rows.append({
            "feature": f,
            "ic_all": round(float(ic_all), 4),
            "ic_25H2": round(float(ics["25H2"]), 4),
            "ic_26H1": round(float(ics["26H1"]), 4),
            "ic_26H2": round(float(ics["26H2"]), 4),
            "consistent_3of3": same_sign,
            "hi_minus_lo": round(float(spread), 2),
        })
    res = pd.DataFrame(rows)
    res["abs_ic"] = res["ic_all"].abs()
    return res.sort_values(["consistent_3of3", "abs_ic"], ascending=[False, False]).drop(columns=["abs_ic"])


def interaction_discovery(df: pd.DataFrame, target_col: str, top_feats: list) -> list:
    """Finds simple 2-way quantile interactions that are green in ALL 3 halves (25H2, 26H1, 26H2) with n >= 250."""
    found = []
    # Precompute 30th & 70th percentile masks for top features
    conds = []
    for f in top_feats[:12]:
        v = df[f].values
        q25, q75 = np.percentile(v, 25), np.percentile(v, 75)
        if q75 > q25:
            conds.append((f"{f}<={q25:.2f}", v <= q25))
            conds.append((f"{f}>={q75:.2f}", v >= q75))
        else:
            conds.append((f"{f}==1", v > 0.5))
            conds.append((f"{f}==0", v <= 0.5))

    y = df[target_col].values
    p_arr = df["period"].values
    for i in range(len(conds)):
        n1, m1 = conds[i]
        f1 = n1.split("<=")[0].split(">=")[0].split("==")[0]
        for j in range(i + 1, len(conds)):
            n2, m2 = conds[j]
            f2 = n2.split("<=")[0].split(">=")[0].split("==")[0]
            if f1 == f2:
                continue
            m = m1 & m2
            cnt = int(m.sum())
            if cnt < 250:
                continue
            s_all = perf_stats(y[m])
            if s_all["pf"] < 1.15:
                continue
            s25 = perf_stats(y[m & (p_arr == "25H2")])
            s26a = perf_stats(y[m & (p_arr == "26H1")])
            s26b = perf_stats(y[m & (p_arr == "26H2")])
            if s25["avg"] > 0 and s26a["avg"] > 0 and s26b["avg"] > 0 and s25["n"] >= 30:
                found.append({
                    "rule": f"{n1} AND {n2}",
                    "n": cnt, "wr": s_all["wr"], "pf": s_all["pf"], "avg": s_all["avg"], "ex10": s_all["ex10"],
                    "25H2": f"{s25['pf']:.2f} ({s25['avg']:+.2f}%)",
                    "26H1": f"{s26a['pf']:.2f} ({s26a['avg']:+.2f}%)",
                    "26H2": f"{s26b['pf']:.2f} ({s26b['avg']:+.2f}%)",
                })
    found.sort(key=lambda x: (x["pf"], x["avg"]), reverse=True)
    return found[:10]


class StumpGBDT:
    """Fast vectorized depth-1 Gradient Boosted Decision Trees in pure NumPy (zero external deps)."""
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
        # Precompute candidate split thresholds per feature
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


def fit_ridge(X: np.ndarray, y: np.ndarray, alpha: float = 200.0):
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


def walk_forward_ml(df: pd.DataFrame, target_col: str, shuffle_labels: bool = False, seed: int = 42):
    """Strictly causal monthly expanding walk-forward: trains on ym < m, predicts unseen month m."""
    months = sorted(df["ym"].unique())
    # Start OOS evaluation at month index 3 (2025-10) so we have 3 full months of initial training
    oos_months = months[3:]
    rng = np.random.default_rng(seed)

    oos_idx = []
    oos_scores = []
    oos_ridge = []
    oos_gbdt = []

    X_all = df[FEATURES].values.astype(np.float64)
    y_all = np.clip(df[target_col].values.astype(np.float64), -15.0, 25.0)
    ym_all = df["ym"].values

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
        p_r_tr = pred_ridge(X_tr, rm)
        p_r_te = pred_ridge(X_te, rm)

        gb = StumpGBDT(n_trees=45, lr=0.08, n_bins=8).fit(X_tr, y_tr)
        p_g_tr = gb.predict(X_tr)
        p_g_te = gb.predict(X_te)

        # Normalize using strictly training-set mean/std!
        z_r = (p_r_te - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)
        z_g = (p_g_te - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        ens = 0.45 * z_r + 0.55 * z_g

        # Convert to causal percentile rank vs TRAINING distribution (so threshold is 100% causal!)
        ens_tr = 0.45 * ((p_r_tr - p_r_tr.mean()) / (p_r_tr.std() + 1e-8)) + 0.55 * (
            (p_g_tr - p_g_tr.mean()) / (p_g_tr.std() + 1e-8)
        )
        pct_rank = np.searchsorted(np.sort(ens_tr), ens) / len(ens_tr)

        oos_idx.extend(df.index[te_mask].tolist())
        oos_scores.extend(pct_rank.tolist())
        oos_ridge.extend(p_r_te.tolist())
        oos_gbdt.extend(p_g_te.tolist())

    res = df.loc[oos_idx].copy()
    res["ml_pct"] = oos_scores
    res["pred_ridge"] = oos_ridge
    res["pred_gbdt"] = oos_gbdt
    return res


def run_oos_portfolio(df_trades: pd.DataFrame, max_slots=10, lev=1.0, stress=False):
    """Realistic concurrent-slot OOS portfolio sim ($1,000 start, exact timestamps)."""
    df_s = df_trades.sort_values("ts").copy()
    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    open_pos = []
    exec_rets = []
    m_pnl = {}
    consec, max_consec = 0, 0

    def close_up_to(ts_now):
        nonlocal eq, peak, max_dd, open_pos, consec, max_consec
        open_pos.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in open_pos:
            if p["exit_ts"] <= ts_now:
                pnl = p["notional"] * (p["ret"] / 100.0)
                eq += pnl
                m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                if eq > peak:
                    peak = eq
                dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                if p["ret"] <= 0:
                    consec += 1
                    max_consec = max(max_consec, consec)
                else:
                    consec = 0
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        open_pos = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        close_up_to(ts)
        if len(open_pos) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in open_pos):
            continue
        notional = (eq / max_slots) * lev
        if notional <= 10:
            continue
        hold_ms = (48 if row.side == "LONG" else 24) * 3600 * 1000
        ret = row.ret_use_stress if stress else row.ret_use
        open_pos.append({
            "sym": row.sym, "exit_ts": ts + hold_ms, "notional": notional,
            "ret": float(ret), "ym": row.ym
        })
    close_up_to(10**18)

    st = perf_stats(np.array(exec_rets))
    net_pct = (eq - 1000.0) / 10.0
    green_m = sum(1 for v in m_pnl.values() if v > 0)
    return {
        "final_eq": round(eq, 2), "net_pct": round(net_pct, 2),
        "max_dd": round(max_dd, 2), "calmar": round(net_pct / max_dd, 2) if max_dd > 0 else 99.0,
        "n": st["n"], "wr": st["wr"], "pf": st["pf"], "avg": st["avg"],
        "green_months": f"{green_m}/{len(m_pnl)}", "max_consec_loss": max_consec,
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())}
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df["period"] = df["ym"].map(period_of)
    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_s = df[df["side"] == "SHORT"].reset_index(drop=True)

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log(f"=== TRADE REVIEWER ENGINE v1 — FULL 18M QUANT AUTOPSY & CAUSAL WALK-FORWARD ML ===")
    log(f"Dataset: {len(df):,} total trades ({len(df_l):,} LONG [SL12/TP25 48h] + {len(df_s):,} SHORT [SL8/TP16 24h]) across 18 months\n")

    # 1. FAILURE-MODE AUTOPSY
    log("--- 1. MISTAKE & FAILURE-MODE AUTOPSY (WHY TRADES LOSE) ---")
    aut_l = failure_autopsy(df_l, "48")
    aut_s = failure_autopsy(df_s, "24")
    log(f"LONG  (48h): {aut_l['losers']:,}/{aut_l['total_trades']:,} losers ({aut_l['loss_pct']}%) | AvgWin {aut_l['avg_winner_ret']:+.2f}% vs AvgLoss {aut_l['avg_loser_ret']:+.2f}%")
    log(f"  -> Wicked-Out Winners (hit SL, MFE>=10%): {aut_l['wicked_out_winners']:,} ({aut_l['wicked_out_pct_of_losses']}% of losses)")
    log(f"  -> Instant Rugs (hit SL, MFE<1.5%):       {aut_l['instant_rugs']:,} ({aut_l['instant_rug_pct_of_losses']}% of losses)")
    log(f"  -> Funding-Eaten (price green, fund red): {aut_l['funding_eaten']:,} ({aut_l['funding_eaten_pct_of_losses']}% of losses)")
    log(f"  -> Chop Bleed (TIME exit red):            {aut_l['chop_bleed']:,} ({aut_l['chop_bleed_pct_of_losses']}% of losses)")
    log(f"SHORT (24h): {aut_s['losers']:,}/{aut_s['total_trades']:,} losers ({aut_s['loss_pct']}%) | AvgWin {aut_s['avg_winner_ret']:+.2f}% vs AvgLoss {aut_s['avg_loser_ret']:+.2f}%")
    log(f"  -> Wicked-Out Winners (hit SL, MFE>=10%): {aut_s['wicked_out_winners']:,} ({aut_s['wicked_out_pct_of_losses']}% of losses)")
    log(f"  -> Instant Rugs (hit SL, MFE<1.5%):       {aut_s['instant_rugs']:,} ({aut_s['instant_rug_pct_of_losses']}% of losses)")
    log(f"  -> Funding-Eaten (price green, fund red): {aut_s['funding_eaten']:,} ({aut_s['funding_eaten_pct_of_losses']}% of losses)")
    log(f"  -> Chop Bleed (TIME exit red):            {aut_s['chop_bleed']:,} ({aut_s['chop_bleed_pct_of_losses']}% of losses)\n")

    # 2. FEATURE IC SCAN (ALL 34 FEATURES)
    log("--- 2. TOP 3/3-HALF CONSISTENT PREDICTIVE FEATURES (SPEARMAN IC) ---")
    ic_l = feature_ic_scan(df_l, "ret48")
    ic_s = feature_ic_scan(df_s, "ret24")
    log("LONG (ret48) Top 10:")
    for r in ic_l.head(10).itertuples():
        star = "★3/3" if r.consistent_3of3 else "    "
        log(f"  {r.feature:14s} | IC {r.ic_all:+.4f} ({r.ic_25H2:+.3f} / {r.ic_26H1:+.3f} / {r.ic_26H2:+.3f}) | Hi-Lo {r.hi_minus_lo:+.2f}% {star}")
    log("SHORT (ret24) Top 10:")
    for r in ic_s.head(10).itertuples():
        star = "★3/3" if r.consistent_3of3 else "    "
        log(f"  {r.feature:14s} | IC {r.ic_all:+.4f} ({r.ic_25H2:+.3f} / {r.ic_26H1:+.3f} / {r.ic_26H2:+.3f}) | Hi-Lo {r.hi_minus_lo:+.2f}% {star}")

    # 3. AUTOMATED 2-WAY INTERACTION DISCOVERY
    log("\n--- 3. AUTOMATED 2-WAY INTERACTION DISCOVERY (ALL 3 HALVES GREEN, n >= 250) ---")
    int_l = interaction_discovery(df_l, "ret48", ic_l["feature"].tolist())
    int_s = interaction_discovery(df_s, "ret24", ic_s["feature"].tolist())
    log("LONG Top 2-Way Interactions:")
    for x in int_l[:6]:
        log(f"  {x['rule']:38s} | {x['n']:4d}t | WR {x['wr']:4.1f}% | PF {x['pf']:.2f} | Avg {x['avg']:+.2f}% | EX10 {x['ex10']:+.2f}% | 25H2:{x['25H2']} | 26H1:{x['26H1']} | 26H2:{x['26H2']}")
    log("SHORT Top 2-Way Interactions:")
    for x in int_s[:6]:
        log(f"  {x['rule']:38s} | {x['n']:4d}t | WR {x['wr']:4.1f}% | PF {x['pf']:.2f} | Avg {x['avg']:+.2f}% | EX10 {x['ex10']:+.2f}% | 25H2:{x['25H2']} | 26H1:{x['26H1']} | 26H2:{x['26H2']}")

    # 4. STRICTLY CAUSAL WALK-FORWARD ML (15 OOS MONTHS: 2025-10 to 2026-12)
    log("\n--- 4. STRICTLY CAUSAL WALK-FORWARD ML (15 UNSEEN OOS MONTHS: 2025-10 to 2026-12) ---")
    oos_l = walk_forward_ml(df_l, "ret48", shuffle_labels=False)
    oos_s = walk_forward_ml(df_s, "ret24", shuffle_labels=False)
    # Leakage sanity check: shuffled labels
    shuf_l = walk_forward_ml(df_l, "ret48", shuffle_labels=True)
    shuf_s = walk_forward_ml(df_s, "ret24", shuffle_labels=True)

    def show_tiers(name, oos_df, shuf_df, col, col_s):
        log(f"\n{name} OOS Walk-Forward Tiers (REAL 0.40% / STRESS 0.70%):")
        for pct in [0.0, 0.50, 0.65, 0.75, 0.85, 0.90]:
            sub = oos_df[oos_df["ml_pct"] >= pct]
            st = perf_stats(sub[col].values)
            st_s = perf_stats(sub[col_s].values)
            s25 = perf_stats(sub[sub["period"] == "25H2"][col].values)
            s26a = perf_stats(sub[sub["period"] == "26H1"][col].values)
            s26b = perf_stats(sub[sub["period"] == "26H2"][col].values)
            lbl = "ALL OOS (No ML)" if pct == 0 else f"ML Top {int(round((1-pct)*100)):2d}% (pct>={pct:.2f})"
            log(f"  {lbl:24s} | {st['n']:5d}t | WR {st['wr']:4.1f}% | PF {st['pf']:4.2f} | Avg {st['avg']:+6.2f}% (STR {st_s['avg']:+6.2f}%) | EX10 {st['ex10']:+6.2f}% | 25Q4:{s25['pf']:.2f}({s25['avg']:+.2f}%) | 26H1:{s26a['pf']:.2f}({s26a['avg']:+.2f}%) | 26H2:{s26b['pf']:.2f}({s26b['avg']:+.2f}%)")
        # Print shuffled sanity check at Top 25%
        sh = perf_stats(shuf_df[shuf_df["ml_pct"] >= 0.75][col].values)
        log(f"  [LEAKAGE CHECK] Shuffled-Label Top 25%: {sh['n']:5d}t | PF {sh['pf']:4.2f} | Avg {sh['avg']:+6.2f}% (should match baseline!)")

    show_tiers("LONG (SL12/TP25 48h)", oos_l, shuf_l, "ret48", "ret48Stress")
    show_tiers("SHORT (SL8/TP16 24h)", oos_s, shuf_s, "ret24", "ret24Stress")

    # 5. HIGH-FREQUENCY OOS PORTFOLIO SIM (15 OOS MONTHS, $1,000 START, 10 SLOTS)
    log("\n--- 5. 15-MONTH OUT-OF-SAMPLE HIGH-FREQUENCY PORTFOLIO SIM ($1,000 START, 10 SLOTS) ---")
    oos_l["ret_use"] = oos_l["ret48"]
    oos_l["ret_use_stress"] = oos_l["ret48Stress"]
    oos_s["ret_use"] = oos_s["ret24"]
    oos_s["ret_use_stress"] = oos_s["ret24Stress"]

    for lbl, l_thr, s_thr, lev in [
        ("ML Top 25% L + Top 15% S (1x)", 0.75, 0.85, 1.0),
        ("ML Top 15% L + Top 10% S (1x)", 0.85, 0.90, 1.0),
        ("ML Top 15% L + Top 10% S (2x)", 0.85, 0.90, 2.0),
        ("ML Top 15% LONG ONLY     (1x)", 0.85, 1.01, 1.0),
        ("ML Top 10% SHORT ONLY    (1x)", 1.01, 0.90, 1.0),
    ]:
        comb = pd.concat([oos_l[oos_l["ml_pct"] >= l_thr], oos_s[oos_s["ml_pct"] >= s_thr]], ignore_index=True)
        pr = run_oos_portfolio(comb, max_slots=10, lev=lev, stress=False)
        ps = run_oos_portfolio(comb, max_slots=10, lev=lev, stress=True)
        log(f"  {lbl:30s} | REAL: ${pr['final_eq']:7.2f} ({pr['net_pct']:+6.1f}%) DD {pr['max_dd']:5.1f}% Calmar {pr['calmar']:4.2f} | {pr['n']:4d}t WR {pr['wr']}% PF {pr['pf']} | GrnM {pr['green_months']} | STRESS: ${ps['final_eq']:7.2f} ({ps['net_pct']:+6.1f}%)")

    # Save OOS predictions + report
    pd.concat([oos_l, oos_s], ignore_index=True)[["sym", "ts", "ym", "side", "state", "ml_pct", "pred_ridge", "pred_gbdt", "ret_use", "ret_use_stress"]].to_csv(PRED_PATH, index=False)
    with open(REPORT_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v1 — Quantitative Autopsy & Walk-Forward ML Report\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")
    print(f"\nSaved report -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
