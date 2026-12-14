import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import {
  Check,
  Crop,
  Loader2,
  Monitor,
  RefreshCw,
  RotateCcw,
  X,
} from 'lucide-react';
import {
  captureBrowserScreenFrame,
  captureDesktopScreensNow,
  deleteTaskCaptureFile,
  isDesktopCaptureSupported,
  processAndCropImageDataUrl,
  saveTaskCaptureImage,
  type NormalizedCropRect,
} from '../lib/captureService';
import type { CadenceDesktopScreenFrame } from '../types/desktop';
import { FIELD_LIMITS, type CaptureSlot, type Task } from '../types/models';
import { useWorkspace } from '../context/WorkspaceContext';

interface ScreenCaptureModalProps {
  open: boolean;
  task: Task | null;
  slot: CaptureSlot;
  onClose: () => void;
  onSaved?: (relativePath: string) => void;
}

export function ScreenCaptureModal({
  open,
  task,
  slot,
  onClose,
  onSaved,
}: ScreenCaptureModalProps) {
  const { settings, updateTaskCapture } = useWorkspace();
  const desktopSupported = isDesktopCaptureSupported();

  const [screens, setScreens] = useState<CadenceDesktopScreenFrame[]>([]);
  const [activeScreenIdx, setActiveScreenIdx] = useState(0);
  const [capturing, setCapturing] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);

  const [cropRect, setCropRect] = useState<NormalizedCropRect | null>(null);
  const [isDraggingCrop, setIsDraggingCrop] = useState(false);
  const dragOriginRef = useRef<{ x: number; y: number } | null>(null);
  const imageStageRef = useRef<HTMLDivElement | null>(null);

  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);

  const startDirectRegionCapture = useCallback(async () => {
    setCapturing(true);
    setErrorMsg(null);
    setCropRect(null);
    setScreens([]);
    setActiveScreenIdx(0);

    try {
      if (desktopSupported) {
        const res = await captureDesktopScreensNow();
        if (!res.ok || !res.screens || res.screens.length === 0) {
          setErrorMsg(res.error || 'Could not capture screen for region selection.');
          return;
        }
        setScreens(res.screens);
        setActiveScreenIdx(0);
      } else {
        const res = await captureBrowserScreenFrame();
        if (!res.ok || !res.dataUrl) {
          setErrorMsg(res.error || 'Screen capture was canceled. Click Retake to try again.');
          return;
        }
        setScreens([
          {
            id: 'browser-screen',
            name: 'Screen',
            dataUrl: res.dataUrl,
            width: res.width || 1920,
            height: res.height || 1080,
          },
        ]);
        setActiveScreenIdx(0);
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Screen capture failed.');
    } finally {
      setCapturing(false);
    }
  }, [desktopSupported]);

  useEffect(() => {
    if (!open || !task) return;
    setSaving(false);
    setCaption(slot === 'before' ? task.beforeCaption || '' : task.afterCaption || '');
    void startDirectRegionCapture();
  }, [open, task, slot, startDirectRegionCapture]);

  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, onClose]);

  const activeScreen = screens[activeScreenIdx] || null;

  const getRelativePoint = (clientX: number, clientY: number): { x: number; y: number } | null => {
    const el = imageStageRef.current;
    if (!el) return null;
    const rect = el.getBoundingClientRect();
    if (rect.width <= 0 || rect.height <= 0) return null;
    return {
      x: Math.max(0, Math.min(1, (clientX - rect.left) / rect.width)),
      y: Math.max(0, Math.min(1, (clientY - rect.top) / rect.height)),
    };
  };

  const handleCropPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    dragOriginRef.current = pt;
    setIsDraggingCrop(true);
    setCropRect({ x: pt.x, y: pt.y, width: 0, height: 0 });
  };

  const handleCropPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCrop || !dragOriginRef.current) return;
    const pt = getRelativePoint(e.clientX, e.clientY);
    if (!pt) return;
    const origin = dragOriginRef.current;
    setCropRect({
      x: Math.min(origin.x, pt.x),
      y: Math.min(origin.y, pt.y),
      width: Math.abs(pt.x - origin.x),
      height: Math.abs(pt.y - origin.y),
    });
  };

  const handleCropPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isDraggingCrop) return;
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
    setIsDraggingCrop(false);
    dragOriginRef.current = null;
    setCropRect((prev) => (prev && prev.width >= 0.015 && prev.height >= 0.015 ? prev : null));
  };

  const hasValidRegion = Boolean(cropRect && cropRect.width >= 0.015 && cropRect.height >= 0.015);

  const handleSaveCapture = async () => {
    if (!task || !activeScreen || !hasValidRegion || !cropRect) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const processed = await processAndCropImageDataUrl(activeScreen.dataUrl, cropRect);
      const backupDir = settings?.jsonBackupPath || '';
      const saved = await saveTaskCaptureImage({
        taskId: task.id,
        slot,
        dataUrl: processed.dataUrl,
        backupDir,
      });
      if (!saved.ok || !saved.relativePath) {
        setErrorMsg(saved.error || 'Failed to save region capture.');
        return;
      }

      const previousPath =
        slot === 'before' ? task.beforeImagePath : task.afterImagePath;
      const nowIso = new Date().toISOString();
      const trimmedCaption = caption.trim();

      if (slot === 'before') {
        await updateTaskCapture(task.id, {
          beforeImagePath: saved.relativePath,
          beforeCaption: trimmedCaption || null,
          beforeCapturedAt: nowIso,
        });
      } else {
        await updateTaskCapture(task.id, {
          afterImagePath: saved.relativePath,
          afterCaption: trimmedCaption || null,
          afterCapturedAt: nowIso,
        });
      }

      if (previousPath && previousPath !== saved.relativePath) {
        void deleteTaskCaptureFile(previousPath, backupDir);
      }

      onSaved?.(saved.relativePath);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save region capture.');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !task) return null;

  const isBefore = slot === 'before';
  const cropPixelDims =
    activeScreen && hasValidRegion && cropRect
      ? {
          w: Math.round(cropRect.width * activeScreen.width),
          h: Math.round(cropRect.height * activeScreen.height),
        }
      : null;

  return createPortal(
    <div
      className="fixed inset-0 z-[70] flex items-center justify-center bg-slate-950/90 backdrop-blur-xs p-2.5 sm:p-4"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="w-full max-w-6xl rounded-xl border border-slate-700/90 bg-[#0F131C] text-slate-100 shadow-2xl shadow-black/80 flex flex-col max-h-[94vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Compact Region Capture Header */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08] bg-[#121722] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-8 h-8 rounded-lg border flex items-center justify-center shrink-0 ${
                isBefore
                  ? 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                  : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
              }`}
            >
              <Crop className="w-4 h-4" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-[14.5px] font-semibold text-slate-100">
                  {isBefore ? 'Region Capture — Before' : 'Region Capture — After'}
                </h2>
                <span className="text-[12.5px] text-slate-400 truncate max-w-[320px]">
                  · {task.title}
                </span>
                {cropPixelDims && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">·</span>
                    <span className="text-[12px] font-mono tabular-nums text-blue-300 font-medium">
                      {cropPixelDims.w} × {cropPixelDims.h} px
                    </span>
                  </>
                )}
              </div>
              <p className="text-[12px] text-slate-400">
                Click and drag directly on the screen below to select the region to capture.
              </p>
            </div>
          </div>

          <div className="flex items-center gap-2 shrink-0">
            {/* Multi-monitor quick switcher (only shown if 2+ displays exist) */}
            {screens.length > 1 && (
              <div
                role="group"
                aria-label="Select display"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-950 border border-slate-700"
              >
                {screens.map((scr, idx) => (
                  <button
                    key={scr.id}
                    type="button"
                    onClick={() => {
                      setActiveScreenIdx(idx);
                      setCropRect(null);
                    }}
                    className={`h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                      activeScreenIdx === idx
                        ? 'bg-slate-800 text-slate-100'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    <Monitor className="w-3 h-3" />
                    <span>{scr.name || `Display ${idx + 1}`}</span>
                  </button>
                ))}
              </div>
            )}

            {hasValidRegion && (
              <button
                type="button"
                onClick={() => setCropRect(null)}
                className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12.5px] font-medium text-slate-200 transition-colors whitespace-nowrap"
              >
                <RotateCcw className="w-3.5 h-3.5" />
                <span>Clear Selection</span>
              </button>
            )}

            <button
              type="button"
              onClick={() => void startDirectRegionCapture()}
              disabled={capturing || saving}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[12.5px] font-medium text-slate-200 disabled:opacity-50 transition-colors whitespace-nowrap"
              title="Re-capture screen"
            >
              <RefreshCw className={`w-3.5 h-3.5 ${capturing ? 'animate-spin' : ''}`} />
              <span>Retake</span>
            </button>

            <button
              type="button"
              onClick={onClose}
              disabled={saving}
              aria-label="Close region capture"
              className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Region Selection Canvas */}
        <div className="flex-1 overflow-y-auto p-4 space-y-3.5">
          {errorMsg && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/50 px-4 py-2.5 text-[13px] text-red-200 flex flex-wrap items-center justify-between gap-2">
              <span>{errorMsg}</span>
              <button
                type="button"
                onClick={() => void startDirectRegionCapture()}
                className="text-xs font-semibold text-white underline hover:no-underline whitespace-nowrap"
              >
                Try Again
              </button>
            </div>
          )}

          {capturing ? (
            <div className="py-24 flex flex-col items-center justify-center gap-3 text-slate-400">
              <Loader2 className="w-6 h-6 animate-spin text-blue-400" />
              <p className="text-sm">Capturing screen for region selection...</p>
            </div>
          ) : activeScreen ? (
            <>
              <div className="rounded-xl border border-slate-800 bg-slate-950 p-2.5 flex items-center justify-center overflow-hidden">
                <div
                  ref={imageStageRef}
                  onPointerDown={handleCropPointerDown}
                  onPointerMove={handleCropPointerMove}
                  onPointerUp={handleCropPointerUp}
                  className="relative inline-block max-w-full select-none cursor-crosshair touch-none"
                >
                  <img
                    src={activeScreen.dataUrl}
                    alt={activeScreen.name}
                    draggable={false}
                    referrerPolicy="no-referrer"
                    className="block max-w-full max-h-[60vh] w-auto h-auto rounded-md pointer-events-none"
                  />

                  {/* Instruction prompt before drag */}
                  {!cropRect && (
                    <div className="pointer-events-none absolute inset-0 flex items-center justify-center bg-slate-950/30 rounded-md">
                      <div className="px-4 py-2 rounded-lg bg-slate-950/85 border border-blue-500/50 text-[13px] font-medium text-blue-100 shadow-lg">
                        Click and drag to select capture region
                      </div>
                    </div>
                  )}

                  {/* Active Region Selection Box + Darkened Mask */}
                  {cropRect && cropRect.width > 0.004 && cropRect.height > 0.004 && (
                    <>
                      <div
                        className="pointer-events-none absolute left-0 right-0 top-0 bg-slate-950/60"
                        style={{ height: `${cropRect.y * 100}%` }}
                      />
                      <div
                        className="pointer-events-none absolute left-0 right-0 bottom-0 bg-slate-950/60"
                        style={{
                          height: `${Math.max(0, 1 - cropRect.y - cropRect.height) * 100}%`,
                        }}
                      />
                      <div
                        className="pointer-events-none absolute left-0 bg-slate-950/60"
                        style={{
                          top: `${cropRect.y * 100}%`,
                          height: `${cropRect.height * 100}%`,
                          width: `${cropRect.x * 100}%`,
                        }}
                      />
                      <div
                        className="pointer-events-none absolute right-0 bg-slate-950/60"
                        style={{
                          top: `${cropRect.y * 100}%`,
                          height: `${cropRect.height * 100}%`,
                          width: `${Math.max(0, 1 - cropRect.x - cropRect.width) * 100}%`,
                        }}
                      />
                      <div
                        className="pointer-events-none absolute border-2 border-blue-400 shadow-[0_0_0_1px_rgba(15,23,42,0.85)]"
                        style={{
                          left: `${cropRect.x * 100}%`,
                          top: `${cropRect.y * 100}%`,
                          width: `${cropRect.width * 100}%`,
                          height: `${cropRect.height * 100}%`,
                        }}
                      />
                    </>
                  )}
                </div>
              </div>

              {/* Optional Caption Input */}
              <div className="flex flex-col sm:flex-row sm:items-center gap-2">
                <label
                  htmlFor="capture-caption-input"
                  className="text-[12.5px] font-medium text-slate-300 whitespace-nowrap shrink-0"
                >
                  Caption (Optional)
                </label>
                <input
                  id="capture-caption-input"
                  type="text"
                  maxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
                  value={caption}
                  onChange={(e) => setCaption(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter' && hasValidRegion && !saving) {
                      e.preventDefault();
                      void handleSaveCapture();
                    }
                  }}
                  placeholder={
                    isBefore
                      ? 'e.g., Before: Clash at Level 8 mechanical duct & beam'
                      : 'e.g., After: Rerouted duct clearance verified at 150mm'
                  }
                  className="flex-1 h-9 px-3 text-sm rounded-lg border border-slate-700 bg-slate-950 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-blue-500"
                />
              </div>
            </>
          ) : (
            <div className="py-16 text-center space-y-3">
              <p className="text-sm text-slate-300">
                Ready to capture your screen for region selection.
              </p>
              <button
                type="button"
                onClick={() => void startDirectRegionCapture()}
                className="h-9 px-4 inline-flex items-center gap-2 rounded-lg bg-blue-600 hover:bg-blue-700 text-sm font-medium text-white transition-colors"
              >
                <Crop className="w-4 h-4" />
                <span>Start Region Capture</span>
              </button>
            </div>
          )}
        </div>

        {/* Footer */}
        <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 border-t border-white/[0.08] bg-[#121722] shrink-0">
          <span className="text-[12px] text-slate-400">
            {hasValidRegion
              ? 'Drag again anytime to adjust the selected region.'
              : 'Drag a rectangle on the screen above to enable saving.'}
          </span>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg border border-slate-700 bg-transparent hover:bg-slate-800 text-sm font-medium text-slate-300 transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !activeScreen || !hasValidRegion}
              onClick={() => void handleSaveCapture()}
              className={`h-9 px-4 inline-flex items-center gap-2 rounded-lg text-sm font-semibold text-white transition-colors whitespace-nowrap disabled:opacity-45 ${
                isBefore
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {saving ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <Check className="w-4 h-4" />
              )}
              <span>
                {saving
                  ? 'Saving...'
                  : isBefore
                    ? 'Save Before Capture'
                    : 'Save After Capture'}
              </span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
