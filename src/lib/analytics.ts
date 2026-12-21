import {
  addDays,
  differenceInCalendarDays,
  endOfMonth,
  endOfWeek,
  endOfYear,
  format,
  parseISO,
  startOfMonth,
  startOfWeek,
  startOfYear,
  subDays,
  subMonths,
  subWeeks,
  subYears,
} from 'date-fns';
import {
  WORK_TYPE_META,
  type BillingType,
  type Client,
  type Project,
  type ProjectStatus,
  type Task,
  type TaskPriority,
  type TaskStatus,
  type TimeEntry,
  type UserSettings,
  type WorkType,
  type WorkweekStart,
} from '../types/models';
import { formatDecimalHours, formatHoursMinutes } from './formatters';

export type ReportPeriodMode =
  | 'today'
  | 'yesterday'
  | 'last_7_days'
  | 'week'
  | 'last_week'
  | 'month'
  | 'last_month'
  | 'year'
  | 'custom'
  | 'all';
export type ReportBillableFilter = 'all' | 'billable' | 'non_billable';
export type ReportTaskStatusFilter = 'all' | TaskStatus;
export type ReportTaskPriorityFilter = 'all' | TaskPriority;
export type ReportProjectStatusFilter = 'all' | ProjectStatus | 'completed';
export type ReportProjectBillingFilter = 'all' | BillingType;
export type ReportArchivedEntriesFilter = 'exclude' | 'include' | 'only';
export type ReportActivityFilter = 'all' | 'with_activity' | 'active_50' | 'active_80';
export type ReportEntrySort = 'newest' | 'oldest' | 'longest' | 'shortest' | 'value_desc';

export const REPORT_PERIOD_OPTIONS: Array<{ value: ReportPeriodMode; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'last_7_days', label: 'Last 7 Days' },
  { value: 'week', label: 'This Week' },
  { value: 'last_week', label: 'Last Week' },
  { value: 'month', label: 'This Month' },
  { value: 'last_month', label: 'Last Month' },
  { value: 'year', label: 'This Year' },
  { value: 'all', label: 'All Time' },
  { value: 'custom', label: 'Custom Range' },
];

export interface ReportFilterOptions {
  periodMode?: ReportPeriodMode;
  customStart?: string; // YYYY-MM-DD
  customEnd?: string; // YYYY-MM-DD
  clientId?: string; // 'all' | client.id | '__unassigned__'
  projectId?: string; // 'all' | project.id
  projectStatus?: ReportProjectStatusFilter;
  projectBillingType?: ReportProjectBillingFilter;
  taskId?: string; // 'all' | 'unassigned' | task.id
  taskIds?: string[] | null; // Optional multi-select task IDs ('__unassigned__' for general/unlinked entries); null/undefined = all
  workType?: 'all' | WorkType;
  workTypes?: WorkType[]; // Optional multi-select categories
  billable?: ReportBillableFilter;
  taskStatus?: ReportTaskStatusFilter;
  taskPriority?: ReportTaskPriorityFilter;
  weekdays?: number[]; // 0 (Sun) - 6 (Sat)
  minDurationMinutes?: number | null;
  maxDurationMinutes?: number | null;
  archivedEntries?: ReportArchivedEntriesFilter;
  activityFilter?: ReportActivityFilter;
  sortBy?: ReportEntrySort;
  searchQuery?: string;
  clients?: Client[];
}

export interface DailyChartPoint {
  dateKey: string;
  dayLabel: string;
  fullLabel: string;
  totalHours: number;
  deep_work: number;
  meetings: number;
  planning: number;
  admin: number;
  byProject: Record<string, number>;
  mouseMoves: number;
  mouseDistancePx: number;
  mouseClicks: number;
  keyPresses: number;
  activityScore: number;
}

export interface ProjectAllocationRow {
  projectId: string;
  name: string;
  client: string;
  color: string;
  billingType: BillingType;
  fixedAmount: number;
  seconds: number;
  sharePercent: number;
  billableSeconds: number;
  billableAmount: number;
  hourlyRate: number;
  budgetHours: number;
  lifetimeHours: number;
  budgetUsedPercent: number;
  tasksCompletedThisWeek: number;
  mouseMoves: number;
  mouseDistancePx: number;
  mouseClicks: number;
  keyPresses: number;
  activityScore: number;
}

export interface InputActivitySummary {
  totalMouseMoves: number;
  totalMouseDistancePx: number;
  totalMouseClicks: number;
  totalKeyPresses: number;
  trackedActiveSeconds: number;
  trackedDurationWithActivity: number;
  activityScorePercent: number;
  avgMovesPerMin: number;
  avgClicksPerMin: number;
  avgKeysPerMin: number;
  sessionsWithActivity: number;
}

export interface TaskAllocationRow {
  taskId: string; // '' for unassigned general work
  title: string;
  projectId: string;
  projectName: string;
  clientName: string;
  projectColor: string;
  status: TaskStatus | 'unassigned';
  estimatedMinutes: number;
  seconds: number;
  sharePercent: number;
  billableAmount: number;
  sessionCount: number;
}

export interface WorkCategoryRow {
  workType: WorkType;
  label: string;
  color: string;
  seconds: number;
  sharePercent: number;
}

export interface ReportInsight {
  id: string;
  title: string;
  detail: string;
  tone: 'positive' | 'neutral' | 'attention';
}

export interface WeeklyReportData {
  periodMode: ReportPeriodMode;
  periodDays: number;
  isFiltered: boolean;
  activeFilterSummary: string[];
  weekStart: string;
  weekEnd: string;
  weekLabel: string;
  prevWeekStart: string;
  prevWeekEnd: string;
  totalSeconds: number;
  prevTotalSeconds: number;
  deltaSeconds: number;
  deltaPercent: number | null;
  targetHours: number;
  dailyTargetHours: number;
  targetAttainmentPercent: number;
  deepWorkSeconds: number;
  deepWorkPercent: number;
  prevDeepWorkPercent: number;
  billableSeconds: number;
  nonBillableSeconds: number;
  billablePercent: number;
  billableAmount: number;
  sessionCount: number;
  avgSessionSeconds: number;
  longestSessionSeconds: number;
  peakDayLabel: string;
  peakDayHours: number;
  daysActive: number;
  daysMeetingTarget: number;
  dailySeries: DailyChartPoint[];
  projectAllocations: ProjectAllocationRow[];
  taskAllocations: TaskAllocationRow[];
  workCategories: WorkCategoryRow[];
  activitySummary: InputActivitySummary;
  weekEntries: TimeEntry[];
  completedTasks: Task[];
  matchingTasks: Task[];
  insights: ReportInsight[];
  executiveSummary: string;
}

export function getWeekBounds(referenceDate: Date, weekStart: WorkweekStart) {
  const weekStartsOn = weekStart === 'sunday' ? 0 : 1;
  const start = startOfWeek(referenceDate, { weekStartsOn });
  const end = endOfWeek(referenceDate, { weekStartsOn });
  return {
    start,
    end,
    startKey: format(start, 'yyyy-MM-dd'),
    endKey: format(end, 'yyyy-MM-dd'),
    label: `${format(start, 'MMM d')} – ${format(end, 'MMM d, yyyy')}`,
  };
}

export function getMonthBounds(referenceDate: Date) {
  const start = startOfMonth(referenceDate);
  const end = endOfMonth(referenceDate);
  return {
    start,
    end,
    startKey: format(start, 'yyyy-MM-dd'),
    endKey: format(end, 'yyyy-MM-dd'),
    label: format(start, 'MMMM yyyy'),
  };
}

export function projectMatchesClient(
  project: Project | undefined,
  clientId: string,
  clients: Client[]
): boolean {
  if (!clientId || clientId === 'all') return true;
  if (!project) return false;
  if (clientId === '__unassigned__') {
    if (project.clientId && clients.some((c) => c.id === project.clientId)) {
      return false;
    }
    const matchedByName = clients.some(
      (c) => c.name.toLowerCase() === (project.client || '').toLowerCase()
    );
    return !matchedByName;
  }
  if (project.clientId === clientId) return true;
  const targetClient = clients.find((c) => c.id === clientId);
  if (!targetClient) return false;
  return (project.client || '').toLowerCase() === targetClient.name.toLowerCase();
}

export function buildWeeklyReport(
  referenceDate: Date,
  entries: TimeEntry[],
  tasks: Task[],
  projects: Project[],
  settings: UserSettings | null,
  options?: ReportFilterOptions
): WeeklyReportData {
  const workweekStart: WorkweekStart = settings?.workweekStart ?? 'monday';
  const weeklyTargetHours = settings?.weeklyTargetHours ?? 40;
  const dailyTargetHours = settings?.dailyTargetHours ?? 8;

  const periodMode: ReportPeriodMode = options?.periodMode ?? 'week';
  const clientFilter = options?.clientId ?? 'all';
  const projectFilter = options?.projectId ?? 'all';
  const projectStatusFilter: ReportProjectStatusFilter = options?.projectStatus ?? 'all';
  const projectBillingFilter: ReportProjectBillingFilter = options?.projectBillingType ?? 'all';
  const taskFilter = options?.taskId ?? 'all';
  const taskIdsFilter = Array.isArray(options?.taskIds) ? options.taskIds : null;
  const taskIdsSet = taskIdsFilter ? new Set(taskIdsFilter) : null;
  const workTypeFilter = options?.workType ?? 'all';
  const workTypesFilter = options?.workTypes && options.workTypes.length > 0 ? options.workTypes : null;
  const billableFilter: ReportBillableFilter = options?.billable ?? 'all';
  const taskStatusFilter: ReportTaskStatusFilter = options?.taskStatus ?? 'all';
  const taskPriorityFilter: ReportTaskPriorityFilter = options?.taskPriority ?? 'all';
  const weekdaysFilter =
    options?.weekdays && options.weekdays.length > 0 && options.weekdays.length < 7
      ? options.weekdays
      : null;
  const minDurationMinutes =
    typeof options?.minDurationMinutes === 'number' &&
    Number.isFinite(options.minDurationMinutes) &&
    options.minDurationMinutes > 0
      ? options.minDurationMinutes
      : null;
  const maxDurationMinutes =
    typeof options?.maxDurationMinutes === 'number' &&
    Number.isFinite(options.maxDurationMinutes) &&
    options.maxDurationMinutes > 0
      ? options.maxDurationMinutes
      : null;
  const archivedEntriesFilter: ReportArchivedEntriesFilter = options?.archivedEntries ?? 'exclude';
  const activityFilter: ReportActivityFilter = options?.activityFilter ?? 'all';
  const sortBy: ReportEntrySort = options?.sortBy ?? 'newest';
  const searchQuery = (options?.searchQuery ?? '').trim().toLowerCase();
  const clientsList = options?.clients ?? [];

  const projectMap = new Map<string, Project>();
  for (const p of projects) {
    projectMap.set(p.id, p);
  }
  const taskMap = new Map<string, Task>();
  const subTaskBillableMap = new Map<string, boolean>();
  for (const t of tasks) {
    taskMap.set(t.id, t);
    if (t.subTasks?.length) {
      for (const sub of t.subTasks) {
        subTaskBillableMap.set(`${t.id}:${sub.id}`, (sub.billable ?? t.billable) !== false);
      }
    }
  }

  const isEntryEffectivelyBillable = (e: TimeEntry): boolean => {
    if (e.billable === false) return false;
    if (e.taskId && e.subTaskId) {
      if (subTaskBillableMap.get(`${e.taskId}:${e.subTaskId}`) === false) return false;
    }
    return true;
  };

  // Lifetime hours per project across ALL non-archived entries (for accurate fixed-price effective rate & budget burn)
  const activeEntries = entries.filter((e) => !e.archived);
  const lifetimeSecondsByProject = new Map<string, number>();
  for (const e of activeEntries) {
    lifetimeSecondsByProject.set(
      e.projectId,
      (lifetimeSecondsByProject.get(e.projectId) ?? 0) + e.durationSeconds
    );
  }

  // Non-date attribute filter for entries
  const matchesEntryFilters = (e: TimeEntry): boolean => {
    if (archivedEntriesFilter === 'exclude' && e.archived) return false;
    if (archivedEntriesFilter === 'only' && !e.archived) return false;

    const proj = projectMap.get(e.projectId);
    if (clientFilter !== 'all' && !projectMatchesClient(proj, clientFilter, clientsList)) {
      return false;
    }
    if (projectFilter !== 'all' && e.projectId !== projectFilter) {
      return false;
    }
    if (projectStatusFilter !== 'all') {
      if (!proj) return false;
      if (projectStatusFilter === 'completed' && !proj.completed) return false;
      if (projectStatusFilter === 'archived' && proj.status !== 'archived') return false;
      if (projectStatusFilter === 'active' && (proj.status !== 'active' || proj.completed)) {
        return false;
      }
    }
    if (projectBillingFilter !== 'all') {
      if (!proj || proj.billingType !== projectBillingFilter) return false;
    }
    if (taskIdsSet) {
      const entryTaskKey = e.taskId || '__unassigned__';
      if (!taskIdsSet.has(entryTaskKey)) return false;
    } else if (taskFilter === 'unassigned') {
      if (e.taskId) return false;
    } else if (taskFilter !== 'all') {
      if (e.taskId !== taskFilter) return false;
    }
    if (workTypesFilter) {
      if (!workTypesFilter.includes(e.workType)) return false;
    } else if (workTypeFilter !== 'all' && e.workType !== workTypeFilter) {
      return false;
    }
    const entryBillable = isEntryEffectivelyBillable(e);
    if (billableFilter === 'billable' && !entryBillable) return false;
    if (billableFilter === 'non_billable' && entryBillable) return false;

    if (taskStatusFilter !== 'all') {
      const linkedTask = e.taskId ? taskMap.get(e.taskId) : undefined;
      if (!linkedTask || linkedTask.status !== taskStatusFilter) {
        return false;
      }
    }
    if (taskPriorityFilter !== 'all') {
      const linkedTask = e.taskId ? taskMap.get(e.taskId) : undefined;
      if (!linkedTask || linkedTask.priority !== taskPriorityFilter) {
        return false;
      }
    }

    if (weekdaysFilter) {
      const parsed = parseISO(e.dateKey);
      if (Number.isNaN(parsed.getTime()) || !weekdaysFilter.includes(parsed.getDay())) {
        return false;
      }
    }

    const durationMins = e.durationSeconds / 60;
    if (minDurationMinutes !== null && durationMins < minDurationMinutes) {
      return false;
    }
    if (maxDurationMinutes !== null && durationMins > maxDurationMinutes) {
      return false;
    }

    if (activityFilter !== 'all') {
      const act = e.activity;
      if (!act || e.durationSeconds <= 0) return false;
      const pct = Math.min(100, Math.round((act.activeSeconds / e.durationSeconds) * 100));
      if (activityFilter === 'active_50' && pct < 50) return false;
      if (activityFilter === 'active_80' && pct < 80) return false;
    }

    if (searchQuery) {
      const linkedTask = e.taskId ? taskMap.get(e.taskId) : undefined;
      const hay = [
        e.description,
        proj?.name ?? '',
        proj?.client ?? '',
        linkedTask?.title ?? '',
        WORK_TYPE_META[e.workType].label,
      ]
        .join(' ')
        .toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }

    return true;
  };

  const attributeFilteredEntries = entries.filter(matchesEntryFilters);

  // Resolve date range bounds
  let rangeStartKey: string;
  let rangeEndKey: string;
  let rangeLabel: string;
  let prevStartKey = '';
  let prevEndKey = '';
  let periodDays = 7;
  let rangeStartDate: Date;

  if (periodMode === 'today') {
    const todayStart = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate()
    );
    const yesterdayDate = subDays(todayStart, 1);
    rangeStartKey = format(todayStart, 'yyyy-MM-dd');
    rangeEndKey = rangeStartKey;
    rangeLabel = `Today · ${format(todayStart, 'EEE, MMM d, yyyy')}`;
    prevStartKey = format(yesterdayDate, 'yyyy-MM-dd');
    prevEndKey = prevStartKey;
    rangeStartDate = todayStart;
    periodDays = 1;
  } else if (periodMode === 'yesterday') {
    const yesterdayDate = subDays(
      new Date(referenceDate.getFullYear(), referenceDate.getMonth(), referenceDate.getDate()),
      1
    );
    const dayBefore = subDays(yesterdayDate, 1);
    rangeStartKey = format(yesterdayDate, 'yyyy-MM-dd');
    rangeEndKey = rangeStartKey;
    rangeLabel = `Yesterday · ${format(yesterdayDate, 'EEE, MMM d, yyyy')}`;
    prevStartKey = format(dayBefore, 'yyyy-MM-dd');
    prevEndKey = prevStartKey;
    rangeStartDate = yesterdayDate;
    periodDays = 1;
  } else if (periodMode === 'last_7_days') {
    const endDate = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth(),
      referenceDate.getDate()
    );
    const startDate = subDays(endDate, 6);
    const prevEnd = subDays(startDate, 1);
    const prevStart = subDays(prevEnd, 6);
    rangeStartKey = format(startDate, 'yyyy-MM-dd');
    rangeEndKey = format(endDate, 'yyyy-MM-dd');
    rangeLabel = `Last 7 Days · ${format(startDate, 'MMM d')} – ${format(endDate, 'MMM d, yyyy')}`;
    prevStartKey = format(prevStart, 'yyyy-MM-dd');
    prevEndKey = format(prevEnd, 'yyyy-MM-dd');
    rangeStartDate = startDate;
    periodDays = 7;
  } else if (periodMode === 'last_week') {
    const lastWeekBounds = getWeekBounds(subWeeks(referenceDate, 1), workweekStart);
    const priorWeekBounds = getWeekBounds(subWeeks(referenceDate, 2), workweekStart);
    rangeStartKey = lastWeekBounds.startKey;
    rangeEndKey = lastWeekBounds.endKey;
    rangeLabel = `Last Week · ${lastWeekBounds.label}`;
    prevStartKey = priorWeekBounds.startKey;
    prevEndKey = priorWeekBounds.endKey;
    rangeStartDate = lastWeekBounds.start;
    periodDays = 7;
  } else if (periodMode === 'month') {
    const currentMonth = getMonthBounds(referenceDate);
    const prevMonth = getMonthBounds(subMonths(referenceDate, 1));
    rangeStartKey = currentMonth.startKey;
    rangeEndKey = currentMonth.endKey;
    rangeLabel = currentMonth.label;
    prevStartKey = prevMonth.startKey;
    prevEndKey = prevMonth.endKey;
    rangeStartDate = currentMonth.start;
    periodDays = differenceInCalendarDays(currentMonth.end, currentMonth.start) + 1;
  } else if (periodMode === 'last_month') {
    const lastMonth = getMonthBounds(subMonths(referenceDate, 1));
    const priorMonth = getMonthBounds(subMonths(referenceDate, 2));
    rangeStartKey = lastMonth.startKey;
    rangeEndKey = lastMonth.endKey;
    rangeLabel = lastMonth.label;
    prevStartKey = priorMonth.startKey;
    prevEndKey = priorMonth.endKey;
    rangeStartDate = lastMonth.start;
    periodDays = differenceInCalendarDays(lastMonth.end, lastMonth.start) + 1;
  } else if (periodMode === 'year') {
    const yearStart = startOfYear(referenceDate);
    const yearEnd = endOfYear(referenceDate);
    const prevYearStart = startOfYear(subYears(referenceDate, 1));
    const prevYearEnd = endOfYear(subYears(referenceDate, 1));
    rangeStartKey = format(yearStart, 'yyyy-MM-dd');
    rangeEndKey = format(yearEnd, 'yyyy-MM-dd');
    rangeLabel = `Year ${format(yearStart, 'yyyy')}`;
    prevStartKey = format(prevYearStart, 'yyyy-MM-dd');
    prevEndKey = format(prevYearEnd, 'yyyy-MM-dd');
    rangeStartDate = yearStart;
    periodDays = differenceInCalendarDays(yearEnd, yearStart) + 1;
  } else if (periodMode === 'custom') {
    const fallbackBounds = getWeekBounds(referenceDate, workweekStart);
    const rawStart = options?.customStart || fallbackBounds.startKey;
    const rawEnd = options?.customEnd || fallbackBounds.endKey;
    rangeStartKey = rawStart <= rawEnd ? rawStart : rawEnd;
    rangeEndKey = rawStart <= rawEnd ? rawEnd : rawStart;
    const parsedStart = parseISO(rangeStartKey);
    const parsedEnd = parseISO(rangeEndKey);
    rangeStartDate = Number.isNaN(parsedStart.getTime()) ? fallbackBounds.start : parsedStart;
    const safeEnd = Number.isNaN(parsedEnd.getTime()) ? fallbackBounds.end : parsedEnd;
    periodDays = Math.max(1, differenceInCalendarDays(safeEnd, rangeStartDate) + 1);
    rangeLabel =
      rangeStartKey === rangeEndKey
        ? format(rangeStartDate, 'EEE, MMM d, yyyy')
        : `${format(rangeStartDate, 'MMM d, yyyy')} – ${format(safeEnd, 'MMM d, yyyy')}`;
  } else if (periodMode === 'all') {
    const sortedDates = attributeFilteredEntries.map((e) => e.dateKey).sort();
    const todayKey = format(new Date(), 'yyyy-MM-dd');
    rangeStartKey = sortedDates[0] ?? todayKey;
    rangeEndKey = sortedDates[sortedDates.length - 1] ?? todayKey;
    const parsedStart = parseISO(rangeStartKey);
    const parsedEnd = parseISO(rangeEndKey);
    rangeStartDate = Number.isNaN(parsedStart.getTime()) ? new Date() : parsedStart;
    const safeEnd = Number.isNaN(parsedEnd.getTime()) ? new Date() : parsedEnd;
    periodDays = Math.max(1, differenceInCalendarDays(safeEnd, rangeStartDate) + 1);
    rangeLabel =
      sortedDates.length > 0
        ? `All Time (${format(rangeStartDate, 'MMM d, yyyy')} – ${format(safeEnd, 'MMM d, yyyy')})`
        : 'All Time';
  } else {
    const currentBounds = getWeekBounds(referenceDate, workweekStart);
    const prevBounds = getWeekBounds(subWeeks(referenceDate, 1), workweekStart);
    rangeStartKey = currentBounds.startKey;
    rangeEndKey = currentBounds.endKey;
    rangeLabel = currentBounds.label;
    prevStartKey = prevBounds.startKey;
    prevEndKey = prevBounds.endKey;
    rangeStartDate = currentBounds.start;
    periodDays = 7;
  }

  const getEffectiveProjectRate = (projectId: string): number => {
    const proj = projectMap.get(projectId);
    if (!proj) return settings?.defaultHourlyRate ?? 0;
    if (proj.billingType === 'fixed') {
      const lifetimeSecs = lifetimeSecondsByProject.get(projectId) ?? 0;
      const lifetimeHrs = lifetimeSecs / 3600;
      return lifetimeHrs > 0 ? proj.fixedAmount / lifetimeHrs : 0;
    }
    return proj.hourlyRate ?? 0;
  };

  const entryValue = (e: TimeEntry): number =>
    isEntryEffectivelyBillable(e)
      ? (e.durationSeconds / 3600) * getEffectiveProjectRate(e.projectId)
      : 0;

  const weekEntries = attributeFilteredEntries
    .filter((e) =>
      periodMode === 'all'
        ? true
        : e.dateKey >= rangeStartKey && e.dateKey <= rangeEndKey
    )
    .sort((a, b) => {
      if (sortBy === 'oldest') return a.startTime.localeCompare(b.startTime);
      if (sortBy === 'longest') return b.durationSeconds - a.durationSeconds;
      if (sortBy === 'shortest') return a.durationSeconds - b.durationSeconds;
      if (sortBy === 'value_desc') return entryValue(b) - entryValue(a);
      return b.startTime.localeCompare(a.startTime);
    });

  const prevWeekEntries =
    prevStartKey && prevEndKey
      ? attributeFilteredEntries.filter(
          (e) => e.dateKey >= prevStartKey && e.dateKey <= prevEndKey
        )
      : [];

  const totalSeconds = weekEntries.reduce((sum, e) => sum + e.durationSeconds, 0);
  const prevTotalSeconds = prevWeekEntries.reduce((sum, e) => sum + e.durationSeconds, 0);
  const deltaSeconds = totalSeconds - prevTotalSeconds;
  const deltaPercent =
    prevStartKey && prevTotalSeconds > 0
      ? Math.round((deltaSeconds / prevTotalSeconds) * 100)
      : null;

  const deepWorkSeconds = weekEntries
    .filter((e) => e.workType === 'deep_work')
    .reduce((sum, e) => sum + e.durationSeconds, 0);
  const prevDeepWorkSeconds = prevWeekEntries
    .filter((e) => e.workType === 'deep_work')
    .reduce((sum, e) => sum + e.durationSeconds, 0);

  const deepWorkPercent =
    totalSeconds > 0 ? Math.round((deepWorkSeconds / totalSeconds) * 100) : 0;
  const prevDeepWorkPercent =
    prevTotalSeconds > 0 ? Math.round((prevDeepWorkSeconds / prevTotalSeconds) * 100) : 0;

  let billableSeconds = 0;
  let billableAmount = 0;

  for (const e of weekEntries) {
    if (isEntryEffectivelyBillable(e)) {
      billableSeconds += e.durationSeconds;
      const rate = getEffectiveProjectRate(e.projectId);
      billableAmount += (e.durationSeconds / 3600) * rate;
    }
  }

  const nonBillableSeconds = Math.max(0, totalSeconds - billableSeconds);
  const billablePercent =
    totalSeconds > 0 ? Math.round((billableSeconds / totalSeconds) * 100) : 0;

  const targetHours =
    periodMode === 'today' || periodMode === 'yesterday'
      ? dailyTargetHours
      : periodMode === 'week' || periodMode === 'last_week' || periodMode === 'last_7_days'
        ? weeklyTargetHours
        : periodMode === 'month' || periodMode === 'last_month'
          ? Math.round((weeklyTargetHours / 7) * periodDays)
          : Math.max(1, Math.round((weeklyTargetHours / 7) * Math.min(periodDays, 365)));

  const targetSeconds = targetHours * 3600;
  const targetAttainmentPercent =
    targetSeconds > 0 ? Math.round((totalSeconds / targetSeconds) * 100) : 0;

  // Matching tasks (filtered by client, project, task, taskStatus, taskPriority, projectStatus, search; excluding archived)
  const matchingTasks = tasks.filter((t) => {
    if (t.archived) return false;
    const proj = projectMap.get(t.projectId);
    if (clientFilter !== 'all' && !projectMatchesClient(proj, clientFilter, clientsList)) {
      return false;
    }
    if (projectFilter !== 'all' && t.projectId !== projectFilter) {
      return false;
    }
    if (projectStatusFilter !== 'all') {
      if (!proj) return false;
      if (projectStatusFilter === 'completed' && !proj.completed) return false;
      if (projectStatusFilter === 'archived' && proj.status !== 'archived') return false;
      if (projectStatusFilter === 'active' && (proj.status !== 'active' || proj.completed)) {
        return false;
      }
    }
    if (projectBillingFilter !== 'all' && (!proj || proj.billingType !== projectBillingFilter)) {
      return false;
    }
    if (taskIdsSet) {
      if (!taskIdsSet.has(t.id)) return false;
    } else if (taskFilter === 'unassigned') {
      return false;
    } else if (taskFilter !== 'all' && t.id !== taskFilter) {
      return false;
    }
    if (taskStatusFilter !== 'all' && t.status !== taskStatusFilter) {
      return false;
    }
    if (taskPriorityFilter !== 'all' && t.priority !== taskPriorityFilter) {
      return false;
    }
    if (searchQuery) {
      const hay = `${t.title} ${t.notes} ${proj?.name ?? ''} ${proj?.client ?? ''}`.toLowerCase();
      if (!hay.includes(searchQuery)) return false;
    }
    return true;
  });

  // Completed tasks in selected period
  const completedTasks = matchingTasks.filter((t) => {
    if (t.status !== 'done' || !t.completedAt) return false;
    if (periodMode === 'all') return true;
    const completedDay = t.completedAt.slice(0, 10);
    return completedDay >= rangeStartKey && completedDay <= rangeEndKey;
  });

  // Build Daily Series
  const dailySeries: DailyChartPoint[] = [];

  const buildDayPoint = (dateKey: string, dayDate: Date, shortFmt: string) => {
    const dayEntries = weekEntries.filter((e) => e.dateKey === dateKey);
    const byType: Record<WorkType, number> = {
      deep_work: 0,
      meetings: 0,
      planning: 0,
      admin: 0,
    };
    const byProject: Record<string, number> = {};
    let mouseMoves = 0;
    let mouseDistancePx = 0;
    let mouseClicks = 0;
    let keyPresses = 0;
    let activeSecs = 0;
    let activityDurationSecs = 0;

    for (const e of dayEntries) {
      const hrs = e.durationSeconds / 3600;
      byType[e.workType] += hrs;
      byProject[e.projectId] = Number(((byProject[e.projectId] ?? 0) + hrs).toFixed(2));
      if (e.activity) {
        mouseMoves += e.activity.mouseMoves;
        mouseDistancePx += e.activity.mouseDistancePx;
        mouseClicks += e.activity.mouseClicks;
        keyPresses += e.activity.keyPresses;
        activeSecs += Math.min(e.durationSeconds, e.activity.activeSeconds);
        activityDurationSecs += e.durationSeconds;
      }
    }

    const totalHours = Number(
      (dayEntries.reduce((s, e) => s + e.durationSeconds, 0) / 3600).toFixed(2)
    );
    const activityScore =
      activityDurationSecs > 0
        ? Math.min(100, Math.round((activeSecs / activityDurationSecs) * 100))
        : 0;

    return {
      dateKey,
      dayLabel: format(dayDate, shortFmt),
      fullLabel: format(dayDate, 'EEE, MMM d, yyyy'),
      totalHours,
      deep_work: Number(byType.deep_work.toFixed(2)),
      meetings: Number(byType.meetings.toFixed(2)),
      planning: Number(byType.planning.toFixed(2)),
      admin: Number(byType.admin.toFixed(2)),
      byProject,
      mouseMoves,
      mouseDistancePx,
      mouseClicks,
      keyPresses,
      activityScore,
    };
  };

  const buildBucketPoint = (
    bucketKey: string,
    dayLabel: string,
    fullLabel: string,
    bucketEntries: TimeEntry[]
  ): DailyChartPoint => {
    const byType: Record<WorkType, number> = {
      deep_work: 0,
      meetings: 0,
      planning: 0,
      admin: 0,
    };
    const byProject: Record<string, number> = {};
    let mouseMoves = 0;
    let mouseDistancePx = 0;
    let mouseClicks = 0;
    let keyPresses = 0;
    let activeSecs = 0;
    let activityDurationSecs = 0;

    for (const e of bucketEntries) {
      const hrs = e.durationSeconds / 3600;
      byType[e.workType] += hrs;
      byProject[e.projectId] = Number(((byProject[e.projectId] ?? 0) + hrs).toFixed(2));
      if (e.activity) {
        mouseMoves += e.activity.mouseMoves;
        mouseDistancePx += e.activity.mouseDistancePx;
        mouseClicks += e.activity.mouseClicks;
        keyPresses += e.activity.keyPresses;
        activeSecs += Math.min(e.durationSeconds, e.activity.activeSeconds);
        activityDurationSecs += e.durationSeconds;
      }
    }

    const totalHours = Number(
      (bucketEntries.reduce((s, e) => s + e.durationSeconds, 0) / 3600).toFixed(2)
    );
    const activityScore =
      activityDurationSecs > 0
        ? Math.min(100, Math.round((activeSecs / activityDurationSecs) * 100))
        : 0;

    return {
      dateKey: bucketKey,
      dayLabel,
      fullLabel,
      totalHours,
      deep_work: Number(byType.deep_work.toFixed(2)),
      meetings: Number(byType.meetings.toFixed(2)),
      planning: Number(byType.planning.toFixed(2)),
      admin: Number(byType.admin.toFixed(2)),
      byProject,
      mouseMoves,
      mouseDistancePx,
      mouseClicks,
      keyPresses,
      activityScore,
    };
  };

  if (periodMode === 'year') {
    const yearNum = rangeStartDate.getFullYear();
    for (let m = 0; m < 12; m++) {
      const monthDate = new Date(yearNum, m, 1);
      const monthPrefix = format(monthDate, 'yyyy-MM');
      const monthEntries = weekEntries.filter((e) => e.dateKey.startsWith(monthPrefix));
      dailySeries.push(
        buildBucketPoint(
          `${monthPrefix}-01`,
          format(monthDate, 'MMM'),
          format(monthDate, 'MMMM yyyy'),
          monthEntries
        )
      );
    }
  } else if (periodMode !== 'all' && periodDays <= 35) {
    const labelFmt = periodDays === 1 ? 'MMM d' : periodDays <= 7 ? 'EEE' : 'MMM d';
    for (let i = 0; i < periodDays; i++) {
      const dayDate = addDays(rangeStartDate, i);
      const dateKey = format(dayDate, 'yyyy-MM-dd');
      dailySeries.push(buildDayPoint(dateKey, dayDate, labelFmt));
    }
  } else if (periodDays > 62) {
    // Group multi-month custom ranges or multi-month All Time cleanly by month
    const monthKeys = Array.from(new Set(weekEntries.map((e) => e.dateKey.slice(0, 7)))).sort();
    for (const monthPrefix of monthKeys) {
      const parsedMonth = parseISO(`${monthPrefix}-01`);
      if (!Number.isNaN(parsedMonth.getTime())) {
        const monthEntries = weekEntries.filter((e) => e.dateKey.startsWith(monthPrefix));
        dailySeries.push(
          buildBucketPoint(
            `${monthPrefix}-01`,
            format(parsedMonth, 'MMM yy'),
            format(parsedMonth, 'MMMM yyyy'),
            monthEntries
          )
        );
      }
    }
  } else {
    // Plot unique active dates chronologically for 36–62 day spans
    const uniqueDates = Array.from(new Set(weekEntries.map((e) => e.dateKey))).sort();
    for (const dateKey of uniqueDates) {
      const parsed = parseISO(dateKey);
      if (!Number.isNaN(parsed.getTime())) {
        dailySeries.push(buildDayPoint(dateKey, parsed, 'MMM d'));
      }
    }
  }

  // Peak day & consistency
  let peakDayLabel = '—';
  let peakDayHours = 0;
  let daysActive = 0;
  let daysMeetingTarget = 0;

  for (const day of dailySeries) {
    if (day.totalHours > 0) daysActive += 1;
    if (day.totalHours >= dailyTargetHours) daysMeetingTarget += 1;
    if (day.totalHours > peakDayHours) {
      peakDayHours = day.totalHours;
      peakDayLabel = day.fullLabel;
    }
  }

  const sessionCount = weekEntries.length;
  const avgSessionSeconds = sessionCount > 0 ? Math.round(totalSeconds / sessionCount) : 0;
  const longestSessionSeconds = weekEntries.reduce(
    (max, e) => Math.max(max, e.durationSeconds),
    0
  );

  // Project Allocations + Input Activity Summary
  const projectWeekMap = new Map<
    string,
    {
      seconds: number;
      billableSeconds: number;
      billableAmount: number;
      mouseMoves: number;
      mouseDistancePx: number;
      mouseClicks: number;
      keyPresses: number;
      activeSeconds: number;
      activityDurationSeconds: number;
    }
  >();

  let totalMouseMoves = 0;
  let totalMouseDistancePx = 0;
  let totalMouseClicks = 0;
  let totalKeyPresses = 0;
  let trackedActiveSeconds = 0;
  let trackedDurationWithActivity = 0;
  let sessionsWithActivity = 0;

  for (const e of weekEntries) {
    const existing = projectWeekMap.get(e.projectId) ?? {
      seconds: 0,
      billableSeconds: 0,
      billableAmount: 0,
      mouseMoves: 0,
      mouseDistancePx: 0,
      mouseClicks: 0,
      keyPresses: 0,
      activeSeconds: 0,
      activityDurationSeconds: 0,
    };
    existing.seconds += e.durationSeconds;
    if (isEntryEffectivelyBillable(e)) {
      existing.billableSeconds += e.durationSeconds;
      const rate = getEffectiveProjectRate(e.projectId);
      existing.billableAmount += (e.durationSeconds / 3600) * rate;
    }
    if (e.activity) {
      const clampedActive = Math.min(e.durationSeconds, e.activity.activeSeconds);
      existing.mouseMoves += e.activity.mouseMoves;
      existing.mouseDistancePx += e.activity.mouseDistancePx;
      existing.mouseClicks += e.activity.mouseClicks;
      existing.keyPresses += e.activity.keyPresses;
      existing.activeSeconds += clampedActive;
      existing.activityDurationSeconds += e.durationSeconds;

      totalMouseMoves += e.activity.mouseMoves;
      totalMouseDistancePx += e.activity.mouseDistancePx;
      totalMouseClicks += e.activity.mouseClicks;
      totalKeyPresses += e.activity.keyPresses;
      trackedActiveSeconds += clampedActive;
      trackedDurationWithActivity += e.durationSeconds;
      sessionsWithActivity += 1;
    }
    projectWeekMap.set(e.projectId, existing);
  }

  const activityMinutes = trackedDurationWithActivity / 60;
  const activitySummary: InputActivitySummary = {
    totalMouseMoves,
    totalMouseDistancePx,
    totalMouseClicks,
    totalKeyPresses,
    trackedActiveSeconds,
    trackedDurationWithActivity,
    activityScorePercent:
      trackedDurationWithActivity > 0
        ? Math.min(100, Math.round((trackedActiveSeconds / trackedDurationWithActivity) * 100))
        : 0,
    avgMovesPerMin:
      activityMinutes > 0 ? Math.round((totalMouseMoves / activityMinutes) * 10) / 10 : 0,
    avgClicksPerMin:
      activityMinutes > 0 ? Math.round((totalMouseClicks / activityMinutes) * 10) / 10 : 0,
    avgKeysPerMin:
      activityMinutes > 0 ? Math.round((totalKeyPresses / activityMinutes) * 10) / 10 : 0,
    sessionsWithActivity,
  };

  const projectAllocations: ProjectAllocationRow[] = Array.from(projectWeekMap.entries())
    .map(([projectId, agg]) => {
      const proj = projectMap.get(projectId);
      const lifetimeHours = Number(
        ((lifetimeSecondsByProject.get(projectId) ?? 0) / 3600).toFixed(1)
      );
      const budgetHours = proj?.budgetHours ?? 0;
      const budgetUsedPercent =
        budgetHours > 0 ? Math.round((lifetimeHours / budgetHours) * 100) : 0;
      const tasksCompletedThisWeek = completedTasks.filter(
        (t) => t.projectId === projectId
      ).length;
      const effectiveRate = Math.round(getEffectiveProjectRate(projectId) * 100) / 100;
      const activityScore =
        agg.activityDurationSeconds > 0
          ? Math.min(100, Math.round((agg.activeSeconds / agg.activityDurationSeconds) * 100))
          : 0;

      return {
        projectId,
        name: proj?.name ?? 'Deleted Project',
        client: proj?.client || 'Personal',
        color: proj?.color ?? '#64748B',
        billingType: proj?.billingType ?? 'hourly',
        fixedAmount: proj?.fixedAmount ?? 0,
        seconds: agg.seconds,
        sharePercent: totalSeconds > 0 ? Math.round((agg.seconds / totalSeconds) * 100) : 0,
        billableSeconds: agg.billableSeconds,
        billableAmount: Math.round(agg.billableAmount * 100) / 100,
        hourlyRate: effectiveRate,
        budgetHours,
        lifetimeHours,
        budgetUsedPercent,
        tasksCompletedThisWeek,
        mouseMoves: agg.mouseMoves,
        mouseDistancePx: agg.mouseDistancePx,
        mouseClicks: agg.mouseClicks,
        keyPresses: agg.keyPresses,
        activityScore,
      };
    })
    .sort((a, b) => b.seconds - a.seconds);

  // Task / To-do Allocations
  const taskAggMap = new Map<
    string,
    { projectId: string; seconds: number; billableAmount: number; sessionCount: number }
  >();
  for (const e of weekEntries) {
    const key = e.taskId ? e.taskId : `__unassigned__:${e.projectId}`;
    const existing = taskAggMap.get(key) ?? {
      projectId: e.projectId,
      seconds: 0,
      billableAmount: 0,
      sessionCount: 0,
    };
    existing.seconds += e.durationSeconds;
    existing.sessionCount += 1;
    if (isEntryEffectivelyBillable(e)) {
      const rate = getEffectiveProjectRate(e.projectId);
      existing.billableAmount += (e.durationSeconds / 3600) * rate;
    }
    taskAggMap.set(key, existing);
  }

  const taskAllocations: TaskAllocationRow[] = Array.from(taskAggMap.entries())
    .map(([key, agg]) => {
      const isUnassigned = key.startsWith('__unassigned__:');
      const taskObj = isUnassigned ? undefined : taskMap.get(key);
      const proj = projectMap.get(taskObj?.projectId ?? agg.projectId);

      const status: TaskStatus | 'unassigned' = isUnassigned
        ? 'unassigned'
        : (taskObj?.status ?? 'todo');

      return {
        taskId: isUnassigned ? '' : key,
        title: isUnassigned ? 'General / Unassigned Work' : taskObj?.title ?? 'Deleted Task',
        projectId: agg.projectId,
        projectName: proj?.name ?? 'Deleted Project',
        clientName: proj?.client || 'Personal',
        projectColor: proj?.color ?? '#64748B',
        status,
        estimatedMinutes: taskObj?.estimatedMinutes ?? 0,
        seconds: agg.seconds,
        sharePercent: totalSeconds > 0 ? Math.round((agg.seconds / totalSeconds) * 100) : 0,
        billableAmount: Math.round(agg.billableAmount * 100) / 100,
        sessionCount: agg.sessionCount,
      };
    })
    .sort((a, b) => b.seconds - a.seconds);

  // Work Categories
  const categoryTypes: WorkType[] = ['deep_work', 'meetings', 'planning', 'admin'];
  const workCategories: WorkCategoryRow[] = categoryTypes.map((type) => {
    const secs = weekEntries
      .filter((e) => e.workType === type)
      .reduce((s, e) => s + e.durationSeconds, 0);
    return {
      workType: type,
      label: WORK_TYPE_META[type].label,
      color: WORK_TYPE_META[type].color,
      seconds: secs,
      sharePercent: totalSeconds > 0 ? Math.round((secs / totalSeconds) * 100) : 0,
    };
  });

  // Active filter summary labels
  const activeFilterSummary: string[] = [];
  if (clientFilter !== 'all') {
    const cName =
      clientFilter === '__unassigned__'
        ? 'Other'
        : clientsList.find((c) => c.id === clientFilter)?.name ?? 'Selected Client';
    activeFilterSummary.push(`Client: ${cName}`);
  }
  if (projectFilter !== 'all') {
    const pName = projectMap.get(projectFilter)?.name ?? 'Selected Project';
    activeFilterSummary.push(`Project: ${pName}`);
  }
  if (projectStatusFilter !== 'all') {
    const statusLabel =
      projectStatusFilter === 'active'
        ? 'Running'
        : projectStatusFilter === 'completed'
          ? 'Completed'
          : 'Archived';
    activeFilterSummary.push(`Project Status: ${statusLabel}`);
  }
  if (projectBillingFilter !== 'all') {
    activeFilterSummary.push(
      `Billing Model: ${projectBillingFilter === 'fixed' ? 'Fixed Price' : 'Hourly'}`
    );
  }
  if (taskIdsFilter) {
    if (taskIdsFilter.length === 0) {
      activeFilterSummary.push('To-dos: None selected');
    } else if (taskIdsFilter.length === 1) {
      const onlyId = taskIdsFilter[0];
      const label =
        onlyId === '__unassigned__'
          ? 'General / Unassigned'
          : taskMap.get(onlyId)?.title ?? 'Selected To-do';
      activeFilterSummary.push(`To-do: ${label}`);
    } else {
      activeFilterSummary.push(`To-dos: ${taskIdsFilter.length} selected`);
    }
  } else if (taskFilter === 'unassigned') {
    activeFilterSummary.push('To-do: General / Unassigned');
  } else if (taskFilter !== 'all') {
    const tTitle = taskMap.get(taskFilter)?.title ?? 'Selected To-do';
    activeFilterSummary.push(`To-do: ${tTitle}`);
  }
  if (workTypesFilter && workTypesFilter.length < 4) {
    activeFilterSummary.push(
      `Categories: ${workTypesFilter.map((wt) => WORK_TYPE_META[wt].shortLabel).join(', ')}`
    );
  } else if (workTypeFilter !== 'all') {
    activeFilterSummary.push(`Category: ${WORK_TYPE_META[workTypeFilter].label}`);
  }
  if (billableFilter === 'billable') {
    activeFilterSummary.push('Billable Only');
  } else if (billableFilter === 'non_billable') {
    activeFilterSummary.push('Non-Billable Only');
  }
  if (taskStatusFilter !== 'all') {
    const statusMap: Record<TaskStatus, string> = {
      todo: 'To Do',
      in_progress: 'In Progress',
      review: 'In Review',
      done: 'Done',
    };
    activeFilterSummary.push(`To-do Status: ${statusMap[taskStatusFilter]}`);
  }
  if (taskPriorityFilter !== 'all') {
    const prioMap: Record<TaskPriority, string> = {
      high: 'High',
      medium: 'Medium',
      low: 'Low',
    };
    activeFilterSummary.push(`Priority: ${prioMap[taskPriorityFilter]}`);
  }
  if (weekdaysFilter) {
    const dayNames = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
    activeFilterSummary.push(
      `Days: ${weekdaysFilter.map((d) => dayNames[d]).join(', ')}`
    );
  }
  if (minDurationMinutes !== null || maxDurationMinutes !== null) {
    const minStr = minDurationMinutes !== null ? `${minDurationMinutes}m` : '0m';
    const maxStr = maxDurationMinutes !== null ? `${maxDurationMinutes}m` : '∞';
    activeFilterSummary.push(`Duration: ${minStr}–${maxStr}`);
  }
  if (archivedEntriesFilter === 'include') {
    activeFilterSummary.push('Including Archived Logs');
  } else if (archivedEntriesFilter === 'only') {
    activeFilterSummary.push('Archived Logs Only');
  }
  if (activityFilter === 'with_activity') {
    activeFilterSummary.push('With Input Activity');
  } else if (activityFilter === 'active_50') {
    activeFilterSummary.push('Active ≥ 50%');
  } else if (activityFilter === 'active_80') {
    activeFilterSummary.push('Active ≥ 80%');
  }
  if (searchQuery) {
    activeFilterSummary.push(`Search: "${options?.searchQuery?.trim()}"`);
  }

  const isFiltered = activeFilterSummary.length > 0;

  // Deterministic, data-backed automated insights
  const insights: ReportInsight[] = [];

  if (totalSeconds === 0) {
    insights.push({
      id: 'empty',
      title: isFiltered
        ? 'No working hours match your active filters'
        : 'No working hours logged for this period',
      detail: isFiltered
        ? 'Try clearing or widening one of your client, project, to-do, or date filters to include matching sessions.'
        : 'Start a live focus session or log manual hours to generate automatic pacing, focus ratio, and project allocation insights.',
      tone: 'neutral',
    });
  } else {
    // 1. Pacing / Scope Summary
    if (isFiltered || periodMode !== 'week') {
      insights.push({
        id: 'scope-summary',
        title: `${formatDecimalHours(totalSeconds)} logged across ${sessionCount} ${sessionCount === 1 ? 'session' : 'sessions'}`,
        detail: `Active across ${daysActive} ${daysActive === 1 ? 'day' : 'days'} with ${formatHoursMinutes(avgSessionSeconds)} average session length${peakDayHours > 0 ? ` and peak output on ${peakDayLabel} (${peakDayHours.toFixed(1)}h)` : ''}.`,
        tone: 'positive',
      });
    } else if (targetAttainmentPercent >= 95 && targetAttainmentPercent <= 115) {
      insights.push({
        id: 'pacing-strong',
        title: `On target at ${targetAttainmentPercent}% of weekly goal`,
        detail: `Logged ${formatDecimalHours(totalSeconds)} against your ${targetHours}h target across ${daysActive} active ${daysActive === 1 ? 'day' : 'days'}.`,
        tone: 'positive',
      });
    } else if (targetAttainmentPercent > 115) {
      insights.push({
        id: 'pacing-overtime',
        title: `Overtime alert: ${targetAttainmentPercent}% of weekly target`,
        detail: `You logged ${formatDecimalHours(totalSeconds)} (+${formatDecimalHours(totalSeconds - targetSeconds)} over your ${targetHours}h cap). Consider protecting recovery time next week.`,
        tone: 'attention',
      });
    } else {
      const remaining = Math.max(0, targetSeconds - totalSeconds);
      insights.push({
        id: 'pacing-remaining',
        title: `${formatDecimalHours(remaining)} remaining to hit your ${targetHours}h goal`,
        detail: `Current progress stands at ${targetAttainmentPercent}% across ${daysActive} active ${daysActive === 1 ? 'day' : 'days'}${deltaPercent !== null ? ` (${deltaPercent >= 0 ? '+' : ''}${deltaPercent}% vs. prior week)` : ''}.`,
        tone: 'neutral',
      });
    }

    // 2. Deep Work Quality
    if (deepWorkPercent >= 65) {
      insights.push({
        id: 'deep-work-high',
        title: `High deep-work concentration (${deepWorkPercent}%)`,
        detail: `${formatHoursMinutes(deepWorkSeconds)} spent in uninterrupted focus with an average session of ${formatHoursMinutes(avgSessionSeconds)} and longest block of ${formatHoursMinutes(longestSessionSeconds)}.`,
        tone: 'positive',
      });
    } else if (deepWorkPercent < 45) {
      const meetingsRow = workCategories.find((c) => c.workType === 'meetings');
      insights.push({
        id: 'deep-work-low',
        title: `Deep work dipped to ${deepWorkPercent}% of logged time`,
        detail: `Meetings and overhead accounted for ${100 - deepWorkPercent}% (${meetingsRow ? `${meetingsRow.sharePercent}% meetings` : 'mixed categories'}). Blocking 90-minute morning focus intervals can restore depth.`,
        tone: 'attention',
      });
    } else {
      insights.push({
        id: 'deep-work-balanced',
        title: `Balanced focus ratio (${deepWorkPercent}% deep work)`,
        detail: `Average session duration was ${formatHoursMinutes(avgSessionSeconds)}, peaking on ${peakDayLabel} with ${peakDayHours.toFixed(1)}h logged.`,
        tone: 'neutral',
      });
    }

    // 3. Top Project Concentration & Budget Watch
    const topProject = projectAllocations[0];
    if (topProject) {
      const overBudget = projectAllocations.find(
        (p) => p.budgetHours > 0 && p.budgetUsedPercent >= 85
      );
      if (overBudget) {
        insights.push({
          id: 'budget-watch',
          title: `${overBudget.name} reached ${overBudget.budgetUsedPercent}% of budget`,
          detail: `${overBudget.lifetimeHours}h logged out of ${overBudget.budgetHours}h planned. Review remaining scope before scheduling additional hours.`,
          tone: 'attention',
        });
      } else {
        insights.push({
          id: 'project-lead',
          title: `Primary effort invested in ${topProject.name} (${topProject.sharePercent}%)`,
          detail: `${formatHoursMinutes(topProject.seconds)} logged across ${projectAllocations.length} ${projectAllocations.length === 1 ? 'project' : 'projects'}${completedTasks.length > 0 ? `, with ${completedTasks.length} ${completedTasks.length === 1 ? 'task' : 'tasks'} completed` : ''}.`,
          tone: 'positive',
        });
      }
    }
  }

  const scopeClause = isFiltered ? ` (${activeFilterSummary.join(' · ')})` : '';
  const executiveSummary =
    totalSeconds === 0
      ? `No hours logged for ${rangeLabel}${scopeClause}.`
      : periodMode === 'week' && !isFiltered
        ? `During ${rangeLabel}, you logged ${formatDecimalHours(totalSeconds)} (${targetAttainmentPercent}% of your ${targetHours}h weekly target) across ${sessionCount} sessions and ${projectAllocations.length} ${projectAllocations.length === 1 ? 'project' : 'projects'}. Deep work represented ${deepWorkPercent}% of total hours, ${completedTasks.length} ${completedTasks.length === 1 ? 'task was' : 'tasks were'} completed, and billable output reached $${Math.round(billableAmount).toLocaleString()}.`
        : `For ${rangeLabel}${scopeClause}, total tracked time reached ${formatDecimalHours(totalSeconds)} across ${sessionCount} ${sessionCount === 1 ? 'session' : 'sessions'} and ${projectAllocations.length} ${projectAllocations.length === 1 ? 'project' : 'projects'}. Deep work accounted for ${deepWorkPercent}% of logged hours, ${completedTasks.length} ${completedTasks.length === 1 ? 'to-do was' : 'to-dos were'} completed, and billable value totaled $${Math.round(billableAmount).toLocaleString()}.`;

  return {
    periodMode,
    periodDays,
    isFiltered,
    activeFilterSummary,
    weekStart: rangeStartKey,
    weekEnd: rangeEndKey,
    weekLabel: rangeLabel,
    prevWeekStart: prevStartKey,
    prevWeekEnd: prevEndKey,
    totalSeconds,
    prevTotalSeconds,
    deltaSeconds,
    deltaPercent,
    targetHours,
    dailyTargetHours,
    targetAttainmentPercent,
    deepWorkSeconds,
    deepWorkPercent,
    prevDeepWorkPercent,
    billableSeconds,
    nonBillableSeconds,
    billablePercent,
    billableAmount,
    sessionCount,
    avgSessionSeconds,
    longestSessionSeconds,
    peakDayLabel,
    peakDayHours,
    daysActive,
    daysMeetingTarget,
    dailySeries,
    projectAllocations,
    taskAllocations,
    workCategories,
    activitySummary,
    weekEntries,
    completedTasks,
    matchingTasks,
    insights,
    executiveSummary,
  };
}

export function buildWeeklyCsv(
  report: WeeklyReportData,
  projects: Project[],
  tasks: Task[]
): string {
  const projectMap = new Map(projects.map((p) => [p.id, p]));
  const taskMap = new Map(tasks.map((t) => [t.id, t]));

  const escapeCsv = (val: string) => `"${val.replace(/"/g, '""')}"`;

  const headers = [
    'Date',
    'Client',
    'Project',
    'Task / To-do',
    'Category',
    'Description',
    'Billable',
    'Duration (Hours)',
    'Rate (USD)',
    'Billable Value (USD)',
    'Mouse Moves',
    'Mouse Clicks',
    'Keyboard Presses',
    'Activity (%)',
  ];

  const allocationRateMap = new Map(
    report.projectAllocations.map((a) => [a.projectId, a.hourlyRate])
  );

  const rows = report.weekEntries.map((entry) => {
    const project = projectMap.get(entry.projectId);
    const task = entry.taskId ? taskMap.get(entry.taskId) : undefined;
    const subTask =
      entry.subTaskId && task?.subTasks
        ? task.subTasks.find((s) => s.id === entry.subTaskId)
        : undefined;
    const effectiveBillable =
      entry.billable !== false &&
      !(subTask && (subTask.billable ?? task?.billable) === false);
    const hours = entry.durationSeconds / 3600;
    const rate = allocationRateMap.get(entry.projectId) ?? project?.hourlyRate ?? 0;
    const value = effectiveBillable ? hours * rate : 0;
    const act = entry.activity;
    const actPct =
      act && entry.durationSeconds > 0
        ? Math.min(100, Math.round((act.activeSeconds / entry.durationSeconds) * 100))
        : '';

    return [
      entry.dateKey,
      project?.client ?? '',
      project?.name ?? 'Deleted Project',
      task?.title ?? '',
      WORK_TYPE_META[entry.workType].label,
      entry.description,
      effectiveBillable ? 'Yes' : 'No',
      hours.toFixed(2),
      rate.toFixed(2),
      value.toFixed(2),
      act ? String(act.mouseMoves) : '',
      act ? String(act.mouseClicks) : '',
      act ? String(act.keyPresses) : '',
      actPct !== '' ? `${actPct}%` : '',
    ]
      .map((cell) => escapeCsv(String(cell)))
      .join(',');
  });

  return [headers.join(','), ...rows].join('\n');
}
