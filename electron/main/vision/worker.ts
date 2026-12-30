import { parentPort, workerData } from 'node:worker_threads';
import type { ActiveChallengeType } from '../../shared/types';
import type { RecognitionConfig } from './engine';
import { FaceRecognitionEngine, type CachedTemplate } from './engine';

interface WorkerMessage {
  id: number;
  type: 'INIT' | 'SET_TEMPLATES' | 'RESET_LIVENESS' | 'ANALYZE_ENROLL' | 'RECOGNIZE' | 'MATCH_EMBEDDING' | 'STATUS' | 'DISPOSE';
  payload?: unknown;
}

const modelsDir = (workerData as { modelsDir: string }).modelsDir;
const engine = new FaceRecognitionEngine(modelsDir);

parentPort?.on('message', async (msg: WorkerMessage) => {
  try {
    switch (msg.type) {
      case 'INIT': {
        const ok = await engine.init();
        parentPort?.postMessage({ id: msg.id, ok: true, data: { loaded: ok, status: engine.getStatus() } });
        break;
      }
      case 'STATUS': {
        parentPort?.postMessage({ id: msg.id, ok: true, data: engine.getStatus() });
        break;
      }
      case 'SET_TEMPLATES': {
        engine.setTemplateCache(msg.payload as CachedTemplate[]);
        parentPort?.postMessage({ id: msg.id, ok: true, data: true });
        break;
      }
      case 'RESET_LIVENESS': {
        engine.resetLiveness();
        parentPort?.postMessage({ id: msg.id, ok: true, data: true });
        break;
      }
      case 'ANALYZE_ENROLL': {
        const { rgba, width, height, config } = msg.payload as {
          rgba: Uint8Array;
          width: number;
          height: number;
          config: Omit<RecognitionConfig, 'threshold' | 'livenessMode'>;
        };
        const res = await engine.analyzeFrameForEnrollment(rgba, width, height, config);
        parentPort?.postMessage({ id: msg.id, ok: true, data: res });
        break;
      }
      case 'RECOGNIZE': {
        const { rgba, width, height, config, challenge } = msg.payload as {
          rgba: Uint8Array;
          width: number;
          height: number;
          config: RecognitionConfig;
          challenge?: { type: ActiveChallengeType; completed?: boolean };
        };
        const res = await engine.recognizeFrame(rgba, width, height, config, challenge);
        parentPort?.postMessage({ id: msg.id, ok: true, data: res });
        break;
      }
      case 'MATCH_EMBEDDING': {
        const { embedding, threshold, excludeEmployeeId } = msg.payload as {
          embedding: number[];
          threshold: number;
          excludeEmployeeId?: number;
        };
        const res = engine.matchEmbedding(embedding, threshold, excludeEmployeeId);
        parentPort?.postMessage({ id: msg.id, ok: true, data: res });
        break;
      }
      case 'DISPOSE': {
        await engine.dispose();
        parentPort?.postMessage({ id: msg.id, ok: true, data: true });
        break;
      }
      default:
        parentPort?.postMessage({ id: msg.id, ok: false, error: `Unknown worker message type` });
    }
  } catch (err) {
    parentPort?.postMessage({
      id: msg.id,
      ok: false,
      error: err instanceof Error ? err.message : String(err),
    });
  }
});
