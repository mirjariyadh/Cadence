import { memo, useMemo } from 'react';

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

type SegmentId = 'a' | 'b' | 'c' | 'd' | 'e' | 'f' | 'g';

const ALL_SEGMENTS: readonly SegmentId[] = ['a', 'b', 'c', 'd', 'e', 'f', 'g'];

// Classic 7-bar (7-segment) LED digit map
const SEVEN_BAR_MAP: Record<string, ReadonlySet<SegmentId>> = {
  '0': new Set(['a', 'b', 'c', 'd', 'e', 'f']),
  '1': new Set(['b', 'c']),
  '2': new Set(['a', 'b', 'g', 'e', 'd']),
  '3': new Set(['a', 'b', 'g', 'c', 'd']),
  '4': new Set(['f', 'g', 'b', 'c']),
  '5': new Set(['a', 'f', 'g', 'c', 'd']),
  '6': new Set(['a', 'f', 'e', 'd', 'c', 'g']),
  '7': new Set(['a', 'b', 'c']),
  '8': new Set(['a', 'b', 'c', 'd', 'e', 'f', 'g']),
  '9': new Set(['a', 'b', 'c', 'd', 'f', 'g']),
};

// Digit cell geometry in SVG units
const DIGIT_W = 28;
const DIGIT_H = 48;
const BAR_T = 4.6;
const HALF_T = BAR_T / 2;
const MITER_GAP = 1.15;
const MID_Y = DIGIT_H / 2;

const PROGRESS_BAR_COUNT = 30;
const PROGRESS_BARS = Array.from({ length: PROGRESS_BAR_COUNT }, (_, i) => i);

function buildHorizontalBarPoints(x1: number, x2: number, yCenter: number, thickness = BAR_T): string {
  const h = thickness / 2;
  return [
    `${x1 + h},${yCenter - h}`,
    `${x2 - h},${yCenter - h}`,
    `${x2},${yCenter}`,
    `${x2 - h},${yCenter + h}`,
    `${x1 + h},${yCenter + h}`,
    `${x1},${yCenter}`,
  ].join(' ');
}

function buildVerticalBarPoints(xCenter: number, y1: number, y2: number, thickness = BAR_T): string {
  const h = thickness / 2;
  return [
    `${xCenter},${y1}`,
    `${xCenter + h},${y1 + h}`,
    `${xCenter + h},${y2 - h}`,
    `${xCenter},${y2}`,
    `${xCenter - h},${y2 - h}`,
    `${xCenter - h},${y1 + h}`,
  ].join(' ');
}

// Precomputed chamfered hexagonal polygons for all 7 bars (origin at 0,0)
const SEGMENT_POLYGONS: Record<SegmentId, { main: string; core: string }> = (() => {
  const leftX = HALF_T;
  const rightX = DIGIT_W - HALF_T;
  const topY = HALF_T;
  const botY = DIGIT_H - HALF_T;

  const hX1 = HALF_T + MITER_GAP;
  const hX2 = DIGIT_W - HALF_T - MITER_GAP;

  const vTopY1 = HALF_T + MITER_GAP;
  const vTopY2 = MID_Y - MITER_GAP;
  const vBotY1 = MID_Y + MITER_GAP;
  const vBotY2 = DIGIT_H - HALF_T - MITER_GAP;

  const coreT = BAR_T * 0.34;
  const coreInset = 1.6;

  return {
    a: {
      main: buildHorizontalBarPoints(hX1, hX2, topY),
      core: buildHorizontalBarPoints(hX1 + coreInset, hX2 - coreInset, topY, coreT),
    },
    g: {
      main: buildHorizontalBarPoints(hX1, hX2, MID_Y),
      core: buildHorizontalBarPoints(hX1 + coreInset, hX2 - coreInset, MID_Y, coreT),
    },
    d: {
      main: buildHorizontalBarPoints(hX1, hX2, botY),
      core: buildHorizontalBarPoints(hX1 + coreInset, hX2 - coreInset, botY, coreT),
    },
    f: {
      main: buildVerticalBarPoints(leftX, vTopY1, vTopY2),
      core: buildVerticalBarPoints(leftX, vTopY1 + coreInset, vTopY2 - coreInset, coreT),
    },
    b: {
      main: buildVerticalBarPoints(rightX, vTopY1, vTopY2),
      core: buildVerticalBarPoints(rightX, vTopY1 + coreInset, vTopY2 - coreInset, coreT),
    },
    e: {
      main: buildVerticalBarPoints(leftX, vBotY1, vBotY2),
      core: buildVerticalBarPoints(leftX, vBotY1 + coreInset, vBotY2 - coreInset, coreT),
    },
    c: {
      main: buildVerticalBarPoints(rightX, vBotY1, vBotY2),
      core: buildVerticalBarPoints(rightX, vBotY1 + coreInset, vBotY2 - coreInset, coreT),
    },
  };
})();

interface PlacedDigit {
  key: string;
  x: number;
  y: number;
  char: string;
  isSeconds: boolean;
}

interface PlacedColon {
  key: string;
  cx: number;
  cyTop: number;
  cyBot: number;
}

interface SegmentLabelPos {
  label: string;
  centerPercent: number;
}

function buildDisplayLayout(hours: string, minutes: string, seconds: string): {
  digits: PlacedDigit[];
  colons: PlacedColon[];
  width: number;
  height: number;
  labels: SegmentLabelPos[];
} {
  const safeHours = (hours || '00').replace(/[^0-9]/g, '') || '00';
  const safeMinutes = (minutes || '00').replace(/[^0-9]/g, '') || '00';
  const safeSeconds = (seconds || '00').replace(/[^0-9]/g, '') || '00';

  const padX = 7;
  const padY = 5;
  const digitGap = 6.5;
  const colonSlotW = 13;

  const digits: PlacedDigit[] = [];
  const colons: PlacedColon[] = [];
  let cursorX = padX;

  const pushGroup = (str: string, groupKey: string, isSeconds: boolean) => {
    const startX = cursorX;
    for (let i = 0; i < str.length; i++) {
      digits.push({
        key: `${groupKey}-${i}`,
        x: cursorX,
        y: padY,
        char: str[i],
        isSeconds,
      });
      cursorX += DIGIT_W;
      if (i < str.length - 1) {
        cursorX += digitGap;
      }
    }
    return (startX + cursorX) / 2;
  };

  const pushColon = (colonKey: string) => {
    const cx = cursorX + colonSlotW / 2;
    colons.push({
      key: colonKey,
      cx,
      cyTop: padY + DIGIT_H * 0.32,
      cyBot: padY + DIGIT_H * 0.68,
    });
    cursorX += colonSlotW;
  };

  const hrsCenter = pushGroup(safeHours, 'h', false);
  pushColon('c1');
  const minCenter = pushGroup(safeMinutes, 'm', false);
  pushColon('c2');
  const secCenter = pushGroup(safeSeconds, 's', true);

  const width = cursorX + padX;
  const height = padY * 2 + DIGIT_H;

  return {
    digits,
    colons,
    width,
    height,
    labels: [
      { label: 'HRS', centerPercent: (hrsCenter / width) * 100 },
      { label: 'MIN', centerPercent: (minCenter / width) * 100 },
      { label: 'SEC', centerPercent: (secCenter / width) * 100 },
    ],
  };
}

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

function renderSevenBarSvg(
  layout: ReturnType<typeof buildDisplayLayout>,
  colonLit: boolean,
  palette: {
    primary: string;
    primaryCore: string;
    seconds: string;
    secondsCore: string;
    colon: string;
    unlit: string;
    haloOpacity: number;
  },
  svgClassName: string
) {
  return (
    <svg
      viewBox={`0 0 ${layout.width} ${layout.height}`}
      className={svgClassName}
      aria-hidden="true"
    >
      {/* Slight -4deg hardware instrument slant centered vertically */}
      <g transform={`translate(${layout.height * 0.035}, 0) skewX(-4)`}>
        {layout.digits.map((d) => {
          const litSet = SEVEN_BAR_MAP[d.char] ?? SEVEN_BAR_MAP['0'];
          const fill = d.isSeconds ? palette.seconds : palette.primary;
          const core = d.isSeconds ? palette.secondsCore : palette.primaryCore;
          return (
            <g key={d.key} transform={`translate(${d.x}, ${d.y})`}>
              {ALL_SEGMENTS.map((segId) => {
                const poly = SEGMENT_POLYGONS[segId];
                const isLit = litSet.has(segId);
                if (!isLit) {
                  return <polygon key={segId} points={poly.main} fill={palette.unlit} />;
                }
                return (
                  <g key={segId}>
                    <polygon
                      points={poly.main}
                      fill={fill}
                      stroke={fill}
                      strokeWidth={2.2}
                      strokeLinejoin="round"
                      opacity={palette.haloOpacity}
                    />
                    <polygon points={poly.main} fill={fill} />
                    <polygon points={poly.core} fill={core} opacity={0.48} />
                  </g>
                );
              })}
            </g>
          );
        })}

        {layout.colons.map((c) => {
          const r = 2.35;
          const topPts = `${c.cx},${c.cyTop - r} ${c.cx + r},${c.cyTop} ${c.cx},${c.cyTop + r} ${c.cx - r},${c.cyTop}`;
          const botPts = `${c.cx},${c.cyBot - r} ${c.cx + r},${c.cyBot} ${c.cx},${c.cyBot + r} ${c.cx - r},${c.cyBot}`;
          if (!colonLit) {
            return (
              <g key={c.key}>
                <polygon points={topPts} fill={palette.unlit} />
                <polygon points={botPts} fill={palette.unlit} />
              </g>
            );
          }
          return (
            <g key={c.key}>
              <polygon
                points={topPts}
                fill={palette.colon}
                stroke={palette.colon}
                strokeWidth={2}
                strokeLinejoin="round"
                opacity={palette.haloOpacity}
              />
              <polygon points={topPts} fill={palette.colon} />
              <polygon
                points={botPts}
                fill={palette.colon}
                stroke={palette.colon}
                strokeWidth={2}
                strokeLinejoin="round"
                opacity={palette.haloOpacity}
              />
              <polygon points={botPts} fill={palette.colon} />
            </g>
          );
        })}
      </g>
    </svg>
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
  const isRunning = timerState === 'running';
  const isPaused = timerState === 'paused';

  const colonLit = isRunning ? elapsedSeconds % 2 === 0 : true;

  const layout = useMemo(
    () => buildDisplayLayout(hours, minutes, seconds),
    [hours, minutes, seconds]
  );

  const litProgressCount = computeLitProgressBars(
    mode,
    timerState,
    elapsedSeconds,
    focusTotalSeconds
  );

  const palette = isRunning
    ? {
        primary: '#42D5F5',
        primaryCore: '#E6FAFF',
        seconds: '#67E8F9',
        secondsCore: '#FFFFFF',
        colon: '#42D5F5',
        unlit: '#141E2B',
        haloOpacity: 0.24,
      }
    : isPaused
      ? {
          primary: '#F5B942',
          primaryCore: '#FEF3C7',
          seconds: '#F5B942',
          secondsCore: '#FEF3C7',
          colon: '#F5B942',
          unlit: '#191C22',
          haloOpacity: 0.22,
        }
      : {
          primary: '#CBD5E1',
          primaryCore: '#F8FAFC',
          seconds: '#94A3B8',
          secondsCore: '#E2E8F0',
          colon: '#64748B',
          unlit: '#131C27',
          haloOpacity: 0.12,
        };

  const fullReadout = `${hours}:${minutes}:${seconds}`;

  if (variant === 'inline') {
    return (
      <div
        role="timer"
        aria-label={`Timer readout ${fullReadout}`}
        className={`inline-flex items-center rounded-[4px] border bg-[#080C10] px-3 py-2 select-none ${
          isRunning
            ? 'border-[#293746] shadow-[inset_0_2px_10px_rgba(0,0,0,0.78),0_0_16px_-10px_rgba(66,213,245,0.45)]'
            : isPaused
              ? 'border-[#293746] shadow-[inset_0_2px_10px_rgba(0,0,0,0.78),0_0_14px_-10px_rgba(245,185,66,0.35)]'
              : 'border-slate-300/80 dark:border-[#293746] shadow-[inset_0_2px_10px_rgba(0,0,0,0.7)]'
        }`}
      >
        {renderSevenBarSvg(layout, colonLit, palette, 'h-[36px] sm:h-[42px] w-auto block')}
      </div>
    );
  }

  return (
    <div
      className={`relative rounded-[4px] border overflow-hidden transition-colors px-3 pt-2.5 pb-2.5 bg-[#080C10] select-none ${
        isRunning
          ? 'border-[#293746] shadow-[inset_0_2px_16px_rgba(0,0,0,0.84),0_0_20px_-10px_rgba(66,213,245,0.45)]'
          : isPaused
            ? 'border-[#293746] shadow-[inset_0_2px_16px_rgba(0,0,0,0.84),0_0_16px_-10px_rgba(245,185,66,0.34)]'
            : 'border-slate-300/80 dark:border-[#1E293B] shadow-[inset_0_2px_14px_rgba(0,0,0,0.75)]'
      }`}
    >
      {/* Top 30-Segment Micro-Bar Progress Gauge */}
      <div className="mb-2.5 pb-2 border-b border-[#16202C]/90" aria-hidden="true">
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

      {/* Main 7-Bar LED Segment Readout (HH : MM : SS) */}
      <div
        role="timer"
        aria-label={`Timer readout ${fullReadout}`}
        className="w-full flex flex-col items-center"
      >
        {renderSevenBarSvg(layout, colonLit, palette, 'w-full h-auto max-h-[68px] block')}

        {/* Precision-aligned HRS / MIN / SEC micro-labels */}
        <div className="relative w-full h-[14px] mt-1.5" aria-hidden="true">
          {layout.labels.map((item) => (
            <span
              key={item.label}
              style={{ left: `${item.centerPercent}%` }}
              className="absolute top-0 -translate-x-1/2 font-mono text-[9px] font-medium uppercase tracking-[0.18em] text-[#64748B]"
            >
              {item.label}
            </span>
          ))}
        </div>
      </div>
    </div>
  );
});
