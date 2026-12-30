import type { FaceBoundingBox, FaceQualityMetrics } from '../../shared/types';

export interface Point2D {
  x: number;
  y: number;
}

// Standard 5-point facial landmarks for 112x112 SFace/ArcFace alignment
export const SFACE_REF_LANDMARKS: Point2D[] = [
  { x: 38.2946, y: 51.6963 }, // right eye (image left)
  { x: 73.5318, y: 51.5014 }, // left eye (image right)
  { x: 56.0252, y: 71.7366 }, // nose tip
  { x: 41.5493, y: 92.3655 }, // right mouth corner
  { x: 70.7299, y: 92.2041 }, // left mouth corner
];

export interface SimilarityTransform2D {
  a: number; // s * cos(theta)
  b: number; // s * sin(theta)
  tx: number;
  ty: number;
}

/**
 * Closed-form least-squares 2D similarity transform (Umeyama 1991, 2D case)
 * mapping source landmarks `src` to destination landmarks `dst`:
 *   x' = a * x - b * y + tx
 *   y' = b * x + a * y + ty
 */
export function estimateSimilarityTransform(src: Point2D[], dst: Point2D[]): SimilarityTransform2D {
  const n = Math.min(src.length, dst.length);
  if (n < 2) {
    throw new Error('Minimal 2 titik landmark diperlukan untuk transformasi kesebangunan.');
  }
  let srcMeanX = 0;
  let srcMeanY = 0;
  let dstMeanX = 0;
  let dstMeanY = 0;
  for (let i = 0; i < n; i++) {
    srcMeanX += src[i].x;
    srcMeanY += src[i].y;
    dstMeanX += dst[i].x;
    dstMeanY += dst[i].y;
  }
  srcMeanX /= n;
  srcMeanY /= n;
  dstMeanX /= n;
  dstMeanY /= n;

  let denom = 0;
  let numA = 0;
  let numB = 0;
  for (let i = 0; i < n; i++) {
    const sx = src[i].x - srcMeanX;
    const sy = src[i].y - srcMeanY;
    const dx = dst[i].x - dstMeanX;
    const dy = dst[i].y - dstMeanY;
    denom += sx * sx + sy * sy;
    numA += sx * dx + sy * dy;
    numB += sx * dy - sy * dx;
  }
  if (denom < 1e-8) {
    return { a: 1, b: 0, tx: dstMeanX - srcMeanX, ty: dstMeanY - srcMeanY };
  }
  const a = numA / denom;
  const b = numB / denom;
  const tx = dstMeanX - (a * srcMeanX - b * srcMeanY);
  const ty = dstMeanY - (b * srcMeanX + a * srcMeanY);
  return { a, b, tx, ty };
}

/**
 * Aligns and crops a face from an RGBA image buffer into a BGR float32 NCHW tensor
 * [1, 3, outSize, outSize] with pixel values in [0, 255] using bilinear interpolation.
 */
export function warpFaceToBGRNCHW(
  rgba: Uint8Array,
  srcW: number,
  srcH: number,
  landmarks: Point2D[],
  outSize = 112
): Float32Array {
  const M = estimateSimilarityTransform(landmarks, SFACE_REF_LANDMARKS);
  const det = M.a * M.a + M.b * M.b;
  if (det < 1e-10) {
    throw new Error('Matriks transformasi wajah tidak valid (determinan nol).');
  }
  // Inverse similarity transform: dst -> src
  const invA = M.a / det;
  const invB = M.b / det;

  const plane = outSize * outSize;
  const tensor = new Float32Array(3 * plane);

  for (let dy = 0; dy < outSize; dy++) {
    const ry = dy - M.ty;
    for (let dx = 0; dx < outSize; dx++) {
      const rx = dx - M.tx;
      const sx = invA * rx + invB * ry;
      const sy = -invB * rx + invA * ry;

      const idx = dy * outSize + dx;
      if (sx < 0 || sy < 0 || sx >= srcW - 1 || sy >= srcH - 1) {
        const cx = Math.max(0, Math.min(srcW - 1, Math.round(sx)));
        const cy = Math.max(0, Math.min(srcH - 1, Math.round(sy)));
        const p = (cy * srcW + cx) * 4;
        // BGR order
        tensor[idx] = rgba[p + 2];
        tensor[plane + idx] = rgba[p + 1];
        tensor[2 * plane + idx] = rgba[p];
        continue;
      }

      const x0 = Math.floor(sx);
      const y0 = Math.floor(sy);
      const x1 = x0 + 1;
      const y1 = y0 + 1;
      const fx = sx - x0;
      const fy = sy - y0;

      const w00 = (1 - fx) * (1 - fy);
      const w10 = fx * (1 - fy);
      const w01 = (1 - fx) * fy;
      const w11 = fx * fy;

      const p00 = (y0 * srcW + x0) * 4;
      const p10 = (y0 * srcW + x1) * 4;
      const p01 = (y1 * srcW + x0) * 4;
      const p11 = (y1 * srcW + x1) * 4;

      const r = rgba[p00] * w00 + rgba[p10] * w10 + rgba[p01] * w01 + rgba[p11] * w11;
      const g = rgba[p00 + 1] * w00 + rgba[p10 + 1] * w10 + rgba[p01 + 1] * w01 + rgba[p11 + 1] * w11;
      const b = rgba[p00 + 2] * w00 + rgba[p10 + 2] * w10 + rgba[p01 + 2] * w01 + rgba[p11 + 2] * w11;

      tensor[idx] = b;
      tensor[plane + idx] = g;
      tensor[2 * plane + idx] = r;
    }
  }
  return tensor;
}

export function l2Normalize(vec: ArrayLike<number>): number[] {
  let sumSq = 0;
  for (let i = 0; i < vec.length; i++) {
    sumSq += vec[i] * vec[i];
  }
  const norm = Math.sqrt(sumSq);
  if (norm < 1e-12) return Array.from({ length: vec.length }, () => 0);
  const out = new Array<number>(vec.length);
  for (let i = 0; i < vec.length; i++) {
    out[i] = vec[i] / norm;
  }
  return out;
}

export function cosineSimilarity(a: ArrayLike<number>, b: ArrayLike<number>): number {
  const n = Math.min(a.length, b.length);
  if (n === 0) return 0;
  let dot = 0;
  let normA = 0;
  let normB = 0;
  for (let i = 0; i < n; i++) {
    dot += a[i] * b[i];
    normA += a[i] * a[i];
    normB += b[i] * b[i];
  }
  const denom = Math.sqrt(normA) * Math.sqrt(normB);
  if (denom < 1e-12) return 0;
  return dot / denom;
}

export function averageAndNormalizeEmbeddings(embeddings: number[][]): number[] {
  if (embeddings.length === 0) return [];
  const dim = embeddings[0].length;
  const avg = new Array<number>(dim).fill(0);
  for (const emb of embeddings) {
    for (let i = 0; i < dim; i++) avg[i] += emb[i];
  }
  for (let i = 0; i < dim; i++) avg[i] /= embeddings.length;
  return l2Normalize(avg);
}

/**
 * Estimates approximate head yaw ratio from 5-point landmarks.
 * Returns ~0 when facing straight ahead, negative when turned to one side, positive to the other.
 */
export function estimateYawRatio(landmarks: Point2D[]): number {
  if (landmarks.length < 3) return 0;
  const rightEye = landmarks[0];
  const leftEye = landmarks[1];
  const nose = landmarks[2];
  const eyeMidX = (rightEye.x + leftEye.x) / 2;
  const eyeDist = Math.hypot(leftEye.x - rightEye.x, leftEye.y - rightEye.y);
  if (eyeDist < 1e-4) return 0;
  return (nose.x - eyeMidX) / eyeDist;
}

/**
 * Computes face ROI quality metrics: mean brightness, Laplacian blur score,
 * face size ratio, yaw asymmetry, and completeness inside frame bounds.
 */
export function evaluateFaceQuality(
  rgba: Uint8Array,
  frameW: number,
  frameH: number,
  bbox: FaceBoundingBox,
  thresholds: {
    minFaceWidthRatio: number;
    minBlurScore: number;
    minBrightness: number;
    maxBrightness: number;
  }
): FaceQualityMetrics {
  const x0 = Math.max(0, Math.floor(bbox.x));
  const y0 = Math.max(0, Math.floor(bbox.y));
  const x1 = Math.min(frameW - 1, Math.ceil(bbox.x + bbox.width));
  const y1 = Math.min(frameH - 1, Math.ceil(bbox.y + bbox.height));
  const rw = Math.max(1, x1 - x0);
  const rh = Math.max(1, y1 - y0);

  // Build compact grayscale grid (max 96px side for fast Laplacian)
  const step = Math.max(1, Math.floor(Math.max(rw, rh) / 96));
  const gw = Math.max(3, Math.floor(rw / step));
  const gh = Math.max(3, Math.floor(rh / step));
  const gray = new Float32Array(gw * gh);

  let sumLum = 0;
  for (let gy = 0; gy < gh; gy++) {
    const py = Math.min(frameH - 1, y0 + gy * step);
    for (let gx = 0; gx < gw; gx++) {
      const px = Math.min(frameW - 1, x0 + gx * step);
      const p = (py * frameW + px) * 4;
      const lum = 0.299 * rgba[p] + 0.587 * rgba[p + 1] + 0.114 * rgba[p + 2];
      gray[gy * gw + gx] = lum;
      sumLum += lum;
    }
  }
  const brightness = sumLum / (gw * gh);

  // Discrete 3x3 Laplacian variance for sharpness / blur detection
  let lapSum = 0;
  let lapSqSum = 0;
  let count = 0;
  for (let gy = 1; gy < gh - 1; gy++) {
    for (let gx = 1; gx < gw - 1; gx++) {
      const idx = gy * gw + gx;
      const lap =
        gray[idx - gw] +
        gray[idx + gw] +
        gray[idx - 1] +
        gray[idx + 1] -
        4 * gray[idx];
      lapSum += lap;
      lapSqSum += lap * lap;
      count++;
    }
  }
  const lapMean = count > 0 ? lapSum / count : 0;
  const blurScore = count > 0 ? lapSqSum / count - lapMean * lapMean : 0;

  const faceWidthRatio = bbox.width / Math.max(1, frameW);
  const yawRatio = estimateYawRatio(bbox.landmarks);
  const issues: string[] = [];

  if (faceWidthRatio < thresholds.minFaceWidthRatio) {
    issues.push('Wajah terlalu jauh dari kamera.');
  }
  if (bbox.x < -bbox.width * 0.12 || bbox.y < -bbox.height * 0.12 || bbox.x + bbox.width > frameW + bbox.width * 0.12 || bbox.y + bbox.height > frameH + bbox.height * 0.12) {
    issues.push('Posisi wajah terpotong di tepi bingkai kamera.');
  }
  if (brightness < thresholds.minBrightness) {
    issues.push('Pencahayaan terlalu gelap.');
  } else if (brightness > thresholds.maxBrightness) {
    issues.push('Pencahayaan terlalu terang (overexposed).');
  }
  if (blurScore < thresholds.minBlurScore) {
    issues.push('Gambar wajah buram / kurang fokus.');
  }

  return {
    brightness: Math.round(brightness * 10) / 10,
    blurScore: Math.round(blurScore * 10) / 10,
    faceWidthRatio: Math.round(faceWidthRatio * 1000) / 1000,
    yawRatio: Math.round(yawRatio * 1000) / 1000,
    ok: issues.length === 0,
    issues,
  };
}

export function iou(a: FaceBoundingBox, b: FaceBoundingBox): number {
  const x1 = Math.max(a.x, b.x);
  const y1 = Math.max(a.y, b.y);
  const x2 = Math.min(a.x + a.width, b.x + b.width);
  const y2 = Math.min(a.y + a.height, b.y + b.height);
  const iw = Math.max(0, x2 - x1);
  const ih = Math.max(0, y2 - y1);
  const inter = iw * ih;
  if (inter <= 0) return 0;
  const union = a.width * a.height + b.width * b.height - inter;
  return union > 0 ? inter / union : 0;
}

export function nms(boxes: FaceBoundingBox[], iouThreshold = 0.3, topK = 50): FaceBoundingBox[] {
  const sorted = [...boxes].sort((a, b) => b.score - a.score);
  const kept: FaceBoundingBox[] = [];
  for (const box of sorted) {
    let suppressed = false;
    for (const prev of kept) {
      if (iou(box, prev) > iouThreshold) {
        suppressed = true;
        break;
      }
    }
    if (!suppressed) {
      kept.push(box);
      if (kept.length >= topK) break;
    }
  }
  return kept;
}
