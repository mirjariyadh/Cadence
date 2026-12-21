import { useEffect, useMemo, useState } from 'react';
import { addMonths, addWeeks, subMonths, subWeeks } from 'date-fns';
import {
  ArrowUpDown,
  BookmarkCheck,
  Calendar,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Clock,
  Copy,
  DollarSign,
  Download,
  Flag,
  Layers,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
  X,
} from 'lucide-react';
import {
  Bar,
  BarChart,
  CartesianGrid,
  ReferenceLine,
  ResponsiveContainer,
  Tooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { useTheme } from '../context/ThemeContext';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  buildWeeklyCsv,
  buildWeeklyReport,
  getMonthBounds,
  getWeekBounds,
  projectMatchesClient,
  type ReportBillableFilter,
  type ReportEntrySort,
  type ReportPeriodMode,
  type ReportProjectBillingFilter,
  type ReportTaskStatusFilter,
  type TaskAllocationRow,
} from '../lib/analytics';
import {
  formatCurrency,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatShortDate,
  toDateKey,
} from '../lib/formatters';
import {
  WORK_TYPE_META,
  type TaskPriority,
  type TaskStatus,
  type WorkType,
} from '../types/models';
import {
  BeforeAfterChangeSheetView,
  type ChangeSheetPreselectRequest,
} from './BeforeAfterChangeSheetView';
import { PaginationBar } from './PaginationBar';
import { PriorityFilterBar } from './PriorityFlag';

const REPORT_ENTRIES_PAGE_SIZE = 20;
const REPORT_COMPLETED_PAGE_SIZE = 15;
const REPORT_SNAPSHOTS_PAGE_SIZE = 10;

const TASK_STATUS_LABEL: Record<TaskStatus | 'unassigned', string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  review: 'In Review',
  done: 'Done',
  unassigned: 'General',
};

const FOCUS_STATUS_GROUPS: ReadonlyArray<{
  status: Exclude<TaskStatus, 'done'>;
  label: string;
  dotClass: string;
}> = [
  { status: 'in_progress', label: 'In Progress', dotClass: 'bg-sky-500 dark:bg-cadence-cyan' },
  { status: 'review', label: 'In Review', dotClass: 'bg-amber-500 dark:bg-cadence-warning' },
  { status: 'todo', label: 'To Do', dotClass: 'bg-slate-400 dark:bg-cadence-muted' },
];

type ReportDatePreset = 'all' | 'today' | 'yesterday' | 'week' | 'month' | 'single' | 'range';
type TaskLoggedHoursFilter = 'all' | 'yes' | 'no';
type TaskCustomizationTab = 'date' | 'logged' | 'billing' | 'status' | 'priority' | 'sorting';

const REPORT_DATE_PRESETS: ReadonlyArray<{ value: ReportDatePreset; label: string }> = [
  { value: 'all', label: 'All Dates' },
  { value: 'today', label: 'Today' },
  { value: 'yesterday', label: 'Yesterday' },
  { value: 'week', label: 'This Week' },
  { value: 'month', label: 'This Month' },
  { value: 'single', label: 'Select Date' },
  { value: 'range', label: 'Date Range' },
];

function shiftDateKey(dateKey: string, deltaDays: number): string {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateKey);
  if (!match) {
    const d = new Date();
    d.setDate(d.getDate() + deltaDays);
    return toDateKey(d);
  }
  const d = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]) + deltaDays);
  return toDateKey(d);
}

const ALL_WORK_TYPES: WorkType[] = ['deep_work', 'planning', 'meetings', 'admin'];

type BreakdownTab = 'projects' | 'tasks' | 'entries' | 'completed' | 'snapshots';

interface WeeklyReportViewProps {
  selectedProjectId: string | 'all';
  changeSheetRequest?: ChangeSheetPreselectRequest | null;
}

export function WeeklyReportView({
  selectedProjectId,
  changeSheetRequest = null,
}: WeeklyReportViewProps) {
  const { isDark } = useTheme();
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    weeklySnapshots,
    saveWeeklySnapshot,
    deleteWeeklySnapshot,
  } = useWorkspace();

  const isAllScope = selectedProjectId === 'all';
  const [reportSubTab, setReportSubTab] = useState<'productivity' | 'change_sheet'>(() =>
    changeSheetRequest ? 'change_sheet' : 'productivity'
  );

  useEffect(() => {
    if (changeSheetRequest) {
      setReportSubTab('change_sheet');
    }
  }, [changeSheetRequest]);

  // Focus-Matched Task Customization Filters
  const todayKey = toDateKey(new Date());
  const workweekStart = settings?.workweekStart ?? 'monday';
  const [datePreset, setDatePreset] = useState<ReportDatePreset>('week');
  const [dateCursor, setDateCursor] = useState<Date>(() => new Date());
  const [singleDate, setSingleDate] = useState<string>(todayKey);
  const [customStart, setCustomStart] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [loggedHoursFilter, setLoggedHoursFilter] = useState<TaskLoggedHoursFilter>('all');
  const [billableFilter, setBillableFilter] = useState<ReportBillableFilter>('all');
  const [taskStatusFilter, setTaskStatusFilter] = useState<ReportTaskStatusFilter>('all');
  const [taskPriorityFilter, setTaskPriorityFilter] = useState<'all' | TaskPriority>('all');
  const [taskCustomizationTab, setTaskCustomizationTab] = useState<TaskCustomizationTab | null>(
    null
  );

  // Additional Report Filters (integrated into Task Customization tabs)
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [projectBillingFilter, setProjectBillingFilter] =
    useState<ReportProjectBillingFilter>('all');
  const [selectedWorkTypes, setSelectedWorkTypes] = useState<WorkType[]>(ALL_WORK_TYPES);
  const [sortBy, setSortBy] = useState<ReportEntrySort>('newest');

  // View State
  const [chartMode, setChartMode] = useState<'category' | 'project'>('category');
  const [breakdownTab, setBreakdownTab] = useState<BreakdownTab>('projects');
  const [entriesPage, setEntriesPage] = useState(1);
  const [completedPage, setCompletedPage] = useState(1);
  const [snapshotsPage, setSnapshotsPage] = useState(1);

  // Actions feedback
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotSavedMsg, setSnapshotSavedMsg] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);

  const periodMode: ReportPeriodMode =
    datePreset === 'single' || datePreset === 'range' ? 'custom' : datePreset;
  const effectiveCustomStart = datePreset === 'single' ? singleDate || todayKey : customStart;
  const effectiveCustomEnd = datePreset === 'single' ? singleDate || todayKey : customEnd;

  useEffect(() => {
    setEntriesPage(1);
    setCompletedPage(1);
  }, [
    datePreset,
    dateCursor,
    singleDate,
    customStart,
    customEnd,
    selectedProjectId,
    clientFilter,
    projectFilter,
    projectBillingFilter,
    selectedWorkTypes,
    loggedHoursFilter,
    billableFilter,
    taskStatusFilter,
    taskPriorityFilter,
    sortBy,
    searchQuery,
  ]);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const scopedProject = !isAllScope ? projectMap.get(selectedProjectId) ?? null : null;
  const effectiveClientId = isAllScope ? clientFilter : 'all';
  const effectiveProjectId = isAllScope ? projectFilter : selectedProjectId;

  const hasUnassignedClientProjects = useMemo(
    () => projects.some((p) => projectMatchesClient(p, '__unassigned__', clients)),
    [projects, clients]
  );

  const availableProjects = useMemo(() => {
    return projects.filter((p) => {
      if (clientFilter !== 'all' && !projectMatchesClient(p, clientFilter, clients)) {
        return false;
      }
      if (projectBillingFilter !== 'all' && p.billingType !== projectBillingFilter) {
        return false;
      }
      return true;
    });
  }, [projects, clientFilter, projectBillingFilter, clients]);

  useEffect(() => {
    if (projectFilter !== 'all' && !availableProjects.some((p) => p.id === projectFilter)) {
      setProjectFilter('all');
    }
  }, [availableProjects, projectFilter]);

  const report = useMemo(
    () =>
      buildWeeklyReport(dateCursor, timeEntries, tasks, projects, settings, {
        periodMode,
        customStart: effectiveCustomStart,
        customEnd: effectiveCustomEnd,
        clientId: effectiveClientId,
        projectId: effectiveProjectId,
        projectBillingType: projectBillingFilter,
        workTypes: selectedWorkTypes,
        billable: billableFilter,
        taskStatus: taskStatusFilter,
        taskPriority: taskPriorityFilter,
        archivedEntries: 'exclude',
        sortBy,
        searchQuery,
        clients,
      }),
    [
      dateCursor,
      timeEntries,
      tasks,
      projects,
      settings,
      periodMode,
      effectiveCustomStart,
      effectiveCustomEnd,
      effectiveClientId,
      effectiveProjectId,
      projectBillingFilter,
      selectedWorkTypes,
      billableFilter,
      taskStatusFilter,
      taskPriorityFilter,
      sortBy,
      searchQuery,
      clients,
    ]
  );

  const subTaskBillableMap = useMemo(() => {
    const map = new Map<string, boolean>();
    for (const t of tasks) {
      if (!t.subTasks?.length) continue;
      for (const sub of t.subTasks) {
        map.set(`${t.id}:${sub.id}`, (sub.billable ?? t.billable) !== false);
      }
    }
    return map;
  }, [tasks]);

  // Scoped non-archived tasks & logged seconds in active period (for Focus-style cascading counts & Logged Hour Yes/No)
  const taskLoggedSecondsInPeriod = useMemo(() => {
    const map = new Map<string, number>();
    const workTypeSet = new Set(selectedWorkTypes);
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId) continue;
      if (periodMode !== 'all') {
        if (!entry.dateKey || entry.dateKey < report.weekStart || entry.dateKey > report.weekEnd) {
          continue;
        }
      }
      if (!workTypeSet.has(entry.workType)) continue;
      const effectiveBillable =
        entry.billable !== false &&
        !(entry.subTaskId && subTaskBillableMap.get(`${entry.taskId}:${entry.subTaskId}`) === false);
      if (billableFilter === 'billable' && !effectiveBillable) continue;
      if (billableFilter === 'non_billable' && effectiveBillable) continue;
      const proj = projectMap.get(entry.projectId);
      if (effectiveClientId !== 'all' && !projectMatchesClient(proj, effectiveClientId, clients)) {
        continue;
      }
      if (effectiveProjectId !== 'all' && entry.projectId !== effectiveProjectId) continue;
      if (projectBillingFilter !== 'all' && (!proj || proj.billingType !== projectBillingFilter)) {
        continue;
      }
      map.set(entry.taskId, (map.get(entry.taskId) ?? 0) + entry.durationSeconds);
    }
    return map;
  }, [
    timeEntries,
    periodMode,
    report.weekStart,
    report.weekEnd,
    selectedWorkTypes,
    billableFilter,
    subTaskBillableMap,
    projectMap,
    effectiveClientId,
    effectiveProjectId,
    projectBillingFilter,
    clients,
  ]);

  const scopedTasks = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tasks.filter((t) => {
      if (t.archived) return false;
      const proj = projectMap.get(t.projectId);
      if (effectiveClientId !== 'all' && !projectMatchesClient(proj, effectiveClientId, clients)) {
        return false;
      }
      if (effectiveProjectId !== 'all' && t.projectId !== effectiveProjectId) return false;
      if (projectBillingFilter !== 'all' && (!proj || proj.billingType !== projectBillingFilter)) {
        return false;
      }
      if (q) {
        const hay = `${t.title} ${t.notes || ''} ${proj?.name ?? ''} ${proj?.client ?? ''}`.toLowerCase();
        if (!hay.includes(q)) return false;
      }
      return true;
    });
  }, [
    tasks,
    projectMap,
    effectiveClientId,
    effectiveProjectId,
    projectBillingFilter,
    searchQuery,
    clients,
  ]);

  const loggedHoursCounts = useMemo(() => {
    let yes = 0;
    let no = 0;
    for (const t of scopedTasks) {
      if ((taskLoggedSecondsInPeriod.get(t.id) ?? 0) > 0) yes += 1;
      else no += 1;
    }
    return { all: scopedTasks.length, yes, no };
  }, [scopedTasks, taskLoggedSecondsInPeriod]);

  const loggedHoursFilteredTasks = useMemo(() => {
    if (loggedHoursFilter === 'all') return scopedTasks;
    const wantLogged = loggedHoursFilter === 'yes';
    return scopedTasks.filter(
      (t) => ((taskLoggedSecondsInPeriod.get(t.id) ?? 0) > 0) === wantLogged
    );
  }, [scopedTasks, loggedHoursFilter, taskLoggedSecondsInPeriod]);

  const billableCounts = useMemo(() => {
    let billable = 0;
    let nonBillable = 0;
    for (const t of loggedHoursFilteredTasks) {
      if (t.billable === false) nonBillable += 1;
      else billable += 1;
    }
    return { all: loggedHoursFilteredTasks.length, billable, nonBillable };
  }, [loggedHoursFilteredTasks]);

  const billableFilteredTasks = useMemo(() => {
    if (billableFilter === 'all') return loggedHoursFilteredTasks;
    const wantBillable = billableFilter === 'billable';
    return loggedHoursFilteredTasks.filter((t) => (t.billable !== false) === wantBillable);
  }, [loggedHoursFilteredTasks, billableFilter]);

  const priorityCounts = useMemo<Record<TaskPriority, number>>(() => {
    const counts: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 };
    for (const t of billableFilteredTasks) {
      counts[t.priority] = (counts[t.priority] ?? 0) + 1;
    }
    return counts;
  }, [billableFilteredTasks]);

  const priorityFilteredTasks = useMemo(
    () =>
      taskPriorityFilter === 'all'
        ? billableFilteredTasks
        : billableFilteredTasks.filter((t) => t.priority === taskPriorityFilter),
    [billableFilteredTasks, taskPriorityFilter]
  );

  const statusCounts = useMemo(() => {
    const counts: Record<TaskStatus, number> & { all: number } = {
      all: priorityFilteredTasks.length,
      in_progress: 0,
      review: 0,
      todo: 0,
      done: 0,
    };
    for (const t of priorityFilteredTasks) {
      counts[t.status] = (counts[t.status] ?? 0) + 1;
    }
    return counts;
  }, [priorityFilteredTasks]);

  const fullyFilteredTasks = useMemo(
    () =>
      taskStatusFilter === 'all'
        ? priorityFilteredTasks
        : priorityFilteredTasks.filter((t) => t.status === taskStatusFilter),
    [priorityFilteredTasks, taskStatusFilter]
  );

  // Derived report slices respecting Logged Hour: Yes / No
  const isUnloggedOnlyMode = loggedHoursFilter === 'no';

  const displayedTaskAllocations = useMemo<TaskAllocationRow[]>(() => {
    if (!isUnloggedOnlyMode) return report.taskAllocations;
    return fullyFilteredTasks.map((t) => {
      const proj = projectMap.get(t.projectId);
      return {
        taskId: t.id,
        title: t.title,
        projectId: t.projectId,
        projectName: proj?.name ?? 'Deleted Project',
        clientName: proj?.client || 'Personal',
        projectColor: proj?.color ?? '#64748B',
        status: t.status,
        estimatedMinutes: t.estimatedMinutes ?? 0,
        seconds: 0,
        sharePercent: 0,
        billableAmount: 0,
        sessionCount: 0,
      };
    });
  }, [isUnloggedOnlyMode, report.taskAllocations, fullyFilteredTasks, projectMap]);

  const displayedCompletedTasks = useMemo(() => {
    if (loggedHoursFilter === 'all') return report.completedTasks;
    const wantLogged = loggedHoursFilter === 'yes';
    return report.completedTasks.filter((t) => {
      const hasLogged = (taskLoggedSecondsInPeriod.get(t.id) ?? 0) > 0;
      if (hasLogged !== wantLogged) return false;
      if (billableFilter === 'billable' && t.billable === false) return false;
      if (billableFilter === 'non_billable' && t.billable !== false) return false;
      return true;
    });
  }, [report.completedTasks, loggedHoursFilter, taskLoggedSecondsInPeriod, billableFilter]);

  const displayedWeekEntries = useMemo(
    () => (isUnloggedOnlyMode ? [] : report.weekEntries),
    [isUnloggedOnlyMode, report.weekEntries]
  );

  const displayedProjectAllocations = useMemo(
    () => (isUnloggedOnlyMode ? [] : report.projectAllocations),
    [isUnloggedOnlyMode, report.projectAllocations]
  );

  const displayedTotalSeconds = isUnloggedOnlyMode ? 0 : report.totalSeconds;
  const displayedBillableSeconds = isUnloggedOnlyMode ? 0 : report.billableSeconds;
  const displayedBillableAmount = isUnloggedOnlyMode ? 0 : report.billableAmount;
  const displayedBillablePercent = isUnloggedOnlyMode ? 0 : report.billablePercent;
  const displayedDeepWorkSeconds = isUnloggedOnlyMode ? 0 : report.deepWorkSeconds;
  const displayedDeepWorkPercent = isUnloggedOnlyMode ? 0 : report.deepWorkPercent;
  const displayedAvgSessionSeconds = isUnloggedOnlyMode ? 0 : report.avgSessionSeconds;
  const displayedSessionCount = isUnloggedOnlyMode ? 0 : report.sessionCount;
  const displayedTargetAttainment = isUnloggedOnlyMode ? 0 : report.targetAttainmentPercent;
  const displayedDaysActive = isUnloggedOnlyMode ? 0 : report.daysActive;
  const displayedDaysMeetingTarget = isUnloggedOnlyMode ? 0 : report.daysMeetingTarget;

  const hasActiveFilters =
    datePreset !== 'week' ||
    (isAllScope && (clientFilter !== 'all' || projectFilter !== 'all')) ||
    loggedHoursFilter !== 'all' ||
    billableFilter !== 'all' ||
    taskStatusFilter !== 'all' ||
    taskPriorityFilter !== 'all' ||
    searchQuery.trim().length > 0 ||
    projectBillingFilter !== 'all' ||
    selectedWorkTypes.length !== ALL_WORK_TYPES.length ||
    sortBy !== 'newest';

  const resetAllFilters = () => {
    setDatePreset('week');
    setDateCursor(new Date());
    setSingleDate(todayKey);
    const currentWeek = getWeekBounds(new Date(), workweekStart);
    setCustomStart(currentWeek.startKey);
    setCustomEnd(currentWeek.endKey);
    if (isAllScope) {
      setClientFilter('all');
      setProjectFilter('all');
    }
    setLoggedHoursFilter('all');
    setBillableFilter('all');
    setTaskStatusFilter('all');
    setTaskPriorityFilter('all');
    setSearchQuery('');
    setProjectBillingFilter('all');
    setSelectedWorkTypes(ALL_WORK_TYPES);
    setSortBy('newest');
  };

  const toggleWorkType = (wt: WorkType) => {
    setSelectedWorkTypes((prev) => {
      if (prev.includes(wt)) {
        return prev.length > 1 ? prev.filter((item) => item !== wt) : prev;
      }
      return [...prev, wt];
    });
  };

  const projectChartSeries = useMemo(() => {
    return report.dailySeries.map((day) => {
      const row: Record<string, string | number> = {
        dayLabel: day.dayLabel,
        fullLabel: day.fullLabel,
      };
      for (const alloc of report.projectAllocations) {
        row[alloc.projectId] = day.byProject[alloc.projectId] ?? 0;
      }
      return row;
    });
  }, [report.dailySeries, report.projectAllocations]);

  const handleCopySummary = async () => {
    const scopeName = scopedProject
      ? `${scopedProject.client ? `${scopedProject.client} · ` : ''}${scopedProject.name}`
      : report.activeFilterSummary.length > 0
        ? report.activeFilterSummary.join(' · ')
        : 'All Projects';

    const lines = [
      `Cadence Report — ${report.weekLabel}`,
      `Scope: ${scopeName}`,
      `Total Hours: ${formatHoursMinutes(report.totalSeconds)} (${formatDecimalHours(report.totalSeconds)}) · ${report.sessionCount} ${report.sessionCount === 1 ? 'session' : 'sessions'}`,
      `Billable: ${formatHoursMinutes(report.billableSeconds)} (${report.billablePercent}%) · Value: ${formatCurrency(report.billableAmount, 2)}`,
      `Deep Work: ${report.deepWorkPercent}% (${formatHoursMinutes(report.deepWorkSeconds)})`,
      '',
      'By Project:',
      ...(report.projectAllocations.length > 0
        ? report.projectAllocations.map(
            (p) =>
              `- ${p.client ? `${p.client} · ` : ''}${p.name}: ${formatDecimalHours(p.seconds)} · ${formatCurrency(p.billableAmount, 2)}`
          )
        : ['- No logged hours for this period.']),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Ignore clipboard permission errors
    }
  };

  const handleExportCsv = () => {
    const csv = buildWeeklyCsv(report, projects, tasks);
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    const scopeSlug = report.isFiltered ? '-filtered' : '';
    const dateSlug =
      periodMode === 'all' ? 'all-time' : `${report.weekStart}-to-${report.weekEnd}`;
    a.download = `cadence-report-${dateSlug}${scopeSlug}.csv`;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSaveSnapshot = async () => {
    setSavingSnapshot(true);
    try {
      await saveWeeklySnapshot({
        weekStart: report.weekStart,
        weekEnd: report.weekEnd,
        totalSeconds: report.totalSeconds,
        deepWorkSeconds: report.deepWorkSeconds,
        billableSeconds: report.billableSeconds,
        billableAmount: report.billableAmount,
        tasksCompleted: report.completedTasks.length,
        targetHours: report.targetHours,
        summaryNote: report.executiveSummary,
      });
      setSnapshotSavedMsg(true);
      window.setTimeout(() => setSnapshotSavedMsg(false), 2500);
    } finally {
      setSavingSnapshot(false);
    }
  };

  const isNavigablePeriod = datePreset === 'week' || datePreset === 'month';

  const isCurrentPeriod = useMemo(() => {
    const now = new Date();
    if (datePreset === 'week') {
      const nowBounds = getWeekBounds(now, settings?.workweekStart ?? 'monday');
      return nowBounds.startKey === report.weekStart;
    }
    if (datePreset === 'month') {
      const nowBounds = getMonthBounds(now);
      return nowBounds.startKey === report.weekStart;
    }
    return false;
  }, [datePreset, report.weekStart, settings?.workweekStart]);

  const isMonthlyChart = report.periodDays > 62;

  const allocationRateMap = useMemo(
    () => new Map(report.projectAllocations.map((a) => [a.projectId, a.hourlyRate])),
    [report.projectAllocations]
  );

  const tasksWithCapturesCount = useMemo(() => {
    let count = 0;
    for (const t of tasks) {
      if (t.beforeImagePath || t.afterImagePath) count += 1;
      if (t.subTasks && t.subTasks.length > 0) {
        for (const sub of t.subTasks) {
          if (sub.beforeImagePath || sub.afterImagePath) count += 1;
        }
      }
    }
    return count;
  }, [tasks]);

  return (
    <div className="space-y-6 print-full">
      {/* Reports Section Switcher */}
      <div className="flex flex-wrap items-center justify-between gap-3 no-print">
        <div
          role="tablist"
          aria-label="Reports section mode"
          className="inline-flex items-center p-1 rounded-xl bg-slate-100 dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border"
        >
          <button
            type="button"
            role="tab"
            aria-selected={reportSubTab === 'productivity'}
            onClick={() => setReportSubTab('productivity')}
            className={`h-8 px-3.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap ${
              reportSubTab === 'productivity'
                ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
            }`}
          >
            Productivity &amp; Billing Report
          </button>
          <button
            type="button"
            role="tab"
            aria-selected={reportSubTab === 'change_sheet'}
            onClick={() => setReportSubTab('change_sheet')}
            className={`h-8 px-3.5 rounded-lg text-[13px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-2 ${
              reportSubTab === 'change_sheet'
                ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
            }`}
          >
            <span>Before &amp; After Change Sheet</span>
            {tasksWithCapturesCount > 0 && (
              <span className="font-mono tabular-nums text-[11.5px] text-blue-600 dark:text-cadence-cyan">
                ({tasksWithCapturesCount})
              </span>
            )}
          </button>
        </div>
      </div>

      {reportSubTab === 'change_sheet' ? (
        <BeforeAfterChangeSheetView
          selectedProjectId={selectedProjectId}
          preselectRequest={changeSheetRequest}
        />
      ) : (
        <>
          {/* 1. Clean Header & Single-Row Filter Bar */}
          <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6 space-y-4">
            <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
              <div className="min-w-0">
                <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-cadence-cyan">
                  03 · Performance &amp; Submittal Center
                </p>
                <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted mt-0.5">
                  {scopedProject ? (
                    <>
                      {scopedProject.client ? `${scopedProject.client} · ` : ''}
                      {scopedProject.name} · Productivity &amp; Billing
                    </>
                  ) : (
                    <>
                      Productivity &amp; Billing Report
                      {settings?.displayName ? ` · ${settings.displayName}` : ''}
                    </>
                  )}
                </p>
                <h2 className="text-xl sm:text-2xl font-semibold tracking-tight text-slate-900 dark:text-cadence-text mt-0.5">
                  {report.weekLabel}
                </h2>
                {(() => {
                  const summaryParts = [...report.activeFilterSummary];
                  if (loggedHoursFilter === 'yes') {
                    summaryParts.push('Logged hour: Yes');
                  } else if (loggedHoursFilter === 'no') {
                    summaryParts.push('Logged hour: No (0h)');
                  }
                  if (summaryParts.length === 0) return null;
                  return (
                    <p className="text-[12.5px] text-blue-600 dark:text-cadence-cyan mt-1">
                      {summaryParts.join(' · ')}
                    </p>
                  );
                })()}
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0 no-print">
                <button
                  type="button"
                  onClick={() => void handleCopySummary()}
                  className="h-9 inline-flex items-center gap-1.5 px-3 text-[13px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
                >
                  {copiedSummary ? (
                    <Check className="w-3.5 h-3.5 text-emerald-500 dark:text-cadence-success" />
                  ) : (
                    <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-cadence-muted" />
                  )}
                  <span>{copiedSummary ? 'Copied' : 'Copy Summary'}</span>
                </button>

                <button
                  type="button"
                  onClick={() => window.print()}
                  className="h-9 inline-flex items-center gap-1.5 px-3 text-[13px] font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
                >
                  <Printer className="w-3.5 h-3.5 text-slate-500 dark:text-cadence-muted" />
                  <span>Print / PDF</span>
                </button>

                <button
                  type="button"
                  onClick={handleExportCsv}
                  disabled={displayedWeekEntries.length === 0}
                  className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Client & Project Scope Row (when viewing All Projects) */}
            {isAllScope && (
              <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border grid grid-cols-1 md:grid-cols-2 gap-3 no-print">
                <select
                  aria-label="Filter by client"
                  value={clientFilter}
                  onChange={(e) => setClientFilter(e.target.value)}
                  className="h-9 px-3 text-[13px] bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                >
                  <option value="all">All Clients ({clients.length})</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                      {c.archived ? ' (Archived)' : ''}
                    </option>
                  ))}
                  {hasUnassignedClientProjects && (
                    <option value="__unassigned__">Unassigned</option>
                  )}
                </select>

                <select
                  aria-label="Filter by project"
                  value={projectFilter}
                  onChange={(e) => setProjectFilter(e.target.value)}
                  className="h-9 px-3 text-[13px] bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                >
                  <option value="all">All Projects ({availableProjects.length})</option>
                  {availableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {clientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                      {p.name}
                    </option>
                  ))}
                </select>
              </div>
            )}

            {/* Focus-Matched Task Customization Filter System (Date, Logged Hour, Billing, Status, Priority, Sorting) */}
            {(() => {
              const dateBadgeLabel =
                datePreset === 'all'
                  ? null
                  : datePreset === 'today'
                    ? 'Today'
                    : datePreset === 'yesterday'
                      ? 'Yesterday'
                      : datePreset === 'week'
                        ? 'Week'
                        : datePreset === 'month'
                          ? 'Month'
                          : datePreset === 'single'
                            ? formatShortDate(singleDate || todayKey)
                            : 'Range';
              const loggedBadgeLabel =
                loggedHoursFilter === 'yes'
                  ? 'Yes'
                  : loggedHoursFilter === 'no'
                    ? 'No'
                    : null;
              const billingBadgeLabel =
                billableFilter === 'billable'
                  ? 'Billable'
                  : billableFilter === 'non_billable'
                    ? 'Non-Bill.'
                    : projectBillingFilter !== 'all'
                      ? projectBillingFilter === 'hourly'
                        ? 'Hourly'
                        : 'Fixed'
                      : null;
              const statusBadgeLabel =
                taskStatusFilter === 'all' ? null : TASK_STATUS_LABEL[taskStatusFilter];
              const priorityBadgeLabel =
                taskPriorityFilter === 'all'
                  ? null
                  : taskPriorityFilter === 'high'
                    ? 'High'
                    : taskPriorityFilter === 'medium'
                      ? 'Med'
                      : 'Low';
              const sortExtrasCount =
                (sortBy !== 'newest' ? 1 : 0) +
                (selectedWorkTypes.length !== ALL_WORK_TYPES.length ? 1 : 0) +
                (searchQuery.trim() ? 1 : 0);
              const sortBadgeLabel =
                sortExtrasCount > 0
                  ? `${sortExtrasCount} active`
                  : null;

              const customizationTabs: ReadonlyArray<{
                id: TaskCustomizationTab;
                label: string;
                icon: typeof Calendar;
                activeBadge: string | null;
                dotClass: string;
              }> = [
                {
                  id: 'date',
                  label: 'Date',
                  icon: Calendar,
                  activeBadge: dateBadgeLabel,
                  dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                },
                {
                  id: 'logged',
                  label: 'Logged Hour',
                  icon: Clock,
                  activeBadge: loggedBadgeLabel,
                  dotClass:
                    loggedHoursFilter === 'no'
                      ? 'bg-amber-500 dark:bg-[#F5B942]'
                      : 'bg-emerald-500 dark:bg-[#34D399]',
                },
                {
                  id: 'billing',
                  label: 'Billing',
                  icon: DollarSign,
                  activeBadge: billingBadgeLabel,
                  dotClass:
                    billableFilter === 'non_billable'
                      ? 'bg-amber-500 dark:bg-[#F5B942]'
                      : 'bg-emerald-500 dark:bg-[#34D399]',
                },
                {
                  id: 'status',
                  label: 'Status',
                  icon: Layers,
                  activeBadge: statusBadgeLabel,
                  dotClass:
                    taskStatusFilter === 'done'
                      ? 'bg-emerald-500 dark:bg-[#34D399]'
                      : taskStatusFilter === 'review'
                        ? 'bg-amber-500 dark:bg-[#F5B942]'
                        : 'bg-sky-500 dark:bg-[#42D5F5]',
                },
                {
                  id: 'priority',
                  label: 'Priority',
                  icon: Flag,
                  activeBadge: priorityBadgeLabel,
                  dotClass:
                    taskPriorityFilter === 'high'
                      ? 'bg-red-500'
                      : taskPriorityFilter === 'medium'
                        ? 'bg-amber-500 dark:bg-[#F5B942]'
                        : 'bg-sky-500 dark:bg-[#42D5F5]',
                },
                {
                  id: 'sorting',
                  label: 'Sorting',
                  icon: ArrowUpDown,
                  activeBadge: sortBadgeLabel,
                  dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                },
              ];

              return (
                <div className="rounded-[4px] bg-white dark:bg-[#111821] border border-slate-200/90 dark:border-[#293746] overflow-hidden no-print">
                  {/* Task Customization Header Bar */}
                  <div className="px-3 py-2 flex flex-wrap items-center justify-between gap-2 bg-slate-50/75 dark:bg-[#151E28]/70">
                    <div className="flex flex-wrap items-center gap-2 min-w-0">
                      <span className="inline-flex items-center gap-1.5 text-[10.5px] font-mono font-semibold uppercase tracking-[0.12em] text-slate-500 dark:text-[#9BB0C6] shrink-0 pr-1">
                        <SlidersHorizontal
                          className="w-3.5 h-3.5 text-sky-600 dark:text-[#42D5F5] shrink-0"
                          aria-hidden="true"
                        />
                        <span>Task Customization</span>
                      </span>

                      <span
                        aria-hidden="true"
                        className="hidden sm:inline-block h-4 w-px bg-slate-200 dark:bg-[#293746] shrink-0"
                      />

                      <div
                        role="tablist"
                        aria-label="Report customization sections"
                        className="inline-flex flex-wrap items-center gap-1"
                      >
                        {customizationTabs.map((tab) => {
                          const Icon = tab.icon;
                          const isSelected = taskCustomizationTab === tab.id;
                          return (
                            <button
                              key={tab.id}
                              type="button"
                              role="tab"
                              aria-selected={isSelected}
                              onClick={() =>
                                setTaskCustomizationTab((prev) =>
                                  prev === tab.id ? null : tab.id
                                )
                              }
                              className={`h-7 px-2.5 rounded-[4px] border text-[11.5px] font-medium inline-flex items-center gap-1.5 transition-colors whitespace-nowrap ${
                                isSelected
                                  ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs'
                                  : 'bg-white/70 dark:bg-[#0B0F14]/60 text-slate-600 dark:text-[#9BB0C6] border-slate-200/80 dark:border-[#293746] hover:text-slate-900 dark:hover:text-[#F0F5FA] hover:border-slate-300 dark:hover:border-[#42D5F5]/35'
                              }`}
                            >
                              <Icon className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span>{tab.label}</span>
                              {tab.activeBadge && (
                                <span className="inline-flex items-center gap-1 pl-1 border-l border-current/20 text-[10.5px] font-mono tabular-nums opacity-90">
                                  <span
                                    className={`w-1.5 h-1.5 rounded-full shrink-0 ${tab.dotClass}`}
                                    aria-hidden="true"
                                  />
                                  <span>{tab.activeBadge}</span>
                                </span>
                              )}
                            </button>
                          );
                        })}
                      </div>
                    </div>

                    <div className="flex items-center gap-2 shrink-0">
                      <span
                        title={`${formatDecimalHours(displayedTotalSeconds, 2)} total logged across active report scope`}
                        className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]"
                      >
                        {fullyFilteredTasks.length}/{scopedTasks.length} ·{' '}
                        <span className="text-sky-600 dark:text-[#42D5F5] font-semibold">
                          {displayedTotalSeconds > 0
                            ? formatHoursMinutes(displayedTotalSeconds)
                            : '0h'}
                        </span>
                      </span>
                      <button
                        type="button"
                        onClick={resetAllFilters}
                        disabled={!hasActiveFilters}
                        title={
                          hasActiveFilters
                            ? 'Reset all task customization settings to default'
                            : 'Task customization is at default'
                        }
                        className={`h-6.5 px-2 inline-flex items-center gap-1 rounded-[4px] border text-[11px] font-medium transition-colors ${
                          hasActiveFilters
                            ? 'border-sky-300/90 dark:border-[#42D5F5]/45 bg-sky-50/80 dark:bg-[#42D5F5]/10 text-sky-700 dark:text-[#42D5F5] hover:bg-sky-100 dark:hover:bg-[#42D5F5]/20 hover:border-sky-400 dark:hover:border-[#42D5F5]/70'
                            : 'border-slate-200/80 dark:border-[#293746] bg-white/70 dark:bg-[#0B0F14]/60 text-slate-400 dark:text-[#64748B] opacity-60 cursor-not-allowed'
                        }`}
                      >
                        <RotateCcw className="w-3 h-3" aria-hidden="true" />
                        <span>Reset</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setTaskCustomizationTab((prev) => (prev ? null : 'date'))
                        }
                        title={
                          taskCustomizationTab
                            ? 'Collapse customization bar'
                            : 'Expand customization bar'
                        }
                        aria-label={
                          taskCustomizationTab
                            ? 'Collapse customization bar'
                            : 'Expand customization bar'
                        }
                        className="h-6.5 w-6.5 inline-flex items-center justify-center rounded-[4px] border border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] transition-colors"
                      >
                        {taskCustomizationTab ? (
                          <ChevronUp className="w-3.5 h-3.5" />
                        ) : (
                          <ChevronDown className="w-3.5 h-3.5" />
                        )}
                      </button>
                    </div>
                  </div>

                  {/* Active Customization Tab Panel */}
                  {taskCustomizationTab === 'date' && (
                    <div
                      role="tabpanel"
                      aria-label="Date customization"
                      className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div className="flex flex-wrap items-center gap-2">
                        <div
                          role="group"
                          aria-label="Filter report by date preset"
                          className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                        >
                          {REPORT_DATE_PRESETS.map((opt) => {
                            const active = datePreset === opt.value;
                            return (
                              <button
                                key={opt.value}
                                type="button"
                                aria-pressed={active}
                                onClick={() => {
                                  setDatePreset(opt.value);
                                  setDateCursor(new Date());
                                }}
                                className={`h-6.5 px-2 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                                  active
                                    ? 'bg-sky-50 dark:bg-[#42D5F5]/14 text-sky-700 dark:text-[#42D5F5] border-sky-300/90 dark:border-[#42D5F5]/55 shadow-2xs'
                                    : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                                }`}
                              >
                                {opt.label}
                              </button>
                            );
                          })}
                        </div>

                        {isNavigablePeriod && (
                          <div className="inline-flex items-center border border-slate-200/90 dark:border-[#293746] rounded-[4px] bg-slate-50 dark:bg-[#151E28] overflow-hidden">
                            <button
                              type="button"
                              onClick={() =>
                                setDateCursor((d) =>
                                  datePreset === 'week' ? subWeeks(d, 1) : subMonths(d, 1)
                                )
                              }
                              aria-label={`Previous ${datePreset}`}
                              className="h-7 px-1.5 text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] transition-colors"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() => setDateCursor(new Date())}
                              disabled={isCurrentPeriod}
                              className="h-7 px-2 text-[11px] font-mono font-medium text-slate-700 dark:text-[#F0F5FA] hover:text-sky-600 dark:hover:text-[#42D5F5] border-x border-slate-200/80 dark:border-[#293746] disabled:opacity-45 whitespace-nowrap"
                            >
                              Current
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setDateCursor((d) =>
                                  datePreset === 'week' ? addWeeks(d, 1) : addMonths(d, 1)
                                )
                              }
                              aria-label={`Next ${datePreset}`}
                              className="h-7 px-1.5 text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] transition-colors"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}

                        {datePreset === 'single' && (
                          <div className="inline-flex items-center gap-1">
                            <button
                              type="button"
                              onClick={() =>
                                setSingleDate((d) => shiftDateKey(d || todayKey, -1))
                              }
                              title="Previous day"
                              aria-label="Previous day"
                              className="h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                            >
                              <ChevronLeft className="w-3.5 h-3.5" />
                            </button>
                            <input
                              type="date"
                              aria-label="Selected report date"
                              value={singleDate}
                              onChange={(e) => setSingleDate(e.target.value)}
                              className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                            />
                            <button
                              type="button"
                              onClick={() =>
                                setSingleDate((d) => shiftDateKey(d || todayKey, 1))
                              }
                              title="Next day"
                              aria-label="Next day"
                              className="h-7 w-7 inline-flex items-center justify-center rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#42D5F5] hover:border-slate-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                            >
                              <ChevronRight className="w-3.5 h-3.5" />
                            </button>
                            {singleDate !== todayKey && (
                              <button
                                type="button"
                                onClick={() => setSingleDate(todayKey)}
                                className="h-7 px-2 text-[11px] font-mono font-medium rounded-[4px] border border-slate-200/90 dark:border-[#293746] bg-slate-50 dark:bg-[#151E28] text-slate-600 dark:text-[#9BB0C6] hover:text-sky-600 dark:hover:text-[#42D5F5] hover:border-sky-300 dark:hover:border-[#42D5F5]/55 transition-colors"
                              >
                                Today
                              </button>
                            )}
                          </div>
                        )}

                        {datePreset === 'range' && (
                          <div className="inline-flex flex-wrap items-center gap-1.5">
                            <input
                              type="date"
                              aria-label="Report start date"
                              value={customStart}
                              onChange={(e) => setCustomStart(e.target.value)}
                              className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                            />
                            <span className="text-[11.5px] font-mono text-slate-400 dark:text-[#64748B]">
                              to
                            </span>
                            <input
                              type="date"
                              aria-label="Report end date"
                              value={customEnd}
                              onChange={(e) => setCustomEnd(e.target.value)}
                              className="h-7 px-2 text-[12px] font-mono tabular-nums rounded-[4px] bg-slate-50 dark:bg-[#151E28] text-slate-800 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                            />
                          </div>
                        )}
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                        Filters Logged Time Entries &amp; completed tasks
                      </span>
                    </div>
                  )}

                  {taskCustomizationTab === 'logged' && (
                    <div
                      role="tabpanel"
                      aria-label="Logged hour customization"
                      className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div
                        role="group"
                        aria-label="Filter report by logged hour"
                        className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                      >
                        {(
                          [
                            {
                              value: 'all',
                              label: 'All Tasks',
                              count: loggedHoursCounts.all,
                              activeClass:
                                'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
                            },
                            {
                              value: 'yes',
                              label: 'Yes',
                              count: loggedHoursCounts.yes,
                              activeClass:
                                'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
                            },
                            {
                              value: 'no',
                              label: 'No',
                              count: loggedHoursCounts.no,
                              activeClass:
                                'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
                            },
                          ] as const
                        ).map((opt) => {
                          const active = loggedHoursFilter === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() => {
                                setLoggedHoursFilter(opt.value);
                                if (opt.value === 'no' && (breakdownTab === 'projects' || breakdownTab === 'entries')) {
                                  setBreakdownTab('tasks');
                                }
                              }}
                              className={`h-6.5 px-2.5 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                                active
                                  ? opt.activeClass
                                  : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                                ({opt.count})
                              </span>
                            </button>
                          );
                        })}
                      </div>
                      <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                        Logged hour: Yes (has logged time) or No (0h logged)
                      </span>
                    </div>
                  )}

                  {taskCustomizationTab === 'billing' && (
                    <div
                      role="tabpanel"
                      aria-label="Billing customization"
                      className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div
                        role="group"
                        aria-label="Filter report by billable status"
                        className="inline-flex items-center p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                      >
                        {(
                          [
                            {
                              value: 'all',
                              label: 'All Tasks',
                              count: billableCounts.all,
                              activeClass:
                                'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] border-slate-200/90 dark:border-[#42D5F5]/50 shadow-2xs',
                            },
                            {
                              value: 'billable',
                              label: 'Billable',
                              count: billableCounts.billable,
                              activeClass:
                                'bg-emerald-50 dark:bg-[#34D399]/16 text-emerald-700 dark:text-[#34D399] border-emerald-300/90 dark:border-[#34D399]/55 shadow-2xs',
                            },
                            {
                              value: 'non_billable',
                              label: 'Non-Billable',
                              count: billableCounts.nonBillable,
                              activeClass:
                                'bg-amber-50 dark:bg-[#F5B942]/16 text-amber-700 dark:text-[#F5B942] border-amber-300/90 dark:border-[#F5B942]/55 shadow-2xs',
                            },
                          ] as const
                        ).map((opt) => {
                          const active = billableFilter === opt.value;
                          return (
                            <button
                              key={opt.value}
                              type="button"
                              aria-pressed={active}
                              onClick={() => setBillableFilter(opt.value)}
                              className={`h-6.5 px-2.5 rounded-[3px] border text-[11.5px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1 ${
                                active
                                  ? opt.activeClass
                                  : 'border-transparent text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                              }`}
                            >
                              <span>{opt.label}</span>
                              <span className="font-mono tabular-nums text-[10.5px] opacity-80">
                                ({opt.count})
                              </span>
                            </button>
                          );
                        })}
                      </div>

                      <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                        <span>Model</span>
                        <select
                          aria-label="Filter by project billing model"
                          value={projectBillingFilter}
                          onChange={(e) =>
                            setProjectBillingFilter(e.target.value as ReportProjectBillingFilter)
                          }
                          className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                        >
                          <option value="all" className="bg-white dark:bg-[#111821]">
                            All Models
                          </option>
                          <option value="hourly" className="bg-white dark:bg-[#111821]">
                            Hourly
                          </option>
                          <option value="fixed" className="bg-white dark:bg-[#111821]">
                            Fixed-Price
                          </option>
                        </select>
                      </label>
                    </div>
                  )}

                  {taskCustomizationTab === 'status' && (
                    <div
                      role="tabpanel"
                      aria-label="Status customization"
                      className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                    >
                      <div
                        role="tablist"
                        aria-label="Filter report tasks by status"
                        className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-[4px] bg-slate-100/90 dark:bg-[#0B0F14] border border-slate-200/90 dark:border-[#293746]"
                      >
                        <button
                          type="button"
                          role="tab"
                          aria-selected={taskStatusFilter === 'all'}
                          onClick={() => setTaskStatusFilter('all')}
                          className={`h-6.5 px-2.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                            taskStatusFilter === 'all'
                              ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#42D5F5]/50'
                              : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                          }`}
                        >
                          All ({statusCounts.all})
                        </button>
                        {FOCUS_STATUS_GROUPS.map((g) => {
                          const count = statusCounts[g.status];
                          const active = taskStatusFilter === g.status;
                          return (
                            <button
                              key={g.status}
                              type="button"
                              role="tab"
                              aria-selected={active}
                              onClick={() => setTaskStatusFilter(g.status)}
                              className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                                active
                                  ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#42D5F5]/50'
                                  : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                              }`}
                            >
                              <span
                                className={`w-1.5 h-1.5 rounded-full ${g.dotClass}`}
                                aria-hidden="true"
                              />
                              <span>
                                {g.label} ({count})
                              </span>
                            </button>
                          );
                        })}
                        <button
                          type="button"
                          role="tab"
                          aria-selected={taskStatusFilter === 'done'}
                          onClick={() => setTaskStatusFilter('done')}
                          className={`h-6.5 px-2.5 inline-flex items-center gap-1.5 rounded-[3px] text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                            taskStatusFilter === 'done'
                              ? 'bg-white dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] shadow-2xs border border-slate-200/80 dark:border-[#34D399]/55'
                              : 'text-slate-600 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA] border border-transparent'
                          }`}
                        >
                          <span
                            className="w-1.5 h-1.5 rounded-full bg-emerald-500 dark:bg-cadence-success"
                            aria-hidden="true"
                          />
                          <span>Done ({statusCounts.done})</span>
                        </button>
                      </div>
                    </div>
                  )}

                  {taskCustomizationTab === 'priority' && (
                    <div
                      role="tabpanel"
                      aria-label="Priority customization"
                      className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-2"
                    >
                      <PriorityFilterBar
                        value={taskPriorityFilter}
                        onChange={setTaskPriorityFilter}
                        counts={priorityCounts}
                      />
                      <span className="text-[11px] font-mono text-slate-400 dark:text-[#64748B]">
                        Filter by urgency level across entries &amp; tasks
                      </span>
                    </div>
                  )}

                  {taskCustomizationTab === 'sorting' && (
                    <div
                      role="tabpanel"
                      aria-label="Sorting and work mode customization"
                      className="px-3 py-2.5 border-t border-slate-200/80 dark:border-[#293746] bg-white dark:bg-[#0B0F14]/50 flex flex-wrap items-center justify-between gap-3"
                    >
                      <div className="flex flex-wrap items-center gap-3">
                        <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                          <span>Sort Entries</span>
                          <select
                            aria-label="Sort report entries"
                            value={sortBy}
                            onChange={(e) => setSortBy(e.target.value as ReportEntrySort)}
                            className="h-7 px-2 text-[12px] font-sans normal-case tracking-normal font-medium bg-slate-50 dark:bg-[#151E28] text-slate-700 dark:text-[#F0F5FA] border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                          >
                            <option value="newest" className="bg-white dark:bg-[#111821]">
                              Newest First
                            </option>
                            <option value="oldest" className="bg-white dark:bg-[#111821]">
                              Oldest First
                            </option>
                            <option value="longest" className="bg-white dark:bg-[#111821]">
                              Longest Duration
                            </option>
                            <option value="value_desc" className="bg-white dark:bg-[#111821]">
                              Highest Value
                            </option>
                          </select>
                        </label>

                        <div className="inline-flex flex-wrap items-center gap-1">
                          {ALL_WORK_TYPES.map((wt) => {
                            const active = selectedWorkTypes.includes(wt);
                            return (
                              <button
                                key={wt}
                                type="button"
                                onClick={() => toggleWorkType(wt)}
                                aria-pressed={active}
                                className={`h-7 px-2 inline-flex items-center gap-1.5 rounded-[4px] border text-[11.5px] font-medium transition-colors whitespace-nowrap ${
                                  active
                                    ? 'bg-sky-50 dark:bg-[#42D5F5]/14 border-sky-300/90 dark:border-[#42D5F5]/50 text-slate-900 dark:text-[#F0F5FA]'
                                    : 'border-slate-200/90 dark:border-[#293746] bg-white dark:bg-[#0B0F14] text-slate-500 dark:text-[#9BB0C6] hover:text-slate-900 dark:hover:text-[#F0F5FA]'
                                }`}
                              >
                                <span
                                  className="w-2 h-2 rounded-[2px] shrink-0"
                                  style={{ backgroundColor: WORK_TYPE_META[wt].color }}
                                  aria-hidden="true"
                                />
                                <span>{WORK_TYPE_META[wt].shortLabel}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>

                      <div className="relative min-w-[180px] flex-1 max-w-[260px]">
                        <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                        <input
                          id="report-filter-search"
                          type="text"
                          value={searchQuery}
                          onChange={(e) => setSearchQuery(e.target.value)}
                          placeholder="Search task or note..."
                          aria-label="Search report tasks or notes"
                          className="w-full h-7 pl-7 pr-2 text-[12px] bg-slate-50 dark:bg-[#151E28] text-slate-900 dark:text-[#F0F5FA] placeholder:text-slate-400 border border-slate-200/90 dark:border-[#293746] rounded-[4px] focus:outline-none focus:border-sky-500 dark:focus:border-[#42D5F5]"
                        />
                      </div>
                    </div>
                  )}
                </div>
              );
            })()}
          </section>

          {/* 2. Unified 4-Metric Summary Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 print-break-avoid">
            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Total Hours
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-cadence-cyan">
                {formatDecimalHours(displayedTotalSeconds)}
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {!isUnloggedOnlyMode && report.deltaPercent !== null
                  ? `${report.deltaPercent >= 0 ? '+' : ''}${report.deltaPercent}% vs prior ${periodMode}`
                  : `${displayedSessionCount} ${displayedSessionCount === 1 ? 'session' : 'sessions'}`}{' '}
                · {formatCurrency(displayedBillableAmount)}
              </p>
            </div>

            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Weekly Goal
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-cadence-text">
                {displayedTargetAttainment}%
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {formatDecimalHours(displayedBillableSeconds)} billable ({displayedBillablePercent}%) ·{' '}
                {report.targetHours}h target
              </p>
            </div>

            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Completed Tasks
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700 dark:text-cadence-success">
                {displayedCompletedTasks.length}
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {displayedDaysActive} active {displayedDaysActive === 1 ? 'day' : 'days'} ·{' '}
                {displayedDaysMeetingTarget} hit {report.dailyTargetHours}h goal
              </p>
            </div>

            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Deep-Work Ratio
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-cadence-text">
                {displayedDeepWorkPercent}%
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {formatHoursMinutes(displayedDeepWorkSeconds)} · avg{' '}
                {formatHoursMinutes(displayedAvgSessionSeconds)}
              </p>
            </div>
          </section>

          {/* 3. Hours Breakdown Chart + Work Mode Split */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch print-break-avoid">
            <section className="lg:col-span-8 bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6 flex flex-col">
              <div className="flex flex-wrap items-center justify-between gap-3 mb-4">
                <div>
                  <h3 className="text-[15px] font-semibold text-slate-900 dark:text-cadence-text">
                    {isMonthlyChart ? 'Monthly Hours' : 'Daily Hours'}
                  </h3>
                  <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted">
                    {isMonthlyChart
                      ? 'Logged hours grouped by month'
                      : `Logged hours per day · ${report.dailyTargetHours}h target line`}
                  </p>
                </div>

                <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border rounded-lg no-print">
                  <button
                    type="button"
                    onClick={() => setChartMode('category')}
                    aria-pressed={chartMode === 'category'}
                    className={`h-7 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      chartMode === 'category'
                        ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-xs'
                        : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                    }`}
                  >
                    By Category
                  </button>
                  <button
                    type="button"
                    onClick={() => setChartMode('project')}
                    aria-pressed={chartMode === 'project'}
                    className={`h-7 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                      chartMode === 'project'
                        ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-xs'
                        : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                    }`}
                  >
                    By Project
                  </button>
                </div>
              </div>

              {isUnloggedOnlyMode || report.dailySeries.length === 0 ? (
                <div className="flex-1 min-h-[220px] flex items-center justify-center text-sm text-slate-500 dark:text-cadence-muted">
                  No logged hours for the selected filters.
                </div>
              ) : (
                <div className="h-56 w-full">
                  <ResponsiveContainer width="100%" height="100%">
                    {chartMode === 'category' ? (
                      <BarChart
                        data={report.dailySeries}
                        margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          stroke={isDark ? '#293746' : '#e2e8f0'}
                        />
                        <XAxis
                          dataKey="dayLabel"
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: isDark ? '#93A4B7' : '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                        />
                        <YAxis
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: isDark ? '#93A4B7' : '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                          tickFormatter={(v: number) => `${v}h`}
                        />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(66, 213, 245, 0.06)' : '#f1f5f9' }}
                          contentStyle={{
                            backgroundColor: isDark ? '#111821' : '#ffffff',
                            borderColor: isDark ? '#293746' : '#e2e8f0',
                            color: isDark ? '#F0F5FA' : '#0f172a',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                          labelStyle={{ color: isDark ? '#F0F5FA' : '#0f172a', fontWeight: 600 }}
                          itemStyle={{ color: isDark ? '#93A4B7' : '#334155' }}
                          formatter={(value, name) => [
                            `${Number(value ?? 0).toFixed(2)}h`,
                            WORK_TYPE_META[String(name) as WorkType]?.shortLabel ??
                              String(name ?? ''),
                          ]}
                        />
                        {!isMonthlyChart && (
                          <ReferenceLine
                            y={report.dailyTargetHours}
                            stroke={isDark ? '#42D5F5' : '#94a3b8'}
                            strokeOpacity={isDark ? 0.45 : 0.8}
                            strokeDasharray="4 4"
                          />
                        )}
                        <Bar dataKey="deep_work" stackId="cat" fill="#42D5F5" />
                        <Bar dataKey="planning" stackId="cat" fill="#3B82F6" />
                        <Bar dataKey="meetings" stackId="cat" fill="#F5B942" />
                        <Bar dataKey="admin" stackId="cat" fill="#64748B" radius={[4, 4, 0, 0]} />
                      </BarChart>
                    ) : (
                      <BarChart
                        data={projectChartSeries}
                        margin={{ top: 6, right: 6, left: -18, bottom: 0 }}
                      >
                        <CartesianGrid
                          strokeDasharray="3 3"
                          vertical={false}
                          stroke={isDark ? '#293746' : '#e2e8f0'}
                        />
                        <XAxis
                          dataKey="dayLabel"
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: isDark ? '#93A4B7' : '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                        />
                        <YAxis
                          axisLine={false}
                          tickLine={false}
                          tick={{ fill: isDark ? '#93A4B7' : '#64748b', fontSize: 11, fontFamily: 'JetBrains Mono, monospace' }}
                          tickFormatter={(v: number) => `${v}h`}
                        />
                        <Tooltip
                          cursor={{ fill: isDark ? 'rgba(66, 213, 245, 0.06)' : '#f1f5f9' }}
                          contentStyle={{
                            backgroundColor: isDark ? '#111821' : '#ffffff',
                            borderColor: isDark ? '#293746' : '#e2e8f0',
                            color: isDark ? '#F0F5FA' : '#0f172a',
                            borderRadius: '8px',
                            fontSize: '12px',
                          }}
                          labelStyle={{ color: isDark ? '#F0F5FA' : '#0f172a', fontWeight: 600 }}
                          itemStyle={{ color: isDark ? '#93A4B7' : '#334155' }}
                          formatter={(value, name) => [
                            `${Number(value ?? 0).toFixed(2)}h`,
                            projectMap.get(String(name ?? ''))?.name ?? 'Project',
                          ]}
                        />
                        {!isMonthlyChart && (
                          <ReferenceLine
                            y={report.dailyTargetHours}
                            stroke={isDark ? '#42D5F5' : '#94a3b8'}
                            strokeOpacity={isDark ? 0.45 : 0.8}
                            strokeDasharray="4 4"
                          />
                        )}
                        {report.projectAllocations.map((alloc, i) => (
                          <Bar
                            key={alloc.projectId}
                            dataKey={alloc.projectId}
                            stackId="proj"
                            fill={alloc.color}
                            radius={
                              i === report.projectAllocations.length - 1
                                ? [4, 4, 0, 0]
                                : [0, 0, 0, 0]
                            }
                          />
                        ))}
                      </BarChart>
                    )}
                  </ResponsiveContainer>
                </div>
              )}
            </section>

            <section className="lg:col-span-4 bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5 sm:p-6 flex flex-col justify-between gap-5">
              <div>
                <h3 className="text-[15px] font-semibold text-slate-900 dark:text-cadence-text mb-3.5">
                  Work Mode Split
                </h3>
                <div className="space-y-3">
                  {report.workCategories.map((cat) => {
                    const seconds = isUnloggedOnlyMode ? 0 : cat.seconds;
                    const sharePercent = isUnloggedOnlyMode ? 0 : cat.sharePercent;
                    const barColor =
                      cat.workType === 'deep_work'
                        ? '#42D5F5'
                        : cat.workType === 'planning'
                          ? '#3B82F6'
                          : cat.workType === 'meetings'
                            ? '#F5B942'
                            : '#64748B';
                    return (
                      <div key={cat.workType}>
                        <div className="flex items-center justify-between text-[12.5px] mb-1">
                          <span className="inline-flex items-center gap-2 text-slate-700 dark:text-cadence-text font-medium">
                            <span
                              className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                              style={{ backgroundColor: barColor }}
                              aria-hidden="true"
                            />
                            {cat.label}
                          </span>
                          <span className="font-mono tabular-nums text-slate-600 dark:text-cadence-muted">
                            {formatHoursMinutes(seconds)} · {sharePercent}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-cadence-bg rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${sharePercent}%`,
                              backgroundColor: barColor,
                            }}
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border space-y-2 text-[12.5px]">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-cadence-muted">Peak day</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-cadence-text">
                    {!isUnloggedOnlyMode && report.peakDayHours > 0
                      ? `${report.peakDayLabel} (${report.peakDayHours.toFixed(1)}h)`
                      : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-cadence-muted">Longest block</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-cadence-text">
                    {formatHoursMinutes(isUnloggedOnlyMode ? 0 : report.longestSessionSeconds)}
                  </span>
                </div>
              </div>
            </section>
          </div>

          {/* 4. Unified Tabbed Breakdown (Projects | Tasks | Entries | Completed | Snapshots) */}
          <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
            <div className="px-5 sm:px-6 py-3.5 bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/90 dark:border-cadence-border flex flex-wrap items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Report breakdown views"
                className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border no-print"
              >
                {(
                  [
                    {
                      id: 'projects',
                      label: 'Projects',
                      count: displayedProjectAllocations.length,
                    },
                    {
                      id: 'tasks',
                      label: 'Tasks',
                      count: displayedTaskAllocations.length,
                    },
                    {
                      id: 'entries',
                      label: 'Time Entries',
                      count: displayedWeekEntries.length,
                    },
                    {
                      id: 'completed',
                      label: 'Completed',
                      count: displayedCompletedTasks.length,
                    },
                    {
                      id: 'snapshots',
                      label: 'Snapshots',
                      count: weeklySnapshots.length,
                    },
                  ] as const
                ).map((tab) => {
                  const active = breakdownTab === tab.id;
                  return (
                    <button
                      key={tab.id}
                      type="button"
                      role="tab"
                      aria-selected={active}
                      onClick={() => setBreakdownTab(tab.id)}
                      className={`h-8 px-3 rounded-md text-[12.5px] font-medium transition-colors whitespace-nowrap inline-flex items-center gap-1.5 ${
                        active
                          ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                          : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                      }`}
                    >
                      <span>{tab.label}</span>
                      <span className="font-mono tabular-nums text-[11px] opacity-75">
                        {tab.count}
                      </span>
                    </button>
                  );
                })}
              </div>

              <div className="flex items-center gap-2 no-print">
                {breakdownTab === 'snapshots' && (
                  <button
                    type="button"
                    disabled={savingSnapshot || report.totalSeconds === 0}
                    onClick={() => void handleSaveSnapshot()}
                    className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
                  >
                    {snapshotSavedMsg ? (
                      <>
                        <Check className="w-3.5 h-3.5" />
                        <span>Saved</span>
                      </>
                    ) : (
                      <>
                        <BookmarkCheck className="w-3.5 h-3.5" />
                        <span>{savingSnapshot ? 'Saving...' : 'Save Current Snapshot'}</span>
                      </>
                    )}
                  </button>
                )}
              </div>
            </div>

            {/* Tab 1: Projects & Billing */}
            {breakdownTab === 'projects' && (
              <>
                {displayedProjectAllocations.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No project hours match the selected filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-6">Client / Project</th>
                          <th className="py-2.5 px-4">Basis</th>
                          <th className="py-2.5 px-4 text-right">Hours</th>
                          <th className="py-2.5 px-4 text-right">Share</th>
                          <th className="py-2.5 px-4 text-right">Rate</th>
                          <th className="py-2.5 px-4 text-right">Billable Value</th>
                          <th className="py-2.5 px-6 text-right">Budget</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                        {displayedProjectAllocations.map((row) => (
                          <tr
                            key={row.projectId}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3 px-6">
                              <div className="flex items-center gap-2.5">
                                <span
                                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                                  style={{ backgroundColor: row.color }}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0">
                                  <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                    {row.name}
                                  </p>
                                  <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                                    {row.client}
                                  </p>
                                </div>
                              </div>
                            </td>
                            <td className="py-3 px-4 text-[12.5px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {row.billingType === 'fixed'
                                ? `Fixed (${formatCurrency(row.fixedAmount)})`
                                : 'Hourly'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {formatHoursMinutes(row.seconds)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                              {row.sharePercent}%
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                              {row.hourlyRate > 0 ? `${formatCurrency(row.hourlyRate, 2)}/h` : '—'}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.billableAmount > 0 ? formatCurrency(row.billableAmount, 2) : '—'}
                            </td>
                            <td className="py-3 px-6 text-right font-mono tabular-nums text-[12px] whitespace-nowrap">
                              {row.budgetHours > 0 ? (
                                <span
                                  className={
                                    row.budgetUsedPercent >= 90
                                      ? 'text-red-600 dark:text-red-400 font-semibold'
                                      : 'text-slate-600 dark:text-slate-400'
                                  }
                                >
                                  {row.lifetimeHours}h / {row.budgetHours}h ({row.budgetUsedPercent}
                                  %)
                                </span>
                              ) : (
                                <span className="text-slate-400 dark:text-slate-500">—</span>
                              )}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 text-[12.5px] font-semibold text-slate-900 dark:text-slate-100">
                          <td colSpan={2} className="py-2.5 px-6">
                            Total ({displayedProjectAllocations.length}{' '}
                            {displayedProjectAllocations.length === 1 ? 'project' : 'projects'})
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatHoursMinutes(displayedTotalSeconds)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">100%</td>
                          <td className="py-2.5 px-4" />
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatCurrency(displayedBillableAmount, 2)}
                          </td>
                          <td className="py-2.5 px-6" />
                        </tr>
                      </tfoot>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 2: Tasks */}
            {breakdownTab === 'tasks' && (
              <>
                {displayedTaskAllocations.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    {isUnloggedOnlyMode
                      ? 'No unlogged tasks (0h) match the current selection.'
                      : 'No task time recorded for the current selection.'}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-6">To-do / Task</th>
                          <th className="py-2.5 px-4">Client / Project</th>
                          <th className="py-2.5 px-4">Status</th>
                          <th className="py-2.5 px-4 text-right">Sessions</th>
                          <th className="py-2.5 px-4 text-right">Tracked</th>
                          <th className="py-2.5 px-4 text-right">Estimate</th>
                          <th className="py-2.5 px-6 text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                        {displayedTaskAllocations.map((row) => (
                          <tr
                            key={`${row.projectId}-${row.taskId || 'unassigned'}`}
                            className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                          >
                            <td className="py-3 px-6 font-medium text-slate-900 dark:text-slate-100">
                              {row.title}
                            </td>
                            <td className="py-3 px-4 text-[12.5px] text-slate-600 dark:text-slate-400">
                              <span className="inline-flex items-center gap-1.5">
                                <span
                                  className="w-2 h-2 rounded-[2px] shrink-0"
                                  style={{ backgroundColor: row.projectColor }}
                                  aria-hidden="true"
                                />
                                {row.clientName} · {row.projectName}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-[12.5px]">
                              <span
                                className={
                                  row.status === 'done'
                                    ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                    : row.status === 'in_progress'
                                      ? 'text-blue-600 dark:text-blue-400 font-medium'
                                      : row.status === 'review'
                                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                                        : 'text-slate-500 dark:text-slate-400'
                                }
                              >
                                {TASK_STATUS_LABEL[row.status]}
                              </span>
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[12.5px] text-slate-600 dark:text-slate-400">
                              {row.sessionCount}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {formatHoursMinutes(row.seconds)}
                            </td>
                            <td className="py-3 px-4 text-right font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400 whitespace-nowrap">
                              {row.estimatedMinutes > 0
                                ? formatMinutesAsDuration(row.estimatedMinutes)
                                : '—'}
                            </td>
                            <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                              {row.billableAmount > 0 ? formatCurrency(row.billableAmount, 2) : '—'}
                            </td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 3: Detailed Time Entries */}
            {breakdownTab === 'entries' && (
              <>
                {displayedWeekEntries.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No time entries match your active filters.
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full text-left border-collapse">
                      <thead>
                        <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12px] font-medium text-slate-500 dark:text-slate-400">
                          <th className="py-2.5 px-6">Date</th>
                          <th className="py-2.5 px-4">Client / Project</th>
                          <th className="py-2.5 px-4">To-do &amp; Description</th>
                          <th className="py-2.5 px-4">Category</th>
                          <th className="py-2.5 px-4 text-right">Duration</th>
                          <th className="py-2.5 px-6 text-right">Value</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                        {displayedWeekEntries
                          .slice(
                            (entriesPage - 1) * REPORT_ENTRIES_PAGE_SIZE,
                            entriesPage * REPORT_ENTRIES_PAGE_SIZE
                          )
                          .map((entry) => {
                            const proj = projectMap.get(entry.projectId);
                            const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                            const rate =
                              allocationRateMap.get(entry.projectId) ?? proj?.hourlyRate ?? 0;
                            const value = entry.billable
                              ? (entry.durationSeconds / 3600) * rate
                              : 0;

                            return (
                              <tr
                                key={entry.id}
                                className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40"
                              >
                                <td className="py-3 px-6 text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {formatShortDate(entry.dateKey)}
                                </td>
                                <td className="py-3 px-4 text-[12.5px]">
                                  <div className="flex items-center gap-2">
                                    <span
                                      className="w-2 h-2 rounded-[2px] shrink-0"
                                      style={{ backgroundColor: proj?.color ?? '#64748B' }}
                                      aria-hidden="true"
                                    />
                                    <div className="min-w-0">
                                      <p className="font-medium text-slate-900 dark:text-slate-100 truncate">
                                        {proj?.name ?? 'Deleted Project'}
                                      </p>
                                      <p className="text-slate-500 dark:text-slate-400 truncate">
                                        {proj?.client || 'Personal'}
                                      </p>
                                    </div>
                                  </div>
                                </td>
                                <td className="py-3 px-4 text-[12.5px]">
                                  <p className="text-slate-900 dark:text-slate-100 font-medium">
                                    {entry.description || 'Work session'}
                                  </p>
                                  {linkedTask && (
                                    <p className="text-slate-500 dark:text-slate-400 mt-0.5">
                                      {linkedTask.title}
                                    </p>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-[12.5px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                                  {WORK_TYPE_META[entry.workType].shortLabel}
                                  {!entry.billable && (
                                    <span className="text-slate-400"> · Non-billable</span>
                                  )}
                                </td>
                                <td className="py-3 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {formatHoursMinutes(entry.durationSeconds)}
                                </td>
                                <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-slate-100 whitespace-nowrap">
                                  {value > 0 ? formatCurrency(value, 2) : '—'}
                                </td>
                              </tr>
                            );
                          })}
                      </tbody>
                      <tfoot>
                        <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/80 dark:bg-slate-800/40 text-[12.5px] font-semibold text-slate-900 dark:text-slate-100">
                          <td colSpan={4} className="py-2.5 px-6">
                            Total ({displayedWeekEntries.length}{' '}
                            {displayedWeekEntries.length === 1 ? 'entry' : 'entries'})
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatHoursMinutes(displayedTotalSeconds)}
                          </td>
                          <td className="py-2.5 px-6 text-right font-mono tabular-nums">
                            {formatCurrency(displayedBillableAmount, 2)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                    <PaginationBar
                      page={entriesPage}
                      pageSize={REPORT_ENTRIES_PAGE_SIZE}
                      totalItems={displayedWeekEntries.length}
                      onPageChange={setEntriesPage}
                      itemLabel="entries"
                    />
                  </div>
                )}
              </>
            )}

            {/* Tab 4: Completed To-dos */}
            {breakdownTab === 'completed' && (
              <>
                {displayedCompletedTasks.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No matching to-dos completed during {report.weekLabel}.
                  </div>
                ) : (
                  <div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {displayedCompletedTasks
                        .slice(
                          (completedPage - 1) * REPORT_COMPLETED_PAGE_SIZE,
                          completedPage * REPORT_COMPLETED_PAGE_SIZE
                        )
                        .map((task) => {
                          const project = projectMap.get(task.projectId);
                          return (
                            <div
                              key={task.id}
                              className="px-6 py-3 flex items-center justify-between gap-4"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                                  {task.title}
                                </p>
                                <p className="text-[12px] text-slate-500 dark:text-slate-400 mt-0.5">
                                  {project?.client ? `${project.client} · ` : ''}
                                  {project?.name ?? 'Project'}
                                </p>
                              </div>
                              <span className="font-mono tabular-nums text-[12px] text-slate-500 dark:text-slate-400 whitespace-nowrap shrink-0">
                                {formatShortDate(task.completedAt.slice(0, 10))}
                              </span>
                            </div>
                          );
                        })}
                    </div>
                    <PaginationBar
                      page={completedPage}
                      pageSize={REPORT_COMPLETED_PAGE_SIZE}
                      totalItems={displayedCompletedTasks.length}
                      onPageChange={setCompletedPage}
                      itemLabel="completed to-dos"
                    />
                  </div>
                )}
              </>
            )}

            {/* Tab 5: Saved Snapshots */}
            {breakdownTab === 'snapshots' && (
              <>
                {weeklySnapshots.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No saved snapshots yet. Click &ldquo;Save Current Snapshot&rdquo; to archive a
                    point-in-time billing record.
                  </div>
                ) : (
                  <div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {weeklySnapshots
                        .slice(
                          (snapshotsPage - 1) * REPORT_SNAPSHOTS_PAGE_SIZE,
                          snapshotsPage * REPORT_SNAPSHOTS_PAGE_SIZE
                        )
                        .map((snap) => {
                          const dwPct =
                            snap.totalSeconds > 0
                              ? Math.round((snap.deepWorkSeconds / snap.totalSeconds) * 100)
                              : 0;
                          return (
                            <div
                              key={snap.id}
                              className="px-6 py-3.5 flex items-start justify-between gap-4"
                            >
                              <div className="min-w-0">
                                <p className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                                  {formatShortDate(snap.weekStart)} –{' '}
                                  {formatShortDate(snap.weekEnd)}
                                </p>
                                <p className="text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                                  {formatDecimalHours(snap.totalSeconds)} / {snap.targetHours}h ·{' '}
                                  {dwPct}% deep work · {snap.tasksCompleted} tasks ·{' '}
                                  {formatCurrency(snap.billableAmount)}
                                </p>
                              </div>
                              <button
                                type="button"
                                onClick={() => void deleteWeeklySnapshot(snap.id)}
                                aria-label="Delete saved snapshot"
                                className="p-1.5 text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md shrink-0"
                              >
                                <Trash2 className="w-3.5 h-3.5" />
                              </button>
                            </div>
                          );
                        })}
                    </div>
                    <PaginationBar
                      page={snapshotsPage}
                      pageSize={REPORT_SNAPSHOTS_PAGE_SIZE}
                      totalItems={weeklySnapshots.length}
                      onPageChange={setSnapshotsPage}
                      itemLabel="snapshots"
                    />
                  </div>
                )}
              </>
            )}
          </section>
        </>
      )}
    </div>
  );
}
