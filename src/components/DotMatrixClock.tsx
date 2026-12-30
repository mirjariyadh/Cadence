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
    ? 'text-white'
    : isPaused
      ? 'text-[#FFE9C2]'
      : 'text-[#FAF2EF]';

  const secondsTextClass = isRunning
    ? 'text-[#FFD6E0]'
    : isPaused
      ? 'text-[#FBD38D]'
      : 'text-[#EBDCD7]';

  const colonTextClass = colonLit
    ? isRunning
      ? 'text-white/90'
      : isPaused
        ? 'text-[#F7C873]'
        : 'text-white/65'
    : 'text-white/20';

  const dialSurfaceClass = isRunning
    ? 'border-white/40 bg-gradient-to-br from-[#9E3A57]/60 via-[#7B233F]/64 to-[#521629]/68 shadow-[0_18px_36px_-14px_rgba(78,18,36,0.44),inset_0_1.5px_0_rgba(255,255,255,0.48),inset_0_-2px_0_rgba(44,8,20,0.28)]'
    : isPaused
      ? 'border-amber-200/40 bg-gradient-to-br from-[#8F5934]/60 via-[#6E4023]/64 to-[#4D2A17]/68 shadow-[0_16px_32px_-14px_rgba(77,42,23,0.40),inset_0_1.5px_0_rgba(255,244,218,0.42),inset_0_-2px_0_rgba(46,22,10,0.26)]'
      : 'border-white/38 bg-gradient-to-br from-[#755054]/44 via-[#5A3A3F]/48 to-[#43292D]/54 shadow-[0_14px_30px_-14px_rgba(52,26,32,0.28),inset_0_1.5px_0_rgba(255,255,255,0.44),inset_0_-2px_0_rgba(32,14,18,0.22)]';

  if (variant === 'inline') {
    return (
      <div
        role="timer"
        aria-label={`Timer readout ${fullReadout}`}
        data-cadence-keep-bg="true"
        data-cadence-keep-radius="true"
        className={`inline-flex items-center rounded-[16px] border backdrop-blur-xl px-4 py-2 select-none ${dialSurfaceClass}`}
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
      data-cadence-keep-bg="true"
      data-cadence-keep-radius="true"
      className={`relative rounded-[18px] border backdrop-blur-xl overflow-hidden transition-colors px-3.5 pt-3 ${
        showCrewBackdrop ? 'pb-12' : 'pb-3.5'
      } select-none ${dialSurfaceClass}`}
    >
      {/* Subtle glossy glass highlight */}
      <div
        aria-hidden="true"
        className="pointer-events-none absolute -top-10 -left-8 w-44 h-28 rounded-full bg-white/[0.14] blur-2xl"
      />

      {/* Animated Mini-Engineering Crew Scene inside Stopwatch Background */}
      <EngineeringCrewStrip visible={showCrewBackdrop} />

      {/* Top 30-Segment Micro-Bar Progress Gauge */}
      <div className="relative z-10 mb-3 pb-2 border-b border-white/[0.14]" aria-hidden="true">
        <div className="flex items-end justify-between gap-[2px]">
          {PROGRESS_BARS.map((idx) => {
            const isLit = idx < litProgressCount;
            const isLead = isLit && idx === litProgressCount - 1;
            const isMajor = idx % 5 === 0 || idx === PROGRESS_BAR_COUNT - 1;
            return (
              <span
                key={idx}
                className={`flex-1 max-w-[5px] rounded-full transition-colors duration-150 ${
                  isMajor ? 'h-[8px]' : 'h-[5px]'
                } ${
                  isLead
                    ? isRunning
                      ? 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.9)]'
                      : isPaused
                        ? 'bg-[#FEF3C7] shadow-[0_0_6px_rgba(251,211,141,0.85)]'
                        : 'bg-white/90'
                    : isLit
                      ? isRunning
                        ? 'bg-white/85'
                        : isPaused
                          ? 'bg-[#F7C873]'
                          : 'bg-white/65'
                      : isMajor
                        ? 'bg-white/24'
                        : 'bg-white/12'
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
        <div className="inline-flex items-baseline justify-center font-sans font-bold tabular-nums leading-none tracking-tight text-[42px] sm:text-[46px] drop-shadow-[0_2px_10px_rgba(32,10,18,0.45)]">
          <div className="flex flex-col items-center">
            <span className={primaryTextClass}>{safeHours}</span>
            <span
              className="mt-1.5 font-sans text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65"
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
              className="mt-1.5 font-sans text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65"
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
              className="mt-1.5 font-sans text-[10px] font-semibold uppercase tracking-[0.16em] text-white/65"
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
