import type { CaptureSlot } from '../types/models';
import type {
  CadenceChangeSheetAccentTheme,
  CadenceChangeSheetDesignConfig,
  CadenceChangeSheetGroupBy,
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

/**
 * Reads an image from the OS clipboard (Windows Win+Shift+S, Greenshot, etc.)
 * using Electron's native clipboard.readImage() on desktop and navigator.clipboard.read()
 * in web preview, returning a normalized PNG data URL ready for saveTaskCaptureImage().
 */
export async function readClipboardCaptureImage(): Promise<{
  ok: boolean;
  empty?: boolean;
  dataUrl?: string;
  width?: number;
  height?: number;
  error?: string;
}> {
  if (window.cadenceDesktop?.readClipboardImage) {
    try {
      const res = await window.cadenceDesktop.readClipboardImage();
      if (res.ok && res.dataUrl) {
        return res;
      }
      return {
        ok: false,
        empty: res.empty,
        error: res.error || 'No image found on clipboard.',
      };
    } catch (err) {
      return {
        ok: false,
        error: err instanceof Error ? err.message : 'Unable to read clipboard image.',
      };
    }
  }

  if (typeof navigator === 'undefined' || !navigator.clipboard?.read) {
    return {
      ok: false,
      error: 'Clipboard image paste is not supported in this browser.',
    };
  }

  try {
    const items = await navigator.clipboard.read();
    for (const item of items) {
      const imageType = item.types.find((t) =>
        t === 'image/png' || t === 'image/jpeg' || t === 'image/webp'
      );
      if (!imageType) continue;
      const blob = await item.getType(imageType);
      const rawDataUrl = await new Promise<string>((resolve, reject) => {
        const reader = new FileReader();
        reader.onload = () =>
          typeof reader.result === 'string'
            ? resolve(reader.result)
            : reject(new Error('Failed to decode clipboard image.'));
        reader.onerror = () => reject(new Error('Failed to read clipboard image.'));
        reader.readAsDataURL(blob);
      });
      const processed = await processAndCropImageDataUrl(rawDataUrl);
      return {
        ok: true,
        dataUrl: processed.dataUrl,
        width: processed.width,
        height: processed.height,
      };
    }
    return {
      ok: false,
      empty: true,
      error: 'No image found on clipboard. Copy a screenshot first.',
    };
  } catch (err) {
    const msg =
      err instanceof Error
        ? err.message
        : 'Clipboard access was denied. Allow clipboard read permission and try again.';
    return { ok: false, error: msg };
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

export const CHANGE_SHEET_GROUP_BY_OPTIONS: ReadonlyArray<{
  value: CadenceChangeSheetGroupBy;
  label: string;
  shortLabel: string;
}> = [
  { value: 'none', label: 'No Grouping (Standard)', shortLabel: 'None' },
  { value: 'status', label: 'Group by Status', shortLabel: 'Status' },
  { value: 'parent_task', label: 'Group by Parent Task', shortLabel: 'Parent Task' },
  { value: 'priority', label: 'Group by Priority', shortLabel: 'Priority' },
  { value: 'logged_date', label: 'Group by Logged Date', shortLabel: 'Logged Date' },
  { value: 'billing', label: 'Group by Billing', shortLabel: 'Billing' },
];

export const DEFAULT_CHANGE_SHEET_DESIGN: ChangeSheetDesignConfig = {
  tasksPerSheet: 1,
  groupBy: 'none',
  showCoverSheet: true,
  coverTitle: 'Before & After Change Summary',
  coverSubtitle: 'Project Task Delivery & Visual Verification Report',
  showCoverClientName: true,
  showCoverProjectName: true,
  showCoverTaskList: true,
  showCoverIssueNumber: true,
  showCoverCompletionTime: true,
  showCoverTimePerTask: true,
  showCoverTotalTime: true,
  showCoverNotes: true,
  showKicker: true,
  sheetHeaderLabel: 'Before & After Change Sheet',
  showItemCounter: true,
  showTaskTitle: true,
  showIssueNumber: true,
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
  if (
    merged.groupBy !== 'none' &&
    merged.groupBy !== 'status' &&
    merged.groupBy !== 'parent_task' &&
    merged.groupBy !== 'priority' &&
    merged.groupBy !== 'logged_date' &&
    merged.groupBy !== 'billing'
  ) {
    merged.groupBy = 'none';
  }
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
  issueNumber?: string;
  taskNotes?: string;
  timeSpent?: string;
  completedAt?: string;
  status?: string;
  groupKey?: string;
  groupLabel?: string;
  groupTimeTotal?: string;
  groupItemCount?: number;
  beforeImagePath?: string;
  beforeCaption?: string;
  beforeCapturedAt?: string;
  afterImagePath?: string;
  afterCaption?: string;
  afterCapturedAt?: string;
  beforeDataUrl?: string | null;
  afterDataUrl?: string | null;
}

export interface PaginatedSheetEntry<T> {
  item: T;
  globalIdx: number;
}

export interface PaginatedCoverPage<T> {
  entries: Array<PaginatedSheetEntry<T>>;
  dense: boolean;
}

/**
 * Splits cover-sheet rows across as many A4 pages as needed so every task is
 * listed with zero truncation and the Total Time Used / Cover Notes footer never clips.
 */
export function paginateCoverSheetItems<T>(
  items: T[],
  options: {
    orientation: 'portrait' | 'landscape';
    isCompact: boolean;
    showCoverTaskList: boolean;
    showTotalRow: boolean;
    hasCoverNotes: boolean;
    getTitle: (item: T) => string;
    getGroupKey?: (item: T) => string | undefined;
  }
): Array<PaginatedCoverPage<T>> {
  const {
    orientation,
    isCompact,
    showCoverTaskList,
    showTotalRow,
    hasCoverNotes,
    getTitle,
    getGroupKey,
  } = options;
  if (!showCoverTaskList || items.length === 0) {
    return [{ entries: [], dense: false }];
  }

  const isPortrait = orientation === 'portrait';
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
  const lastPageReserve = (showTotalRow ? 38 : 0) + (hasCoverNotes ? 86 : 0);

  const estimateRowHeight = (item: T) => {
    const titleLen = Math.max(1, getTitle(item).trim().length);
    const wrappedLines = Math.max(1, Math.ceil(titleLen / titleCharsPerLine));
    return baseRowPx + (wrappedLines - 1) * 15;
  };

  const computePageUsedPx = (entries: Array<PaginatedSheetEntry<T>>) => {
    let used = 0;
    let prevGroup: string | undefined = undefined;
    for (let i = 0; i < entries.length; i++) {
      const gk = getGroupKey ? getGroupKey(entries[i].item) : undefined;
      if (gk && (i === 0 || gk !== prevGroup)) {
        used += groupHeaderPx;
      }
      prevGroup = gk;
      used += estimateRowHeight(entries[i].item);
    }
    return used;
  };

  const pages: Array<{
    entries: Array<PaginatedSheetEntry<T>>;
    usedPx: number;
    budgetPx: number;
  }> = [];

  let currentEntries: Array<PaginatedSheetEntry<T>> = [];
  let currentUsedPx = 0;
  let currentLastGroup: string | undefined = undefined;

  for (let idx = 0; idx < items.length; idx++) {
    const item = items[idx];
    const gk = getGroupKey ? getGroupKey(item) : undefined;
    const needsGroupHeader = Boolean(gk) && (currentEntries.length === 0 || gk !== currentLastGroup);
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

  // Ensure the final cover sheet has room for the Total Time Used row and Cover Notes.
  if (pages.length > 0 && lastPageReserve > 0) {
    const last = pages[pages.length - 1];
    if (last.usedPx + lastPageReserve > last.budgetPx && last.entries.length > 1) {
      const overflowEntries: Array<PaginatedSheetEntry<T>> = [];
      while (last.entries.length > 1 && last.usedPx + lastPageReserve > last.budgetPx) {
        const moved = last.entries.pop()!;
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
}

/**
 * Splits uncaptured (no screenshot) tasks into compact text-list A4 sheets placed
 * at the end of the report, accounting for wrapped titles and multi-line notes.
 */
export function paginateTextListItems<T>(
  entries: Array<PaginatedSheetEntry<T>>,
  options: {
    orientation: 'portrait' | 'landscape';
    isCompact: boolean;
    showNotes: boolean;
    hasTrailingNotes: boolean;
    getTitle: (item: T) => string;
    getNotes: (item: T) => string;
    getGroupKey?: (item: T) => string | undefined;
  }
): Array<Array<PaginatedSheetEntry<T>>> {
  const { orientation, isCompact, showNotes, hasTrailingNotes, getTitle, getNotes, getGroupKey } =
    options;
  if (entries.length === 0) return [];

  const isPortrait = orientation === 'portrait';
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
  const lastPageReserve = hasTrailingNotes ? 84 : 0;

  const estimateRowHeight = (item: T) => {
    const titleLen = Math.max(1, getTitle(item).trim().length);
    const titleLines = Math.max(1, Math.ceil(titleLen / titleCharsPerLine));
    let height = baseRowPx + (titleLines - 1) * 16;

    if (showNotes) {
      const trimmedNotes = getNotes(item).trim();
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

  const computePageUsedPx = (list: Array<PaginatedSheetEntry<T>>) => {
    let used = 0;
    let prevGroup: string | undefined = undefined;
    for (let i = 0; i < list.length; i++) {
      const gk = getGroupKey ? getGroupKey(list[i].item) : undefined;
      if (gk && (i === 0 || gk !== prevGroup)) {
        used += groupHeaderPx;
      }
      prevGroup = gk;
      used += estimateRowHeight(list[i].item);
    }
    return used;
  };

  const pages: Array<{ entries: Array<PaginatedSheetEntry<T>>; usedPx: number }> = [];
  let currentEntries: Array<PaginatedSheetEntry<T>> = [];
  let currentUsedPx = 0;
  let currentLastGroup: string | undefined = undefined;

  for (const entry of entries) {
    const gk = getGroupKey ? getGroupKey(entry.item) : undefined;
    const needsGroupHeader = Boolean(gk) && (currentEntries.length === 0 || gk !== currentLastGroup);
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
      const overflowEntries: Array<PaginatedSheetEntry<T>> = [];
      while (last.entries.length > 1 && last.usedPx + lastPageReserve > pageBudget) {
        const moved = last.entries.pop()!;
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
            issueNumber: payload.issueNumber,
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
      issueNumber: payload.issueNumber,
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
        issueNumber: item.issueNumber,
        taskNotes: item.taskNotes,
        timeSpent: item.timeSpent,
        completedAt: item.completedAt,
        status: item.status,
        groupKey: item.groupKey,
        groupLabel: item.groupLabel,
        groupTimeTotal: item.groupTimeTotal,
        groupItemCount: item.groupItemCount,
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

  const isGroupedPresentation =
    design.groupBy !== 'none' && normalizedItems.some((item) => Boolean(item.groupKey));
  const capturedItems: ChangeSheetTaskPrintItem[] = [];
  const uncapturedItems: ChangeSheetTaskPrintItem[] = [];
  for (const item of normalizedItems) {
    if (safeDataUrl(item.beforeDataUrl) || safeDataUrl(item.afterDataUrl)) {
      capturedItems.push(item);
    } else {
      uncapturedItems.push(item);
    }
  }
  const orderedItems = isGroupedPresentation
    ? normalizedItems
    : [...capturedItems, ...uncapturedItems];
  const taskCount = orderedItems.length;
  const tasksPerSheet = design.tasksPerSheet === 2 ? 2 : 1;

  const indexedOrdered = orderedItems.map((item, globalIdx) => ({ item, globalIdx }));
  const capturedEntries = indexedOrdered.filter(
    ({ item }) => Boolean(safeDataUrl(item.beforeDataUrl) || safeDataUrl(item.afterDataUrl))
  );
  const uncapturedEntries = indexedOrdered.filter(
    ({ item }) => !safeDataUrl(item.beforeDataUrl) && !safeDataUrl(item.afterDataUrl)
  );

  const uniqueGroupKeys: string[] = [];
  if (isGroupedPresentation) {
    for (const item of orderedItems) {
      const gk = item.groupKey || '__other__';
      if (!uniqueGroupKeys.includes(gk)) uniqueGroupKeys.push(gk);
    }
  }
  const groupNumberByKey = new Map(uniqueGroupKeys.map((k, idx) => [k, idx + 1]));
  const totalGroupsCount = uniqueGroupKeys.length;

  const taskPages: Array<{
    entries: Array<PaginatedSheetEntry<ChangeSheetTaskPrintItem>>;
    groupBanner: {
      groupNumber: number;
      totalGroups: number;
      label: string;
      itemCount: number;
      timeTotal: string;
    } | null;
  }> = [];

  if (isGroupedPresentation) {
    const seenVisualGroups = new Set<string>();
    let idx = 0;
    while (idx < capturedEntries.length) {
      const first = capturedEntries[idx];
      const gk = first.item.groupKey || '__other__';
      const chunk: Array<PaginatedSheetEntry<ChangeSheetTaskPrintItem>> = [first];
      idx += 1;
      while (
        chunk.length < tasksPerSheet &&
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
              timeTotal: (first.item.groupTimeTotal || '').trim(),
            }
          : null,
      });
    }
  } else {
    for (let i = 0; i < capturedEntries.length; i += tasksPerSheet) {
      taskPages.push({
        entries: capturedEntries.slice(i, i + tasksPerSheet),
        groupBanner: null,
      });
    }
  }

  const hasCoverSheet = Boolean(design.showCoverSheet);
  const coverNotesText = (payload.customNotes || '').trim();
  const resolvedOrientation: 'portrait' | 'landscape' = isPortrait ? 'portrait' : 'landscape';
  const coverPages = hasCoverSheet
    ? paginateCoverSheetItems(orderedItems, {
        orientation: resolvedOrientation,
        isCompact,
        showCoverTaskList: design.showCoverTaskList,
        showTotalRow: design.showCoverTotalTime && design.showCoverTimePerTask,
        hasCoverNotes: Boolean(design.showCoverNotes && coverNotesText),
        getTitle: (it) => it.taskTitle,
        getGroupKey: isGroupedPresentation ? (it) => it.groupKey || '__other__' : undefined,
      })
    : [];
  const showTrailingNotesOnTextList = Boolean(
    design.showNotes &&
      coverNotesText &&
      taskPages.length === 0 &&
      (!hasCoverSheet || !design.showCoverNotes)
  );
  const textListPages = paginateTextListItems(uncapturedEntries, {
    orientation: resolvedOrientation,
    isCompact,
    showNotes: design.showNotes,
    hasTrailingNotes: showTrailingNotesOnTextList,
    getTitle: (it) => it.taskTitle,
    getNotes: (it) => it.taskNotes || '',
    getGroupKey: isGroupedPresentation ? (it) => it.groupKey || '__other__' : undefined,
  });
  const totalPages = coverPages.length + taskPages.length + textListPages.length;
  const rawHeaderLabel = (design.sheetHeaderLabel || '').trim();
  const isDefaultBeforeAfterLabel =
    !rawHeaderLabel || rawHeaderLabel.toLowerCase() === 'before & after change sheet';
  const beforeLabelText = (design.beforeLabel || 'BEFORE CHANGE').trim();
  const afterLabelText = (design.afterLabel || 'AFTER CHANGE').trim();
  const totalTimeUsedLabel = (payload.totalTimeUsed || '').trim();
  const completedCount = orderedItems.filter(
    (it) => it.status === 'done' || Boolean(it.completedAt)
  ).length;

  const seenCoverGroups = new Set<string>();
  const coverSheetsHtml = coverPages
    .map((coverPage, coverPageIdx) => {
      const pageNumber = coverPageIdx + 1;
      const isFirstCoverPage = coverPageIdx === 0;
      const isLastCoverPage = coverPageIdx === coverPages.length - 1;
      const coverTitleText = (design.coverTitle || 'Before & After Change Summary').trim();
      const coverSubtitleText = (design.coverSubtitle || '').trim();
      const denseCoverTable = coverPage.dense;
      const coverFooterRightParts: string[] = [];
      if (design.showFooterProjectDate) {
        coverFooterRightParts.push(escapeHtmlSafe(payload.projectName));
        coverFooterRightParts.push(escapeHtmlSafe(payload.exportDate));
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

      let prevPageGroupKey: string | undefined = undefined;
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
            const gTime = (item.groupTimeTotal || '').trim();
            groupHeaderHtml = `<tr class="group-header-row">
              <td colspan="${coverTableColCount}">
                <div class="group-header-cell">
                  <span class="group-header-left">
                    <span class="group-index-badge">Group ${gNum}</span>
                    <span class="group-header-title">${escapeHtmlSafe(gLabel)}${isContinuedGroup ? ' (Continued)' : ''}</span>
                    <span class="group-header-count">${gCount} ${gCount === 1 ? 'task' : 'tasks'}</span>
                  </span>
                  ${design.showCoverTimePerTask && gTime ? `<span class="group-header-time">${escapeHtmlSafe(gTime)}</span>` : ''}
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
          const issueText = (item.issueNumber || '').trim();
          return `${groupHeaderHtml}<tr>
          <td class="col-num"><span class="serial-badge">#${globalIdx + 1}</span></td>
          ${
            design.showCoverIssueNumber
              ? `<td class="col-issue${issueText ? '' : ' col-issue-empty'}">${escapeHtmlSafe(issueText || '—')}</td>`
              : ''
          }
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
        3 + (design.showCoverIssueNumber ? 1 : 0) + (design.showCoverCompletionTime ? 1 : 0);

      return `
  <div class="sheet cover-sheet">
    <div class="cover-header">
      <div class="header-left">
        <div class="kicker">${
          isFirstCoverPage
            ? `Cover Sheet · Project Delivery Summary${coverPages.length > 1 ? ` (Sheet 1 of ${coverPages.length})` : ''}`
            : `Cover Sheet · Continued (Sheet ${coverPageIdx + 1} of ${coverPages.length})`
        }</div>
        <div class="${isFirstCoverPage ? 'cover-title' : 'cover-title cover-title-cont'}">${escapeHtmlSafe(coverTitleText)}</div>
        ${isFirstCoverPage && coverSubtitleText ? `<div class="cover-subtitle">${escapeHtmlSafe(coverSubtitleText)}</div>` : ''}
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

    ${
      isFirstCoverPage
        ? `<div class="cover-meta-grid">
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
            <td class="cover-total-val">${escapeHtmlSafe(totalTimeUsedLabel || '—')}</td>
          </tr>
        </tfoot>`
            : ''
        }
      </table>
    </div>`
        : '<div class="cover-spacer"></div>'
    }

    ${
      isLastCoverPage && design.showCoverNotes && coverNotesText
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
    })
    .join('\n');

  const renderTaskSlot = (
    item: ChangeSheetTaskPrintItem,
    globalIdx: number,
    isDualPage: boolean,
    slotIdx: number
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

    const issueNumberText = (item.issueNumber || '').trim();
    const showIssueTag = design.showIssueNumber && Boolean(issueNumberText);
    const showSerialBadge = hasCoverSheet || taskCount > 1;
    const showHeader = true;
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
    const noteIconSvg =
      '<svg class="note-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8z"/><polyline points="14 2 14 8 20 8"/><line x1="16" y1="13" x2="8" y2="13"/><line x1="16" y1="17" x2="8" y2="17"/></svg>';
    const notesBoxHtml =
      !isTextOnlySummary && design.showNotes && (taskNoteText || customNoteText)
        ? `<div class="notes-stack">${
            taskNoteText
              ? `<div class="task-note-callout"><div class="task-note-title">${noteIconSvg}Task Note</div><div class="task-note-body">${escapeHtmlSafe(taskNoteText)}</div></div>`
              : ''
          }${
            customNoteText && (!taskNoteText || showBothNotes)
              ? `<div class="revision-note-callout"><div class="notes-title">Revision Notes</div><div class="notes-body">${escapeHtmlSafe(customNoteText)}</div></div>`
              : ''
          }</div>`
        : '';

    const textSummaryBodyHtml = `
      <div class="text-summary-card">
        <div class="text-summary-eyebrow">
          <span class="text-summary-eyebrow-left">${showSerialBadge ? `<span class="serial-badge serial-badge-sm">#${globalIdx + 1}</span>` : ''}Text Summary · No Visual Capture Attached</span>
          <span class="status-pill ${statusClass}">${statusLabel}</span>
        </div>
        <div class="text-summary-grid">
          <div class="text-summary-cell text-summary-cell-title">
            <div class="text-summary-label">Task / Deliverable</div>
            <div class="text-summary-val">${showIssueTag ? `<span class="issue-badge issue-badge-sm">${escapeHtmlSafe(issueNumberText)}</span>` : ''}${escapeHtmlSafe(item.taskTitle)}</div>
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
        <div class="text-summary-notes${taskNoteText ? ' has-task-note' : ''}">
          <div class="${taskNoteText ? 'task-note-title' : 'notes-title'}">${noteIconSvg}Notes &amp; Activity Summary</div>
          ${
            taskNoteText
              ? `<div class="task-note-body">${escapeHtmlSafe(taskNoteText)}</div>`
              : !customNoteText
                ? `<div class="text-summary-muted">No additional notes recorded for this item.</div>`
                : ''
          }
          ${
            customNoteText && (!taskNoteText || showBothNotes)
              ? `<div${showBothNotes ? ' class="notes-divider notes-divider-amber"' : ''}><div class="notes-title">Revision Notes</div><div class="notes-body">${escapeHtmlSafe(customNoteText)}</div></div>`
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
              ? `<div class="kicker">${
                  isGroupedPresentation && item.groupLabel
                    ? `${escapeHtmlSafe(item.groupLabel)} · `
                    : ''
                }${escapeHtmlSafe(headerKickerText)}${
                  design.showItemCounter && taskCount > 1
                    ? ` · ${hasCoverSheet ? 'Cover' : 'Item'} #${globalIdx + 1} of ${taskCount}`
                    : ''
                }</div>`
              : ''
          }
          ${
            design.showTaskTitle
              ? `<div class="title">${showSerialBadge ? `<span class="serial-badge serial-badge-title">#${globalIdx + 1}</span>` : ''}${showIssueTag ? `<span class="issue-badge">${escapeHtmlSafe(issueNumberText)}</span>` : ''}${escapeHtmlSafe(item.taskTitle)}</div>`
              : showSerialBadge
                ? `<div class="serial-only-row"><span class="serial-badge serial-badge-title">#${globalIdx + 1}</span></div>`
                : ''
          }
          ${
            design.showClientName ||
            design.showProjectName ||
            design.showTimeSpent ||
            (showIssueTag && !design.showTaskTitle)
              ? `<div class="meta">
            ${showIssueTag && !design.showTaskTitle ? `<span class="meta-issue"><strong>Issue / #:</strong> ${escapeHtmlSafe(issueNumberText)}</span>` : ''}
            ${design.showClientName ? `<span><strong>Client:</strong> ${escapeHtmlSafe(payload.clientName)}</span>` : ''}
            ${design.showProjectName ? `<span><strong>Project:</strong> ${escapeHtmlSafe(payload.projectName)}</span>` : ''}
            ${design.showTimeSpent ? `<span class="meta-time"><strong>Time Spent:</strong> ${escapeHtmlSafe(timeSpentText || '—')}</span>` : ''}
          </div>`
              : ''
          }
        </div>
        <div class="header-right-stack">
          <span class="status-pill status-pill-header ${statusClass}">${statusLabel}</span>
          ${
            design.showExportDate && (!isDualPage || slotIdx === 0)
              ? `<div class="right">
            <div class="date-label">Export Date</div>
            <div class="date-val">${escapeHtmlSafe(payload.exportDate)}</div>
          </div>`
              : ''
          }
        </div>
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
    .map(({ entries: pageEntries, groupBanner }, pageIdx) => {
      const pageNumber = coverPages.length + pageIdx + 1;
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
      const groupBannerHtml = groupBanner
        ? `<div class="group-section-banner">
            <div class="group-section-left">
              <span class="group-index-badge">Group ${groupBanner.groupNumber}${groupBanner.totalGroups > 1 ? ` of ${groupBanner.totalGroups}` : ''}</span>
              <span class="group-section-title">${escapeHtmlSafe(groupBanner.label)}</span>
            </div>
            <div class="group-section-meta">
              <span>${groupBanner.itemCount} ${groupBanner.itemCount === 1 ? 'task' : 'tasks'}</span>
              ${design.showTimeSpent && groupBanner.timeTotal ? `<span>· ${escapeHtmlSafe(groupBanner.timeTotal)}</span>` : ''}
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

  const seenTextListGroups = new Set<string>();
  const textListSheetsHtml = textListPages
    .map((pageEntries, listPageIdx) => {
      const pageNumber = coverPages.length + taskPages.length + listPageIdx + 1;
      const isLastTextListPage = listPageIdx === textListPages.length - 1;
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
      const textListColCount =
        4 + (design.showIssueNumber ? 1 : 0) + (design.showTimeSpent ? 1 : 0);

      let prevListGroupKey: string | undefined = undefined;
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
            const gTime = (item.groupTimeTotal || '').trim();
            groupHeaderHtml = `<tr class="group-header-row">
              <td colspan="${textListColCount}">
                <div class="group-header-cell">
                  <span class="group-header-left">
                    <span class="group-index-badge">Group ${gNum}</span>
                    <span class="group-header-title">${escapeHtmlSafe(gLabel)}${isContinuedGroup ? ' (Continued)' : ''}</span>
                    <span class="group-header-count">${gCount} ${gCount === 1 ? 'task' : 'tasks'}</span>
                  </span>
                  ${design.showTimeSpent && gTime ? `<span class="group-header-time">${escapeHtmlSafe(gTime)}</span>` : ''}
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
          const issueText = (item.issueNumber || '').trim();
          const noteText = design.showNotes ? (item.taskNotes || '').trim() : '';
          const dateText = (item.completedAt || '').trim() || payload.exportDate;
          const timeText = (item.timeSpent || '').trim() || '—';
          return `${groupHeaderHtml}<tr>
          <td class="col-num"><span class="serial-badge">#${globalIdx + 1}</span></td>
          ${
            design.showIssueNumber
              ? `<td class="col-issue${issueText ? '' : ' col-issue-empty'}">${escapeHtmlSafe(issueText || '—')}</td>`
              : ''
          }
          <td class="col-title">
            <div class="text-list-title">${escapeHtmlSafe(item.taskTitle)}</div>
            ${noteText ? `<div class="text-list-notes">${escapeHtmlSafe(noteText)}</div>` : ''}
          </td>
          <td class="col-status"><span class="status-pill ${statusClass}">${statusLabel}</span></td>
          <td class="col-date">${escapeHtmlSafe(dateText)}</td>
          ${design.showTimeSpent ? `<td class="col-time">${escapeHtmlSafe(timeText)}</td>` : ''}
        </tr>`;
        })
        .join('\n');

      return `
  <div class="sheet text-list-sheet">
    <div class="header${design.showHeaderDivider ? '' : ' no-rule'}">
      <div class="header-left">
        <div class="kicker">Text Summary · Additional Tasks${
          textListPages.length > 1 ? ` · Sheet ${listPageIdx + 1} of ${textListPages.length}` : ''
        }</div>
        <div class="title">Additional Task Summary (Text List)</div>
        ${
          design.showClientName || design.showProjectName
            ? `<div class="meta">
          ${design.showClientName ? `<span><strong>Client:</strong> ${escapeHtmlSafe(payload.clientName)}</span>` : ''}
          ${design.showProjectName ? `<span><strong>Project:</strong> ${escapeHtmlSafe(payload.projectName)}</span>` : ''}
          <span><strong>Items:</strong> ${uncapturedItems.length} ${uncapturedItems.length === 1 ? 'task' : 'tasks'}</span>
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
        ? `<div class="notes-box"><div class="notes-title">Revision Notes</div><div class="notes-body">${escapeHtmlSafe(coverNotesText)}</div></div>`
        : ''
    }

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
<title>${escapeHtmlSafe(`Before & After Change Sheet - ${taskCount > 1 ? `${payload.projectName} (${taskCount} Tasks)` : orderedItems[0].taskTitle}`)}</title>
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
  .issue-badge { display: inline-block; vertical-align: middle; margin-right: 7px; padding: 1px 6px; border-radius: 4px; border: 1px solid #cbd5e1; background: #ffffff; color: #334155; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 600; line-height: 1.35; letter-spacing: 0.01em; font-variant-numeric: tabular-nums; }
  .dual-sheet .issue-badge, .issue-badge-sm { font-size: 10px; padding: 1px 5px; margin-right: 5px; }
  .meta { margin-top: ${isCompact ? '3px' : '4px'}; font-size: 12px; color: #475569; display: flex; flex-wrap: wrap; gap: 4px 14px; }
  .dual-sheet .meta { margin-top: 2px; font-size: 11px; gap: 2px 12px; }
  .meta strong { color: #0f172a; font-weight: 600; }
  .meta-time, .meta-issue { font-variant-numeric: tabular-nums; }
  .serial-badge { display: inline-flex; align-items: center; justify-content: center; border-radius: 4px; background: ${theme.kickerColor}; color: #ffffff; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 10.5px; font-weight: 700; line-height: 1; padding: 2.5px 6px; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .serial-badge-title { font-size: 11.5px; padding: 3px 7px; margin-right: 8px; vertical-align: middle; }
  .dual-sheet .serial-badge-title { font-size: 10px; padding: 2.5px 6px; margin-right: 6px; }
  .serial-badge-sm { font-size: 9.5px; padding: 2px 5px; }
  .serial-only-row { margin-bottom: 2px; }
  .header-right-stack { display: flex; flex-direction: column; align-items: flex-end; gap: 5px; flex-shrink: 0; }
  .right { text-align: right; flex-shrink: 0; }
  .date-label { font-size: 9.5px; text-transform: uppercase; letter-spacing: 0.08em; color: #64748b; font-weight: 600; line-height: 1.2; }
  .date-val { margin-top: 1px; font-size: 12px; font-weight: 600; color: #0f172a; font-variant-numeric: tabular-nums; line-height: 1.2; }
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
  .text-summary-eyebrow-left { display: inline-flex; align-items: center; gap: 6px; }
  .text-summary-grid { display: grid; grid-template-columns: minmax(0, 2fr) minmax(0, 1fr) minmax(0, 1fr); border-bottom: 1px solid #e2e8f0; background: #ffffff; }
  .text-summary-cell { padding: ${isCompact ? '6px 10px' : '8px 12px'}; min-width: 0; }
  .text-summary-cell + .text-summary-cell { border-left: 1px solid #e2e8f0; }
  .text-summary-label { font-size: 9.5px; font-weight: 700; letter-spacing: 0.08em; text-transform: uppercase; color: #64748b; }
  .text-summary-val { margin-top: 2px; font-size: ${isCompact ? '12px' : '13px'}; font-weight: 600; color: #0f172a; overflow-wrap: break-word; }
  .text-summary-val.mono { font-variant-numeric: tabular-nums; }
  .text-summary-notes { padding: ${isCompact ? '9px 12px' : '11px 14px'}; background: #f8fafc; }
  .text-summary-notes.has-task-note { background: #fffbeb; border-left: 4px solid #d97706; }
  .text-summary-muted { font-size: 11.5px; color: #64748b; font-style: italic; }
  .notes-stack { margin-top: ${isCompact ? '8px' : '10px'}; display: flex; flex-direction: column; gap: ${isCompact ? '5px' : '6px'}; flex-shrink: 0; }
  .dual-sheet .notes-stack { margin-top: 6px; gap: 4px; }
  .task-note-callout { padding: ${isCompact ? '8px 12px' : '10px 14px'}; border: 1px solid #fcd34d; border-left: 4px solid #d97706; border-radius: 6px; background: #fffbeb; }
  .dual-sheet .task-note-callout { padding: 6px 10px; }
  .task-note-title { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 800; text-transform: uppercase; letter-spacing: 0.09em; color: #92400e; margin-bottom: 3px; }
  .dual-sheet .task-note-title { font-size: 9.5px; margin-bottom: 2px; }
  .note-icon { width: 11px; height: 11px; flex-shrink: 0; }
  .task-note-body { font-size: 12.5px; font-weight: 500; color: #0f172a; line-height: 1.5; white-space: pre-wrap; overflow-wrap: break-word; }
  .dual-sheet .task-note-body { font-size: 11.5px; line-height: 1.4; }
  .revision-note-callout { padding: ${isCompact ? '7px 12px' : '8px 14px'}; border: 1px solid #cbd5e1; border-left: 4px solid ${theme.kickerColor}; border-radius: 6px; background: #f8fafc; }
  .dual-sheet .revision-note-callout { padding: 5px 10px; }
  .notes-box { margin-top: ${isCompact ? '7px' : '10px'}; padding: ${isCompact ? '6px 10px' : '8px 12px'}; border: 1px solid #e2e8f0; border-radius: 6px; background: #f8fafc; flex-shrink: 0; }
  .dual-sheet .notes-box { margin-top: 5px; padding: 4px 8px; }
  .notes-divider { margin-top: 5px; padding-top: 5px; border-top: 1px solid #e2e8f0; }
  .notes-divider-amber { margin-top: 7px; padding-top: 7px; border-top: 1px solid #fde68a; }
  .notes-title { display: inline-flex; align-items: center; gap: 5px; font-size: 10px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; color: #475569; margin-bottom: 3px; }
  .dual-sheet .notes-title { font-size: 9.5px; margin-bottom: 1.5px; }
  .notes-body { font-size: 11.5px; color: #1e293b; line-height: 1.45; white-space: pre-wrap; overflow-wrap: break-word; }
  .dual-sheet .notes-body { font-size: 10.5px; line-height: 1.35; }
  .footer { margin-top: ${isCompact ? '7px' : '10px'}; padding-top: ${isCompact ? '5px' : '7px'}; border-top: 1px solid #cbd5e1; display: flex; justify-content: space-between; align-items: center; font-size: 11.5px; color: #475569; flex-shrink: 0; }
  .dual-sheet .footer { margin-top: 6px; padding-top: 4px; font-size: 11px; }
  .footer strong { color: #0f172a; font-weight: 600; }
  .cover-header { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; padding-bottom: ${isCompact ? '10px' : '14px'}; border-bottom: 2.5px solid ${theme.headerRuleColor}; flex-shrink: 0; }
  .cover-title { font-size: ${isCompact ? '21px' : '25px'}; font-weight: 700; color: #0f172a; line-height: 1.2; letter-spacing: -0.01em; }
  .cover-title.cover-title-cont { font-size: ${isCompact ? '17px' : '19px'}; }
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
  .cover-table .col-num { width: 50px; color: #64748b; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table .col-issue { width: 88px; font-family: ui-monospace, SFMono-Regular, Menlo, Monaco, Consolas, monospace; font-size: 11px; font-weight: 600; color: #334155; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table th.col-issue { font-family: inherit; font-size: 10.5px; font-weight: 700; }
  .cover-table .col-issue-empty { color: #94a3b8; font-weight: 400; }
  .cover-table .col-title { font-weight: 500; }
  .cover-table .col-status { width: 98px; white-space: nowrap; }
  .cover-table .col-completed { width: 170px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table .col-date { width: 148px; color: #475569; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .cover-table .col-time, .cover-table th.col-time { width: 105px; text-align: right; font-variant-numeric: tabular-nums; font-weight: 600; white-space: nowrap; }
  .text-list-wrap { flex: 1 1 0%; min-height: 0; display: flex; flex-direction: column; margin-top: ${isCompact ? '10px' : '14px'}; overflow: hidden; }
  .text-list-table td { vertical-align: top; }
  .text-list-title { font-weight: 600; color: #0f172a; line-height: 1.35; overflow-wrap: break-word; }
  .text-list-notes { margin-top: 4px; padding: 4px 8px; background: #fffbeb; border-left: 3px solid #d97706; border-radius: 0 4px 4px 0; font-size: 11.5px; color: #0f172a; font-weight: 500; line-height: 1.45; white-space: pre-wrap; overflow-wrap: break-word; }
  .status-pill { display: inline-flex; align-items: center; font-size: 10px; font-weight: 700; letter-spacing: 0.05em; text-transform: uppercase; padding: 2px 7px; border-radius: 4px; border: 1px solid transparent; line-height: 1.1; white-space: nowrap; }
  .status-pill-header { font-size: 10.5px; padding: 3.5px 8px; }
  .dual-sheet .status-pill-header { font-size: 9.5px; padding: 3px 7px; }
  .status-done { background: #dcfce7; color: #166534; border-color: #86efac; }
  .status-progress { background: #dbeafe; color: #1e40af; border-color: #93c5fd; }
  .status-review { background: #fef3c7; color: #92400e; border-color: #fcd34d; }
  .status-todo { background: #e2e8f0; color: #334155; border-color: #cbd5e1; }
  .cover-table tfoot td { background: #f1f5f9; border-top: 1.5px solid #cbd5e1; border-bottom: none; font-weight: 700; color: #0f172a; }
  .cover-total-val { text-align: right; font-variant-numeric: tabular-nums; }
  .cover-spacer { flex: 1 1 0%; }
  .group-header-row td { background: #e2e8f0 !important; border-top: 1px solid #cbd5e1; border-bottom: 1px solid #cbd5e1; padding: ${isCompact ? '4.5px 9px' : '5.5px 11px'} !important; }
  .group-header-cell { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
  .group-header-left { display: inline-flex; align-items: center; gap: 7px; min-width: 0; }
  .group-index-badge { display: inline-block; font-size: 9.5px; font-weight: 700; text-transform: uppercase; letter-spacing: 0.08em; padding: 1.5px 6px; border-radius: 3px; background: ${theme.kickerColor}; color: #ffffff; white-space: nowrap; }
  .group-header-title { font-size: 11.5px; font-weight: 700; color: #0f172a; }
  .group-header-count { font-size: 10.5px; font-weight: 500; color: #475569; font-variant-numeric: tabular-nums; }
  .group-header-time { font-size: 11px; font-weight: 700; color: #0f172a; font-variant-numeric: tabular-nums; white-space: nowrap; }
  .group-section-banner { display: flex; align-items: center; justify-content: space-between; gap: 12px; padding: ${isCompact ? '4px 10px' : '5px 12px'}; margin-bottom: ${isCompact ? '6px' : '8px'}; border-radius: 5px; background: #f1f5f9; border: 1px solid #cbd5e1; border-left: 4px solid ${theme.kickerColor}; flex-shrink: 0; }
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
