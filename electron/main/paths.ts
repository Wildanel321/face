import fs from 'node:fs';
import path from 'node:path';
import { app } from 'electron';

export interface AppPaths {
  dataDir: string;
  databaseDir: string;
  databasePath: string;
  modelsDir: string;
  bundledModelsDir: string;
  backupsDir: string;
  logsDir: string;
  configDir: string;
  attachmentsDir: string;
  usingFallback: boolean;
}

let cachedPaths: AppPaths | null = null;

function canWriteDir(dir: string): boolean {
  try {
    fs.mkdirSync(dir, { recursive: true });
    const probe = path.join(dir, `.write-test-${process.pid}`);
    fs.writeFileSync(probe, 'ok');
    fs.unlinkSync(probe);
    return true;
  } catch {
    return false;
  }
}

export function resolveDataRoot(customOverride?: string): { root: string; usingFallback: boolean } {
  const envOverride = customOverride ?? process.env.WFA_DATA_DIR;
  if (envOverride && envOverride.trim().length > 0) {
    const resolved = path.resolve(envOverride);
    fs.mkdirSync(resolved, { recursive: true });
    return { root: resolved, usingFallback: false };
  }

  // Packaged Windows production uses C:\ProgramData\WildanFaceAttendance\
  const isPackaged = (() => {
    try {
      return app?.isPackaged ?? false;
    } catch {
      return false;
    }
  })();

  if (isPackaged && process.platform === 'win32') {
    const programData = process.env.ProgramData || 'C:\\ProgramData';
    const primary = path.join(programData, 'WildanFaceAttendance');
    if (canWriteDir(primary)) {
      return { root: primary, usingFallback: false };
    }
    const localAppData = process.env.LOCALAPPDATA || app.getPath('userData');
    const fallback = path.join(localAppData, 'WildanFaceAttendance');
    fs.mkdirSync(fallback, { recursive: true });
    return { root: fallback, usingFallback: true };
  }

  try {
    const devDir = path.join(app.getPath('userData'), 'WildanFaceAttendanceData');
    fs.mkdirSync(devDir, { recursive: true });
    return { root: devDir, usingFallback: false };
  } catch {
    const fallback = path.resolve(process.cwd(), '.wfa-dev-data');
    fs.mkdirSync(fallback, { recursive: true });
    return { root: fallback, usingFallback: true };
  }
}

export function getBundledModelsDir(): string {
  try {
    if (app?.isPackaged) {
      return path.join(process.resourcesPath, 'models');
    }
  } catch {
    // running outside Electron main (e.g. unit test)
  }
  return path.resolve(process.cwd(), 'resources', 'models');
}

export function getAppPaths(override?: string): AppPaths {
  if (cachedPaths && !override) return cachedPaths;

  const { root, usingFallback } = resolveDataRoot(override);
  const paths: AppPaths = {
    dataDir: root,
    databaseDir: path.join(root, 'database'),
    databasePath: path.join(root, 'database', 'attendance.db'),
    modelsDir: path.join(root, 'models'),
    bundledModelsDir: getBundledModelsDir(),
    backupsDir: path.join(root, 'backups'),
    logsDir: path.join(root, 'logs'),
    configDir: path.join(root, 'config'),
    attachmentsDir: path.join(root, 'attachments'),
    usingFallback,
  };

  for (const dir of [
    paths.dataDir,
    paths.databaseDir,
    paths.modelsDir,
    paths.backupsDir,
    paths.logsDir,
    paths.configDir,
    paths.attachmentsDir,
  ]) {
    fs.mkdirSync(dir, { recursive: true });
  }

  if (!override) cachedPaths = paths;
  return paths;
}

export function resetCachedPaths(): void {
  cachedPaths = null;
}

export function getDirectorySizeBytes(dir: string): number {
  let total = 0;
  try {
    const entries = fs.readdirSync(dir, { withFileTypes: true });
    for (const entry of entries) {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        total += getDirectorySizeBytes(full);
      } else if (entry.isFile()) {
        try {
          total += fs.statSync(full).size;
        } catch {
          // ignore transient files
        }
      }
    }
  } catch {
    // ignore missing dir
  }
  return total;
}
