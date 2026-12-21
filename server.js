require('dotenv').config();
const path = require('path');
const express = require('express');
const session = require('express-session');
const helmet = require('helmet');
const T = require('./src/time');
const { allSettings } = require('./src/db');
const auth = require('./src/auth');
const notify = require('./src/notify');
const sheets = require('./src/sheets');
const qr = require('./src/qr');

const app = express();
app.set('view engine', 'ejs');
app.set('views', path.join(__dirname, 'views'));
app.set('trust proxy', process.env.TRUST_PROXY ? 1 : false);
app.disable('x-powered-by');

// The portal is served over plain HTTP on the office LAN, so HSTS / upgrade-insecure-requests are off.
app.use(helmet({
  hsts: false,
  contentSecurityPolicy: {
    useDefaults: true,
    directives: {
      'script-src': ["'self'"],
      'script-src-attr': ["'none'"],
      'img-src': ["'self'", 'data:'],
      'upgrade-insecure-requests': null,
    },
  },
}));
app.use(express.urlencoded({ extended: false, limit: '1mb' }));
app.use(express.json({ limit: '1mb' }));
app.use('/static', express.static(path.join(__dirname, 'public'), { maxAge: 0, etag: true }));
app.use('/static/js/vendor', express.static(path.join(__dirname, 'node_modules', 'jsqr', 'dist'), { maxAge: '7d' }));

app.use(session({
  name: 'gsrtc.sid',
  secret: process.env.SESSION_SECRET || 'dev-only-secret-change-me',
  resave: false,
  saveUninitialized: false,
  store: new auth.SqliteStore(),
  cookie: { httpOnly: true, sameSite: 'lax', maxAge: 12 * 3600 * 1000, secure: false },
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

app.use(require('./src/routes/auth'));
app.use(auth.requireLogin);
app.use(require('./src/routes/dashboard'));
app.use(require('./src/routes/staff'));
app.use(require('./src/routes/attendance'));
app.use(require('./src/routes/leave'));
app.use(require('./src/routes/calendar'));
app.use(require('./src/routes/announcements'));
app.use(require('./src/routes/notifications'));
app.use(require('./src/routes/reports'));
app.use(require('./src/routes/settings'));
app.use(require('./src/routes/idcard'));
app.use(require('./src/routes/files'));

app.use((req, res) => res.status(404).render('error', { title: 'Not found', message: 'That page does not exist.' }));
app.use((err, req, res, next) => { // eslint-disable-line no-unused-vars
  console.error(err);
  if (res.headersSent) return;
  res.status(500).render('error', { title: 'Something went wrong', message: 'An unexpected error occurred. Please try again.' });
});

const PORT = Number(process.env.PORT) || 3000;
const HTTPS_PORT = process.env.HTTPS_PORT === undefined ? 3443 : Number(process.env.HTTPS_PORT);
app.locals.httpsPort = HTTPS_PORT || 0;

app.listen(PORT, '0.0.0.0', () => {
  console.log(`\nMy GSRTC HRMS is running`);
  console.log(`  This PC : http://localhost:${PORT}`);
  for (const ip of qr.lanAddresses()) console.log(`  Phones  : http://${ip}:${PORT}   (same Wi-Fi / LAN)`);
  sheets.start();
});

// Secure address, needed for the live in-app camera scanner.
if (HTTPS_PORT) {
  require('./src/tls').load().then((creds) => {
    require('https').createServer(creds, app).listen(HTTPS_PORT, '0.0.0.0', () => {
      for (const ip of qr.lanAddresses()) console.log(`  Secure  : https://${ip}:${HTTPS_PORT}   (live camera scanner; accept the certificate warning once)`);
      console.log('');
    });
  }).catch((e) => console.error('HTTPS disabled:', e.message));
}
