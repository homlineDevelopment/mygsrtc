const { get, all, run, setting, ensureBalances } = require('./db');
const T = require('./time');

function workingDaySet() {
  return new Set(String(setting('working_days')).split(',').filter(Boolean).map(Number));
}
function holidaySet(from, to) {
  const s = new Set();
  for (const h of all("SELECT start_date,end_date FROM calendar_events WHERE type='holiday' AND start_date<=? AND COALESCE(end_date,start_date)>=?", to, from)) {
    for (const d of T.range(h.start_date, h.end_date || h.start_date)) s.add(d);
  }
  return s;
}
function isWorkingDay(date, wd = workingDaySet(), hol = holidaySet(date, date)) {
  return wd.has(T.dow(date)) && !hol.has(date);
}

// Counts leave days between from..to, skipping non-working days and holidays.
// halfDay: null | 'first' | 'second' (only valid when from === to).
function leaveDays(from, to, halfDay) {
  const wd = workingDaySet();
  const hol = holidaySet(from, to);
  let n = 0;
  for (const d of T.range(from, to)) if (isWorkingDay(d, wd, hol)) n++;
  if (halfDay && from === to && n === 1) return 0.5;
  return n;
}

function balanceRows(employeeId, year) {
  ensureBalances(employeeId, year);
  return all(
    `SELECT b.*, t.name, t.code, t.unlimited,
            (b.entitled + b.carried - b.used - b.pending) remaining
       FROM leave_balances b JOIN leave_types t ON t.id=b.leave_type_id
      WHERE b.employee_id=? AND b.year=? AND t.active=1 ORDER BY t.id`, employeeId, year);
}

// Move days between "pending" and "used" for the application's year.
// A leave that spans two years is booked against the year it starts in.
function adjust(app, { pending = 0, used = 0 }) {
  const year = Number(app.from_date.slice(0, 4));
  ensureBalances(app.employee_id, year);
  run('UPDATE leave_balances SET pending=MAX(0,pending+?), used=MAX(0,used+?) WHERE employee_id=? AND leave_type_id=? AND year=?',
    pending, used, app.employee_id, app.leave_type_id, year);
}

function availableFor(employeeId, leaveTypeId, year) {
  ensureBalances(employeeId, year);
  const t = get('SELECT unlimited FROM leave_types WHERE id=?', leaveTypeId);
  if (t && t.unlimited) return Infinity;
  const b = get('SELECT entitled,carried,used,pending FROM leave_balances WHERE employee_id=? AND leave_type_id=? AND year=?', employeeId, leaveTypeId, year);
  return b ? b.entitled + b.carried - b.used - b.pending : 0;
}

module.exports = { workingDaySet, holidaySet, isWorkingDay, leaveDays, balanceRows, adjust, availableFor };
