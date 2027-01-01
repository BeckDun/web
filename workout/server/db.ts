import { DatabaseSync } from "node:sqlite";
import { mkdirSync, chmodSync, existsSync } from "node:fs";
import { dirname } from "node:path";

export type DB = DatabaseSync;

const SCHEMA = `
CREATE TABLE IF NOT EXISTS users (
  id              INTEGER PRIMARY KEY,
  username        TEXT NOT NULL UNIQUE COLLATE NOCASE,
  display_name    TEXT NOT NULL,
  role            TEXT NOT NULL CHECK (role IN ('admin','member')),
  password_hash   TEXT NOT NULL,
  totp_secret     TEXT,
  totp_pending    TEXT,
  totp_last_step  INTEGER NOT NULL DEFAULT 0,
  disabled        INTEGER NOT NULL DEFAULT 0,
  color           TEXT NOT NULL DEFAULT '#e82127',
  created_at      INTEGER NOT NULL,
  password_changed_at INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
  id_hash     TEXT PRIMARY KEY,           -- sha256 of the cookie token; raw token is never stored
  user_id     INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  csrf_token  TEXT NOT NULL,
  created_at  INTEGER NOT NULL,
  last_seen   INTEGER NOT NULL,
  expires_at  INTEGER NOT NULL,
  ip          TEXT,
  user_agent  TEXT
);
CREATE INDEX IF NOT EXISTS sessions_user ON sessions(user_id);

CREATE TABLE IF NOT EXISTS login_throttle (
  key          TEXT PRIMARY KEY,          -- 'ip:<addr>' or 'user:<lowercased name>'
  failures     INTEGER NOT NULL,
  window_start INTEGER NOT NULL,
  locked_until INTEGER NOT NULL DEFAULT 0
);

CREATE TABLE IF NOT EXISTS audit_events (
  id         INTEGER PRIMARY KEY,
  at         INTEGER NOT NULL,
  user_id    INTEGER,
  username   TEXT,
  event      TEXT NOT NULL,
  ip         TEXT,
  detail     TEXT
);

CREATE TABLE IF NOT EXISTS workouts (
  id          INTEGER PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT NOT NULL DEFAULT '',
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  archived    INTEGER NOT NULL DEFAULT 0,
  created_at  INTEGER NOT NULL,
  updated_at  INTEGER NOT NULL
);

CREATE TABLE IF NOT EXISTS exercises (
  id              INTEGER PRIMARY KEY,
  workout_id      INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  position        INTEGER NOT NULL,
  name            TEXT NOT NULL,
  kind            TEXT NOT NULL CHECK (kind IN ('strength','cardio')),
  target_sets     INTEGER,
  target_reps     INTEGER,
  target_weight   REAL,
  target_minutes  REAL,
  target_distance REAL
);
CREATE INDEX IF NOT EXISTS exercises_workout ON exercises(workout_id);

CREATE TABLE IF NOT EXISTS scheduled (
  id          INTEGER PRIMARY KEY,
  workout_id  INTEGER NOT NULL REFERENCES workouts(id) ON DELETE CASCADE,
  date        TEXT NOT NULL,              -- YYYY-MM-DD
  created_by  INTEGER REFERENCES users(id) ON DELETE SET NULL,
  created_at  INTEGER NOT NULL
);
CREATE INDEX IF NOT EXISTS scheduled_date ON scheduled(date);

CREATE TABLE IF NOT EXISTS scheduled_assignees (
  scheduled_id INTEGER NOT NULL REFERENCES scheduled(id) ON DELETE CASCADE,
  user_id      INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  PRIMARY KEY (scheduled_id, user_id)
);

CREATE TABLE IF NOT EXISTS logs (
  id            INTEGER PRIMARY KEY,
  scheduled_id  INTEGER NOT NULL REFERENCES scheduled(id) ON DELETE CASCADE,
  user_id       INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
  completed     INTEGER NOT NULL DEFAULT 0,
  notes         TEXT NOT NULL DEFAULT '',
  updated_at    INTEGER NOT NULL,
  UNIQUE (scheduled_id, user_id)
);

CREATE TABLE IF NOT EXISTS log_entries (
  id          INTEGER PRIMARY KEY,
  log_id      INTEGER NOT NULL REFERENCES logs(id) ON DELETE CASCADE,
  exercise_id INTEGER NOT NULL REFERENCES exercises(id) ON DELETE CASCADE,
  set_number  INTEGER NOT NULL,
  weight      REAL,
  reps        INTEGER,
  minutes     REAL,
  distance    REAL
);
CREATE INDEX IF NOT EXISTS log_entries_log ON log_entries(log_id);
`;

export function openDb(path: string): DB {
  if (path !== ":memory:") {
    const dir = dirname(path);
    if (!existsSync(dir)) mkdirSync(dir, { recursive: true, mode: 0o700 });
  }
  const db = new DatabaseSync(path);
  db.exec("PRAGMA journal_mode = WAL; PRAGMA foreign_keys = ON; PRAGMA busy_timeout = 5000; PRAGMA secure_delete = ON;");
  db.exec(SCHEMA);
  migrate(db);
  if (path !== ":memory:") {
    // Only the service user may read the database (it holds password hashes).
    for (const f of [path, `${path}-wal`, `${path}-shm`]) {
      if (existsSync(f)) chmodSync(f, 0o600);
    }
  }
  return db;
}

/** Small, additive schema changes for databases created by earlier versions. */
function migrate(db: DB) {
  const cols = (db.prepare("PRAGMA table_info(scheduled)").all() as { name: string }[]).map((c) => c.name);
  if (!cols.includes("series_id")) db.exec("ALTER TABLE scheduled ADD COLUMN series_id INTEGER");
  db.exec("CREATE INDEX IF NOT EXISTS scheduled_series ON scheduled(series_id)");
}

export function tx<T>(db: DB, fn: () => T): T {
  db.exec("BEGIN IMMEDIATE");
  try {
    const out = fn();
    db.exec("COMMIT");
    return out;
  } catch (e) {
    db.exec("ROLLBACK");
    throw e;
  }
}

export const now = () => Date.now();
