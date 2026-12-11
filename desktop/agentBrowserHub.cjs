const { Notification, session, shell, WebContentsView } = require('electron');
const fs = require('fs');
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
  whatsapp: {
    id: 'whatsapp',
    label: 'WhatsApp',
    url: 'https://web.whatsapp.com/',
    hostHints: ['web.whatsapp.com'],
  },
};

const PLATFORM_IDS = Object.keys(AGENT_PLATFORMS);

const AGENT_VIEW_PRELOAD_PATH = path.join(__dirname, 'agentViewPreload.cjs');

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
      for (const key of Object.keys(requestHeaders)) {
        const lk = key.toLowerCase();
        if (lk === 'sec-ch-ua-full-version-list') {
          requestHeaders[key] = secChUaFullList;
        } else if (lk === 'sec-ch-ua-full-version') {
          requestHeaders[key] = `"${full}"`;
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

function isAuthPopupUrl(rawUrl) {
  try {
    const parsed = new URL(rawUrl);
    if (parsed.protocol !== 'https:' && parsed.protocol !== 'http:') return false;
    const host = parsed.hostname.toLowerCase();
    return (
      host === 'accounts.google.com' ||
      host.endsWith('.accounts.google.com') ||
      host.endsWith('.google.com') ||
      host.endsWith('.youtube.com') ||
      host.endsWith('.zoho.com') ||
      host.endsWith('.zoho.in') ||
      host.endsWith('.zoho.eu') ||
      host.endsWith('.fiverr.com') ||
      host.endsWith('.upwork.com') ||
      host.endsWith('.whatsapp.com') ||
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

          const unreadRows = Array.from(document.querySelectorAll('tr.zA.zE, tr.zE')).slice(0, 25);
          for (const row of unreadRows) {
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

            const threadEl = row.querySelector('[data-legacy-thread-id], [data-thread-id]');
            const threadKey = clean(
              row.getAttribute('data-legacy-thread-id') ||
              row.getAttribute('data-thread-id') ||
              threadEl?.getAttribute('data-legacy-thread-id') ||
              threadEl?.getAttribute('data-thread-id') ||
              '',
              120
            );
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
            const threadKey = clean(
              item.getAttribute('data-conversation-id') ||
              item.getAttribute('data-id') ||
              item.querySelector('a')?.getAttribute('href') ||
              '',
              120
            );
            if (sender || preview || fallback) {
              messages.push({
                platform: 'fiverr',
                sender: sender || 'Fiverr Client',
                subject: 'Fiverr Inbox Message',
                preview: preview || fallback.slice(0, 240),
                bodyText: preview || lastOpenMsg || fallback,
                threadKey: threadKey || undefined,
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
            const threadKey = clean(
              item.getAttribute('data-room-id') ||
              item.getAttribute('data-id') ||
              item.querySelector('a')?.getAttribute('href') ||
              '',
              120
            );
            if (sender || preview || fallback) {
              messages.push({
                platform: 'upwork',
                sender: sender || 'Upwork Client',
                subject: subtitle || 'Upwork Message',
                preview: preview || fallback.slice(0, 240),
                bodyText: preview || lastOpenMsg || fallback,
                threadKey: threadKey || undefined,
              });
            }
          }
        }
      } else if (platform === 'whatsapp') {
        const paneSide = document.querySelector('#pane-side');
        loggedIn = Boolean(paneSide);

        if (loggedIn && paneSide) {
          const activeChatHeader = clean(
            document.querySelector('#main header span[title], #main header [data-testid="conversation-info-header-chat-title"]')?.textContent || '',
            120
          );
          const activeIncoming = Array.from(document.querySelectorAll('#main .message-in .copyable-text, #main .message-in span.selectable-text'))
            .slice(-4)
            .map((el) => clean(el.textContent || '', 400))
            .filter(Boolean)
            .join('\\n');

          const rows = Array.from(
            paneSide.querySelectorAll('[role="listitem"], [data-testid="cell-frame-container"]')
          );
          const seenChatKeys = new Set();

          for (const row of rows) {
            if (messages.length >= 25) break;
            const unreadEl = row.querySelector(
              'span[aria-label*="unread" i], [data-testid="icon-unread-count"], [aria-label*="unread message" i]'
            );
            if (!unreadEl) continue;

            const titleSpans = Array.from(row.querySelectorAll('span[title]'))
              .map((el) => clean(el.getAttribute('title') || el.textContent || '', 300))
              .filter(Boolean);

            const sender = titleSpans[0] || clean(row.querySelector('[dir="auto"]')?.textContent || '', 120) || 'WhatsApp Contact';
            const preview =
              (titleSpans.length > 1 ? titleSpans[titleSpans.length - 1] : '') ||
              clean(row.querySelector('[data-testid="last-msg-status"]')?.parentElement?.textContent || '', 350) ||
              clean(row.textContent || '', 300);

            const dedupeKey = (sender + '|' + preview).toLowerCase();
            if (seenChatKeys.has(dedupeKey)) continue;
            seenChatKeys.add(dedupeKey);

            const bodyText =
              activeChatHeader &&
              activeChatHeader.toLowerCase() === sender.toLowerCase() &&
              activeIncoming
                ? activeIncoming
                : preview;

            messages.push({
              platform: 'whatsapp',
              sender,
              subject: 'WhatsApp Message',
              preview: preview.slice(0, 240),
              bodyText: bodyText || preview,
              threadKey: 'wa_' + sender.toLowerCase().replace(/[^a-z0-9]+/g, '_').slice(0, 64),
            });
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
 * Lightweight, strictly human-in-the-loop helper to focus/highlight a matching thread
 * in the active tab when the user clicks "Focus Tab to Send". Never sends anything.
 */
function buildFocusThreadScript(platformId, sender, subject) {
  return `(() => {
    try {
      const platform = ${JSON.stringify(platformId)};
      const targetSender = String(${JSON.stringify(sender || '')}).trim().toLowerCase();
      const targetSubject = String(${JSON.stringify(subject || '')}).trim().toLowerCase();
      if (!targetSender && !targetSubject) return false;

      const matchesText = (txt) => {
        const lower = String(txt || '').toLowerCase();
        if (targetSubject && targetSubject.length >= 4 && !/^(fiverr inbox message|upwork message|whatsapp message|\\(no subject\\))$/i.test(targetSubject)) {
          if (lower.includes(targetSubject.slice(0, 32))) return true;
        }
        if (targetSender && targetSender.length >= 2 && lower.includes(targetSender)) {
          return true;
        }
        return false;
      };

      if (platform === 'gmail') {
        const rows = Array.from(document.querySelectorAll('tr.zA'));
        const hit = rows.find((r) => matchesText(r.textContent));
        if (hit) {
          hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hit.click();
          return true;
        }
      } else if (platform === 'zoho') {
        const rows = Array.from(document.querySelectorAll('.zmList, li.zmUnread, tr.zmUnread, [data-msgid]'));
        const hit = rows.find((r) => matchesText(r.textContent));
        if (hit) {
          hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hit.click();
          return true;
        }
      } else if (platform === 'fiverr') {
        const rows = Array.from(document.querySelectorAll('.contact-item, [data-testid*="conversation"], [class*="contact-item"]'));
        const hit = rows.find((r) => matchesText(r.textContent));
        if (hit) {
          hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hit.click();
          return true;
        }
      } else if (platform === 'upwork') {
        const rows = Array.from(document.querySelectorAll('.room-list-item, [data-test="room-list-item"], [class*="room-item"]'));
        const hit = rows.find((r) => matchesText(r.textContent));
        if (hit) {
          hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hit.click();
          return true;
        }
      } else if (platform === 'whatsapp') {
        const rows = Array.from(document.querySelectorAll('#pane-side [role="listitem"], #pane-side [data-testid="cell-frame-container"]'));
        const hit = rows.find((r) => matchesText(r.textContent));
        if (hit) {
          hit.scrollIntoView({ behavior: 'smooth', block: 'center' });
          hit.click();
          return true;
        }
      }
      return false;
    } catch {
      return false;
    }
  })()`;
}

function createAgentBrowserHub({ app, getMainWindow, showMainWindow, iconPath }) {
  const views = new Map(); // platformId -> { view, loaded, lastScannedAt, loggedIn, unreadCount, url, title }
  let activePlatform = null;
  let currentBounds = null;
  let isHubOpen = false;
  let agentSessionInitialized = false;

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
        preload: AGENT_VIEW_PRELOAD_PATH,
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
              preload: AGENT_VIEW_PRELOAD_PATH,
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
    });

    view.webContents.on('did-navigate-in-page', (_e, url) => {
      record.url = url || record.url;
      record.title = view.webContents.getTitle() || record.title;
    });

    const mainWindow = getMainWindow();
    if (mainWindow && !mainWindow.isDestroyed()) {
      mainWindow.contentView.addChildView(view);
      view.setBounds({ x: 0, y: 0, width: 0, height: 0 });
      view.setVisible(false);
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

    let targetIds;
    if (Array.isArray(platforms) && platforms.length > 0) {
      targetIds = platforms.filter((id) => PLATFORM_IDS.includes(id));
    } else {
      targetIds = Array.from(new Set([...openedIds, ...activated]));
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
      try {
        const rec = ensurePlatformView(id);
        await waitForViewReady(rec, 8500);
        if (rec.view.webContents.isDestroyed()) continue;

        const script = buildDomScannerScript(id, {
          includeBankAlerts: Boolean(includeBankAlerts && id === 'gmail'),
        });
        const result = await rec.view.webContents.executeJavaScript(script, true);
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

  async function focusThread({ platform, sender, subject, bounds } = {}) {
    const target = PLATFORM_IDS.includes(platform) ? platform : 'gmail';
    showMainWindow();
    openHub({ platform: target, bounds });
    const rec = views.get(target);
    if (rec && rec.view && !rec.view.webContents.isDestroyed()) {
      await waitForViewReady(rec, 6000);
      try {
        await rec.view.webContents.executeJavaScript(
          buildFocusThreadScript(target, sender, subject),
          true
        );
      } catch {
        // Non-fatal: tab is still focused for manual review
      }
    }
    return getStatus();
  }

  function showDesktopNotification({ title, body, platform, draftId } = {}) {
    try {
      if (!Notification.isSupported()) return { ok: false };
      const notif = new Notification({
        title: String(title || 'Cadence Agent Inbox').slice(0, 140),
        body: String(body || 'New reply draft ready for review.').slice(0, 240),
        icon: iconPath && fs.existsSync(iconPath) ? iconPath : undefined,
        silent: false,
      });
      notif.on('click', () => {
        showMainWindow();
        const mainWindow = getMainWindow();
        if (mainWindow && !mainWindow.isDestroyed()) {
          mainWindow.webContents.send('cadence:open-agent-inbox', {
            platform: platform || null,
            draftId: draftId || null,
          });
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
    const platforms = {};
    for (const id of PLATFORM_IDS) {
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
    scanPlatforms,
    focusThread,
    showDesktopNotification,
    getStatus,
    destroyAll,
  };
}

module.exports = {
  AGENT_PARTITION,
  AGENT_PLATFORMS,
  AGENT_VIEW_PRELOAD_PATH,
  clearGoogleAuthCookies,
  configureSessionForGoogleAuth,
  createAgentBrowserHub,
  getStandardChromeUserAgent,
};
