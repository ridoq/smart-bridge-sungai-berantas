export type DeviceId = 'ESP32-01' | 'ESP32-02' | 'ESP32-03';

export type ParameterSeverity = 'AMAN' | 'WASPADA' | 'BAHAYA';

export type NodeStatusCode = ParameterSeverity | 'OFFLINE';

export type BridgeStatusCode = ParameterSeverity | 'DITUTUP' | 'SENSOR OFFLINE';

export type DataSourceType = 'sensor' | 'simulation';

export type SimulationPresetId = 'aman' | 'beban_ringan' | 'sedang' | 'overload';

export interface FftBin {
  freq: number;
  amp: number;
}

export interface SensorIngestPayload {
  device_id: DeviceId;
  timestamp: string;
  deflection_mm: number;
  vibration_g: number;
  natural_freq_hz?: number;
  fft?: FftBin[];
}

export interface Esp32Command {
  buzzer: boolean;
  lamp: 'green' | 'yellow' | 'red';
}

export interface SensorIngestResponse {
  ok: true;
  status: BridgeStatusCode;
  command: Esp32Command;
}

export interface ThresholdConfig {
  deflectionWarnMm: number;
  deflectionDangerMm: number;
  vibrationWarnG: number;
  vibrationDangerG: number;
  baselineFreqHz: number;
  freqDropWarnPct: number;
  freqDropDangerPct: number;
  updatedBy: string;
  updatedAt: string;
}

export interface NodeTelemetry {
  deviceId: DeviceId;
  positionLabel: string;
  spanFraction: number;
  spanMeters: number;
  deflectionMm: number;
  vibrationG: number;
  naturalFreqHz: number;
  freqDropPct: number;
  fft: FftBin[];
  nodeStatus: NodeStatusCode;
  online: boolean;
  anomalyNote: string | null;
  lastSeenMs: number | null;
  lastUpdatedIso: string | null;
  source: DataSourceType;
}

export interface EmergencyState {
  active: boolean;
  reason: string;
  activatedBy: string;
  activatedAt: string | null;
}

export interface SimulationState {
  active: boolean;
  preset: SimulationPresetId | null;
  label: string | null;
  startedBy: string | null;
  startedAtMs: number | null;
  endsAtMs: number | null;
  remainingSeconds: number;
}

export interface ChartPoint {
  timestamp: string;
  timeLabel: string;
  deflectionMm: number;
  vibrationG: number;
  naturalFreqHz: number;
  esp1DeflectionMm: number;
  esp2DeflectionMm: number;
  esp3DeflectionMm: number;
  source: DataSourceType;
}

export interface IncidentLogEntry {
  id: string;
  timestamp: string;
  severity: 'WASPADA' | 'BAHAYA' | 'OFFLINE';
  deviceId: string;
  message: string;
  source: DataSourceType;
}

export type OperatorActionType =
  | 'EMERGENCY_ACTIVATED'
  | 'EMERGENCY_REVOKED'
  | 'SIMULATION_STARTED'
  | 'SIMULATION_STOPPED'
  | 'THRESHOLDS_UPDATED'
  | 'OPERATOR_LOGIN';

export interface OperatorLogEntry {
  id: string;
  timestamp: string;
  operatorInitials: string;
  action: OperatorActionType;
  detail: string;
}

export interface SensorHistoryEntry {
  id: string;
  timestamp: string;
  deviceId: DeviceId;
  deflectionMm: number;
  vibrationG: number;
  naturalFreqHz: number;
  evaluatedStatus: ParameterSeverity;
  source: DataSourceType;
}

export interface DemoGeneratorState {
  enabled: boolean;
  forcedOfflineNodes: DeviceId[];
  hazardBurstActive: boolean;
}

export interface BridgeSnapshot {
  bridgeInfo: {
    name: string;
    segment: string;
    location: string;
    spanMeters: number;
    girderType: string;
  };
  status: BridgeStatusCode;
  realSensorStatus: BridgeStatusCode;
  effectiveSource: DataSourceType;
  summary: {
    maxDeflectionMm: number;
    maxVibrationG: number;
    minNaturalFreqHz: number;
    maxFreqDropPct: number;
    dominantFftFreqHz: number;
  };
  nodes: Record<DeviceId, NodeTelemetry>;
  realNodes: Record<DeviceId, NodeTelemetry>;
  partialOfflineNodes: DeviceId[];
  activeFft: FftBin[];
  chartSeries: ChartPoint[];
  emergency: EmergencyState;
  simulation: SimulationState;
  thresholds: ThresholdConfig;
  demoGenerator: DemoGeneratorState;
  lastUpdatedIso: string;
  serverTimeMs: number;
}

export interface OperatorSessionInfo {
  authenticated: boolean;
  initials: string | null;
  expiresAtMs: number | null;
}

export interface SimulationPresetSpec {
  id: SimulationPresetId;
  label: string;
  deflectionMm: number;
  vibrationG: number;
  naturalFreqHz: number;
  expectedStatus: ParameterSeverity;
  description: string;
}
