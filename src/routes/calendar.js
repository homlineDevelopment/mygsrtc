const router = require('express').Router();
const { get, all, run } = require('../db');
const { requireRole } = require('../auth');
const { audit } = require('../audit');
const { notifyAll } = require('../notify');
const { lists, flash } = require('../util');
const T = require('../time');

const TYPES = { holiday: 'Holiday', meeting: 'Meeting', event: 'Event', training: 'Training', deadline: 'Deadline' };

// Everything shown on the calendar between two dates. Leave reasons are never included (privacy).
function itemsFor(from, to, dept) {
  const items = [];
  const evs = all(
    `SELECT c.*, d.name department FROM calendar_events c LEFT JOIN departments d ON d.id=c.department_id
      WHERE c.start_date<=? AND COALESCE(c.end_date,c.start_date)>=?
        ${dept ? 'AND (c.department_id IS NULL OR c.department_id=?)' : ''}`, to, from, ...(dept ? [dept] : []));
  for (const e of evs) {
    for (const d of T.range(e.start_date < from ? from : e.start_date, (e.end_date || e.start_date) > to ? to : (e.end_date || e.start_date))) {
      items.push({ date: d, kind: e.type, title: e.title, id: e.id, time: e.start_time, sub: e.department || '', desc: e.description });
    }
  }
  const leaves = all(
    `SELECT l.from_date,l.to_date,l.half_day,e.name FROM leave_applications l JOIN employees e ON e.id=l.employee_id
      WHERE l.status='approved' AND l.from_date<=? AND l.to_date>=? ${dept ? 'AND e.department_id=?' : ''}`, to, from, ...(dept ? [dept] : []));
  for (const l of leaves) {
    for (const d of T.range(l.from_date < from ? from : l.from_date, l.to_date > to ? to : l.to_date)) {
      items.push({ date: d, kind: 'leave', title: `${l.name} – on leave${l.half_day ? ' (half day)' : ''}`, sub: '' });
    }
  }
  const people = all(
    `SELECT e.name,e.dob,e.doj FROM employees e JOIN users u ON u.employee_id=e.id WHERE u.status='active' ${dept ? 'AND e.department_id=?' : ''}`, ...(dept ? [dept] : []));
  const y1 = Number(from.slice(0, 4)), y2 = Number(to.slice(0, 4));
  for (const p of people) {
    for (let y = y1; y <= y2; y++) {
      if (p.dob && T.isDate(p.dob)) {
        const d = `${y}-${p.dob.slice(5)}`;
        if (d >= from && d <= to) items.push({ date: d, kind: 'birthday', title: `${p.name}'s birthday`, sub: '' });
      }
      if (p.doj && T.isDate(p.doj) && y > Number(p.doj.slice(0, 4))) {
        const d = `${y}-${p.doj.slice(5)}`;
        if (d >= from && d <= to) items.push({ date: d, kind: 'anniversary', title: `${p.name} – ${y - Number(p.doj.slice(0, 4))} yr work anniversary`, sub: '' });
      }
    }
  }
  return items;
}

router.get('/calendar', (req, res) => {
  const view = ['month', 'week', 'day'].includes(req.query.view) ? req.query.view : 'month';
  const date = T.isDate(req.query.date) ? req.query.date : T.today();
  const dept = Number(req.query.dept) || 0;
  let from, to, prev, next, label;
  if (view === 'month') {
    const ym = date.slice(0, 7);
    const first = `${ym}-01`;
    from = T.addDays(first, -T.dow(first));
    const last = `${ym}-${String(T.daysInMonth(ym)).padStart(2, '0')}`;
    to = T.addDays(last, 6 - T.dow(last));
    prev = `${T.addMonths(ym, -1)}-01`; next = `${T.addMonths(ym, 1)}-01`; label = T.monthLabel(ym);
  } else if (view === 'week') {
    from = T.addDays(date, -T.dow(date)); to = T.addDays(from, 6);
    prev = T.addDays(from, -7); next = T.addDays(from, 7); label = `${T.fmtDate(from)} – ${T.fmtDate(to)}`;
  } else {
    from = to = date; prev = T.addDays(date, -1); next = T.addDays(date, 1); label = `${T.DAY_NAMES[T.dow(date)]}, ${T.fmtDate(date)}`;
  }
  const items = itemsFor(from, to, dept);
  const byDate = {};
  for (const i of items) (byDate[i.date] = byDate[i.date] || []).push(i);
  const todayStr = T.today();
  const upcoming = itemsFor(todayStr, T.addDays(todayStr, 45), dept).filter((i) => ['holiday', 'meeting', 'event', 'training', 'deadline'].includes(i.kind)).sort((a, b) => a.date.localeCompare(b.date)).slice(0, 12);
  res.render('calendar/index', { title: 'Calendar', view, date, dept, days: T.range(from, to), byDate, prev, next, label, month: date.slice(0, 7), upcoming, TYPES, ...lists() });
});

router.get('/calendar/new', requireRole('admin'), (req, res) => {
  res.render('calendar/form', { title: 'Add calendar entry', ev: { type: 'event', start_date: T.isDate(req.query.date) ? req.query.date : T.today() }, TYPES, errors: [], ...lists() });
});
router.get('/calendar/:id/edit', requireRole('admin'), (req, res) => {
  const ev = get('SELECT * FROM calendar_events WHERE id=?', req.params.id);
  if (!ev) return res.redirect('/calendar');
  res.render('calendar/form', { title: 'Edit calendar entry', ev, TYPES, errors: [], ...lists() });
});

function parse(b) {
  const errors = [];
  if (!String(b.title || '').trim()) errors.push('Title is required.');
  if (!TYPES[b.type]) errors.push('Choose a type.');
  if (!T.isDate(b.start_date)) errors.push('Start date is required.');
  if (b.end_date && (!T.isDate(b.end_date) || b.end_date < b.start_date)) errors.push('End date must be on or after the start date.');
  if (b.start_date && b.end_date && T.range(b.start_date, b.end_date).length > 366) errors.push('An entry cannot span more than a year.');
  return errors;
}

router.post('/calendar', requireRole('admin'), (req, res) => {
  const b = req.body, errors = parse(b);
  if (errors.length) return res.status(422).render('calendar/form', { title: 'Add calendar entry', ev: b, TYPES, errors, ...lists() });
  const dep = Number(b.department_id) || null;
  const r = run('INSERT INTO calendar_events(title,type,start_date,end_date,start_time,end_time,description,department_id,created_by,created_at) VALUES(?,?,?,?,?,?,?,?,?,?)',
    b.title.trim(), b.type, b.start_date, b.end_date || null, b.start_time || null, b.end_time || null, String(b.description || '').trim() || null, dep, req.user.id, T.stamp());
  audit(req, 'calendar_create', 'calendar', Number(r.lastInsertRowid), { title: b.title, type: b.type });
  if (b.notify === '1') notifyAll(`${TYPES[b.type]}: ${b.title.trim()}`, `${T.fmtDate(b.start_date)}${b.end_date ? ' to ' + T.fmtDate(b.end_date) : ''}`, `/calendar?date=${b.start_date}`, dep);
  flash(req, 'ok', 'Calendar entry added.');
  res.redirect(`/calendar?date=${b.start_date}`);
});
router.post('/calendar/:id', requireRole('admin'), (req, res) => {
  const b = req.body, errors = parse(b);
  if (errors.length) return res.status(422).render('calendar/form', { title: 'Edit calendar entry', ev: { ...b, id: req.params.id }, TYPES, errors, ...lists() });
  run('UPDATE calendar_events SET title=?,type=?,start_date=?,end_date=?,start_time=?,end_time=?,description=?,department_id=? WHERE id=?',
    b.title.trim(), b.type, b.start_date, b.end_date || null, b.start_time || null, b.end_time || null, String(b.description || '').trim() || null, Number(b.department_id) || null, req.params.id);
  audit(req, 'calendar_update', 'calendar', Number(req.params.id), { title: b.title });
  flash(req, 'ok', 'Calendar entry updated.');
  res.redirect(`/calendar?date=${b.start_date}`);
});
router.post('/calendar/:id/delete', requireRole('admin'), (req, res) => {
  run('DELETE FROM calendar_events WHERE id=?', req.params.id);
  audit(req, 'calendar_delete', 'calendar', Number(req.params.id), {});
  flash(req, 'ok', 'Calendar entry deleted.');
  res.redirect('/calendar');
});

module.exports = router;
