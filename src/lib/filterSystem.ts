import { type ReportPeriodMode, getWeekBounds } from './analytics';
import { formatShortDate, toDateKey } from './formatters';
import type { TaskPriority, TaskStatus, WorkweekStart } from '../types/models';

export type CadenceDatePreset =
  | 'all'
  | 'today'
  | 'yesterday'
  | 'week'
  | 'month'
  | 'single'
  | 'custom';

export type CadenceLoggedHoursFilter = 'all' | 'yes' | 'no';
export type CadenceBillingFilter = 'all' | 'billable' | 'non_billable';
export type CadenceStatusFilter = 'all' | TaskStatus;
export type CadencePriorityFilter = 'all' | TaskPriority;

export interface CadenceFilterState {
  datePreset: CadenceDatePreset;
  singleDate: string; // YYYY-MM-DD
  dateFrom: string; // YYYY-MM-DD
  dateTo: string; // YYYY-MM-DD
  loggedHours: CadenceLoggedHoursFilter;
  billing: CadenceBillingFilter;
  status: CadenceStatusFilter;
  priority: CadencePriorityFilter;
}

export const CADENCE_DATE_PRESETS: ReadonlyArray<{
  value: CadenceDatePreset;
  label: string;
}> = [
  { value: 'all', label: 'All Dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'single', label: 'Select Date' },
  { value: 'custom', label: 'Date Range' },
];

export const CADENCE_STATUS_GROUPS: ReadonlyArray<{
  status: Exclude<TaskStatus, 'done'>;
  label: string;
  dotClass: string;
}> = [
  { status: 'in_progress', label: 'In Progress', dotClass: 'bg-sky-500 dark:bg-[#42D5F5]' },
  { status: 'review', label: 'In Review', dotClass: 'bg-amber-500 dark:bg-[#F5B942]' },
  { status: 'todo', label: 'To Do', dotClass: 'bg-slate-400 dark:bg-[#9BB0C6]' },
];

export const CADENCE_STATUS_LABELS: Record<TaskStatus, string> = {
  in_progress: 'In Progress',
  review: 'In Review',
  todo: 'To Do',
  done: 'Done',
};

/**
 * Shared Tailwind class tokens matching the Focus Task Customization bar
 * so every filter bar across the workspace renders with identical geometry and colors.
 */
export const FILTER_BAR_STYLES = {
  container:
    'rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] overflow-hidden',
  header:
    'px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-50/75 dark:bg-[#151E28]/70',
  title:
    'inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6] shrink-0 pr-1',
  divider:
    'hidden sm:inline-block h-4 w-px bg-slate-200 dark:bg-[#293746] shrink-0',
  tabButtonBase:
    'h-7 px-2.5 rounded-[4px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap',
  tabButtonActive:
    'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs',
  tabButtonIdle:
    'bg-white/70 dark:bg-[#0B0F14]/60 text-slate-600 dark:text-[#9BB0C6] border-slate-200/80 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA] hover:border-slate-300 dark:hover:border-[#42D5F5]/35',
  panel:
    'px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2',
  segmentedGroup:
    'inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]',
  segmentedBtnBase:
    'h-6.5 px-2.5 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1.5',
  segmentedBtnIdle:
    'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]',
  segmentedBtnActiveCyan:
    'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs',
  segmentedBtnActiveNeutral:
    'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
  segmentedBtnActiveEmerald:
    'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
  segmentedBtnActiveAmber:
    'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
  input:
    'h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]',
  iconButton:
    'h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors',
  hintText: 'text-[11px] font-mono text-slate-400 dark:text-[#64748B]',
  resetActive:
    'h-6.5 px-2 inline-flex items-center gap-1 rounded-[4px] border text-[11px] font-medium transition-colors border-sky-300/90 dark:border-[#42D5F5]/45 bg-sky-50/80 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100 dark:hover:bg-[#42D5F5]/20 hover:border-sky-400 dark:hover:border-[#42D5F5]/70',
  resetDisabled:
    'h-6.5 px-2 inline-flex items-center gap-1 rounded-[4px] border text-[11px] font-medium transition-colors border-slate-200/80 dark:border-[#293746] bg-white/70 dark:bg-[#0B0F14]/60 text-slate-400 dark:text-[#64748B] opacity-60 cursor-not-allowed',
  collapseButton:
    'h-6.5 w-6.5 inline-flex items-center justify-center rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] transition-colors',
} as const;

export function createDefaultCadenceFilter(
  todayKey: string,
  defaultDatePreset: CadenceDatePreset = 'all'
): CadenceFilterState {
  return {
    datePreset: defaultDatePreset,
    singleDate: todayKey,
    dateFrom: todayKey,
    dateTo: todayKey,
    loggedHours: 'all',
    billing: 'all',
    status: 'all',
    priority: 'all',
  };
}

export function normalizeLegacyDatePreset(value?: string | null): CadenceDatePreset {
  if (value === 'range' || value === 'custom') return 'custom';
  if (
    value === 'all' ||
    value === 'today' ||
    value === 'yesterday' ||
    value === 'week' ||
    value === 'month' ||
    value === 'single'
  ) {
    return value;
  }
  return 'all';
}

export function normalizeLegacyLoggedFilter(value?: string | null): CadenceLoggedHoursFilter {
  if (value === 'yes' || value === 'with_time') return 'yes';
  if (value === 'no' || value === 'without_time') return 'no';
  return 'all';
}

export function shiftFilterDateKey(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    const d = new Date();
    d.setDate(d.getDate() + deltaDays);
    return toDateKey(d);
  }
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  return toDateKey(d);
}

export function resolveFilterDateBounds(
  filter: Pick<CadenceFilterState, 'datePreset' | 'singleDate' | 'dateFrom' | 'dateTo'>,
  todayKey: string,
  workweekStart: WorkweekStart = 'monday'
): { startKey: string; endKey: string } | null {
  if (filter.datePreset === 'all') return null;
  if (filter.datePreset === 'today') {
    return { startKey: todayKey, endKey: todayKey };
  }
  if (filter.datePreset === 'yesterday') {
    const yKey = shiftFilterDateKey(todayKey, -1);
    return { startKey: yKey, endKey: yKey };
  }
  if (filter.datePreset === 'week') {
    const bounds = getWeekBounds(new Date(), workweekStart);
    return { startKey: bounds.startKey, endKey: bounds.endKey };
  }
  if (filter.datePreset === 'month') {
    const now = new Date();
    const start = new Date(now.getFullYear(), now.getMonth(), 1);
    const end = new Date(now.getFullYear(), now.getMonth() + 1, 0);
    return { startKey: toDateKey(start), endKey: toDateKey(end) };
  }
  if (filter.datePreset === 'single') {
    const target = filter.singleDate || todayKey;
    return { startKey: target, endKey: target };
  }
  const rawStart = filter.dateFrom || '0000-01-01';
  const rawEnd = filter.dateTo || '9999-12-31';
  return rawStart <= rawEnd
    ? { startKey: rawStart, endKey: rawEnd }
    : { startKey: rawEnd, endKey: rawStart };
}

export function toReportPeriodParams(
  filter: Pick<CadenceFilterState, 'datePreset' | 'singleDate' | 'dateFrom' | 'dateTo'>,
  todayKey: string
): { periodMode: ReportPeriodMode; customStart?: string; customEnd?: string } {
  if (filter.datePreset === 'single') {
    const d = filter.singleDate || todayKey;
    return { periodMode: 'custom', customStart: d, customEnd: d };
  }
  if (filter.datePreset === 'custom') {
    const rawStart = filter.dateFrom || todayKey;
    const rawEnd = filter.dateTo || todayKey;
    return rawStart <= rawEnd
      ? { periodMode: 'custom', customStart: rawStart, customEnd: rawEnd }
      : { periodMode: 'custom', customStart: rawEnd, customEnd: rawStart };
  }
  return { periodMode: filter.datePreset };
}

export function getDateBadgeLabel(
  filter: Pick<CadenceFilterState, 'datePreset' | 'singleDate' | 'dateFrom' | 'dateTo'>,
  todayKey: string
): string | null {
  switch (filter.datePreset) {
    case 'all':
      return null;
    case 'today':
      return 'Today';
    case 'yesterday':
      return 'Yesterday';
    case 'week':
      return 'Week';
    case 'month':
      return 'Month';
    case 'single':
      return formatShortDate(filter.singleDate || todayKey);
    case 'custom':
      return 'Range';
  }
}

export function getLoggedBadgeLabel(loggedHours: CadenceLoggedHoursFilter): string | null {
  if (loggedHours === 'yes') return 'Yes';
  if (loggedHours === 'no') return 'No';
  return null;
}

export function getBillingBadgeLabel(billing: CadenceBillingFilter): string | null {
  if (billing === 'billable') return 'Billable';
  if (billing === 'non_billable') return 'Non-Bill.';
  return null;
}

export function getStatusBadgeLabel(status: CadenceStatusFilter): string | null {
  if (status === 'all') return null;
  return CADENCE_STATUS_LABELS[status];
}

export function getPriorityBadgeLabel(priority: CadencePriorityFilter): string | null {
  if (priority === 'all') return null;
  if (priority === 'high') return 'High';
  if (priority === 'medium') return 'Med';
  return 'Low';
}

export function hasActiveCadenceFilter(
  filter: CadenceFilterState,
  defaultDatePreset: CadenceDatePreset = 'all'
): boolean {
  return (
    filter.datePreset !== defaultDatePreset ||
    filter.loggedHours !== 'all' ||
    filter.billing !== 'all' ||
    filter.status !== 'all' ||
    filter.priority !== 'all'
  );
}
