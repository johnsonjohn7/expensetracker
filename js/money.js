/* Money movement between your own accounts: Transfer, Salary day (monthly split), goals linked to an account. */
const goalSaved = g => { const b = g.account && Store.data.Banks.find(x => x.name === g.account); return b ? b.balance : g.saved; };
const r2 = v => Math.round(v * 100) / 100;

function salaryPlan() {
  // everything comes from the Settings sheet (salary.* rows); nothing personal is kept in the code
  const first = Store.data.Banks[0]?.name || '';
  return Store.group('salary', { account: first, toAcc: first, toAmt: 0, restAcc: first, extraAmt: 0, extraAcc: first, extraLabel: 'Extra income',
    extraCategory: 'Other Income', extraPurpose: '', forNextMonth: false, last: 0, refill: 0, refillNote: '', salaryDay: 0 });
}

/** Move money between two of your accounts. Recorded as a pair of "Transfers" rows, which are never counted as spending or income. */
function moveMoney(fromName, toName, amt, date, note = '') {
  const now = new Date().toISOString();
  const adj = (name, delta) => { const b = Store.data.Banks.find(x => x.name === name); if (!b) return;
    b.balance = r2(b.balance + (isLiab(b) ? -delta : delta)); b.updated = now; };
  adj(fromName, -amt); adj(toName, amt);
  const base = { date, category: 'Transfers', amount: r2(amt), method: 'Net Banking', notes: note, source: 'transfer' };
  Store.data.Transactions.push({ id: uid(), ...base, description: `Transfer to ${toName}`, type: 'expense', account: fromName },
                               { id: uid(), ...base, description: `Transfer from ${fromName}`, type: 'income', account: toName });
}
function addIncome(desc, cat, amt, acc, date, notes) {
  const b = Store.data.Banks.find(x => x.name === acc); if (b) { b.balance = r2(b.balance + amt); b.updated = new Date().toISOString(); }
  Store.data.Transactions.push({ id: uid(), date, description: desc, category: cat, amount: r2(amt), type: 'income', account: acc, method: 'Net Banking', notes, source: 'salary-day' });
}
const accOpts = sel => Store.data.Banks.map(b => `<option ${b.name === sel ? 'selected' : ''}>${esc(b.name)}</option>`).join('');
function lowWarn(name) { const b = Store.data.Banks.find(x => x.name === name); if (!b || isLiab(b)) return '';
  return b.balance < 0 ? `${b.name} is now negative (${money(b.balance)})` : b.minBal && b.balance < b.minBal ? `${b.name} is below its ${money(b.minBal)} minimum` : ''; }

function transferForm(pre = {}) {
  if (Store.data.Banks.length < 2) return UI.toast('Add at least two accounts first');
  const def = salaryPlan();
  UI.modal(`<form id="tf"><div class="modal-h"><h3>Transfer between accounts</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <p class="small muted">Moves money between your own accounts and updates both balances. Not counted as spending or income.</p>
    <div class="row"><label>From<select name="from">${accOpts(pre.from || def.restAcc)}</select></label><label>To<select name="to">${accOpts(pre.to || def.toAcc)}</select></label></div>
    <div class="row"><label>Amount<input name="amount" class="big-amt" type="number" inputmode="decimal" step="0.01" min="0" required value="${pre.amount || ''}"></label><label>Date<input name="date" type="date" required value="${pre.date || today()}"></label></div>
    <label>Note (optional)<input name="note" value="${esc(pre.note || '')}" placeholder="e.g. savings sweep"></label>
    <button class="btn primary block">${icon('check')}Transfer</button></form>`, d => {
    const f = $('#tf', d); setTimeout(() => f.amount.focus(), 50);
    f.onsubmit = e => { e.preventDefault(); const amt = parseFloat(f.amount.value);
      if (!(amt > 0)) return UI.toast('Enter an amount'); if (f.from.value === f.to.value) return UI.toast('Pick two different accounts');
      moveMoney(f.from.value, f.to.value, amt, f.date.value, f.note.value);
      Store.commit(); UI.close(); render();
      const w = lowWarn(f.from.value); UI.toast(w ? '⚠ ' + w : `Moved ${money(amt)} to ${f.to.value} ✓`); };
  });
}

/* Salary day "Covers from / to": pre-filled from the salary date up to the day before the next expected pay date. */
function salaryCover(f) {
  if (!f.pStart) return () => null;
  let auto = {};
  const guess = () => { const date = f.date.value || today(), mk = monthKey(date), nx = [Cycle.payDate(mk), Cycle.payDate(addMonths(mk, 1)), Cycle.payDate(addMonths(mk, 2))].find(x => dayDiff(x, date) > 15);
    return { start: date, end: addDays(nx, -1) }; };
  const fill = () => { const g = guess(); if (!f.pStart.value || f.pStart.value === auto.start) f.pStart.value = g.start; if (!f.pEnd.value || f.pEnd.value === auto.end) f.pEnd.value = g.end; auto = g; show(); };
  const show = () => { const s = f.pStart.value, e = f.pEnd.value; $('#sf-cyc', f).textContent = s && e ? `Counts as ${fmtMonth(monthKey(addDays(s, 15)))}: ${dayDiff(e, s) + 1} days. Next salary expected ${addDays(e, 1)}.` : ''; };
  f.date.addEventListener('input', fill); f.pStart.addEventListener('input', show); f.pEnd.addEventListener('input', show); fill();
  return () => { const s = f.pStart.value, e = f.pEnd.value; if (!s || !e || e < s) return null;
    return { start: s, end: e, key: monthKey(addDays(s, 15)), edited: s !== f.date.value || e !== auto.end }; };
}

function salaryForm() {
  const p = salaryPlan(), mk = monthKey(today());
  UI.modal(`<form id="sf"><div class="modal-h"><h3>Salary day</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
    <div class="row"><label>Salary received<input name="salary" class="big-amt" type="number" inputmode="decimal" required value="${p.last || ''}"></label><label>Date<input name="date" type="date" required value="${today()}"></label></div>
    ${Cycle.on() ? `<div class="row"><label>Covers from<input name="pStart" type="date"></label><label>Covers to<input name="pEnd" type="date"></label></div><div id="sf-cyc" class="small muted" style="margin:-4px 0 10px"></div>` : ''}
    <label>Salary comes into<select name="account">${accOpts(p.account)}</select></label>
    <div class="row"><label>Send to<select name="toAcc">${accOpts(p.toAcc)}</select></label><label>Amount<input name="toAmt" type="number" inputmode="decimal" value="${p.toAmt}"></label></div>
    ${p.refill > 0 ? `<label class="row" style="flex-wrap:nowrap"><input type="checkbox" name="refill" checked style="flex:0 0 auto"><span>One-time refill: <b>+${money(p.refill)}</b> to ${esc(p.toAcc)}${p.refillNote ? ` <span class="muted">(${esc(p.refillNote)})</span>` : ''}</span></label>` : ''}
    <label>Send the rest to<select name="restAcc">${accOpts(p.restAcc)}</select></label>
    <div class="panel" style="margin:6px 0 10px;padding:12px">
      <label class="row" style="flex-wrap:nowrap;margin:0"><input type="checkbox" name="extra" checked style="flex:0 0 auto"><span>${esc(p.extraLabel)} received</span></label>
      <div class="row" id="m-row"><label>Amount<input name="extraAmt" type="number" inputmode="decimal" value="${p.extraAmt}"></label><label>Into<select name="extraAcc">${accOpts(p.extraAcc)}</select></label></div>
      <label class="row hidden" id="cover-row" style="flex-wrap:nowrap;margin:0"><input type="checkbox" name="cover" checked style="flex:0 0 auto"><span id="cover-txt"></span></label>
    </div>
    <div id="sf-sum" class="small mono"></div>
    <label class="row" style="flex-wrap:nowrap"><input type="checkbox" name="save" checked style="flex:0 0 auto"><span>Remember these amounts and accounts as my monthly plan</span></label>
    <button class="btn primary block">${icon('check')}Record salary &amp; split</button></form>`, d => {
    const f = $('#sf', d), cyc = salaryCover(f);
    const calc = () => {
      const sal = +f.salary.value || 0, m = f.extra.checked, mAmt = +f.extraAmt.value || 0, cover = !m && f.cover.checked;
      const refill = f.elements.refill?.checked ? p.refill : 0;
      const extra = cover ? mAmt : 0, toAmt = (+f.toAmt.value || 0) + extra + refill, rest = sal - toAmt;
      $('#m-row', f).classList.toggle('hidden', !m); $('#cover-row', f).classList.toggle('hidden', m);
      $('#cover-txt', f).textContent = `Cover the missing ${money(mAmt)} from my salary (send it to ${f.toAcc.value} too)`;
      $('#sf-sum', f).innerHTML = `+ ${money(sal)} into ${esc(f.account.value)}<br>→ ${money(toAmt)} to ${esc(f.toAcc.value)}${extra ? ` (incl. ${esc(p.extraLabel)})` : ''}${refill ? ` (incl. ${money(refill)} refill)` : ''}<br>→ ${money(Math.max(0, rest))} to ${esc(f.restAcc.value)}`
        + (m ? `<br>+ ${money(mAmt)} ${esc(p.extraLabel)} into ${esc(f.extraAcc.value)}` : `<br><span class="warn">⚠ ${cover ? `Covering ${esc(p.extraLabel)} leaves ${money(Math.max(0, rest))} for spending this month` : `${esc(f.toAcc.value)} will be ${money(mAmt)} short${p.extraPurpose ? ' for the ' + esc(p.extraPurpose) : ''}`}</span>`)
        + (rest < 0 ? '<br><span class="bad">Salary is less than the amounts to send</span>' : '');
      return { sal, m, mAmt, toAmt, rest, refill };
    };
    $$('input,select', f).forEach(el => el.addEventListener('input', calc)); calc();
    f.onsubmit = e => {
      e.preventDefault(); const c = calc(), date = f.date.value;
      if (!(c.sal > 0)) return UI.toast('Enter the salary amount');
      if (c.rest < 0) return UI.toast('Salary is less than the amounts to send');
      const cov = cyc(), forM = cov ? cov.key : incomeMonth({ category: 'Salary', date });
      if (salaryFor(forM) && !confirm(`A salary is already recorded for ${fmtMonth(forM)}. Record another one?`)) return;
      addIncome(`Salary (${fmtMonth(forM)})`, 'Salary', c.sal, f.account.value, date, 'Recorded with Salary day');
      if (cov?.edited) Object.assign(Store.data.Transactions[Store.data.Transactions.length - 1], { periodStart: cov.start, periodEnd: cov.end });
      if (c.m && c.mAmt > 0) addIncome(p.extraLabel, p.extraCategory || 'Other Income', c.mAmt, f.extraAcc.value, date, p.extraPurpose ? 'Towards ' + p.extraPurpose : 'Monthly extra income');
      if (c.toAmt > 0) moveMoney(f.account.value, f.toAcc.value, c.toAmt, date, c.m ? 'Monthly split' : `Monthly split (incl. ${p.extraLabel})`);
      if (c.rest > 0) moveMoney(f.account.value, f.restAcc.value, c.rest, date, 'Monthly split - rest of salary');
      const keepRefill = c.refill ? { refill: 0, refillNote: '' } : { refill: p.refill, refillNote: p.refillNote };
      Store.setGroup('salary', f.save.checked ? { account: f.account.value, toAcc: f.toAcc.value, toAmt: +f.toAmt.value || 0, restAcc: f.restAcc.value, extraAmt: c.mAmt, extraAcc: f.extraAcc.value, last: c.sal, ...keepRefill } : { ...keepRefill });
      Store.commit(); UI.close(); render();
      UI.toast(c.m ? 'Salary recorded and split ✓' : `Salary recorded. ${p.extraLabel} marked as not received`);
    };
  });
}

/* advice: salary-day, refill and missing extra-income reminders */
(() => {
  const base = Analytics.advice.bind(Analytics);
  Analytics.advice = function () {
    const out = base(), p = salaryPlan(), mk = periodKey(today()), tx = Store.data.Transactions.filter(t => !txOff(t) && periodKey(t.date) === mk);
    if (Cycle.on()) { // pay cycles: this cycle started on its expected pay date, so its salary should be in
      const r = Cycle.range(mk);
      if (!salaryFor(mk)) out.unshift({ title: `Salary day: record the ${fmtMonth(mk)} salary`, text: `Expected in ${p.account} on ${r.start} (the ${p.salaryDay}th, moved earlier for weekends and holidays in the Lists sheet). Banks → Salary day sends ${money(p.toAmt + (p.refill || 0))} to ${p.toAcc} and the rest to ${p.restAcc}.`, save: 0 });
      if (p.refill > 0) out.unshift({ title: `Next salary: refill ${p.toAcc} with ${money(p.refill)}`, text: `${p.refillNote || 'Money used from this account'}. Salary day will add it to the ${p.toAcc} transfer automatically.`, save: 0 });
      if (p.extraAmt && salaryFor(mk) && !tx.some(t => t.description === p.extraLabel && t.type === 'income'))
        out.unshift({ title: `${p.extraLabel}: ${money(p.extraAmt)} not recorded this month`, text: `${p.extraAcc} needs it${p.extraPurpose ? ' for the ' + p.extraPurpose : ''}. If it isn't coming, cover it with Banks → Transfer or from your savings.`, save: 0 });
      return out;
    }
    // salary for a month arrives from the salaryDay of the month before, or at the latest on the 1st of that month
    const early = p.forNextMonth === true, day = new Date().getDate();
    const want = early && day >= p.salaryDay ? addMonths(mk, 1) : mk, label = typeof fmtMonth === 'function' ? fmtMonth(want) : want;
    if (p.salaryDay && (day >= p.salaryDay || early) && !salaryFor(want))
      out.unshift({ title: `Salary day: record the ${label} salary`, text: `${early ? `Salary for ${label} comes into ${p.account} from the ${p.salaryDay}th of the month before, or by the 1st at the latest` : `Salary is expected by the ${p.salaryDay}th in ${p.account}`}. Banks → Salary day sends ${money(p.toAmt + (p.refill || 0))} to ${p.toAcc} and the rest to ${p.restAcc}. Pay the credit card in full from it before its due date.`, save: 0 });
    if (p.refill > 0) out.unshift({ title: `Next salary: refill ${p.toAcc} with ${money(p.refill)}`, text: `${p.refillNote || 'Money used from this account'}. Salary day will add it to the ${p.toAcc} transfer automatically.`, save: 0 });
    if (p.extraAmt && salaryFor(mk) && !tx.some(t => t.description === p.extraLabel && t.type === 'income'))
      out.unshift({ title: `${p.extraLabel}: ${money(p.extraAmt)} not recorded this month`, text: `${p.extraAcc} needs it${p.extraPurpose ? ' for the ' + p.extraPurpose : ''}. If it isn't coming, cover it with Banks → Transfer or from your savings.`, save: 0 });
    return out;
  };
})();
