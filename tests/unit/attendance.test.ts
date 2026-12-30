import { describe, expect, it } from 'vitest';
import {
  calculateCheckInStatus,
  formatLocalDate,
  formatLocalTime,
  getIsoWeekday,
  parseTimeToMinutes,
} from '../../electron/main/services/attendanceService';
import { employeeCreateSchema, loginSchema, setupAdminSchema } from '../../electron/main/ipc/schemas';
import type { WorkSchedule } from '../../electron/shared/types';

const defaultSchedule: WorkSchedule = {
  id: 1,
  name: 'Reguler',
  startTime: '08:00',
  endTime: '17:00',
  breakStart: '12:00',
  breakEnd: '13:00',
  lateTolerance: 15,
  workingDays: [1, 2, 3, 4, 5],
  isDefault: true,
  createdAt: '2026-01-01',
};

describe('Attendance calculations', () => {
  it('parses HH:MM into minutes accurately', () => {
    expect(parseTimeToMinutes('00:00')).toBe(0);
    expect(parseTimeToMinutes('08:00')).toBe(480);
    expect(parseTimeToMinutes('17:30')).toBe(1050);
  });

  it('marks on-time and within grace period as PRESENT', () => {
    expect(calculateCheckInStatus(parseTimeToMinutes('07:55'), defaultSchedule)).toEqual({
      status: 'PRESENT',
      lateMinutes: 0,
    });
    expect(calculateCheckInStatus(parseTimeToMinutes('08:15'), defaultSchedule)).toEqual({
      status: 'PRESENT',
      lateMinutes: 0,
    });
  });

  it('marks check-in after tolerance as LATE with exact minutes from start', () => {
    expect(calculateCheckInStatus(parseTimeToMinutes('08:16'), defaultSchedule)).toEqual({
      status: 'LATE',
      lateMinutes: 16,
    });
    expect(calculateCheckInStatus(parseTimeToMinutes('09:05'), defaultSchedule)).toEqual({
      status: 'LATE',
      lateMinutes: 65,
    });
  });

  it('formats local date/time and ISO weekday properly', () => {
    const mon = new Date(2026, 11, 28, 7, 55, 20); // Monday Dec 28, 2026
    const sun = new Date(2026, 11, 27, 9, 0, 5); // Sunday Dec 27, 2026
    expect(formatLocalDate(mon)).toBe('2026-12-28');
    expect(formatLocalTime(mon)).toBe('07:55:20');
    expect(getIsoWeekday(mon)).toBe(1);
    expect(getIsoWeekday(sun)).toBe(7);
  });
});

describe('Input & IPC validation schemas', () => {
  it('accepts valid employee payload', () => {
    const res = employeeCreateSchema.safeParse({
      employeeCode: 'EMP-001',
      fullName: 'Budi Santoso',
      department: 'Operasional',
      position: 'Teknisi',
      joinedAt: '2026-01-15',
      email: 'budi@perusahaan.local',
    });
    expect(res.success).toBe(true);
  });

  it('rejects invalid employee code and malformed dates', () => {
    expect(
      employeeCreateSchema.safeParse({
        employeeCode: 'EMP 001; DROP TABLE employees;--',
        fullName: 'Attacker',
        department: 'X',
        position: 'Y',
        joinedAt: '2026/01/01',
      }).success
    ).toBe(false);
  });

  it('rejects weak passwords during initial admin setup', () => {
    expect(setupAdminSchema.safeParse({ username: 'admin', password: '123' }).success).toBe(false);
    expect(setupAdminSchema.safeParse({ username: 'ad', password: 'Password123' }).success).toBe(false);
    expect(setupAdminSchema.safeParse({ username: 'admin_hr', password: 'Password123' }).success).toBe(true);
    expect(loginSchema.safeParse({ username: '', password: 'x' }).success).toBe(false);
  });
});
