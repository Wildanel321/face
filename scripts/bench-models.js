const fs = require('node:fs');
const path = require('node:path');
const ort = require('onnxruntime-node');

async function bench(label, modelPath, inputName, shape, runs = 10) {
  const tLoad0 = performance.now();
  const sess = await ort.InferenceSession.create(modelPath, {
    executionProviders: ['cpu'],
    graphOptimizationLevel: 'all',
    intraOpNumThreads: 1,
    interOpNumThreads: 1,
    logSeverityLevel: 3,
  });
  const loadMs = performance.now() - tLoad0;
  const size = shape.reduce((a, b) => a * b, 1);
  const input = new ort.Tensor('float32', new Float32Array(size), shape);
  await sess.run({ [inputName]: input }); // warmup
  const times = [];
  for (let i = 0; i < runs; i++) {
    const t0 = performance.now();
    await sess.run({ [inputName]: input });
    times.push(performance.now() - t0);
  }
  const avg = times.reduce((a, b) => a + b, 0) / times.length;
  const fileMB = (fs.statSync(modelPath).size / 1024 / 1024).toFixed(2);
  console.log(`${label.padEnd(28)} | ${fileMB.padStart(6)} MB | load=${loadMs.toFixed(0).padStart(4)} ms | avg=${avg.toFixed(1).padStart(5)} ms | min=${Math.min(...times).toFixed(1)} | max=${Math.max(...times).toFixed(1)}`);
  await sess.release();
}

(async () => {
  console.log('=== Candidate Model Benchmark (CPU, intra=1, inter=1) — Dev i5-12400F, NOT Celeron N3050 ===');
  await bench('YuNet FP32 (640x640)', 'resources/models/face_detection_yunet_2023mar.onnx', 'input', [1, 3, 640, 640]);
  await bench('YuNet INT8 (640x640)', 'resources/models/face_detection_yunet_2023mar_int8.onnx', 'input', [1, 3, 640, 640]);
  await bench('SFace FP32 (112x112)', 'resources/models/face_recognition_sface_2021dec.onnx', 'data', [1, 3, 112, 112]);
  await bench('SFace INT8 (112x112)', 'resources/models/face_recognition_sface_2021dec_int8.onnx', 'data', [1, 3, 112, 112]);
})().catch((e) => {
  console.error(e);
  process.exit(1);
});
