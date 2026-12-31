import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import { createPortal } from 'react-dom';
import {
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Crop,
  Eraser,
  Minus,
  MousePointer2,
  Pencil,
  Redo2,
  RefreshCw,
  Square,
  Trash2,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import { copyImageToClipboard } from '../lib/clipboardImage';

export type MarkupTool =
  | 'select'
  | 'arrow'
  | 'line'
  | 'rect'
  | 'circle'
  | 'pen'
  | 'text'
  | 'crop';

interface Point {
  x: number;
  y: number;
}

interface MarkupBase {
  color: string;
  strokeWidth: number;
}

type MarkupItem =
  | (MarkupBase & { type: 'arrow'; start: Point; end: Point })
  | (MarkupBase & { type: 'line'; start: Point; end: Point })
  | (MarkupBase & { type: 'rect'; start: Point; end: Point })
  | (MarkupBase & { type: 'circle'; start: Point; end: Point })
  | (MarkupBase & { type: 'pen'; points: Point[] })
  | (MarkupBase & { type: 'text'; pos: Point; text: string });

type HandleKind = 'start' | 'end' | 'nw' | 'ne' | 'sw' | 'se';

interface DragState {
  mode: 'move' | 'resize';
  index: number;
  handle?: HandleKind;
  originPt: Point;
  originItem: MarkupItem;
  currentItem: MarkupItem;
  moved: boolean;
}

interface HistorySnapshot {
  imageDataUrl: string;
  markups: MarkupItem[];
}

export interface ScreenshotMarkupSaveResult {
  mimeType: 'image/png' | 'image/jpeg';
  data: string;
  sizeBytes: number;
  name?: string;
}

interface ScreenshotMarkupModalProps {
  initialDataUrl: string;
  title?: string;
  isEditingExisting?: boolean;
  saveLabel?: string;
  saving?: boolean;
  errorMsg?: string | null;
  onRetake?: () => void;
  caption?: string;
  onCaptionChange?: (value: string) => void;
  captionPlaceholder?: string;
  captionMaxLength?: number;
  onSave: (result: ScreenshotMarkupSaveResult) => void;
  onCancel: () => void;
}

const COLOR_SWATCHES = [
  { id: 'red', hex: '#EF4444', label: 'Red' },
  { id: 'cyan', hex: '#42D5F5', label: 'Cyan' },
  { id: 'amber', hex: '#F5B942', label: 'Amber' },
  { id: 'emerald', hex: '#34D399', label: 'Emerald' },
  { id: 'white', hex: '#F8FAFC', label: 'White' },
] as const;

const STROKE_OPTIONS = [
  { label: 'S', value: 2.5 },
  { label: 'M', value: 4.5 },
  { label: 'L', value: 7.5 },
] as const;

const TOOL_BUTTONS: ReadonlyArray<{
  id: MarkupTool;
  label: string;
  icon: typeof ArrowUpRight;
}> = [
  { id: 'select', label: 'Select', icon: MousePointer2 },
  { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { id: 'line', label: 'Line', icon: Minus },
  { id: 'rect', label: 'Box', icon: Square },
  { id: 'circle', label: 'Circle', icon: Circle },
  { id: 'pen', label: 'Pen', icon: Pencil },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'crop', label: 'Crop', icon: Crop },
];

function snapPointToAngle(start: Point, end: Point): Point {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 1) return end;
  const angle = Math.atan2(dy, dx);
  const snapped = Math.round(angle / (Math.PI / 4)) * (Math.PI / 4);
  return {
    x: start.x + Math.cos(snapped) * len,
    y: start.y + Math.sin(snapped) * len,
  };
}

function distToSegment(p: Point, a: Point, b: Point): number {
  const dx = b.x - a.x;
  const dy = b.y - a.y;
  const lenSq = dx * dx + dy * dy;
  if (lenSq < 0.0001) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / lenSq));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function getTextMetrics(
  ctx: CanvasRenderingContext2D,
  item: MarkupBase & { type: 'text'; pos: Point; text: string },
  scale: number
) {
  const fontSize = Math.max(14, Math.round((13 + item.strokeWidth * 2.2) * scale));
  ctx.save();
  ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
  const lines = item.text.split(/\r?\n/);
  const padX = Math.round(fontSize * 0.42);
  const padY = Math.round(fontSize * 0.28);
  const lineH = Math.round(fontSize * 1.24);
  const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 10);
  ctx.restore();
  return {
    fontSize,
    lines,
    padX,
    padY,
    lineH,
    boxW: maxLineW + padX * 2,
    boxH: lines.length * lineH + padY * 2 - Math.round(fontSize * 0.14),
  };
}

function getMarkupBounds(
  ctx: CanvasRenderingContext2D,
  item: MarkupItem,
  scale: number
): { minX: number; minY: number; maxX: number; maxY: number } {
  if (item.type === 'text') {
    const m = getTextMetrics(ctx, item, scale);
    return {
      minX: item.pos.x,
      minY: item.pos.y,
      maxX: item.pos.x + m.boxW,
      maxY: item.pos.y + m.boxH,
    };
  }
  if (item.type === 'pen') {
    if (item.points.length === 0) return { minX: 0, minY: 0, maxX: 0, maxY: 0 };
    let minX = item.points[0].x;
    let maxX = item.points[0].x;
    let minY = item.points[0].y;
    let maxY = item.points[0].y;
    for (const pt of item.points) {
      if (pt.x < minX) minX = pt.x;
      if (pt.x > maxX) maxX = pt.x;
      if (pt.y < minY) minY = pt.y;
      if (pt.y > maxY) maxY = pt.y;
    }
    return { minX, minY, maxX, maxY };
  }
  return {
    minX: Math.min(item.start.x, item.end.x),
    minY: Math.min(item.start.y, item.end.y),
    maxX: Math.max(item.start.x, item.end.x),
    maxY: Math.max(item.start.y, item.end.y),
  };
}

function getItemHandles(item: MarkupItem): Array<{ kind: HandleKind; pt: Point }> {
  if (item.type === 'arrow' || item.type === 'line') {
    return [
      { kind: 'start', pt: item.start },
      { kind: 'end', pt: item.end },
    ];
  }
  if (item.type === 'rect' || item.type === 'circle') {
    const minX = Math.min(item.start.x, item.end.x);
    const maxX = Math.max(item.start.x, item.end.x);
    const minY = Math.min(item.start.y, item.end.y);
    const maxY = Math.max(item.start.y, item.end.y);
    return [
      { kind: 'nw', pt: { x: minX, y: minY } },
      { kind: 'ne', pt: { x: maxX, y: minY } },
      { kind: 'sw', pt: { x: minX, y: maxY } },
      { kind: 'se', pt: { x: maxX, y: maxY } },
    ];
  }
  return [];
}

function hitTestHandle(pt: Point, item: MarkupItem, scale: number): HandleKind | null {
  const hitR = Math.max(12, 11 * scale);
  for (const h of getItemHandles(item)) {
    if (Math.hypot(pt.x - h.pt.x, pt.y - h.pt.y) <= hitR) {
      return h.kind;
    }
  }
  return null;
}

function hitTestMarkup(
  ctx: CanvasRenderingContext2D,
  pt: Point,
  item: MarkupItem,
  scale: number
): boolean {
  const tol = Math.max(10, item.strokeWidth * scale + 7);
  if (item.type === 'arrow' || item.type === 'line') {
    return distToSegment(pt, item.start, item.end) <= tol;
  }
  if (item.type === 'rect') {
    const minX = Math.min(item.start.x, item.end.x);
    const maxX = Math.max(item.start.x, item.end.x);
    const minY = Math.min(item.start.y, item.end.y);
    const maxY = Math.max(item.start.y, item.end.y);
    const onEdge =
      distToSegment(pt, { x: minX, y: minY }, { x: maxX, y: minY }) <= tol ||
      distToSegment(pt, { x: maxX, y: minY }, { x: maxX, y: maxY }) <= tol ||
      distToSegment(pt, { x: maxX, y: maxY }, { x: minX, y: maxY }) <= tol ||
      distToSegment(pt, { x: minX, y: maxY }, { x: minX, y: minY }) <= tol;
    if (onEdge) return true;
    // Allow clicking inside small boxes easily
    const small = maxX - minX < tol * 4 || maxY - minY < tol * 4;
    return small && pt.x >= minX && pt.x <= maxX && pt.y >= minY && pt.y <= maxY;
  }
  if (item.type === 'circle') {
    const cx = (item.start.x + item.end.x) / 2;
    const cy = (item.start.y + item.end.y) / 2;
    const rx = Math.max(2, Math.abs(item.end.x - item.start.x) / 2);
    const ry = Math.max(2, Math.abs(item.end.y - item.start.y) / 2);
    const norm = Math.hypot((pt.x - cx) / rx, (pt.y - cy) / ry);
    const avgR = (rx + ry) / 2;
    if (Math.abs(norm - 1) * avgR <= tol) return true;
    return avgR < tol * 2.5 && norm <= 1;
  }
  if (item.type === 'pen') {
    if (item.points.length === 1) {
      return Math.hypot(pt.x - item.points[0].x, pt.y - item.points[0].y) <= tol;
    }
    for (let i = 1; i < item.points.length; i += 1) {
      if (distToSegment(pt, item.points[i - 1], item.points[i]) <= tol) {
        return true;
      }
    }
    return false;
  }
  if (item.type === 'text') {
    const b = getMarkupBounds(ctx, item, scale);
    return (
      pt.x >= b.minX - 6 &&
      pt.x <= b.maxX + 6 &&
      pt.y >= b.minY - 6 &&
      pt.y <= b.maxY + 6
    );
  }
  return false;
}

function translateMarkup(item: MarkupItem, dx: number, dy: number): MarkupItem {
  if (item.type === 'text') {
    return { ...item, pos: { x: item.pos.x + dx, y: item.pos.y + dy } };
  }
  if (item.type === 'pen') {
    return { ...item, points: item.points.map((p) => ({ x: p.x + dx, y: p.y + dy })) };
  }
  return {
    ...item,
    start: { x: item.start.x + dx, y: item.start.y + dy },
    end: { x: item.end.x + dx, y: item.end.y + dy },
  };
}

function resizeMarkup(
  item: MarkupItem,
  handle: HandleKind,
  pt: Point,
  shiftKey: boolean
): MarkupItem {
  if (item.type === 'arrow' || item.type === 'line') {
    if (handle === 'start') {
      const nextStart = shiftKey ? snapPointToAngle(item.end, pt) : pt;
      return { ...item, start: nextStart };
    }
    if (handle === 'end') {
      const nextEnd = shiftKey ? snapPointToAngle(item.start, pt) : pt;
      return { ...item, end: nextEnd };
    }
    return item;
  }
  if (item.type === 'rect' || item.type === 'circle') {
    const minX = Math.min(item.start.x, item.end.x);
    const maxX = Math.max(item.start.x, item.end.x);
    const minY = Math.min(item.start.y, item.end.y);
    const maxY = Math.max(item.start.y, item.end.y);
    let left = minX;
    let right = maxX;
    let top = minY;
    let bottom = maxY;
    if (handle === 'nw') {
      left = pt.x;
      top = pt.y;
    } else if (handle === 'ne') {
      right = pt.x;
      top = pt.y;
    } else if (handle === 'sw') {
      left = pt.x;
      bottom = pt.y;
    } else if (handle === 'se') {
      right = pt.x;
      bottom = pt.y;
    }
    return {
      ...item,
      start: { x: left, y: top },
      end: { x: right, y: bottom },
    };
  }
  return item;
}

function drawArrow(
  ctx: CanvasRenderingContext2D,
  start: Point,
  end: Point,
  color: string,
  width: number
) {
  const dx = end.x - start.x;
  const dy = end.y - start.y;
  const len = Math.hypot(dx, dy);
  if (len < 2) return;

  const angle = Math.atan2(dy, dx);
  const headLen = Math.max(width * 3.8, Math.min(len * 0.45, width * 5.2));
  const headSpread = Math.PI / 6.5;

  ctx.save();
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = width;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  const shaftEndX = end.x - headLen * 0.72 * Math.cos(angle);
  const shaftEndY = end.y - headLen * 0.72 * Math.sin(angle);

  ctx.beginPath();
  ctx.moveTo(start.x, start.y);
  ctx.lineTo(shaftEndX, shaftEndY);
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(end.x, end.y);
  ctx.lineTo(
    end.x - headLen * Math.cos(angle - headSpread),
    end.y - headLen * Math.sin(angle - headSpread)
  );
  ctx.lineTo(
    end.x - headLen * Math.cos(angle + headSpread),
    end.y - headLen * Math.sin(angle + headSpread)
  );
  ctx.closePath();
  ctx.fill();
  ctx.restore();
}

function drawMarkupItem(ctx: CanvasRenderingContext2D, item: MarkupItem, scale: number) {
  const w = Math.max(1.5, item.strokeWidth * scale);
  ctx.save();
  ctx.strokeStyle = item.color;
  ctx.fillStyle = item.color;
  ctx.lineWidth = w;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';

  // Subtle dark halo so redlines remain crisp over white drawings or dark Revit views
  ctx.shadowColor = 'rgba(11, 15, 20, 0.55)';
  ctx.shadowBlur = Math.max(2, w * 0.8);

  if (item.type === 'arrow') {
    drawArrow(ctx, item.start, item.end, item.color, w);
  } else if (item.type === 'line') {
    ctx.beginPath();
    ctx.moveTo(item.start.x, item.start.y);
    ctx.lineTo(item.end.x, item.end.y);
    ctx.stroke();
  } else if (item.type === 'rect') {
    const x = Math.min(item.start.x, item.end.x);
    const y = Math.min(item.start.y, item.end.y);
    const rw = Math.abs(item.end.x - item.start.x);
    const rh = Math.abs(item.end.y - item.start.y);
    if (rw >= 2 && rh >= 2) {
      ctx.strokeRect(x, y, rw, rh);
    }
  } else if (item.type === 'circle') {
    const cx = (item.start.x + item.end.x) / 2;
    const cy = (item.start.y + item.end.y) / 2;
    const rx = Math.abs(item.end.x - item.start.x) / 2;
    const ry = Math.abs(item.end.y - item.start.y) / 2;
    if (rx >= 2 && ry >= 2) {
      ctx.beginPath();
      ctx.ellipse(cx, cy, rx, ry, 0, 0, Math.PI * 2);
      ctx.stroke();
    }
  } else if (item.type === 'pen' && item.points.length > 0) {
    ctx.beginPath();
    ctx.moveTo(item.points[0].x, item.points[0].y);
    if (item.points.length === 1) {
      ctx.arc(item.points[0].x, item.points[0].y, w / 2, 0, Math.PI * 2);
      ctx.fill();
    } else {
      for (let i = 1; i < item.points.length; i += 1) {
        ctx.lineTo(item.points[i].x, item.points[i].y);
      }
      ctx.stroke();
    }
  } else if (item.type === 'text' && item.text.trim()) {
    const m = getTextMetrics(ctx, item, scale);
    ctx.font = `600 ${m.fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(11, 15, 20, 0.86)';
    ctx.strokeStyle = item.color;
    ctx.lineWidth = Math.max(1.5, scale * 1.5);
    const r = Math.max(3, Math.round(4 * scale));
    ctx.beginPath();
    ctx.roundRect(item.pos.x, item.pos.y, m.boxW, m.boxH, r);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = item.color;
    m.lines.forEach((line, idx) => {
      ctx.fillText(line, item.pos.x + m.padX, item.pos.y + m.padY + idx * m.lineH);
    });
  }

  ctx.restore();
}

function drawSelectionOverlay(ctx: CanvasRenderingContext2D, item: MarkupItem, scale: number) {
  const b = getMarkupBounds(ctx, item, scale);
  const pad = Math.max(6, Math.round(7 * scale));

  ctx.save();
  ctx.strokeStyle = '#42D5F5';
  ctx.lineWidth = Math.max(1.5, scale * 1.5);
  ctx.setLineDash([Math.max(5, scale * 5), Math.max(4, scale * 3.5)]);
  ctx.strokeRect(
    b.minX - pad,
    b.minY - pad,
    Math.max(8, b.maxX - b.minX + pad * 2),
    Math.max(8, b.maxY - b.minY + pad * 2)
  );
  ctx.setLineDash([]);

  const handleSize = Math.max(9, Math.round(9 * scale));
  for (const h of getItemHandles(item)) {
    ctx.fillStyle = '#0B0F14';
    ctx.strokeStyle = '#42D5F5';
    ctx.lineWidth = Math.max(1.8, scale * 1.8);
    ctx.fillRect(h.pt.x - handleSize / 2, h.pt.y - handleSize / 2, handleSize, handleSize);
    ctx.strokeRect(h.pt.x - handleSize / 2, h.pt.y - handleSize / 2, handleSize, handleSize);
  }
  ctx.restore();
}

export function ScreenshotMarkupModal({
  initialDataUrl,
  title = 'Screenshot Markup',
  isEditingExisting = false,
  saveLabel,
  saving = false,
  errorMsg = null,
  onRetake,
  caption,
  onCaptionChange,
  captionPlaceholder = 'Add optional caption...',
  captionMaxLength,
  onSave,
  onCancel,
}: ScreenshotMarkupModalProps) {
  const [tool, setTool] = useState<MarkupTool>('arrow');
  const [color, setColor] = useState<string>('#EF4444');
  const [strokeWidth, setStrokeWidth] = useState<number>(4.5);

  const [history, setHistory] = useState<HistorySnapshot[]>([
    { imageDataUrl: initialDataUrl, markups: [] },
  ]);
  const [historyIndex, setHistoryIndex] = useState(0);

  const [selectedIndex, setSelectedIndex] = useState<number | null>(null);
  const [dragState, setDragState] = useState<DragState | null>(null);
  const [draftMarkup, setDraftMarkup] = useState<MarkupItem | null>(null);
  const [cropRect, setCropRect] = useState<{ start: Point; end: Point } | null>(null);
  const [copiedImage, setCopiedImage] = useState(false);
  const [pendingText, setPendingText] = useState<{
    canvasPos: Point;
    displayX: number;
    displayY: number;
    value: string;
    editingIndex: number | null;
  } | null>(null);

  const [imgElement, setImgElement] = useState<HTMLImageElement | null>(null);
  const [imgDims, setImgDims] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLTextAreaElement | null>(null);
  const isDrawingRef = useRef(false);

  const currentSnapshot = history[historyIndex];
  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;
  const strokeScale = Math.max(0.8, Math.min(3.5, Math.max(imgDims.width, imgDims.height) / 1400));
  const selectedItem =
    selectedIndex !== null ? currentSnapshot.markups[selectedIndex] || null : null;

  useEffect(() => {
    let active = true;
    const img = new Image();
    img.onload = () => {
      if (!active) return;
      setImgElement(img);
      setImgDims({
        width: img.naturalWidth || img.width || 1280,
        height: img.naturalHeight || img.height || 720,
      });
    };
    img.src = currentSnapshot.imageDataUrl;
    return () => {
      active = false;
    };
  }, [currentSnapshot.imageDataUrl]);

  const pushSnapshot = useCallback(
    (next: HistorySnapshot) => {
      setHistory((prev) => {
        const sliced = prev.slice(0, historyIndex + 1);
        return [...sliced, next];
      });
      setHistoryIndex((prev) => prev + 1);
    },
    [historyIndex]
  );

  const commitPendingText = useCallback(() => {
    if (!pendingText) return;
    const value = pendingText.value.trim();
    const pos = pendingText.canvasPos;
    const editingIdx = pendingText.editingIndex;
    setPendingText(null);

    if (editingIdx !== null) {
      const nextMarkups = [...currentSnapshot.markups];
      if (!value) {
        nextMarkups.splice(editingIdx, 1);
        setSelectedIndex(null);
      } else {
        const existing = nextMarkups[editingIdx];
        if (existing && existing.type === 'text') {
          nextMarkups[editingIdx] = { ...existing, text: value, color, strokeWidth };
        }
      }
      pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: nextMarkups });
      return;
    }

    if (!value) return;
    const nextIdx = currentSnapshot.markups.length;
    pushSnapshot({
      imageDataUrl: currentSnapshot.imageDataUrl,
      markups: [
        ...currentSnapshot.markups,
        { type: 'text', pos, text: value, color, strokeWidth },
      ],
    });
    if (tool === 'select') setSelectedIndex(nextIdx);
  }, [pendingText, pushSnapshot, currentSnapshot, color, strokeWidth, tool]);

  // Focus text input only when a new or edited text box opens (not on every keystroke)
  useEffect(() => {
    if (!pendingText) return;
    const rafId = window.requestAnimationFrame(() => {
      const el = textInputRef.current;
      if (!el) return;
      el.focus();
      if (pendingText.editingIndex !== null) {
        el.select();
      }
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [pendingText?.canvasPos.x, pendingText?.canvasPos.y, pendingText?.editingIndex]);

  // Re-render canvas whenever image, markups, drag, selection, draft, or crop changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgElement) return;
    canvas.width = imgDims.width;
    canvas.height = imgDims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);

    currentSnapshot.markups.forEach((rawItem, idx) => {
      const item = dragState && dragState.index === idx ? dragState.currentItem : rawItem;
      // Hide text being actively edited inline
      if (pendingText && pendingText.editingIndex === idx) return;
      drawMarkupItem(ctx, item, strokeScale);
    });

    if (draftMarkup) {
      drawMarkupItem(ctx, draftMarkup, strokeScale);
    }

    // Preview-only selection overlay (never exported or cropped)
    if (tool === 'select' && selectedIndex !== null && !(pendingText?.editingIndex === selectedIndex)) {
      const activeItem =
        dragState && dragState.index === selectedIndex
          ? dragState.currentItem
          : currentSnapshot.markups[selectedIndex];
      if (activeItem) {
        drawSelectionOverlay(ctx, activeItem, strokeScale);
      }
    }

    if (cropRect) {
      const x = Math.min(cropRect.start.x, cropRect.end.x);
      const y = Math.min(cropRect.start.y, cropRect.end.y);
      const w = Math.abs(cropRect.end.x - cropRect.start.x);
      const h = Math.abs(cropRect.end.y - cropRect.start.y);

      ctx.save();
      ctx.fillStyle = 'rgba(11, 15, 20, 0.58)';
      ctx.fillRect(0, 0, canvas.width, y);
      ctx.fillRect(0, y + h, canvas.width, canvas.height - (y + h));
      ctx.fillRect(0, y, x, h);
      ctx.fillRect(x + w, y, canvas.width - (x + w), h);

      ctx.strokeStyle = '#42D5F5';
      ctx.lineWidth = Math.max(2, strokeScale * 1.8);
      ctx.setLineDash([strokeScale * 6, strokeScale * 4]);
      ctx.strokeRect(x, y, w, h);
      ctx.restore();
    }
  }, [
    imgElement,
    imgDims,
    currentSnapshot.markups,
    draftMarkup,
    dragState,
    selectedIndex,
    tool,
    pendingText,
    cropRect,
    strokeScale,
  ]);

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    setCropRect(null);
    setPendingText(null);
    setSelectedIndex(null);
    setDragState(null);
    setHistoryIndex((prev) => prev - 1);
  }, [canUndo]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    setCropRect(null);
    setPendingText(null);
    setSelectedIndex(null);
    setDragState(null);
    setHistoryIndex((prev) => prev + 1);
  }, [canRedo]);

  const handleDeleteSelected = useCallback(() => {
    if (selectedIndex === null) return;
    const nextMarkups = currentSnapshot.markups.filter((_, i) => i !== selectedIndex);
    setSelectedIndex(null);
    setDragState(null);
    pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: nextMarkups });
  }, [selectedIndex, currentSnapshot, pushSnapshot]);

  const handleClearMarkups = () => {
    if (currentSnapshot.markups.length === 0) return;
    setCropRect(null);
    setPendingText(null);
    setSelectedIndex(null);
    setDragState(null);
    pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: [] });
  };

  const handleColorPick = (hex: string) => {
    setColor(hex);
    if (tool === 'select' && selectedIndex !== null && currentSnapshot.markups[selectedIndex]) {
      const nextMarkups = currentSnapshot.markups.map((m, idx) =>
        idx === selectedIndex ? { ...m, color: hex } : m
      );
      pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: nextMarkups });
    }
  };

  const handleStrokePick = (val: number) => {
    setStrokeWidth(val);
    if (tool === 'select' && selectedIndex !== null && currentSnapshot.markups[selectedIndex]) {
      const nextMarkups = currentSnapshot.markups.map((m, idx) =>
        idx === selectedIndex ? { ...m, strokeWidth: val } : m
      );
      pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: nextMarkups });
    }
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (pendingText) {
        if (e.key === 'Escape') {
          e.preventDefault();
          e.stopPropagation();
          setPendingText(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        if (saving) return;
        e.preventDefault();
        e.stopPropagation();
        if (cropRect) {
          setCropRect(null);
        } else if (selectedIndex !== null) {
          setSelectedIndex(null);
        } else {
          onCancel();
        }
        return;
      }
      if (isTyping) return;
      if (
        (e.key === 'Delete' || e.key === 'Backspace') &&
        tool === 'select' &&
        selectedIndex !== null
      ) {
        e.preventDefault();
        handleDeleteSelected();
      } else if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === 'z' && !e.shiftKey) {
        e.preventDefault();
        handleUndo();
      } else if (
        (e.ctrlKey || e.metaKey) &&
        (e.key.toLowerCase() === 'y' || (e.shiftKey && e.key.toLowerCase() === 'z'))
      ) {
        e.preventDefault();
        handleRedo();
      }
    };
    window.addEventListener('keydown', onKeyDown, true);
    return () => window.removeEventListener('keydown', onKeyDown, true);
  }, [pendingText, saving, cropRect, selectedIndex, tool, onCancel, handleUndo, handleRedo, handleDeleteSelected]);

  const getCanvasPoint = (e: ReactMouseEvent<HTMLCanvasElement>): Point | null => {
    const canvas = canvasRef.current;
    if (!canvas) return null;
    const rect = canvas.getBoundingClientRect();
    if (rect.width === 0 || rect.height === 0) return null;
    return {
      x: Math.max(0, Math.min(imgDims.width, ((e.clientX - rect.left) / rect.width) * imgDims.width)),
      y: Math.max(0, Math.min(imgDims.height, ((e.clientY - rect.top) / rect.height) * imgDims.height)),
    };
  };

  const handleMouseDown = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (e.button !== 0 || !imgElement) return;
    if (pendingText) {
      commitPendingText();
      return;
    }

    const pt = getCanvasPoint(e);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!pt || !ctx) return;

    if (tool === 'select') {
      // Check resize handles on currently selected markup first
      if (selectedIndex !== null && currentSnapshot.markups[selectedIndex]) {
        const currentSel = currentSnapshot.markups[selectedIndex];
        const handle = hitTestHandle(pt, currentSel, strokeScale);
        if (handle) {
          setDragState({
            mode: 'resize',
            index: selectedIndex,
            handle,
            originPt: pt,
            originItem: currentSel,
            currentItem: currentSel,
            moved: false,
          });
          return;
        }
      }

      // Hit-test markups top-to-bottom
      let hitIdx: number | null = null;
      for (let i = currentSnapshot.markups.length - 1; i >= 0; i -= 1) {
        if (hitTestMarkup(ctx, pt, currentSnapshot.markups[i], strokeScale)) {
          hitIdx = i;
          break;
        }
      }

      if (hitIdx !== null) {
        const hitItem = currentSnapshot.markups[hitIdx];
        setSelectedIndex(hitIdx);
        setColor(hitItem.color);
        setStrokeWidth(hitItem.strokeWidth);
        setDragState({
          mode: 'move',
          index: hitIdx,
          originPt: pt,
          originItem: hitItem,
          currentItem: hitItem,
          moved: false,
        });
      } else {
        setSelectedIndex(null);
      }
      return;
    }

    if (tool === 'text') {
      e.preventDefault();
      const rect = e.currentTarget.getBoundingClientRect();
      const displayX = Math.max(8, Math.min(rect.width - 248, e.clientX - rect.left));
      const displayY = Math.max(8, Math.min(rect.height - 108, e.clientY - rect.top));
      setPendingText({ canvasPos: pt, displayX, displayY, value: '', editingIndex: null });
      return;
    }

    isDrawingRef.current = true;
    if (tool === 'crop') {
      setCropRect({ start: pt, end: pt });
    } else if (tool === 'pen') {
      setDraftMarkup({ type: 'pen', points: [pt], color, strokeWidth });
    } else if (tool === 'arrow') {
      setDraftMarkup({ type: 'arrow', start: pt, end: pt, color, strokeWidth });
    } else if (tool === 'line') {
      setDraftMarkup({ type: 'line', start: pt, end: pt, color, strokeWidth });
    } else if (tool === 'rect') {
      setDraftMarkup({ type: 'rect', start: pt, end: pt, color, strokeWidth });
    } else if (tool === 'circle') {
      setDraftMarkup({ type: 'circle', start: pt, end: pt, color, strokeWidth });
    }
  };

  const handleDoubleClick = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (tool !== 'select' || !imgElement) return;
    const pt = getCanvasPoint(e);
    const canvas = canvasRef.current;
    const ctx = canvas?.getContext('2d');
    if (!pt || !ctx) return;

    for (let i = currentSnapshot.markups.length - 1; i >= 0; i -= 1) {
      const item = currentSnapshot.markups[i];
      if (item.type === 'text' && hitTestMarkup(ctx, pt, item, strokeScale)) {
        const rect = e.currentTarget.getBoundingClientRect();
        const displayX = Math.max(
          8,
          Math.min(rect.width - 248, (item.pos.x / imgDims.width) * rect.width)
        );
        const displayY = Math.max(
          8,
          Math.min(rect.height - 108, (item.pos.y / imgDims.height) * rect.height)
        );
        setSelectedIndex(i);
        setColor(item.color);
        setStrokeWidth(item.strokeWidth);
        setPendingText({
          canvasPos: item.pos,
          displayX,
          displayY,
          value: item.text,
          editingIndex: i,
        });
        break;
      }
    }
  };

  const handleMouseMove = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    const pt = getCanvasPoint(e);
    if (!pt) return;

    if (dragState) {
      if (dragState.mode === 'move') {
        const dx = pt.x - dragState.originPt.x;
        const dy = pt.y - dragState.originPt.y;
        const moved = dragState.moved || Math.hypot(dx, dy) >= 2;
        setDragState({
          ...dragState,
          currentItem: translateMarkup(dragState.originItem, dx, dy),
          moved,
        });
      } else if (dragState.mode === 'resize' && dragState.handle) {
        setDragState({
          ...dragState,
          currentItem: resizeMarkup(dragState.originItem, dragState.handle, pt, e.shiftKey),
          moved: true,
        });
      }
      return;
    }

    if (!isDrawingRef.current) return;

    if (tool === 'crop') {
      setCropRect((prev) => (prev ? { ...prev, end: pt } : null));
      return;
    }

    setDraftMarkup((prev) => {
      if (!prev) return null;
      if (prev.type === 'pen') {
        return { ...prev, points: [...prev.points, pt] };
      }
      if (prev.type === 'text') return prev;
      if ((prev.type === 'line' || prev.type === 'arrow') && e.shiftKey) {
        return { ...prev, end: snapPointToAngle(prev.start, pt) };
      }
      return { ...prev, end: pt };
    });
  };

  const handleMouseUp = () => {
    if (dragState) {
      const finished = dragState;
      setDragState(null);
      if (finished.moved) {
        const nextMarkups = currentSnapshot.markups.map((m, idx) =>
          idx === finished.index ? finished.currentItem : m
        );
        pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: nextMarkups });
      }
      return;
    }

    if (!isDrawingRef.current) return;
    isDrawingRef.current = false;

    if (tool === 'crop') {
      if (cropRect) {
        const w = Math.abs(cropRect.end.x - cropRect.start.x);
        const h = Math.abs(cropRect.end.y - cropRect.start.y);
        if (w < 16 || h < 16) {
          setCropRect(null);
        }
      }
      return;
    }

    if (draftMarkup) {
      const valid =
        draftMarkup.type === 'pen'
          ? draftMarkup.points.length >= 1
          : draftMarkup.type === 'text'
            ? false
            : Math.hypot(
                draftMarkup.end.x - draftMarkup.start.x,
                draftMarkup.end.y - draftMarkup.start.y
              ) >= 4;
      if (valid) {
        pushSnapshot({
          imageDataUrl: currentSnapshot.imageDataUrl,
          markups: [...currentSnapshot.markups, draftMarkup],
        });
      }
      setDraftMarkup(null);
    }
  };

  const handleApplyCrop = () => {
    if (!cropRect || !imgElement) return;
    const x = Math.max(0, Math.round(Math.min(cropRect.start.x, cropRect.end.x)));
    const y = Math.max(0, Math.round(Math.min(cropRect.start.y, cropRect.end.y)));
    const w = Math.max(16, Math.round(Math.abs(cropRect.end.x - cropRect.start.x)));
    const h = Math.max(16, Math.round(Math.abs(cropRect.end.y - cropRect.start.y)));

    const flatCanvas = document.createElement('canvas');
    flatCanvas.width = imgDims.width;
    flatCanvas.height = imgDims.height;
    const fctx = flatCanvas.getContext('2d');
    if (!fctx) return;
    fctx.drawImage(imgElement, 0, 0, imgDims.width, imgDims.height);
    for (const item of currentSnapshot.markups) {
      drawMarkupItem(fctx, item, strokeScale);
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = w;
    outCanvas.height = h;
    const octx = outCanvas.getContext('2d');
    if (!octx) return;
    octx.drawImage(flatCanvas, x, y, w, h, 0, 0, w, h);

    setCropRect(null);
    setSelectedIndex(null);
    pushSnapshot({ imageDataUrl: outCanvas.toDataURL('image/png'), markups: [] });
  };

  const exportComposited = (): ScreenshotMarkupSaveResult | null => {
    if (!imgElement) return null;
    const baseMarkups = [...currentSnapshot.markups];
    if (pendingText && pendingText.value.trim()) {
      if (pendingText.editingIndex !== null && baseMarkups[pendingText.editingIndex]?.type === 'text') {
        const existing = baseMarkups[pendingText.editingIndex] as MarkupBase & {
          type: 'text';
          pos: Point;
          text: string;
        };
        baseMarkups[pendingText.editingIndex] = {
          ...existing,
          text: pendingText.value.trim(),
          color,
          strokeWidth,
        };
      } else {
        baseMarkups.push({
          type: 'text',
          pos: pendingText.canvasPos,
          text: pendingText.value.trim(),
          color,
          strokeWidth,
        });
      }
    }

    const outCanvas = document.createElement('canvas');
    outCanvas.width = imgDims.width;
    outCanvas.height = imgDims.height;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(imgElement, 0, 0, imgDims.width, imgDims.height);
    for (const item of baseMarkups) {
      drawMarkupItem(ctx, item, strokeScale);
    }

    let dataUrl = outCanvas.toDataURL('image/png');
    let mimeType: 'image/png' | 'image/jpeg' = 'image/png';
    if (dataUrl.length > 5.5 * 1024 * 1024) {
      dataUrl = outCanvas.toDataURL('image/jpeg', 0.9);
      mimeType = 'image/jpeg';
    }
    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : '';
    const sizeBytes = Math.round((base64.length * 3) / 4);
    return {
      mimeType,
      data: base64,
      sizeBytes,
      name: `screenshot-${new Date().toISOString().slice(11, 19).replace(/:/g, '')}.${mimeType === 'image/jpeg' ? 'jpg' : 'png'}`,
    };
  };

  const handleSave = () => {
    const result = exportComposited();
    if (result) onSave(result);
  };

  const handleCopyMarkedImage = async () => {
    const result = exportComposited();
    if (!result) return;
    if (await copyImageToClipboard(result.mimeType, result.data)) {
      setCopiedImage(true);
      window.setTimeout(() => setCopiedImage(false), 1800);
    }
  };

  const hasValidCrop =
    Boolean(cropRect) &&
    cropRect !== null &&
    Math.abs(cropRect.end.x - cropRect.start.x) >= 16 &&
    Math.abs(cropRect.end.y - cropRect.start.y) >= 16;

  const resolvedSaveLabel = saveLabel || (isEditingExisting ? 'Update Markup' : 'Use Screenshot');

  return createPortal(
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-[85] bg-[#0B0F14]/92 backdrop-blur-[2px] flex flex-col p-3 sm:p-5"
    >
      <div className="flex-1 min-h-0 flex flex-col rounded-[4px] border border-[#293746] bg-[#111821] overflow-hidden shadow-2xl">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#293746] bg-[#151E28]">
          {/* Left: Title + Tools */}
          <div className="flex flex-wrap items-center gap-2">
            <span
              title={title}
              className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#42D5F5] pr-2 border-r border-[#293746] truncate max-w-[260px]"
            >
              {title}
            </span>

            <div className="inline-flex items-center p-0.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] gap-0.5">
              {TOOL_BUTTONS.map((t) => {
                const Icon = t.icon;
                const active = tool === t.id;
                return (
                  <button
                    key={t.id}
                    type="button"
                    onClick={() => {
                      if (pendingText) commitPendingText();
                      if (t.id !== 'crop') setCropRect(null);
                      if (t.id !== 'select') setSelectedIndex(null);
                      setDragState(null);
                      setTool(t.id);
                    }}
                    title={t.label}
                    className={`inline-flex items-center gap-1 h-7 px-2 rounded-[3px] text-[11px] font-medium transition-colors whitespace-nowrap ${
                      active
                        ? 'bg-[#42D5F5]/18 text-[#42D5F5]'
                        : 'text-[#9BB0C6] hover:text-[#F0F5FA]'
                    }`}
                  >
                    <Icon className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">{t.label}</span>
                  </button>
                );
              })}
            </div>

            {/* Colors */}
            <div className="inline-flex items-center gap-1 px-1.5 h-8 rounded-[4px] border border-[#293746] bg-[#0B0F14]">
              {COLOR_SWATCHES.map((swatch) => {
                const active = color === swatch.hex;
                return (
                  <button
                    key={swatch.id}
                    type="button"
                    aria-label={swatch.label}
                    title={swatch.label}
                    onClick={() => handleColorPick(swatch.hex)}
                    className={`w-4.5 h-4.5 rounded-full transition-transform ${
                      active ? 'scale-110 ring-2 ring-[#F0F5FA] ring-offset-1 ring-offset-[#0B0F14]' : 'opacity-80 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: swatch.hex }}
                  />
                );
              })}
            </div>

            {/* Stroke Width */}
            <div className="inline-flex items-center p-0.5 rounded-[4px] border border-[#293746] bg-[#0B0F14]">
              {STROKE_OPTIONS.map((opt) => {
                const active = strokeWidth === opt.value;
                return (
                  <button
                    key={opt.label}
                    type="button"
                    onClick={() => handleStrokePick(opt.value)}
                    className={`h-7 w-7 rounded-[3px] font-mono text-[10.5px] font-medium transition-colors ${
                      active
                        ? 'bg-[#42D5F5]/18 text-[#42D5F5]'
                        : 'text-[#9BB0C6] hover:text-[#F0F5FA]'
                    }`}
                  >
                    {opt.label}
                  </button>
                );
              })}
            </div>

            {/* Delete Selected / Undo / Redo / Clear */}
            <div className="inline-flex items-center gap-1">
              {selectedItem && (
                <button
                  type="button"
                  onClick={handleDeleteSelected}
                  title="Delete selected markup (Delete)"
                  aria-label="Delete selected markup"
                  className="inline-flex items-center justify-center w-8 h-8 rounded-[4px] border border-rose-500/45 bg-rose-500/12 text-rose-300 hover:bg-rose-500/22 transition-colors"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                </button>
              )}
              <button
                type="button"
                onClick={handleUndo}
                disabled={!canUndo}
                title="Undo (Ctrl+Z)"
                aria-label="Undo"
                className="inline-flex items-center justify-center w-8 h-8 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[#9BB0C6] hover:text-[#F0F5FA] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
              >
                <Undo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleRedo}
                disabled={!canRedo}
                title="Redo (Ctrl+Y)"
                aria-label="Redo"
                className="inline-flex items-center justify-center w-8 h-8 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[#9BB0C6] hover:text-[#F0F5FA] disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
              >
                <Redo2 className="w-3.5 h-3.5" />
              </button>
              <button
                type="button"
                onClick={handleClearMarkups}
                disabled={currentSnapshot.markups.length === 0}
                title="Clear all markups"
                aria-label="Clear markups"
                className="inline-flex items-center justify-center w-8 h-8 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[#9BB0C6] hover:text-rose-400 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Right: Apply Crop + Copy Image + Cancel + Save */}
          <div className="flex items-center gap-1.5">
            {hasValidCrop && (
              <>
                <button
                  type="button"
                  onClick={() => setCropRect(null)}
                  className="h-8 px-2.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA] transition-colors"
                >
                  Reset Crop
                </button>
                <button
                  type="button"
                  onClick={handleApplyCrop}
                  className="inline-flex items-center gap-1 h-8 px-3 rounded-[4px] border border-[#F5B942]/60 bg-[#F5B942]/16 text-[11.5px] font-semibold text-[#F5B942] hover:bg-[#F5B942]/24 transition-colors"
                >
                  <Crop className="w-3.5 h-3.5" />
                  <span>Apply Crop</span>
                </button>
              </>
            )}
            {onRetake && (
              <button
                type="button"
                disabled={saving}
                onClick={onRetake}
                title="Retake screen capture"
                className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#F0F5FA] hover:border-[#42D5F5]/60 hover:text-[#42D5F5] disabled:opacity-45 transition-colors whitespace-nowrap"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                <span>Retake</span>
              </button>
            )}
            <button
              type="button"
              onClick={() => void handleCopyMarkedImage()}
              title="Copy marked-up screenshot to clipboard"
              className="inline-flex items-center gap-1.5 h-8 px-2.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#F0F5FA] hover:border-[#42D5F5]/60 hover:text-[#42D5F5] transition-colors whitespace-nowrap"
            >
              {copiedImage ? (
                <Check className="w-3.5 h-3.5 text-[#34D399]" />
              ) : (
                <Copy className="w-3.5 h-3.5" />
              )}
              <span>{copiedImage ? 'Copied' : 'Copy Image'}</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={onCancel}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA] disabled:opacity-45 transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              disabled={saving}
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[4px] bg-[#42D5F5] hover:bg-[#5DE0FA] text-[#0B0F14] text-[12px] font-semibold disabled:opacity-50 transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{resolvedSaveLabel}</span>
            </button>
          </div>
        </div>

        {errorMsg && (
          <div className="px-3 py-1.5 border-b border-rose-500/35 bg-rose-950/55 text-[12px] text-rose-200">
            {errorMsg}
          </div>
        )}

        {/* Interactive Canvas Stage */}
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && pendingText) {
              commitPendingText();
            }
          }}
          className="flex-1 min-h-0 flex items-center justify-center bg-[#0B0F14] p-3 sm:p-4 overflow-auto"
        >
          <div className="relative inline-block max-w-full max-h-full leading-none select-none">
            <canvas
              ref={canvasRef}
              onMouseDown={handleMouseDown}
              onDoubleClick={handleDoubleClick}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              className={`block max-w-full ${
                onCaptionChange ? 'max-h-[calc(100vh-222px)]' : 'max-h-[calc(100vh-170px)]'
              } w-auto h-auto rounded-[2px] border border-[#293746] shadow-lg ${
                tool === 'text'
                  ? 'cursor-text'
                  : tool === 'select'
                    ? dragState
                      ? 'cursor-grabbing'
                      : 'cursor-default'
                    : 'cursor-crosshair'
              }`}
            />

            {pendingText && (
              <div
                onMouseDown={(e) => e.stopPropagation()}
                onClick={(e) => e.stopPropagation()}
                style={{
                  left: `${pendingText.displayX}px`,
                  top: `${pendingText.displayY}px`,
                  borderColor: color,
                }}
                className="absolute z-20 flex flex-col gap-1 p-1.5 rounded-[4px] border bg-[#0B0F14]/95 shadow-xl select-text"
              >
                <textarea
                  ref={textInputRef}
                  rows={Math.max(2, Math.min(8, pendingText.value.split(/\r?\n/).length))}
                  value={pendingText.value}
                  onChange={(e) =>
                    setPendingText((prev) => (prev ? { ...prev, value: e.target.value } : null))
                  }
                  onKeyDown={(e) => {
                    e.stopPropagation();
                    if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
                      e.preventDefault();
                      commitPendingText();
                    } else if (e.key === 'Escape') {
                      e.preventDefault();
                      e.nativeEvent.stopImmediatePropagation();
                      setPendingText(null);
                    }
                  }}
                  placeholder="Type note... (Enter = new line)"
                  style={{ color }}
                  className="min-w-[210px] min-h-[46px] max-h-48 px-1.5 py-1 bg-transparent text-[13px] leading-[1.35] font-semibold placeholder:text-[#6E8298] select-text resize focus:outline-none"
                />
                <div className="flex items-center justify-between gap-2 px-1">
                  <span className="text-[10px] font-mono text-[#6E8298]">
                    Ctrl+Enter to save
                  </span>
                  <div className="flex items-center gap-1">
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => setPendingText(null)}
                      className="h-6 px-1.5 rounded-[3px] text-[#9BB0C6] hover:text-[#F0F5FA] text-[11px] font-medium"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={commitPendingText}
                      className="h-6 px-2 rounded-[3px] bg-[#42D5F5]/20 text-[#42D5F5] hover:bg-[#42D5F5] hover:text-[#0B0F14] text-[11px] font-semibold"
                    >
                      OK
                    </button>
                  </div>
                </div>
              </div>
            )}
          </div>
        </div>

        {/* Optional Caption Strip */}
        {onCaptionChange && (
          <div className="flex items-center gap-2.5 px-3 py-2 border-t border-[#293746] bg-[#111821]">
            <label
              htmlFor="markup-caption-input"
              className="text-[11px] font-mono uppercase tracking-[0.1em] text-[#9BB0C6] shrink-0"
            >
              Caption
            </label>
            <input
              id="markup-caption-input"
              type="text"
              value={caption ?? ''}
              maxLength={captionMaxLength}
              disabled={saving}
              onChange={(e) => onCaptionChange(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !saving) {
                  e.preventDefault();
                  handleSave();
                }
              }}
              placeholder={captionPlaceholder}
              className="flex-1 min-w-0 h-8 px-2.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[12.5px] text-[#F0F5FA] placeholder:text-[#6E8298] focus:outline-none focus:border-[#42D5F5]"
            />
          </div>
        )}

        {/* Footer Info Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t border-[#293746] bg-[#151E28] font-mono tabular-nums text-[10.5px] text-[#9BB0C6]">
          <span>
            {tool === 'select'
              ? selectedItem
                ? 'Drag to move · Drag handles to resize · Double-click text to edit · Delete to remove'
                : 'Click any markup to select, move, resize, recolor, or delete'
              : tool === 'line' || tool === 'arrow'
                ? `Drag to draw ${tool} · Hold Shift to snap 0°/45°/90° · Ctrl+Z undo`
                : tool === 'crop'
                  ? 'Drag across image to select crop region, then click Apply Crop'
                  : tool === 'text'
                    ? 'Click anywhere on screenshot to place a label'
                    : `Active tool: ${TOOL_BUTTONS.find((t) => t.id === tool)?.label || tool} · Ctrl+Z undo · Esc cancel`}
          </span>
          <span>
            {imgDims.width} × {imgDims.height}px · {currentSnapshot.markups.length} markup
            {currentSnapshot.markups.length === 1 ? '' : 's'}
          </span>
        </div>
      </div>
    </div>,
    document.body
  );
}
