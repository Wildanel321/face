import type Database from 'better-sqlite3-multiple-ciphers';
import type {
  AppSettings,
  AttendanceActionResult,
  AttendanceRecord,
  AttendanceStatus,
  VerificationMethod,
  WorkSchedule,
} from '../../shared/types';
import { STATUS_LABELS } from '../../shared/i18n';
import type { Repositories } from '../db/repositories';

export function formatLocalDate(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatLocalTime(date: Date): string {
  const h = String(date.getHours()).padStart(2, '0');
  const m = String(date.getMinutes()).padStart(2, '0');
  const s = String(date.getSeconds()).padStart(2, '0');
  return `${h}:${m}:${s}`;
}

export function parseTimeToMinutes(hhmm: string): number {
  const parts = hhmm.split(':');
  const h = Number.parseInt(parts[0] || '0', 10);
  const m = Number.parseInt(parts[1] || '0', 10);
  return h * 60 + m;
}

/** ISO weekday: 1=Monday .. 7=Sunday */
export function getIsoWeekday(date: Date): number {
  const day = date.getDay();
  return day === 0 ? 7 : day;
}

export function calculateCheckInStatus(
  nowMinutes: number,
  schedule: WorkSchedule
): { status: 'PRESENT' | 'LATE'; lateMinutes: number } {
  const startMin = parseTimeToMinutes(schedule.startTime);
  const graceEnd = startMin + schedule.lateTolerance;
  if (nowMinutes > graceEnd) {
    return { status: 'LATE', lateMinutes: Math.round(nowMinutes - startMin) };
  }
  return { status: 'PRESENT', lateMinutes: 0 };
}

export class AttendanceService {
  constructor(
    private db: Database.Database,
    private repos: Repositories,
    private getSettings: () => AppSettings
  ) {}

  /**
   * Executes an atomic check-in or check-out inside a SQLite IMMEDIATE transaction
   * to prevent duplicate transactions and race conditions.
   */
  recordAttendance(
    employeeId: number,
    verificationMethod: VerificationMethod,
    similarity: number | null = null,
    nowOverride?: Date
  ): AttendanceActionResult {
    const settings = this.getSettings();
    const now = nowOverride ?? new Date();
    const workDate = formatLocalDate(now);
    const timeStr = formatLocalTime(now);
    const nowMinutes = now.getHours() * 60 + now.getMinutes();

    const tx = this.db.transaction((): AttendanceActionResult => {
      const emp = this.repos.getEmployeeById(employeeId);
      if (!emp) {
        return {
          success: false,
          action: 'NONE',
          code: 'UNKNOWN_PERSON',
          message: 'Data karyawan tidak ditemukan.',
        };
      }
      const empSummary = {
        id: emp.id,
        employeeCode: emp.employeeCode,
        fullName: emp.fullName,
        department: emp.department,
        position: emp.position,
      };
      if (emp.employmentStatus !== 'ACTIVE') {
        return {
          success: false,
          action: 'NONE',
          code: 'INACTIVE_EMPLOYEE',
          message: `Karyawan ${emp.fullName} berstatus tidak aktif.`,
          employee: empSummary,
        };
      }

      const holiday = this.repos.getHolidayByDate(workDate);
      if (holiday) {
        return {
          success: false,
          action: 'NONE',
          code: 'HOLIDAY',
          message: `Hari ini adalah hari libur: ${holiday.name}.`,
          employee: empSummary,
        };
      }

      const leave = this.repos.getApprovedLeaveForEmployeeOnDate(emp.id, workDate);
      if (leave) {
        return {
          success: false,
          action: 'NONE',
          code: 'ON_LEAVE',
          message: `${emp.fullName} tercatat sedang cuti/izin yang disetujui (${leave.startDate} s.d. ${leave.endDate}).`,
          employee: empSummary,
        };
      }

      const schedule = this.repos.getScheduleForEmployeeOnDate(emp.id, workDate);
      const isoDay = getIsoWeekday(now);
      if (!schedule.workingDays.includes(isoDay)) {
        return {
          success: false,
          action: 'NONE',
          code: 'OFF_DAY',
          message: `Hari ini bukan hari kerja terjadwal untuk ${emp.fullName} (${schedule.name}).`,
          employee: empSummary,
        };
      }

      const startMin = parseTimeToMinutes(schedule.startTime);
      const endMin = parseTimeToMinutes(schedule.endTime);
      const earliestMin = startMin - settings.checkInEarlyMinutes;
      const latestMin = endMin + settings.checkOutLateMinutes;

      if (nowMinutes < earliestMin || nowMinutes > latestMin) {
        return {
          success: false,
          action: 'NONE',
          code: 'OUTSIDE_HOURS',
          message: `Absensi di luar jam yang diizinkan untuk jadwal ${schedule.name} (${schedule.startTime}–${schedule.endTime}).`,
          employee: empSummary,
        };
      }

      const existing = this.repos.getAttendanceByEmployeeDate(emp.id, workDate);

      if (!existing) {
        const { status, lateMinutes } = calculateCheckInStatus(nowMinutes, schedule);
        const record = this.repos.insertCheckIn({
          employeeId: emp.id,
          workDate,
          checkIn: timeStr,
          status,
          lateMinutes,
          verificationMethod,
          notes: lateMinutes > 0 ? `Terlambat ${lateMinutes} menit (${schedule.name})` : null,
        });
        const label = STATUS_LABELS[settings.language][status];
        return {
          success: true,
          action: 'CHECK_IN',
          code: 'CHECK_IN_SUCCESS',
          message: `${settings.language === 'id' ? 'ABSENSI MASUK BERHASIL' : 'CHECK-IN SUCCESS'} — ${label}`,
          employee: empSummary,
          record,
          similarity,
          time: timeStr,
        };
      }

      if (existing.checkOut) {
        return {
          success: false,
          action: 'NONE',
          code: 'ALREADY_CHECKED_OUT',
          message: `${emp.fullName} sudah menyelesaikan absensi masuk (${existing.checkIn}) dan pulang (${existing.checkOut}) hari ini.`,
          employee: empSummary,
          record: existing,
          similarity,
          time: existing.checkOut,
        };
      }

      // Enforce cooldown between check-in and check-out to prevent accidental double-tap
      if (existing.checkIn) {
        const [ch, cm, cs] = existing.checkIn.split(':').map((n) => Number.parseInt(n || '0', 10));
        const checkInSec = ch * 3600 + cm * 60 + cs;
        const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
        const elapsed = nowSec - checkInSec;
        if (elapsed >= 0 && elapsed < settings.duplicateCooldownSeconds) {
          const remain = settings.duplicateCooldownSeconds - elapsed;
          return {
            success: false,
            action: 'NONE',
            code: 'ALREADY_CHECKED_IN',
            message: `${emp.fullName} baru saja absen masuk pukul ${existing.checkIn}. Tunggu ${remain} detik sebelum absen pulang.`,
            employee: empSummary,
            record: existing,
            similarity,
            time: existing.checkIn,
          };
        }
      }

      const updated = this.repos.updateCheckOut(existing.id, timeStr);
      return {
        success: true,
        action: 'CHECK_OUT',
        code: 'CHECK_OUT_SUCCESS',
        message: settings.language === 'id' ? 'ABSENSI PULANG BERHASIL' : 'CHECK-OUT SUCCESS',
        employee: empSummary,
        record: updated,
        similarity,
        time: timeStr,
      };
    });

    return tx.immediate();
  }

  manualCorrection(
    adminId: number,
    attendanceId: number,
    patch: {
      checkIn: string | null;
      checkOut: string | null;
      status: AttendanceStatus;
      lateMinutes: number;
      reason: string;
    }
  ): AttendanceRecord {
    const cleanReason = patch.reason.trim();
    if (cleanReason.length < 5) {
      throw new Error('Alasan koreksi minimal 5 karakter.');
    }
    const tx = this.db.transaction(() => {
      const oldRec = this.repos.getAttendanceById(attendanceId);
      if (!oldRec) {
        throw new Error('Catatan absensi tidak ditemukan.');
      }
      const updated = this.repos.correctAttendance(attendanceId, {
        checkIn: patch.checkIn,
        checkOut: patch.checkOut,
        status: patch.status,
        lateMinutes: Math.max(0, Math.round(patch.lateMinutes)),
        notes: cleanReason,
      });
      this.repos.logAudit({
        adminId,
        action: 'ATTENDANCE_CORRECTION',
        entityType: 'attendance',
        entityId: attendanceId,
        oldValue: {
          checkIn: oldRec.checkIn,
          checkOut: oldRec.checkOut,
          status: oldRec.status,
          lateMinutes: oldRec.lateMinutes,
          notes: oldRec.notes,
        },
        newValue: {
          checkIn: updated.checkIn,
          checkOut: updated.checkOut,
          status: updated.status,
          lateMinutes: updated.lateMinutes,
          reason: cleanReason,
        },
      });
      return updated;
    });
    return tx();
  }
}
