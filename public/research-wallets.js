// Read-only Wallet A research sub-wallet view. Reuses the existing A-Lab snapshot;
// no new polling, exchange requests, ledger writes, or changes to strategy rules.
const esc = value => String(value ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const num = value => value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value);
const ratio = n => num(n) === null ? '—' : (n > 0 ? '+' : '') + Number(n).toFixed(2) + '%';
const money = (n, signed = false) => num(n) === null ? '—' : (n < 0 ? '-' : signed && n > 0 ? '+' : '') + '$' + Math.abs(Number(n)).toLocaleString('en-US',{minimumFractionDigits:2,maximumFractionDigits:2});
const cls = n => num(n) === null || n === 0 ? '' : n > 0 ? 'pos' : 'neg';
const price = v => num(v) !== null && v > 0 ? Number(v).toLocaleString('en-US',{maximumSignificantDigits:8, useGrouping:false}) : '—';
const time = v => v && Number.isFinite(Date.parse(v)) ? new Date(v).toLocaleString([], {month:'short',day:'numeric',hour:'numeric',minute:'2-digit'}) : '—';
const human = v => String(v ?? '—').replaceAll('_',' ');
const empty = (n, message) => '<tr><td colspan="'+n+'" class="empty-cell">'+esc(message)+'</td></tr>';

export function getResearchWallets(snapshot) {
  const groups = [
    { key:'long3043', name:'3043 Native Signal Lab', collection:snapshot?.longLab3043 },
    { key:'m15', name:'Market-Breadth Veto Lab', collection:snapshot?.m15VetoLab }
  ];
  return groups.map(group => ({
    ...group, books:Object.values(group.collection?.books ?? {}).map(book => ({
      book, group, key:group.key+':'+book.id
    }))
  })).filter(group => group.books.length);
}

export function renderResearchWalletPanel(container, snapshot, selectedKey, { onSelect, onTrade } = {}) {
  const groups = getResearchWallets(snapshot);
  const all = groups.flatMap(g => g.books);
  const active = all.find(x => x.key === selectedKey) || all[0];
  if (!active) {
    container.innerHTML='<div class="paper-card"><h3>Wallet A · Research</h3><p class="research-message">Waiting for live Wallet A-Lab data.</p></div>';
    return selectedKey;
  }
  const b=active.book, g=active.group, isM15=g.key==='m15';
  const opens=Array.isArray(b.openTrades)?b.openTrades:[];
  const closed=Array.isArray(b.recentClosed)?b.recentClosed:Array.isArray(b.recentClosedTrades)?b.recentClosedTrades:[];
  const inited = g.collection?.initialized !== false;
  const start=1000;
  const openUsd=t=>num(t.unrealizedPnlUsd ?? t.pnlUsd) ?? ((num(t.unrealizedPnlPct)===null||num(t.notionalUsd)===null)?null:Number(t.unrealizedPnlPct)*Number(t.notionalUsd)/100);
  const closedUsd=t=>num(t.netPnlUsd ?? t.pnlUsd);
  const sumIfKnown=(rows,fn)=>rows.every(x=>fn(x)!==null)?rows.reduce((s,x)=>s+fn(x),0):null;
  const computedUnr=sumIfKnown(opens,openUsd);
  const computedMargin=sumIfKnown(opens,t=>num(t.marginUsd));
  const unr=num(b.unrealizedPnlUsd)??computedUnr;
  const margin=num(b.marginInUse)??computedMargin;
  const eq=num(b.equity);
  const realized=num(b.realizedPnlUsd)??(eq!==null&&unr!==null?eq-start-unr:null);
  const available=num(b.availableBalance)??(realized!==null&&margin!==null?start+realized-margin:null);
  const kpi=(label,value,sub,color='')=>'<div class="kpi"><div class="label">'+esc(label)+'</div><div class="value '+color+'">'+esc(value)+'</div><div class="sub-val">'+esc(sub)+'</div></div>';
  const deck=groups.map(group=>`<div class="research-group-label">${esc(group.name)} <span class="sub-val">· ${group.books.length} isolated books</span></div><div class="research-wallet-grid">${group.books.map(({book:x,key})=>`<button type="button" class="ab-card research-book ${key===active.key?'active':''}" data-research-book="${esc(key)}" aria-pressed="${key===active.key}"><div class="ab-top"><span class="ab-title">${esc(x.label||x.id)}</span><span class="ab-eq ${cls(num(x.roiPct))}">${money(x.equity)}</span></div><div class="sub-val">Return ${ratio(x.roiPct)} · ${esc(x.openCount??'—')} open / ${esc(x.closedCount??'—')} closed · WR ${num(x.winRatePct)===null?'—':esc(x.winRatePct)+'%'}</div></button>`).join('')}</div>`).join('');
  const openRows=opens.map((t,i)=>`<tr tabindex="0" class="trade-clickable" data-research-open="${i}"><td><div class="sym">${esc(t.symbol)}</div><div class="sub-val">${esc(t.exchange??'—')} · ${money(t.marginUsd)} × ${esc(t.leverage??'—')}x</div></td><td><span class="badge ${t.direction==='SHORT'?'badge-rose':'badge-emerald'}">${esc(human(t.state))} · ${esc(t.direction??'—')}</span>${t.ml?.status?`<div class="sub-val">ML: ${esc(human(t.ml.status))}${num(t.ml.pSL)!==null?` · ${Math.round(t.ml.pSL*100)}% stop risk`:''}</div>`:''}</td><td>${price(t.entryPrice)} → ${price(t.lastPrice??t.livePrice)}<div class="sub-val ${cls(openUsd(t))}">${money(openUsd(t),true)} ${ratio(t.unrealizedPnlPct)}</div></td><td class="neg">${price(t.stopLoss)}</td><td class="pos">${price(t.tp1)} / ${price(t.tp2)}</td><td class="sub-val">${esc(time(t.entryTime))}</td></tr>`).join('')||empty(6,'No open virtual positions yet.');
  const states=Object.entries(b.byState??{}).map(([name,x])=>{const n=num(x.trades), w=num(x.wins),wr=num(x.winRatePct)??(n>0&&w!==null?100*w/n:null),p=num(x.netPnlPct),usd=num(x.netPnlUsd);return `<tr><td><strong>${esc(human(name))}</strong></td><td>${esc(n??'—')} (${esc(w??'—')}W)</td><td>${wr===null?'—':wr.toFixed(1)+'%'}</td><td class="${cls(usd??p)}">${ratio(p)}${usd!==null?' ('+money(usd,true)+')':''}</td></tr>`;}).join('')||empty(4,'Waiting for closed trades.');
  const closedRows=closed.map((t,i)=>`<tr tabindex="0" class="trade-clickable" data-research-closed="${i}"><td><div class="sym">${esc(t.symbol)}</div><div class="sub-val">${esc(t.exchange??'—')} · ${esc(time(t.exitTime))}</div></td><td>${esc(human(t.state))} (${esc(t.direction??'—')})</td><td>${price(t.entryPrice)} → ${price(t.exitPrice)}</td><td><span class="badge badge-slate">${esc(t.exitReason??'—')}</span></td><td class="${cls(closedUsd(t)??num(t.netPnlPct))}">${money(closedUsd(t),true)}<div class="sub-val">${ratio(t.netPnlPct)}</div></td></tr>`).join('')||empty(5,'No closed paper trades yet.');
  const mlRows=(b.mlDecisions??[]).slice(-12).reverse().map(t=>`<tr><td>${esc(time(t.at??t.ts))}</td><td>${esc(t.symbol??'—')} ${esc(t.direction??'')}</td><td>${esc(t.reason??t.exitReason??'—')}</td><td>${price(t.exitPrice)}</td><td>${ratio(t.curRPct)}</td></tr>`).join('')||empty(5,'No ML exit decisions logged yet.');
  const gate=g.collection?.comparison?.lastGate;
  let extras=isM15?`<div class="paper-card research-note"><h3>M15 breadth comparison</h3><p>${esc(gate?.valid?'Valid market breadth · '+Number(gate.flushBreadthPct).toFixed(2)+'%':gate?'No veto · '+human(gate.reason):'Waiting for first scan')} · ${esc(g.collection?.comparison?.vetoedEntries??0)} vetoed entries · ${esc(g.collection?.comparison?.noVetoInvalidBreadthScans??0)} invalid scans.</p><p class="sub-val">Native paper parity: no margin/concurrency cap, no liquidation or funding accrual. Not a real-money execution model.</p></div>`:`<div class="paper-card research-note"><h3>Execution stress &amp; controls</h3><p>0.40% cost balance: <strong>${money(b.honestEquity040)}</strong> (${ratio(b.honestRoi040Pct)}) · max drawdown ${ratio(b.maxDrawdownPct)} · ML exits ${esc(b.mlExits??'—')} · pending cliff entries ${esc(b.pendingCliffCount??'—')}</p></div>`;
  container.innerHTML=`<div class="research-wallet-header"><h2>Wallet A · Native research books</h2><p class="sub-val">Separate paper ledgers within the 3040 engine. Select a book below to inspect it. Snapshot updates follow the existing scorecard refresh.</p></div>${deck}<div class="exec-mode-bar research-selected"><div><strong>${esc(b.label??b.id)}</strong><div class="sub-val">${esc(b.rules??'')} ·  ${inited?'Updated '+esc(time(g.collection?.lastRefreshAt??g.collection?.lastUpdatedAt)):'Waiting for initial scan'}</div></div><span class="badge badge-slate">PAPER ONLY</span></div><div class="kpi-grid">${kpi('Wallet equity',money(eq),ratio(b.roiPct)+' total',cls(num(b.roiPct)))}${kpi('Available / margin',money(available),money(margin)+' in '+(b.openCount??opens.length)+' open')}${kpi('Realized PnL',money(realized,true),(b.closedCount??'—')+' closed trades',cls(realized))}${kpi('Unrealized PnL',money(unr,true),'Last engine mark',cls(unr))}${kpi('Win rate / PF',num(b.winRatePct)===null?'—':b.winRatePct+'%', 'PF: '+(num(b.profitFactor)===null?'—':Number(b.profitFactor).toFixed(2)))}${kpi('Max drawdown',num(b.maxDrawdownPct)===null?'—':Number(b.maxDrawdownPct).toFixed(2)+'%', 'Since paper start')}</div>${extras}<div class="paper-card research-ml"><h3>ML brain activity</h3><div class="research-message sub-val">Brain: ${esc(human(b.brainSource??b.mlBrain?.status??'native monitor'))} · ${num(b.mlExits)===null?'':esc(b.mlExits)+' ML exits'}</div><div class="table-wrap"><table><thead><tr><th>Time</th><th>Coin</th><th>Reason</th><th>Price</th><th>Result</th></tr></thead><tbody>${mlRows}</tbody></table></div></div><div class="paper-grid"><div class="paper-card"><h3>Open virtual trades <span class="sub-val">· Click for chart &amp; replay</span></h3><div class="table-wrap"><table><thead><tr><th>Token</th><th>State / Side</th><th>Entry → Live</th><th>Hard SL</th><th>TP1 / TP2</th><th>Opened</th></tr></thead><tbody>${openRows}</tbody></table></div></div><div class="paper-card"><h3>Performance by state</h3><div class="table-wrap"><table><thead><tr><th>State</th><th>Trades</th><th>Win rate</th><th>Net PnL</th></tr></thead><tbody>${states}</tbody></table></div></div></div><div class="paper-card"><h3>Recent closed trades <span class="sub-val">· Click for chart &amp; replay</span></h3><div class="table-wrap"><table><thead><tr><th>Token</th><th>State / Side</th><th>Entry → Exit</th><th>Reason</th><th>Net PnL</th></tr></thead><tbody>${closedRows}</tbody></table></div></div>`;
  container.querySelectorAll('[data-research-book]').forEach(btn=>btn.addEventListener('click',()=>onSelect?.(btn.dataset.researchBook)));
  for(const [attr,rows,isOpen] of [['researchOpen',opens,true],['researchClosed',closed,false]]){
    const domAttr=isOpen?'data-research-open':'data-research-closed';
    container.querySelectorAll('['+domAttr+']').forEach(row=>{
      const run=()=>{const t=rows[Number(row.dataset[attr])];if(t)onTrade?.({...t,pnlUsd:isOpen?openUsd(t):closedUsd(t)},isOpen)};
      row.addEventListener('click',run);row.addEventListener('keydown',e=>{if(e.key==='Enter'||e.key===' '){e.preventDefault();run()}});
    });
  }
  return active.key;
}
