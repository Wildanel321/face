import { useCallback, useEffect, useRef, useState } from 'react';
import { Camera, CheckCircle2, RefreshCw, ShieldCheck, Trash2, UploadCloud } from 'lucide-react';
import type { Employee, FaceBoundingBox, FaceQualityMetrics } from '@shared/types';
import { PRIVACY_NOTICE_ID } from '@shared/i18n';
import { useAppStore } from '@/store/appStore';
import { useCamera } from '@/hooks/useCamera';
import { CameraPreview } from '@/components/CameraPreview';
import { Modal } from '@/components/ui';
import { announceEnrollmentSuccess } from '@/utils/voiceFeedback';

const TARGET_SAMPLES = 3;
const SAMPLE_INSTRUCTIONS = [
  'Sampel 1/3: Hadap lurus ke kamera dengan pencahayaan merata.',
  'Sampel 2/3: Miringkan kepala sedikit ke kiri atau kanan (±10°).',
  'Sampel 3/3: Ubah sedikit sudut atau ekspresi netral alami.',
];

export function FaceEnrollmentModal({
  employee,
  open,
  onClose,
  onSaved,
}: {
  employee: Employee | null;
  open: boolean;
  onClose: () => void;
  onSaved: () => void;
}) {
  const { notify, kioskConfig } = useAppStore();
  const cam = useCamera();

  const [consentChecked, setConsentChecked] = useState(false);
  const [samples, setSamples] = useState<number[][]>([]);
  const [lastBbox, setLastBbox] = useState<FaceBoundingBox | null>(null);
  const [lastQuality, setLastQuality] = useState<FaceQualityMetrics | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({ width: 640, height: 480 });
  const [statusMsg, setStatusMsg] = useState('Setujui pemberitahuan privasi lalu aktifkan kamera.');
  const [capturing, setCapturing] = useState(false);
  const [saving, setSaving] = useState(false);
  const [duplicateWarning, setDuplicateWarning] = useState<string | null>(null);

  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const camStop = cam.stop;
  useEffect(() => {
    if (!open) {
      camStop();
      setConsentChecked(false);
      setSamples([]);
      setLastBbox(null);
      setLastQuality(null);
      setDuplicateWarning(null);
      setStatusMsg('Setujui pemberitahuan privasi lalu aktifkan kamera.');
    }
  }, [camStop, open]);

  const handleStartCamera = async () => {
    await cam.start(kioskConfig?.cameraDeviceId || undefined, kioskConfig?.cameraResolution || '640x480');
    setStatusMsg(SAMPLE_INSTRUCTIONS[samples.length] ?? 'Semua sampel telah terkumpul.');
  };

  const camActive = cam.active;
  const camCapture = cam.captureFrameRGBA;
  const handleCapture = useCallback(async () => {
    if (!employee || !camActive || capturing || samples.length >= TARGET_SAMPLES) return;
    const frame = camCapture(320);
    if (!frame) {
      setStatusMsg('Frame kamera belum siap. Coba kembali.');
      return;
    }

    setCapturing(true);
    setDuplicateWarning(null);
    setFrameSize({ width: frame.width, height: frame.height });

    try {
      const res = await window.wfaAPI.enrollment.analyzeFrame({
        rgba: frame.rgba,
        width: frame.width,
        height: frame.height,
      });
      if (!mountedRef.current) return;
      setLastBbox(res.bbox);
      setLastQuality(res.quality);

      if (res.state !== 'MATCH_FOUND' || !res.embedding) {
        setStatusMsg(res.message);
        notify('warning', 'Sampel Ditolak', res.message);
        return;
      }

      // Check duplicate against OTHER employees
      const dup = await window.wfaAPI.enrollment.checkDuplicate(res.embedding, employee.id);
      if (dup.employee && dup.similarity >= 0.45) {
        const warn = `Wajah ini mirip (${(dup.similarity * 100).toFixed(1)}%) dengan karyawan lain: ${dup.employee.fullName} (${dup.employee.employeeCode}).`;
        setDuplicateWarning(warn);
        setStatusMsg(warn);
        notify('error', 'Duplikasi Biometrik Terdeteksi', warn);
        return;
      }

      const next = [...samples, res.embedding];
      setSamples(next);
      setStatusMsg(
        next.length >= TARGET_SAMPLES
          ? 'Seluruh sampel valid terkumpul! Silakan klik Simpan Template Biometrik.'
          : SAMPLE_INSTRUCTIONS[next.length]
      );
      notify('success', `Sampel ${next.length}/${TARGET_SAMPLES} berhasil`, 'Kualitas wajah memenuhi syarat.');
    } catch (err) {
      setStatusMsg(err instanceof Error ? err.message : 'Gagal memproses frame.');
    } finally {
      if (mountedRef.current) setCapturing(false);
    }
  }, [camActive, camCapture, capturing, employee, notify, samples]);

  const handleSave = async () => {
    if (!employee || samples.length === 0 || !consentChecked) return;
    setSaving(true);
    try {
      await window.wfaAPI.enrollment.save({
        employeeId: employee.id,
        embeddings: samples,
        consentConfirmed: true,
      });
      cam.stop();
      announceEnrollmentSuccess(employee.fullName);
      notify('success', 'Pendaftaran Wajah Berhasil', `Template biometrik terenkripsi disimpan untuk ${employee.fullName}.`);
      onSaved();
      onClose();
    } catch (err) {
      notify('error', 'Gagal menyimpan template', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  const handleRevoke = async () => {
    if (!employee) return;
    setSaving(true);
    try {
      await window.wfaAPI.enrollment.revoke(employee.id);
      cam.stop();
      notify('info', 'Biometrik Dicabut', `Seluruh template wajah untuk ${employee.fullName} telah dihapus permanen.`);
      onSaved();
      onClose();
    } catch (err) {
      notify('error', 'Gagal mencabut biometrik', err instanceof Error ? err.message : undefined);
    } finally {
      setSaving(false);
    }
  };

  if (!employee) return null;

  return (
    <Modal
      open={open}
      onClose={onClose}
      title={`Pendaftaran Wajah — ${employee.fullName}`}
      subtitle={`${employee.employeeCode} • ${employee.department} • Gambar mentah tidak disimpan permanen`}
      maxWidth="max-w-3xl"
    >
      <div className="space-y-4">
        {/* Privacy Notice + Informed Consent */}
        <div className="rounded-xl bg-navy-950 border border-emerald-500/30 p-3.5 text-[11px] text-slate-300 space-y-2.5">
          <div className="flex items-start gap-2">
            <ShieldCheck className="w-4 h-4 text-emerald-400 shrink-0 mt-0.5" />
            <p className="leading-relaxed">{PRIVACY_NOTICE_ID}</p>
          </div>
          <label className="flex items-center gap-2 cursor-pointer pt-1 border-t border-navy-800">
            <input
              type="checkbox"
              checked={consentChecked}
              onChange={(e) => setConsentChecked(e.target.checked)}
              className="rounded border-navy-600 bg-navy-900 text-emerald-500"
            />
            <span className="font-medium text-emerald-300">
              Karyawan telah memberikan persetujuan terinformasi untuk pendaftaran template biometrik wajah.
            </span>
          </label>
        </div>

        <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
          <div className="md:col-span-2">
            <CameraPreview
              videoRef={cam.videoRef}
              active={cam.active}
              starting={cam.starting}
              error={cam.error}
              mirror={kioskConfig?.cameraMirror ?? true}
              bbox={lastBbox}
              frameSize={frameSize}
              boxColor={duplicateWarning ? '#EF4444' : '#10B981'}
              onRetry={() => void handleStartCamera()}
              className="aspect-[4/3] w-full"
            />
          </div>

          <div className="space-y-3">
            {/* Progress */}
            <div className="surface-panel p-3.5 space-y-2">
              <div className="flex items-center justify-between text-xs">
                <span className="text-slate-400">Progres Sampel</span>
                <span className="font-bold text-brand-cyan tabular-nums">
                  {samples.length} / {TARGET_SAMPLES}
                </span>
              </div>
              <div className="w-full h-2 bg-navy-950 rounded-full overflow-hidden">
                <div
                  className="h-full bg-emerald-500 transition-all duration-300"
                  style={{ width: `${(samples.length / TARGET_SAMPLES) * 100}%` }}
                />
              </div>
              <p className="text-[11px] text-slate-300 leading-snug pt-1">{statusMsg}</p>
            </div>

            {/* Quality metrics */}
            <div className="surface-panel p-3.5 text-[11px] space-y-1.5">
              <p className="font-semibold text-slate-200 mb-1">Kualitas Terakhir</p>
              <div className="flex justify-between">
                <span className="text-slate-400">Kecerahan</span>
                <span className="font-mono text-slate-200">{lastQuality?.brightness ?? '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Ketajaman</span>
                <span className="font-mono text-slate-200">{lastQuality?.blurScore ?? '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Rasio Wajah</span>
                <span className="font-mono text-slate-200">
                  {lastQuality ? `${(lastQuality.faceWidthRatio * 100).toFixed(1)}%` : '-'}
                </span>
              </div>
            </div>

            {/* Actions */}
            {!cam.active ? (
              <button
                className="btn-primary w-full text-xs"
                disabled={!consentChecked}
                onClick={() => void handleStartCamera()}
              >
                <Camera className="w-4 h-4" />
                <span>Aktifkan Kamera</span>
              </button>
            ) : (
              <div className="space-y-2">
                <button
                  className="btn-primary w-full text-xs"
                  disabled={capturing || samples.length >= TARGET_SAMPLES}
                  onClick={() => void handleCapture()}
                >
                  <CheckCircle2 className="w-4 h-4" />
                  <span>{capturing ? 'Menganalisis...' : `Ambil Sampel (${samples.length}/${TARGET_SAMPLES})`}</span>
                </button>
                <button
                  className="btn-secondary w-full text-xs"
                  onClick={() => {
                    setSamples([]);
                    setDuplicateWarning(null);
                    setStatusMsg(SAMPLE_INSTRUCTIONS[0]);
                  }}
                >
                  <RefreshCw className="w-3.5 h-3.5" />
                  <span>Ulangi Pengambilan</span>
                </button>
              </div>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center justify-between gap-3 pt-3 border-t border-navy-700/80">
          <div>
            {employee.hasFaceTemplate && (
              <button
                type="button"
                className="btn-danger text-xs"
                disabled={saving}
                onClick={() => void handleRevoke()}
              >
                <Trash2 className="w-3.5 h-3.5" />
                <span>Cabut Biometrik</span>
              </button>
            )}
          </div>
          <div className="flex gap-2">
            <button type="button" className="btn-secondary text-xs" onClick={onClose} disabled={saving}>
              Batal
            </button>
            <button
              type="button"
              className="btn-success text-xs"
              disabled={!consentChecked || samples.length < TARGET_SAMPLES || saving}
              onClick={() => void handleSave()}
            >
              <UploadCloud className="w-4 h-4" />
              <span>{saving ? 'Menyimpan...' : employee.hasFaceTemplate ? 'Ganti Template' : 'Simpan Template'}</span>
            </button>
          </div>
        </div>
      </div>
    </Modal>
  );
}
