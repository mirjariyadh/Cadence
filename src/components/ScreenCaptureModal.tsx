import React, { useCallback, useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { RefreshCw, X } from 'lucide-react';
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
import { ScreenshotMarkupModal } from './ScreenshotMarkupModal';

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

  // Stage: 'snipping' (native Electron overlay or browser fullscreen snip), 'markup' (ScreenshotMarkupModal), 'error'
  const [stage, setStage] = useState<'snipping' | 'markup' | 'error'>('snipping');
  const [croppedCapture, setCroppedCapture] = useState<CroppedCaptureResult | null>(null);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [caption, setCaption] = useState('');
  const [saving, setSaving] = useState(false);

  // Web-preview fallback Greenshot-style fullscreen snip state (zero React renders during drag)
  const [browserSnapshot, setBrowserSnapshot] = useState<BrowserSnapshotState | null>(null);
  const browserDraggingRef = useRef(false);
  const browserOriginRef = useRef<{ x: number; y: number } | null>(null);
  const browserImgRef = useRef<HTMLImageElement | null>(null);
  const browserSelBoxRef = useRef<HTMLDivElement | null>(null);
  const browserBadgeRef = useRef<HTMLDivElement | null>(null);
  const browserMoveRafRef = useRef<number>(0);
  const browserLatestPtrRef = useRef<{ x: number; y: number } | null>(null);
  const browserLastBadgeTextRef = useRef('');
  const activeRunIdRef = useRef(0);
  const snipInFlightRef = useRef(false);
  const launchedKeyRef = useRef<string | null>(null);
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
    browserDraggingRef.current = false;
    browserOriginRef.current = null;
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
        setStage('markup');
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

  // Escape cancels browser snip overlay or error modal (ScreenshotMarkupModal handles Escape in markup stage)
  useEffect(() => {
    if (!open || stage === 'markup') return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !saving) {
        e.preventDefault();
        onCloseRef.current();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [open, saving, stage]);

  const hideBrowserSelectionVisuals = () => {
    if (browserSelBoxRef.current) browserSelBoxRef.current.style.display = 'none';
    if (browserBadgeRef.current) browserBadgeRef.current.style.display = 'none';
    browserLastBadgeTextRef.current = '';
  };

  const handleBrowserPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (e.button === 2) {
      e.preventDefault();
      onClose();
      return;
    }
    if (e.button !== 0) return;
    e.preventDefault();
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch {
      // Ignore pointer capture errors
    }
    browserOriginRef.current = { x: e.clientX, y: e.clientY };
    browserDraggingRef.current = true;
    browserLatestPtrRef.current = { x: e.clientX, y: e.clientY };
    hideBrowserSelectionVisuals();
  };

  const handleBrowserPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!browserDraggingRef.current || !browserOriginRef.current || !browserSnapshot) return;
    browserLatestPtrRef.current = { x: e.clientX, y: e.clientY };
    if (browserMoveRafRef.current) return;
    browserMoveRafRef.current = window.requestAnimationFrame(() => {
      browserMoveRafRef.current = 0;
      const ptr = browserLatestPtrRef.current;
      const origin = browserOriginRef.current;
      const boxEl = browserSelBoxRef.current;
      const badgeEl = browserBadgeRef.current;
      if (!ptr || !origin || !boxEl || !badgeEl) return;

      const rx = Math.round(Math.min(origin.x, ptr.x));
      const ry = Math.round(Math.min(origin.y, ptr.y));
      const rw = Math.round(Math.abs(ptr.x - origin.x));
      const rh = Math.round(Math.abs(ptr.y - origin.y));

      if (rw < 2 && rh < 2) {
        hideBrowserSelectionVisuals();
        return;
      }

      boxEl.style.display = 'block';
      boxEl.style.transform = `translate3d(${rx}px, ${ry}px, 0)`;
      boxEl.style.width = `${Math.max(2, rw)}px`;
      boxEl.style.height = `${Math.max(2, rh)}px`;

      const imgRect = browserImgRef.current?.getBoundingClientRect();
      const scaleX = imgRect && imgRect.width > 0 ? browserSnapshot.width / imgRect.width : 1;
      const scaleY = imgRect && imgRect.height > 0 ? browserSnapshot.height / imgRect.height : 1;
      const pxW = Math.max(1, Math.round(rw * scaleX));
      const pxH = Math.max(1, Math.round(rh * scaleY));
      const label = `${pxW} × ${pxH} px`;
      if (label !== browserLastBadgeTextRef.current) {
        browserLastBadgeTextRef.current = label;
        badgeEl.textContent = label;
      }

      const vw = window.innerWidth;
      const vh = window.innerHeight;
      const bx = ptr.x + 128 > vw ? Math.max(8, ptr.x - 122) : ptr.x + 14;
      const by = ptr.y + 44 > vh ? Math.max(8, ptr.y - 38) : ptr.y + 16;
      badgeEl.style.display = 'block';
      badgeEl.style.transform = `translate3d(${Math.round(bx)}px, ${Math.round(by)}px, 0)`;
    });
  };

  const handleBrowserPointerUp = async (e: React.PointerEvent<HTMLDivElement>) => {
    if (!browserDraggingRef.current || !browserOriginRef.current || !browserSnapshot) return;
    const origin = browserOriginRef.current;
    const x = Math.min(origin.x, e.clientX);
    const y = Math.min(origin.y, e.clientY);
    const width = Math.abs(e.clientX - origin.x);
    const height = Math.abs(e.clientY - origin.y);

    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch {
      // Ignore release errors
    }

    if (browserMoveRafRef.current) {
      window.cancelAnimationFrame(browserMoveRafRef.current);
      browserMoveRafRef.current = 0;
    }
    browserDraggingRef.current = false;
    browserOriginRef.current = null;
    hideBrowserSelectionVisuals();

    if (width < 6 || height < 6) {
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
      setCroppedCapture(processed);
      setStage('markup');
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Failed to crop selected region.');
      setStage('error');
    }
  };

  const handleSaveCapture = async (overrideDataUrl?: string) => {
    const dataUrlToSave = overrideDataUrl ?? croppedCapture?.dataUrl;
    if (!task || !dataUrlToSave) return;
    setSaving(true);
    setErrorMsg(null);
    try {
      const backupDir = settings?.jsonBackupPath || '';
      const saved = await saveTaskCaptureImage({
        taskId: subTask ? `${task.id}_${subTask.id}` : task.id,
        slot,
        dataUrl: dataUrlToSave,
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

    const greenshotCursor =
      'url("data:image/svg+xml,%3Csvg xmlns=\'http://www.w3.org/2000/svg\' width=\'25\' height=\'25\' viewBox=\'0 0 25 25\'%3E%3Cpath d=\'M12.5 1v9M12.5 15v9M1 12.5h9M15 12.5h9\' stroke=\'%23000000\' stroke-width=\'3\' stroke-linecap=\'square\'/%3E%3Cpath d=\'M12.5 1v9M12.5 15v9M1 12.5h9M15 12.5h9\' stroke=\'%23ffffff\' stroke-width=\'1.5\' stroke-linecap=\'square\'/%3E%3Ccircle cx=\'12.5\' cy=\'12.5\' r=\'1.2\' fill=\'%2342D5F5\' stroke=\'%23000000\' stroke-width=\'0.75\'/%3E%3C/svg%3E") 12 12, crosshair';

    return createPortal(
      <div
        className="fixed inset-0 z-[90] select-none overflow-hidden touch-none"
        style={{ cursor: greenshotCursor }}
        onPointerDown={handleBrowserPointerDown}
        onPointerMove={handleBrowserPointerMove}
        onPointerUp={(e) => void handleBrowserPointerUp(e)}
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

        {/* GPU-composited selection box (updated via DOM refs, zero React renders during drag) */}
        <div
          ref={browserSelBoxRef}
          className="fixed top-0 left-0 pointer-events-none border-2 border-[#42D5F5] bg-[#42D5F5]/12 shadow-[0_0_0_1px_rgba(15,23,42,0.7)] will-change-[transform,width,height]"
          style={{ display: 'none' }}
        >
          <span className="absolute -top-[4px] -left-[4px] w-[7px] h-[7px] bg-[#42D5F5] border border-white" />
          <span className="absolute -top-[4px] -right-[4px] w-[7px] h-[7px] bg-[#42D5F5] border border-white" />
          <span className="absolute -bottom-[4px] -left-[4px] w-[7px] h-[7px] bg-[#42D5F5] border border-white" />
          <span className="absolute -bottom-[4px] -right-[4px] w-[7px] h-[7px] bg-[#42D5F5] border border-white" />
        </div>

        {/* Live floating dimension badge near cursor while dragging */}
        <div
          ref={browserBadgeRef}
          className="fixed top-0 left-0 pointer-events-none px-2 py-0.5 rounded-[4px] bg-[#0B0F14]/92 border border-[#42D5F5]/75 text-slate-50 font-mono tabular-nums text-[12px] font-semibold shadow-lg whitespace-nowrap will-change-transform"
          style={{ display: 'none' }}
        />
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

  // Direct to Screenshot Markup window immediately after capture
  if (!croppedCapture) return null;

  const taskLabel = subTask ? `${task.title} › ${subTask.title}` : task.title;
  return (
    <ScreenshotMarkupModal
      initialDataUrl={croppedCapture.dataUrl}
      title={`${isBefore ? 'Before' : 'After'} Capture · ${taskLabel}`}
      saveLabel={saving ? 'Saving...' : 'Save Capture'}
      saving={saving}
      errorMsg={errorMsg}
      onRetake={() => void launchDirectRegionSnip()}
      caption={caption}
      onCaptionChange={setCaption}
      captionMaxLength={FIELD_LIMITS.CAPTURE_CAPTION_MAX}
      captionPlaceholder={
        isBefore
          ? 'Optional caption — e.g., Clash #1123 at Level 8 duct & structural beam'
          : 'Optional caption — e.g., Clash #1123 resolved at Level 8'
      }
      onSave={(result) => {
        void handleSaveCapture(`data:${result.mimeType};base64,${result.data}`);
      }}
      onCancel={() => {
        if (!saving) onClose();
      }}
    />
  );
}
