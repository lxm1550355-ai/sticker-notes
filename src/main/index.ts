import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray
} from 'electron';
import path from 'node:path';
import chokidar, { FSWatcher } from 'chokidar';
import { MarkdownStorage } from '../shared/storage';
import { AppSettings } from '../shared/types';
import { SettingsStore } from './settings';
import { EdgeDockController } from './edgeDock';
import { checkForUpdates } from './updater';

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL || process.env.ELECTRON_DEV);

let mainWindow: BrowserWindow | null = null;
let tray: Tray | null = null;
let watcher: FSWatcher | null = null;
let edgeDock: EdgeDockController | null = null;
let storage: MarkdownStorage;
let settingsStore: SettingsStore;

function resolveDataDir(): string {
  // Store data/ right next to the executable (supports both unzipped portable folder & single-file portable)
  const baseDir = app.isPackaged
    ? (process.env.PORTABLE_EXECUTABLE_DIR || path.dirname(app.getPath('exe')))
    : process.cwd();
  return path.join(baseDir, 'data');
}

function resolveAssetsDir(): string {
  const baseDir = app.isPackaged ? process.resourcesPath : process.cwd();
  return path.join(baseDir, 'assets');
}

function createAppIcon(): Electron.NativeImage {
  const iconPath = path.join(resolveAssetsDir(), 'icon.png');
  const img = nativeImage.createFromPath(iconPath);
  if (!img.isEmpty()) return img;
  return createTrayIcon();
}

function createTrayIcon(): Electron.NativeImage {
  const trayPath = path.join(resolveAssetsDir(), 'tray-icon.png');
  const img = nativeImage.createFromPath(trayPath);
  if (!img.isEmpty()) {
    return img.resize({ width: 16, height: 16, quality: 'best' });
  }
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="32" height="32" viewBox="0 0 32 32">
    <rect x="3" y="3" width="26" height="26" rx="7" fill="#6366F1"/>
    <path d="M8.5 13l3 3 5-5.5M19 13.5h5M9 20h11" stroke="#FFFFFF" stroke-width="2.4" stroke-linecap="round" stroke-linejoin="round" fill="none"/>
  </svg>`;
  return nativeImage
    .createFromDataURL(`data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`)
    .resize({ width: 16, height: 16 });
}

function createMainWindow(): void {
  const settings = settingsStore.get();
  const primary = screen.getPrimaryDisplay().workArea;

  const defaultWidth = 340;
  const defaultHeight = 520;
  const x = settings.bounds?.x ?? primary.x + primary.width - defaultWidth - 12;
  const y = settings.bounds?.y ?? primary.y + 60;
  const width = settings.bounds?.width ?? defaultWidth;
  const height = settings.bounds?.height ?? defaultHeight;

  mainWindow = new BrowserWindow({
    x,
    y,
    width,
    height,
    minWidth: 280,
    minHeight: 340,
    maxWidth: 560,
    maxHeight: 900,
    frame: false,
    transparent: true,
    thickFrame: false,
    hasShadow: false,
    roundedCorners: false,
    titleBarStyle: 'hidden',
    titleBarOverlay: false,
    resizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    show: false,
    alwaysOnTop: settings.alwaysOnTop,
    backgroundColor: '#00000000',
    icon: createAppIcon(),
    title: '',
    webPreferences: {
      preload: path.join(__dirname, '../preload/index.js'),
      contextIsolation: true,
      nodeIntegration: false
    }
  });

  // Keep window opacity at 1.0 so text & icons stay crisp; background transparency is handled via CSS rgba
  mainWindow.setOpacity(1);

  edgeDock = new EdgeDockController(mainWindow, settings.edgeAutoHide);

  let saveBoundsTimer: NodeJS.Timeout | null = null;
  const scheduleSaveBounds = () => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    if (edgeDock?.getState().collapsed) return;
    if (saveBoundsTimer) clearTimeout(saveBoundsTimer);
    saveBoundsTimer = setTimeout(() => {
      if (!mainWindow || mainWindow.isDestroyed() || edgeDock?.getState().collapsed) return;
      settingsStore.update({ bounds: mainWindow.getBounds() });
    }, 300);
  };

  mainWindow.on('moved', scheduleSaveBounds);
  mainWindow.on('resized', scheduleSaveBounds);

  mainWindow.once('ready-to-show', () => {
    mainWindow?.show();
  });

  if (isDev) {
    mainWindow.loadURL('http://localhost:5173');
  } else {
    mainWindow.loadFile(path.join(__dirname, '../../dist-renderer/index.html'));
  }

  mainWindow.on('closed', () => {
    edgeDock?.destroy();
    edgeDock = null;
    mainWindow = null;
  });
}

function toggleWindowVisibility(): void {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  if (mainWindow.isVisible()) {
    mainWindow.hide();
  } else {
    mainWindow.show();
    edgeDock?.forceExpand();
    mainWindow.focus();
  }
}

function setupTray(): void {
  tray = new Tray(createTrayIcon());
  tray.setToolTip('Sticker 轻便签 (Ctrl+Shift+S)');

  const rebuildMenu = () => {
    const s = settingsStore.get();
    const menu = Menu.buildFromTemplate([
      {
        label: mainWindow?.isVisible() ? '隐藏便签' : '显示便签',
        click: () => toggleWindowVisibility()
      },
      { type: 'separator' },
      {
        label: '总是置顶',
        type: 'checkbox',
        checked: s.alwaysOnTop,
        click: (item) => {
          applySettings({ alwaysOnTop: item.checked });
        }
      },
      {
        label: '贴边自动隐藏',
        type: 'checkbox',
        checked: s.edgeAutoHide,
        click: (item) => {
          applySettings({ edgeAutoHide: item.checked });
        }
      },
      { type: 'separator' },
      {
        label: '打开日志数据目录 (data/)',
        click: () => {
          shell.openPath(storage.dataDir);
        }
      },
      {
        label: `检查更新 (v${app.getVersion()})`,
        click: () => {
          void checkForUpdates(false);
        }
      },
      { type: 'separator' },
      {
        label: '退出',
        click: () => {
          app.quit();
        }
      }
    ]);
    tray?.setContextMenu(menu);
  };

  tray.on('click', () => {
    toggleWindowVisibility();
    rebuildMenu();
  });

  tray.on('right-click', () => {
    rebuildMenu();
    tray?.popUpContextMenu();
  });

  rebuildMenu();
}

function applySettings(patch: Partial<AppSettings>): AppSettings {
  const next = settingsStore.update(patch);
  if (mainWindow && !mainWindow.isDestroyed()) {
    if (patch.alwaysOnTop !== undefined) {
      mainWindow.setAlwaysOnTop(next.alwaysOnTop, 'floating');
    }
    if (patch.edgeAutoHide !== undefined) {
      edgeDock?.setEnabled(next.edgeAutoHide);
    }
    mainWindow.webContents.send('settings:changed', next);
  }
  return next;
}

function setupFileWatcher(): void {
  let notifyTimer: NodeJS.Timeout | null = null;
  watcher = chokidar.watch([storage.dailyDir, storage.weeklyDir], {
    ignoreInitial: true,
    awaitWriteFinish: { stabilityThreshold: 120, pollInterval: 40 }
  });

  const emitChange = () => {
    if (notifyTimer) clearTimeout(notifyTimer);
    notifyTimer = setTimeout(() => {
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('data:changed');
      }
    }, 100);
  };

  watcher.on('add', emitChange);
  watcher.on('change', emitChange);
  watcher.on('unlink', emitChange);
}

function registerIpcHandlers(): void {
  ipcMain.handle('storage:get-data-dir', () => storage.dataDir);
  ipcMain.handle('storage:open-data-dir', () => shell.openPath(storage.dataDir));

  ipcMain.handle('daily:read', (_e, date: string) => storage.readDaily(date));
  ipcMain.handle('daily:add-task', (_e, date: string, text: string) => storage.addTask(date, text));
  ipcMain.handle('daily:toggle-task', (_e, date: string, index: number) =>
    storage.toggleTask(date, index)
  );
  ipcMain.handle('daily:update-task', (_e, date: string, index: number, text: string) =>
    storage.updateTaskText(date, index, text)
  );
  ipcMain.handle('daily:delete-task', (_e, date: string, index: number) =>
    storage.deleteTask(date, index)
  );
  ipcMain.handle('daily:update-summary', (_e, date: string, summary: string) =>
    storage.updateDailySummary(date, summary, false)
  );
  ipcMain.handle('daily:carry-over', (_e, fromDate: string, toDate: string) =>
    storage.carryOverPendingTasks(fromDate, toDate)
  );
  ipcMain.handle('daily:markers', () => storage.listDateMarkers());
  ipcMain.handle('daily:range', (_e, startDate: string, endDate: string) =>
    storage.getRangeLogs(startDate, endDate)
  );

  ipcMain.handle('weekly:read', (_e, weekId: string) => storage.readWeekly(weekId));
  ipcMain.handle('weekly:write', (_e, weekId: string, summary: string) =>
    storage.writeWeeklySummary(weekId, summary, false)
  );

  ipcMain.handle('settings:get', () => settingsStore.get());
  ipcMain.handle('settings:update', (_e, patch: Partial<AppSettings>) => applySettings(patch));

  ipcMain.handle('window:hide', () => {
    mainWindow?.hide();
  });
  ipcMain.handle('window:resize', (_e, width: number, height: number) => {
    if (!mainWindow || mainWindow.isDestroyed()) return;
    const w = Math.min(560, Math.max(280, Math.round(width)));
    const h = Math.min(900, Math.max(340, Math.round(height)));
    mainWindow.setContentSize(w, h, false);
    settingsStore.update({ bounds: mainWindow.getBounds() });
  });
  ipcMain.handle('window:get-dock-state', () => edgeDock?.getState() ?? { edge: 'none', collapsed: false });
}

const gotSingleLock = app.requestSingleInstanceLock();
if (!gotSingleLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.show();
      edgeDock?.forceExpand();
      mainWindow.focus();
    }
  });

  app.whenReady().then(() => {
    const dataDir = resolveDataDir();
    storage = new MarkdownStorage(dataDir);
    settingsStore = new SettingsStore(dataDir);

    registerIpcHandlers();
    createMainWindow();
    setupTray();
    setupFileWatcher();

    globalShortcut.register('CommandOrControl+Shift+S', () => {
      toggleWindowVisibility();
    });

    if (app.isPackaged) {
      setTimeout(() => {
        void checkForUpdates(true);
      }, 8000);
    }
  });

  app.on('will-quit', () => {
    globalShortcut.unregisterAll();
    watcher?.close();
    edgeDock?.destroy();
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
