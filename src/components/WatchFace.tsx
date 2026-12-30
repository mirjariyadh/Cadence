import { useEffect, useState } from 'react';
import {
  ExternalLink,
  Pause,
  Play,
  RotateCcw,
  Square,
} from 'lucide-react';
import { useTheme } from '../context/ThemeContext';
import { formatHoursMinutes, formatTimerClock } from '../lib/formatters';
import type { ActiveTimer, Project, Task, TimerMode } from '../types/models';

interface WatchFaceProps {
  activeTimer: ActiveTimer | null;
  elapsedSeconds: number;
  selectedProject: Project | null;
  activeProject: Project | null;
  activeTask: Task | null;
  /** Total recorded seconds today (including current live session) for the active target */
  targetRecordedTodaySeconds: number;
  /** Planned target seconds for the active task or project today */
  targetPlannedSeconds: number;
  draftMode: TimerMode;
  onChangeMode: (mode: TimerMode) => void;
  onStartPrimary: () => void;
  onPause: () => void;
  onResume: () => void;
  onStopAndSave: () => void;
  onDiscard: () => void;
  onOpenPopoutOverlay: () => void;
  isPopoutOpen: boolean;
  canStart: boolean;
}

const MODE_OPTIONS: Array<{ id: TimerMode; label: string; targetSeconds: number | null }> = [
  { id: 'stopwatch', label: 'Stopwatch', targetSeconds: null },
  { id: 'focus_25', label: '25m Focus', targetSeconds: 25 * 60 },
  { id: 'focus_50', label: '50m Deep', targetSeconds: 50 * 60 },
];

const DIAL_SIZE = 264;
const CENTER = DIAL_SIZE / 2;
const PROGRESS_RADIUS = 122;
const PROGRESS_CIRCUMFERENCE = 2 * Math.PI * PROGRESS_RADIUS;

export function WatchFace({
  activeTimer,
  elapsedSeconds,
  selectedProject,
  activeProject,
  activeTask,
  targetRecordedTodaySeconds,
  targetPlannedSeconds,
  draftMode,
  onChangeMode,
  onStartPrimary,
  onPause,
  onResume,
  onStopAndSave,
  onDiscard,
  onOpenPopoutOverlay,
  isPopoutOpen,
  canStart,
}: WatchFaceProps) {
  const { isDark } = useTheme();
  const [now, setNow] = useState(() => new Date());
  const [confirmDiscard, setConfirmDiscard] = useState(false);

  // Smooth wall-clock tick when watch is idle
  useEffect(() => {
    if (activeTimer) return;
    setNow(new Date());
    const id = window.setInterval(() => setNow(new Date()), 1000);
    return () => window.clearInterval(id);
  }, [activeTimer]);

  // Reset discard confirm whenever timer changes
  useEffect(() => {
    setConfirmDiscard(false);
  }, [activeTimer?.id, activeTimer === null]);

  const isRecording = Boolean(activeTimer && !activeTimer.isPaused);
  const isPaused = Boolean(activeTimer && activeTimer.isPaused);
  const currentMode: TimerMode = activeTimer ? activeTimer.mode : draftMode;
  const activeModeMeta = MODE_OPTIONS.find((m) => m.id === currentMode) ?? MODE_OPTIONS[0];

  const accentColor =
    activeProject?.color || selectedProject?.color || '#2563EB';

  // Compute progress arc (0..1)
  let progressRatio = 0;
  if (activeTimer && activeModeMeta.targetSeconds) {
    progressRatio = Math.min(1, elapsedSeconds / activeModeMeta.targetSeconds);
  } else if (targetPlannedSeconds > 0) {
    progressRatio = Math.min(1, targetRecordedTodaySeconds / targetPlannedSeconds);
  } else if (activeTimer) {
    // Fallback to 60-minute dial revolution progress
    progressRatio = (elapsedSeconds % 3600) / 3600;
  }

  const progressOffset = PROGRESS_CIRCUMFERENCE * (1 - progressRatio);

  // Compute analog hand angles
  let hourAngle: number;
  let minuteAngle: number;
  let secondAngle: number;

  if (activeTimer) {
    // Chronograph mode: seconds hand sweeps 60s, minute hand tracks 60m, hour hand tracks 12h
    secondAngle = (elapsedSeconds % 60) * 6;
    minuteAngle = ((elapsedSeconds % 3600) / 60) * 6;
    hourAngle = ((elapsedSeconds / 3600) % 12) * 30;
  } else {
    // Calm local wall-clock mode
    const h = now.getHours() % 12;
    const m = now.getMinutes();
    const s = now.getSeconds();
    secondAngle = s * 6;
    minuteAngle = m * 6 + s * 0.1;
    hourAngle = h * 30 + m * 0.5;
  }

  const remainingFocusSeconds =
    activeModeMeta.targetSeconds && activeTimer
      ? Math.max(0, activeModeMeta.targetSeconds - elapsedSeconds)
      : null;

  const displayProjectName = activeProject?.name || selectedProject?.name || 'No project selected';
  const displayTaskLabel = activeTimer
    ? activeTask?.title || activeTimer.description || 'Focused session'
    : 'Select a task or start your project';

  const dialFaceFill = isDark ? '#0B1220' : '#FFFFFF';
  const dialInnerFill = isDark ? '#0F172A' : '#F8FAFC';
  const bezelStroke = isDark ? '#1E293B' : '#E2E8F0';
  const majorTickColor = isDark ? '#94A3B8' : '#334155';
  const minorTickColor = isDark ? '#334155' : '#CBD5E1';
  const numeralColor = isDark ? '#94A3B8' : '#64748B';
  const mainHandColor = isDark ? '#F1F5F9' : '#0F172A';
  const subHandColor = isDark ? '#94A3B8' : '#475569';
  const sweepHandColor = isRecording ? '#EF4444' : isPaused ? '#F59E0B' : accentColor;

  return (
    <section
      aria-label="Live focus watch"
      className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-6 sm:p-7 flex flex-col items-center"
    >
      {/* Top status bar */}
      <div className="w-full flex items-center justify-between gap-3 mb-5">
        <div className="flex items-center gap-2 min-w-0">
          {isRecording ? (
            <>
              <span className="relative flex h-2.5 w-2.5 shrink-0" aria-hidden="true">
                <span className="animate-ping absolute inline-flex h-full w-full rounded-full bg-red-400 opacity-75" />
                <span className="relative inline-flex rounded-full h-2.5 w-2.5 bg-red-500" />
              </span>
              <span className="text-[12.5px] font-semibold tracking-wide text-red-600 dark:text-red-400 whitespace-nowrap">
                Recording Hours
              </span>
            </>
          ) : isPaused ? (
            <>
              <span className="w-2.5 h-2.5 rounded-full bg-amber-500 shrink-0" aria-hidden="true" />
              <span className="text-[12.5px] font-semibold tracking-wide text-amber-600 dark:text-amber-400 whitespace-nowrap">
                Session Paused
              </span>
            </>
          ) : (
            <span className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 whitespace-nowrap">
              Ready to Record
            </span>
          )}
        </div>

        {activeTimer && (
          <button
            type="button"
            onClick={onOpenPopoutOverlay}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
            title="Float compact timer above all desktop windows"
          >
            <ExternalLink className="w-3.5 h-3.5" />
            <span>{isPopoutOpen ? 'Floating Active' : 'Float Above Apps'}</span>
          </button>
        )}
      </div>

      {/* Precision Analog Chronograph Watch SVG */}
      <div className="relative flex items-center justify-center my-1">
        {/* Subtle luminous recording ring behind the watch bezel */}
        {isRecording && (
          <div
            className="absolute inset-0 rounded-full pointer-events-none transition-opacity duration-500"
            style={{
              boxShadow: isDark
                ? `0 0 42px -8px ${accentColor}55`
                : `0 0 36px -10px ${accentColor}40`,
            }}
            aria-hidden="true"
          />
        )}

        <svg
          width={DIAL_SIZE}
          height={DIAL_SIZE}
          viewBox={`0 0 ${DIAL_SIZE} ${DIAL_SIZE}`}
          className="select-none overflow-visible"
          role="img"
          aria-label={
            activeTimer
              ? `Focus watch recording ${formatTimerClock(elapsedSeconds)}`
              : `Current time ${now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}`
          }
        >
          {/* Outer bezel base */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={128}
            fill={dialFaceFill}
            stroke={bezelStroke}
            strokeWidth={1.5}
          />

          {/* Progress track ring */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={PROGRESS_RADIUS}
            fill="none"
            stroke={isDark ? '#1E293B' : '#F1F5F9'}
            strokeWidth={4}
          />

          {/* Active progress sweep arc */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={PROGRESS_RADIUS}
            fill="none"
            stroke={isRecording ? accentColor : isPaused ? '#F59E0B' : accentColor}
            strokeWidth={4}
            strokeLinecap="round"
            strokeDasharray={PROGRESS_CIRCUMFERENCE}
            strokeDashoffset={progressOffset}
            transform={`rotate(-90 ${CENTER} ${CENTER})`}
            style={{
              transition: 'stroke-dashoffset 0.5s cubic-bezier(0.16, 1, 0.3, 1)',
              opacity: progressRatio > 0 ? 1 : 0.2,
            }}
          />

          {/* Recessed inner dial face */}
          <circle
            cx={CENTER}
            cy={CENTER}
            r={114}
            fill={dialInnerFill}
            stroke={bezelStroke}
            strokeWidth={1}
          />

          {/* 60 precision dial tick marks */}
          {Array.from({ length: 60 }, (_, idx) => {
            const isMajor = idx % 5 === 0;
            const isQuarter = idx % 15 === 0;
            const angleRad = ((idx * 6 - 90) * Math.PI) / 180;
            const outerR = 107;
            const innerR = isQuarter ? 95 : isMajor ? 98 : 103;
            const x1 = CENTER + innerR * Math.cos(angleRad);
            const y1 = CENTER + innerR * Math.sin(angleRad);
            const x2 = CENTER + outerR * Math.cos(angleRad);
            const y2 = CENTER + outerR * Math.sin(angleRad);
            return (
              <line
                key={idx}
                x1={x1}
                y1={y1}
                x2={x2}
                y2={y2}
                stroke={isMajor ? majorTickColor : minorTickColor}
                strokeWidth={isQuarter ? 2 : isMajor ? 1.4 : 1}
                strokeLinecap="round"
              />
            );
          })}

          {/* Understated cardinal watch numerals */}
          {[
            { label: activeTimer ? '60' : '12', x: CENTER, y: 49 },
            { label: activeTimer ? '15' : '3', x: DIAL_SIZE - 47, y: CENTER + 4 },
            { label: activeTimer ? '30' : '6', x: CENTER, y: DIAL_SIZE - 41 },
            { label: activeTimer ? '45' : '9', x: 47, y: CENTER + 4 },
          ].map((item) => (
            <text
              key={item.label}
              x={item.x}
              y={item.y}
              textAnchor="middle"
              fill={numeralColor}
              fontSize="10"
              fontFamily='Inter, "Segoe UI", system-ui, sans-serif'
              fontWeight={400}
            >
              {item.label}
            </text>
          ))}

          {/* Subtle watch dial brand/mode mark */}
          <text
            x={CENTER}
            y={86}
            textAnchor="middle"
            fill={isRecording ? '#EF4444' : numeralColor}
            fontSize="9.5"
            letterSpacing="0.06em"
            fontFamily='Inter, "Segoe UI", system-ui, sans-serif'
            fontWeight={400}
          >
            {isRecording ? 'Rec' : isPaused ? 'Paused' : 'Cadence'}
          </text>

          {/* Subtle lower-dial elapsed / clock pill-free readout */}
          <text
            x={CENTER}
            y={184}
            textAnchor="middle"
            fill={isDark ? '#94A3B8' : '#64748B'}
            fontSize="10.5"
            fontFamily='Inter, "Segoe UI", system-ui, sans-serif'
            fontWeight={400}
          >
            {activeTimer
              ? targetPlannedSeconds > 0
                ? `${Math.round(progressRatio * 100)}% of goal`
                : formatHoursMinutes(elapsedSeconds)
              : now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })}
          </text>

          {/* Hour hand */}
          <g transform={`rotate(${hourAngle} ${CENTER} ${CENTER})`}>
            <line
              x1={CENTER}
              y1={CENTER + 10}
              x2={CENTER}
              y2={CENTER - 54}
              stroke={mainHandColor}
              strokeWidth={3.5}
              strokeLinecap="round"
            />
          </g>

          {/* Minute hand */}
          <g transform={`rotate(${minuteAngle} ${CENTER} ${CENTER})`}>
            <line
              x1={CENTER}
              y1={CENTER + 14}
              x2={CENTER}
              y2={CENTER - 80}
              stroke={subHandColor}
              strokeWidth={2.4}
              strokeLinecap="round"
            />
          </g>

          {/* Chronograph sweeping seconds hand */}
          <g
            transform={`rotate(${secondAngle} ${CENTER} ${CENTER})`}
            style={{
              transition:
                secondAngle === 0 ? 'none' : 'transform 180ms cubic-bezier(0.16, 1, 0.3, 1)',
            }}
          >
            <line
              x1={CENTER}
              y1={CENTER + 18}
              x2={CENTER}
              y2={CENTER - 94}
              stroke={sweepHandColor}
              strokeWidth={1.6}
              strokeLinecap="round"
            />
            <circle cx={CENTER} cy={CENTER - 74} r={2.5} fill={sweepHandColor} />
          </g>

          {/* Center jewel pivot */}
          <circle cx={CENTER} cy={CENTER} r={5} fill={mainHandColor} />
          <circle cx={CENTER} cy={CENTER} r={2.2} fill={sweepHandColor} />
        </svg>
      </div>

      {/* Primary Digital Chronograph Readout */}
      <div className="mt-4 text-center w-full">
        <p className="font-sans tabular-nums text-4xl sm:text-[42px] leading-none font-bold tracking-tight text-slate-900 dark:text-slate-50">
          {formatTimerClock(elapsedSeconds)}
        </p>

        {remainingFocusSeconds !== null && activeTimer && (
          <p className="mt-1.5 text-[12.5px] font-mono tabular-nums text-blue-600 dark:text-blue-400">
            {remainingFocusSeconds === 0
              ? 'Focus block complete'
              : `${formatTimerClock(remainingFocusSeconds)} remaining in block`}
          </p>
        )}

        {/* Active Project & Task Context */}
        <div className="mt-3 flex flex-col items-center gap-0.5 min-w-0">
          <div className="inline-flex items-center gap-2 max-w-full">
            <span
              className="w-2 h-2 rounded-full shrink-0"
              style={{ backgroundColor: accentColor }}
              aria-hidden="true"
            />
            <span className="text-sm font-semibold text-slate-900 dark:text-slate-100 truncate">
              {displayProjectName}
            </span>
          </div>
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400 truncate max-w-[280px]">
            {displayTaskLabel}
          </p>
        </div>

        {/* Recorded vs Planned metric line */}
        <div className="mt-3 pt-3 border-t border-slate-100 dark:border-slate-800/80 flex items-center justify-center gap-2 text-[12.5px] text-slate-500 dark:text-slate-400">
          <span>
            Recorded today:{' '}
            <strong className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
              {formatHoursMinutes(targetRecordedTodaySeconds)}
            </strong>
          </span>
          {targetPlannedSeconds > 0 && (
            <>
              <span aria-hidden="true">·</span>
              <span>
                Planned:{' '}
                <strong className="font-mono tabular-nums font-semibold text-slate-800 dark:text-slate-100">
                  {formatHoursMinutes(targetPlannedSeconds)}
                </strong>
              </span>
            </>
          )}
        </div>
      </div>

      {/* Mode Selector */}
      <div className="mt-5 w-full flex items-center justify-center">
        <div className="inline-flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
          {MODE_OPTIONS.map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => onChangeMode(opt.id)}
              className={`px-3 py-1.5 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                currentMode === opt.id
                  ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Primary Chronograph Controls */}
      <div className="mt-5 w-full flex flex-col gap-2">
        {!activeTimer ? (
          <button
            type="button"
            disabled={!canStart}
            onClick={onStartPrimary}
            className="w-full min-h-[44px] inline-flex items-center justify-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 disabled:cursor-not-allowed rounded-xl transition-colors whitespace-nowrap"
          >
            <Play className="w-4 h-4 fill-current" />
            <span>
              {selectedProject ? `Start ${selectedProject.name}` : 'Start Recording'}
            </span>
          </button>
        ) : (
          <>
            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={isPaused ? onResume : onPause}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-slate-800 dark:text-slate-100 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 rounded-xl transition-colors whitespace-nowrap"
              >
                {isPaused ? (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    <span>Resume</span>
                  </>
                ) : (
                  <>
                    <Pause className="w-4 h-4" />
                    <span>Pause</span>
                  </>
                )}
              </button>

              <button
                type="button"
                onClick={onStopAndSave}
                className="min-h-[42px] inline-flex items-center justify-center gap-2 px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-xl transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                <span>Stop &amp; Save</span>
              </button>
            </div>

            {confirmDiscard ? (
              <div className="flex items-center justify-between gap-2 px-3 py-2 bg-slate-50 dark:bg-slate-800/70 rounded-lg text-[12.5px]">
                <span className="text-slate-600 dark:text-slate-300">Discard this session?</span>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setConfirmDiscard(false)}
                    className="text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-slate-100 font-medium"
                  >
                    Keep
                  </button>
                  <button
                    type="button"
                    onClick={onDiscard}
                    className="text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 font-semibold"
                  >
                    Discard
                  </button>
                </div>
              </div>
            ) : (
              <button
                type="button"
                onClick={() => {
                  if (elapsedSeconds < 60) {
                    onDiscard();
                  } else {
                    setConfirmDiscard(true);
                  }
                }}
                className="w-full py-1.5 inline-flex items-center justify-center gap-1.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset session</span>
              </button>
            )}
          </>
        )}
      </div>
    </section>
  );
}
