import { invoke } from '@tauri-apps/api/core';
import { open, save } from '@tauri-apps/plugin-dialog';

/**
 * Tauri 2 rejects invoke() with plain strings from Rust `Result<_, String>`.
 * Wrapping into real Error objects ensures every UI handler displays the exact error message.
 */
async function call<T>(cmd: string, args?: Record<string, unknown>): Promise<T> {
  try {
    return await invoke<T>(cmd, args);
  } catch (err) {
    if (err instanceof Error) throw err;
    throw new Error(typeof err === 'string' && err.trim() ? err : 'Terjadi kesalahan pada aplikasi.');
  }
}
import type { ElectronAPI } from '../../electron/preload';
import type {
  AppSettings,
  AttendanceActionResult,
  AttendanceRecord,
  AuditLogEntry,
  AuthState,
  BackupEntry,
  DashboardData,
  Employee,
  EmployeeScheduleAssignment,
  FrameAnalyzeResult,
  Holiday,
  LeaveRequest,
  RecognitionResult,
  ReportFilter,
  ReportResult,
  SystemInfo,
  WorkSchedule,
} from '@shared/types';

export const tauriAPI: ElectronAPI & {
  vision: ElectronAPI['vision'] & { unloadModels?: () => Promise<boolean> };
} = {
  auth: {
    getState: () => call<AuthState>('auth_get_state'),
    setup: (username, password) => call<AuthState>('auth_setup', { username, password }),
    login: (username, password) => call<AuthState>('auth_login', { username, password }),
    logout: () => call<AuthState>('auth_logout'),
    changePassword: (currentPassword, newPassword) =>
      call<boolean>('auth_change_password', { currentPassword, newPassword }),
    touchSession: () => call<AuthState>('auth_touch_session'),
  },
  kiosk: {
    getConfig: () => call('kiosk_get_config'),
  },
  vision: {
    getStatus: () => call('vision_get_status'),
    resetLiveness: () => call<boolean>('vision_reset_liveness'),
    unloadModels: () => call<boolean>('vision_unload_models'),
    recognizeAndAttend: (payload) =>
      call<{ recognition: RecognitionResult; attendance: AttendanceActionResult | null }>(
        'vision_recognize_and_attend',
        {
          payload: {
            rgba: Array.from(payload.rgba),
            width: payload.width,
            height: payload.height,
            challenge: payload.challenge,
          },
        }
      ),
  },
  dashboard: {
    getData: () => call<DashboardData>('dashboard_get_data'),
  },
  employees: {
    list: (filter) => call<Employee[]>('employees_list', { filter: filter ?? null }),
    departments: () => call<string[]>('employees_departments'),
    get: async (id) => {
      const all = await call<Employee[]>('employees_list', { filter: null });
      return all.find((e) => e.id === id) ?? null;
    },
    create: (data) => call<Employee>('employees_create', { data }),
    update: (id, data) => call<Employee>('employees_update', { id, data }),
    delete: (id) => call<boolean>('employees_delete', { id }),
  },
  enrollment: {
    analyzeFrame: (payload) =>
      call<FrameAnalyzeResult>('enrollment_analyze_frame', {
        payload: {
          rgba: Array.from(payload.rgba),
          width: payload.width,
          height: payload.height,
        },
      }),
    checkDuplicate: (embedding, excludeEmployeeId) =>
      call('enrollment_check_duplicate', {
        embedding,
        excludeEmployeeId: excludeEmployeeId ?? null,
      }),
    save: (payload) =>
      call<Employee>('enrollment_save', {
        employeeId: payload.employeeId,
        embeddings: payload.embeddings,
        consentConfirmed: payload.consentConfirmed,
        forceReplace: payload.forceReplace ?? false,
      }),
    revoke: (employeeId) => call<{ deleted: number }>('enrollment_revoke', { employeeId }),
  },
  attendance: {
    manualCode: (employeeCode) => call<AttendanceActionResult>('attendance_manual_code', { employeeCode }),
    list: (filter) => call<AttendanceRecord[]>('attendance_list', { filter: filter ?? null }),
    correct: (payload) =>
      call<AttendanceRecord>('attendance_correct', {
        id: payload.id,
        checkIn: payload.checkIn,
        checkOut: payload.checkOut,
        status: payload.status,
        lateMinutes: payload.lateMinutes,
        reason: payload.reason,
      }),
  },
  schedules: {
    list: () => call<WorkSchedule[]>('schedules_list'),
    create: (data) => call<WorkSchedule>('schedules_create', { data }),
    update: async (_id, data) => call<WorkSchedule>('schedules_create', { data }),
    delete: (id) => call<boolean>('schedules_delete', { id }),
    listAssignments: () => call<EmployeeScheduleAssignment[]>('schedules_list_assignments'),
    assign: (payload) =>
      call<number>('schedules_assign', {
        employeeId: payload.employeeId,
        scheduleId: payload.scheduleId,
        effectiveFrom: payload.effectiveFrom,
        effectiveUntil: payload.effectiveUntil ?? null,
      }),
    deleteAssignment: (id) => call<boolean>('schedules_delete_assignment', { id }),
  },
  holidays: {
    list: () => call<Holiday[]>('holidays_list'),
    create: (data) =>
      call<Holiday>('holidays_create', {
        holidayDate: data.holidayDate,
        name: data.name,
        description: data.description ?? null,
      }),
    delete: (id) => call<boolean>('holidays_delete', { id }),
  },
  leave: {
    list: () => call<LeaveRequest[]>('leave_list'),
    create: (payload) =>
      call<LeaveRequest>('leave_create', {
        employeeId: payload.employeeId,
        leaveType: payload.leaveType,
        startDate: payload.startDate,
        endDate: payload.endDate,
        reason: payload.reason,
        adminNotes: payload.adminNotes ?? null,
        attachmentName: payload.attachmentName ?? null,
        attachmentBase64: payload.attachmentBase64 ?? null,
      }),
    update: (id, data) =>
      call<LeaveRequest>('leave_update_status', {
        id,
        approvalStatus: data.approvalStatus ?? 'PENDING',
      }),
    delete: (id) => call<boolean>('leave_delete', { id }),
  },
  reports: {
    preview: (filter: ReportFilter) => call<ReportResult>('reports_preview', { filter }),
    export: async (filter: ReportFilter, format: 'xlsx' | 'csv' | 'pdf') => {
      const extName = format === 'xlsx' ? 'Excel Workbook' : format === 'csv' ? 'CSV (UTF-8)' : 'PDF Document';
      const defaultPath = `Laporan-${filter.type}-${filter.startDate}_${filter.endDate}.${format}`;
      const selected = await save({
        defaultPath,
        filters: [{ name: extName, extensions: [format] }],
      });
      if (!selected) return { canceled: true as const };
      const rowCount = await call<number>('reports_export_to', {
        filter,
        format,
        filePath: selected,
      });
      return { canceled: false as const, filePath: selected, rowCount };
    },
  },
  settings: {
    get: () => call<AppSettings>('settings_get'),
    update: (patch) => call<AppSettings>('settings_update', { patch }),
    selectBackupDir: async () => {
      const selected = await open({ directory: true, multiple: false });
      return typeof selected === 'string' ? selected : null;
    },
  },
  audit: {
    list: () => call<AuditLogEntry[]>('audit_list'),
  },
  system: {
    getInfo: () => call<SystemInfo>('system_get_info'),
  },
  backup: {
    list: () => call<BackupEntry[]>('backup_list'),
    create: (payload) =>
      call<BackupEntry>('backup_create', {
        customPassword: payload?.customPassword ?? null,
        notes: payload?.notes ?? null,
      }),
    pickFile: async () => {
      const selected = await open({
        multiple: false,
        filters: [{ name: 'Wildan Face Backup', extensions: ['wfabak'] }],
      });
      return typeof selected === 'string' ? selected : null;
    },
    validate: (filePath, customPassword) =>
      call('backup_validate', {
        filePath,
        customPassword: customPassword ?? null,
      }),
    restore: (filePath, customPassword) =>
      call<boolean>('backup_restore', {
        filePath,
        customPassword: customPassword ?? null,
      }),
  },
  privacy: {
    runRetentionCleanup: () => call<{ removed: number }>('privacy_run_retention_cleanup'),
  },
};
