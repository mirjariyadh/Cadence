import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  Circle,
  Copy,
  Download,
  Keyboard,
  Mail,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  Printer,
  RotateCcw,
  Search,
  Square,
  Target,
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
  getWeekBounds,
  projectMatchesClient,
  type ReportBillableFilter,
  type ReportPeriodMode,
} from '../lib/analytics';
import {
  formatCompactCount,
  formatCurrency,
  formatCursorDistance,
  formatDecimalHours,
  formatHoursMinutes,
  formatShortDate,
  formatTimerClock,
  getDeadlineMeta,
  toDateKey,
} from '../lib/formatters';
import {
  computeWeeklyCapProgress,
  getProjectStalenessInfo,
  resolveClientForProject,
} from '../lib/productivityUtils';
import { TaskCaptureControls } from './TaskCaptureControls';
import {
  WORK_TYPE_META,
  type CheckInDraftRequest,
  type InspectableEntity,
  type Task,
  type TimeEntry,
  type WorkspaceTab,
  type WorkType,
} from '../types/models';

interface OverviewViewProps {
  selectedProjectId: string | 'all';
  onNavigate: (tab: WorkspaceTab) => void;
  onFocusProject?: (projectId: string) => void;
  onOpenManualEntry: (entry?: TimeEntry | null) => void;
  onStartTaskTimer: (task: Task) => void;
  onOpenWrapUp: () => void;
  onDraftCheckIn: (req: Omit<CheckInDraftRequest, 'nonce'>) => void;
  onInspectItem?: (item: InspectableEntity) => void;
}

const PERIOD_OPTIONS: Array<{ value: ReportPeriodMode; label: string }> = [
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

const BILLABLE_OPTIONS: Array<{ value: ReportBillableFilter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'billable', label: 'Billable' },
  { value: 'non_billable', label: 'Non-Billable' },
];

export function OverviewView({
  selectedProjectId,
  onNavigate,
  onFocusProject,
  onOpenManualEntry,
  onStartTaskTimer,
  onOpenWrapUp,
  onDraftCheckIn,
  onInspectItem,
}: OverviewViewProps) {
  const { isDark } = useTheme();
  const {
    dataLoading,
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    liveActivity,
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
    toggleProjectCompleted,
    setTaskStatus,
    loadSampleWorkspace,
  } = useWorkspace();

  const activeClients = useMemo(
    () => clients.filter((c) => !c.archived),
    [clients]
  );

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const taskMap = useMemo(
    () => new Map(tasks.map((t) => [t.id, t])),
    [tasks]
  );

  const isAllScope = selectedProjectId === 'all';
  const scopedProject = !isAllScope ? projectMap.get(selectedProjectId) || null : null;
  const scopedClient = useMemo(
    () => resolveClientForProject(scopedProject, clients),
    [scopedProject, clients]
  );

  const [replyHistoryVersion, setReplyHistoryVersion] = useState(0);
  useEffect(() => {
    const bump = () => setReplyHistoryVersion((v) => v + 1);
    window.addEventListener('cadence:email-settings-updated', bump);
    window.addEventListener('storage', bump);
    return () => {
      window.removeEventListener('cadence:email-settings-updated', bump);
      window.removeEventListener('storage', bump);
    };
  }, []);

  const scopedWeeklyCap = useMemo(() => {
    if (!scopedProject) return null;
    return computeWeeklyCapProgress({
      project: scopedProject,
      client: scopedClient,
      projects,
      timeEntries,
      activeTimer,
      elapsedSeconds,
      workweekStart: settings.workweekStart,
    });
  }, [
    scopedProject,
    scopedClient,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    settings.workweekStart,
  ]);

  const scopedStaleness = useMemo(() => {
    void replyHistoryVersion;
    if (!scopedProject) return null;
    return getProjectStalenessInfo({
      project: scopedProject,
      timeEntries,
      activeTimer,
    });
  }, [scopedProject, timeEntries, activeTimer, replyHistoryVersion]);

  // Unified filters (available for BOTH All Projects and Single Project views)
  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('week');
  const [customStart, setCustomStart] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );
  const [billableFilter, setBillableFilter] = useState<ReportBillableFilter>('all');
  const [workTypeFilter, setWorkTypeFilter] = useState<'all' | WorkType>('all');
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [searchQuery, setSearchQuery] = useState('');
  const [sessionViewMode, setSessionViewMode] = useState<'by_todo' | 'instances'>('by_todo');
  const [showAllSessions, setShowAllSessions] = useState(false);
  const [showAllFocusProjects, setShowAllFocusProjects] = useState(false);
  const [copiedSummary, setCopiedSummary] = useState(false);
  const [seeding, setSeeding] = useState(false);

  const availableFilterProjects = useMemo(() => {
    if (clientFilter === 'all') return projects;
    return projects.filter((p) => projectMatchesClient(p, clientFilter, clients));
  }, [projects, clientFilter, clients]);

  useEffect(() => {
    if (
      projectFilter !== 'all' &&
      !availableFilterProjects.some((p) => p.id === projectFilter)
    ) {
      setProjectFilter('all');
    }
  }, [availableFilterProjects, projectFilter]);

  useEffect(() => {
    setShowAllSessions(false);
  }, [periodMode, billableFilter, workTypeFilter, clientFilter, projectFilter, selectedProjectId, searchQuery, sessionViewMode]);

  const effectiveClientId = isAllScope ? clientFilter : 'all';
  const effectiveProjectId = isAllScope ? projectFilter : selectedProjectId;

  const matchesScope = (projId: string) => {
    if (effectiveProjectId !== 'all') return projId === effectiveProjectId;
    if (effectiveClientId !== 'all') {
      return projectMatchesClient(projectMap.get(projId), effectiveClientId, clients);
    }
    return true;
  };

  const todayKey = toDateKey(new Date());

  const report = useMemo(
    () =>
      buildWeeklyReport(new Date(), timeEntries, tasks, projects, settings, {
        periodMode,
        customStart,
        customEnd,
        clientId: effectiveClientId,
        projectId: effectiveProjectId,
        workType: workTypeFilter,
        billable: billableFilter,
        searchQuery,
        clients,
      }),
    [
      timeEntries,
      tasks,
      projects,
      settings,
      periodMode,
      customStart,
      customEnd,
      effectiveClientId,
      effectiveProjectId,
      workTypeFilter,
      billableFilter,
      searchQuery,
      clients,
    ]
  );

  const nonBillablePercent =
    report.totalSeconds > 0
      ? Math.max(0, 100 - report.billablePercent)
      : 0;

  const includeLiveActivityInScope = Boolean(
    activeTimer &&
      matchesScope(activeTimer.projectId) &&
      (periodMode === 'all' ||
        (todayKey >= report.weekStart && todayKey <= report.weekEnd)) &&
      (billableFilter === 'all' ||
        (billableFilter === 'billable' && activeTimer.billable) ||
        (billableFilter === 'non_billable' && !activeTimer.billable)) &&
      (workTypeFilter === 'all' || activeTimer.workType === workTypeFilter)
  );

  const scopedActivity = useMemo(() => {
    const base = report.activitySummary;
    if (!includeLiveActivityInScope) return base;

    const totalMouseMoves = base.totalMouseMoves + liveActivity.mouseMoves;
    const totalMouseDistancePx =
      base.totalMouseDistancePx + liveActivity.mouseDistancePx;
    const totalMouseClicks = base.totalMouseClicks + liveActivity.mouseClicks;
    const totalKeyPresses = base.totalKeyPresses + liveActivity.keyPresses;
    const liveActiveClamped = Math.min(elapsedSeconds, liveActivity.activeSeconds);
    const trackedActiveSeconds = base.trackedActiveSeconds + liveActiveClamped;
    const trackedDurationWithActivity =
      base.trackedDurationWithActivity + elapsedSeconds;
    const minutes = trackedDurationWithActivity / 60;

    return {
      totalMouseMoves,
      totalMouseDistancePx,
      totalMouseClicks,
      totalKeyPresses,
      trackedActiveSeconds,
      trackedDurationWithActivity,
      activityScorePercent:
        trackedDurationWithActivity > 0
          ? Math.min(
              100,
              Math.round((trackedActiveSeconds / trackedDurationWithActivity) * 100)
            )
          : 0,
      avgMovesPerMin: minutes > 0 ? Math.round(totalMouseMoves / minutes) : 0,
      avgClicksPerMin: minutes > 0 ? Math.round(totalMouseClicks / minutes) : 0,
      avgKeysPerMin: minutes > 0 ? Math.round(totalKeyPresses / minutes) : 0,
      sessionsWithActivity: base.sessionsWithActivity + 1,
    };
  }, [report.activitySummary, includeLiveActivityInScope, liveActivity, elapsedSeconds]);

  const openTasks = useMemo(() => {
    const priorityRank = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((t) => {
        if (t.archived || t.status === 'done') return false;
        if (!matchesScope(t.projectId)) return false;
        if (isAllScope) {
          const proj = projectMap.get(t.projectId);
          if (proj?.status === 'archived' || proj?.completed) return false;
        }
        return true;
      })
      .sort((a, b) => {
        if (priorityRank[a.priority] !== priorityRank[b.priority]) {
          return priorityRank[a.priority] - priorityRank[b.priority];
        }
        return (a.dueDate || '9999-12-31').localeCompare(b.dueDate || '9999-12-31');
      })
      .slice(0, 6);
  }, [tasks, projectMap, effectiveProjectId, effectiveClientId, clients, isAllScope]);

  const projectTrackedSecondsMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of timeEntries) {
      if (e.archived) continue;
      map.set(e.projectId, (map.get(e.projectId) ?? 0) + e.durationSeconds);
    }
    if (activeTimer?.projectId) {
      map.set(
        activeTimer.projectId,
        (map.get(activeTimer.projectId) ?? 0) + elapsedSeconds
      );
    }
    return map;
  }, [timeEntries, activeTimer, elapsedSeconds]);

  const focusSummary = useMemo(() => {
    if (!isAllScope) {
      return {
        items: [],
        fallbackRunning: [],
        overdueCount: 0,
        dueSoonCount: 0,
        highPriorityCount: 0,
        runningCount: 0,
      };
    }

    const openCountByProject = new Map<string, number>();
    const highTaskCountByProject = new Map<string, number>();
    for (const t of tasks) {
      if (t.archived || t.status === 'done') continue;
      openCountByProject.set(t.projectId, (openCountByProject.get(t.projectId) ?? 0) + 1);
      if (t.priority === 'high') {
        highTaskCountByProject.set(
          t.projectId,
          (highTaskCountByProject.get(t.projectId) ?? 0) + 1
        );
      }
    }

    const runningScoped = activeProjects.filter(
      (p) => !p.completed && !p.isSystemMisc && matchesScope(p.id)
    );

    let overdueCount = 0;
    let dueSoonCount = 0;
    let highPriorityCount = 0;

    const evaluated = runningScoped.map((project) => {
      const deadlineMeta = getDeadlineMeta(project.deadline, false);
      const isHighPriority = project.priority === 'high';
      const openTaskCount = openCountByProject.get(project.id) ?? 0;
      const highTaskCount = highTaskCountByProject.get(project.id) ?? 0;
      const trackedSeconds = projectTrackedSecondsMap.get(project.id) ?? 0;

      if (deadlineMeta?.tone === 'overdue') overdueCount += 1;
      else if (deadlineMeta?.tone === 'soon') dueSoonCount += 1;
      if (isHighPriority) highPriorityCount += 1;

      let urgencyTier = 5;
      if (deadlineMeta?.tone === 'overdue') urgencyTier = 0;
      else if (deadlineMeta?.tone === 'soon') urgencyTier = 1;
      else if (isHighPriority) urgencyTier = 2;
      else if (deadlineMeta) urgencyTier = 3;
      else if (highTaskCount > 0) urgencyTier = 4;

      return {
        project,
        deadlineMeta,
        isHighPriority,
        openTaskCount,
        highTaskCount,
        trackedSeconds,
        urgencyTier,
      };
    });

    const sortFocus = (
      a: (typeof evaluated)[number],
      b: (typeof evaluated)[number]
    ) => {
      if (a.urgencyTier !== b.urgencyTier) return a.urgencyTier - b.urgencyTier;
      if (a.deadlineMeta && b.deadlineMeta) {
        const cmp = a.deadlineMeta.dateKey.localeCompare(b.deadlineMeta.dateKey);
        if (cmp !== 0) return cmp;
      } else if (a.deadlineMeta) {
        return -1;
      } else if (b.deadlineMeta) {
        return 1;
      }
      if (a.isHighPriority !== b.isHighPriority) {
        return a.isHighPriority ? -1 : 1;
      }
      if (a.highTaskCount !== b.highTaskCount) {
        return b.highTaskCount - a.highTaskCount;
      }
      if (a.openTaskCount !== b.openTaskCount) {
        return b.openTaskCount - a.openTaskCount;
      }
      return a.project.name.localeCompare(b.project.name);
    };

    const items = evaluated.filter((item) => item.urgencyTier <= 4).sort(sortFocus);
    const fallbackRunning = evaluated
      .slice()
      .sort(
        (a, b) =>
          b.openTaskCount - a.openTaskCount ||
          b.trackedSeconds - a.trackedSeconds ||
          a.project.name.localeCompare(b.project.name)
      )
      .slice(0, 3);

    return {
      items,
      fallbackRunning,
      overdueCount,
      dueSoonCount,
      highPriorityCount,
      runningCount: runningScoped.length,
    };
  }, [
    isAllScope,
    activeProjects,
    tasks,
    projectTrackedSecondsMap,
    effectiveProjectId,
    effectiveClientId,
    projectMap,
    clients,
  ]);

  const groupedTodoSessions = useMemo(() => {
    const groups = new Map<
      string,
      {
        key: string;
        taskId: string | null;
        title: string;
        projectId: string;
        totalSeconds: number;
        billableSeconds: number;
        nonBillableSeconds: number;
        sessionCount: number;
        latestDateKey: string;
        latestEntryId: string;
      }
    >();

    for (const entry of report.weekEntries) {
      const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
      const fallbackName = (entry.description || '').trim() || 'Working session';
      const title = linkedTask ? linkedTask.title : fallbackName;
      const key = linkedTask
        ? `task:${linkedTask.id}`
        : `desc:${entry.projectId}:${fallbackName.toLowerCase()}`;

      const existing = groups.get(key);
      if (existing) {
        existing.totalSeconds += entry.durationSeconds;
        if (entry.billable) {
          existing.billableSeconds += entry.durationSeconds;
        } else {
          existing.nonBillableSeconds += entry.durationSeconds;
        }
        existing.sessionCount += 1;
        if (entry.dateKey > existing.latestDateKey) {
          existing.latestDateKey = entry.dateKey;
          existing.latestEntryId = entry.id;
        }
      } else {
        groups.set(key, {
          key,
          taskId: linkedTask ? linkedTask.id : null,
          title,
          projectId: entry.projectId,
          totalSeconds: entry.durationSeconds,
          billableSeconds: entry.billable ? entry.durationSeconds : 0,
          nonBillableSeconds: entry.billable ? 0 : entry.durationSeconds,
          sessionCount: 1,
          latestDateKey: entry.dateKey,
          latestEntryId: entry.id,
        });
      }
    }

    return Array.from(groups.values()).sort(
      (a, b) =>
        b.totalSeconds - a.totalSeconds ||
        b.latestDateKey.localeCompare(a.latestDateKey) ||
        a.title.localeCompare(b.title)
    );
  }, [report.weekEntries, taskMap]);

  const hasActiveFilters =
    periodMode !== 'week' ||
    billableFilter !== 'all' ||
    workTypeFilter !== 'all' ||
    searchQuery.trim().length > 0 ||
    (isAllScope && (clientFilter !== 'all' || projectFilter !== 'all'));

  const handleResetFilters = () => {
    setPeriodMode('week');
    setBillableFilter('all');
    setWorkTypeFilter('all');
    setSearchQuery('');
    if (isAllScope) {
      setClientFilter('all');
      setProjectFilter('all');
    }
  };

  const periodOptionLabel =
    PERIOD_OPTIONS.find((p) => p.value === periodMode)?.label ?? 'Selected Range';

  const isMonthlyChart = periodMode === 'year' || report.periodDays > 62;
  const dailyGoalHours = settings?.dailyTargetHours ?? 8;

  const handleCopySummary = async () => {
    const scopeName = scopedProject
      ? `${scopedProject.client ? `${scopedProject.client} · ` : ''}${scopedProject.name}`
      : report.activeFilterSummary.length > 0
        ? report.activeFilterSummary.join(' · ')
        : 'All Projects';

    const lines = [
      `Cadence Overview — ${report.weekLabel}`,
      `Scope: ${scopeName}`,
      `Total Hours: ${formatHoursMinutes(report.totalSeconds)} (${formatDecimalHours(report.totalSeconds)}) across ${report.sessionCount} ${report.sessionCount === 1 ? 'session' : 'sessions'}`,
      `Billable: ${formatHoursMinutes(report.billableSeconds)} (${report.billablePercent}%) · Value: ${formatCurrency(report.billableAmount, 2)}`,
      `Non-Billable: ${formatHoursMinutes(report.nonBillableSeconds)} (${nonBillablePercent}%)`,
      '',
      'By Project:',
      ...(report.projectAllocations.length > 0
        ? report.projectAllocations.map((p) => {
            const nonBill = Math.max(0, p.seconds - p.billableSeconds);
            return `- ${p.client ? `${p.client} · ` : ''}${p.name}: ${formatDecimalHours(p.seconds)} total (Billable ${formatDecimalHours(p.billableSeconds)}, Non-billable ${formatDecimalHours(nonBill)}, Value ${formatCurrency(p.billableAmount, 2)})`;
          })
        : ['- No logged hours for this selection.']),
    ];

    try {
      await navigator.clipboard.writeText(lines.join('\n'));
      setCopiedSummary(true);
      window.setTimeout(() => setCopiedSummary(false), 2000);
    } catch {
      // Clipboard fallback ignored if blocked
    }
  };

  const handleExportCsv = () => {
    const csv = buildWeeklyCsv(report, projects, tasks);
    const slugPeriod = periodMode.replace(/_/g, '-');
    const slugBilling =
      billableFilter === 'all' ? 'all' : billableFilter.replace(/_/g, '-');
    const fileName = `cadence-${slugPeriod}-${slugBilling}-${todayKey}.csv`;
    const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = fileName;
    document.body.appendChild(a);
    a.click();
    document.body.removeChild(a);
    URL.revokeObjectURL(url);
  };

  const handleSeed = async () => {
    setSeeding(true);
    try {
      await loadSampleWorkspace();
    } finally {
      setSeeding(false);
    }
  };

  if (dataLoading) {
    return (
      <div className="space-y-6 animate-pulse">
        <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div
              key={n}
              className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl"
            />
          ))}
        </div>
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
          <div className="lg:col-span-5 h-80 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
        </div>
      </div>
    );
  }

  // Empty workspace onboarding state
  if (projects.length === 0 && timeEntries.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 max-w-2xl mx-auto mt-8 text-center">
        <h2 className="text-xl font-semibold text-slate-900 dark:text-[#F1F5F9] mb-2">
          Your workspace is ready
        </h2>
        <p className="text-sm text-slate-600 dark:text-[#CBD5E1] leading-[1.55] max-w-md mx-auto mb-8">
          Create your first project to organize tasks and start logging hours, or load a sample workspace to explore your overview and reports.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('focus')}
            className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            Create First Project
          </button>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {seeding ? 'Populating Workspace...' : 'Load Sample Workspace'}
          </button>
        </div>
      </div>
    );
  }

  const displayedSessions = showAllSessions
    ? report.weekEntries
    : report.weekEntries.slice(0, 8);

  const displayedTodoGroups = showAllSessions
    ? groupedTodoSessions
    : groupedTodoSessions.slice(0, 8);

  const scopedDeadlineMeta = scopedProject
    ? getDeadlineMeta(
        scopedProject.deadline,
        scopedProject.status === 'archived' || Boolean(scopedProject.completed)
      )
    : null;

  return (
    <div className="space-y-6 print-full">
      {/* Header Row: Clear Title, Context Metadata & Direct Data Actions */}
      <section className="flex flex-wrap items-start justify-between gap-4">
        <div className="min-w-0">
          {scopedProject ? (
            <button
              type="button"
              onClick={() => onInspectItem?.({ kind: 'project', id: scopedProject.id })}
              title="Click to inspect, edit, complete, archive, or delete project"
              className="group flex items-center gap-2.5 min-w-0 text-left"
            >
              <span
                className="w-2.5 h-2.5 rounded-full shrink-0"
                style={{ backgroundColor: scopedProject.color }}
                aria-hidden="true"
              />
              <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-[#F1F5F9] group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                {scopedProject.name}
              </h1>
              {scopedProject.completed && (
                <span className="text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                  Completed
                </span>
              )}
              {scopedProject.status === 'archived' && (
                <span className="text-[12.5px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                  Archived
                </span>
              )}
              {!scopedProject.completed &&
                scopedProject.status !== 'archived' &&
                scopedProject.priority === 'high' && (
                  <span className="text-[12.5px] font-medium text-red-600 dark:text-red-400 shrink-0">
                    High priority
                  </span>
                )}
            </button>
          ) : (
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-[#F1F5F9]">
              Overview
            </h1>
          )}
          <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[13px] text-slate-500 dark:text-[#94A3B8] mt-1">
            {scopedProject && (
              <>
                <span className="text-slate-700 dark:text-[#CBD5E1]">
                  {scopedProject.client || 'Personal'}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{report.weekLabel}</span>
            {billableFilter !== 'all' && (
              <>
                <span aria-hidden="true">·</span>
                <span className="text-slate-700 dark:text-[#CBD5E1] font-medium">
                  {billableFilter === 'billable' ? 'Billable Only' : 'Non-Billable Only'}
                </span>
              </>
            )}
            {workTypeFilter !== 'all' && (
              <>
                <span aria-hidden="true">·</span>
                <span>{WORK_TYPE_META[workTypeFilter].shortLabel}</span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2 min-w-0">
          {scopedWeeklyCap && (
            <div
              className="inline-flex items-center gap-2 h-9 px-3 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
              title={`Weekly cap: ${scopedWeeklyCap.loggedHours.toFixed(1)}h / ${scopedWeeklyCap.capHours}h`}
            >
              <span
                className={`font-mono tabular-nums text-[12.5px] font-medium ${
                  scopedWeeklyCap.tone === 'red'
                    ? 'text-red-600 dark:text-red-400'
                    : scopedWeeklyCap.tone === 'amber'
                      ? 'text-amber-600 dark:text-amber-400'
                      : 'text-slate-700 dark:text-[#F1F5F9]'
                }`}
              >
                {scopedWeeklyCap.loggedHours.toFixed(1)}h / {scopedWeeklyCap.capHours}h
              </span>
              <span className="w-14 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shrink-0">
                <span
                  className={`block h-full rounded-full ${
                    scopedWeeklyCap.tone === 'red'
                      ? 'bg-red-500'
                      : scopedWeeklyCap.tone === 'amber'
                        ? 'bg-amber-400'
                        : 'bg-blue-500'
                  }`}
                  style={{ width: `${Math.min(100, scopedWeeklyCap.percent)}%` }}
                />
              </span>
            </div>
          )}

          {scopedProject && scopedStaleness?.isStale && (
            <button
              type="button"
              onClick={() =>
                onDraftCheckIn({
                  projectId: scopedProject.id,
                  projectName: scopedProject.name,
                  clientName: scopedClient?.name || scopedProject.client || '',
                  daysSinceActivity: scopedStaleness.daysSinceActivity,
                })
              }
              title={`No activity or reply for ${scopedStaleness.daysSinceActivity} days`}
              className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200 dark:border-amber-500/30 rounded-lg transition-colors whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>Draft Check-In</span>
            </button>
          )}

          {scopedDeadlineMeta && (
            <div
              className={`inline-flex items-center gap-1.5 text-[12.5px] font-medium px-2 shrink-0 ${
                scopedDeadlineMeta.tone === 'overdue'
                  ? 'text-red-600 dark:text-red-400'
                  : scopedDeadlineMeta.tone === 'soon'
                    ? 'text-amber-600 dark:text-amber-400'
                    : 'text-slate-600 dark:text-[#CBD5E1]'
              }`}
            >
              <Calendar className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono tabular-nums">Due {scopedDeadlineMeta.formattedDate}</span>
            </div>
          )}

          <button
            type="button"
            onClick={onOpenWrapUp}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap no-print"
          >
            <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
            <span>Daily Wrap-Up</span>
          </button>

          <button
            type="button"
            onClick={() => void handleCopySummary()}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap no-print"
          >
            {copiedSummary ? (
              <Check className="w-3.5 h-3.5 text-emerald-500 shrink-0" />
            ) : (
              <Copy className="w-3.5 h-3.5 text-slate-500 dark:text-[#94A3B8] shrink-0" />
            )}
            <span>{copiedSummary ? 'Copied' : 'Copy Summary'}</span>
          </button>

          <button
            type="button"
            onClick={() => window.print()}
            title="Print or Save Overview as PDF"
            className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap no-print"
          >
            <Printer className="w-3.5 h-3.5 text-slate-500 dark:text-[#94A3B8] shrink-0" />
            <span>Print / PDF</span>
          </button>

          <button
            type="button"
            onClick={handleExportCsv}
            disabled={report.weekEntries.length === 0}
            title={
              report.weekEntries.length === 0
                ? 'No sessions match the current filters to export'
                : `Download CSV of ${report.weekEntries.length} filtered sessions`
            }
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-45 disabled:cursor-not-allowed rounded-lg transition-colors whitespace-nowrap no-print"
          >
            <Download className="w-3.5 h-3.5 shrink-0" />
            <span>Export CSV</span>
          </button>
        </div>
      </section>

      {/* Clean Filter Bar: Date Range, Billable/Non-Billable Toggle, Client/Project, Category & Search */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-5 space-y-3.5 no-print">
        <div className="flex flex-wrap items-center gap-2.5 sm:gap-3">
          {/* Date Range Select */}
          <div className="flex items-center gap-2 w-full sm:w-auto min-w-0">
            <label
              htmlFor="overview-period-select"
              className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8] whitespace-nowrap shrink-0"
            >
              Date Range
            </label>
            <select
              id="overview-period-select"
              value={periodMode}
              onChange={(e) => setPeriodMode(e.target.value as ReportPeriodMode)}
              className="flex-1 sm:flex-none min-w-0 max-w-full h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
            >
              {PERIOD_OPTIONS.map((opt) => (
                <option key={opt.value} value={opt.value}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          {/* Custom Date Inputs */}
          {periodMode === 'custom' && (
            <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto">
              <input
                type="date"
                aria-label="Start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="flex-1 sm:flex-none min-w-0 h-9 px-2.5 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              />
              <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8]">to</span>
              <input
                type="date"
                aria-label="End date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="flex-1 sm:flex-none min-w-0 h-9 px-2.5 text-sm font-mono tabular-nums bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              />
            </div>
          )}

          {/* 1-Click Billable / Non-Billable Segmented Filter */}
          <div
            role="group"
            aria-label="Filter by billing type"
            className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-w-full"
          >
            {BILLABLE_OPTIONS.map((opt) => {
              const active = billableFilter === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setBillableFilter(opt.value)}
                  aria-pressed={active}
                  className={`h-8 px-2.5 sm:px-3 text-[13px] sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-[#F1F5F9] shadow-xs'
                      : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {/* Client & Project filters (when in All Projects view) */}
          {isAllScope && (
            <>
              <select
                aria-label="Filter by client"
                value={clientFilter}
                onChange={(e) => setClientFilter(e.target.value)}
                className="w-full sm:w-auto min-w-0 max-w-full sm:max-w-[190px] h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="all">All Clients ({activeClients.length})</option>
                {activeClients.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name}
                  </option>
                ))}
              </select>

              <select
                aria-label="Filter by project"
                value={projectFilter}
                onChange={(e) => setProjectFilter(e.target.value)}
                className="w-full sm:w-auto min-w-0 max-w-full sm:max-w-[210px] h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
              >
                <option value="all">All Projects ({availableFilterProjects.length})</option>
                {availableFilterProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {clientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                    {p.name}
                  </option>
                ))}
              </select>
            </>
          )}

          {/* Category Filter */}
          <select
            aria-label="Filter by work category"
            value={workTypeFilter}
            onChange={(e) => setWorkTypeFilter(e.target.value as 'all' | WorkType)}
            className="w-full sm:w-auto min-w-0 max-w-full h-9 px-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
          >
            <option value="all">All Categories</option>
            {(Object.keys(WORK_TYPE_META) as WorkType[]).map((wt) => (
              <option key={wt} value={wt}>
                {WORK_TYPE_META[wt].shortLabel}
              </option>
            ))}
          </select>

          {/* Compact Search */}
          <div className="relative w-full sm:flex-1 sm:min-w-[160px] sm:max-w-[240px]">
            <Search className="w-3.5 h-3.5 text-slate-400 dark:text-[#94A3B8] absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Search sessions..."
              aria-label="Search sessions in overview"
              className="w-full h-9 pl-8 pr-3 text-sm bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-[#F1F5F9] placeholder:text-slate-400 dark:placeholder:text-[#94A3B8] border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:border-blue-500"
            />
          </div>

          {hasActiveFilters && (
            <button
              type="button"
              onClick={handleResetFilters}
              className="h-9 px-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
            >
              <RotateCcw className="w-3.5 h-3.5" />
              <span>Reset</span>
            </button>
          )}
        </div>
      </section>

      {/* Active Live Timer Banner (Only shown when a timer is actively running) */}
      {activeTimer && (
        <section className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-500/30 rounded-xl px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-3 no-print">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
              <span className="font-medium text-blue-600 dark:text-blue-400">
                {activeTimer.isPaused
                  ? activeTimer.autoPausedIdle
                    ? 'Auto-Paused · Idle'
                    : 'Paused Session'
                  : 'Tracking Live'}
              </span>
              <span aria-hidden="true">·</span>
              <span className="text-slate-700 dark:text-[#CBD5E1]">
                {projectMap.get(activeTimer.projectId)?.name ?? 'General Work'}
              </span>
              <span aria-hidden="true">·</span>
              <span>{activeTimer.billable ? 'Billable' : 'Non-Billable'}</span>
            </div>
            <p className="text-sm font-medium text-slate-900 dark:text-[#F1F5F9] truncate mt-0.5">
              {activeTimer.description || 'Focused working session'}
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2.5">
            <span className="font-mono tabular-nums text-xl font-semibold text-slate-900 dark:text-[#F1F5F9] pr-1">
              {formatTimerClock(elapsedSeconds)}
            </span>
            <button
              type="button"
              onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
              className="h-9 inline-flex items-center gap-1.5 px-3 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              {activeTimer.isPaused ? <Play className="w-3.5 h-3.5" /> : <Pause className="w-3.5 h-3.5" />}
              {activeTimer.isPaused ? 'Resume' : 'Pause'}
            </button>
            <button
              type="button"
              onClick={() => void stopAndSaveTimer()}
              className="h-9 inline-flex items-center gap-1.5 px-3 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Square className="w-3.5 h-3.5 fill-current" />
              Stop &amp; Save
            </button>
          </div>
        </section>
      )}

      {/* Priority Focus & Upcoming Deadlines Summary (All Projects view) */}
      {isAllScope && focusSummary.runningCount > 0 && (
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
          <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex items-center gap-2">
                <Target className="w-4 h-4 text-blue-600 dark:text-blue-400 shrink-0" />
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#F1F5F9]">
                  Priority Focus &amp; Upcoming Deadlines
                </h2>
              </div>
              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5 tabular-nums">
                {focusSummary.overdueCount > 0 && (
                  <>
                    <span className="text-red-600 dark:text-red-400 font-medium">
                      {focusSummary.overdueCount} overdue
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {focusSummary.dueSoonCount > 0 && (
                  <>
                    <span className="text-amber-600 dark:text-amber-400 font-medium">
                      {focusSummary.dueSoonCount} due soon
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                {focusSummary.highPriorityCount > 0 && (
                  <>
                    <span className="text-slate-700 dark:text-[#CBD5E1] font-medium">
                      {focusSummary.highPriorityCount} high priority
                    </span>
                    <span aria-hidden="true">·</span>
                  </>
                )}
                <span>
                  {focusSummary.runningCount} running{' '}
                  {focusSummary.runningCount === 1 ? 'project' : 'projects'}
                </span>
              </div>
            </div>

            <button
              type="button"
              onClick={() => onNavigate('projects')}
              className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap shrink-0 no-print"
            >
              Manage Projects
              <ArrowRight className="w-3.5 h-3.5" />
            </button>
          </div>

          {focusSummary.items.length > 0 ? (
            <>
              {/* #1 Focus Project Spotlight */}
              {(() => {
                const top = focusSummary.items[0];
                const topHours = top.trackedSeconds / 3600;
                const budgetText =
                  top.project.budgetHours > 0
                    ? `${topHours.toFixed(1)}h / ${top.project.budgetHours}h`
                    : `${formatDecimalHours(top.trackedSeconds)} logged`;
                return (
                  <div
                    onClick={() => onInspectItem?.({ kind: 'project', id: top.project.id })}
                    title="Click to inspect or update priority and deadline"
                    className="px-4 sm:px-6 py-4 bg-slate-50/70 dark:bg-white/[0.025] border-b border-slate-100 dark:border-slate-800/80 flex flex-col sm:flex-row sm:items-center justify-between gap-4 cursor-pointer hover:bg-slate-50 dark:hover:bg-white/[0.04] transition-colors"
                  >
                    <div className="flex items-start gap-3 min-w-0 flex-1">
                      <span
                        className="w-2.5 h-2.5 rounded-[2px] shrink-0 mt-1.5"
                        style={{ backgroundColor: top.project.color }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                          <span className="text-[12px] font-semibold uppercase tracking-wide text-blue-600 dark:text-blue-400">
                            Top Focus
                          </span>
                          <span aria-hidden="true" className="text-slate-300 dark:text-slate-600">
                            ·
                          </span>
                          <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                            {top.project.client || 'Personal'}
                          </span>
                        </div>
                        <p className="text-[15px] font-semibold text-slate-900 dark:text-[#F1F5F9] truncate mt-0.5">
                          {top.project.name}
                        </p>
                        <div className="flex flex-wrap items-center gap-x-2 gap-y-1 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-1 tabular-nums">
                          {top.deadlineMeta && (
                            <span
                              className={`inline-flex items-center gap-1 font-mono font-medium ${
                                top.deadlineMeta.tone === 'overdue'
                                  ? 'text-red-600 dark:text-red-400'
                                  : top.deadlineMeta.tone === 'soon'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-700 dark:text-[#CBD5E1]'
                              }`}
                            >
                              <Calendar className="w-3.5 h-3.5 shrink-0" />
                              <span>
                                Due {top.deadlineMeta.formattedDate} ({top.deadlineMeta.relativeLabel})
                              </span>
                            </span>
                          )}
                          {top.deadlineMeta && (top.isHighPriority || top.openTaskCount > 0) && (
                            <span aria-hidden="true">·</span>
                          )}
                          {top.isHighPriority && (
                            <>
                              <span className="text-red-600 dark:text-red-400 font-medium">
                                High priority
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span>
                            {top.openTaskCount} open {top.openTaskCount === 1 ? 'task' : 'tasks'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{budgetText}</span>
                        </div>
                      </div>
                    </div>

                    <div
                      className="flex flex-wrap items-center gap-2 no-print"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <button
                        type="button"
                        onClick={() => void toggleProjectCompleted(top.project.id, true)}
                        title="Tick project as successfully completed"
                        className="h-9 px-3 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-[#CBD5E1] bg-white dark:bg-slate-900 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 hover:text-emerald-700 dark:hover:text-emerald-300 border border-slate-300 dark:border-slate-700 hover:border-emerald-300 dark:hover:border-emerald-500/40 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <CheckCircle2 className="w-3.5 h-3.5 shrink-0" />
                        <span>Complete</span>
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          onFocusProject
                            ? onFocusProject(top.project.id)
                            : onNavigate('focus')
                        }
                        className="h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
                      >
                        <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                        <span>Focus Now</span>
                      </button>
                    </div>
                  </div>
                );
              })()}

              {/* Up Next Priority & Deadline Projects */}
              {focusSummary.items.length > 1 && (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {(showAllFocusProjects
                    ? focusSummary.items.slice(1)
                    : focusSummary.items.slice(1, 5)
                  ).map((item) => (
                    <div
                      key={item.project.id}
                      onClick={() => onInspectItem?.({ kind: 'project', id: item.project.id })}
                      title="Click to inspect or edit project"
                      className="px-4 sm:px-6 py-3 flex flex-wrap sm:flex-nowrap items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-3 min-w-0 flex-1">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: item.project.color }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-baseline gap-x-2 gap-y-0.5">
                            <p className="text-sm font-medium text-slate-900 dark:text-[#F1F5F9] truncate">
                              {item.project.name}
                            </p>
                            <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                              · {item.project.client || 'Personal'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5 tabular-nums">
                            {item.isHighPriority && (
                              <>
                                <span className="text-red-600 dark:text-red-400 font-medium">
                                  High priority
                                </span>
                                <span aria-hidden="true">·</span>
                              </>
                            )}
                            <span>
                              {item.openTaskCount} open {item.openTaskCount === 1 ? 'task' : 'tasks'}
                            </span>
                            {item.highTaskCount > 0 && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span className="text-amber-600 dark:text-amber-400">
                                  {item.highTaskCount} urgent
                                </span>
                              </>
                            )}
                          </div>
                        </div>
                      </div>

                      <div
                        className="flex items-center gap-3 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        {item.deadlineMeta && (
                          <div className="text-right shrink-0">
                            <p
                              className={`text-[12.5px] font-mono tabular-nums font-medium ${
                                item.deadlineMeta.tone === 'overdue'
                                  ? 'text-red-600 dark:text-red-400'
                                  : item.deadlineMeta.tone === 'soon'
                                    ? 'text-amber-600 dark:text-amber-400'
                                    : 'text-slate-700 dark:text-[#CBD5E1]'
                              }`}
                            >
                              {item.deadlineMeta.formattedDate}
                            </p>
                            <p
                              className={`text-[12px] ${
                                item.deadlineMeta.tone === 'overdue'
                                  ? 'text-red-600/80 dark:text-red-400/80'
                                  : item.deadlineMeta.tone === 'soon'
                                    ? 'text-amber-600/80 dark:text-amber-400/80'
                                    : 'text-slate-500 dark:text-[#94A3B8]'
                              }`}
                            >
                              {item.deadlineMeta.relativeLabel}
                            </p>
                          </div>
                        )}
                        <button
                          type="button"
                          onClick={() => void toggleProjectCompleted(item.project.id, true)}
                          aria-label={`Mark ${item.project.name} complete`}
                          title="Mark project completed"
                          className="p-1.5 text-slate-400 dark:text-[#94A3B8] hover:text-emerald-600 dark:hover:text-emerald-400 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors shrink-0 no-print"
                        >
                          <Circle className="w-4 h-4" />
                        </button>
                        <button
                          type="button"
                          onClick={() =>
                            onFocusProject
                              ? onFocusProject(item.project.id)
                              : onNavigate('focus')
                          }
                          className="h-8 px-2.5 inline-flex items-center gap-1 text-[13px] font-medium text-slate-700 dark:text-[#CBD5E1] hover:text-blue-600 dark:hover:text-blue-400 border border-slate-200 dark:border-slate-700 hover:border-blue-300 dark:hover:border-blue-500/40 rounded-md transition-colors whitespace-nowrap shrink-0 no-print"
                        >
                          <Play className="w-3 h-3 fill-current shrink-0" />
                          <span>Focus</span>
                        </button>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {focusSummary.items.length > 5 && (
                <div className="px-6 py-2.5 border-t border-slate-100 dark:border-slate-800/80 text-center no-print">
                  <button
                    type="button"
                    onClick={() => setShowAllFocusProjects((v) => !v)}
                    className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    {showAllFocusProjects
                      ? 'Show fewer focus projects'
                      : `Show all ${focusSummary.items.length} priority projects`}
                  </button>
                </div>
              )}
            </>
          ) : (
            <div className="px-6 py-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
              <div className="min-w-0">
                <p className="text-sm text-slate-700 dark:text-[#CBD5E1]">
                  No deadlines or high-priority flags set on your running projects yet.
                </p>
                <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                  Click any running project below to set a deadline or mark it High Priority so it stays pinned at the top.
                </p>
                {focusSummary.fallbackRunning.length > 0 && (
                  <div className="flex flex-wrap items-center gap-2 mt-2.5">
                    {focusSummary.fallbackRunning.map((item) => (
                      <button
                        key={item.project.id}
                        type="button"
                        onClick={() => onInspectItem?.({ kind: 'project', id: item.project.id })}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-[12.5px] font-medium text-slate-700 dark:text-[#CBD5E1] bg-slate-50 dark:bg-slate-800/70 hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap"
                      >
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: item.project.color }}
                          aria-hidden="true"
                        />
                        <span>{item.project.name}</span>
                      </button>
                    ))}
                  </div>
                )}
              </div>
              {focusSummary.fallbackRunning[0] && (
                <button
                  type="button"
                  onClick={() =>
                    onFocusProject
                      ? onFocusProject(focusSummary.fallbackRunning[0].project.id)
                      : onNavigate('focus')
                  }
                  className="h-9 px-3.5 inline-flex items-center gap-1.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0 no-print"
                >
                  <Play className="w-3.5 h-3.5 fill-current shrink-0" />
                  <span>Focus Watch</span>
                </button>
              )}
            </div>
          )}
        </section>
      )}

      {/* 4 Clear Summary KPIs: Total, Billable, Non-Billable, Value & Tasks */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4 print-break-avoid">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Total Hours · {periodOptionLabel}
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-[#F1F5F9]">
              {formatHoursMinutes(report.totalSeconds)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
              {formatDecimalHours(report.totalSeconds)}
            </span>
          </div>
          <p className="mt-2.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] tabular-nums">
            {report.sessionCount} {report.sessionCount === 1 ? 'session' : 'sessions'} ·{' '}
            {report.daysActive} active {report.daysActive === 1 ? 'day' : 'days'}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Billable Hours
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-[#F1F5F9]">
              {formatHoursMinutes(report.billableSeconds)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400">
              {report.billablePercent}%
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full transition-all"
              style={{ width: `${report.billablePercent}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Non-Billable Hours
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-[#F1F5F9]">
              {formatHoursMinutes(report.nonBillableSeconds)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
              {nonBillablePercent}%
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-slate-500 dark:bg-slate-400 rounded-full transition-all"
              style={{ width: `${nonBillablePercent}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
            Billable Value
          </p>
          <div className="mt-2 flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-[#F1F5F9]">
              {formatCurrency(report.billableAmount, 0)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
              {report.deepWorkPercent}% deep work
            </span>
          </div>
          <p className="mt-2.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] tabular-nums">
            {report.completedTasks.length} completed · {openTasks.length} open tasks
          </p>
        </div>
      </section>

      {/* Main 2-Column Overview Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Hours Chart + Project Breakdown Table */}
        <div className="lg:col-span-7 min-w-0 space-y-6">
          {/* Hours Chart */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6 print-break-avoid">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#F1F5F9]">
                  {isMonthlyChart ? 'Monthly Hours' : 'Hours Breakdown'}
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                  {report.weekLabel}
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap shrink-0 no-print"
              >
                Full Report
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {report.totalSeconds === 0 ? (
              <div className="h-56 flex flex-col items-center justify-center text-center px-4">
                <p className="text-sm text-slate-500 dark:text-[#94A3B8]">
                  No hours recorded for this selection yet.
                </p>
                {hasActiveFilters && (
                  <button
                    type="button"
                    onClick={handleResetFilters}
                    className="mt-3 text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
                  >
                    Reset filters to This Week
                  </button>
                )}
              </div>
            ) : (
              <div className="h-60 w-full">
                <ResponsiveContainer width="100%" height="100%">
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
                        fontSize: '12.5px',
                      }}
                      labelStyle={{ color: isDark ? '#f1f5f9' : '#0f172a', fontWeight: 600 }}
                      itemStyle={{ color: isDark ? '#cbd5e1' : '#334155' }}
                      formatter={(value, name) => [
                        `${Number(value ?? 0).toFixed(2)}h`,
                        WORK_TYPE_META[String(name) as WorkType]?.shortLabel ?? String(name ?? ''),
                      ]}
                    />
                    {!isMonthlyChart && (
                      <ReferenceLine
                        y={dailyGoalHours}
                        stroke={isDark ? '#64748b' : '#94a3b8'}
                        strokeDasharray="4 4"
                        label={{
                          value: `${dailyGoalHours}h daily goal`,
                          position: 'insideTopRight',
                          fill: isDark ? '#94a3b8' : '#64748b',
                          fontSize: 11,
                        }}
                      />
                    )}
                    <Bar dataKey="deep_work" stackId="a" fill="#2563EB" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="planning" stackId="a" fill="#0D9488" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="meetings" stackId="a" fill="#D97706" radius={[0, 0, 0, 0]} />
                    <Bar dataKey="admin" stackId="a" fill="#64748B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-slate-600 dark:text-[#94A3B8]">
              {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                <span key={key} className="inline-flex items-center gap-2">
                  <span
                    className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                    style={{ backgroundColor: WORK_TYPE_META[key].color }}
                    aria-hidden="true"
                  />
                  {WORK_TYPE_META[key].shortLabel}
                </span>
              ))}
            </div>
          </section>

          {/* Project Breakdown Table (Billable vs Non-Billable vs Value) */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden print-break-avoid">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#F1F5F9]">
                  Hours by Project
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                  Billable vs non-billable split for the selected range
                </p>
              </div>
              <span className="text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                {report.projectAllocations.length}{' '}
                {report.projectAllocations.length === 1 ? 'project' : 'projects'}
              </span>
            </div>

            {report.projectAllocations.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-[#94A3B8]">
                No project hours match these filters. Try widening the date range or switching Billing to All.
              </div>
            ) : (
              <div className="overflow-x-auto max-w-full">
                <table className="w-full text-left border-collapse">
                  <thead>
                    <tr className="border-b border-slate-200 dark:border-slate-800 text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8]">
                      <th className="py-3 px-4 sm:px-6">Project</th>
                      <th className="py-3 px-2.5 sm:px-3 text-right">Billable</th>
                      <th className="py-3 px-2.5 sm:px-3 text-right">Non-Billable</th>
                      <th className="py-3 px-2.5 sm:px-3 text-right">Total</th>
                      <th className="py-3 px-4 sm:px-6 text-right">Value</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100 dark:divide-slate-800/80 text-sm">
                    {report.projectAllocations.map((row) => {
                      const rowNonBillableSecs = Math.max(0, row.seconds - row.billableSeconds);
                      return (
                        <tr
                          key={row.projectId}
                          onClick={() => onInspectItem?.({ kind: 'project', id: row.projectId })}
                          title="Click to inspect project details"
                          className="hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                        >
                          <td className="py-3.5 px-6">
                            <div className="flex items-center gap-2.5 min-w-0">
                              <span
                                className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                                style={{ backgroundColor: row.color }}
                                aria-hidden="true"
                              />
                              <div className="min-w-0">
                                <p className="font-medium text-slate-900 dark:text-[#F1F5F9] truncate">
                                  {row.name}
                                </p>
                                <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate">
                                  {row.client} · {row.sharePercent}%
                                </p>
                              </div>
                            </div>
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                            {row.billableSeconds > 0 ? formatHoursMinutes(row.billableSeconds) : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono tabular-nums text-slate-600 dark:text-[#CBD5E1] whitespace-nowrap">
                            {rowNonBillableSecs > 0 ? formatHoursMinutes(rowNonBillableSecs) : '—'}
                          </td>
                          <td className="py-3.5 px-3 text-right font-mono tabular-nums font-medium text-slate-900 dark:text-[#F1F5F9] whitespace-nowrap">
                            {formatHoursMinutes(row.seconds)}
                          </td>
                          <td className="py-3.5 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-[#F1F5F9] whitespace-nowrap">
                            {row.billableAmount > 0 ? formatCurrency(row.billableAmount, 0) : '—'}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    <tr className="border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/60 text-sm font-semibold">
                      <td className="py-3 px-6 text-slate-900 dark:text-[#F1F5F9]">Total</td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-emerald-700 dark:text-emerald-400 whitespace-nowrap">
                        {formatHoursMinutes(report.billableSeconds)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 dark:text-[#CBD5E1] whitespace-nowrap">
                        {formatHoursMinutes(report.nonBillableSeconds)}
                      </td>
                      <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 dark:text-[#F1F5F9] whitespace-nowrap">
                        {formatHoursMinutes(report.totalSeconds)}
                      </td>
                      <td className="py-3 px-6 text-right font-mono tabular-nums text-slate-900 dark:text-[#F1F5F9] whitespace-nowrap">
                        {formatCurrency(report.billableAmount, 0)}
                      </td>
                    </tr>
                  </tfoot>
                </table>
              </div>
            )}
          </section>
        </div>

        {/* Right: Matching Sessions + Deadlines + Priority Tasks */}
        <div className="lg:col-span-5 min-w-0 space-y-6">
          {/* Matching Sessions */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
              <div className="flex flex-wrap items-center justify-between gap-3">
                <div className="min-w-0">
                  <h2 className="text-base font-semibold text-slate-900 dark:text-[#F1F5F9]">
                    Logged Sessions
                  </h2>
                  <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5 tabular-nums">
                    {sessionViewMode === 'by_todo'
                      ? `${groupedTodoSessions.length} ${groupedTodoSessions.length === 1 ? 'to-do' : 'to-dos'} · ${report.weekEntries.length} ${report.weekEntries.length === 1 ? 'session' : 'sessions'}`
                      : `${report.weekEntries.length} matching ${report.weekEntries.length === 1 ? 'session' : 'sessions'}`}
                  </p>
                </div>
                <div className="flex items-center gap-3 shrink-0 no-print">
                  <button
                    type="button"
                    onClick={() => onOpenManualEntry(null)}
                    className="text-sm font-medium text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F1F5F9] whitespace-nowrap"
                  >
                    Log Hours
                  </button>
                  <button
                    type="button"
                    onClick={() => onNavigate('timer')}
                    className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
                  >
                    All Logs
                    <ArrowRight className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>

              <div
                role="group"
                aria-label="Logged sessions view mode"
                className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800 max-w-full no-print"
              >
                <button
                  type="button"
                  onClick={() => setSessionViewMode('by_todo')}
                  aria-pressed={sessionViewMode === 'by_todo'}
                  className={`h-8 px-2.5 sm:px-3 text-[13px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    sessionViewMode === 'by_todo'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-[#F1F5F9] shadow-xs'
                      : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                  }`}
                >
                  By To-Do (Sum)
                </button>
                <button
                  type="button"
                  onClick={() => setSessionViewMode('instances')}
                  aria-pressed={sessionViewMode === 'instances'}
                  className={`h-8 px-2.5 sm:px-3 text-[13px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    sessionViewMode === 'instances'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-[#F1F5F9] shadow-xs'
                      : 'text-slate-600 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9]'
                  }`}
                >
                  Session Instances
                </button>
              </div>
            </div>

            {report.weekEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-[#94A3B8]">
                No sessions found for the selected filters. Log manual hours or adjust the date range.
              </div>
            ) : sessionViewMode === 'by_todo' ? (
              <>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {displayedTodoGroups.map((group) => {
                    const project = projectMap.get(group.projectId);
                    const billingLabel =
                      group.billableSeconds > 0 && group.nonBillableSeconds > 0
                        ? 'Mixed'
                        : group.billableSeconds > 0
                          ? 'Billable'
                          : 'Non-billable';
                    return (
                      <div
                        key={group.key}
                        onClick={() =>
                          onInspectItem?.(
                            group.taskId
                              ? { kind: 'task', id: group.taskId }
                              : { kind: 'timeEntry', id: group.latestEntryId }
                          )
                        }
                        title={
                          group.taskId
                            ? 'Click to inspect to-do details'
                            : 'Click to inspect latest session details'
                        }
                        className="px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 sm:gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-[#F1F5F9] truncate">
                            {group.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <span
                                className="w-2 h-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: project?.color ?? '#64748B' }}
                                aria-hidden="true"
                              />
                              {project?.name ?? 'Project'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span className="tabular-nums">
                              {group.sessionCount}{' '}
                              {group.sessionCount === 1 ? 'session' : 'sessions'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                billingLabel === 'Billable'
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-[#94A3B8]'
                              }
                            >
                              {billingLabel}
                            </span>
                          </div>
                        </div>
                        <div className="text-right shrink-0">
                          <p className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
                            {formatHoursMinutes(group.totalSeconds)}
                          </p>
                          <p className="font-mono tabular-nums text-[12px] text-slate-500 dark:text-[#94A3B8]">
                            {formatDecimalHours(group.totalSeconds)}
                          </p>
                        </div>
                      </div>
                    );
                  })}
                </div>

                {groupedTodoSessions.length > 8 && (
                  <div className="px-6 py-3 border-t border-slate-100 dark:border-slate-800/80 text-center no-print">
                    <button
                      type="button"
                      onClick={() => setShowAllSessions((v) => !v)}
                      className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {showAllSessions
                        ? 'Show fewer to-dos'
                        : `Show all ${groupedTodoSessions.length} to-dos`}
                    </button>
                  </div>
                )}
              </>
            ) : (
              <>
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {displayedSessions.map((entry) => {
                    const project = projectMap.get(entry.projectId);
                    const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                    return (
                      <div
                        key={entry.id}
                        onClick={() => onInspectItem?.({ kind: 'timeEntry', id: entry.id })}
                        title="Click to inspect, edit, archive, or delete session"
                        className="px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 sm:gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-[#F1F5F9] truncate">
                            {entry.description || linkedTask?.title || 'Working session'}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                            <span className="inline-flex items-center gap-1.5 truncate">
                              <span
                                className="w-2 h-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: project?.color ?? '#64748B' }}
                                aria-hidden="true"
                              />
                              {project?.name ?? 'Project'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                entry.billable
                                  ? 'text-emerald-600 dark:text-emerald-400'
                                  : 'text-slate-500 dark:text-[#94A3B8]'
                              }
                            >
                              {entry.billable ? 'Billable' : 'Non-billable'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span>{formatShortDate(entry.dateKey)}</span>
                          </div>
                        </div>
                        <span className="font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-[#F1F5F9] shrink-0">
                          {formatHoursMinutes(entry.durationSeconds)}
                        </span>
                      </div>
                    );
                  })}
                </div>

                {report.weekEntries.length > 8 && (
                  <div className="px-6 py-3 border-t border-slate-100 dark:border-slate-800/80 text-center no-print">
                    <button
                      type="button"
                      onClick={() => setShowAllSessions((v) => !v)}
                      className="text-sm font-medium text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {showAllSessions
                        ? 'Show fewer sessions'
                        : `Show all ${report.weekEntries.length} sessions`}
                    </button>
                  </div>
                )}
              </>
            )}
          </section>

          {/* Priority Tasks */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 sm:gap-4">
              <div className="min-w-0">
                <h2 className="text-base font-semibold text-slate-900 dark:text-[#F1F5F9]">
                  Open Priority Tasks
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                  Start a timer or click any task to inspect details
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('focus')}
                className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
              >
                Focus Watch
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {openTasks.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-500 dark:text-[#94A3B8] mb-4">
                  All caught up. Add a new task in Focus Watch when ready.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('focus')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-[#F1F5F9] bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add Task
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {openTasks.map((task) => {
                  const project = projectMap.get(task.projectId);
                  const isRunningThisTask = activeTimer?.taskId === task.id;
                  return (
                    <div
                      key={task.id}
                      onClick={() => onInspectItem?.({ kind: 'task', id: task.id })}
                      title="Click to inspect, edit, archive, or delete task"
                      className="px-5 py-3.5 flex items-start justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void setTaskStatus(task.id, 'done');
                          }}
                          aria-label={`Mark ${task.title} complete`}
                          className="mt-0.5 text-slate-400 dark:text-[#94A3B8] hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                        >
                          {task.status === 'done' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Circle className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-[#F1F5F9] leading-snug">
                            {task.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-1">
                            <span className="inline-flex items-center gap-1.5">
                              <span
                                className="w-2 h-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: project?.color ?? '#64748B' }}
                                aria-hidden="true"
                              />
                              {project?.name ?? 'Project'}
                            </span>
                            <span aria-hidden="true">·</span>
                            <span
                              className={
                                task.priority === 'high'
                                  ? 'text-red-600 dark:text-red-400 font-medium'
                                  : task.priority === 'medium'
                                    ? 'text-amber-700 dark:text-amber-400'
                                    : 'text-slate-500 dark:text-[#94A3B8]'
                              }
                            >
                              {task.priority === 'high'
                                ? 'High priority'
                                : task.priority === 'medium'
                                  ? 'Medium'
                                  : 'Low'}
                            </span>
                            {task.dueDate && (
                              <>
                                <span aria-hidden="true">·</span>
                                <span>Due {formatShortDate(task.dueDate)}</span>
                              </>
                            )}
                          </div>
                          <TaskCaptureControls task={task} isActive={isRunningThisTask} />
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartTaskTimer(task);
                        }}
                        disabled={isRunningThisTask}
                        title={
                          isRunningThisTask
                            ? 'Timer running on this task'
                            : 'Start timer for this task'
                        }
                        className={`p-2 rounded-lg transition-colors shrink-0 ${
                          isRunningThisTask
                            ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60'
                            : 'text-slate-400 dark:text-[#94A3B8] hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60'
                        }`}
                        aria-label={`Start timer for ${task.title}`}
                      >
                        <Play className="w-4 h-4 fill-current" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>
      </div>

      {/* Quiet Compact Input Activity Summary Strip */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl px-5 py-4 flex flex-wrap items-center justify-between gap-4">
        <div className="flex flex-wrap items-center gap-x-6 gap-y-2 text-[13px] text-slate-600 dark:text-[#CBD5E1]">
          <span className="font-medium text-slate-900 dark:text-[#F1F5F9]">
            Input Activity
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <MousePointer2 className="w-3.5 h-3.5 text-teal-500" />
            {formatCompactCount(scopedActivity.totalMouseMoves)} moves ({formatCursorDistance(scopedActivity.totalMouseDistancePx)})
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <MousePointerClick className="w-3.5 h-3.5 text-amber-500" />
            {formatCompactCount(scopedActivity.totalMouseClicks)} clicks
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <Keyboard className="w-3.5 h-3.5 text-blue-500" />
            {formatCompactCount(scopedActivity.totalKeyPresses)} keys
          </span>
          <span className="inline-flex items-center gap-1.5 font-mono tabular-nums">
            <Activity className="w-3.5 h-3.5 text-emerald-500" />
            {scopedActivity.activityScorePercent}% active
          </span>
        </div>

        <button
          type="button"
          onClick={() => onNavigate('reports')}
          className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap no-print"
        >
          Detailed Analytics
          <ArrowRight className="w-3.5 h-3.5" />
        </button>
      </section>
    </div>
  );
}
