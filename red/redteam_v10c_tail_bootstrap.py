#!/usr/bin/env python3
"""
RED-TEAM PART 20: `v10-C` Candidate Tail-Risk & Stagnation-Exit Audit
(2,000-Trial Moving Block Bootstrap: `V10B-0` vs `V10B+SL48` vs `V10B+SL48-STAG24` vs `V10B+BOTH`)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server, never touches port 3040 / 3045, and keeps sealed
`v10-B` untouched as the control anchor.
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
CAND_FLIPS_SL_PATH = os.path.join(OUT_DIR, "flips_sl_oos_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "v10c_tail_bootstrap_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_TAIL_BOOTSTRAP_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p5 = SourceFileLoader("p5", os.path.join(OUT_DIR, "redteam_block_bootstrap.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p9 = SourceFileLoader("p9", os.path.join(OUT_DIR, "redteam_exec_hybrid.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()
p16 = SourceFileLoader("p16", os.path.join(OUT_DIR, "redteam_v10_n100_makertp.py")).load_module()
p17 = SourceFileLoader("p17", os.path.join(OUT_DIR, "redteam_v10_funding_carry.py")).load_module()
p19 = SourceFileLoader("p19", os.path.join(OUT_DIR, "redteam_flips_sl_1m_audit.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT


def sim_1m_sl48_with_stagnation(
    cands,
    bars_by_sym: dict,
    fund_merged_by_sym: dict,
    *,
    lim_atr: float = 0.50,
    max_h: int = 48,
    stag_h: int = 24,
    stag_min_ret_pct: float = 3.0,
    sl_d: float = 0.12,
    tp_d: float = 0.25,
    ttl_min: int = 240,
    entry_q_bps: float = 5.0,
    tp_q_bps: float = 5.0,
    sl_slip: float = 0.02,
):
    """Native 1m replay of `SL_V0_48H_LIM_0.5ATR` with causal `24h < +3.0%` stagnation exit."""
    trades = []
    n_stag_exits = 0
    q_entry_mult = 1.0 - (entry_q_bps / 10_000.0)
    q_tp_mult = 1.0 + (tp_q_bps / 10_000.0)

    for c in cands:
        sym = c["sym"]
        bars = bars_by_sym.get(sym, [])
        if not bars:
            continue
        fts_all, fpref_all, _, _ = fund_merged_by_sym[sym]

        base_ts = int(c["eTs"])
        ts_arr = [int(b[0]) for b in bars]
        t0_idx = int(np.searchsorted(ts_arr, base_ts, side="left"))
        if t0_idx >= len(bars) or int(bars[t0_idx][0]) > base_ts + 5 * M1_MS:
            continue

        ref_px = float(bars[t0_idx][1])
        if not (ref_px > 0):
            continue
        pb = min(0.08, float(c["atrFrac"]) * lim_atr)
        lim_px = ref_px * (1.0 - pb)

        active_start_ts = int(bars[t0_idx][0]) + M1_MS
        wait_end_ts = active_start_ts + ttl_min * M1_MS

        f_idx = -1
        for i in range(t0_idx + 1, len(bars)):
            bt = int(bars[i][0])
            if bt >= wait_end_ts:
                break
            if float(bars[i][3]) <= lim_px * q_entry_mult:
                f_idx = i
                break
        if f_idx < 0:
            continue

        e_ts = int(bars[f_idx][0])
        e_px = lim_px
        stop_px = e_px * (1.0 - sl_d)
        tp_px = e_px * (1.0 + tp_d)
        stag_ts = e_ts + stag_h * HOUR_MS
        end_ms = e_ts + max_h * HOUR_MS

        raw_ret_0b = None
        exit_ts = end_ms
        rsn = "TIME"
        is_maker_tp = False
        stag_checked = False
        last_b = bars[f_idx]

        for i in range(f_idx, len(bars)):
            b = bars[i]
            bt = int(b[0])
            if bt >= end_ms:
                break
            last_b = b
            o, h, l, cl = float(b[1]), float(b[2]), float(b[3]), float(b[4])

            if l <= stop_px:
                f_acc = -p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
                ref_o = stop_px if i == f_idx else o
                xp = min(stop_px, ref_o) * (1.0 - sl_slip)
                raw_ret_0b = max(-100.0, ((xp - e_px) / e_px) * 100.0 + f_acc)
                exit_ts = bt + M1_MS
                rsn = "SL"
                break

            if h >= tp_px * q_tp_mult:
                f_acc = -p1.fsum(fts_all, fpref_all, e_ts, bt) * 100.0
                raw_ret_0b = tp_d * 100.0 + f_acc
                exit_ts = bt + M1_MS
                rsn = "TP"
                is_maker_tp = True
                break

            if (not stag_checked) and bt >= stag_ts:
                stag_checked = True
                cur_ret = ((cl - e_px) / e_px) * 100.0
                if cur_ret < stag_min_ret_pct:
                    f_acc = -p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
                    raw_ret_0b = max(-100.0, cur_ret + f_acc)
                    exit_ts = bt + M1_MS
                    rsn = "STAG24"
                    n_stag_exits += 1
                    break

        if raw_ret_0b is None:
            bt = int(last_b[0])
            f_end = -p1.fsum(fts_all, fpref_all, e_ts, bt + M1_MS) * 100.0
            raw_ret_0b = max(-100.0, ((float(last_b[4]) - e_px) / e_px) * 100.0 + f_end)
            exit_ts = bt + M1_MS
            rsn = "TIME"

        ym = datetime.fromtimestamp(e_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
        trades.append({
            "sym": sym, "sig_ts": int(c["sigTs"]), "ts": e_ts, "exit_ts": exit_ts, "ym": ym,
            "raw_ret_0b": raw_ret_0b, "is_maker_tp": is_maker_tp, "rsn": rsn,
            "fund_bps": round(-p1.fsum(fts_all, fpref_all, e_ts, exit_ts) * 10_000.0, 2),
        })
    return trades, n_stag_exits


def run_with_daily_eq(df_pool, trades_59, trades_s4_mtp, extra_legs, regime, grid, seed=123):
    """Exact `v10-B` + optional extra legs returning full `daily_eq` and monthly PnL."""
    rng = np.random.default_rng(seed)
    fees = FEE_SCHED[regime]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    f_59_pct = fees["inv59"] / 100.0
    f_s4_pct = fees["inv59"] / 100.0
    mtp_save_pct = MAKER_TP_SAVING_PCT[regime]

    df_s = df_pool[np.isfinite(df_pool["ret_stag0"])].copy()
    events = []
    for row in df_s.itertuples():
        is_l = (row.side == "LONG")
        prio = 0 if (is_l and row.is_btc_flush == 1) else 1
        ov = float(getattr(row, "poker_overlay_mult", 1.0))
        base_mult = ((1.40 if row.is_deep_flush == 1 else 0.85) if is_l else 1.50) * ov
        info = getattr(row, "EX1_S5_MTP")
        if info is None or not info["active"]:
            continue
        base_fee = f_maker_pct if info["is_maker_t1"] else f_taker_pct
        tp_credit = mtp_save_pct if info.get("is_maker_tp", False) else 0.0
        net_ret = max(-100.0, info["r0_t1"] - base_fee + tp_credit)
        eb = max(1, int(info["eb"]))
        events.append({
            "ts": int(row.ts), "prio": prio, "tie": float(rng.random()),
            "src": "H2B_F3", "sym": row.sym, "side": "LONG" if is_l else "SQ_BLEED",
            "dir": "LONG" if is_l else "SHORT", "ym": row.ym, "mult": base_mult,
            "exit_ts": int(row.ts) + eb * M15_MS, "ret": net_ret,
            "bucket": "FLUSH_L" if is_l else "SQ_BLEED",
        })

    for tr in trades_59:
        events.append({
            "ts": int(tr["ts"]), "prio": 0, "tie": float(rng.random()),
            "src": "SLOT59", "sym": tr["sym"], "side": "INV8H", "dir": "LONG", "ym": tr["ym"],
            "mult": 1.50, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct), "bucket": "INV8H",
        })

    for tr in trades_s4_mtp:
        tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
        events.append({
            "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
            "src": "LEG4_S4", "sym": tr["sym"], "side": "SHORT", "dir": "SHORT", "ym": tr["ym"],
            "mult": 1.0, "exit_ts": int(tr["exit_ts"]),
            "ret": max(-100.0, tr["raw_ret_0b"] - f_s4_pct + tp_credit), "bucket": "EUPHORIA_S4",
        })

    for bname, tr_list, mult in extra_legs:
        for tr in tr_list:
            tp_credit = mtp_save_pct if tr.get("is_maker_tp", False) else 0.0
            events.append({
                "ts": int(tr["ts"]), "prio": 1, "tie": float(rng.random()),
                "src": bname, "sym": tr["sym"], "side": bname, "dir": "LONG", "ym": tr["ym"],
                "mult": mult, "exit_ts": int(tr["exit_ts"]),
                "ret": max(-100.0, tr["raw_ret_0b"] - f_59_pct + tp_credit), "bucket": bname,
            })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, recent_extra = [], [], [], [], {}
    exec_rets, m_pnl = [], {}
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
        elif ev["src"] != "SLOT59":
            lst = [t for t in recent_extra.get(ev["src"], []) if ts - t < 4 * HOUR_MS]
            if len(lst) >= 2:
                continue
            recent_extra[ev["src"]] = lst

        orig_notional = (eq / 10.0) * ev["mult"]
        cur_long = sum(p["notional"] for p in active if p["dir"] == "LONG")
        cur_short = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        notional = min(orig_notional, max(0.0, 1.50 * eq - (cur_long + cur_short)))
        cur_net_same = (cur_long - cur_short) if ev["dir"] == "LONG" else (cur_short - cur_long)
        net_headroom = max(0.0, 1.00 * eq - cur_net_same)
        if net_headroom <= 10.0:
            continue
        notional = min(notional, net_headroom)
        if notional <= 10.0:
            continue

        active.append({
            "sym": ev["sym"], "bucket": ev["bucket"], "dir": ev["dir"],
            "exit_ts": ev["exit_ts"], "notional": notional, "ret": ev["ret"], "ym": ev["ym"],
        })
        if ev["src"] == "H2B_F3":
            (recent_l if ev["side"] == "LONG" else recent_s).append(ts)
        elif ev["src"] == "LEG4_S4":
            recent_s4.append(ts)
        elif ev["src"] != "SLOT59":
            recent_extra.setdefault(ev["src"], []).append(ts)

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
    eq_full = np.concatenate([[1000.0], daily_eq])
    dr = np.diff(eq_full) / np.maximum(1.0, eq_full[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    q4_25_usd = round(sum(v for k, v in m_pnl.items() if k <= "2025-12"), 1)
    worst_5d_pct = round(float(min(
        ((eq_full[i + 5] - eq_full[i]) / max(1.0, eq_full[i])) * 100.0
        for i in range(len(eq_full) - 5)
    )), 2)

    return {
        "n": len(arr), "pf": round(pf, 2), "net_pct": round(net_pct, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "q4_25_usd": q4_25_usd,
        "worst_day_pct": round(float(dr.min() * 100.0), 2),
        "worst_5d_pct": worst_5d_pct,
        "dr": dr,
    }


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 20: v10-C CANDIDATE TAIL-RISK & STAGNATION-EXIT AUDIT ===")

    # 1. Load FLIP_SHORT & STRONG_LONG candidates + 1m bars + merged funding
    raw_fs = json.load(open(CAND_FLIPS_SL_PATH))
    flips_cands = raw_fs["flipShort"]
    sl_cands = raw_fs["strongLong"]

    yms_fs = {}
    for c in flips_cands + sl_cands:
        tc = int(c["eTs"])
        s = yms_fs.setdefault(c["sym"], set())
        for d_h in (0, 24, 56):
            s.add(datetime.fromtimestamp((tc + d_h * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_fs = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_fs.items()}
    fund_fs = {sym: p17.load_funding_merged(sym) for sym in yms_fs}

    flips_q5, _ = p19.sim_1m_long_limit_audit(flips_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0)
    sl48_raw, _ = p19.sim_1m_long_limit_audit(sl_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0)
    sl48_stag24, n_stag = sim_1m_sl48_with_stagnation(sl_cands, bars_fs, fund_fs, lim_atr=0.50, max_h=48, stag_h=24, stag_min_ret_pct=3.0, sl_d=0.12, tp_d=0.25)

    st_raw = p19.summarize_standalone(sl48_raw, "STRESS")
    st_raw_b = p19.summarize_standalone(sl48_raw, "BRUTAL")
    st_stag = p19.summarize_standalone(sl48_stag24, "STRESS")
    st_stag_b = p19.summarize_standalone(sl48_stag24, "BRUTAL")

    print("\n=== 1. SL48 24h < +3.0% STAGNATION-EXIT ABLATION (Standalone 1m-Q5) ===")
    print(f"  SL48-RAW    : N={st_raw['n']} WR={st_raw['wr']}% PF={st_raw['pf']} STR={st_raw['avg_pct']:+.2f}% BRU={st_raw_b['avg_pct']:+.2f}% Ex3C={st_raw['ex3c_avg']:+.2f}% Fund={st_raw['mean_fund_bps']:+.1f}b | {st_raw['eras']}")
    print(f"  SL48-STAG24 : N={st_stag['n']} (stagExits={n_stag}) WR={st_stag['wr']}% PF={st_stag['pf']} STR={st_stag['avg_pct']:+.2f}% BRU={st_stag_b['avg_pct']:+.2f}% Ex3C={st_stag['ex3c_avg']:+.2f}% Fund={st_stag['mean_fund_bps']:+.1f}b | {st_stag['eras']}")

    # 2. Reconstruct exact sealed v10-B pool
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

    _, tr_s4_q5_mtp = p16.scan_s4_1m_q5_with_makertp(sym_cache)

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

    p16.enrich_ex1_and_makertp_for_pool(df_c3m2)
    grid = p4.build_daily_grid(int(df_c3m2["ts"].min()), int(df_c3m2["ts"].max()))
    years = max(1.0, (grid[-1] - grid[0]) / DAY_MS) / 365.0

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

    # 3. Run 4 Candidates across REAL / STRESS / BRUTAL + 2,000-trial Moving Block Bootstrap (5d / 10d)
    candidates = [
        ("V10B-0 (Control)",         []),
        ("V10B+SL48-RAW (1.0x)",     [("SL48_LIM", sl48_raw, 1.0)]),
        ("V10B+SL48-STAG24 (1.0x)",  [("SL48_STAG24", sl48_stag24, 1.0)]),
        ("V10B+BOTH-RAW (1.0x/1.0x)",[("SL48_LIM", sl48_raw, 1.0), ("FLIPS_INV8H", flips_q5, 1.0)]),
    ]

    summary = {}
    print("\n=== 2. ANCHOR & Q4_25 / CRASH-WAVE DIAGNOSTICS (`STRESS`, seed=123) ===")
    print(f"{'Candidate':28s} | {'N':3s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'Shrp':5s} | {'BRUT%':7s} | {'Q4_25$':8s} | {'Wst1d':6s} | {'Wst5d':6s}")
    print("-" * 114)

    for cname, ex in candidates:
        summary[cname] = {"anchors": {}, "bootstrap": {}}
        for regime in ("REAL", "STRESS", "BRUTAL"):
            res = run_with_daily_eq(df_c3m2, tr_59, tr_s4_q5_mtp, ex, regime, grid, seed=123)
            dr = res.pop("dr")
            summary[cname]["anchors"][regime] = res
            summary[cname]["bootstrap"][regime] = {
                f"B{bsz}": p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)
                for bsz in (5, 10)
            }
        a_s = summary[cname]["anchors"]["STRESS"]
        a_b = summary[cname]["anchors"]["BRUTAL"]
        print(
            f"{cname:28s} | {a_s['n']:3d} | {a_s['net_pct']:+6.1f}% | {a_s['max_dd']:5.2f}% | {a_s['calmar']:+6.2f} | "
            f"{a_s['sharpe']:+5.2f} | {a_b['net_pct']:+6.1f}% | ${a_s['q4_25_usd']:+7.1f} | {a_s['worst_day_pct']:+5.2f}% | {a_s['worst_5d_pct']:+5.2f}%"
        )

    print("\n=== 3. 2,000-TRIAL MOVING BLOCK BOOTSTRAP COMPARISON (STRESS & BRUTAL, 5d / 10d Blocks) ===")
    print(f"{'Candidate':28s} | {'Tier/Blk':11s} | {'P(>0)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}")
    print("-" * 112)
    for cname, _ in candidates:
        for regime in ("STRESS", "BRUTAL"):
            for bsz in (5, 10):
                b = summary[cname]["bootstrap"][regime][f"B{bsz}"]
                print(
                    f"{cname:28s} | {regime:6s} {bsz:2d}d  | {b['prob_profit_pct']:5.1f}% | "
                    f"{b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%"
                )

    with open(OUT_JSON, "w") as f:
        json.dump({
            "sl48_stagnation_ablation": {"raw": st_raw, "raw_brutal": st_raw_b, "stag24": st_stag, "stag24_brutal": st_stag_b, "n_stag_exits": n_stag},
            "candidates": summary,
        }, f, indent=2)

    md = [
        "# Red-Team Part 20: `v10-C` Candidate Tail-Risk & Stagnation-Exit Audit (2,000-Trial MBB)",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native 1m `Q5` queue clearance & `TP-Q5`, 100% real `1h/4h/8h` perpetual funding settlements.  ",
        "**Resampling Protocol:** 2,000-trial Moving Block Bootstrap (`5-day` and `10-day` contiguous blocks preserving crash-wave correlation).",
        "",
        "## 1. `SL48` `24h < +3.0%` Causal Stagnation-Exit Ablation (Standalone `1M-Q5`)",
        "",
        "| Variant | N | Stag Exits | WR% | PF | STRESS | BRUTAL | Ex-Top3C | Mean Funding | Eras (`STRESS`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :--- |",
        f"| `SL48-RAW` (48h hold) | {st_raw['n']} | 0 | {st_raw['wr']}% | {st_raw['pf']} | {st_raw['avg_pct']:+.2f}% | {st_raw_b['avg_pct']:+.2f}% | {st_raw['ex3c_avg']:+.2f}% | {st_raw['mean_fund_bps']:+.1f}b | Q4_25 {st_raw['eras']['Q4_25']} / H1_26 {st_raw['eras']['H1_26']} / H2_26 {st_raw['eras']['H2_26']} |",
        f"| `SL48-STAG24` (`24h < +3%`) | {st_stag['n']} | {n_stag} | {st_stag['wr']}% | {st_stag['pf']} | {st_stag['avg_pct']:+.2f}% | {st_stag_b['avg_pct']:+.2f}% | {st_stag['ex3c_avg']:+.2f}% | {st_stag['mean_fund_bps']:+.1f}b | Q4_25 {st_stag['eras']['Q4_25']} / H1_26 {st_stag['eras']['H1_26']} / H2_26 {st_stag['eras']['H2_26']} |",
        "",
        "## 2. Anchor & Crash-Wave Diagnostics (`STRESS`, `seed=123`)",
        "",
        "| Candidate | N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL | `Q4_25` PnL ($) | Worst 1d | Worst 5d |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for cname, _ in candidates:
        ar, a_s, a_b = summary[cname]["anchors"]["REAL"], summary[cname]["anchors"]["STRESS"], summary[cname]["anchors"]["BRUTAL"]
        md.append(
            f"| **{cname}** | {a_s['n']} | {ar['net_pct']:+.1f}% | {a_s['net_pct']:+.1f}% | {a_s['max_dd']:.2f}% | "
            f"{a_s['calmar']:+.2f} | {a_s['sharpe']:+.2f} | {a_b['net_pct']:+.1f}% | ${a_s['q4_25_usd']:+.1f} | "
            f"{a_s['worst_day_pct']:+.2f}% | {a_s['worst_5d_pct']:+.2f}% |"
        )

    md += [
        "",
        "## 3. 2,000-Trial Moving Block Bootstrap (`STRESS` & `BRUTAL`, `5d` & `10d` Blocks)",
        "",
        "| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25% Kill-Switch) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for cname, _ in candidates:
        for regime in ("STRESS", "BRUTAL"):
            for bsz in (5, 10):
                b = summary[cname]["bootstrap"][regime][f"B{bsz}"]
                md.append(
                    f"| **{cname}** | {regime} `{bsz}d` | {b['prob_profit_pct']:.1f}% | {b['net_p05']:+.1f}% | {b['net_p50']:+.1f}% | "
                    f"{b['dd_p50']:.1f}% | {b['dd_p95']:.1f}% | {b['dd_p99']:.1f}% | **{b['prob_dd_gt_25_pct']:.2f}%** |"
                )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
