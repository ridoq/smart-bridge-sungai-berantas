import React, { useState } from 'react';
import { CheckCircle2, OctagonAlert, X } from 'lucide-react';

interface EmergencyModalProps {
  mode: 'activate' | 'revoke' | null;
  operatorInitials: string;
  onClose: () => void;
  onConfirmActivate: (reason: string) => Promise<void>;
  onConfirmRevoke: (note: string) => Promise<void>;
}

export function EmergencyModal({
  mode,
  operatorInitials,
  onClose,
  onConfirmActivate,
  onConfirmRevoke,
}: EmergencyModalProps) {
  const [reason, setReason] = useState('');
  const [confirmed, setConfirmed] = useState(false);
  const [note, setNote] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!mode) return null;

  const handleActivate = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (reason.trim().length < 3) {
      setError('Alasan penutupan darurat wajib diisi (minimal 3 karakter).');
      return;
    }
    if (!confirmed) {
      setError('Centang konfirmasi sebelum mengaktifkan status JEMBATAN DITUTUP.');
      return;
    }
    setSubmitting(true);
    try {
      await onConfirmActivate(reason.trim());
      setReason('');
      setConfirmed(false);
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengaktifkan mode darurat.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleRevoke = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      await onConfirmRevoke(note.trim());
      setNote('');
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mencabut status darurat.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="emergency-modal-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/55 p-4"
    >
      <div className="w-full max-w-lg bg-white border border-slate-200 rounded-xl p-6 shadow-lg">
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            {mode === 'activate' ? (
              <div className="w-9 h-9 rounded-lg bg-red-600 text-white flex items-center justify-center shrink-0">
                <OctagonAlert className="w-5 h-5" />
              </div>
            ) : (
              <div className="w-9 h-9 rounded-lg bg-emerald-600 text-white flex items-center justify-center shrink-0">
                <CheckCircle2 className="w-5 h-5" />
              </div>
            )}
            <div>
              <h2 id="emergency-modal-title" className="text-base font-semibold text-slate-900">
                {mode === 'activate'
                  ? 'Konfirmasi Penutupan Darurat (Emergency)'
                  : 'Cabut Status Darurat (Jembatan Dibuka)'}
              </h2>
              <p className="text-xs text-slate-500">
                Tindakan dicatat atas inisial operator <span className="font-mono font-semibold">{operatorInitials}</span>
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog darurat"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {mode === 'activate' ? (
          <form onSubmit={handleActivate} className="mt-4 space-y-4">
            <div className="text-xs text-red-900 bg-red-50 border border-red-200 rounded-lg p-3 leading-relaxed">
              Mengaktifkan Emergency akan segera menampilkan banner <strong>&ldquo;JEMBATAN DITUTUP&rdquo;</strong> ke seluruh pengguna publik dalam ≤ 3 detik, mematikan simulasi bila aktif, dan mengirim perintah <strong>alarm buzzer + lampu merah</strong> ke node ESP32.
            </div>

            <div>
              <label htmlFor="emergency-reason" className="block text-xs font-medium text-slate-700 mb-1.5">
                Alasan Penutupan Darurat (Wajib)
              </label>
              <textarea
                id="emergency-reason"
                rows={3}
                maxLength={300}
                value={reason}
                onChange={(e) => setReason(e.target.value)}
                placeholder="Contoh: Lendutan tengah bentang melewati 50 mm disertai getaran berlebih akibat truk overload."
                required
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-red-600"
              />
            </div>

            <label className="flex items-start gap-2.5 text-xs text-slate-700 cursor-pointer">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(e) => setConfirmed(e.target.checked)}
                className="mt-0.5 h-4 w-4 rounded border-slate-300 text-red-600 focus:ring-red-600"
              />
              <span>
                Saya telah memeriksa data sensor Jembatan Sungai Brantas dan mengonfirmasi penutupan darurat atas inisial <strong className="font-mono">{operatorInitials}</strong>.
              </span>
            </label>

            {error && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-semibold text-white bg-red-600 rounded-lg hover:bg-red-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Mengaktifkan...' : 'Aktifkan JEMBATAN DITUTUP'}
              </button>
            </div>
          </form>
        ) : (
          <form onSubmit={handleRevoke} className="mt-4 space-y-4">
            <p className="text-xs text-slate-600 leading-relaxed">
              Mencabut status darurat akan menghapus banner penutupan di halaman publik, menghentikan perintah alarm darurat ke ESP32, dan mengembalikan status jembatan mengikuti evaluasi sensor otomatis.
            </p>

            <div>
              <label htmlFor="revoke-note" className="block text-xs font-medium text-slate-700 mb-1.5">
                Catatan Pemeriksaan Lapangan (Opsional)
              </label>
              <textarea
                id="revoke-note"
                rows={3}
                maxLength={220}
                value={note}
                onChange={(e) => setNote(e.target.value)}
                placeholder="Contoh: Pemeriksaan visual gelagar dan perletakan selesai, struktur dinyatakan aman dibuka kembali."
                className="w-full px-3 py-2 text-sm border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-emerald-600"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {error}
              </p>
            )}

            <div className="flex items-center justify-end gap-2 pt-1">
              <button
                type="button"
                onClick={onClose}
                className="px-4 py-2 text-sm font-medium text-slate-700 bg-white border border-slate-300 rounded-lg hover:bg-slate-50 transition-colors"
              >
                Batal
              </button>
              <button
                type="submit"
                disabled={submitting}
                className="px-4 py-2 text-sm font-semibold text-white bg-emerald-600 rounded-lg hover:bg-emerald-700 disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Mencabut...' : 'Cabut Status Darurat'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
