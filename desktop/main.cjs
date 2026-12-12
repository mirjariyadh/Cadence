const {
  app,
  BrowserWindow,
  desktopCapturer,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  powerMonitor,
  safeStorage,
  screen,
  session,
  shell,
  Tray,
} = require('electron');
const { execFile, spawn } = require('child_process');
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
let lastCursorPoint = null;
let pendingDesktopActivity = {
  mouseMoves: 0,
  mouseDistancePx: 0,
  mouseClicks: 0,
  keyPresses: 0,
  activeSeconds: 0,
};
let lastActivityFlushMs = 0;
let lastActiveTickSec = 0;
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

function createIdleTrayImage() {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4);
  const cx = 15.5;
  const cy = 15.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - cx, y - cy);
      // Dark navy circular watch dial (high contrast on both dark & light taskbars)
      if (d < 15.2) {
        blendPixel(rgba, size, x, y, 15, 23, 42, Math.min(1, Math.max(0, 15.2 - d)));
      }
      // Crisp cobalt watch bezel ring
      const ringDist = Math.abs(d - 12.2);
      if (ringDist < 2.2) {
        blendPixel(rgba, size, x, y, 59, 130, 246, Math.min(1, Math.max(0, 1.9 - ringDist)));
      }
      // Minute hand (12 o'clock)
      const dMin = distToSegment(x, y, cx, cy, cx, cy - 7.8);
      if (dMin < 1.8) {
        blendPixel(rgba, size, x, y, 248, 250, 252, Math.min(1, Math.max(0, 1.5 - dMin)));
      }
      // Hour hand (2 o'clock)
      const dHr = distToSegment(x, y, cx, cy, cx + 5.8, cy - 2.6);
      if (dHr < 1.6) {
        blendPixel(rgba, size, x, y, 226, 232, 240, Math.min(1, Math.max(0, 1.3 - dHr)));
      }
      // Center pivot dot
      if (d < 2.4) {
        blendPixel(rgba, size, x, y, 248, 250, 252, Math.min(1, Math.max(0, 2.2 - d)));
      }
    }
  }
  return buildNativeTrayImage(rgba, size);
}

function createRecordingTrayImage(glowStrength) {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4);
  const cx = 15.5;
  const cy = 15.5;
  const outerGlowRadius = 15.8;
  const coreRadius = 8.4 + glowStrength * 1.1;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - cx, y - cy);

      // Soft pulsing green radial glow halo
      if (d < outerGlowRadius) {
        const norm = Math.max(0, 1 - d / outerGlowRadius);
        const haloAlpha = Math.pow(norm, 1.45) * (0.58 + glowStrength * 0.36);
        blendPixel(rgba, size, x, y, 34, 197, 94, haloAlpha);
      }

      // Outer luminous ring that brightens on peak pulse
      const ringDist = Math.abs(d - (11.8 + glowStrength * 0.6));
      if (ringDist < 2.0) {
        const ringAlpha = Math.min(1, Math.max(0, 1.7 - ringDist)) * (0.45 + glowStrength * 0.45);
        blendPixel(rgba, size, x, y, 74, 222, 128, ringAlpha);
      }

      // Vivid green active beacon core
      if (d < coreRadius + 1.0) {
        const coreAlpha = Math.min(1, Math.max(0, coreRadius + 0.6 - d));
        blendPixel(rgba, size, x, y, 22, 196, 88, coreAlpha);
      }

      // Bright inner glowing center highlight
      const hlDist = Math.hypot(x - (cx - 2.0), y - (cy - 2.0));
      if (hlDist < 5.2 && d < coreRadius) {
        const hlAlpha = Math.pow(Math.max(0, 1 - hlDist / 5.2), 1.7) * (0.45 + glowStrength * 0.25);
        blendPixel(rgba, size, x, y, 209, 250, 229, hlAlpha);
      }
    }
  }
  return buildNativeTrayImage(rgba, size);
}

function createPausedTrayImage() {
  const size = 32;
  const rgba = Buffer.alloc(size * size * 4);
  const cx = 15.5;
  const cy = 15.5;

  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      const d = Math.hypot(x - cx, y - cy);
      if (d < 15.2) {
        blendPixel(rgba, size, x, y, 15, 23, 42, Math.min(1, Math.max(0, 15.2 - d)));
      }
      const ringDist = Math.abs(d - 12.2);
      if (ringDist < 2.2) {
        blendPixel(rgba, size, x, y, 245, 158, 11, Math.min(1, Math.max(0, 1.9 - ringDist)));
      }
      // Crisp amber pause bars
      const inLeftBar = x >= 11 && x <= 14 && y >= 10 && y <= 21;
      const inRightBar = x >= 17 && x <= 20 && y >= 10 && y <= 21;
      if (inLeftBar || inRightBar) {
        blendPixel(rgba, size, x, y, 251, 191, 36, 1);
      }
    }
  }
  return buildNativeTrayImage(rgba, size);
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
  if (globalClicksKeysActive) {
    globalClicksKeysActive = false;
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cadence:activity-delta', {
        mouseMoves: 0,
        mouseDistancePx: 0,
        mouseClicks: 0,
        keyPresses: 0,
        activeSeconds: 0,
        globalClicksKeysActive: false,
        displayCount: getConnectedDisplayCount(),
      });
    }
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
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cadence:activity-delta', {
          mouseMoves: 0,
          mouseDistancePx: 0,
          mouseClicks: 0,
          keyPresses: 0,
          activeSeconds: 0,
          globalClicksKeysActive: supported,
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
    if (clicks > 0 || keys > 0) {
      pendingDesktopActivity.mouseClicks += clicks;
      pendingDesktopActivity.keyPresses += keys;
      lastDesktopInputMs = Date.now();
    }
  } catch {
    // Ignore malformed helper output
  }
}

function startGlobalInputHelper() {
  if (globalInputChild) return;

  if (process.platform === 'win32') {
    // Privacy-safe system-wide click & keypress counter across ALL connected displays.
    // Uses Win32 GetAsyncKeyState polling (no global hooks, never logs key identities or coordinates).
    const psScript = `
$code = @"
using System;
using System.Diagnostics;
using System.Runtime.InteropServices;
using System.Threading;

public static class CadenceInputCounter {
    [DllImport("user32.dll")]
    private static extern short GetAsyncKeyState(int vKey);

    public static void Run(int parentPid) {
        int[] mouseKeys = new int[] { 0x01, 0x02, 0x04, 0x05, 0x06 };
        bool[] wasDown = new bool[256];

        // Prime states so pre-session presses are never counted
        for (int vk = 1; vk < 255; vk++) {
            short s = GetAsyncKeyState(vk);
            wasDown[vk] = (s & 0x8000) != 0;
        }

        Console.Out.WriteLine("{\\"ready\\":true,\\"supported\\":true}");
        Console.Out.Flush();

        int clicks = 0;
        int keys = 0;
        Stopwatch sw = Stopwatch.StartNew();
        long lastEmitMs = 0;

        while (true) {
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

            for (int vk = 0x08; vk <= 0xFE; vk++) {
                // Skip left/right specific modifier VKs (0xA0..0xA5) since 0x10/0x11/0x12 cover them
                if (vk >= 0xA0 && vk <= 0xA5) continue;
                short state = GetAsyncKeyState(vk);
                bool down = (state & 0x8000) != 0;
                bool pressedSinceLast = (state & 0x0001) != 0;
                if (!wasDown[vk] && (down || pressedSinceLast)) {
                    keys++;
                }
                wasDown[vk] = down;
            }

            long nowMs = sw.ElapsedMilliseconds;
            if (nowMs - lastEmitMs >= 1000) {
                try {
                    using (Process p = Process.GetProcessById(parentPid)) {
                        if (p.HasExited) break;
                    }
                } catch {
                    break;
                }

                if (clicks > 0 || keys > 0) {
                    Console.Out.WriteLine("{\\"clicks\\":" + clicks + ",\\"keys\\":" + keys + "}");
                    Console.Out.Flush();
                    clicks = 0;
                    keys = 0;
                }
                lastEmitMs = nowMs;
            }

            Thread.Sleep(25);
        }
    }
}
"@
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
    } catch {
      globalInputChild = null;
      return;
    }
  } else if (process.platform === 'darwin') {
    // Privacy-safe system-wide click & keypress counter across ALL connected macOS displays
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
var OTHER_DOWN = 25;
var KEY_DOWN = 10;

function readCounters() {
  var clicks =
    Number($.CGEventSourceCounterForEventType(COMBINED, LEFT_DOWN)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, RIGHT_DOWN)) +
    Number($.CGEventSourceCounterForEventType(COMBINED, OTHER_DOWN));
  var keys = Number($.CGEventSourceCounterForEventType(COMBINED, KEY_DOWN));
  return { clicks: clicks, keys: keys };
}

var supported = false;
var prev = { clicks: 0, keys: 0 };
try {
  if (typeof $.CGEventSourceCounterForEventType === 'function') {
    prev = readCounters();
    supported = (prev.clicks > 0 || prev.keys > 0);
  }
} catch (e) {
  supported = false;
}

writeLine(JSON.stringify({ ready: true, supported: supported }));

if (supported) {
  var parentPid = ${process.pid};
  while (true) {
    $.NSThread.sleepForTimeInterval(1.0);
    try {
      var parentApp = $.NSRunningApplication.runningApplicationWithProcessIdentifier(parentPid);
      if (!parentApp || parentApp.isNil()) break;
    } catch (e) {
      break;
    }
    var curr = readCounters();
    var dClicks = curr.clicks >= prev.clicks ? (curr.clicks - prev.clicks) : 0;
    var dKeys = curr.keys >= prev.keys ? (curr.keys - prev.keys) : 0;
    prev = curr;
    if (dClicks > 0 || dKeys > 0) {
      writeLine(JSON.stringify({ clicks: dClicks, keys: dKeys }));
    }
  }
}
`;
    try {
      globalInputChild = spawn('osascript', ['-l', 'JavaScript', '-e', jxaScript], {
        stdio: ['ignore', 'pipe', 'pipe'],
      });
    } catch {
      globalInputChild = null;
      return;
    }
  } else {
    return;
  }

  globalInputStdoutBuf = '';
  globalInputChild.stdout.on('data', (chunk) => {
    globalInputStdoutBuf += chunk.toString('utf8');
    const lines = globalInputStdoutBuf.split(/\r?\n/);
    globalInputStdoutBuf = lines.pop() || '';
    for (const line of lines) {
      handleGlobalInputLine(line);
    }
  });

  globalInputChild.on('error', () => {
    stopGlobalInputHelper();
  });

  globalInputChild.on('exit', () => {
    globalInputChild = null;
    if (globalClicksKeysActive) {
      globalClicksKeysActive = false;
      if (mainWindow && !mainWindow.isDestroyed()) {
        mainWindow.webContents.send('cadence:activity-delta', {
          mouseMoves: 0,
          mouseDistancePx: 0,
          mouseClicks: 0,
          keyPresses: 0,
          activeSeconds: 0,
          globalClicksKeysActive: false,
          displayCount: getConnectedDisplayCount(),
        });
      }
    }
  });
}

function stopDesktopActivityMonitor() {
  if (activityPollInterval) {
    clearInterval(activityPollInterval);
    activityPollInterval = null;
  }
  stopGlobalInputHelper();
  lastCursorPoint = null;
  lastDesktopInputMs = 0;
  pendingDesktopActivity = {
    mouseMoves: 0,
    mouseDistancePx: 0,
    mouseClicks: 0,
    keyPresses: 0,
    activeSeconds: 0,
  };
}

function flushDesktopActivity() {
  const hasDelta =
    pendingDesktopActivity.mouseMoves > 0 ||
    pendingDesktopActivity.mouseDistancePx > 0 ||
    pendingDesktopActivity.mouseClicks > 0 ||
    pendingDesktopActivity.keyPresses > 0 ||
    pendingDesktopActivity.activeSeconds > 0;
  if (!hasDelta) return;
  if (mainWindow && !mainWindow.isDestroyed()) {
    mainWindow.webContents.send('cadence:activity-delta', {
      ...pendingDesktopActivity,
      globalClicksKeysActive,
      displayCount: getConnectedDisplayCount(),
    });
  }
  pendingDesktopActivity = {
    mouseMoves: 0,
    mouseDistancePx: 0,
    mouseClicks: 0,
    keyPresses: 0,
    activeSeconds: 0,
  };
  lastActivityFlushMs = Date.now();
}

function syncDesktopActivityMonitor() {
  const shouldTrack = Boolean(latestTimerState.active && !latestTimerState.isPaused);
  if (!shouldTrack) {
    flushDesktopActivity();
    stopDesktopActivityMonitor();
    return;
  }

  // Ensure OS-wide click & keypress helper is running across all connected displays
  startGlobalInputHelper();

  if (activityPollInterval) return;

  try {
    lastCursorPoint = screen.getCursorScreenPoint();
  } catch {
    lastCursorPoint = null;
  }
  lastActivityFlushMs = Date.now();
  lastActiveTickSec = Math.floor(Date.now() / 1000);
  lastDesktopInputMs = 0;

  // Track cursor movement across the ENTIRE multi-display virtual desktop (1, 2, 3+ displays)
  // regardless of which display or window is currently focused.
  activityPollInterval = setInterval(() => {
    if (!latestTimerState.active || latestTimerState.isPaused) {
      flushDesktopActivity();
      stopDesktopActivityMonitor();
      return;
    }

    try {
      const pt = screen.getCursorScreenPoint();
      if (lastCursorPoint) {
        const dist = Math.hypot(pt.x - lastCursorPoint.x, pt.y - lastCursorPoint.y);
        // Ignore tiny jitter (<6px) and artificial jumps from monitor plug/unplug (>5000px per 200ms)
        if (dist >= 6 && dist <= 5000) {
          pendingDesktopActivity.mouseMoves += 1;
          pendingDesktopActivity.mouseDistancePx += Math.round(dist);
          lastDesktopInputMs = Date.now();
        }
      }
      lastCursorPoint = pt;

      // Track active engagement seconds system-wide across all displays & input devices
      const nowSec = Math.floor(Date.now() / 1000);
      if (nowSec > lastActiveTickSec) {
        const idleSecs = powerMonitor.getSystemIdleTime();
        const recentHelperInput = Date.now() - lastDesktopInputMs <= 3000;
        if (idleSecs <= 2 || recentHelperInput) {
          pendingDesktopActivity.activeSeconds += Math.min(3, nowSec - lastActiveTickSec);
        }
        lastActiveTickSec = nowSec;
      }
    } catch {
      // Ignore transient OS display query errors
    }

    if (Date.now() - lastActivityFlushMs >= 1000) {
      flushDesktopActivity();
    }
  }, 200);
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
        .slice(0, 60)
        .map((w) => ({
          title: String(w.title || '').trim().slice(0, 220),
          appName: String(w.appName || '').trim().slice(0, 80),
          isFocused: Boolean(w.isFocused),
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
    scannerHelperExePath = path.join(app.getPath('userData'), 'cadence-display-scan-v2.exe');
  } catch {
    scannerHelperExePath = path.join(app.getPath('temp'), 'cadence-display-scan-v2.exe');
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
        if ((rect.Right - rect.Left) < 60 || (rect.Bottom - rect.Top) < 40) return true;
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
                focusedJson = "{\\"title\\":\\"" + Esc(combinedFgTitle) + "\\",\\"appName\\":\\"" + Esc(fgApp) + "\\",\\"isFocused\\":true}";
            }
        }

        // 2) Enumerate all visible, non-minimized, non-cloaked top-level windows in Z-order
        EnumWindows((hWnd, lParam) => {
            if (IsMinimizedOrHidden(hWnd)) return true;

            string title = ReadTitle(hWnd);
            uint pid = 0;
            GetWindowThreadProcessId(hWnd, out pid);
            string appName = GetProcName(pid, procCache);
            string lowerApp = appName.ToLowerInvariant();
            if (IsIgnoredSystemWindow(title, lowerApp, pid, parentPid)) return true;

            bool isFocused = (hWnd == fg || (fgRoot != IntPtr.Zero && hWnd == fgRoot));
            string entryJson = "{\\"title\\":\\"" + Esc(title) + "\\",\\"appName\\":\\"" + Esc(appName) + "\\",\\"isFocused\\":" + (isFocused ? "true" : "false") + "}";
            items.Add(entryJson);
            if (isFocused && focusedJson == "null") {
                focusedJson = "{\\"title\\":\\"" + Esc(title) + "\\",\\"appName\\":\\"" + Esc(appName) + "\\",\\"isFocused\\":true}";
            }
            return items.Count < 60;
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

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedAuthPopup(url)) {
      return {
        action: 'allow',
        overrideBrowserWindowOptions: {
          width: 520,
          height: 680,
          autoHideMenuBar: true,
          webPreferences: {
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

  mainWindow.webContents.on('did-create-window', (childWindow) => {
    if (childWindow && !childWindow.isDestroyed()) {
      childWindow.webContents.setUserAgent(getStandardChromeUserAgent());
    }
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
        ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', WIN_POWER_PROBE_SCRIPT],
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

ipcMain.handle('cadence:show-desktop-notification', async (_event, payload) => {
  return agentBrowserHub.showDesktopNotification(payload || {});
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
    app.userAgentFallback = getStandardChromeUserAgent();
    if (session?.defaultSession) {
      configureSessionForGoogleAuth(session.defaultSession);
    }

    // Auto-grant microphone / audio capture permissions for hands-free Meeting Minutes
    if (session?.defaultSession?.setPermissionRequestHandler) {
      session.defaultSession.setPermissionRequestHandler((_webContents, permission, callback) => {
        if (
          permission === 'media' ||
          permission === 'audioCapture' ||
          permission === 'display-capture'
        ) {
          callback(true);
          return;
        }
        callback(true);
      });
    }

    // Enable PC system audio loopback for in-memory Live Transcript capture
    if (session?.defaultSession?.setDisplayMediaRequestHandler) {
      session.defaultSession.setDisplayMediaRequestHandler(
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

    if (!process.env.CADENCE_DEV_URL) {
      appUrl = await startLocalRendererServer();
    }
    createMainWindow();
    createTray();
    startPowerMonitor();
    if (shouldRunDisplayContextMonitor()) {
      startDisplayContextMonitor();
    }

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
    if (process.platform !== 'darwin' && !latestTimerState.active) {
      app.quit();
    }
  });
}
