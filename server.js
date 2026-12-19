require('dotenv').config();
const express = require('express');
const cors = require('cors');
const morgan = require('morgan');
const path = require('path');
const http = require('http');
const fs = require('fs');
const crypto = require('crypto');
const bcrypt = require('bcryptjs');
const jwt = require('jsonwebtoken');
const Database = require('better-sqlite3');
const multer = require('multer');
const archiver = require('archiver');
const unzipper = require('unzipper');
const speakeasy = require('speakeasy');
const QRCode = require('qrcode');
const rateLimit = require('express-rate-limit');
const WebSocket = require('ws');

const SECRET = process.env.JWT_SECRET || 'dev-secret-change-me';
const APP_URL = process.env.APP_URL || 'http://localhost:3000';

// ===== DATABASE =====
const db = new Database(path.join(__dirname, 'rillzy.db'));
db.pragma('journal_mode = WAL');
db.pragma('foreign_keys = ON');

db.exec(`
CREATE TABLE IF NOT EXISTS users (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  email TEXT UNIQUE NOT NULL,
  username TEXT UNIQUE NOT NULL,
  password TEXT NOT NULL,
  role TEXT DEFAULT 'user',
  twofa_secret TEXT,
  twofa_enabled INTEGER DEFAULT 0,
  google_id TEXT UNIQUE,
  avatar TEXT,
  referral_code TEXT UNIQUE,
  referred_by INTEGER,
  unsubscribed INTEGER DEFAULT 0,
  unsub_token TEXT UNIQUE,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  owner_id INTEGER,
  name TEXT NOT NULL,
  desc TEXT,
  tags TEXT,
  xml TEXT,
  duration REAL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS renders (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  preset_id INTEGER,
  owner_id INTEGER,
  name TEXT,
  format TEXT DEFAULT 'mp4',
  status TEXT DEFAULT 'queued',
  progress INTEGER DEFAULT 0,
  file_path TEXT,
  error TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  finished_at DATETIME
);
CREATE TABLE IF NOT EXISTS password_resets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token TEXT UNIQUE NOT NULL,
  expires_at DATETIME NOT NULL,
  used INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS backup_codes (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  code_hash TEXT NOT NULL,
  used INTEGER DEFAULT 0
);
CREATE TABLE IF NOT EXISTS audit_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER,
  action TEXT NOT NULL,
  target TEXT,
  target_id INTEGER,
  ip TEXT,
  user_agent TEXT,
  meta TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS rooms (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  owner_id INTEGER NOT NULL,
  data BLOB,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS room_members (
  room_id TEXT NOT NULL,
  user_id INTEGER NOT NULL,
  role TEXT DEFAULT 'editor',
  PRIMARY KEY (room_id, user_id)
);
CREATE TABLE IF NOT EXISTS market_presets (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  preset_id INTEGER NOT NULL,
  author_id INTEGER NOT NULL,
  title TEXT NOT NULL,
  description TEXT,
  category TEXT DEFAULT 'general',
  tags TEXT,
  price INTEGER DEFAULT 0,
  downloads INTEGER DEFAULT 0,
  likes INTEGER DEFAULT 0,
  published INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS market_likes (
  market_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (market_id, user_id)
);
CREATE TABLE IF NOT EXISTS market_comments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  market_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  parent_id INTEGER,
  rating INTEGER,
  comment TEXT NOT NULL,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS transactions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  order_id TEXT UNIQUE NOT NULL,
  buyer_id INTEGER NOT NULL,
  seller_id INTEGER NOT NULL,
  market_id INTEGER,
  amount INTEGER NOT NULL,
  platform_fee INTEGER DEFAULT 0,
  seller_amount INTEGER DEFAULT 0,
  currency TEXT DEFAULT 'IDR',
  status TEXT DEFAULT 'pending',
  provider TEXT,
  provider_ref TEXT,
  paid_at DATETIME,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS seller_balance (
  user_id INTEGER PRIMARY KEY,
  balance INTEGER DEFAULT 0,
  updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS purchases (
  user_id INTEGER NOT NULL,
  market_id INTEGER NOT NULL,
  purchased_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (user_id, market_id)
);
CREATE TABLE IF NOT EXISTS referrals (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL,
  referee_id INTEGER UNIQUE NOT NULL,
  code TEXT NOT NULL,
  signed_up_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS commissions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  referrer_id INTEGER NOT NULL,
  referee_id INTEGER NOT NULL,
  transaction_id INTEGER,
  amount INTEGER NOT NULL,
  rate INTEGER DEFAULT 20,
  status TEXT DEFAULT 'pending',
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS plans (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL,
  slug TEXT UNIQUE NOT NULL,
  price INTEGER NOT NULL,
  duration_days INTEGER NOT NULL,
  features TEXT,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS subscriptions (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  plan_id INTEGER NOT NULL,
  status TEXT DEFAULT 'active',
  started_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  expires_at DATETIME NOT NULL,
  transaction_id INTEGER
);
CREATE TABLE IF NOT EXISTS experiments (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  variants TEXT NOT NULL,
  active INTEGER DEFAULT 1,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS experiment_assignments (
  experiment_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  variant TEXT NOT NULL,
  assigned_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  PRIMARY KEY (experiment_id, user_id)
);
CREATE TABLE IF NOT EXISTS experiment_events (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  experiment_id INTEGER NOT NULL,
  user_id INTEGER,
  variant TEXT NOT NULL,
  event TEXT NOT NULL,
  meta TEXT,
  created_at DATETIME DEFAULT CURRENT_TIMESTAMP
);
CREATE TABLE IF NOT EXISTS campaigns (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT UNIQUE NOT NULL,
  trigger TEXT NOT NULL,
  delay_hours INTEGER DEFAULT 0,
  subject TEXT NOT NULL,
  html TEXT NOT NULL,
  active INTEGER DEFAULT 1
);
CREATE TABLE IF NOT EXISTS campaign_logs (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  campaign_id INTEGER NOT NULL,
  user_id INTEGER NOT NULL,
  sent_at DATETIME DEFAULT CURRENT_TIMESTAMP,
  status TEXT DEFAULT 'sent',
  UNIQUE(campaign_id, user_id)
);
CREATE TABLE IF NOT EXISTS device_tokens (
  id INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id INTEGER NOT NULL,
  token TEXT NOT NULL,
  platform TEXT DEFAULT 'web',
  UNIQUE(user_id, token)
);
CREATE TABLE IF NOT EXISTS onboarding_progress (
  user_id INTEGER PRIMARY KEY,
  steps_done TEXT DEFAULT '[]',
  completed_at DATETIME,
  dismissed INTEGER DEFAULT 0
);
`);

// Seed plans
if (db.prepare('SELECT COUNT(*) c FROM plans').get().c === 0) {
  const stmt = db.prepare('INSERT INTO plans (name, slug, price, duration_days, features) VALUES (?, ?, ?, ?, ?)');
  stmt.run('Free', 'free', 0, 9999, JSON.stringify(['Akses preset gratis', 'Render 5/menit', 'Maks 10 preset']));
  stmt.run('Pro', 'pro', 29000, 30, JSON.stringify(['Semua preset gratis', 'Render 50/menit', 'Preset tak terbatas', 'Tanpa watermark']));
  stmt.run('Premium', 'premium', 79000, 30, JSON.stringify(['Semua fitur Pro', 'Render tak terbatas', 'Priority queue', 'Support 24/7', 'AI unlimited']));
}

// ===== HELPERS =====
const J = (res, data, status = 200) => res.status(status).json({ ok: true, ...data });
const E = (res, error, status = 400) => res.status(status).json({ ok: false, error });

function sign(user) {
  return jwt.sign({ id: user.id, email: user.email, username: user.username, role: user.role }, SECRET, { expiresIn: process.env.JWT_EXPIRES || '7d' });
}

function getUser(id) {
  return db.prepare('SELECT id, email, username, role, avatar, referral_code FROM users WHERE id = ?').get(id);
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

function requireAdmin(req, res, next) {
  auth(req, res, () => {
    if (req.user.role !== 'admin') return E(res, 'Akses admin diperlukan', 403);
    next();
  });
}

function audit(req, action, target = null, target_id = null, meta = null) {
  try {
    db.prepare('INSERT INTO audit_logs (user_id, action, target, target_id, ip, user_agent, meta) VALUES (?, ?, ?, ?, ?, ?, ?)').run(
      req.user?.id || null, action, target, target_id,
      req.ip || req.headers['x-forwarded-for'] || null,
      req.headers['user-agent'] || null,
      meta ? JSON.stringify(meta) : null
    );
  } catch {}
}

function generateReferralCode(username) {
  const base = username.slice(0, 3).toUpperCase().replace(/[^A-Z]/g, 'X');
  return base + crypto.randomBytes(2).toString('hex').toUpperCase();
}

const AFFILIATE_TIERS = [
  { name: 'Bronze', minReferrals: 0, rate: 20, badge: '🥉' },
  { name: 'Silver', minReferrals: 10, rate: 25, badge: '🥈' },
  { name: 'Gold', minReferrals: 25, rate: 30, badge: '🥇' },
  { name: 'Platinum', minReferrals: 50, rate: 35, badge: '💎' }
];

function getUserTier(userId) {
  const count = db.prepare('SELECT COUNT(*) c FROM referrals WHERE referrer_id = ?').get(userId).c;
  const tier = AFFILIATE_TIERS.filter(t => count >= t.minReferrals).pop() || AFFILIATE_TIERS[0];
  const next = AFFILIATE_TIERS.find(t => t.minReferrals > count);
  return { ...tier, referralCount: count, next: next ? { ...next, referralsNeeded: next.minReferrals - count } : null };
}

// ===== MAILER =====
let mailerTransport = null;
try {
  if (process.env.SMTP_HOST) {
    const nodemailer = require('nodemailer');
    mailerTransport = nodemailer.createTransport({
      host: process.env.SMTP_HOST,
      port: Number(process.env.SMTP_PORT) || 587,
      secure: process.env.SMTP_SECURE === 'true',
      auth: { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS }
    });
  }
} catch {}

async function sendMail({ to, subject, html }) {
  if (!mailerTransport) {
    console.log('📧 [DEMO EMAIL]', to, '|', subject);
    return { demo: true };
  }
  return mailerTransport.sendMail({
    from: process.env.SMTP_FROM || process.env.SMTP_USER,
    to, subject, html
  });
}

// ===== APP =====
const app = express();
const server = http.createServer(app);

app.use(cors());
app.use(express.json({ limit: '20mb' }));
app.use(morgan('dev'));

// Rate limiters
const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 10, message: { ok: false, error: 'Terlalu banyak percobaan. Coba lagi nanti.' } });
const apiLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 300, message: { ok: false, error: 'Terlalu banyak request.' } });
const renderLimiter = rateLimit({ windowMs: 60 * 1000, max: 20, message: { ok: false, error: 'Terlalu banyak render.' } });

app.use('/api/', apiLimiter);

// ===== AUTH ROUTES =====
app.post('/api/auth/register', authLimiter, async (req, res) => {
  try {
    const { email, username, password, ref } = req.body || {};
    if (!email || !username || !password) return E(res, 'email, username, password wajib');
    if (password.length < 6) return E(res, 'Password minimal 6 karakter');
    if (db.prepare('SELECT 1 FROM users WHERE email = ?').get(email)) return E(res, 'Email sudah terdaftar', 409);
    if (db.prepare('SELECT 1 FROM users WHERE username = ?').get(username)) return E(res, 'Username sudah dipakai', 409);

    const hash = await bcrypt.hash(password, 10);
    const code = generateReferralCode(username);
    const info = db.prepare('INSERT INTO users (email, username, password, referral_code) VALUES (?, ?, ?, ?)').run(email, username, hash, code);
    const user = getUser(info.lastInsertRowid);

    if (ref) {
      const referrer = db.prepare('SELECT id FROM users WHERE referral_code = ?').get(ref);
      if (referrer && referrer.id !== user.id) {
        try {
          db.prepare('INSERT INTO referrals (referrer_id, referee_id, code) VALUES (?, ?, ?)').run(referrer.id, user.id, ref);
          db.prepare('UPDATE users SET referred_by = ? WHERE id = ?').run(referrer.id, user.id);
        } catch {}
      }
    }

    const token = sign(user);
    audit(req, 'auth.register', 'user', user.id);
    J(res, { data: { user, token } }, 201);
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/auth/login', authLimiter, async (req, res) => {
  try {
    const { email, password, totp, backupCode } = req.body || {};
    if (!email || !password) return E(res, 'email & password wajib');

    const row = db.prepare('SELECT * FROM users WHERE email = ?').get(email);
    if (!row) return E(res, 'Email tidak terdaftar', 401);

    const match = await bcrypt.compare(password, row.password);
    if (!match) return E(res, 'Password salah', 401);

    if (row.twofa_enabled) {
      if (!totp && !backupCode) {
        return J(res, { data: { needTwofa: true, message: 'Masukkan kode 6 digit atau backup code' } });
      }
      let valid = false;
      if (backupCode) {
        const codes = db.prepare('SELECT id, code_hash FROM backup_codes WHERE user_id = ? AND used = 0').all(row.id);
        for (const c of codes) {
          if (await bcrypt.compare(String(backupCode).trim().toUpperCase(), c.code_hash)) {
            db.prepare('UPDATE backup_codes SET used = 1 WHERE id = ?').run(c.id);
            valid = true;
            break;
          }
        }
      } else if (totp) {
        valid = speakeasy.totp.verify({ secret: row.twofa_secret, encoding: 'base32', token: String(totp).replace(/\s/g, ''), window: 1 });
      }
      if (!valid) return E(res, 'Kode 2FA salah', 401);
    }

    const user = getUser(row.id);
    const token = sign(user);
    audit(req, 'auth.login.success', 'user', user.id);
    J(res, { data: { user, token } });
  } catch (e) { E(res, e.message, 500); }
});

app.get('/api/auth/me', auth, (req, res) => {
  const user = getUser(req.user.id);
  if (!user) return E(res, 'User tidak ditemukan', 404);
  J(res, { data: user });
});

app.post('/api/auth/forgot-password', authLimiter, async (req, res) => {
  try {
    const { email } = req.body || {};
    if (!email) return E(res, 'Email wajib');
    const row = db.prepare('SELECT id, username FROM users WHERE email = ?').get(email);
    if (!row) return J(res, { message: 'Jika email terdaftar, link reset telah dikirim.' });

    db.prepare('DELETE FROM password_resets WHERE user_id = ?').run(row.id);
    const token = crypto.randomBytes(32).toString('hex');
    const expiresAt = new Date(Date.now() + 30 * 60 * 1000).toISOString().replace('T', ' ').slice(0, 19);
    db.prepare('INSERT INTO password_resets (user_id, token, expires_at) VALUES (?, ?, ?)').run(row.id, token, expiresAt);

    const resetUrl = `${APP_URL}/reset-password.html?token=${token}`;
    await sendMail({
      to: email,
      subject: 'Reset Password — Rillzy Dex',
      html: `<h2>Halo ${row.username}</h2><p>Klik link berikut untuk reset password (berlaku 30 menit):</p><p><a href="${resetUrl}">${resetUrl}</a></p>`
    });
    console.log('🔑 Reset URL:', resetUrl);
    J(res, { message: 'Jika email terdaftar, link reset telah dikirim.' });
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/auth/reset-password', async (req, res) => {
  try {
    const { token, password } = req.body || {};
    if (!token || !password) return E(res, 'token & password wajib');
    if (password.length < 6) return E(res, 'Password minimal 6 karakter');

    const reset = db.prepare("SELECT * FROM password_resets WHERE token = ? AND used = 0 AND expires_at > datetime('now')").get(token);
    if (!reset) return E(res, 'Token tidak valid atau kadaluarsa');

    const hash = await bcrypt.hash(password, 10);
    db.prepare('UPDATE users SET password = ? WHERE id = ?').run(hash, reset.user_id);
    db.prepare('UPDATE password_resets SET used = 1 WHERE id = ?').run(reset.id);
    J(res, { message: 'Password berhasil diganti. Silakan login.' });
  } catch (e) { E(res, e.message, 500); }
});

// ===== 2FA ROUTES =====
app.post('/api/2fa/setup', auth, async (req, res) => {
  try {
    const secret = speakeasy.generateSecret({ name: `Rillzy Dex (${req.user.username})`, issuer: 'Rillzy Dex', length: 32 });
    db.prepare('UPDATE users SET twofa_secret = ?, twofa_enabled = 0 WHERE id = ?').run(secret.base32, req.user.id);
    const qr = await QRCode.toDataURL(secret.otpauth_url);
    J(res, { data: { secret: secret.base32, qr, otpauth_url: secret.otpauth_url } });
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/2fa/verify', auth, async (req, res) => {
  try {
    const { code } = req.body || {};
    if (!code) return E(res, 'Kode wajib');
    const row = db.prepare('SELECT twofa_secret FROM users WHERE id = ?').get(req.user.id);
    if (!row?.twofa_secret) return E(res, 'Belum setup 2FA');
    const valid = speakeasy.totp.verify({ secret: row.twofa_secret, encoding: 'base32', token: String(code).replace(/\s/g, ''), window: 1 });
    if (!valid) return E(res, 'Kode salah', 401);

    db.prepare('UPDATE users SET twofa_enabled = 1 WHERE id = ?').run(req.user.id);

    const codes = [];
    for (let i = 0; i < 8; i++) {
      const raw = crypto.randomBytes(4).toString('hex').toUpperCase();
      codes.push(`${raw.slice(0, 4)}-${raw.slice(4, 8)}`);
    }
    const hashed = await Promise.all(codes.map(c => bcrypt.hash(c, 10)));
    db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(req.user.id);
    const stmt = db.prepare('INSERT INTO backup_codes (user_id, code_hash) VALUES (?, ?)');
    hashed.forEach(h => stmt.run(req.user.id, h));

    audit(req, '2fa.enabled', 'user', req.user.id);
    J(res, { message: '2FA aktif! Simpan backup codes.', data: { backupCodes: codes } });
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/2fa/disable', auth, (req, res) => {
  try {
    const { code } = req.body || {};
    const row = db.prepare('SELECT twofa_secret, twofa_enabled FROM users WHERE id = ?').get(req.user.id);
    if (!row?.twofa_enabled) return E(res, '2FA tidak aktif');
    const valid = speakeasy.totp.verify({ secret: row.twofa_secret, encoding: 'base32', token: String(code || '').replace(/\s/g, ''), window: 1 });
    if (!valid) return E(res, 'Kode salah', 401);
    db.prepare('UPDATE users SET twofa_secret = NULL, twofa_enabled = 0 WHERE id = ?').run(req.user.id);
    db.prepare('DELETE FROM backup_codes WHERE user_id = ?').run(req.user.id);
    J(res, { message: '2FA dinonaktifkan' });
  } catch (e) { E(res, e.message, 500); }
});

app.get('/api/2fa/status', auth, (req, res) => {
  const row = db.prepare('SELECT twofa_enabled FROM users WHERE id = ?').get(req.user.id);
  const remaining = db.prepare('SELECT COUNT(*) c FROM backup_codes WHERE user_id = ? AND used = 0').get(req.user.id).c;
  J(res, { data: { enabled: Boolean(row?.twofa_enabled), backupRemaining: remaining } });
});

// ===== PRESETS ROUTES =====
app.get('/api/presets', optAuth, (req, res) => {
  const { search = '', tag = '', limit = 100, mine } = req.query;
  let sql = 'SELECT * FROM presets WHERE 1=1';
  const params = [];
  if (search) { sql += ' AND (name LIKE ? OR desc LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  if (tag) { sql += ' AND tags LIKE ?'; params.push(`%${tag}%`); }
  if (mine === '1' && req.user) { sql += ' AND owner_id = ?'; params.push(req.user.id); }
  sql += ' ORDER BY created_at DESC LIMIT ?';
  params.push(Number(limit));
  const data = db.prepare(sql).all(...params).map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] }));
  J(res, { total: data.length, data });
});

app.get('/api/presets/:id', optAuth, (req, res) => {
  const row = db.prepare('SELECT * FROM presets WHERE id = ?').get(req.params.id);
  if (!row) return E(res, 'Preset tidak ditemukan', 404);
  J(res, { data: { ...row, tags: row.tags ? JSON.parse(row.tags) : [] } });
});

app.post('/api/presets', auth, (req, res) => {
  const { name, desc = '', tags = [], xml = null, duration = null } = req.body || {};
  if (!name) return E(res, 'Field "name" wajib');
  const info = db.prepare('INSERT INTO presets (owner_id, name, desc, tags, xml, duration) VALUES (?, ?, ?, ?, ?, ?)').run(req.user.id, name, desc, JSON.stringify(tags), xml, duration);
  audit(req, 'preset.create', 'preset', info.lastInsertRowid, { name });
  const row = db.prepare('SELECT * FROM presets WHERE id = ?').get(info.lastInsertRowid);
  J(res, { data: { ...row, tags: JSON.parse(row.tags || '[]') } }, 201);
});

app.put('/api/presets/:id', auth, (req, res) => {
  const cur = db.prepare('SELECT * FROM presets WHERE id = ?').get(req.params.id);
  if (!cur) return E(res, 'Preset tidak ditemukan', 404);
  if (cur.owner_id !== req.user.id && req.user.role !== 'admin') return E(res, 'Bukan pemilik preset', 403);

  const { name, desc, tags, xml, duration } = req.body || {};
  db.prepare('UPDATE presets SET name = ?, desc = ?, tags = ?, xml = ?, duration = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?').run(
    name ?? cur.name, desc ?? cur.desc, JSON.stringify(tags ?? (cur.tags ? JSON.parse(cur.tags) : [])), xml ?? cur.xml, duration ?? cur.duration, req.params.id
  );
  audit(req, 'preset.update', 'preset', Number(req.params.id));
  const updated = db.prepare('SELECT * FROM presets WHERE id = ?').get(req.params.id);
  J(res, { data: { ...updated, tags: JSON.parse(updated.tags || '[]') } });
});

app.delete('/api/presets/:id', auth, (req, res) => {
  const cur = db.prepare('SELECT * FROM presets WHERE id = ?').get(req.params.id);
  if (!cur) return E(res, 'Preset tidak ditemukan', 404);
  if (cur.owner_id !== req.user.id && req.user.role !== 'admin') return E(res, 'Bukan pemilik preset', 403);
  db.prepare('DELETE FROM presets WHERE id = ?').run(req.params.id);
  audit(req, 'preset.delete', 'preset', Number(req.params.id));
  J(res, {});
});

// ===== UPLOAD PRESET =====
const uploadStorage = multer.diskStorage({
  destination: (req, file, cb) => {
    const dir = path.join(__dirname, 'uploads');
    if (!fs.existsSync(dir)) fs.mkdirSync(dir, { recursive: true });
    cb(null, dir);
  },
  filename: (req, file, cb) => cb(null, Date.now() + '-' + file.originalname.replace(/[^a-z0-9.\-_]/gi, '_'))
});
const upload = multer({ storage: uploadStorage, limits: { fileSize: 10 * 1024 * 1024 } });

app.post('/api/upload/preset', auth, upload.single('file'), (req, res) => {
  try {
    if (!req.file) return E(res, 'File wajib diupload');
    const { name = req.file.originalname, desc = '', tags = '' } = req.body;
    const tagArr = tags ? tags.split(',').map(s => s.trim()).filter(Boolean) : [];
    const info = db.prepare('INSERT INTO presets (owner_id, name, desc, tags) VALUES (?, ?, ?, ?)').run(req.user.id, name, desc, JSON.stringify(tagArr));
    const row = db.prepare('SELECT * FROM presets WHERE id = ?').get(info.lastInsertRowid);
    J(res, { data: { ...row, tags: JSON.parse(row.tags || '[]') } });
  } catch (e) { E(res, e.message, 500); }
});

// ===== RENDER =====
app.post('/api/render', renderLimiter, optAuth, async (req, res) => {
  try {
    const { xml, name = 'preset', format = 'mp4', presetId = null } = req.body || {};
    if (!xml) return E(res, 'Field "xml" wajib');
    const info = db.prepare('INSERT INTO renders (preset_id, owner_id, name, format, status) VALUES (?, ?, ?, ?, ?)').run(presetId, req.user?.id || null, name, format, 'running');
    const renderId = info.lastInsertRowid;
    J(res, { data: { renderId, status: 'running' } });

    // Simulate async render
    (async () => {
      const stages = [20, 40, 60, 80, 100];
      for (const p of stages) {
        await new Promise(r => setTimeout(r, 400));
        db.prepare('UPDATE renders SET progress = ? WHERE id = ?').run(p, renderId);
        broadcastRender(renderId, p, p === 100 ? 'done' : 'running');
      }
      db.prepare("UPDATE renders SET status = 'done', progress = 100, file_path = ?, finished_at = CURRENT_TIMESTAMP WHERE id = ?").run(`${name}.${format}`, renderId);
      broadcastRender(renderId, 100, 'done');
    })();
  } catch (e) { E(res, e.message, 500); }
});

app.get('/api/render/:id', optAuth, (req, res) => {
  const job = db.prepare('SELECT * FROM renders WHERE id = ?').get(req.params.id);
  if (!job) return E(res, 'Job tidak ditemukan', 404);
  J(res, { data: job });
});

// ===== MARKETPLACE =====
app.get('/api/market', (req, res) => {
  const { search = '', category = '', sort = 'downloads', limit = 50 } = req.query;
  let sql = `SELECT m.*, u.username AS author,
    (SELECT AVG(rating) FROM market_comments WHERE market_id=m.id AND rating IS NOT NULL) AS rating_avg,
    (SELECT COUNT(*) FROM market_comments WHERE market_id=m.id AND rating IS NOT NULL) AS rating_count
    FROM market_presets m INNER JOIN users u ON m.author_id = u.id WHERE m.published = 1`;
  const params = [];
  if (search) { sql += ' AND (m.title LIKE ? OR m.description LIKE ?)'; params.push(`%${search}%`, `%${search}%`); }
  if (category) { sql += ' AND m.category = ?'; params.push(category); }
  sql += sort === 'likes' ? ' ORDER BY m.likes DESC' : ' ORDER BY m.downloads DESC';
  sql += ' LIMIT ?'; params.push(Number(limit));
  const data = db.prepare(sql).all(...params).map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] }));
  J(res, { total: data.length, data });
});

app.get('/api/market/trending', (req, res) => {
  const { limit = 20 } = req.query;
  const rows = db.prepare(`SELECT m.*, u.username AS author FROM market_presets m INNER JOIN users u ON m.author_id = u.id WHERE m.published = 1 LIMIT 200`).all();
  rows.forEach(r => {
    const days = (Date.now() - new Date(r.created_at).getTime()) / 86400000;
    r.trending_score = r.downloads * 1 + r.likes * 3 + 100 * Math.exp(-days / 7);
  });
  rows.sort((a, b) => b.trending_score - a.trending_score);
  J(res, { data: rows.slice(0, Number(limit)).map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] })) });
});

app.get('/api/market/recommended', optAuth, (req, res) => {
  const userId = req.user?.id || null;
  if (!userId) {
    const rows = db.prepare(`SELECT m.*, u.username AS author FROM market_presets m INNER JOIN users u ON m.author_id = u.id WHERE m.published = 1 ORDER BY (m.downloads + m.likes * 3) DESC LIMIT 10`).all();
    return J(res, { data: rows.map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] })) });
  }
  const favCats = db.prepare(`
    SELECT category, COUNT(*) c FROM (
      SELECT m.category FROM purchases p INNER JOIN market_presets m ON p.market_id = m.id WHERE p.user_id = ?
      UNION ALL
      SELECT m.category FROM market_likes l INNER JOIN market_presets m ON l.market_id = m.id WHERE l.user_id = ?
    ) WHERE category IS NOT NULL GROUP BY category ORDER BY c DESC LIMIT 3
  `).all(userId, userId).map(r => r.category);

  const excluded = db.prepare(`SELECT market_id FROM purchases WHERE user_id = ? UNION SELECT market_id FROM market_likes WHERE user_id = ?`).all(userId, userId).map(r => r.market_id);
  const excludedIds = excluded.length ? excluded.join(',') : '0';
  const categoryFilter = favCats.length ? `AND m.category IN (${favCats.map(() => '?').join(',')})` : '';
  const rows = db.prepare(`
    SELECT m.*, u.username AS author FROM market_presets m INNER JOIN users u ON m.author_id = u.id
    WHERE m.published = 1 AND m.id NOT IN (${excludedIds}) AND m.author_id != ? ${categoryFilter}
    ORDER BY (m.downloads + m.likes * 3) DESC LIMIT 10
  `).all(userId, ...favCats);
  J(res, { data: rows.map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] })) });
});

app.get('/api/market/:id', optAuth, (req, res) => {
  const row = db.prepare(`SELECT m.*, u.username AS author, p.xml FROM market_presets m INNER JOIN users u ON m.author_id = u.id LEFT JOIN presets p ON m.preset_id = p.id WHERE m.id = ?`).get(req.params.id);
  if (!row) return E(res, 'Tidak ditemukan', 404);
  J(res, { data: { ...row, tags: row.tags ? JSON.parse(row.tags) : [] } });
});

app.post('/api/market/publish', auth, (req, res) => {
  const { presetId, title, description = '', category = 'general', tags = [], price = 0 } = req.body || {};
  if (!presetId || !title) return E(res, 'presetId & title wajib');
  const preset = db.prepare('SELECT * FROM presets WHERE id = ?').get(presetId);
  if (!preset) return E(res, 'Preset tidak ada', 404);
  if (preset.owner_id !== req.user.id) return E(res, 'Bukan pemilik preset', 403);
  const info = db.prepare('INSERT INTO market_presets (preset_id, author_id, title, description, category, tags, price) VALUES (?, ?, ?, ?, ?, ?, ?)').run(presetId, req.user.id, title, description, category, JSON.stringify(tags), price);
  const item = db.prepare('SELECT * FROM market_presets WHERE id = ?').get(info.lastInsertRowid);
  J(res, { data: { ...item, tags: JSON.parse(item.tags || '[]') } }, 201);
});

app.post('/api/market/:id/download', optAuth, (req, res) => {
  const item = db.prepare(`SELECT m.*, p.xml FROM market_presets m LEFT JOIN presets p ON m.preset_id = p.id WHERE m.id = ?`).get(req.params.id);
  if (!item) return E(res, 'Tidak ditemukan', 404);
  if (item.price > 0) {
    if (!req.user) return E(res, 'Login untuk download preset berbayar', 401);
    const has = db.prepare('SELECT 1 FROM purchases WHERE user_id = ? AND market_id = ?').get(req.user.id, item.id);
    if (!has && item.author_id !== req.user.id) return E(res, 'Beli dulu untuk download', 403);
  }
  db.prepare('UPDATE market_presets SET downloads = downloads + 1 WHERE id = ?').run(req.params.id);
  J(res, { data: { xml: item.xml, title: item.title } });
});

app.post('/api/market/:id/like', auth, (req, res) => {
  const existing = db.prepare('SELECT 1 FROM market_likes WHERE market_id = ? AND user_id = ?').get(req.params.id, req.user.id);
  if (existing) {
    db.prepare('DELETE FROM market_likes WHERE market_id = ? AND user_id = ?').run(req.params.id, req.user.id);
    db.prepare('UPDATE market_presets SET likes = likes - 1 WHERE id = ?').run(req.params.id);
    J(res, { data: { liked: false } });
  } else {
    db.prepare('INSERT INTO market_likes (market_id, user_id) VALUES (?, ?)').run(req.params.id, req.user.id);
    db.prepare('UPDATE market_presets SET likes = likes + 1 WHERE id = ?').run(req.params.id);
    J(res, { data: { liked: true } });
  }
});

app.get('/api/market/:id/comments', (req, res) => {
  const comments = db.prepare(`SELECT c.*, u.username FROM market_comments c INNER JOIN users u ON c.user_id = u.id WHERE c.market_id = ? AND c.parent_id IS NULL ORDER BY c.created_at DESC`).all(req.params.id);
  comments.forEach(c => {
    c.replies = db.prepare(`SELECT c.*, u.username FROM market_comments c INNER JOIN users u ON c.user_id = u.id WHERE c.parent_id = ? ORDER BY c.created_at ASC`).all(c.id);
  });
  const rating = db.prepare('SELECT AVG(rating) avg, COUNT(*) count FROM market_comments WHERE market_id = ? AND rating IS NOT NULL').get(req.params.id);
  J(res, { data: { comments, rating: { average: rating.avg ? Number(rating.avg).toFixed(1) : null, count: rating.count } } });
});

app.post('/api/market/:id/comments', auth, (req, res) => {
  const { comment, rating = null, parentId = null } = req.body || {};
  if (!comment || comment.trim().length < 2) return E(res, 'Komentar minimal 2 karakter');
  if (rating !== null && (rating < 1 || rating > 5)) return E(res, 'Rating 1-5');
  const info = db.prepare('INSERT INTO market_comments (market_id, user_id, rating, comment, parent_id) VALUES (?, ?, ?, ?, ?)').run(req.params.id, req.user.id, rating, comment, parentId);
  const row = db.prepare('SELECT c.*, u.username FROM market_comments c INNER JOIN users u ON c.user_id = u.id WHERE c.id = ?').get(info.lastInsertRowid);
  J(res, { data: row }, 201);
});

// ===== PAYMENT =====
app.get('/api/payment/balance', auth, (req, res) => {
  const row = db.prepare('SELECT balance FROM seller_balance WHERE user_id = ?').get(req.user.id);
  J(res, { data: { balance: row?.balance || 0, currency: 'IDR' } });
});

app.get('/api/payment/transactions', auth, (req, res) => {
  J(res, { data: db.prepare('SELECT * FROM transactions WHERE buyer_id = ? ORDER BY created_at DESC').all(req.user.id) });
});

app.get('/api/payment/sales', auth, (req, res) => {
  J(res, { data: db.prepare('SELECT * FROM transactions WHERE seller_id = ? ORDER BY created_at DESC').all(req.user.id) });
});

app.post('/api/payment/checkout', auth, async (req, res) => {
  try {
    const { marketId } = req.body || {};
    const item = db.prepare('SELECT * FROM market_presets WHERE id = ?').get(marketId);
    if (!item) return E(res, 'Preset tidak ditemukan', 404);
    if (!item.price || item.price <= 0) return E(res, 'Preset gratis — langsung download');
    if (item.author_id === req.user.id) return E(res, 'Tidak bisa beli preset sendiri');
    if (db.prepare('SELECT 1 FROM purchases WHERE user_id = ? AND market_id = ?').get(req.user.id, marketId)) return E(res, 'Sudah pernah beli');

    const order_id = 'RD-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
    const feePct = Number(process.env.PLATFORM_FEE_PERCENT) || 10;
    const platform_fee = Math.round(item.price * feePct / 100);
    const seller_amount = item.price - platform_fee;

    db.prepare('INSERT INTO transactions (order_id, buyer_id, seller_id, market_id, amount, platform_fee, seller_amount, provider) VALUES (?, ?, ?, ?, ?, ?, ?, ?)').run(
      order_id, req.user.id, item.author_id, marketId, item.price, platform_fee, seller_amount, process.env.PAYMENT_PROVIDER || 'dummy'
    );

    J(res, { data: { order_id, redirect_url: `/checkout.html?status=finish&order=${order_id}&dummy=1` } });
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/payment/callback', (req, res) => {
  try {
    const { order_id, status = 'paid' } = req.body || {};
    if (!order_id) return E(res, 'order_id wajib');
    const tx = db.prepare('SELECT * FROM transactions WHERE order_id = ?').get(order_id);
    if (!tx || tx.status === 'paid') return J(res, {});

    if (status === 'paid') {
      db.prepare("UPDATE transactions SET status = 'paid', paid_at = CURRENT_TIMESTAMP WHERE order_id = ?").run(order_id);
      db.prepare(`INSERT INTO seller_balance (user_id, balance) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance, updated_at = CURRENT_TIMESTAMP`).run(tx.seller_id, tx.seller_amount);
      if (tx.market_id) db.prepare('INSERT OR IGNORE INTO purchases (user_id, market_id) VALUES (?, ?)').run(tx.buyer_id, tx.market_id);

      const buyer = db.prepare('SELECT referred_by FROM users WHERE id = ?').get(tx.buyer_id);
      if (buyer?.referred_by) {
        const tier = getUserTier(buyer.referred_by);
        const commission = Math.round(tx.amount * tier.rate / 100);
        db.prepare('INSERT INTO commissions (referrer_id, referee_id, transaction_id, amount, rate) VALUES (?, ?, ?, ?, ?)').run(buyer.referred_by, tx.buyer_id, tx.id, commission, tier.rate);
        db.prepare(`INSERT INTO seller_balance (user_id, balance) VALUES (?, ?) ON CONFLICT(user_id) DO UPDATE SET balance = balance + excluded.balance`).run(buyer.referred_by, commission);
      }
    } else {
      db.prepare('UPDATE transactions SET status = ? WHERE order_id = ?').run(status, order_id);
    }
    J(res, {});
  } catch (e) { E(res, e.message, 500); }
});

app.post('/api/payment/withdraw', auth, (req, res) => {
  const { amount } = req.body || {};
  if (!amount || amount <= 0) return E(res, 'amount tidak valid');
  const row = db.prepare('SELECT balance FROM seller_balance WHERE user_id = ?').get(req.user.id);
  if (!row || amount > row.balance) return E(res, 'Saldo tidak cukup');
  db.prepare('UPDATE seller_balance SET balance = balance - ? WHERE user_id = ?').run(amount, req.user.id);
  audit(req, 'payment.withdraw', 'user', req.user.id, { amount });
  J(res, { message: 'Withdraw berhasil. Proses 1-3 hari kerja.' });
});

// ===== AFFILIATE =====
app.get('/api/affiliate/me', auth, (req, res) => {
  const user = getUser(req.user.id);
  let code = user.referral_code;
  if (!code) {
    code = generateReferralCode(user.username);
    while (db.prepare('SELECT 1 FROM users WHERE referral_code = ?').get(code)) code = generateReferralCode(user.username);
    db.prepare('UPDATE users SET referral_code = ? WHERE id = ?').run(code, user.id);
  }
  const referrals = db.prepare(`SELECT r.*, u.username AS referee_username FROM referrals r INNER JOIN users u ON r.referee_id = u.id WHERE r.referrer_id = ? ORDER BY r.signed_up_at DESC`).all(req.user.id);
  const commissions = db.prepare(`SELECT c.*, u.username AS referee_username FROM commissions c INNER JOIN users u ON c.referee_id = u.id WHERE c.referrer_id = ? ORDER BY c.created_at DESC`).all(req.user.id);
  const summary = {
    total: commissions.reduce((s, c) => s + c.amount, 0),
    pending: commissions.filter(c => c.status === 'pending').reduce((s, c) => s + c.amount, 0),
    paid: commissions.filter(c => c.status === 'paid').reduce((s, c) => s + c.amount, 0)
  };
  J(res, { data: { code, referralUrl: `${APP_URL}/login.html?ref=${code}`, referrals, summary, commissions, tier: getUserTier(req.user.id), allTiers: AFFILIATE_TIERS } });
});

// ===== SUBSCRIPTION =====
app.get('/api/subscription/plans', (req, res) => {
  const plans = db.prepare('SELECT * FROM plans WHERE active = 1').all().map(p => ({ ...p, features: p.features ? JSON.parse(p.features) : [] }));
  J(res, { data: plans });
});

app.get('/api/subscription/me', auth, (req, res) => {
  const active = db.prepare(`SELECT s.*, p.name, p.slug, p.features FROM subscriptions s INNER JOIN plans p ON s.plan_id = p.id WHERE s.user_id = ? AND s.status = 'active' AND s.expires_at > datetime('now') ORDER BY s.expires_at DESC LIMIT 1`).get(req.user.id);
  J(res, { data: active ? { plan: { id: active.plan_id, name: active.name, slug: active.slug, features: JSON.parse(active.features || '[]') }, expiresAt: active.expires_at, daysLeft: Math.ceil((new Date(active.expires_at) - Date.now()) / 86400000), isPremium: active.slug === 'pro' || active.slug === 'premium' } : { plan: null, isPremium: false } });
});

app.post('/api/subscription/subscribe', auth, (req, res) => {
  const { planSlug } = req.body || {};
  const plan = db.prepare('SELECT * FROM plans WHERE slug = ?').get(planSlug);
  if (!plan) return E(res, 'Plan tidak ditemukan', 404);
  if (plan.price === 0) {
    const expires = new Date(Date.now() + plan.duration_days * 86400000).toISOString().replace('T', ' ').slice(0, 19);
    db.prepare("UPDATE subscriptions SET status = 'cancelled' WHERE user_id = ? AND status = 'active'").run(req.user.id);
    const info = db.prepare('INSERT INTO subscriptions (user_id, plan_id, expires_at) VALUES (?, ?, ?)').run(req.user.id, plan.id, expires);
    return J(res, { data: { activated: true, subscription: { id: info.lastInsertRowid } } });
  }
  const order_id = 'SUB-' + Date.now() + '-' + crypto.randomBytes(3).toString('hex').toUpperCase();
  db.prepare('INSERT INTO transactions (order_id, buyer_id, seller_id, amount, provider) VALUES (?, ?, ?, ?, ?)').run(order_id, req.user.id, req.user.id, plan.price, process.env.PAYMENT_PROVIDER || 'dummy');
  J(res, { data: { order_id, redirect_url: `/checkout.html?status=finish&order=${order_id}&dummy=1`, planSlug } });
});

// ===== AI =====
app.post('/api/ai/generate', auth, async (req, res) => {
  try {
    const { prompt, duration = 5 } = req.body || {};
    if (!prompt) return E(res, 'prompt wajib');

    const p = prompt.toLowerCase();
    const effects = [];
    if (p.includes('glitch')) effects.push({ name: 'Glitch', strength: '0.5' });
    if (p.includes('blur')) effects.push({ name: 'GaussianBlur', radius: '8' });
    if (p.includes('neon') || p.includes('glow')) effects.push({ name: 'Glow', color: '#ff71ce' });
    if (p.includes('vapor')) { effects.push({ name: 'Chromatic Aberration', amount: '0.3' }); effects.push({ name: 'Color Shift', hue: '300' }); }
    if (p.includes('zoom')) effects.push({ name: 'Zoom', from: '1.0', to: '1.3' });
    if (p.includes('shake')) effects.push({ name: 'Shake', intensity: '0.2' });
    if (p.includes('flash')) effects.push({ name: 'Flash', color: '#ffffff' });
    if (!effects.length) effects.push({ name: 'GaussianBlur', radius: '4' });

    const fx = effects.map(e => {
      const params = Object.entries(e).filter(([k]) => k !== 'name').map(([k, v]) => `${k}="${v}"`).join(' ');
      return `    <effect name="${e.name}" ${params}/>`;
    }).join('\n');
    const xml = `<preset name="${prompt.slice(0, 40)}" duration="${duration}">\n  <effects>\n${fx}\n  </effects>\n</preset>`;
    audit(req, 'ai.generate', 'preset', null, { prompt });
    J(res, { data: { xml, mode: 'local' } });
  } catch (e) { E(res, e.message, 500); }
});

// ===== ROOMS (Collab) =====
app.post('/api/rooms', auth, (req, res) => {
  const { name } = req.body || {};
  if (!name) return E(res, 'name wajib');
  const id = crypto.randomBytes(8).toString('hex');
  db.prepare('INSERT INTO rooms (id, name, owner_id) VALUES (?, ?, ?)').run(id, name, req.user.id);
  db.prepare('INSERT INTO room_members (room_id, user_id, role) VALUES (?, ?, ?)').run(id, req.user.id, 'owner');
  J(res, { data: { id, name, owner_id: req.user.id } }, 201);
});

app.get('/api/rooms', auth, (req, res) => {
  const list = db.prepare(`SELECT r.* FROM rooms r INNER JOIN room_members m ON m.room_id = r.id WHERE m.user_id = ? ORDER BY r.updated_at DESC`).all(req.user.id);
  J(res, { data: list });
});

app.get('/api/rooms/:id', auth, (req, res) => {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!room) return E(res, 'Room tidak ada', 404);
  const members = db.prepare(`SELECT u.id, u.username, u.email, m.role FROM room_members m INNER JOIN users u ON m.user_id = u.id WHERE m.room_id = ?`).all(req.params.id);
  if (!members.some(m => m.id === req.user.id) && room.owner_id !== req.user.id) return E(res, 'Akses ditolak', 403);
  J(res, { data: { ...room, members } });
});

app.post('/api/rooms/:id/invite', auth, (req, res) => {
  const room = db.prepare('SELECT * FROM rooms WHERE id = ?').get(req.params.id);
  if (!room) return E(res, 'Room tidak ada', 404);
  if (room.owner_id !== req.user.id) return E(res, 'Hanya owner yang bisa invite', 403);
  const u = db.prepare('SELECT id, username FROM users WHERE username = ?').get(req.body?.username);
  if (!u) return E(res, 'User tidak ditemukan', 404);
  db.prepare('INSERT OR IGNORE INTO room_members (room_id, user_id, role) VALUES (?, ?, ?)').run(req.params.id, u.id, 'editor');
  J(res, { data: u });
});

// ===== ONBOARDING =====
const ONBOARDING_STEPS = [
  { id: 'welcome', title: 'Selamat datang', desc: 'Kenali Rillzy Dex', icon: '👋' },
  { id: 'first_open', title: 'Buka preset player', desc: 'Coba buka preset pertama', icon: '🎬' },
  { id: 'first_render', title: 'Render pertama', desc: 'Ekspor preset ke MP4', icon: '🎥' },
  { id: 'explore_market', title: 'Cek marketplace', desc: 'Lihat preset komunitas', icon: '🛍️' },
  { id: 'join_collab', title: 'Coba kolaborasi', desc: 'Edit preset bareng teman', icon: '👥' }
];

app.get('/api/onboarding/me', auth, (req, res) => {
  const row = db.prepare('SELECT * FROM onboarding_progress WHERE user_id = ?').get(req.user.id);
  const steps_done = row ? JSON.parse(row.steps_done || '[]') : [];
  J(res, { data: { user_id: req.user.id, steps_done, completed_at: row?.completed_at, dismissed: Boolean(row?.dismissed), steps: ONBOARDING_STEPS, totalSteps: ONBOARDING_STEPS.length, completed: steps_done.length, isComplete: steps_done.length >= ONBOARDING_STEPS.length } });
});

app.post('/api/onboarding/complete-step', auth, (req, res) => {
  const { step } = req.body || {};
  if (!step) return E(res, 'step wajib');
  const row = db.prepare('SELECT * FROM onboarding_progress WHERE user_id = ?').get(req.user.id);
  const steps_done = row ? JSON.parse(row.steps_done || '[]') : [];
  if (!steps_done.includes(step)) steps_done.push(step);
  const isComplete = steps_done.length >= ONBOARDING_STEPS.length;
  db.prepare(`INSERT INTO onboarding_progress (user_id, steps_done, completed_at) VALUES (?, ?, ?) ON CONFLICT(user_id) DO UPDATE SET steps_done = excluded.steps_done, completed_at = COALESCE(onboarding_progress.completed_at, excluded.completed_at)`).run(
    req.user.id, JSON.stringify(steps_done), isComplete ? new Date().toISOString() : null
  );
  J(res, { data: { steps_done } });
});

app.post('/api/onboarding/dismiss', auth, (req, res) => {
  db.prepare('INSERT INTO onboarding_progress (user_id, dismissed) VALUES (?, 1) ON CONFLICT(user_id) DO UPDATE SET dismissed = 1').run(req.user.id);
  J(res, {});
});

// ===== USER ANALYTICS =====
app.get('/api/user-analytics/dashboard', auth, (req, res) => {
  const userId = req.user.id;
  const totalPresets = db.prepare('SELECT COUNT(*) c FROM presets WHERE owner_id = ?').get(userId).c;
  const totalRenders = db.prepare('SELECT COUNT(*) c FROM renders WHERE owner_id = ?').get(userId).c;
  const successRenders = db.prepare("SELECT COUNT(*) c FROM renders WHERE owner_id = ? AND status = 'done'").get(userId).c;
  const rendersPerDay = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS count FROM renders WHERE owner_id = ? AND created_at >= datetime('now','-7 days') GROUP BY date(created_at) ORDER BY day`).all(userId);
  const topPresets = db.prepare(`SELECT p.id, p.name, COUNT(r.id) AS render_count FROM presets p LEFT JOIN renders r ON r.preset_id = p.id WHERE p.owner_id = ? GROUP BY p.id ORDER BY render_count DESC LIMIT 5`).all(userId);
  const market = db.prepare(`SELECT COUNT(*) AS total_published, COALESCE(SUM(downloads), 0) AS total_downloads, COALESCE(SUM(likes), 0) AS total_likes FROM market_presets WHERE author_id = ?`).get(userId);
  const totalEarnings = db.prepare("SELECT COALESCE(SUM(seller_amount), 0) total FROM transactions WHERE seller_id = ? AND status = 'paid'").get(userId).total;
  J(res, { data: { totalPresets, totalRenders, successRenders, successRate: totalRenders ? Math.round((successRenders / totalRenders) * 100) : 0, rendersPerDay, topPresets, market, totalEarnings } });
});

// ===== A/B TEST =====
app.get('/api/abtest/:name', optAuth, (req, res) => {
  const exp = db.prepare('SELECT * FROM experiments WHERE name = ? AND active = 1').get(req.params.name);
  if (!exp) return J(res, { data: { active: false } });
  const variants = JSON.parse(exp.variants);
  if (!req.user) return J(res, { data: { active: true, variant: variants[Math.floor(Math.random() * variants.length)] } });
  const existing = db.prepare('SELECT variant FROM experiment_assignments WHERE experiment_id = ? AND user_id = ?').get(exp.id, req.user.id);
  if (existing) return J(res, { data: { active: true, variant: existing.variant, experimentId: exp.id } });
  const hash = crypto.createHash('md5').update(`${exp.id}:${req.user.id}`).digest();
  const variant = variants[hash.readUInt32BE(0) % variants.length];
  db.prepare('INSERT INTO experiment_assignments (experiment_id, user_id, variant) VALUES (?, ?, ?)').run(exp.id, req.user.id, variant);
  J(res, { data: { active: true, variant, experimentId: exp.id } });
});

app.post('/api/abtest/:name/track', optAuth, (req, res) => {
  const exp = db.prepare('SELECT * FROM experiments WHERE name = ? AND active = 1').get(req.params.name);
  if (!exp) return J(res, {});
  const { event, meta } = req.body || {};
  if (!event) return E(res, 'event wajib');
  const variant = req.user ? (db.prepare('SELECT variant FROM experiment_assignments WHERE experiment_id = ? AND user_id = ?').get(exp.id, req.user.id)?.variant || 'unknown') : 'anonymous';
  db.prepare('INSERT INTO experiment_events (experiment_id, user_id, variant, event, meta) VALUES (?, ?, ?, ?, ?)').run(exp.id, req.user?.id || null, variant, event, meta ? JSON.stringify(meta) : null);
  J(res, {});
});

// Seed default experiment
if (!db.prepare('SELECT 1 FROM experiments WHERE name = ?').get('cta_text')) {
  db.prepare('INSERT INTO experiments (name, variants) VALUES (?, ?)').run('cta_text', JSON.stringify(['A', 'B']));
}

// ===== ADMIN =====
app.get('/api/admin/stats', requireAdmin, (req, res) => {
  J(res, { data: {
    totalUsers: db.prepare('SELECT COUNT(*) c FROM users').get().c,
    totalPresets: db.prepare('SELECT COUNT(*) c FROM presets').get().c,
    totalRenders: db.prepare('SELECT COUNT(*) c FROM renders').get().c,
    totalAdmins: db.prepare("SELECT COUNT(*) c FROM users WHERE role='admin'").get().c
  }});
});

app.get('/api/admin/users', requireAdmin, (req, res) => {
  const users = db.prepare('SELECT id, email, username, role, created_at FROM users ORDER BY created_at DESC LIMIT 200').all();
  J(res, { total: users.length, data: users });
});

app.put('/api/admin/users/:id/role', requireAdmin, (req, res) => {
  const { role } = req.body || {};
  if (!['user', 'admin'].includes(role)) return E(res, 'Role harus user atau admin');
  db.prepare('UPDATE users SET role = ? WHERE id = ?').run(role, req.params.id);
  audit(req, 'admin.set_role', 'user', Number(req.params.id), { role });
  J(res, {});
});

app.get('/api/admin/presets', requireAdmin, (req, res) => {
  const list = db.prepare('SELECT * FROM presets ORDER BY created_at DESC LIMIT 200').all().map(r => ({ ...r, tags: r.tags ? JSON.parse(r.tags) : [] }));
  J(res, { total: list.length, data: list });
});

app.delete('/api/admin/presets/:id', requireAdmin, (req, res) => {
  db.prepare('DELETE FROM presets WHERE id = ?').run(req.params.id);
  audit(req, 'admin.delete_preset', 'preset', Number(req.params.id));
  J(res, {});
});

app.get('/api/admin/renders', requireAdmin, (req, res) => {
  J(res, { data: db.prepare('SELECT * FROM renders ORDER BY created_at DESC LIMIT 50').all() });
});

app.get('/api/admin/audit', requireAdmin, (req, res) => {
  const { limit = 200, action } = req.query;
  let sql = 'SELECT al.*, u.username FROM audit_logs al LEFT JOIN users u ON al.user_id = u.id WHERE 1=1';
  const params = [];
  if (action) { sql += ' AND al.action = ?'; params.push(action); }
  sql += ' ORDER BY al.created_at DESC LIMIT ?'; params.push(Number(limit));
  J(res, { data: db.prepare(sql).all(...params) });
});

app.get('/api/admin/analytics', requireAdmin, (req, res) => {
  const topPresets = db.prepare(`SELECT p.id, p.name, COUNT(r.id) AS render_count FROM presets p LEFT JOIN renders r ON r.preset_id = p.id GROUP BY p.id ORDER BY render_count DESC LIMIT 10`).all();
  const rendersPerDay = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS count FROM renders WHERE created_at >= datetime('now', '-7 days') GROUP BY date(created_at) ORDER BY day ASC`).all();
  const usersPerDay = db.prepare(`SELECT date(created_at) AS day, COUNT(*) AS count FROM users WHERE created_at >= datetime('now', '-7 days') GROUP BY date(created_at) ORDER BY day ASC`).all();
  const totals = {
    rendersToday: db.prepare("SELECT COUNT(*) c FROM renders WHERE date(created_at) = date('now')").get().c,
    rendersSuccessRate: (() => {
      const total = db.prepare('SELECT COUNT(*) c FROM renders').get().c;
      const done = db.prepare("SELECT COUNT(*) c FROM renders WHERE status='done'").get().c;
      return total ? Math.round((done / total) * 100) : 0;
    })(),
    activeUsers7d: db.prepare(`SELECT COUNT(DISTINCT owner_id) c FROM presets WHERE owner_id IS NOT NULL AND updated_at >= datetime('now', '-7 days')`).get().c
  };
  J(res, { data: { topPresets, rendersPerDay, usersPerDay, totals } });
});

// ===== EXPORT / IMPORT =====
app.get('/api/export/presets', auth, (req, res) => {
  const presets = db.prepare('SELECT * FROM presets WHERE owner_id = ?').all(req.user.id);
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader('Content-Disposition', `attachment; filename="rillzy-presets-${req.user.username}-${Date.now()}.zip"`);
  const archive = archiver('zip', { zlib: { level: 9 } });
  archive.on('error', err => { console.error(err); res.status(500).end(); });
  archive.pipe(res);
  const manifest = presets.map(p => ({ id: p.id, name: p.name, desc: p.desc, tags: p.tags ? JSON.parse(p.tags) : [], duration: p.duration, xml: p.xml, created_at: p.created_at }));
  archive.append(JSON.stringify(manifest, null, 2), { name: 'manifest.json' });
  archive.finalize();
});

const importUpload = multer({ storage: multer.memoryStorage(), limits: { fileSize: 20 * 1024 * 1024 } });

app.post('/api/import/presets', auth, importUpload.single('file'), async (req, res) => {
  try {
    if (!req.file) return E(res, 'File ZIP wajib');
    const directory = await unzipper.Open.buffer(req.file.buffer);
    const manifestEntry = directory.files.find(f => f.path === 'manifest.json');
    if (!manifestEntry) return E(res, 'manifest.json tidak ada di ZIP');
    const manifest = JSON.parse((await manifestEntry.buffer()).toString('utf8'));
    let imported = 0;
    for (const item of manifest) {
      let name = item.name;
      let suffix = 1;
      while (db.prepare('SELECT 1 FROM presets WHERE owner_id = ? AND name = ?').get(req.user.id, name)) name = `${item.name} (${suffix++})`;
      db.prepare('INSERT INTO presets (owner_id, name, desc, tags, xml, duration) VALUES (?, ?, ?, ?, ?, ?)').run(req.user.id, name, item.desc || '', JSON.stringify(item.tags || []), item.xml || null, item.duration || null);
      imported++;
    }
    J(res, { data: { imported, failed: 0 } });
  } catch (e) { E(res, e.message, 500); }
});

// ===== EFFECTS (static) =====
const EFFECTS_LIST = [
  { id: 'efx-001', name: 'Gaussian Blur', category: 'blur', desc: 'Blur halus' },
  { id: 'efx-002', name: 'Motion Blur', category: 'blur', desc: 'Blur gerakan' },
  { id: 'efx-003', name: 'Glow', category: 'light', desc: 'Efek cahaya' },
  { id: 'efx-004', name: 'Glitch', category: 'distort', desc: 'Distorsi glitch' },
  { id: 'efx-005', name: 'RGB Split', category: 'distort', desc: 'Split channel warna' },
  { id: 'efx-006', name: 'Sepia', category: 'color', desc: 'Warna vintage' },
  { id: 'efx-007', name: 'Invert', category: 'color', desc: 'Balik warna' },
  { id: 'efx-008', name: 'Zoom', category: 'transform', desc: 'Zoom in/out' },
  { id: 'efx-009', name: 'Rotate 3D', category: 'transform', desc: 'Rotasi 3D' },
  { id: 'efx-010', name: 'Shake', category: 'transform', desc: 'Goyangan cepat' }
];

app.get('/api/effects', (req, res) => {
  const { search = '', category = '' } = req.query;
  let list = EFFECTS_LIST;
  if (category) list = list.filter(e => e.category === category);
  if (search) { const q = search.toLowerCase(); list = list.filter(e => e.name.toLowerCase().includes(q) || (e.desc || '').toLowerCase().includes(q)); }
  J(res, { total: list.length, data: list });
});

// ===== HEALTH =====
const STARTED = Date.now();
app.get('/api/health', (req, res) => {
  J(res, {
    service: 'Rillzy Dex AM Engine',
    version: '1.0.0',
    uptime: Math.floor((Date.now() - STARTED) / 1000),
    timestamp: new Date().toISOString()
  });
});

// ===== STATIC FILE SERVING (FLAT) =====
app.use(express.static(__dirname, { index: 'index.html' }));

// 404 untuk API
app.use('/api', (req, res) => E(res, 'Endpoint tidak ditemukan', 404));

// Error handler
app.use((err, req, res, next) => {
  console.error('❌', err);
  E(res, err.message, 500);
});

// ===== WEBSOCKET (Collab + Render broadcast) =====
const wss = new WebSocket.Server({ server, path: '/ws' });
wss.on('connection', (ws) => {
  ws.isAlive = true;
  ws.on('pong', () => ws.isAlive = true);
  ws.on('message', (raw) => {
    try {
      const msg = JSON.parse(raw);
      if (msg.type === 'ping') ws.send(JSON.stringify({ type: 'pong' }));
      if (msg.type === 'subscribe' && msg.renderId) ws.renderId = msg.renderId;
    } catch {}
  });
});
setInterval(() => {
  wss.clients.forEach(ws => {
    if (!ws.isAlive) return ws.terminate();
    ws.isAlive = false;
    ws.ping();
  });
}, 30000);

function broadcastRender(renderId, progress, status) {
  const data = JSON.stringify({ type: 'render', renderId, progress, status });
  wss.clients.forEach(ws => {
    if (ws.readyState === 1 && (!ws.renderId || ws.renderId === renderId)) ws.send(data);
  });
}

// ===== COLLAB WEBSOCKET =====
const collabWss = new WebSocket.Server({ server, path: '/collab' });
collabWss.on('connection', (ws, req) => {
  const url = new URL(req.url, `http://${req.headers.host}`);
  const roomId = url.searchParams.get('room');
  if (!roomId) return ws.close(1008, 'room wajib');

  ws.roomId = roomId;
  ws.on('message', (raw) => {
    collabWss.clients.forEach(c => {
      if (c !== ws && c.roomId === roomId && c.readyState === 1) c.send(raw);
    });
  });
});

// ===== START SERVER =====
const PORT = process.env.PORT || 3000;
server.listen(PORT, () => {
  console.log(`🚀 Rillzy Dex server: http://localhost:${PORT}`);
  console.log(`   WebSocket: ws://localhost:${PORT}/ws`);
  console.log(`   Collab WS: ws://localhost:${PORT}/collab`);
});