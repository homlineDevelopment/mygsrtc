const crypto = require('crypto');
const session = require('express-session');
const { get, run, hasPerm } = require('./db');

// ---- SQLite-backed session store
class DbStore extends session.Store {
  get(sid, cb) {
    try {
      const r = get('SELECT sess,expires FROM sessions WHERE sid=?', sid);
      if (!r || r.expires < Date.now()) return cb(null, null);
      cb(null, JSON.parse(r.sess));
    } catch (e) { cb(e); }
  }
  set(sid, sess, cb) {
    try {
      const exp = sess.cookie && sess.cookie.expires ? new Date(sess.cookie.expires).getTime() : Date.now() + 86400000;
      run('INSERT INTO sessions(sid,sess,expires) VALUES(?,?,?) ON CONFLICT(sid) DO UPDATE SET sess=excluded.sess,expires=excluded.expires', sid, JSON.stringify(sess), exp);
      cb && cb(null);
    } catch (e) { cb && cb(e); }
  }
  destroy(sid, cb) { try { run('DELETE FROM sessions WHERE sid=?', sid); cb && cb(null); } catch (e) { cb && cb(e); } }
  touch(sid, sess, cb) { this.set(sid, sess, cb); }
}
if (!process.env.VERCEL) setInterval(() => { try { run('DELETE FROM sessions WHERE expires < ?', Date.now()); } catch { /* ignore */ } }, 3600000).unref();

const ROLE_LABEL = { admin: 'Administration', director: 'Director', asst_director: 'Assistant Director', staff: 'Staff' };

// Loads the logged-in user into req.user / res.locals.
function loadUser(req, res, next) {
  req.user = null;
  const uid = req.session && req.session.userId;
  if (uid) {
    const u = get(
      `SELECT u.id,u.role,u.status,u.must_change,e.id employee_id,e.emp_code,e.name,e.photo,e.email,e.mobile,
              e.department_id,d.name department,g.name designation
         FROM users u JOIN employees e ON e.id=u.employee_id
         LEFT JOIN departments d ON d.id=e.department_id
         LEFT JOIN designations g ON g.id=e.designation_id
        WHERE u.id=?`, uid);
    if (u && u.status === 'active') req.user = u;
    else req.session.userId = null; // inactive / suspended users are logged out immediately
  }
  res.locals.user = req.user;
  res.locals.roleLabel = ROLE_LABEL;
  next();
}

// CSRF: token kept in session, checked on every state-changing request.
function csrf(req, res, next) {
  if (!req.session.csrf) req.session.csrf = crypto.randomBytes(24).toString('hex');
  res.locals.csrf = req.session.csrf;
  if (['POST', 'PUT', 'PATCH', 'DELETE'].includes(req.method)) {
    const t = (req.body && req.body._csrf) || req.get('x-csrf-token') || req.query._csrf;
    if (t !== req.session.csrf) return res.status(403).render('error', { title: 'Session expired', message: 'Your form expired. Please go back, refresh the page and try again.' });
  }
  next();
}

function requireLogin(req, res, next) {
  if (!req.user) {
    if (req.session) req.session.returnTo = req.originalUrl;
    return res.redirect('/login');
  }
  if (req.user.must_change && !req.path.startsWith('/account/password') && req.path !== '/logout') {
    return res.redirect('/account/password');
  }
  next();
}

const requireRole = (...roles) => (req, res, next) => {
  if (!req.user || !roles.includes(req.user.role)) {
    return res.status(403).render('error', { title: 'Not allowed', message: 'You do not have permission to open this page.' });
  }
  next();
};

const requirePerm = (perm) => (req, res, next) => {
  if (!req.user || !hasPerm(req.user.role, perm)) {
    return res.status(403).render('error', { title: 'Not allowed', message: 'You do not have permission to do this.' });
  }
  next();
};

// Simple in-memory login throttle (per IP+identifier)
const attempts = new Map();
function throttleKey(req, id) { return `${req.ip}|${String(id || '').toLowerCase()}`; }
function tooManyAttempts(req, id) {
  const a = attempts.get(throttleKey(req, id));
  return !!(a && a.count >= 8 && Date.now() - a.first < 15 * 60000);
}
function recordFailure(req, id) {
  const k = throttleKey(req, id);
  const a = attempts.get(k);
  if (!a || Date.now() - a.first > 15 * 60000) attempts.set(k, { count: 1, first: Date.now() });
  else a.count++;
}
function clearFailures(req, id) { attempts.delete(throttleKey(req, id)); }

module.exports = { DbStore, loadUser, csrf, requireLogin, requireRole, requirePerm, tooManyAttempts, recordFailure, clearFailures, ROLE_LABEL };
