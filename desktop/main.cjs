const {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  screen,
  shell,
  Tray,
} = require('electron');
const fs = require('fs');
const http = require('http');
const path = require('path');

const PREFERRED_PORT = 43817;
const RENDERER_DIR = path.join(__dirname, 'renderer');
const ICON_PATH = path.join(__dirname, 'build', 'icon.png');
const TRAY_ICON_PATH = path.join(__dirname, 'build', 'tray-icon.png');

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'application/javascript; charset=utf-8',
  '.mjs': 'application/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.ico': 'image/x-icon',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.woff': 'font/woff',
  '.woff2': 'font/woff2',
  '.ttf': 'font/ttf',
};

let mainWindow = null;
let miniWindow = null;
let tray = null;
let localServer = null;
let appUrl = null;
let isQuitting = false;
let latestTimerState = {
  active: false,
  isPaused: false,
  elapsedSeconds: 0,
  projectName: 'Cadence',
  taskTitle: '',
  projectColor: '#2563EB',
};

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

function startLocalRendererServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];
      let relPath = decodeURIComponent(reqUrl);
      if (relPath === '/' || relPath === '') {
        relPath = '/index.html';
      }

      const resolvedPath = path.normalize(path.join(RENDERER_DIR, relPath));
      if (!resolvedPath.startsWith(RENDERER_DIR)) {
        res.writeHead(403);
        res.end('Forbidden');
        return;
      }

      const targetFile =
        fs.existsSync(resolvedPath) && fs.statSync(resolvedPath).isFile()
          ? resolvedPath
          : path.join(RENDERER_DIR, 'index.html');

      const ext = path.extname(targetFile).toLowerCase();
      const contentType = MIME_TYPES[ext] || 'application/octet-stream';

      fs.readFile(targetFile, (err, content) => {
        if (err) {
          res.writeHead(404);
          res.end('Not found');
          return;
        }
        res.writeHead(200, {
          'Content-Type': contentType,
          'Cache-Control': 'no-cache',
        });
        res.end(content);
      });
    });

    server.on('error', (err) => {
      if (err.code === 'EADDRINUSE') {
        server.listen(0, '127.0.0.1', () => {
          const addr = server.address();
          localServer = server;
          resolve(`http://localhost:${addr.port}`);
        });
      } else {
        reject(err);
      }
    });

    server.listen(PREFERRED_PORT, '127.0.0.1', () => {
      localServer = server;
      resolve(`http://localhost:${PREFERRED_PORT}`);
    });
  });
}

function isAllowedAuthPopup(url) {
  if (!url || url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    return (
      parsed.hostname.endsWith('.google.com') ||
      parsed.hostname === 'accounts.google.com' ||
      parsed.hostname.endsWith('.firebaseapp.com') ||
      parsed.hostname.endsWith('.web.app') ||
      parsed.hostname === 'localhost' ||
      parsed.hostname === '127.0.0.1'
    );
  } catch {
    return false;
  }
}

function showMainWindow() {
  if (!mainWindow || mainWindow.isDestroyed()) {
    createMainWindow();
    return;
  }
  if (mainWindow.isMinimized()) mainWindow.restore();
  mainWindow.show();
  mainWindow.focus();
}

function notifyMiniVisibility(isOpen) {
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cadence:mini-timer-visibility', Boolean(isOpen));
  }
}

function openMiniTimerWindow() {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.show();
    miniWindow.webContents.send('cadence:timer-state-update', latestTimerState);
    notifyMiniVisibility(true);
    return;
  }

  const display = screen.getPrimaryDisplay();
  const { width: workW, height: workH, x: workX, y: workY } = display.workArea;
  const winW = 248;
  const winH = 52;

  miniWindow = new BrowserWindow({
    width: winW,
    height: winH,
    x: workX + workW - winW - 20,
    y: workY + workH - winH - 20,
    frame: false,
    transparent: true,
    resizable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    skipTaskbar: true,
    alwaysOnTop: true,
    hasShadow: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  miniWindow.setAlwaysOnTop(true, 'floating');
  miniWindow.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  miniWindow.loadFile(path.join(__dirname, 'mini-timer.html'));

  miniWindow.webContents.once('did-finish-load', () => {
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.webContents.send('cadence:timer-state-update', latestTimerState);
    }
  });

  miniWindow.on('closed', () => {
    miniWindow = null;
    notifyMiniVisibility(false);
    refreshTrayMenu();
  });

  notifyMiniVisibility(true);
  refreshTrayMenu();
}

function closeMiniTimerWindow() {
  if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.close();
  }
  miniWindow = null;
  notifyMiniVisibility(false);
  refreshTrayMenu();
}

function refreshTrayMenu() {
  if (!tray) return;

  const isRunning = Boolean(latestTimerState.active);
  const isPaused = Boolean(latestTimerState.isPaused);
  const clockStr = formatClock(latestTimerState.elapsedSeconds);
  const tooltip = isRunning
    ? `Cadence — ${isPaused ? 'Paused ' : ''}${clockStr} · ${latestTimerState.projectName}`
    : 'Cadence — Working Hours & Focus Watch';

  tray.setToolTip(tooltip);
  if (process.platform === 'darwin') {
    tray.setTitle(isRunning ? ` ${clockStr}` : '');
  }

  const menuTemplate = [
    {
      label: isRunning
        ? `${isPaused ? 'Paused' : 'Recording'}: ${clockStr} (${latestTimerState.projectName})`
        : 'No active timer',
      enabled: false,
    },
    { type: 'separator' },
    {
      label: 'Open Cadence',
      click: () => showMainWindow(),
    },
    {
      label:
        miniWindow && !miniWindow.isDestroyed()
          ? 'Hide Floating Mini-Timer'
          : 'Show Floating Mini-Timer',
      enabled: isRunning,
      click: () => {
        if (miniWindow && !miniWindow.isDestroyed()) {
          closeMiniTimerWindow();
        } else {
          openMiniTimerWindow();
        }
      },
    },
  ];

  if (isRunning) {
    menuTemplate.push(
      { type: 'separator' },
      {
        label: isPaused ? 'Resume Timer' : 'Pause Timer',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send(
              'cadence:timer-command',
              isPaused ? 'resume' : 'pause'
            );
          }
        },
      },
      {
        label: 'Stop & Save Session',
        click: () => {
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('cadence:timer-command', 'stop');
          }
        },
      }
    );
  }

  menuTemplate.push(
    { type: 'separator' },
    {
      label: 'Quit Cadence',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    }
  );

  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
}

function createTray() {
  const iconSource = fs.existsSync(TRAY_ICON_PATH) ? TRAY_ICON_PATH : ICON_PATH;
  const img = nativeImage.createFromPath(iconSource).resize({ width: 18, height: 18 });
  tray = new Tray(img);
  tray.on('click', () => showMainWindow());
  refreshTrayMenu();
}

function createMainWindow() {
  mainWindow = new BrowserWindow({
    width: 1280,
    height: 840,
    minWidth: 940,
    minHeight: 620,
    title: 'Cadence',
    icon: ICON_PATH,
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
    },
  });

  if (process.platform !== 'darwin') {
    mainWindow.setMenuBarVisibility(false);
  }

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
        },
      };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  mainWindow.on('close', (event) => {
    // Keep running in system tray while a timer is actively recording so hours aren't lost
    if (!isQuitting && latestTimerState.active) {
      event.preventDefault();
      mainWindow.hide();
      return;
    }
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.close();
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const targetUrl = process.env.CADENCE_DEV_URL || appUrl;
  void mainWindow.loadURL(targetUrl);
}

// IPC listeners
ipcMain.on('cadence:timer-state', (_event, state) => {
  latestTimerState = {
    active: Boolean(state?.active),
    isPaused: Boolean(state?.isPaused),
    elapsedSeconds: Number(state?.elapsedSeconds || 0),
    projectName: String(state?.projectName || 'Cadence'),
    taskTitle: String(state?.taskTitle || ''),
    projectColor: String(state?.projectColor || '#2563EB'),
  };

  if (!latestTimerState.active && miniWindow && !miniWindow.isDestroyed()) {
    closeMiniTimerWindow();
  } else if (miniWindow && !miniWindow.isDestroyed()) {
    miniWindow.webContents.send('cadence:timer-state-update', latestTimerState);
  }

  refreshTrayMenu();
});

ipcMain.on('cadence:mini-timer-toggle', (_event, desiredOpen) => {
  const isOpen = Boolean(miniWindow && !miniWindow.isDestroyed());
  const shouldOpen = typeof desiredOpen === 'boolean' ? desiredOpen : !isOpen;
  if (shouldOpen && latestTimerState.active) {
    openMiniTimerWindow();
  } else {
    closeMiniTimerWindow();
  }
});

ipcMain.on('cadence:mini-timer-action', (_event, action) => {
  if (action === 'focus') {
    showMainWindow();
    return;
  }
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cadence:timer-command', action);
  }
});

// Single-instance lock so double-clicking Cadence focuses the existing app
const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => {
    showMainWindow();
  });

  app.whenReady().then(async () => {
    // Use standard Chromium UA so Google OAuth popups work cleanly inside Electron
    app.userAgentFallback = app.userAgentFallback
      .replace(/\s*Electron\/[^\s]+/i, '')
      .replace(/\s*cadence-desktop\/[^\s]+/i, '');

    if (!process.env.CADENCE_DEV_URL) {
      appUrl = await startLocalRendererServer();
    }
    createMainWindow();
    createTray();

    app.on('activate', () => {
      showMainWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (localServer) {
      localServer.close();
      localServer = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin' && !latestTimerState.active) {
      app.quit();
    }
  });
}
