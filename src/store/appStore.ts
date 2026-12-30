import { create } from 'zustand';
import type { AuthState } from '@shared/types';

export interface ToastItem {
  id: number;
  type: 'success' | 'error' | 'warning' | 'info';
  title: string;
  message?: string;
}

export interface KioskConfig {
  appName: string;
  language: 'id' | 'en';
  dateFormat: string;
  timeFormat: '24h' | '12h';
  theme: 'dark' | 'midnight';
  cameraDeviceId: string;
  cameraResolution: '640x480' | '1280x720' | '1920x1080';
  cameraMirror: boolean;
  livenessMode: 'PASSIVE' | 'ACTIVE_CHALLENGE' | 'COMBINED';
  inferenceIntervalMs: number;
  nonBiometricPinEnabled: boolean;
  modelsLoaded: boolean;
}

interface AppStore {
  auth: AuthState | null;
  authLoading: boolean;
  kioskConfig: KioskConfig | null;
  cameraActive: boolean;
  cameraStatusText: string;
  toasts: ToastItem[];
  kioskStandalone: boolean;
  loadAuth: () => Promise<void>;
  setAuth: (auth: AuthState) => void;
  loadKioskConfig: () => Promise<void>;
  setCameraState: (active: boolean, statusText: string) => void;
  setKioskStandalone: (val: boolean) => void;
  notify: (type: ToastItem['type'], title: string, message?: string) => void;
  dismissToast: (id: number) => void;
}

let toastSeq = 1;

export const useAppStore = create<AppStore>((set, get) => ({
  auth: null,
  authLoading: true,
  kioskConfig: null,
  cameraActive: false,
  cameraStatusText: 'Nonaktif',
  toasts: [],
  kioskStandalone: false,

  loadAuth: async () => {
    try {
      const auth = await window.wfaAPI.auth.getState();
      set({ auth, authLoading: false });
    } catch (err) {
      set({ authLoading: false });
      get().notify('error', 'Gagal memeriksa sesi', err instanceof Error ? err.message : undefined);
    }
  },

  setAuth: (auth) => set({ auth }),

  loadKioskConfig: async () => {
    try {
      const cfg = await window.wfaAPI.kiosk.getConfig();
      set({ kioskConfig: cfg });
    } catch {
      // ignore
    }
  },

  setCameraState: (active, statusText) => set({ cameraActive: active, cameraStatusText: statusText }),
  setKioskStandalone: (val) => set({ kioskStandalone: val }),

  notify: (type, title, message) => {
    const id = toastSeq++;
    set((s) => ({ toasts: [...s.toasts.slice(-4), { id, type, title, message }] }));
    setTimeout(() => {
      get().dismissToast(id);
    }, 4500);
  },

  dismissToast: (id) => set((s) => ({ toasts: s.toasts.filter((t) => t.id !== id) })),
}));
