import type Database from 'better-sqlite3-multiple-ciphers';
import type {
  AdminInfo,
  AppSettings,
  ApprovalStatus,
  AttendanceRecord,
  AttendanceStatus,
  AuditLogEntry,
  BackupEntry,
  Employee,
  EmployeeInput,
  EmployeeScheduleAssignment,
  Holiday,
  LeaveRequest,
  LeaveType,
  VerificationMethod,
  WorkSchedule,
} from '../../shared/types';

export const DEFAULT_SETTINGS: AppSettings = {
  appName: 'Wildan Face Attendance',
  language: 'id',
  dateFormat: 'DD/MM/YYYY',
  timeFormat: '24h',
  theme: 'dark',
  cameraDeviceId: '',
  cameraResolution: '640x480',
  cameraMirror: true,
  recognitionThreshold: 0.363,
  minFaceWidthRatio: 0.12,
  minBlurScore: 22,
  minBrightness: 38,
  maxBrightness: 238,
  livenessMode: 'COMBINED',
  inferenceIntervalMs: 280,
  checkInEarlyMinutes: 120,
  checkOutLateMinutes: 240,
  duplicateCooldownSeconds: 60,
  sessionTimeoutMinutes: 30,
  biometricRetentionDays: 365,
  backupDir: '',
  autoBackupEnabled: true,
  autoBackupIntervalHours: 24,
  nonBiometricPinEnabled: true,
};

export interface AdminRow {
  id: number;
  username: string;
  password_hash: string;
  created_at: string;
  updated_at: string;
}

export class Repositories {
  constructor(private db: Database.Database) {}

  // ==================== ADMINS ====================
  countAdmins(): number {
    return (this.db.prepare('SELECT COUNT(*) as c FROM admins').get() as { c: number }).c;
  }

  findAdminByUsername(username: string): AdminRow | undefined {
    return this.db.prepare('SELECT * FROM admins WHERE username = ?').get(username) as AdminRow | undefined;
  }

  findAdminById(id: number): AdminRow | undefined {
    return this.db.prepare('SELECT * FROM admins WHERE id = ?').get(id) as AdminRow | undefined;
  }

  createAdmin(username: string, passwordHash: string): AdminInfo {
    const res = this.db
      .prepare('INSERT INTO admins (username, password_hash) VALUES (?, ?)')
      .run(username.trim(), passwordHash);
    const row = this.findAdminById(Number(res.lastInsertRowid))!;
    return { id: row.id, username: row.username, createdAt: row.created_at, updatedAt: row.updated_at };
  }

  updateAdminPassword(id: number, passwordHash: string): void {
    this.db
      .prepare("UPDATE admins SET password_hash = ?, updated_at = datetime('now') WHERE id = ?")
      .run(passwordHash, id);
  }

  // ==================== AUDIT LOGS ====================
  logAudit(entry: {
    adminId: number | null;
    action: string;
    entityType: string;
    entityId?: string | number | null;
    oldValue?: unknown;
    newValue?: unknown;
  }): void {
    const serialize = (val: unknown): string | null => {
      if (val === undefined || val === null) return null;
      if (typeof val === 'string') return val;
      try {
        return JSON.stringify(val);
      } catch {
        return String(val);
      }
    };
    this.db
      .prepare(
        `INSERT INTO audit_logs (admin_id, action, entity_type, entity_id, old_value, new_value)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.adminId,
        entry.action,
        entry.entityType,
        entry.entityId !== undefined && entry.entityId !== null ? String(entry.entityId) : null,
        serialize(entry.oldValue),
        serialize(entry.newValue)
      );
  }

  listAuditLogs(limit = 100, offset = 0): AuditLogEntry[] {
    const rows = this.db
      .prepare(
        `SELECT a.*, ad.username as admin_username
         FROM audit_logs a
         LEFT JOIN admins ad ON ad.id = a.admin_id
         ORDER BY a.id DESC
         LIMIT ? OFFSET ?`
      )
      .all(limit, offset) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      adminId: (r.admin_id as number | null) ?? null,
      adminUsername: (r.admin_username as string | null) ?? null,
      action: r.action as string,
      entityType: r.entity_type as string,
      entityId: (r.entity_id as string | null) ?? null,
      oldValue: (r.old_value as string | null) ?? null,
      newValue: (r.new_value as string | null) ?? null,
      createdAt: r.created_at as string,
    }));
  }

  // ==================== SETTINGS ====================
  getSettings(defaultBackupDir: string): AppSettings {
    const rows = this.db.prepare('SELECT setting_key, setting_value FROM app_settings').all() as Array<{
      setting_key: string;
      setting_value: string;
    }>;
    const merged: AppSettings = { ...DEFAULT_SETTINGS, backupDir: defaultBackupDir };
    for (const row of rows) {
      const key = row.setting_key as keyof AppSettings;
      if (key in merged) {
        try {
          (merged as unknown as Record<string, unknown>)[key] = JSON.parse(row.setting_value);
        } catch {
          // ignore malformed value
        }
      }
    }
    if (!merged.backupDir) merged.backupDir = defaultBackupDir;
    return merged;
  }

  setSetting<K extends keyof AppSettings>(key: K, value: AppSettings[K]): void {
    this.db
      .prepare(
        `INSERT INTO app_settings (setting_key, setting_value, updated_at)
         VALUES (?, ?, datetime('now'))
         ON CONFLICT(setting_key) DO UPDATE SET
           setting_value = excluded.setting_value,
           updated_at = datetime('now')`
      )
      .run(String(key), JSON.stringify(value));
  }

  updateSettings(partial: Partial<AppSettings>): void {
    const tx = this.db.transaction(() => {
      for (const [k, v] of Object.entries(partial)) {
        if (k in DEFAULT_SETTINGS && v !== undefined) {
          this.setSetting(k as keyof AppSettings, v as AppSettings[keyof AppSettings]);
        }
      }
    });
    tx();
  }

  // ==================== EMPLOYEES ====================
  private mapEmployee(r: Record<string, unknown>): Employee {
    const count = Number(r.face_template_count ?? 0);
    return {
      id: r.id as number,
      employeeCode: r.employee_code as string,
      fullName: r.full_name as string,
      department: r.department as string,
      position: r.position as string,
      phone: (r.phone as string) ?? '',
      email: (r.email as string) ?? '',
      employmentStatus: r.employment_status as 'ACTIVE' | 'INACTIVE',
      joinedAt: r.joined_at as string,
      photoDataUrl: (r.photo_data_url as string | null) ?? null,
      hasFaceTemplate: count > 0,
      faceTemplateCount: count,
      faceModelVersion: (r.face_model_version as string | null) ?? null,
      consentGrantedAt: (r.consent_granted_at as string | null) ?? null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  listEmployees(filter?: {
    search?: string;
    department?: string;
    status?: 'ACTIVE' | 'INACTIVE' | '';
    sortBy?: 'full_name' | 'employee_code' | 'department' | 'joined_at' | 'created_at';
    sortDir?: 'ASC' | 'DESC';
  }): Employee[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`;
      where.push('(e.full_name LIKE ? OR e.employee_code LIKE ? OR e.position LIKE ? OR e.email LIKE ?)');
      params.push(q, q, q, q);
    }
    if (filter?.department && filter.department.trim()) {
      where.push('e.department = ?');
      params.push(filter.department.trim());
    }
    if (filter?.status === 'ACTIVE' || filter?.status === 'INACTIVE') {
      where.push('e.employment_status = ?');
      params.push(filter.status);
    }
    const allowedSort = new Set(['full_name', 'employee_code', 'department', 'joined_at', 'created_at']);
    const sortCol = filter?.sortBy && allowedSort.has(filter.sortBy) ? filter.sortBy : 'full_name';
    const sortDir = filter?.sortDir === 'DESC' ? 'DESC' : 'ASC';

    const sql = `
      SELECT e.*,
        (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1) as face_template_count,
        (SELECT ft.model_version FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1 ORDER BY ft.id DESC LIMIT 1) as face_model_version
      FROM employees e
      ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
      ORDER BY e.${sortCol} ${sortDir}
    `;
    const rows = this.db.prepare(sql).all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapEmployee(r));
  }

  getEmployeeById(id: number): Employee | null {
    const row = this.db
      .prepare(
        `SELECT e.*,
          (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1) as face_template_count,
          (SELECT ft.model_version FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1 ORDER BY ft.id DESC LIMIT 1) as face_model_version
         FROM employees e WHERE e.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapEmployee(row) : null;
  }

  getEmployeeByCode(code: string): Employee | null {
    const row = this.db
      .prepare(
        `SELECT e.*,
          (SELECT COUNT(*) FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1) as face_template_count,
          (SELECT ft.model_version FROM face_templates ft WHERE ft.employee_id = e.id AND ft.is_active = 1 ORDER BY ft.id DESC LIMIT 1) as face_model_version
         FROM employees e WHERE UPPER(e.employee_code) = UPPER(?)`
      )
      .get(code.trim()) as Record<string, unknown> | undefined;
    return row ? this.mapEmployee(row) : null;
  }

  listDepartments(): string[] {
    const rows = this.db
      .prepare('SELECT DISTINCT department FROM employees ORDER BY department ASC')
      .all() as Array<{ department: string }>;
    return rows.map((r) => r.department);
  }

  createEmployee(input: EmployeeInput): Employee {
    const res = this.db
      .prepare(
        `INSERT INTO employees (employee_code, full_name, department, position, phone, email, employment_status, joined_at, photo_data_url)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.employeeCode.trim().toUpperCase(),
        input.fullName.trim(),
        input.department.trim(),
        input.position.trim(),
        (input.phone ?? '').trim(),
        (input.email ?? '').trim(),
        input.employmentStatus ?? 'ACTIVE',
        input.joinedAt,
        input.photoDataUrl ?? null
      );
    return this.getEmployeeById(Number(res.lastInsertRowid))!;
  }

  updateEmployee(id: number, input: Partial<EmployeeInput>): Employee {
    const existing = this.getEmployeeById(id);
    if (!existing) throw new Error('Karyawan tidak ditemukan.');
    this.db
      .prepare(
        `UPDATE employees SET
           employee_code = ?,
           full_name = ?,
           department = ?,
           position = ?,
           phone = ?,
           email = ?,
           employment_status = ?,
           joined_at = ?,
           photo_data_url = ?,
           updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(
        (input.employeeCode ?? existing.employeeCode).trim().toUpperCase(),
        (input.fullName ?? existing.fullName).trim(),
        (input.department ?? existing.department).trim(),
        (input.position ?? existing.position).trim(),
        (input.phone ?? existing.phone).trim(),
        (input.email ?? existing.email).trim(),
        input.employmentStatus ?? existing.employmentStatus,
        input.joinedAt ?? existing.joinedAt,
        input.photoDataUrl !== undefined ? input.photoDataUrl : existing.photoDataUrl,
        id
      );
    return this.getEmployeeById(id)!;
  }

  deleteEmployee(id: number): void {
    this.db.prepare('DELETE FROM employees WHERE id = ?').run(id);
  }

  // ==================== FACE TEMPLATES ====================
  replaceFaceTemplates(employeeId: number, encryptedBlobs: Buffer[], modelVersion: string): void {
    const tx = this.db.transaction(() => {
      this.db.prepare('DELETE FROM face_templates WHERE employee_id = ?').run(employeeId);
      const stmt = this.db.prepare(
        `INSERT INTO face_templates (employee_id, encrypted_embedding, model_version, sample_index, is_active)
         VALUES (?, ?, ?, ?, 1)`
      );
      encryptedBlobs.forEach((blob, idx) => {
        stmt.run(employeeId, blob, modelVersion, idx);
      });
      this.db
        .prepare("UPDATE employees SET consent_granted_at = datetime('now'), updated_at = datetime('now') WHERE id = ?")
        .run(employeeId);
    });
    tx();
  }

  revokeFaceTemplates(employeeId: number): number {
    const tx = this.db.transaction(() => {
      const info = this.db.prepare('DELETE FROM face_templates WHERE employee_id = ?').run(employeeId);
      this.db
        .prepare("UPDATE employees SET consent_granted_at = NULL, updated_at = datetime('now') WHERE id = ?")
        .run(employeeId);
      return info.changes;
    });
    return tx();
  }

  getActiveFaceTemplateRows(): Array<{
    id: number;
    employeeId: number;
    employeeCode: string;
    fullName: string;
    department: string;
    position: string;
    encryptedEmbedding: Buffer;
    modelVersion: string;
  }> {
    const rows = this.db
      .prepare(
        `SELECT ft.id, ft.employee_id, e.employee_code, e.full_name, e.department, e.position, ft.encrypted_embedding, ft.model_version
         FROM face_templates ft
         JOIN employees e ON e.id = ft.employee_id
         WHERE ft.is_active = 1 AND e.employment_status = 'ACTIVE'
         ORDER BY ft.employee_id, ft.sample_index`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      employeeId: r.employee_id as number,
      employeeCode: r.employee_code as string,
      fullName: r.full_name as string,
      department: r.department as string,
      position: r.position as string,
      encryptedEmbedding: r.encrypted_embedding as Buffer,
      modelVersion: r.model_version as string,
    }));
  }

  deleteExpiredFaceTemplates(retentionDays: number): number {
    const tx = this.db.transaction(() => {
      const res = this.db
        .prepare(
          `DELETE FROM face_templates
           WHERE datetime(updated_at) < datetime('now', ?)`
        )
        .run(`-${Math.max(1, Math.floor(retentionDays))} days`);
      return res.changes;
    });
    return tx();
  }

  // ==================== WORK SCHEDULES ====================
  private mapSchedule(r: Record<string, unknown>): WorkSchedule {
    let workingDays: number[] = [1, 2, 3, 4, 5];
    try {
      workingDays = JSON.parse(r.working_days as string) as number[];
    } catch {
      workingDays = [1, 2, 3, 4, 5];
    }
    return {
      id: r.id as number,
      name: r.name as string,
      startTime: r.start_time as string,
      endTime: r.end_time as string,
      breakStart: (r.break_start as string | null) ?? null,
      breakEnd: (r.break_end as string | null) ?? null,
      lateTolerance: Number(r.late_tolerance),
      workingDays,
      isDefault: Boolean(r.is_default),
      createdAt: r.created_at as string,
    };
  }

  listSchedules(): WorkSchedule[] {
    const rows = this.db
      .prepare('SELECT * FROM work_schedules ORDER BY is_default DESC, name ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapSchedule(r));
  }

  getDefaultSchedule(): WorkSchedule {
    const row = this.db
      .prepare('SELECT * FROM work_schedules ORDER BY is_default DESC, id ASC LIMIT 1')
      .get() as Record<string, unknown> | undefined;
    if (!row) {
      throw new Error('Tidak ada jadwal kerja default di basis data.');
    }
    return this.mapSchedule(row);
  }

  getScheduleForEmployeeOnDate(employeeId: number, workDate: string): WorkSchedule {
    const row = this.db
      .prepare(
        `SELECT ws.*
         FROM employee_schedules es
         JOIN work_schedules ws ON ws.id = es.schedule_id
         WHERE es.employee_id = ?
           AND es.effective_from <= ?
           AND (es.effective_until IS NULL OR es.effective_until >= ?)
         ORDER BY es.effective_from DESC, es.id DESC
         LIMIT 1`
      )
      .get(employeeId, workDate, workDate) as Record<string, unknown> | undefined;
    return row ? this.mapSchedule(row) : this.getDefaultSchedule();
  }

  createSchedule(input: Omit<WorkSchedule, 'id' | 'createdAt'>): WorkSchedule {
    const tx = this.db.transaction(() => {
      if (input.isDefault) {
        this.db.prepare('UPDATE work_schedules SET is_default = 0').run();
      }
      const res = this.db
        .prepare(
          `INSERT INTO work_schedules (name, start_time, end_time, break_start, break_end, late_tolerance, working_days, is_default)
           VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
        )
        .run(
          input.name.trim(),
          input.startTime,
          input.endTime,
          input.breakStart ?? null,
          input.breakEnd ?? null,
          input.lateTolerance,
          JSON.stringify(input.workingDays),
          input.isDefault ? 1 : 0
        );
      return Number(res.lastInsertRowid);
    });
    const id = tx();
    const row = this.db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(id) as Record<string, unknown>;
    return this.mapSchedule(row);
  }

  updateSchedule(id: number, input: Partial<Omit<WorkSchedule, 'id' | 'createdAt'>>): WorkSchedule {
    const existing = this.db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(id) as
      | Record<string, unknown>
      | undefined;
    if (!existing) throw new Error('Jadwal kerja tidak ditemukan.');
    const cur = this.mapSchedule(existing);
    const tx = this.db.transaction(() => {
      if (input.isDefault) {
        this.db.prepare('UPDATE work_schedules SET is_default = 0').run();
      }
      this.db
        .prepare(
          `UPDATE work_schedules SET
             name = ?, start_time = ?, end_time = ?, break_start = ?, break_end = ?,
             late_tolerance = ?, working_days = ?, is_default = ?
           WHERE id = ?`
        )
        .run(
          (input.name ?? cur.name).trim(),
          input.startTime ?? cur.startTime,
          input.endTime ?? cur.endTime,
          input.breakStart !== undefined ? input.breakStart : cur.breakStart,
          input.breakEnd !== undefined ? input.breakEnd : cur.breakEnd,
          input.lateTolerance ?? cur.lateTolerance,
          JSON.stringify(input.workingDays ?? cur.workingDays),
          (input.isDefault ?? cur.isDefault) ? 1 : 0,
          id
        );
    });
    tx();
    const row = this.db.prepare('SELECT * FROM work_schedules WHERE id = ?').get(id) as Record<string, unknown>;
    return this.mapSchedule(row);
  }

  deleteSchedule(id: number): void {
    const row = this.db.prepare('SELECT is_default FROM work_schedules WHERE id = ?').get(id) as
      | { is_default: number }
      | undefined;
    if (row?.is_default) {
      throw new Error('Jadwal kerja default tidak dapat dihapus.');
    }
    this.db.prepare('DELETE FROM work_schedules WHERE id = ?').run(id);
  }

  listEmployeeScheduleAssignments(): EmployeeScheduleAssignment[] {
    const rows = this.db
      .prepare(
        `SELECT es.*, e.employee_code, e.full_name, e.department, ws.name as schedule_name
         FROM employee_schedules es
         JOIN employees e ON e.id = es.employee_id
         JOIN work_schedules ws ON ws.id = es.schedule_id
         ORDER BY es.effective_from DESC, e.full_name ASC`
      )
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      employeeId: r.employee_id as number,
      employeeCode: r.employee_code as string,
      fullName: r.full_name as string,
      department: r.department as string,
      scheduleId: r.schedule_id as number,
      scheduleName: r.schedule_name as string,
      effectiveFrom: r.effective_from as string,
      effectiveUntil: (r.effective_until as string | null) ?? null,
    }));
  }

  assignEmployeeSchedule(input: {
    employeeId: number;
    scheduleId: number;
    effectiveFrom: string;
    effectiveUntil?: string | null;
  }): number {
    const res = this.db
      .prepare(
        `INSERT INTO employee_schedules (employee_id, schedule_id, effective_from, effective_until)
         VALUES (?, ?, ?, ?)`
      )
      .run(input.employeeId, input.scheduleId, input.effectiveFrom, input.effectiveUntil ?? null);
    return Number(res.lastInsertRowid);
  }

  deleteEmployeeScheduleAssignment(id: number): void {
    this.db.prepare('DELETE FROM employee_schedules WHERE id = ?').run(id);
  }

  // ==================== HOLIDAYS ====================
  listHolidays(): Holiday[] {
    const rows = this.db
      .prepare('SELECT * FROM holidays ORDER BY holiday_date ASC')
      .all() as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      holidayDate: r.holiday_date as string,
      name: r.name as string,
      description: (r.description as string | null) ?? null,
    }));
  }

  getHolidayByDate(date: string): Holiday | null {
    const r = this.db.prepare('SELECT * FROM holidays WHERE holiday_date = ?').get(date) as
      | Record<string, unknown>
      | undefined;
    return r
      ? {
          id: r.id as number,
          holidayDate: r.holiday_date as string,
          name: r.name as string,
          description: (r.description as string | null) ?? null,
        }
      : null;
  }

  createHoliday(input: Omit<Holiday, 'id'>): Holiday {
    const res = this.db
      .prepare('INSERT INTO holidays (holiday_date, name, description) VALUES (?, ?, ?)')
      .run(input.holidayDate, input.name.trim(), input.description ?? null);
    return {
      id: Number(res.lastInsertRowid),
      holidayDate: input.holidayDate,
      name: input.name.trim(),
      description: input.description ?? null,
    };
  }

  deleteHoliday(id: number): void {
    this.db.prepare('DELETE FROM holidays WHERE id = ?').run(id);
  }

  // ==================== LEAVE REQUESTS ====================
  private mapLeave(r: Record<string, unknown>): LeaveRequest {
    return {
      id: r.id as number,
      employeeId: r.employee_id as number,
      employeeCode: r.employee_code as string,
      fullName: r.full_name as string,
      department: r.department as string,
      leaveType: r.leave_type as LeaveType,
      startDate: r.start_date as string,
      endDate: r.end_date as string,
      reason: r.reason as string,
      approvalStatus: r.approval_status as ApprovalStatus,
      approvedBy: (r.approved_by as number | null) ?? null,
      approvedByUsername: (r.approved_by_username as string | null) ?? null,
      adminNotes: (r.admin_notes as string | null) ?? null,
      attachmentName: (r.attachment_name as string | null) ?? null,
      createdAt: r.created_at as string,
    };
  }

  listLeaveRequests(filter?: { startDate?: string; endDate?: string; status?: ApprovalStatus | ''; employeeId?: number | null }): LeaveRequest[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.startDate) {
      where.push('lr.end_date >= ?');
      params.push(filter.startDate);
    }
    if (filter?.endDate) {
      where.push('lr.start_date <= ?');
      params.push(filter.endDate);
    }
    if (filter?.status) {
      where.push('lr.approval_status = ?');
      params.push(filter.status);
    }
    if (filter?.employeeId) {
      where.push('lr.employee_id = ?');
      params.push(filter.employeeId);
    }
    const rows = this.db
      .prepare(
        `SELECT lr.*, e.employee_code, e.full_name, e.department, ad.username as approved_by_username
         FROM leave_requests lr
         JOIN employees e ON e.id = lr.employee_id
         LEFT JOIN admins ad ON ad.id = lr.approved_by
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY lr.id DESC`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapLeave(r));
  }

  getApprovedLeaveForEmployeeOnDate(employeeId: number, workDate: string): LeaveRequest | null {
    const row = this.db
      .prepare(
        `SELECT lr.*, e.employee_code, e.full_name, e.department, ad.username as approved_by_username
         FROM leave_requests lr
         JOIN employees e ON e.id = lr.employee_id
         LEFT JOIN admins ad ON ad.id = lr.approved_by
         WHERE lr.employee_id = ? AND lr.approval_status = 'APPROVED'
           AND lr.start_date <= ? AND lr.end_date >= ?
         LIMIT 1`
      )
      .get(employeeId, workDate, workDate) as Record<string, unknown> | undefined;
    return row ? this.mapLeave(row) : null;
  }

  getLeaveRequestById(id: number): LeaveRequest | null {
    const row = this.db
      .prepare(
        `SELECT lr.*, e.employee_code, e.full_name, e.department, ad.username as approved_by_username
         FROM leave_requests lr
         JOIN employees e ON e.id = lr.employee_id
         LEFT JOIN admins ad ON ad.id = lr.approved_by
         WHERE lr.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapLeave(row) : null;
  }

  createLeaveRequest(input: {
    employeeId: number;
    leaveType: LeaveType;
    startDate: string;
    endDate: string;
    reason: string;
    adminNotes?: string | null;
    attachmentName?: string | null;
    attachmentPath?: string | null;
  }): LeaveRequest {
    const res = this.db
      .prepare(
        `INSERT INTO leave_requests (employee_id, leave_type, start_date, end_date, reason, admin_notes, attachment_name, attachment_path)
         VALUES (?, ?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.employeeId,
        input.leaveType,
        input.startDate,
        input.endDate,
        input.reason.trim(),
        input.adminNotes ?? null,
        input.attachmentName ?? null,
        input.attachmentPath ?? null
      );
    return this.getLeaveRequestById(Number(res.lastInsertRowid))!;
  }

  updateLeaveRequest(
    id: number,
    input: Partial<{
      leaveType: LeaveType;
      startDate: string;
      endDate: string;
      reason: string;
      adminNotes: string | null;
      approvalStatus: ApprovalStatus;
      approvedBy: number | null;
    }>
  ): LeaveRequest {
    const cur = this.getLeaveRequestById(id);
    if (!cur) throw new Error('Data cuti tidak ditemukan.');
    this.db
      .prepare(
        `UPDATE leave_requests SET
           leave_type = ?, start_date = ?, end_date = ?, reason = ?,
           admin_notes = ?, approval_status = ?, approved_by = ?
         WHERE id = ?`
      )
      .run(
        input.leaveType ?? cur.leaveType,
        input.startDate ?? cur.startDate,
        input.endDate ?? cur.endDate,
        input.reason !== undefined ? input.reason.trim() : cur.reason,
        input.adminNotes !== undefined ? input.adminNotes : cur.adminNotes,
        input.approvalStatus ?? cur.approvalStatus,
        input.approvedBy !== undefined ? input.approvedBy : cur.approvedBy,
        id
      );
    return this.getLeaveRequestById(id)!;
  }

  deleteLeaveRequest(id: number): void {
    this.db.prepare('DELETE FROM leave_requests WHERE id = ?').run(id);
  }

  // ==================== ATTENDANCE ====================
  private mapAttendance(r: Record<string, unknown>): AttendanceRecord {
    return {
      id: r.id as number,
      employeeId: r.employee_id as number,
      employeeCode: r.employee_code as string,
      fullName: r.full_name as string,
      department: r.department as string,
      position: r.position as string,
      workDate: r.work_date as string,
      checkIn: (r.check_in as string | null) ?? null,
      checkOut: (r.check_out as string | null) ?? null,
      status: r.status as AttendanceStatus,
      lateMinutes: Number(r.late_minutes ?? 0),
      verificationMethod: r.verification_method as VerificationMethod,
      notes: (r.notes as string | null) ?? null,
      createdAt: r.created_at as string,
      updatedAt: r.updated_at as string,
    };
  }

  getAttendanceByEmployeeDate(employeeId: number, workDate: string): AttendanceRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.*, e.employee_code, e.full_name, e.department, e.position
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
         WHERE a.employee_id = ? AND a.work_date = ?`
      )
      .get(employeeId, workDate) as Record<string, unknown> | undefined;
    return row ? this.mapAttendance(row) : null;
  }

  getAttendanceById(id: number): AttendanceRecord | null {
    const row = this.db
      .prepare(
        `SELECT a.*, e.employee_code, e.full_name, e.department, e.position
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
         WHERE a.id = ?`
      )
      .get(id) as Record<string, unknown> | undefined;
    return row ? this.mapAttendance(row) : null;
  }

  listAttendance(filter?: {
    startDate?: string;
    endDate?: string;
    employeeId?: number | null;
    department?: string;
    status?: AttendanceStatus | '';
    search?: string;
    limit?: number;
  }): AttendanceRecord[] {
    const where: string[] = [];
    const params: unknown[] = [];
    if (filter?.startDate) {
      where.push('a.work_date >= ?');
      params.push(filter.startDate);
    }
    if (filter?.endDate) {
      where.push('a.work_date <= ?');
      params.push(filter.endDate);
    }
    if (filter?.employeeId) {
      where.push('a.employee_id = ?');
      params.push(filter.employeeId);
    }
    if (filter?.department && filter.department.trim()) {
      where.push('e.department = ?');
      params.push(filter.department.trim());
    }
    if (filter?.status) {
      where.push('a.status = ?');
      params.push(filter.status);
    }
    if (filter?.search && filter.search.trim()) {
      const q = `%${filter.search.trim()}%`;
      where.push('(e.full_name LIKE ? OR e.employee_code LIKE ?)');
      params.push(q, q);
    }
    const limitClause = filter?.limit ? `LIMIT ${Math.max(1, Math.min(1000, Math.floor(filter.limit)))}` : '';
    const rows = this.db
      .prepare(
        `SELECT a.*, e.employee_code, e.full_name, e.department, e.position
         FROM attendance a
         JOIN employees e ON e.id = a.employee_id
         ${where.length ? 'WHERE ' + where.join(' AND ') : ''}
         ORDER BY a.work_date DESC, COALESCE(a.check_out, a.check_in, a.updated_at) DESC
         ${limitClause}`
      )
      .all(...params) as Array<Record<string, unknown>>;
    return rows.map((r) => this.mapAttendance(r));
  }

  insertCheckIn(input: {
    employeeId: number;
    workDate: string;
    checkIn: string;
    status: AttendanceStatus;
    lateMinutes: number;
    verificationMethod: VerificationMethod;
    notes?: string | null;
  }): AttendanceRecord {
    const res = this.db
      .prepare(
        `INSERT INTO attendance (employee_id, work_date, check_in, status, late_minutes, verification_method, notes)
         VALUES (?, ?, ?, ?, ?, ?, ?)`
      )
      .run(
        input.employeeId,
        input.workDate,
        input.checkIn,
        input.status,
        input.lateMinutes,
        input.verificationMethod,
        input.notes ?? null
      );
    return this.getAttendanceById(Number(res.lastInsertRowid))!;
  }

  updateCheckOut(id: number, checkOut: string): AttendanceRecord {
    this.db
      .prepare("UPDATE attendance SET check_out = ?, updated_at = datetime('now') WHERE id = ?")
      .run(checkOut, id);
    return this.getAttendanceById(id)!;
  }

  correctAttendance(
    id: number,
    patch: {
      checkIn: string | null;
      checkOut: string | null;
      status: AttendanceStatus;
      lateMinutes: number;
      notes: string;
    }
  ): AttendanceRecord {
    this.db
      .prepare(
        `UPDATE attendance SET
           check_in = ?, check_out = ?, status = ?, late_minutes = ?,
           verification_method = 'ADMIN_CORRECTION', notes = ?, updated_at = datetime('now')
         WHERE id = ?`
      )
      .run(patch.checkIn, patch.checkOut, patch.status, patch.lateMinutes, patch.notes, id);
    return this.getAttendanceById(id)!;
  }

  // ==================== BACKUPS ====================
  recordBackup(entry: {
    filePath: string;
    fileSizeBytes: number;
    sha256: string | null;
    encrypted: boolean;
    backupStatus: 'SUCCESS' | 'FAILED';
    notes?: string | null;
  }): BackupEntry {
    const res = this.db
      .prepare(
        `INSERT INTO backup_history (file_path, file_size_bytes, sha256, encrypted, backup_status, notes)
         VALUES (?, ?, ?, ?, ?, ?)`
      )
      .run(
        entry.filePath,
        entry.fileSizeBytes,
        entry.sha256,
        entry.encrypted ? 1 : 0,
        entry.backupStatus,
        entry.notes ?? null
      );
    const r = this.db.prepare('SELECT * FROM backup_history WHERE id = ?').get(Number(res.lastInsertRowid)) as Record<
      string,
      unknown
    >;
    return {
      id: r.id as number,
      filePath: r.file_path as string,
      fileSizeBytes: Number(r.file_size_bytes),
      sha256: (r.sha256 as string | null) ?? null,
      encrypted: Boolean(r.encrypted),
      backupStatus: r.backup_status as 'SUCCESS' | 'FAILED',
      notes: (r.notes as string | null) ?? null,
      createdAt: r.created_at as string,
    };
  }

  listBackups(limit = 50): BackupEntry[] {
    const rows = this.db
      .prepare('SELECT * FROM backup_history ORDER BY id DESC LIMIT ?')
      .all(limit) as Array<Record<string, unknown>>;
    return rows.map((r) => ({
      id: r.id as number,
      filePath: r.file_path as string,
      fileSizeBytes: Number(r.file_size_bytes),
      sha256: (r.sha256 as string | null) ?? null,
      encrypted: Boolean(r.encrypted),
      backupStatus: r.backup_status as 'SUCCESS' | 'FAILED',
      notes: (r.notes as string | null) ?? null,
      createdAt: r.created_at as string,
    }));
  }

  getLastSuccessfulBackup(): BackupEntry | null {
    const r = this.db
      .prepare("SELECT * FROM backup_history WHERE backup_status = 'SUCCESS' ORDER BY id DESC LIMIT 1")
      .get() as Record<string, unknown> | undefined;
    if (!r) return null;
    return {
      id: r.id as number,
      filePath: r.file_path as string,
      fileSizeBytes: Number(r.file_size_bytes),
      sha256: (r.sha256 as string | null) ?? null,
      encrypted: Boolean(r.encrypted),
      backupStatus: r.backup_status as 'SUCCESS' | 'FAILED',
      notes: (r.notes as string | null) ?? null,
      createdAt: r.created_at as string,
    };
  }
}
