require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const { createClient } = require('@libsql/client');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const rateLimit = require('express-rate-limit');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const APP_URL = process.env.APP_URL || 'https://rm-by-rillzy-dex.vercel.app';

// ===== TURSO =====
if (!process.env.TURSO_DATABASE_URL || !process.env.TURSO_AUTH_TOKEN) {
  console.warn('⚠️  TURSO env belum diset — DB akan error di production');
}

const db = createClient({
  url: process.env.TURSO_DATABASE_URL || 'file:local.db',
  authToken: process.env.TURSO_AUTH_TOKEN
});

let schemaReady = false;
async function ensureSchema() {
  if (schemaReady) return;
  const tables = [
    `CREATE TABLE IF NOT EXISTS users (id INTEGER PRIMARY KEY AUTOINCREMENT, email TEXT UNIQUE NOT NULL, username TEXT UNIQUE NOT NULL, password TEXT NOT NULL, role TEXT DEFAULT 'user', twofa_secret TEXT, twofa_enabled INTEGER DEFAULT 0, referral_code TEXT UNIQUE, referred_by INTEGER, unsubscribed INTEGER DEFAULT 0, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS presets (id INTEGER PRIMARY KEY AUTOINCREMENT, owner_id INTEGER, name TEXT NOT NULL, desc TEXT, tags TEXT, xml TEXT, duration REAL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS renders (id INTEGER PRIMARY KEY AUTOINCREMENT, preset_id INTEGER, owner_id INTEGER, name TEXT, format TEXT DEFAULT 'mp4', status TEXT DEFAULT 'queued', progress INTEGER DEFAULT 0, file_path TEXT, error TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP, finished_at TEXT)`,
    `CREATE TABLE IF NOT EXISTS market_presets (id INTEGER PRIMARY KEY AUTOINCREMENT, preset_id INTEGER NOT NULL, author_id INTEGER NOT NULL, title TEXT NOT NULL, description TEXT, category TEXT DEFAULT 'general', tags TEXT, price INTEGER DEFAULT 0, downloads INTEGER DEFAULT 0, likes INTEGER DEFAULT 0, published INTEGER DEFAULT 1, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS market_likes (market_id INTEGER NOT NULL, user_id INTEGER NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (market_id, user_id))`,
    `CREATE TABLE IF NOT EXISTS market_comments (id INTEGER PRIMARY KEY AUTOINCREMENT, market_id INTEGER NOT NULL, user_id INTEGER NOT NULL, parent_id INTEGER, rating INTEGER, comment TEXT NOT NULL, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS transactions (id INTEGER PRIMARY KEY AUTOINCREMENT, order_id TEXT UNIQUE NOT NULL, buyer_id INTEGER NOT NULL, seller_id INTEGER NOT NULL, market_id INTEGER, amount INTEGER NOT NULL, platform_fee INTEGER DEFAULT 0, seller_amount INTEGER DEFAULT 0, currency TEXT DEFAULT 'IDR', status TEXT DEFAULT 'pending', paid_at TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS seller_balance (user_id INTEGER PRIMARY KEY, balance INTEGER DEFAULT 0, updated_at TEXT DEFAULT CURRENT_TIMESTAMP)`,
    `CREATE TABLE IF NOT EXISTS purchases (user_id INTEGER NOT NULL, market_id INTEGER NOT NULL, purchased_at TEXT DEFAULT CURRENT_TIMESTAMP, PRIMARY KEY (user_id, market_id))`,
    `CREATE TABLE IF NOT EXISTS plans (id INTEGER PRIMARY KEY AUTOINCREMENT, name TEXT NOT NULL, slug TEXT UNIQUE NOT NULL, price INTEGER NOT NULL, duration_days INTEGER NOT NULL, features TEXT, active INTEGER DEFAULT 1)`,
    `CREATE TABLE IF NOT EXISTS subscriptions (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER NOT NULL, plan_id INTEGER NOT NULL, status TEXT DEFAULT 'active', started_at TEXT DEFAULT CURRENT_TIMESTAMP, expires_at TEXT NOT NULL, transaction_id INTEGER)`,
    `CREATE TABLE IF NOT EXISTS audit_logs (id INTEGER PRIMARY KEY AUTOINCREMENT, user_id INTEGER, action TEXT NOT NULL, target TEXT, target_id INTEGER, ip TEXT, user_agent TEXT, meta TEXT, created_at TEXT DEFAULT CURRENT_TIMESTAMP)`
  ];
  for (const t of tables) await db.execute(t);

  const p = await db.execute('SELECT COUNT(*) as c FROM plans');
  if (p.rows[0].c === 0) {
    await db.execute({ sql: 'INSERT INTO plans (name, slug, price, duration_days, features) VALUES (?, ?, ?, ?, ?)', args: ['Free', 'free', 0, 9999, JSON.stringify(['Akses preset gratis', 'Render 5/menit', 'Maks 10 preset'])] });
    await db.execute({ sql: 'INSERT INTO plans (name, slug, price, duration_days, features) VALUES (?, ?, ?, ?, ?)', args: ['Pro', 'pro', 29000, 30, JSON.stringify(['Semua preset gratis', 'Render 50/menit', 'Preset tak terbatas'])] });
    await db.execute({ sql: 'INSERT INTO plans (name, slug, price, duration_days, features) VALUES (?, ?, ?, ?, ?)', args: ['Premium', 'premium', 79000, 30, JSON.stringify(['Semua fitur Pro', 'Render tak terbatas', 'AI unlimited'])] });
  }
  schemaReady = true;
}

const J = (res, data, status = 200) => res.status(status).json({ ok: true, ...data });
const E = (res, error, status = 400) => res.status(status).json({ ok: false, error });

function sign(user) {
  return jwt.sign({ id: user.id, email: user.email, username: user.username, role: user.role }, SECRET, { expiresIn: process.env.JWT_EXPIRES || '7d' });
}

async function getUser(id) {
  const r = await db.execute({ sql: 'SELECT id, email, username, role, referral_code FROM users WHERE id = ?', args: [id] });
  return r.rows[0] || null;
}

function auth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (!token) return E(res, 'Token tidak ada', 401);
  try { req.user = jwt.verify(token, SECRET); next(); }
  catch (e) { E(res, 'Token tidak valid', 401); }
}

function optAuth(req, res, next) {
  const h = req.headers.authorization || '';
  const token = h.startsWith('Bearer ') ? h.slice(7) : null;
  if (token) { try { req.user = jwt.verify(token, SECRET); } catch {} }
  next();
}

async function audit(req, action, target = null, target_id = null, meta = null) {
  try {
    await db.execute({
      sql: 'INSERT INTO audit_logs (user_id, action, target, target_id, ip, user_agent, meta) VALUES (?, ?, ?, ?, ?, ?, ?)',
      args: [req.user?.id || null, action, target, target_id, req.ip || null, req.headers['user-agent'] || null, meta ? JSON.stringify(meta) : null]
    });
  } catch {}
}

const app = express();
app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(morgan('dev'));

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 20, message: { ok: false, error: 'Terlalu banyak percobaan.' } });
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, message: { ok: false, error: 'Terlalu banyak request.' } });
app.use('/api/', apiLimiter);

// Health check — JANGAN butuh DB
app.get('/api/health', (req, res) => {
  J(res, {
    service: 'Rillzy Dex AM Engine',
    version: '1.0.0',
    platform: 'vercel',
    dbConfigured: Boolean(process.env.TURSO_DATABASE_URL),
    timestamp: new Date().toISOString()
  });
});

// Middleware: ensure schema — dipasang setelah /health
app.use(async (req, res, next) => {
  if (req.path === '/api/health') return next();
  try { await ensureSchema(); next(); }
  catch (e) {
    console.error('Schema error:', e);
    E(res, 'DB error: ' + e.message, 500);
  }
});

// ===== AUTH =====
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const { email, username, password, ref } = req.body || {};
    if (!email || !username || !password) return E(res, 'email, username, password wajib');
    if (password.length < 6) return E(res, 'Password minimal 6 karakter');

    const e1 = await db.execute({ sql: 'SELECT 1 FROM users WHERE email = ?', args: [email] });
    if (e1.rows.length) return E(res, 'Email sudah terdaftar', 409);
    const e2 = await db.execute({ sql: 'SELECT 1 FROM users WHERE username = ?', args: [username] });
    if (e2.rows.length) return E(res, 'Username sudah dipakai', 409);

    const hash = await bcrypt.hash(password, 10);
    const code = username.slice(0, 3).toUpperCase() + crypto.randomBytes(2).toString('hex').toUpperCase();
    const result = await db.execute({
      sql: 'INSERT INTO users (email, username, password, referral_code) VALUES (?, ?, ?, ?)',
      args: [email, username, hash, code]
    });
    const user = await getUser(result.lastInsertRowid);
    const token = sign(user);
    await audit(req, 'auth.register', 'user', user.id);
    J(res, { data: { user, token } }, 201);
  } catch (e) { console.error(e); E(res, e.message, 500); }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { email, password, totp } = req.body || {};
    if (!email || !password) return E(res, 'email & password wajib');
    const r = await db.execute({ sql: 'SELECT * FROM users WHERE email = ?', args: [email] });
    const row = r.rows[0];
    if (!row) return E(res, 'Email tidak terdaftar', 401);

    const match = await bcrypt.compare(password, row.password);
    if (!match) return E(res, 'Password salah', 401);

    if (row.twofa_enabled) {
      if (!totp) return J(res, { data: { needTwofa: true, message: 'Masukkan kode 2FA' } });
      const valid = speakeasy.totp.verify({ secret: row.twofa_secret, encoding: 'base32', token: String(totp).replace(/\s/g, ''), window: 1 });
      if (!valid) return E(res, 'Kode 2FA salah', 401);
    }

    const user = await getUser(row.id);
    const token = sign(user);
    await audit(req, 'auth.login.success', 'user', user.id);
    J(res, { data: { user, token } });
  } catch (e) { console.error(e); E(res, e.message, 500); }
});

app.get('/api/auth/me', auth, async (req, res) => {
  const user = await getUser(req.user.id);
  if (!user) return E(res, 'User tidak ditemukan', 404);
  J(res, { data: user });
});

// ===== PRESETS =====
app.get('/api/presets', optAuth, async (req, res) => {
  try {
    const { search = '', limit = 100, mine } = req.query;
    let sql = 'SELECT * FROM presets WHERE 1=1';
    const args = [];
    if (search) { sql += ' AND (name LIKE ? OR desc LIKE ?)'; args.push(`%${search}%`, `%${search}%`); }
    if (mine === '1' && req.user) { sql += ' AND owner_id = ?'; args.push(req.user.id); }
    sql += ' ORDER BY created_at DESC LIMIT ?';
    args.push(Number(limit));
    const r = await db.execute({ sql, args });
    const data = r.rows.map(row => ({ ...row, tags: row.tags ? JSON.parse(row.tags) : [] }));
    J(res, { total: data.length, data });
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/presets', auth, async (req, res) => {
  try {
    const { name, desc = '', tags = [], xml = null } = req.body || {};
    if (!name) return E(res, 'name wajib');
    const result = await db.execute({
      sql: 'INSERT INTO presets (owner_id, name, desc, tags, xml) VALUES (?, ?, ?, ?, ?)',
      args: [req.user.id, name, desc, JSON.stringify(tags), xml]
    });
    const r = await db.execute({ sql: 'SELECT * FROM presets WHERE id = ?', args: [result.lastInsertRowid] });
    const data = { ...r.rows[0], tags: JSON.parse(r.rows[0].tags || '[]') };
    await audit(req, 'preset.create', 'preset', data.id);
    J(res, { data }, 201);
  } catch (e) { E(res, e.message, 500); }
});

app.get('/api/presets/:id', async (req, res) => {
  try {
    const r = await db.execute({ sql: 'SELECT * FROM presets WHERE id = ?', args: [req.params.id] });
    if (!r.rows.length) return E(res, 'Preset tidak ditemukan', 404);
    const row = r.rows[0];
    J(res, { data: { ...row, tags: row.tags ? JSON.parse(row.tags) : [] } });
  } catch (e) { E(res, e.message, 500); }
});

// ===== MARKET =====
app.get('/api/market', async (req, res) => {
  try {
    const { search = '', limit = 50 } = req.query;
    let sql = `SELECT m.*, u.username AS author FROM market_presets m INNER JOIN users u ON m.author_id = u.id WHERE m.published = 1`;
    const args = [];
    if (search) { sql += ' AND (m.title LIKE ? OR m.description LIKE ?)'; args.push(`%${search}%`, `%${search}%`); }
    sql += ' ORDER BY m.downloads DESC LIMIT ?';
    args.push(Number(limit));
    const r = await db.execute({ sql, args });
    const data = r.rows.map(row => ({ ...row, tags: row.tags ? JSON.parse(row.tags) : [] }));
    J(res, { total: data.length, data });
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/market/publish', auth, async (req, res) => {
  try {
    const { presetId, title, description = '', category = 'general', tags = [], price = 0 } = req.body || {};
    if (!presetId || !title) return E(res, 'presetId & title wajib');
    const p = await db.execute({ sql: 'SELECT * FROM presets WHERE id = ?', args: [presetId] });
    if (!p.rows.length) return E(res, 'Preset tidak ada', 404);
    if (p.rows[0].owner_id !== req.user.id) return E(res, 'Bukan pemilik', 403);
    const result = await db.execute({
      sql: 'INSERT INTO market_presets (preset_id, author_id, title, description, category, tags, price) VALUES (?, ?, ?, ?, ?, ?, ?)',
      args: [presetId, req.user.id, title, description, category, JSON.stringify(tags), price]
    });
    const r = await db.execute({ sql: 'SELECT * FROM market_presets WHERE id = ?', args: [result.lastInsertRowid] });
    J(res, { data: { ...r.rows[0], tags: JSON.parse(r.rows[0].tags || '[]') } }, 201);
  } catch (e) { E(res, e.message, 500); }
});

// ===== AI GENERATOR =====
app.post('/api/ai/generate', auth, async (req, res) => {
  try {
    const { prompt, duration = 5 } = req.body || {};
    if (!prompt) return E(res, 'prompt wajib');
    const p = prompt.toLowerCase();
    const effects = [];
    if (p.includes('glitch')) effects.push({ name: 'Glitch', strength: '0.5' });
    if (p.includes('blur')) effects.push({ name: 'GaussianBlur', radius: '8' });
    if (p.includes('neon') || p.includes('glow')) effects.push({ name: 'Glow', color: '#ff71ce' });
    if (p.includes('zoom')) effects.push({ name: 'Zoom', from: '1.0', to: '1.3' });
    if (!effects.length) effects.push({ name: 'GaussianBlur', radius: '4' });
    const fx = effects.map(e => {
      const params = Object.entries(e).filter(([k]) => k !== 'name').map(([k, v]) => `${k}="${v}"`).join(' ');
      return `    <effect name="${e.name}" ${params}/>`;
    }).join('\n');
    const xml = `<preset name="${prompt.slice(0, 40)}" duration="${duration}">\n  <effects>\n${fx}\n  </effects>\n</preset>`;
    J(res, { data: { xml, mode: 'local' } });
  } catch (e) { E(res, e.message, 500); }
});

// ===== SUBSCRIPTION =====
app.get('/api/subscription/plans', async (req, res) => {
  try {
    const r = await db.execute('SELECT * FROM plans WHERE active = 1');
    const data = r.rows.map(p => ({ ...p, features: p.features ? JSON.parse(p.features) : [] }));
    J(res, { data });
  } catch (e) { E(res, e.message, 500); }
});

// ===== ADMIN =====
app.get('/api/admin/stats', auth, async (req, res) => {
  try {
    if (req.user.role !== 'admin') return E(res, 'Admin required', 403);
    const users = await db.execute('SELECT COUNT(*) as c FROM users');
    const presets = await db.execute('SELECT COUNT(*) as c FROM presets');
    const renders = await db.execute('SELECT COUNT(*) as c FROM renders');
    J(res, { data: { totalUsers: users.rows[0].c, totalPresets: presets.rows[0].c, totalRenders: renders.rows[0].c } });
  } catch (e) { E(res, e.message, 500); }
});

// ===== STATIC FRONTEND =====
app.use(express.static(__dirname, { index: 'index.html' }));

app.use('/api', (req, res) => E(res, 'Endpoint tidak ditemukan', 404));

app.use((err, req, res, next) => {
  console.error('❌ Unhandled:', err);
  E(res, err.message, 500);
});

// ===== EXPORT UNTUK VERCEL =====
module.exports = app;