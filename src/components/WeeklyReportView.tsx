import { useEffect, useMemo, useState } from 'react';
import { addMonths, addWeeks, subMonths, subWeeks } from 'date-fns';
import {
  Activity,
  BookmarkCheck,
  Check,
  ChevronLeft,
  ChevronRight,
  Download,
  Filter,
  Keyboard,
  MousePointer2,
  MousePointerClick,
  Printer,
  RotateCcw,
  Search,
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
  type ReportBillableFilter,
  type ReportPeriodMode,
  type ReportTaskStatusFilter,
} from '../lib/analytics';
import {
  formatCompactCount,
  formatCurrency,
  formatCursorDistance,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatShortDate,
} from '../lib/formatters';
import { WORK_TYPE_META, type TaskStatus, type WorkType } from '../types/models';

const TASK_STATUS_LABEL: Record<TaskStatus | 'unassigned', string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  done: 'Done',
  unassigned: 'General',
};

interface WeeklyReportViewProps {
  selectedProjectId: string | 'all';
}

export function WeeklyReportView({ selectedProjectId }: WeeklyReportViewProps) {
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

  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('week');
  const [dateCursor, setDateCursor] = useState<Date>(() => new Date());
  const [customStart, setCustomStart] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );

  // Report Filters
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [taskFilter, setTaskFilter] = useState<string>('all');
  const [workTypeFilter, setWorkTypeFilter] = useState<'all' | WorkType>('all');
  const [billableFilter, setBillableFilter] = useState<ReportBillableFilter>('all');
  const [taskStatusFilter, setTaskStatusFilter] = useState<ReportTaskStatusFilter>('all');
  const [searchQuery, setSearchQuery] = useState<string>('');

  const [chartMode, setChartMode] = useState<'category' | 'project'>('category');
  const [activityChartMetric, setActivityChartMetric] = useState<
    'all' | 'mouseMoves' | 'mouseClicks' | 'keyPresses'
  >('all');
  const [savingSnapshot, setSavingSnapshot] = useState(false);
  const [snapshotSavedMsg, setSnapshotSavedMsg] = useState(false);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const taskMap = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks]
  );

  const scopedProject = !isAllScope ? projectMap.get(selectedProjectId) ?? null : null;
  const effectiveClientId = isAllScope ? clientFilter : 'all';
  const effectiveProjectId = isAllScope ? projectFilter : selectedProjectId;

  const hasUnassignedClientProjects = useMemo(
    () => projects.some((p) => projectMatchesClient(p, '__unassigned__', clients)),
    [projects, clients]
  );

  // Cascade: Available projects narrow by selected Client
  const availableProjects = useMemo(() => {
    if (clientFilter === 'all') return projects;
    return projects.filter((p) => projectMatchesClient(p, clientFilter, clients));
  }, [projects, clientFilter, clients]);

  // Cascade: Available tasks / to-dos narrow by selected Client & Project
  const availableTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (effectiveProjectId !== 'all') {
        return t.projectId === effectiveProjectId;
      }
      if (effectiveClientId !== 'all') {
        const proj = projectMap.get(t.projectId);
        return projectMatchesClient(proj, effectiveClientId, clients);
      }
      return true;
    });
  }, [tasks, effectiveProjectId, effectiveClientId, projectMap, clients]);

  // Keep dependent filters valid when parent selection changes
  useEffect(() => {
    if (
      projectFilter !== 'all' &&
      !availableProjects.some((p) => p.id === projectFilter)
    ) {
      setProjectFilter('all');
    }
  }, [availableProjects, projectFilter]);

  useEffect(() => {
    if (
      taskFilter !== 'all' &&
      taskFilter !== 'unassigned' &&
      !availableTasks.some((t) => t.id === taskFilter)
    ) {
      setTaskFilter('all');
    }
  }, [availableTasks, taskFilter]);

  const report = useMemo(
    () =>
      buildWeeklyReport(dateCursor, timeEntries, tasks, projects, settings, {
        periodMode,
        customStart,
        customEnd,
        clientId: effectiveClientId,
        projectId: effectiveProjectId,
        taskId: taskFilter,
        workType: workTypeFilter,
        billable: billableFilter,
        taskStatus: taskStatusFilter,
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
      taskFilter,
      workTypeFilter,
      billableFilter,
      taskStatusFilter,
      searchQuery,
      clients,
    ]
  );

  const hasActiveFilters =
    (isAllScope && (clientFilter !== 'all' || projectFilter !== 'all')) ||
    taskFilter !== 'all' ||
    workTypeFilter !== 'all' ||
    billableFilter !== 'all' ||
    taskStatusFilter !== 'all' ||
    searchQuery.trim().length > 0;

  const resetAllFilters = () => {
    if (isAllScope) {
      setClientFilter('all');
      setProjectFilter('all');
    }
    setTaskFilter('all');
    setWorkTypeFilter('all');
    setBillableFilter('all');
    setTaskStatusFilter('all');
    setSearchQuery('');
  };

  // Flatten daily data for Recharts when stacking by project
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
      window.setTimeout(() => setSnapshotSavedMsg(false), 3000);
    } finally {
      setSavingSnapshot(false);
    }
  };

  const isCurrentPeriod = useMemo(() => {
    if (periodMode === 'week') {
      const nowBounds = getWeekBounds(new Date(), settings?.workweekStart ?? 'monday');
      return nowBounds.startKey === report.weekStart;
    }
    if (periodMode === 'month') {
      const nowBounds = getMonthBounds(new Date());
      return nowBounds.startKey === report.weekStart;
    }
    return false;
  }, [periodMode, report.weekStart, settings?.workweekStart]);

  const allocationRateMap = useMemo(
    () => new Map(report.projectAllocations.map((a) => [a.projectId, a.hourlyRate])),
    [report.projectAllocations]
  );

  return (
    <div className="space-y-6 print-full">
      {/* Report Header, Period Switcher & Filter Studio */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
        <div className="flex flex-col xl:flex-row xl:items-center justify-between gap-4">
          <div>
            {!isAllScope && scopedProject ? (
              <div className="inline-flex items-center gap-2 text-[12.5px] font-medium text-slate-600 dark:text-slate-300 mb-1">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: scopedProject.color }}
                  aria-hidden="true"
                />
                <span>
                  {scopedProject.client ? `${scopedProject.client} › ` : ''}
                  {scopedProject.name}
                </span>
                <span className="text-slate-300 dark:text-slate-400">·</span>
                <span className="text-slate-500 dark:text-slate-400">
                  {periodMode === 'week'
                    ? 'Weekly Report'
                    : periodMode === 'month'
                      ? 'Monthly Report'
                      : periodMode === 'custom'
                        ? 'Custom Range Report'
                        : 'All-Time Report'}
                </span>
              </div>
            ) : (
              <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                {report.isFiltered
                  ? 'Filtered Productivity & Billing Report'
                  : periodMode === 'week'
                    ? 'Automated Weekly Productivity Report'
                    : periodMode === 'month'
                      ? 'Monthly Productivity Report'
                      : periodMode === 'custom'
                        ? 'Custom Range Productivity Report'
                        : 'All-Time Productivity Report'}
                {settings?.displayName ? ` · ${settings.displayName}` : ''}
              </p>
            )}
            <h2 className="text-2xl font-bold tracking-tight text-slate-900 dark:text-slate-100 mt-1">
              {report.weekLabel}
            </h2>
            {report.isFiltered && (
              <p className="text-[12.5px] text-blue-700 dark:text-blue-400 font-medium mt-1.5">
                Scope: {report.activeFilterSummary.join(' · ')}
              </p>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 no-print">
            {/* Period Mode Selector */}
            <div className="inline-flex items-center gap-0.5 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg">
              {(
                [
                  { id: 'week', label: 'Week' },
                  { id: 'month', label: 'Month' },
                  { id: 'custom', label: 'Custom' },
                  { id: 'all', label: 'All Time' },
                ] as const
              ).map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => setPeriodMode(m.id)}
                  className={`px-2.5 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    periodMode === m.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            {/* Week / Month Navigator */}
            {(periodMode === 'week' || periodMode === 'month') && (
              <div className="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-800 overflow-hidden">
                <button
                  type="button"
                  onClick={() =>
                    setDateCursor((d) =>
                      periodMode === 'week' ? subWeeks(d, 1) : subMonths(d, 1)
                    )
                  }
                  aria-label={periodMode === 'week' ? 'Previous week' : 'Previous month'}
                  className="min-h-[36px] px-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <button
                  type="button"
                  onClick={() => setDateCursor(new Date())}
                  disabled={isCurrentPeriod}
                  className="min-h-[36px] px-3 text-sm font-medium text-slate-700 dark:text-slate-100 hover:bg-slate-50 dark:hover:bg-slate-700 border-x border-slate-200 dark:border-slate-700 disabled:text-slate-400 dark:disabled:text-slate-400 whitespace-nowrap"
                >
                  {periodMode === 'week' ? 'This Week' : 'This Month'}
                </button>
                <button
                  type="button"
                  onClick={() =>
                    setDateCursor((d) =>
                      periodMode === 'week' ? addWeeks(d, 1) : addMonths(d, 1)
                    )
                  }
                  aria-label={periodMode === 'week' ? 'Next week' : 'Next month'}
                  className="min-h-[36px] px-2.5 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-700 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            )}

            {/* Custom Date Range Inputs */}
            {periodMode === 'custom' && (
              <div className="inline-flex flex-wrap items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Report start date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
                <span className="text-[12.5px] text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="Report end date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="min-h-[36px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
                />
              </div>
            )}

            <button
              type="button"
              onClick={handleExportCsv}
              disabled={report.weekEntries.length === 0}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              <Download className="w-3.5 h-3.5" />
              Export CSV
            </button>

            <button
              type="button"
              onClick={() => window.print()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Printer className="w-3.5 h-3.5" />
              Print / PDF
            </button>

            <button
              type="button"
              disabled={savingSnapshot || report.totalSeconds === 0}
              onClick={() => void handleSaveSnapshot()}
              className="min-h-[36px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              {snapshotSavedMsg ? (
                <>
                  <Check className="w-3.5 h-3.5" />
                  Saved
                </>
              ) : (
                <>
                  <BookmarkCheck className="w-3.5 h-3.5" />
                  {savingSnapshot ? 'Saving...' : 'Save Snapshot'}
                </>
              )}
            </button>
          </div>
        </div>

        {/* Report Filter Controls (Client, Project, To-do, Category, Billing, Status, Search) */}
        <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-3 no-print">
          <div className="flex items-center justify-between gap-2">
            <div className="inline-flex items-center gap-1.5 text-[12.5px] font-semibold text-slate-700 dark:text-slate-300">
              <Filter className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400" />
              <span>Filter Report</span>
            </div>
            {hasActiveFilters && (
              <button
                type="button"
                onClick={resetAllFilters}
                className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
              >
                <RotateCcw className="w-3 h-3" />
                Reset all filters
              </button>
            )}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3">
            {isAllScope && (
              <>
                {/* Client Filter */}
                <div>
                  <label
                    htmlFor="report-filter-client"
                    className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Client
                  </label>
                  <select
                    id="report-filter-client"
                    value={clientFilter}
                    onChange={(e) => setClientFilter(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  >
                    <option value="all">All Clients ({clients.length})</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    {hasUnassignedClientProjects && (
                      <option value="__unassigned__">Other / Unassigned</option>
                    )}
                  </select>
                </div>

                {/* Project Filter */}
                <div>
                  <label
                    htmlFor="report-filter-project"
                    className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
                  >
                    Project
                  </label>
                  <select
                    id="report-filter-project"
                    value={projectFilter}
                    onChange={(e) => setProjectFilter(e.target.value)}
                    className="w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  >
                    <option value="all">
                      All Projects ({availableProjects.length})
                    </option>
                    {availableProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {clientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>
              </>
            )}

            {/* Task / To-do Filter */}
            <div>
              <label
                htmlFor="report-filter-task"
                className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                To-do / Task
              </label>
              <select
                id="report-filter-task"
                value={taskFilter}
                onChange={(e) => setTaskFilter(e.target.value)}
                className="w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="all">All To-dos ({availableTasks.length})</option>
                <option value="unassigned">General / No Linked Task</option>
                {availableTasks.map((t) => {
                  const p = projectMap.get(t.projectId);
                  return (
                    <option key={t.id} value={t.id}>
                      {effectiveProjectId === 'all' && p ? `${p.name} · ` : ''}
                      {t.title}
                    </option>
                  );
                })}
              </select>
            </div>

            {/* Work Category Filter */}
            <div>
              <label
                htmlFor="report-filter-category"
                className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Work Category
              </label>
              <select
                id="report-filter-category"
                value={workTypeFilter}
                onChange={(e) => setWorkTypeFilter(e.target.value as 'all' | WorkType)}
                className="w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="all">All Categories</option>
                {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                  <option key={key} value={key}>
                    {WORK_TYPE_META[key].label}
                  </option>
                ))}
              </select>
            </div>

            {/* Billing Filter */}
            <div>
              <label
                htmlFor="report-filter-billable"
                className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Billing Status
              </label>
              <select
                id="report-filter-billable"
                value={billableFilter}
                onChange={(e) => setBillableFilter(e.target.value as ReportBillableFilter)}
                className="w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="all">All Hours</option>
                <option value="billable">Billable Only</option>
                <option value="non_billable">Non-Billable Only</option>
              </select>
            </div>

            {/* To-do Status Filter */}
            <div>
              <label
                htmlFor="report-filter-task-status"
                className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                To-do Status
              </label>
              <select
                id="report-filter-task-status"
                value={taskStatusFilter}
                onChange={(e) => setTaskStatusFilter(e.target.value as ReportTaskStatusFilter)}
                className="w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="all">All Statuses</option>
                <option value="todo">To Do</option>
                <option value="in_progress">In Progress</option>
                <option value="done">Done</option>
              </select>
            </div>

            {/* Keyword Search */}
            <div className="sm:col-span-2">
              <label
                htmlFor="report-filter-search"
                className="block text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1"
              >
                Keyword Search
              </label>
              <div className="relative">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-2.5 top-1/2 -translate-y-1/2" />
                <input
                  id="report-filter-search"
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search session descriptions, to-dos, projects, or clients..."
                  className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>
            </div>
          </div>
        </div>

        {/* Automated Executive Summary Paragraph */}
        <p className="pt-4 border-t border-slate-100 dark:border-slate-800 text-sm text-slate-600 dark:text-slate-300 leading-[1.55] max-w-4xl">
          {report.executiveSummary}
        </p>
      </section>

      {/* 4-column Executive KPI Summary */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 print-break-avoid">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Total Hours Logged</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {formatDecimalHours(report.totalSeconds)}
            </span>
            {periodMode === 'week' && !report.isFiltered ? (
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {report.targetAttainmentPercent}% of {report.targetHours}h
              </span>
            ) : (
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {report.sessionCount} {report.sessionCount === 1 ? 'session' : 'sessions'}
              </span>
            )}
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {report.deltaPercent !== null
              ? `${report.deltaPercent >= 0 ? '+' : ''}${report.deltaPercent}% vs prior ${periodMode} (${formatDecimalHours(report.prevTotalSeconds)})`
              : `${report.daysActive} active ${report.daysActive === 1 ? 'day' : 'days'}`}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Deep Work Ratio</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {report.deepWorkPercent}%
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {formatHoursMinutes(report.deepWorkSeconds)}
            </span>
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {report.prevTotalSeconds > 0
              ? `Prior ${periodMode} ${report.prevDeepWorkPercent}%`
              : `Longest block ${formatHoursMinutes(report.longestSessionSeconds)}`}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">To-dos Completed</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {report.completedTasks.length}
            </span>
            <span className="text-[12.5px] text-slate-500 dark:text-slate-400">
              of {report.matchingTasks.length} matching
            </span>
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.daysActive} active {report.daysActive === 1 ? 'day' : 'days'} · {report.daysMeetingTarget}{' '}
            hit {report.dailyTargetHours}h goal
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">Billable Output</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-bold text-slate-900 dark:text-slate-100">
              {formatCurrency(report.billableAmount)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {report.billablePercent}% billable
            </span>
          </div>
          <p className="mt-2 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
            {formatDecimalHours(report.billableSeconds)} billable hours
          </p>
        </div>
      </section>

      {/* Automated Productivity Insights */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 print-break-avoid">
        <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-4">
          Automated Productivity Insights
        </h3>
        <div className="grid grid-cols-1 md:grid-cols-3 gap-6 divide-y md:divide-y-0 md:divide-x divide-slate-100 dark:divide-slate-800">
          {report.insights.map((insight, idx) => (
            <div key={insight.id} className={idx > 0 ? 'pt-4 md:pt-0 md:pl-6' : ''}>
              <p
                className={`text-[12.5px] font-semibold mb-1.5 ${
                  insight.tone === 'positive'
                    ? 'text-emerald-700 dark:text-emerald-400'
                    : insight.tone === 'attention'
                      ? 'text-amber-700 dark:text-amber-400'
                      : 'text-slate-600 dark:text-slate-400'
                }`}
              >
                {insight.tone === 'positive'
                  ? 'On Track'
                  : insight.tone === 'attention'
                    ? 'Attention Recommended'
                    : 'Pacing Summary'}
              </p>
              <h4 className="text-sm font-semibold text-slate-900 dark:text-slate-100 mb-1">
                {insight.title}
              </h4>
              <p className="text-[12.5px] text-slate-600 dark:text-slate-400 leading-[1.55]">{insight.detail}</p>
            </div>
          ))}
        </div>
      </section>

      {/* Daily Hours Chart + Work Mode & Focus Rhythm */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start print-break-avoid">
        <section className="lg:col-span-8 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
          <div className="flex flex-wrap items-center justify-between gap-3 mb-5">
            <div>
              <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                Daily Hours Breakdown
              </h3>
              <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                Stacked hours per day against {report.dailyTargetHours}h daily target
              </p>
            </div>

            <div className="flex items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg no-print">
              <button
                type="button"
                onClick={() => setChartMode('category')}
                className={`px-3 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'category'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                By Category
              </button>
              <button
                type="button"
                onClick={() => setChartMode('project')}
                className={`px-3 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  chartMode === 'project'
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                By Project
              </button>
            </div>
          </div>

          {report.dailySeries.length === 0 ? (
            <div className="h-64 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
              No daily hours match the selected filters.
            </div>
          ) : (
            <div className="h-64 w-full">
              <ResponsiveContainer width="100%" height="100%">
                {chartMode === 'category' ? (
                  <BarChart
                    data={report.dailySeries}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={isDark ? '#1e293b' : '#e2e8f0'}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                      tickFormatter={(v: number) => `${v}h`}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9' }}
                      contentStyle={{
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        borderColor: isDark ? '#334155' : '#e2e8f0',
                        color: isDark ? '#f1f5f9' : '#0f172a',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        WORK_TYPE_META[String(name) as WorkType]?.shortLabel ?? String(name ?? ''),
                      ]}
                    />
                    <ReferenceLine
                      y={report.dailyTargetHours}
                      stroke={isDark ? '#64748b' : '#94a3b8'}
                      strokeDasharray="4 4"
                    />
                    <Bar dataKey="deep_work" stackId="cat" fill="#2563EB" />
                    <Bar dataKey="planning" stackId="cat" fill="#0D9488" />
                    <Bar dataKey="meetings" stackId="cat" fill="#D97706" />
                    <Bar dataKey="admin" stackId="cat" fill="#64748B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                ) : (
                  <BarChart
                    data={projectChartSeries}
                    margin={{ top: 8, right: 8, left: -18, bottom: 0 }}
                  >
                    <CartesianGrid
                      strokeDasharray="3 3"
                      vertical={false}
                      stroke={isDark ? '#1e293b' : '#e2e8f0'}
                    />
                    <XAxis
                      dataKey="dayLabel"
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                    />
                    <YAxis
                      axisLine={false}
                      tickLine={false}
                      tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                      tickFormatter={(v: number) => `${v}h`}
                    />
                    <Tooltip
                      cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9' }}
                      contentStyle={{
                        backgroundColor: isDark ? '#0f172a' : '#ffffff',
                        borderColor: isDark ? '#334155' : '#e2e8f0',
                        color: isDark ? '#f1f5f9' : '#0f172a',
                        borderRadius: '8px',
                        fontSize: '12px',
                      }}
                      labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        projectMap.get(String(name ?? ''))?.name ?? 'Project',
                      ]}
                    />
                    <ReferenceLine
                      y={report.dailyTargetHours}
                      stroke={isDark ? '#64748b' : '#94a3b8'}
                      strokeDasharray="4 4"
                    />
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

        <section className="lg:col-span-4 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100 mb-3">
              Work Mode Split
            </h3>
            <div className="space-y-3">
              {report.workCategories.map((cat) => (
                <div key={cat.workType}>
                  <div className="flex items-center justify-between text-[12.5px] mb-1">
                    <span className="inline-flex items-center gap-2 text-slate-700 dark:text-slate-300 font-medium">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                        style={{ backgroundColor: cat.color }}
                        aria-hidden="true"
                      />
                      {cat.label}
                    </span>
                    <span className="font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {formatHoursMinutes(cat.seconds)} · {cat.sharePercent}%
                    </span>
                  </div>
                  <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                    <div
                      className="h-full rounded-full"
                      style={{
                        width: `${cat.sharePercent}%`,
                        backgroundColor: cat.color,
                      }}
                    />
                  </div>
                </div>
              ))}
            </div>
          </div>

          <div className="pt-4 border-t border-slate-100 dark:border-slate-800 space-y-2.5 text-[12.5px]">
            <h4 className="font-semibold text-slate-900 dark:text-slate-100">Focus Rhythm</h4>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Peak focus day</span>
              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {report.peakDayHours > 0
                  ? `${report.peakDayLabel} (${report.peakDayHours.toFixed(1)}h)`
                  : '—'}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Average session length</span>
              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {formatHoursMinutes(report.avgSessionSeconds)}
              </span>
            </div>
            <div className="flex items-center justify-between">
              <span className="text-slate-500 dark:text-slate-400">Longest uninterrupted block</span>
              <span className="font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100">
                {formatHoursMinutes(report.longestSessionSeconds)}
              </span>
            </div>
          </div>
        </section>
      </div>

      {/* Input & Interaction Analytics (Mouse Movement, Clicks, Keyboard Presses) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6 space-y-5 print-break-avoid">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Input &amp; Interaction Analytics
            </h3>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              Mouse movement, clicks, and keyboard press counts captured during active sessions
              (counts only — never stores typed text or coordinates)
            </p>
          </div>
          <div className="inline-flex items-center p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg border border-slate-200 dark:border-slate-700">
            {(
              [
                { id: 'all', label: 'All' },
                { id: 'mouseMoves', label: 'Moves' },
                { id: 'mouseClicks', label: 'Clicks' },
                { id: 'keyPresses', label: 'Keys' },
              ] as const
            ).map((tab) => (
              <button
                key={tab.id}
                type="button"
                onClick={() => setActivityChartMetric(tab.id)}
                className={`px-2.5 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                  activityChartMetric === tab.id
                    ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                    : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                }`}
              >
                {tab.label}
              </button>
            ))}
          </div>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <MousePointer2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Mouse Movements</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactCount(report.activitySummary.totalMouseMoves)}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {report.activitySummary.avgMovesPerMin}/min ·{' '}
              {formatCursorDistance(report.activitySummary.totalMouseDistancePx)}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <MousePointerClick className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Mouse Clicks</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactCount(report.activitySummary.totalMouseClicks)}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {report.activitySummary.avgClicksPerMin}/min average
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <Keyboard className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Keyboard Presses</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {formatCompactCount(report.activitySummary.totalKeyPresses)}
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {report.activitySummary.avgKeysPerMin}/min average
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-4">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
              <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Active Input Rate</span>
            </div>
            <p className="mt-2 font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-slate-100">
              {report.activitySummary.activityScorePercent}%
            </p>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {formatHoursMinutes(report.activitySummary.trackedActiveSeconds)} /{' '}
              {formatHoursMinutes(report.activitySummary.trackedDurationWithActivity)}
            </p>
          </div>
        </div>

        {report.activitySummary.sessionsWithActivity === 0 || report.dailySeries.length === 0 ? (
          <div className="h-44 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400 rounded-lg border border-dashed border-slate-200 dark:border-slate-800">
            Start a timer session to record mouse movement, click, and keyboard press analytics.
          </div>
        ) : (
          <div className="space-y-3">
            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={report.dailySeries}
                  margin={{ top: 8, right: 8, left: -12, bottom: 0 }}
                >
                  <CartesianGrid
                    strokeDasharray="3 3"
                    vertical={false}
                    stroke={isDark ? '#1e293b' : '#e2e8f0'}
                  />
                  <XAxis
                    dataKey="dayLabel"
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                  />
                  <YAxis
                    axisLine={false}
                    tickLine={false}
                    tick={{ fill: isDark ? '#94a3b8' : '#64748b', fontSize: 12 }}
                    tickFormatter={(v: number) => formatCompactCount(v)}
                  />
                  <Tooltip
                    cursor={{ fill: isDark ? 'rgba(148, 163, 184, 0.12)' : '#f1f5f9' }}
                    contentStyle={{
                      backgroundColor: isDark ? '#0f172a' : '#ffffff',
                      borderColor: isDark ? '#334155' : '#e2e8f0',
                      color: isDark ? '#f1f5f9' : '#0f172a',
                      borderRadius: '8px',
                      fontSize: '12px',
                    }}
                    labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                    itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                    formatter={(value, name) => {
                      const label =
                        name === 'mouseMoves'
                          ? 'Mouse Movements'
                          : name === 'mouseClicks'
                            ? 'Mouse Clicks'
                            : 'Keyboard Presses';
                      return [Number(value ?? 0).toLocaleString('en-US'), label];
                    }}
                  />
                  {(activityChartMetric === 'all' || activityChartMetric === 'mouseMoves') && (
                    <Bar
                      dataKey="mouseMoves"
                      fill="#0D9488"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  )}
                  {(activityChartMetric === 'all' || activityChartMetric === 'mouseClicks') && (
                    <Bar
                      dataKey="mouseClicks"
                      fill="#D97706"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  )}
                  {(activityChartMetric === 'all' || activityChartMetric === 'keyPresses') && (
                    <Bar
                      dataKey="keyPresses"
                      fill="#2563EB"
                      radius={[4, 4, 0, 0]}
                      maxBarSize={24}
                    />
                  )}
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 text-[12.5px] text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-4">
                {(activityChartMetric === 'all' || activityChartMetric === 'mouseMoves') && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-teal-600" aria-hidden="true" />
                    Mouse Movements
                  </span>
                )}
                {(activityChartMetric === 'all' || activityChartMetric === 'mouseClicks') && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-amber-600" aria-hidden="true" />
                    Mouse Clicks
                  </span>
                )}
                {(activityChartMetric === 'all' || activityChartMetric === 'keyPresses') && (
                  <span className="inline-flex items-center gap-1.5">
                    <span className="w-2.5 h-2.5 rounded-[2px] bg-blue-600" aria-hidden="true" />
                    Keyboard Presses
                  </span>
                )}
              </div>
              <span className="font-mono tabular-nums">
                {report.activitySummary.sessionsWithActivity}{' '}
                {report.activitySummary.sessionsWithActivity === 1 ? 'session' : 'sessions'} tracked
              </span>
            </div>
          </div>
        )}
      </section>

      {/* Project Allocation & Economics Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            Client &amp; Project Time Allocation
          </h3>
          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.projectAllocations.length}{' '}
            {report.projectAllocations.length === 1 ? 'project' : 'projects'}
          </span>
        </div>

        {report.projectAllocations.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No project hours match the selected report filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Client / Project</th>
                  <th className="py-3 px-4">Basis</th>
                  <th className="py-3 px-4 text-right">Hours</th>
                  <th className="py-3 px-4 text-right">Share</th>
                  <th className="py-3 px-4 text-right">Rate</th>
                  <th className="py-3 px-4 text-right">Billable Value</th>
                  <th className="py-3 px-6 text-right">Lifetime Budget</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {report.projectAllocations.map((row) => (
                  <tr key={row.projectId} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
                    <td className="py-3.5 px-6">
                      <div className="flex items-center gap-2.5">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        <div>
                          <p className="font-medium text-slate-900 dark:text-slate-100">{row.name}</p>
                          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">{row.client}</p>
                          {(row.mouseMoves > 0 || row.mouseClicks > 0 || row.keyPresses > 0) && (
                            <p className="mt-0.5 font-mono tabular-nums text-[12.5px] text-slate-400 dark:text-slate-400">
                              {formatCompactCount(row.mouseMoves)} moves ·{' '}
                              {formatCompactCount(row.mouseClicks)} clicks ·{' '}
                              {formatCompactCount(row.keyPresses)} keys · {row.activityScore}% active
                            </p>
                          )}
                        </div>
                      </div>
                    </td>
                    <td className="py-3.5 px-4 text-[12.5px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.billingType === 'fixed'
                        ? `Project (${formatCurrency(row.fixedAmount)})`
                        : 'Hourly'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {formatHoursMinutes(row.seconds)}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400">
                      {row.sharePercent}%
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums text-slate-600 dark:text-slate-400 whitespace-nowrap">
                      {row.hourlyRate > 0 ? `${formatCurrency(row.hourlyRate, 2)}/h` : '—'}
                    </td>
                    <td className="py-3.5 px-4 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-slate-100 whitespace-nowrap">
                      {row.billableAmount > 0 ? formatCurrency(row.billableAmount, 2) : '—'}
                    </td>
                    <td className="py-3.5 px-6 text-right font-mono tabular-nums text-[12.5px] whitespace-nowrap">
                      {row.budgetHours > 0 ? (
                        <span
                          className={
                            row.budgetUsedPercent >= 90
                              ? 'text-red-600 dark:text-red-400 font-semibold'
                              : 'text-slate-600 dark:text-slate-400'
                          }
                        >
                          {row.lifetimeHours}h / {row.budgetHours}h ({row.budgetUsedPercent}%)
                        </span>
                      ) : (
                        <span className="text-slate-400 dark:text-slate-400">No cap</span>
                      )}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* To-do / Task Time Breakdown Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
            To-do / Task Time Breakdown
          </h3>
          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.taskAllocations.length}{' '}
            {report.taskAllocations.length === 1 ? 'item' : 'items'}
          </span>
        </div>

        {report.taskAllocations.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No task time recorded for the current filter selection.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">To-do / Task</th>
                  <th className="py-3 px-4">Client / Project</th>
                  <th className="py-3 px-4">Status</th>
                  <th className="py-3 px-4 text-right">Sessions</th>
                  <th className="py-3 px-4 text-right">Tracked</th>
                  <th className="py-3 px-4 text-right">Estimate</th>
                  <th className="py-3 px-6 text-right">Value</th>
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
      </section>

      {/* Detailed Session Log (Matches CSV Export & Print Invoice Backup) */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-2">
          <div>
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Detailed Time Entries
            </h3>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              Line-item sessions included in this report and CSV export
            </p>
          </div>
          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
            {report.weekEntries.length}{' '}
            {report.weekEntries.length === 1 ? 'entry' : 'entries'}
          </span>
        </div>

        {report.weekEntries.length === 0 ? (
          <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
            No time entries match your active filters.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-800/60 text-[12.5px] font-medium text-slate-500 dark:text-slate-400">
                  <th className="py-3 px-6">Date</th>
                  <th className="py-3 px-4">Client / Project</th>
                  <th className="py-3 px-4">To-do &amp; Description</th>
                  <th className="py-3 px-4">Category</th>
                  <th className="py-3 px-4 text-right">Duration</th>
                  <th className="py-3 px-6 text-right">Value</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                {report.weekEntries.map((entry) => {
                  const proj = projectMap.get(entry.projectId);
                  const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                  const rate = allocationRateMap.get(entry.projectId) ?? proj?.hourlyRate ?? 0;
                  const value = entry.billable ? (entry.durationSeconds / 3600) * rate : 0;

                  return (
                    <tr key={entry.id} className="hover:bg-slate-50/70 dark:hover:bg-slate-800/40">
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
                            To-do: {linkedTask.title}
                          </p>
                        )}
                      </td>
                      <td className="py-3 px-4 text-[12.5px] text-slate-600 dark:text-slate-400 whitespace-nowrap">
                        {WORK_TYPE_META[entry.workType].shortLabel}
                        {!entry.billable && (
                          <span className="text-slate-400 dark:text-slate-400"> · Non-billable</span>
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
                  <td colSpan={4} className="py-3 px-6">
                    Total ({report.weekEntries.length}{' '}
                    {report.weekEntries.length === 1 ? 'entry' : 'entries'})
                  </td>
                  <td className="py-3 px-4 text-right font-mono tabular-nums">
                    {formatHoursMinutes(report.totalSeconds)}
                  </td>
                  <td className="py-3 px-6 text-right font-mono tabular-nums">
                    {formatCurrency(report.billableAmount, 2)}
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </section>

      {/* Bottom 2-column: Completed Tasks Digest + Saved Report Snapshots */}
      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6 items-start">
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Completed To-dos in Period
            </h3>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {report.completedTasks.length} completed
            </span>
          </div>

          {report.completedTasks.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              No matching to-dos marked done during {report.weekLabel}.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {report.completedTasks.map((task) => {
                const project = projectMap.get(task.projectId);
                return (
                  <div key={task.id} className="px-6 py-3.5 flex items-center justify-between gap-3">
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                        {task.title}
                      </p>
                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                        {project?.client ? `${project.client} · ` : ''}
                        {project?.name ?? 'Project'} · Completed{' '}
                        {formatShortDate(task.completedAt.slice(0, 10))}
                      </p>
                    </div>
                  </div>
                );
              })}
            </div>
          )}
        </section>

        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden no-print">
          <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between">
            <h3 className="text-base font-semibold text-slate-900 dark:text-slate-100">
              Archived Report Snapshots
            </h3>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {weeklySnapshots.length} saved
            </span>
          </div>

          {weeklySnapshots.length === 0 ? (
            <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
              Use &ldquo;Save Snapshot&rdquo; above to freeze an immutable record of any report.
            </div>
          ) : (
            <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {weeklySnapshots.map((snap) => {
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
                        {formatShortDate(snap.weekStart)} – {formatShortDate(snap.weekEnd)}
                      </p>
                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums mt-0.5">
                        {formatDecimalHours(snap.totalSeconds)} / {snap.targetHours}h · {dwPct}% deep work ·{' '}
                        {snap.tasksCompleted} tasks · {formatCurrency(snap.billableAmount)}
                      </p>
                      <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-1 line-clamp-2">
                        {snap.summaryNote}
                      </p>
                    </div>
                    <button
                      type="button"
                      onClick={() => void deleteWeeklySnapshot(snap.id)}
                      aria-label="Delete saved snapshot"
                      className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/50 rounded-md shrink-0"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                );
              })}
            </div>
          )}
        </section>
      </div>
    </div>
  );
}
