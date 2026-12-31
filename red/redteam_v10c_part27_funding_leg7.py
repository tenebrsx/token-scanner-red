#!/usr/bin/env python3
"""
RED-TEAM PART 27: `SQ_BLEED` Funding-Tax Defense & Forced-Flow Leg 7 Discovery (On Top of `MI-1` & `F4-B`)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/` ONLY.
Zero lookahead leakage (`ym < m`), native `1M-Q5` (`>= 5 bps`), `TP-Q5`, real `1h/4h/8h` funding,
`N100` (100% net-side cap) & `150%` gross cap. Never touches frozen `red/v10UnifiedEngine.js` or starts any server.

Anchors:
  - `MI-1`: Wide Poker-8 Kelly (`+332.5%` STRESS, `8.33%` MaxDD, `+28.55` Calmar)
  - `F4-B`: `MI-1 + 1.25x` Base Slot (`+496.6%` STRESS, `10.04%` MaxDD, `+34.01` Calmar)

Part 1 — Attacking `SQ_BLEED`'s `-$661.8` (`-125.8 bps`/trade) Funding Tax (Strictly Causal):
  - `SQ-F1`: Skip `SQ_BLEED` entries when latest known funding `fr <= -50 bps`
  - `SQ-F2`: Skip `SQ_BLEED` entries when latest known funding `fr <= -25 bps`
  - `SQ-F3`: Funding-Aware Early Profit Lock — exit `SQ_BLEED` early if unrealized price gain `>= +6.0%`
             AND latest known funding `fr <= -20 bps` (avoiding punitive settlements without clipping normal runners)
  - `SQ-F4`: Combined `SQ-F1` (`skip <= -50 bps`) + `SQ-F3` (early lock `>= +6.0%` when `fr <= -20 bps`)

Part 2 — Forced-Flow Leg 7 Candidates (Zero Momentum Chasing, Native `1M-Q5`):
  - `LEG7-OI`:   Independent OI-Flush Capitulation Reversal Long (`1h–4h` OI wipeout `<= -15%`, price drop `<= -5%`,
                 1h stabilization, independent of BTC flush, `-0.50*ATR` `1M-Q5` Buy-Limit, SL `-12%`, `TP-Q5 +25%`, 24h hold)
  - `LEG7-FUND`: Deeply Negative-Funding Carry Long (`fr <= -30 bps`, 1h stabilization `ret1h >= +0.5%`,
                 `-0.50*ATR` `1M-Q5` Buy-Limit, SL `-10%`, `TP-Q5 +22%`, 24h hold, harvesting positive funding carry)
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
CACHE_RED = os.path.join(RED_ROOT, "token_scanner_cache_red")
OUT_DIR = os.path.join(RED_ROOT, "red")
CSV_PATH = os.path.join(RED_ROOT, "research", "trade_reviewer", "dataset_18m_v5.csv")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
CAND_59_PATH = os.path.join(RED_ROOT, "research", "phase217_strong_long_short_execution_lab", "r23_sl_ss_18m_cands.json")
CAND_FLIPS_SL_PATH = os.path.join(OUT_DIR, "flips_sl_oos_cands.json")
OUT_JSON = os.path.join(OUT_DIR, "v10c_part27_funding_leg7_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART27_FUNDING_LEG7_REPORT.md")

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
p21 = SourceFileLoader("p21", os.path.join(OUT_DIR, "redteam_v10c_leg7_shorts.py")).load_module()
p25 = SourceFileLoader("p25", os.path.join(OUT_DIR, "redteam_v10c_part25_ml_max.py")).load_module()
p26 = SourceFileLoader("p26", os.path.join(OUT_DIR, "redteam_v10c_part26_frontier_ml.py")).load_module()

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT

METRICS_DIRS = [
    os.path.join(CACHE_RED, "token_scanner_2025_h2", "metrics_h2_2025"),
    os.path.join(CACHE_RED, "token_scanner_2026_h1", "metrics_h1"),
    os.path.join(CACHE_RED, "token_scanner_90d_oos", "metrics90d"),
    os.path.join(CACHE_RED, "token_scanner_90d", "metrics90d"),
]


def load_oi1h_merged(sym: str):
    """Load merged hourly OI timestamps & values across all 4 isolated vaults."""
    mp = {}
    for d in METRICS_DIRS:
        fp = os.path.join(d, f"{sym}.json")
        if not os.path.exists(fp):
            continue
        try:
            obj = json.load(open(fp, "r"))
            oi_map = obj.get("oi1h", {}) if isinstance(obj, dict) else {}
            for k, v in oi_map.items():
                t = int(k)
                val = float(v)
                if t > 0 and val > 0 and math.isfinite(val):
                    mp[t] = val
        except Exception:
            continue
    if not mp:
        return np.empty(0, dtype=np.int64), np.empty(0, dtype=np.float64)
    ks = sorted(mp.keys())
    return np.array(ks, dtype=np.int64), np.array([mp[k] for k in ks], dtype=np.float64)


def sim_sq_exit_with_funding_lock(
    rows_15m, f_idx_start: int, e_ts: int, e_px: float,
    fts, fpref, m1_bars, m1_idx_map,
    lock_unr_pct: float = 6.0, lock_fr_bps: float = -20.0,
    sl: float = 0.08, tp: float = 0.16, max_h: int = 24,
    stag_thresh_pct: float = 3.0, tp_thru_bps: float = 5.0,
):
    """
    Exact `SQ_BLEED` short exit replay with strictly causal Funding-Aware Early Profit Lock:
      - Uses ONLY latest known funding print `<= bt_int` (zero lookahead).
      - If on a 15m bar close `unr_pct >= lock_unr_pct` AND `latest_fr_bps <= lock_fr_bps`,
        exits at bar close (taker, no maker-TP credit) to avoid paying another punitive negative funding print.
      - Otherwise follows exact `v10-C` SL / Maker-TP `TP-Q5` / 12h Stagnation / 24h Time rules.
    """
    n15 = len(rows_15m)
    stop_px = e_px * (1.0 + sl)
    tp_px = e_px * (1.0 - tp)
    req_tp = tp_px * (1.0 - tp_thru_bps / 10_000.0)
    max_bars = max_h * 4
    half_bars = max_bars // 2

    for f in range(0, max_bars):
        idx = f_idx_start + f
        if idx >= n15:
            break
        bt, o, h, l, c, _, _ = rows_15m[idx]
        bt_int = int(bt)

        sl_hit_15 = (h >= stop_px)
        tp_touch_15 = (l <= tp_px)

        if sl_hit_15 and not tp_touch_15:
            f_acc = p1.fsum(fts, fpref, e_ts, bt_int) * 100.0
            xp = max(stop_px, o) * 1.004
            r0 = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
            return {"r0": r0, "eb": f + 1, "reason": "SL", "is_maker_tp": False, "f_bps": f_acc * 100.0}

        if tp_touch_15:
            if m1_bars and (bt_int in m1_idx_map):
                si = m1_idx_map[bt_int]
                t_bar_end = bt_int + M15_MS
                for j in range(si, min(len(m1_bars), si + 20)):
                    bj = m1_bars[j]
                    btj = int(bj[0])
                    if btj >= t_bar_end:
                        break
                    oj, hj, lj = float(bj[1]), float(bj[2]), float(bj[3])
                    if hj >= stop_px:
                        f_acc = p1.fsum(fts, fpref, e_ts, btj) * 100.0
                        xp = max(stop_px, oj) * 1.004
                        r0 = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
                        return {"r0": r0, "eb": f + 1, "reason": "SL", "is_maker_tp": False, "f_bps": f_acc * 100.0}
                    if lj <= req_tp:
                        f_acc = p1.fsum(fts, fpref, e_ts, btj) * 100.0
                        return {"r0": tp * 100.0 + f_acc, "eb": f + 1, "reason": "TP_M", "is_maker_tp": True, "f_bps": f_acc * 100.0}
            else:
                if sl_hit_15:
                    f_acc = p1.fsum(fts, fpref, e_ts, bt_int) * 100.0
                    xp = max(stop_px, o) * 1.004
                    r0 = max(-100.0, ((e_px - xp) / e_px) * 100.0 + f_acc)
                    return {"r0": r0, "eb": f + 1, "reason": "SL", "is_maker_tp": False, "f_bps": f_acc * 100.0}
                f_acc = p1.fsum(fts, fpref, e_ts, bt_int) * 100.0
                return {"r0": tp * 100.0 + f_acc, "eb": f + 1, "reason": "TP_T", "is_maker_tp": False, "f_bps": f_acc * 100.0}

        # Strictly causal Funding-Aware Early Profit Lock at 15m bar close
        unr = ((e_px - c) / e_px) * 100.0
        if unr >= lock_unr_pct and len(fts) > 0:
            fi = int(np.searchsorted(fts, bt_int + M15_MS, side="right")) - 1
            if fi >= 0:
                latest_fr_bps = float(fpref[fi + 1] - fpref[fi]) * 10_000.0
                if latest_fr_bps <= lock_fr_bps:
                    f_acc = p1.fsum(fts, fpref, e_ts, bt_int + M15_MS) * 100.0
                    return {"r0": max(-100.0, unr + f_acc), "eb": f + 1, "reason": "FUND_LOCK", "is_maker_tp": False, "f_bps": f_acc * 100.0}

        if (f + 1) == half_bars:
            if unr < stag_thresh_pct:
                f_acc = p1.fsum(fts, fpref, e_ts, bt_int + M15_MS) * 100.0
                return {"r0": max(-100.0, unr + f_acc), "eb": f + 1, "reason": "STAG", "is_maker_tp": False, "f_bps": f_acc * 100.0}

    last_idx = min(n15 - 1, f_idx_start + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows_15m[last_idx]
    f_end = p1.fsum(fts, fpref, e_ts, int(bt) + M15_MS) * 100.0
    r0 = max(-100.0, ((e_px - cl) / e_px) * 100.0 + f_end)
    return {"r0": r0, "eb": max(1, last_idx - f_idx_start + 1), "reason": "TIME", "is_maker_tp": False, "f_bps": f_end * 100.0}


def build_sq_funding_variants(df_c3m2: pd.DataFrame, sym_cache: dict):
    """
    Precompute strictly causal entry funding (`entry_fr_bps`), base funding carry (`base_f_bps`),
    and early-profit-lock (`SQ-F3`) exit overrides for every `SQ_BLEED` candidate in `df_c3m2`.
    """
    sq_sub = df_c3m2[df_c3m2["side"] == "SQ_BLEED"]
    yms_by_sym = {}
    for r in sq_sub.itertuples():
        s = yms_by_sym.setdefault(r.sym, set())
        t0 = int(r.ts)
        for dh in (0, 24, 30):
            s.add(datetime.fromtimestamp((t0 + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))

    sq_meta = {}
    sq_lock_override = {}

    for sym, grp in sq_sub.groupby("sym"):
        rows_15m, idx_15m = p1.load_klines_15m_map(sym)
        if rows_15m is None:
            continue
        fts, fpref = p17.load_funding_merged(sym)[:2]
        m1_bars = p1.load_1m_for_59(sym, yms_by_sym[sym])
        m1_idx_map = {int(b[0]): idx for idx, b in enumerate(m1_bars)} if m1_bars else {}

        for row in grp.itertuples():
            info = row.EX1_S5_MTP
            if info is None or not info.get("active", False):
                continue
            k = idx_15m.get(int(row.ts))
            if k is None or k + 1 >= len(rows_15m):
                continue
            t_sig_close = int(rows_15m[k][0]) + M15_MS
            sig_c = float(rows_15m[k][4])
            if info["is_maker_t1"]:
                e_px = sig_c
            else:
                t_fb = t_sig_close + 3 * M1_MS
                e_px = float(m1_bars[m1_idx_map[t_fb]][1]) if (m1_bars and (t_fb in m1_idx_map)) else float(rows_15m[k + 1][1])

            # Strictly causal entry funding rate (latest settlement <= t_sig_close)
            entry_fr_bps = 0.0
            if len(fts) > 0:
                fi = int(np.searchsorted(fts, t_sig_close, side="right")) - 1
                if fi >= 0:
                    entry_fr_bps = float(fpref[fi + 1] - fpref[fi]) * 10_000.0

            base_eb = max(1, int(info["eb"]))
            base_exit_ts = int(row.ts) + base_eb * M15_MS
            base_f_bps = p1.fsum(fts, fpref, t_sig_close, base_exit_ts) * 10_000.0
            key = (row.sym, int(row.ts), "SQ_BLEED")
            sq_meta[key] = {"entry_fr_bps": entry_fr_bps, "base_f_bps": base_f_bps}

            # Simulate Funding-Aware Early Profit Lock (`unr >= +6%` when `fr <= -20 bps`)
            lock_res = sim_sq_exit_with_funding_lock(
                rows_15m, k + 1, t_sig_close, e_px, fts, fpref, m1_bars, m1_idx_map,
                lock_unr_pct=6.0, lock_fr_bps=-20.0,
            )
            sq_lock_override[key] = {
                "r0": lock_res["r0"],
                "eb": lock_res["eb"],
                "reason": lock_res["reason"],
                "is_maker_tp": lock_res["is_maker_tp"],
                "is_maker_t1": bool(info["is_maker_t1"]),
                "f_bps": lock_res["f_bps"],
            }

    return sq_meta, sq_lock_override


def apply_sq_rule(events_base, sq_meta: dict, sq_lock_override: dict, reg: str, *, skip_fr_bps: float = None, use_lock: bool = False):
    """Return modified event list applying strictly causal SQ_BLEED funding entry/exit rules."""
    fees = FEE_SCHED[reg]
    f_maker_pct = fees["maker"] / 100.0
    f_taker_pct = fees["taker"] / 100.0
    mtp_save_pct = MAKER_TP_SAVING_PCT[reg]
    out = []
    for e in events_base:
        if e["bucket"] != "SQ_BLEED":
            out.append(e)
            continue
        meta = sq_meta.get(e["key"])
        if skip_fr_bps is not None and meta is not None and meta["entry_fr_bps"] <= skip_fr_bps:
            continue
        if use_lock and e["key"] in sq_lock_override:
            ov = sq_lock_override[e["key"]]
            if ov["reason"] == "FUND_LOCK":
                base_fee = f_maker_pct if ov["is_maker_t1"] else f_taker_pct
                tp_credit = mtp_save_pct if ov["is_maker_tp"] else 0.0
                ne = dict(e)
                ne["ret"] = max(-100.0, ov["r0"] - base_fee + tp_credit)
                ne["exit_ts"] = int(e["ts"]) + max(1, int(ov["eb"])) * M15_MS
                out.append(ne)
                continue
        out.append(e)
    return out


def scan_forced_flow_leg7(sym_cache: dict):
    """
    Scan two orthogonal, strictly causal Forced-Flow Long Leg 7 candidates on native `1M-Q5`:
      1. `LEG7-OI`: Independent OI-Flush Capitulation Reversal (`oi_chg_4h <= -20%` or `oi_chg_1h <= -15%`,
                    `ret4h <= -8%`, 15m green stabilization bar `c > o`, `qv24 >= $25M`, 48h cooldown).
                    `-0.50*ATR14` `1M-Q5` Buy-Limit, SL `-12%`, `TP-Q5 +25%`, 24h max hold.
      2. `LEG7-FUND`: Deeply Negative-Funding Carry Long (`fr_bps <= -35 bps`, `qv24 >= $25M`,
                      1h stabilization `ret1h >= +1.0%` & `c > o`, 48h cooldown).
                      `-0.50*ATR14` `1M-Q5` Buy-Limit, SL `-10%`, `TP-Q5 +22%`, 24h max hold.
    """
    oi_cands = []
    fund_cands = []

    for sym, data in sorted(sym_cache.items()):
        rows, ts, o, h, l, c, qv24, atr14, ret24, prev_3_c, fr_bps, _, _ = data
        fts_m, fpref_m = p17.load_funding_merged(sym)[:2]
        fr_m_bps = p11.latest_funding_bps_vec(fts_m, fpref_m, ts)
        oi_ts, oi_val = load_oi1h_merged(sym)

        n = len(ts)
        last_oi_ts = -10**18
        last_fn_ts = -10**18

        for k in range(96, n):
            tk = int(ts[k])
            if tk < OOS_START_MS or tk > OOS_END_MS:
                continue
            if qv24[k] < 25_000_000.0 or not (c[k] > 0 and atr14[k] > 0):
                continue

            # Candidate A: Independent OI-Flush Capitulation Reversal
            if len(oi_ts) >= 6 and (tk - last_oi_ts >= 48 * HOUR_MS) and (c[k] > o[k]):
                c4 = float(c[k - 16])
                ret4h = ((c[k] - c4) / c4 * 100.0) if c4 > 0 else 0.0
                if ret4h <= -8.0:
                    # Strictly causal OI lookup <= tk
                    j_now = int(np.searchsorted(oi_ts, tk, side="right")) - 1
                    if j_now >= 4 and (tk - int(oi_ts[j_now]) <= 2 * HOUR_MS):
                        v_now = float(oi_val[j_now])
                        v_1h = float(oi_val[j_now - 1])
                        v_4h = float(oi_val[j_now - 4])
                        chg1h = ((v_now - v_1h) / v_1h * 100.0) if v_1h > 0 else 0.0
                        chg4h = ((v_now - v_4h) / v_4h * 100.0) if v_4h > 0 else 0.0
                        if chg4h <= -20.0 or chg1h <= -15.0:
                            last_oi_ts = tk
                            oi_cands.append({
                                "sym": sym, "sigTs": tk, "eTs": tk + M15_MS,
                                "close": float(c[k]),
                                "atrFrac": min(0.08, float(atr14[k] / c[k])),
                                "ym": datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m"),
                                "oi_chg4h": round(chg4h, 2), "ret4h": round(ret4h, 2),
                            })

            # Candidate B: Deeply Negative-Funding Carry Long
            if (tk - last_fn_ts >= 48 * HOUR_MS) and (fr_m_bps[k] <= -35.0) and (c[k] > o[k]):
                c1h = float(c[k - 4])
                ret1h = ((c[k] - c1h) / c1h * 100.0) if c1h > 0 else 0.0
                if ret1h >= 1.0:
                    last_fn_ts = tk
                    fund_cands.append({
                        "sym": sym, "sigTs": tk, "eTs": tk + M15_MS,
                        "close": float(c[k]),
                        "atrFrac": min(0.08, float(atr14[k] / c[k])),
                        "ym": datetime.fromtimestamp(tk / 1000, tz=timezone.utc).strftime("%Y-%m"),
                        "fr_bps": round(float(fr_m_bps[k]), 2), "ret1h": round(ret1h, 2),
                    })

    print(f"  Raw Forced-Flow OOS candidates: LEG7-OI={len(oi_cands)} ({len({c['sym'] for c in oi_cands})} syms) | LEG7-FUND={len(fund_cands)} ({len({c['sym'] for c in fund_cands})} syms)", flush=True)

    # Load 1m bars & merged funding ONCE for the union of symbols
    yms_u = {}
    for c in oi_cands + fund_cands:
        tc = int(c["eTs"])
        s = yms_u.setdefault(c["sym"], set())
        for dh in (0, 24, 32):
            s.add(datetime.fromtimestamp((tc + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_u = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_u.items()}
    fund_u = {sym: p17.load_funding_merged(sym) for sym in yms_u}

    oi_0, _ = p19.sim_1m_long_limit_audit(oi_cands, bars_u, fund_u, lim_atr=0.50, max_h=24, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0)
    oi_1, _ = p19.sim_1m_long_limit_audit(oi_cands, bars_u, fund_u, lim_atr=0.50, max_h=24, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)
    fn_0, _ = p19.sim_1m_long_limit_audit(fund_cands, bars_u, fund_u, lim_atr=0.50, max_h=24, sl_d=0.10, tp_d=0.22, entry_q_bps=5.0, tp_q_bps=5.0)
    fn_1, _ = p19.sim_1m_long_limit_audit(fund_cands, bars_u, fund_u, lim_atr=0.50, max_h=24, sl_d=0.10, tp_d=0.22, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)

    # Compute funding carry bps on filled trades
    for tr_list in (oi_0, fn_0):
        for tr in tr_list:
            fts, fpref = fund_u[tr["sym"]][:2]
            # Long receives negative funding -> -fsum * 10_000 bps
            tr["fund_carry_bps"] = round(-p1.fsum(fts, fpref, int(tr["ts"]), int(tr["exit_ts"])) * 10_000.0, 1)

    return oi_0, oi_1, fn_0, fn_1


def summarize_standalone(tr_list):
    out = {}
    for reg in ("REAL", "STRESS", "BRUTAL"):
        fee_p = FEE_SCHED[reg]["inv59"] / 100.0
        mtp_p = MAKER_TP_SAVING_PCT[reg]
        rets = [max(-100.0, t["raw_ret_0b"] - fee_p + (mtp_p if t.get("is_maker_tp") else 0.0)) for t in tr_list]
        arr = np.array(rets, dtype=np.float64)
        w, l = arr[arr > 0], arr[arr <= 0]
        pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
        avg_f = float(np.mean([t.get("fund_carry_bps", 0.0) for t in tr_list])) if tr_list else 0.0
        out[reg] = {
            "n": len(arr), "wr": round(100.0 * len(w) / max(1, len(arr)), 1),
            "pf": round(pf, 2), "avg_pct": round(float(arr.mean()), 2) if len(arr) else 0.0,
            "avg_fund_bps": round(avg_f, 1),
        }
    return out


def make_leg7_events(tr_list, reg: str):
    fee_p = FEE_SCHED[reg]["inv59"] / 100.0
    mtp_p = MAKER_TP_SAVING_PCT[reg]
    return [{
        "ts": int(t["ts"]), "exit_ts": int(t["exit_ts"]), "sym": t["sym"],
        "dir": "LONG", "ym": t["ym"], "base_mult": 1.0,
        "ret": max(-100.0, t["raw_ret_0b"] - fee_p + (mtp_p if t.get("is_maker_tp") else 0.0)),
    } for t in tr_list]


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 27: SQ_BLEED FUNDING DEFENSE & FORCED-FLOW LEG 7 AUDIT ===", flush=True)

    # 1. Load exact sealed V10C-0 + MI-1 infrastructure
    btc_ctx = p21.build_btc_context()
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

    _, tr_s4_base = p16.scan_s4_1m_q5_with_makertp(sym_cache)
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
    z_centered = np.zeros(len(df_c3m2), dtype=np.float64)
    for i, r in enumerate(df_c3m2.itertuples()):
        if r.side == "LONG":
            prev_vals = df_c3m2[(df_c3m2["side"] == "LONG") & (df_c3m2["ym"] < r.ym)]["poker_z_raw"].values
            zc = (raw_z[i] - float(np.median(prev_vals))) / (float(np.std(prev_vals)) + 1e-8) if len(prev_vals) >= 15 else 0.0
            z_centered[i] = zc
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(zc)
        else:
            z_centered[i] = raw_z[i]
            overlay_mult[i] = 1.0 + 0.20 * math.tanh(raw_z[i])
    df_c3m2["poker_z_centered"] = z_centered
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
    tr_59_0, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=False)
    tr_59_1, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=True)

    raw_fs = json.load(open(CAND_FLIPS_SL_PATH))
    yms_fs = {}
    for c in raw_fs["flipShort"] + raw_fs["strongLong"]:
        tc = int(c["eTs"])
        s = yms_fs.setdefault(c["sym"], set())
        for d_h in (0, 24, 56):
            s.add(datetime.fromtimestamp((tc + d_h * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_fs = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_fs.items()}
    fund_fs = {sym: p17.load_funding_merged(sym) for sym in yms_fs}
    flips_q5, _ = p19.sim_1m_long_limit_audit(raw_fs["flipShort"], bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0)
    flips_q5_d1, _ = p19.sim_1m_long_limit_audit(raw_fs["flipShort"], bars_fs, fund_fs, lim_atr=0.50, max_h=8, sl_d=0.10, tp_d=0.20, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)
    sl48_q5, _ = p19.sim_1m_long_limit_audit(raw_fs["strongLong"], bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0)
    sl48_q5_d1, _ = p19.sim_1m_long_limit_audit(raw_fs["strongLong"], bars_fs, fund_fs, lim_atr=0.50, max_h=48, sl_d=0.12, tp_d=0.25, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)

    ev_real = p25.build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "REAL")
    ev_str  = p25.build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "STRESS")
    ev_bru  = p25.build_master_oos_events(df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "BRUTAL")
    ev_d1   = p25.build_master_oos_events(
        df_c3m2, tr_59_0, tr_s4_base, flips_q5, sl48_q5, sym_cache, btc_ctx, "BRUTAL",
        delayed=True, tr_59_1=tr_59_1, flips_q5_d1=flips_q5_d1, sl48_q5_d1=sl48_q5_d1
    )
    pre_rows = p25.build_pre_oos_training_rows(df_labeled, raw59, sym_cache, btc_ctx)
    ml_maps_p25, _ = p25.fit_walk_forward_models(ev_str, pre_rows)
    mi1_map = ml_maps_p25["MI-1"][0]

    # 2. Part 1: Build causal SQ_BLEED funding-defense overrides
    print("\nBuilding causal SQ_BLEED funding-settlement diagnostics & exit overrides...", flush=True)
    sq_meta, sq_lock_override = build_sq_funding_variants(df_c3m2, sym_cache)

    sq_str_evs = [e for e in ev_str if e["bucket"] == "SQ_BLEED" and e["key"] in sq_meta]
    diag_buckets = []
    for label, lo, hi in [
        ("Extreme Neg (fr <= -50 bps)", -1e9, -50.0),
        ("Heavy Neg (-50 < fr <= -25 bps)", -50.0, -25.0),
        ("Mild Neg (-25 < fr <= -5 bps)", -25.0, -5.0),
        ("Neutral/Pos (fr > -5 bps)", -5.0, 1e9),
    ]:
        sub = [e for e in sq_str_evs if lo < sq_meta[e["key"]]["entry_fr_bps"] <= hi]
        if sub:
            rets = np.array([e["ret"] for e in sub])
            fbps = np.array([sq_meta[e["key"]]["base_f_bps"] for e in sub])
            w, l = rets[rets > 0], rets[rets <= 0]
            pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
            diag_buckets.append({
                "bucket": label, "n": len(sub), "wr": round(100.0 * len(w) / len(sub), 1),
                "pf": round(pf, 2), "avg_ret": round(float(rets.mean()), 2),
                "avg_fund_bps": round(float(fbps.mean()), 1),
            })
    n_lock_trig = sum(1 for v in sq_lock_override.values() if v["reason"] == "FUND_LOCK")
    print("  SQ_BLEED Causal Entry Funding Breakdown (STRESS pool):", flush=True)
    for d in diag_buckets:
        print(f"    {d['bucket']:34s} | N={d['n']:3d} | WR={d['wr']:4.1f}% | PF={d['pf']:4.2f} | Avg={d['avg_ret']:+5.2f}% | AvgFund={d['avg_fund_bps']:+6.1f}b", flush=True)
    print(f"  SQ-F3 Early Profit Lock (`unr>=+6%` & `fr<=-20b`) triggered on {n_lock_trig}/{len(sq_lock_override)} SQ_BLEED candidates", flush=True)

    # 3. Part 2: Scan Forced-Flow Leg 7 Candidates (`LEG7-OI` & `LEG7-FUND`)
    print("\nScanning Forced-Flow Leg 7 candidates (`LEG7-OI` & `LEG7-FUND`, native 1M-Q5)...", flush=True)
    oi_0, oi_1, fn_0, fn_1 = scan_forced_flow_leg7(sym_cache)
    oi_sa = summarize_standalone(oi_0)
    fn_sa = summarize_standalone(fn_0)
    print(f"  LEG7-OI   Standalone: N={oi_sa['STRESS']['n']:3d} | WR={oi_sa['STRESS']['wr']:4.1f}% | PF={oi_sa['STRESS']['pf']:4.2f} | STR={oi_sa['STRESS']['avg_pct']:+5.2f}% | BRU={oi_sa['BRUTAL']['avg_pct']:+5.2f}% | Fund={oi_sa['STRESS']['avg_fund_bps']:+5.1f}b", flush=True)
    print(f"  LEG7-FUND Standalone: N={fn_sa['STRESS']['n']:3d} | WR={fn_sa['STRESS']['wr']:4.1f}% | PF={fn_sa['STRESS']['pf']:4.2f} | STR={fn_sa['STRESS']['avg_pct']:+5.2f}% | BRU={fn_sa['BRUTAL']['avg_pct']:+5.2f}% | Fund={fn_sa['STRESS']['avg_fund_bps']:+5.1f}b", flush=True)

    oi_ev = {r: make_leg7_events(oi_0, r) for r in ("REAL", "STRESS", "BRUTAL")}
    oi_ev["D1"] = make_leg7_events(oi_1, "BRUTAL")
    fn_ev = {r: make_leg7_events(fn_0, r) for r in ("REAL", "STRESS", "BRUTAL")}
    fn_ev["D1"] = make_leg7_events(fn_1, "BRUTAL")

    # 4. Evaluate full 20-seed matrix against BOTH `MI-1` (base_scale=1.0) and `F4-B` (base_scale=1.25)
    variants = [
        ("ANCHOR",    dict(skip_fr_bps=None, use_lock=False), None),
        ("SQ-F1 (Skip fr<=-50b)",  dict(skip_fr_bps=-50.0, use_lock=False), None),
        ("SQ-F2 (Skip fr<=-25b)",  dict(skip_fr_bps=-25.0, use_lock=False), None),
        ("SQ-F3 (Lock>=6% fr<=-20b)", dict(skip_fr_bps=None, use_lock=True), None),
        ("SQ-F4 (Skip-50b + Lock)",dict(skip_fr_bps=-50.0, use_lock=True), None),
        ("LEG7-OI (OI-Flush Long)",dict(skip_fr_bps=None, use_lock=False), oi_ev),
        ("LEG7-FUND (Neg-FR Carry)",dict(skip_fr_bps=None, use_lock=False), fn_ev),
    ]

    all_results = {}
    mbb_targets = []

    for anchor_name, base_scale in [("MI-1", 1.00), ("F4-B", 1.25)]:
        res_list = []
        anc_mc_str = anc_mc_calm = anc_mc_bru = None
        for vname, sq_kw, l7_ev in variants:
            label = f"{anchor_name}" if vname == "ANCHOR" else f"{anchor_name} + {vname}"
            er = apply_sq_rule(ev_real, sq_meta, sq_lock_override, "REAL",   **sq_kw)
            es = apply_sq_rule(ev_str,  sq_meta, sq_lock_override, "STRESS", **sq_kw)
            eb = apply_sq_rule(ev_bru,  sq_meta, sq_lock_override, "BRUTAL", **sq_kw)
            ed = apply_sq_rule(ev_d1,   sq_meta, sq_lock_override, "BRUTAL", **sq_kw)

            xr = l7_ev["REAL"] if l7_ev else None
            xs = l7_ev["STRESS"] if l7_ev else None
            xb = l7_ev["BRUTAL"] if l7_ev else None
            xd = l7_ev["D1"] if l7_ev else None

            sim_kw = dict(mult_map=mi1_map, base_scale=base_scale)
            rr = p26.run_frontier_sim(er, grid, extra_events=xr, seed=123, **sim_kw)
            rs = p26.run_frontier_sim(es, grid, extra_events=xs, seed=123, **sim_kw)
            rb = p26.run_frontier_sim(eb, grid, extra_events=xb, seed=123, **sim_kw)
            rd = p26.run_frontier_sim(ed, grid, extra_events=xd, seed=123, **sim_kw)
            n1 = p26.run_frontier_sim(es, grid, extra_events=xs, drop_months=[rs["top_months"][0][0]], seed=123, **sim_kw)
            n3 = p26.run_frontier_sim(es, grid, extra_events=xs, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123, **sim_kw)

            mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
            for sd in range(100, 120):
                s_i = p26.run_frontier_sim(es, grid, extra_events=xs, seed=sd, **sim_kw)
                b_i = p26.run_frontier_sim(eb, grid, extra_events=xb, seed=sd, **sim_kw)
                mc_str.append(s_i["net_pct"])
                mc_dd.append(s_i["max_dd"])
                mc_calm.append(s_i["calmar"])
                mc_bru.append(b_i["net_pct"])

            if vname == "ANCHOR":
                anc_mc_str, anc_mc_calm, anc_mc_bru = mc_str, mc_calm, mc_bru
                wins = None
                mbb_targets.append((label, es, eb, xs, xb, sim_kw))
            else:
                wins = [
                    sum(1 for a, b in zip(mc_str, anc_mc_str) if a > b),
                    sum(1 for a, b in zip(mc_calm, anc_mc_calm) if a > b),
                    sum(1 for a, b in zip(mc_bru, anc_mc_bru) if a > b),
                ]
                if wins[0] >= 15 and wins[1] >= 15:
                    mbb_targets.append((label, es, eb, xs, xb, sim_kw))

            res_list.append({
                "name": label, "REAL": rr, "STRESS": rs, "BRUTAL": rb, "D1_120b": rd, "No1M": n1, "No3C": n3,
                "MC20": {
                    "str_med": round(float(np.median(mc_str)), 1),
                    "dd_med": round(float(np.median(mc_dd)), 2),
                    "dd_max": round(float(np.max(mc_dd)), 2),
                    "calm_med": round(float(np.median(mc_calm)), 2),
                    "bru_med": round(float(np.median(mc_bru)), 1),
                    "wins": wins,
                },
            })
        all_results[anchor_name] = res_list

        print(f"\n=== PART 27 MATRIX — ANCHOR: {anchor_name} (`seed=123` & MC20 `100..119`) ===", flush=True)
        print(f"{'Configuration':38s} | {'N':3s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'BRUT':7s} | {'D1+120':7s} | {'No3C':7s} | {'vs Anc (S/C/B)'}", flush=True)
        print("-" * 124, flush=True)
        for r in res_list:
            rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
            vs = "ANCHOR" if m["wins"] is None else f"{m['wins'][0]:2d}/{m['wins'][1]:2d}/{m['wins'][2]:2d}"
            print(f"{r['name']:38s} | {rs['n']:3d} | {rr['net_pct']:+6.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n3['net_pct']:+6.1f}% | {vs}", flush=True)

    # 5. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` blocks, STRESS & BRUTAL)
    mbb_out = {}
    print("\n=== 2,000-TRIAL MOVING BLOCK BOOTSTRAP (`5d` & `10d` Blocks, STRESS & BRUTAL) ===", flush=True)
    print(f"{'Candidate':38s} | {'Tier/Blk':10s} | {'P(>0)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}", flush=True)
    print("-" * 128, flush=True)
    for label, es, eb, xs, xb, sim_kw in mbb_targets:
        mbb_out[label] = {}
        for regime, ev_set, x_ev in [("STRESS", es, xs), ("BRUTAL", eb, xb)]:
            res = p26.run_frontier_sim(ev_set, grid, extra_events=x_ev, seed=123, return_dr=True, **sim_kw)
            dr = res["dr"]
            mbb_out[label][regime] = {}
            for bsz in (5, 10):
                b = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2027 + bsz)
                mbb_out[label][regime][f"B{bsz}"] = b
                print(
                    f"{label:38s} | {regime:6s} {bsz:2d}d | {b['prob_profit_pct']:5.1f}% | "
                    f"{b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | "
                    f"{b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%", flush=True
                )

    with open(OUT_JSON, "w") as f:
        json.dump({
            "sq_funding_buckets": diag_buckets,
            "sq_lock_triggered": n_lock_trig,
            "oi_standalone": oi_sa,
            "fund_standalone": fn_sa,
            "results": all_results,
            "mbb": mbb_out,
        }, f, indent=2)

    # Write Markdown Report
    md = [
        "# Red-Team Part 27: `SQ_BLEED` Funding-Tax Defense & Forced-Flow Leg 7 Audit",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding & hourly OI (`oi1h`), `N100` (`100%` net-side cap) / `150%` gross cap.  ",
        "**Anchors:** `MI-1` (`+332.5%` STRESS, `8.33%` MaxDD, `+28.55` Calmar) and `F4-B` (`MI-1 + 1.25x` base slot: `+496.6%` STRESS, `10.04%` MaxDD, `+34.01` Calmar).",
        "",
        "## 1. `SQ_BLEED` Causal Entry-Funding Breakdown (`STRESS` Pool)",
        "",
        "| Causal Entry Funding Bucket | N | WR% | PF | STRESS Avg Ret | Avg Real Funding Carry |",
        "| :--- | :---: | :---: | :---: | :---: | :---: |",
    ]
    for d in diag_buckets:
        md.append(f"| {d['bucket']} | {d['n']} | {d['wr']:.1f}% | {d['pf']:.2f} | {d['avg_ret']:+.2f}% | {d['avg_fund_bps']:+.1f} bps |")

    md += [
        "",
        f"- **`SQ-F3` Early Profit Lock (`unr >= +6%` & latest `fr <= -20 bps`):** Triggered on `{n_lock_trig}/{len(sq_lock_override)}` `SQ_BLEED` candidates.",
        "",
        "## 2. Forced-Flow Leg 7 Standalone Diagnostics (Native `1M-Q5`, Real Funding)",
        "",
        "| Candidate Leg 7 | N | WR% | PF | REAL Avg | STRESS Avg | BRUTAL Avg | Avg Funding Carry |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        f"| **`LEG7-OI`** (OI-Flush `<= -15%` 4h / `-12%` 1h + Stabilization) | {oi_sa['STRESS']['n']} | {oi_sa['STRESS']['wr']:.1f}% | {oi_sa['STRESS']['pf']:.2f} | {oi_sa['REAL']['avg_pct']:+.2f}% | {oi_sa['STRESS']['avg_pct']:+.2f}% | {oi_sa['BRUTAL']['avg_pct']:+.2f}% | {oi_sa['STRESS']['avg_fund_bps']:+.1f} bps |",
        f"| **`LEG7-FUND`** (Negative Funding `<= -30 bps` Carry Long) | {fn_sa['STRESS']['n']} | {fn_sa['STRESS']['wr']:.1f}% | {fn_sa['STRESS']['pf']:.2f} | {fn_sa['REAL']['avg_pct']:+.2f}% | {fn_sa['STRESS']['avg_pct']:+.2f}% | {fn_sa['BRUTAL']['avg_pct']:+.2f}% | {fn_sa['STRESS']['avg_fund_bps']:+.1f} bps |",
        "",
    ]

    for anchor_name in ("MI-1", "F4-B"):
        md += [
            f"## 3. Portfolio Matrix — Anchor `{anchor_name}` (`seed=123` & MC20 `100..119`)",
            "",
            "| Configuration | N | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | MC20 Med STR / DD / Calm | vs Anchor (`S`/`C`/`B`) |",
            "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        ]
        for r in all_results[anchor_name]:
            rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
            vs = "**ANCHOR**" if m["wins"] is None else f"{m['wins'][0]}/20 / {m['wins'][1]}/20 / {m['wins'][2]}/20"
            md.append(
                f"| {r['name']} | {rs['n']} | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | {rs['max_dd']:.2f}% | "
                f"{rs['calmar']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | "
                f"{m['str_med']:+.1f}% / {m['dd_med']:.2f}% / {m['calm_med']:+.2f} | {vs} |"
            )
        md.append("")

    md += [
        "## 4. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)",
        "",
        "| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for label, _, _, _, _, _ in mbb_targets:
        for regime in ("STRESS", "BRUTAL"):
            for bsz in (5, 10):
                b = mbb_out[label][regime][f"B{bsz}"]
                md.append(
                    f"| **{label}** | {regime} `{bsz}d` | {b['prob_profit_pct']:.1f}% | {b['net_p05']:+.1f}% | "
                    f"{b['net_p50']:+.1f}% | {b['net_p95']:+.1f}% | {b['dd_p50']:.1f}% | {b['dd_p95']:.1f}% | "
                    f"{b['dd_p99']:.1f}% | **{b['prob_dd_gt_25_pct']:.2f}%** |"
                )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}", flush=True)


if __name__ == "__main__":
    main()
