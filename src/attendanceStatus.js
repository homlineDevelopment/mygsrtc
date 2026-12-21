const { all, setting } = require('./db');
const T = require('./time');
const { workingDaySet, holidaySet } = require('./leaveCalc');
const punchLib = () => require('./punches');

// Status codes used in the monthly register
const CODES = {
  P: 'Present', LT: 'Late Arrival', HD: 'Half Day', A: 'Absent', L: 'On Leave', H: 'Holiday', W: 'Weekly Off', OD: 'Official Duty / WFH', '-': '',
};

function workedHours(a) {
  if (!a) return null;
  if (a.total_minutes > 0) return a.total_minutes / 60;
  if (!a.check_in || !a.check_out) return null;
  const m = T.mins(a.check_out) - T.mins(a.check_in);
  return m > 0 ? m / 60 : 0;
}

// Late / early flags computed from the configured office timings.
function flagsFor(checkIn, checkOut) {
  const start = T.mins(setting('office_start'));
  const end = T.mins(setting('office_end'));
  const grace = Number(setting('grace_minutes')) || 0;
  return {
    late: checkIn && T.mins(checkIn) > start + grace ? 1 : 0,
    early: checkOut && T.mins(checkOut) < end ? 1 : 0,
  };
}

// Resolves attendance for many employees over a date list.
// Returns Map<empId, Map<date, {code, att, leave}>>
function matrix(employeeIds, dates) {
  const out = new Map();
  if (!employeeIds.length || !dates.length) return out;
  const from = dates[0], to = dates[dates.length - 1];
  const ph = employeeIds.map(() => '?').join(',');
  const att = all(`SELECT * FROM attendance WHERE date BETWEEN ? AND ? AND employee_id IN (${ph})`, from, to, ...employeeIds);
  const leaves = all(
    `SELECT employee_id,from_date,to_date,half_day,days FROM leave_applications
      WHERE status='approved' AND from_date<=? AND to_date>=? AND employee_id IN (${ph})`, to, from, ...employeeIds);
  const wd = workingDaySet();
  const hol = holidaySet(from, to);
  const today = T.today();
  const halfHrs = Number(setting('half_day_hours')) || 4;

  const punchMap = punchLib().byAttendance(att.map((a) => a.id));
  const attBy = new Map();
  for (const a of att) attBy.set(`${a.employee_id}|${a.date}`, a);
  const leaveBy = new Map();
  for (const l of leaves) for (const d of T.range(l.from_date < from ? from : l.from_date, l.to_date > to ? to : l.to_date)) leaveBy.set(`${l.employee_id}|${d}`, l);

  for (const id of employeeIds) {
    const m = new Map();
    for (const d of dates) {
      const a = attBy.get(`${id}|${d}`);
      const l = leaveBy.get(`${id}|${d}`);
      let code;
      if (d > today) code = '-';
      else if (a) {
        const h = workedHours(a);
        if (a.status === 'Official Duty' || a.status === 'Work From Home') code = 'OD';
        else if (h !== null && h < halfHrs && (a.check_out || d < today)) code = 'HD';
        else if (a.status === 'Half Day') code = 'HD';
        else code = a.late ? 'LT' : 'P';
      } else if (l) code = l.half_day ? 'HD' : 'L';
      else if (hol.has(d)) code = 'H';
      else if (!wd.has(T.dow(d))) code = 'W';
      else code = 'A';
      m.set(d, { code, att: a || null, leave: l || null, punches: a ? punchMap.get(a.id) || [] : [] });
    }
    out.set(id, m);
  }
  return out;
}

function totals(map) {
  const t = { P: 0, LT: 0, HD: 0, A: 0, L: 0, H: 0, W: 0, OD: 0 };
  for (const v of map.values()) if (t[v.code] !== undefined) t[v.code]++;
  t.present = t.P + t.LT + t.OD + t.HD * 0.5;
  return t;
}

module.exports = { CODES, workedHours, flagsFor, matrix, totals };
