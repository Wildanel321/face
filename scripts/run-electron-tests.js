/**
 * Runs the full Electron-ABI integration & security suite inside the exact
 * packaged Electron runtime (ELECTRON_RUN_AS_NODE=1).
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

const suiteScript = path.resolve(__dirname, '..', 'tests', 'integration', 'suite.js');
const res = spawnSync(electronExe, [suiteScript], {
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_RUN_AS_NODE: '1' },
});
process.exit(res.status ?? 1);
