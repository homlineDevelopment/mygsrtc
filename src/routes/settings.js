const router = require('express').Router();
const { get, all, run, setSetting, allSettings } = require('../db');
const { requireRole } = require('../auth');
const { audit } = require('../audit');
const { flash } = require('../util');
const sheets = require('../sheets');
const bcrypt = require('bcryptjs');
const A = require('../auth');
const clearData = require('../clearData');
const T = require('../time');
const qr = require('../qr');

const admin = requireRole('admin');
const PERMS = [
  ['view_reports', 'View reports'],
  ['export_attendance', 'Export attendance (Excel / PDF)'],
  ['export_leave', 'Export leave statements (Excel / PDF)'],
];

router.get('/settings', admin, (req, res) => {
  res.render('settings/index', {
    title: 'Settings', s: allSettings(), PERMS, sync: sheets.status(),
    perms: all('SELECT * FROM role_permissions'),
    departments: all('SELECT d.*, (SELECT COUNT(*) FROM employees e WHERE e.department_id=d.id) n FROM departments d ORDER BY name'),
    designations: all('SELECT g.*, (SELECT COUNT(*) FROM employees e WHERE e.designation_id=g.id) n FROM designations g ORDER BY name'),
    leaveTypes: all('SELECT * FROM leave_types ORDER BY id'),
    clearCounts: clearData.counts(),
  });
});

router.post('/settings/general', admin, (req, res) => {
  const b = req.body;
  const errors = [];
  if (!String(b.org_name || '').trim()) errors.push('Organisation name is required.');
  if (!/^\d{2}:\d{2}$/.test(b.office_start || '') || !/^\d{2}:\d{2}$/.test(b.office_end || '') || b.office_end <= b.office_start) errors.push('Office end time must be after the start time.');
  const grace = Number(b.grace_minutes);
  if (!Number.isFinite(grace) || grace < 0 || grace > 180) errors.push('Grace minutes must be between 0 and 180.');
  const qrs = Number(b.qr_refresh_seconds);
  if (!Number.isFinite(qrs) || qrs < 30 || qrs > 60) errors.push('QR refresh must be between 30 and 60 seconds.');
  const half = Number(b.half_day_hours);
  if (!Number.isFinite(half) || half < 1 || half > 12) errors.push('Half-day hours must be between 1 and 12.');
  if (!['two_level', 'either'].includes(b.approval_mode)) errors.push('Choose an approval workflow.');
  const radius = Number(b.location_radius_m);
  if (!Number.isFinite(radius) || radius < 20 || radius > 2000) errors.push('Location distance must be between 20 and 2000 metres.');
  const oLat = String(b.office_lat || '').trim(), oLng = String(b.office_lng || '').trim();
  if (oLat || oLng) {
    if (!qr.validCoords(Number(oLat), Number(oLng)) || !oLat || !oLng) errors.push('Office location needs a valid latitude and longitude (for example 23.0225 and 72.5714), or leave both empty.');
  }
  const days = [].concat(b.working_days || []).map(Number).filter((n) => n >= 0 && n <= 6);
  if (!days.length) errors.push('Select at least one working day.');
  if (errors.length) { flash(req, 'err', errors.join(' ')); return res.redirect('/settings'); }
  const before = allSettings();
  const set = { org_name: b.org_name.trim(), tagline: String(b.tagline || '').trim(), office_start: b.office_start, office_end: b.office_end, grace_minutes: grace, half_day_hours: half, working_days: days.join(','), qr_refresh_seconds: qrs, allowed_ip_prefixes: String(b.allowed_ip_prefixes || '').trim(), approval_mode: b.approval_mode, location_check: b.location_check ? '1' : '0', location_radius_m: radius, office_lat: oLat, office_lng: oLng };
  for (const [k, v] of Object.entries(set)) setSetting(k, v);
  audit(req, 'settings_update', 'settings', null, { changed: Object.keys(set).filter((k) => String(before[k]) !== String(set[k])) });
  flash(req, 'ok', 'Settings saved.');
  res.redirect('/settings');
});

router.post('/settings/permissions', admin, (req, res) => {
  for (const role of ['director', 'asst_director', 'staff']) {
    for (const [perm] of PERMS) {
      run('INSERT INTO role_permissions(role,perm,allowed) VALUES(?,?,?) ON CONFLICT(role,perm) DO UPDATE SET allowed=excluded.allowed', role, perm, req.body[`${role}__${perm}`] ? 1 : 0);
    }
  }
  audit(req, 'permissions_update', 'role_permissions', null, {});
  flash(req, 'ok', 'Permissions saved.');
  res.redirect('/settings#permissions');
});

// ---- Google Sheet
router.post('/settings/sheet', admin, (req, res) => {
  const url = String(req.body.sheets_webhook_url || '').trim();
  if (url && !/^https:\/\/script\.google(usercontent)?\.com\//.test(url)) { flash(req, 'err', 'That does not look like a Google Apps Script web-app URL (it should start with https://script.google.com/).'); return res.redirect('/settings#sheet'); }
  setSetting('sheets_webhook_url', url);
  if (String(req.body.sheets_secret || '').trim()) setSetting('sheets_secret', req.body.sheets_secret.trim());
  audit(req, 'sheet_config', 'settings', null, { configured: !!url });
  flash(req, 'ok', 'Google Sheet connection saved.');
  res.redirect('/settings#sheet');
});
router.post('/settings/sheet/test', admin, async (req, res) => {
  try { const r = await sheets.test(); flash(req, 'ok', `Google Sheet: ${r.message || 'connected'}.`); }
  catch (e) { flash(req, 'err', `Google Sheet test failed: ${e.message}`); }
  res.redirect('/settings#sheet');
});
router.post('/settings/sheet/flush', admin, async (req, res) => {
  try { const r = await sheets.flush(); flash(req, 'ok', `${r.sent} record(s) sent to the sheet.`); }
  catch (e) { flash(req, 'err', e.message); }
  res.redirect('/settings#sheet');
});

// ---- lookup lists
function addName(table, label) {
  router.post(`/settings/${table}`, admin, (req, res) => {
    const name = String(req.body.name || '').trim();
    if (!name) flash(req, 'err', `Enter a ${label} name.`);
    else if (get(`SELECT 1 FROM ${table} WHERE name=?`, name)) flash(req, 'err', `That ${label} already exists.`);
    else { run(`INSERT INTO ${table}(name) VALUES(?)`, name); audit(req, `${label}_add`, table, null, { name }); flash(req, 'ok', `${label} added.`); }
    res.redirect(`/settings#${table}`);
  });
  router.post(`/settings/${table}/:id/delete`, admin, (req, res) => {
    const col = table === 'departments' ? 'department_id' : 'designation_id';
    if (get(`SELECT 1 FROM employees WHERE ${col}=?`, req.params.id)) flash(req, 'err', `Cannot delete a ${label} that staff are assigned to.`);
    else { run(`DELETE FROM ${table} WHERE id=?`, req.params.id); audit(req, `${label}_delete`, table, Number(req.params.id), {}); flash(req, 'ok', `${label} deleted.`); }
    res.redirect(`/settings#${table}`);
  });
}
addName('departments', 'department');
addName('designations', 'designation');

// ---- leave types
router.post('/settings/leave-types', admin, (req, res) => {
  const b = req.body;
  const name = String(b.name || '').trim(), code = String(b.code || '').trim().toUpperCase();
  const ent = Number(b.annual_entitlement);
  if (!name || !code || !Number.isFinite(ent) || ent < 0) { flash(req, 'err', 'Name, code and a valid entitlement are required.'); return res.redirect('/settings#leave'); }
  if (get('SELECT 1 FROM leave_types WHERE name=? OR code=?', name, code)) { flash(req, 'err', 'A leave type with that name or code exists.'); return res.redirect('/settings#leave'); }
  run('INSERT INTO leave_types(name,code,annual_entitlement,half_day_allowed,carry_forward,max_carry,unlimited) VALUES(?,?,?,?,?,?,?)', name, code, ent, b.half_day_allowed ? 1 : 0, b.carry_forward ? 1 : 0, Number(b.max_carry) || 0, b.unlimited ? 1 : 0);
  audit(req, 'leave_type_add', 'leave_types', null, { name });
  flash(req, 'ok', 'Leave type added. Balances are created for staff automatically.');
  res.redirect('/settings#leave');
});
router.post('/settings/leave-types/:id', admin, (req, res) => {
  const b = req.body;
  const ent = Number(b.annual_entitlement);
  if (!Number.isFinite(ent) || ent < 0) { flash(req, 'err', 'Enter a valid entitlement.'); return res.redirect('/settings#leave'); }
  run('UPDATE leave_types SET annual_entitlement=?,half_day_allowed=?,carry_forward=?,max_carry=?,unlimited=?,active=? WHERE id=?',
    ent, b.half_day_allowed ? 1 : 0, b.carry_forward ? 1 : 0, Number(b.max_carry) || 0, b.unlimited ? 1 : 0, b.active ? 1 : 0, req.params.id);
  // Apply a changed entitlement to the current year's balances that have not been customised.
  if (b.apply_now) run('UPDATE leave_balances SET entitled=? WHERE leave_type_id=? AND year=?', ent, req.params.id, T.thisYear());
  audit(req, 'leave_type_update', 'leave_types', Number(req.params.id), { entitlement: ent, applyNow: !!b.apply_now });
  flash(req, 'ok', 'Leave type updated.');
  res.redirect('/settings#leave');
});


// ---- clear test data (password + typed confirmation; always audited)
router.post('/settings/clear-data', admin, async (req, res) => {
  const back = '/settings#cleardata';
  const scopes = [].concat(req.body.scope || []).filter((x) => clearData.SCOPES.includes(x));
  const alsoSheet = req.body.sheet === '1';
  const key = 'clear-' + req.user.id;
  if (!scopes.length && !alsoSheet) { flash(req, 'err', 'Tick at least one thing to clear.'); return res.redirect(back); }
  if (String(req.body.confirm || '').trim() !== 'CLEAR TEST DATA') { flash(req, 'err', 'Type CLEAR TEST DATA exactly to confirm.'); return res.redirect(back); }
  if (A.tooManyAttempts(req, key)) { flash(req, 'err', 'Too many wrong passwords. Please wait 15 minutes.'); return res.redirect(back); }
  const u = get('SELECT password_hash FROM users WHERE id=?', req.user.id);
  if (!bcrypt.compareSync(String(req.body.password || ''), u.password_hash)) {
    A.recordFailure(req, key); audit(req, 'data_clear_denied', 'system', null, { reason: 'wrong password' });
    flash(req, 'err', 'Your password is incorrect.'); return res.redirect(back);
  }
  A.clearFailures(req, key);
  const done = clearData.clear(scopes);
  audit(req, 'data_cleared', 'system', null, { scopes, sheet: alsoSheet, deleted: done }); // written after any audit clearing, so it always remains
  let sheetNote = '';
  if (alsoSheet) {
    try { await sheets.clearSheet(); sheetNote = ' The Google Sheet Attendance tab was cleared.'; }
    catch (e) { sheetNote = ` The Google Sheet could not be cleared (${e.message}). If the script is not the latest version, redeploy it or clear the tab by hand.`; }
  }
  const parts = Object.entries(done).map(([k, v]) => `${v} ${k}`);
  flash(req, 'ok', `Cleared: ${parts.length ? parts.join(', ') : 'nothing in the portal'}.${sheetNote}`);
  res.redirect(back);
});

// ---- audit log
router.get('/audit', admin, (req, res) => {
  const { q = '', action = '' } = req.query;
  const page = Math.max(1, Number(req.query.page) || 1);
  const where = ['1=1'], p = [];
  if (q) { where.push('(a.details LIKE ? OR e.name LIKE ? OR a.entity LIKE ?)'); p.push(...Array(3).fill(`%${q}%`)); }
  if (action) { where.push('a.action=?'); p.push(action); }
  const total = get(`SELECT COUNT(*) c FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN employees e ON e.id=u.employee_id WHERE ${where.join(' AND ')}`, ...p).c;
  const rows = all(
    `SELECT a.*, e.name FROM audit_logs a LEFT JOIN users u ON u.id=a.user_id LEFT JOIN employees e ON e.id=u.employee_id
      WHERE ${where.join(' AND ')} ORDER BY a.id DESC LIMIT 50 OFFSET ?`, ...p, (page - 1) * 50);
  res.render('settings/audit', { title: 'Audit log', rows, q, action, page, pages: Math.max(1, Math.ceil(total / 50)), actions: all('SELECT DISTINCT action FROM audit_logs ORDER BY action').map((r) => r.action) });
});

module.exports = router;
