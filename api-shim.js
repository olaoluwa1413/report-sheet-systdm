/*
 * Connects the page to the Node.js backend.
 * The page was written against a small "database" interface (doc, collection, set, update,
 * delete, onSnapshot) and a "downloads" helper. This file provides both using the REST API
 * in server.js, plus a login box, Backup / Restore / Log out buttons.
 */
(function () {
  'use strict';
  const API = '/api';
  const uid = () => Math.random().toString(36).slice(2, 12) + Date.now().toString(36).slice(-4);

  /* ----- login box ----- */
  let loginPromise = null;
  function login() {
    if (loginPromise) return loginPromise;
    loginPromise = new Promise((resolve) => {
      const box = document.createElement('div');
      box.style.cssText = 'position:fixed;inset:0;z-index:50;background:var(--bg);display:flex;align-items:center;justify-content:center;padding:16px';
      const form = document.createElement('form');
      form.className = 'panel';
      form.style.cssText = 'width:100%;max-width:360px;margin:0';
      const h = document.createElement('h2'); h.textContent = 'Report Sheet System';
      const p = document.createElement('p'); p.className = 'hint'; p.textContent = 'Enter the school password to continue.';
      const f = document.createElement('div'); f.className = 'field';
      const l = document.createElement('label'); l.textContent = 'Password'; l.htmlFor = 'rsPw';
      const i = document.createElement('input'); i.type = 'password'; i.id = 'rsPw'; i.autocomplete = 'current-password'; i.required = true;
      f.append(l, i);
      const msg = document.createElement('p'); msg.className = 'hint'; msg.style.cssText = 'color:#c0392b;min-height:1.4em;margin:8px 0';
      const b = document.createElement('button'); b.className = 'btn pri'; b.type = 'submit'; b.textContent = 'Log in';
      form.append(h, p, f, msg, b); box.append(form); document.body.append(box); i.focus();
      form.addEventListener('submit', async (e) => {
        e.preventDefault(); msg.textContent = '';
        try {
          const r = await fetch(API + '/login', { method: 'POST', credentials: 'same-origin', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ password: i.value }) });
          if (r.ok) { box.remove(); loginPromise = null; resolve(); }
          else msg.textContent = r.status === 429 ? 'Too many tries. Wait ten minutes and try again.' : 'Wrong password.';
        } catch (err) { msg.textContent = 'Cannot reach the server.'; }
      });
    });
    return loginPromise;
  }

  async function req(method, url, body) {
    const r = await fetch(API + url, {
      method, credentials: 'same-origin',
      headers: body !== undefined ? { 'Content-Type': 'application/json' } : {},
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    if (r.status === 401) { await login(); return req(method, url, body); }
    if (!r.ok) { const e = new Error('HTTP ' + r.status); e.code = r.status === 429 ? 'resource_exhausted' : 'unavailable'; throw e; }
    return r.status === 204 ? null : r.json();
  }

  /* ----- database interface (polls the server every 8 seconds) ----- */
  const lists = {};
  let pending = 0;
  const ensure = (col) => lists[col] || (lists[col] = { sig: null, docs: [], subs: new Set(), timer: null });
  async function pull(col) {
    const L = ensure(col);
    const j = await req('GET', '/' + col);
    const sig = JSON.stringify(j.docs);
    if (sig === L.sig) return false;
    L.sig = sig; L.docs = j.docs; return true;
  }
  function sub(col, emit, error) {
    const L = ensure(col);
    const f = () => emit(L);
    L.subs.add(f);
    if (!L.timer) L.timer = setInterval(async () => {
      if (pending > 0 || document.hidden) return;
      try { if (await pull(col)) L.subs.forEach((g) => g()); } catch (e) { /* try again next time */ }
    }, 8000);
    pull(col).then(f, (e) => error && error({ code: 'unavailable', message: String(e) }));
    return () => L.subs.delete(f);
  }
  const meta = { fromCache: false, hasPendingWrites: false };
  const snapOf = (id, data) => ({ id, exists: !!data, data: () => data, metadata: meta });
  async function write(fn) { pending++; try { await fn(); } finally { pending--; } }
  const docRef = (col, id) => ({
    id, path: col + '/' + id,
    set: (d) => write(() => req('PUT', `/${col}/${id}`, d)),
    update: (d) => write(() => req('PATCH', `/${col}/${id}`, d)),
    delete: () => write(() => req('DELETE', `/${col}/${id}`)),
    onSnapshot: (next, err) => sub(col, (L) => { const d = L.docs.find((x) => x.id === id); next(snapOf(id, d && d.data)); }, err),
  });
  const colRef = (col) => ({
    doc: (id) => docRef(col, id || uid()),
    onSnapshot: (next, err) => sub(col, (L) => {
      const docs = L.docs.map((d) => snapOf(d.id, d.data));
      next({ docs, size: docs.length, empty: !docs.length, docChanges: () => [], metadata: meta });
    }, err),
  });
  const db = { doc: (p) => { const [c, i] = p.split('/'); return docRef(c, i); }, collection: colRef };

  /* ----- downloads: a normal browser download ----- */
  const MIME = { html: 'text/html', csv: 'text/csv', json: 'application/json' };
  const downloads = {
    save: async ({ filename, data }) => {
      const ext = String(filename).split('.').pop().toLowerCase();
      const url = URL.createObjectURL(new Blob([data], { type: (MIME[ext] || 'application/octet-stream') + ';charset=utf-8' }));
      const a = document.createElement('a'); a.href = url; a.download = filename; document.body.append(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(url); a.remove(); }, 1500);
      return { status: 'saved' };
    },
  };

  window.claude = { use: async (name) => {
    if (name === 'db') { await req('GET', '/me'); return db; }
    if (name === 'downloads') return downloads;
    return null;
  } };

  /* ----- Backup / Restore / Log out buttons ----- */
  document.addEventListener('DOMContentLoaded', () => {
    const bar = document.querySelector('.classbar'); if (!bar) return;
    const mk = (text, fn) => { const b = document.createElement('button'); b.className = 'btn'; b.textContent = text; b.addEventListener('click', fn); bar.append(b); return b; };
    mk('Backup', async () => {
      try {
        const j = await req('GET', '/export');
        await downloads.save({ filename: 'report-sheets-backup-' + new Date().toISOString().slice(0, 10) + '.json', data: JSON.stringify(j) });
      } catch (e) { alert('Backup failed.'); }
    });
    const file = document.createElement('input'); file.type = 'file'; file.accept = '.json'; file.hidden = true; bar.append(file);
    mk('Restore', () => file.click());
    file.addEventListener('change', async () => {
      if (!file.files[0]) return;
      if (!window.confirm('Restoring replaces ALL current data with the backup. Continue?')) { file.value = ''; return; }
      try { await req('POST', '/import', JSON.parse(await file.files[0].text())); location.reload(); }
      catch (e) { alert('That file is not a valid backup.'); file.value = ''; }
    });
    mk('Log out', async () => { try { await fetch(API + '/logout', { method: 'POST', credentials: 'same-origin' }); } finally { location.reload(); } });
  });
})();
