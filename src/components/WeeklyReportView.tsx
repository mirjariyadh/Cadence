import { useEffect, useMemo, useState } from 'react';
import { addMonths, addWeeks, addYears, subMonths, subWeeks, subYears } from 'date-fns';
import {
  BookmarkCheck,
  Check,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Copy,
  Download,
  Printer,
  RotateCcw,
  Search,
  SlidersHorizontal,
  Trash2,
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
  REPORT_PERIOD_OPTIONS,
  type ReportBillableFilter,
  type ReportEntrySort,
  type ReportPeriodMode,
  type ReportProjectBillingFilter,
  type ReportTaskStatusFilter,
} from '../lib/analytics';
import {
  formatCurrency,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatShortDate,
} from '../lib/formatters';
import { WORK_TYPE_META, type TaskStatus, type WorkType } from '../types/models';
import {
  BeforeAfterChangeSheetView,
  type ChangeSheetPreselectRequest,
} from './BeforeAfterChangeSheetView';
import { PaginationBar } from './PaginationBar';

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

const BILLABLE_OPTIONS: Array<{ value: ReportBillableFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'billable', label: 'Billable' },
  { value: 'non_billable', label: 'Non-Billable' },
];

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

  // Period & Core Filters
  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('week');
  const [dateCursor, setDateCursor] = useState<Date>(() => new Date());
  const [customStart, setCustomStart] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [billableFilter, setBillableFilter] = useState<ReportBillableFilter>('all');

  // Secondary Filters (collapsed by default)
  const [showMoreFilters, setShowMoreFilters] = useState<boolean>(false);
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [projectBillingFilter, setProjectBillingFilter] =
    useState<ReportProjectBillingFilter>('all');
  const [taskStatusFilter, setTaskStatusFilter] = useState<ReportTaskStatusFilter>('all');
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

  useEffect(() => {
    setEntriesPage(1);
    setCompletedPage(1);
  }, [
    periodMode,
    dateCursor,
    customStart,
    customEnd,
    selectedProjectId,
    clientFilter,
    projectFilter,
    projectBillingFilter,
    selectedWorkTypes,
    billableFilter,
    taskStatusFilter,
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
        customStart,
        customEnd,
        clientId: effectiveClientId,
        projectId: effectiveProjectId,
        projectBillingType: projectBillingFilter,
        workTypes: selectedWorkTypes,
        billable: billableFilter,
        taskStatus: taskStatusFilter,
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
      customStart,
      customEnd,
      effectiveClientId,
      effectiveProjectId,
      projectBillingFilter,
      selectedWorkTypes,
      billableFilter,
      taskStatusFilter,
      sortBy,
      searchQuery,
      clients,
    ]
  );

  const secondaryFilterCount = useMemo(() => {
    let count = 0;
    if (searchQuery.trim()) count += 1;
    if (projectBillingFilter !== 'all') count += 1;
    if (taskStatusFilter !== 'all') count += 1;
    if (selectedWorkTypes.length !== ALL_WORK_TYPES.length) count += 1;
    if (sortBy !== 'newest') count += 1;
    return count;
  }, [searchQuery, projectBillingFilter, taskStatusFilter, selectedWorkTypes.length, sortBy]);

  const hasActiveFilters =
    periodMode !== 'week' ||
    (isAllScope && (clientFilter !== 'all' || projectFilter !== 'all')) ||
    billableFilter !== 'all' ||
    secondaryFilterCount > 0;

  const resetAllFilters = () => {
    setPeriodMode('week');
    setDateCursor(new Date());
    if (isAllScope) {
      setClientFilter('all');
      setProjectFilter('all');
    }
    setBillableFilter('all');
    setSearchQuery('');
    setProjectBillingFilter('all');
    setTaskStatusFilter('all');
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

  const isNavigablePeriod =
    periodMode === 'week' || periodMode === 'month' || periodMode === 'year';

  const isCurrentPeriod = useMemo(() => {
    const now = new Date();
    if (periodMode === 'week') {
      const nowBounds = getWeekBounds(now, settings?.workweekStart ?? 'monday');
      return nowBounds.startKey === report.weekStart;
    }
    if (periodMode === 'month') {
      const nowBounds = getMonthBounds(now);
      return nowBounds.startKey === report.weekStart;
    }
    if (periodMode === 'year') {
      return dateCursor.getFullYear() === now.getFullYear();
    }
    return false;
  }, [periodMode, report.weekStart, settings?.workweekStart, dateCursor]);

  const isMonthlyChart = periodMode === 'year' || report.periodDays > 62;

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
                  05 · Performance &amp; Submittal Center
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
                {report.isFiltered && (
                  <p className="text-[12.5px] text-blue-600 dark:text-cadence-cyan mt-1">
                    {report.activeFilterSummary.join(' · ')}
                  </p>
                )}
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
                  disabled={report.weekEntries.length === 0}
                  className="h-9 inline-flex items-center gap-1.5 px-3.5 text-[13px] font-semibold text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-45 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Export CSV</span>
                </button>
              </div>
            </div>

            {/* Essential Filter Bar */}
            <div className="pt-4 border-t border-slate-200/80 dark:border-cadence-border flex flex-wrap items-center gap-2.5 no-print">
              <select
                aria-label="Date range"
                value={periodMode}
                onChange={(e) => {
                  setPeriodMode(e.target.value as ReportPeriodMode);
                  setDateCursor(new Date());
                }}
                className="h-9 px-3 text-[13px] bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
              >
                {REPORT_PERIOD_OPTIONS.map((opt) => (
                  <option key={opt.value} value={opt.value}>
                    {opt.label}
                  </option>
                ))}
              </select>

              {isNavigablePeriod && (
                <div className="inline-flex items-center border border-slate-300 dark:border-cadence-border rounded-lg bg-slate-50 dark:bg-cadence-bg overflow-hidden">
                  <button
                    type="button"
                    onClick={() =>
                      setDateCursor((d) =>
                        periodMode === 'week'
                          ? subWeeks(d, 1)
                          : periodMode === 'month'
                            ? subMonths(d, 1)
                            : subYears(d, 1)
                      )
                    }
                    aria-label={`Previous ${periodMode}`}
                    className="h-9 px-2 text-slate-600 dark:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-panel transition-colors"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setDateCursor(new Date())}
                    disabled={isCurrentPeriod}
                    className="h-9 px-2.5 text-[13px] font-medium text-slate-700 dark:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-panel border-x border-slate-200 dark:border-cadence-border disabled:text-slate-400 dark:disabled:text-cadence-muted/60 whitespace-nowrap"
                  >
                    Current
                  </button>
                  <button
                    type="button"
                    onClick={() =>
                      setDateCursor((d) =>
                        periodMode === 'week'
                          ? addWeeks(d, 1)
                          : periodMode === 'month'
                            ? addMonths(d, 1)
                            : addYears(d, 1)
                      )
                    }
                    aria-label={`Next ${periodMode}`}
                    className="h-9 px-2 text-slate-600 dark:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-panel transition-colors"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              )}

              {periodMode === 'custom' && (
                <div className="flex flex-wrap items-center gap-2">
                  <input
                    type="date"
                    aria-label="Report start date"
                    value={customStart}
                    onChange={(e) => setCustomStart(e.target.value)}
                    className="h-9 px-2.5 text-[13px] font-mono tabular-nums bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  />
                  <span className="text-xs text-slate-400 dark:text-cadence-muted">to</span>
                  <input
                    type="date"
                    aria-label="Report end date"
                    value={customEnd}
                    onChange={(e) => setCustomEnd(e.target.value)}
                    className="h-9 px-2.5 text-[13px] font-mono tabular-nums bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  />
                </div>
              )}

              {isAllScope && (
                <>
                  <select
                    aria-label="Filter by client"
                    value={clientFilter}
                    onChange={(e) => setClientFilter(e.target.value)}
                    className="h-9 px-3 text-[13px] bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan max-w-[180px]"
                  >
                    <option value="all">All Clients</option>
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
                    className="h-9 px-3 text-[13px] bg-slate-50 dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan max-w-[200px]"
                  >
                    <option value="all">All Projects</option>
                    {availableProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {clientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                        {p.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

              <div
                role="group"
                aria-label="Filter by billable status"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border"
              >
                {BILLABLE_OPTIONS.map((opt) => {
                  const active = billableFilter === opt.value;
                  return (
                    <button
                      key={opt.value}
                      type="button"
                      onClick={() => setBillableFilter(opt.value)}
                      aria-pressed={active}
                      className={`h-8 px-2.5 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                        active
                          ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                          : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                      }`}
                    >
                      {opt.label}
                    </button>
                  );
                })}
              </div>

              <button
                type="button"
                onClick={() => setShowMoreFilters((v) => !v)}
                aria-expanded={showMoreFilters}
                className={`h-9 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showMoreFilters || secondaryFilterCount > 0
                    ? 'border-blue-500/60 dark:border-cadence-cyan/50 bg-blue-50/70 dark:bg-cadence-cyan/10 text-blue-700 dark:text-cadence-cyan'
                    : 'border-slate-300 dark:border-cadence-border bg-white dark:bg-cadence-panel hover:bg-slate-50 dark:hover:bg-cadence-bg text-slate-700 dark:text-cadence-text'
                }`}
              >
                <SlidersHorizontal className="w-3.5 h-3.5 shrink-0" />
                <span>
                  Filters{secondaryFilterCount > 0 ? ` (${secondaryFilterCount})` : ''}
                </span>
                {showMoreFilters ? (
                  <ChevronUp className="w-3.5 h-3.5 shrink-0" />
                ) : (
                  <ChevronDown className="w-3.5 h-3.5 shrink-0" />
                )}
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetAllFilters}
                  className="h-9 px-2 inline-flex items-center gap-1 text-[13px] font-medium text-blue-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset</span>
                </button>
              )}
            </div>

            {/* Optional Compact Filter Drawer (closed by default) */}
            {showMoreFilters && (
              <div className="rounded-lg border border-slate-200 dark:border-cadence-border bg-slate-50/70 dark:bg-cadence-bg/70 p-4 space-y-3.5 no-print">
                <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
                  <div className="relative">
                    <label
                      htmlFor="report-filter-search"
                      className="block text-[11.5px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Search
                    </label>
                    <div className="relative">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        id="report-filter-search"
                        type="text"
                        value={searchQuery}
                        onChange={(e) => setSearchQuery(e.target.value)}
                        placeholder="Task or session note..."
                        className="w-full h-8 pl-8 pr-2.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                      />
                    </div>
                  </div>

                  <div>
                    <label
                      htmlFor="report-filter-proj-billing"
                      className="block text-[11.5px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Billing Model
                    </label>
                    <select
                      id="report-filter-proj-billing"
                      value={projectBillingFilter}
                      onChange={(e) =>
                        setProjectBillingFilter(e.target.value as ReportProjectBillingFilter)
                      }
                      className="w-full h-8 px-2.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                    >
                      <option value="all">All Models</option>
                      <option value="hourly">Hourly</option>
                      <option value="fixed">Fixed-Price</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="report-filter-task-status"
                      className="block text-[11.5px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Task Status
                    </label>
                    <select
                      id="report-filter-task-status"
                      value={taskStatusFilter}
                      onChange={(e) =>
                        setTaskStatusFilter(e.target.value as ReportTaskStatusFilter)
                      }
                      className="w-full h-8 px-2.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                    >
                      <option value="all">All Statuses</option>
                      <option value="todo">To Do</option>
                      <option value="in_progress">In Progress</option>
                      <option value="review">In Review</option>
                      <option value="done">Done</option>
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="report-filter-sort"
                      className="block text-[11.5px] font-medium text-slate-600 dark:text-slate-400 mb-1"
                    >
                      Sort Entries
                    </label>
                    <select
                      id="report-filter-sort"
                      value={sortBy}
                      onChange={(e) => setSortBy(e.target.value as ReportEntrySort)}
                      className="w-full h-8 px-2.5 text-xs bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                    >
                      <option value="newest">Newest First</option>
                      <option value="oldest">Oldest First</option>
                      <option value="longest">Longest Duration</option>
                      <option value="value_desc">Highest Value</option>
                    </select>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 pt-2.5 border-t border-slate-200/80 dark:border-slate-800">
                  <div className="flex flex-wrap items-center gap-1.5">
                    <span className="text-[11.5px] font-medium text-slate-500 dark:text-slate-400 mr-1">
                      Categories:
                    </span>
                    {ALL_WORK_TYPES.map((wt) => {
                      const active = selectedWorkTypes.includes(wt);
                      return (
                        <button
                          key={wt}
                          type="button"
                          onClick={() => toggleWorkType(wt)}
                          aria-pressed={active}
                          className={`h-7 px-2.5 inline-flex items-center gap-1.5 rounded-md border text-xs font-medium transition-colors whitespace-nowrap ${
                            active
                              ? 'border-blue-500/60 bg-blue-50 dark:bg-blue-950/50 text-slate-900 dark:text-slate-100'
                              : 'border-slate-300 dark:border-slate-700 bg-white dark:bg-slate-900 text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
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

                  {selectedWorkTypes.length < ALL_WORK_TYPES.length && (
                    <button
                      type="button"
                      onClick={() => setSelectedWorkTypes(ALL_WORK_TYPES)}
                      className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                    >
                      Select all
                    </button>
                  )}
                </div>
              </div>
            )}
          </section>

          {/* 2. Unified 4-Metric Summary Strip */}
          <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 print-break-avoid">
            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Total Hours
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-cadence-cyan">
                {formatDecimalHours(report.totalSeconds)}
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {report.deltaPercent !== null
                  ? `${report.deltaPercent >= 0 ? '+' : ''}${report.deltaPercent}% vs prior ${periodMode}`
                  : `${report.sessionCount} ${report.sessionCount === 1 ? 'session' : 'sessions'}`}{' '}
                · {formatCurrency(report.billableAmount)}
              </p>
            </div>

            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Weekly Goal
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-cadence-text">
                {report.targetAttainmentPercent}%
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {formatDecimalHours(report.billableSeconds)} billable ({report.billablePercent}%) ·{' '}
                {report.targetHours}h target
              </p>
            </div>

            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Completed Tasks
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-emerald-700 dark:text-cadence-success">
                {report.completedTasks.length}
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {report.daysActive} active {report.daysActive === 1 ? 'day' : 'days'} ·{' '}
                {report.daysMeetingTarget} hit {report.dailyTargetHours}h goal
              </p>
            </div>

            <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl p-5">
              <p className="text-[11px] font-mono uppercase tracking-[0.12em] text-slate-500 dark:text-cadence-muted">
                Deep-Work Ratio
              </p>
              <p className="mt-2 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-cadence-text">
                {report.deepWorkPercent}%
              </p>
              <p className="mt-1.5 text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                {formatHoursMinutes(report.deepWorkSeconds)} · avg{' '}
                {formatHoursMinutes(report.avgSessionSeconds)}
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

              {report.dailySeries.length === 0 ? (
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
                            {formatHoursMinutes(cat.seconds)} · {cat.sharePercent}%
                          </span>
                        </div>
                        <div className="h-1.5 w-full bg-slate-100 dark:bg-cadence-bg rounded-full overflow-hidden">
                          <div
                            className="h-full rounded-full"
                            style={{
                              width: `${cat.sharePercent}%`,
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
                    {report.peakDayHours > 0
                      ? `${report.peakDayLabel} (${report.peakDayHours.toFixed(1)}h)`
                      : '—'}
                  </span>
                </div>
                <div className="flex items-center justify-between gap-2">
                  <span className="text-slate-500 dark:text-cadence-muted">Longest block</span>
                  <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-cadence-text">
                    {formatHoursMinutes(report.longestSessionSeconds)}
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
                      count: report.projectAllocations.length,
                    },
                    {
                      id: 'tasks',
                      label: 'Tasks',
                      count: report.taskAllocations.length,
                    },
                    {
                      id: 'entries',
                      label: 'Time Entries',
                      count: report.weekEntries.length,
                    },
                    {
                      id: 'completed',
                      label: 'Completed',
                      count: report.completedTasks.length,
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
                {report.projectAllocations.length === 0 ? (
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
                        {report.projectAllocations.map((row) => (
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
                            Total ({report.projectAllocations.length}{' '}
                            {report.projectAllocations.length === 1 ? 'project' : 'projects'})
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatHoursMinutes(report.totalSeconds)}
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">100%</td>
                          <td className="py-2.5 px-4" />
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatCurrency(report.billableAmount, 2)}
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
                {report.taskAllocations.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No task time recorded for the current selection.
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
                        {report.taskAllocations.map((row) => (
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
                {report.weekEntries.length === 0 ? (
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
                        {report.weekEntries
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
                            Total ({report.weekEntries.length}{' '}
                            {report.weekEntries.length === 1 ? 'entry' : 'entries'})
                          </td>
                          <td className="py-2.5 px-4 text-right font-mono tabular-nums">
                            {formatHoursMinutes(report.totalSeconds)}
                          </td>
                          <td className="py-2.5 px-6 text-right font-mono tabular-nums">
                            {formatCurrency(report.billableAmount, 2)}
                          </td>
                        </tr>
                      </tfoot>
                    </table>
                    <PaginationBar
                      page={entriesPage}
                      pageSize={REPORT_ENTRIES_PAGE_SIZE}
                      totalItems={report.weekEntries.length}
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
                {report.completedTasks.length === 0 ? (
                  <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                    No matching to-dos completed during {report.weekLabel}.
                  </div>
                ) : (
                  <div>
                    <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                      {report.completedTasks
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
                      totalItems={report.completedTasks.length}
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
