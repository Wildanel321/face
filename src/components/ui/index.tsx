import React from 'react';
import { AlertTriangle, CheckCircle2, Info, X, XCircle } from 'lucide-react';
import type { AttendanceStatus } from '@shared/types';
import { STATUS_LABELS } from '@shared/i18n';
import { useAppStore } from '@/store/appStore';

export function Modal({
  open,
  title,
  subtitle,
  onClose,
  maxWidth = 'max-w-lg',
  children,
}: {
  open: boolean;
  title: string;
  subtitle?: string;
  onClose: () => void;
  maxWidth?: string;
  children: React.ReactNode;
}) {
  if (!open) return null;
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/75 p-4">
      <div
        className={`w-full ${maxWidth} bg-navy-900 border border-navy-700 rounded-2xl shadow-2xl overflow-hidden flex flex-col max-h-[90vh]`}
        role="dialog"
        aria-modal="true"
      >
        <div className="flex items-start justify-between px-6 py-4 border-b border-navy-700/80">
          <div>
            <h3 className="text-base font-semibold text-white">{title}</h3>
            {subtitle && <p className="text-xs text-slate-400 mt-0.5">{subtitle}</p>}
          </div>
          <button
            onClick={onClose}
            className="p-1.5 rounded-lg text-slate-400 hover:text-white hover:bg-navy-800 transition-colors"
            aria-label="Tutup"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-6 overflow-y-auto">{children}</div>
      </div>
    </div>
  );
}

export function ConfirmDialog({
  open,
  title,
  description,
  confirmLabel = 'Konfirmasi',
  cancelLabel = 'Batal',
  danger = false,
  loading = false,
  onConfirm,
  onCancel,
}: {
  open: boolean;
  title: string;
  description: string;
  confirmLabel?: string;
  cancelLabel?: string;
  danger?: boolean;
  loading?: boolean;
  onConfirm: () => void;
  onCancel: () => void;
}) {
  return (
    <Modal open={open} title={title} onClose={onCancel} maxWidth="max-w-md">
      <div className="flex gap-3">
        <div className={`p-2 rounded-lg h-fit ${danger ? 'bg-rose-500/15 text-rose-400' : 'bg-amber-500/15 text-amber-400'}`}>
          <AlertTriangle className="w-5 h-5" />
        </div>
        <p className="text-sm text-slate-300 leading-relaxed">{description}</p>
      </div>
      <div className="flex justify-end gap-2.5 mt-6">
        <button className="btn-secondary" onClick={onCancel} disabled={loading}>
          {cancelLabel}
        </button>
        <button className={danger ? 'btn-danger' : 'btn-primary'} onClick={onConfirm} disabled={loading}>
          {loading ? 'Memproses...' : confirmLabel}
        </button>
      </div>
    </Modal>
  );
}

export function StatusBadge({ status, lang = 'id' }: { status: AttendanceStatus; lang?: 'id' | 'en' }) {
  const styles: Record<AttendanceStatus, string> = {
    PRESENT: 'bg-emerald-500/15 text-emerald-300 border-emerald-500/30',
    LATE: 'bg-amber-500/15 text-amber-300 border-amber-500/30',
    ABSENT: 'bg-rose-500/15 text-rose-300 border-rose-500/30',
    SICK: 'bg-sky-500/15 text-sky-300 border-sky-500/30',
    LEAVE: 'bg-indigo-500/15 text-indigo-300 border-indigo-500/30',
    HOLIDAY: 'bg-slate-500/15 text-slate-300 border-slate-500/30',
    OFF_DAY: 'bg-slate-700/40 text-slate-400 border-slate-600/40',
  };
  return (
    <span className={`inline-flex items-center px-2.5 py-0.5 rounded-full text-[11px] font-semibold border ${styles[status]}`}>
      {STATUS_LABELS[lang][status]}
    </span>
  );
}

export function StatCard({
  label,
  value,
  sublabel,
  icon,
  tone = 'blue',
}: {
  label: string;
  value: string | number;
  sublabel?: string;
  icon: React.ReactNode;
  tone?: 'blue' | 'emerald' | 'amber' | 'rose' | 'sky' | 'indigo';
}) {
  const tones = {
    blue: 'bg-blue-500/15 text-blue-400 border-blue-500/20',
    emerald: 'bg-emerald-500/15 text-emerald-400 border-emerald-500/20',
    amber: 'bg-amber-500/15 text-amber-400 border-amber-500/20',
    rose: 'bg-rose-500/15 text-rose-400 border-rose-500/20',
    sky: 'bg-sky-500/15 text-sky-400 border-sky-500/20',
    indigo: 'bg-indigo-500/15 text-indigo-400 border-indigo-500/20',
  };
  return (
    <div className="surface-card p-5 flex items-start justify-between gap-3">
      <div className="min-w-0">
        <p className="text-xs font-medium text-slate-400 truncate">{label}</p>
        <p className="text-2xl font-bold text-white mt-1.5 tabular-nums">{value}</p>
        {sublabel && <p className="text-[11px] text-slate-500 mt-1 truncate">{sublabel}</p>}
      </div>
      <div className={`p-2.5 rounded-xl border ${tones[tone]} shrink-0`}>{icon}</div>
    </div>
  );
}

export function EmptyState({
  icon,
  title,
  description,
  action,
}: {
  icon: React.ReactNode;
  title: string;
  description: string;
  action?: React.ReactNode;
}) {
  return (
    <div className="flex flex-col items-center justify-center text-center py-12 px-6">
      <div className="p-3 rounded-2xl bg-navy-800 border border-navy-700 text-slate-400 mb-3">{icon}</div>
      <h4 className="text-sm font-semibold text-slate-200">{title}</h4>
      <p className="text-xs text-slate-400 mt-1 max-w-sm">{description}</p>
      {action && <div className="mt-4">{action}</div>}
    </div>
  );
}

export function CameraPermissionGuide({ error, onRetry }: { error: string; onRetry: () => void }) {
  return (
    <div className="rounded-xl bg-rose-950/35 border border-rose-500/30 p-5 text-left max-w-md mx-auto">
      <div className="flex items-center gap-2 text-rose-300 font-semibold text-sm mb-2">
        <XCircle className="w-4 h-4 shrink-0" />
        <span>Gagal Mengakses Kamera</span>
      </div>
      <p className="text-xs text-rose-100/90 leading-relaxed mb-3">{error}</p>
      <div className="rounded-lg bg-navy-950/80 border border-navy-700/80 p-3 text-[11px] text-slate-300 space-y-1">
        <p className="font-semibold text-slate-200">Pengaturan Privasi Kamera Windows:</p>
        <p>1. Buka <span className="text-sky-300 font-medium">Windows Settings &gt; Privacy &amp; security &gt; Camera</span></p>
        <p>2. Aktifkan <span className="text-sky-300 font-medium">Camera access</span></p>
        <p>3. Aktifkan <span className="text-sky-300 font-medium">Let desktop apps access your camera</span></p>
        <p>4. Pastikan tidak ada aplikasi lain yang sedang memakai webcam.</p>
      </div>
      <button onClick={onRetry} className="btn-secondary mt-3 w-full text-xs">
        Coba Sambungkan Ulang Kamera
      </button>
    </div>
  );
}

export function ToastContainer() {
  const { toasts, dismissToast } = useAppStore();
  if (toasts.length === 0) return null;

  const iconMap = {
    success: <CheckCircle2 className="w-4 h-4 text-emerald-400 shrink-0" />,
    error: <XCircle className="w-4 h-4 text-rose-400 shrink-0" />,
    warning: <AlertTriangle className="w-4 h-4 text-amber-400 shrink-0" />,
    info: <Info className="w-4 h-4 text-sky-400 shrink-0" />,
  };

  const borderMap = {
    success: 'border-emerald-500/40',
    error: 'border-rose-500/40',
    warning: 'border-amber-500/40',
    info: 'border-sky-500/40',
  };

  return (
    <div className="fixed bottom-4 right-4 z-[60] flex flex-col gap-2 w-80 max-w-[calc(100vw-2rem)]">
      {toasts.map((t) => (
        <div
          key={t.id}
          className={`flex items-start gap-2.5 bg-navy-900/95 backdrop-blur border ${borderMap[t.type]} rounded-xl p-3.5 shadow-xl`}
        >
          <div className="mt-0.5">{iconMap[t.type]}</div>
          <div className="flex-1 min-w-0">
            <p className="text-xs font-semibold text-white">{t.title}</p>
            {t.message && <p className="text-[11px] text-slate-300 mt-0.5 leading-snug">{t.message}</p>}
          </div>
          <button
            onClick={() => dismissToast(t.id)}
            className="text-slate-500 hover:text-slate-200 transition-colors"
            aria-label="Tutup notifikasi"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      ))}
    </div>
  );
}
