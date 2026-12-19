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
  tasksPerSheet: 1,
  showCoverSheet: true,
  coverTitle: 'Before & After Change Summary',
  coverSubtitle: 'Project Task Delivery & Visual Verification Report',
  showCoverClientName: true,
  showCoverProjectName: true,
  showCoverTaskList: true,
  showCoverCompletionTime: true,
  showCoverTimePerTask: true,
  showCoverTotalTime: true,
  showCoverNotes: true,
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
    kickerColor: '#0284C7',
    headerRuleColor: '#CBD5E1',
    beforeBadgeBg: '#FEF2F2',
    beforeBadgeText: '#DC2626',
    afterBadgeBg: '#ECFDF5',
    afterBadgeText: '#059669',
    swatchHex: '#0284C7',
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
    headerRuleColor: '#CBD5E1',
    beforeBadgeBg: '#FEF2F2',
    beforeBadgeText: '#DC2626',
    afterBadgeBg: '#ECFDF5',
    afterBadgeText: '#059669',
    swatchHex: '#059669',
  },
  amber: {
    id: 'amber',
    label: 'Warm Graphite',
    kickerColor: '#b45309',
    headerRuleColor: '#CBD5E1',
    beforeBadgeBg: '#FEF2F2',
    beforeBadgeText: '#DC2626',
    afterBadgeBg: '#ECFDF5',
    afterBadgeText: '#059669',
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
  merged.tasksPerSheet = merged.tasksPerSheet === 2 ? 2 : 1;
  merged.coverTitle = String(merged.coverTitle ?? DEFAULT_CHANGE_SHEET_DESIGN.coverTitle).slice(
    0,
    90
  );
  merged.coverSubtitle = String(
    merged.coverSubtitle ?? DEFAULT_CHANGE_SHEET_DESIGN.coverSubtitle
  ).slice(0, 120);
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
  completedAt?: string;
  status?: string;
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
            completedAt: payload.completedAt,
            status: payload.status,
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
      totalTimeUsed: payload.totalTimeUsed,
      completedAt: payload.completedAt,
      status: payload.status,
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
        completedAt: item.completedAt,
        status: item.status,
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

  const taskCount = normalizedItems.length;
  const tasksPerSheet = design.tasksPerSheet === 2 ? 2 : 1;
  const taskPages: Array<Array<{ item: ChangeSheetTaskPrintItem; globalIdx: number }>> = [];
  for (let i = 0; i < normalizedItems.length; i += tasksPerSheet) {
    taskPages.push(
      normalizedItems.slice(i, i + tasksPerSheet).map((item, offset) => ({
        item,
        globalIdx: i + offset,
      }))
    );
  }
  const hasCoverSheet = Boolean(design.showCoverSheet);
  const totalPages = taskPages.length + (hasCoverSheet ? 1 : 0);
  const rawHeaderLabel = (design.sheetHeaderLabel || '').trim();
  const isDefaultBeforeAfterLabel =
    !rawHeaderLabel || rawHeaderLabel.toLowerCase() === 'before & after change sheet';
  const beforeLabelText = (design.beforeLabel || 'BEFORE CHANGE').trim();
  const afterLabelText = (design.afterLabel || 'AFTER CHANGE').trim();
  const totalTimeUsedLabel = (payload.totalTimeUsed || '').trim();
  const completedCount = normalizedItems.filter(
    (it) => it.status === 'done' || Boolean(it.completedAt)
  ).length;

  let coverSheetHtml = '';
  if (hasCoverSheet) {
    const coverTitleText = (design.coverTitle || 'Before & After Change Summary').trim();
    const coverSubtitleText = (design.coverSubtitle || '').trim();
    const maxCoverRows = isPortrait ? 24 : 14;
    const visibleCoverItems = normalizedItems.slice(0, maxCoverRows);
    const hiddenCoverCount = Math.max(0, normalizedItems.length - visibleCoverItems.length);
    const denseCoverTable = visibleCoverItems.length > (isPortrait ? 14 : 8);
    const coverFooterRightParts: string[] = [];
    if (design.showFooterProjectDate) {
      coverFooterRightParts.push(escapeHtmlSafe(payload.projectName));
      coverFooterRightParts.push(escapeHtmlSafe(payload.exportDate));
    }
    if (design.showPageNumbers && totalPages > 1) {
      coverFooterRightParts.push(`Page 1 of ${totalPages}`);
    }
    const showCoverFooterRow =
      design.showFooter && (design.showPreparedBy || coverFooterRightParts.length > 0);
    const coverNotesText = (payload.customNotes || '').trim();

    const coverRowsHtml = visibleCoverItems
      .map((item, rowIdx) => {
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
        return `<tr>
          <td class="col-num">${rowIdx + 1}</td>
          <td class="col-title">${escapeHtmlSafe(item.taskTitle)}</td>
          <td class="col-status"><span class="status-pill ${statusClass}">${statusLabel}</span></td>
          ${
            design.showCoverCompletionTime
              ? `<td class="col-completed">${escapeHtmlSafe(item.completedAt || '—')}</td>`
              : ''
          }
          ${
            design.showCoverTimePerTask
              ? `<td class="col-time">${escapeHtmlSafe(item.timeSpent || '—')}</td>`
              : ''
          }
        </tr>`;
      })
      .join('\n');

    const totalColSpan =
      3 + (design.showCoverCompletionTime ? 1 : 0) + (design.showCoverTimePerTask ? 0 : 0);

    coverSheetHtml = `
  <div class="sheet cover-sheet">
    <div class="cover-header">
      <div class="header-left">
        <div class="kicker">Cover Sheet · Project Delivery Summary</div>
        <div class="cover-title">${escapeHtmlSafe(coverTitleText)}</div>
        ${coverSubtitleText ? `<div class="cover-subtitle">${escapeHtmlSafe(coverSubtitleText)}</div>` : ''}
      </div>
      ${
        design.showExportDate
          ? `<div class="right">
        <div class="date-label">Export Date</div>
        <div class="date-val">${escapeHtmlSafe(payload.exportDate)}</div>
      </div>`
          : ''
      }
    </div>

    <div class="cover-meta-grid">
      ${
        design.showCoverProjectName
          ? `<div class="cover-kpi"><div class="cover-kpi-label">Project</div><div class="cover-kpi-val">${escapeHtmlSafe(payload.projectName)}</div></div>`
          : ''
      }
      ${
        design.showCoverClientName
          ? `<div class="cover-kpi"><div class="cover-kpi-label">Client</div><div class="cover-kpi-val">${escapeHtmlSafe(payload.clientName)}</div></div>`
          : ''
      }
      <div class="cover-kpi">
        <div class="cover-kpi-label">To-Dos Included</div>
        <div class="cover-kpi-val mono">${taskCount} ${taskCount === 1 ? 'task' : 'tasks'} <span class="cover-kpi-sub">(${completedCount} done)</span></div>
      </div>
      ${
        design.showCoverTotalTime
          ? `<div class="cover-kpi cover-kpi-accent"><div class="cover-kpi-label">Total Time Used</div><div class="cover-kpi-val mono">${escapeHtmlSafe(totalTimeUsedLabel || '—')}</div></div>`
          : ''
      }
    </div>

    ${
      design.showCoverTaskList
        ? `<div class="cover-table-wrap">
      <div class="cover-section-heading">Included To-Do Summary</div>
      <table class="cover-table${denseCoverTable ? ' dense' : ''}">
        <thead>
          <tr>
            <th class="col-num">#</th>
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
          design.showCoverTotalTime && design.showCoverTimePerTask
            ? `<tfoot>
          <tr>
            <td colspan="${totalColSpan}" class="cover-total-label">Total Time Used (${taskCount} ${taskCount === 1 ? 'task' : 'tasks'})</td>
            <td class="cover-total-val">${escapeHtmlSafe(totalTimeUsedLabel || '—')}</td>
          </tr>
        </tfoot>`
            : ''
        }
      </table>
      ${
        hiddenCoverCount > 0
          ? `<div class="cover-more-note">+ ${hiddenCoverCount} additional ${hiddenCoverCount === 1 ? 'task' : 'tasks'} detailed on the following pages.</div>`
          : ''
      }
    </div>`
        : '<div class="cover-spacer"></div>'
    }

    ${
      design.showCoverNotes && coverNotesText
        ? `<div class="notes-box"><div class="notes-title">Delivery &amp; Revision Notes</div><div class="notes-body">${escapeHtmlSafe(coverNotesText)}</div></div>`
        : ''
    }

    ${
      showCoverFooterRow
        ? `<div class="footer">
      <div>${
        design.showPreparedBy
          ? `Prepared by <strong>${escapeHtmlSafe(payload.preparedBy || 'Riyadh')}</strong>`
          : ''
      }</div>
      <div>${coverFooterRightParts.join(' · ')}</div>
    </div>`
        : ''
    }
  </div>`;
  }

  const renderTaskSlot = (
    item: ChangeSheetTaskPrintItem,
    globalIdx: number,
    isDualPage: boolean
  ) => {
    const beforeImg = safeDataUrl(item.beforeDataUrl);
    const afterImg = safeDataUrl(item.afterDataUrl);
    const hasBefore = Boolean(beforeImg);
    const hasAfter = Boolean(afterImg);
    const isTextOnlySummary = !hasBefore && !hasAfter;
    const isSingleShot =
      (hasBefore && !hasAfter && design.showBeforeFrame) ||
      (!hasBefore && hasAfter && design.showAfterFrame);
    const renderBefore = !isTextOnlySummary && (isSingleShot ? hasBefore : design.showBeforeFrame);
    const renderAfter = !isTextOnlySummary && (isSingleShot ? hasAfter : design.showAfterFrame);
    const pageFrameCount = (renderBefore ? 1 : 0) + (renderAfter ? 1 : 0);
    const isSideBySidePair =
      !isTextOnlySummary && pageFrameCount === 2 && (isDualPage || !isPortrait);

    const headerKickerText = isTextOnlySummary && isDefaultBeforeAfterLabel
      ? 'Task Summary'
      : isSingleShot && isDefaultBeforeAfterLabel
        ? 'Task Report'
        : rawHeaderLabel || 'Before & After Change Sheet';

    const showLeftHeader =
      design.showKicker ||
      design.showTaskTitle ||
      design.showClientName ||
      design.showProjectName ||
      design.showTimeSpent;
    const showHeader = showLeftHeader || (design.showExportDate && !isDualPage);
    const timeSpentText = (item.timeSpent || '').trim();
    const summaryDateText = (item.completedAt || '').trim() || payload.exportDate;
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

    const taskNoteText = (item.taskNotes || '').trim();
    const customNoteText = isDualPage ? '' : (payload.customNotes || '').trim();
    const showBothNotes = Boolean(
      taskNoteText && customNoteText && taskNoteText !== customNoteText
    );
    const notesBoxHtml =
      !isTextOnlySummary && design.showNotes && (taskNoteText || customNoteText)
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

    const textSummaryBodyHtml = `
      <div class="text-summary-card">
        <div class="text-summary-eyebrow">
          <span>Text Summary · No Visual Capture Attached</span>
          <span class="status-pill ${statusClass}">${statusLabel}</span>
        </div>
        <div class="text-summary-grid">
          <div class="text-summary-cell text-summary-cell-title">
            <div class="text-summary-label">Task / Deliverable</div>
            <div class="text-summary-val">${escapeHtmlSafe(item.taskTitle)}</div>
          </div>
          <div class="text-summary-cell">
            <div class="text-summary-label">Time Spent</div>
            <div class="text-summary-val mono">${escapeHtmlSafe(timeSpentText || '—')}</div>
          </div>
          <div class="text-summary-cell">
            <div class="text-summary-label">${item.completedAt ? 'Completed Date' : 'Report Date'}</div>
            <div class="text-summary-val mono">${escapeHtmlSafe(summaryDateText)}</div>
          </div>
        </div>
        <div class="text-summary-notes">
          <div class="notes-title">Notes &amp; Activity Summary</div>
          ${
            taskNoteText
              ? `<div class="notes-body">${escapeHtmlSafe(taskNoteText)}</div>`
              : !customNoteText
                ? `<div class="text-summary-muted">No additional notes recorded for this item.</div>`
                : ''
          }
          ${
            customNoteText && (!taskNoteText || showBothNotes)
              ? `<div${showBothNotes ? ' class="notes-divider"' : ''}><div class="notes-title">Revision Notes</div><div class="notes-body">${escapeHtmlSafe(customNoteText)}</div></div>`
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
              ? `<div class="kicker">${escapeHtmlSafe(headerKickerText)}${
                  design.showItemCounter && taskCount > 1
                    ? ` · Item ${globalIdx + 1} of ${taskCount}`
                    : ''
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
          design.showExportDate && (!isDualPage || globalIdx % 2 === 0)
            ? `<div class="right">
          <div class="date-label">Export Date</div>
          <div class="date-val">${escapeHtmlSafe(payload.exportDate)}</div>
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
          isSideBySidePair
            ? `<div class="pair-arrow-divider" aria-hidden="true"><span class="pair-arrow-line"></span><span class="pair-arrow-glyph">&rarr;</span><span class="pair-arrow-line"></span></div>`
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
      </div>`
      }
      ${notesBoxHtml}
    </div>`;
  };

  const sheetsHtml = taskPages
    .map((pageEntries, pageIdx) => {
      const pageNumber = pageIdx + 1 + (hasCoverSheet ? 1 : 0);
      const isDualPage = pageEntries.length > 1;
      const footerRightParts: string[] = [];
      if (design.showFooterProjectDate) {
        footerRightParts.push(escapeHtmlSafe(payload.projectName));
        footerRightParts.push(escapeHtmlSafe(payload.exportDate));
      }
      if (design.showPageNumbers && totalPages > 1) {
        footerRightParts.push(`Page ${pageNumber} of ${totalPages}`);
      }
      const showFooterRow =
        design.showFooter && (design.showPreparedBy || footerRightParts.length > 0);
      const sheetLevelNotes =
        isDualPage && design.showNotes && payload.customNotes?.trim()
          ? `<div class="notes-box"><div class="notes-title">Revision Notes</div><div class="notes-body">${escapeHtmlSafe(payload.customNotes.trim())}</div></div>`
          : '';

      return `
  <div class="sheet${isDualPage ? ' dual-sheet' : ''}">
    <div class="${isDualPage ? 'dual-slots' : 'single-slot-wrap'}">
      ${pageEntries
        .map(({ item, globalIdx }) => renderTaskSlot(item, globalIdx, isDualPage))
        .join('\n')}
    </div>
    ${sheetLevelNotes}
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
<title>${escapeHtmlSafe(`Before & After Change Sheet - ${taskCount > 1 ? `${payload.projectName} (${taskCount} Tasks)` : normalizedItems[0].taskTitle}`)}</title>
<style>
  @page { size: ${isPortrait ? '210mm 297mm' : '297mm 210mm'}; margin: 0; }
  * { box-sizing: border-box; margin: 0; padding: 0; }
  html, body { margin: 0; padding: 0; width: ${isPortrait ? '210mm' : '297mm'}; background: #fff; color: #0f172a; font-family: "Segoe UI", -apple-system, BlinkMacSystemFont, "Helvetica Neue", Arial, sans-serif; -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  .sheet { width: ${isPortrait ? '210mm' : '297mm'}; height: ${isPortrait ? '296.6mm' : '209.6mm'}; padding: ${isCompact ? '16px 20px' : '24px 30px'}; display: flex; flex-direction: column; overflow: hidden; background: #fff; break-inside: avoid; page-break-inside: avoid; }
  .sheet.dual-sheet { padding: ${isCompact ? '12px 18px' : '16px 22px'}; }
  .sheet:not(:last-child) { break-after: page; page-break-after: always; }
  .single-slot-wrap, .single-slot { flex: 1 1 0%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .dual-slots { flex: 1 1 0%; min-height: 0; display: flex; flex-direction: column; gap: ${isCompact ? '8px' : '10px'}; overflow: hidden; }
  .task-slot { flex: 1 1 0%; min-height: 0; display: flex; flex-direction: column; overflow: hidden; }
  .task-slot.text-summary-slot { flex: 0 0 auto; }
  .task-slot + .task-slot { padding-top: ${isCompact ? '8px' : '10px'}; border-top: 1px solid #cbd5e1; }
  .header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; background: #f1f5f9; border-left: 3px solid #0284c7; border-top: 1px solid #e2e8f0; border-right: 1px solid #e2e8f0; border-bottom: 1px solid #cbd5e1; border-radius: 0 5px 5px 0; padding: ${isCompact ? '6px 10px' : '8px 12px'}; flex-shrink: 0; }
  .dual-sheet .header { padding: 5px 10px; }
  .header.no-rule { border-bottom-color: #e2e8f0; }
  .header-left { min-width: 0; flex: 1; }
  .kicker { font-size: 10px; font-weight: 700; letter-spacing: 0.12em; text-transform: uppercase; color: ${theme.kickerColor}; margin-bottom: 2px; }
  .dual-sheet .kicker { font-size: 9px; margin-bottom: 1px; }
  .title { font-size: ${isCompact ? '16px' : '18.5px'}; font-weight: 700; color: #0f172a; line-height: 1.25; }
  .dual-sheet .title { font-size: 14.5px; line-height: 1.2; }
  .meta { margin-top: ${isCompact ? '3px' : '4px'}; font-size: 12px; color: #475569; display: flex; flex-wrap: wrap; gap: 4px 14px; }
  .dual-sheet .meta { margin-top: 2px; font-size: 11px; gap: 2px 12px; }
  .meta strong { color: #0f172a; font-weight: 600; }
  .meta-time { font-variant-numeric: tabular-nums; }
  .right { text-align: right; flex-shrink: 0; }
  .date-label { font-size: 10px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 600; }
  .date-val { margin-top: 2px; font-size: 13px; font-weight: 600; color: #0f172a; font-variant-numeric: tabular-nums; }
  .grid { flex: 1 1 0%; min-height: 0; display: grid; grid-template-columns: ${frameCount === 1 || isPortrait ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'}; grid-template-rows: ${frameCount === 1 || !isPortrait ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'}; gap: ${isCompact ? '8px' : '12px'}; margin-top: ${isCompact ? '7px' : '10px'}; align-items: stretch; }
  .dual-sheet .grid { grid-template-columns: ${frameCount === 1 ? 'minmax(0, 1fr)' : 'minmax(0, 1fr) minmax(0, 1fr)'}; grid-template-rows: minmax(0, 1fr); gap: 8px; margin-top: 6px; }
  .grid.side-by-side, .dual-sheet .grid.side-by-side { grid-template-columns: minmax(0, 1fr) 22px minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); gap: 6px; }
  .grid.single-frame, .dual-sheet .grid.single-frame { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, 1fr); }
  .pair-arrow-divider { display: flex; flex-direction: column; align-items: center; justify-content: center; align-self: stretch; }
  .pair-arrow-line { width: 1px; flex: 1 1 0%; background: #e2e8f0; }
  .pair-arrow-glyph { width: 20px; height: 20px; margin: 5px 0; border-radius: 9999px; background: #f1f5f9; border: 1px solid #cbd5e1; color: #475569; font-size: 11px; font-weight: 700; display: flex; align-items: center; justify-content: center; line-height: 1; }
  .frame-card { display: flex; flex-direction: column; min-width: 0; min-height: 0; height: 100%; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; background: #ffffff; }
  .frame-card.borderless { border: none; border-radius: 4px; }
  .frame-header { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: ${isCompact ? '4px 10px' : '6px 12px'}; background: #ffffff; border-bottom: 1px solid #e2e8f0; flex-shrink: 0; }
  .dual-sheet .frame-header { padding: 3px 8px; }
  .frame-card.borderless .frame-header { background: transparent; padding-left: 0; padding-right: 0; border-bottom: none; padding-bottom: 4px; }
  .frame-badge { font-size: 10.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; padding: 2px 8px; border-radius: 4px; box-shadow: inset 0 0 0 1px rgba(15, 23, 42, 0.08); }
  .dual-sheet .frame-badge { font-size: 9.5px; padding: 1.5px 6px; }
  .frame-time { font-size: 11px; color: #475569; font-variant-numeric: tabular-nums; }
  .dual-sheet .frame-time { font-size: 10px; }
  .image-stage { flex: 1 1 0%; min-width: 0; min-height: 0; width: 100%; display: flex; align-items: center; justify-content: center; background: #f8fafc; padding: ${isCompact ? '4px' : '6px'}; overflow: hidden; }
  .frame-card.borderless .image-stage { border: 1px solid #cbd5e1; border-radius: 4px; }
  .dual-sheet .image-stage { padding: 3px; }
  .image-stage img { width: 100%; height: 100%; object-fit: ${design.imageFit === 'cover' ? 'cover' : 'contain'}; object-position: center; display: block; border-radius: 2px; border: 1px solid #cbd5e1; background: #f8fafc; }
  .empty-stage { font-size: 12.5px; color: #64748b; padding: 20px; text-align: center; }
  .frame-caption { padding: ${isCompact ? '5px 10px' : '8px 12px'}; font-size: 12px; line-height: 1.4; color: #0f172a; border-top: 1px solid #e2e8f0; background: #ffffff; min-height: ${isCompact ? '28px' : '36px'}; flex-shrink: 0; }
  .dual-sheet .frame-caption { padding: 4px 8px; font-size: 11px; min-height: 24px; }
  .caption-muted { color: #94a3b8; font-style: italic; }
  .text-summary-card { margin-top: ${isCompact ? '7px' : '10px'}; border: 1px solid #cbd5e1; border-radius: 6px; background: #f8fafc; overflow: hidden; flex: 0 0 auto; }
  .dual-sheet .text-summary-card { margin-top: 6px; }
  .text-summary-eyebrow { display: flex; align-items: center; justify-content: space-between; gap: 10px; padding: ${isCompact ? '5px 10px' : '7px 12px'}; background: #ffffff; border-bottom: 1px solid #e2e8f0; font-size: 10px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #475569; }
  .text-summary-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr); border-bottom: 1px solid #e2e8f0; background: #ffffff; }
  .text-summary-cell { padding: ${isCompact ? '6px 10px' : '8px 12px'}; min-width: 0; }
  .text-summary-cell + .text-summary-cell { border-left: 1px solid #e2e8f0; }
  .text-summary-label { font-size: 9.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; }
  .text-summary-val { margin-top: 2px; font-size: ${isCompact ? '12px' : '13px'}; font-weight: 600; color: #0f172a; overflow-wrap: break-word; }
  .text-summary-val.mono { font-variant-numeric: tabular-nums; }
  .text-summary-notes { padding: ${isCompact ? '8px 10px' : '10px 12px'}; background: #f8fafc; }
  .text-summary-muted { font-size: 11.5px; color: #64748b; font-style: italic; }
  .notes-box { margin-top: ${isCompact ? '7px' : '10px'}; padding: ${isCompact ? '6px 10px' : '8px 12px'}; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; flex-shrink: 0; }
  .dual-sheet .notes-box { margin-top: 5px; padding: 4px 8px; }
  .notes-divider { margin-top: 5px; padding-top: 5px; border-top: 1px solid #e2e8f0; }
  .notes-title { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; margin-bottom: 3px; }
  .dual-sheet .notes-title { font-size: 9.5px; margin-bottom: 1.5px; }
  .notes-body { font-size: 11.5px; color: #1e293b; line-height: 1.45; white-space: pre-wrap; overflow-wrap: break-word; }
  .dual-sheet .notes-body { font-size: 10.5px; line-height: 1.35; }
  .footer { margin-top: ${isCompact ? '7px' : '10px'}; padding-top: ${isCompact ? '5px' : '7px'}; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; color: #475569; flex-shrink: 0; }
  .dual-sheet .footer { margin-top: 6px; padding-top: 4px; font-size: 11px; }
  .footer strong { color: #0f172a; font-weight: 600; }
  .cover-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: ${isCompact ? '10px' : '14px'}; border-bottom: 2.5px solid ${theme.headerRuleColor}; flex-shrink: 0; }
  .cover-title { font-size: ${isCompact ? '21px' : '25px'}; font-weight: 700; color: #0f172a; line-height: 1.2; letter-spacing: -0.01em; }
  .cover-subtitle { margin-top: 4px; font-size: 12.5px; color: #475569; }
  .cover-meta-grid { display: grid; grid-template-columns: repeat(auto-fit, minmax(160px, 1fr)); gap: ${isCompact ? '8px' : '12px'}; margin-top: ${isCompact ? '12px' : '16px'}; flex-shrink: 0; }
  .cover-kpi { border: 1px solid #e2e8f0; border-radius: 7px; background: #f8fafc; padding: ${isCompact ? '8px 11px' : '10px 14px'}; min-width: 0; }
  .cover-kpi-accent { border-color: #cbd5e1; background: #f1f5f9; }
  .cover-kpi-label { font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; }
  .cover-kpi-val { margin-top: 3px; font-size: 14.5px; font-weight: 700; color: #0f172a; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; }
  .cover-kpi-val.mono { font-variant-numeric: tabular-nums; }
  .cover-kpi-sub { font-size: 11.5px; font-weight: 500; color: #64748b; }
  .cover-table-wrap { flex: 1 1 0%; min-height: 0; display: flex; flex-direction: column; margin-top: ${isCompact ? '12px' : '16px'}; overflow: hidden; }
  .cover-section-heading { font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.09em; color: #475569; margin-bottom: 6px; flex-shrink: 0; }
  .cover-table { width: 100%; border-collapse: collapse; border: 1px solid #cbd5e1; border-radius: 6px; overflow: hidden; font-size: 12px; }
  .cover-table th { background: #f1f5f9; color: #334155; font-size: 10.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.06em; text-align: left; padding: ${isCompact ? '6px 9px' : '8px 11px'}; border-bottom: 1px solid #cbd5e1; }
  .cover-table td { padding: ${isCompact ? '6px 9px' : '8px 11px'}; border-bottom: 1px solid #e2e8f0; color: #0f172a; vertical-align: middle; }
  .cover-table.dense th { padding: 5px 8px; }
  .cover-table.dense td { padding: 4.5px 8px; font-size: 11.5px; }
  .cover-table tbody tr:nth-child(even) { background: #fafbfc; }
  .cover-table .col-num { width: 36px; color: #64748b; font-variant-numeric: tabular-nums; }
  .cover-table .col-title { font-weight: 500; }
  .cover-table .col-status { width: 98px; white-space: nowrap; }
  .cover-table .col-completed { width: 170px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table .col-time, .cover-table th.col-time { width: 105px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
  .status-pill { display: inline-block; font-size: 10px; font-weight: 700; letter-spacing: 0.04em; text-transform: uppercase; padding: 2px 7px; border-radius: 4px; }
  .status-done { background: #dcfce7; color: #166534; }
  .status-progress { background: #dbeafe; color: #1e40af; }
  .status-review { background: #fef3c7; color: #92400e; }
  .status-todo { background: #e2e8f0; color: #334155; }
  .cover-table tfoot td { background: #f1f5f9; border-top: 1.5px solid #cbd5e1; border-bottom: none; font-weight: 700; color: #0f172a; }
  .cover-total-val { text-align: right; font-variant-numeric: tabular-nums; }
  .cover-more-note { margin-top: 6px; font-size: 11px; color: #64748b; font-style: italic; flex-shrink: 0; }
  .cover-spacer { flex: 1 1 0%; }
</style>
</head>
<body>
${coverSheetHtml}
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
