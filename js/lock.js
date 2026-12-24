/* PIN lock. The server only hands out data/expenses.xlsx after the PIN is entered (first time: 0000), and the same
   PIN is the file's password in Excel. The session token lives in sessionStorage, so every new visit asks again.
   Settings sheet: security.autoLockMin = minutes in the background before the app locks itself (default 5). */
const Lock = {
  token: sessionStorage.getItem('et_session') || '',
  booted: false, hiddenAt: 0, showing: false, enabled: true,

  setToken(t) { this.token = t || ''; t ? sessionStorage.setItem('et_session', t) : sessionStorage.removeItem('et_session'); },
  async status() { const r = await fetch('api/lock', { cache: 'no-store' }); return r.json(); },

  /** Runs instead of boot(): show the app only after the PIN. */
  async gate(boot) {
    this.boot = boot;
    let st = null; try { st = await this.status(); } catch {}
    if (st) this.enabled = st.enabled !== false;
    if (st && !st.locked) return this.open();
    this.show(st);
  },
  open() {
    document.body.classList.remove('locked'); $('#lock')?.remove(); this.showing = false;
    $('#btn-lock')?.classList.toggle('hidden', !this.enabled);
    if (!this.booted) { this.booted = true; this.boot(); }
    else FileStore.load().then(render);
  },
  async lockNow() {
    try { await fetch('api/lock', { method: 'POST' }); } catch {}
    this.setToken(''); this.show({ locked: true });
  },
  relock() { if (!this.showing) { this.setToken(''); this.show({ locked: true }); } },

  show(st, mode = 'pin') {
    this.showing = true; document.body.classList.add('locked'); UI.close?.();
    let el = $('#lock'); if (!el) { el = document.createElement('div'); el.id = 'lock'; document.body.appendChild(el); }
    const offline = !st;
    el.innerHTML = `<form class="lock-card" id="lock-f" autocomplete="off">
        <img src="icons/logo.png" alt="" class="lock-logo">
        <h2>MATRIX</h2>
        ${offline ? `<p class="small warn">Can't reach the server. Start <b>start.command</b> on the Mac, then retry.</p><button class="btn primary block" type="button" id="lock-retry">Retry</button>`
        : mode === 'pin' ? `<p class="small muted">Enter your PIN${st.isDefault ? ' (first time: <b>0000</b>)' : ''}</p>
          <input id="lock-pin" class="lock-pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required aria-label="PIN" autofocus>
          <button class="btn primary block">Unlock</button>
          <div id="lock-err" class="small bad" role="alert"></div>
          ${st.isDefault ? '' : '<button type="button" class="linkish small" id="lock-forgot">Forgot PIN?</button>'}`
        : `<p class="small muted">Enter the recovery code you saved when you set your PIN, then choose a new PIN.</p>
          <input id="lock-code" placeholder="XXXX-XXXX-XXXX" required aria-label="Recovery code" autocapitalize="characters" spellcheck="false">
          <input id="lock-new" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" placeholder="New PIN (4-8 digits)" required aria-label="New PIN">
          <input id="lock-new2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" placeholder="New PIN again" required aria-label="New PIN again">
          <button class="btn primary block">Reset PIN</button>
          <div id="lock-err" class="small bad" role="alert"></div>
          <button type="button" class="linkish small" id="lock-back">Back to PIN</button>`}
      </form>`;
    const f = $('#lock-f', el), err = m => { $('#lock-err', el).textContent = m; };
    $('#lock-retry', el)?.addEventListener('click', () => this.gate(this.boot));
    $('#lock-forgot', el)?.addEventListener('click', () => this.show(st, 'recover'));
    $('#lock-back', el)?.addEventListener('click', () => this.show(st, 'pin'));
    setTimeout(() => ($('#lock-pin', el) || $('#lock-code', el))?.focus(), 50);
    f.onsubmit = async e => {
      e.preventDefault(); if (offline) return;
      try {
        if (mode === 'pin') {
          const r = await fetch('api/unlock', { method: 'POST', body: JSON.stringify({ pin: $('#lock-pin', el).value }) }), j = await r.json();
          if (!r.ok) { err(j.error || 'Wrong PIN'); $('#lock-pin', el).value = ''; return; }
          this.setToken(j.token); this.open();
          if (j.isDefault) setTimeout(() => this.pinForm(true), 600);
        } else {
          const n1 = $('#lock-new', el).value, n2 = $('#lock-new2', el).value;
          if (n1 !== n2) return err("The new PINs don't match");
          const r = await fetch('api/recover', { method: 'POST', body: JSON.stringify({ code: $('#lock-code', el).value.trim(), new: n1 }) }), j = await r.json();
          if (!r.ok) return err(j.error || 'Could not reset the PIN');
          this.setToken(j.token); this.open(); setTimeout(() => this.showCode(j.recovery), 600);
        }
      } catch { err("Can't reach the server"); }
    };
  },

  /** Change the PIN. first = still on the default 0000. */
  pinForm(first = false) {
    UI.modal(`<form id="pinf"><div class="modal-h"><h3>${first ? 'Set your own PIN' : 'Change PIN'}</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      ${first ? '<p class="small warn">You are using the default PIN 0000. Pick your own: it also becomes the password of data/expenses.xlsx in Excel.</p>' : ''}
      <label ${first ? 'class="hidden"' : ''}>Current PIN<input name="old" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required value="${first ? '0000' : ''}"></label>
      <div class="row"><label>New PIN (4-8 digits)<input name="new" type="password" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" required></label>
        <label>New PIN again<input name="new2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required></label></div>
      <p class="small muted">6 or more digits is much safer for the Excel file. You'll get a recovery code next: keep it somewhere safe.</p>
      <div id="pin-err" class="small bad" role="alert"></div>
      <button class="btn primary block">${icon('check')}Save PIN</button>${first ? '<button type="button" class="btn block" data-close style="margin-top:8px">Later</button>' : ''}</form>`, d => {
      const f = $('#pinf', d);
      f.onsubmit = async e => { e.preventDefault(); const v = Object.fromEntries(new FormData(f)), E = $('#pin-err', f);
        if (v.new !== v.new2) return (E.textContent = "The new PINs don't match");
        try { const r = await fetch('api/pin', { method: 'POST', body: JSON.stringify({ old: v.old, new: v.new }) }), j = await r.json();
          if (!r.ok) return (E.textContent = j.error || 'Could not change the PIN');
          if (j.mtime) FileStore.setMtime(j.mtime);
          UI.close(); this.showCode(j.recovery);
        } catch { E.textContent = "Can't reach the server"; }
      };
    });
  },
  showCode(code) {
    if (!code) return UI.toast('PIN changed ✓');
    UI.modal(`<div class="modal-h"><h3>Your recovery code</h3></div>
      <p class="small">If you forget the PIN, this code is the <b>only</b> way back in. Without both, the encrypted Excel file can't be opened by anyone.</p>
      <div class="recovery mono" id="rc">${esc(code)}</div>
      <p class="small muted">Write it down or save it in a password manager, not on this Mac. It changes every time you change the PIN.</p>
      <label class="row" style="flex-wrap:nowrap"><input type="checkbox" id="rc-ok" style="flex:0 0 auto"><span>I've saved the recovery code</span></label>
      <button class="btn primary block" id="rc-done" disabled>Done</button>`, d => {
      $('#rc-ok', d).onchange = e => { $('#rc-done', d).disabled = !e.target.checked; };
      $('#rc-done', d).onclick = () => { UI.close(); UI.toast('PIN saved ✓'); };
    });
  },
};

/* every call to the server's api/ carries the session; a 401 means the session ended: show the PIN screen */
(() => {
  const raw = window.fetch.bind(window);
  window.fetch = async (url, o = {}) => {
    const u = String(url); if (!/^(\.\/)?api\//.test(u)) return raw(url, o);
    const h = new Headers(o.headers || {}); if (Lock.token) h.set('X-Session', Lock.token);
    const r = await raw(url, { ...o, headers: h });
    if (r.status === 401 && !/api\/(unlock|recover|pin)/.test(u) && Lock.booted) Lock.relock();
    return r;
  };
  // lock when the app has been in the background for a while
  document.addEventListener('visibilitychange', () => {
    if (document.hidden) { Lock.hiddenAt = Date.now(); return; }
    const min = Number(Store.get('security.autoLockMin', 5)) || 0;
    if (Lock.booted && Lock.enabled && !Lock.showing && min > 0 && Lock.hiddenAt && Date.now() - Lock.hiddenAt > min * 60000) Lock.lockNow();
  });
})();

/* Settings: PIN panel */
(() => {
  const view = Views.settings, after = After.settings || (() => {});
  Views.settings = () => view() + `<div class="panel"><div class="panel-h"><h3>${icon('lock')}PIN lock</h3>
      <div class="row shrink"><button class="btn sm" id="pin-change">${icon('edit')}Change PIN</button><button class="btn sm" id="pin-lock">${icon('lock')}Lock now</button></div></div>
      <p class="small muted" id="pin-state">Checking…</p>
      <label class="row" style="flex-wrap:nowrap;max-width:420px">Lock after<input id="pin-auto" type="number" min="0" max="240" style="width:80px;margin:0 8px" value="${Number(Store.get('security.autoLockMin', 5))}">minutes in the background (0 = never)</label></div>`;
  After.settings = () => {
    after();
    $('#pin-change').onclick = () => Lock.pinForm(false);
    $('#pin-lock').onclick = () => Lock.lockNow();
    $('#pin-auto').onchange = e => { Store.set('security.autoLockMin', String(Math.max(0, Math.min(240, +e.target.value || 0)))); UI.toast('Saved ✓'); };
    Lock.status().then(s => { if (s.enabled === false) { $('#pin-change').classList.add('hidden'); $('#pin-lock').classList.add('hidden'); $('#pin-state').innerHTML = '<span class="warn">PIN lock is off.</span> Turn it on in Profile.'; return; }
      $('#pin-state').innerHTML = `${s.isDefault ? '<span class="warn">Still the default PIN 0000 - change it.</span> ' : 'Your own PIN is set. '}`
      + (s.encrypted ? 'data/expenses.xlsx and its backups are password protected with the PIN (Excel asks for it).' : s.canEncrypt ? 'The Excel file is protected after the next unlock.' : '<span class="warn">The Excel file itself is not encrypted: install msoffcrypto-tool on the Mac.</span>'); }).catch(() => {});
  };
})();

/* Profile: switch the PIN lock on or off */
(() => {
  const view = Views.profile, after = After.profile || (() => {});
  Views.profile = () => `<div class="panel"><div class="panel-h"><h3>${icon('lock')}PIN lock</h3>
      <label class="switch"><input type="checkbox" id="pin-toggle" ${Lock.enabled ? 'checked' : ''} aria-label="PIN lock"><span></span><b id="pin-onoff">${Lock.enabled ? 'On' : 'Off'}</b></label></div>
      <p class="small muted">${Lock.enabled ? 'The site asks for your PIN, and data/expenses.xlsx and its backups are password protected with it.'
        : '<span class="warn">Off:</span> anyone on your Wi-Fi can open the site, and the Excel file has no password.'}</p></div>` + view();
  After.profile = () => {
    after();
    const t = $('#pin-toggle'); if (!t) return;
    t.onchange = () => { t.checked = Lock.enabled; Lock.enabled ? Lock.offForm() : Lock.onForm(); };
  };
})();
Object.assign(Lock, {
  offForm() {
    UI.modal(`<form id="pof"><div class="modal-h"><h3>Turn off the PIN lock?</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <p class="small warn">Anyone on your Wi-Fi will be able to open your data, and the password is removed from data/expenses.xlsx and its backups.</p>
      <label>Current PIN<input name="pin" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required autofocus></label>
      <div id="po-err" class="small bad" role="alert"></div>
      <button class="btn block pay-due">${icon('lock')}Turn off</button></form>`, d => {
      const f = $('#pof', d);
      f.onsubmit = async e => { e.preventDefault();
        try { const r = await fetch('api/pin/disable', { method: 'POST', body: JSON.stringify({ pin: f.pin.value }) }), j = await r.json();
          if (!r.ok) return ($('#po-err', f).textContent = j.error || 'Could not turn it off');
          if (j.mtime) FileStore.setMtime(j.mtime);
          this.enabled = false; this.setToken(''); $('#btn-lock')?.classList.add('hidden'); UI.close(); render(); UI.toast('PIN lock is off');
        } catch { $('#po-err', f).textContent = "Can't reach the server"; } };
    });
  },
  onForm() {
    UI.modal(`<form id="ponf"><div class="modal-h"><h3>Turn on the PIN lock</h3><button type="button" class="icon-btn" data-close aria-label="Close">${icon('x')}</button></div>
      <p class="small muted">Choose a PIN. It also becomes the password of data/expenses.xlsx and its backups in Excel.</p>
      <div class="row"><label>New PIN (4-8 digits)<input name="new" type="password" inputmode="numeric" pattern="[0-9]{4,8}" maxlength="8" required autofocus></label>
        <label>New PIN again<input name="new2" type="password" inputmode="numeric" pattern="[0-9]*" maxlength="8" required></label></div>
      <div id="pon-err" class="small bad" role="alert"></div>
      <button class="btn primary block">${icon('lock')}Turn on</button></form>`, d => {
      const f = $('#ponf', d);
      f.onsubmit = async e => { e.preventDefault(); const E = $('#pon-err', f);
        if (f.new.value !== f.new2.value) return (E.textContent = "The PINs don't match");
        try { const r = await fetch('api/pin/enable', { method: 'POST', body: JSON.stringify({ new: f.new.value }) }), j = await r.json();
          if (!r.ok) return (E.textContent = j.error || 'Could not turn it on');
          if (j.mtime) FileStore.setMtime(j.mtime);
          this.enabled = true; this.setToken(j.token); $('#btn-lock')?.classList.remove('hidden'); UI.close(); render(); this.showCode(j.recovery);
        } catch { E.textContent = "Can't reach the server"; } };
    });
  },
});
