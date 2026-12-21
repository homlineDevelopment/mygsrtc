const router = require('express').Router();
const bcrypt = require('bcryptjs');
const crypto = require('crypto');
const { get, all, run, tx, nextEmpCode, ensureBalances } = require('../db');
const { requireRole } = require('../auth');
const { audit } = require('../audit');
const { notify } = require('../notify');
const { photoUpload, docUpload, safeUpload, storeFile, lists, flash } = require('../util');
const leave = require('../leaveCalc');
const att = require('../attendanceStatus');
const T = require('../time');

const ROLES = ['admin', 'director', 'asst_director', 'staff'];
const TYPES = ['Full-time', 'Part-time', 'Contract', 'Temporary', 'Intern'];
const viewers = requireRole('admin', 'director', 'asst_director');

const SELECT_EMP = `
  SELECT e.*, u.id user_id, u.role, u.status, u.last_login, d.name department, g.name designation, r.name reporting_name
    FROM employees e JOIN users u ON u.employee_id=e.id
    LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN designations g ON g.id=e.designation_id
    LEFT JOIN employees r ON r.id=e.reporting_officer_id`;

const tempPassword = () => crypto.randomBytes(5).toString('base64url') + '@' + (10 + crypto.randomInt(90));
const clean = (v) => { const s = String(v ?? '').trim(); return s || null; };

function formLists() {
  return { ...lists(), roles: ROLES, types: TYPES, officers: all('SELECT e.id,e.name,e.emp_code FROM employees e JOIN users u ON u.employee_id=e.id WHERE u.status=\'active\' ORDER BY e.name') };
}

function validate(b, ignoreId) {
  const err = [];
  if (!clean(b.name)) err.push('Full name is required.');
  const email = clean(b.email), mobile = clean(b.mobile);
  if (!email && !mobile) err.push('Provide an email or mobile number (used for login).');
  if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) err.push('Email address looks invalid.');
  if (mobile && !/^[0-9+\-\s]{7,15}$/.test(mobile)) err.push('Mobile number looks invalid.');
  if (email && get('SELECT 1 FROM employees WHERE lower(email)=lower(?) AND id IS NOT ?', email, ignoreId || null)) err.push('That email is already used by another employee.');
  if (mobile && get('SELECT 1 FROM employees WHERE mobile=? AND id IS NOT ?', mobile, ignoreId || null)) err.push('That mobile number is already used by another employee.');
  if (b.doj && !T.isDate(b.doj)) err.push('Date of joining is invalid.');
  if (b.dob && !T.isDate(b.dob)) err.push('Date of birth is invalid.');
  return err;
}

// ------------------------------------------------------------ list
router.get('/staff', viewers, (req, res) => {
  const { q = '', dept = '', desig = '', status = '' } = req.query;
  const where = ['1=1'], p = [];
  if (q) { where.push('(e.name LIKE ? OR e.emp_code LIKE ? OR e.email LIKE ? OR e.mobile LIKE ?)'); p.push(...Array(4).fill(`%${q}%`)); }
  if (dept) { where.push('e.department_id=?'); p.push(Number(dept)); }
  if (desig) { where.push('e.designation_id=?'); p.push(Number(desig)); }
  if (status) { where.push('u.status=?'); p.push(status); }
  const rows = all(`${SELECT_EMP} WHERE ${where.join(' AND ')} ORDER BY e.emp_code`, ...p);
  res.render('staff/list', { title: 'Staff', rows, q, dept, desig, status, ...lists() });
});

// ------------------------------------------------------------ create
router.get('/staff/new', requireRole('admin'), (req, res) => {
  res.render('staff/form', { title: 'Add staff', emp: { role: 'staff', employment_type: 'Full-time', doj: T.today() }, isNew: true, errors: [], ...formLists() });
});

router.post('/staff', requireRole('admin'), safeUpload(photoUpload, 'photo'), (req, res) => {
  const b = req.body;
  const errors = validate(b);
  if (req.uploadError) errors.push(req.uploadError);
  if (!ROLES.includes(b.role)) errors.push('Choose a valid role.');
  if (errors.length) return res.status(422).render('staff/form', { title: 'Add staff', emp: b, isNew: true, errors, ...formLists() });
  const pw = clean(b.password) || tempPassword();
  if (pw.length < 8) return res.status(422).render('staff/form', { title: 'Add staff', emp: b, isNew: true, errors: ['Password must be at least 8 characters.'], ...formLists() });
  const id = tx(() => {
    const now = T.stamp();
    const r = run(
      `INSERT INTO employees(emp_code,name,photo,mobile,email,department_id,designation_id,doj,dob,gender,employment_type,reporting_officer_id,address,emergency_contact,track_attendance,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?,?)`,
      nextEmpCode(), clean(b.name), req.file ? storeFile(req.file) : null, clean(b.mobile), clean(b.email),
      Number(b.department_id) || null, Number(b.designation_id) || null, clean(b.doj), clean(b.dob), clean(b.gender),
      TYPES.includes(b.employment_type) ? b.employment_type : 'Full-time', Number(b.reporting_officer_id) || null,
      clean(b.address), clean(b.emergency_contact), b.track_attendance === '0' ? 0 : 1, now, now);
    const empId = Number(r.lastInsertRowid);
    run('INSERT INTO users(employee_id,password_hash,role,must_change,created_at) VALUES(?,?,?,1,?)', empId, bcrypt.hashSync(pw, 10), b.role, now);
    ensureBalances(empId, T.thisYear());
    return empId;
  });
  audit(req, 'staff_create', 'employee', id, { name: b.name, role: b.role });
  flash(req, 'ok', `Staff added. Login: ${clean(b.email) || clean(b.mobile)}  |  Temporary password: ${pw}  (they must change it at first login). Note it down now – it is not shown again.`);
  res.redirect(`/staff/${id}`);
});

// ------------------------------------------------------------ own profile & directory (all roles)
router.get('/profile', (req, res) => res.redirect(`/staff/${req.user.employee_id}`));

router.get('/directory', (req, res) => {
  const { q = '', dept = '' } = req.query;
  const where = ['u.status=\'active\''], p = [];
  if (q) { where.push('(e.name LIKE ? OR g.name LIKE ? OR e.emp_code LIKE ?)'); p.push(...Array(3).fill(`%${q}%`)); }
  if (dept) { where.push('e.department_id=?'); p.push(Number(dept)); }
  const rows = all(`${SELECT_EMP} WHERE ${where.join(' AND ')} ORDER BY e.name`, ...p);
  res.render('staff/directory', { title: 'Staff directory', rows, q, dept, ...lists() });
});

// ------------------------------------------------------------ view
function canView(user, id) { return user.role !== 'staff' || user.employee_id === Number(id); }

router.get('/staff/:id', (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  if (!canView(req.user, req.params.id)) return res.status(403).render('error', { title: 'Not allowed', message: 'You can only view your own profile.' });
  const emp = get(`${SELECT_EMP} WHERE e.id=?`, req.params.id);
  if (!emp) return res.status(404).render('error', { title: 'Not found', message: 'Employee not found.' });
  const isSelfOrAdmin = req.user.role === 'admin' || req.user.employee_id === emp.id;
  const ym = T.isMonth(req.query.month) ? req.query.month : T.thisMonth();
  const dates = T.monthDates(ym).filter((d) => d <= T.today());
  const mx = att.matrix([emp.id], dates).get(emp.id);
  const attRows = [...mx.entries()].reverse().map(([d, v]) => ({ date: d, ...v }));
  const leaves = all(
    `SELECT l.*, t.name type_name FROM leave_applications l JOIN leave_types t ON t.id=l.leave_type_id
      WHERE l.employee_id=? ORDER BY l.id DESC LIMIT 30`, emp.id);
  res.render('staff/view', {
    title: emp.name, emp, ym, attRows, totals: att.totals(mx), CODES: att.CODES,
    balances: leave.balanceRows(emp.id, T.thisYear()), leaves,
    docs: isSelfOrAdmin ? all('SELECT * FROM employee_documents WHERE employee_id=? ORDER BY id DESC', emp.id) : [],
    isSelfOrAdmin, ...formLists(),
  });
});

// ------------------------------------------------------------ edit
router.get('/staff/:id/edit', requireRole('admin'), (req, res) => {
  const emp = get(`${SELECT_EMP} WHERE e.id=?`, req.params.id);
  if (!emp) return res.status(404).render('error', { title: 'Not found', message: 'Employee not found.' });
  res.render('staff/form', { title: `Edit ${emp.name}`, emp, isNew: false, errors: [], ...formLists() });
});

router.post('/staff/:id', safeUpload(photoUpload, 'photo'), (req, res) => {
  const id = Number(req.params.id);
  const emp = get(`${SELECT_EMP} WHERE e.id=?`, id);
  if (!emp) return res.status(404).render('error', { title: 'Not found', message: 'Employee not found.' });
  const b = req.body;
  const isAdmin = req.user.role === 'admin';
  if (!isAdmin && req.user.employee_id !== id) return res.status(403).render('error', { title: 'Not allowed', message: 'You can only edit your own profile.' });

  if (!isAdmin) { // staff may update only contact details and photo
    const mobile = clean(b.mobile);
    if (mobile && !/^[0-9+\-\s]{7,15}$/.test(mobile)) { flash(req, 'err', 'Mobile number looks invalid.'); return res.redirect(`/staff/${id}`); }
    if (mobile && get('SELECT 1 FROM employees WHERE mobile=? AND id<>?', mobile, id)) { flash(req, 'err', 'That mobile number is already in use.'); return res.redirect(`/staff/${id}`); }
    run('UPDATE employees SET mobile=?,address=?,emergency_contact=?,photo=COALESCE(?,photo),updated_at=? WHERE id=?',
      mobile, clean(b.address), clean(b.emergency_contact), req.file ? storeFile(req.file) : null, T.stamp(), id);
    audit(req, 'profile_update', 'employee', id, {});
    flash(req, req.uploadError ? 'err' : 'ok', req.uploadError || 'Profile updated.');
    return res.redirect(`/staff/${id}`);
  }

  const errors = validate(b, id);
  if (req.uploadError) errors.push(req.uploadError);
  if (!ROLES.includes(b.role)) errors.push('Choose a valid role.');
  if (id === req.user.employee_id && b.role !== 'admin') errors.push('You cannot remove your own Administration role.');
  if (errors.length) return res.status(422).render('staff/form', { title: `Edit ${emp.name}`, emp: { ...emp, ...b }, isNew: false, errors, ...formLists() });
  tx(() => {
    run(`UPDATE employees SET name=?,mobile=?,email=?,department_id=?,designation_id=?,doj=?,dob=?,gender=?,employment_type=?,
         reporting_officer_id=?,address=?,emergency_contact=?,track_attendance=?,photo=COALESCE(?,photo),updated_at=? WHERE id=?`,
      clean(b.name), clean(b.mobile), clean(b.email), Number(b.department_id) || null, Number(b.designation_id) || null,
      clean(b.doj), clean(b.dob), clean(b.gender), TYPES.includes(b.employment_type) ? b.employment_type : 'Full-time',
      Number(b.reporting_officer_id) === id ? null : Number(b.reporting_officer_id) || null,
      clean(b.address), clean(b.emergency_contact), b.track_attendance === '0' ? 0 : 1, req.file ? storeFile(req.file) : null, T.stamp(), id);
    run('UPDATE users SET role=? WHERE employee_id=?', b.role, id);
  });
  audit(req, 'staff_update', 'employee', id, { name: b.name, role: b.role });
  flash(req, 'ok', 'Staff record updated.');
  res.redirect(`/staff/${id}`);
});

// ------------------------------------------------------------ status / password
router.post('/staff/:id/status', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const status = req.body.status;
  if (!['active', 'inactive', 'suspended'].includes(status)) return res.redirect(`/staff/${id}`);
  if (id === req.user.employee_id) { flash(req, 'err', 'You cannot change your own account status.'); return res.redirect(`/staff/${id}`); }
  run('UPDATE users SET status=? WHERE employee_id=?', status, id);
  run('DELETE FROM sessions WHERE sess LIKE ?', `%"userId":${get('SELECT id FROM users WHERE employee_id=?', id).id},%`); // force sign-out
  audit(req, 'staff_status', 'employee', id, { status });
  flash(req, 'ok', `Account marked ${status}. History is retained.`);
  res.redirect(`/staff/${id}`);
});

router.post('/staff/:id/reset', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const pw = tempPassword();
  run('UPDATE users SET password_hash=?,must_change=1 WHERE employee_id=?', bcrypt.hashSync(pw, 10), id);
  audit(req, 'password_reset', 'employee', id, {});
  flash(req, 'ok', `Temporary password: ${pw}  – give it to the employee; they must change it at next login. It is not shown again.`);
  res.redirect(`/staff/${id}`);
});


// ------------------------------------------------------------ permanent delete (Administration only)
// Removes the person and everything linked to them. Deactivating keeps history and is usually the better choice.
router.post('/staff/:id/delete', requireRole('admin'), (req, res) => {
  const id = Number(req.params.id);
  const emp = get(`${SELECT_EMP} WHERE e.id=?`, id);
  if (!emp) return res.status(404).render('error', { title: 'Not found', message: 'Employee not found.' });
  const back = `/staff/${id}`;
  if (id === req.user.employee_id) { flash(req, 'err', 'You cannot delete your own account.'); return res.redirect(back); }
  if (String(req.body.confirm || '').trim().toUpperCase() !== String(emp.emp_code).toUpperCase()) {
    flash(req, 'err', `Type the Employee ID (${emp.emp_code}) exactly to confirm the deletion.`); return res.redirect(back);
  }
  const reason = String(req.body.reason || '').trim();
  if (!reason) { flash(req, 'err', 'A reason is required to delete a staff record.'); return res.redirect(back); }

  const n = (sql) => get(sql, id).c;
  const counts = {
    attendance: n('SELECT COUNT(*) c FROM attendance WHERE employee_id=?'),
    leave: n('SELECT COUNT(*) c FROM leave_applications WHERE employee_id=?'),
    documents: n('SELECT COUNT(*) c FROM employee_documents WHERE employee_id=?'),
  };
  const files = [emp.photo,
    ...all('SELECT file f FROM employee_documents WHERE employee_id=?', id).map((r) => r.f),
    ...all('SELECT attachment f FROM leave_applications WHERE employee_id=? AND attachment IS NOT NULL', id).map((r) => r.f)].filter(Boolean);
  tx(() => {
    run('DELETE FROM leave_approvals WHERE application_id IN (SELECT id FROM leave_applications WHERE employee_id=?)', id);
    run('DELETE FROM leave_applications WHERE employee_id=?', id);
    run('DELETE FROM leave_balances WHERE employee_id=?', id);
    run('DELETE FROM sheet_sync_queue WHERE attendance_id IN (SELECT id FROM attendance WHERE employee_id=?)', id);
    run('DELETE FROM attendance_punches WHERE employee_id=?', id);
    run('DELETE FROM attendance WHERE employee_id=?', id);
    run('DELETE FROM attendance_corrections WHERE employee_id=?', id);
    run('DELETE FROM employee_documents WHERE employee_id=?', id);
    for (const f of files) run('DELETE FROM stored_files WHERE name=?', f);
    run('DELETE FROM notifications WHERE user_id=?', emp.user_id);
    run('DELETE FROM sessions WHERE sess LIKE ? OR sess LIKE ?', `%"userId":${emp.user_id},%`, `%"userId":${emp.user_id}}%`);
    run('UPDATE employees SET reporting_officer_id=NULL WHERE reporting_officer_id=?', id);
    run('DELETE FROM users WHERE employee_id=?', id);
    run('DELETE FROM employees WHERE id=?', id);
  });
  audit(req, 'staff_delete', 'employee', id, { name: emp.name, emp_code: emp.emp_code, role: emp.role, reason, deleted: counts });
  flash(req, 'ok', `${emp.name} (${emp.emp_code}) was permanently deleted, with ${counts.attendance} attendance record(s), ${counts.leave} leave application(s) and ${counts.documents} document(s). Rows already sent to the Google Sheet stay there.`);
  res.redirect('/staff');
});

// ------------------------------------------------------------ documents (Admin only)
router.post('/staff/:id/docs', requireRole('admin'), safeUpload(docUpload, 'file'), (req, res) => {
  const id = Number(req.params.id);
  if (req.uploadError || !req.file) { flash(req, 'err', req.uploadError || 'Choose a file to upload.'); return res.redirect(`/staff/${id}`); }
  run('INSERT INTO employee_documents(employee_id,title,file,original_name,uploaded_by,created_at) VALUES(?,?,?,?,?,?)',
    id, clean(req.body.title) || req.file.originalname, storeFile(req.file), req.file.originalname, req.user.id, T.stamp());
  audit(req, 'document_upload', 'employee', id, { file: req.file.originalname });
  notify(get('SELECT id FROM users WHERE employee_id=?', id).id, 'A document was added to your records', req.body.title || '', `/staff/${id}`);
  flash(req, 'ok', 'Document uploaded.');
  res.redirect(`/staff/${id}`);
});

module.exports = router;
