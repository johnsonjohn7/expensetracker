/* UI: routing, views, forms, charts. */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const icon = (n, cls = 'ic') => `<svg class="${cls}" aria-hidden="true"><use href="#i-${n}"/></svg>`;
let fmtCache = {};
function money(v, dec = 0) {
  const cur = Store.get('currency', APP_CONFIG.DEFAULT_CURRENCY), key = cur + dec;
  try { fmtCache[key] ||= new Intl.NumberFormat(APP_CONFIG.DEFAULT_LOCALE, { style: 'currency', currency: cur, maximumFractionDigits: dec, minimumFractionDigits: dec }); }
  catch { fmtCache[key] = new Intl.NumberFormat(undefined, { maximumFractionDigits: dec }); }
  return fmtCache[key].format(v || 0);
}
const fmtMonth = mk => new Date(mk + '-01T00:00').toLocaleDateString(undefined, { month: 'short', year: '2-digit' });
const fmtDay = d => new Date(d + 'T00:00').toLocaleDateString(undefined, { weekday: 'short', day: 'numeric', month: 'short', year: 'numeric' });
const allCats = () => CATEGORIES;
const accounts = () => ['Cash', ...Store.data.Banks.map(b => b.name)];

const purposeSel = b => isLiab(b) ? '' : `<select class="purpose" data-purpose="${b.id}" aria-label="Purpose of ${esc(b.name)}"><option value="">Label…</option>${PURPOSES.map(p => `<option ${p === b.purpose ? 'selected' : ''}>${p}</option>`).join('')}</select>`;
const VIEWS = [
  ['dashboard', 'Dashboard', 'home'], ['transactions', 'Transactions', 'list'], ['upload', 'Import Statement', 'upload'],
  ['banks', 'Banks & Balances', 'bank'], ['investments', 'Investments & Gold', 'trend'], ['budgets', 'Budgets', 'target'], ['insights', 'Insights & Forecast', 'chart'],
  ['savings', 'Savings & Goals', 'piggy'], ['settings', 'Settings', 'settings']
];
const BOTTOM = ['dashboard', 'transactions', 'insights', 'savings'];

/* ---------- shell helpers ---------- */
const UI = {
  sync(state) {
    const el = $('#sync'); if (!el) return;
    const map = { ok: ['ok', 'Saved to Excel'], busy: ['busy', 'Saving…'], err: ['err', 'Save error'], offline: ['err', 'Server offline'] };
    const [c, t] = map[state] || map.local; el.className = 'sync ' + c; el.textContent = t;
  },
  toast(msg) { const t = $('#toast'); t.textContent = msg; t.classList.add('show'); clearTimeout(t._h); t._h = setTimeout(() => t.classList.remove('show'), 2600); },
  modal(html, onReady) {
    const d = $('#modal'); $('#modal-body').innerHTML = html; d.showModal();
    $$('[data-close]', d).forEach(b => b.onclick = () => d.close());
    onReady && onReady(d);
    markNegatives($('#modal-body'));
  },
  close() { $('#modal').close(); }
};
const charts = {};
function chart(id, cfg) {
  if (!window.Chart) return; const el = document.getElementById(id); if (!el) return;
  charts[id]?.destroy();
  Chart.defaults.color = '#7fbf92'; Chart.defaults.font.family = 'ui-monospace, Menlo, monospace'; Chart.defaults.borderColor = 'rgba(0,255,65,.08)';
  cfg.options = Object.assign({ responsive: true, maintainAspectRatio: false, plugins: { legend: { display: false },
    tooltip: { backgroundColor: '#041409', borderColor: '#00ff41', borderWidth: 1, titleColor: '#00ff41', bodyColor: '#d2ffdc', callbacks: { label: c => ' ' + (c.dataset.label ? c.dataset.label + ': ' : '') + money(c.raw) } } },
    scales: { y: { ticks: { callback: v => money(v) }, grid: { color: 'rgba(0,255,65,.08)' } }, x: { grid: { display: false } } } }, cfg.options || {});
  charts[id] = new Chart(el, cfg);
}

/* ---------- routing ---------- */
function route() { return (location.hash.replace('#/', '') || 'dashboard').split('?')[0]; }
/** Show every negative amount (e.g. -₹5,795) in red. Runs after each page or dialog is drawn. */
function markNegatives(root) {
  if (!root || typeof document.createTreeWalker !== 'function') return;
  const pre = money(-1).replace(/1.*$/, ''); if (!/[-−]/.test(pre)) return;
  const q = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
  // the minus must start the amount: "₹2,83,125-₹5,66,250" is a range, not a negative
  const rx = new RegExp('(^|[^0-9A-Za-z,.)\\]₹$€£])(' + q(pre) + '|' + q(pre.replace(/-/g, '−')) + ')([\\d,]+(?:\\.\\d+)?)', 'g');
  const w = document.createTreeWalker(root, NodeFilter.SHOW_TEXT), hits = [];
  while (w.nextNode()) { const n = w.currentNode; rx.lastIndex = 0;
    if (rx.test(n.nodeValue) && !n.parentElement.closest('.minus, option, textarea, script, style')) hits.push(n); }
  for (const n of hits) { const t = document.createElement('span'); rx.lastIndex = 0;
    t.innerHTML = esc(n.nodeValue).replace(rx, (m, before, sign, num) => `${before}<span class="minus">${sign}${num}</span>`); n.replaceWith(...t.childNodes); }
}
/** When a transaction was added: its id starts with the creation time (base 36). */
const addedAt = t => parseInt(String(t.id || '').slice(0, 8), 36) || 0;
function render() {
  const v = VIEWS.find(x => x[0] === route()) || VIEWS[0];
  $('#view-title').textContent = v[1];
  $$('#side-nav a, #side-foot-nav a, #bottom-nav a').forEach(a => a.classList.toggle('active', a.dataset.v === v[0]));
  Object.values(charts).forEach(c => c.destroy()); for (const k in charts) delete charts[k];
  $('#main').innerHTML = Views[v[0]]();
  (After[v[0]] || (() => {}))();
  markNegatives($('#main'));
  closeMenu();
}
function buildNav() {
  const link = ([v, t, i]) => `<a href="#/${v}" data-v="${v}">${icon(i)}<span>${t}</span></a>`;
  $('#side-nav').innerHTML = VIEWS.filter(x => x[3] !== 'foot').map(link).join('');
  $('#side-foot-nav').innerHTML = VIEWS.filter(x => x[3] === 'foot').map(link).join('');
  $('#bottom-nav').innerHTML = BOTTOM.map(v => { const x = VIEWS.find(y => y[0] === v); return `<a href="#/${v}" data-v="${v}">${icon(x[2])}<span>${x[1].split(' ')[0]}</span></a>`; }).join('')
    + `<a href="#" id="bn-more">${icon('menu')}<span>More</span></a>`;
  $('#bn-more').onclick = e => { e.preventDefault(); openMenu(); };
}
const openMenu = () => { $('#sidebar').classList.add('open'); $('#scrim').classList.add('show'); };
const closeMenu = () => { $('#sidebar').classList.remove('open'); $('#scrim').classList.remove('show'); };

/* ---------- reusable fragments ---------- */
function txRow(t, actions = true) {
  const neg = t.type === 'expense', off = txOff(t);
  return `<div class="tx${off ? ' off' : ''}"><div class="av" aria-hidden="true">${esc((t.category || '?').slice(0, 2).toUpperCase())}</div>
    <div class="mid"><div class="desc">${esc(t.description)}</div><div class="meta">${off ? '<span class="warn">disabled · not counted</span> · ' : ''}${esc(t.category)} · ${esc(t.account || '')}${t.method ? ' · ' + esc(t.method) : ''}</div></div>
    <div class="amt ${neg ? 'neg' : 'pos'}">${neg ? '−' : '+'}${money(t.amount, 2)}</div>
    ${actions ? `<div class="acts">${off ? `<button class="icon-btn" data-restore="${t.id}" aria-label="Restore" title="Restore">${icon('repeat')}</button>` : `<button class="icon-btn" data-edit="${t.id}" aria-label="Edit">${icon('edit')}</button>`}<button class="icon-btn${off ? ' del-final' : ''}" data-del="${t.id}" aria-label="${off ? 'Delete for good' : 'Disable'}" title="${off ? 'Delete for good' : 'Disable (tap again later to delete)'}">${icon('trash')}</button></div>` : ''}</div>`;
}
function bindTxActions(root = document) {
  $$('[data-edit]', root).forEach(b => b.onclick = () => txForm(Store.data.Transactions.find(t => t.id === b.dataset.edit)));
  // first tap: disable (struck through, not counted, account balance put back); second tap: delete for good
  $$('[data-del]', root).forEach(b => b.onclick = () => {
    const t = Store.data.Transactions.find(x => x.id === b.dataset.del); if (!t) return;
    if (!txOff(t)) {
      if (/-bal$/.test(t.source || '')) applyBalance(t, -1);
      t.disabled = 'yes'; Store.commit(); render(); UI.toast('Disabled: not counted any more. Tap delete again to remove it, or ↻ to restore.'); return;
    }
    if (!confirm('Delete this transaction for good?')) return;
    Store.data.Transactions = Store.data.Transactions.filter(x => x !== t);
    if (Store.data.Debts) Store.data.Debts = Store.data.Debts.filter(d => d.txId !== t.id);
    Store.commit(); render(); UI.toast('Deleted');
  });
  $$('[data-restore]', root).forEach(b => b.onclick = () => {
    const t = Store.data.Transactions.find(x => x.id === b.dataset.restore); if (!t) return;
    t.disabled = ''; if (/-bal$/.test(t.source || '')) applyBalance(t, 1);
    Store.commit(); render(); UI.toast('Restored ✓');
  });
}
const tile = (lbl, val, sub = '', ic = 'wallet') => `<div class="tile"><div class="lbl">${icon(ic)}${lbl}</div><div class="val">${val}</div><div class="sub">${sub}</div></div>`;
const bar = (pct, cls = '') => `<div class="bar ${cls}" role="progressbar" aria-valuenow="${Math.round(pct)}" aria-valuemin="0" aria-valuemax="100"><i style="width:${Math.min(100, Math.max(0, pct))}%"></i></div>`;
const adviceList = items => items.length ? items.map(a => `<div class="advice">${icon('bulb')}<div><b>${esc(a.title)}</b><div class="small">${esc(a.text)}</div>${a.save > 0 ? `<span class="badge">save ≈ ${money(a.save)}/mo</span>` : ''}</div></div>`).join('') : '<div class="empty">No advice yet - looking good!</div>';

/* ---------- views ---------- */
const Views = {
  dashboard() {
    const mk = Analytics.curMonth(), s = Analytics.monthStats(mk), p = Analytics.monthEndProjection(), nw = Analytics.netWorth();
    const f = Analytics.forecastNext(), rate = s.income ? Math.round((s.income - s.spend) / s.income * 100) + '%' : '—';
    const recent = [...Store.data.Transactions].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
    const cards = Analytics.cards(), nextDue = cards.filter(c => c.due && c.owed > 0).sort((a, b) => a.days - b.days)[0], dueSoon = cards.filter(c => c.owed > 0 && c.days != null && c.days <= 5), lowMin = Store.data.Banks.filter(b => b.minBal && b.balance < b.minBal), emiShort = Analytics.emiChecks().filter(e => e.short > 0 && e.days <= 5);
    const budgets = Store.data.Budgets.map(b => ({ ...b, spent: s.byCat[b.category] || 0 })).filter(b => b.limit && b.spent / b.limit >= 0.8);
    return `<div class="tiles">
      ${tile('Net worth', money(nw.net), `${Store.data.Banks.length} accounts`, 'bank')}
      ${tile('Spent this month', money(s.spend), `${s.count} transactions`, 'wallet')}
      ${tile('Income this month', money(s.income), `Savings rate ${rate}`, 'trend')}
      ${tile('Month-end projection', money(p.projected), `${money(p.dailyRate)}/day so far`, 'chart')}
      ${tile('Next month forecast', money(f.value), `${money(f.low)} – ${money(f.high)}`, 'spark')}
      ${tile('No-spend streak', Analytics.noSpendStreak() + ' days', 'Keep it going!', 'check')}
      ${cards.length ? tile('Credit card dues', money(sum(cards.map(c => c.owed))), nextDue ? `next due ${nextDue.due} · ${esc(nextDue.name)}` : `${cards.length} card(s)`, 'alert') : ''}
    </div>
    ${emiShort.map(e => `<div class="banner" style="margin:0 0 16px">${icon('alert')}<span style="flex:1"><b>${esc(e.name)}</b>: refill ${money(e.short)} before ${e.due}. The ${money(e.emiAmt)} EMI is due in ${e.days} day(s).</span><a class="btn sm" href="#/banks">Transfer</a></div>`).join('')}
    ${lowMin.map(b => `<div class="banner" style="margin:0 0 16px">${icon('alert')}<span style="flex:1"><b>${esc(b.name)}</b> is ${money(b.minBal - b.balance)} below its minimum balance of ${money(b.minBal)}.</span><a class="btn sm" href="#/banks">Update</a></div>`).join('')}
    ${dueSoon.map(c => `<div class="banner" style="margin:0 0 16px">${icon('alert')}<span style="flex:1"><b>${esc(c.name)}</b>: ${money(c.owed)} due ${c.days === 0 ? 'today' : `in ${c.days} day(s)`} (${c.due}). Pay in full to avoid interest.</span><a class="btn sm" href="#/banks">Pay</a></div>`).join('')}
    ${budgets.length ? `<div class="panel"><div class="panel-h"><h3>${icon('alert')}Budget alerts</h3></div>${budgets.map(b => `<div class="small">${esc(b.category)}: ${money(b.spent)} / ${money(b.limit)}</div>${bar(b.spent / b.limit * 100, b.spent > b.limit ? 'badb' : 'warnb')}`).join('')}</div>` : ''}
    <div class="grid two">
      <div class="panel"><div class="panel-h"><h3>${icon('chart')}Monthly spend + forecast</h3></div><div class="chart-box"><canvas id="c-month" aria-label="Monthly spending bar chart with forecast"></canvas></div></div>
      <div class="panel"><div class="panel-h"><h3>${icon('target')}This month by category</h3></div><div class="chart-box"><canvas id="c-cat" aria-label="Spending by category"></canvas></div></div>
    </div>
    <div class="grid two">
      <div class="panel"><div class="panel-h"><h3>${icon('list')}Recent</h3><a href="#/transactions" class="btn sm">View all</a></div>
        ${recent.length ? recent.map(t => txRow(t, false)).join('') : `<div class="empty">No transactions yet.<br><br><button class="btn primary" onclick="txForm()">${icon('plus')}Add expense</button> <a class="btn" href="#/upload">${icon('upload')}Import statement</a></div>`}</div>
      <div class="panel"><div class="panel-h"><h3>${icon('bulb')}Top advice</h3><a href="#/insights" class="btn sm">More</a></div>${adviceList(Analytics.advice().slice(0, 3))}</div>
    </div>`;
  },

  transactions() {
    const q = new URLSearchParams(location.hash.split('?')[1] || ''), F = window._txf ||= { q: '', month: '', cat: '', type: '' };
    const months = [...new Set(Store.data.Transactions.map(t => periodKey(t.date)))].sort().reverse();
    if (q.get('cat')) { F.cat = q.get('cat'); F.month = ''; history.replaceState(null, '', '#/transactions'); }
    const list = Store.data.Transactions.filter(t => (!F.month || periodKey(t.date) === F.month) && (!F.cat || t.category === F.cat) && (!F.type || t.type === F.type)
      && (!F.q || (t.description + ' ' + t.notes + ' ' + t.category).toLowerCase().includes(F.q.toLowerCase()))).sort(F.sort === 'date' ? (a, b) => b.date.localeCompare(a.date) || addedAt(b) - addedAt(a) : (a, b) => addedAt(b) - addedAt(a) || b.date.localeCompare(a.date));
    const out = sum(list.filter(t => t.type === 'expense').map(t => t.amount)), inc = sum(list.filter(t => t.type === 'income').map(t => t.amount));
    let html = '', last = '';
    for (const t of list.slice(0, 500)) { if (t.date !== last) { html += `<div class="tx-group">${fmtDay(t.date)}</div>`; last = t.date; } html += txRow(t); }
    return `<div class="panel"><div class="row">
        <label>Search<input id="f-q" type="search" value="${esc(F.q)}" placeholder="merchant, note…"></label>
        <label>Month<select id="f-month"><option value="">All</option>${months.map(m => `<option ${m === F.month ? 'selected' : ''} value="${m}">${fmtMonth(m)}${Cycle.label(m) ? ' · ' + Cycle.label(m) : ''}</option>`).join('')}</select></label>
        <label>Category<select id="f-cat"><option value="">All</option>${[...allCats(), ...INCOME_CATEGORIES].filter((v, i, a) => a.indexOf(v) === i).map(c => `<option ${c === F.cat ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
        <label>Type<select id="f-type"><option value="">All</option><option value="expense" ${F.type === 'expense' ? 'selected' : ''}>Expense</option><option value="income" ${F.type === 'income' ? 'selected' : ''}>Income</option></select></label>
        <label>Sort<select id="f-sort"><option value="added">Recently added</option><option value="date" ${F.sort === 'date' ? 'selected' : ''}>By date</option></select></label>
      </div>
      <div class="row small muted"><span>${list.length} items · Out ${money(out, 2)} · In ${money(inc, 2)}</span><button class="btn sm" id="btn-csv">${icon('download')}Export CSV</button></div></div>
      <div class="panel">${html || '<div class="empty">No matching transactions.</div>'}${list.length > 500 ? '<div class="empty small">Showing first 500 - narrow with filters.</div>' : ''}</div>`;
  },

  upload() {
    return `<div class="panel"><div class="panel-h"><h3>${icon('upload')}Import bank / card statement</h3></div>
      <p class="small muted">Supports <b>CSV, XLS, XLSX</b> and text-based <b>PDF</b> statements. Files are read on your device; only the transactions you pick are saved.</p>
      <div class="row"><label>Account<select id="up-acc">${accounts().map(a => `<option>${esc(a)}</option>`).join('')}</select></label>
        <label>Date format in file<select id="up-fmt"><option value="DMY">DD/MM/YYYY</option><option value="MDY">MM/DD/YYYY</option></select></label></div>
      <div class="drop" id="drop" tabindex="0" role="button" aria-label="Choose statement file">${icon('upload')}<p><b>Tap to choose</b> or drop a file here</p><p class="small muted">.csv .xls .xlsx .pdf</p></div>
      <input type="file" id="up-file" accept=".csv,.txt,.xls,.xlsx,.pdf" hidden>
      <p class="small muted">Tip: net banking's "Download statement → Excel/CSV" gives the best results. Download a <a href="#" id="tmpl">CSV template</a> for manual entry.</p></div>
      <div id="preview"></div>`;
  },

  banks() {
    const nw = Analytics.netWorth(), banks = Store.data.Banks;
    const byP = PURPOSES.map(p => [p, banks.filter(b => b.purpose === p && !isLiab(b))]).filter(([, bs]) => bs.length);
    return `<div class="tiles">${tile('Cash in accounts', money(nw.assets), `${Store.data.Banks.filter(b => !isLiab(b)).length} accounts`, 'wallet')}${tile('Investments', money(nw.invest || 0), 'stocks, funds, gold, plans', 'trend')}${tile('Liabilities', money(nw.debt), nw.loans ? `cards ${money(nw.debt - nw.loans)} · loans ${money(nw.loans)}` : 'cards & loans', 'alert')}${tile('Net worth', money(nw.net), 'cash + investments − liabilities', 'bank')}</div>
      ${byP.length ? `<div class="chips" style="margin-top:-6px">${byP.map(([p, bs]) => `<span class="badge" style="padding:6px 12px">${p}: ${money(sum(bs.map(b => b.balance)))}</span>`).join('')}</div>` : ''}
      <div class="panel"><div class="panel-h"><h3>${icon('bank')}Accounts</h3><div class="row shrink"><button class="btn sm" id="salary-day">${icon('wallet')}Salary day</button><button class="btn sm" id="transfer">${icon('repeat')}Transfer</button><button class="btn primary sm" id="add-bank">${icon('plus')}Add account</button></div></div>
      ${banks.length ? banks.map(b => {
        const age = b.updated ? Math.floor((Date.now() - new Date(b.updated)) / 864e5) : null;
        const c = b.type === 'Credit Card' ? Analytics.cards().find(x => x.id === b.id) : null;
        const cardInfo = c ? `<div class="meta">${c.limit ? `Limit ${money(c.limit)} · ${Math.round(c.util * 100)}% used` : 'Set a limit to track usage'}${c.due ? ` · due ${c.due} (${c.days}d)` : ''} · spent this month ${money(c.spent)}</div>${typeof Plans !== 'undefined' ? Store.data.Loans.filter(l => l.account === b.name).map(l => { const i = Plans.info(l); return `<div class="meta">${icon('repeat')} ${esc(l.name)}: ${money(i.E)}/month on this card${l.outstanding ? ` · ${money(l.outstanding)} left` : ''}${i.n != null && isFinite(i.n) ? ` · ${i.n} months · ends ${fmtMonth(i.endMk)}` : ''}</div>`; }).join('') : ''}${c.limit ? bar(c.util * 100, c.util > .3 ? 'warnb' : '') : ''}${c.owed > 0 ? `<button class="btn sm pay-due" data-pay="${b.id}">${icon('alert')}Pay bill</button>`
          : `<div class="row" style="gap:8px;margin-top:6px"><button class="btn sm pay-done" disabled title="Nothing to pay">${icon('check')}Paid</button><button class="btn sm primary" data-newbill="${b.id}">${icon('plus')}Add new bill</button></div>`}` : '';
        return `<div class="tx bank-row" style="align-items:flex-start"><div class="av">${icon(c ? 'wallet' : 'bank')}</div><div class="mid"><div class="desc acc-line"><span class="acc-name">${esc(b.name)}</span>${purposeSel(b) || (b.purpose ? `<span class="badge">${esc(b.purpose)}</span>` : '')}</div><div class="meta">${esc(b.type)} · ${age === null ? 'never updated' : age === 0 ? 'updated today' : `updated ${age}d ago`}${age > 30 ? ' ⚠' : ''}</div>${b.minBal ? `<div class="meta ${b.balance < b.minBal ? 'warn' : ''}">Minimum ${money(b.minBal)} · ${b.balance < b.minBal ? `⚠ below by ${money(b.minBal - b.balance)}` : `✓ ${money(b.balance - b.minBal)} spendable`}</div>` : ''}${cardInfo}${(() => { const e = Analytics.emiChecks().find(x => x.id === b.id); return e ? `<div class="meta ${e.short && e.days <= 7 ? 'warn' : ''}">EMI ${money(e.emiAmt)} on day ${e.dueDay} · needs ${money(e.need)} by ${e.due} · ${e.short ? `refill ${money(e.short)}` : '✓ ready'}</div>` : ''; })()}</div>
        <div class="amt">${money(b.balance, 2)}</div><div class="acts"><button class="icon-btn" data-bedit="${b.id}" aria-label="Update ${esc(b.name)}">${icon('edit')}</button><button class="icon-btn" data-bdel="${b.id}" aria-label="Delete ${esc(b.name)}">${icon('trash')}</button></div></div>`;
      }).join('') : '<div class="empty">Add your bank accounts, cards, wallets and cash to see your total balance.</div>'}</div>
      <p class="small muted">Tip: update balances weekly or after importing a statement. Credit cards and loans count as liabilities.</p>`;
  },

  budgets() {
    const s = Analytics.monthStats(Analytics.curMonth()), p = Analytics.monthEndProjection(), ratio = p.day / p.dim;
    const B = Object.fromEntries(Store.data.Budgets.map(b => [b.category, b.limit]));
    const cats = allCats().filter(c => !NON_SPEND.has(c));
    const total = sum(Object.values(B));
    return `<div class="tiles">${tile('Total budget', money(total), '', 'target')}${tile('Spent', money(s.spend), `${Math.round(ratio * 100)}% of month gone`, 'wallet')}${tile('Left', money(total - s.spend), '', 'piggy')}</div>
      <div class="panel"><div class="panel-h"><h3>${icon('target')}Monthly limits</h3><div class="row"><button class="btn sm" id="suggest">${icon('spark')}Suggest budgets</button><button class="btn primary sm" id="save-b">${icon('check')}Save</button></div></div>
      <div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">Spent</th><th style="width:40%">Progress</th><th class="num">Limit</th></tr></thead><tbody>
      ${cats.map(c => { const sp = s.byCat[c] || 0, l = B[c] || 0, pct = l ? sp / l * 100 : 0;
        return `<tr><td>${esc(c)}</td><td class="num">${money(sp)}</td><td>${l ? bar(pct, pct > 100 ? 'badb' : pct > ratio * 100 + 10 ? 'warnb' : '') : '<span class="small muted">no limit</span>'}</td>
        <td class="num"><input type="number" inputmode="decimal" min="0" step="any" data-cat="${esc(c)}" value="${l || ''}" aria-label="${esc(c)} limit" style="max-width:120px"></td></tr>`; }).join('')}
      </tbody></table></div><p class="small muted">Yellow = spending faster than the month is passing. Red = over the limit.</p></div>`;
  },

  insights() {
    const f = Analytics.forecastNext(), p = Analytics.monthEndProjection(), cf = Analytics.categoryForecast(), rec = Analytics.recurring(), an = Analytics.anomalies();
    const nw = Analytics.needsWants(addMonths(Analytics.curMonth(), -1)), inc = nw.income || (nw.needs + nw.wants) || 1;
    return `<div class="tiles">${tile('Next month forecast', money(f.value), `80% range ${money(f.low)} – ${money(f.high)} · ${f.basis}`, 'spark')}
      ${tile('This month projected', money(p.projected), `day ${p.day}/${p.dim} · spent ${money(p.spent)}`, 'chart')}
      ${tile('Avg monthly spend', money(Analytics.avgMonthlySpend()), 'last 6 months', 'wallet')}
      ${tile('Recurring / subs', money(sum(rec.map(r => r.avg))), `${rec.length} detected`, 'repeat')}</div>
      <div class="grid two">
        <div class="panel"><div class="panel-h"><h3>${icon('trend')}Cumulative spend: this vs last month</h3></div><div class="chart-box"><canvas id="c-cum" aria-label="Cumulative daily spend comparison"></canvas></div>
          <div class="row small" style="margin-top:8px"><span><span class="badge" style="background:#00ff41;color:#001a06">━</span> This month</span><span><span class="badge">┄</span> Last month</span></div></div>
        <div class="panel"><div class="panel-h"><h3>${icon('target')}50 / 30 / 20 check (last month)</h3></div>
          <div class="small">Needs ${money(nw.needs)} · ${Math.round(nw.needs / inc * 100)}% <span class="muted">(target ≤ 50%)</span></div>${bar(nw.needs / inc * 100, nw.needs / inc > .5 ? 'warnb' : '')}
          <div class="small">Wants ${money(nw.wants)} · ${Math.round(nw.wants / inc * 100)}% <span class="muted">(target ≤ 30%)</span></div>${bar(nw.wants / inc * 100, nw.wants / inc > .3 ? 'warnb' : '')}
          <div class="small">Savings ${money(nw.savings)} · ${Math.round(nw.savings / inc * 100)}% <span class="muted">(target ≥ 20%)</span></div>${bar(nw.savings / inc * 100)}
          ${nw.income ? '' : '<p class="small muted">Add income transactions (salary etc.) for an accurate split.</p>'}</div>
      </div>
      <div class="panel"><div class="panel-h"><h3>${icon('bulb')}Advice to cut expenses</h3></div>${adviceList(Analytics.advice())}</div>
      <div class="panel"><div class="panel-h"><h3>${icon('spark')}AI advisor (free Gemini model)</h3><button class="btn sm" id="ai-go">${icon('spark')}Ask AI</button></div>
        <p class="small muted">Optional. Sends <b>only totals per category &amp; month</b> (no descriptions, names or account numbers) to Google Gemini using your own free API key from Settings.</p><div id="ai-out" class="ai-out"></div></div>
      <div class="grid two">
        <div class="panel"><div class="panel-h"><h3>${icon('chart')}Category forecast (next month)</h3></div><div class="table-wrap"><table><thead><tr><th>Category</th><th class="num">3-mo avg</th><th class="num">This month</th><th class="num">Forecast</th></tr></thead><tbody>
          ${cf.map(c => `<tr><td><a href="#/transactions?cat=${encodeURIComponent(c.category)}">${esc(c.category)}</a></td><td class="num">${money(c.avg3)}</td><td class="num">${money(c.current)}</td><td class="num">${money(c.forecast)}</td></tr>`).join('') || '<tr><td colspan="4" class="empty">No data</td></tr>'}</tbody></table></div></div>
        <div class="panel"><div class="panel-h"><h3>${icon('wallet')}This month by account / card</h3></div>
          ${Analytics.byAccount(Analytics.curMonth()).map(([a, v]) => `<div class="tx"><div class="mid"><div class="desc">${esc(a)}</div></div><div class="amt">${money(v)}</div></div>`).join('') || '<div class="empty small">No spending yet this month.</div>'}
          <h3 style="margin-top:16px">${icon('repeat')} Recurring payments</h3>
          ${rec.map(r => `<div class="tx"><div class="mid"><div class="desc">${esc(r.name)}</div><div class="meta">${r.months} months · last ${r.last}</div></div><div class="amt">${money(r.avg)}/mo</div></div>`).join('') || '<div class="empty small">None detected yet (needs ~3 months of data).</div>'}
          <h3 style="margin-top:16px">${icon('alert')} Unusual spends</h3>
          ${an.map(t => txRow(t, false)).join('') || '<div class="empty small">Nothing unusual in the last 60 days.</div>'}</div>
      </div>`;
  },

  savings() {
    const avg = Analytics.avgMonthlySpend(), nw = Analytics.netWorth(), efund = Analytics.emergencyCash(), efAcc = Store.get('emergencyAcc', ''), cover = avg ? efund / avg : 0;
    const pot = sum(Analytics.advice().map(a => a.save));
    const week = Math.ceil((Date.now() - new Date(new Date().getFullYear(), 0, 1)) / (7 * 864e5));
    return `<div class="tiles">${tile('Potential savings', money(pot) + '/mo', `≈ ${money(pot * 12)}/year from advice`, 'spark')}
      ${tile('Emergency fund', cover.toFixed(1) + ' months', `target 6 = ${money(avg * 6)}`, 'piggy')}
      ${tile('52-week challenge', `Week ${week}`, `save ${money(week * 10)} this week (×10 units)`, 'check')}</div>
      <div class="panel"><div class="panel-h"><h3>${icon('piggy')}Emergency fund${efAcc ? ` <span class="badge">${esc(efAcc)}</span>` : ''}</h3></div>${bar(cover / 6 * 100, cover < 3 ? 'warnb' : '')}<p class="small muted">${cover >= 6 ? 'Fully funded - great!' : `Add ${money(Math.max(0, avg * 6 - efund))} to reach 6 months of expenses.`}</p></div>
      <div class="panel"><div class="panel-h"><h3>${icon('target')}Goals</h3><button class="btn primary sm" id="add-goal">${icon('plus')}New goal</button></div>
        ${Store.data.Goals.map(g => { const saved = goalSaved(g), pct = g.target ? saved / g.target * 100 : 0, left = g.target - saved;
          const months = g.deadline ? Math.max(1, Math.round((new Date(g.deadline) - Date.now()) / (30.4 * 864e5))) : null;
          return `<div style="padding:10px 0;border-bottom:1px solid var(--line)"><div class="row"><b style="color:var(--g1)">${esc(g.name)}</b><span class="shrink mono">${money(saved)} / ${money(g.target)}${g.account ? ` <span class="badge">${esc(g.account)}</span>` : ''}</span>
            <span class="shrink"><button class="btn sm" data-gadd="${g.id}">+ Add</button><button class="icon-btn" data-gedit="${g.id}" aria-label="Edit goal">${icon('edit')}</button><button class="icon-btn" data-gdel="${g.id}" aria-label="Delete goal">${icon('trash')}</button></span></div>
            ${bar(pct)}<div class="small muted">${pct >= 100 ? '🎉 Achieved!' : months ? `Save ${money(left / months)}/month to hit it by ${g.deadline}` : `${money(left)} to go`}</div></div>`; }).join('') || '<div class="empty">Create a goal - a trip, gadget, down-payment or emergency fund.</div>'}</div>
      <div class="panel"><div class="panel-h"><h3>${icon('trend')}Savings growth calculator</h3></div>
        <div class="row"><label>Monthly saving<input id="sc-p" type="number" inputmode="decimal" value="${Math.round(pot || 5000)}"></label><label>Expected return %/yr<input id="sc-r" type="number" step="0.1" value="10"></label><label>Years<input id="sc-y" type="number" value="10"></label></div>
        <div id="sc-out" class="mono" style="font-size:1.1rem"></div></div>
      <div class="panel"><div class="panel-h"><h3>${icon('bulb')}Ideas to save more</h3></div><div class="ideas">${SAVING_IDEAS.map(([t, d]) => `<div class="idea"><h4>${esc(t)}</h4><div class="small muted">${esc(d)}</div></div>`).join('')}</div></div>`;
  },

  settings() {
    return `<div class="panel"><div class="panel-h"><h3>${icon('list')}Data file</h3></div>
      <p>All data is saved to <b class="mono">ExpenseTracker/data/expenses.xlsx</b> on your Mac. A daily backup copy goes to <span class="mono">data/backups/</span> (last 30 days).</p>
      <p class="small muted">You can open the file in Excel or Numbers, or add rows there. Close it and come back to this tab to see the changes. ${FileStore.mtime ? 'Last saved: ' + new Date(FileStore.mtime * 1000).toLocaleString() : ''}</p>
      <div class="row"><button class="btn" id="save-now">${icon('check')}Save now</button><button class="btn" id="reload-file">${icon('repeat')}Reload from file</button><button class="btn" id="dl-xlsx">${icon('download')}Download a copy</button></div></div>
      <div class="panel"><div class="panel-h"><h3>${icon('settings')}Preferences</h3></div>
        <div class="row"><label>Currency (ISO code)<input id="s-cur" value="${esc(Store.get('currency', APP_CONFIG.DEFAULT_CURRENCY))}" maxlength="3" style="text-transform:uppercase"></label>
        <label>Matrix rain animation<select id="s-rain"><option value="1">On</option><option value="0" ${Store.pref('rain', true) ? '' : 'selected'}>Off</option></select></label></div>
        <label>Emergency fund account (used only if no account is labelled Emergency)<select id="s-ef"><option value="">All cash accounts</option>${Store.data.Banks.filter(b => !isLiab(b)).map(b => `<option ${b.name === Store.get('emergencyAcc', '') ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
        <label>Add expense categories (comma separated; all lists live in the <b>Lists</b> sheet of the Excel file)<input id="s-cats" placeholder="Pets, Kids, Hobbies"></label>
        <button class="btn primary" id="s-save">${icon('check')}Save preferences</button></div>
      <div class="panel"><div class="panel-h"><h3>${icon('spark')}Free AI model (optional)</h3></div>
        <p class="small muted">Get a free API key at <a href="https://aistudio.google.com/apikey" target="_blank" rel="noopener">aistudio.google.com/apikey</a>. Stored only on this device.</p>
        <div class="row"><label>Gemini API key<input id="s-key" type="password" autocomplete="off" value="${esc(Store.pref('geminiKey', ''))}"></label><label>Model<input id="s-model" value="${esc(aiModel())}"></label></div>
        <button class="btn" id="s-ai">${icon('check')}Save AI settings</button></div>
      <div class="panel"><div class="panel-h"><h3>${icon('download')}Backup</h3></div><div class="row">
        <button class="btn" id="bk-exp">${icon('download')}Export JSON backup</button>
        <label class="btn shrink" style="margin:0">${icon('upload')}Restore backup<input type="file" id="bk-imp" accept=".json" hidden></label>
        <button class="btn danger" id="wipe">${icon('trash')}Clear device data</button></div>
        <p class="small muted">Learned category rules: ${listOf('Learned rule').length}. Keyword rules: ${listOf('Keyword rule').length}. Shortcuts: <b>N</b> new transaction, <b>/</b> search.</p></div>`;
  }
};

const SAVING_IDEAS = [
  ['Pay yourself first', 'Auto-transfer 20% of salary to a separate savings account on payday.'],
  ['24-hour rule', 'Wait a day before any non-essential purchase above a set amount. Most impulses fade.'],
  ['Audit subscriptions', 'Cancel apps you have not opened in 30 days; rotate streaming services monthly.'],
  ['Cook in batches', 'Plan weekly meals and cook in bulk - cuts both groceries waste and delivery orders.'],
  ['Grocery list only', 'Shop with a list, after eating, and compare unit prices.'],
  ['No-spend days', 'Pick 2 days a week with zero discretionary spending. Track your streak on the dashboard.'],
  ['Cashback & rewards', 'Use one rewards card for everything you already buy, and pay it in full monthly.'],
  ['Renegotiate bills', 'Call your mobile, broadband and insurance providers yearly; switch to cheaper plans.'],
  ['Energy savings', 'LED bulbs, AC at 24-26°C, unplug idle devices - lowers electricity bills 10-20%.'],
  ['Round-up savings', 'Round every expense up and move the difference into savings weekly.'],
  ['Unsubscribe from sale emails', 'Fewer temptations = fewer impulse buys.'],
  ['Public transport / carpool', 'Even 2 days a week can cut fuel and parking costs significantly.'],
  ['Buy refurbished / second-hand', 'Electronics, furniture and books at 30-60% less.'],
  ['Annual plans', 'Switch monthly subscriptions you keep to annual billing - usually 15-20% cheaper.'],
  ['Sell unused items', 'Declutter and sell gadgets, clothes and furniture you no longer use.'],
  ['Invest the raise', 'When income rises, increase your SIP/savings by at least half the raise.']
];

/* ---------- after-render hooks ---------- */
const After = {
  dashboard() {
    const ms = Analytics.months(6), f = Analytics.forecastNext(), next = addMonths(Analytics.curMonth(), 1);
    chart('c-month', { type: 'bar', data: { labels: [...ms.map(m => fmtMonth(m.month)), fmtMonth(next) + '*'],
      datasets: [{ data: [...ms.map(m => m.spend), f.value], backgroundColor: [...ms.map((_, i) => i === ms.length - 1 ? '#00cc33' : '#00ff41'), 'rgba(0,255,65,.25)'],
        borderColor: [...ms.map(() => 'transparent'), '#00ff41'], borderWidth: [...ms.map(() => 0), 2], borderDash: [4, 4], borderRadius: 4, maxBarThickness: 36 }] } });
    const by = Object.entries(Analytics.monthStats(Analytics.curMonth()).byCat).sort((a, b) => b[1] - a[1]).slice(0, 8);
    chart('c-cat', { type: 'bar', data: { labels: by.map(x => x[0]), datasets: [{ data: by.map(x => x[1]), backgroundColor: '#00ff41', borderRadius: 4, maxBarThickness: 22 }] },
      options: { indexAxis: 'y', scales: { x: { ticks: { callback: v => money(v) }, grid: { color: 'rgba(0,255,65,.08)' } }, y: { grid: { display: false } } },
        onClick: (e, el) => { if (el[0]) { window._txf = { q: '', month: Analytics.curMonth(), cat: by[el[0].index][0], type: '' }; location.hash = '#/transactions'; } } } });
  },
  transactions() {
    const F = window._txf;
    $('#f-q').oninput = e => { F.q = e.target.value; clearTimeout(F.t); F.t = setTimeout(() => { render(); const i = $('#f-q'); i.focus(); i.setSelectionRange(i.value.length, i.value.length); }, 300); };
    ['month', 'cat', 'type', 'sort'].forEach(k => $('#f-' + k).onchange = e => { F[k] = e.target.value; render(); });
    $('#btn-csv').onclick = () => download('transactions.csv', toCSV(Store.data.Transactions, SCHEMA.Transactions), 'text/csv');
    bindTxActions();
  },
  upload() {
    const inp = $('#up-file'), drop = $('#drop');
    drop.onclick = () => inp.click(); drop.onkeydown = e => (e.key === 'Enter' || e.key === ' ') && inp.click();
    drop.ondragover = e => { e.preventDefault(); drop.classList.add('over'); }; drop.ondragleave = () => drop.classList.remove('over');
    drop.ondrop = e => { e.preventDefault(); drop.classList.remove('over'); e.dataTransfer.files[0] && handleFile(e.dataTransfer.files[0]); };
    inp.onchange = () => inp.files[0] && handleFile(inp.files[0]);
    $('#tmpl').onclick = e => { e.preventDefault(); download('statement-template.csv', 'Date,Description,Debit,Credit\n' + today() + ',Grocery store,1250.00,\n' + today() + ',Salary,,50000.00\n', 'text/csv'); };
  },
  banks() {
    $('#add-bank').onclick = () => bankForm();
    $$('[data-purpose]').forEach(s => s.onchange = () => { const b = Store.data.Banks.find(x => x.id === s.dataset.purpose); b.purpose = s.value; Store.commit(); render(); UI.toast(s.value ? `${b.name} labelled ${s.value}` : 'Label removed'); });
    $('#salary-day').onclick = salaryForm; $('#transfer').onclick = () => transferForm();
    $$('[data-pay]').forEach(b => b.onclick = () => payCardForm(Store.data.Banks.find(x => x.id === b.dataset.pay)));
    $$('[data-newbill]').forEach(b => b.onclick = () => newCardBillForm(Store.data.Banks.find(x => x.id === b.dataset.newbill)));
    $$('[data-bedit]').forEach(b => b.onclick = () => bankForm(Store.data.Banks.find(x => x.id === b.dataset.bedit)));
    $$('[data-bdel]').forEach(b => b.onclick = () => { if (confirm('Delete this account?')) { Store.data.Banks = Store.data.Banks.filter(x => x.id !== b.dataset.bdel); Store.commit('Banks'); render(); } });
  },
  budgets() {
    $('#save-b').onclick = () => {
      Store.data.Budgets = $$('[data-cat]').filter(i => +i.value > 0).map(i => ({ category: i.dataset.cat, limit: +i.value }));
      Store.commit('Budgets'); UI.toast('Budgets saved'); render();
    };
    $('#suggest').onclick = () => {
      const cf = Analytics.categoryForecast(); if (!cf.length) return UI.toast('Need some spending history first');
      cf.forEach(c => { const i = $(`[data-cat="${CSS.escape(c.category)}"]`); if (i && c.avg3 > 0) i.value = Math.ceil(c.avg3 * 0.9 / 10) * 10; });
      UI.toast('Suggested 10% below your 3-month average - review & Save');
    };
  },
  insights() {
    const mk = Analytics.curMonth(), cur = Analytics.dailyCumulative(mk), prev = Analytics.dailyCumulative(addMonths(mk, -1)), day = Cycle.dayOf();
    const len = Math.max(cur.length, prev.length);
    chart('c-cum', { type: 'line', data: { labels: Array.from({ length: len }, (_, i) => i + 1), datasets: [
      { label: 'This month', data: cur.slice(0, day), borderColor: '#00ff41', backgroundColor: 'rgba(0,255,65,.08)', fill: true, borderWidth: 2, pointRadius: 0, tension: .2 },
      { label: 'Last month', data: prev, borderColor: '#2e8b57', borderDash: [5, 4], borderWidth: 2, pointRadius: 0, tension: .2 }] },
      options: { interaction: { mode: 'index', intersect: false } } });
    $('#ai-go').onclick = askAI;
  },
  savings() {
    const calc = () => { const P = +$('#sc-p').value || 0, r = (+$('#sc-r').value || 0) / 1200, n = (+$('#sc-y').value || 0) * 12;
      const fv = r ? P * ((1 + r) ** n - 1) / r * (1 + r) : P * n;
      $('#sc-out').innerHTML = `Invested ${money(P * n)} → grows to <b style="color:var(--g1)">${money(fv)}</b> (gain ${money(fv - P * n)})`; };
    ['#sc-p', '#sc-r', '#sc-y'].forEach(s => $(s).oninput = calc); calc();
    $('#add-goal').onclick = () => goalForm();
    $$('[data-gedit]').forEach(b => b.onclick = () => goalForm(Store.data.Goals.find(g => g.id === b.dataset.gedit)));
    $$('[data-gdel]').forEach(b => b.onclick = () => { if (confirm('Delete goal?')) { Store.data.Goals = Store.data.Goals.filter(g => g.id !== b.dataset.gdel); Store.commit('Goals'); render(); } });
    $$('[data-gadd]').forEach(b => b.onclick = () => { const g = Store.data.Goals.find(x => x.id === b.dataset.gadd); if (g.account) return transferForm({ to: g.account, note: g.name }); const v = parseFloat(prompt(`Add how much to "${g.name}"?`)); if (v) { g.saved += v; Store.commit('Goals'); render(); UI.toast('Nice! Goal updated'); } });
  },
  settings() {
    $('#s-save').onclick = () => {
      const cur = $('#s-cur').value.trim().toUpperCase();
      try { new Intl.NumberFormat('en', { style: 'currency', currency: cur }); } catch { return UI.toast('Unknown currency code'); }
      Store.set('currency', cur); fmtCache = {};
      Store.set('emergencyAcc', $('#s-ef').value);
      for (const c of $('#s-cats').value.split(',').map(s => s.trim()).filter(Boolean)) if (!CATEGORIES.includes(c)) Store.data.Lists.push({ list: 'Expense category', value: c, detail: 'Want', type: '' });
      $('#s-cats').value = ''; Store.commit();
      Store.setPref('rain', $('#s-rain').value === '1'); Rain.toggle(); UI.toast('Saved');
    };
    $('#s-ai').onclick = () => { Store.setPref('geminiKey', $('#s-key').value.trim()); Store.setPref('geminiModel', $('#s-model').value.trim() || APP_CONFIG.GEMINI_MODEL); UI.toast('AI settings saved on this device'); buildNav(); render(); };
    $('#bk-exp').onclick = () => download(`expense-backup-${today()}.json`, JSON.stringify(Store.data, null, 1), 'application/json');
    $('#bk-imp').onchange = async e => {
      try { const d = JSON.parse(await e.target.files[0].text()); if (!confirm('Replace all current data with this backup?')) return;
        for (const k in SCHEMA) Store.data[k] = Array.isArray(d[k]) ? d[k] : []; Store.commit(...Object.keys(SCHEMA)); UI.toast('Backup restored'); render(); }
      catch { UI.toast('Invalid backup file'); }
    };
    $('#wipe').onclick = () => { if (confirm('Delete ALL data? This empties expenses.xlsx (yesterday\'s backup stays in data/backups).')) { Store.clearAll(); FileStore.save(true).then(render); } };
    $('#save-now').onclick = () => FileStore.save().then(() => UI.toast('Saved'));
    $('#reload-file').onclick = () => { Store.dirty = false; FileStore.load().then(() => { render(); UI.toast('Reloaded'); }); };
    $('#dl-xlsx').onclick = () => download(`expenses-${today()}.xlsx`, FileStore.buildWorkbook(), 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet');
  }
};

/* ---------- forms ---------- */
function txForm(t, pre) {
  const isNew = !t; t = t || { type: 'expense', date: today(), category: 'Other', account: Store.get('lastAccount', 'Cash'), method: 'UPI', ...pre };
  const cats = () => t.type === 'income' ? INCOME_CATEGORIES : allCats();
  UI.modal(`<form id="txf"><div class="modal-h"><h3>${isNew ? 'Add' : 'Edit'} transaction</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="seg" role="group" aria-label="Type"><button type="button" data-type="expense">Expense</button><button type="button" data-type="income">Income</button></div>
    <label>Amount<input name="amount" class="big-amt" type="number" inputmode="decimal" step="0.01" min="0" required value="${t.amount ?? ''}" placeholder="0.00"></label>
    <label>Description<input name="description" required value="${esc(t.description || '')}" placeholder="e.g. Lunch at cafe" list="desc-list" autocomplete="off"></label>
    <datalist id="desc-list">${[...new Set(Store.data.Transactions.slice(-200).map(x => x.description))].slice(0, 50).map(d => `<option value="${esc(d)}">`).join('')}</datalist>
    <label>Category</label><div class="chips" id="cat-chips"></div>
    <div class="row"><label>Date<input name="date" type="date" required value="${t.date}"></label>
      <label>Account<select name="account">${uniqList([...accounts(), t.account].filter(Boolean)).map(a => `<option ${a === t.account ? 'selected' : ''}>${esc(a)}</option>`).join('')}</select></label></div>
    <div id="acc-warn" class="small warn" style="margin:-4px 0 10px"></div>
    <div class="row"><label>Payment method<select name="method">${uniqList([...PAY_METHODS, t.method].filter(Boolean)).map(m => `<option ${m === t.method ? 'selected' : ''}>${m}</option>`).join('')}</select></label>
      <label>Notes<input name="notes" value="${esc(t.notes || '')}"></label></div>
    <label class="row" style="flex-wrap:nowrap"><input type="checkbox" name="adjbal" ${isNew || /-bal$/.test(t.source || '') ? 'checked' : ''} style="flex:0 0 auto"><span>Update account balance (card: adds to amount owed)</span></label>
    <button class="btn primary block" type="submit">${icon('check')}Save</button></form>`, d => {
    const f = $('#txf', d); let manualCat = !isNew;
    const paint = () => {
      $$('[data-type]', f).forEach(b => b.classList.toggle('on', b.dataset.type === t.type));
      if (!cats().includes(t.category)) t.category = cats()[cats().length - 1];
      $('#cat-chips', f).innerHTML = cats().map(c => `<button type="button" class="chip ${c === t.category ? 'on' : ''}" data-c="${esc(c)}" aria-pressed="${c === t.category}">${esc(c)}</button>`).join('');
      $$('[data-c]', f).forEach(b => b.onclick = () => { t.category = b.dataset.c; manualCat = true; paint(); });
    };
    $$('[data-type]', f).forEach(b => b.onclick = () => { t.type = b.dataset.type; paint(); accWarn(); });
    f.description.oninput = () => { if (!manualCat && f.description.value.length > 2) { t.category = categorize(f.description.value, t.type); paint(); } };
    const accWarn = () => {
      const b = Store.data.Banks.find(x => x.name === f.account.value), el = $('#acc-warn', f);
      if (!b || b.purpose !== 'Loan EMI' || t.type !== 'expense') { el.textContent = ''; el.className = 'small warn'; return; }
      const e = Analytics.emiChecks().find(x => x.id === b.id), after = b.balance - (parseFloat(f.amount.value) || 0) + (isNew ? 0 : t.amount);
      if (e && e.days <= 10 && after < e.emiAmt) { el.className = 'small bad'; el.textContent = `⛔ This touches your loan EMI money: ${money(e.emiAmt)} is due ${e.due}. ${b.name} would have ${money(after)}.`; }
      else if (b.minBal && after < b.minBal) { el.className = 'small warn'; el.textContent = `Uses ${b.name}'s ${money(b.minBal)} minimum balance (leaves ${money(after)}). Top it up before month-end.`; }
      else { el.className = 'small muted'; el.textContent = `${b.name} is your Loan EMI account. Okay as a fallback; keep the EMI amount untouched.`; }
    };
    f.account.addEventListener('change', accWarn); f.amount.addEventListener('input', accWarn); setTimeout(accWarn);
    f.account.onchange = () => { const b = Store.data.Banks.find(x => x.name === f.account.value); if (b?.type === 'Credit Card') f.elements.method.value = 'Credit Card'; else if (f.account.value === 'Cash') f.elements.method.value = 'Cash'; };
    paint(); setTimeout(() => f.amount.focus(), 50);
    f.onsubmit = e => {
      e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      const adj = !!v.adjbal; delete v.adjbal;
      const base = (t.source || 'manual').replace(/-bal$/, '');
      const rec = { ...t, ...v, amount: Math.round(parseFloat(v.amount) * 100) / 100, id: t.id || uid(), source: adj ? base + '-bal' : base };
      if (!(rec.amount > 0)) return UI.toast('Enter an amount');
      let banksChanged = false;
      if (!isNew && /-bal$/.test(t.source || '')) banksChanged = applyBalance(Store.data.Transactions.find(x => x.id === t.id), -1) || banksChanged;
      if (adj) banksChanged = applyBalance(rec, 1) || banksChanged;
      if (banksChanged) Store.commit('Banks');
      if (isNew) Store.data.Transactions.push(rec); else Object.assign(Store.data.Transactions.find(x => x.id === t.id), rec);
      if (manualCat) learnCategory(rec.description, rec.category);
      Store.set('lastAccount', rec.account);
      Store.commit('Transactions'); UI.close(); UI.toast(isNew ? 'Saved ✓' : 'Updated ✓'); render();
    };
  });
}
function bankForm(b) {
  const isNew = !b; b = b || { type: 'Savings', balance: '' };
  UI.modal(`<form id="bf"><div class="modal-h"><h3>${isNew ? 'Add account' : 'Update ' + esc(b.name)}</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <label>Name<input name="name" required value="${esc(b.name || '')}" list="bank-list" placeholder="e.g. My Bank Savings"></label>
    <datalist id="bank-list">${BANK_NAMES.map(x => `<option value="${esc(x)}">`).join('')}</datalist>
    <label>Purpose<select name="purpose"><option value="">Not set</option>${PURPOSES.map(p => `<option ${p === b.purpose ? 'selected' : ''}>${p}</option>`).join('')}</select></label>
    <label>Type<select name="type">${uniqList([...ACCOUNT_TYPES, b.type].filter(Boolean)).map(x => `<option ${x === b.type ? 'selected' : ''}>${x}</option>`).join('')}</select></label>
    <label>Current balance (for cards/loans: amount owed)<input name="balance" class="big-amt" type="number" inputmode="decimal" step="0.01" required value="${b.balance}"></label>
    <div id="emi-fields"><div class="row"><label>Loan EMI amount<input name="emiAmt" type="number" inputmode="decimal" value="${b.emiAmt || ''}" placeholder="monthly EMI"></label><label>EMI debit day (1-31)<input name="emiDay" type="number" min="1" max="31" value="${b.purpose === 'Loan EMI' ? b.dueDay || '' : ''}"></label></div></div>
    <div id="min-fields"><label>Minimum balance to maintain (optional)<input name="minBal" type="number" inputmode="decimal" value="${b.minBal || ''}" placeholder="e.g. 5000"></label></div>
    <div id="cc-fields"><div class="row"><label>Credit limit<input name="limit" type="number" inputmode="decimal" value="${b.limit || ''}"></label>
      <label>Statement day (1-31)<input name="billDay" type="number" min="1" max="31" value="${b.billDay || ''}"></label><label>Payment due day (1-31)<input name="dueDay" type="number" min="1" max="31" value="${b.dueDay || ''}"></label></div></div>
    <button class="btn primary block" type="submit">${icon('check')}Save</button></form>`, d => {
    const f = $('#bf', d); setTimeout(() => f.balance.focus(), 50);
    const emi = () => $('#emi-fields', d).classList.toggle('hidden', f.purpose.value !== 'Loan EMI'); f.purpose.addEventListener('change', emi); emi();
    const cc = () => { const card = f.type.value === 'Credit Card'; $('#cc-fields', d).classList.toggle('hidden', !card); $('#min-fields', d).classList.toggle('hidden', card || f.type.value === 'Loan'); }; f.type.onchange = cc; cc();
    f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      const rec = { ...b, name: v.name.trim(), type: v.type, balance: parseFloat(v.balance) || 0, limit: +v.limit || 0, billDay: +v.billDay || 0, dueDay: v.type === 'Credit Card' ? +v.dueDay || 0 : v.purpose === 'Loan EMI' ? +v.emiDay || 0 : 0, emiAmt: v.purpose === 'Loan EMI' ? +v.emiAmt || 0 : 0, minBal: +v.minBal || 0, purpose: v.type === 'Credit Card' || v.type === 'Loan' ? '' : v.purpose, updated: new Date().toISOString(), id: b.id || uid() };
      if (isNew) Store.data.Banks.push(rec); else Object.assign(Store.data.Banks.find(x => x.id === b.id), rec);
      Store.commit('Banks'); UI.close(); UI.toast('Balance saved'); render(); };
  });
}
function goalForm(g) {
  const isNew = !g; g = g || { saved: 0 };
  UI.modal(`<form id="gf"><div class="modal-h"><h3>${isNew ? 'New' : 'Edit'} goal</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <label>Goal name<input name="name" required value="${esc(g.name || '')}" placeholder="e.g. Goa trip"></label>
    <div class="row"><label>Target amount<input name="target" type="number" inputmode="decimal" required value="${g.target || ''}"></label><label>Saved so far<input name="saved" type="number" inputmode="decimal" value="${g.saved || 0}"></label></div>
    <label>Target date (optional)<input name="deadline" type="date" value="${g.deadline || ''}"></label>
    <label>Linked account (optional, progress = that account's balance)<select name="account"><option value="">None - add amounts manually</option>${Store.data.Banks.filter(b => !isLiab(b)).map(b => `<option ${b.name === g.account ? 'selected' : ''}>${esc(b.name)}</option>`).join('')}</select></label>
    <button class="btn primary block">${icon('check')}Save</button></form>`, d => {
    const f = $('#gf', d);
    f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      const rec = { id: g.id || uid(), name: v.name, target: +v.target || 0, saved: +v.saved || 0, deadline: v.deadline, account: v.account };
      if (isNew) Store.data.Goals.push(rec); else Object.assign(Store.data.Goals.find(x => x.id === g.id), rec);
      Store.commit('Goals'); UI.close(); render(); };
  });
}

/* ---------- account balances & credit cards ---------- */
const isLiab = b => ['Credit Card', 'Loan'].includes(b.type);
/** Apply a transaction to its account balance. dir = +1 apply, -1 reverse. Cards: spending increases amount owed. */
function applyBalance(t, dir) {
  const b = Store.data.Banks.find(x => x.name === t.account); if (!b) return false;
  const effect = t.type === 'expense' ? -t.amount : t.amount;      // effect on an asset account
  b.balance = Math.round((b.balance + dir * (isLiab(b) ? -effect : effect)) * 100) / 100;
  b.updated = new Date().toISOString(); return true;
}
/** A new card statement arrived: set the amount owed (and due day) after the card was fully paid. */
function newCardBillForm(card) {
  UI.modal(`<form id="nbf"><div class="modal-h"><h3>New bill: ${esc(card.name)}</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <p class="small muted">Enter the total due on the new statement. This sets what you owe on the card. Purchases you already added stay as they are.</p>
    <div class="row"><label>Statement total due<input name="amount" class="big-amt" type="number" inputmode="decimal" step="0.01" min="0" required></label>
      <label>Due day (1-31)<input name="dueDay" type="number" min="1" max="31" value="${card.dueDay || ''}"></label></div>
    <button class="btn primary block">${icon('check')}Save bill</button></form>`, d => {
    const f = $('#nbf', d); setTimeout(() => f.amount.focus(), 50);
    f.onsubmit = e => { e.preventDefault(); const amt = parseFloat(f.amount.value);
      if (!(amt >= 0)) return UI.toast('Enter the amount due');
      card.balance = Math.round(amt * 100) / 100; card.dueDay = +f.dueDay.value || card.dueDay; card.updated = new Date().toISOString();
      Store.commit(); UI.close(); render(); UI.toast(`${card.name}: ${money(amt)} due ✓`); };
  });
}
function payCardForm(card) {
  const banks = Store.data.Banks.filter(b => !isLiab(b));
  if (!banks.length) return UI.toast('Add a bank account first');
  UI.modal(`<form id="pf"><div class="modal-h"><h3>Pay ${esc(card.name)} bill</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <p class="small muted">Records a transfer from your bank to the card. It is <b>not</b> counted as spending again, because the purchases were already counted.</p>
    <label>Pay from<select name="from">${banks.map(b => `<option>${esc(b.name)}</option>`).join('')}</select></label>
    <div class="row"><label>Amount<input name="amount" class="big-amt" type="number" inputmode="decimal" step="0.01" required value="${Math.abs(card.balance) || ''}"></label><label>Date<input name="date" type="date" value="${today()}" required></label></div>
    <button class="btn primary block">${icon('check')}Record payment</button></form>`, d => {
    const f = $('#pf', d);
    f.onsubmit = e => { e.preventDefault(); const amt = parseFloat(f.amount.value); if (!(amt > 0)) return;
      const bank = Store.data.Banks.find(b => b.name === f.from.value);
      bank.balance -= amt; card.balance = Math.max(0, Math.abs(card.balance) - amt); bank.updated = card.updated = new Date().toISOString();
      Store.data.Transactions.push({ id: uid(), date: f.date.value, description: `Credit card bill payment - ${card.name}`, category: 'Transfers', amount: amt, type: 'expense', account: bank.name, method: 'Net Banking', notes: '', source: 'cardpay' });
      Store.commit('Transactions', 'Banks'); UI.close(); UI.toast('Card payment recorded'); render(); };
  });
}

/* ---------- statement import ---------- */
async function handleFile(file) {
  const pv = $('#preview'); pv.innerHTML = `<div class="panel empty">Reading ${esc(file.name)}…</div>`;
  let rows;
  try { rows = await Parser.parse(file, $('#up-fmt').value); }
  catch (e) { pv.innerHTML = `<div class="panel bad">${icon('alert')} ${esc(e.message)}</div>`; return; }
  if (!rows.length) { pv.innerHTML = `<div class="panel">${icon('alert')} No transactions found. Make sure the file has Date and Amount/Debit/Credit columns, or try the CSV/Excel export.</div>`; return; }
  const key = t => `${t.date}|${t.amount}|${(t.description || '').toLowerCase().replace(/\s+/g, '').slice(0, 18)}`;
  const existing = new Set(Store.data.Transactions.map(key));
  rows.forEach(r => { r.category = categorize(r.description, r.type); r.dup = existing.has(key(r)); r.on = !r.dup; });
  const opts = (type, sel) => (type === 'income' ? INCOME_CATEGORIES : allCats()).map(c => `<option ${c === sel ? 'selected' : ''}>${esc(c)}</option>`).join('');
  const draw = () => {
    const sel = rows.filter(r => r.on);
    pv.innerHTML = `<div class="panel"><div class="panel-h"><h3>${icon('list')}Preview · ${rows.length} found</h3>
      <div class="row"><span class="small muted shrink">${sel.length} selected · ${rows.filter(r => r.dup).length} duplicates skipped</span><button class="btn primary" id="do-import">${icon('check')}Import ${sel.length}</button></div></div>
      <div class="table-wrap"><table><thead><tr><th><input type="checkbox" id="all" ${sel.length === rows.length ? 'checked' : ''} aria-label="Select all"></th><th>Date</th><th>Description</th><th>Type</th><th>Category</th><th class="num">Amount</th></tr></thead><tbody>
      ${rows.map((r, i) => `<tr class="${r.dup ? 'dup' : ''}"><td><input type="checkbox" data-i="${i}" ${r.on ? 'checked' : ''} aria-label="Include row"></td><td class="mono small">${r.date}</td><td>${esc(r.description)}${r.dup ? ' <span class="badge">duplicate</span>' : ''}</td>
        <td><select data-t="${i}"><option value="expense" ${r.type === 'expense' ? 'selected' : ''}>Out</option><option value="income" ${r.type === 'income' ? 'selected' : ''}>In</option></select></td>
        <td><select data-c="${i}">${opts(r.type, r.category)}</select></td><td class="num ${r.type === 'income' ? 'pos' : ''}">${money(r.amount, 2)}</td></tr>`).join('')}</tbody></table></div></div>`;
    $$('[data-i]', pv).forEach(c => c.onchange = () => { rows[c.dataset.i].on = c.checked; draw(); });
    $('#all', pv).onchange = e => { rows.forEach(r => r.on = e.target.checked); draw(); };
    $$('[data-t]', pv).forEach(s => s.onchange = () => { const r = rows[s.dataset.t]; r.type = s.value; r.category = categorize(r.description, r.type); draw(); });
    $$('[data-c]', pv).forEach(s => s.onchange = () => { const r = rows[s.dataset.c]; r.category = s.value; r.learn = true;
      rows.forEach(o => { if (o !== r && !o.learn && Analytics.merchant(o.description) === Analytics.merchant(r.description)) o.category = s.value; }); draw(); });
    $('#do-import', pv).onclick = () => {
      const acc = $('#up-acc').value, src = 'import:' + file.name.slice(0, 40);
      const add = rows.filter(r => r.on).map(r => ({ id: uid(), date: r.date, description: r.description, category: r.category, amount: r.amount, type: r.type, account: acc, method: '', notes: '', source: src }));
      if (!add.length) return UI.toast('Nothing selected');
      Store.data.Transactions.push(...add);
      rows.filter(r => r.learn).forEach(r => learnCategory(r.description, r.category));
      Store.commit('Transactions'); UI.toast(`Imported ${add.length} transactions`);
      pv.innerHTML = `<div class="panel">${icon('check')} Imported ${add.length} transactions into <b>${esc(acc)}</b>. <a href="#/transactions">View them</a> · <a href="#/banks">Update ${esc(acc)} balance</a></div>`;
    };
  };
  draw();
}

/* ---------- AI advisor (Gemini free tier) ---------- */
/** Model from Settings; the retired gemini-2.5-flash default (saved along with the key) becomes the current default. */
const aiModel = () => { const m = String(Store.pref('geminiModel', '') || '').trim(); return !m || m === 'gemini-2.5-flash' ? APP_CONFIG.GEMINI_MODEL : m; };
async function askAI() {
  const key = Store.pref('geminiKey', ''), out = $('#ai-out');
  if (!key) { out.innerHTML = 'Add your free Gemini API key in <a href="#/settings">Settings</a> first.'; return; }
  const ms = Analytics.months(6).map(m => ({ month: m.month, spend: Math.round(m.spend), income: Math.round(m.income), byCategory: Object.fromEntries(Object.entries(m.byCat).map(([k, v]) => [k, Math.round(v)])) }));
  const f = Analytics.forecastNext(), nw = Analytics.netWorth();
  const prompt = `You are a practical personal finance coach. Currency: ${Store.get('currency', APP_CONFIG.DEFAULT_CURRENCY)}.
Monthly data (last 6 months): ${JSON.stringify(ms)}
Budgets: ${JSON.stringify(Store.data.Budgets)}
Recurring payments/month: ${Math.round(sum(Analytics.recurring().map(r => r.avg)))}
Total assets: ${Math.round(nw.assets)}, debt: ${Math.round(nw.debt)}. Statistical forecast next month: ${Math.round(f.value)}.
Give: 1) a 2-line summary of spending behaviour, 2) your own next-month spending prediction with reasoning, 3) the 5 most impactful specific ways to cut expenses with estimated monthly savings, 4) 3 saving/investing ideas suited to these numbers. Be concise, use short bullet points, use **bold** for key numbers.`;
  out.textContent = 'Thinking…';
  try {
    const model = aiModel();
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': key }, body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }] }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || r.status);
    const txt = j.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || 'No answer.';
    out.innerHTML = esc(txt).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#+\s*(.*)$/gm, '<b>$1</b>').replace(/^\s*[*-]\s+/gm, '• ');
  } catch (e) { out.textContent = 'AI request failed: ' + e.message; }
}

/* ---------- utils ---------- */
function toCSV(rows, cols) { const q = v => /[",\n]/.test(String(v ?? '')) ? `"${String(v).replace(/"/g, '""')}"` : (v ?? ''); return [cols.join(','), ...rows.map(r => cols.map(c => q(r[c])).join(','))].join('\n'); }
function download(name, content, type) { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([content], { type })); a.download = name; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000); }

/* ---------- matrix rain ---------- */
const Rain = {
  run: false,
  toggle() {
    const on = Store.pref('rain', true) && !matchMedia('(prefers-reduced-motion: reduce)').matches;
    $('#rain').style.display = on ? '' : 'none'; if (on && !this.run) this.start(); this.run = on;
  },
  start() {
    const c = $('#rain'), x = c.getContext('2d'), chars = 'アイウエオカキクケコサシスセソ0123456789₹$€'.split(''); let cols, drops, last = 0;
    const size = () => { c.width = innerWidth; c.height = innerHeight; cols = Math.ceil(c.width / 16); drops = Array.from({ length: cols }, () => Math.random() * -50); };
    size(); addEventListener('resize', size);
    const frame = ts => {
      if (!this.run) return;
      requestAnimationFrame(frame);
      if (document.hidden || ts - last < 70) return; last = ts;
      x.fillStyle = 'rgba(2,10,4,.12)'; x.fillRect(0, 0, c.width, c.height); x.font = '15px monospace';
      drops.forEach((d, i) => { x.fillStyle = Math.random() > .97 ? '#d2ffdc' : '#00ff41'; x.fillText(chars[(Math.random() * chars.length) | 0], i * 16, d * 16);
        drops[i] = d * 16 > c.height && Math.random() > .975 ? 0 : d + 1; });
    };
    this.run = true; requestAnimationFrame(frame);
  }
};

/* ---------- boot ---------- */
/** Top-bar refresh: save pending app changes, then re-read data/expenses.xlsx (e.g. after editing it in Excel). */
async function reloadFromFile() {
  const b = $('#btn-reload'); if (b.disabled) return;
  b.disabled = true; b.classList.add('spinning');
  try {
    if (Store.dirty) await FileStore.save();   // never lose app edits; asks if Excel changed the file too
    if (!Store.dirty) { await FileStore.load(); render(); }
    UI.toast(FileStore.online ? 'Reloaded from expenses.xlsx ✓' : 'Server offline - start start.command');
  } finally { b.disabled = false; b.classList.remove('spinning'); }
}
function showApp() {
  ['#shell', '#bottom-nav', '#fab'].forEach(s => $(s).classList.remove('hidden'));
  $('#side-user').innerHTML = `${icon('list')} data/expenses.xlsx`;
  render();
}
function boot() {
  Store.loadLocal(); buildNav(); Rain.toggle();
  addEventListener('hashchange', render);
  $('#btn-menu').onclick = openMenu; $('#scrim').onclick = closeMenu; $('#fab').onclick = () => txForm();
  addEventListener('keydown', e => {
    if (/INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName) || $('#modal').open || e.metaKey || e.ctrlKey) return;
    if (e.key === 'n') { e.preventDefault(); txForm(); }
    if (e.key === 'r') { e.preventDefault(); reloadFromFile(); }
    if (e.key === '/') { e.preventDefault(); location.hash = '#/transactions'; setTimeout(() => $('#f-q')?.focus(), 50); }
  });
  $('#btn-reload').onclick = reloadFromFile;
  showApp();
  FileStore.load().then(render).then(() => Invest.refresh()).then(r => r?.changed && render());
  addEventListener('focus', () => FileStore.refreshIfChanged());
  document.addEventListener('visibilitychange', () => !document.hidden && FileStore.refreshIfChanged());
  if ('serviceWorker' in navigator && location.protocol.startsWith('http')) navigator.serviceWorker.register('sw.js').catch(() => {});
}
document.addEventListener('DOMContentLoaded', () => Lock.gate(boot)); // PIN first (js/lock.js)
