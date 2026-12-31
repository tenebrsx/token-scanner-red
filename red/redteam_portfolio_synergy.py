#!/usr/bin/env python3
"""
RED-TEAM PART 4: Unified Multi-Strategy Portfolio Synergy (H2b+F3 + #59) & #59 Throughput/Symmetry Check

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Sections:
  0. Standalone Control Anchors:
     - P0-A: H2b + F3 Standalone (must match +98.7% REAL / +75.4% STRESS, 14.3% MaxDD, +4.17 Calmar, +42.5% 120b)
     - P0-B: #59 INV_8H_LIM_0.5ATR Standalone (must match 45 fills, +17.9% REAL 25b / +16.6% STRESS 50b, PF 2.17 at 120b)
  1. Unified Multi-Strategy Portfolio (H2b+F3 + #59):
     - Daily return correlation matrix on aligned 15-month OOS calendar
     - P1: Independent 70/30 Sub-Accounts (70% H2b+F3 + 30% #59, zero slot collision)
     - P2: Shared 10-Slot Unified Capital Pool (both engines drawing from same 10-slot equity pool + contention audit)
  2. #59 Throughput & Symmetry Check (strict causal limit rules, 25b REAL / 50b STRESS / 100b maker-BRUTAL / 120b / D1+120b):
     - I1: Shallower Pullback (-0.25*ATR vs -0.50*ATR) on STRONG_SHORT -> LONG
     - I2: Symmetric STRONG_LONG -> SHORT (+0.50*ATR bounce fade, 8h max hold), both standalone & combined with P0-B
"""

import os
import sys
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
OUT_JSON = os.path.join(OUT_DIR, "portfolio_synergy_results.json")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
load_1m_for_59 = p1.load_1m_for_59
load_funding = p1.load_funding
fsum = p1.fsum
M15_MS = p1.M15_MS
M1_MS = p1.M1_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS


def build_daily_grid(t_min: int, t_max: int) -> np.ndarray:
    """Uniform daily timestamp grid across OOS window for exact aligned correlation."""
    n_days = int((t_max - t_min) // DAY_MS) + 2
    return np.array([t_min + (i + 1) * DAY_MS for i in range(n_days)], dtype=np.int64)


def sim_59_candidates(cands, bars_by_sym, fund_by_sym, is_long: bool, lim_atr: float = 0.50, delay_15m: bool = False, sl_slip: float = 0.02):
    """
    Strictly causal 1m limit-order simulation for #59 candidates (STRONG_SHORT->LONG or STRONG_LONG->SHORT).
    - Limit rests starting at `eTs` (+15m if delay_15m), never on signal bar `sigTs`.
    - Expires after 4h (240 1m bars = 16 15m bars).
    - On fill bar, checks SL strictly after fill (using `ref_o = target` on fill bar).
    - Returns list of filled trade dicts (base 0 bps fee so caller applies exact 25/50/100/120 bps) + adverse selection stats.
    """
    filled_trades = []
    filled_mkt_rets = []
    missed_mkt_rets = []
    valid_total = 0

    for c in cands:
        bars = bars_by_sym.get(c["sym"], [])
        if not bars:
            continue
        fts, fpref = fund_by_sym[c["sym"]]
        start_ts = int(c["eTs"]) + (M15_MS if delay_15m else 0)
        s_idx = next((i for i, r in enumerate(bars) if int(r[0]) >= start_ts), -1)
        if s_idx < 0:
            continue
        valid_total += 1
        open0 = float(bars[s_idx][1])
        if not (open0 > 0):
            continue

        # Also compute hypothetical 8h market return from open0 (for adverse-selection audit)
        def sim_8h_from(idx_entry: int, entry_px: float):
            e_ts = int(bars[idx_entry][0])
            sl_d = float(c["rawSl"])
            tp2_d = float(c["tp2D"])
            stop_px = entry_px * (1.0 - sl_d) if is_long else entry_px * (1.0 + sl_d)
            tp2_px = entry_px * (1.0 + tp2_d) if is_long else entry_px * (1.0 - tp2_d)
            end_ms = e_ts + 8 * HOUR_MS
            last_b = bars[idx_entry]
            for i in range(idx_entry, len(bars)):
                b = bars[i]
                bt = int(b[0])
                if bt >= end_ms:
                    break
                last_b = b
                o, h, l = float(b[1]), float(b[2]), float(b[3])
                if (l <= stop_px) if is_long else (h >= stop_px):
                    fa = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt) * 100.0
                    ref_o = stop_px if i == idx_entry else o
                    xp = (min(stop_px, ref_o) * (1.0 - sl_slip)) if is_long else (max(stop_px, ref_o) * (1.0 + sl_slip))
                    raw_r = max(-100.0, (((xp - entry_px) if is_long else (entry_px - xp)) / entry_px) * 100.0 + fa)
                    return raw_r, bt + M1_MS, "SL"
                if tp2_d > 0 and ((h >= tp2_px) if is_long else (l <= tp2_px)):
                    fa = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt) * 100.0
                    return tp2_d * 100.0 + fa, bt + M1_MS, "TP"
            bt = int(last_b[0])
            fa = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt + M1_MS) * 100.0
            cl = float(last_b[4])
            raw_r = max(-100.0, (((cl - entry_px) if is_long else (entry_px - cl)) / entry_px) * 100.0 + fa)
            return raw_r, bt + M1_MS, "TIME"

        mkt_r, _, _ = sim_8h_from(s_idx, open0)

        pb = min(0.08, float(c["atrFrac"]) * lim_atr)
        target = open0 * (1.0 - pb) if is_long else open0 * (1.0 + pb)
        wait_end = start_ts + 4 * HOUR_MS
        f_idx = -1
        for i in range(s_idx, len(bars)):
            if int(bars[i][0]) >= wait_end:
                break
            if (float(bars[i][3]) <= target) if is_long else (float(bars[i][2]) >= target):
                f_idx = i
                break
        if f_idx < 0:
            missed_mkt_rets.append(mkt_r - 0.40)  # 40b taker ref
            continue

        filled_mkt_rets.append(mkt_r - 0.40)
        raw_r, exit_ts, reason = sim_8h_from(f_idx, target)
        e_ts = int(bars[f_idx][0])
        ym = datetime.fromtimestamp(e_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
        filled_trades.append({
            "sym": c["sym"],
            "ym": ym,
            "ts": e_ts,
            "exit_ts": exit_ts,
            "raw_ret_0b": raw_r,
            "side": "LONG" if is_long else "SHORT",
            "bucket": "INV8H_L" if is_long else "INV8H_S",
            "reason": reason,
        })

    adv = {
        "valid_signals": valid_total,
        "filled_n": len(filled_trades),
        "fill_rate_pct": round(100.0 * len(filled_trades) / max(1, valid_total), 1),
        "filled_mkt_40b_avg": round(float(np.mean(filled_mkt_rets)), 2) if filled_mkt_rets else 0.0,
        "filled_lim_25b_avg": round(float(np.mean([t["raw_ret_0b"] - 0.25 for t in filled_trades])), 2) if filled_trades else 0.0,
        "missed_mkt_40b_avg": round(float(np.mean(missed_mkt_rets)), 2) if missed_mkt_rets else 0.0,
    }
    return filled_trades, adv


def eval_59_standalone(trades, fee_bps: float, grid: np.ndarray, drop_months=None, drop_coins=None):
    trs = [t for t in trades if (not drop_months or t["ym"] not in drop_months) and (not drop_coins or t["sym"] not in drop_coins)]
    trs.sort(key=lambda x: x["ts"])
    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    m_pnl, c_pnl = {}, {}
    nets = []
    # Track daily equity on aligned grid
    daily_eq = np.empty(len(grid), dtype=np.float64)
    # Close trades chronologically at exit_ts for exact daily curve
    events = []
    cur_eq = 1000.0
    for tr in trs:
        net = max(-100.0, tr["raw_ret_0b"] - (fee_bps / 100.0))
        pnl = cur_eq * 0.10 * (net / 100.0)
        cur_eq += pnl
        if cur_eq > peak:
            peak = cur_eq
        max_dd = max(max_dd, ((peak - cur_eq) / peak) * 100.0)
        m_pnl[tr["ym"]] = m_pnl.get(tr["ym"], 0.0) + pnl
        c_pnl[tr["sym"]] = c_pnl.get(tr["sym"], 0.0) + pnl
        nets.append(net)
        events.append((tr["exit_ts"], pnl))

    events.sort(key=lambda x: x[0])
    ev_i = 0
    g_eq = 1000.0
    for gi, gts in enumerate(grid):
        while ev_i < len(events) and events[ev_i][0] <= gts:
            g_eq += events[ev_i][1]
            ev_i += 1
        daily_eq[gi] = g_eq

    arr = np.array(nets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((cur_eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((cur_eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if cur_eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(daily_eq) / np.maximum(1.0, daily_eq[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "avg": round(float(arr.mean()), 2) if len(arr) else 0.0,
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
        "daily_eq": daily_eq,
    }


def run_h2b_f3_standalone(df_h2b: pd.DataFrame, fee_bps: float, ret_col: str, eb_col: str, grid: np.ndarray, drop_months=None, drop_coins=None, seed: int = 123):
    rng = np.random.default_rng(seed)
    df_s = df_h2b[np.isfinite(df_h2b[ret_col])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    fee_delta_pct = (fee_bps - 40.0) / 100.0
    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, exec_rets = [], [], [], []
    m_pnl, c_pnl = {}, {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0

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
                if eq > peak:
                    peak = eq
                max_dd = max(max_dd, ((peak - eq) / peak) * 100.0)
                exec_rets.append(p["ret"])
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while gi < len(grid) and grid[gi] <= ts:
            advance_to(int(grid[gi]))
            daily_eq[gi] = eq
            gi += 1
        advance_to(ts)
        if len(active) >= 10 or any(p["sym"] == row.sym for p in active):
            continue
        if row.side == "LONG":
            recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
            if len(recent_l) >= 2:
                continue
            mult = float(row.mult_f3)
        else:
            recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
            if len(recent_s) >= 2:
                continue
            mult = 1.5
        notional = (eq / 10.0) * mult
        if notional <= 10.0:
            continue
        ret = max(-100.0, float(getattr(row, ret_col)) - fee_delta_pct)
        eb = max(1, int(getattr(row, eb_col)))
        active.append({"sym": row.sym, "exit_ts": ts + eb * M15_MS, "notional": notional, "ret": ret, "ym": row.ym})
        if row.side == "LONG":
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
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
        "daily_eq": daily_eq,
    }


def eval_p1_independent(res_a, res_b, grid: np.ndarray, w_a: float = 0.70, w_b: float = 0.30):
    """Exact 70/30 independent sub-account equity curve (zero slot collision)."""
    eq_curve = w_a * res_a["daily_eq"] + w_b * res_b["daily_eq"]
    eq_end = float(eq_curve[-1])
    peak = np.maximum.accumulate(eq_curve)
    dd_arr = ((peak - eq_curve) / np.maximum(1.0, peak)) * 100.0
    max_dd = float(dd_arr.max())
    net_pct = ((eq_end - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0
    cagr = (((eq_end / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq_end > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    dr = np.diff(eq_curve) / np.maximum(1.0, eq_curve[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    return {
        "n": res_a["n"] + res_b["n"],
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
    }


def run_p2_shared_pool(df_h2b: pd.DataFrame, trades_59, fee_58: float, fee_59: float, ret_col: str, eb_col: str, grid: np.ndarray, drop_months=None, drop_coins=None, seed: int = 123):
    """
    P2: Shared 10-slot unified capital pool ($1000 equity) combining H2b+F3 and #59.
    - Tracks exact slot contention: #59 blocked by 10-slot cap or symbol overlap vs H2b+F3 blocked by #59 slot occupancy.
    """
    rng = np.random.default_rng(seed)
    df_s = df_h2b[np.isfinite(df_h2b[ret_col])].copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]

    fee_delta_58 = (fee_58 - 40.0) / 100.0
    events = []
    for row in df_s.itertuples():
        prio = 0 if (row.side == "LONG" and row.is_btc_flush == 1) else 1
        mult = float(row.mult_f3) if row.side == "LONG" else 1.5
        eb = max(1, int(getattr(row, eb_col)))
        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": row.side, "ym": row.ym,
            "mult": mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": max(-100.0, float(getattr(row, ret_col)) - fee_delta_58),
        })

    for tr in trades_59:
        if drop_months and tr["ym"] in drop_months:
            continue
        if drop_coins and tr["sym"] in drop_coins:
            continue
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "ym": tr["ym"],
            "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - (fee_59 / 100.0)),
        })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, exec_rets = [], [], [], []
    m_pnl, c_pnl = {}, {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gi = 0
    stats_src = {"H2B_F3": 0, "SLOT59": 0}
    contention = {"slot59_blocked_slots": 0, "slot59_blocked_sym": 0, "h2b_blocked_by_59_slots": 0, "h2b_blocked_by_59_sym": 0}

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

        n_59_open = sum(1 for p in active if p["src"] == "SLOT59")
        same_sym_src = [p["src"] for p in active if p["sym"] == ev["sym"]]

        if ev["src"] == "SLOT59":
            if same_sym_src:
                contention["slot59_blocked_sym"] += 1
                continue
            if len(active) >= 10:
                contention["slot59_blocked_slots"] += 1
                continue
        else:
            if same_sym_src:
                if "SLOT59" in same_sym_src:
                    contention["h2b_blocked_by_59_sym"] += 1
                continue
            if len(active) >= 10:
                if n_59_open > 0:
                    contention["h2b_blocked_by_59_slots"] += 1
                continue
            if ev["side"] == "LONG":
                recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
                if len(recent_l) >= 2:
                    continue
            else:
                recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
                if len(recent_s) >= 2:
                    continue

        notional = (eq / 10.0) * ev["mult"]
        if notional <= 10.0:
            continue
        active.append({"sym": ev["sym"], "src": ev["src"], "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"]})
        stats_src[ev["src"]] += 1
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
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "n": len(arr), "n_h2b_f3": stats_src["H2B_F3"], "n_59": stats_src["SLOT59"],
        "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
        "contention": contention,
        "daily_eq": daily_eq,
    }


def main():
    t0 = time.time()
    df = pd.read_csv(ENRICHED_CSV)
    df_h2b = df[(df["side"] == "LONG") | ((df["side"] == "SQ_BLEED") & (df["prev3_ret_pct"] > 0.0))].copy().reset_index(drop=True)
    df_h2b["mult_f3"] = np.where((df_h2b["btc4h"] < -5.0) | (df_h2b["btc24"] < -8.0), 1.25, 0.75)

    # Aligned daily grid spanning H2b+F3 OOS range
    grid = build_daily_grid(int(df_h2b["ts"].min()), int(df_h2b["ts"].max()))

    # Load all #59 candidates (both ss and sl) in OOS window and their 1m bars + funding
    raw59 = json.load(open(CAND_59_PATH))
    ss_oos = [c for c in raw59["ss"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    sl_oos = [c for c in raw59["sl"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]

    all_cands = ss_oos + sl_oos
    yms_by_sym = {}
    for c in all_cands:
        t_c = int(c["eTs"])
        s = yms_by_sym.setdefault(c["sym"], set())
        s.add(datetime.fromtimestamp(t_c / 1000, tz=timezone.utc).strftime("%Y-%m"))
        s.add(datetime.fromtimestamp((t_c + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))

    bars_by_sym = {sym: load_1m_for_59(sym, yms) for sym, yms in yms_by_sym.items()}
    fund_by_sym = {sym: load_funding(sym) for sym in yms_by_sym}
    print(f"Loaded 1m bars & funding for {len(bars_by_sym)} #59 symbols (SS={len(ss_oos)}, SL={len(sl_oos)}) in {time.time()-t0:.1f}s")

    # Simulate #59 variants (normal and +15m delay)
    tr_p0b_0, adv_p0b = sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=False)
    tr_p0b_1, _ = sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.50, delay_15m=True)

    tr_i1_0, adv_i1 = sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.25, delay_15m=False)
    tr_i1_1, _ = sim_59_candidates(ss_oos, bars_by_sym, fund_by_sym, is_long=True, lim_atr=0.25, delay_15m=True)

    tr_i2_sl_0, adv_i2_sl = sim_59_candidates(sl_oos, bars_by_sym, fund_by_sym, is_long=False, lim_atr=0.50, delay_15m=False)
    tr_i2_sl_1, _ = sim_59_candidates(sl_oos, bars_by_sym, fund_by_sym, is_long=False, lim_atr=0.50, delay_15m=True)
    tr_i2_both_0 = tr_p0b_0 + tr_i2_sl_0
    tr_i2_both_1 = tr_p0b_1 + tr_i2_sl_1

    # 0. Standalone Control Anchors (P0-A and P0-B) across fee tiers
    p0a_real = run_h2b_f3_standalone(df_h2b, 40.0, "ret_none", "eb_none", grid)
    p0a_str = run_h2b_f3_standalone(df_h2b, 70.0, "ret_none", "eb_none", grid)
    p0a_120 = run_h2b_f3_standalone(df_h2b, 120.0, "ret_none", "eb_none", grid)
    p0a_d1_120 = run_h2b_f3_standalone(df_h2b, 120.0, "ret_delay1", "eb_delay1", grid)
    p0a_no1m = run_h2b_f3_standalone(df_h2b, 70.0, "ret_none", "eb_none", grid, drop_months=[p0a_str["top_months"][0][0]])
    p0a_no3c = run_h2b_f3_standalone(df_h2b, 70.0, "ret_none", "eb_none", grid, drop_coins=[x[0] for x in p0a_str["top_coins"][:3]])

    p0b_real = eval_59_standalone(tr_p0b_0, 25.0, grid)
    p0b_str = eval_59_standalone(tr_p0b_0, 50.0, grid)
    p0b_100 = eval_59_standalone(tr_p0b_0, 100.0, grid)
    p0b_120 = eval_59_standalone(tr_p0b_0, 120.0, grid)
    p0b_d1_120 = eval_59_standalone(tr_p0b_1, 120.0, grid)
    p0b_no1m = eval_59_standalone(tr_p0b_0, 50.0, grid, drop_months=[p0b_str["top_months"][0][0]])
    p0b_no3c = eval_59_standalone(tr_p0b_0, 50.0, grid, drop_coins=[x[0] for x in p0b_str["top_coins"][:3]])

    # Daily return correlation (STRESS)
    dr_a = np.diff(p0a_str["daily_eq"]) / np.maximum(1.0, p0a_str["daily_eq"][:-1])
    dr_b = np.diff(p0b_str["daily_eq"]) / np.maximum(1.0, p0b_str["daily_eq"][:-1])
    daily_corr_all = float(np.corrcoef(dr_a, dr_b)[0, 1]) if (dr_a.std() > 0 and dr_b.std() > 0) else 0.0
    act_mask = (np.abs(dr_a) > 1e-9) | (np.abs(dr_b) > 1e-9)
    daily_corr_active = float(np.corrcoef(dr_a[act_mask], dr_b[act_mask])[0, 1]) if act_mask.sum() > 5 else 0.0

    # 1. Unified Multi-Strategy Portfolio: P1 (70/30 Independent) vs P2 (Shared 10-Slot Pool)
    p1_real = eval_p1_independent(p0a_real, p0b_real, grid, 0.70, 0.30)
    p1_str = eval_p1_independent(p0a_str, p0b_str, grid, 0.70, 0.30)
    p1_120 = eval_p1_independent(p0a_120, p0b_120, grid, 0.70, 0.30)
    p1_d1_120 = eval_p1_independent(p0a_d1_120, p0b_d1_120, grid, 0.70, 0.30)
    p1_no1m = eval_p1_independent(
        run_h2b_f3_standalone(df_h2b, 70.0, "ret_none", "eb_none", grid, drop_months=[p0a_str["top_months"][0][0]]),
        eval_59_standalone(tr_p0b_0, 50.0, grid, drop_months=[p0a_str["top_months"][0][0]]),
        grid, 0.70, 0.30,
    )
    p1_no3c = eval_p1_independent(
        run_h2b_f3_standalone(df_h2b, 70.0, "ret_none", "eb_none", grid, drop_coins=[x[0] for x in p0a_str["top_coins"][:3]]),
        eval_59_standalone(tr_p0b_0, 50.0, grid, drop_coins=[x[0] for x in p0a_str["top_coins"][:3]]),
        grid, 0.70, 0.30,
    )

    p2_real = run_p2_shared_pool(df_h2b, tr_p0b_0, 40.0, 25.0, "ret_none", "eb_none", grid)
    p2_str = run_p2_shared_pool(df_h2b, tr_p0b_0, 70.0, 50.0, "ret_none", "eb_none", grid)
    p2_120 = run_p2_shared_pool(df_h2b, tr_p0b_0, 120.0, 120.0, "ret_none", "eb_none", grid)
    p2_d1_120 = run_p2_shared_pool(df_h2b, tr_p0b_1, 120.0, 120.0, "ret_delay1", "eb_delay1", grid)
    p2_no1m = run_p2_shared_pool(df_h2b, tr_p0b_0, 70.0, 50.0, "ret_none", "eb_none", grid, drop_months=[p2_str["top_months"][0][0]])
    p2_no3c = run_p2_shared_pool(df_h2b, tr_p0b_0, 70.0, 50.0, "ret_none", "eb_none", grid, drop_coins=[x[0] for x in p2_str["top_coins"][:3]])

    # 20-seed MC on P2 vs P0-A (STRESS)
    p2_mc_nets, p2_mc_dds, p2_mc_calms, p0a_mc_calms = [], [], [], []
    for sd in range(100, 120):
        ra = run_h2b_f3_standalone(df_h2b, 70.0, "ret_none", "eb_none", grid, seed=sd)
        r2 = run_p2_shared_pool(df_h2b, tr_p0b_0, 70.0, 50.0, "ret_none", "eb_none", grid, seed=sd)
        p2_mc_nets.append(r2["net_pct"]); p2_mc_dds.append(r2["max_dd"]); p2_mc_calms.append(r2["calmar"]); p0a_mc_calms.append(ra["calmar"])
    p2_beats_calm = sum(1 for a, b in zip(p2_mc_calms, p0a_mc_calms) if a > b)

    # 2. #59 Throughput & Symmetry Check (I1 and I2)
    def eval_59_suite(label, tr0, tr1, adv):
        r25 = eval_59_standalone(tr0, 25.0, grid)
        r50 = eval_59_standalone(tr0, 50.0, grid)
        r100 = eval_59_standalone(tr0, 100.0, grid)
        r120 = eval_59_standalone(tr0, 120.0, grid)
        rd1_120 = eval_59_standalone(tr1, 120.0, grid)
        return {"name": label, "adv": adv, "REAL_25b": r25, "STR_50b": r50, "BRU_100b": r100, "BRU_120b": r120, "D1_120b": rd1_120}

    s59_list = [
        eval_59_suite("P0-B: SS->L (-0.50*ATR Control)", tr_p0b_0, tr_p0b_1, adv_p0b),
        eval_59_suite("I1: SS->L (-0.25*ATR Shallow)", tr_i1_0, tr_i1_1, adv_i1),
        eval_59_suite("I2-SL: SL->S (+0.50*ATR Solo)", tr_i2_sl_0, tr_i2_sl_1, adv_i2_sl),
        eval_59_suite("I2-ALL: SS->L + SL->S Combined", tr_i2_both_0, tr_i2_both_1, None),
    ]

    print("\n=== 0 & 1. MULTI-STRATEGY PORTFOLIO SYNERGY (15 OOS MONTHS, seed=123) ===")
    print(f"Daily Return Correlation (H2b+F3 vs #59, STRESS): all_days={daily_corr_all:+.4f} | active_days={daily_corr_active:+.4f}")
    print(f"{'Portfolio':30s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'120b':7s} | {'D1+120':7s} | {'No1M':6s} | {'No3C':6s} | {'N':3s}")
    print("-" * 116)
    rows_port = [
        ("P0-A: H2b+F3 Standalone", p0a_real, p0a_str, p0a_120, p0a_d1_120, p0a_no1m, p0a_no3c),
        ("P0-B: #59 Standalone", p0b_real, p0b_str, p0b_120, p0b_d1_120, p0b_no1m, p0b_no3c),
        ("P1: 70/30 Independent Blend", p1_real, p1_str, p1_120, p1_d1_120, p1_no1m, p1_no3c),
        ("P2: Shared 10-Slot Pool", p2_real, p2_str, p2_120, p2_d1_120, p2_no1m, p2_no3c),
    ]
    for nm, rr, rs, rb, rd, n1, n3 in rows_port:
        print(f"{nm:30s} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+5.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n1['net_pct']:+5.1f}% | {n3['net_pct']:+5.1f}% | {rs['n']:3d}")

    print(f"\nP2 Shared Pool Details (STRESS): H2b+F3={p2_str['n_h2b_f3']} trades, #59={p2_str['n_59']}/45 trades | Contention={p2_str['contention']}")
    print(f"P2 20-Seed MC (STRESS): Net med={np.median(p2_mc_nets):+.1f}%, DD med={np.median(p2_mc_dds):.1f}%, Calmar med={np.median(p2_mc_calms):.2f} (beats P0-A Calmar in {p2_beats_calm}/20 seeds!)")

    print("\n=== 2. #59 THROUGHPUT & SYMMETRY CHECK (15 OOS MONTHS, CAUSAL 1M LIMIT) ===")
    print(f"{'Variant':32s} | {'N':3s} | {'25b Net/PF':13s} | {'50b Net/PF':13s} | {'100b Net/PF':13s} | {'120b Net/PF':13s} | {'D1+120 Net/PF':13s} | {'DD50':5s}")
    print("-" * 124)
    for s in s59_list:
        r25, r50, r100, r120, rd = s["REAL_25b"], s["STR_50b"], s["BRU_100b"], s["BRU_120b"], s["D1_120b"]
        print(f"{s['name']:32s} | {r50['n']:3d} | {r25['net_pct']:+5.1f}% ({r25['pf']:4.2f}) | {r50['net_pct']:+5.1f}% ({r50['pf']:4.2f}) | {r100['net_pct']:+5.1f}% ({r100['pf']:4.2f}) | {r120['net_pct']:+5.1f}% ({r120['pf']:4.2f}) | {rd['net_pct']:+5.1f}% ({rd['pf']:4.2f}) | {r50['max_dd']:4.2f}%")

    print("\n=== #59 ADVERSE SELECTION AUDIT ===")
    for s in s59_list:
        if s["adv"]:
            a = s["adv"]
            print(f"  {s['name']:32s}: Fill={a['fill_rate_pct']:4.1f}% ({a['filled_n']}/{a['valid_signals']}) | Filled Mkt40b={a['filled_mkt_40b_avg']:+.2f}% -> Lim25b={a['filled_lim_25b_avg']:+.2f}% | Missed Mkt40b={a['missed_mkt_40b_avg']:+.2f}%")

    def strip_eq(d):
        return {k: v for k, v in d.items() if k != "daily_eq"}

    save_obj = {
        "daily_corr_all": round(daily_corr_all, 4),
        "daily_corr_active": round(daily_corr_active, 4),
        "portfolio": {
            "P0A": {k: strip_eq(v) for k, v in [("REAL", p0a_real), ("STRESS", p0a_str), ("BRU_120b", p0a_120), ("D1_120b", p0a_d1_120), ("No1M", p0a_no1m), ("No3C", p0a_no3c)]},
            "P0B": {k: strip_eq(v) for k, v in [("REAL_25b", p0b_real), ("STR_50b", p0b_str), ("BRU_100b", p0b_100), ("BRU_120b", p0b_120), ("D1_120b", p0b_d1_120), ("No1M", p0b_no1m), ("No3C", p0b_no3c)]},
            "P1_70_30": {"REAL": p1_real, "STRESS": p1_str, "BRU_120b": p1_120, "D1_120b": p1_d1_120, "No1M": p1_no1m, "No3C": p1_no3c},
            "P2_SHARED": {k: strip_eq(v) for k, v in [("REAL", p2_real), ("STRESS", p2_str), ("BRU_120b", p2_120), ("D1_120b", p2_d1_120), ("No1M", p2_no1m), ("No3C", p2_no3c)]},
            "P2_MC20": {
                "net_med": round(float(np.median(p2_mc_nets)), 1),
                "dd_med": round(float(np.median(p2_mc_dds)), 1),
                "calmar_med": round(float(np.median(p2_mc_calms)), 2),
                "beats_p0a_calmar_seeds": p2_beats_calm,
            },
        },
        "slot59_variants": [
            {"name": s["name"], "adv": s["adv"], **{k: strip_eq(s[k]) for k in ("REAL_25b", "STR_50b", "BRU_100b", "BRU_120b", "D1_120b")}}
            for s in s59_list
        ],
    }
    with open(OUT_JSON, "w") as f:
        json.dump(save_obj, f, indent=2)
    print(f"\nSaved -> {OUT_JSON}")


if __name__ == "__main__":
    main()
