import React, { useEffect, useState } from 'react';
import { KeyRound, Lock, ShieldCheck, X } from 'lucide-react';
import {
  claimOperatorPin,
  fetchAuthStatus,
  loginOperator,
  setOperatorToken,
  type AuthStatusResponse,
} from '../services/api';

interface OperatorAuthModalProps {
  open: boolean;
  onClose: () => void;
  onAuthenticated: (info: { initials: string; expiresAtMs: number }) => void;
}

export function OperatorAuthModal({
  open,
  onClose,
  onAuthenticated,
}: OperatorAuthModalProps) {
  const [authStatus, setAuthStatus] = useState<AuthStatusResponse | null>(null);
  const [loadingStatus, setLoadingStatus] = useState(false);

  // Claim PIN (first-run setup when OPERATOR_PIN env is unset)
  const [newPin, setNewPin] = useState('');
  const [confirmPin, setConfirmPin] = useState('');

  // Login fields
  const [pin, setPin] = useState('');
  const [initials, setInitials] = useState('');

  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setNotice(null);
    setLoadingStatus(true);
    fetchAuthStatus()
      .then((res) => setAuthStatus(res))
      .catch((err) => setError(err instanceof Error ? err.message : 'Gagal memeriksa status autentikasi.'))
      .finally(() => setLoadingStatus(false));
  }, [open]);

  if (!open) return null;

  const handleClaimPin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!/^\d{6}$/.test(newPin)) {
      setError('PIN harus terdiri dari tepat 6 digit angka.');
      return;
    }
    if (newPin !== confirmPin) {
      setError('Konfirmasi PIN tidak cocok.');
      return;
    }
    setSubmitting(true);
    try {
      await claimOperatorPin(newPin);
      setPin(newPin);
      setNewPin('');
      setConfirmPin('');
      setNotice('PIN 6 digit berhasil diaktifkan di server. Masukkan inisial Anda untuk masuk.');
      const refreshed = await fetchAuthStatus();
      setAuthStatus(refreshed);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal mengaktifkan PIN.');
    } finally {
      setSubmitting(false);
    }
  };

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setSubmitting(true);
    try {
      const res = await loginOperator(pin, initials);
      setOperatorToken(res.token);
      setPin('');
      onAuthenticated({ initials: res.initials, expiresAtMs: res.expiresAtMs });
      onClose();
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal masuk sebagai operator.');
      fetchAuthStatus().then(setAuthStatus).catch(() => {});
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-labelledby="operator-auth-title"
      className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 p-4"
    >
      <div className="w-full max-w-md bg-white border border-slate-200 rounded-xl p-6 shadow-lg">
        <div className="flex items-start justify-between gap-3 pb-4 border-b border-slate-100">
          <div className="flex items-center gap-2.5">
            <div className="w-9 h-9 rounded-lg bg-slate-900 text-white flex items-center justify-center shrink-0">
              <KeyRound className="w-4 h-4" />
            </div>
            <div>
              <h2 id="operator-auth-title" className="text-base font-semibold text-slate-900">
                {authStatus && !authStatus.pinConfigured
                  ? 'Aktivasi PIN Operator'
                  : 'Masuk Panel Operator'}
              </h2>
              <p className="text-xs text-slate-500">
                Dinas PUPR / Pengelola Jembatan Sungai Brantas
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Tutup dialog login operator"
            className="p-1.5 text-slate-400 hover:text-slate-700 rounded-lg"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {loadingStatus ? (
          <div className="py-8 text-center text-sm text-slate-500">
            Memeriksa status autentikasi server...
          </div>
        ) : authStatus && !authStatus.pinConfigured ? (
          <form onSubmit={handleClaimPin} className="mt-4 space-y-4">
            <div className="text-xs text-slate-600 bg-slate-50 border border-slate-200 rounded-lg p-3 leading-relaxed">
              PIN operator belum diatur melalui variabel lingkungan server (<code className="font-mono">OPERATOR_PIN</code>). Buat PIN 6 digit bersama untuk mengunci akses Panel Operator.
            </div>

            <div>
              <label htmlFor="claim-pin" className="block text-xs font-medium text-slate-700 mb-1.5">
                Buat PIN 6 Digit
              </label>
              <input
                id="claim-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={newPin}
                onChange={(e) => setNewPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="6 digit angka"
                required
                className="w-full px-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="confirm-pin" className="block text-xs font-medium text-slate-700 mb-1.5">
                Konfirmasi PIN 6 Digit
              </label>
              <input
                id="confirm-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={confirmPin}
                onChange={(e) => setConfirmPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="Ulangi 6 digit angka"
                required
                className="w-full px-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {error}
              </p>
            )}

            <button
              type="submit"
              disabled={submitting}
              className="w-full inline-flex items-center justify-center gap-2 px-4 py-2.5 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
            >
              <ShieldCheck className="w-4 h-4" />
              {submitting ? 'Menyimpan PIN...' : 'Aktifkan PIN Operator'}
            </button>
          </form>
        ) : (
          <form onSubmit={handleLogin} className="mt-4 space-y-4">
            {notice && (
              <p className="text-xs text-emerald-800 bg-emerald-50 border border-emerald-200 rounded-lg p-2.5">
                {notice}
              </p>
            )}

            {authStatus?.locked && (
              <div className="flex items-start gap-2 text-xs text-red-800 bg-red-50 border border-red-200 rounded-lg p-3">
                <Lock className="w-4 h-4 shrink-0 mt-0.5" />
                <span>
                  Login terkunci sementara ({authStatus.lockedRemainingSeconds} detik tersisa) akibat 5 kali kesalahan PIN berturut-turut.
                </span>
              </div>
            )}

            <div>
              <label htmlFor="op-initials" className="block text-xs font-medium text-slate-700 mb-1.5">
                Inisial Operator (tercatat di log audit)
              </label>
              <input
                id="op-initials"
                type="text"
                maxLength={8}
                value={initials}
                onChange={(e) => setInitials(e.target.value.toUpperCase().replace(/[^A-Z0-9]/g, ''))}
                placeholder="Contoh: AR atau PUPR01"
                required
                className="w-full px-3 py-2.5 text-sm font-mono uppercase border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            <div>
              <label htmlFor="op-pin" className="block text-xs font-medium text-slate-700 mb-1.5">
                PIN Operator (6 Digit)
              </label>
              <input
                id="op-pin"
                type="password"
                inputMode="numeric"
                maxLength={6}
                value={pin}
                onChange={(e) => setPin(e.target.value.replace(/\D/g, '').slice(0, 6))}
                placeholder="••••••"
                required
                className="w-full px-3 py-2.5 text-sm font-mono tracking-widest border border-slate-300 rounded-lg focus:outline-none focus:ring-2 focus:ring-slate-900"
              />
            </div>

            {error && (
              <p role="alert" className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg p-2.5">
                {error}
              </p>
            )}

            <p className="text-[11px] text-slate-500">
              PIN diverifikasi di server · Salah 5 kali terkunci 5 menit · Sesi berakhir otomatis setelah 30 menit tidak aktif.
            </p>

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
                disabled={submitting || authStatus?.locked}
                className="px-4 py-2 text-sm font-medium text-white bg-slate-900 rounded-lg hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {submitting ? 'Memverifikasi...' : 'Verifikasi & Masuk'}
              </button>
            </div>
          </form>
        )}
      </div>
    </div>
  );
}
