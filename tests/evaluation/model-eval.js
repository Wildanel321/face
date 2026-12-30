/**
 * Real ONNX model benchmark & integrity evaluation for YuNet + SFace.
 */
const assert = require('node:assert/strict');
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const { FaceRecognitionEngine } = require('../../dist-electron/main/vision/engine');
const { SFaceRecognizer } = require('../../dist-electron/main/vision/sface');
const { YuNetDetector } = require('../../dist-electron/main/vision/yunet');
const { cosineSimilarity, SFACE_REF_LANDMARKS } = require('../../dist-electron/main/vision/math');

(async () => {
  const modelsDir = path.resolve('resources/models');
  const manifest = JSON.parse(fs.readFileSync(path.join(modelsDir, 'MODEL_MANIFEST.json'), 'utf8'));

  console.log('\n=== Wildan Face Attendance — ONNX Model Integrity & Latency Evaluation ===');
  for (const m of manifest.models) {
    const filePath = path.join(modelsDir, m.file);
    const bytes = fs.readFileSync(filePath);
    const sha = crypto.createHash('sha256').update(bytes).digest('hex').toUpperCase();
    assert.equal(sha, m.sha256, `SHA-256 mismatch for ${m.file}`);
    console.log(`  [SHA256 OK] ${m.name} (${m.license}, ${(bytes.length / 1024 / 1024).toFixed(2)} MB)`);
  }

  // Test YuNet latency on 640x480 RGBA frame
  const detector = new YuNetDetector(path.join(modelsDir, 'face_detection_yunet_2023mar.onnx'));
  await detector.init();
  const w = 640;
  const h = 480;
  const rgba = new Uint8Array(w * h * 4);
  for (let i = 0; i < w * h; i++) {
    rgba[i * 4] = (i * 17) & 255;
    rgba[i * 4 + 1] = (i * 31) & 255;
    rgba[i * 4 + 2] = (i * 53) & 255;
    rgba[i * 4 + 3] = 255;
  }

  // Warmup
  await detector.detect(rgba, w, h, 0.7, 0.3);
  const detTimes = [];
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    await detector.detect(rgba, w, h, 0.7, 0.3);
    detTimes.push(performance.now() - t0);
  }
  const avgDet = detTimes.reduce((a, b) => a + b, 0) / detTimes.length;
  console.log(`  [BENCH] YuNet 640x640 CPU avg=${avgDet.toFixed(1)} ms | min=${Math.min(...detTimes).toFixed(1)} ms | max=${Math.max(...detTimes).toFixed(1)} ms`);
  await detector.dispose();

  // Test SFace embedding determinism, norm=1.0, and latency
  const recognizer = new SFaceRecognizer(path.join(modelsDir, 'face_recognition_sface_2021dec.onnx'));
  await recognizer.init();
  const fakeFace = { x: 100, y: 80, width: 140, height: 180, score: 0.99, landmarks: SFACE_REF_LANDMARKS };

  const emb1 = await recognizer.extractEmbedding(rgba, w, h, fakeFace);
  const recTimes = [];
  let embLast = emb1;
  for (let i = 0; i < 10; i++) {
    const t0 = performance.now();
    embLast = await recognizer.extractEmbedding(rgba, w, h, fakeFace);
    recTimes.push(performance.now() - t0);
  }
  const norm = Math.sqrt(emb1.reduce((s, v) => s + v * v, 0));
  assert.equal(emb1.length, 128);
  assert.ok(Math.abs(norm - 1.0) < 1e-4, `Expected unit L2 norm, got ${norm}`);
  const selfSim = cosineSimilarity(emb1, embLast);
  assert.ok(selfSim > 0.9999, `Expected deterministic embedding, got sim=${selfSim}`);

  const avgRec = recTimes.reduce((a, b) => a + b, 0) / recTimes.length;
  console.log(`  [BENCH] SFace 112x112 CPU avg=${avgRec.toFixed(1)} ms | min=${Math.min(...recTimes).toFixed(1)} ms | max=${Math.max(...recTimes).toFixed(1)} ms`);
  console.log(`  [CHECK] Embedding dim=${emb1.length} | L2 norm=${norm.toFixed(6)} | Self-similarity=${selfSim.toFixed(6)}`);

  // Test negative face rejection through FaceRecognitionEngine
  const engine = new FaceRecognitionEngine(modelsDir);
  await engine.init();
  const neg = await engine.recognizeFrame(rgba, w, h, {
    threshold: 0.363,
    minFaceWidthRatio: 0.12,
    minBlurScore: 22,
    minBrightness: 38,
    maxBrightness: 238,
    livenessMode: 'PASSIVE',
  });
  assert.equal(neg.state, 'NO_FACE');
  console.log(`  [CHECK] Empty/noise frame properly returns state=${neg.state} (${neg.latencyMs} ms)`);
  await engine.dispose();
  await recognizer.dispose();

  console.log('\nNOTE: True FAR/FRR accuracy metrics require real labeled multi-subject webcam/photo datasets (see TESTING.md).');
  console.log('Model integrity & runtime latency evaluation PASSED.\n');
})();
