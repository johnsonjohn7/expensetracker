/* Investments: stocks (Yahoo, unofficial), mutual funds (AMFI NAV), gold (grams, purity, targets). */
// gold purities and forms come from the Lists sheet ('Gold purity': value = 22K, detail = 0.916; 'Gold form')
Object.defineProperties(globalThis, {
  PURITY: { get: () => Object.fromEntries(uniqList([...listOf('Gold purity').map(r => [r.value, Number(r.detail) || 1]), ['24K', 1]].map(JSON.stringify)).map(JSON.parse)) },
  GOLD_FORMS: { get: () => listOf('Gold form').map(r => r.value) }
});
const OZ = 31.1035; // grams per troy ounce

const Invest = {
  day: {}, // holding id -> previous close (for today's change; not saved)

  gold() { return Store.group('gold', { auto: true, premium: 0, manual24: 0, rate24: 0, at: '', targetGrams: 0, targetValue: 0, targetDate: '' }); },
  rate24() { const g = this.gold(); return g.auto ? (g.rate24 || g.manual24) : (g.manual24 || g.rate24); },
  pureGrams(h) { return h.qty * (PURITY[h.purity] ?? 1); },
  price(h) { return h.type === 'Gold' ? (PURITY[h.purity] ?? 1) * this.rate24() : (h.price || h.avgPrice); },
  value(h) { return h.qty * this.price(h); },
  cost(h) { return h.qty * h.avgPrice; },
  totals() {
    const t = { value: 0, cost: 0, day: 0, by: { Stock: 0, 'Mutual Fund': 0, Gold: 0, 'Insurance Plan': 0, 'Chit Fund': 0 }, grams: 0, pure: 0 };
    for (const h of Store.data.Holdings) {
      const v = this.value(h); t.value += v; t.cost += this.cost(h); t.by[h.type] = (t.by[h.type] || 0) + v;
      if (h.type === 'Gold') { t.grams += h.qty; t.pure += this.pureGrams(h); }
      if (this.day[h.id]) t.day += h.qty * (h.price - this.day[h.id]);
    }
    return t;
  },

  /** Refresh prices (at most hourly unless forced). Returns {changed, failed[]} */
  async refresh(force = false) {
    if (!force && Date.now() - Number(localStorage.getItem('et_inv_at') || 0) < 3600e3) return null;
    const H = Store.data.Holdings, g = this.gold(), failed = [];
    const stocks = H.filter(h => h.type === 'Stock' && h.symbol), mfs = H.filter(h => h.type === 'Mutual Fund' && h.symbol);
    const needGold = g.auto && (H.some(h => h.type === 'Gold') || g.targetGrams || g.targetValue);
    if (!stocks.length && !mfs.length && !needGold) return null;
    let changed = false; const now = new Date().toISOString();
    const syms = [...new Set(stocks.map(h => h.symbol))]; if (needGold) syms.push('GC=F', 'USDINR=X');
    try {
      if (syms.length) {
        const q = await (await fetch('api/quote?symbols=' + encodeURIComponent(syms.join(',')))).json();
        for (const h of stocks) { const x = q[h.symbol]; if (x?.price) { h.price = x.price; h.priceAt = now; this.day[h.id] = x.prev; changed = true; } else failed.push(h.symbol); }
        if (needGold) {
          const gc = q['GC=F']?.price, fx = q['USDINR=X']?.price;
          if (gc && fx) { g.rate24 = Math.round(gc * fx / OZ * (1 + g.premium / 100)); g.at = now; for (const [k, v] of [['rate24', String(g.rate24)], ['at', g.at]]) { const r = Store.data.Settings.find(s => s.key === 'gold.' + k); r ? (r.value = v) : Store.data.Settings.push({ key: 'gold.' + k, value: v }); } changed = true; }
          else failed.push('gold price');
        }
      }
      if (mfs.length) {
        const n = await (await fetch('api/mf/nav?codes=' + mfs.map(h => h.symbol).join(','))).json();
        for (const h of mfs) { const x = n[h.symbol]; if (x?.nav) { h.price = x.nav; h.priceAt = x.date; changed = true; } else failed.push(h.name); }
      }
    } catch { failed.push('server/internet'); }
    localStorage.setItem('et_inv_at', String(Date.now()));
    if (changed) Store.commit();
    return { changed, failed };
  }
};

/* ---------- view ---------- */
Views.investments = () => {
  const T = Invest.totals(), g = Invest.gold(), r24 = Invest.rate24(), pl = T.value - T.cost;
  const pct = v => (v >= 0 ? '+' : '') + v.toFixed(1) + '%';
  const last = Number(localStorage.getItem('et_inv_at') || 0);
  const row = h => {
    const v = Invest.value(h), c = Invest.cost(h), p = v - c, unit = h.type === 'Gold' ? 'g' : h.type === 'Stock' ? 'sh' : 'u';
    const chitEnd = h.type === 'Chit Fund' && h.buyDate && h.months ? addMonths(String(h.buyDate).slice(0, 7), h.months - 1) : '';
    const meta = h.type === 'Chit Fund' ? `${esc(h.broker || '')} · ${h.paidCount || 0}/${h.months || '?'} paid · ${money(c)} of ${money(h.chitValue)}${chitEnd ? ' · last ' + fmtMonth(chitEnd) : ''}${h.notes ? ' · ' + esc(h.notes) : ''}${h.months ? bar((h.paidCount || 0) / h.months * 100) : ''}`
      : h.type === 'Insurance Plan' ? `${esc(h.broker || '')} · invested ${money(c)}${h.buyDate ? ' · matures ' + esc(h.buyDate) : ''}${h.notes ? ' · ' + esc(h.notes) : ''}`
      : h.type === 'Gold' ? `${esc(h.broker || '')} · ${h.purity} · ${(+h.qty).toFixed(3)} g${h.buyDate ? ' · ' + esc(h.buyDate) : ''}`
      : `${(+h.qty).toLocaleString()} ${unit} × ${money(Invest.price(h), 2)} · avg ${money(h.avgPrice, 2)}${h.priceAt ? '' : ' · <span class="warn">no live price</span>'}`;
    return `<div class="tx"><div class="av">${esc({ Gold: 'AU', Stock: 'EQ', 'Mutual Fund': 'MF', 'Insurance Plan': 'IN', 'Chit Fund': 'CF' }[h.type] || '··')}</div>
      <div class="mid"><div class="desc">${esc(h.name || h.symbol)}</div><div class="meta">${meta}</div></div>
      <div class="amt">${money(v)}<div class="small ${p >= 0 ? 'pos' : 'bad'}">${c ? pct(p / c * 100) : ''}</div></div>
      <div class="acts"><button class="icon-btn" data-hedit="${h.id}" aria-label="Edit">${icon('edit')}</button><button class="icon-btn" data-hdel="${h.id}" aria-label="Delete">${icon('trash')}</button></div></div>`;
  };
  const section = (type, title, ic) => { const hs = Store.data.Holdings.filter(h => h.type === type).sort((a, b) => Invest.value(b) - Invest.value(a));
    return `<div class="panel"><div class="panel-h"><h3>${icon(ic)}${title}</h3><span class="mono">${money(T.by[type] || 0)}</span></div>${hs.map(row).join('') || `<div class="empty small">No ${title.toLowerCase()} yet.</div>`}</div>`; };

  // gold target
  const months = g.targetDate ? Math.max(1, Math.round((new Date(g.targetDate) - Date.now()) / (30.4 * 864e5))) : null;
  const needG = Math.max(0, g.targetGrams - T.pure), goldVal = T.by.Gold || 0, needV = Math.max(0, g.targetValue - goldVal);
  const target = (g.targetGrams || g.targetValue) ? `
      ${g.targetGrams ? `<div class="small">Grams: <b>${T.pure.toFixed(2)} g</b> of ${g.targetGrams} g (24K-equivalent)</div>${bar(T.pure / g.targetGrams * 100)}
        <div class="small muted">${needG ? `${needG.toFixed(2)} g to go${months ? ` · buy ${(needG / months).toFixed(2)} g/month ≈ ${money(needG / months * r24)}/month until ${g.targetDate}` : ''}` : '🎉 Gram target reached!'}</div>` : ''}
      ${g.targetValue ? `<div class="small" style="margin-top:10px">Value: <b>${money(goldVal)}</b> of ${money(g.targetValue)}</div>${bar(goldVal / g.targetValue * 100)}
        <div class="small muted">${needV ? `${money(needV)} to go${months ? ` · ≈ ${money(needV / months)}/month` : ''}` : '🎉 Value target reached!'}</div>` : ''}`
    : '<div class="small muted">No gold target set. Use "Gold settings & target".</div>';

  return `<div class="tiles">
      ${tile('Current value', money(T.value), `${Store.data.Holdings.length} holdings`, 'trend')}
      ${tile('Invested', money(T.cost), '', 'wallet')}
      ${tile('Profit / loss', `<span class="${pl >= 0 ? 'pos' : 'bad'}">${money(pl)}</span>`, T.cost ? pct(pl / T.cost * 100) : '', 'chart')}
      ${tile("Today's change", money(T.day), 'stocks only', 'spark')}
      ${tile('Gold', T.grams.toFixed(2) + ' g', `${T.pure.toFixed(2)} g pure · ${money(goldVal)}`, 'piggy')}
    </div>
    <div class="panel"><div class="row"><button class="btn primary" id="add-h">${icon('plus')}Add holding</button><button class="btn" id="ref-h">${icon('repeat')}Refresh prices</button>
      <span class="small muted shrink">${last ? 'Prices checked ' + new Date(last).toLocaleString() : 'Prices not fetched yet'}</span></div>
      <p class="small muted">Mutual fund NAVs: AMFI (official, daily). Stocks &amp; gold: Yahoo Finance (unofficial, ~15 min delay). If a price fails, your manual / last price is used.</p></div>
    <div class="grid two">
      <div class="panel"><div class="panel-h"><h3>${icon('chart')}Allocation</h3></div><div class="chart-box" style="height:180px"><canvas id="c-alloc" aria-label="Allocation by asset type"></canvas></div></div>
      <div class="panel"><div class="panel-h"><h3>${icon('piggy')}Gold rate &amp; target</h3><button class="btn sm" id="gold-set">${icon('settings')}Gold settings & target</button></div>
        <div class="row mono"><span>24K: <b style="color:var(--g1)">${r24 ? money(r24) : '—'}</b>/g</span><span>22K: ${r24 ? money(r24 * PURITY['22K']) : '—'}/g</span></div>
        <div class="small muted">${g.auto ? `Auto estimate (international price × USD-INR + ${g.premium}% India premium)${g.at ? ' · ' + new Date(g.at).toLocaleString() : ''}` : 'Manual rate'}</div>
        <hr style="border-color:var(--line)">${target}</div>
    </div>
    ${section('Stock', 'Stocks', 'trend')}${section('Mutual Fund', 'Mutual funds', 'chart')}${section('Gold', 'Gold', 'piggy')}${section('Insurance Plan', 'Insurance plans', 'target')}${section('Chit Fund', 'Chit funds', 'repeat')}
    <p class="small muted">Insurance plan values are not fetched automatically. Update them from your insurer's app with the edit button.</p>`;
};

After.investments = () => {
  const T = Invest.totals(), labels = ['Stocks', 'Mutual funds', 'Gold', 'Insurance plans', 'Chit funds'], vals = [T.by.Stock || 0, T.by['Mutual Fund'] || 0, T.by.Gold || 0, T.by['Insurance Plan'] || 0, T.by['Chit Fund'] || 0];
  chart('c-alloc', { type: 'bar', data: { labels: labels.map((l, i) => `${l} ${T.value ? Math.round(vals[i] / T.value * 100) : 0}%`), datasets: [{ data: vals, backgroundColor: '#00ff41', borderRadius: 4, maxBarThickness: 26 }] },
    options: { indexAxis: 'y', scales: { x: { ticks: { callback: v => money(v) }, grid: { color: 'rgba(0,255,65,.08)' } }, y: { grid: { display: false } } } } });
  $('#add-h').onclick = () => holdingForm();
  $('#ref-h').onclick = async () => { UI.toast('Fetching prices…'); const r = await Invest.refresh(true); render();
    UI.toast(!r ? 'Nothing to update' : r.failed.length ? 'Some prices failed: ' + r.failed.slice(0, 3).join(', ') : 'Prices updated ✓'); };
  $('#gold-set').onclick = goldSettings;
  $$('[data-hedit]').forEach(b => b.onclick = () => holdingForm(Store.data.Holdings.find(h => h.id === b.dataset.hedit)));
  $$('[data-hdel]').forEach(b => b.onclick = () => { if (confirm('Delete this holding?')) { Store.data.Holdings = Store.data.Holdings.filter(h => h.id !== b.dataset.hdel); Store.commit(); render(); } });
};

/* ---------- forms ---------- */
function holdingForm(h) {
  const isNew = !h; h = h ? { ...h } : { type: 'Stock', purity: '24K', broker: '' };
  const ex = /\.NS$/.test(h.symbol || '') ? 'NS' : /\.BO$/.test(h.symbol || '') ? 'BO' : h.symbol ? 'X' : 'NS';
  UI.modal(`<form id="hf"><div class="modal-h"><h3>${isNew ? 'Add' : 'Edit'} holding</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="seg" role="group" aria-label="Type">${['Stock', 'Mutual Fund', 'Gold', 'Insurance Plan', 'Chit Fund'].map(t => `<button type="button" data-ht="${t}">${t}</button>`).join('')}</div>
    <div data-for="Stock"><div class="row"><label>Symbol<input name="sym" value="${esc((h.symbol || '').replace(/\.(NS|BO)$/, ''))}" placeholder="e.g. RELIANCE, TCS, INFY" style="text-transform:uppercase"></label>
      <label>Exchange<select name="ex"><option value="NS" ${ex === 'NS' ? 'selected' : ''}>NSE</option><option value="BO" ${ex === 'BO' ? 'selected' : ''}>BSE</option><option value="X" ${ex === 'X' ? 'selected' : ''}>Other / US (as typed)</option></select></label></div></div>
    <div data-for="Mutual Fund"><label>Search fund (name or AMFI code)<input id="mf-q" autocomplete="off" placeholder="e.g. parag parikh flexi direct growth"></label>
      <div id="mf-res" class="small"></div><input type="hidden" name="code" value="${esc(h.type === 'Mutual Fund' ? h.symbol || '' : '')}">
      <div class="small" id="mf-sel">${h.type === 'Mutual Fund' && h.symbol ? `Selected: <b>${esc(h.name)}</b> (${esc(h.symbol)})` : ''}</div></div>
    <div data-for="Gold"><div class="row"><label>Form<select name="form">${GOLD_FORMS.map(f => `<option ${f === h.broker ? 'selected' : ''}>${f}</option>`).join('')}</select></label>
      <label>Purity<select name="purity">${Object.keys(PURITY).map(p => `<option ${p === h.purity ? 'selected' : ''}>${p}</option>`).join('')}</select></label></div></div>
    <div data-for="Chit"><div class="row"><label>Chit value<input name="chitValue" type="number" inputmode="decimal" value="${h.chitValue || ''}" placeholder="e.g. 200000"></label>
      <label>Total months<input name="months" type="number" min="1" value="${h.months || ''}"></label><label>Instalments paid<input name="paidCount" type="number" min="0" value="${h.paidCount ?? ''}"></label></div></div>
    <label>Name / description<input name="name" value="${esc(h.name || '')}" placeholder="optional for stocks"></label>
    <div class="row"><label id="q-lbl" data-for="Stock Mutual Gold">Quantity<input name="qty" type="number" inputmode="decimal" step="any" min="0" required value="${h.qty ?? ''}"></label>
      <label id="p-lbl">Average buy price<input name="avg" type="number" inputmode="decimal" step="any" min="0" value="${h.type === 'Gold' ? (h.qty * h.avgPrice || '') : (h.avgPrice ?? '')}"></label></div>
    <div data-for="Stock Mutual Fund Insurance Chit"><div class="row"><label id="b-lbl">Broker / platform<input name="broker" value="${esc(h.type !== 'Gold' ? h.broker : '')}" placeholder="Zerodha, Groww…"></label>
      <label id="c-lbl" data-for="Stock Mutual Insurance">Current price (manual fallback)<input name="price" type="number" inputmode="decimal" step="any" value="${h.price || ''}"></label></div></div>
    <div data-for="Gold Insurance Chit"><div class="row"><label id="d-lbl">Purchase date<input name="buyDate" type="date" value="${esc(h.buyDate || '')}"></label><label>Notes<input name="notes" value="${esc(h.notes || '')}"></label></div></div>
    <button class="btn primary block" type="submit">${icon('check')}Save</button></form>`, d => {
    const f = $('#hf', d);
    const paint = () => {
      $$('[data-ht]', f).forEach(b => b.classList.toggle('on', b.dataset.ht === h.type));
      $$('[data-for]', f).forEach(el => el.classList.toggle('hidden', !el.dataset.for.split(' ').some(t => h.type.startsWith(t))));
      $('#q-lbl', f).firstChild.textContent = h.type === 'Gold' ? 'Grams' : h.type === 'Stock' ? 'Quantity (shares)' : 'Units';
      const ins = h.type === 'Insurance Plan', chit = h.type === 'Chit Fund';
      $('#p-lbl', f).firstChild.textContent = h.type === 'Gold' ? 'Total amount paid (optional)' : h.type === 'Stock' ? 'Average buy price' : ins ? 'Total invested so far' : chit ? 'Total paid so far' : 'Average NAV (buy)';
      $('#b-lbl', f).firstChild.textContent = ins ? 'Insurer' : chit ? 'Organiser' : 'Broker / platform';
      $('#c-lbl', f).firstChild.textContent = ins ? 'Current value' : 'Current price (manual fallback)';
      $('#d-lbl', f).firstChild.textContent = ins ? 'Maturity date (optional)' : chit ? 'First instalment date' : 'Purchase date';
      if (ins || chit) f.qty.value = 1;
    };
    // "Mutual Fund".startsWith("Mutual") - data-for uses first word
    $$('[data-for]', f).forEach(el => el.dataset.for = el.dataset.for.replace('Mutual Fund', 'Mutual'));
    $$('[data-ht]', f).forEach(b => b.onclick = () => { h.type = b.dataset.ht; paint(); });
    let t; $('#mf-q', f).oninput = e => { clearTimeout(t); const q = e.target.value.trim(); if (q.length < 3) return;
      t = setTimeout(async () => {
        $('#mf-res', f).textContent = 'Searching AMFI…';
        try { const r = await (await fetch('api/mf/search?q=' + encodeURIComponent(q))).json();
          $('#mf-res', f).innerHTML = Array.isArray(r) && r.length ? r.map(x => `<button type="button" class="chip" style="display:block;text-align:left;margin:4px 0;width:100%" data-code="${x.code}" data-name="${esc(x.name)}" data-nav="${x.nav}">${esc(x.name)} <span class="muted">· NAV ${x.nav}</span></button>`).join('') : 'No match. Try fewer words.';
          $$('[data-code]', f).forEach(b => b.onclick = () => { f.code.value = b.dataset.code; f.elements.name.value = b.dataset.name; f.price.value = b.dataset.nav;
            $('#mf-sel', f).innerHTML = `Selected: <b>${esc(b.dataset.name)}</b> (${b.dataset.code})`; $('#mf-res', f).innerHTML = ''; });
        } catch { $('#mf-res', f).textContent = 'Search failed. Is server.py running and online?'; }
      }, 400); };
    paint();
    f.onsubmit = async e => {
      e.preventDefault(); const v = Object.fromEntries(new FormData(f)), qty = parseFloat(v.qty);
      if (!(qty > 0)) return UI.toast('Enter a quantity');
      const rec = { id: h.id || uid(), type: h.type, qty, notes: v.notes || '', priceAt: h.priceAt || '' };
      if (h.type === 'Stock') {
        const base = v.sym.trim().toUpperCase().replace(/\.(NS|BO)$/, ''); if (!base) return UI.toast('Enter a symbol');
        Object.assign(rec, { symbol: v.ex === 'X' ? base : `${base}.${v.ex}`, name: v.name || base, avgPrice: +v.avg || 0, broker: v.broker, price: +v.price || h.price || 0, purity: '', buyDate: '' });
        if (rec.symbol !== h.symbol) rec.priceAt = '';
      } else if (h.type === 'Mutual Fund') {
        if (!v.code && !v.name) return UI.toast('Search and pick a fund (or type a name)');
        Object.assign(rec, { symbol: v.code, name: v.name, avgPrice: +v.avg || 0, broker: v.broker, price: +v.price || h.price || 0, purity: '', buyDate: '' });
      } else if (h.type === 'Chit Fund') {
        if (!v.name) return UI.toast('Enter a name for the chit');
        Object.assign(rec, { symbol: '', name: v.name, qty: 1, avgPrice: +v.avg || 0, price: +v.avg || 0, priceAt: new Date().toISOString(), broker: v.broker, purity: '', buyDate: v.buyDate,
          chitValue: +v.chitValue || 0, months: +v.months || 0, paidCount: +v.paidCount || 0 });
      } else if (h.type === 'Insurance Plan') {
        if (!v.name) return UI.toast('Enter the plan name');
        Object.assign(rec, { symbol: '', name: v.name, qty: 1, avgPrice: +v.avg || 0, price: +v.price || +v.avg || 0, priceAt: new Date().toISOString(), broker: v.broker, purity: '', buyDate: v.buyDate });
      } else {
        Object.assign(rec, { symbol: '', name: v.name || `${v.form} ${v.purity}`, broker: v.form, purity: v.purity, avgPrice: (+v.avg || 0) / qty, price: 0, buyDate: v.buyDate });
      }
      if (isNew) Store.data.Holdings.push(rec); else Object.assign(Store.data.Holdings.find(x => x.id === h.id), rec);
      Store.commit(); UI.close(); render();
      if (rec.type !== 'Gold' || !Invest.rate24()) { const r = await Invest.refresh(true); if (r?.changed) render(); }
      UI.toast('Holding saved ✓');
    };
  });
}

function goldSettings() {
  const g = Invest.gold();
  UI.modal(`<form id="gs"><div class="modal-h"><h3>Gold settings &amp; target</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <label>Gold rate source<select name="auto"><option value="1" ${g.auto ? 'selected' : ''}>Automatic estimate (needs internet)</option><option value="0" ${g.auto ? '' : 'selected'}>Manual rate</option></select></label>
    <div class="row"><label>India premium % (import duty + GST)<input name="premium" type="number" step="0.1" value="${g.premium}"></label>
      <label>Manual 24K rate per gram<input name="manual24" type="number" inputmode="decimal" value="${g.manual24 || ''}" placeholder="e.g. jeweller's rate"></label></div>
    <p class="small muted">Tip: if the automatic estimate differs from your jeweller's 24K rate, adjust the premium % until they match.</p>
    <h3 style="margin-top:8px">Target</h3>
    <div class="row"><label>Target grams (24K-equivalent)<input name="targetGrams" type="number" step="any" value="${g.targetGrams || ''}"></label>
      <label>Target value<input name="targetValue" type="number" step="any" value="${g.targetValue || ''}"></label></div>
    <label>Target date (optional)<input name="targetDate" type="date" value="${g.targetDate || ''}"></label>
    <button class="btn primary block">${icon('check')}Save</button></form>`, d => {
    const f = $('#gs', d);
    f.onsubmit = async e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      Store.setGroup('gold', { ...g, auto: v.auto === '1', premium: +v.premium || 0, manual24: +v.manual24 || 0, targetGrams: +v.targetGrams || 0, targetValue: +v.targetValue || 0, targetDate: v.targetDate });
      UI.close(); render(); if (v.auto === '1') { const r = await Invest.refresh(true); if (r?.changed) render(); } };
  });
}

/* ---------- advice about investments ---------- */
(() => {
  const base = Analytics.advice.bind(Analytics);
  Analytics.advice = function () {
    const out = base(), T = Invest.totals(), M = money;
    if (T.value > 0) {
      for (const h of Store.data.Holdings) {
        const share = Invest.value(h) / T.value;
        if (h.type === 'Stock' && share > 0.25 && Store.data.Holdings.length > 1) out.push({ title: `${h.name} is ${Math.round(share * 100)}% of your investments`, text: 'One stock above ~20-25% is concentration risk. Consider spreading new money across a diversified index or flexi-cap fund.', save: 0 });
      }
      const gs = (T.by.Gold || 0) / T.value;
      if (gs > 0.25) out.push({ title: `Gold is ${Math.round(gs * 100)}% of your investments`, text: 'Gold is a good hedge, but 10-15% is a common allocation. Above that, it may slow long-term growth.', save: 0 });
      const cash = Analytics.netWorth().assets, avg = Analytics.avgMonthlySpend();
      if (avg && cash < avg * 3 && T.value > avg * 3) out.push({ title: 'Investments are high but cash is low', text: `Keep 3-6 months of expenses (${M(avg * 3)}-${M(avg * 6)}) as cash before adding more to investments, so you are never forced to sell in an emergency.`, save: 0 });
    }
    return out.sort((a, b) => b.save - a.save);
  };
})();
