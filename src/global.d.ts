import type { ElectronAPI } from '../electron/preload';

declare global {
  interface Window {
    wfaAPI: ElectronAPI;
  }
}

export {};
