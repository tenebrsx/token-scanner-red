#!/usr/bin/env python3
"""
RED-TEAM PART 9B: Strict Queue-Clearance & Latency Stress Test on `EX1`

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Tests `EX1` (3-Minute Post-Only `0.00 * ATR` -> Taker Fallback) across all 15 unseen OOS months
(`2025-10` to `2026-12`) & 20 tie-break seeds (`100..119` + `seed=123`) under progressively harsher
live-execution realism gates:
  - EX0:            Locked `v9-UNIFIED-C3M2` Taker Control (+174.8% REAL / +135.7% STRESS, 11.95% MaxDD, +8.70 Calmar, +78.8% BRUTAL)
  - EX1-TOUCH:      Original 3m Post-Only (`low <= sig_close` / `high >= sig_close`, bar[t+1..t+3]) -> Taker FB at bar[t+4].open
  - EX1-STRICT-5B:  Strict 5 bps queue clearance (`low <= sig_close*0.9995` / `high >= sig_close*1.0005`, fill at `sig_close`) -> Taker FB at bar[t+4].open
  - EX1-STRICT-10B: Harsh 10 bps queue clearance (`low <= sig_close*0.9990` / `high >= sig_close*1.0010`, fill at `sig_close`) -> Taker FB at bar[t+4].open
  - EX1-LAT1M-5B:   1-minute API/signal latency + 5 bps queue clearance (rests on bar[t+2..t+4]) -> Taker FB at bar[t+5].open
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
CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "ex1_strict_results.json")
OUT_MD = os.path.join(OUT_DIR, "EX1_STRICT_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()

M1_MS = p1.M1_MS
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS


def sim_ex1_variant_1m(
    rows_15m,
    k: int,
    m1_bars,
    m1_idx_map,
    fts,
    fpref,
    is_long: bool,
    sl: float,
    tp: float,
    max_h: int,
    base_ret_40b: float,
    base_eb: int,
    thru_bps: float = 0.0,
    start_offset_m: int = 0,
    wait_mins: int = 3,
):
    """
    Strictly causal 3-minute Post-Only `0.00*ATR` execution with configurable:
      - `thru_bps`: required trade-through beyond `sig_close` to guarantee queue clearance (0, 5, 10 bps).
        Fill price remains conservatively anchored at `sig_close` (zero free price improvement claimed).
      - `start_offset_m`: 0 means order rests on bar[t+1..t+3]; 1 means 1m latency -> rests on bar[t+2..t+4].
    """
    k1 = k + 1
    if k1 >= len(rows_15m):
        return None
    sig_close = rows_15m[k][4]
    mkt_open = rows_15m[k1][1]
    t0 = int(rows_15m[k1][0])
    base_r0 = base_ret_40b + 0.40

    i0 = m1_idx_map.get(t0) if m1_idx_map else None
    if i0 is None:
        return {
            "active": True, "status": "NO_1M_FALLBACK",
            "r0_t1": base_r0, "is_maker_t1": False, "w_t1": 1.0,
            "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
            "eb": base_eb, "price_imp_bps": 0.0,
        }

    def rem_in_first_15m(fill_i):
        out = []
        j = fill_i + 1
        while j < len(m1_bars) and int(m1_bars[j][0]) < t0 + M15_MS:
            out.append(m1_bars[j])
            j += 1
        return out

    lim_px = sig_close
    trig_px = lim_px * (1.0 - thru_bps / 10000.0) if is_long else lim_px * (1.0 + thru_bps / 10000.0)

    fill_i = None
    for off in range(start_offset_m, start_offset_m + wait_mins):
        j = i0 + off
        if j >= len(m1_bars):
            break
        b = m1_bars[j]
        if int(b[0]) != t0 + off * M1_MS:
            break
        h, l = float(b[2]), float(b[3])
        if (l <= trig_px) if is_long else (h >= trig_px):
            fill_i = j
            break

    if fill_i is not None:
        fb = m1_bars[fill_i]
        res = p9.sim_from_entry_0b(
            rows_15m, fts, fpref, int(fb[0]), lim_px, k + 2, rem_in_first_15m(fill_i),
            is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=True, fill_bar=fb, orig_k_plus_1_idx=k1,
        )
        if res is None:
            return None
        r0, eb, _ = res
        p_imp = (((mkt_open - lim_px) if is_long else (lim_px - mkt_open)) / mkt_open) * 10000.0
        return {
            "active": True, "status": "MAKER",
            "r0_t1": r0, "is_maker_t1": True, "w_t1": 1.0,
            "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
            "eb": eb, "price_imp_bps": p_imp,
        }

    fb_off = start_offset_m + wait_mins
    fb_i = i0 + fb_off
    if fb_i < len(m1_bars) and int(m1_bars[fb_i][0]) == t0 + fb_off * M1_MS:
        fb_bar = m1_bars[fb_i]
        e_px = float(fb_bar[1])
        rem_bars = [fb_bar] + rem_in_first_15m(fb_i)
        res = p9.sim_from_entry_0b(
            rows_15m, fts, fpref, int(fb_bar[0]), e_px, k + 2, rem_bars,
            is_long, sl, tp, max_h, 3.0, check_fill_bar_sl=False, fill_bar=None, orig_k_plus_1_idx=k1,
        )
        if res is None:
            return None
        r0, eb, _ = res
        p_imp = (((mkt_open - e_px) if is_long else (e_px - mkt_open)) / mkt_open) * 10000.0
        return {
            "active": True, "status": "TAKER_FB",
            "r0_t1": r0, "is_maker_t1": False, "w_t1": 1.0,
            "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
            "eb": eb, "price_imp_bps": p_imp,
        }

    return {
        "active": True, "status": "NO_1M_FALLBACK",
        "r0_t1": base_r0, "is_maker_t1": False, "w_t1": 1.0,
        "r0_t2": 0.0, "is_maker_t2": False, "w_t2": 0.0,
        "eb": base_eb, "price_imp_bps": 0.0,
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 9B: EX1 STRICT 5bps / 10bps QUEUE-CLEARANCE & 1m LATENCY AUDIT ===")

    df_enr = pd.read_csv(ENRICHED_CSV)
    df_m0 = df_enr[(df_enr["side"] == "LONG") | ((df_enr["side"] == "SQ_BLEED") & (df_enr["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)
    df_m0["is_deep_flush"] = ((df_m0["btc4h"] < -5.0) | (df_m0["btc24"] < -8.0)).astype(int)
    df_m0 = p6.enrich_stagnation_exits(df_m0)

    df_raw = pd.read_csv(CSV_PATH)
    df_raw["qv24_usd"] = 10.0 ** df_raw["qv24Log"]
    df_raw["is_btc_flush"] = ((df_raw["btc4h"] < -3.0) | (df_raw["btc24"] < -6.0)).astype(int)
    df_raw["is_deep_flush"] = ((df_raw["btc4h"] < -5.0) | (df_raw["btc24"] < -8.0)).astype(int)
    df_labeled = p7.label_triple_barrier_all(df_raw)

    oos_l_poker, _ = p7.walk_forward_poker_longs(df_labeled[df_labeled["side"] == "LONG"].reset_index(drop=True))
    oos_sq_poker = p7.walk_forward_poker_sq(df_labeled[df_labeled["side"] == "SQ_BLEED"].reset_index(drop=True))
    l_z_map = {(r.sym, int(r.ts)): float(r.poker_z) for r in oos_l_poker.itertuples()}
    sq_z_map = {(r.sym, int(r.ts)): float(r.poker_z) for r in oos_sq_poker.itertuples()}

    df_c3m2 = df_m0.copy()
    raw_z = np.array([
        l_z_map.get((r.sym, int(r.ts)), 0.0) if r.side == "LONG" else sq_z_map.get((r.sym, int(r.ts)), 0.0)
        for r in df_c3m2.itertuples()
    ], dtype=np.float64)
    df_c3m2["poker_z_raw"] = raw_z

    overlay_mult = np.ones(len(df_c3m2), dtype=np.float64)
    for i, r in enumerate(df_c3m2.itertuples()):
        if r.side == "LONG":
            prev_vals = df_c3m2[(df_c3m2["side"] == "LONG") & (df_c3m2["ym"] < r.ym)]["poker_z_raw"].values
            zc = (raw_z[i] - float(np.median(prev_vals))) / (float(np.std(prev_vals)) + 1e-8) if len(prev_vals) >= 15 else 0.0
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(zc)
        else:
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(raw_z[i])
    df_c3m2["poker_overlay_mult"] = overlay_mult

    grid = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))

    raw59 = json.load(open(CAND_59_PATH))
    ss_oos = [c for c in raw59["ss"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    yms_59 = {}
    for c in ss_oos:
        tc = int(c["eTs"])
        s = yms_59.setdefault(c["sym"], set())
        s.add(datetime.fromtimestamp(tc / 1000, tz=timezone.utc).strftime("%Y-%m"))
        s.add(datetime.fromtimestamp((tc + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_59 = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_59.items()}
    fund_59 = {sym: p1.load_funding(sym) for sym in yms_59}
    tr_59_0, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=False)

    t_sim = time.time()
    yms_by_sym = {}
    for r in df_c3m2.itertuples():
        s = yms_by_sym.setdefault(r.sym, set())
        s.add(r.ym)
        t_next = int(r.ts) + 2 * HOUR_MS
        s.add(datetime.fromtimestamp(t_next / 1000, tz=timezone.utc).strftime("%Y-%m"))

    n = len(df_c3m2)
    c_touch = [None] * n
    c_s5    = [None] * n
    c_s10   = [None] * n
    c_lat5  = [None] * n

    for sym, grp in df_c3m2.groupby("sym"):
        rows_15m, idx_15m = p1.load_klines_15m_map(sym)
        if rows_15m is None:
            continue
        fts, fpref = p1.load_funding(sym)
        m1_bars = p1.load_1m_for_59(sym, yms_by_sym[sym])
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}

        for row in grp.itertuples():
            i = row.Index
            k = idx_15m.get(int(row.ts))
            if k is None or not np.isfinite(row.ret_stag0):
                continue
            is_long = (row.side == "LONG")
            sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)
            base_r40 = float(row.ret_stag0)
            base_eb = int(row.eb_stag0)

            c_touch[i] = sim_ex1_variant_1m(rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, sl, tp, max_h, base_r40, base_eb, thru_bps=0.0,  start_offset_m=0, wait_mins=3)
            c_s5[i]    = sim_ex1_variant_1m(rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, sl, tp, max_h, base_r40, base_eb, thru_bps=5.0,  start_offset_m=0, wait_mins=3)
            c_s10[i]   = sim_ex1_variant_1m(rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, sl, tp, max_h, base_r40, base_eb, thru_bps=10.0, start_offset_m=0, wait_mins=3)
            c_lat5[i]  = sim_ex1_variant_1m(rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_long, sl, tp, max_h, base_r40, base_eb, thru_bps=5.0,  start_offset_m=1, wait_mins=3)

    df_c3m2["EX1_TOUCH"] = c_touch
    df_c3m2["EX1_S5"]    = c_s5
    df_c3m2["EX1_S10"]   = c_s10
    df_c3m2["EX1_LAT5"]  = c_lat5
    print(f"Simulated 4 EX1 strictness levels across {n} OOS candidates in {time.time()-t_sim:.1f}s")

    variants = [
        ("EX0: v9-UNIFIED-C3M2 Taker Control",        "EX0"),
        ("EX1-TOUCH: 3m Post-Only (0 bps touch)",     "EX1_TOUCH"),
        ("EX1-STRICT-5B: 3m Post-Only (5 bps thru)",  "EX1_S5"),
        ("EX1-STRICT-10B: 3m Post-Only (10 bps thru)","EX1_S10"),
        ("EX1-LAT1M-5B: +1m Latency + 5 bps thru",    "EX1_LAT5"),
    ]

    results = []
    ex0_mc_str = ex0_mc_calm = ex0_mc_120 = None
    ex0_str_a = ex0_calm_a = ex0_120_a = None

    for name, col in variants:
        r_real = p9.run_unified_exec(df_c3m2, tr_59_0, "REAL",   col, grid, seed=123)
        r_str  = p9.run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, seed=123)
        r_bru  = p9.run_unified_exec(df_c3m2, tr_59_0, "BRUTAL", col, grid, seed=123)
        r_no1m = p9.run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, drop_months=[r_str["top_months"][0][0]], seed=123)
        r_no3c = p9.run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, drop_coins=[x[0] for x in r_str["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            rs = p9.run_unified_exec(df_c3m2, tr_59_0, "STRESS", col, grid, seed=sd)
            rb = p9.run_unified_exec(df_c3m2, tr_59_0, "BRUTAL", col, grid, seed=sd)
            mc_str.append(rs["net_pct"])
            mc_dd.append(rs["max_dd"])
            mc_calm.append(rs["calmar"])
            mc_120.append(rb["net_pct"])

        if ex0_mc_str is None:
            ex0_mc_str, ex0_mc_calm, ex0_mc_120 = mc_str, mc_calm, mc_120
            ex0_str_a, ex0_calm_a, ex0_120_a = r_str["net_pct"], r_str["calmar"], r_bru["net_pct"]
            w_str = w_calm = w_120 = None
            gate_pass = False
        else:
            w_str  = sum(1 for a, b in zip(mc_str, ex0_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, ex0_mc_calm) if a > b)
            w_120  = sum(1 for a, b in zip(mc_120, ex0_mc_120) if a > b)
            gate_pass = bool(
                r_str["net_pct"] > ex0_str_a
                and r_str["calmar"] > ex0_calm_a
                and r_bru["net_pct"] > ex0_120_a
                and r_str["max_dd"] <= 12.5
                and w_str == 20
                and w_calm == 20
                and w_120 == 20
            )

        sc = r_str["status_counts"]
        h2b_n = sum(v for k, v in sc.items() if k != "INV8H_MAKER")
        mk_pct = 0.0 if col == "EX0" else round(100.0 * sc.get("MAKER", 0) / max(1, h2b_n), 1)
        tk_pct = 100.0 if col == "EX0" else round(100.0 * (sc.get("TAKER_FB", 0) + sc.get("NO_1M_FALLBACK", 0)) / max(1, h2b_n), 1)

        results.append({
            "name": name, "col": col, "gate_pass": gate_pass,
            "maker_fill_pct": mk_pct, "taker_fb_pct": tk_pct,
            "avg_bps_saved_str": r_str["avg_bps_saved"],
            "REAL": r_real, "STRESS": r_str, "BRUTAL": r_bru, "No1M": r_no1m, "No3C": r_no3c,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_min_med_max": [round(float(np.min(mc_dd)), 2), round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_min_med_max": [round(float(np.min(mc_calm)), 2), round(float(np.median(mc_calm)), 2), round(float(np.max(mc_calm)), 2)],
                "b120_min_med_max": [round(float(np.min(mc_120)), 1), round(float(np.median(mc_120)), 1), round(float(np.max(mc_120)), 1)],
                "wins_str_seeds": w_str, "wins_calm_seeds": w_calm, "wins_120b_seeds": w_120,
            },
        })

    print("\n=== EX1 STRICT QUEUE-CLEARANCE & LATENCY AUDIT (15 UNSEEN OOS MONTHS, seed=123) ===")
    print(f"{'Variant':44s} | {'Gate':4s} | {'N':3s} | {'Mk%':5s} | {'FB%':5s} | {'SavBp':6s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'BRUT':7s} | {'No1M':6s} | {'No3C':6s}")
    print("-" * 152)
    for r in results:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        gp = "BASE" if r["col"] == "EX0" else ("PASS" if r["gate_pass"] else "FAIL")
        print(f"{r['name']:44s} | {gp:4s} | {rs['n']:3d} | {r['maker_fill_pct']:4.1f}% | {r['taker_fb_pct']:4.1f}% | {r['avg_bps_saved_str']:+5.1f} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+5.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}%")

    print("\n=== 20-SEED MONTE CARLO DISTRIBUTION (seeds 100..119) ===")
    print(f"{'Variant':44s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm Med':8s} | {'BRUT Med':8s} | {'vs EX0 (STR/Calm/BRUT)':22s}")
    print("-" * 134)
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 | {m['wins_calm_seeds']}/20 | {m['wins_120b_seeds']}/20"
        print(f"{r['name']:44s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_min_med_max'][1]:5.2f}% [{m['dd_min_med_max'][2]:5.2f}] | {m['calm_min_med_max'][1]:+6.2f}   | {m['b120_min_med_max'][1]:+6.1f}%  | {vs:22s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"results": results}, f, indent=2)

    s5 = results[2]
    verdict = (
        "CONFIRMED REAL — EX1 SURVIVES STRICT 5 BPS QUEUE CLEARANCE (20/20 SEEDS)"
        if s5["gate_pass"]
        else "EXECUTION EDGE FAILED STRICT 5 BPS QUEUE CLEARANCE — KEEP TAKER BASELINE"
    )

    lines = [
        "# Red-Team Part 9B: `EX1` Strict Queue-Clearance & 1m Latency Verification",
        "",
        f"**Verdict:** **{verdict}**  ",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, native 1m closed bars inside `token_scanner_cache_red/`.  ",
        "**Strictness Test:** Even when price must trade `5 bps` or `10 bps` strictly *through* `signalBar.close` to clear the top-of-book queue (with fill price conservatively capped at `sig_close`), or when the order arrives 1 full minute late (`bar[t+2..t+4]`), does `EX1` still dominate `EX0` across `20/20` seeds?",
        "",
        "## 1. Portfolio Results Across Queue-Clearance & Latency Stress (`seed=123`)",
        "",
        "| Variant | Gate | N | Maker% | Taker FB% | Avg Saved (STR) | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        gp = "BASE" if r["col"] == "EX0" else ("PASS" if r["gate_pass"] else "FAIL")
        lines.append(
            f"| {r['name']} | **{gp}** | {rs['n']} | {r['maker_fill_pct']:.1f}% | {r['taker_fb_pct']:.1f}% | "
            f"{r['avg_bps_saved_str']:+.1f}b | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% |"
        )

    lines += [
        "",
        "## 2. 20-Seed Monte Carlo Stability (`seeds 100..119`)",
        "",
        "| Variant | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Seed Wins vs EX0 (STR / Calm / BRUT) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        m = r["MC20"]
        vs = "BASE" if m["wins_str_seeds"] is None else f"{m['wins_str_seeds']}/20 / {m['wins_calm_seeds']}/20 / {m['wins_120b_seeds']}/20"
        lines.append(
            f"| {r['name']} | {m['str_min_med_max'][1]:+.1f}% [{m['str_min_med_max'][0]:+.1f}% .. {m['str_min_med_max'][2]:+.1f}%] | "
            f"{m['dd_min_med_max'][1]:.2f}% [{m['dd_min_med_max'][2]:.2f}%] | {m['calm_min_med_max'][1]:+.2f} | "
            f"{m['b120_min_med_max'][1]:+.1f}% | **{vs}** |"
        )

    lines += [
        "",
        "## 3. Per-Bucket Breakdown (STRESS, `seed=123`)",
        "",
        "| Variant | FLUSH_L (N / WR / PF / Avg) | SQ_BLEED (N / WR / PF / Avg) | INV8H (N / WR / PF / Avg) | Status Counts |",
        "| :--- | :---: | :---: | :---: | :--- |",
    ]
    for r in results:
        b = r["STRESS"]["buckets"]
        fl, sq, iv = b["FLUSH_L"], b["SQ_BLEED"], b["INV8H"]
        lines.append(
            f"| {r['name']} | {fl['n']} / {fl['wr']:.1f}% / {fl['pf']:.2f} / {fl['avg']:+.2f}% | "
            f"{sq['n']} / {sq['wr']:.1f}% / {sq['pf']:.2f} / {sq['avg']:+.2f}% | "
            f"{iv['n']} / {iv['wr']:.1f}% / {iv['pf']:.2f} / {iv['avg']:+.2f}% | `{r['STRESS']['status_counts']}` |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
