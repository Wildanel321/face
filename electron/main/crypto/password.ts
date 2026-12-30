import { randomBytes, timingSafeEqual } from 'node:crypto';
import { argon2id } from 'hash-wasm';

const DEFAULT_MEMORY_KIB = 65536; // 64 MiB (OWASP recommended minimum for Argon2id)
const DEFAULT_ITERATIONS = 3;
const DEFAULT_PARALLELISM = 1;
const HASH_LENGTH = 32;

export async function hashPassword(password: string): Promise<string> {
  if (!password || password.length < 8) {
    throw new Error('Password harus minimal 8 karakter.');
  }
  const salt = randomBytes(16);
  const hash = await argon2id({
    password,
    salt,
    parallelism: DEFAULT_PARALLELISM,
    iterations: DEFAULT_ITERATIONS,
    memorySize: DEFAULT_MEMORY_KIB,
    hashLength: HASH_LENGTH,
    outputType: 'encoded',
  });
  return hash;
}

export async function verifyPassword(password: string, encodedHash: string): Promise<boolean> {
  if (!password || !encodedHash || !encodedHash.startsWith('$argon2id$')) {
    return false;
  }
  try {
    // Parse PHC string: $argon2id$v=19$m=65536,t=3,p=1$<saltB64>$<hashB64>
    const parts = encodedHash.split('$');
    if (parts.length !== 6) return false;
    const params = parts[3];
    const saltB64 = parts[4];
    const expectedB64 = parts[5];

    const mMatch = /m=(\d+)/.exec(params);
    const tMatch = /t=(\d+)/.exec(params);
    const pMatch = /p=(\d+)/.exec(params);
    if (!mMatch || !tMatch || !pMatch) return false;

    const memorySize = Number.parseInt(mMatch[1], 10);
    const iterations = Number.parseInt(tMatch[1], 10);
    const parallelism = Number.parseInt(pMatch[1], 10);
    const salt = Buffer.from(saltB64, 'base64');
    const expected = Buffer.from(expectedB64, 'base64');

    const derivedHex = await argon2id({
      password,
      salt,
      parallelism,
      iterations,
      memorySize,
      hashLength: expected.length,
      outputType: 'binary',
    });

    const derived = Buffer.from(derivedHex);
    if (derived.length !== expected.length) return false;
    return timingSafeEqual(derived, expected);
  } catch {
    return false;
  }
}

export function validatePasswordStrength(password: string): { ok: boolean; reason?: string } {
  if (password.length < 8) {
    return { ok: false, reason: 'Password minimal 8 karakter.' };
  }
  if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
    return { ok: false, reason: 'Password harus mengandung huruf dan angka.' };
  }
  return { ok: true };
}
