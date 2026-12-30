import React, { useCallback, useEffect, useState } from 'react';
import {
  Camera,
  Database,
  Download,
  HardDrive,
  Info,
  KeyRound,
  RotateCcw,
  Save,
  ScanFace,
  ShieldCheck,
  Trash2,
  Upload,
  Volume2,
} from 'lucide-react';
import type { AppSettings, AuditLogEntry, BackupEntry, SystemInfo } from '@shared/types';
import { LIVENESS_LIMITATION_NOTICE, PRIVACY_NOTICE_ID } from '@shared/i18n';
import { useAppStore } from '@/store/appStore';
import { Modal } from '@/components/ui';
import {
  announceSystemReady,
  getVoiceVolume,
  isVoiceEnabled,
  setVoiceEnabled,
  setVoiceVolume,
  subscribeVoiceSettings,
} from '@/utils/voiceFeedback';

type Tab = 'general' | 'camera' | 'recognition' | 'security' | 'storage' | 'audit' | 'about';

function fmtBytes(n: number | null | undefined): string {
  if (n === null || n === undefined) return '-';
  if (n < 1024) return `${n} B`;
  if (n < 1024 * 1024) return `${(n / 1024).toFixed(1)} KB`;
  if (n < 1024 * 1024 * 1024) return `${(n / (1024 * 1024)).toFixed(1)} MB`;
  return `${(n / (1024 * 1024 * 1024)).toFixed(2)} GB`;
}

export function SettingsPage() {
  const { notify, loadKioskConfig } = useAppStore();
  const [tab, setTab] = useState<Tab>('general');
  const [settings, setSettings] = useState<AppSettings | null>(null);
  const [sysInfo, setSysInfo] = useState<SystemInfo | null>(null);
  const [backups, setBackups] = useState<BackupEntry[]>([]);
  const [auditLogs, setAuditLogs] = useState<AuditLogEntry[]>([]);
  const [devices, setDevices] = useState<Array<{ deviceId: string; label: string }>>([]);
  const [saving, setSaving] = useState(false);
  const [voiceOn, setVoiceOn] = useState(() => isVoiceEnabled());
  const [voiceVol, setVoiceVol] = useState(() => getVoiceVolume());

  useEffect(() => {
    return subscribeVoiceSettings(() => {
      setVoiceOn(isVoiceEnabled());
      setVoiceVol(getVoiceVolume());
    });
  }, []);

  // Password form
  const [curPw, setCurPw] = useState('');
  const [newPw, setNewPw] = useState('');
  const [confirmPw, setConfirmPw] = useState('');

  // Backup / Restore
  const [backupPw, setBackupPw] = useState('');
  const [restorePath, setRestorePath] = useState<string | null>(null);
  const [restorePw, setRestorePw] = useState('');
  const [confirmRestore, setConfirmRestore] = useState(false);

  const loadAll = useCallback(async () => {
    try {
      const [s, info, bkp, logs] = await Promise.all([
        window.wfaAPI.settings.get(),
        window.wfaAPI.system.getInfo(),
        window.wfaAPI.backup.list(),
        window.wfaAPI.audit.list(),
      ]);
      setSettings(s);
      setSysInfo(info);
      setBackups(bkp);
      setAuditLogs(logs);
      if (navigator.mediaDevices?.enumerateDevices) {
        const list = await navigator.mediaDevices.enumerateDevices();
        setDevices(
          list
            .filter((d) => d.kind === 'videoinput')
            .map((d, i) => ({ deviceId: d.deviceId, label: d.label || `Kamera ${i + 1}` }))
        );
      }
    } catch (err) {
      notify('error', 'Gagal memuat pengaturan', err instanceof Error ? err.message : undefined);
    }
  }, [notify]);

  useEffect(() => {
    void loadAll();
  }, [loadAll]);

  const handleSave = async () => {
    if (!settings) return;
    setSaving(true);
    try {
      const updated = await window.wfaAPI.settings.update(settings);
      setSettings(updated);
      await loadKioskConfig();
      notify('success', 'Pengaturan Disimpan', 'Konfigurasi telah diperbarui dan diaudit.');
      void loadAll();
    } catch (err) {
      notify('error', 'Gagal menyimpan pengaturan', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleChangePw = async (e: React.FormEvent) => {
    e.preventDefault();
    if (newPw !== confirmPw) {
      notify('warning', 'Konfirmasi kata sandi tidak cocok');
      return;
    }
    try {
      await window.wfaAPI.auth.changePassword(curPw, newPw);
      setCurPw('');
      setNewPw('');
      setConfirmPw('');
      notify('success', 'Kata Sandi Diubah', 'Hash Argon2id baru telah disimpan.');
    } catch (err) {
      notify('error', 'Gagal mengubah kata sandi', err instanceof Error ? err.message : undefined);
    }
  };

  const handleCreateBackup = async () => {
    setSaving(true);
    try {
      const entry = await window.wfaAPI.backup.create({
        customPassword: backupPw.trim().length >= 6 ? backupPw.trim() : undefined,
      });
      setBackupPw('');
      notify('success', 'Backup Terenkripsi Berhasil', entry.filePath);
      void loadAll();
    } catch (err) {
      notify('error', 'Backup gagal', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handlePickRestore = async () => {
    const file = await window.wfaAPI.backup.pickFile();
    if (!file) return;
    setRestorePath(file);
    setConfirmRestore(true);
  };

  const handleConfirmRestore = async () => {
    if (!restorePath) return;
    setSaving(true);
    try {
      await window.wfaAPI.backup.restore(restorePath, restorePw.trim().length >= 6 ? restorePw.trim() : undefined);
      setConfirmRestore(false);
      setRestorePath(null);
      setRestorePw('');
      notify('success', 'Pemulihan Berhasil', 'Basis data telah dipulihkan dari backup terenkripsi.');
      void loadAll();
    } catch (err) {
      notify('error', 'Pemulihan gagal', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const tabs: Array<{ id: Tab; label: string; icon: React.ReactNode }> = [
    { id: 'general', label: 'Umum', icon: <Info className="w-4 h-4" /> },
    { id: 'camera', label: 'Kamera', icon: <Camera className="w-4 h-4" /> },
    { id: 'recognition', label: 'Pengenalan Wajah', icon: <ScanFace className="w-4 h-4" /> },
    { id: 'security', label: 'Keamanan', icon: <ShieldCheck className="w-4 h-4" /> },
    { id: 'storage', label: 'Penyimpanan & Backup', icon: <HardDrive className="w-4 h-4" /> },
    { id: 'audit', label: 'Log Audit', icon: <Database className="w-4 h-4" /> },
    { id: 'about', label: 'Tentang & Lisensi', icon: <Info className="w-4 h-4" /> },
  ];

  if (!settings) {
    return <div className="p-8 text-sm text-slate-400">Memuat pengaturan...</div>;
  }

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Pengaturan Sistem</h2>
          <p className="text-xs text-slate-400 mt-0.5">Konfigurasi aplikasi, kamera, ambang AI, keamanan, backup, dan privasi</p>
        </div>
        {(tab === 'general' || tab === 'camera' || tab === 'recognition' || tab === 'security' || tab === 'storage') && (
          <button onClick={() => void handleSave()} className="btn-primary text-xs" disabled={saving}>
            <Save className="w-4 h-4" />
            <span>{saving ? 'Menyimpan...' : 'Simpan Pengaturan'}</span>
          </button>
        )}
      </div>

      {/* Tabs */}
      <div className="flex flex-wrap gap-1.5 border-b border-navy-800 pb-3">
        {tabs.map((t) => (
          <button
            key={t.id}
            onClick={() => setTab(t.id)}
            className={`flex items-center gap-2 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors ${
              tab === t.id
                ? 'bg-brand-600/20 text-brand-cyan border border-brand-500/35'
                : 'text-slate-400 hover:text-slate-200 hover:bg-navy-800/70 border border-transparent'
            }`}
          >
            {t.icon}
            <span>{t.label}</span>
          </button>
        ))}
      </div>

      {/* GENERAL */}
      {tab === 'general' && (
        <div className="surface-card p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="label-text">Nama Aplikasi</label>
            <input type="text" className="input-field" value={settings.appName} onChange={(e) => setSettings({ ...settings, appName: e.target.value })} />
          </div>
          <div>
            <label className="label-text">Bahasa Antarmuka</label>
            <select className="input-field" value={settings.language} onChange={(e) => setSettings({ ...settings, language: e.target.value as 'id' | 'en' })}>
              <option value="id">Bahasa Indonesia</option>
              <option value="en">English</option>
            </select>
          </div>
          <div>
            <label className="label-text">Format Tanggal</label>
            <select className="input-field" value={settings.dateFormat} onChange={(e) => setSettings({ ...settings, dateFormat: e.target.value as AppSettings['dateFormat'] })}>
              <option value="DD/MM/YYYY">DD/MM/YYYY</option>
              <option value="YYYY-MM-DD">YYYY-MM-DD</option>
              <option value="MM/DD/YYYY">MM/DD/YYYY</option>
            </select>
          </div>
          <div>
            <label className="label-text">Format Waktu</label>
            <select className="input-field" value={settings.timeFormat} onChange={(e) => setSettings({ ...settings, timeFormat: e.target.value as '24h' | '12h' })}>
              <option value="24h">24 Jam (17:00)</option>
              <option value="12h">12 Jam (05:00 PM)</option>
            </select>
          </div>
          <div>
            <label className="label-text">Batas Awal Check-In (menit sebelum jam masuk)</label>
            <input type="number" min={0} max={480} className="input-field" value={settings.checkInEarlyMinutes} onChange={(e) => setSettings({ ...settings, checkInEarlyMinutes: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label-text">Batas Akhir Check-Out (menit setelah jam pulang)</label>
            <input type="number" min={0} max={720} className="input-field" value={settings.checkOutLateMinutes} onChange={(e) => setSettings({ ...settings, checkOutLateMinutes: Number(e.target.value) })} />
          </div>
          <div>
            <label className="label-text">Jeda Anti-Duplikasi Check-In / Check-Out (detik)</label>
            <input type="number" min={5} max={3600} className="input-field" value={settings.duplicateCooldownSeconds} onChange={(e) => setSettings({ ...settings, duplicateCooldownSeconds: Number(e.target.value) })} />
          </div>
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer pt-5">
            <input
              type="checkbox"
              checked={settings.nonBiometricPinEnabled}
              onChange={(e) => setSettings({ ...settings, nonBiometricPinEnabled: e.target.checked })}
            />
            <span>Aktifkan alternatif absensi non-biometrik (NIP) sesuai UU PDP</span>
          </label>

          {/* Voice Feedback (Offline Windows SAPI) */}
          <div className="md:col-span-2 pt-4 border-t border-navy-800 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-3">
              <div>
                <h4 className="text-sm font-semibold text-white flex items-center gap-2">
                  <Volume2 className="w-4 h-4 text-brand-cyan" />
                  <span>Umpan Balik Suara &amp; Nada Notifikasi (100% Offline)</span>
                </h4>
                <p className="text-[11px] text-slate-400 mt-0.5">
                  Menggunakan suara offline bawaan Windows (Text-to-Speech) — tanpa internet dan tanpa beban RAM tambahan.
                </p>
              </div>
              <button
                type="button"
                className="btn-secondary text-xs"
                onClick={() => announceSystemReady(true)}
              >
                <Volume2 className="w-3.5 h-3.5" />
                <span>Tes Suara</span>
              </button>
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-4 items-center">
              <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
                <input
                  type="checkbox"
                  checked={voiceOn}
                  onChange={(e) => setVoiceEnabled(e.target.checked)}
                />
                <span>Aktifkan suara (&quot;System ready to use&quot; &amp; pengumuman nama absensi)</span>
              </label>
              <div>
                <label className="label-text">
                  Volume Suara: <span className="font-mono text-brand-cyan">{Math.round(voiceVol * 100)}%</span>
                </label>
                <input
                  type="range"
                  min={0.1}
                  max={1}
                  step={0.05}
                  value={voiceVol}
                  onChange={(e) => setVoiceVolume(Number(e.target.value))}
                  className="w-full accent-brand-500"
                />
              </div>
            </div>
          </div>
        </div>
      )}

      {/* CAMERA */}
      {tab === 'camera' && (
        <div className="surface-card p-6 grid grid-cols-1 md:grid-cols-2 gap-5">
          <div>
            <label className="label-text">Perangkat Kamera Default</label>
            <select className="input-field" value={settings.cameraDeviceId} onChange={(e) => setSettings({ ...settings, cameraDeviceId: e.target.value })}>
              <option value="">Kamera Default Windows</option>
              {devices.map((d) => <option key={d.deviceId} value={d.deviceId}>{d.label}</option>)}
            </select>
          </div>
          <div>
            <label className="label-text">Resolusi Default</label>
            <select className="input-field" value={settings.cameraResolution} onChange={(e) => setSettings({ ...settings, cameraResolution: e.target.value as AppSettings['cameraResolution'] })}>
              <option value="640x480">640×480 (Optimal CPU)</option>
              <option value="1280x720">1280×720 (HD)</option>
              <option value="1920x1080">1920×1080 (Full HD)</option>
            </select>
          </div>
          <label className="flex items-center gap-2.5 text-xs text-slate-300 cursor-pointer">
            <input type="checkbox" checked={settings.cameraMirror} onChange={(e) => setSettings({ ...settings, cameraMirror: e.target.checked })} />
            <span>Cerminkan pratinjau kamera (mirror horizontal)</span>
          </label>
        </div>
      )}

      {/* RECOGNITION */}
      {tab === 'recognition' && (
        <div className="surface-card p-6 space-y-5">
          <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
            <div>
              <label className="label-text">
                Ambang Kemiripan Cosine SFace: <span className="text-brand-cyan font-mono">{settings.recognitionThreshold}</span>
              </label>
              <input
                type="range"
                min={0.25}
                max={0.75}
                step={0.005}
                value={settings.recognitionThreshold}
                onChange={(e) => setSettings({ ...settings, recognitionThreshold: Number(e.target.value) })}
                className="w-full accent-brand-500"
              />
              <p className="text-[11px] text-slate-400 mt-1">
                Standar resmi OpenCV Zoo SFace = <span className="font-mono">0.363</span>. Setiap perubahan ambang dicatat dalam audit log.
              </p>
            </div>
            <div>
              <label className="label-text">Mode Verifikasi Keaslian (Liveness)</label>
              <select className="input-field" value={settings.livenessMode} onChange={(e) => setSettings({ ...settings, livenessMode: e.target.value as AppSettings['livenessMode'] })}>
                <option value="COMBINED">Gabungan (Pasif + Tantangan Aktif)</option>
                <option value="ACTIVE_CHALLENGE">Tantangan Aktif Saja (Toleh Kepala)</option>
                <option value="PASSIVE">Pasif Saja (Warna, Tekstur, Gerakan Mikro)</option>
              </select>
            </div>
            <div>
              <label className="label-text">Interval Inferensi (ms, disarankan 500–1000 ms)</label>
              <input type="number" min={500} max={2500} step={50} className="input-field" value={settings.inferenceIntervalMs} onChange={(e) => setSettings({ ...settings, inferenceIntervalMs: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label-text">Rasio Minimum Lebar Wajah</label>
              <input type="number" min={0.05} max={0.5} step={0.01} className="input-field" value={settings.minFaceWidthRatio} onChange={(e) => setSettings({ ...settings, minFaceWidthRatio: Number(e.target.value) })} />
            </div>
            <div>
              <label className="label-text">Skor Minimum Ketajaman (Laplacian)</label>
              <input type="number" min={5} max={300} className="input-field" value={settings.minBlurScore} onChange={(e) => setSettings({ ...settings, minBlurScore: Number(e.target.value) })} />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="label-text">Kecerahan Min.</label>
                <input type="number" min={10} max={150} className="input-field" value={settings.minBrightness} onChange={(e) => setSettings({ ...settings, minBrightness: Number(e.target.value) })} />
              </div>
              <div>
                <label className="label-text">Kecerahan Maks.</label>
                <input type="number" min={160} max={255} className="input-field" value={settings.maxBrightness} onChange={(e) => setSettings({ ...settings, maxBrightness: Number(e.target.value) })} />
              </div>
            </div>
          </div>

          <div className="rounded-xl bg-amber-950/30 border border-amber-500/30 p-3.5 text-[11px] text-amber-200/90 leading-relaxed">
            {LIVENESS_LIMITATION_NOTICE}
          </div>
        </div>
      )}

      {/* SECURITY */}
      {tab === 'security' && (
        <div className="grid grid-cols-1 lg:grid-cols-2 gap-5">
          <form onSubmit={handleChangePw} className="surface-card p-6 space-y-4">
            <h3 className="text-sm font-semibold text-white flex items-center gap-2">
              <KeyRound className="w-4 h-4 text-brand-cyan" />
              <span>Ubah Kata Sandi Administrator</span>
            </h3>
            <div>
              <label className="label-text">Kata Sandi Saat Ini</label>
              <input type="password" className="input-field" value={curPw} onChange={(e) => setCurPw(e.target.value)} required />
            </div>
            <div>
              <label className="label-text">Kata Sandi Baru</label>
              <input type="password" className="input-field" value={newPw} onChange={(e) => setNewPw(e.target.value)} required minLength={8} />
            </div>
            <div>
              <label className="label-text">Konfirmasi Kata Sandi Baru</label>
              <input type="password" className="input-field" value={confirmPw} onChange={(e) => setConfirmPw(e.target.value)} required minLength={8} />
            </div>
            <button type="submit" className="btn-primary text-xs">Perbarui Kata Sandi</button>
          </form>

          <div className="surface-card p-6 space-y-4">
            <h3 className="text-sm font-semibold text-white">Sesi, Enkripsi &amp; Retensi Data (UU PDP)</h3>
            <div className="space-y-3 text-xs">
              <div className="flex justify-between py-2 border-b border-navy-800">
                <span className="text-slate-400">Enkripsi Basis Data</span>
                <span className="font-semibold text-emerald-300">{sysInfo?.encryptionStatus}</span>
              </div>
              <div className="flex justify-between py-2 border-b border-navy-800">
                <span className="text-slate-400">Proteksi Kunci OS</span>
                <span className="font-semibold text-sky-300">{sysInfo?.dpapiAvailable ? 'Windows DPAPI Aktif' : 'Fallback Dev'}</span>
              </div>
              <div>
                <label className="label-text">Batas Waktu Sesi Admin (menit)</label>
                <input type="number" min={5} max={480} className="input-field" value={settings.sessionTimeoutMinutes} onChange={(e) => setSettings({ ...settings, sessionTimeoutMinutes: Number(e.target.value) })} />
              </div>
              <div>
                <label className="label-text">Periode Retensi Template Biometrik (hari)</label>
                <input type="number" min={30} max={3650} className="input-field" value={settings.biometricRetentionDays} onChange={(e) => setSettings({ ...settings, biometricRetentionDays: Number(e.target.value) })} />
              </div>
              <button
                type="button"
                onClick={async () => {
                  const res = await window.wfaAPI.privacy.runRetentionCleanup();
                  notify('info', 'Pembersihan Retensi Selesai', `${res.removed} template kedaluwarsa dihapus.`);
                }}
                className="btn-secondary text-xs w-full"
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Jalankan Pembersihan Template Kedaluwarsa</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* STORAGE & BACKUP */}
      {tab === 'storage' && (
        <div className="space-y-5">
          <div className="surface-card p-6 grid grid-cols-1 lg:grid-cols-2 gap-6">
            <div className="space-y-3 text-xs">
              <h3 className="text-sm font-semibold text-white">Lokasi &amp; Penggunaan Penyimpanan</h3>
              <div className="flex justify-between gap-2 py-1.5 border-b border-navy-800">
                <span className="text-slate-400 shrink-0">Folder Data</span>
                <span className="font-mono text-slate-200 truncate">{sysInfo?.dataDir}</span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-navy-800">
                <span className="text-slate-400 shrink-0">Basis Data</span>
                <span className="font-mono text-slate-200">{fmtBytes(sysInfo?.databaseSizeBytes)}</span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-navy-800">
                <span className="text-slate-400 shrink-0">Total Pemakaian</span>
                <span className="font-mono text-sky-300">{fmtBytes(sysInfo?.storageUsageBytes)}</span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-navy-800">
                <span className="text-slate-400 shrink-0">Ruang Disk Tersedia</span>
                <span className="font-mono text-emerald-300">{fmtBytes(sysInfo?.totalDiskFreeBytes)}</span>
              </div>
              <div>
                <label className="label-text">Folder Backup</label>
                <div className="flex gap-2">
                  <input type="text" className="input-field font-mono text-xs" value={settings.backupDir} readOnly />
                  <button
                    type="button"
                    className="btn-secondary text-xs shrink-0"
                    onClick={async () => {
                      const dir = await window.wfaAPI.settings.selectBackupDir();
                      if (dir) setSettings({ ...settings, backupDir: dir });
                    }}
                  >
                    Pilih
                  </button>
                </div>
              </div>
              <div className="flex items-center justify-between pt-2">
                <label className="flex items-center gap-2 cursor-pointer">
                  <input type="checkbox" checked={settings.autoBackupEnabled} onChange={(e) => setSettings({ ...settings, autoBackupEnabled: e.target.checked })} />
                  <span>Backup otomatis setiap</span>
                </label>
                <div className="flex items-center gap-1.5">
                  <input type="number" min={1} max={168} className="input-field w-20 text-xs" value={settings.autoBackupIntervalHours} onChange={(e) => setSettings({ ...settings, autoBackupIntervalHours: Number(e.target.value) })} />
                  <span>jam</span>
                </div>
              </div>
            </div>

            <div className="space-y-4">
              <h3 className="text-sm font-semibold text-white">Backup &amp; Pemulihan Terenkripsi</h3>
              <p className="text-[11px] text-slate-400 leading-relaxed">
                Backup dibuat menggunakan SQLite Online Backup API (aman saat aplikasi berjalan), lalu dienkripsi dengan AES-256-GCM dan diverifikasi integritas SHA-256.
              </p>
              <div>
                <label className="label-text">Kata Sandi Backup Tambahan (Opsional, min. 6 karakter)</label>
                <input type="password" className="input-field text-xs" placeholder="Kosongkan untuk gunakan kunci Windows DPAPI" value={backupPw} onChange={(e) => setBackupPw(e.target.value)} />
              </div>
              <div className="flex flex-wrap gap-2">
                <button type="button" onClick={() => void handleCreateBackup()} className="btn-primary text-xs" disabled={saving}>
                  <Download className="w-4 h-4" />
                  <span>Buat Backup Sekarang</span>
                </button>
                <button type="button" onClick={() => void handlePickRestore()} className="btn-secondary text-xs" disabled={saving}>
                  <Upload className="w-4 h-4" />
                  <span>Pulihkan dari File Backup</span>
                </button>
              </div>
            </div>
          </div>

          <div className="surface-card overflow-hidden">
            <div className="px-5 py-3.5 border-b border-navy-700/70">
              <h3 className="text-sm font-semibold text-white">Riwayat Backup</h3>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-xs">
                <thead className="bg-navy-950/70 text-slate-400 uppercase text-[10px] tracking-wider">
                  <tr>
                    <th className="px-5 py-3 text-left">Waktu</th>
                    <th className="px-4 py-3 text-left">File</th>
                    <th className="px-4 py-3 text-left">Ukuran</th>
                    <th className="px-4 py-3 text-left">Status</th>
                    <th className="px-4 py-3 text-left">Catatan</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-navy-800">
                  {backups.length === 0 ? (
                    <tr><td colSpan={5} className="px-5 py-8 text-center text-slate-500">Belum ada backup.</td></tr>
                  ) : (
                    backups.map((b) => (
                      <tr key={b.id}>
                        <td className="px-5 py-2.5 font-mono text-slate-300">{new Date(b.createdAt).toLocaleString('id-ID')}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-200 max-w-xs truncate" title={b.filePath}>{b.filePath}</td>
                        <td className="px-4 py-2.5 font-mono text-slate-300">{fmtBytes(b.fileSizeBytes)}</td>
                        <td className="px-4 py-2.5">
                          <span className={`px-2 py-0.5 rounded-full text-[10px] font-semibold border ${b.backupStatus === 'SUCCESS' ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30' : 'bg-rose-500/15 text-rose-300 border-rose-500/30'}`}>
                            {b.backupStatus}
                          </span>
                        </td>
                        <td className="px-4 py-2.5 text-slate-400">{b.notes ?? '-'}</td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </div>
      )}

      {/* AUDIT LOG */}
      {tab === 'audit' && (
        <div className="surface-card overflow-hidden">
          <div className="px-5 py-3.5 border-b border-navy-700/70 flex items-center justify-between">
            <h3 className="text-sm font-semibold text-white">Log Aktivitas Administrator (Audit Trail)</h3>
            <button onClick={() => void loadAll()} className="btn-secondary text-xs py-1">
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Muat Ulang</span>
            </button>
          </div>
          <div className="overflow-x-auto max-h-[520px]">
            <table className="w-full text-xs">
              <thead className="bg-navy-950/90 text-slate-400 uppercase text-[10px] tracking-wider sticky top-0">
                <tr>
                  <th className="px-5 py-3 text-left">Waktu</th>
                  <th className="px-4 py-3 text-left">Admin</th>
                  <th className="px-4 py-3 text-left">Aksi</th>
                  <th className="px-4 py-3 text-left">Entitas</th>
                  <th className="px-4 py-3 text-left">Detail</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {auditLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-navy-800/30">
                    <td className="px-5 py-2.5 font-mono text-slate-400 whitespace-nowrap">{log.createdAt}</td>
                    <td className="px-4 py-2.5 text-slate-200">{log.adminUsername ?? 'SYSTEM'}</td>
                    <td className="px-4 py-2.5 font-mono text-sky-300">{log.action}</td>
                    <td className="px-4 py-2.5 text-slate-300">{log.entityType} {log.entityId ? `#${log.entityId}` : ''}</td>
                    <td className="px-4 py-2.5 font-mono text-[10px] text-slate-400 max-w-sm truncate" title={`${log.oldValue ?? ''} → ${log.newValue ?? ''}`}>
                      {log.newValue ?? log.oldValue ?? '-'}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </div>
      )}

      {/* ABOUT & LICENSES */}
      {tab === 'about' && (
        <div className="surface-card p-6 space-y-5 text-xs">
          <div>
            <h3 className="text-base font-bold text-white">Wildan Face Attendance</h3>
            <p className="text-slate-400 mt-0.5">
              Versi {sysInfo?.appVersion} • Build {sysInfo?.buildNumber} • Electron {sysInfo?.electronVersion} • {sysInfo?.platform}/{sysInfo?.arch}
            </p>
          </div>

          <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
            <div className="surface-panel p-4 space-y-1.5">
              <p className="font-semibold text-white">{sysInfo?.detectorModel.name}</p>
              <p className="text-slate-400">Lisensi: <span className="text-emerald-300 font-semibold">{sysInfo?.detectorModel.license}</span></p>
              <p className="text-[10px] font-mono text-slate-500 break-all">SHA256: {sysInfo?.detectorModel.sha256}</p>
            </div>
            <div className="surface-panel p-4 space-y-1.5">
              <p className="font-semibold text-white">{sysInfo?.recognizerModel.name}</p>
              <p className="text-slate-400">Lisensi: <span className="text-emerald-300 font-semibold">{sysInfo?.recognizerModel.license}</span></p>
              <p className="text-[10px] font-mono text-slate-500 break-all">SHA256: {sysInfo?.recognizerModel.sha256}</p>
            </div>
          </div>

          <div className="rounded-xl bg-navy-950 border border-emerald-500/25 p-4 text-[11px] text-slate-300 leading-relaxed">
            <p className="font-semibold text-emerald-300 mb-1">Pemberitahuan Privasi (UU No. 27 Tahun 2022)</p>
            <p>{PRIVACY_NOTICE_ID}</p>
          </div>

          <p className="text-[11px] text-slate-500">
            Catatan lisensi model: YuNet (MIT License, OpenCV Zoo / Shiqi Yu) dan SFace (Apache-2.0 License, OpenCV Zoo). Untuk penggunaan komersial teregulasi, organisasi disarankan meninjau asal-usul dataset pelatihan akademik hulu (CASIA-WebFace/MS1MV2) sesuai kebijakan hukum internal.
          </p>
        </div>
      )}

      {/* Restore Confirm with optional custom backup password */}
      <Modal
        open={confirmRestore}
        title="Pulihkan Basis Data dari Backup?"
        subtitle="Snapshot pengaman otomatis akan disimpan sebelum menimpa basis data aktif."
        onClose={() => {
          setConfirmRestore(false);
          setRestorePath(null);
          setRestorePw('');
        }}
        maxWidth="max-w-md"
      >
        <div className="space-y-4">
          <p className="text-xs text-slate-300 leading-relaxed break-all">
            File backup: <span className="font-mono text-sky-300">{restorePath}</span>
          </p>
          <div>
            <label className="label-text">Kata Sandi Backup (Kosongkan jika menggunakan kunci Windows DPAPI)</label>
            <input
              type="password"
              className="input-field text-xs"
              value={restorePw}
              onChange={(e) => setRestorePw(e.target.value)}
              placeholder="Opsional (min. 6 karakter jika backup ber-password)"
            />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button
              type="button"
              className="btn-secondary text-xs"
              onClick={() => {
                setConfirmRestore(false);
                setRestorePath(null);
                setRestorePw('');
              }}
              disabled={saving}
            >
              Batal
            </button>
            <button type="button" className="btn-danger text-xs" onClick={() => void handleConfirmRestore()} disabled={saving}>
              {saving ? 'Memulihkan...' : 'Ya, Pulihkan Basis Data'}
            </button>
          </div>
        </div>
      </Modal>
    </div>
  );
}
