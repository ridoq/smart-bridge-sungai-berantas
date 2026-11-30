import React, { useCallback, useEffect, useState } from 'react';
import type { User } from 'firebase/auth';
import {
  Activity,
  AlertTriangle,
  CheckCircle2,
  Cloud,
  CloudOff,
  Cpu,
  FlaskConical,
  History,
  OctagonAlert,
  Play,
  RefreshCw,
  Save,
  Sliders,
  Square,
  WifiOff,
} from 'lucide-react';
import {
  DEVICE_IDS,
  SIMULATION_PRESETS,
} from '../domain/bridgeEngine';
import type {
  BridgeSnapshot,
  DeviceId,
  IncidentLogEntry,
  OperatorLogEntry,
  SensorHistoryEntry,
  SimulationPresetId,
} from '../domain/types';
import {
  apiUrl,
  fetchEsp32Guide,
  fetchOperatorLogs,
  startSimulationApi,
  stopSimulationApi,
  updateDemoGeneratorApi,
  updateThresholdsApi,
} from '../services/api';
import {
  persistIncidentLogToFirestore,
  persistOperatorLogToFirestore,
  signInFirestoreAdmin,
  signOutFirestoreAdmin,
  subscribeFirebaseAuth,
  syncBridgeSnapshotToFirestore,
  syncThresholdsToFirestore,
} from '../services/firebase';
import { NodeStatusIndicator, formatIndonesianTime } from './StatusVisuals';
import { FftSpectrumChart, OperatorRealtimeCharts } from './TelemetryCharts';

export type OperatorTab = 'monitor' | 'simulation' | 'logs' | 'settings';

interface OperatorWorkspaceProps {
  snapshot: BridgeSnapshot;
  operatorInitials: string;
  activeTab: OperatorTab;
  onTabChange: (tab: OperatorTab) => void;
  onSnapshotUpdate: (next: BridgeSnapshot) => void;
  onOpenEmergencyModal: (mode: 'activate' | 'revoke') => void;
  onSessionExpired: () => void;
}

const ACTION_LABELS: Record<OperatorLogEntry['action'], string> = {
  EMERGENCY_ACTIVATED: 'Aktivasi Emergency',
  EMERGENCY_REVOKED: 'Pencabutan Emergency',
  SIMULATION_STARTED: 'Mulai Simulasi',
  SIMULATION_STOPPED: 'Hentikan Simulasi',
  THRESHOLDS_UPDATED: 'Ubah Ambang Status',
  OPERATOR_LOGIN: 'Login Operator',
};

export function OperatorWorkspace({
  snapshot,
  operatorInitials,
  activeTab,
  onTabChange,
  onSnapshotUpdate,
  onOpenEmergencyModal,
  onSessionExpired,
}: OperatorWorkspaceProps) {
  const [incidents, setIncidents] = useState<IncidentLogEntry[]>([]);
  const [operatorLogs, setOperatorLogs] = useState<OperatorLogEntry[]>([]);
  const [sensorHistory, setSensorHistory] = useState<SensorHistoryEntry[]>([]);
  const [historyFilter, setHistoryFilter] = useState<'all' | 'sensor' | 'simulation'>('all');
  const [logsLoading, setLogsLoading] = useState(false);

  const [busyAction, setBusyAction] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Threshold settings form state
  const [formDefWarn, setFormDefWarn] = useState(String(snapshot.thresholds.deflectionWarnMm));
  const [formDefDanger, setFormDefDanger] = useState(String(snapshot.thresholds.deflectionDangerMm));
  const [formVibWarn, setFormVibWarn] = useState(String(snapshot.thresholds.vibrationWarnG));
  const [formVibDanger, setFormVibDanger] = useState(String(snapshot.thresholds.vibrationDangerG));
  const [formBaseFreq, setFormBaseFreq] = useState(String(snapshot.thresholds.baselineFreqHz));
  const [formFreqWarn, setFormFreqWarn] = useState(String(snapshot.thresholds.freqDropWarnPct));
  const [formFreqDanger, setFormFreqDanger] = useState(String(snapshot.thresholds.freqDropDangerPct));

  // ESP32 guide info (loaded only for authenticated operator)
  const [espGuide, setEspGuide] = useState<{
    endpoint: string;
    headerName: string;
    keySource: string;
    activeApiKey: string;
  } | null>(null);

  // Firebase Admin Cloud Sync state
  const [fbUser, setFbUser] = useState<User | null>(null);
  const [fbSyncStatus, setFbSyncStatus] = useState<string | null>(null);

  useEffect(() => {
    return subscribeFirebaseAuth((user) => setFbUser(user));
  }, []);

  // Sync threshold form when server thresholds change
  useEffect(() => {
    setFormDefWarn(String(snapshot.thresholds.deflectionWarnMm));
    setFormDefDanger(String(snapshot.thresholds.deflectionDangerMm));
    setFormVibWarn(String(snapshot.thresholds.vibrationWarnG));
    setFormVibDanger(String(snapshot.thresholds.vibrationDangerG));
    setFormBaseFreq(String(snapshot.thresholds.baselineFreqHz));
    setFormFreqWarn(String(snapshot.thresholds.freqDropWarnPct));
    setFormFreqDanger(String(snapshot.thresholds.freqDropDangerPct));
  }, [snapshot.thresholds]);

  const handleApiError = useCallback(
    (err: unknown, fallback: string) => {
      const e = err as Error & { status?: number };
      if (e?.status === 401) {
        onSessionExpired();
        return;
      }
      setFeedback({ type: 'error', text: e?.message || fallback });
    },
    [onSessionExpired]
  );

  const loadLogs = useCallback(async () => {
    setLogsLoading(true);
    try {
      const res = await fetchOperatorLogs();
      setIncidents(res.data.incidents);
      setOperatorLogs(res.data.operatorLogs);
      setSensorHistory(res.data.sensorHistory);
    } catch (err) {
      handleApiError(err, 'Gagal memuat log operator.');
    } finally {
      setLogsLoading(false);
    }
  }, [handleApiError]);

  useEffect(() => {
    if (activeTab === 'logs') {
      void loadLogs();
    }
    if (activeTab === 'settings' && !espGuide) {
      fetchEsp32Guide()
        .then((res) =>
          setEspGuide({
            endpoint: res.endpoint,
            headerName: res.headerName,
            keySource: res.keySource,
            activeApiKey: res.activeApiKey,
          })
        )
        .catch((err) => handleApiError(err, 'Gagal memuat panduan ESP32.'));
    }
  }, [activeTab, espGuide, handleApiError, loadLogs]);

  const handleStartSimulation = async (presetId: SimulationPresetId) => {
    setFeedback(null);
    setBusyAction(`sim-${presetId}`);
    try {
      const res = await startSimulationApi(presetId);
      onSnapshotUpdate(res.data);
      setFeedback({
        type: 'success',
        text: `Mode simulasi "${SIMULATION_PRESETS[presetId].label}" aktif selama 60 detik (alarm fisik tidak dipicu).`,
      });
    } catch (err) {
      handleApiError(err, 'Gagal memulai simulasi.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleStopSimulation = async () => {
    setFeedback(null);
    setBusyAction('sim-stop');
    try {
      const res = await stopSimulationApi();
      onSnapshotUpdate(res.data);
      setFeedback({ type: 'success', text: 'Simulasi dihentikan. Kembali ke data sensor aktual.' });
    } catch (err) {
      handleApiError(err, 'Gagal menghentikan simulasi.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleSaveThresholds = async (e: React.FormEvent) => {
    e.preventDefault();
    setFeedback(null);
    setBusyAction('thresholds');
    try {
      const payload = {
        deflectionWarnMm: Number(formDefWarn),
        deflectionDangerMm: Number(formDefDanger),
        vibrationWarnG: Number(formVibWarn),
        vibrationDangerG: Number(formVibDanger),
        baselineFreqHz: Number(formBaseFreq),
        freqDropWarnPct: Number(formFreqWarn),
        freqDropDangerPct: Number(formFreqDanger),
      };
      const res = await updateThresholdsApi(payload);
      onSnapshotUpdate(res.data);
      if (fbUser?.emailVerified) {
        await syncThresholdsToFirestore(res.thresholds).catch(() => {});
      }
      setFeedback({
        type: 'success',
        text: `Ambang batas berhasil diperbarui dan dicatat atas inisial ${operatorInitials}.`,
      });
    } catch (err) {
      handleApiError(err, 'Gagal menyimpan konfigurasi ambang.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleDemoEnabled = async () => {
    setBusyAction('demo-toggle');
    try {
      const res = await updateDemoGeneratorApi({ enabled: !snapshot.demoGenerator.enabled });
      onSnapshotUpdate(res.data);
    } catch (err) {
      handleApiError(err, 'Gagal mengubah generator sensor tiruan.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleForcedOffline = async (deviceId: DeviceId) => {
    setBusyAction(`offline-${deviceId}`);
    const current = snapshot.demoGenerator.forcedOfflineNodes;
    const next = current.includes(deviceId)
      ? current.filter((id) => id !== deviceId)
      : [...current, deviceId];
    try {
      const res = await updateDemoGeneratorApi({ forcedOfflineNodes: next });
      onSnapshotUpdate(res.data);
    } catch (err) {
      handleApiError(err, 'Gagal mengatur status simulasi offline node.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleToggleHazardBurst = async () => {
    setBusyAction('demo-hazard');
    try {
      const res = await updateDemoGeneratorApi({
        hazardBurstActive: !snapshot.demoGenerator.hazardBurstActive,
      });
      onSnapshotUpdate(res.data);
    } catch (err) {
      handleApiError(err, 'Gagal mengatur uji lonjakan nyata.');
    } finally {
      setBusyAction(null);
    }
  };

  const handleFirestoreSync = async () => {
    setFbSyncStatus('Menyinkronkan ke Firebase Firestore...');
    try {
      let user = fbUser;
      if (!user) {
        user = await signInFirestoreAdmin();
      }
      await syncBridgeSnapshotToFirestore(snapshot);
      await syncThresholdsToFirestore(snapshot.thresholds);
      const logsRes = await fetchOperatorLogs();
      if (logsRes.data.operatorLogs[0]) {
        await persistOperatorLogToFirestore(logsRes.data.operatorLogs[0]);
      }
      if (logsRes.data.incidents[0]) {
        await persistIncidentLogToFirestore(logsRes.data.incidents[0]);
      }
      setFbSyncStatus(`Tersinkron ke Firestore (${user.email}) pada ${formatIndonesianTime(new Date().toISOString())}`);
    } catch (err) {
      setFbSyncStatus(
        `Sinkronisasi Firestore gagal: ${err instanceof Error ? err.message : 'Periksa akun admin Google Anda.'}`
      );
    }
  };

  const simulationBlocked = snapshot.emergency.active || snapshot.realSensorStatus === 'BAHAYA';

  const filteredHistory =
    historyFilter === 'all'
      ? sensorHistory
      : sensorHistory.filter((item) => item.source === historyFilter);

  return (
    <section aria-label="Panel Operator Dinas PUPR" className="space-y-6">
      {/* Operator Control Header & Emergency Trigger Bar */}
      <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col lg:flex-row lg:items-center lg:justify-between gap-4">
        <div>
          <div className="text-xs font-medium text-slate-500">
            Panel Operator Terautentikasi · Inisial{' '}
            <span className="font-mono font-semibold text-slate-900">{operatorInitials}</span>
          </div>
          <h2 className="text-xl font-bold text-slate-900 mt-0.5">
            Kendali Teknis — Jembatan Sungai Brantas
          </h2>
          <p className="text-xs text-slate-600 mt-1">
            Status sensor aktual:{' '}
            <strong className="font-semibold text-slate-900">{snapshot.realSensorStatus}</strong> ·
            Node aktif: {3 - snapshot.partialOfflineNodes.length}/3 · Diperbarui{' '}
            <span className="font-mono">{formatIndonesianTime(snapshot.lastUpdatedIso)}</span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0">
          {snapshot.simulation.active && (
            <button
              type="button"
              onClick={handleStopSimulation}
              disabled={busyAction === 'sim-stop'}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-xs font-semibold text-amber-900 bg-amber-100 border border-amber-300 rounded-lg hover:bg-amber-200 transition-colors whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5" />
              Hentikan Simulasi ({snapshot.simulation.remainingSeconds} dtk)
            </button>
          )}

          {snapshot.emergency.active ? (
            <button
              type="button"
              onClick={() => onOpenEmergencyModal('revoke')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 transition-colors whitespace-nowrap"
            >
              <CheckCircle2 className="w-4 h-4" />
              Cabut Status Darurat
            </button>
          ) : (
            <button
              type="button"
              onClick={() => onOpenEmergencyModal('activate')}
              className="inline-flex items-center gap-2 px-4 py-2.5 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 transition-colors whitespace-nowrap"
            >
              <OctagonAlert className="w-4 h-4" />
              Emergency (Tutup Jembatan)
            </button>
          )}
        </div>
      </div>

      {/* Segmented Operator Navigation Tabs */}
      <div
        role="tablist"
        aria-label="Menu Panel Operator"
        className="flex flex-wrap items-center gap-1 p-1 bg-slate-200/70 rounded-lg w-fit max-w-full"
      >
        {(
          [
            { id: 'monitor', label: 'Monitor & FFT', icon: Activity },
            { id: 'simulation', label: 'Simulasi & Demo ESP32', icon: FlaskConical },
            { id: 'logs', label: 'Log & Riwayat', icon: History },
            { id: 'settings', label: 'Pengaturan Ambang', icon: Sliders },
          ] as const
        ).map((tab) => {
          const Icon = tab.icon;
          const isActive = activeTab === tab.id;
          return (
            <button
              key={tab.id}
              type="button"
              role="tab"
              aria-selected={isActive}
              onClick={() => onTabChange(tab.id)}
              className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                isActive
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              <Icon className="w-4 h-4 shrink-0" />
              {tab.label}
            </button>
          );
        })}
      </div>

      {feedback && (
        <div
          role="status"
          className={`rounded-lg border px-4 py-3 text-sm ${
            feedback.type === 'error'
              ? 'bg-red-50 border-red-200 text-red-800'
              : 'bg-emerald-50 border-emerald-200 text-emerald-800'
          }`}
        >
          {feedback.text}
        </div>
      )}

      {/* TAB 1: MONITOR PER-NODE + REALTIME CHARTS + FULL FFT */}
      {activeTab === 'monitor' && (
        <div className="space-y-6">
          {/* Per-Node Diagnostics Table/Grid (Always displays individual sensor anomalies to prevent miss data) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Diagnostik per Node Sensor ESP32 (Bentang 40 m)
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Status global naik setelah 2 pembacaan gabungan berturut-turut, namun kendala per sensor langsung ditampilkan di bawah ini.
                </p>
              </div>
              <div className="text-xs text-slate-500">
                Sumber tampilan:{' '}
                <strong className="text-slate-800">
                  {snapshot.effectiveSource === 'simulation' ? 'MODE SIMULASI' : 'Sensor Aktual'}
                </strong>
              </div>
            </div>

            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse text-sm">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-semibold text-slate-600">
                    <th className="py-3 px-4">Node</th>
                    <th className="py-3 px-4">Posisi Bentang</th>
                    <th className="py-3 px-4">Status Node</th>
                    <th className="py-3 px-4 text-right">Lendutan</th>
                    <th className="py-3 px-4 text-right">Getaran</th>
                    <th className="py-3 px-4 text-right">Frek. Alami</th>
                    <th className="py-3 px-4">Catatan Kendala / Anomali</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {DEVICE_IDS.map((id) => {
                    const node = snapshot.nodes[id];
                    const realNode = snapshot.realNodes[id];
                    return (
                      <tr key={id} className="hover:bg-slate-50/70">
                        <td className="py-3 px-4 font-mono font-semibold text-slate-900 whitespace-nowrap">
                          {node.deviceId}
                        </td>
                        <td className="py-3 px-4 text-slate-600 whitespace-nowrap">
                          {node.positionLabel}
                        </td>
                        <td className="py-3 px-4 whitespace-nowrap">
                          <NodeStatusIndicator status={node.nodeStatus} />
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {node.online || snapshot.simulation.active
                            ? `${node.deflectionMm.toFixed(1)} mm`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {node.online || snapshot.simulation.active
                            ? `${node.vibrationG.toFixed(3)} g`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {node.online || snapshot.simulation.active
                            ? `${node.naturalFreqHz.toFixed(2)} Hz (-${node.freqDropPct.toFixed(1)}%)`
                            : '—'}
                        </td>
                        <td className="py-3 px-4 text-xs text-slate-600">
                          {node.anomalyNote ? (
                            <span className="text-amber-900 font-medium">{node.anomalyNote}</span>
                          ) : !realNode.online ? (
                            <span className="text-slate-600">
                              Sensor asli terputus di latar belakang (&gt; 5 dtk).
                            </span>
                          ) : (
                            <span className="text-slate-500">Pembacaan normal</span>
                          )}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>

          <OperatorRealtimeCharts snapshot={snapshot} />
          <FftSpectrumChart snapshot={snapshot} />
        </div>
      )}

      {/* TAB 2: SIMULASI BAHAYA & GENERATOR SENSOR TIRUAN */}
      {activeTab === 'simulation' && (
        <div className="space-y-6">
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Simulasi Bahaya (Khusus Operator)
                </h3>
                <p className="text-xs text-slate-600 mt-1 max-w-2xl">
                  Menguji respons kartu status, grafik, spektrum FFT, dan model 3D. Label{' '}
                  <strong>&ldquo;MODE SIMULASI&rdquo;</strong> akan tampil hingga halaman publik, berhenti otomatis dalam <strong>60 detik</strong>, tidak memicu alarm fisik ESP32, dan data ESP32 asli tetap dicatat di latar belakang.
                </p>
              </div>
              {snapshot.simulation.active && (
                <button
                  type="button"
                  onClick={handleStopSimulation}
                  disabled={busyAction === 'sim-stop'}
                  className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5" />
                  Hentikan Simulasi ({snapshot.simulation.remainingSeconds} dtk)
                </button>
              )}
            </div>

            {simulationBlocked && (
              <div className="flex items-start gap-2.5 rounded-lg border border-red-200 bg-red-50 p-3 text-xs text-red-900">
                <AlertTriangle className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Simulasi dinonaktifkan otomatis karena kondisi serius sedang berlangsung (
                  {snapshot.emergency.active
                    ? 'Mode Emergency JEMBATAN DITUTUP aktif'
                    : 'Sensor asli mendeteksi status BAHAYA'}
                  ).
                </span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
              {(Object.keys(SIMULATION_PRESETS) as SimulationPresetId[]).map((presetId) => {
                const preset = SIMULATION_PRESETS[presetId];
                const isRunningThis = snapshot.simulation.active && snapshot.simulation.preset === presetId;
                return (
                  <div
                    key={presetId}
                    className={`rounded-xl border p-4 flex flex-col justify-between gap-3 ${
                      isRunningThis
                        ? 'border-slate-900 bg-slate-50'
                        : 'border-slate-200 bg-white'
                    }`}
                  >
                    <div>
                      <div className="flex items-center justify-between gap-2">
                        <h4 className="text-sm font-semibold text-slate-900">{preset.label}</h4>
                        <span
                          className={`text-xs font-semibold ${
                            preset.expectedStatus === 'BAHAYA'
                              ? 'text-red-700'
                              : preset.expectedStatus === 'WASPADA'
                                ? 'text-amber-700'
                                : 'text-emerald-700'
                          }`}
                        >
                          {preset.expectedStatus}
                        </span>
                      </div>
                      <p className="text-xs text-slate-500 mt-1 leading-relaxed">
                        {preset.description}
                      </p>
                      <dl className="mt-3 pt-3 border-t border-slate-100 space-y-1 text-xs font-mono tabular-nums text-slate-700">
                        <div className="flex justify-between">
                          <dt className="text-slate-500 font-sans">Lendutan</dt>
                          <dd>{preset.deflectionMm} mm</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-slate-500 font-sans">Getaran</dt>
                          <dd>{preset.vibrationG.toFixed(2)} g</dd>
                        </div>
                        <div className="flex justify-between">
                          <dt className="text-slate-500 font-sans">Frek. Alami</dt>
                          <dd>{preset.naturalFreqHz.toFixed(2)} Hz</dd>
                        </div>
                      </dl>
                    </div>

                    <button
                      type="button"
                      disabled={simulationBlocked || busyAction !== null}
                      onClick={() => handleStartSimulation(presetId)}
                      className={`w-full inline-flex items-center justify-center gap-2 px-3 py-2 text-xs font-semibold rounded-lg transition-colors disabled:opacity-45 ${
                        isRunningThis
                          ? 'bg-slate-900 text-white'
                          : 'bg-slate-100 text-slate-900 hover:bg-slate-200'
                      }`}
                    >
                      <Play className="w-3.5 h-3.5" />
                      {isRunningThis ? `Sedang Aktif (${snapshot.simulation.remainingSeconds} dtk)` : `Jalankan ${preset.label}`}
                    </button>
                  </div>
                );
              })}
            </div>
          </div>

          {/* Built-in Demo Sensor Generator Controls (MVP without physical ESP32) */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <h3 className="text-base font-semibold text-slate-900">
                  Generator Data Sensor Tiruan (Demo Tanpa Perangkat ESP32)
                </h3>
                <p className="text-xs text-slate-600 mt-1">
                  Mengirim aliran data sensor tiruan tiap 1 detik (lendutan & getaran) dan tiap 5 detik (FFT) ke pipeline server utama untuk kebutuhan demo dan uji skenario offline/bahaya.
                </p>
              </div>
              <button
                type="button"
                disabled={busyAction !== null}
                onClick={handleToggleDemoEnabled}
                className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors whitespace-nowrap ${
                  snapshot.demoGenerator.enabled
                    ? 'bg-emerald-50 text-emerald-800 border-emerald-200 hover:bg-emerald-100'
                    : 'bg-slate-100 text-slate-700 border-slate-300 hover:bg-slate-200'
                }`}
              >
                <Cpu className="w-3.5 h-3.5" />
                {snapshot.demoGenerator.enabled ? 'Generator Aktif (Hentikan)' : 'Generator Mati (Nyalakan)'}
              </button>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 pt-2 border-t border-slate-100">
              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  Uji Sensor Terputus (Offline Parsial / Total &gt; 5 Detik)
                </div>
                <div className="flex flex-wrap gap-2">
                  {DEVICE_IDS.map((id) => {
                    const isForcedOff = snapshot.demoGenerator.forcedOfflineNodes.includes(id);
                    return (
                      <button
                        key={id}
                        type="button"
                        disabled={busyAction !== null}
                        onClick={() => handleToggleForcedOffline(id)}
                        className={`inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-mono font-medium rounded-lg border transition-colors ${
                          isForcedOff
                            ? 'bg-slate-900 text-white border-slate-900'
                            : 'bg-white text-slate-700 border-slate-300 hover:bg-slate-50'
                        }`}
                      >
                        <WifiOff className="w-3.5 h-3.5" />
                        {isForcedOff ? `Pulihkan ${id}` : `Putuskan ${id}`}
                      </button>
                    );
                  })}
                </div>
              </div>

              <div className="space-y-2">
                <div className="text-xs font-semibold text-slate-700">
                  Uji Skenario Masalah Serius Nyata (Auto-Cancel Simulasi)
                </div>
                <button
                  type="button"
                  disabled={busyAction !== null || !snapshot.demoGenerator.enabled}
                  onClick={handleToggleHazardBurst}
                  className={`inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold rounded-lg border transition-colors ${
                    snapshot.demoGenerator.hazardBurstActive
                      ? 'bg-red-600 text-white border-red-700 hover:bg-red-700'
                      : 'bg-white text-red-700 border-red-200 hover:bg-red-50'
                  }`}
                >
                  <AlertTriangle className="w-3.5 h-3.5" />
                  {snapshot.demoGenerator.hazardBurstActive
                    ? 'Hentikan Lonjakan Nyata (Kembalikan Normal)'
                    : 'Picu Lonjakan Sensor Nyata (> 55 mm / BAHAYA)'}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* TAB 3: LOGS, AUDIT TRAIL & FIRESTORE SYNC */}
      {activeTab === 'logs' && (
        <div className="space-y-6">
          {/* Firebase Firestore Cloud Sync Control */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-4">
            <div>
              <div className="flex items-center gap-2 text-sm font-semibold text-slate-900">
                {fbUser ? (
                  <Cloud className="w-4 h-4 text-emerald-600" />
                ) : (
                  <CloudOff className="w-4 h-4 text-slate-500" />
                )}
                <span>Sinkronisasi Cloud Firebase Firestore</span>
              </div>
              <p className="text-xs text-slate-600 mt-1">
                {fbSyncStatus ||
                  (fbUser
                    ? `Terhubung sebagai admin terverifikasi (${fbUser.email}). Klik tombol di kanan untuk menyinkronkan status, ambang, dan log terbaru ke Firestore.`
                    : 'Masuk dengan akun Google admin terverifikasi untuk menyimpan snapshot, ambang batas, dan log audit ke Firebase Firestore.')}
              </p>
            </div>
            <div className="flex items-center gap-2 shrink-0">
              <button
                type="button"
                onClick={handleFirestoreSync}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 whitespace-nowrap"
              >
                <Cloud className="w-3.5 h-3.5" />
                {fbUser ? 'Sinkronkan Sekarang' : 'Hubungkan & Sinkron Firestore'}
              </button>
              {fbUser && (
                <button
                  type="button"
                  onClick={() => signOutFirestoreAdmin().then(() => setFbSyncStatus(null))}
                  className="px-3 py-2 text-xs font-medium text-slate-700 border border-slate-300 rounded-lg hover:bg-slate-50 whitespace-nowrap"
                >
                  Putuskan
                </button>
              )}
            </div>
          </div>

          <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
            {/* Operator Action Audit Log */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200 flex items-center justify-between">
                <div>
                  <h3 className="text-sm font-semibold text-slate-900">Log Tindakan Operator</h3>
                  <p className="text-xs text-slate-500">Mencatat inisial operator, waktu, dan alasan</p>
                </div>
                <button
                  type="button"
                  onClick={loadLogs}
                  aria-label="Muat ulang log"
                  className="p-1.5 text-slate-500 hover:text-slate-900 rounded-lg hover:bg-slate-100"
                >
                  <RefreshCw className={`w-4 h-4 ${logsLoading ? 'animate-spin' : ''}`} />
                </button>
              </div>
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {operatorLogs.length === 0 ? (
                  <div className="p-5 text-xs text-slate-500">Belum ada tindakan operator tercatat.</div>
                ) : (
                  operatorLogs.map((log) => (
                    <div key={log.id} className="px-5 py-3 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold text-slate-900">
                          {ACTION_LABELS[log.action]} ·{' '}
                          <span className="font-mono text-sky-700">{log.operatorInitials}</span>
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {formatIndonesianTime(log.timestamp)}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{log.detail}</p>
                    </div>
                  ))
                )}
              </div>
            </div>

            {/* Incident Log */}
            <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
              <div className="px-5 py-4 border-b border-slate-200">
                <h3 className="text-sm font-semibold text-slate-900">Log Kejadian & Peringatan</h3>
                <p className="text-xs text-slate-500">Transisi WASPADA, BAHAYA, dan sensor offline</p>
              </div>
              <div className="divide-y divide-slate-100 max-h-80 overflow-y-auto">
                {incidents.length === 0 ? (
                  <div className="p-5 text-xs text-slate-500">
                    Belum ada kejadian peringatan atau sensor offline tercatat.
                  </div>
                ) : (
                  incidents.map((inc) => (
                    <div key={inc.id} className="px-5 py-3 text-xs space-y-1">
                      <div className="flex flex-wrap items-center justify-between gap-2">
                        <span
                          className={`font-semibold ${
                            inc.severity === 'BAHAYA'
                              ? 'text-red-700'
                              : inc.severity === 'WASPADA'
                                ? 'text-amber-700'
                                : 'text-slate-700'
                          }`}
                        >
                          {inc.severity} · {inc.deviceId} ·{' '}
                          {inc.source === 'simulation' ? 'Simulasi' : 'Sensor Asli'}
                        </span>
                        <span className="font-mono text-slate-500 tabular-nums">
                          {formatIndonesianTime(inc.timestamp)}
                        </span>
                      </div>
                      <p className="text-slate-600 leading-relaxed">{inc.message}</p>
                    </div>
                  ))
                )}
              </div>
            </div>
          </div>

          {/* Sensor History Table (Separated Sensor vs Simulation) */}
          <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
            <div className="px-5 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
              <div>
                <h3 className="text-sm font-semibold text-slate-900">Riwayat Pembacaan Sensor</h3>
                <p className="text-xs text-slate-500">
                  Data simulasi ditandai terpisah dari data sensor asli ESP32
                </p>
              </div>
              <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg">
                {(
                  [
                    { id: 'all', label: 'Semua' },
                    { id: 'sensor', label: 'Sensor Asli' },
                    { id: 'simulation', label: 'Simulasi' },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setHistoryFilter(f.id)}
                    className={`px-3 py-1 text-xs font-medium rounded-md transition-colors ${
                      historyFilter === f.id
                        ? 'bg-white text-slate-900 shadow-xs'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-x-auto max-h-80">
              <table className="w-full text-left border-collapse text-xs">
                <thead className="sticky top-0 bg-slate-50 border-b border-slate-200 text-slate-600 font-semibold">
                  <tr>
                    <th className="py-2.5 px-4">Waktu</th>
                    <th className="py-2.5 px-4">Node</th>
                    <th className="py-2.5 px-4">Sumber</th>
                    <th className="py-2.5 px-4 text-right">Lendutan</th>
                    <th className="py-2.5 px-4 text-right">Getaran</th>
                    <th className="py-2.5 px-4 text-right">Frek. Alami</th>
                    <th className="py-2.5 px-4">Evaluasi</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100">
                  {filteredHistory.slice(0, 60).map((row) => (
                    <tr key={row.id} className="hover:bg-slate-50">
                      <td className="py-2 px-4 font-mono tabular-nums text-slate-600 whitespace-nowrap">
                        {formatIndonesianTime(row.timestamp)}
                      </td>
                      <td className="py-2 px-4 font-mono font-medium text-slate-900 whitespace-nowrap">
                        {row.deviceId}
                      </td>
                      <td className="py-2 px-4 whitespace-nowrap">
                        <span
                          className={
                            row.source === 'simulation'
                              ? 'font-semibold text-amber-800'
                              : 'text-slate-600'
                          }
                        >
                          {row.source === 'simulation' ? 'Simulasi' : 'Sensor Asli'}
                        </span>
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900">
                        {row.deflectionMm.toFixed(1)} mm
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900">
                        {row.vibrationG.toFixed(3)} g
                      </td>
                      <td className="py-2 px-4 text-right font-mono tabular-nums text-slate-900">
                        {row.naturalFreqHz.toFixed(2)} Hz
                      </td>
                      <td className="py-2 px-4">
                        <NodeStatusIndicator status={row.evaluatedStatus} />
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* TAB 4: THRESHOLD SETTINGS & ESP32 INTEGRATION GUIDE */}
      {activeTab === 'settings' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
          <form
            onSubmit={handleSaveThresholds}
            className="bg-white border border-slate-200 rounded-xl p-5 space-y-4"
          >
            <div>
              <h3 className="text-base font-semibold text-slate-900">
                Pengaturan Ambang Status (Live)
              </h3>
              <p className="text-xs text-slate-500 mt-0.5">
                Terakhir diubah oleh <span className="font-mono font-semibold">{snapshot.thresholds.updatedBy}</span> ·{' '}
                {formatIndonesianTime(snapshot.thresholds.updatedAt)}
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div>
                <label htmlFor="th-def-warn" className="block text-xs font-medium text-slate-700 mb-1">
                  Lendutan WASPADA (mm)
                </label>
                <input
                  id="th-def-warn"
                  type="number"
                  step="0.5"
                  value={formDefWarn}
                  onChange={(e) => setFormDefWarn(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="th-def-danger" className="block text-xs font-medium text-slate-700 mb-1">
                  Lendutan BAHAYA (mm)
                </label>
                <input
                  id="th-def-danger"
                  type="number"
                  step="0.5"
                  value={formDefDanger}
                  onChange={(e) => setFormDefDanger(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="th-vib-warn" className="block text-xs font-medium text-slate-700 mb-1">
                  Getaran WASPADA (g)
                </label>
                <input
                  id="th-vib-warn"
                  type="number"
                  step="0.01"
                  value={formVibWarn}
                  onChange={(e) => setFormVibWarn(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="th-vib-danger" className="block text-xs font-medium text-slate-700 mb-1">
                  Getaran BAHAYA (g)
                </label>
                <input
                  id="th-vib-danger"
                  type="number"
                  step="0.01"
                  value={formVibDanger}
                  onChange={(e) => setFormVibDanger(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div className="col-span-2">
                <label htmlFor="th-base-freq" className="block text-xs font-medium text-slate-700 mb-1">
                  Baseline Frekuensi Alami (Hz)
                </label>
                <input
                  id="th-base-freq"
                  type="number"
                  step="0.05"
                  value={formBaseFreq}
                  onChange={(e) => setFormBaseFreq(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="th-freq-warn" className="block text-xs font-medium text-slate-700 mb-1">
                  Penurunan Frek. WASPADA (%)
                </label>
                <input
                  id="th-freq-warn"
                  type="number"
                  step="0.5"
                  value={formFreqWarn}
                  onChange={(e) => setFormFreqWarn(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
              <div>
                <label htmlFor="th-freq-danger" className="block text-xs font-medium text-slate-700 mb-1">
                  Penurunan Frek. BAHAYA (%)
                </label>
                <input
                  id="th-freq-danger"
                  type="number"
                  step="0.5"
                  value={formFreqDanger}
                  onChange={(e) => setFormFreqDanger(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono border border-slate-300 rounded-lg"
                />
              </div>
            </div>

            <div className="flex items-center justify-end gap-2 pt-2">
              <button
                type="submit"
                disabled={busyAction === 'thresholds'}
                className="inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50"
              >
                <Save className="w-4 h-4" />
                {busyAction === 'thresholds' ? 'Menyimpan...' : 'Simpan Ambang Status'}
              </button>
            </div>
          </form>

          {/* ESP32 HTTP POST Integration Spec */}
          <div className="bg-white border border-slate-200 rounded-xl p-5 space-y-3">
            <h3 className="text-base font-semibold text-slate-900">
              Integrasi Node ESP32 (HTTP POST JSON)
            </h3>
            <p className="text-xs text-slate-600 leading-relaxed">
              Setiap node (<code className="font-mono">ESP32-01</code>, <code className="font-mono">ESP32-02</code>, <code className="font-mono">ESP32-03</code>) mengirim data ke endpoint berikut dengan header autentikasi <code className="font-mono">x-api-key</code>. Permintaan tanpa API key valid akan ditolak (<code className="font-mono">401</code>).
            </p>
            <div className="text-xs font-mono bg-slate-900 text-slate-100 rounded-lg p-3.5 overflow-x-auto space-y-2">
              <div className="text-sky-300">POST {apiUrl(espGuide?.endpoint || '/api/sensor/ingest')}</div>
              <div>Header: x-api-key: {espGuide?.activeApiKey || '(Memuat...)'}</div>
              <pre className="text-[11px] text-slate-300 leading-relaxed">{`{
  "device_id": "ESP32-02",
  "timestamp": "2026-11-29T10:00:00Z",
  "deflection_mm": 12.4,
  "vibration_g": 0.07,
  "natural_freq_hz": 3.45,
  "fft": [
    {"freq": 3.45, "amp": 0.052},
    {"freq": 10.1, "amp": 0.011}
  ]
}`}</pre>
            </div>
            <p className="text-[11px] text-slate-500">
              Sumber API key server saat ini:{' '}
              <span className="font-mono">
                {espGuide?.keySource === 'env'
                  ? 'Variabel lingkungan SENSOR_API_KEY'
                  : 'Kunci sementara runtime (atur SENSOR_API_KEY di Secrets untuk produksi)'}
              </span>
            </p>
          </div>
        </div>
      )}
    </section>
  );
}
