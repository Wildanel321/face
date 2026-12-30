import { useCallback, useEffect, useRef, useState } from 'react';
import { ERROR_MESSAGES_ID } from '@shared/i18n';
import { useAppStore } from '@/store/appStore';

export interface CameraDevice {
  deviceId: string;
  label: string;
}

export function parseResolution(res: '640x480' | '1280x720' | '1920x1080'): { width: number; height: number } {
  const [w, h] = res.split('x').map(Number);
  return { width: w || 640, height: h || 480 };
}

export function useCamera() {
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const streamRef = useRef<MediaStream | null>(null);
  const captureCanvasRef = useRef<HTMLCanvasElement | null>(null);
  const setCameraState = useAppStore((s) => s.setCameraState);

  const [devices, setDevices] = useState<CameraDevice[]>([]);
  const [active, setActive] = useState(false);
  const [starting, setStarting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [resolutionLabel, setResolutionLabel] = useState('');

  const enumerateDevices = useCallback(async (): Promise<CameraDevice[]> => {
    if (!navigator.mediaDevices?.enumerateDevices) return [];
    const list = await navigator.mediaDevices.enumerateDevices();
    const cams = list
      .filter((d) => d.kind === 'videoinput')
      .map((d, i) => ({
        deviceId: d.deviceId,
        label: d.label || `Kamera ${i + 1}`,
      }));
    setDevices(cams);
    return cams;
  }, []);

  const stop = useCallback(() => {
    const hadStream = Boolean(streamRef.current);
    if (streamRef.current) {
      streamRef.current.getTracks().forEach((track) => track.stop());
      streamRef.current = null;
    }
    if (videoRef.current) {
      videoRef.current.srcObject = null;
    }
    setActive((prev) => (prev ? false : prev));
    setResolutionLabel((prev) => (prev ? '' : prev));
    if (hadStream) {
      setCameraState(false, 'Nonaktif');
    }
  }, [setCameraState]);

  const start = useCallback(
    async (deviceId?: string, resolution: '640x480' | '1280x720' | '1920x1080' = '640x480') => {
      stop();
      setStarting(true);
      setError(null);
      setCameraState(false, 'Menghubungkan...');

      try {
        if (!navigator.mediaDevices?.getUserMedia) {
          throw new Error(ERROR_MESSAGES_ID.CAMERA_NOT_FOUND);
        }
        const { width, height } = parseResolution(resolution);
        const videoConstraints: MediaTrackConstraints = {
          width: { ideal: width },
          height: { ideal: height },
          // Low-spec CPU policy: cap preview at 10-15 FPS
          frameRate: { ideal: 12, max: 15 },
        };
        if (deviceId) {
          videoConstraints.deviceId = { exact: deviceId };
        }

        const stream = await navigator.mediaDevices.getUserMedia({ video: videoConstraints, audio: false });
        streamRef.current = stream;

        if (videoRef.current) {
          videoRef.current.srcObject = stream;
          await videoRef.current.play();
        }

        const track = stream.getVideoTracks()[0];
        const settings = track?.getSettings();
        const resStr = settings?.width && settings?.height ? `${settings.width}×${settings.height}` : resolution;
        setResolutionLabel(resStr);

        if (track) {
          track.onended = () => {
            setError('Koneksi kamera terputus. Periksa kabel USB atau sambungkan ulang.');
            stop();
          };
        }

        await enumerateDevices();
        setActive(true);
        setCameraState(true, `Aktif (${resStr})`);
      } catch (err) {
        let msg = err instanceof Error ? err.message : ERROR_MESSAGES_ID.CAMERA_NOT_FOUND;
        const name = (err as { name?: string })?.name;
        if (name === 'NotAllowedError' || name === 'PermissionDeniedError') {
          msg = ERROR_MESSAGES_ID.CAMERA_PERMISSION_DENIED;
        } else if (name === 'NotFoundError' || name === 'DevicesNotFoundError') {
          msg = ERROR_MESSAGES_ID.CAMERA_NOT_FOUND;
        } else if (name === 'NotReadableError' || name === 'TrackStartError') {
          msg = ERROR_MESSAGES_ID.CAMERA_IN_USE;
        }
        setError(msg);
        setActive(false);
        setCameraState(false, 'Gangguan');
      } finally {
        setStarting(false);
      }
    },
    [enumerateDevices, setCameraState, stop]
  );

  const captureFrameRGBA = useCallback((maxWidth = 640): { rgba: Uint8Array; width: number; height: number } | null => {
    const video = videoRef.current;
    if (!video || video.readyState < 2 || video.videoWidth === 0 || video.videoHeight === 0) {
      return null;
    }
    const scale = Math.min(1, maxWidth / video.videoWidth);
    const width = Math.max(64, Math.round(video.videoWidth * scale));
    const height = Math.max(64, Math.round(video.videoHeight * scale));

    if (!captureCanvasRef.current) {
      captureCanvasRef.current = document.createElement('canvas');
    }
    const canvas = captureCanvasRef.current;
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;

    const ctx = canvas.getContext('2d', { willReadFrequently: true });
    if (!ctx) return null;
    ctx.drawImage(video, 0, 0, width, height);
    const imgData = ctx.getImageData(0, 0, width, height);
    return {
      rgba: new Uint8Array(imgData.data.buffer.slice(0)),
      width,
      height,
    };
  }, []);

  // Ensure camera is always released when component unmounts or window closes
  useEffect(() => {
    enumerateDevices().catch(() => {});
    const onUnload = () => stop();
    window.addEventListener('beforeunload', onUnload);
    return () => {
      window.removeEventListener('beforeunload', onUnload);
      stop();
    };
  }, [enumerateDevices, stop]);

  return {
    videoRef,
    devices,
    active,
    starting,
    error,
    resolutionLabel,
    start,
    stop,
    enumerateDevices,
    captureFrameRGBA,
  };
}
