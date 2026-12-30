import fs from 'node:fs';
import path from 'node:path';

export type LogLevel = 'info' | 'warn' | 'error' | 'debug';

const SENSITIVE_KEYS = new Set([
  'password',
  'passwordHash',
  'password_hash',
  'newPassword',
  'currentPassword',
  'embedding',
  'encryptedEmbedding',
  'encrypted_embedding',
  'key',
  'dbKey',
  'masterKey',
  'token',
  'sessionToken',
  'pin',
  'secret',
  'photoDataUrl',
]);

function redact(value: unknown, depth = 0): unknown {
  if (depth > 5 || value === null || value === undefined) return value;
  if (Array.isArray(value)) {
    if (value.length > 32 && value.every((v) => typeof v === 'number')) {
      return `[REDACTED_VECTOR len=${value.length}]`;
    }
    return value.slice(0, 20).map((item) => redact(item, depth + 1));
  }
  if (value instanceof Uint8Array || Buffer.isBuffer(value)) {
    return `[BINARY len=${value.byteLength}]`;
  }
  if (typeof value === 'object') {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
      if (SENSITIVE_KEYS.has(k)) {
        out[k] = '[REDACTED]';
      } else {
        out[k] = redact(v, depth + 1);
      }
    }
    return out;
  }
  if (typeof value === 'string' && value.length > 1000) {
    return `${value.slice(0, 200)}...[truncated len=${value.length}]`;
  }
  return value;
}

class StructuredLogger {
  private logFile: string | null = null;
  private maxFileBytes = 5 * 1024 * 1024; // 5 MB rotation

  init(logsDir: string): void {
    fs.mkdirSync(logsDir, { recursive: true });
    this.logFile = path.join(logsDir, 'app.log');
  }

  private write(level: LogLevel, module: string, message: string, meta?: unknown): void {
    const entry = {
      ts: new Date().toISOString(),
      level,
      module,
      message,
      ...(meta !== undefined ? { meta: redact(meta) } : {}),
    };
    const line = JSON.stringify(entry);
    if (level === 'error') {
      console.error(line);
    } else if (level === 'warn') {
      console.warn(line);
    } else {
      console.log(line);
    }

    if (!this.logFile) return;
    try {
      if (fs.existsSync(this.logFile)) {
        const stat = fs.statSync(this.logFile);
        if (stat.size >= this.maxFileBytes) {
          const rotated = `${this.logFile}.1`;
          if (fs.existsSync(rotated)) fs.unlinkSync(rotated);
          fs.renameSync(this.logFile, rotated);
        }
      }
      fs.appendFileSync(this.logFile, line + '\n', 'utf8');
    } catch {
      // Never crash the app due to logging errors
    }
  }

  info(module: string, message: string, meta?: unknown): void {
    this.write('info', module, message, meta);
  }

  warn(module: string, message: string, meta?: unknown): void {
    this.write('warn', module, message, meta);
  }

  error(module: string, message: string, meta?: unknown): void {
    this.write('error', module, message, meta);
  }

  debug(module: string, message: string, meta?: unknown): void {
    this.write('debug', module, message, meta);
  }
}

export const logger = new StructuredLogger();
