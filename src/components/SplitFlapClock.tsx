import { useEffect, useRef, useState } from 'react';

export interface SplitFlapClockProps {
  hours: string;
  minutes: string;
  seconds: string;
  mode: 'stopwatch' | 'focus_25';
  timerState: 'ready' | 'running' | 'paused';
  elapsedSeconds: number;
  focusTotalSeconds: number;
}

const SCALE_TICK_COUNT = 61; // 0..60 (major tick every 5 units = 13 major ticks, 48 minor ticks)
const SCALE_TICKS = Array.from({ length: SCALE_TICK_COUNT }, (_, idx) => idx);

function computeBaseProgress(
  mode: 'stopwatch' | 'focus_25',
  timerState: 'ready' | 'running' | 'paused',
  elapsedSeconds: number,
  focusTotalSeconds: number
): number {
  if (timerState === 'ready') return 0;
  if (mode === 'focus_25') {
    const total = Math.max(1, focusTotalSeconds);
    return Math.min(1, Math.max(0, elapsedSeconds / total));
  }
  return Math.min(1, Math.max(0, (elapsedSeconds % 60) / 60));
}

interface SplitFlapCardProps {
  value: string;
  label: string;
  isSeconds?: boolean;
  timerState: 'ready' | 'running' | 'paused';
}

function SplitFlapCard({
  value,
  label,
  isSeconds = false,
  timerState,
}: SplitFlapCardProps) {
  const normalized = value || '00';
  const [display, setDisplay] = useState<{
    current: string;
    previous: string;
    flipKey: number;
    isFlipping: boolean;
  }>({
    current: normalized,
    previous: normalized,
    flipKey: 0,
    isFlipping: false,
  });

  // Synchronously capture prop transitions so frame 0 starts folding without flashing the new digit first
  if (normalized !== display.current) {
    setDisplay({
      current: normalized,
      previous: display.current,
      flipKey: display.flipKey + 1,
      isFlipping: true,
    });
  }

  useEffect(() => {
    if (!display.isFlipping) return;
    const timeoutId = window.setTimeout(() => {
      setDisplay((prev) =>
        prev.isFlipping
          ? { ...prev, previous: prev.current, isFlipping: false }
          : prev
      );
    }, 340);
    return () => window.clearTimeout(timeoutId);
  }, [display.flipKey, display.isFlipping]);

  const digitSizeClass =
    normalized.length > 2
      ? 'text-[24px] sm:text-[26px]'
      : 'text-[32px] sm:text-[35px]';

  const digitColorClass =
    timerState === 'paused'
      ? 'text-[#E5E7EB]'
      : timerState === 'running'
        ? isSeconds
          ? 'text-[#F0F5FA]'
          : 'text-[#E5E7EB]'
        : 'text-[#E5E7EB]';

  const cardBorderClass = isSeconds
    ? timerState === 'running'
      ? 'border-[#42D5F5]/45 shadow-[0_0_12px_-5px_rgba(66,213,245,0.42)]'
      : timerState === 'paused'
        ? 'border-[#F5B942]/45 shadow-[0_0_10px_-5px_rgba(245,185,66,0.3)]'
        : 'border-[#42D5F5]/25'
    : 'border-[#2A3544]';

  const staticBottomValue = display.isFlipping
    ? display.previous
    : display.current;

  return (
    <div className="flex-1 min-w-0 max-w-[78px] flex flex-col items-center">
      <div
        className={`cadence-flap-card w-full h-[64px] sm:h-[68px] border transition-colors ${cardBorderClass}`}
      >
        {/* Static Upper Half: displays NEW value (revealed as old top flap folds down) */}
        <div className="cadence-flap-half cadence-flap-top z-[1]">
          <span className={`cadence-flap-digit ${digitSizeClass} ${digitColorClass}`}>
            {display.current}
          </span>
        </div>

        {/* Static Lower Half: holds OLD value until bottom flap unfolds over it */}
        <div className="cadence-flap-half cadence-flap-bottom z-[1]">
          <span className={`cadence-flap-digit ${digitSizeClass} ${digitColorClass}`}>
            {staticBottomValue}
          </span>
        </div>

        {/* Animated Top Flap: OLD upper half folds downward 0deg -> -90deg */}
        {display.isFlipping && (
          <div
            key={`top-${display.flipKey}`}
            aria-hidden="true"
            className="cadence-flap-half cadence-flap-top cadence-flap-anim-top"
          >
            <span className={`cadence-flap-digit ${digitSizeClass} ${digitColorClass}`}>
              {display.previous}
            </span>
            <span className="cadence-flap-shade" />
          </div>
        )}

        {/* Animated Bottom Flap: NEW lower half unfolds downward 90deg -> 0deg */}
        {display.isFlipping && (
          <div
            key={`bot-${display.flipKey}`}
            aria-hidden="true"
            className="cadence-flap-half cadence-flap-bottom cadence-flap-anim-bottom"
          >
            <span className={`cadence-flap-digit ${digitSizeClass} ${digitColorClass}`}>
              {display.current}
            </span>
            <span className="cadence-flap-shade" />
          </div>
        )}

        {/* Sharp 1.5px Horizontal Split-Seam + Subtle Mechanical Hinge Notches */}
        <span
          aria-hidden="true"
          className="pointer-events-none absolute inset-x-0 top-1/2 -translate-y-1/2 h-[1.5px] bg-[#080C10] z-10 shadow-[0_1px_0_rgba(255,255,255,0.04)]"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute left-0 top-1/2 -translate-y-1/2 w-[2.5px] h-[5px] rounded-r-[1px] bg-[#080C10] z-10"
        />
        <span
          aria-hidden="true"
          className="pointer-events-none absolute right-0 top-1/2 -translate-y-1/2 w-[2.5px] h-[5px] rounded-l-[1px] bg-[#080C10] z-10"
        />
      </div>

      <span className="mt-1.5 font-mono text-[9px] font-medium uppercase tracking-[0.18em] text-[#64748B]">
        {label}
      </span>
    </div>
  );
}

export function SplitFlapClock({
  hours,
  minutes,
  seconds,
  mode,
  timerState,
  elapsedSeconds,
  focusTotalSeconds,
}: SplitFlapClockProps) {
  const sweepBarRef = useRef<HTMLDivElement | null>(null);
  const sweepGlowRef = useRef<HTMLDivElement | null>(null);
  const frozenProgressRef = useRef<number>(
    computeBaseProgress(mode, timerState, elapsedSeconds, focusTotalSeconds)
  );
  const lastRunStateRef = useRef<{
    elapsed: number;
    mode: 'stopwatch' | 'focus_25';
  } | null>(null);

  useEffect(() => {
    const applyProgress = (ratio: number) => {
      const clamped = Math.min(1, Math.max(0, ratio));
      if (sweepBarRef.current) {
        sweepBarRef.current.style.transform = `translateX(${(clamped - 1) * 100}%)`;
      }
      if (sweepGlowRef.current) {
        sweepGlowRef.current.style.transform = `scaleX(${clamped})`;
      }
    };

    if (timerState === 'ready') {
      frozenProgressRef.current = 0;
      lastRunStateRef.current = null;
      applyProgress(0);
      return;
    }

    if (timerState === 'paused') {
      const canUseFrozen =
        lastRunStateRef.current !== null &&
        lastRunStateRef.current.mode === mode &&
        lastRunStateRef.current.elapsed === elapsedSeconds;
      const p = canUseFrozen
        ? frozenProgressRef.current
        : computeBaseProgress(mode, 'paused', elapsedSeconds, focusTotalSeconds);
      frozenProgressRef.current = p;
      applyProgress(p);
      return;
    }

    // RUNNING: smooth 60fps left-to-right compositor-only sweep
    lastRunStateRef.current = { elapsed: elapsedSeconds, mode };
    const prefersReducedMotion =
      typeof window !== 'undefined' &&
      typeof window.matchMedia === 'function' &&
      window.matchMedia('(prefers-reduced-motion: reduce)').matches;

    if (prefersReducedMotion) {
      const p = computeBaseProgress(mode, 'running', elapsedSeconds, focusTotalSeconds);
      frozenProgressRef.current = p;
      applyProgress(p);
      return;
    }

    const tickStartMs = performance.now();
    const totalFocus = Math.max(1, focusTotalSeconds);
    let rafId = 0;

    const step = (now: number) => {
      const subSecond = Math.min(0.999, Math.max(0, (now - tickStartMs) / 1000));
      const p =
        mode === 'focus_25'
          ? Math.min(1, (elapsedSeconds + subSecond) / totalFocus)
          : Math.min(1, ((elapsedSeconds % 60) + subSecond) / 60);
      frozenProgressRef.current = p;
      applyProgress(p);
      rafId = window.requestAnimationFrame(step);
    };

    rafId = window.requestAnimationFrame(step);
    return () => {
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, [mode, timerState, elapsedSeconds, focusTotalSeconds]);

  const isRunning = timerState === 'running';
  const isPaused = timerState === 'paused';

  const colonPipClass = isRunning
    ? 'bg-[#42D5F5] shadow-[0_0_6px_rgba(66,213,245,0.8)]'
    : isPaused
      ? 'bg-[#F5B942] shadow-[0_0_5px_rgba(245,185,66,0.55)]'
      : 'bg-[#475569]/75';

  const fullReadout = `${hours}:${minutes}:${seconds}`;

  return (
    <div
      className={`relative rounded-[4px] border overflow-hidden transition-colors px-3 pt-2.5 pb-3 bg-[#080C10] ${
        isRunning
          ? 'border-[#1E293B] shadow-[inset_0_2px_14px_rgba(0,0,0,0.78),0_0_18px_-10px_rgba(66,213,245,0.45)]'
          : isPaused
            ? 'border-[#1E293B] shadow-[inset_0_2px_14px_rgba(0,0,0,0.78),0_0_14px_-10px_rgba(245,185,66,0.32)]'
            : 'border-slate-300/80 dark:border-[#1E293B] shadow-[inset_0_2px_14px_rgba(0,0,0,0.72)]'
      }`}
    >
      {/* Left-to-Right Animated Scale Bar (Top of the Timer Housing) */}
      <div className="mb-3 select-none" aria-hidden="true">
        {/* Crisp Vertical Micro-Tick Marks: 2px minor ticks, 6px major ticks every 5 units */}
        <div className="flex items-end justify-between h-[6px] mb-[3px]">
          {SCALE_TICKS.map((idx) => {
            const isMajor = idx % 5 === 0;
            return (
              <span
                key={idx}
                className={`w-px transition-colors ${
                  isMajor
                    ? isRunning
                      ? 'h-[6px] bg-[#42D5F5]/55'
                      : isPaused
                        ? 'h-[6px] bg-[#F5B942]/55'
                        : 'h-[6px] bg-[#64748B]/55'
                    : isRunning
                      ? 'h-[2px] bg-[#475569]/70'
                      : isPaused
                        ? 'h-[2px] bg-[#475569]/65'
                        : 'h-[2px] bg-[#334155]/65'
                }`}
              />
            );
          })}
        </div>

        {/* Glowing Left-to-Right Progress / Sweep Rail */}
        <div className="relative h-[3px] w-full rounded-[1px] bg-[#121923]">
          {/* Soft bloom glow (non-clipped, GPU scaleX) */}
          <div
            ref={sweepGlowRef}
            className={`pointer-events-none absolute -inset-y-[2px] inset-x-0 origin-left rounded-[2px] blur-[3px] transition-opacity duration-200 will-change-transform ${
              isRunning
                ? 'bg-[#42D5F5]/60 opacity-100'
                : isPaused
                  ? 'bg-[#F5B942]/50 opacity-90'
                  : 'bg-[#42D5F5]/20 opacity-0'
            }`}
            style={{ transform: 'scaleX(0)' }}
          />
          {/* Razor-sharp sweep bar with bright leading edge (overflow-hidden, GPU translateX) */}
          <div className="relative h-full w-full overflow-hidden rounded-[1px]">
            <div
              ref={sweepBarRef}
              className={`h-full w-full will-change-transform transition-opacity duration-200 ${
                isRunning
                  ? 'opacity-100 bg-gradient-to-r from-[#42D5F5]/35 via-[#42D5F5]/90 to-[#E0FAFF]'
                  : isPaused
                    ? 'opacity-100 bg-gradient-to-r from-[#F5B942]/35 via-[#F5B942]/90 to-[#FEF3C7]'
                    : 'opacity-20 bg-[#42D5F5]/30'
              }`}
              style={{ transform: 'translateX(-100%)' }}
            />
          </div>
        </div>
      </div>

      {/* 3 Side-by-Side Split-Flap Cards (HH : MM : SS) */}
      <div
        className="flex items-start justify-center gap-1.5 select-none"
        aria-label={`Timer readout ${fullReadout}`}
        role="timer"
      >
        <SplitFlapCard value={hours} label="HRS" timerState={timerState} />

        <div
          aria-hidden="true"
          className="h-[64px] sm:h-[68px] flex flex-col items-center justify-center gap-2.5 px-0.5 shrink-0"
        >
          <span className={`w-[3px] h-[3px] rounded-[1px] transition-colors ${colonPipClass}`} />
          <span className={`w-[3px] h-[3px] rounded-[1px] transition-colors ${colonPipClass}`} />
        </div>

        <SplitFlapCard value={minutes} label="MIN" timerState={timerState} />

        <div
          aria-hidden="true"
          className="h-[64px] sm:h-[68px] flex flex-col items-center justify-center gap-2.5 px-0.5 shrink-0"
        >
          <span className={`w-[3px] h-[3px] rounded-[1px] transition-colors ${colonPipClass}`} />
          <span className={`w-[3px] h-[3px] rounded-[1px] transition-colors ${colonPipClass}`} />
        </div>

        <SplitFlapCard
          value={seconds}
          label="SEC"
          isSeconds
          timerState={timerState}
        />
      </div>
    </div>
  );
}
