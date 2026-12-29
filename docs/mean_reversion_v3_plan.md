# Mean Reversion v3: plan to fix it

## Why v2.1 is broken

v2.1 in [meanReversion.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/meanReversion.js#L60-L92) is an **additive point score**. Funding, distance from a recent high and flow all add up, but **nothing has to break** before it says "short". That produced two failures you caught live:

````carousel
![BIGTIMEUSDT: 75 "Trigger ready" while holding a high-base bull flag above VWAP](/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.user_uploaded/media_1798351720964_92ecc49f.jpg)
<!-- slide -->
![BTWUSDT: 65 "Near short" after bleeding −12% and sitting −0.96σ below VWAP](/Users/tenebrisx/.gemini/antigravity/brain/30534ddc-7aee-44d9-a10b-7fa18af18fa8/.user_uploaded/media_1798351537331_4690ec50.jpg)
````

| Case | What the chart shows | Why v2.1 fired |
|---|---|---|
| `BIGTIMEUSDT` → **75 Trigger ready** | +45% impulse, then a tight flag **above** VWAP with higher lows, −0.51% funding **52 min before settlement** | Funding ≤ −0.35% = 45/45 pts on its own. A flag ~5% under the spike wick counted as a "deep stall" (+20). Spot CVD gave +10. **Structure scored 0/15 and it still reached 75.** |
| `BTWUSDT` → **65 Near short** | A 2-day downtrend, −12% in 24h, already below VWAP, RSI 38 | No check that price was ever stretched **above** equilibrium. A crash counted as "off the high" (+15), late shorts' funding counted as exhaustion (+25), and "below VWAP" counted as a crack (+25). |

> [!IMPORTANT]
> The root problem is the design, not the thresholds. Mean reversion is a **sequence**: stretched above fair value → stops going up → structure breaks → price moves back toward fair value. An additive score can't express "this has to happen first". v3 will be a **gated state machine**, and its number will be a **calibrated hit rate** instead of made-up points.

---

## Stages at a glance

```mermaid
flowchart LR
  S0["Stage 0: Hotfix (stop the lying today)"] --> S1["Stage 1: Define ground truth"]
  S1 --> S2["Stage 2: Build feature set"]
  S2 --> S3["Stage 3: Discovery on H1 2026, blind check on H2 2025"]
  S3 --> S4["Stage 4: Build v3 state machine + calibrated score"]
  S4 --> S5["Stage 5: Regression fixtures + replay parity"]
  S5 --> S6["Stage 6: Shadow mode in Monitor (v2 vs v3 live)"]
  S6 --> S7["Stage 7: Promote + align Watchlist / NEAR_EXHAUSTION"]
```

| Stage | Output | Rough effort |
|---|---|---|
| 0 Hotfix | Hard caps in v2.1, honest labels | ~15 min |
| 1 Ground truth | Labeled event dataset (gainers **and** losers) | ~30 min build + ~10 min run |
| 2 Features | ~20 point-in-time features per event | ~30 min |
| 3 Discovery | Gate thresholds that hold in both halves | ~20–40 min of runs |
| 4 v3 engine | `meanReversionV3.js` + calibration table | ~45 min |
| 5 Tests | Golden fixtures, unit tests, live-tape parity | ~20 min |
| 6 Shadow | v3 next to v2 in the Monitor tab, forward graded | 1–2 weeks of live data |
| 7 Promote | v3 replaces the column; watchlist and state machine aligned | ~30 min |

---

## Stage 0: Hotfix (same session, no research needed)

The goal is to make the current meter **stop recommending shorts it can't justify** while we build v3. Three changes in `computeMeanReversionScore`:

1. **No structural crack → capped at 45 (Watch).** "Crack" means price closed below VWAP **after being above it in the last N bars**, or a bearish CHoCH / SFP high, or a lower high plus a close under the flag floor. Funding and stall alone can never reach Near short or Trigger ready.
2. **Never stretched above the mean → capped at 20 (Calm).** If price hasn't been meaningfully above VWAP recently (for example peak z < +1.5σ over the last ~6h) **and** it's below VWAP now, there's nothing to revert. This fixes `BTWUSDT`.
3. **Funding only counts when it fits the context.** Negative funding earns points only if price is above equilibrium, or after settlement. Pre-settlement extreme funding while price holds above VWAP becomes a **squeeze-risk warning** instead of points. This fixes `BIGTIMEUSDT`.

I'll also rename **Trigger ready → Cracking** in the UI so the label describes what the chart is doing rather than telling you to act. The 2-bar hysteresis stays.

> [!NOTE]
> Stage 0 is a guardrail, not the answer. The thresholds in it are deliberately conservative placeholders until Stage 3 replaces them with numbers the data supports.

---

## Stage 1: Define ground truth (what "correct" means)

Right now we grade "lower 12h later", which rewards random drift in a year when BTC fell 44%. v3 gets a stricter, mean-reversion-specific label.

**Universe:** every roster coin-bar in `H2 2025` + `H1 2026`, **both gainers and losers**, matching what the live scanner shows. The earlier studies only fed in pumped coins, which is exactly why `BTWUSDT` slipped through.

**Per-event outcome labels** (computed on real 1m bars, with exact funding settlements crossed):

| Label | Definition |
|---|---|
| `REVERTED` | Touches the equilibrium anchor (macro VWAP) **before** going +1.5 ATR above entry, within 12h |
| `CONTINUED` | Goes +1.5 ATR above entry first (squeeze / continuation) |
| `DRIFTED` | Neither within 12h |
| `ALREADY_BELOW` | Price was already at or below equilibrium at signal time (nothing to revert) |

**Also tracked per event:** MAE, MFE, time-to-revert, and funding paid.

**Archetype tags**, so we can measure each failure mode directly:
- `HIGH_BASE_FLAG` (BIGTIME-type): impulse, then ≥4 bars holding above VWAP with higher lows
- `BLEEDER` (BTW-type): below the macro mean for most of the prior 24–48h
- `BLOW_OFF` (a true top): z ≥ +2.5σ above the macro mean, then a lower high

---

## Stage 2: Feature set (point-in-time only, no lookahead)

| Family | Features |
|---|---|
| **Equilibrium (the actual "mean")** | Impulse-anchored VWAP, 72h VWAP, 4h EMA20. Distance from each in **ATR multiples and σ**, not raw %. |
| **Dislocation history** | Peak z above the macro mean in the last 6h / 24h, bars since that peak, whether the peak came **after** the local low (pump vs. bleed) |
| **Structure** | Flag floor (lowest low since the peak), higher-low count, lower-high flag, close-below-floor, fresh VWAP cross from above, CHoCH / SFP |
| **Flow** | Real perp taker delta from 1m chunks (last 1 / 4 / 8 bars), OI change 1h / 4h, OI-vs-price divergence |
| **Funding (in context)** | Rate, minutes to settlement, pre vs. post settlement, rate × side-of-mean interaction |
| **Momentum decay** | 5-bar ROC slope, RSI(14), range compression since the peak |

> [!WARNING]
> **Data limits are unchanged.** The historical vaults have **no real Spot CVD, L2 depth or liquidations** (Spot CVD is a perp × 0.72 proxy). v3's historical gates will use perp flow only. Real Spot CVD gets validated in Stage 6 using `live_tape`.

---

## Stage 3: Discovery and gate design (overfitting controls)

- **Train on `H1 2026`, test blind on `H2 2025`.** A gate ships only if it improves `REVERTED` precision and MAE in **both** halves.
- **Few thresholds per feature (2–3 levels)** and **monotonic behaviour required**. If "more stretched" doesn't mean "more likely to revert" in both halves, the feature is dropped.
- **Archetype check:** every candidate gate is scored separately on `HIGH_BASE_FLAG`, `BLEEDER` and `BLOW_OFF`. A gate that lets BIGTIME-style flags or BTW-style bleeders reach the top stage is rejected, whatever its overall PF.
- **Execution check:** the top v3 stage is simulated as a short with a structural stop (flag high + buffer) under REAL and STRESS friction, so we know whether it's **tradeable** and not just "directionally right".

**Questions this stage answers with data instead of opinion:**
1. Which mean works best: 24h VWAP, 72h VWAP or 4h EMA20?
2. How stretched does price need to be (in σ / ATR) before reversion beats continuation?
3. Does waiting for **post-settlement** fix the BIGTIME problem, and by how much?
4. Where is the line below the mean where shorting turns into catching bottoms?

---

## Stage 4: Build v3 as a state machine

```mermaid
stateDiagram-v2
  [*] --> Calm
  Calm --> Stretched: peak z above macro mean ≥ gate, peak after local low
  Stretched --> Holding: ≥ N bars above VWAP with higher lows (flag)
  Stretched --> Cracking: close below flag floor or VWAP cross from above, with neg delta and OI not rising
  Holding --> Cracking: same crack conditions
  Holding --> Calm: new high above peak (continuation)
  Cracking --> Reverting: price reaches equilibrium
  Cracking --> Calm: reclaim of flag high (invalidated)
  Stretched --> Calm: time decay without crack
  Calm --> Calm: below the mean (bleeder) stays Calm
```

- **Holding** is shown as a **warning** ("bull flag above VWAP, squeeze risk") and never as a short cue.
- **The number shown is a calibrated hit rate**: for the current stage plus feature bucket, "X% reverted to the mean before +1.5 ATR in 12 months of data (n = …)". It's a lookup from Stage 3 results, not hand-picked points.
- **Every call carries its invalidation level** (flag high / peak + buffer) so the inspector card shows exactly where the thesis is wrong.
- Lives in a new pure module, `src/engine/meanReversionV3.js`, so v2.1 keeps running untouched until Stage 7.

---

## Stage 5: Regression fixtures and parity

- **Golden fixtures** in `tests/meanReversionV3.test.js`, built from real candle shapes:
  - `BIGTIMEUSDT` flag (−0.51% funding, pre-settlement, above VWAP) → must be **Holding**, never Cracking
  - `BTWUSDT` bleeder (−12% 24h, −0.96σ) → must be **Calm**
  - A historical blow-off that cracked VWAP → must reach **Cracking**
  - The same blow-off reclaiming its flag high → must invalidate back to **Calm**
- **Live-tape parity:** replay recorded `live_tape` cycles through v3 and require 100% stage parity (also fix the `computeFundingClock()` `Date.now()` issue so funding-timing features replay exactly).

---

## Stage 6: Shadow mode (live, no wallet impact)

- v3 runs **next to** v2.1. The Monitor tab gets `MRV3_STRETCHED`, `MRV3_HOLDING`, `MRV3_CRACKING`, graded at 1h / 4h / 12h against the Stage 3 benchmarks.
- This is where **real Spot CVD and L2** (from `live_tape`) get tested as extra confirmation for Cracking. That's data history can't give us.
- Shadow wallets A–E / M / S stay untouched, as you asked.

## Stage 7: Promote and align

- If shadow results stay in line with the historical benchmarks, v3 replaces the Mean Rev column and inspector card.
- Then align the rest of the board so nothing contradicts it: the **Shorts watchlist** uses v3 Cracking as one of its gates, and **NEAR_EXHAUSTION** in [stateMachine.js](file:///Users/tenebrisx/Downloads/token-scanner/src/engine/stateMachine.js#L284-L297) is demoted to v3's Stretched/Holding semantics (fixing the 88.8%-on-green-candles problem along the way).

---

## Success criteria (what must be true to ship)

| Check | Target |
|---|---|
| Archetype fixtures | 0 BIGTIME-type flags or BTW-type bleeders reach Cracking, in fixtures **and** in the 12-month data |
| Stage separation | `REVERTED` rate rises monotonically Calm → Stretched → Cracking in **both** halves |
| Cracking precision | Clearly above the v2.1 Trigger-ready baseline (61.8% "lower @12h") under the **stricter** reverted-to-mean label, in both halves |
| Risk | Cracking median MAE below Stretched and below v2.1 |
| Tradeability | Cracking short with a structural stop: PF > 1.0 under REAL and ≥ ~1.0 under STRESS in both halves, or it ships as a **read-only indicator** with that stated plainly |
| Calibration | Displayed hit rate within ~5 pts of realised in the blind half |

> [!CAUTION]
> I'm not promising a 75% indicator. The whole 12-month record says top-calling on perp-only data tops out around 55–68% directional accuracy. If v3 can't beat v2.1 under the stricter label in **both** halves, the honest result is "v3 is a context meter, not an entry signal", and the UI will say so.

---

## Decisions I need from you

1. **Trade horizon:** grade reversion within **12h** (my default), or shorter, like 4h?
2. **What counts as "reverted":** touching the **macro VWAP** (my default), or a fixed −X% / −X ATR drop?
3. **Display:** calibrated **hit rate + stage** (recommended), or keep a 0–100 score?
4. **Stage 0 hotfix:** ship it right away so the dashboard stops showing calls like the BIGTIME one while Stages 1–4 run?
