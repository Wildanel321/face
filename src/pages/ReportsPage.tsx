import { useCallback, useEffect, useState } from 'react';
import { Download, FileBarChart2, FileSpreadsheet, FileText } from 'lucide-react';
import type { Employee, ReportResult, ReportType } from '@shared/types';
import { useAppStore } from '@/store/appStore';

const REPORT_TYPES: Array<{ value: ReportType; label: string }> = [
  { value: 'daily', label: 'Absensi Harian' },
  { value: 'weekly', label: 'Absensi Mingguan' },
  { value: 'monthly', label: 'Absensi Bulanan' },
  { value: 'employee', label: 'Per Karyawan' },
  { value: 'department', label: 'Per Departemen' },
  { value: 'late', label: 'Keterlambatan' },
  { value: 'absence', label: 'Ketidakhadiran' },
  { value: 'leave', label: 'Cuti & Izin' },
];

export function ReportsPage() {
  const { notify } = useAppStore();
  const today = new Date().toISOString().slice(0, 10);
  const monthStart = `${today.slice(0, 7)}-01`;

  const [type, setType] = useState<ReportType>('monthly');
  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(today);
  const [employeeId, setEmployeeId] = useState('');
  const [department, setDepartment] = useState('');

  const [employees, setEmployees] = useState<Employee[]>([]);
  const [departments, setDepartments] = useState<string[]>([]);
  const [report, setReport] = useState<ReportResult | null>(null);
  const [loading, setLoading] = useState(false);

  useEffect(() => {
    Promise.all([window.wfaAPI.employees.list(), window.wfaAPI.employees.departments()])
      .then(([emps, depts]) => {
        setEmployees(emps);
        setDepartments(depts);
      })
      .catch(() => {});
  }, []);

  const loadPreview = useCallback(async () => {
    setLoading(true);
    try {
      const res = await window.wfaAPI.reports.preview({
        type,
        startDate,
        endDate,
        employeeId: employeeId ? Number(employeeId) : null,
        department: department || null,
      });
      setReport(res);
    } catch (err) {
      notify('error', 'Gagal membuat pratinjau laporan', err instanceof Error ? err.message : undefined);
    } finally {
      setLoading(false);
    }
  }, [department, employeeId, endDate, notify, startDate, type]);

  useEffect(() => {
    void loadPreview();
  }, [loadPreview]);

  const handleExport = async (format: 'xlsx' | 'csv' | 'pdf') => {
    try {
      const res = await window.wfaAPI.reports.export(
        {
          type,
          startDate,
          endDate,
          employeeId: employeeId ? Number(employeeId) : null,
          department: department || null,
        },
        format
      );
      if (!res.canceled) {
        notify('success', `Ekspor ${format.toUpperCase()} Berhasil`, `${res.rowCount} baris disimpan ke ${res.filePath}`);
      }
    } catch (err) {
      notify('error', 'Ekspor gagal', err instanceof Error ? err.message : undefined);
    }
  };

  return (
    <div className="space-y-5">
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div>
          <h2 className="text-xl font-bold text-white flex items-center gap-2">
            <FileBarChart2 className="w-5 h-5 text-brand-cyan" />
            <span>Laporan &amp; Ekspor Data</span>
          </h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Ekspor langsung dari SQLite ke Excel (.xlsx), CSV (UTF-8), dan PDF
          </p>
        </div>

        <div className="flex flex-wrap gap-2">
          <button onClick={() => void handleExport('xlsx')} className="btn-success text-xs">
            <FileSpreadsheet className="w-4 h-4" />
            <span>Excel (.xlsx)</span>
          </button>
          <button onClick={() => void handleExport('csv')} className="btn-secondary text-xs">
            <Download className="w-4 h-4" />
            <span>CSV</span>
          </button>
          <button onClick={() => void handleExport('pdf')} className="btn-primary text-xs">
            <FileText className="w-4 h-4" />
            <span>PDF</span>
          </button>
        </div>
      </div>

      {/* Filters */}
      <div className="surface-card p-4 grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-3">
        <div>
          <label className="label-text">Jenis Laporan</label>
          <select className="input-field text-xs" value={type} onChange={(e) => setType(e.target.value as ReportType)}>
            {REPORT_TYPES.map((r) => (
              <option key={r.value} value={r.value}>{r.label}</option>
            ))}
          </select>
        </div>
        <div>
          <label className="label-text">Tanggal Mulai</label>
          <input type="date" className="input-field text-xs" value={startDate} onChange={(e) => setStartDate(e.target.value)} />
        </div>
        <div>
          <label className="label-text">Tanggal Selesai</label>
          <input type="date" className="input-field text-xs" value={endDate} onChange={(e) => setEndDate(e.target.value)} />
        </div>
        <div>
          <label className="label-text">Departemen</label>
          <select className="input-field text-xs" value={department} onChange={(e) => setDepartment(e.target.value)}>
            <option value="">Semua Departemen</option>
            {departments.map((d) => <option key={d} value={d}>{d}</option>)}
          </select>
        </div>
        <div>
          <label className="label-text">Karyawan</label>
          <select className="input-field text-xs" value={employeeId} onChange={(e) => setEmployeeId(e.target.value)}>
            <option value="">Semua Karyawan</option>
            {employees.map((e) => <option key={e.id} value={e.id}>{e.employeeCode} — {e.fullName}</option>)}
          </select>
        </div>
      </div>

      {/* Summary pills */}
      {report && (
        <div className="flex flex-wrap gap-2">
          {Object.entries(report.summary).map(([k, v]) => (
            <div key={k} className="rounded-lg bg-navy-900 border border-navy-700 px-3.5 py-2 text-xs">
              <span className="text-slate-400">{k}: </span>
              <span className="font-semibold text-white tabular-nums">{v}</span>
            </div>
          ))}
        </div>
      )}

      {/* Table preview */}
      <div className="surface-card overflow-hidden">
        <div className="px-5 py-3.5 border-b border-navy-700/70 flex items-center justify-between">
          <h3 className="text-sm font-semibold text-white">{report?.title ?? 'Pratinjau Laporan'}</h3>
          <span className="text-[11px] text-slate-400 tabular-nums">
            {loading ? 'Memuat...' : `${report?.rows.length ?? 0} baris`}
          </span>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-xs">
            <thead className="bg-navy-950/70 text-slate-400 uppercase text-[10px] tracking-wider">
              <tr>
                {(report?.columns ?? []).map((c) => (
                  <th key={c.key} className="px-4 py-3 text-left whitespace-nowrap">{c.label}</th>
                ))}
              </tr>
            </thead>
            <tbody className="divide-y divide-navy-800">
              {!report || report.rows.length === 0 ? (
                <tr>
                  <td colSpan={report?.columns.length || 1} className="px-5 py-10 text-center text-slate-500">
                    Tidak ada data yang cocok dengan filter laporan saat ini.
                  </td>
                </tr>
              ) : (
                report.rows.map((row, idx) => (
                  <tr key={idx} className="hover:bg-navy-800/40">
                    {report.columns.map((c) => (
                      <td key={c.key} className="px-4 py-2.5 text-slate-200 whitespace-nowrap tabular-nums">
                        {String(row[c.key] ?? '')}
                      </td>
                    ))}
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </div>
      </div>
    </div>
  );
}
