/* Bank statement parsing: CSV / XLS / XLSX (SheetJS) and text-based PDF (pdf.js). All local - files never leave the device. */
const loaded = {};
function loadScript(src) {
  return loaded[src] ||= new Promise((res, rej) => { const s = document.createElement('script'); s.src = src; s.onload = res; s.onerror = () => rej(new Error('Could not load ' + src)); document.head.appendChild(s); });
}
const MONTHS = { jan: 1, feb: 2, mar: 3, apr: 4, may: 5, jun: 6, jul: 7, aug: 8, sep: 9, sept: 9, oct: 10, nov: 11, dec: 12 };

function parseDate(v, fmt = 'DMY') {
  if (v instanceof Date && !isNaN(v)) return isoDate(v);
  if (typeof v === 'number' && v > 20000 && v < 80000) return isoDate(new Date(Math.round((v - 25569) * 864e5) + new Date().getTimezoneOffset() * 6e4));
  const s = String(v || '').trim(); let m;
  if ((m = s.match(/^(\d{4})[-/.](\d{1,2})[-/.](\d{1,2})/))) return mk(+m[1], +m[2], +m[3]);
  if ((m = s.match(/^(\d{1,2})[-/. ]([A-Za-z]{3,4})[a-z]*[-/., ]+(\d{2,4})/))) return mk(yr(m[3]), MONTHS[m[2].toLowerCase()], +m[1]);
  if ((m = s.match(/^([A-Za-z]{3,4})[a-z]*[ .-](\d{1,2}),?[ .-](\d{2,4})/))) return mk(yr(m[3]), MONTHS[m[1].toLowerCase()], +m[2]);
  if ((m = s.match(/^(\d{1,2})[-/.](\d{1,2})[-/.](\d{2,4})/))) {
    let a = +m[1], b = +m[2]; const y = yr(m[3]);
    if (a > 12) fmt = 'DMY'; else if (b > 12) fmt = 'MDY';
    return fmt === 'DMY' ? mk(y, b, a) : mk(y, a, b);
  }
  return null;
  function yr(y) { y = +y; return y < 100 ? 2000 + y : y; }
  function mk(y, mo, d) { if (!mo || mo > 12 || !d || d > 31 || y < 1990 || y > 2100) return null; return `${y}-${pad(mo)}-${pad(d)}`; }
}
function parseAmount(v) {
  if (typeof v === 'number') return v;
  let s = String(v || '').trim(); if (!s) return null;
  const neg = /^\(.*\)$/.test(s) || /^-/.test(s) || /\bdr\.?$/i.test(s);
  s = s.replace(/[^\d.]/g, '');
  if (!s || isNaN(+s)) return null;
  return neg ? -Number(s) : Number(s);
}

const Parser = {
  async parse(file, fmt) {
    const name = file.name.toLowerCase();
    if (name.endsWith('.pdf')) return this.pdf(file);
    if (!window.XLSX) await loadScript('vendor/xlsx.full.min.js');
    const isCsv = /\.(csv|txt)$/.test(name);
    const wb = isCsv ? XLSX.read(await file.text(), { type: 'string', raw: true })
                     : XLSX.read(await file.arrayBuffer(), { type: 'array', cellDates: true });
    let best = [];
    for (const sn of wb.SheetNames) {
      const rows = XLSX.utils.sheet_to_json(wb.Sheets[sn], { header: 1, raw: true, defval: '' });
      const r = this.table(rows, fmt); if (r.length > best.length) best = r;
    }
    return best;
  },

  table(rows, fmt) {
    const find = (cells, res) => { for (const re of res) { const i = cells.findIndex(c => re.test(c)); if (i >= 0) return i; } return -1; };
    for (let h = 0; h < Math.min(rows.length, 40); h++) {
      const c = rows[h].map(x => String(x).toLowerCase().trim());
      const col = {
        date: find(c, [/^(txn|tran|transaction|posting|value)?\s*date$/, /^date/, /date/]),
        desc: find(c, [/narration|description|particulars|details|remarks|merchant|payee|memo/]),
        debit: find(c, [/withdraw|debit|^dr\.?$|paid out|money out|spent/]),
        credit: find(c, [/deposit|credit|^cr\.?$|paid in|money in|received/]),
        amount: find(c, [/^amount|amount\s*\(|^amt|txn amount|transaction amount/]),
        type: find(c, [/^(dr\s*\/\s*cr|cr\s*\/\s*dr|type|txn type|debit\/credit)$/]),
        bal: find(c, [/balance/])
      };
      if (col.date < 0 || (col.debit < 0 && col.credit < 0 && col.amount < 0)) continue;
      if (col.debit === col.credit) col.credit = -1;
      const body = rows.slice(h + 1);
      const anyNeg = col.amount >= 0 && body.some(r => (parseAmount(r[col.amount]) || 0) < 0);
      const out = [];
      for (const r of body) {
        const date = parseDate(r[col.date], fmt); if (!date) continue;
        let amt, type;
        const dr = col.debit >= 0 ? parseAmount(r[col.debit]) : null, cr = col.credit >= 0 ? parseAmount(r[col.credit]) : null;
        if (dr) { amt = Math.abs(dr); type = 'expense'; }
        else if (cr) { amt = Math.abs(cr); type = 'income'; }
        else if (col.amount >= 0) {
          const a = parseAmount(r[col.amount]); if (!a) continue; amt = Math.abs(a);
          const tv = col.type >= 0 ? String(r[col.type]).toLowerCase() : '';
          type = tv ? (/cr|credit|in/.test(tv) ? 'income' : 'expense') : (anyNeg ? (a < 0 ? 'expense' : 'income') : 'expense');
        } else continue;
        const description = String(col.desc >= 0 ? r[col.desc] : '').replace(/\s+/g, ' ').trim() || '(no description)';
        out.push({ date, description, amount: Math.round(amt * 100) / 100, type });
      }
      if (out.length) return out;
    }
    return [];
  },

  async pdf(file) {
    await loadScript('vendor/pdf.min.js');
    pdfjsLib.GlobalWorkerOptions.workerSrc = 'vendor/pdf.worker.min.js';
    const data = new Uint8Array(await file.arrayBuffer());
    let doc;
    try { doc = await pdfjsLib.getDocument({ data: data.slice() }).promise; }
    catch (e) {
      if (e.name !== 'PasswordException') throw e;
      const password = prompt('This PDF is password protected. Enter the password (often your customer ID or DOB):');
      if (!password) throw new Error('Password required');
      doc = await pdfjsLib.getDocument({ data: data.slice(), password }).promise;
    }
    const lines = [];
    for (let p = 1; p <= doc.numPages; p++) {
      const tc = await (await doc.getPage(p)).getTextContent(), rows = {};
      for (const it of tc.items) { if (!it.str.trim()) continue; const y = Math.round(it.transform[5] / 3); (rows[y] ||= []).push(it); }
      Object.keys(rows).sort((a, b) => b - a).forEach(y => lines.push(rows[y].sort((a, b) => a.transform[4] - b.transform[4]).map(i => i.str.trim()).join(' ')));
    }
    if (!lines.length) throw new Error('No text found - this PDF may be a scanned image. Export CSV/Excel from net banking instead.');
    return this.textLines(lines);
  },

  textLines(lines, fmt) {
    const dateRe = /^(\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3,4})[-/., ]+\d{2,4}|\d{4}-\d{2}-\d{2}|[A-Za-z]{3} \d{1,2},? \d{4})/;
    const amtRe = /\(?-?(?:\d{1,3}(?:,\d{2,3})+|\d+)\.\d{2}\)?(?:\s?(?:Cr|Dr|CR|DR)\b)?/g;
    const out = []; let prevBal = null, last = null;
    for (const raw of lines) {
      const line = raw.replace(/\s+/g, ' ').trim(), dm = line.match(dateRe);
      if (!dm) { if (last && line.length < 60 && !amtRe.test(line)) last.description = (last.description + ' ' + line).slice(0, 140); amtRe.lastIndex = 0; continue; }
      const date = parseDate(dm[1], fmt); if (!date) continue;
      let rest = line.slice(dm[0].length).replace(dateRe, '').trim();
      const amts = [...rest.matchAll(amtRe)].map(m => m[0]);
      if (!amts.length) { last = null; continue; }
      const amtTxt = amts.length >= 2 ? amts[amts.length - 2] : amts[0], balTxt = amts.length >= 2 ? amts[amts.length - 1] : null;
      const amount = Math.abs(parseAmount(amtTxt)), bal = balTxt ? parseAmount(balTxt) : null;
      if (!amount) continue;
      let type;
      if (/cr\b/i.test(amtTxt)) type = 'income';
      else if (/dr\b/i.test(amtTxt)) type = 'expense';
      else if (bal != null && prevBal != null) type = bal > prevBal ? 'income' : 'expense';
      else type = /salary|credit|refund|interest|deposit|received|by transfer/i.test(rest) ? 'income' : 'expense';
      if (bal != null) prevBal = bal;
      amts.forEach(a => { rest = rest.replace(a, ' '); });
      const description = rest.replace(/\b\d{1,2}[-/. ](?:\d{1,2}|[A-Za-z]{3})[-/. ]\d{2,4}\b/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 140) || '(no description)';
      if (/opening balance|closing balance|brought forward|carried forward/i.test(description)) continue;
      last = { date, description, amount, type }; out.push(last);
    }
    return out;
  }
};
