const router = require('express').Router();
const { get, all, run, tx, setting } = require('../db');
const { requireRole } = require('../auth');
const { audit } = require('../audit');
const { notify, notifyRole } = require('../notify');
const { docUpload, safeUpload, storeFile, flash } = require('../util');
const L = require('../leaveCalc');
const T = require('../time');

const approvers = requireRole('admin', 'director', 'asst_director');
const ACTIVE = ['pending', 'ad_approved', 'clarification', 'approved'];

const APP_SQL = `
  SELECT l.*, t.name type_name, t.code type_code, e.name, e.emp_code, e.department_id, d.name department, g.name designation, u.role applicant_role, u.id applicant_user
    FROM leave_applications l
    JOIN leave_types t ON t.id=l.leave_type_id
    JOIN employees e ON e.id=l.employee_id
    JOIN users u ON u.employee_id=e.id
    LEFT JOIN departments d ON d.id=e.department_id
    LEFT JOIN designations g ON g.id=e.designation_id`;

// Which roles may act on an application right now?
function actorsFor(app) {
  const mode = setting('approval_mode');
  const r = app.applicant_role;
  const out = new Set(['admin']); // Administration can always override / manage
  if (app.status === 'pending') {
    if (mode === 'either') { out.add('director'); out.add('asst_director'); }
    else { out.add('asst_director'); out.add('director'); } // Director may also decide directly if the first reviewer is unavailable
  } else if (app.status === 'ad_approved') {
    out.add('director');
  } else return new Set();
  if (r === 'director') out.delete('director'); // nobody approves their own leave
  if (r === 'asst_director') out.delete('asst_director');
  if (r === 'admin') out.delete('admin');
  return out;
}
function canAct(user, app) {
  if (user.employee_id === app.employee_id) return false;
  return actorsFor(app).has(user.role);
}

function notifyApprovers(app, title) {
  const link = `/leave/${app.id}`;
  const body = `${app.name} – ${app.type_name}, ${T.fmtDate(app.from_date)}${app.from_date !== app.to_date ? ' to ' + T.fmtDate(app.to_date) : ''}`;
  const roles = new Set();
  if (app.status === 'ad_approved') roles.add('director');
  else if (setting('approval_mode') === 'either') { roles.add('asst_director'); roles.add('director'); }
  else roles.add(get("SELECT 1 FROM users WHERE role='asst_director' AND status='active'") ? 'asst_director' : 'director');
  if (app.applicant_role === 'director') { roles.clear(); roles.add('admin'); }
  if (app.applicant_role === 'asst_director') { roles.delete('asst_director'); roles.add('director'); }
  if (app.applicant_role === 'admin') { roles.clear(); roles.add('director'); roles.add('asst_director'); }
  for (const r of roles) {
    for (const u of all("SELECT id FROM users WHERE role=? AND status='active'", r)) if (u.id !== app.applicant_user) notify(u.id, title, body, link);
  }
}

// ------------------------------------------------------------ my leave
router.get('/leave', (req, res) => {
  const rows = all(`${APP_SQL} WHERE l.employee_id=? ORDER BY l.id DESC`, req.user.employee_id);
  res.render('leave/mine', { title: 'My leave', rows, balances: L.balanceRows(req.user.employee_id, T.thisYear()) });
});

// ------------------------------------------------------------ apply
router.get('/leave/apply', (req, res) => {
  res.render('leave/apply', { title: 'Apply for leave', types: all('SELECT * FROM leave_types WHERE active=1 ORDER BY id'), balances: L.balanceRows(req.user.employee_id, T.thisYear()), f: { from_date: T.today() }, error: null });
});

router.get('/leave/preview', (req, res) => { // live day-count for the form
  const { from, to, half } = req.query;
  if (!T.isDate(from) || !T.isDate(to) || to < from || T.range(from, to).length > 366) return res.json({ days: 0 });
  res.json({ days: L.leaveDays(from, to, half === 'first' || half === 'second' ? half : null) });
});

router.post('/leave/apply', safeUpload(docUpload, 'attachment'), (req, res) => {
  const b = req.body;
  const render = (error) => res.status(422).render('leave/apply', { title: 'Apply for leave', types: all('SELECT * FROM leave_types WHERE active=1 ORDER BY id'), balances: L.balanceRows(req.user.employee_id, T.thisYear()), f: b, error });
  if (req.uploadError) return render(req.uploadError);
  const type = get('SELECT * FROM leave_types WHERE id=? AND active=1', b.leave_type_id);
  const reason = String(b.reason || '').trim();
  if (!type) return render('Choose a leave type.');
  if (!T.isDate(b.from_date) || !T.isDate(b.to_date)) return render('Enter valid from and to dates.');
  if (b.to_date < b.from_date) return render('The to-date cannot be before the from-date.');
  if (b.from_date < T.addDays(T.today(), -30)) return render('Leave can be applied for at most 30 days back. Contact Administration for older dates.');
  if (T.range(b.from_date, b.to_date).length > 180) return render('A single application cannot cover more than 180 days.');
  if (!reason) return render('Please give a reason.');
  let half = null;
  if (b.half_day === 'first' || b.half_day === 'second') {
    if (b.from_date !== b.to_date) return render('Half-day leave must be for a single date.');
    if (!type.half_day_allowed) return render(`${type.name} cannot be taken as a half day.`);
    half = b.half_day;
  }
  const days = L.leaveDays(b.from_date, b.to_date, half);
  if (days <= 0) return render('The selected dates are all holidays or non-working days; no leave is needed.');
  const overlap = get(
    `SELECT 1 FROM leave_applications WHERE employee_id=? AND status IN (${ACTIVE.map(() => '?').join(',')}) AND from_date<=? AND to_date>=?`,
    req.user.employee_id, ...ACTIVE, b.to_date, b.from_date);
  if (overlap) return render('You already have a leave application covering some of these dates.');
  const year = Number(b.from_date.slice(0, 4));
  const avail = L.availableFor(req.user.employee_id, type.id, year);
  if (days > avail) return render(`Not enough ${type.name} balance. Available: ${avail} day(s), requested: ${days}.`);

  const role = req.user.role;
  const status = role === 'asst_director' && setting('approval_mode') !== 'either' ? 'ad_approved' : 'pending';
  const id = tx(() => {
    const r = run(`INSERT INTO leave_applications(employee_id,leave_type_id,from_date,to_date,half_day,days,reason,attachment,attachment_name,status,created_at,updated_at)
                   VALUES(?,?,?,?,?,?,?,?,?,?,?,?)`,
      req.user.employee_id, type.id, b.from_date, b.to_date, half, days, reason, req.file ? storeFile(req.file) : null, req.file ? req.file.originalname : null, status, T.stamp(), T.stamp());
    const appId = Number(r.lastInsertRowid);
    L.adjust({ employee_id: req.user.employee_id, leave_type_id: type.id, from_date: b.from_date }, { pending: days });
    run('INSERT INTO leave_approvals(application_id,user_id,level,action,remarks,created_at) VALUES(?,?,?,?,?,?)', appId, req.user.id, 0, 'submitted', null, T.stamp());
    return appId;
  });
  const app = get(`${APP_SQL} WHERE l.id=?`, id);
  notifyApprovers(app, 'New leave application');
  audit(req, 'leave_apply', 'leave', id, { days, type: type.name });
  flash(req, 'ok', 'Leave application submitted.');
  res.redirect(`/leave/${id}`);
});

// ------------------------------------------------------------ approvals dashboard
router.get('/leave/approvals', approvers, (req, res) => {
  const tab = ['pending', 'approved', 'rejected', 'cancelled', 'all'].includes(req.query.tab) ? req.query.tab : 'pending';
  const where = {
    pending: "l.status IN ('pending','ad_approved','clarification')",
    approved: "l.status='approved'", rejected: "l.status='rejected'", cancelled: "l.status='cancelled'", all: '1=1',
  }[tab];
  const rows = all(`${APP_SQL} WHERE ${where} ORDER BY l.id DESC LIMIT 200`).map((a) => ({
    ...a, canAct: canAct(req.user, a),
    balance: L.balanceRows(a.employee_id, Number(a.from_date.slice(0, 4))).find((b) => b.leave_type_id === a.leave_type_id),
  }));
  const counts = Object.fromEntries(all('SELECT status, COUNT(*) c FROM leave_applications GROUP BY status').map((r) => [r.status, r.c]));
  res.render('leave/approvals', { title: 'Leave approvals', rows, tab, counts });
});

// ------------------------------------------------------------ detail
router.get('/leave/:id', (req, res, next) => {
  if (!/^\d+$/.test(req.params.id)) return next();
  const app = get(`${APP_SQL} WHERE l.id=?`, req.params.id);
  if (!app) return res.status(404).render('error', { title: 'Not found', message: 'Application not found.' });
  const isOwner = app.employee_id === req.user.employee_id;
  if (!isOwner && req.user.role === 'staff') return res.status(403).render('error', { title: 'Not allowed', message: 'You can only view your own leave applications.' });
  const history = all(
    `SELECT a.*, e.name FROM leave_approvals a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE a.application_id=? ORDER BY a.id`, app.id);
  const past = all(`${APP_SQL} WHERE l.employee_id=? AND l.id<>? ORDER BY l.id DESC LIMIT 8`, app.employee_id, app.id);
  const bal = L.balanceRows(app.employee_id, Number(app.from_date.slice(0, 4)));
  res.render('leave/view', {
    title: `Leave #${app.id}`, app, history, past, bal, isOwner,
    canAct: canAct(req.user, app),
    canCancel: (isOwner && ['pending', 'ad_approved', 'clarification'].includes(app.status)) ||
      (isOwner && app.status === 'approved' && app.from_date >= T.today()) || (req.user.role === 'admin' && ['pending', 'ad_approved', 'clarification', 'approved'].includes(app.status)),
  });
});

// ------------------------------------------------------------ approver action
router.post('/leave/:id/action', approvers, (req, res) => {
  const app = get(`${APP_SQL} WHERE l.id=?`, req.params.id);
  if (!app) return res.status(404).render('error', { title: 'Not found', message: 'Application not found.' });
  const back = req.body.back === 'list' ? '/leave/approvals' : `/leave/${app.id}`;
  if (!canAct(req.user, app)) { flash(req, 'err', 'This application cannot be actioned by you right now (it may already be decided, or it is your own).'); return res.redirect(back); }
  const action = req.body.action;
  const remarks = String(req.body.remarks || '').trim();
  if (!['approve', 'reject', 'clarify'].includes(action)) return res.redirect(back);
  if (action !== 'approve' && !remarks) { flash(req, 'err', 'Remarks are required to reject or ask for clarification.'); return res.redirect(back); }

  const mode = setting('approval_mode');
  let newStatus, label;
  if (action === 'reject') { newStatus = 'rejected'; label = 'rejected'; }
  else if (action === 'clarify') { newStatus = 'clarification'; label = 'clarification_requested'; }
  else if (mode === 'two_level' && app.status === 'pending' && req.user.role === 'asst_director') { newStatus = 'ad_approved'; label = 'recommended'; }
  else { newStatus = 'approved'; label = 'approved'; }

  tx(() => {
    run('UPDATE leave_applications SET status=?,updated_at=? WHERE id=?', newStatus, T.stamp(), app.id);
    run('INSERT INTO leave_approvals(application_id,user_id,level,action,remarks,created_at) VALUES(?,?,?,?,?,?)', app.id, req.user.id, req.user.role === 'asst_director' ? 1 : 2, label, remarks || null, T.stamp());
    if (newStatus === 'approved') L.adjust(app, { pending: -app.days, used: app.days }); // deduct only on final approval
    if (newStatus === 'rejected') L.adjust(app, { pending: -app.days });
  });
  audit(req, `leave_${label}`, 'leave', app.id, { by: req.user.role, remarks });
  const link = `/leave/${app.id}`;
  if (newStatus === 'ad_approved') { notifyApprovers({ ...app, status: 'ad_approved' }, 'Leave awaiting final approval'); notify(app.applicant_user, 'Leave reviewed', 'Recommended by the Assistant Director; awaiting Director approval.', link); }
  else if (newStatus === 'approved') notify(app.applicant_user, 'Leave approved', `${app.type_name}: ${T.fmtDate(app.from_date)}${app.from_date !== app.to_date ? ' to ' + T.fmtDate(app.to_date) : ''}`, link);
  else if (newStatus === 'rejected') notify(app.applicant_user, 'Leave rejected', remarks, link);
  else notify(app.applicant_user, 'Clarification requested on your leave', remarks, link);
  flash(req, 'ok', { approved: 'Leave approved. Balance updated and added to the calendar.', ad_approved: 'Recommended. Sent to the Director for final approval.', rejected: 'Leave rejected.', clarification: 'Clarification requested from the applicant.' }[newStatus]);
  res.redirect(back);
});

// ------------------------------------------------------------ applicant answers a clarification
router.post('/leave/:id/respond', (req, res) => {
  const app = get(`${APP_SQL} WHERE l.id=? AND l.employee_id=?`, req.params.id, req.user.employee_id);
  const msg = String(req.body.message || '').trim();
  if (!app || app.status !== 'clarification' || !msg) { flash(req, 'err', 'Nothing to respond to, or the message is empty.'); return res.redirect(`/leave/${req.params.id}`); }
  const prior = get("SELECT 1 FROM leave_approvals WHERE application_id=? AND action='recommended'", app.id);
  const status = prior ? 'ad_approved' : 'pending';
  run('UPDATE leave_applications SET status=?,updated_at=? WHERE id=?', status, T.stamp(), app.id);
  run('INSERT INTO leave_approvals(application_id,user_id,level,action,remarks,created_at) VALUES(?,?,?,?,?,?)', app.id, req.user.id, 0, 'responded', msg, T.stamp());
  notifyApprovers({ ...app, status }, 'Leave clarification answered');
  audit(req, 'leave_respond', 'leave', app.id, {});
  flash(req, 'ok', 'Your response was sent to the approver.');
  res.redirect(`/leave/${app.id}`);
});


// ------------------------------------------------------------ delete leave history (Administration only, always audited)
// Removes an application and its approval trail. Balances are put back as if it had never been made.
function removeApplication(app) {
  tx(() => {
    if (app.status === 'approved') L.adjust(app, { used: -app.days });
    else if (['pending', 'ad_approved', 'clarification'].includes(app.status)) L.adjust(app, { pending: -app.days });
    run('DELETE FROM leave_approvals WHERE application_id=?', app.id);
    if (app.attachment) run('DELETE FROM stored_files WHERE name=?', app.attachment);
    run('DELETE FROM leave_applications WHERE id=?', app.id);
  });
}

router.post('/leave/:id/delete', requireRole('admin'), (req, res) => {
  const app = get(`${APP_SQL} WHERE l.id=?`, req.params.id);
  if (!app) { flash(req, 'err', 'Application not found.'); return res.redirect('/leave/approvals'); }
  const reason = String(req.body.reason || '').trim();
  if (!reason) { flash(req, 'err', 'A reason is required to delete a leave application.'); return res.redirect(`/leave/${app.id}`); }
  removeApplication(app);
  audit(req, 'leave_delete', 'leave', app.id, { employee: `${app.emp_code} ${app.name}`, type: app.type_name, from: app.from_date, to: app.to_date, days: app.days, status: app.status, reason });
  flash(req, 'ok', `Leave application #${app.id} (${app.name}, ${app.type_name}) deleted${app.status === 'approved' ? ' and the balance restored' : ''}.`);
  res.redirect('/leave/approvals?tab=all');
});

router.post('/leave/delete-selected', requireRole('admin'), (req, res) => {
  const ids = [].concat(req.body.ids || []).map(Number).filter(Number.isInteger);
  const reason = String(req.body.reason || '').trim();
  const back = `/leave/approvals?tab=${encodeURIComponent(req.body.tab || 'all')}`;
  if (!ids.length) { flash(req, 'err', 'Tick the applications you want to delete.'); return res.redirect(back); }
  if (!reason) { flash(req, 'err', 'A reason is required to delete leave applications.'); return res.redirect(back); }
  let n = 0;
  for (const id of ids) {
    const app = get(`${APP_SQL} WHERE l.id=?`, id);
    if (!app) continue;
    removeApplication(app);
    audit(req, 'leave_delete', 'leave', app.id, { employee: `${app.emp_code} ${app.name}`, type: app.type_name, from: app.from_date, to: app.to_date, days: app.days, status: app.status, reason, bulk: true });
    n++;
  }
  flash(req, 'ok', `${n} leave application${n === 1 ? '' : 's'} deleted (balances restored where leave had been approved).`);
  res.redirect(back);
});

// ------------------------------------------------------------ cancel (restores balance per policy)
router.post('/leave/:id/cancel', (req, res) => {
  const app = get(`${APP_SQL} WHERE l.id=?`, req.params.id);
  if (!app) return res.redirect('/leave');
  const isOwner = app.employee_id === req.user.employee_id;
  const isAdmin = req.user.role === 'admin';
  const ok = (isOwner && ['pending', 'ad_approved', 'clarification'].includes(app.status)) ||
    (isOwner && app.status === 'approved' && app.from_date >= T.today()) ||
    (isAdmin && ['pending', 'ad_approved', 'clarification', 'approved'].includes(app.status));
  if (!ok) { flash(req, 'err', 'This application can no longer be cancelled by you. Please contact Administration.'); return res.redirect(`/leave/${app.id}`); }
  tx(() => {
    if (app.status === 'approved') L.adjust(app, { used: -app.days }); else L.adjust(app, { pending: -app.days });
    run("UPDATE leave_applications SET status='cancelled',updated_at=? WHERE id=?", T.stamp(), app.id);
    run('INSERT INTO leave_approvals(application_id,user_id,level,action,remarks,created_at) VALUES(?,?,?,?,?,?)', app.id, req.user.id, 0, 'cancelled', String(req.body.remarks || '').trim() || null, T.stamp());
  });
  audit(req, 'leave_cancel', 'leave', app.id, { was: app.status, by: req.user.role });
  if (!isOwner) notify(app.applicant_user, 'Your leave was cancelled by Administration', String(req.body.remarks || ''), `/leave/${app.id}`);
  else notifyRole('admin', 'Leave cancelled', `${app.name} cancelled ${app.type_name} leave`, `/leave/${app.id}`);
  flash(req, 'ok', 'Leave cancelled and balance restored.');
  res.redirect(isOwner ? '/leave' : '/leave/approvals');
});

module.exports = router;
