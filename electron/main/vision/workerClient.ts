import path from 'node:path';
import { Worker } from 'node:worker_threads';
import type { ActiveChallengeType, FrameAnalyzeResult, RecognitionResult } from '../../shared/types';
import type { CachedTemplate, RecognitionConfig } from './engine';
import { logger } from '../logger';

interface PendingRequest {
  resolve: (value: unknown) => void;
  reject: (err: Error) => void;
  timer: NodeJS.Timeout;
}

/**
 * Non-blocking host for the dedicated ONNX Runtime worker thread.
 * Keeps Electron's main & UI threads silky smooth during live webcam inference.
 */
export class VisionWorkerClient {
  private worker: Worker | null = null;
  private reqId = 1;
  private pending = new Map<number, PendingRequest>();
  private modelsDir: string;
  private cachedTemplates: CachedTemplate[] = [];
  private loaded = false;

  constructor(modelsDir: string) {
    this.modelsDir = modelsDir;
  }

  private ensureWorker(): Worker {
    if (this.worker) return this.worker;
    const workerScript = path.join(__dirname, 'worker.js');
    const worker = new Worker(workerScript, {
      workerData: { modelsDir: this.modelsDir },
    });

    worker.on('message', (msg: { id: number; ok: boolean; data?: unknown; error?: string }) => {
      const p = this.pending.get(msg.id);
      if (!p) return;
      clearTimeout(p.timer);
      this.pending.delete(msg.id);
      if (msg.ok) p.resolve(msg.data);
      else p.reject(new Error(msg.error || 'Worker error'));
    });

    worker.on('error', (err) => {
      logger.error('VisionWorker', 'Worker thread error', { error: err.message });
      this.loaded = false;
      for (const [, p] of this.pending) {
        clearTimeout(p.timer);
        p.reject(err);
      }
      this.pending.clear();
      this.worker = null;
    });

    worker.on('exit', (code) => {
      if (code !== 0) {
        logger.warn('VisionWorker', 'Worker exited unexpectedly', { code });
      }
      this.loaded = false;
      this.worker = null;
    });

    this.worker = worker;
    return worker;
  }

  private call<T>(type: string, payload?: unknown, timeoutMs = 15000): Promise<T> {
    const worker = this.ensureWorker();
    const id = this.reqId++;
    return new Promise<T>((resolve, reject) => {
      const timer = setTimeout(() => {
        this.pending.delete(id);
        reject(new Error(`Timeout pemrosesan pengenalan wajah (${timeoutMs} ms).`));
      }, timeoutMs);
      this.pending.set(id, {
        resolve: resolve as (v: unknown) => void,
        reject,
        timer,
      });
      worker.postMessage({ id, type, payload });
    });
  }

  async init(): Promise<boolean> {
    try {
      const res = await this.call<{ loaded: boolean }>('INIT', undefined, 30000);
      this.loaded = res.loaded;
      if (this.loaded && this.cachedTemplates.length > 0) {
        await this.call('SET_TEMPLATES', this.cachedTemplates);
      }
      return this.loaded;
    } catch (err) {
      logger.error('VisionWorker', 'Failed to initialize worker', {
        error: err instanceof Error ? err.message : String(err),
      });
      return false;
    }
  }

  isLoaded(): boolean {
    return this.loaded;
  }

  async getStatus(): Promise<{ loaded: boolean; error: string | null; templateCount: number }> {
    if (!this.worker) {
      return { loaded: false, error: null, templateCount: this.cachedTemplates.length };
    }
    return this.call('STATUS');
  }

  async setTemplateCache(templates: CachedTemplate[]): Promise<void> {
    this.cachedTemplates = templates;
    if (this.worker) {
      await this.call('SET_TEMPLATES', templates);
    }
  }

  async resetLiveness(): Promise<void> {
    if (this.worker) {
      await this.call('RESET_LIVENESS');
    }
  }

  async analyzeFrameForEnrollment(
    rgba: Uint8Array,
    width: number,
    height: number,
    config: Omit<RecognitionConfig, 'threshold' | 'livenessMode'>
  ): Promise<FrameAnalyzeResult> {
    return this.call<FrameAnalyzeResult>('ANALYZE_ENROLL', { rgba, width, height, config }, 10000);
  }

  async recognizeFrame(
    rgba: Uint8Array,
    width: number,
    height: number,
    config: RecognitionConfig,
    challenge?: { type: ActiveChallengeType; completed?: boolean }
  ): Promise<RecognitionResult> {
    return this.call<RecognitionResult>('RECOGNIZE', { rgba, width, height, config, challenge }, 10000);
  }

  async matchEmbedding(
    embedding: number[],
    threshold: number,
    excludeEmployeeId?: number
  ): Promise<{ employee: CachedTemplate | null; similarity: number }> {
    return this.call('MATCH_EMBEDDING', { embedding, threshold, excludeEmployeeId });
  }

  async dispose(): Promise<void> {
    if (this.worker) {
      try {
        await this.call('DISPOSE', undefined, 3000);
      } catch {
        // ignore dispose error
      }
      await this.worker.terminate();
      this.worker = null;
      this.loaded = false;
    }
  }
}
