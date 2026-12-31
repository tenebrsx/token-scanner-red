#!/usr/bin/env python3
"""
Trade Reviewer Engine v8 — Low-Cap Universe Expansion Walk-Forward Experiment
Strict 15-Month Unseen OOS Window: 2025-10 to 2026-12 (Zero Lookahead Leakage)
Architecture: v7-A2-0 (FLUSH_L 1.00x + SQ_BLEED 1.50x, CALM_L Disabled, 10s, Uncapped, Pace2)

Variants:
  v8-0 (Baseline Control):       24h vol >= $5M, >= 200 bars (50h) [exact v7-A2-0 control]
  v8-A (Lower Volume Gate):      24h vol >= $1.5M, >= 200 bars (50h)
  v8-B (Faster New-Listing):     24h vol >= $1.5M, >= 96 bars (24h)
  v8-C (Liquidity-Guarded):      24h vol >= $1.5M, >= 96 bars (24h) + 15m bar vol >= $50k
                                 + volume-scaled RT slippage penalty for sub-$5M symbols

Fee Tiers:
  REAL:          0.40% RT (40 bps)
  STRESS:        0.70% RT (70 bps)
  LOWCAP_STRESS: 1.20% RT (120 bps)
"""

import os
import math
import numpy as np
import pandas as pd

from trade_reviewer_v7 import (
    BASE_DIR,
    CSV_PATH,
    M15_MS,
    HOUR_MS,
    DAY_MS,
    walk_forward_longs_v6,
)

CSV_V8_PATH = os.path.join(BASE_DIR, "dataset_18m_v8_lowcap.csv")
REPORT_PATH = os.path.join(BASE_DIR, "REVIEWER_REPORT_V8_LOWCAP.md")
AUTOPSY_PATH = os.path.abspath(os.path.join(BASE_DIR, "../signal_remodel_lab/AUTOPSY_LOG_V8_LOWCAP.md"))


def volume_scaled_slippage_bps(qv24_usd: float) -> float:
    """Empirical inverse-liquidity extra RT slippage (bps) for sub-$5M 24h-vol symbols."""
    if qv24_usd >= 5_000_000.0:
        return 0.0
    q = max(1_500_000.0, float(qv24_usd))
    return min(80.0, 15.0 * (5_000_000.0 / q - 1.0))


def run_portfolio_v8(
    df_trades: pd.DataFrame,
    fee_bps: float = 40.0,
    apply_vol_slippage: bool = False,
    mult_flush_l: float = 1.0,
    mult_short: float = 1.5,
    max_slots: int = 10,
    max_per_4h: int = 2,
    seed: int = 123,
):
    """Strict causal portfolio simulator matching v7-A2-0 with per-bucket and per-liquidity-tier attribution."""
    rng = np.random.default_rng(seed)
    df_s = df_trades.copy()
    df_s["rnd_tie"] = rng.random(len(df_s))
    df_s["prio"] = np.where((df_s["side"] == "LONG") & (df_s["is_btc_flush"] == 1), 0, 1)
    df_s = df_s.sort_values(["ts", "prio", "rnd_tie"]).reset_index(drop=True)

    fee_delta_pct = (fee_bps - 40.0) / 100.0

    start_eq = 1000.0
    eq = start_eq
    peak = start_eq
    max_dd = 0.0

    active = []
    recent_filled_long = []
    recent_filled_short = []
    exec_rets = []
    exec_pnls = []
    n_long, n_short = 0, 0
    m_pnl = {}

    buckets = {
        "FLUSH_L":  {"rets": [], "pnl": 0.0, "extra_bps": []},
        "SQ_BLEED": {"rets": [], "pnl": 0.0, "extra_bps": []},
    }
    vol_tiers = {
        "LOWCAP_1.5M_5M": {"rets": [], "pnl": 0.0, "n_l": 0, "n_s": 0, "extra_bps": []},
        "BASE_5M_PLUS":   {"rets": [], "pnl": 0.0, "n_l": 0, "n_s": 0, "extra_bps": []},
    }
    age_tiers = {
        "FRESH_96_199": {"rets": [], "pnl": 0.0},
        "ESTAB_200_PLUS": {"rets": [], "pnl": 0.0},
    }

    t_min = int(df_s["ts"].min())
    t_max = int(df_s["ts"].max())
    daily_eq = []
    open_counts = []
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
                buckets[p["bucket"]]["rets"].append(p["ret"])
                buckets[p["bucket"]]["pnl"] += pnl
                buckets[p["bucket"]]["extra_bps"].append(p["extra_bps"])

                vt = vol_tiers[p["vol_tier"]]
                vt["rets"].append(p["ret"])
                vt["pnl"] += pnl
                vt["extra_bps"].append(p["extra_bps"])
                if p["side"] == "LONG":
                    vt["n_l"] += 1
                else:
                    vt["n_s"] += 1

                at = age_tiers[p["age_tier"]]
                at["rets"].append(p["ret"])
                at["pnl"] += pnl

                if eq > peak:
                    peak = eq
                dd = ((peak - eq) / peak) * 100.0 if peak > 0 else 0.0
                if dd > max_dd:
                    max_dd = dd
                exec_rets.append(p["ret"])
                exec_pnls.append(pnl)
            else:
                keep.append(p)
        active = keep

    for row in df_s.itertuples():
        ts = int(row.ts)
        while next_sample_ts <= ts:
            advance_to(next_sample_ts)
            daily_eq.append(eq)
            open_now = sum(1 for p in active if p["fill_ts"] <= next_sample_ts < p["exit_ts"])
            open_counts.append(open_now)
            next_sample_ts += DAY_MS

        advance_to(ts)

        if len(active) >= max_slots:
            continue
        if any(p["sym"] == row.sym for p in active):
            continue

        if max_per_4h > 0:
            if row.side == "LONG":
                recent_filled_long = [t for t in recent_filled_long if ts - t < 4 * HOUR_MS]
                if len(recent_filled_long) >= max_per_4h:
                    continue
            else:
                recent_filled_short = [t for t in recent_filled_short if ts - t < 4 * HOUR_MS]
                if len(recent_filled_short) >= max_per_4h:
                    continue

        if row.side == "LONG":
            mult = mult_flush_l
            bucket = "FLUSH_L"
        else:
            mult = mult_short
            bucket = "SQ_BLEED"

        notional = (eq / max_slots) * mult
        if notional <= 10.0:
            continue

        qv24 = float(getattr(row, "qv24_usd", 10 ** float(row.qv24Log)))
        hist_bars = int(getattr(row, "hist_bars", 290))
        extra_bps = volume_scaled_slippage_bps(qv24) if apply_vol_slippage else 0.0
        ret = float(row.ret_none) - fee_delta_pct - (extra_bps / 100.0)
        eb = max(1, int(row.eb_none))
        exit_ts = ts + eb * M15_MS

        vol_tier = "LOWCAP_1.5M_5M" if qv24 < 5_000_000.0 else "BASE_5M_PLUS"
        age_tier = "FRESH_96_199" if hist_bars < 200 else "ESTAB_200_PLUS"

        active.append({
            "sym": row.sym, "side": row.side, "bucket": bucket,
            "vol_tier": vol_tier, "age_tier": age_tier, "extra_bps": extra_bps,
            "fill_ts": ts, "exit_ts": exit_ts,
            "notional": notional, "ret": ret, "ym": row.ym
        })
        if row.side == "LONG":
            n_long += 1
            recent_filled_long.append(ts)
        else:
            n_short += 1
            recent_filled_short.append(ts)

    while next_sample_ts <= t_max + 2 * DAY_MS:
        advance_to(next_sample_ts)
        daily_eq.append(eq)
        open_now = sum(1 for p in active if p["fill_ts"] <= next_sample_ts < p["exit_ts"])
        open_counts.append(open_now)
        next_sample_ts += DAY_MS
    advance_to(10**18)
    daily_eq.append(eq)

    arr = np.array(exec_rets, dtype=np.float64)
    w = arr[arr > 0]
    l = arr[arr <= 0]
    pf = float(w.sum() / np.abs(l.sum())) if len(l) and np.abs(l.sum()) > 0 else 99.0

    pnls = np.array(exec_pnls, dtype=np.float64)
    pw = pnls[pnls > 0]
    pl = pnls[pnls <= 0]
    nw_pf = float(pw.sum() / np.abs(pl.sum())) if len(pl) and np.abs(pl.sum()) > 0 else 99.0

    wr = 100.0 * len(w) / len(arr) if len(arr) else 0.0
    net_pct = ((eq - start_eq) / start_eq) * 100.0
    days = max(1.0, (t_max - t_min) / DAY_MS)
    years = days / 365.0
    cagr = (((eq / start_eq) ** (1.0 / years)) - 1.0) * 100.0 if eq > 0 else -100.0
    calmar = (cagr / max_dd) if max_dd > 0 else 99.0

    eq_arr = np.array(daily_eq, dtype=np.float64)
    d_rets = np.diff(eq_arr) / np.maximum(1.0, eq_arr[:-1])
    sharpe = (float(d_rets.mean()) / float(d_rets.std())) * math.sqrt(365.0) if len(d_rets) > 10 and d_rets.std() > 1e-9 else 0.0
    green_m = sum(1 for v in m_pnl.values() if v > 0)

    def summarize_group(d):
        ba = np.array(d["rets"], dtype=np.float64)
        bw = ba[ba > 0]
        bl = ba[ba <= 0]
        bpf = float(bw.sum() / np.abs(bl.sum())) if len(bl) and np.abs(bl.sum()) > 0 else (99.0 if len(bw) else 0.0)
        avg_ret = float(ba.mean()) if len(ba) else 0.0
        avg_extra = float(np.mean(d["extra_bps"])) if d.get("extra_bps") else 0.0
        be_bps = (fee_bps + avg_extra + avg_ret * 100.0) if len(ba) else 0.0
        return {
            "n": len(ba),
            "n_l": d.get("n_l", 0),
            "n_s": d.get("n_s", 0),
            "wr": round(100.0 * len(bw) / len(ba), 1) if len(ba) else 0.0,
            "avg": round(avg_ret, 2),
            "pf": round(bpf, 2),
            "avg_extra_bps": round(avg_extra, 1),
            "be_bps": round(be_bps, 0),
            "pnl": round(d["pnl"], 1),
        }

    return {
        "final_eq": round(eq, 2),
        "net_pct": round(net_pct, 2),
        "cagr": round(cagr, 2),
        "sharpe": round(sharpe, 2),
        "max_dd": round(max_dd, 2),
        "calmar": round(calmar, 2),
        "pf": round(pf, 2),
        "nw_pf": round(nw_pf, 2),
        "wr": round(wr, 1),
        "n": len(arr),
        "n_long": n_long,
        "n_short": n_short,
        "green_m": f"{green_m}/{len(m_pnl)}",
        "m_pnl": {k: round(v, 1) for k, v in sorted(m_pnl.items())},
        "attrib": {k: summarize_group(v) for k, v in buckets.items()},
        "vol_tiers": {k: summarize_group(v) for k, v in vol_tiers.items()},
        "age_tiers": {k: summarize_group(v) for k, v in age_tiers.items()},
    }


def prepare_variant_pool(df_raw: pd.DataFrame):
    df = df_raw.copy()
    df["is_btc_flush"] = ((df["btc4h"] < -3.0) | (df["btc24"] < -6.0)).astype(int)
    df_l = df[df["side"] == "LONG"].reset_index(drop=True)
    df_sq_oos = df[(df["side"] == "SQ_BLEED") & (df["ym"] >= "2025-10")].copy().reset_index(drop=True)
    df_sq_oos["ml_score"] = (-df_sq_oos["chg24"].values / 10.0)

    oos_l = walk_forward_longs_v6(df_l)
    l_flush = oos_l[(oos_l["is_btc_flush"] == 1) & (oos_l["ml_pct"] >= 0.75)].copy()
    comb = pd.concat([l_flush, df_sq_oos], ignore_index=True)
    return comb, len(l_flush), len(df_sq_oos)


def main():
    df_v5 = pd.read_csv(CSV_PATH)
    df_v5["qv24_usd"] = 10.0 ** df_v5["qv24Log"]
    df_v5["hist_bars"] = 290

    df_v8 = pd.read_csv(CSV_V8_PATH)

    pool_0, nfl_0, nsq_0 = prepare_variant_pool(df_v5)
    pool_A, nfl_A, nsq_A = prepare_variant_pool(df_v8[df_v8["pass_A"] == 1])
    pool_B, nfl_B, nsq_B = prepare_variant_pool(df_v8[df_v8["pass_B"] == 1])
    pool_C, nfl_C, nsq_C = prepare_variant_pool(df_v8[(df_v8["pass_B"] == 1) & (df_v8["bar15m_qv_usd"] >= 50_000)])

    variants = [
        ("v8-0: Control ($5M vol, >=200b)",        pool_0, False, nfl_0, nsq_0),
        ("v8-A: LowCap ($1.5M vol, >=200b)",      pool_A, False, nfl_A, nsq_A),
        ("v8-B: FastList ($1.5M vol, >=96b)",     pool_B, False, nfl_B, nsq_B),
        ("v8-C: LiqGuard ($1.5M, >=96b, >=50k)",  pool_C, True,  nfl_C, nsq_C),
    ]

    fee_tiers = [
        ("REAL", 40.0),
        ("STR ", 70.0),
        ("LC120", 120.0),
    ]

    lines = []
    def log(s=""):
        print(s)
        lines.append(s)

    log("=== TRADE REVIEWER v8 — LOW-CAP UNIVERSE EXPANSION (15 OOS MONTHS: 2025-10 to 2026-12) ===")
    log("Architecture: v7-A2-0 (FLUSH_L 1.00x + SQ_BLEED 1.50x, CALM_L Disabled, 10s, Uncapped, Pace2)")
    log("Fee Tiers: REAL = 0.40% RT (40 bps) | STR = 0.70% RT (70 bps) | LC120 = 1.20% RT (120 bps)")
    log("v8-C Extra Liquidity Guard: 15m signal-bar vol >= $50k + inverse-vol RT slippage penalty (+0 to +35 bps for $1.5M-$5M)\n")

    log("Candidate Pools (OOS 2025-10 to 2026-12):")
    for name, pool, _, nfl, nsq in variants:
        lc_cnt = int((pool["qv24_usd"] < 5_000_000.0).sum())
        fr_cnt = int((pool["hist_bars"] < 200).sum())
        log(f"  {name:38s} -> FLUSH_L={nfl:4d}, SQ_BLEED={nsq:3d} (sub-$5M cands={lc_cnt:3d}, 96-199b fresh cands={fr_cnt:2d}, uniq coins={pool['sym'].nunique():3d})")

    log("")
    hdr = f"{'Config':38s} | {'Fee':5s} | {'Net%':7s} | {'CAGR':7s} | {'Shrp':5s} | {'MaxDD':6s} | {'Calm':5s} | {'PF':4s} | {'NWPF':4s} | {'WR%':5s} | {'Trades(L/S)':13s} | {'GrnM'}"
    log(hdr)
    log("-" * len(hdr))

    results = {}
    for name, pool, vol_slip, _, _ in variants:
        results[name] = {}
        for ftag, fbps in fee_tiers:
            res = run_portfolio_v8(pool, fee_bps=fbps, apply_vol_slippage=vol_slip)
            results[name][ftag] = res
            tstr = f"{res['n']:3d}({res['n_long']}/{res['n_short']})"
            log(f"{name:38s} | {ftag:5s} | {res['net_pct']:+6.1f}% | {res['cagr']:+6.1f}% | {res['sharpe']:+5.2f} | {res['max_dd']:5.1f}% | {res['calmar']:+5.2f} | {res['pf']:4.2f} | {res['nw_pf']:4.2f} | {res['wr']:4.1f}% | {tstr:13s} | {res['green_m']}")

    # Strict control assertion against v7-A2-0
    c_real = results[variants[0][0]]["REAL"]
    c_str = results[variants[0][0]]["STR "]
    assert abs(c_real["net_pct"] - 80.9) < 0.2, f"v8-0 REAL mismatch: {c_real['net_pct']}"
    assert abs(c_str["net_pct"] - 53.0) < 0.2, f"v8-0 STRESS mismatch: {c_str['net_pct']}"
    assert abs(c_str["max_dd"] - 22.1) < 0.2, f"v8-0 STRESS MaxDD mismatch: {c_str['max_dd']}"
    assert abs(c_str["pf"] - 1.21) < 0.02, f"v8-0 STRESS PF mismatch: {c_str['pf']}"
    assert c_str["n"] == 423, f"v8-0 trade count mismatch: {c_str['n']}"

    log("\n=== PER-BUCKET ATTRIBUTION (REAL 40b / STRESS 70b / LOWCAP_STRESS 120b) ===")
    bhdr = f"{'Config':38s} | {'Fee':5s} | {'Bucket':8s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'BE_bps':6s} | {'NetPnL$':9s}"
    log(bhdr)
    log("-" * len(bhdr))
    for name, _, _, _, _ in variants:
        for ftag, _ in fee_tiers:
            res = results[name][ftag]
            for bk in ("FLUSH_L", "SQ_BLEED"):
                a = res["attrib"][bk]
                log(f"{name:38s} | {ftag:5s} | {bk:8s} | {a['n']:4d} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['be_bps']:5.0f}b | {a['pnl']:+9.1f}")

    log("\n=== PER-LIQUIDITY-TIER BREAKDOWN ($1.5M-$5M LOW-CAPS vs >$5M BASELINE) ===")
    thdr = f"{'Config':38s} | {'Fee':5s} | {'VolTier':14s} | {'N(L/S)':11s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'ExSlip':6s} | {'BE_bps':6s} | {'NetPnL$':9s}"
    log(thdr)
    log("-" * len(thdr))
    for name, _, _, _, _ in variants:
        for ftag in ("REAL", "STR ", "LC120"):
            res = results[name][ftag]
            for vt in ("BASE_5M_PLUS", "LOWCAP_1.5M_5M"):
                a = res["vol_tiers"][vt]
                if a["n"] == 0:
                    continue
                nstr = f"{a['n']:3d}({a['n_l']}/{a['n_s']})"
                log(f"{name:38s} | {ftag:5s} | {vt:14s} | {nstr:11s} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['avg_extra_bps']:+5.1f}b | {a['be_bps']:5.0f}b | {a['pnl']:+9.1f}")

    log("\n=== FRESH LISTING HISTORY BREAKDOWN (96-199 BARS vs >=200 BARS, STRESS 70b) ===")
    ahdr = f"{'Config':38s} | {'AgeTier':14s} | {'N':4s} | {'WR%':5s} | {'Avg%':7s} | {'PF':5s} | {'NetPnL$':9s}"
    log(ahdr)
    log("-" * len(ahdr))
    for name, _, _, _, _ in variants[2:]:
        res = results[name]["STR "]
        for at in ("ESTAB_200_PLUS", "FRESH_96_199"):
            a = res["age_tiers"][at]
            log(f"{name:38s} | {at:14s} | {a['n']:4d} | {a['wr']:4.1f}% | {a['avg']:+6.2f}% | {a['pf']:5.2f} | {a['pnl']:+9.1f}")

    with open(REPORT_PATH, "w") as f:
        f.write("# Trade Reviewer Engine v8 — Low-Cap Universe Expansion Report\n\n")
        f.write("**Window:** 15 strict unseen OOS months (`2025-10` to `2026-12`), zero lookahead leakage (`ym < m`).  \n")
        f.write("**Architecture:** `v7-A2-0` (`FLUSH_L` 1.00x + `SQ_BLEED` 1.50x, `CALM_L` Disabled, `10s`, Uncapped, `Pace2`).  \n")
        f.write("**Fee Tiers:** `REAL 0.40%` RT (`40 bps`) / `STRESS 0.70%` RT (`70 bps`) / `LOWCAP_STRESS 1.20%` RT (`120 bps`).\n\n```\n")
        f.write("\n".join(lines))
        f.write("\n```\n")

    # Build concise autopsy log
    v0_s, vA_s, vB_s, vC_s = [results[v[0]]["STR "] for v in variants]
    v0_lc, vA_lc, vB_lc, vC_lc = [results[v[0]]["LC120"] for v in variants]
    lc_A_str = vA_s["vol_tiers"]["LOWCAP_1.5M_5M"]
    lc_B_str = vB_s["vol_tiers"]["LOWCAP_1.5M_5M"]
    lc_C_str = vC_s["vol_tiers"]["LOWCAP_1.5M_5M"]
    lc_C_120 = vC_lc["vol_tiers"]["LOWCAP_1.5M_5M"]
    fresh_B = vB_s["age_tiers"]["FRESH_96_199"]

    best_str = max(variants, key=lambda v: results[v[0]]["STR "]["calmar"])
    verdict = "PROMOTE" if (best_str[0] != variants[0][0] and results[best_str[0]]["STR "]["max_dd"] < 25.0 and results[best_str[0]]["STR "]["pf"] > results[variants[0][0]]["STR "]["pf"]) else "KEEP v7-A2-0 ($5M / 200b)"

    autopsy = f"""# Trade Reviewer v8 Low-Cap Universe Expansion — Autopsy Log

**Date:** 2026-12-30  
**Scope:** 15 unseen OOS months (`2025-10` to `2026-12`) on `v7-A2-0` (`FLUSH_L 1.0x` + `SQ_BLEED 1.5x`, `CALM_L` disabled, `10s`, `Pace2`).  
**Verdict:** **{verdict}**

## Key Findings

1. **Control Verification (`v8-0`):** Exact match to `v7-A2-0` (`+80.9%` REAL / `+53.0%` STRESS, `22.1%` STRESS MaxDD, `1.21` STRESS PF, `423` trades). Under `LOWCAP_STRESS` (`120 bps` RT), `v8-0` still prints `{v0_lc['net_pct']:+.1f}%` Net (`PF {v0_lc['pf']:.2f}`, `MaxDD {v0_lc['max_dd']:.1f}%`).
2. **Sub-$5M Low-Cap Contribution (`$1.5M–$5M` Tier):**
   - `v8-A` (`$1.5M`, `>=200b`) at `STRESS 70b`: sub-`$5M` tier executed `{lc_A_str['n']}` trades (`{lc_A_str['n_l']}L/{lc_A_str['n_s']}S`), `WR {lc_A_str['wr']:.1f}%`, `Avg {lc_A_str['avg']:+.2f}%`, `PF {lc_A_str['pf']:.2f}`, `BE {lc_A_str['be_bps']:.0f} bps`, Net `${lc_A_str['pnl']:+.1f}`. Overall portfolio: `{vA_s['net_pct']:+.1f}%` Net (`MaxDD {vA_s['max_dd']:.1f}%`, `PF {vA_s['pf']:.2f}`).
   - `v8-B` (`$1.5M`, `>=96b`) at `STRESS 70b`: sub-`$5M` tier executed `{lc_B_str['n']}` trades (`{lc_B_str['n_l']}L/{lc_B_str['n_s']}S`), `PF {lc_B_str['pf']:.2f}`, Net `${lc_B_str['pnl']:+.1f}`. Fresh listings (`96–199` bars): `{fresh_B['n']}` trades, `WR {fresh_B['wr']:.1f}%`, `Avg {fresh_B['avg']:+.2f}%`, `PF {fresh_B['pf']:.2f}`, Net `${fresh_B['pnl']:+.1f}`.
   - `v8-C` (Liquidity-Guarded `>= $50k` 15m bar vol + volume-scaled slippage) at `STRESS 70b`: sub-`$5M` tier executed `{lc_C_str['n']}` trades (avg extra slippage `{lc_C_str['avg_extra_bps']:+.1f} bps`), `PF {lc_C_str['pf']:.2f}`, Net `${lc_C_str['pnl']:+.1f}`. At `LOWCAP_STRESS 120b`: sub-`$5M` tier `PF {lc_C_120['pf']:.2f}`, Net `${lc_C_120['pnl']:+.1f}`, overall `{vC_lc['net_pct']:+.1f}%` Net (`PF {vC_lc['pf']:.2f}`, `MaxDD {vC_lc['max_dd']:.1f}%`).
3. **Production Takeaway for `#57` & `#58`:** Keep live port `3045` (`#57` and `#58`) untouched unless low-cap expansion demonstrably improves `STRESS` and `LOWCAP_STRESS` Calmar & PF without eroding the `123 bps` `SQ_BLEED` liquidity ceiling.
"""
    with open(AUTOPSY_PATH, "w") as f:
        f.write(autopsy)

    print(f"\nSaved -> {REPORT_PATH}")
    print(f"Saved -> {AUTOPSY_PATH}")


if __name__ == "__main__":
    main()
