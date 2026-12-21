const router = require('express').Router();
const { get, all, hasPerm } = require('../db');
const { lists } = require('../util');
const att = require('../attendanceStatus');
const kit = require('../reportKit');
const T = require('../time');

// -------- scope helpers
function employeesFor(user, dept) {
  if (user.role === 'staff') return all('SELECT e.id,e.emp_code,e.name,d.name department,g.name designation FROM employees e LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id WHERE e.id=?', user.employee_id);
  return all(
    `SELECT e.id,e.emp_code,e.name,d.name department,g.name designation FROM employees e JOIN users u ON u.employee_id=e.id
       LEFT JOIN departments d ON d.id=e.department_id LEFT JOIN designations g ON g.id=e.designation_id
      WHERE e.track_attendance=1 AND (u.status='active' OR EXISTS (SELECT 1 FROM attendance a WHERE a.employee_id=e.id))
        ${dept ? 'AND e.department_id=?' : ''} ORDER BY e.emp_code`, ...(dept ? [dept] : []));
}
const deptName = (id) => (id ? (get('SELECT name FROM departments WHERE id=?', id) || {}).name : null);
const hrs = (h) => (h === null ? '' : h.toFixed(1));

// -------- report builders
const BUILDERS = {
  register(q, user) {
    const ym = T.isMonth(q.month) ? q.month : T.thisMonth();
    const dept = Number(q.dept) || 0;
    const emps = employeesFor(user, dept);
    const dates = T.monthDates(ym);
    const mx = att.matrix(emps.map((e) => e.id), dates);
    const dayCols = dates.map((d) => ({ header: String(Number(d.slice(8))), width: 3.2, align: 'center' }));
    const rows = emps.map((e) => {
      const m = mx.get(e.id), t = att.totals(m);
      return [e.emp_code, e.name, ...dates.map((d) => (m.get(d).code === '-' ? '' : m.get(d).code)), t.P + t.LT, t.LT, t.HD, t.L, t.A, t.OD, t.present];
    });
    return {
      kind: 'attendance', title: `Monthly Attendance Register – ${T.monthLabel(ym)}`, subtitle: `${deptName(dept) || 'All departments'}. P=Present LT=Late HD=Half day L=Leave A=Absent H=Holiday W=Weekly off OD=Official duty/WFH`,
      columns: [{ header: 'Emp ID', width: 9 }, { header: 'Name', width: 18 }, ...dayCols,
        { header: 'Present', width: 6, align: 'center' }, { header: 'Late', width: 5, align: 'center' }, { header: 'Half', width: 5, align: 'center' }, { header: 'Leave', width: 5, align: 'center' }, { header: 'Absent', width: 6, align: 'center' }, { header: 'OD/WFH', width: 6, align: 'center' }, { header: 'Total days', width: 7, align: 'center' }],
      rows, file: `attendance-register-${ym}`,
    };
  },

  daily(q, user) {
    const date = T.isDate(q.date) ? q.date : T.today();
    const dept = Number(q.dept) || 0;
    const emps = employeesFor(user, dept);
    const mx = att.matrix(emps.map((e) => e.id), [date]);
    const rows = emps.map((e) => {
      const c = mx.get(e.id).get(date);
      return [e.emp_code, e.name, e.department || '', e.designation || '', att.CODES[c.code] || '', c.att ? T.fmtTime(c.att.check_in) : '', c.att ? T.fmtTime(c.att.check_out) : '', c.att ? T.fmtDur(c.att.total_minutes) : '', c.punches.map((p) => `${p.in_time ? T.fmtTime(p.in_time) : '?'}-${p.out_time ? T.fmtTime(p.out_time) : 'in'}`).join(', '), c.att && c.att.remarks ? c.att.remarks : ''];
    });
    return {
      kind: 'attendance', title: `Daily Attendance – ${T.fmtDate(date)}`, subtitle: deptName(dept) || 'All departments',
      columns: [{ header: 'Emp ID', width: 9 }, { header: 'Name', width: 20 }, { header: 'Department', width: 14 }, { header: 'Designation', width: 14 }, { header: 'Status', width: 14 }, { header: 'First in', width: 9 }, { header: 'Last out', width: 9 }, { header: 'Total hours', width: 9, align: 'right' }, { header: 'All in / out', width: 26 }, { header: 'Remarks', width: 18 }],
      rows, file: `attendance-daily-${date}`,
    };
  },

  exceptions(q, user) {
    const ym = T.isMonth(q.month) ? q.month : T.thisMonth();
    const type = ['late', 'early', 'missing'].includes(q.type) ? q.type : 'late';
    const dept = Number(q.dept) || 0;
    const ids = employeesFor(user, dept).map((e) => e.id);
    const ph = ids.map(() => '?').join(',') || 'NULL';
    const cond = { late: 'a.late=1', early: 'a.early=1', missing: '((a.check_in IS NULL OR a.check_out IS NULL) AND a.date<?)' }[type];
    const rows = all(
      `SELECT a.*, e.emp_code,e.name,d.name department FROM attendance a JOIN employees e ON e.id=a.employee_id LEFT JOIN departments d ON d.id=e.department_id
        WHERE a.date LIKE ? AND ${cond} AND a.employee_id IN (${ph}) ORDER BY a.date, e.emp_code`, `${ym}%`, ...(type === 'missing' ? [T.today()] : []), ...ids)
      .map((a) => [T.fmtDate(a.date), a.emp_code, a.name, a.department || '', T.fmtTime(a.check_in), T.fmtTime(a.check_out), a.check_in ? (a.check_out ? '' : 'Missing check-out') : 'Missing check-in', a.source]);
    const label = { late: 'Late Arrivals', early: 'Early Departures', missing: 'Missing Punches' }[type];
    return {
      kind: 'attendance', title: `${label} – ${T.monthLabel(ym)}`, subtitle: deptName(dept) || 'All departments',
      columns: [{ header: 'Date', width: 10 }, { header: 'Emp ID', width: 9 }, { header: 'Name', width: 20 }, { header: 'Department', width: 14 }, { header: 'Check-in', width: 9 }, { header: 'Check-out', width: 9 }, { header: 'Note', width: 16 }, { header: 'Source', width: 8 }],
      rows, file: `attendance-${type}-${ym}`,
    };
  },

  yearly(q, user) {
    const year = /^\d{4}$/.test(q.year || '') ? Number(q.year) : T.thisYear();
    const dept = Number(q.dept) || 0;
    const emps = employeesFor(user, dept);
    const dates = T.range(`${year}-01-01`, `${year}-12-31`).filter((d) => d <= T.today());
    const mx = att.matrix(emps.map((e) => e.id), dates);
    const rows = emps.map((e) => {
      const per = Array(12).fill(0);
      let leave = 0, absent = 0;
      for (const [d, v] of mx.get(e.id)) {
        const m = Number(d.slice(5, 7)) - 1;
        if (['P', 'LT', 'OD'].includes(v.code)) per[m] += 1; else if (v.code === 'HD') per[m] += 0.5;
        if (v.code === 'L') leave++; if (v.code === 'A') absent++;
      }
      return [e.emp_code, e.name, ...per, per.reduce((a, b) => a + b, 0), leave, absent];
    });
    return {
      kind: 'attendance', title: `Yearly Attendance Statement – ${year}`, subtitle: `Days present per month. ${deptName(dept) || 'All departments'}`,
      columns: [{ header: 'Emp ID', width: 9 }, { header: 'Name', width: 20 }, ...T.MONTHS.map((m) => ({ header: m.slice(0, 3), width: 5, align: 'center' })), { header: 'Total', width: 6, align: 'center' }, { header: 'Leave', width: 6, align: 'center' }, { header: 'Absent', width: 6, align: 'center' }],
      rows, file: `attendance-yearly-${year}`,
    };
  },

  leavebalance(q, user) {
    const year = /^\d{4}$/.test(q.year || '') ? Number(q.year) : T.thisYear();
    const dept = Number(q.dept) || 0;
    const emps = employeesFor(user, dept);
    const { ensureBalances } = require('../db');
    emps.forEach((e) => ensureBalances(e.id, year));
    const ph = emps.map(() => '?').join(',') || 'NULL';
    const rows = all(
      `SELECT e.emp_code,e.name,t.name type,b.entitled,b.carried,b.used,b.pending,t.unlimited FROM leave_balances b
         JOIN employees e ON e.id=b.employee_id JOIN leave_types t ON t.id=b.leave_type_id
        WHERE b.year=? AND t.active=1 AND e.id IN (${ph}) ORDER BY e.emp_code,t.id`, year, ...emps.map((e) => e.id))
      .map((r) => [r.emp_code, r.name, r.type, r.unlimited ? '-' : r.entitled, r.unlimited ? '-' : r.carried, r.used, r.pending, r.unlimited ? '-' : r.entitled + r.carried - r.used - r.pending]);
    return {
      kind: 'leave', title: `Leave Balance Statement – ${year}`, subtitle: deptName(dept) || 'All departments',
      columns: [{ header: 'Emp ID', width: 9 }, { header: 'Name', width: 20 }, { header: 'Leave type', width: 16 }, { header: 'Entitlement', width: 9, align: 'right' }, { header: 'Carried', width: 8, align: 'right' }, { header: 'Used', width: 7, align: 'right' }, { header: 'Pending', width: 8, align: 'right' }, { header: 'Remaining', width: 9, align: 'right' }],
      rows, file: `leave-balances-${year}`,
    };
  },

  leaveregister(q, user) {
    const year = /^\d{4}$/.test(q.year || '') ? Number(q.year) : T.thisYear();
    const dept = Number(q.dept) || 0;
    const ids = employeesFor(user, dept).map((e) => e.id);
    const ph = ids.map(() => '?').join(',') || 'NULL';
    const rows = all(
      `SELECT l.*,e.emp_code,e.name,t.name type FROM leave_applications l JOIN employees e ON e.id=l.employee_id JOIN leave_types t ON t.id=l.leave_type_id
        WHERE l.from_date LIKE ? AND l.employee_id IN (${ph}) ORDER BY l.from_date, e.emp_code`, `${year}%`, ...ids)
      .map((l) => [l.emp_code, l.name, l.type, T.fmtDate(l.from_date), T.fmtDate(l.to_date), l.days, l.status.replace('_', ' '), T.fmtDate(l.created_at.slice(0, 10))]);
    return {
      kind: 'leave', title: `Leave Applications – ${year}`, subtitle: deptName(dept) || 'All departments',
      columns: [{ header: 'Emp ID', width: 9 }, { header: 'Name', width: 20 }, { header: 'Leave type', width: 14 }, { header: 'From', width: 10 }, { header: 'To', width: 10 }, { header: 'Days', width: 6, align: 'right' }, { header: 'Status', width: 12 }, { header: 'Applied on', width: 10 }],
      rows, file: `leave-applications-${year}`,
    };
  },
};

const LABELS = {
  register: 'Monthly attendance register', daily: 'Daily attendance', exceptions: 'Late / early / missing punch',
  yearly: 'Yearly attendance statement', leavebalance: 'Leave balance statement', leaveregister: 'Leave applications register',
};

router.get('/reports', (req, res) => {
  res.render('reports/index', { title: 'Reports', LABELS, isStaff: req.user.role === 'staff', canExportAtt: hasPerm(req.user.role, 'export_attendance'), canExportLeave: hasPerm(req.user.role, 'export_leave'), canView: req.user.role === 'staff' || hasPerm(req.user.role, 'view_reports'), ...lists(), month: T.thisMonth(), date: T.today(), year: T.thisYear() });
});

router.get('/reports/:name', async (req, res, next) => {
  const build = BUILDERS[req.params.name];
  if (!build) return next();
  const fmt = ['xlsx', 'pdf'].includes(req.query.format) ? req.query.format : 'html';
  const forbid = (m) => res.status(403).render('error', { title: 'Not allowed', message: m });
  if (req.user.role !== 'staff' && !hasPerm(req.user.role, 'view_reports')) return forbid('Reports are not enabled for your role. Ask Administration.');
  const rep = build(req.query, req.user);
  if (fmt !== 'html' && !hasPerm(req.user.role, rep.kind === 'leave' ? 'export_leave' : 'export_attendance')) return forbid('Exporting is not enabled for your role. Ask Administration.');
  if (fmt === 'xlsx') return kit.sendExcel(res, rep, rep.file, res.locals.org.org_name);
  if (fmt === 'pdf') return kit.sendPdf(res, rep, rep.file, res.locals.org.org_name);
  const qs = new URLSearchParams(req.query).toString();
  res.render('reports/view', { title: rep.title, rep, name: req.params.name, qs, canExport: hasPerm(req.user.role, rep.kind === 'leave' ? 'export_leave' : 'export_attendance') });
});

module.exports = router;
