#!/usr/bin/env python3
"""
RED-TEAM PART 13: Adversarial Torture Test on `S4` (`EXTREME_FR_BLEED_S`) + `v10` Combined Stack

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Part A — `S4` Standalone Adversarial Torture Suite (15 unseen OOS months, `2025-10` to `2026-12`):
  - Baseline `S4` (`fr >= +15b`, `ret24 >= +15%`, `c[k] < c[k-3]`, `+0.25*ATR14` passive limit)
  - Concentration kills: Drop Top-1 Month, Drop Top-1 Coin, Drop Top-3 Coins
  - Execution kills: +1 Bar (15m) Delay (`50b` / `120b`), Pure Market Taker (`70b` / `120b`)
  - Parameter plateau: `fr >= +12b / +18b`, `ret24 >= +12% / +20%`, `lim = +0.15 / +0.35 * ATR`

Part B — Full Combined Champion Stack (`seed=123` + 20-Seed MC `100..119`):
  - B0: Locked `v9-UNIFIED-C3M2` Taker Control
  - B1: `v9-UNIFIED-C3M2 + EX1-STRICT-5B`
  - B2: `v9-UNIFIED-C3M2 + S4 (1.0x)`
  - B3: `v10-A`: `v9-UNIFIED-C3M2 + EX1-STRICT-5B + S4 (1.0x)`
  - B4: `v10-B`: `v9-UNIFIED-C3M2 + EX1-STRICT-5B + S4 (1.5x)`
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
OUT_JSON = os.path.join(OUT_DIR, "s4_torture_and_v10_results.json")
OUT_MD = os.path.join(OUT_DIR, "S4_TORTURE_AND_V10_STACK_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p9b = SourceFileLoader("p9b", os.path.join(OUT_DIR, "redteam_ex1_strict.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS

FEE_SCHED = p9.FEE_SCHED


def scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.25, delay_bars=0, market_entry=False):
    """Strictly causal S4 scan over preloaded 15m symbol cache."""
    trades = []
    for sym, data in sym_cache.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = data
        n = len(ts)
        idx_arr = np.flatnonzero(
            (ts >= OOS_START_MS) & (ts <= OOS_END_MS)
            & (qv24 >= 10_000_000.0)
            & (atr14 > 0)
            & (fr_bps >= fr_min)
            & (ret24 >= ret24_min)
            & (c < prev_3_c)
        )
        last_ts = -10**18
        for k in idx_arr:
            tk = int(ts[k])
            if tk - last_ts < 24 * HOUR_MS:
                continue
            k_eff = int(k) + delay_bars
            if k_eff + 1 >= n:
                continue
            if market_entry:
                sim = p6.sim_market_stagnation(rows, fts, fpref, k_eff + 1, False, 0.10, 0.20, 48, 3.0)
                if sim is None:
                    continue
                r40, eb, reason = sim
                fill_ts = int(rows[k_eff + 1][0])
                r0 = r40 + 0.40
            else:
                lim_px = float(c[k_eff] + lim_atr * atr14[k_eff])
                sim = p11.sim_limit_15m_0b(rows, fts, fpref, k_eff, False, lim_px, ttl_bars=16, sl=0.10, tp=0.20, max_h=48, stag_thresh_pct=3.0)
                if sim is None:
                    continue
                fill_ts, r0, eb, reason = sim
            last_ts = tk
            ym = datetime.fromtimestamp(fill_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            trades.append({
                "sym": sym, "ts": fill_ts, "ym": ym, "side": "SHORT",
                "raw_ret_0b": r0, "exit_ts": fill_ts + eb * M15_MS, "reason": reason,
            })
    return trades


def eval_s4_standalone(trades, grid, fee_bps, drop_top_m=0, drop_top_c=0, seed=123):
    trs = list(trades)
    if drop_top_m > 0 and trs:
        mp = {}
        for t in trs:
            mp[t["ym"]] = mp.get(t["ym"], 0.0) + (t["raw_ret_0b"] - fee_bps / 100.0)
        bad_m = {k for k, _ in sorted(mp.items(), key=lambda x: x[1], reverse=True)[:drop_top_m]}
        trs = [t for t in trs if t["ym"] not in bad_m]
    if drop_top_c > 0 and trs:
        cp = {}
        for t in trs:
            cp[t["sym"]] = cp.get(t["sym"], 0.0) + (t["raw_ret_0b"] - fee_bps / 100.0)
        bad_c = {k for k, _ in sorted(cp.items(), key=lambda x: x[1], reverse=True)[:drop_top_c]}
        trs = [t for t in trs if t["sym"] not in bad_c]
    _, res, _ = p11.eval_standalone(trs, grid, fee_bps, fee_bps, fee_bps, seed=seed)
    return {k: v for k, v in res.items() if k != "daily_ret"}


def run_v10_stack(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4,
    regime: str,
    use_ex1_strict5: bool,
    s4_mult: float,
    grid: np.ndarray,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    """Unified 10-slot portfolio simulator combining v9-UNIFIED-C3M2 + optional EX1-STRICT-5B + optional S4."""
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    # S4 uses passive maker limit -> same fee schedule as #59 INV8H (25b REAL / 50b STRESS / 120b BRUTAL)
    f_s4_pct = fees["inv59"] / 100.0

    df_s = df_pool[np.isfinite(df_pool["ret_stag0"])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        base_mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov

        if not use_ex1_strict5:
            r0 = float(row.ret_stag0) + 0.40
            net_ret = max(-100.0, r0 - f_taker_pct)
            eb = max(1, int(row.eb_stag0))
        else:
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
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H",
        })

    if s4_mult > 0.0 and trades_s4:
        for tr in trades_s4:
            if drop_months and tr["ym"] in drop_months:
                continue
            if drop_coins and tr["sym"] in drop_coins:
                continue
            events.append({
                "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "ym": tr["ym"],
                "mult": s4_mult, "exit_ts": int(tr["exit_ts"]),
                "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct),
                "bucket": "EUPHORIA_S4",
            })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, exec_rets = [], [], [], [], []
    m_pnl, c_pnl = {}, {}
    buckets = {"FLUSH_L": [], "SQ_BLEED": [], "INV8H": [], "EUPHORIA_S4": []}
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
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "max_gross_lev_pct": round(max_gross_lev * 100.0, 1),
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 13: S4 ADVERSARIAL TORTURE TEST + v10 COMBINED STACK ===")

    # 1. Preload 15m symbol cache once for fast S4 torture suite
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

    grid = p4.build_daily_grid(OOS_START_MS, OOS_END_MS)

    # Part A: S4 Standalone Adversarial Torture Suite
    tr_s4_base  = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.25, delay_bars=0, market_entry=False)
    tr_s4_d1    = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.25, delay_bars=1, market_entry=False)
    tr_s4_mkt   = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.25, delay_bars=0, market_entry=True)
    tr_s4_fr12  = scan_s4_variant(sym_cache, fr_min=12.0, ret24_min=15.0, lim_atr=0.25)
    tr_s4_fr18  = scan_s4_variant(sym_cache, fr_min=18.0, ret24_min=15.0, lim_atr=0.25)
    tr_s4_r12   = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=12.0, lim_atr=0.25)
    tr_s4_r20   = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=20.0, lim_atr=0.25)
    tr_s4_l15   = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.15)
    tr_s4_l35   = scan_s4_variant(sym_cache, fr_min=15.0, ret24_min=15.0, lim_atr=0.35)

    torture_rows = [
        ("S4 Baseline (STRESS 50b)",              eval_s4_standalone(tr_s4_base, grid, 50.0)),
        ("S4 Baseline (BRUTAL 120b)",             eval_s4_standalone(tr_s4_base, grid, 120.0)),
        ("Kill: Drop Top-1 Month (50b)",          eval_s4_standalone(tr_s4_base, grid, 50.0, drop_top_m=1)),
        ("Kill: Drop Top-1 Coin (50b)",           eval_s4_standalone(tr_s4_base, grid, 50.0, drop_top_c=1)),
        ("Kill: Drop Top-3 Coins (50b)",          eval_s4_standalone(tr_s4_base, grid, 50.0, drop_top_c=3)),
        ("Kill: +1 Bar (15m) Delay (50b)",        eval_s4_standalone(tr_s4_d1,   grid, 50.0)),
        ("Kill: +1 Bar Delay + BRUTAL (120b)",    eval_s4_standalone(tr_s4_d1,   grid, 120.0)),
        ("Kill: Pure Market Taker (STRESS 70b)",  eval_s4_standalone(tr_s4_mkt,  grid, 70.0)),
        ("Kill: Pure Market Taker (BRUTAL 120b)", eval_s4_standalone(tr_s4_mkt,  grid, 120.0)),
        ("Plateau: fr >= +12 bps (50b)",          eval_s4_standalone(tr_s4_fr12, grid, 50.0)),
        ("Plateau: fr >= +18 bps (50b)",          eval_s4_standalone(tr_s4_fr18, grid, 50.0)),
        ("Plateau: ret24 >= +12% (50b)",          eval_s4_standalone(tr_s4_r12,  grid, 50.0)),
        ("Plateau: ret24 >= +20% (50b)",          eval_s4_standalone(tr_s4_r20,  grid, 50.0)),
        ("Plateau: lim +0.15*ATR (50b)",          eval_s4_standalone(tr_s4_l15,  grid, 50.0)),
        ("Plateau: lim +0.35*ATR (50b)",          eval_s4_standalone(tr_s4_l35,  grid, 50.0)),
    ]

    print("\n=== PART A: S4 (`EXTREME_FR_BLEED_S`) STANDALONE ADVERSARIAL TORTURE SUITE ===")
    print(f"{'Torture Scenario':40s} | {'N':3s} | {'WR%':5s} | {'PF':5s} | {'BE_bps':7s} | {'Net%':7s} | {'MaxDD':6s} | {'Calm':5s}")
    print("-" * 92)
    for label, r in torture_rows:
        print(f"{label:40s} | {r['n']:3d} | {r['wr']:4.1f}% | {r['pf']:5.2f} | {r['be_bps']:+6.1f}b | {r['net_pct']:+6.1f}% | {r['max_dd']:5.2f}% | {r['calmar']:+5.2f}")

    # Part B: Reconstruct v9-UNIFIED-C3M2 + EX1-STRICT-5B + S4 stack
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

    # Compute EX1-STRICT-5B for df_c3m2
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

    grid_v9 = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))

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

    stacks = [
        ("B0: v9-UNIFIED-C3M2 Control",               False, 0.0),
        ("B1: v9 + EX1-STRICT-5B",                    True,  0.0),
        ("B2: v9 + S4 (1.0x)",                        False, 1.0),
        ("B3: v10-A (v9 + EX1-STRICT-5B + S4 1.0x)",  True,  1.0),
        ("B4: v10-B (v9 + EX1-STRICT-5B + S4 1.5x)",  True,  1.5),
    ]

    stack_res = []
    b0_mc_str = b0_mc_calm = b0_mc_120 = None
    b1_mc_str = b1_mc_calm = b1_mc_120 = None

    for name, use_ex1, s4m in stacks:
        rr = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "REAL",   use_ex1, s4m, grid_v9, seed=123)
        rs = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "STRESS", use_ex1, s4m, grid_v9, seed=123)
        rb = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "BRUTAL", use_ex1, s4m, grid_v9, seed=123)
        n1 = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "STRESS", use_ex1, s4m, grid_v9, drop_months=[rs["top_months"][0][0]], seed=123)
        n3 = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "STRESS", use_ex1, s4m, grid_v9, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123)

        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "STRESS", use_ex1, s4m, grid_v9, seed=sd)
            b_i = run_v10_stack(df_c3m2, tr_59_0, tr_s4_base, "BRUTAL", use_ex1, s4m, grid_v9, seed=sd)
            mc_str.append(s_i["net_pct"]); mc_dd.append(s_i["max_dd"]); mc_calm.append(s_i["calmar"]); mc_120.append(b_i["net_pct"])

        if b0_mc_str is None:
            b0_mc_str, b0_mc_calm, b0_mc_120 = mc_str, mc_calm, mc_120
            w0 = None
        else:
            w0 = (
                sum(1 for a, b in zip(mc_str, b0_mc_str) if a > b),
                sum(1 for a, b in zip(mc_calm, b0_mc_calm) if a > b),
                sum(1 for a, b in zip(mc_120, b0_mc_120) if a > b),
            )
        if name.startswith("B1:"):
            b1_mc_str, b1_mc_calm, b1_mc_120 = mc_str, mc_calm, mc_120
            w1 = None
        elif b1_mc_str is not None:
            w1 = (
                sum(1 for a, b in zip(mc_str, b1_mc_str) if a > b),
                sum(1 for a, b in zip(mc_calm, b1_mc_calm) if a > b),
                sum(1 for a, b in zip(mc_120, b1_mc_120) if a > b),
            )
        else:
            w1 = None

        stack_res.append({
            "name": name, "REAL": rr, "STRESS": rs, "BRUTAL": rb, "No1M": n1, "No3C": n3,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_med_max": [round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_med": round(float(np.median(mc_calm)), 2),
                "b120_med": round(float(np.median(mc_120)), 1),
                "vs_b0": w0, "vs_b1": w1,
            },
        })

    print("\n=== PART B: COMBINED v10 CHAMPION STACK (`seed=123`) ===")
    print(f"{'Stack':42s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'BRUT':7s} | {'No1M':7s} | {'No3C':7s} | {'Lev':4s}")
    print("-" * 128)
    for r in stack_res:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        print(f"{r['name']:42s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {n1['net_pct']:+6.1f}% | {n3['net_pct']:+6.1f}% | {rs['max_gross_lev_pct']:3.0f}%")

    print("\n=== PART B: 20-SEED MONTE CARLO (`seeds 100..119`) ===")
    print(f"{'Stack':42s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm':6s} | {'BRUT':7s} | {'vs B0':14s} | {'vs B1':14s}")
    print("-" * 136)
    for r in stack_res:
        m = r["MC20"]
        v0 = "BASE" if m["vs_b0"] is None else f"{m['vs_b0'][0]}/{m['vs_b0'][1]}/{m['vs_b0'][2]}"
        v1 = "-" if m["vs_b1"] is None else f"{m['vs_b1'][0]}/{m['vs_b1'][1]}/{m['vs_b1'][2]}"
        print(f"{r['name']:42s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_med_max'][0]:5.2f}% [{m['dd_med_max'][1]:5.2f}] | {m['calm_med']:+6.2f} | {m['b120_med']:+6.1f}% | {v0:14s} | {v1:14s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"torture_s4": [{"label": k, **v} for k, v in torture_rows], "stacks": stack_res}, f, indent=2)

    lines = [
        "# Red-Team Part 13: `S4` Adversarial Torture Test & `v10` Combined Champion Stack",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  ",
        "**Objective:** Verify whether `S4` (`EXTREME_FR_BLEED_S`: `frBps >= +15`, `ret24h >= +15%`, `c[k] < c[k-3]`, `+0.25*ATR14` passive limit) survives concentration kills, `+1` bar delay, market-taker fallback, and parameter perturbations—then measure the combined **`v10` stack (`v9-UNIFIED-C3M2 + EX1-STRICT-5B + S4`)** across 20 seeds.",
        "",
        "## 1. Part A: `S4` Standalone Adversarial Torture Suite",
        "",
        "| Torture Scenario | N | WR% | PF | Breakeven | Net% | MaxDD | Calmar |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for label, r in torture_rows:
        lines.append(
            f"| {label} | {r['n']} | {r['wr']:.1f}% | {r['pf']:.2f} | {r['be_bps']:+.1f}b | {r['net_pct']:+.1f}% | {r['max_dd']:.2f}% | {r['calmar']:+.2f} |"
        )

    lines += [
        "",
        "## 2. Part B: Combined `v10` Champion Stack (`seed=123`)",
        "",
        "| Stack | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Drop Top-1M | Drop Top-3C | Peak Lev |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in stack_res:
        rr, rs, rb, n1, n3 = r["REAL"], r["STRESS"], r["BRUTAL"], r["No1M"], r["No3C"]
        lines.append(
            f"| {r['name']} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {n1['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | {rs['max_gross_lev_pct']:.0f}% |"
        )

    lines += [
        "",
        "## 3. Part B: 20-Seed Monte Carlo Stability (`seeds 100..119`)",
        "",
        "| Stack | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Wins vs B0 (STR/Calm/BRUT) | Wins vs B1 (STR/Calm/BRUT) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in stack_res:
        m = r["MC20"]
        v0 = "BASE" if m["vs_b0"] is None else f"{m['vs_b0'][0]}/20 / {m['vs_b0'][1]}/20 / {m['vs_b0'][2]}/20"
        v1 = "—" if m["vs_b1"] is None else f"{m['vs_b1'][0]}/20 / {m['vs_b1'][1]}/20 / {m['vs_b1'][2]}/20"
        lines.append(
            f"| {r['name']} | {m['str_min_med_max'][1]:+.1f}% [{m['str_min_med_max'][0]:+.1f}% .. {m['str_min_med_max'][2]:+.1f}%] | "
            f"{m['dd_med_max'][0]:.2f}% [{m['dd_med_max'][1]:.2f}%] | {m['calm_med']:+.2f} | {m['b120_med']:+.1f}% | **{v0}** | **{v1}** |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
