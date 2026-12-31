/**
 * test_live_quotes_staged.mjs — Synthetic Fixture Verification for Staged Live Quotes Patch
 *
 * Extracts the exact `LIVE_QUOTES_CORE_START..END` block from `index.live_quotes.staged.html`
 * and verifies parsing, symbol mapping, exact fixed-qty/TP1-locked indicative P&L,
 * staleness/no-quote/drop->N/A, heartbeats, unsub/resub diffs, bounded unique subscriptions,
 * zero cross-venue fallback, capped exponential reconnect, hidden/unload cleanup,
 * malformed frames, and zero external http(s) URLs.
 */
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const html = await fs.readFile(path.join(__dirname, 'index.live_quotes.staged.html'), 'utf8');

// 0. Static safety checks on full staged HTML
const scriptMatch = html.match(/<script>([\s\S]*)<\/script>/);
assert.ok(scriptMatch, 'inline <script> block required');
new vm.Script(scriptMatch[1]);
assert.ok(!/https?:\/\//i.test(html.replace(/127\.0\.0\.1:3043/g, '')), 'zero external http(s) URLs allowed');
assert.ok(!/apiKey|secret|listenKey|Authorization|method:\s*['"]POST['"]/i.test(scriptMatch[1]), 'no private API/key/POST logic allowed');

const coreMatch = scriptMatch[1].match(/\/\* === LIVE_QUOTES_CORE_START === \*\/([\s\S]*?)\/\* === LIVE_QUOTES_CORE_END === \*\//);
assert.ok(coreMatch, 'LIVE_QUOTES_CORE markers required');
const core = vm.runInNewContext(`${coreMatch[1]}\n;({ LIVE_CONSTANTS, parsePosNum, parseValidTs, extractUsdtBase, VENUE_SPECS, computeIndicativePnl, createLiveQuoteManager });`, {});
const { LIVE_CONSTANTS, extractUsdtBase, VENUE_SPECS, computeIndicativePnl, createLiveQuoteManager } = core;
console.log('  PASS  LQ1: Inline JS syntax valid, 0 external http(s) URLs, 0 private API/POST patterns');

// 1. Symbol mapping & strict rejection
assert.equal(extractUsdtBase('BTCUSDT'), 'BTC');
assert.equal(extractUsdtBase('CRMLSTOCKUSDT'), 'CRMLSTOCK');
assert.equal(extractUsdtBase('1000PEPEUSDT'), '1000PEPE');
assert.equal(extractUsdtBase('USDT'), null);
assert.equal(extractUsdtBase('BTC-USDT'), null);
assert.equal(extractUsdtBase('BTCUSDC'), null);
assert.equal(extractUsdtBase('BTC/USDT'), null);
assert.equal(extractUsdtBase(''), null);
assert.equal(VENUE_SPECS.MEXC.toWireSym('BASEDUSDT'), 'BASED_USDT');
assert.equal(VENUE_SPECS.BINANCE.toWireSym('BTCUSDT'), 'btcusdt');
assert.equal(VENUE_SPECS.GATE.toWireSym('BTCUSDT'), 'BTC_USDT');
assert.equal(VENUE_SPECS.OKX.toWireSym('BTCUSDT'), 'BTC-USDT-SWAP');
assert.equal(VENUE_SPECS.OKX.url, 'wss://ws.okx.com/ws/v5/public'); // port 443, not deprecated 8443
assert.equal(VENUE_SPECS.BINANCE.url, 'wss://fstream.binance.com/market/stream'); // /market routed path
console.log('  PASS  LQ2: Exact documented symbol mappings & endpoints (OKX 443, Binance /market, strict reject)');

// 2. Real captured frame parsing + malformed rejection across all 4 venues
const mexcQ = VENUE_SPECS.MEXC.parseMessage(JSON.stringify({
  symbol: 'BASED_USDT',
  channel: 'push.ticker',
  ts: 1798577987288,
  data: { symbol: 'BASED_USDT', lastPrice: 0.06322, bid1: 0.06316, ask1: 0.06321, timestamp: 1798577987288 },
}));
assert.equal(mexcQ.kind, 'quotes');
assert.equal(mexcQ.items[0].wireSym, 'BASED_USDT');
assert.equal(mexcQ.items[0].price, 0.06322);
assert.equal(mexcQ.items[0].bid, 0.06316);
assert.equal(VENUE_SPECS.MEXC.parseMessage('{"channel":"pong","data":1798577985450}').kind, 'pong');
assert.equal(VENUE_SPECS.MEXC.parseMessage('{"channel":"rs.error","data":"Contract [FOO_USDT] not exists"}').wireSym, 'FOO_USDT');
assert.equal(VENUE_SPECS.MEXC.parseMessage('{"channel":"push.ticker","symbol":"A_USDT","data":{"symbol":"B_USDT","lastPrice":1}}').kind, 'malformed');
assert.equal(VENUE_SPECS.MEXC.parseMessage('{"channel":"push.ticker","symbol":"A_USDT","data":{"symbol":"A_USDT","lastPrice":0}}').kind, 'malformed');
assert.equal(VENUE_SPECS.MEXC.parseMessage('not json').kind, 'malformed');

const bnQ = VENUE_SPECS.BINANCE.parseMessage(JSON.stringify({
  stream: 'btcusdt@ticker',
  data: { e: '24hrTicker', E: 1798577962888, s: 'BTCUSDT', c: '47937.00' },
}));
assert.equal(bnQ.kind, 'quotes');
assert.equal(bnQ.items[0].wireSym, 'btcusdt');
assert.equal(bnQ.items[0].price, 47937);
assert.equal(VENUE_SPECS.BINANCE.parseMessage('{"result":null,"id":1}').kind, 'ack');
assert.equal(VENUE_SPECS.BINANCE.parseMessage('{"stream":"btcusdt@ticker","data":{"e":"24hrTicker","s":"ETHUSDT","c":"100"}}').kind, 'malformed');
assert.equal(VENUE_SPECS.BINANCE.parseMessage('{"stream":"btcusdt@ticker","data":{"e":"24hrTicker","s":"BTCUSDT","c":""}}').kind, 'malformed');
assert.equal(VENUE_SPECS.BINANCE.parseMessage('{"stream":"btcusdt@markPrice@1s","data":{"e":"markPriceUpdate","s":"BTCUSDT","p":"47939"}}').kind, 'ignore');

const gtQ = VENUE_SPECS.GATE.parseMessage(JSON.stringify({
  time: 1798577963, time_ms: 1798577963439, channel: 'futures.tickers', event: 'update',
  result: [{ contract: 'BTC_USDT', last: '47929.2' }],
}));
assert.equal(gtQ.kind, 'quotes');
assert.equal(gtQ.items[0].price, 47929.2);
assert.equal(VENUE_SPECS.GATE.parseMessage('{"channel":"futures.pong","event":"","result":null}').kind, 'pong');
assert.equal(VENUE_SPECS.GATE.parseMessage('{"channel":"futures.tickers","event":"update","result":[{"contract":"BTC_USDT","last":"-5"}]}').kind, 'malformed');

const okQ = VENUE_SPECS.OKX.parseMessage(JSON.stringify({
  arg: { channel: 'tickers', instId: 'BTC-USDT-SWAP' },
  data: [{ instType: 'SWAP', instId: 'BTC-USDT-SWAP', last: '47919.9', bidPx: '47919.9', askPx: '47920', ts: '1798577985574' }],
}));
assert.equal(okQ.kind, 'quotes');
assert.equal(okQ.items[0].price, 47919.9);
assert.equal(VENUE_SPECS.OKX.parseMessage('pong').kind, 'pong');
assert.equal(VENUE_SPECS.OKX.parseMessage('{"event":"notice","code":"64010","msg":"notice"}').kind, 'ack');
assert.equal(VENUE_SPECS.OKX.parseMessage('{"arg":{"channel":"tickers","instId":"BTC-USDT"},"data":[{"instType":"SPOT","instId":"BTC-USDT","last":"47919.9"}]}').kind, 'malformed');
console.log('  PASS  LQ3: All 4 venues parse captured live shapes & reject malformed/mismatched/non-positive frames');

// 3. Exact gross indicative P&L with fixed qty and TP1 half locked (LONG & SHORT)
const near = (a, b, eps = 1e-12) => assert.ok(typeof a === 'number' && Math.abs(a - b) <= eps, `Expected ${a} ≈ ${b}`);
const lPre = computeIndicativePnl({ side: 'LONG', qty: 2, entryPx: 100, tp1: 105, tp1Filled: false, notionalUsd: 200 }, 107);
near(lPre.pnlUsd, 14); near(lPre.pnlPct, 7); assert.equal(lPre.tp1Locked, false);
const lPost = computeIndicativePnl({ side: 'LONG', qty: 2, entryPx: 100, tp1: 105, tp1Filled: true, notionalUsd: 200 }, 107);
near(lPost.pnlUsd, 12); near(lPost.lockedUsd, 5); near(lPost.pnlPct, 6);
const sPre = computeIndicativePnl({ side: 'SHORT', qty: 4, entryPx: 50, tp1: 45, tp1Filled: false, notionalUsd: 200 }, 47);
near(sPre.pnlUsd, 12); near(sPre.pnlPct, 6);
const sPost = computeIndicativePnl({ side: 'SHORT', qty: 4, entryPx: 50, tp1: 45, tp1Filled: true, notionalUsd: 200 }, 42);
near(sPost.pnlUsd, 26); // 0.5*4*(50-45) + 0.5*4*(50-42) = 10 + 16 = 26
assert.equal(computeIndicativePnl({ side: 'LONG', qty: 2, entryPx: 100, tp1: null, tp1Filled: true, notionalUsd: 200 }, 107), null, 'TP1 filled with null tp1 must return null');
assert.equal(computeIndicativePnl({ side: 'LONG', qty: 0, entryPx: 100, tp1: 105, tp1Filled: false, notionalUsd: 200 }, 107), null);
assert.equal(computeIndicativePnl({ side: 'LONG', qty: 2, entryPx: 100, tp1: 105, tp1Filled: false, notionalUsd: 200 }, NaN), null);
const noNot = computeIndicativePnl({ side: 'LONG', qty: 2, entryPx: 100, tp1: 105, tp1Filled: false, notionalUsd: null }, 103);
assert.equal(noNot.pnlUsd, 6); assert.equal(noNot.pnlPct, null);
console.log('  PASS  LQ4: Exact fixed-qty LONG/SHORT pre-TP1 and post-TP1 half-locked P&L verified');

// 4. Connection lifecycle with fake WebSocket & fake clock
function makeHarness({ maxPerVenue = 30 } = {}) {
  let now = 1_798_578_000_000;
  let timerSeq = 1;
  const timeouts = new Map();
  const intervals = new Map();
  const sockets = [];
  let hidden = false;
  let changes = 0;

  class FakeWS {
    constructor(url) {
      this.url = url;
      this.readyState = 0;
      this.sent = [];
      this.closed = false;
      this.listeners = new Map();
      sockets.push(this);
    }
    addEventListener(type, fn) {
      if (!this.listeners.has(type)) this.listeners.set(type, []);
      this.listeners.get(type).push(fn);
    }
    emit(type, ev) {
      for (const fn of this.listeners.get(type) || []) fn(ev);
    }
    open() { this.readyState = 1; this.emit('open', {}); }
    msg(data) { this.emit('message', { data }); }
    send(payload) { this.sent.push(payload); }
    close(code = 1000) {
      if (this.closed) return;
      this.closed = true;
      this.readyState = 3;
      this.emit('close', { code });
    }
  }

  const mgr = createLiveQuoteManager({
    WebSocketCtor: FakeWS,
    nowFn: () => now,
    randFn: () => 0.5, // deterministic jitter = 1.0
    maxPerVenue,
    setTimeoutFn: (fn, ms) => { const id = timerSeq++; timeouts.set(id, { fn, at: now + ms, ms }); return id; },
    clearTimeoutFn: (id) => { timeouts.delete(id); },
    setIntervalFn: (fn, ms) => { const id = timerSeq++; intervals.set(id, { fn, nextAt: now + ms, ms }); return id; },
    clearIntervalFn: (id) => { intervals.delete(id); },
    isHiddenFn: () => hidden,
    onChange: () => { changes++; },
  });

  function advance(ms) {
    const target = now + ms;
    while (true) {
      let best = null;
      for (const [id, t] of timeouts.entries()) if (t.at <= target && (!best || t.at < best.at)) best = { kind: 'to', id, at: t.at, fn: t.fn };
      for (const [id, iv] of intervals.entries()) if (iv.nextAt <= target && (!best || iv.nextAt < best.at)) best = { kind: 'iv', id, at: iv.nextAt, fn: iv.fn, ms: iv.ms };
      if (!best) break;
      now = best.at;
      if (best.kind === 'to') timeouts.delete(best.id);
      else intervals.get(best.id).nextAt = now + best.ms;
      best.fn();
    }
    now = target;
  }

  return {
    mgr, sockets, timeouts, intervals,
    getNow: () => now,
    setHidden: (h) => { hidden = h; mgr.handleVisibilityChange(); },
    advance,
    getChanges: () => changes,
  };
}

// 4a. One connection per venue, dedupe identical visible symbols, zero cross-venue fallback
{
  const h = makeHarness();
  h.mgr.updateVisiblePositions([
    { venue: 'MEXC', sym: 'BASEDUSDT' },
    { venue: 'MEXC', sym: 'BASEDUSDT' }, // duplicate
    { venue: 'BINANCE', sym: 'BASEDUSDT' }, // same symbol on different venue -> MUST stay isolated!
    { venue: 'WEIRDVENUE', sym: 'FOOUSDT' }, // unsupported -> unmapped, NO fallback
  ], true);
  assert.equal(h.sockets.length, 2, 'exactly one socket per active supported venue');
  const mx = h.sockets.find((s) => s.url === VENUE_SPECS.MEXC.url);
  const bn = h.sockets.find((s) => s.url === VENUE_SPECS.BINANCE.url);
  mx.open(); bn.open();
  assert.equal(mx.sent.length, 1, 'deduped MEXC sub');
  assert.equal(JSON.parse(mx.sent[0]).param.symbol, 'BASED_USDT');
  assert.equal(bn.sent.length, 1);
  assert.deepEqual(JSON.parse(bn.sent[0]).params, ['basedusdt@ticker']);

  // Quote arrives on MEXC only (plus unsolicited symbol ignored!) -> BINANCE must remain waiting/N/A (no cross-venue fallback!)
  mx.msg(JSON.stringify({ channel: 'push.ticker', symbol: 'UNWANTED_USDT', data: { symbol: 'UNWANTED_USDT', lastPrice: 999, timestamp: h.getNow() } }));
  assert.equal(h.mgr.getQuoteState('MEXC', 'UNWANTEDUSDT').quote, null);
  mx.msg(JSON.stringify({ channel: 'push.ticker', symbol: 'BASED_USDT', data: { symbol: 'BASED_USDT', lastPrice: 0.065, timestamp: h.getNow() } }));
  assert.equal(h.mgr.getQuoteState('MEXC', 'BASEDUSDT').status, 'live');
  assert.equal(h.mgr.getQuoteState('BINANCE', 'BASEDUSDT').status, 'waiting');
  assert.equal(h.mgr.getQuoteState('BINANCE', 'BASEDUSDT').quote, null);
  assert.equal(h.mgr.getQuoteState('WEIRDVENUE', 'FOOUSDT').status, 'unavailable');

  // Verify no private data transmitted anywhere
  for (const s of h.sockets) {
    for (const f of s.sent) assert.ok(!/entry|qty|notional|side|arm|key|secret/i.test(f));
  }

  // Staleness transition: >15s -> stale (pnlAllowed=true), >120s -> stale (pnlAllowed=false)
  h.advance(16_000);
  assert.equal(h.mgr.getQuoteState('MEXC', 'BASEDUSDT').status, 'stale');
  assert.equal(h.mgr.getQuoteState('MEXC', 'BASEDUSDT').pnlAllowed, true);
  assert.equal(h.mgr.getQuoteState('BINANCE', 'BASEDUSDT').status, 'no_quote');
  // MEXC heartbeat fired at 15s!
  assert.ok(mx.sent.some((x) => x === '{"method":"ping"}'), 'MEXC heartbeat ping sent at 15s');
  // Refresh pong prevents silence watchdog; let quote age past 120s
  mx.msg('{"channel":"pong","data":1798578015000}');
  h.advance(55_000);
  mx.msg('{"channel":"pong","data":1798578070000}');
  h.advance(55_000);
  const veryOld = h.mgr.getQuoteState('MEXC', 'BASEDUSDT');
  assert.equal(veryOld.status, 'stale');
  assert.equal(veryOld.pnlAllowed, false, 'quotes >2m old must suppress indicative P&L');

  // Unsub/resub diff when visible symbols change
  h.mgr.updateVisiblePositions([
    { venue: 'MEXC', sym: 'MAGMAUSDT' },
  ], true);
  assert.ok(mx.sent.some((x) => x.includes('"unsub.ticker"') && x.includes('BASED_USDT')), 'MEXC unsubscribed BASED_USDT');
  assert.ok(mx.sent.some((x) => x.includes('"sub.ticker"') && x.includes('MAGMA_USDT')), 'MEXC subscribed MAGMA_USDT');
  assert.equal(bn.closed, true, 'BINANCE socket closed cleanly when no BINANCE positions remain');
  assert.equal(h.mgr.getQuoteState('MEXC', 'BASEDUSDT').quote, null, 'unsubscribed quote cleared');

  // MEXC rs.error marks symbol unavailable without killing socket
  mx.msg('{"channel":"rs.error","data":"Contract [MAGMA_USDT] not exists"}');
  assert.equal(h.mgr.getQuoteState('MEXC', 'MAGMAUSDT').status, 'unavailable');

  // Hidden tab & destroy cleanup
  h.setHidden(true);
  assert.equal(mx.closed, true, 'socket closes when tab hidden');
  assert.equal(h.intervals.size, 0, 'all intervals cleared when hidden');
  assert.equal(h.timeouts.size, 0, 'all timeouts cleared when hidden');
  h.setHidden(false);
  assert.equal(h.sockets.length, 3, 'reconnects when tab becomes visible again');
  h.mgr.destroy();
  assert.equal(h.sockets[2].closed, true, 'destroy closes open socket');
  assert.equal(h.intervals.size, 0);
  assert.equal(h.timeouts.size, 0);
}
console.log('  PASS  LQ5: Dedupe, 1-conn/venue, no cross-venue fallback, stale/no-quote/>2m, heartbeat, unsub/resub, rs.error, hidden/destroy cleanup');

// 4b. Capped exponential reconnect backoff & per-venue symbol cap
{
  const h = makeHarness({ maxPerVenue: 2 });
  h.mgr.updateVisiblePositions([
    { venue: 'MEXC', sym: 'AAAUSDT' },
    { venue: 'MEXC', sym: 'BBBUSDT' },
    { venue: 'MEXC', sym: 'CCCUSDT' },
  ], true);
  assert.equal(h.mgr.getQuoteState('MEXC', 'CCCUSDT').status, 'capped');
  assert.equal(h.mgr.getVenueSummary().cappedCount, 1);

  const delays = [];
  for (let i = 0; i < 6; i++) {
    const s = h.sockets.at(-1);
    s.close(1006); // closed before any valid message
    const pending = [...h.timeouts.values()][0];
    assert.ok(pending, 'reconnect timer scheduled');
    delays.push(pending.ms);
    assert.ok(pending.ms <= LIVE_CONSTANTS.RECONNECT_MAX_MS * 1.2, `delay capped: ${pending.ms}`);
    h.advance(pending.ms);
  }
  assert.deepEqual(delays, [1000, 2000, 4000, 8000, 16000, 30000]);
  h.mgr.destroy();
}
console.log('  PASS  LQ6: Bounded per-venue cap and capped exponential reconnect [1s,2s,4s,8s,16s,30s]');

// 4c. Switching off Positions tab & Pause/Resume closes sockets cleanly
{
  const h = makeHarness();
  h.mgr.updateVisiblePositions([{ venue: 'MEXC', sym: 'BASEDUSDT' }], true);
  h.sockets[0].open();
  h.mgr.setPaused(true);
  assert.equal(h.sockets[0].closed, true);
  assert.equal(h.mgr.getQuoteState('MEXC', 'BASEDUSDT').status, 'paused');
  h.mgr.setPaused(false);
  assert.equal(h.sockets.length, 2);
  h.sockets[1].open();
  h.mgr.updateVisiblePositions([], false);
  assert.equal(h.sockets[1].closed, true);
  assert.equal(h.intervals.size, 0);
  h.mgr.destroy();
}
console.log('  PASS  LQ7: Pause/Resume and tab-switch cleanup verified');

// 4d. Silence watchdog forces reconnect after >60s silence on heartbeat venue
{
  const h = makeHarness();
  h.mgr.updateVisiblePositions([{ venue: 'MEXC', sym: 'BASEDUSDT' }], true);
  h.sockets[0].open();
  h.advance(71_000);
  assert.equal(h.sockets[0].closed, true, 'silent MEXC socket closed by watchdog');
  assert.ok(h.sockets.length >= 2, 'reconnect socket opened after silence watchdog');
  h.mgr.destroy();
}
console.log('  PASS  LQ8: Silence watchdog reconnects stale socket (>60s without pong/data)');

console.log('\nALL 8/8 STAGED LIVE-QUOTES FIXTURE TESTS PASSED!');
