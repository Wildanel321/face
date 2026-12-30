import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { logger } from '../logger';

const KEY_FILE_NAME = 'keys.vault.json';

interface StoredKeyVault {
  version: number;
  method: 'dpapi' | 'machine-bound-dev';
  dbKeyEnc: string; // base64
  bioKeyEnc: string; // base64
  backupKeyEnc: string; // base64
  createdAt: string;
}

export interface KeyBundle {
  dbKey: Buffer; // 32 bytes for SQLCipher PRAGMA key
  bioKey: Buffer; // 32 bytes for AES-256-GCM biometric template encryption
  backupKey: Buffer; // 32 bytes for AES-256-GCM backup archive encryption
  dpapiAvailable: boolean;
}

interface SafeStorageLike {
  isEncryptionAvailable(): boolean;
  encryptString(plainText: string): Buffer;
  decryptString(encrypted: Buffer): string;
}

function getSafeStorage(): SafeStorageLike | null {
  try {
    // Dynamically import so unit tests outside Electron work seamlessly
    // eslint-disable-next-line @typescript-eslint/no-require-imports
    const electron = require('electron') as { safeStorage?: SafeStorageLike };
    if (electron?.safeStorage && typeof electron.safeStorage.isEncryptionAvailable === 'function') {
      return electron.safeStorage;
    }
    return null;
  } catch {
    return null;
  }
}

export class KeyManager {
  private bundle: KeyBundle | null = null;
  private vaultPath: string;

  constructor(configDir: string) {
    fs.mkdirSync(configDir, { recursive: true });
    this.vaultPath = path.join(configDir, KEY_FILE_NAME);
  }

  private getMachineFallbackKey(): Buffer {
    // Used ONLY when running headless Node tests outside Electron safeStorage (DPAPI).
    // Production Electron on Windows always uses Windows DPAPI via safeStorage.
    const host = process.env.COMPUTERNAME || process.env.HOSTNAME || 'local';
    const user = process.env.USERNAME || process.env.USER || 'user';
    return crypto.scryptSync(`wfa-fallback:${host}:${user}:${this.vaultPath}`, 'wfa-salt-v1', 32);
  }

  private encryptSecret(secret: Buffer, safeStorage: SafeStorageLike | null): { method: 'dpapi' | 'machine-bound-dev'; payload: string } {
    if (safeStorage && safeStorage.isEncryptionAvailable()) {
      const encrypted = safeStorage.encryptString(secret.toString('hex'));
      return { method: 'dpapi', payload: encrypted.toString('base64') };
    }
    const mk = this.getMachineFallbackKey();
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', mk, iv);
    const ct = Buffer.concat([cipher.update(secret), cipher.final()]);
    const tag = cipher.getAuthTag();
    return { method: 'machine-bound-dev', payload: Buffer.concat([iv, tag, ct]).toString('base64') };
  }

  private decryptSecret(payloadB64: string, method: 'dpapi' | 'machine-bound-dev', safeStorage: SafeStorageLike | null): Buffer {
    const raw = Buffer.from(payloadB64, 'base64');
    if (method === 'dpapi') {
      if (!safeStorage || !safeStorage.isEncryptionAvailable()) {
        throw new Error('Windows DPAPI tidak tersedia untuk mendekripsi kunci basis data.');
      }
      const hex = safeStorage.decryptString(raw);
      return Buffer.from(hex, 'hex');
    }
    const mk = this.getMachineFallbackKey();
    const iv = raw.subarray(0, 12);
    const tag = raw.subarray(12, 28);
    const ct = raw.subarray(28);
    const decipher = crypto.createDecipheriv('aes-256-gcm', mk, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  }

  loadOrCreate(): KeyBundle {
    if (this.bundle) return this.bundle;

    const safeStorage = getSafeStorage();
    const dpapiAvailable = Boolean(safeStorage?.isEncryptionAvailable());

    if (fs.existsSync(this.vaultPath)) {
      const parsed = JSON.parse(fs.readFileSync(this.vaultPath, 'utf8')) as StoredKeyVault;
      const dbKey = this.decryptSecret(parsed.dbKeyEnc, parsed.method, safeStorage);
      const bioKey = this.decryptSecret(parsed.bioKeyEnc, parsed.method, safeStorage);
      const backupKey = this.decryptSecret(parsed.backupKeyEnc, parsed.method, safeStorage);
      this.bundle = {
        dbKey,
        bioKey,
        backupKey,
        dpapiAvailable: parsed.method === 'dpapi',
      };
      logger.info('KeyManager', 'Encryption keys loaded', { method: parsed.method });
      return this.bundle;
    }

    const dbKey = crypto.randomBytes(32);
    const bioKey = crypto.randomBytes(32);
    const backupKey = crypto.randomBytes(32);

    const encDb = this.encryptSecret(dbKey, safeStorage);
    const encBio = this.encryptSecret(bioKey, safeStorage);
    const encBackup = this.encryptSecret(backupKey, safeStorage);

    const vault: StoredKeyVault = {
      version: 1,
      method: encDb.method,
      dbKeyEnc: encDb.payload,
      bioKeyEnc: encBio.payload,
      backupKeyEnc: encBackup.payload,
      createdAt: new Date().toISOString(),
    };
    fs.writeFileSync(this.vaultPath, JSON.stringify(vault, null, 2), { encoding: 'utf8', mode: 0o600 });

    this.bundle = {
      dbKey,
      bioKey,
      backupKey,
      dpapiAvailable: dpapiAvailable && encDb.method === 'dpapi',
    };
    logger.info('KeyManager', 'Generated and sealed new encryption keys', { method: vault.method });
    return this.bundle;
  }

  getDbKeyHex(): string {
    return this.loadOrCreate().dbKey.toString('hex');
  }

  encryptBytes(plain: Buffer, key: Buffer): Buffer {
    const iv = crypto.randomBytes(12);
    const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
    const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
    const tag = cipher.getAuthTag();
    // Format: [1 byte version=1][12 bytes IV][16 bytes auth tag][ciphertext]
    return Buffer.concat([Buffer.from([1]), iv, tag, ct]);
  }

  decryptBytes(envelope: Buffer, key: Buffer): Buffer {
    if (envelope.length < 29 || envelope[0] !== 1) {
      throw new Error('Format enkripsi tidak valid.');
    }
    const iv = envelope.subarray(1, 13);
    const tag = envelope.subarray(13, 29);
    const ct = envelope.subarray(29);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
    decipher.setAuthTag(tag);
    return Buffer.concat([decipher.update(ct), decipher.final()]);
  }

  encryptEmbedding(embedding: number[]): Buffer {
    const floatArr = Float32Array.from(embedding);
    const plain = Buffer.from(floatArr.buffer, floatArr.byteOffset, floatArr.byteLength);
    return this.encryptBytes(plain, this.loadOrCreate().bioKey);
  }

  decryptEmbedding(blob: Buffer): number[] {
    const plain = this.decryptBytes(blob, this.loadOrCreate().bioKey);
    if (plain.byteLength % 4 !== 0) {
      throw new Error('Panjang data template biometrik tidak valid.');
    }
    const copy = Buffer.from(plain);
    const floatArr = new Float32Array(copy.buffer, copy.byteOffset, copy.byteLength / 4);
    return Array.from(floatArr);
  }

  encryptBackupBuffer(plain: Buffer, customPassword?: string): Buffer {
    if (customPassword && customPassword.length >= 6) {
      const salt = crypto.randomBytes(16);
      const derived = crypto.scryptSync(customPassword, salt, 32, { N: 16384, r: 8, p: 1 });
      const body = this.encryptBytes(plain, derived);
      // Magic header 'WFABKP02' + salt + encrypted payload
      return Buffer.concat([Buffer.from('WFABKP02', 'ascii'), salt, body]);
    }
    const body = this.encryptBytes(plain, this.loadOrCreate().backupKey);
    // Magic header 'WFABKP01' + encrypted payload (DPAPI-protected backup key)
    return Buffer.concat([Buffer.from('WFABKP01', 'ascii'), body]);
  }

  decryptBackupBuffer(payload: Buffer, customPassword?: string): Buffer {
    const magic = payload.subarray(0, 8).toString('ascii');
    if (magic === 'WFABKP01') {
      return this.decryptBytes(payload.subarray(8), this.loadOrCreate().backupKey);
    }
    if (magic === 'WFABKP02') {
      if (!customPassword) {
        throw new Error('File backup ini dilindungi kata sandi backup.');
      }
      const salt = payload.subarray(8, 24);
      const derived = crypto.scryptSync(customPassword, salt, 32, { N: 16384, r: 8, p: 1 });
      return this.decryptBytes(payload.subarray(24), derived);
    }
    throw new Error('Format file backup tidak dikenali atau rusak.');
  }

  isDpapiAvailable(): boolean {
    return this.loadOrCreate().dpapiAvailable;
  }

  dispose(): void {
    if (this.bundle) {
      this.bundle.dbKey.fill(0);
      this.bundle.bioKey.fill(0);
      this.bundle.backupKey.fill(0);
      this.bundle = null;
    }
  }
}
