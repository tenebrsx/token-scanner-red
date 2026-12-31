#!/usr/bin/env python3
"""
RED-TEAM PART 14 (FINAL SEALED TAIL-RISK AUDIT):
2,000-Trial Moving Block Bootstrap on `v10-A` Champion Stack
(`v9-UNIFIED-C3M2 + EX1-STRICT-5B + S4 1.0x`)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage (`ym < m`). Never starts a live server or touches port 3040 / port 3045.

1. Reproduces exact `v10-A` (`B3`) Control Anchor (`seed=123`: N=456, +226.9% REAL / +187.2% STRESS,
   11.82% MaxDD, +11.88 Calmar, +117.0% BRUTAL, 149% peak gross exposure).
2. Runs 2,000-trial Moving Block Bootstrap (5-day and 10-day contiguous blocks, plus 1-day IID reference)
   across REAL, STRESS, and BRUTAL fee regimes.
3. Compares tail-risk directly against locked `v9-UNIFIED-C3M2` (`bootstrap_c3m2_results.json`) and
   saves the final sealed tail-risk report to `red/V10_A_FINAL_BOOTSTRAP.md`.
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
V9_BOOT_JSON = os.path.join(OUT_DIR, "bootstrap_c3m2_results.json")
OUT_JSON = os.path.join(OUT_DIR, "bootstrap_v10a_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10_A_FINAL_BOOTSTRAP.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p5 = SourceFileLoader("p5", os.path.join(OUT_DIR, "redteam_block_bootstrap.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p9b = SourceFileLoader("p9b", os.path.join(OUT_DIR, "redteam_ex1_strict.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p13 = SourceFileLoader("p13", os.path.join(OUT_DIR, "redteam_s4_torture_and_stack.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED


def run_v10a_with_daily_eq(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4,
    regime: str,
    grid: np.ndarray,
    seed: int = 123,
):
    """Exact `B3: v10-A` simulation returning full `daily_eq` series for MBB resampling."""
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0

    df_s = df_pool[np.isfinite(df_pool["ret_stag0"])].copy()

    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        base_mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov

        info = getattr(row, "EX1_S5")
        if info is None or not info["active"]:
            continue
        net_ret = max(-100.0, info["r0_t1"] - (f_maker_pct if info["is_maker_t1"] else f_taker_pct))
        eb = max(1, int(info["eb"]))

        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "ym": row.ym, "mult": base_mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": net_ret, "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })

    for tr in trades_59:
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H",
        })

    for tr in trades_s4:
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "ym": tr["ym"],
            "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct),
            "bucket": "EUPHORIA_S4",
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, exec_rets = [], [], [], [], []
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0
    max_gross_lev = 0.0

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
        elif ev["src"] == "LEG4_S4":
            recent_s4 = [t for t in recent_s4 if ts - t < 4 * HOUR_MS]
            if len(recent_s4) >= 2:
                continue

        notional = (eq / 10.0) * ev["mult"]
        headroom = max(0.0, 1.50 * eq - sum(p["notional"] for p in active))
        notional = min(notional, headroom)
        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "exit_ts": ev["exit_ts"],
            "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
        })
        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "LEG4_S4":
            recent_s4.append(ts)
        if eq > 0:
            lev = sum(p["notional"] for p in active) / eq
            if lev > max_gross_lev:
                max_gross_lev = lev

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gi += 1
    advance_to(10**18)
    daily_eq[-1] = eq

    arr = np.array(exec_rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    return {
        "n": len(arr), "pf": round(pf, 2), "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2), "sharpe": round(sharpe, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "max_gross_lev_pct": round(max_gross_lev * 100.0, 1),
        "daily_eq": daily_eq,
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 14: 2,000-TRIAL MOVING BLOCK BOOTSTRAP ON v10-A ===")

    # 1. Preload 15m symbol cache for causal S4 scan
    syms_15m = p11.discover_15m_symbols()
    sym_cache = {}
    for sym in syms_15m:
        if sym == "BTCUSDT":
            continue
        rows, _ = p1.load_klines_15m_map(sym)
        if not rows or len(rows) < 200:
            continue
        arr = np.asarray(rows, dtype=np.float64)
        ts = arr[:, 0].astype(np.int64)
        o, h, l, c, qv = arr[:, 1], arr[:, 2], arr[:, 3], arr[:, 4], arr[:, 6]
        n = len(ts)
        cs_qv = np.concatenate(([0.0], np.cumsum(qv)))
        qv24 = np.zeros(n, dtype=np.float64)
        qv24[96:] = cs_qv[97:] - cs_qv[1 : n - 95]
        prev_c = np.concatenate(([c[0]], c[:-1]))
        tr = np.maximum(h - l, np.maximum(np.abs(h - prev_c), np.abs(l - prev_c)))
        cs_tr = np.concatenate(([0.0], np.cumsum(tr)))
        atr14 = np.zeros(n, dtype=np.float64)
        atr14[14:] = (cs_tr[15:] - cs_tr[1 : n - 13]) / 14.0
        ret24 = np.zeros(n, dtype=np.float64)
        ret24[96:] = np.divide(c[96:] - c[:-96], c[:-96], out=np.zeros(n - 96), where=c[:-96] > 0) * 100.0
        prev_3_c = np.concatenate((c[:3], c[:-3]))
        fts, fpref = p1.load_funding(sym)
        fr_bps = p11.latest_funding_bps_vec(fts, fpref, ts)
        sym_cache[sym] = (rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref)

    tr_s4_base = p13.scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.25, delay_bars=0, market_entry=False)

    # 2. Reconstruct exact strictly-causal `v9-UNIFIED-C3M2` + `EX1-STRICT-5B` pool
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

    # Compute EX1-STRICT-5B on native 1m bars
    yms_by_sym = {}
    for r in df_c3m2.itertuples():
        s = yms_by_sym.setdefault(r.sym, set())
        s.add(r.ym)
        t_next = int(r.ts) + 2 * HOUR_MS
        s.add(datetime.fromtimestamp(t_next / 1000, tz=timezone.utc).strftime("%Y-%m"))
    c_s5 = [None] * len(df_c3m2)
    for sym, grp in df_c3m2.groupby("sym"):
        rows_15m, idx_15m = p1.load_klines_15m_map(sym)
        if rows_15m is None:
            continue
        fts, fpref = p1.load_funding(sym)
        m1_bars = p1.load_1m_for_59(sym, yms_by_sym[sym])
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}
        for row in grp.itertuples():
            k = idx_15m.get(int(row.ts))
            if k is None or not np.isfinite(row.ret_stag0):
                continue
            is_l = (row.side == "LONG")
            sl, tp, max_h = (0.12, 0.25, 48) if is_l else (0.08, 0.16, 24)
            c_s5[row.Index] = p9b.sim_ex1_variant_1m(
                rows_15m, k, m1_bars, m1_idx_map, fts, fpref, is_l, sl, tp, max_h,
                float(row.ret_stag0), int(row.eb_stag0), thru_bps=5.0, start_offset_m=0, wait_mins=3,
            )
    df_c3m2["EX1_S5"] = c_s5

    grid = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0

    # Load #59 INV_8H_LIM_0.5ATR OOS trades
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
    tr_59, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=False)

    tiers = [
        ("REAL (25b M / 40b T / 25b Lim)", "REAL"),
        ("STRESS (45b M / 70b T / 50b Lim)", "STRESS"),
        ("BRUTAL (85b M / 120b T / 120b Lim)", "BRUTAL"),
    ]
    anchors = {}
    boot_results = {}

    print("\n=== 1. v10-A CONTROL ANCHOR VERIFICATION (seed=123) ===")
    print(f"{'Fee Tier':34s} | {'Net%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'PF':4s} | {'N':3s} | {'Lev':4s} | {'DailyDD':7s}")
    print("-" * 102)
    for label, regime in tiers:
        res = run_v10a_with_daily_eq(df_c3m2, tr_59, tr_s4_base, regime, grid, seed=123)
        eq = res["daily_eq"]
        eq_full = np.concatenate([[1000.0], eq])
        dr = np.diff(eq_full) / np.maximum(1.0, eq_full[:-1])
        pk = np.maximum.accumulate(eq_full)
        daily_dd = float((((pk - eq_full) / np.maximum(1.0, pk)) * 100.0).max())
        anchors[label] = {
            "net_pct": res["net_pct"], "max_dd": res["max_dd"], "daily_dd": round(daily_dd, 2),
            "calmar": res["calmar"], "sharpe": res["sharpe"], "pf": res["pf"], "n": res["n"],
            "max_gross_lev_pct": res["max_gross_lev_pct"],
            "n_days": len(dr), "nonzero_days": int((np.abs(dr) > 1e-9).sum()),
            "worst_day_pct": round(float(dr.min() * 100.0), 2),
            "best_day_pct": round(float(dr.max() * 100.0), 2),
            "lag1_autocorr": round(float(np.corrcoef(dr[:-1], dr[1:])[0, 1]), 4) if len(dr) > 2 else 0.0,
        }
        print(f"{label:34s} | {res['net_pct']:+6.1f}% | {res['max_dd']:5.2f}% | {res['calmar']:+6.2f} | {res['sharpe']:+5.2f} | {res['pf']:4.2f} | {res['n']:3d} | {res['max_gross_lev_pct']:3.0f}% | {daily_dd:6.2f}%")

        boot_results[label] = {}
        for bsz in (1, 5, 10):
            boot_results[label][f"B{bsz}"] = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)

    print("\n=== 2. 2,000-TRIAL MOVING BLOCK BOOTSTRAP ON v10-A (15-MONTH TIMELINES) ===")
    print(f"{'Tier & Block':26s} | {'P(>0%)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}")
    print("-" * 110)
    for label, _ in tiers:
        for bsz in (5, 10, 1):
            b = boot_results[label][f"B{bsz}"]
            tag = f"{label.split(' ')[0]} {bsz}d" + (" (IID)" if bsz == 1 else " Block")
            print(f"{tag:26s} | {b['prob_profit_pct']:5.1f}% | {b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | {b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%")

    with open(OUT_JSON, "w") as f:
        json.dump({"anchors": anchors, "bootstrap": boot_results}, f, indent=2)

    v9_ref = json.load(open(V9_BOOT_JSON)) if os.path.exists(V9_BOOT_JSON) else None

    lines = [
        "# Final Sealed Tail-Risk Audit: `v10-A` (2,000-Trial Moving Block Bootstrap)",
        "",
        "**Architecture:** `v10-A` (`v9-UNIFIED-C3M2` + `EX1-STRICT-5B` 3m Post-Only maker execution requiring `5 bps` trade-through + Leg 4 `S4` `EXTREME_FR_BLEED_S` at `1.0x`, hard `150%` gross cap).  ",
        f"**Window:** 15 unseen OOS months (`2025-10` to `2026-12`, `{len(dr)}` daily observations, `{years:.2f}` years), strictly isolated in `token_scanner_cache_red/`.  ",
        "**Resampling Protocol:** 2,000-trial Moving Block Bootstrap (`5-day` and `10-day` contiguous blocks preserving volatility/crash waves, plus `1-day` IID reference).",
        "",
        "## 1. Control Anchor Verification (`seed=123`)",
        "",
        "| Fee Tier | Net Return | MaxDD | Calmar | Sharpe | PF | Trades | Peak Gross Lev | Worst / Best Day |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for label, _ in tiers:
        a = anchors[label]
        lines.append(
            f"| **{label}** | **{a['net_pct']:+.1f}%** | **{a['max_dd']:.2f}%** | **{a['calmar']:+.2f}** | "
            f"{a['sharpe']:+.2f} | {a['pf']:.2f} | {a['n']} | {a['max_gross_lev_pct']:.0f}% | "
            f"{a['worst_day_pct']:+.2f}% / {a['best_day_pct']:+.2f}% |"
        )

    lines += [
        "",
        "## 2. 2,000-Trial Moving Block Bootstrap Percentiles (`5d` & `10d` Blocks)",
        "",
        "| Fee Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25% Kill-Switch) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for label, _ in tiers:
        for bsz in (5, 10, 1):
            b = boot_results[label][f"B{bsz}"]
            tag = f"{label.split(' ')[0]} {bsz}-day" + (" (IID)" if bsz == 1 else " Block")
            lines.append(
                f"| **{tag}** | **{b['prob_profit_pct']:.1f}%** | {b['net_p05']:+.1f}% | {b['net_p50']:+.1f}% | {b['net_p95']:+.1f}% | "
                f"{b['dd_p50']:.1f}% | {b['dd_p95']:.1f}% | {b['dd_p99']:.1f}% | **{b['prob_dd_gt_25_pct']:.2f}%** |"
            )

    if v9_ref:
        v9_s5 = v9_ref["bootstrap"]["STRESS (70b / 50b #59)"]["B5"]
        v9_s10 = v9_ref["bootstrap"]["STRESS (70b / 50b #59)"]["B10"]
        v9_b5 = v9_ref["bootstrap"]["BRUTAL (120b / 120b #59)"]["B5"]
        v10_s5 = boot_results["STRESS (45b M / 70b T / 50b Lim)"]["B5"]
        v10_s10 = boot_results["STRESS (45b M / 70b T / 50b Lim)"]["B10"]
        v10_b5 = boot_results["BRUTAL (85b M / 120b T / 120b Lim)"]["B5"]
        lines += [
            "",
            "## 3. Tail-Risk Evolution: Locked `v9-UNIFIED-C3M2` vs. `v10-A`",
            "",
            "| Scenario | Metric | `v9-UNIFIED-C3M2` | `v10-A` | Delta |",
            "| :--- | :--- | :---: | :---: | :---: |",
            f"| STRESS `5d` Block | P(Net > 0%) / p05 Net% | {v9_s5['prob_profit_pct']:.1f}% / {v9_s5['net_p05']:+.1f}% | **{v10_s5['prob_profit_pct']:.1f}% / {v10_s5['net_p05']:+.1f}%** | {v10_s5['net_p05']-v9_s5['net_p05']:+.1f}% p05 |",
            f"| STRESS `5d` Block | p50 Net% / p95 Net% | {v9_s5['net_p50']:+.1f}% / {v9_s5['net_p95']:+.1f}% | **{v10_s5['net_p50']:+.1f}% / {v10_s5['net_p95']:+.1f}%** | {v10_s5['net_p50']-v9_s5['net_p50']:+.1f}% p50 |",
            f"| STRESS `5d` Block | p95 / p99 MaxDD | {v9_s5['dd_p95']:.1f}% / {v9_s5['dd_p99']:.1f}% | **{v10_s5['dd_p95']:.1f}% / {v10_s5['dd_p99']:.1f}%** | {v10_s5['dd_p99']-v9_s5['dd_p99']:+.1f}% p99 DD |",
            f"| STRESS `5d` Block | P(DD > 25% Kill-Switch) | {v9_s5['prob_dd_gt_25_pct']:.2f}% | **{v10_s5['prob_dd_gt_25_pct']:.2f}%** | {v10_s5['prob_dd_gt_25_pct']-v9_s5['prob_dd_gt_25_pct']:+.2f}% |",
            f"| STRESS `10d` Block | p95 / p99 MaxDD | {v9_s10['dd_p95']:.1f}% / {v9_s10['dd_p99']:.1f}% | **{v10_s10['dd_p95']:.1f}% / {v10_s10['dd_p99']:.1f}%** | {v10_s10['dd_p99']-v9_s10['dd_p99']:+.1f}% p99 DD |",
            f"| STRESS `10d` Block | P(DD > 25% Kill-Switch) | {v9_s10['prob_dd_gt_25_pct']:.2f}% | **{v10_s10['prob_dd_gt_25_pct']:.2f}%** | {v10_s10['prob_dd_gt_25_pct']-v9_s10['prob_dd_gt_25_pct']:+.2f}% |",
            f"| BRUTAL `5d` Block | P(Net > 0%) / p05 Net% | {v9_b5['prob_profit_pct']:.1f}% / {v9_b5['net_p05']:+.1f}% | **{v10_b5['prob_profit_pct']:.1f}% / {v10_b5['net_p05']:+.1f}%** | {v10_b5['net_p05']-v9_b5['net_p05']:+.1f}% p05 |",
            f"| BRUTAL `5d` Block | p95 / p99 MaxDD | {v9_b5['dd_p95']:.1f}% / {v9_b5['dd_p99']:.1f}% | **{v10_b5['dd_p95']:.1f}% / {v10_b5['dd_p99']:.1f}%** | {v10_b5['dd_p99']-v9_b5['dd_p99']:+.1f}% p99 DD |",
        ]

    s5 = boot_results["STRESS (45b M / 70b T / 50b Lim)"]["B5"]
    s10 = boot_results["STRESS (45b M / 70b T / 50b Lim)"]["B10"]
    b5 = boot_results["BRUTAL (85b M / 120b T / 120b Lim)"]["B5"]
    lines += [
        "",
        "## 4. Kill-Switch Calibration Verdict",
        "",
        f"- **`v10-A`** achieves **`{s5['prob_profit_pct']:.1f}%` (`5d`) / `{s10['prob_profit_pct']:.1f}%` (`10d`)** Probability of Profit under `STRESS`, with 5th-percentile worst-case 15-month return of **`{s5['net_p05']:+.1f}%` (`5d`) / `{s10['net_p05']:+.1f}%` (`10d`)**.",
        f"- Under `STRESS`, the 99th-percentile MaxDD is **`{s5['dd_p99']:.1f}%` (`5d`) / `{s10['dd_p99']:.1f}%` (`10d`)**, and the probability of ever breaching the hard **`25.0%` drawdown kill-switch** is **`{s5['prob_dd_gt_25_pct']:.2f}%` (`5d`) / `{s10['prob_dd_gt_25_pct']:.2f}%` (`10d`)**.",
        f"- Under `BRUTAL` fees (`85b` Maker / `120b` Taker / `120b` Lim), Probability of Profit holds at **`{b5['prob_profit_pct']:.1f}%`** (`p05 Net = {b5['net_p05']:+.1f}%`, `p99 DD = {b5['dd_p99']:.1f}%`).",
    ]

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
