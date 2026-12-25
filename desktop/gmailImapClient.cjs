const fs = require('fs');
const path = require('path');
const tls = require('tls');

const GMAIL_IMAP_HOST = 'imap.gmail.com';
const GMAIL_IMAP_PORT = 993;
const IMAP_SOCKET_TIMEOUT_MS = 15000;
const CREDENTIALS_FILENAME = 'gmail-imap-credentials.json';
const MAX_MESSAGE_FETCH_BYTES = 262144; // 256 KB fallback cap so large CAD/Revit attachments never stall reading
const MAX_SCAN_FETCH_BYTES = 24576; // 24 KB cap for fast unread scanning
const MAX_HTML_PART_BYTES = 1024 * 1024; // 1 MB cap for HTML email body part
const MAX_TEXT_PART_BYTES = 512 * 1024; // 512 KB cap for plain-text email body part
const MAX_DEFAULT_LITERAL_BYTES = 2 * 1024 * 1024; // 2 MB cap for normal IMAP reads
const MAX_ATTACHMENT_FETCH_BYTES = 36 * 1024 * 1024; // ~36 MB encoded cap (~25 MB decoded attachment)
const MAX_ATTACHMENT_DECODED_BYTES = 25 * 1024 * 1024; // 25 MB decoded save cap
const MAX_PREVIEW_DECODED_BYTES = 18 * 1024 * 1024; // 18 MB in-app preview cap
const ATTACHMENT_SOCKET_TIMEOUT_MS = 60000;
const SAFE_PART_ID_RE = /^\d+(?:\.\d+)*$/;

const PREVIEWABLE_IMAGE_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/jpg',
  'image/gif',
  'image/webp',
  'image/bmp',
]);

const WINDOWS_RESERVED_NAMES = new Set([
  'CON',
  'PRN',
  'AUX',
  'NUL',
  'COM1',
  'COM2',
  'COM3',
  'COM4',
  'COM5',
  'COM6',
  'COM7',
  'COM8',
  'COM9',
  'LPT1',
  'LPT2',
  'LPT3',
  'LPT4',
  'LPT5',
  'LPT6',
  'LPT7',
  'LPT8',
  'LPT9',
]);

const MIME_EXT_MAP = {
  'application/pdf': 'pdf',
  'image/png': 'png',
  'image/jpeg': 'jpg',
  'image/jpg': 'jpg',
  'image/gif': 'gif',
  'image/webp': 'webp',
  'image/bmp': 'bmp',
  'application/zip': 'zip',
  'application/x-zip-compressed': 'zip',
  'application/x-rar-compressed': 'rar',
  'application/x-7z-compressed': '7z',
  'application/msword': 'doc',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'docx',
  'application/vnd.ms-excel': 'xls',
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet': 'xlsx',
  'text/csv': 'csv',
  'text/plain': 'txt',
  'application/acad': 'dwg',
  'image/vnd.dwg': 'dwg',
  'image/vnd.dxf': 'dxf',
};

const EXT_MIME_MAP = {
  pdf: 'application/pdf',
  png: 'image/png',
  jpg: 'image/jpeg',
  jpeg: 'image/jpeg',
  gif: 'image/gif',
  webp: 'image/webp',
  bmp: 'image/bmp',
  dwg: 'image/vnd.dwg',
  dxf: 'image/vnd.dxf',
  zip: 'application/zip',
  rar: 'application/x-rar-compressed',
  '7z': 'application/x-7z-compressed',
  doc: 'application/msword',
  docx: 'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
  xls: 'application/vnd.ms-excel',
  xlsx: 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet',
  csv: 'text/csv',
  txt: 'text/plain',
};

function decodeRfc2231Value(raw) {
  const s = String(raw || '').trim();
  const match = s.match(/^([^']*)'[^']*'(.*)$/);
  const encoded = match ? match[2] : s;
  try {
    return decodeURIComponent(encoded.replace(/\+/g, '%2B'));
  } catch {
    return encoded;
  }
}

function getEffectiveContentType(rawType, filename) {
  const normalized = String(rawType || 'application/octet-stream')
    .split(';')[0]
    .trim()
    .toLowerCase();
  if (normalized && normalized !== 'application/octet-stream') {
    return normalized;
  }
  const extMatch = String(filename || '').toLowerCase().match(/\.([a-z0-9]{1,10})$/);
  if (extMatch && EXT_MIME_MAP[extMatch[1]]) {
    return EXT_MIME_MAP[extMatch[1]];
  }
  return normalized || 'application/octet-stream';
}

function isPreviewableMimeType(contentType, filename) {
  const effective = getEffectiveContentType(contentType, filename);
  return effective === 'application/pdf' || PREVIEWABLE_IMAGE_TYPES.has(effective);
}

function sanitizeAttachmentFilename(rawName, partId, contentType) {
  const decoded = decodeMimeWords(String(rawName || '')).trim();
  const base = path.basename(decoded.replace(/\\/g, '/'));
  let safe = base
    .replace(/[\u0000-\u001f\u007f<>:"/\\|?*]+/g, '_')
    .replace(/\s+/g, ' ')
    .replace(/^\.+/, '')
    .replace(/[. ]+$/, '')
    .trim();

  if (!safe || safe === '.' || safe === '..') {
    const ext = MIME_EXT_MAP[String(contentType || '').toLowerCase()] || 'bin';
    safe = `attachment-${String(partId || '1').replace(/[^0-9.]/g, '')}.${ext}`;
  }

  const ext = path.extname(safe);
  const stem = safe.slice(0, safe.length - ext.length);
  if (WINDOWS_RESERVED_NAMES.has(stem.toUpperCase())) {
    safe = `_${safe}`;
  }

  if (safe.length > 180) {
    const keptExt = ext.slice(0, 16);
    safe = `${stem.slice(0, 180 - keptExt.length)}${keptExt}`;
  }

  return safe;
}

function resolveUniqueFilePath(baseDir, safeName) {
  const resolvedBase = path.resolve(baseDir);
  const ext = path.extname(safeName);
  const stem = safeName.slice(0, safeName.length - ext.length) || 'attachment';

  for (let i = 0; i < 1000; i += 1) {
    const candidateName = i === 0 ? safeName : `${stem} (${i})${ext}`;
    const candidatePath = path.resolve(resolvedBase, candidateName);
    if (!candidatePath.startsWith(resolvedBase + path.sep)) {
      throw new Error('Refused unsafe download file path.');
    }
    if (!fs.existsSync(candidatePath)) {
      return candidatePath;
    }
  }
  const fallbackName = `${stem}-${Date.now()}${ext}`;
  const fallbackPath = path.resolve(resolvedBase, fallbackName);
  if (!fallbackPath.startsWith(resolvedBase + path.sep)) {
    throw new Error('Refused unsafe download file path.');
  }
  return fallbackPath;
}

function findBodyStructureStart(line) {
  const upper = String(line || '').toUpperCase();
  const bsIdx = upper.indexOf('BODYSTRUCTURE (');
  if (bsIdx !== -1) {
    return bsIdx + 'BODYSTRUCTURE '.length;
  }
  const bodyIdx = upper.indexOf('BODY (');
  if (bodyIdx !== -1) {
    return bodyIdx + 'BODY '.length;
  }
  return -1;
}

function parseImapSExpr(input, startIdx, literals) {
  const str = String(input || '');
  let idx = startIdx;
  let literalIdx = 0;

  function skipWs() {
    while (idx < str.length) {
      const ch = str[idx];
      if (ch === ' ' || ch === '\t' || ch === '\r' || ch === '\n') idx += 1;
      else break;
    }
  }

  function readValue() {
    skipWs();
    if (idx >= str.length) return undefined;
    const ch = str[idx];

    if (ch === '(') {
      idx += 1;
      const list = [];
      while (idx < str.length) {
        skipWs();
        if (idx >= str.length) break;
        if (str[idx] === ')') {
          idx += 1;
          break;
        }
        list.push(readValue());
      }
      return list;
    }

    if (ch === '"') {
      idx += 1;
      let out = '';
      while (idx < str.length) {
        const c = str[idx];
        if (c === '\\' && idx + 1 < str.length) {
          out += str[idx + 1];
          idx += 2;
          continue;
        }
        if (c === '"') {
          idx += 1;
          break;
        }
        out += c;
        idx += 1;
      }
      return out;
    }

    if (ch === '{') {
      const closeBrace = str.indexOf('}', idx);
      if (closeBrace !== -1) {
        idx = closeBrace + 1;
        const litBuf = Array.isArray(literals) ? literals[literalIdx] : null;
        literalIdx += 1;
        if (Buffer.isBuffer(litBuf)) {
          return litBuf.toString('utf8');
        }
        return '';
      }
    }

    let token = '';
    while (idx < str.length) {
      const c = str[idx];
      if (c === ' ' || c === '\t' || c === '\r' || c === '\n' || c === '(' || c === ')') {
        break;
      }
      token += c;
      idx += 1;
    }
    if (token.toUpperCase() === 'NIL') return null;
    if (/^\d+$/.test(token)) return parseInt(token, 10);
    return token;
  }

  return readValue();
}

function pairsToMap(rawParams) {
  const map = {};
  if (!Array.isArray(rawParams)) return map;
  for (let i = 0; i + 1 < rawParams.length; i += 2) {
    const k = String(rawParams[i] || '').toLowerCase().trim();
    const v = rawParams[i + 1];
    if (k && v !== null && v !== undefined) {
      map[k] = String(v);
    }
  }
  return map;
}

function extractFilenameFromMaps(dispParams, bodyParams) {
  const candidates = [
    dispParams['filename*'],
    dispParams.filename,
    bodyParams['name*'],
    bodyParams.name,
  ];
  for (const raw of candidates) {
    if (!raw) continue;
    const isExt = raw === dispParams['filename*'] || raw === bodyParams['name*'];
    const val = isExt ? decodeRfc2231Value(raw) : decodeMimeWords(raw);
    if (val && val.trim()) return val.trim();
  }
  // Support segmented RFC 2231 parameters like filename*0, filename*1
  for (const [source, prefix] of [
    [dispParams, 'filename*'],
    [bodyParams, 'name*'],
  ]) {
    const segKeys = Object.keys(source)
      .filter((k) => new RegExp(`^${prefix.replace('*', '\\*')}\\d+\\*?$`).test(k))
      .sort((a, b) => {
        const na = parseInt(a.replace(prefix, ''), 10);
        const nb = parseInt(b.replace(prefix, ''), 10);
        return na - nb;
      });
    if (segKeys.length > 0) {
      const joined = segKeys.map((k) => source[k]).join('');
      const decoded = joined.includes("'") ? decodeRfc2231Value(joined) : decodeMimeWords(joined);
      if (decoded && decoded.trim()) return decoded.trim();
    }
  }
  return '';
}

function isLikelyInlineSignatureAsset({ dispType, hasCid, contentType, approxSize, rawFilename }) {
  if (dispType === 'attachment') return false;
  if (!String(contentType || '').startsWith('image/')) return false;
  if (dispType !== 'inline' && !hasCid) return false;
  if (approxSize > 0 && approxSize < 8 * 1024) return true;
  if (
    approxSize > 0 &&
    approxSize < 45 * 1024 &&
    /^(?:image\d+|logo|icon|banner|sig|signature|outlook-[a-z0-9-]+|att\d+|facebook|twitter|linkedin|instagram|youtube)\.(?:png|jpe?g|gif|webp|bmp)$/i.test(
      String(rawFilename || '').trim()
    )
  ) {
    return true;
  }
  return false;
}

function walkBodyStructureNode(node, partPath, results, includeAllParts = false) {
  if (!Array.isArray(node) || node.length === 0) return;

  // Multipart node: starts with child arrays followed by subtype string
  if (Array.isArray(node[0])) {
    let childCount = 0;
    for (let i = 0; i < node.length; i += 1) {
      if (Array.isArray(node[i])) {
        childCount += 1;
        const childPartId = partPath ? `${partPath}.${childCount}` : String(childCount);
        walkBodyStructureNode(node[i], childPartId, results, includeAllParts);
      } else {
        break;
      }
    }
    return;
  }

  const partId = partPath || '1';
  const type = String(node[0] || '').toLowerCase();
  const subtype = String(node[1] || '').toLowerCase();
  const contentTypeRaw = type && subtype ? `${type}/${subtype}` : 'application/octet-stream';
  const bodyParams = pairsToMap(node[2]);
  const contentId = node[3] ? String(node[3]).trim() : '';
  const encoding = String(node[5] || '').toLowerCase().trim();
  const encodedSize = typeof node[6] === 'number' && Number.isFinite(node[6]) ? Math.max(0, node[6]) : 0;

  // Locate Content-Disposition extension field based on IMAP BODYSTRUCTURE layout
  let dispIdx = 8;
  if (type === 'text') {
    dispIdx = 9; // text/* includes lines count at index 7, md5 at 8
  } else if (type === 'message' && subtype === 'rfc822') {
    dispIdx = 11; // message/rfc822 includes envelope, body, lines
  } else {
    dispIdx = 8; // standard part: md5 at 7, disposition at 8
  }

  const rawDisp = node[dispIdx];
  let dispType = '';
  let dispParams = {};
  if (Array.isArray(rawDisp) && rawDisp.length >= 1) {
    dispType = String(rawDisp[0] || '').toLowerCase().trim();
    dispParams = pairsToMap(rawDisp[1]);
  }

  const rawFilename = extractFilenameFromMaps(dispParams, bodyParams);
  const effectiveType = getEffectiveContentType(contentTypeRaw, rawFilename);
  const approxSize =
    encoding === 'base64' ? Math.round(encodedSize * 0.75) : encodedSize;

  if (includeAllParts) {
    results.push({
      partId,
      filename: sanitizeAttachmentFilename(rawFilename, partId, effectiveType),
      contentType: effectiveType,
      size: approxSize,
      encoding: encoding || 'binary',
      charset: bodyParams.charset || 'utf-8',
      dispType,
      rawFilename,
    });
    return;
  }

  const isMainBodyText =
    dispType !== 'attachment' &&
    !rawFilename &&
    (effectiveType === 'text/plain' || effectiveType === 'text/html');
  if (isMainBodyText) return;

  const isSignaturePart =
    dispType !== 'attachment' &&
    effectiveType === 'application/pgp-signature';
  if (isSignaturePart) return;

  const isCandidateAttachment =
    dispType === 'attachment' ||
    (Boolean(rawFilename) &&
      !isLikelyInlineSignatureAsset({
        dispType,
        hasCid: Boolean(contentId),
        contentType: effectiveType,
        approxSize,
        rawFilename,
      }));

  if (!isCandidateAttachment) return;

  results.push({
    partId,
    filename: sanitizeAttachmentFilename(rawFilename, partId, effectiveType),
    contentType: effectiveType,
    size: approxSize,
    encoding: encoding || 'binary',
  });
}

function getLiteralRangeBeforeIndex(text, endIdx) {
  const prefix = String(text || '').slice(0, Math.max(0, endIdx));
  const matches = prefix.match(/\{\d+\}/g);
  return matches ? matches.length : 0;
}

function extractAttachmentsFromFetchResponse(resp, { includeAllParts = false } = {}) {
  const line = String((resp && resp.line) || '');
  const bsStart = findBodyStructureStart(line);
  if (bsStart === -1) return [];
  try {
    const startLiteralOffset = getLiteralRangeBeforeIndex(line, bsStart);
    const bsSlice = line.slice(bsStart);
    const bodyMarkerIdx = bsSlice.toUpperCase().search(/\bBODY(?:\.PEEK)?\[/);
    const scopedText = bodyMarkerIdx === -1 ? bsSlice : bsSlice.slice(0, bodyMarkerIdx);
    const litMatches = scopedText.match(/\{\d+\}/g);
    const bsLiterals = [];
    if (litMatches && Array.isArray(resp.literals)) {
      for (let i = 0; i < litMatches.length; i += 1) {
        const idx = startLiteralOffset + i;
        if (idx < resp.literals.length) bsLiterals.push(resp.literals[idx]);
      }
    }
    const tree = parseImapSExpr(scopedText, 0, bsLiterals);
    const results = [];
    walkBodyStructureNode(tree, '', results, includeAllParts);
    return results;
  } catch {
    return [];
  }
}

function extractBodyPartLiteralFromFetchResponse(resp, partTokenRegex) {
  const line = String((resp && resp.line) || '');
  const match = line.match(partTokenRegex);
  if (match && Array.isArray(resp.literals)) {
    const litIdx = getLiteralRangeBeforeIndex(line, match.index + match[0].length) - 1;
    if (litIdx >= 0 && litIdx < resp.literals.length && Buffer.isBuffer(resp.literals[litIdx])) {
      return resp.literals[litIdx];
    }
  }
  return extractFirstLiteralBuffer(resp);
}

function filterAttachmentParts(allParts) {
  if (!Array.isArray(allParts)) return [];
  return allParts.filter((part) => {
    const isMainBodyText =
      part.dispType !== 'attachment' &&
      !part.rawFilename &&
      (part.contentType === 'text/plain' || part.contentType === 'text/html');
    if (isMainBodyText) return false;
    if (part.dispType !== 'attachment' && part.contentType === 'application/pgp-signature') {
      return false;
    }
    if (part.dispType === 'attachment') return true;
    if (!part.rawFilename) return false;
    return !isLikelyInlineSignatureAsset({
      dispType: part.dispType,
      hasCid: false,
      contentType: part.contentType,
      approxSize: part.size,
      rawFilename: part.rawFilename,
    });
  });
}

function extractFirstLiteralBuffer(resp) {
  if (resp && Array.isArray(resp.literals) && resp.literals.length > 0) {
    return Buffer.concat(resp.literals);
  }
  return Buffer.alloc(0);
}

function decodeAttachmentBuffer(rawBuf, encoding) {
  const enc = String(encoding || '').toLowerCase().trim();
  if (enc === 'base64') {
    const cleaned = rawBuf.toString('latin1').replace(/[^A-Za-z0-9+/=]/g, '');
    return Buffer.from(cleaned, 'base64');
  }
  if (enc === 'quoted-printable') {
    return decodeQuotedPrintableToBuffer(rawBuf.toString('latin1'));
  }
  return rawBuf;
}

function normalizeEmail(raw) {
  return String(raw || '')
    .trim()
    .replace(/[\r\n\0]/g, '')
    .slice(0, 200);
}

function normalizeAppPassword(raw) {
  return String(raw || '')
    .replace(/[\r\n\0]/g, '')
    .replace(/\s+/g, '')
    .trim()
    .slice(0, 64);
}

function isValidEmailAddress(email) {
  return /^[^\s@"'<>]+@[^\s@"'<>]+\.[^\s@"'<>]+$/.test(email);
}

function escapeImapQuoted(value) {
  return String(value || '')
    .replace(/[\r\n\0]/g, '')
    .replace(/\\/g, '\\\\')
    .replace(/"/g, '\\"');
}

function decodeHtmlEntities(input) {
  if (!input) return '';
  return String(input)
    .replace(/&#x([0-9a-f]+);/gi, (_m, hex) => {
      const code = parseInt(hex, 16);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&#(\d+);/g, (_m, dec) => {
      const code = parseInt(dec, 10);
      return Number.isFinite(code) && code > 0 && code <= 0x10ffff
        ? String.fromCodePoint(code)
        : '';
    })
    .replace(/&(?:zwnj|zwj|lrm|rlm|shy|wordjoiner|hairsp|thinsp|ensp|emsp);/gi, '')
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;|&apos;/gi, "'");
}

function stripInvisibleEmailChars(input) {
  return String(input || '')
    .replace(/&(?:zwnj|zwj|lrm|rlm|shy|wordjoiner);/gi, '')
    .replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\u00AD\u034F\uFEFF]+/g, '');
}

function cleanEmailPreviewText(input) {
  return stripInvisibleEmailChars(String(input || ''))
    .replace(/<[^>]*$/g, ' ')
    .replace(/<\/?[a-z][^>]*>/gi, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 260);
}

function sanitizeEmailHtml(rawHtml) {
  if (!rawHtml) return '';
  let html = String(rawHtml).slice(0, MAX_HTML_PART_BYTES);
  // Drop dangerous or active elements completely
  html = html.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '');
  html = html.replace(/<script\b[^>]*>[\s\S]*$/gi, '');
  html = html.replace(/<iframe\b[^>]*>[\s\S]*?<\/iframe>/gi, '');
  html = html.replace(/<iframe\b[^>]*\/?>/gi, '');
  html = html.replace(/<object\b[^>]*>[\s\S]*?<\/object>/gi, '');
  html = html.replace(/<embed\b[^>]*\/?>/gi, '');
  html = html.replace(/<applet\b[^>]*>[\s\S]*?<\/applet>/gi, '');
  html = html.replace(/<form\b[^>]*>[\s\S]*?<\/form>/gi, '');
  html = html.replace(/<(?:base|link|meta|input|button|select|textarea)\b[^>]*>/gi, '');
  // Strip inline JS event handlers (onclick, onerror, onload, etc.)
  html = html.replace(/\s+on[a-z0-9_-]+\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  // Block javascript:/vbscript:/unsafe data: URLs in href, src, background, action
  html = html.replace(
    /\b(href|src|background|action|formaction)\s*=\s*(?:"\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^"]*"|'\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^']*'|\s*(?:javascript|vbscript|data\s*:\s*text\/html)[^\s>]+)/gi,
    '$1=""'
  );
  // Drop srcdoc attributes inside untrusted emails
  html = html.replace(/\s+srcdoc\s*=\s*(?:"[^"]*"|'[^']*'|[^\s>]+)/gi, '');
  return html.trim();
}

function htmlToPlainText(html) {
  if (!html) return '';
  let text = String(html).slice(0, 180000);
  text = text.replace(/<head\b[^>]*>[\s\S]*?<\/head>/gi, ' ');
  text = text.replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ');
  text = text.replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ');
  // Handle truncated unclosed head/style/script blocks at scan cutoff
  text = text.replace(/<(?:head|style|script)\b[^>]*>[\s\S]*$/gi, ' ');
  text = text.replace(/<!--[\s\S]*?-->/g, ' ');
  text = text.replace(/<!--[\s\S]*$/g, ' ');
  text = text.replace(/<br\s*\/?>/gi, '\n');
  text = text.replace(/<\/(?:p|div|li|tr|h[1-6]|blockquote|section|article)>/gi, '\n');
  text = text.replace(/<li[^>]*>/gi, '• ');
  text = text.replace(/<[^>]+>/g, ' ');
  // Remove trailing truncated HTML tag like `<td style="font` or `<p`
  text = text.replace(/<[^>]*$/g, ' ');
  text = decodeHtmlEntities(text);
  text = stripInvisibleEmailChars(text);
  text = text
    .replace(/\r\n/g, '\n')
    .replace(/\r/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .replace(/[ \t]+\n/g, '\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  return text;
}

function detectMarketplaceDomain(sender, senderEmail) {
  const blob = `${sender || ''} ${senderEmail || ''}`.toLowerCase();
  if (blob.includes('upwork.com')) return 'upwork';
  if (blob.includes('fiverr.com')) return 'fiverr';
  return null;
}

function isHostForMarketplace(hostname, platform) {
  const host = String(hostname || '').toLowerCase();
  if (platform === 'upwork') {
    return host === 'upwork.com' || host.endsWith('.upwork.com');
  }
  if (platform === 'fiverr') {
    return host === 'fiverr.com' || host.endsWith('.fiverr.com');
  }
  return false;
}

function scoreMarketplaceLink(urlStr, platform) {
  let parsed;
  try {
    parsed = new URL(urlStr);
  } catch {
    return -1;
  }
  if (parsed.protocol !== 'https:') return -1;
  if (!isHostForMarketplace(parsed.hostname, platform)) return -1;

  const full = `${parsed.hostname}${parsed.pathname}${parsed.search}`.toLowerCase();
  if (
    /unsubscribe|email[-_]?pref|notification[-_]?setting|privacy|terms|legal|help\.|support\.|community\.|blog\.|careers|logo|icon|pixel|track\/open|\.(png|jpg|jpeg|gif|svg|webp|ico|css|js)(\?|$)/i.test(
      full
    )
  ) {
    return -1;
  }

  let score = 10;
  if (platform === 'upwork') {
    if (/\/messages\/rooms\/|\/ab\/messages\/|\/nx\/messages\//i.test(full)) score += 100;
    else if (/\/offers\/|\/contracts\/|\/nx\/wm\/workroom\/|\/proposals\//i.test(full)) score += 80;
    else if (/\/jobs\/|\/nx\/find-work\//i.test(full)) score += 50;
    else if (parsed.pathname && parsed.pathname !== '/' && parsed.pathname.length > 3) score += 25;
  } else if (platform === 'fiverr') {
    if (/\/inbox\/|\/conversations\//i.test(full)) score += 100;
    else if (/\/manage_orders\/|\/orders\//i.test(full)) score += 85;
    else if (/\/users\/[^/]+/i.test(full)) score += 45;
    else if (parsed.pathname && parsed.pathname !== '/' && parsed.pathname.length > 3) score += 25;
  }
  return score;
}

function extractMarketplaceThreadUrl(html, plainText, sender, senderEmail) {
  const platform = detectMarketplaceDomain(sender, senderEmail);
  if (!platform) return '';

  const candidates = new Set();
  if (html) {
    const hrefRe = /href\s*=\s*(?:"([^"]+)"|'([^']+)'|([^\s>]+))/gi;
    let m;
    while ((m = hrefRe.exec(html)) !== null) {
      const raw = decodeHtmlEntities(m[1] || m[2] || m[3] || '').trim();
      if (raw && /^https:\/\//i.test(raw)) {
        candidates.add(raw);
      }
    }
  }
  if (plainText) {
    const urlRe = /https:\/\/[^\s<>"')]+/gi;
    let m;
    while ((m = urlRe.exec(plainText)) !== null) {
      const raw = m[0].replace(/[.,;:!?)]+$/, '');
      candidates.add(raw);
    }
  }

  let bestUrl = '';
  let bestScore = -1;
  for (const candidate of candidates) {
    const score = scoreMarketplaceLink(candidate, platform);
    if (score > bestScore) {
      bestScore = score;
      bestUrl = candidate;
    }
  }
  return bestUrl;
}

function decodeQuotedPrintableToBuffer(str) {
  const cleaned = String(str || '').replace(/=\r?\n/g, '');
  const len = cleaned.length;
  const out = Buffer.allocUnsafe(len);
  let outPos = 0;
  for (let i = 0; i < len; i += 1) {
    const code = cleaned.charCodeAt(i);
    if (code === 61 /* '=' */ && i + 2 < len) {
      const hi = cleaned.charCodeAt(i + 1);
      const lo = cleaned.charCodeAt(i + 2);
      const hiVal =
        hi >= 48 && hi <= 57 ? hi - 48 : hi >= 65 && hi <= 70 ? hi - 55 : hi >= 97 && hi <= 102 ? hi - 87 : -1;
      const loVal =
        lo >= 48 && lo <= 57 ? lo - 48 : lo >= 65 && lo <= 70 ? lo - 55 : lo >= 97 && lo <= 102 ? lo - 87 : -1;
      if (hiVal >= 0 && loVal >= 0) {
        out[outPos++] = (hiVal << 4) | loVal;
        i += 2;
        continue;
      }
    }
    out[outPos++] = code & 0xff;
  }
  return out.subarray(0, outPos);
}

function decodeBufferWithCharset(buf, charset) {
  const cs = String(charset || 'utf-8').toLowerCase().trim();
  if (cs === 'latin1' || cs === 'iso-8859-1' || cs === 'windows-1252') {
    return buf.toString('latin1');
  }
  return buf.toString('utf8');
}

function decodeMimeWords(input) {
  if (!input) return '';
  // Unfold adjacent encoded words separated only by whitespace per RFC 2047
  const unfolded = String(input)
    .replace(/\r?\n[ \t]+/g, ' ')
    .replace(/\?=\s+=\?/g, '?==?');

  return unfolded.replace(/=\?([^?]+)\?([bqBQ])\?([^?]*)\?=/g, (_match, charset, enc, text) => {
    try {
      const mode = String(enc).toUpperCase();
      if (mode === 'B') {
        const buf = Buffer.from(String(text).replace(/\s+/g, ''), 'base64');
        return decodeBufferWithCharset(buf, charset);
      }
      if (mode === 'Q') {
        const qp = String(text).replace(/_/g, ' ');
        const buf = decodeQuotedPrintableToBuffer(qp);
        return decodeBufferWithCharset(buf, charset);
      }
    } catch {
      // Keep original text on malformed header
    }
    return text;
  });
}

function parseHeadersBlock(headerText) {
  const headers = {};
  const lines = String(headerText || '').split(/\r?\n/);
  let currentKey = '';
  for (const line of lines) {
    if (/^[ \t]/.test(line) && currentKey) {
      headers[currentKey] += ' ' + line.trim();
      continue;
    }
    const colonIdx = line.indexOf(':');
    if (colonIdx <= 0) continue;
    const key = line.slice(0, colonIdx).trim().toLowerCase();
    const val = line.slice(colonIdx + 1).trim();
    if (!key) continue;
    currentKey = key;
    if (headers[key]) {
      headers[key] += ', ' + val;
    } else {
      headers[key] = val;
    }
  }
  return headers;
}

function parseFromAddress(rawFrom) {
  const decoded = decodeMimeWords(rawFrom || '').trim();
  if (!decoded) {
    return { name: 'Unknown Sender', email: '' };
  }

  const angleMatch = decoded.match(/^(.*?)\s*<([^<>\s]+@[^<>\s]+)>/);
  if (angleMatch) {
    const rawName = angleMatch[1].trim().replace(/^["']+|["']+$/g, '').trim();
    const email = angleMatch[2].trim().toLowerCase();
    return {
      name: rawName || email.split('@')[0] || email,
      email,
    };
  }

  const emailOnly = decoded.match(/([a-zA-Z0-9._%+-]+@[a-zA-Z0-9.-]+\.[a-zA-Z]{2,})/);
  if (emailOnly) {
    const email = emailOnly[1].toLowerCase();
    const cleanedName = decoded.replace(emailOnly[0], '').replace(/[()"'<>]/g, '').trim();
    return {
      name: cleanedName || email.split('@')[0] || email,
      email,
    };
  }

  return {
    name: decoded.replace(/^["']+|["']+$/g, '').trim() || 'Unknown Sender',
    email: '',
  };
}

function extractCharset(contentType) {
  const m = String(contentType || '').match(/charset\s*=\s*"?([^";\s]+)"?/i);
  return m ? m[1].trim() : 'utf-8';
}

function extractBoundary(contentType) {
  const m = String(contentType || '').match(/boundary\s*=\s*(?:"([^"]+)"|([^;\s]+))/i);
  return m ? (m[1] || m[2] || '').trim() : '';
}

function decodeMimePartBody(bodyText, transferEncoding, charset) {
  const enc = String(transferEncoding || '').toLowerCase().trim();
  if (enc === 'base64') {
    try {
      const cleaned = String(bodyText || '').replace(/[^A-Za-z0-9+/=]/g, '');
      const buf = Buffer.from(cleaned, 'base64');
      return decodeBufferWithCharset(buf, charset);
    } catch {
      return String(bodyText || '');
    }
  }
  if (enc === 'quoted-printable') {
    try {
      const buf = decodeQuotedPrintableToBuffer(bodyText);
      return decodeBufferWithCharset(buf, charset);
    } catch {
      return String(bodyText || '');
    }
  }
  return String(bodyText || '');
}

function collectTextFromMimeEntity(rawEntity, depth = 0) {
  if (!rawEntity || depth > 5) {
    return { plain: '', html: '' };
  }

  const sepMatch = rawEntity.match(/\r?\n\r?\n/);
  const headerPart = sepMatch ? rawEntity.slice(0, sepMatch.index) : '';
  const bodyPart = sepMatch ? rawEntity.slice(sepMatch.index + sepMatch[0].length) : rawEntity;
  const headers = parseHeadersBlock(headerPart);

  const contentType = String(headers['content-type'] || 'text/plain; charset=utf-8');
  const contentTypeLower = contentType.toLowerCase();
  const disposition = String(headers['content-disposition'] || '').toLowerCase();

  if (disposition.includes('attachment')) {
    return { plain: '', html: '' };
  }

  if (contentTypeLower.startsWith('multipart/')) {
    const boundary = extractBoundary(contentType);
    if (!boundary) {
      return { plain: '', html: '' };
    }
    const delimiter = `--${boundary}`;
    const chunks = bodyPart.split(delimiter);
    let plain = '';
    let html = '';

    for (let i = 1; i < chunks.length; i += 1) {
      let chunk = chunks[i];
      if (!chunk || chunk.startsWith('--')) continue;
      chunk = chunk.replace(/^\r?\n/, '').replace(/\r?\n$/, '');
      if (!chunk.trim()) continue;
      const sub = collectTextFromMimeEntity(chunk, depth + 1);
      if (sub.plain && !plain) plain = sub.plain;
      if (sub.html && !html) html = sub.html;
      if (plain && html) break;
    }
    return { plain, html };
  }

  const charset = extractCharset(contentType);
  const transferEncoding = headers['content-transfer-encoding'] || '';
  const decoded = decodeMimePartBody(bodyPart, transferEncoding, charset);

  if (contentTypeLower.includes('text/html')) {
    return { plain: '', html: decoded };
  }
  if (contentTypeLower.includes('text/plain') || !headers['content-type']) {
    return { plain: decoded, html: '' };
  }

  return { plain: '', html: '' };
}

function parseRawMimeMessage(rawMessage) {
  const sepMatch = String(rawMessage || '').match(/\r?\n\r?\n/);
  const headerPart = sepMatch ? rawMessage.slice(0, sepMatch.index) : rawMessage;
  const headers = parseHeadersBlock(headerPart);

  const from = parseFromAddress(headers.from || '');
  const to = decodeMimeWords(headers.to || '').trim();
  const subject = decodeMimeWords(headers.subject || '').trim() || '(No subject)';
  const dateHeader = (headers.date || '').trim();
  const messageId = (headers['message-id'] || '').trim();

  const extracted = collectTextFromMimeEntity(rawMessage, 0);
  let bodyText = '';
  if (extracted.plain && extracted.plain.trim()) {
    bodyText = stripInvisibleEmailChars(extracted.plain)
      .replace(/\r\n/g, '\n')
      .replace(/\r/g, '\n')
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  } else if (extracted.html && extracted.html.trim()) {
    bodyText = htmlToPlainText(extracted.html);
  }

  // Fallback if body was truncated before a closing MIME boundary
  if (!bodyText && sepMatch) {
    const rawBody = rawMessage.slice(sepMatch.index + sepMatch[0].length).trim();
    if (rawBody) {
      const stripped = rawBody
        .replace(/--[^\r\n]+/g, '\n')
        .replace(/^Content-[^\r\n]+$/gim, '')
        .trim();
      bodyText = /<[a-z][\s\S]*>/i.test(stripped) ? htmlToPlainText(stripped) : stripInvisibleEmailChars(stripped);
    }
  }

  bodyText = stripInvisibleEmailChars(bodyText).slice(0, 12000);
  // Prefer cleaner HTML-derived preview if plain text starts with raw HTML remnants
  const previewSource =
    bodyText && !/<[a-z][^>]*>?/i.test(bodyText.slice(0, 260))
      ? bodyText
      : extracted.html
        ? htmlToPlainText(extracted.html)
        : bodyText;
  const preview = cleanEmailPreviewText(previewSource);
  const bodyHtml = extracted.html ? sanitizeEmailHtml(extracted.html) : '';

  let dateIso = '';
  if (dateHeader) {
    const parsedDate = new Date(dateHeader);
    if (!Number.isNaN(parsedDate.getTime())) {
      dateIso = parsedDate.toISOString();
    }
  }

  const marketplaceUrl = extractMarketplaceThreadUrl(
    extracted.html || '',
    extracted.plain || bodyText,
    from.name,
    from.email
  );

  return {
    sender: from.name,
    senderEmail: from.email,
    to,
    subject,
    date: dateIso || dateHeader,
    messageId,
    preview,
    bodyText,
    ...(bodyHtml ? { bodyHtml } : {}),
    ...(marketplaceUrl ? { marketplaceUrl } : {}),
  };
}

/**
 * Minimal, literal-safe RFC 3501 IMAP over TLS client for imap.gmail.com:993.
 * Handles byte-exact IMAP literals `{N}\r\n<N bytes>` so binary/UTF-8 messages never corrupt framing.
 */
class GmailImapSession {
  constructor(options = {}) {
    this.socket = null;
    this.buffer = Buffer.alloc(0);
    this.pendingChunks = [];
    this.pendingBytes = 0;
    this.tagSeq = 0;
    this.activeCommand = null;
    this.greetingResolve = null;
    this.greetingReject = null;
    this.currentLineParts = [];
    this.currentLiterals = [];
    this.expectedLiteralBytes = 0;
    this.closed = false;
    this.maxLiteralBytes =
      typeof options.maxLiteralBytes === 'number' && options.maxLiteralBytes > 0
        ? options.maxLiteralBytes
        : MAX_DEFAULT_LITERAL_BYTES;
    this.timeoutMs =
      typeof options.timeoutMs === 'number' && options.timeoutMs > 0
        ? options.timeoutMs
        : IMAP_SOCKET_TIMEOUT_MS;
  }

  connect() {
    return new Promise((resolve, reject) => {
      this.greetingResolve = resolve;
      this.greetingReject = reject;

      const socket = tls.connect({
        host: GMAIL_IMAP_HOST,
        port: GMAIL_IMAP_PORT,
        servername: GMAIL_IMAP_HOST,
        rejectUnauthorized: true,
        minVersion: 'TLSv1.2',
      });

      this.socket = socket;
      socket.setTimeout(this.timeoutMs);

      socket.on('data', (chunk) => {
        this._onData(chunk);
      });

      socket.on('timeout', () => {
        this._failAll(new Error('Gmail IMAP connection timed out. Check your internet connection.'));
        socket.destroy();
      });

      socket.on('error', (err) => {
        this._failAll(
          new Error(err && err.message ? `Gmail IMAP error: ${err.message}` : 'Gmail IMAP connection failed.')
        );
      });

      socket.on('close', () => {
        this.closed = true;
        this._failAll(new Error('Gmail IMAP connection closed unexpectedly.'));
      });
    });
  }

  _failAll(err) {
    if (this.greetingReject) {
      const rej = this.greetingReject;
      this.greetingResolve = null;
      this.greetingReject = null;
      rej(err);
    }
    if (this.activeCommand) {
      const cmd = this.activeCommand;
      this.activeCommand = null;
      cmd.reject(err);
    }
  }

  _onData(chunk) {
    if (!chunk || chunk.length === 0) return;
    this.pendingChunks.push(chunk);
    this.pendingBytes += chunk.length;
    this._processBuffer();
  }

  _compactBuffer() {
    if (this.pendingChunks.length === 0) return;
    if (this.buffer.length === 0 && this.pendingChunks.length === 1) {
      this.buffer = this.pendingChunks[0];
    } else if (this.buffer.length === 0) {
      this.buffer = Buffer.concat(this.pendingChunks, this.pendingBytes);
    } else {
      this.buffer = Buffer.concat([this.buffer, ...this.pendingChunks], this.buffer.length + this.pendingBytes);
    }
    this.pendingChunks = [];
    this.pendingBytes = 0;
  }

  _processBuffer() {
    while (this.buffer.length > 0 || this.pendingBytes > 0) {
      if (this.expectedLiteralBytes > 0) {
        const totalAvailable = this.buffer.length + this.pendingBytes;
        if (totalAvailable < this.expectedLiteralBytes) {
          return;
        }
        if (this.buffer.length < this.expectedLiteralBytes) {
          this._compactBuffer();
        }
        const literalBuf = this.buffer.subarray(0, this.expectedLiteralBytes);
        this.buffer = this.buffer.subarray(this.expectedLiteralBytes);
        this.expectedLiteralBytes = 0;
        this.currentLiterals.push(literalBuf);
        continue;
      }

      if (this.pendingBytes > 0) {
        this._compactBuffer();
      }

      const crlfIdx = this.buffer.indexOf('\r\n');
      if (crlfIdx === -1) {
        return;
      }

      const lineStr = this.buffer.subarray(0, crlfIdx).toString('utf8');
      this.buffer = this.buffer.subarray(crlfIdx + 2);
      this.currentLineParts.push(lineStr);

      const literalMatch = lineStr.match(/\{(\d+)\}$/);
      if (literalMatch) {
        const size = parseInt(literalMatch[1], 10);
        if (!Number.isFinite(size) || size < 0 || size > this.maxLiteralBytes) {
          this._failAll(new Error('Gmail IMAP response exceeded safe size limit.'));
          if (this.socket) this.socket.destroy();
          return;
        }
        this.expectedLiteralBytes = size;
        if (this.expectedLiteralBytes > 0) {
          continue;
        }
      }

      const fullHeaderLine = this.currentLineParts.join('\r\n');
      const literals = this.currentLiterals;
      this.currentLineParts = [];
      this.currentLiterals = [];

      this._handleLogicalResponse({ line: fullHeaderLine, literals });
    }
  }

  _handleLogicalResponse(resp) {
    const firstLine = resp.line.split('\r\n')[0] || '';

    if (this.greetingResolve) {
      if (firstLine.startsWith('* OK')) {
        const res = this.greetingResolve;
        this.greetingResolve = null;
        this.greetingReject = null;
        res(firstLine);
        return;
      }
      if (firstLine.startsWith('* BYE') || firstLine.startsWith('* NO')) {
        const rej = this.greetingReject;
        this.greetingResolve = null;
        this.greetingReject = null;
        rej(new Error(`Gmail IMAP refused connection: ${firstLine}`));
        return;
      }
      return;
    }

    if (!this.activeCommand) return;

    const { tag } = this.activeCommand;
    if (firstLine.startsWith(`${tag} `)) {
      const rest = firstLine.slice(tag.length + 1);
      const cmd = this.activeCommand;
      this.activeCommand = null;

      if (rest.startsWith('OK')) {
        cmd.resolve({ status: 'OK', text: rest, responses: cmd.responses });
      } else {
        cmd.reject(new Error(rest || 'Gmail IMAP command failed.'));
      }
      return;
    }

    this.activeCommand.responses.push(resp);
  }

  sendCommand(commandStr) {
    if (!this.socket || this.closed) {
      return Promise.reject(new Error('Gmail IMAP socket is not connected.'));
    }
    this.tagSeq += 1;
    const tag = `A${String(this.tagSeq).padStart(4, '0')}`;

    return new Promise((resolve, reject) => {
      this.activeCommand = {
        tag,
        resolve,
        reject,
        responses: [],
      };
      this.socket.write(`${tag} ${commandStr}\r\n`, 'utf8');
    });
  }

  async login(email, appPassword) {
    const safeEmail = escapeImapQuoted(email);
    const safePass = escapeImapQuoted(appPassword);
    try {
      await this.sendCommand(`LOGIN "${safeEmail}" "${safePass}"`);
    } catch (err) {
      const msg = err && err.message ? String(err.message) : '';
      if (/AUTHENTICATIONFAILED|Invalid credentials|Application-specific password|WebLoginRequired/i.test(msg)) {
        throw new Error(
          'Gmail rejected the email or App Password. Make sure 2-Step Verification is enabled and you entered a 16-character Google App Password (not your normal password).'
        );
      }
      throw new Error(msg || 'Gmail IMAP login failed.');
    }
  }

  async close() {
    if (!this.socket || this.closed) return;
    try {
      await Promise.race([
        this.sendCommand('LOGOUT'),
        new Promise((r) => setTimeout(r, 800)),
      ]);
    } catch {
      // Ignore logout errors
    } finally {
      try {
        this.socket.end();
        this.socket.destroy();
      } catch {
        // Ignore close errors
      }
      this.closed = true;
    }
  }
}

function parseFetchResponseMeta(resp) {
  const firstLine = resp.line.split('\r\n')[0] || '';
  const uidMatch = firstLine.match(/\bUID\s+(\d+)/i);
  const uid = uidMatch ? parseInt(uidMatch[1], 10) : 0;

  const flagsMatch = firstLine.match(/\bFLAGS\s+\(([^)]*)\)/i);
  const flagsStr = flagsMatch ? flagsMatch[1] : '';
  const isUnread = !/\\Seen\b/i.test(flagsStr);

  const internalDateMatch = firstLine.match(/\bINTERNALDATE\s+"([^"]+)"/i);
  const internalDate = internalDateMatch ? internalDateMatch[1] : '';

  const rawBuf = extractBodyPartLiteralFromFetchResponse(
    resp,
    /\bBODY(?:\.PEEK)?\[[^\]]*\](?:<\d+>)?\s*\{\d+\}/i
  );
  const rawText = Buffer.isBuffer(rawBuf) ? rawBuf.toString('utf8') : '';
  const attachments = extractAttachmentsFromFetchResponse(resp);

  return {
    uid,
    isUnread,
    internalDate,
    rawText,
    attachments,
  };
}

function createGmailImapClient({ app, safeStorage }) {
  function getCredentialsPath() {
    return path.join(app.getPath('userData'), CREDENTIALS_FILENAME);
  }

  let cachedCreds = undefined; // undefined = not loaded yet; null = not configured
  let cachedCredsMtimeMs = 0;
  const inFlightListPromises = new Map();

  function invalidateCredsCache() {
    cachedCreds = undefined;
    cachedCredsMtimeMs = 0;
  }

  function readStoredCredentials() {
    const filePath = getCredentialsPath();
    let stat;
    try {
      stat = fs.statSync(filePath);
    } catch {
      cachedCreds = null;
      cachedCredsMtimeMs = 0;
      return null;
    }
    if (cachedCreds !== undefined && cachedCredsMtimeMs === stat.mtimeMs) {
      return cachedCreds;
    }
    try {
      const parsed = JSON.parse(fs.readFileSync(filePath, 'utf8'));
      const email = normalizeEmail(parsed.email);
      if (!email || !isValidEmailAddress(email)) {
        cachedCreds = null;
        cachedCredsMtimeMs = stat.mtimeMs;
        return null;
      }

      if (!parsed.encryptedPassword || !safeStorage || !safeStorage.isEncryptionAvailable()) {
        cachedCreds = null;
        cachedCredsMtimeMs = stat.mtimeMs;
        return null;
      }
      const cipherBuf = Buffer.from(String(parsed.encryptedPassword), 'base64');
      const appPassword = normalizeAppPassword(safeStorage.decryptString(cipherBuf));
      if (!appPassword) {
        cachedCreds = null;
        cachedCredsMtimeMs = stat.mtimeMs;
        return null;
      }
      cachedCreds = { email, appPassword, encrypted: true };
      cachedCredsMtimeMs = stat.mtimeMs;
      return cachedCreds;
    } catch {
      cachedCreds = null;
      cachedCredsMtimeMs = stat.mtimeMs;
      return null;
    }
  }

  function getConfig() {
    const creds = readStoredCredentials();
    return {
      configured: Boolean(creds),
      email: creds ? creds.email : '',
      encrypted: creds ? creds.encrypted : Boolean(safeStorage && safeStorage.isEncryptionAvailable()),
    };
  }

  async function withAuthenticatedSession(creds, fn, options = {}) {
    const imap = new GmailImapSession(options);
    try {
      await imap.connect();
      await imap.login(creds.email, creds.appPassword);
      return await fn(imap);
    } finally {
      await imap.close();
    }
  }

  async function saveConfig({ email, appPassword } = {}) {
    const cleanEmail = normalizeEmail(email);
    const cleanPass = normalizeAppPassword(appPassword);

    if (!cleanEmail || !isValidEmailAddress(cleanEmail)) {
      return { ok: false, error: 'Enter a valid Gmail address (e.g. yourname@gmail.com).' };
    }
    if (!cleanPass || cleanPass.length < 12) {
      return {
        ok: false,
        error: 'Enter your 16-character Google App Password (spaces are optional).',
      };
    }

    // Verify real TLS IMAP authentication against imap.gmail.com before saving
    try {
      await withAuthenticatedSession({ email: cleanEmail, appPassword: cleanPass }, async (imap) => {
        await imap.sendCommand('EXAMINE INBOX');
      });
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : 'Could not sign into Gmail IMAP.',
      };
    }

    const useSafeStorage = Boolean(safeStorage && safeStorage.isEncryptionAvailable());
    if (!useSafeStorage) {
      return {
        ok: false,
        error:
          'OS credential encryption is unavailable on this system, so Cadence refused to store your Gmail App Password unencrypted.',
      };
    }

    const filePath = getCredentialsPath();
    const payload = {
      email: cleanEmail,
      encryptedPassword: safeStorage.encryptString(cleanPass).toString('base64'),
      updatedAt: new Date().toISOString(),
    };

    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, JSON.stringify(payload, null, 2), { encoding: 'utf8', mode: 0o600 });
    invalidateCredsCache();

    return {
      ok: true,
      configured: true,
      email: cleanEmail,
      encrypted: true,
    };
  }

  function clearConfig() {
    try {
      const filePath = getCredentialsPath();
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore unlink errors
    }
    invalidateCredsCache();
    return { ok: true, configured: false, email: '' };
  }

  async function listMessages({ limit = 25, unreadOnly = false } = {}) {
    const creds = readStoredCredentials();
    if (!creds) {
      return { ok: false, configured: false, error: 'Gmail App Password is not configured.', messages: [], unreadCount: 0 };
    }

    const safeLimit = Math.max(1, Math.min(40, Math.floor(Number(limit) || 25)));
    const dedupeKey = `${unreadOnly ? 'unread' : 'all'}_${safeLimit}`;
    if (inFlightListPromises.has(dedupeKey)) {
      return inFlightListPromises.get(dedupeKey);
    }

    const runPromise = (async () => {

    try {
      const data = await withAuthenticatedSession(creds, async (imap) => {
        const examineRes = await imap.sendCommand('EXAMINE INBOX');
        let totalExists = 0;
        for (const r of examineRes.responses) {
          const existsMatch = r.line.match(/^\*\s+(\d+)\s+EXISTS\b/i);
          if (existsMatch) {
            totalExists = parseInt(existsMatch[1], 10);
          }
        }

        const unseenSearch = await imap.sendCommand('UID SEARCH UNSEEN');
        const unseenUids = [];
        for (const r of unseenSearch.responses) {
          const m = r.line.match(/^\*\s+SEARCH(?:\s+(.*))?$/i);
          if (m && m[1]) {
            for (const token of m[1].trim().split(/\s+/)) {
              const n = parseInt(token, 10);
              if (Number.isInteger(n) && n > 0) unseenUids.push(n);
            }
          }
        }
        unseenUids.sort((a, b) => a - b);
        const unreadCount = unseenUids.length;

        let fetchRes;
        if (unreadOnly) {
          const targetUids = unseenUids.slice(-safeLimit);
          if (targetUids.length === 0) {
            return { messages: [], unreadCount, email: creds.email };
          }
          fetchRes = await imap.sendCommand(
            `UID FETCH ${targetUids.join(',')} (UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[]<0.${MAX_SCAN_FETCH_BYTES}>)`
          );
        } else {
          if (totalExists === 0) {
            return { messages: [], unreadCount: 0, email: creds.email };
          }
          const startSeq = Math.max(1, totalExists - safeLimit + 1);
          fetchRes = await imap.sendCommand(
            `FETCH ${startSeq}:${totalExists} (UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[]<0.${MAX_SCAN_FETCH_BYTES}>)`
          );
        }

        const messages = [];
        for (const r of fetchRes.responses) {
          if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
          const meta = parseFetchResponseMeta(r);
          if (!meta.uid) continue;
          const parsed = parseRawMimeMessage(meta.rawText);
          let dateIso = parsed.date;
          if (!dateIso && meta.internalDate) {
            const d = new Date(meta.internalDate);
            if (!Number.isNaN(d.getTime())) dateIso = d.toISOString();
          }
          let attachments = Array.isArray(meta.attachments) ? meta.attachments : [];
          // Fallback check for servers that omit BODYSTRUCTURE details when an attachment header is present
          const hasMimeAttachmentFallback =
            attachments.length === 0 &&
            /content-disposition\s*:\s*attachment/i.test(meta.rawText || '');

          messages.push({
            uid: meta.uid,
            isUnread: meta.isUnread,
            sender: parsed.sender,
            senderEmail: parsed.senderEmail,
            to: parsed.to,
            subject: parsed.subject,
            date: dateIso,
            messageId: parsed.messageId,
            preview: parsed.preview,
            bodyText: parsed.bodyText,
            hasAttachments: attachments.length > 0 || hasMimeAttachmentFallback,
            attachmentCount: attachments.length > 0 ? attachments.length : hasMimeAttachmentFallback ? 1 : 0,
            threadUrl: `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(
              parsed.messageId ? `rfc822msgid:${parsed.messageId.replace(/[<>]/g, '')}` : parsed.subject
            )}`,
            ...(parsed.marketplaceUrl ? { marketplaceUrl: parsed.marketplaceUrl } : {}),
          });
        }

        // Newest UID first
        messages.sort((a, b) => b.uid - a.uid);

        return { messages, unreadCount, email: creds.email };
      });

      return {
        ok: true,
        configured: true,
        email: data.email,
        unreadCount: data.unreadCount,
        messages: data.messages,
      };
    } catch (err) {
      return {
        ok: false,
        configured: true,
        email: creds.email,
        error: err && err.message ? String(err.message) : 'Could not fetch Gmail inbox.',
        messages: [],
        unreadCount: 0,
      };
    }
    })();

    inFlightListPromises.set(dedupeKey, runPromise);
    try {
      return await runPromise;
    } finally {
      inFlightListPromises.delete(dedupeKey);
    }
  }

  async function getMessageByUid(uidInput) {
    const creds = readStoredCredentials();
    if (!creds) {
      return { ok: false, error: 'Gmail App Password is not configured.' };
    }
    const uid = Number(uidInput);
    if (!Number.isInteger(uid) || uid <= 0) {
      return { ok: false, error: 'Invalid email UID.' };
    }

    try {
      const msg = await withAuthenticatedSession(creds, async (imap) => {
        await imap.sendCommand('EXAMINE INBOX');

        // 1. Fetch lightweight headers + BODYSTRUCTURE first (never downloads attachment binaries)
        const metaRes = await imap.sendCommand(
          `UID FETCH ${uid} (UID FLAGS INTERNALDATE BODYSTRUCTURE BODY.PEEK[HEADER])`
        );

        let metaLine = '';
        let metaUid = uid;
        let isUnread = false;
        let internalDate = '';
        let headerText = '';
        let allParts = [];

        for (const r of metaRes.responses) {
          if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
          metaLine = r.line;
          const uidMatch = metaLine.split('\r\n')[0].match(/\bUID\s+(\d+)/i);
          if (uidMatch) metaUid = parseInt(uidMatch[1], 10);
          const flagsMatch = metaLine.split('\r\n')[0].match(/\bFLAGS\s+\(([^)]*)\)/i);
          isUnread = !/\\Seen\b/i.test(flagsMatch ? flagsMatch[1] : '');
          const dtMatch = metaLine.split('\r\n')[0].match(/\bINTERNALDATE\s+"([^"]+)"/i);
          internalDate = dtMatch ? dtMatch[1] : '';
          const headerBuf = extractBodyPartLiteralFromFetchResponse(
            r,
            /\bBODY(?:\.PEEK)?\[HEADER\](?:<\d+>)?\s*\{\d+\}/i
          );
          headerText = headerBuf.toString('utf8');
          allParts = extractAttachmentsFromFetchResponse(r, { includeAllParts: true });
          break;
        }

        if (!metaLine) {
          return null;
        }

        const headers = parseHeadersBlock(headerText);
        const from = parseFromAddress(headers.from || '');
        const to = decodeMimeWords(headers.to || '').trim();
        const subject = decodeMimeWords(headers.subject || '').trim() || '(No subject)';
        const dateHeader = (headers.date || '').trim();
        const messageId = (headers['message-id'] || '').trim();

        let dateIso = '';
        if (dateHeader) {
          const parsedDate = new Date(dateHeader);
          if (!Number.isNaN(parsedDate.getTime())) dateIso = parsedDate.toISOString();
        }
        if (!dateIso && internalDate) {
          const d = new Date(internalDate);
          if (!Number.isNaN(d.getTime())) dateIso = d.toISOString();
        }

        const attachments = filterAttachmentParts(allParts).map((att) => ({
          partId: att.partId,
          filename: att.filename,
          contentType: att.contentType,
          size: att.size,
        }));

        const htmlPart = allParts.find(
          (p) => p.contentType === 'text/html' && p.dispType !== 'attachment' && !p.rawFilename
        );
        const plainPart = allParts.find(
          (p) => p.contentType === 'text/plain' && p.dispType !== 'attachment' && !p.rawFilename
        );

        let rawHtmlDecoded = '';
        let rawPlainDecoded = '';

        // 2. Fetch exact HTML and Plain parts lazily without downloading any attachments
        if (htmlPart && SAFE_PART_ID_RE.test(htmlPart.partId) && htmlPart.size <= MAX_HTML_PART_BYTES) {
          try {
            const htmlRes = await imap.sendCommand(
              `UID FETCH ${uid} (UID BODY.PEEK[${htmlPart.partId}]<0.${MAX_HTML_PART_BYTES}>)`
            );
            for (const r of htmlRes.responses) {
              if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
              const buf = extractFirstLiteralBuffer(r);
              if (buf.length > 0) {
                rawHtmlDecoded = decodeMimePartBody(
                  buf.toString('latin1'),
                  htmlPart.encoding,
                  htmlPart.charset || 'utf-8'
                );
              }
              break;
            }
          } catch {
            // Fall through to plain or raw fallback
          }
        }

        if (plainPart && SAFE_PART_ID_RE.test(plainPart.partId) && plainPart.size <= MAX_TEXT_PART_BYTES) {
          try {
            const plainRes = await imap.sendCommand(
              `UID FETCH ${uid} (UID BODY.PEEK[${plainPart.partId}]<0.${MAX_TEXT_PART_BYTES}>)`
            );
            for (const r of plainRes.responses) {
              if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
              const buf = extractFirstLiteralBuffer(r);
              if (buf.length > 0) {
                rawPlainDecoded = decodeMimePartBody(
                  buf.toString('latin1'),
                  plainPart.encoding,
                  plainPart.charset || 'utf-8'
                );
              }
              break;
            }
          } catch {
            // Fall through to HTML or raw fallback
          }
        }

        // 3. Fallback to capped raw fetch only if BODYSTRUCTURE returned no readable text/html part
        let bodyHtml = rawHtmlDecoded ? sanitizeEmailHtml(rawHtmlDecoded) : '';
        let bodyText = '';
        let fallbackPreview = '';

        if (!rawHtmlDecoded && !rawPlainDecoded) {
          const fallbackRes = await imap.sendCommand(
            `UID FETCH ${uid} (UID BODY.PEEK[]<0.${MAX_MESSAGE_FETCH_BYTES}>)`
          );
          for (const r of fallbackRes.responses) {
            if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
            const meta = parseFetchResponseMeta(r);
            const parsed = parseRawMimeMessage(meta.rawText);
            bodyText = parsed.bodyText;
            bodyHtml = parsed.bodyHtml || '';
            fallbackPreview = parsed.preview;
            break;
          }
        } else {
          if (rawPlainDecoded && rawPlainDecoded.trim()) {
            bodyText = stripInvisibleEmailChars(rawPlainDecoded)
              .replace(/\r\n/g, '\n')
              .replace(/\r/g, '\n')
              .replace(/\n{3,}/g, '\n\n')
              .trim();
          } else if (rawHtmlDecoded) {
            bodyText = htmlToPlainText(rawHtmlDecoded);
          }
          bodyText = bodyText.slice(0, 12000);
        }

        const previewSource =
          bodyText && !/<[a-z][^>]*>?/i.test(bodyText.slice(0, 260))
            ? bodyText
            : rawHtmlDecoded
              ? htmlToPlainText(rawHtmlDecoded)
              : bodyText;
        const preview = fallbackPreview || cleanEmailPreviewText(previewSource);
        const marketplaceUrl = extractMarketplaceThreadUrl(
          rawHtmlDecoded || bodyHtml || '',
          rawPlainDecoded || bodyText,
          from.name,
          from.email
        );

        return {
          uid: metaUid || uid,
          isUnread,
          sender: from.name,
          senderEmail: from.email,
          to,
          subject,
          date: dateIso || dateHeader,
          messageId,
          preview,
          bodyText,
          ...(bodyHtml ? { bodyHtml } : {}),
          hasHtml: Boolean(bodyHtml),
          hasAttachments: attachments.length > 0,
          attachmentCount: attachments.length,
          attachments,
          threadUrl: `https://mail.google.com/mail/u/0/#search/${encodeURIComponent(
            messageId ? `rfc822msgid:${messageId.replace(/[<>]/g, '')}` : subject
          )}`,
          ...(marketplaceUrl ? { marketplaceUrl } : {}),
        };
      });

      if (!msg) {
        return { ok: false, error: 'Email message could not be found in Gmail Inbox.' };
      }
      return { ok: true, message: msg };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : 'Could not load Gmail message.',
      };
    }
  }

  async function markMessageAsRead(uidInput) {
    const creds = readStoredCredentials();
    if (!creds) {
      return { ok: false, error: 'Gmail App Password is not configured.' };
    }
    const uid = Number(uidInput);
    if (!Number.isInteger(uid) || uid <= 0) {
      return { ok: false, error: 'Invalid email UID.' };
    }

    try {
      await withAuthenticatedSession(creds, async (imap) => {
        await imap.sendCommand('SELECT INBOX');
        await imap.sendCommand(`UID STORE ${uid} +FLAGS.SILENT (\\Seen)`);
      });
      return { ok: true, uid };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : 'Could not mark message as read.',
      };
    }
  }

  async function fetchAttachmentDataInSession(imap, uid, partId) {
    const structRes = await imap.sendCommand(`UID FETCH ${uid} (UID BODYSTRUCTURE)`);
    let partMeta = null;
    for (const r of structRes.responses) {
      if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
      const allParts = extractAttachmentsFromFetchResponse(r, { includeAllParts: true });
      const match = allParts.find((p) => p.partId === partId);
      if (match) {
        partMeta = match;
        break;
      }
    }
    if (!partMeta) {
      throw new Error('Attachment part was not found in this email.');
    }
    if (partMeta.size > MAX_ATTACHMENT_DECODED_BYTES) {
      throw new Error('Attachment exceeds the 25 MB safe download limit. Open the email in Gmail Web to download larger files.');
    }

    const bodyRes = await imap.sendCommand(`UID FETCH ${uid} (UID BODY.PEEK[${partId}])`);
    let rawBuf = Buffer.alloc(0);
    for (const r of bodyRes.responses) {
      if (!/^\*\s+\d+\s+FETCH\b/i.test(r.line)) continue;
      rawBuf = extractFirstLiteralBuffer(r);
      if (rawBuf.length > 0) break;
    }
    if (rawBuf.length === 0) {
      throw new Error('Could not read attachment content from Gmail.');
    }

    const decodedBuf = decodeAttachmentBuffer(rawBuf, partMeta.encoding);
    if (decodedBuf.length > MAX_ATTACHMENT_DECODED_BYTES) {
      throw new Error('Decoded attachment exceeds the 25 MB safe limit.');
    }

    return {
      filename: partMeta.filename,
      contentType: partMeta.contentType,
      size: decodedBuf.length,
      buffer: decodedBuf,
    };
  }

  async function getAttachmentPreview({ uid: uidInput, partId: partIdInput } = {}) {
    const creds = readStoredCredentials();
    if (!creds) {
      return { ok: false, error: 'Gmail App Password is not configured.' };
    }
    const uid = Number(uidInput);
    const partId = String(partIdInput || '').trim();
    if (!Number.isInteger(uid) || uid <= 0) {
      return { ok: false, error: 'Invalid email UID.' };
    }
    if (!SAFE_PART_ID_RE.test(partId)) {
      return { ok: false, error: 'Invalid attachment part identifier.' };
    }

    try {
      const att = await withAuthenticatedSession(
        creds,
        async (imap) => {
          await imap.sendCommand('EXAMINE INBOX');
          return fetchAttachmentDataInSession(imap, uid, partId);
        },
        {
          maxLiteralBytes: MAX_ATTACHMENT_FETCH_BYTES,
          timeoutMs: ATTACHMENT_SOCKET_TIMEOUT_MS,
        }
      );

      if (!isPreviewableMimeType(att.contentType, att.filename)) {
        return {
          ok: false,
          error: 'Inline preview is available for Images and PDFs only. Use Download to open this file.',
        };
      }
      if (att.size > MAX_PREVIEW_DECODED_BYTES) {
        return {
          ok: false,
          error: 'This file is too large for inline preview (max 18 MB). Use Download to view it locally.',
        };
      }

      return {
        ok: true,
        filename: att.filename,
        contentType: getEffectiveContentType(att.contentType, att.filename),
        size: att.size,
        dataBase64: att.buffer.toString('base64'),
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : 'Could not load attachment preview.',
      };
    }
  }

  async function downloadAttachment({ uid: uidInput, partId: partIdInput, targetDir } = {}) {
    const creds = readStoredCredentials();
    if (!creds) {
      return { ok: false, error: 'Gmail App Password is not configured.' };
    }
    const uid = Number(uidInput);
    const partId = String(partIdInput || '').trim();
    if (!Number.isInteger(uid) || uid <= 0) {
      return { ok: false, error: 'Invalid email UID.' };
    }
    if (!SAFE_PART_ID_RE.test(partId)) {
      return { ok: false, error: 'Invalid attachment part identifier.' };
    }

    const baseDir = path.resolve(targetDir || app.getPath('downloads'));
    try {
      fs.mkdirSync(baseDir, { recursive: true });
      const att = await withAuthenticatedSession(
        creds,
        async (imap) => {
          await imap.sendCommand('EXAMINE INBOX');
          return fetchAttachmentDataInSession(imap, uid, partId);
        },
        {
          maxLiteralBytes: MAX_ATTACHMENT_FETCH_BYTES,
          timeoutMs: ATTACHMENT_SOCKET_TIMEOUT_MS,
        }
      );

      const filePath = resolveUniqueFilePath(baseDir, att.filename);
      fs.writeFileSync(filePath, att.buffer);

      return {
        ok: true,
        filePath,
        filename: path.basename(filePath),
        size: att.size,
        contentType: att.contentType,
      };
    } catch (err) {
      return {
        ok: false,
        error: err && err.message ? String(err.message) : 'Could not download attachment.',
      };
    }
  }

  async function downloadAllAttachments({ uid: uidInput, partIds, targetDir } = {}) {
    const creds = readStoredCredentials();
    if (!creds) {
      return { ok: false, error: 'Gmail App Password is not configured.', files: [] };
    }
    const uid = Number(uidInput);
    if (!Number.isInteger(uid) || uid <= 0) {
      return { ok: false, error: 'Invalid email UID.', files: [] };
    }
    const cleanPartIds = Array.isArray(partIds)
      ? Array.from(new Set(partIds.map((p) => String(p || '').trim()).filter((p) => SAFE_PART_ID_RE.test(p))))
      : [];
    if (cleanPartIds.length === 0) {
      return { ok: false, error: 'No valid attachments to download.', files: [] };
    }

    const baseDir = path.resolve(targetDir || app.getPath('downloads'));
    try {
      fs.mkdirSync(baseDir, { recursive: true });
      const result = await withAuthenticatedSession(
        creds,
        async (imap) => {
          await imap.sendCommand('EXAMINE INBOX');
          const files = [];
          const errors = [];
          for (const pid of cleanPartIds) {
            try {
              const att = await fetchAttachmentDataInSession(imap, uid, pid);
              const filePath = resolveUniqueFilePath(baseDir, att.filename);
              fs.writeFileSync(filePath, att.buffer);
              files.push({
                partId: pid,
                filePath,
                filename: path.basename(filePath),
                size: att.size,
              });
            } catch (err) {
              errors.push(
                err && err.message ? String(err.message) : `Failed to download part ${pid}`
              );
            }
          }
          return { files, errors };
        },
        {
          maxLiteralBytes: MAX_ATTACHMENT_FETCH_BYTES,
          timeoutMs: ATTACHMENT_SOCKET_TIMEOUT_MS,
        }
      );

      if (result.files.length === 0) {
        return {
          ok: false,
          files: [],
          error: result.errors[0] || 'Could not download attachments.',
        };
      }

      return {
        ok: true,
        files: result.files,
        ...(result.errors.length > 0 ? { warning: `${result.errors.length} attachment(s) could not be saved.` } : {}),
      };
    } catch (err) {
      return {
        ok: false,
        files: [],
        error: err && err.message ? String(err.message) : 'Could not download attachments.',
      };
    }
  }

  /**
   * Used by agentBrowserHub.scanPlatforms() whenever Gmail App Password is configured,
   * so both background inbox alerts and Finance bank alert scans never suffer Gmail sign-outs.
   */
  async function scanUnreadForHub({ includeBankAlerts = false, includeMarketplaceFeed = true } = {}) {
    const creds = readStoredCredentials();
    if (!creds) {
      return null;
    }

    const fetchAllRecent = Boolean(includeBankAlerts || includeMarketplaceFeed);
    const res = await listMessages({
      limit: includeBankAlerts ? 40 : 35,
      unreadOnly: !fetchAllRecent,
    });
    if (!res.ok) {
      return {
        loggedIn: false,
        unreadCount: 0,
        messages: [],
        marketplaceMessages: [],
        bankAlerts: [],
        error: res.error,
      };
    }

    const bankRegex =
      /(prime\s*bank|primebank|ucb|united\s*commercial\s*bank|ucbplc|dbbl|dutch[\s-]*bangla|nexuspay)/i;

    const messages = [];
    const marketplaceMessages = [];
    const bankAlerts = [];

    for (const m of res.messages) {
      const headerBlob = `${m.sender} ${m.senderEmail} ${m.subject} ${m.preview}`;
      if (includeBankAlerts && bankRegex.test(headerBlob)) {
        const lowerCombined = headerBlob.toLowerCase();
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

        const fullText = [m.subject, m.bodyText || m.preview].filter(Boolean).join('\n').trim();
        bankAlerts.push({
          id: `imap_${m.uid}`,
          from: m.senderEmail ? `${m.sender} <${m.senderEmail}>` : m.sender || 'Bank Alert',
          subject: m.subject || '(Bank Alert)',
          date: m.date || '',
          bankHint,
          text: fullText || m.subject || '',
        });
      }

      const detectedMarketplace = detectMarketplaceDomain(m.sender, m.senderEmail);
      const scannedItem = {
        platform: 'gmail',
        sender: m.sender,
        senderEmail: m.senderEmail,
        subject: m.subject,
        preview: m.preview,
        bodyText: m.bodyText || m.preview,
        threadKey: `imap_uid_${m.uid}`,
        threadUrl: m.threadUrl,
        timestamp: m.date || undefined,
        isUnread: Boolean(m.isUnread),
        gmailUid: m.uid,
        ...(m.marketplaceUrl ? { marketplaceUrl: m.marketplaceUrl } : {}),
      };

      if (m.isUnread) {
        messages.push(scannedItem);
      }

      if (includeMarketplaceFeed && detectedMarketplace) {
        marketplaceMessages.push(scannedItem);
      }
    }

    return {
      loggedIn: true,
      email: creds.email,
      unreadCount: res.unreadCount,
      messages,
      marketplaceMessages,
      bankAlerts,
    };
  }

  return {
    getConfig,
    saveConfig,
    clearConfig,
    listMessages,
    getMessageByUid,
    markMessageAsRead,
    getAttachmentPreview,
    downloadAttachment,
    downloadAllAttachments,
    scanUnreadForHub,
  };
}

module.exports = {
  createGmailImapClient,
};
