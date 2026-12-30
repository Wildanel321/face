import { useEffect, useRef } from 'react';
import { Camera, Loader2 } from 'lucide-react';
import type { FaceBoundingBox } from '@shared/types';
import { CameraPermissionGuide } from './ui';

export function CameraPreview({
  videoRef,
  active,
  starting,
  error,
  mirror = true,
  bbox,
  frameSize,
  boxColor = '#38BDF8',
  boxLabel,
  onRetry,
  className = '',
}: {
  videoRef: React.RefObject<HTMLVideoElement>;
  active: boolean;
  starting: boolean;
  error: string | null;
  mirror?: boolean;
  bbox?: FaceBoundingBox | null;
  frameSize?: { width: number; height: number };
  boxColor?: string;
  boxLabel?: string;
  onRetry: () => void;
  className?: string;
}) {
  const overlayRef = useRef<HTMLCanvasElement | null>(null);

  useEffect(() => {
    const canvas = overlayRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const w = canvas.width;
    const h = canvas.height;
    ctx.clearRect(0, 0, w, h);

    if (!active || !bbox || !frameSize) return;

    const sx = w / frameSize.width;
    const sy = h / frameSize.height;

    const rawX = bbox.x * sx;
    const bw = bbox.width * sx;
    const x = mirror ? w - rawX - bw : rawX;
    const y = bbox.y * sy;
    const bh = bbox.height * sy;

    // Corner brackets
    const corner = Math.min(24, bw * 0.25, bh * 0.25);
    ctx.strokeStyle = boxColor;
    ctx.lineWidth = 3;
    ctx.lineCap = 'round';

    ctx.beginPath();
    ctx.moveTo(x, y + corner); ctx.lineTo(x, y); ctx.lineTo(x + corner, y);
    ctx.moveTo(x + bw - corner, y); ctx.lineTo(x + bw, y); ctx.lineTo(x + bw, y + corner);
    ctx.moveTo(x, y + bh - corner); ctx.lineTo(x, y + bh); ctx.lineTo(x + corner, y + bh);
    ctx.moveTo(x + bw - corner, y + bh); ctx.lineTo(x + bw, y + bh); ctx.lineTo(x + bw, y + bh - corner);
    ctx.stroke();

    // Subtle box outline
    ctx.strokeStyle = `${boxColor}55`;
    ctx.lineWidth = 1;
    ctx.strokeRect(x, y, bw, bh);

    // 5 landmarks
    ctx.fillStyle = boxColor;
    for (const pt of bbox.landmarks) {
      const lx = mirror ? w - pt.x * sx : pt.x * sx;
      const ly = pt.y * sy;
      ctx.beginPath();
      ctx.arc(lx, ly, 2.5, 0, Math.PI * 2);
      ctx.fill();
    }

    if (boxLabel) {
      ctx.font = '600 13px "Segoe UI", sans-serif';
      const padX = 10;
      const textW = ctx.measureText(boxLabel).width;
      const pillY = Math.max(8, y - 30);
      ctx.fillStyle = 'rgba(7, 12, 23, 0.85)';
      ctx.strokeStyle = boxColor;
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.roundRect(x, pillY, textW + padX * 2, 24, 6);
      ctx.fill();
      ctx.stroke();
      ctx.fillStyle = '#F8FAFC';
      ctx.fillText(boxLabel, x + padX, pillY + 16);
    }
  }, [active, bbox, boxColor, boxLabel, frameSize, mirror]);

  return (
    <div className={`relative bg-navy-950 border border-navy-700/80 rounded-2xl overflow-hidden ${className}`}>
      <video
        ref={videoRef}
        playsInline
        muted
        className={`w-full h-full object-cover ${mirror ? '-scale-x-100' : ''} ${active ? 'opacity-100' : 'opacity-0'} transition-opacity duration-300`}
      />

      <canvas
        ref={overlayRef}
        width={640}
        height={480}
        className="absolute inset-0 w-full h-full object-cover pointer-events-none"
      />

      {active && (
        <div className="absolute top-3 left-3 flex items-center gap-2 bg-navy-950/90 border border-emerald-500/40 rounded-full px-3 py-1">
          <span className="inline-flex rounded-full h-2 w-2 bg-emerald-500" />
          <span className="text-[11px] font-semibold text-emerald-300">KAMERA AKTIF</span>
        </div>
      )}

      {!active && (
        <div className="absolute inset-0 flex items-center justify-center p-6 bg-navy-950/95">
          {starting ? (
            <div className="flex flex-col items-center gap-2 text-slate-300">
              <Loader2 className="w-7 h-7 animate-spin text-brand-cyan" />
              <p className="text-xs font-medium">Menghubungkan kamera lokal...</p>
            </div>
          ) : error ? (
            <CameraPermissionGuide error={error} onRetry={onRetry} />
          ) : (
            <div className="flex flex-col items-center gap-2 text-slate-500">
              <Camera className="w-10 h-10 opacity-40" />
              <p className="text-xs">Kamera belum diaktifkan</p>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
