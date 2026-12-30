import fs from 'node:fs';
import path from 'node:path';
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import type { AppSettings, SystemInfo } from '../../shared/types';
import { getDirectorySizeBytes, type AppPaths } from '../paths';
import { logger } from '../logger';
import type { KeyManager } from '../crypto/keyManager';
import type { EncryptedDatabase } from '../db/database';
import { Repositories } from '../db/repositories';
import { AuthService } from '../services/authService';
import { AttendanceService } from '../services/attendanceService';
import { DashboardService } from '../services/dashboardService';
import { BackupService } from '../services/backupService';
import { ExportService } from '../services/exportService';
import { SFACE_MODEL_VERSION } from '../vision/engine';
import type { VisionWorkerClient } from '../vision/workerClient';
import {
  assignScheduleSchema,
  attendanceCorrectionSchema,
  attendanceFilterSchema,
  backupCreateSchema,
  changePasswordSchema,
  checkDuplicateSchema,
  employeeCreateSchema,
  employeeFilterSchema,
  employeeUpdateSchema,
  exportReportSchema,
  framePayloadSchema,
  holidayCreateSchema,
  idSchema,
  leaveCreateSchema,
  leaveUpdateSchema,
  loginSchema,
  manualCodeAttendanceSchema,
  reportFilterSchema,
  restoreBackupSchema,
  saveEnrollmentSchema,
  scheduleSchema,
  scheduleUpdateSchema,
  settingsUpdateSchema,
  setupAdminSchema,
} from './schemas';

export interface AppContext {
  paths: AppPaths;
  keyManager: KeyManager;
  encDb: EncryptedDatabase;
  repos: Repositories;
  auth: AuthService;
  attendance: AttendanceService;
  dashboard: DashboardService;
  backup: BackupService;
  exporter: ExportService;
  vision: VisionWorkerClient;
  getWindow: () => BrowserWindow | null;
  refreshTemplateCache: () => Promise<void>;
}

function wrapHandler<T>(fn: (...args: unknown[]) => Promise<T> | T) {
  return async (_event: Electron.IpcMainInvokeEvent, ...args: unknown[]) => {
    try {
      const data = await fn(...args);
      return { ok: true as const, data };
    } catch (err) {
      const message = err instanceof Error ? err.message : 'Terjadi kesalahan internal.';
      return { ok: false as const, error: message };
    }
  };
}

function readModelManifest(modelsDir: string): {
  detector: { name: string; license: string; sha256: string };
  recognizer: { name: string; license: string; sha256: string };
} {
  const fallback = {
    detector: { name: 'YuNet Face Detector (2023mar)', license: 'MIT', sha256: '8F2383E4DD3CFBB4553EA8718107FC0423210DC964F9F4280604804ED2552FA4' },
    recognizer: { name: 'SFace Face Recognizer (2021dec)', license: 'Apache-2.0', sha256: '0BA9FBFA01B5270C96627C4EF784DA859931E02F04419C829E83484087C34E79' },
  };
  try {
    const manifestPath = path.join(modelsDir, 'MODEL_MANIFEST.json');
    if (!fs.existsSync(manifestPath)) return fallback;
    const raw = JSON.parse(fs.readFileSync(manifestPath, 'utf8')) as {
      models?: Array<{ role: string; name: string; license: string; sha256: string }>;
    };
    const det = raw.models?.find((m) => m.role === 'face-detection');
    const rec = raw.models?.find((m) => m.role === 'face-recognition');
    return {
      detector: det ? { name: det.name, license: det.license, sha256: det.sha256 } : fallback.detector,
      recognizer: rec ? { name: rec.name, license: rec.license, sha256: rec.sha256 } : fallback.recognizer,
    };
  } catch {
    return fallback;
  }
}

export function registerIpcHandlers(ctx: AppContext): void {
  const getSettings = (): AppSettings => ctx.repos.getSettings(ctx.paths.backupsDir);

  // ==================== AUTH (Public endpoints for setup/login) ====================
  ipcMain.handle('auth:getState', wrapHandler(() => ctx.auth.getAuthState()));

  ipcMain.handle(
    'auth:setup',
    wrapHandler((raw) => {
      const input = setupAdminSchema.parse(raw);
      return ctx.auth.setupInitialAdmin(input.username, input.password);
    })
  );

  ipcMain.handle(
    'auth:login',
    wrapHandler((raw) => {
      const input = loginSchema.parse(raw);
      return ctx.auth.login(input.username, input.password);
    })
  );

  ipcMain.handle('auth:logout', wrapHandler(() => ctx.auth.logout()));

  ipcMain.handle(
    'auth:changePassword',
    wrapHandler(async (raw) => {
      const input = changePasswordSchema.parse(raw);
      await ctx.auth.changePassword(input.currentPassword, input.newPassword);
      return true;
    })
  );

  ipcMain.handle(
    'auth:touchSession',
    wrapHandler(() => {
      ctx.auth.touchSession();
      return ctx.auth.getAuthState();
    })
  );

  // ==================== KIOSK SETTINGS (Safe non-sensitive subset) ====================
  ipcMain.handle(
    'kiosk:getConfig',
    wrapHandler(() => {
      const s = getSettings();
      return {
        appName: s.appName,
        language: s.language,
        dateFormat: s.dateFormat,
        timeFormat: s.timeFormat,
        theme: s.theme,
        cameraDeviceId: s.cameraDeviceId,
        cameraResolution: s.cameraResolution,
        cameraMirror: s.cameraMirror,
        livenessMode: s.livenessMode,
        inferenceIntervalMs: s.inferenceIntervalMs,
        nonBiometricPinEnabled: s.nonBiometricPinEnabled,
        modelsLoaded: ctx.vision.isLoaded(),
      };
    })
  );

  // ==================== ATTENDANCE KIOSK (Offline recognition & check-in/out) ====================
  ipcMain.handle(
    'vision:getStatus',
    wrapHandler(() => ctx.vision.getStatus())
  );

  ipcMain.handle(
    'vision:resetLiveness',
    wrapHandler(async () => {
      await ctx.vision.resetLiveness();
      return true;
    })
  );

  ipcMain.handle(
    'vision:recognizeAndAttend',
    wrapHandler(async (raw) => {
      const payload = framePayloadSchema.parse(raw);
      const s = getSettings();
      const rec = await ctx.vision.recognizeFrame(payload.rgba, payload.width, payload.height, {
        threshold: s.recognitionThreshold,
        minFaceWidthRatio: s.minFaceWidthRatio,
        minBlurScore: s.minBlurScore,
        minBrightness: s.minBrightness,
        maxBrightness: s.maxBrightness,
        livenessMode: s.livenessMode,
      }, payload.challenge);

      if (rec.state !== 'MATCH_FOUND' || !rec.matchedEmployee) {
        return { recognition: rec, attendance: null };
      }

      const attendance = ctx.attendance.recordAttendance(rec.matchedEmployee.id, 'FACE', rec.similarity);
      return { recognition: rec, attendance };
    })
  );

  ipcMain.handle(
    'attendance:manualCode',
    wrapHandler((raw) => {
      const s = getSettings();
      if (!s.nonBiometricPinEnabled) {
        throw new Error('Absensi kode non-biometrik sedang dinonaktifkan oleh administrator.');
      }
      const input = manualCodeAttendanceSchema.parse(raw);
      const emp = ctx.repos.getEmployeeByCode(input.employeeCode);
      if (!emp) {
        return {
          success: false,
          action: 'NONE' as const,
          code: 'UNKNOWN_PERSON' as const,
          message: `Kode karyawan "${input.employeeCode}" tidak ditemukan.`,
        };
      }
      const result = ctx.attendance.recordAttendance(emp.id, 'MANUAL_CODE', null);
      ctx.repos.logAudit({
        adminId: ctx.auth.getActiveSession()?.adminId ?? null,
        action: 'NON_BIOMETRIC_ATTENDANCE',
        entityType: 'attendance',
        entityId: emp.id,
        newValue: { employeeCode: emp.employeeCode, code: result.code },
      });
      return result;
    })
  );

  // ==================== DASHBOARD (Admin) ====================
  ipcMain.handle(
    'dashboard:getData',
    wrapHandler(() => {
      ctx.auth.requireAdmin();
      return ctx.dashboard.getDashboardData();
    })
  );

  // ==================== EMPLOYEES (Admin) ====================
  ipcMain.handle(
    'employees:list',
    wrapHandler((raw) => {
      ctx.auth.requireAdmin();
      const filter = employeeFilterSchema.parse(raw);
      return ctx.repos.listEmployees(filter);
    })
  );

  ipcMain.handle(
    'employees:departments',
    wrapHandler(() => {
      ctx.auth.requireAdmin();
      return ctx.repos.listDepartments();
    })
  );

  ipcMain.handle(
    'employees:get',
    wrapHandler((raw) => {
      ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      return ctx.repos.getEmployeeById(id);
    })
  );

  ipcMain.handle(
    'employees:create',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const input = employeeCreateSchema.parse(raw);
      const existing = ctx.repos.getEmployeeByCode(input.employeeCode);
      if (existing) {
        throw new Error(`Kode karyawan "${input.employeeCode}" sudah digunakan.`);
      }
      const emp = ctx.repos.createEmployee(input);
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'EMPLOYEE_CREATED',
        entityType: 'employee',
        entityId: emp.id,
        newValue: { employeeCode: emp.employeeCode, fullName: emp.fullName, department: emp.department },
      });
      return emp;
    })
  );

  ipcMain.handle(
    'employees:update',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const { id, data } = employeeUpdateSchema.parse(raw);
      const oldEmp = ctx.repos.getEmployeeById(id);
      if (!oldEmp) throw new Error('Karyawan tidak ditemukan.');
      if (data.employeeCode && data.employeeCode.toUpperCase() !== oldEmp.employeeCode.toUpperCase()) {
        const dup = ctx.repos.getEmployeeByCode(data.employeeCode);
        if (dup) throw new Error(`Kode karyawan "${data.employeeCode}" sudah digunakan.`);
      }
      const updated = ctx.repos.updateEmployee(id, data);
      await ctx.refreshTemplateCache();
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'EMPLOYEE_UPDATED',
        entityType: 'employee',
        entityId: id,
        oldValue: { fullName: oldEmp.fullName, department: oldEmp.department, status: oldEmp.employmentStatus },
        newValue: { fullName: updated.fullName, department: updated.department, status: updated.employmentStatus },
      });
      return updated;
    })
  );

  ipcMain.handle(
    'employees:delete',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      const emp = ctx.repos.getEmployeeById(id);
      if (!emp) throw new Error('Karyawan tidak ditemukan.');
      ctx.repos.deleteEmployee(id);
      await ctx.refreshTemplateCache();
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'EMPLOYEE_DELETED',
        entityType: 'employee',
        entityId: id,
        oldValue: { employeeCode: emp.employeeCode, fullName: emp.fullName, hadBiometric: emp.hasFaceTemplate },
      });
      return true;
    })
  );

  // ==================== FACE ENROLLMENT (Admin) ====================
  ipcMain.handle(
    'enrollment:analyzeFrame',
    wrapHandler(async (raw) => {
      ctx.auth.requireAdmin();
      const payload = framePayloadSchema.parse(raw);
      const s = getSettings();
      return ctx.vision.analyzeFrameForEnrollment(payload.rgba, payload.width, payload.height, {
        minFaceWidthRatio: s.minFaceWidthRatio,
        minBlurScore: s.minBlurScore,
        minBrightness: s.minBrightness,
        maxBrightness: s.maxBrightness,
      });
    })
  );

  ipcMain.handle(
    'enrollment:checkDuplicate',
    wrapHandler(async (raw) => {
      ctx.auth.requireAdmin();
      const input = checkDuplicateSchema.parse(raw);
      const s = getSettings();
      return ctx.vision.matchEmbedding(input.embedding, s.recognitionThreshold, input.excludeEmployeeId);
    })
  );

  ipcMain.handle(
    'enrollment:save',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const input = saveEnrollmentSchema.parse(raw);
      const emp = ctx.repos.getEmployeeById(input.employeeId);
      if (!emp) throw new Error('Karyawan tidak ditemukan.');

      // Duplicate biometric enrollment check against other employees
      const s = getSettings();
      if (!input.forceReplace) {
        for (const emb of input.embeddings) {
          const match = await ctx.vision.matchEmbedding(emb, Math.max(s.recognitionThreshold, 0.45), input.employeeId);
          if (match.employee) {
            throw new Error(
              `DUPLICATE_FACE: Wajah ini sangat mirip (${(match.similarity * 100).toFixed(1)}%) dengan karyawan terdaftar: ${match.employee.fullName} (${match.employee.employeeCode}).`
            );
          }
        }
      }

      const encryptedBlobs = input.embeddings.map((emb) => ctx.keyManager.encryptEmbedding(emb));
      ctx.repos.replaceFaceTemplates(input.employeeId, encryptedBlobs, SFACE_MODEL_VERSION);
      await ctx.refreshTemplateCache();
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: emp.hasFaceTemplate ? 'BIOMETRIC_REPLACED' : 'BIOMETRIC_ENROLLED',
        entityType: 'face_template',
        entityId: input.employeeId,
        newValue: {
          employeeCode: emp.employeeCode,
          sampleCount: encryptedBlobs.length,
          modelVersion: SFACE_MODEL_VERSION,
          consentConfirmed: true,
        },
      });
      return ctx.repos.getEmployeeById(input.employeeId);
    })
  );

  ipcMain.handle(
    'enrollment:revoke',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      const emp = ctx.repos.getEmployeeById(id);
      if (!emp) throw new Error('Karyawan tidak ditemukan.');
      const deleted = ctx.repos.revokeFaceTemplates(id);
      await ctx.refreshTemplateCache();
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'BIOMETRIC_REVOKED',
        entityType: 'face_template',
        entityId: id,
        oldValue: { employeeCode: emp.employeeCode, templateCount: deleted },
      });
      return { deleted };
    })
  );

  // ==================== ATTENDANCE HISTORY (Admin) ====================
  ipcMain.handle(
    'attendance:list',
    wrapHandler((raw) => {
      ctx.auth.requireAdmin();
      const filter = attendanceFilterSchema.parse(raw);
      return ctx.repos.listAttendance(filter);
    })
  );

  ipcMain.handle(
    'attendance:correct',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const input = attendanceCorrectionSchema.parse(raw);
      return ctx.attendance.manualCorrection(session.adminId, input.id, {
        checkIn: input.checkIn,
        checkOut: input.checkOut,
        status: input.status,
        lateMinutes: input.lateMinutes,
        reason: input.reason,
      });
    })
  );

  // ==================== WORK SCHEDULES & HOLIDAYS (Admin) ====================
  ipcMain.handle('schedules:list', wrapHandler(() => { ctx.auth.requireAdmin(); return ctx.repos.listSchedules(); }));

  ipcMain.handle(
    'schedules:create',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const input = scheduleSchema.parse(raw);
      const sched = ctx.repos.createSchedule({
        ...input,
        breakStart: input.breakStart ?? null,
        breakEnd: input.breakEnd ?? null,
      });
      ctx.repos.logAudit({ adminId: session.adminId, action: 'SCHEDULE_CREATED', entityType: 'work_schedule', entityId: sched.id, newValue: sched });
      return sched;
    })
  );

  ipcMain.handle(
    'schedules:update',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const { id, data } = scheduleUpdateSchema.parse(raw);
      const updated = ctx.repos.updateSchedule(id, data);
      ctx.repos.logAudit({ adminId: session.adminId, action: 'SCHEDULE_UPDATED', entityType: 'work_schedule', entityId: id, newValue: data });
      return updated;
    })
  );

  ipcMain.handle(
    'schedules:delete',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      ctx.repos.deleteSchedule(id);
      ctx.repos.logAudit({ adminId: session.adminId, action: 'SCHEDULE_DELETED', entityType: 'work_schedule', entityId: id });
      return true;
    })
  );

  ipcMain.handle('schedules:listAssignments', wrapHandler(() => { ctx.auth.requireAdmin(); return ctx.repos.listEmployeeScheduleAssignments(); }));

  ipcMain.handle(
    'schedules:assign',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const input = assignScheduleSchema.parse(raw);
      const id = ctx.repos.assignEmployeeSchedule(input);
      ctx.repos.logAudit({ adminId: session.adminId, action: 'SCHEDULE_ASSIGNED', entityType: 'employee_schedule', entityId: id, newValue: input });
      return id;
    })
  );

  ipcMain.handle(
    'schedules:deleteAssignment',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      ctx.repos.deleteEmployeeScheduleAssignment(id);
      ctx.repos.logAudit({ adminId: session.adminId, action: 'SCHEDULE_ASSIGNMENT_DELETED', entityType: 'employee_schedule', entityId: id });
      return true;
    })
  );

  ipcMain.handle('holidays:list', wrapHandler(() => { ctx.auth.requireAdmin(); return ctx.repos.listHolidays(); }));

  ipcMain.handle(
    'holidays:create',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const input = holidayCreateSchema.parse(raw);
      const h = ctx.repos.createHoliday({
        holidayDate: input.holidayDate,
        name: input.name,
        description: input.description ?? null,
      });
      ctx.repos.logAudit({ adminId: session.adminId, action: 'HOLIDAY_CREATED', entityType: 'holiday', entityId: h.id, newValue: h });
      return h;
    })
  );

  ipcMain.handle(
    'holidays:delete',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      ctx.repos.deleteHoliday(id);
      ctx.repos.logAudit({ adminId: session.adminId, action: 'HOLIDAY_DELETED', entityType: 'holiday', entityId: id });
      return true;
    })
  );

  // ==================== LEAVE MANAGEMENT (Admin) ====================
  ipcMain.handle('leave:list', wrapHandler(() => { ctx.auth.requireAdmin(); return ctx.repos.listLeaveRequests(); }));

  ipcMain.handle(
    'leave:create',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const input = leaveCreateSchema.parse(raw);
      if (input.endDate < input.startDate) {
        throw new Error('Tanggal selesai tidak boleh sebelum tanggal mulai.');
      }
      let attachmentPath: string | null = null;
      let safeName: string | null = null;
      if (input.attachmentName && input.attachmentBase64) {
        safeName = path.basename(input.attachmentName).replace(/[^a-zA-Z0-9._-]/g, '_');
        attachmentPath = path.join(ctx.paths.attachmentsDir, `${Date.now()}-${safeName}`);
        fs.writeFileSync(attachmentPath, Buffer.from(input.attachmentBase64, 'base64'));
      }
      const created = ctx.repos.createLeaveRequest({
        employeeId: input.employeeId,
        leaveType: input.leaveType,
        startDate: input.startDate,
        endDate: input.endDate,
        reason: input.reason,
        adminNotes: input.adminNotes ?? null,
        attachmentName: safeName,
        attachmentPath,
      });
      ctx.repos.logAudit({ adminId: session.adminId, action: 'LEAVE_CREATED', entityType: 'leave_request', entityId: created.id, newValue: { employeeId: created.employeeId, leaveType: created.leaveType, startDate: created.startDate, endDate: created.endDate } });
      return created;
    })
  );

  ipcMain.handle(
    'leave:update',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const { id, data } = leaveUpdateSchema.parse(raw);
      const oldRec = ctx.repos.getLeaveRequestById(id);
      if (!oldRec) throw new Error('Data cuti tidak ditemukan.');
      const updated = ctx.repos.updateLeaveRequest(id, {
        ...data,
        approvedBy: data.approvalStatus === 'APPROVED' || data.approvalStatus === 'REJECTED' ? session.adminId : oldRec.approvedBy,
      });
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'LEAVE_UPDATED',
        entityType: 'leave_request',
        entityId: id,
        oldValue: { status: oldRec.approvalStatus, startDate: oldRec.startDate, endDate: oldRec.endDate },
        newValue: { status: updated.approvalStatus, startDate: updated.startDate, endDate: updated.endDate },
      });
      return updated;
    })
  );

  ipcMain.handle(
    'leave:delete',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const id = idSchema.parse(raw);
      ctx.repos.deleteLeaveRequest(id);
      ctx.repos.logAudit({ adminId: session.adminId, action: 'LEAVE_DELETED', entityType: 'leave_request', entityId: id });
      return true;
    })
  );

  // ==================== REPORTS & EXPORT (Admin) ====================
  ipcMain.handle(
    'reports:preview',
    wrapHandler((raw) => {
      ctx.auth.requireAdmin();
      const filter = reportFilterSchema.parse(raw);
      return ctx.exporter.buildReport(filter);
    })
  );

  ipcMain.handle(
    'reports:export',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const { filter, format } = exportReportSchema.parse(raw);
      const report = ctx.exporter.buildReport(filter);
      const win = ctx.getWindow();
      const extMap = {
        xlsx: { name: 'Excel Workbook', extensions: ['xlsx'] },
        csv: { name: 'CSV (UTF-8)', extensions: ['csv'] },
        pdf: { name: 'PDF Document', extensions: ['pdf'] },
      };
      const defaultName = `Laporan-${filter.type}-${filter.startDate}_${filter.endDate}.${format}`;
      const dialogRes = win
        ? await dialog.showSaveDialog(win, { defaultPath: defaultName, filters: [extMap[format]] })
        : await dialog.showSaveDialog({ defaultPath: defaultName, filters: [extMap[format]] });
      if (dialogRes.canceled || !dialogRes.filePath) {
        return { canceled: true as const };
      }

      if (format === 'csv') ctx.exporter.exportCSV(report, dialogRes.filePath);
      else if (format === 'xlsx') await ctx.exporter.exportXLSX(report, dialogRes.filePath);
      else await ctx.exporter.exportPDF(report, dialogRes.filePath);

      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'REPORT_EXPORTED',
        entityType: 'report',
        entityId: filter.type,
        newValue: { format, rows: report.rows.length, file: path.basename(dialogRes.filePath) },
      });
      return { canceled: false as const, filePath: dialogRes.filePath, rowCount: report.rows.length };
    })
  );

  // ==================== SETTINGS, SYSTEM & AUDIT (Admin) ====================
  ipcMain.handle('settings:get', wrapHandler(() => { ctx.auth.requireAdmin(); return getSettings(); }));

  ipcMain.handle(
    'settings:update',
    wrapHandler((raw) => {
      const session = ctx.auth.requireAdmin();
      const patch = settingsUpdateSchema.parse(raw);
      const oldSettings = getSettings();
      ctx.repos.updateSettings(patch);
      const nextSettings = getSettings();
      if (patch.recognitionThreshold !== undefined && patch.recognitionThreshold !== oldSettings.recognitionThreshold) {
        ctx.repos.logAudit({
          adminId: session.adminId,
          action: 'THRESHOLD_CHANGED',
          entityType: 'settings',
          entityId: 'recognitionThreshold',
          oldValue: oldSettings.recognitionThreshold,
          newValue: patch.recognitionThreshold,
        });
      } else {
        ctx.repos.logAudit({
          adminId: session.adminId,
          action: 'SETTINGS_UPDATED',
          entityType: 'settings',
          newValue: patch,
        });
      }
      ctx.backup.startAutoBackup();
      return nextSettings;
    })
  );

  ipcMain.handle(
    'settings:selectBackupDir',
    wrapHandler(async () => {
      ctx.auth.requireAdmin();
      const win = ctx.getWindow();
      const res = win
        ? await dialog.showOpenDialog(win, { properties: ['openDirectory', 'createDirectory'] })
        : await dialog.showOpenDialog({ properties: ['openDirectory', 'createDirectory'] });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    })
  );

  ipcMain.handle('audit:list', wrapHandler(() => { ctx.auth.requireAdmin(); return ctx.repos.listAuditLogs(150); }));

  ipcMain.handle(
    'system:getInfo',
    wrapHandler((): SystemInfo => {
      ctx.auth.requireAdmin();
      const s = getSettings();
      const manifest = readModelManifest(ctx.paths.bundledModelsDir);
      let dbSize = 0;
      try {
        dbSize = fs.statSync(ctx.paths.databasePath).size;
      } catch {
        dbSize = 0;
      }
      let freeBytes: number | null = null;
      try {
        const statfs = fs.statfsSync(ctx.paths.dataDir);
        freeBytes = Number(statfs.bavail) * Number(statfs.bsize);
      } catch {
        freeBytes = null;
      }
      const lastBackup = ctx.repos.getLastSuccessfulBackup();
      return {
        appVersion: app.getVersion(),
        buildNumber: '20261229.1',
        electronVersion: process.versions.electron,
        nodeVersion: process.versions.node,
        platform: process.platform,
        arch: process.arch,
        dataDir: ctx.paths.dataDir,
        databasePath: ctx.paths.databasePath,
        databaseSizeBytes: dbSize,
        backupDir: s.backupDir || ctx.paths.backupsDir,
        logsDir: ctx.paths.logsDir,
        modelsDir: ctx.paths.bundledModelsDir,
        modelsLoaded: ctx.vision.isLoaded(),
        detectorModel: { ...manifest.detector, loaded: ctx.vision.isLoaded() },
        recognizerModel: { ...manifest.recognizer, loaded: ctx.vision.isLoaded() },
        encryptionStatus: ctx.encDb.getEncryptionStatus(),
        dpapiAvailable: ctx.keyManager.isDpapiAvailable(),
        lastBackupAt: lastBackup?.createdAt ?? null,
        totalDiskFreeBytes: freeBytes,
        storageUsageBytes: getDirectorySizeBytes(ctx.paths.dataDir),
      };
    })
  );

  // ==================== BACKUP & RESTORE (Admin) ====================
  ipcMain.handle('backup:list', wrapHandler(() => { ctx.auth.requireAdmin(); return ctx.repos.listBackups(50); }));

  ipcMain.handle(
    'backup:create',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const input = backupCreateSchema.parse(raw);
      return ctx.backup.createBackup(session.adminId, input?.customPassword, input?.notes);
    })
  );

  ipcMain.handle(
    'backup:pickFile',
    wrapHandler(async () => {
      ctx.auth.requireAdmin();
      const win = ctx.getWindow();
      const res = win
        ? await dialog.showOpenDialog(win, {
            properties: ['openFile'],
            filters: [{ name: 'Wildan Face Backup', extensions: ['wfabak'] }],
          })
        : await dialog.showOpenDialog({
            properties: ['openFile'],
            filters: [{ name: 'Wildan Face Backup', extensions: ['wfabak'] }],
          });
      if (res.canceled || res.filePaths.length === 0) return null;
      return res.filePaths[0];
    })
  );

  ipcMain.handle(
    'backup:validate',
    wrapHandler((raw) => {
      ctx.auth.requireAdmin();
      const input = restoreBackupSchema.parse(raw);
      return ctx.backup.validateBackupFile(input.filePath, input.customPassword);
    })
  );

  ipcMain.handle(
    'backup:restore',
    wrapHandler(async (raw) => {
      const session = ctx.auth.requireAdmin();
      const input = restoreBackupSchema.parse(raw);
      await ctx.backup.restoreBackup(session.adminId, input.filePath, input.customPassword);
      // Rebind all DB-backed services to the freshly reopened connection while keeping session active
      const newRepos = new Repositories(ctx.encDb.instance);
      ctx.repos = newRepos;
      ctx.auth.setRepositories(newRepos);
      ctx.attendance = new AttendanceService(ctx.encDb.instance, newRepos, getSettings);
      ctx.dashboard = new DashboardService(ctx.encDb.instance, newRepos, app.getVersion(), () => ({
        modelsLoaded: ctx.vision.isLoaded(),
        encryptionStatus: ctx.encDb.getEncryptionStatus(),
      }));
      ctx.exporter = new ExportService(newRepos);
      await ctx.refreshTemplateCache();
      logger.info('IPC', 'Backup restored and services rebound');
      return true;
    })
  );

  ipcMain.handle(
    'privacy:runRetentionCleanup',
    wrapHandler(async () => {
      const session = ctx.auth.requireAdmin();
      const s = getSettings();
      const removed = ctx.repos.deleteExpiredFaceTemplates(s.biometricRetentionDays);
      await ctx.refreshTemplateCache();
      ctx.repos.logAudit({
        adminId: session.adminId,
        action: 'RETENTION_CLEANUP',
        entityType: 'face_template',
        newValue: { retentionDays: s.biometricRetentionDays, removedCount: removed },
      });
      return { removed };
    })
  );
}
