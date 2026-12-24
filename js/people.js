/* Money lent and borrowed with friends and family. One row per event in the Debts sheet:
   kind = paid (they paid for me), borrowed (they gave me money), lent (I paid / gave them money),
   repaid (I paid them back), received (they paid me back), gift (they spent on me, nothing to pay back:
   tracked per person only, not counted as my spending). Each row is linked to its transaction (txId).
   A person's balance > 0 means I owe them; < 0 means they owe me. */
const DEBT_KINDS = {
  paid:     { sign: 1,  label: 'Paid for me',        txt: (p) => `${p} paid for me` },
  borrowed: { sign: 1,  label: 'I borrowed money',   txt: (p) => `Borrowed from ${p}` },
  lent:     { sign: -1, label: 'I lent / paid for them', txt: (p) => `Lent to ${p}` },
  repaid:   { sign: -1, label: 'I paid them back',   txt: (p) => `Paid back ${p}` },
  received: { sign: 1,  label: 'They paid me back', txt: (p) => `${p} paid me back` },
  gift:     { sign: 0,  label: 'Treated me / gift (no need to pay back)', txt: (p) => `${p} treated me` },
};

const People = {
  rows() { return Store.data.Debts || []; },
  signed(r) { return (DEBT_KINDS[r.kind]?.sign || 0) * (Number(r.amount) || 0); },
  /** [{ name, bal, rows }] sorted by size; bal > 0 = I owe them */
  people() {
    const m = new Map(), off = new Set(Store.data.Transactions.filter(txOff).map(t => t.id));
    for (const r of this.rows()) { const k = String(r.person || '').trim(); if (!k || (r.txId && off.has(r.txId))) continue;
      const p = m.get(k) || { name: k, bal: 0, gifts: 0, rows: [] }; p.bal = r2(p.bal + this.signed(r)); if (r.kind === 'gift') p.gifts = r2(p.gifts + (Number(r.amount) || 0)); p.rows.push(r); m.set(k, p); }
    return [...m.values()].sort((a, b) => Math.abs(b.bal) - Math.abs(a.bal) || b.gifts - a.gifts || a.name.localeCompare(b.name));
  },
  iOwe() { return r2(sum(this.people().filter(p => p.bal > 0).map(p => p.bal))); },
  owedToMe() { return r2(sum(this.people().filter(p => p.bal < 0).map(p => -p.bal))); },
  names() { return this.people().map(p => p.name); },
  gifts() { return r2(sum(this.people().map(p => p.gifts))); },

  /** record an event plus its transaction. o = { kind, person, amount, date, description, category, account } */
  add(o) {
    const k = DEBT_KINDS[o.kind], amt = r2(o.amount), id = uid(), txId = uid();
    if (o.kind === 'gift') { // just a record of who spent on me: no transaction, no money of mine moves
      Store.data.Debts.push({ id, date: o.date, person: o.person.trim(), kind: o.kind, amount: amt, description: o.description || '', category: o.category || '', account: '', txId: '', notes: o.notes || '' }); return; }
    let t;
    if (o.kind === 'paid') // my expense, paid by the friend: no account of mine changes
      t = { id: txId, date: o.date, description: o.description || k.txt(o.person), category: o.category || 'Other', amount: amt, type: 'expense', account: `Paid by ${o.person}`, method: 'Paid by friend', notes: `Owed to ${o.person}`, source: 'debt' };
    else {
      const income = o.kind === 'borrowed' || o.kind === 'received';
      t = { id: txId, date: o.date, description: o.description || k.txt(o.person), category: 'Transfers', amount: amt, type: income ? 'income' : 'expense', account: o.account, method: 'UPI', notes: k.txt(o.person), source: 'debt-bal' };
      applyBalance(t, 1);
    }
    Store.data.Transactions.push(t);
    Store.data.Debts.push({ id, date: o.date, person: o.person.trim(), kind: o.kind, amount: amt, description: o.description || '', category: o.kind === 'paid' ? t.category : '', account: t.account, txId, notes: o.notes || '' });
  },
  remove(id) {
    const r = this.rows().find(x => x.id === id); if (!r) return;
    const t = r.txId && Store.data.Transactions.find(x => x.id === r.txId);
    if (t) { if (/-bal$/.test(t.source || '')) applyBalance(t, -1); Store.data.Transactions = Store.data.Transactions.filter(x => x !== t); }
    Store.data.Debts = Store.data.Debts.filter(x => x !== r);
  },
};

/* people you owe are a liability, people who owe you an asset */
(() => {
  const base = Analytics.netWorth.bind(Analytics);
  Analytics.netWorth = () => { const r = base(), owe = People.iOwe(), due = People.owedToMe();
    return { ...r, friendsOwe: owe, friendsDue: due, assets: r.assets + due, debt: r.debt + owe, net: r.net + due - owe }; };
  const adv = Analytics.advice.bind(Analytics);
  Analytics.advice = function () {
    const out = adv(), P = People.people(), owe = P.filter(p => p.bal > 0), due = P.filter(p => p.bal < 0);
    if (owe.length) out.unshift({ title: `You owe ${owe.map(p => `${p.name} ${money(p.bal)}`).join(', ')}`, text: `Pay it back from your next salary or spending account. Friends → Settle up records it and lowers that account.`, save: 0 });
    if (due.length) out.push({ title: `${due.map(p => `${p.name} owes you ${money(-p.bal)}`).join(', ')}`, text: 'Friends → Settle up when they pay you back.', save: 0 });
    return out;
  };
})();

VIEWS.splice(VIEWS.findIndex(v => v[0] === 'budgets'), 0, ['people', 'Friends (lent & owed)', 'users']);

Views.people = () => {
  const P = People.people(), owe = People.iOwe(), due = People.owedToMe();
  const rowHtml = r => { const k = DEBT_KINDS[r.kind] || { label: r.kind }, s = People.signed(r);
    return `<div class="tx"><div class="mid"><div class="desc">${esc(r.description || k.label)}</div><div class="meta">${fmtDay(r.date)} · ${esc(k.label)}${r.category ? ' · ' + esc(r.category) : ''}${r.account && !/^Paid by /.test(r.account) ? ' · ' + esc(r.account) : ''}</div></div>
      <div class="amt ${s > 0 ? 'bad' : s < 0 ? 'pos' : 'muted'}">${s > 0 ? '+' : s < 0 ? '−' : ''}${money(r.amount)}</div>
      <div class="acts"><button class="icon-btn" data-ddel="${r.id}" aria-label="Delete">${icon('trash')}</button></div></div>`; };
  const card = p => `<div class="panel"><div class="panel-h"><h3>${icon('users')}${esc(p.name)}</h3>
      <div class="row shrink"><span class="${p.bal > 0 ? 'bad' : p.bal < 0 ? 'pos' : 'muted'}"><b>${p.bal > 0 ? `I owe ${money(p.bal)}` : p.bal < 0 ? `Owes me ${money(-p.bal)}` : p.gifts ? '' : 'Settled ✓'}</b>${p.gifts ? ` <span class="small muted">· spent on me ${money(p.gifts)}</span>` : ''}</span>
      ${p.bal ? `<button class="btn sm ${p.bal > 0 ? 'pay-due' : ''}" data-settle="${esc(p.name)}">${icon('check')}Settle up</button>` : ''}
      <button class="btn sm" data-dadd="${esc(p.name)}">${icon('plus')}Add</button></div></div>
      ${[...p.rows].sort((a, b) => b.date.localeCompare(a.date)).map(rowHtml).join('')}</div>`;
  return `<div class="tiles">
      ${tile('I owe', owe ? money(owe) : '—', `${P.filter(p => p.bal > 0).length} people`, 'alert')}
      ${tile('Owed to me', due ? money(due) : '—', `${P.filter(p => p.bal < 0).length} people`, 'wallet')}
      ${tile('Net', money(due - owe), 'counted in net worth', 'users')}
      ${tile('Spent on me', People.gifts() ? money(People.gifts()) : '—', 'treats & gifts · nothing to pay', 'piggy')}
    </div>
    <div class="panel"><div class="panel-h"><h3>${icon('users')}Friends &amp; family</h3><button class="btn primary sm" id="debt-add">${icon('plus')}Add</button></div>
      <p class="small muted">When a friend pays for you, it's saved as your expense and added to what you owe them. A treat or gift is only recorded under their name. Settle up records the payment from your account. Stored in the <b>Debts</b> sheet.</p>
      ${P.length ? '' : '<div class="empty small">Nothing lent or owed yet.</div>'}</div>
    ${P.filter(p => p.bal || p.gifts).map(card).join('')}
    ${P.some(p => !p.bal && !p.gifts) ? `<details class="panel"><summary class="small muted">Settled (${P.filter(p => !p.bal && !p.gifts).length})</summary>${P.filter(p => !p.bal && !p.gifts).map(card).join('')}</details>` : ''}`;
};
After.people = () => {
  $('#debt-add').onclick = () => debtForm({});
  $$('[data-dadd]').forEach(b => b.onclick = () => debtForm({ person: b.dataset.dadd }));
  $$('[data-settle]').forEach(b => b.onclick = () => { const p = People.people().find(x => x.name === b.dataset.settle);
    debtForm({ person: p.name, kind: p.bal > 0 ? 'repaid' : 'received', amount: Math.abs(p.bal) }); });
  $$('[data-ddel]').forEach(b => b.onclick = () => { if (confirm('Delete this entry? Any transaction it added is removed and any account balance it changed is put back.')) { People.remove(b.dataset.ddel); Store.commit(); render(); } });
};

function debtForm(pre) {
  const kind = pre.kind || 'paid', banks = Store.data.Banks.filter(b => !isLiab(b)).map(b => b.name);
  UI.modal(`<form id="dbf"><div class="modal-h"><h3>Lent &amp; owed</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <label>What happened<select name="kind">${Object.entries(DEBT_KINDS).map(([k, v]) => `<option value="${k}" ${k === kind ? 'selected' : ''}>${v.label}</option>`).join('')}</select></label>
    <div class="row"><label>Person<input name="person" required list="ppl" value="${esc(pre.person || '')}" autocomplete="off"></label><datalist id="ppl">${People.names().map(n => `<option value="${esc(n)}">`).join('')}</datalist>
      <label>Amount<input name="amount" class="big-amt" type="number" inputmode="decimal" step="0.01" min="0" required value="${pre.amount || ''}"></label></div>
    <label>What for<input name="description" placeholder="e.g. Shirt" value="${esc(pre.description || '')}"></label>
    <div class="row"><label>Date<input name="date" type="date" required value="${pre.date || today()}"></label>
      <label id="d-cat">Category<select name="category">${allCats().filter(c => !NON_SPEND.has(c)).map(c => `<option ${c === pre.category ? 'selected' : ''}>${esc(c)}</option>`).join('')}</select></label>
      <label id="d-acc">Account<select name="account">${banks.map(n => `<option ${n === (pre.account || Store.get('lastAccount', '')) ? 'selected' : ''}>${esc(n)}</option>`).join('')}</select></label></div>
    <div id="d-sum" class="small muted"></div>
    <button class="btn primary block">${icon('check')}Save</button></form>`, d => {
    const f = $('#dbf', d);
    const upd = () => { const k = f.kind.value, p = f.person.value || 'they', a = money(+f.amount.value || 0);
      $('#d-cat', f).classList.toggle('hidden', k !== 'paid' && k !== 'gift'); $('#d-acc', f).classList.toggle('hidden', k === 'paid' || k === 'gift');
      $('#d-sum', f).textContent = { paid: `Saved as your ${f.category.value} expense of ${a}. You'll owe ${p} ${a}. No account of yours changes.`,
        borrowed: `${a} comes into ${f.account.value}. You'll owe ${p} ${a}.`, lent: `${a} goes out of ${f.account.value}. ${p} will owe you ${a}.`,
        gift: `Kept as a record of what ${p} spent on you (${f.category.value}). Nothing to pay back; not counted in your spending.`,
        repaid: `${a} goes out of ${f.account.value} to ${p}.`, received: `${a} comes into ${f.account.value} from ${p}.` }[k]; };
    $$('input,select', f).forEach(el => el.addEventListener('input', upd)); upd();
    f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f));
      if (!(+v.amount > 0)) return UI.toast('Enter an amount');
      People.add({ ...v, amount: +v.amount }); Store.commit(); UI.close(); render(); UI.toast('Saved ✓'); };
  });
}
