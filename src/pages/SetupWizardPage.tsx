import React, { useState } from 'react';
import { Lock, ShieldCheck, UserCheck } from 'lucide-react';
import { PRIVACY_NOTICE_ID } from '@shared/i18n';
import { useAppStore } from '@/store/appStore';
import { Logo } from '@/components/Logo';
import { announceSystemReady } from '@/utils/voiceFeedback';

export function SetupWizardPage() {
  const { setAuth, notify } = useAppStore();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [confirm, setConfirm] = useState('');
  const [ackPrivacy, setAckPrivacy] = useState(false);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    const cleanUser = username.trim();
    if (cleanUser.length < 3 || cleanUser.length > 40 || !/^[a-zA-Z0-9._-]+$/.test(cleanUser)) {
      setError('Username harus 3–40 karakter (huruf, angka, titik, garis bawah, atau hubung, tanpa spasi).');
      return;
    }
    if (password.length < 8) {
      setError('Kata sandi minimal 8 karakter.');
      return;
    }
    if (!/[A-Za-z]/.test(password) || !/\d/.test(password)) {
      setError('Kata sandi harus mengandung huruf dan angka.');
      return;
    }
    if (password !== confirm) {
      setError('Konfirmasi kata sandi tidak cocok.');
      return;
    }
    if (!ackPrivacy) {
      setError('Mohon konfirmasi pemahaman pemberitahuan privasi dan keamanan data lokal.');
      return;
    }
    setLoading(true);
    try {
      const auth = await window.wfaAPI.auth.setup(username.trim(), password);
      setAuth(auth);
      notify('success', 'Konfigurasi Selesai', 'Akun administrator awal telah dibuat dengan enkripsi Argon2id.');
      announceSystemReady(true);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Gagal membuat akun administrator.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-navy-950 flex items-center justify-center p-6 overflow-y-auto">
      <div className="w-full max-w-xl surface-card p-8 shadow-2xl">
        <div className="flex items-center gap-4 mb-6 pb-5 border-b border-navy-700/80">
          <Logo size={48} />
          <div>
            <h1 className="text-xl font-bold text-white tracking-tight">Pengaturan Awal Administrator</h1>
            <p className="text-xs text-slate-400 mt-0.5">
              Wildan Face Attendance v1.0.0 — Tidak ada kata sandi bawaan (default)
            </p>
          </div>
        </div>

        <div className="rounded-xl bg-navy-950 border border-emerald-500/25 p-4 mb-6 flex gap-3">
          <ShieldCheck className="w-5 h-5 text-emerald-400 shrink-0 mt-0.5" />
          <div className="text-[11px] text-slate-300 leading-relaxed space-y-1">
            <p className="font-semibold text-emerald-300">Perlindungan Offline &amp; UU PDP No. 27/2022</p>
            <p>{PRIVACY_NOTICE_ID}</p>
          </div>
        </div>

        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label-text" htmlFor="setup-username">Username Administrator</label>
            <input
              id="setup-username"
              type="text"
              className="input-field"
              placeholder="Contoh: admin.hr"
              value={username}
              onChange={(e) => setUsername(e.target.value)}
              autoFocus
              required
              minLength={3}
            />
            <p className="text-[11px] text-slate-500 mt-1">3–40 karakter: huruf, angka, titik (.), garis bawah (_), atau hubung (-) tanpa spasi.</p>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label-text" htmlFor="setup-password">Kata Sandi</label>
              <input
                id="setup-password"
                type="password"
                className="input-field"
                placeholder="Min. 8 karakter (huruf & angka)"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
                minLength={8}
              />
            </div>
            <div>
              <label className="label-text" htmlFor="setup-confirm">Konfirmasi Kata Sandi</label>
              <input
                id="setup-confirm"
                type="password"
                className="input-field"
                placeholder="Ulangi kata sandi"
                value={confirm}
                onChange={(e) => setConfirm(e.target.value)}
                required
                minLength={8}
              />
            </div>
          </div>
          <p className="text-[11px] text-slate-500 -mt-2">Wajib minimal 8 karakter dan mengandung kombinasi huruf &amp; angka.</p>

          <label className="flex items-start gap-2.5 cursor-pointer pt-1">
            <input
              type="checkbox"
              className="mt-0.5 rounded border-navy-600 bg-navy-950 text-brand-600 focus:ring-brand-500"
              checked={ackPrivacy}
              onChange={(e) => setAckPrivacy(e.target.checked)}
            />
            <span className="text-xs text-slate-300 leading-relaxed">
              Saya memahami bahwa seluruh data karyawan dan template wajah disimpan secara lokal terenkripsi, dan setiap pendaftaran wajah memerlukan persetujuan karyawan.
            </span>
          </label>

          {error && (
            <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
              {error}
            </div>
          )}

          <button type="submit" disabled={loading} className="btn-primary w-full py-2.5 mt-2">
            {loading ? <Lock className="w-4 h-4 animate-pulse" /> : <UserCheck className="w-4 h-4" />}
            <span>{loading ? 'Menyimpan & Mengenkripsi...' : 'Buat Akun Administrator'}</span>
          </button>
        </form>
      </div>
    </div>
  );
}
