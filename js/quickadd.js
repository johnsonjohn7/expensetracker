/* AI (✦ next to Profile in the sidebar; shown once a Gemini key is saved in Settings). One popup, two jobs:
   - Add: type a sentence or paste a bank SMS; Gemini turns it into an expense, income, transfer or Friends entry
     and the matching form opens filled in. Nothing is saved until you tap Save.
   - Ask: a question ("what did I overspend on last month?", "list the repeated EMIs") is answered from your data,
     in the popup, with follow-ups. Esc closes the popup.
   Sent to Google: for Add, only the typed text, today's date and the names of accounts, categories and friends.
   For Ask, also the last 12 months of transactions, bills, loans, balances, budgets, goals, holdings and
   friends' balances. The Profile sheet, the PIN and settings are never sent. */
const QuickAdd = {
  hist: [],
  on() { return !!Store.pref('geminiKey', ''); },
  isQuestion(q) { return /\?\s*$/.test(q) || /^(what|which|who|whom|when|where|why|how|list|show|tell|give|find|compare|summari[sz]e|explain|analy[sz]e|total|sum|count|is|are|am|was|were|did|do|does|can|could|should|will|would|have|has|any|top|biggest|largest|highest|lowest|average|suggest|advise|help)\b/i.test(q.trim()); },
  open() {
    closeMenu(); this.hist = [];
    UI.modal(`<form id="qaf" class="qa"><div class="modal-h"><h3>${icon('spark')}AI: add or ask</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div id="qa-out" class="ai-out qa-out hidden"></div>
      <textarea name="q" rows="3" required placeholder="Add: Sandheep paid 15k for Sylvia payback on 20 Nov · petrol 500 from ICICI · paste a bank SMS&#10;Ask: what spending was unwanted last month? · list the repeated EMIs"></textarea>
      <div id="qa-msg" class="small muted">Add opens the filled form for you to check. Ask answers from your data. Esc to close.</div>
      <button class="btn primary block">${icon('check')}Submit</button></form>`, d => {
      d.classList.add('mini'); d.addEventListener('close', () => d.classList.remove('mini'), { once: true });
      const f = $('#qaf', d), msg = $('#qa-msg', d), out = $('#qa-out', d), btn = $('button.primary', f); setTimeout(() => f.q.focus(), 50);
      f.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
      f.onsubmit = async e => { e.preventDefault(); const q = f.q.value.trim(); if (!q || btn.disabled) return;
        btn.disabled = true; msg.className = 'small muted'; msg.textContent = 'Thinking…';
        try {
          // a question (or a follow-up without any amount in it) goes straight to Ask; anything else is tried as an entry first
          const direct = this.isQuestion(q) || (this.hist.length && !/\d/.test(q)), r = direct ? null : await this.ask(q);
          if (r && r.action !== 'question') { d.classList.remove('mini'); return this.fill(r); }
          const a = await this.answer(q); this.hist.push({ q, a }); if (this.hist.length > 6) this.hist.shift();
          d.classList.remove('mini'); out.classList.remove('hidden');
          out.innerHTML = this.hist.map(h => `<div class="qa-q">${esc(h.q)}</div><div class="qa-a">${this.fmt(h.a)}</div>`).join('');
          out.scrollTop = out.scrollHeight; f.q.value = ''; msg.textContent = 'Ask a follow-up, or type an entry to add. Esc to close.';
        } catch (err) { msg.className = 'small bad'; msg.textContent = 'Could not do that: ' + err.message; }
        btn.disabled = false; f.q.focus(); };
    });
  },
  fmt(txt) { return esc(txt).replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/^#+\s*(.*)$/gm, '<b>$1</b>').replace(/^\s*[*-]\s+/gm, '• '); },
  async gemini(contents, json) {
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(aiModel())}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': Store.pref('geminiKey', '') },
      body: JSON.stringify({ contents, generationConfig: json ? { responseMimeType: 'application/json', temperature: 0 } : { temperature: 0.2 } }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || r.status);
    return j.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
  },
  /** what the AI sees for questions: compact tables, each transaction tagged with its pay-cycle month */
  context() {
    const cur = periodKey(today()), from = addMonths(cur, -11), csv = (rows, cols) => [cols.join('|'), ...rows.map(r => cols.map(c => String(r[c] ?? '').replace(/[|\n]/g, ' ')).join('|'))].join('\n');
    const months = []; for (let m = from; m <= cur; m = addMonths(m, 1)) { const r = Cycle.range(m); months.push(`${m}: ${r.start} to ${r.end}`); }
    const tx = Analytics.tx().map(t => ({ ...t, month: t.type === 'income' ? incomeMonth(t) : periodKey(t.date) })).filter(t => t.month >= from).sort((a, b) => a.date.localeCompare(b.date));
    const pick = (rows, cols) => csv(rows || [], cols);
    return `Today: ${today()}. Current month: ${cur}${Cycle.on() ? ` (pay-cycle months: each "month" runs from one salary to the next, salary day ${Cycle.on()})` : ''}. "Last month" = ${addMonths(cur, -1)}.
Months: ${months.join('; ')}
Currency: ${Store.get('currency', APP_CONFIG.DEFAULT_CURRENCY)}. Transfers between own accounts and card payments (category Transfers) are not spending.
TRANSACTIONS (last 12 months):
${pick(tx, ['date', 'month', 'type', 'amount', 'category', 'description', 'account', 'method', 'notes'])}
FIXED MONTHLY BILLS (auto-added each month on "day"):
${pick(Store.data.Bills, ['name', 'amount', 'day', 'category', 'account', 'loan', 'payTo', 'startMonth', 'endMonth', 'active', 'notes'])}
LOANS:
${pick(Store.data.Loans, ['name', 'lender', 'principal', 'outstanding', 'rate', 'emi', 'startDate', 'endDate', 'account', 'notes'])}
ACCOUNTS (balance; for cards = amount owed):
${pick(Store.data.Banks, ['name', 'type', 'balance', 'limit', 'purpose', 'emiAmt', 'minBal'])}
BUDGETS:
${pick(Store.data.Budgets, ['category', 'limit'])}
GOALS:
${pick(Store.data.Goals, ['name', 'target', 'saved', 'deadline'])}
HOLDINGS:
${pick(Store.data.Holdings, ['type', 'name', 'qty', 'avgPrice', 'price', 'chitValue', 'months', 'paidCount', 'notes'])}
FRIENDS (positive = I owe them):
${People.people().map(p => `${p.name}: ${p.bal}${p.gifts ? ` (gifts ${p.gifts})` : ''}`).join('; ') || 'none'}`;
  },
  async answer(q) {
    const sys = `You are the assistant inside the user's personal expense tracker. Answer ONLY from the data below; if the data does not show something, say so. Do the arithmetic carefully and give exact amounts. When asked about "unwanted" or avoidable spending, look at discretionary items (shopping, food delivery, eating out, entertainment, impulse or one-off buys, repeated small spends, fees/charges) and say why each looks avoidable; never count EMIs, rent, insurance, bills, investments or transfers as unwanted. Treat EMIs as bills or loans with an EMI, and recurring entries in transactions with the same description each month. Keep it short: a one-line answer first, then bullet points (no tables), amounts with the currency symbol, **bold** for key numbers.

${this.context()}`;
    const contents = [{ role: 'user', parts: [{ text: sys }] }, { role: 'model', parts: [{ text: 'Understood. Ask me.' }] }];
    for (const h of this.hist) contents.push({ role: 'user', parts: [{ text: h.q }] }, { role: 'model', parts: [{ text: h.a }] });
    contents.push({ role: 'user', parts: [{ text: q }] });
    return (await this.gemini(contents)).trim() || 'No answer.';
  },
  async ask(text) {
    const banks = Store.data.Banks.map(b => b.name), kinds = Object.entries(DEBT_KINDS).map(([k, v]) => `${k} = ${v.label}`).join('; ');
    const prompt = `Turn this note about money into ONE JSON entry for an expense tracker. Today is ${today()} (dates without a year are in the past, closest to today). Currency ${Store.get('currency', APP_CONFIG.DEFAULT_CURRENCY)}; "15k" = 15000, "1.5L" = 150000.
If the note is a question or a request for information rather than something to record, return {"action":"question"}.
Otherwise return JSON: {"action":"expense|income|transfer|friend","amount":number,"date":"YYYY-MM-DD","description":"short text","category":"","account":"","toAccount":"","person":"","kind":""}
- expense: money I spent from my account. income: money I received. transfer: between two of my own accounts (account = from, toAccount = to).
- friend: anything where another person paid for me, lent me, I lent them, paid them back, or a gift. kind is one of: ${kinds}.
- account / toAccount must be one of: ${JSON.stringify(['Cash', ...banks])}, or "" if not clear.
- expense category one of: ${JSON.stringify(allCats())}. income category one of: ${JSON.stringify(INCOME_CATEGORIES)}.
- known people: ${JSON.stringify(People.names())} (reuse the same spelling when it is the same person).
Note: ${text}`;
    const txt = await this.gemini([{ parts: [{ text: prompt }] }], true);
    const o = JSON.parse(txt.replace(/^```(json)?|```$/g, '').trim()); return Array.isArray(o) ? o[0] : o;
  },
  /** Open the right form, filled in. Unknown names fall back to the form's own defaults. */
  fill(o) {
    const amount = Math.abs(+o.amount) || '', date = /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : today();
    const acc = n => ['Cash', ...Store.data.Banks.map(b => b.name)].find(a => a.toLowerCase() === String(n || '').toLowerCase()) || '';
    if (o.action === 'friend' && o.person) {
      const person = People.names().find(n => n.toLowerCase() === o.person.toLowerCase()) || o.person;
      return debtForm({ kind: DEBT_KINDS[o.kind] ? o.kind : 'paid', person, amount, date, description: o.description || '', category: o.category, account: acc(o.account) });
    }
    if (o.action === 'transfer') return transferForm({ from: acc(o.account), to: acc(o.toAccount), amount, date, note: o.description || '' });
    const type = o.action === 'income' ? 'income' : 'expense', cats = type === 'income' ? INCOME_CATEGORIES : allCats();
    const pre = { type, amount, date, description: o.description || '', category: cats.includes(o.category) ? o.category : categorize(o.description || '', type) };
    if (acc(o.account)) pre.account = acc(o.account);
    txForm(null, pre);
  },
};

/* the ✦ button sits on the Profile row; buildNav runs again when the key is saved or removed */
const _qaNav = buildNav;
buildNav = function () {
  _qaNav();
  const a = $('#side-foot-nav a[data-v="profile"]'); if (!a || !QuickAdd.on()) return;
  a.insertAdjacentHTML('afterend', `<button type="button" class="qa-btn" id="qa-btn" aria-label="AI: add or ask" title="AI: add or ask">${icon('spark')}</button>`);
  a.parentElement.classList.add('qa-row'); $('#qa-btn').onclick = () => QuickAdd.open();
};
