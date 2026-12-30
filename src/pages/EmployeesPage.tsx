import React, { useCallback, useEffect, useState } from 'react';
import { Edit2, Plus, ScanFace, Search, ShieldCheck, Trash2, Users } from 'lucide-react';
import type { Employee, EmployeeInput } from '@shared/types';
import { useAppStore } from '@/store/appStore';
import { ConfirmDialog, EmptyState, Modal } from '@/components/ui';
import { FaceEnrollmentModal } from './FaceEnrollmentModal';

const EMPTY_FORM: EmployeeInput = {
  employeeCode: '',
  fullName: '',
  department: '',
  position: '',
  phone: '',
  email: '',
  employmentStatus: 'ACTIVE',
  joinedAt: new Date().toISOString().slice(0, 10),
  photoDataUrl: null,
};

export function EmployeesPage() {
  const { notify } = useAppStore();
  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [search, setSearch] = useState('');
  const [department, setDepartment] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ACTIVE' | 'INACTIVE' | ''>('');
  const [sortBy, setSortBy] = useState<'full_name' | 'employee_code' | 'department' | 'joined_at'>('full_name');
  const [sortDir, setSortDir] = useState<'ASC' | 'DESC'>('ASC');
  const [loading, setLoading] = useState(true);

  const [formOpen, setFormOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [form, setForm] = useState<EmployeeInput>(EMPTY_FORM);
  const [saving, setSaving] = useState(false);

  const [enrollTarget, setEnrollTarget] = useState<Employee | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<Employee | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const [list, depts] = await Promise.all([
        window.wfaAPI.employees.list({
          search: search || undefined,
          department: department || undefined,
          status: statusFilter || undefined,
          sortBy,
          sortDir,
        }),
        window.wfaAPI.employees.departments(),
      ]);
      setEmployees(list);
      setDepartments(depts);
    } catch (err) {
      notify('error', 'Gagal memuat karyawan', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [department, notify, search, sortBy, sortDir, statusFilter]);

  useEffect(() => {
    void load();
  }, [load]);

  const openCreate = () => {
    setEditing(null);
    setForm({ ...EMPTY_FORM, joinedAt: new Date().toISOString().slice(0, 10) });
    setFormOpen(true);
  };

  const openEdit = (emp: Employee) => {
    setEditing(emp);
    setForm({
      employeeCode: emp.employeeCode,
      fullName: emp.fullName,
      department: emp.department,
      position: emp.position,
      phone: emp.phone,
      email: emp.email,
      employmentStatus: emp.employmentStatus,
      joinedAt: emp.joinedAt,
      photoDataUrl: emp.photoDataUrl,
    });
    setFormOpen(true);
  };

  const handlePhotoChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 1.5 * 1024 * 1024) {
      notify('warning', 'Ukuran foto terlalu besar', 'Maksimal 1.5 MB (JPG/PNG/WebP).');
      return;
    }
    const reader = new FileReader();
    reader.onload = () => setForm((f) => ({ ...f, photoDataUrl: String(reader.result) }));
    reader.readAsDataURL(file);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setSaving(true);
    try {
      if (editing) {
        await window.wfaAPI.employees.update(editing.id, form);
        notify('success', 'Data Karyawan Diperbarui', form.fullName);
      } else {
        await window.wfaAPI.employees.create(form);
        notify('success', 'Karyawan Ditambahkan', form.fullName);
      }
      setFormOpen(false);
      void load();
    } catch (err) {
      notify('error', 'Gagal menyimpan karyawan', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async () => {
    if (!deleteTarget) return;
    setSaving(true);
    try {
      await window.wfaAPI.employees.delete(deleteTarget.id);
      notify('info', 'Karyawan Dihapus', `${deleteTarget.fullName} beserta template biometriknya telah dihapus.`);
      setDeleteTarget(null);
      void load();
    } catch (err) {
      notify('error', 'Gagal menghapus karyawan', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const toggleSort = (col: typeof sortBy) => {
    if (sortBy === col) setSortDir((d) => (d === 'ASC' ? 'DESC' : 'ASC'));
    else {
      setSortBy(col);
      setSortDir('ASC');
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white">Manajemen Karyawan</h2>
          <p className="text-xs text-slate-400 mt-0.5">Kelola data pegawai dan pendaftaran template wajah terenkripsi</p>
        </div>
        <button onClick={openCreate} className="btn-primary text-xs">
          <Plus className="w-4 h-4" />
          <span>Tambah Karyawan</span>
        </button>
      </div>

      {/* Filters */}
      <div className="surface-card p-4 flex flex-wrap items-center gap-3">
        <div className="relative flex-1 min-w-[220px]">
          <Search className="w-4 h-4 text-slate-500 absolute left-3 top-1/2 -translate-y-1/2" />
          <input
            type="text"
            className="input-field pl-9 text-xs"
            placeholder="Cari NIP, nama, jabatan, atau email..."
            value={search}
            onChange={(e) => setSearch(e.target.value)}
          />
        </div>
        <select
          className="input-field text-xs w-44"
          value={department}
          onChange={(e) => setDepartment(e.target.value)}
        >
          <option value="">Semua Departemen</option>
          {departments.map((d) => (
            <option key={d} value={d}>{d}</option>
          ))}
        </select>
        <select
          className="input-field text-xs w-36"
          value={statusFilter}
          onChange={(e) => setStatusFilter(e.target.value as 'ACTIVE' | 'INACTIVE' | '')}
        >
          <option value="">Semua Status</option>
          <option value="ACTIVE">Aktif</option>
          <option value="INACTIVE">Nonaktif</option>
        </select>
      </div>

      {/* Table */}
      <div className="surface-card overflow-hidden">
        {employees.length === 0 && !loading ? (
          <EmptyState
            icon={<Users className="w-6 h-6" />}
            title="Belum Ada Data Karyawan"
            description="Tambahkan karyawan pertama Anda lalu lakukan pendaftaran wajah dengan persetujuan karyawan."
            action={
              <button onClick={openCreate} className="btn-primary text-xs">
                <Plus className="w-4 h-4" />
                <span>Tambah Karyawan</span>
              </button>
            }
          />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-xs">
              <thead className="bg-navy-950/70 text-slate-400 uppercase text-[10px] tracking-wider">
                <tr>
                  <th className="px-5 py-3 text-left cursor-pointer hover:text-white" onClick={() => toggleSort('employee_code')}>
                    NIP {sortBy === 'employee_code' ? (sortDir === 'ASC' ? '▲' : '▼') : ''}
                  </th>
                  <th className="px-4 py-3 text-left cursor-pointer hover:text-white" onClick={() => toggleSort('full_name')}>
                    Nama {sortBy === 'full_name' ? (sortDir === 'ASC' ? '▲' : '▼') : ''}
                  </th>
                  <th className="px-4 py-3 text-left cursor-pointer hover:text-white" onClick={() => toggleSort('department')}>
                    Departemen {sortBy === 'department' ? (sortDir === 'ASC' ? '▲' : '▼') : ''}
                  </th>
                  <th className="px-4 py-3 text-left">Jabatan</th>
                  <th className="px-4 py-3 text-left">Biometrik Wajah</th>
                  <th className="px-4 py-3 text-left">Status</th>
                  <th className="px-5 py-3 text-right">Aksi</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-navy-800">
                {employees.map((emp) => (
                  <tr key={emp.id} className="hover:bg-navy-800/40 transition-colors">
                    <td className="px-5 py-3 font-mono text-sky-300 font-medium">{emp.employeeCode}</td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-2.5">
                        {emp.photoDataUrl ? (
                          <img src={emp.photoDataUrl} alt="" className="w-8 h-8 rounded-full object-cover border border-navy-600" />
                        ) : (
                          <div className="w-8 h-8 rounded-full bg-navy-800 border border-navy-600 flex items-center justify-center text-[11px] font-bold text-slate-300">
                            {emp.fullName.slice(0, 2).toUpperCase()}
                          </div>
                        )}
                        <div>
                          <p className="font-semibold text-white">{emp.fullName}</p>
                          <p className="text-[10px] text-slate-500">{emp.email || emp.phone || `Bergabung ${emp.joinedAt}`}</p>
                        </div>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-slate-300">{emp.department}</td>
                    <td className="px-4 py-3 text-slate-300">{emp.position}</td>
                    <td className="px-4 py-3">
                      {emp.hasFaceTemplate ? (
                        <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-semibold bg-emerald-500/15 text-emerald-300 border border-emerald-500/30">
                          <ShieldCheck className="w-3 h-3" />
                          Terdaftar ({emp.faceTemplateCount})
                        </span>
                      ) : (
                        <span className="inline-flex items-center px-2.5 py-0.5 rounded-full text-[10px] font-medium bg-slate-700/40 text-slate-400 border border-slate-600/40">
                          Belum terdaftar
                        </span>
                      )}
                    </td>
                    <td className="px-4 py-3">
                      <span
                        className={`inline-flex px-2 py-0.5 rounded-full text-[10px] font-semibold border ${
                          emp.employmentStatus === 'ACTIVE'
                            ? 'bg-sky-500/15 text-sky-300 border-sky-500/30'
                            : 'bg-rose-500/15 text-rose-300 border-rose-500/30'
                        }`}
                      >
                        {emp.employmentStatus === 'ACTIVE' ? 'AKTIF' : 'NONAKTIF'}
                      </span>
                    </td>
                    <td className="px-5 py-3 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          onClick={() => setEnrollTarget(emp)}
                          className="p-1.5 rounded-lg bg-brand-600/15 hover:bg-brand-600/30 text-brand-cyan border border-brand-500/30 transition-colors"
                          title="Daftarkan / Kelola Wajah"
                        >
                          <ScanFace className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => openEdit(emp)}
                          className="p-1.5 rounded-lg bg-navy-800 hover:bg-navy-700 text-slate-300 border border-navy-600 transition-colors"
                          title="Edit Karyawan"
                        >
                          <Edit2 className="w-3.5 h-3.5" />
                        </button>
                        <button
                          onClick={() => setDeleteTarget(emp)}
                          className="p-1.5 rounded-lg bg-rose-500/10 hover:bg-rose-500/25 text-rose-300 border border-rose-500/30 transition-colors"
                          title="Hapus Karyawan"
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

      {/* Create/Edit Modal */}
      <Modal
        open={formOpen}
        onClose={() => setFormOpen(false)}
        title={editing ? 'Edit Data Karyawan' : 'Tambah Karyawan Baru'}
        subtitle="Kode karyawan / NIP harus unik di seluruh basis data."
        maxWidth="max-w-xl"
      >
        <form onSubmit={handleSave} className="space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label-text">NIP / Kode Karyawan *</label>
              <input
                type="text"
                className="input-field font-mono"
                value={form.employeeCode}
                onChange={(e) => setForm({ ...form, employeeCode: e.target.value })}
                placeholder="EMP-001"
                required
              />
            </div>
            <div>
              <label className="label-text">Tanggal Bergabung *</label>
              <input
                type="date"
                className="input-field"
                value={form.joinedAt}
                onChange={(e) => setForm({ ...form, joinedAt: e.target.value })}
                required
              />
            </div>
          </div>

          <div>
            <label className="label-text">Nama Lengkap *</label>
            <input
              type="text"
              className="input-field"
              value={form.fullName}
              onChange={(e) => setForm({ ...form, fullName: e.target.value })}
              required
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label-text">Departemen *</label>
              <input
                type="text"
                className="input-field"
                value={form.department}
                onChange={(e) => setForm({ ...form, department: e.target.value })}
                placeholder="Contoh: Operasional, IT, HR"
                required
              />
            </div>
            <div>
              <label className="label-text">Jabatan *</label>
              <input
                type="text"
                className="input-field"
                value={form.position}
                onChange={(e) => setForm({ ...form, position: e.target.value })}
                required
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
            <div>
              <label className="label-text">Nomor Telepon</label>
              <input
                type="text"
                className="input-field"
                value={form.phone ?? ''}
                onChange={(e) => setForm({ ...form, phone: e.target.value })}
              />
            </div>
            <div>
              <label className="label-text">Email</label>
              <input
                type="email"
                className="input-field"
                value={form.email ?? ''}
                onChange={(e) => setForm({ ...form, email: e.target.value })}
              />
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-4 items-center">
            <div>
              <label className="label-text">Status Kepegawaian</label>
              <select
                className="input-field"
                value={form.employmentStatus}
                onChange={(e) => setForm({ ...form, employmentStatus: e.target.value as 'ACTIVE' | 'INACTIVE' })}
              >
                <option value="ACTIVE">Aktif</option>
                <option value="INACTIVE">Nonaktif</option>
              </select>
            </div>
            <div>
              <label className="label-text">Foto Profil (Opsional, maks. 1.5 MB)</label>
              <input type="file" accept="image/png,image/jpeg,image/webp" onChange={handlePhotoChange} className="text-xs text-slate-400" />
            </div>
          </div>

          <div className="flex justify-end gap-2.5 pt-3 border-t border-navy-700/80">
            <button type="button" className="btn-secondary text-xs" onClick={() => setFormOpen(false)}>
              Batal
            </button>
            <button type="submit" className="btn-primary text-xs" disabled={saving}>
              {saving ? 'Menyimpan...' : editing ? 'Simpan Perubahan' : 'Tambah Karyawan'}
            </button>
          </div>
        </form>
      </Modal>

      {/* Face Enrollment Modal — mount only when enrolling to save RAM and avoid idle camera hooks */}
      {enrollTarget && (
        <FaceEnrollmentModal
          employee={enrollTarget}
          open={true}
          onClose={() => setEnrollTarget(null)}
          onSaved={() => void load()}
        />
      )}

      {/* Delete Confirmation */}
      <ConfirmDialog
        open={Boolean(deleteTarget)}
        title="Hapus Karyawan?"
        description={`Apakah Anda yakin ingin menghapus ${deleteTarget?.fullName} (${deleteTarget?.employeeCode})? Seluruh riwayat absensi terkait dan template biometrik wajah terenkripsi akan dihapus secara permanen dan dicatat dalam audit log.`}
        confirmLabel="Hapus Permanen"
        danger
        loading={saving}
        onConfirm={() => void handleDelete()}
        onCancel={() => setDeleteTarget(null)}
      />
    </div>
  );
}
