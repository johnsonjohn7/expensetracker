/* AI (✦ next to Profile in the sidebar; shown once a Gemini key is saved in Settings). One popup, two jobs:
   - Add: type a sentence or paste a bank SMS; Gemini turns it into an expense, income, transfer or Friends entry
     and the matching form opens filled in. Nothing is saved until you tap Save.
   - Ask: a question ("what did I overspend on last month?", "list the repeated EMIs") is answered from your data,
     in the popup, with follow-ups. Esc closes the popup.
   Sent to Google: for Add, only the typed text, today's date and the names of accounts, categories and friends.
   For Ask, also the last 12 months of transactions, bills, loans, balances, budgets, goals, holdings and
   friends' balances. The Profile sheet, the PIN and settings are never sent. */
const QuickAdd = {
  chat: [], // { me: text } | { bot: text } | { entry, state: 'new'|'saved'|'dropped' } | { err: text }; kept until reload or New chat
  busy: false,
  on() { return !!Store.pref('geminiKey', ''); },
  isQuestion(q) { return /\?\s*$/.test(q) || /^(hi|hello|hey|thanks|thank you|what|which|who|whom|when|where|why|how|list|show|tell|give|find|compare|summari[sz]e|explain|analy[sz]e|total|sum|count|is|are|am|was|were|did|do|does|can|could|should|will|would|have|has|any|top|biggest|largest|highest|lowest|average|suggest|advise|help)\b/i.test(q.trim()); },
  /** last question/answer pairs, for follow-ups */
  hist() { const out = []; for (let i = 1; i < this.chat.length; i++) if (this.chat[i].bot && this.chat[i - 1].me) out.push({ q: this.chat[i - 1].me, a: this.chat[i].bot }); return out.slice(-6); },
  open() {
    closeMenu();
    UI.modal(`<div class="chat-h"><h3>${icon('spark')}AI assistant</h3><button type="button" class="btn sm ghost" id="qa-new">New chat</button><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <div id="qa-log" class="chat-log" aria-live="polite"></div>
      <form id="qaf" class="chat-in"><textarea name="q" rows="1" placeholder="Ask about your money, or type an expense to add…" aria-label="Message"></textarea>
        <button class="chat-send" aria-label="Send">${icon('send')}</button></form>`, d => {
      d.classList.add('chat'); d.addEventListener('close', () => d.classList.remove('chat'), { once: true });
      const f = $('#qaf', d), grow = () => { f.q.style.height = 'auto'; f.q.style.height = Math.min(f.q.scrollHeight, 120) + 'px'; };
      f.q.oninput = grow; setTimeout(() => f.q.focus(), 50);
      f.q.onkeydown = e => { if (e.key === 'Enter' && !e.shiftKey) { e.preventDefault(); f.requestSubmit(); } };
      f.onsubmit = e => { e.preventDefault(); const q = f.q.value.trim(); if (!q || this.busy) return; f.q.value = ''; grow(); this.send(q); };
      $('#qa-new', d).onclick = () => { if (this.busy) return; this.chat = []; this.draw(); f.q.focus(); };
      this.draw();
    });
  },
  async send(q) {
    this.chat.push({ me: q }); this.busy = true; this.draw();
    try {
      // a question (or a follow-up without any amount in it) goes straight to Ask; anything else is tried as an entry first
      const direct = this.isQuestion(q) || (this.hist().length && !/\d/.test(q)), r = direct ? null : await this.ask(q);
      if (r && r.action !== 'question') this.chat.push({ entry: this.norm(r), state: 'new' });
      else this.chat.push({ bot: await this.answer(q) });
    } catch (err) { this.chat.push({ err: 'Could not do that: ' + err.message }); }
    this.busy = false; this.draw();
  },
  draw() {
    const log = $('#qa-log'); if (!log) return;
    const tips = ['What spending was unwanted last month?', 'List the repeated EMIs', 'List spends over 20k this month', 'Petrol 500 from ICICI'];
    log.innerHTML = (this.chat.length ? '' : `<div class="msg bot">Hi! Ask me anything about your money, or tell me what you spent and I'll fill it in for you.<div class="chips chat-tips">${tips.map(t => `<button type="button" class="chip" data-tip="${esc(t)}">${esc(t)}</button>`).join('')}</div></div>`)
      + this.chat.map((m, i) => m.me ? `<div class="msg me">${esc(m.me)}</div>`
        : m.bot ? `<div class="msg bot">${this.fmt(m.bot)}</div>`
        : m.err ? `<div class="msg bot bad">${esc(m.err)}</div>` : this.card(m, i)).join('')
      + (this.busy ? '<div class="msg bot typing" aria-label="Thinking"><i></i><i></i><i></i></div>' : '');
    $$('[data-tip]', log).forEach(b => b.onclick = () => !this.busy && this.send(b.dataset.tip));
    $$('[data-save]', log).forEach(b => b.onclick = () => this.save(+b.dataset.save));
    $$('[data-edit]', log).forEach(b => b.onclick = () => { const m = this.chat[+b.dataset.edit]; m.state = 'dropped'; m.note = 'Opened in the form'; UI.close(); this.fill(m.entry); });
    $$('[data-drop]', log).forEach(b => b.onclick = () => { const m = this.chat[+b.dataset.drop]; m.state = 'dropped'; m.note = 'Not saved'; this.draw(); });
    log.scrollTop = log.scrollHeight;
  },
  /** tidy the AI's entry: real account / person / category names, a valid date */
  norm(o) {
    const accs = ['Cash', ...Store.data.Banks.map(b => b.name)], acc = n => accs.find(a => a.toLowerCase() === String(n || '').toLowerCase()) || '';
    const e = { action: ['income', 'transfer', 'friend'].includes(o.action) ? o.action : 'expense', amount: Math.abs(+o.amount) || 0,
      date: /^\d{4}-\d{2}-\d{2}$/.test(o.date || '') ? o.date : today(), description: o.description || '', account: acc(o.account), toAccount: acc(o.toAccount) };
    if (e.action === 'friend') { if (!o.person) e.action = 'expense'; else {
      e.person = People.names().find(n => n.toLowerCase() === o.person.toLowerCase()) || o.person; e.kind = DEBT_KINDS[o.kind] ? o.kind : 'paid'; } }
    const cats = e.action === 'income' ? INCOME_CATEGORIES : allCats();
    e.category = cats.includes(o.category) ? o.category : categorize(e.description, e.action === 'income' ? 'income' : 'expense');
    if ((e.action === 'expense' || e.action === 'income') && !e.account) e.account = Store.get('lastAccount', '') || 'Cash';
    return e;
  },
  /** what is still needed before the card can be saved directly */
  missing(e) {
    if (!(e.amount > 0)) return 'the amount';
    if (e.action === 'transfer') return !e.account || !e.toAccount || e.account === e.toAccount ? 'the two accounts' : '';
    if (e.action === 'friend' && !['paid', 'gift'].includes(e.kind) && !e.account) return 'the account';
    return '';
  },
  card(m, i) {
    const e = m.entry, row = (k, v) => v ? `<div><span>${k}</span><b>${esc(String(v))}</b></div>` : '';
    const title = e.action === 'friend' ? DEBT_KINDS[e.kind].txt(e.person) : e.action === 'transfer' ? 'Transfer' : e.action === 'income' ? 'Income' : 'Expense';
    const need = this.missing(e), noAcc = e.action === 'friend' && ['paid', 'gift'].includes(e.kind);
    const acts = m.state === 'saved' ? `<div class="small pos">${icon('check')}Saved</div>`
      : m.state === 'dropped' ? `<div class="small muted">${esc(m.note || 'Not saved')}</div>`
      : `${need ? `<div class="small warn">Add ${need} in the form.</div>` : ''}<div class="card-acts">${need ? '' : `<button type="button" class="btn sm primary" data-save="${i}">${icon('check')}Save</button>`}<button type="button" class="btn sm" data-edit="${i}">${icon('edit')}Edit</button><button type="button" class="btn sm ghost" data-drop="${i}">Cancel</button></div>`;
    return `<div class="msg bot"><div class="entry-card"><div class="ec-h">${esc(title)}<b>${money(e.amount)}</b></div>
      ${row('What for', e.description)}${row('Date', fmtDay(e.date))}${row('Category', e.action === 'transfer' || (e.action === 'friend' && !noAcc) ? '' : e.category)}
      ${e.action === 'transfer' ? row('From', e.account) + row('To', e.toAccount) : noAcc ? '' : row('Account', e.account)}
      ${acts}</div></div>`;
  },
  /** save straight from the chat card, the same way the forms do */
  save(i) {
    const m = this.chat[i], e = m.entry; if (m.state !== 'new' || this.missing(e)) return;
    if (e.action === 'friend') People.add({ kind: e.kind, person: e.person, amount: e.amount, date: e.date, description: e.description, category: e.category, account: e.account });
    else if (e.action === 'transfer') moveMoney(e.account, e.toAccount, e.amount, e.date, e.description);
    else {
      const b = Store.data.Banks.find(x => x.name === e.account);
      const rec = { id: uid(), date: e.date, description: e.description || e.category, category: e.category, amount: r2(e.amount), type: e.action, account: e.account,
        method: b?.type === 'Credit Card' ? 'Credit Card' : e.account === 'Cash' ? 'Cash' : 'UPI', notes: '', source: 'manual-bal' };
      applyBalance(rec, 1); Store.data.Transactions.push(rec); Store.set('lastAccount', rec.account);
    }
    m.state = 'saved'; Store.commit(); render(); this.draw();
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
FIXED BILLS (auto-added on "day" of each month they fall in; repeat blank = monthly; endMonth = expiry):
${pick(Store.data.Bills, ['name', 'amount', 'day', 'repeat', 'category', 'account', 'loan', 'payTo', 'startMonth', 'endMonth', 'active', 'notes'])}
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
    for (const h of this.hist()) contents.push({ role: 'user', parts: [{ text: h.q }] }, { role: 'model', parts: [{ text: h.a }] });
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
    o = this.norm(o);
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
  a.insertAdjacentHTML('afterend', `<button type="button" class="qa-btn" id="qa-btn" aria-label="AI assistant" title="AI assistant">${icon('spark')}</button>`);
  a.parentElement.classList.add('qa-row'); $('#qa-btn').onclick = () => QuickAdd.open();
};
