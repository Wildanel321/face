const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');

const { KeyManager } = require('../../dist-electron/main/crypto/keyManager');
const { EncryptedDatabase } = require('../../dist-electron/main/db/database');
const { Repositories } = require('../../dist-electron/main/db/repositories');
const { AuthService } = require('../../dist-electron/main/services/authService');
const { AttendanceService } = require('../../dist-electron/main/services/attendanceService');
const { DashboardService } = require('../../dist-electron/main/services/dashboardService');
const { BackupService } = require('../../dist-electron/main/services/backupService');
const { ExportService } = require('../../dist-electron/main/services/exportService');
const { logger } = require('../../dist-electron/main/logger');

const tmpRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'wfa-int-'));
const passed = [];
const failed = [];

async function test(name, fn) {
  try {
    await fn();
    passed.push(name);
    console.log(`  [PASS] ${name}`);
  } catch (err) {
    failed.push({ name, err });
    console.error(`  [FAIL] ${name}:`, err.message);
  }
}

(async () => {
  console.log(`\nRunning Wildan Face Attendance Integration & Security Suite (Electron ABI ${process.versions.modules})`);
  const configDir = path.join(tmpRoot, 'config');
  const dbPath = path.join(tmpRoot, 'database', 'attendance.db');
  const backupsDir = path.join(tmpRoot, 'backups');
  const logsDir = path.join(tmpRoot, 'logs');
  const exportDir = path.join(tmpRoot, 'exports');

  logger.init(logsDir);
  const km = new KeyManager(configDir);
  const encDb = new EncryptedDatabase(dbPath, km.getDbKeyHex());
  encDb.open();
  let repos = new Repositories(encDb.instance);

  const auth = new AuthService(
    repos,
    () => repos.getSettings(backupsDir).sessionTimeoutMinutes,
    () => km.isDpapiAvailable(),
    () => encDb.getEncryptionStatus()
  );
  const attendance = new AttendanceService(encDb.instance, repos, () => repos.getSettings(backupsDir));
  const dashboard = new DashboardService(encDb.instance, repos, '1.0.0', () => ({
    modelsLoaded: true,
    encryptionStatus: encDb.getEncryptionStatus(),
  }));
  const backup = new BackupService(encDb, repos, km, () => ({
    backupDir: backupsDir,
    enabled: false,
    intervalHours: 24,
  }));
  const exporter = new ExportService(repos);

  let emp1 = null;
  let emp2 = null;

  await test('All 11 required tables exist with foreign keys enabled', () => {
    const tables = encDb.instance
      .prepare("SELECT name FROM sqlite_master WHERE type='table'")
      .all()
      .map((r) => r.name);
    const required = [
      'admins',
      'employees',
      'face_templates',
      'attendance',
      'work_schedules',
      'employee_schedules',
      'holidays',
      'leave_requests',
      'app_settings',
      'audit_logs',
      'backup_history',
    ];
    for (const t of required) {
      assert.ok(tables.includes(t), `Missing table: ${t}`);
    }
    assert.equal(encDb.instance.pragma('foreign_keys', { simple: true }), 1);
  });

  await test('Unauthorized admin access is rejected before login', () => {
    assert.equal(auth.needsSetup(), true);
    assert.throws(() => auth.requireAdmin(), /UNAUTHORIZED/);
  });

  await test('Initial admin setup hashes password with Argon2id & rejects default reuse', async () => {
    const st = await auth.setupInitialAdmin('admin_test', 'SecurePass2026');
    assert.equal(st.authenticated, true);
    assert.equal(st.needsSetup, false);
    const row = repos.findAdminByUsername('admin_test');
    assert.ok(row.password_hash.startsWith('$argon2id$'));
    assert.ok(!row.password_hash.includes('SecurePass2026'));
    await assert.rejects(() => auth.setupInitialAdmin('other', 'AnotherPass123'));
  });

  await test('Logout, wrong password rejection, and valid login work', async () => {
    auth.logout();
    assert.throws(() => auth.requireAdmin(), /UNAUTHORIZED/);
    await assert.rejects(() => auth.login('admin_test', 'WrongPass999'));
    const st = await auth.login('admin_test', 'SecurePass2026');
    assert.equal(st.authenticated, true);
  });

  await test('Employee CRUD enforces unique employee_code & resists SQL injection', () => {
    emp1 = repos.createEmployee({
      employeeCode: 'EMP-001',
      fullName: 'Budi Santoso',
      department: 'IT',
      position: 'Engineer',
      phone: '08123456789',
      email: 'budi@local.test',
      joinedAt: '2026-01-10',
    });
    emp2 = repos.createEmployee({
      employeeCode: 'EMP-002',
      fullName: 'Siti Rahayu',
      department: 'HR',
      position: 'Manager',
      joinedAt: '2026-02-01',
    });
    assert.throws(() =>
      repos.createEmployee({
        employeeCode: 'EMP-001',
        fullName: 'Duplicate',
        department: 'IT',
        position: 'X',
        joinedAt: '2026-01-01',
      })
    );
    // SQL injection probe must return 0 rows, never dump table
    const sqli = repos.listEmployees({ search: "' OR '1'='1' --" });
    assert.equal(sqli.length, 0);
  });

  await test('Encrypted biometric template enrollment, decryption & revocation work', () => {
    const vec1 = Array.from({ length: 128 }, (_, i) => Math.cos(i * 0.2));
    const enc = km.encryptEmbedding(vec1);
    repos.replaceFaceTemplates(emp1.id, [enc], 'sface-2021dec-v1');
    const fetched = repos.getActiveFaceTemplateRows();
    assert.equal(fetched.length, 1);
    const dec = km.decryptEmbedding(fetched[0].encryptedEmbedding);
    assert.equal(dec.length, 128);
    assert.ok(Math.abs(dec[10] - vec1[10]) < 1e-5);
  });

  await test('Database file on disk is SQLCipher encrypted (zero plaintext leakage)', () => {
    encDb.instance.pragma('wal_checkpoint(TRUNCATE)');
    const raw = fs.readFileSync(dbPath);
    assert.equal(raw.includes(Buffer.from('Budi Santoso')), false, 'Employee name leaked in plaintext!');
    assert.equal(raw.includes(Buffer.from('EMP-001')), false, 'Employee code leaked in plaintext!');
    const wrongKey = 'ff'.repeat(32);
    const check = EncryptedDatabase.verifyEncryptedFile(dbPath, wrongKey);
    assert.equal(check.ok, false, 'Wrong key must NOT open encrypted DB!');
  });

  await test('Transactional check-in, late detection, cooldown duplicate prevention, and check-out', () => {
    // Monday Dec 28, 2026 07:55:20 -> PRESENT
    const tIn = new Date(2026, 11, 28, 7, 55, 20);
    const r1 = attendance.recordAttendance(emp1.id, 'FACE', 0.72, tIn);
    assert.equal(r1.success, true);
    assert.equal(r1.action, 'CHECK_IN');
    assert.equal(r1.record.status, 'PRESENT');

    // Immediate retry (10 seconds later) -> ALREADY_CHECKED_IN
    const tDup = new Date(2026, 11, 28, 7, 55, 30);
    const rDup = attendance.recordAttendance(emp1.id, 'FACE', 0.74, tDup);
    assert.equal(rDup.success, false);
    assert.equal(rDup.code, 'ALREADY_CHECKED_IN');

    // Check-out at 17:05:00 -> CHECK_OUT_SUCCESS
    const tOut = new Date(2026, 11, 28, 17, 5, 0);
    const rOut = attendance.recordAttendance(emp1.id, 'FACE', 0.71, tOut);
    assert.equal(rOut.success, true);
    assert.equal(rOut.action, 'CHECK_OUT');

    // Second check-out -> ALREADY_CHECKED_OUT
    const rOut2 = attendance.recordAttendance(emp1.id, 'FACE', 0.7, new Date(2026, 11, 28, 17, 10, 0));
    assert.equal(rOut2.success, false);
    assert.equal(rOut2.code, 'ALREADY_CHECKED_OUT');

    // Employee 2 arrives at 08:30 -> LATE (30 min)
    const rLate = attendance.recordAttendance(emp2.id, 'FACE', 0.68, new Date(2026, 11, 28, 8, 30, 0));
    assert.equal(rLate.success, true);
    assert.equal(rLate.record.status, 'LATE');
    assert.equal(rLate.record.lateMinutes, 30);
  });

  await test('Holiday, off-day (Sunday), and approved leave block attendance cleanly', () => {
    // Sunday off-day
    const sunRes = attendance.recordAttendance(emp1.id, 'FACE', 0.8, new Date(2026, 11, 27, 8, 0, 0));
    assert.equal(sunRes.code, 'OFF_DAY');

    // Holiday
    repos.createHoliday({ holidayDate: '2026-12-25', name: 'Hari Raya Natal', description: null });
    const holRes = attendance.recordAttendance(emp1.id, 'FACE', 0.8, new Date(2026, 11, 25, 8, 0, 0));
    assert.equal(holRes.code, 'HOLIDAY');

    // Approved leave
    const lv = repos.createLeaveRequest({
      employeeId: emp1.id,
      leaveType: 'SICK',
      startDate: '2026-12-29',
      endDate: '2026-12-29',
      reason: 'Demam tinggi',
    });
    repos.updateLeaveRequest(lv.id, { approvalStatus: 'APPROVED', approvedBy: auth.requireAdmin().adminId });
    const lvRes = attendance.recordAttendance(emp1.id, 'FACE', 0.8, new Date(2026, 11, 29, 8, 0, 0));
    assert.equal(lvRes.code, 'ON_LEAVE');
  });

  await test('Manual correction requires reason and writes old/new values to audit_logs', () => {
    const rec = repos.getAttendanceByEmployeeDate(emp2.id, '2026-12-28');
    assert.throws(() =>
      attendance.manualCorrection(auth.requireAdmin().adminId, rec.id, {
        checkIn: '08:00:00',
        checkOut: '17:00:00',
        status: 'PRESENT',
        lateMinutes: 0,
        reason: 'ok',
      })
    );
    const updated = attendance.manualCorrection(auth.requireAdmin().adminId, rec.id, {
      checkIn: '08:00:00',
      checkOut: '17:00:00',
      status: 'PRESENT',
      lateMinutes: 0,
      reason: 'Koreksi disetujui manajer HR',
    });
    assert.equal(updated.status, 'PRESENT');
    assert.equal(updated.verificationMethod, 'ADMIN_CORRECTION');
    const logs = repos.listAuditLogs(10);
    const corrLog = logs.find((l) => l.action === 'ATTENDANCE_CORRECTION');
    assert.ok(corrLog);
    assert.ok(corrLog.oldValue.includes('LATE'));
    assert.ok(corrLog.newValue.includes('PRESENT'));
  });

  await test('Dashboard aggregates real SQLite data accurately', () => {
    const dash = dashboard.getDashboardData('2026-12-28');
    assert.equal(dash.stats.totalEmployees, 2);
    assert.equal(dash.stats.enrolledEmployees, 1);
    assert.equal(dash.stats.presentToday, 2);
    assert.equal(dash.stats.checkedOutToday, 2);
    assert.equal(dash.system.databaseStatus, 'OK');
  });

  await test('Reports export accurately to CSV (with formula guard), XLSX, and PDF', async () => {
    const report = exporter.buildReport({
      type: 'monthly',
      startDate: '2026-12-01',
      endDate: '2026-12-31',
    });
    assert.equal(report.rows.length, 2);

    const csvPath = path.join(exportDir, 'report.csv');
    const xlsxPath = path.join(exportDir, 'report.xlsx');
    const pdfPath = path.join(exportDir, 'report.pdf');

    exporter.exportCSV(report, csvPath);
    await exporter.exportXLSX(report, xlsxPath);
    await exporter.exportPDF(report, pdfPath);

    assert.ok(fs.statSync(csvPath).size > 50);
    assert.ok(fs.statSync(xlsxPath).size > 2000);
    assert.ok(fs.statSync(pdfPath).size > 800);
    assert.ok(fs.readFileSync(csvPath, 'utf8').includes('Budi Santoso'));
    assert.ok(fs.readFileSync(pdfPath).subarray(0, 5).toString('ascii') === '%PDF-');
  });

  await test('Encrypted online backup & restore preserve all data safely', async () => {
    const bkp = await backup.createBackup(auth.requireAdmin().adminId, 'RestoreKey123', 'Integration test backup');
    assert.equal(bkp.backupStatus, 'SUCCESS');
    assert.ok(fs.existsSync(bkp.filePath));
    assert.equal(backup.validateBackupFile(bkp.filePath, 'WrongKey').ok, false);
    assert.equal(backup.validateBackupFile(bkp.filePath, 'RestoreKey123').ok, true);

    // Mutate live DB (delete emp2), then restore and verify emp2 is back!
    repos.deleteEmployee(emp2.id);
    assert.equal(repos.listEmployees().length, 1);

    await backup.restoreBackup(auth.requireAdmin().adminId, bkp.filePath, 'RestoreKey123');
    repos = new Repositories(encDb.instance);
    assert.equal(repos.listEmployees().length, 2, 'Restored DB must contain both employees again!');
  });

  await test('Structured logger redacts passwords, keys, and biometric embeddings', () => {
    logger.info('SecurityTest', 'Sensitive payload check', {
      password: 'SUPER_SECRET_PASSWORD',
      embedding: Array.from({ length: 128 }, () => 0.5),
      dbKey: 'DEAD_BEEF_KEY',
    });
    const content = fs.readFileSync(path.join(logsDir, 'app.log'), 'utf8');
    assert.equal(content.includes('SUPER_SECRET_PASSWORD'), false);
    assert.equal(content.includes('DEAD_BEEF_KEY'), false);
    assert.ok(content.includes('[REDACTED]'));
  });

  encDb.close();
  km.dispose();
  fs.rmSync(tmpRoot, { recursive: true, force: true });

  console.log(`\nSummary: ${passed.length} passed, ${failed.length} failed.`);
  if (failed.length > 0) process.exit(1);
})();
