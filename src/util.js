const path = require('path');
const crypto = require('crypto');
const multer = require('multer');
const { get, all } = require('./db');

const UPLOAD_DIR = path.join(__dirname, '..', 'uploads');

function makeUpload({ kinds, maxMb }) {
  return multer({
    storage: multer.diskStorage({
      destination: UPLOAD_DIR,
      filename: (req, file, cb) => cb(null, crypto.randomBytes(16).toString('hex') + path.extname(file.originalname).toLowerCase()),
    }),
    limits: { fileSize: maxMb * 1024 * 1024, files: 1 },
    fileFilter: (req, file, cb) => {
      const ext = path.extname(file.originalname).toLowerCase();
      cb(kinds.includes(ext) ? null : new Error(`File type ${ext || '(none)'} is not allowed. Allowed: ${kinds.join(', ')}`), kinds.includes(ext));
    },
  });
}
const photoUpload = makeUpload({ kinds: ['.jpg', '.jpeg', '.png', '.webp'], maxMb: 3 });
const docUpload = makeUpload({ kinds: ['.pdf', '.jpg', '.jpeg', '.png', '.doc', '.docx'], maxMb: 8 });

// Wrap a multer middleware so upload errors become flash messages instead of crashes.
const safeUpload = (mw, field) => (req, res, next) => mw.single(field)(req, res, (err) => {
  if (err) { req.uploadError = err.message; req.body = req.body || {}; }
  next();
});

// Who may a user see? Staff: only themselves. Others: everyone.
const canSeeAll = (user) => user && user.role !== 'staff';

function visibleEmployeeIds(user) {
  if (canSeeAll(user)) return all('SELECT id FROM employees WHERE track_attendance=1 OR id IN (SELECT employee_id FROM users WHERE status=\'active\')').map((r) => r.id);
  return [user.employee_id];
}

const dateParam = (v, T, fallback) => (T.isDate(v) ? v : fallback);

function lists() {
  return {
    departments: all('SELECT * FROM departments ORDER BY name'),
    designations: all('SELECT * FROM designations ORDER BY name'),
  };
}

function flash(req, type, msg) { req.session.flash = { type, msg }; }

module.exports = { UPLOAD_DIR, photoUpload, docUpload, safeUpload, canSeeAll, visibleEmployeeIds, dateParam, lists, flash };
