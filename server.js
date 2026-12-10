'use strict';
/*
 * Report Sheet System - backend
 * Language: JavaScript (Node.js). Web framework: Express. Database: SQLite (one file).
 *
 * Data is stored as JSON documents in a single table: (col, id) -> data.
 * Collections: school, classes, students. Adding a new field to a student, class or school
 * record needs no database change: the front end just saves it.
 */
const express = require('express');
const Database = require('better-sqlite3');
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');

const PORT = Number(process.env.PORT) || 3000;
const HOST = process.env.HOST || '0.0.0.0';
const PASSWORD = process.env.ADMIN_PASSWORD;
if (!PASSWORD || PASSWORD.length < 6) {
  console.error('Set ADMIN_PASSWORD (at least 6 characters) before starting. Example:\n  ADMIN_PASSWORD="my-secret-pass" npm start');
  process.exit(1);
}
const SECRET = process.env.SESSION_SECRET || crypto.createHash('sha256').update('report-sheets:' + PASSWORD).digest('hex');
const SECURE_COOKIE = process.env.COOKIE_SECURE === '1';
const DB_FILE = process.env.DB_FILE || path.join(__dirname, 'data', 'school.db');

fs.mkdirSync(path.dirname(DB_FILE), { recursive: true });
const db = new Database(DB_FILE);
db.pragma('journal_mode = WAL');
db.exec('CREATE TABLE IF NOT EXISTS docs (col TEXT NOT NULL, id TEXT NOT NULL, data TEXT NOT NULL, updated INTEGER NOT NULL, PRIMARY KEY (col, id))');

const COLS = new Set(['school', 'classes', 'students']);
const ID_RE = /^[A-Za-z0-9_.:@+-]{1,200}$/;
const stmt = {
  list: db.prepare('SELECT id, data FROM docs WHERE col = ? ORDER BY id'),
  get: db.prepare('SELECT data FROM docs WHERE col = ? AND id = ?'),
  put: db.prepare('INSERT OR REPLACE INTO docs (col, id, data, updated) VALUES (?, ?, ?, ?)'),
  del: db.prepare('DELETE FROM docs WHERE col = ? AND id = ?'),
  all: db.prepare('SELECT col, id, data FROM docs ORDER BY col, id'),
  wipe: db.prepare('DELETE FROM docs'),
};

/* ---------- login ---------- */
const sign = (v) => crypto.createHmac('sha256', SECRET).update(v).digest('hex');
const sha = (v) => crypto.createHash('sha256').update(String(v)).digest();
function makeToken() { const exp = Date.now() + 14 * 24 * 3600 * 1000; return exp + '.' + sign(String(exp)); }
function validToken(t) {
  if (!t || typeof t !== 'string') return false;
  const [exp, sig] = t.split('.');
  if (!exp || !sig || Number(exp) < Date.now()) return false;
  const a = Buffer.from(sign(exp)), b = Buffer.from(sig);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
function cookies(req) {
  const out = {};
  for (const part of (req.headers.cookie || '').split(';')) {
    const i = part.indexOf('=');
    if (i > 0) out[part.slice(0, i).trim()] = decodeURIComponent(part.slice(i + 1).trim());
  }
  return out;
}
const attempts = new Map(); // ip -> {n, reset}
function tooMany(ip) {
  const now = Date.now(), a = attempts.get(ip);
  if (!a || a.reset < now) { attempts.set(ip, { n: 0, reset: now + 10 * 60 * 1000 }); return false; }
  return a.n >= 8;
}
const requireLogin = (req, res, next) => validToken(cookies(req).rs_token) ? next() : res.status(401).json({ error: 'login_required' });

/* ---------- helpers ---------- */
const isObj = (v) => v && typeof v === 'object' && !Array.isArray(v);
function merge(a, b) {
  for (const k of Object.keys(b)) {
    if (k === '__proto__' || k === 'constructor' || k === 'prototype') continue;
    if (isObj(b[k])) a[k] = merge(isObj(a[k]) ? a[k] : {}, b[k]);
    else a[k] = b[k];
  }
  return a;
}
function checkParams(req, res, next) {
  if (!COLS.has(req.params.col)) return res.status(404).json({ error: 'unknown_collection' });
  if (req.params.id !== undefined && !ID_RE.test(req.params.id)) return res.status(400).json({ error: 'bad_id' });
  next();
}

/* ---------- app ---------- */
const app = express();
app.disable('x-powered-by');
app.set('trust proxy', 1);
app.use((req, res, next) => {
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'same-origin');
  res.setHeader('Content-Security-Policy', "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; font-src https://fonts.gstatic.com; img-src 'self' data:; connect-src 'self'; frame-ancestors 'none'");
  next();
});
app.use(express.json({ limit: '25mb' }));

app.get('/healthz', (req, res) => res.json({ ok: true }));

app.post('/api/login', (req, res) => {
  if (tooMany(req.ip)) return res.status(429).json({ error: 'too_many_attempts' });
  const pw = req.body && req.body.password;
  const ok = typeof pw === 'string' && crypto.timingSafeEqual(sha(pw), sha(PASSWORD));
  if (!ok) { attempts.get(req.ip).n++; return res.status(401).json({ error: 'wrong_password' }); }
  attempts.delete(req.ip);
  res.setHeader('Set-Cookie', `rs_token=${makeToken()}; HttpOnly; SameSite=Lax; Path=/; Max-Age=${14 * 24 * 3600}${SECURE_COOKIE ? '; Secure' : ''}`);
  res.json({ ok: true });
});
app.post('/api/logout', (req, res) => {
  res.setHeader('Set-Cookie', `rs_token=; HttpOnly; SameSite=Lax; Path=/; Max-Age=0${SECURE_COOKIE ? '; Secure' : ''}`);
  res.json({ ok: true });
});

app.use('/api', requireLogin);
app.get('/api/me', (req, res) => res.json({ ok: true }));

app.get('/api/export', (req, res) => {
  const docs = stmt.all.all().map((r) => ({ col: r.col, id: r.id, data: JSON.parse(r.data) }));
  res.setHeader('Content-Disposition', `attachment; filename="report-sheets-backup-${new Date().toISOString().slice(0, 10)}.json"`);
  res.json({ version: 1, exported: new Date().toISOString(), docs });
});
app.post('/api/import', (req, res) => {
  const docs = req.body && req.body.docs;
  if (!Array.isArray(docs)) return res.status(400).json({ error: 'bad_backup' });
  for (const d of docs) if (!d || !COLS.has(d.col) || !ID_RE.test(String(d.id)) || !isObj(d.data)) return res.status(400).json({ error: 'bad_backup' });
  const now = Date.now();
  db.transaction(() => { stmt.wipe.run(); for (const d of docs) stmt.put.run(d.col, String(d.id), JSON.stringify(d.data), now); })();
  res.json({ ok: true, restored: docs.length });
});

app.get('/api/:col', checkParams, (req, res) => {
  res.json({ docs: stmt.list.all(req.params.col).map((r) => ({ id: r.id, data: JSON.parse(r.data) })) });
});
app.get('/api/:col/:id', checkParams, (req, res) => {
  const r = stmt.get.get(req.params.col, req.params.id);
  if (!r) return res.status(404).json({ error: 'not_found' });
  res.json({ id: req.params.id, data: JSON.parse(r.data) });
});
app.put('/api/:col/:id', checkParams, (req, res) => {
  if (!isObj(req.body)) return res.status(400).json({ error: 'body_must_be_object' });
  stmt.put.run(req.params.col, req.params.id, JSON.stringify(req.body), Date.now());
  res.json({ ok: true });
});
app.patch('/api/:col/:id', checkParams, (req, res) => {
  if (!isObj(req.body)) return res.status(400).json({ error: 'body_must_be_object' });
  const apply = db.transaction(() => {
    const r = stmt.get.get(req.params.col, req.params.id);
    if (!r) return false;
    stmt.put.run(req.params.col, req.params.id, JSON.stringify(merge(JSON.parse(r.data), req.body)), Date.now());
    return true;
  });
  if (!apply()) return res.status(404).json({ error: 'not_found' });
  res.json({ ok: true });
});
app.delete('/api/:col/:id', checkParams, (req, res) => {
  stmt.del.run(req.params.col, req.params.id);
  res.status(204).end();
});

app.use('/api', (req, res) => res.status(404).json({ error: 'not_found' }));
app.use(express.static(path.join(__dirname, 'public')));
app.use((err, req, res, next) => {
  if (err && err.type === 'entity.parse.failed') return res.status(400).json({ error: 'bad_json' });
  console.error(err);
  res.status(500).json({ error: 'server_error' });
});

app.listen(PORT, HOST, () => console.log(`Report Sheet System running at http://localhost:${PORT}  (database: ${DB_FILE})`));
