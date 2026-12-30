const {
  app,
  BrowserWindow,
  clipboard,
  desktopCapturer,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  systemPreferences,
  Tray,
} = require('electron');
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const os = require('os');
const path = require('path');
const zlib = require('zlib');

const DEVICE_ID = (os.hostname() || 'cadence-desktop').trim();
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
let trayIcons = null;
let currentTrayMode = null;
let trayPulseInterval = null;
let trayPulseFrame = 0;
let localServer = null;
let appUrl = null;
let isQuitting = false;
let isStoppingTimerForClose = false;
let allowCloseAfterTimerStop = false;
let latestTimerState = {
  active: false,
  isPaused: false,
  elapsedSeconds: 0,
  projectName: 'Cadence',
  taskTitle: '',
  projectColor: '#2563EB',
};
let activityPollInterval = null;
let globalInputChild = null;
let globalInputStdoutBuf = '';
let globalClicksKeysActive = false;
let globalMouseTrackingActive = false;
let globalInputHelperFailed = false;
let isInputHelperCompiling = false;
let inputHelperExePath = null;
let inputHelperCompileFailed = false;
let lastCursorPoint = null;
let pendingDesktopActivity = {
  mouseMoves: 0,
  mouseDistancePx: 0,
  mouseClicks: 0,
  keyPresses: 0,
  activeSeconds: 0,
  activeBuckets: 0,
  totalBuckets: 0,
};
let lastActivityFlushMs = 0;
let lastActiveTickSec = 0;
let currentBucketStartMs = 0;
let currentBucketHasActivity = false;
let autoDisplayTrackingEnabled = true;
let autoMeetingMinutesEnabled = true;
let displayContextInterval = null;
let isDisplayScanInFlight = false;

function shouldRunDisplayContextMonitor() {
  return Boolean(autoDisplayTrackingEnabled || autoMeetingMinutesEnabled);
}
let isScannerHelperCompiling = false;
let scannerHelperExePath = null;
let scannerHelperCompileFailed = false;
let latestDisplaySnapshot = { focusedWindow: null, visibleWindows: [] };
let lastTrayMenuSignature = '';
let backupWriteChain = Promise.resolve();
let lastDesktopInputMs = 0;
let systemIdlePollInterval = null;
let lastRealSystemActivityMs = 0;
let lastIdleCursorPoint = null;
let lastEmittedIdleState = null;

// Power telemetry state (async 5s polling for Desktop PC vs. Laptop)
let powerProfile = {
  desktopIdleWatts: 65,
  desktopMaxWatts: 220,
  laptopAcIdleWatts: 18,
  laptopAcMaxWatts: 65,
};
let powerPollInterval = null;
let isPowerPollInFlight = false;
let lastCpuSample = null;
let lastPowerEmitMs = 0;
let latestPowerTelemetry = null;

// Pure-Node RGBA -> PNG encoder so tray icons are always crisp and never blank
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = (c >>> 1) ^ (0xedb88320 & -(c & 1));
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crcBuf]);
}

function encodePng(width, height, rgba) {
  const sig = Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]);
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // 8-bit
  ihdr[9] = 6; // RGBA
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }
  const idat = zlib.deflateSync(raw, { level: 6 });
  return Buffer.concat([
    sig,
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function blendPixel(rgba, w, x, y, r, g, b, a) {
  if (a <= 0 || x < 0 || y < 0 || x >= w || y >= w) return;
  const idx = (y * w + x) * 4;
  const sa = Math.min(1, Math.max(0, a));
  const da = rgba[idx + 3] / 255;
  const outA = sa + da * (1 - sa);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * sa + rgba[idx] * da * (1 - sa)) / outA);
  rgba[idx + 1] = Math.round((g * sa + rgba[idx + 1] * da * (1 - sa)) / outA);
  rgba[idx + 2] = Math.round((b * sa + rgba[idx + 2] * da * (1 - sa)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function distToSegment(px, py, x1, y1, x2, y2) {
  const dx = x2 - x1;
  const dy = y2 - y1;
  const lenSq = dx * dx + dy * dy;
  const t =
    lenSq === 0
      ? 0
      : Math.max(0, Math.min(1, ((px - x1) * dx + (py - y1) * dy) / lenSq));
  return Math.hypot(px - (x1 + t * dx), py - (y1 + t * dy));
}

function buildNativeTrayImage(rgba, size) {
  const pngBuf = encodePng(size, size, rgba);
  // macOS menu bar uses 16pt @2x Retina; Windows/Linux scale 32x32 cleanly across DPI levels
  if (process.platform === 'darwin') {
    return nativeImage.createFromBuffer(pngBuf, {
      width: 16,
      height: 16,
      scaleFactor: 2.0,
    });
  }
  return nativeImage.createFromBuffer(pngBuf);
}

function roundedRectSignedDist(px, py, cx, cy, halfW, halfH, radius) {
  const dx = Math.abs(px - cx) - halfW + radius;
  const dy = Math.abs(py - cy) - halfH + radius;
  return Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - radius;
}

function drawCadenceBrandTrayBuffer(statusDot) {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4);
  // Subtle 2x2 supersampling per pixel for crisp diagonal slashes & squircle edges
  const samples = [
    [-0.25, -0.25],
    [0.25, -0.25],
    [-0.25, 0.25],
    [0.25, 0.25],
  ];
  const scale = 32 / 512;
  const markScale = 17.1 * scale;
  const markTx = 52.5 * scale;
  const markTy = 52.0 * scale;

  const s1x1 = markTx + 7 * markScale;
  const s1y1 = markTy + 17 * markScale;
  const s1x2 = markTx + 12 * markScale;
  const s1y2 = markTy + 7 * markScale;
  const s2x1 = markTx + 12.5 * markScale;
  const s2y1 = markTy + 17 * markScale;
  const s2x2 = markTx + 17.5 * markScale;
  const s2y2 = markTy + 7 * markScale;
  const strokeHalf = (2.5 * markScale) / 2;

  const dotCx = markTx + 6.5 * markScale;
  const dotCy = markTy + 8.5 * markScale;
  const dotR = 1.5 * markScale;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let rAcc = 0;
      let gAcc = 0;
      let bAcc = 0;
      let aAcc = 0;

      for (let i = 0; i < samples.length; i++) {
        const px = x + 0.5 + samples[i][0];
        const py = y + 0.5 + samples[i][1];

        let r = 0;
        let g = 0;
        let b = 0;
        let a = 0;

        // Crisp white rounded-square squircle base
        const sdBox = roundedRectSignedDist(px, py, 16, 16, 15.0, 15.0, 9.75);
        if (sdBox <= 0) {
          r = 255;
          g = 255;
          b = 255;
          a = 1;
          // Hairline warm border so white squircle remains defined on light taskbars
          if (sdBox >= -0.8) {
            r = Math.round(r * 0.86 + 43 * 0.14);
            g = Math.round(g * 0.86 + 27 * 0.14);
            b = Math.round(b * 0.86 + 30 * 0.14);
          }
          // Burgundy (#8A2C46) Cadence mark: dot + two slanted slashes
          const dSlash1 = distToSegment(px, py, s1x1, s1y1, s1x2, s1y2);
          const dSlash2 = distToSegment(px, py, s2x1, s2y1, s2x2, s2y2);
          const dDot = Math.hypot(px - dotCx, py - dotCy);
          if (dSlash1 <= strokeHalf || dSlash2 <= strokeHalf || dDot <= dotR) {
            r = 138;
            g = 44;
            b = 70;
          }
        }

        // Optional status dot badge (bottom-right) for recording / paused states
        if (statusDot) {
          const dBadge = Math.hypot(px - 26.2, py - 26.2);
          if (dBadge <= statusDot.haloRadius && a < 1) {
            const norm = Math.max(0, 1 - dBadge / statusDot.haloRadius);
            const ha = norm * norm * statusDot.haloAlpha;
            if (ha > a) {
              r = statusDot.r;
              g = statusDot.g;
              b = statusDot.b;
              a = ha;
            }
          }
          if (dBadge <= 5.6) {
            // Crisp white separator ring around the status dot
            r = 255;
            g = 255;
            b = 255;
            a = 1;
          }
          if (dBadge <= 4.3) {
            r = statusDot.r;
            g = statusDot.g;
            b = statusDot.b;
            a = 1;
          }
        }

        rAcc += r * a;
        gAcc += g * a;
        bAcc += b * a;
        aAcc += a;
      }

      if (aAcc > 0) {
        const inv = 1 / aAcc;
        const idx = (y * size + x) * 4;
        rgba[idx] = Math.round(rAcc * inv);
        rgba[idx + 1] = Math.round(gAcc * inv);
        rgba[idx + 2] = Math.round(bAcc * inv);
        rgba[idx + 3] = Math.round((aAcc / samples.length) * 255);
      }
    }
  }
  return buildNativeTrayImage(rgba, size);
}

function createIdleTrayImage() {
  return drawCadenceBrandTrayBuffer(null);
}

function createRecordingTrayImage(glowStrength) {
  return drawCadenceBrandTrayBuffer({
    r: 34,
    g: 197,
    b: 94,
    haloRadius: 6.4 + glowStrength * 1.4,
    haloAlpha: 0.45 + glowStrength * 0.45,
  });
}

function createPausedTrayImage() {
  return drawCadenceBrandTrayBuffer({
    r: 245,
    g: 158,
    b: 11,
    haloRadius: 5.6,
    haloAlpha: 0,
  });
}

function ensureTrayIcons() {
  if (trayIcons) return trayIcons;

  // Use generated crisp watch dial as idle icon so it's never blank even if files are missing
  let idleImg = null;
  if (fs.existsSync(TRAY_ICON_PATH)) {
    const fromDisk = nativeImage.createFromPath(TRAY_ICON_PATH);
    if (!fromDisk.isEmpty()) {
      idleImg =
        process.platform === 'darwin'
          ? fromDisk.resize({ width: 16, height: 16 })
          : fromDisk;
    }
  }
  if (!idleImg) {
    idleImg = createIdleTrayImage();
  }

  trayIcons = {
    idle: idleImg,
    paused: createPausedTrayImage(),
    recordingFrames: [
      createRecordingTrayImage(0.2),
      createRecordingTrayImage(0.65),
      createRecordingTrayImage(1.0),
      createRecordingTrayImage(0.65),
    ],
  };
  return trayIcons;
}

function stopTrayPulse() {
  if (trayPulseInterval) {
    clearInterval(trayPulseInterval);
    trayPulseInterval = null;
  }
}

function getConnectedDisplayCount() {
  try {
    return Math.max(1, screen.getAllDisplays().length);
  } catch {
    return 1;
  }
}

function getWindowsInputHelperExePath() {
  if (inputHelperExePath) return inputHelperExePath;
  try {
    inputHelperExePath = path.join(app.getPath('userData'), 'cadence-input-telemetry-v2.exe');
  } catch {
    inputHelperExePath = path.join(app.getPath('temp'), 'cadence-input-telemetry-v2.exe');
  }
  return inputHelperExePath;
}

const WINDOWS_INPUT_COUNTER_CSHARP = `
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class CadenceInputCounter {
    [StructLayout(LayoutKind.Sequential)]
    private struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct LASTINPUTINFO {
        public uint cbSize;
        public uint dwTime;
    }

    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    [DllImport("user32.dll")]
    private static extern bool GetCursorPos(out POINT lpPoint);

    [DllImport("user32.dll")]
    private static extern bool GetLastInputInfo(ref LASTINPUTINFO plii);

    public static void Main(string[] args) {
        int parentPid = 0;
        if (args != null && args.Length > 0) {
            int.TryParse(args[0], out parentPid);
        }
        Run(parentPid);
    }

    public static void Run(int parentPid) {
        int[] mouseKeys = new int[] { 0x01, 0x02, 0x04, 0x05, 0x06 };
        bool[] wasDown = new bool[256];

        // Prime states so pre-session presses are never counted
        for (int vk = 1; vk < 255; vk++) {
            short s = GetAsyncKeyState(vk);
            wasDown[vk] = (s & 0x8000) != 0;
        }

        POINT prevPt;
        bool hasPrevPt = GetCursorPos(out prevPt);

        LASTINPUTINFO prevLii = new LASTINPUTINFO();
        prevLii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
        uint prevInputTick = GetLastInputInfo(ref prevLii) ? prevLii.dwTime : 0;

        Console.Out.WriteLine("{\\"ready\\":true,\\"supported\\":true,\\"tracksMouse\\":true}");
        Console.Out.Flush();

        int clicks = 0;
        int keys = 0;
        int moves = 0;
        long distPx = 0;
        bool otherInput = false;

        Stopwatch sw = Stopwatch.StartNew();
        long lastEmitMs = 0;
        long lastMoveSampleMs = -1000;
        long lastParentCheckMs = 0;

        while (true) {
            long nowMs = sw.ElapsedMilliseconds;

            // 1. Track physical virtual-desktop cursor movement across ALL connected displays
            // (supports 2, 3, 4+ displays, mixed DPI scaling, negative X/Y coordinates, and elevated CAD/BIM apps)
            POINT currPt;
            if (GetCursorPos(out currPt)) {
                if (hasPrevPt) {
                    double dx = (double)currPt.X - (double)prevPt.X;
                    double dy = (double)currPt.Y - (double)prevPt.Y;
                    double dist = Math.Sqrt(dx * dx + dy * dy);
                    // Ignore tiny optical sensor jitter (<4px) and artificial plug/unplug teleports (>15000px in 25ms)
                    if (dist >= 4.0 && dist <= 15000.0) {
                        distPx += (long)Math.Round(dist);
                        if (nowMs - lastMoveSampleMs >= 150) {
                            moves++;
                            lastMoveSampleMs = nowMs;
                        }
                        prevPt = currPt;
                    } else if (dist > 15000.0) {
                        prevPt = currPt;
                    }
                } else {
                    prevPt = currPt;
                    hasPrevPt = true;
                }
            }

            // 2. Count anonymous mouse clicks across all displays
            for (int i = 0; i < mouseKeys.Length; i++) {
                int vk = mouseKeys[i];
                short state = GetAsyncKeyState(vk);
                bool down = (state & 0x8000) != 0;
                bool pressedSinceLast = (state & 0x0001) != 0;
                if (!wasDown[vk] && (down || pressedSinceLast)) {
                    clicks++;
                }
                wasDown[vk] = down;
            }

            // 3. Count anonymous key presses across all displays (never records key identities)
            for (int vk = 0x08; vk <= 0xFE; vk++) {
                if (vk >= 0xA0 && vk <= 0xA5) continue;
                short state = GetAsyncKeyState(vk);
                bool down = (state & 0x8000) != 0;
                bool pressedSinceLast = (state & 0x0001) != 0;
                if (!wasDown[vk] && (down || pressedSinceLast)) {
                    keys++;
                }
                wasDown[vk] = down;
            }

            // 4. Detect wheel/touchpad/SpaceMouse/stylus input via GetLastInputInfo
            LASTINPUTINFO lii = new LASTINPUTINFO();
            lii.cbSize = (uint)Marshal.SizeOf(typeof(LASTINPUTINFO));
            if (GetLastInputInfo(ref lii) && lii.dwTime != prevInputTick) {
                prevInputTick = lii.dwTime;
                otherInput = true;
            }

            if (nowMs - lastParentCheckMs >= 5000) {
                lastParentCheckMs = nowMs;
                if (parentPid > 0) {
                    try {
                        using (Process p = Process.GetProcessById(parentPid)) {
                            if (p.HasExited) break;
                        }
                    } catch {
                        break;
                    }
                }
            }

            if (nowMs - lastEmitMs >= 1000) {
                if (clicks > 0 || keys > 0 || moves > 0 || distPx > 0 || otherInput) {
                    Console.Out.WriteLine(
                        "{\\"clicks\\":" + clicks +
                        ",\\"keys\\":" + keys +
                        ",\\"moves\\":" + moves +
                        ",\\"dist\\":" + distPx +
                        ",\\"active\\":" + (otherInput ? "true" : "false") + "}"
                    );
                    Console.Out.Flush();
                    clicks = 0;
                    keys = 0;
                    moves = 0;
                    distPx = 0;
                    otherInput = false;
                }
                lastEmitMs = nowMs;
            }

            Thread.Sleep(50);
        }
    }
}
`;

function ensureWindowsInputHelperCompiled() {
  if (process.platform !== 'win32') return;
  if (isInputHelperCompiling || inputHelperCompileFailed) return;

  const exePath = getWindowsInputHelperExePath();
  fs.promises
    .access(exePath, fs.constants.F_OK)
    .then(() => {
      // Already compiled and cached on disk
    })
    .catch(() => {
      if (isInputHelperCompiling || inputHelperCompileFailed) return;
      isInputHelperCompiling = true;

      const escapedOutPath = exePath.replace(/'/g, "''");
      const psCompileScript = `
$ErrorActionPreference = 'Stop'
$code = @'
${WINDOWS_INPUT_COUNTER_CSHARP}
'@
Add-Type -TypeDefinition $code -Language CSharp -OutputAssembly '${escapedOutPath}' -OutputType ConsoleApplication
`;
      const encoded = Buffer.from(psCompileScript, 'utf16le').toString('base64');
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-EncodedCommand',
          encoded,
        ],
        {
          windowsHide: true,
          timeout: 20000,
          maxBuffer: 256 * 1024,
        },
        (err) => {
          isInputHelperCompiling = false;
          if (err) {
            inputHelperCompileFailed = true;
          }
        }
      );
    });
}

function stopGlobalInputHelper() {
  if (globalInputChild) {
    try {
      globalInputChild.kill();
    } catch {
      // Ignore already exited child
    }
    globalInputChild = null;
  }
  globalInputStdoutBuf = '';
  const wasActive = globalClicksKeysActive || globalMouseTrackingActive;
  globalClicksKeysActive = false;
  globalMouseTrackingActive = false;
  if (wasActive && mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cadence:activity-delta', {
      mouseMoves: 0,
      mouseDistancePx: 0,
      mouseClicks: 0,
      keyPresses: 0,
      activeSeconds: 0,
      globalClicksKeysActive: false,
      globalMouseActive: Boolean(activityPollInterval),
      displayCount: getConnectedDisplayCount(),
    });
  }
}

function handleGlobalInputLine(rawLine) {
  const line = String(rawLine || '').trim();
  if (!line || !line.startsWith('{')) return;
  try {
    const msg = JSON.parse(line);
    if (msg.ready === true) {
      const supported = Boolean(msg.supported);
      globalClicksKeysActive = supported;
      globalMouseTrackingActive = Boolean(msg.tracksMouse && supported);
      globalInputHelperFailed = !supported;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cadence:activity-delta', {
          mouseMoves: 0,
          mouseDistancePx: 0,
          mouseClicks: 0,
          keyPresses: 0,
          activeSeconds: 0,
          globalClicksKeysActive: supported,
          globalMouseActive: Boolean(globalMouseTrackingActive || activityPollInterval),
          displayCount: getConnectedDisplayCount(),
        });
      }
      if (!supported) {
        stopGlobalInputHelper();
      }
      return;
    }

    const clicks = Math.max(0, Math.round(Number(msg.clicks) || 0));
    const keys = Math.max(0, Math.round(Number(msg.keys) || 0));
    const moves = Math.max(0, Math.round(Number(msg.moves) || 0));
    const dist = Math.max(0, Math.round(Number(msg.dist) || 0));
    const otherActive = Boolean(msg.active);

    if (clicks > 0 || keys > 0 || moves > 0 || dist > 0 || otherActive) {
      pendingDesktopActivity.mouseClicks += clicks;
      pendingDesktopActivity.keyPresses += keys;
      if (moves > 0) {
        pendingDesktopActivity.mouseMoves += moves;
      }
      if (dist > 0) {
        pendingDesktopActivity.mouseDistancePx += dist;
      }
      currentBucketHasActivity = true;
      lastDesktopInputMs = Date.now();
    }
  } catch {
    // Ignore malformed helper output
  }
}

function attachGlobalInputChildListeners(child) {
  globalInputStdoutBuf = '';
  child.stdout.on('data', (chunk) => {
    globalInputStdoutBuf += chunk.toString('utf8');
    const lines = globalInputStdoutBuf.split(/\r?\n/);
    globalInputStdoutBuf = lines.pop() || '';
    for (const line of lines) {
      handleGlobalInputLine(line);
    }
  });

  child.on('error', () => {
    if (globalInputChild !== child) return;
    globalInputHelperFailed = true;
    stopGlobalInputHelper();
  });

  child.on('exit', () => {
    if (globalInputChild !== child) return;
    globalInputChild = null;
    const wasActive = globalClicksKeysActive || globalMouseTrackingActive;
    globalClicksKeysActive = false;
    globalMouseTrackingActive = false;
    if (latestTimerState.active && !latestTimerState.isPaused) {
      globalInputHelperFailed = true;
    }
    if (wasActive && mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cadence:activity-delta', {
        mouseMoves: 0,
        mouseDistancePx: 0,
        mouseClicks: 0,
        keyPresses: 0,
        activeSeconds: 0,
        globalClicksKeysActive: false,
        globalMouseActive: Boolean(activityPollInterval),
        displayCount: getConnectedDisplayCount(),
      });
    }
  });
}

function startGlobalInputHelper() {
  if (globalInputChild) return;
  globalInputHelperFailed = false;

  if (process.platform === 'win32') {
    const exePath = getWindowsInputHelperExePath();
    if (fs.existsSync(exePath)) {
      // Instant (<30ms) launch of pre-compiled native Win32 multi-display telemetry helper
      try {
        globalInputChild = spawn(exePath, [String(process.pid)], {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        });
        attachGlobalInputChildListeners(globalInputChild);
        return;
      } catch {
        globalInputChild = null;
      }
    }

    // Kick off async compilation for future instant launches, and fall back to inline PowerShell now
    ensureWindowsInputHelperCompiled();

    const psScript = `
$code = @'
${WINDOWS_INPUT_COUNTER_CSHARP}
'@
Add-Type -TypeDefinition $code -Language CSharp
[CadenceInputCounter]::Run(${process.pid})
`;
    try {
      const encoded = Buffer.from(psScript, 'utf16le').toString('base64');
      globalInputChild = spawn(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-EncodedCommand',
          encoded,
        ],
        {
          windowsHide: true,
          stdio: ['ignore', 'pipe', 'pipe'],
        }
      );
      attachGlobalInputChildListeners(globalInputChild);
    } catch {
      globalInputChild = null;
      globalInputHelperFailed = true;
      return;
    }
  } else if (process.platform === 'darwin') {
    // Privacy-safe system-wide click, keypress & scroll/drag counter across ALL connected macOS displays
    // using CoreGraphics monotonic event counters (returns counts only — never key characters).
    const jxaScript = `
ObjC.import('CoreGraphics');
ObjC.import('Foundation');
ObjC.import('AppKit');

var stdout = $.NSFileHandle.fileHandleWithStandardOutput;
function writeLine(str) {
  var nsStr = $.NSString.stringWithString(str + '\\n');
  var data = nsStr.dataUsingEncoding($.NSUTF8StringEncoding);
  stdout.writeData(data);
}

var COMBINED = 0;
var LEFT_DOWN = 1;
var RIGHT_DOWN = 3;
var MOUSE_MOVED = 5;
var LEFT_DRAG = 6;
var RIGHT_DRAG = 7;
var KEY_DOWN = 10;
var SCROLL_WHEEL = 22;
var OTHER_DOWN = 25;

function readCounters() {
  var clicks =
    Number($.CGEventSourceCounterForEventType(COMBINED, LEFT_DOWN)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, RIGHT_DOWN)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, OTHER_DOWN));
  var keys = Number($.CGEventSourceCounterForEventType(COMBINED, KEY_DOWN));
  var motion =
    Number($.CGEventSourceCounterForEventType(COMBINED, MOUSE_MOVED)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, LEFT_DRAG)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, RIGHT_DRAG)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, SCROLL_WHEEL));
  return { clicks: clicks, keys: keys, motion: motion };
}

var supported = false;
var prev = { clicks: 0, keys: 0, motion: 0 };
try {
  if (typeof $.CGEventSourceCounterForEventType === 'function') {
    prev = readCounters();
    supported = (prev.clicks > 0 || prev.keys > 0 || prev.motion > 0);
  }
} catch (e) {
  supported = false;
}

writeLine(JSON.stringify({ ready: true, supported: supported, tracksMouse: false }));

if (supported) {
  var parentPid = ${process.pid};
  while (true) {
    $.NSThread.sleepForTimeInterval(0.75);
    try {
      var parentApp = $.NSRunningApplication.runningApplicationWithProcessIdentifier(parentPid);
      if (!parentApp || parentApp.isNil()) break;
    } catch (e) {
      break;
    }
    var curr = readCounters();
    var dClicks = curr.clicks >= prev.clicks ? (curr.clicks - prev.clicks) : 0;
    var dKeys = curr.keys >= prev.keys ? (curr.keys - prev.keys) : 0;
    var dMotion = curr.motion >= prev.motion ? (curr.motion - prev.motion) : 0;
    prev = curr;
    if (dClicks > 0 || dKeys > 0 || dMotion > 0) {
      writeLine(JSON.stringify({ clicks: dClicks, keys: dKeys, active: dMotion > 0 }));
    }
  }
}
`;
    try {
      globalInputChild = spawn('osascript', ['-l', 'JavaScript', '-e', jxaScript], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
      attachGlobalInputChildListeners(globalInputChild);
    } catch {
      globalInputChild = null;
      globalInputHelperFailed = true;
      return;
    }
  } else {
    globalInputHelperFailed = true;
    return;
  }
}

function closeDesktopActivityBucket(forcePartial = false) {
  if (!currentBucketStartMs) return;
  const nowMs = Date.now();
  const elapsedMs = nowMs - currentBucketStartMs;
  const BUCKET_MS = 15000;
  if (elapsedMs >= BUCKET_MS) {
    const completed = Math.floor(elapsedMs / BUCKET_MS);
    pendingDesktopActivity.totalBuckets += completed;
    if (currentBucketHasActivity) {
      pendingDesktopActivity.activeBuckets += 1;
    }
    currentBucketStartMs += completed * BUCKET_MS;
    currentBucketHasActivity = false;
  } else if (forcePartial && (elapsedMs >= 1000 || currentBucketHasActivity)) {
    pendingDesktopActivity.totalBuckets += 1;
    if (currentBucketHasActivity) {
      pendingDesktopActivity.activeBuckets += 1;
    }
    currentBucketStartMs = 0;
    currentBucketHasActivity = false;
  }
}

function stopDesktopActivityMonitor() {
  if (activityPollInterval) {
    clearInterval(activityPollInterval);
    activityPollInterval = null;
  }
  stopGlobalInputHelper();
  lastCursorPoint = null;
  lastDesktopInputMs = 0;
  currentBucketStartMs = 0;
  currentBucketHasActivity = false;
  pendingDesktopActivity = {
    mouseMoves: 0,
    mouseDistancePx: 0,
    mouseClicks: 0,
    keyPresses: 0,
    activeSeconds: 0,
    activeBuckets: 0,
    totalBuckets: 0,
  };
}

function flushDesktopActivity(forceClosePartialBucket = false) {
  if (forceClosePartialBucket) {
    closeDesktopActivityBucket(true);
  }
  const hasDelta =
    pendingDesktopActivity.mouseMoves > 0 ||
    pendingDesktopActivity.mouseDistancePx > 0 ||
    pendingDesktopActivity.mouseClicks > 0 ||
    pendingDesktopActivity.keyPresses > 0 ||
    pendingDesktopActivity.activeSeconds > 0 ||
    pendingDesktopActivity.activeBuckets > 0 ||
    pendingDesktopActivity.totalBuckets > 0;
  if (!hasDelta) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    const payload = {
      ...pendingDesktopActivity,
      globalMouseActive: Boolean(globalMouseTrackingActive || activityPollInterval),
      displayCount: getConnectedDisplayCount(),
    };
    // Only report globalClicksKeysActive once confirmed active OR confirmed failed
    // (avoid prematurely downgrading to WINDOW ONLY while the helper starts up).
    if (globalClicksKeysActive) {
      payload.globalClicksKeysActive = true;
    } else if (globalInputHelperFailed) {
      payload.globalClicksKeysActive = false;
    }
    mainWindow.webContents.send('cadence:activity-delta', payload);
  }
  pendingDesktopActivity = {
    mouseMoves: 0,
    mouseDistancePx: 0,
    mouseClicks: 0,
    keyPresses: 0,
    activeSeconds: 0,
    activeBuckets: 0,
    totalBuckets: 0,
  };
  lastActivityFlushMs = Date.now();
}

function syncDesktopActivityMonitor() {
  const shouldTrack = Boolean(latestTimerState.active && !latestTimerState.isPaused);
  if (!shouldTrack) {
    flushDesktopActivity(true);
    stopDesktopActivityMonitor();
    return;
  }

  // Ensure OS-wide multi-display cursor, click & keypress helper is running across ALL connected displays
  startGlobalInputHelper();

  if (activityPollInterval) return;

  try {
    lastCursorPoint = screen.getCursorScreenPoint();
  } catch {
    lastCursorPoint = null;
  }
  lastActivityFlushMs = Date.now();
  lastActiveTickSec = Math.floor(Date.now() / 1000);
  currentBucketStartMs = Date.now();
  currentBucketHasActivity = false;
  lastDesktopInputMs = 0;

  // Notify renderer immediately that desktop multi-display cursor monitoring is active
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cadence:activity-delta', {
      mouseMoves: 0,
      mouseDistancePx: 0,
      mouseClicks: 0,
      keyPresses: 0,
      activeSeconds: 0,
      globalMouseActive: true,
      ...(globalClicksKeysActive ? { globalClicksKeysActive: true } : {}),
      displayCount: getConnectedDisplayCount(),
    });
  }

  // Track cursor movement & active seconds across the ENTIRE multi-display virtual desktop (1, 2, 3+ displays)
  // regardless of which display or window is currently focused.
  activityPollInterval = setInterval(() => {
    if (!latestTimerState.active || latestTimerState.isPaused) {
      flushDesktopActivity(true);
      stopDesktopActivityMonitor();
      return;
    }

    try {
      // When native Win32 GetCursorPos tracking is active in the helper, let it handle physical
      // multi-monitor cursor distance & move counts without double-counting. Otherwise poll Electron screen API.
      if (!globalMouseTrackingActive) {
        const pt = screen.getCursorScreenPoint();
        if (lastCursorPoint) {
          const dist = Math.hypot(pt.x - lastCursorPoint.x, pt.y - lastCursorPoint.y);
          // Ignore tiny jitter (<4px) and artificial jumps from monitor plug/unplug (>12000px per 200ms)
          if (dist >= 4 && dist <= 12000) {
            pendingDesktopActivity.mouseMoves += 1;
            pendingDesktopActivity.mouseDistancePx += Math.round(dist);
            currentBucketHasActivity = true;
            lastDesktopInputMs = Date.now();
          }
        }
        lastCursorPoint = pt;
      }

      // Track active engagement seconds system-wide across all displays & input devices
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec > lastActiveTickSec) {
        let idleSecs = 999;
        try {
          idleSecs = powerMonitor.getSystemIdleTime();
        } catch {
          idleSecs = 999;
        }
        const recentHelperInput = Date.now() - lastDesktopInputMs <= 3000;
        if (idleSecs <= 2 || recentHelperInput) {
          pendingDesktopActivity.activeSeconds += Math.min(3, nowSec - lastActiveTickSec);
          currentBucketHasActivity = true;
        }
        lastActiveTickSec = nowSec;
      }

      // Roll 15-second concentration buckets
      closeDesktopActivityBucket(false);
    } catch {
      // Ignore transient OS display query errors
    }

    if (Date.now() - lastActivityFlushMs >= 1500) {
      flushDesktopActivity(false);
    }
  }, 300);
}

function getEffectiveSystemIdleSeconds() {
  const nowMs = Date.now();
  if (lastRealSystemActivityMs === 0) {
    lastRealSystemActivityMs = nowMs;
  }

  let osIdleSecs = 0;
  try {
    osIdleSecs = Math.max(0, Math.floor(powerMonitor.getSystemIdleTime()));
  } catch {
    osIdleSecs = 0;
  }

  if (osIdleSecs < 2) {
    lastRealSystemActivityMs = nowMs;
  }

  // Detect cursor movement across all monitors even if an elevated window obscures GetLastInputInfo
  try {
    const pt = screen.getCursorScreenPoint();
    if (lastIdleCursorPoint) {
      const dist = Math.hypot(pt.x - lastIdleCursorPoint.x, pt.y - lastIdleCursorPoint.y);
      if (dist >= 3 && dist <= 5000) {
        lastRealSystemActivityMs = nowMs;
      }
    }
    lastIdleCursorPoint = pt;
  } catch {
    // Ignore transient display query errors
  }

  // Incorporate clicks/keypresses from global input helper
  if (lastDesktopInputMs > lastRealSystemActivityMs) {
    lastRealSystemActivityMs = lastDesktopInputMs;
  }

  const trackedIdleSecs = Math.max(0, Math.floor((nowMs - lastRealSystemActivityMs) / 1000));
  // Taking the minimum ensures that if ANY sensor sees mouse/keyboard activity, we NEVER falsely pause
  return Math.min(osIdleSecs, trackedIdleSecs);
}

function sendSystemIdleState(idleSeconds, reason = 'poll') {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const safeSecs = Math.max(0, Math.floor(Number(idleSeconds) || 0));
  const isIdle = safeSecs >= 60;
  // Emit whenever idle status changes, when actively waking up (<2s), or once per second near threshold
  const prev = lastEmittedIdleState;
  const shouldEmit =
    !prev ||
    prev.isIdle !== isIdle ||
    reason !== 'poll' ||
    (isIdle && safeSecs >= 60) ||
    (!isIdle && safeSecs < 2 && prev.idleSeconds >= 2);
  if (!shouldEmit) return;
  lastEmittedIdleState = { idleSeconds: safeSecs, isIdle };
  mainWindow.webContents.send('cadence:system-idle-change', {
    idleSeconds: safeSecs,
    isIdle,
    reason,
  });
}

function stopSystemIdleMonitor() {
  if (systemIdlePollInterval) {
    clearInterval(systemIdlePollInterval);
    systemIdlePollInterval = null;
  }
  lastIdleCursorPoint = null;
  lastEmittedIdleState = null;
}

function startSystemIdleMonitor(resetClock = false) {
  const now = Date.now();
  if (resetClock || lastRealSystemActivityMs === 0) {
    lastRealSystemActivityMs = now;
    lastEmittedIdleState = null;
    try {
      lastIdleCursorPoint = screen.getCursorScreenPoint();
    } catch {
      lastIdleCursorPoint = null;
    }
  }

  if (systemIdlePollInterval) return;

  // Poll every 1 second across ALL Windows/macOS apps (including elevated Admin CAD/BIM tools).
  systemIdlePollInterval = setInterval(() => {
    if (!latestTimerState.active) {
      stopSystemIdleMonitor();
      return;
    }

    const effectiveIdleSecs = getEffectiveSystemIdleSeconds();
    sendSystemIdleState(effectiveIdleSecs, 'poll');
  }, 1000);
}

// ============================================================================
// FULL-DISPLAY MULTI-MONITOR WINDOW SCANNER (NON-BLOCKING ASYNC 4s POLL)
// ============================================================================
const DISPLAY_SCAN_INTERVAL_MS = 4000;
const DISPLAY_SCAN_TIMEOUT_MS = 1500;
const DISPLAY_SCAN_MAX_BUFFER = 512 * 1024;

function parseDisplayScannerOutput(rawOutput) {
  const text = String(rawOutput || '').trim();
  if (!text) return null;
  // Scan lines from bottom in case PowerShell printed any benign preamble
  const lines = text.split(/\r?\n/).reverse();
  for (const rawLine of lines) {
    const line = rawLine.trim();
    if (!line || !line.startsWith('{')) continue;
    try {
      const parsed = JSON.parse(line);
      if (!parsed || !Array.isArray(parsed.visibleWindows)) continue;
      const visibleWindows = parsed.visibleWindows
        .filter((w) => w && typeof w.title === 'string' && w.title.trim())
        .slice(0, 80)
        .map((w) => ({
          title: String(w.title || '').trim().slice(0, 220),
          appName: String(w.appName || '').trim().slice(0, 80),
          isFocused: Boolean(w.isFocused),
          isMinimized: Boolean(w.isMinimized),
        }));
      const focusedWindow =
        parsed.focusedWindow &&
        typeof parsed.focusedWindow.title === 'string' &&
        parsed.focusedWindow.title.trim()
          ? {
              title: String(parsed.focusedWindow.title || '').trim().slice(0, 220),
              appName: String(parsed.focusedWindow.appName || '').trim().slice(0, 80),
              isFocused: true,
            }
          : visibleWindows.find((w) => w.isFocused) || null;
      return { focusedWindow, visibleWindows };
    } catch {
      // Keep scanning previous lines
    }
  }
  return null;
}

function getWindowsScannerExePath() {
  if (scannerHelperExePath) return scannerHelperExePath;
  try {
    scannerHelperExePath = path.join(app.getPath('userData'), 'cadence-display-scan-v3.exe');
  } catch {
    scannerHelperExePath = path.join(app.getPath('temp'), 'cadence-display-scan-v3.exe');
  }
  return scannerHelperExePath;
}

function ensureWindowsScannerHelperCompiled() {
  if (process.platform !== 'win32') return;
  if (isScannerHelperCompiling || scannerHelperCompileFailed) return;

  const exePath = getWindowsScannerExePath();
  fs.promises
    .access(exePath, fs.constants.F_OK)
    .then(() => {
      // Already compiled and cached on disk
    })
    .catch(() => {
      if (isScannerHelperCompiling || scannerHelperCompileFailed) return;
      isScannerHelperCompiling = true;

      // Tiny standalone .NET console helper compiled ONCE asynchronously so every 4s scan
      // finishes in ~25ms via async execFile with strict 1500ms timeout and zero PowerShell lag.
      const csharpSource = `
using System;
using System.Collections.Generic;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Text;

public static class Program {
    private delegate bool EnumWindowsProc(IntPtr hWnd, IntPtr lParam);

    [StructLayout(LayoutKind.Sequential)]
    private struct RECT {
        public int Left;
        public int Top;
        public int Right;
        public int Bottom;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct POINT {
        public int X;
        public int Y;
    }

    [StructLayout(LayoutKind.Sequential)]
    private struct WINDOWPLACEMENT {
        public int length;
        public int flags;
        public int showCmd;
        public POINT ptMinPosition;
        public POINT ptMaxPosition;
        public RECT rcNormalPosition;
    }

    [DllImport("user32.dll")]
    private static extern bool EnumWindows(EnumWindowsProc lpEnumFunc, IntPtr lParam);

    [DllImport("user32.dll")]
    private static extern bool IsWindowVisible(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern bool IsIconic(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern IntPtr GetForegroundWindow();

    [DllImport("user32.dll")]
    private static extern IntPtr GetAncestor(IntPtr hWnd, uint gaFlags);

    [DllImport("user32.dll")]
    private static extern bool GetWindowPlacement(IntPtr hWnd, ref WINDOWPLACEMENT lpwndpl);

    [DllImport("user32.dll", CharSet = CharSet.Unicode)]
    private static extern int GetWindowText(IntPtr hWnd, StringBuilder lpString, int nMaxCount);

    [DllImport("user32.dll")]
    private static extern int GetWindowTextLength(IntPtr hWnd);

    [DllImport("user32.dll")]
    private static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);

    [DllImport("user32.dll")]
    private static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);

    [DllImport("dwmapi.dll")]
    private static extern int DwmGetWindowAttribute(IntPtr hwnd, int dwAttribute, out int pvAttribute, int cbAttribute);

    private const int DWMWA_CLOAKED = 14;
    private const int SW_SHOWMINIMIZED = 2;
    private const uint GA_ROOTOWNER = 3;

    private static string Esc(string s) {
        if (string.IsNullOrEmpty(s)) return "";
        StringBuilder sb = new StringBuilder(s.Length + 8);
        for (int i = 0; i < s.Length; i++) {
            char c = s[i];
            if (c == '\\\\') sb.Append("\\\\\\\\");
            else if (c == '"') sb.Append("\\\\\\"");
            else if (c == '\\r' || c == '\\n' || c == '\\t') sb.Append(' ');
            else if (c >= 32) sb.Append(c);
        }
        return sb.ToString();
    }

    private static string ReadTitle(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return "";
        int len = GetWindowTextLength(hWnd);
        if (len <= 0) return "";
        StringBuilder sb = new StringBuilder(len + 1);
        GetWindowText(hWnd, sb, sb.Capacity);
        return sb.ToString().Trim();
    }

    private static string GetProcName(uint pid, Dictionary<uint, string> cache) {
        string name;
        if (cache.TryGetValue(pid, out name)) return name;
        try {
            using (Process p = Process.GetProcessById((int)pid)) {
                name = p.ProcessName ?? "";
            }
        } catch {
            name = "";
        }
        cache[pid] = name;
        return name;
    }

    private static bool IsMeetingAppOrTitle(string lowerTitle, string lowerApp) {
        if (lowerApp == "ms-teams" || lowerApp == "msteams" || lowerApp == "teams" ||
            lowerApp == "zoom" || lowerApp == "cpthost") {
            return true;
        }
        if (lowerTitle.Contains("microsoft teams") ||
            lowerTitle.Contains("zoom meeting") ||
            lowerTitle.Contains("zoom webinar") ||
            lowerTitle.Contains("meeting compact view") ||
            lowerTitle.Contains("call with ") ||
            lowerTitle.Contains("meeting with ") ||
            lowerTitle.Contains("meet - ")) {
            return true;
        }
        return false;
    }

    private static bool IsOnlyMinimized(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return false;
        if (IsIconic(hWnd)) return true;
        WINDOWPLACEMENT wp = new WINDOWPLACEMENT();
        wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
        if (GetWindowPlacement(hWnd, ref wp) && wp.showCmd == SW_SHOWMINIMIZED) {
            return true;
        }
        RECT rect;
        if (GetWindowRect(hWnd, out rect) && rect.Left <= -30000 && rect.Top <= -30000) {
            return true;
        }
        return false;
    }

    private static bool IsMinimizedOrHidden(IntPtr hWnd) {
        if (hWnd == IntPtr.Zero) return true;
        if (!IsWindowVisible(hWnd) || IsIconic(hWnd)) return true;

        WINDOWPLACEMENT wp = new WINDOWPLACEMENT();
        wp.length = Marshal.SizeOf(typeof(WINDOWPLACEMENT));
        if (GetWindowPlacement(hWnd, ref wp) && wp.showCmd == SW_SHOWMINIMIZED) {
            return true;
        }

        int cloaked = 0;
        try {
            if (DwmGetWindowAttribute(hWnd, DWMWA_CLOAKED, out cloaked, sizeof(int)) == 0 && cloaked != 0) {
                return true;
            }
        } catch { }

        RECT rect;
        if (!GetWindowRect(hWnd, out rect)) return true;
        int w = rect.Right - rect.Left;
        int h = rect.Bottom - rect.Top;
        if (w < 60 || (h < 24 || (h < 40 && w < 100))) return true;
        if (rect.Left <= -30000 && rect.Top <= -30000) return true;
        return false;
    }

    private static bool IsIgnoredSystemWindow(string title, string lowerApp, uint pid, int parentPid) {
        if ((int)pid == parentPid) return true;
        if (lowerApp == "cadence") return true;
        if (string.IsNullOrEmpty(title)) return true;
        if (title == "Program Manager" || title == "Windows Input Experience" || title == "Task Switching") return true;
        return false;
    }

    public static void Main(string[] args) {
        int parentPid = 0;
        if (args != null && args.Length > 0) {
            int.TryParse(args[0], out parentPid);
        }

        Dictionary<uint, string> procCache = new Dictionary<uint, string>();
        List<string> items = new List<string>();
        string focusedJson = "null";

        // 1) Inspect the active foreground window FIRST (including root owner title for CAD/BIM dialogs)
        IntPtr fg = GetForegroundWindow();
        IntPtr fgRoot = fg != IntPtr.Zero ? GetAncestor(fg, GA_ROOTOWNER) : IntPtr.Zero;
        if (fg != IntPtr.Zero && !IsMinimizedOrHidden(fg)) {
            uint fgPid = 0;
            GetWindowThreadProcessId(fg, out fgPid);
            string fgApp = GetProcName(fgPid, procCache);
            string fgLowerApp = fgApp.ToLowerInvariant();
            string fgTitle = ReadTitle(fg);
            string rootTitle = (fgRoot != IntPtr.Zero && fgRoot != fg && !IsMinimizedOrHidden(fgRoot))
                ? ReadTitle(fgRoot)
                : "";
            string combinedFgTitle = fgTitle;
            if (!string.IsNullOrEmpty(rootTitle)) {
                if (string.IsNullOrEmpty(combinedFgTitle)) {
                    combinedFgTitle = rootTitle;
                } else if (combinedFgTitle.IndexOf(rootTitle, StringComparison.OrdinalIgnoreCase) < 0 &&
                           rootTitle.IndexOf(combinedFgTitle, StringComparison.OrdinalIgnoreCase) < 0) {
                    combinedFgTitle = combinedFgTitle + " - " + rootTitle;
                } else if (rootTitle.Length > combinedFgTitle.Length) {
                    combinedFgTitle = rootTitle;
                }
            }
            if (!IsIgnoredSystemWindow(combinedFgTitle, fgLowerApp, fgPid, parentPid)) {
                focusedJson = "{\\"title\\":\\"" + Esc(combinedFgTitle) + "\\",\\"appName\\":\\"" + Esc(fgApp) + "\\",\\"isFocused\\":true,\\"isMinimized\\":false}";
            }
        }

        // 2) Enumerate visible top-level windows in Z-order, PLUS minimized meeting app windows
        //    (flagged isMinimized:true so Auto-Time Tracker ignores them while Meeting Minutes still sees active calls)
        EnumWindows((hWnd, lParam) => {
            string title = ReadTitle(hWnd);
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            string appName = GetProcName(pid, procCache);
            string lowerApp = appName.ToLowerInvariant();
            if (IsIgnoredSystemWindow(title, lowerApp, pid, parentPid)) return true;

            bool isMinimized = false;
            if (IsMinimizedOrHidden(hWnd)) {
                if (IsWindowVisible(hWnd) && IsOnlyMinimized(hWnd) && IsMeetingAppOrTitle(title.ToLowerInvariant(), lowerApp)) {
                    isMinimized = true;
                } else {
                    return true;
                }
            }

            bool isFocused = !isMinimized && (hWnd == fg || (fgRoot != IntPtr.Zero && hWnd == fgRoot));
            string entryJson = "{\\"title\\":\\"" + Esc(title) + "\\",\\"appName\\":\\"" + Esc(appName) + "\\",\\"isFocused\\":" + (isFocused ? "true" : "false") + ",\\"isMinimized\\":" + (isMinimized ? "true" : "false") + "}";
            items.Add(entryJson);
            if (isFocused && focusedJson == "null") {
                focusedJson = "{\\"title\\":\\"" + Esc(title) + "\\",\\"appName\\":\\"" + Esc(appName) + "\\",\\"isFocused\\":true,\\"isMinimized\\":false}";
            }
            return items.Count < 80;
        }, IntPtr.Zero);

        Console.Out.WriteLine("{\\"focusedWindow\\":" + focusedJson + ",\\"visibleWindows\\":[" + string.Join(",", items) + "]}");
    }
}
`;
      const escapedOutPath = exePath.replace(/'/g, "''");
      const psCompileScript = `
$ErrorActionPreference = 'Stop'
$code = @'
${csharpSource}
'@
Add-Type -TypeDefinition $code -Language CSharp -OutputAssembly '${escapedOutPath}' -OutputType ConsoleApplication
`;
      const encoded = Buffer.from(psCompileScript, 'utf16le').toString('base64');
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-EncodedCommand',
          encoded,
        ],
        {
          windowsHide: true,
          timeout: 15000,
          maxBuffer: 256 * 1024,
        },
        (err) => {
          isScannerHelperCompiling = false;
          if (err) {
            scannerHelperCompileFailed = true;
          }
        }
      );
    });
}

function buildWindowsFallbackPsArgs(parentPid) {
  // Lightweight pure-.NET fallback if cached exe is not ready yet (no Add-Type compilation)
  const script = `$p=[System.Diagnostics.Process]::GetProcesses()|Where-Object{$_.Id -ne ${parentPid} -and $_.ProcessName -ne 'Cadence' -and $_.MainWindowHandle -ne 0 -and -not [string]::IsNullOrWhiteSpace($_.MainWindowTitle)}|Select-Object -First 40 @{N='title';E={$_.MainWindowTitle.Trim()}},@{N='appName';E={$_.ProcessName}},@{N='isFocused';E={$false}};@{focusedWindow=$null;visibleWindows=@($p)}|ConvertTo-Json -Compress -Depth 3`;
  const encoded = Buffer.from(script, 'utf16le').toString('base64');
  return [
    '-NoProfile',
    '-NonInteractive',
    '-ExecutionPolicy',
    'Bypass',
    '-WindowStyle',
    'Hidden',
    '-EncodedCommand',
    encoded,
  ];
}

function buildMacOsScanScript(parentPid) {
  return `
ObjC.import('CoreGraphics');
ObjC.import('Foundation');
ObjC.import('AppKit');

var parentPid = ${parentPid};
var OPTS = (1 << 0) | (1 << 4);
var frontPid = -1;
try {
  var frontApp = $.NSWorkspace.sharedWorkspace.frontmostApplication;
  if (frontApp && !frontApp.isNil()) {
    frontPid = Number(frontApp.processIdentifier);
  }
} catch (e) {}

var visibleWindows = [];
var focusedWindow = null;

try {
  var rawList = ObjC.deepUnwrap($.CGWindowListCopyWindowInfo(OPTS, 0)) || [];
  for (var i = 0; i < rawList.length; i++) {
    var w = rawList[i];
    if (!w) continue;
    if (Number(w.kCGWindowLayer || 0) !== 0) continue;
    if (w.kCGWindowIsOnscreen === false || Number(w.kCGWindowIsOnscreen) === 0) continue;
    var bounds = w.kCGWindowBounds;
    if (bounds && (Number(bounds.Width || 0) < 60 || Number(bounds.Height || 0) < 40)) continue;
    var pid = Number(w.kCGWindowOwnerPID || 0);
    if (pid === parentPid) continue;
    var appName = String(w.kCGWindowOwnerName || '').trim();
    var title = String(w.kCGWindowName || '').trim() || appName;
    if (!title) continue;
    var lowerApp = appName.toLowerCase();
    if (lowerApp === 'cadence' || lowerApp === 'electron') continue;
    var isFocused = (pid === frontPid && !focusedWindow);
    var item = { title: title, appName: appName, isFocused: isFocused };
    visibleWindows.push(item);
    if (isFocused) focusedWindow = item;
    if (visibleWindows.length >= 60) break;
  }
} catch (e) {}

JSON.stringify({ focusedWindow: focusedWindow, visibleWindows: visibleWindows });
`;
}

function emitDisplayContext(overrideIdleSeconds) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  const idleSeconds =
    typeof overrideIdleSeconds === 'number'
      ? Math.max(0, Math.floor(overrideIdleSeconds))
      : getEffectiveSystemIdleSeconds();
  mainWindow.webContents.send('cadence:display-context-update', {
    focusedWindow: latestDisplaySnapshot.focusedWindow,
    visibleWindows: latestDisplaySnapshot.visibleWindows,
    idleSeconds,
    isIdle: idleSeconds >= 60,
    timestampMs: Date.now(),
  });
}

function runAsyncDisplayScan() {
  if (!shouldRunDisplayContextMonitor()) return;
  if (!mainWindow || mainWindow.isDestroyed()) return;
  // Strict overlap lock: never launch a new scan while a previous scan is still running
  if (isDisplayScanInFlight) return;

  if (process.platform === 'win32') {
    isDisplayScanInFlight = true;
    const exePath = getWindowsScannerExePath();

    fs.promises
      .access(exePath, fs.constants.F_OK)
      .then(() => {
        execFile(
          exePath,
          [String(process.pid)],
          {
            windowsHide: true,
            timeout: DISPLAY_SCAN_TIMEOUT_MS,
            maxBuffer: DISPLAY_SCAN_MAX_BUFFER,
          },
          (err, stdout) => {
            isDisplayScanInFlight = false;
            if (!err && stdout) {
              const parsed = parseDisplayScannerOutput(stdout);
              if (parsed) {
                latestDisplaySnapshot = parsed;
              }
            }
            if (shouldRunDisplayContextMonitor()) {
              emitDisplayContext();
            }
          }
        );
      })
      .catch(() => {
        // Trigger one-time async compile if not started yet, and run lightweight async fallback
        ensureWindowsScannerHelperCompiled();
        execFile(
          'powershell.exe',
          buildWindowsFallbackPsArgs(process.pid),
          {
            windowsHide: true,
            timeout: DISPLAY_SCAN_TIMEOUT_MS,
            maxBuffer: DISPLAY_SCAN_MAX_BUFFER,
          },
          (err, stdout) => {
            isDisplayScanInFlight = false;
            if (!err && stdout) {
              const parsed = parseDisplayScannerOutput(stdout);
              if (parsed) {
                latestDisplaySnapshot = parsed;
              }
            }
            if (shouldRunDisplayContextMonitor()) {
              emitDisplayContext();
            }
          }
        );
      });
    return;
  }

  if (process.platform === 'darwin') {
    isDisplayScanInFlight = true;
    execFile(
      'osascript',
      ['-l', 'JavaScript', '-e', buildMacOsScanScript(process.pid)],
      {
        timeout: DISPLAY_SCAN_TIMEOUT_MS,
        maxBuffer: DISPLAY_SCAN_MAX_BUFFER,
      },
      (err, stdout) => {
        isDisplayScanInFlight = false;
        if (!err && stdout) {
          const parsed = parseDisplayScannerOutput(stdout);
          if (parsed) {
            latestDisplaySnapshot = parsed;
          }
        }
        if (shouldRunDisplayContextMonitor()) {
          emitDisplayContext();
        }
      }
    );
    return;
  }

  // Unsupported OS fallback: emit idle status without spawning child processes
  emitDisplayContext();
}

function stopDisplayContextMonitor() {
  if (displayContextInterval) {
    clearInterval(displayContextInterval);
    displayContextInterval = null;
  }
  isDisplayScanInFlight = false;
  latestDisplaySnapshot = { focusedWindow: null, visibleWindows: [] };
}

function startDisplayContextMonitor() {
  if (!shouldRunDisplayContextMonitor()) {
    stopDisplayContextMonitor();
    return;
  }

  ensureWindowsScannerHelperCompiled();
  if (displayContextInterval) return;

  // Kick off an immediate non-blocking scan, then poll every 4 seconds
  runAsyncDisplayScan();
  displayContextInterval = setInterval(() => {
    if (!shouldRunDisplayContextMonitor()) {
      stopDisplayContextMonitor();
      return;
    }
    runAsyncDisplayScan();
  }, DISPLAY_SCAN_INTERVAL_MS);
}

function updateTrayVisualState() {
  if (!tray) return;
  const icons = ensureTrayIcons();
  const desiredMode = latestTimerState.active
    ? latestTimerState.isPaused
      ? 'paused'
      : 'recording'
    : 'idle';

  if (desiredMode === currentTrayMode) return;
  currentTrayMode = desiredMode;
  stopTrayPulse();

  if (desiredMode === 'recording') {
    trayPulseFrame = 2; // Start on bright glowing red frame immediately
    tray.setImage(icons.recordingFrames[trayPulseFrame]);
    trayPulseInterval = setInterval(() => {
      if (!tray || currentTrayMode !== 'recording') {
        stopTrayPulse();
        return;
      }
      trayPulseFrame = (trayPulseFrame + 1) % icons.recordingFrames.length;
      tray.setImage(icons.recordingFrames[trayPulseFrame]);
    }, 650);

    if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setOverlayIcon(icons.recordingFrames[2], 'Recording working hours');
      } catch {
        // Ignore on unsupported Windows shells
      }
    }
  } else if (desiredMode === 'paused') {
    tray.setImage(icons.paused);
    if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setOverlayIcon(icons.paused, 'Timer paused');
      } catch {
        // Ignore
      }
    }
  } else {
    tray.setImage(icons.idle);
    if (process.platform === 'win32' && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.setOverlayIcon(null, '');
      } catch {
        // Ignore
      }
    }
  }
}

function formatClock(totalSeconds) {
  const safe = Math.max(0, Math.floor(totalSeconds || 0));
  const hrs = Math.floor(safe / 3600);
  const mins = Math.floor((safe % 3600) / 60);
  const secs = safe % 60;
  return [hrs, mins, secs].map((n) => String(n).padStart(2, '0')).join(':');
}

const EXTERNAL_AUTH_CALLBACK_PATH = '/__cadence_auth_callback';
const EXTERNAL_AUTH_TIMEOUT_MS = 5 * 60 * 1000;
const pendingExternalAuths = new Map();

function cancelAllPendingExternalAuths(reason) {
  for (const [nonce, entry] of pendingExternalAuths.entries()) {
    pendingExternalAuths.delete(nonce);
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.devCallbackServer) {
      try {
        entry.devCallbackServer.close();
      } catch {
        // Ignore close error
      }
    }
    entry.resolve({
      ok: false,
      canceled: true,
      error: reason || 'Google sign-in was cancelled.',
    });
  }
}

function handleExternalAuthCallbackRequest(req, res, allowedCorsOrigin) {
  const headers = {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
  };
  if (allowedCorsOrigin) {
    headers['Access-Control-Allow-Origin'] = allowedCorsOrigin;
    headers['Access-Control-Allow-Methods'] = 'POST, OPTIONS';
    headers['Access-Control-Allow-Headers'] = 'Content-Type';
  }

  if (req.method === 'OPTIONS') {
    res.writeHead(204, headers);
    res.end();
    return;
  }

  if (req.method !== 'POST') {
    res.writeHead(405, headers);
    res.end(JSON.stringify({ ok: false, error: 'Method not allowed' }));
    return;
  }

  let bodyText = '';
  let bodyTooLarge = false;

  req.on('data', (chunk) => {
    if (bodyTooLarge) return;
    bodyText += chunk.toString('utf8');
    if (bodyText.length > 65536) {
      bodyTooLarge = true;
    }
  });

  req.on('end', () => {
    if (bodyTooLarge) {
      res.writeHead(413, headers);
      res.end(JSON.stringify({ ok: false, error: 'Payload too large' }));
      return;
    }

    let parsed = null;
    try {
      parsed = JSON.parse(bodyText || '{}');
    } catch {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ ok: false, error: 'Invalid JSON payload' }));
      return;
    }

    const nonce = typeof parsed?.nonce === 'string' ? parsed.nonce.trim() : '';
    const entry = nonce ? pendingExternalAuths.get(nonce) : null;
    if (!entry) {
      res.writeHead(400, headers);
      res.end(JSON.stringify({ ok: false, error: 'Invalid or expired sign-in session' }));
      return;
    }

    pendingExternalAuths.delete(nonce);
    if (entry.timer) clearTimeout(entry.timer);
    if (entry.devCallbackServer) {
      try {
        entry.devCallbackServer.close();
      } catch {
        // Ignore close error
      }
    }

    const ok = Boolean(parsed.ok);
    const idToken = typeof parsed.idToken === 'string' ? parsed.idToken.trim() : '';
    const accessToken =
      typeof parsed.accessToken === 'string' ? parsed.accessToken.trim() : '';
    const email = typeof parsed.email === 'string' ? parsed.email.trim() : '';
    const error = typeof parsed.error === 'string' ? parsed.error.trim() : '';
    const canceled = Boolean(parsed.canceled);

    res.writeHead(200, headers);
    res.end(JSON.stringify({ ok: true }));

    entry.resolve({
      ok: ok && Boolean(idToken || accessToken),
      canceled,
      idToken: idToken || undefined,
      accessToken: accessToken || undefined,
      email: email || undefined,
      error: error || undefined,
    });

    if (ok) {
      showMainWindow();
    }
  });
}

function startLocalRendererServer() {
  return new Promise((resolve, reject) => {
    const server = http.createServer((req, res) => {
      const reqUrl = (req.url || '/').split('?')[0];
      if (reqUrl === EXTERNAL_AUTH_CALLBACK_PATH) {
        handleExternalAuthCallbackRequest(req, res, '');
        return;
      }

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
          'Permissions-Policy': 'microphone=(self), display-capture=(self)',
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

function getCleanDesktopChromeUserAgent(rawUa) {
  const standardUa =
    typeof getStandardChromeUserAgent === 'function'
      ? getStandardChromeUserAgent()
      : '';
  if (standardUa && !/\bElectron\/[^\s]+/i.test(standardUa)) {
    return standardUa;
  }
  const stripped = String(rawUa || '')
    .replace(/\s*Electron\/[^\s]+/gi, '')
    .replace(/\s*Cadence\/[^\s]+/gi, '')
    .replace(/\s{2,}/g, ' ')
    .trim();
  return (
    stripped ||
    'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/134.0.0.0 Safari/537.36'
  );
}

function isGoogleOrFirebaseAuthUrl(url) {
  if (!url || url === 'about:blank') return true;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.endsWith('.accounts.google.com') ||
      host === 'google.com' ||
      host.endsWith('.google.com') ||
      host === 'firebaseapp.com' ||
      host.endsWith('.firebaseapp.com') ||
      host === 'googleapis.com' ||
      host.endsWith('.googleapis.com') ||
      host === 'web.app' ||
      host.endsWith('.web.app')
    );
  } catch {
    return false;
  }
}

function isAllowedAuthPopup(url) {
  if (!url || url === 'about:blank') return true;
  if (isGoogleOrFirebaseAuthUrl(url)) return true;
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    return host === 'localhost' || host === '127.0.0.1';
  } catch {
    return false;
  }
}

function attachAuthPopupHandlers(targetWebContents) {
  if (!targetWebContents || targetWebContents.isDestroyed()) return;

  targetWebContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      const targetSession = targetWebContents.session || session.defaultSession;
      if (targetSession) {
        configureSessionForGoogleAuth(targetSession);
      }
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
            session: targetSession,
            contextIsolation: true,
            nodeIntegration: false,
            sandbox: true,
          },
        },
      };
    }
    void shell.openExternal(url);
    return { action: 'deny' };
  });

  targetWebContents.on('did-create-window', (childWindow) => {
    if (!childWindow || childWindow.isDestroyed()) return;
    const cleanUa = getCleanDesktopChromeUserAgent(
      childWindow.webContents.getUserAgent()
    );
    childWindow.webContents.setUserAgent(cleanUa);
    if (childWindow.webContents.session) {
      configureSessionForGoogleAuth(childWindow.webContents.session);
    }
    attachAuthPopupHandlers(childWindow.webContents);
  });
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

  const display =
    mainWindow && !mainWindow.isDestroyed()
      ? screen.getDisplayMatching(mainWindow.getBounds())
      : screen.getPrimaryDisplay();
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
  attachContextMenuHandler(miniWindow.webContents);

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
  const miniOpen = Boolean(miniWindow && !miniWindow.isDestroyed());
  const clockStr = formatClock(latestTimerState.elapsedSeconds);
  const tooltip = isRunning
    ? `Cadence — ${isPaused ? 'Paused ' : ''}${clockStr} · ${latestTimerState.projectName}`
    : 'Cadence — Working Hours & Focus Watch';

  tray.setToolTip(tooltip);
  if (process.platform === 'darwin') {
    tray.setTitle(isRunning ? ` ${clockStr}` : '');
  }

  // Throttle native OS context menu rebuilds to state transitions or every 15s (never every 1s)
  const menuBucket = isRunning ? Math.floor((latestTimerState.elapsedSeconds || 0) / 15) : 0;
  const menuSignature = `${isRunning}|${isPaused}|${miniOpen}|${latestTimerState.projectName}|${menuBucket}`;
  if (menuSignature === lastTrayMenuSignature) return;
  lastTrayMenuSignature = menuSignature;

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
      label: miniOpen ? 'Hide Floating Mini-Timer' : 'Show Floating Mini-Timer',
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
        if (latestTimerState.active && mainWindow && !mainWindow.isDestroyed()) {
          stopTimerAndFinalizeClose('quit');
          return;
        }
        app.quit();
      },
    }
  );

  tray.setContextMenu(Menu.buildFromTemplate(menuTemplate));
}

function createTray() {
  const icons = ensureTrayIcons();
  tray = new Tray(icons.idle);
  currentTrayMode = 'idle';
  tray.on('click', () => showMainWindow());
  updateTrayVisualState();
  refreshTrayMenu();
}

function stopTimerAndFinalizeClose(mode = 'close') {
  const finishClose = () => {
    isStoppingTimerForClose = false;
    allowCloseAfterTimerStop = true;
    latestTimerState = {
      ...latestTimerState,
      active: false,
      isPaused: false,
      elapsedSeconds: 0,
    };
    updateTrayVisualState();
    refreshTrayMenu();
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.close();
    }
    if (mode === 'quit' || isQuitting) {
      isQuitting = true;
      app.quit();
      return;
    }
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.close();
    } else {
      app.quit();
    }
  };

  if (!latestTimerState.active || !mainWindow || mainWindow.isDestroyed()) {
    finishClose();
    return;
  }

  if (isStoppingTimerForClose) {
    return;
  }
  isStoppingTimerForClose = true;

  let settled = false;
  const finalizeOnce = () => {
    if (settled) return;
    settled = true;
    clearTimeout(timeoutId);
    ipcMain.removeListener('cadence:app-closing-ready', finalizeOnce);
    finishClose();
  };

  const timeoutId = setTimeout(finalizeOnce, 2500);
  ipcMain.once('cadence:app-closing-ready', finalizeOnce);

  try {
    mainWindow.webContents.send('cadence:app-closing-stop-timer');
  } catch {
    finalizeOnce();
  }
}

function attachContextMenuHandler(webContents) {
  if (!webContents) return;
  webContents.on('context-menu', (_event, params) => {
    const template = [];
    if (params.isEditable) {
      template.push(
        { label: 'Cut', role: 'cut', enabled: Boolean(params.editFlags?.canCut) },
        { label: 'Copy', role: 'copy', enabled: Boolean(params.editFlags?.canCopy) },
        { label: 'Paste', role: 'paste', enabled: Boolean(params.editFlags?.canPaste) },
        { type: 'separator' },
        { label: 'Select All', role: 'selectAll', enabled: Boolean(params.editFlags?.canSelectAll) }
      );
    } else if (params.selectionText && params.selectionText.trim().length > 0) {
      template.push(
        { label: 'Copy', role: 'copy', enabled: Boolean(params.editFlags?.canCopy) },
        { label: 'Select All', role: 'selectAll', enabled: Boolean(params.editFlags?.canSelectAll) }
      );
    }
    if (template.length === 0) return;
    const ownerWindow = BrowserWindow.fromWebContents(webContents) || undefined;
    Menu.buildFromTemplate(template).popup({ window: ownerWindow });
  });
}

function createMainWindow() {
  const windowIcon = fs.existsSync(ICON_PATH) ? ICON_PATH : ensureTrayIcons().idle;
  const workArea = screen.getPrimaryDisplay().workAreaSize;
  const maxW = Math.max(960, workArea.width - 24);
  const maxH = Math.max(540, workArea.height - 24);
  // Default to an exact 16:9 window (1600x900), scaled proportionally in 16:9 on smaller displays
  let width = 1600;
  let height = 900;
  if (width > maxW || height > maxH) {
    const scale = Math.min(maxW / 16, maxH / 9);
    width = Math.max(960, Math.round(scale * 16));
    height = Math.max(540, Math.round(scale * 9));
  }

  mainWindow = new BrowserWindow({
    width,
    height,
    minWidth: 960,
    minHeight: 540,
    center: true,
    title: 'Cadence',
    icon: windowIcon,
    backgroundColor: '#020617',
    autoHideMenuBar: true,
    webPreferences: {
      preload: path.join(__dirname, 'preload.cjs'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  if (process.platform !== 'darwin') {
    mainWindow.setMenuBarVisibility(false);
  }

  mainWindow.webContents.setUserAgent(
    getCleanDesktopChromeUserAgent(mainWindow.webContents.getUserAgent())
  );
  if (mainWindow.webContents.session) {
    configureSessionForGoogleAuth(mainWindow.webContents.session);
  }

  attachAuthPopupHandlers(mainWindow.webContents);
  attachContextMenuHandler(mainWindow.webContents);

  mainWindow.on('close', (event) => {
    // Automatically stop and save any running device timer when the app is closed
    if (!allowCloseAfterTimerStop && latestTimerState.active) {
      event.preventDefault();
      stopTimerAndFinalizeClose(isQuitting ? 'quit' : 'close');
      return;
    }
    if (miniWindow && !miniWindow.isDestroyed()) {
      miniWindow.close();
    }
  });

  mainWindow.on('focus', () => {
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cadence:window-focus', {
        deviceId: DEVICE_ID,
        timestampMs: Date.now(),
      });
    }
  });

  mainWindow.on('closed', () => {
    mainWindow = null;
  });

  const targetUrl = process.env.CADENCE_DEV_URL || appUrl;
  void mainWindow.loadURL(targetUrl);
}

// ============================================================================
// ASYNC 5-SECOND DESKTOP PC vs. LAPTOP POWER TELEMETRY
// ============================================================================

function sampleCpuLoadPercent() {
  try {
    const cpus = os.cpus();
    if (!cpus || cpus.length === 0) return 0;
    let idle = 0;
    let total = 0;
    for (const cpu of cpus) {
      const t = cpu.times;
      idle += t.idle;
      total += t.user + t.nice + t.sys + t.idle + t.irq;
    }
    const prev = lastCpuSample;
    lastCpuSample = { idle, total };
    if (!prev || total <= prev.total) {
      return 0;
    }
    const idleDelta = Math.max(0, idle - prev.idle);
    const totalDelta = Math.max(1, total - prev.total);
    const busyPct = ((totalDelta - idleDelta) / totalDelta) * 100;
    return Math.round(Math.min(100, Math.max(0, busyPct)) * 10) / 10;
  } catch {
    return 0;
  }
}

const WIN_POWER_PROBE_SCRIPT = `
$ErrorActionPreference = 'SilentlyContinue'
$res = [ordered]@{
  hasBattery = $false
  powerOnline = $true
  charging = $false
  discharging = $false
  dischargeRateMw = $null
  chargeRateMw = $null
  batteryPercent = $null
  hwSource = $null
  cpuPackageWatts = $null
  gpuPowerWatts = $null
}
try {
  $bs = Get-CimInstance -Namespace root\\wmi -ClassName BatteryStatus -ErrorAction Stop | Select-Object -First 1
  if ($null -ne $bs) {
    $res.hasBattery = $true
    $res.powerOnline = [bool]$bs.PowerOnline
    $res.charging = [bool]$bs.Charging
    $res.discharging = [bool]$bs.Discharging
    if ($bs.DischargeRate -gt 0 -and $bs.DischargeRate -lt 500000) {
      $res.dischargeRateMw = [double]$bs.DischargeRate
    }
    if ($bs.ChargeRate -gt 0 -and $bs.ChargeRate -lt 500000) {
      $res.chargeRateMw = [double]$bs.ChargeRate
    }
  }
} catch {}
if ($res.hasBattery) {
  try {
    $wb = Get-CimInstance -ClassName Win32_Battery -ErrorAction Stop | Select-Object -First 1
    if ($null -ne $wb -and $null -ne $wb.EstimatedChargeRemaining) {
      $res.batteryPercent = [int]$wb.EstimatedChargeRemaining
    }
  } catch {}
} else {
  foreach ($ns in @('root\\LibreHardwareMonitor', 'root\\OpenHardwareMonitor')) {
    try {
      $sensors = Get-CimInstance -Namespace $ns -ClassName Sensor -Filter "SensorType='Power'" -ErrorAction Stop
      if ($null -ne $sensors) {
        $cpu = $sensors | Where-Object { $_.Name -like '*CPU Package*' -or $_.Name -eq 'Package' } | Select-Object -First 1
        $gpu = $sensors | Where-Object { $_.Name -like '*GPU Power*' -or $_.Name -like '*GPU Package*' -or $_.Name -like '*GPU Total*' } | Select-Object -First 1
        if ($null -ne $cpu -and $cpu.Value -gt 0) {
          $res.cpuPackageWatts = [double]$cpu.Value
        }
        if ($null -ne $gpu -and $gpu.Value -gt 0) {
          $res.gpuPowerWatts = [double]$gpu.Value
        }
        if ($null -ne $res.cpuPackageWatts -or $null -ne $res.gpuPowerWatts) {
          $res.hwSource = if ($ns -eq 'root\\LibreHardwareMonitor') { 'libre_hw_mon' } else { 'open_hw_mon' }
          break
        }
      }
    } catch {}
  }
}
$res | ConvertTo-Json -Compress
`.trim();

function probeWindowsPowerAsync() {
  return new Promise((resolve) => {
    if (process.platform !== 'win32') {
      resolve(null);
      return;
    }
    try {
      execFile(
        'powershell.exe',
        [
          '-NoProfile',
          '-NonInteractive',
          '-ExecutionPolicy',
          'Bypass',
          '-WindowStyle',
          'Hidden',
          '-Command',
          WIN_POWER_PROBE_SCRIPT,
        ],
        { windowsHide: true, timeout: 3500, maxBuffer: 256 * 1024 },
        (err, stdout) => {
          if (err || !stdout) {
            resolve(null);
            return;
          }
          try {
            const trimmed = String(stdout).trim();
            const jsonStart = trimmed.indexOf('{');
            const jsonEnd = trimmed.lastIndexOf('}');
            if (jsonStart === -1 || jsonEnd === -1) {
              resolve(null);
              return;
            }
            const parsed = JSON.parse(trimmed.slice(jsonStart, jsonEnd + 1));
            resolve(parsed);
          } catch {
            resolve(null);
          }
        }
      );
    } catch {
      resolve(null);
    }
  });
}

function buildPowerTelemetry(probe, cpuLoadPercent, intervalSeconds) {
  const idleW = Math.max(5, Number(powerProfile.desktopIdleWatts) || 65);
  const maxW = Math.max(idleW + 5, Number(powerProfile.desktopMaxWatts) || 220);
  const laptopIdleW = Math.max(5, Number(powerProfile.laptopAcIdleWatts) || 18);
  const laptopMaxW = Math.max(laptopIdleW + 5, Number(powerProfile.laptopAcMaxWatts) || 65);
  const loadRatio = Math.min(1, Math.max(0, cpuLoadPercent / 100));

  let deviceType = 'desktop';
  let watts = idleW + (maxW - idleW) * loadRatio;
  let label = 'PC Est.';
  let source = 'desktop_profile';
  let batteryPercent = null;
  let isOnAcPower = true;
  let isCharging = false;
  let cpuPackageWatts = null;
  let gpuPowerWatts = null;

  if (probe && probe.hasBattery) {
    deviceType = 'laptop';
    isOnAcPower = Boolean(probe.powerOnline);
    isCharging = Boolean(probe.charging);
    batteryPercent =
      typeof probe.batteryPercent === 'number' && Number.isFinite(probe.batteryPercent)
        ? Math.min(100, Math.max(0, Math.round(probe.batteryPercent)))
        : null;

    const dischargeMw = Number(probe.dischargeRateMw);
    const chargeMw = Number(probe.chargeRateMw);
    const isUnplugged = !isOnAcPower || (Boolean(probe.discharging) && dischargeMw > 0);

    if (isUnplugged) {
      label = 'Battery Draw';
      if (Number.isFinite(dischargeMw) && dischargeMw > 0) {
        watts = dischargeMw / 1000;
        source = 'battery_wmi';
      } else {
        watts = 12 + 38 * loadRatio;
        source = 'ac_est';
      }
    } else if (isCharging) {
      label = 'Charging';
      if (Number.isFinite(chargeMw) && chargeMw > 0) {
        watts = chargeMw / 1000;
        source = 'battery_wmi';
      } else {
        watts = laptopIdleW + (laptopMaxW - laptopIdleW) * loadRatio;
        source = 'ac_est';
      }
    } else {
      label = 'AC Load Est.';
      watts = laptopIdleW + (laptopMaxW - laptopIdleW) * loadRatio;
      source = 'ac_est';
    }
  } else {
    deviceType = 'desktop';
    isOnAcPower = true;
    isCharging = false;

    const cpuW =
      probe && typeof probe.cpuPackageWatts === 'number' && Number.isFinite(probe.cpuPackageWatts) && probe.cpuPackageWatts > 0
        ? Math.round(probe.cpuPackageWatts * 10) / 10
        : null;
    const gpuW =
      probe && typeof probe.gpuPowerWatts === 'number' && Number.isFinite(probe.gpuPowerWatts) && probe.gpuPowerWatts > 0
        ? Math.round(probe.gpuPowerWatts * 10) / 10
        : null;

    if (cpuW !== null || gpuW !== null) {
      cpuPackageWatts = cpuW;
      gpuPowerWatts = gpuW;
      watts = (cpuW || 0) + (gpuW || 0);
      label = 'HW Sensor';
      source = probe.hwSource === 'open_hw_mon' ? 'open_hw_mon' : 'libre_hw_mon';
    } else {
      watts = idleW + (maxW - idleW) * loadRatio;
      label = 'PC Est.';
      source = 'desktop_profile';
    }
  }

  return {
    deviceId: DEVICE_ID,
    deviceType,
    watts: Math.round(Math.max(1, watts) * 10) / 10,
    label,
    source,
    cpuLoadPercent,
    batteryPercent,
    isOnAcPower,
    isCharging,
    cpuPackageWatts,
    gpuPowerWatts,
    intervalSeconds,
    timestampMs: Date.now(),
  };
}

async function pollPowerTelemetryOnce() {
  if (isPowerPollInFlight) return;
  isPowerPollInFlight = true;
  try {
    const nowMs = Date.now();
    const rawIntervalSec =
      lastPowerEmitMs > 0 ? Math.round((nowMs - lastPowerEmitMs) / 1000) : 5;
    // Ignore long sleep/suspend gaps (>30s) so sleeping does not add phantom kWh
    const intervalSeconds = rawIntervalSec > 0 && rawIntervalSec <= 30 ? rawIntervalSec : 0;
    const cpuLoadPercent = sampleCpuLoadPercent();
    const probe = await probeWindowsPowerAsync();
    const telemetry = buildPowerTelemetry(probe, cpuLoadPercent, intervalSeconds);
    lastPowerEmitMs = Date.now();
    latestPowerTelemetry = telemetry;

    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cadence:power-telemetry', telemetry);
    }
  } catch {
    // Never surface hardware probe errors to user
  } finally {
    isPowerPollInFlight = false;
  }
}

function startPowerMonitor() {
  if (powerPollInterval) return;
  // Seed initial CPU ticks and take an immediate non-blocking reading
  sampleCpuLoadPercent();
  lastPowerEmitMs = Date.now();
  void pollPowerTelemetryOnce();
  powerPollInterval = setInterval(() => {
    void pollPowerTelemetryOnce();
  }, 5000);
}

function stopPowerMonitor() {
  if (powerPollInterval) {
    clearInterval(powerPollInterval);
    powerPollInterval = null;
  }
}

// IPC listeners
ipcMain.on('cadence:timer-state', (_event, state) => {
  const prevActive = latestTimerState.active;
  const prevPaused = latestTimerState.isPaused;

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

  updateTrayVisualState();
  syncDesktopActivityMonitor();

  if (latestTimerState.active) {
    const justStartedOrResumed =
      (!prevActive || prevPaused) && !latestTimerState.isPaused;
    startSystemIdleMonitor(justStartedOrResumed);
  } else {
    stopSystemIdleMonitor();
  }

  refreshTrayMenu();
});

ipcMain.on('cadence:get-device-id', (event) => {
  event.returnValue = DEVICE_ID;
});

ipcMain.handle('cadence:get-device-info', async () => {
  return {
    deviceId: DEVICE_ID,
    platform: process.platform,
    latestPower: latestPowerTelemetry,
  };
});

ipcMain.on('cadence:set-power-profile', (_event, profile) => {
  if (!profile || typeof profile !== 'object') return;
  const idle = Number(profile.desktopIdleWatts);
  const max = Number(profile.desktopMaxWatts);
  if (Number.isFinite(idle) && idle >= 5 && idle <= 1000) {
    powerProfile.desktopIdleWatts = Math.round(idle);
  }
  if (Number.isFinite(max) && max >= 15 && max <= 2500) {
    powerProfile.desktopMaxWatts = Math.max(powerProfile.desktopIdleWatts + 5, Math.round(max));
  }
});

ipcMain.on('cadence:set-auto-display-tracking', (_event, enabled) => {
  autoDisplayTrackingEnabled = Boolean(enabled);
  if (shouldRunDisplayContextMonitor()) {
    startDisplayContextMonitor();
    emitDisplayContext();
  } else {
    stopDisplayContextMonitor();
  }
});

ipcMain.on('cadence:set-auto-meeting-minutes', (_event, enabled) => {
  autoMeetingMinutesEnabled = Boolean(enabled);
  if (shouldRunDisplayContextMonitor()) {
    startDisplayContextMonitor();
    emitDisplayContext();
  } else {
    stopDisplayContextMonitor();
  }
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

function sanitizeBackupFileName(rawName) {
  const base = path.basename(String(rawName || '').trim()).replace(/[<>:"/\\|?*\x00-\x1f]/g, '');
  const clean = base && base !== '.' && base !== '..' ? base : 'cadence-backup.json';
  return /\.json$/i.test(clean) ? clean : `${clean}.json`;
}

function resolveDefaultBackupDir(rawDir) {
  const trimmed = String(rawDir || '').replace(/[\x00-\x1f]/g, '').trim();
  if (trimmed) {
    return path.resolve(trimmed);
  }
  try {
    return app.getPath('documents');
  } catch {
    return app.getPath('userData');
  }
}

async function pathExistsAsync(targetPath) {
  try {
    await fs.promises.access(targetPath, fs.constants.F_OK);
    return true;
  } catch {
    return false;
  }
}

function enqueueAsyncBackupWrite(targetPath, jsonText) {
  const task = backupWriteChain.then(async () => {
    await fs.promises.mkdir(path.dirname(targetPath), { recursive: true });
    await fs.promises.writeFile(targetPath, jsonText, 'utf8');
  });
  // Keep chain alive even if an individual write fails
  backupWriteChain = task.catch(() => {});
  return task;
}

ipcMain.handle('cadence:pick-backup-folder', async (_event, currentPath) => {
  const defaultPath = resolveDefaultBackupDir(currentPath);
  const exists = await pathExistsAsync(defaultPath);
  const result = await dialog.showOpenDialog(mainWindow || undefined, {
    title: 'Select Default JSON Backup Folder',
    defaultPath: exists ? defaultPath : undefined,
    properties: ['openDirectory', 'createDirectory'],
  });
  if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
    return { canceled: true };
  }
  return { canceled: false, path: result.filePaths[0] };
});

ipcMain.handle('cadence:export-json-backup', async (_event, payload) => {
  try {
    const jsonText = typeof payload?.jsonText === 'string' ? payload.jsonText : '';
    const fileName = sanitizeBackupFileName(payload?.fileName);
    const hasCustomDir = Boolean(String(payload?.defaultDir || '').trim());
    const targetDir = resolveDefaultBackupDir(payload?.defaultDir);
    const directSave = Boolean(payload?.directSave && hasCustomDir);

    if (directSave) {
      const targetPath = path.join(targetDir, fileName);
      await enqueueAsyncBackupWrite(targetPath, jsonText);
      return { canceled: false, savedPath: targetPath };
    }

    const dirExists = await pathExistsAsync(targetDir);
    const dialogDefaultPath = path.join(
      dirExists ? targetDir : app.getPath('documents'),
      fileName
    );
    const result = await dialog.showSaveDialog(mainWindow || undefined, {
      title: 'Export Workspace JSON Backup',
      defaultPath: dialogDefaultPath,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    });
    if (result.canceled || !result.filePath) {
      return { canceled: true };
    }
    await enqueueAsyncBackupWrite(result.filePath, jsonText);
    return { canceled: false, savedPath: result.filePath };
  } catch (err) {
    return {
      canceled: false,
      error: err instanceof Error ? err.message : 'Failed to save JSON backup file.',
    };
  }
});

ipcMain.handle('cadence:import-json-backup', async (_event, payload) => {
  try {
    const fileName = sanitizeBackupFileName(payload?.fileName);
    const hasCustomDir = Boolean(String(payload?.defaultDir || '').trim());
    const targetDir = resolveDefaultBackupDir(payload?.defaultDir);
    const candidateFile = path.join(targetDir, fileName);
    const candidateExists = await pathExistsAsync(candidateFile);

    if (payload?.directLoad && hasCustomDir && candidateExists) {
      const jsonText = await fs.promises.readFile(candidateFile, 'utf8');
      return { canceled: false, jsonText, filePath: candidateFile };
    }

    const dirExists = candidateExists ? true : await pathExistsAsync(targetDir);
    const dialogDefaultPath = candidateExists
      ? candidateFile
      : dirExists
        ? targetDir
        : app.getPath('documents');

    const result = await dialog.showOpenDialog(mainWindow || undefined, {
      title: 'Import Workspace JSON Backup',
      defaultPath: dialogDefaultPath,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
      properties: ['openFile'],
    });
    if (result.canceled || !result.filePaths || result.filePaths.length === 0) {
      return { canceled: true };
    }
    const chosenPath = result.filePaths[0];
    const jsonText = await fs.promises.readFile(chosenPath, 'utf8');
    return { canceled: false, jsonText, filePath: chosenPath };
  } catch (err) {
    return {
      canceled: false,
      error: err instanceof Error ? err.message : 'Failed to read JSON backup file.',
    };
  }
});

ipcMain.handle('cadence:read-default-json-backup', async (_event, payload) => {
  try {
    const fileName = sanitizeBackupFileName(payload?.fileName);
    const targetDir = resolveDefaultBackupDir(payload?.defaultDir);
    const targetPath = path.join(targetDir, fileName);

    if (!(await pathExistsAsync(targetPath))) {
      return { exists: false, filePath: targetPath };
    }

    const [stat, jsonText] = await Promise.all([
      fs.promises.stat(targetPath),
      fs.promises.readFile(targetPath, 'utf8'),
    ]);
    return {
      exists: true,
      jsonText,
      filePath: targetPath,
      mtimeMs: stat.mtimeMs,
    };
  } catch (err) {
    return {
      exists: false,
      error: err instanceof Error ? err.message : 'Failed to read default JSON backup file.',
    };
  }
});

// ============================================================================
// MODULAR CADENCEDATA/ STORAGE IPC HANDLERS (ATOMIC WRITES + MONTHLY PARTITION)
// ============================================================================
const CADENCE_DATA_DIR_NAME = 'CadenceData';

function getCadenceDataRoot(rawBackupDir) {
  const trimmed = String(rawBackupDir || '').replace(/[\x00-\x1f]/g, '').trim();
  if (!trimmed) return null;
  return path.resolve(path.join(path.resolve(trimmed), CADENCE_DATA_DIR_NAME));
}

function sanitizeMonthKey(raw) {
  const s = String(raw || '').trim();
  return /^\d{4}-\d{2}$/.test(s) ? s : '';
}

function sanitizeYearKey(raw) {
  const s = String(raw || '').trim();
  return /^\d{4}$/.test(s) ? s : '';
}

function getCurrentLocalMonthKey() {
  const now = new Date();
  const y = now.getFullYear();
  const m = String(now.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

function enqueueAtomicJsonWrite(targetPath, jsonText) {
  const task = backupWriteChain.then(async () => {
    const dir = path.dirname(targetPath);
    await fs.promises.mkdir(dir, { recursive: true });
    const tmpPath = `${targetPath}.${process.pid}.${Date.now()}.tmp`;
    try {
      await fs.promises.writeFile(tmpPath, jsonText, 'utf8');
      await fs.promises.rename(tmpPath, targetPath);
    } catch (err) {
      try {
        if (await pathExistsAsync(tmpPath)) {
          await fs.promises.unlink(tmpPath);
        }
      } catch {
        // Ignore temp cleanup errors
      }
      // Fallback direct write on filesystems that restrict atomic rename across sync locks
      await fs.promises.writeFile(targetPath, jsonText, 'utf8');
    }
  });
  backupWriteChain = task.catch(() => {});
  return task;
}

function resolveModularTargetPath(rawBackupDir, category, key, legacyFileName) {
  const baseDir = resolveDefaultBackupDir(rawBackupDir);
  const dataRoot = path.resolve(path.join(baseDir, CADENCE_DATA_DIR_NAME));

  if (category === 'legacy') {
    const fileName = sanitizeBackupFileName(legacyFileName);
    return resolveConfinedFilePath(baseDir, fileName);
  }
  if (category === 'core') {
    return resolveConfinedFilePath(dataRoot, 'core-state.json');
  }
  if (category === 'monthly') {
    const monthKey = sanitizeMonthKey(key);
    if (!monthKey) return null;
    const monthlyDir = path.join(dataRoot, 'monthly-logs');
    return resolveConfinedFilePath(monthlyDir, `logs-${monthKey}.json`);
  }
  if (category === 'ai') {
    const yearKey = sanitizeYearKey(key);
    if (!yearKey) return null;
    const aiDir = path.join(dataRoot, 'ai-history');
    return resolveConfinedFilePath(aiDir, `insights-${yearKey}.json`);
  }
  return null;
}

async function listModularDirectoryKeys(dirPath, regex) {
  try {
    if (!(await pathExistsAsync(dirPath))) return [];
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    const keys = [];
    for (const entry of entries) {
      if (!entry.isFile()) continue;
      const m = entry.name.match(regex);
      if (m && m[1]) keys.push(m[1]);
    }
    return keys.sort((a, b) => b.localeCompare(a));
  } catch {
    return [];
  }
}

async function collectCaptureFilesInDir(dirPath, seenNames) {
  let count = 0;
  let bytes = 0;
  if (!dirPath || !(await pathExistsAsync(dirPath))) return { count, bytes };
  try {
    const entries = await fs.promises.readdir(dirPath, { withFileTypes: true });
    for (const entry of entries) {
      const fullPath = path.join(dirPath, entry.name);
      if (entry.isDirectory()) {
        if (/^\d{4}-\d{2}$/.test(entry.name)) {
          const sub = await collectCaptureFilesInDir(fullPath, seenNames);
          count += sub.count;
          bytes += sub.bytes;
        }
      } else if (entry.isFile()) {
        const ext = path.extname(entry.name).toLowerCase();
        if (!ALLOWED_CAPTURE_EXTS.has(ext)) continue;
        if (seenNames.has(entry.name)) continue;
        seenNames.add(entry.name);
        try {
          const st = await fs.promises.stat(fullPath);
          count += 1;
          bytes += st.size || 0;
        } catch {
          count += 1;
        }
      }
    }
  } catch {
    // Ignore unreadable capture folders
  }
  return { count, bytes };
}

ipcMain.handle('cadence:modular-inspect', async (_event, payload) => {
  try {
    const rawDir = String(payload?.defaultDir || '').trim();
    if (!rawDir) {
      return {
        ok: false,
        hasModularCore: false,
        hasLegacyBackup: false,
        hasMigratedLegacy: false,
        months: [],
        aiYears: [],
        error: 'No backup folder configured.',
      };
    }

    const baseDir = resolveDefaultBackupDir(rawDir);
    const dataRoot = path.join(baseDir, CADENCE_DATA_DIR_NAME);
    const corePath = path.join(dataRoot, 'core-state.json');
    const legacyFileName = sanitizeBackupFileName(payload?.legacyFileName);
    const legacyPath = path.join(baseDir, legacyFileName);
    const legacyRenamedName = legacyFileName.replace(/\.json$/i, '.legacy.json');
    const legacyRenamedPath = path.join(baseDir, legacyRenamedName);
    const defaultLegacyRenamedPath = path.join(baseDir, 'cadence-backup.legacy.json');

    const [hasModularCore, hasLegacyBackup, hasLegacyRenamed, hasDefaultLegacyRenamed, months, aiYears] =
      await Promise.all([
        pathExistsAsync(corePath),
        pathExistsAsync(legacyPath),
        pathExistsAsync(legacyRenamedPath),
        pathExistsAsync(defaultLegacyRenamedPath),
        listModularDirectoryKeys(path.join(dataRoot, 'monthly-logs'), /^logs-(\d{4}-\d{2})\.json$/),
        listModularDirectoryKeys(path.join(dataRoot, 'ai-history'), /^insights-(\d{4})\.json$/),
      ]);

    return {
      ok: true,
      dataRoot,
      corePath,
      legacyPath,
      hasModularCore,
      hasLegacyBackup,
      hasMigratedLegacy: hasLegacyRenamed || hasDefaultLegacyRenamed,
      months,
      aiYears,
    };
  } catch (err) {
    return {
      ok: false,
      hasModularCore: false,
      hasLegacyBackup: false,
      hasMigratedLegacy: false,
      months: [],
      aiYears: [],
      error: err instanceof Error ? err.message : 'Failed to inspect CadenceData folder.',
    };
  }
});

ipcMain.handle('cadence:modular-read-file', async (_event, payload) => {
  try {
    const rawDir = String(payload?.defaultDir || '').trim();
    if (!rawDir) return { exists: false, error: 'No backup folder configured.' };
    const targetPath = resolveModularTargetPath(
      rawDir,
      payload?.category,
      payload?.key,
      payload?.legacyFileName
    );
    if (!targetPath) {
      return { exists: false, error: 'Invalid modular storage target.' };
    }
    if (!(await pathExistsAsync(targetPath))) {
      return { exists: false, filePath: targetPath };
    }
    const [stat, jsonText] = await Promise.all([
      fs.promises.stat(targetPath),
      fs.promises.readFile(targetPath, 'utf8'),
    ]);
    return {
      exists: true,
      jsonText,
      filePath: targetPath,
      mtimeMs: stat.mtimeMs,
      byteLength: stat.size || Buffer.byteLength(jsonText, 'utf8'),
    };
  } catch (err) {
    return {
      exists: false,
      error: err instanceof Error ? err.message : 'Failed to read modular storage file.',
    };
  }
});

ipcMain.handle('cadence:modular-write-file', async (_event, payload) => {
  try {
    const rawDir = String(payload?.defaultDir || '').trim();
    if (!rawDir) return { ok: false, error: 'No backup folder configured.' };
    const jsonText = typeof payload?.jsonText === 'string' ? payload.jsonText : '';
    const targetPath = resolveModularTargetPath(rawDir, payload?.category, payload?.key);
    if (!targetPath) {
      return { ok: false, error: 'Invalid modular storage target.' };
    }
    await enqueueAtomicJsonWrite(targetPath, jsonText);
    return {
      ok: true,
      savedPath: targetPath,
      byteLength: Buffer.byteLength(jsonText, 'utf8'),
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to write modular storage file.',
    };
  }
});

ipcMain.handle('cadence:modular-rename-legacy', async (_event, payload) => {
  try {
    const rawDir = String(payload?.defaultDir || '').trim();
    if (!rawDir) return { ok: false, renamed: false, error: 'No backup folder configured.' };
    const baseDir = resolveDefaultBackupDir(rawDir);
    const legacyFileName = sanitizeBackupFileName(payload?.legacyFileName);
    const sourcePath = resolveConfinedFilePath(baseDir, legacyFileName);
    if (!sourcePath || !(await pathExistsAsync(sourcePath))) {
      return { ok: true, renamed: false };
    }
    let targetName = legacyFileName.replace(/\.json$/i, '.legacy.json');
    let targetPath = resolveConfinedFilePath(baseDir, targetName);
    if (targetPath && (await pathExistsAsync(targetPath))) {
      const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
      targetName = legacyFileName.replace(/\.json$/i, `.legacy-${stamp}.json`);
      targetPath = resolveConfinedFilePath(baseDir, targetName);
    }
    if (!targetPath) {
      return { ok: false, renamed: false, error: 'Invalid legacy rename destination.' };
    }
    await fs.promises.rename(sourcePath, targetPath);
    return { ok: true, renamed: true, legacyPath: targetPath, legacyFileName: targetName };
  } catch (err) {
    return {
      ok: false,
      renamed: false,
      error: err instanceof Error ? err.message : 'Failed to rename legacy backup file.',
    };
  }
});

ipcMain.handle('cadence:modular-storage-stats', async (_event, payload) => {
  try {
    const rawDir = String(payload?.defaultDir || '').trim();
    const currentMonth = sanitizeMonthKey(payload?.currentMonth) || getCurrentLocalMonthKey();
    const dataRoot = rawDir ? getCadenceDataRoot(rawDir) : null;
    const baseDir = rawDir ? resolveDefaultBackupDir(rawDir) : null;

    let coreBytes = 0;
    let currentMonthBytes = 0;
    let totalMonthlyBytes = 0;
    let monthlyFileCount = 0;
    let totalAiHistoryBytes = 0;
    let aiHistoryFileCount = 0;
    let hasModularCore = false;
    let hasMigratedLegacy = false;

    if (dataRoot && baseDir) {
      const corePath = path.join(dataRoot, 'core-state.json');
      if (await pathExistsAsync(corePath)) {
        hasModularCore = true;
        try {
          coreBytes = (await fs.promises.stat(corePath)).size || 0;
        } catch {
          coreBytes = 0;
        }
      }

      const legacyFileName = sanitizeBackupFileName(payload?.legacyFileName);
      const renamedLegacy = path.join(baseDir, legacyFileName.replace(/\.json$/i, '.legacy.json'));
      const defaultRenamedLegacy = path.join(baseDir, 'cadence-backup.legacy.json');
      hasMigratedLegacy =
        (await pathExistsAsync(renamedLegacy)) || (await pathExistsAsync(defaultRenamedLegacy));

      const monthlyDir = path.join(dataRoot, 'monthly-logs');
      const months = await listModularDirectoryKeys(monthlyDir, /^logs-(\d{4}-\d{2})\.json$/);
      monthlyFileCount = months.length;
      for (const m of months) {
        const p = path.join(monthlyDir, `logs-${m}.json`);
        try {
          const sz = (await fs.promises.stat(p)).size || 0;
          totalMonthlyBytes += sz;
          if (m === currentMonth) currentMonthBytes = sz;
        } catch {
          // Ignore individual stat error
        }
      }

      const aiDir = path.join(dataRoot, 'ai-history');
      const years = await listModularDirectoryKeys(aiDir, /^insights-(\d{4})\.json$/);
      aiHistoryFileCount = years.length;
      for (const y of years) {
        const p = path.join(aiDir, `insights-${y}.json`);
        try {
          totalAiHistoryBytes += (await fs.promises.stat(p)).size || 0;
        } catch {
          // Ignore individual stat error
        }
      }
    }

    const seenCaptures = new Set();
    let captureFileCount = 0;
    let captureBytes = 0;
    const captureRoots = [
      dataRoot ? path.join(dataRoot, 'captures') : null,
      getBackupCapturesDir(rawDir),
      getUserDataModularCapturesDir(),
      getUserDataCapturesDir(),
    ].filter(Boolean);

    for (const root of captureRoots) {
      const res = await collectCaptureFilesInDir(root, seenCaptures);
      captureFileCount += res.count;
      captureBytes += res.bytes;
    }

    return {
      ok: true,
      currentMonth,
      coreBytes,
      currentMonthBytes,
      totalMonthlyBytes,
      monthlyFileCount,
      totalAiHistoryBytes,
      aiHistoryFileCount,
      captureFileCount,
      captureBytes,
      hasModularCore,
      hasMigratedLegacy,
    };
  } catch (err) {
    return {
      ok: false,
      currentMonth: getCurrentLocalMonthKey(),
      coreBytes: 0,
      currentMonthBytes: 0,
      totalMonthlyBytes: 0,
      monthlyFileCount: 0,
      totalAiHistoryBytes: 0,
      aiHistoryFileCount: 0,
      captureFileCount: 0,
      captureBytes: 0,
      hasModularCore: false,
      hasMigratedLegacy: false,
      error: err instanceof Error ? err.message : 'Failed to compute storage stats.',
    };
  }
});

// ============================================================================
// BEFORE & AFTER SCREEN CAPTURE + CONFINED DISK STORAGE + CHANGE SHEET PDF
// ============================================================================
const ALLOWED_CAPTURE_EXTS = new Set(['.jpg', '.jpeg', '.png', '.webp']);
const MAX_CAPTURE_BUFFER_BYTES = 24 * 1024 * 1024; // 24 MB safety ceiling for high-DPI PNGs

function getUserDataCapturesDir() {
  return path.resolve(path.join(app.getPath('userData'), 'captures'));
}

function getUserDataModularCapturesDir() {
  return path.resolve(path.join(app.getPath('userData'), CADENCE_DATA_DIR_NAME, 'captures'));
}

function getBackupCapturesDir(rawBackupDir) {
  const trimmed = String(rawBackupDir || '').replace(/[\x00-\x1f]/g, '').trim();
  if (!trimmed) return null;
  return path.resolve(path.join(path.resolve(trimmed), 'captures'));
}

function getBackupModularCapturesDir(rawBackupDir) {
  const dataRoot = getCadenceDataRoot(rawBackupDir);
  if (!dataRoot) return null;
  return path.resolve(path.join(dataRoot, 'captures'));
}

function sanitizeCaptureFileName(rawName) {
  const base = path.basename(String(rawName || '').trim()).replace(/[^a-zA-Z0-9._-]/g, '');
  if (!base || base === '.' || base === '..') return '';
  const ext = path.extname(base).toLowerCase();
  if (!ALLOWED_CAPTURE_EXTS.has(ext)) return '';
  return base;
}

function parseSafeCaptureRelativePath(rawPath) {
  const normalized = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!normalized || normalized.includes('..')) {
    return { monthKey: '', fileName: '' };
  }
  const match = normalized.match(/^(?:CadenceData\/)?(?:captures\/)?(?:(\d{4}-\d{2})\/)?([^/]+)$/);
  if (!match) {
    return { monthKey: '', fileName: sanitizeCaptureFileName(normalized) };
  }
  const monthKey = sanitizeMonthKey(match[1] || '');
  const fileName = sanitizeCaptureFileName(match[2] || '');
  return { monthKey, fileName };
}

function resolveConfinedFilePath(baseDir, fileName) {
  if (!baseDir || !fileName) return null;
  const resolvedBase = path.resolve(baseDir);
  const resolvedTarget = path.resolve(resolvedBase, fileName);
  const prefix = resolvedBase.endsWith(path.sep) ? resolvedBase : resolvedBase + path.sep;
  if (!resolvedTarget.startsWith(prefix)) {
    return null;
  }
  return resolvedTarget;
}

function escapePdfHtml(value) {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function sanitizePdfFileName(rawName) {
  const cleaned = path
    .basename(String(rawName || '').trim())
    .replace(/[<>:"/\\|?*\x00-\x1f]/g, '-')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  const base = cleaned && cleaned !== '.' && cleaned !== '..' ? cleaned : 'Cadence-Change-Sheet.pdf';
  return /\.pdf$/i.test(base) ? base : `${base}.pdf`;
}

function buildCaptureCandidatePaths(imagePath, backupDir) {
  const { monthKey, fileName } = parseSafeCaptureRelativePath(imagePath);
  if (!fileName) return { fileName: '', candidates: [] };

  const candidates = [];
  const backupModDir = getBackupModularCapturesDir(backupDir);
  const backupLegacyDir = getBackupCapturesDir(backupDir);
  const userModDir = getUserDataModularCapturesDir();
  const userLegacyDir = getUserDataCapturesDir();

  const pushConfined = (dir, rel) => {
    if (!dir || !rel) return;
    const confined = resolveConfinedFilePath(dir, rel);
    if (confined && !candidates.includes(confined)) {
      candidates.push(confined);
    }
  };

  if (monthKey) {
    pushConfined(backupModDir, path.join(monthKey, fileName));
    pushConfined(userModDir, path.join(monthKey, fileName));
  }
  pushConfined(backupModDir, fileName);
  pushConfined(backupLegacyDir, fileName);
  pushConfined(userModDir, fileName);
  pushConfined(userLegacyDir, fileName);

  return { fileName, candidates };
}

async function readCaptureDataUrlFromDisk(imagePath, backupDir) {
  const { fileName, candidates } = buildCaptureCandidatePaths(imagePath, backupDir);
  if (!fileName) return null;

  for (const confined of candidates) {
    if (await pathExistsAsync(confined)) {
      const buf = await fs.promises.readFile(confined);
      if (buf.length > MAX_CAPTURE_BUFFER_BYTES) continue;
      const ext = path.extname(fileName).toLowerCase();
      const mime =
        ext === '.png' ? 'image/png' : ext === '.webp' ? 'image/webp' : 'image/jpeg';
      return {
        dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
        fullPath: confined,
        byteLength: buf.length,
      };
    }
  }
  return null;
}

const SNIP_OVERLAY_HTML = path.join(__dirname, 'snip-overlay.html');
const SNIP_OVERLAY_PRELOAD = path.join(__dirname, 'snip-overlay-preload.cjs');

let activeSnipSession = null;
let snipLaunchInProgress = false;
const snipOverlayPool = new Map();
let snipDisplayListenersBound = false;

function destroySnipOverlayPool() {
  for (const entry of snipOverlayPool.values()) {
    try {
      if (entry.win && !entry.win.isDestroyed()) {
        entry.win.destroy();
      }
    } catch {
      // Ignore already-closed pooled overlay windows
    }
  }
  snipOverlayPool.clear();
}

function prewarmSnipOverlayPool() {
  try {
    ensureSnipDisplayListeners();
    const displays = screen.getAllDisplays();
    if (!displays || displays.length === 0) return;
    const activeKeys = new Set(displays.map((d) => String(d.id)));
    for (const [pooledKey, entry] of snipOverlayPool.entries()) {
      if (!activeKeys.has(pooledKey)) {
        try {
          if (entry.win && !entry.win.isDestroyed()) entry.win.destroy();
        } catch {
          // Ignore stale display cleanup errors
        }
        snipOverlayPool.delete(pooledKey);
      }
    }
    for (const d of displays) {
      getOrCreatePooledSnipWindow(String(d.id), d.bounds);
    }
  } catch {
    // Non-critical prewarm error
  }
}

function ensureSnipDisplayListeners() {
  if (snipDisplayListenersBound) return;
  snipDisplayListenersBound = true;
  const rebuildIfIdle = () => {
    if (!activeSnipSession && !snipLaunchInProgress) {
      destroySnipOverlayPool();
      setTimeout(() => {
        if (!activeSnipSession && !snipLaunchInProgress) {
          prewarmSnipOverlayPool();
        }
      }, 300);
    }
  };
  try {
    screen.on('display-added', rebuildIfIdle);
    screen.on('display-removed', rebuildIfIdle);
    screen.on('display-metrics-changed', rebuildIfIdle);
  } catch {
    // Ignore if screen events unavailable
  }
}

function getOrCreatePooledSnipWindow(displayKey, bounds) {
  const existing = snipOverlayPool.get(displayKey);
  if (existing && existing.win && !existing.win.isDestroyed()) {
    return existing;
  }

  // Transparent frameless GPU-composited overlay lets the live desktop remain 100% sharp
  // with zero startup screenshot lag, zero JPEG shimmer, and instant Greenshot-like crosshair.
  const win = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    frame: false,
    transparent: true,
    backgroundColor: '#00000000',
    alwaysOnTop: true,
    skipTaskbar: true,
    enableLargerThanScreen: true,
    resizable: true,
    movable: false,
    minimizable: false,
    maximizable: false,
    fullscreenable: false,
    hasShadow: false,
    focusable: true,
    show: false,
    webPreferences: {
      preload: SNIP_OVERLAY_PRELOAD,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      backgroundThrottling: false,
    },
  });

  win.webContents.on('before-input-event', (_event, input) => {
    if (input.type === 'keyDown' && input.key === 'Escape') {
      finalizeActiveSnipSession({ ok: false, canceled: true });
    }
  });

  const entry = {
    win,
    loaded: false,
    loadPromise: null,
  };

  win.on('closed', () => {
    if (snipOverlayPool.get(displayKey) === entry) {
      snipOverlayPool.delete(displayKey);
    }
  });

  entry.loadPromise = win
    .loadFile(SNIP_OVERLAY_HTML)
    .then(() => {
      entry.loaded = true;
    })
    .catch(() => {
      entry.loaded = false;
    });

  snipOverlayPool.set(displayKey, entry);
  return entry;
}

function hideOverlaysOnly(sessionRef) {
  if (!sessionRef || sessionRef.overlaysHidden) return;
  sessionRef.overlaysHidden = true;

  try {
    globalShortcut.unregister('Escape');
  } catch {
    // Ignore shortcut cleanup errors
  }

  for (const win of sessionRef.windows) {
    try {
      if (win && !win.isDestroyed()) {
        win.hide();
        win.webContents.send('cadence:snip-reset');
      }
    } catch {
      // Ignore already-closed overlay windows
    }
  }
  sessionRef.windows = [];
}

function restoreMainWindows(sessionRef) {
  if (!sessionRef || sessionRef.uiRestored) return;
  sessionRef.uiRestored = true;

  if (sessionRef.hidMiniWindow && miniWindow && !miniWindow.isDestroyed()) {
    try {
      miniWindow.showInactive();
    } catch {
      // Ignore mini-timer restore error
    }
  }

  if (sessionRef.hidMainWindow && mainWindow && !mainWindow.isDestroyed()) {
    try {
      mainWindow.show();
      mainWindow.focus();
    } catch {
      // Ignore main window restore error
    }
  }
}

function finalizeActiveSnipSession(result) {
  const sessionRef = activeSnipSession;
  if (!sessionRef || sessionRef.settled) return;
  sessionRef.settled = true;
  activeSnipSession = null;
  snipLaunchInProgress = false;

  hideOverlaysOnly(sessionRef);
  restoreMainWindows(sessionRef);
  sessionRef.displaysByKey.clear();
  sessionRef.resolve(result);
}

ipcMain.on('cadence:snip-cancel', () => {
  finalizeActiveSnipSession({ ok: false, canceled: true });
});

ipcMain.on('cadence:snip-complete', async (_event, sel) => {
  const sessionRef = activeSnipSession;
  if (!sessionRef || sessionRef.settled) return;

  sessionRef.settled = true;
  activeSnipSession = null;
  snipLaunchInProgress = false;

  const displayKey = String(sel?.displayId || '');
  const targetDisplay =
    sessionRef.displaysByKey.get(displayKey) ||
    sessionRef.displaysByKey.values().next().value ||
    screen.getPrimaryDisplay();

  // Hide all transparent overlay windows IMMEDIATELY so the cyan selection box never appears in the capture
  hideOverlaysOnly(sessionRef);

  try {
    // Wait 2 DWM frames (~32ms) so Windows clears the selection box completely before grabbing pixels
    await new Promise((r) => setTimeout(r, 32));

    const scale = Math.max(1, targetDisplay?.scaleFactor || 1);
    const targetPhysW = Math.min(
      3840,
      Math.max(
        1,
        Math.round((targetDisplay?.size?.width || targetDisplay?.bounds?.width || 1920) * scale)
      )
    );
    const targetPhysH = Math.min(
      2160,
      Math.max(
        1,
        Math.round((targetDisplay?.size?.height || targetDisplay?.bounds?.height || 1080) * scale)
      )
    );

    const rawSources = await desktopCapturer.getSources({
      types: ['screen'],
      thumbnailSize: { width: targetPhysW, height: targetPhysH },
      fetchWindowIcons: false,
    });

    const validSources = rawSources.filter(
      (src) => src && src.id && src.thumbnail && !src.thumbnail.isEmpty()
    );
    if (validSources.length === 0) {
      throw new Error('Could not capture active display.');
    }

    const matchedSource =
      validSources.find((s) => String(s.display_id || '') === displayKey) ||
      validSources.find((s) => String(s.id || '').includes(displayKey)) ||
      validSources[0];

    const nativeImg = matchedSource.thumbnail;
    const sz = nativeImg.getSize();
    const imgW = sz.width;
    const imgH = sz.height;

    const vpW = Math.max(1, Number(sel?.viewportWidth) || targetDisplay?.bounds?.width || 1);
    const vpH = Math.max(1, Number(sel?.viewportHeight) || targetDisplay?.bounds?.height || 1);
    const scaleX = imgW / vpW;
    const scaleY = imgH / vpH;

    const rawX = Math.max(0, Number(sel?.x) || 0);
    const rawY = Math.max(0, Number(sel?.y) || 0);
    const rawW = Math.max(1, Number(sel?.width) || 0);
    const rawH = Math.max(1, Number(sel?.height) || 0);

    const cropX = Math.max(0, Math.min(imgW - 2, Math.round(rawX * scaleX)));
    const cropY = Math.max(0, Math.min(imgH - 2, Math.round(rawY * scaleY)));
    const cropW = Math.max(2, Math.min(imgW - cropX, Math.round(rawW * scaleX)));
    const cropH = Math.max(2, Math.min(imgH - cropY, Math.round(rawH * scaleY)));

    const cropped = nativeImg.crop({
      x: cropX,
      y: cropY,
      width: cropW,
      height: cropH,
    });
    const finalSize = cropped.getSize();
    const pngBuffer = cropped.toPNG();

    sessionRef.displaysByKey.clear();
    restoreMainWindows(sessionRef);

    sessionRef.resolve({
      ok: true,
      canceled: false,
      dataUrl: `data:image/png;base64,${pngBuffer.toString('base64')}`,
      width: finalSize.width,
      height: finalSize.height,
    });
  } catch (err) {
    sessionRef.displaysByKey.clear();
    restoreMainWindows(sessionRef);
    sessionRef.resolve({
      ok: false,
      canceled: false,
      error: err instanceof Error ? err.message : 'Failed to capture selected screen region.',
    });
  }
});

ipcMain.handle('cadence:start-region-snip', async () => {
  if (activeSnipSession || snipLaunchInProgress) {
    return { ok: false, canceled: true };
  }

  ensureSnipDisplayListeners();
  snipLaunchInProgress = true;
  let hidMainWindow = false;
  let hidMiniWindow = false;

  try {
    const displays = screen.getAllDisplays();
    if (!displays || displays.length === 0) {
      throw new Error('No active displays were detected.');
    }

    // Ensure pooled overlay windows exist and are loaded (instant when pre-warmed at startup)
    const activeDisplayKeys = new Set(displays.map((d) => String(d.id)));
    for (const [pooledKey, entry] of snipOverlayPool.entries()) {
      if (!activeDisplayKeys.has(pooledKey)) {
        try {
          if (entry.win && !entry.win.isDestroyed()) entry.win.destroy();
        } catch {
          // Ignore stale display cleanup errors
        }
        snipOverlayPool.delete(pooledKey);
      }
    }

    const poolEntries = [];
    for (const d of displays) {
      const key = String(d.id);
      const entry = getOrCreatePooledSnipWindow(key, d.bounds);
      poolEntries.push({ key, display: d, entry });
    }

    // Wait only if any overlay wasn't already pre-warmed (0ms on warm pool)
    const pendingLoads = poolEntries
      .filter((item) => !item.entry.loaded && item.entry.loadPromise)
      .map((item) => item.entry.loadPromise);
    if (pendingLoads.length > 0) {
      await Promise.all(pendingLoads);
    }

    let cursorDisplayId = '';
    try {
      const cursorDisplay = screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
      if (cursorDisplay?.id !== undefined) cursorDisplayId = String(cursorDisplay.id);
    } catch {
      // Ignore cursor display query errors
    }

    // Hide Cadence immediately and show transparent overlays right away — ZERO desktopCapturer lag!
    if (miniWindow && !miniWindow.isDestroyed() && miniWindow.isVisible()) {
      miniWindow.hide();
      hidMiniWindow = true;
    }

    if (mainWindow && !mainWindow.isDestroyed() && mainWindow.isVisible() && !mainWindow.isMinimized()) {
      mainWindow.hide();
      hidMainWindow = true;
    }

    return await new Promise((resolve) => {
      const displaysByKey = new Map();
      const overlayWindows = [];

      const sessionRef = {
        settled: false,
        overlaysHidden: false,
        uiRestored: false,
        hidMainWindow,
        hidMiniWindow,
        windows: overlayWindows,
        displaysByKey,
        resolve,
      };
      activeSnipSession = sessionRef;
      snipLaunchInProgress = false;

      try {
        globalShortcut.register('Escape', () => {
          finalizeActiveSnipSession({ ok: false, canceled: true });
        });
      } catch {
        // Overlay window keydown/before-input-event still handles Escape
      }

      let focusTarget = null;

      for (const item of poolEntries) {
        const win = item.entry.win;
        if (!win || win.isDestroyed()) continue;

        displaysByKey.set(item.key, item.display);
        overlayWindows.push(win);

        try {
          win.setBounds(item.display.bounds);
          win.setAlwaysOnTop(true, 'screen-saver');
          if (typeof win.setVisibleOnAllWorkspaces === 'function') {
            win.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
          }
        } catch {
          // Ignore OS-specific window placement quirks
        }

        win.webContents.send('cadence:snip-init', {
          displayId: item.key,
          scaleFactor: item.display.scaleFactor || 1,
        });

        if (item.key === cursorDisplayId || !focusTarget) {
          focusTarget = win;
        }
      }

      for (const win of overlayWindows) {
        if (!win || win.isDestroyed() || win === focusTarget) continue;
        win.showInactive();
      }
      if (focusTarget && !focusTarget.isDestroyed()) {
        focusTarget.show();
        focusTarget.focus();
      }
    });
  } catch (err) {
    snipLaunchInProgress = false;
    if (hidMiniWindow && miniWindow && !miniWindow.isDestroyed()) {
      try {
        miniWindow.showInactive();
      } catch {
        // Ignore
      }
    }
    if (hidMainWindow && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.show();
        mainWindow.focus();
      } catch {
        // Ignore
      }
    }
    return {
      ok: false,
      canceled: false,
      error: err instanceof Error ? err.message : 'Failed to start screen region capture.',
    };
  }
});

ipcMain.handle('cadence:read-clipboard-image', async () => {
  try {
    const img = clipboard.readImage();
    if (!img || img.isEmpty()) {
      return { ok: false, empty: true, error: 'No image found on clipboard.' };
    }
    const origSize = img.getSize();
    let processed = img;
    const MAX_DIM = 2400;
    if (origSize.width > MAX_DIM || origSize.height > MAX_DIM) {
      if (origSize.width >= origSize.height) {
        processed = img.resize({ width: MAX_DIM, quality: 'best' });
      } else {
        processed = img.resize({ height: MAX_DIM, quality: 'best' });
      }
    }
    const finalSize = processed.getSize();
    return {
      ok: true,
      dataUrl: processed.toDataURL(),
      width: finalSize.width,
      height: finalSize.height,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to read image from clipboard.',
    };
  }
});

ipcMain.handle('cadence:save-capture-image', async (_event, payload) => {
  try {
    const rawDataUrl = typeof payload?.dataUrl === 'string' ? payload.dataUrl : '';
    const match = rawDataUrl.match(/^data:image\/(png|jpeg|webp);base64,([A-Za-z0-9+/=\r\n]+)$/);
    if (!match) {
      return { ok: false, error: 'Invalid capture image format.' };
    }

    const rawBuf = Buffer.from(match[2], 'base64');
    if (rawBuf.length === 0 || rawBuf.length > MAX_CAPTURE_BUFFER_BYTES) {
      return { ok: false, error: 'Capture image exceeds size limit.' };
    }

    const img = nativeImage.createFromBuffer(rawBuf);
    if (img.isEmpty()) {
      return { ok: false, error: 'Failed to decode capture image.' };
    }

    const origSize = img.getSize();
    let processed = img;
    const MAX_DIM = 2400;
    if (origSize.width > MAX_DIM || origSize.height > MAX_DIM) {
      if (origSize.width >= origSize.height) {
        processed = img.resize({ width: MAX_DIM, quality: 'best' });
      } else {
        processed = img.resize({ height: MAX_DIM, quality: 'best' });
      }
    }

    const finalSize = processed.getSize();
    // Crisp lossless PNG preserves razor-sharp CAD/BIM linework & annotations
    const outBuf = processed.toPNG();

    const safeTaskId =
      String(payload?.taskId || 'task')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 42) || 'task';
    const slot = payload?.slot === 'after' ? 'after' : 'before';
    const monthKey = getCurrentLocalMonthKey();
    const fileName = sanitizeCaptureFileName(`todo_${safeTaskId}_${slot}_${Date.now()}.png`);
    if (!fileName) {
      return { ok: false, error: 'Could not generate a valid capture filename.' };
    }

    const relInCaptures = path.join(monthKey, fileName);
    const backupModCapDir = getBackupModularCapturesDir(payload?.backupDir);
    const userDataModCapDir = getUserDataModularCapturesDir();
    let savedFullPath = null;

    if (backupModCapDir) {
      const target = resolveConfinedFilePath(backupModCapDir, relInCaptures);
      if (target) {
        try {
          await fs.promises.mkdir(path.dirname(target), { recursive: true });
          await fs.promises.writeFile(target, outBuf);
          savedFullPath = target;
        } catch {
          // Fall back to userData/CadenceData/captures/YYYY-MM if backup drive is temporarily unavailable
        }
      }
    }

    if (!savedFullPath) {
      const fallbackTarget = resolveConfinedFilePath(userDataModCapDir, relInCaptures);
      if (!fallbackTarget) {
        return { ok: false, error: 'Capture storage directory validation failed.' };
      }
      await fs.promises.mkdir(path.dirname(fallbackTarget), { recursive: true });
      await fs.promises.writeFile(fallbackTarget, outBuf);
      savedFullPath = fallbackTarget;
    }

    return {
      ok: true,
      relativePath: `captures/${monthKey}/${fileName}`,
      fullPath: savedFullPath,
      width: finalSize.width,
      height: finalSize.height,
      byteLength: outBuf.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save capture image.',
    };
  }
});

ipcMain.handle('cadence:read-capture-image', async (_event, payload) => {
  try {
    const result = await readCaptureDataUrlFromDisk(payload?.imagePath, payload?.backupDir);
    if (!result) {
      return { ok: false, exists: false };
    }
    return { ok: true, exists: true, ...result };
  } catch (err) {
    return {
      ok: false,
      exists: false,
      error: err instanceof Error ? err.message : 'Failed to read capture image.',
    };
  }
});

ipcMain.handle('cadence:delete-capture-image', async (_event, payload) => {
  try {
    const { fileName, candidates } = buildCaptureCandidatePaths(
      payload?.imagePath,
      payload?.backupDir
    );
    if (!fileName) return { ok: true, deleted: false };

    let deleted = false;
    for (const confined of candidates) {
      if (await pathExistsAsync(confined)) {
        try {
          await fs.promises.unlink(confined);
          deleted = true;
        } catch {
          // Ignore individual unlink failures
        }
      }
    }
    return { ok: true, deleted };
  } catch (err) {
    return {
      ok: false,
      deleted: false,
      error: err instanceof Error ? err.message : 'Failed to delete capture image.',
    };
  }
});

// ============================================================================
// ENGINEERING SCRATCHPAD IMAGE STORAGE (CONFINED TO CadenceData/scratchpad/)
// ============================================================================
function getUserDataScratchpadDir() {
  return path.resolve(path.join(app.getPath('userData'), CADENCE_DATA_DIR_NAME, 'scratchpad'));
}

function getBackupScratchpadDir(rawBackupDir) {
  const dataRoot = getCadenceDataRoot(rawBackupDir);
  if (!dataRoot) return null;
  return path.resolve(path.join(dataRoot, 'scratchpad'));
}

function parseSafeScratchpadFileName(rawPath) {
  const normalized = String(rawPath || '')
    .replace(/\\/g, '/')
    .replace(/^\/+/, '')
    .trim();
  if (!normalized || normalized.includes('..')) return '';
  const match = normalized.match(/^(?:CadenceData\/)?(?:scratchpad\/)?([^/]+)$/);
  if (!match) return '';
  return sanitizeCaptureFileName(match[1]);
}

function buildScratchpadCandidatePaths(rawPath, rawBackupDir) {
  const fileName = parseSafeScratchpadFileName(rawPath);
  if (!fileName) return { fileName: '', candidates: [] };
  const candidates = [];
  const backupDir = getBackupScratchpadDir(rawBackupDir);
  if (backupDir) {
    const p = resolveConfinedFilePath(backupDir, fileName);
    if (p) candidates.push(p);
  }
  const userDir = getUserDataScratchpadDir();
  const userPath = resolveConfinedFilePath(userDir, fileName);
  if (userPath && !candidates.includes(userPath)) {
    candidates.push(userPath);
  }
  return { fileName, candidates };
}

ipcMain.handle('cadence:save-scratchpad-image', async (_event, payload) => {
  try {
    const rawDataUrl = typeof payload?.dataUrl === 'string' ? payload.dataUrl : '';
    const match = rawDataUrl.match(/^data:image\/(png|jpeg|jpg|webp|gif);base64,([A-Za-z0-9+/=\r\n]+)$/);
    if (!match) {
      return { ok: false, error: 'Invalid image format. Use PNG, JPEG, WebP, or GIF.' };
    }

    const rawBuf = Buffer.from(match[2], 'base64');
    if (rawBuf.length === 0 || rawBuf.length > MAX_CAPTURE_BUFFER_BYTES) {
      return { ok: false, error: 'Scratchpad image exceeds the 24 MB size limit.' };
    }

    const img = nativeImage.createFromBuffer(rawBuf);
    if (img.isEmpty()) {
      return { ok: false, error: 'Failed to decode scratchpad image.' };
    }

    const origSize = img.getSize();
    let processed = img;
    const MAX_DIM = 2400;
    if (origSize.width > MAX_DIM || origSize.height > MAX_DIM) {
      processed =
        origSize.width >= origSize.height
          ? img.resize({ width: MAX_DIM, quality: 'best' })
          : img.resize({ height: MAX_DIM, quality: 'best' });
    }

    const finalSize = processed.getSize();
    const outBuf = processed.toPNG();

    const safeNoteId =
      String(payload?.noteId || 'note')
        .replace(/[^a-zA-Z0-9_-]/g, '')
        .slice(0, 42) || 'note';
    const fileName = sanitizeCaptureFileName(`scratch_${safeNoteId}_${Date.now()}.png`);
    if (!fileName) {
      return { ok: false, error: 'Could not generate a valid scratchpad filename.' };
    }

    const backupDir = getBackupScratchpadDir(payload?.backupDir);
    const userDir = getUserDataScratchpadDir();
    let savedFullPath = null;

    if (backupDir) {
      const target = resolveConfinedFilePath(backupDir, fileName);
      if (target) {
        try {
          await fs.promises.mkdir(backupDir, { recursive: true });
          await fs.promises.writeFile(target, outBuf);
          savedFullPath = target;
        } catch {
          // Fall back to userData/CadenceData/scratchpad if backup drive is unavailable
        }
      }
    }

    if (!savedFullPath) {
      const fallbackTarget = resolveConfinedFilePath(userDir, fileName);
      if (!fallbackTarget) {
        return { ok: false, error: 'Scratchpad storage directory validation failed.' };
      }
      await fs.promises.mkdir(userDir, { recursive: true });
      await fs.promises.writeFile(fallbackTarget, outBuf);
      savedFullPath = fallbackTarget;
    }

    return {
      ok: true,
      relativePath: `scratchpad/${fileName}`,
      fullPath: savedFullPath,
      width: finalSize.width,
      height: finalSize.height,
      byteLength: outBuf.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Failed to save scratchpad image.',
    };
  }
});

ipcMain.handle('cadence:read-scratchpad-image', async (_event, payload) => {
  try {
    const { fileName, candidates } = buildScratchpadCandidatePaths(
      payload?.imagePath,
      payload?.backupDir
    );
    if (!fileName) return { ok: false, exists: false };

    for (const confined of candidates) {
      if (await pathExistsAsync(confined)) {
        const buf = await fs.promises.readFile(confined);
        if (buf.length > MAX_CAPTURE_BUFFER_BYTES) {
          return { ok: false, exists: false, error: 'Image exceeds safe read limit.' };
        }
        const ext = path.extname(fileName).toLowerCase();
        const mimeType =
          ext === '.jpg' || ext === '.jpeg'
            ? 'image/jpeg'
            : ext === '.webp'
              ? 'image/webp'
              : 'image/png';
        return {
          ok: true,
          exists: true,
          mimeType,
          dataUrl: `data:${mimeType};base64,${buf.toString('base64')}`,
        };
      }
    }
    return { ok: false, exists: false };
  } catch (err) {
    return {
      ok: false,
      exists: false,
      error: err instanceof Error ? err.message : 'Failed to read scratchpad image.',
    };
  }
});

ipcMain.handle('cadence:delete-scratchpad-image', async (_event, payload) => {
  try {
    const { fileName, candidates } = buildScratchpadCandidatePaths(
      payload?.imagePath,
      payload?.backupDir
    );
    if (!fileName) return { ok: true, deleted: false };

    let deleted = false;
    for (const confined of candidates) {
      if (await pathExistsAsync(confined)) {
        try {
          await fs.promises.unlink(confined);
          deleted = true;
        } catch {
          // Ignore individual unlink failures
        }
      }
    }
    return { ok: true, deleted };
  } catch (err) {
    return {
      ok: false,
      deleted: false,
      error: err instanceof Error ? err.message : 'Failed to delete scratchpad image.',
    };
  }
});

ipcMain.handle('cadence:export-change-sheet-pdf', async (_event, payload) => {
  let pdfWindow = null;
  let tempHtmlPath = null;
  try {
    const projectName = String(payload?.projectName || 'Project').trim();
    const clientName = String(payload?.clientName || 'Client').trim();
    const fallbackTaskTitle = String(payload?.taskTitle || 'To-Do Item').trim();
    const exportDate = String(payload?.exportDate || new Date().toLocaleDateString('en-US', {
      year: 'numeric',
      month: 'short',
      day: 'numeric',
    })).trim();
    const orientation = payload?.orientation === 'portrait' ? 'portrait' : 'landscape';
    const preparedBy = String(payload?.preparedBy || 'Riyadh').trim() || 'Riyadh';
    const customNotes = String(payload?.customNotes || '').trim();
    const backupDir = typeof payload?.backupDir === 'string' ? payload.backupDir : '';

    const totalTimeUsed = String(payload?.totalTimeUsed || '').trim().slice(0, 60);

    const rawItems =
      Array.isArray(payload?.items) && payload.items.length > 0
        ? payload.items.slice(0, 60)
        : [
            {
              taskTitle: fallbackTaskTitle,
              issueNumber: payload?.issueNumber,
              taskNotes: payload?.taskNotes,
              timeSpent: payload?.timeSpent,
              completedAt: payload?.completedAt,
              status: payload?.status,
              beforeImagePath: payload?.beforeImagePath,
              beforeCaption: payload?.beforeCaption,
              beforeCapturedAt: payload?.beforeCapturedAt,
              afterImagePath: payload?.afterImagePath,
              afterCaption: payload?.afterCaption,
              afterCapturedAt: payload?.afterCapturedAt,
            },
          ];

    const resolvedItems = [];
    for (const raw of rawItems) {
      let beforeDataUrl = null;
      if (raw?.beforeImagePath) {
        const loaded = await readCaptureDataUrlFromDisk(raw.beforeImagePath, backupDir);
        beforeDataUrl = loaded?.dataUrl || null;
      }
      let afterDataUrl = null;
      if (raw?.afterImagePath) {
        const loaded = await readCaptureDataUrlFromDisk(raw.afterImagePath, backupDir);
        afterDataUrl = loaded?.dataUrl || null;
      }
      resolvedItems.push({
        taskTitle: String(raw?.taskTitle || 'To-Do Item').trim() || 'To-Do Item',
        issueNumber: String(raw?.issueNumber || '').trim().slice(0, 32),
        taskNotes: String(raw?.taskNotes || '').trim().slice(0, 1200),
        timeSpent: String(raw?.timeSpent || '').trim().slice(0, 60),
        completedAt: String(raw?.completedAt || '').trim().slice(0, 60),
        status: String(raw?.status || 'todo').trim().slice(0, 30),
        groupKey: String(raw?.groupKey || '').trim().slice(0, 120),
        groupLabel: String(raw?.groupLabel || '').trim().slice(0, 140),
        groupTimeTotal: String(raw?.groupTimeTotal || '').trim().slice(0, 60),
        groupItemCount:
          typeof raw?.groupItemCount === 'number' && Number.isFinite(raw.groupItemCount)
            ? Math.max(0, Math.round(raw.groupItemCount))
            : undefined,
        beforeDataUrl,
        beforeCaption: String(raw?.beforeCaption || '').trim(),
        beforeCapturedAt: String(raw?.beforeCapturedAt || '').trim(),
        afterDataUrl,
        afterCaption: String(raw?.afterCaption || '').trim(),
        afterCapturedAt: String(raw?.afterCapturedAt || '').trim(),
      });
    }

    const taskCount = resolvedItems.length;
    const defaultFileName = sanitizePdfFileName(
      payload?.fileName ||
        (taskCount > 1
          ? `Change-Sheet-${projectName}-${taskCount}-Tasks-${new Date().toISOString().slice(0, 10)}.pdf`
          : `Change-Sheet-${projectName}-${resolvedItems[0].taskTitle}-${new Date().toISOString().slice(0, 10)}.pdf`)
    );
    const defaultDir = resolveDefaultBackupDir(backupDir);
    const dirExists = await pathExistsAsync(defaultDir);
    const saveResult = await dialog.showSaveDialog(mainWindow || undefined, {
      title: 'Export Before & After Change Sheet PDF',
      defaultPath: path.join(dirExists ? defaultDir : app.getPath('documents'), defaultFileName),
      filters: [{ name: 'PDF Document', extensions: ['pdf'] }],
    });

    if (saveResult.canceled || !saveResult.filePath) {
      return { ok: false, canceled: true };
    }

    const rawDesign = payload?.design && typeof payload.design === 'object' ? payload.design : {};
    const design = {
      tasksPerSheet: rawDesign.tasksPerSheet === 2 ? 2 : 1,
      groupBy:
        rawDesign.groupBy === 'status' ||
        rawDesign.groupBy === 'parent_task' ||
        rawDesign.groupBy === 'priority' ||
        rawDesign.groupBy === 'logged_date' ||
        rawDesign.groupBy === 'billing'
          ? rawDesign.groupBy
          : 'none',
      showCoverSheet: rawDesign.showCoverSheet !== false,
      coverTitle:
        String(rawDesign.coverTitle ?? 'Before & After Change Summary').trim().slice(0, 90) ||
        'Before & After Change Summary',
      coverSubtitle: String(
        rawDesign.coverSubtitle ?? 'Project Task Delivery & Visual Verification Report'
      )
        .trim()
        .slice(0, 120),
      showCoverClientName: rawDesign.showCoverClientName !== false,
      showCoverProjectName: rawDesign.showCoverProjectName !== false,
      showCoverTaskList: rawDesign.showCoverTaskList !== false,
      showCoverIssueNumber: rawDesign.showCoverIssueNumber !== false,
      showCoverCompletionTime: rawDesign.showCoverCompletionTime !== false,
      showCoverTimePerTask: rawDesign.showCoverTimePerTask !== false,
      showCoverTotalTime: rawDesign.showCoverTotalTime !== false,
      showCoverNotes: rawDesign.showCoverNotes !== false,
      showKicker: rawDesign.showKicker !== false,
      sheetHeaderLabel:
        String(rawDesign.sheetHeaderLabel ?? 'Before & After Change Sheet').trim().slice(0, 80) ||
        'Before & After Change Sheet',
      showItemCounter: rawDesign.showItemCounter !== false,
      showTaskTitle: rawDesign.showTaskTitle !== false,
      showIssueNumber: rawDesign.showIssueNumber !== false,
      showClientName: rawDesign.showClientName !== false,
      showProjectName: rawDesign.showProjectName !== false,
      showTimeSpent: rawDesign.showTimeSpent !== false,
      showExportDate: rawDesign.showExportDate !== false,
      showHeaderDivider: rawDesign.showHeaderDivider !== false,
      showBeforeFrame: rawDesign.showBeforeFrame !== false,
      showAfterFrame: rawDesign.showAfterFrame !== false,
      beforeLabel:
        String(rawDesign.beforeLabel ?? 'BEFORE CHANGE').trim().slice(0, 40) || 'BEFORE CHANGE',
      afterLabel:
        String(rawDesign.afterLabel ?? 'AFTER CHANGE').trim().slice(0, 40) || 'AFTER CHANGE',
      showFrameLabels: rawDesign.showFrameLabels !== false,
      showTimestamps: rawDesign.showTimestamps !== false,
      showCaptions: rawDesign.showCaptions !== false,
      hideEmptyCaptions: Boolean(rawDesign.hideEmptyCaptions),
      showFrameBorders: rawDesign.showFrameBorders !== false,
      showNotes: rawDesign.showNotes !== false,
      showFooter: rawDesign.showFooter !== false,
      showPreparedBy: rawDesign.showPreparedBy !== false,
      showFooterProjectDate: rawDesign.showFooterProjectDate !== false,
      showPageNumbers: rawDesign.showPageNumbers !== false,
      accentTheme:
        rawDesign.accentTheme === 'monochrome' ||
        rawDesign.accentTheme === 'emerald' ||
        rawDesign.accentTheme === 'amber'
          ? rawDesign.accentTheme
          : 'blue',
      imageFit: rawDesign.imageFit === 'cover' ? 'cover' : 'contain',
      density: rawDesign.density === 'compact' ? 'compact' : 'standard',
    };
    const isGroupedPresentation =
      design.groupBy !== 'none' && resolvedItems.some((item) => Boolean(item.groupKey));
    const capturedItems = [];
    const uncapturedItems = [];
    for (const item of resolvedItems) {
      if (item.beforeDataUrl || item.afterDataUrl) {
        capturedItems.push(item);
      } else {
        uncapturedItems.push(item);
      }
    }
    const orderedItems = isGroupedPresentation
      ? resolvedItems
      : [...capturedItems, ...uncapturedItems];
    const indexedOrdered = orderedItems.map((item, globalIdx) => ({ item, globalIdx }));
    const capturedEntries = indexedOrdered.filter(
      ({ item }) => Boolean(item.beforeDataUrl || item.afterDataUrl)
    );
    const uncapturedEntries = indexedOrdered.filter(
      ({ item }) => !item.beforeDataUrl && !item.afterDataUrl
    );

    const uniqueGroupKeys = [];
    if (isGroupedPresentation) {
      for (const item of orderedItems) {
        const gk = item.groupKey || '__other__';
        if (!uniqueGroupKeys.includes(gk)) uniqueGroupKeys.push(gk);
      }
    }
    const groupNumberByKey = new Map(uniqueGroupKeys.map((k, idx) => [k, idx + 1]));
    const totalGroupsCount = uniqueGroupKeys.length;

    const taskPages = [];
    if (isGroupedPresentation) {
      const seenVisualGroups = new Set();
      let idx = 0;
      while (idx < capturedEntries.length) {
        const first = capturedEntries[idx];
        const gk = first.item.groupKey || '__other__';
        const chunk = [first];
        idx += 1;
        while (
          chunk.length < design.tasksPerSheet &&
          idx < capturedEntries.length &&
          (capturedEntries[idx].item.groupKey || '__other__') === gk
        ) {
          chunk.push(capturedEntries[idx]);
          idx += 1;
        }
        const isFirstVisualOfGroup = !seenVisualGroups.has(gk);
        seenVisualGroups.add(gk);
        taskPages.push({
          entries: chunk,
          groupBanner: isFirstVisualOfGroup
            ? {
                groupNumber: groupNumberByKey.get(gk) ?? 1,
                totalGroups: totalGroupsCount,
                label: first.item.groupLabel || 'Group',
                itemCount: first.item.groupItemCount ?? chunk.length,
                timeTotal: String(first.item.groupTimeTotal || '').trim(),
              }
            : null,
        });
      }
    } else {
      for (let i = 0; i < capturedEntries.length; i += design.tasksPerSheet) {
        taskPages.push({
          entries: capturedEntries.slice(i, i + design.tasksPerSheet),
          groupBanner: null,
        });
      }
    }
    const hasCoverSheet = Boolean(design.showCoverSheet);
    if (!design.showBeforeFrame && !design.showAfterFrame) {
      design.showBeforeFrame = true;
      design.showAfterFrame = true;
    }

    const themePalettes = {
      blue: {
        kickerColor: '#0284C7',
        headerRuleColor: '#CBD5E1',
        beforeBadgeBg: '#FEF2F2',
        beforeBadgeText: '#DC2626',
        afterBadgeBg: '#ECFDF5',
        afterBadgeText: '#059669',
      },
      monochrome: {
        kickerColor: '#334155',
        headerRuleColor: '#0f172a',
        beforeBadgeBg: '#e2e8f0',
        beforeBadgeText: '#0f172a',
        afterBadgeBg: '#0f172a',
        afterBadgeText: '#ffffff',
      },
      emerald: {
        kickerColor: '#059669',
        headerRuleColor: '#CBD5E1',
        beforeBadgeBg: '#FEF2F2',
        beforeBadgeText: '#DC2626',
        afterBadgeBg: '#ECFDF5',
        afterBadgeText: '#059669',
      },
      amber: {
        kickerColor: '#b45309',
        headerRuleColor: '#CBD5E1',
        beforeBadgeBg: '#FEF2F2',
        beforeBadgeText: '#DC2626',
        afterBadgeBg: '#ECFDF5',
        afterBadgeText: '#059669',
      },
    };
    const theme = themePalettes[design.accentTheme];
    const isPortrait = orientation === 'portrait';
    const isCompact = design.density === 'compact';
    const frameCount = (design.showBeforeFrame ? 1 : 0) + (design.showAfterFrame ? 1 : 0);

    const renderFrame = (
      label,
      badgeBg,
      badgeColor,
      dataUrl,
      caption,
      capturedAt,
      isSingleShot = false
    ) => {
      const showFrameHeader = isSingleShot
        ? design.showTimestamps && Boolean(capturedAt)
        : design.showFrameLabels || design.showTimestamps;
      const trimmedCaption = String(caption || '').trim();
      const shouldRenderCaption =
        design.showCaptions && (!design.hideEmptyCaptions || trimmedCaption.length > 0);
      return `
      <div class="frame-card${design.showFrameBorders ? '' : ' borderless'}">
        ${
          showFrameHeader
            ? `<div class="frame-header">
          ${
            !isSingleShot && design.showFrameLabels
              ? `<span class="frame-badge" style="background:${badgeBg};color:${badgeColor};">${escapePdfHtml(label)}</span>`
              : '<span></span>'
          }
          ${
            design.showTimestamps
              ? `<span class="frame-time">${capturedAt ? escapePdfHtml(capturedAt) : 'Timestamp not recorded'}</span>`
              : ''
          }
        </div>`
            : ''
        }
        <div class="image-stage">
          ${
            dataUrl
              ? `<img src="${dataUrl}" alt="${escapePdfHtml(isSingleShot ? 'Task screenshot' : label)}" />`
              : `<div class="empty-stage">No ${escapePdfHtml(label.toLowerCase())} image attached</div>`
          }
        </div>
        ${
          shouldRenderCaption
            ? `<div class="frame-caption">
          ${trimmedCaption ? escapePdfHtml(trimmedCaption) : '<span class="caption-muted">No caption provided.</span>'}
        </div>`
            : ''
        }
      </div>`;
    };

    const isDefaultBeforeAfterLabel =
      design.sheetHeaderLabel.toLowerCase() === 'before & after change sheet';

    const completedCount = orderedItems.filter(
      (it) => it.status === 'done' || Boolean(it.completedAt)
    ).length;

    const getItemGroupKey = isGroupedPresentation
      ? (item) => item.groupKey || '__other__'
      : null;

    const paginateCoverItems = (items) => {
      if (!design.showCoverTaskList || items.length === 0) {
        return [{ entries: [], dense: false }];
      }
      const dense = items.length > (isPortrait ? 14 : 8);
      const titleCharsPerLine = isPortrait ? 44 : 74;
      const baseRowPx = dense ? 27 : isCompact ? 30 : 34;
      const groupHeaderPx = dense ? 25 : isCompact ? 27 : 30;
      const firstPageBudget = isPortrait
        ? isCompact
          ? 725
          : 665
        : isCompact
          ? 425
          : 365;
      const contPageBudget = isPortrait
        ? isCompact
          ? 910
          : 855
        : isCompact
          ? 585
          : 530;
      const showTotalRow = design.showCoverTotalTime && design.showCoverTimePerTask;
      const hasCoverNotes = Boolean(design.showCoverNotes && customNotes);
      const lastPageReserve = (showTotalRow ? 38 : 0) + (hasCoverNotes ? 86 : 0);

      const estimateRowHeight = (item) => {
        const titleLen = Math.max(1, String(item.taskTitle || '').trim().length);
        const wrappedLines = Math.max(1, Math.ceil(titleLen / titleCharsPerLine));
        return baseRowPx + (wrappedLines - 1) * 15;
      };

      const computePageUsedPx = (list) => {
        let used = 0;
        let prevGroup = undefined;
        for (let i = 0; i < list.length; i++) {
          const gk = getItemGroupKey ? getItemGroupKey(list[i].item) : undefined;
          if (gk && (i === 0 || gk !== prevGroup)) {
            used += groupHeaderPx;
          }
          prevGroup = gk;
          used += estimateRowHeight(list[i].item);
        }
        return used;
      };

      const pages = [];
      let currentEntries = [];
      let currentUsedPx = 0;
      let currentLastGroup = undefined;

      for (let idx = 0; idx < items.length; idx++) {
        const item = items[idx];
        const gk = getItemGroupKey ? getItemGroupKey(item) : undefined;
        const needsGroupHeader =
          Boolean(gk) && (currentEntries.length === 0 || gk !== currentLastGroup);
        const rowPx = estimateRowHeight(item) + (needsGroupHeader ? groupHeaderPx : 0);
        const budgetPx = pages.length === 0 ? firstPageBudget : contPageBudget;
        if (currentEntries.length > 0 && currentUsedPx + rowPx > budgetPx) {
          pages.push({ entries: currentEntries, usedPx: currentUsedPx, budgetPx });
          currentEntries = [{ item, globalIdx: idx }];
          currentLastGroup = gk;
          currentUsedPx = estimateRowHeight(item) + (gk ? groupHeaderPx : 0);
        } else {
          currentEntries.push({ item, globalIdx: idx });
          currentLastGroup = gk;
          currentUsedPx += rowPx;
        }
      }
      if (currentEntries.length > 0) {
        const budgetPx = pages.length === 0 ? firstPageBudget : contPageBudget;
        pages.push({ entries: currentEntries, usedPx: currentUsedPx, budgetPx });
      }
      if (pages.length > 0 && lastPageReserve > 0) {
        const last = pages[pages.length - 1];
        if (last.usedPx + lastPageReserve > last.budgetPx && last.entries.length > 1) {
          const overflowEntries = [];
          while (last.entries.length > 1 && last.usedPx + lastPageReserve > last.budgetPx) {
            const moved = last.entries.pop();
            last.usedPx = computePageUsedPx(last.entries);
            overflowEntries.unshift(moved);
          }
          if (overflowEntries.length > 0) {
            pages.push({
              entries: overflowEntries,
              usedPx: computePageUsedPx(overflowEntries),
              budgetPx: contPageBudget,
            });
          }
        }
      }
      return pages.map((page) => ({ entries: page.entries, dense }));
    };

    const showTrailingNotesOnTextList = Boolean(
      design.showNotes &&
        customNotes &&
        taskPages.length === 0 &&
        (!hasCoverSheet || !design.showCoverNotes)
    );

    const paginateTextItems = (entries) => {
      if (entries.length === 0) return [];
      const titleCharsPerLine = isPortrait ? 48 : 80;
      const noteCharsPerLine = isPortrait ? 58 : 96;
      const baseRowPx = isCompact ? 32 : 38;
      const groupHeaderPx = isCompact ? 27 : 31;
      const pageBudget = isPortrait
        ? isCompact
          ? 905
          : 845
        : isCompact
          ? 580
          : 520;
      const lastPageReserve = showTrailingNotesOnTextList ? 84 : 0;

      const estimateRowHeight = (item) => {
        const titleLen = Math.max(1, String(item.taskTitle || '').trim().length);
        const titleLines = Math.max(1, Math.ceil(titleLen / titleCharsPerLine));
        let height = baseRowPx + (titleLines - 1) * 16;
        if (design.showNotes) {
          const trimmedNotes = String(item.taskNotes || '').trim();
          if (trimmedNotes) {
            const paragraphs = trimmedNotes.split(/\r?\n/);
            let noteLines = 0;
            for (const para of paragraphs) {
              noteLines += Math.max(1, Math.ceil(para.length / noteCharsPerLine));
            }
            height += 6 + noteLines * 15;
          }
        }
        return height;
      };

      const computePageUsedPx = (list) => {
        let used = 0;
        let prevGroup = undefined;
        for (let i = 0; i < list.length; i++) {
          const gk = getItemGroupKey ? getItemGroupKey(list[i].item) : undefined;
          if (gk && (i === 0 || gk !== prevGroup)) {
            used += groupHeaderPx;
          }
          prevGroup = gk;
          used += estimateRowHeight(list[i].item);
        }
        return used;
      };

      const pages = [];
      let currentEntries = [];
      let currentUsedPx = 0;
      let currentLastGroup = undefined;
      for (const entry of entries) {
        const gk = getItemGroupKey ? getItemGroupKey(entry.item) : undefined;
        const needsGroupHeader =
          Boolean(gk) && (currentEntries.length === 0 || gk !== currentLastGroup);
        const rowPx = estimateRowHeight(entry.item) + (needsGroupHeader ? groupHeaderPx : 0);
        if (currentEntries.length > 0 && currentUsedPx + rowPx > pageBudget) {
          pages.push({ entries: currentEntries, usedPx: currentUsedPx });
          currentEntries = [entry];
          currentLastGroup = gk;
          currentUsedPx = estimateRowHeight(entry.item) + (gk ? groupHeaderPx : 0);
        } else {
          currentEntries.push(entry);
          currentLastGroup = gk;
          currentUsedPx += rowPx;
        }
      }
      if (currentEntries.length > 0) {
        pages.push({ entries: currentEntries, usedPx: currentUsedPx });
      }
      if (pages.length > 0 && lastPageReserve > 0) {
        const last = pages[pages.length - 1];
        if (last.usedPx + lastPageReserve > pageBudget && last.entries.length > 1) {
          const overflowEntries = [];
          while (last.entries.length > 1 && last.usedPx + lastPageReserve > pageBudget) {
            const moved = last.entries.pop();
            last.usedPx = computePageUsedPx(last.entries);
            overflowEntries.unshift(moved);
          }
          if (overflowEntries.length > 0) {
            pages.push({
              entries: overflowEntries,
              usedPx: computePageUsedPx(overflowEntries),
            });
          }
        }
      }
      return pages.map((p) => p.entries);
    };

    const coverPages = hasCoverSheet ? paginateCoverItems(orderedItems) : [];
    const textListPages = paginateTextItems(uncapturedEntries);
    const totalPages = coverPages.length + taskPages.length + textListPages.length;

    const seenCoverGroups = new Set();
    const coverSheetsHtml = coverPages
      .map((coverPage, coverPageIdx) => {
        const pageNumber = coverPageIdx + 1;
        const isFirstCoverPage = coverPageIdx === 0;
        const isLastCoverPage = coverPageIdx === coverPages.length - 1;
        const denseCoverTable = coverPage.dense;
        const coverFooterRightParts = [];
        if (design.showFooterProjectDate) {
          coverFooterRightParts.push(escapePdfHtml(projectName));
          coverFooterRightParts.push(escapePdfHtml(exportDate));
        }
        if (design.showPageNumbers && totalPages > 1) {
          coverFooterRightParts.push(`Page ${pageNumber} of ${totalPages}`);
        }
        const showCoverFooterRow =
          design.showFooter && (design.showPreparedBy || coverFooterRightParts.length > 0);
        const coverTableColCount =
          3 +
          (design.showCoverIssueNumber ? 1 : 0) +
          (design.showCoverCompletionTime ? 1 : 0) +
          (design.showCoverTimePerTask ? 1 : 0);

        let prevPageGroupKey = undefined;
        const coverRowsHtml = coverPage.entries
          .map(({ item, globalIdx }) => {
            const gk = isGroupedPresentation ? item.groupKey || '__other__' : undefined;
            let groupHeaderHtml = '';
            if (gk && gk !== prevPageGroupKey) {
              const isContinuedGroup = seenCoverGroups.has(gk);
              seenCoverGroups.add(gk);
              const gNum = groupNumberByKey.get(gk) ?? 1;
              const gLabel = item.groupLabel || 'Group';
              const gCount = item.groupItemCount ?? 1;
              const gTime = String(item.groupTimeTotal || '').trim();
              groupHeaderHtml = `<tr class="group-header-row">
              <td colspan="${coverTableColCount}">
                <div class="group-header-cell">
                  <span class="group-header-left">
                    <span class="group-index-badge">Group ${gNum}</span>
                    <span class="group-header-title">${escapePdfHtml(gLabel)}${isContinuedGroup ? ' (Continued)' : ''}</span>
                    <span class="group-header-count">${gCount} ${gCount === 1 ? 'task' : 'tasks'}</span>
                  </span>
                  ${design.showCoverTimePerTask && gTime ? `<span class="group-header-time">${escapePdfHtml(gTime)}</span>` : ''}
                </div>
              </td>
            </tr>`;
            }
            prevPageGroupKey = gk;

            const statusLabel =
              item.status === 'done'
                ? 'Done'
                : item.status === 'in_progress'
                  ? 'In Progress'
                  : item.status === 'review'
                    ? 'In Review'
                    : 'To Do';
            const statusClass =
              item.status === 'done'
                ? 'status-done'
                : item.status === 'in_progress'
                  ? 'status-progress'
                  : item.status === 'review'
                    ? 'status-review'
                    : 'status-todo';
            const issueText = String(item.issueNumber || '').trim();
            return `${groupHeaderHtml}<tr>
          <td class="col-num">${globalIdx + 1}</td>
          ${
            design.showCoverIssueNumber
              ? `<td class="col-issue${issueText ? '' : ' col-issue-empty'}">${escapePdfHtml(issueText || '—')}</td>`
              : ''
          }
          <td class="col-title">${escapePdfHtml(item.taskTitle)}</td>
          <td class="col-status"><span class="status-pill ${statusClass}">${statusLabel}</span></td>
          ${
            design.showCoverCompletionTime
              ? `<td class="col-completed">${escapePdfHtml(item.completedAt || '—')}</td>`
              : ''
          }
          ${
            design.showCoverTimePerTask
              ? `<td class="col-time">${escapePdfHtml(item.timeSpent || '—')}</td>`
              : ''
          }
        </tr>`;
          })
          .join('\n');

        const totalColSpan =
          3 + (design.showCoverIssueNumber ? 1 : 0) + (design.showCoverCompletionTime ? 1 : 0);

        return `
  <div class="sheet cover-sheet">
    <div class="cover-header">
      <div class="header-left">
        <div class="header-kicker">${
          isFirstCoverPage
            ? `Cover Sheet · Project Delivery Summary${coverPages.length > 1 ? ` (Sheet 1 of ${coverPages.length})` : ''}`
            : `Cover Sheet · Continued (Sheet ${coverPageIdx + 1} of ${coverPages.length})`
        }</div>
        <div class="${isFirstCoverPage ? 'cover-title' : 'cover-title cover-title-cont'}">${escapePdfHtml(design.coverTitle)}</div>
        ${isFirstCoverPage && design.coverSubtitle ? `<div class="cover-subtitle">${escapePdfHtml(design.coverSubtitle)}</div>` : ''}
      </div>
      ${
        design.showExportDate
          ? `<div class="header-right">
        <div class="export-label">Export Date</div>
        <div class="export-date">${escapePdfHtml(exportDate)}</div>
      </div>`
          : ''
      }
    </div>

    ${
      isFirstCoverPage
        ? `<div class="cover-meta-grid">
      ${
        design.showCoverProjectName
          ? `<div class="cover-kpi"><div class="cover-kpi-label">Project</div><div class="cover-kpi-val">${escapePdfHtml(projectName)}</div></div>`
          : ''
      }
      ${
        design.showCoverClientName
          ? `<div class="cover-kpi"><div class="cover-kpi-label">Client</div><div class="cover-kpi-val">${escapePdfHtml(clientName)}</div></div>`
          : ''
      }
      <div class="cover-kpi">
        <div class="cover-kpi-label">To-Dos Included</div>
        <div class="cover-kpi-val mono">${taskCount} ${taskCount === 1 ? 'task' : 'tasks'} <span class="cover-kpi-sub">(${completedCount} done)</span></div>
      </div>
      ${
        design.showCoverTotalTime
          ? `<div class="cover-kpi cover-kpi-accent"><div class="cover-kpi-label">Total Time Used</div><div class="cover-kpi-val mono">${escapePdfHtml(totalTimeUsed || '—')}</div></div>`
          : ''
      }
    </div>`
        : ''
    }

    ${
      design.showCoverTaskList
        ? `<div class="cover-table-wrap">
      <div class="cover-section-heading">${
        isFirstCoverPage ? 'Included To-Do Summary' : 'Included To-Do Summary (Continued)'
      }</div>
      <table class="cover-table${denseCoverTable ? ' dense' : ''}">
        <thead>
          <tr>
            <th class="col-num">#</th>
            ${design.showCoverIssueNumber ? '<th class="col-issue">Issue / #</th>' : ''}
            <th class="col-title">To-Do Name</th>
            <th class="col-status">Status</th>
            ${design.showCoverCompletionTime ? '<th class="col-completed">Completion Time</th>' : ''}
            ${design.showCoverTimePerTask ? '<th class="col-time">Time Used</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${coverRowsHtml}
        </tbody>
        ${
          isLastCoverPage && design.showCoverTotalTime && design.showCoverTimePerTask
            ? `<tfoot>
          <tr>
            <td colspan="${totalColSpan}" class="cover-total-label">Total Time Used (${taskCount} ${taskCount === 1 ? 'task' : 'tasks'})</td>
            <td class="cover-total-val">${escapePdfHtml(totalTimeUsed || '—')}</td>
          </tr>
        </tfoot>`
            : ''
        }
      </table>
    </div>`
        : '<div class="cover-spacer"></div>'
    }

    ${
      isLastCoverPage && design.showCoverNotes && customNotes
        ? `<div class="notes-box"><div class="notes-title">Delivery &amp; Revision Notes</div><div class="notes-body">${escapePdfHtml(customNotes)}</div></div>`
        : ''
    }

    ${
      showCoverFooterRow
        ? `<div class="footer">
      <div>${design.showPreparedBy ? `Prepared by <strong>${escapePdfHtml(preparedBy)}</strong>` : ''}</div>
      <div>${coverFooterRightParts.join(' · ')}</div>
    </div>`
        : ''
    }
  </div>`;
      })
      .join('\n');

    const renderTaskSlot = (item, globalIdx, isDualPage, slotIdx) => {
      const hasBefore = Boolean(item.beforeDataUrl);
      const hasAfter = Boolean(item.afterDataUrl);
      const isTextOnlySummary = !hasBefore && !hasAfter;
      const isSingleShot =
        (hasBefore && !hasAfter && design.showBeforeFrame) ||
        (!hasBefore && hasAfter && design.showAfterFrame);
      const renderBefore = !isTextOnlySummary && (isSingleShot ? hasBefore : design.showBeforeFrame);
      const renderAfter = !isTextOnlySummary && (isSingleShot ? hasAfter : design.showAfterFrame);
      const pageFrameCount = (renderBefore ? 1 : 0) + (renderAfter ? 1 : 0);
      const isSideBySidePair =
        !isTextOnlySummary && pageFrameCount === 2 && (isDualPage || !isPortrait);
      const pageHeaderKicker =
        isTextOnlySummary && isDefaultBeforeAfterLabel
          ? 'Task Summary'
          : isSingleShot && isDefaultBeforeAfterLabel
            ? 'Task Report'
            : design.sheetHeaderLabel;

      const issueNumberText = String(item.issueNumber || '').trim();
      const showIssueTag = design.showIssueNumber && Boolean(issueNumberText);
      const showLeftHeader =
        design.showKicker ||
        design.showTaskTitle ||
        showIssueTag ||
        design.showClientName ||
        design.showProjectName ||
        design.showTimeSpent;
      const showHeader = showLeftHeader || (design.showExportDate && !isDualPage);
      const taskNoteText = item.taskNotes || '';
      const slotCustomNotes = isDualPage ? '' : customNotes;
      const showBothNotes = Boolean(
        taskNoteText && slotCustomNotes && taskNoteText !== slotCustomNotes
      );
      const summaryDateText = (item.completedAt || '').trim() || exportDate;
      const statusLabel =
        item.status === 'done'
          ? 'Done'
          : item.status === 'in_progress'
            ? 'In Progress'
            : item.status === 'review'
              ? 'In Review'
              : 'To Do';
      const statusClass =
        item.status === 'done'
          ? 'status-done'
          : item.status === 'in_progress'
            ? 'status-progress'
            : item.status === 'review'
              ? 'status-review'
              : 'status-todo';

      const notesBoxHtml =
        !isTextOnlySummary && design.showNotes && (taskNoteText || slotCustomNotes)
          ? `<div class="notes-box">${
              taskNoteText
                ? `<div><div class="notes-title">Task Notes</div><div class="notes-body">${escapePdfHtml(taskNoteText)}</div></div>`
                : ''
            }${
              slotCustomNotes && (!taskNoteText || showBothNotes)
                ? `<div${showBothNotes ? ' class="notes-divider"' : ''}><div class="notes-title">Revision Notes</div><div class="notes-body">${escapePdfHtml(slotCustomNotes)}</div></div>`
                : ''
            }</div>`
          : '';

      const textSummaryBodyHtml = `
      <div class="text-summary-card">
        <div class="text-summary-eyebrow">
          <span>Text Summary · No Visual Capture Attached</span>
          <span class="status-pill ${statusClass}">${statusLabel}</span>
        </div>
        <div class="text-summary-grid">
          <div class="text-summary-cell">
            <div class="text-summary-label">Task / Deliverable</div>
            <div class="text-summary-val">${showIssueTag ? `<span class="issue-badge issue-badge-sm">${escapePdfHtml(issueNumberText)}</span>` : ''}${escapePdfHtml(item.taskTitle)}</div>
          </div>
          <div class="text-summary-cell">
            <div class="text-summary-label">Time Spent</div>
            <div class="text-summary-val mono">${escapePdfHtml(item.timeSpent || '—')}</div>
          </div>
          <div class="text-summary-cell">
            <div class="text-summary-label">${item.completedAt ? 'Completed Date' : 'Report Date'}</div>
            <div class="text-summary-val mono">${escapePdfHtml(summaryDateText)}</div>
          </div>
        </div>
        <div class="text-summary-notes">
          <div class="notes-title">Notes &amp; Activity Summary</div>
          ${
            taskNoteText
              ? `<div class="notes-body">${escapePdfHtml(taskNoteText)}</div>`
              : !slotCustomNotes
                ? `<div class="text-summary-muted">No additional notes recorded for this item.</div>`
                : ''
          }
          ${
            slotCustomNotes && (!taskNoteText || showBothNotes)
              ? `<div${showBothNotes ? ' class="notes-divider"' : ''}><div class="notes-title">Revision Notes</div><div class="notes-body">${escapePdfHtml(slotCustomNotes)}</div></div>`
              : ''
          }
        </div>
      </div>`;

      return `
    <div class="${isDualPage ? 'task-slot' : 'single-slot'}${isTextOnlySummary ? ' text-summary-slot' : ''}">
      ${
        showHeader
          ? `<div class="header${design.showHeaderDivider ? '' : ' no-rule'}">
        <div class="header-left">
          ${
            design.showKicker
              ? `<div class="header-kicker">${
                  isGroupedPresentation && item.groupLabel
                    ? `${escapePdfHtml(item.groupLabel)} · `
                    : ''
                }${escapePdfHtml(pageHeaderKicker)}${
                  design.showItemCounter && taskCount > 1
                    ? ` · Item ${globalIdx + 1} of ${taskCount}`
                    : ''
                }</div>`
              : ''
          }
          ${
            design.showTaskTitle
              ? `<div class="header-title">${showIssueTag ? `<span class="issue-badge">${escapePdfHtml(issueNumberText)}</span>` : ''}${escapePdfHtml(item.taskTitle)}</div>`
              : ''
          }
          ${
            design.showClientName ||
            design.showProjectName ||
            design.showTimeSpent ||
            (showIssueTag && !design.showTaskTitle)
              ? `<div class="header-meta">
            ${showIssueTag && !design.showTaskTitle ? `<span class="header-meta-issue"><strong>Issue / #:</strong> ${escapePdfHtml(issueNumberText)}</span>` : ''}
            ${design.showClientName ? `<span><strong>Client:</strong> ${escapePdfHtml(clientName)}</span>` : ''}
            ${design.showProjectName ? `<span><strong>Project:</strong> ${escapePdfHtml(projectName)}</span>` : ''}
            ${design.showTimeSpent ? `<span class="header-meta-time"><strong>Time Spent:</strong> ${escapePdfHtml(item.timeSpent || '—')}</span>` : ''}
          </div>`
              : ''
          }
        </div>
        ${
          design.showExportDate && (!isDualPage || slotIdx === 0)
            ? `<div class="header-right">
          <div class="export-label">Export Date</div>
          <div class="export-date">${escapePdfHtml(exportDate)}</div>
        </div>`
            : ''
        }
      </div>`
          : ''
      }

      ${
        isTextOnlySummary
          ? textSummaryBodyHtml
          : `<div class="grid${pageFrameCount === 1 ? ' single-frame' : isSideBySidePair ? ' side-by-side' : ''}">
        ${
          renderBefore
            ? renderFrame(
                design.beforeLabel,
                theme.beforeBadgeBg,
                theme.beforeBadgeText,
                item.beforeDataUrl,
                item.beforeCaption,
                item.beforeCapturedAt,
                isSingleShot
              )
            : ''
        }
        ${
          isSideBySidePair
            ? `<div class="pair-arrow-divider" aria-hidden="true"><span class="pair-arrow-line"></span><span class="pair-arrow-glyph">&rarr;</span><span class="pair-arrow-line"></span></div>`
            : ''
        }
        ${
          renderAfter
            ? renderFrame(
                design.afterLabel,
                theme.afterBadgeBg,
                theme.afterBadgeText,
                item.afterDataUrl,
                item.afterCaption,
                item.afterCapturedAt,
                isSingleShot
              )
            : ''
        }
      </div>`
      }

      ${notesBoxHtml}
    </div>`;
    };

    const sheetsHtml = taskPages
      .map(({ entries: pageEntries, groupBanner }, pageIdx) => {
        const pageNumber = coverPages.length + pageIdx + 1;
        const isDualPage = pageEntries.length > 1;
        const footerRightParts = [];
        if (design.showFooterProjectDate) {
          footerRightParts.push(escapePdfHtml(projectName));
          footerRightParts.push(escapePdfHtml(exportDate));
        }
        if (design.showPageNumbers && totalPages > 1) {
          footerRightParts.push(`Page ${pageNumber} of ${totalPages}`);
        }
        const showFooterRow =
          design.showFooter && (design.showPreparedBy || footerRightParts.length > 0);
        const sheetLevelNotes =
          isDualPage && design.showNotes && customNotes
            ? `<div class="notes-box"><div class="notes-title">Revision Notes</div><div class="notes-body">${escapePdfHtml(customNotes)}</div></div>`
            : '';
        const groupBannerHtml = groupBanner
          ? `<div class="group-section-banner">
              <div class="group-section-left">
                <span class="group-index-badge">Group ${groupBanner.groupNumber}${groupBanner.totalGroups > 1 ? ` of ${groupBanner.totalGroups}` : ''}</span>
                <span class="group-section-title">${escapePdfHtml(groupBanner.label)}</span>
              </div>
              <div class="group-section-meta">
                <span>${groupBanner.itemCount} ${groupBanner.itemCount === 1 ? 'task' : 'tasks'}</span>
                ${design.showTimeSpent && groupBanner.timeTotal ? `<span>· ${escapePdfHtml(groupBanner.timeTotal)}</span>` : ''}
              </div>
            </div>`
          : '';

        return `
  <div class="sheet${isDualPage ? ' dual-sheet' : ''}">
    ${groupBannerHtml}
    <div class="${isDualPage ? 'dual-slots' : 'single-slot-wrap'}">
      ${pageEntries
        .map(({ item, globalIdx }, slotIdx) => renderTaskSlot(item, globalIdx, isDualPage, slotIdx))
        .join('\n')}
    </div>

    ${sheetLevelNotes}

    ${
      showFooterRow
        ? `<div class="footer">
      <div>${design.showPreparedBy ? `Prepared by <strong>${escapePdfHtml(preparedBy)}</strong>` : ''}</div>
      <div>${footerRightParts.join(' · ')}</div>
    </div>`
        : ''
    }
  </div>`;
      })
      .join('\n');

    const seenTextListGroups = new Set();
    const textListSheetsHtml = textListPages
      .map((pageEntries, listPageIdx) => {
        const pageNumber = coverPages.length + taskPages.length + listPageIdx + 1;
        const isLastTextListPage = listPageIdx === textListPages.length - 1;
        const footerRightParts = [];
        if (design.showFooterProjectDate) {
          footerRightParts.push(escapePdfHtml(projectName));
          footerRightParts.push(escapePdfHtml(exportDate));
        }
        if (design.showPageNumbers && totalPages > 1) {
          footerRightParts.push(`Page ${pageNumber} of ${totalPages}`);
        }
        const showFooterRow =
          design.showFooter && (design.showPreparedBy || footerRightParts.length > 0);
        const textListColCount =
          4 + (design.showIssueNumber ? 1 : 0) + (design.showTimeSpent ? 1 : 0);

        let prevListGroupKey = undefined;
        const rowsHtml = pageEntries
          .map(({ item, globalIdx }) => {
            const gk = isGroupedPresentation ? item.groupKey || '__other__' : undefined;
            let groupHeaderHtml = '';
            if (gk && gk !== prevListGroupKey) {
              const isContinuedGroup = seenTextListGroups.has(gk);
              seenTextListGroups.add(gk);
              const gNum = groupNumberByKey.get(gk) ?? 1;
              const gLabel = item.groupLabel || 'Group';
              const gCount = item.groupItemCount ?? 1;
              const gTime = String(item.groupTimeTotal || '').trim();
              groupHeaderHtml = `<tr class="group-header-row">
              <td colspan="${textListColCount}">
                <div class="group-header-cell">
                  <span class="group-header-left">
                    <span class="group-index-badge">Group ${gNum}</span>
                    <span class="group-header-title">${escapePdfHtml(gLabel)}${isContinuedGroup ? ' (Continued)' : ''}</span>
                    <span class="group-header-count">${gCount} ${gCount === 1 ? 'task' : 'tasks'}</span>
                  </span>
                  ${design.showTimeSpent && gTime ? `<span class="group-header-time">${escapePdfHtml(gTime)}</span>` : ''}
                </div>
              </td>
            </tr>`;
            }
            prevListGroupKey = gk;

            const statusLabel =
              item.status === 'done'
                ? 'Done'
                : item.status === 'in_progress'
                  ? 'In Progress'
                  : item.status === 'review'
                    ? 'In Review'
                    : 'To Do';
            const statusClass =
              item.status === 'done'
                ? 'status-done'
                : item.status === 'in_progress'
                  ? 'status-progress'
                  : item.status === 'review'
                    ? 'status-review'
                    : 'status-todo';
            const issueText = String(item.issueNumber || '').trim();
            const noteText = design.showNotes ? String(item.taskNotes || '').trim() : '';
            const dateText = String(item.completedAt || '').trim() || exportDate;
            const timeText = String(item.timeSpent || '').trim() || '—';
            return `${groupHeaderHtml}<tr>
          <td class="col-num">${globalIdx + 1}</td>
          ${
            design.showIssueNumber
              ? `<td class="col-issue${issueText ? '' : ' col-issue-empty'}">${escapePdfHtml(issueText || '—')}</td>`
              : ''
          }
          <td class="col-title">
            <div class="text-list-title">${escapePdfHtml(item.taskTitle)}</div>
            ${noteText ? `<div class="text-list-notes">${escapePdfHtml(noteText)}</div>` : ''}
          </td>
          <td class="col-status"><span class="status-pill ${statusClass}">${statusLabel}</span></td>
          <td class="col-date">${escapePdfHtml(dateText)}</td>
          ${design.showTimeSpent ? `<td class="col-time">${escapePdfHtml(timeText)}</td>` : ''}
        </tr>`;
          })
          .join('\n');

        return `
  <div class="sheet text-list-sheet">
    <div class="header${design.showHeaderDivider ? '' : ' no-rule'}">
      <div class="header-left">
        <div class="header-kicker">Text Summary · Additional Tasks${
          textListPages.length > 1 ? ` · Sheet ${listPageIdx + 1} of ${textListPages.length}` : ''
        }</div>
        <div class="header-title">Additional Task Summary (Text List)</div>
        ${
          design.showClientName || design.showProjectName
            ? `<div class="header-meta">
          ${design.showClientName ? `<span><strong>Client:</strong> ${escapePdfHtml(clientName)}</span>` : ''}
          ${design.showProjectName ? `<span><strong>Project:</strong> ${escapePdfHtml(projectName)}</span>` : ''}
          <span><strong>Items:</strong> ${uncapturedItems.length} ${uncapturedItems.length === 1 ? 'task' : 'tasks'}</span>
        </div>`
            : ''
        }
      </div>
      ${
        design.showExportDate
          ? `<div class="header-right">
        <div class="export-label">Export Date</div>
        <div class="export-date">${escapePdfHtml(exportDate)}</div>
      </div>`
          : ''
      }
    </div>

    <div class="text-list-wrap">
      <table class="cover-table text-list-table">
        <thead>
          <tr>
            <th class="col-num">#</th>
            ${design.showIssueNumber ? '<th class="col-issue">Issue / #</th>' : ''}
            <th class="col-title">Task / Notes</th>
            <th class="col-status">Status</th>
            <th class="col-date">Date</th>
            ${design.showTimeSpent ? '<th class="col-time">Time Spent</th>' : ''}
          </tr>
        </thead>
        <tbody>
          ${rowsHtml}
        </tbody>
      </table>
    </div>

    ${
      isLastTextListPage && showTrailingNotesOnTextList
        ? `<div class="notes-box"><div class="notes-title">Revision Notes</div><div class="notes-body">${escapePdfHtml(customNotes)}</div></div>`
        : ''
    }

    ${
      showFooterRow
        ? `<div class="footer">
      <div>${design.showPreparedBy ? `Prepared by <strong>${escapePdfHtml(preparedBy)}</strong>` : ''}</div>
      <div>${footerRightParts.join(' · ')}</div>
    </div>`
        : ''
    }
  </div>`;
      })
      .join('\n');

    const html = `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8" />
<title>${escapePdfHtml(`Before & After Change Sheet - ${taskCount > 1 ? `${projectName} (${taskCount} Tasks)` : orderedItems[0].taskTitle}`)}</title>
<style>
  @page {
    size: ${isPortrait ? '210mm 297mm' : '297mm 210mm'};
    margin: 0;
  }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body {
    margin: 0;
    padding: 0;
    width: ${isPortrait ? '210mm' : '297mm'};
    background: #ffffff;
    color: #0f172a;
    font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
  }
  .sheet {
    width: ${isPortrait ? '210mm' : '297mm'};
    height: ${isPortrait ? '296.6mm' : '209.6mm'};
    padding: ${isCompact ? '16px 20px' : '24px 30px'};
    display: flex;
    flex-direction: column;
    overflow: hidden;
    background: #ffffff;
    break-inside: avoid;
    page-break-inside: avoid;
  }
  .sheet.dual-sheet {
    padding: ${isCompact ? '12px 18px' : '16px 22px'};
  }
  .single-slot-wrap, .single-slot {
    flex: 1 1 0%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .dual-slots {
    flex: 1 1 0%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    gap: ${isCompact ? '8px' : '10px'};
    overflow: hidden;
  }
  .task-slot {
    flex: 1 1 0%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow: hidden;
  }
  .task-slot.text-summary-slot {
    flex: 0 0 auto;
  }
  .task-slot + .task-slot {
    padding-top: ${isCompact ? '8px' : '10px'};
    border-top: 1px solid #cbd5e1;
  }
  .sheet:not(:last-child) {
    break-after: page;
    page-break-after: always;
  }
  .header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    background: #f1f5f9;
    border-left: 3px solid #0284c7;
    border-top: 1px solid #e2e8f0;
    border-right: 1px solid #e2e8f0;
    border-bottom: 1px solid #cbd5e1;
    border-radius: 0 5px 5px 0;
    padding: ${isCompact ? '6px 10px' : '8px 12px'};
    flex-shrink: 0;
  }
  .header.no-rule {
    border-bottom-color: #e2e8f0;
  }
  .header-left {
    min-width: 0;
    flex: 1;
  }
  .header-kicker {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.12em;
    text-transform: uppercase;
    color: ${theme.kickerColor};
    margin-bottom: 2px;
  }
  .header-title {
    font-size: ${isCompact ? '16px' : '19px'};
    font-weight: 700;
    color: #0f172a;
    line-height: 1.25;
  }
  .header-meta {
    margin-top: ${isCompact ? '3px' : '4px'};
    font-size: 12px;
    color: #475569;
    display: flex;
    flex-wrap: wrap;
    gap: 4px 14px;
  }
  .header-meta strong { color: #0f172a; font-weight: 600; }
  .header-meta-time { font-variant-numeric: tabular-nums; }
  .header-right {
    text-align: right;
    flex-shrink: 0;
  }
  .export-label {
    font-size: 10px;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #64748b;
    font-weight: 600;
  }
  .export-date {
    margin-top: 2px;
    font-size: 13px;
    font-weight: 600;
    color: #0f172a;
    font-variant-numeric: tabular-nums;
  }
  .grid {
    flex: 1 1 0%;
    min-height: 0;
    display: grid;
    grid-template-columns: ${frameCount === 1 || isPortrait ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'};
    grid-template-rows: ${frameCount === 1 || !isPortrait ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'};
    gap: ${isCompact ? '8px' : '12px'};
    margin-top: ${isCompact ? '7px' : '10px'};
    align-items: stretch;
  }
  .grid.side-by-side {
    grid-template-columns: minmax(0, 1fr) 22px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 6px;
  }
  .grid.single-frame {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  .pair-arrow-divider {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    align-self: stretch;
  }
  .pair-arrow-line {
    width: 1px;
    flex: 1 1 0%;
    background: #e2e8f0;
  }
  .pair-arrow-glyph {
    width: 20px;
    height: 20px;
    margin: 5px 0;
    border-radius: 9999px;
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    color: #475569;
    font-size: 11px;
    font-weight: 700;
    display: flex;
    align-items: center;
    justify-content: center;
    line-height: 1;
  }
  .frame-card {
    display: flex;
    flex-direction: column;
    min-width: 0;
    min-height: 0;
    height: 100%;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    overflow: hidden;
    background: #ffffff;
  }
  .frame-card.borderless {
    border: none;
    border-radius: 4px;
  }
  .frame-header {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: ${isCompact ? '4px 10px' : '6px 12px'};
    background: #ffffff;
    border-bottom: 1px solid #e2e8f0;
    flex-shrink: 0;
  }
  .frame-card.borderless .frame-header {
    background: transparent;
    padding-left: 0;
    padding-right: 0;
    border-bottom: none;
    padding-bottom: 4px;
  }
  .frame-badge {
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    padding: 2px 8px;
    border-radius: 4px;
    box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08);
  }
  .frame-time {
    font-size: 11px;
    color: #475569;
    font-variant-numeric: tabular-nums;
  }
  .image-stage {
    flex: 1 1 0%;
    min-width: 0;
    min-height: 0;
    width: 100%;
    display: flex;
    align-items: center;
    justify-content: center;
    background: #f8fafc;
    padding: ${isCompact ? '4px' : '6px'};
    overflow: hidden;
  }
  .frame-card.borderless .image-stage {
    border: 1px solid #cbd5e1;
    border-radius: 4px;
  }
  .image-stage img {
    width: 100%;
    height: 100%;
    object-fit: ${design.imageFit === 'cover' ? 'cover' : 'contain'};
    object-position: center;
    display: block;
    border-radius: 2px;
    border: 1px solid #cbd5e1;
    background: #f8fafc;
  }
  .empty-stage {
    font-size: 12.5px;
    color: #64748b;
    padding: 20px;
    text-align: center;
  }
  .frame-caption {
    padding: ${isCompact ? '5px 10px' : '8px 12px'};
    font-size: 12px;
    line-height: 1.4;
    color: #0f172a;
    border-top: 1px solid #e2e8f0;
    background: #ffffff;
    min-height: ${isCompact ? '28px' : '36px'};
    flex-shrink: 0;
  }
  .caption-muted { color: #94a3b8; font-style: italic; }
  .text-summary-card {
    margin-top: ${isCompact ? '7px' : '10px'};
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    background: #f8fafc;
    overflow: hidden;
    flex: 0 0 auto;
  }
  .dual-sheet .text-summary-card { margin-top: 6px; }
  .text-summary-eyebrow {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
    padding: ${isCompact ? '5px 10px' : '7px 12px'};
    background: #ffffff;
    border-bottom: 1px solid #e2e8f0;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #475569;
  }
  .text-summary-grid {
    display: grid;
    grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr);
    border-bottom: 1px solid #e2e8f0;
    background: #ffffff;
  }
  .text-summary-cell {
    padding: ${isCompact ? '6px 10px' : '8px 12px'};
    min-width: 0;
  }
  .text-summary-cell + .text-summary-cell {
    border-left: 1px solid #e2e8f0;
  }
  .text-summary-label {
    font-size: 9.5px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #64748b;
  }
  .text-summary-val {
    margin-top: 2px;
    font-size: ${isCompact ? '12px' : '13px'};
    font-weight: 600;
    color: #0f172a;
    overflow-wrap: break-word;
  }
  .text-summary-val.mono { font-variant-numeric: tabular-nums; }
  .text-summary-notes {
    padding: ${isCompact ? '8px 10px' : '10px 12px'};
    background: #f8fafc;
  }
  .text-summary-muted {
    font-size: 11.5px;
    color: #64748b;
    font-style: italic;
  }
  .notes-box {
    margin-top: ${isCompact ? '7px' : '10px'};
    padding: ${isCompact ? '6px 10px' : '8px 12px'};
    border: 1px solid #e2e8f0;
    border-radius: 6px;
    background: #f8fafc;
    flex-shrink: 0;
  }
  .notes-divider {
    margin-top: 5px;
    padding-top: 5px;
    border-top: 1px solid #e2e8f0;
  }
  .notes-title {
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.08em;
    text-transform: uppercase;
    color: #475569;
    margin-bottom: 3px;
  }
  .notes-body {
    font-size: 11.5px;
    color: #1e293b;
    line-height: 1.45;
    white-space: pre-wrap;
    overflow-wrap: break-word;
  }
  .footer {
    margin-top: ${isCompact ? '7px' : '10px'};
    padding-top: ${isCompact ? '5px' : '7px'};
    border-top: 1px solid #cbd5e1;
    display: flex;
    justify-content: space-between;
    align-items: center;
    font-size: 11.5px;
    color: #475569;
    flex-shrink: 0;
  }
  .footer strong { color: #0f172a; font-weight: 600; }
  .dual-sheet .header { padding: 5px 10px; }
  .dual-sheet .header-kicker { font-size: 9px; margin-bottom: 1px; }
  .dual-sheet .header-title { font-size: 14.5px; line-height: 1.2; }
  .dual-sheet .header-meta { margin-top: 2px; font-size: 11px; gap: 2px 12px; }
  .dual-sheet .grid {
    grid-template-columns: ${frameCount === 1 ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'};
    grid-template-rows: minmax(0, 1fr);
    gap: 8px;
    margin-top: 6px;
  }
  .dual-sheet .grid.side-by-side {
    grid-template-columns: minmax(0, 1fr) 22px minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
    gap: 6px;
  }
  .dual-sheet .grid.single-frame {
    grid-template-columns: minmax(0, 1fr);
    grid-template-rows: minmax(0, 1fr);
  }
  .dual-sheet .frame-header { padding: 3px 8px; }
  .dual-sheet .frame-badge { font-size: 9.5px; padding: 1.5px 6px; }
  .dual-sheet .frame-time { font-size: 10px; }
  .dual-sheet .image-stage { padding: 3px; }
  .dual-sheet .frame-caption { padding: 4px 8px; font-size: 11px; min-height: 24px; }
  .dual-sheet .notes-box { margin-top: 5px; padding: 4px 8px; }
  .dual-sheet .notes-title { font-size: 9.5px; margin-bottom: 1.5px; }
  .dual-sheet .notes-body { font-size: 10.5px; line-height: 1.35; }
  .dual-sheet .footer { margin-top: 6px; padding-top: 4px; font-size: 11px; }
  .cover-header {
    display: flex;
    justify-content: space-between;
    align-items: flex-start;
    gap: 16px;
    padding-bottom: ${isCompact ? '10px' : '14px'};
    border-bottom: 2.5px solid ${theme.headerRuleColor};
    flex-shrink: 0;
  }
  .cover-title {
    font-size: ${isCompact ? '21px' : '25px'};
    font-weight: 700;
    color: #0f172a;
    line-height: 1.2;
    letter-spacing: -0.01em;
  }
  .cover-subtitle {
    margin-top: 4px;
    font-size: 12.5px;
    color: #475569;
  }
  .cover-meta-grid {
    display: grid;
    grid-template-columns: repeat(auto-fit, minmax(160px, 1fr));
    gap: ${isCompact ? '8px' : '12px'};
    margin-top: ${isCompact ? '12px' : '16px'};
    flex-shrink: 0;
  }
  .cover-kpi {
    border: 1px solid #e2e8f0;
    border-radius: 7px;
    background: #f8fafc;
    padding: ${isCompact ? '8px 11px' : '10px 14px'};
    min-width: 0;
  }
  .cover-kpi-accent {
    border-color: #cbd5e1;
    background: #f1f5f9;
  }
  .cover-kpi-label {
    font-size: 10px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    color: #64748b;
  }
  .cover-kpi-val {
    margin-top: 3px;
    font-size: 14.5px;
    font-weight: 700;
    color: #0f172a;
    white-space: nowrap;
    overflow: hidden;
    text-overflow: ellipsis;
  }
  .cover-kpi-val.mono { font-variant-numeric: tabular-nums; }
  .cover-kpi-sub { font-size: 11.5px; font-weight: 500; color: #64748b; }
  .cover-table-wrap {
    flex: 1 1 0%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    margin-top: ${isCompact ? '12px' : '16px'};
    overflow: hidden;
  }
  .cover-section-heading {
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.09em;
    color: #475569;
    margin-bottom: 6px;
    flex-shrink: 0;
  }
  .cover-table {
    width: 100%;
    border-collapse: collapse;
    border: 1px solid #cbd5e1;
    border-radius: 6px;
    overflow: hidden;
    font-size: 12px;
  }
  .cover-table th {
    background: #f1f5f9;
    color: #334155;
    font-size: 10.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.06em;
    text-align: left;
    padding: ${isCompact ? '6px 9px' : '8px 11px'};
    border-bottom: 1px solid #cbd5e1;
  }
  .cover-table td {
    padding: ${isCompact ? '6px 9px' : '8px 11px'};
    border-bottom: 1px solid #e2e8f0;
    color: #0f172a;
    vertical-align: middle;
  }
  .cover-table.dense th { padding: 5px 8px; }
  .cover-table.dense td { padding: 4.5px 8px; font-size: 11.5px; }
  .cover-table tbody tr:nth-child(even) { background: #fafbfc; }
  .cover-table .col-num { width: 36px; color: #64748b; font-variant-numeric: tabular-nums; }
  .cover-table .col-issue { width: 88px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 600; color: #334155; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table th.col-issue { font-family: inherit; font-size: 10.5px; font-weight: 700; }
  .cover-table .col-issue-empty { color: #94a3b8; font-weight: 400; }
  .cover-table .col-title { font-weight: 500; }
  .issue-badge { display: inline-block; vertical-align: middle; margin-right: 7px; padding: 1px 6px; border-radius: 4px; border: 1px solid #cbd5e1; background: #ffffff; color: #334155; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 600; line-height: 1.35; letter-spacing: 0.01em; font-variant-numeric: tabular-nums; }
  .dual-sheet .issue-badge, .issue-badge-sm { font-size: 10px; padding: 1px 5px; margin-right: 5px; }
  .header-meta-issue { font-variant-numeric: tabular-nums; }
  .cover-table .col-status { width: 98px; white-space: nowrap; }
  .cover-table .col-completed { width: 170px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table .col-date { width: 148px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table .col-time, .cover-table th.col-time { width: 105px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
  .cover-title.cover-title-cont { font-size: ${isCompact ? '17px' : '19px'}; }
  .text-list-wrap {
    flex: 1 1 0%;
    min-height: 0;
    display: flex;
    flex-direction: column;
    margin-top: ${isCompact ? '10px' : '14px'};
    overflow: hidden;
  }
  .text-list-table td { vertical-align: top; }
  .text-list-title {
    font-weight: 600;
    color: #0f172a;
    line-height: 1.35;
    overflow-wrap: break-word;
  }
  .text-list-notes {
    margin-top: 3px;
    font-size: 11px;
    color: #475569;
    line-height: 1.4;
    white-space: pre-wrap;
    overflow-wrap: break-word;
    font-weight: 400;
  }
  .status-pill {
    display: inline-block;
    font-size: 10px;
    font-weight: 700;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    padding: 2px 7px;
    border-radius: 4px;
  }
  .status-done { background: #dcfce7; color: #166534; }
  .status-progress { background: #dbeafe; color: #1e40af; }
  .status-review { background: #fef3c7; color: #92400e; }
  .status-todo { background: #e2e8f0; color: #334155; }
  .cover-table tfoot td {
    background: #f1f5f9;
    border-top: 1.5px solid #cbd5e1;
    border-bottom: none;
    font-weight: 700;
    color: #0f172a;
  }
  .cover-total-val { text-align: right; font-variant-numeric: tabular-nums; }
  .cover-spacer { flex: 1 1 0%; }
  .group-header-row td {
    background: #e2e8f0 !important;
    border-top: 1px solid #cbd5e1;
    border-bottom: 1px solid #cbd5e1;
    padding: ${isCompact ? '4.5px 9px' : '5.5px 11px'} !important;
  }
  .group-header-cell {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 10px;
  }
  .group-header-left {
    display: inline-flex;
    align-items: center;
    gap: 7px;
    min-width: 0;
  }
  .group-index-badge {
    display: inline-block;
    font-size: 9.5px;
    font-weight: 700;
    text-transform: uppercase;
    letter-spacing: 0.08em;
    padding: 1.5px 6px;
    border-radius: 3px;
    background: ${theme.kickerColor};
    color: #ffffff;
    white-space: nowrap;
  }
  .group-header-title { font-size: 11.5px; font-weight: 700; color: #0f172a; }
  .group-header-count { font-size: 10.5px; font-weight: 500; color: #475569; font-variant-numeric: tabular-nums; }
  .group-header-time { font-size: 11px; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .group-section-banner {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 12px;
    padding: ${isCompact ? '4px 10px' : '5px 12px'};
    margin-bottom: ${isCompact ? '6px' : '8px'};
    border-radius: 5px;
    background: #f1f5f9;
    border: 1px solid #cbd5e1;
    border-left: 4px solid ${theme.kickerColor};
    flex-shrink: 0;
  }
  .group-section-left { display: inline-flex; align-items: center; gap: 8px; min-width: 0; }
  .group-section-title { font-size: 12.5px; font-weight: 700; color: #0f172a; }
  .group-section-meta { display: inline-flex; align-items: center; gap: 6px; font-size: 11px; font-weight: 600; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
</style>
</head>
<body>
${coverSheetsHtml}
${sheetsHtml}
${textListSheetsHtml}
</body>
</html>`;

    pdfWindow = new BrowserWindow({
      show: false,
      width: isPortrait ? 794 : 1123,
      height: isPortrait ? 1123 : 794,
      webPreferences: {
        javascript: false,
        nodeIntegration: false,
        contextIsolation: true,
        sandbox: true,
      },
    });

    // Write HTML to a temp file instead of a data: URL so multi-task / high-DPI
    // exports never hit Chromium's ~2 MB URL length cap (ERR_INVALID_URL -300).
    tempHtmlPath = path.join(
      os.tmpdir(),
      `cadence-change-sheet-${process.pid}-${Date.now()}-${Math.random().toString(36).slice(2, 8)}.html`
    );
    await fs.promises.writeFile(tempHtmlPath, html, 'utf8');

    await pdfWindow.loadFile(tempHtmlPath);
    await new Promise((resolve) => setTimeout(resolve, 120));

    const pdfBuffer = await pdfWindow.webContents.printToPDF({
      landscape: !isPortrait,
      pageSize: 'A4',
      preferCSSPageSize: true,
      printBackground: true,
      margins: {
        top: 0,
        bottom: 0,
        left: 0,
        right: 0,
      },
    });

    await fs.promises.mkdir(path.dirname(saveResult.filePath), { recursive: true });
    await fs.promises.writeFile(saveResult.filePath, pdfBuffer);

    return { ok: true, canceled: false, savedPath: saveResult.filePath };
  } catch (err) {
    return {
      ok: false,
      canceled: false,
      error: err instanceof Error ? err.message : 'Failed to generate Change Sheet PDF.',
    };
  } finally {
    if (pdfWindow && !pdfWindow.isDestroyed()) {
      pdfWindow.destroy();
    }
    if (tempHtmlPath) {
      await fs.promises.unlink(tempHtmlPath).catch(() => {});
    }
  }
});

ipcMain.handle('cadence:reveal-file', async (_event, filePath) => {
  try {
    const cleanPath = String(filePath || '').replace(/[\x00-\x1f]/g, '').trim();
    if (!cleanPath) return { ok: false };
    const resolved = path.resolve(cleanPath);
    const ext = path.extname(resolved).toLowerCase();
    if (ext !== '.pdf' && !ALLOWED_CAPTURE_EXTS.has(ext)) {
      return { ok: false };
    }
    if (!(await pathExistsAsync(resolved))) {
      return { ok: false };
    }
    shell.showItemInFolder(resolved);
    return { ok: true };
  } catch {
    return { ok: false };
  }
});

ipcMain.handle('cadence:cancel-external-google-auth', async () => {
  cancelAllPendingExternalAuths('Google sign-in was cancelled.');
  return { ok: true };
});

ipcMain.handle('cadence:start-external-google-auth', async (_event, payload) => {
  const mode = payload?.mode === 'drive' ? 'drive' : 'firebase';
  const scopes = Array.isArray(payload?.scopes)
    ? payload.scopes
        .map((s) => String(s || '').trim())
        .filter((s) => s.startsWith('https://'))
    : [];
  const loginHint =
    typeof payload?.loginHint === 'string' ? payload.loginHint.trim() : '';

  const baseUrl = (process.env.CADENCE_DEV_URL || appUrl || '').replace(/\/+$/, '');
  if (!baseUrl) {
    return {
      ok: false,
      error: 'Local Cadence auth server is not ready yet. Please try again.',
    };
  }

  // Cancel any stale in-flight browser sign-in before starting a fresh one
  cancelAllPendingExternalAuths('Superseded by a new sign-in request.');

  const nonce = crypto.randomBytes(24).toString('hex');
  let callbackUrl = EXTERNAL_AUTH_CALLBACK_PATH;
  let devCallbackServer = null;

  // In dev mode (CADENCE_DEV_URL without localServer), spin up an ephemeral 127.0.0.1 callback receiver
  if (!localServer) {
    try {
      const allowedOrigin = new URL(baseUrl).origin;
      devCallbackServer = http.createServer((req, res) => {
        const reqPath = (req.url || '/').split('?')[0];
        if (reqPath === EXTERNAL_AUTH_CALLBACK_PATH) {
          handleExternalAuthCallbackRequest(req, res, allowedOrigin);
          return;
        }
        res.writeHead(404);
        res.end('Not found');
      });
      await new Promise((resolveListen, rejectListen) => {
        devCallbackServer.once('error', rejectListen);
        devCallbackServer.listen(0, '127.0.0.1', resolveListen);
      });
      const addr = devCallbackServer.address();
      if (addr && typeof addr === 'object' && addr.port) {
        callbackUrl = `http://127.0.0.1:${addr.port}${EXTERNAL_AUTH_CALLBACK_PATH}`;
      }
    } catch {
      if (devCallbackServer) {
        try {
          devCallbackServer.close();
        } catch {
          // Ignore
        }
      }
      return {
        ok: false,
        error: 'Unable to start local loopback listener for Google sign-in.',
      };
    }
  }

  const params = new URLSearchParams({
    cadenceAuthBridge: '1',
    nonce,
    mode,
    callbackUrl,
  });
  if (scopes.length > 0) {
    params.set('scopes', scopes.join(','));
  }
  if (loginHint) {
    params.set('loginHint', loginHint);
  }

  const bridgeUrl = `${baseUrl}/?${params.toString()}`;

  return new Promise((resolve) => {
    const timer = setTimeout(() => {
      const entry = pendingExternalAuths.get(nonce);
      if (!entry) return;
      pendingExternalAuths.delete(nonce);
      if (entry.devCallbackServer) {
        try {
          entry.devCallbackServer.close();
        } catch {
          // Ignore
        }
      }
      resolve({
        ok: false,
        canceled: true,
        error: 'Google sign-in timed out. Please try again.',
      });
    }, EXTERNAL_AUTH_TIMEOUT_MS);

    pendingExternalAuths.set(nonce, {
      resolve,
      timer,
      devCallbackServer,
    });

    shell.openExternal(bridgeUrl).catch((err) => {
      const entry = pendingExternalAuths.get(nonce);
      if (!entry) return;
      pendingExternalAuths.delete(nonce);
      if (entry.timer) clearTimeout(entry.timer);
      if (entry.devCallbackServer) {
        try {
          entry.devCallbackServer.close();
        } catch {
          // Ignore
        }
      }
      resolve({
        ok: false,
        error:
          err instanceof Error
            ? `Could not open system browser: ${err.message}`
            : 'Could not open system browser for Google sign-in.',
      });
    });
  });
});

const {
  configureSessionForGoogleAuth,
  createAgentBrowserHub,
  getStandardChromeUserAgent,
} = require('./agentBrowserHub.cjs');
const { createGmailImapClient } = require('./gmailImapClient.cjs');

const gmailImapClient = createGmailImapClient({
  app,
  safeStorage,
});

const agentBrowserHub = createAgentBrowserHub({
  app,
  getMainWindow: () => mainWindow,
  showMainWindow,
  iconPath: ICON_PATH,
  gmailImapClient,
});

ipcMain.handle('cadence:inbox-hub-open', async (_event, payload) => {
  return agentBrowserHub.openHub(payload || {});
});

ipcMain.on('cadence:inbox-hub-bounds', (_event, bounds) => {
  agentBrowserHub.setBounds(bounds);
});

ipcMain.handle('cadence:inbox-hub-close', async () => {
  return agentBrowserHub.closeHub();
});

ipcMain.handle('cadence:inbox-hub-navigate', async (_event, payload) => {
  return agentBrowserHub.navigate(payload || {});
});

ipcMain.handle('cadence:inbox-hub-external-login', async (_event, payload) => {
  return agentBrowserHub.startExternalBrowserLogin(payload || {});
});

ipcMain.handle('cadence:inbox-hub-finish-external-login', async (_event, payload) => {
  return agentBrowserHub.finishExternalBrowserLogin(payload || {});
});

ipcMain.handle('cadence:inbox-hub-status', async () => {
  return agentBrowserHub.getStatus();
});

ipcMain.handle('cadence:inbox-hub-scan-all', async (_event, payload) => {
  return agentBrowserHub.scanPlatforms(payload || {});
});

ipcMain.handle('cadence:inbox-hub-focus-thread', async (_event, payload) => {
  return agentBrowserHub.focusThread(payload || {});
});

ipcMain.handle('cadence:inbox-hub-read-open-thread', async (_event, payload) => {
  return agentBrowserHub.readOpenThread(payload || {});
});

ipcMain.handle('cadence:open-external-url', async (_event, url) => {
  return agentBrowserHub.openExternalUrl(url);
});

ipcMain.handle('cadence:gmail-imap-get-config', async () => {
  return gmailImapClient.getConfig();
});

ipcMain.handle('cadence:gmail-imap-save-config', async (_event, payload) => {
  return gmailImapClient.saveConfig(payload || {});
});

ipcMain.handle('cadence:gmail-imap-clear-config', async () => {
  return gmailImapClient.clearConfig();
});

ipcMain.handle('cadence:gmail-imap-list', async (_event, payload) => {
  return gmailImapClient.listMessages(payload || {});
});

ipcMain.handle('cadence:gmail-imap-get-message', async (_event, uid) => {
  return gmailImapClient.getMessageByUid(uid);
});

ipcMain.handle('cadence:gmail-imap-mark-read', async (_event, uid) => {
  return gmailImapClient.markMessageAsRead(uid);
});

const savedAttachmentPaths = new Set();

function recordSavedAttachmentPath(filePath) {
  if (!filePath || typeof filePath !== 'string') return;
  const resolved = path.resolve(filePath);
  savedAttachmentPaths.add(resolved);
  if (savedAttachmentPaths.size > 200) {
    const first = savedAttachmentPaths.values().next().value;
    if (first) savedAttachmentPaths.delete(first);
  }
}

ipcMain.handle('cadence:gmail-imap-get-attachment-preview', async (_event, payload) => {
  return gmailImapClient.getAttachmentPreview(payload || {});
});

ipcMain.handle('cadence:gmail-imap-download-attachment', async (_event, payload) => {
  const opts = payload || {};
  let targetDir = '';
  try {
    targetDir = app.getPath('downloads');
  } catch {
    targetDir = '';
  }

  if (opts.useDialog || !targetDir) {
    const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const picked = await dialog.showOpenDialog(parentWin, {
      title: 'Choose Folder to Save Attachment',
      defaultPath: targetDir || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths || picked.filePaths.length === 0) {
      return { ok: false, canceled: true };
    }
    targetDir = picked.filePaths[0];
  }

  const res = await gmailImapClient.downloadAttachment({
    uid: opts.uid,
    partId: opts.partId,
    targetDir,
  });
  if (res && res.ok && res.filePath) {
    recordSavedAttachmentPath(res.filePath);
  }
  return res;
});

ipcMain.handle('cadence:gmail-imap-download-all-attachments', async (_event, payload) => {
  const opts = payload || {};
  let targetDir = '';
  try {
    targetDir = app.getPath('downloads');
  } catch {
    targetDir = '';
  }

  if (opts.useDialog || !targetDir) {
    const parentWin = mainWindow && !mainWindow.isDestroyed() ? mainWindow : undefined;
    const picked = await dialog.showOpenDialog(parentWin, {
      title: 'Choose Folder to Save All Attachments',
      defaultPath: targetDir || undefined,
      properties: ['openDirectory', 'createDirectory'],
    });
    if (picked.canceled || !picked.filePaths || picked.filePaths.length === 0) {
      return { ok: false, canceled: true, files: [] };
    }
    targetDir = picked.filePaths[0];
  }

  const res = await gmailImapClient.downloadAllAttachments({
    uid: opts.uid,
    partIds: opts.partIds,
    targetDir,
  });
  if (res && res.ok && Array.isArray(res.files)) {
    for (const f of res.files) {
      if (f && f.filePath) recordSavedAttachmentPath(f.filePath);
    }
  }
  return res;
});

ipcMain.handle('cadence:attachment-open-path', async (_event, filePath) => {
  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: 'Invalid file path.' };
  }
  const resolved = path.resolve(filePath);
  if (!savedAttachmentPaths.has(resolved)) {
    return { ok: false, error: 'File path is not an authorized downloaded attachment.' };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'File no longer exists at the saved location.' };
  }
  try {
    const errText = await shell.openPath(resolved);
    if (errText) {
      return { ok: false, error: errText };
    }
    return { ok: true };
  } catch (err) {
    return { ok: false, error: err && err.message ? String(err.message) : 'Could not open file.' };
  }
});

ipcMain.handle('cadence:attachment-show-in-folder', async (_event, filePath) => {
  if (!filePath || typeof filePath !== 'string') {
    return { ok: false, error: 'Invalid file path.' };
  }
  const resolved = path.resolve(filePath);
  if (!savedAttachmentPaths.has(resolved)) {
    return { ok: false, error: 'File path is not an authorized downloaded attachment.' };
  }
  if (!fs.existsSync(resolved)) {
    return { ok: false, error: 'File no longer exists at the saved location.' };
  }
  try {
    shell.showItemInFolder(resolved);
    return { ok: true };
  } catch (err) {
    return {
      ok: false,
      error: err && err.message ? String(err.message) : 'Could not reveal file in folder.',
    };
  }
});

ipcMain.handle('cadence:show-desktop-notification', async (_event, payload) => {
  return agentBrowserHub.showDesktopNotification(payload || {});
});

ipcMain.handle('cadence:get-mic-access-status', async () => {
  try {
    if (systemPreferences && typeof systemPreferences.getMediaAccessStatus === 'function') {
      let status = systemPreferences.getMediaAccessStatus('microphone');
      if (
        process.platform === 'darwin' &&
        status === 'not-determined' &&
        typeof systemPreferences.askForMediaAccess === 'function'
      ) {
        const granted = await systemPreferences.askForMediaAccess('microphone');
        status = granted ? 'granted' : 'denied';
      }
      return { status: String(status || 'unknown'), platform: process.platform };
    }
  } catch {
    // Fall through to unknown
  }
  return { status: 'unknown', platform: process.platform };
});

ipcMain.handle('cadence:open-mic-privacy-settings', async () => {
  try {
    if (process.platform === 'win32') {
      await shell.openExternal('ms-settings:privacy-microphone');
      return { ok: true };
    }
    if (process.platform === 'darwin') {
      await shell.openExternal(
        'x-apple.systempreferences:com.apple.preference.security?Privacy_Microphone'
      );
      return { ok: true };
    }
    return { ok: false };
  } catch {
    return { ok: false };
  }
});

// Register Windows AppUserModelID matching electron-builder appId so Windows Action Center
// associates Cadence notifications properly and plays native toast audio when requested.
if (process.platform === 'win32' && typeof app.setAppUserModelId === 'function') {
  app.setAppUserModelId('com.cadence.desktop');
}

// Allow background-triggered Web Audio capture (auto-started Meeting Minutes & notification chimes)
// and disable Chromium's AutomationControlled Blink flag so Google Sign-In works cleanly.
if (app?.commandLine?.appendSwitch) {
  app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');
  app.commandLine.appendSwitch('disable-blink-features', 'AutomationControlled');
}

// Strip Electron/ token from fallback UA early before Chromium creates any webContents
app.userAgentFallback = getCleanDesktopChromeUserAgent(app.userAgentFallback);

// Ensure every created webContents (including Google/Firebase OAuth popups and persist:cadence-agent views)
// immediately strips Electron/x.x.x from its User-Agent before the first request fires.
app.on('web-contents-created', (_event, contents) => {
  if (!contents || contents.isDestroyed()) return;
  contents.setUserAgent(getCleanDesktopChromeUserAgent(contents.getUserAgent()));
  if (contents.session) {
    configureSessionForGoogleAuth(contents.session);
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
    // Use standard desktop Chrome UA + aligned Client Hints so Google Sign-In & OAuth popups work cleanly
    const cleanChromeUa = getCleanDesktopChromeUserAgent(app.userAgentFallback);
    app.userAgentFallback = cleanChromeUa;
    if (session?.defaultSession) {
      configureSessionForGoogleAuth(session.defaultSession);
      session.defaultSession.setUserAgent(cleanChromeUa);
    }
    if (typeof session?.fromPartition === 'function') {
      const agentSession = session.fromPartition('persist:cadence-agent');
      if (agentSession) {
        configureSessionForGoogleAuth(agentSession);
        agentSession.setUserAgent(cleanChromeUa);
      }
    }

    // Auto-grant microphone / audio capture permissions for hands-free Meeting Minutes
    const grantMediaPermissions = (targetSession) => {
      if (!targetSession) return;
      if (typeof targetSession.setPermissionCheckHandler === 'function') {
        targetSession.setPermissionCheckHandler((_webContents, permission) => {
          if (
            permission === 'media' ||
            permission === 'audioCapture' ||
            permission === 'display-capture' ||
            permission === 'microphone' ||
            permission === 'notifications'
          ) {
            return true;
          }
          return true;
        });
      }
      if (typeof targetSession.setPermissionRequestHandler === 'function') {
        targetSession.setPermissionRequestHandler((_webContents, permission, callback) => {
          if (
            permission === 'media' ||
            permission === 'audioCapture' ||
            permission === 'display-capture' ||
            permission === 'microphone'
          ) {
            callback(true);
            return;
          }
          callback(true);
        });
      }
      if (typeof targetSession.setDevicePermissionHandler === 'function') {
        targetSession.setDevicePermissionHandler(() => true);
      }
      // Enable PC system audio loopback for in-memory Live Transcript capture
      if (typeof targetSession.setDisplayMediaRequestHandler === 'function') {
        targetSession.setDisplayMediaRequestHandler(
          async (_request, callback) => {
            try {
              const sources = await desktopCapturer.getSources({ types: ['screen'] });
              if (sources && sources.length > 0) {
                callback({ video: sources[0], audio: 'loopback' });
              } else {
                callback({});
              }
            } catch {
              callback({});
            }
          },
          { useSystemPicker: false }
        );
      }
    };

    grantMediaPermissions(session?.defaultSession);

    if (!process.env.CADENCE_DEV_URL) {
      appUrl = await startLocalRendererServer();
    }
    createMainWindow();
    createTray();
    startPowerMonitor();
    ensureWindowsInputHelperCompiled();
    if (shouldRunDisplayContextMonitor()) {
      startDisplayContextMonitor();
    }
    // Pre-warm transparent region-snip overlays silently so first capture opens instantaneously
    setTimeout(() => {
      prewarmSnipOverlayPool();
    }, 1200);

    // Reset cursor reference cleanly when displays are added, removed, or rearranged
    const handleDisplayChange = () => {
      lastCursorPoint = null;
      lastIdleCursorPoint = null;
    };
    screen.on('display-added', handleDisplayChange);
    screen.on('display-removed', handleDisplayChange);
    screen.on('display-metrics-changed', handleDisplayChange);

    // Pause immediately when PC locks or sleeps; wake cleanly when user returns
    const handlePowerIdle = () => {
      if (latestTimerState.active && !latestTimerState.isPaused) {
        sendSystemIdleState(60, 'lock');
      }
      if (shouldRunDisplayContextMonitor()) {
        emitDisplayContext(60);
      }
    };
    const handlePowerActive = () => {
      lastRealSystemActivityMs = Date.now();
      lastDesktopInputMs = Date.now();
      lastIdleCursorPoint = null;
      lastPowerEmitMs = Date.now();
      if (latestTimerState.active) {
        sendSystemIdleState(0, 'resume');
      }
      if (shouldRunDisplayContextMonitor()) {
        emitDisplayContext(0);
      }
    };
    powerMonitor.on('suspend', handlePowerIdle);
    powerMonitor.on('lock-screen', handlePowerIdle);
    powerMonitor.on('resume', handlePowerActive);
    powerMonitor.on('unlock-screen', handlePowerActive);

    app.on('activate', () => {
      showMainWindow();
    });
  });

  app.on('before-quit', () => {
    isQuitting = true;
    finalizeActiveSnipSession({ ok: false, canceled: true });
    destroySnipOverlayPool();
    agentBrowserHub.destroyAll();
    stopTrayPulse();
    stopDesktopActivityMonitor();
    stopSystemIdleMonitor();
    stopDisplayContextMonitor();
    stopPowerMonitor();
    if (localServer) {
      localServer.close();
      localServer = null;
    }
  });

  app.on('window-all-closed', () => {
    if (process.platform !== 'darwin') {
      app.quit();
    }
  });
}
