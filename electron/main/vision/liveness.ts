import type { ActiveChallengeType, FaceBoundingBox, LivenessMode, LivenessResult } from '../../shared/types';
import { LIVENESS_LIMITATION_NOTICE } from '../../shared/i18n';
import { estimateYawRatio } from './math';

/**
 * Transparent heuristic liveness verifier.
 * Combines:
 *  - Passive checks: micro-motion across consecutive frames, RGB color variance &
 *    local edge/texture energy (helps catch static flat prints / uniform regions).
 *  - Optional Active Challenge: head turn left/right measured via 5-point landmark yaw ratio.
 *
 * IMPORTANT: As required by engineering & transparency standards, this module NEVER
 * claims to be completely spoof-proof against high-resolution replay attacks or video.
 */
export class LivenessVerifier {
  private prevFacePatch: Float32Array | null = null;
  private prevYaw: number | null = null;
  private yawHistory: number[] = [];
  private patchSize = 32;

  reset(): void {
    this.prevFacePatch = null;
    this.prevYaw = null;
    this.yawHistory = [];
  }

  private sampleFacePatch(rgba: Uint8Array, w: number, h: number, bbox: FaceBoundingBox): {
    gray: Float32Array;
    chromaVariance: number;
    highFreqEnergy: number;
  } {
    const n = this.patchSize;
    const gray = new Float32Array(n * n);
    let sumRG = 0;
    let sumRB = 0;
    let sumRGSq = 0;
    let sumRBSq = 0;

    for (let py = 0; py < n; py++) {
      const sy = Math.max(0, Math.min(h - 1, Math.floor(bbox.y + (py / n) * bbox.height)));
      for (let px = 0; px < n; px++) {
        const sx = Math.max(0, Math.min(w - 1, Math.floor(bbox.x + (px / n) * bbox.width)));
        const p = (sy * w + sx) * 4;
        const r = rgba[p];
        const g = rgba[p + 1];
        const b = rgba[p + 2];
        gray[py * n + px] = 0.299 * r + 0.587 * g + 0.114 * b;
        const rg = r - g;
        const rb = r - b;
        sumRG += rg;
        sumRB += rb;
        sumRGSq += rg * rg;
        sumRBSq += rb * rb;
      }
    }

    const total = n * n;
    const varRG = sumRGSq / total - (sumRG / total) ** 2;
    const varRB = sumRBSq / total - (sumRB / total) ** 2;
    const chromaVariance = Math.sqrt(Math.max(0, (varRG + varRB) / 2));

    let hfSum = 0;
    let hfCount = 0;
    for (let py = 1; py < n - 1; py++) {
      for (let px = 1; px < n - 1; px++) {
        const i = py * n + px;
        const gx = Math.abs(gray[i + 1] - gray[i - 1]);
        const gy = Math.abs(gray[i + n] - gray[i - n]);
        hfSum += gx + gy;
        hfCount++;
      }
    }
    const highFreqEnergy = hfCount > 0 ? hfSum / hfCount : 0;

    return { gray, chromaVariance, highFreqEnergy };
  }

  evaluate(
    rgba: Uint8Array,
    w: number,
    h: number,
    bbox: FaceBoundingBox,
    mode: LivenessMode,
    challenge?: { type: ActiveChallengeType; completed?: boolean }
  ): LivenessResult {
    const { gray, chromaVariance, highFreqEnergy } = this.sampleFacePatch(rgba, w, h, bbox);
    const yaw = estimateYawRatio(bbox.landmarks);
    this.yawHistory.push(yaw);
    if (this.yawHistory.length > 15) this.yawHistory.shift();

    let motionDelta = 0;
    if (this.prevFacePatch && this.prevFacePatch.length === gray.length) {
      let diffSum = 0;
      for (let i = 0; i < gray.length; i++) {
        diffSum += Math.abs(gray[i] - this.prevFacePatch[i]);
      }
      motionDelta = diffSum / gray.length;
    }
    this.prevFacePatch = gray;

    const yawShift = this.prevYaw !== null ? Math.abs(yaw - this.prevYaw) : 0;
    this.prevYaw = yaw;

    // Heuristic passive score (0..1): penalize zero chroma (B/W printout), ultra-flat texture, or frozen frames
    const chromaScore = Math.max(0, Math.min(1, chromaVariance / 14));
    const textureScore = Math.max(0, Math.min(1, highFreqEnergy / 18));
    const motionScore = motionDelta > 0.25 ? Math.min(1, motionDelta / 4.0) : 0.2;
    const passiveScore = Math.round((chromaScore * 0.4 + textureScore * 0.35 + motionScore * 0.25) * 1000) / 1000;

    const passivePassed = passiveScore >= 0.48 && chromaVariance >= 4.0;

    if (mode === 'PASSIVE') {
      return {
        passed: passivePassed,
        mode,
        passiveScore,
        motionDelta: Math.round(motionDelta * 100) / 100,
        reason: passivePassed
          ? 'Pemeriksaan pasif (warna, tekstur, gerakan mikro) memenuhi ambang.'
          : 'Citra tampak terlalu datar/statis atau kurang variasi warna alami.',
        limitationNotice: LIVENESS_LIMITATION_NOTICE,
      };
    }

    // Active challenge verification
    const activeType = challenge?.type ?? 'TURN_LEFT';
    let challengeCompleted = Boolean(challenge?.completed);
    if (!challengeCompleted) {
      const minYaw = Math.min(...this.yawHistory);
      const maxYaw = Math.max(...this.yawHistory);
      const range = maxYaw - minYaw;
      if (activeType === 'TURN_LEFT' && (yaw < -0.16 || (range > 0.22 && minYaw < -0.12))) {
        challengeCompleted = true;
      } else if (activeType === 'TURN_RIGHT' && (yaw > 0.16 || (range > 0.22 && maxYaw > 0.12))) {
        challengeCompleted = true;
      } else if (activeType === 'BLINK' && (motionDelta > 2.2 || yawShift > 0.06)) {
        challengeCompleted = true;
      }
    }

    if (mode === 'ACTIVE_CHALLENGE') {
      return {
        passed: challengeCompleted,
        mode,
        passiveScore,
        motionDelta: Math.round(motionDelta * 100) / 100,
        challengeType: activeType,
        challengeCompleted,
        reason: challengeCompleted
          ? `Tantangan aktif (${activeType}) terverifikasi.`
          : `Silakan selesaikan tantangan aktif (${activeType}) di depan kamera.`,
        limitationNotice: LIVENESS_LIMITATION_NOTICE,
      };
    }

    // COMBINED: requires both passive score and active challenge completion
    const passed = passivePassed && challengeCompleted;
    let reason = 'Verifikasi pasif dan tantangan aktif berhasil.';
    if (!passivePassed) {
      reason = 'Citra tampak terlalu datar/statis atau kurang variasi warna alami.';
    } else if (!challengeCompleted) {
      reason = `Menunggu penyelesaian tantangan aktif (${activeType}).`;
    }

    return {
      passed,
      mode,
      passiveScore,
      motionDelta: Math.round(motionDelta * 100) / 100,
      challengeType: activeType,
      challengeCompleted,
      reason,
      limitationNotice: LIVENESS_LIMITATION_NOTICE,
    };
  }
}
