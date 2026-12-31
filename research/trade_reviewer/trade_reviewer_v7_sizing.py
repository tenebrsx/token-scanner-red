#!/usr/bin/env python3
"""
Trade Reviewer Engine v7 — Sizing & Slot-Concentration Sweep on v7-A2 (FLUSH_L + SQ_BLEED Only)
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12 (Zero Lookahead Leakage)

Variants:
  v7-A2-0  (Control):       10 slots, FLUSH_L 1.00x, SQ_BLEED 1.50x, no FLUSH_L cap
  v7-A2-S1 (Moderate):      10 slots, FLUSH_L 1.25x, SQ_BLEED 1.75x, max 4 concurrent FLUSH_L
  v7-A2-S2 (High Convict.): 10 slots, FLUSH_L 1.50x, SQ_BLEED 2.00x, max 4 concurrent FLUSH_L
  v7-A2-S3 (7-Slot Denom):   7 slots, FLUSH_L 1.00x, SQ_BLEED 1.40x, max 4 concurrent FLUSH_L
  v7-A2-S4 (Uncapped Ctrl): 10 slots, FLUSH_L 1.50x, SQ_BLEED 2.00x, no FLUSH_L cap

Fee Tiers: REAL = 0.40% RT (40 bps), STRESS = 0.70% RT (70 bps).
Target Criteria: Maximize STRESS CAGR & Calmar while keeping STRESS MaxDD < 25.0% and STRESS PF > 1.18.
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

REPORT_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V7_SIZING.md")


def run_portfolio_v7_sizing(
    df_trades: pd.DataFrame,
    mult_flush_l: float = 1.0,
    mult_short: float = 1.5,
    max_slots: int = 10,
    max_flush_l: int | None = None,
    max_per_4h: int = 2,
    stress: bool = False,
    seed: int = 123,
):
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
        "FLUSH_L":  {"rets": [], "pnl": 0.0},
        "SQ_BLEED": {"rets": [], "pnl": 0.0},
    }

    blocked_flush_cap = 0
    peak_flush_open = 0
    peak_total_open = 0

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
                    buckets[p["bucket"]]["rets"].append(p["ret"])
                    buckets[p["bucket"]]["pnl"] += pnl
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
            open_now = sum(1 for p in active if p["filled"] and p["fill_ts"] <= next_sample_ts < p["exit_ts"])
            open_counts.append(open_now)
            next_sample_ts += DAY_MS

        advance_to(ts)

        if len(active) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in active):
            continue

        # Concurrent FLUSH_L crash-cluster cap
        if row.side == "LONG" and max_flush_l is not None:
            open_fl = sum(1 for p in active if p["bucket"] == "FLUSH_L")
            if open_fl >= max_flush_l:
                blocked_flush_cap += 1
                continue

        # Rolling 4h pacing per side (Pace2)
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

        ret = float(row.ret_none) - (0.30 if stress else 0.0)
        eb = max(1, int(row.eb_none))
        exit_ts = ts + eb * M15_MS
        active.append({
            "sym": row.sym, "side": row.side, "bucket": bucket, "order_ts": ts,
            "fill_ts": ts, "exit_ts": exit_ts, "filled": True,
            "notional": notional, "ret": ret, "ym": row.ym
        })
        if row.side == "LONG":
            n_long += 1
            recent_filled_long.append(ts)
        else:
            n_short += 1
            recent_filled_short.append(ts)

        cur_fl = sum(1 for p in active if p["bucket"] == "FLUSH_L")
        if cur_fl > peak_flush_open:
            peak_flush_open = cur_fl
        if len(active) > peak_total_open:
            peak_total_open = len(active)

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
    avg_open = float(np.mean(open_counts)) if open_counts else 0.0
    green_m = sum(1 for v in m_pnl.values() if v > 0)

    base_fee_bps = 70.0 if stress else 40.0
    attrib = {}
    for bk, d in buckets.items():
        ba = np.array(d["rets"], dtype=np.float64)
        bw = ba[ba > 0]
        bl = ba[ba <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else (99.0 if len(bw) else 0.0)
        avg_ret = float(ba.mean()) if len(ba) else 0.0
        be_bps = (base_fee_bps + avg_ret * 100.0) if len(ba) else 0.0
        attrib[bk] = {
            "n": len(ba),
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
        "avg_open": round(avg_open, 2),
        "peak_open": peak_total_open,
        "peak_fl": peak_flush_open,
        "blk_fl": blocked_flush_cap,
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
        "attrib": attrib,
    }


def main():
    df = pd.read_csv(CSV_PATH)
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq_oos = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)
    df_sq_oos["ml_score"] = (-df_sq_oos["chg24"].values / 10.0)

    oos_l_v6 = walk_forward_longs_v6(df_l)
    l_v7_a2 = oos_l_v6[(oos_l_v6["is_btc_flush"] == 1) & (oos_l_v6["ml_pct"] >= 0.75)].copy()
    comb_a2 = pd.concat([l_v7_a2, df_sq_oos], ignore_index=True)

    # (name, max_slots, mult_flush_l, mult_short, max_flush_l)
    variants = [
        ("v7-A2-0: Control (10s, FL 1.00x / SQ 1.50x, Uncap)", 10, 1.00, 1.50, None),
        ("v7-A2-S1: Moderate (10s, FL 1.25x / SQ 1.75x, Cap4)", 10, 1.25, 1.75, 4),
        ("v7-A2-S2: HighConv (10s, FL 1.50x / SQ 2.00x, Cap4)", 10, 1.50, 2.00, 4),
        ("v7-A2-S3: 7-Slot (7s, FL 1.00x / SQ 1.40x, Cap4)",    7, 1.00, 1.40, 4),
        ("v7-A2-S4: Uncapped (10s, FL 1.50x / SQ 2.00x, Uncap)",10, 1.50, 2.00, None),
    ]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER v7-A2 SIZING & SLOT-CONCENTRATION SWEEP (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log(f"Universe: FLUSH_L Top25% ({len(l_v7_a2):,} candidates) + SQ_BLEED ({len(df_sq_oos)} candidates) | CALM_L Disabled")
    log("Target Gate: STRESS MaxDD < 25.0% AND STRESS PF > 1.18 (Maximize STRESS CAGR & Calmar)\n")

    hdr = f"{'Config':53s} | {'Fee':4s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'NWPF':4s} | {'WR%':5s} | {'Trades(L/S)':13s} | {'PkFL':4s} | {'Blk':3s} | {'Gate'}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, ms, mfl, msh, cap_fl in variants:
        pr = run_portfolio_v7_sizing(comb_a2, mult_flush_l=mfl, mult_short=msh, max_slots=ms, max_flush_l=cap_fl, stress=False)
        ps = run_portfolio_v7_sizing(comb_a2, mult_flush_l=mfl, mult_short=msh, max_slots=ms, max_flush_l=cap_fl, stress=True)
        results[name] = (pr, ps)
        gate_ok = (ps["max_dd"] < 25.0) and (ps["pf"] > 1.18)
        for tag, p in [("REAL", pr), ("STR ", ps)]:
            tstr = f"{p['n']:3d}({p['n_long']}/{p['n_short']})"
            gstr = ("PASS" if gate_ok else "FAIL") if tag == "STR " else "—"
            log(f"{name:53s} | {tag:4s} | {p['net_pct']:+6.1f}% | {p['cagr']:+6.1f}% | {p['sharpe']:+5.2f} | {p['max_dd']:5.1f}% | {p['calmar']:+5.2f} | {p['pf']:4.2f} | {p['nw_pf']:4.2f} | {p['wr']:4.1f}% | {tstr:13s} | {p['peak_fl']:4d} | {p['blk_fl']:3d} | {gstr}")

    # Verify control matches v7-A2 exactly
    ctrl_r, ctrl_s = results[variants[0][0]]
    assert abs(ctrl_r["net_pct"] - 80.9) < 0.2, f"Control REAL mismatch: {ctrl_r['net_pct']}"
    assert abs(ctrl_s["net_pct"] - 53.0) < 0.2, f"Control STRESS mismatch: {ctrl_s['net_pct']}"
    assert abs(ctrl_s["max_dd"] - 22.1) < 0.2, f"Control STRESS MaxDD mismatch: {ctrl_s['max_dd']}"
    assert abs(ctrl_s["pf"] - 1.21) < 0.02, f"Control STRESS PF mismatch: {ctrl_s['pf']}"

    log("\n=== PER-BUCKET ATTRIBUTION (REAL 0.40% RT / STRESS 0.70% RT) ===")
    ahdr = f"{'Config':53s} | {'Fee':4s} | {'Bucket':8s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'BE_bps':6s} | {'NetPnL$':9s}"
    log(ahdr)
    log("-" * len(ahdr))
    for name, _, _, _, _ in variants:
        for tag, p in [("REAL", results[name][0]), ("STR ", results[name][1])]:
            for bk in ("FLUSH_L", "SQ_BLEED"):
                a = p["attrib"][bk]
                log(f"{name:53s} | {tag:4s} | {bk:8s} | {a['n']:4d} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['be_bps']:5.0f}b | {a['pnl']:+9.1f}")

    log("\n=== MONTHLY OOS PNL BREAKDOWN (STRESS 0.70% RT, USD from $1,000 start) ===")
    m_keys = sorted(results[variants[0][0]][1]["m_pnl"].keys())
    mhdr = f"{'Month':8s} | {'A2-0(Ctrl)':10s} | {'A2-S1':10s} | {'A2-S2':10s} | {'A2-S3(7s)':10s} | {'A2-S4(Unc)':10s}"
    log(mhdr)
    log("-" * len(mhdr))
    for ym in m_keys:
        vals = [results[v[0]][1]["m_pnl"].get(ym, 0.0) for v in variants]
        log(f"{ym:8s} | {vals[0]:+10.1f} | {vals[1]:+10.1f} | {vals[2]:+10.1f} | {vals[3]:+10.1f} | {vals[4]:+10.1f}")

    # Determine winner among passing variants
    passing = [(n, results[n][0], results[n][1]) for n, _, _, _, _ in variants if results[n][1]["max_dd"] < 25.0 and results[n][1]["pf"] > 1.18]
    log("\n=== GATE EVALUATION (STRESS MaxDD < 25.0% & STRESS PF > 1.18) ===")
    if passing:
        best_cagr = max(passing, key=lambda x: x[2]["cagr"])
        best_calmar = max(passing, key=lambda x: x[2]["calmar"])
        log(f"Passing Variants ({len(passing)}/{len(variants)}): " + ", ".join(x[0].split(":")[0] for x in passing))
        log(f"Max STRESS CAGR Winner:   {best_cagr[0]} -> STRESS CAGR {best_cagr[2]['cagr']:+.1f}%, MaxDD {best_cagr[2]['max_dd']:.1f}%, Calmar {best_cagr[2]['calmar']:+.2f}, PF {best_cagr[2]['pf']:.2f}")
        log(f"Max STRESS Calmar Winner: {best_calmar[0]} -> STRESS Calmar {best_calmar[2]['calmar']:+.2f}, CAGR {best_calmar[2]['cagr']:+.1f}%, MaxDD {best_calmar[2]['max_dd']:.1f}%, PF {best_calmar[2]['pf']:.2f}")
    else:
        log("No variants passed both STRESS MaxDD < 25.0% and STRESS PF > 1.18.")

    # Write REVIEWER_REPORT_V7_SIZING.md
    with open(REPORT_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v7-A2 — Sizing & Slot-Concentration Sweep Report\n\n")
        f.write("**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  \n")
        f.write("**Architecture:** `v7-A2` (`FLUSH_L` Top25% Market + `SQ_BLEED` Market, `CALM_L` Disabled, `Pace2`).  \n")
        f.write("**Target Gate:** Maximize `STRESS` CAGR and Calmar while keeping `STRESS MaxDD < 25.0%` and `STRESS PF > 1.18`.  \n")
        f.write("**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`).\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    print(f"\nSaved -> {REPORT_PATH}")


if __name__ == "__main__":
    main()
