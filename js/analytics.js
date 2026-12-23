/* In-browser analytics: forecasting (Holt smoothing + weighted average), anomalies,
   recurring payments, 50/30/20 split and rule-based advice. No API needed. */
const CATEGORIES = ['Food & Dining', 'Groceries', 'Transport', 'Fuel', 'Shopping', 'Bills & Utilities', 'Rent', 'Health',
  'Entertainment', 'Subscriptions', 'Travel', 'Education', 'EMI & Loans', 'Insurance', 'Personal Care', 'Gifts & Donations',
  'Cash Withdrawal', 'Investments', 'Transfers', 'Other'];
const INCOME_CATEGORIES = ['Salary', 'Business', 'Interest', 'Refund', 'Transfers', 'Other Income'];
const NON_SPEND = new Set(['Investments', 'Transfers']);
const NEEDS = new Set(['Groceries', 'Transport', 'Fuel', 'Bills & Utilities', 'Rent', 'Health', 'Education', 'EMI & Loans', 'Insurance']);

const pad = n => String(n).padStart(2, '0');
const isoDate = d => `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
const today = () => isoDate(new Date());
const monthKey = d => d.slice(0, 7);
const addMonths = (mk, n) => { const [y, m] = mk.split('-').map(Number); const d = new Date(y, m - 1 + n, 1); return `${d.getFullYear()}-${pad(d.getMonth() + 1)}`; };
const daysIn = mk => { const [y, m] = mk.split('-').map(Number); return new Date(y, m, 0).getDate(); };
const sum = a => a.reduce((s, x) => s + x, 0);
const mean = a => a.length ? sum(a) / a.length : 0;
const std = a => { const m = mean(a); return Math.sqrt(mean(a.map(x => (x - m) ** 2))); };

const Analytics = {
  tx() { return Store.data.Transactions; },
  isSpend(t) { return t.type === 'expense' && !NON_SPEND.has(t.category); },
  curMonth() { return monthKey(today()); },

  monthStats(mk) {
    const r = { spend: 0, income: 0, invest: 0, count: 0, byCat: {} };
    for (const t of this.tx()) {
      if (monthKey(t.date) !== mk) continue;
      if (this.isSpend(t)) { r.spend += t.amount; r.count++; r.byCat[t.category] = (r.byCat[t.category] || 0) + t.amount; }
      else if (t.type === 'income' && t.category !== 'Transfers') r.income += t.amount;
      else if (t.category === 'Investments') r.invest += t.amount;
    }
    return r;
  },
  months(n = 12) { // last n months, oldest first, including current
    const cur = this.curMonth();
    return Array.from({ length: n }, (_, i) => addMonths(cur, i - n + 1)).map(m => ({ month: m, ...this.monthStats(m) }));
  },
  firstMonth() { const d = this.tx().map(t => t.date).sort()[0]; return d ? monthKey(d) : this.curMonth(); },
  completeMonths(n = 12) { // finished months that have data
    const first = this.firstMonth();
    return this.months(n + 1).slice(0, -1).filter(m => m.month >= first);
  },

  /** Next-month spend forecast: blend of Holt linear smoothing and 3-month weighted average. */
  forecastNext() {
    const hist = this.completeMonths(12).map(m => m.spend);
    if (!hist.length) {
      const p = this.monthEndProjection();
      return { value: p.projected, low: p.projected * 0.85, high: p.projected * 1.15, basis: 'current month only', n: 0 };
    }
    if (hist.length === 1) return { value: hist[0], low: hist[0] * 0.85, high: hist[0] * 1.15, basis: '1 month of history', n: 1 };
    const a = 0.5, b = 0.3; let L = hist[0], T = hist[1] - hist[0]; const res = [];
    for (let i = 1; i < hist.length; i++) {
      const pred = L + T; res.push(hist[i] - pred);
      const nL = a * hist[i] + (1 - a) * (L + T); T = b * (nL - L) + (1 - b) * T; L = nL;
    }
    const holt = Math.max(0, L + T);
    const w = [3, 2, 1], last = hist.slice(-3).reverse();
    const wma = sum(last.map((v, i) => v * w[i])) / sum(w.slice(0, last.length));
    const value = 0.5 * holt + 0.5 * wma, band = 1.28 * (std(res) || value * 0.1);
    return { value, low: Math.max(0, value - band), high: value + band, basis: `${hist.length} months of history`, n: hist.length };
  },
  categoryForecast() {
    const ms = this.completeMonths(3), cur = this.monthStats(this.curMonth()), w = [1, 2, 3].slice(-ms.length);
    const cats = new Set([...ms.flatMap(m => Object.keys(m.byCat)), ...Object.keys(cur.byCat)]);
    return [...cats].map(c => {
      const vals = ms.map(m => m.byCat[c] || 0);
      const avg = ms.length ? sum(vals.map((v, i) => v * w[i])) / sum(w) : (cur.byCat[c] || 0);
      return { category: c, avg3: mean(vals), forecast: avg, current: cur.byCat[c] || 0 };
    }).sort((x, y) => y.forecast - x.forecast);
  },
  monthEndProjection() {
    const mk = this.curMonth(), day = new Date().getDate(), dim = daysIn(mk);
    const spent = this.monthStats(mk).spend;
    const hist = this.completeMonths(3);
    const histDaily = hist.length ? mean(hist.map(m => m.spend / daysIn(m.month))) : spent / day;
    const wgt = day / dim, rate = wgt * (spent / day) + (1 - wgt) * histDaily;
    return { spent, projected: spent + rate * (dim - day), day, dim, dailyRate: spent / day };
  },
  dailyCumulative(mk) {
    const days = daysIn(mk), arr = new Array(days).fill(0);
    for (const t of this.tx()) if (monthKey(t.date) === mk && this.isSpend(t)) arr[Number(t.date.slice(8, 10)) - 1] += t.amount;
    let c = 0; return arr.map(v => (c += v));
  },
  anomalies() {
    const since = isoDate(new Date(Date.now() - 60 * 864e5)), byCat = {};
    for (const t of this.tx()) if (this.isSpend(t)) (byCat[t.category] ||= []).push(t.amount);
    return this.tx().filter(t => {
      if (!this.isSpend(t) || t.date < since) return false;
      const a = byCat[t.category]; if (a.length < 5) return false;
      const m = mean(a), s = std(a);
      return t.amount > m + 2.5 * s && t.amount > 2 * m;
    }).sort((a, b) => b.amount - a.amount).slice(0, 8);
  },
  merchant(desc) {
    const stop = new Set(['upi', 'imps', 'neft', 'rtgs', 'pos', 'ach', 'nach', 'txn', 'ref', 'payment', 'paid', 'transfer', 'from', 'via', 'the', 'ltd', 'pvt', 'private', 'limited', 'india', 'bank', 'ybl', 'okaxis', 'okicici', 'oksbi', 'okhdfcbank', 'debit', 'credit', 'card', 'purchase', 'mmt', 'inb', 'ecom', 'online', 'and']);
    return (desc || '').toLowerCase().replace(/[^a-z]+/g, ' ').split(' ').filter(w => w.length > 2 && !stop.has(w)).slice(0, 2).join(' ');
  },
  recurring() {
    const g = {};
    for (const t of this.tx()) { if (t.type !== 'expense') continue; const k = this.merchant(t.description); if (k) (g[k] ||= []).push(t); }
    return Object.entries(g).map(([k, ts]) => {
      const months = new Set(ts.map(t => monthKey(t.date))), amts = ts.map(t => t.amount), m = mean(amts);
      return { name: k, months: months.size, avg: m, cv: m ? std(amts) / m : 1, last: ts.map(t => t.date).sort().pop(), category: ts[0].category };
    }).filter(r => r.months >= 3 && r.cv < 0.25)
      .filter(r => r.last >= isoDate(new Date(Date.now() - 45 * 864e5)))
      .sort((a, b) => b.avg - a.avg);
  },
  needsWants(mk) {
    const s = this.monthStats(mk); let needs = 0, wants = 0;
    for (const [c, v] of Object.entries(s.byCat)) NEEDS.has(c) ? (needs += v) : (wants += v);
    return { needs, wants, savings: Math.max(0, s.income - s.spend), income: s.income };
  },
  weekendRatio() {
    const since = isoDate(new Date(Date.now() - 90 * 864e5)); let we = 0, wd = 0;
    for (const t of this.tx()) if (this.isSpend(t) && t.date >= since) { const d = new Date(t.date + 'T00:00').getDay(); (d === 0 || d === 6) ? (we += t.amount) : (wd += t.amount); }
    return wd ? (we / 2) / (wd / 5) : 0; // avg per weekend-day vs weekday
  },
  noSpendStreak() {
    const days = new Set(this.tx().filter(t => this.isSpend(t)).map(t => t.date)); let n = 0; const d = new Date();
    while (n < 365 && !days.has(isoDate(d))) { n++; d.setDate(d.getDate() - 1); }
    return this.tx().length ? n : 0;
  },
  isCard(b) { return b.type === 'Credit Card'; },
  nextDate(day) { // next occurrence of a day-of-month; 30/31 fall back to the month's last day (e.g. 28 Feb)
    if (!day) return null; const d = new Date(), on = (y, m) => new Date(y, m, Math.min(day, new Date(y, m + 1, 0).getDate()));
    let t = on(d.getFullYear(), d.getMonth()); if (t < new Date(d.toDateString())) t = on(d.getFullYear(), d.getMonth() + 1); return isoDate(t); },
  cards() {
    const mk = this.curMonth();
    return Store.data.Banks.filter(this.isCard).map(b => {
      const due = this.nextDate(b.dueDay), days = due ? Math.round((new Date(due + 'T00:00') - new Date(today() + 'T00:00')) / 864e5) : null;
      const spent = sum(this.tx().filter(t => t.account === b.name && this.isSpend(t) && monthKey(t.date) === mk).map(t => t.amount));
      return { ...b, owed: Math.abs(b.balance), util: b.limit ? Math.abs(b.balance) / b.limit : 0, due, days, spent };
    });
  },
  byAccount(mk) {
    const r = {}; for (const t of this.tx()) if (this.isSpend(t) && monthKey(t.date) === mk) r[t.account || 'Unknown'] = (r[t.account || 'Unknown'] || 0) + t.amount;
    return Object.entries(r).sort((a, b) => b[1] - a[1]);
  },
  /** Emergency fund = the chosen account's balance (Settings), else all cash. */
  emergencyCash() { // accounts labelled Emergency, else the Settings choice, else all cash
    const tagged = Store.data.Banks.filter(b => b.purpose === 'Emergency'); if (tagged.length) return sum(tagged.map(b => b.balance));
    const n = Store.get('emergencyAcc', ''), b = n && Store.data.Banks.find(x => x.name === n); return b ? b.balance : this.netWorth().assets; },
  /** Loan EMI accounts: money needed before the next EMI debit (EMI + minimum balance). */
  emiChecks() {
    return Store.data.Banks.filter(b => b.purpose === 'Loan EMI' && b.emiAmt && b.dueDay).map(b => {
      const due = this.nextDate(b.dueDay), days = Math.round((new Date(due + 'T00:00') - new Date(today() + 'T00:00')) / 864e5);
      const need = b.emiAmt;
      return { ...b, due, days, need, short: Math.max(0, need - b.balance) };
    });
  },
  netWorth() {
    let assets = 0, debt = 0;
    for (const b of Store.data.Banks) ['Credit Card', 'Loan'].includes(b.type) ? (debt += Math.abs(b.balance)) : (assets += b.balance);
    const invest = typeof Invest !== 'undefined' ? Invest.totals().value : 0;
    return { assets, debt, invest, net: assets + invest - debt };
  },
  avgMonthlySpend() { // with under 2 full months of history, don't trust a sparse month: use the larger of it and this month so far
    const c = this.completeMonths(6), cur = this.monthStats(this.curMonth()).spend;
    return c.length >= 2 ? mean(c.map(m => m.spend)) : Math.max(c[0]?.spend || 0, cur);
  },

  /** Rule-based, personalised advice. Each item: {title, text, save (monthly est.)} */
  advice() {
    const out = [], M = money, mk = this.curMonth(), proj = this.monthEndProjection(), cf = this.categoryForecast();
    const ratio = proj.day / proj.dim, cur = this.monthStats(mk), avgSpend = this.avgMonthlySpend();
    if (!this.tx().length) return [{ title: 'Start tracking', text: 'Add a few expenses or import a bank statement to unlock personalised insights.', save: 0 }];

    for (const b of Store.data.Budgets) {
      const spent = cur.byCat[b.category] || 0, projected = ratio > 0.1 ? spent / ratio : spent;
      if (b.limit > 0 && projected > b.limit) out.push({ title: `${b.category} is heading over budget`, text: `Spent ${M(spent)} of ${M(b.limit)}; at this pace you'll reach ${M(projected)}. Cap it at ${M(Math.max(0, (b.limit - spent) / Math.max(1, proj.dim - proj.day)))}/day for the rest of the month.`, save: projected - b.limit });
    }
    for (const c of cf.slice(0, 6)) {
      if (!['Subscriptions', 'Rent', 'EMI & Loans', 'Insurance', 'Bills & Utilities'].includes(c.category) && c.avg3 > 0 && c.current / Math.max(ratio, 0.2) > c.avg3 * 1.25 && ratio > 0.3)
        out.push({ title: `${c.category} up ${Math.round((c.current / ratio / c.avg3 - 1) * 100)}% vs your average`, text: `Projected ${M(c.current / ratio)} this month vs a 3-month average of ${M(c.avg3)}.`, save: c.current / ratio - c.avg3 });
    }
    const subs = this.recurring(), subTotal = sum(subs.map(s => s.avg));
    if (subs.length) out.push({ title: `${subs.length} recurring payments ≈ ${M(subTotal)}/month`, text: `Review: ${subs.slice(0, 5).map(s => s.name).join(', ')}. Cancelling unused ones or switching to annual plans typically saves 15-30%.`, save: subTotal * 0.2 });
    const food = cf.find(c => c.category === 'Food & Dining');
    if (food && food.forecast > avgSpend * 0.12) out.push({ title: 'Eating out is a big slice', text: `Food & Dining ≈ ${M(food.forecast)}/month (${Math.round(food.forecast / avgSpend * 100)}% of spend). Cooking 2 more meals a week could save about ${M(food.forecast * 0.3)}/month.`, save: food.forecast * 0.3 });
    const wr = this.weekendRatio();
    if (wr > 1.4) out.push({ title: `Weekend days cost ${wr.toFixed(1)}× weekdays`, text: 'Plan a weekend budget and try one no-spend weekend a month.', save: avgSpend * 0.05 });
    const cash = cf.find(c => c.category === 'Cash Withdrawal');
    if (cash && cash.forecast > avgSpend * 0.15) out.push({ title: 'Lots of untracked cash', text: `${M(cash.forecast)}/month leaves as cash. Log cash spends or pay digitally so they show up here.`, save: 0 });
    const inc = this.completeMonths(3).map(m => m.income), avgInc = mean(inc);
    if (avgInc > 0) {
      const rate = (avgInc - avgSpend) / avgInc;
      if (rate < 0.2) out.push({ title: `Savings rate is ${Math.round(rate * 100)}%`, text: `Aim for 20%+. Automate a transfer of ${M(avgInc * 0.2)} to savings on payday, before spending.`, save: Math.max(0, avgInc * 0.2 - (avgInc - avgSpend)) });
      const nw = this.needsWants(addMonths(mk, -1));
      if (nw.income && nw.wants > nw.income * 0.3) out.push({ title: 'Wants exceed 30% of income', text: `Last month: wants ${M(nw.wants)} (${Math.round(nw.wants / nw.income * 100)}%). The 50/30/20 rule suggests ≤ ${M(nw.income * 0.3)}.`, save: nw.wants - nw.income * 0.3 });
    }
    const nw = this.netWorth(), cover = avgSpend ? this.emergencyCash() / avgSpend : 0;
    if (Store.data.Banks.length && cover < 3) out.push({ title: `Emergency fund covers ${cover.toFixed(1)} months`, text: `Build to 3-6 months of expenses (${M(avgSpend * 3)}-${M(avgSpend * 6)}) in a separate savings account.`, save: 0 });
    if (cover > 9) out.push({ title: 'Idle cash could earn more', text: `Balances cover ${cover.toFixed(0)} months of spending. Consider moving the excess beyond 6 months into fixed deposits or diversified long-term investments.`, save: 0 });
    for (const c of this.cards()) {
      if (c.owed > 0 && c.days != null && c.days <= 7) out.push({ title: `${c.name}: pay ${M(c.owed)} by ${c.due}`, text: `Due in ${c.days} day(s). Pay the FULL amount, not the minimum. Card interest is typically 36-45% a year, plus late fees.`, save: c.owed * 0.035 });
      if (c.util > 0.3) out.push({ title: `${c.name} is ${Math.round(c.util * 100)}% of its limit`, text: `Keep usage under 30% of the limit (${M(c.limit * 0.3)}) to protect your credit score. Pay mid-cycle if needed.`, save: 0 });
    }
    for (const e of this.emiChecks()) if (e.short > 0 && e.days <= 7) out.unshift({ title: `Refill ${e.name}: ${M(e.short)} short for the EMI`, text: `${M(e.emiAmt)} EMI is debited on ${e.due} (in ${e.days} day(s)). Transfer ${M(e.short)} before then to avoid bounce charges.`, save: 0 });
    for (const b of Store.data.Banks) if (b.minBal && b.balance < b.minBal) out.push({ title: `${b.name} is below its minimum balance`, text: `Balance ${M(b.balance)} vs minimum ${M(b.minBal)}. Fine as a short-term fallback, but top up ${M(b.minBal - b.balance)} before month-end to avoid non-maintenance charges.`, save: 0 });
    const cardSpend = sum(this.cards().map(c => c.spent));
    if (cardSpend > cur.spend * 0.6 && cur.spend > 0) out.push({ title: `${Math.round(cardSpend / cur.spend * 100)}% of this month's spending is on credit cards`, text: 'Cards make spending feel painless. Check card totals weekly here, and set a card budget equal to what your bank can pay in full on the due date.', save: cardSpend * 0.05 });
    if (nw.debt > 0) out.push({ title: `Debt outstanding: ${M(nw.debt)}`, text: 'Pay credit cards in full every month and clear the highest-interest debt first (avalanche method).', save: 0 });
    for (const a of this.anomalies().slice(0, 2)) out.push({ title: `Unusual spend: ${M(a.amount)}`, text: `${a.description} on ${a.date} (${a.category}) is far above your usual for this category.`, save: 0 });
    if (!Store.data.Budgets.length) out.push({ title: 'Set monthly budgets', text: 'Open Budgets → "Suggest budgets" to auto-create limits 10% below your recent average.', save: avgSpend * 0.1 });
    return out.sort((a, b) => b.save - a.save);
  }
};

// Keyword categoriser (learned rules from your edits take priority)
const CAT_RULES = [
  ['Transfers', /credit ?card (bill|payment|pymt)|\bcc (bill|payment|pymt|payt)|card ?payment|payment received|payment - thank|thank you for (your )?payment|autopay|bbps.*card|\bcred\b|cred club/i],
  ['Salary', /salary|payroll|sal cr/i, 'income'],
  ['Interest', /interest|int\.? ?pd|int cr/i, 'income'],
  ['Refund', /refund|reversal|cashback/i, 'income'],
  ['Food & Dining', /swiggy|zomato|restaurant|cafe|coffee|starbucks|domino|pizza|mcdonald|kfc|burger|eatery|bakery|food|dine|uber ?eats|doordash|grubhub/i],
  ['Groceries', /bigbasket|blinkit|zepto|grofer|dmart|grocery|supermarket|reliance fresh|more retail|instamart|walmart|costco|tesco|kirana|jiomart/i],
  ['Fuel', /petrol|fuel|diesel|hpcl|bpcl|iocl|indian oil|shell|bharat petro/i],
  ['Transport', /uber|ola|rapido|metro|irctc|railway|bus|cab|taxi|parking|fastag|toll|lyft/i],
  ['Travel', /makemytrip|goibibo|airline|indigo|vistara|air india|flight|hotel|oyo|airbnb|booking\.com|cleartrip|yatra/i],
  ['Subscriptions', /netflix|spotify|prime|hotstar|youtube|apple\.com|icloud|google storage|disney|sonyliv|zee5|subscription|chatgpt|openai/i],
  ['Bills & Utilities', /electric|eb bill|bescom|tneb|tangedco|water|gas|broadband|airtel|jio|vodafone|vi |bsnl|recharge|dth|tata ?sky|bill ?pay|utility/i],
  ['Rent', /rent|landlord|nobroker|housing/i],
  ['Health', /pharma|medical|hospital|clinic|apollo|medplus|1mg|netmeds|doctor|diagnostic|lab|health/i],
  ['Shopping', /amazon|flipkart|myntra|ajio|meesho|nykaa|mall|store|shop|decathlon|ikea|croma|reliance digital/i],
  ['Entertainment', /movie|bookmyshow|pvr|inox|cinema|game|steam|playstation|concert|event/i],
  ['Education', /school|college|tuition|course|udemy|coursera|byju|fees|exam|books/i],
  ['EMI & Loans', /emi|loan|bajaj fin|home loan|repay/i],
  ['Insurance', /insurance|lic |policy|premium|hdfc life|icici pru|star health/i],
  ['Investments', /mutual fund|sip|zerodha|groww|upstox|kuvera|nps|ppf|fixed deposit|\bfd\b|stocks|demat|coin/i],
  ['Cash Withdrawal', /atm|cash wd|cash withdrawal|nwd|awb/i],
  ['Personal Care', /salon|spa|parlour|barber|grooming|gym|fitness|cult/i],
  ['Gifts & Donations', /donation|charity|temple|church|gift|ngo/i]
];
function categorize(desc, type) {
  const rules = Store.get('rules', {}), m = Analytics.merchant(desc);
  if (m && rules[m]) return rules[m];
  for (const [cat, re, t] of CAT_RULES) if (re.test(desc) && (!t || t === type)) return cat;
  return type === 'income' ? 'Other Income' : 'Other';
}
function learnCategory(desc, cat) {
  const m = Analytics.merchant(desc); if (!m) return;
  const rules = Store.get('rules', {}); if (rules[m] === cat) return;
  rules[m] = cat; Store.set('rules', rules);
}
