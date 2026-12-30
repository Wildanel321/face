import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, History, Search } from 'lucide-react';
import type { AttendanceRecord, AttendanceStatus } from '@shared/types';
import { useAppStore } from '@/store/appStore';
import { EmptyState, Modal, StatusBadge } from '@/components/ui';

function todayStr() {
  return new Date().toISOString().slice(0, 10);
}
function offsetDate(days: number) {
  const d = new Date();
  d.setDate(d.getDate() + days);
  return d.toISOString().slice(0, 10);
}

export function AttendanceHistoryPage() {
  const { notify } = useAppStore();
  const [records, setRecords] = useState<AttendanceRecord[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [viewMode, setViewMode] = useState<'daily' | 'weekly' | 'monthly'>('daily');
  const [startDate, setStartDate] = useState(todayStr());
  const [endDate, setEndDate] = useState(todayStr());
  const [department, setDepartment] = useState('');
  const [status, setStatus] = useState<AttendanceStatus | ''>('');
  const [search, setSearch] = useState('');
  const [loading, setLoading] = useState(true);

  const [editing, setEditing] = useState<AttendanceRecord | null>(null);
  const [corrCheckIn, setCorrCheckIn] = useState('');
  const [corrCheckOut, setCorrCheckOut] = useState('');
  const [corrStatus, setCorrStatus] = useState<AttendanceStatus>('PRESENT');
  const [corrLate, setCorrLate] = useState(0);
  const [corrReason, setCorrReason] = useState('');
  const [saving, setSaving] = useState(false);

  const applyViewMode = (mode: 'daily' | 'weekly' | 'monthly') => {
    setViewMode(mode);
    const today = todayStr();
    if (mode === 'daily') {
      setStartDate(today);
      setEndDate(today);
    } else if (mode === 'weekly') {
      setStartDate(offsetDate(-6));
      setEndDate(today);
    } else {
      setStartDate(offsetDate(-29));
      setEndDate(today);
    }
  };

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, depts] = await Promise.all([
        window.wfaAPI.attendance.list({
          startDate: startDate || undefined,
          endDate: endDate || undefined,
          department: department || undefined,
          status: status || undefined,
          search: search || undefined,
          limit: 500,
        }),
        window.wfaAPI.employees.departments(),
      ]);
      setRecords(list);
      setDepartments(depts);
    } catch (err) {
      notify('error', 'Gagal memuat riwayat', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [department, endDate, notify, search, startDate, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCorrection = (rec: AttendanceRecord) => {
    setEditing(rec);
    setCorrCheckIn(rec.checkIn ?? '');
    setCorrCheckOut(rec.checkOut ?? '');
    setCorrStatus(rec.status);
    setCorrLate(rec.lateMinutes);
    setCorrReason('');
  };

  const submitCorrection = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editing) return;
    setSaving(true);
    try {
      await window.wfaAPI.attendance.correct({
        id: editing.id,
        checkIn: corrCheckIn.trim() ? corrCheckIn.trim() : null,
        checkOut: corrCheckOut.trim() ? corrCheckOut.trim() : null,
        status: corrStatus,
        lateMinutes: Number(corrLate) || 0,
        reason: corrReason.trim(),
      });
      notify('success', 'Koreksi Tercatat', 'Perubahan telah disimpan dan dicatat dalam audit log.');
      setEditing(null);
      void load();
    } catch (err) {
      notify('error', 'Koreksi gagal', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Riwayat Absensi</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Setiap koreksi manual wajib menyertakan alasan dan dicatat secara otomatis ke audit log
          </p>
        </div>

        <div className="flex bg-navy-900 border border-navy-700 rounded-lg p-0.5 text-xs">
          {(['daily', 'weekly', 'monthly'] as const).map((m) => (
            <button
              key={m}
              onClick={() => applyViewMode(m)}
              className={`px-3 py-1.5 rounded-md font-medium transition-colors ${
                viewMode === m ? 'bg-brand-600 text-white' : 'text-slate-400 hover:text-slate-200'
              }`}
            >
              {m === 'daily' ? 'Harian' : m === 'weekly' ? 'Mingguan' : 'Bulanan'}
            </button>
          ))}
        </div>
      </div>

      {/* Filters */}
      <div className="surface-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[200px]">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            className="input-field pl-9 text-xs"
            placeholder="Cari nama atau NIP..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <input type="date" className="input-field text-xs w-36" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        <span className="text-slate-500 text-xs">s.d.</span>
        <input type="date" className="input-field text-xs w-36" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        <select className="input-field text-xs w-40" value={department} onChange={(e) => setDepartment(e.target.value)}>
          <option value="">Semua Dept</option>
          {departments.map((d) => <option key={d} value={d}>{d}</option>)}
        </select>
        <select className="input-field text-xs w-36" value={status} onChange={(e) => setStatus(e.target.value as AttendanceStatus | '')}>
          <option value="">Semua Status</option>
          <option value="PRESENT">Hadir</option>
          <option value="LATE">Terlambat</option>
          <option value="ABSENT">Tidak Hadir</option>
          <option value="SICK">Sakit</option>
          <option value="LEAVE">Cuti</option>
        </select>
      </div>

      <div className="surface-card overflow-hidden">
        {records.length === 0 && !loading ? (
          <EmptyState
            icon={<History className="w-6 h-6" />}
            title="Tidak Ada Riwayat"
            description="Tidak ditemukan transaksi absensi untuk filter yang dipilih."
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-navy-950/70 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-5 py-3 text-left">Tanggal</th>
                  <th className="px-4 py-3 text-left">Karyawan</th>
                  <th className="px-4 py-3 text-left">Masuk</th>
                  <th className="px-4 py-3 text-left">Pulang</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-4 py-3 text-left">Terlambat</th>
                  <th className="px-4 py-3 text-left">Metode</th>
                  <th className="px-4 py-3 text-left">Catatan</th>
                  <th className="px-5 py-3 text-right">Koreksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {records.map((r) => (
                  <tr key={r.id} className="hover:bg-navy-800/40 transition-colors">
                    <td className="px-5 py-3 font-mono tabular-nums text-slate-300">{r.workDate}</td>
                    <td className="px-4 py-3">
                      <p className="font-semibold text-white">{r.fullName}</p>
                      <p className="text-[10px] text-slate-500">{r.employeeCode} • {r.department}</p>
                    </td>
                    <td className="px-4 py-3 font-mono text-emerald-300">{r.checkIn ?? '-'}</td>
                    <td className="px-4 py-3 font-mono text-sky-300">{r.checkOut ?? '-'}</td>
                    <td className="px-4 py-3"><StatusBadge status={r.status} /></td>
                    <td className="px-4 py-3 tabular-nums text-slate-300">{r.lateMinutes > 0 ? `${r.lateMinutes} mnt` : '-'}</td>
                    <td className="px-4 py-3 font-mono text-[10px] text-slate-400">{r.verificationMethod}</td>
                    <td className="px-4 py-3 text-slate-400 max-w-[180px] truncate" title={r.notes ?? ''}>{r.notes ?? '-'}</td>
                    <td className="px-5 py-3 text-right">
                      <button
                        onClick={() => openCorrection(r)}
                        className="p-1.5 rounded-lg bg-navy-800 hover:bg-navy-700 text-slate-300 border border-navy-600"
                        title="Koreksi Manual (Teraudit)"
                      >
                        <Edit2 className="w-3.5 h-3.5" />
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {/* Correction Modal */}
      <Modal
        open={Boolean(editing)}
        onClose={() => setEditing(null)}
        title="Koreksi Manual Absensi"
        subtitle={editing ? `${editing.fullName} • ${editing.workDate} (Tercatat di audit log)` : undefined}
        maxWidth="max-w-md"
      >
        <form onSubmit={submitCorrection} className="space-y-4">
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Jam Masuk (HH:MM:SS)</label>
              <input type="text" className="input-field font-mono" value={corrCheckIn} onChange={(e) => setCorrCheckIn(e.target.value)} placeholder="08:00:00" />
            </div>
            <div>
              <label className="label-text">Jam Pulang (HH:MM:SS)</label>
              <input type="text" className="input-field font-mono" value={corrCheckOut} onChange={(e) => setCorrCheckOut(e.target.value)} placeholder="17:00:00" />
            </div>
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Status</label>
              <select className="input-field" value={corrStatus} onChange={(e) => setCorrStatus(e.target.value as AttendanceStatus)}>
                <option value="PRESENT">Hadir</option>
                <option value="LATE">Terlambat</option>
                <option value="ABSENT">Tidak Hadir</option>
                <option value="SICK">Sakit</option>
                <option value="LEAVE">Cuti</option>
                <option value="HOLIDAY">Libur</option>
              </select>
            </div>
            <div>
              <label className="label-text">Menit Terlambat</label>
              <input type="number" min={0} className="input-field tabular-nums" value={corrLate} onChange={(e) => setCorrLate(Number(e.target.value))} />
            </div>
          </div>

          <div>
            <label className="label-text">Alasan Koreksi (Wajib, min. 5 karakter) *</label>
            <textarea
              className="input-field min-h-[80px]"
              value={corrReason}
              onChange={(e) => setCorrReason(e.target.value)}
              placeholder="Contoh: Kamera mengalami gangguan saat jam masuk, dikonfirmasi oleh supervisor."
              required
              minLength={5}
            />
          </div>

          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs" onClick={() => setEditing(null)}>Batal</button>
            <button type="submit" className="btn-primary text-xs" disabled={saving}>
              {saving ? 'Menyimpan...' : 'Simpan Koreksi'}
            </button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
