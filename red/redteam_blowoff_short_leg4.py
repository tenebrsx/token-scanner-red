#!/usr/bin/env python3
"""
RED-TEAM PART 12: Short-Side Blowoff & Overheated-Long Fade Discovery (`S1`–`S4`)

Strictly isolated inside `/Users/tenebrisx/Downloads/token-scanner red` using `token_scanner_cache_red/`.
Zero lookahead leakage. Never starts a live server or touches port 3040 / port 3045.

Tests 4 pre-specified, structurally distinct short-side blowoff / overheated-long fade legs across
15 unseen OOS months (`2025-10` to `2026-12`), both STANDALONE and unified with `v9-UNIFIED-C3M2` (20 seeds):
  - S1 (`INV_SL_8H`):          Symmetric mirror of `#59 INV8H`: invert `r23_sl` Strong Longs into Shorts with
                               `+0.50 * ATR` passive limit on native 1m bars (4h TTL, 8h max hold).
  - S2 (`BLOWOFF_STRETCH_S`):  Native 15m vertical pump (`ret24h >= +25%`), `frBps >= +5`, upper exhaustion
                               (24h-high sweep or `upper_wick >= 0.40` with `range >= 1.5*ATR14`), `qv24 >= $10M`,
                               Passive Limit `+0.35*ATR14`, SL +10% / TP -20%, 48h max hold, 24h stag cut.
  - S3 (`PARABOLIC_CLIMAX_S`): Native 15m parabolic climax (`ret24h >= +35%`, `ret4h >= +12%`, `bar_qv >= 4x` avg,
                               new 24h high + `clv <= 0.45`, `qv24 >= $10M`), Passive Limit `+0.35*ATR14`,
                               SL +10% / TP -20%, 48h max hold, 24h stag cut.
  - S4 (`EXTREME_FR_BLEED_S`): Native 15m extreme positive funding (`frBps >= +15`), `ret24h >= +15%`, 45m stall
                               (`close[k] < close[k-3]`, `qv24 >= $10M`), Passive Limit `+0.25*ATR14`,
                               SL +10% / TP -20%, 48h max hold, 24h stag cut.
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
OUT_JSON = os.path.join(OUT_DIR, "blowoff_short_leg4_results.json")
OUT_MD = os.path.join(OUT_DIR, "BLOWOFF_SHORT_LEG4_REPORT.md")

p1 = SourceFileLoader("p1", os.path.join(OUT_DIR, "01_autopsy_and_microstructure.py")).load_module()
p4 = SourceFileLoader("p4", os.path.join(OUT_DIR, "redteam_portfolio_synergy.py")).load_module()
p6 = SourceFileLoader("p6", os.path.join(OUT_DIR, "redteam_v9_capital_push.py")).load_module()
p7 = SourceFileLoader("p7", os.path.join(OUT_DIR, "redteam_poker_ml_meta.py")).load_module()
p11 = SourceFileLoader("p11", os.path.join(OUT_DIR, "redteam_leg4_leg5_discovery.py")).load_module()

M15_MS = p1.M15_MS
HOUR_MS = p1.HOUR_MS
DAY_MS = p1.DAY_MS
OOS_START_MS = p1.OOS_START_MS
OOS_END_MS = p1.OOS_END_MS


def scan_s2_s3_s4(syms):
    tr_s2, tr_s3, tr_s4 = [], [], []
    for sym in syms:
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
        avg_qv_15m = np.maximum(1.0, qv24 / 96.0)
        qv_mult = qv / avg_qv_15m

        prev_c = np.concatenate(([c[0]], c[:-1]))
        tr = np.maximum(h - l, np.maximum(np.abs(h - prev_c), np.abs(l - prev_c)))
        cs_tr = np.concatenate(([0.0], np.cumsum(tr)))
        atr14 = np.zeros(n, dtype=np.float64)
        atr14[14:] = (cs_tr[15:] - cs_tr[1 : n - 13]) / 14.0

        ret24 = np.zeros(n, dtype=np.float64)
        ret24[96:] = np.divide(c[96:] - c[:-96], c[:-96], out=np.zeros(n - 96), where=c[:-96] > 0) * 100.0
        ret4 = np.zeros(n, dtype=np.float64)
        ret4[16:] = np.divide(c[16:] - c[:-16], c[:-16], out=np.zeros(n - 16), where=c[:-16] > 0) * 100.0

        prev_3_c = np.concatenate((c[:3], c[:-3]))
        s_h = pd.Series(h).shift(1).rolling(96, min_periods=96).max().to_numpy()
        rng_hl = np.maximum(1e-12, h - l)
        up_wick = (h - np.maximum(o, c)) / rng_hl
        clv = (c - l) / rng_hl

        fts, fpref = p1.load_funding(sym)
        fr_bps = p11.latest_funding_bps_vec(fts, fpref, ts)

        oos_mask = (ts >= OOS_START_MS) & (ts <= OOS_END_MS) & (qv24 >= 10_000_000.0) & (atr14 > 0)

        # S2: Vertical pump (+25% 24h) + positive funding (>= +5 bps) + upper exhaustion
        s2_idx = np.flatnonzero(
            oos_mask & np.isfinite(s_h)
            & (ret24 >= 25.0)
            & (fr_bps >= 5.0)
            & (h >= s_h)
            & ((c < o) | ((up_wick >= 0.40) & (rng_hl >= 1.5 * atr14)))
        )
        last_2 = -10**18
        for k in s2_idx:
            tk = int(ts[k])
            if tk - last_2 < 24 * HOUR_MS:
                continue
            lim_px = float(c[k] + 0.35 * atr14[k])
            sim = p11.sim_limit_15m_0b(rows, fts, fpref, int(k), False, lim_px, ttl_bars=16, sl=0.10, tp=0.20, max_h=48, stag_thresh_pct=3.0)
            if sim is None:
                continue
            fill_ts, r0, eb, reason = sim
            last_2 = tk
            ym = datetime.fromtimestamp(fill_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            tr_s2.append({
                "sym": sym, "ts": fill_ts, "ym": ym, "side": "SHORT",
                "raw_ret_0b": r0, "exit_ts": fill_ts + eb * M15_MS, "reason": reason, "is_maker": True,
            })

        # S3: Parabolic climax (+35% 24h, +12% 4h, >= 4x vol, new 24h high, clv <= 0.45)
        s3_idx = np.flatnonzero(
            oos_mask & np.isfinite(s_h)
            & (ret24 >= 35.0)
            & (ret4 >= 12.0)
            & (qv_mult >= 4.0)
            & (h >= s_h)
            & (clv <= 0.45)
        )
        last_3 = -10**18
        for k in s3_idx:
            tk = int(ts[k])
            if tk - last_3 < 24 * HOUR_MS:
                continue
            lim_px = float(c[k] + 0.35 * atr14[k])
            sim = p11.sim_limit_15m_0b(rows, fts, fpref, int(k), False, lim_px, ttl_bars=16, sl=0.10, tp=0.20, max_h=48, stag_thresh_pct=3.0)
            if sim is None:
                continue
            fill_ts, r0, eb, reason = sim
            last_3 = tk
            ym = datetime.fromtimestamp(fill_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            tr_s3.append({
                "sym": sym, "ts": fill_ts, "ym": ym, "side": "SHORT",
                "raw_ret_0b": r0, "exit_ts": fill_ts + eb * M15_MS, "reason": reason, "is_maker": True,
            })

        # S4: Extreme positive funding (>= +15 bps) + ret24 >= +15% + 45m stall (c[k] < c[k-3])
        s4_idx = np.flatnonzero(
            oos_mask
            & (fr_bps >= 15.0)
            & (ret24 >= 15.0)
            & (c < prev_3_c)
        )
        last_4 = -10**18
        for k in s4_idx:
            tk = int(ts[k])
            if tk - last_4 < 24 * HOUR_MS:
                continue
            lim_px = float(c[k] + 0.25 * atr14[k])
            sim = p11.sim_limit_15m_0b(rows, fts, fpref, int(k), False, lim_px, ttl_bars=16, sl=0.10, tp=0.20, max_h=48, stag_thresh_pct=3.0)
            if sim is None:
                continue
            fill_ts, r0, eb, reason = sim
            last_4 = tk
            ym = datetime.fromtimestamp(fill_ts / 1000, tz=timezone.utc).strftime("%Y-%m")
            tr_s4.append({
                "sym": sym, "ts": fill_ts, "ym": ym, "side": "SHORT",
                "raw_ret_0b": r0, "exit_ts": fill_ts + eb * M15_MS, "reason": reason, "is_maker": True,
            })

    return tr_s2, tr_s3, tr_s4


def main():
    t0 = time.time()
    print("=== RED-TEAM PART 12: SHORT-SIDE BLOWOFF & OVERHEATED-LONG FADE DISCOVERY (S1-S4) ===")

    # 1. Reconstruct locked v9-UNIFIED-C3M2 baseline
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

    # Load #59 INV8H (`ss` -> LONG) AND S1 (`sl` -> SHORT) on native 1m bars
    raw59 = json.load(open(CAND_59_PATH))
    ss_oos = [c for c in raw59["ss"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    sl_oos = [c for c in raw59["sl"] if OOS_START_MS <= int(c["eTs"]) <= OOS_END_MS]
    yms_59 = {}
    for c in ss_oos + sl_oos:
        tc = int(c["eTs"])
        s = yms_59.setdefault(c["sym"], set())
        s.add(datetime.fromtimestamp(tc / 1000, tz=timezone.utc).strftime("%Y-%m"))
        s.add(datetime.fromtimestamp((tc + 24 * HOUR_MS) / 1000, tz=timezone.utc).strftime("%Y-%m"))
    bars_59 = {sym: p1.load_1m_for_59(sym, yms) for sym, yms in yms_59.items()}
    fund_59 = {sym: p1.load_funding(sym) for sym in yms_59}
    tr_59_0, _ = p4.sim_59_candidates(ss_oos, bars_59, fund_59, is_long=True, lim_atr=0.50, delay_15m=False)
    tr_s1_raw, _ = p4.sim_59_candidates(sl_oos, bars_59, fund_59, is_long=False, lim_atr=0.50, delay_15m=False)
    tr_s1 = [{**tr, "side": "SHORT"} for tr in tr_s1_raw]

    # Scan S2, S3, S4 natively across all 186 coins
    t_s = time.time()
    syms_15m = p11.discover_15m_symbols()
    tr_s2, tr_s3, tr_s4 = scan_s2_s3_s4(syms_15m)
    print(f"Scanned {len(syms_15m)} coins in {time.time()-t_s:.1f}s -> S1={len(tr_s1)}, S2={len(tr_s2)}, S3={len(tr_s3)}, S4={len(tr_s4)}")

    # Baseline B0
    b0_real = p11.run_unified_with_extra(df_c3m2, tr_59_0, [], 40.0, 25.0, 25.0, grid, seed=123)
    b0_str  = p11.run_unified_with_extra(df_c3m2, tr_59_0, [], 70.0, 50.0, 50.0, grid, seed=123)
    b0_120  = p11.run_unified_with_extra(df_c3m2, tr_59_0, [], 120.0, 120.0, 120.0, grid, seed=123)
    b0_dr = b0_str["daily_ret"]
    b0_mc_str, b0_mc_calm, b0_mc_120 = [], [], []
    for sd in range(100, 120):
        rs = p11.run_unified_with_extra(df_c3m2, tr_59_0, [], 70.0, 50.0, 50.0, grid, seed=sd)
        rb = p11.run_unified_with_extra(df_c3m2, tr_59_0, [], 120.0, 120.0, 120.0, grid, seed=sd)
        b0_mc_str.append(rs["net_pct"]); b0_mc_calm.append(rs["calmar"]); b0_mc_120.append(rb["net_pct"])

    cands = [
        ("S1: INV_SL_8H Mirror Short (+0.50*ATR 1m)",       tr_s1, 25.0, 50.0, 120.0),
        ("S2: Blowoff Pump+PosFR Exhaustion (+0.35*ATR)",   tr_s2, 25.0, 50.0, 120.0),
        ("S3: Parabolic Climax Vol+CLV Fade (+0.35*ATR)",   tr_s3, 25.0, 50.0, 120.0),
        ("S4: Extreme PosFR (>=+15b) 45m Stall (+0.25*ATR)",tr_s4, 25.0, 50.0, 120.0),
    ]

    standalone_res, unified_res = [], []
    for name, trs, fr, fs, fb in cands:
        sr, ss, sb = p11.eval_standalone(trs, grid, fr, fs, fb, seed=123)
        corr = float(np.corrcoef(ss["daily_ret"], b0_dr)[0, 1]) if np.std(ss["daily_ret"]) > 1e-9 else 0.0
        st_pass = bool(ss["net_pct"] > 0 and sb["net_pct"] > 0 and ss["pf"] >= 1.25 and ss["be_bps"] >= 120.0)
        standalone_res.append({
            "name": name, "raw_n": len(trs), "pass": st_pass, "corr_v9": round(corr, 3),
            "REAL": {k: v for k, v in sr.items() if k != "daily_ret"},
            "STRESS": {k: v for k, v in ss.items() if k != "daily_ret"},
            "BRUTAL": {k: v for k, v in sb.items() if k != "daily_ret"},
        })

        ur = p11.run_unified_with_extra(df_c3m2, tr_59_0, trs, 40.0, 25.0, fr, grid, extra_mult=1.0, seed=123)
        us = p11.run_unified_with_extra(df_c3m2, tr_59_0, trs, 70.0, 50.0, fs, grid, extra_mult=1.0, seed=123)
        ub = p11.run_unified_with_extra(df_c3m2, tr_59_0, trs, 120.0, 120.0, fb, grid, extra_mult=1.0, seed=123)
        mc_str, mc_dd, mc_calm, mc_120 = [], [], [], []
        for sd in range(100, 120):
            rs = p11.run_unified_with_extra(df_c3m2, tr_59_0, trs, 70.0, 50.0, fs, grid, extra_mult=1.0, seed=sd)
            rb = p11.run_unified_with_extra(df_c3m2, tr_59_0, trs, 120.0, 120.0, fb, grid, extra_mult=1.0, seed=sd)
            mc_str.append(rs["net_pct"]); mc_dd.append(rs["max_dd"]); mc_calm.append(rs["calmar"]); mc_120.append(rb["net_pct"])
        w_str = sum(1 for a, b in zip(mc_str, b0_mc_str) if a > b)
        w_calm = sum(1 for a, b in zip(mc_calm, b0_mc_calm) if a > b)
        w_120 = sum(1 for a, b in zip(mc_120, b0_mc_120) if a > b)
        u_pass = bool(
            st_pass and us["net_pct"] > b0_str["net_pct"] and us["calmar"] > b0_str["calmar"]
            and ub["net_pct"] > b0_120["net_pct"] and us["max_dd"] <= 12.5
            and w_str == 20 and w_calm == 20 and w_120 == 20
        )
        unified_res.append({
            "name": f"v9 + {name.split(':')[0]}", "full_name": name, "pass": u_pass,
            "REAL": {k: v for k, v in ur.items() if k != "daily_ret"},
            "STRESS": {k: v for k, v in us.items() if k != "daily_ret"},
            "BRUTAL": {k: v for k, v in ub.items() if k != "daily_ret"},
            "MC20": {
                "str_med": round(float(np.median(mc_str)), 1),
                "dd_med": round(float(np.median(mc_dd)), 2),
                "calm_med": round(float(np.median(mc_calm)), 2),
                "b120_med": round(float(np.median(mc_120)), 1),
                "wins_str": w_str, "wins_calm": w_calm, "wins_120b": w_120,
            },
        })

    print("\n=== 1. STANDALONE SHORT-SIDE BLOWOFF LEGS (15 UNSEEN OOS MONTHS, 10-SLOT POOL) ===")
    print(f"{'Candidate Leg':50s} | {'Gate':4s} | {'N':4s} | {'WR(S)':5s} | {'PF(S)':5s} | {'BE_bps':7s} | {'REAL':7s} | {'STR%':7s} | {'120b':7s} | {'MaxDD':6s} | {'Corr':5s}")
    print("-" * 132)
    for r in standalone_res:
        sr, ss, sb = r["REAL"], r["STRESS"], r["BRUTAL"]
        gp = "PASS" if r["pass"] else "FAIL"
        print(f"{r['name']:50s} | {gp:4s} | {ss['n']:4d} | {ss['wr']:4.1f}% | {ss['pf']:5.2f} | {ss['be_bps']:+6.1f}b | {sr['net_pct']:+6.1f}% | {ss['net_pct']:+6.1f}% | {sb['net_pct']:+6.1f}% | {ss['max_dd']:5.2f}% | {r['corr_v9']:+5.2f}")

    print("\n=== 2. UNIFIED PORTFOLIO SYNERGY WITH v9-UNIFIED-C3M2 (seed=123 & 20-SEED MC) ===")
    print(f"{'Portfolio':24s} | {'Gate':4s} | {'N':4s} | {'+Leg':4s} | {'REAL':7s} | {'STR%':7s} | {'MaxDD':6s} | {'Calm':5s} | {'Shrp':5s} | {'120b':7s} | {'MC20 (STR/Calm/120b)':20s}")
    print("-" * 124)
    print(f"{'B0: v9-UNIFIED-C3M2':24s} | {'BASE':4s} | {b0_str['n']:4d} | {0:4d} | {b0_real['net_pct']:+6.1f}% | {b0_str['net_pct']:+6.1f}% | {b0_str['max_dd']:5.2f}% | {b0_str['calmar']:+5.2f} | {b0_str['sharpe']:+5.2f} | {b0_120['net_pct']:+6.1f}% | {'BASE':20s}")
    for r in unified_res:
        ur, us, ub, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["MC20"]
        gp = "PASS" if r["pass"] else "FAIL"
        vs = f"{m['wins_str']}/20 | {m['wins_calm']}/20 | {m['wins_120b']}/20"
        print(f"{r['name']:24s} | {gp:4s} | {us['n']:4d} | {us['extra_n']:4d} | {ur['net_pct']:+6.1f}% | {us['net_pct']:+6.1f}% | {us['max_dd']:5.2f}% | {us['calmar']:+5.2f} | {us['sharpe']:+5.2f} | {ub['net_pct']:+6.1f}% | {vs:20s}")

    with open(OUT_JSON, "w") as f:
        json.dump({"standalone": standalone_res, "unified": unified_res}, f, indent=2)

    winners = [r["name"] for r in unified_res if r["pass"]]
    verdict = (
        f"SHORT-SIDE LEG 4 APPROVED ({', '.join(winners)})"
        if winners
        else "NO FULL 20/20 GATE PASS — SEE STANDALONE & SYNERGY AUTOPSIES"
    )

    lines = [
        "# Red-Team Part 12: Short-Side Blowoff & Overheated-Long Fade Discovery (`S1`–`S4`)",
        "",
        f"**Verdict:** **{verdict}**  ",
        f"**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage, scanned `{len(syms_15m)}` coins natively inside `token_scanner_cache_red/`.  ",
        "**Standalone Gate:** Positive `REAL`, `STRESS`, and `BRUTAL (120b)`, `STRESS PF >= 1.25`, `Breakeven >= +120 bps`.  ",
        "**Portfolio Synergy Gate:** Beat `v9-UNIFIED-C3M2` (`+135.7%` STRESS, `+8.70` Calmar, `+78.8%` 120b), `MaxDD <= 12.5%`, and `20/20` seed dominance.",
        "",
        "## 1. Standalone Short-Side Blowoff Performance (`seed=123`)",
        "",
        "| Candidate Leg | Gate | N | WR (STR) | PF (STR) | Breakeven | REAL | STRESS | BRUTAL (120b) | MaxDD (STR) | Corr vs v9 |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
    ]
    for r in standalone_res:
        sr, ss, sb = r["REAL"], r["STRESS"], r["BRUTAL"]
        gp = "PASS" if r["pass"] else "FAIL"
        lines.append(
            f"| {r['name']} | **{gp}** | {ss['n']} | {ss['wr']:.1f}% | {ss['pf']:.2f} | **{ss['be_bps']:+.1f}b** | "
            f"{sr['net_pct']:+.1f}% | {ss['net_pct']:+.1f}% | {sb['net_pct']:+.1f}% | {ss['max_dd']:.2f}% | {r['corr_v9']:+.2f} |"
        )

    lines += [
        "",
        "## 2. Unified Portfolio Synergy with `v9-UNIFIED-C3M2` (`seed=123` & 20-Seed MC)",
        "",
        "| Portfolio | Gate | Total N | +Leg N | REAL | STRESS | MaxDD | Calmar | Sharpe | BRUTAL (120b) | MC20 Wins (STR / Calm / 120b) |",
        "| :--- | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: | :---: |",
        f"| **B0: v9-UNIFIED-C3M2 Control** | **BASE** | {b0_str['n']} | 0 | {b0_real['net_pct']:+.1f}% | {b0_str['net_pct']:+.1f}% | {b0_str['max_dd']:.2f}% | {b0_str['calmar']:+.2f} | {b0_str['sharpe']:+.2f} | {b0_120['net_pct']:+.1f}% | **BASE** |",
    ]
    for r in unified_res:
        ur, us, ub, m = r["REAL"], r["STRESS"], r["BRUTAL"], r["MC20"]
        gp = "PASS" if r["pass"] else "FAIL"
        lines.append(
            f"| {r['name']} | **{gp}** | {us['n']} | +{us['extra_n']} | {ur['net_pct']:+.1f}% | {us['net_pct']:+.1f}% | "
            f"{us['max_dd']:.2f}% | {us['calmar']:+.2f} | {us['sharpe']:+.2f} | {ub['net_pct']:+.1f}% | **{m['wins_str']}/20 / {m['wins_calm']}/20 / {m['wins_120b']}/20** |"
        )

    with open(OUT_MD, "w") as f:
        f.write("\n".join(lines) + "\n")
    print(f"\nCompleted in {time.time()-t0:.1f}s\nSaved -> {OUT_JSON}\nSaved -> {OUT_MD}")


if __name__ == "__main__":
    main()
