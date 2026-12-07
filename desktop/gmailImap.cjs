const tls = require('tls');

const IMAP_HOST = 'imap.gmail.com';
const IMAP_PORT = 993;
const MAX_EMAILS_PER_SYNC = 45;
const MAX_BODY_CHARS = 5000;
const COMMAND_TIMEOUT_MS = 30000;

const EXCLUDED_PLATFORM_SENDER_OR_SUBJECT_RE =
  /\b(payoneer|transferwise|wise\.com|elevate\s*pay|elevatepay|paypal|upwork|fiverr|stripe|deel|mercury\.com|revolut|skrill|airtm)\b/i;

const TRANSACTION_KEYWORD_RE =
  /\b(debited|credited|debit|credit|transaction|txn|trx|transfer|transferred|payment|paid|withdrawn|withdrawal|deposit|deposited|purchase|pos|atm|eft|npsb|rtgs|beftn|bdt|taka|tk\.?)\b/i;

function escapeImapQuoted(str) {
  return `"${String(str || '').replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"`;
}

function decodeQuotedPrintable(input) {
  const cleaned = String(input || '').replace(/=\r?\n/g, '');
  const bytes = [];
  for (let i = 0; i < cleaned.length; i += 1) {
    if (cleaned[i] === '=' && i + 2 < cleaned.length) {
      const hex = cleaned.slice(i + 1, i + 3);
      if (/^[0-9A-Fa-f]{2}$/.test(hex)) {
        bytes.push(parseInt(hex, 16));
        i += 2;
        continue;
      }
    }
    bytes.push(cleaned.charCodeAt(i) & 0xff);
  }
  return Buffer.from(bytes).toString('utf8');
}

function decodeRfc2047Word(str) {
  return String(str || '').replace(
    /=\?([^?]+)\?([BQbq])\?([^?]*)\?=/g,
    (_match, _charset, encoding, encodedText) => {
      try {
        if (encoding.toUpperCase() === 'B') {
          return Buffer.from(encodedText, 'base64').toString('utf8');
        }
        return decodeQuotedPrintable(encodedText.replace(/_/g, ' '));
      } catch {
        return encodedText;
      }
    }
  );
}

function stripHtmlToText(html) {
  return String(html || '')
    .replace(/<style[\s\S]*?<\/style>/gi, ' ')
    .replace(/<script[\s\S]*?<\/script>/gi, ' ')
    .replace(/<(br|\/p|\/div|\/tr|\/li|\/h[1-6])\b[^>]*>/gi, '\n')
    .replace(/<td\b[^>]*>/gi, ' ')
    .replace(/<[^>]+>/g, ' ')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/gi, "'")
    .replace(/&#(\d+);/g, (_m, code) => String.fromCharCode(Number(code) || 32))
    .replace(/[ \t]+/g, ' ')
    .replace(/\n[ \t]+/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

function parseHeaders(headerBlock) {
  const headers = {};
  const unfolded = String(headerBlock || '').replace(/\r?\n[ \t]+/g, ' ');
  for (const line of unfolded.split(/\r?\n/)) {
    const idx = line.indexOf(':');
    if (idx <= 0) continue;
    const key = line.slice(0, idx).trim().toLowerCase();
    const val = decodeRfc2047Word(line.slice(idx + 1).trim());
    if (!headers[key]) {
      headers[key] = val;
    } else {
      headers[key] += `, ${val}`;
    }
  }
  return headers;
}

function decodePartBody(rawBody, transferEncoding) {
  const enc = String(transferEncoding || '').trim().toLowerCase();
  if (enc === 'base64') {
    try {
      return Buffer.from(String(rawBody || '').replace(/\s+/g, ''), 'base64').toString('utf8');
    } catch {
      return String(rawBody || '');
    }
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintable(rawBody);
  }
  return String(rawBody || '');
}

function extractMimeText(rawMessage, depth = 0) {
  if (depth > 6) return { plain: '', html: '' };
  const text = String(rawMessage || '');
  const sepMatch = text.match(/\r?\n\r?\n/);
  if (!sepMatch) {
    return { plain: text.trim(), html: '' };
  }

  const headerSection = text.slice(0, sepMatch.index);
  const bodySection = text.slice(sepMatch.index + sepMatch[0].length);
  const headers = parseHeaders(headerSection);
  const contentType = String(headers['content-type'] || 'text/plain').toLowerCase();
  const transferEncoding = headers['content-transfer-encoding'] || '';

  if (contentType.startsWith('multipart/')) {
    const boundaryMatch = (headers['content-type'] || '').match(/boundary\s*=\s*"?([^";\r\n]+)"?/i);
    if (!boundaryMatch) {
      return { plain: bodySection.trim(), html: '' };
    }
    const boundary = boundaryMatch[1].trim();
    const parts = bodySection.split(new RegExp(`--${boundary.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(?:--)?\\r?\\n?`));
    const plainChunks = [];
    const htmlChunks = [];

    for (let i = 1; i < parts.length; i += 1) {
      const part = parts[i];
      if (!part || part.trim() === '--' || !part.trim()) continue;
      const extracted = extractMimeText(part, depth + 1);
      if (extracted.plain) plainChunks.push(extracted.plain);
      if (extracted.html) htmlChunks.push(extracted.html);
    }
    return {
      plain: plainChunks.join('\n').trim(),
      html: htmlChunks.join('\n').trim(),
    };
  }

  if (contentType.startsWith('text/plain')) {
    return { plain: decodePartBody(bodySection, transferEncoding).trim(), html: '' };
  }

  if (contentType.startsWith('text/html')) {
    return { plain: '', html: stripHtmlToText(decodePartBody(bodySection, transferEncoding)) };
  }

  return { plain: '', html: '' };
}

function parseRawRfc822Email(rawBuffer) {
  const raw = Buffer.isBuffer(rawBuffer) ? rawBuffer.toString('utf8') : String(rawBuffer || '');
  const sepMatch = raw.match(/\r?\n\r?\n/);
  const headerSection = sepMatch ? raw.slice(0, sepMatch.index) : raw;
  const headers = parseHeaders(headerSection);
  const extracted = extractMimeText(raw);
  const bodyText = (extracted.plain || extracted.html || '')
    .replace(/\r\n/g, '\n')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim()
    .slice(0, MAX_BODY_CHARS);

  return {
    from: headers.from || '',
    subject: headers.subject || '',
    date: headers.date || '',
    messageId: (headers['message-id'] || '').trim(),
    text: bodyText,
  };
}

function detectTargetBank(from, subject, body) {
  const fromLower = String(from || '').toLowerCase();
  const subjectAndFrom = `${from || ''} ${subject || ''}`;
  const combined = `${from || ''}\n${subject || ''}\n${body || ''}`;

  // Strict exclusion of Payoneer, Wise, Elevate Pay, and other non-bank platforms
  if (EXCLUDED_PLATFORM_SENDER_OR_SUBJECT_RE.test(subjectAndFrom)) {
    return null;
  }
  if (
    /\b(payoneer|wise\.com|transferwise|elevate\s*pay|elevatepay)\b/i.test(fromLower) ||
    /\bwise\b/i.test(fromLower)
  ) {
    return null;
  }

  // Prime Bank
  if (
    fromLower.includes('primebank.com.bd') ||
    /\bprime\s*bank\b/i.test(combined) ||
    /\bprimebank\b/i.test(combined)
  ) {
    return 'Prime Bank';
  }

  // Dutch-Bangla Bank (DBBL)
  if (
    fromLower.includes('dutchbanglabank.com') ||
    /\bdutch[\s-]*bangla\b/i.test(combined) ||
    /\bdbbl\b/i.test(combined) ||
    /\bnexus\s*pay\b/i.test(combined)
  ) {
    return 'DBBL';
  }

  // United Commercial Bank (UCB)
  if (
    fromLower.includes('ucb.com.bd') ||
    /\bunited\s+commercial\s+bank\b/i.test(combined) ||
    /\bucb\b/i.test(subjectAndFrom) ||
    /\bucb\s*(bank|plc|ltd|alert|card|account|a\/c|internet|mobile|transaction)\b/i.test(combined)
  ) {
    return 'UCB';
  }

  return null;
}

class SimpleImapClient {
  constructor() {
    this.socket = null;
    this.buf = Buffer.alloc(0);
    this.tagCounter = 0;
    this.pending = null;
    this.greetingResolve = null;
    this.greetingReject = null;
    this.greetingReady = false;
    this.currentLogicalLines = [];
    this.awaitingLiteral = null; // { prefixLine: string, remaining: number, chunks: Buffer[] }
    this.currentLineParts = null; // { line: string, literals: Buffer[] }
  }

  connect() {
    return new Promise((resolve, reject) => {
      let settled = false;
      const timer = setTimeout(() => {
        if (!settled) {
          settled = true;
          this.destroy();
          reject(new Error('Connection to imap.gmail.com timed out. Check your internet or firewall.'));
        }
      }, COMMAND_TIMEOUT_MS);

      this.greetingResolve = () => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          resolve();
        }
      };
      this.greetingReject = (err) => {
        if (!settled) {
          settled = true;
          clearTimeout(timer);
          reject(err);
        }
      };

      this.socket = tls.connect({
        host: IMAP_HOST,
        port: IMAP_PORT,
        servername: IMAP_HOST,
        rejectUnauthorized: true,
      });

      this.socket.on('data', (chunk) => {
        this.onData(chunk);
      });

      this.socket.on('error', (err) => {
        const error = new Error(err?.message || 'TLS connection to Gmail IMAP failed.');
        if (!this.greetingReady && this.greetingReject) {
          this.greetingReject(error);
        }
        if (this.pending) {
          const p = this.pending;
          this.pending = null;
          clearTimeout(p.timer);
          p.reject(error);
        }
      });

      this.socket.on('close', () => {
        if (!this.greetingReady && this.greetingReject) {
          this.greetingReject(new Error('Gmail IMAP connection closed unexpectedly.'));
        }
        if (this.pending) {
          const p = this.pending;
          this.pending = null;
          clearTimeout(p.timer);
          p.reject(new Error('Gmail IMAP connection closed before completing the command.'));
        }
      });
    });
  }

  onData(chunk) {
    this.buf = Buffer.concat([this.buf, Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk)]);
    this.drainBuffer();
  }

  drainBuffer() {
    while (this.buf.length > 0) {
      if (this.awaitingLiteral) {
        const needed = this.awaitingLiteral.remaining;
        if (this.buf.length < needed) {
          this.awaitingLiteral.chunks.push(this.buf);
          this.awaitingLiteral.remaining -= this.buf.length;
          this.buf = Buffer.alloc(0);
          return;
        }
        const slice = this.buf.subarray(0, needed);
        this.buf = this.buf.subarray(needed);
        this.awaitingLiteral.chunks.push(slice);
        const literalBuf = Buffer.concat(this.awaitingLiteral.chunks);
        this.currentLineParts.literals.push(literalBuf);
        this.awaitingLiteral = null;
        continue;
      }

      const crlfIdx = this.buf.indexOf('\r\n');
      if (crlfIdx === -1) {
        return;
      }

      const lineStr = this.buf.subarray(0, crlfIdx).toString('utf8');
      this.buf = this.buf.subarray(crlfIdx + 2);

      if (!this.currentLineParts) {
        this.currentLineParts = { line: lineStr, literals: [] };
      } else {
        this.currentLineParts.line += `\r\n${lineStr}`;
      }

      const litMatch = lineStr.match(/\{(\d+)\}$/);
      if (litMatch) {
        const litSize = parseInt(litMatch[1], 10);
        if (litSize > 0) {
          this.awaitingLiteral = { remaining: litSize, chunks: [] };
          continue;
        } else {
          this.currentLineParts.literals.push(Buffer.alloc(0));
          continue;
        }
      }

      const completed = this.currentLineParts;
      this.currentLineParts = null;
      this.handleLogicalLine(completed);
    }
  }

  handleLogicalLine(entry) {
    const line = entry.line;

    if (!this.greetingReady) {
      if (line.startsWith('* OK') || line.startsWith('* PREAUTH')) {
        this.greetingReady = true;
        if (this.greetingResolve) this.greetingResolve();
      } else if (line.startsWith('* BYE')) {
        if (this.greetingReject) this.greetingReject(new Error(`Gmail IMAP refused connection: ${line}`));
      }
      return;
    }

    if (!this.pending) {
      return;
    }

    const expectedPrefix = `${this.pending.tag} `;
    if (line.startsWith(expectedPrefix)) {
      const p = this.pending;
      this.pending = null;
      clearTimeout(p.timer);
      const rest = line.slice(expectedPrefix.length);
      const responses = this.currentLogicalLines;
      this.currentLogicalLines = [];

      if (rest.startsWith('OK')) {
        p.resolve({ status: 'OK', text: rest, responses });
      } else {
        p.reject(new Error(rest || 'IMAP command failed.'));
      }
      return;
    }

    this.currentLogicalLines.push(entry);
  }

  sendCommand(commandStr) {
    return new Promise((resolve, reject) => {
      if (!this.socket || this.socket.destroyed) {
        reject(new Error('Gmail IMAP socket is not connected.'));
        return;
      }
      if (this.pending) {
        reject(new Error('Another IMAP command is already in flight.'));
        return;
      }

      this.tagCounter += 1;
      const tag = `A${String(this.tagCounter).padStart(4, '0')}`;
      this.currentLogicalLines = [];

      const timer = setTimeout(() => {
        if (this.pending && this.pending.tag === tag) {
          this.pending = null;
          reject(new Error('Gmail IMAP command timed out.'));
        }
      }, COMMAND_TIMEOUT_MS);

      this.pending = { tag, resolve, reject, timer };
      this.socket.write(`${tag} ${commandStr}\r\n`);
    });
  }

  async logout() {
    try {
      if (this.socket && !this.socket.destroyed && !this.pending) {
        await this.sendCommand('LOGOUT');
      }
    } catch {
      // Ignore logout errors during teardown
    } finally {
      this.destroy();
    }
  }

  destroy() {
    if (this.socket) {
      try {
        this.socket.destroy();
      } catch {
        // Ignore
      }
      this.socket = null;
    }
  }
}

function parseSearchUids(responses) {
  const uids = [];
  for (const entry of responses || []) {
    const match = entry.line.match(/^\*\s+SEARCH(?:\s+(.*))?$/i);
    if (!match || !match[1]) continue;
    for (const token of match[1].trim().split(/\s+/)) {
      if (/^\d+$/.test(token)) {
        uids.push(token);
      }
    }
  }
  return uids;
}

async function syncGmailBankEmails(payload) {
  const email = String(payload?.email || '').trim();
  const appPassword = String(payload?.appPassword || '').replace(/\s+/g, '').trim();
  const processedSet = new Set(
    Array.isArray(payload?.processedIds)
      ? payload.processedIds.map((id) => String(id).trim()).filter(Boolean)
      : []
  );

  if (!email) {
    return { ok: false, error: 'Add your Gmail address in Targets & Backup Settings first.' };
  }
  if (!appPassword || appPassword.length < 12) {
    return {
      ok: false,
      error: 'Add your 16-character Gmail App Password in Targets & Backup Settings first.',
    };
  }

  const client = new SimpleImapClient();

  try {
    await client.connect();

    try {
      await client.sendCommand(`LOGIN ${escapeImapQuoted(email)} ${escapeImapQuoted(appPassword)}`);
    } catch (loginErr) {
      const msg = loginErr instanceof Error ? loginErr.message : String(loginErr);
      if (/AUTHENTICATIONFAILED|Invalid credentials|Application-specific password/i.test(msg)) {
        return {
          ok: false,
          error:
            'Gmail IMAP login failed. Verify your Gmail address and 16-character Google App Password (2-Step Verification must be ON).',
        };
      }
      return { ok: false, error: `Gmail IMAP login error: ${msg}` };
    }

    // Use EXAMINE (read-only) so inbox emails are never marked as read
    await client.sendCommand('EXAMINE "INBOX"');

    let matchedUids = [];
    const gmRawQuery =
      '("Prime Bank" OR "primebank" OR "UCB" OR "United Commercial Bank" OR "ucb.com.bd" OR "Dutch-Bangla" OR "DBBL" OR "dutchbanglabank") (debited OR credited OR debit OR credit OR transaction OR TXN OR transfer OR payment OR withdrawn OR deposit OR BDT OR Taka) -Payoneer -Wise -TransferWise -"Elevate Pay" -ElevatePay';

    try {
      const searchRes = await client.sendCommand(`UID SEARCH X-GM-RAW ${escapeImapQuoted(gmRawQuery)}`);
      matchedUids = parseSearchUids(searchRes.responses);
    } catch {
      // Fallback to standard IMAP UID SEARCH if X-GM-RAW is unavailable
      const fallbackTerms = ['Prime Bank', 'United Commercial Bank', 'UCB', 'Dutch-Bangla', 'DBBL'];
      const uidSet = new Set();
      for (const term of fallbackTerms) {
        try {
          const res = await client.sendCommand(`UID SEARCH TEXT ${escapeImapQuoted(term)}`);
          for (const uid of parseSearchUids(res.responses)) {
            uidSet.add(uid);
          }
        } catch {
          // Continue with remaining bank terms
        }
      }
      matchedUids = Array.from(uidSet);
    }

    // Deduplicate UIDs, newest first, skip already-processed UIDs
    const unseenUids = Array.from(new Set(matchedUids))
      .filter((uid) => !processedSet.has(`uid:${uid}`) && !processedSet.has(uid))
      .sort((a, b) => Number(b) - Number(a))
      .slice(0, MAX_EMAILS_PER_SYNC);

    const emails = [];
    const checkedIds = [];

    for (const uid of unseenUids) {
      checkedIds.push(`uid:${uid}`);
      try {
        const fetchRes = await client.sendCommand(`UID FETCH ${uid} (UID BODY.PEEK[])`);
        let rawBodyBuf = null;
        for (const resp of fetchRes.responses) {
          if (resp.literals && resp.literals.length > 0) {
            rawBodyBuf = resp.literals[0];
            break;
          }
        }
        if (!rawBodyBuf || rawBodyBuf.length === 0) continue;

        const parsed = parseRawRfc822Email(rawBodyBuf);
        const msgIdKey = parsed.messageId ? `msgid:${parsed.messageId}` : '';
        if (msgIdKey) {
          if (processedSet.has(msgIdKey)) {
            continue;
          }
          checkedIds.push(msgIdKey);
        }

        const bankHint = detectTargetBank(parsed.from, parsed.subject, parsed.text);
        if (!bankHint) {
          continue;
        }

        const searchable = `${parsed.subject}\n${parsed.text}`;
        if (!TRANSACTION_KEYWORD_RE.test(searchable)) {
          continue;
        }

        emails.push({
          uid,
          messageId: parsed.messageId || `uid:${uid}`,
          from: parsed.from,
          subject: parsed.subject,
          date: parsed.date,
          bankHint,
          text: parsed.text,
        });
      } catch {
        // Skip unreadable single message without aborting entire sync
      }
    }

    return {
      ok: true,
      emails,
      checkedIds,
      totalMatchedInboxCount: matchedUids.length,
    };
  } catch (err) {
    return {
      ok: false,
      error: err instanceof Error ? err.message : 'Unable to sync bank emails from Gmail IMAP.',
    };
  } finally {
    await client.logout();
  }
}

module.exports = {
  syncGmailBankEmails,
};
