import React, { useCallback, useEffect, useState } from 'react';
import { CalendarOff, Check, Plus, Trash2, X } from 'lucide-react';
import type { Employee, LeaveRequest, LeaveType } from '@shared/types';
import { useAppStore } from '@/store/appStore';
import { EmptyState, Modal } from '@/components/ui';

const LEAVE_LABELS: Record<LeaveType, string> = {
  SICK: 'Sakit',
  PERSONAL: 'Cuti Pribadi',
  OFFICIAL_DUTY: 'Dinas Luar',
  OTHER: 'Izin Resmi Lainnya',
};

export function LeaveManagementPage() {
  const { notify } = useAppStore();
  const [leaves, setLeaves] = useState<LeaveRequest[]>([]);
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [open, setOpen] = useState(false);

  const [employeeId, setEmployeeId] = useState('');
  const [leaveType, setLeaveType] = useState<LeaveType>('SICK');
  const [startDate, setStartDate] = useState(new Date().toISOString().slice(0, 10));
  const [endDate, setEndDate] = useState(new Date().toISOString().slice(0, 10));
  const [reason, setReason] = useState('');
  const [adminNotes, setAdminNotes] = useState('');
  const [attachmentName, setAttachmentName] = useState<string | null>(null);
  const [attachmentBase64, setAttachmentBase64] = useState<string | null>(null);

  const load = useCallback(async () => {
    try {
      const [lv, emps] = await Promise.all([
        window.wfaAPI.leave.list(),
        window.wfaAPI.employees.list({ status: 'ACTIVE' }),
      ]);
      setLeaves(lv);
      setEmployees(emps);
    } catch (err) {
      notify('error', 'Gagal memuat data cuti', err instanceof Error ? err.message : undefined);
    }
  }, [notify]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 3 * 1024 * 1024) {
      notify('warning', 'Lampiran terlalu besar', 'Maksimal 3 MB.');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => {
      const res = String(reader.result);
      const b64 = res.includes(',') ? res.split(',')[1] : res;
      setAttachmentName(file.name);
      setAttachmentBase64(b64);
    };
    reader.readAsDataURL(file);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await window.wfaAPI.leave.create({
        employeeId: Number(employeeId),
        leaveType,
        startDate,
        endDate,
        reason: reason.trim(),
        adminNotes: adminNotes.trim() || null,
        attachmentName,
        attachmentBase64,
      });
      notify('success', 'Pengajuan Cuti Dicatat');
      setOpen(false);
      setReason('');
      setAdminNotes('');
      setAttachmentName(null);
      setAttachmentBase64(null);
      void load();
    } catch (err) {
      notify('error', 'Gagal menyimpan cuti', err instanceof Error ? err.message : undefined);
    }
  };

  const updateStatus = async (id: number, status: 'APPROVED' | 'REJECTED') => {
    try {
      await window.wfaAPI.leave.update(id, { approvalStatus: status });
      notify('success', status === 'APPROVED' ? 'Cuti Disetujui' : 'Cuti Ditolak');
      void load();
    } catch (err) {
      notify('error', 'Gagal memperbarui status', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Manajemen Cuti &amp; Izin</h2>
          <p className="text-xs text-slate-400 mt-0.5">Kelola sakit, cuti pribadi, dinas luar, dan ketidakhadiran resmi</p>
        </div>
        <button onClick={() => setOpen(true)} className="btn-primary text-xs">
          <Plus className="w-4 h-4" />
          <span>Catat Cuti / Izin</span>
        </button>
      </div>

      <div className="surface-card overflow-hidden">
        {leaves.length === 0 ? (
          <EmptyState
            icon={<CalendarOff className="w-6 h-6" />}
            title="Belum Ada Data Cuti"
            description="Catatan sakit, izin, dan dinas luar karyawan akan tampil di sini."
            action={<button onClick={() => setOpen(true)} className="btn-primary text-xs">Tambah Catatan Cuti</button>}
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-navy-950/70 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-5 py-3 text-left">Karyawan</th>
                  <th className="px-4 py-3 text-left">Kategori</th>
                  <th className="px-4 py-3 text-left">Periode</th>
                  <th className="px-4 py-3 text-left">Alasan</th>
                  <th className="px-4 py-3 text-left">Lampiran</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {leaves.map((l) => (
                  <tr key={l.id} className="hover:bg-navy-800/40">
                    <td className="px-5 py-3">
                      <p className="font-semibold text-white">{l.fullName}</p>
                      <p className="text-[10px] text-slate-500">{l.employeeCode} • {l.department}</p>
                    </td>
                    <td className="px-4 py-3 text-slate-200">{LEAVE_LABELS[l.leaveType]}</td>
                    <td className="px-4 py-3 font-mono text-slate-300">{l.startDate} s.d. {l.endDate}</td>
                    <td className="px-4 py-3 text-slate-300 max-w-[200px] truncate" title={l.reason}>{l.reason}</td>
                    <td className="px-4 py-3 text-slate-400">{l.attachmentName ?? '-'}</td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex px-2.5 py-0.5 rounded-full text-[10px] font-semibold border ${
                          l.approvalStatus === 'APPROVED'
                            ? 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30'
                            : l.approvalStatus === 'REJECTED'
                            ? 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                            : 'bg-amber-500/15 text-amber-300 border-amber-500/30'
                        }`}
                      >
                        {l.approvalStatus === 'APPROVED' ? 'DISETUJUI' : l.approvalStatus === 'REJECTED' ? 'DITOLAK' : 'MENUNGGU'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex gap-1.5">
                        {l.approvalStatus === 'PENDING' && (
                          <>
                            <button
                              onClick={() => void updateStatus(l.id, 'APPROVED')}
                              className="p-1.5 rounded-lg bg-emerald-500/15 hover:bg-emerald-500/30 text-emerald-300 border border-emerald-500/30"
                              title="Setujui"
                            >
                              <Check className="w-3.5 h-3.5" />
                            </button>
                            <button
                              onClick={() => void updateStatus(l.id, 'REJECTED')}
                              className="p-1.5 rounded-lg bg-rose-500/15 hover:bg-rose-500/30 text-rose-300 border border-rose-500/30"
                              title="Tolak"
                            >
                              <X className="w-3.5 h-3.5" />
                            </button>
                          </>
                        )}
                        <button
                          onClick={async () => {
                            await window.wfaAPI.leave.delete(l.id);
                            notify('info', 'Catatan cuti dihapus');
                            void load();
                          }}
                          className="p-1.5 rounded-lg bg-navy-800 hover:bg-rose-500/20 text-slate-400 hover:text-rose-300 border border-navy-600"
                          title="Hapus"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <Modal open={open} onClose={() => setOpen(false)} title="Tambah Catatan Cuti / Izin">
        <form onSubmit={handleSubmit} className="space-y-4">
          <div>
            <label className="label-text">Karyawan *</label>
            <select className="input-field" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)} required>
              <option value="">Pilih karyawan...</option>
              {employees.map((e) => (
                <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>
              ))}
            </select>
          </div>
          <div>
            <label className="label-text">Kategori *</label>
            <select className="input-field" value={leaveType} onChange={(e) => setLeaveType(e.target.value as LeaveType)}>
              {Object.entries(LEAVE_LABELS).map(([k, v]) => (
                <option key={k} value={k}>{v}</option>
              ))}
            </select>
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <label className="label-text">Tanggal Mulai *</label>
              <input type="date" className="input-field" value={startDate} onChange={(e) => setStartDate(e.target.value)} required />
            </div>
            <div>
              <label className="label-text">Tanggal Selesai *</label>
              <input type="date" className="input-field" value={endDate} onChange={(e) => setEndDate(e.target.value)} required />
            </div>
          </div>
          <div>
            <label className="label-text">Alasan *</label>
            <textarea className="input-field min-h-[70px]" value={reason} onChange={(e) => setReason(e.target.value)} required minLength={3} />
          </div>
          <div>
            <label className="label-text">Catatan Administrator</label>
            <input type="text" className="input-field" value={adminNotes} onChange={(e) => setAdminNotes(e.target.value)} />
          </div>
          <div>
            <label className="label-text">Lampiran Dokumen (Opsional, maks. 3 MB)</label>
            <input type="file" onChange={handleFile} className="text-xs text-slate-400" />
          </div>
          <div className="flex justify-end gap-2 pt-2">
            <button type="button" className="btn-secondary text-xs" onClick={() => setOpen(false)}>Batal</button>
            <button type="submit" className="btn-primary text-xs">Simpan Cuti</button>
          </div>
        </form>
      </Modal>
    </div>
  );
}
