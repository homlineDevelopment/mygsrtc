CREATE TABLE IF NOT EXISTS settings (
  key   TEXT PRIMARY KEY,
  value TEXT
);

CREATE TABLE IF NOT EXISTS departments (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS designations (
  id   INTEGER PRIMARY KEY AUTOINCREMENT,
  name TEXT NOT NULL UNIQUE COLLATE NOCASE
);

CREATE TABLE IF NOT EXISTS employees (
  id                   INTEGER PRIMARY KEY AUTOINCREMENT,
  emp_code             TEXT NOT NULL UNIQUE,
  name                 TEXT NOT NULL,
  photo                TEXT,
  mobile               TEXT UNIQUE,
  email                TEXT UNIQUE COLLATE NOCASE,
  department_id        INTEGER REFERENCES departments(id),
  designation_id       INTEGER REFERENCES designations(id),
  doj                  TEXT,
  dob                  TEXT,
  gender               TEXT,
  employment_type      TEXT DEFAULT 'Full-time',
  reporting_officer_id INTEGER REFERENCES employees(id),
  address              TEXT,
  emergency_contact    TEXT,
  track_attendance     INTEGER NOT NULL DEFAULT 1,
  created_at           TEXT,
  updated_at           TEXT
);

CREATE TABLE IF NOT EXISTS users (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER NOT NULL UNIQUE REFERENCES employees(id),
  password_hash TEXT NOT NULL,
  role          TEXT NOT NULL CHECK (role IN ('admin','director','asst_director','staff')),
  status        TEXT NOT NULL DEFAULT 'active' CHECK (status IN ('active','inactive','suspended')),
  must_change   INTEGER NOT NULL DEFAULT 1,
  last_login    TEXT,
  created_at    TEXT
);

CREATE TABLE IF NOT EXISTS role_permissions (
  role    TEXT NOT NULL,
  perm    TEXT NOT NULL,
  allowed INTEGER NOT NULL DEFAULT 0,
  PRIMARY KEY (role, perm)
);

CREATE TABLE IF NOT EXISTS employee_documents (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER NOT NULL REFERENCES employees(id),
  title         TEXT NOT NULL,
  file          TEXT NOT NULL,
  original_name TEXT,
  uploaded_by   INTEGER,
  created_at    TEXT
);

CREATE TABLE IF NOT EXISTS attendance_sessions (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  date       TEXT NOT NULL,
  kind       TEXT NOT NULL CHECK (kind IN ('in','out','both')),
  active     INTEGER NOT NULL DEFAULT 1,
  started_by INTEGER,
  started_at TEXT,
  ended_at   TEXT,
  office_lat DOUBLE PRECISION,
  office_lng DOUBLE PRECISION,
  office_acc DOUBLE PRECISION,
  office_at  TEXT
);

CREATE TABLE IF NOT EXISTS attendance_qr_tokens (
  token      TEXT PRIMARY KEY,
  session_id INTEGER NOT NULL REFERENCES attendance_sessions(id),
  issued_at  BIGINT NOT NULL,
  expires_at BIGINT NOT NULL
);
CREATE INDEX IF NOT EXISTS idx_tokens_session ON attendance_qr_tokens(session_id, issued_at);

CREATE TABLE IF NOT EXISTS attendance (
  id          INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id INTEGER NOT NULL REFERENCES employees(id),
  date        TEXT NOT NULL,
  check_in    TEXT,
  check_out   TEXT,
  status      TEXT NOT NULL DEFAULT 'Present',
  late        INTEGER NOT NULL DEFAULT 0,
  early       INTEGER NOT NULL DEFAULT 0,
  total_minutes INTEGER NOT NULL DEFAULT 0,
  source      TEXT NOT NULL DEFAULT 'qr',
  remarks     TEXT,
  in_ip       TEXT,
  out_ip      TEXT,
  created_at  TEXT,
  updated_at  TEXT,
  UNIQUE (employee_id, date)
);
CREATE INDEX IF NOT EXISTS idx_att_date ON attendance(date);

CREATE TABLE IF NOT EXISTS attendance_corrections (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id    INTEGER NOT NULL REFERENCES employees(id),
  date           TEXT NOT NULL,
  check_in       TEXT,
  check_out      TEXT,
  reason         TEXT NOT NULL,
  status         TEXT NOT NULL DEFAULT 'pending',
  reviewed_by    INTEGER,
  review_remarks TEXT,
  created_at     TEXT,
  reviewed_at    TEXT
);

CREATE TABLE IF NOT EXISTS leave_types (
  id                 INTEGER PRIMARY KEY AUTOINCREMENT,
  name               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  code               TEXT NOT NULL UNIQUE COLLATE NOCASE,
  annual_entitlement REAL NOT NULL DEFAULT 0,
  half_day_allowed   INTEGER NOT NULL DEFAULT 1,
  carry_forward      INTEGER NOT NULL DEFAULT 0,
  max_carry          REAL NOT NULL DEFAULT 0,
  unlimited          INTEGER NOT NULL DEFAULT 0,
  active             INTEGER NOT NULL DEFAULT 1
);

CREATE TABLE IF NOT EXISTS leave_balances (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id   INTEGER NOT NULL REFERENCES employees(id),
  leave_type_id INTEGER NOT NULL REFERENCES leave_types(id),
  year          INTEGER NOT NULL,
  entitled      REAL NOT NULL DEFAULT 0,
  carried       REAL NOT NULL DEFAULT 0,
  used          REAL NOT NULL DEFAULT 0,
  pending       REAL NOT NULL DEFAULT 0,
  UNIQUE (employee_id, leave_type_id, year)
);

CREATE TABLE IF NOT EXISTS leave_applications (
  id              INTEGER PRIMARY KEY AUTOINCREMENT,
  employee_id     INTEGER NOT NULL REFERENCES employees(id),
  leave_type_id   INTEGER NOT NULL REFERENCES leave_types(id),
  from_date       TEXT NOT NULL,
  to_date         TEXT NOT NULL,
  half_day        TEXT,
  days            REAL NOT NULL,
  reason          TEXT NOT NULL,
  attachment      TEXT,
  attachment_name TEXT,
  status          TEXT NOT NULL DEFAULT 'pending',
  stage           INTEGER NOT NULL DEFAULT 1,
  created_at      TEXT,
  updated_at      TEXT
);
CREATE INDEX IF NOT EXISTS idx_leave_emp ON leave_applications(employee_id, status);

CREATE TABLE IF NOT EXISTS leave_approvals (
  id             INTEGER PRIMARY KEY AUTOINCREMENT,
  application_id INTEGER NOT NULL REFERENCES leave_applications(id),
  user_id        INTEGER,
  level          INTEGER,
  action         TEXT NOT NULL,
  remarks        TEXT,
  created_at     TEXT
);

CREATE TABLE IF NOT EXISTS calendar_events (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  type          TEXT NOT NULL,
  start_date    TEXT NOT NULL,
  end_date      TEXT,
  start_time    TEXT,
  end_time      TEXT,
  description   TEXT,
  department_id INTEGER REFERENCES departments(id),
  created_by    INTEGER,
  created_at    TEXT
);

CREATE TABLE IF NOT EXISTS announcements (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  title         TEXT NOT NULL,
  body          TEXT NOT NULL,
  department_id INTEGER REFERENCES departments(id),
  created_by    INTEGER,
  created_at    TEXT
);

CREATE TABLE IF NOT EXISTS notifications (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER NOT NULL,
  title      TEXT NOT NULL,
  body       TEXT,
  link       TEXT,
  is_read    INTEGER NOT NULL DEFAULT 0,
  created_at TEXT
);
CREATE INDEX IF NOT EXISTS idx_notif_user ON notifications(user_id, is_read);

CREATE TABLE IF NOT EXISTS audit_logs (
  id         INTEGER PRIMARY KEY AUTOINCREMENT,
  user_id    INTEGER,
  action     TEXT NOT NULL,
  entity     TEXT,
  entity_id  INTEGER,
  details    TEXT,
  ip         TEXT,
  created_at TEXT
);

CREATE TABLE IF NOT EXISTS sessions (
  sid     TEXT PRIMARY KEY,
  sess    TEXT NOT NULL,
  expires BIGINT NOT NULL
);

CREATE TABLE IF NOT EXISTS sheet_sync_queue (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_id INTEGER NOT NULL,
  done          INTEGER NOT NULL DEFAULT 0,
  attempts      INTEGER NOT NULL DEFAULT 0,
  last_error    TEXT,
  created_at    TEXT,
  synced_at     TEXT
);

-- One row per check-in/check-out pair; a day can have several.
CREATE TABLE IF NOT EXISTS attendance_punches (
  id            INTEGER PRIMARY KEY AUTOINCREMENT,
  attendance_id INTEGER NOT NULL REFERENCES attendance(id),
  employee_id   INTEGER NOT NULL,
  date          TEXT NOT NULL,
  in_time       TEXT,
  out_time      TEXT,
  in_ip         TEXT,
  out_ip        TEXT,
  in_dist       INTEGER,
  out_dist      INTEGER,
  in_lat        DOUBLE PRECISION,
  in_lng        DOUBLE PRECISION,
  out_lat       DOUBLE PRECISION,
  out_lng       DOUBLE PRECISION
);
CREATE INDEX IF NOT EXISTS idx_punch_att ON attendance_punches(attendance_id);

-- Uploaded files (photos, documents, leave attachments) live in the database: Vercel has no persistent disk.
CREATE TABLE IF NOT EXISTS stored_files (
  name       TEXT PRIMARY KEY,
  mime       TEXT,
  size       INTEGER,
  data       BLOB NOT NULL,
  created_at TEXT
);
