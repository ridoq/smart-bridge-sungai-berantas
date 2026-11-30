import test from 'node:test';
import assert from 'node:assert/strict';
import {
  BridgeMonitoringEngine,
  DEFAULT_THRESHOLDS,
  OFFLINE_TIMEOUT_MS,
  SIMULATION_DURATION_MS,
  evaluateReadingSeverity,
  validateSensorPayload,
} from './bridgeEngine';
import {
  LOCKOUT_DURATION_MS,
  OperatorAuthManager,
  SESSION_TIMEOUT_MS,
} from './authManager';

test('evaluateReadingSeverity classifies AMAN, WASPADA, and BAHAYA using worst parameter', () => {
  const safe = evaluateReadingSeverity(
    { deflectionMm: 12.4, vibrationG: 0.07, naturalFreqHz: 3.45 },
    DEFAULT_THRESHOLDS
  );
  assert.equal(safe.overall, 'AMAN');

  const warnDef = evaluateReadingSeverity(
    { deflectionMm: 30, vibrationG: 0.05, naturalFreqHz: 3.48 },
    DEFAULT_THRESHOLDS
  );
  assert.equal(warnDef.overall, 'WASPADA');

  const dangerFreq = evaluateReadingSeverity(
    { deflectionMm: 10, vibrationG: 0.03, naturalFreqHz: 3.05 }, // 12.86% drop > 10%
    DEFAULT_THRESHOLDS
  );
  assert.equal(dangerFreq.overall, 'BAHAYA');
});

test('2 consecutive combined readings are required to escalate status while per-node anomaly is shown immediately', () => {
  const engine = new BridgeMonitoringEngine();
  const t0 = 1_700_000_000_000;

  // Baseline safe reading across 3 nodes
  engine.ingestSensor(
    { device_id: 'ESP32-01', timestamp: new Date(t0).toISOString(), deflection_mm: 8, vibration_g: 0.03, natural_freq_hz: 3.49 },
    t0
  );
  engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0).toISOString(), deflection_mm: 12, vibration_g: 0.05, natural_freq_hz: 3.48 },
    t0
  );
  engine.ingestSensor(
    { device_id: 'ESP32-03', timestamp: new Date(t0).toISOString(), deflection_mm: 9, vibration_g: 0.04, natural_freq_hz: 3.49 },
    t0
  );
  assert.equal(engine.getSnapshot(t0 + 200).status, 'AMAN');

  // 1st BAHAYA spike on ESP32-02: global status stays AMAN, but node anomaly is visible immediately
  engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0 + 1000).toISOString(), deflection_mm: 62, vibration_g: 0.31, natural_freq_hz: 3.02 },
    t0 + 1000
  );
  const afterFirst = engine.getSnapshot(t0 + 1000);
  assert.equal(afterFirst.status, 'AMAN');
  assert.equal(afterFirst.nodes['ESP32-02'].nodeStatus, 'BAHAYA');
  assert.ok(afterFirst.nodes['ESP32-02'].anomalyNote?.includes('Lendutan'));

  // 2nd consecutive BAHAYA reading escalates global status to BAHAYA
  const res2 = engine.ingestSensor(
    { device_id: 'ESP32-03', timestamp: new Date(t0 + 2000).toISOString(), deflection_mm: 55, vibration_g: 0.28, natural_freq_hz: 3.05 },
    t0 + 2000
  );
  assert.equal(res2.status, 'BAHAYA');
  assert.equal(res2.command.buzzer, true);
  assert.equal(res2.command.lamp, 'red');
});

test('Scenario A: authenticated operator activates Emergency -> DITUTUP, alarm command, logged with initials & reason', () => {
  const engine = new BridgeMonitoringEngine();
  const t0 = 1_700_000_000_000;

  engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0).toISOString(), deflection_mm: 60, vibration_g: 0.3, natural_freq_hz: 3.0 },
    t0
  );
  engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0 + 1000).toISOString(), deflection_mm: 61, vibration_g: 0.31, natural_freq_hz: 3.0 },
    t0 + 1000
  );

  const act = engine.activateEmergency('Lendutan melampaui 50 mm, retak permukaan dek', 'AR', t0 + 1500);
  assert.equal(act.ok, true);
  if (act.ok) {
    assert.equal(act.snapshot.status, 'DITUTUP');
    assert.equal(act.snapshot.emergency.active, true);
    assert.equal(act.snapshot.emergency.activatedBy, 'AR');
  }

  // Next ESP32 ingest receives alarm command even if sensor reading drops back to safe
  const nextRes = engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0 + 2000).toISOString(), deflection_mm: 5, vibration_g: 0.02, natural_freq_hz: 3.5 },
    t0 + 2000
  );
  assert.equal(nextRes.status, 'DITUTUP');
  assert.equal(nextRes.command.buzzer, true);
  assert.equal(nextRes.command.lamp, 'red');

  const logs = engine.getLogs().operatorLogs;
  assert.equal(logs[0].action, 'EMERGENCY_ACTIVATED');
  assert.equal(logs[0].operatorInitials, 'AR');
  assert.match(logs[0].detail, /retak permukaan dek/);
});

test('Scenario D: partial offline keeps active nodes status with warning, total offline shows SENSOR OFFLINE, and real BAHAYA cancels simulation', () => {
  const engine = new BridgeMonitoringEngine();
  const t0 = 1_700_000_000_000;

  for (const id of ['ESP32-01', 'ESP32-02', 'ESP32-03'] as const) {
    engine.ingestSensor(
      { device_id: id, timestamp: new Date(t0).toISOString(), deflection_mm: 10, vibration_g: 0.04, natural_freq_hz: 3.48 },
      t0
    );
  }

  // Start simulation "sedang"
  const simStart = engine.startSimulation('sedang', 'BD', t0 + 500);
  assert.equal(simStart.ok, true);
  assert.equal(engine.getSnapshot(t0 + 500).simulation.active, true);
  assert.equal(engine.getSnapshot(t0 + 500).status, 'WASPADA');

  // Ensure simulation does NOT trigger physical buzzer on real ESP32 response
  const resDuringSim = engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0 + 1000).toISOString(), deflection_mm: 10, vibration_g: 0.04, natural_freq_hz: 3.48 },
    t0 + 1000
  );
  assert.equal(resDuringSim.command.buzzer, false);

  // Advance > 5s while ESP32-02 and ESP32-03 stay online, ESP32-01 goes offline
  const t6 = t0 + OFFLINE_TIMEOUT_MS + 1000;
  engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t6).toISOString(), deflection_mm: 62, vibration_g: 0.32, natural_freq_hz: 3.0 },
    t6
  );
  engine.ingestSensor(
    { device_id: 'ESP32-03', timestamp: new Date(t6 + 500).toISOString(), deflection_mm: 58, vibration_g: 0.3, natural_freq_hz: 3.02 },
    t6 + 500
  );

  const snapAfterDanger = engine.getSnapshot(t6 + 500);
  // Real BAHAYA auto-cancels simulation!
  assert.equal(snapAfterDanger.simulation.active, false);
  assert.equal(snapAfterDanger.status, 'BAHAYA');
  // Partial offline warning explicitly flags ESP32-01
  assert.deepEqual(snapAfterDanger.partialOfflineNodes, ['ESP32-01']);

  // Advance another > 5s with NO data from any node -> SENSOR OFFLINE (never AMAN)
  const tAllOffline = t6 + OFFLINE_TIMEOUT_MS + 2000;
  const snapOffline = engine.getSnapshot(tAllOffline);
  assert.equal(snapOffline.status, 'SENSOR OFFLINE');
  assert.equal(snapOffline.partialOfflineNodes.length, 3);
});

test('Simulation auto-stops after 60 seconds and separates history source tags', () => {
  const engine = new BridgeMonitoringEngine();
  const t0 = 1_700_000_000_000;
  engine.ingestSensor(
    { device_id: 'ESP32-02', timestamp: new Date(t0).toISOString(), deflection_mm: 11, vibration_g: 0.05, natural_freq_hz: 3.46 },
    t0
  );

  const sim = engine.startSimulation('overload', 'AR', t0 + 1000);
  assert.equal(sim.ok, true);
  assert.equal(engine.getSnapshot(t0 + 1000).status, 'BAHAYA');

  // After 60 seconds, simulation stops automatically
  engine.tick(t0 + 1000 + SIMULATION_DURATION_MS + 10);
  const afterTimeout = engine.getSnapshot(t0 + 1000 + SIMULATION_DURATION_MS + 10);
  assert.equal(afterTimeout.simulation.active, false);

  const history = engine.getLogs().sensorHistory;
  assert.ok(history.some((h) => h.source === 'sensor'));
  assert.ok(history.some((h) => h.source === 'simulation'));
});

test('OperatorAuthManager enforces 5 failed PIN attempts -> 5-minute lockout and 30-minute session timeout', () => {
  const auth = new OperatorAuthManager(null);
  assert.equal(auth.isPinConfigured(), false);
  assert.equal(auth.claimPin('12345').ok, false);
  assert.equal(auth.claimPin('246810').ok, true);
  assert.equal(auth.claimPin('111111').ok, false); // locked after first claim

  const t0 = 1_700_000_000_000;
  for (let i = 0; i < 4; i += 1) {
    const fail = auth.login('000000', 'AR', t0 + i * 1000);
    assert.equal(fail.ok, false);
    if (!fail.ok) assert.equal(fail.status, 401);
  }
  const fifth = auth.login('000000', 'AR', t0 + 5000);
  assert.equal(fifth.ok, false);
  if (!fifth.ok) assert.equal(fifth.status, 429);

  // Even correct PIN rejected while locked
  const lockedTry = auth.login('246810', 'AR', t0 + 60_000);
  assert.equal(lockedTry.ok, false);
  if (!lockedTry.ok) assert.equal(lockedTry.status, 429);

  // Unlocks after 5 minutes
  const unlocked = auth.login('246810', 'AR', t0 + 5000 + LOCKOUT_DURATION_MS + 1000);
  assert.equal(unlocked.ok, true);
  if (unlocked.ok) {
    assert.equal(auth.validateSession(unlocked.token, t0 + 5000 + LOCKOUT_DURATION_MS + 2000).authenticated, true);
    // Expires after 30 minutes of inactivity
    const expired = auth.validateSession(
      unlocked.token,
      t0 + 5000 + LOCKOUT_DURATION_MS + 2000 + SESSION_TIMEOUT_MS + 1000
    );
    assert.equal(expired.authenticated, false);
  }

  // Fallback dummy PIN '123456' works immediately when OPERATOR_PIN env is unset
  const demoAuth = new OperatorAuthManager(undefined, '123456');
  assert.equal(demoAuth.isPinConfigured(), true);
  assert.equal(demoAuth.isEnvManaged(), false);
  assert.equal(demoAuth.login('000000', 'OP', t0).ok, false);
  assert.equal(demoAuth.login('123456', 'OP', t0 + 1000).ok, true);
});

test('validateSensorPayload rejects invalid device_id and out-of-range measurements', () => {
  assert.equal(validateSensorPayload({ device_id: 'ESP32-99', deflection_mm: 10, vibration_g: 0.05 }).valid, false);
  assert.equal(validateSensorPayload({ device_id: 'ESP32-02', deflection_mm: -5, vibration_g: 0.05 }).valid, false);
  assert.equal(
    validateSensorPayload({
      device_id: 'ESP32-02',
      timestamp: '2026-11-29T10:00:00Z',
      deflection_mm: 12.4,
      vibration_g: 0.07,
      natural_freq_hz: 3.45,
      fft: [{ freq: 3.45, amp: 0.052 }],
    }).valid,
    true
  );
});
