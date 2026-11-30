import {
  BridgeMonitoringEngine,
  DEVICE_IDS,
  generateSyntheticNodePayload,
} from '../domain/bridgeEngine';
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

type SnapshotListener = (snapshot: BridgeSnapshot) => void;

class ServerlessBridgeRuntime {
  private engine: BridgeMonitoringEngine | null = null;
  private timer: number | null = null;
  private tickCount = 12;
  private listeners = new Set<SnapshotListener>();

  public ensureStarted(): BridgeSnapshot {
    if (!this.engine) {
      const eng = new BridgeMonitoringEngine();
      const now = Date.now();
      for (let i = 11; i >= 0; i -= 1) {
        const ts = now - i * 1000;
        const includeFft = i === 11 || i === 6 || i === 1 || i === 0;
        for (const id of DEVICE_IDS) {
          eng.ingestSensor(generateSyntheticNodePayload(id, 12 - i, includeFft, false, ts), ts);
        }
      }
      this.engine = eng;
    }

    if (this.timer === null && typeof window !== 'undefined') {
      this.timer = window.setInterval(() => {
        if (!this.engine) return;
        const now = Date.now();
        const demoState = this.engine.getDemoGeneratorState();
        let updated = false;

        if (demoState.enabled) {
          this.tickCount += 1;
          const includeFft = this.tickCount % 5 === 0;
          for (const id of DEVICE_IDS) {
            if (demoState.forcedOfflineNodes.includes(id)) continue;
            this.engine.ingestSensor(
              generateSyntheticNodePayload(
                id,
                this.tickCount,
                includeFft,
                demoState.hazardBurstActive,
                now
              ),
              now
            );
            updated = true;
          }
        }

        if (this.engine.tick(now)) {
          updated = true;
        }

        if (updated) {
          this.emit();
        }
      }, 1000);
    }

    return this.engine.getSnapshot();
  }

  public subscribe(listener: SnapshotListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit(): void {
    if (!this.engine) return;
    const snap = this.engine.getSnapshot();
    for (const listener of this.listeners) {
      listener(snap);
    }
  }

  public recordLogin(initials: string): void {
    this.ensureStarted();
    this.engine!.recordOperatorLog(
      initials,
      'OPERATOR_LOGIN',
      `Operator ${initials} masuk ke Panel Operator (sesi 30 menit).`
    );
  }

  public activateEmergency(reason: string, initials: string): BridgeSnapshot {
    this.ensureStarted();
    const res = this.engine!.activateEmergency(reason, initials);
    if (!res.ok) throw new Error(res.error);
    this.emit();
    return res.snapshot;
  }

  public revokeEmergency(initials: string, note: string): BridgeSnapshot {
    this.ensureStarted();
    const res = this.engine!.revokeEmergency(initials, note);
    this.emit();
    return res.snapshot;
  }

  public startSimulation(preset: SimulationPresetId, initials: string): BridgeSnapshot {
    this.ensureStarted();
    const res = this.engine!.startSimulation(preset, initials);
    if (!res.ok) throw new Error(res.error);
    this.emit();
    return res.snapshot;
  }

  public stopSimulation(initials: string): BridgeSnapshot {
    this.ensureStarted();
    const res = this.engine!.stopSimulation(initials);
    this.emit();
    return res.snapshot;
  }

  public updateThresholds(
    config: Omit<ThresholdConfig, 'updatedBy' | 'updatedAt'>,
    initials: string
  ): { thresholds: ThresholdConfig; snapshot: BridgeSnapshot } {
    this.ensureStarted();
    const res = this.engine!.updateThresholds(config, initials);
    if (!res.ok) throw new Error(res.error);
    this.emit();
    return { thresholds: res.thresholds, snapshot: res.snapshot };
  }

  public getLogs(): {
    incidents: IncidentLogEntry[];
    operatorLogs: OperatorLogEntry[];
    sensorHistory: SensorHistoryEntry[];
  } {
    this.ensureStarted();
    return this.engine!.getLogs();
  }

  public updateDemoGenerator(update: {
    enabled?: boolean;
    forcedOfflineNodes?: DeviceId[];
    hazardBurstActive?: boolean;
  }): { demoGenerator: DemoGeneratorState; snapshot: BridgeSnapshot } {
    this.ensureStarted();
    const nextState = this.engine!.setDemoGeneratorState(update);
    const snapshot = this.engine!.getSnapshot();
    this.emit();
    return { demoGenerator: nextState, snapshot };
  }
}

export const serverlessRuntime = new ServerlessBridgeRuntime();
