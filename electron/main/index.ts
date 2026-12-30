import path from 'node:path';
import { app, BrowserWindow, session } from 'electron';
import { getAppPaths } from './paths';
import { logger } from './logger';
import { KeyManager } from './crypto/keyManager';
import { EncryptedDatabase } from './db/database';
import { Repositories } from './db/repositories';
import { AuthService } from './services/authService';
import { AttendanceService } from './services/attendanceService';
import { DashboardService } from './services/dashboardService';
import { BackupService } from './services/backupService';
import { ExportService } from './services/exportService';
import { VisionWorkerClient } from './vision/workerClient';
import { registerIpcHandlers, type AppContext } from './ipc/handlers';

let mainWindow: BrowserWindow | null = null;
let appContext: AppContext | null = null;

// Prevent multiple instances from fighting over webcam and SQLite file
const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.focus();
    }
  });
}

function createWindow(): BrowserWindow {
  const win = new BrowserWindow({
    width: 1360,
    height: 860,
    minWidth: 1080,
    minHeight: 700,
    backgroundColor: '#070C17',
    title: 'Wildan Face Attendance',
    show: false,
    autoHideMenuBar: true,
    icon: path.join(__dirname, '..', '..', 'build', 'icon.ico'),
    webPreferences: {
      preload: path.join(__dirname, '..', 'preload', 'index.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      webSecurity: true,
      allowRunningInsecureContent: false,
    },
  });

  // Strict navigation & popup lockdown
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (event, url) => {
    const isDev = !app.isPackaged && url.startsWith('http://localhost:5173');
    const isFile = url.startsWith('file://');
    if (!isDev && !isFile) {
      event.preventDefault();
      logger.warn('Security', 'Blocked unauthorized navigation attempt', { url });
    }
  });

  // Strict CSP header for packaged & dev responses
  session.defaultSession.webRequest.onHeadersReceived((details, callback) => {
    const csp = app.isPackaged
      ? "default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: mediastream:; connect-src 'self'; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none';"
      : "default-src 'self'; script-src 'self' 'unsafe-inline' 'unsafe-eval'; style-src 'self' 'unsafe-inline'; img-src 'self' data: blob:; font-src 'self' data:; media-src 'self' blob: mediastream:; connect-src 'self' ws://localhost:5173 http://localhost:5173; object-src 'none'; base-uri 'self';";
    callback({
      responseHeaders: {
        ...details.responseHeaders,
        'Content-Security-Policy': [csp],
      },
    });
  });

  // Allow ONLY local camera media permission requests (deny geolocation, midi, etc.)
  session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
    if (permission === 'media') {
      callback(true);
      return;
    }
    callback(false);
  });

  win.once('ready-to-show', () => {
    win.show();
  });

  if (!app.isPackaged && process.env.VITE_DEV_SERVER_URL) {
    win.loadURL(process.env.VITE_DEV_SERVER_URL);
  } else {
    const indexPath = path.join(__dirname, '..', '..', 'dist', 'index.html');
    win.loadFile(indexPath);
  }

  win.on('closed', () => {
    mainWindow = null;
  });

  return win;
}

async function bootstrap(): Promise<void> {
  const paths = getAppPaths();
  logger.init(paths.logsDir);
  logger.info('App', 'Starting Wildan Face Attendance', {
    version: app.getVersion(),
    packaged: app.isPackaged,
    dataDir: paths.dataDir,
    usingFallback: paths.usingFallback,
  });

  const keyManager = new KeyManager(paths.configDir);
  const dbKeyHex = keyManager.getDbKeyHex();
  const encDb = new EncryptedDatabase(paths.databasePath, dbKeyHex);
  encDb.open();

  const repos = new Repositories(encDb.instance);
  const getSettings = () => repos.getSettings(paths.backupsDir);

  const vision = new VisionWorkerClient(paths.bundledModelsDir);

  const refreshTemplateCache = async (): Promise<void> => {
    const activeRows = appContext ? appContext.repos.getActiveFaceTemplateRows() : repos.getActiveFaceTemplateRows();
    const decrypted = [];
    for (const row of activeRows) {
      try {
        const embedding = keyManager.decryptEmbedding(row.encryptedEmbedding);
        decrypted.push({
          employeeId: row.employeeId,
          employeeCode: row.employeeCode,
          fullName: row.fullName,
          department: row.department,
          position: row.position,
          embedding,
        });
      } catch (err) {
        logger.error('VisionCache', 'Failed to decrypt face template', {
          templateId: row.id,
          error: err instanceof Error ? err.message : String(err),
        });
      }
    }
    await vision.setTemplateCache(decrypted);
  };

  const auth = new AuthService(
    repos,
    () => getSettings().sessionTimeoutMinutes,
    () => keyManager.isDpapiAvailable(),
    () => encDb.getEncryptionStatus()
  );

  const attendance = new AttendanceService(encDb.instance, repos, getSettings);
  const dashboard = new DashboardService(encDb.instance, repos, app.getVersion(), () => ({
    modelsLoaded: vision.isLoaded(),
    encryptionStatus: encDb.getEncryptionStatus(),
  }));
  const backup = new BackupService(encDb, repos, keyManager, () => {
    const s = getSettings();
    return {
      backupDir: s.backupDir || paths.backupsDir,
      enabled: s.autoBackupEnabled,
      intervalHours: s.autoBackupIntervalHours,
    };
  });
  const exporter = new ExportService(repos);

  appContext = {
    paths,
    keyManager,
    encDb,
    repos,
    auth,
    attendance,
    dashboard,
    backup,
    exporter,
    vision,
    getWindow: () => mainWindow,
    refreshTemplateCache,
  };

  registerIpcHandlers(appContext);

  // Initialize window immediately, warm up local ONNX worker asynchronously
  mainWindow = createWindow();
  backup.startAutoBackup();

  void (async () => {
    await refreshTemplateCache();
    await vision.init();
  })();
}

app.whenReady().then(() => {
  bootstrap().catch((err) => {
    logger.error('App', 'Fatal bootstrap error', { error: err instanceof Error ? err.message : String(err) });
    app.exit(1);
  });
});

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit();
  }
});

app.on('before-quit', async () => {
  if (appContext) {
    appContext.backup.stopAutoBackup();
    await appContext.vision.dispose();
    appContext.encDb.close();
    appContext.keyManager.dispose();
    appContext = null;
  }
});
