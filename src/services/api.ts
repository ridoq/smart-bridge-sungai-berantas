import { useEffect, useState } from 'react';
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

// Keep operator session Bearer token strictly in JS memory (never localStorage/sessionStorage)
let inMemoryOperatorToken: string | null = null;

export function setOperatorToken(token: string | null): void {
  inMemoryOperatorToken = token;
}

export function getOperatorToken(): string | null {
  return inMemoryOperatorToken;
}

async function apiFetch<T>(url: string, options: RequestInit = {}): Promise<T> {
  const headers = new Headers(options.headers);
  if (!headers.has('Content-Type') && options.body) {
    headers.set('Content-Type', 'application/json');
  }
  if (inMemoryOperatorToken) {
    headers.set('Authorization', `Bearer ${inMemoryOperatorToken}`);
  }
  const res = await fetch(url, { ...options, headers });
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

export function fetchBridgeState(): Promise<{ ok: true; data: BridgeSnapshot }> {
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

export function loginOperator(
  pin: string,
  initials: string
): Promise<{ ok: true; token: string; initials: string; expiresAtMs: number }> {
  return apiFetch('/api/operator/login', {
    method: 'POST',
    body: JSON.stringify({ pin, initials }),
  });
}

export function logoutOperator(): Promise<{ ok: true }> {
  return apiFetch('/api/operator/logout', { method: 'POST' });
}

export function activateEmergencyApi(reason: string): Promise<{ ok: true; data: BridgeSnapshot }> {
  return apiFetch('/api/operator/emergency', {
    method: 'POST',
    body: JSON.stringify({ reason }),
  });
}

export function revokeEmergencyApi(note?: string): Promise<{ ok: true; data: BridgeSnapshot }> {
  return apiFetch('/api/operator/emergency/revoke', {
    method: 'POST',
    body: JSON.stringify({ note: note ?? '' }),
  });
}

export function startSimulationApi(
  preset: SimulationPresetId
): Promise<{ ok: true; data: BridgeSnapshot }> {
  return apiFetch('/api/operator/simulation/start', {
    method: 'POST',
    body: JSON.stringify({ preset }),
  });
}

export function stopSimulationApi(): Promise<{ ok: true; data: BridgeSnapshot }> {
  return apiFetch('/api/operator/simulation/stop', { method: 'POST' });
}

export function updateThresholdsApi(
  config: Omit<ThresholdConfig, 'updatedBy' | 'updatedAt'>
): Promise<{ ok: true; thresholds: ThresholdConfig; data: BridgeSnapshot }> {
  return apiFetch('/api/operator/thresholds', {
    method: 'PUT',
    body: JSON.stringify(config),
  });
}

export function fetchOperatorLogs(): Promise<{
  ok: true;
  data: {
    incidents: IncidentLogEntry[];
    operatorLogs: OperatorLogEntry[];
    sensorHistory: SensorHistoryEntry[];
  };
}> {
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

export function updateDemoGeneratorApi(update: {
  enabled?: boolean;
  forcedOfflineNodes?: DeviceId[];
  hazardBurstActive?: boolean;
}): Promise<{ ok: true; demoGenerator: DemoGeneratorState; data: BridgeSnapshot }> {
  return apiFetch('/api/operator/demo-generator', {
    method: 'POST',
    body: JSON.stringify(update),
  });
}

export function useBridgeRealtime(): {
  snapshot: BridgeSnapshot | null;
  connected: boolean;
  error: string | null;
  setSnapshot: (next: BridgeSnapshot) => void;
} {
  const [snapshot, setSnapshot] = useState<BridgeSnapshot | null>(null);
  const [connected, setConnected] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    let ws: WebSocket | null = null;
    let reconnectTimer: number | null = null;

    // Immediate initial REST fetch so first paint never waits on WS handshake
    fetchBridgeState()
      .then((res) => {
        if (active) {
          setSnapshot(res.data);
          setError(null);
        }
      })
      .catch((err) => {
        if (active) {
          setError(err instanceof Error ? err.message : 'Gagal memuat data jembatan.');
        }
      });

    const connectWs = () => {
      if (!active) return;
      const protocol = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
      const wsUrl = `${protocol}//${window.location.host}/ws/bridge`;
      try {
        ws = new WebSocket(wsUrl);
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
          if (!active) return;
          setConnected(false);
          reconnectTimer = window.setTimeout(connectWs, 2000);
        };
        ws.onerror = () => {
          if (!active) return;
          setConnected(false);
        };
      } catch {
        if (active) {
          setConnected(false);
          reconnectTimer = window.setTimeout(connectWs, 2500);
        }
      }
    };

    connectWs();

    return () => {
      active = false;
      if (reconnectTimer !== null) window.clearTimeout(reconnectTimer);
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

  return { snapshot, connected, error, setSnapshot };
}
