'use strict';
/**
 * THOMAS MOBILITY — serveur du site
 * Pages publiques (FR/EN) + commandes + discussion client/vendeur + espace administrateur.
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const express = require('express');
const multer = require('multer');
const db = require('./lib/db');
const i18n = require('./lib/i18n');

// Chargement facultatif d'un fichier .env (sans dépendance)
(function loadEnv() {
  const file = path.join(__dirname, '.env');
  if (!fs.existsSync(file)) return;
  for (const line of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
})();

const PORT = Number(process.env.PORT) || 3000;
const ROOT = __dirname;
const PUBLIC_DIR = path.join(ROOT, 'public');
const VIEWS_DIR = path.join(ROOT, 'views');
const UPLOAD_DIR = process.env.UPLOAD_DIR || path.join(PUBLIC_DIR, 'uploads');
const IS_PROD = process.env.NODE_ENV === 'production';
// Pièces jointes des discussions (documents d'identité, etc.) : jamais servies publiquement
const PRIVATE_DIR = process.env.PRIVATE_UPLOAD_DIR || path.join(require('./lib/db').DATA_DIR, 'private-uploads');
fs.mkdirSync(UPLOAD_DIR, { recursive: true });
fs.mkdirSync(PRIVATE_DIR, { recursive: true, mode: 0o700 });

const data = db.load();

/* ========================================================================== */
/* Constantes métier                                                          */
/* ========================================================================== */
const FUELS = ['petrol', 'diesel', 'hybrid', 'plugin_hybrid', 'electric', 'lpg', 'other'];
const TRANSMISSIONS = ['automatic', 'manual'];
const VEHICLE_STATUSES = ['published', 'draft', 'reserved', 'sold'];
const ORDER_STATUSES = ['pending', 'confirmed', 'payment', 'shipping', 'delivered', 'cancelled'];
const PAYMENT_MODES = ['deposit', 'installments', 'delivery_first'];

/* ========================================================================== */
/* Authentification administrateur                                            */
/* ========================================================================== */
const SECRET = (() => {
  if (process.env.SESSION_SECRET) return process.env.SESSION_SECRET;
  const f = path.join(db.DATA_DIR, '.secret');
  if (!fs.existsSync(f)) fs.writeFileSync(f, crypto.randomBytes(32).toString('hex'), { mode: 0o600 });
  return fs.readFileSync(f, 'utf8').trim();
})();
const DEFAULT_PASSWORD = process.env.ADMIN_PASSWORD || 'admin';
const SESSION_HOURS = 12;
const DEFAULT_IS_WEAK = !process.env.ADMIN_PASSWORD;
const usesDefaultPassword = () => !(data.auth && data.auth.passwordHash);
// Mot de passe : 10 caractères minimum, au moins une lettre et un chiffre
function passwordProblem(pw) {
  if (pw.length < 10) return 'Le mot de passe doit contenir au moins 10 caractères.';
  if (!/[A-Za-z]/.test(pw) || !/\d/.test(pw)) return 'Le mot de passe doit contenir au moins une lettre et un chiffre.';
  if (/^(admin|password|motdepasse|azerty|qwerty|123456)/i.test(pw)) return 'Ce mot de passe est trop courant.';
  return null;
}

const safeEqual = (a, b) => { const ba = Buffer.from(String(a)); const bb = Buffer.from(String(b)); return ba.length === bb.length && crypto.timingSafeEqual(ba, bb); };
const hashPassword = (pw, salt = crypto.randomBytes(16).toString('hex')) => salt + ':' + crypto.scryptSync(pw, salt, 64).toString('hex');
function checkPassword(pw) {
  const stored = data.auth && data.auth.passwordHash;
  if (!stored) return safeEqual(pw, DEFAULT_PASSWORD);
  const [salt, hash] = stored.split(':');
  return safeEqual(crypto.scryptSync(pw, salt, 64).toString('hex'), hash);
}
const sign = (value) => crypto.createHmac('sha256', SECRET).update(value).digest('base64url');
const authVersion = () => (data.auth && data.auth.version) || 0;
function makeToken() {
  const payload = String(Date.now() + SESSION_HOURS * 3600e3) + '.' + authVersion();
  return payload + '.' + sign(payload);
}
function verifyToken(token) {
  if (!token) return false;
  const i = token.lastIndexOf('.');
  if (i < 0) return false;
  const payload = token.slice(0, i);
  if (!safeEqual(sign(payload), token.slice(i + 1))) return false;
  const [exp, version] = payload.split('.');
  return Number(exp) > Date.now() && Number(version) === authVersion();
}
function getCookie(req, name) {
  for (const part of (req.headers.cookie || '').split(';')) {
    const [k, ...v] = part.trim().split('=');
    if (k === name) { try { return decodeURIComponent(v.join('=')); } catch { return null; } }
  }
  return null;
}
const isAdmin = (req) => verifyToken(getCookie(req, 'tm_admin'));
function setAdminCookie(req, res) {
  const secure = IS_PROD || req.secure ? '; Secure' : '';
  res.setHeader('Set-Cookie', `tm_admin=${encodeURIComponent(makeToken())}; HttpOnly; Path=/; SameSite=Strict; Max-Age=${SESSION_HOURS * 3600}${secure}`);
}

const limiters = [];
function rateLimit({ windowMs, max }) {
  const hits = new Map();
  limiters.push({ hits, windowMs });
  return (req, res, next) => {
    const now = Date.now();
    const list = (hits.get(req.ip) || []).filter((t) => now - t < windowMs);
    if (list.length >= max) {
      res.setHeader('Retry-After', Math.ceil(windowMs / 1000));
      return res.status(429).json({ error: 'Trop de tentatives. Réessayez plus tard.' });
    }
    list.push(now); hits.set(req.ip, list);
    next();
  };
}
// Nettoyage régulier de la mémoire des limiteurs
setInterval(() => {
  const now = Date.now();
  for (const { hits, windowMs } of limiters) for (const [ip, list] of hits) if (!list.some((t) => now - t < windowMs)) hits.delete(ip);
  for (const [ip, f] of loginFails) if (f.until < now && now - f.last > 24 * 3600e3) loginFails.delete(ip);
}, 10 * 60e3).unref();

// Verrouillage progressif après des échecs de connexion : 5 échecs → 15 min, puis 30 min, 1 h… (max. 24 h)
const loginFails = new Map();
function loginLockedFor(ip) {
  const f = loginFails.get(ip);
  return f && f.until > Date.now() ? f.until - Date.now() : 0;
}
function loginFailed(ip) {
  const now = Date.now();
  const f = loginFails.get(ip) || { count: 0, locks: 0, until: 0, last: now };
  if (now - f.last > 3600e3) f.count = 0;
  f.count++; f.last = now;
  if (f.count >= 5) { f.until = now + Math.min(24 * 3600e3, 15 * 60e3 * 2 ** f.locks); f.locks++; f.count = 0; }
  loginFails.set(ip, f);
  console.warn(`[sécurité] Échec de connexion admin depuis ${ip} (${new Date().toISOString()})${f.until > now ? ' — accès bloqué temporairement' : ''}`);
}

/* ========================================================================== */
/* Utilitaires                                                                */
/* ========================================================================== */
const esc = (s) => String(s ?? '').replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
const str = (v, max = 500) => String(v ?? '').trim().slice(0, max);
const num = (v) => { const n = Number(String(v ?? '').replace(/\s/g, '').replace(',', '.')); return Number.isFinite(n) ? n : 0; };
const int = (v, min, max) => Math.min(max, Math.max(min, Math.round(num(v))));
const bool = (v) => v === true || v === 'true' || v === 'on' || v === '1';
const slugify = (s) => String(s).normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '') || 'vehicule';
const monthKey = (d = new Date()) => d.toISOString().slice(0, 7);
const isEmail = (s) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(s);
const lines = (v) => (Array.isArray(v) ? v : String(v ?? '').split(/\r?\n/)).map((e) => str(e, 200)).filter(Boolean).slice(0, 80);
const parseJSON = (s, fallback) => { try { return JSON.parse(s); } catch { return fallback; } };
const fmtEUR = (n) => new Intl.NumberFormat('fr-FR', { maximumFractionDigits: 0 }).format(n).replace(/\u202f|\u00a0/g, ' ') + ' €';

function uniqueSlug(base, exceptId) {
  const root = slugify(base); let slug = root; let n = 2;
  while (data.vehicles.some((v) => v.slug === slug && v.id !== exceptId)) slug = root + '-' + n++;
  return slug;
}

function publicVehicle(v) {
  const cat = data.categories.find((c) => c.id === v.category);
  const cover = (v.media.find((m) => m.type === 'image') || {}).url || '';
  return { ...v, cover, categoryName: cat ? cat.name : v.category, categoryNameEn: cat ? (cat.nameEn || cat.name) : v.category };
}

function removeUpload(url) {
  if (typeof url !== 'string' || !url.startsWith('/uploads/')) return;
  fs.promises.unlink(path.join(UPLOAD_DIR, path.basename(url))).catch(() => {});
}

function siteUrl(req) {
  if (process.env.SITE_URL) return process.env.SITE_URL.replace(/\/$/, '');
  // Sans SITE_URL, ne jamais faire confiance à l'en-tête Host en production (liens d'e-mails falsifiables)
  if (IS_PROD) return `http://localhost:${PORT}`;
  return `${req.protocol}://${req.get('host')}`;
}

/* ========================================================================== */
/* Paiement : calcul de l'échéancier                                          */
/* ========================================================================== */
function buildSchedule(total, payment, previous = []) {
  const s = data.settings;
  const min = int(s.depositMin, 1, 100); const max = int(s.depositMax, min, 100);
  const mode = PAYMENT_MODES.includes(payment.mode) ? payment.mode : 'deposit';
  const out = { mode, depositPct: 0, installments: 0, lines: [] };
  if (mode === 'delivery_first') {
    out.lines.push({ kind: 'on_delivery', due: 'delivery', amount: total });
  } else {
    const pct = int(payment.depositPct, min, max);
    const deposit = Math.round((total * pct) / 100);
    out.depositPct = pct;
    out.lines.push({ kind: 'deposit', pct, due: 'order', amount: deposit });
    const rest = total - deposit;
    if (mode === 'deposit') {
      out.lines.push({ kind: 'balance', due: 'delivery', amount: rest });
    } else {
      const n = int(payment.installments, 2, int(s.maxInstallments, 2, 60));
      out.installments = n;
      const each = Math.floor(rest / n);
      for (let i = 1; i <= n; i++) {
        out.lines.push({ kind: 'installment', n: i, of: n, due: 'month', month: i, amount: i === n ? rest - each * (n - 1) : each });
      }
    }
  }
  out.lines.forEach((l, i) => { l.paid = !!(previous[i] && previous[i].paid); if (l.paid) l.paidAt = previous[i].paidAt; });
  return out;
}

function orderSummary(o) {
  const paid = o.payment.lines.filter((l) => l.paid).reduce((s, l) => s + l.amount, 0);
  return { paid, remaining: o.total - paid };
}

/* ========================================================================== */
/* E-mails (optionnels)                                                       */
/* ========================================================================== */
let mailer = null;
if (process.env.SMTP_HOST) {
  const nodemailer = require('nodemailer');
  mailer = nodemailer.createTransport({
    host: process.env.SMTP_HOST,
    port: Number(process.env.SMTP_PORT) || 587,
    secure: process.env.SMTP_SECURE === 'true',
    auth: process.env.SMTP_USER ? { user: process.env.SMTP_USER, pass: process.env.SMTP_PASS } : undefined,
  });
}
function sendMail(to, subject, text, replyTo) {
  if (!mailer || !to) return;
  mailer.sendMail({ from: process.env.SMTP_FROM || process.env.SMTP_USER, to, subject, text, replyTo })
    .catch((err) => console.error('[mail] Échec :', err.message));
}
const adminEmail = () => process.env.NOTIFY_EMAIL || data.settings.email;

/* ========================================================================== */
/* Rendu des pages                                                            */
/* ========================================================================== */
const viewCache = new Map();
function readView(file) {
  if (IS_PROD && viewCache.has(file)) return viewCache.get(file);
  const content = fs.readFileSync(path.join(VIEWS_DIR, file), 'utf8');
  viewCache.set(file, content);
  return content;
}

function getLang(req) {
  const c = getCookie(req, 'tm_lang');
  if (i18n.LANGS.includes(c)) return c;
  return /^en\b/i.test(req.headers['accept-language'] || '') ? 'en' : 'fr';
}

function localizedSettings(lang) {
  const s = data.settings;
  const pick = (k) => (lang === 'en' && s[k + 'En']) ? s[k + 'En'] : s[k];
  return { ...s, heroTitle: pick('heroTitle'), heroSubtitle: pick('heroSubtitle'), hours: pick('hours'), paymentInstructions: pick('paymentInstructions') };
}

function render(req, page, ctx = {}) {
  const lang = req.lang || 'fr';
  const s = localizedSettings(lang);
  const wa = String(s.whatsapp || '').replace(/\D/g, '');
  const dict = i18n.dictionaries[lang];
  const context = {
    ...Object.fromEntries(Object.entries(s).map(([k, v]) => ['settings.' + k, v])),
    ...Object.fromEntries(Object.entries(dict).map(([k, v]) => ['t.' + k, v])),
    'settings.whatsappUrl': wa ? `https://wa.me/${wa}` : '#',
    'settings.phoneHref': 'tel:' + String(s.phone || '').replace(/[^\d+]/g, ''),
    lang, otherLang: lang === 'fr' ? 'en' : 'fr', otherLangLabel: lang === 'fr' ? 'EN' : 'FR', langLabel: lang.toUpperCase(),
    path: req.originalUrl,
    year: new Date().getFullYear(),
    ogImage: '/assets/logo-square.jpg',
    description: lang === 'en'
      ? 'THOMAS MOBILITY — new and used vehicles in France and worldwide: cars, licence-free cars, motorbikes, scooters, e-bikes and vans. Flexible payment.'
      : "THOMAS MOBILITY — vente de véhicules neufs et d'occasion en France et à l'international : voitures, sans permis, motos, scooters, vélos électriques et utilitaires. Paiement flexible.",
    ...ctx,
  };
  context['active.' + (ctx.active || page)] = 'is-active';
  const raw = {
    i18nScript: `<script>window.TM_LANG=${JSON.stringify(lang)};window.TM_I18N=${JSON.stringify(dict).replace(/</g, '\\u003c')};</script>`,
  };
  let html = readView(`pages/${page}.html`);
  html = html.replace(/\{\{>\s*([\w-]+)\s*\}\}/g, (_, name) => readView(`partials/${name}.html`));
  html = html.replace(/<!--lang:(\w+)-->([\s\S]*?)<!--\/lang-->/g, (_, l, body) => (l === lang ? body : ''));
  html = html.replace(/\{\{\{\s*([\w.]+)\s*\}\}\}/g, (_, key) => raw[key] ?? '');
  html = html.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_, key) => esc(context[key] ?? ''));
  // Seuls les scripts du site portent le jeton (nonce) autorisé par la politique de sécurité
  if (req.nonce) html = html.replace(/<script(?=[\s>])/g, `<script nonce="${req.nonce}"`);
  return html;
}

function countVisit() {
  const k = monthKey();
  data.visits[k] = (data.visits[k] || 0) + 1;
  db.save();
}

/* ========================================================================== */
/* Envoi de fichiers                                                          */
/* ========================================================================== */
const EXT_BY_MIME = {
  'image/jpeg': '.jpg', 'image/png': '.png', 'image/webp': '.webp', 'image/avif': '.avif', 'image/gif': '.gif', 'image/heic': '.heic',
  'video/mp4': '.mp4', 'video/webm': '.webm', 'video/quicktime': '.mov',
  'application/pdf': '.pdf', 'application/msword': '.doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': '.docx',
  'application/vnd.ms-excel': '.xls', 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': '.xlsx',
  'application/zip': '.zip', 'text/plain': '.txt',
};
const IMAGE_RE = /^image\/(jpeg|png|webp|avif|gif|heic)$/;
const VIDEO_RE = /^video\/(mp4|webm|quicktime)$/;
const DOC_RE = /^(application\/(pdf|msword|zip|vnd\.ms-excel|vnd\.openxmlformats-officedocument\.(wordprocessingml\.document|spreadsheetml\.sheet))|text\/plain)$/;

function makeUpload({ maxMb, accept, files = 20, dir = UPLOAD_DIR }) {
  return multer({
    storage: multer.diskStorage({
      destination: dir,
      filename: (req, file, cb) => cb(null, Date.now().toString(36) + '-' + crypto.randomBytes(8).toString('hex') + (EXT_BY_MIME[file.mimetype] || '.bin')),
    }),
    limits: { fileSize: maxMb * 1024 * 1024, files },
    fileFilter: (req, file, cb) => cb(null, accept.some((re) => re.test(file.mimetype))),
  });
}
const uploads = {
  vehicle: makeUpload({ maxMb: 250, accept: [IMAGE_RE, VIDEO_RE], files: 40 }),
  category: makeUpload({ maxMb: 15, accept: [IMAGE_RE], files: 1 }),
  adminChat: makeUpload({ maxMb: 250, accept: [IMAGE_RE, VIDEO_RE, DOC_RE], files: 20, dir: PRIVATE_DIR }),
  clientChat: makeUpload({ maxMb: 25, accept: [IMAGE_RE, VIDEO_RE, DOC_RE], files: 5, dir: PRIVATE_DIR }),
};

// Vérifie la signature binaire du fichier : un fichier renommé (ex. script déguisé en .jpg) est refusé
function contentMatches(file) {
  let b;
  try { const fd = fs.openSync(file.path, 'r'); b = Buffer.alloc(512); const n = fs.readSync(fd, b, 0, 512, 0); fs.closeSync(fd); b = b.subarray(0, n); } catch { return false; }
  const at = (off, hex) => b.length >= off + hex.length / 2 && b.subarray(off, off + hex.length / 2).toString('hex') === hex;
  const ascii = (off, txt) => b.subarray(off, off + txt.length).toString('latin1') === txt;
  switch (file.mimetype) {
    case 'image/jpeg': return at(0, 'ffd8ff');
    case 'image/png': return at(0, '89504e470d0a1a0a');
    case 'image/gif': return ascii(0, 'GIF8');
    case 'image/webp': return ascii(0, 'RIFF') && ascii(8, 'WEBP');
    case 'image/avif': case 'image/heic': case 'video/mp4': case 'video/quicktime': return ascii(4, 'ftyp') || (file.mimetype === 'video/quicktime' && (ascii(4, 'moov') || ascii(4, 'mdat') || ascii(4, 'wide')));
    case 'video/webm': return at(0, '1a45dfa3');
    case 'application/pdf': return ascii(0, '%PDF');
    case 'application/zip':
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
    case 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': return at(0, '504b0304');
    case 'application/msword': case 'application/vnd.ms-excel': return at(0, 'd0cf11e0a1b11ae1');
    case 'text/plain': return !b.includes(0);
    default: return false;
  }
}
const uploadedFiles = (req) => (req.files ? (Array.isArray(req.files) ? req.files : Object.values(req.files).flat()) : []).concat(req.file ? [req.file] : []);
const discardUploads = (req) => uploadedFiles(req).forEach((f) => fs.promises.unlink(f.path).catch(() => {}));
const withUpload = (handler, maxMb) => (req, res, next) => handler(req, res, (err) => {
  if (err) { discardUploads(req); return res.status(400).json({ error: err.code === 'LIMIT_FILE_SIZE' ? `Fichier trop lourd (${maxMb} Mo maximum).` : 'Envoi des fichiers impossible.' }); }
  const bad = uploadedFiles(req).filter((f) => !contentMatches(f));
  if (bad.length) {
    discardUploads(req);
    console.warn(`[sécurité] Fichier refusé (contenu ne correspondant pas au type déclaré) depuis ${req.ip} : ${bad.map((f) => f.originalname).join(', ')}`);
    return res.status(400).json({ error: 'Fichier refusé : son contenu ne correspond pas à son format. / File rejected: content does not match its format.' });
  }
  next();
});
const fileKind = (mime) => (IMAGE_RE.test(mime) ? 'image' : VIDEO_RE.test(mime) ? 'video' : 'file');
// Pièce jointe privée : on ne stocke que le nom du fichier ; l'adresse dépend de qui la consulte
const attachmentFrom = (f) => ({ file: f.filename, name: str(Buffer.from(f.originalname, 'latin1').toString('utf8'), 160) || f.filename, type: fileKind(f.mimetype), size: f.size });
const attachmentUrl = (a, base) => (a.file ? `${base}/${encodeURIComponent(a.file)}` : a.url);
const messageFor = (m, base) => ({ ...m, attachments: (m.attachments || []).map((a) => ({ ...a, url: attachmentUrl(a, base), file: undefined })) });
const clientBase = (o) => `/commande/${o.token}/fichiers`;
const ADMIN_FILES = '/admin/fichiers';
function removeAttachment(a) {
  if (a.file) fs.promises.unlink(path.join(PRIVATE_DIR, path.basename(a.file))).catch(() => {});
  else if (!a.shared) removeUpload(a.url);
}
function sendPrivateFile(res, a) {
  const file = path.join(PRIVATE_DIR, path.basename(a.file));
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  res.setHeader('Content-Security-Policy', "default-src 'none'; img-src 'self'; media-src 'self'; style-src 'unsafe-inline'; sandbox");
  const disposition = a.type === 'image' || a.type === 'video' ? 'inline' : 'attachment';
  res.setHeader('Content-Disposition', `${disposition}; filename*=UTF-8''${encodeURIComponent(a.name || a.file)}`);
  res.sendFile(file, (err) => { if (err && !res.headersSent) res.status(404).end(); });
}
const findAttachment = (orderId, file) => {
  for (const m of data.messages) if (m.orderId === orderId) for (const a of m.attachments || []) if (a.file === file) return a;
  return null;
};
const CLIENT_QUOTA = 300 * 1024 * 1024; // pièces jointes client par commande

/* ========================================================================== */
/* Application                                                                */
/* ========================================================================== */
const app = express();
app.disable('x-powered-by');
// Derrière un proxy (Nginx, Render, Railway…) : TRUST_PROXY=1. Sinon l'en-tête X-Forwarded-For est ignoré
// (il pourrait être falsifié pour contourner les limites anti-abus).
const TRUST = process.env.TRUST_PROXY;
app.set('trust proxy', TRUST ? (/^\d+$/.test(TRUST) ? Number(TRUST) : TRUST === 'true' ? true : TRUST) : false);

app.use((req, res, next) => {
  req.nonce = crypto.randomBytes(16).toString('base64');
  res.setHeader('Content-Security-Policy', [
    "default-src 'self'",
    `script-src 'self' 'nonce-${req.nonce}'`,
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob:",
    "media-src 'self' blob:",
    "connect-src 'self'",
    "frame-src 'none'", "frame-ancestors 'none'", "object-src 'none'", "base-uri 'self'", "form-action 'self'",
    ...(IS_PROD ? ['upgrade-insecure-requests'] : []),
  ].join('; '));
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Referrer-Policy', 'strict-origin-when-cross-origin');
  res.setHeader('X-Frame-Options', 'DENY');
  res.setHeader('Permissions-Policy', 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()');
  res.setHeader('Cross-Origin-Opener-Policy', 'same-origin');
  res.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  if (IS_PROD && req.secure) res.setHeader('Strict-Transport-Security', 'max-age=31536000; includeSubDomains');
  // Pages et données sensibles : jamais en cache, jamais indexées
  if (/^\/(admin|commande|api\/admin|api\/orders|mes-commandes)/.test(req.path)) {
    res.setHeader('Cache-Control', 'no-store');
    res.setHeader('X-Robots-Tag', 'noindex, nofollow');
  }
  req.lang = getLang(req);
  next();
});

// Protection contre les requêtes envoyées depuis un autre site (CSRF)
app.use('/api', (req, res, next) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(req.method)) return next();
  if (req.headers['sec-fetch-site'] === 'cross-site') return res.status(403).json({ error: 'Requête refusée.' });
  const origin = req.headers.origin;
  if (origin && origin !== 'null') {
    let host = '';
    try { host = new URL(origin).host; } catch { /* invalide */ }
    if (host !== req.headers.host) return res.status(403).json({ error: 'Requête refusée.' });
  } else if (origin === 'null') return res.status(403).json({ error: 'Requête refusée.' });
  next();
});

app.use(express.json({ limit: '300kb' }));
app.use('/uploads', express.static(UPLOAD_DIR, {
  maxAge: '30d', dotfiles: 'deny', index: false,
  setHeaders: (res, file) => { if (!/\.(jpe?g|png|webp|avif|gif|heic|mp4|webm|mov)$/i.test(file)) res.setHeader('Content-Disposition', 'attachment'); },
}));

app.get('/robots.txt', (req, res) => res.type('text/plain').send('User-agent: *\nDisallow: /admin\nDisallow: /commande/\nDisallow: /commander/\nDisallow: /mes-commandes\nDisallow: /api/\n'));
app.use(express.static(PUBLIC_DIR, { maxAge: IS_PROD ? '7d' : 0, index: false }));

// Changement de langue
app.get('/lang/:code', (req, res) => {
  const code = i18n.LANGS.includes(req.params.code) ? req.params.code : 'fr';
  res.setHeader('Set-Cookie', `tm_lang=${code}; Path=/; Max-Age=31536000; SameSite=Lax`);
  const next = typeof req.query.next === 'string' && req.query.next.startsWith('/') && !req.query.next.startsWith('//') ? req.query.next : '/';
  res.redirect(next);
});

// Pages publiques simples
const pages = {
  '/': ['home', { fr: "THOMAS MOBILITY — Véhicules neufs et d'occasion", en: 'THOMAS MOBILITY — New and used vehicles' }],
  '/vehicules': ['catalogue', { fr: 'Nos véhicules — THOMAS MOBILITY', en: 'Our vehicles — THOMAS MOBILITY' }],
  '/a-propos': ['about', { fr: 'À propos — THOMAS MOBILITY', en: 'About — THOMAS MOBILITY' }],
  '/contact': ['contact', { fr: 'Contact — THOMAS MOBILITY', en: 'Contact — THOMAS MOBILITY' }],
  '/mes-commandes': ['my-orders', { fr: 'Mes commandes — THOMAS MOBILITY', en: 'My orders — THOMAS MOBILITY' }],
  '/mentions-legales': ['legal', { fr: 'Mentions légales — THOMAS MOBILITY', en: 'Legal notice — THOMAS MOBILITY' }],
  '/confidentialite': ['privacy', { fr: 'Politique de confidentialité — THOMAS MOBILITY', en: 'Privacy policy — THOMAS MOBILITY' }],
  '/cgv': ['cgv', { fr: 'Conditions générales de vente — THOMAS MOBILITY', en: 'Terms of sale — THOMAS MOBILITY' }],
};
for (const [route, [page, titles]] of Object.entries(pages)) {
  app.get(route, (req, res) => { countVisit(); res.send(render(req, page, { title: titles[req.lang] })); });
}

const findVisibleVehicle = (slug) => data.vehicles.find((x) => x.slug === slug && x.status !== 'draft');
const notFound = (req, res) => res.status(404).send(render(req, '404', { title: (req.lang === 'en' ? 'Page not found' : 'Page introuvable') + ' — THOMAS MOBILITY' }));

app.get('/vehicules/:slug', (req, res) => {
  const v = findVisibleVehicle(req.params.slug);
  if (!v) return notFound(req, res);
  countVisit();
  const pv = publicVehicle(v);
  const desc = (req.lang === 'en' && v.descriptionEn) || v.description || '';
  res.send(render(req, 'vehicle', {
    title: `${v.brand} ${v.model} (${v.year}) — THOMAS MOBILITY`,
    description: `${v.brand} ${v.model} ${v.year} — ${fmtEUR(v.price)}. ${desc.slice(0, 140)}`,
    ogImage: pv.cover || '/assets/logo-square.jpg',
    active: 'catalogue',
  }));
});

app.get('/commander/:slug', (req, res) => {
  const v = findVisibleVehicle(req.params.slug);
  if (!v) return notFound(req, res);
  res.send(render(req, 'checkout', { title: (req.lang === 'en' ? 'Order' : 'Commander') + ` ${v.brand} ${v.model} — THOMAS MOBILITY`, active: 'catalogue' }));
});

const findOrderByToken = (token) => (typeof token === 'string' && token.length >= 32 ? data.orders.find((o) => safeEqual(o.token, token)) : null);

app.get('/commande/:token', (req, res) => {
  const o = findOrderByToken(req.params.token);
  if (!o) return notFound(req, res);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Robots-Tag', 'noindex');
  res.send(render(req, 'order', { title: `${o.number} — THOMAS MOBILITY` }));
});

app.get('/commande/:token/recapitulatif', (req, res) => {
  const o = findOrderByToken(req.params.token);
  if (!o) return notFound(req, res);
  res.setHeader('X-Robots-Tag', 'noindex');
  res.send(render(req, 'order-print', { title: `${o.number} — THOMAS MOBILITY` }));
});

// Espace administrateur
// Fichiers privés de la discussion : client (avec son lien secret) ou administrateur connecté uniquement
app.get('/commande/:token/fichiers/:file', (req, res) => {
  const o = findOrderByToken(req.params.token);
  const a = o && findAttachment(o.id, req.params.file);
  if (!a) return res.status(404).end();
  sendPrivateFile(res, a);
});
app.get('/admin/fichiers/:file', (req, res) => {
  if (!isAdmin(req)) return res.status(401).end();
  let a = null;
  for (const m of data.messages) { a = (m.attachments || []).find((x) => x.file === req.params.file); if (a) break; }
  if (!a) return res.status(404).end();
  sendPrivateFile(res, a);
});

app.get('/admin', (req, res) => {
  if (!isAdmin(req)) return res.redirect('/admin/connexion');
  res.setHeader('Cache-Control', 'no-store');
  req.lang = 'fr';
  res.send(render(req, 'admin', { title: 'Espace administrateur — THOMAS MOBILITY' }));
});
app.get('/admin/connexion', (req, res) => {
  if (isAdmin(req)) return res.redirect('/admin');
  req.lang = 'fr';
  res.send(render(req, 'login', { title: 'Connexion administrateur — THOMAS MOBILITY' }));
});

/* ============================== API publique ============================== */
app.get('/api/site', (req, res) => {
  const s = localizedSettings(req.lang);
  res.json({
    settings: {
      heroTitle: s.heroTitle, heroSubtitle: s.heroSubtitle, whatsapp: s.whatsapp, phone: s.phone, email: s.email,
      depositMin: int(s.depositMin, 1, 100), depositMax: int(s.depositMax, 1, 100), maxInstallments: int(s.maxInstallments, 2, 60),
    },
    categories: data.categories.map((c) => ({ ...c, count: data.vehicles.filter((v) => v.category === c.id && ['published', 'reserved'].includes(v.status)).length })),
    testimonials: data.testimonials.filter((t) => t.published),
  });
});

app.get('/api/vehicles', (req, res) => {
  let list = data.vehicles.filter((v) => v.status === 'published' || v.status === 'reserved');
  if (req.query.featured) list = list.filter((v) => v.featured);
  list.sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt)));
  res.json(list.map(publicVehicle));
});

app.get('/api/vehicles/:slug', (req, res) => {
  const v = findVisibleVehicle(req.params.slug);
  if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
  const similar = data.vehicles
    .filter((x) => x.id !== v.id && x.status === 'published')
    .sort((a, b) => (b.category === v.category) - (a.category === v.category) || Math.abs(a.price - v.price) - Math.abs(b.price - v.price))
    .slice(0, 3).map(publicVehicle);
  res.json({ vehicle: publicVehicle(v), similar });
});

app.post('/api/inquiries', rateLimit({ windowMs: 3600e3, max: 10 }), (req, res) => {
  const b = req.body || {};
  if (b.website) return res.json({ ok: true });
  const inq = {
    id: db.uid('d'), vehicleId: str(b.vehicleId, 40) || null, vehicleLabel: '',
    name: str(b.name, 120), email: str(b.email, 160), phone: str(b.phone, 40), country: str(b.country, 80),
    subject: str(b.subject, 120), message: str(b.message, 4000), lang: req.lang, status: 'new', createdAt: new Date().toISOString(),
  };
  if (!inq.name || !inq.email || !inq.phone || !inq.country || !inq.message) return res.status(400).json({ error: i18n.t(req.lang, 'form.error') });
  if (!isEmail(inq.email)) return res.status(400).json({ error: 'E-mail invalide / Invalid email.' });
  if (inq.vehicleId) { const v = data.vehicles.find((x) => x.id === inq.vehicleId); inq.vehicleLabel = v ? `${v.brand} ${v.model} (${v.year})` : ''; }
  data.inquiries.unshift(inq);
  db.save();
  sendMail(adminEmail(), `Nouvelle demande — ${inq.vehicleLabel || inq.subject || inq.name}`,
    `Nom : ${inq.name}\nE-mail : ${inq.email}\nTéléphone : ${inq.phone}\nPays : ${inq.country}\n${inq.vehicleLabel ? 'Véhicule : ' + inq.vehicleLabel : 'Objet : ' + inq.subject}\n\n${inq.message}`, inq.email);
  res.json({ ok: true });
});

/* ------------------------------- Commandes -------------------------------- */
function publicOrder(o) {
  const { token, adminNote, ...rest } = o; // eslint-disable-line no-unused-vars
  return { ...rest, ...orderSummary(o) };
}
function addMessage(order, msg) {
  const m = {
    id: db.uid('m'), orderId: order.id, from: msg.from, text: str(msg.text, 5000), key: msg.key || null, vars: msg.vars || null,
    attachments: msg.attachments || [], createdAt: new Date().toISOString(),
    readByAdmin: msg.from !== 'client', readByClient: msg.from === 'client',
  };
  data.messages.push(m);
  order.updatedAt = m.createdAt;
  return m;
}

app.post('/api/orders', rateLimit({ windowMs: 3600e3, max: 8 }), (req, res) => {
  const b = req.body || {};
  const lang = req.lang;
  const v = data.vehicles.find((x) => x.id === b.vehicleId);
  if (!v || v.status !== 'published') return res.status(400).json({ error: i18n.t(lang, 'co.unavailable') });
  const c = b.customer || {}; const d = b.delivery || {};
  const customer = { name: str(c.name, 120), email: str(c.email, 160), phone: str(c.phone, 40), country: str(c.country, 80), city: str(c.city, 80), address: str(c.address, 200), zip: str(c.zip, 20) };
  if (!customer.name || !customer.email || !customer.phone || !customer.country) return res.status(400).json({ error: i18n.t(lang, 'form.error') });
  if (!isEmail(customer.email)) return res.status(400).json({ error: 'E-mail invalide / Invalid email.' });
  if (!bool(b.acceptCgv)) return res.status(400).json({ error: lang === 'en' ? 'Please accept the terms of sale.' : 'Merci d\'accepter les conditions générales de vente.' });
  const delivery = d.mode === 'pickup' ? { mode: 'pickup' } : {
    mode: 'home', address: str(d.address, 200) || customer.address, city: str(d.city, 80) || customer.city,
    zip: str(d.zip, 20) || customer.zip, country: str(d.country, 80) || customer.country,
  };
  if (delivery.mode === 'home' && (!delivery.address || !delivery.city || !delivery.country)) {
    return res.status(400).json({ error: lang === 'en' ? 'Please enter the delivery address.' : 'Merci de renseigner l\'adresse de livraison.' });
  }
  data.counters.order = (data.counters.order || 0) + 1;
  const now = new Date();
  const order = {
    id: db.uid('o'), number: `TM-${now.getFullYear()}-${String(data.counters.order).padStart(4, '0')}`,
    token: crypto.randomBytes(24).toString('hex'), lang,
    vehicleId: v.id,
    vehicle: { id: v.id, slug: v.slug, brand: v.brand, model: v.model, year: v.year, condition: v.condition, mileage: v.mileage, fuel: v.fuel, transmission: v.transmission, cover: publicVehicle(v).cover, price: v.price },
    customer, delivery, notes: str(b.notes, 2000),
    total: v.price, payment: buildSchedule(v.price, b.payment || {}),
    status: 'pending', createdAt: now.toISOString(), updatedAt: now.toISOString(), adminNote: '',
  };
  data.orders.unshift(order);
  addMessage(order, { from: 'system', key: 'sys.order_created' });
  if (order.notes) addMessage(order, { from: 'client', text: order.notes });
  db.saveNow();

  const link = `${siteUrl(req)}/commande/${order.token}`;
  sendMail(adminEmail(), `Nouvelle commande ${order.number} — ${v.brand} ${v.model}`,
    `Client : ${customer.name} (${customer.email}, ${customer.phone}, ${customer.country})\nVéhicule : ${v.brand} ${v.model} (${v.year}) — ${fmtEUR(v.price)}\nPaiement : ${i18n.t('fr', 'paymode.' + order.payment.mode)}\n\nGérer la commande : ${siteUrl(req)}/admin#orders`, customer.email);
  sendMail(customer.email, `${i18n.t(lang, 'o.number')} ${order.number} — THOMAS MOBILITY`,
    `${i18n.t(lang, 'sys.order_created')}\n\n${i18n.t(lang, 'o.saveLink')}\n${link}`);
  res.json({ token: order.token, number: order.number });
});

app.get('/api/orders/:token', (req, res) => {
  const o = findOrderByToken(req.params.token);
  if (!o) return res.status(404).json({ error: i18n.t(req.lang, 'o.notFound') });
  const since = typeof req.query.since === 'string' ? req.query.since : '';
  const all = data.messages.filter((m) => m.orderId === o.id);
  let changed = false;
  for (const m of all) if (!m.readByClient) { m.readByClient = true; changed = true; }
  if (changed) db.save();
  const s = localizedSettings(req.lang);
  res.json({
    order: publicOrder(o),
    messages: (since ? all.filter((m) => m.createdAt > since) : all).map((m) => messageFor(m, clientBase(o))),
    paymentInstructions: s.paymentInstructions || '',
    whatsapp: s.whatsapp,
  });
});

app.post('/api/orders/:token/messages', rateLimit({ windowMs: 10 * 60e3, max: 60 }), withUpload(uploads.clientChat.array('files', 5), 25), (req, res) => {
  const o = findOrderByToken(req.params.token);
  if (!o) return res.status(404).json({ error: i18n.t(req.lang, 'o.notFound') });
  const attachments = (req.files || []).map(attachmentFrom);
  const used = data.messages.filter((x) => x.orderId === o.id && x.from === 'client').reduce((sum, x) => sum + (x.attachments || []).reduce((a, f) => a + (f.size || 0), 0), 0);
  if (used + attachments.reduce((a, f) => a + f.size, 0) > CLIENT_QUOTA) {
    discardUploads(req);
    return res.status(400).json({ error: req.lang === 'en' ? 'Storage limit reached for this order. Please send large files by email.' : 'Limite de fichiers atteinte pour cette commande. Envoyez les gros fichiers par e-mail.' });
  }
  const text = str(req.body.text, 5000);
  if (!text && !attachments.length) return res.status(400).json({ error: 'Message vide.' });
  const m = addMessage(o, { from: 'client', text, attachments });
  db.save();
  sendMail(adminEmail(), `Nouveau message — ${o.number} (${o.customer.name})`,
    `${text || '(pièce jointe)'}\n\n${attachments.map((a) => a.name).join('\n')}\n\nRépondre : ${siteUrl(req)}/admin#orders`, o.customer.email);
  res.json(messageFor(m, clientBase(o)));
});

// Retrouver une commande depuis un autre appareil : numéro + e-mail utilisé lors de la commande
app.post('/api/orders/find', rateLimit({ windowMs: 15 * 60e3, max: 10 }), (req, res) => {
  const number = str(req.body && req.body.number, 40).toUpperCase().replace(/\s+/g, '');
  const email = str(req.body && req.body.email, 160).toLowerCase();
  const o = number && email ? data.orders.find((x) => x.number.toUpperCase() === number && x.customer.email.toLowerCase() === email) : null;
  if (!o) return res.status(404).json({ error: i18n.t(req.lang, 'mo.find.notFound') });
  res.json({ token: o.token });
});

app.post('/api/orders/lookup', (req, res) => {
  const tokens = Array.isArray(req.body && req.body.tokens) ? req.body.tokens.slice(0, 50) : [];
  const out = [];
  for (const t of tokens) {
    const o = findOrderByToken(t);
    if (!o) continue;
    const unread = data.messages.filter((m) => m.orderId === o.id && !m.readByClient).length;
    out.push({ token: t, number: o.number, status: o.status, createdAt: o.createdAt, total: o.total, vehicle: o.vehicle, unread });
  }
  res.json(out);
});

/* =========================== API administrateur =========================== */
app.post('/api/admin/login', rateLimit({ windowMs: 15 * 60e3, max: 20 }), (req, res) => {
  const locked = loginLockedFor(req.ip);
  if (locked) return res.status(429).json({ error: `Trop d'essais incorrects. Réessayez dans ${Math.ceil(locked / 60e3)} min.` });
  // En production, le mot de passe « admin » par défaut est interdit
  if (IS_PROD && usesDefaultPassword() && DEFAULT_IS_WEAK) {
    return res.status(403).json({ error: 'Connexion désactivée : définissez la variable ADMIN_PASSWORD sur le serveur avant la première connexion.' });
  }
  if (!checkPassword(str(req.body && req.body.password, 200))) {
    loginFailed(req.ip);
    // Petit délai pour ralentir les tentatives automatiques
    return setTimeout(() => res.status(401).json({ error: 'Mot de passe incorrect.' }), 600 + Math.random() * 400);
  }
  loginFails.delete(req.ip);
  setAdminCookie(req, res);
  res.json({ ok: true });
});
app.post('/api/admin/logout', (req, res) => {
  res.setHeader('Set-Cookie', 'tm_admin=; HttpOnly; Path=/; SameSite=Strict; Max-Age=0');
  res.json({ ok: true });
});
app.use('/api/admin', (req, res, next) => (isAdmin(req) ? next() : res.status(401).json({ error: 'Session expirée, veuillez vous reconnecter.' })));

function adminOrderSummary(o) {
  const msgs = data.messages.filter((m) => m.orderId === o.id);
  const last = msgs[msgs.length - 1];
  return { ...o, ...orderSummary(o), unread: msgs.filter((m) => !m.readByAdmin).length, lastMessage: last ? { from: last.from, text: last.text, key: last.key, vars: last.vars, createdAt: last.createdAt, files: last.attachments.length } : null };
}

app.get('/api/admin/data', (req, res) => {
  const since = Date.now() - 30 * 86400e3;
  const activeOrders = data.orders.filter((o) => o.status !== 'cancelled');
  res.json({
    settings: data.settings,
    categories: data.categories,
    vehicles: data.vehicles.map(publicVehicle).sort((a, b) => String(b.createdAt).localeCompare(String(a.createdAt))),
    inquiries: data.inquiries,
    testimonials: data.testimonials,
    orders: data.orders.map(adminOrderSummary),
    stats: {
      total: data.vehicles.length,
      published: data.vehicles.filter((v) => v.status === 'published').length,
      reserved: data.vehicles.filter((v) => v.status === 'reserved').length,
      sold30: data.vehicles.filter((v) => v.status === 'sold' && v.soldAt && Date.parse(v.soldAt) > since).length,
      sold: data.vehicles.filter((v) => v.status === 'sold').length,
      inquiries: data.inquiries.length,
      newInquiries: data.inquiries.filter((i) => i.status === 'new').length,
      orders: activeOrders.length,
      pendingOrders: data.orders.filter((o) => o.status === 'pending').length,
      unreadMessages: data.messages.filter((m) => !m.readByAdmin).length,
      cashed: activeOrders.reduce((s, o) => s + orderSummary(o).paid, 0),
      toCash: activeOrders.reduce((s, o) => s + orderSummary(o).remaining, 0),
      visitsMonth: data.visits[monthKey()] || 0,
      visits: data.visits,
    },
    defaultPassword: !(data.auth && data.auth.passwordHash) && !process.env.ADMIN_PASSWORD,
  });
});

/* -------------------------------- Véhicules -------------------------------- */
function vehicleFromBody(b, existing = {}) {
  const specs = parseJSON(b.specs, []);
  return {
    brand: str(b.brand, 80), model: str(b.model, 120),
    category: data.categories.some((c) => c.id === b.category) ? b.category : (existing.category || (data.categories[0] || {}).id || ''),
    condition: b.condition === 'new' ? 'new' : 'used',
    year: String(b.year ?? '').trim() ? int(b.year, 1900, 2100) : (existing.year || new Date().getFullYear()),
    mileage: int(b.mileage, 0, 5e6), price: int(b.price, 0, 1e9),
    fuel: FUELS.includes(b.fuel) ? b.fuel : '', transmission: TRANSMISSIONS.includes(b.transmission) ? b.transmission : '',
    power: str(b.power, 60), doors: int(b.doors, 0, 9), seats: int(b.seats, 0, 99), color: str(b.color, 60),
    description: str(b.description, 8000), descriptionEn: str(b.descriptionEn, 8000),
    equipment: lines(b.equipment), equipmentEn: lines(b.equipmentEn),
    specs: (Array.isArray(specs) ? specs : []).slice(0, 60)
      .map((s) => ({ label: str(s && s.label, 80), labelEn: str(s && s.labelEn, 80), value: str(s && s.value, 160) }))
      .filter((s) => s.label && s.value),
    featured: bool(b.featured), available: b.available === undefined ? true : bool(b.available),
    status: VEHICLE_STATUSES.includes(b.status) ? b.status : (existing.status || 'published'),
  };
}

function mediaFromRequest(req, existing = []) {
  const order = parseJSON(req.body.order, []);
  const fresh = (req.files || []).map((f) => ({ url: '/uploads/' + f.filename, type: fileKind(f.mimetype) }));
  const media = [];
  for (const item of Array.isArray(order) ? order : []) {
    if (typeof item !== 'string') continue;
    if (item.startsWith('new:')) { const f = fresh[Number(item.slice(4))]; if (f && !media.includes(f)) media.push(f); } else {
      const old = existing.find((m) => m.url === item);
      if (old && !media.includes(old)) media.push(old);
    }
  }
  for (const f of fresh) if (!media.includes(f)) media.push(f);
  return media;
}

app.post('/api/admin/vehicles', withUpload(uploads.vehicle.array('media', 40), 250), (req, res) => {
  const fields = vehicleFromBody(req.body);
  if (!fields.brand || !fields.model) return res.status(400).json({ error: 'Marque et modèle sont obligatoires.' });
  const now = new Date().toISOString();
  const v = { id: db.uid('v'), slug: uniqueSlug(`${fields.brand} ${fields.model} ${fields.year}`), ...fields, media: mediaFromRequest(req), createdAt: now, updatedAt: now };
  if (v.status === 'sold') v.soldAt = now;
  data.vehicles.unshift(v);
  db.save();
  res.json(publicVehicle(v));
});

app.put('/api/admin/vehicles/:id', withUpload(uploads.vehicle.array('media', 40), 250), (req, res) => {
  const v = data.vehicles.find((x) => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
  const fields = vehicleFromBody(req.body, v);
  if (!fields.brand || !fields.model) return res.status(400).json({ error: 'Marque et modèle sont obligatoires.' });
  const media = mediaFromRequest(req, v.media);
  for (const old of v.media) if (!media.includes(old)) removeUpload(old.url);
  if (fields.status === 'sold' && v.status !== 'sold') v.soldAt = new Date().toISOString();
  if (fields.brand !== v.brand || fields.model !== v.model || fields.year !== v.year) v.slug = uniqueSlug(`${fields.brand} ${fields.model} ${fields.year}`, v.id);
  Object.assign(v, fields, { media, updatedAt: new Date().toISOString() });
  db.save();
  res.json(publicVehicle(v));
});

app.patch('/api/admin/vehicles/:id', (req, res) => {
  const v = data.vehicles.find((x) => x.id === req.params.id);
  if (!v) return res.status(404).json({ error: 'Véhicule introuvable' });
  const b = req.body || {};
  if (VEHICLE_STATUSES.includes(b.status)) { if (b.status === 'sold' && v.status !== 'sold') v.soldAt = new Date().toISOString(); v.status = b.status; }
  if (b.featured !== undefined) v.featured = bool(b.featured);
  if (b.available !== undefined) v.available = bool(b.available);
  v.updatedAt = new Date().toISOString();
  db.save();
  res.json(publicVehicle(v));
});

app.delete('/api/admin/vehicles/:id', (req, res) => {
  const i = data.vehicles.findIndex((x) => x.id === req.params.id);
  if (i < 0) return res.status(404).json({ error: 'Véhicule introuvable' });
  const [v] = data.vehicles.splice(i, 1);
  const usedByOrder = new Set(data.orders.map((o) => o.vehicle.cover));
  v.media.forEach((m) => { if (!usedByOrder.has(m.url)) removeUpload(m.url); });
  db.save();
  res.json({ ok: true });
});

/* -------------------------------- Commandes -------------------------------- */
app.get('/api/admin/orders/:id', (req, res) => {
  const o = data.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'Commande introuvable' });
  const messages = data.messages.filter((m) => m.orderId === o.id);
  let changed = false;
  for (const m of messages) if (!m.readByAdmin) { m.readByAdmin = true; changed = true; }
  if (changed) db.save();
  const v = data.vehicles.find((x) => x.id === o.vehicleId);
  res.json({ order: { ...o, ...orderSummary(o) }, messages: messages.map((m) => messageFor(m, ADMIN_FILES)), vehicleMedia: v ? v.media : [] });
});

app.patch('/api/admin/orders/:id', (req, res) => {
  const o = data.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'Commande introuvable' });
  const b = req.body || {};
  const v = data.vehicles.find((x) => x.id === o.vehicleId);
  if (ORDER_STATUSES.includes(b.status) && b.status !== o.status) {
    o.status = b.status;
    addMessage(o, { from: 'system', key: 'sys.status', vars: { status: 'o.status.' + b.status } });
    if (v && b.autoVehicle !== false) {
      if (['confirmed', 'payment', 'shipping'].includes(b.status) && v.status === 'published') v.status = 'reserved';
      if (b.status === 'delivered' && v.status !== 'sold') { v.status = 'sold'; v.soldAt = new Date().toISOString(); }
      if (b.status === 'cancelled' && v.status === 'reserved') v.status = 'published';
    }
  }
  if (b.total !== undefined && int(b.total, 0, 1e9) !== o.total) {
    o.total = int(b.total, 0, 1e9);
    o.payment = buildSchedule(o.total, o.payment, o.payment.lines);
    addMessage(o, { from: 'system', key: 'sys.amount_updated', vars: { amount: o.total } });
  }
  if (b.payment && PAYMENT_MODES.includes(b.payment.mode)) {
    o.payment = buildSchedule(o.total, b.payment, o.payment.mode === b.payment.mode ? o.payment.lines : []);
  }
  if (Number.isInteger(b.lineIndex) && o.payment.lines[b.lineIndex]) {
    const l = o.payment.lines[b.lineIndex];
    l.paid = bool(b.paid);
    l.paidAt = l.paid ? new Date().toISOString() : undefined;
    if (l.paid) addMessage(o, { from: 'system', key: 'sys.payment_received', vars: { amount: l.amount } });
  }
  if (b.adminNote !== undefined) o.adminNote = str(b.adminNote, 4000);
  o.updatedAt = new Date().toISOString();
  db.save();
  res.json({ ...o, ...orderSummary(o) });
});

app.post('/api/admin/orders/:id/messages', withUpload(uploads.adminChat.array('files', 20), 250), (req, res) => {
  const o = data.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'Commande introuvable' });
  const attachments = (req.files || []).map(attachmentFrom);
  // Médias du véhicule déjà en ligne, partagés dans la discussion
  const v = data.vehicles.find((x) => x.id === o.vehicleId);
  const shared = parseJSON(req.body.vehicleMedia, []);
  if (v && Array.isArray(shared)) {
    for (const url of shared) {
      const m = v.media.find((x) => x.url === url);
      if (m) attachments.push({ url: m.url, name: path.basename(m.url), type: m.type, size: 0, shared: true });
    }
  }
  const text = str(req.body.text, 5000);
  if (!text && !attachments.length) return res.status(400).json({ error: 'Message vide.' });
  const m = addMessage(o, { from: 'admin', text, attachments });
  db.save();
  sendMail(o.customer.email, `${o.number} — ${o.lang === 'en' ? 'New message from THOMAS MOBILITY' : 'Nouveau message de THOMAS MOBILITY'}`,
    `${text || ''}\n\n${o.lang === 'en' ? 'Open your order:' : 'Ouvrir votre commande :'} ${siteUrl(req)}/commande/${o.token}`);
  res.json(messageFor(m, ADMIN_FILES));
});

app.delete('/api/admin/orders/:id', (req, res) => {
  const o = data.orders.find((x) => x.id === req.params.id);
  if (!o) return res.status(404).json({ error: 'Commande introuvable' });
  const vehicleUrls = new Set(data.vehicles.flatMap((v) => v.media.map((m) => m.url)));
  for (const m of data.messages.filter((x) => x.orderId === o.id)) {
    for (const a of m.attachments) if (a.file || (!a.shared && !vehicleUrls.has(a.url))) removeAttachment(a);
  }
  data.messages = data.messages.filter((x) => x.orderId !== o.id);
  data.orders = data.orders.filter((x) => x.id !== o.id);
  db.save();
  res.json({ ok: true });
});

/* -------------------------------- Demandes -------------------------------- */
app.patch('/api/admin/inquiries/:id', (req, res) => {
  const inq = data.inquiries.find((x) => x.id === req.params.id);
  if (!inq) return res.status(404).json({ error: 'Demande introuvable' });
  if (['new', 'in_progress', 'done'].includes(req.body.status)) inq.status = req.body.status;
  db.save();
  res.json(inq);
});
app.delete('/api/admin/inquiries/:id', (req, res) => {
  data.inquiries = data.inquiries.filter((x) => x.id !== req.params.id);
  db.save();
  res.json({ ok: true });
});

/* ------------------------------- Témoignages ------------------------------- */
app.post('/api/admin/testimonials', (req, res) => {
  const b = req.body || {};
  const t = { id: db.uid('t'), name: str(b.name, 80), location: str(b.location, 80), text: str(b.text, 1000), textEn: str(b.textEn, 1000), published: bool(b.published) };
  if (!t.name || !t.text) return res.status(400).json({ error: 'Nom et texte sont obligatoires.' });
  data.testimonials.push(t); db.save(); res.json(t);
});
app.put('/api/admin/testimonials/:id', (req, res) => {
  const t = data.testimonials.find((x) => x.id === req.params.id);
  if (!t) return res.status(404).json({ error: 'Avis introuvable' });
  const b = req.body || {};
  Object.assign(t, { name: str(b.name, 80) || t.name, location: str(b.location, 80), text: str(b.text, 1000) || t.text, textEn: str(b.textEn, 1000), published: bool(b.published) });
  delete t.example;
  db.save(); res.json(t);
});
app.delete('/api/admin/testimonials/:id', (req, res) => {
  data.testimonials = data.testimonials.filter((x) => x.id !== req.params.id); db.save(); res.json({ ok: true });
});

/* -------------------------------- Catégories ------------------------------- */
app.post('/api/admin/categories', withUpload(uploads.category.single('image'), 15), (req, res) => {
  const name = str(req.body.name, 80);
  if (!name) return res.status(400).json({ error: 'Le nom est obligatoire.' });
  let id = slugify(name); let n = 2;
  while (data.categories.some((c) => c.id === id)) id = slugify(name) + '-' + n++;
  const c = { id, name, nameEn: str(req.body.nameEn, 80), icon: str(req.body.icon, 40) || 'directions_car', group: str(req.body.group, 40) || 'autres', image: req.file ? '/uploads/' + req.file.filename : '' };
  data.categories.push(c); db.save(); res.json(c);
});
app.put('/api/admin/categories/:id', withUpload(uploads.category.single('image'), 15), (req, res) => {
  const c = data.categories.find((x) => x.id === req.params.id);
  if (!c) return res.status(404).json({ error: 'Catégorie introuvable' });
  if (str(req.body.name, 80)) c.name = str(req.body.name, 80);
  c.nameEn = str(req.body.nameEn, 80);
  if (str(req.body.icon, 40)) c.icon = str(req.body.icon, 40);
  if (['voitures', 'deux-roues', 'utilitaires', 'autres'].includes(req.body.group)) c.group = req.body.group;
  if (req.file) { removeUpload(c.image); c.image = '/uploads/' + req.file.filename; } else if (bool(req.body.removeImage)) { removeUpload(c.image); c.image = ''; }
  db.save(); res.json(c);
});
app.delete('/api/admin/categories/:id', (req, res) => {
  if (data.vehicles.some((v) => v.category === req.params.id)) return res.status(400).json({ error: 'Cette catégorie contient encore des véhicules. Déplacez-les ou supprimez-les d\'abord.' });
  const c = data.categories.find((x) => x.id === req.params.id);
  if (c) removeUpload(c.image);
  data.categories = data.categories.filter((x) => x.id !== req.params.id); db.save(); res.json({ ok: true });
});

/* --------------------------- Contenu & sécurité ---------------------------- */
app.put('/api/admin/settings', (req, res) => {
  const b = req.body || {};
  const long = ['heroSubtitle', 'heroSubtitleEn', 'paymentInstructions', 'paymentInstructionsEn'];
  for (const key of Object.keys(data.settings)) {
    if (b[key] !== undefined) data.settings[key] = str(b[key], long.includes(key) ? 2000 : 300);
  }
  data.settings.whatsapp = String(data.settings.whatsapp).replace(/\D/g, '');
  data.settings.depositMin = int(data.settings.depositMin, 1, 100);
  data.settings.depositMax = int(data.settings.depositMax, data.settings.depositMin, 100);
  data.settings.maxInstallments = int(data.settings.maxInstallments, 2, 60);
  db.save(); res.json(data.settings);
});

app.put('/api/admin/password', (req, res) => {
  const { current, next } = req.body || {};
  if (!checkPassword(str(current, 200))) return res.status(400).json({ error: 'Mot de passe actuel incorrect.' });
  const problem = passwordProblem(str(next, 200));
  if (problem) return res.status(400).json({ error: problem });
  if (str(next, 200) === str(current, 200)) return res.status(400).json({ error: "Le nouveau mot de passe doit être différent de l'actuel." });
  data.auth = { passwordHash: hashPassword(str(next, 200)), version: authVersion() + 1 };
  db.saveNow();
  setAdminCookie(req, res);
  console.warn(`[sécurité] Mot de passe administrateur modifié depuis ${req.ip}`);
  res.json({ ok: true });
});

// Déconnecte toutes les sessions ouvertes (autres ordinateurs, téléphones…), sauf celle-ci
app.post('/api/admin/logout-all', (req, res) => {
  data.auth = { ...(data.auth || {}), version: authVersion() + 1 };
  db.saveNow();
  setAdminCookie(req, res);
  console.warn(`[sécurité] Toutes les sessions admin ont été fermées depuis ${req.ip}`);
  res.json({ ok: true });
});

/* ---------------------------------- 404 ----------------------------------- */
app.use('/api', (req, res) => res.status(404).json({ error: 'Introuvable' }));
app.use((req, res) => notFound(req, res));

// Erreurs inattendues : aucun détail technique n'est montré au visiteur
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  const status = err.status || err.statusCode || 500;
  if (status >= 500) console.error('[erreur]', req.method, req.originalUrl, err);
  if (res.headersSent) return;
  if (req.path.startsWith('/api')) return res.status(status).json({ error: status === 400 ? 'Requête invalide.' : 'Erreur interne. Réessayez.' });
  res.status(status).send('Erreur');
});
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  res.status(500).json({ error: 'Erreur serveur' });
});

process.on('SIGINT', () => { db.saveNow(); process.exit(0); });
process.on('SIGTERM', () => { db.saveNow(); process.exit(0); });

app.listen(PORT, () => {
  console.log(`THOMAS MOBILITY en ligne sur http://localhost:${PORT}`);
  if (!(data.auth && data.auth.passwordHash) && !process.env.ADMIN_PASSWORD) {
    console.warn(IS_PROD
      ? '⛔ Production sans ADMIN_PASSWORD : la connexion admin est bloquée tant que la variable n\'est pas définie.'
      : '⚠  Mot de passe administrateur par défaut : "admin". Changez-le dans l\'espace admin (Contenu & réglages) ou via ADMIN_PASSWORD.');
  }
  if (IS_PROD && !process.env.SITE_URL) console.warn('⚠  SITE_URL non défini : les liens envoyés par e-mail ne seront pas corrects.');
  if (IS_PROD && !process.env.SESSION_SECRET) console.warn('ℹ  SESSION_SECRET non défini : un secret aléatoire est conservé dans data/.secret.');
});
