const router = require('express').Router();
const { get, all } = require('../db');
const T = require('../time');
const att = require('../attendanceStatus');
const leave = require('../leaveCalc');
const qr = require('../qr');
const locations = require('../locations');

router.get('/', (req, res) => {
  const u = req.user;
  const today = T.today();
  const ym = T.thisMonth();
  const data = { title: 'Dashboard' };

  if (u.role === 'staff') {
    const a = get('SELECT * FROM attendance WHERE employee_id=? AND date=?', u.employee_id, today);
    const dates = T.monthDates(ym).filter((d) => d <= today);
    const m = att.matrix([u.employee_id], dates).get(u.employee_id);
    data.todayAtt = a;
    data.monthTotals = att.totals(m);
    data.balances = leave.balanceRows(u.employee_id, T.thisYear());
    data.myLeaves = all(
      `SELECT l.*, t.name type_name FROM leave_applications l JOIN leave_types t ON t.id=l.leave_type_id
        WHERE l.employee_id=? ORDER BY l.id DESC LIMIT 5`, u.employee_id);
  } else {
    const staff = all('SELECT id FROM employees e WHERE track_attendance=1 AND EXISTS (SELECT 1 FROM users x WHERE x.employee_id=e.id AND x.status=\'active\')').map((r) => r.id);
    const mx = att.matrix(staff, [today]);
    const c = { total: staff.length, present: 0, late: 0, onLeave: 0, absent: 0, notOut: 0 };
    for (const id of staff) {
      const cell = mx.get(id).get(today);
      if (['P', 'LT', 'HD', 'OD'].includes(cell.code)) c.present++;
      if (cell.code === 'LT') c.late++;
      if (cell.code === 'L') c.onLeave++;
      if (cell.code === 'A') c.absent++;
      if (cell.att && cell.att.check_in && !cell.att.check_out) c.notOut++;
    }
    data.counts = c;
    data.isOffDay = !leave.isWorkingDay(today);
    data.pendingLeaves = get(
      `SELECT COUNT(*) c FROM leave_applications WHERE status IN ('pending','ad_approved')`).c;
    if (u.role === 'director' || u.role === 'asst_director') {
      data.awaiting = all(
        `SELECT l.*, e.name, t.name type_name FROM leave_applications l
           JOIN employees e ON e.id=l.employee_id JOIN leave_types t ON t.id=l.leave_type_id
          WHERE l.status IN ('pending','ad_approved') ORDER BY l.id DESC LIMIT 6`);
    }
    if (u.role === 'admin') {
      data.staffCount = get('SELECT COUNT(*) c FROM users WHERE status=\'active\'').c;
      data.session = qr.activeSession();
      data.geo = locations.positions();
    }
    data.recent = all(
      `SELECT a.*, e.name, e.emp_code FROM attendance a JOIN employees e ON e.id=a.employee_id
        WHERE a.date=? ORDER BY COALESCE(a.updated_at,a.created_at) DESC LIMIT 8`, today);
  }

  data.upcoming = all(
    `SELECT * FROM calendar_events WHERE COALESCE(end_date,start_date)>=? ORDER BY start_date LIMIT 5`, today);
  data.announcements = all(
    `SELECT a.*, d.name department FROM announcements a LEFT JOIN departments d ON d.id=a.department_id
      WHERE a.department_id IS NULL OR a.department_id=? ORDER BY a.id DESC LIMIT 3`, u.department_id || 0);
  res.render('dashboard', data);
});

module.exports = router;
