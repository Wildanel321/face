import type { AttendanceActionResult } from '@shared/types';

const ENABLED_KEY = 'wfa_voice_enabled';
const VOLUME_KEY = 'wfa_voice_volume';

let audioCtx: AudioContext | null = null;
let lastReadyAt = 0;
let lastUnknownAt = 0;
let lastLivenessAt = 0;
let listeners = new Set<() => void>();

export function isVoiceEnabled(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    const raw = window.localStorage.getItem(ENABLED_KEY);
    return raw === null ? true : raw === 'true';
  } catch {
    return true;
  }
}

export function setVoiceEnabled(enabled: boolean): void {
  if (typeof window === 'undefined') return;
  try {
    window.localStorage.setItem(ENABLED_KEY, String(enabled));
    if (!enabled && 'speechSynthesis' in window) {
      window.speechSynthesis.cancel();
    }
  } catch {
    // ignore storage errors
  }
  listeners.forEach((fn) => fn());
}

export function getVoiceVolume(): number {
  if (typeof window === 'undefined') return 0.9;
  try {
    const raw = Number.parseFloat(window.localStorage.getItem(VOLUME_KEY) ?? '0.9');
    return Number.isFinite(raw) ? Math.max(0.1, Math.min(1, raw)) : 0.9;
  } catch {
    return 0.9;
  }
}

export function setVoiceVolume(volume: number): void {
  if (typeof window === 'undefined') return;
  const clamped = Math.max(0.1, Math.min(1, volume));
  try {
    window.localStorage.setItem(VOLUME_KEY, String(clamped));
  } catch {
    // ignore
  }
  listeners.forEach((fn) => fn());
}

export function subscribeVoiceSettings(cb: () => void): () => void {
  listeners.add(cb);
  return () => {
    listeners.delete(cb);
  };
}

function getAudioContext(): AudioContext | null {
  if (typeof window === 'undefined') return null;
  try {
    const Ctx =
      window.AudioContext ||
      (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!Ctx) return null;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new Ctx();
    }
    if (audioCtx.state === 'suspended') {
      audioCtx.resume().catch(() => {});
    }
    return audioCtx;
  } catch {
    return null;
  }
}

function playTone(
  ctx: AudioContext,
  freq: number,
  startOffsetSec: number,
  durationSec: number,
  gainPeak: number,
  type: OscillatorType = 'sine'
): void {
  const now = ctx.currentTime + startOffsetSec;
  const osc = ctx.createOscillator();
  const gain = ctx.createGain();
  osc.type = type;
  osc.frequency.setValueAtTime(freq, now);
  gain.gain.setValueAtTime(0.0001, now);
  gain.gain.exponentialRampToValueAtTime(gainPeak, now + 0.015);
  gain.gain.exponentialRampToValueAtTime(0.0001, now + durationSec);
  osc.connect(gain);
  gain.connect(ctx.destination);
  osc.start(now);
  osc.stop(now + durationSec + 0.02);
}

export function playChime(kind: 'ready' | 'success' | 'warning' | 'error'): void {
  if (!isVoiceEnabled()) return;
  const ctx = getAudioContext();
  if (!ctx) return;
  const vol = getVoiceVolume() * 0.16;

  try {
    if (kind === 'ready') {
      // Clean ascending triad
      playTone(ctx, 523.25, 0.0, 0.14, vol, 'sine'); // C5
      playTone(ctx, 659.25, 0.11, 0.14, vol, 'sine'); // E5
      playTone(ctx, 783.99, 0.22, 0.22, vol * 1.1, 'sine'); // G5
    } else if (kind === 'success') {
      playTone(ctx, 587.33, 0.0, 0.12, vol, 'sine'); // D5
      playTone(ctx, 880.0, 0.1, 0.2, vol * 1.1, 'sine'); // A5
    } else if (kind === 'warning') {
      playTone(ctx, 440.0, 0.0, 0.14, vol, 'triangle');
      playTone(ctx, 392.0, 0.15, 0.18, vol, 'triangle');
    } else {
      playTone(ctx, 293.66, 0.0, 0.16, vol, 'triangle');
      playTone(ctx, 220.0, 0.16, 0.24, vol, 'triangle');
    }
  } catch {
    // ignore audio playback restrictions
  }
}

function pickBestVoice(preferredLang: 'id-ID' | 'en-US'): SpeechSynthesisVoice | null {
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return null;
  const voices = window.speechSynthesis.getVoices();
  if (!voices.length) return null;

  const prefix = preferredLang.slice(0, 2).toLowerCase();
  const exact = voices.find((v) => v.lang.toLowerCase() === preferredLang.toLowerCase());
  if (exact) return exact;

  const partial = voices.find((v) => v.lang.toLowerCase().startsWith(prefix));
  if (partial) return partial;

  const english = voices.find((v) => v.lang.toLowerCase().startsWith('en'));
  if (english) return english;

  return voices[0] ?? null;
}

export function speakText(text: string, lang: 'id-ID' | 'en-US' = 'id-ID'): void {
  if (!isVoiceEnabled() || !text.trim()) return;
  if (typeof window === 'undefined' || !('speechSynthesis' in window)) return;

  try {
    const synth = window.speechSynthesis;
    synth.cancel();
    const utter = new SpeechSynthesisUtterance(text);
    const voice = pickBestVoice(lang);
    if (voice) {
      utter.voice = voice;
      utter.lang = voice.lang;
    } else {
      utter.lang = lang;
    }
    utter.rate = 0.98;
    utter.pitch = 1.0;
    utter.volume = getVoiceVolume();
    synth.speak(utter);
  } catch {
    // never break attendance workflow on TTS errors
  }
}

/**
 * Announces "System ready to use" with a subtle startup chime.
 * Debounced so StrictMode double-mounts or rapid transitions never repeat it.
 */
export function announceSystemReady(force = false): void {
  const now = Date.now();
  if (!force && now - lastReadyAt < 4000) return;
  lastReadyAt = now;
  playChime('ready');
  // Slight delay so the chime rings cleanly before speech starts
  window.setTimeout(() => {
    speakText('System ready to use.', 'en-US');
  }, 320);
}

export function announceAttendance(result: AttendanceActionResult): void {
  if (!isVoiceEnabled()) return;
  const name = result.employee?.fullName ?? '';

  if (result.success && result.code === 'CHECK_IN_SUCCESS') {
    playChime('success');
    const isLate = result.record?.status === 'LATE';
    const msg = isLate
      ? `Absensi berhasil. ${name}, status terlambat.`
      : `Absensi berhasil. Selamat datang, ${name}, hadir.`;
    window.setTimeout(() => speakText(msg, 'id-ID'), 220);
    return;
  }

  if (result.success && result.code === 'CHECK_OUT_SUCCESS') {
    playChime('success');
    const msg = `Absensi pulang berhasil. Terima kasih, ${name}.`;
    window.setTimeout(() => speakText(msg, 'id-ID'), 220);
    return;
  }

  if (result.code === 'ALREADY_CHECKED_IN') {
    playChime('warning');
    window.setTimeout(() => speakText(`${name} sudah absen masuk.`, 'id-ID'), 220);
    return;
  }

  if (result.code === 'ALREADY_CHECKED_OUT') {
    playChime('warning');
    window.setTimeout(() => speakText(`${name} sudah absen pulang hari ini.`, 'id-ID'), 220);
    return;
  }

  if (result.code === 'UNKNOWN_PERSON') {
    announceUnknownFace(true);
    return;
  }

  if (result.code === 'ON_LEAVE') {
    playChime('warning');
    window.setTimeout(() => speakText(`${name} tercatat sedang cuti atau izin.`, 'id-ID'), 220);
    return;
  }

  if (result.code === 'HOLIDAY' || result.code === 'OFF_DAY') {
    playChime('warning');
    window.setTimeout(() => speakText('Hari ini bukan jadwal hari kerja.', 'id-ID'), 220);
    return;
  }

  if (result.code === 'OUTSIDE_HOURS') {
    playChime('warning');
    window.setTimeout(() => speakText('Absensi di luar jam yang diizinkan.', 'id-ID'), 220);
    return;
  }

  playChime('error');
  window.setTimeout(() => speakText(result.message || 'Absensi gagal.', 'id-ID'), 220);
}

export function announceUnknownFace(force = false): void {
  const now = Date.now();
  if (!force && now - lastUnknownAt < 6000) return;
  lastUnknownAt = now;
  playChime('error');
  window.setTimeout(() => speakText('Wajah tidak dikenali.', 'id-ID'), 220);
}

export function announceLivenessFailed(): void {
  const now = Date.now();
  if (now - lastLivenessAt < 8000) return;
  lastLivenessAt = now;
  playChime('warning');
  window.setTimeout(() => speakText('Verifikasi keaslian gagal. Silakan hadap kamera.', 'id-ID'), 220);
}

export function announceEnrollmentSuccess(employeeName: string): void {
  playChime('success');
  window.setTimeout(() => {
    speakText(`Pendaftaran wajah berhasil untuk ${employeeName}.`, 'id-ID');
  }, 220);
}
