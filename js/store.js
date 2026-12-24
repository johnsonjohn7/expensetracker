/* Data model with a local cache, saved to data/expenses.xlsx through server.py. */
const SCHEMA = {
  Transactions: ['id', 'date', 'description', 'category', 'amount', 'type', 'account', 'method', 'notes', 'source', 'periodStart', 'periodEnd', 'disabled'],
  Banks: ['id', 'name', 'type', 'balance', 'updated', 'limit', 'billDay', 'dueDay', 'minBal', 'purpose', 'emiAmt'],
  Budgets: ['category', 'limit'],
  Goals: ['id', 'name', 'target', 'saved', 'deadline', 'account'],
  Holdings: ['id', 'type', 'name', 'symbol', 'qty', 'avgPrice', 'price', 'priceAt', 'broker', 'purity', 'buyDate', 'notes', 'chitValue', 'months', 'paidCount'],
  Settings: ['key', 'value'],
  Lists: ['list', 'value', 'detail', 'type'], // categories, keyword rules, bank names, purposes, gold purities...
  Bills: ['id', 'name', 'amount', 'day', 'repeat', 'account', 'category', 'method', 'startMonth', 'endMonth', 'loan', 'holding', 'payTo', 'active', 'adjustBalance', 'notes'],
  Loans: ['id', 'name', 'lender', 'principal', 'outstanding', 'rate', 'emi', 'startDate', 'endDate', 'account', 'notes', 'updated'],
  NetWorth: ['month', 'cash', 'investments', 'cardDebt', 'loans', 'netWorth', 'updated'],
  Debts: ['id', 'date', 'person', 'kind', 'amount', 'description', 'category', 'account', 'txId', 'notes'],
  Profile: ['id', 'section', 'field', 'value', 'notes']
};
const NUM_FIELDS = new Set(['amount', 'balance', 'limit', 'target', 'saved', 'billDay', 'dueDay', 'minBal', 'emiAmt', 'qty', 'avgPrice', 'price',
  'day', 'principal', 'outstanding', 'rate', 'emi', 'cash', 'investments', 'cardDebt', 'loans', 'netWorth', 'chitValue', 'months', 'paidCount']);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const Store = {
  data: Object.fromEntries(Object.keys(SCHEMA).map(k => [k, []])),
  dirty: localStorage.getItem('et_dirty_file') === '1',

  rev: 0, // bumped on every data change (lets derived caches like pay cycles know)
  loadLocal() {
    this.rev++; this.missing = [];
    try {
      const d = JSON.parse(localStorage.getItem('et_data') || '{}');
      for (const k in SCHEMA) { if (!Array.isArray(d[k])) this.missing.push(k); this.data[k] = Array.isArray(d[k]) ? d[k] : []; }
    } catch (e) { console.warn('local data unreadable', e); }
  },
  saveLocal() {
    localStorage.setItem('et_data', JSON.stringify(this.data));
    localStorage.setItem('et_dirty_file', this.dirty ? '1' : '');
  },
  commit() { this.rev++; this.dirty = true; this.saveLocal(); FileStore.schedule(); },
  clearAll() { for (const k in SCHEMA) this.data[k] = []; this.dirty = false; this.saveLocal(); },

  // settings saved in the Settings sheet of the Excel file
  get(key, def) {
    const r = this.data.Settings.find(s => s.key === key);
    if (!r) return def;
    try { return JSON.parse(r.value); } catch { return r.value; }
  },
  set(key, val) {
    const v = typeof val === 'string' ? val : JSON.stringify(val), r = this.data.Settings.find(s => s.key === key);
    r ? (r.value = v) : this.data.Settings.push({ key, value: v });
    this.commit();
  },
  // a group of settings kept as one row per field (e.g. salary.toAmt), so each is editable in Excel
  group(prefix, defs = {}) {
    const o = { ...defs };
    for (const s of this.data.Settings) if (s.key.startsWith(prefix + '.')) { const k = s.key.slice(prefix.length + 1);
      let v; try { v = JSON.parse(s.value); } catch { v = s.value; }
      o[k] = typeof defs[k] === 'string' ? String(s.value) : v; }
    return o;
  },
  setGroup(prefix, obj) {
    for (const [k, val] of Object.entries(obj)) { const key = `${prefix}.${k}`, v = typeof val === 'string' ? val : JSON.stringify(val), r = this.data.Settings.find(s => s.key === key);
      r ? (r.value = v) : this.data.Settings.push({ key, value: v }); }
    this.commit();
  },
  // device-only preferences (never written to the file: API key, animation)
  pref(key, def) { const v = localStorage.getItem('et_p_' + key); return v === null ? def : JSON.parse(v); },
  setPref(key, val) { localStorage.setItem('et_p_' + key, JSON.stringify(val)); }
};

const FileStore = {
  mtime: Number(localStorage.getItem('et_mtime') || 0), timer: null, queue: Promise.resolve(), online: false,
  base: (() => { try { return JSON.parse(localStorage.getItem('et_base') || 'null'); } catch { return null; } })(),
  /** remember the data as it is in the file now: the common ancestor for a three-way merge */
  setBase() { this.base = JSON.parse(JSON.stringify(Store.data)); try { localStorage.setItem('et_base', JSON.stringify(this.base)); } catch {} },
  keyOf(t) { return t === 'Budgets' ? o => o.category : t === 'Settings' ? o => o.key : t === 'Lists' ? o => o.list && `${o.list}|${o.value}|${o.detail}` : t === 'NetWorth' ? o => o.month : o => o.id; },

  /** Load data/expenses.xlsx. Creates it from the local cache when it does not exist yet. */
  async load() {
    UI.sync('busy');
    let r;
    try { r = await fetch('api/data', { cache: 'no-store' }); }
    catch { this.online = false; UI.sync('offline'); return; }
    this.online = true;
    if (r.status === 404) { await this.seedLists(); await this.save(true); return; }
    if (!r.ok) { UI.sync('err'); return; }
    const fileMtime = Number(r.headers.get('X-Mtime') || 0);
    // unsaved app edits: save them only if the file is unchanged since this browser last synced and the local copy
    // has every sheet (a copy made by an older version lacks new sheets). Otherwise load the file and keep the new local rows.
    if (Store.dirty && this.mtime) { if (fileMtime === this.mtime && !Store.missing?.length) await this.save(); else await this.conflict(); Store.missing = []; return; }
    const before = this.mtime ? null : JSON.parse(JSON.stringify(Store.data)); // first time this browser meets the file
    this.readWorkbook(await r.arrayBuffer());
    this.setMtime(fileMtime); Store.dirty = false; this.setBase();
    const changed = (before ? this.merge(before) : false) | this.migrate() | await this.seedLists();
    if (changed) { Store.dirty = true; await this.save(); return; }
    Store.saveLocal(); UI.sync('ok');
  },
  /** Old single-cell JSON settings -> one row per field, and lists -> the Lists sheet. */
  migrate() {
    const S = Store.data.Settings, take = k => { const i = S.findIndex(s => s.key === k); if (i < 0) return null; const [r] = S.splice(i, 1); try { return JSON.parse(r.value); } catch { return null; } };
    const put = (p, o) => { for (const [k, v] of Object.entries(o || {})) if (!S.some(s => s.key === `${p}.${k}`)) S.push({ key: `${p}.${k}`, value: typeof v === 'string' ? v : JSON.stringify(v) }); };
    const L = Store.data.Lists, add = (list, value, detail = '', type = '') => { if (!L.some(r => r.list === list && r.value === value && r.detail === detail)) L.push({ list, value, detail, type }); };
    let n = 0, v;
    if ((v = take('salaryPlan'))) { const { motherAmt, motherAcc, ...rest } = v; put('salary', { ...rest, extraAmt: motherAmt ?? 0, extraAcc: motherAcc ?? '' }); n++; }
    if ((v = take('gold'))) { put('gold', v); n++; }
    if ((v = take('rules'))) { for (const [m, c] of Object.entries(v)) add('Learned rule', c, m); n++; }
    if ((v = take('customCats'))) { for (const c of v) add('Expense category', c, 'Want'); n++; }
    return n > 0;
  },
  /** A file without a Lists sheet gets the default lists from templates/expenses-template.xlsx. */
  async seedLists() {
    if (Store.data.Lists.length) return false;
    try { const r = await fetch('templates/expenses-template.xlsx', { cache: 'no-store' }); if (!r.ok) return false;
      const ws = XLSX.read(await r.arrayBuffer(), { type: 'array' }).Sheets.Lists; if (!ws) return false;
      Store.data.Lists = XLSX.utils.sheet_to_json(ws, { defval: '' }).filter(o => o.list && o.value).map(o => ({ list: String(o.list), value: String(o.value), detail: String(o.detail), type: String(o.type) }));
      return Store.data.Lists.length > 0;
    } catch { return false; }
  },
  /** Add rows from an older local copy that the file does not have yet. Returns true if anything was added. */
  merge(local) {
    let added = false;
    for (const t of Object.keys(SCHEMA)) {
      const key = t === 'Budgets' ? o => o.category : t === 'Settings' ? o => o.key : t === 'Lists' ? o => o.list && `${o.list}|${o.value}|${o.detail}` : t === 'NetWorth' ? o => o.month : o => o.id;
      const have = new Set(Store.data[t].map(key));
      for (const o of local[t] || []) if (key(o) && !have.has(key(o))) { Store.data[t].push(o); added = true; }
    }
    if (added) Store.dirty = true;
    return added;
  },
  /** Three-way merge: replay what changed here since the last sync (mine vs base) onto the newer file (Store.data).
      New rows are added, rows deleted here are deleted, and changed fields are copied. A running total changed on both
      sides (account balance, loan outstanding, chit paid) gets this side's change added to the file's value, so no payment
      is lost. Other fields (prices, names, settings) take this side's value. */
  merge3(mine, base) {
    let changed = false;
    for (const t of Object.keys(SCHEMA)) {
      const K = this.keyOf(t), B = new Map((base[t] || []).map(o => [K(o), o])), M = new Map((mine[t] || []).map(o => [K(o), o]));
      const theirs = Store.data[t], T = new Map(theirs.map(o => [K(o), o]));
      for (const [k, m] of M) {
        if (!k) continue;
        const b = B.get(k), th = T.get(k);
        if (!b) { // added here
          if (t === 'Transactions' && /^bill:/.test(m.source || '') && theirs.some(x => x.source === m.source)) continue; // bill already added by the other side
          if (!th) { theirs.push(m); changed = true; } else for (const f in m) if (String(m[f]) !== String(th[f] ?? '')) { th[f] = m[f]; changed = true; }
          continue;
        }
        if (!th) continue; // deleted on the other side
        for (const f of new Set([...Object.keys(m), ...Object.keys(b)])) {
          const mv = m[f] ?? '', bv = b[f] ?? '';
          if (String(mv) === String(bv)) continue;
          const tv = th[f] ?? '';
          const running = ['balance', 'outstanding', 'paidCount'].includes(f) || (t === 'Holdings' && m.type === 'Chit Fund' && ['price', 'avgPrice'].includes(f));
          th[f] = running && typeof mv === 'number' && typeof bv === 'number' && typeof tv === 'number' && String(tv) !== String(bv)
            ? Math.round((tv + mv - bv) * 100) / 100 : mv;
          changed = true;
        }
      }
      for (const k of B.keys()) if (k && !M.has(k) && T.has(k)) { const i = theirs.indexOf(T.get(k)); theirs.splice(i, 1); changed = true; } // deleted here
    }
    if (changed) Store.dirty = true;
    return changed;
  },
  readWorkbook(buf) {
    Store.rev++;
    const wb = XLSX.read(buf, { type: 'array' });
    this.unknownCols = [];
    this.extraSheets = wb.SheetNames.filter(n => !SCHEMA[n]).map(n => [n, wb.Sheets[n]]);
    for (const t of Object.keys(SCHEMA)) {
      const ws = wb.Sheets[t]; if (!ws) { Store.data[t] = []; continue; }
      const rows = XLSX.utils.sheet_to_json(ws, { header: 1, raw: true, defval: '' });
      const head = (rows[0] || SCHEMA[t]).map(h => String(h).trim());
      head.filter(h => h && !SCHEMA[t].includes(h)).forEach(h => this.unknownCols.push(`${t}.${h}`));
      Store.data[t] = rows.slice(1).filter(v => v.some(c => c !== '' && c != null)).map(v => {
        const o = {};
        head.forEach((h, j) => { const c = v[j] ?? ''; o[h] = NUM_FIELDS.has(h) ? (Number(String(c).replace(/[^\d.-]/g, '')) || 0) : String(c); });
        return o;
      });
    }
    // tidy rows typed straight into Excel
    for (const tx of Store.data.Transactions) {
      tx.id ||= uid();
      const d = parseDate(tx.date); if (d) tx.date = d;
      tx.type = /^inc/i.test(tx.type) ? 'income' : 'expense';
      tx.category ||= categorize(tx.description, tx.type);
    }
    for (const b of Store.data.Banks) b.id ||= uid();
    for (const g of Store.data.Goals) g.id ||= uid();
    for (const t of ['Bills', 'Loans', 'Debts', 'Profile']) for (const o of Store.data[t]) o.id ||= uid();
  },
  buildWorkbook() {
    const wb = XLSX.utils.book_new();
    for (const [t, base] of Object.entries(SCHEMA)) {
      const extra = [...new Set(Store.data[t].flatMap(o => Object.keys(o)))].filter(k => !base.includes(k));
      const cols = [...base, ...extra];
      const rows = (t === 'Transactions' ? [...Store.data[t]].sort((a, b) => a.date.localeCompare(b.date)) : Store.data[t]).map(o => cols.map(k => o[k] ?? ''));
      const ws = XLSX.utils.aoa_to_sheet([cols, ...rows]);
      ws['!cols'] = cols.map(c => ({ wch: c === 'description' ? 40 : c === 'value' ? 60 : 14 }));
      XLSX.utils.book_append_sheet(wb, ws, t);
    }
    for (const [n, ws] of this.extraSheets || []) XLSX.utils.book_append_sheet(wb, ws, n);
    return XLSX.write(wb, { bookType: 'xlsx', type: 'array' });
  },
  schedule() {
    clearTimeout(this.timer); UI.sync('busy');
    this.timer = setTimeout(() => { this.queue = this.queue.then(() => this.save()); }, 600);
  },
  async save(force = false) {
    if (!window.XLSX) return;
    if (this.unknownCols?.length) { UI.toast('A newer version of the site is available - reloading…'); setTimeout(() => location.reload(), 1200); return; }
    try {
      const r = await fetch('api/data', { method: 'POST', body: this.buildWorkbook(),
        headers: { 'Content-Type': 'application/octet-stream', 'X-Base-Mtime': String(this.mtime), ...(force ? { 'X-Force': '1' } : {}) } });
      this.online = true;
      if (r.status === 409) return this.conflict();
      if (r.status === 412) { const j = await r.json().catch(() => ({})); UI.sync('err'); UI.toast(j.error || 'Old version of the page - reloading'); setTimeout(() => location.reload(), 2500); return; }
      const j = await r.json();
      if (!r.ok) { UI.sync('err'); UI.toast(j.error || 'Save failed'); return; }
      this.setMtime(j.mtime); Store.dirty = false; this.setBase(); Store.saveLocal(); UI.sync('ok');
    } catch { this.online = false; UI.sync('offline'); }
  },
  /** The file changed elsewhere (Excel, another tab or the phone): load it and keep the new rows made here. Never overwrites. */
  async conflict() {
    UI.sync('busy');
    const mine = JSON.parse(JSON.stringify(Store.data));
    let r; try { r = await fetch('api/data', { cache: 'no-store' }); } catch { UI.sync('offline'); return; }
    if (!r.ok) { UI.sync('err'); return; }
    const base = this.base;
    this.readWorkbook(await r.arrayBuffer()); this.setMtime(Number(r.headers.get('X-Mtime') || 0));
    Store.dirty = false; this.setBase();
    const added = (base ? this.merge3(mine, base) : this.merge(mine)) | this.migrate();
    Store.saveLocal(); render();
    if (added) { Store.dirty = true; await this.save(); UI.toast('expenses.xlsx had changed elsewhere: loaded it and kept your new entries. Re-check any edit you just made.'); }
    else { UI.sync('ok'); UI.toast('Loaded the newer expenses.xlsx'); }
  },
  /** When returning to the tab, pick up edits made in Excel. */
  async refreshIfChanged() {
    if (Store.dirty) return;
    try { const m = await (await fetch('api/meta', { cache: 'no-store' })).json(); if (m.mtime && m.mtime !== this.mtime) { await this.load(); render(); UI.toast('Loaded latest expenses.xlsx'); } } catch {}
  },
  setMtime(m) { this.mtime = m; localStorage.setItem('et_mtime', String(m)); }
};
