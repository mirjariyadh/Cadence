import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Camera,
  Check,
  Expand,
  ImageOff,
  Pencil,
  RefreshCw,
  RotateCcw,
  Trash2,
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
  onRemove,
}: CaptureLightboxProps) {
  const [editingCaption, setEditingCaption] = useState(false);
  const [captionDraft, setCaptionDraft] = useState(caption || '');
  const [busy, setBusy] = useState(false);
  const [view, setView] = useState<LightboxTransform>({ zoom: 1, x: 0, y: 0 });
  const [isPanning, setIsPanning] = useState(false);

  const viewportRef = useRef<HTMLDivElement | null>(null);
  const dragStateRef = useRef<{
    startClientX: number;
    startClientY: number;
    originX: number;
    originY: number;
  } | null>(null);

  useEffect(() => {
    setCaptionDraft(caption || '');
  }, [caption]);

  // Reset zoom & pan whenever image or slot changes
  useEffect(() => {
    setView({ zoom: 1, x: 0, y: 0 });
  }, [slot, dataUrl]);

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

  // Window-level drag tracking for smooth left-click panning even outside viewport edges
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

  // Capture-phase keyboard shortcuts (Escape closes only the lightbox, not underlying modal)
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      const isTyping =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.isContentEditable);

      if (e.key === 'Escape') {
        e.preventDefault();
        e.stopPropagation();
        if (editingCaption) {
          setCaptionDraft(caption || '');
          setEditingCaption(false);
        } else {
          onClose();
        }
        return;
      }

      if (isTyping || !dataUrl) return;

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

    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [caption, dataUrl, editingCaption, onClose, resetView, zoomAtPoint]);

  const handleStageMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dataUrl || e.button !== 0) return;
    e.preventDefault();
    dragStateRef.current = {
      startClientX: e.clientX,
      startClientY: e.clientY,
      originX: view.x,
      originY: view.y,
    };
    setIsPanning(true);
  };

  const handleStageDoubleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    if (!dataUrl) return;
    const isDefault =
      Math.abs(view.zoom - 1) < 0.01 && Math.abs(view.x) < 1 && Math.abs(view.y) < 1;
    if (isDefault) {
      zoomAtPoint(2.25, e.clientX, e.clientY);
    } else {
      resetView();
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

  return createPortal(
    <div
      className="fixed inset-0 z-[75] flex items-center justify-center bg-slate-950/92 backdrop-blur-xs p-2 sm:p-3"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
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

        {/* Interactive Almost-Fullscreen Image Stage (Wheel Zoom + Left-Click Drag Pan) */}
        <div
          ref={viewportRef}
          onMouseDown={handleStageMouseDown}
          onDoubleClick={handleStageDoubleClick}
          className={`relative flex-1 min-h-0 overflow-hidden bg-slate-950 select-none flex items-center justify-center ${
            dataUrl ? (isPanning ? 'cursor-grabbing' : 'cursor-grab') : ''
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
                <img
                  src={dataUrl}
                  alt={`${isBefore ? 'Before' : 'After'} capture for ${task.title}`}
                  referrerPolicy="no-referrer"
                  draggable={false}
                  className="max-w-full max-h-full object-contain rounded-sm border border-white/[0.08] shadow-2xl shadow-black/60 select-none"
                />
              </div>

              {/* Subtle Interaction Hint */}
              <div
                onMouseDown={(e) => e.stopPropagation()}
                className="pointer-events-none absolute bottom-3 right-3 px-2.5 py-1 rounded-md bg-slate-950/80 border border-white/10 text-[11px] text-slate-400 backdrop-blur-xs"
              >
                Scroll to zoom · Drag to pan · Double-click to {isTransformed ? 'reset' : 'zoom'}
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


