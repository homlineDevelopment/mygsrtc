// Where the office screen is and where each person scanned from today (for the Administrator's dashboard).
const { all, setting } = require('./db');
const qr = require('./qr');
const T = require('./time');

function positions() {
  const s = qr.activeSession();
  const hasOffice = s && s.office_lat !== null && s.office_lat !== undefined;
  const office = hasOffice ? { lat: s.office_lat, lng: s.office_lng, acc: s.office_acc, at: s.office_at } : null;

  // each person's most recent located scan today
  const rows = all(
    `SELECT p.*, e.name, e.emp_code FROM attendance_punches p JOIN employees e ON e.id=p.employee_id WHERE p.date=? ORDER BY p.id`, T.today());
  const latest = new Map();
  for (const p of rows) {
    const events = [];
    if (p.in_time && p.in_lat !== null && p.in_lat !== undefined) events.push({ time: p.in_time, kind: 'Check-in', lat: p.in_lat, lng: p.in_lng, dist: p.in_dist });
    if (p.out_time && p.out_lat !== null && p.out_lat !== undefined) events.push({ time: p.out_time, kind: 'Check-out', lat: p.out_lat, lng: p.out_lng, dist: p.out_dist });
    for (const ev of events) {
      const cur = latest.get(p.employee_id);
      if (!cur || ev.time >= cur.time) latest.set(p.employee_id, { ...ev, name: p.name, emp_code: p.emp_code });
    }
  }
  const people = [...latest.values()].sort((a, b) => b.time.localeCompare(a.time));

  // metres east / north of the office (or of the first person if no office position is known yet)
  const ref = office || (people[0] ? { lat: people[0].lat, lng: people[0].lng } : null);
  if (ref) {
    for (const p of people) {
      p.dx = (p.lng - ref.lng) * Math.cos((ref.lat * Math.PI) / 180) * 111320;
      p.dy = (p.lat - ref.lat) * 110540;
      p.off = Math.hypot(p.dx, p.dy);
    }
  }
  const radius = Number(setting('location_radius_m')) || 150;
  const reach = Math.max(radius * 1.4, ...people.map((p) => (p.off || 0) * 1.15));
  return { session: s, office, people, radius, reach, locationOn: qr.locationRequired() };
}

module.exports = { positions };
