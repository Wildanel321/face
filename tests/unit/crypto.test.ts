import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { hashPassword, validatePasswordStrength, verifyPassword } from '../../electron/main/crypto/password';
import { KeyManager } from '../../electron/main/crypto/keyManager';

const tempDirs: string[] = [];
function makeTmpDir() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'wfa-crypto-'));
  tempDirs.push(dir);
  return dir;
}

afterEach(() => {
  while (tempDirs.length) {
    const d = tempDirs.pop()!;
    fs.rmSync(d, { recursive: true, force: true });
  }
});

describe('Password hashing (Argon2id)', () => {
  it('hashes with Argon2id and verifies matching password only', async () => {
    const hash = await hashPassword('WildanSecure2026!');
    expect(hash.startsWith('$argon2id$')).toBe(true);
    expect(await verifyPassword('WildanSecure2026!', hash)).toBe(true);
    expect(await verifyPassword('WrongPassword2026!', hash)).toBe(false);
    expect(await verifyPassword('', hash)).toBe(false);
  });

  it('validates password strength', () => {
    expect(validatePasswordStrength('short').ok).toBe(false);
    expect(validatePasswordStrength('onlyletters').ok).toBe(false);
    expect(validatePasswordStrength('12345678').ok).toBe(false);
    expect(validatePasswordStrength('StrongPass1').ok).toBe(true);
  });
});

describe('KeyManager AES-256-GCM encryption', () => {
  it('round-trips biometric embeddings and detects tampering', () => {
    const km = new KeyManager(makeTmpDir());
    const vec = Array.from({ length: 128 }, (_, i) => Math.sin(i * 0.1));
    const enc = km.encryptEmbedding(vec);
    expect(enc.byteLength).toBeGreaterThan(128 * 4);
    const dec = km.decryptEmbedding(enc);
    expect(dec).toHaveLength(128);
    expect(dec[5]).toBeCloseTo(vec[5], 5);

    // Flip 1 byte in ciphertext — GCM auth tag must reject
    enc[enc.length - 1] ^= 0xff;
    expect(() => km.decryptEmbedding(enc)).toThrow();
    km.dispose();
  });

  it('encrypts & decrypts backups with both default key and custom password', () => {
    const km = new KeyManager(makeTmpDir());
    const payload = Buffer.from('SQLCIPHER_BINARY_SAMPLE_DATA_2026');

    const b1 = km.encryptBackupBuffer(payload);
    expect(km.decryptBackupBuffer(b1).equals(payload)).toBe(true);

    const b2 = km.encryptBackupBuffer(payload, 'BackupPass99!');
    expect(km.decryptBackupBuffer(b2, 'BackupPass99!').equals(payload)).toBe(true);
    expect(() => km.decryptBackupBuffer(b2, 'WrongPass!')).toThrow();
    expect(() => km.decryptBackupBuffer(b2)).toThrow();
    km.dispose();
  });
});
