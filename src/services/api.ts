import { useEffect, useState } from 'react';
import { serverlessRuntime } from './serverlessEngine';
import type {
  BridgeSnapshot,
  DemoGeneratorState,
  DeviceId,
  IncidentLogEntry,
  OperatorLogEntry,
  SensorHistoryEntry,
  SimulationPresetId,
  ThresholdConfig,
} from '../domain/types';

export type BackendMode = 'full-server' | 'serverless' | 'static';

// Optional external backend URL; leave empty for Netlify Serverless (same-origin /api/*) or full-stack hosting
const API_BASE_URL = (import.meta.env.VITE_API_BASE_URL || '').trim().replace(/\/+$/, '');

export function apiUrl(path: string): string {
  const normalized = path.startsWith('/') ? path : `/${path}`;
  return API_BASE_URL ? `${API_BASE_URL}${normalized}` : normalized;
}

export function getBridgeWsUrl(): string {
  if (API_BASE_URL) {
    const wsBase = API_BASE_URL.replace(/^https:\/\//i, 'wss://').replace(/^http:\/\//i, 'ws://');
    return `${wsBase}/ws/bridge`;
  }
  const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${protocol}//${window.location.host}/ws/bridge`;
}

// Operator session state held strictly in JS memory (never localStorage/sessionStorage)
let inMemoryOperatorToken: string | null = null;
let inMemoryOperatorInitials: string | null = null;
let inMemoryOperatorExpiresAtMs: number | null = null;
let detectedBackendMode: BackendMode = 'full-server';

export function setOperatorToken(token: string | null): void {
  inMemoryOperatorToken = token;
  if (!token) {
    inMemoryOperatorInitials = null;
    inMemoryOperatorExpiresAtMs = null;
  }
}

export function getOperatorToken(): string | null {
  return inMemoryOperatorToken;
}

function assertServerlessSession(): string {
  if (
    !inMemoryOperatorToken ||
    !inMemoryOperatorInitials ||
    (inMemoryOperatorExpiresAtMs !== null && Date.now() > inMemoryOperatorExpiresAtMs)
  ) {
    setOperatorToken(null);
    const err = new Error('Akses ditolak. Sesi operator tidak valid atau telah berakhir.') as Error & {
      status?: number;
    };
    err.status = 401;
    throw err;
  }
  return inMemoryOperatorInitials;
}

async function apiFetch<T>(path: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryOperatorToken) {
    headers.set('Authorization', `Bearer ${inMemoryOperatorToken}`);
  }
  const res = await fetch(apiUrl(path), { ...options, headers });
  const contentType = res.headers.get('content-type') || '';
  if (!contentType.includes('application/json')) {
    const err = new Error(
      'Fungsi API serverless belum merespons JSON. Pastikan deploy Netlify Functions selesai.'
    ) as Error & { status?: number; isStaticHost?: boolean };
    err.status = res.status;
    err.isStaticHost = !API_BASE_URL;
    throw err;
  }

  const data = await res.json().catch(() => ({ ok: false, error: 'Respons server tidak valid.' }));
  if (!res.ok) {
    const err = new Error(data?.error || `HTTP ${res.status}`) as Error & {
      status?: number;
      lockedRemainingSeconds?: number;
    };
    err.status = res.status;
    err.lockedRemainingSeconds = data?.lockedRemainingSeconds;
    throw err;
  }
  return data as T;
}

export interface AuthStatusResponse {
  ok: true;
  pinConfigured: boolean;
  envManaged: boolean;
  locked: boolean;
  lockedRemainingSeconds: number;
  failedAttempts: number;
}

export function fetchBridgeState(): Promise<{
  ok: true;
  mode?: 'full-server' | 'serverless';
  data: BridgeSnapshot;
}> {
  return apiFetch('/api/bridge/state');
}

export function fetchAuthStatus(): Promise<AuthStatusResponse> {
  return apiFetch('/api/operator/auth-status');
}

export function claimOperatorPin(pin: string): Promise<{ ok: true; message: string }> {
  return apiFetch('/api/operator/claim-pin', {
    method: 'POST',
    body: JSON.stringify({ pin }),
  });
}

export async function loginOperator(
  pin: string,
  initials: string
): Promise<{ ok: true; token: string; initials: string; expiresAtMs: number }> {
  // Always verified server-side (Express server.ts OR Netlify Function /api/operator/login)
  const res = await apiFetch<{ ok: true; token: string; initials: string; expiresAtMs: number }>(
    '/api/operator/login',
    {
      method: 'POST',
      body: JSON.stringify({ pin, initials }),
    }
  );
  inMemoryOperatorToken = res.token;
  inMemoryOperatorInitials = res.initials;
  inMemoryOperatorExpiresAtMs = res.expiresAtMs;
  if (detectedBackendMode === 'serverless') {
    serverlessRuntime.recordLogin(res.initials);
  }
  return res;
}

export async function logoutOperator(): Promise<{ ok: true }> {
  try {
    return await apiFetch('/api/operator/logout', { method: 'POST' });
  } finally {
    setOperatorToken(null);
  }
}

export async function activateEmergencyApi(
  reason: string
): Promise<{ ok: true; data: BridgeSnapshot }> {
  if (detectedBackendMode === 'serverless') {
    const initials = assertServerlessSession();
    const data = serverlessRuntime.activateEmergency(reason, initials);
    return { ok: true, data };
  }
  return apiFetch('/api/operator/emergency', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export async function revokeEmergencyApi(
  note?: string
): Promise<{ ok: true; data: BridgeSnapshot }> {
  if (detectedBackendMode === 'serverless') {
    const initials = assertServerlessSession();
    const data = serverlessRuntime.revokeEmergency(initials, note ?? '');
    return { ok: true, data };
  }
  return apiFetch('/api/operator/emergency/revoke', {
    method: 'POST',
    body: JSON.stringify({ note: note ?? '' }),
  });
}

export async function startSimulationApi(
  preset: SimulationPresetId
): Promise<{ ok: true; data: BridgeSnapshot }> {
  if (detectedBackendMode === 'serverless') {
    const initials = assertServerlessSession();
    const data = serverlessRuntime.startSimulation(preset, initials);
    return { ok: true, data };
  }
  return apiFetch('/api/operator/simulation/start', {
    method: 'POST',
    body: JSON.stringify({ preset }),
  });
}

export async function stopSimulationApi(): Promise<{ ok: true; data: BridgeSnapshot }> {
  if (detectedBackendMode === 'serverless') {
    const initials = assertServerlessSession();
    const data = serverlessRuntime.stopSimulation(initials);
    return { ok: true, data };
  }
  return apiFetch('/api/operator/simulation/stop', { method: 'POST' });
}

export async function updateThresholdsApi(
  config: Omit<ThresholdConfig, 'updatedBy' | 'updatedAt'>
): Promise<{ ok: true; thresholds: ThresholdConfig; data: BridgeSnapshot }> {
  if (detectedBackendMode === 'serverless') {
    const initials = assertServerlessSession();
    const { thresholds, snapshot } = serverlessRuntime.updateThresholds(config, initials);
    return { ok: true, thresholds, data: snapshot };
  }
  return apiFetch('/api/operator/thresholds', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export async function fetchOperatorLogs(): Promise<{
  ok: true;
  data: {
    incidents: IncidentLogEntry[];
    operatorLogs: OperatorLogEntry[];
    sensorHistory: SensorHistoryEntry[];
  };
}> {
  if (detectedBackendMode === 'serverless') {
    assertServerlessSession();
    return { ok: true, data: serverlessRuntime.getLogs() };
  }
  return apiFetch('/api/operator/logs');
}

export function fetchEsp32Guide(): Promise<{
  ok: true;
  endpoint: string;
  headerName: string;
  keySource: string;
  activeApiKey: string;
}> {
  return apiFetch('/api/operator/esp32-guide');
}

export async function updateDemoGeneratorApi(update: {
  enabled?: boolean;
  forcedOfflineNodes?: DeviceId[];
  hazardBurstActive?: boolean;
}): Promise<{ ok: true; demoGenerator: DemoGeneratorState; data: BridgeSnapshot }> {
  if (detectedBackendMode === 'serverless') {
    assertServerlessSession();
    const { demoGenerator, snapshot } = serverlessRuntime.updateDemoGenerator(update);
    return { ok: true, demoGenerator, data: snapshot };
  }
  return apiFetch('/api/operator/demo-generator', {
    method: 'POST',
    body: JSON.stringify(update),
  });
}

export function useBridgeRealtime(): {
  snapshot: BridgeSnapshot | null;
  connected: boolean;
  backendMode: BackendMode;
  error: string | null;
  setSnapshot: (next: BridgeSnapshot) => void;
} {
  const [snapshot, setSnapshot] = useState<BridgeSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [backendMode, setBackendMode] = useState<BackendMode>('full-server');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;
    let unsubscribeServerless: (() => void) | null = null;

    const activateClientLoop = (mode: 'serverless' | 'static') => {
      if (!active) return;
      detectedBackendMode = mode;
      setBackendMode(mode);
      setConnected(mode === 'serverless');
      setError(null);
      const initial = serverlessRuntime.ensureStarted();
      setSnapshot(initial);
      unsubscribeServerless = serverlessRuntime.subscribe((next) => {
        if (active) setSnapshot(next);
      });
    };

    const connectWs = () => {
      if (!active || detectedBackendMode !== 'full-server') return;
      try {
        ws = new WebSocket(getBridgeWsUrl());
        ws.onopen = () => {
          if (active) {
            setConnected(true);
            setError(null);
          }
        };
        ws.onmessage = (event) => {
          if (!active) return;
          try {
            const parsed = JSON.parse(event.data as string);
            if (parsed?.type === 'snapshot' && parsed.data) {
              setSnapshot(parsed.data as BridgeSnapshot);
            }
          } catch {
            // Ignore malformed frame
          }
        };
        ws.onclose = () => {
          if (!active || detectedBackendMode !== 'full-server') return;
          setConnected(false);
          reconnectTimer = window.setTimeout(connectWs, 2500);
        };
        ws.onerror = () => {
          if (!active) return;
          setConnected(false);
        };
      } catch {
        if (active && detectedBackendMode === 'full-server') {
          setConnected(false);
          reconnectTimer = window.setTimeout(connectWs, 3000);
        }
      }
    };

    // Bootstrap: detect full-server (Express+WS) vs Netlify Serverless vs pure static host
    fetchBridgeState()
      .then((res) => {
        if (!active) return;
        if (res.mode === 'serverless') {
          activateClientLoop('serverless');
          return;
        }
        detectedBackendMode = 'full-server';
        setBackendMode('full-server');
        setSnapshot(res.data);
        setError(null);
        connectWs();
      })
      .catch((err: Error & { isStaticHost?: boolean }) => {
        if (!active) return;
        if (err?.isStaticHost) {
          activateClientLoop('static');
        } else {
          setError(err instanceof Error ? err.message : 'Gagal memuat data jembatan.');
          connectWs();
        }
      });

    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
      if (unsubscribeServerless) unsubscribeServerless();
      if (ws) {
        if (ws.readyState === WebSocket.OPEN) {
          ws.close();
        } else if (ws.readyState === WebSocket.CONNECTING) {
          const pending = ws;
          pending.onopen = () => pending.close();
          pending.onmessage = null;
          pending.onclose = null;
          pending.onerror = null;
        }
      }
    };
  }, []);

  return { snapshot, connected, backendMode, error, setSnapshot };
}
