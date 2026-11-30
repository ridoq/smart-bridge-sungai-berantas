import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import {
  BridgeMonitoringEngine,
  DEVICE_IDS,
  generateSyntheticNodePayload,
  validateSensorPayload,
} from '../../src/domain/bridgeEngine';
import type { SimulationPresetId } from '../../src/domain/types';

// Netlify Functions v2 route config: handles all /api/* requests serverlessly
export const config = {
  path: '/api/*',
};

const MAX_FAILED_ATTEMPTS = 5;
const LOCKOUT_MS = 5 * 60 * 1000;
const SESSION_TTL_MS = 30 * 60 * 1000;

const ENV_PIN = (process.env.OPERATOR_PIN || '').trim();
const ACTIVE_PIN = /^\d{6}$/.test(ENV_PIN) ? ENV_PIN : '123456';
const ENV_MANAGED_PIN = /^\d{6}$/.test(ENV_PIN);

const ENV_SENSOR_API_KEY = (process.env.SENSOR_API_KEY || '').trim();
const ACTIVE_SENSOR_API_KEY =
  ENV_SENSOR_API_KEY || crypto.createHash('sha256').update(`sbm-sensor-${ACTIVE_PIN}`).digest('hex').slice(0, 32);
const SENSOR_KEY_SOURCE = ENV_SENSOR_API_KEY ? 'env' : 'serverless-derived';

const TOKEN_SECRET =
  (process.env.SESSION_SECRET || '').trim() ||
  crypto.createHash('sha256').update(`sbm-hmac-${ACTIVE_PIN}-${ACTIVE_SENSOR_API_KEY}`).digest('hex');

// Warm-instance lockout tracking & snapshot engine (stateless HMAC handles cross-instance sessions)
let failedAttempts = 0;
let lockedUntilMs: number | null = null;

function createSeededEngine(): BridgeMonitoringEngine {
  const eng = new BridgeMonitoringEngine();
  const now = Date.now();
  for (let i = 11; i >= 0; i -= 1) {
    const ts = now - i * 1000;
    const includeFft = i === 11 || i === 6 || i === 1 || i === 0;
    for (const id of DEVICE_IDS) {
      eng.ingestSensor(generateSyntheticNodePayload(id, 12 - i, includeFft, false, ts), ts);
    }
  }
  return eng;
}

const warmEngine = createSeededEngine();

function constantTimeEquals(a: string, b: string): boolean {
  const bufA = Buffer.from(a, 'utf8');
  const bufB = Buffer.from(b, 'utf8');
  if (bufA.length !== bufB.length) return false;
  return crypto.timingSafeEqual(bufA, bufB);
}

function signSessionToken(initials: string, nowMs = Date.now()): { token: string; expiresAtMs: number } {
  const expiresAtMs = nowMs + SESSION_TTL_MS;
  const payload = Buffer.from(JSON.stringify({ initials, exp: expiresAtMs }), 'utf8').toString('base64url');
  const sig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  return { token: `${payload}.${sig}`, expiresAtMs };
}

function verifySessionToken(
  token: string | null | undefined,
  nowMs = Date.now()
): { authenticated: boolean; initials: string | null; expiresAtMs: number | null } {
  if (!token || !token.includes('.')) {
    return { authenticated: false, initials: null, expiresAtMs: null };
  }
  const [payload, sig] = token.split('.');
  if (!payload || !sig) {
    return { authenticated: false, initials: null, expiresAtMs: null };
  }
  const expectedSig = crypto.createHmac('sha256', TOKEN_SECRET).update(payload).digest('base64url');
  if (!constantTimeEquals(sig, expectedSig)) {
    return { authenticated: false, initials: null, expiresAtMs: null };
  }
  try {
    const decoded = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as {
      initials?: string;
      exp?: number;
    };
    if (
      typeof decoded.initials !== 'string' ||
      typeof decoded.exp !== 'number' ||
      nowMs > decoded.exp
    ) {
      return { authenticated: false, initials: null, expiresAtMs: null };
    }
    return { authenticated: true, initials: decoded.initials, expiresAtMs: decoded.exp };
  } catch {
    return { authenticated: false, initials: null, expiresAtMs: null };
  }
}

function getLockStatus(nowMs = Date.now()): {
  locked: boolean;
  remainingSeconds: number;
  failedAttempts: number;
} {
  if (lockedUntilMs !== null && nowMs < lockedUntilMs) {
    return {
      locked: true,
      remainingSeconds: Math.ceil((lockedUntilMs - nowMs) / 1000),
      failedAttempts,
    };
  }
  if (lockedUntilMs !== null && nowMs >= lockedUntilMs) {
    lockedUntilMs = null;
    failedAttempts = 0;
  }
  return { locked: false, remainingSeconds: 0, failedAttempts };
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'Content-Type': 'application/json; charset=utf-8',
      'Cache-Control': 'no-store',
    },
  });
}

function extractBearer(req: Request): string | null {
  const auth = req.headers.get('authorization');
  if (!auth || !auth.startsWith('Bearer ')) return null;
  return auth.slice(7).trim() || null;
}

async function readJsonBody(req: Request): Promise<Record<string, unknown>> {
  try {
    const parsed = await req.json();
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, unknown>) : {};
  } catch {
    return {};
  }
}

export default async function handler(req: Request): Promise<Response> {
  const url = new URL(req.url);
  const rawPath = url.pathname.replace(/\/+$/, '');
  const pathname = rawPath.replace(/^\/\.netlify\/functions\/api(?=\/|$)/, '/api');
  const method = req.method.toUpperCase();

  if (method === 'OPTIONS') {
    return new Response(null, { status: 204 });
  }

  // --- Health & Public State ---
  if (method === 'GET' && pathname === '/api/health') {
    return jsonResponse({
      ok: true,
      mode: 'serverless',
      status: 'up',
      timestamp: new Date().toISOString(),
    });
  }

  if (method === 'GET' && pathname === '/api/bridge/state') {
    return jsonResponse({
      ok: true,
      mode: 'serverless',
      data: warmEngine.getSnapshot(),
    });
  }

  // --- PRD Download ---
  if (method === 'GET' && pathname === '/api/prd/download') {
    const format = url.searchParams.get('format') === 'txt' ? 'txt' : 'md';
    const candidatePaths = [
      path.resolve(process.cwd(), 'PRD.md'),
      path.resolve(process.cwd(), 'public', 'PRD.md'),
    ];
    const found = candidatePaths.find((p) => fs.existsSync(p));
    if (!found) {
      return jsonResponse({ ok: false, error: 'Dokumen PRD tidak ditemukan.' }, 404);
    }
    const content = fs.readFileSync(found, 'utf8');
    const filename =
      format === 'txt'
        ? 'PRD-Smart-Bridge-Monitoring-Brantas.txt'
        : 'PRD-Smart-Bridge-Monitoring-Brantas.md';
    return new Response(content, {
      status: 200,
      headers: {
        'Content-Type': format === 'txt' ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8',
        'Content-Disposition': `attachment; filename="${filename}"`,
      },
    });
  }

  // --- ESP32 Sensor Ingest (Requires x-api-key) ---
  if (method === 'POST' && pathname === '/api/sensor/ingest') {
    const apiKey = (req.headers.get('x-api-key') || '').trim();
    if (!apiKey || !constantTimeEquals(apiKey, ACTIVE_SENSOR_API_KEY)) {
      return jsonResponse(
        { ok: false, error: 'API key sensor tidak valid atau tidak disertakan.' },
        401
      );
    }
    const body = await readJsonBody(req);
    const validated = validateSensorPayload(body);
    if (!validated.valid) {
      return jsonResponse({ ok: false, error: validated.error }, 400);
    }
    const result = warmEngine.ingestSensor(validated.payload);
    return jsonResponse(result, 200);
  }

  // --- Operator Authentication (Serverless Verified) ---
  if (method === 'GET' && pathname === '/api/operator/auth-status') {
    const lock = getLockStatus();
    return jsonResponse({
      ok: true,
      pinConfigured: true,
      envManaged: ENV_MANAGED_PIN,
      locked: lock.locked,
      lockedRemainingSeconds: lock.remainingSeconds,
      failedAttempts: lock.failedAttempts,
    });
  }

  if (method === 'POST' && pathname === '/api/operator/login') {
    const lock = getLockStatus();
    if (lock.locked) {
      return jsonResponse(
        {
          ok: false,
          error: `Terlalu banyak percobaan gagal. Login dikunci selama ${lock.remainingSeconds} detik.`,
          lockedRemainingSeconds: lock.remainingSeconds,
        },
        429
      );
    }

    const body = await readJsonBody(req);
    const pin = typeof body.pin === 'string' ? body.pin.trim() : '';
    const rawInitials = typeof body.initials === 'string' ? body.initials.trim() : '';
    const initials = rawInitials.toUpperCase();

    if (!/^[A-Z0-9]{2,8}$/.test(initials)) {
      return jsonResponse(
        { ok: false, error: 'Inisial operator wajib diisi (2–8 huruf/angka, contoh: AR).' },
        400
      );
    }

    if (!/^\d{6}$/.test(pin) || !constantTimeEquals(pin, ACTIVE_PIN)) {
      failedAttempts += 1;
      if (failedAttempts >= MAX_FAILED_ATTEMPTS) {
        lockedUntilMs = Date.now() + LOCKOUT_MS;
        return jsonResponse(
          {
            ok: false,
            error: 'PIN salah 5 kali berturut-turut. Login dikunci selama 5 menit.',
            lockedRemainingSeconds: Math.ceil(LOCKOUT_MS / 1000),
          },
          429
        );
      }
      return jsonResponse(
        {
          ok: false,
          error: `PIN tidak valid. Sisa percobaan: ${MAX_FAILED_ATTEMPTS - failedAttempts} kali.`,
          lockedRemainingSeconds: 0,
        },
        401
      );
    }

    failedAttempts = 0;
    lockedUntilMs = null;
    const { token, expiresAtMs } = signSessionToken(initials);
    warmEngine.recordOperatorLog(
      initials,
      'OPERATOR_LOGIN',
      `Operator ${initials} masuk ke Panel Operator (sesi 30 menit).`
    );

    return jsonResponse({
      ok: true,
      token,
      initials,
      expiresAtMs,
    });
  }

  if (method === 'POST' && pathname === '/api/operator/logout') {
    return jsonResponse({ ok: true });
  }

  if (method === 'GET' && pathname === '/api/operator/me') {
    const session = verifySessionToken(extractBearer(req));
    return jsonResponse({ ok: true, session });
  }

  // --- Protected Operator Endpoints (Require Valid Signed Session Token) ---
  if (pathname.startsWith('/api/operator/')) {
    const session = verifySessionToken(extractBearer(req));
    if (!session.authenticated || !session.initials) {
      return jsonResponse(
        { ok: false, error: 'Akses ditolak. Sesi operator tidak valid atau telah berakhir.' },
        401
      );
    }

    if (method === 'GET' && pathname === '/api/operator/esp32-guide') {
      return jsonResponse({
        ok: true,
        endpoint: '/api/sensor/ingest',
        headerName: 'x-api-key',
        keySource: SENSOR_KEY_SOURCE,
        activeApiKey: ACTIVE_SENSOR_API_KEY,
      });
    }

    if (method === 'GET' && pathname === '/api/operator/logs') {
      return jsonResponse({ ok: true, data: warmEngine.getLogs() });
    }

    if (method === 'POST' && pathname === '/api/operator/emergency') {
      const body = await readJsonBody(req);
      const reason = typeof body.reason === 'string' ? body.reason : '';
      const result = warmEngine.activateEmergency(reason, session.initials);
      if (!result.ok) return jsonResponse({ ok: false, error: result.error }, 400);
      return jsonResponse({ ok: true, data: result.snapshot });
    }

    if (method === 'POST' && pathname === '/api/operator/emergency/revoke') {
      const body = await readJsonBody(req);
      const note = typeof body.note === 'string' ? body.note : '';
      const result = warmEngine.revokeEmergency(session.initials, note);
      return jsonResponse({ ok: true, data: result.snapshot });
    }

    if (method === 'POST' && pathname === '/api/operator/simulation/start') {
      const body = await readJsonBody(req);
      const preset = body.preset as SimulationPresetId;
      const result = warmEngine.startSimulation(preset, session.initials);
      if (!result.ok) return jsonResponse({ ok: false, error: result.error }, 409);
      return jsonResponse({ ok: true, data: result.snapshot });
    }

    if (method === 'POST' && pathname === '/api/operator/simulation/stop') {
      const result = warmEngine.stopSimulation(session.initials);
      return jsonResponse({ ok: true, data: result.snapshot });
    }

    if (method === 'PUT' && pathname === '/api/operator/thresholds') {
      const body = await readJsonBody(req);
      const result = warmEngine.updateThresholds(body, session.initials);
      if (!result.ok) return jsonResponse({ ok: false, error: result.error }, 400);
      return jsonResponse({ ok: true, thresholds: result.thresholds, data: result.snapshot });
    }
  }

  return jsonResponse({ ok: false, error: 'Endpoint API tidak ditemukan.' }, 404);
}
