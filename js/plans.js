/* Fixed monthly bills (added automatically on their day), loans (payoff date and interest left)
   and net worth history (one row per month). All stored in the Bills, Loans and NetWorth sheets. */
const isOff = v => /^(no|n|false|0|off)$/i.test(String(v ?? '').trim());
const isOn = v => /^(yes|y|true|1|on)$/i.test(String(v ?? '').trim());
const monthsBetween = (a, b) => { const [y1, m1] = a.split('-').map(Number), [y2, m2] = b.split('-').map(Number); return (y2 - y1) * 12 + (m2 - m1); };

/* how often a fixed bill is paid (Bills sheet, repeat column; blank = Monthly) */
const BILL_REPEATS = ['Monthly', 'Quarterly', 'Half-yearly', 'Yearly', 'One-time'];
const BILL_REPEAT = { '': 1, monthly: 1, quarterly: 3, 'half-yearly': 6, halfyearly: 6, yearly: 12, annual: 12, 'one-time': 0, onetime: 0, once: 0 };

const Plans = {
  /* ---------- bills ---------- */
  dateIn(b, mk) { const [y, m] = mk.split('-').map(Number); return `${mk}-${pad(Math.min(Math.max(1, b.day || 1), new Date(y, m, 0).getDate()))}`; },
  inRange(b, mk) { return (!b.startMonth || mk >= String(b.startMonth).slice(0, 7)) && (!b.endMonth || mk <= String(b.endMonth).slice(0, 7)); },
  /** months between payments: Monthly (blank) 1, Quarterly 3, Half-yearly 6, Yearly 12, One-time 0 */
  step(b) { return BILL_REPEAT[String(b.repeat || '').trim().toLowerCase()] ?? 1; },
  /** last day it can be paid: endMonth holds an expiry date (YYYY-MM-DD) or, in older rows, a last month (YYYY-MM) */
  expiry(b) { const e = String(b.endMonth || '').slice(0, 10); return !e ? '' : e.length === 7 ? `${e}-${pad(daysIn(e))}` : e; },
  /** is a payment due in month mk? (its repeat pattern, from the first month, and not past the expiry date) */
  occurs(b, mk) {
    const start = String(b.startMonth || mk).slice(0, 7), st = this.step(b);
    if (mk < start) return false;
    if (st === 0) return mk === start;
    if (monthsBetween(start, mk) % st) return false;
    const ex = this.expiry(b); return !ex || this.dateIn(b, mk) <= ex;
  },
  /** the next month (from mk on) with a payment not yet added, within two years */
  next(b, mk = monthKey(today())) { for (let m = mk, i = 0; i < 25; m = addMonths(m, 1), i++) if (this.occurs(b, m) && !this.posted(b, m)) return m; return ''; },
  ended(b, mk = monthKey(today())) { return !this.next(b, mk) && !this.occurs(b, mk); },
  repeatLabel(b) { const st = this.step(b); return st === 1 ? '' : st === 0 ? 'one-time' : { 3: 'quarterly', 6: 'half-yearly', 12: 'yearly' }[st]; },
  live(b) { return !isOff(b.active) && b.amount > 0; },
  posted(b, mk) { return Store.data.Transactions.find(t => t.source === `bill:${b.id}:${mk}`); },
  /** Bill occurrences whose date has come (after the last run) and that are not added yet. */
  due() {
    const last = String(Store.get('bills.lastPosted', '')), td = today(), cur = monthKey(td), out = [];
    for (const b of Store.data.Bills) {
      if (!this.live(b)) continue;
      let mk = String(b.startMonth || cur).slice(0, 7); if (mk < addMonths(cur, -12)) mk = addMonths(cur, -12);
      for (; mk <= cur; mk = addMonths(mk, 1)) {
        const d = this.dateIn(b, mk);
        if (this.occurs(b, mk) && d <= td && (!last || d > last) && !this.posted(b, mk)) out.push([b, mk, d]);
      }
    }
    return out.sort((x, y) => x[2].localeCompare(y[2]));
  },
  post(b, mk, d) {
    const amt = r2(b.amount);
    if (b.payTo) { // a payment towards a card (or another account): a transfer, not spending; it lowers what is owed
      const to = Store.data.Banks.find(x => x.name === b.payTo), now = new Date().toISOString();
      Store.data.Transactions.push({ id: uid(), date: d, description: b.name, category: 'Transfers', amount: amt, type: 'expense', account: b.account || '', method: b.method || '',
        notes: `Payment to ${b.payTo} (added automatically)`, source: `bill:${b.id}:${mk}` },
        { id: uid(), date: d, description: `Payment from ${b.account || 'bank'}`, category: 'Transfers', amount: amt, type: 'income', account: b.payTo, method: b.method || '', notes: b.name, source: `bill:${b.id}:${mk}:in` });
      if (to) { to.balance = r2(to.balance + (isLiab(to) ? -amt : amt)); to.updated = now; }
      const from = isOn(b.adjustBalance) && Store.data.Banks.find(x => x.name === b.account);
      if (from) { from.balance = r2(from.balance + (isLiab(from) ? amt : -amt)); from.updated = now; }
      return;
    }
    Store.data.Transactions.push({ id: uid(), date: d, description: b.name, category: b.category || 'Other', amount: amt, type: 'expense',
      account: b.account || '', method: b.method || '', notes: 'Fixed bill (added automatically)', source: `bill:${b.id}:${mk}` });
    if (isOn(b.adjustBalance)) { const acc = Store.data.Banks.find(x => x.name === b.account);
      if (acc) { acc.balance = r2(acc.balance + (isLiab(acc) ? amt : -amt)); acc.updated = new Date().toISOString(); } }
    const h = b.holding && Store.data.Holdings.find(x => x.name === b.holding || x.id === b.holding);
    if (h) { h.price = r2((h.price || h.avgPrice || 0) + amt); h.avgPrice = r2((h.avgPrice || 0) + amt); h.paidCount = (h.paidCount || 0) + 1; h.priceAt = new Date().toISOString(); }
    const l = b.loan && Store.data.Loans.find(x => x.name === b.loan);
    if (l && l.outstanding > 0) { const interest = l.outstanding * (l.rate || 0) / 1200;
      l.outstanding = r2(Math.max(0, l.outstanding - Math.max(0, amt - interest))); l.updated = d; }
  },
  /** Runs after the Excel file is loaded: adds due bills, keeps the net worth row for this month current. */
  tick() {
    if (!FileStore.online) return;
    let n = 0;
    for (const b of Store.data.Bills) if (!b.startMonth && this.live(b)) { // new row typed in Excel: start from its next date
      const cur = monthKey(today()); b.startMonth = this.dateIn(b, cur) < today() ? addMonths(cur, 1) : cur; n++; }
    const due = this.due(); for (const [b, mk, d] of due) this.post(b, mk, d);
    if (due.length || n) { const r = Store.data.Settings.find(s => s.key === 'bills.lastPosted');
      r ? (r.value = today()) : Store.data.Settings.push({ key: 'bills.lastPosted', value: today() }); }
    if (due.length || n || this.snapshot()) { Store.commit(); render(); }
    if (due.length) UI.toast(`Added ${due.length} fixed bill${due.length > 1 ? 's' : ''}: ${due.map(x => x[0].name).slice(0, 3).join(', ')}${due.length > 3 ? '…' : ''}`);
  },
  upcoming(days = 7) {
    const td = today(), cur = monthKey(td), lim = isoDate(new Date(Date.now() + days * 864e5)), out = [];
    for (const b of Store.data.Bills) { if (!this.live(b)) continue;
      for (const mk of [cur, addMonths(cur, 1)]) { const d = this.dateIn(b, mk);
        if (this.occurs(b, mk) && d >= td && d <= lim && !this.posted(b, mk)) out.push({ b, d, days: Math.round((new Date(d) - new Date(td)) / 864e5) }); } }
    return out.sort((x, y) => x.d.localeCompare(y.d));
  },
  /** Per month for bills that are running or starting later (not ended). */
  monthlyTotal(filter = () => true) { const cur = monthKey(today()); return r2(sum(Store.data.Bills.filter(b => this.live(b) && this.step(b) && !this.ended(b, cur) && filter(b)).map(b => b.amount / this.step(b)))); },

  /* ---------- loans ---------- */
  emi(l) { return l.emi || sum(Store.data.Bills.filter(b => b.loan === l.name && this.live(b) && this.step(b) === 1).map(b => b.amount)); },
  info(l) {
    const P = l.outstanding || 0, E = this.emi(l), r = (l.rate || 0) / 1200, cur = monthKey(today());
    let n = null;
    if (l.endDate) n = Math.max(0, monthsBetween(cur, String(l.endDate).slice(0, 7))); // the lender's end date wins
    else if (P > 0 && E > 0) n = r ? (E <= P * r ? Infinity : Math.ceil(-Math.log(1 - r * P / E) / Math.log(1 + r))) : Math.ceil(P / E);
    if (P === 0 && l.principal > 0) n = 0;
    const endMk = l.endDate ? String(l.endDate).slice(0, 7) : n != null && isFinite(n) ? addMonths(cur, n) : '';
    return { P, E, n, endMk, interestLeft: n && isFinite(n) && P ? Math.max(0, n * E - P) : null, paid: l.principal > 0 ? (1 - P / l.principal) * 100 : null };
  },
  /** Outstanding after the EMIs due up to month mk (amortised month by month). */
  owedAt(l, mk) { let P = l.outstanding || 0; const r = (l.rate || 0) / 1200, E = this.emi(l);
    for (let m = addMonths(monthKey(today()), 1); m <= mk && P > 0; m = addMonths(m, 1)) P = Math.max(0, P * (1 + r) - E);
    return r2(P); },
  /** Each chit fund vs the costliest loan: can its payout close the loan when the chit ends? */
  preclose() {
    const loan = [...Store.data.Loans].filter(l => l.outstanding > 0 && this.emi(l)).sort((a, b) => (b.rate || 0) - (a.rate || 0))[0];
    if (!loan) return [];
    return Store.data.Holdings.filter(h => h.type === 'Chit Fund' && h.chitValue && h.months && h.buyDate).map(h => {
      const end = addMonths(String(h.buyDate).slice(0, 7), h.months - 1), owed = this.owedAt(loan, end), i = this.info(loan);
      const left = i.n != null && isFinite(i.n) ? Math.max(0, i.n - Math.max(0, monthsBetween(monthKey(today()), end))) : 0;
      return { h, loan, end, owed, enough: h.chitValue >= owed, spare: r2(h.chitValue - owed), saved: Math.max(0, r2(left * this.emi(loan) - owed)) };
    });
  },
  totalOutstanding() { return sum(Store.data.Loans.map(l => l.outstanding || 0)); },

  /* ---------- net worth history ---------- */
  snapshot() {
    const nw = Analytics.netWorth(), mk = monthKey(today()), K = ['cash', 'investments', 'cardDebt', 'loans', 'netWorth'];
    const row = { month: mk, cash: r2(nw.assets), investments: r2(nw.invest), cardDebt: r2(nw.debt - nw.loans), loans: r2(nw.loans), netWorth: r2(nw.net) };
    const r = Store.data.NetWorth.find(x => String(x.month).slice(0, 7) === mk);
    if (r && K.every(k => Math.round(r[k]) === Math.round(row[k]))) return false;
    r ? Object.assign(r, row, { updated: new Date().toISOString() }) : Store.data.NetWorth.push({ ...row, updated: new Date().toISOString() });
    Store.data.NetWorth.sort((a, b) => String(a.month).localeCompare(String(b.month)));
    return true;
  }
};

/* loans count as debt in net worth */
(() => {
  const base = Analytics.netWorth.bind(Analytics);
  Analytics.netWorth = () => { const r = base(), loans = Plans.totalOutstanding(); return { ...r, loans, debt: r.debt + loans, net: r.net - loans }; };
  const load = FileStore.load.bind(FileStore);
  FileStore.load = async function () { await load(); try { Plans.tick(); } catch (e) { console.warn('bills', e); } };
  const commit = Store.commit.bind(Store);
  Store.commit = function (...a) { try { Plans.snapshot(); } catch {} return commit(...a); };
})();

/* ---------- Bills & Loans page ---------- */
VIEWS.splice(VIEWS.findIndex(v => v[0] === 'budgets'), 0, ['plans', 'Bills & Loans', 'repeat']);

Views.plans = () => {
  const cur = monthKey(today()), p = typeof salaryPlan === 'function' ? salaryPlan() : {}, income = (p.last || 0) + (p.extraAmt || 0);
  const total = Plans.monthlyTotal(), emis = Plans.monthlyTotal(b => b.category === 'EMI & Loans' || b.loan), inv = Plans.monthlyTotal(b => b.category === 'Investments');
  const up = Plans.upcoming(31)[0], owed = Plans.totalOutstanding();
  const billRow = b => {
    const due = Plans.occurs(b, cur), done = due && Plans.posted(b, cur), nx = Plans.next(b, cur), live = Plans.live(b), ex = Plans.expiry(b), rl = Plans.repeatLabel(b);
    const status = !live ? '<span class="muted">paused</span>' : done ? `<span class="pos">✓ added ${fmtDay(done.date)}</span>${nx ? ` · next ${fmtDay(Plans.dateIn(b, nx))}` : ''}`
      : nx ? `due ${fmtDay(Plans.dateIn(b, nx))}` : '<span class="muted">ended</span>';
    const when = [rl, ex && Plans.step(b) ? `until ${fmtDay(ex)}` : ''].filter(Boolean).join(' · ');
    return `<div class="tx"><div class="av">${pad(b.day || 1)}</div>
      <div class="mid"><div class="desc">${esc(b.name)}</div><div class="meta">${esc(b.category || '')}${b.account ? ' · ' + esc(b.account) : ''}${b.loan ? ' · loan: ' + esc(b.loan) : ''}${b.holding ? ' · adds to: ' + esc(b.holding) : ''}${b.payTo ? ' · pays: ' + esc(b.payTo) : ''}${when ? ' · ' + when : ''} · ${status}</div></div>
      <div class="amt">${money(b.amount)}</div>
      <div class="acts">${live && due && !done ? `<button class="icon-btn" data-bpost="${b.id}" aria-label="Add this month's entry now" title="Add this month's entry now">${icon('check')}</button>` : ''}
        <button class="icon-btn" data-bedit="${b.id}" aria-label="Edit">${icon('edit')}</button><button class="icon-btn" data-bdel="${b.id}" aria-label="Delete">${icon('trash')}</button></div></div>`;
  };
  const loanRow = l => {
    const i = Plans.info(l), ends = i.endMk ? fmtMonth(i.endMk) : '';
    const meta = [l.lender && esc(l.lender), l.account && 'on ' + esc(l.account), l.rate ? l.rate + '%' : '', i.E ? 'EMI ' + money(i.E) : '',
      i.n === Infinity ? '<span class="bad">EMI doesn\'t cover the interest</span>' : i.n != null ? `${i.n} month${i.n === 1 ? '' : 's'} left${ends ? ' · ends ' + ends : ''}` : '',
      i.interestLeft ? 'interest left ' + money(i.interestLeft) : ''].filter(Boolean).join(' · ');
    const pc = Plans.preclose().find(x => x.loan.id === l.id);
    const plan = pc ? `<div class="small ${pc.enough ? 'pos' : 'warn'}">Preclose plan: ${esc(pc.h.name)} pays ${money(pc.h.chitValue)} in ${fmtMonth(pc.end)}; about ${money(pc.owed)} left on this loan then${pc.enough ? ` → closes it, ${money(pc.spare)} spare, saves about ${money(pc.saved)} interest` : ` → short by ${money(-pc.spare)}`}.</div>` : '';
    const need = !l.outstanding && !l.endDate ? '<div class="small warn">Add the outstanding amount and interest rate (or the end date) to see when it finishes.</div>' : '';
    return `<div class="tx" style="flex-wrap:wrap"><div class="av">LN</div>
      <div class="mid"><div class="desc">${esc(l.name)}</div><div class="meta">${meta || 'details not added yet'}</div>${plan}${need}</div>
      <div class="amt">${l.outstanding ? money(l.outstanding) : '—'}<div class="small muted">outstanding</div></div>
      <div class="acts"><button class="icon-btn" data-ledit="${l.id}" aria-label="Edit">${icon('edit')}</button><button class="icon-btn" data-ldel="${l.id}" aria-label="Delete">${icon('trash')}</button></div>
      ${i.paid != null ? `<div style="flex-basis:100%">${bar(i.paid)}<div class="small muted">${i.paid.toFixed(0)}% of ${money(l.principal)} repaid</div></div>` : ''}</div>`;
  };
  const bills = [...Store.data.Bills].sort((a, b) => (a.day || 0) - (b.day || 0));
  return `<div class="tiles">
      ${tile('Fixed bills / month', money(total), income ? `${Math.round(total / income * 100)}% of income ${money(income)}` : `${bills.length} bills`, 'repeat')}
      ${tile('EMIs / month', money(emis), income ? `${Math.round(emis / income * 100)}% of income` : '', 'bank')}
      ${tile('SIPs & premiums', money(inv), 'Investments category', 'trend')}
      ${tile('Loans outstanding', owed ? money(owed) : '—', `${Store.data.Loans.length} loan${Store.data.Loans.length === 1 ? '' : 's'}`, 'wallet')}
      ${tile('Next bill', up ? money(up.b.amount) : '—', up ? `${esc(up.b.name)} · ${up.days ? 'in ' + up.days + ' days' : 'today'}` : 'nothing due', 'alert')}
    </div>
    <div class="grid two">
      <div class="panel"><div class="panel-h"><h3>${icon('repeat')}Fixed monthly bills</h3><button class="btn sm" id="add-bill">${icon('plus')}Add bill</button></div>
        <p class="small muted">Added to Transactions automatically on their day: every month, or quarterly, half-yearly, yearly or once if set. Edit them here or in the <b>Bills</b> sheet of the Excel file.</p>
        ${bills.map(billRow).join('') || '<div class="empty small">No fixed bills yet.</div>'}</div>
      <div class="panel"><div class="panel-h"><h3>${icon('bank')}Loans</h3><button class="btn sm" id="add-loan">${icon('plus')}Add loan</button></div>
        <p class="small muted">When a bill is linked to a loan, each payment lowers the outstanding amount (interest is taken out first). Stored in the <b>Loans</b> sheet.</p>
        ${Store.data.Loans.map(loanRow).join('') || '<div class="empty small">No loans yet.</div>'}</div>
    </div>`;
};
After.plans = () => {
  $('#add-bill').onclick = () => billForm();
  $('#add-loan').onclick = () => loanForm();
  $$('[data-bedit]').forEach(b => b.onclick = () => billForm(Store.data.Bills.find(x => x.id === b.dataset.bedit)));
  $$('[data-bdel]').forEach(b => b.onclick = () => { if (confirm('Delete this bill? Entries already added stay in Transactions.')) { Store.data.Bills = Store.data.Bills.filter(x => x.id !== b.dataset.bdel); Store.commit(); render(); } });
  $$('[data-bpost]').forEach(b => b.onclick = () => { const bill = Store.data.Bills.find(x => x.id === b.dataset.bpost), mk = monthKey(today());
    Plans.post(bill, mk, Plans.dateIn(bill, mk) > today() ? today() : Plans.dateIn(bill, mk)); Store.commit(); render(); UI.toast(`${bill.name} added for ${fmtMonth(mk)} ✓`); });
  $$('[data-ledit]').forEach(b => b.onclick = () => loanForm(Store.data.Loans.find(x => x.id === b.dataset.ledit)));
  $$('[data-ldel]').forEach(b => b.onclick = () => { if (confirm('Delete this loan?')) { Store.data.Loans = Store.data.Loans.filter(x => x.id !== b.dataset.ldel); Store.commit(); render(); } });
};

function billForm(b) {
  const isNew = !b, cur = monthKey(today());
  b = b || { day: new Date().getDate(), category: 'Bills & Utilities', method: 'Auto-debit', active: 'yes', adjustBalance: 'no' };
  const opts = (list, sel, blank) => (blank ? `<option value="">${blank}</option>` : '') + list.map(x => `<option ${x === sel ? 'selected' : ''}>${esc(x)}</option>`).join('');
  UI.modal(`<form id="blf"><div class="modal-h"><h3>${isNew ? 'Add' : 'Edit'} fixed bill</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <label>Name<input name="name" required value="${esc(b.name || '')}" placeholder="e.g. Rent, Internet, SIP"></label>
    <div class="row"><label>Amount<input name="amount" class="big-amt" type="number" inputmode="decimal" step="0.01" min="0" required value="${b.amount || ''}"></label>
      <label>Day of month (1-31)<input name="day" type="number" min="1" max="31" required value="${b.day || ''}"></label></div>
    <div class="row"><label>Category<select name="category">${opts(uniqList([...allCats(), b.category].filter(Boolean)), b.category)}</select></label>
      <label>Paid from<select name="account">${opts(Store.data.Banks.map(x => x.name), b.account, 'Not set')}</select></label></div>
    <div class="row"><label>Payment method<select name="method">${opts(uniqList([...PAY_METHODS, b.method].filter(Boolean)), b.method)}</select></label>
      <label>Loan (optional)<select name="loan">${opts(Store.data.Loans.map(l => l.name), b.loan, 'None')}</select></label></div>
    ${Store.data.Holdings.some(h => h.type === 'Chit Fund') ? `<label>Chit fund (optional: each payment adds to it)<select name="holding">${opts(Store.data.Holdings.filter(h => h.type === 'Chit Fund').map(h => h.name), b.holding, 'None')}</select></label>` : ''}
    <label>Pays off (optional: a card payment lowers what you owe instead of counting as spending)<select name="payTo">${opts(Store.data.Banks.filter(x => isLiab(x)).map(x => x.name), b.payTo, 'None')}</select></label>
    <div class="row"><label>Repeats<select name="repeat">${BILL_REPEATS.map(r => `<option ${r === (Plans.step(b) === 1 ? 'Monthly' : BILL_REPEATS.find(x => BILL_REPEAT[x.toLowerCase()] === Plans.step(b))) ? 'selected' : ''}>${r}</option>`).join('')}</select></label>
      <label><span id="bl-first">First month</span><input name="startMonth" type="month" value="${esc(String(b.startMonth || '').slice(0, 7))}"></label></div>
    <div class="row" id="bl-ends"><label>Ends<select name="ends"><option value="">No expiry</option><option value="on" ${b.endMonth ? 'selected' : ''}>Expires on</option></select></label>
      <label id="bl-exp">Expiry date<input name="expiry" type="date" value="${esc(Plans.expiry(b))}"></label></div>
    <label class="row" style="flex-wrap:nowrap"><input type="checkbox" name="adjustBalance" ${isOn(b.adjustBalance) ? 'checked' : ''} style="flex:0 0 auto"><span>Also take it off the account balance when it's added</span></label>
    <label class="row" style="flex-wrap:nowrap"><input type="checkbox" name="active" ${isOff(b.active) ? '' : 'checked'} style="flex:0 0 auto"><span>Active (untick to pause)</span></label>
    <label>Notes<input name="notes" value="${esc(b.notes || '')}"></label>
    <button class="btn primary block">${icon('check')}Save</button></form>`, d => {
    const f = $('#blf', d);
    const ends = () => { const once = f.repeat.value === 'One-time'; $('#bl-ends', f).classList.toggle('hidden', once); $('#bl-first', f).textContent = once ? 'Month' : 'First month';
      $('#bl-exp', f).classList.toggle('hidden', !f.ends.value); f.expiry.required = !once && !!f.ends.value; };
    f.repeat.onchange = ends; f.ends.onchange = ends; ends();
    f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f)), day = Math.min(31, Math.max(1, +v.day || 1));
      const endMonth = v.repeat !== 'One-time' && v.ends && v.expiry ? v.expiry : '';
      // a new bill whose day has already passed this month starts next month, so nothing is added twice
      const start = v.startMonth || (Plans.dateIn({ day }, cur) < today() ? addMonths(cur, 1) : cur);
      const rec = { id: b.id || uid(), name: v.name.trim(), amount: +v.amount || 0, day, account: v.account, category: v.category, method: v.method,
        repeat: v.repeat === 'Monthly' ? '' : v.repeat, startMonth: start, endMonth, loan: v.loan, holding: v.holding || '', payTo: v.payTo || '', active: v.active ? 'yes' : 'no', adjustBalance: v.adjustBalance ? 'yes' : 'no', notes: v.notes };
      if (isNew) Store.data.Bills.push(rec); else Object.assign(Store.data.Bills.find(x => x.id === b.id), rec);
      Store.commit(); UI.close(); render(); UI.toast(`Saved. First entry: ${fmtDay(Plans.dateIn(rec, start))}`); };
  });
}

function loanForm(l) {
  const isNew = !l; l = l || {};
  UI.modal(`<form id="lnf"><div class="modal-h"><h3>${isNew ? 'Add' : 'Edit'} loan</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="row"><label>Name<input name="name" required value="${esc(l.name || '')}" placeholder="e.g. Home loan"></label><label>Lender<input name="lender" value="${esc(l.lender || '')}"></label></div>
    <div class="row"><label>Original amount<input name="principal" type="number" inputmode="decimal" value="${l.principal || ''}"></label>
      <label>Outstanding now<input name="outstanding" type="number" inputmode="decimal" value="${l.outstanding || ''}"></label></div>
    <div class="row"><label>Interest rate (% a year)<input name="rate" type="number" step="0.01" inputmode="decimal" value="${l.rate || ''}"></label>
      <label>EMI (blank = linked bills)<input name="emi" type="number" inputmode="decimal" value="${l.emi || ''}"></label></div>
    <div class="row"><label>Start date<input name="startDate" type="date" value="${esc(l.startDate || '')}"></label><label>End date (if known)<input name="endDate" type="date" value="${esc(l.endDate || '')}"></label></div>
    <label>Paid from<select name="account"><option value="">Not set</option>${Store.data.Banks.map(x => `<option ${x.name === l.account ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select></label>
    <label>Notes<input name="notes" value="${esc(l.notes || '')}"></label>
    <p class="small muted">Link the monthly bill to this loan (Edit bill → Loan) so each payment lowers the outstanding amount.</p>
    <button class="btn primary block">${icon('check')}Save</button></form>`, d => {
    const f = $('#lnf', d);
    f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      const rec = { id: l.id || uid(), name: v.name.trim(), lender: v.lender, principal: +v.principal || 0, outstanding: +v.outstanding || 0, rate: +v.rate || 0, emi: +v.emi || 0,
        startDate: v.startDate, endDate: v.endDate, account: v.account, notes: v.notes, updated: today() };
      if (isNew) Store.data.Loans.push(rec);
      else { const old = Store.data.Loans.find(x => x.id === l.id);
        if (old.name !== rec.name) Store.data.Bills.forEach(b => { if (b.loan === old.name) b.loan = rec.name; });
        Object.assign(old, rec); }
      Store.commit(); UI.close(); render(); };
  });
}

/* ---------- dashboard: bills due in the next 7 days ---------- */
(() => {
  const dash = Views.dashboard;
  Views.dashboard = () => {
    const up = Plans.upcoming(7);
    const panel = up.length ? `<div class="panel"><div class="panel-h"><h3>${icon('repeat')}Bills in the next 7 days</h3><a class="small" href="#/plans">${money(sum(up.map(x => x.b.amount)))} · see all</a></div>
      ${up.slice(0, 6).map(x => `<div class="row small mono" style="justify-content:space-between;margin:2px 0"><span>${esc(x.b.name)}${x.b.account ? ' <span class="muted">· ' + esc(x.b.account) + '</span>' : ''}</span><span>${x.days ? 'in ' + x.days + 'd' : 'today'} · ${money(x.b.amount)}</span></div>`).join('')}</div>` : '';
    return panel + dash();
  };
})();

/* ---------- insights: net worth history ---------- */
(() => {
  const ins = Views.insights, after = After.insights || (() => {});
  Views.insights = () => {
    const H = Store.data.NetWorth.slice(-12), first = H[0], last = H[H.length - 1], ch = first && last && H.length > 1 ? last.netWorth - first.netWorth : null;
    return ins() + `<div class="panel"><div class="panel-h"><h3>${icon('trend')}Net worth history</h3>${ch != null ? `<span class="mono ${ch >= 0 ? 'pos' : 'bad'}">${ch >= 0 ? '+' : ''}${money(ch)} since ${fmtMonth(String(first.month).slice(0, 7))}</span>` : ''}</div>
      ${H.length > 1 ? '<div class="chart-box" style="height:220px"><canvas id="c-nw" aria-label="Net worth by month"></canvas></div>' : '<p class="small muted">One point is saved each month (the NetWorth sheet). The chart appears from next month.</p>'}
      <table class="small mono" style="width:100%;margin-top:8px"><thead><tr><th style="text-align:left">Month</th><th>Cash</th><th>Investments</th><th>Card + loans</th><th>Net worth</th></tr></thead><tbody>
      ${[...H].reverse().map(r => `<tr><td>${fmtMonth(String(r.month).slice(0, 7))}</td><td style="text-align:right">${money(r.cash)}</td><td style="text-align:right">${money(r.investments)}</td><td style="text-align:right">${money(r.cardDebt + r.loans)}</td><td style="text-align:right"><b>${money(r.netWorth)}</b></td></tr>`).join('')}
      </tbody></table></div>`;
  };
  After.insights = () => {
    after();
    const H = Store.data.NetWorth.slice(-12); if (H.length < 2) return;
    chart('c-nw', { type: 'line', data: { labels: H.map(r => fmtMonth(String(r.month).slice(0, 7))),
      datasets: [{ label: 'Net worth', data: H.map(r => r.netWorth), borderColor: '#00ff41', backgroundColor: 'rgba(0,255,65,.12)', fill: true, tension: .25, pointRadius: 4, borderWidth: 2 }] },
      options: { interaction: { mode: 'index', intersect: false } } });
  };
})();

/* ---------- advice: loans finishing soon, bills taking most of the income ---------- */
(() => {
  const base = Analytics.advice.bind(Analytics);
  Analytics.advice = function () {
    const out = base(), cur = monthKey(today()), p = typeof salaryPlan === 'function' ? salaryPlan() : {}, income = (p.last || 0) + (p.extraAmt || 0);
    for (const l of Store.data.Loans) { const i = Plans.info(l);
      if (i.n != null && isFinite(i.n) && i.n > 0 && i.n <= 12 && i.E) out.push({ title: `${l.name} ends ${fmtMonth(i.endMk)}`, text: `That frees ${money(i.E)} a month. Plan now where it goes: extra on another loan, the emergency fund, or your gold target.`, save: 0 }); }
    for (const p of Plans.preclose()) if (p.enough) out.unshift({ title: `${p.h.name} can close ${p.loan.name} in ${fmtMonth(p.end)}`,
      text: `The chit pays ${money(p.h.chitValue)}; about ${money(p.owed)} will be left on ${p.loan.name} (${p.loan.rate}%) then. Closing it saves about ${money(p.saved)} interest and frees ${money(Plans.emi(p.loan))} a month. Ask the lender for the preclosure charge first (often 2-5% on vehicle loans).`, save: 0 });
    const total = Plans.monthlyTotal(b => b.category !== 'Investments');
    if (income && total / income > 0.5) out.push({ title: `Fixed bills take ${Math.round(total / income * 100)}% of income`, text: `${money(total)} a month goes before any day-to-day spending. Prepaying the costliest loan, or cutting one subscription or plan, gives the most room.`, save: 0 });
    return out;
  };
})();
