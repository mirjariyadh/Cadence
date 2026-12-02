import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  GripVertical,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Square,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { formatTimerClock } from '../lib/formatters';

interface DocumentPictureInPictureApi {
  requestWindow: (options?: { width?: number; height?: number }) => Promise<Window>;
  window: Window | null;
}

declare global {
  interface Window {
    documentPictureInPicture?: DocumentPictureInPictureApi;
  }
}

interface FloatingTimerOverlayProps {
  onOpenWatchView: () => void;
  popoutTriggerNonce: number;
  onPopoutStateChange: (isOpen: boolean) => void;
}

export function FloatingTimerOverlay({
  onOpenWatchView,
  popoutTriggerNonce,
  onPopoutStateChange,
}: FloatingTimerOverlayProps) {
  const {
    projects,
    tasks,
    activeTimer,
    elapsedSeconds,
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
  } = useWorkspace();

  const [compact, setCompact] = useState(false);
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null);
  const [dragging, setDragging] = useState(false);

  const overlayRef = useRef<HTMLDivElement | null>(null);
  const dragOffsetRef = useRef<{ dx: number; dy: number }>({ dx: 0, dy: 0 });

  // Always-on-top Picture-in-Picture refs (Document PiP or Canvas Video fallback)
  const docPipWindowRef = useRef<Window | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const videoRef = useRef<HTMLVideoElement | null>(null);
  const [pipActive, setPipActive] = useState(false);

  // Refs to latest handlers for Document PiP window buttons
  const latestRef = useRef({
    activeTimer,
    elapsedSeconds,
    projectName: '',
    taskTitle: '',
    projectColor: '#2563EB',
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
  });

  const activeProject = activeTimer
    ? projects.find((p) => p.id === activeTimer.projectId)
    : undefined;
  const activeTask = activeTimer?.taskId
    ? tasks.find((t) => t.id === activeTimer.taskId)
    : undefined;

  const projectName = activeProject?.name || 'Active Project';
  const taskTitle = activeTask?.title || activeTimer?.description || 'Focused session';
  const projectColor = activeProject?.color || '#2563EB';
  const isRecording = Boolean(activeTimer && !activeTimer.isPaused);

  latestRef.current = {
    activeTimer,
    elapsedSeconds,
    projectName,
    taskTitle,
    projectColor,
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
  };

  useEffect(() => {
    onPopoutStateChange(pipActive);
  }, [pipActive, onPopoutStateChange]);

  // Keep dragged position inside viewport when window resizes
  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => {
        if (!prev || !overlayRef.current) return prev;
        const rect = overlayRef.current.getBoundingClientRect();
        return {
          x: Math.max(12, Math.min(prev.x, window.innerWidth - rect.width - 12)),
          y: Math.max(12, Math.min(prev.y, window.innerHeight - rect.height - 12)),
        };
      });
    };
    window.addEventListener('resize', handleResize);
    return () => window.removeEventListener('resize', handleResize);
  }, []);

  // Pointer drag handling
  const handleDragStart = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    dragOffsetRef.current = {
      dx: e.clientX - rect.left,
      dy: e.clientY - rect.top,
    };
    setPosition({ x: rect.left, y: rect.top });
    setDragging(true);
    e.currentTarget.setPointerCapture(e.pointerId);
  };

  const handleDragMove = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging || !overlayRef.current) return;
    const rect = overlayRef.current.getBoundingClientRect();
    const nextX = Math.max(
      12,
      Math.min(e.clientX - dragOffsetRef.current.dx, window.innerWidth - rect.width - 12)
    );
    const nextY = Math.max(
      12,
      Math.min(e.clientY - dragOffsetRef.current.dy, window.innerHeight - rect.height - 12)
    );
    setPosition({ x: nextX, y: nextY });
  };

  const handleDragEnd = (e: React.PointerEvent<HTMLButtonElement>) => {
    if (!dragging) return;
    setDragging(false);
    if (e.currentTarget.hasPointerCapture(e.pointerId)) {
      e.currentTarget.releasePointerCapture(e.pointerId);
    }
  };

  // Update Document PiP window contents every second
  const syncDocPipDom = useCallback(() => {
    const pipWin = docPipWindowRef.current;
    if (!pipWin || pipWin.closed) return;

    const { activeTimer: timer, elapsedSeconds: secs, projectName: pName, taskTitle: tTitle, projectColor: pColor } =
      latestRef.current;

    const clockEl = pipWin.document.getElementById('pip-clock');
    const projEl = pipWin.document.getElementById('pip-project');
    const taskEl = pipWin.document.getElementById('pip-task');
    const statusEl = pipWin.document.getElementById('pip-status');
    const dotEl = pipWin.document.getElementById('pip-dot');
    const handEl = pipWin.document.getElementById('pip-hand');
    const toggleBtn = pipWin.document.getElementById('pip-toggle');

    if (clockEl) clockEl.textContent = formatTimerClock(secs);
    if (projEl) projEl.textContent = pName;
    if (taskEl) taskEl.textContent = tTitle;
    if (statusEl) {
      statusEl.textContent = !timer ? 'Saved' : timer.isPaused ? 'Paused' : 'Recording';
    }
    if (dotEl) {
      dotEl.style.backgroundColor = !timer
        ? '#64748B'
        : timer.isPaused
        ? '#F59E0B'
        : '#EF4444';
    }
    if (handEl) {
      const angle = (secs % 60) * 6;
      handEl.setAttribute('transform', `rotate(${angle} 16 16)`);
      handEl.setAttribute('stroke', timer?.isPaused ? '#F59E0B' : pColor);
    }
    if (toggleBtn) {
      toggleBtn.textContent = timer?.isPaused ? 'Resume' : 'Pause';
    }
  }, []);

  // Draw fallback Canvas Video PiP frame
  const drawCanvasPipFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const { activeTimer: timer, elapsedSeconds: secs, projectName: pName, taskTitle: tTitle, projectColor: pColor } =
      latestRef.current;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#0F172A';
    ctx.fillRect(0, 0, w, h);

    // Subtle border
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    // Live mini watch dial on left
    const cx = 56;
    const cy = h / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 28, 0, Math.PI * 2);
    ctx.fillStyle = '#1E293B';
    ctx.fill();
    ctx.strokeStyle = timer?.isPaused ? '#F59E0B' : pColor;
    ctx.lineWidth = 3;
    ctx.stroke();

    // Sweeping second hand
    const angle = (((secs % 60) * 6 - 90) * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 20 * Math.cos(angle), cy + 20 * Math.sin(angle));
    ctx.strokeStyle = timer?.isPaused ? '#F59E0B' : '#EF4444';
    ctx.lineWidth = 2.5;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Recording dot + status
    ctx.beginPath();
    ctx.arc(106, 36, 5, 0, Math.PI * 2);
    ctx.fillStyle = timer?.isPaused ? '#F59E0B' : '#EF4444';
    ctx.fill();

    ctx.fillStyle = '#94A3B8';
    ctx.font = '600 14px -apple-system, BlinkMacSystemFont, sans-serif';
    ctx.fillText(timer?.isPaused ? 'PAUSED' : 'RECORDING', 118, 41);

    // Main digital time
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 42px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.fillText(formatTimerClock(secs), 102, 88);

    // Project + task line
    ctx.fillStyle = '#CBD5E1';
    ctx.font = '500 15px -apple-system, BlinkMacSystemFont, sans-serif';
    const caption = `${pName} · ${tTitle}`.slice(0, 34);
    ctx.fillText(caption, 102, 118);
  }, []);

  // Sync open PiP window whenever timer state ticks
  useEffect(() => {
    if (!pipActive) return;
    if (!activeTimer) {
      // Automatically close PiP when session stops
      if (docPipWindowRef.current && !docPipWindowRef.current.closed) {
        docPipWindowRef.current.close();
        docPipWindowRef.current = null;
      }
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => undefined);
      }
      setPipActive(false);
      return;
    }

    syncDocPipDom();
    drawCanvasPipFrame();
  }, [pipActive, activeTimer, elapsedSeconds, syncDocPipDom, drawCanvasPipFrame]);

  // Cleanup on unmount
  useEffect(() => {
    return () => {
      if (docPipWindowRef.current && !docPipWindowRef.current.closed) {
        docPipWindowRef.current.close();
      }
      if (document.pictureInPictureElement) {
        void document.exitPictureInPicture().catch(() => undefined);
      }
    };
  }, []);

  const openAlwaysOnTopPip = useCallback(async () => {
    if (!latestRef.current.activeTimer) return;

    // Toggle off if already open
    if (docPipWindowRef.current && !docPipWindowRef.current.closed) {
      docPipWindowRef.current.close();
      docPipWindowRef.current = null;
      setPipActive(false);
      return;
    }
    if (document.pictureInPictureElement) {
      await document.exitPictureInPicture().catch(() => undefined);
      setPipActive(false);
      return;
    }

    // 1. Prefer interactive Document Picture-in-Picture (Chrome / Edge desktop)
    if (window.documentPictureInPicture?.requestWindow) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 330,
          height: 122,
        });
        docPipWindowRef.current = pipWin;
        pipWin.document.title = 'Cadence Timer';

        const style = pipWin.document.createElement('style');
        style.textContent = `
          * { box-sizing: border-box; margin: 0; padding: 0; }
          body {
            background: #0B1220;
            color: #F8FAFC;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            display: flex;
            flex-direction: column;
            justify-content: space-between;
            height: 100vh;
            padding: 12px 14px;
            user-select: none;
          }
          .top { display: flex; align-items: center; justify-content: space-between; gap: 10px; }
          .left { display: flex; align-items: center; gap: 10px; min-width: 0; }
          .meta { min-width: 0; }
          .status-row { display: flex; align-items: center; gap: 6px; font-size: 11px; color: #94A3B8; font-weight: 600; }
          .dot { width: 7px; height: 7px; border-radius: 999px; background: #EF4444; }
          .clock { font-family: ui-monospace, SFMono-Regular, Menlo, monospace; font-size: 24px; font-weight: 700; font-variant-numeric: tabular-nums; line-height: 1.15; }
          .sub { font-size: 11px; color: #CBD5E1; white-space: nowrap; overflow: hidden; text-overflow: ellipsis; max-width: 195px; margin-top: 2px; }
          .actions { display: flex; gap: 8px; }
          button {
            flex: 1;
            border: 0;
            border-radius: 8px;
            padding: 7px 10px;
            font-size: 12px;
            font-weight: 600;
            cursor: pointer;
            transition: opacity 150ms ease;
          }
          button:hover { opacity: 0.9; }
          #pip-toggle { background: #1E293B; color: #F8FAFC; }
          #pip-stop { background: #DC2626; color: #FFFFFF; }
        `;
        pipWin.document.head.appendChild(style);

        const root = pipWin.document.createElement('div');
        root.style.display = 'contents';
        root.innerHTML = `
          <div class="top">
            <div class="left">
              <svg width="32" height="32" viewBox="0 0 32 32" aria-hidden="true">
                <circle cx="16" cy="16" r="14" fill="#111827" stroke="#334155" stroke-width="1.5" />
                <line id="pip-hand" x1="16" y1="16" x2="16" y2="6" stroke="#EF4444" stroke-width="2" stroke-linecap="round" />
                <circle cx="16" cy="16" r="2.2" fill="#F8FAFC" />
              </svg>
              <div class="meta">
                <div class="status-row">
                  <span id="pip-dot" class="dot"></span>
                  <span id="pip-status">Recording</span>
                  <span>·</span>
                  <span id="pip-project">Project</span>
                </div>
                <div id="pip-clock" class="clock">00:00:00</div>
                <div id="pip-task" class="sub">Focused session</div>
              </div>
            </div>
          </div>
          <div class="actions">
            <button id="pip-toggle" type="button">Pause</button>
            <button id="pip-stop" type="button">Stop & Save</button>
          </div>
        `;
        pipWin.document.body.appendChild(root);

        pipWin.document.getElementById('pip-toggle')?.addEventListener('click', () => {
          const current = latestRef.current;
          if (!current.activeTimer) return;
          if (current.activeTimer.isPaused) {
            void current.resumeTimer();
          } else {
            void current.pauseTimer();
          }
        });

        pipWin.document.getElementById('pip-stop')?.addEventListener('click', () => {
          void latestRef.current.stopAndSaveTimer();
        });

        pipWin.addEventListener('pagehide', () => {
          docPipWindowRef.current = null;
          setPipActive(false);
        });

        setPipActive(true);
        syncDocPipDom();
        return;
      } catch {
        // Fall through to canvas PiP fallback
      }
    }

    // 2. Fallback: Canvas stream + Video Picture-in-Picture
    try {
      if (!canvasRef.current) {
        const canvas = document.createElement('canvas');
        canvas.width = 400;
        canvas.height = 150;
        canvasRef.current = canvas;
      }
      drawCanvasPipFrame();
      if (!videoRef.current) {
        const video = document.createElement('video');
        video.muted = true;
        video.playsInline = true;
        videoRef.current = video;
      }
      const stream = canvasRef.current.captureStream(5);
      videoRef.current.srcObject = stream;
      await videoRef.current.play();
      if (typeof videoRef.current.requestPictureInPicture === 'function') {
        await videoRef.current.requestPictureInPicture();
        setPipActive(true);
        videoRef.current.addEventListener(
          'leavepictureinpicture',
          () => setPipActive(false),
          { once: true }
        );
      }
    } catch {
      // Browser blocked or unsupported; in-app always-on-top overlay remains active
    }
  }, [drawCanvasPipFrame, syncDocPipDom]);

  // Allow WatchFace button to trigger PiP popout
  const prevNonceRef = useRef(popoutTriggerNonce);
  useEffect(() => {
    if (popoutTriggerNonce !== prevNonceRef.current) {
      prevNonceRef.current = popoutTriggerNonce;
      void openAlwaysOnTopPip();
    }
  }, [popoutTriggerNonce, openAlwaysOnTopPip]);

  if (!activeTimer) return null;

  const secondAngle = (elapsedSeconds % 60) * 6;
  const stylePosition: React.CSSProperties = position
    ? { left: `${position.x}px`, top: `${position.y}px` }
    : { right: '20px', bottom: '20px' };

  return (
    <div
      ref={overlayRef}
      style={stylePosition}
      role="region"
      aria-label="Always-on-top active timer overlay"
      className={`fixed z-50 no-print select-none rounded-xl bg-slate-950/95 dark:bg-slate-900/95 text-white border border-slate-700/80 shadow-2xl backdrop-blur-md transition-shadow ${
        dragging ? 'cursor-grabbing ring-2 ring-blue-500/60' : ''
      }`}
    >
      <div className="flex items-center gap-2.5 px-3 py-2">
        {/* Drag handle */}
        <button
          type="button"
          onPointerDown={handleDragStart}
          onPointerMove={handleDragMove}
          onPointerUp={handleDragEnd}
          onPointerCancel={handleDragEnd}
          className="p-1 -ml-1 text-slate-400 hover:text-slate-200 cursor-grab active:cursor-grabbing touch-none"
          aria-label="Drag timer overlay"
          title="Drag to move"
        >
          <GripVertical className="w-3.5 h-3.5" />
        </button>

        {/* Live Micro-Watch Icon */}
        <button
          type="button"
          onClick={onOpenWatchView}
          className="relative flex items-center justify-center shrink-0"
          title="Open Focus Watch"
          aria-label="Open Focus Watch"
        >
          <svg width="28" height="28" viewBox="0 0 28 28" aria-hidden="true">
            <circle
              cx="14"
              cy="14"
              r="12"
              fill="#0F172A"
              stroke={isRecording ? projectColor : '#F59E0B'}
              strokeWidth="1.75"
            />
            <line
              x1="14"
              y1="14"
              x2="14"
              y2="5.5"
              stroke={isRecording ? '#EF4444' : '#F59E0B'}
              strokeWidth="1.75"
              strokeLinecap="round"
              transform={`rotate(${secondAngle} 14 14)`}
            />
            <circle cx="14" cy="14" r="1.8" fill="#F8FAFC" />
          </svg>
          {isRecording && (
            <span
              className="absolute -top-0.5 -right-0.5 flex h-2 w-2"
              aria-hidden="true"
            >
              <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
              <span className="relative inline-flex rounded-full h-2 w-2 bg-red-500" />
            </span>
          )}
        </button>

        {/* Live Time + Project / Task */}
        <button
          type="button"
          onClick={onOpenWatchView}
          className="text-left min-w-0 pr-1"
          title="Return to Focus Watch"
        >
          <div className="flex items-center gap-2">
            <span className="font-mono tabular-nums text-sm font-semibold tracking-tight text-white whitespace-nowrap">
              {formatTimerClock(elapsedSeconds)}
            </span>
            {!compact && (
              <span className="text-[11px] font-medium text-slate-300 truncate max-w-[120px]">
                {projectName}
              </span>
            )}
          </div>
          {!compact && (
            <p className="text-[11px] text-slate-400 truncate max-w-[180px] leading-tight mt-0.5">
              {activeTimer.isPaused ? 'Paused · ' : ''}
              {taskTitle}
            </p>
          )}
        </button>

        {/* Compact Controls */}
        <div className="flex items-center gap-1 pl-1 border-l border-slate-800 shrink-0">
          <button
            type="button"
            onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-slate-800 hover:bg-slate-700 text-white transition-colors"
            aria-label={activeTimer.isPaused ? 'Resume timer' : 'Pause timer'}
            title={activeTimer.isPaused ? 'Resume' : 'Pause'}
          >
            {activeTimer.isPaused ? (
              <Play className="w-3.5 h-3.5 fill-current" />
            ) : (
              <Pause className="w-3.5 h-3.5" />
            )}
          </button>

          <button
            type="button"
            onClick={() => void stopAndSaveTimer()}
            className="w-8 h-8 inline-flex items-center justify-center rounded-lg bg-red-600 hover:bg-red-700 text-white transition-colors"
            aria-label="Stop and save timer"
            title="Stop & Save"
          >
            <Square className="w-3 h-3 fill-current" />
          </button>

          <button
            type="button"
            onClick={() => void openAlwaysOnTopPip()}
            className={`hidden sm:inline-flex w-8 h-8 items-center justify-center rounded-lg transition-colors ${
              pipActive
                ? 'bg-blue-600 text-white'
                : 'text-slate-400 hover:text-white hover:bg-slate-800'
            }`}
            aria-label="Float timer above all desktop windows"
            title={pipActive ? 'Close floating desktop window' : 'Float above all apps'}
          >
            <ExternalLink className="w-3.5 h-3.5" />
          </button>

          <button
            type="button"
            onClick={() => setCompact((v) => !v)}
            className="w-7 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label={compact ? 'Expand overlay timer' : 'Minimize overlay timer'}
            title={compact ? 'Expand' : 'Compact mode'}
          >
            {compact ? (
              <Maximize2 className="w-3.5 h-3.5" />
            ) : (
              <Minimize2 className="w-3.5 h-3.5" />
            )}
          </button>
        </div>
      </div>
    </div>
  );
}
