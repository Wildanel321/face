use crate::types::*;
use rusqlite::{params, Connection, OptionalExtension};
use std::fs;
use std::path::Path;

pub struct Database {
    pub conn: Connection,
    pub path: std::path::PathBuf,
}

impl Database {
    pub fn open(db_path: &Path) -> Result<Self, String> {
        if let Some(parent) = db_path.parent() {
            let _ = fs::create_dir_all(parent);
        }
        let conn = Connection::open(db_path).map_err(|e| e.to_string())?;
        // Tuned pragmas for low-spec 2 GB RAM Windows PCs
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;
             PRAGMA synchronous = NORMAL;
             PRAGMA cache_size = -4000;
             PRAGMA temp_store = FILE;",
        )
        .map_err(|e| e.to_string())?;

        let integrity: String = conn
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if integrity != "ok" {
            return Err(format!("Pemeriksaan integritas database gagal: {integrity}"));
        }

        let db = Self {
            conn,
            path: db_path.to_path_buf(),
        };
        db.migrate()?;
        Ok(db)
    }

    pub fn migrate(&self) -> Result<(), String> {
        self.conn
            .execute_batch(
                "CREATE TABLE IF NOT EXISTS schema_migrations (
                  version INTEGER PRIMARY KEY,
                  name TEXT NOT NULL,
                  applied_at TEXT NOT NULL DEFAULT (datetime('now'))
                );",
            )
            .map_err(|e| e.to_string())?;

        let applied: Option<i64> = self
            .conn
            .query_row(
                "SELECT version FROM schema_migrations WHERE version = 1",
                [],
                |r| r.get(0),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if applied.is_some() {
            return Ok(());
        }

        let tx = self.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        tx.execute_batch(
            "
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
            CREATE INDEX IF NOT EXISTS idx_leave_dates ON leave_requests(start_date, end_date, approval_status);
            CREATE INDEX IF NOT EXISTS idx_audit_created ON audit_logs(created_at DESC);
            ",
        )
        .map_err(|e| e.to_string())?;

        let count: i64 = tx
            .query_row("SELECT COUNT(*) FROM work_schedules", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if count == 0 {
            tx.execute(
                "INSERT INTO work_schedules (name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1)",
                params!["Jadwal Reguler (Default)", "08:00", "17:00", "12:00", "13:00", 15, "[1,2,3,4,5]"],
            )
            .map_err(|e| e.to_string())?;
        }

        tx.execute(
            "INSERT INTO schema_migrations (version, name) VALUES (1, 'initial_schema')",
            [],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn vacuum_into(&self, dest: &Path) -> Result<(), String> {
        if let Some(parent) = dest.parent() {
            let _ = fs::create_dir_all(parent);
        }
        if dest.exists() {
            let _ = fs::remove_file(dest);
        }
        let s = dest.to_string_lossy().to_string();
        self.conn
            .execute("VACUUM INTO ?1", params![s])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn verify_sqlite_file(file: &Path) -> Result<i64, String> {
        let c = Connection::open(file).map_err(|e| e.to_string())?;
        let check: String = c
            .query_row("PRAGMA quick_check", [], |r| r.get(0))
            .map_err(|e| e.to_string())?;
        if check != "ok" {
            return Err(format!("Integritas file backup tidak valid: {check}"));
        }
        let count: i64 = c
            .query_row(
                "SELECT COUNT(*) FROM sqlite_master WHERE type='table'",
                [],
                |r| r.get(0),
            )
            .map_err(|e| e.to_string())?;
        Ok(count)
    }

    // ==================== ADMINS ====================
    pub fn count_admins(&self) -> i64 {
        self.conn
            .query_row("SELECT COUNT(*) FROM admins", [], |r| r.get(0))
            .unwrap_or(0)
    }

    pub fn find_admin_by_username(&self, username: &str) -> Result<Option<(AdminInfo, String)>, String> {
        self.conn
            .query_row(
                "SELECT id, username, password_hash, created_at, updated_at FROM admins WHERE username = ?1",
                params![username.trim()],
                |r| {
                    Ok((
                        AdminInfo {
                            id: r.get(0)?,
                            username: r.get(1)?,
                            created_at: r.get(3)?,
                            updated_at: r.get(4)?,
                        },
                        r.get(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn find_admin_by_id(&self, id: i64) -> Result<Option<(AdminInfo, String)>, String> {
        self.conn
            .query_row(
                "SELECT id, username, password_hash, created_at, updated_at FROM admins WHERE id = ?1",
                params![id],
                |r| {
                    Ok((
                        AdminInfo {
                            id: r.get(0)?,
                            username: r.get(1)?,
                            created_at: r.get(3)?,
                            updated_at: r.get(4)?,
                        },
                        r.get(2)?,
                    ))
                },
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn create_admin(&self, username: &str, password_hash: &str) -> Result<AdminInfo, String> {
        self.conn
            .execute(
                "INSERT INTO admins (username, password_hash) VALUES (?1, ?2)",
                params![username.trim(), password_hash],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(self.find_admin_by_id(id)?.ok_or("Admin gagal dimuat")?.0)
    }

    pub fn update_admin_password(&self, id: i64, password_hash: &str) -> Result<(), String> {
        self.conn
            .execute(
                "UPDATE admins SET password_hash = ?1, updated_at = datetime('now') WHERE id = ?2",
                params![password_hash, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== AUDIT LOGS ====================
    pub fn log_audit(
        &self,
        admin_id: Option<i64>,
        action: &str,
        entity_type: &str,
        entity_id: Option<&str>,
        old_value: Option<String>,
        new_value: Option<String>,
    ) {
        let _ = self.conn.execute(
            "INSERT INTO audit_logs (admin_id, action, entity_type, entity_id, old_value, new_value)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6)",
            params![admin_id, action, entity_type, entity_id, old_value, new_value],
        );
    }

    pub fn list_audit_logs(&self, limit: i64) -> Result<Vec<AuditLogEntry>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT a.id, a.admin_id, ad.username, a.action, a.entity_type, a.entity_id, a.old_value, a.new_value, a.created_at
                 FROM audit_logs a LEFT JOIN admins ad ON ad.id = a.admin_id
                 ORDER BY a.id DESC LIMIT ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit.clamp(1, 500)], |r| {
                Ok(AuditLogEntry {
                    id: r.get(0)?,
                    admin_id: r.get(1)?,
                    admin_username: r.get(2)?,
                    action: r.get(3)?,
                    entity_type: r.get(4)?,
                    entity_id: r.get(5)?,
                    old_value: r.get(6)?,
                    new_value: r.get(7)?,
                    created_at: r.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for row in rows.flatten() {
            out.push(row);
        }
        Ok(out)
    }

    // ==================== SETTINGS ====================
    pub fn get_settings(&self, default_backup_dir: &str) -> AppSettings {
        let mut val = serde_json::to_value(AppSettings::default_with_backup(default_backup_dir.to_string()))
            .unwrap_or(serde_json::Value::Object(Default::default()));
        if let Ok(mut stmt) = self.conn.prepare("SELECT setting_key, setting_value FROM app_settings") {
            if let Ok(rows) = stmt.query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?))) {
                for row in rows.flatten() {
                    if let (Some(map), Ok(parsed)) = (val.as_object_mut(), serde_json::from_str(&row.1)) {
                        // Convert snake_case DB keys from earlier schema or camelCase keys
                        let camel = snake_to_camel(&row.0);
                        if map.contains_key(&row.0) {
                            map.insert(row.0, parsed);
                        } else if map.contains_key(&camel) {
                            map.insert(camel, parsed);
                        }
                    }
                }
            }
        }
        let mut s: AppSettings = serde_json::from_value(val)
            .unwrap_or_else(|_| AppSettings::default_with_backup(default_backup_dir.to_string()));
        if s.backup_dir.is_empty() {
            s.backup_dir = default_backup_dir.to_string();
        }
        s
    }

    pub fn update_settings(&self, patch: &serde_json::Value, default_backup_dir: &str) -> Result<AppSettings, String> {
        let map = patch
            .as_object()
            .ok_or_else(|| "Format pengaturan tidak valid.".to_string())?;
        let defaults = serde_json::to_value(AppSettings::default_with_backup(default_backup_dir.to_string()))
            .map_err(|e| e.to_string())?;
        let allowed = defaults.as_object().unwrap();

        let tx = self.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        for (k, v) in map {
            if allowed.contains_key(k) {
                let s = serde_json::to_string(v).map_err(|e| e.to_string())?;
                tx.execute(
                    "INSERT INTO app_settings (setting_key, setting_value, updated_at)
                     VALUES (?1, ?2, datetime('now'))
                     ON CONFLICT(setting_key) DO UPDATE SET setting_value = excluded.setting_value, updated_at = datetime('now')",
                    params![k, s],
                )
                .map_err(|e| e.to_string())?;
            }
        }
        tx.commit().map_err(|e| e.to_string())?;
        Ok(self.get_settings(default_backup_dir))
    }

    // ==================== EMPLOYEES ====================
    fn map_employee_row(r: &rusqlite::Row<'_>) -> rusqlite::Result<Employee> {
        let count: i64 = r.get(13)?;
        Ok(Employee {
            id: r.get(0)?,
            employee_code: r.get(1)?,
            full_name: r.get(2)?,
            department: r.get(3)?,
            position: r.get(4)?,
            phone: r.get(5)?,
            email: r.get(6)?,
            employment_status: r.get(7)?,
            joined_at: r.get(8)?,
            photo_data_url: r.get(9)?,
            consent_granted_at: r.get(10)?,
            created_at: r.get(11)?,
            updated_at: r.get(12)?,
            face_template_count: count,
            has_face_template: count > 0,
            face_model_version: r.get(14)?,
        })
    }

    pub fn list_employees(&self, filter: Option<&EmployeeFilter>) -> Result<Vec<Employee>, String> {
        let mut where_parts: Vec<String> = Vec::new();
        let mut bind: Vec<String> = Vec::new();
        if let Some(f) = filter {
            if let Some(s) = &f.search {
                if !s.trim().is_empty() {
                    let q = format!("%{}%", s.trim());
                    let idx = bind.len() + 1;
                    where_parts.push(format!(
                        "(e.full_name LIKE ?{idx} OR e.employee_code LIKE ?{idx} OR e.position LIKE ?{idx} OR e.email LIKE ?{idx})"
                    ));
                    bind.push(q);
                }
            }
            if let Some(d) = &f.department {
                if !d.trim().is_empty() {
                    bind.push(d.trim().to_string());
                    where_parts.push(format!("e.department = ?{}", bind.len()));
                }
            }
            if let Some(st) = &f.status {
                if st == "ACTIVE" || st == "INACTIVE" {
                    bind.push(st.clone());
                    where_parts.push(format!("e.employment_status = ?{}", bind.len()));
                }
            }
        }
        let sort_col = match filter.and_then(|f| f.sort_by.as_deref()) {
            Some("employee_code") => "employee_code",
            Some("department") => "department",
            Some("joined_at") => "joined_at",
            Some("created_at") => "created_at",
            _ => "full_name",
        };
        let sort_dir = match filter.and_then(|f| f.sort_dir.as_deref()) {
            Some("DESC") => "DESC",
            _ => "ASC",
        };
        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };
        let sql = format!(
            "SELECT e.id, e.employee_code, e.full_name, e.department, e.position, e.phone, e.email,
                    e.employment_status, e.joined_at, e.photo_data_url, e.consent_granted_at, e.created_at, e.updated_at,
                    (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1),
                    (SELECT ft.model_version FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1 ORDER BY ft.id DESC LIMIT 1)
             FROM employees e {where_sql} ORDER BY e.{sort_col} {sort_dir}"
        );
        let mut stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let params_refs: Vec<&dyn rusqlite::ToSql> = bind.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
        let rows = stmt
            .query_map(params_refs.as_slice(), Self::map_employee_row)
            .map_err(|e| e.to_string())?;
        let mut out = Vec::new();
        for r in rows.flatten() {
            out.push(r);
        }
        Ok(out)
    }

    pub fn list_departments(&self) -> Result<Vec<String>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT DISTINCT department FROM employees ORDER BY department ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| r.get::<_, String>(0))
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn get_employee_by_id(&self, id: i64) -> Result<Option<Employee>, String> {
        self.conn
            .query_row(
                "SELECT e.id, e.employee_code, e.full_name, e.department, e.position, e.phone, e.email,
                        e.employment_status, e.joined_at, e.photo_data_url, e.consent_granted_at, e.created_at, e.updated_at,
                        (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1),
                        (SELECT ft.model_version FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1 ORDER BY ft.id DESC LIMIT 1)
                 FROM employees e WHERE e.id = ?1",
                params![id],
                Self::map_employee_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn get_employee_by_code(&self, code: &str) -> Result<Option<Employee>, String> {
        self.conn
            .query_row(
                "SELECT e.id, e.employee_code, e.full_name, e.department, e.position, e.phone, e.email,
                        e.employment_status, e.joined_at, e.photo_data_url, e.consent_granted_at, e.created_at, e.updated_at,
                        (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1),
                        (SELECT ft.model_version FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1 ORDER BY ft.id DESC LIMIT 1)
                 FROM employees e WHERE UPPER(e.employee_code) = UPPER(?1)",
                params![code.trim()],
                Self::map_employee_row,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn create_employee(&self, input: &EmployeeInput) -> Result<Employee, String> {
        let code = input.employee_code.trim().to_uppercase();
        if code.len() < 2 || code.len() > 32 || !code.chars().all(|c| c.is_ascii_alphanumeric() || "._-".contains(c)) {
            return Err("Kode karyawan tidak valid (2-32 karakter alfanumerik, titik, garis bawah, atau hubung).".to_string());
        }
        if self.get_employee_by_code(&code)?.is_some() {
            return Err(format!("Kode karyawan \"{code}\" sudah digunakan."));
        }
        let status = input.employment_status.as_deref().unwrap_or("ACTIVE");
        if status != "ACTIVE" && status != "INACTIVE" {
            return Err("Status karyawan tidak valid.".to_string());
        }
        self.conn
            .execute(
                "INSERT INTO employees (employee_code, full_name, department, position, phone, email, employment_status, joined_at, photo_data_url)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9)",
                params![
                    code,
                    input.full_name.trim(),
                    input.department.trim(),
                    input.position.trim(),
                    input.phone.as_deref().unwrap_or("").trim(),
                    input.email.as_deref().unwrap_or("").trim(),
                    status,
                    input.joined_at,
                    input.photo_data_url,
                ],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(self.get_employee_by_id(id)?.ok_or("Karyawan gagal dimuat")?)
    }

    pub fn update_employee(&self, id: i64, patch: &serde_json::Value) -> Result<Employee, String> {
        let cur = self.get_employee_by_id(id)?.ok_or("Karyawan tidak ditemukan.")?;
        let m = patch.as_object().ok_or("Input tidak valid.")?;
        let code = m.get("employeeCode").and_then(|v| v.as_str()).map(|s| s.trim().to_uppercase()).unwrap_or(cur.employee_code.clone());
        if code != cur.employee_code && self.get_employee_by_code(&code)?.is_some() {
            return Err(format!("Kode karyawan \"{code}\" sudah digunakan."));
        }
        let full_name = m.get("fullName").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).unwrap_or(cur.full_name);
        let department = m.get("department").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).unwrap_or(cur.department);
        let position = m.get("position").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).unwrap_or(cur.position);
        let phone = m.get("phone").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).unwrap_or(cur.phone);
        let email = m.get("email").and_then(|v| v.as_str()).map(|s| s.trim().to_string()).unwrap_or(cur.email);
        let status = m.get("employmentStatus").and_then(|v| v.as_str()).unwrap_or(&cur.employment_status).to_string();
        let joined_at = m.get("joinedAt").and_then(|v| v.as_str()).unwrap_or(&cur.joined_at).to_string();
        let photo = if m.contains_key("photoDataUrl") {
            m.get("photoDataUrl").and_then(|v| v.as_str()).map(|s| s.to_string())
        } else {
            cur.photo_data_url
        };
        self.conn
            .execute(
                "UPDATE employees SET employee_code=?1, full_name=?2, department=?3, position=?4, phone=?5, email=?6, employment_status=?7, joined_at=?8, photo_data_url=?9, updated_at=datetime('now') WHERE id=?10",
                params![code, full_name, department, position, phone, email, status, joined_at, photo, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(self.get_employee_by_id(id)?.ok_or("Karyawan gagal dimuat")?)
    }

    pub fn delete_employee(&self, id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM employees WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== FACE TEMPLATES ====================
    pub fn replace_face_templates(&self, employee_id: i64, blobs: &[Vec<u8>], model_version: &str) -> Result<(), String> {
        let tx = self.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        tx.execute("DELETE FROM face_templates WHERE employee_id = ?1", params![employee_id])
            .map_err(|e| e.to_string())?;
        for (idx, blob) in blobs.iter().enumerate() {
            tx.execute(
                "INSERT INTO face_templates (employee_id, encrypted_embedding, model_version, sample_index, is_active) VALUES (?1, ?2, ?3, ?4, 1)",
                params![employee_id, blob, model_version, idx as i64],
            )
            .map_err(|e| e.to_string())?;
        }
        tx.execute(
            "UPDATE employees SET consent_granted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?1",
            params![employee_id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn revoke_face_templates(&self, employee_id: i64) -> Result<usize, String> {
        let tx = self.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        let deleted = tx
            .execute("DELETE FROM face_templates WHERE employee_id = ?1", params![employee_id])
            .map_err(|e| e.to_string())?;
        tx.execute(
            "UPDATE employees SET consent_granted_at = NULL, updated_at = datetime('now') WHERE id = ?1",
            params![employee_id],
        )
        .map_err(|e| e.to_string())?;
        tx.commit().map_err(|e| e.to_string())?;
        Ok(deleted)
    }

    pub fn list_active_face_template_blobs(&self) -> Result<Vec<(i64, String, String, String, String, Vec<u8>)>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT ft.employee_id, e.employee_code, e.full_name, e.department, e.position, ft.encrypted_embedding
                 FROM face_templates ft JOIN employees e ON e.id = ft.employee_id
                 WHERE ft.is_active = 1 AND e.employment_status = 'ACTIVE'
                 ORDER BY ft.employee_id, ft.sample_index",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                ))
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn count_active_face_templates(&self) -> i64 {
        self.conn
            .query_row("SELECT COUNT(*) FROM face_templates WHERE is_active = 1", [], |r| r.get(0))
            .unwrap_or(0)
    }

    pub fn delete_expired_face_templates(&self, retention_days: i64) -> Result<usize, String> {
        let mod_str = format!("-{} days", retention_days.max(1));
        self.conn
            .execute(
                "DELETE FROM face_templates WHERE datetime(updated_at) < datetime('now', ?1)",
                params![mod_str],
            )
            .map_err(|e| e.to_string())
    }

    // ==================== SCHEDULES & HOLIDAYS ====================
    fn map_schedule(r: &rusqlite::Row<'_>) -> rusqlite::Result<WorkSchedule> {
        let days_json: String = r.get(7)?;
        let working_days: Vec<i64> = serde_json::from_str(&days_json).unwrap_or_else(|_| vec![1, 2, 3, 4, 5]);
        let is_def: i64 = r.get(8)?;
        Ok(WorkSchedule {
            id: r.get(0)?,
            name: r.get(1)?,
            start_time: r.get(2)?,
            end_time: r.get(3)?,
            break_start: r.get(4)?,
            break_end: r.get(5)?,
            late_tolerance: r.get(6)?,
            working_days,
            is_default: is_def != 0,
            created_at: r.get(9)?,
        })
    }

    pub fn list_schedules(&self) -> Result<Vec<WorkSchedule>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default, created_at FROM work_schedules ORDER BY is_default DESC, name ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt.query_map([], Self::map_schedule).map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn get_default_schedule(&self) -> Result<WorkSchedule, String> {
        self.conn
            .query_row(
                "SELECT id, name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default, created_at FROM work_schedules ORDER BY is_default DESC, id ASC LIMIT 1",
                [],
                Self::map_schedule,
            )
            .map_err(|e| e.to_string())
    }

    pub fn get_schedule_for_employee(&self, employee_id: i64, work_date: &str) -> Result<WorkSchedule, String> {
        let found = self
            .conn
            .query_row(
                "SELECT ws.id, ws.name, ws.start_time, ws.end_time, ws.break_start, ws.break_end, ws.late_tolerance, ws.working_days, ws.is_default, ws.created_at
                 FROM employee_schedules es JOIN work_schedules ws ON ws.id = es.schedule_id
                 WHERE es.employee_id = ?1 AND es.effective_from <= ?2 AND (es.effective_until IS NULL OR es.effective_until >= ?2)
                 ORDER BY es.effective_from DESC, es.id DESC LIMIT 1",
                params![employee_id, work_date],
                Self::map_schedule,
            )
            .optional()
            .map_err(|e| e.to_string())?;
        match found {
            Some(s) => Ok(s),
            None => self.get_default_schedule(),
        }
    }

    pub fn create_schedule(
        &self,
        name: &str,
        start_time: &str,
        end_time: &str,
        break_start: Option<&str>,
        break_end: Option<&str>,
        late_tolerance: i64,
        working_days: &[i64],
        is_default: bool,
    ) -> Result<WorkSchedule, String> {
        let tx = self.conn.unchecked_transaction().map_err(|e| e.to_string())?;
        if is_default {
            tx.execute("UPDATE work_schedules SET is_default = 0", []).map_err(|e| e.to_string())?;
        }
        let days_json = serde_json::to_string(working_days).map_err(|e| e.to_string())?;
        tx.execute(
            "INSERT INTO work_schedules (name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![name.trim(), start_time, end_time, break_start, break_end, late_tolerance, days_json, if is_default { 1 } else { 0 }],
        )
        .map_err(|e| e.to_string())?;
        let id = tx.last_insert_rowid();
        tx.commit().map_err(|e| e.to_string())?;
        self.conn
            .query_row(
                "SELECT id, name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default, created_at FROM work_schedules WHERE id = ?1",
                params![id],
                Self::map_schedule,
            )
            .map_err(|e| e.to_string())
    }

    pub fn delete_schedule(&self, id: i64) -> Result<(), String> {
        let is_def: Option<i64> = self
            .conn
            .query_row("SELECT is_default FROM work_schedules WHERE id = ?1", params![id], |r| r.get(0))
            .optional()
            .map_err(|e| e.to_string())?;
        if is_def == Some(1) {
            return Err("Jadwal kerja default tidak dapat dihapus.".to_string());
        }
        self.conn
            .execute("DELETE FROM work_schedules WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_schedule_assignments(&self) -> Result<Vec<EmployeeScheduleAssignment>, String> {
        let mut stmt = self
            .conn
            .prepare(
                "SELECT es.id, es.employee_id, e.employee_code, e.full_name, e.department, es.schedule_id, ws.name, es.effective_from, es.effective_until
                 FROM employee_schedules es JOIN employees e ON e.id = es.employee_id JOIN work_schedules ws ON ws.id = es.schedule_id
                 ORDER BY es.effective_from DESC, e.full_name ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(EmployeeScheduleAssignment {
                    id: r.get(0)?,
                    employee_id: r.get(1)?,
                    employee_code: r.get(2)?,
                    full_name: r.get(3)?,
                    department: r.get(4)?,
                    schedule_id: r.get(5)?,
                    schedule_name: r.get(6)?,
                    effective_from: r.get(7)?,
                    effective_until: r.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn assign_schedule(&self, employee_id: i64, schedule_id: i64, effective_from: &str, effective_until: Option<&str>) -> Result<i64, String> {
        self.conn
            .execute(
                "INSERT INTO employee_schedules (employee_id, schedule_id, effective_from, effective_until) VALUES (?1, ?2, ?3, ?4)",
                params![employee_id, schedule_id, effective_from, effective_until],
            )
            .map_err(|e| e.to_string())?;
        Ok(self.conn.last_insert_rowid())
    }

    pub fn delete_schedule_assignment(&self, id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM employee_schedules WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    pub fn list_holidays(&self) -> Result<Vec<Holiday>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, holiday_date, name, description FROM holidays ORDER BY holiday_date ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(Holiday {
                    id: r.get(0)?,
                    holiday_date: r.get(1)?,
                    name: r.get(2)?,
                    description: r.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn get_holiday_by_date(&self, date: &str) -> Result<Option<Holiday>, String> {
        self.conn
            .query_row(
                "SELECT id, holiday_date, name, description FROM holidays WHERE holiday_date = ?1",
                params![date],
                |r| {
                    Ok(Holiday {
                        id: r.get(0)?,
                        holiday_date: r.get(1)?,
                        name: r.get(2)?,
                        description: r.get(3)?,
                    })
                },
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn create_holiday(&self, date: &str, name: &str, description: Option<&str>) -> Result<Holiday, String> {
        self.conn
            .execute(
                "INSERT INTO holidays (holiday_date, name, description) VALUES (?1, ?2, ?3)",
                params![date, name.trim(), description],
            )
            .map_err(|e| e.to_string())?;
        Ok(Holiday {
            id: self.conn.last_insert_rowid(),
            holiday_date: date.to_string(),
            name: name.trim().to_string(),
            description: description.map(|s| s.to_string()),
        })
    }

    pub fn delete_holiday(&self, id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM holidays WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== LEAVE ====================
    fn map_leave(r: &rusqlite::Row<'_>) -> rusqlite::Result<LeaveRequest> {
        Ok(LeaveRequest {
            id: r.get(0)?,
            employee_id: r.get(1)?,
            employee_code: r.get(2)?,
            full_name: r.get(3)?,
            department: r.get(4)?,
            leave_type: r.get(5)?,
            start_date: r.get(6)?,
            end_date: r.get(7)?,
            reason: r.get(8)?,
            approval_status: r.get(9)?,
            approved_by: r.get(10)?,
            approved_by_username: r.get(11)?,
            admin_notes: r.get(12)?,
            attachment_name: r.get(13)?,
            created_at: r.get(14)?,
        })
    }

    pub fn list_leave_requests(&self, start: Option<&str>, end: Option<&str>, status: Option<&str>, emp_id: Option<i64>) -> Result<Vec<LeaveRequest>, String> {
        let mut where_parts: Vec<String> = Vec::new();
        let mut bind: Vec<String> = Vec::new();
        if let Some(s) = start {
            bind.push(s.to_string());
            where_parts.push(format!("lr.end_date >= ?{}", bind.len()));
        }
        if let Some(e) = end {
            bind.push(e.to_string());
            where_parts.push(format!("lr.start_date <= ?{}", bind.len()));
        }
        if let Some(st) = status {
            if !st.is_empty() {
                bind.push(st.to_string());
                where_parts.push(format!("lr.approval_status = ?{}", bind.len()));
            }
        }
        if let Some(eid) = emp_id {
            bind.push(eid.to_string());
            where_parts.push(format!("lr.employee_id = ?{}", bind.len()));
        }
        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };
        let sql = format!(
            "SELECT lr.id, lr.employee_id, e.employee_code, e.full_name, e.department, lr.leave_type,
                    lr.start_date, lr.end_date, lr.reason, lr.approval_status, lr.approved_by, ad.username,
                    lr.admin_notes, lr.attachment_name, lr.created_at
             FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
             LEFT JOIN admins ad ON ad.id = lr.approved_by {where_sql} ORDER BY lr.id DESC"
        );
        let mut stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let refs: Vec<&dyn rusqlite::ToSql> = bind.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
        let rows = stmt.query_map(refs.as_slice(), Self::map_leave).map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn get_approved_leave_on_date(&self, employee_id: i64, work_date: &str) -> Result<Option<LeaveRequest>, String> {
        let list = self.list_leave_requests(Some(work_date), Some(work_date), Some("APPROVED"), Some(employee_id))?;
        Ok(list.into_iter().next())
    }

    pub fn create_leave_request(
        &self,
        employee_id: i64,
        leave_type: &str,
        start_date: &str,
        end_date: &str,
        reason: &str,
        admin_notes: Option<&str>,
        attachment_name: Option<&str>,
        attachment_path: Option<&str>,
    ) -> Result<LeaveRequest, String> {
        if end_date < start_date {
            return Err("Tanggal selesai tidak boleh sebelum tanggal mulai.".to_string());
        }
        self.conn
            .execute(
                "INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, reason, admin_notes, attachment_name, attachment_path)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
                params![employee_id, leave_type, start_date, end_date, reason.trim(), admin_notes, attachment_name, attachment_path],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        self.conn
            .query_row(
                "SELECT lr.id, lr.employee_id, e.employee_code, e.full_name, e.department, lr.leave_type,
                        lr.start_date, lr.end_date, lr.reason, lr.approval_status, lr.approved_by, ad.username,
                        lr.admin_notes, lr.attachment_name, lr.created_at
                 FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
                 LEFT JOIN admins ad ON ad.id = lr.approved_by WHERE lr.id = ?1",
                params![id],
                Self::map_leave,
            )
            .map_err(|e| e.to_string())
    }

    pub fn update_leave_status(&self, id: i64, status: &str, admin_id: i64) -> Result<LeaveRequest, String> {
        self.conn
            .execute(
                "UPDATE leave_requests SET approval_status = ?1, approved_by = ?2 WHERE id = ?3",
                params![status, admin_id, id],
            )
            .map_err(|e| e.to_string())?;
        self.conn
            .query_row(
                "SELECT lr.id, lr.employee_id, e.employee_code, e.full_name, e.department, lr.leave_type,
                        lr.start_date, lr.end_date, lr.reason, lr.approval_status, lr.approved_by, ad.username,
                        lr.admin_notes, lr.attachment_name, lr.created_at
                 FROM leave_requests lr JOIN employees e ON e.id = lr.employee_id
                 LEFT JOIN admins ad ON ad.id = lr.approved_by WHERE lr.id = ?1",
                params![id],
                Self::map_leave,
            )
            .map_err(|e| e.to_string())
    }

    pub fn delete_leave_request(&self, id: i64) -> Result<(), String> {
        self.conn
            .execute("DELETE FROM leave_requests WHERE id = ?1", params![id])
            .map_err(|e| e.to_string())?;
        Ok(())
    }

    // ==================== ATTENDANCE ====================
    fn map_attendance(r: &rusqlite::Row<'_>) -> rusqlite::Result<AttendanceRecord> {
        Ok(AttendanceRecord {
            id: r.get(0)?,
            employee_id: r.get(1)?,
            employee_code: r.get(2)?,
            full_name: r.get(3)?,
            department: r.get(4)?,
            position: r.get(5)?,
            work_date: r.get(6)?,
            check_in: r.get(7)?,
            check_out: r.get(8)?,
            status: r.get(9)?,
            late_minutes: r.get(10)?,
            verification_method: r.get(11)?,
            notes: r.get(12)?,
            created_at: r.get(13)?,
            updated_at: r.get(14)?,
        })
    }

    pub fn get_attendance_by_emp_date(&self, employee_id: i64, work_date: &str) -> Result<Option<AttendanceRecord>, String> {
        self.conn
            .query_row(
                "SELECT a.id, a.employee_id, e.employee_code, e.full_name, e.department, e.position,
                        a.work_date, a.check_in, a.check_out, a.status, a.late_minutes, a.verification_method, a.notes, a.created_at, a.updated_at
                 FROM attendance a JOIN employees e ON e.id = a.employee_id
                 WHERE a.employee_id = ?1 AND a.work_date = ?2",
                params![employee_id, work_date],
                Self::map_attendance,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn get_attendance_by_id(&self, id: i64) -> Result<Option<AttendanceRecord>, String> {
        self.conn
            .query_row(
                "SELECT a.id, a.employee_id, e.employee_code, e.full_name, e.department, e.position,
                        a.work_date, a.check_in, a.check_out, a.status, a.late_minutes, a.verification_method, a.notes, a.created_at, a.updated_at
                 FROM attendance a JOIN employees e ON e.id = a.employee_id
                 WHERE a.id = ?1",
                params![id],
                Self::map_attendance,
            )
            .optional()
            .map_err(|e| e.to_string())
    }

    pub fn list_attendance(
        &self,
        start_date: Option<&str>,
        end_date: Option<&str>,
        employee_id: Option<i64>,
        department: Option<&str>,
        status: Option<&str>,
        search: Option<&str>,
        limit: Option<i64>,
    ) -> Result<Vec<AttendanceRecord>, String> {
        let mut where_parts: Vec<String> = Vec::new();
        let mut bind: Vec<String> = Vec::new();
        if let Some(s) = start_date {
            if !s.is_empty() {
                bind.push(s.to_string());
                where_parts.push(format!("a.work_date >= ?{}", bind.len()));
            }
        }
        if let Some(e) = end_date {
            if !e.is_empty() {
                bind.push(e.to_string());
                where_parts.push(format!("a.work_date <= ?{}", bind.len()));
            }
        }
        if let Some(eid) = employee_id {
            bind.push(eid.to_string());
            where_parts.push(format!("a.employee_id = ?{}", bind.len()));
        }
        if let Some(d) = department {
            if !d.trim().is_empty() {
                bind.push(d.trim().to_string());
                where_parts.push(format!("e.department = ?{}", bind.len()));
            }
        }
        if let Some(st) = status {
            if !st.is_empty() {
                bind.push(st.to_string());
                where_parts.push(format!("a.status = ?{}", bind.len()));
            }
        }
        if let Some(q) = search {
            if !q.trim().is_empty() {
                let pat = format!("%{}%", q.trim());
                let idx = bind.len() + 1;
                where_parts.push(format!("(e.full_name LIKE ?{idx} OR e.employee_code LIKE ?{idx})"));
                bind.push(pat);
            }
        }
        let where_sql = if where_parts.is_empty() {
            String::new()
        } else {
            format!("WHERE {}", where_parts.join(" AND "))
        };
        let limit_sql = match limit {
            Some(l) => format!("LIMIT {}", l.clamp(1, 1000)),
            None => String::new(),
        };
        let sql = format!(
            "SELECT a.id, a.employee_id, e.employee_code, e.full_name, e.department, e.position,
                    a.work_date, a.check_in, a.check_out, a.status, a.late_minutes, a.verification_method, a.notes, a.created_at, a.updated_at
             FROM attendance a JOIN employees e ON e.id = a.employee_id
             {where_sql}
             ORDER BY a.work_date DESC, COALESCE(a.check_out, a.check_in, a.updated_at) DESC
             {limit_sql}"
        );
        let mut stmt = self.conn.prepare(&sql).map_err(|e| e.to_string())?;
        let refs: Vec<&dyn rusqlite::ToSql> = bind.iter().map(|s| s as &dyn rusqlite::ToSql).collect();
        let rows = stmt.query_map(refs.as_slice(), Self::map_attendance).map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn insert_check_in(
        &self,
        employee_id: i64,
        work_date: &str,
        check_in: &str,
        status: &str,
        late_minutes: i64,
        method: &str,
        notes: Option<&str>,
    ) -> Result<AttendanceRecord, String> {
        self.conn
            .execute(
                "INSERT INTO attendance (employee_id, work_date, check_in, status, late_minutes, verification_method, notes)
                 VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
                params![employee_id, work_date, check_in, status, late_minutes, method, notes],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        Ok(self.get_attendance_by_id(id)?.ok_or("Absensi gagal dimuat")?)
    }

    pub fn update_check_out(&self, id: i64, check_out: &str) -> Result<AttendanceRecord, String> {
        self.conn
            .execute(
                "UPDATE attendance SET check_out = ?1, updated_at = datetime('now') WHERE id = ?2",
                params![check_out, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(self.get_attendance_by_id(id)?.ok_or("Absensi gagal dimuat")?)
    }

    pub fn correct_attendance(
        &self,
        id: i64,
        check_in: Option<&str>,
        check_out: Option<&str>,
        status: &str,
        late_minutes: i64,
        reason: &str,
    ) -> Result<AttendanceRecord, String> {
        self.conn
            .execute(
                "UPDATE attendance SET check_in=?1, check_out=?2, status=?3, late_minutes=?4, verification_method='ADMIN_CORRECTION', notes=?5, updated_at=datetime('now') WHERE id=?6",
                params![check_in, check_out, status, late_minutes.max(0), reason, id],
            )
            .map_err(|e| e.to_string())?;
        Ok(self.get_attendance_by_id(id)?.ok_or("Absensi gagal dimuat")?)
    }

    // ==================== BACKUP HISTORY ====================
    pub fn record_backup(&self, file_path: &str, size: i64, sha256: Option<&str>, status: &str, notes: Option<&str>) -> Result<BackupEntry, String> {
        self.conn
            .execute(
                "INSERT INTO backup_history (file_path, file_size_bytes, sha256, encrypted, backup_status, notes) VALUES (?1, ?2, ?3, 1, ?4, ?5)",
                params![file_path, size, sha256, status, notes],
            )
            .map_err(|e| e.to_string())?;
        let id = self.conn.last_insert_rowid();
        self.conn
            .query_row(
                "SELECT id, file_path, file_size_bytes, sha256, encrypted, backup_status, notes, created_at FROM backup_history WHERE id = ?1",
                params![id],
                |r| {
                    Ok(BackupEntry {
                        id: r.get(0)?,
                        file_path: r.get(1)?,
                        file_size_bytes: r.get(2)?,
                        sha256: r.get(3)?,
                        encrypted: r.get::<_, i64>(4)? != 0,
                        backup_status: r.get(5)?,
                        notes: r.get(6)?,
                        created_at: r.get(7)?,
                    })
                },
            )
            .map_err(|e| e.to_string())
    }

    pub fn list_backups(&self, limit: i64) -> Result<Vec<BackupEntry>, String> {
        let mut stmt = self
            .conn
            .prepare("SELECT id, file_path, file_size_bytes, sha256, encrypted, backup_status, notes, created_at FROM backup_history ORDER BY id DESC LIMIT ?1")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map(params![limit.clamp(1, 100)], |r| {
                Ok(BackupEntry {
                    id: r.get(0)?,
                    file_path: r.get(1)?,
                    file_size_bytes: r.get(2)?,
                    sha256: r.get(3)?,
                    encrypted: r.get::<_, i64>(4)? != 0,
                    backup_status: r.get(5)?,
                    notes: r.get(6)?,
                    created_at: r.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?;
        Ok(rows.flatten().collect())
    }

    pub fn last_successful_backup(&self) -> Option<BackupEntry> {
        self.conn
            .query_row(
                "SELECT id, file_path, file_size_bytes, sha256, encrypted, backup_status, notes, created_at FROM backup_history WHERE backup_status = 'SUCCESS' ORDER BY id DESC LIMIT 1",
                [],
                |r| {
                    Ok(BackupEntry {
                        id: r.get(0)?,
                        file_path: r.get(1)?,
                        file_size_bytes: r.get(2)?,
                        sha256: r.get(3)?,
                        encrypted: r.get::<_, i64>(4)? != 0,
                        backup_status: r.get(5)?,
                        notes: r.get(6)?,
                        created_at: r.get(7)?,
                    })
                },
            )
            .optional()
            .ok()
            .flatten()
    }
}

fn snake_to_camel(s: &str) -> String {
    let mut out = String::with_capacity(s.len());
    let mut upper = false;
    for c in s.chars() {
        if c == '_' {
            upper = true;
        } else if upper {
            out.push(c.to_ascii_uppercase());
            upper = false;
        } else {
            out.push(c);
        }
    }
    out
}
