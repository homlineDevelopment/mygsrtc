// Multiple check-in / check-out pairs per day. Each pair is an "interval" in attendance_punches.
// The attendance row is a summary: first check-in, last check-out and total worked minutes.
const { get, all, run, tx, setting } = require('./db');
const T = require('./time');
const status = require('./attendanceStatus');

const secs = (t) => { const [h, m, s] = String(t).split(':').map(Number); return h * 3600 + (m || 0) * 60 + (s || 0); };
const gapMinutes = () => Number(setting('min_checkout_minutes')) || 5;

function intervals(attId) {
  return all('SELECT * FROM attendance_punches WHERE attendance_id=? ORDER BY id', attId);
}

// Re-derive the summary columns from the intervals.
function recompute(attId) {
  const rows = intervals(attId);
  const firstIn = rows.find((r) => r.in_time);
  const last = rows[rows.length - 1];
  let total = 0;
  for (const r of rows) if (r.in_time && r.out_time && secs(r.out_time) > secs(r.in_time)) total += secs(r.out_time) - secs(r.in_time);
  const checkOut = last && last.out_time ? last.out_time : null;
  const early = checkOut ? status.flagsFor(null, checkOut).early : 0;
  run('UPDATE attendance SET check_in=?,check_out=?,total_minutes=?,early=?,updated_at=? WHERE id=?',
    firstIn ? firstIn.in_time : null, checkOut, Math.round(total / 60), early, T.stamp(), attId);
  return get('SELECT * FROM attendance WHERE id=?', attId);
}

// Replace all intervals of a day with one (used by manual entries and approved corrections).
function setSingle(attId, employeeId, date, inTime, outTime) {
  run('DELETE FROM attendance_punches WHERE attendance_id=?', attId);
  run('INSERT INTO attendance_punches(attendance_id,employee_id,date,in_time,out_time) VALUES(?,?,?,?,?)', attId, employeeId, date, inTime || null, outTime || null);
  return recompute(attId);
}

// A scan by an employee. mode = 'in' | 'out' | 'both' (the session type shown on the office screen).
function scan(employeeId, mode, ip, geo = null) {
  const dist = geo && geo.dist !== undefined ? geo.dist : null;
  const lat = geo && Number.isFinite(geo.lat) ? geo.lat : null;
  const lng = geo && Number.isFinite(geo.lng) ? geo.lng : null;
  const today = T.today(), now = T.nowTime();
  let a = get('SELECT * FROM attendance WHERE employee_id=? AND date=?', employeeId, today);
  const rows = a ? intervals(a.id) : [];
  const open = rows.length && !rows[rows.length - 1].out_time ? rows[rows.length - 1] : null;
  const last = rows[rows.length - 1] || null;
  const lastPunch = open ? open.in_time : last ? last.out_time : null;
  const sinceLast = lastPunch ? (secs(now) - secs(lastPunch)) / 60 : Infinity;
  const wait = Math.ceil(gapMinutes() - sinceLast);

  let action = mode === 'both' ? (open ? 'out' : 'in') : mode;
  if (action === 'in' && open) return { ok: false, title: 'Already checked in', message: `You are already checked in (since ${T.fmtTime(open.in_time)}). Use a check-out scan when you leave.` };
  if (action === 'out' && !open && rows.length) return { ok: false, title: 'Already checked out', message: `You already checked out today at ${T.fmtTime(last.out_time)}.` };
  if (lastPunch && wait > 0) {
    return { ok: false, title: 'Too soon', message: open
      ? `You checked in at ${T.fmtTime(open.in_time)}. You can check out in ${wait} minute(s).`
      : `You checked out at ${T.fmtTime(last.out_time)}. You can check in again in ${wait} minute(s).` };
  }

  const out = tx(() => {
    if (action === 'in') {
      const first = !rows.length;
      if (!a) {
        const f = status.flagsFor(now, null);
        const r = run(`INSERT INTO attendance(employee_id,date,status,late,source,in_ip,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
          employeeId, today, 'Present', f.late, 'qr', ip, T.stamp(), T.stamp());
        a = { id: Number(r.lastInsertRowid), late: f.late };
      } else if (first) { // row existed without intervals (e.g. older data): late flag from this first check-in
        run('UPDATE attendance SET late=?,source=?,in_ip=? WHERE id=?', status.flagsFor(now, null).late, 'qr', ip, a.id);
        a.late = status.flagsFor(now, null).late;
      }
      run('INSERT INTO attendance_punches(attendance_id,employee_id,date,in_time,in_ip,in_dist,in_lat,in_lng) VALUES(?,?,?,?,?,?,?,?)', a.id, employeeId, today, now, ip, dist, lat, lng);
      return { id: a.id, kind: 'in', first, late: first ? !!a.late : false };
    }
    if (!a) { // check-out with no check-in at all today: keep the record, flag it for review
      const r = run(`INSERT INTO attendance(employee_id,date,status,source,remarks,out_ip,created_at,updated_at) VALUES(?,?,?,?,?,?,?,?)`,
        employeeId, today, 'Present', 'qr', 'Check-in missing', ip, T.stamp(), T.stamp());
      a = { id: Number(r.lastInsertRowid) };
      run('INSERT INTO attendance_punches(attendance_id,employee_id,date,out_time,out_ip,out_dist,out_lat,out_lng) VALUES(?,?,?,?,?,?,?,?)', a.id, employeeId, today, now, ip, dist, lat, lng);
      return { id: a.id, kind: 'out', missingIn: true };
    }
    run('UPDATE attendance_punches SET out_time=?,out_ip=?,out_dist=?,out_lat=?,out_lng=? WHERE id=?', now, ip, dist, lat, lng, open.id);
    return { id: a.id, kind: 'out' };
  });
  const row = recompute(out.id);
  return { ok: true, ...out, now, row, total: row.total_minutes };
}

// Attach interval lists to attendance rows: Map<attendance_id, intervals[]>
function byAttendance(ids) {
  const m = new Map();
  if (!ids.length) return m;
  for (const r of all(`SELECT * FROM attendance_punches WHERE attendance_id IN (${ids.map(() => '?').join(',')}) ORDER BY id`, ...ids)) {
    if (!m.has(r.attendance_id)) m.set(r.attendance_id, []);
    m.get(r.attendance_id).push(r);
  }
  return m;
}

module.exports = { scan, recompute, setSingle, intervals, byAttendance, secs };
