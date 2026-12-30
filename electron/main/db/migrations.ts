import type Database from 'better-sqlite3-multiple-ciphers';

export interface Migration {
  version: number;
  name: string;
  up(db: Database.Database): void;
}

export const MIGRATIONS: Migration[] = [
  {
    version: 1,
    name: 'initial_schema',
    up(db) {
      db.exec(`
        CREATE TABLE IF NOT EXISTS schema_migrations (
          version INTEGER PRIMARY KEY,
          name TEXT NOT NULL,
          applied_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS admins (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          username TEXT NOT NULL UNIQUE COLLATE NOCASE,
          password_hash TEXT NOT NULL,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS employees (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_code TEXT NOT NULL UNIQUE,
          full_name TEXT NOT NULL,
          department TEXT NOT NULL,
          position TEXT NOT NULL,
          phone TEXT NOT NULL DEFAULT '',
          email TEXT NOT NULL DEFAULT '',
          employment_status TEXT NOT NULL DEFAULT 'ACTIVE' CHECK (employment_status IN ('ACTIVE','INACTIVE')),
          joined_at TEXT NOT NULL,
          photo_data_url TEXT,
          consent_granted_at TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS face_templates (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL,
          encrypted_embedding BLOB NOT NULL,
          model_version TEXT NOT NULL,
          sample_index INTEGER NOT NULL DEFAULT 0,
          is_active INTEGER NOT NULL DEFAULT 1,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS attendance (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL,
          work_date TEXT NOT NULL,
          check_in TEXT,
          check_out TEXT,
          status TEXT NOT NULL CHECK (status IN ('PRESENT','LATE','ABSENT','SICK','LEAVE','HOLIDAY','OFF_DAY')),
          late_minutes INTEGER NOT NULL DEFAULT 0,
          verification_method TEXT NOT NULL DEFAULT 'FACE' CHECK (verification_method IN ('FACE','MANUAL_CODE','ADMIN_CORRECTION')),
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          updated_at TEXT NOT NULL DEFAULT (datetime('now')),
          UNIQUE (employee_id, work_date),
          FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS work_schedules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          name TEXT NOT NULL UNIQUE,
          start_time TEXT NOT NULL,
          end_time TEXT NOT NULL,
          break_start TEXT,
          break_end TEXT,
          late_tolerance INTEGER NOT NULL DEFAULT 15,
          working_days TEXT NOT NULL DEFAULT '[1,2,3,4,5]',
          is_default INTEGER NOT NULL DEFAULT 0,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS employee_schedules (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL,
          schedule_id INTEGER NOT NULL,
          effective_from TEXT NOT NULL,
          effective_until TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
          FOREIGN KEY (schedule_id) REFERENCES work_schedules(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS holidays (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          holiday_date TEXT NOT NULL UNIQUE,
          name TEXT NOT NULL,
          description TEXT
        );

        CREATE TABLE IF NOT EXISTS leave_requests (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          employee_id INTEGER NOT NULL,
          leave_type TEXT NOT NULL CHECK (leave_type IN ('SICK','PERSONAL','OFFICIAL_DUTY','OTHER')),
          start_date TEXT NOT NULL,
          end_date TEXT NOT NULL,
          reason TEXT NOT NULL,
          approval_status TEXT NOT NULL DEFAULT 'PENDING' CHECK (approval_status IN ('PENDING','APPROVED','REJECTED')),
          approved_by INTEGER,
          admin_notes TEXT,
          attachment_name TEXT,
          attachment_path TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (employee_id) REFERENCES employees(id) ON DELETE CASCADE,
          FOREIGN KEY (approved_by) REFERENCES admins(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS app_settings (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          setting_key TEXT NOT NULL UNIQUE,
          setting_value TEXT NOT NULL,
          updated_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE TABLE IF NOT EXISTS audit_logs (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          admin_id INTEGER,
          action TEXT NOT NULL,
          entity_type TEXT NOT NULL,
          entity_id TEXT,
          old_value TEXT,
          new_value TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now')),
          FOREIGN KEY (admin_id) REFERENCES admins(id) ON DELETE SET NULL
        );

        CREATE TABLE IF NOT EXISTS backup_history (
          id INTEGER PRIMARY KEY AUTOINCREMENT,
          file_path TEXT NOT NULL,
          file_size_bytes INTEGER NOT NULL DEFAULT 0,
          sha256 TEXT,
          encrypted INTEGER NOT NULL DEFAULT 1,
          backup_status TEXT NOT NULL CHECK (backup_status IN ('SUCCESS','FAILED')),
          notes TEXT,
          created_at TEXT NOT NULL DEFAULT (datetime('now'))
        );

        CREATE INDEX IF NOT EXISTS idx_employees_dept ON employees(department);
        CREATE INDEX IF NOT EXISTS idx_employees_status ON employees(employment_status);
        CREATE INDEX IF NOT EXISTS idx_face_templates_emp ON face_templates(employee_id, is_active);
        CREATE INDEX IF NOT EXISTS idx_attendance_date ON attendance(work_date);
        CREATE INDEX IF NOT EXISTS idx_attendance_emp_date ON attendance(employee_id, work_date);
        CREATE INDEX IF NOT EXISTS idx_attendance_status ON attendance(status);
        CREATE INDEX IF NOT EXISTS idx_emp_schedules_emp ON employee_schedules(employee_id, effective_from);
        CREATE INDEX IF NOT EXISTS idx_leave_dates ON leave_requests(start_date, end_date, approval_status);
        CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
        CREATE INDEX IF NOT EXISTS idx_audit_entity ON audit_logs(entity_type, entity_id);
      `);

      // Seed default work schedule (08:00 - 17:00, 15 min tolerance, Mon-Fri)
      const countRow = db.prepare('SELECT COUNT(*) as c FROM work_schedules').get() as { c: number };
      if (countRow.c === 0) {
        db.prepare(
          `INSERT INTO work_schedules (name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, 1)`
        ).run('Jadwal Reguler (Default)', '08:00', '17:00', '12:00', '13:00', 15, JSON.stringify([1, 2, 3, 4, 5]));
      }
    },
  },
];

export function runMigrations(db: Database.Database): number {
  db.exec(`
    CREATE TABLE IF NOT EXISTS schema_migrations (
      version INTEGER PRIMARY KEY,
      name TEXT NOT NULL,
      applied_at TEXT NOT NULL DEFAULT (datetime('now'))
    );
  `);

  const applied = new Set<number>(
    (db.prepare('SELECT version FROM schema_migrations').all() as Array<{ version: number }>).map((r) => r.version)
  );

  let appliedCount = 0;
  for (const m of MIGRATIONS) {
    if (applied.has(m.version)) continue;
    const tx = db.transaction(() => {
      m.up(db);
      db.prepare('INSERT INTO schema_migrations (version, name) VALUES (?, ?)').run(m.version, m.name);
    });
    tx();
    appliedCount++;
  }
  return appliedCount;
}
