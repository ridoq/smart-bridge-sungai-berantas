import crypto from 'node:crypto';
import type { OperatorSessionInfo } from './types';

export const MAX_FAILED_PIN_ATTEMPTS = 5;
export const LOCKOUT_DURATION_MS = 5 * 60 * 1000; // 5 minutes
export const SESSION_TIMEOUT_MS = 30 * 60 * 1000; // 30 minutes

interface SessionRecord {
  token: string;
  initials: string;
  createdAtMs: number;
  lastActiveMs: number;
}

interface StoredPinHash {
  salt: string;
  hashHex: string;
}

export class OperatorAuthManager {
  private envPin: string | null;
  private claimedHash: StoredPinHash | null = null;
  private failedAttempts = 0;
  private lockedUntilMs: number | null = null;
  private sessions = new Map<string, SessionRecord>();

  constructor(envPin?: string | null, fallbackDemoPin?: string | null) {
    const trimmed = envPin?.trim() ?? '';
    this.envPin = /^\d{6}$/.test(trimmed) ? trimmed : null;
    if (this.envPin === null && fallbackDemoPin && /^\d{6}$/.test(fallbackDemoPin.trim())) {
      const salt = crypto.randomBytes(16).toString('hex');
      const hashHex = crypto.scryptSync(fallbackDemoPin.trim(), salt, 32).toString('hex');
      this.claimedHash = { salt, hashHex };
    }
  }

  public isPinConfigured(): boolean {
    return this.envPin !== null || this.claimedHash !== null;
  }

  public isEnvManaged(): boolean {
    return this.envPin !== null;
  }

  public getLockoutStatus(nowMs = Date.now()): {
    locked: boolean;
    remainingSeconds: number;
    failedAttempts: number;
  } {
    if (this.lockedUntilMs !== null && nowMs < this.lockedUntilMs) {
      return {
        locked: true,
        remainingSeconds: Math.ceil((this.lockedUntilMs - nowMs) / 1000),
        failedAttempts: this.failedAttempts,
      };
    }
    if (this.lockedUntilMs !== null && nowMs >= this.lockedUntilMs) {
      this.lockedUntilMs = null;
      this.failedAttempts = 0;
    }
    return {
      locked: false,
      remainingSeconds: 0,
      failedAttempts: this.failedAttempts,
    };
  }

  public claimPin(pin: string): { ok: true } | { ok: false; error: string } {
    if (this.isPinConfigured()) {
      return { ok: false, error: 'PIN operator sudah dikonfigurasi dan terkunci.' };
    }
    if (!/^\d{6}$/.test(pin)) {
      return { ok: false, error: 'PIN harus terdiri dari tepat 6 digit angka.' };
    }
    const salt = crypto.randomBytes(16).toString('hex');
    const hashHex = crypto.scryptSync(pin, salt, 32).toString('hex');
    this.claimedHash = { salt, hashHex };
    return { ok: true };
  }

  private verifyPinConstantTime(pin: string): boolean {
    if (!/^\d{6}$/.test(pin)) return false;

    if (this.envPin !== null) {
      const a = Buffer.from(pin, 'utf8');
      const b = Buffer.from(this.envPin, 'utf8');
      if (a.length !== b.length) return false;
      return crypto.timingSafeEqual(a, b);
    }

    if (this.claimedHash !== null) {
      const derived = crypto.scryptSync(pin, this.claimedHash.salt, 32);
      const expected = Buffer.from(this.claimedHash.hashHex, 'hex');
      if (derived.length !== expected.length) return false;
      return crypto.timingSafeEqual(derived, expected);
    }

    return false;
  }

  public login(
    pin: string,
    rawInitials: string,
    nowMs = Date.now()
  ):
    | { ok: true; token: string; initials: string; expiresAtMs: number }
    | { ok: false; status: number; error: string; lockedRemainingSeconds?: number } {
    if (!this.isPinConfigured()) {
      return {
        ok: false,
        status: 400,
        error: 'PIN operator belum diaktifkan. Silakan atur PIN 6 digit terlebih dahulu.',
      };
    }

    const lock = this.getLockoutStatus(nowMs);
    if (lock.locked) {
      return {
        ok: false,
        status: 429,
        error: `Terlalu banyak percobaan gagal. Login dikunci selama ${lock.remainingSeconds} detik.`,
        lockedRemainingSeconds: lock.remainingSeconds,
      };
    }

    const initials = rawInitials.trim().toUpperCase();
    if (!/^[A-Z0-9]{2,8}$/.test(initials)) {
      return {
        ok: false,
        status: 400,
        error: 'Inisial operator wajib diisi (2–8 huruf/angka, contoh: AR).',
      };
    }

    if (!this.verifyPinConstantTime(pin)) {
      this.failedAttempts += 1;
      if (this.failedAttempts >= MAX_FAILED_PIN_ATTEMPTS) {
        this.lockedUntilMs = nowMs + LOCKOUT_DURATION_MS;
        return {
          ok: false,
          status: 429,
          error: 'PIN salah 5 kali berturut-turut. Login dikunci selama 5 menit.',
          lockedRemainingSeconds: Math.ceil(LOCKOUT_DURATION_MS / 1000),
        };
      }
      const remainingTries = MAX_FAILED_PIN_ATTEMPTS - this.failedAttempts;
      return {
        ok: false,
        status: 401,
        error: `PIN tidak valid. Sisa percobaan: ${remainingTries} kali.`,
      };
    }

    this.failedAttempts = 0;
    this.lockedUntilMs = null;

    const token = crypto.randomBytes(32).toString('hex');
    this.sessions.set(token, {
      token,
      initials,
      createdAtMs: nowMs,
      lastActiveMs: nowMs,
    });

    return {
      ok: true,
      token,
      initials,
      expiresAtMs: nowMs + SESSION_TIMEOUT_MS,
    };
  }

  public validateSession(token: string | null | undefined, nowMs = Date.now()): OperatorSessionInfo {
    if (!token) {
      return { authenticated: false, initials: null, expiresAtMs: null };
    }
    const record = this.sessions.get(token);
    if (!record) {
      return { authenticated: false, initials: null, expiresAtMs: null };
    }
    if (nowMs - record.lastActiveMs > SESSION_TIMEOUT_MS) {
      this.sessions.delete(token);
      return { authenticated: false, initials: null, expiresAtMs: null };
    }
    record.lastActiveMs = nowMs;
    return {
      authenticated: true,
      initials: record.initials,
      expiresAtMs: record.lastActiveMs + SESSION_TIMEOUT_MS,
    };
  }

  public logout(token: string | null | undefined): void {
    if (token) {
      this.sessions.delete(token);
    }
  }
}
