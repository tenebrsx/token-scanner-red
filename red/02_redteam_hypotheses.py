#!/usr/bin/env python3
"""
RED-TEAM PART 2: Structural Hypotheses vs #58 Control (Adversarial Survival Gate)

Tests 3 clean, non-overfitted structural hypotheses strictly out-of-sample (2025-10..2026-12)
with zero lookahead leakage inside `/Users/tenebrisx/Downloads/token-scanner red`:
  - H1: Liquidation-Flush & Bounce-Fade Deterministic Priority Ranking (Zero-Filter, N ~ 415)
  - H2: Natural-Zero MM-Trap Veto (H2a: FLUSH_L chg24 < 0; H2b: SQ_BLEED prev3_ret_pct > 0; H2c: H2a+H2b+H1)
  - H3: Passive MM-Capture Limit Entry (+/- 0.5*ATR, 4-bar TTL) + Adverse Selection Audit

All hypotheses are evaluated against #58 Control across:
  REAL (40b / 25b maker), STRESS (70b / 50b maker), BRUTAL (120b / 100b maker),
  +1 Bar Delay STRESS, +1 Bar Delay BRUTAL (120b), Drop Top-1 Month, Drop Top-3 Coins.
"""

import os
import sys
import json
import math
import time
import numpy as np
import pandas as pd

RED_ROOT = "/Users/tenebrisx/Downloads/token-scanner red"
OUT_DIR = os.path.join(RED_ROOT, "red")
ENRICHED_CSV = os.path.join(OUT_DIR, "enriched_oos_58.csv")
HYP_JSON = os.path.join(OUT_DIR, "hypotheses_results.json")

sys.path.insert(0, OUT_DIR)
from importlib.machinery import SourceFileLoader

part1 = SourceFileLoader("part1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
load_klines_15m_map = part1.load_klines_15m_map
load_funding = part1.load_funding
fsum = part1.fsum
M15_MS = part1.M15_MS
HOUR_MS = part1.HOUR_MS
DAY_MS = part1.DAY_MS


def compute_causal_priority_scores(df: pd.DataFrame) -> pd.DataFrame:
    """
    Strictly causal expanding-window z-score priority (fit ONLY on prior months `ym < current_ym`,
    falling back to cross-sectional rank on the first month 2025-10 with zero future leakage).
    - FLUSH_L: higher score = deeper flush (-chg24) + stronger taker absorption (+cvd) + OI purge (-oiChg1h) + flushed funding (-frBps)
    - SQ_BLEED: higher score = live green bounce (+prev3_ret_pct) + stronger negative funding bleed (-frBps)
    """
    out = df.copy()
    out["causal_prio_score"] = 0.0
    months = sorted(out["ym"].unique())

    for side, feat_signs in [
        ("LONG", [("chg24", -1.0), ("cvd", 1.0), ("oiChg1h", -1.0), ("frBps", -1.0)]),
        ("SQ_BLEED", [("prev3_ret_pct", 1.0), ("frBps", -1.0)]),
    ]:
        s_mask = out["side"] == side
        for ym in months:
            cur_idx = out.index[s_mask & (out["ym"] == ym)]
            if len(cur_idx) == 0:
                continue
            hist = out[s_mask & (out["ym"] < ym)]
            score = np.zeros(len(cur_idx), dtype=np.float64)
            for col, sgn in feat_signs:
                vals = pd.to_numeric(out.loc[cur_idx, col], errors="coerce").to_numpy(dtype=np.float64)
                if len(hist) >= 30:
                    hvals = pd.to_numeric(hist[col], errors="coerce").dropna().to_numpy(dtype=np.float64)
                    mu = float(np.median(hvals))
                    sd = float(np.std(hvals))
                    if sd < 1e-9:
                        sd = 1.0
                    z = np.clip((np.where(np.isfinite(vals), vals, mu) - mu) / sd, -3.0, 3.0)
                else:
                    # First month fallback: strictly causal cross-sectional zero-centered sign (no future stats)
                    z = np.where(np.isfinite(vals), np.tanh(vals / (10.0 if col in ("chg24", "cvd", "frBps") else 2.0)), 0.0)
                score += sgn * z
            out.loc[cur_idx, "causal_prio_score"] = score
    return out


def sim_limit_exact(rows, fts, fpref, start_idx: int, is_long: bool, sl: float, tp: float, max_h: int, atr_pct: float, lim_mult: float = 0.5, ttl_bars: int = 4):
    """
    Strictly causal 15m limit order simulation (no lookahead):
      - Signal fires at bar k close; limit order rests starting at `start_idx` (k+1 normal, k+2 for +1 bar delay).
      - Target price: open(start_idx) * (1 - pb) for LONG, open(start_idx) * (1 + pb) for SHORT,
        where pb = min(0.05, (atr_pct / 100.0) * lim_mult).
      - If bar f touches target within `ttl_bars`, fill at target (or better if bar opens through target).
      - Conservative same-bar check on fill bar f: if bar f's adverse extreme hits SL, count SL immediately.
      - Base fee modeled at 25 bps RT (maker entry + taker exit); caller shifts by (fee_bps - 25.0).
    """
    n = len(rows)
    if start_idx < 0 or start_idx >= n:
        return None
    ref_open = rows[start_idx][1]
    if not (ref_open > 0):
        return None
    pb = min(0.05, max(0.002, (atr_pct / 100.0) * lim_mult))
    target = ref_open * (1.0 - pb) if is_long else ref_open * (1.0 + pb)

    f_idx = -1
    e_px = target
    for j in range(ttl_bars):
        idx = start_idx + j
        if idx >= n:
            break
        _, o, h, l, _, _, _ = rows[idx]
        if is_long:
            if o <= target:
                f_idx, e_px = idx, o
                break
            if l <= target:
                f_idx, e_px = idx, target
                break
        else:
            if o >= target:
                f_idx, e_px = idx, o
                break
            if h >= target:
                f_idx, e_px = idx, target
                break
    if f_idx < 0:
        return None  # unfilled

    e_ts = rows[f_idx][0]
    stop_px = e_px * (1.0 - sl) if is_long else e_px * (1.0 + sl)
    tp_px = e_px * (1.0 + tp) if is_long else e_px * (1.0 - tp)
    max_bars = max_h * 4

    for f in range(max_bars):
        idx = f_idx + f
        if idx >= n:
            break
        bt, o, h, l, c, _, _ = rows[idx]
        ref_o = e_px if f == 0 else o
        if (l <= stop_px) if is_long else (h >= stop_px):
            f_acc = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt) * 100.0
            xp = (min(stop_px, ref_o) if is_long else max(stop_px, ref_o)) * (0.996 if is_long else 1.004)
            r = max(-100.0, (((xp - e_px) if is_long else (e_px - xp)) / e_px) * 100.0 + f_acc - 0.25)
            return r, (idx - start_idx) + 1, "SL"
        if f > 0 and ((h >= tp_px) if is_long else (l <= tp_px)):
            f_acc = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt) * 100.0
            return tp * 100.0 + f_acc - 0.25, (idx - start_idx) + 1, "TP"

    last_idx = min(n - 1, f_idx + max_bars - 1)
    bt, _, _, _, cl, _, _ = rows[last_idx]
    f_end = (-1.0 if is_long else 1.0) * fsum(fts, fpref, e_ts, bt + M15_MS) * 100.0
    r = max(-100.0, (((cl - e_px) if is_long else (e_px - cl)) / e_px) * 100.0 + f_end - 0.25)
    return r, (last_idx - start_idx) + 1, "TIME"


def enrich_limit_entries(df: pd.DataFrame) -> pd.DataFrame:
    t0 = time.time()
    syms = sorted(df["sym"].unique())
    sym_cache = {s: (*load_klines_15m_map(s), *load_funding(s)) for s in syms}
    n = len(df)
    r_lim0, eb_lim0 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    r_lim1, eb_lim1 = np.full(n, np.nan), np.ones(n, dtype=np.int64)
    for i, row in enumerate(df.itertuples()):
        rows, idx_map, fts, fpref = sym_cache[row.sym]
        if rows is None:
            continue
        k = idx_map.get(int(row.ts))
        if k is None:
            continue
        is_long = (row.side == "LONG")
        sl, tp, max_h = (0.12, 0.25, 48) if is_long else (0.08, 0.16, 24)
        atr = float(row.atrPct) if np.isfinite(row.atrPct) and row.atrPct > 0 else 2.0
        s0 = sim_limit_exact(rows, fts, fpref, k + 1, is_long, sl, tp, max_h, atr, 0.5, 4)
        if s0 is not None:
            r_lim0[i], eb_lim0[i], _ = s0
        s1 = sim_limit_exact(rows, fts, fpref, k + 2, is_long, sl, tp, max_h, atr, 0.5, 4)
        if s1 is not None:
            r_lim1[i], eb_lim1[i], _ = s1
    out = df.copy()
    out["ret_lim0"] = r_lim0
    out["eb_lim0"] = eb_lim0
    out["ret_lim1"] = r_lim1
    out["eb_lim1"] = eb_lim1
    print(f"Computed causal +/-0.5*ATR limit simulations in {time.time()-t0:.1f}s")
    return out


def run_sim_custom(
    df_trades: pd.DataFrame,
    fee_bps: float = 40.0,
    base_fee_bps: float = 40.0,
    ret_col: str = "ret_none",
    eb_col: str = "eb_none",
    use_causal_prio: bool = False,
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
    df_s = df_s[np.isfinite(df_s[ret_col])]
    if drop_months:
        df_s = df_s[~df_s["ym"].isin(drop_months)]
    if drop_coins:
        df_s = df_s[~df_s["sym"].isin(drop_coins)]
    if df_s.empty:
        return {"net_pct": 0.0, "cagr": 0.0, "sharpe": 0.0, "max_dd": 0.0, "calmar": 0.0, "pf": 0.0, "wr": 0.0, "n": 0, "buckets": {}}

    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    if use_causal_prio:
        df_s["neg_score"] = -df_s["causal_prio_score"]
        df_s = df_s.sort_values(["ts", "prio", "neg_score", "rnd_tie"]).reset_index(drop=True)
    else:
        df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    fee_delta_pct = (fee_bps - base_fee_bps) / 100.0
    eq = 1000.0
    peak = 1000.0
    max_dd = 0.0
    active = []
    recent_l, recent_s = [], []
    exec_rets = []
    m_pnl, c_pnl = {}, {}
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

    top_m = sorted(m_pnl.items(), key=lambda x: x[1], reverse=True)
    top_c = sorted(c_pnl.items(), key=lambda x: x[1], reverse=True)
    return {
        "net_pct": round(net_pct, 2), "cagr": round(cagr, 2), "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2), "calmar": round(calmar, 2), "pf": round(pf, 2),
        "wr": round(wr, 1), "n": len(arr),
        "buckets": {k: bstat(v) for k, v in buckets.items()},
        "top_months": [(k, round(v, 1)) for k, v in top_m[:3]],
        "top_coins": [(k, round(v, 1)) for k, v in top_c[:3]],
    }


def eval_variant(name: str, df_sub: pd.DataFrame, use_causal_prio: bool, is_limit: bool = False):
    ret0, eb0 = ("ret_lim0", "eb_lim0") if is_limit else ("ret_none", "eb_none")
    ret1, eb1 = ("ret_lim1", "eb_lim1") if is_limit else ("ret_delay1", "eb_delay1")
    base_f = 25.0 if is_limit else 40.0
    f_real = 25.0 if is_limit else 40.0
    f_str = 50.0 if is_limit else 70.0
    f_bru = 120.0  # Adversarial gate always tests strict 120 bps brutal friction!

    r_real = run_sim_custom(df_sub, fee_bps=f_real, base_fee_bps=base_f, ret_col=ret0, eb_col=eb0, use_causal_prio=use_causal_prio)
    r_str = run_sim_custom(df_sub, fee_bps=f_str, base_fee_bps=base_f, ret_col=ret0, eb_col=eb0, use_causal_prio=use_causal_prio)
    r_bru = run_sim_custom(df_sub, fee_bps=f_bru, base_fee_bps=base_f, ret_col=ret0, eb_col=eb0, use_causal_prio=use_causal_prio)
    r_d1s = run_sim_custom(df_sub, fee_bps=f_str, base_fee_bps=base_f, ret_col=ret1, eb_col=eb1, use_causal_prio=use_causal_prio)
    r_d1b = run_sim_custom(df_sub, fee_bps=f_bru, base_fee_bps=base_f, ret_col=ret1, eb_col=eb1, use_causal_prio=use_causal_prio)

    top1_m = [r_str["top_months"][0][0]] if r_str["top_months"] else []
    top3_c = [x[0] for x in r_str["top_coins"][:3]] if r_str["top_coins"] else []
    r_no1m = run_sim_custom(df_sub, fee_bps=f_str, base_fee_bps=base_f, ret_col=ret0, eb_col=eb0, use_causal_prio=use_causal_prio, drop_months=top1_m)
    r_no3c = run_sim_custom(df_sub, fee_bps=f_str, base_fee_bps=base_f, ret_col=ret0, eb_col=eb0, use_causal_prio=use_causal_prio, drop_coins=top3_c)

    # Adversarial Survival Gate check vs #58 Control (+85.8% REAL, +57.7% STRESS, 19.5% MaxDD, 1.23 PF)
    gate_pass = (
        r_real["net_pct"] > 85.8
        and r_str["net_pct"] > 57.7
        and r_str["max_dd"] <= 19.5
        and r_str["pf"] > 1.23
        and r_bru["net_pct"] > 0.0
        and r_d1s["net_pct"] > 0.0
        and r_d1b["net_pct"] > 0.0
    )
    return {
        "name": name,
        "gate_pass": gate_pass,
        "REAL": r_real,
        "STRESS": r_str,
        "BRUTAL_120b": r_bru,
        "DELAY1_STR": r_d1s,
        "DELAY1_120b": r_d1b,
        "DROP_TOP1M_STR": r_no1m,
        "DROP_TOP3C_STR": r_no3c,
    }


def main():
    df = pd.read_csv(ENRICHED_CSV)
    df = compute_causal_priority_scores(df)
    df = enrich_limit_entries(df)

    # 20-seed Monte Carlo audit on #58 Control's random tie-break variance
    mc_nets, mc_pfs, mc_dds = [], [], []
    for sd in range(100, 120):
        r = run_sim_custom(df, fee_bps=70.0, use_causal_prio=False, seed=sd)
        mc_nets.append(r["net_pct"])
        mc_pfs.append(r["pf"])
        mc_dds.append(r["max_dd"])
    mc_summary = {
        "seeds": 20,
        "net_pct_min_med_max": [round(float(np.min(mc_nets)), 1), round(float(np.median(mc_nets)), 1), round(float(np.max(mc_nets)), 1)],
        "pf_min_med_max": [round(float(np.min(mc_pfs)), 2), round(float(np.median(mc_pfs)), 2), round(float(np.max(mc_pfs)), 2)],
        "dd_min_med_max": [round(float(np.min(mc_dds)), 1), round(float(np.median(mc_dds)), 1), round(float(np.max(mc_dds)), 1)],
    }

    # Adverse selection audit for H3 (+/-0.5*ATR limit)
    adv_audit = {}
    for bk, s in [("FLUSH_L", "LONG"), ("SQ_BLEED", "SQ_BLEED")]:
        sub = df[df["side"] == s]
        filled = sub[np.isfinite(sub["ret_lim0"])]
        missed = sub[~np.isfinite(sub["ret_lim0"])]
        adv_audit[bk] = {
            "total": int(len(sub)),
            "filled_n": int(len(filled)),
            "fill_rate_pct": round(100.0 * len(filled) / max(1, len(sub)), 1),
            "filled_mkt_avg": round(float(filled["ret_none"].mean()), 2) if len(filled) else 0.0,
            "filled_lim_avg": round(float(filled["ret_lim0"].mean()), 2) if len(filled) else 0.0,
            "missed_mkt_avg": round(float(missed["ret_none"].mean()), 2) if len(missed) else 0.0,
        }

    # Build clean hypothesis datasets
    df_h2a = df[(df["side"] == "SQ_BLEED") | ((df["side"] == "LONG") & (df["chg24"] < 0.0))].copy()
    df_h2b = df[(df["side"] == "LONG") | ((df["side"] == "SQ_BLEED") & (df["prev3_ret_pct"] > 0.0))].copy()
    df_h2c = df[((df["side"] == "LONG") & (df["chg24"] < 0.0)) | ((df["side"] == "SQ_BLEED") & (df["prev3_ret_pct"] > 0.0))].copy()

    variants = [
        eval_variant("CTRL (#58 v8-UP10-SQ)", df, use_causal_prio=False, is_limit=False),
        eval_variant("H1: Causal Footprint Priority", df, use_causal_prio=True, is_limit=False),
        eval_variant("H2a: FLUSH_L Genuine Flush (chg24<0)", df_h2a, use_causal_prio=False, is_limit=False),
        eval_variant("H2b: SQ_BLEED Bounce-Fade (prev3>0)", df_h2b, use_causal_prio=False, is_limit=False),
        eval_variant("H2c: H1 + Natural-Zero Vetoes", df_h2c, use_causal_prio=True, is_limit=False),
        eval_variant("H3: Passive +/-0.5*ATR Limit", df, use_causal_prio=False, is_limit=True),
        eval_variant("H3+H1: Passive Limit + Causal Prio", df, use_causal_prio=True, is_limit=True),
    ]

    print("\n=== #58 CONTROL 20-SEED RANDOM TIE-BREAK AUDIT (STRESS 70b) ===")
    print(f"  Net%: min={mc_summary['net_pct_min_med_max'][0]:+.1f}% | med={mc_summary['net_pct_min_med_max'][1]:+.1f}% | max={mc_summary['net_pct_min_med_max'][2]:+.1f}%")
    print(f"  PF:   min={mc_summary['pf_min_med_max'][0]:.2f} | med={mc_summary['pf_min_med_max'][1]:.2f} | max={mc_summary['pf_min_med_max'][2]:.2f}")
    print(f"  DD:   min={mc_summary['dd_min_med_max'][0]:.1f}% | med={mc_summary['dd_min_med_max'][1]:.1f}% | max={mc_summary['dd_min_med_max'][2]:.1f}%")

    print("\n=== H3 ADVERSE SELECTION AUDIT (+/-0.5*ATR 4-bar Limit) ===")
    for bk, a in adv_audit.items():
        print(f"  {bk:8s}: Fill={a['fill_rate_pct']:4.1f}% ({a['filled_n']}/{a['total']}) | Filled MktAvg={a['filled_mkt_avg']:+.2f}% -> LimAvg={a['filled_lim_avg']:+.2f}% | Missed-Rocket MktAvg={a['missed_mkt_avg']:+.2f}%")

    print("\n=== RED-TEAM HYPOTHESES: ADVERSARIAL SURVIVAL GATE (15 OOS MONTHS) ===")
    print(f"{'Variant':36s} | {'Gate':4s} | {'REAL':7s} | {'STR%':7s} | {'DD%':5s} | {'PF':4s} | {'N':3s} | {'120b':7s} | {'D1+70':7s} | {'D1+120':7s} | {'No1M':6s} | {'No3C':6s}")
    print("-" * 124)
    for v in variants:
        r, s, b, d1s, d1b, nm, nc = v["REAL"], v["STRESS"], v["BRUTAL_120b"], v["DELAY1_STR"], v["DELAY1_120b"], v["DROP_TOP1M_STR"], v["DROP_TOP3C_STR"]
        gp = "PASS" if v["gate_pass"] else "FAIL"
        print(f"{v['name']:36s} | {gp:4s} | {r['net_pct']:+6.1f}% | {s['net_pct']:+6.1f}% | {s['max_dd']:4.1f}% | {s['pf']:4.2f} | {s['n']:3d} | {b['net_pct']:+6.1f}% | {d1s['net_pct']:+6.1f}% | {d1b['net_pct']:+6.1f}% | {nm['net_pct']:+5.1f}% | {nc['net_pct']:+5.1f}%")

    print("\n=== PER-BUCKET STRESS (70b / 50b maker) BREAKDOWN ===")
    for v in variants:
        fl = v["STRESS"]["buckets"].get("FLUSH_L", {})
        sq = v["STRESS"]["buckets"].get("SQ_BLEED", {})
        print(f"  {v['name']:36s} | FL: n={fl.get('n',0):3d} PF={fl.get('pf',0):4.2f} BE={fl.get('be_bps',0):4.0f}b | SQ: n={sq.get('n',0):3d} PF={sq.get('pf',0):4.2f} BE={sq.get('be_bps',0):4.0f}b")

    with open(HYP_JSON, "w") as f:
        json.dump({"mc_control": mc_summary, "adverse_selection": adv_audit, "variants": variants}, f, indent=2)
    print(f"\nSaved -> {HYP_JSON}")


if __name__ == "__main__":
    main()
