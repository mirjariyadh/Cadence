import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Check, Crop, Loader2, RefreshCw, X } from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  captureBrowserScreenFrame,
  deleteTaskCaptureFile,
  isDesktopRegionSnipSupported,
  processAndCropImageDataUrl,
  saveTaskCaptureImage,
  startDesktopRegionSnip,
} from '../lib/captureService';
import { FIELD_LIMITS, type CaptureSlot, type Task, type TaskSubItem } from '../types/models';

interface ScreenCaptureModalProps {
  open: boolean;
  task: Task | null;
  subTask?: TaskSubItem | null;
  slot: CaptureSlot;
  onClose: () => void;
  onSaved?: (relativePath: string) => void;
}

interface CroppedCaptureResult {
  dataUrl: string;
  width: number;
  height: number;
}

interface BrowserSnapshotState {
  dataUrl: string;
  width: number;
  height: number;
}

interface PixelSelectionBox {
  x: number;
  y: number;
  width: number;
  height: number;
}

export function ScreenCaptureModal({
  open,
  task,
  subTask = null,
  slot,
  onClose,
  onSaved,
}: ScreenCaptureModalProps) {
  const { settings, updateTaskCapture, updateSubTaskCapture } = useWorkspace();
  const desktopSnipSupported = isDesktopRegionSnipSupported();

  // Stage: 'snipping' (native Electron overlay or browser fullscreen snip), 'confirm' (Caption & Confirm popup), 'error'
  const [stage, setStage] = useState<'snipping' | 'confirm' | 'error'>('snipping');
  const [croppedCapture, setCroppedCapture] = useState<CroppedCaptureResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);

  // Web-preview fallback Greenshot-style fullscreen snip state
  const [browserSnapshot, setBrowserSnapshot] = useState<BrowserSnapshotState | null>(null);
  const [browserDragging, setBrowserDragging] = useState(false);
  const [browserSelBox, setBrowserSelBox] = useState<PixelSelectionBox | null>(null);
  const [browserCursor, setBrowserCursor] = useState<{ x: number; y: number } | null>(null);
  const browserOriginRef = useRef<{ x: number; y: number } | null>(null);
  const browserImgRef = useRef<HTMLImageElement | null>(null);
  const browserMoveRafRef = useRef<number>(0);
  const browserLatestPtrRef = useRef<{ x: number; y: number } | null>(null);
  const activeRunIdRef = useRef(0);
  const snipInFlightRef = useRef(false);
  const launchedKeyRef = useRef<string | null>(null);
  const captionInputRef = useRef<HTMLInputElement | null>(null);
  const onCloseRef = useRef(onClose);
  const taskRef = useRef(task);
  const subTaskRef = useRef(subTask);

  onCloseRef.current = onClose;
  taskRef.current = task;
  subTaskRef.current = subTask;

  const taskId = task?.id ?? null;
  const subTaskId = subTask?.id ?? null;

  const launchDirectRegionSnip = useCallback(async () => {
    if (snipInFlightRef.current) return;
    snipInFlightRef.current = true;
    const runId = ++activeRunIdRef.current;
    setStage('snipping');
    setCroppedCapture(null);
    setBrowserSnapshot(null);
    setBrowserSelBox(null);
    setBrowserDragging(false);
    setErrorMsg(null);

    if (desktopSnipSupported) {
      try {
        const res = await startDesktopRegionSnip();
        if (activeRunIdRef.current !== runId) return;

        if (res.canceled) {
          onCloseRef.current();
          return;
        }
        if (!res.ok || !res.dataUrl) {
          setErrorMsg(res.error || 'Screen region capture failed.');
          setStage('error');
          return;
        }

        setCroppedCapture({
          dataUrl: res.dataUrl,
          width: res.width || 0,
          height: res.height || 0,
        });
        setStage('confirm');
      } catch (err) {
        if (activeRunIdRef.current !== runId) return;
        setErrorMsg(err instanceof Error ? err.message : 'Screen region capture failed.');
        setStage('error');
      } finally {
        if (activeRunIdRef.current === runId) {
          snipInFlightRef.current = false;
        }
      }
      return;
    }

    // Browser preview fallback: capture screen frame then show fullscreen Greenshot-style drag overlay
    try {
      const res = await captureBrowserScreenFrame();
      if (activeRunIdRef.current !== runId) return;
      if (!res.ok || !res.dataUrl) {
        onCloseRef.current();
        return;
      }
      setBrowserSnapshot({
        dataUrl: res.dataUrl,
        width: res.width || window.innerWidth,
        height: res.height || window.innerHeight,
      });
    } catch (err) {
      if (activeRunIdRef.current !== runId) return;
      setErrorMsg(err instanceof Error ? err.message : 'Screen capture was canceled.');
      setStage('error');
    } finally {
      if (activeRunIdRef.current === runId) {
        snipInFlightRef.current = false;
      }
    }
  }, [desktopSnipSupported]);

  useEffect(() => {
    if (!open || !taskId) {
      launchedKeyRef.current = null;
      return;
    }
    const sessionKey = `${taskId}:${subTaskId ?? ''}:${slot}`;
    if (launchedKeyRef.current === sessionKey) {
      return;
    }
    launchedKeyRef.current = sessionKey;
    const currentTarget = subTaskRef.current ?? taskRef.current;
    setSaving(false);
    setCaption(
      slot === 'before' ? currentTarget?.beforeCaption || '' : currentTarget?.afterCaption || ''
    );
    void launchDirectRegionSnip();
  }, [open, taskId, subTaskId, slot, launchDirectRegionSnip]);

  // Auto-focus Caption input when Caption & Confirm popup opens
  useEffect(() => {
    if (stage === 'confirm') {
      const timer = window.setTimeout(() => {
        captionInputRef.current?.focus();
      }, 40);
      return () => window.clearTimeout(timer);
    }
  }, [stage]);

  // Escape cancels browser snip overlay or closes Caption & Confirm / error modal
  useEffect(() => {
    if (!open) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving]);

  const handleBrowserMouseDown = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    browserOriginRef.current = { x: e.clientX, y: e.clientY };
    setBrowserDragging(true);
    setBrowserCursor({ x: e.clientX, y: e.clientY });
    setBrowserSelBox({ x: e.clientX, y: e.clientY, width: 0, height: 0 });
  };

  const handleBrowserMouseMove = (e: React.MouseEvent<HTMLDivElement>) => {
    browserLatestPtrRef.current = { x: e.clientX, y: e.clientY };
    if (browserMoveRafRef.current) return;
    browserMoveRafRef.current = window.requestAnimationFrame(() => {
      browserMoveRafRef.current = 0;
      const ptr = browserLatestPtrRef.current;
      if (!ptr) return;
      setBrowserCursor(ptr);
      const origin = browserOriginRef.current;
      if (!origin) return;
      const x = Math.min(origin.x, ptr.x);
      const y = Math.min(origin.y, ptr.y);
      const width = Math.abs(ptr.x - origin.x);
      const height = Math.abs(ptr.y - origin.y);
      setBrowserSelBox({ x, y, width, height });
    });
  };

  const handleBrowserMouseUp = async (e: React.MouseEvent<HTMLDivElement>) => {
    if (!browserDragging || !browserOriginRef.current || !browserSnapshot) return;
    const origin = browserOriginRef.current;
    const x = Math.min(origin.x, e.clientX);
    const y = Math.min(origin.y, e.clientY);
    const width = Math.abs(e.clientX - origin.x);
    const height = Math.abs(e.clientY - origin.y);

    if (browserMoveRafRef.current) {
      window.cancelAnimationFrame(browserMoveRafRef.current);
      browserMoveRafRef.current = 0;
    }
    setBrowserDragging(false);
    browserOriginRef.current = null;

    if (width < 6 || height < 6) {
      setBrowserSelBox(null);
      return;
    }

    const imgEl = browserImgRef.current;
    const rect = imgEl ? imgEl.getBoundingClientRect() : null;
    const stageLeft = rect ? rect.left : 0;
    const stageTop = rect ? rect.top : 0;
    const stageW = rect && rect.width > 0 ? rect.width : window.innerWidth;
    const stageH = rect && rect.height > 0 ? rect.height : window.innerHeight;

    const nx = Math.max(0, Math.min(1, (x - stageLeft) / stageW));
    const ny = Math.max(0, Math.min(1, (y - stageTop) / stageH));
    const nw = Math.max(0.005, Math.min(1 - nx, width / stageW));
    const nh = Math.max(0.005, Math.min(1 - ny, height / stageH));

    try {
      const processed = await processAndCropImageDataUrl(browserSnapshot.dataUrl, {
        x: nx,
        y: ny,
        width: nw,
        height: nh,
      });
      setBrowserSnapshot(null);
      setBrowserSelBox(null);
      setCroppedCapture(processed);
      setStage('confirm');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to crop selected region.');
      setStage('error');
    }
  };

  const handleSaveCapture = async () => {
    if (!task || !croppedCapture) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const backupDir = settings?.jsonBackupPath || '';
      const saved = await saveTaskCaptureImage({
        taskId: subTask ? `${task.id}_${subTask.id}` : task.id,
        slot,
        dataUrl: croppedCapture.dataUrl,
        backupDir,
      });

      if (!saved.ok || !saved.relativePath) {
        setErrorMsg(saved.error || 'Failed to save capture PNG.');
        return;
      }

      const targetObj = subTask ?? task;
      const previousPath = slot === 'before' ? targetObj.beforeImagePath : targetObj.afterImagePath;
      const nowIso = new Date().toISOString();
      const trimmedCaption = caption.trim();

      const patch =
        slot === 'before'
          ? {
              beforeImagePath: saved.relativePath,
              beforeCaption: trimmedCaption || null,
              beforeCapturedAt: nowIso,
            }
          : {
              afterImagePath: saved.relativePath,
              afterCaption: trimmedCaption || null,
              afterCapturedAt: nowIso,
            };

      if (subTask) {
        await updateSubTaskCapture(task.id, subTask.id, patch);
      } else {
        await updateTaskCapture(task.id, patch);
      }

      if (previousPath && previousPath !== saved.relativePath) {
        void deleteTaskCaptureFile(previousPath, backupDir);
      }

      onSaved?.(saved.relativePath);
      onClose();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Unable to save capture.');
    } finally {
      setSaving(false);
    }
  };

  if (!open || !task) return null;

  const isBefore = slot === 'before';

  // While native Electron transparent snipping overlay is active, render nothing in the main window
  if (stage === 'snipping' && desktopSnipSupported) {
    return null;
  }

  // Browser preview fallback: fullscreen Greenshot-style drag-to-snip overlay
  if (stage === 'snipping' && !desktopSnipSupported) {
    if (!browserSnapshot) return null;

    const vw = window.innerWidth;
    const vh = window.innerHeight;
    const imgRect = browserImgRef.current?.getBoundingClientRect();
    const scaleX =
      imgRect && imgRect.width > 0 ? browserSnapshot.width / imgRect.width : 1;
    const scaleY =
      imgRect && imgRect.height > 0 ? browserSnapshot.height / imgRect.height : 1;
    const livePxW = browserSelBox ? Math.max(1, Math.round(browserSelBox.width * scaleX)) : 0;
    const livePxH = browserSelBox ? Math.max(1, Math.round(browserSelBox.height * scaleY)) : 0;

    const hasSel = Boolean(browserSelBox && browserSelBox.width >= 2 && browserSelBox.height >= 2);
    const badgeLeft = browserCursor
      ? browserCursor.x + 128 > vw
        ? Math.max(8, browserCursor.x - 122)
        : browserCursor.x + 14
      : 16;
    const badgeTop = browserCursor
      ? browserCursor.y + 44 > vh
        ? Math.max(8, browserCursor.y - 38)
        : browserCursor.y + 16
      : 16;

    return createPortal(
      <div
        className="fixed inset-0 z-[90] cursor-crosshair select-none overflow-hidden bg-slate-950"
        onMouseDown={handleBrowserMouseDown}
        onMouseMove={handleBrowserMouseMove}
        onMouseUp={(e) => void handleBrowserMouseUp(e)}
        onContextMenu={(e) => {
          e.preventDefault();
          onClose();
        }}
      >
        <img
          ref={browserImgRef}
          src={browserSnapshot.dataUrl}
          alt="Screen snapshot for region selection"
          draggable={false}
          referrerPolicy="no-referrer"
          className="fixed inset-0 w-full h-full object-fill pointer-events-none"
        />

        {/* Dim overlay (rgba(15, 23, 42, 0.38)) outside selection */}
        {!hasSel ? (
          <div className="fixed inset-0 pointer-events-none bg-[rgba(15,23,42,0.38)]" />
        ) : (
          browserSelBox && (
            <>
              <div
                className="fixed left-0 right-0 top-0 pointer-events-none bg-[rgba(15,23,42,0.38)]"
                style={{ height: browserSelBox.y }}
              />
              <div
                className="fixed left-0 right-0 bottom-0 pointer-events-none bg-[rgba(15,23,42,0.38)]"
                style={{ top: browserSelBox.y + browserSelBox.height }}
              />
              <div
                className="fixed left-0 pointer-events-none bg-[rgba(15,23,42,0.38)]"
                style={{
                  top: browserSelBox.y,
                  height: browserSelBox.height,
                  width: browserSelBox.x,
                }}
              />
              <div
                className="fixed right-0 pointer-events-none bg-[rgba(15,23,42,0.38)]"
                style={{
                  top: browserSelBox.y,
                  height: browserSelBox.height,
                  left: browserSelBox.x + browserSelBox.width,
                }}
              />

              {/* Crisp #38BDF8 2px border + 4 corner handles */}
              <div
                className="fixed pointer-events-none border-2 border-[#38BDF8] shadow-[0_0_0_1px_rgba(15,23,42,0.55)]"
                style={{
                  left: browserSelBox.x,
                  top: browserSelBox.y,
                  width: browserSelBox.width,
                  height: browserSelBox.height,
                }}
              >
                <span className="absolute -top-[5px] -left-[5px] w-2 h-2 bg-[#38BDF8] border border-white" />
                <span className="absolute -top-[5px] -right-[5px] w-2 h-2 bg-[#38BDF8] border border-white" />
                <span className="absolute -bottom-[5px] -left-[5px] w-2 h-2 bg-[#38BDF8] border border-white" />
                <span className="absolute -bottom-[5px] -right-[5px] w-2 h-2 bg-[#38BDF8] border border-white" />
              </div>
            </>
          )
        )}

        {/* Crosshair guide lines before dragging */}
        {!browserDragging && browserCursor && (
          <>
            <div
              className="fixed left-0 right-0 h-px pointer-events-none bg-[#38BDF8]/45"
              style={{ top: browserCursor.y }}
            />
            <div
              className="fixed top-0 bottom-0 w-px pointer-events-none bg-[#38BDF8]/45"
              style={{ left: browserCursor.x }}
            />
          </>
        )}

        {/* Top floating hint */}
        <div className="fixed top-4 left-1/2 -translate-x-1/2 pointer-events-none px-3.5 py-1.5 rounded-lg bg-slate-900/85 border border-slate-500/35 text-slate-100 text-[12.5px] font-medium shadow-lg whitespace-nowrap">
          Drag to select area · Press ESC to cancel
        </div>

        {/* Live floating dimension badge near cursor */}
        {hasSel && browserCursor && (
          <div
            className="fixed pointer-events-none px-2.5 py-1 rounded-md bg-slate-900/92 border border-[#38BDF8]/75 text-slate-50 font-mono tabular-nums text-[12px] font-semibold shadow-lg whitespace-nowrap"
            style={{ left: badgeLeft, top: badgeTop }}
          >
            {livePxW} × {livePxH} px
          </div>
        )}
      </div>,
      document.body
    );
  }

  // Error fallback dialog (if OS denied screen recording permission or capture failed)
  if (stage === 'error') {
    return createPortal(
      <div
        className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/75 backdrop-blur-xs p-4"
        onMouseDown={(e) => {
          if (e.target === e.currentTarget) onClose();
        }}
      >
        <div
          className="w-full max-w-md rounded-xl border border-slate-700 bg-[#0F131C] text-slate-100 shadow-2xl overflow-hidden"
          onClick={(e) => e.stopPropagation()}
        >
          <div className="flex items-center justify-between px-4 py-3 border-b border-white/[0.08] bg-[#121722]">
            <h2 className="text-sm font-semibold text-slate-100">Region Capture Unavailable</h2>
            <button
              type="button"
              onClick={onClose}
              aria-label="Close"
              className="p-1 rounded-md text-slate-400 hover:text-white hover:bg-slate-800"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-4 text-[13px] text-red-200 bg-red-950/25">
            {errorMsg || 'Unable to start region capture.'}
          </div>
          <div className="flex items-center justify-end gap-2 px-4 py-3 border-t border-white/[0.08] bg-[#121722]">
            <button
              type="button"
              onClick={onClose}
              className="h-8 px-3 rounded-lg border border-slate-700 text-xs font-medium text-slate-300 hover:bg-slate-800"
            >
              Close
            </button>
            <button
              type="button"
              onClick={() => void launchDirectRegionSnip()}
              className="h-8 px-3.5 inline-flex items-center gap-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-xs font-semibold text-white"
            >
              <RefreshCw className="w-3.5 h-3.5" />
              <span>Try Again</span>
            </button>
          </div>
        </div>
      </div>,
      document.body
    );
  }

  // Compact Caption & Confirm Popup after mouseup crop
  return createPortal(
    <div
      className="fixed inset-0 z-[80] flex items-center justify-center bg-slate-950/75 p-3 sm:p-5"
      onMouseDown={(e) => {
        if (e.target === e.currentTarget && !saving) onClose();
      }}
    >
      <div
        className="w-full max-w-xl rounded-xl border border-slate-700/90 bg-[#0F131C] text-slate-100 shadow-2xl shadow-black/80 flex flex-col max-h-[90vh] overflow-hidden"
        onClick={(e) => e.stopPropagation()}
      >
        {/* Compact Header */}
        <div className="flex items-center justify-between gap-3 px-4 py-3 border-b border-white/[0.08] bg-[#121722] shrink-0">
          <div className="flex items-center gap-2.5 min-w-0">
            <div
              className={`w-7 h-7 rounded-lg border flex items-center justify-center shrink-0 ${
                isBefore
                  ? 'bg-amber-500/12 border-amber-500/30 text-amber-300'
                  : 'bg-emerald-500/12 border-emerald-500/30 text-emerald-300'
              }`}
            >
              <Crop className="w-3.5 h-3.5" />
            </div>
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-1.5">
                <h2 className="text-[14px] font-semibold text-slate-100 whitespace-nowrap">
                  {isBefore ? 'Confirm Before Capture' : 'Confirm After Capture'}
                </h2>
                {croppedCapture && croppedCapture.width > 0 && croppedCapture.height > 0 && (
                  <>
                    <span className="text-slate-600" aria-hidden="true">
                      ·
                    </span>
                    <span className="text-[12px] font-mono tabular-nums text-sky-400">
                      {croppedCapture.width} × {croppedCapture.height} px
                    </span>
                  </>
                )}
              </div>
              <p className="text-[12px] text-slate-400 truncate">
                {subTask ? `${task.title} › ${subTask.title}` : task.title}
              </p>
            </div>
          </div>

          <button
            type="button"
            disabled={saving}
            onClick={onClose}
            aria-label="Cancel capture"
            className="p-1.5 rounded-lg text-slate-400 hover:text-slate-100 hover:bg-slate-800 transition-colors shrink-0"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        {/* Cropped Preview + Caption Input */}
        <div className="p-4 space-y-3.5 overflow-y-auto">
          {errorMsg && (
            <div className="rounded-lg border border-red-500/40 bg-red-950/45 px-3.5 py-2 text-[12.5px] text-red-200">
              {errorMsg}
            </div>
          )}

          {croppedCapture && (
            <div className="rounded-lg border border-slate-800 bg-slate-950 p-2.5 flex items-center justify-center overflow-hidden">
              <img
                src={croppedCapture.dataUrl}
                alt={`Cropped ${isBefore ? 'Before' : 'After'} preview`}
                referrerPolicy="no-referrer"
                className="max-w-full max-h-[46vh] w-auto h-auto object-contain rounded-sm"
              />
            </div>
          )}

          <div className="space-y-1.5">
            <label
              htmlFor="snip-caption-input"
              className="block text-[12.5px] font-medium text-slate-300"
            >
              Caption <span className="text-slate-500 font-normal">(Optional)</span>
            </label>
            <input
              ref={captionInputRef}
              id="snip-caption-input"
              type="text"
              maxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
              value={caption}
              onChange={(e) => setCaption(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !saving) {
                  e.preventDefault();
                  void handleSaveCapture();
                }
              }}
              placeholder={
                isBefore
                  ? 'e.g., Clash #1123 at Level 8 duct & structural beam'
                  : 'e.g., Clash #1123 resolved at Level 8'
              }
              className="w-full h-9 px-3 text-sm rounded-lg border border-slate-700 bg-slate-950 text-slate-100 placeholder:text-slate-500 focus:outline-none focus:border-sky-400"
            />
          </div>
        </div>

        {/* Compact Footer Actions */}
        <div className="flex items-center justify-between gap-2 px-4 py-3 border-t border-white/[0.08] bg-[#121722] shrink-0">
          <button
            type="button"
            disabled={saving}
            onClick={() => void launchDirectRegionSnip()}
            className="h-9 px-3 inline-flex items-center gap-1.5 rounded-lg border border-slate-700 bg-slate-900 hover:bg-slate-800 text-[13px] font-medium text-slate-200 disabled:opacity-45 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retake</span>
          </button>

          <div className="flex items-center gap-2">
            <button
              type="button"
              disabled={saving}
              onClick={onClose}
              className="h-9 px-3.5 rounded-lg border border-slate-700 bg-transparent hover:bg-slate-800 text-[13px] font-medium text-slate-300 transition-colors whitespace-nowrap"
            >
              Cancel
            </button>
            <button
              type="button"
              disabled={saving || !croppedCapture}
              onClick={() => void handleSaveCapture()}
              className={`h-9 px-4 inline-flex items-center gap-2 rounded-lg text-[13px] font-semibold text-white transition-colors whitespace-nowrap disabled:opacity-45 ${
                isBefore
                  ? 'bg-amber-600 hover:bg-amber-500'
                  : 'bg-emerald-600 hover:bg-emerald-500'
              }`}
            >
              {saving ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Check className="w-3.5 h-3.5" />
              )}
              <span>{saving ? 'Saving...' : 'Save Capture'}</span>
            </button>
          </div>
        </div>
      </div>
    </div>,
    document.body
  );
}
