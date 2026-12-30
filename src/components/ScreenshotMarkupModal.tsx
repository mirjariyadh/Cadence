import {
  useCallback,
  useEffect,
  useRef,
  useState,
  type MouseEvent as ReactMouseEvent,
} from 'react';
import {
  ArrowUpRight,
  Check,
  Circle,
  Copy,
  Crop,
  Eraser,
  Pencil,
  Redo2,
  Square,
  Type,
  Undo2,
  X,
} from 'lucide-react';
import { copyImageToClipboard } from '../lib/clipboardImage';

export type MarkupTool = 'arrow' | 'rect' | 'circle' | 'pen' | 'text' | 'crop';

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
  | (MarkupBase & { type: 'rect'; start: Point; end: Point })
  | (MarkupBase & { type: 'circle'; start: Point; end: Point })
  | (MarkupBase & { type: 'pen'; points: Point[] })
  | (MarkupBase & { type: 'text'; pos: Point; text: string });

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
  { id: 'arrow', label: 'Arrow', icon: ArrowUpRight },
  { id: 'rect', label: 'Box', icon: Square },
  { id: 'circle', label: 'Circle', icon: Circle },
  { id: 'pen', label: 'Pen', icon: Pencil },
  { id: 'text', label: 'Text', icon: Type },
  { id: 'crop', label: 'Crop', icon: Crop },
];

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
    const fontSize = Math.max(14, Math.round((13 + item.strokeWidth * 2.2) * scale));
    ctx.font = `600 ${fontSize}px ui-sans-serif, system-ui, -apple-system, sans-serif`;
    ctx.textBaseline = 'top';
    const lines = item.text.split(/\r?\n/);
    const padX = Math.round(fontSize * 0.42);
    const padY = Math.round(fontSize * 0.28);
    const lineH = Math.round(fontSize * 1.24);
    const maxLineW = Math.max(...lines.map((l) => ctx.measureText(l).width), 10);
    const boxW = maxLineW + padX * 2;
    const boxH = lines.length * lineH + padY * 2 - Math.round(fontSize * 0.14);

    ctx.shadowBlur = 0;
    ctx.fillStyle = 'rgba(11, 15, 20, 0.86)';
    ctx.strokeStyle = item.color;
    ctx.lineWidth = Math.max(1.5, scale * 1.5);
    const r = Math.max(3, Math.round(4 * scale));
    ctx.beginPath();
    ctx.roundRect(item.pos.x, item.pos.y, boxW, boxH, r);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = item.color;
    lines.forEach((line, idx) => {
      ctx.fillText(line, item.pos.x + padX, item.pos.y + padY + idx * lineH);
    });
  }

  ctx.restore();
}

export function ScreenshotMarkupModal({
  initialDataUrl,
  title = 'Screenshot Markup',
  isEditingExisting = false,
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

  const [draftMarkup, setDraftMarkup] = useState<MarkupItem | null>(null);
  const [cropRect, setCropRect] = useState<{ start: Point; end: Point } | null>(null);
  const [copiedImage, setCopiedImage] = useState(false);
  const [pendingText, setPendingText] = useState<{
    canvasPos: Point;
    displayX: number;
    displayY: number;
    value: string;
  } | null>(null);

  const [imgElement, setImgElement] = useState<HTMLImageElement | null>(null);
  const [imgDims, setImgDims] = useState<{ width: number; height: number }>({
    width: 1280,
    height: 720,
  });

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const textInputRef = useRef<HTMLInputElement | null>(null);
  const isDrawingRef = useRef(false);

  const currentSnapshot = history[historyIndex];
  const canUndo = historyIndex > 0;
  const canRedo = historyIndex < history.length - 1;
  const strokeScale = Math.max(0.8, Math.min(3.5, Math.max(imgDims.width, imgDims.height) / 1400));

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
    setPendingText(null);
    if (!value) return;
    pushSnapshot({
      imageDataUrl: currentSnapshot.imageDataUrl,
      markups: [
        ...currentSnapshot.markups,
        { type: 'text', pos, text: value, color, strokeWidth },
      ],
    });
  }, [pendingText, pushSnapshot, currentSnapshot, color, strokeWidth]);

  // Focus text input when placed
  useEffect(() => {
    if (pendingText && textInputRef.current) {
      textInputRef.current.focus();
    }
  }, [pendingText]);

  // Re-render canvas whenever image, markups, draft, or crop changes
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !imgElement) return;
    canvas.width = imgDims.width;
    canvas.height = imgDims.height;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    ctx.clearRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(imgElement, 0, 0, canvas.width, canvas.height);

    for (const item of currentSnapshot.markups) {
      drawMarkupItem(ctx, item, strokeScale);
    }
    if (draftMarkup) {
      drawMarkupItem(ctx, draftMarkup, strokeScale);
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
  }, [imgElement, imgDims, currentSnapshot.markups, draftMarkup, cropRect, strokeScale]);

  const handleUndo = useCallback(() => {
    if (!canUndo) return;
    setCropRect(null);
    setPendingText(null);
    setHistoryIndex((prev) => prev - 1);
  }, [canUndo]);

  const handleRedo = useCallback(() => {
    if (!canRedo) return;
    setCropRect(null);
    setPendingText(null);
    setHistoryIndex((prev) => prev + 1);
  }, [canRedo]);

  const handleClearMarkups = () => {
    if (currentSnapshot.markups.length === 0) return;
    setCropRect(null);
    setPendingText(null);
    pushSnapshot({ imageDataUrl: currentSnapshot.imageDataUrl, markups: [] });
  };

  // Keyboard shortcuts
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (pendingText) {
        if (e.key === 'Escape') {
          e.preventDefault();
          setPendingText(null);
        }
        return;
      }
      if (e.key === 'Escape') {
        e.preventDefault();
        if (cropRect) {
          setCropRect(null);
        } else {
          onCancel();
        }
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
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [pendingText, cropRect, onCancel, handleUndo, handleRedo]);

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
    if (!pt) return;

    if (tool === 'text') {
      const rect = e.currentTarget.getBoundingClientRect();
      const displayX = Math.max(8, Math.min(rect.width - 170, e.clientX - rect.left));
      const displayY = Math.max(8, Math.min(rect.height - 38, e.clientY - rect.top));
      setPendingText({ canvasPos: pt, displayX, displayY, value: '' });
      return;
    }

    isDrawingRef.current = true;
    if (tool === 'crop') {
      setCropRect({ start: pt, end: pt });
    } else if (tool === 'pen') {
      setDraftMarkup({ type: 'pen', points: [pt], color, strokeWidth });
    } else if (tool === 'arrow') {
      setDraftMarkup({ type: 'arrow', start: pt, end: pt, color, strokeWidth });
    } else if (tool === 'rect') {
      setDraftMarkup({ type: 'rect', start: pt, end: pt, color, strokeWidth });
    } else if (tool === 'circle') {
      setDraftMarkup({ type: 'circle', start: pt, end: pt, color, strokeWidth });
    }
  };

  const handleMouseMove = (e: ReactMouseEvent<HTMLCanvasElement>) => {
    if (!isDrawingRef.current) return;
    const pt = getCanvasPoint(e);
    if (!pt) return;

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
      return { ...prev, end: pt };
    });
  };

  const handleMouseUp = () => {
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

    // Flatten existing markups into the cropped frame so crop never shifts annotations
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
    pushSnapshot({ imageDataUrl: outCanvas.toDataURL('image/png'), markups: [] });
  };

  const exportComposited = (): ScreenshotMarkupSaveResult | null => {
    if (!imgElement) return null;
    const finalMarkups =
      pendingText && pendingText.value.trim()
        ? [
            ...currentSnapshot.markups,
            {
              type: 'text' as const,
              pos: pendingText.canvasPos,
              text: pendingText.value.trim(),
              color,
              strokeWidth,
            },
          ]
        : currentSnapshot.markups;

    const outCanvas = document.createElement('canvas');
    outCanvas.width = imgDims.width;
    outCanvas.height = imgDims.height;
    const ctx = outCanvas.getContext('2d');
    if (!ctx) return null;
    ctx.drawImage(imgElement, 0, 0, imgDims.width, imgDims.height);
    for (const item of finalMarkups) {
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

  return (
    <div
      role="dialog"
      aria-modal="true"
      aria-label={title}
      className="fixed inset-0 z-50 bg-[#0B0F14]/92 backdrop-blur-[2px] flex flex-col p-3 sm:p-5"
    >
      <div className="flex-1 min-h-0 flex flex-col rounded-[4px] border border-[#293746] bg-[#111821] overflow-hidden shadow-2xl">
        {/* Top Toolbar */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-2 border-b border-[#293746] bg-[#151E28]">
          {/* Left: Title + Tools */}
          <div className="flex flex-wrap items-center gap-2">
            <span className="font-mono text-[10.5px] uppercase tracking-[0.14em] text-[#42D5F5] pr-2 border-r border-[#293746]">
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
                    onClick={() => setColor(swatch.hex)}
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
                    onClick={() => setStrokeWidth(opt.value)}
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

            {/* Undo / Redo / Clear */}
            <div className="inline-flex items-center gap-1">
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
                title="Clear markups"
                aria-label="Clear markups"
                className="inline-flex items-center justify-center w-8 h-8 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[#9BB0C6] hover:text-rose-400 disabled:opacity-35 disabled:cursor-not-allowed transition-colors"
              >
                <Eraser className="w-3.5 h-3.5" />
              </button>
            </div>
          </div>

          {/* Right: Apply Crop + Cancel + Save */}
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
              onClick={onCancel}
              className="inline-flex items-center gap-1 h-8 px-2.5 rounded-[4px] border border-[#293746] bg-[#0B0F14] text-[11.5px] font-medium text-[#9BB0C6] hover:text-[#F0F5FA] transition-colors"
            >
              <X className="w-3.5 h-3.5" />
              <span>Cancel</span>
            </button>
            <button
              type="button"
              onClick={handleSave}
              className="inline-flex items-center gap-1.5 h-8 px-3.5 rounded-[4px] bg-[#42D5F5] hover:bg-[#5DE0FA] text-[#0B0F14] text-[12px] font-semibold transition-colors"
            >
              <Check className="w-3.5 h-3.5" />
              <span>{isEditingExisting ? 'Update Markup' : 'Use Screenshot'}</span>
            </button>
          </div>
        </div>

        {/* Interactive Canvas Stage */}
        <div className="flex-1 min-h-0 flex items-center justify-center bg-[#0B0F14] p-3 sm:p-4 overflow-auto">
          <div className="relative inline-block max-w-full max-h-full leading-none select-none">
            <canvas
              ref={canvasRef}
              onMouseDown={handleMouseDown}
              onMouseMove={handleMouseMove}
              onMouseUp={handleMouseUp}
              onMouseLeave={handleMouseUp}
              className={`block max-w-full max-h-[calc(100vh-170px)] w-auto h-auto rounded-[2px] border border-[#293746] shadow-lg ${
                tool === 'text' ? 'cursor-text' : 'cursor-crosshair'
              }`}
            />

            {pendingText && (
              <input
                ref={textInputRef}
                type="text"
                value={pendingText.value}
                onChange={(e) =>
                  setPendingText((prev) => (prev ? { ...prev, value: e.target.value } : null))
                }
                onKeyDown={(e) => {
                  if (e.key === 'Enter') {
                    e.preventDefault();
                    commitPendingText();
                  } else if (e.key === 'Escape') {
                    e.preventDefault();
                    setPendingText(null);
                  }
                }}
                onBlur={commitPendingText}
                placeholder="Type note & Enter..."
                style={{
                  left: `${pendingText.displayX}px`,
                  top: `${pendingText.displayY}px`,
                  color,
                  borderColor: color,
                }}
                className="absolute z-10 min-w-[160px] h-8 px-2.5 rounded-[4px] border bg-[#0B0F14]/92 text-[13px] font-semibold placeholder:text-[#6E8298] focus:outline-none shadow-xl"
              />
            )}
          </div>
        </div>

        {/* Footer Info Strip */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-3 py-1.5 border-t border-[#293746] bg-[#151E28] font-mono tabular-nums text-[10.5px] text-[#9BB0C6]">
          <span>
            {tool === 'crop'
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
    </div>
  );
}
