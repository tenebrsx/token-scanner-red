# Minimal Rate-Budgeted Same-Venue Paper-Follow-Up Design (Proposal Only — NOT Deployed)

**Problem:** In `v2.2` (`~/token_scanner_cache/live_tape_v2_2`), `openPosTelemetry` only polls **Wallet A's open trades** (`CTRL_LIVE_VANILLA`). Candidate-only `C1_SL_SCORE72_EARLY` / `C2_HOLD_PRE_BOS_68` triggers (and any short diagnostic triggers) frequently leave the Top-18 scan before `TP1`/`TP2`/`SL`/`8h`, producing `MISSING_SAME_VENUE_FOLLOWUP` and `CENSORED_GAP_GT15M` (~`45–51%` censor rate observed in Round 4B!). Without dedicated read-only follow-up on the **entry venue**, candidate-only trades cannot be graded honestly without dropping them or improperly proxying them to Binance.

## Minimal Architecture (Zero Changes to Production `src/`, Zero Keys, Zero Orders)
Standalone read-only process (`followup_collector_v4.mjs` — **not created/started yet**) reading `research/vanilla_timing_lab/v4/state/events.jsonl` incrementally to learn which `(venue, symbol, entryTs, exitDeadlineTs)` watch tickets are open across `CTRL`, `C1`, `C2` (and diagnostic `S1`), deduplicating tickets by `(venue, symbol)` so overlapping arms share **one** poll!

## Rate-Budgeted Polling Schedule
| Venue | Endpoint (Public, Read-Only) | Cadence | Limit / Request | Weight / Req | Cap (Max Open Tickets) | Peak 1m Budget |
| --- | --- | --- | --- | --- | --- | --- |
| `BINANCE` | `fapi/v1/klines?interval=1m&limit=5` + optional `premiumIndex` (only on settlement boundary) | Every `60s` (aligned to `:05Z` after `1m` close) | `5` closed `1m` bars | `1` (`klines` limit `<= 100`) | `16` unique symbols | **`<= 16` / `2400` (`0.67%`)**; hard skip if shared weight `>= 1500` or `429`/`418` |
| `MEXC` | `contract.mexc.com/api/v1/contract/kline/{SYM_USDT}?interval=Min1&start=..&end=..` | Every `60s` (`:05Z`) | `5` closed `1m` bars | `1` req/sym | `24` unique symbols (`concurrency=2`, `150ms` pacing) | **`<= 24 req/min`** |
| `GATE` | Unreachable from this host (`ERR fetch failed`) | **Disabled (fail-closed)** | — | `0` | `0` | **`0`** — record `GATE_UNAVAILABLE_FROM_HOST` explicitly! |
| `OKX` | Unreachable / unwired from this host | **Disabled (fail-closed)** | — | `0` | `0` | **`0`** — record `OKX_UNAVAILABLE_FROM_HOST` explicitly! |

## Hard Safety & Data-Integrity Rules
1. **Single-flight + batch `AbortController`:** identical to `v3_5` — `hardDeadlineMs = 20_000`, lock held until actual settle, `ABORTED_BATCH_DEADLINE` logged for skipped tickets, `0` overlapping polls.
2. **Contiguous bar verification & permanent gap censor:** persist `lastClosedBarOpenTs` per ticket. Paginate up to `1` backlog call (`limit=60`) on brief restart (`<= 60m`); if any `1m` bar is still missing or downtime `> 60m`, emit `CENSORED_GAP` permanently (never skip over missing wicks!).
3. **Strict next-bar executable fill:** record `observedWallMs` on every poll; entry fill for a signal uses the first full `1m` open with `barOpenTs >= ceil(decisionObservedWallMs / 60_000) * 60_000`, **never** the already-started minute.
4. **Funding provenance:** Binance fetches `fapi/v1/fundingRate` once per `8h` settlement window after close (verified mark or `UNVERIFIED_MARK`); MEXC marks `MEXC_FUNDING_UNAVAILABLE_IN_LIGHT_POLL` until explicitly wired. Never synthesize `0` funding as verified cash!
5. **Isolated storage & disk guard:** writes strictly to `research/vanilla_timing_lab/v4/followup_bars/YYYY-MM-DD.jsonl.gz` (est. **`< 3 MiB/day`** for `<= 40` active tickets at `1` poll/min). Non-destructive `5 GiB` `fs.statfs` warning.
6. **Zero cross-venue proxy:** missing `GATE`/`OKX` follow-up stays explicitly `MISSING_SAME_VENUE_FOLLOWUP` so `MEXC`/`BINANCE` cohorts remain uncontaminated and `GATE`/`OKX` exposure is transparently reported.
7. **Deployment gate:** Dot reviews & approves rate budget before writing or launching the collector; never shares state/locks with `PID 12883` or `PID 8711`.
