import { useEffect, useMemo, useState } from 'react';
import {
  Activity,
  ArrowRight,
  BookOpen,
  Calendar,
  CheckCircle2,
  Circle,
  Keyboard,
  Mail,
  MousePointer2,
  MousePointerClick,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Square,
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
  buildWeeklyReport,
  getWeekBounds,
  projectMatchesClient,
  type ReportPeriodMode,
} from '../lib/analytics';
import {
  formatCompactCount,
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
import {
  FIELD_LIMITS,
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
  onOpenManualEntry: (entry?: TimeEntry | null) => void;
  onStartTaskTimer: (task: Task) => void;
  onOpenWrapUp: () => void;
  onDraftCheckIn: (req: Omit<CheckInDraftRequest, 'nonce'>) => void;
  onInspectItem?: (item: InspectableEntity) => void;
}

export function OverviewView({
  selectedProjectId,
  onNavigate,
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
    startTimer,
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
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

  // All-scope dynamic filters (Client, Project, Date Range)
  const [clientFilter, setClientFilter] = useState<string>('all');
  const [projectFilter, setProjectFilter] = useState<string>('all');
  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('week');
  const [customStart, setCustomStart] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(() =>
    getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );

  const [quickProjectId, setQuickProjectId] = useState('');
  const [quickDesc, setQuickDesc] = useState('');
  const [quickWorkType, setQuickWorkType] = useState<WorkType>('deep_work');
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

  const effectiveClientId = isAllScope ? clientFilter : 'all';
  const effectiveProjectId = isAllScope ? projectFilter : selectedProjectId;
  const effectivePeriodMode: ReportPeriodMode = isAllScope ? periodMode : 'week';

  const resolvedQuickProjectId =
    (!isAllScope ? selectedProjectId : '') ||
    (projectFilter !== 'all' ? projectFilter : '') ||
    quickProjectId ||
    activeProjects[0]?.id ||
    '';

  const matchesScope = (projId: string) => {
    if (effectiveProjectId !== 'all') return projId === effectiveProjectId;
    if (effectiveClientId !== 'all') {
      return projectMatchesClient(projectMap.get(projId), effectiveClientId, clients);
    }
    return true;
  };

  const todayKey = toDateKey(new Date());
  const todaySeconds = useMemo(
    () =>
      timeEntries
        .filter((e) => !e.archived && e.dateKey === todayKey && matchesScope(e.projectId))
        .reduce((sum, e) => sum + e.durationSeconds, 0),
    [timeEntries, todayKey, effectiveProjectId, effectiveClientId, projectMap, clients]
  );

  const weekReport = useMemo(
    () =>
      buildWeeklyReport(new Date(), timeEntries, tasks, projects, settings, {
        periodMode: effectivePeriodMode,
        customStart,
        customEnd,
        clientId: effectiveClientId,
        projectId: effectiveProjectId,
        clients,
      }),
    [
      timeEntries,
      tasks,
      projects,
      settings,
      effectivePeriodMode,
      customStart,
      customEnd,
      effectiveClientId,
      effectiveProjectId,
      clients,
    ]
  );

  const includeLiveActivityInScope = Boolean(
    activeTimer &&
      matchesScope(activeTimer.projectId) &&
      (effectivePeriodMode === 'all' ||
        (todayKey >= weekReport.weekStart && todayKey <= weekReport.weekEnd))
  );

  const scopedActivity = useMemo(() => {
    const base = weekReport.activitySummary;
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
  }, [weekReport.activitySummary, includeLiveActivityInScope, liveActivity, elapsedSeconds]);

  const openTasks = useMemo(() => {
    const priorityRank = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((t) => {
        if (t.archived || t.status === 'done') return false;
        if (!matchesScope(t.projectId)) return false;
        if (isAllScope && projectMap.get(t.projectId)?.status === 'archived') return false;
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

  const recentEntries = useMemo(
    () =>
      timeEntries
        .filter((e) => {
          if (e.archived) return false;
          if (!matchesScope(e.projectId)) return false;
          if (effectivePeriodMode !== 'all') {
            return e.dateKey >= weekReport.weekStart && e.dateKey <= weekReport.weekEnd;
          }
          return true;
        })
        .slice(0, 6),
    [
      timeEntries,
      effectiveProjectId,
      effectiveClientId,
      effectivePeriodMode,
      weekReport.weekStart,
      weekReport.weekEnd,
      projectMap,
      clients,
    ]
  );

  const upcomingProjectDeadlines = useMemo(() => {
    if (!isAllScope) return [];
    return activeProjects
      .filter((p) => Boolean(p.deadline) && matchesScope(p.id))
      .map((p) => ({
        project: p,
        meta: getDeadlineMeta(p.deadline, false),
      }))
      .filter(
        (item): item is { project: (typeof activeProjects)[number]; meta: NonNullable<ReturnType<typeof getDeadlineMeta>> } =>
          item.meta !== null
      )
      .sort((a, b) => a.meta.dateKey.localeCompare(b.meta.dateKey));
  }, [isAllScope, activeProjects, effectiveProjectId, effectiveClientId, projectMap, clients]);

  const hasAllFilters =
    isAllScope &&
    (clientFilter !== 'all' || projectFilter !== 'all' || periodMode !== 'week');

  const dailyGoalHours = settings?.dailyTargetHours ?? 8;
  const todayPercent = Math.min(
    100,
    Math.round((todaySeconds / (dailyGoalHours * 3600)) * 100)
  );

  const handleQuickStart = async () => {
    await startTimer({
      projectId: resolvedQuickProjectId,
      taskId: '',
      description: quickDesc.trim() || 'Focused working session',
      workType: quickWorkType,
      billable: true,
      mode: 'stopwatch',
    });
    setQuickDesc('');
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
        <div className="h-20 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
        <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
          {[1, 2, 3, 4].map((n) => (
            <div key={n} className="h-28 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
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
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-2">
          Your workspace is ready
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-[1.55] max-w-md mx-auto mb-8">
          Create your first project to organize tasks and start logging hours, or load a sample 2-week workspace to preview live timers and automated weekly productivity reports.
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
            className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            {seeding ? 'Populating Workspace...' : 'Load Sample Workspace'}
          </button>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-6">
      {/* Scope Header or All-Projects Filter Bar */}
      {isAllScope ? (
        <section className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Overview
            </h1>
            <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
              {weekReport.weekLabel}
            </p>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <select
              aria-label="Filter overview by client"
              value={clientFilter}
              onChange={(e) => setClientFilter(e.target.value)}
              className="h-8 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Clients ({activeClients.length})</option>
              {activeClients.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter overview by project"
              value={projectFilter}
              onChange={(e) => setProjectFilter(e.target.value)}
              className="h-8 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-500"
            >
              <option value="all">All Projects ({availableFilterProjects.length})</option>
              {availableFilterProjects.map((p) => (
                <option key={p.id} value={p.id}>
                  {clientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                  {p.name}
                </option>
              ))}
            </select>

            <select
              aria-label="Filter overview by date range"
              value={periodMode}
              onChange={(e) => setPeriodMode(e.target.value as ReportPeriodMode)}
              className="h-8 px-2.5 text-sm bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg focus:outline-none focus:border-blue-500"
            >
              <option value="week">This Week</option>
              <option value="month">This Month</option>
              <option value="all">All Time</option>
              <option value="custom">Custom Range</option>
            </select>

            {periodMode === 'custom' && (
              <div className="inline-flex items-center gap-1.5">
                <input
                  type="date"
                  aria-label="Overview start date"
                  value={customStart}
                  onChange={(e) => setCustomStart(e.target.value)}
                  className="h-8 px-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
                <span className="text-[12.5px] text-slate-400">to</span>
                <input
                  type="date"
                  aria-label="Overview end date"
                  value={customEnd}
                  onChange={(e) => setCustomEnd(e.target.value)}
                  className="h-8 px-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-800 rounded-lg"
                />
              </div>
            )}

            {hasAllFilters && (
              <button
                type="button"
                onClick={() => {
                  setClientFilter('all');
                  setProjectFilter('all');
                  setPeriodMode('week');
                }}
                className="inline-flex items-center gap-1 px-2 h-8 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300"
              >
                <RotateCcw className="w-3 h-3" />
                <span>Reset</span>
              </button>
            )}

            <button
              type="button"
              onClick={onOpenWrapUp}
              className="h-8 px-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg transition-colors whitespace-nowrap"
            >
              <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
              <span>Daily Wrap-Up</span>
            </button>
          </div>
        </section>
      ) : (
        scopedProject && (() => {
          const deadlineMeta = getDeadlineMeta(
            scopedProject.deadline,
            scopedProject.status === 'archived'
          );
          return (
            <section className="flex flex-wrap items-center justify-between gap-3">
              <button
                type="button"
                onClick={() => onInspectItem?.({ kind: 'project', id: scopedProject.id })}
                title="Click to inspect, edit, archive, or delete project"
                className="group flex items-center gap-2.5 min-w-0 text-left"
              >
                <span
                  className="w-2.5 h-2.5 rounded-full shrink-0"
                  style={{ backgroundColor: scopedProject.color }}
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <h1 className="text-xl font-semibold tracking-tight text-slate-900 dark:text-[#F1F5F9] group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                    {scopedProject.name}
                  </h1>
                  <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
                    {scopedProject.client || 'Personal'} · {weekReport.weekLabel}
                  </p>
                </div>
              </button>

              <div className="flex flex-wrap items-center gap-3 shrink-0">
                {scopedWeeklyCap && (
                  <div
                    className="inline-flex items-center gap-2 px-2.5 py-1 rounded-lg bg-slate-50 dark:bg-slate-900 border border-slate-200/80 dark:border-slate-800"
                    title={`Weekly cap: ${scopedWeeklyCap.loggedHours.toFixed(1)}h / ${scopedWeeklyCap.capHours}h`}
                  >
                    <span
                      className={`font-mono tabular-nums text-[12.5px] font-medium ${
                        scopedWeeklyCap.tone === 'red'
                          ? 'text-red-600 dark:text-red-400'
                          : scopedWeeklyCap.tone === 'amber'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-100'
                      }`}
                    >
                      {scopedWeeklyCap.loggedHours.toFixed(1)}h / {scopedWeeklyCap.capHours}h
                    </span>
                    <span className="w-16 h-1.5 rounded-full bg-slate-200 dark:bg-slate-800 overflow-hidden shrink-0">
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

                {scopedStaleness?.isStale && (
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
                    className="h-8 px-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200/80 dark:border-amber-500/25 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Mail className="w-3.5 h-3.5 shrink-0" />
                    <span>Draft Check-In</span>
                  </button>
                )}

                {deadlineMeta && (
                  <div
                    className={`inline-flex items-center gap-1.5 text-[12.5px] font-medium shrink-0 ${
                      deadlineMeta.tone === 'overdue'
                        ? 'text-red-600 dark:text-red-400'
                        : deadlineMeta.tone === 'soon'
                          ? 'text-amber-600 dark:text-amber-400'
                          : deadlineMeta.tone === 'archived'
                            ? 'text-slate-400 dark:text-slate-400'
                            : 'text-slate-600 dark:text-slate-300'
                    }`}
                  >
                    <Calendar className="w-3.5 h-3.5 shrink-0" />
                    <span className="font-mono tabular-nums">
                      Due {deadlineMeta.formattedDate}
                    </span>
                    <span className="opacity-80">({deadlineMeta.relativeLabel})</span>
                  </div>
                )}

                <button
                  type="button"
                  onClick={onOpenWrapUp}
                  className="h-8 px-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-200 dark:border-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                  <span>Daily Wrap-Up</span>
                </button>
              </div>
            </section>
          );
        })()
      )}

      {/* Quick Focus Timer Strip */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        {activeTimer ? (
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-4">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2 text-[12.5px] text-slate-500 dark:text-slate-400 mb-1">
                <span className="font-medium text-blue-700 dark:text-blue-400">
                  {activeTimer.isPaused ? 'Paused Session' : 'Tracking Live'}
                </span>
                {activeTimer.autoPausedIdle && (
                  <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[12.5px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                    <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                    <span>Auto-Paused · Idle</span>
                  </span>
                )}
                <span aria-hidden="true">·</span>
                <span>{projectMap.get(activeTimer.projectId)?.name ?? 'General Work'}</span>
                <span aria-hidden="true">·</span>
                <span>{WORK_TYPE_META[activeTimer.workType].shortLabel}</span>
              </div>
              <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                {activeTimer.description || 'Focused working session'}
              </p>
            </div>

            <div className="flex items-center gap-3 shrink-0">
              <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100 tracking-tight pr-2">
                {formatTimerClock(elapsedSeconds)}
              </span>
              <button
                type="button"
                onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
              >
                {activeTimer.isPaused ? <Play className="w-4 h-4" /> : <Pause className="w-4 h-4" />}
                {activeTimer.isPaused ? 'Resume' : 'Pause'}
              </button>
              <button
                type="button"
                onClick={() => void stopAndSaveTimer()}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
              >
                <Square className="w-3.5 h-3.5 fill-current" />
                Stop &amp; Save
              </button>
            </div>
          </div>
        ) : (
          <div className="flex flex-col lg:flex-row lg:items-center gap-3">
            <input
              type="text"
              maxLength={FIELD_LIMITS.ENTRY_DESCRIPTION_MAX}
              value={quickDesc}
              onChange={(e) => setQuickDesc(e.target.value)}
              placeholder={
                scopedProject
                  ? `What are you working on for ${scopedProject.name}?`
                  : 'What are you working on right now?'
              }
              className="flex-1 min-h-[40px] px-3.5 py-2 text-sm bg-slate-50 dark:bg-slate-800/80 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-200 dark:border-slate-700 rounded-lg focus:bg-white dark:focus:bg-slate-800 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
            <div className="flex flex-wrap sm:flex-nowrap items-center gap-2.5 shrink-0">
              {isAllScope && (
                <select
                  aria-label="Select project for quick timer"
                  value={resolvedQuickProjectId}
                  onChange={(e) => setQuickProjectId(e.target.value)}
                  className="min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 max-w-[190px]"
                >
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}
              <select
                aria-label="Select work category"
                value={quickWorkType}
                onChange={(e) => setQuickWorkType(e.target.value as WorkType)}
                className="min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                {(Object.keys(WORK_TYPE_META) as WorkType[]).map((wt) => (
                  <option key={wt} value={wt}>
                    {WORK_TYPE_META[wt].shortLabel}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => void handleQuickStart()}
                className="min-h-[40px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap shrink-0"
              >
                <Play className="w-4 h-4 fill-current" />
                Start Timer
              </button>
            </div>
          </div>
        )}
      </section>

      {/* 4-column Tabular KPI Strip */}
      <section className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-2">Logged Today</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {formatHoursMinutes(todaySeconds)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              / {dailyGoalHours}h goal
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-blue-600 dark:bg-blue-500 rounded-full transition-all"
              style={{ width: `${todayPercent}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            {effectivePeriodMode === 'week'
              ? 'This Week'
              : effectivePeriodMode === 'month'
              ? 'This Month'
              : effectivePeriodMode === 'custom'
              ? 'Selected Range'
              : 'All Time'}
          </p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {formatDecimalHours(weekReport.totalSeconds)}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {effectivePeriodMode === 'week' && !scopedProject && !hasAllFilters
                ? `${weekReport.targetAttainmentPercent}% of ${weekReport.targetHours}h`
                : `${weekReport.sessionCount} ${weekReport.sessionCount === 1 ? 'session' : 'sessions'}`}
            </span>
          </div>
          <div className="mt-3 h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
            <div
              className="h-full bg-slate-900 dark:bg-slate-200 rounded-full transition-all"
              style={{ width: `${Math.min(100, weekReport.targetAttainmentPercent)}%` }}
            />
          </div>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-2">Deep Work Share</p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {weekReport.deepWorkPercent}%
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {formatHoursMinutes(weekReport.deepWorkSeconds)}
            </span>
          </div>
          <p className="mt-2.5 text-[12.5px] text-slate-500 dark:text-slate-400">
            Avg block {formatHoursMinutes(weekReport.avgSessionSeconds)}
          </p>
        </div>

        <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
          <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-2">
            Tasks Completed
          </p>
          <div className="flex items-baseline justify-between gap-2">
            <span className="font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
              {weekReport.completedTasks.length}
            </span>
            <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
              {openTasks.length} open
            </span>
          </div>
          <p className="mt-2.5 text-[12.5px] text-slate-500 dark:text-slate-400">
            {scopedProject
              ? `In ${scopedProject.name}`
              : `Across ${activeProjects.length} active ${activeProjects.length === 1 ? 'project' : 'projects'}`}
          </p>
        </div>
      </section>

      {/* Input Activity Analytics Summary */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5">
        <div className="flex flex-wrap items-center justify-between gap-2 mb-4">
          <div className="flex items-center gap-2 min-w-0">
            <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Input Activity
            </h2>
            <span className="text-[12.5px] text-slate-400 dark:text-slate-400">·</span>
            <span className="text-[12.5px] text-slate-500 dark:text-slate-400 truncate">
              {weekReport.weekLabel}
            </span>
            {includeLiveActivityInScope && activeTimer && !activeTimer.isPaused && (
              <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-blue-600 dark:text-blue-400 ml-1">
                <span className="w-1.5 h-1.5 rounded-full bg-blue-600 dark:bg-blue-400 animate-pulse" />
                Live
              </span>
            )}
          </div>
          <button
            type="button"
            onClick={() => onNavigate('reports')}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
          >
            Input Analytics
            <ArrowRight className="w-3.5 h-3.5" />
          </button>
        </div>

        <div className="grid grid-cols-2 lg:grid-cols-4 gap-4">
          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-[12.5px] text-slate-500 dark:text-slate-400">
              <MousePointer2 className="w-3.5 h-3.5 text-teal-600 dark:text-teal-400" />
              <span>Mouse Movements</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
                {formatCompactCount(scopedActivity.totalMouseMoves)}
              </span>
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {formatCursorDistance(scopedActivity.totalMouseDistancePx)}
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400 font-mono tabular-nums">
              {scopedActivity.avgMovesPerMin}/min avg
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-[12.5px] text-slate-500 dark:text-slate-400">
              <MousePointerClick className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400" />
              <span>Mouse Clicks</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
                {formatCompactCount(scopedActivity.totalMouseClicks)}
              </span>
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {scopedActivity.avgClicksPerMin}/min
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">
              Across {scopedActivity.sessionsWithActivity}{' '}
              {scopedActivity.sessionsWithActivity === 1 ? 'session' : 'sessions'}
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-[12.5px] text-slate-500 dark:text-slate-400">
              <Keyboard className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400" />
              <span>Keyboard Presses</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
                {formatCompactCount(scopedActivity.totalKeyPresses)}
              </span>
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {scopedActivity.avgKeysPerMin}/min
              </span>
            </div>
            <p className="mt-1 text-[12.5px] text-slate-500 dark:text-slate-400">
              Key counts only (private)
            </p>
          </div>

          <div className="rounded-lg bg-slate-50/80 dark:bg-slate-800/40 border border-slate-100 dark:border-slate-800 p-3.5">
            <div className="flex items-center gap-1.5 text-[12.5px] text-slate-500 dark:text-slate-400">
              <Activity className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400" />
              <span>Active Input Rate</span>
            </div>
            <div className="mt-1.5 flex items-baseline justify-between gap-2">
              <span className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
                {scopedActivity.activityScorePercent}%
              </span>
              <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                {formatHoursMinutes(scopedActivity.trackedActiveSeconds)}
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full bg-slate-200/80 dark:bg-slate-700/80 rounded-full overflow-hidden">
              <div
                className="h-full bg-emerald-600 dark:bg-emerald-500 rounded-full transition-all"
                style={{ width: `${scopedActivity.activityScorePercent}%` }}
              />
            </div>
          </div>
        </div>
      </section>

      {/* Main 2-column Dashboard Grid */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left: Weekly Pace Chart + Recent Logs */}
        <div className="lg:col-span-7 space-y-6">
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-6">
            <div className="flex items-center justify-between gap-4 mb-5">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Weekly Working Hours
                </h2>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">{weekReport.weekLabel}</p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
              >
                Full Weekly Report
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            <div className="h-60 w-full">
              <ResponsiveContainer width="100%" height="100%">
                <BarChart
                  data={weekReport.dailySeries}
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
                    y={dailyGoalHours}
                    stroke={isDark ? '#64748b' : '#94a3b8'}
                    strokeDasharray="4 4"
                    label={{
                      value: `${dailyGoalHours}h target`,
                      position: 'insideTopRight',
                      fill: isDark ? '#94a3b8' : '#64748b',
                      fontSize: 11,
                    }}
                  />
                  <Bar dataKey="deep_work" stackId="a" fill="#2563EB" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="planning" stackId="a" fill="#0D9488" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="meetings" stackId="a" fill="#D97706" radius={[0, 0, 0, 0]} />
                  <Bar dataKey="admin" stackId="a" fill="#64748B" radius={[4, 4, 0, 0]} />
                </BarChart>
              </ResponsiveContainer>
            </div>

            <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-x-5 gap-y-2 text-[12.5px] text-slate-600 dark:text-slate-400">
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

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Recent Sessions</h2>
              <div className="flex items-center gap-4">
                <button
                  type="button"
                  onClick={() => onOpenManualEntry(null)}
                  className="text-sm font-medium text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 whitespace-nowrap"
                >
                  Log Manual Hours
                </button>
                <button
                  type="button"
                  onClick={() => onNavigate('timer')}
                  className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
                >
                  View All
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            {recentEntries.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No sessions recorded yet. Start the timer above or log manual hours.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {recentEntries.map((entry) => {
                  const project = projectMap.get(entry.projectId);
                  return (
                    <div
                      key={entry.id}
                      onClick={() => onInspectItem?.({ kind: 'timeEntry', id: entry.id })}
                      title="Click to inspect, edit, archive, or delete session"
                      className="group px-6 py-3.5 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-[#F1F5F9] truncate">
                          {entry.description || 'Working session'}
                        </p>
                        <div className="flex items-center gap-2 text-[12.5px] text-slate-500 dark:text-[#94A3B8] mt-0.5">
                          <span className="inline-flex items-center gap-1.5 truncate">
                            <span
                              className="w-2 h-2 rounded-[2px] shrink-0"
                              style={{ backgroundColor: project?.color ?? '#64748B' }}
                              aria-hidden="true"
                            />
                            {project?.name ?? 'Project'}
                          </span>
                          <span aria-hidden="true">·</span>
                          <span>{WORK_TYPE_META[entry.workType].shortLabel}</span>
                          <span aria-hidden="true">·</span>
                          <span>{formatShortDate(entry.dateKey)}</span>
                        </div>
                      </div>
                      <div className="flex items-center gap-2 shrink-0">
                        <span className="font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-[#F1F5F9]">
                          {formatHoursMinutes(entry.durationSeconds)}
                        </span>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right: Upcoming Project Deadlines (if any) + Priority Project Tasks Queue */}
        <div className="lg:col-span-5 space-y-6">
          {upcomingProjectDeadlines.length > 0 && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-6 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <div className="flex items-center gap-2">
                  <Calendar className="w-4 h-4 text-slate-400 dark:text-slate-400" />
                  <h2 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
                    Project Deadlines
                  </h2>
                </div>
                <span className="text-[12.5px] font-mono tabular-nums text-slate-400 dark:text-slate-400">
                  {upcomingProjectDeadlines.length}
                </span>
              </div>
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {upcomingProjectDeadlines.map(({ project, meta }) => (
                  <div
                    key={project.id}
                    onClick={() => onInspectItem?.({ kind: 'project', id: project.id })}
                    title="Click to inspect project details"
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/50 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-full shrink-0"
                        style={{ backgroundColor: project.color }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {project.name}
                        </p>
                        {project.client && (
                          <p className="text-[12.5px] text-slate-500 dark:text-slate-400 truncate">
                            {project.client}
                          </p>
                        )}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <p
                        className={`text-[12.5px] font-mono tabular-nums font-medium ${
                          meta.tone === 'overdue'
                            ? 'text-red-600 dark:text-red-400'
                            : meta.tone === 'soon'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-700 dark:text-slate-100'
                        }`}
                      >
                        {meta.formattedDate}
                      </p>
                      <p
                        className={`text-[12.5px] ${
                          meta.tone === 'overdue'
                            ? 'text-red-600/80 dark:text-red-400/80'
                            : meta.tone === 'soon'
                              ? 'text-amber-600/80 dark:text-amber-400/80'
                              : 'text-slate-400 dark:text-slate-400'
                        }`}
                      >
                        {meta.relativeLabel}
                      </p>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}

          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-6 py-4 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-4">
              <div>
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">Priority Tasks</h2>
                <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                  Start a live timer directly from any task
                </p>
              </div>
              <button
                type="button"
                onClick={() => onNavigate('focus')}
                className="inline-flex items-center gap-1 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap shrink-0"
              >
                Open Workspace
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {openTasks.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
                  All caught up. Add a new task in Focus Watch.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('focus')}
                  className="inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-700 rounded-lg whitespace-nowrap"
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
                          className="mt-0.5 text-slate-400 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                        >
                          {task.status === 'done' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Circle className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 leading-snug">
                            {task.title}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-slate-400 mt-1">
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
                                    : 'text-slate-500 dark:text-slate-400'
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
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartTaskTimer(task);
                        }}
                        disabled={isRunningThisTask}
                        title={isRunningThisTask ? 'Timer running on this task' : 'Start timer for this task'}
                        className={`p-2 rounded-lg transition-colors shrink-0 ${
                          isRunningThisTask
                            ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60'
                            : 'text-slate-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60'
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
    </div>
  );
}
