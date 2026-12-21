const bcrypt = require('bcryptjs');
const T = require('./time');
const { createDriver } = require('./driver');

const drv = createDriver();
const { get, all, run, tx } = drv;
const IS_PG = drv.dialect === 'pg';

// One-time upgrades for local SQLite databases created by older versions of the app.
if (drv.dialect === 'sqlite') {
  const row = get("SELECT sql FROM sqlite_master WHERE name='attendance_sessions'");
  if (row && !/'both'/.test(row.sql)) { // allow session kind 'both'
    drv.exec('PRAGMA foreign_keys = OFF; BEGIN;');
    drv.exec(`CREATE TABLE attendance_sessions_new (
      id INTEGER PRIMARY KEY AUTOINCREMENT, date TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('in','out','both')), active INTEGER NOT NULL DEFAULT 1,
      started_by INTEGER, started_at TEXT, ended_at TEXT);
      INSERT INTO attendance_sessions_new SELECT id,date,kind,active,started_by,started_at,ended_at FROM attendance_sessions;
      DROP TABLE attendance_sessions; ALTER TABLE attendance_sessions_new RENAME TO attendance_sessions;
      COMMIT; PRAGMA foreign_keys = ON;`);
  }
  if (!all('PRAGMA table_info(attendance)').some((c) => c.name === 'total_minutes')) { // multiple punches per day
    drv.exec('ALTER TABLE attendance ADD COLUMN total_minutes INTEGER NOT NULL DEFAULT 0');
    drv.exec(`INSERT INTO attendance_punches(attendance_id,employee_id,date,in_time,out_time,in_ip,out_ip)
             SELECT id,employee_id,date,check_in,check_out,in_ip,out_ip FROM attendance
              WHERE id NOT IN (SELECT attendance_id FROM attendance_punches)`);
    drv.exec(`UPDATE attendance SET total_minutes = CAST((strftime('%s','2000-01-01 '||check_out) - strftime('%s','2000-01-01 '||check_in))/60 AS INTEGER)
              WHERE check_in IS NOT NULL AND check_out IS NOT NULL AND check_out > check_in`);
  }
}

const DEFAULT_SETTINGS = {
  org_name: 'My GSRTC',
  tagline: 'Staff Management & HRMS Portal',
  office_start: '10:00',
  office_end: '18:00',
  grace_minutes: '15',
  half_day_hours: '4',
  working_days: '1,2,3,4,5,6', // Mon-Sat; 0 = Sunday
  qr_refresh_seconds: '45',
  allowed_ip_prefixes: '',
  approval_mode: 'two_level', // two_level | either
  sheets_webhook_url: '',
  sheets_secret: '',
  qr_ttl_grace_seconds: '20',
  min_checkout_minutes: '5', // minimum minutes between two scans by the same person
  location_check: '1', // staff must be near the admin's QR screen to mark attendance
  location_radius_m: '150',
  office_lat: '', // optional fixed office position; when set it replaces the QR screen's own (often inaccurate) location
  office_lng: '',
};
// Configurable permissions (report section 3)
const DEFAULT_PERMS = {
  director: { export_attendance: 1, export_leave: 1, view_reports: 1 },
  asst_director: { export_attendance: 0, export_leave: 0, view_reports: 1 },
  staff: { export_attendance: 1, export_leave: 1, view_reports: 0 }, // own records only
};

// ---- settings accessors
function setting(key) {
  const r = get('SELECT value FROM settings WHERE key=?', key);
  return r ? r.value : DEFAULT_SETTINGS[key];
}
function setSetting(key, value) {
  run('INSERT INTO settings(key,value) VALUES(?,?) ON CONFLICT(key) DO UPDATE SET value=excluded.value', key, String(value ?? ''));
}
function allSettings() {
  const o = { ...DEFAULT_SETTINGS };
  for (const r of all('SELECT key,value FROM settings')) o[r.key] = r.value;
  return o;
}
function hasPerm(role, perm) {
  if (role === 'admin') return true;
  const r = get('SELECT allowed FROM role_permissions WHERE role=? AND perm=?', role, perm);
  return !!(r && r.allowed);
}

// ---- employee id generator: GSRTC-0001
function nextEmpCode() {
  const r = get("SELECT emp_code FROM employees ORDER BY id DESC LIMIT 1");
  let n = 0;
  if (r) { const m = /(\d+)$/.exec(r.emp_code); if (m) n = parseInt(m[1], 10); }
  let code;
  do { n++; code = `GSRTC-${String(n).padStart(4, '0')}`; } while (get('SELECT 1 FROM employees WHERE emp_code=?', code));
  return code;
}

// ---- leave balance bootstrap for a year
function ensureBalances(employeeId, year) {
  const types = all('SELECT * FROM leave_types WHERE active=1');
  for (const t of types) {
    if (get('SELECT 1 FROM leave_balances WHERE employee_id=? AND leave_type_id=? AND year=?', employeeId, t.id, year)) continue;
    let carried = 0;
    if (t.carry_forward) {
      const prev = get('SELECT entitled,carried,used FROM leave_balances WHERE employee_id=? AND leave_type_id=? AND year=?', employeeId, t.id, year - 1);
      if (prev) carried = Math.max(0, Math.min(t.max_carry, prev.entitled + prev.carried - prev.used));
    }
    run('INSERT INTO leave_balances(employee_id,leave_type_id,year,entitled,carried) VALUES(?,?,?,?,?)', employeeId, t.id, year, t.annual_entitlement, carried);
  }
}

// ---- first-run admin
function createEmployeeWithUser({ name, email, mobile, role, password, designation, department, doj, mustChange = 1 }) {
  return tx(() => {
    const desId = designation ? (get('SELECT id FROM designations WHERE name=?', designation) || {}).id || null : null;
    const depId = department ? (get('SELECT id FROM departments WHERE name=?', department) || {}).id || null : null;
    const code = nextEmpCode();
    const now = T.stamp();
    const e = run(
      `INSERT INTO employees(emp_code,name,email,mobile,department_id,designation_id,doj,created_at,updated_at)
       VALUES(?,?,?,?,?,?,?,?,?)`,
      code, name, email || null, mobile || null, depId, desId, doj || T.today(), now, now
    );
    const empId = Number(e.lastInsertRowid);
    run('INSERT INTO users(employee_id,password_hash,role,must_change,created_at) VALUES(?,?,?,?,?)',
      empId, bcrypt.hashSync(password, 10), role, mustChange, now);
    ensureBalances(empId, T.thisYear());
    return empId;
  });
}

function seedBase() {
  for (const [k, v] of Object.entries(DEFAULT_SETTINGS)) {
    run('INSERT OR IGNORE INTO settings(key,value) VALUES(?,?)', k, v);
  }

  for (const [role, perms] of Object.entries(DEFAULT_PERMS)) {
    for (const [perm, allowed] of Object.entries(perms)) {
      run('INSERT OR IGNORE INTO role_permissions(role,perm,allowed) VALUES(?,?,?)', role, perm, allowed);
    }
  }

  if (!get('SELECT 1 FROM departments LIMIT 1')) {
    for (const d of ['Administration', 'Operations', 'Accounts', 'Technical', 'Human Resources']) {
      run('INSERT OR IGNORE INTO departments(name) VALUES(?)', d);
    }
  }
  if (!get('SELECT 1 FROM designations LIMIT 1')) {
    for (const d of ['Administrator', 'Director', 'Assistant Director', 'Manager', 'Accountant', 'Coordinator', 'Clerk', 'Staff']) {
      run('INSERT OR IGNORE INTO designations(name) VALUES(?)', d);
    }
  }
  if (!get('SELECT 1 FROM leave_types LIMIT 1')) {
    const lt = [
      ['Casual Leave', 'CL', 12, 1, 0, 0, 0],
      ['Sick Leave', 'SL', 12, 1, 0, 0, 0],
      ['Earned Leave', 'EL', 15, 1, 1, 30, 0],
      ['Leave Without Pay', 'LWP', 0, 1, 0, 0, 1],
    ];
    for (const x of lt) {
      run('INSERT OR IGNORE INTO leave_types(name,code,annual_entitlement,half_day_allowed,carry_forward,max_carry,unlimited) VALUES(?,?,?,?,?,?,?)', ...x);
    }
  }
}

// First start: defaults and the Administrator account. A lock keeps several cloud instances starting together from clashing.
function firstRun() {
  if (get("SELECT 1 FROM settings WHERE key='seeded_v1'")) return;
  seedBase();
  if (!get('SELECT 1 FROM users LIMIT 1')) {
    const email = process.env.ADMIN_EMAIL || 'admin@mygsrtc.local';
    const password = process.env.ADMIN_PASSWORD || 'Admin@12345';
    const id = createEmployeeWithUser({ name: 'System Administrator', email, role: 'admin', password, designation: 'Administrator', department: 'Administration' });
    run('UPDATE employees SET track_attendance=0 WHERE id=?', id);
    console.log(`[setup] Created administrator account: ${email}`);
  }
  run("INSERT OR IGNORE INTO settings(key,value) VALUES('seeded_v1','1')");
}

// Columns added after the first release. Safe to run on every start; skipped once recorded.
function ensureColumn(table, column, type) {
  if (drv.dialect === 'sqlite') {
    if (!all(`PRAGMA table_info(${table})`).some((c) => c.name === column)) drv.exec(`ALTER TABLE ${table} ADD COLUMN ${column} ${type}`);
  } else drv.exec(`ALTER TABLE ${table} ADD COLUMN IF NOT EXISTS ${column} ${type}`);
}
function migrate() {
  if (!get("SELECT 1 FROM settings WHERE key='schema_v2'")) {
    for (const c of ['office_lat', 'office_lng', 'office_acc']) ensureColumn('attendance_sessions', c, 'DOUBLE PRECISION');
    ensureColumn('attendance_sessions', 'office_at', 'TEXT');
    ensureColumn('attendance_punches', 'in_dist', 'INTEGER');
    ensureColumn('attendance_punches', 'out_dist', 'INTEGER');
    run("INSERT OR IGNORE INTO settings(key,value) VALUES('schema_v2','1')");
  }
  if (!get("SELECT 1 FROM settings WHERE key='schema_v3'")) { // where each person scanned from
    for (const c of ['in_lat', 'in_lng', 'out_lat', 'out_lng']) ensureColumn('attendance_punches', c, 'DOUBLE PRECISION');
    run("INSERT OR IGNORE INTO settings(key,value) VALUES('schema_v3','1')");
  }
}

// Fast path: nothing to do once seeded. Otherwise do it in one transaction holding a lock, so cold starts
// that happen at the same moment cannot clash.
if (!get("SELECT 1 FROM settings WHERE key='seeded_v1'") || !get("SELECT 1 FROM settings WHERE key='schema_v3'")) {
  tx(() => { drv.lockTx(); firstRun(); migrate(); });
}

module.exports = {
  drv, get, all, run, tx, IS_PG, setting, setSetting, allSettings, hasPerm,
  nextEmpCode, ensureBalances, createEmployeeWithUser,
};
