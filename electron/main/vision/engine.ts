import fs from 'node:fs';
import path from 'node:path';
import type {
  ActiveChallengeType,
  FrameAnalyzeResult,
  LivenessMode,
  RecognitionResult,
} from '../../shared/types';
import { RECOGNITION_LABELS } from '../../shared/i18n';
import { logger } from '../logger';
import { cosineSimilarity, evaluateFaceQuality } from './math';
import { YuNetDetector } from './yunet';
import { SFaceRecognizer } from './sface';
import { LivenessVerifier } from './liveness';

export interface CachedTemplate {
  employeeId: number;
  employeeCode: string;
  fullName: string;
  department: string;
  position: string;
  embedding: number[];
}

export interface RecognitionConfig {
  threshold: number;
  minFaceWidthRatio: number;
  minBlurScore: number;
  minBrightness: number;
  maxBrightness: number;
  livenessMode: LivenessMode;
}

export const YUNET_FILE = 'face_detection_yunet_2023mar.onnx';
export const SFACE_FILE = 'face_recognition_sface_2021dec.onnx';
export const SFACE_MODEL_VERSION = 'sface-2021dec-v1';

export class FaceRecognitionEngine {
  private detector: YuNetDetector;
  private recognizer: SFaceRecognizer;
  private liveness = new LivenessVerifier();
  private templates: CachedTemplate[] = [];
  private initialized = false;
  private initError: string | null = null;
  private modelsDir: string;

  constructor(modelsDir: string) {
    this.modelsDir = modelsDir;
    this.detector = new YuNetDetector(path.join(modelsDir, YUNET_FILE));
    this.recognizer = new SFaceRecognizer(path.join(modelsDir, SFACE_FILE));
  }

  async init(): Promise<boolean> {
    if (this.initialized) return true;
    try {
      const yunetPath = path.join(this.modelsDir, YUNET_FILE);
      const sfacePath = path.join(this.modelsDir, SFACE_FILE);
      if (!fs.existsSync(yunetPath)) {
        throw new Error(`Model deteksi wajah tidak ditemukan: ${yunetPath}`);
      }
      if (!fs.existsSync(sfacePath)) {
        throw new Error(`Model pengenalan wajah tidak ditemukan: ${sfacePath}`);
      }
      const detMeta = await this.detector.init();
      const recMeta = await this.recognizer.init();
      this.initialized = true;
      this.initError = null;
      logger.info('VisionEngine', 'ONNX models loaded successfully', {
        detectorInputs: detMeta.inputNames,
        detectorOutputs: detMeta.outputNames,
        recognizerInputs: recMeta.inputNames,
        recognizerOutputs: recMeta.outputNames,
      });
      return true;
    } catch (err) {
      this.initError = err instanceof Error ? err.message : 'Gagal memuat model ONNX';
      logger.error('VisionEngine', 'Model initialization failed', { error: this.initError });
      return false;
    }
  }

  isReady(): boolean {
    return this.initialized;
  }

  getStatus(): {
    loaded: boolean;
    error: string | null;
    templateCount: number;
    detectorReady: boolean;
    recognizerReady: boolean;
  } {
    return {
      loaded: this.initialized,
      error: this.initError,
      templateCount: this.templates.length,
      detectorReady: this.detector.isReady(),
      recognizerReady: this.recognizer.isReady(),
    };
  }

  setTemplateCache(templates: CachedTemplate[]): void {
    this.templates = templates;
    logger.info('VisionEngine', 'Template cache refreshed', { count: templates.length });
  }

  resetLiveness(): void {
    this.liveness.reset();
  }

  async analyzeFrameForEnrollment(
    rgba: Uint8Array,
    width: number,
    height: number,
    config: Omit<RecognitionConfig, 'threshold' | 'livenessMode'>
  ): Promise<FrameAnalyzeResult> {
    const start = performance.now();
    try {
      if (!this.initialized) {
        const ok = await this.init();
        if (!ok) {
          return {
            state: 'PROCESSING_ERROR',
            faceCount: 0,
            bbox: null,
            quality: null,
            liveness: null,
            latencyMs: Math.round(performance.now() - start),
            message: this.initError || RECOGNITION_LABELS.id.PROCESSING_ERROR,
          };
        }
      }

      const faces = await this.detector.detect(rgba, width, height, 0.7, 0.3);
      if (faces.length === 0) {
        return {
          state: 'NO_FACE',
          faceCount: 0,
          bbox: null,
          quality: null,
          liveness: null,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.NO_FACE,
        };
      }
      if (faces.length > 1) {
        return {
          state: 'MULTIPLE_FACES',
          faceCount: faces.length,
          bbox: faces[0],
          quality: null,
          liveness: null,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.MULTIPLE_FACES,
        };
      }

      const face = faces[0];
      const quality = evaluateFaceQuality(rgba, width, height, face, config);
      if (quality.faceWidthRatio < config.minFaceWidthRatio) {
        return {
          state: 'FACE_TOO_SMALL',
          faceCount: 1,
          bbox: face,
          quality,
          liveness: null,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.FACE_TOO_SMALL,
        };
      }
      if (!quality.ok) {
        return {
          state: 'LOW_IMAGE_QUALITY',
          faceCount: 1,
          bbox: face,
          quality,
          liveness: null,
          latencyMs: Math.round(performance.now() - start),
          message: quality.issues[0] || RECOGNITION_LABELS.id.LOW_IMAGE_QUALITY,
        };
      }

      const embedding = await this.recognizer.extractEmbedding(rgba, width, height, face);
      return {
        state: 'MATCH_FOUND',
        faceCount: 1,
        bbox: face,
        quality,
        liveness: null,
        embedding,
        latencyMs: Math.round(performance.now() - start),
        message: 'Sampel wajah memenuhi syarat kualitas.',
      };
    } catch (err) {
      logger.error('VisionEngine', 'Enrollment frame analysis failed', {
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        state: 'PROCESSING_ERROR',
        faceCount: 0,
        bbox: null,
        quality: null,
        liveness: null,
        latencyMs: Math.round(performance.now() - start),
        message: RECOGNITION_LABELS.id.PROCESSING_ERROR,
      };
    }
  }

  /**
   * Matches an embedding against active templates in memory using cosine similarity.
   * Aggregates per-employee max similarity across multiple enrollment samples.
   */
  matchEmbedding(
    embedding: number[],
    threshold: number,
    excludeEmployeeId?: number
  ): { employee: CachedTemplate | null; similarity: number } {
    let bestScore = -1;
    let bestTemplate: CachedTemplate | null = null;
    for (const tpl of this.templates) {
      if (excludeEmployeeId !== undefined && tpl.employeeId === excludeEmployeeId) continue;
      const sim = cosineSimilarity(embedding, tpl.embedding);
      if (sim > bestScore) {
        bestScore = sim;
        bestTemplate = tpl;
      }
    }
    if (bestTemplate && bestScore >= threshold) {
      return { employee: bestTemplate, similarity: Math.round(bestScore * 10000) / 10000 };
    }
    return { employee: null, similarity: bestScore >= 0 ? Math.round(bestScore * 10000) / 10000 : 0 };
  }

  async recognizeFrame(
    rgba: Uint8Array,
    width: number,
    height: number,
    config: RecognitionConfig,
    challenge?: { type: ActiveChallengeType; completed?: boolean }
  ): Promise<RecognitionResult> {
    const start = performance.now();
    try {
      if (!this.initialized) {
        const ok = await this.init();
        if (!ok) {
          return {
            state: 'PROCESSING_ERROR',
            faceCount: 0,
            bbox: null,
            quality: null,
            liveness: null,
            matchedEmployee: null,
            similarity: null,
            threshold: config.threshold,
            latencyMs: Math.round(performance.now() - start),
            message: this.initError || RECOGNITION_LABELS.id.PROCESSING_ERROR,
          };
        }
      }

      const faces = await this.detector.detect(rgba, width, height, 0.65, 0.3);
      if (faces.length === 0) {
        this.liveness.reset();
        return {
          state: 'NO_FACE',
          faceCount: 0,
          bbox: null,
          quality: null,
          liveness: null,
          matchedEmployee: null,
          similarity: null,
          threshold: config.threshold,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.NO_FACE,
        };
      }
      if (faces.length > 1) {
        return {
          state: 'MULTIPLE_FACES',
          faceCount: faces.length,
          bbox: faces[0],
          quality: null,
          liveness: null,
          matchedEmployee: null,
          similarity: null,
          threshold: config.threshold,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.MULTIPLE_FACES,
        };
      }

      const face = faces[0];
      const quality = evaluateFaceQuality(rgba, width, height, face, config);
      if (quality.faceWidthRatio < config.minFaceWidthRatio) {
        return {
          state: 'FACE_TOO_SMALL',
          faceCount: 1,
          bbox: face,
          quality,
          liveness: null,
          matchedEmployee: null,
          similarity: null,
          threshold: config.threshold,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.FACE_TOO_SMALL,
        };
      }
      if (!quality.ok) {
        return {
          state: 'LOW_IMAGE_QUALITY',
          faceCount: 1,
          bbox: face,
          quality,
          liveness: null,
          matchedEmployee: null,
          similarity: null,
          threshold: config.threshold,
          latencyMs: Math.round(performance.now() - start),
          message: quality.issues[0] || RECOGNITION_LABELS.id.LOW_IMAGE_QUALITY,
        };
      }

      const liveness = this.liveness.evaluate(rgba, width, height, face, config.livenessMode, challenge);
      if (!liveness.passed) {
        return {
          state: 'LIVENESS_FAILED',
          faceCount: 1,
          bbox: face,
          quality,
          liveness,
          matchedEmployee: null,
          similarity: null,
          threshold: config.threshold,
          latencyMs: Math.round(performance.now() - start),
          message: liveness.reason,
        };
      }

      const embedding = await this.recognizer.extractEmbedding(rgba, width, height, face);
      const { employee, similarity } = this.matchEmbedding(embedding, config.threshold);
      if (!employee) {
        return {
          state: 'UNKNOWN_PERSON',
          faceCount: 1,
          bbox: face,
          quality,
          liveness,
          matchedEmployee: null,
          similarity,
          threshold: config.threshold,
          latencyMs: Math.round(performance.now() - start),
          message: RECOGNITION_LABELS.id.UNKNOWN_PERSON,
        };
      }

      return {
        state: 'MATCH_FOUND',
        faceCount: 1,
        bbox: face,
        quality,
        liveness,
        matchedEmployee: {
          id: employee.employeeId,
          employeeCode: employee.employeeCode,
          fullName: employee.fullName,
          department: employee.department,
          position: employee.position,
        },
        similarity,
        threshold: config.threshold,
        latencyMs: Math.round(performance.now() - start),
        message: RECOGNITION_LABELS.id.MATCH_FOUND,
      };
    } catch (err) {
      logger.error('VisionEngine', 'Face recognition error', {
        error: err instanceof Error ? err.message : String(err),
      });
      return {
        state: 'PROCESSING_ERROR',
        faceCount: 0,
        bbox: null,
        quality: null,
        liveness: null,
        matchedEmployee: null,
        similarity: null,
        threshold: config.threshold,
        latencyMs: Math.round(performance.now() - start),
        message: RECOGNITION_LABELS.id.PROCESSING_ERROR,
      };
    }
  }

  async dispose(): Promise<void> {
    this.templates = [];
    await this.detector.dispose();
    await this.recognizer.dispose();
    this.initialized = false;
  }
}
