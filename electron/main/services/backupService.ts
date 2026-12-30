import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import type { BackupEntry } from '../../shared/types';
import type { KeyManager } from '../crypto/keyManager';
import { EncryptedDatabase } from '../db/database';
import { Repositories } from '../db/repositories';
import { logger } from '../logger';

export class BackupService {
  private autoTimer: NodeJS.Timeout | null = null;

  constructor(
    private db: EncryptedDatabase,
    private repos: Repositories,
    private keyManager: KeyManager,
    private getBackupConfig: () => { backupDir: string; enabled: boolean; intervalHours: number }
  ) {}

  startAutoBackup(): void {
    this.stopAutoBackup();
    const cfg = this.getBackupConfig();
    if (!cfg.enabled) return;
    const ms = Math.max(1, cfg.intervalHours) * 3600 * 1000;
    this.autoTimer = setInterval(() => {
      this.createBackup(null, undefined, 'Auto backup terjadwal').catch((err) => {
        logger.error('BackupService', 'Scheduled backup failed', {
          error: err instanceof Error ? err.message : String(err),
        });
      });
    }, ms);
  }

  stopAutoBackup(): void {
    if (this.autoTimer) {
      clearInterval(this.autoTimer);
      this.autoTimer = null;
    }
  }

  async createBackup(adminId: number | null, customPassword?: string, notes?: string): Promise<BackupEntry> {
    const { backupDir } = this.getBackupConfig();
    fs.mkdirSync(backupDir, { recursive: true });
    const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
    const tmpPlainPath = path.join(backupDir, `.tmp-${stamp}-${process.pid}.db`);
    const finalPath = path.join(backupDir, `wfa-backup-${stamp}.wfabak`);

    try {
      // Safe SQLite online backup API (consistent even during WAL writes)
      await this.db.backupTo(tmpPlainPath);
      const rawDbBytes = fs.readFileSync(tmpPlainPath);
      const encryptedBuf = this.keyManager.encryptBackupBuffer(rawDbBytes, customPassword);
      fs.writeFileSync(finalPath, encryptedBuf);
      const sha256 = crypto.createHash('sha256').update(encryptedBuf).digest('hex');

      // Validate encrypted backup round-trip immediately
      const verifyBuf = this.keyManager.decryptBackupBuffer(encryptedBuf, customPassword);
      const verifyTmp = path.join(backupDir, `.verify-${stamp}-${process.pid}.db`);
      try {
        fs.writeFileSync(verifyTmp, verifyBuf);
        const check = EncryptedDatabase.verifyEncryptedFile(verifyTmp, this.keyManager.getDbKeyHex());
        if (!check.ok) {
          throw new Error(`Validasi backup gagal: ${check.error}`);
        }
      } finally {
        if (fs.existsSync(verifyTmp)) fs.unlinkSync(verifyTmp);
      }

      const entry = this.repos.recordBackup({
        filePath: finalPath,
        fileSizeBytes: encryptedBuf.byteLength,
        sha256,
        encrypted: true,
        backupStatus: 'SUCCESS',
        notes: notes ?? (customPassword ? 'Backup terenkripsi (password khusus)' : 'Backup terenkripsi (DPAPI)'),
      });

      this.repos.logAudit({
        adminId,
        action: 'BACKUP_CREATED',
        entityType: 'backup',
        entityId: entry.id,
        newValue: { fileName: path.basename(finalPath), sizeBytes: entry.fileSizeBytes, sha256 },
      });

      logger.info('BackupService', 'Encrypted backup created and verified', {
        file: path.basename(finalPath),
        sizeBytes: entry.fileSizeBytes,
      });
      return entry;
    } catch (err) {
      const msg = err instanceof Error ? err.message : String(err);
      this.repos.recordBackup({
        filePath: finalPath,
        fileSizeBytes: 0,
        sha256: null,
        encrypted: true,
        backupStatus: 'FAILED',
        notes: msg,
      });
      logger.error('BackupService', 'Backup failed', { error: msg });
      throw err;
    } finally {
      if (fs.existsSync(tmpPlainPath)) {
        try {
          fs.unlinkSync(tmpPlainPath);
        } catch {
          // ignore
        }
      }
    }
  }

  validateBackupFile(filePath: string, customPassword?: string): { ok: boolean; error?: string; tableCount?: number; sha256?: string } {
    if (!fs.existsSync(filePath)) {
      return { ok: false, error: 'File backup tidak ditemukan.' };
    }
    const raw = fs.readFileSync(filePath);
    const sha256 = crypto.createHash('sha256').update(raw).digest('hex');
    const tmpPath = path.join(path.dirname(filePath), `.validate-${Date.now()}-${process.pid}.db`);
    try {
      const decrypted = this.keyManager.decryptBackupBuffer(raw, customPassword);
      fs.writeFileSync(tmpPath, decrypted);
      const res = EncryptedDatabase.verifyEncryptedFile(tmpPath, this.keyManager.getDbKeyHex());
      return { ...res, sha256 };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Backup tidak valid.' };
    } finally {
      if (fs.existsSync(tmpPath)) {
        try {
          fs.unlinkSync(tmpPath);
        } catch {
          // ignore
        }
      }
    }
  }

  /**
   * Restores a verified encrypted backup file over the live database.
   * Caller must reopen repositories and refresh caches afterwards.
   */
  async restoreBackup(adminId: number, filePath: string, customPassword?: string): Promise<void> {
    const validation = this.validateBackupFile(filePath, customPassword);
    if (!validation.ok) {
      throw new Error(`Validasi backup gagal sebelum pemulihan: ${validation.error}`);
    }

    // Create safety snapshot of current DB before overwriting
    const safetyDir = path.dirname(this.db.path);
    const safetyPath = path.join(safetyDir, `pre-restore-${Date.now()}.db.bak`);
    await this.db.backupTo(safetyPath);

    const raw = fs.readFileSync(filePath);
    const decrypted = this.keyManager.decryptBackupBuffer(raw, customPassword);

    // Close active database, replace atomically, and reopen
    this.db.close();
    for (const suffix of ['-wal', '-shm']) {
      const sidecar = this.db.path + suffix;
      if (fs.existsSync(sidecar)) fs.unlinkSync(sidecar);
    }

    const tmpRestore = `${this.db.path}.restore.tmp`;
    fs.writeFileSync(tmpRestore, decrypted);
    fs.renameSync(tmpRestore, this.db.path);

    this.db.open();
    // Bind a fresh repository instance to the newly reopened connection
    this.repos = new Repositories(this.db.instance);
    this.repos.logAudit({
      adminId,
      action: 'BACKUP_RESTORED',
      entityType: 'backup',
      entityId: path.basename(filePath),
      newValue: { source: path.basename(filePath), sha256: validation.sha256 },
    });
    logger.info('BackupService', 'Database restored from backup', { source: path.basename(filePath) });
  }
}
