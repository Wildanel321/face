import { describe, expect, it } from 'vitest';
import {
  averageAndNormalizeEmbeddings,
  cosineSimilarity,
  estimateSimilarityTransform,
  estimateYawRatio,
  evaluateFaceQuality,
  iou,
  l2Normalize,
  nms,
  SFACE_REF_LANDMARKS,
  warpFaceToBGRNCHW,
} from '../../electron/main/vision/math';
import type { FaceBoundingBox } from '../../electron/shared/types';

describe('Vision math & face alignment', () => {
  it('L2 normalizes vectors and computes exact cosine similarity', () => {
    const a = l2Normalize([3, 4, 0]);
    expect(a[0]).toBeCloseTo(0.6, 5);
    expect(a[1]).toBeCloseTo(0.8, 5);
    expect(cosineSimilarity(a, a)).toBeCloseTo(1, 5);
    expect(cosineSimilarity([1, 0], [0, 1])).toBeCloseTo(0, 5);
    expect(cosineSimilarity([1, 0], [-1, 0])).toBeCloseTo(-1, 5);
  });

  it('recovers exact 2D similarity transform for rotated & scaled landmarks', () => {
    const angle = 0.25;
    const scale = 1.8;
    const tx = 140;
    const ty = 95;
    const transformed = SFACE_REF_LANDMARKS.map((p) => ({
      x: scale * (Math.cos(angle) * p.x - Math.sin(angle) * p.y) + tx,
      y: scale * (Math.sin(angle) * p.x + Math.cos(angle) * p.y) + ty,
    }));
    const M = estimateSimilarityTransform(transformed, SFACE_REF_LANDMARKS);
    for (let i = 0; i < SFACE_REF_LANDMARKS.length; i++) {
      const mx = M.a * transformed[i].x - M.b * transformed[i].y + M.tx;
      const my = M.b * transformed[i].x + M.a * transformed[i].y + M.ty;
      expect(mx).toBeCloseTo(SFACE_REF_LANDMARKS[i].x, 3);
      expect(my).toBeCloseTo(SFACE_REF_LANDMARKS[i].y, 3);
    }
  });

  it('warps RGBA image into 112x112 BGR float32 NCHW tensor', () => {
    const w = 200;
    const h = 200;
    const rgba = new Uint8Array(w * h * 4);
    // Solid color: R=200, G=100, B=50
    for (let i = 0; i < w * h; i++) {
      rgba[i * 4] = 200;
      rgba[i * 4 + 1] = 100;
      rgba[i * 4 + 2] = 50;
      rgba[i * 4 + 3] = 255;
    }
    const tensor = warpFaceToBGRNCHW(rgba, w, h, SFACE_REF_LANDMARKS, 112);
    expect(tensor.length).toBe(3 * 112 * 112);
    expect(tensor[0]).toBeCloseTo(50, 1); // B
    expect(tensor[112 * 112]).toBeCloseTo(100, 1); // G
    expect(tensor[2 * 112 * 112]).toBeCloseTo(200, 1); // R
  });

  it('evaluates face quality: rejects dark, blurry, and too-small faces', () => {
    const w = 320;
    const h = 240;
    const dark = new Uint8Array(w * h * 4); // all zeros
    const bbox: FaceBoundingBox = {
      x: 100,
      y: 60,
      width: 100,
      height: 120,
      score: 0.95,
      landmarks: [
        { x: 130, y: 100 },
        { x: 170, y: 100 },
        { x: 150, y: 125 },
        { x: 132, y: 150 },
        { x: 168, y: 150 },
      ],
    };
    const qDark = evaluateFaceQuality(dark, w, h, bbox, {
      minFaceWidthRatio: 0.12,
      minBlurScore: 20,
      minBrightness: 40,
      maxBrightness: 235,
    });
    expect(qDark.ok).toBe(false);
    expect(qDark.brightness).toBe(0);
    expect(qDark.issues.length).toBeGreaterThan(0);

    // High-contrast checkerboard inside bright range should pass blur & brightness
    const sharp = new Uint8Array(w * h * 4);
    for (let y = 0; y < h; y++) {
      for (let x = 0; x < w; x++) {
        const v = ((x >> 1) + (y >> 1)) % 2 === 0 ? 180 : 90;
        const idx = (y * w + x) * 4;
        sharp[idx] = v;
        sharp[idx + 1] = v;
        sharp[idx + 2] = v;
        sharp[idx + 3] = 255;
      }
    }
    const qSharp = evaluateFaceQuality(sharp, w, h, bbox, {
      minFaceWidthRatio: 0.12,
      minBlurScore: 20,
      minBrightness: 40,
      maxBrightness: 235,
    });
    expect(qSharp.ok).toBe(true);
    expect(qSharp.blurScore).toBeGreaterThan(100);
  });

  it('estimates head yaw ratio and suppresses overlapping NMS boxes', () => {
    const center = estimateYawRatio([
      { x: 100, y: 100 },
      { x: 140, y: 100 },
      { x: 120, y: 120 },
    ]);
    const left = estimateYawRatio([
      { x: 100, y: 100 },
      { x: 140, y: 100 },
      { x: 108, y: 120 },
    ]);
    expect(center).toBeCloseTo(0, 4);
    expect(left).toBeLessThan(-0.2);

    const b1: FaceBoundingBox = { x: 10, y: 10, width: 50, height: 50, score: 0.9, landmarks: [] };
    const b2: FaceBoundingBox = { x: 12, y: 12, width: 50, height: 50, score: 0.8, landmarks: [] };
    const b3: FaceBoundingBox = { x: 120, y: 120, width: 40, height: 40, score: 0.7, landmarks: [] };
    expect(iou(b1, b2)).toBeGreaterThan(0.8);
    expect(nms([b1, b2, b3], 0.3)).toHaveLength(2);
    expect(averageAndNormalizeEmbeddings([[1, 0], [0, 1]])[0]).toBeCloseTo(Math.SQRT1_2, 4);
  });
});
