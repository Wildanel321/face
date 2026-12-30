import { useCallback, useEffect, useState } from 'react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Cell,
  Legend,
  Pie,
  PieChart,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import {
  AlertTriangle,
  CalendarOff,
  CheckCircle2,
  Cpu,
  Database,
  HardDrive,
  LogOut,
  RefreshCw,
  UserCheck,
  Users,
  UserX,
} from 'lucide-react';
import type { DashboardData } from '@shared/types';
import { useAppStore } from '@/store/appStore';
import { StatCard, StatusBadge } from '@/components/ui';

export function DashboardPage() {
  const { cameraStatusText, notify } = useAppStore();
  const [data, setData] = useState<DashboardData | null>(null);
  const [loading, setLoading] = useState(true);
  const [chartMode, setChartMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.wfaAPI.dashboard.getData();
      setData(res);
    } catch (err) {
      notify('error', 'Gagal memuat dashboard', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [notify]);

  useEffect(() => {
    void load();
    const timer = setInterval(() => void load(), 30_000);
    return () => clearInterval(timer);
  }, [load]);

  const activeChart =
    chartMode === 'daily' ? data?.dailyChart ?? [] : chartMode === 'weekly' ? data?.weeklyChart ?? [] : data?.monthlyChart ?? [];

  const nonZeroDist = (data?.distribution ?? []).filter((d) => d.value > 0);

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Dashboard Kehadiran</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Data real-time langsung dari basis data lokal terenkripsi {data ? `• Tanggal ${data.today}` : ''}
          </p>
        </div>
        <button onClick={() => void load()} className="btn-secondary text-xs" disabled={loading}>
          <RefreshCw className={`w-3.5 h-3.5 ${loading ? 'animate-spin' : ''}`} />
          <span>Muat Ulang</span>
        </button>
      </div>

      {/* Stat Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6 gap-4">
        <StatCard
          label="Total Karyawan"
          value={data?.stats.totalEmployees ?? 0}
          sublabel={`${data?.stats.enrolledEmployees ?? 0} wajah terdaftar`}
          icon={<Users className="w-5 h-5" />}
          tone="blue"
        />
        <StatCard
          label="Hadir Hari Ini"
          value={data?.stats.presentToday ?? 0}
          sublabel="Tepat waktu & terlambat"
          icon={<UserCheck className="w-5 h-5" />}
          tone="emerald"
        />
        <StatCard
          label="Terlambat"
          value={data?.stats.lateToday ?? 0}
          sublabel="Melebihi toleransi"
          icon={<AlertTriangle className="w-5 h-5" />}
          tone="amber"
        />
        <StatCard
          label="Tidak Hadir"
          value={data?.stats.absentToday ?? 0}
          sublabel="Belum tercatat masuk"
          icon={<UserX className="w-5 h-5" />}
          tone="rose"
        />
        <StatCard
          label="Sedang Cuti/Izin"
          value={data?.stats.onLeaveToday ?? 0}
          sublabel="Cuti disetujui"
          icon={<CalendarOff className="w-5 h-5" />}
          tone="indigo"
        />
        <StatCard
          label="Sudah Pulang"
          value={data?.stats.checkedOutToday ?? 0}
          sublabel="Check-out selesai"
          icon={<LogOut className="w-5 h-5" />}
          tone="sky"
        />
      </div>

      {/* Charts Row */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 surface-card p-5">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
            <div>
              <h3 className="text-sm font-semibold text-white">Tren Kehadiran</h3>
              <p className="text-[11px] text-slate-400">Agregasi data absensi dari SQLite</p>
            </div>
            <div className="flex bg-navy-950 border border-navy-700 rounded-lg p-0.5 text-xs">
              {(['daily', 'weekly', 'monthly'] as const).map((mode) => (
                <button
                  key={mode}
                  onClick={() => setChartMode(mode)}
                  className={`px-3 py-1 rounded-md font-medium transition-colors ${
                    chartMode === mode ? 'bg-brand-600 text-white' : 'text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {mode === 'daily' ? 'Harian' : mode === 'weekly' ? 'Mingguan' : 'Bulanan'}
                </button>
              ))}
            </div>
          </div>

          <div className="h-64 w-full">
            <ResponsiveContainer width="100%" height="100%">
              <BarChart data={activeChart} margin={{ top: 8, right: 12, left: -16, bottom: 0 }}>
                <CartesianGrid strokeDasharray="3 3" stroke="#1E2C47" vertical={false} />
                <XAxis dataKey="label" tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={{ stroke: '#1E2C47' }} tickLine={false} />
                <YAxis allowDecimals={false} tick={{ fill: '#94A3B8', fontSize: 11 }} axisLine={false} tickLine={false} />
                <Tooltip
                  contentStyle={{
                    backgroundColor: '#0B1220',
                    borderColor: '#2B3D5E',
                    borderRadius: '10px',
                    fontSize: '12px',
                    color: '#F1F5F9',
                  }}
                />
                <Legend wrapperStyle={{ fontSize: '11px', color: '#CBD5E1' }} />
                <Bar dataKey="present" name="Hadir" fill="#10B981" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="late" name="Terlambat" fill="#F59E0B" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="leave" name="Cuti" fill="#38BDF8" radius={[4, 4, 0, 0]} isAnimationActive={false} />
                <Bar dataKey="absent" name="Tidak Hadir" fill="#EF4444" radius={[4, 4, 0, 0]} isAnimationActive={false} />
              </BarChart>
            </ResponsiveContainer>
          </div>
        </div>

        <div className="surface-card p-5 flex flex-col">
          <h3 className="text-sm font-semibold text-white">Distribusi Hari Ini</h3>
          <p className="text-[11px] text-slate-400 mb-3">Proporsi status karyawan aktif</p>
          <div className="flex-1 min-h-[210px] flex items-center justify-center">
            {nonZeroDist.length === 0 ? (
              <p className="text-xs text-slate-500 text-center">Belum ada transaksi absensi atau karyawan aktif hari ini.</p>
            ) : (
              <ResponsiveContainer width="100%" height={220}>
                <PieChart>
                  <Pie
                    data={nonZeroDist}
                    cx="50%"
                    cy="50%"
                    innerRadius={52}
                    outerRadius={80}
                    paddingAngle={3}
                    dataKey="value"
                    isAnimationActive={false}
                  >
                    {nonZeroDist.map((entry, idx) => (
                      <Cell key={idx} fill={entry.color} stroke="transparent" />
                    ))}
                  </Pie>
                  <Tooltip
                    contentStyle={{
                      backgroundColor: '#0B1220',
                      borderColor: '#2B3D5E',
                      borderRadius: '10px',
                      fontSize: '12px',
                    }}
                  />
                  <Legend wrapperStyle={{ fontSize: '11px' }} />
                </PieChart>
              </ResponsiveContainer>
            )}
          </div>
        </div>
      </div>

      {/* Activity + System Health */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 surface-card overflow-hidden">
          <div className="px-5 py-4 border-b border-navy-700/70">
            <h3 className="text-sm font-semibold text-white">Aktivitas Absensi Terbaru</h3>
          </div>
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-navy-950/60 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-5 py-3 text-left">Karyawan</th>
                  <th className="px-4 py-3 text-left">Tanggal</th>
                  <th className="px-4 py-3 text-left">Masuk</th>
                  <th className="px-4 py-3 text-left">Pulang</th>
                  <th className="px-4 py-3 text-left">Status</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {(data?.recentActivity ?? []).length === 0 ? (
                  <tr>
                    <td colSpan={5} className="px-5 py-8 text-center text-slate-500">
                      Belum ada aktivitas absensi yang tercatat.
                    </td>
                  </tr>
                ) : (
                  (data?.recentActivity ?? []).map((row) => (
                    <tr key={row.id} className="hover:bg-navy-800/40 transition-colors">
                      <td className="px-5 py-3">
                        <p className="font-semibold text-slate-100">{row.fullName}</p>
                        <p className="text-[11px] text-slate-500">{row.employeeCode} • {row.department}</p>
                      </td>
                      <td className="px-4 py-3 tabular-nums text-slate-300">{row.workDate}</td>
                      <td className="px-4 py-3 tabular-nums font-mono text-emerald-300">{row.checkIn ?? '-'}</td>
                      <td className="px-4 py-3 tabular-nums font-mono text-sky-300">{row.checkOut ?? '-'}</td>
                      <td className="px-4 py-3">
                        <StatusBadge status={row.status} />
                      </td>
                    </tr>
                  ))
                )}
              </tbody>
            </table>
          </div>
        </div>

        {/* System Status */}
        <div className="surface-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Status Sistem Lokal</h3>
          <div className="space-y-3 text-xs">
            <div className="flex items-center justify-between py-2 border-b border-navy-800">
              <span className="text-slate-400 flex items-center gap-2"><CheckCircle2 className="w-4 h-4 text-sky-400" /> Status Kamera</span>
              <span className="font-medium text-slate-200">{cameraStatusText}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-navy-800">
              <span className="text-slate-400 flex items-center gap-2"><Database className="w-4 h-4 text-emerald-400" /> Basis Data SQLite</span>
              <span className={`font-semibold ${data?.system.databaseStatus === 'OK' ? 'text-emerald-300' : 'text-rose-300'}`}>
                {data?.system.databaseStatus === 'OK' ? 'Terenkripsi & Sehat' : 'Perlu Pemeriksaan'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-navy-800">
              <span className="text-slate-400 flex items-center gap-2"><Cpu className="w-4 h-4 text-indigo-400" /> Mesin AI Lokal</span>
              <span className={`font-semibold ${data?.system.modelsLoaded ? 'text-emerald-300' : 'text-amber-300'}`}>
                {data?.system.modelsLoaded ? 'ONNX Siap' : 'Menginisialisasi'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-navy-800">
              <span className="text-slate-400">Template Wajah Aktif</span>
              <span className="font-semibold text-white tabular-nums">{data?.system.activeTemplates ?? 0}</span>
            </div>
            <div className="flex items-center justify-between py-2 border-b border-navy-800">
              <span className="text-slate-400 flex items-center gap-2"><HardDrive className="w-4 h-4 text-slate-400" /> Backup Terakhir</span>
              <span className="font-medium text-slate-200 tabular-nums">
                {data?.system.lastBackupAt ? new Date(data.system.lastBackupAt).toLocaleString('id-ID') : 'Belum pernah'}
              </span>
            </div>
            <div className="flex items-center justify-between py-2">
              <span className="text-slate-400">Versi Aplikasi</span>
              <span className="font-mono font-semibold text-brand-cyan">v{data?.system.appVersion ?? '1.0.0'}</span>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
