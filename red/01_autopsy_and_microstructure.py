#!/usr/bin/env python3
"""
RED-TEAM PART 1: Adversarial Autopsy (#58 & #59) + Strictly Causal Microstructure Discovery

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts any server or touches production/copy folders.
"""

import os
import sys
import json
import gzip
import math
import time
from datetime import datetime, timezone
import numpy as np
import pandas as pd

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
CACHE_RED = os.path.join(RED_ROOT, "token_scanner_cache_red")
FUND_DIR = os.path.join(CACHE_RED, "mega_7y", "funding")
VAULTS = [
    "token_scanner_2025_h2",
    "token_scanner_2026_h1",
    "token_scanner_90d_oos",
    "token_scanner_90d",
]
sys.path.insert(0, os.path.join(RED_ROOT, "research", "trade_reviewer"))

from trade_reviewer_v7 import (
    M15_MS,
    HOUR_MS,
    DAY_MS,
    walk_forward_longs_v6,
)

CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")

M1_MS = 60_000
OOS_START_YM = "2025-10"
OOS_START_MS = int(datetime(2025, 10, 1, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)
OOS_END_MS = int(datetime(2026, 12, 25, 0, 0, 0, tzinfo=timezone.utc).timestamp() * 1000)

OUT_DIR = os.path.join(RED_ROOT, "red")
os.makedirs(OUT_DIR, exist_ok=True)
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
AUTOPSY_JSON = os.path.join(OUT_DIR, "autopsy_results.json")


def load_klines_15m_map(sym: str):
    """Load deduplicated sorted 15m klines from `token_scanner_cache_red`."""
    mp = {}
    for v in VAULTS:
        fp = os.path.join(CACHE_RED, v, "klines15m", f"{sym}.json")
        if not os.path.exists(fp):
            continue
        try:
            with open(fp, "r") as f:
                arr = json.load(f)
        except Exception:
            continue
        if not isinstance(arr, list):
            continue
        for r in arr:
            t = int(r[0])
            c = float(r[4])
            if t > 0 and c > 0:
                o, h, l = float(r[1]), float(r[2]), float(r[3])
                vol = float(r[5]) if len(r) > 5 else 0.0
                qv = float(r[6]) if len(r) > 6 and r[6] is not None else vol * c
                mp[t] = (t, o, h, l, c, vol, qv)
    if not mp:
        return None, None
    rows = [mp[k] for k in sorted(mp.keys())]
    idx_map = {r[0]: i for i, r in enumerate(rows)}
    return rows, idx_map


def load_funding(sym: str):
    fp = os.path.join(FUND_DIR, f"{sym}.json")
    if not os.path.exists(fp):
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    try:
        with open(fp, "r") as f:
            arr = json.load(f)
    except Exception:
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    if not isinstance(arr, list):
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    mp = {}
    for e in arr:
        if isinstance(e, list):
            t, r = int(e[0]), float(e[1])
        elif isinstance(e, dict):
            t, r = int(e.get("time", 0)), float(e.get("rate", 0.0))
        else:
            continue
        if t > 0 and math.isfinite(r):
            mp[round(t / M1_MS) * M1_MS] = r
    if not mp:
        return np.empty(0, dtype=np.int64), np.zeros(1, dtype=np.float64)
    ks = sorted(mp.keys())
    fts = np.array(ks, dtype=np.int64)
    pref = np.zeros(len(ks) + 1, dtype=np.float64)
    for i, k in enumerate(ks):
        pref[i + 1] = pref[i] + mp[k]
    return fts, pref


def fsum(fts, pref, s: int, e: int) -> float:
    if len(fts) == 0 or e <= s:
        return 0.0
    i0 = int(np.searchsorted(fts, s, side="right"))
    i1 = int(np.searchsorted(fts, e, side="right"))
    return float(pref[i1] - pref[i0])


def sim_market_exact(rows, fts, fpref, e_idx: int, is_long: bool, sl: float, tp: float, max_h: int):
    """Exact market simulation matching `01_extract_trade_dataset_v5.mjs` (40 bps RT base)."""
    if e_idx < 0 or e_idx >= len(rows):
        return None
    e_px = rows[e_idx][1]
    if not (e_px > 0):
        return None
    e_ts = rows[e_idx][0]
    stop_px = e_px * (1.0 - sl) if is_long else e_px * (1.0 + sl)
    tp_px = e_px * (1.0 + tp) if is_long else e_px * (1.0 - tp)
    max_bars = max_h * 4
    n = len(rows)

    for f in range(max_bars):
        idx = e_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt) * 100.0
            xp = (min(stop_px, o) if is_long else max(stop_px, o)) * (0.996 if is_long else 1.004)
            r = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc - 0.40)
            return r, f + 1, "SL"
        if (h >= tp_px) if is_long else (l <= tp_px):
            f_acc = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc - 0.40, f + 1, "TP"

    last_idx = min(n - 1, e_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end - 0.40)
    return r, last_idx - e_idx + 1, "TIME"


def run_slot58_sim(
    df_trades: pd.DataFrame,
    fee_bps: float = 40.0,
    ret_col: str = "ret_none",
    eb_col: str = "eb_none",
    extra_funding_bps: float = 0.0,
    mult_flush_l: float = 1.0,
    mult_short: float = 1.5,
    max_slots: int = 10,
    max_per_4h: int = 2,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
):
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]
    if df_s.empty:
        return {"net_pct": 0.0, "cagr": 0.0, "sharpe": 0.0, "max_dd": 0.0, "calmar": 0.0, "pf": 0.0, "wr": 0.0, "n": 0}

    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    fee_delta_pct = (fee_bps - 40.0) / 100.0 + (extra_funding_bps / 100.0)
    eq = 1000.0
    peak = 1000.0
    max_dd = 0.0
    active = []
    recent_l, recent_s = [], []
    exec_rets = []
    exec_pnls = []
    exec_rows = []
    m_pnl = {}
    c_pnl = {}
    buckets = {"FLUSH_L": [], "SQ_BLEED": []}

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
                c_pnl[p["sym"]] = c_pnl.get(p["sym"], 0.0) + pnl
                buckets[p["bucket"]].append(p["ret"])
                if eq > peak:
                    peak = eq
                dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                exec_rets.append(p["ret"])
                exec_pnls.append(pnl)
                exec_rows.append((p["sym"], p["ym"], p["bucket"], p["ret"], pnl))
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
        if len(active) >= max_slots or any(p["sym"] == row.sym for p in active):
            continue
        if max_per_4h > 0:
            if row.side == "LONG":
                recent_l = [t for t in recent_l if ts - t < 4 * HOUR_MS]
                if len(recent_l) >= max_per_4h:
                    continue
            else:
                recent_s = [t for t in recent_s if ts - t < 4 * HOUR_MS]
                if len(recent_s) >= max_per_4h:
                    continue
        mult = mult_flush_l if row.side == "LONG" else mult_short
        bucket = "FLUSH_L" if row.side == "LONG" else "SQ_BLEED"
        notional = (eq / max_slots) * mult
        if notional <= 10.0:
            continue
        raw_ret = getattr(row, ret_col)
        if not np.isfinite(raw_ret):
            continue
        ret = max(-100.0, float(raw_ret) - fee_delta_pct)
        eb = max(1, int(getattr(row, eb_col)))
        active.append({
            "sym": row.sym, "side": row.side, "bucket": bucket,
            "exit_ts": ts + eb * M15_MS, "notional": notional, "ret": ret, "ym": row.ym
        })
        if row.side == "LONG":
            recent_l.append(ts)
        else:
            recent_s.append(ts)

    while next_sample_ts <= t_max + 2 * DAY_MS:
        advance_to(next_sample_ts)
        daily_eq.append(eq)
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w, l = arr[arr > 0], arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - 1000.0) / 1000.0) * 100.0
    years = max(1.0, (t_max - t_min) / DAY_MS) / 365.0
    cagr = (((eq / 1000.0) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0
    eq_arr = np.array(daily_eq, dtype=np.float64)
    dr = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0

    def bstat(xs):
        a = np.array(xs, dtype=np.float64)
        if not len(a):
            return {"n": 0, "wr": 0.0, "avg": 0.0, "pf": 0.0, "be_bps": 0.0}
        bw, bl = a[a > 0], a[a <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else 99.0
        avg = float(a.mean())
        return {"n": len(a), "wr": round(100.0 * len(bw) / len(a), 1), "avg": round(avg, 2), "pf": round(bpf, 2), "be_bps": round(fee_bps + avg * 100.0, 0)}

    top_months = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_coins = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "final_eq": round(eq, 2), "net_pct": round(net_pct, 2), "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2), "max_dd": round(max_dd, 2), "calmar": round(calmar, 2),
        "pf": round(pf, 2), "wr": round(wr, 1), "n": len(arr),
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_months[:3]],
        "worst_months": [(k, round(v, 1)) for k, v in top_months[-3:]],
        "top_coins": [(k, round(v, 1)) for k, v in top_coins[:5]],
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
    }


def enrich_58_with_delay_and_microstructure(pool_58: pd.DataFrame):
    """
    For every trade in #58's OOS pool, compute from `token_scanner_cache_red`:
      1. Exact +1 bar (15m) execution delay return (`ret_delay1`, `eb_delay1`)
      2. Strictly causal bar-k microstructure features:
         - `bar_qv_usd`, `bar_qv_ratio` (= bar_qv / (qv24 / 96))
         - `clv` ((c - l) / (h - l)), `lower_wick_pct`, `upper_wick_pct`, `bar_range_pct`
         - `prev3_ret_pct` (3-bar 45m momentum into signal), `vol_accel_4b` (last 1h qv / prev 3h qv avg)
         - `whale_retail_div` (whaleLS - retailLong/50.0)
    """
    t0 = time.time()
    syms = sorted(pool_58["sym"].unique())
    sym_cache = {}
    for sym in syms:
        rows, idx_map = load_klines_15m_map(sym)
        fts, fpref = load_funding(sym)
        sym_cache[sym] = (rows, idx_map, fts, fpref)

    n = len(pool_58)
    ret_d1 = np.full(n, np.nan)
    eb_d1 = np.ones(n, dtype=np.int64)
    bar_qv = np.full(n, np.nan)
    bar_qv_ratio = np.full(n, np.nan)
    clv = np.full(n, np.nan)
    lower_wick = np.full(n, np.nan)
    upper_wick = np.full(n, np.nan)
    bar_range = np.full(n, np.nan)
    vol_accel = np.full(n, np.nan)
    prev3_ret = np.full(n, np.nan)
    delay_slip_bps = np.full(n, np.nan)

    for i, row in enumerate(pool_58.itertuples()):
        rows, idx_map, fts, fpref = sym_cache[row.sym]
        if rows is None:
            continue
        k = idx_map.get(int(row.ts))
        if k is None:
            continue
        is_long = (row.side == "LONG")
        sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)

        # +1 bar delay: enter at k + 2 open instead of k + 1 open
        sim1 = sim_market_exact(rows, fts, fpref, k + 2, is_long, sl, tp, max_h)
        if sim1 is not None:
            ret_d1[i], eb_d1[i], _ = sim1
            if k + 1 < len(rows) and k + 2 < len(rows) and rows[k + 1][1] > 0:
                p0, p1 = rows[k + 1][1], rows[k + 2][1]
                delay_slip_bps[i] = ((p1 - p0) / p0 * 10000.0) if is_long else ((p0 - p1) / p0 * 10000.0)

        # Strictly causal bar k microstructure
        _, o, h, l, c, _, qv = rows[k]
        rng_hl = max(1e-12, h - l)
        bar_qv[i] = qv
        qv24 = float(row.qv24_usd)
        bar_qv_ratio[i] = qv / max(1.0, qv24 / 96.0)
        clv[i] = (c - l) / rng_hl
        lower_wick[i] = (min(o, c) - l) / rng_hl
        upper_wick[i] = (h - max(o, c)) / rng_hl
        bar_range[i] = (rng_hl / c) * 100.0
        if k >= 3 and rows[k - 3][4] > 0:
            prev3_ret[i] = ((c - rows[k - 3][4]) / rows[k - 3][4]) * 100.0
        if k >= 16:
            q_last4 = sum(rows[j][6] for j in range(k - 3, k + 1))
            q_prev12 = sum(rows[j][6] for j in range(k - 15, k - 3)) / 3.0
            vol_accel[i] = q_last4 / max(1.0, q_prev12)

    out = pool_58.copy()
    out["ret_delay1"] = ret_d1
    out["eb_delay1"] = eb_d1
    out["delay_slip_bps"] = delay_slip_bps
    out["bar_qv_usd"] = bar_qv
    out["bar_qv_ratio"] = bar_qv_ratio
    out["clv"] = clv
    out["lower_wick"] = lower_wick
    out["upper_wick"] = upper_wick
    out["bar_range_pct"] = bar_range
    out["vol_accel_4b"] = vol_accel
    out["prev3_ret_pct"] = prev3_ret
    out["whale_retail_div"] = out["whaleLS"] - (out["retailLong"] / 50.0)
    print(f"Enriched {len(out)} #58 OOS candidates across {len(syms)} coins in {time.time()-t0:.1f}s")
    return out


def load_1m_for_59(sym: str, yms):
    merged = {}
    need_oos, need_90 = False, False
    for ym in yms:
        if "2025-07" <= ym <= "2025-12":
            fp = os.path.join(CACHE_RED, "token_scanner_2025_h2", "chunks_1m", ym, f"{sym}.json.gz")
            if os.path.exists(fp):
                with gzip.open(fp, "rt") as f:
                    for r in json.load(f):
                        merged[int(r[0])] = r
        elif "2026-01" <= ym <= "2026-06":
            fp = os.path.join(CACHE_RED, "token_scanner_2026_h1", "chunks_1m", ym, f"{sym}.json.gz")
            if os.path.exists(fp):
                with gzip.open(fp, "rt") as f:
                    for r in json.load(f):
                        merged[int(r[0])] = r
        elif "2026-07" <= ym <= "2026-09":
            need_oos = True
        elif "2026-10" <= ym <= "2026-12":
            need_90 = True
    if need_oos:
        for ch in ("c1", "c2", "c3"):
            fp = os.path.join(CACHE_RED, "token_scanner_90d_oos", "chunks_1m", ch, f"{sym}.json")
            if os.path.exists(fp):
                with open(fp, "r") as f:
                    for r in json.load(f):
                        merged[int(r[0])] = r
    if need_90:
        for ch in ("c1", "c2", "c3"):
            fp = os.path.join(CACHE_RED, "token_scanner_90d", "chunks_v2", ch, f"{sym}.json")
            if os.path.exists(fp):
                with open(fp, "r") as f:
                    for r in json.load(f):
                        merged[int(r[0])] = r
    return [merged[k] for k in sorted(merged.keys())]


def run_slot59_autopsy():
    """Adversarial stress suite on #59 INV_8H_LIM_0.5ATR across the 15 unseen OOS months (2025-10..2026-12)."""
    cand_path = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
    raw = json.load(open(cand_path))
    ss_all = [c for c in raw["ss"] if int(c["eTs"]) >= OOS_START_MS and int(c["eTs"]) <= OOS_END_MS]

    by_sym = {}
    for c in ss_all:
        by_sym.setdefault(c["sym"], []).append(c)

    bars_by_sym = {}
    fund_by_sym = {}
    for sym, grp in by_sym.items():
        yms = set()
        for c in grp:
            t0 = int(c["eTs"])
            yms.add(datetime.fromtimestamp(t0 / 1000, tz=timezone.utc).strftime("%Y-%m"))
            yms.add(datetime.fromtimestamp((t0 + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
        bars_by_sym[sym] = load_1m_for_59(sym, yms)
        fund_by_sym[sym] = load_funding(sym)

    def sim_59_set(rt_fee_pct=0.25, sl_slip=0.02, lim_atr=0.5, delay_15m=False, extra_fund_pct=0.0, drop_top_coins=0, drop_top_months=0):
        trades = []
        for c in ss_all:
            bars = bars_by_sym.get(c["sym"], [])
            if not bars:
                continue
            fts, fpref = fund_by_sym[c["sym"]]
            start_ts = int(c["eTs"]) + (M15_MS if delay_15m else 0)
            s_idx = next((i for i, r in enumerate(bars) if int(r[0]) >= start_ts), -1)
            if s_idx < 0:
                continue
            e_px = float(bars[s_idx][1])
            pb = min(0.08, float(c["atrFrac"]) * lim_atr)
            target = e_px * (1.0 - pb)
            wait_end = start_ts + 4 * HOUR_MS
            f_idx = -1
            for i in range(s_idx, len(bars)):
                if int(bars[i][0]) >= wait_end:
                    break
                if float(bars[i][3]) <= target:
                    f_idx = i
                    e_px = target
                    break
            if f_idx < 0:
                continue
            e_ts = int(bars[f_idx][0])
            sl_d = float(c["rawSl"])
            tp2_d = float(c["tp2D"])
            stop_px = e_px * (1.0 - sl_d)
            tp2_px = e_px * (1.0 + tp2_d)
            end_ms = e_ts + 8 * HOUR_MS
            last_b = bars[f_idx]
            net_ret = None
            exit_ts = end_ms
            for i in range(f_idx, len(bars)):
                b = bars[i]
                bt = int(b[0])
                if bt >= end_ms:
                    break
                last_b = b
                o, h, l = float(b[1]), float(b[2]), float(b[3])
                if l <= stop_px:
                    fa = -fsum(fts, fpref, e_ts, bt) * 100.0
                    ref_o = stop_px if i == f_idx else o
                    xp = min(stop_px, ref_o) * (1.0 - sl_slip)
                    net_ret = max(-100.0, ((xp - e_px) / e_px) * 100.0 + fa - rt_fee_pct - extra_fund_pct)
                    exit_ts = bt + M1_MS
                    break
                if tp2_px > 0 and h >= tp2_px:
                    fa = -fsum(fts, fpref, e_ts, bt) * 100.0
                    net_ret = tp2_d * 100.0 + fa - rt_fee_pct - extra_fund_pct
                    exit_ts = bt + M1_MS
                    break
            if net_ret is None:
                bt = int(last_b[0])
                fa = -fsum(fts, fpref, e_ts, bt + M1_MS) * 100.0
                net_ret = max(-100.0, ((float(last_b[4]) - e_px) / e_px) * 100.0 + fa - rt_fee_pct - extra_fund_pct)
                exit_ts = bt + M1_MS
            ym = datetime.fromtimestamp(e_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            trades.append({"sym": c["sym"], "ym": ym, "t": e_ts, "exit_ts": exit_ts, "net": net_ret})

        if drop_top_coins > 0:
            csum = {}
            for tr in trades:
                csum[tr["sym"]] = csum.get(tr["sym"], 0.0) + tr["net"]
            bad = {k for k, _ in sorted(csum.items(), key=lambda x: x[1], reverse=True)[:drop_top_coins]}
            trades = [tr for tr in trades if tr["sym"] not in bad]
        if drop_top_months > 0:
            msum = {}
            for tr in trades:
                msum[tr["ym"]] = msum.get(tr["ym"], 0.0) + tr["net"]
            bad = {k for k, _ in sorted(msum.items(), key=lambda x: x[1], reverse=True)[:drop_top_months]}
            trades = [tr for tr in trades if tr["ym"] not in bad]

        if not trades:
            return {"n": 0, "wr": 0.0, "pf": 0.0, "avg": 0.0, "eq": 1000.0, "dd": 0.0}
        trades.sort(key=lambda x: x["t"])
        eq, peak, dd = 1000.0, 1000.0, 0.0
        for tr in trades:
            eq += eq * 0.10 * (tr["net"] / 100.0)
            if eq > peak:
                peak = eq
            dd = max(dd, ((peak - eq) / peak) * 100.0)
        arr = np.array([tr["net"] for tr in trades])
        w, l = arr[arr > 0], arr[arr <= 0]
        pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
        return {
            "n": len(arr), "wr": round(100.0 * len(w) / len(arr), 1),
            "pf": round(pf, 2), "avg": round(float(arr.mean()), 2),
            "net_pct": round((eq - 1000.0) / 10.0, 2), "dd": round(dd, 2),
        }

    scenarios = {
        "Baseline (25b maker)":          sim_59_set(0.25, 0.02, 0.50, False, 0.0),
        "STRESS (50b)":                  sim_59_set(0.50, 0.02, 0.50, False, 0.0),
        "BRUTAL (120b)":                 sim_59_set(1.20, 0.02, 0.50, False, 0.0),
        "EXTREME (150b)":                sim_59_set(1.50, 0.02, 0.50, False, 0.0),
        "+1 Bar (15m) Delay (25b)":      sim_59_set(0.25, 0.02, 0.50, True,  0.0),
        "+1 Bar Delay + 120b":           sim_59_set(1.20, 0.02, 0.50, True,  0.0),
        "Adverse Funding (-20b/tr)":     sim_59_set(0.25, 0.02, 0.50, False, 0.20),
        "Perturb: 0.35*ATR lim":         sim_59_set(0.25, 0.02, 0.35, False, 0.0),
        "Perturb: 0.65*ATR lim":         sim_59_set(0.25, 0.02, 0.65, False, 0.0),
        "Drop Top-1 Coin":               sim_59_set(0.25, 0.02, 0.50, False, 0.0, drop_top_coins=1),
        "Drop Top-3 Coins":              sim_59_set(0.25, 0.02, 0.50, False, 0.0, drop_top_coins=3),
        "Drop Top-1 Month":              sim_59_set(0.25, 0.02, 0.50, False, 0.0, drop_top_months=1),
    }
    return {"total_ss_signals_15m_oos": len(ss_all), "scenarios": scenarios}


def run_microstructure_discovery(df_enr: pd.DataFrame):
    """Strictly causal quantile / winner-loser separation analysis on FLUSH_L and SQ_BLEED."""
    feats = [
        "bar_qv_ratio", "bar_qv_usd", "clv", "lower_wick", "upper_wick", "bar_range_pct",
        "vol_accel_4b", "prev3_ret_pct", "oiChg1h", "oiDiv", "frBps", "fVelBps",
        "whaleLS", "retailLong", "whale_retail_div", "cvd", "zScore", "stretch", "atrPct", "bbWidth", "chg24", "chg4h", "chg1h"
    ]
    disc = {}
    for bucket, sub in [("FLUSH_L", df_enr[df_enr["side"] == "LONG"]), ("SQ_BLEED", df_enr[df_enr["side"] == "SQ_BLEED"])]:
        rows = []
        y = sub["ret_none"].to_numpy(dtype=np.float64)
        for f in feats:
            x = pd.to_numeric(sub[f], errors="coerce").to_numpy(dtype=np.float64)
            mask = np.isfinite(x) & np.isfinite(y)
            if mask.sum() < 40:
                continue
            xm, ym = x[mask], y[mask]
            if np.std(xm) < 1e-12:
                continue
            # Spearman rank IC
            rx = pd.Series(xm).rank().to_numpy()
            ry = pd.Series(ym).rank().to_numpy()
            ic = float(np.corrcoef(rx, ry)[0, 1])
            q25, q75 = np.percentile(xm, [25, 75])
            bot = ym[xm <= q25]
            top = ym[xm >= q75]
            rows.append({
                "feature": f,
                "n": int(mask.sum()),
                "spearman_ic": round(ic, 3),
                "q1_avg_ret": round(float(bot.mean()), 2) if len(bot) else 0.0,
                "q4_avg_ret": round(float(top.mean()), 2) if len(top) else 0.0,
                "q4_minus_q1": round(float(top.mean() - bot.mean()), 2) if (len(bot) and len(top)) else 0.0,
                "q1_n": int(len(bot)),
                "q4_n": int(len(top)),
            })
        rows.sort(key=lambda r: abs(r["q4_minus_q1"]), reverse=True)
        disc[bucket] = rows
    return disc


def main():
    df = pd.read_csv(CSV_PATH)
    df["qv24_usd"] = 10.0 ** df["qv24Log"]
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)

    oos_l_5m = walk_forward_longs_v6(df[df["side"] == "LONG"].reset_index(drop=True))
    fl_5m = oos_l_5m[(oos_l_5m["is_btc_flush"] == 1) & (oos_l_5m["ml_pct"] >= 0.75)].copy()
    sq_10m = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= OOS_START_YM) & (df["qv24_usd"] >= 10_000_000.0)].copy().reset_index(drop=True)
    sq_10m["ml_score"] = -sq_10m["chg24"].values / 10.0
    pool_58 = pd.concat([fl_5m, sq_10m], ignore_index=True)

    enr_58 = enrich_58_with_delay_and_microstructure(pool_58)
    enr_58.to_csv(ENRICHED_CSV, index=False)

    # 1. #58 Autopsy Stress Suite
    base_real = run_slot58_sim(enr_58, fee_bps=40.0)
    base_str = run_slot58_sim(enr_58, fee_bps=70.0)
    top1_m = [base_str["top_months"][0][0]]
    top2_m = [x[0] for x in base_str["top_months"][:2]]
    top1_c = [base_str["top_coins"][0][0]]
    top3_c = [x[0] for x in base_str["top_coins"][:3]]

    # Parameter perturbations
    fl_p70 = oos_l_5m[(oos_l_5m["is_btc_flush"] == 1) & (oos_l_5m["ml_pct"] >= 0.70)].copy()
    fl_p80 = oos_l_5m[(oos_l_5m["is_btc_flush"] == 1) & (oos_l_5m["ml_pct"] >= 0.80)].copy()
    sq_8m = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= OOS_START_YM) & (df["qv24_usd"] >= 8_000_000.0)].copy()
    sq_12m = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= OOS_START_YM) & (df["qv24_usd"] >= 12_000_000.0)].copy()

    suite_58 = {
        "Baseline REAL (40b)":            base_real,
        "Baseline STRESS (70b)":          base_str,
        "BRUTAL (120b)":                  run_slot58_sim(enr_58, fee_bps=120.0),
        "EXTREME (150b)":                 run_slot58_sim(enr_58, fee_bps=150.0),
        "+1 Bar Delay REAL (40b)":        run_slot58_sim(enr_58, fee_bps=40.0, ret_col="ret_delay1", eb_col="eb_delay1"),
        "+1 Bar Delay STRESS (70b)":      run_slot58_sim(enr_58, fee_bps=70.0, ret_col="ret_delay1", eb_col="eb_delay1"),
        "+1 Bar Delay BRUTAL (120b)":     run_slot58_sim(enr_58, fee_bps=120.0, ret_col="ret_delay1", eb_col="eb_delay1"),
        "Adverse Funding (-20b/tr) STR":  run_slot58_sim(enr_58, fee_bps=70.0, extra_funding_bps=20.0),
        "Adverse Funding (-40b/tr) STR":  run_slot58_sim(enr_58, fee_bps=70.0, extra_funding_bps=40.0),
        "Drop Top-1 Month (STR)":         run_slot58_sim(enr_58, fee_bps=70.0, drop_months=top1_m),
        "Drop Top-2 Months (STR)":        run_slot58_sim(enr_58, fee_bps=70.0, drop_months=top2_m),
        "Drop Top-1 Coin (STR)":          run_slot58_sim(enr_58, fee_bps=70.0, drop_coins=top1_c),
        "Drop Top-3 Coins (STR)":         run_slot58_sim(enr_58, fee_bps=70.0, drop_coins=top3_c),
        "Perturb: ML Top30% (STR)":       run_slot58_sim(pd.concat([fl_p70, sq_10m], ignore_index=True), fee_bps=70.0),
        "Perturb: ML Top20% (STR)":       run_slot58_sim(pd.concat([fl_p80, sq_10m], ignore_index=True), fee_bps=70.0),
        "Perturb: SQ >= $8M (STR)":       run_slot58_sim(pd.concat([fl_5m, sq_8m], ignore_index=True), fee_bps=70.0),
        "Perturb: SQ >= $12M (STR)":      run_slot58_sim(pd.concat([fl_5m, sq_12m], ignore_index=True), fee_bps=70.0),
    }

    print("\n=== #58 V7_SNIPER_SHADOW (v8-UP10-SQ) ADVERSARIAL STRESS SUITE ===")
    print(f"{'Scenario':32s} | {'Net%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'WR%':5s} | {'N':4s} | {'FL_PF':5s} | {'SQ_PF':5s}")
    print("-" * 92)
    for k, r in suite_58.items():
        fl_pf = r.get("buckets", {}).get("FLUSH_L", {}).get("pf", 0)
        sq_pf = r.get("buckets", {}).get("SQ_BLEED", {}).get("pf", 0)
        print(f"{k:32s} | {r['net_pct']:+6.1f}% | {r['max_dd']:5.1f}% | {r['calmar']:+5.2f} | {r['pf']:4.2f} | {r['wr']:4.1f}% | {r['n']:4d} | {fl_pf:5.2f} | {sq_pf:5.2f}")

    print("\n#58 Top Months (STRESS):", base_str["top_months"], "| Worst Months:", base_str["worst_months"])
    print("#58 Top Coins  (STRESS):", base_str["top_coins"])
    print("#58 Delay Slippage (bps) — FLUSH_L median/mean:",
          round(float(enr_58[enr_58["side"]=="LONG"]["delay_slip_bps"].median()), 1),
          round(float(enr_58[enr_58["side"]=="LONG"]["delay_slip_bps"].mean()), 1),
          "| SQ_BLEED median/mean:",
          round(float(enr_58[enr_58["side"]=="SQ_BLEED"]["delay_slip_bps"].median()), 1),
          round(float(enr_58[enr_58["side"]=="SQ_BLEED"]["delay_slip_bps"].mean()), 1))

    # 2. #59 Autopsy Stress Suite
    suite_59 = run_slot59_autopsy()
    print(f"\n=== #59 INV8H_REVERSAL_SHADOW (INV_8H_LIM_0.5ATR) 15M OOS AUTOPSY (raw SS signals={suite_59['total_ss_signals_15m_oos']}) ===")
    print(f"{'Scenario':30s} | {'N':3s} | {'WR%':5s} | {'PF':5s} | {'Avg%':6s} | {'Net%':6s} | {'MaxDD':5s}")
    print("-" * 76)
    for k, r in suite_59["scenarios"].items():
        print(f"{k:30s} | {r['n']:3d} | {r['wr']:4.1f}% | {r['pf']:5.2f} | {r['avg']:+5.2f}% | {r['net_pct']:+5.1f}% | {r['dd']:4.2f}%")

    # 3. Strictly Causal Microstructure Discovery
    disc = run_microstructure_discovery(enr_58)
    for bk in ("FLUSH_L", "SQ_BLEED"):
        print(f"\n=== MICROSTRUCTURE DISCOVERY: {bk} (Top 10 Features by Q4-Q1 Spread) ===")
        print(f"{'Feature':18s} | {'N':4s} | {'IC':6s} | {'Q1_Avg':7s} | {'Q4_Avg':7s} | {'Q4-Q1':7s}")
        print("-" * 62)
        for r in disc[bk][:10]:
            print(f"{r['feature']:18s} | {r['n']:4d} | {r['spearman_ic']:+6.3f} | {r['q1_avg_ret']:+6.2f}% | {r['q4_avg_ret']:+6.2f}% | {r['q4_minus_q1']:+6.2f}%")

    with open(AUTOPSY_JSON, "w") as f:
        json.dump({"suite_58": suite_58, "suite_59": suite_59, "discovery": disc}, f, indent=2)
    print(f"\nSaved -> {AUTOPSY_JSON} & {ENRICHED_CSV}")


if __name__ == "__main__":
    main()
