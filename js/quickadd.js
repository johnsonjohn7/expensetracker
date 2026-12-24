/* AI quick add: a ✦ button next to Profile in the sidebar (shown once a Gemini key is saved in Settings).
   Type a sentence or paste a bank SMS; Gemini turns it into an expense, income, transfer or Friends entry
   and the matching form opens filled in. Nothing is saved until you tap Save. Esc closes the popup.
   Sent to Google: only the typed text, today's date and the names of your accounts, categories and friends. */
const QuickAdd = {
  on() { return !!Store.pref('geminiKey', ''); },
  open() {
    closeMenu();
    UI.modal(`<form id="qaf" class="qa"><div class="modal-h"><h3>${icon('spark')}AI quick add</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <textarea name="q" rows="3" required placeholder="e.g. Sandheep paid 15k for Sylvia payback on 20 Nov · petrol 500 from ICICI · paste a bank SMS"></textarea>
      <div id="qa-msg" class="small muted">The filled form opens for you to check before saving. Esc to close.</div>
      <button class="btn primary block">${icon('check')}Submit</button></form>`, d => {
      d.classList.add('mini'); d.addEventListener('close', () => d.classList.remove('mini'), { once: true });
      const f = $('#qaf', d), msg = $('#qa-msg', d); setTimeout(() => f.q.focus(), 50);
      f.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
      f.onsubmit = async e => { e.preventDefault(); const q = f.q.value.trim(); if (!q) return;
        const btn = $('button.primary', f); btn.disabled = true; msg.className = 'small muted'; msg.textContent = 'Reading…';
        try { const r = await this.ask(q); d.classList.remove('mini'); this.fill(r); }
        catch (err) { msg.className = 'small bad'; msg.textContent = 'Could not read that: ' + err.message; btn.disabled = false; } };
    });
  },
  async ask(text) {
    const banks = Store.data.Banks.map(b => b.name), kinds = Object.entries(DEBT_KINDS).map(([k, v]) => `${k} = ${v.label}`).join('; ');
    const prompt = `Turn this note about money into ONE JSON entry for an expense tracker. Today is ${today()} (dates without a year are in the past, closest to today). Currency ${Store.get('currency', APP_CONFIG.DEFAULT_CURRENCY)}; "15k" = 15000, "1.5L" = 150000.
Return JSON: {"action":"expense|income|transfer|friend","amount":number,"date":"YYYY-MM-DD","description":"short text","category":"","account":"","toAccount":"","person":"","kind":""}
- expense: money I spent from my account. income: money I received. transfer: between two of my own accounts (account = from, toAccount = to).
- friend: anything where another person paid for me, lent me, I lent them, paid them back, or a gift. kind is one of: ${kinds}.
- account / toAccount must be one of: ${JSON.stringify(['Cash', ...banks])}, or "" if not clear.
- expense category one of: ${JSON.stringify(allCats())}. income category one of: ${JSON.stringify(INCOME_CATEGORIES)}.
- known people: ${JSON.stringify(People.names())} (reuse the same spelling when it is the same person).
Note: ${text}`;
    const model = Store.pref('geminiModel', 'gemini-2.5-flash');
    const r = await fetch(`https://generativelanguage.googleapis.com/v1beta/models/${encodeURIComponent(model)}:generateContent`, {
      method: 'POST', headers: { 'Content-Type': 'application/json', 'x-goog-api-key': Store.pref('geminiKey', '') },
      body: JSON.stringify({ contents: [{ parts: [{ text: prompt }] }], generationConfig: { responseMimeType: 'application/json', temperature: 0 } }) });
    const j = await r.json(); if (!r.ok) throw new Error(j.error?.message || r.status);
    const txt = j.candidates?.[0]?.content?.parts?.map(p => p.text).join('') || '';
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
  a.insertAdjacentHTML('afterend', `<button type="button" class="qa-btn" id="qa-btn" aria-label="AI quick add" title="AI quick add">${icon('spark')}</button>`);
  a.parentElement.classList.add('qa-row'); $('#qa-btn').onclick = () => QuickAdd.open();
};
