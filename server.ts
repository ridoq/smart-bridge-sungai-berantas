import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import express, { type NextFunction, type Request, type Response } from 'express';
import { WebSocket, WebSocketServer } from 'ws';
import {
  BridgeMonitoringEngine,
  DEVICE_IDS,
  generateSyntheticNodePayload,
  validateSensorPayload,
} from './src/domain/bridgeEngine';
import { OperatorAuthManager } from './src/domain/authManager';
import type { DeviceId, SimulationPresetId } from './src/domain/types';

const PORT = Number(process.env.PORT) || 3000;
const IS_PROD = process.env.NODE_ENV === 'production';
const ALLOWED_ORIGINS = (process.env.ALLOWED_ORIGINS || '')
  .split(',')
  .map((o) => o.trim().replace(/\/+$/, ''))
  .filter(Boolean);

// Server-side API key for ESP32 sensor ingestion (never exposed to public clients)
const ENV_SENSOR_API_KEY = process.env.SENSOR_API_KEY?.trim() || '';
const RUNTIME_SENSOR_API_KEY = ENV_SENSOR_API_KEY || crypto.randomBytes(18).toString('hex');
const SENSOR_KEY_SOURCE = ENV_SENSOR_API_KEY ? 'env' : 'ephemeral-runtime';

const engine = new BridgeMonitoringEngine();
const authManager = new OperatorAuthManager(process.env.OPERATOR_PIN, '123456');

function constantTimeMatch(provided: string, expected: string): boolean {
  const a = Buffer.from(provided, 'utf8');
  const b = Buffer.from(expected, 'utf8');
  if (a.length !== b.length) return false;
  return crypto.timingSafeEqual(a, b);
}

function extractBearerToken(req: Request): string | null {
  const authHeader = req.headers.authorization;
  if (!authHeader || typeof authHeader !== 'string') return null;
  if (!authHeader.startsWith('Bearer ')) return null;
  return authHeader.slice(7).trim() || null;
}

interface AuthedRequest extends Request {
  operatorInitials?: string;
  operatorToken?: string;
}

function requireOperator(req: AuthedRequest, res: Response, next: NextFunction): void {
  const token = extractBearerToken(req);
  const session = authManager.validateSession(token);
  if (!session.authenticated || !session.initials) {
    res.status(401).json({
      ok: false,
      error: 'Akses ditolak. Sesi operator tidak valid atau telah berakhir.',
    });
    return;
  }
  req.operatorInitials = session.initials;
  req.operatorToken = token ?? undefined;
  next();
}

// Seed 12 seconds of realistic initial history so charts render populated on first load
function seedInitialTelemetry(): void {
  const now = Date.now();
  for (let i = 11; i >= 0; i -= 1) {
    const ts = now - i * 1000;
    const includeFft = i === 11 || i === 6 || i === 1 || i === 0;
    for (const id of DEVICE_IDS) {
      const payload = generateSyntheticNodePayload(id, 12 - i, includeFft, false, ts);
      engine.ingestSensor(payload, ts);
    }
  }
}

seedInitialTelemetry();

async function startServer(): Promise<void> {
  const app = express();
  app.disable('x-powered-by');
  app.use(express.json({ limit: '64kb' }));

  // CORS support for decoupled frontend hosting (e.g., Netlify frontend -> Render backend)
  app.use((req, res, next) => {
    const reqOrigin = typeof req.headers.origin === 'string' ? req.headers.origin.replace(/\/+$/, '') : '';
    if (ALLOWED_ORIGINS.length > 0) {
      if (reqOrigin && ALLOWED_ORIGINS.includes(reqOrigin)) {
        res.setHeader('Access-Control-Allow-Origin', reqOrigin);
        res.setHeader('Vary', 'Origin');
      }
    } else {
      res.setHeader('Access-Control-Allow-Origin', '*');
    }
    res.setHeader('Access-Control-Allow-Methods', 'GET,POST,PUT,OPTIONS');
    res.setHeader('Access-Control-Allow-Headers', 'Content-Type,Authorization,x-api-key');
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  const server = http.createServer(app);
  const wss = new WebSocketServer({ server, path: '/ws/bridge' });

  function broadcastSnapshot(): void {
    if (wss.clients.size === 0) return;
    const payload = JSON.stringify({
      type: 'snapshot',
      data: engine.getSnapshot(),
    });
    for (const client of wss.clients) {
      if (client.readyState === WebSocket.OPEN) {
        client.send(payload);
      }
    }
  }

  wss.on('connection', (socket) => {
    socket.send(
      JSON.stringify({
        type: 'snapshot',
        data: engine.getSnapshot(),
      })
    );
  });

  // Built-in 3-node ESP32 demo sensor generator (1s deflection/vibration, 5s FFT/natural_freq)
  let generatorTick = 12;
  setInterval(() => {
    const now = Date.now();
    const demoState = engine.getDemoGeneratorState();
    let updated = false;

    if (demoState.enabled) {
      generatorTick += 1;
      const includeFft = generatorTick % 5 === 0;
      for (const id of DEVICE_IDS) {
        if (demoState.forcedOfflineNodes.includes(id)) {
          continue;
        }
        const payload = generateSyntheticNodePayload(
          id,
          generatorTick,
          includeFft,
          demoState.hazardBurstActive,
          now
        );
        engine.ingestSensor(payload, now);
        updated = true;
      }
    }

    if (engine.tick(now)) {
      updated = true;
    }

    if (updated) {
      broadcastSnapshot();
    }
  }, 1000);

  // --- Public Read-Only Endpoints ---

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, status: 'up', timestamp: new Date().toISOString() });
  });

  app.get('/api/bridge/state', (_req, res) => {
    res.json({ ok: true, mode: 'full-server', data: engine.getSnapshot() });
  });

  app.get('/api/prd/download', (req, res) => {
    const format = req.query.format === 'txt' ? 'txt' : 'md';
    const rootDir = path.resolve(process.cwd());
    const prdPath = path.resolve(rootDir, 'PRD.md');
    if (!prdPath.startsWith(rootDir + path.sep) || !fs.existsSync(prdPath)) {
      res.status(404).json({ ok: false, error: 'Dokumen PRD tidak ditemukan.' });
      return;
    }
    const content = fs.readFileSync(prdPath, 'utf8');
    const filename =
      format === 'txt'
        ? 'PRD-Smart-Bridge-Monitoring-Brantas.txt'
        : 'PRD-Smart-Bridge-Monitoring-Brantas.md';
    res.setHeader(
      'Content-Type',
      format === 'txt' ? 'text/plain; charset=utf-8' : 'text/markdown; charset=utf-8'
    );
    res.setHeader('Content-Disposition', `attachment; filename="${filename}"`);
    res.send(content);
  });

  // --- ESP32 Sensor Ingestion Endpoint (Requires Valid API Key) ---

  app.post('/api/sensor/ingest', (req, res) => {
    const rawKey = req.headers['x-api-key'];
    const apiKey = typeof rawKey === 'string' ? rawKey.trim() : '';
    if (!apiKey || !constantTimeMatch(apiKey, RUNTIME_SENSOR_API_KEY)) {
      res.status(401).json({
        ok: false,
        error: 'API key sensor tidak valid atau tidak disertakan.',
      });
      return;
    }

    const validated = validateSensorPayload(req.body);
    if (!validated.valid) {
      res.status(400).json({ ok: false, error: validated.error });
      return;
    }

    const result = engine.ingestSensor(validated.payload);
    broadcastSnapshot();
    res.json(result);
  });

  // --- Operator Authentication Endpoints ---

  app.get('/api/operator/auth-status', (_req, res) => {
    const lock = authManager.getLockoutStatus();
    res.json({
      ok: true,
      pinConfigured: authManager.isPinConfigured(),
      envManaged: authManager.isEnvManaged(),
      locked: lock.locked,
      lockedRemainingSeconds: lock.remainingSeconds,
      failedAttempts: lock.failedAttempts,
    });
  });

  app.post('/api/operator/claim-pin', (req, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const result = authManager.claimPin(pin);
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    res.json({ ok: true, message: 'PIN 6 digit operator berhasil diaktifkan.' });
  });

  app.post('/api/operator/login', (req, res) => {
    const pin = typeof req.body?.pin === 'string' ? req.body.pin.trim() : '';
    const initials = typeof req.body?.initials === 'string' ? req.body.initials.trim() : '';
    const result = authManager.login(pin, initials);
    if (!result.ok) {
      res.status(result.status).json({
        ok: false,
        error: result.error,
        lockedRemainingSeconds: result.lockedRemainingSeconds ?? 0,
      });
      return;
    }

    engine.recordOperatorLog(
      result.initials,
      'OPERATOR_LOGIN',
      `Operator ${result.initials} masuk ke Panel Operator (sesi 30 menit).`
    );

    res.json({
      ok: true,
      token: result.token,
      initials: result.initials,
      expiresAtMs: result.expiresAtMs,
    });
  });

  app.post('/api/operator/logout', (req, res) => {
    const token = extractBearerToken(req);
    authManager.logout(token);
    res.json({ ok: true });
  });

  app.get('/api/operator/me', (req, res) => {
    const token = extractBearerToken(req);
    const session = authManager.validateSession(token);
    res.json({ ok: true, session });
  });

  // --- Protected Operator Endpoints (Require Valid Session) ---

  app.post('/api/operator/emergency', requireOperator, (req: AuthedRequest, res) => {
    const reason = typeof req.body?.reason === 'string' ? req.body.reason : '';
    const result = engine.activateEmergency(reason, req.operatorInitials ?? 'OP');
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    broadcastSnapshot();
    res.json({ ok: true, data: result.snapshot });
  });

  app.post('/api/operator/emergency/revoke', requireOperator, (req: AuthedRequest, res) => {
    const note = typeof req.body?.note === 'string' ? req.body.note : '';
    const result = engine.revokeEmergency(req.operatorInitials ?? 'OP', note);
    broadcastSnapshot();
    res.json({ ok: true, data: result.snapshot });
  });

  app.post('/api/operator/simulation/start', requireOperator, (req: AuthedRequest, res) => {
    const preset = req.body?.preset as SimulationPresetId;
    const result = engine.startSimulation(preset, req.operatorInitials ?? 'OP');
    if (!result.ok) {
      res.status(409).json({ ok: false, error: result.error });
      return;
    }
    broadcastSnapshot();
    res.json({ ok: true, data: result.snapshot });
  });

  app.post('/api/operator/simulation/stop', requireOperator, (req: AuthedRequest, res) => {
    const result = engine.stopSimulation(req.operatorInitials ?? 'OP');
    broadcastSnapshot();
    res.json({ ok: true, data: result.snapshot });
  });

  app.put('/api/operator/thresholds', requireOperator, (req: AuthedRequest, res) => {
    const result = engine.updateThresholds(req.body, req.operatorInitials ?? 'OP');
    if (!result.ok) {
      res.status(400).json({ ok: false, error: result.error });
      return;
    }
    broadcastSnapshot();
    res.json({ ok: true, thresholds: result.thresholds, data: result.snapshot });
  });

  app.get('/api/operator/logs', requireOperator, (_req, res) => {
    res.json({ ok: true, data: engine.getLogs() });
  });

  app.get('/api/operator/esp32-guide', requireOperator, (_req, res) => {
    res.json({
      ok: true,
      endpoint: '/api/sensor/ingest',
      headerName: 'x-api-key',
      keySource: SENSOR_KEY_SOURCE,
      activeApiKey: RUNTIME_SENSOR_API_KEY,
    });
  });

  app.post('/api/operator/demo-generator', requireOperator, (req: AuthedRequest, res) => {
    const update: {
      enabled?: boolean;
      forcedOfflineNodes?: DeviceId[];
      hazardBurstActive?: boolean;
    } = {};
    if (typeof req.body?.enabled === 'boolean') {
      update.enabled = req.body.enabled;
    }
    if (Array.isArray(req.body?.forcedOfflineNodes)) {
      update.forcedOfflineNodes = req.body.forcedOfflineNodes.filter((id: unknown) =>
        DEVICE_IDS.includes(id as DeviceId)
      );
    }
    if (typeof req.body?.hazardBurstActive === 'boolean') {
      update.hazardBurstActive = req.body.hazardBurstActive;
    }
    const nextState = engine.setDemoGeneratorState(update);
    broadcastSnapshot();
    res.json({ ok: true, demoGenerator: nextState, data: engine.getSnapshot() });
  });

  // --- Frontend Static / Vite Dev Middleware ---
  if (!IS_PROD) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    const indexHtml = path.join(distDir, 'index.html');
    if (fs.existsSync(indexHtml)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(indexHtml);
      });
    } else {
      app.get('/', (_req, res) => {
        res.json({
          ok: true,
          service: 'Smart Bridge Monitoring API — Jembatan Sungai Brantas',
          health: '/api/health',
          state: '/api/bridge/state',
        });
      });
    }
  }

  server.listen(PORT, '0.0.0.0', () => {
    console.log(`Smart Bridge Monitoring server listening on http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
