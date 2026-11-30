import React, { useMemo } from 'react';
import {
  Area,
  AreaChart,
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Line,
  LineChart,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import type { BridgeSnapshot } from '../domain/types';

const TOOLTIP_STYLE: React.CSSProperties = {
  backgroundColor: '#FFFFFF',
  border: '1px solid #CBD5E1',
  borderRadius: '8px',
  fontSize: '12px',
};

const TICK_STYLE = { fontSize: 11, fill: '#64748B' };
const PUBLIC_MARGIN = { top: 8, right: 12, left: -10, bottom: 0 };
const OP_MARGIN = { top: 8, right: 12, left: -12, bottom: 0 };
const FFT_MARGIN = { top: 10, right: 16, left: -8, bottom: 4 };

export const PublicSummaryChart = React.memo(function PublicSummaryChart({
  snapshot,
}: {
  snapshot: BridgeSnapshot;
}) {
  const data = useMemo(() => snapshot.chartSeries.slice(-24), [snapshot.chartSeries]);
  const defDanger = snapshot.thresholds.deflectionDangerMm;
  const vibDanger = snapshot.thresholds.vibrationDangerG;

  return (
    <div className="bg-white border border-slate-200 rounded-xl p-5">
      <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
        <div>
          <h3 className="text-base font-semibold text-slate-900">
            Grafik Ringkas Lendutan & Getaran
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Pembaruan otomatis tiap 1 detik · Garis batas waspada {snapshot.thresholds.deflectionWarnMm} mm dan bahaya {defDanger} mm
          </p>
        </div>
        <div className="text-xs font-mono text-slate-600 tabular-nums">
          Maks: {snapshot.summary.maxDeflectionMm.toFixed(1)} mm · {snapshot.summary.maxVibrationG.toFixed(3)} g
        </div>
      </div>

      <div className="h-60 w-full">
        <ResponsiveContainer width="100%" height="100%">
          <AreaChart data={data} margin={PUBLIC_MARGIN}>
            <defs>
              <linearGradient id="deflectionFill" x1="0" y1="0" x2="0" y2="1">
                <stop offset="5%" stopColor="#0284C7" stopOpacity={0.22} />
                <stop offset="95%" stopColor="#0284C7" stopOpacity={0.02} />
              </linearGradient>
            </defs>
            <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
            <XAxis dataKey="timeLabel" tick={TICK_STYLE} interval="preserveStartEnd" />
            <YAxis
              yAxisId="left"
              tick={TICK_STYLE}
              domain={[0, (max: number) => Math.max(defDanger + 12, Math.ceil(max + 8))]}
              unit=" mm"
            />
            <YAxis
              yAxisId="right"
              orientation="right"
              tick={TICK_STYLE}
              domain={[0, (max: number) => Math.max(vibDanger + 0.1, Number((max + 0.08).toFixed(2)))]}
              unit=" g"
            />
            <Tooltip contentStyle={TOOLTIP_STYLE} />
            <ReferenceLine
              yAxisId="left"
              y={snapshot.thresholds.deflectionWarnMm}
              stroke="#D97706"
              strokeDasharray="4 4"
            />
            <ReferenceLine yAxisId="left" y={defDanger} stroke="#DC2626" strokeDasharray="4 4" />
            <Area
              yAxisId="left"
              type="monotone"
              dataKey="deflectionMm"
              name="Lendutan Maks (mm)"
              stroke="#0284C7"
              strokeWidth={2}
              fill="url(#deflectionFill)"
              isAnimationActive={false}
            />
            <Line
              yAxisId="right"
              type="monotone"
              dataKey="vibrationG"
              name="Getaran Vertikal (g)"
              stroke="#0F172A"
              strokeWidth={1.75}
              dot={false}
              isAnimationActive={false}
            />
          </AreaChart>
        </ResponsiveContainer>
      </div>
    </div>
  );
});

export const OperatorRealtimeCharts = React.memo(function OperatorRealtimeCharts({
  snapshot,
}: {
  snapshot: BridgeSnapshot;
}) {
  const data = snapshot.chartSeries;
  const defDanger = snapshot.thresholds.deflectionDangerMm;
  const vibDanger = snapshot.thresholds.vibrationDangerG;

  return (
    <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
      {/* Per-Node Deflection Comparison */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="mb-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Lendutan Realtime per Node (mm)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            ESP32-01 (1/4) · ESP32-02 (1/2) · ESP32-03 (3/4 bentang)
          </p>
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={OP_MARGIN}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="timeLabel" tick={TICK_STYLE} />
              <YAxis
                tick={TICK_STYLE}
                domain={[0, (max: number) => Math.max(defDanger + 12, Math.ceil(max + 6))]}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <ReferenceLine y={snapshot.thresholds.deflectionWarnMm} stroke="#D97706" strokeDasharray="4 4" />
              <ReferenceLine y={defDanger} stroke="#DC2626" strokeDasharray="4 4" />
              <Line
                type="monotone"
                dataKey="esp1DeflectionMm"
                name="ESP32-01 (1/4)"
                stroke="#64748B"
                strokeWidth={1.75}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="esp2DeflectionMm"
                name="ESP32-02 (1/2)"
                stroke="#0284C7"
                strokeWidth={2.2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                type="monotone"
                dataKey="esp3DeflectionMm"
                name="ESP32-03 (3/4)"
                stroke="#0F766E"
                strokeWidth={1.75}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>

      {/* Vibration & Natural Frequency */}
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="mb-3">
          <h3 className="text-sm font-semibold text-slate-900">
            Getaran Vertikal (g) & Frekuensi Alami (Hz)
          </h3>
          <p className="text-xs text-slate-500 mt-0.5">
            Baseline frekuensi alami: {snapshot.thresholds.baselineFreqHz.toFixed(2)} Hz · Batas getaran bahaya: {vibDanger} g
          </p>
        </div>
        <div className="h-56 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <LineChart data={data} margin={OP_MARGIN}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis dataKey="timeLabel" tick={TICK_STYLE} />
              <YAxis
                yAxisId="vib"
                tick={TICK_STYLE}
                domain={[0, (max: number) => Math.max(vibDanger + 0.1, Number((max + 0.05).toFixed(2)))]}
              />
              <YAxis
                yAxisId="freq"
                orientation="right"
                tick={TICK_STYLE}
                domain={[2.5, Math.max(4.0, snapshot.thresholds.baselineFreqHz + 0.5)]}
              />
              <Tooltip contentStyle={TOOLTIP_STYLE} />
              <ReferenceLine yAxisId="vib" y={snapshot.thresholds.vibrationWarnG} stroke="#D97706" strokeDasharray="4 4" />
              <ReferenceLine yAxisId="vib" y={vibDanger} stroke="#DC2626" strokeDasharray="4 4" />
              <Line
                yAxisId="vib"
                type="monotone"
                dataKey="vibrationG"
                name="Getaran Maks (g)"
                stroke="#0F172A"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
              <Line
                yAxisId="freq"
                type="monotone"
                dataKey="naturalFreqHz"
                name="Frekuensi Alami (Hz)"
                stroke="#0284C7"
                strokeWidth={2}
                dot={false}
                isAnimationActive={false}
              />
            </LineChart>
          </ResponsiveContainer>
        </div>
      </div>
    </div>
  );
});

export const FftSpectrumChart = React.memo(
  function FftSpectrumChart({ snapshot }: { snapshot: BridgeSnapshot }) {
    const bins = snapshot.activeFft;
    const peakFreq = snapshot.summary.dominantFftFreqHz;
    const baseline = snapshot.thresholds.baselineFreqHz;

    return (
      <div className="bg-white border border-slate-200 rounded-xl p-5">
        <div className="flex flex-wrap items-baseline justify-between gap-2 mb-4">
          <div>
            <h3 className="text-base font-semibold text-slate-900">
              Spektrum Frekuensi FFT (Fast Fourier Transform)
            </h3>
            <p className="text-xs text-slate-500 mt-0.5">
              Diperbarui tiap 5 detik · Puncak dominan saat ini{' '}
              <span className="font-mono font-semibold text-slate-800">{peakFreq.toFixed(2)} Hz</span>{' '}
              vs baseline{' '}
              <span className="font-mono font-semibold text-slate-800">{baseline.toFixed(2)} Hz</span>{' '}
              (penurunan {snapshot.summary.maxFreqDropPct.toFixed(1)}%)
            </p>
          </div>
          <div className="text-xs text-slate-500">
            Sumber spektrum: <span className="font-mono font-medium text-slate-700">ESP32-02 (1/2 bentang)</span>
          </div>
        </div>

        <div className="h-64 w-full">
          <ResponsiveContainer width="100%" height="100%">
            <BarChart data={bins} margin={FFT_MARGIN}>
              <CartesianGrid strokeDasharray="3 3" stroke="#E2E8F0" />
              <XAxis
                dataKey="freq"
                tick={TICK_STYLE}
                tickFormatter={(v: number) => `${v} Hz`}
              />
              <YAxis tick={TICK_STYLE} unit=" g" />
              <Tooltip
                formatter={(value: unknown) => [`${Number(value).toFixed(4)} g`, 'Amplitudo']}
                labelFormatter={(label: unknown) => `Frekuensi: ${label} Hz`}
                contentStyle={TOOLTIP_STYLE}
              />
              <Bar dataKey="amp" name="Amplitudo (g)" radius={[3, 3, 0, 0]} isAnimationActive={false}>
                {bins.map((bin, idx) => {
                  const isPeak = Math.abs(bin.freq - peakFreq) < 0.08;
                  const fill = isPeak
                    ? snapshot.summary.maxFreqDropPct > snapshot.thresholds.freqDropDangerPct
                      ? '#DC2626'
                      : snapshot.summary.maxFreqDropPct >= snapshot.thresholds.freqDropWarnPct
                        ? '#D97706'
                        : '#0284C7'
                    : '#94A3B8';
                  return <Cell key={`bin-${idx}`} fill={fill} />;
                })}
              </Bar>
            </BarChart>
          </ResponsiveContainer>
        </div>
      </div>
    );
  },
  (prev, next) => {
    const a = prev.snapshot;
    const b = next.snapshot;
    if (
      a.summary.dominantFftFreqHz !== b.summary.dominantFftFreqHz ||
      a.summary.maxFreqDropPct !== b.summary.maxFreqDropPct ||
      a.thresholds.baselineFreqHz !== b.thresholds.baselineFreqHz ||
      a.thresholds.freqDropWarnPct !== b.thresholds.freqDropWarnPct ||
      a.thresholds.freqDropDangerPct !== b.thresholds.freqDropDangerPct ||
      a.activeFft.length !== b.activeFft.length
    ) {
      return false;
    }
    for (let i = 0; i < a.activeFft.length; i += 1) {
      if (a.activeFft[i].freq !== b.activeFft[i].freq || a.activeFft[i].amp !== b.activeFft[i].amp) {
        return false;
      }
    }
    return true;
  }
);
