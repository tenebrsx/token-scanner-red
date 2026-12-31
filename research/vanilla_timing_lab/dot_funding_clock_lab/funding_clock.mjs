// Pure research math. No I/O, exchanges, orders, credentials, or live integration.
const finite = Number.isFinite;
export function fundingCashUsd({side,qty,rate,settlementMark}) {
  if (!['LONG','SHORT'].includes(side)||!finite(qty)||qty<=0||!finite(rate)||!finite(settlementMark)||settlementMark<=0) return null;
  return (side==='SHORT'?1:-1)*qty*settlementMark*rate;
}
export function exitFeeUsd({qty,fillPrice,feeRate}) {
  if (![qty,fillPrice,feeRate].every(finite)||qty<=0||fillPrice<=0||feeRate<0) return null;
  return qty*fillPrice*feeRate;
}
// The caller must supply *already available* lower-bound forecasts, not future realized prices/rates.
// Immediate exit versus holding through the next funding event, in quote USD.
export function fundingClockDecision({nowMs,nextFundingMs,announcedAtMs,receivedAtMs,forecastAtMs,quoteAtMs,qty,exitAsk,feeRate,estimatedExitAskUpper,fundingRateLower,settlementMarkUpper,settlementMarkLower,expectedSlipUsd=0,immediateSlipUsd=0}) {
  const blocked=(reason)=>({decision:'BLOCKED',reason});
  if (![nowMs,nextFundingMs,announcedAtMs,receivedAtMs,forecastAtMs,quoteAtMs,qty,exitAsk,feeRate,estimatedExitAskUpper,fundingRateLower,settlementMarkUpper,settlementMarkLower,expectedSlipUsd,immediateSlipUsd].every(finite)) return blocked('MISSING_OR_NONFINITE');
  if (announcedAtMs>receivedAtMs||receivedAtMs>nowMs||forecastAtMs>nowMs||quoteAtMs>nowMs) return blocked('FUTURE_INFORMATION');
  if (nowMs-receivedAtMs>60000||nowMs-quoteAtMs>60000||nowMs-forecastAtMs>60000) return blocked('STALE');
  if (qty<=0||exitAsk<=0||estimatedExitAskUpper<=0||settlementMarkLower<=0||settlementMarkUpper<settlementMarkLower||feeRate<0||expectedSlipUsd<0||immediateSlipUsd<0) return blocked('BAD_UNITS_OR_BOUNDS');
  const remaining=nextFundingMs-nowMs;
  if (remaining<=120000) return blocked('INSUFFICIENT_EXECUTION_MARGIN');
  if (remaining>900000) return {decision:'NOT_DUE',reason:'OUTSIDE_PRE_SETTLEMENT_WINDOW'};
  // Lower bound: for a negative funding payment, use upper price; for receipt, lower price.
  const fundingBound=fundingCashUsd({side:'SHORT',qty,rate:fundingRateLower,settlementMark:fundingRateLower<0?settlementMarkUpper:settlementMarkLower});
  const priceContinuation=qty*(exitAsk-estimatedExitAskUpper);
  const closeNowCost=exitFeeUsd({qty,fillPrice:exitAsk,feeRate})+immediateSlipUsd;
  const holdExitCost=exitFeeUsd({qty,fillPrice:estimatedExitAskUpper,feeRate})+expectedSlipUsd;
  const improvementLowerBoundUsd=priceContinuation+fundingBound+closeNowCost-holdExitCost;
  return {decision:improvementLowerBoundUsd>0?'HOLD':'EXIT_RESEARCH',improvementLowerBoundUsd,priceContinuationUsd:priceContinuation,fundingBoundUsd:fundingBound,incrementalExitCostUsd:holdExitCost-closeNowCost};
}
