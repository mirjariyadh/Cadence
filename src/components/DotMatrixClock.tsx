import { memo, useEffect, useState } from 'react';
import {
  DEVICE_PREFS_UPDATED_EVENT,
  getStoredCrewStripEnabled,
} from '../lib/devicePrefsService';
import { EngineeringCrewStrip } from './EngineeringCrewStrip';

export interface DotMatrixClockProps {
  hours: string;
  minutes: string;
  seconds: string;
  mode?: 'stopwatch' | 'focus_25';
  timerState: 'ready' | 'running' | 'paused';
  elapsedSeconds?: number;
  focusTotalSeconds?: number;
  variant?: 'panel' | 'inline';
}

const PROGRESS_BAR_COUNT = 30;
const PROGRESS_BARS = Array.from({ length: PROGRESS_BAR_COUNT }, (_, i) => i);

function computeLitProgressBars(
  mode: 'stopwatch' | 'focus_25',
  timerState: 'ready' | 'running' | 'paused',
  elapsedSeconds: number,
  focusTotalSeconds: number
): number {
  if (timerState === 'ready' || elapsedSeconds <= 0) return 0;
  if (mode === 'focus_25') {
    const ratio = Math.min(1, Math.max(0, elapsedSeconds / Math.max(1, focusTotalSeconds)));
    return Math.min(PROGRESS_BAR_COUNT, Math.max(1, Math.round(ratio * PROGRESS_BAR_COUNT)));
  }
  const secInMinute = elapsedSeconds % 60;
  if (secInMinute === 0) return PROGRESS_BAR_COUNT;
  return Math.min(
    PROGRESS_BAR_COUNT,
    Math.max(1, Math.ceil((secInMinute / 60) * PROGRESS_BAR_COUNT))
  );
}

export const DotMatrixClock = memo(function DotMatrixClock({
  hours,
  minutes,
  seconds,
  mode = 'stopwatch',
  timerState,
  elapsedSeconds = 0,
  focusTotalSeconds = 25 * 60,
  variant = 'panel',
}: DotMatrixClockProps) {
  const [showCrewBackdrop, setShowCrewBackdrop] = useState<boolean>(() =>
    getStoredCrewStripEnabled()
  );

  useEffect(() => {
    const syncCrewPref = () => {
      setShowCrewBackdrop(getStoredCrewStripEnabled());
    };
    window.addEventListener(DEVICE_PREFS_UPDATED_EVENT, syncCrewPref);
    window.addEventListener('storage', syncCrewPref);
    return () => {
      window.removeEventListener(DEVICE_PREFS_UPDATED_EVENT, syncCrewPref);
      window.removeEventListener('storage', syncCrewPref);
    };
  }, []);

  const isRunning = timerState === 'running';
  const isPaused = timerState === 'paused';

  const colonLit = isRunning ? elapsedSeconds % 2 === 0 : true;

  const litProgressCount = computeLitProgressBars(
    mode,
    timerState,
    elapsedSeconds,
    focusTotalSeconds
  );

  const safeHours = (hours || '00').replace(/[^0-9]/g, '') || '00';
  const safeMinutes = (minutes || '00').replace(/[^0-9]/g, '') || '00';
  const safeSeconds = (seconds || '00').replace(/[^0-9]/g, '') || '00';
  const fullReadout = `${safeHours}:${safeMinutes}:${safeSeconds}`;

  const primaryTextClass = isRunning
    ? 'text-[#42D5F5]'
    : isPaused
      ? 'text-[#F5B942]'
      : 'text-[#CBD5E1]';

  const secondsTextClass = isRunning
    ? 'text-[#67E8F9]'
    : isPaused
      ? 'text-[#F5B942]'
      : 'text-[#94A3B8]';

  const colonTextClass = colonLit
    ? isRunning
      ? 'text-[#42D5F5]'
      : isPaused
        ? 'text-[#F5B942]'
        : 'text-[#64748B]'
    : 'text-[#1E293B]';

  if (variant === 'inline') {
    return (
      <div
        role="timer"
        aria-label={`Timer readout ${fullReadout}`}
        className={`inline-flex items-center rounded-[4px] border bg-[#080C10] px-3.5 py-1.5 select-none ${
          isRunning
            ? 'border-[#293746] shadow-[inset_0_2px_10px_rgba(0,0,0,0.78),0_0_16px_-10px_rgba(66,213,245,0.45)]'
            : isPaused
              ? 'border-[#293746] shadow-[inset_0_2px_10px_rgba(0,0,0,0.78),0_0_14px_-10px_rgba(245,185,66,0.35)]'
              : 'border-slate-300/80 dark:border-[#293746] shadow-[inset_0_2px_10px_rgba(0,0,0,0.7)]'
        }`}
      >
        <div className="inline-flex items-baseline font-sans font-bold tabular-nums tracking-tight leading-none text-[32px] sm:text-[36px]">
          <span className={primaryTextClass}>{safeHours}</span>
          <span className={`px-0.5 transition-colors duration-100 ${colonTextClass}`}>:</span>
          <span className={primaryTextClass}>{safeMinutes}</span>
          <span className={`px-0.5 transition-colors duration-100 ${colonTextClass}`}>:</span>
          <span className={secondsTextClass}>{safeSeconds}</span>
        </div>
      </div>
    );
  }

  return (
    <div
      className={`relative rounded-[4px] border overflow-hidden transition-colors px-3 pt-2.5 ${
        showCrewBackdrop ? 'pb-12' : 'pb-2.5'
      } bg-[#080C10] select-none ${
        isRunning
          ? 'border-[#293746] shadow-[inset_0_2px_16px_rgba(0,0,0,0.84),0_0_20px_-10px_rgba(66,213,245,0.45)]'
          : isPaused
            ? 'border-[#293746] shadow-[inset_0_2px_16px_rgba(0,0,0,0.84),0_0_16px_-10px_rgba(245,185,66,0.34)]'
            : 'border-slate-300/80 dark:border-[#1E293B] shadow-[inset_0_2px_14px_rgba(0,0,0,0.75)]'
      }`}
    >
      {/* Animated Mini-Engineering Crew Scene inside Stopwatch Background */}
      <EngineeringCrewStrip visible={showCrewBackdrop} />

      {/* Top 30-Segment Micro-Bar Progress Gauge */}
      <div className="relative z-10 mb-2.5 pb-2 border-b border-[#16202C]/90" aria-hidden="true">
        <div className="flex items-end justify-between gap-[2px]">
          {PROGRESS_BARS.map((idx) => {
            const isLit = idx < litProgressCount;
            const isLead = isLit && idx === litProgressCount - 1;
            const isMajor = idx % 5 === 0 || idx === PROGRESS_BAR_COUNT - 1;
            return (
              <span
                key={idx}
                className={`flex-1 max-w-[5px] rounded-[1px] transition-colors duration-150 ${
                  isMajor ? 'h-[8px]' : 'h-[5px]'
                } ${
                  isLead
                    ? isRunning
                      ? 'bg-[#E0FAFF] shadow-[0_0_6px_rgba(66,213,245,0.95)]'
                      : isPaused
                        ? 'bg-[#FEF3C7] shadow-[0_0_5px_rgba(245,185,66,0.85)]'
                        : 'bg-[#CBD5E1]'
                    : isLit
                      ? isRunning
                        ? 'bg-[#42D5F5] shadow-[0_0_4px_rgba(66,213,245,0.5)]'
                        : isPaused
                          ? 'bg-[#F5B942] shadow-[0_0_4px_rgba(245,185,66,0.45)]'
                          : 'bg-[#94A3B8]'
                      : isMajor
                        ? 'bg-[#1D2A3A]'
                        : 'bg-[#131C27]'
                }`}
              />
            );
          })}
        </div>
      </div>

      {/* Main Bold UI Font Readout (HH : MM : SS) */}
      <div
        role="timer"
        aria-label={`Timer readout ${fullReadout}`}
        className="relative z-10 w-full flex flex-col items-center py-0.5"
      >
        <div className="inline-flex items-baseline justify-center font-sans font-bold tabular-nums leading-none tracking-tight text-[42px] sm:text-[46px] drop-shadow-[0_2px_10px_rgba(0,0,0,0.85)]">
          <div className="flex flex-col items-center">
            <span className={primaryTextClass}>{safeHours}</span>
            <span
              className="mt-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-[#94A3B8]"
              aria-hidden="true"
            >
              HRS
            </span>
          </div>
          <span
            className={`px-1 self-start -mt-0.5 transition-colors duration-100 ${colonTextClass}`}
            aria-hidden="true"
          >
            :
          </span>
          <div className="flex flex-col items-center">
            <span className={primaryTextClass}>{safeMinutes}</span>
            <span
              className="mt-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-[#94A3B8]"
              aria-hidden="true"
            >
              MIN
            </span>
          </div>
          <span
            className={`px-1 self-start -mt-0.5 transition-colors duration-100 ${colonTextClass}`}
            aria-hidden="true"
          >
            :
          </span>
          <div className="flex flex-col items-center">
            <span className={secondsTextClass}>{safeSeconds}</span>
            <span
              className="mt-1.5 font-sans text-[10px] font-bold uppercase tracking-[0.16em] text-[#94A3B8]"
              aria-hidden="true"
            >
              SEC
            </span>
          </div>
        </div>
      </div>
    </div>
  );
});
