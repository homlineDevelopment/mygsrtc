require('dotenv').config();
// In production the session/claim signing key must be set; the built-in fallback is public.
if ((process.env.VERCEL || process.env.NODE_ENV === 'production') && String(process.env.SESSION_SECRET || '').length < 16) {
  throw new Error('SESSION_SECRET is required in production (set a long random value, at least 16 characters).');
}
const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const T = require('./time');
const { allSettings } = require('./db');
const auth = require('./auth');
const notify = require('./notify');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, '..', 'views'));
// Behind Vercel (or any HTTPS proxy) the client address and protocol come from the proxy headers.
const BEHIND_PROXY = !!(process.env.VERCEL || process.env.TRUST_PROXY);
app.set('trust proxy', BEHIND_PROXY ? 1 : false);
app.disable('x-powered-by');

// On the office LAN the portal is plain HTTP, so HSTS / upgrade-insecure-requests are off (Vercel adds its own HSTS).
app.use(helmet({
  hsts: false,
  referrerPolicy: { policy: 'strict-origin-when-cross-origin' }, // map tiles (OpenStreetMap) require a referrer; only the site's origin is sent
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'"],
      'script-src-attr': ["'none'"],
      'img-src': ["'self'", 'data:', 'https://tile.openstreetmap.org', 'https://*.tile.openstreetmap.org'], // map tiles
      'connect-src': ["'self'", 'https://nominatim.openstreetmap.org'], // address search on the office map
      'upgrade-insecure-requests': null,
    },
  },
}));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use('/static', express.static(path.join(__dirname, '..', 'public'), { maxAge: 0, etag: true }));

app.get('/favicon.ico', (req, res) => res.sendFile(path.join(__dirname, '..', 'public', 'img', 'favicon.ico'), { maxAge: '1d' }));
app.use(session({
  name: 'gsrtc.sid',
  secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  resave: false,
  saveUninitialized: false,
  store: new auth.DbStore(),
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 12 * 3600 * 1000, secure: BEHIND_PROXY && process.env.COOKIE_SECURE !== '0' },
}));
app.use(auth.loadUser);

app.use((req, res, next) => {
  const s = allSettings();
  res.locals.org = s;
  res.locals.T = T;
  res.locals.path = req.path;
  res.locals.flash = req.session.flash || null;
  delete req.session.flash;
  res.locals.unread = req.user ? notify.unreadCount(req.user.id) : 0;
  res.locals.title = '';
  res.locals.punchText = (ps) => (ps || []).map((p) => `${p.in_time ? T.fmtTime(p.in_time) : '?'}–${p.out_time ? T.fmtTime(p.out_time) : 'in office'}`).join(', ');
  // Colour class for a status label
  res.locals.badge = (s) => ({
    approved: 'b-ok', active: 'b-ok', present: 'b-ok', pending: 'b-warn', ad_approved: 'b-info', clarification: 'b-warn',
    rejected: 'b-err', cancelled: 'b-err', inactive: 'b-err', suspended: 'b-err',
  }[String(s).toLowerCase()] || '');
  res.locals.statusText = (s) => ({ ad_approved: 'Reviewed – awaiting Director', clarification: 'Clarification requested' }[s] || String(s).charAt(0).toUpperCase() + String(s).slice(1));
  next();
});

app.use(auth.csrf);

// Health check: confirms the app can reach its database. No login, no data.
app.get('/healthz', (req, res) => {
  const { get, drv } = require('./db');
  try { get('SELECT 1 AS ok'); res.set('Cache-Control', 'no-store').json({ ok: true, database: drv.dialect === 'pg' ? 'postgres' : 'sqlite' }); }
  catch { res.status(503).json({ ok: false }); }
});

app.use(require('./routes/auth'));
app.use(auth.requireLogin);
app.use(require('./routes/dashboard'));
app.use(require('./routes/staff'));
app.use(require('./routes/attendance'));
app.use(require('./routes/leave'));
app.use(require('./routes/calendar'));
app.use(require('./routes/announcements'));
app.use(require('./routes/notifications'));
app.use(require('./routes/reports'));
app.use(require('./routes/settings'));
app.use(require('./routes/idcard'));
app.use(require('./routes/files'));

app.use((req, res) => res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  if (res.headersSent) return;
  res.status(500).render('error', { title: 'Something went wrong', message: 'An unexpected error occurred. Please try again.' });
});


module.exports = app;
