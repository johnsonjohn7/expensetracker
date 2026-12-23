/* Data model with a local cache, saved to data/expenses.xlsx through server.py. */
const SCHEMA = {
  Transactions: ['id', 'date', 'description', 'category', 'amount', 'type', 'account', 'method', 'notes', 'source'],
  Banks: ['id', 'name', 'type', 'balance', 'updated', 'limit', 'billDay', 'dueDay', 'minBal', 'purpose', 'emiAmt'],
  Budgets: ['category', 'limit'],
  Goals: ['id', 'name', 'target', 'saved', 'deadline', 'account'],
  Holdings: ['id', 'type', 'name', 'symbol', 'qty', 'avgPrice', 'price', 'priceAt', 'broker', 'purity', 'buyDate', 'notes'],
  Settings: ['key', 'value']
};
const NUM_FIELDS = new Set(['amount', 'balance', 'limit', 'target', 'saved', 'billDay', 'dueDay', 'minBal', 'emiAmt', 'qty', 'avgPrice', 'price']);
const uid = () => Date.now().toString(36) + Math.random().toString(36).slice(2, 7);

const Store = {
  data: Object.fromEntries(Object.keys(SCHEMA).map(k => [k, []])),
  dirty: localStorage.getItem('et_dirty_file') === '1',

  loadLocal() {
    try {
      const d = JSON.parse(localStorage.getItem('et_data') || '{}');
      for (const k in SCHEMA) this.data[k] = Array.isArray(d[k]) ? d[k] : [];
    } catch (e) { console.warn('local data unreadable', e); }
  },
  saveLocal() {
    localStorage.setItem('et_data', JSON.stringify(this.data));
    localStorage.setItem('et_dirty_file', this.dirty ? '1' : '');
  },
  commit() { this.dirty = true; this.saveLocal(); FileStore.schedule(); },
  clearAll() { for (const k in SCHEMA) this.data[k] = []; this.dirty = false; this.saveLocal(); },

  // settings saved in the Settings sheet of the Excel file
  get(key, def) {
    const r = this.data.Settings.find(s => s.key === key);
    if (!r) return def;
    try { return JSON.parse(r.value); } catch { return r.value; }
  },
  set(key, val) {
    const v = JSON.stringify(val), r = this.data.Settings.find(s => s.key === key);
    r ? (r.value = v) : this.data.Settings.push({ key, value: v });
    this.commit();
  },
  // device-only preferences (never written to the file: API key, animation)
  pref(key, def) { const v = localStorage.getItem('et_p_' + key); return v === null ? def : JSON.parse(v); },
  setPref(key, val) { localStorage.setItem('et_p_' + key, JSON.stringify(val)); }
};

const FileStore = {
  mtime: Number(localStorage.getItem('et_mtime') || 0), timer: null, queue: Promise.resolve(), online: false,

  /** Load data/expenses.xlsx. Creates it from the local cache when it does not exist yet. */
  async load() {
    UI.sync('busy');
    let r;
    try { r = await fetch('api/data', { cache: 'no-store' }); }
    catch { this.online = false; UI.sync('offline'); return; }
    this.online = true;
    if (r.status === 404) { await this.save(true); return; }
    if (!r.ok) { UI.sync('err'); return; }
    const fileMtime = Number(r.headers.get('X-Mtime') || 0);
    if (Store.dirty && this.mtime) { await this.save(); return; } // unsaved app edits: save (asks if the file also changed)
    const before = this.mtime ? null : JSON.parse(JSON.stringify(Store.data)); // first time this browser meets the file
    this.readWorkbook(await r.arrayBuffer());
    this.setMtime(fileMtime); Store.dirty = false;
    if (before && this.merge(before)) { await this.save(); return; } // keep data typed in this browser before
    Store.saveLocal(); UI.sync('ok');
  },
  /** Add rows from an older local copy that the file does not have yet. Returns true if anything was added. */
  merge(local) {
    let added = false;
    for (const t of Object.keys(SCHEMA)) {
      const key = t === 'Budgets' ? 'category' : t === 'Settings' ? 'key' : 'id';
      const have = new Set(Store.data[t].map(o => o[key]));
      for (const o of local[t] || []) if (o[key] && !have.has(o[key])) { Store.data[t].push(o); added = true; }
    }
    if (added) Store.dirty = true;
    return added;
  },
  readWorkbook(buf) {
    const wb = XLSX.read(buf, { type: 'array' });
    this.unknownCols = [];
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
      const j = await r.json();
      if (!r.ok) { UI.sync('err'); UI.toast(j.error || 'Save failed'); return; }
      this.setMtime(j.mtime); Store.dirty = false; Store.saveLocal(); UI.sync('ok');
    } catch { this.online = false; UI.sync('offline'); }
  },
  async conflict() {
    UI.sync('err');
    if (confirm('expenses.xlsx was changed outside the app (e.g. in Excel).\n\nOK = load the file (your last change in the app is discarded)\nCancel = overwrite the file with the app\'s data')) {
      Store.dirty = false; await this.load(); render(); UI.toast('Reloaded from expenses.xlsx');
    } else await this.save(true);
  },
  /** When returning to the tab, pick up edits made in Excel. */
  async refreshIfChanged() {
    if (Store.dirty) return;
    try { const m = await (await fetch('api/meta', { cache: 'no-store' })).json(); if (m.mtime && m.mtime !== this.mtime) { await this.load(); render(); UI.toast('Loaded latest expenses.xlsx'); } } catch {}
  },
  setMtime(m) { this.mtime = m; localStorage.setItem('et_mtime', String(m)); }
};
