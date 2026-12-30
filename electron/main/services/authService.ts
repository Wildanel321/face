import crypto from 'node:crypto';
import type { AdminInfo, AuthState } from '../../shared/types';
import { hashPassword, validatePasswordStrength, verifyPassword } from '../crypto/password';
import type { Repositories } from '../db/repositories';
import { logger } from '../logger';

interface SessionRecord {
  token: string;
  adminId: number;
  username: string;
  expiresAtMs: number;
}

export class AuthService {
  private session: SessionRecord | null = null;
  private failedAttempts = 0;
  private lockedUntilMs = 0;

  constructor(
    private repos: Repositories,
    private getTimeoutMinutes: () => number,
    private isDpapiAvailable: () => boolean,
    private getEncryptionStatus: () => 'SQLCIPHER_AES256' | 'DEGRADED'
  ) {}

  setRepositories(repos: Repositories): void {
    this.repos = repos;
  }

  needsSetup(): boolean {
    return this.repos.countAdmins() === 0;
  }

  getAuthState(): AuthState {
    const active = this.getActiveSession();
    let admin: AdminInfo | null = null;
    if (active) {
      const row = this.repos.findAdminById(active.adminId);
      if (row) {
        admin = { id: row.id, username: row.username, createdAt: row.created_at, updatedAt: row.updated_at };
      }
    }
    return {
      needsSetup: this.needsSetup(),
      authenticated: Boolean(admin),
      admin,
      sessionExpiresAt: active ? new Date(active.expiresAtMs).toISOString() : null,
      dpapiAvailable: this.isDpapiAvailable(),
      encryptionStatus: this.getEncryptionStatus(),
    };
  }

  getActiveSession(): SessionRecord | null {
    if (!this.session) return null;
    if (Date.now() >= this.session.expiresAtMs) {
      logger.info('AuthService', 'Admin session expired', { adminId: this.session.adminId });
      this.repos.logAudit({
        adminId: this.session.adminId,
        action: 'SESSION_EXPIRED',
        entityType: 'admin',
        entityId: this.session.adminId,
      });
      this.session = null;
      return null;
    }
    return this.session;
  }

  touchSession(): void {
    const active = this.getActiveSession();
    if (!active) return;
    active.expiresAtMs = Date.now() + Math.max(5, this.getTimeoutMinutes()) * 60 * 1000;
  }

  requireAdmin(): SessionRecord {
    const active = this.getActiveSession();
    if (!active) {
      throw new Error('UNAUTHORIZED: Sesi administrator tidak valid atau telah berakhir.');
    }
    this.touchSession();
    return active;
  }

  private createSession(adminId: number, username: string): SessionRecord {
    const token = crypto.randomBytes(32).toString('hex');
    const timeoutMin = Math.max(5, this.getTimeoutMinutes());
    const rec: SessionRecord = {
      token,
      adminId,
      username,
      expiresAtMs: Date.now() + timeoutMin * 60 * 1000,
    };
    this.session = rec;
    return rec;
  }

  async setupInitialAdmin(username: string, password: string): Promise<AuthState> {
    if (!this.needsSetup()) {
      throw new Error('Administrator awal sudah dikonfigurasi.');
    }
    const cleanUser = username.trim();
    if (cleanUser.length < 3 || cleanUser.length > 40 || !/^[a-zA-Z0-9._-]+$/.test(cleanUser)) {
      throw new Error('Username harus 3-40 karakter (huruf, angka, titik, garis bawah, atau hubung).');
    }
    const check = validatePasswordStrength(password);
    if (!check.ok) throw new Error(check.reason);

    const passwordHash = await hashPassword(password);
    const admin = this.repos.createAdmin(cleanUser, passwordHash);
    this.repos.logAudit({
      adminId: admin.id,
      action: 'ADMIN_SETUP',
      entityType: 'admin',
      entityId: admin.id,
      newValue: { username: admin.username },
    });
    this.createSession(admin.id, admin.username);
    logger.info('AuthService', 'Initial administrator account created', { username: admin.username });
    return this.getAuthState();
  }

  async login(username: string, password: string): Promise<AuthState> {
    if (Date.now() < this.lockedUntilMs) {
      const waitSec = Math.ceil((this.lockedUntilMs - Date.now()) / 1000);
      throw new Error(`Terlalu banyak percobaan login gagal. Coba lagi dalam ${waitSec} detik.`);
    }

    const row = this.repos.findAdminByUsername(username.trim());
    const valid = row ? await verifyPassword(password, row.password_hash) : false;

    if (!row || !valid) {
      this.failedAttempts++;
      if (this.failedAttempts >= 5) {
        this.lockedUntilMs = Date.now() + 60 * 1000; // 1 min lockout
        this.failedAttempts = 0;
      }
      this.repos.logAudit({
        adminId: row?.id ?? null,
        action: 'LOGIN_FAILED',
        entityType: 'admin',
        entityId: username.trim(),
      });
      logger.warn('AuthService', 'Failed login attempt', { username: username.trim() });
      throw new Error('Username atau kata sandi tidak valid.');
    }

    this.failedAttempts = 0;
    this.lockedUntilMs = 0;
    this.createSession(row.id, row.username);
    this.repos.logAudit({
      adminId: row.id,
      action: 'LOGIN_SUCCESS',
      entityType: 'admin',
      entityId: row.id,
    });
    logger.info('AuthService', 'Administrator logged in', { adminId: row.id });
    return this.getAuthState();
  }

  logout(): AuthState {
    if (this.session) {
      this.repos.logAudit({
        adminId: this.session.adminId,
        action: 'LOGOUT',
        entityType: 'admin',
        entityId: this.session.adminId,
      });
      logger.info('AuthService', 'Administrator logged out', { adminId: this.session.adminId });
      this.session = null;
    }
    return this.getAuthState();
  }

  async changePassword(currentPassword: string, newPassword: string): Promise<void> {
    const active = this.requireAdmin();
    const row = this.repos.findAdminById(active.adminId);
    if (!row) throw new Error('Akun administrator tidak ditemukan.');
    const ok = await verifyPassword(currentPassword, row.password_hash);
    if (!ok) {
      throw new Error('Kata sandi saat ini tidak sesuai.');
    }
    const check = validatePasswordStrength(newPassword);
    if (!check.ok) throw new Error(check.reason);

    const newHash = await hashPassword(newPassword);
    this.repos.updateAdminPassword(row.id, newHash);
    this.repos.logAudit({
      adminId: row.id,
      action: 'PASSWORD_CHANGED',
      entityType: 'admin',
      entityId: row.id,
    });
    logger.info('AuthService', 'Administrator password updated', { adminId: row.id });
  }
}
