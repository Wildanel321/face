import type Database from 'better-sqlite3-multiple-ciphers';
import type { DashboardData } from '../../shared/types';
import type { Repositories } from '../db/repositories';
import { formatLocalDate, getIsoWeekday } from './attendanceService';

function addDays(dateStr: string, delta: number): string {
  const [y, m, d] = dateStr.split('-').map(Number);
  const dt = new Date(y, m - 1, d + delta);
  return formatLocalDate(dt);
}

export class DashboardService {
  constructor(
    private db: Database.Database,
    private repos: Repositories,
    private appVersion: string,
    private getSystemStatus: () => { modelsLoaded: boolean; encryptionStatus: string }
  ) {}

  getDashboardData(todayOverride?: string): DashboardData {
    const today = todayOverride ?? formatLocalDate(new Date());
    const employees = this.repos.listEmployees();
    const activeEmployees = employees.filter((e) => e.employmentStatus === 'ACTIVE');
    const enrolledEmployees = activeEmployees.filter((e) => e.hasFaceTemplate);

    const todayRecords = this.repos.listAttendance({ startDate: today, endDate: today });
    const presentToday = todayRecords.filter((r) => r.status === 'PRESENT').length;
    const lateToday = todayRecords.filter((r) => r.status === 'LATE').length;
    const checkedOutToday = todayRecords.filter((r) => Boolean(r.checkOut)).length;

    const approvedLeavesToday = this.repos.listLeaveRequests({
      startDate: today,
      endDate: today,
      status: 'APPROVED',
    });
    const onLeaveIds = new Set(approvedLeavesToday.map((l) => l.employeeId));
    const attendedIds = new Set(todayRecords.map((r) => r.employeeId));

    const holiday = this.repos.getHolidayByDate(today);
    const todayDateObj = new Date(`${today}T00:00:00`);
    const todayIso = getIsoWeekday(todayDateObj);

    let absentToday = 0;
    if (!holiday) {
      for (const emp of activeEmployees) {
        if (attendedIds.has(emp.id) || onLeaveIds.has(emp.id)) continue;
        const sched = this.repos.getScheduleForEmployeeOnDate(emp.id, today);
        if (sched.workingDays.includes(todayIso)) {
          absentToday++;
        }
      }
    }

    const totalActive = activeEmployees.length;

    // Daily chart: last 7 days
    const dailyChart: DashboardData['dailyChart'] = [];
    for (let i = 6; i >= 0; i--) {
      const d = addDays(today, -i);
      const recs = this.repos.listAttendance({ startDate: d, endDate: d });
      const leaves = this.repos.listLeaveRequests({ startDate: d, endDate: d, status: 'APPROVED' }).length;
      const p = recs.filter((r) => r.status === 'PRESENT').length;
      const l = recs.filter((r) => r.status === 'LATE').length;
      const ab = Math.max(0, totalActive - p - l - leaves);
      dailyChart.push({
        label: d.slice(5), // MM-DD
        present: p,
        late: l,
        absent: ab,
        leave: leaves,
      });
    }

    // Weekly chart: last 4 weeks
    const weeklyChart: DashboardData['weeklyChart'] = [];
    for (let w = 3; w >= 0; w--) {
      const start = addDays(today, -((w + 1) * 7) + 1);
      const end = addDays(today, -(w * 7));
      const recs = this.repos.listAttendance({ startDate: start, endDate: end });
      const p = recs.filter((r) => r.status === 'PRESENT').length;
      const l = recs.filter((r) => r.status === 'LATE').length;
      const lv = recs.filter((r) => r.status === 'LEAVE' || r.status === 'SICK').length;
      const ab = recs.filter((r) => r.status === 'ABSENT').length;
      weeklyChart.push({
        label: `M-${4 - w} (${start.slice(5)})`,
        present: p,
        late: l,
        absent: ab,
        leave: lv,
      });
    }

    // Monthly chart: last 6 months
    const monthlyChart: DashboardData['monthlyChart'] = [];
    const baseDate = new Date(`${today}T00:00:00`);
    for (let m = 5; m >= 0; m--) {
      const dt = new Date(baseDate.getFullYear(), baseDate.getMonth() - m, 1);
      const ym = `${dt.getFullYear()}-${String(dt.getMonth() + 1).padStart(2, '0')}`;
      const start = `${ym}-01`;
      const endDate = new Date(dt.getFullYear(), dt.getMonth() + 1, 0);
      const end = formatLocalDate(endDate);
      const recs = this.repos.listAttendance({ startDate: start, endDate: end });
      monthlyChart.push({
        label: ym,
        present: recs.filter((r) => r.status === 'PRESENT').length,
        late: recs.filter((r) => r.status === 'LATE').length,
        absent: recs.filter((r) => r.status === 'ABSENT').length,
        leave: recs.filter((r) => r.status === 'LEAVE' || r.status === 'SICK').length,
      });
    }

    const distribution = [
      { name: 'Hadir', value: presentToday, color: '#10B981' },
      { name: 'Terlambat', value: lateToday, color: '#F59E0B' },
      { name: 'Cuti/Izin', value: onLeaveIds.size, color: '#38BDF8' },
      { name: 'Tidak Hadir', value: absentToday, color: '#EF4444' },
    ];

    const recentActivity = this.repos.listAttendance({ limit: 12 });
    const activeTemplates = (
      this.db.prepare('SELECT COUNT(*) as c FROM face_templates WHERE is_active = 1').get() as { c: number }
    ).c;
    const lastBackup = this.repos.getLastSuccessfulBackup();
    const sys = this.getSystemStatus();

    let databaseStatus: 'OK' | 'ERROR' = 'OK';
    try {
      const q = this.db.pragma('quick_check', { simple: true }) as string;
      if (q !== 'ok') databaseStatus = 'ERROR';
    } catch {
      databaseStatus = 'ERROR';
    }

    return {
      today,
      stats: {
        totalEmployees: employees.length,
        activeEmployees: totalActive,
        enrolledEmployees: enrolledEmployees.length,
        presentToday: presentToday + lateToday,
        lateToday,
        absentToday,
        onLeaveToday: onLeaveIds.size,
        checkedOutToday,
      },
      dailyChart,
      weeklyChart,
      monthlyChart,
      distribution,
      recentActivity,
      system: {
        databaseStatus,
        modelsLoaded: sys.modelsLoaded,
        activeTemplates,
        lastBackupAt: lastBackup?.createdAt ?? null,
        appVersion: this.appVersion,
        encryptionStatus: sys.encryptionStatus,
      },
    };
  }
}
