#!/usr/bin/env python3
"""
RED-TEAM PART 15: Native 1-Minute `EUPHORIA_S4` Queue-Clearance & Net-Directional Exposure Audit

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

1. Reproduces exact `V10-0` Control Anchor (`v10-A`: N=456, +226.9% REAL / +187.2% STRESS, 11.82% MaxDD,
   +11.88 Calmar, +117.0% BRUTAL, 149% peak gross exposure).
2. Replays every `EUPHORIA_S4` passive Sell-Limit (`+0.25*ATR14`, 4h / 240x1m TTL, active starting minute t+1)
   on native 1-minute closed bars:
     - `S4-1M-TOUCH`: exact 1m trade-through (`high > lim_px`) + minute-by-minute SL ordering.
     - `S4-1M-Q5`:    strict 5 bps queue clearance (`high >= lim_px * 1.0005`) + minute-by-minute SL ordering.
3. Audits peak net-short (`SQ_BLEED + EUPHORIA_S4`) and net-long (`FLUSH_L + INV8H`) directional exposure
   across all 15 OOS months and 20 tie-break seeds, testing Net-Side Caps of `100%`, `115%`, `130%` vs `150%` uncapped.
4. Saves complete audit and 20-seed tables to `red/V10A_S4_1M_AUDIT_REPORT.md` & `red/v10a_s4_1m_audit_results.json`.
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
OUT_JSON = os.path.join(OUT_DIR, "v10a_s4_1m_audit_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10A_S4_1M_AUDIT_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p9b = SourceFileLoader("p9b", os.path.join(OUT_DIR, "redteam_ex1_strict.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p13 = SourceFileLoader("p13", os.path.join(OUT_DIR, "redteam_s4_torture_and_stack.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED


def sim_s4_1m_0b(
    rows_15m, fts, fpref, k: int, lim_px: float, m1_bars, m1_idx_map,
    thru_bps: float = 0.0, ttl_mins: int = 240, sl: float = 0.10, tp: float = 0.20,
    max_h: int = 48, stag_thresh_pct: float = 3.0,
):
    """
    Strictly causal native 1-minute passive Sell-Limit replay for `EUPHORIA_S4`:
      - Active starting at 1m bar `t_start = rows_15m[k][0] + M15_MS` for `ttl_mins = 240` (4h).
      - Fill trigger:
          thru_bps == 0.0 -> `h1 > lim_px` (strict trade-through touch)
          thru_bps >  0.0 -> `h1 >= lim_px * (1 + thru_bps / 10_000)` (strict queue clearance)
        Fill price conservatively capped at `lim_px`.
      - Cancels if `l1 <= ref_tp` before filling (matching 15m spec).
      - Minute-by-minute SL/TP ordering from fill minute through the end of the fill 15m bar:
          On fill minute `m_fill`: checks SL (`h1 >= stop_px`) strictly after fill (never TP on fill minute).
          On remaining minutes of the fill 15m bar: checks SL before TP.
      - Continues causal 15m exit loop from `f_idx_15m + 1` onward (SL +10%, TP -20%, 24h < +3% stag, 48h max hold).
    Returns `(fill_ts, raw_ret_0b, exit_bars_15m, reason, used_1m)` or None if unfilled.
    """
    n15 = len(rows_15m)
    if k + 1 >= n15 or not (lim_px > 0):
        return None
    t_start = int(rows_15m[k][0]) + M15_MS

    # Check if native 1m bars exist for this TTL window
    has_1m = bool(m1_bars) and (t_start in m1_idx_map)
    if not has_1m:
        sim15 = p11.sim_limit_15m_0b(
            rows_15m, fts, fpref, k, False, lim_px, ttl_bars=16,
            sl=sl, tp=tp, max_h=max_h, stag_thresh_pct=stag_thresh_pct,
        )
        if sim15 is None:
            return None
        ft, r0, eb, reason = sim15
        return ft, r0, eb, reason, False

    sig_c = float(rows_15m[k][4])
    ref_tp = sig_c * (1.0 - tp)
    stop_px = lim_px * (1.0 + sl)
    tp_px = lim_px * (1.0 - tp)
    req_high = lim_px * (1.0 + thru_bps / 10_000.0)

    fill_m_idx = None
    fill_ts = None
    t_end_ttl = t_start + ttl_mins * M1_MS
    start_i = m1_idx_map[t_start]
    n1 = len(m1_bars)

    for i in range(start_i, min(n1, start_i + ttl_mins + 5)):
        b = m1_bars[i]
        bt = int(b[0])
        if bt < t_start:
            continue
        if bt >= t_end_ttl:
            break
        h1 = float(b[2])
        l1 = float(b[3])
        filled = (h1 >= req_high) if thru_bps > 0.0 else (h1 > lim_px)
        if filled:
            fill_m_idx = i
            fill_ts = bt
            break
        if l1 <= ref_tp:
            return None

    if fill_m_idx is None:
        return None

    # Determine which 15m bar contains fill_ts
    off_15m = int((fill_ts - t_start) // M15_MS)
    f_idx = k + 1 + off_15m
    if f_idx >= n15:
        return None
    f15_end_ts = int(rows_15m[f_idx][0]) + M15_MS
    e_px = lim_px

    # Minute-by-minute SL/TP ordering from fill minute through end of fill 15m bar
    for j in range(fill_m_idx, min(n1, fill_m_idx + 20)):
        bj = m1_bars[j]
        btj = int(bj[0])
        if btj >= f15_end_ts:
            break
        oj, hj, lj = float(bj[1]), float(bj[2]), float(bj[3])
        if hj >= stop_px:
            f_acc = p1.fsum(fts, fpref, fill_ts, btj) * 100.0
            stop_base = stop_px if j == fill_m_idx else max(stop_px, oj)
            xp = stop_base * 1.004
            r0 = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
            return fill_ts, r0, 1, "SL_FBAR_1M", True
        # Never allow TP on the exact fill minute; allow on subsequent minutes of the same 15m bar
        if j > fill_m_idx and lj <= tp_px:
            f_acc = p1.fsum(fts, fpref, fill_ts, btj) * 100.0
            return fill_ts, tp * 100.0 + f_acc, 1, "TP_FBAR_1M", True

    # Continue causal 15m bar exit simulation from f_idx + 1 onward
    max_bars = max_h * 4
    half_bars = max_bars // 2
    for f in range(1, max_bars):
        idx = f_idx + f
        if idx >= n15:
            break
        bt, o, h, l, c, _, _ = rows_15m[idx]
        if h >= stop_px:
            f_acc = p1.fsum(fts, fpref, fill_ts, int(bt)) * 100.0
            xp = max(stop_px, o) * 1.004
            r0 = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
            return fill_ts, r0, f + 1, "SL", True
        if l <= tp_px:
            f_acc = p1.fsum(fts, fpref, fill_ts, int(bt)) * 100.0
            return fill_ts, tp * 100.0 + f_acc, f + 1, "TP", True
        if (f + 1) == half_bars:
            unr = ((e_px - c) / e_px) * 100.0
            if unr < stag_thresh_pct:
                f_acc = p1.fsum(fts, fpref, fill_ts, int(bt) + M15_MS) * 100.0
                r0 = max(-100.0, unr + f_acc)
                return fill_ts, r0, f + 1, "STAG", True

    last_idx = min(n15 - 1, f_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows_15m[last_idx]
    f_end = p1.fsum(fts, fpref, fill_ts, int(bt) + M15_MS) * 100.0
    r0 = max(-100.0, ((e_px - cl) / e_px) * 100.0 + f_end)
    return fill_ts, r0, max(1, last_idx - f_idx + 1), "TIME", True


def scan_s4_all_modes(sym_cache):
    """
    Scan all S4 triggers across 186 coins and replay each signal across:
      - `S4-15M` (exact baseline matching Part 13)
      - `S4-1M-TOUCH` (native 1m, high > lim_px, minute-by-minute SL ordering)
      - `S4-1M-Q5` (native 1m, high >= lim_px * 1.0005, minute-by-minute SL ordering)
    Also returns paired diagnostics comparing every 15m S4 fill against 1m TOUCH and 1m Q5.
    """
    tr_15m, tr_1m_touch, tr_1m_q5 = [], [], []
    diag = {
        "raw_15m_fills": 0,
        "covered_by_1m": 0,
        "failed_1m_touch": 0,
        "failed_1m_q5": 0,
        "sl_fbar_15m": 0,
        "sl_fbar_1m_touch": 0,
        "sl_fbar_1m_q5": 0,
        "new_sl_fbar_whipsaws_q5": 0,
        "resolved_false_sl_fbar_q5": 0,
        "failed_q5_examples": [],
    }

    # First identify which (sym, ym) need 1m bars for S4 candidates
    s4_raw_sigs_by_sym = {}
    for sym, data in sym_cache.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = data
        idx_arr = np.flatnonzero(
            (ts >= OOS_START_MS) & (ts <= OOS_END_MS)
            & (qv24 >= 10_000_000.0)
            & (atr14 > 0)
            & (fr_bps >= 15.0)
            & (ret24 >= 15.0)
            & (c < prev_3_c)
        )
        if len(idx_arr) > 0:
            s4_raw_sigs_by_sym[sym] = idx_arr

    for sym, idx_arr in s4_raw_sigs_by_sym.items():
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, fts, fpref = sym_cache[sym]
        yms = set()
        for k in idx_arr:
            tk = int(ts[k])
            yms.add(datetime.fromtimestamp((tk + M15_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
            yms.add(datetime.fromtimestamp((tk + 5 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
        m1_bars = p1.load_1m_for_59(sym, yms)
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}

        # Run each mode with its own strictly causal 24h cooldown
        last_15 = -10**18
        last_1mt = -10**18
        last_1mq = -10**18

        for k in idx_arr:
            k = int(k)
            tk = int(ts[k])
            lim_px = float(c[k] + 0.25 * atr14[k])

            # 15m baseline
            s15 = None
            if tk - last_15 >= 24 * HOUR_MS:
                s15 = p11.sim_limit_15m_0b(rows, fts, fpref, k, False, lim_px, ttl_bars=16, sl=0.10, tp=0.20, max_h=48, stag_thresh_pct=3.0)
                if s15 is not None:
                    ft, r0, eb, reason = s15
                    last_15 = tk
                    ym = datetime.fromtimestamp(ft / 1000, tz=timezone.utc).strftime("%Y-%m")
                    tr_15m.append({
                        "sym": sym, "ts": ft, "ym": ym, "side": "SHORT",
                        "raw_ret_0b": r0, "exit_ts": ft + eb * M15_MS, "reason": reason,
                    })
                    diag["raw_15m_fills"] += 1
                    if reason == "SL_FBAR":
                        diag["sl_fbar_15m"] += 1

                    # Paired 1m diagnostic on this exact 15m fill
                    dt_t = sim_s4_1m_0b(rows, fts, fpref, k, lim_px, m1_bars, m1_idx_map, thru_bps=0.0)
                    dt_q = sim_s4_1m_0b(rows, fts, fpref, k, lim_px, m1_bars, m1_idx_map, thru_bps=5.0)
                    if (int(rows[k][0]) + M15_MS) in m1_idx_map:
                        diag["covered_by_1m"] += 1
                    if dt_t is None:
                        diag["failed_1m_touch"] += 1
                    if dt_q is None:
                        diag["failed_1m_q5"] += 1
                        diag["failed_q5_examples"].append({
                            "sym": sym, "ym": ym, "r0_15m": round(r0, 2), "reason_15m": reason,
                        })
                    else:
                        if reason != "SL_FBAR" and dt_q[3] == "SL_FBAR_1M":
                            diag["new_sl_fbar_whipsaws_q5"] += 1
                        if reason == "SL_FBAR" and dt_q[3] != "SL_FBAR_1M":
                            diag["resolved_false_sl_fbar_q5"] += 1

            # 1m TOUCH independent causal scan
            if tk - last_1mt >= 24 * HOUR_MS:
                st = sim_s4_1m_0b(rows, fts, fpref, k, lim_px, m1_bars, m1_idx_map, thru_bps=0.0)
                if st is not None:
                    ft, r0, eb, reason, _ = st
                    last_1mt = tk
                    ym = datetime.fromtimestamp(ft / 1000, tz=timezone.utc).strftime("%Y-%m")
                    tr_1m_touch.append({
                        "sym": sym, "ts": ft, "ym": ym, "side": "SHORT",
                        "raw_ret_0b": r0, "exit_ts": ft + eb * M15_MS, "reason": reason,
                    })
                    if reason == "SL_FBAR_1M" or reason == "SL_FBAR":
                        diag["sl_fbar_1m_touch"] += 1

            # 1m Q5 independent causal scan
            if tk - last_1mq >= 24 * HOUR_MS:
                sq = sim_s4_1m_0b(rows, fts, fpref, k, lim_px, m1_bars, m1_idx_map, thru_bps=5.0)
                if sq is not None:
                    ft, r0, eb, reason, _ = sq
                    last_1mq = tk
                    ym = datetime.fromtimestamp(ft / 1000, tz=timezone.utc).strftime("%Y-%m")
                    tr_1m_q5.append({
                        "sym": sym, "ts": ft, "ym": ym, "side": "SHORT",
                        "raw_ret_0b": r0, "exit_ts": ft + eb * M15_MS, "reason": reason,
                    })
                    if reason == "SL_FBAR_1M" or reason == "SL_FBAR":
                        diag["sl_fbar_1m_q5"] += 1

    return tr_15m, tr_1m_touch, tr_1m_q5, diag


def run_v10_stack_netcap(
    df_pool: pd.DataFrame,
    trades_59,
    trades_s4,
    regime: str,
    grid: np.ndarray,
    net_side_cap: float = 1.50,
    seed: int = 123,
):
    """
    Exact `v10-A` portfolio simulator with optional single-direction net exposure cap (`net_side_cap`):
      - `gross_lev <= 1.50 * eq` always enforced.
      - When `net_side_cap < 1.50`, enforces:
          LONG  entry: `(open_long + notional) - open_short <= net_side_cap * eq`
          SHORT entry: `(open_short + notional) - open_long <= net_side_cap * eq`
        Trimming notional to exact remaining net-side headroom (blocking if `<= $10`).
    """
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
            "dir": "LONG" if is_l else "SHORT",
            "ym": row.ym, "mult": base_mult, "exit_ts": int(row.ts) + eb * M15_MS,
            "ret": net_ret, "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })

    for tr in trades_59:
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "dir": "LONG", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct),
            "bucket": "INV8H",
        })

    for tr in trades_s4:
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT", "ym": tr["ym"],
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
    max_long_lev = 0.0
    max_short_lev = 0.0
    max_net_long_lev = 0.0
    max_net_short_lev = 0.0
    net_cap_trims = 0
    net_cap_blocks = 0

    def record_exposure():
        nonlocal max_gross_lev, max_long_lev, max_short_lev, max_net_long_lev, max_net_short_lev
        if eq <= 0:
            return
        l_not = sum(p["notional"] for p in active if p["dir"] == "LONG")
        s_not = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        g_lev = (l_not + s_not) / eq
        l_lev = l_not / eq
        s_lev = s_not / eq
        nl_lev = max(0.0, l_lev - s_lev)
        ns_lev = max(0.0, s_lev - l_lev)
        if g_lev > max_gross_lev: max_gross_lev = g_lev
        if l_lev > max_long_lev: max_long_lev = l_lev
        if s_lev > max_short_lev: max_short_lev = s_lev
        if nl_lev > max_net_long_lev: max_net_long_lev = nl_lev
        if ns_lev > max_net_short_lev: max_net_short_lev = ns_lev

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
        cur_long = sum(p["notional"] for p in active if p["dir"] == "LONG")
        cur_short = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        gross_headroom = max(0.0, 1.50 * eq - (cur_long + cur_short))
        notional = min(notional, gross_headroom)

        if net_side_cap < 1.50:
            cur_net_same = (cur_long - cur_short) if ev["dir"] == "LONG" else (cur_short - cur_long)
            net_headroom = max(0.0, net_side_cap * eq - cur_net_same)
            if net_headroom <= 10.0:
                net_cap_blocks += 1
                continue
            if notional > net_headroom:
                notional = net_headroom
                net_cap_trims += 1

        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"],
        })
        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "LEG4_S4":
            recent_s4.append(ts)
        record_exposure()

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
    return {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "peak_gross_pct": round(max_gross_lev * 100.0, 1),
        "peak_long_pct": round(max_long_lev * 100.0, 1),
        "peak_short_pct": round(max_short_lev * 100.0, 1),
        "peak_net_long_pct": round(max_net_long_lev * 100.0, 1),
        "peak_net_short_pct": round(max_net_short_lev * 100.0, 1),
        "net_cap_trims": net_cap_trims,
        "net_cap_blocks": net_cap_blocks,
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 15: 1M EUPHORIA_S4 QUEUE-CLEARANCE & NET-DIRECTIONAL EXPOSURE AUDIT ===")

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

    grid_s4 = p4.build_daily_grid(OOS_START_MS, OOS_END_MS)
    tr_s4_15m, tr_s4_1m_touch, tr_s4_1m_q5, diag = scan_s4_all_modes(sym_cache)

    s4_standalone = []
    for label, trs in [
        ("S4-15M (Baseline 15m high > lim)", tr_s4_15m),
        ("S4-1M-TOUCH (1m high > lim + 1m SL order)", tr_s4_1m_touch),
        ("S4-1M-Q5 (1m >= 5 bps thru + 1m SL order)", tr_s4_1m_q5),
    ]:
        sr, ss, sb = p11.eval_standalone(trs, grid_s4, 25.0, 50.0, 120.0, seed=123)
        s4_standalone.append({
            "label": label,
            "REAL": {k: v for k, v in sr.items() if k != "daily_ret"},
            "STRESS": {k: v for k, v in ss.items() if k != "daily_ret"},
            "BRUTAL": {k: v for k, v in sb.items() if k != "daily_ret"},
        })

    print("\n=== 1. S4 NATIVE 1-MINUTE QUEUE-CLEARANCE DIAGNOSTICS ===")
    cov_pct = (100.0 * diag["covered_by_1m"] / diag["raw_15m_fills"]) if diag["raw_15m_fills"] else 0.0
    print(f"  15m S4 Fills: {diag['raw_15m_fills']} | 1m Coverage: {diag['covered_by_1m']}/{diag['raw_15m_fills']} ({cov_pct:.1f}%)")
    print(f"  Failed 1m TOUCH: {diag['failed_1m_touch']} | Failed 1m Q5 (5 bps thru): {diag['failed_1m_q5']}")
    print(f"  Same-Bar SL_FBAR: 15m={diag['sl_fbar_15m']} | 1m-TOUCH={diag['sl_fbar_1m_touch']} | 1m-Q5={diag['sl_fbar_1m_q5']} (new whipsaws={diag['new_sl_fbar_whipsaws_q5']}, resolved false 15m SL_FBAR={diag['resolved_false_sl_fbar_q5']})")

    print("\n=== 2. STANDALONE S4 GRANULARITY COMPARISON (seed=123) ===")
    print(f"{'S4 Execution Granularity':44s} | {'N':3s} | {'WR(S)':5s} | {'PF(S)':5s} | {'BE_bps':7s} | {'REAL':7s} | {'STR%':7s} | {'BRUT':7s} | {'MaxDD':6s}")
    print("-" * 112)
    for r in s4_standalone:
        sr, ss, sb = r["REAL"], r["STRESS"], r["BRUTAL"]
        print(f"{r['label']:44s} | {ss['n']:3d} | {ss['wr']:4.1f}% | {ss['pf']:5.2f} | {ss['be_bps']:+6.1f}b | {sr['net_pct']:+6.1f}% | {ss['net_pct']:+6.1f}% | {sb['net_pct']:+6.1f}% | {ss['max_dd']:5.2f}%")

    # 2. Reconstruct exact v10-A pool (`v9-UNIFIED-C3M2 + EX1-STRICT-5B`)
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

    # 3. Full Portfolio Evaluation across S4 1m Granularity + Net-Directional Caps
    configs = [
        ("V10-0: Control Anchor (S4-15M, Uncapped Net)",   tr_s4_15m,      1.50),
        ("V10-1M-T: S4-1M-TOUCH (Uncapped Net 150%)",     tr_s4_1m_touch, 1.50),
        ("V10-1M-Q5: S4-1M-Q5 5b (Uncapped Net 150%)",    tr_s4_1m_q5,    1.50),
        ("V10-Q5-N130: S4-1M-Q5 + 130% Net-Side Cap",     tr_s4_1m_q5,    1.30),
        ("V10-Q5-N115: S4-1M-Q5 + 115% Net-Side Cap",     tr_s4_1m_q5,    1.15),
        ("V10-Q5-N100: S4-1M-Q5 + 100% Net-Side Cap",     tr_s4_1m_q5,    1.00),
    ]

    port_res = []
    q5_mc_str = q5_mc_calm = q5_mc_120 = None

    for name, tr_s4, ncap in configs:
        rr = run_v10_stack_netcap(df_c3m2, tr_59_0, tr_s4, "REAL",   grid_v9, net_side_cap=ncap, seed=123)
        rs = run_v10_stack_netcap(df_c3m2, tr_59_0, tr_s4, "STRESS", grid_v9, net_side_cap=ncap, seed=123)
        rb = run_v10_stack_netcap(df_c3m2, tr_59_0, tr_s4, "BRUTAL", grid_v9, net_side_cap=ncap, seed=123)

        mc_str, mc_dd, mc_calm, mc_120, mc_ns, mc_nl = [], [], [], [], [], []
        for sd in range(100, 120):
            s_i = run_v10_stack_netcap(df_c3m2, tr_59_0, tr_s4, "STRESS", grid_v9, net_side_cap=ncap, seed=sd)
            b_i = run_v10_stack_netcap(df_c3m2, tr_59_0, tr_s4, "BRUTAL", grid_v9, net_side_cap=ncap, seed=sd)
            mc_str.append(s_i["net_pct"]); mc_dd.append(s_i["max_dd"]); mc_calm.append(s_i["calmar"]); mc_120.append(b_i["net_pct"])
            mc_ns.append(s_i["peak_net_short_pct"]); mc_nl.append(s_i["peak_net_long_pct"])

        if name.startswith("V10-1M-Q5:"):
            q5_mc_str, q5_mc_calm, q5_mc_120 = mc_str, mc_calm, mc_120
            vs_q5 = None
        elif q5_mc_str is not None:
            vs_q5 = [
                sum(1 for a, b in zip(mc_str, q5_mc_str) if a > b),
                sum(1 for a, b in zip(mc_calm, q5_mc_calm) if a > b),
                sum(1 for a, b in zip(mc_120, q5_mc_120) if a > b),
            ]
        else:
            vs_q5 = None

        port_res.append({
            "name": name, "net_side_cap_pct": int(round(ncap * 100)),
            "REAL": rr, "STRESS": rs, "BRUTAL": rb,
            "MC20": {
                "str_min_med_max": [round(float(np.min(mc_str)), 1), round(float(np.median(mc_str)), 1), round(float(np.max(mc_str)), 1)],
                "dd_med_max": [round(float(np.median(mc_dd)), 2), round(float(np.max(mc_dd)), 2)],
                "calm_med": round(float(np.median(mc_calm)), 2),
                "b120_med": round(float(np.median(mc_120)), 1),
                "peak_net_short_med_max": [round(float(np.median(mc_ns)), 1), round(float(np.max(mc_ns)), 1)],
                "peak_net_long_med_max": [round(float(np.median(mc_nl)), 1), round(float(np.max(mc_nl)), 1)],
                "vs_q5": vs_q5,
            },
        })

    print("\n=== 3. PORTFOLIO AUDIT: S4 1M QUEUE-CLEARANCE & NET-DIRECTIONAL CAPS (`seed=123`) ===")
    print(f"{'Configuration':46s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'BRUT':7s} | {'Gross':5s} | {'NetS':5s} | {'NetL':5s} | {'T/B':5s}")
    print("-" * 134)
    for r in port_res:
        rr, rs, rb = r["REAL"], r["STRESS"], r["BRUTAL"]
        tb = f"{rs['net_cap_trims']}/{rs['net_cap_blocks']}"
        print(f"{r['name']:46s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rs['sharpe']:+5.2f} | {rb['net_pct']:+6.1f}% | {rs['peak_gross_pct']:4.0f}% | {rs['peak_net_short_pct']:4.0f}% | {rs['peak_net_long_pct']:4.0f}% | {tb:5s}")

    print("\n=== 4. 20-SEED MONTE CARLO (`seeds 100..119`) ===")
    print(f"{'Configuration':46s} | {'STR Med [Min..Max]':23s} | {'DD Med [Max]':14s} | {'Calm':6s} | {'BRUT':7s} | {'NetS Max':8s} | {'NetL Max':8s} | {'vs Q5 (S/C/B)':13s}")
    print("-" * 142)
    for r in port_res:
        m = r["MC20"]
        vq = "BASE-Q5" if r["name"].startswith("V10-1M-Q5:") else ("—" if m["vs_q5"] is None else f"{m['vs_q5'][0]}/{m['vs_q5'][1]}/{m['vs_q5'][2]}")
        print(f"{r['name']:46s} | {m['str_min_med_max'][1]:+6.1f}% [{m['str_min_med_max'][0]:+5.1f}..{m['str_min_med_max'][2]:+5.1f}] | {m['dd_med_max'][0]:5.2f}% [{m['dd_med_max'][1]:5.2f}] | {m['calm_med']:+6.2f} | {m['b120_med']:+6.1f}% | {m['peak_net_short_med_max'][1]:6.1f}% | {m['peak_net_long_med_max'][1]:6.1f}% | {vq:13s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"s4_1m_diagnostics": diag, "s4_standalone": s4_standalone, "portfolio": port_res}, f, indent=2)

    # Write Markdown Audit Report
    v0 = port_res[0]
    vq5 = port_res[2]
    lines = [
        "# Red-Team Part 15: Native 1-Minute `EUPHORIA_S4` Queue-Clearance & Net-Directional Exposure Audit",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, isolated `token_scanner_cache_red/`.  ",
        "**Objective:** Verify whether `EUPHORIA_S4` (`+0.25*ATR14`, `4h` TTL) survives native 1-minute bar replay with strict `5 bps` queue clearance and minute-by-minute SL ordering—and audit whether capping single-direction net exposure (`100%`, `115%`, `130%` vs. `150%` uncapped) improves `v10-A` tail risk.",
        "",
        "## 1. Native 1-Minute `EUPHORIA_S4` Granularity & Queue-Clearance Diagnostics",
        "",
        f"- **1m Bar Coverage on `15m` S4 Fills:** `{diag['covered_by_1m']}/{diag['raw_15m_fills']}` (`{cov_pct:.1f}%`)",
        f"- **Failed Exact 1m Touch (`high > lim_px`):** `{diag['failed_1m_touch']}` | **Failed Strict `5 bps` Queue Clearance (`high >= lim_px * 1.0005`):** `{diag['failed_1m_q5']}`",
        f"- **Same-Bar `SL_FBAR` Whipsaws:** `15m` = `{diag['sl_fbar_15m']}` | `1m-TOUCH` = `{diag['sl_fbar_1m_touch']}` | `1m-Q5` = `{diag['sl_fbar_1m_q5']}` (new intra-bar whipsaws = `{diag['new_sl_fbar_whipsaws_q5']}`, false pessimistic 15m `SL_FBAR` resolved on 1m = `{diag['resolved_false_sl_fbar_q5']}`)",
        "",
        "| S4 Execution Granularity | N | WR (STR) | PF (STR) | Breakeven | REAL (25b) | STRESS (50b) | BRUTAL (120b) | MaxDD (STR) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in s4_standalone:
        sr, ss, sb = r["REAL"], r["STRESS"], r["BRUTAL"]
        lines.append(
            f"| {r['label']} | {ss['n']} | {ss['wr']:.1f}% | {ss['pf']:.2f} | {ss['be_bps']:+.1f}b | "
            f"{sr['net_pct']:+.1f}% | {ss['net_pct']:+.1f}% | {sb['net_pct']:+.1f}% | {ss['max_dd']:.2f}% |"
        )

    lines += [
        "",
        "## 2. Full `v10-A` Portfolio Audit: `1m` Queue Clearance & Net-Directional Exposure Caps (`seed=123`)",
        "",
        "| Configuration | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | Peak Gross | Peak Net-S | Peak Net-L | Net Cap T/B |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in port_res:
        rr, rs, rb = r["REAL"], r["STRESS"], r["BRUTAL"]
        lines.append(
            f"| {r['name']} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
            f"{rs['calmar']:+.2f} | {rs['sharpe']:+.2f} | {rb['net_pct']:+.1f}% | {rs['peak_gross_pct']:.0f}% | "
            f"{rs['peak_net_short_pct']:.0f}% | {rs['peak_net_long_pct']:.0f}% | {rs['net_cap_trims']}/{rs['net_cap_blocks']} |"
        )

    lines += [
        "",
        "## 3. 20-Seed Monte Carlo Stability (`seeds 100..119`)",
        "",
        "| Configuration | STRESS Med [Min .. Max] | MaxDD Med [Max] | Calmar Med | BRUTAL Med | Peak Net-S Med [Max] | Peak Net-L Med [Max] | Wins vs Q5 (STR/Calm/BRUT) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in port_res:
        m = r["MC20"]
        vq = "**BASE-Q5**" if r["name"].startswith("V10-1M-Q5:") else ("—" if m["vs_q5"] is None else f"**{m['vs_q5'][0]}/20 / {m['vs_q5'][1]}/20 / {m['vs_q5'][2]}/20**")
        lines.append(
            f"| {r['name']} | {m['str_min_med_max'][1]:+.1f}% [{m['str_min_med_max'][0]:+.1f}% .. {m['str_min_med_max'][2]:+.1f}%] | "
            f"{m['dd_med_max'][0]:.2f}% [{m['dd_med_max'][1]:.2f}%] | {m['calm_med']:+.2f} | {m['b120_med']:+.1f}% | "
            f"{m['peak_net_short_med_max'][0]:.1f}% [{m['peak_net_short_med_max'][1]:.1f}%] | "
            f"{m['peak_net_long_med_max'][0]:.1f}% [{m['peak_net_long_med_max'][1]:.1f}%] | {vq} |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
