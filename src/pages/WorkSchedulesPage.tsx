import React, { useCallback, useEffect, useState } from 'react';
import { CalendarClock, Plus, Trash2 } from 'lucide-react';
import type { Employee, EmployeeScheduleAssignment, Holiday, WorkSchedule } from '@shared/types';
import { useAppStore } from '@/store/appStore';
import { Modal } from '@/components/ui';

const DAY_LABELS = [
  { id: 1, label: 'Sen' },
  { id: 2, label: 'Sel' },
  { id: 3, label: 'Rab' },
  { id: 4, label: 'Kam' },
  { id: 5, label: 'Jum' },
  { id: 6, label: 'Sab' },
  { id: 7, label: 'Min' },
];

export function WorkSchedulesPage() {
  const { notify } = useAppStore();
  const [schedules, setSchedules] = useState<WorkSchedule[]>([]);
  const [assignments, setAssignments] = useState<EmployeeScheduleAssignment[]>([]);
  const [holidays, setHolidays] = useState<Holiday[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);

  const [schedModal, setSchedModal] = useState(false);
  const [sName, setSName] = useState('');
  const [sStart, setSStart] = useState('08:00');
  const [sEnd, setSEnd] = useState('17:00');
  const [sBreakStart, setSBreakStart] = useState('12:00');
  const [sBreakEnd, setSBreakEnd] = useState('13:00');
  const [sTol, setSTol] = useState(15);
  const [sDays, setSDays] = useState<number[]>([1, 2, 3, 4, 5]);
  const [sDefault, setSDefault] = useState(false);

  const [assignEmpId, setAssignEmpId] = useState('');
  const [assignSchedId, setAssignSchedId] = useState('');
  const [assignFrom, setAssignFrom] = useState(new Date().toISOString().slice(0, 10));

  const [holDate, setHolDate] = useState('');
  const [holName, setHolName] = useState('');

  const load = useCallback(async () => {
    try {
      const [sc, asg, hol, emps] = await Promise.all([
        window.wfaAPI.schedules.list(),
        window.wfaAPI.schedules.listAssignments(),
        window.wfaAPI.holidays.list(),
        window.wfaAPI.employees.list({ status: 'ACTIVE' }),
      ]);
      setSchedules(sc);
      setAssignments(asg);
      setHolidays(hol);
      setEmployees(emps);
    } catch (err) {
      notify('error', 'Gagal memuat jadwal', err instanceof Error ? err.message : undefined);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const toggleDay = (id: number) => {
    setSDays((prev) => (prev.includes(id) ? prev.filter((d) => d !== id) : [...prev, id].sort()));
  };

  const handleCreateSchedule = async (e: React.FormEvent) => {
    e.preventDefault();
    if (sDays.length === 0) {
      notify('warning', 'Pilih minimal 1 hari kerja.');
      return;
    }
    try {
      await window.wfaAPI.schedules.create({
        name: sName.trim(),
        startTime: sStart,
        endTime: sEnd,
        breakStart: sBreakStart || null,
        breakEnd: sBreakEnd || null,
        lateTolerance: Number(sTol) || 0,
        workingDays: sDays,
        isDefault: sDefault,
      });
      notify('success', 'Jadwal Kerja Dibuat', sName);
      setSchedModal(false);
      setSName('');
      void load();
    } catch (err) {
      notify('error', 'Gagal membuat jadwal', err instanceof Error ? err.message : undefined);
    }
  };

  const handleAssign = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!assignEmpId || !assignSchedId) return;
    try {
      await window.wfaAPI.schedules.assign({
        employeeId: Number(assignEmpId),
        scheduleId: Number(assignSchedId),
        effectiveFrom: assignFrom,
      });
      notify('success', 'Penugasan Shift Disimpan');
      setAssignEmpId('');
      void load();
    } catch (err) {
      notify('error', 'Gagal menugaskan jadwal', err instanceof Error ? err.message : undefined);
    }
  };

  const handleAddHoliday = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!holDate || !holName.trim()) return;
    try {
      await window.wfaAPI.holidays.create({ holidayDate: holDate, name: holName.trim(), description: null });
      notify('success', 'Hari Libur Ditambahkan', holName);
      setHolDate('');
      setHolName('');
      void load();
    } catch (err) {
      notify('error', 'Gagal menambah hari libur', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-6">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Jadwal Kerja &amp; Hari Libur</h2>
          <p className="text-xs text-slate-400 mt-0.5">Atur shift kerja, toleransi keterlambatan, dan kalender libur nasional</p>
        </div>
        <button onClick={() => setSchedModal(true)} className="btn-primary text-xs">
          <Plus className="w-4 h-4" />
          <span>Tambah Jadwal</span>
        </button>
      </div>

      {/* Schedule cards */}
      <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
        {schedules.map((sc) => (
          <div key={sc.id} className="surface-card p-5 space-y-3">
            <div className="flex items-start justify-between">
              <div>
                <h3 className="text-sm font-semibold text-white flex items-center gap-2">
                  <CalendarClock className="w-4 h-4 text-brand-cyan" />
                  <span>{sc.name}</span>
                </h3>
                {sc.isDefault && (
                  <span className="inline-block mt-1 text-[10px] font-semibold px-2 py-0.5 rounded-full bg-brand-600/20 text-brand-cyan border border-brand-500/30">
                    Default
                  </span>
                )}
              </div>
              {!sc.isDefault && (
                <button
                  onClick={async () => {
                    await window.wfaAPI.schedules.delete(sc.id);
                    notify('info', 'Jadwal dihapus');
                    void load();
                  }}
                  className="p-1.5 rounded-lg text-rose-400 hover:bg-rose-500/15"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
            </div>

            <div className="text-xs space-y-1.5 text-slate-300">
              <div className="flex justify-between">
                <span className="text-slate-400">Jam Kerja</span>
                <span className="font-mono font-semibold text-white">{sc.startTime} – {sc.endTime}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Istirahat</span>
                <span className="font-mono">{sc.breakStart && sc.breakEnd ? `${sc.breakStart} – ${sc.breakEnd}` : '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Toleransi Terlambat</span>
                <span className="font-mono text-amber-300">{sc.lateTolerance} menit</span>
              </div>
            </div>

            <div className="flex flex-wrap gap-1 pt-2 border-t border-navy-800">
              {DAY_LABELS.map((d) => (
                <span
                  key={d.id}
                  className={`px-2 py-0.5 rounded text-[10px] font-semibold ${
                    sc.workingDays.includes(d.id)
                      ? 'bg-emerald-500/15 text-emerald-300 border border-emerald-500/25'
                      : 'bg-navy-950 text-slate-600 border border-navy-800'
                  }`}
                >
                  {d.label}
                </span>
              ))}
            </div>
          </div>
        ))}
      </div>

      {/* Shift assignments & Holidays */}
      <div className="grid grid-cols-1 xl:grid-cols-2 gap-5">
        <div className="surface-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Penugasan Jadwal Khusus Karyawan</h3>
          <form onSubmit={handleAssign} className="grid grid-cols-1 sm:grid-cols-4 gap-2">
            <select className="input-field text-xs" value={assignEmpId} onChange={(e) => setAssignEmpId(e.target.value)} required>
              <option value="">Karyawan...</option>
              {employees.map((e) => <option key={e.id} value={e.id}>{e.fullName}</option>)}
            </select>
            <select className="input-field text-xs" value={assignSchedId} onChange={(e) => setAssignSchedId(e.target.value)} required>
              <option value="">Jadwal...</option>
              {schedules.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
            <input type="date" className="input-field text-xs" value={assignFrom} onChange={(e) => setAssignFrom(e.target.value)} required />
            <button type="submit" className="btn-primary text-xs">Tugaskan</button>
          </form>

          <div className="divide-y divide-navy-800 max-h-60 overflow-y-auto text-xs">
            {assignments.length === 0 ? (
              <p className="py-6 text-center text-slate-500">Semua karyawan saat ini mengikuti jadwal default.</p>
            ) : (
              assignments.map((a) => (
                <div key={a.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-white">{a.fullName}</p>
                    <p className="text-[11px] text-slate-400">{a.scheduleName} • mulai {a.effectiveFrom}</p>
                  </div>
                  <button
                    onClick={async () => {
                      await window.wfaAPI.schedules.deleteAssignment(a.id);
                      void load();
                    }}
                    className="p-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>

        <div className="surface-card p-5 space-y-4">
          <h3 className="text-sm font-semibold text-white">Kalender Hari Libur</h3>
          <form onSubmit={handleAddHoliday} className="flex flex-wrap gap-2">
            <input type="date" className="input-field text-xs w-40" value={holDate} onChange={(e) => setHolDate(e.target.value)} required />
            <input type="text" className="input-field text-xs flex-1 min-w-[140px]" placeholder="Nama hari libur" value={holName} onChange={(e) => setHolName(e.target.value)} required />
            <button type="submit" className="btn-primary text-xs">Tambah</button>
          </form>
          <div className="divide-y divide-navy-800 max-h-60 overflow-y-auto text-xs">
            {holidays.length === 0 ? (
              <p className="py-6 text-center text-slate-500">Belum ada hari libur terdaftar.</p>
            ) : (
              holidays.map((h) => (
                <div key={h.id} className="py-2.5 flex items-center justify-between gap-2">
                  <div>
                    <p className="font-semibold text-white">{h.name}</p>
                    <p className="text-[11px] font-mono text-sky-300">{h.holidayDate}</p>
                  </div>
                  <button
                    onClick={async () => {
                      await window.wfaAPI.holidays.delete(h.id);
                      void load();
                    }}
                    className="p-1.5 text-rose-400 hover:bg-rose-500/10 rounded-lg"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              ))
            )}
          </div>
        </div>
      </div>

      {/* Add Schedule Modal */}
      <Modal open={schedModal} onClose={() => setSchedModal(false)} title="Tambah Jadwal Kerja Baru">
        <form onSubmit={handleCreateSchedule} className="space-y-4">
          <div>
            <label className="label-text">Nama Jadwal *</label>
            <input type="text" className="input-field" value={sName} onChange={(e) => setSName(e.target.value)} placeholder="Shift Pagi" required />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Jam Masuk *</label>
              <input type="time" className="input-field" value={sStart} onChange={(e) => setSStart(e.target.value)} required />
            </div>
            <div>
              <label className="label-text">Jam Pulang *</label>
              <input type="time" className="input-field" value={sEnd} onChange={(e) => setSEnd(e.target.value)} required />
            </div>
          </div>
          <div className="grid grid-cols-3 gap-3">
            <div>
              <label className="label-text">Mulai Istirahat</label>
              <input type="time" className="input-field" value={sBreakStart} onChange={(e) => setSBreakStart(e.target.value)} />
            </div>
            <div>
              <label className="label-text">Selesai Istirahat</label>
              <input type="time" className="input-field" value={sBreakEnd} onChange={(e) => setSBreakEnd(e.target.value)} />
            </div>
            <div>
              <label className="label-text">Toleransi (mnt)</label>
              <input type="number" min={0} className="input-field" value={sTol} onChange={(e) => setSTol(Number(e.target.value))} />
            </div>
          </div>
          <div>
            <label className="label-text">Hari Kerja</label>
            <div className="flex flex-wrap gap-1.5">
              {DAY_LABELS.map((d) => (
                <button
                  type="button"
                  key={d.id}
                  onClick={() => toggleDay(d.id)}
                  className={`px-3 py-1.5 rounded-lg text-xs font-semibold border transition-colors ${
                    sDays.includes(d.id)
                      ? 'bg-brand-600/25 text-brand-cyan border-brand-500/40'
                      : 'bg-navy-950 text-slate-500 border-navy-700'
                  }`}
                >
                  {d.label}
                </button>
              ))}
            </div>
          </div>
          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input type="checkbox" checked={sDefault} onChange={(e) => setSDefault(e.target.checked)} />
            <span>Jadikan jadwal kerja default</span>
          </label>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs" onClick={() => setSchedModal(false)}>Batal</button>
            <button type="submit" className="btn-primary text-xs">Simpan Jadwal</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
