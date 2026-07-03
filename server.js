'use strict';
require('dotenv').config();
const express = require('express');
const session = require('express-session');
const FileStore = require('session-file-store')(session);
const helmet = require('helmet');
const rateLimit = require('express-rate-limit');
const path = require('path');
const fs = require('fs');
const { initDB } = require('./src/db');

const app = express();
const PORT = process.env.PORT || 4000;
const isProd = process.env.NODE_ENV === 'production';

// Trust first reverse proxy hop (Caddy) so req.secure honors X-Forwarded-Proto.
if (isProd) app.set('trust proxy', 1);

['./data', './data/sessions', './logs'].forEach(d => {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
});

// ── Security ──────────────────────────────────────────────────────────────────
app.use(helmet({
  contentSecurityPolicy: {
    directives: {
      defaultSrc: ["'self'"],
      scriptSrc: ["'self'", "'unsafe-inline'"],
      scriptSrcAttr: ["'unsafe-inline'"],
      styleSrc: ["'self'", "'unsafe-inline'", "https://fonts.googleapis.com"],
      fontSrc: ["'self'", "https://fonts.gstatic.com", "data:"],
      imgSrc: ["'self'", "data:", "https://cdn.discordapp.com"],
      connectSrc: ["'self'"],
      objectSrc: ["'none'"],
      frameAncestors: ["'none'"],
      baseUri: ["'self'"],
    },
  },
  crossOriginEmbedderPolicy: false,
}));

const globalLimiter = rateLimit({
  windowMs: 15 * 60 * 1000,
  max: 600,
  standardHeaders: true,
  legacyHeaders: false,
  skip: req => req.path === '/api/live/stream',
});
app.use(globalLimiter);

const authLimiter = rateLimit({ windowMs: 15 * 60 * 1000, max: 25 });

// ── Body / Sessions ───────────────────────────────────────────────────────────
app.use(express.json({ limit: '512kb' }));
app.use(express.urlencoded({ extended: false, limit: '512kb' }));

const sessionSecret = process.env.SESSION_SECRET;
if (!sessionSecret) console.warn('[WARN] SESSION_SECRET not set – using ephemeral secret');

app.use(session({
  store: new FileStore({ path: './data/sessions', ttl: 7 * 24 * 3600, retries: 0, logFn: () => {} }),
  secret: sessionSecret || ('mah-' + Math.random().toString(36).slice(2) + Math.random().toString(36).slice(2)),
  resave: false,
  saveUninitialized: false,
  proxy: isProd,
  name: 'mah.sid',
  cookie: {
    httpOnly: true,
    secure: isProd ? 'auto' : false,
    sameSite: 'lax',
    maxAge: 7 * 24 * 60 * 60 * 1000,
  },
}));

// ── Static ────────────────────────────────────────────────────────────────────
app.use(express.static(path.join(__dirname, 'public'), {
  etag: false,
  lastModified: false,
  maxAge: 0,
  setHeaders: (res, filePath) => {
    if (filePath.endsWith('.html') || filePath.endsWith('.js') || filePath.endsWith('.css')) {
      res.setHeader('Cache-Control', 'no-store, no-cache, must-revalidate, proxy-revalidate');
      res.setHeader('Pragma', 'no-cache');
      res.setHeader('Expires', '0');
    }
  },
}));

// ── Routes ────────────────────────────────────────────────────────────────────
app.use('/auth', authLimiter, require('./src/routes/auth'));
app.use('/api/live', require('./src/routes/live'));
app.use('/api/me', require('./src/routes/me'));
app.use('/api/users', require('./src/routes/users'));
app.use('/api/roles', require('./src/routes/roles'));
app.use('/api/tracking', require('./src/routes/tracking'));
app.use('/api/calendar', require('./src/routes/calendar'));
app.use('/api/special-events', require('./src/routes/special-events'));
app.use('/api/tickets', require('./src/routes/tickets'));
app.use('/api/applications', require('./src/routes/applications'));
app.use('/api/chat', require('./src/routes/chat'));
app.use('/api/admin', require('./src/routes/admin'));
app.use('/api/notifications', require('./src/routes/notifications'));

app.use('/api', (_req, res) => {
  res.status(404).json({ error: 'API endpoint not found' });
});

// SPA fallback
app.get('*', (_req, res) => {
  res.sendFile(path.join(__dirname, 'public', 'index.html'));
});

// Error handler
app.use((err, _req, res, _next) => {
  console.error('[ERROR]', err.message || err);
  res.status(err.status || 500).json({
    error: (err.status && err.status < 500) ? err.message : 'Internal server error',
  });
});

// ── Start ─────────────────────────────────────────────────────────────────────
initDB();
const server = app.listen(PORT, '0.0.0.0', () => {
  console.log(`[Medical Academy Hub] Server läuft auf Port ${PORT}`);
});

process.on('SIGTERM', () => server.close(() => process.exit(0)));
module.exports = app;
