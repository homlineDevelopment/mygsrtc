const router = require('express').Router();
const bcrypt = require('bcryptjs');
const { get, run } = require('../db');
const A = require('../auth');
const { audit } = require('../audit');
const T = require('../time');
const { flash } = require('../util');
const QRCode = require('qrcode');
const qr = require('../qr');

router.get('/login', (req, res) => {
  if (req.user) return res.redirect('/');
  res.render('login', { title: 'Sign in', error: null, ident: '' });
});

// Live attendance QR for the sign-in page (only while an administrator has a session running).
router.get('/login/qr.json', async (req, res) => {
  res.set('Cache-Control', 'no-store');
  const s = qr.activeSession();
  if (!s) return res.json({ active: false });
  const t = qr.currentToken(s);
  const image = await QRCode.toDataURL(`${qr.baseUrl(req)}/a/${t.token}`, { width: 360, margin: 1, errorCorrectionLevel: 'M' });
  res.json({ active: true, kind: s.kind, image, nextIn: t.nextIn });
});

router.post('/login', (req, res) => {
  const ident = String(req.body.identifier || '').trim();
  const pw = String(req.body.password || '');
  const fail = (msg) => res.status(401).render('login', { title: 'Sign in', error: msg, ident });
  if (A.tooManyAttempts(req, ident)) return fail('Too many failed attempts. Please wait 15 minutes or ask Administration to reset your password.');
  const u = get(
    `SELECT u.* FROM users u JOIN employees e ON e.id=u.employee_id
      WHERE lower(e.email)=lower(?) OR e.mobile=? OR upper(e.emp_code)=upper(?)`, ident, ident, ident);
  const ok = u && bcrypt.compareSync(pw, u.password_hash);
  if (!ok) { A.recordFailure(req, ident); return fail('Incorrect login details.'); }
  if (u.status !== 'active') return fail('This account is not active. Please contact Administration.');
  A.clearFailures(req, ident);
  try { run('DELETE FROM sessions WHERE expires < ?', Date.now()); } catch { /* ignore */ }
  const returnTo = req.session.returnTo;
  req.session.regenerate((err) => {
    if (err) return fail('Could not start a session. Please try again.');
    req.session.userId = u.id;
    run('UPDATE users SET last_login=? WHERE id=?', T.stamp(), u.id);
    audit(req, 'login', 'user', u.id, {});
    res.redirect(u.must_change ? '/account/password' : (returnTo && returnTo.startsWith('/') && !returnTo.startsWith('//') ? returnTo : '/'));
  });
});

router.post('/logout', (req, res) => {
  req.session.destroy(() => res.redirect('/login'));
});

router.get('/forgot', (req, res) => res.render('forgot', { title: 'Forgot password' }));

router.get('/account/password', A.requireLogin, (req, res) => {
  res.render('password', { title: 'Change password', error: null });
});
router.post('/account/password', A.requireLogin, (req, res) => {
  const { current, next: np, confirm } = req.body;
  const u = get('SELECT * FROM users WHERE id=?', req.user.id);
  let error = null;
  if (!bcrypt.compareSync(String(current || ''), u.password_hash)) error = 'Current password is incorrect.';
  else if (String(np || '').length < 8) error = 'New password must be at least 8 characters.';
  else if (!/[A-Za-z]/.test(np) || !/\d/.test(np)) error = 'New password must contain letters and numbers.';
  else if (np !== confirm) error = 'The two new passwords do not match.';
  else if (np === current) error = 'New password must be different from the current one.';
  if (error) return res.render('password', { title: 'Change password', error });
  run('UPDATE users SET password_hash=?, must_change=0 WHERE id=?', bcrypt.hashSync(np, 10), req.user.id);
  audit(req, 'password_change', 'user', req.user.id, {});
  flash(req, 'ok', 'Password updated.');
  res.redirect('/');
});

module.exports = router;
