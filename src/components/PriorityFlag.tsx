import { useEffect, useId, useRef, useState } from 'react';
import { Check, ChevronDown, Flag } from 'lucide-react';
import type { TaskPriority } from '../types/models';

export interface PriorityMeta {
  value: TaskPriority;
  label: string;
  shortLabel: string;
  tooltipTitle: string;
  tooltipHint: string;
  iconClass: string;
  prominentIconClass: string;
  textClass: string;
  buttonClass: string;
  prominentButtonClass: string;
  labelBadgeClass: string;
  menuActiveClass: string;
}

export const PRIORITY_ORDER: ReadonlyArray<TaskPriority> = ['high', 'medium', 'low'];

export const PRIORITY_META: Record<TaskPriority, PriorityMeta> = {
  high: {
    value: 'high',
    label: 'High',
    shortLabel: 'High',
    tooltipTitle: 'High Priority',
    tooltipHint: 'Urgent — tackle first',
    iconClass: 'text-red-600 dark:text-red-400 fill-red-500/25 dark:fill-red-400/25',
    prominentIconClass: 'text-red-600 dark:text-red-400 fill-red-500/40 dark:fill-red-400/40',
    textClass: 'text-red-700 dark:text-red-400',
    buttonClass:
      'bg-red-500/8 dark:bg-red-500/12 text-red-700 dark:text-red-400 border-red-500/30 dark:border-red-400/35 hover:bg-red-500/14 hover:border-red-500/50 dark:hover:bg-red-500/18 dark:hover:border-red-400/55',
    prominentButtonClass:
      'bg-red-500/12 dark:bg-red-500/16 text-red-700 dark:text-red-300 border-red-500/40 dark:border-red-400/45 shadow-2xs hover:bg-red-500/18 hover:border-red-500/60 dark:hover:bg-red-500/24 dark:hover:border-red-400/65',
    labelBadgeClass:
      'bg-red-500/10 dark:bg-red-500/14 text-red-700 dark:text-red-300 border-red-500/30 dark:border-red-400/35',
    menuActiveClass: 'bg-red-500/10 dark:bg-red-500/15 text-red-700 dark:text-red-300',
  },
  medium: {
    value: 'medium',
    label: 'Medium',
    shortLabel: 'Med',
    tooltipTitle: 'Medium Priority',
    tooltipHint: 'Standard — next in queue',
    iconClass:
      'text-amber-600 dark:text-cadence-warning fill-amber-500/25 dark:fill-amber-400/25',
    prominentIconClass:
      'text-amber-600 dark:text-cadence-warning fill-amber-500/40 dark:fill-amber-400/40',
    textClass: 'text-amber-700 dark:text-cadence-warning',
    buttonClass:
      'bg-amber-500/8 dark:bg-cadence-warning/10 text-amber-700 dark:text-cadence-warning border-amber-500/30 dark:border-cadence-warning/35 hover:bg-amber-500/14 hover:border-amber-500/50 dark:hover:bg-cadence-warning/16 dark:hover:border-cadence-warning/55',
    prominentButtonClass:
      'bg-amber-500/12 dark:bg-cadence-warning/14 text-amber-800 dark:text-cadence-warning border-amber-500/40 dark:border-cadence-warning/45 shadow-2xs hover:bg-amber-500/18 hover:border-amber-500/60 dark:hover:bg-cadence-warning/22 dark:hover:border-cadence-warning/65',
    labelBadgeClass:
      'bg-amber-500/10 dark:bg-cadence-warning/12 text-amber-800 dark:text-cadence-warning border-amber-500/30 dark:border-cadence-warning/35',
    menuActiveClass:
      'bg-amber-500/10 dark:bg-cadence-warning/15 text-amber-800 dark:text-cadence-warning',
  },
  low: {
    value: 'low',
    label: 'Low',
    shortLabel: 'Low',
    tooltipTitle: 'Low Priority',
    tooltipHint: 'Flexible — when time permits',
    iconClass: 'text-blue-600 dark:text-sky-400 fill-blue-500/20 dark:fill-sky-400/20',
    prominentIconClass: 'text-blue-600 dark:text-sky-400 fill-blue-500/35 dark:fill-sky-400/35',
    textClass: 'text-blue-700 dark:text-sky-400',
    buttonClass:
      'bg-blue-500/8 dark:bg-sky-500/10 text-blue-700 dark:text-sky-400 border-blue-500/25 dark:border-sky-400/30 hover:bg-blue-500/14 hover:border-blue-500/45 dark:hover:bg-sky-500/16 dark:hover:border-sky-400/50',
    prominentButtonClass:
      'bg-blue-500/12 dark:bg-sky-500/14 text-blue-700 dark:text-sky-300 border-blue-500/35 dark:border-sky-400/40 shadow-2xs hover:bg-blue-500/18 hover:border-blue-500/55 dark:hover:bg-sky-500/22 dark:hover:border-sky-400/60',
    labelBadgeClass:
      'bg-blue-500/10 dark:bg-sky-500/12 text-blue-700 dark:text-sky-300 border-blue-500/25 dark:border-sky-400/35',
    menuActiveClass: 'bg-blue-500/10 dark:bg-sky-500/15 text-blue-700 dark:text-sky-300',
  },
};

type TooltipAlign = 'left' | 'center' | 'right';

interface PriorityTooltipProps {
  id: string;
  meta: PriorityMeta;
  interactive?: boolean;
  align?: TooltipAlign;
  hidden?: boolean;
}

function PriorityTooltip({
  id,
  meta,
  interactive = false,
  align = 'center',
  hidden = false,
}: PriorityTooltipProps) {
  if (hidden) return null;

  const positionClass =
    align === 'left'
      ? 'left-0'
      : align === 'right'
        ? 'right-0'
        : 'left-1/2 -translate-x-1/2';

  const arrowClass =
    align === 'left'
      ? 'left-3'
      : align === 'right'
        ? 'right-3'
        : 'left-1/2 -translate-x-1/2';

  return (
    <span
      id={id}
      role="tooltip"
      className={`pointer-events-none absolute bottom-full mb-2 z-50 w-max max-w-[240px] rounded-lg px-2.5 py-1.5 bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 shadow-lg border border-slate-800/80 dark:border-slate-300 opacity-0 translate-y-1 group-hover/pflag:opacity-100 group-hover/pflag:translate-y-0 group-focus-within/pflag:opacity-100 group-focus-within/pflag:translate-y-0 transition-[opacity,transform] duration-150 ease-out text-left ${positionClass}`}
    >
      <span className="flex items-center gap-1.5 text-[11.5px] font-semibold leading-tight whitespace-nowrap">
        <Flag
          className={`w-3 h-3 shrink-0 ${
            meta.value === 'high'
              ? 'text-red-400 dark:text-red-600 fill-red-400/35 dark:fill-red-600/30'
              : meta.value === 'medium'
                ? 'text-amber-400 dark:text-amber-600 fill-amber-400/35 dark:fill-amber-600/30'
                : 'text-sky-400 dark:text-blue-600 fill-sky-400/35 dark:fill-blue-600/30'
          }`}
          aria-hidden="true"
        />
        <span>{meta.tooltipTitle}</span>
      </span>
      <span className="mt-0.5 block text-[10.5px] leading-snug text-slate-300 dark:text-slate-600 whitespace-nowrap">
        {meta.tooltipHint}
        {interactive ? ' · Click to change' : ''}
      </span>
      <span
        aria-hidden="true"
        className={`absolute top-full -mt-px w-2 h-2 rotate-45 bg-slate-900 dark:bg-slate-100 border-r border-b border-slate-800/80 dark:border-slate-300 ${arrowClass}`}
      />
    </span>
  );
}

interface PriorityFlagLabelProps {
  priority: TaskPriority;
  compact?: boolean;
  prominent?: boolean;
  showTooltip?: boolean;
  tooltipAlign?: TooltipAlign;
  className?: string;
}

/**
 * Color-coded priority flag + text label with accessible hover/focus tooltip for read-only/completed/archived rows.
 */
export function PriorityFlagLabel({
  priority,
  compact = false,
  prominent = false,
  showTooltip = true,
  tooltipAlign = 'center',
  className = '',
}: PriorityFlagLabelProps) {
  const tooltipId = useId();
  const meta = PRIORITY_META[priority] ?? PRIORITY_META.medium;

  return (
    <span
      className={`group/pflag relative inline-flex items-center shrink-0 ${className}`}
      title=""
      aria-describedby={showTooltip ? tooltipId : undefined}
    >
      <span
        tabIndex={showTooltip ? 0 : undefined}
        className={`inline-flex items-center gap-1 whitespace-nowrap shrink-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 dark:focus-visible:ring-cadence-cyan/45 rounded ${
          prominent
            ? `px-1.5 py-0.5 border font-semibold ${compact ? 'text-[11px]' : 'text-[11.5px]'} ${meta.labelBadgeClass}`
            : `font-medium ${compact ? 'text-[11px]' : 'text-[12px]'} ${meta.textClass}`
        }`}
      >
        <Flag
          className={`${compact ? 'w-3 h-3' : 'w-3.5 h-3.5'} shrink-0 ${
            prominent ? meta.prominentIconClass : meta.iconClass
          }`}
          aria-hidden="true"
        />
        <span>{meta.label}</span>
      </span>
      {showTooltip && (
        <PriorityTooltip id={tooltipId} meta={meta} interactive={false} align={tooltipAlign} />
      )}
    </span>
  );
}

interface PriorityFlagButtonProps {
  priority: TaskPriority;
  onChange: (next: TaskPriority) => void;
  size?: 'xs' | 'sm' | 'md';
  align?: 'left' | 'right';
  tooltipAlign?: TooltipAlign;
  prominent?: boolean;
  showTooltip?: boolean;
  ariaLabel?: string;
  showCaret?: boolean;
  className?: string;
}

/**
 * Interactive color-coded priority flag button with an accessible hover/focus tooltip and instant popover selector (High, Medium, Low).
 * Stops click propagation so it can sit inside clickable task cards without opening details modals.
 */
export function PriorityFlagButton({
  priority,
  onChange,
  size = 'sm',
  align = 'right',
  tooltipAlign,
  prominent = false,
  showTooltip = true,
  ariaLabel,
  showCaret = false,
  className = '',
}: PriorityFlagButtonProps) {
  const [open, setOpen] = useState(false);
  const containerRef = useRef<HTMLDivElement | null>(null);
  const tooltipId = useId();
  const meta = PRIORITY_META[priority] ?? PRIORITY_META.medium;
  const resolvedTooltipAlign: TooltipAlign = tooltipAlign ?? align;

  useEffect(() => {
    if (!open) return;
    const handlePointerDown = (e: MouseEvent) => {
      if (containerRef.current && !containerRef.current.contains(e.target as Node)) {
        setOpen(false);
      }
    };
    const handleKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        setOpen(false);
      }
    };
    document.addEventListener('mousedown', handlePointerDown);
    document.addEventListener('keydown', handleKeyDown);
    return () => {
      document.removeEventListener('mousedown', handlePointerDown);
      document.removeEventListener('keydown', handleKeyDown);
    };
  }, [open]);

  const sizeClass =
    size === 'xs'
      ? 'h-6 px-1.5 text-[11px] gap-1 rounded'
      : size === 'md'
        ? 'h-8 px-2.5 text-[12px] gap-1.5 rounded-lg'
        : 'h-7 px-2 text-[11.5px] gap-1.5 rounded-md';

  const iconSizeClass = size === 'xs' ? 'w-3 h-3' : 'w-3.5 h-3.5';

  return (
    <div
      ref={containerRef}
      className={`group/pflag relative inline-flex shrink-0 ${className}`}
      onClick={(e) => e.stopPropagation()}
      onMouseDown={(e) => e.stopPropagation()}
    >
      <button
        type="button"
        title=""
        aria-haspopup="menu"
        aria-expanded={open}
        aria-describedby={showTooltip && !open ? tooltipId : undefined}
        aria-label={ariaLabel || `${meta.tooltipTitle} (${meta.tooltipHint}). Click to change.`}
        onClick={(e) => {
          e.stopPropagation();
          setOpen((prev) => !prev);
        }}
        className={`inline-flex items-center border transition-colors whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-sky-500/40 dark:focus-visible:ring-cadence-cyan/45 ${
          prominent ? 'font-semibold' : 'font-medium'
        } ${sizeClass} ${prominent ? meta.prominentButtonClass : meta.buttonClass}`}
      >
        <Flag
          className={`${iconSizeClass} shrink-0 ${
            prominent ? meta.prominentIconClass : meta.iconClass
          }`}
          aria-hidden="true"
        />
        <span>{meta.label}</span>
        {showCaret && <ChevronDown className="w-3 h-3 opacity-70 shrink-0" aria-hidden="true" />}
      </button>

      {showTooltip && (
        <PriorityTooltip
          id={tooltipId}
          meta={meta}
          interactive
          align={resolvedTooltipAlign}
          hidden={open}
        />
      )}

      {open && (
        <div
          role="menu"
          aria-label="Select task priority"
          className={`absolute top-full mt-1 z-40 w-44 rounded-lg border border-slate-200 dark:border-cadence-border bg-white dark:bg-cadence-panel shadow-lg py-1 ${
            align === 'left' ? 'left-0' : 'right-0'
          }`}
        >
          {PRIORITY_ORDER.map((level) => {
            const opt = PRIORITY_META[level];
            const isSelected = level === priority;
            return (
              <button
                key={level}
                type="button"
                role="menuitemradio"
                aria-checked={isSelected}
                onClick={(e) => {
                  e.stopPropagation();
                  setOpen(false);
                  if (level !== priority) {
                    onChange(level);
                  }
                }}
                className={`w-full px-2.5 py-1.5 text-left text-[12px] font-medium flex items-center justify-between gap-2 transition-colors whitespace-nowrap ${
                  isSelected
                    ? opt.menuActiveClass
                    : 'text-slate-700 dark:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-card'
                }`}
              >
                <span className="inline-flex items-center gap-2">
                  <Flag
                    className={`w-3.5 h-3.5 shrink-0 ${opt.prominentIconClass}`}
                    aria-hidden="true"
                  />
                  <span>{opt.label}</span>
                </span>
                {isSelected && <Check className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />}
              </button>
            );
          })}
        </div>
      )}
    </div>
  );
}

interface PriorityFilterBarProps {
  value: 'all' | TaskPriority;
  onChange: (next: 'all' | TaskPriority) => void;
  counts?: Record<TaskPriority, number>;
  className?: string;
}

/**
 * Interactive segmented filter bar with color-coded priority flags (All / High / Medium / Low).
 */
export function PriorityFilterBar({
  value,
  onChange,
  counts,
  className = '',
}: PriorityFilterBarProps) {
  return (
    <div
      role="group"
      aria-label="Filter tasks by priority"
      className={`inline-flex items-center gap-0.5 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746] ${className}`}
    >
      <button
        type="button"
        aria-pressed={value === 'all'}
        onClick={() => onChange('all')}
        className={`h-6.5 px-2.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
          value === 'all'
            ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#E2EBF3] shadow-2xs border border-slate-200/80 dark:border-[#293746]'
            : 'text-slate-500 dark:text-[#96A9BC] hover:text-slate-800 dark:hover:text-[#E2EBF3] border border-transparent'
        }`}
      >
        All
      </button>
      {PRIORITY_ORDER.map((level) => {
        const meta = PRIORITY_META[level];
        const active = value === level;
        const count = counts?.[level];
        return (
          <button
            key={level}
            type="button"
            aria-pressed={active}
            onClick={() => onChange(active ? 'all' : level)}
            title={`${meta.tooltipTitle} — ${meta.tooltipHint}`}
            className={`h-6.5 px-2.5 inline-flex items-center gap-1 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
              active
                ? `bg-white dark:bg-[#151E28] shadow-2xs border border-slate-200/80 dark:border-[#293746] ${meta.textClass}`
                : 'text-slate-600 dark:text-[#96A9BC] hover:text-slate-900 dark:hover:text-[#E2EBF3] border border-transparent'
            }`}
          >
            <Flag className={`w-3 h-3 shrink-0 ${meta.prominentIconClass}`} aria-hidden="true" />
            <span>{meta.label}</span>
            {typeof count === 'number' && (
              <span className="font-mono tabular-nums text-[10.5px] opacity-75">{count}</span>
            )}
          </button>
        );
      })}
    </div>
  );
}
