/**
 * Real ONNX model evaluation & latency benchmark script.
 * Runs YuNet (640x640) and SFace (112x112) inside Electron's exact Node runtime.
 */
const { spawnSync } = require('node:child_process');
const path = require('node:path');

const electronExe = path.resolve(
  __dirname,
  '..',
  'node_modules',
  'electron',
  'dist',
  process.platform === 'win32' ? 'electron.exe' : 'electron'
);

const evalScript = path.resolve(__dirname, '..', 'tests', 'evaluation', 'model-eval.js');
const res = spawnSync(electronExe, [evalScript], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
process.exit(res.status ?? 1);
