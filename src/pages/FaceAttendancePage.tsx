import { useCallback, useEffect, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  AlertTriangle,
  ArrowLeft,
  Camera,
  CameraOff,
  CheckCircle2,
  Info,
  KeyRound,
  RefreshCw,
  ScanFace,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { ActiveChallengeType, AttendanceActionResult, RecognitionResult } from '@shared/types';
import { LIVENESS_LIMITATION_NOTICE, STATUS_LABELS } from '@shared/i18n';
import { useAppStore } from '@/store/appStore';
import { useCamera } from '@/hooks/useCamera';
import { CameraPreview } from '@/components/CameraPreview';
import { announceAttendance, announceLivenessFailed, announceUnknownFace } from '@/utils/voiceFeedback';

const CHALLENGE_LABELS: Record<ActiveChallengeType, string> = {
  TURN_LEFT: 'Tolehkan kepala sedikit ke KIRI',
  TURN_RIGHT: 'Tolehkan kepala sedikit ke KANAN',
  BLINK: 'Berkedip atau anggukkan kepala perlahan',
};

function pickChallenge(): ActiveChallengeType {
  const list: ActiveChallengeType[] = ['TURN_LEFT', 'TURN_RIGHT'];
  return list[Math.floor(Math.random() * list.length)];
}

export function FaceAttendancePage({ standalone = false }: { standalone?: boolean }) {
  const { kioskConfig, loadKioskConfig, setKioskStandalone, notify } = useAppStore();
  const navigate = useNavigate();
  const cam = useCamera();

  const [selectedDeviceId, setSelectedDeviceId] = useState('');
  const [resolution, setResolution] = useState<'640x480' | '1280x720' | '1920x1080'>('640x480');
  const [mirror, setMirror] = useState(true);
  const [scanning, setScanning] = useState(false);
  const [processing, setProcessing] = useState(false);
  const [recResult, setRecResult] = useState<RecognitionResult | null>(null);
  const [attResult, setAttResult] = useState<AttendanceActionResult | null>(null);
  const [frameSize, setFrameSize] = useState<{ width: number; height: number }>({ width: 640, height: 480 });
  const [challengeType, setChallengeType] = useState<ActiveChallengeType>(() => pickChallenge());
  const [challengeDone, setChallengeDone] = useState(false);

  // Non-biometric fallback
  const [showManual, setShowManual] = useState(false);
  const [manualCode, setManualCode] = useState('');
  const [manualLoading, setManualLoading] = useState(false);

  const busyRef = useRef(false);
  const cooldownUntilRef = useRef(0);

  useEffect(() => {
    void loadKioskConfig();
  }, [loadKioskConfig]);

  useEffect(() => {
    if (!kioskConfig) return;
    setSelectedDeviceId(kioskConfig.cameraDeviceId || '');
    setResolution(kioskConfig.cameraResolution || '640x480');
    setMirror(kioskConfig.cameraMirror ?? true);
  }, [kioskConfig]);

  const camStart = cam.start;
  const camStop = cam.stop;
  const camActive = cam.active;
  const camCapture = cam.captureFrameRGBA;

  const startCameraAndScan = useCallback(async () => {
    setAttResult(null);
    setRecResult(null);
    setChallengeDone(false);
    setChallengeType(pickChallenge());
    await window.wfaAPI.vision.resetLiveness();
    await camStart(selectedDeviceId || undefined, resolution);
    setScanning(true);
  }, [camStart, resolution, selectedDeviceId]);

  const stopCameraAndScan = useCallback(() => {
    setScanning(false);
    camStop();
    setRecResult(null);
    // Low-spec RAM policy: release lazy-loaded ONNX sessions when camera stops
    const api = window.wfaAPI.vision as typeof window.wfaAPI.vision & { unloadModels?: () => Promise<boolean> };
    api.unloadModels?.().catch(() => {});
  }, [camStop]);

  useEffect(() => {
    return () => {
      const api = window.wfaAPI.vision as typeof window.wfaAPI.vision & { unloadModels?: () => Promise<boolean> };
      api.unloadModels?.().catch(() => {});
    };
  }, []);

  // Continuous single-flight inference loop (default 700 ms, 320x240 AI frame)
  useEffect(() => {
    if (!scanning || !camActive) return;
    const intervalMs = Math.max(500, kioskConfig?.inferenceIntervalMs ?? 700);
    let cancelled = false;

    const tick = async () => {
      if (cancelled || busyRef.current || Date.now() < cooldownUntilRef.current) return;
      const frame = camCapture(320);
      if (!frame) return;

      busyRef.current = true;
      setProcessing(true);
      setFrameSize({ width: frame.width, height: frame.height });

      try {
        const res = await window.wfaAPI.vision.recognizeAndAttend({
          rgba: frame.rgba,
          width: frame.width,
          height: frame.height,
          challenge: { type: challengeType, completed: challengeDone },
        });
        if (cancelled) return;
        setRecResult(res.recognition);

        if (res.recognition.liveness?.challengeCompleted) {
          setChallengeDone(true);
        }

        if (res.attendance) {
          setAttResult(res.attendance);
          cooldownUntilRef.current = Date.now() + 4500;
          setChallengeDone(false);
          setChallengeType(pickChallenge());
          await window.wfaAPI.vision.resetLiveness();
          announceAttendance(res.attendance);
          if (res.attendance.success) {
            notify('success', res.attendance.message, `${res.attendance.employee?.fullName} • ${res.attendance.time}`);
          } else {
            notify('warning', 'Informasi Absensi', res.attendance.message);
          }
        } else if (res.recognition.state === 'UNKNOWN_PERSON') {
          announceUnknownFace();
        } else if (
          res.recognition.state === 'LIVENESS_FAILED' &&
          kioskConfig?.livenessMode === 'PASSIVE'
        ) {
          announceLivenessFailed();
        }
      } catch (err) {
        if (!cancelled) {
          notify('error', 'Gangguan pemrosesan wajah', err instanceof Error ? err.message : undefined);
        }
      } finally {
        busyRef.current = false;
        if (!cancelled) setProcessing(false);
      }
    };

    const timer = setInterval(() => void tick(), intervalMs);
    return () => {
      cancelled = true;
      clearInterval(timer);
    };
  }, [camActive, camCapture, challengeDone, challengeType, kioskConfig?.inferenceIntervalMs, notify, scanning]);

  const handleManualSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!manualCode.trim()) return;
    setManualLoading(true);
    try {
      const res = await window.wfaAPI.attendance.manualCode(manualCode.trim());
      setAttResult(res);
      setManualCode('');
      announceAttendance(res);
      if (res.success) notify('success', res.message, res.employee?.fullName);
      else notify('warning', 'Absensi Kode', res.message);
    } catch (err) {
      notify('error', 'Gagal memproses kode', err instanceof Error ? err.message : undefined);
    } finally {
      setManualLoading(false);
    }
  };

  const boxColor =
    recResult?.state === 'MATCH_FOUND'
      ? '#10B981'
      : recResult?.state === 'UNKNOWN_PERSON' || recResult?.state === 'LIVENESS_FAILED'
      ? '#F59E0B'
      : recResult?.state === 'MULTIPLE_FACES' || recResult?.state === 'PROCESSING_ERROR'
      ? '#EF4444'
      : '#38BDF8';

  const boxLabel =
    recResult?.matchedEmployee
      ? `${recResult.matchedEmployee.fullName} (${((recResult.similarity ?? 0) * 100).toFixed(1)}%)`
      : recResult?.state && recResult.state !== 'NO_FACE'
      ? recResult.state
      : undefined;

  return (
    <div className={`${standalone ? 'min-h-screen bg-navy-950 p-6' : ''} space-y-5`}>
      <div className="flex flex-wrap items-center justify-between gap-4">
        <div className="flex items-center gap-3">
          {standalone && (
            <button
              onClick={() => {
                stopCameraAndScan();
                setKioskStandalone(false);
                navigate('/login');
              }}
              className="btn-secondary text-xs"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Login Admin</span>
            </button>
          )}
          <div>
            <h2 className="text-xl font-bold text-white flex items-center gap-2">
              <ScanFace className="w-5 h-5 text-brand-cyan" />
              <span>Absensi Wajah</span>
            </h2>
            <p className="text-xs text-slate-400 mt-0.5">
              Pengenalan wajah 100% lokal (YuNet + SFace ONNX Runtime) • Tidak ada gambar yang diunggah
            </p>
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <select
            className="input-field py-1.5 text-xs w-48"
            value={selectedDeviceId}
            onChange={(e) => setSelectedDeviceId(e.target.value)}
            aria-label="Pilih kamera"
          >
            <option value="">Kamera Default</option>
            {cam.devices.map((d) => (
              <option key={d.deviceId} value={d.deviceId}>
                {d.label}
              </option>
            ))}
          </select>

          <select
            className="input-field py-1.5 text-xs w-28"
            value={resolution}
            onChange={(e) => setResolution(e.target.value as '640x480' | '1280x720' | '1920x1080')}
            aria-label="Resolusi kamera"
          >
            <option value="640x480">640×480</option>
            <option value="1280x720">1280×720</option>
            <option value="1920x1080">1920×1080</option>
          </select>

          {!cam.active ? (
            <button onClick={() => void startCameraAndScan()} className="btn-primary text-xs">
              <Camera className="w-4 h-4" />
              <span>Aktifkan Kamera</span>
            </button>
          ) : (
            <button onClick={stopCameraAndScan} className="btn-danger text-xs">
              <CameraOff className="w-4 h-4" />
              <span>Hentikan Kamera</span>
            </button>
          )}
        </div>
      </div>

      {/* Main Grid */}
      <div className="grid grid-cols-1 xl:grid-cols-3 gap-5">
        <div className="xl:col-span-2 space-y-4">
          <CameraPreview
            videoRef={cam.videoRef}
            active={cam.active}
            starting={cam.starting}
            error={cam.error}
            mirror={mirror}
            bbox={recResult?.bbox}
            frameSize={frameSize}
            boxColor={boxColor}
            boxLabel={boxLabel}
            onRetry={() => void startCameraAndScan()}
            className="aspect-[4/3] w-full max-h-[540px]"
          />

          {/* Active challenge banner */}
          {cam.active && kioskConfig && kioskConfig.livenessMode !== 'PASSIVE' && (
            <div
              className={`rounded-xl border px-4 py-3 flex items-center justify-between gap-3 text-xs ${
                challengeDone
                  ? 'bg-emerald-500/10 border-emerald-500/35 text-emerald-300'
                  : 'bg-sky-500/10 border-sky-500/35 text-sky-200'
              }`}
            >
              <div className="flex items-center gap-2.5">
                {challengeDone ? <CheckCircle2 className="w-4 h-4 shrink-0" /> : <Info className="w-4 h-4 shrink-0" />}
                <span>
                  <span className="font-semibold">Tantangan Keaslian (Liveness): </span>
                  {challengeDone ? 'Berhasil diverifikasi! Tahan posisi wajah menghadap kamera.' : CHALLENGE_LABELS[challengeType]}
                </span>
              </div>
              <button
                onClick={async () => {
                  setChallengeDone(false);
                  setChallengeType(pickChallenge());
                  await window.wfaAPI.vision.resetLiveness();
                }}
                className="p-1.5 rounded-lg hover:bg-white/10 transition-colors"
                title="Ulangi tantangan"
              >
                <RefreshCw className="w-3.5 h-3.5" />
              </button>
            </div>
          )}

          {/* Transparency Notice */}
          <div className="rounded-xl bg-navy-900 border border-amber-500/25 px-4 py-3 flex gap-2.5 text-[11px] text-slate-300 leading-relaxed">
            <ShieldAlert className="w-4 h-4 text-amber-400 shrink-0 mt-0.5" />
            <span>{LIVENESS_LIMITATION_NOTICE}</span>
          </div>
        </div>

        {/* Status & Result Column */}
        <div className="space-y-4">
          {/* Attendance Confirmation Card */}
          <div className="surface-card p-5">
            <div className="flex items-center justify-between mb-3">
              <h3 className="text-sm font-semibold text-white">Hasil Absensi</h3>
              {processing && (
                <span className="text-[11px] text-brand-cyan flex items-center gap-1.5">
                  <span className="w-2 h-2 rounded-full bg-brand-cyan animate-pulse" />
                  Memproses...
                </span>
              )}
            </div>

            {attResult ? (
              <div
                className={`rounded-xl border p-4 space-y-2.5 ${
                  attResult.success
                    ? 'bg-emerald-500/10 border-emerald-500/40'
                    : 'bg-amber-500/10 border-amber-500/40'
                }`}
              >
                <div className="flex items-center gap-2">
                  {attResult.success ? (
                    <CheckCircle2 className="w-6 h-6 text-emerald-400 shrink-0" />
                  ) : (
                    <AlertTriangle className="w-6 h-6 text-amber-400 shrink-0" />
                  )}
                  <p className={`text-sm font-bold ${attResult.success ? 'text-emerald-300' : 'text-amber-200'}`}>
                    {attResult.success
                      ? attResult.action === 'CHECK_IN'
                        ? 'ABSENSI BERHASIL'
                        : 'ABSENSI PULANG BERHASIL'
                      : 'PERHATIAN'}
                  </p>
                </div>

                {attResult.employee && (
                  <div className="space-y-1 text-xs text-slate-200 pt-1 border-t border-white/10">
                    <div className="flex justify-between">
                      <span className="text-slate-400">Karyawan</span>
                      <span className="font-semibold">{attResult.employee.fullName}</span>
                    </div>
                    <div className="flex justify-between">
                      <span className="text-slate-400">NIP</span>
                      <span className="font-mono">{attResult.employee.employeeCode}</span>
                    </div>
                    {attResult.time && (
                      <div className="flex justify-between">
                        <span className="text-slate-400">Waktu</span>
                        <span className="font-mono font-semibold text-white">{attResult.time}</span>
                      </div>
                    )}
                    {attResult.record && (
                      <div className="flex justify-between">
                        <span className="text-slate-400">Status</span>
                        <span className="font-semibold text-emerald-300">
                          {STATUS_LABELS.id[attResult.record.status]}
                        </span>
                      </div>
                    )}
                    {attResult.similarity !== null && attResult.similarity !== undefined && (
                      <div className="flex justify-between">
                        <span className="text-slate-400">Kemiripan</span>
                        <span className="font-mono text-sky-300">{(attResult.similarity * 100).toFixed(1)}%</span>
                      </div>
                    )}
                  </div>
                )}

                <p className="text-[11px] text-slate-300 pt-1">{attResult.message}</p>
              </div>
            ) : (
              <div className="rounded-xl bg-navy-950 border border-navy-800 p-6 text-center text-xs text-slate-500">
                Arahkan wajah ke kamera untuk memulai absensi otomatis.
              </div>
            )}
          </div>

          {/* Live Pipeline Metrics */}
          <div className="surface-card p-5 space-y-3">
            <h3 className="text-sm font-semibold text-white">Diagnostik Pemindaian</h3>
            <div className="space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-400">Status</span>
                <span className="font-mono font-semibold text-slate-200">{recResult?.state ?? 'IDLE'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Keterangan</span>
                <span className="text-slate-200 text-right max-w-[180px]">{recResult?.message ?? 'Menunggu kamera'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Kualitas Cahaya</span>
                <span className="font-mono text-slate-200">{recResult?.quality ? `${recResult.quality.brightness}` : '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Ketajaman (Laplacian)</span>
                <span className="font-mono text-slate-200">{recResult?.quality ? `${recResult.quality.blurScore}` : '-'}</span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Skor Pasif Liveness</span>
                <span className="font-mono text-slate-200">
                  {recResult?.liveness ? `${(recResult.liveness.passiveScore * 100).toFixed(0)}%` : '-'}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-400">Latensi Inferensi</span>
                <span className="font-mono text-sky-300">{recResult ? `${recResult.latencyMs} ms` : '-'}</span>
              </div>
            </div>
            {recResult?.state === 'UNKNOWN_PERSON' && (
              <div className="flex items-center gap-2 rounded-lg bg-rose-500/10 border border-rose-500/30 p-2.5 text-[11px] text-rose-300">
                <XCircle className="w-4 h-4 shrink-0" />
                <span>Wajah tidak terdaftar atau skor di bawah ambang ({recResult.threshold}).</span>
              </div>
            )}
          </div>

          {/* Non-biometric Alternative (UU PDP Compliance) */}
          {kioskConfig?.nonBiometricPinEnabled !== false && (
            <div className="surface-card p-5">
              <button
                type="button"
                onClick={() => setShowManual((v) => !v)}
                className="w-full flex items-center justify-between text-xs font-semibold text-slate-200"
              >
                <span className="flex items-center gap-2">
                  <KeyRound className="w-4 h-4 text-brand-cyan" />
                  Alternatif Non-Biometrik (Kode NIP)
                </span>
                <span className="text-slate-500">{showManual ? 'Tutup' : 'Buka'}</span>
              </button>
              {showManual && (
                <form onSubmit={handleManualSubmit} className="mt-3 space-y-2.5">
                  <p className="text-[11px] text-slate-400">
                    Alternatif resmi sesuai UU PDP bagi karyawan yang belum/tidak memberikan persetujuan biometrik wajah.
                  </p>
                  <div className="flex gap-2">
                    <input
                      type="text"
                      className="input-field text-xs"
                      placeholder="Masukkan NIP / Kode Karyawan"
                      value={manualCode}
                      onChange={(e) => setManualCode(e.target.value)}
                      required
                    />
                    <button type="submit" disabled={manualLoading} className="btn-primary text-xs shrink-0">
                      Catat
                    </button>
                  </div>
                </form>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
