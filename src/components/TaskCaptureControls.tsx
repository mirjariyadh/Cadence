import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Camera,
  Check,
  Circle,
  Copy,
  Eraser,
  Expand,
  Highlighter,
  ImageOff,
  MousePointer2,
  Pencil,
  PenTool,
  RefreshCw,
  RotateCcw,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
  ZoomIn,
  ZoomOut,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  CAPTURE_IMAGE_UPDATED_EVENT,
  deleteTaskCaptureFile,
  formatCaptureTimestamp,
  loadTaskCaptureDataUrl,
  saveTaskCaptureImage,
} from '../lib/captureService';
import { FIELD_LIMITS, type CaptureSlot, type Task, type TaskSubItem } from '../types/models';
import { ScreenCaptureModal } from './ScreenCaptureModal';

const LIGHTBOX_MIN_ZOOM = 0.5;
const LIGHTBOX_MAX_ZOOM = 8;

function clampZoom(value: number): number {
  return Math.min(LIGHTBOX_MAX_ZOOM, Math.max(LIGHTBOX_MIN_ZOOM, value));
}

function useCaptureThumbnail(imagePath?: string, backupDir?: string): {
  dataUrl: string | null;
  loading: boolean;
} {
  const [dataUrl, setDataUrl] = useState<string | null>(null);
  const [loading, setLoading] = useState(Boolean(imagePath));
  const [reloadTick, setReloadTick] = useState(0);

  useEffect(() => {
    const onUpdate = (e: Event) => {
      const detail = (e as CustomEvent<string>).detail;
      if (!imagePath || !detail || detail === imagePath) {
        setReloadTick((n) => n + 1);
      }
    };
    window.addEventListener(CAPTURE_IMAGE_UPDATED_EVENT, onUpdate);
    return () => window.removeEventListener(CAPTURE_IMAGE_UPDATED_EVENT, onUpdate);
  }, [imagePath]);

  useEffect(() => {
    let active = true;
    if (!imagePath) {
      setDataUrl(null);
      setLoading(false);
      return;
    }
    setLoading(true);
    void loadTaskCaptureDataUrl(imagePath, backupDir).then((url) => {
      if (!active) return;
      setDataUrl(url);
      setLoading(false);
    });
    return () => {
      active = false;
    };
  }, [imagePath, backupDir, reloadTick]);

  return { dataUrl, loading };
}

type MarkupTool = 'select' | 'pen' | 'arrow' | 'rect' | 'circle' | 'highlighter' | 'text';
type MarkupSizeId = 'sm' | 'md' | 'lg';
type MarkupHandle = 'start' | 'end' | 'nw' | 'ne' | 'sw' | 'se';

interface MarkupPoint {
  x: number;
  y: number;
}

interface MarkupBounds {
  x: number;
  y: number;
  width: number;
  height: number;
}

type MarkupItem =
  | {
      id: string;
      kind: 'pen' | 'highlighter';
      color: string;
      size: MarkupSizeId;
      points: MarkupPoint[];
    }
  | {
      id: string;
      kind: 'arrow' | 'rect' | 'circle';
      color: string;
      size: MarkupSizeId;
      start: MarkupPoint;
      end: MarkupPoint;
    }
  | {
      id: string;
      kind: 'text';
      color: string;
      size: MarkupSizeId;
      x: number;
      y: number;
      text: string;
      scale?: number;
    };

const MARKUP_COLORS = [
  { id: 'red', label: 'Red', value: '#EF4444' },
  { id: 'amber', label: 'Amber', value: '#F5B942' },
  { id: 'cyan', label: 'Cyan', value: '#42D5F5' },
  { id: 'emerald', label: 'Emerald', value: '#34D399' },
  { id: 'white', label: 'White', value: '#F8FAFC' },
] as const;

const MARKUP_SIZES: ReadonlyArray<{ id: MarkupSizeId; label: string; factor: number }> = [
  { id: 'sm', label: 'S', factor: 0.0042 },
  { id: 'md', label: 'M', factor: 0.0072 },
  { id: 'lg', label: 'L', factor: 0.0115 },
];

const MARKUP_FONT_FAMILY =
  'ui-sans-serif, system-ui, -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif';

let markupMeasureCtx: CanvasRenderingContext2D | null = null;

function resolveMarkupStrokeWidth(size: MarkupSizeId, baseDim: number, isHighlighter = false): number {
  const factor = MARKUP_SIZES.find((s) => s.id === size)?.factor ?? 0.0072;
  const stroke = Math.max(2, baseDim * factor);
  return isHighlighter ? stroke * 3.4 : stroke;
}

function resolveMarkupFontSize(size: MarkupSizeId, baseDim: number, scale = 1): number {
  const factor = size === 'sm' ? 0.022 : size === 'lg' ? 0.038 : 0.029;
  const clampedScale = Math.max(0.4, Math.min(4, scale));
  return Math.max(10, Math.round(baseDim * factor * clampedScale));
}

function measureMarkupTextBox(
  text: string,
  fontSize: number
): {
  lines: string[];
  lineHeight: number;
  textWidth: number;
  padX: number;
  padY: number;
  boxW: number;
  boxH: number;
  radius: number;
} {
  const lines = (text || ' ').split(/\r?\n/);
  const lineHeight = fontSize * 1.24;
  const padX = Math.round(fontSize * 0.42);
  const padY = Math.round(fontSize * 0.24);
  let textWidth = Math.max(
    fontSize * 1.2,
    ...lines.map((line) => line.length * fontSize * 0.6)
  );
  if (typeof document !== 'undefined') {
    if (!markupMeasureCtx) {
      const c = document.createElement('canvas');
      markupMeasureCtx = c.getContext('2d');
    }
    if (markupMeasureCtx) {
      markupMeasureCtx.font = `600 ${fontSize}px ${MARKUP_FONT_FAMILY}`;
      textWidth = Math.max(
        fontSize * 0.8,
        ...lines.map((line) => markupMeasureCtx!.measureText(line || ' ').width)
      );
    }
  }
  const boxW = textWidth + padX * 2;
  const boxH = lines.length * lineHeight + padY * 2 - fontSize * 0.08;
  const radius = Math.max(4, Math.round(fontSize * 0.2));
  return { lines, lineHeight, textWidth, padX, padY, boxW, boxH, radius };
}

function getMarkupBounds(item: MarkupItem, baseDim: number): MarkupBounds {
  if (item.kind === 'pen' || item.kind === 'highlighter') {
    if (item.points.length === 0) return { x: 0, y: 0, width: 0, height: 0 };
    let minX = item.points[0].x;
    let maxX = item.points[0].x;
    let minY = item.points[0].y;
    let maxY = item.points[0].y;
    for (let i = 1; i < item.points.length; i += 1) {
      const p = item.points[i];
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
    const sw = resolveMarkupStrokeWidth(item.size, baseDim, item.kind === 'highlighter');
    const pad = sw * 0.5;
    return {
      x: minX - pad,
      y: minY - pad,
      width: Math.max(sw, maxX - minX + pad * 2),
      height: Math.max(sw, maxY - minY + pad * 2),
    };
  }

  if (item.kind === 'arrow' || item.kind === 'rect' || item.kind === 'circle') {
    const minX = Math.min(item.start.x, item.end.x);
    const minY = Math.min(item.start.y, item.end.y);
    return {
      x: minX,
      y: minY,
      width: Math.abs(item.end.x - item.start.x),
      height: Math.abs(item.end.y - item.start.y),
    };
  }

  if (item.kind === 'text') {
    const fontSize = resolveMarkupFontSize(item.size, baseDim, item.scale ?? 1);
    const { boxW, boxH } = measureMarkupTextBox(item.text || ' ', fontSize);
    return {
      x: item.x,
      y: item.y,
      width: boxW,
      height: boxH,
    };
  }
  return { x: 0, y: 0, width: 0, height: 0 };
}

function translateMarkupItem(item: MarkupItem, dx: number, dy: number): MarkupItem {
  if (item.kind === 'pen' || item.kind === 'highlighter') {
    return {
      ...item,
      points: item.points.map((p) => ({ x: p.x + dx, y: p.y + dy })),
    };
  }
  if (item.kind === 'arrow' || item.kind === 'rect' || item.kind === 'circle') {
    return {
      ...item,
      start: { x: item.start.x + dx, y: item.start.y + dy },
      end: { x: item.end.x + dx, y: item.end.y + dy },
    };
  }
  if (item.kind === 'text') {
    return {
      ...item,
      x: item.x + dx,
      y: item.y + dy,
    };
  }
  return item;
}

function scaleMarkupItem(
  item: MarkupItem,
  handle: MarkupHandle,
  origBounds: MarkupBounds,
  pt: MarkupPoint,
  baseDim: number
): MarkupItem {
  if (item.kind === 'arrow') {
    if (handle === 'start') return { ...item, start: pt };
    if (handle === 'end') return { ...item, end: pt };
    return item;
  }

  const left = origBounds.x;
  const right = origBounds.x + origBounds.width;
  const top = origBounds.y;
  const bottom = origBounds.y + origBounds.height;

  const isWest = handle === 'nw' || handle === 'sw';
  const isNorth = handle === 'nw' || handle === 'ne';
  const anchorX = isWest ? right : left;
  const anchorY = isNorth ? bottom : top;

  if (item.kind === 'rect' || item.kind === 'circle') {
    return {
      ...item,
      start: { x: anchorX, y: anchorY },
      end: pt,
    };
  }

  if (item.kind === 'pen' || item.kind === 'highlighter') {
    const origW = Math.max(12, origBounds.width);
    const origH = Math.max(12, origBounds.height);
    const newW = isWest ? anchorX - pt.x : pt.x - anchorX;
    const newH = isNorth ? anchorY - pt.y : pt.y - anchorY;
    const sx = Math.max(0.15, Math.min(8, newW / origW));
    const sy = Math.max(0.15, Math.min(8, newH / origH));
    return {
      ...item,
      points: item.points.map((p) => ({
        x: anchorX + (p.x - anchorX) * sx,
        y: anchorY + (p.y - anchorY) * sy,
      })),
    };
  }

  if (item.kind === 'text') {
    const origScale = item.scale ?? 1;
    const origW = Math.max(16, origBounds.width);
    const origH = Math.max(16, origBounds.height);
    const newW = isWest ? anchorX - pt.x : pt.x - anchorX;
    const newH = isNorth ? anchorY - pt.y : pt.y - anchorY;
    const ratio = Math.max(newW / origW, newH / origH);
    const nextScale = Math.max(0.4, Math.min(4, origScale * Math.max(0.15, ratio)));
    const nextFontSize = resolveMarkupFontSize(item.size, baseDim, nextScale);
    const nextBox = measureMarkupTextBox(item.text || ' ', nextFontSize);
    const nextX = isWest ? anchorX - nextBox.boxW : origBounds.x;
    const nextY = isNorth ? anchorY - nextBox.boxH : origBounds.y;
    return {
      ...item,
      x: nextX,
      y: nextY,
      scale: nextScale,
    };
  }

  return item;
}

function cloneMarkupItemOffset(item: MarkupItem, offset: number): MarkupItem {
  const nextId = `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
  const shifted = translateMarkupItem(item, offset, offset);
  return { ...shifted, id: nextId };
}

function computeArrowHeadPoints(
  start: MarkupPoint,
  end: MarkupPoint,
  strokeWidth: number
): [MarkupPoint, MarkupPoint, MarkupPoint] {
  const angle = Math.atan2(end.y - start.y, end.x - start.x);
  const headLen = Math.max(14, strokeWidth * 4.2);
  const spread = Math.PI / 6.5;
  return [
    end,
    {
      x: end.x - headLen * Math.cos(angle - spread),
      y: end.y - headLen * Math.sin(angle - spread),
    },
    {
      x: end.x - headLen * Math.cos(angle + spread),
      y: end.y - headLen * Math.sin(angle + spread),
    },
  ];
}

function renderMarkupItemToCanvas(
  ctx: CanvasRenderingContext2D,
  item: MarkupItem,
  baseDim: number
) {
  ctx.save();
  if (item.kind === 'pen' || item.kind === 'highlighter') {
    if (item.points.length === 0) {
      ctx.restore();
      return;
    }
    const isHi = item.kind === 'highlighter';
    const width = resolveMarkupStrokeWidth(item.size, baseDim, isHi);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.globalAlpha = isHi ? 0.36 : 1;
    ctx.beginPath();
    ctx.moveTo(item.points[0].x, item.points[0].y);
    if (item.points.length === 1) {
      ctx.lineTo(item.points[0].x + 0.1, item.points[0].y + 0.1);
    } else {
      for (let i = 1; i < item.points.length; i += 1) {
        ctx.lineTo(item.points[i].x, item.points[i].y);
      }
    }
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (item.kind === 'arrow') {
    const dx = item.end.x - item.start.x;
    const dy = item.end.y - item.start.y;
    if (Math.hypot(dx, dy) < 2) {
      ctx.restore();
      return;
    }
    const width = resolveMarkupStrokeWidth(item.size, baseDim, false);
    const [tip, left, right] = computeArrowHeadPoints(item.start, item.end, width);
    const angle = Math.atan2(dy, dx);
    const shaftEndX = tip.x - Math.cos(angle) * (width * 2.2);
    const shaftEndY = tip.y - Math.sin(angle) * (width * 2.2);

    ctx.strokeStyle = item.color;
    ctx.fillStyle = item.color;
    ctx.lineWidth = width;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(item.start.x, item.start.y);
    ctx.lineTo(shaftEndX, shaftEndY);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(tip.x, tip.y);
    ctx.lineTo(left.x, left.y);
    ctx.lineTo(right.x, right.y);
    ctx.closePath();
    ctx.fill();
    ctx.restore();
    return;
  }

  if (item.kind === 'rect') {
    const rx = Math.min(item.start.x, item.end.x);
    const ry = Math.min(item.start.y, item.end.y);
    const rw = Math.abs(item.end.x - item.start.x);
    const rh = Math.abs(item.end.y - item.start.y);
    if (rw < 2 && rh < 2) {
      ctx.restore();
      return;
    }
    const width = resolveMarkupStrokeWidth(item.size, baseDim, false);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = width;
    ctx.lineJoin = 'round';
    ctx.strokeRect(rx, ry, rw, rh);
    ctx.restore();
    return;
  }

  if (item.kind === 'circle') {
    const cx = (item.start.x + item.end.x) / 2;
    const cy = (item.start.y + item.end.y) / 2;
    const rx = Math.abs(item.end.x - item.start.x) / 2;
    const ry = Math.abs(item.end.y - item.start.y) / 2;
    if (rx < 2 && ry < 2) {
      ctx.restore();
      return;
    }
    const width = resolveMarkupStrokeWidth(item.size, baseDim, false);
    ctx.strokeStyle = item.color;
    ctx.lineWidth = width;
    ctx.beginPath();
    ctx.ellipse(cx, cy, Math.max(1, rx), Math.max(1, ry), 0, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
    return;
  }

  if (item.kind === 'text' && item.text.trim()) {
    const fontSize = resolveMarkupFontSize(item.size, baseDim, item.scale ?? 1);
    ctx.font = `600 ${fontSize}px ${MARKUP_FONT_FAMILY}`;
    ctx.textBaseline = 'top';
    const { lines, lineHeight, padX, padY, boxW, boxH, radius } = measureMarkupTextBox(
      item.text,
      fontSize
    );

    ctx.fillStyle = 'rgba(11, 15, 20, 0.84)';
    ctx.strokeStyle = item.color;
    ctx.lineWidth = Math.max(1.5, fontSize * 0.08);
    ctx.beginPath();
    ctx.roundRect(item.x, item.y, boxW, boxH, radius);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = item.color;
    lines.forEach((line, idx) => {
      ctx.fillText(line, item.x + padX, item.y + padY + fontSize * 0.08 + idx * lineHeight);
    });
    ctx.restore();
  }
}

interface CaptureLightboxProps {
  task: Task;
  titleOverride?: string;
  slot: CaptureSlot;
  imagePath: string;
  caption?: string;
  capturedAt?: string;
  dataUrl: string | null;
  onClose: () => void;
  onRecapture: () => void;
  onSaveCaption: (nextCaption: string) => Promise<void>;
  onSaveMarkupImage?: (annotatedDataUrl: string) => Promise<void>;
  onRemove: () => Promise<void>;
}

interface LightboxTransform {
  zoom: number;
  x: number;
  y: number;
}

function CaptureLightbox({
  task,
  titleOverride,
  slot,
  imagePath,
  caption,
  capturedAt,
  dataUrl,
  onClose,
  onRecapture,
  onSaveCaption,
  onSaveMarkupImage,
  onRemove,
}: CaptureLightboxProps) {
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(caption || '');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<LightboxTransform>({ zoom: 1, x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  // Screenshot markup state (draw, select, move, scale, color, size, undo)
  const [markupMode, setMarkupMode] = useState(false);
  const [markupTool, setMarkupTool] = useState<MarkupTool>('arrow');
  const [markupColor, setMarkupColor] = useState<string>(MARKUP_COLORS[0].value);
  const [markupSize, setMarkupSize] = useState<MarkupSizeId>('md');
  const [markupItems, setMarkupItems] = useState<MarkupItem[]>([]);
  const [markupUndoStack, setMarkupUndoStack] = useState<MarkupItem[][]>([]);
  const [selectedMarkupId, setSelectedMarkupId] = useState<string | null>(null);
  const [activeMarkup, setActiveMarkup] = useState<MarkupItem | null>(null);
  const [isTransformingMarkup, setIsTransformingMarkup] = useState(false);
  const [pendingText, setPendingText] = useState<{
    x: number;
    y: number;
    value: string;
    editingItemId?: string;
    color?: string;
    size?: MarkupSizeId;
    scale?: number;
  } | null>(null);
  const [imgDims, setImgDims] = useState<{ w: number; h: number } | null>(null);
  const [markupError, setMarkupError] = useState<string | null>(null);
  const [spacePressed, setSpacePressed] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const imgRef = useRef<HTMLImageElement | null>(null);
  const markupSvgRef = useRef<SVGSVGElement | null>(null);
  const markupItemsRef = useRef<MarkupItem[]>([]);
  const activeMarkupRef = useRef<MarkupItem | null>(null);
  const transformOpRef = useRef<{
    mode: 'move' | 'scale';
    itemId: string;
    handle?: MarkupHandle;
    startPt: MarkupPoint;
    origItem: MarkupItem;
    origBounds: MarkupBounds;
    origItemsSnapshot: MarkupItem[];
    historyPushed: boolean;
  } | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    markupItemsRef.current = markupItems;
  }, [markupItems]);

  useEffect(() => {
    setCaptionDraft(caption || '');
  }, [caption]);

  // Reset zoom, pan & unsaved markups whenever image or slot changes
  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 });
    setMarkupItems([]);
    markupItemsRef.current = [];
    setMarkupUndoStack([]);
    setSelectedMarkupId(null);
    setActiveMarkup(null);
    activeMarkupRef.current = null;
    transformOpRef.current = null;
    setIsTransformingMarkup(false);
    setPendingText(null);
    setMarkupError(null);
    const el = imgRef.current;
    if (el && el.complete && el.naturalWidth > 0 && el.naturalHeight > 0) {
      setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
    } else {
      setImgDims(null);
    }
  }, [slot, dataUrl]);

  useEffect(() => {
    if (!pendingText) return;
    const rafId = window.requestAnimationFrame(() => {
      textInputRef.current?.focus();
      if (pendingText.editingItemId) {
        textInputRef.current?.select();
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [pendingText?.x, pendingText?.y, pendingText?.editingItemId]);

  const baseDim = imgDims ? Math.max(600, Math.min(imgDims.w, imgDims.h)) : 900;

  const pushUndoSnapshot = useCallback((snapshot?: MarkupItem[]) => {
    const snap = snapshot ?? markupItemsRef.current;
    setMarkupUndoStack((prev) => [...prev.slice(-59), snap]);
  }, []);

  const handleUndoMarkup = useCallback(() => {
    setMarkupUndoStack((stack) => {
      if (stack.length === 0) return stack;
      const previous = stack[stack.length - 1];
      setMarkupItems(previous);
      markupItemsRef.current = previous;
      setSelectedMarkupId((sel) => (sel && previous.some((i) => i.id === sel) ? sel : null));
      return stack.slice(0, -1);
    });
  }, []);

  const handleDeleteSelectedMarkup = useCallback(() => {
    if (!selectedMarkupId) return;
    const cur = markupItemsRef.current;
    if (!cur.some((i) => i.id === selectedMarkupId)) return;
    pushUndoSnapshot(cur);
    const next = cur.filter((i) => i.id !== selectedMarkupId);
    setMarkupItems(next);
    markupItemsRef.current = next;
    setSelectedMarkupId(null);
  }, [pushUndoSnapshot, selectedMarkupId]);

  const handleDuplicateSelectedMarkup = useCallback(() => {
    if (!selectedMarkupId) return;
    const cur = markupItemsRef.current;
    const target = cur.find((i) => i.id === selectedMarkupId);
    if (!target) return;
    const offset = Math.max(14, Math.round(baseDim * 0.024));
    const cloned = cloneMarkupItemOffset(target, offset);
    pushUndoSnapshot(cur);
    const next = [...cur, cloned];
    setMarkupItems(next);
    markupItemsRef.current = next;
    setSelectedMarkupId(cloned.id);
  }, [baseDim, pushUndoSnapshot, selectedMarkupId]);

  const handleSelectColor = useCallback(
    (nextColor: string) => {
      setMarkupColor(nextColor);
      if (pendingText) {
        setPendingText((prev) => (prev ? { ...prev, color: nextColor } : prev));
        return;
      }
      if (!selectedMarkupId) return;
      const cur = markupItemsRef.current;
      const existing = cur.find((i) => i.id === selectedMarkupId);
      if (!existing || existing.color === nextColor) return;
      pushUndoSnapshot(cur);
      const next = cur.map((i) => (i.id === selectedMarkupId ? { ...i, color: nextColor } : i));
      setMarkupItems(next);
      markupItemsRef.current = next;
    },
    [pendingText, pushUndoSnapshot, selectedMarkupId]
  );

  const handleSelectSize = useCallback(
    (nextSize: MarkupSizeId) => {
      setMarkupSize(nextSize);
      if (pendingText) {
        setPendingText((prev) => (prev ? { ...prev, size: nextSize, scale: 1 } : prev));
        return;
      }
      if (!selectedMarkupId) return;
      const cur = markupItemsRef.current;
      const existing = cur.find((i) => i.id === selectedMarkupId);
      if (!existing) return;
      if (existing.size === nextSize && (existing.kind !== 'text' || (existing.scale ?? 1) === 1)) {
        return;
      }
      pushUndoSnapshot(cur);
      const next = cur.map((i) => {
        if (i.id !== selectedMarkupId) return i;
        if (i.kind === 'text') return { ...i, size: nextSize, scale: 1 };
        return { ...i, size: nextSize };
      });
      setMarkupItems(next);
      markupItemsRef.current = next;
    },
    [pendingText, pushUndoSnapshot, selectedMarkupId]
  );

  const resetView = useCallback(() => {
    setView({ zoom: 1, x: 0, y: 0 });
  }, []);

  const zoomAtPoint = useCallback((factor: number, clientX?: number, clientY?: number) => {
    const viewport = viewportRef.current;
    let px = 0;
    let py = 0;
    if (viewport && typeof clientX === 'number' && typeof clientY === 'number') {
      const rect = viewport.getBoundingClientRect();
      px = clientX - (rect.left + rect.width / 2);
      py = clientY - (rect.top + rect.height / 2);
    }

    setView((prev) => {
      const nextZoom = clampZoom(prev.zoom * factor);
      if (Math.abs(nextZoom - prev.zoom) < 0.0001) return prev;
      const ratio = nextZoom / prev.zoom;
      const nextX = px - (px - prev.x) * ratio;
      const nextY = py - (py - prev.y) * ratio;
      return { zoom: nextZoom, x: nextX, y: nextY };
    });
  }, []);

  const toImageCoords = useCallback(
    (clientX: number, clientY: number): MarkupPoint | null => {
      const svg = markupSvgRef.current;
      if (!svg || !imgDims) return null;
      const rect = svg.getBoundingClientRect();
      if (rect.width <= 0 || rect.height <= 0) return null;
      const rx = (clientX - rect.left) / rect.width;
      const ry = (clientY - rect.top) / rect.height;
      return {
        x: Math.max(0, Math.min(imgDims.w, rx * imgDims.w)),
        y: Math.max(0, Math.min(imgDims.h, ry * imgDims.h)),
      };
    },
    [imgDims]
  );

  // Non-passive wheel listener on viewport so mouse wheel reliably zooms without scrolling background
  useEffect(() => {
    const viewport = viewportRef.current;
    if (!viewport || !dataUrl) return;

    const handleWheel = (e: WheelEvent) => {
      e.preventDefault();
      e.stopPropagation();
      const clampedDelta = Math.max(-220, Math.min(220, e.deltaY));
      const factor = Math.exp(-clampedDelta * 0.0022);
      zoomAtPoint(factor, e.clientX, e.clientY);
    };

    viewport.addEventListener('wheel', handleWheel, { passive: false });
    return () => viewport.removeEventListener('wheel', handleWheel);
  }, [dataUrl, zoomAtPoint]);

  // Window-level drag tracking for smooth panning even outside viewport edges
  useEffect(() => {
    if (!isPanning) return;

    const handleMouseMove = (e: MouseEvent) => {
      const drag = dragStateRef.current;
      if (!drag) return;
      const dx = e.clientX - drag.startClientX;
      const dy = e.clientY - drag.startClientY;
      setView((prev) => ({
        ...prev,
        x: drag.originX + dx,
        y: drag.originY + dy,
      }));
    };

    const handleMouseUp = () => {
      dragStateRef.current = null;
      setIsPanning(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
    };
  }, [isPanning]);

  // Window-level drawing tracking while dragging a new markup stroke/shape
  useEffect(() => {
    if (!activeMarkup) return;

    const handleMouseMove = (e: MouseEvent) => {
      const cur = activeMarkupRef.current;
      if (!cur) return;
      const pt = toImageCoords(e.clientX, e.clientY);
      if (!pt) return;

      if (cur.kind === 'pen' || cur.kind === 'highlighter') {
        const last = cur.points[cur.points.length - 1];
        if (last && Math.hypot(pt.x - last.x, pt.y - last.y) < 1.5) return;
        const next: MarkupItem = { ...cur, points: [...cur.points, pt] };
        activeMarkupRef.current = next;
        setActiveMarkup(next);
      } else if (cur.kind === 'arrow' || cur.kind === 'rect' || cur.kind === 'circle') {
        const next: MarkupItem = { ...cur, end: pt };
        activeMarkupRef.current = next;
        setActiveMarkup(next);
      }
    };

    const handleMouseUp = () => {
      const cur = activeMarkupRef.current;
      activeMarkupRef.current = null;
      setActiveMarkup(null);
      if (!cur) return;

      const isValid =
        cur.kind === 'pen' || cur.kind === 'highlighter'
          ? cur.points.length >= 1
          : cur.kind === 'arrow' || cur.kind === 'rect' || cur.kind === 'circle'
            ? Math.hypot(cur.end.x - cur.start.x, cur.end.y - cur.start.y) >= 3
            : false;

      if (isValid) {
        const prev = markupItemsRef.current;
        pushUndoSnapshot(prev);
        const next = [...prev, cur];
        setMarkupItems(next);
        markupItemsRef.current = next;
        setSelectedMarkupId(cur.id);
      }
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
    };
  }, [Boolean(activeMarkup), pushUndoSnapshot, toImageCoords]);

  // Window-level move / scale tracking for selected markup items
  useEffect(() => {
    if (!isTransformingMarkup) return;

    const handleMouseMove = (e: MouseEvent) => {
      const op = transformOpRef.current;
      if (!op) return;
      const pt = toImageCoords(e.clientX, e.clientY);
      if (!pt) return;

      const dx = pt.x - op.startPt.x;
      const dy = pt.y - op.startPt.y;
      if (!op.historyPushed && Math.hypot(dx, dy) < 0.75) return;

      if (!op.historyPushed) {
        op.historyPushed = true;
        pushUndoSnapshot(op.origItemsSnapshot);
      }

      const updated =
        op.mode === 'move'
          ? translateMarkupItem(op.origItem, dx, dy)
          : op.handle
            ? scaleMarkupItem(op.origItem, op.handle, op.origBounds, pt, baseDim)
            : op.origItem;

      setMarkupItems((prev) => {
        const next = prev.map((it) => (it.id === op.itemId ? updated : it));
        markupItemsRef.current = next;
        return next;
      });
    };

    const handleMouseUp = () => {
      transformOpRef.current = null;
      setIsTransformingMarkup(false);
    };

    window.addEventListener('mousemove', handleMouseMove);
    window.addEventListener('mouseup', handleMouseUp);
    window.addEventListener('blur', handleMouseUp);
    return () => {
      window.removeEventListener('mousemove', handleMouseMove);
      window.removeEventListener('mouseup', handleMouseUp);
      window.removeEventListener('blur', handleMouseUp);
    };
  }, [baseDim, isTransformingMarkup, pushUndoSnapshot, toImageCoords]);

  const commitPendingText = useCallback(() => {
    if (!pendingText) return;
    const trimmed = pendingText.value.trim();
    const cur = markupItemsRef.current;

    if (pendingText.editingItemId) {
      const existing = cur.find((i) => i.id === pendingText.editingItemId);
      if (existing && existing.kind === 'text') {
        if (!trimmed) {
          pushUndoSnapshot(cur);
          const next = cur.filter((i) => i.id !== pendingText.editingItemId);
          setMarkupItems(next);
          markupItemsRef.current = next;
          setSelectedMarkupId(null);
        } else if (
          trimmed !== existing.text ||
          (pendingText.color && pendingText.color !== existing.color) ||
          (pendingText.size && pendingText.size !== existing.size)
        ) {
          pushUndoSnapshot(cur);
          const next = cur.map((i) =>
            i.id === pendingText.editingItemId && i.kind === 'text'
              ? {
                  ...i,
                  text: trimmed,
                  color: pendingText.color ?? i.color,
                  size: pendingText.size ?? i.size,
                  scale: pendingText.scale ?? i.scale,
                }
              : i
          );
          setMarkupItems(next);
          markupItemsRef.current = next;
          setSelectedMarkupId(pendingText.editingItemId);
        } else {
          setSelectedMarkupId(pendingText.editingItemId);
        }
      }
      setPendingText(null);
      return;
    }

    if (trimmed) {
      const id = `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
      pushUndoSnapshot(cur);
      const created: MarkupItem = {
        id,
        kind: 'text',
        color: pendingText.color ?? markupColor,
        size: pendingText.size ?? markupSize,
        x: pendingText.x,
        y: pendingText.y,
        text: trimmed,
        scale: 1,
      };
      const next = [...cur, created];
      setMarkupItems(next);
      markupItemsRef.current = next;
      setSelectedMarkupId(id);
    }
    setPendingText(null);
  }, [markupColor, markupSize, pendingText, pushUndoSnapshot]);

  const exitMarkupMode = useCallback(() => {
    setMarkupMode(false);
    setMarkupItems([]);
    markupItemsRef.current = [];
    setMarkupUndoStack([]);
    setSelectedMarkupId(null);
    setActiveMarkup(null);
    activeMarkupRef.current = null;
    transformOpRef.current = null;
    setIsTransformingMarkup(false);
    setPendingText(null);
    setMarkupError(null);
  }, []);

  // Capture-phase keyboard shortcuts (Escape, Ctrl+Z undo, Del delete, Arrows nudge, Ctrl+D duplicate, V select, Space pan, +/-/0 zoom)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (pendingText) {
          setPendingText(null);
        } else if (editingCaption) {
          setCaptionDraft(caption || '');
          setEditingCaption(false);
        } else if (markupMode && selectedMarkupId) {
          setSelectedMarkupId(null);
        } else if (markupMode) {
          exitMarkupMode();
        } else {
          onClose();
        }
        return;
      }

      if (isTyping || !dataUrl) return;

      if (markupMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z') {
        e.preventDefault();
        e.stopPropagation();
        handleUndoMarkup();
        return;
      }

      if (markupMode && (e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'd' && selectedMarkupId) {
        e.preventDefault();
        e.stopPropagation();
        handleDuplicateSelectedMarkup();
        return;
      }

      if (markupMode && selectedMarkupId && (e.key === 'Delete' || e.key === 'Backspace')) {
        e.preventDefault();
        e.stopPropagation();
        handleDeleteSelectedMarkup();
        return;
      }

      if (
        markupMode &&
        selectedMarkupId &&
        (e.key === 'ArrowUp' ||
          e.key === 'ArrowDown' ||
          e.key === 'ArrowLeft' ||
          e.key === 'ArrowRight')
      ) {
        e.preventDefault();
        e.stopPropagation();
        const step = e.shiftKey ? Math.max(10, Math.round(baseDim * 0.015)) : Math.max(2, Math.round(baseDim * 0.0025));
        const dx = e.key === 'ArrowLeft' ? -step : e.key === 'ArrowRight' ? step : 0;
        const dy = e.key === 'ArrowUp' ? -step : e.key === 'ArrowDown' ? step : 0;
        const cur = markupItemsRef.current;
        pushUndoSnapshot(cur);
        const next = cur.map((it) => (it.id === selectedMarkupId ? translateMarkupItem(it, dx, dy) : it));
        setMarkupItems(next);
        markupItemsRef.current = next;
        return;
      }

      if (markupMode && !e.ctrlKey && !e.metaKey && !e.altKey && e.key.toLowerCase() === 'v') {
        e.preventDefault();
        setMarkupTool('select');
        return;
      }

      if (markupMode && e.code === 'Space') {
        e.preventDefault();
        setSpacePressed(true);
        return;
      }

      if (e.key === '+' || e.key === '=') {
        e.preventDefault();
        zoomAtPoint(1.25);
      } else if (e.key === '-' || e.key === '_') {
        e.preventDefault();
        zoomAtPoint(1 / 1.25);
      } else if (e.key === '0') {
        e.preventDefault();
        resetView();
      }
    };

    const onKeyUp = (e: KeyboardEvent) => {
      if (e.code === 'Space') {
        setSpacePressed(false);
      }
    };

    window.addEventListener('keydown', onKeyDown, true);
    window.addEventListener('keyup', onKeyUp, true);
    return () => {
      window.removeEventListener('keydown', onKeyDown, true);
      window.removeEventListener('keyup', onKeyUp, true);
    };
  }, [
    baseDim,
    caption,
    dataUrl,
    editingCaption,
    exitMarkupMode,
    handleDeleteSelectedMarkup,
    handleDuplicateSelectedMarkup,
    handleUndoMarkup,
    markupMode,
    onClose,
    pendingText,
    pushUndoSnapshot,
    resetView,
    selectedMarkupId,
    zoomAtPoint,
  ]);

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dataUrl) return;
    const wantsPan = !markupMode || e.button === 1 || (e.button === 0 && spacePressed);
    if (!wantsPan) return;
    if (e.button !== 0 && e.button !== 1) return;
    e.preventDefault();
    dragStateRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: view.x,
      originY: view.y,
    };
    setIsPanning(true);
  };

  const startMoveMarkupItem = (item: MarkupItem, e: React.MouseEvent<SVGElement>) => {
    if (!markupMode || !dataUrl || spacePressed || e.button !== 0) return;
    const isAlreadySelected = selectedMarkupId === item.id;
    // Allow picking any item in Select mode, or moving the currently selected item in any tool mode
    if (markupTool !== 'select' && !isAlreadySelected) return;

    e.preventDefault();
    e.stopPropagation();

    if (pendingText) {
      commitPendingText();
    }

    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    setSelectedMarkupId(item.id);
    setMarkupColor(item.color);
    setMarkupSize(item.size);
    transformOpRef.current = {
      mode: 'move',
      itemId: item.id,
      startPt: pt,
      origItem: item,
      origBounds: getMarkupBounds(item, baseDim),
      origItemsSnapshot: markupItemsRef.current,
      historyPushed: false,
    };
    setIsTransformingMarkup(true);
  };

  const startScaleMarkupItem = (
    item: MarkupItem,
    handle: MarkupHandle,
    e: React.MouseEvent<SVGElement>
  ) => {
    if (!markupMode || !dataUrl || spacePressed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    if (pendingText) {
      commitPendingText();
    }

    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    setSelectedMarkupId(item.id);
    transformOpRef.current = {
      mode: 'scale',
      itemId: item.id,
      handle,
      startPt: pt,
      origItem: item,
      origBounds: getMarkupBounds(item, baseDim),
      origItemsSnapshot: markupItemsRef.current,
      historyPushed: false,
    };
    setIsTransformingMarkup(true);
  };

  const openInlineTextEdit = (item: MarkupItem, e: React.MouseEvent<SVGElement>) => {
    if (!markupMode || spacePressed || item.kind !== 'text') return;
    if (markupTool !== 'select' && selectedMarkupId !== item.id) return;
    e.preventDefault();
    e.stopPropagation();
    transformOpRef.current = null;
    setIsTransformingMarkup(false);
    setSelectedMarkupId(item.id);
    setMarkupColor(item.color);
    setMarkupSize(item.size);
    setPendingText({
      x: item.x,
      y: item.y,
      value: item.text,
      editingItemId: item.id,
      color: item.color,
      size: item.size,
      scale: item.scale ?? 1,
    });
  };

  const handleMarkupOverlayMouseDown = (e: React.MouseEvent<SVGSVGElement>) => {
    if (!markupMode || !dataUrl || spacePressed || e.button !== 0) return;
    e.preventDefault();
    e.stopPropagation();

    if (pendingText) {
      commitPendingText();
      return;
    }

    if (markupTool === 'select') {
      setSelectedMarkupId(null);
      return;
    }

    const pt = toImageCoords(e.clientX, e.clientY);
    if (!pt) return;

    setSelectedMarkupId(null);

    if (markupTool === 'text') {
      setPendingText({ x: pt.x, y: pt.y, value: '', color: markupColor, size: markupSize, scale: 1 });
      return;
    }

    const id = `mk_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    let next: MarkupItem;
    if (markupTool === 'pen' || markupTool === 'highlighter') {
      next = {
        id,
        kind: markupTool,
        color: markupColor,
        size: markupSize,
        points: [pt],
      };
    } else {
      next = {
        id,
        kind: markupTool,
        color: markupColor,
        size: markupSize,
        start: pt,
        end: pt,
      };
    }
    activeMarkupRef.current = next;
    setActiveMarkup(next);
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dataUrl || markupMode) return;
    const isDefault =
      Math.abs(view.zoom - 1) < 0.01 && Math.abs(view.x) < 1 && Math.abs(view.y) < 1;
    if (isDefault) {
      zoomAtPoint(2.25, e.clientX, e.clientY);
    } else {
      resetView();
    }
  };

  const handleSaveMarkup = async () => {
    if (!onSaveMarkupImage || !dataUrl || !imgRef.current) return;
    let itemsToBake = [...markupItems];
    if (pendingText) {
      const trimmed = pendingText.value.trim();
      if (pendingText.editingItemId) {
        itemsToBake = trimmed
          ? itemsToBake.map((i) =>
              i.id === pendingText.editingItemId && i.kind === 'text'
                ? {
                    ...i,
                    text: trimmed,
                    color: pendingText.color ?? i.color,
                    size: pendingText.size ?? i.size,
                    scale: pendingText.scale ?? i.scale,
                  }
                : i
            )
          : itemsToBake.filter((i) => i.id !== pendingText.editingItemId);
      } else if (trimmed) {
        itemsToBake.push({
          id: `mk_${Date.now()}`,
          kind: 'text',
          color: pendingText.color ?? markupColor,
          size: pendingText.size ?? markupSize,
          x: pendingText.x,
          y: pendingText.y,
          text: trimmed,
          scale: pendingText.scale ?? 1,
        });
      }
    }
    if (itemsToBake.length === 0) {
      exitMarkupMode();
      return;
    }

    setBusy(true);
    setMarkupError(null);
    try {
      const img = imgRef.current;
      const natW = img.naturalWidth || imgDims?.w || img.width;
      const natH = img.naturalHeight || imgDims?.h || img.height;
      const canvas = document.createElement('canvas');
      canvas.width = natW;
      canvas.height = natH;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error('Unable to initialize canvas for markup save.');
      ctx.imageSmoothingEnabled = true;
      ctx.imageSmoothingQuality = 'high';
      ctx.drawImage(img, 0, 0, natW, natH);

      const bakeBaseDim = Math.max(600, Math.min(natW, natH));
      for (const item of itemsToBake) {
        renderMarkupItemToCanvas(ctx, item, bakeBaseDim);
      }

      const annotatedDataUrl = canvas.toDataURL('image/png');
      await onSaveMarkupImage(annotatedDataUrl);
      exitMarkupMode();
    } catch (err) {
      setMarkupError(err instanceof Error ? err.message : 'Unable to save screenshot markup.');
    } finally {
      setBusy(false);
    }
  };

  const handleSaveCaption = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try {
      await onSaveCaption(captionDraft.trim());
      setEditingCaption(false);
    } finally {
      setBusy(false);
    }
  };

  const handleRemove = async () => {
    setBusy(true);
    try {
      await onRemove();
      onClose();
    } finally {
      setBusy(false);
    }
  };

  const isBefore = slot === 'before';
  const zoomPercent = Math.round(view.zoom * 100);
  const isTransformed =
    Math.abs(view.zoom - 1) >= 0.01 || Math.abs(view.x) >= 1 || Math.abs(view.y) >= 1;
  const allLiveMarkups = activeMarkup ? [...markupItems, activeMarkup] : markupItems;
  const selectedMarkupItem = selectedMarkupId
    ? markupItems.find((item) => item.id === selectedMarkupId) ?? null
    : null;
  const activeDisplayColor = pendingText?.color ?? selectedMarkupItem?.color ?? markupColor;
  const activeDisplaySize = pendingText?.size ?? selectedMarkupItem?.size ?? markupSize;
  const handleRadius = Math.max(4.5, Math.min(18, baseDim * 0.0082)) / Math.max(0.55, view.zoom);
  const selectionStroke = Math.max(1.2, baseDim * 0.0022) / Math.max(0.55, view.zoom);

  const renderSvgMarkupItem = (item: MarkupItem, isDraft: boolean) => {
    if (pendingText?.editingItemId === item.id) return null;

    const isSelected = !isDraft && selectedMarkupId === item.id;
    const interactive = !isDraft && markupMode && !spacePressed && (markupTool === 'select' || isSelected);
    const hitStrokeMin = Math.max(16, baseDim * 0.022) / Math.max(0.6, view.zoom);

    const commonGroupProps = {
      onMouseDown: interactive ? (e: React.MouseEvent<SVGGElement>) => startMoveMarkupItem(item, e) : undefined,
      onDoubleClick:
        interactive && item.kind === 'text'
          ? (e: React.MouseEvent<SVGGElement>) => openInlineTextEdit(item, e)
          : undefined,
      style: interactive ? ({ cursor: 'move' } as React.CSSProperties) : undefined,
      pointerEvents: interactive ? ('auto' as const) : ('none' as const),
    };

    if (item.kind === 'pen' || item.kind === 'highlighter') {
      const isHi = item.kind === 'highlighter';
      const sw = resolveMarkupStrokeWidth(item.size, baseDim, isHi);
      const pts =
        item.points.length === 1
          ? `${item.points[0].x},${item.points[0].y} ${item.points[0].x + 0.1},${item.points[0].y + 0.1}`
          : item.points.map((p) => `${p.x},${p.y}`).join(' ');
      return (
        <g key={item.id} {...commonGroupProps}>
          {interactive && (
            <polyline
              points={pts}
              fill="none"
              stroke="transparent"
              strokeWidth={Math.max(sw * 1.8, hitStrokeMin)}
              strokeLinecap="round"
              strokeLinejoin="round"
            />
          )}
          <polyline
            points={pts}
            fill="none"
            stroke={item.color}
            strokeWidth={sw}
            strokeLinecap="round"
            strokeLinejoin="round"
            opacity={isHi ? 0.36 : 1}
          />
        </g>
      );
    }

    if (item.kind === 'arrow') {
      const dx = item.end.x - item.start.x;
      const dy = item.end.y - item.start.y;
      if (Math.hypot(dx, dy) < 2) return null;
      const sw = resolveMarkupStrokeWidth(item.size, baseDim, false);
      const [tip, left, right] = computeArrowHeadPoints(item.start, item.end, sw);
      const angle = Math.atan2(dy, dx);
      const shaftEndX = tip.x - Math.cos(angle) * (sw * 2.2);
      const shaftEndY = tip.y - Math.sin(angle) * (sw * 2.2);
      return (
        <g key={item.id} {...commonGroupProps}>
          {interactive && (
            <line
              x1={item.start.x}
              y1={item.start.y}
              x2={item.end.x}
              y2={item.end.y}
              stroke="transparent"
              strokeWidth={Math.max(sw * 3, hitStrokeMin)}
              strokeLinecap="round"
            />
          )}
          <line
            x1={item.start.x}
            y1={item.start.y}
            x2={shaftEndX}
            y2={shaftEndY}
            stroke={item.color}
            strokeWidth={sw}
            strokeLinecap="round"
          />
          <polygon
            points={`${tip.x},${tip.y} ${left.x},${left.y} ${right.x},${right.y}`}
            fill={item.color}
          />
        </g>
      );
    }

    if (item.kind === 'rect') {
      const rx = Math.min(item.start.x, item.end.x);
      const ry = Math.min(item.start.y, item.end.y);
      const rw = Math.abs(item.end.x - item.start.x);
      const rh = Math.abs(item.end.y - item.start.y);
      if (rw < 2 && rh < 2) return null;
      const sw = resolveMarkupStrokeWidth(item.size, baseDim, false);
      return (
        <g key={item.id} {...commonGroupProps}>
          {interactive && (
            <rect
              x={rx}
              y={ry}
              width={rw}
              height={rh}
              fill="transparent"
              stroke="transparent"
              strokeWidth={Math.max(sw * 3, hitStrokeMin)}
            />
          )}
          <rect
            x={rx}
            y={ry}
            width={rw}
            height={rh}
            fill="none"
            stroke={item.color}
            strokeWidth={sw}
            strokeLinejoin="round"
          />
        </g>
      );
    }

    if (item.kind === 'circle') {
      const cx = (item.start.x + item.end.x) / 2;
      const cy = (item.start.y + item.end.y) / 2;
      const rx = Math.abs(item.end.x - item.start.x) / 2;
      const ry = Math.abs(item.end.y - item.start.y) / 2;
      if (rx < 2 && ry < 2) return null;
      const sw = resolveMarkupStrokeWidth(item.size, baseDim, false);
      return (
        <g key={item.id} {...commonGroupProps}>
          {interactive && (
            <ellipse
              cx={cx}
              cy={cy}
              rx={Math.max(1, rx)}
              ry={Math.max(1, ry)}
              fill="transparent"
              stroke="transparent"
              strokeWidth={Math.max(sw * 3, hitStrokeMin)}
            />
          )}
          <ellipse
            cx={cx}
            cy={cy}
            rx={Math.max(1, rx)}
            ry={Math.max(1, ry)}
            fill="none"
            stroke={item.color}
            strokeWidth={sw}
          />
        </g>
      );
    }

    if (item.kind === 'text' && item.text.trim()) {
      const fontSize = resolveMarkupFontSize(item.size, baseDim, item.scale ?? 1);
      const { lines, lineHeight, padX, padY, boxW, boxH, radius } = measureMarkupTextBox(
        item.text,
        fontSize
      );
      return (
        <g key={item.id} {...commonGroupProps}>
          <rect
            x={item.x}
            y={item.y}
            width={boxW}
            height={boxH}
            rx={radius}
            fill="rgba(11, 15, 20, 0.84)"
            stroke={item.color}
            strokeWidth={Math.max(1.5, fontSize * 0.08)}
          />
          <text
            x={item.x + padX}
            y={item.y + padY + fontSize * 0.92}
            fill={item.color}
            fontSize={fontSize}
            fontWeight={600}
            fontFamily={MARKUP_FONT_FAMILY}
            style={{ whiteSpace: 'pre' }}
          >
            {lines.map((line, idx) => (
              <tspan
                key={idx}
                x={item.x + padX}
                dy={idx === 0 ? 0 : lineHeight}
              >
                {line || ' '}
              </tspan>
            ))}
          </text>
        </g>
      );
    }

    return null;
  };

  const renderSelectionOverlay = () => {
    if (!markupMode || spacePressed || !selectedMarkupItem || activeMarkup) return null;
    if (pendingText?.editingItemId === selectedMarkupItem.id) return null;

    if (selectedMarkupItem.kind === 'arrow') {
      return (
        <g>
          <line
            x1={selectedMarkupItem.start.x}
            y1={selectedMarkupItem.start.y}
            x2={selectedMarkupItem.end.x}
            y2={selectedMarkupItem.end.y}
            stroke="#42D5F5"
            strokeWidth={selectionStroke}
            strokeDasharray={`${selectionStroke * 4} ${selectionStroke * 3}`}
            pointerEvents="none"
          />
          {(
            [
              { id: 'start' as const, pt: selectedMarkupItem.start },
              { id: 'end' as const, pt: selectedMarkupItem.end },
            ] as const
          ).map((ep) => (
            <g
              key={ep.id}
              onMouseDown={(e) => startScaleMarkupItem(selectedMarkupItem, ep.id, e)}
              style={{ cursor: 'grab' }}
              pointerEvents="auto"
            >
              <circle
                cx={ep.pt.x}
                cy={ep.pt.y}
                r={handleRadius * 1.9}
                fill="transparent"
              />
              <circle
                cx={ep.pt.x}
                cy={ep.pt.y}
                r={handleRadius}
                fill="#0B0F14"
                stroke="#42D5F5"
                strokeWidth={selectionStroke * 1.4}
              />
            </g>
          ))}
        </g>
      );
    }

    const bounds = getMarkupBounds(selectedMarkupItem, baseDim);
    const pad = selectionStroke * 3;
    const bx = bounds.x - pad;
    const by = bounds.y - pad;
    const bw = bounds.width + pad * 2;
    const bh = bounds.height + pad * 2;

    const corners: ReadonlyArray<{
      id: Exclude<MarkupHandle, 'start' | 'end'>;
      x: number;
      y: number;
      cursor: string;
    }> = [
      { id: 'nw', x: bx, y: by, cursor: 'nwse-resize' },
      { id: 'ne', x: bx + bw, y: by, cursor: 'nesw-resize' },
      { id: 'sw', x: bx, y: by + bh, cursor: 'nesw-resize' },
      { id: 'se', x: bx + bw, y: by + bh, cursor: 'nwse-resize' },
    ];

    const handleSize = handleRadius * 1.85;

    return (
      <g>
        <rect
          x={bx}
          y={by}
          width={bw}
          height={bh}
          fill="none"
          stroke="#42D5F5"
          strokeWidth={selectionStroke}
          strokeDasharray={`${selectionStroke * 4} ${selectionStroke * 3}`}
          pointerEvents="none"
        />
        {corners.map((c) => (
          <g
            key={c.id}
            onMouseDown={(e) => startScaleMarkupItem(selectedMarkupItem, c.id, e)}
            style={{ cursor: c.cursor }}
            pointerEvents="auto"
          >
            <rect
              x={c.x - handleSize}
              y={c.y - handleSize}
              width={handleSize * 2}
              height={handleSize * 2}
              fill="transparent"
            />
            <rect
              x={c.x - handleSize / 2}
              y={c.y - handleSize / 2}
              width={handleSize}
              height={handleSize}
              rx={selectionStroke * 1.2}
              fill="#0B0F14"
              stroke="#42D5F5"
              strokeWidth={selectionStroke * 1.4}
            />
          </g>
        ))}
      </g>
    );
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/92 backdrop-blur-xs p-2 sm:p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !markupMode) onClose();
      }}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="w-[96vw] h-[95vh] rounded-xl border border-slate-700/90 bg-[#0F131C] text-slate-100 shadow-2xl shadow-black/80 flex flex-col overflow-hidden">
        {/* Compact Header */}
        <div className="flex flex-wrap items-center justify-between gap-2.5 px-4 py-2.5 border-b border-white/[0.08] bg-[#121722] shrink-0">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className={`text-[12px] font-semibold tracking-wide uppercase ${
                  isBefore ? 'text-amber-300' : 'text-emerald-300'
                }`}
              >
                {isBefore ? 'Before Change' : 'After Change'}
              </span>
              <span className="text-slate-600" aria-hidden="true">·</span>
              <span className="text-[14px] font-semibold text-slate-100 truncate max-w-[420px]">
                {titleOverride || task.title}
              </span>
            </div>
            <div className="mt-0.5 text-[11.5px] text-slate-400 font-mono tabular-nums truncate max-w-[520px]">
              {capturedAt ? formatCaptureTimestamp(capturedAt) : 'Timestamp unavailable'} · {imagePath}
            </div>
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            {dataUrl && (
              <div className="inline-flex items-center rounded-lg border border-slate-700 bg-slate-900/90 p-0.5 mr-1">
                <button
                  type="button"
                  onClick={() => zoomAtPoint(1 / 1.25)}
                  disabled={view.zoom <= LIGHTBOX_MIN_ZOOM + 0.001}
                  title="Zoom out (-)"
                  aria-label="Zoom out"
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition-colors"
                >
                  <ZoomOut className="w-3.5 h-3.5" />
                </button>
                <button
                  type="button"
                  onClick={resetView}
                  title="Reset zoom and position (0)"
                  className="h-7 px-2 min-w-[54px] text-center font-mono tabular-nums text-[12px] font-medium text-slate-200 hover:text-white hover:bg-slate-800 rounded-md transition-colors"
                >
                  {zoomPercent}%
                </button>
                <button
                  type="button"
                  onClick={() => zoomAtPoint(1.25)}
                  disabled={view.zoom >= LIGHTBOX_MAX_ZOOM - 0.001}
                  title="Zoom in (+)"
                  aria-label="Zoom in"
                  className="h-7 w-7 inline-flex items-center justify-center rounded-md text-slate-300 hover:text-white hover:bg-slate-800 disabled:opacity-40 transition-colors"
                >
                  <ZoomIn className="w-3.5 h-3.5" />
                </button>
                {isTransformed && (
                  <button
                    type="button"
                    onClick={resetView}
                    title="Fit to screen (0)"
                    aria-label="Reset view to fit screen"
                    className="h-7 px-2 ml-0.5 inline-flex items-center gap-1 rounded-md text-[11.5px] font-medium text-blue-300 hover:text-blue-200 hover:bg-slate-800 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Fit</span>
                  </button>
                )}
              </div>
            )}

            {dataUrl && onSaveMarkupImage && (
              <button
                type="button"
                disabled={busy}
                onClick={() => {
                  if (markupMode) {
                    exitMarkupMode();
                  } else {
                    const el = imgRef.current;
                    if (el && el.naturalWidth > 0 && el.naturalHeight > 0) {
                      setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
                    }
                    setMarkupError(null);
                    setMarkupMode(true);
                  }
                }}
                className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border text-[12.5px] font-medium transition-colors whitespace-nowrap ${
                  markupMode
                    ? 'border-[#42D5F5]/75 bg-[#42D5F5]/20 text-[#42D5F5]'
                    : 'border-slate-700 bg-slate-900 hover:bg-slate-800 text-slate-200'
                }`}
              >
                <PenTool className="w-3.5 h-3.5" />
                <span>{markupMode ? 'Markup On' : 'Markup'}</span>
              </button>
            )}

            <button
              type="button"
              onClick={onRecapture}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12.5px] font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Recapture</span>
            </button>
            <button
              type="button"
              onClick={() => setEditingCaption((v) => !v)}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12.5px] font-medium text-slate-200 transition-colors whitespace-nowrap"
            >
              <Pencil className="w-3.5 h-3.5" />
              <span>Edit Caption</span>
            </button>
            <button
              type="button"
              disabled={busy}
              onClick={() => void handleRemove()}
              className="h-8 px-3 inline-flex items-center gap-1.5 rounded-lg border border-red-500/35 bg-red-950/40 hover:bg-red-900/50 text-[12.5px] font-medium text-red-300 transition-colors whitespace-nowrap disabled:opacity-50"
            >
              <Trash2 className="w-3.5 h-3.5" />
              <span>Remove</span>
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close full image preview"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Simple Markup Toolbar (shown only when user activates Markup) */}
        {markupMode && dataUrl && (
          <div className="px-4 py-2 border-b border-white/[0.08] bg-[#151E28] flex flex-wrap items-center justify-between gap-2.5 shrink-0">
            <div className="flex flex-wrap items-center gap-2">
              {/* Select & Drawing Tools */}
              <div className="inline-flex items-center gap-0.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] p-0.5">
                {(
                  [
                    { id: 'select', label: 'Select', title: 'Select / Move / Scale (V)', icon: MousePointer2 },
                    { id: 'arrow', label: 'Arrow', title: 'Arrow', icon: ArrowUpRight },
                    { id: 'rect', label: 'Box', title: 'Box', icon: Square },
                    { id: 'circle', label: 'Circle', title: 'Circle', icon: Circle },
                    { id: 'pen', label: 'Pen', title: 'Pen', icon: Pencil },
                    { id: 'highlighter', label: 'Highlight', title: 'Highlight', icon: Highlighter },
                    { id: 'text', label: 'Text', title: 'Text', icon: Type },
                  ] as const
                ).map((tool) => {
                  const Icon = tool.icon;
                  const active = markupTool === tool.id;
                  return (
                    <button
                      key={tool.id}
                      type="button"
                      onClick={() => {
                        if (pendingText) commitPendingText();
                        setMarkupTool(tool.id);
                      }}
                      title={tool.title}
                      className={`h-7 px-2 rounded-[3px] text-[11.5px] font-medium inline-flex items-center gap-1 transition-colors ${
                        active
                          ? 'bg-[#42D5F5]/20 text-[#42D5F5] border border-[#42D5F5]/60'
                          : 'border border-transparent text-[#9BB0C6] hover:text-[#F0F5FA] hover:bg-[#151E28]'
                      }`}
                    >
                      <Icon className="w-3.5 h-3.5 shrink-0" />
                      <span className="hidden md:inline">{tool.label}</span>
                    </button>
                  );
                })}
              </div>

              {/* Color Swatches (live-updates selected markup) */}
              <div
                className="inline-flex items-center gap-1 rounded-[4px] border border-[#293746] bg-[#0B0F14] px-1.5 h-8"
                title={selectedMarkupItem ? 'Change selected markup color' : 'Markup color'}
              >
                {MARKUP_COLORS.map((c) => {
                  const active = activeDisplayColor === c.value;
                  return (
                    <button
                      key={c.id}
                      type="button"
                      onClick={() => handleSelectColor(c.value)}
                      title={selectedMarkupItem ? `Set color: ${c.label}` : c.label}
                      aria-label={`Markup color ${c.label}`}
                      className={`w-4.5 h-4.5 rounded-full border transition-transform ${
                        active
                          ? 'border-white scale-115 ring-1 ring-[#42D5F5]'
                          : 'border-white/25 hover:scale-110'
                      }`}
                      style={{ backgroundColor: c.value }}
                    />
                  );
                })}
              </div>

              {/* Stroke / Text Size (live-updates selected markup) */}
              <div
                className="inline-flex items-center gap-0.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] p-0.5"
                title={selectedMarkupItem ? 'Change selected markup size' : 'Stroke / text size'}
              >
                {MARKUP_SIZES.map((s) => {
                  const active = activeDisplaySize === s.id;
                  return (
                    <button
                      key={s.id}
                      type="button"
                      onClick={() => handleSelectSize(s.id)}
                      title={selectedMarkupItem ? `Set size ${s.label}` : `Size ${s.label}`}
                      className={`h-7 w-7 rounded-[3px] font-mono text-[11px] font-semibold transition-colors ${
                        active
                          ? 'bg-[#42D5F5]/20 text-[#42D5F5] border border-[#42D5F5]/60'
                          : 'border border-transparent text-[#9BB0C6] hover:text-[#F0F5FA] hover:bg-[#151E28]'
                      }`}
                    >
                      {s.label}
                    </button>
                  );
                })}
              </div>

              {/* Selected Item Quick Actions (Duplicate / Delete) */}
              {selectedMarkupItem && (
                <div className="inline-flex items-center gap-0.5 rounded-[4px] border border-[#42D5F5]/40 bg-[#0B0F14] p-0.5">
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDuplicateSelectedMarkup}
                    title="Duplicate selected markup (Ctrl+D)"
                    className="h-7 px-2 rounded-[3px] text-[11.5px] font-medium text-[#CBD5E1] hover:text-[#42D5F5] hover:bg-[#151E28] inline-flex items-center gap-1 transition-colors"
                  >
                    <Copy className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Duplicate</span>
                  </button>
                  <button
                    type="button"
                    disabled={busy}
                    onClick={handleDeleteSelectedMarkup}
                    title="Delete selected markup (Del)"
                    className="h-7 px-2 rounded-[3px] text-[11.5px] font-medium text-red-300 hover:text-red-200 hover:bg-red-950/60 inline-flex items-center gap-1 transition-colors"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                    <span className="hidden lg:inline">Delete</span>
                  </button>
                </div>
              )}
            </div>

            {/* Undo / Clear / Cancel / Save */}
            <div className="flex items-center gap-1.5">
              {markupError && (
                <span className="text-[11.5px] text-red-400 mr-1">{markupError}</span>
              )}
              <button
                type="button"
                disabled={markupUndoStack.length === 0 || busy}
                onClick={handleUndoMarkup}
                title="Undo last markup change (Ctrl+Z)"
                className="h-7 px-2 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#CBD5E1] hover:text-white hover:border-[#42D5F5]/50 inline-flex items-center gap-1 disabled:opacity-35 transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
                <span>Undo</span>
              </button>
              <button
                type="button"
                disabled={markupItems.length === 0 || busy}
                onClick={() => {
                  pushUndoSnapshot(markupItemsRef.current);
                  setMarkupItems([]);
                  markupItemsRef.current = [];
                  setSelectedMarkupId(null);
                  setPendingText(null);
                }}
                title="Clear all unsaved markups"
                className="h-7 px-2 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#CBD5E1] hover:text-white hover:border-[#42D5F5]/50 inline-flex items-center gap-1 disabled:opacity-35 transition-colors"
              >
                <Eraser className="w-3.5 h-3.5" />
                <span>Clear</span>
              </button>
              <button
                type="button"
                disabled={busy}
                onClick={exitMarkupMode}
                className="h-7 px-2.5 rounded-[4px] border border-[#293746] bg-[#111821] text-[11.5px] font-medium text-[#9BB0C6] hover:text-white transition-colors"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={busy || (markupItems.length === 0 && !pendingText?.value.trim())}
                onClick={() => void handleSaveMarkup()}
                className="h-7 px-3 rounded-[4px] bg-[#42D5F5]/20 border border-[#42D5F5]/75 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[11.5px] font-semibold inline-flex items-center gap-1 disabled:opacity-40 transition-colors"
              >
                <Check className="w-3.5 h-3.5" />
                <span>{busy ? 'Saving...' : 'Save Markup'}</span>
              </button>
            </div>
          </div>
        )}

        {/* Interactive Almost-Fullscreen Image Stage (Wheel Zoom + Pan + Live Markup Overlay) */}
        <div
          ref={viewportRef}
          onMouseDown={handleStageMouseDown}
          onDoubleClick={handleStageDoubleClick}
          className={`relative flex-1 min-h-0 overflow-hidden bg-slate-950 select-none flex items-center justify-center ${
            dataUrl
              ? markupMode && !spacePressed
                ? markupTool === 'select'
                  ? 'cursor-default'
                  : markupTool === 'text'
                    ? 'cursor-text'
                    : 'cursor-crosshair'
                : isPanning
                  ? 'cursor-grabbing'
                  : 'cursor-grab'
              : ''
          }`}
        >
          {dataUrl ? (
            <>
              <div
                className="w-full h-full p-2 sm:p-3 flex items-center justify-center pointer-events-none"
                style={{
                  transform: `translate3d(${view.x}px, ${view.y}px, 0) scale(${view.zoom})`,
                  transformOrigin: 'center center',
                  willChange: 'transform',
                }}
              >
                <div className="relative inline-flex items-center justify-center max-w-full max-h-full">
                  <img
                    ref={imgRef}
                    src={dataUrl}
                    alt={`${isBefore ? 'Before' : 'After'} capture for ${task.title}`}
                    referrerPolicy="no-referrer"
                    draggable={false}
                    onLoad={(e) => {
                      const el = e.currentTarget;
                      if (el.naturalWidth > 0 && el.naturalHeight > 0) {
                        setImgDims({ w: el.naturalWidth, h: el.naturalHeight });
                      }
                    }}
                    className={`block w-auto h-auto max-w-full ${
                      markupMode ? 'max-h-[calc(95vh-176px)]' : 'max-h-[calc(95vh-132px)]'
                    } rounded-sm border border-white/[0.08] shadow-2xl shadow-black/60 select-none`}
                  />

                  {markupMode && imgDims && (
                    <svg
                      ref={markupSvgRef}
                      viewBox={`0 0 ${imgDims.w} ${imgDims.h}`}
                      onMouseDown={handleMarkupOverlayMouseDown}
                      className={`absolute inset-0 w-full h-full pointer-events-auto ${
                        spacePressed
                          ? isPanning
                            ? 'cursor-grabbing'
                            : 'cursor-grab'
                          : markupTool === 'select'
                            ? 'cursor-default'
                            : markupTool === 'text'
                              ? 'cursor-text'
                              : 'cursor-crosshair'
                      }`}
                    >
                      {allLiveMarkups.map((item) =>
                        renderSvgMarkupItem(item, activeMarkup?.id === item.id)
                      )}
                      {renderSelectionOverlay()}
                    </svg>
                  )}

                  {markupMode && pendingText && imgDims && (
                    <div
                      onMouseDown={(e) => e.stopPropagation()}
                      style={{
                        left: `${(pendingText.x / imgDims.w) * 100}%`,
                        top: `${(pendingText.y / imgDims.h) * 100}%`,
                      }}
                      className="absolute z-20 pointer-events-auto"
                    >
                      <form
                        onSubmit={(e) => {
                          e.preventDefault();
                          commitPendingText();
                        }}
                        className="flex flex-col gap-1 p-1.5 rounded-[4px] bg-[#0B0F14]/95 border border-[#42D5F5] shadow-lg"
                      >
                        <textarea
                          ref={textInputRef}
                          rows={Math.max(2, Math.min(8, pendingText.value.split(/\r?\n/).length))}
                          value={pendingText.value}
                          maxLength={1000}
                          onChange={(e) =>
                            setPendingText((prev) =>
                              prev ? { ...prev, value: e.target.value } : prev
                            )
                          }
                          onKeyDown={(e) => {
                            if (e.key === 'Escape') {
                              e.preventDefault();
                              e.stopPropagation();
                              setPendingText(null);
                            } else if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                              e.preventDefault();
                              e.stopPropagation();
                              commitPendingText();
                            }
                          }}
                          placeholder="Note text... (Enter = new line)"
                          style={{ color: pendingText.color ?? markupColor }}
                          className="w-56 min-h-[44px] max-h-48 px-1.5 py-1 bg-transparent text-[12.5px] leading-[1.35] font-semibold placeholder:text-slate-500 resize focus:outline-none"
                        />
                        <div className="flex items-center justify-between gap-2 px-1">
                          <span className="text-[10px] font-mono text-slate-400">
                            Ctrl+Enter to save
                          </span>
                          <div className="flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() => setPendingText(null)}
                              className="h-6 px-1.5 rounded-[3px] text-slate-400 hover:text-slate-200 text-[11px] font-medium"
                            >
                              Cancel
                            </button>
                            <button
                              type="submit"
                              title="Place note (Ctrl+Enter)"
                              className="h-6 px-2 rounded-[3px] bg-[#42D5F5]/20 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[11px] font-semibold"
                            >
                              OK
                            </button>
                          </div>
                        </div>
                      </form>
                    </div>
                  )}
                </div>
              </div>

              {/* Subtle Interaction Hint */}
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="pointer-events-none absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-slate-950/80 border border-white/10 text-[11px] text-slate-400 backdrop-blur-xs"
              >
                {markupMode
                  ? selectedMarkupItem
                    ? 'Drag to move · Drag handles to scale · Double-click text to edit · Arrow keys to nudge · Del to delete'
                    : 'Draw or press V to Select · Space + Drag to pan · Scroll to zoom · Ctrl+Z to undo'
                  : `Scroll to zoom · Drag to pan · Double-click to ${isTransformed ? 'reset' : 'zoom'}`}
              </div>
            </>
          ) : (
            <div className="py-12 text-center space-y-2 text-slate-400">
              <ImageOff className="w-8 h-8 mx-auto text-slate-500" />
              <p className="text-sm font-medium text-slate-300">Capture file not found on this device</p>
              <p className="text-[12px] font-mono text-slate-500">{imagePath}</p>
            </div>
          )}
        </div>

        {/* Compact Caption Bar / Inline Editor */}
        <div className="px-4 py-2.5 border-t border-white/[0.08] bg-[#121722] shrink-0">
          {editingCaption ? (
            <form onSubmit={(e) => void handleSaveCaption(e)} className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
                value={captionDraft}
                onChange={(e) => setCaptionDraft(e.target.value)}
                placeholder={
                  isBefore
                    ? 'Before: describe existing issue or condition...'
                    : 'After: describe completed fix or verification...'
                }
                autoFocus
                className="flex-1 min-w-[220px] h-9 px-3 text-sm rounded-lg border border-slate-700 bg-slate-950 text-slate-100 focus:outline-none focus:border-blue-500"
              />
              <button
                type="submit"
                disabled={busy}
                className="h-9 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium text-white whitespace-nowrap"
              >
                <Check className="w-3.5 h-3.5" />
                <span>Save Caption</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  setCaptionDraft(caption || '');
                  setEditingCaption(false);
                }}
                className="h-9 px-3 rounded-lg border border-slate-700 text-sm text-slate-300 hover:bg-slate-800 whitespace-nowrap"
              >
                Cancel
              </button>
            </form>
          ) : (
            <div className="flex items-center justify-between gap-3">
              <p className="text-[13px] text-slate-200 leading-snug truncate">
                {caption ? (
                  caption
                ) : (
                  <span className="text-slate-500 italic">No caption added yet. Click &ldquo;Edit Caption&rdquo; to add notes.</span>
                )}
              </p>
            </div>
          )}
        </div>
      </div>
    </div>,
    document.body
  );
}

interface TaskCaptureControlsProps {
  task: Task;
  subTask?: TaskSubItem;
  isActive?: boolean;
  variant?: 'inline' | 'modal';
  compact?: boolean;
}

export function TaskCaptureControls({
  task,
  subTask,
  isActive = false,
  variant = 'inline',
  compact = false,
}: TaskCaptureControlsProps) {
  const { settings, updateTaskCapture, updateSubTaskCapture } = useWorkspace();
  const backupDir = settings?.jsonBackupPath || '';
  const target = subTask ?? task;
  const displayTitle = subTask ? `${task.title} › ${subTask.title}` : task.title;

  const beforeThumb = useCaptureThumbnail(target.beforeImagePath, backupDir);
  const afterThumb = useCaptureThumbnail(target.afterImagePath, backupDir);

  const [captureModalSlot, setCaptureModalSlot] = useState<CaptureSlot | null>(null);
  const [lightboxSlot, setLightboxSlot] = useState<CaptureSlot | null>(null);
  const [inlineEditSlot, setInlineEditSlot] = useState<CaptureSlot | null>(null);
  const [inlineCaptionVal, setInlineCaptionVal] = useState('');

  const handleSaveCaption = async (slot: CaptureSlot, nextCaption: string) => {
    const patch =
      slot === 'before'
        ? { beforeCaption: nextCaption || null }
        : { afterCaption: nextCaption || null };
    if (subTask) {
      await updateSubTaskCapture(task.id, subTask.id, patch);
    } else {
      await updateTaskCapture(task.id, patch);
    }
  };

  const handleSaveMarkupImage = async (slot: CaptureSlot, annotatedDataUrl: string) => {
    const prevPath = slot === 'before' ? target.beforeImagePath : target.afterImagePath;
    const saved = await saveTaskCaptureImage({
      taskId: subTask ? `${task.id}_${subTask.id}` : task.id,
      slot,
      dataUrl: annotatedDataUrl,
      backupDir,
    });
    if (!saved.ok || !saved.relativePath) {
      throw new Error(saved.error || 'Unable to save marked-up screenshot.');
    }
    const nowIso = new Date().toISOString();
    const patch =
      slot === 'before'
        ? { beforeImagePath: saved.relativePath, beforeCapturedAt: nowIso }
        : { afterImagePath: saved.relativePath, afterCapturedAt: nowIso };
    if (subTask) {
      await updateSubTaskCapture(task.id, subTask.id, patch);
    } else {
      await updateTaskCapture(task.id, patch);
    }
    if (prevPath && prevPath !== saved.relativePath) {
      void deleteTaskCaptureFile(prevPath, backupDir);
    }
  };

  const handleRemoveCapture = async (slot: CaptureSlot) => {
    const pathToDelete = slot === 'before' ? target.beforeImagePath : target.afterImagePath;
    const patch =
      slot === 'before'
        ? {
            beforeImagePath: null,
            beforeCaption: null,
            beforeCapturedAt: null,
          }
        : {
            afterImagePath: null,
            afterCaption: null,
            afterCapturedAt: null,
          };
    if (subTask) {
      await updateSubTaskCapture(task.id, subTask.id, patch);
    } else {
      await updateTaskCapture(task.id, patch);
    }
    if (pathToDelete) {
      void deleteTaskCaptureFile(pathToDelete, backupDir);
    }
  };

  const openCaptureModal = (slot: CaptureSlot, e?: React.MouseEvent) => {
    e?.stopPropagation();
    setLightboxSlot(null);
    setCaptureModalSlot(slot);
  };

  const hasBefore = Boolean(target.beforeImagePath);
  const hasAfter = Boolean(target.afterImagePath);

  if (variant === 'modal') {
    const renderSlotCard = (
      slot: CaptureSlot,
      label: string,
      imagePath: string | undefined,
      caption: string | undefined,
      capturedAt: string | undefined,
      thumb: { dataUrl: string | null; loading: boolean }
    ) => {
      const isBefore = slot === 'before';
      const isEditingThis = inlineEditSlot === slot;

      return (
        <div className="rounded-[4px] border border-slate-200 dark:border-[#293746] bg-white dark:bg-[#151E28] overflow-hidden flex flex-col">
          <div className="px-3 py-2 border-b border-slate-200 dark:border-[#293746] flex items-center justify-between gap-2 bg-slate-50 dark:bg-[#111821]">
            <div className="min-w-0">
              <span
                className={`text-[11px] font-mono font-semibold uppercase tracking-[0.12em] ${
                  isBefore
                    ? 'text-amber-600 dark:text-[#F5B942]'
                    : 'text-emerald-600 dark:text-[#34D399]'
                }`}
              >
                {label}
              </span>
              {capturedAt && (
                <span className="ml-2 text-[11px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                  {formatCaptureTimestamp(capturedAt)}
                </span>
              )}
            </div>
            <button
              type="button"
              onClick={(e) => openCaptureModal(slot, e)}
              className="h-7 px-2.5 inline-flex items-center gap-1.5 rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#151E28] hover:border-sky-500/60 dark:hover:border-[#42D5F5]/60 text-[11.5px] font-medium text-slate-700 dark:text-[#CBD5E1] hover:text-sky-700 dark:hover:text-[#42D5F5] transition-colors whitespace-nowrap"
            >
              <Camera className="w-3 h-3" />
              <span>{imagePath ? 'Recapture' : `Capture ${isBefore ? 'Before' : 'After'}`}</span>
            </button>
          </div>

          {imagePath ? (
            <>
              <button
                type="button"
                onClick={() => setLightboxSlot(slot)}
                className="group relative aspect-video w-full bg-slate-100 dark:bg-[#0B0F14] overflow-hidden flex items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500 dark:focus-visible:ring-[#42D5F5]"
                title="Click to view full resolution"
              >
                {thumb.dataUrl ? (
                  <img
                    src={thumb.dataUrl}
                    alt={`${label} for ${task.title}`}
                    referrerPolicy="no-referrer"
                    className="w-full h-full object-contain group-hover:scale-[1.02] transition-transform duration-150"
                  />
                ) : (
                  <div className="flex flex-col items-center justify-center gap-1.5 text-slate-500 dark:text-[#64748B] text-xs p-4">
                    <ImageOff className="w-5 h-5" />
                    <span>{thumb.loading ? 'Loading preview...' : 'Image file unavailable'}</span>
                  </div>
                )}
                <span className="absolute bottom-2 right-2 px-2 py-1 rounded-[4px] bg-slate-900/85 dark:bg-[#0B0F14]/90 border border-white/15 text-[11px] font-mono font-medium text-white inline-flex items-center gap-1 opacity-0 group-hover:opacity-100 transition-opacity">
                  <Expand className="w-3 h-3" />
                  <span>View Full</span>
                </span>
              </button>

              <div className="p-3 border-t border-slate-200 dark:border-[#293746] space-y-2">
                {isEditingThis ? (
                  <div className="flex items-center gap-1.5">
                    <input
                      type="text"
                      maxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
                      value={inlineCaptionVal}
                      onChange={(e) => setInlineCaptionVal(e.target.value)}
                      placeholder="Add caption..."
                      autoFocus
                      className="flex-1 min-w-0 h-8 px-2.5 text-[12.5px] rounded-[4px] border border-slate-300 dark:border-[#293746] bg-white dark:bg-[#111821] text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 dark:placeholder:text-[#64748B] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                    />
                    <button
                      type="button"
                      onClick={async () => {
                        await handleSaveCaption(slot, inlineCaptionVal.trim());
                        setInlineEditSlot(null);
                      }}
                      className="h-8 px-2.5 rounded-[4px] bg-sky-600 dark:bg-[#42D5F5] hover:bg-sky-700 dark:hover:bg-[#6BE0FA] text-xs font-semibold text-white dark:text-[#0B0F14]"
                    >
                      Save
                    </button>
                    <button
                      type="button"
                      onClick={() => setInlineEditSlot(null)}
                      className="h-8 px-2 rounded-[4px] border border-slate-300 dark:border-[#293746] text-xs text-slate-600 dark:text-[#CBD5E1] hover:bg-slate-100 dark:hover:bg-[#111821]"
                    >
                      Cancel
                    </button>
                  </div>
                ) : (
                  <p className="text-[12.5px] text-slate-700 dark:text-[#CBD5E1] leading-snug break-words">
                    {caption || (
                      <span className="text-slate-400 dark:text-[#64748B] italic">No caption</span>
                    )}
                  </p>
                )}

                <div className="flex flex-wrap items-center gap-2 text-[11.5px]">
                  <button
                    type="button"
                    onClick={() => setLightboxSlot(slot)}
                    className="inline-flex items-center gap-1 text-sky-600 dark:text-[#42D5F5] hover:text-sky-700 dark:hover:text-[#6BE0FA] font-medium"
                  >
                    <Expand className="w-3 h-3" />
                    <span>View Full</span>
                  </button>
                  <span className="text-slate-300 dark:text-[#293746]" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => {
                      setInlineCaptionVal(caption || '');
                      setInlineEditSlot(slot);
                    }}
                    className="inline-flex items-center gap-1 text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-white"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Edit Caption</span>
                  </button>
                  <span className="text-slate-300 dark:text-[#293746]" aria-hidden="true">·</span>
                  <button
                    type="button"
                    onClick={() => void handleRemoveCapture(slot)}
                    className="inline-flex items-center gap-1 text-rose-600 dark:text-[#F87171] hover:text-rose-700 dark:hover:text-rose-300"
                  >
                    <Trash2 className="w-3 h-3" />
                    <span>Remove</span>
                  </button>
                </div>
              </div>
            </>
          ) : (
            <div className="py-7 px-4 text-center space-y-2">
              <p className="text-[12px] text-slate-500 dark:text-[#9BB0C6]">
                No {isBefore ? 'before' : 'after'} screenshot captured yet.
              </p>
              <button
                type="button"
                onClick={(e) => openCaptureModal(slot, e)}
                className={`h-8 px-3 inline-flex items-center gap-1.5 rounded-[4px] border text-[12px] font-semibold transition-colors ${
                  isBefore
                    ? 'border-amber-500/45 dark:border-[#F5B942]/45 bg-amber-500/10 text-amber-700 dark:text-[#F5B942] hover:bg-amber-500/20'
                    : 'border-emerald-500/45 dark:border-[#34D399]/45 bg-emerald-500/10 text-emerald-700 dark:text-[#34D399] hover:bg-emerald-500/20'
                }`}
              >
                <Camera className="w-3.5 h-3.5" />
                <span>Capture {isBefore ? 'Before' : 'After'}</span>
              </button>
            </div>
          )}
        </div>
      );
    };

    return (
      <div className="space-y-3" onClick={(e) => e.stopPropagation()}>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="text-[11.5px] font-mono font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9BB0C6]">
            Before &amp; After Screen Captures
          </div>
          <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
            Stored in captures/ folder · Ready for PDF Change Sheet
          </span>
        </div>
        <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
          {renderSlotCard(
            'before',
            'Before Change',
            target.beforeImagePath,
            target.beforeCaption,
            target.beforeCapturedAt,
            beforeThumb
          )}
          {renderSlotCard(
            'after',
            'After Change',
            target.afterImagePath,
            target.afterCaption,
            target.afterCapturedAt,
            afterThumb
          )}
        </div>

        {captureModalSlot && (
          <ScreenCaptureModal
            open
            task={task}
            subTask={subTask}
            slot={captureModalSlot}
            onClose={() => setCaptureModalSlot(null)}
          />
        )}

        {lightboxSlot && (
          <CaptureLightbox
            task={task}
            titleOverride={displayTitle}
            slot={lightboxSlot}
            imagePath={
              (lightboxSlot === 'before' ? target.beforeImagePath : target.afterImagePath) || ''
            }
            caption={lightboxSlot === 'before' ? target.beforeCaption : target.afterCaption}
            capturedAt={
              lightboxSlot === 'before' ? target.beforeCapturedAt : target.afterCapturedAt
            }
            dataUrl={lightboxSlot === 'before' ? beforeThumb.dataUrl : afterThumb.dataUrl}
            onClose={() => setLightboxSlot(null)}
            onRecapture={() => openCaptureModal(lightboxSlot)}
            onSaveCaption={(next) => handleSaveCaption(lightboxSlot, next)}
            onSaveMarkupImage={(nextDataUrl) => handleSaveMarkupImage(lightboxSlot, nextDataUrl)}
            onRemove={() => handleRemoveCapture(lightboxSlot)}
          />
        )}
      </div>
    );
  }

  // Inline compact variant inside To-Do list items (and sub-tasks)
  return (
    <div
      className={`${compact ? 'mt-1.5 gap-1.5' : 'mt-2 gap-2'} flex flex-wrap items-center`}
      onClick={(e) => e.stopPropagation()}
    >
      {/* Compact Capture Before & Capture After Action Buttons */}
      <button
        type="button"
        onClick={(e) => openCaptureModal('before', e)}
        title={hasBefore ? 'Recapture Before screenshot' : 'Capture Before screenshot'}
        className={`${compact ? 'h-6 px-1.5 text-[11px]' : 'h-6.5 px-2 text-[11.5px]'} inline-flex items-center gap-1 rounded-md border font-medium transition-colors whitespace-nowrap ${
          isActive
            ? 'border-amber-500/45 dark:border-cadence-warning/50 bg-amber-500/12 dark:bg-cadence-warning/12 text-amber-700 dark:text-cadence-warning hover:bg-amber-500/20'
            : hasBefore
              ? 'border-amber-500/30 dark:border-cadence-warning/35 bg-amber-500/[0.06] dark:bg-cadence-warning/[0.08] text-amber-700 dark:text-cadence-warning hover:bg-amber-500/15'
              : 'border-slate-200/90 dark:border-cadence-border bg-slate-50 dark:bg-cadence-panel text-slate-600 dark:text-cadence-muted hover:border-amber-500/45 dark:hover:border-cadence-warning/50 hover:text-amber-700 dark:hover:text-cadence-warning'
        }`}
      >
        <Camera className="w-3 h-3 shrink-0" />
        <span>{compact ? 'Before' : 'Capture Before'}</span>
      </button>

      <button
        type="button"
        onClick={(e) => openCaptureModal('after', e)}
        title={hasAfter ? 'Recapture After screenshot' : 'Capture After screenshot'}
        className={`${compact ? 'h-6 px-1.5 text-[11px]' : 'h-6.5 px-2 text-[11.5px]'} inline-flex items-center gap-1 rounded-md border font-medium transition-colors whitespace-nowrap ${
          isActive
            ? 'border-emerald-500/45 dark:border-cadence-success/50 bg-emerald-500/12 dark:bg-cadence-success/12 text-emerald-700 dark:text-cadence-success hover:bg-emerald-500/20'
            : hasAfter
              ? 'border-emerald-500/30 dark:border-cadence-success/35 bg-emerald-500/[0.06] dark:bg-cadence-success/[0.08] text-emerald-700 dark:text-cadence-success hover:bg-emerald-500/15'
              : 'border-slate-200/90 dark:border-cadence-border bg-slate-50 dark:bg-cadence-panel text-slate-600 dark:text-cadence-muted hover:border-emerald-500/45 dark:hover:border-cadence-success/50 hover:text-emerald-700 dark:hover:text-cadence-success'
        }`}
      >
        <Camera className="w-3 h-3 shrink-0" />
        <span>{compact ? 'After' : 'Capture After'}</span>
      </button>

      {/* Clickable Preview Thumbnails (Before & After) */}
      {hasBefore && (
        <div className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md border border-slate-200/90 dark:border-cadence-border bg-slate-50 dark:bg-cadence-panel">
          <button
            type="button"
            onClick={() => setLightboxSlot('before')}
            title={
              target.beforeCaption
                ? `Before: ${target.beforeCaption} (click to view full, edit caption, recapture, or remove)`
                : 'View Before capture'
            }
            className="inline-flex items-center gap-1.5 group focus-visible:outline-none"
          >
            <span className={`${compact ? 'w-9 h-6' : 'w-11 h-7'} rounded-xs overflow-hidden bg-slate-900 border border-white/10 flex items-center justify-center shrink-0`}>
              {beforeThumb.dataUrl ? (
                <img
                  src={beforeThumb.dataUrl}
                  alt={`Before thumbnail for ${displayTitle}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : (
                <ImageOff className="w-3 h-3 text-slate-500" />
              )}
            </span>
            <span className="text-[11px] font-medium text-amber-700 dark:text-cadence-warning whitespace-nowrap">
              Before
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleRemoveCapture('before')}
            aria-label="Remove Before capture"
            title="Remove Before capture"
            className="p-0.5 text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {hasAfter && (
        <div className="inline-flex items-center gap-1.5 pl-1 pr-1.5 py-0.5 rounded-md border border-slate-200/90 dark:border-cadence-border bg-slate-50 dark:bg-cadence-panel">
          <button
            type="button"
            onClick={() => setLightboxSlot('after')}
            title={
              target.afterCaption
                ? `After: ${target.afterCaption} (click to view full, edit caption, recapture, or remove)`
                : 'View After capture'
            }
            className="inline-flex items-center gap-1.5 group focus-visible:outline-none"
          >
            <span className={`${compact ? 'w-9 h-6' : 'w-11 h-7'} rounded-xs overflow-hidden bg-slate-900 border border-white/10 flex items-center justify-center shrink-0`}>
              {afterThumb.dataUrl ? (
                <img
                  src={afterThumb.dataUrl}
                  alt={`After thumbnail for ${displayTitle}`}
                  referrerPolicy="no-referrer"
                  className="w-full h-full object-cover group-hover:scale-105 transition-transform"
                />
              ) : (
                <ImageOff className="w-3 h-3 text-slate-500" />
              )}
            </span>
            <span className="text-[11px] font-medium text-emerald-700 dark:text-cadence-success whitespace-nowrap">
              After
            </span>
          </button>
          <button
            type="button"
            onClick={() => void handleRemoveCapture('after')}
            aria-label="Remove After capture"
            title="Remove After capture"
            className="p-0.5 text-slate-400 hover:text-red-500 dark:hover:text-red-400 transition-colors"
          >
            <X className="w-3 h-3" />
          </button>
        </div>
      )}

      {captureModalSlot && (
        <ScreenCaptureModal
          open
          task={task}
          subTask={subTask}
          slot={captureModalSlot}
          onClose={() => setCaptureModalSlot(null)}
        />
      )}

      {lightboxSlot && (
        <CaptureLightbox
          task={task}
          titleOverride={displayTitle}
          slot={lightboxSlot}
          imagePath={
            (lightboxSlot === 'before' ? target.beforeImagePath : target.afterImagePath) || ''
          }
          caption={lightboxSlot === 'before' ? target.beforeCaption : target.afterCaption}
          capturedAt={
            lightboxSlot === 'before' ? target.beforeCapturedAt : target.afterCapturedAt
          }
          dataUrl={lightboxSlot === 'before' ? beforeThumb.dataUrl : afterThumb.dataUrl}
          onClose={() => setLightboxSlot(null)}
          onRecapture={() => openCaptureModal(lightboxSlot)}
          onSaveCaption={(next) => handleSaveCaption(lightboxSlot, next)}
          onSaveMarkupImage={(nextDataUrl) => handleSaveMarkupImage(lightboxSlot, nextDataUrl)}
          onRemove={() => handleRemoveCapture(lightboxSlot)}
        />
      )}
    </div>
  );
}

interface TaskCaptureInspectorModalProps {
  task: Task;
  subTask?: TaskSubItem;
  onClose: () => void;
}

export function TaskCaptureInspectorModal({
  task,
  subTask,
  onClose,
}: TaskCaptureInspectorModalProps) {
  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        onClose();
      }
    };
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [onClose]);

  const titleLabel = subTask ? `${task.title} › ${subTask.title}` : task.title;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-[#0B0F14]/80 backdrop-blur-xs p-4 no-print"
      role="dialog"
      aria-modal="true"
      aria-label={`Inspect captures for ${titleLabel}`}
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
    >
      <div className="w-full max-w-4xl max-h-[90vh] overflow-y-auto rounded-[4px] border border-[#293746] bg-[#111821] text-[#F0F5FA] shadow-[0_24px_64px_-12px_rgba(0,0,0,0.85)]">
        <div className="px-5 py-3.5 border-b border-[#293746] bg-[#151E28] flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[10px] font-mono font-semibold uppercase tracking-[0.14em] text-[#42D5F5]">
              CAPTURE &amp; QA INSPECTOR
            </p>
            <h2 className="text-[14.5px] font-semibold text-[#F0F5FA] truncate mt-0.5">
              {titleLabel}
            </h2>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Close capture inspector"
            className="w-7 h-7 inline-flex items-center justify-center rounded-[4px] border border-transparent text-[#9BB0C6] hover:text-[#F0F5FA] hover:border-[#293746] hover:bg-[#0B0F14]/70 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
        <div className="p-5">
          <TaskCaptureControls task={task} subTask={subTask} variant="modal" />
        </div>
      </div>
    </div>,
    document.body
  );
}

interface TaskRowCaptureThumbsProps {
  task: Task;
  subTask?: TaskSubItem;
  orderedSubTasks?: TaskSubItem[];
  compact?: boolean;
}

function TaskRowCaptureThumbsInner({
  task,
  subTask,
  fromSubTaskFallback = false,
  compact = false,
}: Omit<TaskRowCaptureThumbsProps, 'orderedSubTasks'> & { fromSubTaskFallback?: boolean }) {
  const { settings, updateTaskCapture, updateSubTaskCapture } = useWorkspace();
  const backupDir = settings?.jsonBackupPath || '';
  const target = subTask ?? task;
  const displayTitle = subTask ? `${task.title} › ${subTask.title}` : task.title;

  const beforeThumb = useCaptureThumbnail(target.beforeImagePath, backupDir);
  const afterThumb = useCaptureThumbnail(target.afterImagePath, backupDir);

  const [lightboxSlot, setLightboxSlot] = useState<CaptureSlot | null>(null);
  const [captureModalSlot, setCaptureModalSlot] = useState<CaptureSlot | null>(null);

  const handleSaveCaption = async (slot: CaptureSlot, nextCaption: string) => {
    const patch =
      slot === 'before'
        ? { beforeCaption: nextCaption || null }
        : { afterCaption: nextCaption || null };
    if (subTask) {
      await updateSubTaskCapture(task.id, subTask.id, patch);
    } else {
      await updateTaskCapture(task.id, patch);
    }
  };

  const handleSaveMarkupImage = async (slot: CaptureSlot, annotatedDataUrl: string) => {
    const prevPath = slot === 'before' ? target.beforeImagePath : target.afterImagePath;
    const saved = await saveTaskCaptureImage({
      taskId: subTask ? `${task.id}_${subTask.id}` : task.id,
      slot,
      dataUrl: annotatedDataUrl,
      backupDir,
    });
    if (!saved.ok || !saved.relativePath) {
      throw new Error(saved.error || 'Unable to save marked-up screenshot.');
    }
    const nowIso = new Date().toISOString();
    const patch =
      slot === 'before'
        ? { beforeImagePath: saved.relativePath, beforeCapturedAt: nowIso }
        : { afterImagePath: saved.relativePath, afterCapturedAt: nowIso };
    if (subTask) {
      await updateSubTaskCapture(task.id, subTask.id, patch);
    } else {
      await updateTaskCapture(task.id, patch);
    }
    if (prevPath && prevPath !== saved.relativePath) {
      void deleteTaskCaptureFile(prevPath, backupDir);
    }
  };

  const handleRemoveCapture = async (slot: CaptureSlot) => {
    const pathToDelete = slot === 'before' ? target.beforeImagePath : target.afterImagePath;
    const patch =
      slot === 'before'
        ? {
            beforeImagePath: null,
            beforeCaption: null,
            beforeCapturedAt: null,
          }
        : {
            afterImagePath: null,
            afterCaption: null,
            afterCapturedAt: null,
          };
    if (subTask) {
      await updateSubTaskCapture(task.id, subTask.id, patch);
    } else {
      await updateTaskCapture(task.id, patch);
    }
    if (pathToDelete) {
      void deleteTaskCaptureFile(pathToDelete, backupDir);
    }
  };

  const openCaptureModal = (slot: CaptureSlot) => {
    setLightboxSlot(null);
    setCaptureModalSlot(slot);
  };

  const thumbSizeClass = compact ? 'w-9 h-6' : 'w-11 h-7';

  const renderThumbButton = (
    slot: CaptureSlot,
    thumb: { dataUrl: string | null; loading: boolean },
    caption?: string
  ) => {
    const isBefore = slot === 'before';
    const label = isBefore ? 'Before' : 'After';
    const sourcePrefix = fromSubTaskFallback && subTask ? `Sub-task "${subTask.title}" · ` : '';
    const tooltip = caption
      ? `${sourcePrefix}${label}: ${caption} (Click to inspect full screenshot)`
      : `${sourcePrefix}View ${label} screenshot`;

    return (
      <button
        type="button"
        draggable={false}
        onDragStart={(e) => {
          e.preventDefault();
          e.stopPropagation();
        }}
        onClick={(e) => {
          e.stopPropagation();
          setLightboxSlot(slot);
        }}
        title={tooltip}
        aria-label={`${label} screenshot for ${displayTitle}`}
        className={`group/thumb relative ${thumbSizeClass} rounded-[3px] overflow-hidden border bg-slate-900/95 dark:bg-[#0B0F14] flex items-center justify-center shrink-0 transition-all focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-[#42D5F5] ${
          isBefore
            ? 'border-amber-500/45 dark:border-[#F5B942]/45 hover:border-amber-500 dark:hover:border-[#F5B942]'
            : 'border-emerald-500/45 dark:border-[#34D399]/45 hover:border-emerald-500 dark:hover:border-[#34D399]'
        }`}
      >
        {thumb.dataUrl ? (
          <img
            src={thumb.dataUrl}
            alt={`${label} screenshot for ${displayTitle}`}
            referrerPolicy="no-referrer"
            draggable={false}
            className="w-full h-full object-cover group-hover/thumb:scale-105 transition-transform duration-150"
          />
        ) : (
          <ImageOff className="w-3 h-3 text-slate-500" aria-hidden="true" />
        )}
        <span
          aria-hidden="true"
          className={`pointer-events-none absolute bottom-0 left-0 px-1 py-[1px] text-[8px] font-mono font-bold leading-none bg-[#0B0F14]/85 rounded-tr-[2px] ${
            isBefore ? 'text-amber-300 dark:text-[#F5B942]' : 'text-emerald-300 dark:text-[#34D399]'
          }`}
        >
          {isBefore ? 'B' : 'A'}
        </span>
      </button>
    );
  };

  return (
    <>
      <div
        className="inline-flex items-center gap-1 shrink-0"
        onClick={(e) => e.stopPropagation()}
      >
        {target.beforeImagePath &&
          renderThumbButton('before', beforeThumb, target.beforeCaption)}
        {target.afterImagePath &&
          renderThumbButton('after', afterThumb, target.afterCaption)}
      </div>

      {captureModalSlot && (
        <ScreenCaptureModal
          open
          task={task}
          subTask={subTask}
          slot={captureModalSlot}
          onClose={() => setCaptureModalSlot(null)}
        />
      )}

      {lightboxSlot && (
        <CaptureLightbox
          task={task}
          titleOverride={displayTitle}
          slot={lightboxSlot}
          imagePath={
            (lightboxSlot === 'before' ? target.beforeImagePath : target.afterImagePath) || ''
          }
          caption={lightboxSlot === 'before' ? target.beforeCaption : target.afterCaption}
          capturedAt={
            lightboxSlot === 'before' ? target.beforeCapturedAt : target.afterCapturedAt
          }
          dataUrl={lightboxSlot === 'before' ? beforeThumb.dataUrl : afterThumb.dataUrl}
          onClose={() => setLightboxSlot(null)}
          onRecapture={() => openCaptureModal(lightboxSlot)}
          onSaveCaption={(next) => handleSaveCaption(lightboxSlot, next)}
          onSaveMarkupImage={(nextDataUrl) => handleSaveMarkupImage(lightboxSlot, nextDataUrl)}
          onRemove={() => handleRemoveCapture(lightboxSlot)}
        />
      )}
    </>
  );
}

export function TaskRowCaptureThumbs({
  task,
  subTask,
  orderedSubTasks,
  compact = false,
}: TaskRowCaptureThumbsProps) {
  if (subTask) {
    if (!subTask.beforeImagePath && !subTask.afterImagePath) {
      return null;
    }
    return <TaskRowCaptureThumbsInner task={task} subTask={subTask} compact={compact} />;
  }

  if (task.beforeImagePath || task.afterImagePath) {
    return <TaskRowCaptureThumbsInner task={task} compact={compact} />;
  }

  const subList = orderedSubTasks ?? task.subTasks ?? [];
  const firstSubWithScreenshot = subList.find((s) =>
    Boolean(s.beforeImagePath || s.afterImagePath)
  );
  if (!firstSubWithScreenshot) {
    return null;
  }

  return (
    <TaskRowCaptureThumbsInner
      task={task}
      subTask={firstSubWithScreenshot}
      fromSubTaskFallback
      compact={compact}
    />
  );
}


