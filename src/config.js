export const CONFIG = {
  port: Number(process.env.PORT || 3040),
  defaultSource: (process.env.DEFAULT_SOURCE || 'auto').toLowerCase(),
  scanLimit: Number(process.env.SCAN_LIMIT || 18),
  min24hQuoteVolume: Number(process.env.MIN_24H_QUOTE_VOLUME || 5_000_000),
  minAbs24hChangePct: Number(process.env.MIN_ABS_24H_CHANGE_PCT || 8),
  // MEXC futures report lower quote volume per alt than Binance; use dedicated floors so the board stays populated
  mexcMin24hQuoteVolume: Number(process.env.MEXC_MIN_24H_QUOTE_VOLUME || 500_000),
  mexcMinAbs24hChangePct: Number(process.env.MEXC_MIN_ABS_24H_CHANGE_PCT || 5),

  // 7-Layer Conviction Weights (Sum = 100)
  weights: {
    derivatives: 25,       // Layer 1: OI, Funding, Funding Velocity, Perp-Spot Basis
    orderFlow: 25,         // Layer 2: Spot vs Perp CVD, Absorption, OBI/Spoof
    liquidityStructure: 25,// Layer 3 & 4: Sweep/SFP, CHoCH/BOS, Z-Score, Liq Magnet, Vol Regime
    onChainFlows: 15,      // Layer 5: CEX Inflows/Outflows, MM Wallet Concentration
    context: 10            // Layer 6 & 7: BTC Relative Strength, Sector Cycle, Funding Clock, Pump Age
  },

  thresholds: {
    minActionableScore: Number(process.env.MIN_ACTIONABLE_SCORE || 55),
    highConvictionScore: Number(process.env.HIGH_CONVICTION_SCORE || 75),
    // Hard Veto: deeply negative funding (e.g. -0.20% per interval = -0.002)
    hardVetoNegFunding: Number(process.env.HARD_VETO_NEG_FUNDING || -0.002),
    extremePosFunding: 0.0005, // +0.05% per interval
    overextendedZScore: 2.3,
    capitulationZScore: -2.3,
    squeezeBbWidthPct: 0.045,  // < 4.5% BB width = coiled compression
    fundingClockWindowMins: 30
  },

  endpoints: {
    gateFuturesBase: 'https://api.gateio.ws/api/v4/futures/usdt',
    mexcContractBase: 'https://contract.mexc.com/api/v1/contract',
    mexcSpotBase: 'https://api.mexc.com/api/v3',
    okxBase: 'https://www.okx.com/api/v5',
    bitgetFuturesBase: 'https://api.bitget.com/api/v2/mix/market',
    hyperliquidInfoUrl: 'https://api.hyperliquid.xyz/info',
    binanceSpotVisionBase: 'https://data-api.binance.vision/api/v3',
    binanceFuturesBase: 'https://fapi.binance.com/fapi/v1',
    binanceSpotBase: 'https://api.binance.com/api/v3',
    bybitBase: 'https://api.bybit.com'
  },

  // Validated Trade Reviewer v6-B Engine Configuration (PAPER / SANDBOX by default)
  v6bEngine: {
    LIVE_TRADING: false, // Hard safety lock — NEVER flip true without verified live exchange adapter
    mode: 'PAPER_SANDBOX',
    maxSlots: 10,
    pace2MaxPer4h: 2,
    pace2WindowMs: 4 * 3_600_000,
    baseSlotNotionalUsd: Number(process.env.V6B_BASE_SLOT_USD || 100),
    sizing: {
      FLUSH_L: 1.0,
      CALM_L: 0.5,
      SQ_BLEED: 1.5
    },
    btcFlush4hThreshold: -0.03,   // -3.0% closed BTCUSDT 4h return
    btcFlush24hThreshold: -0.06,  // -6.0% closed BTCUSDT 24h return
    calmBuyStopPct: 0.0075,       // +0.75% bullish confirmation stop
    calmBuyStopTtlBars: 4,        // 4 closed 15m bars (60 minutes)
    longSlPct: 0.12,
    longTpPct: 0.25,
    shortSlPct: 0.08,
    shortTpPct: 0.16,
    maxHoldBarsLong: 192,         // 48h
    maxHoldBarsShort: 96,         // 24h (within 48h ceiling)
    defaultTakerFeeBpsPerSide: 20, // 0.20% per side = 0.40% RT REAL
    circuitBreakerRollingTrades: 25,
    circuitBreakerMaxRtFrictionBps: 85, // 0.85% RT safety ceiling
    tieBreakSeed: 123,
    modelKey: 'latest_live',
    warmupMinBars: 200,
    warmupFetchBars: 290,
    stateFileRelPath: 'data/v6b_state.json',
    auditLogRelPath: 'v6b_execution_audit.jsonl',
    modelArtifactRelPath: 'src/engine/v6bModelArtifact.json'
  }
};

export const STATES = {
  STRONG_LONG: {
    code: 'STRONG_LONG',
    label: 'Strong Long',
    bias: 'LONG',
    color: 'emerald',
    action: 'High-conviction breakout/continuation entry. Set hard SL under structure.',
    summary: 'Real cash buying (Spot CVD) leads leveraged momentum out of compression while shorts are skeptical.'
  },
  HOLD_TRAIL: {
    code: 'HOLD_TRAIL',
    label: 'Hold / Trail',
    bias: 'LONG',
    color: 'teal',
    action: 'Ride the trend and trail stops under the last higher low. Do not fade.',
    summary: 'Healthy trend above Anchored VWAP; pullbacks occur on falling OI/volume with steady spot support.'
  },
  SQUEEZE_TRAP: {
    code: 'SQUEEZE_TRAP',
    label: 'Squeeze Trap — No Short',
    bias: 'VETO_SHORT',
    color: 'amber',
    action: 'HARD VETO on shorts. Stay flat or wait for overhead liquidation cluster to clear.',
    summary: 'Overcrowded late shorts paying heavy negative funding while OI climbs—prime market-maker stop-hunt fuel.'
  },
  NEAR_EXHAUSTION: {
    code: 'NEAR_EXHAUSTION',
    label: 'Near Exhaustion',
    bias: 'WARNING',
    color: 'orange',
    action: 'Take 70–100% profit on longs. Stalk a structural flip trigger—do not blind short yet.',
    summary: 'Stretched far above VWAP with OI divergence, upper-wick absorption, or hollow perp-only buying.'
  },
  FLIP_SHORT: {
    code: 'FLIP_SHORT',
    label: 'Flip → Short',
    bias: 'SHORT',
    color: 'rose',
    action: 'Reversal trigger active. Enter short with hard SL just above the liquidity sweep high.',
    summary: 'Sweep of highs (SFP) followed by a Change of Character (CHoCH) and loss of Anchored VWAP.'
  },
  STRONG_SHORT: {
    code: 'STRONG_SHORT',
    label: 'Strong Short',
    bias: 'SHORT',
    color: 'red',
    action: 'High-conviction mean-reversion breakdown. Target POC & pump origin; hard SL above shelf.',
    summary: 'Breakdown into an empty volume air pocket (LVN) backed by real spot selling and overhead CEX supply.'
  },
  CAPITULATION_FLIP: {
    code: 'CAPITULATION_FLIP',
    label: 'Capitulation → Flip Long',
    bias: 'LONG',
    color: 'sky',
    action: 'Close all shorts immediately. Aggressive mean-reversion bounce back toward VWAP.',
    summary: 'Vertical flush cleared long liquidations and wiped OI; Spot CVD is stepping in to absorb the panic.'
  },
  CHOP_NO_TRADE: {
    code: 'CHOP_NO_TRADE',
    label: 'Chop / No Trade',
    bias: 'NEUTRAL',
    color: 'slate',
    action: 'Sit on hands. Wait for volatility compression or a clean liquidity sweep.',
    summary: 'Whipsaw around VWAP with flat OI, noisy CVD, and no directional edge.'
  },
  FORCE_EXIT: {
    code: 'FORCE_EXIT',
    label: 'Force Exit / Invalidation',
    bias: 'EXIT',
    color: 'purple',
    action: 'Kill active trade immediately—core thesis has been invalidated.',
    summary: 'Key structural level reclaimed or funding/flow flipped violently against active positioning.'
  }
};
