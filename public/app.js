import { renderResearchWalletPanel, getResearchWallets } from './research-wallets.js';
let currentSource = 'auto';
let activeView = 'scanner';
let activeResearchWallet = null;
let activeWallet = 'A'; // Top-level tab: 'A' | 'B' | 'C' (v1) | 'D' (v2) | 'E' (5x) | 'M' (Manual)
const execModeByWallet = { C: 'LIVE', D: 'LIVE', E: 'LIVE' }; // 'LIVE' | '1M'
let activeFilter = 'ALL';
let searchQuery = '';
let pinnedLookupToken = null;
let lastPayload = null;
let selectedSymbol = null;
let refreshTimer = null;
let paperSyncTimer = null;
let paperInFlight = false;
let latestPaperCardA = null;
let latestPaperCardB = null;
let latestPaperCardC = null;
let latestPaperCardC1m = null;
let latestPaperCardD = null;
let latestPaperCardD1m = null;
let latestPaperCardE = null;
let latestPaperCardE1m = null;
let latestPaperCardEManual = null;
let latestPaperCardM = null;
let latestPaperCardS = null;
let latestPaperCardS2 = null;
let latestPaperCardK = null;
let latestPaperCardC1 = null;
let latestPaperCardT1 = null;
let latestPaperCardR1 = null;
let latestPaperCardP1Raw = null;
let latestPaperCardP1 = null;
let latestPaperCardU1 = null;
let latestPaperCardU1Raw = null;
let latestAuditReport = null;
let latestMlSnap = null;
let latestRiskSnap = null;
let riskExpanded = false;
let latestALabSnap = null;
let aLabExpanded = false;
let activeP1Sleeve = 'P1_HYB_GATESPOT';
let activeU1Book = 'U1_SUPER_X2';
let u1LbSortMode = 'equity';
let manualWatchlistData = { items: [], dismissed: [] };
let latestAutoWatchlistCard = null;
let tvScriptPromise = null;
const tvState = {
  engine: 'native', // 'native' | 'tv'
  interval: '15',
  market: 'perp', // 'perp' | 'spot'
  inlineVisible: true,
  inlineKey: null,
  inlineEl: null,
  modalOpen: false,
  modalSymbol: null,
  modalExchange: null,
  modalToken: null
};

function getEffectiveWalletKey() {
  if (activeWallet === 'C') return execModeByWallet.C === '1M' ? 'C1M' : 'C';
  if (activeWallet === 'D') return execModeByWallet.D === '1M' ? 'D1M' : 'D';
  if (activeWallet === 'E') {
    if (execModeByWallet.E === '1M') return 'E1M';
    if (execModeByWallet.E === 'MANUAL') return 'EMANUAL';
    return 'E';
  }
  return activeWallet;
}

const MANUAL_ENTRY_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'STRONG_LONG', 'CAPITULATION_FLIP']);

// Direct exchange WebSocket state for millisecond-level live ticks
let priceWs = null;
let priceWsKey = '';
let priceWsReconnectTimer = null;
let lastTriggerSyncMs = 0;
let wsConnected = false;

const $ = (id) => document.getElementById(id);

function fmtUsd(n) {
  if (!n) return '$0';
  if (n >= 1e9) return `$${(n / 1e9).toFixed(2)}B`;
  if (n >= 1e6) return `$${(n / 1e6).toFixed(1)}M`;
  if (n >= 1e3) return `$${(n / 1e3).toFixed(0)}K`;
  return `$${n}`;
}

function fmtPrice(p) {
  if (p == null) return '—';
  if (p >= 100) return `$${Number(p).toFixed(2)}`;
  if (p >= 1) return `$${Number(p).toFixed(4)}`;
  return `$${Number(p).toPrecision(5)}`;
}

function fmtUsdSigned(n) {
  const num = Number(n || 0);
  return `${num > 0 ? '+' : num < 0 ? '-' : ''}$${Math.abs(num).toFixed(2)}`;
}

function calcTradeUnrealized(tr, curPrice, defaultMargin, defaultLev) {
  const margin = tr.marginUsd ?? defaultMargin;
  const lev = tr.leverage ?? defaultLev;
  const notional = margin * lev;
  const legPct = (exitP) =>
    tr.direction === 'SHORT'
      ? ((tr.entryPrice - exitP) / tr.entryPrice) * 100
      : ((exitP - tr.entryPrice) / tr.entryPrice) * 100;

  const scalePct = tr.tp1ScaleOutPct ?? 0.5;
  const rawPct = tr.tp1Filled
    ? legPct(tr.tp1) * scalePct + legPct(curPrice) * (1 - scalePct)
    : legPct(curPrice);
  const uUsd = (rawPct / 100) * notional;
  return {
    pct: Number(rawPct.toFixed(2)),
    usd: Number(uUsd.toFixed(2))
  };
}

function formatMsTime(ms) {
  const d = new Date(ms || Date.now());
  return `${d.toLocaleTimeString()}.${String(d.getMilliseconds()).padStart(3, '0')}`;
}

function updateLiveBadge(eventMs) {
  const el = $('liveTickBadge');
  if (!el) return;
  if (wsConnected) {
    el.className = 'live-pill';
    el.innerHTML = `<span class="live-dot"></span>LIVE WS · ${formatMsTime(eventMs)}`;
  } else {
    el.className = 'live-pill offline';
    el.innerHTML = `<span class="live-dot"></span>REST SYNC · ${formatMsTime(eventMs)}`;
  }
}

function disconnectPriceWs() {
  if (priceWsReconnectTimer) {
    clearTimeout(priceWsReconnectTimer);
    priceWsReconnectTimer = null;
  }
  if (priceWs) {
    priceWs.onclose = null;
    priceWs.onerror = null;
    priceWs.onmessage = null;
    try { priceWs.close(); } catch {}
    priceWs = null;
  }
  priceWsKey = '';
  wsConnected = false;
}

function syncPriceWebSocket() {
  const base = latestPaperCardA?.wsStreamBase || latestPaperCardB?.wsStreamBase || latestPaperCardC?.wsStreamBase || latestPaperCardC1m?.wsStreamBase || latestPaperCardD?.wsStreamBase || latestPaperCardD1m?.wsStreamBase || latestPaperCardE?.wsStreamBase || latestPaperCardE1m?.wsStreamBase || latestPaperCardEManual?.wsStreamBase || latestPaperCardM?.wsStreamBase;
  const allOpen = [
    ...(latestPaperCardA?.openTrades || []),
    ...(latestPaperCardB?.openTrades || []),
    ...(latestPaperCardC?.openTrades || []),
    ...(latestPaperCardC1m?.openTrades || []),
    ...(latestPaperCardD?.openTrades || []),
    ...(latestPaperCardD1m?.openTrades || []),
    ...(latestPaperCardE?.openTrades || []),
    ...(latestPaperCardE1m?.openTrades || []),
    ...(latestPaperCardEManual?.openTrades || []),
    ...(latestPaperCardM?.openTrades || [])
  ];
  if (!base || !allOpen.length || !$('autoRefresh').checked) {
    disconnectPriceWs();
    return;
  }

  const symbols = [...new Set(allOpen.map((t) => t.symbol.toUpperCase()))].sort();
  const nextKey = `${base}|${symbols.join(',')}`;
  if (priceWs && priceWsKey === nextKey && priceWs.readyState <= 1) {
    return;
  }

  disconnectPriceWs();
  priceWsKey = nextKey;

  const streams = symbols.map((s) => `${s.toLowerCase()}@aggTrade`).join('/');
  const wsUrl = `${base}?streams=${streams}`;

  try {
    const ws = new WebSocket(wsUrl);
    priceWs = ws;

    ws.onopen = () => {
      wsConnected = true;
      updateLiveBadge(Date.now());
    };

    ws.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        const payload = msg?.data || msg;
        const sym = payload?.s;
        const price = Number(payload?.p);
        const eventMs = Number(payload?.E) || Date.now();
        if (!sym || !Number.isFinite(price) || price <= 0) return;
        applyLiveTick(sym, price, eventMs);
      } catch {}
    };

    ws.onclose = () => {
      wsConnected = false;
      updateLiveBadge(Date.now());
      if (priceWs === ws) {
        priceWs = null;
        priceWsKey = '';
        if ($('autoRefresh').checked) {
          priceWsReconnectTimer = setTimeout(syncPriceWebSocket, 2000);
        }
      }
    };

    ws.onerror = () => {
      wsConnected = false;
    };
  } catch {
    wsConnected = false;
  }
}

function updateCardOnTick(card, walletKey, symbol, livePrice) {
  if (!card?.openTrades?.length) return false;
  const w = card.wallet || {
    startingBalance: 1000,
    realizedPnlUsd: 0,
    positionMarginUsd: 100,
    leverage: 3
  };

  let matched = false;
  let totalUnrealizedUsd = 0;
  let crossedTrigger = false;

  for (const tr of card.openTrades) {
    if (tr.symbol === symbol) {
      const prevPrice = tr.lastPrice ?? tr.entryPrice;
      tr.lastPrice = livePrice;
      matched = true;

      const u = calcTradeUnrealized(tr, livePrice, w.positionMarginUsd, w.leverage);
      tr.unrealizedPnlPct = u.pct;
      tr.unrealizedPnlUsd = u.usd;

      const effKey = getEffectiveWalletKey();
      if (effKey === walletKey) {
        const priceEl = $(`live-price-${symbol}`);
        if (priceEl) {
          priceEl.textContent = fmtPrice(livePrice);
          if (livePrice !== prevPrice) {
            priceEl.classList.remove('tick-up', 'tick-down');
            void priceEl.offsetWidth;
            priceEl.classList.add(livePrice > prevPrice ? 'tick-up' : 'tick-down');
          }
        }
        const pnlEl = $(`live-pnl-${symbol}`);
        if (pnlEl) {
          pnlEl.className = `sub-val ${u.usd >= 0 ? 'pos' : 'neg'}`;
          pnlEl.textContent = `${fmtUsdSigned(u.usd)} (${u.pct > 0 ? '+' : ''}${u.pct.toFixed(2)}%)`;
        }
      }

      const isShort = tr.direction === 'SHORT';
      const slHit = isShort ? livePrice >= tr.stopLoss : livePrice <= tr.stopLoss;
      const tp1Hit = !tr.tp1Filled && (isShort ? livePrice <= tr.tp1 : livePrice >= tr.tp1);
      const tp2Hit = isShort ? livePrice <= tr.tp2 : livePrice >= tr.tp2;
      if (slHit || tp1Hit || tp2Hit) crossedTrigger = true;
    }

    totalUnrealizedUsd += Number(tr.unrealizedPnlUsd || 0);
  }

  if (!matched) return false;

  totalUnrealizedUsd = Number(totalUnrealizedUsd.toFixed(2));
  const equity = Number((w.startingBalance + w.realizedPnlUsd + totalUnrealizedUsd).toFixed(2));
  const returnPct = Number((((equity - w.startingBalance) / w.startingBalance) * 100).toFixed(2));
  w.unrealizedPnlUsd = totalUnrealizedUsd;
  w.equity = equity;
  w.returnPct = returnPct;

  // Update comparison strip live
  const abEq = $(`ab-eq-${walletKey}`);
  if (abEq) {
    abEq.textContent = `$${equity.toFixed(2)}`;
    abEq.className = `ab-eq ${equity > w.startingBalance ? 'pos' : equity < w.startingBalance ? 'neg' : ''}`;
  }
  const abRet = $(`ab-ret-${walletKey}`);
  if (abRet) {
    abRet.textContent = `${returnPct > 0 ? '+' : ''}${returnPct}%`;
  }
  const altEq = $(`ab-alt-${walletKey}`);
  if (altEq) {
    altEq.textContent = `$${equity.toFixed(2)}`;
  }

  if (getEffectiveWalletKey() === walletKey) {
    const eqEl = $('kpi-equity');
    if (eqEl) {
      eqEl.textContent = `$${equity.toFixed(2)}`;
      eqEl.className = `value ${equity > w.startingBalance ? 'pos' : equity < w.startingBalance ? 'neg' : ''}`;
    }
    const eqSubEl = $('kpi-equity-sub');
    if (eqSubEl) {
      eqSubEl.textContent = `${returnPct > 0 ? '+' : ''}${returnPct}% total`;
    }
    const uEl = $('kpi-upnl');
    if (uEl) {
      uEl.textContent = fmtUsdSigned(totalUnrealizedUsd);
      uEl.className = `value ${totalUnrealizedUsd > 0 ? 'pos' : totalUnrealizedUsd < 0 ? 'neg' : ''}`;
    }
  }

  return crossedTrigger;
}

function applyLiveTick(symbol, livePrice, eventMs) {
  const hitA = updateCardOnTick(latestPaperCardA, 'A', symbol, livePrice);
  const hitB = updateCardOnTick(latestPaperCardB, 'B', symbol, livePrice);
  const hitC = updateCardOnTick(latestPaperCardC, 'C', symbol, livePrice);
  // C1M, D1M & E1M update display equity live, but never trigger early REST close on intra-minute wicks
  updateCardOnTick(latestPaperCardC1m, 'C1M', symbol, livePrice);
  const hitD = updateCardOnTick(latestPaperCardD, 'D', symbol, livePrice);
  updateCardOnTick(latestPaperCardD1m, 'D1M', symbol, livePrice);
  const hitE = updateCardOnTick(latestPaperCardE, 'E', symbol, livePrice);
  updateCardOnTick(latestPaperCardE1m, 'E1M', symbol, livePrice);
  const hitEM = updateCardOnTick(latestPaperCardEManual, 'EMANUAL', symbol, livePrice);
  const hitM = updateCardOnTick(latestPaperCardM, 'M', symbol, livePrice);
  updateLiveBadge(eventMs);

  if ((hitA || hitB || hitC || hitD || hitE || hitEM || hitM) && Date.now() - lastTriggerSyncMs > 1500) {
    lastTriggerSyncMs = Date.now();
    fetchPaperScorecard();
  }
}

function renderProviderBar(providers = []) {
  const listEl = $('providerList');
  if (!listEl) return;
  if (!Array.isArray(providers) || !providers.length) return;
  listEl.innerHTML = providers.map((p) => {
    const dotCls = p.status === 'ok' ? 'ok' : p.status === 'blocked' ? 'blocked' : (p.status === 'degraded' || p.status === 'cooldown') ? 'degraded' : '';
    const detail = p.status === 'ok'
      ? `${p.contractCount ? `${p.contractCount}` : 'ok'}${p.latencyMs != null ? ` ${p.latencyMs}ms` : ''}`
      : p.status === 'blocked'
        ? `blocked ${p.lastStatus || ''}`.trim()
        : p.status === 'cooldown'
          ? `cooldown ${p.cooldownRemainingSec || 0}s`
          : p.status === 'degraded'
            ? 'degraded'
            : 'idle';
    const title = `${p.label}: ${p.status}${p.lastStatus ? ` (HTTP ${p.lastStatus})` : ''}${p.lastError ? ` — ${p.lastError}` : ''} | Fields: ${(p.capabilities || []).join(', ')}`;
    return `<span class="prov-pill" title="${title.replace(/"/g, '&quot;')}"><span class="prov-dot ${dotCls}"></span><strong>${p.label}</strong> ${detail}</span>`;
  }).join('');
}

async function probeProviders() {
  const btn = $('probeProvidersBtn');
  if (btn) { btn.disabled = true; btn.textContent = 'Checking…'; }
  try {
    const res = await fetch('/api/sources?probe=1', { cache: 'no-store' });
    const data = await res.json();
    if (Array.isArray(data?.providers)) renderProviderBar(data.providers);
  } catch {
    // ignore transient probe errors
  } finally {
    if (btn) { btn.disabled = false; btn.textContent = 'Check feeds'; }
  }
}

async function fetchScan(force = false) {
  $('refreshBtn').textContent = 'Scanning…';
  $('refreshBtn').disabled = true;
  try {
    const res = await fetch(`/api/scan?source=${currentSource}&force=${force ? 1 : 0}`);
    const data = await res.json();
    lastPayload = data;

    const banner = $('warningBanner');
    if (data.warning) {
      banner.textContent = data.warning;
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }

    if (Array.isArray(data.providers) && data.providers.length) {
      renderProviderBar(data.providers);
    }

    const venueSuffix = data.source === 'auto' && Array.isArray(data.activeVenues) && data.activeVenues.length
      ? ` (${data.activeVenues.length} venues)`
      : '';
    $('scanMeta').textContent = `${data.source.toUpperCase()}${venueSuffix} · ${data.totalScanned} tokens · ${new Date(data.scannedAt).toLocaleTimeString()}`;

    renderFilters(data);
    renderLongWatchStrip(data);
    renderTable(data);
    fetchLiveWatchlistStrip();
    if (activeView === 'paper' && (activeWallet === 'M' || getEffectiveWalletKey() === 'EMANUAL')) {
      renderManualSignalsTable();
    }

    if (!pinnedLookupToken) {
      if (!selectedSymbol && data.tokens.length) {
        selectedSymbol = data.tokens[0].symbol;
      }
      const sel = data.tokens.find((t) => t.symbol === selectedSymbol) || data.tokens[0];
      if (sel) {
        selectedSymbol = sel.symbol;
        renderInspector(sel);
      }
    }
  } catch (err) {
    $('scannerBody').innerHTML = `<tr><td colspan="8" class="empty-cell neg">Scan error: ${err.message}</td></tr>`;
  } finally {
    $('refreshBtn').textContent = 'Scan Now';
    $('refreshBtn').disabled = false;
  }
}

function renderAbCompareBar() {
  const a = latestPaperCardA;
  const b = latestPaperCardB;
  const c = latestPaperCardC;
  const c1m = latestPaperCardC1m;
  const d = latestPaperCardD;
  const d1m = latestPaperCardD1m;
  const e = latestPaperCardE;
  const e1m = latestPaperCardE1m;
  const em = latestPaperCardEManual;
  const m = latestPaperCardM;
  if (!a || !b) return;
  const wa = a.wallet || { startingBalance: 1000, equity: 1000, returnPct: 0 };
  const wb = b.wallet || { startingBalance: 1000, equity: 1000, returnPct: 0 };
  const wm = m?.wallet || { startingBalance: 1000, equity: 1000, returnPct: 0, positionMarginUsd: 100, leverage: 3 };
  const clsA = wa.equity > wa.startingBalance ? 'pos' : wa.equity < wa.startingBalance ? 'neg' : '';
  const clsB = wb.equity > wb.startingBalance ? 'pos' : wb.equity < wb.startingBalance ? 'neg' : '';
  const clsM = wm.equity > wm.startingBalance ? 'pos' : wm.equity < wm.startingBalance ? 'neg' : '';

  const buildDualCard = (tabKey, titlePrefix, liveCard, m1Card, manCard = null) => {
    if (!liveCard && !m1Card && !manCard) return '';
    const mode = execModeByWallet[tabKey] || 'LIVE';
    const is1m = mode === '1M';
    const isMan = mode === 'MANUAL' && manCard;
    const prim = (isMan ? manCard : is1m ? m1Card : liveCard) || liveCard || m1Card || manCard;
    const alt = is1m ? liveCard : m1Card;
    const primKey = isMan ? `${tabKey}MANUAL` : is1m ? `${tabKey}1M` : tabKey;
    const altKey = is1m ? tabKey : `${tabKey}1M`;
    const wp = prim.wallet || { startingBalance: 1000, equity: 1000, returnPct: 0, positionMarginUsd: 100, leverage: 3 };
    const wAlt = alt?.wallet;
    const clsP = wp.equity > wp.startingBalance ? 'pos' : wp.equity < wp.startingBalance ? 'neg' : '';
    const wlOffTag = prim.watchlistShortEnabled === false ? ' · WL off' : '';
    const modeTag = isMan ? `Manual (Auto ${prim.autoTradeEnabled ? 'ON' : 'OFF'})` : is1m ? '1m' : `Live${wlOffTag}`;
    const altStr = !isMan && wAlt ? ` · ${is1m ? 'Live' : '1m'}: <strong id="ab-alt-${altKey}">$${wAlt.equity.toFixed(2)}</strong>` : '';
    return `
      <div class="ab-card ${activeWallet === tabKey ? 'active' : ''}" data-pick="${tabKey}">
        <div class="ab-top">
          <span class="ab-title">${titlePrefix} · ${modeTag}</span>
          <span id="ab-eq-${primKey}" class="ab-eq ${clsP}">$${wp.equity.toFixed(2)}</span>
        </div>
        <div class="sub-val">
          Return <strong id="ab-ret-${primKey}">${wp.returnPct > 0 ? '+' : ''}${wp.returnPct}%</strong> ·
          ${prim.openCount} open / ${prim.closedCount} closed · WR ${prim.winRatePct}% (PF ${prim.profitFactor})${altStr}
        </div>
      </div>`;
  };

  const cardCHtml = buildDualCard('C', 'Wallet C (v1)', c, c1m);
  const cardDHtml = buildDualCard('D', 'Wallet D (v2)', d, d1m);
  const cardEHtml = buildDualCard('E', 'Wallet E (5x Q1)', e, e1m, em);

  const cardMHtml = m ? `
    <div class="ab-card ${activeWallet === 'M' ? 'active' : ''}" data-pick="M">
      <div class="ab-top">
        <span class="ab-title">Wallet M · Manual (A Rules)</span>
        <span id="ab-eq-M" class="ab-eq ${clsM}">$${wm.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-M">${wm.returnPct > 0 ? '+' : ''}${wm.returnPct}%</strong> ·
        ${m.openCount} open / ${m.closedCount} closed · WR ${m.winRatePct}% (PF ${m.profitFactor}) ·
        Human exec · Auto SL/TP
      </div>
    </div>` : '';

  const s = latestPaperCardS;
  const ws = s?.wallet;
  const clsS = ws ? (ws.equity > ws.startingBalance ? 'pos' : ws.equity < ws.startingBalance ? 'neg' : '') : '';
  const cardSHtml = s && ws ? `
    <div class="ab-card ${activeWallet === 'S' ? 'active' : ''}" data-pick="S">
      <div class="ab-top">
        <span class="ab-title">Wallet S · Surge 15m</span>
        <span id="ab-eq-S" class="ab-eq ${clsS}">$${ws.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-S">${ws.returnPct > 0 ? '+' : ''}${ws.returnPct}%</strong> ·
        ${s.openCount} open / ${s.closedCount} closed · WR ${s.winRatePct}% (PF ${s.profitFactor}) ·
        15m ≥+8% Squeeze
      </div>
    </div>` : '';

  const s2 = latestPaperCardS2;
  const ws2 = s2?.wallet;
  const clsS2 = ws2 ? (ws2.equity > ws2.startingBalance ? 'pos' : ws2.equity < ws2.startingBalance ? 'neg' : '') : '';
  const cardS2Html = s2 && ws2 ? `
    <div class="ab-card ${activeWallet === 'S2' ? 'active' : ''}" data-pick="S2">
      <div class="ab-top">
        <span class="ab-title">Wallet S2 · 5m→10m</span>
        <span id="ab-eq-S2" class="ab-eq ${clsS2}">$${ws2.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-S2">${ws2.returnPct > 0 ? '+' : ''}${ws2.returnPct}%</strong> ·
        ${s2.openCount} open / ${s2.closedCount} closed · WR ${s2.winRatePct}% (PF ${s2.profitFactor}) ·
        WL: <strong>${(s2.watchlistEntries || []).length}</strong> (${s2.ignoredFadeCount || 0} faded)
      </div>
    </div>` : '';

  const k = latestPaperCardK;
  const wk = k?.wallet;
  const clsK = wk ? (wk.equity > wk.startingBalance ? 'pos' : wk.equity < wk.startingBalance ? 'neg' : '') : '';
  const cardKHtml = k && wk ? `
    <div class="ab-card ${activeWallet === 'K' ? 'active' : ''}" data-pick="K">
      <div class="ab-top">
        <span class="ab-title">Wallet K · Sniper v2</span>
        <span id="ab-eq-K" class="ab-eq ${clsK}">$${wk.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-K">${wk.returnPct > 0 ? '+' : ''}${wk.returnPct}%</strong> ·
        ${k.openCount} open / ${k.closedCount} closed · WR ${k.winRatePct}% (PF ${k.profitFactor}) ·
        3x/10%/33% · WL:${(k.watchlistEntries || []).length}
      </div>
    </div>` : '';

  const c1 = latestPaperCardC1;
  const wc1 = c1?.wallet;
  const clsC1 = wc1 ? (wc1.equity > wc1.startingBalance ? 'pos' : wc1.equity < wc1.startingBalance ? 'neg' : '') : '';
  const cardC1Html = c1 && wc1 ? `
    <div class="ab-card ${activeWallet === 'C1' ? 'active' : ''}" data-pick="C1">
      <div class="ab-top">
        <span class="ab-title">Wallet C1 · Cascade</span>
        <span id="ab-eq-C1" class="ab-eq ${clsC1}">$${wc1.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-C1">${wc1.returnPct > 0 ? '+' : ''}${wc1.returnPct}%</strong> ·
        ${c1.openCount} leg(s) / ${c1.closedCount} ep · WR ${c1.winRatePct}% (PF ${c1.profitFactor}) ·
        0.5× reserve · Flush ${c1.lastBreadth?.flushBreadthPct ?? 0}%
      </div>
    </div>` : '';

  const t1 = latestPaperCardT1;
  const wt1 = t1?.wallet;
  const clsT1 = wt1 ? (wt1.equity > wt1.startingBalance ? 'pos' : wt1.equity < wt1.startingBalance ? 'neg' : '') : '';
  const cardT1Html = t1 && wt1 ? `
    <div class="ab-card ${activeWallet === 'T1' ? 'active' : ''}" data-pick="T1">
      <div class="ab-top">
        <span class="ab-title">Wallet T1 · Trend</span>
        <span id="ab-eq-T1" class="ab-eq ${clsT1}">$${wt1.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-T1">${wt1.returnPct > 0 ? '+' : ''}${wt1.returnPct}%</strong> ·
        ${t1.activeLongs ?? 0}/10 long · Exp ${t1.exposurePct ?? 0}% · SMA(50) Vol25%
      </div>
    </div>` : '';

  const r1 = latestPaperCardR1;
  const wr1 = r1?.wallet;
  const clsR1 = wr1 ? (wr1.equity > wr1.startingBalance ? 'pos' : wr1.equity < wr1.startingBalance ? 'neg' : '') : '';
  const cardR1Html = r1 && wr1 ? `
    <div class="ab-card ${activeWallet === 'R1' ? 'active' : ''}" data-pick="R1">
      <div class="ab-top">
        <span class="ab-title">Wallet R1 · ResMom</span>
        <span id="ab-eq-R1" class="ab-eq ${clsR1}">$${wr1.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-R1">${wr1.returnPct > 0 ? '+' : ''}${wr1.returnPct}%</strong> ·
        ${r1.tranchesActive ?? 0}/7 tr · ${r1.openLongs ?? 0}L/${r1.openShorts ?? 0}S · SL+60%
      </div>
    </div>` : '';

  const p1 = latestPaperCardP1;
  const wp1 = p1?.wallet;
  const clsP1 = wp1 ? (wp1.equity > wp1.startingBalance ? 'pos' : wp1.equity < wp1.startingBalance ? 'neg' : '') : '';
  const cardP1Html = p1 && wp1 ? `
    <div class="ab-card ${activeWallet === 'P1' ? 'active' : ''}" data-pick="P1">
      <div class="ab-top">
        <span class="ab-title">Wallet P1 · PerpCVD</span>
        <span id="ab-eq-P1" class="ab-eq ${clsP1}">$${wp1.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-P1">${wp1.returnPct > 0 ? '+' : ''}${wp1.returnPct}%</strong> ·
        ${p1.tranchesActive ?? 0}/${p1.tranchesTotal ?? 7} tr · ${p1.openLongs ?? 0}L/${p1.openShorts ?? 0}S · ${p1.shortLabel || 'Hybrid'}
      </div>
    </div>` : '';

  const u1 = latestPaperCardU1;
  const wu1 = u1?.wallet;
  const clsU1 = wu1 ? (wu1.equity > wu1.startingBalance ? 'pos' : wu1.equity < wu1.startingBalance ? 'neg' : '') : '';
  const cardU1Html = u1 && wu1 ? `
    <div class="ab-card ${activeWallet === 'U1' ? 'active' : ''}" data-pick="U1">
      <div class="ab-top">
        <span class="ab-title">Wallet U1 · ${u1.shortLabel || 'SUPER-D'}</span>
        <span id="ab-eq-U1" class="ab-eq ${clsU1}">$${wu1.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-U1">${wu1.returnPct > 0 ? '+' : ''}${wu1.returnPct}%</strong> ·
        P1 ${Math.round((u1.weights?.p1 || 0) * 100)}% · T1 ${Math.round((u1.weights?.t1 || 0) * 100)}% · ${u1.cascadeBook || 'C3'} ${Math.round((u1.weights?.c3 || 0) * 100)}%
      </div>
    </div>` : '';

  $('abCompareBar').innerHTML = `
    <div class="ab-card ${activeWallet === 'A' ? 'active' : ''}" data-pick="A">
      <div class="ab-top">
        <span class="ab-title">Wallet A · Control</span>
        <span id="ab-eq-A" class="ab-eq ${clsA}">$${wa.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-A">${wa.returnPct > 0 ? '+' : ''}${wa.returnPct}%</strong> ·
        ${a.openCount} open / ${a.closedCount} closed · WR ${a.winRatePct}% (PF ${a.profitFactor}) ·
        Set-and-forget SL/TP
      </div>
    </div>
    <div class="ab-card ${activeWallet === 'B' ? 'active' : ''}" data-pick="B">
      <div class="ab-top">
        <span class="ab-title">Wallet B · Shadow</span>
        <span id="ab-eq-B" class="ab-eq ${clsB}">$${wb.equity.toFixed(2)}</span>
      </div>
      <div class="sub-val">
        Return <strong id="ab-ret-B">${wb.returnPct > 0 ? '+' : ''}${wb.returnPct}%</strong> ·
        ${b.openCount} open / ${b.closedCount} closed · WR ${b.winRatePct}% (PF ${b.profitFactor}) ·
        WL: <strong>${b.watchlistCount || 0}</strong> (${b.watchlistFiresCount || 0} fired)
      </div>
    </div>
    ${cardCHtml}
    ${cardDHtml}
    ${cardEHtml}
    ${cardMHtml}
    ${cardSHtml}
    ${cardS2Html}
    ${cardKHtml}
    ${cardC1Html}
    ${cardT1Html}
    ${cardR1Html}
    ${cardP1Html}
    ${cardU1Html}
    <div class="ab-card ${activeWallet === 'A_LAB' ? 'active' : ''}" data-pick="A_LAB" role="button" tabindex="0" aria-label="Wallet A research">
      <div class="ab-top"><span class="ab-title">Wallet A · Research</span><span class="ab-eq">${getResearchWallets(latestALabSnap).reduce((n,g)=>n+g.books.length,0)} books</span></div>
      <div class="sub-val">3043 native signal lab · M15 breadth control &amp; challenger</div>
    </div>
  `;

  $('abCompareBar').querySelectorAll('.ab-card').forEach((el) => {
    el.addEventListener('click', () => {
      setActiveWallet(el.dataset.pick);
    });
    if (el.dataset.pick === 'A_LAB') el.addEventListener('keydown',(e)=>{
      if(e.key==='Enter'||e.key===' '){e.preventDefault();setActiveWallet('A_LAB');}
    });
  });
}

function setActiveWallet(wKey) {
  activeWallet = wKey;
  $('walletSwitcher').querySelectorAll('.seg-btn').forEach((b) => {
    b.classList.toggle('active', b.dataset.wallet === wKey);
  });
  renderAbCompareBar();
  renderActiveWalletDetails();
}

function setExecMode(mode) {
  if (activeWallet !== 'C' && activeWallet !== 'D' && activeWallet !== 'E') return;
  execModeByWallet[activeWallet] = mode;
  renderAbCompareBar();
  renderActiveWalletDetails();
}

let manualStatusTimer = null;
function showManualStatus(msg, isError = false) {
  const el = $('manualActionMsg');
  if (!el) return;
  el.textContent = msg;
  el.className = `manual-status${isError ? ' err' : ''}`;
  if (manualStatusTimer) clearTimeout(manualStatusTimer);
  manualStatusTimer = setTimeout(() => el.classList.add('hidden'), 5000);
}

async function openManualTradeFromToken(token, btnEl = null) {
  if (!token?.tradePlan) return;
  const p = token.tradePlan;
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Opening…'; }
  try {
    const res = await fetch('/api/paper/m/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: token.symbol,
        exchange: token.exchange,
        state: token.state?.code || 'MANUAL',
        direction: p.direction,
        convictionScore: token.convictionScore,
        entryPrice: token.price,
        stopLoss: p.stopLoss,
        tp1: p.tp1,
        tp2: p.tp2,
        snapshotMetrics: {
          fundingRatePct: token.metrics?.fundingRatePct,
          fundingVelocityPct: token.metrics?.fundingVelocityPct,
          oiChangePct: token.metrics?.oiChangePct,
          spotCvdSlope: token.metrics?.spotCvdSlope,
          perpCvdSlope: token.metrics?.perpCvdSlope,
          zScore: token.metrics?.zScore,
          obiPct: token.metrics?.orderBook?.obiPct,
          quadrant: token.quadrant?.code
        }
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not open trade');
    latestPaperCardM = data.scorecard;
    if ($('walletMBadge')) {
      $('walletMBadge').textContent = String((latestPaperCardM.openCount || 0) + (latestPaperCardM.closedCount || 0));
    }
    showManualStatus(`Opened ${token.symbol} (${p.direction}) in Wallet M`, false);
    renderAbCompareBar();
    renderActiveWalletDetails();
    syncPriceWebSocket();
    if (pinnedLookupToken?.symbol === token.symbol) {
      renderInspector(pinnedLookupToken, true);
    } else if (selectedSymbol === token.symbol && lastPayload) {
      const sel = lastPayload.tokens.find((x) => x.symbol === selectedSymbol);
      if (sel) renderInspector(sel, false);
    }
  } catch (err) {
    showManualStatus(err.message, true);
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Take Trade ($100×3x)'; }
  }
}

async function closeManualTrade({ id, symbol, exitPrice }, btnEl = null) {
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Closing…'; }
  try {
    const res = await fetch('/api/paper/m/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, symbol, exitPrice })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not close trade');
    latestPaperCardM = data.scorecard;
    if ($('walletMBadge')) {
      $('walletMBadge').textContent = String((latestPaperCardM.openCount || 0) + (latestPaperCardM.closedCount || 0));
    }
    const pnlPct = data.trade?.netPnlPct ?? 0;
    showManualStatus(`Closed ${symbol} manually (${pnlPct > 0 ? '+' : ''}${pnlPct}%)`, false);
    renderAbCompareBar();
    renderActiveWalletDetails();
    syncPriceWebSocket();
    if (pinnedLookupToken?.symbol === symbol) {
      renderInspector(pinnedLookupToken, true);
    } else if (selectedSymbol === symbol && lastPayload) {
      const sel = lastPayload.tokens.find((x) => x.symbol === selectedSymbol);
      if (sel) renderInspector(sel, false);
    }
  } catch (err) {
    showManualStatus(err.message, true);
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Close Now'; }
  }
}

const E_MANUAL_ENTRY_STATES = new Set(['FLIP_SHORT', 'STRONG_SHORT', 'CAPITULATION_FLIP']);

async function toggleWalletEAutoTrade(enabled) {
  try {
    const res = await fetch('/api/paper/e-manual/toggle', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ enabled: Boolean(enabled) })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Toggle failed');
    latestPaperCardEManual = data.scorecard;
    showManualStatus(`Wallet E Auto-Trade ${enabled ? 'ENABLED (Core-5 signals will auto-open)' : 'DISABLED (manual only)'}`, false);
    renderAbCompareBar();
    renderActiveWalletDetails();
  } catch (err) {
    showManualStatus(err.message, true);
  }
}

async function openWalletEManualFromToken(token, btnEl = null) {
  if (!token?.tradePlan) return;
  const p = token.tradePlan;
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Opening…'; }
  try {
    const res = await fetch('/api/paper/e-manual/open', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        symbol: token.symbol,
        exchange: token.exchange,
        state: token.state?.code || 'MANUAL',
        direction: p.direction,
        convictionScore: token.convictionScore,
        entryPrice: token.price,
        stopLoss: p.stopLoss,
        tp1: p.tp1,
        tp2: p.tp2,
        atr: token.metrics?.volRegime?.atr
      })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not open trade');
    latestPaperCardEManual = data.scorecard;
    showManualStatus(`Opened ${token.symbol} (${p.direction} 5x) in Wallet E Manual`, false);
    renderAbCompareBar();
    renderActiveWalletDetails();
    syncPriceWebSocket();
  } catch (err) {
    showManualStatus(err.message, true);
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Take Trade (5x)'; }
  }
}

async function closeWalletEManualTradeUi({ id, symbol, exitPrice }, btnEl = null) {
  if (btnEl) { btnEl.disabled = true; btnEl.textContent = 'Closing…'; }
  try {
    const res = await fetch('/api/paper/e-manual/close', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ id, symbol, exitPrice })
    });
    const data = await res.json();
    if (!res.ok) throw new Error(data.error || 'Could not close trade');
    latestPaperCardEManual = data.scorecard;
    const pnlPct = data.trade?.netPnlPct ?? 0;
    showManualStatus(`Closed ${symbol} manually in Wallet E (${pnlPct > 0 ? '+' : ''}${pnlPct}%)`, false);
    renderAbCompareBar();
    renderActiveWalletDetails();
    syncPriceWebSocket();
  } catch (err) {
    showManualStatus(err.message, true);
    if (btnEl) { btnEl.disabled = false; btnEl.textContent = 'Close Now'; }
  }
}

function renderManualSignalsTable() {
  const body = $('manualSignalsBody');
  if (!body) return;
  const isEM = getEffectiveWalletKey() === 'EMANUAL';
  const allowed = isEM ? E_MANUAL_ENTRY_STATES : MANUAL_ENTRY_STATES;
  const activeCard = isEM ? latestPaperCardEManual : latestPaperCardM;
  const nextMargin = activeCard?.wallet?.positionMarginUsd ?? 100;
  const nextLev = activeCard?.wallet?.leverage ?? (isEM ? 5 : 3);
  const tokens = (lastPayload?.tokens || []).filter(
    (t) => allowed.has(t.state?.code) && t.tradePlan?.stopLoss && t.tradePlan?.tp1 && t.tradePlan?.tp2
  );
  if ($('manualSignalsBadge')) {
    $('manualSignalsBadge').textContent = `${tokens.length} Live`;
  }
  if (!tokens.length) {
    const waitTxt = isEM
      ? 'No actionable Core-5 signals right now (waiting for FLIP SHORT, STRONG SHORT, or CAPITULATION FLIP).'
      : 'No actionable bot signals right now (waiting for FLIP SHORT, STRONG SHORT, STRONG LONG, or CAPITULATION FLIP). You can also open any coin with a Trade Plan from the Live Scanner Inspector.';
    body.innerHTML = `<tr><td colspan="6" class="empty-cell">${waitTxt}</td></tr>`;
    return;
  }
  const openMap = new Map((activeCard?.openTrades || []).map((tr) => [tr.symbol, tr]));
  body.innerHTML = tokens.map((t) => {
    const p = t.tradePlan;
    const openTr = openMap.get(t.symbol);
    const actionBtn = openTr
      ? `<button class="btn-manual-close" data-msig-close="${t.symbol}">Close Open Trade</button>`
      : `<button class="btn-manual-open" data-msig-open="${t.symbol}">Take Trade ($${nextMargin}×${nextLev}x)</button>`;
    return `
      <tr>
        <td><div class="sym">${t.symbol}</div><div class="sub-val">${t.exchange} · 24h ${t.change24hPct > 0 ? '+' : ''}${t.change24hPct}%</div></td>
        <td><span class="badge badge-${t.state.color}">${t.state.label}</span><div class="sub-val">Conviction ${t.convictionScore}/100 · ${p.direction}</div></td>
        <td><strong>${fmtPrice(t.price)}</strong></td>
        <td class="neg">${fmtPrice(p.stopLoss)}</td>
        <td class="pos">${fmtPrice(p.tp1)} / ${fmtPrice(p.tp2)}</td>
        <td>${actionBtn}</td>
      </tr>
    `;
  }).join('');

  body.querySelectorAll('button[data-msig-open]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tok = tokens.find((x) => x.symbol === btn.dataset.msigOpen);
      if (!tok) return;
      if (isEM) openWalletEManualFromToken(tok, btn);
      else openManualTradeFromToken(tok, btn);
    });
  });
  body.querySelectorAll('button[data-msig-close]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const openTr = openMap.get(btn.dataset.msigClose);
      if (!openTr) return;
      if (isEM) closeWalletEManualTradeUi({ id: openTr.id, symbol: openTr.symbol, exitPrice: openTr.lastPrice }, btn);
      else closeManualTrade({ id: openTr.id, symbol: openTr.symbol, exitPrice: openTr.lastPrice }, btn);
    });
  });
}

function renderActiveWalletDetails() {
  const researchActive = activeWallet === 'A_LAB';
  $('primaryWalletDetails')?.classList.toggle('hidden', researchActive);
  $('researchWalletView')?.classList.toggle('hidden', !researchActive);
  if (researchActive) {
    $('paperMeta').textContent = 'Wallet A Research · isolated paper books · existing engine snapshot updates';
    const panel = $('researchWalletView');
    activeResearchWallet = renderResearchWalletPanel(panel, latestALabSnap, activeResearchWallet, {
      onSelect: key => { activeResearchWallet = key; renderActiveWalletDetails(); },
      onTrade: (tr, isOpen) => openTradeChartModal(tr, isOpen)
    });
    return;
  }
  const effKey = getEffectiveWalletKey();
  const cardMap = {
    A: latestPaperCardA,
    B: latestPaperCardB,
    C: latestPaperCardC,
    C1M: latestPaperCardC1m,
    D: latestPaperCardD,
    D1M: latestPaperCardD1m,
    E: latestPaperCardE,
    E1M: latestPaperCardE1m,
    EMANUAL: latestPaperCardEManual,
    M: latestPaperCardM,
    S: latestPaperCardS,
    S2: latestPaperCardS2,
    K: latestPaperCardK,
    C1: latestPaperCardC1,
    T1: latestPaperCardT1,
    R1: latestPaperCardR1,
    P1: latestPaperCardP1,
    U1: latestPaperCardU1
  };
  const card = cardMap[effKey];
  if (!card) return;

  // Inline Live Tick / Closed 1m / Manual toggle bar (shown for Wallet C, D, and E)
  const execBar = $('execModeBar');
  if (execBar) {
    if (activeWallet === 'C' || activeWallet === 'D' || activeWallet === 'E') {
      execBar.classList.remove('hidden');
      const mode = execModeByWallet[activeWallet] || 'LIVE';
      $('execModeTitle').textContent = activeWallet === 'E'
        ? 'Wallet E (5x High-Lev Q1) Mode'
        : activeWallet === 'D'
          ? 'Wallet D (v2 Champion) Mode'
          : 'Wallet C (v1 Champion) Mode';
      const manBtn = $('execModeManualBtn');
      if (manBtn) manBtn.classList.toggle('hidden', activeWallet !== 'E');
      const autoWrap = $('autoTradeToggleWrap');
      if (autoWrap) {
        const showAuto = activeWallet === 'E' && mode === 'MANUAL';
        autoWrap.classList.toggle('hidden', !showAuto);
        if (showAuto) {
          const on = Boolean(latestPaperCardEManual?.autoTradeEnabled);
          if ($('autoTradeToggleChk')) $('autoTradeToggleChk').checked = on;
          if ($('autoTradeToggleLbl')) {
            $('autoTradeToggleLbl').textContent = on ? 'Auto-Trade: ON' : 'Auto-Trade: OFF';
            $('autoTradeToggleLbl').className = on ? 'pos' : 'warn';
          }
        }
      }
      $('execModeSwitcher').querySelectorAll('.seg-btn').forEach((b) => {
        b.classList.toggle('active', b.dataset.exec === mode);
      });
      const liveC = activeWallet === 'E' ? latestPaperCardE : activeWallet === 'D' ? latestPaperCardD : latestPaperCardC;
      const m1C = activeWallet === 'E' ? latestPaperCardE1m : activeWallet === 'D' ? latestPaperCardD1m : latestPaperCardC1m;
      const liveEq = liveC?.wallet ? `$${liveC.wallet.equity.toFixed(2)} (${liveC.wallet.returnPct > 0 ? '+' : ''}${liveC.wallet.returnPct}%)` : '—';
      const m1Eq = m1C?.wallet ? `$${m1C.wallet.equity.toFixed(2)} (${m1C.wallet.returnPct > 0 ? '+' : ''}${m1C.wallet.returnPct}%)` : '—';
      const manStr = activeWallet === 'E' && latestPaperCardEManual?.wallet
        ? ` · Manual: <strong>$${latestPaperCardEManual.wallet.equity.toFixed(2)} (${latestPaperCardEManual.autoTradeEnabled ? 'Auto ON' : 'Auto OFF'})</strong>`
        : '';
      const liveLbl = activeWallet === 'C' && liveC?.watchlistShortEnabled === false ? 'Live Tick (WL off)' : 'Live Tick';
      $('execModeSub').innerHTML = `${liveLbl}: <strong>${liveEq}</strong> · Closed 1m: <strong>${m1Eq}</strong>${manStr}`;
    } else {
      execBar.classList.add('hidden');
    }
  }

  const isB = effKey === 'B';
  const isC1m = effKey === 'C1M';
  const isC = effKey === 'C' || isC1m;
  const cWlDisabled = isC && !isC1m && card.watchlistShortEnabled === false;
  const isD1m = effKey === 'D1M';
  const isD = effKey === 'D' || isD1m;
  const isE1m = effKey === 'E1M';
  const isEManual = effKey === 'EMANUAL';
  const isE = effKey === 'E' || isE1m || isEManual;
  const isComp = isC || isD || isE;
  const isM = effKey === 'M';
  const isS = effKey === 'S';
  const isS2 = effKey === 'S2';
  const isK = effKey === 'K';
  const isC1 = effKey === 'C1';
  const isT1 = effKey === 'T1';
  const isR1 = effKey === 'R1';
  const isP1 = effKey === 'P1';
  const isU1 = effKey === 'U1';
  const p1Bar = $('p1SleeveBar');
  if (p1Bar) {
    if (isP1 && latestPaperCardP1Raw) {
      p1Bar.classList.remove('hidden');
      $('p1SleeveSwitcher')?.querySelectorAll('[data-p1-sleeve]').forEach((b) => {
        b.classList.toggle('active', b.dataset.p1Sleeve === activeP1Sleeve);
      });
      const cov = latestPaperCardP1Raw.lastCoverage || {};
      const sls = latestPaperCardP1Raw.sleeves || {};
      const fmtSl = (id, lbl) => {
        const s = sls[id];
        return s ? `${lbl} <strong>$${Number(s.equity).toFixed(0)}</strong> (${s.roiPct > 0 ? '+' : ''}${s.roiPct}%)` : `${lbl} —`;
      };
      const refText = latestPaperCardP1Raw.lastRefreshAt
        ? `Updated ${new Date(latestPaperCardP1Raw.lastRefreshAt).toLocaleTimeString()}`
        : 'Waiting for first refresh';
      const ex = latestPaperCardP1Raw.execTelemetry;
      const execTxt = ex?.booksSampled
        ? ` · L2 ${ex.medianSpreadBps ?? '—'}bp · ±1% $${Math.round((ex.medianDepth1PctUsd || 0) / 1000)}k · safe20 $${Math.round((ex.medianMaxSafe20bpUsd || 0) / 1000)}k · 100k ${ex.medianImpact100kBps ?? '—'}bp · save ${ex.medianLimitSavingsBps ?? '—'}bp (${ex.booksSampled})`
        : '';
      const dlList = latestPaperCardP1Raw.dislocations || [];
      const dlTip = dlList.map((d) => `${d.symbol} ${d.maxDevPct}% (${(d.outliers || []).map((o) => o.venue).join('/')})`).join(', ');
      const dlTxt = dlList.length > 0 ? ` · <span class="neg" title="${dlTip.replace(/"/g, '&quot;')}">Disloc ${dlList.length}</span>` : '';
      const ls = latestPaperCardP1Raw.limitShadow;
      const limTxt = ls && (ls.pendingCount > 0 || ls.totalClosed > 0)
        ? (ls.totalClosed > 0
          ? ` · Lim30 ${ls.makerFills}/${ls.totalClosed} (${ls.makerFillRatePct}%) ${ls.avgSavedBps >= 0 ? '+' : ''}${ls.avgSavedBps}bp${ls.pendingCount ? ` (${ls.pendingCount}p)` : ''}`
          : ` · Lim30 ${ls.pendingCount} pend`)
        : '';
      const lr = latestPaperCardP1Raw.limitRepegShadow;
      const rpgTxt = lr && (lr.pendingCount > 0 || lr.totalClosed > 0)
        ? (lr.totalClosed > 0
          ? ` · Rpg ${lr.makerFills}/${lr.totalClosed} (${lr.makerFillRatePct}%) ${lr.avgSavedBps >= 0 ? '+' : ''}${lr.avgSavedBps}bp${lr.pendingCount ? ` (${lr.pendingCount}p)` : ''}`
          : ` · Rpg ${lr.pendingCount}p`)
        : '';
      const mlTxt = latestMlSnap
        ? ` · <span title="Execution ML ${latestMlSnap.execRows || 0}/${latestMlSnap.minRowsReady || 500} · Meta ML ${latestMlSnap.tradeRows || 0}/${latestMlSnap.minRowsReady || 500}">ML ${latestMlSnap.execRows || 0}/${latestMlSnap.minRowsReady || 500}</span>`
        : '';
      $('p1SleeveSub').innerHTML = `${fmtSl('P1_SMART_S3', 'S3')} · ${fmtSl('P1_HYB_GATESPOT', 'Hyb')} · ${fmtSl('P1_LIVE_NONBIN', 'Live')} · ${fmtSl('P1_CROWD_BLEND', 'Crowd')} · ${fmtSl('P1_HYB_NOBH', 'noBH')} · ${fmtSl('P1_FAST_Q10_3T', '3T')} · ${fmtSl('P1_CLV_BLEND', 'CLV')} · ${fmtSl('P1_FAST_Q10_3T_CLV', '3T-CLV')} · ${fmtSl('P1_CLV_7T_V2', '7v2')} · ${fmtSl('P1_FAST_3T_V2', '3v2')} · ${fmtSl('P1_CLV_7T_V3', '7v3')} · ${fmtSl('P1_FAST_3T_V3', '3v3')} · ${fmtSl('P1_CLV_7T_V4', '7v4')} · ${fmtSl('P1_FAST_3T_V4', '3v4')} · ${fmtSl('P1_CLV_7T_V5', '7v5')} · ${fmtSl('P1_FAST_3T_V5', '3v5')} · Pool ${latestPaperCardP1Raw.lastPoolCount || 0} (S3:${cov.s3 || 0} G:${cov.gate || 0} O:${cov.okx || 0} Sp:${cov.spot || 0} LSR:${cov.retailLs || 0} FC:${cov.fundingClocks || 0})${execTxt}${limTxt}${rpgTxt}${mlTxt}${dlTxt} · ${refText}`;
    } else {
      p1Bar.classList.add('hidden');
    }
  }
  const u1Bar = $('u1SleeveBar');
  if (u1Bar) {
    if (isU1 && latestPaperCardU1Raw) {
      u1Bar.classList.remove('hidden');
      $('u1SleeveSwitcher')?.querySelectorAll('[data-u1-book]').forEach((b) => {
        b.classList.toggle('active', b.dataset.u1Book === activeU1Book);
      });
      const bks = latestPaperCardU1Raw.books || {};
      const fmtBk = (id, lbl) => {
        const b = bks[id];
        if (!b) return `${lbl} —`;
        const cls = b.equity > 10000 ? 'pos' : b.equity < 10000 ? 'neg' : '';
        return `${lbl} <strong class="${cls}">$${Number(b.equity).toFixed(0)}</strong>`;
      };
      const aud = latestAuditReport;
      const audCls = aud?.verdict === 'PASS' ? 'pos' : (aud?.verdict === 'FAIL' ? 'neg' : '');
      const audTip = aud?.digest ? String(aud.digest).replace(/"/g, '&quot;') : '';
      const audTxt = aud?.verdict ? ` · <span class="${audCls}" title="${audTip}">Audit ${aud.verdict}</span>` : '';
      $('u1SleeveSub').innerHTML = `${fmtBk('U1_SUPER_X2', 'X2')} · ${fmtBk('U1_SUPER_X6', 'X6')} · ${fmtBk('U1_SUPER_X6_15', 'X6-15')} · ${fmtBk('U1_SUPER_X6_25', 'X6-25')} · ${fmtBk('U1_SUPER_X5', 'X5')} · ${fmtBk('U1_SUPER_X5_15', 'X5-15')} · ${fmtBk('U1_SUPER_X4', 'X4')} · ${fmtBk('U1_SUPER_X4_15', 'X4-15')} · ${fmtBk('U1_SUPER_X3_15', 'X3-15')} · ${fmtBk('U1_SUPER_X3', 'X3-25')} · ${fmtBk('U1_SUPER_X', 'SUPER-X')} · ${fmtBk('U1_SUPER_X2G', 'X2G')} · ${fmtBk('U1_SUPER_G', 'SUPER-G')} · ${fmtBk('U1_SUPER_D', 'SUPER-D')} · ${fmtBk('U1_BAL_LEGACY', 'BAL-leg')} · Switch fee 7bp · Hard cap ≤1.0×${audTxt}`;
      renderU1Leaderboard();
    } else {
      u1Bar.classList.add('hidden');
      $('u1LeaderboardCard')?.classList.add('hidden');
    }
  }
  const started = card.startedAt ? new Date(card.startedAt).toLocaleString() : '—';
  const w = card.wallet || {
    startingBalance: 1000,
    equity: 1000,
    availableBalance: 1000,
    marginInUse: 0,
    realizedPnlUsd: 0,
    unrealizedPnlUsd: 0,
    returnPct: 0,
    positionMarginUsd: 100,
    leverage: 3,
    notionalUsd: 300
  };
  const label = isU1
    ? `Wallet U1 · ${card.bookLabel || 'SUPER-X2 V2G'} (Paper-Only · <=1.0x · ${card.bookId === 'U1_SUPER_X6_25' ? '7Y $1.96M p2% · DD 11.9% · SR 3.55 · P30 0.0% · V5+25%Cry' : card.bookId === 'U1_SUPER_X6_15' ? '7Y $2.44M p2% · DD 12.1% · SR 3.47 · P30 0.0% · V5+15%Cry' : card.bookId === 'U1_SUPER_X6' ? '7Y $3.33M p2% · DD 13.8% · SR 3.30 · P30 0.1% · dimless V5' : card.bookId === 'U1_SUPER_X5_15' ? '7Y $2.42M p2% · DD 14.1% · SR 3.41 · P30 0.0% · V4+Cry2/60' : card.bookId === 'U1_SUPER_X5' ? '7Y $3.39M p2% · DD 14.3% · SR 3.25 · P30 0.1% · S7+TP35' : card.bookId === 'U1_SUPER_X4_15' ? '7Y $2.26M · DD 16.8% · SR 3.38 · V3+Carry 85/15' : card.bookId === 'U1_SUPER_X4' ? '7Y $3.41M · DD 18.5% · SR 3.26 · P30 0.5% · S7<-35%->cash' : card.bookId === 'U1_SUPER_X3_15' ? '7Y $1.58M · DD 22.1% · SR 3.21 · 85/15 Carry' : card.bookId === 'U1_SUPER_X3' ? '7Y $1.24M · DD 20.5% · SR 3.27 · P30 1.3%' : card.bookId === 'U1_SUPER_X2G' ? '7Y ~$1.6M · DD ~18% · Cal ~6.2 · 12% Brake' : card.bookId === 'U1_SUPER_X2' ? '7Y $2.23M · DD 24.6% · SR 3.07 · P30 3.0%' : card.bookId === 'U1_SUPER_X' ? '7Y $1.28M · DD 29.1% · SR 3.04 · LIVE C1 DROP50' : card.bookId === 'U1_SUPER_G' ? '7Y $1.14M · DD 24.9% · SR 2.91 · LIVE C3 LIQ20' : card.bookId === 'U1_BAL_LEGACY' ? '7Y $422,237 · SR 2.37 · DSR 99.6%' : '7Y $867,289 · SR 2.70 · DSR 100.0%'}): ${card.cascadeBook || 'C3'} cascade (≤${Math.round((card.c3ReserveMax ?? 0.2) * 100)}%) + T1 Liquid-10 SMA50 (≤${Math.round((card.t1CapMax ?? 0.2) * 100)}%) + ${card.p1Label || 'P1 ENS 50/50'} · 7bp switch fee${card.health ? ` · Health ${card.health.status}${card.health.realizedSr != null ? ` (SR ${card.health.realizedSr})` : ` (${card.health.days}/${card.health.minDays}d)`}` : ''}`
    : isP1
    ? `Wallet P1 (${card.sleeveLabel || activeP1Sleeve} · Paper-Only · <=1.0x · ${card.sleeveId === 'P1_FAST_Q10_3T' || card.sleeveId === 'P1_FAST_Q10_3T_CLV' || card.sleeveId === 'P1_FAST_3T_V2' || card.sleeveId === 'P1_FAST_3T_V3' || card.sleeveId === 'P1_FAST_3T_V4' || card.sleeveId === 'P1_FAST_3T_V5' ? '3T q10% no-BH' : card.sleeveId === 'P1_HYB_NOBH' || card.sleeveId === 'P1_CLV_BLEND' || card.sleeveId === 'P1_CLV_7T_V2' || card.sleeveId === 'P1_CLV_7T_V3' || card.sleeveId === 'P1_CLV_7T_V4' || card.sleeveId === 'P1_CLV_7T_V5' ? '7T q15% no-BH' : '7T q15% + BTC Hedge'}): Top-75 active perps · Multi-EWM(3/7/21d) MAD RobZ(±4.0)${card.sleeveId === 'P1_CLV_BLEND' || card.sleeveId === 'P1_FAST_Q10_3T_CLV' || card.sleeveId === 'P1_CLV_7T_V2' || card.sleeveId === 'P1_FAST_3T_V2' || card.sleeveId === 'P1_CLV_7T_V3' || card.sleeveId === 'P1_FAST_3T_V3' || card.sleeveId === 'P1_CLV_7T_V4' || card.sleeveId === 'P1_FAST_3T_V4' || card.sleeveId === 'P1_CLV_7T_V5' || card.sleeveId === 'P1_FAST_3T_V5' ? ' + CLV 85/15' : ''} + √|z| + adv^0.25 + InvVol(${card.sleeveId === 'P1_CLV_7T_V2' || card.sleeveId === 'P1_FAST_3T_V2' || card.sleeveId === 'P1_CLV_7T_V3' || card.sleeveId === 'P1_FAST_3T_V3' || card.sleeveId === 'P1_CLV_7T_V4' || card.sleeveId === 'P1_FAST_3T_V4' || card.sleeveId === 'P1_CLV_7T_V5' || card.sleeveId === 'P1_FAST_3T_V5' ? 'rv3%' : 'rv1.5%'}) + PeakDef(-5%)${card.sleeveId === 'P1_CLV_7T_V5' || card.sleeveId === 'P1_FAST_3T_V5' ? ' + z<-1.5σ(cash) + TP 6×rv20' : card.sleeveId === 'P1_CLV_7T_V4' || card.sleeveId === 'P1_FAST_3T_V4' ? ' + S7<-35%(cash) + TP-35%' : card.sleeveId === 'P1_CLV_7T_V3' || card.sleeveId === 'P1_FAST_3T_V3' ? ' + S7<-35%(cash)' : ''} + ChopExit + BTC VolCap(${Math.round((card.lastBtcVolScale ?? 1) * 100)}%) · net β ${Number(card.lastNetBeta ?? 0).toFixed(2)} · ${card.sleeveId === 'P1_CLV_7T_V2' || card.sleeveId === 'P1_FAST_3T_V2' || card.sleeveId === 'P1_CLV_7T_V3' || card.sleeveId === 'P1_FAST_3T_V3' || card.sleeveId === 'P1_CLV_7T_V4' || card.sleeveId === 'P1_FAST_3T_V4' || card.sleeveId === 'P1_CLV_7T_V5' || card.sleeveId === 'P1_FAST_3T_V5' ? 'SL+100w/-50c · minD 0.5%' : 'SL+60%'} · 14bps RT`
    : isR1
    ? `Wallet R1 (RM50_7T Residual Momentum · Paper-Only · 4/4 Blind WF): Top-50 liquid perps · 30d β-adj [t-21..t-2] vs BTC · 7 daily tranches · 10L/10S · short SL+60% · 14bps RT`
    : isT1
    ? `Wallet T1 (Liquid-10 Trend · 6Y Plateau 28/30 SR>0.50): Closed UTC 1d > SMA(50) · 20d Vol25% target · max 10%/coin (zero leverage) · 10bps RT · paired with C3 (96h LIQ20)`
    : isC1
    ? `Wallet C1 (Systemic Cascade · 6Y Verified 2021–2026): ≥15% active perps ≤-15% in 24h · zero SL · max 1.0× (C1: 48h DROP50 0.5× · C3: 96h LIQ20 0.5× challenger)`
    : isK
    ? `Wallet K (SNIPER v2 MAXP · +10% 24h, -5% peak drop held 15m, OB≥60, vol≥80, mom<95, fund -0.05% to 0% · TP: FP240+NRP80 · SL: SPK30+DEC240 P50): $${w.startingBalance} start · 3x lev · 10% risk / 33% cap · TP1 -8% / TP2 -22% / 24h`
    : isS2
    ? `Wallet S2 (SQUEEZE_5M_10M · 5m ≥+5% → 10m/15m >+5% & fund<0% & uWick≤20%): $${w.startingBalance} start · 3x lev · 5% risk cap · SL -5% / TP1 +8% (BE) / TP2 +18% / 8h`
    : isS
      ? `Wallet S (SQUEEZE_SURGE_15M · Closed ≥+8% 15m + Score ≥70): $${w.startingBalance} start · 3x lev · 5% risk cap · SL -5% / TP1 +8% (BE) / TP2 +18% / 8h`
    : isM
      ? `Wallet M (Manual Human Execution · Wallet A Rules): $${w.startingBalance} start · $${w.positionMarginUsd}×${w.leverage}x ($${w.notionalUsd}/trade) · Manual open/close + Auto SL/TP1(BE)/TP2/8h`
    : isEManual
      ? `Wallet E · Manual (Auto-Trade ${card.autoTradeEnabled ? 'ON' : 'OFF'}): 5x Q1 Core-5 · 10% Comp ($${w.positionMarginUsd}×${w.leverage}x · cap $250) · 16.5% SL Cap · 65% TP1 · Manual close any trade anytime`
      : isE1m
        ? `Wallet E-1m (5x High-Lev Q1 · Closed 1m Candle): 1m OHLC Exits · Core-5 Only · 10% Comp ($${w.positionMarginUsd}×${w.leverage}x · cap $250) · 16.5% SL Cap · 65% TP1 Scale-Out · Step-1/2 PL · BTC 1h ${card.lastBtc1hPct > 0 ? '+' : ''}${card.lastBtc1hPct ?? 0}%`
        : isE
          ? `Wallet E (5x High-Lev Q1 · Live Tick): Core-5 Only (Drops WL Short & Strong Long) · 10% Comp ($${w.positionMarginUsd}×${w.leverage}x · cap $250) · 16.5% SL Cap · 65% TP1 Scale-Out · Step-1/2 PL · BTC 1h ${card.lastBtc1hPct > 0 ? '+' : ''}${card.lastBtc1hPct ?? 0}%`
        : isD1m
          ? `Wallet D-1m (v2 Champion · Closed 1m Candle): 1m OHLC Exits · 10% Comp ($${w.positionMarginUsd}×${w.leverage}x · cap $250) · Uncapped + 20% Cap · Pre-TP1 THESIS_DEAD · Step-1 & Step-2 PL · BTC 1h ${card.lastBtc1hPct > 0 ? '+' : ''}${card.lastBtc1hPct ?? 0}% · 60m Loss CD`
          : isD
            ? `Wallet D (v2 Champion · Live Tick): 10% Comp ($${w.positionMarginUsd}×${w.leverage}x · cap $250) · Uncapped + 20% Cap · Pre-TP1 THESIS_DEAD · Step-1 & Step-2 PL · BTC 1h ${card.lastBtc1hPct > 0 ? '+' : ''}${card.lastBtc1hPct ?? 0}% · 60m Loss CD`
            : isC1m
              ? `Wallet C-1m (v1 · Strict Closed 1m Candle): 1m OHLC Exits + 1m Taker-Vol CVD · 10% Comp ($${w.positionMarginUsd}×${w.leverage}x = $${w.notionalUsd} next · cap $250) · Short SL ≤ 8% · Profit Lock (+1×ATR)`
              : isC
                ? (cWlDisabled
                  ? `Wallet C (v1 · Live Tick · Watchlist Short disabled): 10% Equity Comp ($${w.positionMarginUsd}×${w.leverage}x = $${w.notionalUsd} next · cap $250) · Short SL ≤ 8% · Profit Lock (+1×ATR) · Breadth ${card.lastBreadthGreenPct ?? 50}% · 8h Funding (FUNDING_UNWIND)`
                  : `Wallet C (v1 · Live Tick Champion): 10% Equity Comp ($${w.positionMarginUsd}×${w.leverage}x = $${w.notionalUsd} next · cap $250) · Short SL ≤ 8% · Profit Lock (+1×ATR) · Breadth ${card.lastBreadthGreenPct ?? 50}% · 8h Funding Engines`)
                : isB
                  ? `Wallet B (Full Stack): Fixed STRONG_LONG (Spot<90 · Z≥1 · OI≥10% · Fund≤0.01%) · 1.8×ATR Long SL · Watchlist Sniper · thesis exits`
                  : `Wallet A (Control): $${w.startingBalance} start · $${w.positionMarginUsd} margin × ${w.leverage}x ($${w.notionalUsd}/trade)`;

  $('paperMeta').innerHTML = `${label} · Since ${started} <span id="liveTickBadge" class="live-pill ${wsConnected ? '' : 'offline'}"><span class="live-dot"></span>${wsConnected ? 'LIVE WS' : 'REST SYNC'} · ${formatMsTime(Date.now())}</span>`;

  const eqCls = w.equity > w.startingBalance ? 'pos' : w.equity < w.startingBalance ? 'neg' : '';
  const rCls = w.realizedPnlUsd > 0 ? 'pos' : w.realizedPnlUsd < 0 ? 'neg' : '';
  const uCls = w.unrealizedPnlUsd > 0 ? 'pos' : w.unrealizedPnlUsd < 0 ? 'neg' : '';
  const wrCls = card.winRatePct >= 55 ? 'pos' : card.closedCount ? 'warn' : '';

  const c3EqNow = latestPaperCardC1?.books?.C3?.equity ?? 10000;
  const t1EqNow = latestPaperCardT1?.wallet?.equity ?? 10000;
  const r1EqNow = latestPaperCardR1?.wallet?.equity ?? 10000;
  const t1RoiFrac = (t1EqNow - 10000) / 10000;
  const r1RoiFrac = (r1EqNow - 10000) / 10000;
  const c3RoiFrac = (c3EqNow - 10000) / 10000;
  const dualEqNow = 10000 * (1 + c3RoiFrac + 0.5 * t1RoiFrac);
  const triEqNow = 10000 * (1 + (2 / 3) * c3RoiFrac + (1 / 3) * t1RoiFrac + (1 / 3) * r1RoiFrac);
  const sixthKpi = isU1
    ? `<div class="kpi"><div class="label">Sleeve weights (≤1.0×)</div><div class="value">P1 ${Math.round((card.weights?.p1 || 0) * 100)}% · T1 ${Math.round((card.weights?.t1 || 0) * 100)}%</div><div class="sub-val">${card.cascadeBook || 'C3'} ${Math.round((card.weights?.c3 || 0) * 100)}% · Cash ${Math.round((card.weights?.cash || 0) * 100)}% · MaxDD ${card.maxDrawdownPct || 0}% · SwFee $${(card.totalSwitchFeesUsd || 0).toFixed(2)}</div></div>`
    : isP1
    ? `<div class="kpi"><div class="label">Sleeve stats &amp; coverage</div><div class="value">${card.tranchesActive}/${card.tranchesTotal || 7} tr · ${card.openLongs}L/${card.openShorts}S</div><div class="sub-val">Price ${fmtUsdSigned(card.realizedPriceUsd)} · Fund ${fmtUsdSigned(card.realizedFundingUsd)} · Fees $${card.totalFeesUsd.toFixed(2)} · Chop ${card.chopExitCount || 0} · SL ${card.shortSlCount || 0}</div></div>`
    : isR1
    ? `<div class="kpi"><div class="label">TRI (C3 + T1 + R1, ≤1×)</div><div class="value ${triEqNow > 10000 ? 'pos' : triEqNow < 10000 ? 'neg' : ''}">$${triEqNow.toFixed(2)}</div><div class="sub-val">${card.tranchesActive}/7 tr · Price ${fmtUsdSigned(card.realizedPriceUsd)} · Fund ${fmtUsdSigned(card.realizedFundingUsd)} (L ${fmtUsdSigned(card.longFundingUsd)} / S ${fmtUsdSigned(card.shortFundingUsd)}) · SL ${card.shortSlCount}</div></div>`
    : isT1
    ? `<div class="kpi"><div class="label">Dual-Sleeve (C3 + 0.5× T1)</div><div class="value ${dualEqNow > 10000 ? 'pos' : dualEqNow < 10000 ? 'neg' : ''}">$${dualEqNow.toFixed(2)}</div><div class="sub-val">${card.activeLongs}/10 long · Exp ${card.exposurePct}% · Idle ${card.idleCashPct}% · Fees $${card.totalFeesUsd.toFixed(2)}</div></div>`
    : isC1
    ? `<div class="kpi"><div class="label">Cascade Breadth / Sub-books</div><div class="value ${card.lastBreadth?.flushBreadthPct >= 15 ? 'pos' : ''}">${card.lastBreadth?.flushBreadthPct ?? 0}% / ${card.lastBreadth?.activeCount ?? 0}</div><div class="sub-val">C3 $${(card.books?.C3?.equity ?? 10000).toFixed(0)} · C0 $${(card.books?.C0?.equity ?? 10000).toFixed(0)} · C2 $${(card.books?.C2?.equity ?? 10000).toFixed(0)}</div></div>`
    : isS2
    ? `<div class="kpi"><div class="label">5m Funnel (Arm / Fade / Rej)</div><div class="value">${card.armedCount || 0} / ${card.ignoredFadeCount || 0} / ${card.ignoredRejectCount || 0}</div><div class="sub-val">${(card.watchlistEntries || []).length} currently armed · Liq ${card.liqCount || 0}</div></div>`
    : isS
      ? `<div class="kpi"><div class="label">Surge Subsets (75+ / F&lt;0)</div><div class="value">${card.subsets?.tier75?.trades || 0} / ${card.subsets?.fundNegUw20?.trades || 0}</div><div class="sub-val">Seen ${card.seenCandidates || 0} · Low-score skipped ${card.skippedLowScore || 0} · Liq ${card.liqCount || 0}</div></div>`
    : isM
      ? `<div class="kpi"><div class="label">Manual Execution</div><div class="value">${card.manualOpensCount || 0} Taken</div><div class="sub-val">${card.manualClosesCount || 0} manual · ${card.autoClosesCount || 0} auto SL/TP exits</div></div>`
    : isEManual
      ? `<div class="kpi"><div class="label">Auto-Trade Control</div><div class="value ${card.autoTradeEnabled ? 'pos' : 'warn'}">${card.autoTradeEnabled ? 'AUTO ON' : 'AUTO OFF'}</div><div class="sub-val">${card.manualOpensCount || 0} manual · ${card.manualClosesCount || 0} man-close · PL1 ${card.profitLocksCount || 0} · Liq ${card.liqCount || 0}</div></div>`
      : isE
        ? `<div class="kpi"><div class="label">5x Q1 Guards & Locks</div><div class="value warn">${card.profitLocksCount || 0} PL1 · ${card.step2LocksCount || 0} PL2</div><div class="sub-val">16.5% Cap ${card.catCapCount || 0} · Liq ${card.liqCount || 0} · BTC Veto ${card.btcVetoSkipsCount || 0} · LossCD ${card.lossCooldownSkipsCount || 0}</div></div>`
      : isD
        ? `<div class="kpi"><div class="label">v2 Guards & Locks</div><div class="value warn">${card.profitLocksCount || 0} PL1 · ${card.step2LocksCount || 0} PL2</div><div class="sub-val">BTC Veto ${card.btcVetoSkipsCount || 0} · LossCD ${card.lossCooldownSkipsCount || 0} · 20% Cap ${card.catCapCount || 0} · WL ${card.watchlistFiresCount || 0}</div></div>`
        : isC
          ? `<div class="kpi"><div class="label">Champion Engines</div><div class="value warn">${card.profitLocksCount || 0} PL · ${card.shortSlCapsCount || 0} Cap</div><div class="sub-val">${cWlDisabled ? `WL off (${card.watchlistFiresCount || 0} hist)` : `WL ${card.watchlistFiresCount || 0}`} · FU ${card.fundUnwindFiresCount || 0} · PF ${card.posPreFiresCount || 0} · Skips ${(card.breadthSkipsCount || 0) + (card.floorGuardSkipsCount || 0)}</div></div>`
          : isB
            ? `<div class="kpi"><div class="label">Watchlist / Thesis</div><div class="value warn">${card.watchlistCount || 0} / ${card.thesisExitsCount || 0}</div><div class="sub-val">${card.watchlistFiresCount || 0} sniper fires · 1.8×ATR Long SL</div></div>`
            : `<div class="kpi"><div class="label">Dodged Squeezes</div><div class="value warn">${card.vetoesLoggedCount || 0}</div><div class="sub-val">Hard Vetoes logged</div></div>`;

  $('paperKpis').innerHTML = `
    <div class="kpi"><div class="label">Wallet Equity</div><div id="kpi-equity" class="value ${eqCls}">$${w.equity.toFixed(2)}</div><div id="kpi-equity-sub" class="sub-val">${w.returnPct > 0 ? '+' : ''}${w.returnPct}% total</div></div>
    <div class="kpi"><div class="label">Available / Margin</div><div class="value">$${w.availableBalance.toFixed(0)}</div><div class="sub-val">$${w.marginInUse.toFixed(0)} in ${card.openCount} open${isComp ? ` · Next $${w.positionMarginUsd}` : ''}</div></div>
    <div class="kpi"><div class="label">Realized PnL</div><div class="value ${rCls}">${fmtUsdSigned(w.realizedPnlUsd)}</div><div class="sub-val">${card.closedCount} ${(isT1 || isU1) ? 'daily snaps' : isC1 ? 'episodes' : (isR1 || isP1) ? 'closed legs' : 'closed trades'}</div></div>
    <div class="kpi"><div class="label">Unrealized PnL</div><div id="kpi-upnl" class="value ${uCls}">${fmtUsdSigned(w.unrealizedPnlUsd)}</div><div class="sub-val">Live mark-to-market</div></div>
    <div class="kpi"><div class="label">Win Rate / PF</div><div class="value ${wrCls}">${card.winRatePct}%</div><div class="sub-val">PF: ${card.profitFactor}</div></div>
    ${sixthKpi}
  `;

  // Mean Reversion Watchlist Sniper Panel (visible on Wallet B, C, and D — Wallet E drops WATCHLIST_SHORT)
  const wlCard = $('watchlistCard');
  if (wlCard) {
    if (isB || isC || isD) {
      wlCard.classList.remove('hidden');
      const wlDesc = $('watchlistCardDesc');
      const defaultWlDesc = 'Arms on <strong>SQUEEZE TRAP</strong>, <strong>NEAR EXHAUSTION</strong>, or <strong>PARABOLIC Z</strong> (24h ≥ +20% &amp; Z ≥ 2.0σ). Fires <code>WATCHLIST_SHORT</code> only when all 5 gates turn green.';
      const fundArmed = isComp ? (card.fundArmedEntries || []) : [];
      if (cWlDisabled) {
        const inactiveCount = Number(card.inactiveWatchlistCount ?? (card.inactiveWatchlistEntries || []).length);
        const openWlCount = (card.openTrades || []).filter((t) => t.state === 'WATCHLIST_SHORT').length;
        $('watchlistCountBadge').textContent = `WL Off · ${fundArmed.length} Funding Armed`;
        $('watchlistFiresBadge').textContent = `WL Off (${card.watchlistFiresCount || 0} Hist) · FU ${card.fundUnwindFiresCount || 0} · PF ${card.posPreFiresCount || 0} Fired`;
        if (wlDesc) {
          const pendingNote = inactiveCount > 0
            ? ` ${inactiveCount} pre-existing pending candidate${inactiveCount === 1 ? '' : 's'} remain${inactiveCount === 1 ? 's' : ''} inert (not armed).`
            : '';
          const openNote = openWlCount > 0
            ? ` ${openWlCount} existing open <code>WATCHLIST_SHORT</code> trade${openWlCount === 1 ? '' : 's'} continue${openWlCount === 1 ? 's' : ''} normal exit management.`
            : '';
          wlDesc.innerHTML = `<strong>Watchlist Short disabled</strong> for live Wallet C — no new <code>WATCHLIST_SHORT</code> candidates arm or fire.${pendingNote}${openNote} Trade history and 8h funding indicators (<code>FUNDING_UNWIND</code> armed: ${fundArmed.length}) remain intact.`;
        }
        const fundMsg = fundArmed.length
          ? ` Funding armed: ${fundArmed.map((f) => escHtml(f.symbol)).join(', ')}.`
          : ' No funding unwinds currently armed.';
        const pendingRowNote = inactiveCount > 0
          ? ` ${inactiveCount} pre-existing pending candidate${inactiveCount === 1 ? '' : 's'} ${inactiveCount === 1 ? 'is' : 'are'} inert and will not fire.`
          : '';
        $('paperWatchlistBody').innerHTML = `<tr><td colspan="6" class="empty-cell">WATCHLIST_SHORT is disabled for live Wallet C — no pending candidates are armed.${pendingRowNote}${fundMsg} Existing trade history and open exits remain active.</td></tr>`;
      } else {
        if (wlDesc) wlDesc.innerHTML = defaultWlDesc;
        const wlEntries = card.watchlistEntries || [];
        $('watchlistCountBadge').textContent = isComp
          ? `${wlEntries.length} WL · ${fundArmed.length} Funding Armed`
          : `${wlEntries.length} Armed`;
        $('watchlistFiresBadge').textContent = isComp
          ? `WL ${card.watchlistFiresCount || 0} · FU ${card.fundUnwindFiresCount || 0} · PF ${card.posPreFiresCount || 0} Fired`
          : `${card.watchlistFiresCount || 0} Fired`;
        if (!wlEntries.length) {
          $('paperWatchlistBody').innerHTML = `<tr><td colspan="6" class="empty-cell">No coins currently armed — watching for SQUEEZE TRAP, NEAR EXHAUSTION, or +20% / Z≥2.0σ pumps.</td></tr>`;
        } else {
          $('paperWatchlistBody').innerHTML = wlEntries.map((wl) => {
            const g = wl.gates || {};
            const trigCls = wl.trigger === 'SQUEEZE_TRAP' ? 'badge-red' : wl.trigger === 'PARABOLIC_Z' ? 'badge-purple' : 'badge-amber';
            const chip = (ok, txt) => `<span class="gate-chip ${ok ? 'met' : ''}">${ok ? '✓' : '○'} ${txt}</span>`;
            return `
              <tr>
                <td>
                  <div class="sym">${wl.symbol}</div>
                  <span class="badge ${trigCls}">${wl.trigger.replace(/_/g, ' ')}</span>
                </td>
                <td>
                  <div>${fmtPrice(wl.peakPrice)} → <strong>${fmtPrice(wl.lastPrice)}</strong></div>
                  <div class="sub-val ${wl.pullbackPct >= 1.5 && wl.pullbackPct <= 6.0 ? 'pos' : ''}">-${Number(wl.pullbackPct || 0).toFixed(2)}% from peak · Z ${wl.lastZScore > 0 ? '+' : ''}${wl.lastZScore}σ</div>
                </td>
                <td>
                  <strong class="${wl.minsSincePeak >= 15 ? 'pos' : 'warn'}">${Number(wl.minsSincePeak || 0).toFixed(0)}m</strong><span class="sub-val"> / 15m</span>
                  <div class="sub-val">Now: ${(wl.lastState || '').replace(/_/g, ' ')}</div>
                </td>
                <td>
                  <div class="gate-chips">
                    ${chip(g.vetoClear, 'Veto Clear')}
                    ${chip(g.hold15m, '15m Hold')}
                    ${chip(g.pullback, 'Pullback')}
                    ${chip(g.cvd, `CVD ${wl.lastSpotCvd}`)}
                    ${chip(g.oiFade, `OI ${wl.lastOiChangePct > 0 ? '+' : ''}${wl.lastOiChangePct}%`)}
                  </div>
                </td>
                <td>
                  <div class="neg">SL ${fmtPrice(wl.estSl)}</div>
                  <div class="pos sub-val">TP1 ${fmtPrice(wl.lastVwap)}</div>
                </td>
                <td class="sub-val">${new Date(wl.armedAtMs).toLocaleTimeString()}</td>
              </tr>
            `;
          }).join('');
        }
      }
    } else {
      wlCard.classList.add('hidden');
    }
  }

  // Manual Bot Signals Panel (visible on Wallet M and Wallet E Manual)
  const manualCard = $('manualSignalsCard');
  if (manualCard) {
    if (isM || isEManual) {
      manualCard.classList.remove('hidden');
      renderManualSignalsTable();
    } else {
      manualCard.classList.add('hidden');
    }
  }

  // ML Brain Activity card (Wallet A Control & live Wallet C when ML is enabled)
  const mlCard = $('mlActivityCard');
  if (mlCard) {
    const showMlPanel = (activeWallet === 'A' || (activeWallet === 'C' && card.mlEnabled)) && (card.mlBrain || Array.isArray(card.mlDecisions));
    if (showMlPanel) {
      mlCard.classList.remove('hidden');
      const br = card.mlBrain;
      const decs = Array.isArray(card.mlDecisions) ? card.mlDecisions : [];
      const sumEl = $('mlActivitySummary');
      const badgeEl = $('mlActivityBadge');
      const logEl = $('mlActivityLog');
      if (sumEl) {
        sumEl.textContent = br?.ready
          ? `Learned from ${br.trainedOn} closed Wallet ${activeWallet} trades (${br.sampleWinRatePct}% won, avg ${br.sampleAvgPct >= 0 ? '+' : ''}${br.sampleAvgPct}%). Re-trains every time a trade closes. It does not pick entries yet — it watches open trades and can close them early if risk hits its limit.`
          : `Warming up (${br?.trainedOn || 0}/25 closed trades needed before the personal brain turns on). The stop-risk model is still watching every open trade.`;
      }
      if (badgeEl) {
        badgeEl.textContent = decs.length ? `${decs.length} cut${decs.length === 1 ? '' : 's'} logged` : '0 cuts so far';
        badgeEl.className = `badge ${decs.length ? 'badge-emerald' : 'badge-slate'}`;
      }
      if (logEl) {
        if (!decs.length) {
          logEl.innerHTML = `<div class="ml-activity-empty">No ML-triggered closes yet. Open trades are checked continuously — warnings show amber in the table below, and every trade the ML actually closes will be logged right here with the time, coin, price, and reason.</div>`;
        } else {
          const reasonHuman = (r) => ({
            ML_MON_V2_CUT: 'High stop-loss risk',
            ML_M5_FLIP_CUT: 'Funding or open-interest flipped against trade',
            ML_BRAIN_ABORT: 'Learned brain predicted loss',
            ML_STAGNANT_CUT: 'Stuck in the red with no bounce'
          }[r] || String(r || 'ML exit').replace(/_/g, ' '));
          logEl.innerHTML = `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Coin</th><th>Why it closed</th><th class="num">Price</th><th class="num">Result</th></tr></thead><tbody>${
            decs.map((d) => {
              const tIso = d.at || d.time || d.exitTime || '';
              const tTxt = tIso ? new Date(tIso).toLocaleString() : '—';
              const pnl = Number(d.netPnlPct ?? d.pnlPct ?? d.curRPct);
              const pnlTxt = Number.isFinite(pnl) ? `${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%` : '—';
              const pnlCls = Number.isFinite(pnl) ? (pnl >= 0 ? 'pos' : 'neg') : '';
              const px = Number(d.exitPrice ?? d.price);
              const detailNote = d.note || (d.exitReason ? d.reason : '') || '';
              return `<tr><td class="sub-val">${tTxt}</td><td><strong>${escHtml(d.symbol || '—')}</strong> <span class="sub-val">${escHtml(d.direction || '')}</span></td><td>${escHtml(reasonHuman(d.exitReason || d.reason))}<div class="sub-val">${escHtml(detailNote)}</div></td><td class="num">${px > 0 ? fmtPrice(px) : '—'}</td><td class="num ${pnlCls}">${pnlTxt}</td></tr>`;
            }).join('')
          }</tbody></table></div>`;
        }
      }
    } else {
      mlCard.classList.add('hidden');
    }
  }

  if ($('paperOpenSlHeader')) $('paperOpenSlHeader').textContent = isU1 ? 'SL / Role' : isT1 ? 'SMA(50)' : (isR1 || isP1) ? 'SL +60%' : 'Hard SL';
  // Open trades
  if (!card.openTrades?.length) {
    const emptyMsg = isU1
      ? 'Initializing unified sleeve weights across P1 Hybrid, T1 Trend, and C3 Cascade.'
      : isP1
      ? (card.lastError
        ? `Last Wallet P1 refresh error: ${card.lastError}. Retrying on the next 15m cycle.`
        : 'Waiting for first daily UTC tranche rotation across Top-75 liquid perps (S3 d-2..d-29 plus live Gate/OKX/Spot feeds).')
      : isR1
      ? 'Waiting for first daily UTC tranche rebalance across Top-50 liquid crypto perps (staggers 1 tranche per day over 7 days).'
      : isT1
      ? 'Waiting for first daily UTC close across Liquid-10 majors (BTC..LTC).'
      : isC1
      ? `No active cascade episode — watching ${card.lastBreadth?.activeCount ?? 0} active perps (${card.lastBreadth?.down15Count ?? 0} down ≤-15%, ${card.lastBreadth?.flushBreadthPct ?? 0}% breadth vs 15% trigger). Sub-books: C1 48h DROP50 ($${(card.books?.C1?.equity ?? 10000).toFixed(2)}) · C3 96h LIQ20 ($${(card.books?.C3?.equity ?? 10000).toFixed(2)}) · C0 PureHold 1× ($${(card.books?.C0?.equity ?? 10000).toFixed(2)}) · C2 1stGreen 1× ($${(card.books?.C2?.equity ?? 10000).toFixed(2)}).`
      : isK
      ? 'No open Wallet K trades — watching +10% gainers dropping ≥5% below 24h peak (15m hold, OB≥60, vol≥80, mom<95, fund -0.05% to 0%).'
      : isS2
      ? 'No open Wallet S2 trades — watching closed 5m ≥+5% bars for 10m/15m >+5% + neg funding + upper wick ≤20%.'
      : isS
      ? 'No open Wallet S trades — waiting for a closed ≥+8% 15m candle ($10M+ vol, SqueezeScore ≥70).'
      : isM
      ? 'No open Wallet M trades — click Take Trade above or Open in Wallet M from the Live Scanner Inspector.'
      : isEManual
        ? (card.autoTradeEnabled
          ? 'Auto-Trade is ON — waiting for Core-5 5x signals (or take one manually above). You can manually close any auto-opened trade here.'
          : 'Auto-Trade is OFF — auto trades will NOT open until you toggle Auto-Trade ON above, or click Take Trade on a live Core-5 signal.')
        : isE
          ? 'No open Wallet E (5x Q1) trades yet — waiting for Core-5 high-leverage signals.'
          : isD
            ? 'No open Wallet D (v2) trades yet — waiting for v2 Champion signals.'
          : isC
            ? 'No open Wallet C (v1) trades yet — waiting for Champion signals.'
            : isB
              ? 'No open Wallet B trades yet — waiting for high-conviction live signals.'
              : 'No open paper trades yet — waiting for high-conviction live signals.';
    $('paperOpenBody').innerHTML = `<tr><td colspan="6" class="empty-cell">${emptyMsg}</td></tr>`;
  } else {
    const vanillaMonBook = activeWallet === 'A' ? latestALabSnap?.vanillaMl?.books?.VANILLA_ML_MONITOR : null;
    const vanillaMonOpenByVid = new Map();
    const vanillaMonClosedByVid = new Map();
    if (vanillaMonBook) {
      for (const mt of vanillaMonBook.openTrades || []) vanillaMonOpenByVid.set(mt.vanillaId, mt);
      for (const mc of vanillaMonBook.recentClosed || []) vanillaMonClosedByVid.set(mc.vanillaId, mc);
    }
    $('paperOpenBody').innerHTML = card.openTrades
      .map((tr) => {
        const margin = tr.marginUsd ?? w.positionMarginUsd;
        const lev = tr.leverage ?? w.leverage;
        const curP = tr.lastPrice ?? tr.entryPrice;
        const calc = calcTradeUnrealized(tr, curP, margin, lev);
        const uPct = tr.unrealizedPnlPct ?? calc.pct;
        const uUsd = tr.unrealizedPnlUsd ?? calc.usd;
        const liveStateSub = (isB || isComp || isP1 || isR1) && tr.currentScannerState
          ? `<div class="sub-val">${isP1 || isR1 ? '' : 'Now: '}${tr.currentScannerState.replace(/_/g, ' ')}</div>`
          : '';
        let machineTelemetrySub = '';
        if (activeWallet === 'A' || (activeWallet === 'C' && card.mlEnabled)) {
          if (tr.ml) {
            const m = tr.ml;
            const st = m.status || 'HOLD';
            const stCls = (st === 'EXIT_CUT' || st === 'EXIT_ALERT' || st === 'RISK_HIGH') ? 'neg' : (st === 'WARN' ? '' : 'pos');
            const stStyle = st === 'WARN' ? ' style="color:#f59e0b"' : '';
            const stHuman = (st === 'EXIT_CUT' || st === 'EXIT_ALERT')
              ? 'Cutting trade'
              : st === 'WARN'
                ? 'Watching closely'
                : 'Holding';
            const parts = [stHuman];
            if (m.pSL != null) parts.push(`${Math.round(Number(m.pSL) * 100)}% stop risk`);
            if (m.predP != null) parts.push(`${Math.round(Number(m.predP) * 100)}% win odds`);
            const brainMeta = card.mlBrain?.ready
              ? `Brain learned from ${card.mlBrain.trainedOn} closed Wallet ${activeWallet} trades (${card.mlBrain.sampleWinRatePct}% won).`
              : `Brain warming up: ${card.mlBrain?.trainedOn || 0}/25 closed trades.`;
            const detailExtras = [
              m.predR != null ? `Expected move ${m.predR >= 0 ? '+' : ''}${Number(m.predR).toFixed(1)}%` : '',
              m.dOi4Pct != null && Number.isFinite(Number(m.dOi4Pct)) ? `4h open interest ${Number(m.dOi4Pct) >= 0 ? '+' : ''}${Number(m.dOi4Pct).toFixed(1)}%` : '',
              m.frBps != null && Number.isFinite(Number(m.frBps)) ? `Funding ${Number(m.frBps) >= 0 ? '+' : ''}${Number(m.frBps).toFixed(1)}bp` : ''
            ].filter(Boolean).join(', ');
            const tip = [
              `Active ML watcher (can close Wallet ${activeWallet} trades early if risk spikes).`,
              m.reason || '',
              detailExtras,
              brainMeta,
              `Best/worst so far: ${Number(m.mfePct || 0).toFixed(2)}% / ${Number(m.maePct || 0).toFixed(2)}%`,
              m.slCapped ? 'Stop loss capped at 15%' : `Stop distance ${Number(m.slDistPct || 0).toFixed(2)}%`,
              `Price feed: ${m.priceSource || 'live'}`
            ].filter(Boolean).join(' ');
            machineTelemetrySub = `<div class="sub-val ${stCls}"${stStyle} title="${tip.replace(/"/g, '&quot;')}">ML: ${parts.join(' · ')}</div>`;
          } else if (vanillaMonBook) {
            const mt = vanillaMonOpenByVid.get(tr.id);
            const mc = vanillaMonClosedByVid.get(tr.id);
            if (mt) {
              machineTelemetrySub = `<div class="sub-val pos">ML: ${String(mt.healthStatus || 'HOLD').replace(/_/g, ' ')}${mt.lastMonProb != null ? ` · ${Math.round(Number(mt.lastMonProb) * 100)}% stop risk` : ''}</div>`;
            } else if (mc) {
              machineTelemetrySub = `<div class="sub-val neg">ML #36 closed: ${mc.exitReason} @ ${fmtPrice(mc.exitPrice)}</div>`;
            }
          }
        }
        const slTag = tr.lock2Active ? ' (PL2)' : tr.lockActive ? ' (PL)' : tr.tp1Filled ? ' (BE)' : tr.trailed ? ' (TR)' : '';
        const originTag = isEManual ? ` · <strong>${tr.openedManually ? 'MANUAL' : 'AUTO'}</strong>` : '';
        const closeCell = (isM || isEManual)
          ? `<div>${new Date(tr.entryTime).toLocaleTimeString()}</div><button class="btn-manual-close" style="margin-top:4px" data-close-id="${tr.id}" data-close-sym="${tr.symbol}">Close Now</button>`
          : new Date(tr.entryTime).toLocaleTimeString();
        return `
        <tr class="trade-clickable" data-open-idx="${card.openTrades.indexOf(tr)}">
          <td><div class="sym">${tr.symbol}</div><div class="sub-val">${tr.exchange} · $${margin}×${lev}x${originTag}</div></td>
          <td><span class="badge ${tr.direction === 'SHORT' ? 'badge-rose' : 'badge-emerald'}">${tr.state.replace(/_/g, ' ')}</span>${liveStateSub}${machineTelemetrySub}</td>
          <td>${fmtPrice(tr.entryPrice)} → <strong id="live-price-${tr.symbol}">${fmtPrice(curP)}</strong><div id="live-pnl-${tr.symbol}" class="sub-val ${uUsd >= 0 ? 'pos' : 'neg'}">${fmtUsdSigned(uUsd)} (${uPct > 0 ? '+' : ''}${Number(uPct).toFixed(2)}%)</div></td>
          <td class="${tr.lockActive || tr.lock2Active ? 'pos' : 'neg'}">${tr.stopLoss > 0 ? `${fmtPrice(tr.stopLoss)}${slTag}` : '<span class="sub-val">—</span>'}</td>
          <td>${tr.tp1 > 0 || tr.tp2 > 0 ? `<span class="pos">${fmtPrice(tr.tp1)} / ${fmtPrice(tr.tp2)}</span>` : `<span class="sub-val">${isP1 || isR1 ? '7d rot' : '—'}</span>`}</td>
          <td class="sub-val">${closeCell}</td>
        </tr>
      `;
      }).join('');

    $('paperOpenBody').querySelectorAll('tr[data-open-idx]').forEach((row) => {
      row.addEventListener('click', (e) => {
        if (e.target.closest('button')) return;
        const tr = card.openTrades[Number(row.dataset.openIdx)];
        if (tr) openTradeChartModal(tr, true);
      });
    });

    if (isM || isEManual) {
      $('paperOpenBody').querySelectorAll('button[data-close-id]').forEach((btn) => {
        btn.addEventListener('click', (e) => {
          e.stopPropagation();
          const sym = btn.dataset.closeSym;
          if (isEManual) {
            const tr = (latestPaperCardEManual?.openTrades || []).find((x) => x.id === btn.dataset.closeId);
            closeWalletEManualTradeUi({ id: btn.dataset.closeId, symbol: sym, exitPrice: tr?.lastPrice }, btn);
          } else {
            const tr = (latestPaperCardM?.openTrades || []).find((x) => x.id === btn.dataset.closeId);
            closeManualTrade({ id: btn.dataset.closeId, symbol: sym, exitPrice: tr?.lastPrice }, btn);
          }
        });
      });
    }
  }

  // By State
  const states = Object.entries(card.byState || {});
  if (!states.length) {
    $('paperStateBody').innerHTML = `<tr><td colspan="4" class="empty-cell">Waiting for closed trades…</td></tr>`;
  } else {
    $('paperStateBody').innerHTML = states
      .map(([st, s]) => `
        <tr>
          <td><strong>${st.replace(/_/g, ' ')}</strong></td>
          <td>${s.trades} (${s.wins}W)</td>
          <td>${s.winRatePct}%</td>
          <td class="${(s.netPnlUsd ?? s.netPnlPct) >= 0 ? 'pos' : 'neg'}">${s.netPnlPct > 0 ? '+' : ''}${s.netPnlPct}%${s.netPnlUsd != null ? ` (${fmtUsdSigned(s.netPnlUsd)})` : ''}</td>
        </tr>
      `).join('');
  }

  // Recent Closed
  if (!card.recentClosedTrades?.length) {
    $('paperClosedBody').innerHTML = `<tr><td colspan="5" class="empty-cell">No closed paper trades yet.</td></tr>`;
  } else {
    $('paperClosedBody').innerHTML = card.recentClosedTrades
      .map((tr, idx) => `
        <tr class="trade-clickable" data-closed-idx="${idx}">
          <td><div class="sym">${tr.symbol}</div><div class="sub-val">${tr.exchange}${isComp && tr.marginUsd ? ` · $${tr.marginUsd}×${tr.leverage || 3}x` : ''}</div></td>
          <td>${tr.state.replace(/_/g, ' ')} (${tr.direction})</td>
          <td>${fmtPrice(tr.entryPrice)} → ${fmtPrice(tr.exitPrice)}</td>
          <td><span class="badge badge-slate">${tr.exitReason}</span></td>
          <td class="${tr.pnlUsd > 0 ? 'pos' : 'neg'}">${fmtUsdSigned(tr.pnlUsd)}<div class="sub-val">${tr.netPnlPct > 0 ? '+' : ''}${tr.netPnlPct}%</div></td>
        </tr>
      `).join('');

    $('paperClosedBody').querySelectorAll('tr[data-closed-idx]').forEach((row) => {
      row.addEventListener('click', () => {
        const tr = card.recentClosedTrades[Number(row.dataset.closedIdx)];
        if (tr) openTradeChartModal(tr, false);
      });
    });
  }

  // Recent Vetoes (always shown from Wallet A so squeeze vetoes stay visible)
  const vetoes = latestPaperCardA?.recentVetoes || [];
  if (!vetoes.length) {
    $('paperVetoesBody').innerHTML = `<tr><td colspan="5" class="empty-cell">No Squeeze Trap vetoes logged yet.</td></tr>`;
  } else {
    $('paperVetoesBody').innerHTML = vetoes
      .map((v) => `
        <tr>
          <td><div class="sym">${v.symbol}</div><div class="sub-val">${v.exchange}</div></td>
          <td>${fmtPrice(v.price)}</td>
          <td class="warn">${v.fundingRatePct}%</td>
          <td>${v.oiChangePct > 0 ? '+' : ''}${v.oiChangePct}%</td>
          <td class="sub-val">${new Date(v.at).toLocaleTimeString()}</td>
        </tr>
      `).join('');
  }
}

function normalizeWalletS(raw) {
  if (!raw) return null;
  const startBal = Number(raw.startBalance || 1000);
  const open = (raw.openTrades || []).map((t) => ({
    ...t,
    state: t.tier75 ? 'SURGE_15M_75' : 'SURGE_15M_70',
    entryTime: t.openedAt || new Date(t.openedAtMs || Date.now()).toISOString(),
    leverage: t.leverage || 3,
    unrealizedPnlUsd: t.unrealizedUsd ?? 0,
    unrealizedPnlPct: t.entryPrice > 0 ? (((t.lastPrice || t.entryPrice) - t.entryPrice) / t.entryPrice) * 100 : 0
  }));
  const closed = (raw.recentClosed || []).map((t) => ({
    ...t,
    state: t.tier75 ? 'SURGE_15M_75' : 'SURGE_15M_70',
    entryTime: t.openedAt || new Date(t.openedAtMs || Date.now()).toISOString(),
    exitTime: t.closedAt || new Date(t.closedAtMs || Date.now()).toISOString(),
    netPnlUsd: t.pnlUsd ?? 0,
    netPnlPct: t.pnlPct ?? 0,
    exitReason: t.exitReason || 'CLOSED'
  }));
  const marginInUse = open.reduce((sum, t) => sum + Number(t.marginUsd || 0), 0);
  return {
    startedAt: raw.startedAt,
    wallet: {
      startingBalance: startBal,
      equity: Number(raw.equity ?? startBal),
      availableBalance: Math.max(0, Number(raw.equity ?? startBal) - marginInUse),
      marginInUse,
      realizedPnlUsd: Number(raw.realizedUsd || 0),
      unrealizedPnlUsd: Number(raw.unrealizedUsd || 0),
      returnPct: Number(raw.roiPct || 0),
      positionMarginUsd: Math.round(startBal * 0.25),
      leverage: 3,
      notionalUsd: Math.round(startBal * 0.75)
    },
    openCount: raw.openCount ?? open.length,
    closedCount: raw.totalTrades ?? closed.length,
    winRatePct: raw.winRatePct ?? 0,
    profitFactor: raw.profitFactor ?? 0,
    seenCandidates: raw.seenCandidates || 0,
    skippedLowScore: raw.skippedLowScore || 0,
    liqCount: raw.liqCount || 0,
    subsets: raw.subsets || {},
    openTrades: open,
    closedTrades: closed
  };
}

function normalizeWalletS2(raw) {
  if (!raw) return null;
  const startBal = Number(raw.startBalance || 1000);
  const open = (raw.openTrades || []).map((t) => ({
    ...t,
    state: t.state || `SQUEEZE_5M_${t.windowMin || 10}M`,
    entryTime: t.openedAt || new Date(t.openedAtMs || Date.now()).toISOString(),
    leverage: t.leverage || 3,
    unrealizedPnlUsd: t.unrealizedUsd ?? 0,
    unrealizedPnlPct: t.entryPrice > 0 ? (((t.lastPrice || t.entryPrice) - t.entryPrice) / t.entryPrice) * 100 : 0
  }));
  const closed = (raw.recentClosed || []).map((t) => ({
    ...t,
    state: t.state || `SQUEEZE_5M_${t.windowMin || 10}M`,
    entryTime: t.openedAt || new Date(t.openedAtMs || Date.now()).toISOString(),
    exitTime: t.closedAt || new Date(t.closedAtMs || Date.now()).toISOString(),
    netPnlUsd: t.pnlUsd ?? 0,
    netPnlPct: t.pnlPct ?? 0,
    exitReason: t.exitReason || 'CLOSED'
  }));
  const marginInUse = open.reduce((sum, t) => sum + Number(t.marginUsd || 0), 0);
  return {
    startedAt: raw.startedAt,
    wallet: {
      startingBalance: startBal,
      equity: Number(raw.equity ?? startBal),
      availableBalance: Math.max(0, Number(raw.equity ?? startBal) - marginInUse),
      marginInUse,
      realizedPnlUsd: Number(raw.realizedUsd || 0),
      unrealizedPnlUsd: Number(raw.unrealizedUsd || 0),
      returnPct: Number(raw.roiPct || 0),
      positionMarginUsd: Math.round(startBal * 0.25),
      leverage: 3,
      notionalUsd: Math.round(startBal * 0.75)
    },
    openCount: raw.openCount ?? open.length,
    closedCount: raw.totalTrades ?? closed.length,
    winRatePct: raw.winRatePct ?? 0,
    profitFactor: raw.profitFactor ?? 0,
    armedCount: raw.armedCount || 0,
    ignoredFadeCount: raw.ignoredFadeCount || 0,
    ignoredRejectCount: raw.ignoredRejectCount || 0,
    liqCount: raw.liqCount || 0,
    watchlistEntries: raw.watchlistEntries || [],
    openTrades: open,
    closedTrades: closed
  };
}

function normalizeWalletK(raw) {
  if (!raw) return null;
  const startBal = Number(raw.startBalance || 1000);
  const open = (raw.openTrades || []).map((t) => ({
    ...t,
    state: t.state || `SHORT_${t.matchTag || t.profile || 'OB'}`,
    entryTime: t.openedAt || new Date(t.openedAtMs || Date.now()).toISOString(),
    leverage: t.leverage || 3,
    unrealizedPnlUsd: t.unrealizedUsd ?? 0,
    unrealizedPnlPct: t.entryPrice > 0 ? ((t.entryPrice - (t.lastPrice || t.entryPrice)) / t.entryPrice) * 100 : 0
  }));
  const closed = (raw.recentClosed || []).map((t) => ({
    ...t,
    state: t.state || `SHORT_${t.matchTag || t.profile || 'OB'}`,
    entryTime: t.openedAt || new Date(t.openedAtMs || Date.now()).toISOString(),
    exitTime: t.closedAt || new Date(t.closedAtMs || Date.now()).toISOString(),
    netPnlUsd: t.pnlUsd ?? 0,
    netPnlPct: t.pnlPct ?? 0,
    exitReason: t.exitReason || 'CLOSED'
  }));
  const marginInUse = open.reduce((sum, t) => sum + Number(t.marginUsd || 0), 0);
  return {
    startedAt: raw.startedAt,
    wallet: {
      startingBalance: startBal,
      equity: Number(raw.equity ?? startBal),
      availableBalance: Math.max(0, Number(raw.equity ?? startBal) - marginInUse),
      marginInUse,
      realizedPnlUsd: Number(raw.realizedUsd || 0),
      unrealizedPnlUsd: Number(raw.unrealizedUsd || 0),
      returnPct: Number(raw.roiPct || 0),
      positionMarginUsd: Math.round(startBal * 0.33),
      leverage: 3,
      notionalUsd: Math.round(startBal * 0.99)
    },
    openCount: raw.openCount ?? open.length,
    closedCount: raw.totalTrades ?? closed.length,
    winRatePct: raw.winRatePct ?? 0,
    profitFactor: raw.profitFactor ?? 0,
    armedCount: raw.armedCount || 0,
    expiredCount: raw.expiredCount || 0,
    origCount: raw.origCount || 0,
    sniperCount: raw.sniperCount || 0,
    bothCount: raw.bothCount || 0,
    liqCount: raw.liqCount || 0,
    watchlistEntries: raw.watchlistEntries || [],
    openTrades: open,
    closedTrades: closed
  };
}

function normalizeWalletC1(raw) {
  if (!raw) return null;
  const startBal = Number(raw.startBalance || 10000);
  const bC1 = raw.books?.C1 || {};
  const openTrades = [];
  for (const key of ['C1', 'C3', 'C0', 'C2']) {
    const b = raw.books?.[key];
    if (b?.activeEpisode) {
      openTrades.push({
        id: b.activeEpisode.id,
        symbol: `${key} (${b.label})`,
        exchange: `${b.activeEpisode.legCount} legs · ${(b.activeEpisode.source || 'binance').toUpperCase()}`,
        state: 'SYSTEMIC_CASCADE',
        direction: 'LONG',
        entryPrice: b.activeEpisode.allocatedUsd,
        lastPrice: b.activeEpisode.allocatedUsd + (b.unrealizedUsd || 0),
        stopLoss: 0,
        tp1: 0,
        tp2: 0,
        marginUsd: b.activeEpisode.allocatedUsd,
        leverage: key === 'C1' || key === 'C3' ? 0.5 : 1,
        entryTime: b.activeEpisode.startedAt,
        unrealizedPnlUsd: b.unrealizedUsd || 0,
        unrealizedPnlPct: b.activeEpisode.allocatedUsd > 0 ? ((b.unrealizedUsd || 0) / b.activeEpisode.allocatedUsd) * 100 : 0
      });
    }
  }
  const closedTrades = (bC1.closedEpisodes || []).map((ep) => ({
    id: ep.id,
    symbol: `CASCADE (${ep.legCount} legs)`,
    exchange: `${ep.breadthPct}% · ${(ep.source || 'binance').toUpperCase()}`,
    state: 'SYS_FLUSH_LONG',
    direction: 'LONG',
    entryPrice: ep.endEquity - ep.pnlTakerUsd,
    exitPrice: ep.endEquity,
    entryTime: ep.startedAt,
    exitTime: ep.closedAt,
    netPnlUsd: ep.pnlTakerUsd,
    netPnlPct: ep.eqRetPct,
    exitReason: `${ep.holdHours || 48}h · MAE ${ep.medMaePct}%/${ep.maxMaePct}%`
  }));
  const allocated = bC1.activeEpisode?.allocatedUsd || 0;
  return {
    startedAt: raw.startedAt,
    lastBreadth: raw.lastBreadth,
    books: raw.books,
    wallet: {
      startingBalance: startBal,
      equity: Number(bC1.equity ?? startBal),
      availableBalance: Math.max(0, Number(bC1.equity ?? startBal) - allocated),
      marginInUse: allocated,
      realizedPnlUsd: Number(bC1.realizedUsd || 0),
      unrealizedPnlUsd: Number(bC1.unrealizedUsd || 0),
      returnPct: Number(bC1.roiPct || 0),
      positionMarginUsd: Math.round((bC1.equity ?? startBal) * 0.025),
      leverage: 1,
      notionalUsd: Math.round((bC1.equity ?? startBal) * 0.50)
    },
    openCount: (bC1.openLegs || 0) + (bC1.pendingLegs || 0),
    closedCount: bC1.episodeCount || 0,
    winRatePct: bC1.winRatePct || 0,
    profitFactor: bC1.profitFactor || 0,
    openTrades,
    closedTrades
  };
}

function normalizeWalletT1(raw) {
  if (!raw) return null;
  const startBal = Number(raw.startBalance || 10000);
  const eq = Number(raw.equity ?? startBal);
  const allocTotal = (raw.positions || []).reduce((s, p) => s + Number(p.allocatedUsd || 0), 0);
  const openTrades = (raw.positions || []).map((p) => ({
    id: `T1-${p.symbol}`,
    symbol: p.symbol,
    exchange: `${(p.source || 'mexc').toUpperCase()} · ${p.portfolioWeightPct}%`,
    state: p.signalLong ? 'TREND_LONG' : 'CASH',
    direction: p.signalLong ? 'LONG' : 'WAIT',
    entryPrice: p.lastClose || 0,
    lastPrice: p.livePrice || p.lastClose || 0,
    stopLoss: p.sma50 || 0,
    tp1: 0,
    tp2: 0,
    marginUsd: p.allocatedUsd || 0,
    leverage: 1,
    entryTime: p.updatedAt || raw.lastRefreshAt,
    unrealizedPnlUsd: p.unrealizedUsd || 0,
    unrealizedPnlPct: p.unrealizedPct || 0
  }));
  const closedTrades = (raw.dailyLog || []).map((d) => ({
    id: `T1-D-${d.day}`,
    symbol: `LIQ10 (${d.exposurePct}% exp)`,
    exchange: d.rebalanced ? 'REBAL' : 'HOLD',
    state: 'DAILY_CLOSE',
    direction: 'LONG',
    entryPrice: d.equity - d.dayPnlUsd,
    exitPrice: d.equity,
    entryTime: `${d.day}T00:00:00Z`,
    exitTime: `${d.day}T23:59:59Z`,
    netPnlUsd: d.dayPnlUsd,
    netPnlPct: d.equity - d.dayPnlUsd > 0 ? (d.dayPnlUsd / (d.equity - d.dayPnlUsd)) * 100 : 0,
    exitReason: `fee $${d.dayFeeUsd}`
  }));
  return {
    startedAt: raw.startedAt,
    activeLongs: raw.activeLongs || 0,
    exposurePct: raw.exposurePct || 0,
    idleCashPct: raw.idleCashPct ?? 100,
    totalFeesUsd: raw.totalFeesUsd || 0,
    wallet: {
      startingBalance: startBal,
      equity: eq,
      availableBalance: Math.max(0, eq - allocTotal),
      marginInUse: allocTotal,
      realizedPnlUsd: Number(raw.realizedUsd || 0),
      unrealizedPnlUsd: Number(raw.unrealizedUsd || 0),
      returnPct: Number(raw.roiPct || 0),
      positionMarginUsd: Math.round(eq * 0.1),
      leverage: 1,
      notionalUsd: Math.round(eq * (raw.exposurePct || 0) / 100)
    },
    openCount: raw.activeLongs || 0,
    closedCount: (raw.dailyLog || []).length,
    winRatePct: (raw.dailyLog || []).length
      ? Number((((raw.dailyLog || []).filter((x) => x.dayPnlUsd > 0).length / raw.dailyLog.length) * 100).toFixed(1))
      : 0,
    profitFactor: 0,
    openTrades,
    closedTrades
  };
}

function normalizeWalletR1(raw) {
  if (!raw) return null;
  const eq = Number(raw.equity ?? 10000);
  const startBal = Number(raw.startBalance ?? 10000);
  const openLegs = raw.openLegs || [];
  const allocTotal = openLegs.reduce((a, l) => a + Number(l.notionalUsd || 0), 0);
  const openTrades = openLegs.map((l) => ({
    id: l.id,
    symbol: `${l.symbol} (T${l.trancheId})`,
    exchange: (l.source || 'MEXC').toUpperCase(),
    state: `RM ${l.resMomPct > 0 ? '+' : ''}${l.resMomPct}% · β${l.beta}`,
    direction: l.direction,
    entryPrice: l.entryPrice,
    lastPrice: l.lastPrice,
    stopLoss: l.stopPrice || 0,
    tp1: 0,
    tp2: 0,
    marginUsd: l.notionalUsd,
    leverage: 1,
    entryTime: l.openedAt,
    unrealizedPnlUsd: l.unrealizedUsd,
    unrealizedPnlPct: l.unrealizedPct,
    currentScannerState: `fund ${l.fundEarnedUsd >= 0 ? '+' : ''}$${Number(l.fundEarnedUsd || 0).toFixed(2)} (${l.lastFundRatePct}%)`
  }));
  const closedTrades = (raw.closedLog || []).map((c) => ({
    id: c.id,
    symbol: `${c.symbol} (T${c.trancheId})`,
    exchange: (c.source || 'MEXC').toUpperCase(),
    state: c.exitReason,
    direction: c.side,
    entryPrice: c.entryPrice,
    exitPrice: c.exitPrice,
    entryTime: c.entryTime,
    exitTime: c.exitTime,
    netPnlUsd: c.netPnlUsd,
    netPnlPct: c.netPnlPct,
    exitReason: `${c.exitReason} (P:${c.pricePnlUsd >= 0 ? '+' : ''}${c.pricePnlUsd} F:${c.fundingPnlUsd >= 0 ? '+' : ''}${c.fundingPnlUsd})`
  }));
  return {
    startedAt: raw.startedAt,
    tranchesActive: raw.tranchesActive || 0,
    openLongs: raw.openLongs || 0,
    openShorts: raw.openShorts || 0,
    shortSlCount: raw.shortSlCount || 0,
    realizedPriceUsd: Number(raw.realizedPriceUsd || 0),
    realizedFundingUsd: Number(raw.realizedFundingUsd || 0),
    longFundingUsd: Number(raw.longFundingUsd || 0),
    shortFundingUsd: Number(raw.shortFundingUsd || 0),
    totalFeesUsd: Number(raw.totalFeesUsd || 0),
    wallet: {
      startingBalance: startBal,
      equity: eq,
      availableBalance: Math.max(0, eq - allocTotal),
      marginInUse: allocTotal,
      realizedPnlUsd: Number(((raw.realizedPriceUsd || 0) + (raw.realizedFundingUsd || 0)).toFixed(2)),
      unrealizedPnlUsd: Number(raw.unrealizedPriceUsd || 0),
      returnPct: Number(raw.roiPct || 0),
      positionMarginUsd: Math.round(eq / 70),
      leverage: 1,
      notionalUsd: Math.round(allocTotal)
    },
    openCount: openLegs.length,
    closedCount: raw.closedCount || 0,
    winRatePct: raw.winRatePct || 0,
    profitFactor: raw.profitFactor || 0,
    openTrades,
    closedTrades
  };
}

const P1_SLEEVE_LABELS = {
  P1_SMART_S3: ['S3 anchor', 'S3'],
  P1_HYB_GATESPOT: ['Hybrid Gate+Spot', 'Hybrid'],
  P1_LIVE_NONBIN: ['Live non-Binance', 'Live'],
  P1_CROWD_BLEND: ['Crowd blend', 'Crowd'],
  P1_HYB_NOBH: ['Hybrid no-BH', 'Hyb-noBH'],
  P1_FAST_Q10_3T: ['Fast 3T q10', '3T-q10'],
  P1_CLV_BLEND: ['CLV 85/15 7T', 'CLV-7T'],
  P1_FAST_Q10_3T_CLV: ['Fast 3T CLV', '3T-CLV'],
  P1_CLV_7T_V2: ['CLV 7T V2G', 'CLV-7v2'],
  P1_FAST_3T_V2: ['Fast 3T V2G', '3T-v2'],
  P1_CLV_7T_V3: ['CLV 7T V3 (S7)', 'CLV-7v3'],
  P1_FAST_3T_V3: ['Fast 3T V3 (S7)', '3T-v3'],
  P1_CLV_7T_V4: ['CLV 7T V4 (S7+TP35)', 'CLV-7v4'],
  P1_FAST_3T_V4: ['Fast 3T V4 (S7+TP35)', '3T-v4'],
  P1_CLV_7T_V5: ['CLV 7T V5 (dimless)', 'CLV-7v5'],
  P1_FAST_3T_V5: ['Fast 3T V5 (dimless)', '3T-v5']
};

function normalizeWalletP1(raw, sleeveId = activeP1Sleeve) {
  if (!raw) return null;
  const chosenId = raw.sleeves?.[sleeveId] ? sleeveId : (raw.primarySleeve || 'P1_HYB_GATESPOT');
  const sl = raw.sleeves?.[chosenId] || raw;
  const [sleeveLabel, shortLabel] = P1_SLEEVE_LABELS[chosenId] || [chosenId, chosenId];
  const eq = Number(sl.equity ?? 10000);
  const startBal = Number(sl.startBalance ?? 10000);
  const openLegs = sl.openLegs || [];
  const allocTotal = openLegs.reduce((a, l) => a + Number(l.notionalUsd || 0), 0);
  const openTrades = openLegs.map((l) => ({
    id: l.id,
    symbol: `${l.symbol} (T${l.trancheId})`,
    exchange: (l.source || 'AUTO').toUpperCase(),
    state: l.isBetaHedge ? `BTC_HEDGE_RV${Number(l.rv20Pct).toFixed(1)}%` : `PCVD_${Number(l.pcvdRank).toFixed(2)}_RV${Number(l.rv20Pct).toFixed(1)}%`,
    direction: l.direction,
    entryPrice: l.entryPrice,
    lastPrice: l.lastPrice,
    stopLoss: l.stopPrice > 0 ? l.stopPrice : null,
    tp1: 0,
    tp2: 0,
    marginUsd: l.notionalUsd,
    leverage: 1,
    entryTime: l.openedAt,
    unrealizedPnlUsd: l.unrealizedUsd,
    unrealizedPnlPct: l.unrealizedPct,
    currentScannerState: `${l.lsrAccount ? `LSR ${Number(l.lsrAccount).toFixed(2)} · ` : ''}fund ${l.fundEarnedUsd >= 0 ? '+' : ''}$${Number(l.fundEarnedUsd || 0).toFixed(2)} (${l.lastFundRatePct ?? 0}%)${l.exec?.ok ? ` · ${l.exec.liquidityGrade} ${l.exec.spreadBps}bp${l.exec.maxSafeOrder20bpUsd ? ` · cap $${Math.round(l.exec.maxSafeOrder20bpUsd / 1000)}k` : ''}` : ''}`
  }));
  const closedTrades = (sl.closedLog || []).map((c) => ({
    id: c.id,
    symbol: `${c.symbol} (T${c.trancheId})`,
    exchange: (c.source || 'AUTO').toUpperCase(),
    state: c.exitReason,
    direction: c.side,
    entryPrice: c.entryPrice,
    exitPrice: c.exitPrice,
    entryTime: c.entryTime,
    exitTime: c.exitTime,
    pnlUsd: c.netPnlUsd,
    netPnlUsd: c.netPnlUsd,
    netPnlPct: c.netPnlPct,
    exitReason: `${c.exitReason} (P:${c.pricePnlUsd >= 0 ? '+' : ''}${c.pricePnlUsd} F:${c.fundingPnlUsd >= 0 ? '+' : ''}${c.fundingPnlUsd})`
  }));
  return {
    startedAt: raw.startedAt,
    sleeveId: chosenId,
    sleeveLabel,
    shortLabel,
    lastError: raw.lastError || null,
    lastCoverage: raw.lastCoverage || {},
    lastPoolCount: raw.lastPoolCount || 0,
    tranchesActive: sl.tranchesActive || 0,
    tranchesTotal: sl.tranchesTotal || 7,
    openLongs: sl.openLongs || 0,
    openShorts: sl.openShorts || 0,
    shortSlCount: sl.shortSlCount || 0,
    chopExitCount: sl.chopExitCount || 0,
    lastBtcVolScale: sl.lastBtcVolScale ?? 1,
    lastNetBeta: sl.lastNetBeta ?? 0,
    realizedPriceUsd: Number(sl.realizedPriceUsd || 0),
    realizedFundingUsd: Number(sl.realizedFundingUsd || 0),
    longFundingUsd: Number(sl.longFundingUsd || 0),
    shortFundingUsd: Number(sl.shortFundingUsd || 0),
    totalFeesUsd: Number(sl.totalFeesUsd || 0),
    wallet: {
      startingBalance: startBal,
      equity: eq,
      availableBalance: Math.max(0, eq - allocTotal),
      marginInUse: allocTotal,
      realizedPnlUsd: Number(((sl.realizedPriceUsd || 0) + (sl.realizedFundingUsd || 0)).toFixed(2)),
      unrealizedPnlUsd: Number(sl.unrealizedPriceUsd || 0),
      returnPct: Number(sl.roiPct || 0),
      positionMarginUsd: Math.round(eq / 70),
      leverage: 1,
      notionalUsd: Math.round(allocTotal)
    },
    openCount: openLegs.length,
    closedCount: sl.closedCount || 0,
    winRatePct: sl.winRatePct || 0,
    profitFactor: sl.profitFactor || 0,
    openTrades,
    closedTrades,
    recentClosedTrades: closedTrades
  };
}

function normalizeWalletU1(raw, bookId = activeU1Book) {
  if (!raw) return null;
  const chosenId = raw.books?.[bookId] ? bookId : (raw.primaryBook || 'U1_SUPER_X2');
  const bk = raw.books?.[chosenId] || raw;
  const eq = Number(bk.equity ?? 10000);
  const startBal = Number(bk.startBalance ?? 10000);
  const w = bk.weights || { p1: 1, t1: 0, c3: 0, cash: 0 };
  const sEq = bk.lastSleeveEq || {};
  const p1SleeveIds = Array.isArray(bk.p1Sleeves) && bk.p1Sleeves.length
    ? bk.p1Sleeves
    : (chosenId === 'U1_BAL_LEGACY'
      ? ['P1_HYB_GATESPOT']
      : chosenId === 'U1_SUPER_D'
        ? ['P1_HYB_NOBH', 'P1_FAST_Q10_3T']
        : ['P1_CLV_BLEND', 'P1_FAST_Q10_3T_CLV']);

  const flowName = chosenId === 'U1_BAL_LEGACY'
    ? 'Flow longs & shorts (v6)'
    : chosenId === 'U1_SUPER_D'
      ? 'Flow longs & shorts (CVD)'
      : 'Flow longs & shorts (CLV)';
  const casName = bk.cascadeBook === 'C1' ? 'Crash rebound buyer (48h)' : 'Crash rebound buyer (96h)';

  // Aggregate actual live coin positions held inside the backing P1 sleeve(s)
  const coinMap = new Map();
  const rawSleeves = latestPaperCardP1Raw?.sleeves || {};
  const share = p1SleeveIds.length ? (w.p1 || 0) / p1SleeveIds.length : 0;
  for (const sid of p1SleeveIds) {
    const sl = rawSleeves[sid];
    if (!sl || !Array.isArray(sl.openLegs) || share <= 0) continue;
    const scale = share * (eq / Math.max(1, Number(sl.equity || 10000)));
    const tag = sid.includes('3T') ? '3d' : '7d';
    for (const l of sl.openLegs) {
      const not = Number(l.notionalUsd || 0) * scale;
      if (not < 0.5) continue;
      const key = `${l.symbol}:${l.direction}`;
      const cur = coinMap.get(key) || {
        symbol: l.symbol,
        direction: l.direction,
        source: l.source || 'multi',
        notional: 0,
        entryNot: 0,
        lastPrice: Number(l.lastPrice || l.entryPrice || 0),
        stopLoss: l.stopPrice > 0 ? Number(l.stopPrice) : null,
        uPnlUsd: 0,
        openedAt: l.openedAt || bk.startedAt || raw.startedAt,
        tags: new Set()
      };
      cur.notional += not;
      cur.entryNot += Number(l.entryPrice || 0) * not;
      cur.uPnlUsd += Number(l.unrealizedUsd || 0) * scale;
      if (l.lastPrice > 0) cur.lastPrice = Number(l.lastPrice);
      if (l.stopPrice > 0) cur.stopLoss = Number(l.stopPrice);
      cur.tags.add(tag);
      coinMap.set(key, cur);
    }
  }
  const coinRows = [...coinMap.values()]
    .sort((a, b) => b.notional - a.notional)
    .map((c) => {
      const entryPrice = c.notional > 0 ? c.entryNot / c.notional : c.lastPrice;
      const uPct = c.notional > 0 ? (c.uPnlUsd / c.notional) * 100 : 0;
      const tagStr = [...c.tags].sort().reverse().join('+');
      return {
        id: `${chosenId}-${c.symbol}-${c.direction}`,
        symbol: c.symbol,
        exchange: String(c.source || 'MULTI').toUpperCase(),
        state: `FLOW ${tagStr} (${c.direction})`,
        direction: c.direction,
        entryPrice: Number(entryPrice.toPrecision(6)),
        lastPrice: Number(c.lastPrice.toPrecision(6)),
        stopLoss: c.stopLoss,
        tp1: 0,
        tp2: 0,
        marginUsd: Number(c.notional.toFixed(2)),
        leverage: 1,
        entryTime: c.openedAt,
        unrealizedPnlUsd: Number(c.uPnlUsd.toFixed(2)),
        unrealizedPnlPct: Number(uPct.toFixed(2))
      };
    });

  const sleeveRows = [
    { id: `${chosenId}-P1`, symbol: flowName, exchange: `SLEEVE · ${coinRows.length} live coins`, state: `WT ${Math.round((w.p1 || 0) * 100)}%`, direction: 'LONG', entryPrice: 10000, lastPrice: sEq.p1 ?? 10000, stopLoss: null, tp1: 0, tp2: 0, marginUsd: Math.round(eq * (w.p1 || 0)), leverage: 1, entryTime: bk.startedAt || raw.startedAt, unrealizedPnlUsd: Number((((sEq.p1 ?? 10000) - 10000) * (w.p1 || 0)).toFixed(2)), unrealizedPnlPct: Number((((sEq.p1 ?? 10000) - 10000) / 100).toFixed(2)) },
    { id: `${chosenId}-T1`, symbol: 'Major coin trend (SMA50)', exchange: 'SLEEVE · 10 majors', state: `WT ${Math.round((w.t1 || 0) * 100)}%`, direction: 'LONG', entryPrice: 10000, lastPrice: sEq.t1 ?? 10000, stopLoss: null, tp1: 0, tp2: 0, marginUsd: Math.round(eq * (w.t1 || 0)), leverage: 1, entryTime: bk.startedAt || raw.startedAt, unrealizedPnlUsd: Number((((sEq.t1 ?? 10000) - 10000) * (w.t1 || 0)).toFixed(2)), unrealizedPnlPct: Number((((sEq.t1 ?? 10000) - 10000) / 100).toFixed(2)) },
    { id: `${chosenId}-C3`, symbol: casName, exchange: 'SLEEVE · ≥15% crash', state: `WT ${Math.round((w.c3 || 0) * 100)}%`, direction: 'LONG', entryPrice: 10000, lastPrice: sEq.c3 ?? 10000, stopLoss: null, tp1: 0, tp2: 0, marginUsd: Math.round(eq * (w.c3 || 0)), leverage: 1, entryTime: bk.startedAt || raw.startedAt, unrealizedPnlUsd: Number((((sEq.c3 ?? 10000) - 10000) * (w.c3 || 0)).toFixed(2)), unrealizedPnlPct: Number((((sEq.c3 ?? 10000) - 10000) / 100).toFixed(2)) }
  ];
  const openTrades = [...sleeveRows, ...coinRows];
  const closedTrades = (bk.dailyLog || []).map((d) => ({
    id: `${chosenId}-D-${d.day}`,
    symbol: `${bk.shortLabel || 'U1'} · ${d.day}`,
    exchange: `Flow ${Math.round((d.weights?.p1 || 0) * 100)}% · Trend ${Math.round((d.weights?.t1 || 0) * 100)}% · Crash ${Math.round((d.weights?.c3 || 0) * 100)}%`,
    state: 'DAILY_SNAP',
    direction: 'PORT',
    entryPrice: Number((d.equity / (1 + (d.deltaPct || 0) / 100)).toFixed(2)),
    exitPrice: d.equity,
    entryTime: `${d.day}T00:00:00Z`,
    exitTime: `${d.day}T23:59:59Z`,
    pnlUsd: Number((d.equity - (d.equity / (1 + (d.deltaPct || 0) / 100))).toFixed(2)),
    netPnlUsd: Number((d.equity - (d.equity / (1 + (d.deltaPct || 0) / 100))).toFixed(2)),
    netPnlPct: d.deltaPct || 0,
    exitReason: `swFee $${(d.swFeeUsd || 0).toFixed(2)}`
  }));
  return {
    bookId: chosenId,
    bookLabel: bk.label || chosenId,
    shortLabel: bk.shortLabel || chosenId,
    p1Label: bk.p1Label || '',
    cascadeBook: bk.cascadeBook || 'C3',
    c3ReserveMax: bk.c3ReserveMax ?? 0.2,
    t1CapMax: bk.t1CapMax ?? 0.2,
    startedAt: bk.startedAt || raw.startedAt,
    weights: w,
    health: bk.health || null,
    maxDrawdownPct: bk.maxDrawdownPct || 0,
    totalSwitchFeesUsd: bk.totalSwitchFeesUsd || 0,
    wallet: {
      startingBalance: startBal,
      equity: eq,
      availableBalance: Math.round(eq * (w.cash || 0)),
      marginInUse: Math.round(eq * (1 - (w.cash || 0))),
      realizedPnlUsd: Number(bk.realizedUsd || 0),
      unrealizedPnlUsd: Number(coinRows.reduce((s, r) => s + r.unrealizedPnlUsd, 0).toFixed(2)),
      returnPct: Number(bk.roiPct || 0),
      positionMarginUsd: eq,
      leverage: 1,
      notionalUsd: Math.round(coinRows.reduce((s, r) => s + r.marginUsd, 0))
    },
    openCount: coinRows.length || 3,
    closedCount: bk.daysTracked || 0,
    winRatePct: bk.winRatePct || 0,
    profitFactor: 0,
    openTrades,
    closedTrades,
    recentClosedTrades: closedTrades
  };
}

async function fetchPaperScorecard() {
  if (paperInFlight) return;
  paperInFlight = true;
  try {
    const [resA, resALab, resB, resC, resC1m, resD, resD1m, resE, resE1m, resEMan, resM, resS, resS2, resK, resC1, resT1, resR1, resP1, resU1, resAudit, resMl, resRisk] = await Promise.all([
      fetch('/api/paper', { cache: 'no-store' }),
      fetch('/api/paper/a_lab', { cache: 'no-store' }).catch(() => null),
      fetch('/api/paper/b', { cache: 'no-store' }),
      fetch('/api/paper/c', { cache: 'no-store' }),
      fetch('/api/paper/c1m', { cache: 'no-store' }),
      fetch('/api/paper/d', { cache: 'no-store' }),
      fetch('/api/paper/d1m', { cache: 'no-store' }),
      fetch('/api/paper/e', { cache: 'no-store' }),
      fetch('/api/paper/e1m', { cache: 'no-store' }),
      fetch('/api/paper/e-manual', { cache: 'no-store' }),
      fetch('/api/paper/m', { cache: 'no-store' }),
      fetch('/api/paper/squeeze', { cache: 'no-store' }),
      fetch('/api/paper/squeeze2', { cache: 'no-store' }),
      fetch('/api/paper/k', { cache: 'no-store' }),
      fetch('/api/paper/cascade', { cache: 'no-store' }),
      fetch('/api/paper/trend', { cache: 'no-store' }),
      fetch('/api/paper/resmom', { cache: 'no-store' }),
      fetch('/api/paper/perpcvd', { cache: 'no-store' }),
      fetch('/api/paper/u1', { cache: 'no-store' }),
      fetch('/api/paper/audit', { cache: 'no-store' }).catch(() => null),
      fetch('/api/ml/dataset', { cache: 'no-store' }).catch(() => null),
      fetch(`/api/risk?book=${encodeURIComponent(activeU1Book)}`, { cache: 'no-store' }).catch(() => null)
    ]);
    latestPaperCardA = await resA.json();
    latestPaperCardB = await resB.json();
    latestPaperCardC = resC.ok ? await resC.json() : null;
    latestPaperCardC1m = resC1m.ok ? await resC1m.json() : null;
    latestPaperCardD = resD.ok ? await resD.json() : null;
    latestPaperCardD1m = resD1m.ok ? await resD1m.json() : null;
    latestPaperCardE = resE.ok ? await resE.json() : null;
    latestPaperCardE1m = resE1m.ok ? await resE1m.json() : null;
    latestPaperCardEManual = resEMan.ok ? await resEMan.json() : null;
    latestPaperCardM = resM.ok ? await resM.json() : null;
    latestPaperCardS = resS.ok ? normalizeWalletS(await resS.json()) : null;
    latestPaperCardS2 = resS2.ok ? normalizeWalletS2(await resS2.json()) : null;
    latestPaperCardK = resK.ok ? normalizeWalletK(await resK.json()) : null;
    latestPaperCardC1 = resC1.ok ? normalizeWalletC1(await resC1.json()) : null;
    latestPaperCardT1 = resT1.ok ? normalizeWalletT1(await resT1.json()) : null;
    latestPaperCardR1 = resR1.ok ? normalizeWalletR1(await resR1.json()) : null;
    latestPaperCardP1Raw = resP1.ok ? await resP1.json() : null;
    latestPaperCardP1 = latestPaperCardP1Raw ? normalizeWalletP1(latestPaperCardP1Raw, activeP1Sleeve) : null;
    latestPaperCardU1Raw = resU1.ok ? await resU1.json() : null;
    latestPaperCardU1 = latestPaperCardU1Raw ? normalizeWalletU1(latestPaperCardU1Raw, activeU1Book) : null;
    latestAuditReport = resAudit?.ok ? await resAudit.json() : latestAuditReport;
    latestMlSnap = resMl?.ok ? await resMl.json() : latestMlSnap;
    latestRiskSnap = resRisk?.ok ? await resRisk.json() : latestRiskSnap;
    latestALabSnap = resALab?.ok ? await resALab.json() : latestALabSnap;
    renderRiskEngineCard();
    renderALabCard();

    $('paperBadge').textContent = String((latestPaperCardA.openCount || 0) + (latestPaperCardA.closedCount || 0));
    $('walletBBadge').textContent = String((latestPaperCardB.openCount || 0) + (latestPaperCardB.closedCount || 0));
    if (latestPaperCardC && $('walletCBadge')) {
      $('walletCBadge').textContent = String((latestPaperCardC.openCount || 0) + (latestPaperCardC.closedCount || 0));
    }
    if (latestPaperCardD && $('walletDBadge')) {
      $('walletDBadge').textContent = String((latestPaperCardD.openCount || 0) + (latestPaperCardD.closedCount || 0));
    }
    if (latestPaperCardE && $('walletEBadge')) {
      $('walletEBadge').textContent = String((latestPaperCardE.openCount || 0) + (latestPaperCardE.closedCount || 0));
    }
    if (latestPaperCardM && $('walletMBadge')) {
      $('walletMBadge').textContent = String((latestPaperCardM.openCount || 0) + (latestPaperCardM.closedCount || 0));
    }
    if (latestPaperCardS && $('walletSBadge')) {
      $('walletSBadge').textContent = String((latestPaperCardS.openCount || 0) + (latestPaperCardS.closedCount || 0));
    }
    if (latestPaperCardS2 && $('walletS2Badge')) {
      $('walletS2Badge').textContent = String((latestPaperCardS2.openCount || 0) + (latestPaperCardS2.closedCount || 0));
    }
    if (latestPaperCardK && $('walletKBadge')) {
      $('walletKBadge').textContent = String((latestPaperCardK.openCount || 0) + (latestPaperCardK.closedCount || 0));
    }
    if (latestPaperCardC1 && $('walletC1Badge')) {
      $('walletC1Badge').textContent = String((latestPaperCardC1.openCount || 0) + (latestPaperCardC1.closedCount || 0));
    }
    if (latestPaperCardT1 && $('walletT1Badge')) {
      $('walletT1Badge').textContent = String(latestPaperCardT1.activeLongs || 0);
    }
    if (latestPaperCardR1 && $('walletR1Badge')) {
      $('walletR1Badge').textContent = String(latestPaperCardR1.openCount || 0);
    }
    if (latestPaperCardP1 && $('walletP1Badge')) {
      $('walletP1Badge').textContent = String(latestPaperCardP1.openCount || 0);
    }
    if (latestPaperCardU1 && $('walletU1Badge')) {
      $('walletU1Badge').textContent = `${latestPaperCardU1.wallet.returnPct >= 0 ? '+' : ''}${latestPaperCardU1.wallet.returnPct}%`;
    }

    renderAbCompareBar();
    renderActiveWalletDetails();
    syncPriceWebSocket();
  } catch (err) {
    $('paperKpis').innerHTML = `<div class="kpi"><div class="label neg">Error loading scorecard</div><div class="value">${err.message}</div></div>`;
  } finally {
    paperInFlight = false;
  }
}

function renderBreadthBar(data) {
  const br = data?.systemicBreadth;
  const badge = $('breadthRegimeBadge');
  const stats = $('breadthStats');
  if (!br || !badge || !stats) return;
  const regMap = {
    NORMAL: ['badge-slate', 'Normal'],
    BROAD_RALLY: ['badge-emerald', 'Broad rally'],
    STRESS_WATCH: ['badge-amber', 'Stress watch'],
    SYSTEMIC_CASCADE: ['badge-rose', 'Systemic cascade']
  };
  const [cls, txt] = regMap[br.regime] || regMap.NORMAL;
  badge.className = `badge ${cls}`;
  badge.textContent = txt;
  stats.textContent = `${br.activeCount} active perps · ${br.down15Count} down ≤-15% (${br.flushBreadthPct}%) · ${br.green24Count} green (${br.altGreen24hPct}%)`;
}

function renderFilters(data) {
  renderBreadthBar(data);
  const counts = data.stateCounts || {};
  const pills = [
    { code: 'ALL', label: `All (${data.totalScanned})` },
    { code: 'SQUEEZE_TRAP', label: `Squeeze Trap (${counts.SQUEEZE_TRAP || 0})` },
    { code: 'STRONG_SHORT', label: `Strong Short (${counts.STRONG_SHORT || 0})` },
    { code: 'FLIP_SHORT', label: `Flip Short (${counts.FLIP_SHORT || 0})` },
    { code: 'NEAR_EXHAUSTION', label: `Exhaustion (${counts.NEAR_EXHAUSTION || 0})` },
    { code: 'STRONG_LONG', label: `Strong Long (${counts.STRONG_LONG || 0})` },
    { code: 'HOLD_TRAIL', label: `Hold (${counts.HOLD_TRAIL || 0})` },
    { code: 'CAPITULATION_FLIP', label: `Capitulation (${counts.CAPITULATION_FLIP || 0})` },
    { code: 'CHOP_NO_TRADE', label: `Chop (${counts.CHOP_NO_TRADE || 0})` }
  ];

  $('stateFilters').innerHTML = pills
    .map(
      (p) =>
        `<button class="pill ${activeFilter === p.code ? 'active' : ''}" data-filter="${p.code}">${p.label}</button>`
    )
    .join('');

  $('stateFilters').querySelectorAll('.pill').forEach((btn) => {
    btn.addEventListener('click', () => {
      activeFilter = btn.dataset.filter;
      renderFilters(lastPayload);
      renderTable(lastPayload);
    });
  });
}

function renderTable(data) {
  if (!data?.tokens) return;
  const q = searchQuery.trim().toUpperCase();
  let tokens =
    activeFilter === 'ALL'
      ? data.tokens
      : data.tokens.filter((t) => t.state.code === activeFilter);
  if (q) {
    tokens = tokens.filter((t) => t.symbol.toUpperCase().includes(q));
  }

  if (!tokens.length) {
    const hint = q
      ? `"${q}" is not in the current top-18 scan — press Enter or click Lookup to inspect it live (read-only).`
      : 'No tokens currently in this state.';
    $('scannerBody').innerHTML = `<tr><td colspan="9" class="empty-cell">${hint}</td></tr>`;
    return;
  }

  $('scannerBody').innerHTML = tokens
    .map((t) => {
      const m = t.metrics;
      const chgCls = t.change24hPct >= 0 ? 'pos' : 'neg';
      const fundCls = m.fundingRatePct <= -0.2 ? 'warn' : m.fundingRatePct >= 0.05 ? 'neg' : '';
      const spotCls = m.spotCvdSlope >= 6 ? 'pos' : m.spotCvdSlope <= -6 ? 'neg' : '';
      const perpCls = m.perpCvdSlope >= 6 ? 'pos' : m.perpCvdSlope <= -6 ? 'neg' : '';
      const zCls = m.zScore >= 2.3 ? 'neg' : m.zScore <= -2.3 ? 'pos' : '';
      const vetoHtml = t.vetoes.length
        ? `<div><span class="veto-chip">HARD VETO: NO SHORT</span></div>`
        : '';
      const lw = t.longWatch;
      const lwRowHtml = lw && lw.isActive
        ? `<div><span class="lw-row-chip lw-row-${lw.color}">${
            lw.stage === 'STRONG_LONG_SURGE'
              ? `${lw.label} +${lw.squeezeRet15Pct.toFixed(1)}% · ${lw.squeezeScore}`
              : lw.stage === 'SURGE_15M_RAW'
                ? `15m +${lw.ret15BestPct.toFixed(1)}%`
                : lw.stage === 'WATCH_2M'
                  ? `2m +${Number(lw.ret2mPct || 0).toFixed(1)}%`
                  : `Vol wake ${lw.volSurgeRatio}×`
          }</span></div>`
        : '';
      const mr = t.meanReversion;
      const mrCell = mr
        ? `
          <div class="mr-cell mr-${mr.color}${mr.squeezeVeto ? ' mr-veto' : ''}">
            <div class="mr-top">
              <strong class="mr-num">${mr.score}</strong>
              <span class="mr-stage">${mr.label}</span>
            </div>
            <div class="mr-segs" title="${mr.components.map((c) => `${c.label}: ${c.value}/${c.max}`).join(' | ')}">
              ${mr.components
                .map((c) => {
                  const pct = Math.round((c.value / c.max) * 100);
                  return `<span class="mr-seg"><i style="width:${pct}%"></i></span>`;
                })
                .join('')}
            </div>
          </div>`
        : `<span class="sub-val">—</span>`;

      return `
        <tr data-sym="${t.symbol}" class="${t.symbol === selectedSymbol ? 'selected' : ''}">
          <td>
            <div class="sym">${t.symbol}</div>
            <div class="sub-val">${fmtPrice(t.price)} · Vol ${fmtUsd(t.quoteVolume24h)}</div>
          </td>
          <td>
            <span class="badge badge-${t.state.color}">${t.state.label}</span>
            ${vetoHtml}
            ${lwRowHtml}
          </td>
          <td>
            <div class="score-wrap">
              <strong>${t.convictionScore}</strong>
              <div class="score-bar"><div class="score-fill" style="width:${t.convictionScore}%"></div></div>
            </div>
            <div class="sub-val">L:${t.longScore} / S:${t.shortScore}</div>
          </td>
          <td>${mrCell}</td>
          <td class="${chgCls}">${t.change24hPct > 0 ? '+' : ''}${t.change24hPct}%</td>
          <td>
            <div class="${fundCls}">${m.fundingRatePct > 0 ? '+' : ''}${m.fundingRatePct}%</div>
            <div class="sub-val">${m.fundingClock.minsRemaining}m to settle${m.fundingClock.inSnipeWindow ? ' ⚡' : ''}</div>
          </td>
          <td>
            <div>Spot: <span class="${spotCls}">${m.spotCvdSlope > 0 ? '+' : ''}${m.spotCvdSlope}</span></div>
            <div class="sub-val">Perp: <span class="${perpCls}">${m.perpCvdSlope > 0 ? '+' : ''}${m.perpCvdSlope}</span></div>
          </td>
          <td>
            <div class="${zCls}">${m.zScore > 0 ? '+' : ''}${m.zScore}σ</div>
            <div class="sub-val">VWAP ${fmtPrice(m.vwap)}</div>
          </td>
          <td>
            <div>OI Δ ${m.oiChangePct > 0 ? '+' : ''}${m.oiChangePct}%</div>
            <div class="sub-val">${t.quadrant.code.replace(/_/g, ' ')}</div>
          </td>
        </tr>
      `;
    })
    .join('');

  $('scannerBody').querySelectorAll('tr[data-sym]').forEach((row) => {
    row.addEventListener('click', () => {
      pinnedLookupToken = null;
      selectedSymbol = row.dataset.sym;
      renderTable(lastPayload);
      const token = lastPayload.tokens.find((x) => x.symbol === selectedSymbol);
      if (token) renderInspector(token, false);
    });
  });
}

function renderInspector(t, isReadOnlyLookup = false) {
  const m = t.metrics;
  const p = t.tradePlan;

  const vetoBlock = t.vetoes.length
    ? t.vetoes
        .map(
          (v) => `<div class="veto-box"><strong>HARD VETO (${v.blocks} BLOCKED):</strong> ${v.reason}</div>`
        )
        .join('')
    : '';

  const w = t.effectiveWeights || { derivatives: 25, orderFlow: 25, liquidityStructure: 25, onChainFlows: 15, context: 10 };
  const layers = [
    [`Derivatives (${w.derivatives}%)`, t.layerScores.derivatives],
    [`Order Flow (${w.orderFlow}%)`, t.layerScores.orderFlow],
    [`Structure/Liq (${w.liquidityStructure}%)`, t.layerScores.liquidityStructure],
    [w.onChainFlows ? `On-Chain (${w.onChainFlows}%)` : 'On-Chain (Offline)', t.layerScores.onChainFlows],
    [`Context (${w.context}%)`, t.layerScores.context]
  ];

  const rulesHtml = t.triggeredRules.length
    ? `<ul class="rules-list">${t.triggeredRules.map((r) => `<li>${r}</li>`).join('')}</ul>`
    : `<p class="muted" style="margin:0">No special alpha triggers active — baseline positioning only.</p>`;

  const roBadge = isReadOnlyLookup ? '<span class="ro-pill">READ-ONLY LOOKUP</span>' : '';
  const isManualWatched = (manualWatchlistData.items || []).some((x) => x.symbol === t.symbol);
  const tickerInfo = formatTvTicker(t.symbol, t.exchange, tvState.market);
  // Preserve mounted chart inline DOM node across 20s auto-refresh when same chart key
  const desiredTvKey = tvState.inlineVisible ? `${tvState.engine}:${tickerInfo.tvSymbol}:${tvState.interval}` : null;
  if (tvState.inlineEl && tvState.inlineKey === desiredTvKey && tvState.inlineEl.parentNode) {
    tvState.inlineEl.parentNode.removeChild(tvState.inlineEl);
  }
  $('inspectorPanel').innerHTML = `
    <div class="ins-header">
      <div>
        <h2 class="ins-title">${t.symbol} <span class="sub-val">${t.exchange}</span> ${roBadge}</h2>
        <div class="sub-val">${fmtPrice(t.price)} · RSI(14) ${m.rsi14} · Regime: ${m.volRegime.regime.replace(/_/g, ' ')}</div>
      </div>
      <span class="badge badge-${t.state.color}">${t.state.label}</span>
    </div>

    <div class="ins-actions">
      <button type="button" id="insWatchToggleBtn" class="btn-secondary ${isManualWatched ? 'btn-watch-active' : ''}">
        ${isManualWatched ? 'In short watch ×' : '+ Short watch'}
      </button>
      <button type="button" id="insExpandChartBtn" class="btn-secondary">Expand chart</button>
      <button type="button" id="insToggleChartBtn" class="btn-secondary">${tvState.inlineVisible ? 'Hide chart' : 'Show chart'}</button>
    </div>

    ${vetoBlock}

    <div class="card tv-card ${tvState.inlineVisible ? '' : 'hidden'}" id="insTvCard">
      <div class="tv-card-head">
        <span class="tv-card-title">${tvState.engine === 'native' ? `Chart · ${t.symbol}` : `TV · ${tickerInfo.tvSymbol}`}</span>
        <div class="tv-card-controls">
          <button type="button" class="tv-mini-btn ${tvState.engine === 'native' ? 'active' : ''}" data-inline-eng="native">Native</button>
          <button type="button" class="tv-mini-btn ${tvState.engine === 'tv' ? 'active' : ''}" data-inline-eng="tv">TV</button>
          ${['1','5','15','60','240'].map((tf) => `<button type="button" class="tv-mini-btn ${tvState.interval === tf ? 'active' : ''}" data-inline-tf="${tf}">${tf === '60' ? '1h' : tf === '240' ? '4h' : `${tf}m`}</button>`).join('')}
          ${tvState.engine === 'tv' ? `<button type="button" class="tv-mini-btn ${tvState.market === 'perp' ? 'active' : ''}" data-inline-mkt="perp">Perp</button><button type="button" class="tv-mini-btn ${tvState.market === 'spot' ? 'active' : ''}" data-inline-mkt="spot">Spot</button>` : ''}
        </div>
      </div>
      <div id="tvInlineSlot" class="tv-inline-canvas"></div>
    </div>

    <div class="card">
      <h4>Active Read & Action</h4>
      <p style="margin:0 0 6px;font-weight:600">${t.state.action}</p>
      <p class="muted" style="margin:0">${t.state.summary}</p>
    </div>

    ${(() => {
      const ds = t.dataSources;
      if (!ds) return '';
      const dexLine = ds.dexSource
        ? `<div class="ds-item"><span>DEX funding (HL)</span><strong>${(Number(ds.dexFundingRate || 0) * 100).toFixed(4)}%</strong></div>`
        : '';
      const liqLine = ds.hasRealLiqData
        ? `<div class="ds-item"><span>15m liquidations</span><strong>${fmtUsd(ds.liveLiqUsd15m || 0)} (${ds.liqSource || 'gate'})</strong></div>`
        : '';
      return `
      <div class="card">
        <h4>Data sources (${ds.dataPointsCount}/${ds.dataPointsMax} fields, ${ds.venueCount} venues)</h4>
        <div class="ds-grid">
          <div class="ds-item"><span>Primary feed</span><strong>${String(ds.primary || t.exchange || '').toUpperCase()}</strong></div>
          <div class="ds-item"><span>Price spread</span><strong>${ds.crossVenueSpreadBps ?? 0} bps (${(ds.priceVenues || []).length} venues)</strong></div>
          <div class="ds-item"><span>Total OI (all venues)</span><strong>${fmtUsd(ds.totalCrossVenueOiUsd || 0)}</strong></div>
          <div class="ds-item"><span>Total 24h volume</span><strong>${fmtUsd(ds.totalCrossVenueVol24h || 0)}</strong></div>
          <div class="ds-item"><span>Spot CVD source</span><strong>${ds.spotCvdSource || 'proxy'}${ds.spotTakerBuySharePct != null ? ` (${ds.spotTakerBuySharePct}% buy)` : ''}</strong></div>
          <div class="ds-item"><span>Perp CVD source</span><strong>${ds.perpCvdSource || ds.primary || '—'}</strong></div>
          <div class="ds-item"><span>Whale L/S source</span><strong>${ds.whaleRatioSource || 'none'}</strong></div>
          <div class="ds-item"><span>Retail L/S source</span><strong>${ds.retailRatioSource || 'est'}</strong></div>
          ${liqLine}
          ${dexLine}
        </div>
      </div>`;
    })()}

    ${(() => {
      const mr = t.meanReversion;
      if (!mr) return '';
      const missingText = mr.missing?.length
        ? `<div class="mr-missing">Still needed: ${mr.missing.join(', ')}</div>`
        : '';
      const vetoNote = mr.squeezeVeto
        ? `<div class="mr-veto-note">Capped at ${mr.score} while active squeeze guard is on (raw ${mr.rawScore}).</div>`
        : '';
      return `
      <div class="card mr-card mr-${mr.color}${mr.squeezeVeto ? ' mr-veto' : ''}">
        <div class="mr-card-head">
          <span class="mr-card-title">Mean reversion readiness</span>
          <span class="mr-pill">${mr.label}</span>
        </div>
        <div class="mr-hero">
          <span class="mr-score">${mr.score}</span>
          <span class="mr-denom">/ 100</span>
          <span class="mr-guidance">${mr.guidance}</span>
        </div>
        <div class="mr-track" aria-label="Mean reversion score ${mr.score} out of 100">
          <div class="mr-fill" style="width:${mr.score}%"></div>
          <span class="mr-tick" style="left:60%"><em>60</em></span>
          <span class="mr-tick" style="left:75%"><em>75</em></span>
          <span class="mr-marker" style="left:${mr.score}%"></span>
        </div>
        <div class="mr-scale-legend">
          <span>Calm</span>
          <span>Watch</span>
          <span>Near short</span>
          <span>Cracking</span>
        </div>
        ${vetoNote}
        <div class="mr-pillars">
          ${mr.components
            .map((c) => {
              const pct = Math.round((c.value / c.max) * 100);
              return `
              <div class="mr-pillar">
                <div class="mr-pillar-meta">
                  <span class="mr-pillar-name">${c.label}</span>
                  <span class="mr-pillar-hint">${c.hint}</span>
                  <strong class="mr-pillar-val">${c.value}/${c.max}</strong>
                </div>
                <div class="mr-pillar-bar"><div class="mr-pillar-fill" style="width:${pct}%"></div></div>
              </div>`;
            })
            .join('')}
        </div>
        ${missingText}
        ${(() => {
          const v3 = t.meanReversionV3;
          if (!v3) return '';
          const v3Cls = v3.color === 'rose' ? 'badge-rose' : v3.color === 'amber' ? 'badge-amber' : v3.color === 'orange' ? 'badge-orange' : v3.color === 'sky' ? 'badge-sky' : 'badge-slate';
          const metricLine = v3.stage === 'HOLDING'
            ? `66% cont risk (+1.5 ATR) · ${v3.macroWindowHours}h VWAP ${fmtPrice(v3.targetMacroVwap)}`
            : v3.stage === 'CRACKING'
              ? `${v3.hitRate24hVwapPct}%→24h VWAP · ${v3.hitRateMacroVwapPct}%→${v3.macroWindowHours}h VWAP (n=${v3.sampleN}) · Inv ${fmtPrice(v3.invalidationPrice)}`
              : v3.stage === 'STRETCHED'
                ? `${v3.hitRateMacroVwapPct}%→${v3.macroWindowHours}h VWAP · ${v3.contRiskPct}% cont risk · Inv ${fmtPrice(v3.invalidationPrice)}`
                : `${v3.reason.replace(/_/g, ' ').toLowerCase()} · ${v3.macroWindowHours}h VWAP ${fmtPrice(v3.targetMacroVwap)}`;
          const spotTag = v3.spotSellingConfirm ? ' · Spot sell ✓' : '';
          return `
          <div class="mrv3-shadow">
            <div class="mrv3-shadow-head">
              <span class="sub-val">v3 shadow (read-only context)</span>
              <span class="badge ${v3Cls}" style="font-size:10px;padding:1px 6px">${v3.label}</span>
            </div>
            <div class="mrv3-shadow-meta">${metricLine}${spotTag}</div>
            <div class="sub-val">${v3.guidance}</div>
          </div>`;
        })()}
      </div>`;
    })()}

    ${(() => {
      const lw = t.longWatch;
      if (!lw) return '';
      const badgeCls = lw.color === 'emerald' ? 'badge-emerald' : lw.color === 'amber' ? 'badge-amber' : lw.color === 'sky' ? 'badge-sky' : 'badge-slate';
      const twoMinText = lw.has2mWindow
        ? `${lw.ret2mPct > 0 ? '+' : ''}${lw.ret2mPct}% (${lw.ret2mWindowSec}s)`
        : 'Warming up';
      const dormText = lw.windowHours >= 12
        ? `${lw.isDormant24h ? 'Dead' : lw.isQuiet24h ? 'Quiet' : 'Active'} · ${lw.priorRangePct}% (${lw.windowHours}h)`
        : `Short window (${lw.windowHours}h)`;
      const reasonsHtml = lw.squeezeReasons?.length
        ? `<ul class="lw-reasons">${lw.squeezeReasons.map((r) => `<li>${r}</li>`).join('')}</ul>`
        : '';
      const planHtml = lw.tradePlan
        ? `<div class="lw-plan">
            <span>Entry <strong>${fmtPrice(lw.tradePlan.entry)}</strong></span>
            <span>SL <strong>${fmtPrice(lw.tradePlan.stopLoss)}</strong></span>
            <span>TP1 <strong>${fmtPrice(lw.tradePlan.tp1)}</strong></span>
            <span>TP2 <strong>${fmtPrice(lw.tradePlan.tp2)}</strong></span>
          </div>`
        : '';
      const scoreRight = lw.squeezeEnter || lw.ret15RawSurge
        ? `<span class="sub-val" style="margin-left:auto">SqueezeScore <strong>${lw.squeezeScore}</strong>/100</span>`
        : '';
      return `
      <div class="card lw-card lw-${lw.color}">
        <div class="lw-card-head">
          <span class="lw-card-title">Long surge &amp; wake-up</span>
          ${scoreRight}
          <span class="badge ${badgeCls}" style="font-size:10px;padding:2px 7px">${lw.label}</span>
        </div>
        <p class="muted" style="margin:0;font-size:11.5px">${lw.headline}</p>
        <div class="lw-metrics-grid">
          <div class="lw-stat">
            <div class="lw-stat-label">15m move</div>
            <div class="lw-stat-val ${lw.ret15BestPct >= 8 ? 'pos' : lw.ret15BestPct < 0 ? 'neg' : ''}">${lw.ret15BestPct > 0 ? '+' : ''}${lw.ret15BestPct}%</div>
          </div>
          <div class="lw-stat">
            <div class="lw-stat-label">2m spike</div>
            <div class="lw-stat-val ${lw.watch2mHit ? 'pos' : ''}">${twoMinText}</div>
          </div>
          <div class="lw-stat">
            <div class="lw-stat-label">Vol vs med</div>
            <div class="lw-stat-val ${lw.volSurgeRatio >= 3.5 ? 'pos' : ''}">${lw.volSurgeRatio}×</div>
          </div>
        </div>
        <div class="sub-val" style="margin-top:7px">Prior range: ${dormText} · Closed 15m ${lw.ret15ClosedPct > 0 ? '+' : ''}${lw.ret15ClosedPct}% · Active ${lw.ret15ActivePct > 0 ? '+' : ''}${lw.ret15ActivePct}%</div>
        ${reasonsHtml}
        ${planHtml}
      </div>`;
    })()}

    ${(() => {
      const kr = t.krutons;
      if (!kr || !kr.ready) return '';
      const dirTag = kr.volDirection === 'BUY_LED' ? 'Buy-led' : kr.volDirection === 'SELL_LED' ? 'Sell-led' : 'Mixed';
      const rows = [
        ['Vol regime', kr.volRegime, `${kr.atrPct}% ATR${kr.flags?.sweetSpotAtr ? ' · sweet spot' : ''}`, kr.flags?.sweetSpotAtr ? '#10b981' : '#f59e0b'],
        ['Vol surge', kr.volScore, `${kr.volRatio}× · ${dirTag}`, kr.flags?.highVolumeSurge ? '#38bdf8' : '#64748b'],
        ['Trend / mom', kr.momScore, `${kr.regimeLabel.replace(/_/g, ' ')}${kr.flags?.freshSqueezeWindow ? ' · fresh <70' : ''}`, kr.flags?.freshSqueezeWindow ? '#10b981' : '#f59e0b'],
        ['OB-MR (short)', kr.overboughtMR, `z1h ${kr.zScore1h > 0 ? '+' : ''}${kr.zScore1h} · RSI ${kr.rsi1h}`, kr.flags?.shortObReady ? '#f43f5e' : '#64748b']
      ];
      const pill = kr.flags?.shortObReady
        ? `<span class="badge badge-rose" style="font-size:9.5px;padding:1px 6px">OB-MR ready</span>`
        : kr.flags?.s2Supercharged && kr.flags?.freshSqueezeWindow
          ? `<span class="badge badge-emerald" style="font-size:9.5px;padding:1px 6px">Fresh squeeze</span>`
          : `<span class="badge badge-slate" style="font-size:9.5px;padding:1px 6px">${kr.regimeLabel.replace(/_/g, ' ')}</span>`;
      const skewBadge = t.skewTrap?.isSkewTrap
        ? `<span class="skew-trap-pill" title="${t.skewTrap.reason}">Skew trap</span>`
        : '';
      return `
      <div class="card kr-card">
        <div class="lw-card-head">
          <span class="lw-card-title">Regime &amp; flow quality${skewBadge}</span>
          ${pill}
        </div>
        <div class="mr-pillars">
          ${rows.map(([name, val, hint, col]) => `
            <div class="mr-pillar">
              <div class="mr-pillar-meta">
                <span class="mr-pillar-name">${name}</span>
                <span class="mr-pillar-hint">${hint}</span>
                <strong class="mr-pillar-val">${val}</strong>
              </div>
              <div class="mr-pillar-bar"><div class="mr-pillar-fill" style="width:${val}%;background:${col}"></div></div>
            </div>`).join('')}
        </div>
        <div class="sub-val" style="margin-top:6px">1h window: ${kr.hoursAvailable}h${kr.hasFullEma200 ? '' : ' (EMA200 short-seeded)'} · OS-MR (long): ${kr.oversoldMR}</div>
      </div>`;
    })()}

    <div class="card">
      <h4>Weighted Conviction Breakdown (${t.convictionScore}/100 · ${t.confidenceTier.replace('_', ' ')})</h4>
      ${layers
        .map(
          ([name, val]) => `
        <div class="layer-row">
          <span>${name}</span>
          <div class="layer-bar"><div class="layer-fill" style="width:${val}%"></div></div>
          <strong>${val}</strong>
        </div>`
        )
        .join('')}
    </div>

    <div class="card">
      <h4>Triggered IF → THEN Signals</h4>
      ${rulesHtml}
    </div>

    <div class="card">
      <h4>Set-and-Forget Trade Plan (${p.direction})</h4>
      <div class="plan-grid">
        <div class="kv"><div class="k">Entry Zone</div><div class="v">${fmtPrice(p.entryZone)}</div></div>
        <div class="kv"><div class="k">Hard Stop-Loss</div><div class="v neg">${fmtPrice(p.stopLoss)}</div></div>
        <div class="kv"><div class="k">TP 1 (VWAP / Target)</div><div class="v pos">${fmtPrice(p.tp1)}</div></div>
        <div class="kv"><div class="k">TP 2 (POC / Extension)</div><div class="v pos">${fmtPrice(p.tp2)}</div></div>
      </div>
      <div class="sub-val" style="margin-top:8px">
        ${p.rrRatio ? `Est. Risk: ${p.riskPct}% · R:R ${p.rrRatio}x · ` : ''}${p.leverageCap}
      </div>
      ${(p.direction === 'LONG' || p.direction === 'SHORT') && p.stopLoss && p.tp1 && p.tp2 ? (() => {
        const openInM = (latestPaperCardM?.openTrades || []).find((x) => x.symbol === t.symbol);
        return openInM
          ? `<div class="manual-bar"><span class="sub-val">Open in <strong>Wallet M</strong> (${fmtUsdSigned(openInM.unrealizedPnlUsd)})</span><button id="insManualCloseBtn" class="btn-manual-close">Close in Wallet M</button></div>`
          : `<div class="manual-bar"><span class="sub-val">Wallet M (Manual · Auto SL/TP)</span><button id="insManualOpenBtn" class="btn-manual-open">Open in Wallet M ($100×3x)</button></div>`;
      })() : ''}
    </div>

    <div class="card">
      <h4>Microstructure & Liquidity Snapshot</h4>
      <div class="plan-grid">
        <div class="kv"><div class="k">Quadrant</div><div class="v" style="font-size:11.5px">${t.quadrant.code.replace(/_/g, ' ')}</div></div>
        <div class="kv"><div class="k">Perp–Spot Basis</div><div class="v">${m.perpSpotBasisPct}%</div></div>
        <div class="kv"><div class="k">Order Book Imbalance</div><div class="v">${m.orderBook.obiPct}% (${m.orderBook.thinnerSide.replace(/_/g, ' ')})</div></div>
        <div class="kv"><div class="k">Liq Magnet</div><div class="v" style="font-size:11.5px">${m.liqMagnets.dominantMagnet.replace(/_/g, ' ')}</div></div>
        <div class="kv"><div class="k">Volume POC / Air Pocket</div><div class="v">${fmtPrice(m.volumeProfile.poc)} ${m.volumeProfile.inAirPocket ? '(LVN)' : ''}</div></div>
        <div class="kv"><div class="k">BTC Rel. Strength</div><div class="v">${m.btcRelativeStrengthPct > 0 ? '+' : ''}${m.btcRelativeStrengthPct}%</div></div>
      </div>
    </div>
  `;

  const openBtn = $('insManualOpenBtn');
  if (openBtn) {
    openBtn.addEventListener('click', () => openManualTradeFromToken(t, openBtn));
  }
  const closeBtn = $('insManualCloseBtn');
  if (closeBtn) {
    closeBtn.addEventListener('click', () => {
      const openInM = (latestPaperCardM?.openTrades || []).find((x) => x.symbol === t.symbol);
      if (openInM) closeManualTrade({ id: openInM.id, symbol: openInM.symbol, exitPrice: t.price || openInM.lastPrice }, closeBtn);
    });
  }

  // Wire manual Short Watch toggle + Elaborate TradingView Chart
  $('insWatchToggleBtn')?.addEventListener('click', async () => {
    if (isManualWatched) {
      await removeShortWatchItem(t.symbol, 'manual');
    } else {
      await addShortWatchItem({
        symbol: t.symbol,
        source: String(t.exchange || currentSource).toLowerCase(),
        price: t.price,
        peakPrice: t.metrics?.structure?.recentSwingHigh || t.price
      });
    }
    renderInspector(t, isReadOnlyLookup);
  });

  $('insExpandChartBtn')?.addEventListener('click', () => {
    openTvChartModal(t.symbol, t.exchange, t);
  });

  $('insToggleChartBtn')?.addEventListener('click', () => {
    tvState.inlineVisible = !tvState.inlineVisible;
    renderInspector(t, isReadOnlyLookup);
  });

  $('insTvCard')?.querySelectorAll('[data-inline-eng]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tvState.engine = btn.dataset.inlineEng;
      renderInspector(t, isReadOnlyLookup);
    });
  });

  $('insTvCard')?.querySelectorAll('[data-inline-tf]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tvState.interval = btn.dataset.inlineTf;
      renderInspector(t, isReadOnlyLookup);
    });
  });

  $('insTvCard')?.querySelectorAll('[data-inline-mkt]').forEach((btn) => {
    btn.addEventListener('click', () => {
      tvState.market = btn.dataset.inlineMkt;
      renderInspector(t, isReadOnlyLookup);
    });
  });

  if (tvState.inlineVisible) {
    const slot = $('tvInlineSlot');
    if (slot) {
      if (tvState.inlineEl && tvState.inlineKey === desiredTvKey) {
        slot.replaceWith(tvState.inlineEl);
      } else {
        slot.id = 'tvInlineMount';
        tvState.inlineEl = slot;
        tvState.inlineKey = desiredTvKey;
        if (tvState.engine === 'native') {
          mountNativeExchangeChart(slot, {
            symbol: t.symbol,
            source: String(t.exchange || currentSource).toLowerCase(),
            interval: tvState.interval,
            token: t,
            compact: true
          });
        } else {
          mountTradingViewWidget(slot, tickerInfo.tvSymbol, {
            interval: tvState.interval,
            compact: true
          });
        }
      }
    }
  }
}

function renderLongWatchStrip(data) {
  const countEl = $('liveLwCount');
  const metaEl = $('liveLwMeta');
  const itemsEl = $('liveLwItems');
  if (!countEl || !itemsEl) return;

  const tokens = data?.tokens || [];
  const active = tokens
    .filter((t) => t.longWatch?.isActive)
    .sort((a, b) => {
      const pDiff = (b.longWatch.priority || 0) - (a.longWatch.priority || 0);
      if (pDiff !== 0) return pDiff;
      return (b.longWatch.squeezeScore || b.longWatch.ret15BestPct || 0) - (a.longWatch.squeezeScore || a.longWatch.ret15BestPct || 0);
    });

  const warmed = tokens.filter((t) => t.longWatch?.has2mWindow).length;
  const s2Arms = latestPaperCardS2?.watchlistEntries || [];
  const totalLongCount = active.length + s2Arms.length;
  countEl.textContent = s2Arms.length
    ? `${active.length} live · ${s2Arms.length} 5m armed`
    : `${active.length} active`;
  if (metaEl) {
    metaEl.textContent = warmed > 0
      ? `2m tracker live (${warmed}/${tokens.length} coins) · S2 rule: 5m≥+5% → 10m/15m >+5% & f<0 & uW≤20%`
      : '2m tracker warming up (~60s) · S2 watching 5m≥+5%';
  }

  if (!totalLongCount) {
    // Show nearest runner context so the strip stays genuinely useful even when quiet
    const top15 = [...tokens].sort((a, b) => (b.longWatch?.ret15BestPct || -99) - (a.longWatch?.ret15BestPct || -99))[0];
    const hint = top15?.longWatch
      ? `Closest right now: ${top15.symbol} (${top15.longWatch.ret15BestPct > 0 ? '+' : ''}${top15.longWatch.ret15BestPct}% 15m · ${top15.longWatch.volSurgeRatio}× vol · ${top15.longWatch.priorRangePct}% prior range).`
      : 'Watching live scans for 5m≥+5%→10m/15m squeezes, +8% 15m surges, +5% 2m spikes, and quiet-range volume wake-ups.';
    itemsEl.innerHTML = `<span class="lw-empty">${hint}</span>`;
    return;
  }

  const s2Html = s2Arms.map((a) => {
    const g = a.gates || {};
    const dot = (ok, lbl) => `<span class="wl-dot ${ok ? 'met' : ''}">${lbl}</span>`;
    return `
      <button type="button" class="wl-chip lw-chip lw-emerald" data-lw-sym="${a.symbol}">
        <div class="wl-chip-top">
          <strong>${a.symbol}</strong>
          <span class="badge badge-emerald" style="font-size:9.5px;padding:1px 6px">5M→10M</span>
          <span class="lw-score">${a.windowMin || 5}m</span>
        </div>
        <div class="wl-chip-mid">
          <span>5m +${a.armRet5mPct}%</span>
          <span>Now ${a.totalRetPct > 0 ? '+' : ''}${a.totalRetPct}%</span>
          <span>uW ${a.upperWickPct}%</span>
        </div>
        <div class="wl-chip-dots">
          ${dot(g.holdOk, '>5%')}
          ${dot(g.fundOk, 'f<0')}
          ${dot(g.wickOk, 'uW≤20')}
        </div>
      </button>
    `;
  }).join('');

  itemsEl.innerHTML = s2Html + active.map((t) => {
    const lw = t.longWatch;
    const badgeCls = lw.color === 'emerald' ? 'badge-emerald' : lw.color === 'amber' ? 'badge-amber' : 'badge-sky';
    const rightVal = lw.squeezeEnter || lw.ret15RawSurge
      ? `${lw.squeezeScore}/100`
      : lw.watch2mHit
        ? `+${Number(lw.ret2mPct || 0).toFixed(1)}%`
        : `${lw.volSurgeRatio}× vol`;
    const hrs = lw.windowHours >= 23.5 ? '24h' : `${lw.windowHours}h`;
    const dormTag = lw.isDormant24h ? `Dead ${hrs}` : lw.isQuiet24h ? `Quiet ${hrs}` : `${lw.priorRangePct}% rng`;
    return `
      <button type="button" class="wl-chip lw-chip lw-${lw.color}" data-lw-sym="${t.symbol}">
        <div class="wl-chip-top">
          <strong>${t.symbol}</strong>
          <span class="badge ${badgeCls}" style="font-size:9.5px;padding:1px 6px">${lw.label}</span>
          <span class="lw-score">${rightVal}</span>
        </div>
        <div class="wl-chip-mid">
          <span>15m ${lw.ret15BestPct > 0 ? '+' : ''}${lw.ret15BestPct}%</span>
          <span>${lw.has2mWindow ? `2m ${lw.ret2mPct > 0 ? '+' : ''}${lw.ret2mPct}%` : '2m …'}</span>
          <span>${lw.volSurgeRatio}× vol</span>
        </div>
        <div class="wl-chip-dots">
          <span class="wl-dot ${lw.isQuiet24h ? 'met' : ''}">${dormTag}</span>
          ${lw.squeezeEnter ? `<span class="wl-dot met">SL ${fmtPrice(lw.tradePlan?.stopLoss)}</span>` : ''}
          ${lw.watch2mHit ? `<span class="wl-dot met">+5% 2m</span>` : ''}
        </div>
      </button>
    `;
  }).join('');

  itemsEl.querySelectorAll('.lw-chip[data-lw-sym]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const sym = btn.dataset.lwSym;
      const inTable = lastPayload?.tokens?.find((x) => x.symbol === sym);
      if (inTable) {
        pinnedLookupToken = null;
        selectedSymbol = sym;
        renderTable(lastPayload);
        renderInspector(inTable, false);
      }
    });
  });
}

async function addShortWatchItem({ symbol, source, price = 0, peakPrice = 0, note = '' }) {
  try {
    const res = await fetch('/api/watchlist/short', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ symbol, source, price, peakPrice, note })
    });
    if (!res.ok) return;
    manualWatchlistData = await res.json();
    renderShortsWatchlistStrip();
  } catch {
    // Non-blocking
  }
}

async function removeShortWatchItem(symbol, kind = 'manual') {
  try {
    const res = await fetch(`/api/watchlist/short?symbol=${encodeURIComponent(symbol)}&kind=${encodeURIComponent(kind)}`, {
      method: 'DELETE'
    });
    if (!res.ok) return;
    manualWatchlistData = await res.json();
    renderShortsWatchlistStrip();
  } catch {
    // Non-blocking
  }
}

async function restoreHiddenShortWatches() {
  try {
    const res = await fetch('/api/watchlist/short', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ action: 'restore' })
    });
    if (!res.ok) return;
    manualWatchlistData = await res.json();
    renderShortsWatchlistStrip();
  } catch {
    // Non-blocking
  }
}

function renderShortsWatchlistStrip() {
  const strip = $('liveWatchlistStrip');
  const itemsEl = $('liveWlItems');
  const restoreBtn = $('restoreWlBtn');
  if (!strip || !itemsEl) return;

  const card = latestAutoWatchlistCard || {};
  const dismissedSet = new Set((manualWatchlistData.dismissed || []).map((d) => d.symbol));
  const autoAll = card.watchlistEntries || [];
  const autoVisible = autoAll.filter((w) => !dismissedSet.has(w.symbol));
  const autoSymSet = new Set(autoVisible.map((w) => w.symbol));
  const manualItems = (manualWatchlistData.items || []).filter((m) => !autoSymSet.has(m.symbol));
  const manualSymSet = new Set((manualWatchlistData.items || []).map((m) => m.symbol));

  const fundCount = (card.fundArmedEntries || []).length;
  const totalShown = manualItems.length + autoVisible.length;
  const hiddenCount = autoAll.length - autoVisible.length;

  $('liveWlCount').textContent = `${autoVisible.length} auto · ${manualItems.length} manual`;
  $('liveWlMeta').textContent = `Funding armed: ${fundCount} · Fired: ${card.watchlistFiresCount || 0} WL / ${card.fundUnwindFiresCount || 0} FU`;

  if (restoreBtn) {
    if (hiddenCount > 0 || (manualWatchlistData.dismissed || []).length > 0) {
      restoreBtn.classList.remove('hidden');
      restoreBtn.textContent = `Restore hidden (${(manualWatchlistData.dismissed || []).length})`;
    } else {
      restoreBtn.classList.add('hidden');
    }
  }

  strip.classList.remove('hidden');
  if (!totalShown) {
    itemsEl.innerHTML = `<span class="lw-empty">No shorts on watchlist right now. Use "+ Watch" above or "+ Short watch" inside any coin inspector.</span>`;
    return;
  }

  const dot = (ok, lbl) => `<span class="wl-dot ${ok ? 'met' : ''}" title="${lbl}: ${ok ? 'met' : 'waiting'}">${lbl}</span>`;
  const tokensBySym = new Map((lastPayload?.tokens || []).map((t) => [t.symbol, t]));

  const manualHtml = manualItems.map((m) => {
    const live = tokensBySym.get(m.symbol);
    const refPrice = live?.price || m.addedPrice || 0;
    const peak = Math.max(m.peakPrice || 0, live?.metrics?.structure?.recentSwingHigh || 0, refPrice);
    const pullbackPct = peak > 0 && refPrice > 0 ? Math.max(0, ((peak - refPrice) / peak) * 100) : 0;
    const mins = Math.max(0, (Date.now() - new Date(m.addedAt).getTime()) / 60_000);
    const vetoClear = live ? !live.vetoes?.some((v) => v.blocks === 'SHORT') : false;
    const hold15m = mins >= 15;
    const pullbackOk = pullbackPct >= 1.5;
    const cvdOk = live ? (live.metrics?.spotCvdSlope ?? 0) < 0 : false;
    const oiOk = live ? (live.metrics?.oiChangePct ?? 0) < 0 : false;
    const met = [vetoClear, hold15m, pullbackOk, cvdOk, oiOk].filter(Boolean).length;
    const midRight = live
      ? `MR ${live.meanReversion?.score ?? '—'}`
      : 'not in top 18';
    return `
      <div class="wl-chip wl-manual ${met >= 4 ? 'wl-hot' : ''}" data-wl-sym="${m.symbol}" role="button" tabindex="0">
        <div class="wl-chip-top">
          <strong>${m.symbol}</strong>
          <span class="badge badge-purple" style="font-size:9.5px;padding:1px 6px">MANUAL</span>
          <span class="wl-gates-num">${live ? `${met}/5` : 'live?'}</span>
          <button type="button" class="wl-chip-remove" data-wl-rm="${m.symbol}" data-wl-kind="manual" title="Remove ${m.symbol} from manual watchlist">×</button>
        </div>
        <div class="wl-chip-mid">
          <span>${refPrice > 0 ? fmtPrice(refPrice) : '—'}</span>
          <span>-${pullbackPct.toFixed(2)}% peak</span>
          <span>${midRight}</span>
        </div>
        <div class="wl-chip-dots">
          ${dot(vetoClear, 'Veto')}
          ${dot(hold15m, '15m')}
          ${dot(pullbackOk, 'Dip')}
          ${dot(cvdOk, 'CVD')}
          ${dot(oiOk, 'OI')}
        </div>
      </div>
    `;
  }).join('');

  const scoredAuto = [...autoVisible].map((w) => {
    const g = w.gates || {};
    const met = [g.vetoClear, g.hold15m, g.pullback, g.cvd, g.oiFade].filter(Boolean).length;
    return { w, met };
  }).sort((a, b) => b.met - a.met);

  const autoHtml = scoredAuto.map(({ w, met }) => {
    const g = w.gates || {};
    const trigCls = w.trigger === 'SQUEEZE_TRAP' ? 'badge-red' : w.trigger === 'PARABOLIC_Z' ? 'badge-purple' : 'badge-amber';
    const isAlsoManual = manualSymSet.has(w.symbol);
    return `
      <div class="wl-chip ${met >= 4 ? 'wl-hot' : ''}" data-wl-sym="${w.symbol}" role="button" tabindex="0">
        <div class="wl-chip-top">
          <strong>${w.symbol}</strong>
          <span class="badge ${trigCls}" style="font-size:9.5px;padding:1px 6px">${w.trigger.replace(/_/g, ' ')}</span>
          ${isAlsoManual ? `<span class="badge badge-purple" style="font-size:9px;padding:1px 4px">PIN</span>` : ''}
          <span class="wl-gates-num">${met}/5</span>
          <button type="button" class="wl-chip-remove" data-wl-rm="${w.symbol}" data-wl-kind="auto" title="Hide ${w.symbol} from strip (Wallet C-1m unaffected)">×</button>
        </div>
        <div class="wl-chip-mid">
          <span>-${Number(w.pullbackPct || 0).toFixed(2)}% off peak</span>
          <span>${Number(w.minsSincePeak || 0).toFixed(0)}m/15m</span>
          <span>SL ${fmtPrice(w.estSl)}</span>
        </div>
        <div class="wl-chip-dots">
          ${dot(g.vetoClear, 'Veto')}
          ${dot(g.hold15m, '15m')}
          ${dot(g.pullback, 'Dip')}
          ${dot(g.cvd, 'CVD')}
          ${dot(g.oiFade, 'OI')}
        </div>
      </div>
    `;
  }).join('');

  itemsEl.innerHTML = manualHtml + autoHtml;

  itemsEl.querySelectorAll('.wl-chip-remove[data-wl-rm]').forEach((rmBtn) => {
    rmBtn.addEventListener('click', (e) => {
      e.stopPropagation();
      removeShortWatchItem(rmBtn.dataset.wlRm, rmBtn.dataset.wlKind);
    });
  });

  itemsEl.querySelectorAll('.wl-chip[data-wl-sym]').forEach((chip) => {
    const openSym = () => {
      const sym = chip.dataset.wlSym;
      const inTable = lastPayload?.tokens?.find((x) => x.symbol === sym);
      if (inTable) {
        pinnedLookupToken = null;
        selectedSymbol = sym;
        renderTable(lastPayload);
        renderInspector(inTable, false);
      } else if ($('tokenSearch') && $('lookupBtn')) {
        $('tokenSearch').value = sym;
        $('lookupBtn').click();
      }
    };
    chip.addEventListener('click', openSym);
    chip.addEventListener('keydown', (e) => {
      if (e.key === 'Enter' || e.key === ' ') {
        e.preventDefault();
        openSym();
      }
    });
  });
}

async function fetchLiveWatchlistStrip() {
  try {
    const [autoRes, manualRes, s2Res] = await Promise.allSettled([
      fetch('/api/paper/c1m'),
      fetch('/api/watchlist/short'),
      fetch('/api/paper/squeeze2')
    ]);
    if (autoRes.status === 'fulfilled' && autoRes.value.ok) {
      latestAutoWatchlistCard = await autoRes.value.json();
    }
    if (manualRes.status === 'fulfilled' && manualRes.value.ok) {
      manualWatchlistData = await manualRes.value.json();
    }
    if (s2Res.status === 'fulfilled' && s2Res.value.ok) {
      latestPaperCardS2 = normalizeWalletS2(await s2Res.value.json());
      if ($('walletS2Badge')) {
        $('walletS2Badge').textContent = String((latestPaperCardS2.openCount || 0) + (latestPaperCardS2.closedCount || 0));
      }
      if (lastPayload) renderLongWatchStrip(lastPayload);
    }
    renderShortsWatchlistStrip();
  } catch {
    // Non-blocking strip — fail quietly
  }
}

/* --- Elaborate TradingView Chart Integration --- */
function formatTvTicker(symbol, exchange = 'BINANCE', market = 'perp') {
  const clean = String(symbol || 'BTCUSDT').toUpperCase().replace(/[^A-Z0-9]/g, '');
  const pair = clean.endsWith('USDT') ? clean : `${clean}USDT`;
  const rawEx = String(exchange || 'BINANCE').toUpperCase();
  const ex = rawEx.includes('MEXC') ? 'MEXC'
    : rawEx.includes('GATE') ? 'GATEIO'
    : rawEx.includes('OKX') ? 'OKX'
    : rawEx.includes('BITGET') ? 'BITGET'
    : 'BINANCE';
  const suffix = market === 'perp' ? '.P' : '';
  return {
    tvSymbol: `${ex}:${pair}${suffix}`,
    externalUrl: `https://www.tradingview.com/chart/?symbol=${encodeURIComponent(`${ex}:${pair}${suffix}`)}`
  };
}

function ensureTradingViewScript() {
  if (window.TradingView?.widget) return Promise.resolve(true);
  if (tvScriptPromise) return tvScriptPromise;
  tvScriptPromise = new Promise((resolve) => {
    const existing = document.querySelector('script[data-tv-js="1"]');
    if (existing) {
      existing.addEventListener('load', () => resolve(Boolean(window.TradingView?.widget)));
      existing.addEventListener('error', () => resolve(false));
      return;
    }
    const s = document.createElement('script');
    s.src = 'https://s3.tradingview.com/tv.js';
    s.async = true;
    s.dataset.tvJs = '1';
    s.onload = () => resolve(Boolean(window.TradingView?.widget));
    s.onerror = () => resolve(false);
    document.head.appendChild(s);
  });
  return tvScriptPromise;
}

async function mountTradingViewWidget(container, tvSymbol, { interval = '15', compact = false } = {}) {
  if (!container) return;
  container.innerHTML = `<div class="tv-inline-fallback">Loading ${tvSymbol} chart…</div>`;
  const ok = await ensureTradingViewScript();
  if (!ok || !window.TradingView?.widget) {
    container.innerHTML = `<div class="tv-inline-fallback">
      <span>Could not load TradingView library (network or blocker).</span>
      <a class="btn-secondary" style="text-decoration:none" href="https://www.tradingview.com/chart/?symbol=${encodeURIComponent(tvSymbol)}" target="_blank" rel="noopener noreferrer">Open on TradingView</a>
    </div>`;
    return;
  }
  const widgetId = `tvw_${Math.random().toString(36).slice(2, 9)}`;
  container.innerHTML = `<div id="${widgetId}" style="width:100%;height:100%"></div>`;
  try {
    new window.TradingView.widget({
      container_id: widgetId,
      autosize: true,
      symbol: tvSymbol,
      interval,
      timezone: 'Etc/UTC',
      theme: 'dark',
      style: '1',
      locale: 'en',
      toolbar_bg: '#121722',
      backgroundColor: '#0b0e14',
      gridColor: '#1b2333',
      enable_publishing: false,
      allow_symbol_change: !compact,
      hide_top_toolbar: compact,
      hide_side_toolbar: compact,
      hide_legend: false,
      hide_volume: false,
      withdateranges: !compact,
      save_image: !compact,
      studies: compact
        ? ['VWAP@tv-basicstudies', 'RSI@tv-basicstudies']
        : ['VWAP@tv-basicstudies', 'MAExp@tv-basicstudies', 'RSI@tv-basicstudies'],
      studies_overrides: {
        'moving average exponential.length': 20
      },
      details: false,
      calendar: false
    });
  } catch (err) {
    container.innerHTML = `<div class="tv-inline-fallback">Chart init failed: ${err.message}</div>`;
  }
}

/* --- Native Elaborate Interactive Exchange Candlestick Chart (VWAP + ±2σ + EMA20/50 + Volume + RSI14 + SL/TP) --- */
function calcEmaSeries(closes, period) {
  const k = 2 / (period + 1);
  const out = [];
  let prev = closes[0] || 0;
  for (let i = 0; i < closes.length; i++) {
    prev = i === 0 ? closes[i] : closes[i] * k + prev * (1 - k);
    out.push(prev);
  }
  return out;
}

function calcRsiSeries(closes, period = 14) {
  const out = new Array(closes.length).fill(null);
  if (closes.length <= period) return out;
  let avgGain = 0, avgLoss = 0;
  for (let i = 1; i <= period; i++) {
    const diff = closes[i] - closes[i - 1];
    if (diff >= 0) avgGain += diff; else avgLoss -= diff;
  }
  avgGain /= period; avgLoss /= period;
  out[period] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  for (let i = period + 1; i < closes.length; i++) {
    const diff = closes[i] - closes[i - 1];
    const g = diff > 0 ? diff : 0;
    const l = diff < 0 ? -diff : 0;
    avgGain = (avgGain * (period - 1) + g) / period;
    avgLoss = (avgLoss * (period - 1) + l) / period;
    out[i] = avgLoss === 0 ? 100 : 100 - 100 / (1 + avgGain / avgLoss);
  }
  return out;
}

function calcRollingVwapBands(candles, lookback = 48) {
  const vwap = [], upper = [], lower = [];
  for (let i = 0; i < candles.length; i++) {
    const start = Math.max(0, i - lookback + 1);
    let pv = 0, vol = 0, sumTp = 0, n = 0;
    for (let j = start; j <= i; j++) {
      const c = candles[j];
      const tp = (c.high + c.low + c.close) / 3;
      const v = Math.max(c.volume || 0, 1e-9);
      pv += tp * v; vol += v; sumTp += tp; n++;
    }
    const vw = vol > 0 ? pv / vol : candles[i].close;
    const mean = sumTp / Math.max(1, n);
    let vSum = 0;
    for (let j = start; j <= i; j++) {
      const tp = (candles[j].high + candles[j].low + candles[j].close) / 3;
      vSum += (tp - mean) ** 2;
    }
    const sd = Math.sqrt(vSum / Math.max(1, n));
    vwap.push(vw);
    upper.push(vw + 2 * sd);
    lower.push(vw - 2 * sd);
  }
  return { vwap, upper, lower };
}

async function mountNativeExchangeChart(container, { symbol, source = 'mexc', interval = '15', token = null, compact = false }) {
  if (!container) return;
  container.innerHTML = `<div class="tv-inline-fallback">Loading live ${symbol} (${interval === '60' ? '1h' : interval === '240' ? '4h' : interval === 'D' ? '1D' : `${interval}m`}) candles…</div>`;
  try {
    const lim = compact ? 140 : 240;
    const res = await fetch(`/api/chart?symbol=${encodeURIComponent(symbol)}&source=${encodeURIComponent(source)}&interval=${encodeURIComponent(interval)}&limit=${lim}`);
    const data = await res.json();
    if (!res.ok || !data?.candles?.length) throw new Error(data?.error || 'No candle data');

    const candles = data.candles;
    const closes = candles.map((c) => c.close);
    const ema20 = calcEmaSeries(closes, 20);
    const ema50 = calcEmaSeries(closes, 50);
    const rsi14 = calcRsiSeries(closes, 14);
    const { vwap, upper, lower } = calcRollingVwapBands(candles, 48);

    const wrap = document.createElement('div');
    wrap.className = 'nc-wrap';
    wrap.innerHTML = `
      <div class="nc-hud">
        <div class="nc-hud-vals" data-nc-readout></div>
        <div class="nc-legend">
          <span><i style="background:#38bdf8"></i>VWAP</span>
          <span><i style="background:#f59e0b"></i>EMA20</span>
          <span><i style="background:#a855f7"></i>EMA50</span>
          <span><i style="background:#14b8a6"></i>RSI(14)</span>
        </div>
      </div>
      <div class="nc-canvas-box"><canvas></canvas></div>
    `;
    container.innerHTML = '';
    container.appendChild(wrap);

    const readoutEl = wrap.querySelector('[data-nc-readout]');
    const box = wrap.querySelector('.nc-canvas-box');
    const canvas = box.querySelector('canvas');
    const ctx = canvas.getContext('2d');

    const state = {
      visibleCount: Math.min(candles.length, compact ? 75 : 130),
      endIdx: candles.length - 1,
      hoverIdx: -1,
      hoverY: -1,
      dragging: false,
      dragStartX: 0,
      dragStartEnd: candles.length - 1
    };

    const plan = token?.tradePlan || null;
    const levels = [];
    if (plan && plan.direction && plan.direction !== 'WAIT') {
      if (plan.entryZone > 0) levels.push({ label: 'Entry', price: plan.entryZone, color: '#38bdf8' });
      if (plan.hardStopLoss > 0) levels.push({ label: 'SL', price: plan.hardStopLoss, color: '#f43f5e' });
      if (plan.tp1 > 0) levels.push({ label: 'TP1', price: plan.tp1, color: '#10b981' });
      if (plan.tp2 > 0) levels.push({ label: 'TP2', price: plan.tp2, color: '#14b8a6' });
    }

    function updateHud(idx) {
      const i = Math.max(0, Math.min(candles.length - 1, idx));
      const c = candles[i];
      const chg = c.open > 0 ? ((c.close - c.open) / c.open) * 100 : 0;
      const cls = chg >= 0 ? 'pos' : 'neg';
      const dt = new Date(c.time);
      const tStr = `${String(dt.getMonth() + 1).padStart(2, '0')}/${String(dt.getDate()).padStart(2, '0')} ${String(dt.getHours()).padStart(2, '0')}:${String(dt.getMinutes()).padStart(2, '0')}`;
      readoutEl.innerHTML = `
        <span>${tStr}</span>
        <span>O <strong>${fmtPrice(c.open)}</strong></span>
        <span>H <strong>${fmtPrice(c.high)}</strong></span>
        <span>L <strong>${fmtPrice(c.low)}</strong></span>
        <span class="${cls}">C <strong>${fmtPrice(c.close)}</strong> (${chg >= 0 ? '+' : ''}${chg.toFixed(2)}%)</span>
        <span>VWAP ${fmtPrice(vwap[i])}</span>
        <span>RSI ${rsi14[i] != null ? rsi14[i].toFixed(1) : '—'}</span>
      `;
    }

    function draw() {
      const rect = box.getBoundingClientRect();
      const w = Math.max(200, Math.floor(rect.width));
      const h = Math.max(180, Math.floor(rect.height));
      const dpr = window.devicePixelRatio || 1;
      if (canvas.width !== Math.floor(w * dpr) || canvas.height !== Math.floor(h * dpr)) {
        canvas.width = Math.floor(w * dpr);
        canvas.height = Math.floor(h * dpr);
      }
      ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
      ctx.clearRect(0, 0, w, h);
      ctx.fillStyle = '#0b0e14';
      ctx.fillRect(0, 0, w, h);

      const padL = 8;
      const padR = 66;
      const padT = 10;
      const padB = 20;
      const plotW = Math.max(60, w - padL - padR);
      const totalH = Math.max(120, h - padT - padB);
      const priceH = Math.floor(totalH * 0.64);
      const volH = Math.floor(totalH * 0.14);
      const rsiH = totalH - priceH - volH - 12;
      const volTop = padT + priceH + 4;
      const rsiTop = volTop + volH + 8;

      const end = Math.max(state.visibleCount - 1, Math.min(candles.length - 1, Math.round(state.endIdx)));
      const start = Math.max(0, end - state.visibleCount + 1);
      const count = end - start + 1;
      const step = plotW / Math.max(1, count);
      const bodyW = Math.max(2, Math.min(12, step * 0.68));

      let minP = Infinity, maxP = -Infinity, maxV = 0;
      for (let i = start; i <= end; i++) {
        const c = candles[i];
        if (c.low < minP) minP = c.low;
        if (c.high > maxP) maxP = c.high;
        if (upper[i] > maxP) maxP = upper[i];
        if (lower[i] < minP) minP = lower[i];
        if (c.volume > maxV) maxV = c.volume;
      }
      for (const lv of levels) {
        if (lv.price >= minP * 0.85 && lv.price <= maxP * 1.15) {
          if (lv.price < minP) minP = lv.price;
          if (lv.price > maxP) maxP = lv.price;
        }
      }
      const pSpan = Math.max(maxP - minP, maxP * 0.002 || 1e-9);
      minP -= pSpan * 0.06;
      maxP += pSpan * 0.06;
      const yOf = (p) => padT + ((maxP - p) / (maxP - minP)) * priceH;
      const xOf = (i) => padL + (i - start + 0.5) * step;

      // Horizontal price grid + labels
      ctx.font = '10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.textBaseline = 'middle';
      for (let g = 0; g <= 4; g++) {
        const y = padT + (priceH * g) / 4;
        const val = maxP - ((maxP - minP) * g) / 4;
        ctx.strokeStyle = '#172033';
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.fillStyle = '#7b8ca8';
        ctx.fillText(fmtPrice(val).replace('$', ''), padL + plotW + 5, y);
      }

      // ±2σ VWAP cloud band
      ctx.fillStyle = 'rgba(56, 189, 248, 0.06)';
      ctx.beginPath();
      for (let i = start; i <= end; i++) {
        const x = xOf(i), y = yOf(upper[i]);
        if (i === start) ctx.moveTo(x, y); else ctx.lineTo(x, y);
      }
      for (let i = end; i >= start; i--) ctx.lineTo(xOf(i), yOf(lower[i]));
      ctx.closePath();
      ctx.fill();

      // Overlay line helper
      const drawLine = (series, color, width = 1.25, dash = []) => {
        ctx.save();
        ctx.strokeStyle = color;
        ctx.lineWidth = width;
        ctx.setLineDash(dash);
        ctx.beginPath();
        let started = false;
        for (let i = start; i <= end; i++) {
          if (series[i] == null) continue;
          const x = xOf(i), y = yOf(series[i]);
          if (!started) { ctx.moveTo(x, y); started = true; } else ctx.lineTo(x, y);
        }
        ctx.stroke();
        ctx.restore();
      };
      drawLine(upper, 'rgba(56, 189, 248, 0.28)', 1, [3, 3]);
      drawLine(lower, 'rgba(56, 189, 248, 0.28)', 1, [3, 3]);
      drawLine(vwap, '#38bdf8', 1.4);
      drawLine(ema20, '#f59e0b', 1.2);
      drawLine(ema50, '#a855f7', 1.2);

      // Engine Trade Plan levels (Entry / SL / TP1 / TP2)
      for (const lv of levels) {
        if (lv.price < minP || lv.price > maxP) continue;
        const y = yOf(lv.price);
        ctx.save();
        ctx.strokeStyle = lv.color;
        ctx.lineWidth = 1;
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, y);
        ctx.lineTo(padL + plotW, y);
        ctx.stroke();
        ctx.fillStyle = lv.color;
        ctx.fillText(lv.label, padL + 4, y - 6);
        ctx.restore();
      }

      // Candlesticks & Volume bars
      for (let i = start; i <= end; i++) {
        const c = candles[i];
        const x = xOf(i);
        const up = c.close >= c.open;
        const col = up ? '#10b981' : '#f43f5e';
        ctx.strokeStyle = col;
        ctx.lineWidth = 1;
        ctx.beginPath();
        ctx.moveTo(x, yOf(c.high));
        ctx.lineTo(x, yOf(c.low));
        ctx.stroke();

        const yO = yOf(c.open), yC = yOf(c.close);
        const top = Math.min(yO, yC);
        const bh = Math.max(1.2, Math.abs(yC - yO));
        ctx.fillStyle = col;
        ctx.fillRect(x - bodyW / 2, top, bodyW, bh);

        if (maxV > 0) {
          const vh = Math.max(1, (c.volume / maxV) * volH);
          ctx.fillStyle = up ? 'rgba(16, 185, 129, 0.35)' : 'rgba(244, 63, 94, 0.35)';
          ctx.fillRect(x - bodyW / 2, volTop + volH - vh, bodyW, vh);
        }
      }

      // Latest price tag
      const lastC = candles[end];
      const lastY = yOf(lastC.close);
      ctx.fillStyle = lastC.close >= lastC.open ? '#10b981' : '#f43f5e';
      ctx.fillRect(padL + plotW + 1, lastY - 8, padR - 3, 16);
      ctx.fillStyle = '#06110d';
      ctx.font = 'bold 10px -apple-system, BlinkMacSystemFont, sans-serif';
      ctx.fillText(fmtPrice(lastC.close).replace('$', ''), padL + plotW + 5, lastY);

      // RSI(14) sub-pane
      ctx.strokeStyle = '#1b2538';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(padL, rsiTop);
      ctx.lineTo(padL + plotW, rsiTop);
      ctx.stroke();
      const yRsi = (v) => rsiTop + ((100 - v) / 100) * rsiH;
      for (const lv of [70, 30]) {
        ctx.save();
        ctx.strokeStyle = lv === 70 ? 'rgba(244,63,94,0.28)' : 'rgba(16,185,129,0.28)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(padL, yRsi(lv));
        ctx.lineTo(padL + plotW, yRsi(lv));
        ctx.stroke();
        ctx.restore();
        ctx.fillStyle = '#64748b';
        ctx.font = '9.5px -apple-system, BlinkMacSystemFont, sans-serif';
        ctx.fillText(String(lv), padL + plotW + 5, yRsi(lv));
      }
      ctx.strokeStyle = '#14b8a6';
      ctx.lineWidth = 1.25;
      ctx.beginPath();
      let rStarted = false;
      for (let i = start; i <= end; i++) {
        if (rsi14[i] == null) continue;
        const x = xOf(i), y = yRsi(rsi14[i]);
        if (!rStarted) { ctx.moveTo(x, y); rStarted = true; } else ctx.lineTo(x, y);
      }
      ctx.stroke();

      // Time axis labels
      ctx.fillStyle = '#7b8ca8';
      ctx.font = '9.5px -apple-system, BlinkMacSystemFont, sans-serif';
      const ticks = compact ? 4 : 7;
      for (let t = 0; t < ticks; t++) {
        const idx = Math.round(start + (t / Math.max(1, ticks - 1)) * (end - start));
        const d = new Date(candles[idx].time);
        const lbl = `${String(d.getHours()).padStart(2, '0')}:${String(d.getMinutes()).padStart(2, '0')}`;
        ctx.fillText(lbl, Math.max(padL, xOf(idx) - 14), h - 8);
      }

      // Crosshair
      if (state.hoverIdx >= start && state.hoverIdx <= end) {
        const hx = xOf(state.hoverIdx);
        ctx.save();
        ctx.strokeStyle = 'rgba(148, 163, 184, 0.35)';
        ctx.setLineDash([3, 3]);
        ctx.beginPath();
        ctx.moveTo(hx, padT);
        ctx.lineTo(hx, rsiTop + rsiH);
        ctx.stroke();
        if (state.hoverY >= padT && state.hoverY <= padT + priceH) {
          ctx.beginPath();
          ctx.moveTo(padL, state.hoverY);
          ctx.lineTo(padL + plotW, state.hoverY);
          ctx.stroke();
        }
        ctx.restore();
      }
    }

    updateHud(candles.length - 1);
    draw();

    const ro = new ResizeObserver(() => draw());
    ro.observe(box);

    box.addEventListener('mousemove', (e) => {
      const rect = box.getBoundingClientRect();
      const x = e.clientX - rect.left;
      const y = e.clientY - rect.top;
      const plotW = Math.max(60, rect.width - 74);
      if (state.dragging) {
        const dx = x - state.dragStartX;
        const barsShift = Math.round((dx / plotW) * state.visibleCount);
        state.endIdx = Math.max(state.visibleCount - 1, Math.min(candles.length - 1, state.dragStartEnd - barsShift));
        draw();
        return;
      }
      const end = Math.round(state.endIdx);
      const start = Math.max(0, end - state.visibleCount + 1);
      const frac = Math.max(0, Math.min(1, (x - 8) / plotW));
      state.hoverIdx = Math.max(start, Math.min(end, Math.round(start + frac * (end - start))));
      state.hoverY = y;
      updateHud(state.hoverIdx);
      draw();
    });
    box.addEventListener('mouseleave', () => {
      state.dragging = false;
      state.hoverIdx = -1;
      updateHud(Math.round(state.endIdx));
      draw();
    });
    box.addEventListener('mousedown', (e) => {
      state.dragging = true;
      state.dragStartX = e.clientX - box.getBoundingClientRect().left;
      state.dragStartEnd = state.endIdx;
    });
    window.addEventListener('mouseup', () => { state.dragging = false; });
    box.addEventListener('wheel', (e) => {
      e.preventDefault();
      const delta = e.deltaY > 0 ? 12 : -12;
      state.visibleCount = Math.max(25, Math.min(candles.length, state.visibleCount + delta));
      state.endIdx = Math.max(state.visibleCount - 1, Math.min(candles.length - 1, state.endIdx));
      draw();
    }, { passive: false });
  } catch (err) {
    container.innerHTML = `<div class="tv-inline-fallback">Could not load live chart: ${err.message}</div>`;
  }
}

function renderTvModalChart() {
  if (!tvState.modalOpen || !tvState.modalSymbol) return;
  const info = formatTvTicker(tvState.modalSymbol, tvState.modalExchange, tvState.market);
  $('tvModalTitle').textContent = `${tvState.modalSymbol} · ${tvState.modalExchange}`;
  $('tvModalTicker').textContent = tvState.engine === 'native' ? `Native live feed · scroll to zoom, drag to pan` : info.tvSymbol;
  $('tvModalExternal').href = info.externalUrl;
  $('tvModalEngine')?.querySelectorAll('[data-engine]').forEach((b) => {
    b.classList.toggle('active', b.dataset.engine === tvState.engine);
  });
  $('tvModalMarket')?.classList.toggle('hidden', tvState.engine === 'native');
  $('tvModalTf')?.querySelectorAll('[data-tf]').forEach((b) => {
    b.classList.toggle('active', b.dataset.tf === tvState.interval);
  });
  $('tvModalMarket')?.querySelectorAll('[data-market]').forEach((b) => {
    b.classList.toggle('active', b.dataset.market === tvState.market);
  });
  if (tvState.engine === 'native') {
    mountNativeExchangeChart($('tvModalContainer'), {
      symbol: tvState.modalSymbol,
      source: String(tvState.modalExchange || currentSource).toLowerCase(),
      interval: tvState.interval,
      token: tvState.modalToken,
      compact: false
    });
  } else {
    mountTradingViewWidget($('tvModalContainer'), info.tvSymbol, {
      interval: tvState.interval,
      compact: false
    });
  }
}

function openTvChartModal(symbol, exchange, token = null) {
  tvState.modalOpen = true;
  tvState.modalSymbol = symbol;
  tvState.modalExchange = exchange || currentSource.toUpperCase();
  tvState.modalToken = token || lastPayload?.tokens?.find((x) => x.symbol === symbol) || null;
  $('tvChartModal')?.classList.remove('hidden');
  renderTvModalChart();
}

function closeTvChartModal() {
  tvState.modalOpen = false;
  $('tvChartModal')?.classList.add('hidden');
  if ($('tvModalContainer')) $('tvModalContainer').innerHTML = '';
}

async function fetchMonitor() {
  try {
    const res = await fetch('/api/monitor');
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    const data = await res.json();
    renderMonitor(data);
  } catch (err) {
    if ($('monitorBody')) {
      $('monitorBody').innerHTML = `<tr><td colspan="6" class="empty-cell neg">Monitor error: ${err.message}</td></tr>`;
    }
  }
}

function fmtMonHorizon(h) {
  if (!h || !h.n) return '<span class="sub-val">pending</span>';
  const retCls = h.avgRetPct > 0 ? 'pos' : h.avgRetPct < 0 ? 'neg' : '';
  return `<strong class="mon-num">${h.hitPct}%</strong> <span class="sub-val ${retCls}">${h.avgRetPct > 0 ? '+' : ''}${h.avgRetPct}% (n=${h.n})</span>`;
}

function renderMonitor(data) {
  const lt = data.liveTape || {};
  const sw = data.squeezeWallet;
  $('monitorMeta').textContent = `Tracking ${data.totalCalls} distinct calls across ${data.totalScans} live scans · Last scan: ${data.lastScanAt ? new Date(data.lastScanAt).toLocaleTimeString() : 'waiting…'}`;

  $('monitorSummary').innerHTML = `
    <div class="mon-stat">
      <span class="mon-stat-label">Live tape archive</span>
      <strong class="mon-stat-val">${lt.days || 0} day${lt.days === 1 ? '' : 's'} · ${lt.totalMb || 0} MB</strong>
      <span class="sub-val">${lt.latestDate ? `Latest ${lt.latestDate} (zero-proxy .jsonl.gz)` : 'Starting capture…'}</span>
    </div>
    <div class="mon-stat">
      <span class="mon-stat-label">Shadow Wallet S (15m Squeeze Surge)</span>
      <strong class="mon-stat-val">${sw ? `$${sw.equity.toFixed(0)} (${sw.roiPct >= 0 ? '+' : ''}${sw.roiPct}%)` : '—'}</strong>
      <span class="sub-val">${sw ? `${sw.totalTrades} closed · ${sw.openCount} open · ${sw.seenCandidates} surges seen (${sw.skippedLowScore} filtered)` : 'Initializing…'}</span>
    </div>
    <div class="mon-stat">
      <span class="mon-stat-label">Mean Reversion v2 baseline</span>
      <strong class="mon-stat-val">61.8% – 68.0%</strong>
      <span class="sub-val">Lower @ 12h on Trigger ready (68% if fund ≤ -0.35%)</span>
    </div>
  `;

  $('monitorBody').innerHTML = (data.indicators || [])
    .map((ind) => `
      <tr>
        <td>
          <div class="sym" style="font-size:12.5px">${ind.label}</div>
          <div class="sub-val">Expects ${ind.expectDir === 'UP' ? 'upward continuation' : 'cool-off / drop'}</div>
        </td>
        <td class="mon-num">${ind.totalCalls} <span class="sub-val">(${ind.pending} open)</span></td>
        <td>${fmtMonHorizon(ind.h1)}</td>
        <td>${fmtMonHorizon(ind.h4)}</td>
        <td>${fmtMonHorizon(ind.h12)}</td>
        <td class="sub-val">${ind.histNote}</td>
      </tr>
    `)
    .join('');

  const recent = data.recentCalls || [];
  if (!recent.length) {
    $('monitorRecentBody').innerHTML = `<tr><td colspan="9" class="empty-cell">No calls recorded yet — monitor updates automatically every 60s.</td></tr>`;
    return;
  }
  const fmtRet = (v) => (v === null || v === undefined ? '<span class="sub-val">—</span>' : `<span class="${v > 0 ? 'pos' : v < 0 ? 'neg' : ''}">${v > 0 ? '+' : ''}${v}%</span>`);
  $('monitorRecentBody').innerHTML = recent
    .map((c) => `
      <tr>
        <td class="sub-val">${new Date(c.openedAtMs).toLocaleTimeString()}</td>
        <td><strong>${c.symbol}</strong></td>
        <td class="sub-val">${c.key.replace(/^MR_/, 'MR · ')}</td>
        <td class="mon-num">${c.meta?.score ?? '—'}</td>
        <td class="mon-num">${fmtPrice(c.entryPrice)}</td>
        <td>${fmtRet(c.ret1hPct)}</td>
        <td>${fmtRet(c.ret4hPct)}</td>
        <td>${fmtRet(c.ret12hPct)}</td>
        <td class="sub-val"><span class="pos">+${c.maxUpPct || 0}%</span> / <span class="neg">${c.maxDropPct || 0}%</span></td>
      </tr>
    `)
    .join('');
}

// View switching (Live Scanner <-> Monitor <-> Paper Scorecard)
$('viewSwitcher').querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('viewSwitcher').querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    activeView = btn.dataset.view;
    $('scannerView').classList.toggle('hidden', activeView !== 'scanner');
    $('paperView').classList.toggle('hidden', activeView !== 'paper');
    $('monitorView').classList.toggle('hidden', activeView !== 'monitor');
    if (activeView === 'paper') fetchPaperScorecard();
    else if (activeView === 'monitor') fetchMonitor();
    setupPaperSyncTimer();
  });
});

if ($('refreshMonitorBtn')) {
  $('refreshMonitorBtn').addEventListener('click', () => fetchMonitor());
}

// Top-level wallet switcher (A / B / C / D / M)
$('walletSwitcher').querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => setActiveWallet(btn.dataset.wallet));
});

// Inline Live Tick / Closed 1m / Manual switcher inside Wallet C, D & E
$('execModeSwitcher')?.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => setExecMode(btn.dataset.exec));
});
$('p1SleeveSwitcher')?.querySelectorAll('[data-p1-sleeve]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeP1Sleeve = btn.dataset.p1Sleeve;
    if (latestPaperCardP1Raw) {
      latestPaperCardP1 = normalizeWalletP1(latestPaperCardP1Raw, activeP1Sleeve);
    }
    renderAbCompareBar();
    renderActiveWalletDetails();
  });
});
$('u1SleeveSwitcher')?.querySelectorAll('[data-u1-book]').forEach((btn) => {
  btn.addEventListener('click', () => {
    activeU1Book = btn.dataset.u1Book;
    if (latestPaperCardU1Raw) {
      latestPaperCardU1 = normalizeWalletU1(latestPaperCardU1Raw, activeU1Book);
    }
    renderAbCompareBar();
    renderActiveWalletDetails();
    refreshRiskForBook(activeU1Book);
  });
});
$('u1LbSort')?.addEventListener('change', (e) => {
  u1LbSortMode = e.target.value || 'equity';
  renderU1Leaderboard();
});
$('riskToggleBtn')?.addEventListener('click', () => {
  riskExpanded = !riskExpanded;
  const body = $('riskBody');
  const btn = $('riskToggleBtn');
  if (body) body.classList.toggle('hidden', !riskExpanded);
  if (btn) {
    btn.textContent = riskExpanded ? 'Hide radar' : 'Show radar';
    btn.setAttribute('aria-expanded', String(riskExpanded));
  }
});

let aLabTotalBooks = 0;
let aLabDetailState = { open: false, kind: null, id: null };

function escHtml(v) {
  return String(v ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
}

function explainALabBook(kind, b) {
  const id = String(b?.id || '');
  const exact = {
    VANILLA_MIRROR_BLIND: 'Copies every Wallet A entry exactly and lets it run blind with zero ML cuts. This is the control group used to measure whether the ML actually helps or hurts.',
    VANILLA_ML_MONITOR: 'Copies every Wallet A entry, then lets the ML watcher cut losers early if stop-loss risk hits 55%+ or funding/open interest flips against the trade. Compares directly against #35.',
    VANILLA_ML_24H_SURG: 'Same ML watcher as #36, but gives trades up to 24 hours with no break-even stop after the first target, so winning trades have more room to breathe.',
    CORE25_8_2X: 'Best isolated Wallet A rebuild: only enters high-conviction squeeze setups, crash bounces, and market-wide flush reversals at 8% per trade (2x leverage).',
    CORE25_PD_8_2X: 'Our flagship short-and-long combo (#30 plus shorting weak pump-and-dumps when crowd sentiment is fearful and green breadth stays above 25%).',
    CORE25_PD_10_2X: 'Same strategy as #31, sized slightly bigger at 10% per trade (2x leverage).',
    UNI_DR0_LIM1: 'Same entry setup as CORE25, but waits up to 4 hours for a 1% pullback limit order to get cheaper fees and a better entry price.',
    ML4_OBSERVER: 'Read-only student brain: watches a broad pool of signals, logs results, and trains itself over time without risking any simulated money.',
    FHI96_BEAR_WEATHER: 'Runs our proven 4-day failed-rally short ONLY when full bear weather is confirmed (Bitcoin under 50-day avg, 60%+ alts down, no stablecoin flood, calm volatility). Stays in cash during bull markets. 6Y test: $1,000 → $1,696 (67.6% win rate, 12.1% worst dip).',
    FHI96_MACRO_LIQ: 'Runs the same 4-day failed-rally short gated solely by macro liquidity (stablecoins <= +2%/30d and crypto vol not spiking). Compares head-to-head against #38. 6Y test: $1,000 → $1,995 (19.3% worst dip).',
    BEAST_UNIFIED: 'Non-competing 80/20 blend: $800 mirrors #31 CORE25 live gains/losses and $200 runs the #38 Bear Weather short sleeve on separate slots so neither steals trades from the other.',
    B_SIMPLE_3_96H: 'Simpler 3-rule upgrade (C-37/C-38/C-39 fixes): runs the 4-day failed-rally short for up to 96h (SL 25% / TP 20%) whenever 60%+ alts are down (30d), stablecoins <= +2% (30d), and DVOL 5d change <= +3. Drops BTC < 50d and Panic block. 6Y test (n=633): $1,000 → $2,307 (68.2% WR, PF 2.11, 11.4% DDw, SRm 1.20; 18M 1m exact 148/148; UNSEEN_224 flat $1,013).',
    L42_CTRL_VANILLA_ML: 'Full native 3040 copy of Vanilla A Control ($100×3x, 8h TP1→BE, 4-layer ML monitor + 15% SL cap) used as the head-to-head baseline for the port-3043 and R17/R18 theories (#43–#48).',
    L43_3043_C1_EARLY72_ML: 'Port-3043 C1_SL_SCORE72_EARLY on the COMPLETE 3040 engine (multi-venue live Spot/Perp CVD, OI, L2 book, 4-layer ML close-writer). Dual-tracks 0.12% parity & 0.40% honest cost + 2% SL overshoot.',
    L44_3043_C2_PREBOS68_ML: 'Port-3043 C2_HOLD_PRE_BOS_68 on the COMPLETE 3040 engine (above VWAP, UPTREND, OI>=1%, spotCVD>=10, perpCVD>=5, score>=68, full 4-layer ML). Dual-tracks 0.12% parity & 0.40% honest cost.',
    L45_3043_S1_EARLY72_ML: 'Port-3043 S1_SS_SCORE72_EARLY on the COMPLETE 3040 engine (below VWAP, air pocket or BOS down, spotCVD<=-6, shortScore>=72, full 4-layer ML). Dual-tracks 0.12% parity & 0.40% honest cost.',
    L46_3043_COMBO_R17_CLIFF: 'Combines port-3043 C1+C2+S1 with the OOS-verified R17 ex-funding settlement-cliff guard (defers Longs inside [ft-1m, ft+1m) when prior funding <= -5bp) on the full 3040 ML engine.',
    L47_R18_SUITE_R17_ML: 'Full 3040 Vanilla A + R18 15m proxy suite (H1 Vol-Compress RS Break, H2 Pullback Reclaim, H3 Neg-Fund Quiet Ignition, H4 SFP-Low Sweep) + R17 cliff guard + 4-layer ML.',
    L48_R18_FNG40_R17_ML: 'Same as #47, but R18 H1–H4 Long triggers only open when lagged Fear & Greed >= 40 (the R15/R18 rough-diamond regime check).',
    DN_N50_B1_CAP50_96: 'Delta-neutral Binance shadow (2.5x Classic two-wallet): LONG perp + SHORT margin spot when funding <= -50bp/8h and basis0 <= -1.0%. Exits on funding > -10bp/8h, 96h, spot +50% cap, or basis -15% stop. Live L2 fills + B100/B200/B365 APR ladder.',
    DN_N100_B1_CAP50_168: 'Higher-conviction twin of #49 (funding <= -100bp/8h, basis0 <= -1.0%, up to 168h). 2025–26 backtest: CAGR 23.3% / SRm 4.56 at B200+1.0% RT (0 single-bar gaps). Live L2 fills + B100/B200/B365 APR ladder.',
    DN_N50_B1_SP20_CAP50: 'Spread-guarded challenger for C-48: exact #49 rules plus live Binance spot bid-ask spread <= 20bp entry gate.',
    SLSS_CTRL_BLIND: 'Direct STRONG_LONG + STRONG_SHORT baseline control ($100×3x, market entry, 8h TP1→BE, raw SL, 0.40% RT). Compare directly against #53–#56.',
    SL_LIM15_SL12TP25_48H: 'Upgraded STRONG_LONG execution: waits up to 4h for a -1.5% pullback limit fill (0.25% RT), holds 48h with NO breakeven choke, wider SL 12% / TP 25%. 18M 1m: PF 0.94 → 2.00; 21–24 blind (n=21,975): PF 0.65 → 0.96.',
    SL_LIM15_FR_48H: 'Same as #53 plus skips STRONG_LONG when funding <= -2bp (18M 1m: PF 3.06, +6.25%, DD 2.93%; mixed in 21–24 blind, so live A/B decides).',
    SS_INV_LONG_8H_LIM10: 'Fixes STRONG_SHORT by flipping it to BUY LONG at a -1.0% pullback limit (4h wait, 8h NO-BE). 100% of STRONG_SHORT signals fire with zScore < 0; flipped LONG beat SHORT in all 6 years (21–24 PF 2.09 ex-22; 18M 1m PF 1.57).',
    SLSS_COMBO_EX_MEXC: 'Combines #53 (STRONG_LONG limit upgrade) + #55 (STRONG_SHORT flipped LONG) strictly excluding MEXC venues (live Wallet A ex-MEXC vastly beat MEXC on both sides).',
    V6B_CHAMPION_SHADOW: 'Trade Reviewer v6-B shadow paper engine (PAPER_SANDBOX, LIVE_TRADING=false): Walk-Forward Ridge+StumpGBDT ML Top25% LONG (1.0x Market in BTC Flush, 0.5x +0.75% 4-bar Buy-Stop in Calm) + SQ_BLEED SHORT (1.5x Market when BTC < EMA30d), 10 max slots, Pace2 (2/4h), flush-priority + seeded RND-Tie, 48h hold, live L2 book friction monitor.',
    V7_SNIPER_SHADOW: 'Trade Reviewer v7-A2-0 sniper shadow engine (PAPER_SANDBOX, LIVE_TRADING=false): CALM_L disabled — fires only FLUSH_L (1.0x Market) + SQ_BLEED (1.5x Market), 10 uncapped slots, Pace2 (2/4h), 15M OOS +80.9% REAL / +53.0% STRESS (MaxDD 22.1%, PF 1.21), 242 bps FLUSH_L / 132 bps SQ_BLEED friction ceilings.',
    INV8H_REVERSAL_SHADOW: 'Phase 218 INV_8H_LIM_0.5ATR reversal shadow engine (PAPER_SANDBOX, LIVE_TRADING=false): inverts STRONG_SHORT signals to BUY LONG via resting -0.5x ATR pullback limit (4h TTL), raw swing SL / TP2 (no breakeven choke), 8h max hold, 10% slot (10 max). 18M exact 1m: PF 3.22, WR 54.2%, Avg +4.02%, MaxDD 2.65% (427 bps breakeven ceiling).',
    M15_WA_CTRL: 'Fresh $1,000 native Wallet A mirror control starting simultaneously with the M15 veto challenger on the first automatic auto scan. Uses identical signals, 0.12% RT fees, 8h TP1→BE, 15% SL cap, and 4-layer ML monitor with zero extra veto. Native paper limits apply: no cash/margin cap, no max-open cap, no liquidation engine, and no funding accrual.',
    M15_WA_VETO30: 'Identical native Wallet A challenger that only vetoes new STRONG_SHORT and FLIP_SHORT entries when verified complete, fresh, non-fallback native -15% breadth is at least 30%. Invalid, stale, partial-source, or fallback breadth never vetoes and is logged. Note: flatBars uses the native 24h range proxy (Hyperliquid 0). SL_A and SL_B remain blocked until exact closed 1m spot/perp taker and BTC feeds exist.',
    M10_APEX_STBL_QV65: 'Pure funding-rate carry strategy (earns fees paid by crowded traders) scaled by stablecoin supply growth.',
    A20_FIX40_PLUS_M10_STBL_QV65: 'Unified flagship blend combining carry fees (90%) with the best Wallet A reversal strategy.',
    A20_FIX40_PLUS_UNION_A_Q08: 'Same unified blend as #28, paired with the Union-A sleeve.',
    A_REBORN_SS_INV_WATCH: 'Inverted-signal experiment: buys the opposite side whenever Wallet A fires a STRONG SHORT, testing whether the original short signal was backwards.'
  };
  if (exact[id]) return exact[id];
  if (kind === 'carry') return 'Multi-day funding carry and momentum blend running on 8-hour UTC rebalances with a $10,000 starting paper balance.';
  if (kind === 'core25') return 'Isolated paper test of the rebuilt CORE25 strategy rules using exact 1-minute Binance candles.';
  if (kind === 'vanilla') return 'Live side-by-side copy of Wallet A entries comparing blind exits against ML-assisted exits.';
  if (kind === 'beast') return 'Isolated paper test of the connected Beast Indicator System (Market Weather, multi-day context, overcrowding, and data quality).';
  if (kind === 'long3043') return 'Full native port-3040 Vanilla A-Control copy running port-3043 (C1/C2/S1) and R17/R18 theories with live multi-venue data and the 4-layer ML close-writer.';
  if (String(b?.label || '').includes('ML Exit')) return 'Tests letting a machine-learning exit model close weak A-Reborn trades early when stop risk spikes.';
  if (String(b?.label || '').includes('ARMOR')) return 'Later A-Reborn upgrade combining crash filters, tighter risk caps, trailing stops, and adaptive position sizing.';
  if (String(b?.label || '').includes('HYB V4')) return 'Combines a soft loss-cutting threshold with the stop-risk ML watcher for lower drawdowns.';
  if (String(b?.label || '').includes('MonV2')) return 'Tests the scale-free stop-risk ML watcher alongside A-Reborn sizing rules.';
  return 'Isolated paper challenger testing a specific Wallet A rule change with zero effect on your live or locked wallets.';
}

function exitReasonPlain(r) {
  const s = String(r || '');
  const map = {
    SL: 'Hit stop loss',
    SL_CAP_15: 'Hit 15% safety stop cap',
    TP: 'Hit profit target',
    TP1: 'Hit first profit target',
    TP2: 'Hit full profit target',
    TIME: 'Max hold time reached',
    M5_FLIP: 'Funding or open interest flipped',
    MON_V2_CUT: 'ML cut due to high stop risk',
    ML_MON_V2_CUT: 'ML cut due to high stop risk',
    DEAD_CUT_12H: 'Cut stagnant loser at 12 hours',
    FUND_BLEED: 'Cut due to heavy funding fees'
  };
  return map[s] || (s ? s.replace(/_/g, ' ') : 'Closed');
}

function closeALabDetailModal() {
  aLabDetailState = { open: false, kind: null, id: null };
  $('aLabDetailModal')?.classList.add('hidden');
}

function openALabDetailModal(kind, id) {
  aLabDetailState = { open: true, kind, id };
  renderALabDetailModal();
  $('aLabDetailModal')?.classList.remove('hidden');
}

function renderALabDetailModal() {
  if (!aLabDetailState.open || !latestALabSnap) return;
  const { kind, id } = aLabDetailState;
  const bucket = kind === 'carry'
    ? latestALabSnap.carryApex?.books
    : kind === 'core25'
      ? latestALabSnap.core25?.books
      : kind === 'vanilla'
        ? latestALabSnap.vanillaMl?.books
        : kind === 'beast'
          ? latestALabSnap.beast?.books
          : kind === 'long3043'
            ? latestALabSnap.longLab3043?.books
            : kind === 'dn'
              ? latestALabSnap.dnBasisCarry?.books
              : kind === 'slss'
                ? latestALabSnap.slSsExecLab?.books
                : kind === 'v6b'
                  ? latestALabSnap.v6bLab?.books
                  : kind === 'm15veto'
                  ? latestALabSnap.m15VetoLab?.books
                  : latestALabSnap.books;
  const b = bucket?.[id];
  if (!b) return;
  $('aLabDetailTitle').textContent = b.label || id;
  const started = kind === 'carry'
    ? latestALabSnap.carryApex?.startedAt
    : kind === 'core25'
      ? latestALabSnap.core25?.startedAt
      : kind === 'vanilla'
        ? latestALabSnap.vanillaMl?.startedAt
        : kind === 'beast'
          ? latestALabSnap.beast?.startedAt
          : kind === 'long3043'
            ? latestALabSnap.longLab3043?.startedAt
            : kind === 'dn'
              ? latestALabSnap.dnBasisCarry?.startedAt
              : kind === 'slss'
                ? latestALabSnap.slSsExecLab?.startedAt
                : kind === 'v6b'
                  ? latestALabSnap.v6bLab?.startedAt
                  : kind === 'm15veto'
                  ? latestALabSnap.m15VetoLab?.startedAt
                  : latestALabSnap.startedAt;
  const upd = kind === 'carry'
    ? latestALabSnap.carryApex?.lastUpdatedAt
    : kind === 'core25'
      ? latestALabSnap.core25?.lastRefreshAt
      : kind === 'vanilla'
        ? latestALabSnap.vanillaMl?.lastRefreshAt
        : kind === 'beast'
          ? latestALabSnap.beast?.lastRefreshAt
          : kind === 'long3043'
            ? latestALabSnap.longLab3043?.lastRefreshAt
            : kind === 'dn'
              ? latestALabSnap.dnBasisCarry?.lastRefreshAt
              : kind === 'slss'
                ? latestALabSnap.slSsExecLab?.lastRefreshAt
                : kind === 'v6b'
                  ? latestALabSnap.v6bLab?.lastRefreshAt
                  : kind === 'm15veto'
                  ? latestALabSnap.m15VetoLab?.lastRefreshAt
                  : latestALabSnap.lastUpdatedAt;
  $('aLabDetailSub').textContent = `${started ? `Started ${started.slice(0, 10)}` : 'Isolated paper wallet'}${upd ? ` · Updated ${new Date(upd).toLocaleTimeString()}` : ''}`;

  const eq = Number(b.equity ?? ((kind === 'carry' || kind === 'dn') ? 10000 : 1000));
  const roi = Number(b.roiPct ?? 0);
  const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
  const stats = [
    { lbl: 'Balance', val: `$${eq.toFixed(2)}`, cls: '' },
    { lbl: 'Profit / loss', val: `${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%`, cls: roiCls },
    { lbl: 'Worst dip', val: `${Number(b.maxDrawdownPct || 0).toFixed(2)}%`, cls: '' },
    { lbl: 'Open now', val: kind === 'carry' ? `${Number(b.openCarryLegs || 0)} legs / ${Number(b.openWaTrades || 0)} trades` : String(Number(b.openCount || 0)), cls: '' },
    { lbl: 'Closed trades', val: String(Number(kind === 'carry' ? (b.closedWaTrades || 0) : (b.closedCount || 0))), cls: '' }
  ];
  if (kind !== 'carry') {
    stats.push({ lbl: 'Win rate', val: b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—', cls: '' });
    stats.push({ lbl: 'Profit factor', val: b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—', cls: '' });
  } else {
    stats.push({ lbl: 'Funding earned', val: `$${Number(b.fundingPnlUsd || 0).toFixed(2)}`, cls: Number(b.fundingPnlUsd || 0) >= 0 ? 'pos' : 'neg' });
    stats.push({ lbl: 'Rebalances', val: String(Number(b.rebalances || 0)), cls: '' });
  }
  if (kind === 'vanilla' && id !== 'VANILLA_MIRROR_BLIND') {
    const sv = Number(b.netSavedPct || 0);
    stats.push({ lbl: 'Saved vs blind', val: `${sv >= 0 ? '+' : ''}${sv.toFixed(2)}%`, cls: sv > 0 ? 'pos' : sv < 0 ? 'neg' : '' });
    stats.push({ lbl: 'ML cuts', val: `${Number(b.machineExits || 0)} (${b.savedCount || 0} saved / ${b.cutWinnerCount || 0} early)`, cls: '' });
  }
  if (kind === 'core25' && b.m5Exits != null) {
    stats.push({ lbl: 'Early flip exits', val: String(Number(b.m5Exits || 0)), cls: '' });
  }
  if (kind === 'beast' && b.skippedByWeather != null) {
    stats.push({ lbl: 'Paused by weather', val: String(Number(b.skippedByWeather || 0)), cls: '' });
  }
  if (kind === 'long3043') {
    const hEq = Number(b.honestEquity040 ?? eq);
    const hRoi = Number(b.honestRoi040Pct ?? 0);
    stats.push({ lbl: 'Honest 0.40% bal', val: `$${hEq.toFixed(2)} (${hRoi >= 0 ? '+' : ''}${hRoi.toFixed(2)}%)`, cls: hRoi > 0 ? 'pos' : hRoi < 0 ? 'neg' : '' });
    stats.push({ lbl: 'Cliff deferred', val: `${Number(b.cliffDeferrals || 0)} (${Number(b.cliffFilled || 0)} filled)`, cls: '' });
    stats.push({ lbl: 'ML cuts / brain', val: `${Number(b.mlExits || 0)} · ${b.brainSource || 'warming'}`, cls: '' });
    if (b.skippedByFng) stats.push({ lbl: 'FNG<40 skipped', val: String(Number(b.skippedByFng || 0)), cls: '' });
  }
  if (kind === 'slss') {
    const hEq = Number(b.honestEquity040 ?? eq);
    stats.push({ lbl: 'Honest 0.40% bal', val: `$${hEq.toFixed(2)}`, cls: hEq > 1000 ? 'pos' : hEq < 1000 ? 'neg' : '' });
    stats.push({ lbl: 'Limits filled/exp', val: `${Number(b.filledLimits || 0)} / ${Number(b.expiredLimits || 0)}`, cls: '' });
  }
  if (kind === 'v6b') {
    stats.push({ lbl: 'Mode', val: `${b.mode || 'PAPER_SANDBOX'} (${b.LIVE_TRADING ? 'LIVE' : 'SAFE'})`, cls: b.LIVE_TRADING ? 'neg' : 'pos' });
    stats.push({ lbl: 'BTC Regime', val: b.regime || 'CALM', cls: b.regime === 'FLUSH' ? 'pos' : '' });
    stats.push({ lbl: 'Rolling RT Friction', val: `${Number(b.rollingRtFrictionBps ?? 0).toFixed(1)} bp`, cls: Number(b.rollingRtFrictionBps ?? 0) > 65 ? 'neg' : '' });
    stats.push({ lbl: 'Warmup', val: `${b.warmedUp ? 'READY' : 'WARMING'} (${Number(b.warmedSymbolsCount || 0)} syms)`, cls: b.warmedUp ? 'pos' : '' });
    stats.push({ lbl: 'Model', val: String(b.modelMeta?.month || b.modelMeta?.key || 'latest_live'), cls: '' });
    stats.push({ lbl: 'Circuit Breaker', val: b.circuitBreakerTripped ? `TRIPPED (${b.circuitBreakerReason || 'friction'})` : 'OK', cls: b.circuitBreakerTripped ? 'neg' : 'pos' });
  }
  if (kind === 'm15veto') {
    const cmp = latestALabSnap.m15VetoLab?.comparison || {};
    const lg = cmp.lastGate;
    stats.push({ lbl: 'Gross exposure', val: `$${Number(b.openNotionalUsd || 0).toFixed(0)} (${Number(b.grossExposurePct || 0).toFixed(1)}%)`, cls: '' });
    stats.push({ lbl: 'Last breadth', val: lg ? (lg.valid ? `${Number(lg.flushBreadthPct).toFixed(2)}% (${lg.activeCount})` : `No veto: ${lg.reason}`) : 'Waiting scan', cls: lg?.vetoActive ? 'neg' : '' });
    if (id === 'M15_WA_VETO30') {
      const dUsd = Number(cmp.deltaEquityUsd || 0);
      stats.push({ lbl: 'Delta vs ctrl', val: `${fmtUsdSigned(dUsd)} (${Number(cmp.exposureDiffPct || 0) >= 0 ? '+' : ''}${Number(cmp.exposureDiffPct || 0).toFixed(1)}% exp)`, cls: dUsd > 0 ? 'pos' : dUsd < 0 ? 'neg' : '' });
      stats.push({ lbl: 'Vetoed entries', val: `${Number(b.vetoedEntries || 0)} (${Number(b.vetoedCtrlMatched || 0)} matched ctrl)`, cls: '' });
      stats.push({ lbl: 'Invalid no-veto', val: `${Number(b.noVetoInvalidBreadthScans || 0)} scans / ${Number(b.noVetoInvalidShortCandidates || 0)} shorts`, cls: '' });
    }
  }
  if (kind === 'dn') {
    stats.push({ lbl: 'B200 / B365 bal', val: `$${Number(b.equityB200 || 10000).toFixed(0)} / $${Number(b.equityB365 || 10000).toFixed(0)}`, cls: '' });
    stats.push({ lbl: 'Maker B100 bal', val: `$${Number(b.equityMakerB100 || 10000).toFixed(2)}`, cls: Number(b.equityMakerB100 || 10000) >= 10000 ? 'pos' : 'neg' });
    stats.push({ lbl: 'Funding / borrow', val: `$${Number(b.fundingPnlUsd || 0).toFixed(2)} / -$${Number(b.borrowB100Usd || 0).toFixed(2)}`, cls: '' });
  }
  if (kind === 'reborn' && (b.monV2Exits || b.mlExits || b.softSlExits)) {
    stats.push({ lbl: 'ML / safety exits', val: String(Number(b.monV2Exits || 0) + Number(b.mlExits || 0) + Number(b.softSlExits || 0)), cls: '' });
  }

  // Open positions section
  let openHtml = '';
  if (kind === 'carry') {
    const legs = b.activeLegs || [];
    openHtml = legs.length
      ? `<div class="table-wrap"><table><thead><tr><th>Coin</th><th>Side</th><th class="num">Weight</th><th class="num">Entry</th><th class="num">Live</th></tr></thead><tbody>${
        legs.map((l) => `<tr><td><strong>${escHtml(l.sym)}</strong> <span class="sub-val">slot ${Number(l.slot) + 1}</span></td><td><span class="badge ${l.side === 'SHORT' ? 'badge-rose' : 'badge-emerald'}">${escHtml(l.side)}</span></td><td class="num">${Number(l.weightPct || 0).toFixed(2)}%</td><td class="num">${l.entryPrice > 0 ? fmtPrice(l.entryPrice) : '—'}</td><td class="num">${l.livePrice > 0 ? fmtPrice(l.livePrice) : '—'}</td></tr>`).join('')
      }</tbody></table></div>`
      : `<div class="alab-detail-empty">No open carry legs yet — waiting for the next 8-hour UTC rebalance.</div>`;
  } else if (kind === 'dn') {
    const ops = b.openPositions || [];
    openHtml = ops.length
      ? `<div class="table-wrap"><table><thead><tr><th>Coin</th><th class="num">Basis0 / r8h</th><th class="num">SpSpr</th><th class="num">Fund $</th><th class="num">Live B%</th><th class="num">MaxSp+</th></tr></thead><tbody>${
        ops.map((p) => `<tr><td><strong>${escHtml(p.sym)}</strong><div class="sub-val">${escHtml(p.fillSource || 'bookTicker')} · ${Number(p.holdHours || 0).toFixed(1)}h</div></td><td class="num">${Number(p.entryBasis0Pct || 0).toFixed(2)}% / ${Number(p.entryR8hBps || 0).toFixed(0)}bp</td><td class="num">${Number(p.entrySpotSpreadBps || 0).toFixed(1)}bp</td><td class="num pos">$${Number(p.fundingPnlUsd || 0).toFixed(2)}</td><td class="num">${Number(p.lastBasisPnlPct || 0).toFixed(2)}%</td><td class="num">+${Number(p.maxSpotUpPct || 0).toFixed(1)}%</td></tr>`).join('')
      }</tbody></table></div>`
      : `<div class="alab-detail-empty">No open DN legs right now. Waiting for MARGIN coin with r8h &amp; basis0 &le; -1.0%.</div>`;
  } else {
    const opens = b.openTrades || [];
    openHtml = opens.length
      ? `<div class="table-wrap"><table><thead><tr><th>Coin</th><th>Side / signal</th><th class="num">Entry</th><th class="num">Live</th><th class="num">Open PnL</th><th>Status</th></tr></thead><tbody>${
        opens.map((t) => {
          const ep = Number(t.entryPrice || 0);
          const lp = Number(t.lastPrice || t.livePrice || ep);
          const isS = String(t.direction || t.side || '').toUpperCase() === 'SHORT';
          const rawPct = t.unrealizedPnlPct ?? t.unrealizedPct ?? (ep > 0 ? (((isS ? (ep - lp) : (lp - ep)) / ep) * 100) : 0);
          const pct = Number(rawPct || 0);
          const pCls = pct > 0 ? 'pos' : pct < 0 ? 'neg' : '';
          const statusBits = [];
          if (t.healthStatus) statusBits.push(String(t.healthStatus).replace(/_/g, ' '));
          if (t.lastMonProb != null) statusBits.push(`${Math.round(Number(t.lastMonProb) * 100)}% stop risk`);
          if (t.tp1Filled) statusBits.push('TP1 filled');
          if (!statusBits.length) statusBits.push(t.entryTime ? `Opened ${new Date(t.entryTime).toLocaleTimeString()}` : 'Open');
          return `<tr><td><strong>${escHtml(t.symbol || t.sym || '—')}</strong></td><td><span class="badge ${isS ? 'badge-rose' : 'badge-emerald'}">${escHtml(t.direction || t.side || '—')}</span><div class="sub-val">${escHtml(String(t.state || t.signal || '').replace(/_/g, ' '))}</div></td><td class="num">${ep > 0 ? fmtPrice(ep) : '—'}</td><td class="num">${lp > 0 ? fmtPrice(lp) : '—'}</td><td class="num ${pCls}">${pct >= 0 ? '+' : ''}${pct.toFixed(2)}%</td><td class="sub-val">${escHtml(statusBits.join(' · '))}</td></tr>`;
        }).join('')
      }</tbody></table></div>`
      : `<div class="alab-detail-empty">No open positions right now. This wallet is waiting for a trade setup that matches its rules.</div>`;
  }

  // Pending limits section (if any)
  const pends = b.pendingLimits || [];
  const pendHtml = pends.length
    ? `<div class="alab-detail-section"><h4>Waiting limit orders (${pends.length})</h4><div class="table-wrap"><table><thead><tr><th>Coin</th><th>Side</th><th class="num">Target price</th><th>Expires</th></tr></thead><tbody>${
      pends.map((p) => `<tr><td><strong>${escHtml(p.symbol || '—')}</strong></td><td>${escHtml(p.direction || '—')}</td><td class="num">${p.limitPrice > 0 ? fmtPrice(p.limitPrice) : '—'}</td><td class="sub-val">${p.expiresAtMs ? new Date(p.expiresAtMs).toLocaleTimeString() : '—'}</td></tr>`).join('')
    }</tbody></table></div></div>`
    : '';

  // Closed trades / recent events section
  let closedHtml = '';
  if (kind === 'carry') {
    const evs = b.recentEvents || [];
    closedHtml = evs.length
      ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Event</th></tr></thead><tbody>${
        evs.map((ev) => `<tr><td class="sub-val">${ev.time ? new Date(ev.time).toLocaleString() : '—'}</td><td>${escHtml(ev.msg || ev.message || JSON.stringify(ev))}</td></tr>`).join('')
      }</tbody></table></div>`
      : `<div class="alab-detail-empty">No rebalance events recorded yet.</div>`;
  } else if (kind === 'dn') {
    const cls = b.recentClosed || [];
    closedHtml = cls.length
      ? `<div class="table-wrap"><table><thead><tr><th>Coin</th><th>Why</th><th class="num">Fund / Bor / Fee</th><th class="num">B100 Net</th><th class="num">B200 / B365</th></tr></thead><tbody>${
        cls.map((t) => {
          const v = Number(t.netB100Usd || 0);
          return `<tr><td><strong>${escHtml(t.sym)}</strong><div class="sub-val">${Number(t.holdHours || 0).toFixed(1)}h · L2:${t.l2Slip1kBps ?? '—'}bp</div></td><td>${escHtml(t.reason || '—')}</td><td class="num sub-val">$${Number(t.fundingPnlUsd || 0).toFixed(2)} / -$${Number(t.bor100Usd || 0).toFixed(2)} / -$${Number(t.feeRtUsd || 0).toFixed(2)}</td><td class="num ${v >= 0 ? 'pos' : 'neg'}">${fmtUsdSigned(v)}</td><td class="num sub-val">${fmtUsdSigned(Number(t.netB200Usd || 0))} / ${fmtUsdSigned(Number(t.netB365Usd || 0))}</td></tr>`;
        }).join('')
      }</tbody></table></div>`
      : `<div class="alab-detail-empty">No closed DN trades yet.</div>`;
    const cands = latestALabSnap.dnBasisCarry?.lastCandidates || [];
    if (cands.length) {
      closedHtml += `<div class="alab-detail-section" style="margin-top:12px"><h4>Live DN candidates (top negative-funding margin coins)</h4><div class="table-wrap"><table><thead><tr><th>Coin</th><th class="num">r8h</th><th class="num">Basis0</th><th class="num">SpSpr</th><th class="num">pQv24</th><th>Status</th></tr></thead><tbody>${
        cands.map((c) => `<tr><td><strong>${escHtml(c.sym)}</strong> <span class="sub-val">${c.ivH}h</span></td><td class="num">${Number(c.r8hBps).toFixed(1)}bp</td><td class="num">${Number(c.basis0Pct).toFixed(2)}%</td><td class="num">${Number(c.spotSpreadBps).toFixed(1)}bp</td><td class="num">$${Number(c.perpQv24M).toFixed(1)}M</td><td class="sub-val">${c.eligibleSp20 ? 'PASS SP20' : c.eligibleN50 ? 'PASS N50' : 'WATCH'}</td></tr>`).join('')
      }</tbody></table></div></div>`;
    }
  } else {
    const cls = b.recentClosed || b.recentClosedTrades || [];
    closedHtml = cls.length
      ? `<div class="table-wrap"><table><thead><tr><th>Coin</th><th>Side</th><th>Why it closed</th><th class="num">Result</th><th class="num">Closed</th></tr></thead><tbody>${
        cls.map((t) => {
          const pnl = Number(t.netPnlPct ?? t.pnlPct ?? 0);
          const usd = t.netPnlUsd ?? t.pnlUsd;
          const pCls = pnl > 0 ? 'pos' : pnl < 0 ? 'neg' : '';
          const vsBlind = t.savedVsBlindPct != null ? `<div class="sub-val">vs blind: ${t.savedVsBlindPct >= 0 ? '+' : ''}${Number(t.savedVsBlindPct).toFixed(2)}%</div>` : '';
          return `<tr><td><strong>${escHtml(t.symbol || '—')}</strong></td><td>${escHtml(t.direction || '—')}</td><td>${escHtml(exitReasonPlain(t.exitReason))}${vsBlind}</td><td class="num ${pCls}">${pnl >= 0 ? '+' : ''}${pnl.toFixed(2)}%${usd != null ? `<div class="sub-val">${fmtUsdSigned(Number(usd))}</div>` : ''}</td><td class="sub-val num">${t.exitTime ? new Date(t.exitTime).toLocaleDateString() : '—'}</td></tr>`;
        }).join('')
      }</tbody></table></div>`
      : `<div class="alab-detail-empty">No closed trades yet. Once a position hits a target, stop loss, ML cut, or time limit, it will appear here.</div>`;
  }

  let extraHtml = '';
  if (kind === 'm15veto' && id === 'M15_WA_VETO30') {
    const vEvs = b.recentVetoEvents || [];
    const iEvs = b.recentInvalidBreadthEvents || [];
    extraHtml = `<div class="alab-detail-section"><h4>Recent vetoed short entries (${Number(b.vetoedEntries || 0)} unique / ${Number(b.vetoedSignalTicks || 0)} ticks)</h4>${
      vEvs.length
        ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Coin</th><th>Signal</th><th class="num">M15 %</th><th>Ctrl opened?</th></tr></thead><tbody>${
          vEvs.map((v) => `<tr><td class="sub-val">${v.iso ? new Date(v.iso).toLocaleTimeString() : '—'}</td><td><strong>${escHtml(v.symbol)}</strong></td><td>${escHtml(String(v.state || '').replace(/_/g, ' '))}</td><td class="num">${Number(v.flushBreadthPct || 0).toFixed(2)}%</td><td>${v.matchedCtrlOpen ? '<span class="badge badge-rose">Yes</span>' : 'No'}</td></tr>`).join('')
        }</tbody></table></div>`
        : `<div class="alab-detail-empty">No short entries vetoed yet (requires complete fresh 5/5 perp venues and -15% breadth &ge; 30%).</div>`
    }</div><div class="alab-detail-section"><h4>Invalid-breadth no-veto log (${Number(b.noVetoInvalidBreadthScans || 0)} scans)</h4>${
      iEvs.length
        ? `<div class="table-wrap"><table><thead><tr><th>Time</th><th>Reason</th><th class="num">Shorts passed</th><th>Missing</th></tr></thead><tbody>${
          iEvs.map((ev) => `<tr><td class="sub-val">${ev.iso ? new Date(ev.iso).toLocaleTimeString() : '—'}</td><td>${escHtml(ev.reason || '—')}</td><td class="num">${Number(ev.shortCandidatesNotVetoed || 0)}</td><td class="sub-val">${escHtml((ev.missingVenues || []).join(', ') || '—')}</td></tr>`).join('')
        }</tbody></table></div>`
        : `<div class="alab-detail-empty">No invalid-breadth scans logged yet.</div>`
    }</div>`;
  }

  $('aLabDetailBody').innerHTML = `
    <div>
      <p class="alab-detail-note">${escHtml(explainALabBook(kind, b))}</p>
      <p class="alab-detail-rule">Rules: ${escHtml(b.rules || '—')}</p>
    </div>
    <div class="alab-detail-stats">${stats.map((s) => `<div class="alab-stat"><div class="alab-stat-lbl">${escHtml(s.lbl)}</div><div class="alab-stat-val ${s.cls}">${escHtml(s.val)}</div></div>`).join('')}</div>
    <div class="alab-detail-section"><h4>Open positions right now</h4>${openHtml}</div>
    ${pendHtml}
    <div class="alab-detail-section"><h4>${kind === 'carry' ? 'Recent activity' : 'Recent closed trades'}</h4>${closedHtml}</div>
    ${extraHtml}
  `;
}

$('aLabDetailCloseBtn')?.addEventListener('click', closeALabDetailModal);
$('aLabDetailModal')?.addEventListener('click', (e) => {
  if (e.target === $('aLabDetailModal')) closeALabDetailModal();
});

let beastDiaryOpen = false;
$('beastLogToggleBtn')?.addEventListener('click', () => {
  beastDiaryOpen = !beastDiaryOpen;
  $('beastDiaryBody')?.classList.toggle('hidden', !beastDiaryOpen);
  const btn = $('beastLogToggleBtn');
  if (btn) {
    btn.textContent = beastDiaryOpen ? 'Hide diary' : 'Show diary';
    btn.setAttribute('aria-expanded', String(beastDiaryOpen));
  }
});

$('aLabToggleBtn')?.addEventListener('click', () => {
  aLabExpanded = !aLabExpanded;
  const body = $('aLabBody');
  const btn = $('aLabToggleBtn');
  if (body) body.classList.toggle('hidden', !aLabExpanded);
  if (btn) {
    btn.textContent = aLabExpanded ? 'Hide books' : `Show ${aLabTotalBooks || 40} books`;
    btn.setAttribute('aria-expanded', String(aLabExpanded));
  }
});

function renderALabCard() {
  const card = $('aLabCard');
  if (!card || !latestALabSnap?.books) return;
  card.classList.remove('hidden');
  const rows = Object.values(latestALabSnap.books);
  const sumEl = $('aLabSummaryLine');
  if (sumEl) {
    const pro = latestALabSnap.books.A_REBORN_PRO || rows[0];
    const openTot = rows.reduce((s, b) => s + Number(b.openCount || 0), 0);
    const closedTot = rows.reduce((s, b) => s + Number(b.closedCount || 0), 0);
    const proEq = Number(pro?.equity ?? 1000).toFixed(2);
    const proRoi = Number(pro?.roiPct ?? 0);
    const brUni = Number(latestALabSnap.lastBreadthUniverse || 0);
    const brTxt = latestALabSnap.lastBreadthPct != null ? ` · br ${latestALabSnap.lastBreadthPct}%${brUni > 0 ? ` (${brUni})` : ''}` : '';
    sumEl.textContent = `PRO $${proEq} (${proRoi >= 0 ? '+' : ''}${proRoi.toFixed(2)}%) · ${openTot} open · ${closedTot} closed${brTxt} · ${Number(latestALabSnap.lastSkippedTradFi || 0)} TradFi blocked`;
  }
  const tb = $('aLabTableBody');
  if (tb) {
    const existingRows = rows.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const cfgParts = [
        `${b.maxOpen || 10}s`,
        b.compPct > 0 ? `${b.compPct}% comp` : '$100 fix',
        `${Number(b.leverage || 1).toFixed(1)}×`
      ];
      if (b.cdHrs > 0) cfgParts.push(`Cd${b.cdHrs}h`);
      if (b.tpLongCapPct > 0) cfgParts.push(`TP+${b.tpLongCapPct}%`);
      if (b.slAtr > 6) cfgParts.push(`SL${b.slAtr}/${b.slCapPct}%`);
      if (b.physSized) cfgParts.push('Phys');
      if (b.skipBrPct > 0) cfgParts.push(`br<${b.skipBrPct}`);
      if (b.minFlushPct > 0) cfgParts.push(`fl≥${b.minFlushPct}`);
      if (b.maxCapChg24Pct != null) cfgParts.push(`≤${b.maxCapChg24Pct}%`);
      if (b.rankMode === 'chg_asc') cfgParts.push('chg↑');
      if (b.maxCapPerDay > 0) cfgParts.push(`${b.maxCapPerDay}C/d`);
      if (b.capWeight != null && b.capWeight < 1) cfgParts.push(`CAP.${Math.round(b.capWeight * 10)}`);
      else if (b.minFlushPct > 0 && b.maxCapChg24Pct != null) cfgParts.push('CAP=FS');
      if (b.fundBleedCutPct > 0) cfgParts.push(`fCut${b.fundBleedCutPct}`);
      if (b.useProxyCvd) cfgParts.push('Proxy');
      if (b.skipFsFlushPct > 0) cfgParts.push(`noFS≥${b.skipFsFlushPct}`);
      if (b.ssInvLong48) cfgParts.push(`SSi≥${b.ssInvMinFundBps}bp`);
      if (b.pass25Atr) cfgParts.push('P25');
      if (b.armorSizing) cfgParts.push('Armor');
      else if (b.convictionTilt) cfgParts.push('Tilt');
      if (b.hybridMonV2 && b.softSlFrac > 0) cfgParts.push(`Hyb${Math.round(b.softSlFrac * 100)}`);
      else if (b.useMonV2) cfgParts.push('MonV2');
      if (b.trailArmPct > 0) cfgParts.push(`Tr${b.trailArmPct}/${b.trailLockPct}`);
      if (b.red72Extend) cfgParts.push('R72');
      if (b.mlExitCapLogit) cfgParts.push('LogSL35');
      if (b.ddBrakeHigh > 0) cfgParts.push(b.braking ? 'Brk ON' : 'Brk');
      const sp = b.sprt || {};
      const ep = b.eProcess || {};
      const sprtCls = sp.status === 'PROMOTE' ? 'pos' : (sp.status === 'KILL' ? 'neg' : 'sub-val');
      const sprtTxt = sp.status === 'WARMING_UP' || !sp.status
        ? `warm (${Number(sp.nDays || 0)}d)`
        : `${sp.llr >= 0 ? '+' : ''}${Number(sp.llr || 0).toFixed(2)}`;
      const sprtTitle = sp.status
        ? `Lagged-σ ±4σ SPRT: ${sp.status} (${sp.nDays || 0}d, bounds [${sp.lowerBound}, +${sp.upperBound}]${sp.annualizedSr != null ? `, SR ${sp.annualizedSr}` : ''}) · WSR E-Process: ${ep.value ?? 1}× / ${ep.thresh ?? 20}× (${ep.status || 'WARMING_UP'})`
        : 'Sequential test warming up';
      const liqCls = Number(b.liquidations || 0) > 0 ? 'neg' : '';
      return `<tr data-alab-kind="reborn" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${cfgParts.join(' · ')}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${Number(b.openCount || 0)} / ${Number(b.pendingLimitCount || 0)}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${Number(b.winRatePct || 0).toFixed(1)}%</td>`
        + `<td class="num">${Number(b.profitFactor || 0).toFixed(2)}</td>`
        + `<td class="num ${sprtCls}" title="${sprtTitle}">${sprtTxt}</td>`
        + `<td class="num ${liqCls}">${Number(b.liquidations || 0)}</td>`
        + `</tr>`;
    }).join('');
    const carryBooks = latestALabSnap.carryApex?.books ? Object.values(latestALabSnap.carryApex.books) : [];
    const carryRows = carryBooks.map((cb) => {
      const eq = Number(cb.equity ?? 10000);
      const roi = Number(cb.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const cfgParts = [
        `8h×6s`,
        `$${Math.round((cb.startBalance || 10000) / 1000)}k base`,
        `${Math.round(Number(cb.carryWeight ?? 1) * 100)}% carry`,
        `exp ${Number(cb.grossExposure || 0).toFixed(2)}×`,
      ];
      if (cb.stablesScale != null && cb.stablesScale < 1) cfgParts.push(`STBL ${cb.stablesScale}×`);
      if (cb.rebalances > 0) cfgParts.push(`reb ${cb.rebalances}`);
      const nextIso = latestALabSnap.carryApex?.nextRebalanceAt
        ? latestALabSnap.carryApex.nextRebalanceAt.slice(11, 16) + 'Z'
        : '—';
      const sprtTxt = cb.leakCount > 0 ? `LEAK ${cb.leakCount}` : `next ${nextIso}`;
      const sprtCls = cb.leakCount > 0 ? 'neg' : 'sub-val';
      const openTxt = `${Number(cb.openCarryLegs || 0)}L / ${Number(cb.openWaTrades || 0)}W`;
      return `<tr data-alab-kind="carry" data-alab-id="${escHtml(cb.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(cb.label)}">`
        + `<td title="Click for details · ${String(cb.rules || '').replace(/"/g, '&quot;')}"><strong>${cb.label}</strong></td>`
        + `<td class="sub-val">${cfgParts.join(' · ')}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(cb.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${openTxt}</td>`
        + `<td class="num">${Number(cb.closedWaTrades || 0)} (${Number(cb.tpHits || 0)}T/${Number(cb.slHits || 0)}S)</td>`
        + `<td class="num">${Number(cb.fundingEvents || 0)} fd</td>`
        + `<td class="num">$${Number(cb.fundingPnlUsd || 0).toFixed(2)}</td>`
        + `<td class="num ${sprtCls}" title="Max gross exposure ${Number(cb.maxGrossExposure || 0).toFixed(4)}x · Next 8h UTC rebalance ${latestALabSnap.carryApex?.nextRebalanceAt || ''}">${sprtTxt}</td>`
        + `<td class="num">${Number(cb.longKills || 0)}</td>`
        + `</tr>`;
    }).join('');
    const core25Books = latestALabSnap.core25?.books ? Object.values(latestALabSnap.core25.books) : [];
    const core25Rows = core25Books.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const openTxt = b.pendingCount > 0 ? `${b.openCount} (${b.pendingCount}L)` : String(Number(b.openCount || 0));
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const statusTxt = b.observer
        ? `ML ${Number(latestALabSnap.core25?.mlBrain?.readyCount || 0)}/25`
        : (b.limitFilled || b.limitExpired ? `${b.limitFilled}F/${b.limitExpired}X` : '1m parity');
      const openSyms = (b.openTrades || []).map((t) => `${t.symbol} ${t.direction}`).join(', ');
      return `<tr data-alab-kind="core25" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}${openSyms ? ` · Open: ${openSyms}` : ''}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${b.rules}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${openTxt}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num sub-val">${statusTxt}</td>`
        + `<td class="num">${Number(b.m5Exits || 0)}</td>`
        + `</tr>`;
    }).join('');
    const vanillaMlBooks = latestALabSnap.vanillaMl?.books ? Object.values(latestALabSnap.vanillaMl.books) : [];
    const vanillaMlRows = vanillaMlBooks.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const savedTxt = b.id === 'VANILLA_MIRROR_BLIND'
        ? `ML ${Number(latestALabSnap.vanillaMl?.mlBrain?.readyCount || 0)}/25`
        : `${b.netSavedPct >= 0 ? '+' : ''}${Number(b.netSavedPct || 0).toFixed(1)}% (${b.savedCount}S/${b.cutWinnerCount}C)`;
      const savedCls = b.id === 'VANILLA_MIRROR_BLIND' ? 'sub-val' : (b.netSavedPct > 0 ? 'pos' : b.netSavedPct < 0 ? 'neg' : 'sub-val');
      const openDetails = (b.openTrades || []).map((t) => `${t.symbol} ${t.direction}${t.lastMonProb != null ? ` pSL=${(t.lastMonProb * 100).toFixed(0)}%` : ''}`).join(', ');
      return `<tr data-alab-kind="vanilla" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}${openDetails ? ` · Open: ${openDetails}` : ''}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${b.rules}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${Number(b.openCount || 0)}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num ${savedCls}">${savedTxt}</td>`
        + `<td class="num">${Number(b.machineExits || 0)}</td>`
        + `</tr>`;
    }).join('');
    const beastBooks = latestALabSnap.beast?.books ? Object.values(latestALabSnap.beast.books) : [];
    const beastRows = beastBooks.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const wObj = latestALabSnap.beast?.weather;
      const wShort = wObj?.weather || 'WAIT';
      const allow = !wObj ? false : (b.mode === 'MACRO_LIQ'
        ? ((wObj.metrics?.stablesChg30dPct ?? 0) <= 2 && (wObj.metrics?.dvolChg5 ?? 0) <= 3)
        : (b.mode === 'SIMPLE_3' ? Boolean(wObj.simpleShortAllowed) : Boolean(wObj.shortAllowed)));
      const statusTxt = !wObj ? 'warming' : (allow ? `${wShort} ON` : `${wShort} OFF`);
      const statusCls = allow ? 'pos' : 'sub-val';
      return `<tr data-alab-kind="beast" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${b.rules}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${Number(b.openCount || 0)}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num ${statusCls}">${statusTxt}</td>`
        + `<td class="num">${Number(b.skippedByWeather || 0)}</td>`
        + `</tr>`;
    }).join('');
    const long3043Books = latestALabSnap.longLab3043?.books ? Object.values(latestALabSnap.longLab3043.books) : [];
    const long3043Rows = long3043Books.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const hEq = Number(b.honestEquity040 ?? eq);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const hCls = hEq > 1000 ? 'pos' : hEq < 1000 ? 'neg' : 'sub-val';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const openTxt = b.pendingCliffCount > 0 ? `${Number(b.openCount || 0)} (${b.pendingCliffCount}C)` : String(Number(b.openCount || 0));
      const fngTag = latestALabSnap.longLab3043?.lastFng != null ? ` · FNG ${latestALabSnap.longLab3043.lastFng}` : '';
      return `<tr data-alab-kind="long3043" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}${fngTag}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${b.rules}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${openTxt}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num ${hCls}" title="Honest 0.40% RT + 2.0% SL overshoot equity">0.40: $${hEq.toFixed(0)}</td>`
        + `<td class="num">${Number(b.mlExits || 0)}</td>`
        + `</tr>`;
    }).join('');
    const dnBooks = latestALabSnap.dnBasisCarry?.books ? Object.values(latestALabSnap.dnBasisCarry.books) : [];
    const dnRows = dnBooks.map((b) => {
      const eq = Number(b.equity ?? 10000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      return `<tr data-alab-kind="dn" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${b.rules}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${Number(b.openCount || 0)}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num sub-val" title="B200 / B365 APR stress equity">B2:${Number(b.equityB200 || 10000).toFixed(0)}</td>`
        + `<td class="num sub-val" title="Funding earned USD">F:$${Number(b.fundingPnlUsd || 0).toFixed(1)}</td>`
        + `</tr>`;
    }).join('');
    const slssBooks = latestALabSnap.slSsExecLab?.books ? Object.values(latestALabSnap.slSsExecLab.books) : [];
    const slssRows = slssBooks.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const hEq = Number(b.honestEquity040 ?? eq);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const hCls = hEq > 1000 ? 'pos' : hEq < 1000 ? 'neg' : 'sub-val';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const openTxt = b.pendingCount > 0 ? `${Number(b.openCount || 0)} (${b.pendingCount}L)` : String(Number(b.openCount || 0));
      return `<tr data-alab-kind="slss" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${String(b.rules || '').replace(/"/g, '&quot;')}"><strong>${b.label}</strong></td>`
        + `<td class="sub-val">${b.rules}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${openTxt}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num ${hCls}" title="Honest 0.40% RT + 2.0% SL overshoot equity">0.40: $${hEq.toFixed(0)}</td>`
        + `<td class="num sub-val" title="Filled / expired pullback limits">${Number(b.filledLimits || 0)}/${Number(b.expiredLimits || 0)}</td>`
        + `</tr>`;
    }).join('');
    const v6bBooks = latestALabSnap.v6bLab?.books ? Object.values(latestALabSnap.v6bLab.books) : [];
    const v6bRows = v6bBooks.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const openTxt = b.pendingCount > 0 ? `${Number(b.openCount || 0)} (${b.pendingCount}S)` : String(Number(b.openCount || 0));
      const fric = Number(b.rollingRtFrictionBps ?? 0);
      const fricCls = b.circuitBreakerTripped || fric > 65 ? 'neg' : 'sub-val';
      const statusTxt = b.circuitBreakerTripped ? 'TRIPPED' : `${b.regime || 'CALM'} · ${b.warmedUp ? 'RDY' : 'WRM'}`;
      return `<tr data-alab-kind="v6b" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${escHtml(b.rules || '')}"><strong>${escHtml(b.label)}</strong></td>`
        + `<td class="sub-val">${escHtml(b.rules || '')}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${openTxt}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num ${fricCls}" title="Rolling 25-trade RT friction bps">${fric.toFixed(1)} bp</td>`
        + `<td class="num sub-val" title="BTC regime & warmup status">${escHtml(statusTxt)}</td>`
        + `</tr>`;
    }).join('');
    const m15Lab = latestALabSnap.m15VetoLab;
    const m15Books = m15Lab?.books ? Object.values(m15Lab.books) : [];
    const m15Cmp = m15Lab?.comparison || {};
    const m15Rows = m15Books.map((b) => {
      const eq = Number(b.equity ?? 1000);
      const roi = Number(b.roiPct ?? 0);
      const roiCls = roi > 0 ? 'pos' : roi < 0 ? 'neg' : '';
      const wrTxt = b.winRatePct != null ? `${Number(b.winRatePct).toFixed(1)}%` : '—';
      const pfTxt = b.profitFactor != null ? Number(b.profitFactor).toFixed(2) : '—';
      const isVeto = b.id === 'M15_WA_VETO30';
      const dUsd = Number(m15Cmp.deltaEquityUsd || 0);
      const col10 = !m15Lab?.initialized
        ? 'Waiting'
        : isVeto
          ? `Δ ${fmtUsdSigned(dUsd)}`
          : 'Control';
      const col10Cls = isVeto && m15Lab?.initialized ? (dUsd > 0 ? 'pos' : dUsd < 0 ? 'neg' : 'sub-val') : 'sub-val';
      const col11 = isVeto
        ? `v:${Number(b.vetoedEntries || 0)}/${Number(b.vetoedCtrlMatched || 0)} inv:${Number(b.noVetoInvalidBreadthScans || 0)}`
        : `exp:${Number(b.grossExposurePct || 0).toFixed(0)}%`;
      return `<tr data-alab-kind="m15veto" data-alab-id="${escHtml(b.id)}" tabindex="0" role="button" aria-label="View details for ${escHtml(b.label)}">`
        + `<td title="Click for details · ${escHtml(b.rules || '')}"><strong>${escHtml(b.label)}</strong></td>`
        + `<td class="sub-val">${escHtml(b.rules || '')}</td>`
        + `<td class="num">$${eq.toFixed(2)}</td>`
        + `<td class="num ${roiCls}">${roi >= 0 ? '+' : ''}${roi.toFixed(2)}%</td>`
        + `<td class="num">${Number(b.maxDrawdownPct || 0).toFixed(2)}%</td>`
        + `<td class="num">${Number(b.openCount || 0)}</td>`
        + `<td class="num">${Number(b.closedCount || 0)}</td>`
        + `<td class="num">${wrTxt}</td>`
        + `<td class="num">${pfTxt}</td>`
        + `<td class="num ${col10Cls}" title="Control vs M15 veto equity delta">${escHtml(col10)}</td>`
        + `<td class="num sub-val" title="Unique vetoed / matched ctrl / invalid-breadth scans (or gross exposure on ctrl)">${escHtml(col11)}</td>`
        + `</tr>`;
    }).join('');
    aLabTotalBooks = rows.length + carryBooks.length + core25Books.length + vanillaMlBooks.length + beastBooks.length + long3043Books.length + dnBooks.length + slssBooks.length + v6bBooks.length + m15Books.length;
    const togBtn = $('aLabToggleBtn');
    if (togBtn && !aLabExpanded) togBtn.textContent = `Show ${aLabTotalBooks} books`;
    tb.innerHTML = existingRows + carryRows + core25Rows + vanillaMlRows + beastRows + long3043Rows + dnRows + slssRows + v6bRows + m15Rows;
    tb.querySelectorAll('tr[data-alab-id]').forEach((tr) => {
      const openFn = () => openALabDetailModal(tr.dataset.alabKind, tr.dataset.alabId);
      tr.addEventListener('click', openFn);
      tr.addEventListener('keydown', (e) => {
        if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); openFn(); }
      });
    });
    if (aLabDetailState.open) renderALabDetailModal();
  }
  // Render Beast Market Weather traffic-light card
  const wCard = $('beastWeatherCard');
  if (wCard && latestALabSnap.beast) {
    wCard.classList.remove('hidden');
    const bw = latestALabSnap.beast;
    const w = bw.weather;
    const pill = $('beastWeatherPill');
    const sum = $('beastWeatherSummary');
    const met = $('beastWeatherMetrics');
    const diary = $('beastDiaryBody');
    if (pill) {
      const lbl = w ? `${w.weather}${w.shortAllowed ? ' · #38 ON' : (w.simpleShortAllowed ? ' · #41 ON (#38 paused)' : ' · Shorts paused')}` : 'Warming up';
      pill.textContent = lbl;
      pill.className = `badge ${(w?.shortAllowed || w?.simpleShortAllowed) ? 'badge-emerald' : (w?.weather === 'PANIC' ? 'badge-rose' : 'badge-slate')}`;
    }
    if (sum) sum.textContent = w?.summaryPlain || 'First weather refresh runs within ~45 seconds of server start.';
    if (met && w?.metrics) {
      const m = w.metrics;
      const items = [
        m.btcVs50dPct != null ? `Bitcoin vs 50d avg: <strong>${m.btcVs50dPct >= 0 ? '+' : ''}${m.btcVs50dPct}%</strong>` : '',
        m.altBear30dPct != null ? `Alts down (30d): <strong>${m.altBear30dPct}%</strong>` : '',
        m.stablesChg30dPct != null ? `Stablecoins (30d): <strong>${m.stablesChg30dPct >= 0 ? '+' : ''}${m.stablesChg30dPct}%</strong>` : '',
        m.dvol != null ? `Crypto vol (DVOL): <strong>${m.dvol}</strong>${m.dvolChg5 != null ? ` (${m.dvolChg5 >= 0 ? '+' : ''}${m.dvolChg5} / 5d)` : ''}` : '',
        m.y10Chg20 != null ? `10Y yield (20d): <strong>${m.y10Chg20 >= 0 ? '+' : ''}${m.y10Chg20}</strong>${bw.tenYearHalfSizeActive ? ' (half-size alert)' : ''}` : '',
        m.fng != null ? `Fear & Greed: <strong>${m.fng}</strong>` : '',
        bw.lastCandidatesChecked ? `Scanned: <strong>${bw.lastCandidatesChecked}/${bw.lastUniverseSize || bw.lastCandidatesChecked} coins</strong> (${bw.lastPrefilterPassed || 0} FHI96 triggers)` : '',
        bw.lastPrefilterPassed ? `Data check: <strong>${bw.dataQualitySummary?.full || 0} full / ${bw.dataQualitySummary?.partial || 0} partial / ${bw.dataQualitySummary?.thin || 0} thin</strong>` : ''
      ].filter(Boolean);
      met.innerHTML = items.map((s) => `<span>${s}</span>`).join('');
    }
    if (diary) {
      const logs = bw.decisionLog || [];
      diary.innerHTML = logs.length
        ? logs.map((l) => `<div class="beast-diary-row"><span class="beast-diary-time">${l.at ? new Date(l.at).toLocaleTimeString() : '—'}</span><span class="beast-diary-text">${escHtml(l.text || '')}</span></div>`).join('')
        : `<div>No weather shifts or Beast trades logged yet. Every shift, entry, and exit will appear here automatically.</div>`;
    }
  }
  const foot = $('aLabFoot');
  if (foot) {
    const model = latestALabSnap.lastModelSchema || 'none';
    const exitMod = latestALabSnap.lastExitModelSchema ? ` + ${latestALabSnap.lastExitModelSchema}` : '';
    const monMod = latestALabSnap.lastMonV2Schema ? ` + ${latestALabSnap.lastMonV2Schema}` : '';
    const upd = latestALabSnap.lastUpdatedAt ? latestALabSnap.lastUpdatedAt.replace('T', ' ').slice(0, 19) + 'Z' : 'pending scan';
    const pro = latestALabSnap.books.A_REBORN_PRO || {};
    const oiReady = `${Number(latestALabSnap.oi4hReadyCount || 0)}/${Number(latestALabSnap.oiTrackedSymbols || 0)} oi4h`;
    const fbMeta = pro.capFallbackAvgDriftBps != null ? `, fb ${pro.capFallbackAvgDriftBps}bp/${pro.capFallbackCount}` : '';
    const capMeta = pro.capMakerFillRatePct != null ? ` · CAP maker ${pro.capMakerFillRatePct}% (${pro.capAvgDriftBps ?? 0}bp avg${fbMeta})` : '';
    const flTxt = latestALabSnap.lastFlushRatePct != null ? ` fl ${latestALabSnap.lastFlushRatePct}%` : '';
    const brSrc = latestALabSnap.lastBreadthSource && latestALabSnap.lastBreadthSource !== 'none'
      ? ` · br:${latestALabSnap.lastBreadthSource}(${Number(latestALabSnap.lastBreadthUniverse || 0)})${flTxt}`
      : '';
    const flags = [];
    if (Number(pro.staleExits || 0) > 0) flags.push(`${pro.staleExits} stale exits`);
    if (Number(pro.pendingCancelledMissing || 0) > 0) flags.push(`${pro.pendingCancelledMissing} cxl missing`);
    if (Number(latestALabSnap.lastCapWaitingOi4h || 0) > 0) flags.push(`${latestALabSnap.lastCapWaitingOi4h} wait oi4h`);
    if (Number(latestALabSnap.lastSkippedIlliquid || 0) > 0) flags.push(`${latestALabSnap.lastSkippedIlliquid} <$5M skipped`);
    const c25 = latestALabSnap.core25;
    const c25Txt = c25?.lastUniverseSize
      ? ` · CORE25 #30–#34: ${c25.lastUniverseSize} Binance perps (${c25.lastTradFiBlocked} TradFi blocked, fl ${c25.lastFlushRatePct}%, BTC ${c25.lastBtc24hPct >= 0 ? '+' : ''}${c25.lastBtc24hPct}%)`
      : '';
    const m15 = latestALabSnap.m15VetoLab;
    const m15Txt = m15
      ? (m15.initialized
          ? ` · M15 pair: Δ${fmtUsdSigned(Number(m15.comparison?.deltaEquityUsd || 0))}, v=${Number(m15.comparison?.vetoedEntries || 0)}(${Number(m15.comparison?.vetoedCtrlMatched || 0)}), inv=${Number(m15.comparison?.noVetoInvalidBreadthScans || 0)} (SL_A/B blocked)`
          : ' · M15 pair: awaiting first post-restart auto scan (SL_A/B blocked)')
      : '';
    foot.textContent = `Isolated from frozen Wallet A, P1, U1, ml_dataset, and Risk engine · Model ${model}${exitMod}${monMod} · ${oiReady}${brSrc}${capMeta}${flags.length ? ` · ${flags.join(', ')}` : ''}${c25Txt}${m15Txt} · Updated ${upd}`;
  }
}

async function refreshRiskForBook(bookId) {
  try {
    const r = await fetch(`/api/risk?book=${encodeURIComponent(bookId)}`, { cache: 'no-store' });
    if (r.ok) {
      latestRiskSnap = await r.json();
      renderRiskEngineCard();
    }
  } catch {}
}

function renderRiskEngineCard() {
  const card = $('riskEngineCard');
  if (!card || !latestRiskSnap) return;
  card.classList.remove('hidden');
  const s = latestRiskSnap;
  const pill = $('riskStatePill');
  if (pill) {
    pill.textContent = s.state || 'NORMAL';
    pill.className = `risk-pill risk-${String(s.state || 'NORMAL').toLowerCase()}`;
  }
  const sum = $('riskSummaryLine');
  if (sum) {
    const rs = s.radarSummary || {};
    const exp = s.exposure || {};
    const sm = s.stressMatrix || {};
    const parts = [
      `${s.bookId}`,
      `Scale ${s.recommendedRiskScale}×`,
      `Gross ${Number(exp.grossFrac || 0).toFixed(2)}×`,
      `β ${Number(exp.netBeta || 0).toFixed(2)}`,
      `Venues ${s.venues?.healthyCount ?? 0}/${s.venues?.totalCore ?? 4}`,
      `Fund cov ${rs.fundingCoveragePct ?? 100}%`,
      `Worst stress ${Number(sm.worstStressLossPct || 0).toFixed(1)}%`,
      `Near-SL ${rs.nearSlCount || 0}`,
      `Leaks ${rs.stockPerpCount || 0}`
    ];
    sum.textContent = parts.join(' · ');
  }
  const checksEl = $('riskChecksGrid');
  if (checksEl) {
    checksEl.innerHTML = (s.checks || []).map((c) => {
      const cls = c.status === 'PASS' ? 'pos' : (c.status === 'CAUTION' ? 'u1-lb-health-warn' : 'neg');
      return `<div class="risk-check-item"><span class="risk-check-name">${c.name.replace(/_/g, ' ')}</span><strong class="${cls}">${c.status}</strong> · ${c.detail}</div>`;
    }).join('');
  }
  const concEl = $('riskConcWrap');
  if (concEl) {
    const vs = (s.concentration?.venueShares || []).map((v) => `${v.venue} ${(v.frac * 100).toFixed(1)}%`).join(', ') || 'Flat';
    const tc = (s.concentration?.topCoins || []).slice(0, 5).map((c) => `${c.symbol} ${(c.frac * 100).toFixed(1)}%`).join(', ') || 'Flat';
    const vol = s.volatility || {};
    const vtNote = vol.rv20AnnPct != null ? `RV20 ${vol.rv20AnnPct}% (VT ${vol.volTargetAnnPct}% advisory)` : `VT ${vol.vtStatus || 'advisory'}`;
    concEl.innerHTML = `<div>Venues: ${vs}</div><div>Top coins: ${tc}</div><div>Live equity est.: $${Number(s.liveEquityEstUsd ?? s.accountEquityUsd ?? 0).toFixed(2)} · ${vtNote}</div>`;
  }
  const trEl = $('riskTriggersWrap');
  if (trEl) {
    trEl.innerHTML = (s.triggers || []).length
      ? s.triggers.map((t) => `<div><strong class="${t.severity === 'HALT' ? 'neg' : 'u1-lb-health-warn'}">${t.severity}</strong> ${t.message}</div>`).join('')
      : '<span class="pos">All circuit breakers clear</span>';
  }
  const stressEl = $('riskStressGrid');
  if (stressEl) {
    const scenarios = s.stressMatrix?.scenarios || [];
    stressEl.innerHTML = scenarios.map((sc) => {
      const severe = sc.impactPct <= -10;
      const vCls = sc.impactPct < 0 ? 'neg' : sc.impactPct > 0 ? 'pos' : '';
      const sign = sc.pnlUsd >= 0 ? '+' : '-';
      return `<div class="risk-stress-cell${severe ? ' risk-stress-severe' : ''}">`
        + `<div class="risk-stress-label">${sc.label}</div>`
        + `<div class="risk-stress-val ${vCls}">${sign}$${Math.abs(sc.pnlUsd).toFixed(0)} (${sc.impactPct >= 0 ? '+' : ''}${sc.impactPct.toFixed(1)}%)</div>`
        + `<div class="risk-stress-note">${sc.note || ''}</div>`
        + `</div>`;
    }).join('');
  }
  const rb = $('riskRadarBody');
  if (rb) {
    const rows = s.openPositions || [];
    rb.innerHTML = rows.length ? rows.slice(0, 25).map((r) => {
      const dCls = r.distToSlPct != null && r.distToSlPct <= 10 ? 'neg' : '';
      const uCls = r.unrealizedPct > 0 ? 'pos' : r.unrealizedPct < 0 ? 'neg' : '';
      const fCls = r.dailyFundingUsd > 0 ? 'pos' : r.dailyFundingUsd < 0 ? 'neg' : '';
      const fl = (r.flags || []).map((f) => {
        const cls = (f === 'PERP_DISLOC' || f === 'STOCK_PERP') ? ' risk-flag-bad' : (f === 'ILLIQUID' ? ' risk-flag-muted' : '');
        return `<span class="risk-flag${cls}">${f}</span>`;
      }).join('');
      const slTxt = r.distToSlPct != null ? `${r.distToSlPct.toFixed(1)}%${r.stopIsVirtual ? ' (v)' : ''}` : '—';
      return `<tr>`
        + `<td>${r.wallet}</td>`
        + `<td><strong>${r.symbol}</strong></td>`
        + `<td>${r.direction} · ${r.venue}</td>`
        + `<td class="num">$${Number(r.notionalUsd || 0).toFixed(0)}</td>`
        + `<td class="num ${dCls}" title="${r.stopIsVirtual ? 'Virtual -50% long close stop' : (r.stopPrice ? `Stop ${r.stopPrice}` : 'No stop set')}">${slTxt}</td>`
        + `<td class="num ${uCls}">${r.unrealizedPct >= 0 ? '+' : ''}${Number(r.unrealizedPct || 0).toFixed(2)}%</td>`
        + `<td class="num ${fCls}">${r.dailyFundingUsd ? `${r.dailyFundingUsd >= 0 ? '+' : '-'}$${Math.abs(r.dailyFundingUsd).toFixed(2)}` : '—'}</td>`
        + `<td>${fl || '<span class="muted">clean</span>'}</td>`
        + `</tr>`;
    }).join('') : '<tr><td colspan="8" class="empty-cell">No open positions loaded.</td></tr>';
  }
}

function renderU1Leaderboard() {
  const card = $('u1LeaderboardCard');
  const tbody = $('u1LeaderboardBody');
  const foot = $('u1LbParityFoot');
  if (!card || !tbody || !latestPaperCardU1Raw?.books) return;
  card.classList.remove('hidden');

  const bks = latestPaperCardU1Raw.books;
  const x2Eq = Number(bks.U1_SUPER_X2?.equity ?? 10000);
  const p1Sleeves = latestPaperCardP1Raw?.sleeves || {};
  const healthRank = (s) => (s === 'OK' || s === 'GREEN' || s === 'PASS') ? 3 : (s === 'WARN' ? 2 : (s === 'FAIL' || s === 'DEGRADED' ? 1 : 0));

  const rows = Object.values(bks).map((b) => {
    const eq = Number(b.equity ?? 10000);
    const deltaX2 = eq - x2Eq;
    const dd = Number(b.maxDrawdownPct ?? 0);
    const w = b.weights || { p1: 0, t1: 0, c3: 0 };
    let tp = 0;
    let sl = 0;
    for (const sid of (b.p1Sleeves || [])) {
      const slObj = p1Sleeves[sid];
      if (!slObj) continue;
      tp += Number(slObj.shortTpCount || 0);
      sl += Number(slObj.shortSlCount || 0);
    }
    const hStatus = b.health?.status || 'WARMUP';
    return { id: b.id, label: b.shortLabel || b.label || b.id, eq, deltaX2, dd, w, tp, sl, hStatus, health: b.health, cas: b.cascadeBook || 'C3' };
  });

  rows.sort((a, b) => {
    if (u1LbSortMode === 'delta') return b.deltaX2 - a.deltaX2 || b.eq - a.eq;
    if (u1LbSortMode === 'dd') return a.dd - b.dd || b.eq - a.eq;
    if (u1LbSortMode === 'health') return healthRank(b.hStatus) - healthRank(a.hStatus) || b.eq - a.eq;
    if (u1LbSortMode === 'name') return a.label.localeCompare(b.label);
    return b.eq - a.eq;
  });

  tbody.innerHTML = rows.map((r) => {
    const eqCls = r.eq > 10000 ? 'pos' : r.eq < 10000 ? 'neg' : '';
    const dStr = r.id === 'U1_SUPER_X2'
      ? '<span class="muted">ref</span>'
      : `<span class="${r.deltaX2 > 0 ? 'pos' : r.deltaX2 < 0 ? 'neg' : 'muted'}">${r.deltaX2 >= 0 ? '+' : '-'}$${Math.abs(r.deltaX2).toFixed(2)}</span>`;
    const hCls = (r.hStatus === 'OK' || r.hStatus === 'GREEN' || r.hStatus === 'PASS')
      ? 'u1-lb-health-ok'
      : (r.hStatus === 'WARN' ? 'u1-lb-health-warn' : (r.hStatus === 'FAIL' || r.hStatus === 'DEGRADED' ? 'u1-lb-health-bad' : 'u1-lb-health-wait'));
    const hLbl = r.health?.realizedSr != null
      ? `${r.hStatus} (SR ${r.health.realizedSr})`
      : `${r.hStatus} (${r.health?.days || 0}/${r.health?.minDays || 14}d)`;
    const wTxt = `${Math.round((r.w.p1 || 0) * 100)} / ${Math.round((r.w.t1 || 0) * 100)} / ${Math.round((r.w.c3 || 0) * 100)}`;
    const activeCls = r.id === activeU1Book ? ' class="u1-lb-active"' : '';
    return `<tr data-u1-lb-book="${r.id}"${activeCls}>`
      + `<td><strong>${r.label}</strong></td>`
      + `<td class="num ${eqCls}">$${r.eq.toFixed(2)}</td>`
      + `<td class="num">${dStr}</td>`
      + `<td class="num">${r.dd.toFixed(2)}%</td>`
      + `<td class="num">${wTxt}</td>`
      + `<td class="num">${r.tp} / ${r.sl}</td>`
      + `<td><span class="${hCls}">${hLbl}</span></td>`
      + `</tr>`;
  }).join('');

  tbody.querySelectorAll('tr[data-u1-lb-book]').forEach((tr) => {
    tr.addEventListener('click', () => {
      activeU1Book = tr.dataset.u1LbBook;
      if (latestPaperCardU1Raw) latestPaperCardU1 = normalizeWalletU1(latestPaperCardU1Raw, activeU1Book);
      renderAbCompareBar();
      renderActiveWalletDetails();
      refreshRiskForBook(activeU1Book);
    });
  });

  if (foot) {
    const fmtExec = (name, obj) => {
      if (!obj) return `${name} —`;
      if (obj.totalClosed > 0) {
        const saved = obj.avgSavedBps != null ? `${obj.avgSavedBps >= 0 ? '+' : ''}${obj.avgSavedBps}bp` : '—';
        const drift = obj.avgAdverseDriftBps != null ? `, drift ${obj.avgAdverseDriftBps}bp` : '';
        return `${name} ${obj.makerFills}/${obj.totalClosed} (${obj.makerFillRatePct}%, ${saved}${drift}${obj.pendingCount ? `, ${obj.pendingCount}p` : ''})`;
      }
      return `${name} ${obj.pendingCount || 0} pending`;
    };
    const q10 = latestPaperCardP1Raw?.limitQueue10kShadow;
    const l30 = latestPaperCardP1Raw?.limitShadow;
    foot.textContent = `Execution parity: ${fmtExec('Q-10K', q10)} · ${fmtExec('Lim30', l30)} · Reset timing: avoid 00:00Z–00:02Z (1.86× 1m range); stage post-only limits at 23:55Z or 00:15Z–00:45Z`;
  }
}
$('autoTradeToggleChk')?.addEventListener('change', (e) => {
  toggleWalletEAutoTrade(e.target.checked);
});

// Source switching
$('sourceSelect')?.addEventListener('change', (e) => {
  currentSource = e.target.value || 'auto';
  selectedSymbol = null;
  fetchScan(true);
});
$('probeProvidersBtn')?.addEventListener('click', () => probeProviders());

async function lookupCoin() {
  const raw = ($('tokenSearch').value || '').trim();
  if (!raw) return;
  const norm = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const exact = lastPayload?.tokens?.find((t) => t.symbol === norm || t.symbol === `${norm}USDT`);
  if (exact) {
    pinnedLookupToken = null;
    selectedSymbol = exact.symbol;
    renderTable(lastPayload);
    renderInspector(exact, false);
    return;
  }
  const btn = $('lookupBtn');
  btn.textContent = 'Looking up…';
  btn.disabled = true;
  try {
    const src = currentSource === 'sim' ? 'auto' : currentSource;
    const res = await fetch(`/api/lookup?symbol=${encodeURIComponent(raw)}&source=${encodeURIComponent(src)}`, { cache: 'no-store' });
    const data = await res.json();
    if (!res.ok || !data.token) throw new Error(data.error || 'Coin not found');
    pinnedLookupToken = data.token;
    selectedSymbol = data.token.symbol;
    renderInspector(data.token, true);
  } catch (err) {
    $('inspectorPanel').innerHTML = `<div class="inspector-empty"><h3 class="neg">Lookup failed</h3><p>${err.message}</p></div>`;
  } finally {
    btn.textContent = 'Lookup';
    btn.disabled = false;
  }
}

$('tokenSearch').addEventListener('input', (e) => {
  searchQuery = e.target.value || '';
  $('clearSearchBtn').classList.toggle('hidden', !searchQuery.trim());
  if (lastPayload) renderTable(lastPayload);
});
$('tokenSearch').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') lookupCoin();
});
$('lookupBtn').addEventListener('click', lookupCoin);
$('clearSearchBtn').addEventListener('click', () => {
  $('tokenSearch').value = '';
  searchQuery = '';
  pinnedLookupToken = null;
  $('clearSearchBtn').classList.add('hidden');
  if (lastPayload) {
    renderTable(lastPayload);
    if (lastPayload.tokens.length) {
      selectedSymbol = lastPayload.tokens[0].symbol;
      renderInspector(lastPayload.tokens[0], false);
    }
  }
});

$('refreshBtn').addEventListener('click', () => {
  fetchScan(true);
  fetchPaperScorecard();
});
$('refreshPaperBtn').addEventListener('click', fetchPaperScorecard);

function setupPaperSyncTimer() {
  if (paperSyncTimer) {
    clearInterval(paperSyncTimer);
    paperSyncTimer = null;
  }
  if (activeView === 'paper' && $('autoRefresh').checked) {
    paperSyncTimer = setInterval(fetchPaperScorecard, 3000);
  }
}

function setupAutoRefresh() {
  if (refreshTimer) clearInterval(refreshTimer);
  if ($('autoRefresh').checked) {
    refreshTimer = setInterval(() => {
      fetchScan(false);
      if (activeView !== 'paper') fetchPaperScorecard();
    }, 20000);
    syncPriceWebSocket();
  } else {
    disconnectPriceWs();
  }
  setupPaperSyncTimer();
}
$('autoRefresh').addEventListener('change', setupAutoRefresh);

// ============================================================================
// READ-ONLY TRADE CHART & CANDLESTICK REPLAY MODAL (ZERO IMPACT ON WALLETS)
// ============================================================================
const tcState = {
  open: false,
  trade: null,
  isOpenTrade: false,
  candles: [],
  idx: 0,
  entryCandleIdx: 0,
  playing: false,
  speed: 10,
  rafId: null,
  lastStep: 0
};

function fmtShortTime(ts) {
  const d = new Date(ts);
  return `${d.toLocaleDateString(undefined, { month: 'short', day: 'numeric' })} ${d.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`;
}

function stopTcReplay() {
  tcState.playing = false;
  if (tcState.rafId) { cancelAnimationFrame(tcState.rafId); tcState.rafId = null; }
  if ($('tcPlayBtn')) $('tcPlayBtn').textContent = '▶ Replay';
}

function closeTradeChartModal() {
  stopTcReplay();
  tcState.open = false;
  $('tradeChartModal')?.classList.add('hidden');
}

function drawTradeModalCanvas() {
  const canvas = $('tcCanvas');
  if (!canvas || !tcState.trade || !tcState.candles.length) return;
  const tr = tcState.trade;
  const rect = canvas.getBoundingClientRect();
  const dpr = window.devicePixelRatio || 1;
  canvas.width = Math.max(300, Math.floor(rect.width * dpr));
  canvas.height = Math.max(220, Math.floor(rect.height * dpr));
  const ctx = canvas.getContext('2d');
  ctx.scale(dpr, dpr);
  const W = rect.width;
  const H = rect.height;
  ctx.clearRect(0, 0, W, H);

  const shown = tcState.candles.slice(0, Math.max(1, tcState.idx + 1));
  const totalSlots = Math.max(shown.length, Math.min(tcState.candles.length, 45));
  const pad = { l: 68, r: 78, t: 20, b: 24 };
  const plotW = W - pad.l - pad.r;
  const plotH = H - pad.t - pad.b;

  const initSl = tr.initialStopLoss ?? tr.stopLoss;
  const curSl = tr.stopLoss;
  const levels = [tr.entryPrice, initSl, curSl, tr.tp1, tr.tp2].filter((v) => Number.isFinite(v) && v > 0);
  let minP = Math.min(...levels);
  let maxP = Math.max(...levels);
  for (const c of tcState.candles) {
    if (c[3] < minP) minP = c[3];
    if (c[2] > maxP) maxP = c[2];
  }
  const pPad = (maxP - minP) * 0.08 || maxP * 0.01;
  minP -= pPad;
  maxP += pPad;

  const yOf = (p) => pad.t + plotH - ((p - minP) / Math.max(1e-9, maxP - minP)) * plotH;
  const stepW = plotW / Math.max(1, totalSlots);
  const barW = Math.max(2, Math.min(9, stepW * 0.68));

  // Grid
  ctx.strokeStyle = 'rgba(35,44,63,0.65)';
  ctx.lineWidth = 1;
  ctx.font = '10px ui-monospace, Menlo, monospace';
  ctx.fillStyle = '#8b9bb4';
  for (let s = 0; s <= 4; s++) {
    const val = minP + ((maxP - minP) * s) / 4;
    const y = yOf(val);
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.fillText(fmtPrice(val), 4, y + 3);
  }

  const drawLvl = (price, color, label, dashed = true) => {
    if (!Number.isFinite(price) || price < minP || price > maxP) return;
    const y = yOf(price);
    ctx.save();
    if (dashed) ctx.setLineDash([4, 4]);
    ctx.strokeStyle = color;
    ctx.lineWidth = 1.25;
    ctx.beginPath(); ctx.moveTo(pad.l, y); ctx.lineTo(W - pad.r, y); ctx.stroke();
    ctx.restore();
    ctx.fillStyle = color;
    ctx.font = 'bold 10px ui-monospace, Menlo, monospace';
    ctx.fillText(label, W - pad.r + 5, y + 3);
  };

  drawLvl(initSl, '#f43f5e', 'HARD SL');
  if (curSl && Math.abs(curSl - initSl) / Math.max(1e-9, initSl) > 0.0005) {
    drawLvl(curSl, '#f59e0b', tr.lockActive ? 'LOCK SL' : tr.tp1Filled ? 'BE SL' : 'TRAIL SL');
  }
  drawLvl(tr.entryPrice, '#38bdf8', 'ENTRY', false);
  drawLvl(tr.tp1, '#10b981', `TP1 ${Math.round((tr.tp1ScaleOutPct ?? 0.5) * 100)}%`);
  drawLvl(tr.tp2, '#34d399', 'TP2');

  const entryMs = new Date(tr.entryTime).getTime();
  const exitMs = tr.exitTime ? new Date(tr.exitTime).getTime() : null;
  let entryMarked = false;
  let exitMarked = false;

  for (let i = 0; i < shown.length; i++) {
    const [cts, o, h, l, c] = shown[i];
    const x = pad.l + (i + 0.5) * stepW;
    const col = c >= o ? '#10b981' : '#f43f5e';
    ctx.strokeStyle = col;
    ctx.fillStyle = col;
    ctx.lineWidth = 1;
    ctx.beginPath(); ctx.moveTo(x, yOf(h)); ctx.lineTo(x, yOf(l)); ctx.stroke();
    const top = yOf(Math.max(o, c));
    const bot = yOf(Math.min(o, c));
    ctx.fillRect(x - barW / 2, top, barW, Math.max(1.5, bot - top));

    if (!entryMarked && cts >= entryMs) {
      entryMarked = true;
      ctx.beginPath(); ctx.arc(x, yOf(tr.entryPrice), 4.5, 0, Math.PI * 2);
      ctx.fillStyle = '#38bdf8'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.4; ctx.stroke();
    }
    if (exitMs && !exitMarked && cts >= exitMs) {
      exitMarked = true;
      ctx.beginPath(); ctx.arc(x, yOf(tr.exitPrice ?? c), 5, 0, Math.PI * 2);
      ctx.fillStyle = (tr.pnlUsd ?? tr.netPnlPct ?? 0) >= 0 ? '#34d399' : '#fb7185'; ctx.fill();
      ctx.strokeStyle = '#fff'; ctx.lineWidth = 1.6; ctx.stroke();
    }
  }

  const curBar = shown[shown.length - 1];
  $('tcClock').textContent = `${fmtShortTime(curBar[0])} · ${fmtPrice(curBar[4])}`;
  $('tcScrubber').value = String(tcState.idx);
}

function tcLoop(now) {
  if (!tcState.playing) return;
  const step = Math.floor(((now - tcState.lastStep) / 1000) * tcState.speed);
  if (step >= 1) {
    tcState.lastStep = now;
    tcState.idx = Math.min(tcState.candles.length - 1, tcState.idx + step);
    drawTradeModalCanvas();
    if (tcState.idx >= tcState.candles.length - 1) {
      stopTcReplay();
      return;
    }
  }
  tcState.rafId = requestAnimationFrame(tcLoop);
}

async function openTradeChartModal(tr, isOpenTrade) {
  stopTcReplay();
  tcState.open = true;
  tcState.trade = tr;
  tcState.isOpenTrade = isOpenTrade;
  tcState.candles = [];
  tcState.idx = 0;

  const modal = $('tradeChartModal');
  modal.classList.remove('hidden');
  const statusTag = isOpenTrade
    ? `OPEN · Live ${fmtPrice(tr.lastPrice ?? tr.entryPrice)}`
    : `${tr.exitReason || 'CLOSED'} · ${fmtUsdSigned(tr.pnlUsd)} (${tr.netPnlPct > 0 ? '+' : ''}${tr.netPnlPct}%)`;
  $('tcTitle').textContent = `${tr.symbol} · ${tr.state.replace(/_/g, ' ')} (${tr.direction})`;
  $('tcSub').textContent = `${statusTag} · Entry ${fmtPrice(tr.entryPrice)} · SL ${fmtPrice(tr.stopLoss)} · TP1 ${fmtPrice(tr.tp1)} · TP2 ${fmtPrice(tr.tp2)}`;
  $('tcStatusOverlay').textContent = `Loading live candles for ${tr.symbol}…`;
  $('tcStatusOverlay').classList.remove('hidden');
  $('tcStatsBar').innerHTML = '';

  const entryMs = new Date(tr.entryTime).getTime();
  const endMs = isOpenTrade ? Date.now() : (new Date(tr.exitTime || Date.now()).getTime());
  const durMins = Math.max(1, Math.round((endMs - entryMs) / 60_000));
  const interval = durMins > 300 ? '5m' : '1m';
  const stepMs = interval === '5m' ? 300_000 : 60_000;
  const fetchStart = entryMs - 20 * stepMs;
  const fetchEnd = isOpenTrade ? Date.now() : endMs + 15 * stepMs;

  try {
    const tfArg = interval === '5m' ? '5' : '1';
    const url = `/api/chart?symbol=${encodeURIComponent(tr.symbol)}&source=auto&interval=${tfArg}&startMs=${fetchStart}&endMs=${fetchEnd}&limit=1000`;
    const res = await fetch(url);
    const payload = await res.json();
    if (!res.ok || !Array.isArray(payload?.candles) || !payload.candles.length) {
      throw new Error(payload?.error || `No candles returned for ${tr.symbol}`);
    }
    tcState.candles = payload.candles.map((k) => [Number(k.time), Number(k.open), Number(k.high), Number(k.low), Number(k.close)]);
    tcState.entryCandleIdx = Math.max(0, tcState.candles.findIndex((c) => c[0] >= entryMs));
    tcState.idx = tcState.candles.length - 1;

    $('tcScrubber').max = String(tcState.candles.length - 1);
    $('tcScrubber').value = String(tcState.idx);
    $('tcStartLbl').textContent = fmtShortTime(tcState.candles[0][0]);
    $('tcEndLbl').textContent = fmtShortTime(tcState.candles.at(-1)[0]);
    $('tcStatusOverlay').classList.add('hidden');

    // Compute exact MFE / MAE during trade window
    const isShort = tr.direction === 'SHORT';
    let mfePct = 0, maePct = 0;
    for (const c of tcState.candles) {
      if (c[0] < entryMs) continue;
      if (!isOpenTrade && c[0] > endMs + stepMs) break;
      const fav = isShort ? ((tr.entryPrice - c[3]) / tr.entryPrice) * 100 : ((c[2] - tr.entryPrice) / tr.entryPrice) * 100;
      const adv = isShort ? ((c[2] - tr.entryPrice) / tr.entryPrice) * 100 : ((tr.entryPrice - c[3]) / tr.entryPrice) * 100;
      if (fav > mfePct) mfePct = fav;
      if (adv > maePct) maePct = adv;
    }
    const tp1Dist = Math.abs(tr.tp1 - tr.entryPrice) / tr.entryPrice * 100;
    const tp1Reach = tp1Dist > 0 ? Math.min(999, Math.round((mfePct / tp1Dist) * 100)) : 0;
    const m = tr.snapshotMetrics || {};
    const metricHint = m.zScore != null || m.spotCvdSlope != null
      ? `Z ${m.zScore ?? '—'}σ · Spot CVD ${m.spotCvdSlope ?? '—'} · OI ${m.oiChangePct ?? '—'}%`
      : `Interval: ${interval} (${tcState.candles.length} bars)`;

    $('tcStatsBar').innerHTML = `
      <div class="tc-stat"><div class="k">Peak Profit (MFE)</div><div class="v pos">+${mfePct.toFixed(2)}%</div><div class="sub-val">${tp1Reach}% of TP1 (${tp1Dist.toFixed(2)}%)</div></div>
      <div class="tc-stat"><div class="k">Max Adverse (MAE)</div><div class="v neg">-${maePct.toFixed(2)}%</div><div class="sub-val">Worst drawdown in trade</div></div>
      <div class="tc-stat"><div class="k">Duration</div><div class="v">${durMins >= 60 ? `${Math.floor(durMins/60)}h ${durMins%60}m` : `${durMins}m`}</div><div class="sub-val">${interval} candles</div></div>
      <div class="tc-stat"><div class="k">TP1 Status</div><div class="v ${tr.tp1Filled ? 'pos' : ''}">${tr.tp1Filled ? 'HIT (50% → BE)' : 'Not hit'}</div><div class="sub-val">${tr.lockActive ? 'Profit Lock Active' : (tr.exitReason || 'Active')}</div></div>
      <div class="tc-stat"><div class="k">Entry Snapshot</div><div class="v" style="font-size:11.5px">${metricHint}</div><div class="sub-val">Read-only chart view</div></div>
    `;

    drawTradeModalCanvas();
  } catch (err) {
    $('tcStatusOverlay').innerHTML = `<span class="neg">Could not load chart: ${err.message}</span>`;
  }
}

$('tcCloseBtn')?.addEventListener('click', closeTradeChartModal);
$('tradeChartModal')?.addEventListener('click', (e) => { if (e.target.id === 'tradeChartModal') closeTradeChartModal(); });
$('tcPlayBtn')?.addEventListener('click', () => {
  if (!tcState.candles.length) return;
  if (tcState.playing) { stopTcReplay(); return; }
  if (tcState.idx >= tcState.candles.length - 1) tcState.idx = Math.max(0, tcState.entryCandleIdx - 5);
  tcState.playing = true;
  tcState.lastStep = performance.now();
  $('tcPlayBtn').textContent = '⏸ Pause';
  tcState.rafId = requestAnimationFrame(tcLoop);
});
$('tcRestartBtn')?.addEventListener('click', () => {
  stopTcReplay();
  if (!tcState.candles.length) return;
  tcState.idx = Math.max(0, tcState.entryCandleIdx - 5);
  drawTradeModalCanvas();
});
$('tcScrubber')?.addEventListener('input', (e) => {
  stopTcReplay();
  tcState.idx = Number(e.target.value);
  drawTradeModalCanvas();
});
$('tcSpeedGroup')?.querySelectorAll('.seg-btn').forEach((btn) => {
  btn.addEventListener('click', () => {
    $('tcSpeedGroup').querySelectorAll('.seg-btn').forEach((b) => b.classList.remove('active'));
    btn.classList.add('active');
    tcState.speed = Number(btn.dataset.spd);
  });
});
$('manualWlForm')?.addEventListener('submit', async (e) => {
  e.preventDefault();
  const input = $('manualWlInput');
  const raw = input?.value?.trim();
  if (!raw) return;
  const clean = raw.toUpperCase().replace(/[^A-Z0-9]/g, '');
  const sym = clean.endsWith('USDT') ? clean : `${clean}USDT`;
  const live = lastPayload?.tokens?.find((t) => t.symbol === sym);
  await addShortWatchItem({
    symbol: sym,
    source: live ? String(live.exchange || currentSource).toLowerCase() : currentSource,
    price: live?.price || 0,
    peakPrice: live?.metrics?.structure?.recentSwingHigh || live?.price || 0
  });
  input.value = '';
  const cur = pinnedLookupToken || lastPayload?.tokens?.find((t) => t.symbol === selectedSymbol);
  if (cur?.symbol === sym) renderInspector(cur, Boolean(pinnedLookupToken));
});
$('restoreWlBtn')?.addEventListener('click', restoreHiddenShortWatches);

$('tvModalClose')?.addEventListener('click', closeTvChartModal);
$('tvChartModal')?.addEventListener('click', (e) => { if (e.target.id === 'tvChartModal') closeTvChartModal(); });
$('tvModalEngine')?.querySelectorAll('[data-engine]').forEach((btn) => {
  btn.addEventListener('click', () => {
    tvState.engine = btn.dataset.engine;
    renderTvModalChart();
  });
});
$('tvModalTf')?.querySelectorAll('[data-tf]').forEach((btn) => {
  btn.addEventListener('click', () => {
    tvState.interval = btn.dataset.tf;
    renderTvModalChart();
  });
});
$('tvModalMarket')?.querySelectorAll('[data-market]').forEach((btn) => {
  btn.addEventListener('click', () => {
    tvState.market = btn.dataset.market;
    renderTvModalChart();
  });
});

window.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && tvState.modalOpen) closeTvChartModal();
  if (e.key === 'Escape' && tcState.open) closeTradeChartModal();
  if (e.key === 'Escape' && aLabDetailState.open) closeALabDetailModal();
});
window.addEventListener('resize', () => { if (tcState.open) drawTradeModalCanvas(); });

// === System Diagnostics & Drift Drawer (Port 3045) ===
let diagDrawerOpen = false;

function diagBadge(status) {
  const s = String(status || 'OK').toUpperCase();
  const cls = (s === 'OK' || s === 'IDLE')
    ? 'diag-badge-ok'
    : (s === 'WARN' || s === 'DATA_WARN' || s === 'FRICTION_WARN' || s === 'FLEET_STALE')
      ? 'diag-badge-warn'
      : 'diag-badge-crit';
  return `<span class="diag-badge ${cls}">${escHtml(s)}</span>`;
}

function renderDiagnosticsDrawer(d) {
  if (!d) return;
  const pill = $('diagToggleBtn');
  const banner = $('diagAlertBanner');
  const bannerTxt = $('diagAlertText');
  const meta = $('diagUpdatedMeta');
  const body = $('diagDrawerBody');

  const st = String(d.overallStatus || 'OK');
  if (pill) {
    pill.textContent = st === 'OK' ? 'Health: OK' : `Health: ${st} (${d.alertCount || 0})`;
    pill.className = `btn-secondary diag-pill ${st === 'CRITICAL' ? 'diag-pill-crit' : st === 'WARN' ? 'diag-pill-warn' : 'diag-pill-ok'}`;
  }

  const topBannerAlerts = (d.alerts || []).filter((a) =>
    a.severity === 'critical'
    || a.code === 'WARMUP_BLOCKED'
    || a.code === 'STALE'
    || a.code === 'CIRCUIT_BREAKER'
    || a.code === 'BUCKET_FRICTION_WARN'
    || a.code === 'FRICTION_CEILING_BREACH'
  );
  if (banner && bannerTxt) {
    if (topBannerAlerts.length > 0) {
      bannerTxt.textContent = topBannerAlerts.slice(0, 2).map((a) => `[${a.code}] ${a.engine}: ${a.message}`).join('  |  ');
      banner.classList.remove('hidden');
    } else {
      banner.classList.add('hidden');
    }
  }

  if (meta) {
    meta.textContent = `Updated ${d.tsIso ? new Date(d.tsIso).toLocaleTimeString() : '—'} · Overall ${st}`;
  }
  if (!body) return;

  const v = d.v6b || {};
  const feedRows = Object.entries(v.feedStats || {}).map(([venue, fs]) =>
    `<tr><td>${escHtml(venue)}</td><td>${fs.successes || 0}</td><td class="${fs.http418 ? 'neg' : ''}">${fs.http418 || 0}</td><td class="${fs.http429 ? 'neg' : ''}">${fs.http429 || 0}</td><td>${fs.otherErrors || 0}</td></tr>`
  ).join('');

  const bd = v.bucketDrift || {};
  const bucketRows = ['FLUSH_L', 'CALM_L', 'SQ_BLEED'].map((k) => {
    const b = bd[k] || {};
    const fric = b.liveFrictionBps != null ? `${b.liveFrictionBps} bp` : '—';
    const extra = k === 'CALM_L'
      ? (b.liveStopFillRatePct != null ? `${b.liveStopFillRatePct}% vs ${b.baselineStopFillRatePct}%` : `base ${b.baselineStopFillRatePct || 72}%`)
      : `BT PF ${b.backtestPf ?? '—'}`;
    return `<tr><td><strong>${k}</strong></td><td>${diagBadge(b.status)}</td><td>${b.fills || 0}</td><td>${fric} / ${b.ceilingBps} bp</td><td class="sub-val">${escHtml(extra)}</td></tr>`;
  }).join('');

  const pf = v.portfolioDrift || {};
  const mcR = pf.monteCarloBounds?.real040 || {};
  const v7 = d.v7 || null;
  const v7Pf = v7?.portfolioDrift || {};
  const v7Bd = v7?.bucketDrift || {};
  const v7BucketRows = v7 ? ['FLUSH_L', 'SQ_BLEED'].map((k) => {
    const b = v7Bd[k] || {};
    const fric = b.liveFrictionBps != null ? `${b.liveFrictionBps} bp` : '—';
    return `<tr><td><strong>${k}</strong></td><td>${diagBadge(b.status)}</td><td>${b.fills || 0}</td><td>${fric} / ${b.ceilingBps} bp</td><td class="sub-val">BT PF ${b.backtestPf ?? '—'}</td></tr>`;
  }).join('') : '';
  const v7CardHtml = v7 ? `
      <div class="diag-card">
        <h4>v7-A2 (#58 Sniper) Liveness &amp; Drift ${diagBadge(v7.status)}</h4>
        <div class="sub-val" style="margin-bottom:6px">
          Mode: <strong>${escHtml(v7.mode || 'PAPER_SANDBOX')}</strong> (LIVE=${v7.LIVE_TRADING ? 'true' : 'false'}) ·
          Feed: <strong>${escHtml(v7.activeFeedVenue || '—')}</strong> ·
          Warmup: <strong>${v7.warmedUp ? 'READY' : 'BLOCKED'} (${v7.warmedSymbolsCount || 0} syms)</strong> ·
          Bar Age: <strong>${v7.barAgeMinutes != null ? `${v7.barAgeMinutes}m` : '—'}</strong> ·
          Eq: <strong>$${Number(v7Pf.equityUsd ?? 1000).toFixed(2)}</strong> ·
          MaxDD: <strong>${Number(v7Pf.liveMaxDrawdownPct || 0).toFixed(2)}%</strong>
        </div>
        <table class="diag-table">
          <thead><tr><th>Bucket</th><th>Status</th><th>Fills</th><th>RT Fric / Ceil</th><th>Baseline</th></tr></thead>
          <tbody>${v7BucketRows}</tbody>
        </table>
      </div>` : '';
  const inv = d.inv8h || null;
  const invPf = inv?.portfolioDrift || {};
  const invB = inv?.bucketDrift?.INV_8H_LIM_0_5ATR || {};
  const invFric = invB.liveFrictionBps != null ? `${invB.liveFrictionBps} bp` : '—';
  const invCardHtml = inv ? `
      <div class="diag-card">
        <h4>INV_8H (#59 Reversal) Liveness &amp; Drift ${diagBadge(inv.status)}</h4>
        <div class="sub-val" style="margin-bottom:6px">
          Mode: <strong>${escHtml(inv.mode || 'PAPER_SANDBOX')}</strong> (LIVE=${inv.LIVE_TRADING ? 'true' : 'false'}) ·
          Feed: <strong>${escHtml(inv.activeFeedVenue || '—')}</strong> ·
          Warmup: <strong>${inv.warmedUp ? 'READY' : 'BLOCKED'} (${inv.warmedSymbolsCount || 0} syms)</strong> ·
          Bar Age: <strong>${inv.barAgeMinutes != null ? `${inv.barAgeMinutes}m` : '—'}</strong> ·
          Eq: <strong>$${Number(invPf.equityUsd ?? 1000).toFixed(2)}</strong> ·
          MaxDD: <strong>${Number(invPf.liveMaxDrawdownPct || 0).toFixed(2)}%</strong>
        </div>
        <table class="diag-table">
          <thead><tr><th>Bucket</th><th>Status</th><th>Fills</th><th>RT Fric / Ceil</th><th>Baseline</th></tr></thead>
          <tbody><tr><td><strong>INV_8H_0.5ATR</strong></td><td>${diagBadge(invB.status)}</td><td>${invB.fills || 0}/${invB.limitsPlaced || 0}</td><td>${invFric} / ${invB.ceilingBps || 427} bp</td><td class="sub-val">BT PF ${invB.backtestPf ?? '3.22'}</td></tr></tbody>
        </table>
      </div>` : '';
  const fleetRows = (d.fleet?.runners || []).slice(0, 18).map((r) =>
    `<tr><td>${escHtml(r.file.replace('paper_trades_', '').replace('.json', ''))}</td><td>${diagBadge(r.status)}</td><td>${r.ageMinutes != null ? `${r.ageMinutes}m` : '—'}</td><td class="${r.zeroObiCount ? 'neg' : ''}">${r.zeroObiCount || 0}${r.zeroObiMexcCount ? ` (${r.zeroObiMexcCount} MEXC)` : ''}</td></tr>`
  ).join('');

  body.innerHTML = `
    <div class="diag-grid">
      <div class="diag-card">
        <h4>v6-B (#57) Liveness &amp; Feed Failover ${diagBadge(v.status)}</h4>
        <div class="sub-val" style="margin-bottom:6px">
          Mode: <strong>${escHtml(v.mode || 'PAPER_SANDBOX')}</strong> (LIVE=${v.LIVE_TRADING ? 'true' : 'false'}) ·
          Active Feed: <strong>${escHtml(v.activeFeedVenue || '—')}</strong> ·
          Warmup: <strong>${v.warmedUp ? 'READY' : 'BLOCKED'} (${v.warmedSymbolsCount || 0} syms)</strong> ·
          Bar Age: <strong>${v.barAgeMinutes != null ? `${v.barAgeMinutes}m` : '—'}</strong> (limit ${v.staleThresholdMinutes || 16}m)
        </div>
        <table class="diag-table">
          <thead><tr><th>Venue</th><th>OK</th><th>418</th><th>429</th><th>Err</th></tr></thead>
          <tbody>${feedRows}</tbody>
        </table>
      </div>
      <div class="diag-card">
        <h4>v6-B Live-vs-Backtest Bucket Drift</h4>
        <div class="sub-val" style="margin-bottom:6px">
          Eq: <strong>$${Number(pf.equityUsd ?? 1000).toFixed(2)}</strong> ·
          Live PF: <strong>${pf.liveProfitFactor ?? '—'}</strong> (MC p05–p95: ${mcR.uwPf?.[0]}–${mcR.uwPf?.[1]}) ·
          MaxDD: <strong>${Number(pf.liveMaxDrawdownPct || 0).toFixed(2)}%</strong> (MC p95: ${mcR.maxDdPct?.[1]}%)
        </div>
        <table class="diag-table">
          <thead><tr><th>Bucket</th><th>Status</th><th>Fills</th><th>RT Fric / Ceil</th><th>Baseline</th></tr></thead>
          <tbody>${bucketRows}</tbody>
        </table>
      </div>${v7CardHtml}${invCardHtml}
      <div class="diag-card">
        <h4>Fleet Runners (${d.fleet?.okCount || 0} OK · ${d.fleet?.staleCount || 0} Stale · ${d.fleet?.dataWarnCount || 0} Data Warn)</h4>
        <table class="diag-table">
          <thead><tr><th>Runner</th><th>Status</th><th>Age</th><th>Zero-OBI</th></tr></thead>
          <tbody>${fleetRows}</tbody>
        </table>
      </div>
    </div>
  `;
}

async function fetchDiagnostics() {
  try {
    const res = await fetch('/api/diagnostics');
    if (!res.ok) return;
    const data = await res.json();
    renderDiagnosticsDrawer(data);
  } catch {}
}

function setDiagDrawerOpen(open) {
  diagDrawerOpen = Boolean(open);
  const el = $('diagDrawer');
  if (el) el.classList.toggle('hidden', !diagDrawerOpen);
  if (diagDrawerOpen) fetchDiagnostics();
}

$('diagToggleBtn')?.addEventListener('click', () => setDiagDrawerOpen(!diagDrawerOpen));
$('diagAlertOpenBtn')?.addEventListener('click', () => setDiagDrawerOpen(true));
$('diagCloseBtn')?.addEventListener('click', () => setDiagDrawerOpen(false));
$('diagRefreshBtn')?.addEventListener('click', () => fetchDiagnostics());

fetchScan(true);
fetchPaperScorecard();
fetchDiagnostics();
setInterval(fetchDiagnostics, 30_000);
setupAutoRefresh();
