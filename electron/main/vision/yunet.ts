import * as ort from 'onnxruntime-node';
import type { FaceBoundingBox } from '../../shared/types';
import { nms } from './math';

const STRIDES = [8, 16, 32] as const;

export class YuNetDetector {
  private session: ort.InferenceSession | null = null;
  private inputName = 'input';
  private modelPath: string;
  private targetSize = 640; // YuNet 2023mar default fixed working resolution
  private fixedHeight: number | null = 640;
  private fixedWidth: number | null = 640;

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
    this.inputName = this.session.inputNames[0] || 'input';

    // Read input shape metadata if fixed
    const meta = (this.session as unknown as { inputMetadata?: Array<{ dimensions?: Array<number | string> }> }).inputMetadata;
    const dims = meta?.[0]?.dimensions;
    if (Array.isArray(dims) && dims.length === 4) {
      const h = dims[2];
      const w = dims[3];
      if (typeof h === 'number' && h > 0) this.fixedHeight = h;
      if (typeof w === 'number' && w > 0) this.fixedWidth = w;
    }

    return { inputNames: this.session.inputNames, outputNames: this.session.outputNames };
  }

  isReady(): boolean {
    return this.session !== null;
  }

  private preprocess(rgba: Uint8Array, srcW: number, srcH: number, dstW: number, dstH: number): {
    tensor: ort.Tensor;
    scale: number;
    padX: number;
    padY: number;
  } {
    // Letterbox preserving aspect ratio so faces aren't distorted
    const scale = Math.min(dstW / srcW, dstH / srcH);
    const resizedW = Math.round(srcW * scale);
    const resizedH = Math.round(srcH * scale);
    const padX = Math.floor((dstW - resizedW) / 2);
    const padY = Math.floor((dstH - resizedH) / 2);

    const plane = dstW * dstH;
    const data = new Float32Array(3 * plane); // zero-padded (black)

    for (let y = 0; y < resizedH; y++) {
      const sy = Math.min(srcH - 1, Math.floor(y / scale));
      const dstRow = (y + padY) * dstW;
      const srcRow = sy * srcW;
      for (let x = 0; x < resizedW; x++) {
        const sx = Math.min(srcW - 1, Math.floor(x / scale));
        const p = (srcRow + sx) * 4;
        const idx = dstRow + x + padX;
        // BGR float32 [0..255]
        data[idx] = rgba[p + 2];
        data[plane + idx] = rgba[p + 1];
        data[2 * plane + idx] = rgba[p];
      }
    }

    const tensor = new ort.Tensor('float32', data, [1, 3, dstH, dstW]);
    return { tensor, scale, padX, padY };
  }

  async detect(
    rgba: Uint8Array,
    srcW: number,
    srcH: number,
    scoreThreshold = 0.65,
    nmsThreshold = 0.3
  ): Promise<FaceBoundingBox[]> {
    if (!this.session) {
      await this.init();
    }
    const dstW = this.fixedWidth ?? this.targetSize;
    const dstH = this.fixedHeight ?? this.targetSize;
    const { tensor, scale, padX, padY } = this.preprocess(rgba, srcW, srcH, dstW, dstH);

    const outputs = await this.session!.run({ [this.inputName]: tensor });
    const candidates: FaceBoundingBox[] = [];

    for (const stride of STRIDES) {
      const clsT = outputs[`cls_${stride}`];
      const objT = outputs[`obj_${stride}`];
      const bboxT = outputs[`bbox_${stride}`];
      const kpsT = outputs[`kps_${stride}`];
      if (!clsT || !objT || !bboxT || !kpsT) continue;

      const cls = clsT.data as Float32Array;
      const obj = objT.data as Float32Array;
      const bbox = bboxT.data as Float32Array;
      const kps = kpsT.data as Float32Array;

      const cols = Math.floor(dstW / stride);
      const rows = Math.floor(dstH / stride);

      for (let r = 0; r < rows; r++) {
        for (let c = 0; c < cols; c++) {
          const i = r * cols + c;
          const clsScore = Math.max(0, Math.min(1, cls[i]));
          const objScore = Math.max(0, Math.min(1, obj[i]));
          const score = Math.sqrt(clsScore * objScore);
          if (score < scoreThreshold) continue;

          const bOff = i * 4;
          const cx = (c + bbox[bOff]) * stride;
          const cy = (r + bbox[bOff + 1]) * stride;
          const w = Math.exp(bbox[bOff + 2]) * stride;
          const h = Math.exp(bbox[bOff + 3]) * stride;

          const x1 = (cx - w / 2 - padX) / scale;
          const y1 = (cy - h / 2 - padY) / scale;
          const bw = w / scale;
          const bh = h / scale;

          const kOff = i * 10;
          const landmarks: Array<{ x: number; y: number }> = [];
          for (let n = 0; n < 5; n++) {
            const lx = ((c + kps[kOff + n * 2]) * stride - padX) / scale;
            const ly = ((r + kps[kOff + n * 2 + 1]) * stride - padY) / scale;
            landmarks.push({ x: lx, y: ly });
          }

          candidates.push({
            x: x1,
            y: y1,
            width: bw,
            height: bh,
            score,
            landmarks,
          });
        }
      }
    }

    return nms(candidates, nmsThreshold, 20);
  }

  async dispose(): Promise<void> {
    if (this.session) {
      await this.session.release();
      this.session = null;
    }
  }
}
