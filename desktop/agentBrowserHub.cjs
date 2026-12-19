const { Notification, session, shell, WebContentsView } = require('electron');
const { execFile, spawn } = require('child_process');
const crypto = require('crypto');
const fs = require('fs');
const http = require('http');
const net = require('net');
const path = require('path');

const AGENT_PARTITION = 'persist:cadence-agent';

const AGENT_PLATFORMS = {
  gmail: {
    id: 'gmail',
    label: 'Gmail',
    url: 'https://mail.google.com/mail/u/0/#inbox',
    hostHints: ['mail.google.com'],
  },
  zoho: {
    id: 'zoho',
    label: 'Zoho Mail',
    url: 'https://mail.zoho.com/zm/#mail/folder/inbox',
    hostHints: ['mail.zoho.com', 'mail.zoho.in', 'mail.zoho.eu', 'mail.zoho.com.au'],
  },
  fiverr: {
    id: 'fiverr',
    label: 'Fiverr',
    url: 'https://www.fiverr.com/inbox',
    hostHints: ['fiverr.com'],
  },
  upwork: {
    id: 'upwork',
    label: 'Upwork',
    url: 'https://www.upwork.com/ab/messages/rooms/',
    hostHints: ['upwork.com'],
  },
};

const PLATFORM_IDS = Object.keys(AGENT_PLATFORMS);

function getChromeVersionInfo() {
  const full = String((process.versions && process.versions.chrome) || '134.0.6998.179').trim();
  const major = full.split('.')[0] || '134';
  return { full, major };
}

function getStandardChromeUserAgent() {
  const { major } = getChromeVersionInfo();
  if (process.platform === 'darwin') {
    return `Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  }
  if (process.platform === 'linux') {
    return `Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
  }
  return `Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/${major}.0.0.0 Safari/537.36`;
}

function getSecChPlatform() {
  if (process.platform === 'darwin') return '"macOS"';
  if (process.platform === 'linux') return '"Linux"';
  return '"Windows"';
}

function setHeaderCaseInsensitive(headers, name, value) {
  const lower = name.toLowerCase();
  for (const key of Object.keys(headers)) {
    if (key.toLowerCase() === lower && key !== name) {
      delete headers[key];
    }
  }
  headers[name] = value;
}

const configuredSessions = new WeakSet();

/**
 * Configures an Electron session so HTTP User-Agent and Chromium Client Hints
 * (`Sec-CH-UA*`) are 100% aligned with standard desktop Google Chrome, preventing
 * Google's "This browser or app may not be secure" rejection on accounts.google.com.
 */
function configureSessionForGoogleAuth(ses) {
  if (!ses || configuredSessions.has(ses)) return;
  configuredSessions.add(ses);

  const chromeUa = getStandardChromeUserAgent();
  const { full, major } = getChromeVersionInfo();
  const secChUa = `"Chromium";v="${major}", "Not:A-Brand";v="24", "Google Chrome";v="${major}"`;
  const secChUaFullList = `"Chromium";v="${full}", "Not:A-Brand";v="24.0.0.0", "Google Chrome";v="${full}"`;
  const secChPlatform = getSecChPlatform();

  ses.setUserAgent(chromeUa);

  if (ses.webRequest && typeof ses.webRequest.onBeforeSendHeaders === 'function') {
    ses.webRequest.onBeforeSendHeaders({ urls: ['https://*/*'] }, (details, callback) => {
      const requestHeaders = { ...(details.requestHeaders || {}) };
      setHeaderCaseInsensitive(requestHeaders, 'User-Agent', chromeUa);
      setHeaderCaseInsensitive(requestHeaders, 'Sec-CH-UA', secChUa);
      setHeaderCaseInsensitive(requestHeaders, 'Sec-CH-UA-Mobile', '?0');
      setHeaderCaseInsensitive(requestHeaders, 'Sec-CH-UA-Platform', secChPlatform);

      // Update high-entropy Client Hints only if Chromium is already sending them
      // and strip X-Requested-With if present so Google never flags an embedded webview.
      for (const key of Object.keys(requestHeaders)) {
        const lk = key.toLowerCase();
        if (lk === 'sec-ch-ua-full-version-list') {
          requestHeaders[key] = secChUaFullList;
        } else if (lk === 'sec-ch-ua-full-version') {
          requestHeaders[key] = `"${full}"`;
        } else if (lk === 'x-requested-with') {
          delete requestHeaders[key];
        }
      }

      callback({ cancel: false, requestHeaders });
    });
  }
}

async function clearGoogleAuthCookies(ses) {
  if (!ses || !ses.cookies) return;
  try {
    const allCookies = await ses.cookies.get({});
    const removals = [];
    for (const c of allCookies) {
      const domain = String(c.domain || '').toLowerCase();
      if (
        domain === 'accounts.google.com' ||
        domain.endsWith('.accounts.google.com') ||
        domain === '.google.com' ||
        domain === 'google.com' ||
        domain === 'mail.google.com'
      ) {
        const cleanDomain = domain.startsWith('.') ? domain.slice(1) : domain;
        const protocol = c.secure ? 'https' : 'http';
        const cookieUrl = `${protocol}://${cleanDomain}${c.path || '/'}`;
        removals.push(ses.cookies.remove(cookieUrl, c.name).catch(() => {}));
      }
    }
    await Promise.all(removals);
  } catch {
    // Ignore cookie removal errors
  }
}

// ============================================================================
// TWO-PHASE REAL BROWSER SIGN-IN & HEADLESS CDP COOKIE IMPORT
// Phase 1: Launch user's genuine installed Chrome / Edge with ONLY a dedicated
//          --user-data-dir (ZERO debug or automation flags) so Google Sign-In
//          passes 100% natively (password, 2FA, passkeys, Google SSO).
// Phase 2: After that window closes, briefly launch the SAME browser headless
//          on about:blank with a localhost ephemeral CDP port so Chrome/Edge
//          decrypts its own Windows DPAPI/v20 cookie store, read cookies via
//          CDP Storage.getCookies / Network.getAllCookies, and import them
//          into Electron's persistent persist:cadence-agent session.
// ============================================================================

function findInstalledRealBrowser() {
  const candidates = [];

  if (process.platform === 'win32') {
    const programFiles = process.env.PROGRAMFILES || 'C:\\Program Files';
    const programFilesX86 = process.env['PROGRAMFILES(X86)'] || 'C:\\Program Files (x86)';
    const localAppData = process.env.LOCALAPPDATA || '';

    candidates.push(
      { name: 'Google Chrome', executablePath: path.join(programFiles, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      { name: 'Google Chrome', executablePath: path.join(programFilesX86, 'Google', 'Chrome', 'Application', 'chrome.exe') },
      ...(localAppData
        ? [{ name: 'Google Chrome', executablePath: path.join(localAppData, 'Google', 'Chrome', 'Application', 'chrome.exe') }]
        : []),
      { name: 'Microsoft Edge', executablePath: path.join(programFilesX86, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      { name: 'Microsoft Edge', executablePath: path.join(programFiles, 'Microsoft', 'Edge', 'Application', 'msedge.exe') },
      ...(localAppData
        ? [{ name: 'Microsoft Edge', executablePath: path.join(localAppData, 'Microsoft', 'Edge', 'Application', 'msedge.exe') }]
        : []),
      { name: 'Brave', executablePath: path.join(programFiles, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') },
      ...(localAppData
        ? [{ name: 'Brave', executablePath: path.join(localAppData, 'BraveSoftware', 'Brave-Browser', 'Application', 'brave.exe') }]
        : [])
    );
  } else if (process.platform === 'darwin') {
    candidates.push(
      { name: 'Google Chrome', executablePath: '/Applications/Google Chrome.app/Contents/MacOS/Google Chrome' },
      { name: 'Microsoft Edge', executablePath: '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge' },
      { name: 'Brave', executablePath: '/Applications/Brave Browser.app/Contents/MacOS/Brave Browser' }
    );
  } else {
    candidates.push(
      { name: 'Google Chrome', executablePath: '/usr/bin/google-chrome' },
      { name: 'Google Chrome', executablePath: '/usr/bin/google-chrome-stable' },
      { name: 'Chromium', executablePath: '/usr/bin/chromium' },
      { name: 'Chromium', executablePath: '/usr/bin/chromium-browser' },
      { name: 'Microsoft Edge', executablePath: '/usr/bin/microsoft-edge' },
      { name: 'Brave', executablePath: '/usr/bin/brave-browser' }
    );
  }

  for (const item of candidates) {
    try {
      if (item.executablePath && fs.existsSync(item.executablePath)) {
        return item;
      }
    } catch {
      // Keep scanning
    }
  }
  return null;
}

function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

function getFreeLocalhostPort() {
  return new Promise((resolve, reject) => {
    const server = net.createServer();
    server.unref();
    server.on('error', reject);
    server.listen(0, '127.0.0.1', () => {
      const addr = server.address();
      const port = addr && typeof addr === 'object' ? addr.port : 0;
      server.close(() => {
        if (port > 0) resolve(port);
        else reject(new Error('Could not allocate ephemeral port'));
      });
    });
  });
}

function httpGetJsonLocalhost(urlStr, timeoutMs = 2000) {
  return new Promise((resolve, reject) => {
    const req = http.get(urlStr, { timeout: timeoutMs }, (res) => {
      let body = '';
      res.setEncoding('utf8');
      res.on('data', (chunk) => {
        body += chunk;
      });
      res.on('end', () => {
        if (res.statusCode && res.statusCode >= 200 && res.statusCode < 300) {
          try {
            resolve(JSON.parse(body));
          } catch (err) {
            reject(err);
          }
        } else {
          reject(new Error(`HTTP ${res.statusCode || 0}`));
        }
      });
    });
    req.on('timeout', () => {
      req.destroy(new Error('HTTP timeout'));
    });
    req.on('error', reject);
  });
}

function encodeWsClientFrame(opcode, payloadBuf) {
  const len = payloadBuf.length;
  let headerLen = 2;
  if (len >= 126 && len < 65536) headerLen = 4;
  else if (len >= 65536) headerLen = 10;

  const maskKey = crypto.randomBytes(4);
  const frame = Buffer.alloc(headerLen + 4 + len);
  frame[0] = 0x80 | (opcode & 0x0f); // FIN=1

  let offset = 2;
  if (len < 126) {
    frame[1] = 0x80 | len;
  } else if (len < 65536) {
    frame[1] = 0x80 | 126;
    frame.writeUInt16BE(len, 2);
    offset = 4;
  } else {
    frame[1] = 0x80 | 127;
    frame.writeBigUInt64BE(BigInt(len), 2);
    offset = 10;
  }

  maskKey.copy(frame, offset);
  offset += 4;
  for (let i = 0; i < len; i++) {
    frame[offset + i] = payloadBuf[i] ^ maskKey[i & 3];
  }
  return frame;
}

/**
 * Minimal pure-Node RFC 6455 localhost WebSocket RPC for Chrome DevTools Protocol.
 * Handles fragmented messages and large (>64KB) cookie payloads with zero external deps.
 */
function sendCdpCommand(wsUrl, method, params = {}, timeoutMs = 6000) {
  return new Promise((resolve, reject) => {
    let parsed;
    try {
      parsed = new URL(wsUrl);
    } catch (err) {
      reject(err);
      return;
    }

    const wsKey = crypto.randomBytes(16).toString('base64');
    const reqId = 1;
    let settled = false;
    let socket = null;

    const finish = (err, value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      if (socket && !socket.destroyed) {
        try {
          socket.write(encodeWsClientFrame(0x8, Buffer.alloc(0)));
        } catch {
          // Ignore close frame errors
        }
        try {
          socket.destroy();
        } catch {
          // Ignore destroy errors
        }
      }
      if (err) reject(err);
      else resolve(value);
    };

    const timer = setTimeout(() => {
      finish(new Error(`CDP ${method} timed out`));
    }, timeoutMs);

    const req = http.request({
      hostname: parsed.hostname || '127.0.0.1',
      port: Number(parsed.port) || 80,
      path: `${parsed.pathname || '/'}${parsed.search || ''}`,
      method: 'GET',
      headers: {
        Connection: 'Upgrade',
        Upgrade: 'websocket',
        'Sec-WebSocket-Version': '13',
        'Sec-WebSocket-Key': wsKey,
      },
    });

    req.on('error', (err) => finish(err));

    req.on('response', (res) => {
      finish(new Error(`Unexpected HTTP response ${res.statusCode} during WebSocket upgrade`));
    });

    req.on('upgrade', (_res, sock, head) => {
      socket = sock;
      let recvBuf = head && head.length > 0 ? Buffer.from(head) : Buffer.alloc(0);
      const textChunks = [];
      let inFragmentedText = false;

      const processFrames = () => {
        while (recvBuf.length >= 2) {
          const byte0 = recvBuf[0];
          const byte1 = recvBuf[1];
          const fin = (byte0 & 0x80) !== 0;
          const opcode = byte0 & 0x0f;
          const masked = (byte1 & 0x80) !== 0;
          let payloadLen = byte1 & 0x7f;
          let headerOffset = 2;

          if (payloadLen === 126) {
            if (recvBuf.length < 4) return;
            payloadLen = recvBuf.readUInt16BE(2);
            headerOffset = 4;
          } else if (payloadLen === 127) {
            if (recvBuf.length < 10) return;
            payloadLen = Number(recvBuf.readBigUInt64BE(2));
            headerOffset = 10;
          }

          const maskBytesLen = masked ? 4 : 0;
          const totalLen = headerOffset + maskBytesLen + payloadLen;
          if (recvBuf.length < totalLen) return;

          let payload = recvBuf.subarray(headerOffset + maskBytesLen, totalLen);
          if (masked) {
            const mask = recvBuf.subarray(headerOffset, headerOffset + 4);
            const unmasked = Buffer.allocUnsafe(payload.length);
            for (let i = 0; i < payload.length; i++) {
              unmasked[i] = payload[i] ^ mask[i & 3];
            }
            payload = unmasked;
          }
          recvBuf = recvBuf.subarray(totalLen);

          if (opcode === 0x9) {
            // Ping -> Pong
            try {
              sock.write(encodeWsClientFrame(0xa, payload));
            } catch {
              // Ignore
            }
            continue;
          }
          if (opcode === 0x8) {
            finish(new Error('CDP WebSocket closed before response'));
            return;
          }
          if (opcode === 0x1 || (opcode === 0x0 && inFragmentedText)) {
            if (opcode === 0x1) {
              textChunks.length = 0;
              inFragmentedText = !fin;
            }
            textChunks.push(Buffer.from(payload));
            if (fin) {
              inFragmentedText = false;
              const rawText = Buffer.concat(textChunks).toString('utf8');
              textChunks.length = 0;
              try {
                const msg = JSON.parse(rawText);
                if (msg && msg.id === reqId) {
                  if (msg.error) {
                    finish(new Error(msg.error.message || `CDP ${method} failed`));
                  } else {
                    finish(null, msg.result || {});
                  }
                  return;
                }
              } catch {
                // Ignore non-JSON or unrelated events
              }
            }
          }
        }
      };

      sock.on('data', (chunk) => {
        recvBuf = recvBuf.length > 0 ? Buffer.concat([recvBuf, chunk]) : chunk;
        processFrames();
      });

      sock.on('error', (err) => finish(err));
      sock.on('close', () => {
        if (!settled) finish(new Error('CDP WebSocket closed unexpectedly'));
      });

      // Send CDP request
      const payload = Buffer.from(JSON.stringify({ id: reqId, method, params }), 'utf8');
      try {
        sock.write(encodeWsClientFrame(0x1, payload));
      } catch (err) {
        finish(err);
        return;
      }

      if (recvBuf.length > 0) {
        processFrames();
      }
    });

    req.end();
  });
}

function terminateBrowserProcessGracefully(child, force = false) {
  return new Promise((resolve) => {
    if (!child || child.exitCode !== null || child.killed) {
      resolve();
      return;
    }

    let resolved = false;
    const done = () => {
      if (resolved) return;
      resolved = true;
      clearTimeout(timer);
      resolve();
    };

    child.once('exit', done);

    if (process.platform === 'win32' && child.pid) {
      const args = force
        ? ['/F', '/PID', String(child.pid), '/T']
        : ['/PID', String(child.pid), '/T'];
      execFile('taskkill', args, { windowsHide: true, timeout: 3000 }, () => {
        // Exit listener will fire if process terminates
      });
    } else {
      try {
        child.kill(force ? 'SIGKILL' : 'SIGTERM');
      } catch {
        done();
      }
    }

    const timer = setTimeout(() => {
      if (!force) {
        terminateBrowserProcessGracefully(child, true).then(done);
      } else {
        done();
      }
    }, force ? 1200 : 3200);
  });
}

async function fetchCookiesViaHeadlessCdp(executablePath, profileDir) {
  const port = await getFreeLocalhostPort();
  const headlessProc = spawn(
    executablePath,
    [
      '--headless=new',
      '--disable-gpu',
      '--no-first-run',
      '--no-default-browser-check',
      '--disable-background-networking',
      `--user-data-dir=${profileDir}`,
      `--remote-debugging-port=${port}`,
      'about:blank',
    ],
    {
      windowsHide: true,
      stdio: 'ignore',
    }
  );

  try {
    let versionInfo = null;
    const deadline = Date.now() + 9000;
    while (Date.now() < deadline) {
      if (headlessProc.exitCode !== null) {
        throw new Error('Headless browser exited before opening debugging port');
      }
      try {
        versionInfo = await httpGetJsonLocalhost(`http://127.0.0.1:${port}/json/version`, 900);
        if (versionInfo && versionInfo.webSocketDebuggerUrl) {
          break;
        }
      } catch {
        // Still booting
      }
      await sleep(220);
    }

    if (!versionInfo || !versionInfo.webSocketDebuggerUrl) {
      throw new Error('Could not connect to browser cookie store');
    }

    let cookies = [];
    try {
      const res = await sendCdpCommand(versionInfo.webSocketDebuggerUrl, 'Storage.getCookies', {}, 6000);
      if (res && Array.isArray(res.cookies)) {
        cookies = res.cookies;
      }
    } catch {
      // Fallback to page target Network.getAllCookies below
    }

    if (cookies.length === 0) {
      try {
        const targets = await httpGetJsonLocalhost(`http://127.0.0.1:${port}/json/list`, 1500);
        const pageTarget = Array.isArray(targets)
          ? targets.find((t) => t && t.webSocketDebuggerUrl && (t.type === 'page' || !t.type))
          : null;
        if (pageTarget && pageTarget.webSocketDebuggerUrl) {
          const res = await sendCdpCommand(
            pageTarget.webSocketDebuggerUrl,
            'Network.getAllCookies',
            {},
            6000
          );
          if (res && Array.isArray(res.cookies)) {
            cookies = res.cookies;
          }
        }
      } catch {
        // Keep whatever cookies we got
      }
    }

    return cookies;
  } finally {
    await terminateBrowserProcessGracefully(headlessProc, true);
  }
}

async function importCdpCookiesToSession(ses, cookies) {
  if (!ses || !ses.cookies || !Array.isArray(cookies) || cookies.length === 0) {
    return { imported: 0, skipped: 0 };
  }

  let imported = 0;
  let skipped = 0;

  for (const c of cookies) {
    try {
      const rawDomain = String(c?.domain || '').trim();
      const name = String(c?.name || '').trim();
      if (!rawDomain || !name) {
        skipped += 1;
        continue;
      }

      const isHostOnly = !rawDomain.startsWith('.');
      const cleanDomain = rawDomain.replace(/^\.+/, '');
      if (!cleanDomain || cleanDomain === 'localhost' || cleanDomain === '127.0.0.1') {
        skipped += 1;
        continue;
      }

      const isHostPrefix = name.startsWith('__Host-');
      const isSecurePrefix = name.startsWith('__Secure-');

      let sameSite;
      if (c.sameSite === 'Strict') sameSite = 'strict';
      else if (c.sameSite === 'Lax') sameSite = 'lax';
      else if (c.sameSite === 'None') sameSite = 'no_restriction';

      const secure = Boolean(
        c.secure || isHostPrefix || isSecurePrefix || sameSite === 'no_restriction'
      );
      const protocol = secure ? 'https' : 'http';
      const rawPath = String(c.path || '/').trim() || '/';
      const cookiePath = isHostPrefix ? '/' : rawPath.startsWith('/') ? rawPath : `/${rawPath}`;
      const url = `${protocol}://${cleanDomain}${cookiePath}`;

      const details = {
        url,
        name,
        value: String(c.value ?? ''),
        path: cookiePath,
        secure,
        httpOnly: Boolean(c.httpOnly),
      };

      // Host-only cookies and __Host-* cookies MUST omit the domain field in Electron
      if (!isHostOnly && !isHostPrefix) {
        details.domain = rawDomain;
      }
      if (sameSite) {
        details.sameSite = sameSite;
      }
      if (typeof c.expires === 'number' && Number.isFinite(c.expires) && c.expires > 0) {
        details.expirationDate = c.expires;
      }

      await ses.cookies.set(details);
      imported += 1;
    } catch {
      skipped += 1;
    }
  }

  try {
    if (typeof ses.cookies.flushStore === 'function') {
      await ses.cookies.flushStore();
    }
  } catch {
    // Non-fatal
  }

  return { imported, skipped };
}

function isAuthPopupUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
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
      host.endsWith('.web.app') ||
      host.endsWith('.youtube.com') ||
      host.endsWith('.zoho.com') ||
      host.endsWith('.zoho.in') ||
      host.endsWith('.zoho.eu') ||
      host.endsWith('.fiverr.com') ||
      host.endsWith('.upwork.com') ||
      host.endsWith('.apple.com') ||
      host.endsWith('.facebook.com') ||
      host.endsWith('.microsoftonline.com') ||
      host.endsWith('.live.com')
    );
  } catch {
    return false;
  }
}

/**
 * Lightweight, strictly read-only DOM extraction script executed inside each
 * persistent inbox tab via webContents.executeJavaScript().
 * NEVER clicks Send or modifies outgoing forms.
 */
function buildDomScannerScript(platformId, options = {}) {
  const includeBankAlerts = Boolean(options.includeBankAlerts);
  return `(() => {
    try {
      const platform = ${JSON.stringify(platformId)};
      const includeBankAlerts = ${JSON.stringify(includeBankAlerts)};
      const href = String(window.location.href || '');
      const title = String(document.title || '');
      const lowerHref = href.toLowerCase();
      const clean = (s, max = 500) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, max);

      const isLoginUrl =
        /accounts\\.google\\.com|accounts\\.zoho\\.|\\/login\\b|\\/signin\\b|\\/sign-in\\b|account-security\\/login/i.test(lowerHref);

      const messages = [];
      const bankAlerts = [];
      let loggedIn = !isLoginUrl;

      if (platform === 'gmail') {
        const hasMailDom = Boolean(
          document.querySelector('div[role="main"]') ||
          document.querySelector('tr.zA') ||
          document.querySelector('table.F.cf.zt')
        );
        loggedIn = !isLoginUrl && hasMailDom && /mail\\.google\\.com/i.test(lowerHref);

        if (loggedIn) {
          // Capture open email body if a thread is currently visible in the reading pane
          const openSubject = clean(document.querySelector('h2.hP')?.textContent || '', 200);
          const openSenderEl = document.querySelector('span.gD');
          const openSender = clean(
            openSenderEl?.getAttribute('name') ||
            openSenderEl?.textContent ||
            openSenderEl?.getAttribute('email') ||
            '',
            120
          );
          const openBodies = Array.from(document.querySelectorAll('div.a3s.aiL, div.a3s'))
            .map((el) => clean(el.innerText || el.textContent || '', 1200))
            .filter(Boolean);
          const latestOpenBody = openBodies.length > 0 ? openBodies[openBodies.length - 1] : '';

          const unreadRows = Array.from(document.querySelectorAll('tr.zA.zE, tr.zE')).slice(0, 30);
          for (const row of unreadRows) {
            // Skip Gmail sponsored/ad rows or hidden category rows
            const rowClasses = String(row.className || '').toLowerCase();
            if (
              rowClasses.includes('a2m') ||
              row.querySelector('[data-tooltip="Ad"], [aria-label="Ad"], .ast, .a3E')
            ) {
              continue;
            }
            // Skip rows clearly inside Gmail Promotions / Social / Forums tab containers
            const rowTextBadge = clean(row.querySelector('.ar, .at')?.textContent || '', 60).toLowerCase();
            if (/\\b(promotions|social|forums)\\b/i.test(rowTextBadge)) {
              continue;
            }
            const senderEl =
              row.querySelector('.yX .yW span[email]') ||
              row.querySelector('.yX .yW span[name]') ||
              row.querySelector('.yX .yW .zF') ||
              row.querySelector('.yX .yW span');
            const senderName = clean(
              senderEl?.getAttribute('name') || senderEl?.textContent || '',
              120
            );
            const senderEmail = clean(senderEl?.getAttribute('email') || '', 140);
            const sender = senderName || senderEmail || 'Unknown Sender';

            const subject = clean(
              row.querySelector('.bog')?.textContent ||
              row.querySelector('.bqe')?.textContent ||
              row.querySelector('span[data-thread-id]')?.textContent ||
              '',
              220
            );
            const rawPreview = clean(row.querySelector('.y2')?.textContent || '', 450)
              .replace(/^[-–—\\s]+/, '')
              .trim();

            const legacyEl = row.querySelector('[data-legacy-thread-id]');
            const threadEl = legacyEl || row.querySelector('[data-thread-id]');
            const legacyThreadId = clean(
              row.getAttribute('data-legacy-thread-id') ||
              legacyEl?.getAttribute('data-legacy-thread-id') ||
              '',
              120
            );
            const rawThreadId = clean(
              row.getAttribute('data-thread-id') ||
              threadEl?.getAttribute('data-thread-id') ||
              '',
              120
            );
            const threadKey = legacyThreadId || rawThreadId;
            const threadUrl =
              legacyThreadId && /^[a-f0-9]{10,32}$/i.test(legacyThreadId)
                ? window.location.origin + window.location.pathname + '#inbox/' + legacyThreadId
                : undefined;
            const timestamp = clean(
              row.querySelector('td.xW span[title]')?.getAttribute('title') ||
              row.querySelector('td.xW')?.textContent ||
              '',
              80
            );

            let bodyText = rawPreview;
            if (openSubject && subject && openSubject.toLowerCase() === subject.toLowerCase() && latestOpenBody) {
              bodyText = latestOpenBody;
            }

            if (sender || subject || bodyText) {
              messages.push({
                platform: 'gmail',
                sender,
                senderEmail: senderEmail || undefined,
                subject: subject || '(No subject)',
                preview: rawPreview || bodyText.slice(0, 240),
                bodyText: bodyText || subject,
                threadKey: threadKey || undefined,
                threadUrl,
                timestamp: timestamp || undefined,
              });
            }
          }

          // If reading pane is open on an unread/active thread not in the list view (e.g. opened thread URL)
          if (messages.length === 0 && openSubject && openSender && latestOpenBody) {
            const isInboxThread = /#inbox\\/[A-Za-z0-9]+/i.test(href);
            if (isInboxThread) {
              const idMatch = href.match(/#inbox\\/([A-Za-z0-9]+)/i);
              messages.push({
                platform: 'gmail',
                sender: openSender,
                senderEmail: clean(openSenderEl?.getAttribute('email') || '', 140) || undefined,
                subject: openSubject,
                preview: latestOpenBody.slice(0, 240),
                bodyText: latestOpenBody,
                threadKey: idMatch ? idMatch[1] : undefined,
              });
            }
          }

          // Unified Gmail Bank Alert extraction (Prime Bank, UCB, DBBL) for Finance tab — replaces IMAP
          if (includeBankAlerts) {
            const allRows = Array.from(document.querySelectorAll('tr.zA')).slice(0, 40);
            const bankRe = /(prime\\s*bank|primebank|ucb|united\\s*commercial\\s*bank|ucbplc|dbbl|dutch[\\s-]*bangla|nexuspay)/i;
            for (const row of allRows) {
              const senderEl =
                row.querySelector('.yX .yW span[email]') ||
                row.querySelector('.yX .yW span[name]') ||
                row.querySelector('.yX .yW span');
              const senderName = clean(senderEl?.getAttribute('name') || senderEl?.textContent || '', 120);
              const senderEmail = clean(senderEl?.getAttribute('email') || '', 140);
              const subject = clean(
                row.querySelector('.bog')?.textContent || row.querySelector('.bqe')?.textContent || '',
                220
              );
              const snippet = clean(row.querySelector('.y2')?.textContent || '', 600)
                .replace(/^[-–—\\s]+/, '')
                .trim();
              const combined = senderName + ' ' + senderEmail + ' ' + subject + ' ' + snippet;
              if (!bankRe.test(combined)) continue;

              const lowerCombined = combined.toLowerCase();
              let bankHint = 'Prime Bank';
              if (lowerCombined.includes('ucb') || lowerCombined.includes('united commercial')) {
                bankHint = 'UCB';
              } else if (
                lowerCombined.includes('dbbl') ||
                lowerCombined.includes('dutch-bangla') ||
                lowerCombined.includes('dutch bangla') ||
                lowerCombined.includes('nexuspay')
              ) {
                bankHint = 'DBBL';
              }

              const threadEl = row.querySelector('[data-legacy-thread-id], [data-thread-id]');
              const threadKey = clean(
                row.getAttribute('data-legacy-thread-id') ||
                row.getAttribute('data-thread-id') ||
                threadEl?.getAttribute('data-legacy-thread-id') ||
                threadEl?.getAttribute('data-thread-id') ||
                '',
                120
              );
              const dateStr = clean(
                row.querySelector('td.xW span[title]')?.getAttribute('title') ||
                row.querySelector('td.xW')?.textContent ||
                '',
                80
              );

              bankAlerts.push({
                id: threadKey || ('gmail_bank_' + (senderEmail || senderName) + '_' + subject).slice(0, 120),
                from: senderEmail ? (senderName + ' <' + senderEmail + '>') : senderName,
                subject: subject || '(Bank Alert)',
                date: dateStr,
                bankHint,
                text: [subject, snippet].filter(Boolean).join('\\n'),
              });
            }
          }
        }
      } else if (platform === 'zoho') {
        loggedIn =
          !isLoginUrl &&
          /mail\\.zoho\\./i.test(lowerHref) &&
          !document.querySelector('#login_id, input[name="LOGIN_ID"]');

        if (loggedIn) {
          const unreadRows = Array.from(
            document.querySelectorAll(
              '.zmList.zmUnread, li.zmUnread, tr.zmUnread, [data-unread="true"], [class*="zmList"][class*="Unread"], [class*="mail-row"][class*="unread"]'
            )
          ).slice(0, 25);

          const openBody = clean(
            document.querySelector('.zmMailContent, .zm_mail_content, [data-testid="mail-content"]')?.innerText || '',
            1000
          );

          for (const row of unreadRows) {
            const sender = clean(
              row.querySelector('.zmListFrom, .zmFrom, .zmSender, [data-from], [class*="from"]')?.textContent || '',
              120
            );
            const subject = clean(
              row.querySelector('.zmListSub, .zmSubject, [data-subject], [class*="subject"]')?.textContent || '',
              220
            );
            const preview = clean(
              row.querySelector('.zmListSum, .zmSummary, .zmPreview, [class*="summary"], [class*="snippet"]')?.textContent || '',
              450
            );
            const threadKey = clean(
              row.getAttribute('data-msgid') ||
              row.getAttribute('data-id') ||
              row.getAttribute('id') ||
              '',
              120
            );
            const fallbackText = clean(row.textContent || '', 300);
            if (sender || subject || preview || fallbackText) {
              messages.push({
                platform: 'zoho',
                sender: sender || 'Zoho Mail Contact',
                subject: subject || '(Unread Zoho Email)',
                preview: preview || fallbackText.slice(0, 240),
                bodyText: preview || openBody || fallbackText,
                threadKey: threadKey || undefined,
              });
            }
          }
        }
      } else if (platform === 'fiverr') {
        loggedIn =
          !isLoginUrl &&
          /fiverr\\.com/i.test(lowerHref) &&
          !document.querySelector('form[action*="login"], input[name="login"]');

        if (loggedIn) {
          const candidates = Array.from(
            document.querySelectorAll(
              '.contact-item, [data-testid*="conversation"], [class*="contact-item"], [class*="conversation-item"], aside [role="listitem"]'
            )
          );
          const unreadItems = candidates
            .filter((el) => {
              const cls = String(el.className || '').toLowerCase();
              if (cls.includes('unread')) return true;
              return Boolean(
                el.querySelector(
                  '[class*="unread"], [data-testid*="unread"], [aria-label*="unread" i]'
                )
              );
            })
            .slice(0, 20);

          const openMsgs = Array.from(
            document.querySelectorAll('.message-body, [class*="message-content"], [data-testid="message-text"]')
          )
            .map((el) => clean(el.textContent || '', 600))
            .filter(Boolean);
          const lastOpenMsg = openMsgs.length > 0 ? openMsgs[openMsgs.length - 1] : '';

          for (const item of unreadItems) {
            const sender = clean(
              item.querySelector('.username, [class*="username"], [class*="sender"], strong, h4, h3')?.textContent || '',
              120
            );
            const preview = clean(
              item.querySelector('.last-message, [class*="snippet"], [class*="preview"], [class*="message"], p')?.textContent || '',
              450
            );
            const fallback = clean(item.textContent || '', 300);
            const rawHref =
              item.querySelector('a[href*="/inbox"]')?.getAttribute('href') ||
              item.closest('a')?.getAttribute('href') ||
              item.querySelector('a')?.getAttribute('href') ||
              '';
            let threadUrl;
            if (rawHref) {
              try {
                threadUrl = new URL(rawHref, window.location.origin).toString();
              } catch {
                threadUrl = undefined;
              }
            }
            const threadKey = clean(
              item.getAttribute('data-conversation-id') ||
              item.getAttribute('data-id') ||
              rawHref ||
              '',
              140
            );
            if (sender || preview || fallback) {
              messages.push({
                platform: 'fiverr',
                sender: sender || 'Fiverr Client',
                subject: 'Fiverr Inbox Message',
                preview: preview || fallback.slice(0, 240),
                bodyText: preview || lastOpenMsg || fallback,
                threadKey: threadKey || undefined,
                threadUrl,
              });
            }
          }
        }
      } else if (platform === 'upwork') {
        loggedIn =
          !isLoginUrl &&
          /upwork\\.com/i.test(lowerHref) &&
          !document.querySelector('input#login_username, form[name="login"]');

        if (loggedIn) {
          const candidates = Array.from(
            document.querySelectorAll(
              '.room-list-item, [data-test="room-list-item"], [class*="room-list-item"], [class*="room-item"], [role="listitem"]'
            )
          );
          const unreadItems = candidates
            .filter((el) => {
              const cls = String(el.className || '').toLowerCase();
              if (cls.includes('unread')) return true;
              return Boolean(
                el.querySelector(
                  '[data-test*="unread"], [class*="unread"], [aria-label*="unread" i], .air3-badge'
                )
              );
            })
            .slice(0, 20);

          const openMsgs = Array.from(
            document.querySelectorAll('[data-test="story-message"], .story-message, [class*="message-text"]')
          )
            .map((el) => clean(el.textContent || '', 600))
            .filter(Boolean);
          const lastOpenMsg = openMsgs.length > 0 ? openMsgs[openMsgs.length - 1] : '';

          for (const item of unreadItems) {
            const sender = clean(
              item.querySelector('[data-test="room-name"], .room-name, [class*="room-name"], [class*="title"], strong')?.textContent || '',
              120
            );
            const subtitle = clean(
              item.querySelector('[data-test="room-topic"], .room-topic, [class*="topic"], [class*="subtitle"]')?.textContent || '',
              160
            );
            const preview = clean(
              item.querySelector('[data-test="last-message"], .last-message, [class*="snippet"], [class*="preview"], p')?.textContent || '',
              450
            );
            const fallback = clean(item.textContent || '', 300);
            const rawHref =
              item.querySelector('a[href*="/messages/"]')?.getAttribute('href') ||
              item.closest('a')?.getAttribute('href') ||
              item.querySelector('a')?.getAttribute('href') ||
              '';
            const roomId = clean(
              item.getAttribute('data-room-id') || item.getAttribute('data-id') || '',
              120
            );
            let threadUrl;
            if (rawHref) {
              try {
                threadUrl = new URL(rawHref, window.location.origin).toString();
              } catch {
                threadUrl = undefined;
              }
            } else if (roomId && /^room_[a-zA-Z0-9_-]+$/.test(roomId)) {
              threadUrl = window.location.origin + '/ab/messages/rooms/' + roomId;
            }
            const threadKey = clean(roomId || rawHref || '', 140);
            if (sender || preview || fallback) {
              messages.push({
                platform: 'upwork',
                sender: sender || 'Upwork Client',
                subject: subtitle || 'Upwork Message',
                preview: preview || fallback.slice(0, 240),
                bodyText: preview || lastOpenMsg || fallback,
                threadKey: threadKey || undefined,
                threadUrl,
              });
            }
          }
        }
      }

      return {
        ok: true,
        platform,
        loggedIn,
        url: href,
        title,
        messages,
        bankAlerts,
      };
    } catch (err) {
      return {
        ok: false,
        platform: ${JSON.stringify(platformId)},
        loggedIn: false,
        url: String(window.location.href || ''),
        title: String(document.title || ''),
        messages: [],
        bankAlerts: [],
        error: err && err.message ? String(err.message) : 'DOM reader failed',
      };
    }
  })()`;
}

/**
 * Lightweight, strictly read-only DOM extraction script that reads ONLY the
 * currently opened/selected email thread or active chat conversation in the
 * active Inbox Browser Hub tab (never the full inbox list, never modifies DOM).
 */
function buildOpenThreadReaderScript(platformId) {
  return `(() => {
    try {
      const platform = ${JSON.stringify(platformId)};
      const href = String(window.location.href || '');
      const title = String(document.title || '');
      const lowerHref = href.toLowerCase();
      const cleanLine = (s, max = 300) => String(s || '').replace(/\\s+/g, ' ').trim().slice(0, max);
      const cleanBlock = (s, max = 4200) =>
        String(s || '')
          .replace(/\\r\\n/g, '\\n')
          .replace(/[ \\t]+\\n/g, '\\n')
          .replace(/\\n{3,}/g, '\\n\\n')
          .trim()
          .slice(0, max);

      const isLoginUrl =
        /accounts\\.google\\.com|accounts\\.zoho\\.|\\/login\\b|\\/signin\\b|\\/sign-in\\b|account-security\\/login/i.test(lowerHref);

      if (isLoginUrl) {
        return {
          ok: false,
          platform,
          url: href,
          error: 'Sign into this inbox tab first, then open an email or chat thread.',
        };
      }

      const selectedText = cleanBlock(
        (typeof window.getSelection === 'function' ? window.getSelection()?.toString() : '') || '',
        4000
      );

      let sender = '';
      let senderEmail = '';
      let subject = '';
      let bodyText = '';
      let threadKey = '';

      if (platform === 'gmail') {
        const subjectEl = document.querySelector('h2.hP');
        subject = cleanLine(subjectEl?.textContent || '', 240);

        const senderEls = Array.from(document.querySelectorAll('span.gD'));
        const latestSenderEl = senderEls.length > 0 ? senderEls[senderEls.length - 1] : null;
        sender = cleanLine(
          latestSenderEl?.getAttribute('name') || latestSenderEl?.textContent || '',
          140
        );
        senderEmail = cleanLine(latestSenderEl?.getAttribute('email') || '', 160);

        // Extract visible expanded message bodies in the open Gmail thread (strip quoted replies if fresh text exists)
        const bodyNodes = Array.from(document.querySelectorAll('div.a3s.aiL, div.a3s')).filter((el) => {
          const style = window.getComputedStyle(el);
          return style.display !== 'none' && style.visibility !== 'hidden' && el.offsetHeight > 0;
        });

        const extractedMessages = [];
        for (const node of bodyNodes.slice(-3)) {
          const clone = node.cloneNode(true);
          clone.querySelectorAll('.gmail_quote, .gmail_extra, blockquote.gmail_quote, .adL').forEach((q) => {
            if (q.parentNode) q.parentNode.removeChild(q);
          });
          let text = cleanBlock(clone.innerText || clone.textContent || '', 2400);
          if (!text) {
            text = cleanBlock(node.innerText || node.textContent || '', 2400);
          }
          if (text) {
            const msgContainer = node.closest('[data-message-id], .adn, .gs');
            const msgSenderEl = msgContainer?.querySelector('span.gD');
            const msgSender = cleanLine(
              msgSenderEl?.getAttribute('name') || msgSenderEl?.textContent || '',
              100
            );
            extractedMessages.push(
              msgSender && bodyNodes.length > 1 ? (msgSender + ':\\n' + text) : text
            );
          }
        }

        bodyText = cleanBlock(extractedMessages.join('\\n\\n---\\n\\n'), 4200);
        const hashMatch = href.match(/#(?:inbox|all|sent|starred|label\\/[^/]+)\\/([A-Za-z0-9]+)/i);
        if (hashMatch) threadKey = hashMatch[1];
      } else if (platform === 'zoho') {
        subject = cleanLine(
          document.querySelector(
            '.zmSubject, .zmMailSubject, .zm_mail_subject, .zmPVSub, [data-testid="mail-subject"], .zmMailView h1, .zmMailView h2'
          )?.textContent || '',
          240
        );

        const fromEl = document.querySelector(
          '.zmMailFrom, .zmPVFrom, .zmFrom, .zmSender, [data-testid="mail-from"], .zmFromAddr'
        );
        sender = cleanLine(
          fromEl?.getAttribute('title') || fromEl?.textContent || '',
          140
        );
        const emailMatch = sender.match(/[A-Z0-9._%+-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i);
        if (emailMatch) {
          senderEmail = emailMatch[0];
          sender = cleanLine(sender.replace(emailMatch[0], '').replace(/[<>()]/g, ''), 120) || senderEmail;
        }

        const contentEls = Array.from(
          document.querySelectorAll(
            '.zmMailContent, .zm_mail_content, [data-testid="mail-content"], .zmBodyContent, .zmPVBody, .jsCon'
          )
        ).filter((el) => el.offsetHeight > 0);

        const parts = contentEls
          .slice(-3)
          .map((el) => cleanBlock(el.innerText || el.textContent || '', 2400))
          .filter(Boolean);

        // Zoho Mail often renders open email bodies inside a same-origin iframe
        if (parts.length === 0) {
          const iframes = Array.from(document.querySelectorAll('iframe'));
          for (const frame of iframes) {
            try {
              const doc = frame.contentDocument;
              if (doc && doc.body) {
                const txt = cleanBlock(doc.body.innerText || doc.body.textContent || '', 3600);
                if (txt && txt.length >= 15) {
                  parts.push(txt);
                }
              }
            } catch {
              // Skip cross-origin iframe
            }
          }
        }

        bodyText = cleanBlock(parts.join('\\n\\n---\\n\\n'), 4200);
      } else if (platform === 'fiverr') {
        sender = cleanLine(
          document.querySelector(
            '[class*="conversation-header"] [class*="username"], [class*="chat-header"] [class*="username"], [class*="conversation-header"] a, [class*="conversation-header"] h2, [class*="conversation-header"] h3, main header h2, main header h3, main header strong'
          )?.textContent || '',
          120
        );
        subject = 'Fiverr Conversation';

        const msgNodes = Array.from(
          document.querySelectorAll(
            '.message-body, [class*="message-content"], [data-testid="message-text"], [class*="chat-message"] p, [class*="message-text"]'
          )
        ).filter((el) => el.offsetHeight > 0);

        const lines = [];
        for (const node of msgNodes.slice(-10)) {
          const txt = cleanBlock(node.innerText || node.textContent || '', 700);
          if (!txt) continue;
          const wrap = node.closest('[class*="message-item"], [class*="message-row"], li, article');
          const author = cleanLine(
            wrap?.querySelector('[class*="username"], [class*="sender"], strong')?.textContent || '',
            60
          );
          lines.push(author ? (author + ': ' + txt) : txt);
        }
        bodyText = cleanBlock(lines.join('\\n'), 4200);
        const pathMatch = href.match(/\\/inbox\\/([^/?#]+)/i);
        if (pathMatch) {
          threadKey = pathMatch[1];
          if (!sender) sender = pathMatch[1];
        }
      } else if (platform === 'upwork') {
        sender = cleanLine(
          document.querySelector(
            '[data-test="room-header-title"], [data-test="room-title"], .room-header h1, .room-header h2, .room-header h3, [class*="room-header"] [class*="title"], [class*="room-header"] strong'
          )?.textContent || '',
          140
        );
        subject =
          cleanLine(
            document.querySelector(
              '[data-test="room-header-subtitle"], [data-test="room-topic"], [class*="room-header"] [class*="subtitle"], [class*="room-header"] [class*="topic"]'
            )?.textContent || '',
            200
          ) || 'Upwork Conversation';

        const msgNodes = Array.from(
          document.querySelectorAll(
            '[data-test="story-message"], .story-message, [data-test="message-text"], [class*="story-content"], [class*="message-text"]'
          )
        ).filter((el) => el.offsetHeight > 0);

        const lines = [];
        for (const node of msgNodes.slice(-10)) {
          const txt = cleanBlock(node.innerText || node.textContent || '', 700);
          if (!txt) continue;
          const wrap = node.closest('[data-test="story"], .story-wrapper, [class*="story-item"], li, article');
          const author = cleanLine(
            wrap?.querySelector('[data-test="story-author"], [class*="author"], [class*="sender"], strong')?.textContent || '',
            60
          );
          lines.push(author ? (author + ': ' + txt) : txt);
        }
        bodyText = cleanBlock(lines.join('\\n'), 4200);
        const roomMatch = href.match(/\\/rooms\\/(room_[a-zA-Z0-9_-]+)/i);
        if (roomMatch) threadKey = roomMatch[1];
      }

      // Universal fallback: if the user highlighted specific message text on screen, use it
      if (!bodyText && selectedText) {
        bodyText = selectedText;
      }

      if (!bodyText) {
        return {
          ok: false,
          platform,
          url: href,
          error:
            'No open email or chat conversation detected in this tab. Click to open a specific email or chat thread first (or highlight its text), then try again.',
        };
      }

      return {
        ok: true,
        platform,
        url: href,
        title,
        message: {
          platform,
          sender: sender || (platform === 'fiverr' ? 'Fiverr Client' : platform === 'upwork' ? 'Upwork Client' : 'Client'),
          senderEmail: senderEmail || undefined,
          subject: subject || '(Open Thread)',
          preview: bodyText.replace(/\\s+/g, ' ').slice(0, 260),
          bodyText,
          threadKey: threadKey || undefined,
          threadUrl: href || undefined,
        },
      };
    } catch (err) {
      return {
        ok: false,
        platform: ${JSON.stringify(platformId)},
        url: String(window.location.href || ''),
        error: err && err.message ? String(err.message) : 'Failed to read open thread.',
      };
    }
  })()`;
}

/**
 * Strictly human-in-the-loop helper to locate a matching chat/email thread inside
 * the active tab, scroll it into view, and return its clickable viewport coordinates
 * (or navigate its SPA hash for Gmail) so Electron can dispatch a real trusted click.
 * NEVER types into composers or clicks Send.
 */
function buildLocateThreadScript({
  platformId,
  sender,
  senderEmail,
  subject,
  preview,
  threadKey,
  threadUrl,
  attempt,
}) {
  return `(async () => {
    try {
      const platform = ${JSON.stringify(platformId)};
      const targetSender = String(${JSON.stringify(sender || '')}).trim().toLowerCase();
      const targetEmail = String(${JSON.stringify(senderEmail || '')}).trim().toLowerCase();
      const rawSubject = String(${JSON.stringify(subject || '')}).trim().toLowerCase();
      const isGenericSubject = /^(fiverr inbox message|upwork message|\\(no subject\\)|\\(unread message\\)|\\(unread zoho email\\))$/i.test(rawSubject);
      const targetSubject = isGenericSubject ? '' : rawSubject;
      const targetPreview = String(${JSON.stringify(preview || '')}).replace(/\\s+/g, ' ').trim().toLowerCase().slice(0, 60);
      const targetKey = String(${JSON.stringify(threadKey || '')}).trim();
      const targetKeyLower = targetKey.toLowerCase();
      const targetUrl = String(${JSON.stringify(threadUrl || '')}).trim();
      const attemptNum = Number(${JSON.stringify(attempt || 0)});

      const norm = (s) => String(s || '').replace(/\\s+/g, ' ').trim().toLowerCase();
      const waitFrame = () => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r)));

      const extractRectPoint = (el) => {
        if (!el || typeof el.scrollIntoView !== 'function') return null;
        el.scrollIntoView({ behavior: 'instant', block: 'center', inline: 'nearest' });
        return waitFrame().then(() => {
          const rect = el.getBoundingClientRect();
          if (!rect || rect.width < 4 || rect.height < 4) return null;
          const vw = window.innerWidth || 1200;
          const vh = window.innerHeight || 700;
          const x = Math.max(4, Math.min(vw - 4, Math.round(rect.left + Math.min(rect.width * 0.5, 160))));
          const y = Math.max(4, Math.min(vh - 4, Math.round(rect.top + rect.height * 0.5)));
          return { x, y };
        });
      };

      const scoreRowText = (rowText, primaryTitleText = '') => {
        const lowerRow = norm(rowText);
        const lowerTitle = norm(primaryTitleText);
        if (!lowerRow && !lowerTitle) return 0;
        let score = 0;

        if (targetSender && lowerTitle) {
          if (lowerTitle === targetSender) score += 120;
          else if (lowerTitle.includes(targetSender) || (lowerTitle.length >= 3 && targetSender.includes(lowerTitle))) {
            score += 75;
          }
        }
        if (targetSubject && targetSubject.length >= 4) {
          const subNeedle = targetSubject.slice(0, 40);
          if (lowerRow.includes(subNeedle)) score += 90;
        }
        if (targetSender && targetSender.length >= 2 && lowerRow.includes(targetSender)) {
          score += 55;
        }
        if (targetEmail && targetEmail.length >= 4 && lowerRow.includes(targetEmail)) {
          score += 60;
        }
        if (targetPreview && targetPreview.length >= 10) {
          const prevNeedle = targetPreview.slice(0, 32);
          if (lowerRow.includes(prevNeedle)) score += 45;
        }
        return score;
      };

      if (platform === 'gmail') {
        const openSubject = norm(document.querySelector('h2.hP')?.textContent || '');
        const hash = String(window.location.hash || '');
        if (
          (targetKey && /^[a-f0-9]{10,32}$/i.test(targetKey) && hash.toLowerCase().includes(targetKeyLower)) ||
          (targetSubject && openSubject && (openSubject === targetSubject || openSubject.includes(targetSubject.slice(0, 32))))
        ) {
          return { found: true, alreadyOpen: true };
        }

        const rows = Array.from(document.querySelectorAll('tr.zA'));

        // If Gmail is currently inside a different open email thread and we have a legacy hex thread ID, jump straight to it
        if (targetKey && /^[a-f0-9]{10,32}$/i.test(targetKey)) {
          const exactRow = rows.find((r) => {
            const leg =
              r.getAttribute('data-legacy-thread-id') ||
              r.querySelector('[data-legacy-thread-id]')?.getAttribute('data-legacy-thread-id') ||
              '';
            return leg.toLowerCase() === targetKeyLower;
          });
          if (exactRow) {
            const clickEl = exactRow.querySelector('td.a4W, .xS, .y6, .bog') || exactRow;
            const pt = await extractRectPoint(clickEl);
            if (pt) return { found: true, x: pt.x, y: pt.y };
          }
          window.location.hash = '#inbox/' + targetKey;
          return { found: true, navigated: true };
        }

        // If no inbox rows are visible (user was viewing another thread), return to #inbox first so next attempt clicks the row
        if (rows.length === 0 && /#inbox\\/[A-Za-z0-9]+/i.test(hash)) {
          window.location.hash = '#inbox';
          return { found: false, needsRetry: true };
        }

        let bestRow = null;
        let bestScore = 0;
        for (const r of rows) {
          let score = 0;
          if (targetKey) {
            const tid =
              r.getAttribute('data-thread-id') ||
              r.querySelector('[data-thread-id]')?.getAttribute('data-thread-id') ||
              '';
            if (tid && tid.toLowerCase() === targetKeyLower) score += 200;
          }
          const senderName =
            r.querySelector('.yX .yW span[name]')?.getAttribute('name') ||
            r.querySelector('.yX .yW')?.textContent ||
            '';
          const senderEmailAttr = r.querySelector('.yX .yW span[email]')?.getAttribute('email') || '';
          score += scoreRowText((r.textContent || '') + ' ' + senderEmailAttr, senderName);
          if (score > bestScore) {
            bestScore = score;
            bestRow = r;
          }
        }

        if (bestRow && bestScore >= 45) {
          const clickEl = bestRow.querySelector('td.a4W, .xS, .y6, .bog') || bestRow;
          const pt = await extractRectPoint(clickEl);
          if (pt) return { found: true, x: pt.x, y: pt.y };
        }
        return { found: false, needsRetry: true };
      }

      if (platform === 'fiverr') {
        const rows = Array.from(
          document.querySelectorAll(
            '.contact-item, [data-testid*="conversation"], [class*="contact-item"], [class*="conversation-item"], aside [role="listitem"], aside a[href*="/inbox"]'
          )
        );
        let bestRow = null;
        let bestScore = 0;
        for (const r of rows) {
          let score = 0;
          const href = r.getAttribute('href') || r.querySelector('a')?.getAttribute('href') || '';
          const cid = r.getAttribute('data-conversation-id') || r.getAttribute('data-id') || '';
          if (targetKeyLower && ((cid && cid.toLowerCase() === targetKeyLower) || (href && href.toLowerCase().includes(targetKeyLower)))) {
            score += 200;
          }
          const uname =
            r.querySelector('.username, [class*="username"], [class*="sender"], strong, h4, h3')?.textContent || '';
          score += scoreRowText(r.textContent || '', uname);
          if (score > bestScore) {
            bestScore = score;
            bestRow = r;
          }
        }

        if (bestRow && bestScore >= 45) {
          const clickEl =
            bestRow.querySelector('a[href*="/inbox"], a, [class*="username"]') || bestRow;
          const pt = await extractRectPoint(clickEl);
          if (pt) return { found: true, x: pt.x, y: pt.y };
        }

        if (attemptNum >= 2 && targetUrl && /^https:\\/\\/([^/]*\\.)?fiverr\\.com\\/inbox/i.test(targetUrl)) {
          return { found: false, fallbackUrl: targetUrl };
        }
        return { found: false, needsRetry: true };
      }

      if (platform === 'upwork') {
        const rows = Array.from(
          document.querySelectorAll(
            '.room-list-item, [data-test="room-list-item"], [class*="room-list-item"], [class*="room-item"], [role="listitem"], a[href*="/messages/rooms/"]'
          )
        );
        let bestRow = null;
        let bestScore = 0;
        for (const r of rows) {
          let score = 0;
          const href = r.getAttribute('href') || r.querySelector('a')?.getAttribute('href') || '';
          const rid = r.getAttribute('data-room-id') || r.getAttribute('data-id') || '';
          if (targetKeyLower && ((rid && rid.toLowerCase() === targetKeyLower) || (href && href.toLowerCase().includes(targetKeyLower)))) {
            score += 200;
          }
          const roomName =
            r.querySelector('[data-test="room-name"], .room-name, [class*="room-name"], [class*="title"], strong')?.textContent || '';
          score += scoreRowText(r.textContent || '', roomName);
          if (score > bestScore) {
            bestScore = score;
            bestRow = r;
          }
        }

        if (bestRow && bestScore >= 45) {
          const clickEl =
            bestRow.querySelector('a[href*="/messages/"], a, [data-test="room-name"]') || bestRow;
          const pt = await extractRectPoint(clickEl);
          if (pt) return { found: true, x: pt.x, y: pt.y };
        }

        if (attemptNum >= 2 && targetUrl && /^https:\\/\\/([^/]*\\.)?upwork\\.com\\/ab\\/messages\\//i.test(targetUrl)) {
          return { found: false, fallbackUrl: targetUrl };
        }
        return { found: false, needsRetry: true };
      }

      if (platform === 'zoho') {
        const rows = Array.from(
          document.querySelectorAll(
            '.zmList, li.zmUnread, tr.zmUnread, [data-msgid], [class*="zmList"], [class*="mail-row"]'
          )
        );
        let bestRow = null;
        let bestScore = 0;
        for (const r of rows) {
          let score = 0;
          const mid = r.getAttribute('data-msgid') || r.getAttribute('data-id') || r.getAttribute('id') || '';
          if (targetKeyLower && mid && mid.toLowerCase() === targetKeyLower) {
            score += 200;
          }
          const senderTxt =
            r.querySelector('.zmListFrom, .zmFrom, .zmSender, [data-from], [class*="from"]')?.textContent || '';
          score += scoreRowText(r.textContent || '', senderTxt);
          if (score > bestScore) {
            bestScore = score;
            bestRow = r;
          }
        }

        if (bestRow && bestScore >= 45) {
          const clickEl =
            bestRow.querySelector('.zmListSub, .zmSubject, .zmListFrom, a') || bestRow;
          const pt = await extractRectPoint(clickEl);
          if (pt) return { found: true, x: pt.x, y: pt.y };
        }
        return { found: false, needsRetry: true };
      }

      return { found: false };
    } catch {
      return { found: false };
    }
  })()`;
}

function createAgentBrowserHub({ app, getMainWindow, showMainWindow, iconPath, gmailImapClient }) {
  const views = new Map(); // platformId -> { view, loaded, lastScannedAt, loggedIn, unreadCount, url, title }
  let activePlatform = null;
  let currentBounds = null;
  let isHubOpen = false;
  let agentSessionInitialized = false;
  let lastImapGmailState = {
    loggedIn: false,
    unreadCount: 0,
    lastScannedAt: null,
    email: '',
  };

  const stateFilePath = () => path.join(app.getPath('userData'), 'cadence-agent-platforms.json');

  function loadActivatedPlatforms() {
    try {
      const raw = fs.readFileSync(stateFilePath(), 'utf8');
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed)) {
        return parsed.filter((id) => PLATFORM_IDS.includes(id));
      }
    } catch {
      // First run — no persisted activated platforms yet
    }
    return [];
  }

  function saveActivatedPlatform(platformId) {
    if (!PLATFORM_IDS.includes(platformId)) return;
    try {
      const current = new Set(loadActivatedPlatforms());
      current.add(platformId);
      fs.writeFileSync(stateFilePath(), JSON.stringify(Array.from(current)), 'utf8');
    } catch {
      // Ignore disk errors
    }
  }

  let sessionCleanupPromise = Promise.resolve();

  function ensureAgentSessionConfigured() {
    if (agentSessionInitialized) return;
    agentSessionInitialized = true;
    const ses = session.fromPartition(AGENT_PARTITION);
    configureSessionForGoogleAuth(ses);

    // Clear any stale Google "not secure" marker cookies once after upgrading to aligned Client Hints
    try {
      const markerPath = path.join(app.getPath('userData'), 'cadence-google-auth-fix-v2.marker');
      if (!fs.existsSync(markerPath)) {
        fs.writeFileSync(markerPath, new Date().toISOString(), 'utf8');
        sessionCleanupPromise = clearGoogleAuthCookies(ses).catch(() => {});
      }
    } catch {
      // Ignore marker file errors
    }

    if (ses.setPermissionRequestHandler) {
      ses.setPermissionRequestHandler((_wc, permission, callback) => {
        if (
          permission === 'notifications' ||
          permission === 'clipboard-read' ||
          permission === 'clipboard-sanitized-write' ||
          permission === 'media'
        ) {
          callback(true);
          return;
        }
        callback(false);
      });
    }
  }

  let externalLoginSession = null;

  const realBrowserProfileDir = () =>
    path.join(app.getPath('userData'), 'cadence-real-browser-auth');

  function emitAuthStatus(payload) {
    const mainWindow = getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.webContents.send('cadence:inbox-hub-auth-status', {
        timestampMs: Date.now(),
        ...payload,
      });
    }
  }

  async function detectGoogleBlockInWebContents(wc, platformId) {
    if (!wc || wc.isDestroyed()) return;
    const currentUrl = String(wc.getURL() || '');
    const lowerUrl = currentUrl.toLowerCase();

    if (lowerUrl.includes('mail.google.com/mail/')) {
      emitAuthStatus({
        state: 'signed_in',
        platform: platformId,
        message: 'Signed in to Gmail.',
      });
      return;
    }

    if (!lowerUrl.includes('accounts.google.com')) return;

    const urlSignalsBlock =
      /\/signin\/rejected|\/v3\/signin\/rejected|rejected\?|disallowed_useragent/i.test(lowerUrl);

    if (urlSignalsBlock) {
      emitAuthStatus({
        state: 'google_blocked',
        platform: platformId,
        message:
          'Google blocked embedded sign-in. Click "Sign In via Chrome / Edge" to sign in safely with your real browser and sync automatically.',
      });
      return;
    }

    try {
      const blocked = await wc.executeJavaScript(
        `(() => {
          try {
            const txt = String((document.body && document.body.innerText) || '').toLowerCase();
            return (
              txt.includes('this browser or app may not be secure') ||
              (txt.includes("couldn't sign you in") && txt.includes('supported browser'))
            );
          } catch {
            return false;
          }
        })()`,
        true
      );
      if (blocked) {
        emitAuthStatus({
          state: 'google_blocked',
          platform: platformId,
          message:
            'Google blocked embedded sign-in. Click "Sign In via Chrome / Edge" to sign in safely with your real browser and sync automatically.',
        });
      }
    } catch {
      // Ignore transient navigation errors
    }
  }

  function ensurePlatformView(platformId) {
    if (!PLATFORM_IDS.includes(platformId)) {
      throw new Error(`Unsupported platform: ${platformId}`);
    }
    ensureAgentSessionConfigured();

    const existing = views.get(platformId);
    if (existing && existing.view && !existing.view.webContents.isDestroyed()) {
      return existing;
    }

    const meta = AGENT_PLATFORMS[platformId];
    const chromeUa = getStandardChromeUserAgent();

    const view = new WebContentsView({
      webPreferences: {
        partition: AGENT_PARTITION,
        contextIsolation: true,
        nodeIntegration: false,
        sandbox: true,
      },
    });

    view.setVisible(false);
    view.webContents.setUserAgent(chromeUa);

    // Allow OAuth/SSO sign-in popups inside the exact same persistent partition with matching Chrome identity
    view.webContents.setWindowOpenHandler(({ url }) => {
      if (isAuthPopupUrl(url)) {
        return {
          action: 'allow',
          overrideBrowserWindowOptions: {
            width: 560,
            height: 700,
            autoHideMenuBar: true,
            webPreferences: {
              partition: AGENT_PARTITION,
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

    view.webContents.on('did-create-window', (childWindow) => {
      if (childWindow && !childWindow.isDestroyed()) {
        childWindow.webContents.setUserAgent(chromeUa);
        childWindow.webContents.on('did-finish-load', () => {
          void detectGoogleBlockInWebContents(childWindow.webContents, platformId);
        });
      }
    });

    const record = {
      platformId,
      view,
      loaded: false,
      loggedIn: false,
      lastScannedAt: null,
      unreadCount: 0,
      url: meta.url,
      title: meta.label,
    };

    view.webContents.on('did-finish-load', () => {
      record.loaded = true;
      record.url = view.webContents.getURL() || meta.url;
      record.title = view.webContents.getTitle() || meta.label;
      void detectGoogleBlockInWebContents(view.webContents, platformId);
    });

    view.webContents.on('did-navigate-in-page', (_e, url) => {
      record.url = url || record.url;
      record.title = view.webContents.getTitle() || record.title;
    });

    view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
    view.setVisible(false);

    const mainWindow = getMainWindow();
    if (isHubOpen && activePlatform === platformId && mainWindow && !mainWindow.isDestroyed()) {
      try {
        mainWindow.contentView.addChildView(view);
      } catch {
        // Already attached
      }
    }

    views.set(platformId, record);
    saveActivatedPlatform(platformId);
    void sessionCleanupPromise.finally(() => {
      if (!view.webContents.isDestroyed()) {
        void view.webContents.loadURL(meta.url, { userAgent: chromeUa });
      }
    });

    return record;
  }

  async function runExternalCookieImport(sessionObj) {
    if (!sessionObj || sessionObj.importPromise) {
      return sessionObj?.importPromise || { ok: false, error: 'No active browser login session' };
    }

    const doImport = async () => {
      const { browser, profileDir, platform } = sessionObj;
      emitAuthStatus({
        state: 'importing',
        platform,
        browserName: browser.name,
        message: `Syncing signed-in session from ${browser.name} into Cadence...`,
      });

      // Allow Chrome/Edge to release SQLite cookie database locks after closing
      await sleep(750);

      let cookies = [];
      let lastError = null;
      for (let attempt = 0; attempt < 2; attempt++) {
        try {
          cookies = await fetchCookiesViaHeadlessCdp(browser.executablePath, profileDir);
          lastError = null;
          break;
        } catch (err) {
          lastError = err;
          await sleep(1100);
        }
      }

      if (lastError && cookies.length === 0) {
        const errMsg =
          lastError instanceof Error ? lastError.message : 'Failed to read browser cookies';
        emitAuthStatus({
          state: 'error',
          platform,
          browserName: browser.name,
          message: `Could not import cookies from ${browser.name}: ${errMsg}. Close all ${browser.name} sign-in windows and try again.`,
        });
        return { ok: false, error: errMsg };
      }

      ensureAgentSessionConfigured();
      const ses = session.fromPartition(AGENT_PARTITION);
      const { imported } = await importCdpCookiesToSession(ses, cookies);

      if (imported === 0) {
        emitAuthStatus({
          state: 'error',
          platform,
          browserName: browser.name,
          message: `No signed-in cookies were found in ${browser.name}. Please complete sign-in before closing the browser window.`,
        });
        return { ok: false, importedCount: 0, error: 'No cookies found to import' };
      }

      // Reload the target inbox tab with the freshly imported cookies
      const target = PLATFORM_IDS.includes(platform) ? platform : activePlatform || 'gmail';
      const rec = ensurePlatformView(target);
      if (rec && rec.view && !rec.view.webContents.isDestroyed()) {
        void rec.view.webContents.loadURL(AGENT_PLATFORMS[target].url, {
          userAgent: getStandardChromeUserAgent(),
        });
      }

      showMainWindow();
      emitAuthStatus({
        state: 'imported',
        platform: target,
        browserName: browser.name,
        importedCount: imported,
        message: `Synced ${imported} session cookies from ${browser.name}. Reloading ${AGENT_PLATFORMS[target].label}...`,
      });

      return { ok: true, importedCount: imported, browserName: browser.name, platform: target };
    };

    sessionObj.importPromise = doImport().finally(() => {
      if (externalLoginSession === sessionObj) {
        externalLoginSession = null;
      }
    });

    return sessionObj.importPromise;
  }

  async function startExternalBrowserLogin({ platform } = {}) {
    const target = PLATFORM_IDS.includes(platform) ? platform : activePlatform || 'gmail';
    const browser = findInstalledRealBrowser();
    if (!browser) {
      const msg =
        'Could not find Google Chrome, Microsoft Edge, or Brave installed on this computer.';
      emitAuthStatus({ state: 'error', platform: target, message: msg });
      return { ok: false, error: msg };
    }

    // If an old external login window is still open, close it cleanly before launching a new one
    if (externalLoginSession && externalLoginSession.child) {
      const oldSession = externalLoginSession;
      externalLoginSession = null;
      await terminateBrowserProcessGracefully(oldSession.child, false);
      await sleep(500);
    }

    const profileDir = realBrowserProfileDir();
    try {
      fs.mkdirSync(profileDir, { recursive: true });
    } catch {
      // Ignore if already exists
    }

    const targetUrl = AGENT_PLATFORMS[target]?.url || AGENT_PLATFORMS.gmail.url;

    // CRITICAL: Launch genuine Chrome/Edge with ZERO debugging or automation flags
    // so Google Sign-In passes 100% natively without "browser may not be secure".
    const child = spawn(
      browser.executablePath,
      [
        '--no-first-run',
        '--no-default-browser-check',
        `--user-data-dir=${profileDir}`,
        targetUrl,
      ],
      {
        stdio: 'ignore',
      }
    );

    const sessionObj = {
      child,
      browser,
      profileDir,
      platform: target,
      importPromise: null,
      cancelled: false,
    };
    externalLoginSession = sessionObj;

    emitAuthStatus({
      state: 'browser_open',
      platform: target,
      browserName: browser.name,
      message: `${browser.name} opened — sign in normally, then close that window (or click "Import Login Now") to sync into Cadence.`,
    });

    child.once('error', (err) => {
      if (externalLoginSession === sessionObj) {
        externalLoginSession = null;
      }
      emitAuthStatus({
        state: 'error',
        platform: target,
        browserName: browser.name,
        message: `Failed to launch ${browser.name}: ${err?.message || 'Unknown error'}`,
      });
    });

    child.once('exit', () => {
      if (sessionObj.cancelled) return;
      void runExternalCookieImport(sessionObj);
    });

    return {
      ok: true,
      browserName: browser.name,
      platform: target,
    };
  }

  async function finishExternalBrowserLogin({ platform } = {}) {
    const target = PLATFORM_IDS.includes(platform) ? platform : activePlatform || 'gmail';

    if (externalLoginSession) {
      const sessionObj = externalLoginSession;
      if (sessionObj.child && sessionObj.child.exitCode === null) {
        await terminateBrowserProcessGracefully(sessionObj.child, false);
      }
      return runExternalCookieImport(sessionObj);
    }

    // Even if the user closed the browser earlier or wants to re-sync from the saved profile
    const browser = findInstalledRealBrowser();
    const profileDir = realBrowserProfileDir();
    if (!browser || !fs.existsSync(profileDir)) {
      const msg = 'Click "Sign In via Chrome / Edge" first to sign in with your real browser.';
      emitAuthStatus({ state: 'error', platform: target, message: msg });
      return { ok: false, error: msg };
    }

    const adHocSession = {
      child: null,
      browser,
      profileDir,
      platform: target,
      importPromise: null,
      cancelled: false,
    };
    externalLoginSession = adHocSession;
    return runExternalCookieImport(adHocSession);
  }

  function applyBoundsToActiveView() {
    const mainWindow = getMainWindow();
    if (!mainWindow || mainWindow.isDestroyed()) return;

    for (const [id, rec] of views.entries()) {
      if (!rec.view || rec.view.webContents.isDestroyed()) continue;
      if (isHubOpen && id === activePlatform && currentBounds) {
        const x = Math.max(0, Math.round(currentBounds.x || 0));
        const y = Math.max(0, Math.round(currentBounds.y || 0));
        const width = Math.max(100, Math.round(currentBounds.width || 800));
        const height = Math.max(100, Math.round(currentBounds.height || 500));
        try {
          mainWindow.contentView.addChildView(rec.view);
        } catch {
          // Already attached
        }
        rec.view.setBounds({ x, y, width, height });
        rec.view.setVisible(true);
      } else {
        rec.view.setVisible(false);
        rec.view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
        try {
          mainWindow.contentView.removeChildView(rec.view);
        } catch {
          // Already detached
        }
      }
    }
  }

  function openHub({ platform, bounds } = {}) {
    const target = PLATFORM_IDS.includes(platform) ? platform : activePlatform || 'gmail';
    activePlatform = target;
    if (bounds && typeof bounds === 'object') {
      currentBounds = bounds;
    }
    isHubOpen = true;
    ensurePlatformView(target);
    applyBoundsToActiveView();
    return getStatus();
  }

  function setBounds(bounds) {
    if (!bounds || typeof bounds !== 'object') return;
    currentBounds = bounds;
    if (isHubOpen) {
      applyBoundsToActiveView();
    }
  }

  function closeHub() {
    isHubOpen = false;
    applyBoundsToActiveView();
    const mainWindow = getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed() && !mainWindow.webContents.isDestroyed()) {
      try {
        mainWindow.webContents.focus();
      } catch {
        // Non-fatal
      }
    }
    return getStatus();
  }

  async function navigate({ platform, action } = {}) {
    const target = PLATFORM_IDS.includes(platform) ? platform : activePlatform;
    if (!target) return { ok: false };
    const rec = ensurePlatformView(target);
    const wc = rec.view.webContents;
    if (wc.isDestroyed()) return { ok: false };

    if (action === 'reload') {
      wc.reload();
    } else if (action === 'back' && wc.navigationHistory?.canGoBack?.()) {
      wc.navigationHistory.goBack();
    } else if (action === 'home') {
      void wc.loadURL(AGENT_PLATFORMS[target].url, { userAgent: getStandardChromeUserAgent() });
    } else if (action === 'open_external') {
      const url = wc.getURL() || AGENT_PLATFORMS[target].url;
      void shell.openExternal(url);
    } else if (action === 'reset_google_auth') {
      const ses = session.fromPartition(AGENT_PARTITION);
      await clearGoogleAuthCookies(ses);
      void wc.loadURL(AGENT_PLATFORMS[target].url, { userAgent: getStandardChromeUserAgent() });
      return { ok: true, url: AGENT_PLATFORMS[target].url };
    }
    return { ok: true, url: wc.getURL() || AGENT_PLATFORMS[target].url };
  }

  function waitForViewReady(rec, timeoutMs = 9000) {
    if (rec.loaded && !rec.view.webContents.isLoadingMainFrame()) {
      return Promise.resolve();
    }
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        clearTimeout(timer);
        resolve();
      };
      const timer = setTimeout(finish, timeoutMs);
      rec.view.webContents.once('did-finish-load', () => {
        setTimeout(finish, 1200);
      });
    });
  }

  async function scanPlatforms({ platforms, includeBankAlerts } = {}) {
    const activated = loadActivatedPlatforms();
    const openedIds = Array.from(views.keys());
    const gmailImapConfigured = Boolean(gmailImapClient && gmailImapClient.getConfig().configured);

    let targetIds;
    if (Array.isArray(platforms) && platforms.length > 0) {
      targetIds = platforms.filter((id) => PLATFORM_IDS.includes(id));
    } else {
      targetIds = Array.from(
        new Set([...openedIds, ...activated, ...(gmailImapConfigured ? ['gmail'] : [])])
      );
    }

    if (targetIds.length === 0) {
      return {
        ok: true,
        scannedPlatforms: [],
        messages: [],
        bankAlerts: [],
        statuses: getStatus().platforms,
      };
    }

    const allMessages = [];
    const allBankAlerts = [];
    const scannedPlatforms = [];

    for (const id of targetIds) {
      if (id === 'gmail' && gmailImapConfigured) {
        try {
          const imapRes = await gmailImapClient.scanUnreadForHub({
            includeBankAlerts: Boolean(includeBankAlerts),
          });
          if (imapRes) {
            lastImapGmailState = {
              loggedIn: Boolean(imapRes.loggedIn),
              unreadCount: Number(imapRes.unreadCount || 0),
              lastScannedAt: new Date().toISOString(),
              email: imapRes.email || '',
            };
            if (Array.isArray(imapRes.messages) && imapRes.messages.length > 0) {
              allMessages.push(...imapRes.messages);
            }
            if (Array.isArray(imapRes.bankAlerts) && imapRes.bankAlerts.length > 0) {
              allBankAlerts.push(...imapRes.bankAlerts);
            }
            scannedPlatforms.push({
              platform: 'gmail',
              loggedIn: Boolean(imapRes.loggedIn),
              unreadCount: Number(imapRes.unreadCount || 0),
              ...(imapRes.error ? { error: imapRes.error } : {}),
            });
            continue;
          }
        } catch (err) {
          scannedPlatforms.push({
            platform: 'gmail',
            loggedIn: false,
            unreadCount: 0,
            error: err instanceof Error ? err.message : 'Gmail IMAP scan failed',
          });
          continue;
        }
      }

      try {
        const rec = ensurePlatformView(id);
        await waitForViewReady(rec, 8500);
        if (rec.view.webContents.isDestroyed()) continue;

        const script = buildDomScannerScript(id, {
          includeBankAlerts: Boolean(includeBankAlerts && id === 'gmail'),
        });
        const result = await rec.view.webContents.executeJavaScript(script, false);
        rec.lastScannedAt = new Date().toISOString();

        if (result && result.ok) {
          rec.loggedIn = Boolean(result.loggedIn);
          rec.url = result.url || rec.url;
          rec.title = result.title || rec.title;
          const msgs = Array.isArray(result.messages) ? result.messages : [];
          rec.unreadCount = msgs.length;
          allMessages.push(...msgs);
          if (Array.isArray(result.bankAlerts) && result.bankAlerts.length > 0) {
            allBankAlerts.push(...result.bankAlerts);
          }
          scannedPlatforms.push({
            platform: id,
            loggedIn: rec.loggedIn,
            unreadCount: msgs.length,
          });
        }
      } catch (err) {
        scannedPlatforms.push({
          platform: id,
          loggedIn: false,
          unreadCount: 0,
          error: err instanceof Error ? err.message : 'Scan failed',
        });
      }
    }

    return {
      ok: true,
      scannedPlatforms,
      messages: allMessages,
      bankAlerts: allBankAlerts,
      statuses: getStatus().platforms,
    };
  }

  async function dispatchTrustedClick(wc, x, y) {
    if (!wc || wc.isDestroyed() || !isHubOpen) return;
    const safeX = Math.max(2, Math.round(Number(x) || 0));
    const safeY = Math.max(2, Math.round(Number(y) || 0));
    try {
      wc.focus();
    } catch {
      // Non-fatal
    }
    wc.sendInputEvent({ type: 'mouseMove', x: safeX, y: safeY });
    await sleep(35);
    if (wc.isDestroyed() || !isHubOpen) return;
    wc.sendInputEvent({ type: 'mouseDown', x: safeX, y: safeY, button: 'left', clickCount: 1 });
    await sleep(45);
    if (wc.isDestroyed() || !isHubOpen) return;
    wc.sendInputEvent({ type: 'mouseUp', x: safeX, y: safeY, button: 'left', clickCount: 1 });
  }

  async function focusThread({
    platform,
    sender,
    senderEmail,
    subject,
    preview,
    threadKey,
    threadUrl,
    bounds,
  } = {}) {
    const target = PLATFORM_IDS.includes(platform) ? platform : 'gmail';
    showMainWindow();
    openHub({ platform: target, bounds });
    const rec = views.get(target);
    if (rec && rec.view && !rec.view.webContents.isDestroyed()) {
      await waitForViewReady(rec, 7500);
      // Give the newly shown WebContentsView a moment to settle layout & SPA hydration
      await sleep(180);

      for (let attempt = 0; attempt < 6; attempt += 1) {
        if (!rec.view || rec.view.webContents.isDestroyed() || !isHubOpen || activePlatform !== target) {
          break;
        }
        try {
          const located = await rec.view.webContents.executeJavaScript(
            buildLocateThreadScript({
              platformId: target,
              sender,
              senderEmail,
              subject,
              preview,
              threadKey,
              threadUrl,
              attempt,
            }),
            true
          );

          if (located && located.found) {
            if (typeof located.x === 'number' && typeof located.y === 'number') {
              await dispatchTrustedClick(rec.view.webContents, located.x, located.y);
            }
            break;
          }

          if (located && typeof located.fallbackUrl === 'string' && located.fallbackUrl) {
            void rec.view.webContents.loadURL(located.fallbackUrl, {
              userAgent: getStandardChromeUserAgent(),
            });
            break;
          }
        } catch {
          // Retry briefly while SPA finishes hydrating
        }
        await sleep(450);
      }
    }
    return getStatus();
  }

  async function readOpenThread({ platform } = {}) {
    const candidate = platform || activePlatform || 'gmail';
    const id = AGENT_PLATFORMS[candidate] ? candidate : 'gmail';
    const rec = views.get(id);
    if (!rec || !rec.view || rec.view.webContents.isDestroyed()) {
      return {
        ok: false,
        platform: id,
        error: `Open the ${AGENT_PLATFORMS[id].label} tab and select a message thread first.`,
      };
    }

    try {
      const result = await rec.view.webContents.executeJavaScript(
        buildOpenThreadReaderScript(id),
        false
      );
      if (result && result.ok && result.message) {
        return result;
      }
      return {
        ok: false,
        platform: id,
        url: rec.view.webContents.getURL() || rec.url,
        error:
          (result && result.error) ||
          'Open a specific email or chat thread in this tab first, then click Summarize Open Mail.',
      };
    } catch (err) {
      return {
        ok: false,
        platform: id,
        error: err && err.message ? String(err.message) : 'Could not read the open message.',
      };
    }
  }

  function showDesktopNotification({ title, body, platform, summaryId, draftId, silent } = {}) {
    try {
      if (!Notification.isSupported()) return { ok: false };
      const targetId = summaryId || draftId || null;
      const notif = new Notification({
        title: String(title || 'Cadence').slice(0, 140),
        body: String(body || 'New notification.').slice(0, 240),
        icon: iconPath && fs.existsSync(iconPath) ? iconPath : undefined,
        silent: Boolean(silent),
      });
      notif.on('click', () => {
        showMainWindow();
        if (platform || targetId) {
          const mainWindow = getMainWindow();
          if (mainWindow && !mainWindow.isDestroyed()) {
            mainWindow.webContents.send('cadence:open-agent-inbox', {
              platform: platform || null,
              summaryId: targetId,
              draftId: targetId,
            });
          }
        }
      });
      notif.show();
      return { ok: true };
    } catch {
      return { ok: false };
    }
  }

  function getStatus() {
    const activated = new Set(loadActivatedPlatforms());
    const gmailImapCfg = gmailImapClient ? gmailImapClient.getConfig() : null;
    const platforms = {};
    for (const id of PLATFORM_IDS) {
      if (id === 'gmail' && gmailImapCfg && gmailImapCfg.configured) {
        platforms[id] = {
          id,
          label: AGENT_PLATFORMS[id].label,
          url: 'imap://imap.gmail.com',
          title: gmailImapCfg.email || 'Gmail (App Password)',
          opened: true,
          activated: true,
          loaded: true,
          loggedIn: true,
          unreadCount: lastImapGmailState.unreadCount || 0,
          lastScannedAt: lastImapGmailState.lastScannedAt || null,
        };
        continue;
      }
      const rec = views.get(id);
      platforms[id] = {
        id,
        label: AGENT_PLATFORMS[id].label,
        url: rec?.url || AGENT_PLATFORMS[id].url,
        title: rec?.title || AGENT_PLATFORMS[id].label,
        opened: Boolean(rec),
        activated: activated.has(id) || Boolean(rec),
        loaded: Boolean(rec?.loaded),
        loggedIn: Boolean(rec?.loggedIn),
        unreadCount: rec?.unreadCount || 0,
        lastScannedAt: rec?.lastScannedAt || null,
      };
    }
    return {
      isOpen: isHubOpen,
      activePlatform,
      partition: AGENT_PARTITION,
      platforms,
    };
  }

  function destroyAll() {
    isHubOpen = false;
    if (externalLoginSession) {
      externalLoginSession.cancelled = true;
      if (externalLoginSession.child) {
        void terminateBrowserProcessGracefully(externalLoginSession.child, true);
      }
      externalLoginSession = null;
    }
    const mainWindow = getMainWindow();
    for (const rec of views.values()) {
      try {
        if (mainWindow && !mainWindow.isDestroyed() && rec.view) {
          mainWindow.contentView.removeChildView(rec.view);
        }
        if (rec.view && !rec.view.webContents.isDestroyed()) {
          rec.view.webContents.close();
        }
      } catch {
        // Ignore teardown errors
      }
    }
    views.clear();
  }

  return {
    openHub,
    setBounds,
    closeHub,
    navigate,
    startExternalBrowserLogin,
    finishExternalBrowserLogin,
    scanPlatforms,
    focusThread,
    readOpenThread,
    showDesktopNotification,
    getStatus,
    destroyAll,
  };
}

module.exports = {
  AGENT_PARTITION,
  AGENT_PLATFORMS,
  clearGoogleAuthCookies,
  configureSessionForGoogleAuth,
  createAgentBrowserHub,
  getStandardChromeUserAgent,
};
