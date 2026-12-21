// All dates are handled as 'YYYY-MM-DD' strings and times as 'HH:MM:SS' strings
// in the organisation's configured timezone.
const TZ = process.env.TZ_NAME || 'Asia/Kolkata';

const fmt = new Intl.DateTimeFormat('en-CA', {
  timeZone: TZ, year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function parts(d = new Date()) {
  const o = {};
  for (const p of fmt.formatToParts(d)) o[p.type] = p.value;
  return o;
}
const today = (d) => { const p = parts(d); return `${p.year}-${p.month}-${p.day}`; };
const nowTime = (d) => { const p = parts(d); return `${p.hour}:${p.minute}:${p.second}`; };
const stamp = (d) => `${today(d)} ${nowTime(d)}`;
const thisMonth = () => today().slice(0, 7);
const thisYear = () => Number(today().slice(0, 4));

const toUTC = (s) => new Date(s + 'T00:00:00Z');
const fromUTC = (d) => d.toISOString().slice(0, 10);
function addDays(s, n) { const d = toUTC(s); d.setUTCDate(d.getUTCDate() + n); return fromUTC(d); }
const dow = (s) => toUTC(s).getUTCDay(); // 0 = Sunday
function daysInMonth(ym) { const [y, m] = ym.split('-').map(Number); return new Date(Date.UTC(y, m, 0)).getUTCDate(); }
function monthDates(ym) {
  return Array.from({ length: daysInMonth(ym) }, (_, i) => `${ym}-${String(i + 1).padStart(2, '0')}`);
}
function range(a, b) { const r = []; for (let d = a; d <= b; d = addDays(d, 1)) r.push(d); return r; }
function addMonths(ym, n) {
  const [y, m] = ym.split('-').map(Number);
  const d = new Date(Date.UTC(y, m - 1 + n, 1));
  return d.toISOString().slice(0, 7);
}
function mins(t) { if (!t) return null; const [h, m] = String(t).split(':').map(Number); return h * 60 + (m || 0); }
function fmtDate(s) { if (!s) return ''; const [y, m, d] = String(s).slice(0, 10).split('-'); return `${d}-${m}-${y}`; }
function fmtTime(t) {
  if (!t) return '';
  const [h, m] = String(t).split(':').map(Number);
  return `${((h + 11) % 12) + 1}:${String(m).padStart(2, '0')} ${h >= 12 ? 'PM' : 'AM'}`;
}
function fmtStamp(s) { if (!s) return ''; const [d, t] = String(s).split(' '); return `${fmtDate(d)} ${fmtTime(t)}`; }
function fmtDur(m) { m = Math.round(Number(m) || 0); return m <= 0 ? '0h 00m' : `${Math.floor(m / 60)}h ${String(m % 60).padStart(2, '0')}m`; }
const MONTHS = ['January', 'February', 'March', 'April', 'May', 'June', 'July', 'August', 'September', 'October', 'November', 'December'];
function monthLabel(ym) { const [y, m] = ym.split('-').map(Number); return `${MONTHS[m - 1]} ${y}`; }
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const isDate = (s) => /^\d{4}-\d{2}-\d{2}$/.test(String(s || ''));
const isMonth = (s) => /^\d{4}-\d{2}$/.test(String(s || ''));
const isTime = (s) => /^\d{2}:\d{2}(:\d{2})?$/.test(String(s || ''));

module.exports = {
  TZ, today, nowTime, stamp, thisMonth, thisYear, addDays, dow, daysInMonth, monthDates, range,
  addMonths, mins, fmtDur, fmtDate, fmtTime, fmtStamp, monthLabel, MONTHS, DAY_NAMES, isDate, isMonth, isTime,
};
