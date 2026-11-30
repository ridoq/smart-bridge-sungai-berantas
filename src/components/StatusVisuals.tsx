import React from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  OctagonAlert,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { BridgeStatusCode, NodeStatusCode } from '../domain/types';

export interface StatusMeta {
  label: string;
  shortDesc: string;
  publicGuidance: string;
  textClass: string;
  bgClass: string;
  borderClass: string;
  accentHex: string;
  deckHex: number;
  icon: React.ComponentType<{ className?: string }>;
}

export const BRIDGE_STATUS_META: Record<BridgeStatusCode, StatusMeta> = {
  AMAN: {
    label: 'AMAN',
    shortDesc: 'Struktur Jembatan Normal',
    publicGuidance:
      'Jembatan Sungai Brantas dalam kondisi aman untuk dilalui kendaraan sesuai batas muatan standar.',
    textClass: 'text-emerald-800',
    bgClass: 'bg-emerald-50',
    borderClass: 'border-emerald-200',
    accentHex: '#16A34A',
    deckHex: 0x16a34a,
    icon: CheckCircle2,
  },
  WASPADA: {
    label: 'WASPADA',
    shortDesc: 'Terdeteksi Beban atau Getaran Meningkat',
    publicGuidance:
      'Pengguna jalan diimbau mengurangi kecepatan, menjaga jarak antar kendaraan berat, dan mengikuti arahan petugas.',
    textClass: 'text-amber-800',
    bgClass: 'bg-amber-50',
    borderClass: 'border-amber-200',
    accentHex: '#D97706',
    deckHex: 0xd97706,
    icon: AlertTriangle,
  },
  BAHAYA: {
    label: 'BAHAYA',
    shortDesc: 'Parameter Struktur Melewati Batas Aman',
    publicGuidance:
      'Hindari melintasi jembatan dan gunakan jalur alternatif. Petugas Dinas PUPR sedang melakukan pemeriksaan segera.',
    textClass: 'text-red-800',
    bgClass: 'bg-red-50',
    borderClass: 'border-red-200',
    accentHex: '#DC2626',
    deckHex: 0xdc2626,
    icon: ShieldAlert,
  },
  DITUTUP: {
    label: 'DITUTUP',
    shortDesc: 'Jembatan Ditutup Sementara (Darurat)',
    publicGuidance:
      'JEMBATAN DITUTUP untuk seluruh kendaraan atas perintah operator Dinas PUPR hingga pemeriksaan selesai.',
    textClass: 'text-red-900',
    bgClass: 'bg-red-100',
    borderClass: 'border-red-300',
    accentHex: '#B91C1C',
    deckHex: 0xdc2626,
    icon: OctagonAlert,
  },
  'SENSOR OFFLINE': {
    label: 'SENSOR OFFLINE',
    shortDesc: 'Koneksi Seluruh Sensor Terputus',
    publicGuidance:
      'Data sensor tidak diterima lebih dari 5 detik. Status keamanan tidak dapat dipastikan — tetap berhati-hati saat melintas.',
    textClass: 'text-slate-700',
    bgClass: 'bg-slate-100',
    borderClass: 'border-slate-300',
    accentHex: '#64748B',
    deckHex: 0x64748b,
    icon: WifiOff,
  },
};

export function NodeStatusIndicator({ status }: { status: NodeStatusCode }) {
  if (status === 'OFFLINE') {
    return (
      <span className="inline-flex items-center gap-1.5 text-xs font-semibold text-slate-600">
        <WifiOff className="w-3.5 h-3.5 shrink-0" />
        <span>OFFLINE</span>
      </span>
    );
  }
  const meta = BRIDGE_STATUS_META[status];
  const Icon = meta.icon;
  return (
    <span className={`inline-flex items-center gap-1.5 text-xs font-semibold ${meta.textClass}`}>
      <Icon className="w-3.5 h-3.5 shrink-0" />
      <span>{meta.label}</span>
    </span>
  );
}

export function formatIndonesianTime(iso: string | null | undefined): string {
  if (!iso) return '—';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '—';
  return new Intl.DateTimeFormat('id-ID', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  }).format(date);
}
