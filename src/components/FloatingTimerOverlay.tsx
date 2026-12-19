import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ExternalLink,
  GripVertical,
  Maximize2,
  Minimize2,
  Pause,
  Play,
  Square,
  X,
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
  visible: boolean;
  onHide: () => void;
  onOpenWatchView: () => void;
  popoutTriggerNonce: number;
  onPopoutStateChange: (isOpen: boolean) => void;
}

export function FloatingTimerOverlay({
  visible,
  onHide,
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
  const activeSubTask =
    activeTask && activeTimer?.subTaskId
      ? (activeTask.subTasks ?? []).find((s) => s.id === activeTimer.subTaskId)
      : undefined;

  const projectName = activeProject?.name || 'Active Project';
  const taskTitle = activeTask
    ? activeSubTask
      ? `${activeTask.title} › ${activeSubTask.title}`
      : activeTask.title
    : activeTimer?.description || 'Focused session';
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

  // Keep dragged position inside viewport above the 32px bottom bar when window resizes
  useEffect(() => {
    const handleResize = () => {
      setPosition((prev) => {
        if (!prev || !overlayRef.current) return prev;
        const rect = overlayRef.current.getBoundingClientRect();
        return {
          x: Math.max(12, Math.min(prev.x, window.innerWidth - rect.width - 12)),
          y: Math.max(12, Math.min(prev.y, window.innerHeight - rect.height - 44)),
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
      Math.min(e.clientY - dragOffsetRef.current.dy, window.innerHeight - rect.height - 44)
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

    const {
      activeTimer: timer,
      elapsedSeconds: secs,
      projectName: pName,
      taskTitle: tTitle,
      projectColor: pColor,
    } = latestRef.current;

    const clockEl = pipWin.document.getElementById('pip-clock');
    const ringEl = pipWin.document.getElementById('pip-ring');
    const handEl = pipWin.document.getElementById('pip-hand');
    const dotEl = pipWin.document.getElementById('pip-dot');
    const toggleBtn = pipWin.document.getElementById('pip-toggle');
    const barEl = pipWin.document.getElementById('pip-bar');

    if (clockEl) clockEl.textContent = formatTimerClock(secs);
    if (barEl) {
      barEl.title = `${pName} · ${tTitle}`;
    }
    if (ringEl) {
      ringEl.setAttribute('stroke', timer?.isPaused ? '#F59E0B' : pColor);
    }
    if (handEl) {
      const angle = (secs % 60) * 6;
      handEl.setAttribute('transform', `rotate(${angle} 12 12)`);
      handEl.setAttribute('stroke', timer?.isPaused ? '#F59E0B' : '#EF4444');
    }
    if (dotEl) {
      dotEl.style.backgroundColor = !timer
        ? '#64748B'
        : timer.isPaused
        ? '#F59E0B'
        : '#EF4444';
    }
    if (toggleBtn) {
      const isPaused = Boolean(timer?.isPaused);
      toggleBtn.setAttribute('aria-label', isPaused ? 'Resume' : 'Pause');
      toggleBtn.title = isPaused ? 'Resume' : 'Pause';
      toggleBtn.innerHTML = isPaused
        ? '<svg width="12" height="12" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><polygon points="6 3 20 12 6 21 6 3"/></svg>'
        : '<svg width="12" height="12" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true"><line x1="9" y1="5" x2="9" y2="19"/><line x1="15" y1="5" x2="15" y2="19"/></svg>';
    }
    pipWin.document.title = `${formatTimerClock(secs)} · ${pName}`;
  }, []);

  // Draw ultra-tiny compact Canvas Video PiP frame
  const drawCanvasPipFrame = useCallback(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const {
      activeTimer: timer,
      elapsedSeconds: secs,
      projectColor: pColor,
    } = latestRef.current;

    const w = canvas.width;
    const h = canvas.height;
    ctx.fillStyle = '#090F1C';
    ctx.fillRect(0, 0, w, h);

    // Subtle hairline border
    ctx.strokeStyle = '#1E293B';
    ctx.lineWidth = 2;
    ctx.strokeRect(1, 1, w - 2, h - 2);

    // Live micro-watch dial on left
    const cx = 38;
    const cy = h / 2;
    ctx.beginPath();
    ctx.arc(cx, cy, 20, 0, Math.PI * 2);
    ctx.fillStyle = '#111827';
    ctx.fill();
    ctx.strokeStyle = timer?.isPaused ? '#F59E0B' : pColor;
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Sweeping second hand
    const angle = (((secs % 60) * 6 - 90) * Math.PI) / 180;
    ctx.beginPath();
    ctx.moveTo(cx, cy);
    ctx.lineTo(cx + 14 * Math.cos(angle), cy + 14 * Math.sin(angle));
    ctx.strokeStyle = timer?.isPaused ? '#F59E0B' : '#EF4444';
    ctx.lineWidth = 2;
    ctx.lineCap = 'round';
    ctx.stroke();

    // Live recording beacon dot
    ctx.beginPath();
    ctx.arc(cx + 15, cy - 15, 4.5, 0, Math.PI * 2);
    ctx.fillStyle = timer?.isPaused ? '#F59E0B' : '#EF4444';
    ctx.fill();

    // Crisp tabular digital readout on single compact row
    ctx.fillStyle = '#F8FAFC';
    ctx.font = '700 34px ui-monospace, SFMono-Regular, Menlo, monospace';
    ctx.textBaseline = 'middle';
    ctx.fillText(formatTimerClock(secs), 74, cy + 1);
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

  // Desktop (Electron): Sync live timer state to System Tray & Native Floating Mini-Timer
  useEffect(() => {
    const desktop = window.cadenceDesktop;
    if (!desktop?.isDesktop) return;

    desktop.syncTimerState({
      active: Boolean(activeTimer),
      isPaused: Boolean(activeTimer?.isPaused),
      elapsedSeconds,
      projectName,
      taskTitle,
      projectColor,
    });
  }, [activeTimer, elapsedSeconds, projectName, taskTitle, projectColor]);

  // Desktop (Electron): Listen for Pause/Resume/Stop commands from native mini-timer & System Tray
  useEffect(() => {
    const desktop = window.cadenceDesktop;
    if (!desktop?.isDesktop) return;

    const unsubCommand = desktop.onTimerCommand((command) => {
      const current = latestRef.current;
      if (!current.activeTimer) return;
      if (command === 'pause') {
        void current.pauseTimer();
      } else if (command === 'resume') {
        void current.resumeTimer();
      } else if (command === 'stop') {
        void current.stopAndSaveTimer();
      }
    });

    const unsubVisibility = desktop.onMiniTimerVisibility((isOpen) => {
      setPipActive(isOpen);
    });

    return () => {
      unsubCommand();
      unsubVisibility();
    };
  }, []);

  const openAlwaysOnTopPip = useCallback(async () => {
    if (!latestRef.current.activeTimer) return;

    // 0. Native Electron OS-level always-on-top mini-timer when running as Desktop App
    if (window.cadenceDesktop?.isDesktop) {
      window.cadenceDesktop.toggleMiniTimer();
      return;
    }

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

    // 1. Prefer ultra-tiny interactive Document Picture-in-Picture (Chrome / Edge desktop)
    if (window.documentPictureInPicture?.requestWindow) {
      try {
        const pipWin = await window.documentPictureInPicture.requestWindow({
          width: 224,
          height: 50,
        });
        docPipWindowRef.current = pipWin;
        pipWin.document.title = 'Cadence';

        const style = pipWin.document.createElement('style');
        style.textContent = `
          * { box-sizing: border-box; margin: 0; padding: 0; }
          html, body {
            width: 100%;
            height: 100%;
            overflow: hidden;
            background: #090F1C;
            color: #F8FAFC;
            font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif;
            user-select: none;
          }
          #pip-bar {
            width: 100%;
            height: 100%;
            display: flex;
            align-items: center;
            justify-content: space-between;
            gap: 8px;
            padding: 0 10px;
          }
          .left {
            display: flex;
            align-items: center;
            gap: 8px;
            min-width: 0;
          }
          .dial-wrap {
            position: relative;
            width: 24px;
            height: 24px;
            flex-shrink: 0;
            display: flex;
            align-items: center;
            justify-content: center;
          }
          .dot {
            position: absolute;
            top: -1px;
            right: -1px;
            width: 6px;
            height: 6px;
            border-radius: 999px;
            background: #EF4444;
          }
          .clock {
            font-family: ui-monospace, SFMono-Regular, Menlo, monospace;
            font-size: 15px;
            font-weight: 700;
            font-variant-numeric: tabular-nums;
            letter-spacing: -0.02em;
            white-space: nowrap;
            color: #F8FAFC;
          }
          .actions {
            display: flex;
            align-items: center;
            gap: 4px;
            padding-left: 6px;
            border-left: 1px solid #1E293B;
            flex-shrink: 0;
          }
          button {
            width: 28px;
            height: 28px;
            border: 0;
            border-radius: 7px;
            display: inline-flex;
            align-items: center;
            justify-content: center;
            cursor: pointer;
            transition: opacity 150ms ease, background 150ms ease;
          }
          button:hover { opacity: 0.9; }
          #pip-toggle { background: #1E293B; color: #F8FAFC; }
          #pip-stop { background: #DC2626; color: #FFFFFF; }
        `;
        pipWin.document.head.appendChild(style);

        const bar = pipWin.document.createElement('div');
        bar.id = 'pip-bar';
        bar.innerHTML = `
          <div class="left">
            <div class="dial-wrap">
              <svg width="24" height="24" viewBox="0 0 24 24" aria-hidden="true">
                <circle id="pip-ring" cx="12" cy="12" r="10.2" fill="#0F172A" stroke="#2563EB" stroke-width="1.6" />
                <line id="pip-hand" x1="12" y1="12" x2="12" y2="4.5" stroke="#EF4444" stroke-width="1.6" stroke-linecap="round" />
                <circle cx="12" cy="12" r="1.6" fill="#F8FAFC" />
              </svg>
              <span id="pip-dot" class="dot"></span>
            </div>
            <span id="pip-clock" class="clock">00:00:00</span>
          </div>
          <div class="actions">
            <button id="pip-toggle" type="button" aria-label="Pause" title="Pause"></button>
            <button id="pip-stop" type="button" aria-label="Stop and save" title="Stop & Save">
              <svg width="10" height="10" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true"><rect x="4" y="4" width="16" height="16" rx="2"/></svg>
            </button>
          </div>
        `;
        pipWin.document.body.appendChild(bar);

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

    // 2. Fallback: Ultra-compact Canvas stream + Video Picture-in-Picture
    try {
      if (!canvasRef.current) {
        const canvas = document.createElement('canvas');
        canvas.width = 260;
        canvas.height = 72;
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

  if (!visible) return null;

  const secondAngle = activeTimer ? (elapsedSeconds % 60) * 6 : 0;
  const stylePosition: React.CSSProperties = position
    ? { left: `${position.x}px`, top: `${position.y}px` }
    : { right: '16px', bottom: '44px' };

  return (
    <div
      ref={overlayRef}
      style={stylePosition}
      role="region"
      aria-label="Pop-up recording log overlay"
      className={`fixed z-50 no-print select-none rounded-xl bg-slate-950/78 dark:bg-slate-900/82 text-white border border-white/15 dark:border-cadence-border shadow-2xl backdrop-blur-xl transition-shadow ${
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
              stroke={!activeTimer ? '#475569' : isRecording ? projectColor : '#F59E0B'}
              strokeWidth="1.75"
            />
            <line
              x1="14"
              y1="14"
              x2="14"
              y2="5.5"
              stroke={!activeTimer ? '#64748B' : isRecording ? '#EF4444' : '#F59E0B'}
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
              {activeTimer ? formatTimerClock(elapsedSeconds) : '00:00:00'}
            </span>
            {!compact && (
              <span className="text-[12.5px] font-medium text-slate-300 truncate max-w-[120px]">
                {activeTimer ? projectName : 'Ready'}
              </span>
            )}
          </div>
          {!compact && (
            <p className="text-[12.5px] text-slate-400 truncate max-w-[180px] leading-tight mt-0.5">
              {activeTimer
                ? `${activeTimer.isPaused ? 'Paused · ' : ''}${taskTitle}`
                : 'No active recording'}
            </p>
          )}
        </button>

        {/* Compact Controls */}
        <div className="flex items-center gap-1 pl-1 border-l border-slate-800 shrink-0">
          {activeTimer ? (
            <>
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
            </>
          ) : (
            <button
              type="button"
              onClick={onOpenWatchView}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 rounded-lg bg-slate-800 hover:bg-slate-700 text-[11.5px] font-medium text-slate-200 transition-colors whitespace-nowrap"
              title="Open Focus Watch to start recording"
            >
              <Play className="w-3 h-3 text-sky-400 fill-current" />
              <span>Focus</span>
            </button>
          )}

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

          <button
            type="button"
            onClick={onHide}
            className="w-7 h-8 inline-flex items-center justify-center rounded-lg text-slate-400 hover:text-white hover:bg-slate-800 transition-colors"
            aria-label="Hide pop-up recording overlay"
            title="Hide pop-up recording overlay"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      </div>
    </div>
  );
}
