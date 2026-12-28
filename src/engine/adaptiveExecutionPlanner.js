/**
 * Deterministic Adaptive Execution Planner (`Stage 2`, Zero-ML, Physics-First)
 *
 * Calibrated from **Phase 33–45C** (`5.12M` real `1m` `bookDepth` bars, real live OKX top-50 L2
 * `BBO / ±0.2% = 0.036`, H1/H2 blind + harsh/extreme queue verified):
 *   - ONE dimensionless sizing parameter: `CHILD_FRAC = 0.05` (5% of same-side `±0.2%` book depth)
 *   - Wide-spread exception (`Phase 44C–45C`, `minClip >= $5k` fixes `$1k` `12.8 -> 11.4 bp`, `20/20` coins):
 *     when `clip >= $5k`, `halfSpreadBps >= 8` (`spreadBps >= 16`) AND `ratio <= 1.50`, stay patient as
 *     `PASS5_TO_TWAP30` instead of slicing into `4–12` impatient children that repeatedly cross a wide spread.
 *   - Symmetric child re-peg (`Phase 45B–45C`, **`ADAPT v3`**): `SLICED_P5_TWAP` uses `[30, 30, 60]m`
 *     re-peg windows per child slice (`+$448k` saved vs `v2` at `$10M`, `51.5 -> 33.3 bp`, `SR 2.10 -> 2.25`,
 *     `-2.85 bp` baseline, `-1.81 bp` harsh queue, `-3.05 bp` extreme queue; `CHILD_TAKER_FALLBACK` retained
 *     because child TWAP fallback lost `-7.05 bp`).
 *   - `KNIFE_DODGE` removed (`Phase 44B`, `156,480` bars: hurt `+0.05..+0.11 bp` across ALL/H1/H2/00Z/P95).
 *   - Multi-venue `SOR` split when `clipUsd > 0.25 * safe20Usd` across clean non-dislocated venues
 *   - Safe fallbacks: urgent `C1` crash entries -> `MARKETABLE_LIMIT`; missing book -> `DEGRADED_TWAP_PINNED`
 */

export const ADAPT_CHILD_FRAC = 0.05;
export const ADAPT_MIN_SLICES = 4;
export const ADAPT_MAX_SLICES = 12;
export const ADAPT_STEP_MIN = 5;
export const ADAPT_WAIT_MIN = 120;
export const ADAPT_REPEG_WINDOWS_MS = [30 * 60_000, 30 * 60_000, 60 * 60_000];
export const ADAPT_OFFSET_BPS = 5;
export const ADAPT_SAFE20_CLIP_FRAC = 0.25;
export const ADAPT_WIDE_HALF_SPREAD_BPS = 8;
export const ADAPT_WIDE_SPREAD_MAX_RATIO = 1.50;
export const ADAPT_WIDE_SPREAD_MIN_USD = 5_000;

function positiveNum(v) {
  const n = Number(v);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function resolveBand02Usd(side, obj) {
  if (!obj) return 0;
  const direct = side === 'BUY' ? positiveNum(obj.askDepth02Usd) : positiveNum(obj.bidDepth02Usd);
  if (direct > 0) return direct;
  const alt = positiveNum(obj.band02Usd);
  if (alt > 0) return alt;
  // Conservative fallback measured on thin live alt books (BEAT 0.116, BTW 0.148, MOVE 0.163)
  const d1 = side === 'BUY' ? positiveNum(obj.askDepth1PctUsd) : positiveNum(obj.bidDepth1PctUsd);
  if (d1 > 0) return Math.round(d1 * 0.12);
  return 0;
}

function buildVenueSchedule(venue, clipUsd, band02Usd, safe20Usd, { urgent = false, spreadBps = 0 } = {}) {
  const clip = Math.max(0, Number(clipUsd) || 0);
  if (urgent) {
    const sliceCap = safe20Usd > 0 ? Math.max(500, safe20Usd * ADAPT_SAFE20_CLIP_FRAC) : Math.max(500, clip);
    const childCount = Math.max(1, Math.min(ADAPT_MAX_SLICES, Math.ceil(clip / sliceCap)));
    return {
      venue,
      clipUsd: Number(clip.toFixed(2)),
      band02Usd: Math.round(band02Usd),
      safe20Usd: Math.round(safe20Usd),
      ratioToBand02: band02Usd > 0 ? Number((clip / band02Usd).toFixed(4)) : null,
      policy: 'MARKETABLE_LIMIT_URGENT',
      childCount,
      childClipUsd: Number((clip / childCount).toFixed(2)),
      stepMin: childCount > 1 ? 1 : 0,
      waitMin: 2,
      repegWindowsMs: null,
      offsetBps: 0,
      fallback: 'TAKER_IOC'
    };
  }

  if (band02Usd <= 0) {
    const childCount = Math.max(ADAPT_MIN_SLICES, Math.min(ADAPT_MAX_SLICES, clip >= 10_000 ? 6 : 4));
    return {
      venue,
      clipUsd: Number(clip.toFixed(2)),
      band02Usd: 0,
      safe20Usd: Math.round(safe20Usd),
      ratioToBand02: null,
      policy: 'DEGRADED_TWAP_PINNED',
      childCount,
      childClipUsd: Number((clip / childCount).toFixed(2)),
      stepMin: ADAPT_STEP_MIN,
      waitMin: 0,
      repegWindowsMs: null,
      offsetBps: 0,
      fallback: 'TAKER_TWAP30'
    };
  }

  const ratio = clip / band02Usd;
  const halfSpreadBps = positiveNum(spreadBps) / 2;
  const wideSpreadPatient = clip >= ADAPT_WIDE_SPREAD_MIN_USD
    && halfSpreadBps >= ADAPT_WIDE_HALF_SPREAD_BPS
    && ratio <= ADAPT_WIDE_SPREAD_MAX_RATIO;
  if (ratio <= ADAPT_CHILD_FRAC || wideSpreadPatient) {
    return {
      venue,
      clipUsd: Number(clip.toFixed(2)),
      band02Usd: Math.round(band02Usd),
      safe20Usd: Math.round(safe20Usd),
      ratioToBand02: Number(ratio.toFixed(4)),
      policy: 'PASS5_TO_TWAP30',
      reason: wideSpreadPatient ? 'WIDE_SPREAD_PATIENT' : 'SMALL_CLIP_PATIENT',
      childCount: 1,
      childClipUsd: Number(clip.toFixed(2)),
      stepMin: ADAPT_STEP_MIN,
      waitMin: ADAPT_WAIT_MIN,
      repegWindowsMs: [...ADAPT_REPEG_WINDOWS_MS],
      offsetBps: ADAPT_OFFSET_BPS,
      fallback: 'TWAP30_6x5m'
    };
  }

  const targetSlice = Math.max(100, ADAPT_CHILD_FRAC * band02Usd);
  const childCount = Math.max(ADAPT_MIN_SLICES, Math.min(ADAPT_MAX_SLICES, Math.ceil(clip / targetSlice)));
  return {
    venue,
    clipUsd: Number(clip.toFixed(2)),
    band02Usd: Math.round(band02Usd),
    safe20Usd: Math.round(safe20Usd),
    ratioToBand02: Number(ratio.toFixed(4)),
    policy: 'SLICED_P5_TWAP',
    reason: 'LARGE_CLIP_SLICED',
    childCount,
    childClipUsd: Number((clip / childCount).toFixed(2)),
    stepMin: ADAPT_STEP_MIN,
    waitMin: ADAPT_WAIT_MIN,
    repegWindowsMs: [...ADAPT_REPEG_WINDOWS_MS],
    offsetBps: ADAPT_OFFSET_BPS,
    fallback: 'CHILD_TAKER_FALLBACK'
  };
}

/**
 * Pure planner producing a deterministic multi-venue `execPlan` for one delta order.
 */
export function buildAdaptiveExecPlan({
  symbol = '',
  side = 'BUY',
  clipUsd = 0,
  pinnedVenue = 'gate',
  execInfo = null,
  sorRoute = null,
  urgent = false,
  excludeVenues = []
} = {}) {
  const normSide = String(side).toUpperCase() === 'SELL' || String(side).toUpperCase() === 'SHORT' ? 'SELL' : 'BUY';
  const totalUsd = Math.max(0, Number(clipUsd) || 0);
  const excl = new Set((excludeVenues || []).map((v) => String(v).toLowerCase()));
  const warnings = [];

  if (!(totalUsd > 0)) {
    return {
      symbol, side: normSide, totalClipUsd: 0, policy: 'NO_OP', mode: 'NONE',
      totalSlices: 0, venueSplits: [], fallbackPolicy: 'SOR_REPEG_30_30', warnings
    };
  }

  const dislocSet = new Set((sorRoute?.dislocatedVenues || []).map((v) => String(v).toLowerCase()));
  const cleanSplits = Array.isArray(sorRoute?.splitPlan)
    ? sorRoute.splitPlan.filter((sp) => sp?.venue && sp.sharePct > 0 && !excl.has(String(sp.venue).toLowerCase()) && !dislocSet.has(String(sp.venue).toLowerCase()))
    : [];

  const pinnedSafe20 = positiveNum(execInfo?.maxSafeOrder20bpUsd);
  const pinnedBand02 = resolveBand02Usd(normSide, execInfo);
  const bestVenueSafe20 = sorRoute?.ok
    ? (cleanSplits.find((sp) => sp.venue === sorRoute.bestVenue)?.safe20Usd || positiveNum(sorRoute.pinnedSafe20Usd) || pinnedSafe20)
    : pinnedSafe20;

  if (execInfo?.liquidityGrade === 'ILLIQUID_WARN') warnings.push('ILLIQUID_WARN');
  if (dislocSet.size > 0) warnings.push(`DISLOC_EXCLUDED:${[...dislocSet].join(',')}`);

  // Route multi-venue proportional-depth split when order > 25% of single-venue safe20 cap
  const shouldSplitSor = cleanSplits.length >= 2 && (totalUsd > ADAPT_SAFE20_CLIP_FRAC * Math.max(500, bestVenueSafe20));
  let venueSplits = [];
  let mode = 'PINNED_SINGLE';

  if (shouldSplitSor) {
    mode = 'SOR_MULTI_VENUE';
    const preSum = cleanSplits.reduce((s, sp) => s + Number(sp.sharePct || 0), 0);
    // Drop micro-shards (< 5% share or < $250 on parent >= $2k) so we never emit dust venue legs
    const keptSplits = cleanSplits.filter((sp) => {
      const frac = preSum > 0 ? Number(sp.sharePct) / preSum : 1 / cleanSplits.length;
      if (frac < 0.05) return false;
      if (totalUsd >= 2_000 && totalUsd * frac < 250) return false;
      return true;
    });
    const useSplits = keptSplits.length >= 2 ? keptSplits : cleanSplits.slice(0, 1);
    if (useSplits.length === 1) {
      const sp = useSplits[0];
      mode = 'SOR_SINGLE_VENUE';
      const vBand02 = resolveBand02Usd(normSide, sp) || pinnedBand02;
      const vSpread = positiveNum(sp.spreadBps) || positiveNum(sorRoute?.bestSpreadBps) || positiveNum(execInfo?.spreadBps);
      venueSplits.push({ sharePct: 100, ...buildVenueSchedule(sp.venue, totalUsd, vBand02, positiveNum(sp.safe20Usd), { urgent, spreadBps: vSpread }) });
    } else {
      const wSum = useSplits.reduce((s, sp) => s + Number(sp.sharePct || 0), 0);
      for (const sp of useSplits) {
        const frac = wSum > 0 ? Number(sp.sharePct) / wSum : 1 / useSplits.length;
        const vClip = totalUsd * frac;
        if (vClip < 10) continue;
        const vBand02 = resolveBand02Usd(normSide, sp) || pinnedBand02;
        const vSafe20 = positiveNum(sp.safe20Usd);
        const vSpread = positiveNum(sp.spreadBps) || positiveNum(sorRoute?.bestSpreadBps) || positiveNum(execInfo?.spreadBps);
        venueSplits.push({
          sharePct: Number((frac * 100).toFixed(1)),
          ...buildVenueSchedule(sp.venue, vClip, vBand02, vSafe20, { urgent, spreadBps: vSpread })
        });
      }
    }
  }

  if (!venueSplits.length) {
    const useSorSingle = sorRoute?.ok && sorRoute.bestVenue && !excl.has(String(sorRoute.bestVenue).toLowerCase()) && !dislocSet.has(String(sorRoute.bestVenue).toLowerCase());
    const chosenVenue = useSorSingle ? sorRoute.bestVenue : pinnedVenue;
    mode = useSorSingle ? 'SOR_SINGLE_VENUE' : 'PINNED_SINGLE';
    const chosenBand02 = useSorSingle
      ? (resolveBand02Usd(normSide, {
          askDepth02Usd: sorRoute.bestAskDepth02Usd,
          bidDepth02Usd: sorRoute.bestBidDepth02Usd,
          askDepth1PctUsd: sorRoute.bestAskDepth1PctUsd,
          bidDepth1PctUsd: sorRoute.bestBidDepth1PctUsd
        }) || pinnedBand02)
      : pinnedBand02;
    const chosenSafe20 = useSorSingle ? bestVenueSafe20 : pinnedSafe20;
    const chosenSpread = useSorSingle ? (positiveNum(sorRoute.bestSpreadBps) || positiveNum(execInfo?.spreadBps)) : positiveNum(execInfo?.spreadBps);
    venueSplits = [{
      sharePct: 100,
      ...buildVenueSchedule(chosenVenue, totalUsd, chosenBand02, chosenSafe20, { urgent, spreadBps: chosenSpread })
    }];
  }

  const totalSlices = venueSplits.reduce((s, v) => s + v.childCount, 0);
  const primaryPolicy = urgent
    ? 'MARKETABLE_LIMIT_URGENT'
    : (venueSplits.some((v) => v.policy === 'SLICED_P5_TWAP')
      ? 'SLICED_P5_TWAP'
      : (venueSplits.every((v) => v.policy === 'DEGRADED_TWAP_PINNED') ? 'DEGRADED_TWAP_PINNED' : 'PASS5_TO_TWAP30'));
  if (primaryPolicy === 'DEGRADED_TWAP_PINNED') warnings.push('NO_BAND02_DEPTH');

  // Conservative bps estimate (pure informational heuristic for dry-run inspection)
  const baseImp = positiveNum(sorRoute?.ok ? sorRoute.bestImp10kBps : execInfo?.impact10kBps);
  const estCostBps = urgent
    ? Number((5 + baseImp).toFixed(2))
    : (primaryPolicy === 'DEGRADED_TWAP_PINNED'
      ? Number((5 + Math.max(4, baseImp * 0.65)).toFixed(2))
      : Number((Math.min(18, 2 + baseImp * 0.35 + (totalUsd > 25_000 ? 6 : 0))).toFixed(2)));

  return {
    symbol,
    side: normSide,
    totalClipUsd: Number(totalUsd.toFixed(2)),
    policy: primaryPolicy,
    mode,
    totalSlices,
    venueSplits,
    estCostBps,
    fallbackPolicy: 'SOR_REPEG_30_30',
    warnings
  };
}
