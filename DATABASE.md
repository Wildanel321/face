# Database Architecture — Wildan Face Attendance

## Engine & Encryption
- **Engine**: `better-sqlite3-multiple-ciphers` v12.11.1 (SQLite 3.53.2) compiled for Electron ABI 145 (`win32-x64`).
- **Cipher**: SQLCipher v4 (`PRAGMA cipher='sqlcipher'`, `PRAGMA legacy=4`), 256-bit random key generated per installation and sealed via Windows DPAPI (`safeStorage`).
- **Durability**: `WAL` journal mode, `foreign_keys = ON`, `busy_timeout = 5000`, `quick_check` on every open.
- **Queries**: Strictly parameterized prepared statements everywhere.

## Storage Paths
- Production (packaged Windows): `C:\ProgramData\WildanFaceAttendance\database\attendance.db`
- Installer (`build/installer.nsh`) grants Modify ACL (`*S-1-5-32-545:(OI)(CI)M`) so standard users can operate without running as Administrator.
- Safe fallback to `%LOCALAPPDATA%\WildanFaceAttendance\` if `ProgramData` is blocked by enterprise policy.
- Development/tests: `app.getPath('userData')` or `WFA_DATA_DIR`.

## Schema (Migration v1)
1. `schema_migrations` — Versioned migration tracking.
2. `admins` — `id`, `username` (UNIQUE NOCASE), `password_hash` (Argon2id PHC), `created_at`, `updated_at`.
3. `employees` — `id`, `employee_code` (UNIQUE), `full_name`, `department`, `position`, `phone`, `email`, `employment_status` (`ACTIVE`/`INACTIVE`), `joined_at`, `photo_data_url`, `consent_granted_at`, timestamps.
4. `face_templates` — `id`, `employee_id` (FK CASCADE), `encrypted_embedding` (AES-256-GCM BLOB), `model_version`, `sample_index`, `is_active`, timestamps.
5. `attendance` — `id`, `employee_id` (FK CASCADE), `work_date`, `check_in`, `check_out`, `status`, `late_minutes`, `verification_method`, `notes`, timestamps. **UNIQUE (`employee_id`, `work_date`)**.
6. `work_schedules` — `id`, `name` (UNIQUE), `start_time`, `end_time`, `break_start`, `break_end`, `late_tolerance`, `working_days` (JSON array), `is_default`, `created_at`. Default seeded: `08:00–17:00`, 15 min tolerance, Mon–Fri.
7. `employee_schedules` — `id`, `employee_id` (FK CASCADE), `schedule_id` (FK CASCADE), `effective_from`, `effective_until`.
8. `holidays` — `id`, `holiday_date` (UNIQUE), `name`, `description`.
9. `leave_requests` — `id`, `employee_id` (FK CASCADE), `leave_type`, `start_date`, `end_date`, `reason`, `approval_status`, `approved_by` (FK SET NULL), `admin_notes`, `attachment_name`, `attachment_path`, `created_at`.
10. `app_settings` — `id`, `setting_key` (UNIQUE), `setting_value` (JSON), `updated_at`.
11. `audit_logs` — `id`, `admin_id` (FK SET NULL), `action`, `entity_type`, `entity_id`, `old_value`, `new_value`, `created_at`.
12. `backup_history` — `id`, `file_path`, `file_size_bytes`, `sha256`, `encrypted`, `backup_status`, `notes`, `created_at`.

## Backup & Restore Strategy
- Uses SQLite **`VACUUM INTO`** (atomic, consistent, compacted **encrypted** snapshot safe while WAL mode is active; avoids plaintext ever touching disk).
- Wraps backup with AES-256-GCM envelope:
  - `WFABKP01`: sealed with DPAPI-protected backup key.
  - `WFABKP02`: sealed with user-provided backup password via `scrypt` (`N=16384, r=8, p=1`).
- Every backup is immediately decrypted and verified via `quick_check` and SHA-256 digest.
- Restores automatically snapshot the current database (`pre-restore-*.db.bak`) before atomically replacing the live DB and rebinding all services.
