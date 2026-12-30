const path = require('node:path');
const fs = require('node:fs');
const os = require('node:os');

(async () => {
  console.log('Electron Node:', process.version, 'ABI:', process.versions.modules);
  const Database = require('better-sqlite3-multiple-ciphers');
  const tmpDb = path.join(os.tmpdir(), `wfa-check-${Date.now()}.db`);
  const db = new Database(tmpDb);
  db.pragma("cipher='sqlcipher'");
  db.pragma('legacy=4');
  db.pragma(`key="x'00112233445566778899aabbccddeeff00112233445566778899aabbccddeeff'"`);
  db.exec('CREATE TABLE test(id INTEGER PRIMARY KEY, val TEXT); INSERT INTO test(val) VALUES (\'secret-value\');');
  console.log('SQLite cipher:', db.pragma('cipher', { simple: true }));
  console.log('SQLite version:', db.prepare('SELECT sqlite_version() as v').get().v);
  db.close();
  const raw = fs.readFileSync(tmpDb);
  console.log('Plaintext leaked in DB file?:', raw.includes(Buffer.from('secret-value')));
  fs.unlinkSync(tmpDb);

  const ort = require('onnxruntime-node');
  const yunetPath = path.resolve('resources/models/face_detection_yunet_2023mar.onnx');
  const yunet = await ort.InferenceSession.create(yunetPath);
  console.log('YuNet inputs:', yunet.inputNames);
  console.log('YuNet outputs:', yunet.outputNames);
  const t0 = performance.now();
  const dummyY = new ort.Tensor('float32', new Float32Array(3 * 640 * 640), [1, 3, 640, 640]);
  const outY = await yunet.run({ [yunet.inputNames[0]]: dummyY });
  console.log('YuNet latency (ms):', Math.round(performance.now() - t0));
  for (const k of yunet.outputNames) {
    console.log('  ', k, 'dims:', outY[k].dims);
  }
  await yunet.release();

  const sfacePath = path.resolve('resources/models/face_recognition_sface_2021dec.onnx');
  const sface = await ort.InferenceSession.create(sfacePath);
  console.log('SFace inputs:', sface.inputNames);
  console.log('SFace outputs:', sface.outputNames);
  const t1 = performance.now();
  const dummyS = new ort.Tensor('float32', new Float32Array(3 * 112 * 112), [1, 3, 112, 112]);
  const outS = await sface.run({ [sface.inputNames[0]]: dummyS });
  console.log('SFace latency (ms):', Math.round(performance.now() - t1));
  console.log('  ', sface.outputNames[0], 'dims:', outS[sface.outputNames[0]].dims);
  await sface.release();
})().catch((e) => {
  console.error('CHECK FAILED:', e);
  process.exit(1);
});
