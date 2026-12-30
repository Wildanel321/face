import { useEffect, useState } from 'react';
import { NavLink, Outlet, useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  CalendarOff,
  Camera,
  Cpu,
  FileBarChart2,
  History,
  LayoutDashboard,
  LogOut,
  ScanFace,
  Settings,
  ShieldCheck,
  Users,
  Volume2,
  VolumeX,
} from 'lucide-react';
import { useAppStore } from '@/store/appStore';
import { Logo } from './Logo';
import { isVoiceEnabled, setVoiceEnabled, subscribeVoiceSettings } from '@/utils/voiceFeedback';

const NAV_ITEMS = [
  { to: '/', label: 'Dashboard', icon: LayoutDashboard, end: true },
  { to: '/attendance', label: 'Absensi Wajah', icon: ScanFace },
  { to: '/employees', label: 'Karyawan', icon: Users },
  { to: '/history', label: 'Riwayat Absensi', icon: History },
  { to: '/schedules', label: 'Jadwal Kerja', icon: CalendarClock },
  { to: '/leave', label: 'Manajemen Cuti', icon: CalendarOff },
  { to: '/reports', label: 'Laporan', icon: FileBarChart2 },
  { to: '/settings', label: 'Pengaturan', icon: Settings },
];

export function Layout() {
  const { auth, kioskConfig, cameraActive, cameraStatusText, setAuth, notify } = useAppStore();
  const navigate = useNavigate();
  const [now, setNow] = useState(() => new Date());
  const [voiceOn, setVoiceOn] = useState(() => isVoiceEnabled());

  useEffect(() => {
    return subscribeVoiceSettings(() => setVoiceOn(isVoiceEnabled()));
  }, []);

  useEffect(() => {
    const t = setInterval(() => setNow(new Date()), 1000);
    return () => clearInterval(t);
  }, []);

  // Periodic session validity check
  useEffect(() => {
    const t = setInterval(async () => {
      try {
        const next = await window.wfaAPI.auth.getState();
        if (!next.authenticated) {
          setAuth(next);
          notify('warning', 'Sesi berakhir', 'Silakan login kembali untuk melanjutkan.');
          navigate('/login');
        }
      } catch {
        // ignore transient errors
      }
    }, 60_000);
    return () => clearInterval(t);
  }, [navigate, notify, setAuth]);

  const handleLogout = async () => {
    const next = await window.wfaAPI.auth.logout();
    setAuth(next);
    notify('info', 'Berhasil keluar', 'Sesi administrator telah ditutup.');
    navigate('/login');
  };

  const formattedDate = now.toLocaleDateString('id-ID', {
    weekday: 'long',
    day: '2-digit',
    month: 'long',
    year: 'numeric',
  });
  const formattedTime = now.toLocaleTimeString('id-ID', {
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
  });

  return (
    <div className="flex h-screen w-screen bg-navy-950 text-slate-100 overflow-hidden">
      {/* Sidebar */}
      <aside className="w-64 shrink-0 bg-navy-900 border-r border-navy-700/80 flex flex-col">
        <div className="px-5 py-4 border-b border-navy-700/70 flex items-center gap-3">
          <Logo size={36} />
          <div className="min-w-0">
            <h1 className="text-sm font-bold tracking-wide text-white truncate">WILDAN</h1>
            <p className="text-[10px] font-medium tracking-widest text-brand-cyan uppercase truncate">
              Face Attendance
            </p>
          </div>
        </div>

        <nav className="flex-1 overflow-y-auto py-4 px-3 space-y-1">
          {NAV_ITEMS.map(({ to, label, icon: Icon, end }) => (
            <NavLink
              key={to}
              to={to}
              end={end}
              className={({ isActive }) =>
                `flex items-center gap-3 px-3.5 py-2.5 rounded-xl text-sm font-medium transition-all ${
                  isActive
                    ? 'bg-brand-600/20 text-brand-cyan border border-brand-500/35 shadow-sm'
                    : 'text-slate-400 hover:text-slate-100 hover:bg-navy-800/80 border border-transparent'
                }`
              }
            >
              <Icon className="w-4 h-4 shrink-0" />
              <span className="truncate">{label}</span>
            </NavLink>
          ))}
        </nav>

        <div className="p-3 border-t border-navy-700/70 space-y-2">
          <div className="rounded-xl bg-navy-950/70 border border-navy-700/60 p-3 text-[11px] space-y-1.5">
            <div className="flex items-center justify-between text-slate-400">
              <span className="flex items-center gap-1.5">
                <ShieldCheck className="w-3.5 h-3.5 text-emerald-400" />
                Enkripsi
              </span>
              <span className="text-emerald-300 font-semibold">SQLCipher</span>
            </div>
            <div className="flex items-center justify-between text-slate-400">
              <span className="flex items-center gap-1.5">
                <Cpu className="w-3.5 h-3.5 text-sky-400" />
                Mode AI
              </span>
              <span className="text-sky-300 font-semibold">
                {kioskConfig?.modelsLoaded ? 'Lokal Siap' : 'Memuat...'}
              </span>
            </div>
          </div>

          <button
            onClick={handleLogout}
            className="w-full flex items-center justify-center gap-2 px-3 py-2 rounded-xl text-xs font-medium text-slate-300 hover:text-rose-300 hover:bg-rose-500/10 border border-navy-700/70 transition-colors"
          >
            <LogOut className="w-3.5 h-3.5" />
            <span>Keluar Administrator</span>
          </button>
        </div>
      </aside>

      {/* Main Content */}
      <div className="flex-1 flex flex-col min-w-0 overflow-hidden">
        {/* Top Header */}
        <header className="h-16 shrink-0 bg-navy-900 border-b border-navy-700/80 px-6 flex items-center justify-between gap-4">
          <div className="flex items-center gap-3 min-w-0">
            <div className="text-xs text-slate-400 capitalize truncate">{formattedDate}</div>
            <span className="text-navy-600">|</span>
            <div className="text-sm font-semibold text-white tabular-nums font-mono">{formattedTime}</div>
          </div>

          <div className="flex items-center gap-3 shrink-0">
            {/* Voice Mute/Unmute Toggle */}
            <button
              type="button"
              onClick={() => setVoiceEnabled(!voiceOn)}
              className={`p-2 rounded-full border transition-colors ${
                voiceOn
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30 hover:bg-emerald-500/20'
                  : 'bg-navy-800 text-slate-500 border-navy-700 hover:text-slate-200'
              }`}
              title={voiceOn ? 'Suara aktif (klik untuk senyapkan)' : 'Suara senyap (klik untuk aktifkan)'}
              aria-label={voiceOn ? 'Matikan suara' : 'Aktifkan suara'}
            >
              {voiceOn ? <Volume2 className="w-3.5 h-3.5" /> : <VolumeX className="w-3.5 h-3.5" />}
            </button>

            {/* Camera Status Pill */}
            <div
              className={`flex items-center gap-2 px-3 py-1.5 rounded-full text-xs border ${
                cameraActive
                  ? 'bg-emerald-500/10 text-emerald-300 border-emerald-500/30'
                  : 'bg-navy-800 text-slate-400 border-navy-700'
              }`}
            >
              <Camera className="w-3.5 h-3.5" />
              <span className="font-medium">{cameraStatusText}</span>
            </div>

            {/* System Offline Pill */}
            <div className="hidden lg:flex items-center gap-1.5 px-3 py-1.5 rounded-full text-xs bg-sky-500/10 text-sky-300 border border-sky-500/25">
              <span className="w-1.5 h-1.5 rounded-full bg-sky-400" />
              <span>Offline-First</span>
            </div>

            {/* Admin Profile */}
            <div className="flex items-center gap-2.5 pl-3 border-l border-navy-700/80">
              <div className="w-8 h-8 rounded-full bg-brand-600/25 border border-brand-500/40 flex items-center justify-center text-xs font-bold text-brand-cyan uppercase">
                {(auth?.admin?.username ?? 'A').slice(0, 2)}
              </div>
              <div className="leading-tight hidden sm:block">
                <p className="text-xs font-semibold text-white">{auth?.admin?.username ?? 'Admin'}</p>
                <p className="text-[10px] text-slate-400">Administrator</p>
              </div>
            </div>
          </div>
        </header>

        {/* Active Page */}
        <main className="flex-1 overflow-y-auto p-6 bg-navy-950">
          <Outlet />
        </main>
      </div>
    </div>
  );
}
