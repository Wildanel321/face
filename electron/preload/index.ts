import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppSettings,
  AttendanceActionResult,
  AttendanceRecord,
  AttendanceStatus,
  AuditLogEntry,
  AuthState,
  BackupEntry,
  DashboardData,
  Employee,
  EmployeeInput,
  EmployeeScheduleAssignment,
  FrameAnalyzeResult,
  Holiday,
  LeaveRequest,
  LeaveType,
  RecognitionResult,
  ReportFilter,
  ReportResult,
  SystemInfo,
  WorkSchedule,
} from '../shared/types';

type ApiResponse<T> = { ok: true; data: T } | { ok: false; error: string };

async function call<T>(channel: string, ...args: unknown[]): Promise<T> {
  const res = (await ipcRenderer.invoke(channel, ...args)) as ApiResponse<T>;
  if (!res.ok) {
    throw new Error(res.error);
  }
  return res.data;
}

const api = {
  auth: {
    getState: () => call<AuthState>('auth:getState'),
    setup: (username: string, password: string) => call<AuthState>('auth:setup', { username, password }),
    login: (username: string, password: string) => call<AuthState>('auth:login', { username, password }),
    logout: () => call<AuthState>('auth:logout'),
    changePassword: (currentPassword: string, newPassword: string) =>
      call<boolean>('auth:changePassword', { currentPassword, newPassword }),
    touchSession: () => call<AuthState>('auth:touchSession'),
  },
  kiosk: {
    getConfig: () =>
      call<{
        appName: string;
        language: 'id' | 'en';
        dateFormat: string;
        timeFormat: '24h' | '12h';
        theme: 'dark' | 'midnight';
        cameraDeviceId: string;
        cameraResolution: '640x480' | '1280x720' | '1920x1080';
        cameraMirror: boolean;
        livenessMode: 'PASSIVE' | 'ACTIVE_CHALLENGE' | 'COMBINED';
        inferenceIntervalMs: number;
        nonBiometricPinEnabled: boolean;
        modelsLoaded: boolean;
      }>('kiosk:getConfig'),
  },
  vision: {
    getStatus: () => call<{ loaded: boolean; error: string | null; templateCount: number }>('vision:getStatus'),
    resetLiveness: () => call<boolean>('vision:resetLiveness'),
    recognizeAndAttend: (payload: {
      rgba: Uint8Array;
      width: number;
      height: number;
      challenge?: { type: 'BLINK' | 'TURN_LEFT' | 'TURN_RIGHT'; completed?: boolean };
    }) =>
      call<{ recognition: RecognitionResult; attendance: AttendanceActionResult | null }>(
        'vision:recognizeAndAttend',
        payload
      ),
  },
  dashboard: {
    getData: () => call<DashboardData>('dashboard:getData'),
  },
  employees: {
    list: (filter?: {
      search?: string;
      department?: string;
      status?: 'ACTIVE' | 'INACTIVE' | '';
      sortBy?: 'full_name' | 'employee_code' | 'department' | 'joined_at' | 'created_at';
      sortDir?: 'ASC' | 'DESC';
    }) => call<Employee[]>('employees:list', filter),
    departments: () => call<string[]>('employees:departments'),
    get: (id: number) => call<Employee | null>('employees:get', id),
    create: (data: EmployeeInput) => call<Employee>('employees:create', data),
    update: (id: number, data: Partial<EmployeeInput>) => call<Employee>('employees:update', { id, data }),
    delete: (id: number) => call<boolean>('employees:delete', id),
  },
  enrollment: {
    analyzeFrame: (payload: { rgba: Uint8Array; width: number; height: number }) =>
      call<FrameAnalyzeResult>('enrollment:analyzeFrame', payload),
    checkDuplicate: (embedding: number[], excludeEmployeeId?: number) =>
      call<{ employee: { employeeId: number; employeeCode: string; fullName: string } | null; similarity: number }>(
        'enrollment:checkDuplicate',
        { embedding, excludeEmployeeId }
      ),
    save: (payload: { employeeId: number; embeddings: number[][]; consentConfirmed: true; forceReplace?: boolean }) =>
      call<Employee>('enrollment:save', payload),
    revoke: (employeeId: number) => call<{ deleted: number }>('enrollment:revoke', employeeId),
  },
  attendance: {
    manualCode: (employeeCode: string) => call<AttendanceActionResult>('attendance:manualCode', { employeeCode }),
    list: (filter?: {
      startDate?: string;
      endDate?: string;
      employeeId?: number | null;
      department?: string;
      status?: AttendanceStatus | '';
      search?: string;
      limit?: number;
    }) => call<AttendanceRecord[]>('attendance:list', filter),
    correct: (payload: {
      id: number;
      checkIn: string | null;
      checkOut: string | null;
      status: AttendanceStatus;
      lateMinutes: number;
      reason: string;
    }) => call<AttendanceRecord>('attendance:correct', payload),
  },
  schedules: {
    list: () => call<WorkSchedule[]>('schedules:list'),
    create: (data: Omit<WorkSchedule, 'id' | 'createdAt'>) => call<WorkSchedule>('schedules:create', data),
    update: (id: number, data: Partial<Omit<WorkSchedule, 'id' | 'createdAt'>>) =>
      call<WorkSchedule>('schedules:update', { id, data }),
    delete: (id: number) => call<boolean>('schedules:delete', id),
    listAssignments: () => call<EmployeeScheduleAssignment[]>('schedules:listAssignments'),
    assign: (payload: { employeeId: number; scheduleId: number; effectiveFrom: string; effectiveUntil?: string | null }) =>
      call<number>('schedules:assign', payload),
    deleteAssignment: (id: number) => call<boolean>('schedules:deleteAssignment', id),
  },
  holidays: {
    list: () => call<Holiday[]>('holidays:list'),
    create: (data: Omit<Holiday, 'id'>) => call<Holiday>('holidays:create', data),
    delete: (id: number) => call<boolean>('holidays:delete', id),
  },
  leave: {
    list: () => call<LeaveRequest[]>('leave:list'),
    create: (payload: {
      employeeId: number;
      leaveType: LeaveType;
      startDate: string;
      endDate: string;
      reason: string;
      adminNotes?: string | null;
      attachmentName?: string | null;
      attachmentBase64?: string | null;
    }) => call<LeaveRequest>('leave:create', payload),
    update: (
      id: number,
      data: Partial<{
        leaveType: LeaveType;
        startDate: string;
        endDate: string;
        reason: string;
        adminNotes: string | null;
        approvalStatus: 'PENDING' | 'APPROVED' | 'REJECTED';
      }>
    ) => call<LeaveRequest>('leave:update', { id, data }),
    delete: (id: number) => call<boolean>('leave:delete', id),
  },
  reports: {
    preview: (filter: ReportFilter) => call<ReportResult>('reports:preview', filter),
    export: (filter: ReportFilter, format: 'xlsx' | 'csv' | 'pdf') =>
      call<{ canceled: true } | { canceled: false; filePath: string; rowCount: number }>('reports:export', {
        filter,
        format,
      }),
  },
  settings: {
    get: () => call<AppSettings>('settings:get'),
    update: (patch: Partial<AppSettings>) => call<AppSettings>('settings:update', patch),
    selectBackupDir: () => call<string | null>('settings:selectBackupDir'),
  },
  audit: {
    list: () => call<AuditLogEntry[]>('audit:list'),
  },
  system: {
    getInfo: () => call<SystemInfo>('system:getInfo'),
  },
  backup: {
    list: () => call<BackupEntry[]>('backup:list'),
    create: (payload?: { customPassword?: string; notes?: string }) => call<BackupEntry>('backup:create', payload),
    pickFile: () => call<string | null>('backup:pickFile'),
    validate: (filePath: string, customPassword?: string) =>
      call<{ ok: boolean; error?: string; tableCount?: number; sha256?: string }>('backup:validate', {
        filePath,
        customPassword,
      }),
    restore: (filePath: string, customPassword?: string) =>
      call<boolean>('backup:restore', { filePath, customPassword }),
  },
  privacy: {
    runRetentionCleanup: () => call<{ removed: number }>('privacy:runRetentionCleanup'),
  },
};

export type ElectronAPI = typeof api;

contextBridge.exposeInMainWorld('wfaAPI', api);
