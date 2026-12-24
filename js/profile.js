/* Profile: your personal and work details for reference. Stored in the Profile sheet (section, field, value).
   Suggested fields come from the Lists sheet ('Profile field': value = field name, detail = section); add your own anytime. */
const Profile = {
  rows() { return Store.data.Profile || []; },
  /** sections in order, each with its saved rows plus suggested fields not filled yet */
  sections() {
    const out = new Map(), add = (sec, r) => { sec = sec || 'Other'; if (!out.has(sec)) out.set(sec, []); out.get(sec).push(r); };
    for (const s of listOf('Profile field')) if (!this.rows().some(r => r.field === s.value)) add(s.detail, { id: '', section: s.detail || 'Other', field: s.value, value: '' });
    for (const r of this.rows()) add(r.section, r);
    // saved rows first within a section's suggested order
    const order = listOf('Profile field').map(s => s.value);
    const rank = f => (order.indexOf(f) + 1) || 999;
    for (const [k, v] of out) out.set(k, v.sort((a, b) => rank(a.field) - rank(b.field)));
    return new Map([...out].sort((a, b) => Math.min(...a[1].map(r => rank(r.field))) - Math.min(...b[1].map(r => rank(r.field)))));
  },
  get(field) { return this.rows().find(r => r.field === field)?.value || ''; },
  set(section, field, value) {
    const r = this.rows().find(x => x.field === field && x.section === section);
    if (r) r.value = value; else Store.data.Profile.push({ id: uid(), section, field, value, notes: '' });
  },
};

VIEWS.push(['profile', 'Profile', 'user', 'foot']); // on its own at the bottom of the sidebar

Views.profile = () => {
  const S = Profile.sections(), name = Profile.get('Name'), role = [Profile.get('Designation'), Profile.get('Company')].filter(Boolean).join(' · ');
  const filled = Profile.rows().filter(r => r.value).length;
  const row = r => `<div class="tx prof-row"><div class="mid"><div class="meta">${esc(r.field)}</div>
      <input class="prof-in" data-sec="${esc(r.section)}" data-field="${esc(r.field)}" value="${esc(r.value)}" placeholder="Add ${esc(r.field.toLowerCase())} (required)" aria-label="${esc(r.field)}" required autocomplete="off"></div></div>`;
  return `<div class="panel"><div class="panel-h"><h3>${icon('user')}${name ? esc(name) : 'Your profile'}</h3><button class="btn sm" id="prof-add">${icon('plus')}Add field</button></div>
      <p class="small muted">${role ? esc(role) + ' · ' : ''}${filled} detail${filled === 1 ? '' : 's'} saved. Every field is required and can't be deleted once filled; changes save as you type. Stored in the <b>Profile</b> sheet; suggested fields come from the Lists sheet ('Profile field').
      Don't keep passwords, PINs, OTPs or full card numbers here: the file isn't encrypted.</p></div>
    <div class="grid two">${[...S].map(([sec, rows]) => `<div class="panel"><div class="panel-h"><h3>${esc(sec)}</h3></div>${rows.map(row).join('')}</div>`).join('')
      || '<div class="panel empty small">No fields yet. Use Add field.</div>'}</div>`;
};
After.profile = () => {
  let t;
  // every field is mandatory: an emptied field is never saved, and goes back to its saved value when you leave it
  $$('.prof-in').forEach(el => el.addEventListener('input', () => {
    clearTimeout(t); const v = el.value.trim(); if (!v) return;
    t = setTimeout(() => { Profile.set(el.dataset.sec, el.dataset.field, v); Store.commit(); }, 500);
  }));
  $$('.prof-in').forEach(el => el.addEventListener('change', () => { clearTimeout(t); const v = el.value.trim();
    if (!v) { const old = Profile.rows().find(r => r.field === el.dataset.field && r.section === el.dataset.sec)?.value || ''; el.value = old; if (old) UI.toast(`${el.dataset.field} is required - kept the saved value`); return; }
    Profile.set(el.dataset.sec, el.dataset.field, v); Store.commit(); render(); }));
  $('#prof-add').onclick = () => {
    const secs = [...new Set([...Profile.sections().keys(), 'Personal', 'Work', 'Other'])];
    UI.modal(`<form id="pff"><div class="modal-h"><h3>Add field</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <label>Section<input name="section" list="psec" required value="${esc(secs[0])}" autocomplete="off"></label><datalist id="psec">${secs.map(s => `<option value="${esc(s)}">`).join('')}</datalist>
      <label>Field name<input name="field" required placeholder="e.g. Passport number"></label>
      <label>Value<input name="value" required></label>
      <button class="btn primary block">${icon('check')}Save</button></form>`, d => {
      const f = $('#pff', d);
      f.onsubmit = e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f));
        if (!v.value.trim()) return UI.toast('Enter a value: every field is required');
        if (Profile.rows().some(r => r.field === v.field.trim() && r.section === v.section.trim())) return UI.toast('That field already exists in this section');
        Store.data.Profile.push({ id: uid(), section: v.section.trim(), field: v.field.trim(), value: v.value.trim(), notes: '' });
        Store.commit(); UI.close(); render(); UI.toast('Added ✓'); };
    });
  };
};
