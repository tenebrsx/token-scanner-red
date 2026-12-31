#!/usr/bin/env python3
"""
RED-TEAM PART 6: Structural Compounding Push on Frozen v9 P2 Champion (C0, C1, C2, C3)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Variants tested across 15 unseen OOS months (2025-10 to 2026-12) & 20 random tie-break seeds:
  - C0: v9 P2 Control (FLUSH_L 0.75/1.25x, SQ_BLEED 1.50x, INV8H 1.00x)
  - C1: Edge-Weighted Leg Allocation (INV8H 1.50x, FLUSH_L 0.85/1.40x, SQ_BLEED 1.50x, 150% gross cap)
  - C2: Causal Stagnation Exit (exit at 50% max hold — 24h FLUSH_L / 12h SQ_BLEED — if unrealized < +3.0%)
  - C3: Combined C1 + C2
"""

import os
import json
import math
import time
from datetime import datetime, timezone
import numpy as np
import pandas as pd
from importlib.machinery import SourceFileLoader

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
OUT_DIR = os.path.join(RED_ROOT, "red")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "v9_capital_push_results.json")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS


def sim_market_stagnation(rows, fts, fpref, e_idx: int, is_long: bool, sl: float, tp: float, max_h: int, stag_thresh_pct: float = 3.0):
    """
    Exact causal 15m simulation matching `sim_market_exact` (40 bps RT base), adding a strictly causal
    50%-max-hold stagnation exit: at bar `half_bars - 1` (24h for FLUSH_L, 12h for SQ_BLEED),
    after SL/TP checks pass, if close-based unrealized gain < `stag_thresh_pct` (+3.0%), exit at bar close.
    """
    n = len(rows)
    if e_idx < 0 or e_idx >= n:
        return None
    e_px = rows[e_idx][1]
    if not (e_px > 0):
        return None
    e_ts = rows[e_idx][0]
    stop_px = e_px * (1.0 - sl) if is_long else e_px * (1.0 + sl)
    tp_px = e_px * (1.0 + tp) if is_long else e_px * (1.0 - tp)
    max_bars = max_h * 4
    half_bars = max_bars // 2

    for f in range(max_bars):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc - 0.40)
            return r, f + 1, "SL"
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc - 0.40, f + 1, "TP"
        # Strictly causal 50% max-hold stagnation exit at bar close
        if (f + 1) == half_bars:
            unr_pct = (((c - e_px) if is_long else (e_px - c)) / e_px) * 100.0
            if unr_pct < stag_thresh_pct:
                f_acc = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
                r = max(-100.0, unr_pct + f_acc - 0.40)
                return r, f + 1, "STAG"

    last_idx = min(n - 1, e_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = (-1.0 if is_long else 1.0) * p1.fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end - 0.40)
    return r, last_idx - e_idx + 1, "TIME"


def enrich_stagnation_exits(df_h2b: pd.DataFrame) -> pd.DataFrame:
    t0 = time.time()
    syms = sorted(df_h2b["sym"].unique())
    cache = {s: (*p1.load_klines_15m_map(s), *p1.load_funding(s)) for s in syms}
    n = len(df_h2b)
    r_s0, eb_s0 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    r_s1, eb_s1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    reason0 = np.array(["NA"] * n, dtype=object)

    for i, row in enumerate(df_h2b.itertuples()):
        rows, idx_map, fts, fpref = cache[row.sym]
        if rows is None:
            continue
        k = idx_map.get(int(row.ts))
        if k is None:
            continue
        is_long = (row.side == "LONG")
        sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)
        s0 = sim_market_stagnation(rows, fts, fpref, k + 1, is_long, sl, tp, max_h, 3.0)
        if s0 is not None:
            r_s0[i], eb_s0[i], reason0[i] = s0
        s1 = sim_market_stagnation(rows, fts, fpref, k + 2, is_long, sl, tp, max_h, 3.0)
        if s1 is not None:
            r_s1[i], eb_s1[i], _ = s1

    out = df_h2b.copy()
    out["ret_stag0"] = r_s0
    out["eb_stag0"] = eb_s0
    out["ret_stag1"] = r_s1
    out["eb_stag1"] = eb_s1
    out["stag_reason0"] = reason0
    print(f"Computed causal 50%-hold stagnation exits across {len(syms)} symbols in {time.time()-t0:.1f}s")
    return out


def run_unified_v9(
    df_h2b: pd.DataFrame,
    trades_59,
    fee_58: float,
    fee_59: float,
    ret_col: str,
    eb_col: str,
    grid: np.ndarray,
    fl_mild_mult: float = 0.75,
    fl_deep_mult: float = 1.25,
    sq_mult: float = 1.50,
    inv8h_mult: float = 1.00,
    gross_cap_mult: float = None,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_h2b[np.isfinite(df_h2b[ret_col])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    fee_delta_58 = (fee_58 - 40.0) / 100.0
    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        if is_l:
            mult = fl_deep_mult if row.is_deep_flush == 1 else fl_mild_mult
        else:
            mult = sq_mult
        eb = max(1, int(getattr(row, eb_col)))
        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": row.side, "ym": row.ym,
            "mult": mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": max(-100.0, float(getattr(row, ret_col)) - fee_delta_58),
            "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })

    for tr in trades_59:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": inv8h_mult, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - (fee_59 / 100.0)),
            "bucket": "INV8H",
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, exec_rets = [], [], [], []
    m_pnl, c_pnl = {}, {}
    buckets = {"FLUSH_L": [], "SQ_BLEED": [], "INV8H": []}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0
    max_gross_lev = 0.0
    gross_trims = 0

    def advance_to(ts_now):
        nonlocal eq, peak, max_dd, active
        active.sort(key=lambda x: x["exit_ts"])
        keep = []
        for p in active:
            if p["exit_ts"] <= ts_now:
                pnl = p["notional"] * (p["ret"] / 100.0)
                eq += pnl
                m_pnl[p["ym"]] = m_pnl.get(p["ym"], 0.0) + pnl
                c_pnl[p["sym"]] = c_pnl.get(p["sym"], 0.0) + pnl
                buckets[p["bucket"]].append(p["ret"])
                if eq > peak:
                    peak = eq
                max_dd = max(max_dd, ((peak - eq) / peak) * 100.0)
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for ev in events:
        ts = ev["ts"]
        while gi < len(grid) and grid[gi] <= ts:
            advance_to(int(grid[gi]))
            daily_eq[gi] = eq
            gi += 1
        advance_to(ts)

        if len(active) >= 10 or any(p["sym"] == ev["sym"] for p in active):
            continue
        if ev["src"] == "H2B_F3":
            if ev["side"] == "LONG":
                recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
                if len(recent_l) >= 2:
                    continue
            else:
                recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
                if len(recent_s) >= 2:
                    continue

        notional = (eq / 10.0) * ev["mult"]
        if gross_cap_mult is not None:
            cur_gross = sum(p["notional"] for p in active)
            headroom = max(0.0, gross_cap_mult * eq - cur_gross)
            if notional > headroom + 1e-6:
                gross_trims += 1
                notional = headroom
        if notional <= 10.0:
            continue

        active.append({"sym": ev["sym"], "src": ev["src"], "bucket": ev["bucket"], "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"]})
        if eq > 0:
            lev = sum(p["notional"] for p in active) / eq
            if lev > max_gross_lev:
                max_gross_lev = lev
        if ev["src"] == "H2B_F3":
            if ev["side"] == "LONG":
                recent_l.append(ts)
            else:
                recent_s.append(ts)

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gi += 1
    advance_to(10**18)
    daily_eq[-1] = eq

    arr = np.array(exec_rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0

    def bstat(xs):
        a = np.array(xs, dtype=np.float64)
        if not len(a):
            return {"n": 0, "wr": 0.0, "pf": 0.0, "avg": 0.0}
        bw, bl = a[a > 0], a[a <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else 99.0
        return {"n": len(a), "wr": round(100.0 * len(bw) / len(a), 1), "pf": round(bpf, 2), "avg": round(float(a.mean()), 2)}

    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
        "max_gross_lev_pct": round(max_gross_lev * 100.0, 1),
        "gross_trims": gross_trims,
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def main():
    t0 = time.time()
    df = pd.read_csv(ENRICHED_CSV)
    df_h2b = df[(df["side"] == "LONG") | ((df["side"] == "SQ_BLEED") & (df["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)
    df_h2b["is_deep_flush"] = ((df_h2b["btc4h"] < -5.0) | (df_h2b["btc24"] < -8.0)).astype(int)
    df_h2b = enrich_stagnation_exits(df_h2b)

    grid = p4.build_daily_grid(int(df_h2b["ts"].min()), int(df_h2b["ts"].max()))

    raw59 = json.load(open(CAND_59_PATH))
    ss_oos = [c for c in raw59["ss"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    yms_by_sym = {}
    for c in ss_oos:
        tc = int(c["eTs"])
        s = yms_by_sym.setdefault(c["sym"], set())
        s.add(datetime.fromtimestamp(tc / 1000, tz=timezone.utc).strftime("%Y-%m"))
        s.add(datetime.fromtimestamp((tc + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_by_sym = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_by_sym.items()}
    fund_by_sym = {sym: p1.load_funding(sym) for sym in yms_by_sym}
    tr_59_0, _ = p4.sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=False)
    tr_59_1, _ = p4.sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=True)

    # Raw stagnation diagnostics
    stag_diag = {}
    for bk, s in [("FLUSH_L", "LONG"), ("SQ_BLEED", "SQ_BLEED")]:
        sub = df_h2b[df_h2b["side"] == s]
        stag_rows = sub[sub["stag_reason0"] == "STAG"]
        stag_diag[bk] = {
            "total": int(len(sub)),
            "stag_triggered_n": int(len(stag_rows)),
            "stag_pct": round(100.0 * len(stag_rows) / max(1, len(sub)), 1),
            "base_avg_40b": round(float(sub["ret_none"].mean()), 2),
            "stag_avg_40b": round(float(sub["ret_stag0"].mean()), 2),
            "on_triggered_base_avg": round(float(stag_rows["ret_none"].mean()), 2) if len(stag_rows) else 0.0,
            "on_triggered_stag_avg": round(float(stag_rows["ret_stag0"].mean()), 2) if len(stag_rows) else 0.0,
        }

    configs = [
        ("C0: v9 P2 Control",         dict(ret0="ret_none", eb0="eb_none", ret1="ret_delay1", eb1="eb_delay1", fl_m=0.75, fl_d=1.25, sq=1.50, inv=1.00, gcap=None)),
        ("C1: Edge-Weighted Sizing",  dict(ret0="ret_none", eb0="eb_none", ret1="ret_delay1", eb1="eb_delay1", fl_m=0.85, fl_d=1.40, sq=1.50, inv=1.50, gcap=1.50)),
        ("C2: Causal Stagnation Exit",dict(ret0="ret_stag0", eb0="eb_stag0", ret1="ret_stag1", eb1="eb_stag1", fl_m=0.75, fl_d=1.25, sq=1.50, inv=1.00, gcap=None)),
        ("C3: Combined C1 + C2",      dict(ret0="ret_stag0", eb0="eb_stag0", ret1="ret_stag1", eb1="eb_stag1", fl_m=0.85, fl_d=1.40, sq=1.50, inv=1.50, gcap=1.50)),
    ]

    results = []
    c0_mc_str, c0_mc_calm, c0_mc_120 = None, None, None

    for name, cfg in configs:
        kw = dict(fl_mild_mult=cfg["fl_m"], fl_deep_mult=cfg["fl_d"], sq_mult=cfg["sq"], inv8h_mult=cfg["inv"], gross_cap_mult=cfg["gcap"])
        r_real = run_unified_v9(df_h2b, tr_59_0, 40.0, 25.0, cfg["ret0"], cfg["eb0"], grid, seed=123, **kw)
        r_str  = run_unified_v9(df_h2b, tr_59_0, 70.0, 50.0, cfg["ret0"], cfg["eb0"], grid, seed=123, **kw)
        r_120  = run_unified_v9(df_h2b, tr_59_0, 120.0, 120.0, cfg["ret0"], cfg["eb0"], grid, seed=123, **kw)
        r_d120 = run_unified_v9(df_h2b, tr_59_1, 120.0, 120.0, cfg["ret1"], cfg["eb1"], grid, seed=123, **kw)
        r_no1m = run_unified_v9(df_h2b, tr_59_0, 70.0, 50.0, cfg["ret0"], cfg["eb0"], grid, drop_months=[r_str["top_months"][0][0]], seed=123, **kw)
        r_no3c = run_unified_v9(df_h2b, tr_59_0, 70.0, 50.0, cfg["ret0"], cfg["eb0"], grid, drop_coins=[x[0] for x in r_str["top_coins"][:3]], seed=123, **kw)

        # 20-seed MC (seeds 100..119) on STRESS and BRUTAL 120b
        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            rs = run_unified_v9(df_h2b, tr_59_0, 70.0, 50.0, cfg["ret0"], cfg["eb0"], grid, seed=sd, **kw)
            rb = run_unified_v9(df_h2b, tr_59_0, 120.0, 120.0, cfg["ret0"], cfg["eb0"], grid, seed=sd, **kw)
            mc_str.append(rs["net_pct"]); mc_dd.append(rs["max_dd"]); mc_calm.append(rs["calmar"]); mc_120.append(rb["net_pct"])

        if c0_mc_str is None:
            c0_mc_str, c0_mc_calm, c0_mc_120 = mc_str, mc_calm, mc_120
            w_str = w_calm = w_120 = None
        else:
            w_str  = sum(1 for a, b in zip(mc_str, c0_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, c0_mc_calm) if a > b)
            w_120  = sum(1 for a, b in zip(mc_120, c0_mc_120) if a > b)

        gate_pass = (
            r_str["calmar"] > 5.71
            and r_str["max_dd"] <= 16.5
            and r_120["net_pct"] > 61.4
            and r_d120["net_pct"] > 0.0
            and (w_str == 20 and w_calm == 20 and w_120 == 20)
        ) if w_str is not None else False

        results.append({
            "name": name, "gate_pass": gate_pass,
            "REAL": r_real, "STRESS": r_str, "BRU_120b": r_120, "D1_120b": r_d120,
            "No1M": r_no1m, "No3C": r_no3c,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_min_med_max": [round(float(np.min(mc_dd)), 2), round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_min_med_max": [round(float(np.min(mc_calm)), 2), round(float(np.median(mc_calm)), 2), round(float(np.max(mc_calm)), 2)],
                "b120_min_med_max": [round(float(np.min(mc_120)), 1), round(float(np.median(mc_120)), 1), round(float(np.max(mc_120)), 1)],
                "wins_str_seeds": w_str, "wins_calm_seeds": w_calm, "wins_120b_seeds": w_120,
            },
        })

    print("\n=== CAUSAL STAGNATION EXIT DIAGNOSTICS (RAW POOL, 40b BASE) ===")
    for bk, d in stag_diag.items():
        print(f"  {bk:8s}: triggered={d['stag_triggered_n']}/{d['total']} ({d['stag_pct']}%) | full avg: {d['base_avg_40b']:+.2f}% -> {d['stag_avg_40b']:+.2f}% | on triggered trades: {d['on_triggered_base_avg']:+.2f}% -> {d['on_triggered_stag_avg']:+.2f}%")

    print("\n=== V9 CAPITAL PUSH PORTFOLIO TABLE (15 UNSEEN OOS MONTHS, seed=123) ===")
    print(f"{'Variant':28s} | {'Gate':4s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'120b':7s} | {'D1+120':7s} | {'No1M':6s} | {'No3C':6s} | {'Lev':5s}")
    print("-" * 124)
    for r in results:
        rr, rs, rb, rd, n1, n3 = r["REAL"], r["STRESS"], r["BRU_120b"], r["D1_120b"], r["No1M"], r["No3C"]
        gp = "BASE" if r["name"].startswith("C0") else ("PASS" if r["gate_pass"] else "FAIL")
        print(f"{r['name']:28s} | {gp:4s} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+5.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}% | {rs['max_gross_lev_pct']:4.0f}%")

    print("\n=== 20-SEED MONTE CARLO DISTRIBUTION (seeds 100..119) ===")
    print(f"{'Variant':28s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm Med':8s} | {'120b Med':8s} | {'vs C0 (STR/Calm/120b)':21s}")
    print("-" * 116)
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 | {m['wins_calm_seeds']}/20 | {m['wins_120b_seeds']}/20"
        print(f"{r['name']:28s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_min_med_max'][1]:5.2f}% [{m['dd_min_med_max'][2]:5.2f}] | {m['calm_min_med_max'][1]:+6.2f}   | {m['b120_min_med_max'][1]:+6.1f}%  | {vs:21s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"stag_diag": stag_diag, "results": results}, f, indent=2)
    print(f"\nSaved -> {OUT_JSON}")


if __name__ == "__main__":
    main()
