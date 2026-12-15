import type { CaptureSlot } from '../types/models';
import type {
  CadenceChangeSheetAccentTheme,
  CadenceChangeSheetDesignConfig,
  CadenceExportChangeSheetPdfPayload,
  CadenceRegionSnipResult,
} from '../types/desktop';

const CAPTURE_IDB_NAME = 'cadence_captures_store_v1';
const CAPTURE_IDB_STORE = 'images';

// In-memory cache so thumbnails render instantly without repeated IPC/IDB reads
const dataUrlCache = new Map<string, string>();
const MAX_CACHE_ENTRIES = 60;

export const CAPTURE_IMAGE_UPDATED_EVENT = 'cadence:capture-image-updated';

function setCacheEntry(key: string, dataUrl: string) {
  if (dataUrlCache.size >= MAX_CACHE_ENTRIES) {
    const oldest = dataUrlCache.keys().next().value;
    if (oldest) dataUrlCache.delete(oldest);
  }
  dataUrlCache.set(key, dataUrl);
}

function openCaptureIdb(): Promise<IDBDatabase | null> {
  if (typeof indexedDB === 'undefined') return Promise.resolve(null);
  return new Promise((resolve) => {
    try {
      const req = indexedDB.open(CAPTURE_IDB_NAME, 1);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(CAPTURE_IDB_STORE)) {
          db.createObjectStore(CAPTURE_IDB_STORE);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbPutImage(key: string, dataUrl: string): Promise<void> {
  const db = await openCaptureIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CAPTURE_IDB_STORE, 'readwrite');
      tx.objectStore(CAPTURE_IDB_STORE).put(dataUrl, key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

async function idbGetImage(key: string): Promise<string | null> {
  const db = await openCaptureIdb();
  if (!db) return null;
  return new Promise((resolve) => {
    try {
      const tx = db.transaction(CAPTURE_IDB_STORE, 'readonly');
      const req = tx.objectStore(CAPTURE_IDB_STORE).get(key);
      req.onsuccess = () => resolve(typeof req.result === 'string' ? req.result : null);
      req.onerror = () => resolve(null);
    } catch {
      resolve(null);
    }
  });
}

async function idbDeleteImage(key: string): Promise<void> {
  const db = await openCaptureIdb();
  if (!db) return;
  await new Promise<void>((resolve) => {
    try {
      const tx = db.transaction(CAPTURE_IDB_STORE, 'readwrite');
      tx.objectStore(CAPTURE_IDB_STORE).delete(key);
      tx.oncomplete = () => resolve();
      tx.onerror = () => resolve();
    } catch {
      resolve();
    }
  });
}

export function isDesktopRegionSnipSupported(): boolean {
  return Boolean(
    window.cadenceDesktop?.startRegionSnip && window.cadenceDesktop?.saveCaptureImage
  );
}

/**
 * Launches the native Electron Greenshot-style multi-display transparent snipping overlay.
 * Hides Cadence, captures each active display at full DPI, lets the user drag-select directly
 * on their screen, crops on mouseup, and restores Cadence.
 */
export async function startDesktopRegionSnip(): Promise<CadenceRegionSnipResult> {
  if (!window.cadenceDesktop?.startRegionSnip) {
    return {
      ok: false,
      canceled: false,
      error: 'Desktop region snipping is available in the Cadence Electron app.',
    };
  }
  return window.cadenceDesktop.startRegionSnip();
}

/**
 * Browser fallback screen capture via MediaDevices getDisplayMedia (for web preview).
 */
export async function captureBrowserScreenFrame(): Promise<{
  ok: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}> {
  if (!navigator.mediaDevices?.getDisplayMedia) {
    return {
      ok: false,
      error: 'Screen capture is not supported in this browser. Upload an image instead.',
    };
  }
  let stream: MediaStream | null = null;
  try {
    stream = await navigator.mediaDevices.getDisplayMedia({
      video: { width: { ideal: 2560 }, height: { ideal: 1440 } },
      audio: false,
    });
    const video = document.createElement('video');
    video.srcObject = stream;
    video.muted = true;
    await video.play();
    // Wait one animation frame for the video texture to populate
    await new Promise((r) => window.requestAnimationFrame(() => r(undefined)));
    const w = video.videoWidth || 1920;
    const h = video.videoHeight || 1080;
    const canvas = document.createElement('canvas');
    canvas.width = w;
    canvas.height = h;
    const ctx = canvas.getContext('2d');
    if (!ctx) throw new Error('Unable to render screen capture frame.');
    ctx.drawImage(video, 0, 0, w, h);
    const dataUrl = canvas.toDataURL('image/png');
    return { ok: true, dataUrl, width: w, height: h };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Screen capture was canceled.';
    return { ok: false, error: msg };
  } finally {
    if (stream) {
      for (const track of stream.getTracks()) track.stop();
    }
  }
}

export interface NormalizedCropRect {
  /** 0..1 relative coordinates */
  x: number;
  y: number;
  width: number;
  height: number;
}

/**
 * Crops a high-resolution image data URL cleanly on an offscreen canvas
 * and outputs an optimized JPEG (quality 0.90) capped at 2200px max dimension.
 */
export async function processAndCropImageDataUrl(
  dataUrl: string,
  crop?: NormalizedCropRect | null
): Promise<{ dataUrl: string; width: number; height: number }> {
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => {
      try {
        const natW = img.naturalWidth || img.width;
        const natH = img.naturalHeight || img.height;

        let sx = 0;
        let sy = 0;
        let sw = natW;
        let sh = natH;

        if (crop && crop.width > 0.01 && crop.height > 0.01) {
          sx = Math.max(0, Math.min(natW - 2, Math.round(crop.x * natW)));
          sy = Math.max(0, Math.min(natH - 2, Math.round(crop.y * natH)));
          sw = Math.max(2, Math.min(natW - sx, Math.round(crop.width * natW)));
          sh = Math.max(2, Math.min(natH - sy, Math.round(crop.height * natH)));
        }

        const MAX_DIM = 2400;
        let outW = sw;
        let outH = sh;
        if (outW > MAX_DIM || outH > MAX_DIM) {
          const scale = Math.min(MAX_DIM / outW, MAX_DIM / outH);
          outW = Math.max(2, Math.round(outW * scale));
          outH = Math.max(2, Math.round(outH * scale));
        }

        const canvas = document.createElement('canvas');
        canvas.width = outW;
        canvas.height = outH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          reject(new Error('Canvas context unavailable.'));
          return;
        }
        ctx.imageSmoothingEnabled = true;
        ctx.imageSmoothingQuality = 'high';
        ctx.drawImage(img, sx, sy, sw, sh, 0, 0, outW, outH);

        const outDataUrl = canvas.toDataURL('image/png');
        resolve({ dataUrl: outDataUrl, width: outW, height: outH });
      } catch (err) {
        reject(err);
      }
    };
    img.onerror = () => reject(new Error('Failed to load captured image for processing.'));
    img.src = dataUrl;
  });
}

/**
 * Persists a capture PNG to Electron's captures/ directory (alongside backupDir or userData fallback)
 * or IndexedDB in web preview. Always returns a lightweight relative path (never base64 for JSON!).
 */
export async function saveTaskCaptureImage(params: {
  taskId: string;
  slot: CaptureSlot;
  dataUrl: string;
  backupDir?: string;
}): Promise<{ ok: boolean; relativePath?: string; error?: string }> {
  const { taskId, slot, dataUrl, backupDir } = params;

  if (window.cadenceDesktop?.saveCaptureImage) {
    const res = await window.cadenceDesktop.saveCaptureImage({
      taskId,
      slot,
      dataUrl,
      backupDir,
    });
    if (res.ok && res.relativePath) {
      setCacheEntry(res.relativePath, dataUrl);
      window.dispatchEvent(new CustomEvent(CAPTURE_IMAGE_UPDATED_EVENT, { detail: res.relativePath }));
    }
    return res;
  }

  // Web browser preview fallback: store lossless PNG in IndexedDB (never in JSON backup!)
  const now = new Date();
  const monthKey = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}`;
  const safeTaskId = taskId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 42) || 'task';
  const relativePath = `captures/${monthKey}/todo_${safeTaskId}_${slot}_${Date.now()}.png`;
  await idbPutImage(relativePath, dataUrl);
  setCacheEntry(relativePath, dataUrl);
  window.dispatchEvent(new CustomEvent(CAPTURE_IMAGE_UPDATED_EVENT, { detail: relativePath }));
  return { ok: true, relativePath };
}

export async function loadTaskCaptureDataUrl(
  imagePath?: string,
  backupDir?: string
): Promise<string | null> {
  if (!imagePath) return null;
  const cached = dataUrlCache.get(imagePath);
  if (cached) return cached;

  if (window.cadenceDesktop?.readCaptureImage) {
    const res = await window.cadenceDesktop.readCaptureImage({
      imagePath,
      backupDir,
    });
    if (res.ok && res.exists && res.dataUrl) {
      setCacheEntry(imagePath, res.dataUrl);
      return res.dataUrl;
    }
  }

  const fromIdb = await idbGetImage(imagePath);
  if (fromIdb) {
    setCacheEntry(imagePath, fromIdb);
    return fromIdb;
  }

  return null;
}

export async function deleteTaskCaptureFile(
  imagePath?: string,
  backupDir?: string
): Promise<void> {
  if (!imagePath) return;
  dataUrlCache.delete(imagePath);
  if (window.cadenceDesktop?.deleteCaptureImage) {
    try {
      await window.cadenceDesktop.deleteCaptureImage({ imagePath, backupDir });
    } catch {
      // Ignore cleanup errors
    }
  }
  await idbDeleteImage(imagePath);
}

export function formatCaptureTimestamp(iso?: string): string {
  if (!iso) return '';
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return iso;
  return d.toLocaleString('en-US', {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
  });
}

function escapeHtmlSafe(value: string): string {
  return String(value ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

export type ChangeSheetDesignConfig = CadenceChangeSheetDesignConfig;

export const CHANGE_SHEET_DESIGN_STORAGE_KEY = 'cadence_change_sheet_design_v1';

export const DEFAULT_CHANGE_SHEET_DESIGN: ChangeSheetDesignConfig = {
  showKicker: true,
  sheetHeaderLabel: 'Before & After Change Sheet',
  showItemCounter: true,
  showTaskTitle: true,
  showClientName: true,
  showProjectName: true,
  showTimeSpent: true,
  showExportDate: true,
  showHeaderDivider: true,
  showBeforeFrame: true,
  showAfterFrame: true,
  beforeLabel: 'BEFORE CHANGE',
  afterLabel: 'AFTER CHANGE',
  showFrameLabels: true,
  showTimestamps: true,
  showCaptions: true,
  hideEmptyCaptions: false,
  showFrameBorders: true,
  showNotes: true,
  showFooter: true,
  showPreparedBy: true,
  showFooterProjectDate: true,
  showPageNumbers: true,
  accentTheme: 'blue',
  imageFit: 'contain',
  density: 'standard',
};

export interface ChangeSheetThemePalette {
  id: CadenceChangeSheetAccentTheme;
  label: string;
  kickerColor: string;
  headerRuleColor: string;
  beforeBadgeBg: string;
  beforeBadgeText: string;
  afterBadgeBg: string;
  afterBadgeText: string;
  swatchHex: string;
}

export const CHANGE_SHEET_ACCENT_THEMES: Record<
  CadenceChangeSheetAccentTheme,
  ChangeSheetThemePalette
> = {
  blue: {
    id: 'blue',
    label: 'Classic Blue',
    kickerColor: '#2563eb',
    headerRuleColor: '#0f172a',
    beforeBadgeBg: '#fef3c7',
    beforeBadgeText: '#92400e',
    afterBadgeBg: '#dcfce7',
    afterBadgeText: '#166534',
    swatchHex: '#2563eb',
  },
  monochrome: {
    id: 'monochrome',
    label: 'Monochrome',
    kickerColor: '#334155',
    headerRuleColor: '#0f172a',
    beforeBadgeBg: '#e2e8f0',
    beforeBadgeText: '#0f172a',
    afterBadgeBg: '#0f172a',
    afterBadgeText: '#ffffff',
    swatchHex: '#0f172a',
  },
  emerald: {
    id: 'emerald',
    label: 'Engineering Green',
    kickerColor: '#059669',
    headerRuleColor: '#064e3b',
    beforeBadgeBg: '#fef3c7',
    beforeBadgeText: '#92400e',
    afterBadgeBg: '#d1fae5',
    afterBadgeText: '#065f46',
    swatchHex: '#059669',
  },
  amber: {
    id: 'amber',
    label: 'Warm Graphite',
    kickerColor: '#b45309',
    headerRuleColor: '#1e293b',
    beforeBadgeBg: '#ffedd5',
    beforeBadgeText: '#9a3412',
    afterBadgeBg: '#e0f2fe',
    afterBadgeText: '#075985',
    swatchHex: '#b45309',
  },
};

export function normalizeChangeSheetDesign(
  partial?: Partial<ChangeSheetDesignConfig> | null
): ChangeSheetDesignConfig {
  const merged: ChangeSheetDesignConfig = {
    ...DEFAULT_CHANGE_SHEET_DESIGN,
    ...(partial && typeof partial === 'object' ? partial : {}),
  };

  if (!merged.showBeforeFrame && !merged.showAfterFrame) {
    merged.showBeforeFrame = true;
    merged.showAfterFrame = true;
  }

  if (
    merged.accentTheme !== 'blue' &&
    merged.accentTheme !== 'monochrome' &&
    merged.accentTheme !== 'emerald' &&
    merged.accentTheme !== 'amber'
  ) {
    merged.accentTheme = 'blue';
  }
  if (merged.imageFit !== 'contain' && merged.imageFit !== 'cover') {
    merged.imageFit = 'contain';
  }
  if (merged.density !== 'standard' && merged.density !== 'compact') {
    merged.density = 'standard';
  }
  merged.sheetHeaderLabel =
    String(merged.sheetHeaderLabel ?? DEFAULT_CHANGE_SHEET_DESIGN.sheetHeaderLabel)
      .slice(0, 80);
  merged.beforeLabel = String(merged.beforeLabel ?? DEFAULT_CHANGE_SHEET_DESIGN.beforeLabel)
    .slice(0, 40);
  merged.afterLabel = String(merged.afterLabel ?? DEFAULT_CHANGE_SHEET_DESIGN.afterLabel)
    .slice(0, 40);

  return merged;
}

export function loadChangeSheetDesignConfig(): ChangeSheetDesignConfig {
  try {
    const raw = window.localStorage.getItem(CHANGE_SHEET_DESIGN_STORAGE_KEY);
    if (!raw) return DEFAULT_CHANGE_SHEET_DESIGN;
    return normalizeChangeSheetDesign(JSON.parse(raw));
  } catch {
    return DEFAULT_CHANGE_SHEET_DESIGN;
  }
}

export function saveChangeSheetDesignConfig(config: ChangeSheetDesignConfig): void {
  try {
    window.localStorage.setItem(CHANGE_SHEET_DESIGN_STORAGE_KEY, JSON.stringify(config));
  } catch {
    // Ignore storage quota errors
  }
}

export interface ChangeSheetTaskPrintItem {
  taskTitle: string;
  taskNotes?: string;
  timeSpent?: string;
  beforeImagePath?: string;
  beforeCaption?: string;
  beforeCapturedAt?: string;
  afterImagePath?: string;
  afterCaption?: string;
  afterCapturedAt?: string;
  beforeDataUrl?: string | null;
  afterDataUrl?: string | null;
}

/**
 * Exports the Before & After Change Sheet PDF (supports single or multi-task batches).
 * Uses Electron's native webContents.printToPDF when running on desktop,
 * and falls back to a clean hidden print iframe in web browser preview.
 */
export async function exportBeforeAfterChangeSheetPdf(
  payload: Omit<CadenceExportChangeSheetPdfPayload, 'items'> & {
    beforeDataUrl?: string | null;
    afterDataUrl?: string | null;
    items?: ChangeSheetTaskPrintItem[];
  }
): Promise<{
  ok: boolean;
  canceled?: boolean;
  savedPath?: string;
  usedBrowserPrint?: boolean;
  error?: string;
}> {
  const design = normalizeChangeSheetDesign(payload.design);
  const normalizedItems: ChangeSheetTaskPrintItem[] =
    Array.isArray(payload.items) && payload.items.length > 0
      ? payload.items
      : [
          {
            taskTitle: payload.taskTitle,
            taskNotes: payload.taskNotes,
            timeSpent: payload.timeSpent,
            beforeImagePath: payload.beforeImagePath,
            beforeCaption: payload.beforeCaption,
            beforeCapturedAt: payload.beforeCapturedAt,
            afterImagePath: payload.afterImagePath,
            afterCaption: payload.afterCaption,
            afterCapturedAt: payload.afterCapturedAt,
            beforeDataUrl: payload.beforeDataUrl,
            afterDataUrl: payload.afterDataUrl,
          },
        ];

  if (window.cadenceDesktop?.exportChangeSheetPdf) {
    return window.cadenceDesktop.exportChangeSheetPdf({
      projectName: payload.projectName,
      clientName: payload.clientName,
      taskTitle: payload.taskTitle,
      taskNotes: payload.taskNotes,
      timeSpent: payload.timeSpent,
      exportDate: payload.exportDate,
      orientation: payload.orientation,
      preparedBy: payload.preparedBy,
      customNotes: payload.customNotes,
      backupDir: payload.backupDir,
      fileName: payload.fileName,
      beforeImagePath: payload.beforeImagePath,
      beforeCaption: payload.beforeCaption,
      beforeCapturedAt: payload.beforeCapturedAt,
      afterImagePath: payload.afterImagePath,
      afterCaption: payload.afterCaption,
      afterCapturedAt: payload.afterCapturedAt,
      design,
      items: normalizedItems.map((item) => ({
        taskTitle: item.taskTitle,
        taskNotes: item.taskNotes,
        timeSpent: item.timeSpent,
        beforeImagePath: item.beforeImagePath,
        beforeCaption: item.beforeCaption,
        beforeCapturedAt: item.beforeCapturedAt,
        afterImagePath: item.afterImagePath,
        afterCaption: item.afterCaption,
        afterCapturedAt: item.afterCapturedAt,
      })),
    });
  }

  // Web browser fallback using an isolated hidden iframe + browser print-to-PDF
  const isPortrait = payload.orientation === 'portrait';
  const theme = CHANGE_SHEET_ACCENT_THEMES[design.accentTheme];
  const isCompact = design.density === 'compact';
  const frameCount = (design.showBeforeFrame ? 1 : 0) + (design.showAfterFrame ? 1 : 0);
  const iframe = document.createElement('iframe');
  iframe.style.position = 'fixed';
  iframe.style.right = '0';
  iframe.style.bottom = '0';
  iframe.style.width = '0';
  iframe.style.height = '0';
  iframe.style.border = '0';
  document.body.appendChild(iframe);

  const safeDataUrl = (url?: string | null) =>
    url && /^data:image\/(png|jpeg|webp);base64,/i.test(url) ? url : null;

  const renderFrame = (
    label: string,
    badgeBg: string,
    badgeColor: string,
    imgUrl: string | null,
    caption?: string,
    capturedAt?: string,
    isSingleShot = false
  ) => {
    const showFrameHeader = isSingleShot
      ? design.showTimestamps && Boolean(capturedAt)
      : design.showFrameLabels || design.showTimestamps;
    const trimmedCaption = (caption || '').trim();
    const shouldRenderCaption =
      design.showCaptions && (!design.hideEmptyCaptions || trimmedCaption.length > 0);

    return `
    <div class="frame-card${design.showFrameBorders ? '' : ' borderless'}">
      ${
        showFrameHeader
          ? `<div class="frame-header">
        ${
          !isSingleShot && design.showFrameLabels
            ? `<span class="frame-badge" style="background:${badgeBg};color:${badgeColor};">${escapeHtmlSafe(label)}</span>`
            : '<span></span>'
        }
        ${
          design.showTimestamps
            ? `<span class="frame-time">${capturedAt ? escapeHtmlSafe(capturedAt) : 'Timestamp not recorded'}</span>`
            : ''
        }
      </div>`
          : ''
      }
      <div class="image-stage">
        ${
          imgUrl
            ? `<img src="${imgUrl}" alt="${escapeHtmlSafe(isSingleShot ? 'Task screenshot' : label)}" />`
            : `<div class="empty-stage">No ${escapeHtmlSafe(label.toLowerCase())} image attached</div>`
        }
      </div>
      ${
        shouldRenderCaption
          ? `<div class="frame-caption">
        ${trimmedCaption ? escapeHtmlSafe(trimmedCaption) : '<span class="caption-muted">No caption provided.</span>'}
      </div>`
          : ''
      }
    </div>`;
  };

  const totalPages = normalizedItems.length;
  const rawHeaderLabel = (design.sheetHeaderLabel || '').trim();
  const isDefaultBeforeAfterLabel =
    !rawHeaderLabel || rawHeaderLabel.toLowerCase() === 'before & after change sheet';
  const beforeLabelText = (design.beforeLabel || 'BEFORE CHANGE').trim();
  const afterLabelText = (design.afterLabel || 'AFTER CHANGE').trim();

  const sheetsHtml = normalizedItems
    .map((item, idx) => {
      const beforeImg = safeDataUrl(item.beforeDataUrl);
      const afterImg = safeDataUrl(item.afterDataUrl);
      const hasBefore = Boolean(beforeImg);
      const hasAfter = Boolean(afterImg);
      const isSingleShot =
        (hasBefore && !hasAfter && design.showBeforeFrame) ||
        (!hasBefore && hasAfter && design.showAfterFrame);
      const renderBefore = isSingleShot ? hasBefore : design.showBeforeFrame;
      const renderAfter = isSingleShot ? hasAfter : design.showAfterFrame;
      const pageFrameCount = (renderBefore ? 1 : 0) + (renderAfter ? 1 : 0);

      const headerKickerText =
        isSingleShot && isDefaultBeforeAfterLabel
          ? 'Task Report'
          : rawHeaderLabel || 'Before & After Change Sheet';

      const showLeftHeader =
        design.showKicker ||
        design.showTaskTitle ||
        design.showClientName ||
        design.showProjectName ||
        design.showTimeSpent;
      const showHeader = showLeftHeader || design.showExportDate;
      const timeSpentText = (item.timeSpent || '').trim();

      const footerRightParts: string[] = [];
      if (design.showFooterProjectDate) {
        footerRightParts.push(escapeHtmlSafe(payload.projectName));
        footerRightParts.push(escapeHtmlSafe(payload.exportDate));
      }
      if (design.showPageNumbers && totalPages > 1) {
        footerRightParts.push(`Page ${idx + 1} of ${totalPages}`);
      }
      const showFooterRow =
        design.showFooter && (design.showPreparedBy || footerRightParts.length > 0);
      const taskNoteText = (item.taskNotes || '').trim();
      const customNoteText = (payload.customNotes || '').trim();
      const showBothNotes = Boolean(
        taskNoteText && customNoteText && taskNoteText !== customNoteText
      );
      const notesBoxHtml =
        design.showNotes && (taskNoteText || customNoteText)
          ? `<div class="notes-box">${
              taskNoteText
                ? `<div><div class="notes-title">Task Notes</div><div class="notes-body">${escapeHtmlSafe(taskNoteText)}</div></div>`
                : ''
            }${
              customNoteText && (!taskNoteText || showBothNotes)
                ? `<div${showBothNotes ? ' class="notes-divider"' : ''}><div class="notes-title">Revision Notes</div><div class="notes-body">${escapeHtmlSafe(customNoteText)}</div></div>`
                : ''
            }</div>`
          : '';

      return `
  <div class="sheet">
    ${
      showHeader
        ? `<div class="header${design.showHeaderDivider ? '' : ' no-rule'}">
      <div class="header-left">
        ${
          design.showKicker
            ? `<div class="kicker">${escapeHtmlSafe(headerKickerText)}${
                design.showItemCounter && totalPages > 1 ? ` · Item ${idx + 1} of ${totalPages}` : ''
              }</div>`
            : ''
        }
        ${design.showTaskTitle ? `<div class="title">${escapeHtmlSafe(item.taskTitle)}</div>` : ''}
        ${
          design.showClientName || design.showProjectName || design.showTimeSpent
            ? `<div class="meta">
          ${design.showClientName ? `<span><strong>Client:</strong> ${escapeHtmlSafe(payload.clientName)}</span>` : ''}
          ${design.showProjectName ? `<span><strong>Project:</strong> ${escapeHtmlSafe(payload.projectName)}</span>` : ''}
          ${design.showTimeSpent ? `<span class="meta-time"><strong>Time Spent:</strong> ${escapeHtmlSafe(timeSpentText || '—')}</span>` : ''}
        </div>`
            : ''
        }
      </div>
      ${
        design.showExportDate
          ? `<div class="right">
        <div class="date-label">Export Date</div>
        <div class="date-val">${escapeHtmlSafe(payload.exportDate)}</div>
      </div>`
          : ''
      }
    </div>`
        : ''
    }
    <div class="grid${pageFrameCount === 1 ? ' single-frame' : ''}">
      ${
        renderBefore
          ? renderFrame(
              beforeLabelText,
              theme.beforeBadgeBg,
              theme.beforeBadgeText,
              beforeImg,
              item.beforeCaption,
              item.beforeCapturedAt,
              isSingleShot
            )
          : ''
      }
      ${
        renderAfter
          ? renderFrame(
              afterLabelText,
              theme.afterBadgeBg,
              theme.afterBadgeText,
              afterImg,
              item.afterCaption,
              item.afterCapturedAt,
              isSingleShot
            )
          : ''
      }
    </div>
    ${notesBoxHtml}
    ${
      showFooterRow
        ? `<div class="footer">
      <div>${
        design.showPreparedBy
          ? `Prepared by <strong>${escapeHtmlSafe(payload.preparedBy || 'Riyadh')}</strong>`
          : ''
      }</div>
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
<title>${escapeHtmlSafe(`Before & After Change Sheet - ${totalPages > 1 ? `${payload.projectName} (${totalPages} Tasks)` : normalizedItems[0].taskTitle}`)}</title>
<style>
  @page { size: ${isPortrait ? '210mm 297mm' : '297mm 210mm'}; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { margin: 0; padding: 0; width: ${isPortrait ? '210mm' : '297mm'}; background: #fff; color: #0f172a; font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${isPortrait ? '210mm' : '297mm'}; height: ${isPortrait ? '296.6mm' : '209.6mm'}; padding: ${isCompact ? '16px 20px' : '24px 30px'}; display: flex; flex-direction: column; overflow: hidden; background: #fff; break-inside: avoid; page-break-inside: avoid; }
  .sheet:not(:last-child) { break-after: page; page-break-after: always; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: ${isCompact ? '6px' : '8px'}; border-bottom: 2px solid ${theme.headerRuleColor}; flex-shrink: 0; }
  .header.no-rule { border-bottom: none; padding-bottom: ${isCompact ? '3px' : '4px'}; }
  .header-left { min-width: 0; flex: 1; }
  .kicker { font-size: 10px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: ${theme.kickerColor}; margin-bottom: 2px; }
  .title { font-size: ${isCompact ? '16px' : '19px'}; font-weight: 700; color: #0f172a; line-height: 1.25; }
  .meta { margin-top: ${isCompact ? '3px' : '4px'}; font-size: 12px; color: #475569; display: flex; flex-wrap: wrap; gap: 4px 14px; }
  .meta strong { color: #0f172a; font-weight: 600; }
  .meta-time { font-variant-numeric: tabular-nums; }
  .right { text-align: right; flex-shrink: 0; }
  .date-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 600; }
  .date-val { margin-top: 2px; font-size: 13px; font-weight: 600; color: #0f172a; font-variant-numeric: tabular-nums; }
  .grid { flex: 1 1 0%; min-height: 0; display: grid; grid-template-columns: ${frameCount === 1 || isPortrait ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'}; grid-template-rows: ${frameCount === 1 || !isPortrait ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'}; gap: ${isCompact ? '8px' : '12px'}; margin-top: ${isCompact ? '7px' : '10px'}; align-items: stretch; }
  .grid.single-frame { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  .frame-card { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; border: 1px solid #cbd5e1; border-radius: 7px; overflow: hidden; background: #fff; }
  .frame-card.borderless { border: none; border-radius: 4px; }
  .frame-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: ${isCompact ? '4px 10px' : '6px 12px'}; background: #f8fafc; border-bottom: 1px solid #e2e8f0; flex-shrink: 0; }
  .frame-card.borderless .frame-header { background: transparent; padding-left: 0; padding-right: 0; border-bottom: 1px solid #e2e8f0; }
  .frame-badge { font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; padding: 2px 8px; border-radius: 4px; }
  .frame-time { font-size: 11px; color: #475569; font-variant-numeric: tabular-nums; }
  .image-stage { flex: 1 1 0%; min-width: 0; min-height: 0; width: 100%; display: flex; align-items: center; justify-content: center; background: ${design.showFrameBorders ? '#f8fafc' : '#ffffff'}; padding: ${isCompact ? '4px' : '6px'}; overflow: hidden; }
  .image-stage img { width: 100%; height: 100%; object-fit: ${design.imageFit === 'cover' ? 'cover' : 'contain'}; object-position: center; display: block; border-radius: 3px; }
  .empty-stage { font-size: 12.5px; color: #64748b; padding: 20px; text-align: center; }
  .frame-caption { padding: ${isCompact ? '5px 10px' : '8px 12px'}; font-size: 12px; line-height: 1.4; color: #0f172a; border-top: 1px solid #e2e8f0; background: #ffffff; min-height: ${isCompact ? '28px' : '36px'}; flex-shrink: 0; }
  .caption-muted { color: #94a3b8; font-style: italic; }
  .notes-box { margin-top: ${isCompact ? '7px' : '10px'}; padding: ${isCompact ? '6px 10px' : '8px 12px'}; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; flex-shrink: 0; }
  .notes-divider { margin-top: 5px; padding-top: 5px; border-top: 1px solid #e2e8f0; }
  .notes-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; margin-bottom: 3px; }
  .notes-body { font-size: 11.5px; color: #1e293b; line-height: 1.45; white-space: pre-wrap; overflow-wrap: break-word; }
  .footer { margin-top: ${isCompact ? '7px' : '10px'}; padding-top: ${isCompact ? '5px' : '7px'}; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; color: #475569; flex-shrink: 0; }
  .footer strong { color: #0f172a; font-weight: 600; }
</style>
</head>
<body>
${sheetsHtml}
</body>
</html>`;

  const doc = iframe.contentWindow?.document;
  if (!doc) {
    document.body.removeChild(iframe);
    return { ok: false, error: 'Unable to open print frame.' };
  }
  doc.open();
  doc.write(html);
  doc.close();

  await new Promise((r) => window.setTimeout(r, 250));
  iframe.contentWindow?.focus();
  iframe.contentWindow?.print();
  window.setTimeout(() => {
    if (iframe.parentNode) iframe.parentNode.removeChild(iframe);
  }, 1500);

  return { ok: true, usedBrowserPrint: true };
}
