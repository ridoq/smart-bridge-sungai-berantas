import React, { Suspense, lazy, useState } from 'react';
import {
  AlertTriangle,
  Download,
  FlaskConical,
  KeyRound,
  LogOut,
  OctagonAlert,
  WifiOff,
} from 'lucide-react';
import { DEVICE_IDS } from './domain/bridgeEngine';
import {
  activateEmergencyApi,
  apiUrl,
  logoutOperator,
  revokeEmergencyApi,
  setOperatorToken,
  useBridgeRealtime,
} from './services/api';
import { Bridge3DViewer } from './components/Bridge3DViewer';
import type { OperatorTab } from './components/OperatorWorkspace';
import {
  BRIDGE_STATUS_META,
  NodeStatusIndicator,
  formatIndonesianTime,
} from './components/StatusVisuals';
import { PublicSummaryChart } from './components/TelemetryCharts';

// Code-split operator modules & Firebase SDK so initial public view stays fast and lightweight
const OperatorWorkspace = lazy(() =>
  import('./components/OperatorWorkspace').then((m) => ({ default: m.OperatorWorkspace }))
);
const OperatorAuthModal = lazy(() =>
  import('./components/OperatorAuthModal').then((m) => ({ default: m.OperatorAuthModal }))
);
const EmergencyModal = lazy(() =>
  import('./components/EmergencyModal').then((m) => ({ default: m.EmergencyModal }))
);

export default function App() {
  const { snapshot, connected, backendMode, error, setSnapshot } = useBridgeRealtime();

  const [viewMode, setViewMode] = useState<'public' | 'operator'>('public');
  const [operatorTab, setOperatorTab] = useState<OperatorTab>('monitor');
  const [operatorInitials, setOperatorInitials] = useState<string | null>(null);

  const [authModalOpen, setAuthModalOpen] = useState(false);
  const [emergencyModalMode, setEmergencyModalMode] = useState<'activate' | 'revoke' | null>(null);

  const handleLogout = async () => {
    await logoutOperator().catch(() => {});
    setOperatorToken(null);
    setOperatorInitials(null);
    setViewMode('public');
  };

  const handleSessionExpired = () => {
    setOperatorToken(null);
    setOperatorInitials(null);
    setViewMode('public');
    setAuthModalOpen(true);
  };

  const handleConfirmEmergencyActivate = async (reason: string) => {
    const res = await activateEmergencyApi(reason);
    setSnapshot(res.data);
  };

  const handleConfirmEmergencyRevoke = async (note: string) => {
    const res = await revokeEmergencyApi(note);
    setSnapshot(res.data);
  };

  const statusMeta = snapshot ? BRIDGE_STATUS_META[snapshot.status] : null;
  const StatusIcon = statusMeta?.icon;

  const hasPartialOffline =
    snapshot &&
    snapshot.partialOfflineNodes.length > 0 &&
    snapshot.partialOfflineNodes.length < DEVICE_IDS.length;

  return (
    <div className="min-h-screen flex flex-col bg-slate-50 text-slate-900">
      {/* Strict 3-Zone Top Bar Contract */}
      <header className="sticky top-0 z-30 bg-white border-b border-slate-200">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <a
            href="#ringkasan"
            onClick={(e) => {
              e.preventDefault();
              setViewMode('public');
            }}
            className="text-base sm:text-lg font-bold tracking-tight text-slate-900 whitespace-nowrap shrink-0"
          >
            Smart Bridge Monitoring
          </a>

          {/* Zone 2: Concise single-line nav links */}
          <nav
            aria-label="Navigasi utama"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            <button
              type="button"
              onClick={() => setViewMode('public')}
              className={`hover:text-slate-900 transition-colors whitespace-nowrap shrink-0 pb-0.5 ${
                viewMode === 'public' ? 'text-slate-900 border-b-2 border-slate-900' : ''
              }`}
            >
              Halaman Publik
            </button>
            <a
              href="#model-3d"
              onClick={() => setViewMode('public')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Model 3D
            </a>
            <a
              href="#grafik"
              onClick={() => setViewMode('public')}
              className="hover:text-slate-900 transition-colors whitespace-nowrap shrink-0"
            >
              Grafik
            </a>
          </nav>

          {/* Zone 3: Single primary action */}
          <div className="flex items-center shrink-0">
            {operatorInitials ? (
              <button
                type="button"
                onClick={handleLogout}
                className="inline-flex items-center gap-2 px-3.5 py-2 text-xs font-semibold text-slate-900 bg-slate-100 border border-slate-300 rounded-lg hover:bg-slate-200 transition-colors whitespace-nowrap shrink-0"
              >
                <LogOut className="w-3.5 h-3.5" />
                Keluar ({operatorInitials})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => setAuthModalOpen(true)}
                className="inline-flex items-center gap-2 px-4 py-2 text-xs font-semibold text-white bg-slate-900 rounded-lg hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
              >
                <KeyRound className="w-3.5 h-3.5" />
                Masuk Operator
              </button>
            )}
          </div>
        </div>
      </header>

      {/* Emergency Closed Banner — Visible immediately to both Public and Operator */}
      {snapshot?.emergency.active && (
        <div
          role="alert"
          data-testid="emergency-banner"
          className="bg-red-700 text-white border-b border-red-800"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-3.5 flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2">
            <div className="flex items-start sm:items-center gap-3">
              <OctagonAlert className="w-6 h-6 shrink-0 mt-0.5 sm:mt-0" />
              <div>
                <div className="text-sm sm:text-base font-bold tracking-tight">
                  JEMBATAN DITUTUP — Status Darurat Aktif
                </div>
                <div className="text-xs sm:text-sm text-red-100 mt-0.5">
                  Alasan: {snapshot.emergency.reason} · Ditetapkan oleh operator{' '}
                  <span className="font-mono font-semibold">{snapshot.emergency.activatedBy}</span>{' '}
                  ({formatIndonesianTime(snapshot.emergency.activatedAt)})
                </div>
              </div>
            </div>
            {operatorInitials && (
              <button
                type="button"
                onClick={() => setEmergencyModalMode('revoke')}
                className="self-start sm:self-center px-3 py-1.5 text-xs font-semibold bg-white text-red-800 rounded-md hover:bg-red-50 whitespace-nowrap"
              >
                Cabut Darurat
              </button>
            )}
          </div>
        </div>
      )}

      {/* Simulation Active Banner — Visible to both Public and Operator */}
      {snapshot?.simulation.active && (
        <div
          role="status"
          data-testid="simulation-banner"
          className="bg-amber-100 text-amber-950 border-b border-amber-300"
        >
          <div className="max-w-7xl mx-auto px-4 sm:px-6 py-2.5 flex flex-wrap items-center justify-between gap-2 text-xs sm:text-sm">
            <div className="flex items-center gap-2 font-semibold">
              <FlaskConical className="w-4 h-4 shrink-0 text-amber-800" />
              <span>
                MODE SIMULASI AKTIF — Skenario &ldquo;{snapshot.simulation.label}&rdquo;
              </span>
            </div>
            <div className="text-xs text-amber-900">
              Data tampilan sedang disimulasikan oleh operator{' '}
              <span className="font-mono font-semibold">{snapshot.simulation.startedBy}</span> ·
              Berhenti otomatis dalam{' '}
              <span className="font-mono font-semibold tabular-nums">
                {snapshot.simulation.remainingSeconds} detik
              </span>{' '}
              (alarm fisik tidak aktif)
            </div>
          </div>
        </div>
      )}

      {/* Main Content */}
      <main id="ringkasan" className="flex-1 max-w-7xl w-full mx-auto px-4 sm:px-6 py-6 sm:py-8 space-y-6">
        {/* Contextual Return Bar when authenticated operator previews public view */}
        {operatorInitials && viewMode === 'public' && (
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-700">
            <span>
              Sedang melihat pratinjau publik sebagai operator{' '}
              <strong className="font-mono text-slate-900">{operatorInitials}</strong>.
            </span>
            <button
              type="button"
              onClick={() => setViewMode('operator')}
              className="font-semibold text-slate-900 underline underline-offset-2 hover:text-sky-700"
            >
              Kembali ke Kendali Operator
            </button>
          </div>
        )}

        {backendMode === 'static' && (
          <div
            role="status"
            className="rounded-lg border border-slate-200 bg-white px-4 py-2.5 text-xs text-slate-600"
          >
            <strong className="font-semibold text-slate-900">Mode Pratinjau Statis:</strong>{' '}
            Menampilkan data simulasi lokal. Deploy bersama folder{' '}
            <code className="font-mono text-slate-800">netlify/functions</code> agar login operator dan endpoint sensor ESP32 aktif secara serverless.
          </div>
        )}

        {error && !snapshot && (
          <div role="alert" className="bg-red-50 border border-red-200 text-red-800 rounded-xl p-5 text-sm">
            {error}
          </div>
        )}

        {!snapshot ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center text-sm text-slate-500">
            Memuat data pemantauan Jembatan Sungai Brantas...
          </div>
        ) : (
          <>
            {/* Partial Sensor Offline Notice (1–2 nodes offline > 5s: keeps active status + warns operator/public) */}
            {hasPartialOffline && (
              <div
                role="alert"
                data-testid="partial-offline-warning"
                className="flex items-start gap-3 rounded-xl border border-amber-200 bg-amber-50 px-4 py-3 text-xs sm:text-sm text-amber-950"
              >
                <WifiOff className="w-4 h-4 shrink-0 mt-0.5 text-amber-700" />
                <div>
                  <span className="font-semibold">
                    Peringatan Sensor Terputus ({snapshot.partialOfflineNodes.join(', ')}):
                  </span>{' '}
                  Node tersebut tidak mengirim data lebih dari 5 detik. Status keamanan tetap dihitung dari{' '}
                  {DEVICE_IDS.length - snapshot.partialOfflineNodes.length} node aktif sambil menunggu pemeriksaan teknisi.
                </div>
              </div>
            )}

            {/* Operator Mode Workspace (Lazy-loaded on authentication) */}
            {viewMode === 'operator' && operatorInitials ? (
              <div className="space-y-6">
                <Suspense
                  fallback={
                    <div className="bg-white border border-slate-200 rounded-xl p-8 text-center text-sm text-slate-500">
                      Memuat kendali teknis operator...
                    </div>
                  }
                >
                  <OperatorWorkspace
                    snapshot={snapshot}
                    operatorInitials={operatorInitials}
                    activeTab={operatorTab}
                    onTabChange={setOperatorTab}
                    onSnapshotUpdate={setSnapshot}
                    onOpenEmergencyModal={setEmergencyModalMode}
                    onSessionExpired={handleSessionExpired}
                  />
                </Suspense>

                {/* 3D Model Always Accessible on Monitor & Simulation Tabs */}
                {(operatorTab === 'monitor' || operatorTab === 'simulation') && (
                  <div className="space-y-2">
                    <h3 className="text-base font-semibold text-slate-900">
                      Visualisasi 3D Struktur — Jembatan Sungai Brantas
                    </h3>
                    <Bridge3DViewer snapshot={snapshot} heightClass="h-[420px]" />
                  </div>
                )}
              </div>
            ) : (
              /* Public Dashboard View */
              <div className="space-y-6">
                {/* Bridge Title + Quiet Unboxed Metadata */}
                <div className="flex flex-col sm:flex-row sm:items-end sm:justify-between gap-2">
                  <div>
                    <h1 className="text-2xl sm:text-3xl font-bold tracking-tight text-slate-900 [text-wrap:balance]">
                      {snapshot.bridgeInfo.name}
                    </h1>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-1 text-xs sm:text-sm text-slate-600">
                      <span>{snapshot.bridgeInfo.segment}</span>
                      <span aria-hidden="true">·</span>
                      <span>{snapshot.bridgeInfo.location}</span>
                      <span aria-hidden="true">·</span>
                      <span>3 Node ESP32 (10 m / 20 m / 30 m)</span>
                    </div>
                  </div>
                  <div className="text-xs text-slate-500 font-mono tabular-nums">
                    Pembaruan terakhir: {formatIndonesianTime(snapshot.lastUpdatedIso)}{' '}
                    {backendMode === 'serverless'
                      ? '· Serverless Realtime'
                      : connected
                        ? '· Realtime'
                        : backendMode === 'static'
                          ? '· Pratinjau Lokal'
                          : '· Menghubungkan ulang...'}
                  </div>
                </div>

                {/* Primary Focal Anchor: Large Accessible Bridge Status Hero */}
                {statusMeta && StatusIcon && (
                  <section
                    aria-label="Status keamanan jembatan"
                    data-testid="public-status-hero"
                    className={`rounded-xl border p-6 sm:p-7 ${statusMeta.bgClass} ${statusMeta.borderClass}`}
                  >
                    <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-center">
                      <div className="lg:col-span-7 space-y-2">
                        <div className="text-xs font-medium text-slate-600">
                          Status Keamanan Jembatan Saat Ini
                        </div>
                        <div className={`flex items-center gap-3 ${statusMeta.textClass}`}>
                          <StatusIcon className="w-9 h-9 sm:w-10 sm:h-10 shrink-0" />
                          <span className="text-3xl sm:text-4xl font-bold tracking-tight">
                            {statusMeta.label}
                          </span>
                        </div>
                        <p className="text-sm sm:text-base font-medium text-slate-900">
                          {statusMeta.shortDesc}
                        </p>
                        <p className="text-sm text-slate-700 leading-relaxed max-w-2xl">
                          {statusMeta.publicGuidance}
                        </p>
                      </div>

                      {/* Key Summary Metrics Strip (Single surface, clean hairline dividers) */}
                      <div className="lg:col-span-5 grid grid-cols-3 gap-3 bg-white border border-slate-200 rounded-xl p-4">
                        <div>
                          <div className="text-[11px] text-slate-500">Lendutan Maks</div>
                          <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900">
                            {snapshot.status === 'SENSOR OFFLINE'
                              ? '—'
                              : `${snapshot.summary.maxDeflectionMm.toFixed(1)}`}
                            <span className="text-xs font-normal text-slate-500 ml-0.5">mm</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Aman &lt; {snapshot.thresholds.deflectionWarnMm} mm
                          </div>
                        </div>

                        <div className="border-l border-slate-100 pl-3">
                          <div className="text-[11px] text-slate-500">Getaran Vertikal</div>
                          <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900">
                            {snapshot.status === 'SENSOR OFFLINE'
                              ? '—'
                              : `${snapshot.summary.maxVibrationG.toFixed(2)}`}
                            <span className="text-xs font-normal text-slate-500 ml-0.5">g</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Aman &lt; {snapshot.thresholds.vibrationWarnG} g
                          </div>
                        </div>

                        <div className="border-l border-slate-100 pl-3">
                          <div className="text-[11px] text-slate-500">Frekuensi Alami</div>
                          <div className="mt-1 text-lg sm:text-xl font-bold font-mono tabular-nums text-slate-900">
                            {snapshot.status === 'SENSOR OFFLINE'
                              ? '—'
                              : `${snapshot.summary.minNaturalFreqHz.toFixed(2)}`}
                            <span className="text-xs font-normal text-slate-500 ml-0.5">Hz</span>
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            Baseline {snapshot.thresholds.baselineFreqHz.toFixed(2)} Hz
                          </div>
                        </div>
                      </div>
                    </div>
                  </section>
                )}

                {/* 3D Model Section */}
                <section id="model-3d" aria-label="Model 3D Jembatan Sungai Brantas" className="space-y-3">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <div>
                      <h2 className="text-lg font-semibold text-slate-900">
                        Visualisasi 3D Jembatan Sungai Brantas
                      </h2>
                      <p className="text-xs text-slate-500">
                        Klik salah satu titik sensor (ESP32-01, ESP32-02, ESP32-03) untuk melihat nilai lendutan, getaran, dan frekuensi alami.
                      </p>
                    </div>
                    <div className="text-xs text-slate-600">
                      Dek & Gelagar: PCI Girder 40 m · 2 Pilar Sungai · 2 Abutment
                    </div>
                  </div>

                  <Bridge3DViewer snapshot={snapshot} heightClass="h-[440px] sm:h-[480px]" />
                </section>

                {/* Compact Public Chart + Concise 3-Node Overview */}
                <section id="grafik" className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  <div className="lg:col-span-7">
                    <PublicSummaryChart snapshot={snapshot} />
                  </div>

                  <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl overflow-hidden">
                    <div className="px-5 py-4 border-b border-slate-200">
                      <h3 className="text-base font-semibold text-slate-900">
                        Ringkasan 3 Titik Sensor
                      </h3>
                      <p className="text-xs text-slate-500 mt-0.5">
                        Posisi 1/4, 1/2, dan 3/4 bentang 40 m
                      </p>
                    </div>
                    <div className="divide-y divide-slate-100">
                      {DEVICE_IDS.map((id) => {
                        const node = snapshot.nodes[id];
                        return (
                          <div key={id} className="px-5 py-3.5 flex items-center justify-between gap-3">
                            <div>
                              <div className="text-sm font-mono font-semibold text-slate-900">
                                {node.deviceId}
                              </div>
                              <div className="text-xs text-slate-500">{node.positionLabel}</div>
                            </div>
                            <div className="text-right">
                              <NodeStatusIndicator status={node.nodeStatus} />
                              <div className="text-xs font-mono tabular-nums text-slate-600 mt-0.5">
                                {node.online || snapshot.simulation.active
                                  ? `${node.deflectionMm.toFixed(1)} mm · ${node.vibrationG.toFixed(3)} g · ${node.naturalFreqHz.toFixed(2)} Hz`
                                  : 'Tidak ada data > 5 detik'}
                              </div>
                            </div>
                          </div>
                        );
                      })}
                    </div>
                    {snapshot.status === 'WASPADA' || snapshot.status === 'BAHAYA' ? (
                      <div className="px-5 py-3 bg-amber-50 border-t border-amber-200 text-xs text-amber-900 flex items-center gap-2">
                        <AlertTriangle className="w-4 h-4 shrink-0" />
                        <span>Operator Dinas PUPR dapat masuk untuk meninjau spektrum FFT & mengaktifkan Emergency.</span>
                      </div>
                    ) : null}
                  </div>
                </section>
              </div>
            )}
          </>
        )}
      </main>

      {/* Quiet Clean Footer with PRD Export Links */}
      <footer className="border-t border-slate-200 bg-white mt-8">
        <div className="max-w-7xl mx-auto px-4 sm:px-6 py-4 flex flex-col sm:flex-row items-center justify-between gap-3 text-xs text-slate-500">
          <div>
            Smart Bridge Monitoring · Jembatan Sungai Brantas (Segmen PCI Girder 40 m) · Informasi publik bersifat informatif.
          </div>
          <div className="flex items-center gap-4">
            <a
              href={apiUrl('/api/prd/download?format=md')}
              className="inline-flex items-center gap-1.5 text-slate-700 hover:text-slate-900 font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh PRD (.md)
            </a>
            <a
              href={apiUrl('/api/prd/download?format=txt')}
              className="inline-flex items-center gap-1.5 text-slate-700 hover:text-slate-900 font-medium"
            >
              <Download className="w-3.5 h-3.5" />
              Unduh PRD (.txt)
            </a>
          </div>
        </div>
      </footer>

      {/* Modals (Lazy-loaded only when opened) */}
      {authModalOpen && (
        <Suspense fallback={null}>
          <OperatorAuthModal
            open={authModalOpen}
            onClose={() => setAuthModalOpen(false)}
            onAuthenticated={({ initials }) => {
              setOperatorInitials(initials);
              setViewMode('operator');
            }}
          />
        </Suspense>
      )}

      {emergencyModalMode && (
        <Suspense fallback={null}>
          <EmergencyModal
            mode={emergencyModalMode}
            operatorInitials={operatorInitials || 'OP'}
            onClose={() => setEmergencyModalMode(null)}
            onConfirmActivate={handleConfirmEmergencyActivate}
            onConfirmRevoke={handleConfirmEmergencyRevoke}
          />
        </Suspense>
      )}
    </div>
  );
}
