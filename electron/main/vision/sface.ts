import * as ort from 'onnxruntime-node';
import type { FaceBoundingBox } from '../../shared/types';
import { l2Normalize, warpFaceToBGRNCHW } from './math';

export class SFaceRecognizer {
  private session: ort.InferenceSession | null = null;
  private inputName = 'data';
  private outputName = 'fc1';
  private modelPath: string;

  constructor(modelPath: string) {
    this.modelPath = modelPath;
  }

  async init(): Promise<{ inputNames: readonly string[]; outputNames: readonly string[] }> {
    if (this.session) {
      return { inputNames: this.session.inputNames, outputNames: this.session.outputNames };
    }
    this.session = await ort.InferenceSession.create(this.modelPath, {
      executionProviders: ['cpu'],
      graphOptimizationLevel: 'all',
      logSeverityLevel: 3,
    });
    this.inputName = this.session.inputNames[0] || 'data';
    this.outputName = this.session.outputNames[0] || 'fc1';
    return { inputNames: this.session.inputNames, outputNames: this.session.outputNames };
  }

  isReady(): boolean {
    return this.session !== null;
  }

  async extractEmbedding(rgba: Uint8Array, width: number, height: number, face: FaceBoundingBox): Promise<number[]> {
    if (!this.session) {
      await this.init();
    }
    const aligned = warpFaceToBGRNCHW(rgba, width, height, face.landmarks, 112);
    const tensor = new ort.Tensor('float32', aligned, [1, 3, 112, 112]);
    const outputs = await this.session!.run({ [this.inputName]: tensor });
    const outTensor = outputs[this.outputName] ?? Object.values(outputs)[0];
    if (!outTensor) {
      throw new Error('Output embedding SFace kosong.');
    }
    return l2Normalize(outTensor.data as Float32Array);
  }

  async dispose(): Promise<void> {
    if (this.session) {
      await this.session.release();
      this.session = null;
    }
  }
}
