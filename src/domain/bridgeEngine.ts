import type {
  BridgeSnapshot,
  BridgeStatusCode,
  ChartPoint,
  DataSourceType,
  DemoGeneratorState,
  DeviceId,
  EmergencyState,
  Esp32Command,
  FftBin,
  IncidentLogEntry,
  NodeStatusCode,
  NodeTelemetry,
  OperatorActionType,
  OperatorLogEntry,
  ParameterSeverity,
  SensorHistoryEntry,
  SensorIngestPayload,
  SensorIngestResponse,
  SimulationPresetId,
  SimulationPresetSpec,
  SimulationState,
  ThresholdConfig,
} from './types';

export const BRIDGE_INFO = {
  name: 'Jembatan Sungai Brantas',
  segment: 'Segmen PCI Girder 40 m',
  location: 'Koridor Arteri Jawa Timur',
  spanMeters: 40,
  girderType: 'Gelagar Beton Prategang (PCI Girder)',
} as const;

export const DEVICE_IDS: DeviceId[] = ['ESP32-01', 'ESP32-02', 'ESP32-03'];

export const NODE_META: Record<
  DeviceId,
  { positionLabel: string; spanFraction: number; spanMeters: number }
> = {
  'ESP32-01': { positionLabel: '1/4 Bentang (10 m)', spanFraction: 0.25, spanMeters: 10 },
  'ESP32-02': { positionLabel: '1/2 Bentang (20 m)', spanFraction: 0.5, spanMeters: 20 },
  'ESP32-03': { positionLabel: '3/4 Bentang (30 m)', spanFraction: 0.75, spanMeters: 30 },
};

export const OFFLINE_TIMEOUT_MS = 5000;
export const SIMULATION_DURATION_MS = 60_000;
export const CONSECUTIVE_ESCALATION_COUNT = 2;

export const DEFAULT_THRESHOLDS: ThresholdConfig = {
  deflectionWarnMm: 25,
  deflectionDangerMm: 50,
  vibrationWarnG: 0.1,
  vibrationDangerG: 0.25,
  baselineFreqHz: 3.5,
  freqDropWarnPct: 5,
  freqDropDangerPct: 10,
  updatedBy: 'SISTEM',
  updatedAt: new Date().toISOString(),
};

export const SIMULATION_PRESETS: Record<SimulationPresetId, SimulationPresetSpec> = {
  aman: {
    id: 'aman',
    label: 'Aman',
    deflectionMm: 3,
    vibrationG: 0.02,
    naturalFreqHz: 3.5,
    expectedStatus: 'AMAN',
    description: 'Lalu lintas sepi, struktur berada jauh di bawah batas aman.',
  },
  beban_ringan: {
    id: 'beban_ringan',
    label: 'Beban Ringan',
    deflectionMm: 15,
    vibrationG: 0.07,
    naturalFreqHz: 3.45,
    expectedStatus: 'AMAN',
    description: 'Lalu lintas normal kendaraan pribadi dan niaga ringan.',
  },
  sedang: {
    id: 'sedang',
    label: 'Sedang',
    deflectionMm: 35,
    vibrationG: 0.16,
    naturalFreqHz: 3.3,
    expectedStatus: 'WASPADA',
    description: 'Beban truk berat padat memicu lendutan dan getaran kategori WASPADA.',
  },
  overload: {
    id: 'overload',
    label: 'Overload',
    deflectionMm: 60,
    vibrationG: 0.32,
    naturalFreqHz: 3.05,
    expectedStatus: 'BAHAYA',
    description: 'Beban berlebih ekstrem melewati batas aman L/800 (> 50 mm) dan penurunan frekuensi > 10%.',
  },
};

export function severityRank(status: ParameterSeverity): number {
  if (status === 'BAHAYA') return 2;
  if (status === 'WASPADA') return 1;
  return 0;
}

export function maxSeverity(a: ParameterSeverity, b: ParameterSeverity): ParameterSeverity {
  return severityRank(a) >= severityRank(b) ? a : b;
}

export function calculateFreqDropPct(naturalFreqHz: number, baselineFreqHz: number): number {
  if (baselineFreqHz <= 0) return 0;
  const drop = ((baselineFreqHz - naturalFreqHz) / baselineFreqHz) * 100;
  return Number(Math.max(0, drop).toFixed(2));
}

export interface ParameterEvaluation {
  overall: ParameterSeverity;
  deflectionSeverity: ParameterSeverity;
  vibrationSeverity: ParameterSeverity;
  freqSeverity: ParameterSeverity;
  freqDropPct: number;
  reasons: string[];
}

export function evaluateReadingSeverity(
  reading: { deflectionMm: number; vibrationG: number; naturalFreqHz: number },
  thresholds: ThresholdConfig
): ParameterEvaluation {
  const reasons: string[] = [];

  let deflectionSeverity: ParameterSeverity = 'AMAN';
  if (reading.deflectionMm > thresholds.deflectionDangerMm) {
    deflectionSeverity = 'BAHAYA';
    reasons.push(`Lendutan ${reading.deflectionMm.toFixed(1)} mm (> ${thresholds.deflectionDangerMm} mm)`);
  } else if (reading.deflectionMm >= thresholds.deflectionWarnMm) {
    deflectionSeverity = 'WASPADA';
    reasons.push(`Lendutan ${reading.deflectionMm.toFixed(1)} mm (≥ ${thresholds.deflectionWarnMm} mm)`);
  }

  let vibrationSeverity: ParameterSeverity = 'AMAN';
  if (reading.vibrationG > thresholds.vibrationDangerG) {
    vibrationSeverity = 'BAHAYA';
    reasons.push(`Getaran ${reading.vibrationG.toFixed(3)} g (> ${thresholds.vibrationDangerG} g)`);
  } else if (reading.vibrationG >= thresholds.vibrationWarnG) {
    vibrationSeverity = 'WASPADA';
    reasons.push(`Getaran ${reading.vibrationG.toFixed(3)} g (≥ ${thresholds.vibrationWarnG} g)`);
  }

  const freqDropPct = calculateFreqDropPct(reading.naturalFreqHz, thresholds.baselineFreqHz);
  let freqSeverity: ParameterSeverity = 'AMAN';
  if (freqDropPct > thresholds.freqDropDangerPct) {
    freqSeverity = 'BAHAYA';
    reasons.push(
      `Penurunan frekuensi alami ${freqDropPct.toFixed(1)}% (${reading.naturalFreqHz.toFixed(2)} Hz vs baseline ${thresholds.baselineFreqHz.toFixed(2)} Hz)`
    );
  } else if (freqDropPct >= thresholds.freqDropWarnPct) {
    freqSeverity = 'WASPADA';
    reasons.push(
      `Penurunan frekuensi alami ${freqDropPct.toFixed(1)}% (${reading.naturalFreqHz.toFixed(2)} Hz)`
    );
  }

  const overall = maxSeverity(deflectionSeverity, maxSeverity(vibrationSeverity, freqSeverity));
  return {
    overall,
    deflectionSeverity,
    vibrationSeverity,
    freqSeverity,
    freqDropPct,
    reasons,
  };
}

export function generateSpectrumFromPeak(peakFreqHz: number, vibrationG: number): FftBin[] {
  const bins: FftBin[] = [];
  const freqs = [
    0.5, 1.0, 1.5, 2.0, 2.5, 2.8, 3.05, 3.3, 3.45, 3.5, 3.8, 4.2, 5.0, 6.2, 7.5, 8.8, 10.1, 11.5,
    13.0, 14.5,
  ];
  const primaryAmp = Math.max(0.012, Number((vibrationG * 0.72).toFixed(4)));
  const harmonic2Freq = Number((peakFreqHz * 2.92).toFixed(2));
  const harmonic2Amp = Number((primaryAmp * 0.24).toFixed(4));

  for (const f of freqs) {
    const dist1 = Math.abs(f - peakFreqHz);
    const dist2 = Math.abs(f - harmonic2Freq);
    const lobe1 = primaryAmp * Math.exp(-(dist1 * dist1) / 0.14);
    const lobe2 = harmonic2Amp * Math.exp(-(dist2 * dist2) / 0.45);
    const noiseFloor = 0.002 + ((Math.sin(f * 13.7) + 1) * 0.0012);
    bins.push({
      freq: f,
      amp: Number((lobe1 + lobe2 + noiseFloor).toFixed(4)),
    });
  }

  // Ensure exact peak frequency bin is present and sorted
  const hasExactPeak = bins.some((b) => Math.abs(b.freq - peakFreqHz) < 0.03);
  if (!hasExactPeak) {
    bins.push({ freq: Number(peakFreqHz.toFixed(2)), amp: Number((primaryAmp + 0.003).toFixed(4)) });
  }
  return bins.sort((a, b) => a.freq - b.freq);
}

export function validateSensorPayload(
  raw: unknown
): { valid: true; payload: SensorIngestPayload } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Payload harus berupa objek JSON.' };
  }
  const obj = raw as Record<string, unknown>;
  if (typeof obj.device_id !== 'string' || !DEVICE_IDS.includes(obj.device_id as DeviceId)) {
    return { valid: false, error: 'device_id tidak valid. Gunakan ESP32-01, ESP32-02, atau ESP32-03.' };
  }
  const timestamp =
    typeof obj.timestamp === 'string' && !Number.isNaN(Date.parse(obj.timestamp))
      ? obj.timestamp
      : new Date().toISOString();

  const deflection = Number(obj.deflection_mm);
  if (!Number.isFinite(deflection) || deflection < 0 || deflection > 500) {
    return { valid: false, error: 'deflection_mm harus angka 0–500.' };
  }
  const vibration = Number(obj.vibration_g);
  if (!Number.isFinite(vibration) || vibration < 0 || vibration > 20) {
    return { valid: false, error: 'vibration_g harus angka 0–20.' };
  }

  let naturalFreq: number | undefined;
  if (obj.natural_freq_hz !== undefined) {
    const parsedFreq = Number(obj.natural_freq_hz);
    if (!Number.isFinite(parsedFreq) || parsedFreq < 0.1 || parsedFreq > 100) {
      return { valid: false, error: 'natural_freq_hz harus angka 0.1–100.' };
    }
    naturalFreq = parsedFreq;
  }

  let fft: FftBin[] | undefined;
  if (obj.fft !== undefined) {
    if (!Array.isArray(obj.fft) || obj.fft.length > 128) {
      return { valid: false, error: 'fft harus berupa array maksimal 128 titik.' };
    }
    fft = [];
    for (const item of obj.fft) {
      if (!item || typeof item !== 'object') {
        return { valid: false, error: 'Elemen fft tidak valid.' };
      }
      const bin = item as Record<string, unknown>;
      const freq = Number(bin.freq);
      const amp = Number(bin.amp);
      if (!Number.isFinite(freq) || freq < 0 || freq > 200 || !Number.isFinite(amp) || amp < 0 || amp > 100) {
        return { valid: false, error: 'Nilai freq/amp pada fft di luar batas wajar.' };
      }
      fft.push({ freq, amp });
    }
  }

  return {
    valid: true,
    payload: {
      device_id: obj.device_id as DeviceId,
      timestamp,
      deflection_mm: deflection,
      vibration_g: vibration,
      natural_freq_hz: naturalFreq,
      fft,
    },
  };
}

export function validateThresholdUpdate(
  raw: unknown
): { valid: true; config: Omit<ThresholdConfig, 'updatedBy' | 'updatedAt'> } | { valid: false; error: string } {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { valid: false, error: 'Konfigurasi ambang harus berupa objek JSON.' };
  }
  const o = raw as Record<string, unknown>;
  const deflectionWarnMm = Number(o.deflectionWarnMm);
  const deflectionDangerMm = Number(o.deflectionDangerMm);
  const vibrationWarnG = Number(o.vibrationWarnG);
  const vibrationDangerG = Number(o.vibrationDangerG);
  const baselineFreqHz = Number(o.baselineFreqHz);
  const freqDropWarnPct = Number(o.freqDropWarnPct);
  const freqDropDangerPct = Number(o.freqDropDangerPct);

  const nums = [
    deflectionWarnMm,
    deflectionDangerMm,
    vibrationWarnG,
    vibrationDangerG,
    baselineFreqHz,
    freqDropWarnPct,
    freqDropDangerPct,
  ];
  if (nums.some((n) => !Number.isFinite(n))) {
    return { valid: false, error: 'Semua nilai ambang harus berupa angka valid.' };
  }
  if (deflectionWarnMm <= 0 || deflectionWarnMm >= deflectionDangerMm || deflectionDangerMm > 500) {
    return { valid: false, error: 'Ambang lendutan WASPADA harus > 0 dan lebih kecil dari ambang BAHAYA (maks 500 mm).' };
  }
  if (vibrationWarnG <= 0 || vibrationWarnG >= vibrationDangerG || vibrationDangerG > 20) {
    return { valid: false, error: 'Ambang getaran WASPADA harus > 0 dan lebih kecil dari ambang BAHAYA (maks 20 g).' };
  }
  if (baselineFreqHz < 0.5 || baselineFreqHz > 50) {
    return { valid: false, error: 'Baseline frekuensi alami harus antara 0,5 Hz dan 50 Hz.' };
  }
  if (freqDropWarnPct <= 0 || freqDropWarnPct >= freqDropDangerPct || freqDropDangerPct > 80) {
    return { valid: false, error: 'Ambang penurunan frekuensi WASPADA harus > 0% dan lebih kecil dari BAHAYA (maks 80%).' };
  }

  return {
    valid: true,
    config: {
      deflectionWarnMm,
      deflectionDangerMm,
      vibrationWarnG,
      vibrationDangerG,
      baselineFreqHz,
      freqDropWarnPct,
      freqDropDangerPct,
    },
  };
}

function formatTimeLabel(ms: number): string {
  const d = new Date(ms);
  const hh = String(d.getHours()).padStart(2, '0');
  const mm = String(d.getMinutes()).padStart(2, '0');
  const ss = String(d.getSeconds()).padStart(2, '0');
  return `${hh}:${mm}:${ss}`;
}

function createInitialNode(deviceId: DeviceId): NodeTelemetry {
  const meta = NODE_META[deviceId];
  return {
    deviceId,
    positionLabel: meta.positionLabel,
    spanFraction: meta.spanFraction,
    spanMeters: meta.spanMeters,
    deflectionMm: 0,
    vibrationG: 0,
    naturalFreqHz: DEFAULT_THRESHOLDS.baselineFreqHz,
    freqDropPct: 0,
    fft: generateSpectrumFromPeak(DEFAULT_THRESHOLDS.baselineFreqHz, 0.03),
    nodeStatus: 'OFFLINE',
    online: false,
    anomalyNote: 'Menunggu data awal dari sensor.',
    lastSeenMs: null,
    lastUpdatedIso: null,
    source: 'sensor',
  };
}

export class BridgeMonitoringEngine {
  private thresholds: ThresholdConfig = { ...DEFAULT_THRESHOLDS };
  private realNodes: Record<DeviceId, NodeTelemetry> = {
    'ESP32-01': createInitialNode('ESP32-01'),
    'ESP32-02': createInitialNode('ESP32-02'),
    'ESP32-03': createInitialNode('ESP32-03'),
  };
  private simNodes: Record<DeviceId, NodeTelemetry> = {
    'ESP32-01': createInitialNode('ESP32-01'),
    'ESP32-02': createInitialNode('ESP32-02'),
    'ESP32-03': createInitialNode('ESP32-03'),
  };

  private emergency: EmergencyState = {
    active: false,
    reason: '',
    activatedBy: '',
    activatedAt: null,
  };

  private simulation: SimulationState = {
    active: false,
    preset: null,
    label: null,
    startedBy: null,
    startedAtMs: null,
    endsAtMs: null,
    remainingSeconds: 0,
  };

  private demoGenerator: DemoGeneratorState = {
    enabled: true,
    forcedOfflineNodes: [],
    hazardBurstActive: false,
  };

  // Combined consecutive escalation counters across incoming real sensor packets
  private consecutiveWarnOrHigher = 0;
  private consecutiveDanger = 0;
  private confirmedRealSeverity: ParameterSeverity = 'AMAN';
  private lastLoggedRealBridgeStatus: BridgeStatusCode = 'SENSOR OFFLINE';
  private previouslyOfflineSet = new Set<DeviceId>(DEVICE_IDS);

  private chartSeries: ChartPoint[] = [];
  private incidentLogs: IncidentLogEntry[] = [];
  private operatorLogs: OperatorLogEntry[] = [];
  private sensorHistory: SensorHistoryEntry[] = [];
  private idCounter = 1;
  private lastUpdatedIso = new Date().toISOString();

  private nextId(prefix: string): string {
    this.idCounter += 1;
    return `${prefix}_${Date.now()}_${this.idCounter}`;
  }

  public getThresholds(): ThresholdConfig {
    return { ...this.thresholds };
  }

  public getDemoGeneratorState(): DemoGeneratorState {
    return {
      enabled: this.demoGenerator.enabled,
      forcedOfflineNodes: [...this.demoGenerator.forcedOfflineNodes],
      hazardBurstActive: this.demoGenerator.hazardBurstActive,
    };
  }

  public setDemoGeneratorState(update: Partial<DemoGeneratorState>): DemoGeneratorState {
    if (typeof update.enabled === 'boolean') {
      this.demoGenerator.enabled = update.enabled;
    }
    if (Array.isArray(update.forcedOfflineNodes)) {
      this.demoGenerator.forcedOfflineNodes = update.forcedOfflineNodes.filter((id) =>
        DEVICE_IDS.includes(id)
      );
    }
    if (typeof update.hazardBurstActive === 'boolean') {
      this.demoGenerator.hazardBurstActive = update.hazardBurstActive;
    }
    return this.getDemoGeneratorState();
  }

  public recordOperatorLog(
    operatorInitials: string,
    action: OperatorActionType,
    detail: string,
    nowMs = Date.now()
  ): OperatorLogEntry {
    const entry: OperatorLogEntry = {
      id: this.nextId('oplog'),
      timestamp: new Date(nowMs).toISOString(),
      operatorInitials: operatorInitials.trim().toUpperCase().slice(0, 12) || 'OP',
      action,
      detail: detail.slice(0, 300),
    };
    this.operatorLogs.unshift(entry);
    if (this.operatorLogs.length > 200) {
      this.operatorLogs.length = 200;
    }
    return entry;
  }

  private recordIncident(
    severity: 'WASPADA' | 'BAHAYA' | 'OFFLINE',
    deviceId: string,
    message: string,
    source: DataSourceType,
    nowMs: number
  ): IncidentLogEntry {
    const entry: IncidentLogEntry = {
      id: this.nextId('inc'),
      timestamp: new Date(nowMs).toISOString(),
      severity,
      deviceId,
      message: message.slice(0, 300),
      source,
    };
    this.incidentLogs.unshift(entry);
    if (this.incidentLogs.length > 200) {
      this.incidentLogs.length = 200;
    }
    return entry;
  }

  private recordHistory(
    deviceId: DeviceId,
    deflectionMm: number,
    vibrationG: number,
    naturalFreqHz: number,
    evaluatedStatus: ParameterSeverity,
    source: DataSourceType,
    nowMs: number
  ): void {
    const entry: SensorHistoryEntry = {
      id: this.nextId('hist'),
      timestamp: new Date(nowMs).toISOString(),
      deviceId,
      deflectionMm: Number(deflectionMm.toFixed(2)),
      vibrationG: Number(vibrationG.toFixed(3)),
      naturalFreqHz: Number(naturalFreqHz.toFixed(2)),
      evaluatedStatus,
      source,
    };
    this.sensorHistory.unshift(entry);
    if (this.sensorHistory.length > 300) {
      this.sensorHistory.length = 300;
    }
  }

  private refreshOfflineStates(nowMs: number): boolean {
    let changed = false;
    for (const id of DEVICE_IDS) {
      const node = this.realNodes[id];
      const isOnline = node.lastSeenMs !== null && nowMs - node.lastSeenMs <= OFFLINE_TIMEOUT_MS;
      if (!isOnline && node.online) {
        node.online = false;
        node.nodeStatus = 'OFFLINE';
        node.anomalyNote = `Sensor ${id} tidak mengirim data lebih dari 5 detik.`;
        changed = true;
        if (!this.previouslyOfflineSet.has(id)) {
          this.previouslyOfflineSet.add(id);
          this.recordIncident(
            'OFFLINE',
            id,
            `Node ${id} (${node.positionLabel}) terputus (> 5 detik tanpa data).`,
            'sensor',
            nowMs
          );
        }
      } else if (isOnline && !node.online) {
        node.online = true;
        this.previouslyOfflineSet.delete(id);
        changed = true;
      }
    }

    // Check total offline transition
    const onlineNodes = DEVICE_IDS.filter((id) => this.realNodes[id].online);
    if (onlineNodes.length === 0 && this.lastLoggedRealBridgeStatus !== 'SENSOR OFFLINE') {
      this.lastLoggedRealBridgeStatus = 'SENSOR OFFLINE';
      this.consecutiveWarnOrHigher = 0;
      this.consecutiveDanger = 0;
      this.confirmedRealSeverity = 'AMAN';
      this.recordIncident(
        'OFFLINE',
        'SEMUA-NODE',
        'Seluruh 3 node sensor ESP32 offline (> 5 detik). Status dialihkan ke SENSOR OFFLINE.',
        'sensor',
        nowMs
      );
      changed = true;
    }

    // Check 60s simulation auto-stop
    if (this.simulation.active && this.simulation.endsAtMs !== null && nowMs >= this.simulation.endsAtMs) {
      const stoppedPreset = this.simulation.label || 'Simulasi';
      this.stopSimulationInternal('SISTEM', `Simulasi "${stoppedPreset}" berhenti otomatis setelah 60 detik.`, nowMs);
      changed = true;
    }

    return changed;
  }

  private computeRealBridgeStatus(nowMs: number): BridgeStatusCode {
    this.refreshOfflineStates(nowMs);
    const onlineNodes = DEVICE_IDS.filter((id) => this.realNodes[id].online);
    if (onlineNodes.length === 0) {
      return 'SENSOR OFFLINE';
    }
    return this.confirmedRealSeverity;
  }

  private computeEsp32Command(realStatus: BridgeStatusCode): Esp32Command {
    // CRITICAL RULE: Simulation NEVER triggers physical buzzer/lamp alarm.
    // Only real Emergency (DITUTUP) or real BAHAYA / WASPADA drives physical actuator commands.
    if (this.emergency.active) {
      return { buzzer: true, lamp: 'red' };
    }
    if (realStatus === 'BAHAYA') {
      return { buzzer: true, lamp: 'red' };
    }
    if (realStatus === 'WASPADA') {
      return { buzzer: false, lamp: 'yellow' };
    }
    if (realStatus === 'SENSOR OFFLINE') {
      return { buzzer: false, lamp: 'yellow' };
    }
    return { buzzer: false, lamp: 'green' };
  }

  public ingestSensor(payload: SensorIngestPayload, nowMs = Date.now()): SensorIngestResponse {
    const node = this.realNodes[payload.device_id];
    const naturalFreqHz =
      payload.natural_freq_hz !== undefined ? payload.natural_freq_hz : node.naturalFreqHz;
    const fft =
      payload.fft && payload.fft.length > 0
        ? payload.fft
        : payload.natural_freq_hz !== undefined
          ? generateSpectrumFromPeak(naturalFreqHz, payload.vibration_g)
          : node.fft;

    const evalResult = evaluateReadingSeverity(
      {
        deflectionMm: payload.deflection_mm,
        vibrationG: payload.vibration_g,
        naturalFreqHz,
      },
      this.thresholds
    );

    node.deflectionMm = Number(payload.deflection_mm.toFixed(2));
    node.vibrationG = Number(payload.vibration_g.toFixed(3));
    node.naturalFreqHz = Number(naturalFreqHz.toFixed(2));
    node.freqDropPct = evalResult.freqDropPct;
    node.fft = fft;
    node.nodeStatus = evalResult.overall;
    node.online = true;
    node.lastSeenMs = nowMs;
    node.lastUpdatedIso = new Date(nowMs).toISOString();
    node.source = 'sensor';
    node.anomalyNote = evalResult.reasons.length > 0 ? evalResult.reasons.join(' · ') : null;
    this.previouslyOfflineSet.delete(payload.device_id);
    this.lastUpdatedIso = node.lastUpdatedIso;

    // Always record genuine ESP32 data in history even while simulation is active
    this.recordHistory(
      payload.device_id,
      node.deflectionMm,
      node.vibrationG,
      node.naturalFreqHz,
      evalResult.overall,
      'sensor',
      nowMs
    );

    // Combined 2-consecutive-reading escalation across all incoming sensor readings
    if (evalResult.overall === 'BAHAYA') {
      this.consecutiveDanger += 1;
      this.consecutiveWarnOrHigher += 1;
    } else if (evalResult.overall === 'WASPADA') {
      this.consecutiveDanger = 0;
      this.consecutiveWarnOrHigher += 1;
    } else {
      this.consecutiveDanger = 0;
      this.consecutiveWarnOrHigher = 0;
    }

    // Recompute active nodes worst instantaneous severity to prevent stale status when recovered
    this.refreshOfflineStates(nowMs);
    const activeNodes = DEVICE_IDS.map((id) => this.realNodes[id]).filter((n) => n.online);
    const worstActiveNodeSeverity = activeNodes.reduce<ParameterSeverity>((acc, n) => {
      if (n.nodeStatus === 'OFFLINE') return acc;
      return maxSeverity(acc, n.nodeStatus);
    }, 'AMAN');

    let nextConfirmed: ParameterSeverity = 'AMAN';
    if (this.consecutiveDanger >= CONSECUTIVE_ESCALATION_COUNT) {
      nextConfirmed = 'BAHAYA';
    } else if (this.consecutiveWarnOrHigher >= CONSECUTIVE_ESCALATION_COUNT) {
      nextConfirmed = 'WASPADA';
    } else if (worstActiveNodeSeverity === 'AMAN') {
      nextConfirmed = 'AMAN';
    } else {
      // Hold previous confirmed level until 2nd consecutive reading confirms escalation,
      // or cap to worst active severity when de-escalating
      nextConfirmed =
        severityRank(this.confirmedRealSeverity) > severityRank(worstActiveNodeSeverity)
          ? worstActiveNodeSeverity
          : this.confirmedRealSeverity;
    }

    const prevRealStatus = this.lastLoggedRealBridgeStatus;
    this.confirmedRealSeverity = nextConfirmed;

    if (nextConfirmed !== prevRealStatus && (nextConfirmed === 'WASPADA' || nextConfirmed === 'BAHAYA')) {
      const detail =
        evalResult.reasons.length > 0
          ? evalResult.reasons.join('; ')
          : `Status meningkat ke ${nextConfirmed} setelah ${CONSECUTIVE_ESCALATION_COUNT} pembacaan berturut-turut.`;
      this.recordIncident(
        nextConfirmed,
        payload.device_id,
        `Status berubah ke ${nextConfirmed} (pemicu ${payload.device_id}: ${detail}).`,
        'sensor',
        nowMs
      );
    }
    this.lastLoggedRealBridgeStatus = nextConfirmed;

    // CRITICAL USER RULE #3:
    // Auto-cancel active simulation immediately when a serious real hazard (BAHAYA) occurs!
    if (nextConfirmed === 'BAHAYA' && this.simulation.active) {
      this.stopSimulationInternal(
        'SISTEM',
        `Simulasi dihentikan otomatis karena sensor asli mendeteksi kondisi BAHAYA pada ${payload.device_id}.`,
        nowMs
      );
    }

    // Push chart point only when simulation is not overriding the visual stream
    if (!this.simulation.active) {
      this.pushChartPoint('sensor', nowMs);
    }

    const effectiveBridgeStatus = this.emergency.active ? 'DITUTUP' : this.computeRealBridgeStatus(nowMs);
    const command = this.computeEsp32Command(this.computeRealBridgeStatus(nowMs));

    return {
      ok: true,
      status: effectiveBridgeStatus,
      command,
    };
  }

  private pushChartPoint(source: DataSourceType, nowMs: number): void {
    const nodes = source === 'simulation' ? this.simNodes : this.realNodes;
    const active = DEVICE_IDS.map((id) => nodes[id]).filter((n) => n.online || source === 'simulation');
    if (active.length === 0) return;

    const maxDeflectionMm = Math.max(...active.map((n) => n.deflectionMm));
    const maxVibrationG = Math.max(...active.map((n) => n.vibrationG));
    const minNaturalFreqHz = Math.min(...active.map((n) => n.naturalFreqHz));

    const point: ChartPoint = {
      timestamp: new Date(nowMs).toISOString(),
      timeLabel: formatTimeLabel(nowMs),
      deflectionMm: Number(maxDeflectionMm.toFixed(2)),
      vibrationG: Number(maxVibrationG.toFixed(3)),
      naturalFreqHz: Number(minNaturalFreqHz.toFixed(2)),
      esp1DeflectionMm: nodes['ESP32-01'].online || source === 'simulation' ? nodes['ESP32-01'].deflectionMm : 0,
      esp2DeflectionMm: nodes['ESP32-02'].online || source === 'simulation' ? nodes['ESP32-02'].deflectionMm : 0,
      esp3DeflectionMm: nodes['ESP32-03'].online || source === 'simulation' ? nodes['ESP32-03'].deflectionMm : 0,
      source,
    };

    const last = this.chartSeries[this.chartSeries.length - 1];
    if (last && last.timeLabel === point.timeLabel && last.source === point.source) {
      this.chartSeries[this.chartSeries.length - 1] = point;
    } else {
      this.chartSeries.push(point);
      if (this.chartSeries.length > 45) {
        this.chartSeries.shift();
      }
    }
  }

  public activateEmergency(
    reason: string,
    operatorInitials: string,
    nowMs = Date.now()
  ): { ok: true; snapshot: BridgeSnapshot } | { ok: false; error: string } {
    const trimmed = reason.trim();
    if (trimmed.length < 3) {
      return { ok: false, error: 'Alasan penutupan darurat wajib diisi (minimal 3 karakter).' };
    }
    const initials = operatorInitials.trim().toUpperCase().slice(0, 12) || 'OP';

    // Cancel any active simulation immediately
    if (this.simulation.active) {
      this.stopSimulationInternal(
        initials,
        'Simulasi dimatikan otomatis karena aktivasi Emergency (JEMBATAN DITUTUP).',
        nowMs
      );
    }

    const activatedAt = new Date(nowMs).toISOString();
    this.emergency = {
      active: true,
      reason: trimmed.slice(0, 300),
      activatedBy: initials,
      activatedAt,
    };
    this.lastUpdatedIso = activatedAt;

    this.recordOperatorLog(
      initials,
      'EMERGENCY_ACTIVATED',
      `Status DITUTUP diaktifkan. Alasan: ${this.emergency.reason}`,
      nowMs
    );

    return { ok: true, snapshot: this.getSnapshot(nowMs) };
  }

  public revokeEmergency(
    operatorInitials: string,
    note?: string,
    nowMs = Date.now()
  ): { ok: true; snapshot: BridgeSnapshot } {
    const initials = operatorInitials.trim().toUpperCase().slice(0, 12) || 'OP';
    const detail = note?.trim()
      ? `Status darurat dicabut. Catatan pemeriksaan: ${note.trim().slice(0, 220)}`
      : 'Status darurat dicabut setelah pemeriksaan struktur selesai.';

    this.emergency = {
      active: false,
      reason: '',
      activatedBy: '',
      activatedAt: null,
    };
    this.lastUpdatedIso = new Date(nowMs).toISOString();

    this.recordOperatorLog(initials, 'EMERGENCY_REVOKED', detail, nowMs);
    return { ok: true, snapshot: this.getSnapshot(nowMs) };
  }

  public startSimulation(
    presetId: SimulationPresetId,
    operatorInitials: string,
    nowMs = Date.now()
  ): { ok: true; snapshot: BridgeSnapshot } | { ok: false; error: string } {
    const spec = SIMULATION_PRESETS[presetId];
    if (!spec) {
      return { ok: false, error: 'Preset simulasi tidak dikenali.' };
    }

    const realStatus = this.computeRealBridgeStatus(nowMs);
    if (this.emergency.active) {
      return {
        ok: false,
        error: 'Simulasi dinonaktifkan saat mode Emergency (JEMBATAN DITUTUP) aktif.',
      };
    }
    if (realStatus === 'BAHAYA') {
      return {
        ok: false,
        error: 'Simulasi dinonaktifkan karena sensor asli sedang mendeteksi status BAHAYA.',
      };
    }

    const initials = operatorInitials.trim().toUpperCase().slice(0, 12) || 'OP';
    const iso = new Date(nowMs).toISOString();

    this.simulation = {
      active: true,
      preset: presetId,
      label: spec.label,
      startedBy: initials,
      startedAtMs: nowMs,
      endsAtMs: nowMs + SIMULATION_DURATION_MS,
      remainingSeconds: Math.ceil(SIMULATION_DURATION_MS / 1000),
    };

    // Populate 3 simulated nodes with realistic simply-supported beam deflection profile (0.72, 1.0, 0.74)
    const spanMultipliers: Record<DeviceId, number> = {
      'ESP32-01': 0.72,
      'ESP32-02': 1.0,
      'ESP32-03': 0.74,
    };

    for (const id of DEVICE_IDS) {
      const m = spanMultipliers[id];
      const def = Number((spec.deflectionMm * m).toFixed(2));
      const vib = Number((spec.vibrationG * (0.85 + 0.15 * m)).toFixed(3));
      const freq = Number(spec.naturalFreqHz.toFixed(2));
      const ev = evaluateReadingSeverity(
        { deflectionMm: def, vibrationG: vib, naturalFreqHz: freq },
        this.thresholds
      );
      this.simNodes[id] = {
        ...NODE_META[id],
        deviceId: id,
        deflectionMm: def,
        vibrationG: vib,
        naturalFreqHz: freq,
        freqDropPct: ev.freqDropPct,
        fft: generateSpectrumFromPeak(freq, vib),
        nodeStatus: ev.overall,
        online: true,
        anomalyNote: ev.reasons.length > 0 ? `[Simulasi] ${ev.reasons.join(' · ')}` : null,
        lastSeenMs: nowMs,
        lastUpdatedIso: iso,
        source: 'simulation',
      };

      this.recordHistory(id, def, vib, freq, ev.overall, 'simulation', nowMs);
    }

    this.pushChartPoint('simulation', nowMs);
    this.lastUpdatedIso = iso;

    if (spec.expectedStatus === 'WASPADA' || spec.expectedStatus === 'BAHAYA') {
      this.recordIncident(
        spec.expectedStatus,
        'SIMULASI',
        `[MODE SIMULASI] Skenario "${spec.label}" dijalankan oleh ${initials} (${spec.deflectionMm} mm, ${spec.vibrationG} g, ${spec.naturalFreqHz} Hz).`,
        'simulation',
        nowMs
      );
    }

    this.recordOperatorLog(
      initials,
      'SIMULATION_STARTED',
      `Menjalankan simulasi "${spec.label}" (${spec.expectedStatus}) — otomatis berhenti dalam 60 detik.`,
      nowMs
    );

    return { ok: true, snapshot: this.getSnapshot(nowMs) };
  }

  public stopSimulation(
    operatorInitials: string,
    nowMs = Date.now()
  ): { ok: true; snapshot: BridgeSnapshot } {
    const initials = operatorInitials.trim().toUpperCase().slice(0, 12) || 'OP';
    if (this.simulation.active) {
      const prevLabel = this.simulation.label || 'Simulasi';
      this.stopSimulationInternal(
        initials,
        `Simulasi "${prevLabel}" dihentikan manual oleh operator ${initials}.`,
        nowMs
      );
    }
    return { ok: true, snapshot: this.getSnapshot(nowMs) };
  }

  private stopSimulationInternal(actor: string, detail: string, nowMs: number): void {
    this.simulation = {
      active: false,
      preset: null,
      label: null,
      startedBy: null,
      startedAtMs: null,
      endsAtMs: null,
      remainingSeconds: 0,
    };
    this.lastUpdatedIso = new Date(nowMs).toISOString();
    this.recordOperatorLog(actor, 'SIMULATION_STOPPED', detail, nowMs);
  }

  public updateThresholds(
    raw: unknown,
    operatorInitials: string,
    nowMs = Date.now()
  ): { ok: true; thresholds: ThresholdConfig; snapshot: BridgeSnapshot } | { ok: false; error: string } {
    const validated = validateThresholdUpdate(raw);
    if (!validated.valid) {
      return { ok: false, error: validated.error };
    }
    const initials = operatorInitials.trim().toUpperCase().slice(0, 12) || 'OP';
    const iso = new Date(nowMs).toISOString();
    this.thresholds = {
      ...validated.config,
      updatedBy: initials,
      updatedAt: iso,
    };

    // Re-evaluate cached node severities under new thresholds
    for (const id of DEVICE_IDS) {
      const node = this.realNodes[id];
      if (node.online) {
        const ev = evaluateReadingSeverity(
          {
            deflectionMm: node.deflectionMm,
            vibrationG: node.vibrationG,
            naturalFreqHz: node.naturalFreqHz,
          },
          this.thresholds
        );
        node.freqDropPct = ev.freqDropPct;
        node.nodeStatus = ev.overall;
        node.anomalyNote = ev.reasons.length > 0 ? ev.reasons.join(' · ') : null;
      }
    }

    this.recordOperatorLog(
      initials,
      'THRESHOLDS_UPDATED',
      `Ambang diperbarui: Lendutan ${this.thresholds.deflectionWarnMm}/${this.thresholds.deflectionDangerMm} mm, Getaran ${this.thresholds.vibrationWarnG}/${this.thresholds.vibrationDangerG} g, Baseline ${this.thresholds.baselineFreqHz} Hz (${this.thresholds.freqDropWarnPct}%/${this.thresholds.freqDropDangerPct}%).`,
      nowMs
    );

    return { ok: true, thresholds: this.getThresholds(), snapshot: this.getSnapshot(nowMs) };
  }

  public tick(nowMs = Date.now()): boolean {
    let changed = this.refreshOfflineStates(nowMs);
    if (this.simulation.active && this.simulation.endsAtMs !== null) {
      const remaining = Math.max(0, Math.ceil((this.simulation.endsAtMs - nowMs) / 1000));
      if (remaining !== this.simulation.remainingSeconds) {
        this.simulation.remainingSeconds = remaining;
        this.pushChartPoint('simulation', nowMs);
        changed = true;
      }
    }
    return changed;
  }

  public getLogs(): {
    incidents: IncidentLogEntry[];
    operatorLogs: OperatorLogEntry[];
    sensorHistory: SensorHistoryEntry[];
  } {
    return {
      incidents: [...this.incidentLogs],
      operatorLogs: [...this.operatorLogs],
      sensorHistory: [...this.sensorHistory],
    };
  }

  public getSnapshot(nowMs = Date.now()): BridgeSnapshot {
    const realSensorStatus = this.computeRealBridgeStatus(nowMs);
    const partialOfflineNodes = DEVICE_IDS.filter((id) => !this.realNodes[id].online);

    const effectiveSource: DataSourceType = this.simulation.active ? 'simulation' : 'sensor';
    const displayNodesMap = this.simulation.active ? this.simNodes : this.realNodes;

    let displayStatus: BridgeStatusCode;
    if (this.emergency.active) {
      displayStatus = 'DITUTUP';
    } else if (this.simulation.active && this.simulation.preset) {
      const simEval = evaluateReadingSeverity(
        {
          deflectionMm: this.simNodes['ESP32-02'].deflectionMm,
          vibrationG: this.simNodes['ESP32-02'].vibrationG,
          naturalFreqHz: this.simNodes['ESP32-02'].naturalFreqHz,
        },
        this.thresholds
      );
      displayStatus = simEval.overall;
    } else {
      displayStatus = realSensorStatus;
    }

    const activeDisplayNodes = DEVICE_IDS.map((id) => displayNodesMap[id]).filter(
      (n) => n.online || this.simulation.active
    );

    const maxDeflectionMm =
      activeDisplayNodes.length > 0 ? Math.max(...activeDisplayNodes.map((n) => n.deflectionMm)) : 0;
    const maxVibrationG =
      activeDisplayNodes.length > 0 ? Math.max(...activeDisplayNodes.map((n) => n.vibrationG)) : 0;
    const minNaturalFreqHz =
      activeDisplayNodes.length > 0 ? Math.min(...activeDisplayNodes.map((n) => n.naturalFreqHz)) : 0;
    const maxFreqDropPct =
      activeDisplayNodes.length > 0 ? Math.max(...activeDisplayNodes.map((n) => n.freqDropPct)) : 0;

    // Prefer midspan ESP32-02 FFT spectrum when online, else first active node
    const fftSourceNode =
      (displayNodesMap['ESP32-02'].online || this.simulation.active
        ? displayNodesMap['ESP32-02']
        : activeDisplayNodes[0]) ?? displayNodesMap['ESP32-02'];
    const activeFft = fftSourceNode.fft;
    const dominantBin = activeFft.reduce<FftBin>(
      (best, bin) => (bin.amp > best.amp ? bin : best),
      activeFft[0] ?? { freq: 0, amp: 0 }
    );

    const remainingSeconds =
      this.simulation.active && this.simulation.endsAtMs !== null
        ? Math.max(0, Math.ceil((this.simulation.endsAtMs - nowMs) / 1000))
        : 0;

    return {
      bridgeInfo: { ...BRIDGE_INFO },
      status: displayStatus,
      realSensorStatus,
      effectiveSource,
      summary: {
        maxDeflectionMm: Number(maxDeflectionMm.toFixed(2)),
        maxVibrationG: Number(maxVibrationG.toFixed(3)),
        minNaturalFreqHz: Number(minNaturalFreqHz.toFixed(2)),
        maxFreqDropPct: Number(maxFreqDropPct.toFixed(1)),
        dominantFftFreqHz: Number(dominantBin.freq.toFixed(2)),
      },
      nodes: {
        'ESP32-01': { ...displayNodesMap['ESP32-01'] },
        'ESP32-02': { ...displayNodesMap['ESP32-02'] },
        'ESP32-03': { ...displayNodesMap['ESP32-03'] },
      },
      realNodes: {
        'ESP32-01': { ...this.realNodes['ESP32-01'] },
        'ESP32-02': { ...this.realNodes['ESP32-02'] },
        'ESP32-03': { ...this.realNodes['ESP32-03'] },
      },
      partialOfflineNodes,
      activeFft: activeFft.map((b) => ({ ...b })),
      chartSeries: [...this.chartSeries],
      emergency: { ...this.emergency },
      simulation: {
        ...this.simulation,
        remainingSeconds,
      },
      thresholds: this.getThresholds(),
      demoGenerator: this.getDemoGeneratorState(),
      lastUpdatedIso: this.lastUpdatedIso,
      serverTimeMs: nowMs,
    };
  }
}

export function generateSyntheticNodePayload(
  deviceId: DeviceId,
  tickCount: number,
  includeFft: boolean,
  hazardBurst: boolean,
  nowMs = Date.now()
): SensorIngestPayload {
  const spanFactor = deviceId === 'ESP32-02' ? 1.0 : deviceId === 'ESP32-01' ? 0.73 : 0.76;
  const wave = Math.sin(tickCount * 0.45 + (deviceId === 'ESP32-02' ? 0 : 0.6));
  const vehiclePulse = tickCount % 9 === 0 ? 4.8 : tickCount % 5 === 0 ? 2.1 : 0;

  let deflectionMm: number;
  let vibrationG: number;
  let naturalFreqHz: number;

  if (hazardBurst) {
    deflectionMm = Number(((56 + Math.abs(wave) * 7.5) * spanFactor).toFixed(2));
    vibrationG = Number(((0.29 + Math.abs(wave) * 0.05) * (0.9 + 0.1 * spanFactor)).toFixed(3));
    naturalFreqHz = Number((3.04 - Math.abs(wave) * 0.04).toFixed(2));
  } else {
    deflectionMm = Number(((10.2 + vehiclePulse + wave * 2.2) * spanFactor).toFixed(2));
    vibrationG = Number(((0.045 + vehiclePulse * 0.006 + Math.abs(wave) * 0.018) * (0.88 + 0.12 * spanFactor)).toFixed(3));
    naturalFreqHz = Number((3.47 - vehiclePulse * 0.008 - Math.abs(wave) * 0.02).toFixed(2));
  }

  const payload: SensorIngestPayload = {
    device_id: deviceId,
    timestamp: new Date(nowMs).toISOString(),
    deflection_mm: Math.max(0.5, deflectionMm),
    vibration_g: Math.max(0.005, vibrationG),
  };

  if (includeFft) {
    payload.natural_freq_hz = naturalFreqHz;
    payload.fft = generateSpectrumFromPeak(naturalFreqHz, payload.vibration_g);
  }

  return payload;
}
