#!/usr/bin/env python3
"""
Trade Reviewer Engine v8-UP — Volume-Floor Upside Sensitivity Sweep ($5M vs $10M vs $15M)
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12 (Zero Lookahead Leakage)
Architecture: v7-A2-0 (FLUSH_L 1.00x + SQ_BLEED 1.50x, CALM_L Disabled, >=200b, 10s, Uncapped, Pace2)

Variants:
  v8-0         (Control):      24h vol >= $5M on both buckets [exact v7-A2-0 control]
  v8-UP10-BOTH ($10M Both):    24h vol >= $10M on both FLUSH_L and SQ_BLEED
  v8-UP10-SQ   ($10M SQ Only): 24h vol >= $5M on FLUSH_L, >= $10M on SQ_BLEED
  v8-UP15-BOTH ($15M Both):    24h vol >= $15M on both FLUSH_L and SQ_BLEED
  v8-UP15-SQ   ($15M SQ Only): 24h vol >= $5M on FLUSH_L, >= $15M on SQ_BLEED

Fee Tiers: REAL 0.40% RT (40 bps) | STRESS 0.70% RT (70 bps) | LC120 1.20% RT (120 bps)
"""

import os
import math
import numpy as np
import pandas as pd

from trade_reviewer_v7 import (
    BASE_DIR,
    CSV_PATH,
    M15_MS,
    HOUR_MS,
    DAY_MS,
    walk_forward_longs_v6,
)

REPORT_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V8_UP.md")


def vol_bucket_label(qv24: float) -> str:
    if qv24 < 10_000_000.0:
        return "TIER_5M_10M"
    if qv24 < 15_000_000.0:
        return "TIER_10M_15M"
    return "TIER_15M_PLUS"


def run_portfolio_v8_up(
    df_trades: pd.DataFrame,
    fee_bps: float = 40.0,
    mult_flush_l: float = 1.0,
    mult_short: float = 1.5,
    max_slots: int = 10,
    max_per_4h: int = 2,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    fee_delta_pct = (fee_bps - 40.0) / 100.0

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
        "FLUSH_L":  {"rets": [], "pnl": 0.0},
        "SQ_BLEED": {"rets": [], "pnl": 0.0},
    }
    vol_tiers = {
        "TIER_5M_10M":   {"rets": [], "pnl": 0.0, "n_l": 0, "n_s": 0},
        "TIER_10M_15M":  {"rets": [], "pnl": 0.0, "n_l": 0, "n_s": 0},
        "TIER_15M_PLUS": {"rets": [], "pnl": 0.0, "n_l": 0, "n_s": 0},
    }
    vol_tier_by_bucket = {
        ("TIER_5M_10M", "FLUSH_L"):    {"rets": [], "pnl": 0.0},
        ("TIER_5M_10M", "SQ_BLEED"):   {"rets": [], "pnl": 0.0},
        ("TIER_10M_15M", "FLUSH_L"):   {"rets": [], "pnl": 0.0},
        ("TIER_10M_15M", "SQ_BLEED"):  {"rets": [], "pnl": 0.0},
        ("TIER_15M_PLUS", "FLUSH_L"):  {"rets": [], "pnl": 0.0},
        ("TIER_15M_PLUS", "SQ_BLEED"): {"rets": [], "pnl": 0.0},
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
                pnl = p["notional"] * (p["ret"] / 100.0)
                eq += pnl
                m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                buckets[p["bucket"]]["rets"].append(p["ret"])
                buckets[p["bucket"]]["pnl"] += pnl

                vt = vol_tiers[p["vol_tier"]]
                vt["rets"].append(p["ret"])
                vt["pnl"] += pnl
                if p["side"] == "LONG":
                    vt["n_l"] += 1
                else:
                    vt["n_s"] += 1

                vtb = vol_tier_by_bucket[(p["vol_tier"], p["bucket"])]
                vtb["rets"].append(p["ret"])
                vtb["pnl"] += pnl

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

        if len(active) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in active):
            continue

        if max_per_4h > 0:
            if row.side == "LONG":
                recent_filled_long = [t for t in recent_filled_long if ts - t < 4 * HOUR_MS]
                if len(recent_filled_long) >= max_per_4h:
                    continue
            else:
                recent_filled_short = [t for t in recent_filled_short if ts - t < 4 * HOUR_MS]
                if len(recent_filled_short) >= max_per_4h:
                    continue

        if row.side == "LONG":
            mult = mult_flush_l
            bucket = "FLUSH_L"
        else:
            mult = mult_short
            bucket = "SQ_BLEED"

        notional = (eq / max_slots) * mult
        if notional <= 10.0:
            continue

        qv24 = float(row.qv24_usd)
        ret = float(row.ret_none) - fee_delta_pct
        eb = max(1, int(row.eb_none))
        exit_ts = ts + eb * M15_MS

        active.append({
            "sym": row.sym, "side": row.side, "bucket": bucket,
            "vol_tier": vol_bucket_label(qv24),
            "fill_ts": ts, "exit_ts": exit_ts,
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
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0

    pnls = np.array(exec_pnls, dtype=np.float64)
    pw = pnls[pnls > 0]
    pl = pnls[pnls <= 0]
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
    green_m = sum(1 for v in m_pnl.values() if v > 0)

    def summarize(d):
        ba = np.array(d["rets"], dtype=np.float64)
        bw = ba[ba > 0]
        bl = ba[ba <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else (99.0 if len(bw) else 0.0)
        avg_ret = float(ba.mean()) if len(ba) else 0.0
        be_bps = (fee_bps + avg_ret * 100.0) if len(ba) else 0.0
        return {
            "n": len(ba),
            "n_l": d.get("n_l", 0),
            "n_s": d.get("n_s", 0),
            "wr": round(100.0 * len(bw) / len(ba), 1) if len(ba) else 0.0,
            "avg": round(avg_ret, 2),
            "pf": round(bpf, 2),
            "be_bps": round(be_bps, 0),
            "pnl": round(d["pnl"], 1),
        }

    return {
        "final_eq": round(eq, 2),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "pf": round(pf, 2),
        "nw_pf": round(nw_pf, 2),
        "wr": round(wr, 1),
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "green_m": f"{green_m}/{len(m_pnl)}",
        "attrib": {k: summarize(v) for k, v in buckets.items()},
        "vol_tiers": {k: summarize(v) for k, v in vol_tiers.items()},
        "vol_tier_by_bucket": {k: summarize(v) for k, v in vol_tier_by_bucket.items()},
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df["qv24_usd"] = 10.0 ** df["qv24Log"]
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    df_l_5m = df[df["side"] == "LONG"].reset_index(drop=True)
    df_l_10m = df[(df["side"] == "LONG") & (df["qv24_usd"] >= 10_000_000.0)].reset_index(drop=True)
    df_l_15m = df[(df["side"] == "LONG") & (df["qv24_usd"] >= 15_000_000.0)].reset_index(drop=True)

    oos_l_5m = walk_forward_longs_v6(df_l_5m)
    oos_l_10m = walk_forward_longs_v6(df_l_10m)
    oos_l_15m = walk_forward_longs_v6(df_l_15m)

    fl_5m = oos_l_5m[(oos_l_5m["is_btc_flush"] == 1) & (oos_l_5m["ml_pct"] >= 0.75)].copy()
    fl_10m = oos_l_10m[(oos_l_10m["is_btc_flush"] == 1) & (oos_l_10m["ml_pct"] >= 0.75)].copy()
    fl_15m = oos_l_15m[(oos_l_15m["is_btc_flush"] == 1) & (oos_l_15m["ml_pct"] >= 0.75)].copy()

    sq_5m = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)
    sq_5m["ml_score"] = -sq_5m["chg24"].values / 10.0
    sq_10m = sq_5m[sq_5m["qv24_usd"] >= 10_000_000.0].copy()
    sq_15m = sq_5m[sq_5m["qv24_usd"] >= 15_000_000.0].copy()

    variants = [
        ("v8-0: Control ($5M Both)",            pd.concat([fl_5m,  sq_5m],  ignore_index=True)),
        ("v8-UP10-BOTH: ($10M Both)",           pd.concat([fl_10m, sq_10m], ignore_index=True)),
        ("v8-UP10-SQ: ($5M FL / $10M SQ)",      pd.concat([fl_5m,  sq_10m], ignore_index=True)),
        ("v8-UP15-BOTH: ($15M Both)",           pd.concat([fl_15m, sq_15m], ignore_index=True)),
        ("v8-UP15-SQ: ($5M FL / $15M SQ)",      pd.concat([fl_5m,  sq_15m], ignore_index=True)),
    ]

    fee_tiers = [("REAL", 40.0), ("STR ", 70.0), ("LC120", 120.0)]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER v8-UP — VOLUME-FLOOR SENSITIVITY ($5M vs $10M vs $15M) ===")
    log("Window: 15 unseen OOS months (2025-10 to 2026-12) | Architecture: v7-A2-0 (FLUSH_L 1.0x + SQ_BLEED 1.5x, 10s, Pace2)")
    log("Fee Tiers: REAL = 0.40% RT (40 bps) | STR = 0.70% RT (70 bps) | LC120 = 1.20% RT (120 bps)\n")

    hdr = f"{'Config':34s} | {'Fee':5s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'NWPF':4s} | {'WR%':5s} | {'Trades(L/S)':13s} | {'GrnM'}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, pool in variants:
        results[name] = {}
        for ftag, fbps in fee_tiers:
            res = run_portfolio_v8_up(pool, fee_bps=fbps)
            results[name][ftag] = res
            tstr = f"{res['n']:3d}({res['n_long']}/{res['n_short']})"
            log(f"{name:34s} | {ftag:5s} | {res['net_pct']:+6.1f}% | {res['cagr']:+6.1f}% | {res['sharpe']:+5.2f} | {res['max_dd']:5.1f}% | {res['calmar']:+5.2f} | {res['pf']:4.2f} | {res['nw_pf']:4.2f} | {res['wr']:4.1f}% | {tstr:13s} | {res['green_m']}")

    # Strict control check
    c_r = results[variants[0][0]]["REAL"]
    c_s = results[variants[0][0]]["STR "]
    assert abs(c_r["net_pct"] - 80.9) < 0.2, f"Control REAL mismatch: {c_r['net_pct']}"
    assert abs(c_s["net_pct"] - 53.0) < 0.2, f"Control STRESS mismatch: {c_s['net_pct']}"
    assert abs(c_s["max_dd"] - 22.1) < 0.2, f"Control STRESS MaxDD mismatch: {c_s['max_dd']}"
    assert abs(c_s["pf"] - 1.21) < 0.02, f"Control STRESS PF mismatch: {c_s['pf']}"
    assert c_s["n"] == 423, f"Control trades mismatch: {c_s['n']}"

    log("\n=== PER-BUCKET ATTRIBUTION (REAL 40b / STRESS 70b / LC120 120b) ===")
    bhdr = f"{'Config':34s} | {'Fee':5s} | {'Bucket':8s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'BE_bps':6s} | {'NetPnL$':9s}"
    log(bhdr)
    log("-" * len(bhdr))
    for name, _ in variants:
        for ftag, _ in fee_tiers:
            res = results[name][ftag]
            for bk in ("FLUSH_L", "SQ_BLEED"):
                a = res["attrib"][bk]
                log(f"{name:34s} | {ftag:5s} | {bk:8s} | {a['n']:4d} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['be_bps']:5.0f}b | {a['pnl']:+9.1f}")

    log("\n=== CUT-TIER ATTRIBUTION INSIDE v8-0 CONTROL ($5M-$10M vs $10M-$15M vs >$15M) ===")
    thdr = f"{'Fee':5s} | {'VolTier':14s} | {'Bucket':8s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'BE_bps':6s} | {'NetPnL$':9s}"
    log(thdr)
    log("-" * len(thdr))
    ctrl_name = variants[0][0]
    for ftag in ("REAL", "STR ", "LC120"):
        res = results[ctrl_name][ftag]
        for vt in ("TIER_5M_10M", "TIER_10M_15M", "TIER_15M_PLUS"):
            tot = res["vol_tiers"][vt]
            log(f"{ftag:5s} | {vt:14s} | {'ALL':8s} | {tot['n']:4d} | {tot['wr']:4.1f}% | {tot['avg']:+6.2f}% | {tot['pf']:5.2f} | {tot['be_bps']:5.0f}b | {tot['pnl']:+9.1f}")
            for bk in ("FLUSH_L", "SQ_BLEED"):
                b = res["vol_tier_by_bucket"][(vt, bk)]
                log(f"{ftag:5s} | {vt:14s} | {bk:8s} | {b['n']:4d} | {b['wr']:4.1f}% | {b['avg']:+6.2f}% | {b['pf']:5.2f} | {b['be_bps']:5.0f}b | {b['pnl']:+9.1f}")

    with open(REPORT_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v8-UP — Volume-Floor Upside Sensitivity Report\n\n")
        f.write("**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  \n")
        f.write("**Architecture:** `v7-A2-0` (`FLUSH_L` 1.00x + `SQ_BLEED` 1.50x, `CALM_L` Disabled, `>= 200` bars, `10s`, `Pace2`).  \n")
        f.write("**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`) / `LC120 1.20%` RT (`120 bps`).\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    print(f"\nSaved -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
