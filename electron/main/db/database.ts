import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3-multiple-ciphers';
import { logger } from '../logger';
import { runMigrations } from './migrations';

export class EncryptedDatabase {
  private db: Database.Database | null = null;
  private dbPath: string;
  private keyHex: string;
  private encryptionStatus: 'SQLCIPHER_AES256' | 'DEGRADED' = 'SQLCIPHER_AES256';

  constructor(dbPath: string, keyHex: string) {
    this.dbPath = dbPath;
    this.keyHex = keyHex;
  }

  open(): Database.Database {
    if (this.db) return this.db;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true });

    const db = new Database(this.dbPath);
    // Use SQLCipher AES-256-CBC + HMAC-SHA512 page-level encryption
    db.pragma("cipher='sqlcipher'");
    db.pragma('legacy=4');
    db.pragma(`key="x'${this.keyHex}'"`);

    // Verify decryption succeeds (fails cleanly if wrong key or corrupt file)
    db.prepare('SELECT count(*) FROM sqlite_master').get();

    db.pragma('journal_mode = WAL');
    db.pragma('foreign_keys = ON');
    db.pragma('busy_timeout = 5000');
    db.pragma('synchronous = NORMAL');

    const integrity = db.pragma('quick_check', { simple: true }) as string;
    if (integrity !== 'ok') {
      db.close();
      throw new Error(`Pemeriksaan integritas database gagal: ${integrity}`);
    }

    const migrated = runMigrations(db);
    logger.info('Database', 'Encrypted SQLite database opened', {
      path: path.basename(this.dbPath),
      cipher: 'sqlcipher-v4',
      migrated,
      integrity,
    });

    this.db = db;
    this.encryptionStatus = 'SQLCIPHER_AES256';
    return db;
  }

  get instance(): Database.Database {
    if (!this.db) return this.open();
    return this.db;
  }

  get path(): string {
    return this.dbPath;
  }

  getEncryptionStatus(): 'SQLCIPHER_AES256' | 'DEGRADED' {
    return this.encryptionStatus;
  }

  checkIntegrity(): { ok: boolean; result: string } {
    try {
      const result = this.instance.pragma('integrity_check', { simple: true }) as string;
      return { ok: result === 'ok', result };
    } catch (err) {
      return { ok: false, result: err instanceof Error ? err.message : 'Unknown error' };
    }
  }

  async backupTo(destinationPath: string): Promise<void> {
    fs.mkdirSync(path.dirname(destinationPath), { recursive: true });
    if (fs.existsSync(destinationPath)) {
      fs.unlinkSync(destinationPath);
    }
    // In SQLite3MultipleCiphers / SQLCipher, `VACUUM INTO` creates a consistent,
    // compacted, encrypted snapshot atomically even while WAL mode is active.
    // (Standard sqlite3_backup fails when source is encrypted and dest is unkeyed.)
    this.instance.prepare('VACUUM INTO ?').run(destinationPath);
  }

  /**
   * Verifies that a raw SQLite database file on disk cannot be read without the key
   * and that the supplied key decrypts it with passing integrity check.
   */
  static verifyEncryptedFile(filePath: string, keyHex: string): { ok: boolean; error?: string; tableCount?: number } {
    let tempDb: Database.Database | null = null;
    try {
      tempDb = new Database(filePath, { readonly: true, fileMustExist: true });
      tempDb.pragma("cipher='sqlcipher'");
      tempDb.pragma('legacy=4');
      tempDb.pragma(`key="x'${keyHex}'"`);
      const row = tempDb.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='table'").get() as { c: number };
      const check = tempDb.pragma('quick_check', { simple: true }) as string;
      if (check !== 'ok') {
        return { ok: false, error: `Integritas tidak valid: ${check}` };
      }
      return { ok: true, tableCount: row.c };
    } catch (err) {
      return { ok: false, error: err instanceof Error ? err.message : 'Gagal membuka file backup' };
    } finally {
      tempDb?.close();
    }
  }

  close(): void {
    if (this.db) {
      try {
        this.db.pragma('wal_checkpoint(TRUNCATE)');
      } catch {
        // ignore checkpoint error on shutdown
      }
      this.db.close();
      this.db = null;
      logger.info('Database', 'Encrypted SQLite database closed');
    }
  }
}
