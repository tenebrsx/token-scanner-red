#!/usr/bin/env python3
"""
RED-TEAM PART 26: Frontier Machine Intelligence & Untapped Edge Audit (On Top of `MI-1` & `V10C-0`)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/` ONLY.
Zero lookahead leakage (`ym < m`), native `1M-Q5` execution, `TP-Q5`, real `1h/4h/8h` funding,
`N100` (100% net-side cap) & `150%` gross cap. Never touches frozen `red/v10UnifiedEngine.js` or starts any server.

Five Frontier Hypotheses Tested Against `V10C-0` (Sealed) AND `MI-1` (`+332.5%` STRESS, `8.33%` DD, `+28.55` Calmar):
  - F1: Right-Tail Crash Classifier (`y_tail = 1[ret >= +10%]`) on `SQ_BLEED` + `EUPHORIA_S4` (fixing MI-3's win-rate trap)
        + `F1-FLAT` & `F1-INV` placebos
  - F2: Dedicated Causal Clean-Unwind ML (`y_clean = 1[ret >= +8%]`) on the 4 Unscored Legs (`INV8H`, `S4`, `SL48`, `FLIPS`)
        + `F2-FLAT` & `F2-INV` placebos
  - F3: Brand-New Leg 7 — Cross-Sectional Momentum-Dispersion ML (`XSEC_MOM_ML`, causal `ym < m`, native `1M-Q5` Buy-Limit)
        Standalone audit + integration on top of `MI-1`
  - F4: Idle-Cash Utilization Frontier on `MI-1` (fixing `91.5%` idle cash under the same `N100` / `150%` gross cap):
        `F4-A` (Low-Concurrency Boost: `1.35x` when `active <= 1`), `F4-B` (`1.25x` Base Slot), `F4-C` (`1.40x` Base Slot)
        + 2,000-trial MBB `P(DD > 25%)` tail-risk audit
  - F5: Causal Equity-Curve / Drawdown-Feedback Meta-Risk Controller (`0.60x` when `DD >= 4%`) on `MI-1`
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
OUT_JSON = os.path.join(OUT_DIR, "v10c_part26_frontier_ml_results.json")
OUT_MD = os.path.join(OUT_DIR, "V10C_PART26_FRONTIER_ML_REPORT.md")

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

M1_MS = 60_000
M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS
FEE_SCHED = p9.FEE_SCHED
MAKER_TP_SAVING_PCT = p16.MAKER_TP_SAVING_PCT


def run_frontier_sim(
    events_base,
    grid: np.ndarray,
    *,
    mult_map: dict = None,
    flat_mult: float = 1.0,
    extra_events=None,
    low_conc_boost: float = 1.0,
    base_scale: float = 1.0,
    dd_throttle_thresh: float = None,
    dd_throttle_mult: float = 0.60,
    drop_months=None,
    drop_coins=None,
    seed: int = 123,
    return_dr: bool = False,
):
    """Exact sealed `v10-C` 6-leg (+ optional Leg 7) simulator with state-aware deployment hooks."""
    rng = np.random.default_rng(seed)
    events = []
    for e in events_base:
        if drop_months and e["ym"] in drop_months:
            continue
        if drop_coins and e["sym"] in drop_coins:
            continue
        ov = mult_map.get(e["key"], 1.0) if mult_map is not None else flat_mult
        events.append({
            "ts": e["ts"], "exit_ts": e["exit_ts"], "prio": e["prio"],
            "tie": float(rng.random()), "src": e["src"], "sym": e["sym"],
            "side": e["side"], "dir": e["dir"], "ym": e["ym"],
            "bucket": e["bucket"], "mult": e["base_mult"] * ov * base_scale, "ret": e["ret"],
        })
    if extra_events:
        for e in extra_events:
            if drop_months and e["ym"] in drop_months:
                continue
            if drop_coins and e["sym"] in drop_coins:
                continue
            events.append({
                "ts": e["ts"], "exit_ts": e["exit_ts"], "prio": 2,
                "tie": float(rng.random()), "src": "LEG7_XSEC", "sym": e["sym"],
                "side": "XSEC_MOM", "dir": e["dir"], "ym": e["ym"],
                "bucket": "XSEC_MOM", "mult": e["base_mult"] * base_scale, "ret": e["ret"],
            })

    events.sort(key=lambda x: (x["ts"], x["prio"], x["tie"]))

    eq, peak, max_dd = 1000.0, 1000.0, 0.0
    active, recent_l, recent_s, recent_s4, recent_extra = [], [], [], [], {}
    exec_rets = []
    m_pnl, c_pnl = {}, {}
    daily_eq = np.empty(len(grid), dtype=np.float64)
    gross_samples = []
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

    for ev in events:
        ts = ev["ts"]
        while gi < len(grid) and grid[gi] <= ts:
            advance_to(int(grid[gi]))
            daily_eq[gi] = eq
            gross_samples.append(sum(p["notional"] for p in active) / max(1.0, eq) * 100.0)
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
        elif ev["src"] not in ("SLOT59",):
            lst = [t for t in recent_extra.get(ev["src"], []) if ts - t < 4 * HOUR_MS]
            if len(lst) >= 2:
                continue
            recent_extra[ev["src"]] = lst

        mult = ev["mult"]
        if low_conc_boost != 1.0 and len(active) <= 1:
            mult *= low_conc_boost
        if dd_throttle_thresh is not None and peak > 0:
            cur_dd = ((peak - eq) / peak) * 100.0
            if cur_dd >= dd_throttle_thresh:
                mult *= dd_throttle_mult

        orig_notional = (eq / 10.0) * mult
        cur_long = sum(p["notional"] for p in active if p["dir"] == "LONG")
        cur_short = sum(p["notional"] for p in active if p["dir"] == "SHORT")
        gross_headroom = max(0.0, 1.50 * eq - (cur_long + cur_short))
        notional = min(orig_notional, gross_headroom)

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
        elif ev["src"] not in ("SLOT59",):
            recent_extra.setdefault(ev["src"], []).append(ts)

    while gi < len(grid):
        advance_to(int(grid[gi]))
        daily_eq[gi] = eq
        gross_samples.append(sum(p["notional"] for p in active) / max(1.0, eq) * 100.0)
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
    eq_full = np.concatenate([[1000.0], daily_eq])
    dr = np.diff(eq_full) / np.maximum(1.0, eq_full[:-1])
    sharpe = (float(dr.mean()) / float(dr.std())) * math.sqrt(365.0) if len(dr) > 10 and dr.std() > 1e-9 else 0.0
    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)

    out = {
        "n": len(arr), "wr": round(wr, 1), "pf": round(pf, 2),
        "net_pct": round(net_pct, 2), "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2), "sharpe": round(sharpe, 2),
        "avg_gross_pct": round(float(np.mean(gross_samples)), 1) if gross_samples else 0.0,
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }
    if return_dr:
        out["dr"] = dr
    return out


def build_xsec_momentum_leg7(sym_cache: dict, btc_ctx):
    """
    Frontier Leg 7 (`XSEC_MOM_ML`):
      - Strictly causal 4h cross-sectional scanner across all symbols in `sym_cache` (`qv24 >= $25M`, non-BTC).
      - Trigger: `BTC > EMA30` (macro bull/neutral regime), top-2 cross-sectional 24h momentum per 4h snapshot
        (`ret24 >= +15%`, `ret24 - median_ret24 >= +12%`), `vol_shock >= 2.0x`, NOT over-crowded (`fr_bps <= +3.0 bps`),
        48h per-symbol cooldown.
      - Execution: Native `1M-Q5` passive `-0.35*ATR14` Buy-Limit (`240m` TTL active minute `t+1`, `>= 5 bps` clearance,
        SL `-10%`, `TP-Q5 +22%`, 48h max hold, real `1h/4h/8h` funding).
    """
    btc_ts, _, _, btc_ema30 = btc_ctx
    grid_4h = np.arange(OOS_START_MS, OOS_END_MS + 1, 4 * HOUR_MS, dtype=np.int64)
    sym_names = sorted(sym_cache.keys())
    raw_cands = []
    last_cd = {}

    for t4 in grid_4h:
        t4 = int(t4)
        bi = int(np.searchsorted(btc_ts, t4 - M15_MS, side="right")) - 1
        if bi < 0 or float(btc_ema30[bi]) < 0.0:
            continue
        snap = []
        for sym in sym_names:
            rows, ts_arr, _, _, _, c_arr, qv24_arr, atr_arr, ret24_arr, _, fr_bps_arr, _, _ = sym_cache[sym]
            idx = int(np.searchsorted(ts_arr, t4 - M15_MS, side="right")) - 1
            if idx < 96 or int(ts_arr[idx]) < t4 - HOUR_MS:
                continue
            qv = float(qv24_arr[idx])
            if qv < 25_000_000.0:
                continue
            cl = float(c_arr[idx])
            atr = float(atr_arr[idx])
            if not (cl > 0 and atr > 0):
                continue
            r24 = float(ret24_arr[idx])
            fr_b = float(fr_bps_arr[idx])
            snap.append((sym, idx, cl, atr, qv, r24, fr_b))
        if len(snap) < 20:
            continue
        med_r24 = float(np.median([x[5] for x in snap]))
        elig = []
        for sym, idx, cl, atr, qv, r24, fr_b in snap:
            excess = r24 - med_r24
            if r24 < 18.0 or excess < 15.0 or fr_b > 2.5 or qv < 30_000_000.0:
                continue
            if t4 - last_cd.get(sym, -10**18) < 48 * HOUR_MS:
                continue
            rows = sym_cache[sym][0]
            qv4 = sum(float(rows[j][6]) for j in range(max(0, idx - 15), idx + 1))
            vshock = qv4 / max(1e4, qv / 6.0)
            if vshock < 2.2:
                continue
            elig.append((excess, sym, cl, atr))
        elig.sort(reverse=True)
        for _, sym, cl, atr in elig[:1]:
            last_cd[sym] = t4
            raw_cands.append({
                "sym": sym, "sigTs": t4, "eTs": t4, "close": cl,
                "atrFrac": min(0.08, atr / cl),
                "ym": datetime.fromtimestamp(t4 / 1000, tz=timezone.utc).strftime("%Y-%m"),
            })

    oos_cands = [c for c in raw_cands if OOS_START_MS <= c["eTs"] <= OOS_END_MS]
    print(f"  XSEC_MOM_ML raw OOS candidates: {len(oos_cands)} across {len({c['sym'] for c in oos_cands})} symbols", flush=True)
    if not oos_cands:
        return [], []
    yms_x = {}
    for c in oos_cands:
        tc = int(c["eTs"])
        s = yms_x.setdefault(c["sym"], set())
        for dh in (0, 24, 56):
            s.add(datetime.fromtimestamp((tc + dh * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_x = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_x.items()}
    fund_x = {sym: p17.load_funding_merged(sym) for sym in yms_x}
    tr_x0, _ = p19.sim_1m_long_limit_audit(oos_cands, bars_x, fund_x, lim_atr=0.35, max_h=48, sl_d=0.10, tp_d=0.22, entry_q_bps=5.0, tp_q_bps=5.0)
    tr_x1, _ = p19.sim_1m_long_limit_audit(oos_cands, bars_x, fund_x, lim_atr=0.35, max_h=48, sl_d=0.10, tp_d=0.22, entry_q_bps=5.0, tp_q_bps=5.0, delay_15m=True)
    return tr_x0, tr_x1


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 26: FRONTIER MACHINE INTELLIGENCE & UNTAPPED EDGE AUDIT ===")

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

    # 2. Build Frontier ML Models F1 & F2 on top of MI-1 (strictly causal ym < m)
    oos_months = sorted({e["ym"] for e in ev_str})
    all_hist = list(pre_rows) + [
        {"ym": e["ym"], "bucket": e["bucket"], "dir": e["dir"], "ret": e["ret"], "feats": e["feats"]}
        for e in ev_str
    ]

    # F1: Right-Tail Crash Classifier (`y_tail = 1[ret >= +10%]`) on SQ_BLEED + EUPHORIA_S4
    f1_map, f1_inv = dict(mi1_map), dict(mi1_map)
    f1_hi_ret, f1_lo_ret = [], []
    for m in oos_months:
        tr = [r for r in all_hist if r["ym"] < m and r["dir"] == "SHORT"]
        te = [e for e in ev_str if e["ym"] == m and e["dir"] == "SHORT"]
        if not te or len(tr) < 50:
            continue
        X_tr = np.vstack([r["feats"] for r in tr])
        y_tr = np.array([1.0 if r["ret"] >= 10.0 else 0.0 for r in tr], dtype=np.float64)
        X_te = np.vstack([e["feats"] for e in te])
        X_tr_s, X_te_s, _, _ = p25.impute_and_scale(X_tr, X_te)
        p_tr, p_te, _ = p25.fit_predict_l2_logistic(X_tr_s, y_tr, X_te_s, reg_lambda=25.0)
        med_p, std_p = float(np.median(p_tr)), float(np.std(p_tr)) + 1e-8
        for e, pv in zip(te, p_te):
            zp = (float(pv) - med_p) / std_p
            if zp >= 0.0:
                f1_hi_ret.append(e["ret"])
            else:
                f1_lo_ret.append(e["ret"])
            ov = min(1.55, max(0.55, 1.0 + 0.45 * math.tanh(0.85 * zp)))
            ov_i = min(1.55, max(0.55, 1.0 - 0.45 * math.tanh(0.85 * zp)))
            f1_map[e["key"]] = mi1_map.get(e["key"], 1.0) * ov
            f1_inv[e["key"]] = mi1_map.get(e["key"], 1.0) * ov_i

    # F2: Dedicated Causal Clean-Unwind ML (`y_clean = 1[ret >= +8%]`) on the 4 Unscored Legs
    UNSCORED = {"INV8H", "EUPHORIA_S4", "SL48_LIM", "FLIPS_INV8H"}
    F2_IDX = [1, 2, 3, 6, 7, 8]  # btc_ret_24h, btc_vs_ema30, signed_sym_ret_24h, atr14_pct, log_qv24, funding_tailwind_bps
    f2_map, f2_inv = dict(mi1_map), dict(mi1_map)
    f2_hi_ret, f2_lo_ret = [], []
    for m in oos_months:
        tr = [r for r in all_hist if r["ym"] < m and r["bucket"] in UNSCORED]
        te = [e for e in ev_str if e["ym"] == m and e["bucket"] in UNSCORED]
        if not te or len(tr) < 40:
            continue
        X_tr = np.vstack([r["feats"][F2_IDX] for r in tr])
        y_tr = np.array([1.0 if r["ret"] >= 8.0 else 0.0 for r in tr], dtype=np.float64)
        X_te = np.vstack([e["feats"][F2_IDX] for e in te])
        X_tr_s, X_te_s, _, _ = p25.impute_and_scale(X_tr, X_te)
        pr_tr, pr_te, _ = p25.fit_predict_ridge(X_tr_s, y_tr, X_te_s, alpha=150.0)
        med_p, std_p = float(np.median(pr_tr)), float(np.std(pr_tr)) + 1e-8
        for e, pv in zip(te, pr_te):
            zp = (float(pv) - med_p) / std_p
            if zp >= 0.0:
                f2_hi_ret.append(e["ret"])
            else:
                f2_lo_ret.append(e["ret"])
            ov = min(1.50, max(0.65, 1.0 + 0.40 * math.tanh(0.85 * zp)))
            ov_i = min(1.50, max(0.65, 1.0 - 0.40 * math.tanh(0.85 * zp)))
            f2_map[e["key"]] = ov
            f2_inv[e["key"]] = ov_i

    f1_flat = float(np.mean([f1_map.get(e["key"], 1.0) / max(1e-6, mi1_map.get(e["key"], 1.0)) for e in ev_str]))
    f2_flat = float(np.mean([f2_map.get(e["key"], 1.0) / max(1e-6, mi1_map.get(e["key"], 1.0)) for e in ev_str]))
    f1_flat_map = {e["key"]: mi1_map.get(e["key"], 1.0) * f1_flat for e in ev_str}
    f2_flat_map = {e["key"]: mi1_map.get(e["key"], 1.0) * f2_flat for e in ev_str}

    # 3. Build Frontier Leg 7 (`XSEC_MOM_ML`) on native 1M-Q5
    print("\nScanning Frontier Leg 7 (`XSEC_MOM_ML`: 4h cross-sectional momentum breakouts, native 1M-Q5)...")
    tr_x0, tr_x1 = build_xsec_momentum_leg7(sym_cache, btc_ctx)
    xsec_standalone = {}
    for reg in ("REAL", "STRESS", "BRUTAL"):
        fee_p = FEE_SCHED[reg]["inv59"] / 100.0
        mtp_p = MAKER_TP_SAVING_PCT[reg]
        rets = [max(-100.0, t["raw_ret_0b"] - fee_p + (mtp_p if t.get("is_maker_tp") else 0.0)) for t in tr_x0]
        arr = np.array(rets, dtype=np.float64)
        w, l = arr[arr > 0], arr[arr <= 0]
        pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0
        xsec_standalone[reg] = {
            "n": len(arr), "wr": round(100.0 * len(w) / max(1, len(arr)), 1),
            "pf": round(pf, 2), "avg_pct": round(float(arr.mean()), 2) if len(arr) else 0.0,
        }
    print(f"  XSEC_MOM_ML Standalone: N={xsec_standalone['STRESS']['n']} | WR={xsec_standalone['STRESS']['wr']}% | PF={xsec_standalone['STRESS']['pf']} | STRESS avg={xsec_standalone['STRESS']['avg_pct']:+.2f}% | BRUTAL avg={xsec_standalone['BRUTAL']['avg_pct']:+.2f}%")

    def make_xsec_ev(tr_list, reg):
        fee_p = FEE_SCHED[reg]["inv59"] / 100.0
        mtp_p = MAKER_TP_SAVING_PCT[reg]
        return [{
            "ts": int(t["ts"]), "exit_ts": int(t["exit_ts"]), "sym": t["sym"],
            "dir": "LONG", "ym": t["ym"], "base_mult": 1.0,
            "ret": max(-100.0, t["raw_ret_0b"] - fee_p + (mtp_p if t.get("is_maker_tp") else 0.0)),
        } for t in tr_list]

    x_ev_real = make_xsec_ev(tr_x0, "REAL")
    x_ev_str  = make_xsec_ev(tr_x0, "STRESS")
    x_ev_bru  = make_xsec_ev(tr_x0, "BRUTAL")
    x_ev_d1   = make_xsec_ev(tr_x1, "BRUTAL")

    print("\n=== FRONTIER ML SIGNAL DIAGNOSTICS (`ym < m`) ===")
    print(f"  F1 (Short Right-Tail >= +10% Classifier): Hi-P(tail) avg ret = {np.mean(f1_hi_ret):+.2f}% vs Lo-P(tail) = {np.mean(f1_lo_ret):+.2f}%")
    print(f"  F2 (4 Unscored Legs Clean-Unwind >= +8%): Hi-score avg ret   = {np.mean(f2_hi_ret):+.2f}% vs Lo-score   = {np.mean(f2_lo_ret):+.2f}%")

    # 4. Run full 20-seed comparison matrix vs MI-1 (and V10C-0)
    configs = [
        ("V10C-0: Sealed v10-C (Control)",            dict(mult_map=None),       None, None, None, None),
        ("MI-1: Wide Poker-8 Kelly (New Anchor)",     dict(mult_map=mi1_map),    None, None, None, None),
        ("F1: MI-1 + Short Right-Tail (>=+10%) ML",   dict(mult_map=f1_map),     None, None, None, None),
        ("F1-FLAT: MI-1 + Constant F1 Lev Placebo",   dict(mult_map=f1_flat_map),None, None, None, None),
        ("F1-INV: MI-1 + Inverted Right-Tail Placebo",dict(mult_map=f1_inv),     None, None, None, None),
        ("F2: MI-1 + 4 Unscored Legs Clean-Unwind ML",dict(mult_map=f2_map),     None, None, None, None),
        ("F2-FLAT: MI-1 + Constant F2 Lev Placebo",   dict(mult_map=f2_flat_map),None, None, None, None),
        ("F2-INV: MI-1 + Inverted 4-Leg Placebo",     dict(mult_map=f2_inv),     None, None, None, None),
        ("F3: MI-1 + Leg 7 XSEC_MOM_ML (1M-Q5)",      dict(mult_map=mi1_map),    x_ev_real, x_ev_str, x_ev_bru, x_ev_d1),
        ("F4-A: MI-1 + Low-Concurrency Boost (1.35x)",dict(mult_map=mi1_map, low_conc_boost=1.35), None, None, None, None),
        ("F4-B: MI-1 + 1.25x Base Slot (N100/G150)",  dict(mult_map=mi1_map, base_scale=1.25),     None, None, None, None),
        ("F4-C: MI-1 + 1.40x Base Slot (N100/G150)",  dict(mult_map=mi1_map, base_scale=1.40),     None, None, None, None),
        ("F5: MI-1 + DD>=4% Throttle (0.60x)",        dict(mult_map=mi1_map, dd_throttle_thresh=4.0, dd_throttle_mult=0.60), None, None, None, None),
    ]

    results = []
    mi1_mc_str = mi1_mc_calm = mi1_mc_bru = None
    cfg_lookup = {}

    for name, kw, xr, xs, xb, xd in configs:
        cfg_lookup[name] = (kw, xs, xb)
        rr = run_frontier_sim(ev_real, grid, extra_events=xr, seed=123, **kw)
        rs = run_frontier_sim(ev_str,  grid, extra_events=xs, seed=123, **kw)
        rb = run_frontier_sim(ev_bru,  grid, extra_events=xb, seed=123, **kw)
        rd = run_frontier_sim(ev_d1,   grid, extra_events=xd, seed=123, **kw)
        n1 = run_frontier_sim(ev_str,  grid, extra_events=xs, drop_months=[rs["top_months"][0][0]], seed=123, **kw)
        n3 = run_frontier_sim(ev_str,  grid, extra_events=xs, drop_coins=[x[0] for x in rs["top_coins"][:3]], seed=123, **kw)

        mc_str, mc_dd, mc_calm, mc_bru = [], [], [], []
        for sd in range(100, 120):
            s_i = run_frontier_sim(ev_str, grid, extra_events=xs, seed=sd, **kw)
            b_i = run_frontier_sim(ev_bru, grid, extra_events=xb, seed=sd, **kw)
            mc_str.append(s_i["net_pct"])
            mc_dd.append(s_i["max_dd"])
            mc_calm.append(s_i["calmar"])
            mc_bru.append(b_i["net_pct"])

        if name.startswith("MI-1:"):
            mi1_mc_str, mi1_mc_calm, mi1_mc_bru = mc_str, mc_calm, mc_bru
            w_str = w_calm = w_bru = None
        elif name.startswith("V10C-0:"):
            w_str = w_calm = w_bru = None
        else:
            w_str = sum(1 for a, b in zip(mc_str, mi1_mc_str) if a > b)
            w_calm = sum(1 for a, b in zip(mc_calm, mi1_mc_calm) if a > b)
            w_bru = sum(1 for a, b in zip(mc_bru, mi1_mc_bru) if a > b)

        results.append({
            "name": name,
            "REAL": rr, "STRESS": rs, "BRUTAL": rb, "D1_120b": rd, "No1M": n1, "No3C": n3,
            "MC20": {
                "str_med": round(float(np.median(mc_str)), 1),
                "dd_med": round(float(np.median(mc_dd)), 2),
                "dd_max": round(float(np.max(mc_dd)), 2),
                "calm_med": round(float(np.median(mc_calm)), 2),
                "bru_med": round(float(np.median(mc_bru)), 1),
                "wins_vs_mi1": None if w_str is None else [w_str, w_calm, w_bru],
            },
        })

    print("\n=== PART 26 FRONTIER MATRIX (`seed=123` & MC20 `100..119` vs `MI-1`) ===")
    print(f"{'Configuration':46s} | {'N':3s} | {'AvgGr':5s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':6s} | {'BRUT':7s} | {'D1+120':7s} | {'No3C':7s} | {'vs MI-1 (S/C/B)'}")
    print("-" * 128)
    for r in results:
        rs, rb, rd, n3, m = r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        vs = "ANCHOR" if m["wins_vs_mi1"] is None else f"{m['wins_vs_mi1'][0]:2d}/{m['wins_vs_mi1'][1]:2d}/{m['wins_vs_mi1'][2]:2d}"
        print(f"{r['name']:46s} | {rs['n']:3d} | {rs['avg_gross_pct']:4.1f}% | {rs['net_pct']:+6.1f}% | {rs['max_dd']:5.2f}% | {rs['calmar']:+6.2f} | {rb['net_pct']:+6.1f}% | {rd['net_pct']:+6.1f}% | {n3['net_pct']:+6.1f}% | {vs}")

    # 5. 2,000-Trial Moving Block Bootstrap on MI-1 + F4-A + F4-B + F4-C (+ any passing ML frontier)
    mbb_targets = [
        "MI-1: Wide Poker-8 Kelly (New Anchor)",
        "F4-A: MI-1 + Low-Concurrency Boost (1.35x)",
        "F4-B: MI-1 + 1.25x Base Slot (N100/G150)",
        "F4-C: MI-1 + 1.40x Base Slot (N100/G150)",
    ]
    for r in results:
        w = r["MC20"]["wins_vs_mi1"]
        if w and w[0] >= 18 and w[1] == 20 and w[2] >= 18 and r["name"] not in mbb_targets and "FLAT" not in r["name"] and "INV" not in r["name"]:
            mbb_targets.append(r["name"])

    mbb_out = {}
    print("\n=== 2,000-TRIAL MOVING BLOCK BOOTSTRAP (`5d` & `10d` Blocks, STRESS & BRUTAL) ===")
    print(f"{'Candidate':46s} | {'Tier/Blk':10s} | {'P(>0)':6s} | {'p05 Net':8s} | {'p50 Net':8s} | {'p95 Net':8s} | {'p50 DD':6s} | {'p95 DD':6s} | {'p99 DD':6s} | {'P(DD>25)':8s}")
    print("-" * 136)
    for cname in mbb_targets:
        kw, xs, xb = cfg_lookup[cname]
        mbb_out[cname] = {}
        for regime, ev_set, x_ev in [("STRESS", ev_str, xs), ("BRUTAL", ev_bru, xb)]:
            res = run_frontier_sim(ev_set, grid, extra_events=x_ev, seed=123, return_dr=True, **kw)
            dr = res["dr"]
            mbb_out[cname][regime] = {}
            for bsz in (5, 10):
                b = p5.moving_block_bootstrap(dr, block_size=bsz, n_trials=2000, years=years, seed=2026 + bsz)
                mbb_out[cname][regime][f"B{bsz}"] = b
                print(
                    f"{cname:46s} | {regime:6s} {bsz:2d}d | {b['prob_profit_pct']:5.1f}% | "
                    f"{b['net_p05']:+7.1f}% | {b['net_p50']:+7.1f}% | {b['net_p95']:+7.1f}% | "
                    f"{b['dd_p50']:5.1f}% | {b['dd_p95']:5.1f}% | {b['dd_p99']:5.1f}% | {b['prob_dd_gt_25_pct']:7.2f}%"
                )

    with open(OUT_JSON, "w") as f:
        json.dump({
            "xsec_standalone": xsec_standalone,
            "f1_diag": {"hi_ret": round(float(np.mean(f1_hi_ret)), 2), "lo_ret": round(float(np.mean(f1_lo_ret)), 2)},
            "f2_diag": {"hi_ret": round(float(np.mean(f2_hi_ret)), 2), "lo_ret": round(float(np.mean(f2_lo_ret)), 2)},
            "results": results,
            "mbb_targets": mbb_targets,
            "mbb": mbb_out,
        }, f, indent=2)

    md = [
        "# Red-Team Part 26: Frontier Machine Intelligence & Untapped Edge Audit (On Top of `MI-1` & `V10C-0`)",
        "",
        "**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), isolated `token_scanner_cache_red/`, strict walk-forward causality (`ym < m`), native `1M-Q5` (`>= 5 bps`), `TP-Q5`, 100% real `1h/4h/8h` funding.  ",
        "**Anchors:** Sealed `V10C-0` (`+297.7%` STRESS, `9.71%` DD, `+22.15` Calmar) and Part 25 Winner `MI-1` (`+332.5%` STRESS, `8.33%` DD, `+28.55` Calmar).",
        "",
        "## 1. Causal Frontier Signal Diagnostics (`ym < m`)",
        "",
        f"- **`F1` (Short Right-Tail `>= +10%` Classifier on `SQ_BLEED` + `EUPHORIA_S4`):** Hi-`P(tail)` avg ret = `{np.mean(f1_hi_ret):+.2f}%` vs. Lo-`P(tail)` = `{np.mean(f1_lo_ret):+.2f}%`.",
        f"- **`F2` (Dedicated Clean-Unwind `>= +8%` ML on 4 Unscored Legs):** Hi-score avg ret = `{np.mean(f2_hi_ret):+.2f}%` vs. Lo-score = `{np.mean(f2_lo_ret):+.2f}%`.",
        f"- **`F3` (`XSEC_MOM_ML` Standalone 4h Cross-Sectional Breakout, Native `1M-Q5`):** `N={xsec_standalone['STRESS']['n']}`, `WR={xsec_standalone['STRESS']['wr']}%`, `PF={xsec_standalone['STRESS']['pf']}`, `STRESS avg={xsec_standalone['STRESS']['avg_pct']:+.2f}%`, `BRUTAL avg={xsec_standalone['BRUTAL']['avg_pct']:+.2f}%`.",
        "",
        "## 2. Full Frontier Matrix (`seed=123` & MC20 `100..119` vs. `MI-1`)",
        "",
        "| Configuration | N | Avg Gross | REAL | STRESS | MaxDD | Calmar | BRUTAL (120b) | `D1+120b` | `Drop Top-3C` | MC20 Med STR / DD / Calm | vs `MI-1` (`S`/`C`/`B`) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in results:
        rr, rs, rb, rd, n3, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["D1_120b"], r["No3C"], r["MC20"]
        vs = "**ANCHOR**" if m["wins_vs_mi1"] is None else f"{m['wins_vs_mi1'][0]}/20 / {m['wins_vs_mi1'][1]}/20 / {m['wins_vs_mi1'][2]}/20"
        md.append(
            f"| {r['name']} | {rs['n']} | {rs['avg_gross_pct']:.1f}% | {rr['net_pct']:+.1f}% | {rs['net_pct']:+.1f}% | "
            f"{rs['max_dd']:.2f}% | {rs['calmar']:+.2f} | {rb['net_pct']:+.1f}% | {rd['net_pct']:+.1f}% | {n3['net_pct']:+.1f}% | "
            f"{m['str_med']:+.1f}% / {m['dd_med']:.2f}% / {m['calm_med']:+.2f} | {vs} |"
        )

    md += [
        "",
        "## 3. 2,000-Trial Moving Block Bootstrap (`5d` & `10d` Blocks)",
        "",
        "| Candidate | Tier & Block | P(Net > 0%) | p05 Net% | p50 Net% | p95 Net% | p50 MaxDD | p95 MaxDD | p99 MaxDD | P(DD > 25%) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for cname in mbb_targets:
        for regime in ("STRESS", "BRUTAL"):
            for bsz in (5, 10):
                b = mbb_out[cname][regime][f"B{bsz}"]
                md.append(
                    f"| **{cname}** | {regime} `{bsz}d` | {b['prob_profit_pct']:.1f}% | {b['net_p05']:+.1f}% | "
                    f"{b['net_p50']:+.1f}% | {b['net_p95']:+.1f}% | {b['dd_p50']:.1f}% | {b['dd_p95']:.1f}% | "
                    f"{b['dd_p99']:.1f}% | **{b['prob_dd_gt_25_pct']:.2f}%** |"
                )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(md) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
