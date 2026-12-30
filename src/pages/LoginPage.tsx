import React, { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { LogIn, ScanFace, ShieldCheck } from 'lucide-react';
import { useAppStore } from '@/store/appStore';
import { Logo } from '@/components/Logo';
import { announceSystemReady } from '@/utils/voiceFeedback';

export function LoginPage() {
  const { auth, setAuth, setKioskStandalone, notify } = useAppStore();
  const navigate = useNavigate();
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const handleLogin = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setLoading(true);
    try {
      const next = await window.wfaAPI.auth.login(username.trim(), password);
      setAuth(next);
      setKioskStandalone(false);
      notify('success', 'Selamat datang', `Masuk sebagai ${next.admin?.username}.`);
      announceSystemReady(true);
      navigate('/');
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Login gagal.');
    } finally {
      setLoading(false);
    }
  };

  return (
    <div className="min-h-screen w-screen bg-navy-950 flex items-center justify-center p-6">
      <div className="w-full max-w-4xl grid grid-cols-1 md:grid-cols-2 surface-card overflow-hidden shadow-2xl">
        {/* Brand Panel */}
        <div className="bg-gradient-to-br from-navy-850 via-navy-900 to-navy-950 p-10 flex flex-col justify-between border-b md:border-b-0 md:border-r border-navy-700/80">
          <div>
            <div className="flex items-center gap-3.5 mb-8">
              <Logo size={46} />
              <div>
                <h1 className="text-lg font-bold text-white tracking-wide">WILDAN</h1>
                <p className="text-[11px] font-semibold text-brand-cyan uppercase tracking-[0.2em]">
                  Face Attendance
                </p>
              </div>
            </div>
            <h2 className="text-2xl font-bold text-white leading-snug">
              Sistem Absensi Karyawan Berbasis Pengenalan Wajah Offline
            </h2>
            <p className="text-sm text-slate-400 mt-3 leading-relaxed">
              Pemrosesan biometrik lokal menggunakan ONNX Runtime (YuNet + SFace), basis data SQLCipher terenkripsi, dan perlindungan kunci Windows DPAPI tanpa koneksi internet.
            </p>
          </div>

          <div className="mt-8 space-y-2.5 text-xs text-slate-300">
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-emerald-400" />
              <span>Enkripsi DB: {auth?.encryptionStatus === 'SQLCIPHER_AES256' ? 'SQLCipher AES-256 Aktif' : 'Standar'}</span>
            </div>
            <div className="flex items-center gap-2">
              <ShieldCheck className="w-4 h-4 text-sky-400" />
              <span>Proteksi Kunci: {auth?.dpapiAvailable ? 'Windows DPAPI Aktif' : 'Mode Pengembangan'}</span>
            </div>
            <div className="pt-3">
              <button
                type="button"
                onClick={() => {
                  setKioskStandalone(true);
                  navigate('/kiosk');
                }}
                className="btn-secondary w-full border-brand-500/40 text-brand-cyan hover:bg-brand-600/15"
              >
                <ScanFace className="w-4 h-4" />
                <span>Buka Mode Kiosk Absensi Wajah</span>
              </button>
            </div>
          </div>
        </div>

        {/* Form Panel */}
        <div className="p-10 flex flex-col justify-center bg-navy-900">
          <h3 className="text-lg font-semibold text-white">Masuk Administrator</h3>
          <p className="text-xs text-slate-400 mt-1 mb-6">
            Masukkan kredensial administrator untuk mengelola karyawan, jadwal, laporan, dan pengaturan.
          </p>

          <form onSubmit={handleLogin} className="space-y-4">
            <div>
              <label className="label-text" htmlFor="login-username">Username</label>
              <input
                id="login-username"
                type="text"
                className="input-field"
                value={username}
                onChange={(e) => setUsername(e.target.value)}
                autoFocus
                required
              />
            </div>

            <div>
              <label className="label-text" htmlFor="login-password">Kata Sandi</label>
              <input
                id="login-password"
                type="password"
                className="input-field"
                value={password}
                onChange={(e) => setPassword(e.target.value)}
                required
              />
            </div>

            {error && (
              <div className="rounded-lg bg-rose-500/10 border border-rose-500/30 px-3.5 py-2.5 text-xs text-rose-300">
                {error}
              </div>
            )}

            <button type="submit" disabled={loading} className="btn-primary w-full py-2.5">
              <LogIn className="w-4 h-4" />
              <span>{loading ? 'Memverifikasi...' : 'Masuk ke Dashboard'}</span>
            </button>
          </form>

          <p className="text-[11px] text-slate-500 mt-6 text-center">
            Wildan Face Attendance v1.0.0 • 100% Lokal &amp; Offline
          </p>
        </div>
      </div>
    </div>
  );
}
