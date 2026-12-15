import { useEffect, useMemo, useState } from 'react';
import {
  ArrowRight,
  BookOpen,
  CheckCircle2,
  Circle,
  Mail,
  Pause,
  Play,
  Plus,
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
import { buildWeeklyReport, type ReportPeriodMode } from '../lib/analytics';
import {
  formatCurrency,
  formatHoursMinutes,
  formatShortDate,
  formatTimerClock,
  getDeadlineMeta,
} from '../lib/formatters';
import {
  computeWeeklyCapProgress,
  getProjectStalenessInfo,
  resolveClientForProject,
} from '../lib/productivityUtils';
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

const PERIOD_SWITCH_OPTIONS: Array<{ value: ReportPeriodMode; label: string }> = [
  { value: 'today', label: 'Today' },
  { value: 'week', label: 'Week' },
  { value: 'month', label: 'Month' },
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
    pauseTimer,
    resumeTimer,
    stopAndSaveTimer,
    setTaskStatus,
    loadSampleWorkspace,
  } = useWorkspace();

  const [periodMode, setPeriodMode] = useState<ReportPeriodMode>('week');
  const [breakdownTab, setBreakdownTab] = useState<'projects' | 'sessions'>('projects');
  const [seeding, setSeeding] = useState(false);

  const projectMap = useMemo(() => new Map(projects.map((p) => [p.id, p])), [projects]);
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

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

  const report = useMemo(
    () =>
      buildWeeklyReport(new Date(), timeEntries, tasks, projects, settings, {
        periodMode,
        projectId: isAllScope ? 'all' : selectedProjectId,
        clients,
      }),
    [timeEntries, tasks, projects, settings, periodMode, isAllScope, selectedProjectId, clients]
  );

  const openTasks = useMemo(() => {
    const priorityRank = { high: 0, medium: 1, low: 2 };
    return tasks
      .filter((t) => {
        if (t.archived || t.status === 'done') return false;
        if (!isAllScope && t.projectId !== selectedProjectId) return false;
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
  }, [tasks, projectMap, isAllScope, selectedProjectId]);

  // Compact list of active projects with deadlines or high priority (All Projects view only)
  const priorityProjects = useMemo(() => {
    if (!isAllScope) return [];
    const activeRunning = projects.filter(
      (p) => p.status === 'active' && !p.completed && !p.isSystemMisc
    );

    const evaluated = activeRunning
      .map((project) => {
        const deadlineMeta = getDeadlineMeta(project.deadline, false);
        const isHigh = project.priority === 'high';
        let tier = 99;
        if (deadlineMeta?.tone === 'overdue') tier = 0;
        else if (deadlineMeta?.tone === 'soon') tier = 1;
        else if (isHigh) tier = 2;
        else if (deadlineMeta) tier = 3;
        return { project, deadlineMeta, isHigh, tier };
      })
      .filter((item) => item.tier < 99)
      .sort((a, b) => {
        if (a.tier !== b.tier) return a.tier - b.tier;
        if (a.deadlineMeta && b.deadlineMeta) {
          const cmp = a.deadlineMeta.dateKey.localeCompare(b.deadlineMeta.dateKey);
          if (cmp !== 0) return cmp;
        }
        return a.project.name.localeCompare(b.project.name);
      });

    return evaluated.slice(0, 4);
  }, [isAllScope, projects]);

  const dailyGoalHours = settings?.dailyTargetHours ?? 8;

  const scopedDeadlineMeta = scopedProject
    ? getDeadlineMeta(
        scopedProject.deadline,
        scopedProject.status === 'archived' || Boolean(scopedProject.completed)
      )
    : null;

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
        <div className="h-10 w-64 bg-slate-200/70 dark:bg-slate-800 rounded-lg" />
        <div className="h-24 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
        <div className="grid grid-cols-1 lg:grid-cols-12 gap-6">
          <div className="lg:col-span-7 h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
          <div className="lg:col-span-5 h-72 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl" />
        </div>
      </div>
    );
  }

  if (projects.length === 0 && timeEntries.length === 0) {
    return (
      <div className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-10 max-w-xl mx-auto mt-10 text-center">
        <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100 mb-2">
          Your workspace is ready
        </h2>
        <p className="text-sm text-slate-600 dark:text-slate-400 leading-relaxed max-w-md mx-auto mb-7">
          Create your first project to organize tasks and track hours, or load a sample workspace to
          explore.
        </p>
        <div className="flex flex-wrap items-center justify-center gap-3">
          <button
            type="button"
            onClick={() => onNavigate('focus')}
            className="h-10 inline-flex items-center gap-2 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-4 h-4" />
            <span>Create First Project</span>
          </button>
          <button
            type="button"
            disabled={seeding}
            onClick={() => void handleSeed()}
            className="h-10 inline-flex items-center gap-2 px-4 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap disabled:opacity-50"
          >
            <span>{seeding ? 'Loading...' : 'Load Sample Workspace'}</span>
          </button>
        </div>
      </div>
    );
  }

  const recentSessions = report.weekEntries.slice(0, 6);

  return (
    <div className="space-y-6">
      {/* 1. Minimal Header: Title, Quiet Context & Period Switcher */}
      <header className="flex flex-col md:flex-row md:items-center justify-between gap-4">
        <div className="min-w-0">
          {scopedProject ? (
            <button
              type="button"
              onClick={() => onInspectItem?.({ kind: 'project', id: scopedProject.id })}
              title="Inspect project details"
              className="group inline-flex items-center gap-2.5 min-w-0 text-left"
            >
              <span
                className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                style={{ backgroundColor: scopedProject.color }}
                aria-hidden="true"
              />
              <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100 group-hover:text-blue-600 dark:group-hover:text-blue-400 transition-colors truncate">
                {scopedProject.name}
              </h1>
            </button>
          ) : (
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Overview
            </h1>
          )}

          <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[13px] text-slate-500 dark:text-slate-400">
            {scopedProject && (
              <>
                <span className="text-slate-700 dark:text-slate-300">
                  {scopedProject.client || 'Personal'}
                </span>
                <span aria-hidden="true">·</span>
              </>
            )}
            <span>{report.weekLabel}</span>
            {scopedDeadlineMeta && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-mono tabular-nums ${
                    scopedDeadlineMeta.tone === 'overdue'
                      ? 'text-red-600 dark:text-red-400 font-medium'
                      : scopedDeadlineMeta.tone === 'soon'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : ''
                  }`}
                >
                  Due {scopedDeadlineMeta.formattedDate}
                </span>
              </>
            )}
            {scopedWeeklyCap && (
              <>
                <span aria-hidden="true">·</span>
                <span
                  className={`font-mono tabular-nums ${
                    scopedWeeklyCap.tone === 'red'
                      ? 'text-red-600 dark:text-red-400 font-medium'
                      : scopedWeeklyCap.tone === 'amber'
                        ? 'text-amber-600 dark:text-amber-400 font-medium'
                        : ''
                  }`}
                >
                  Cap {scopedWeeklyCap.loggedHours.toFixed(1)}h / {scopedWeeklyCap.capHours}h
                </span>
              </>
            )}
          </div>
        </div>

        <div className="flex flex-wrap items-center gap-2.5 shrink-0 no-print">
          {/* Compact Period Switcher */}
          <div
            role="group"
            aria-label="Overview timeframe"
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-900 border border-slate-200 dark:border-slate-800"
          >
            {PERIOD_SWITCH_OPTIONS.map((opt) => {
              const active = periodMode === opt.value;
              return (
                <button
                  key={opt.value}
                  type="button"
                  onClick={() => setPeriodMode(opt.value)}
                  aria-pressed={active}
                  className={`h-8 px-3 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                    active
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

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
              className="h-9 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200 dark:border-amber-500/30 rounded-lg transition-colors whitespace-nowrap"
            >
              <Mail className="w-3.5 h-3.5 shrink-0" />
              <span>Check-In</span>
            </button>
          )}

          <button
            type="button"
            onClick={onOpenWrapUp}
            className="h-9 px-3 inline-flex items-center gap-1.5 text-[13px] font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-900 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <BookOpen className="w-3.5 h-3.5 text-slate-500 dark:text-slate-400 shrink-0" />
            <span>Wrap-Up</span>
          </button>

          <button
            type="button"
            onClick={() => onOpenManualEntry(null)}
            className="h-9 px-3.5 inline-flex items-center gap-1.5 text-[13px] font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5 shrink-0" />
            <span>Log Hours</span>
          </button>
        </div>
      </header>

      {/* Active Timer Strip (only shown while tracking) */}
      {activeTimer && (
        <section className="bg-white dark:bg-slate-900 border border-blue-200 dark:border-blue-500/35 rounded-xl px-5 py-3.5 flex flex-wrap items-center justify-between gap-3 no-print">
          <div className="min-w-0">
            <p className="text-[12px] text-slate-500 dark:text-slate-400">
              <span className="font-medium text-blue-600 dark:text-blue-400">
                {activeTimer.isPaused ? 'Paused' : 'Tracking'}
              </span>
              <span className="mx-1.5" aria-hidden="true">
                ·
              </span>
              <span>{projectMap.get(activeTimer.projectId)?.name ?? 'General Work'}</span>
            </p>
            <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
              {activeTimer.description || 'Working session'}
            </p>
          </div>
          <div className="flex items-center gap-2.5 shrink-0">
            <span className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100 pr-1">
              {formatTimerClock(elapsedSeconds)}
            </span>
            <button
              type="button"
              onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 hover:bg-slate-50 dark:hover:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
            >
              {activeTimer.isPaused ? (
                <Play className="w-3.5 h-3.5" />
              ) : (
                <Pause className="w-3.5 h-3.5" />
              )}
              <span>{activeTimer.isPaused ? 'Resume' : 'Pause'}</span>
            </button>
            <button
              type="button"
              onClick={() => void stopAndSaveTimer()}
              className="h-8 px-3 inline-flex items-center gap-1.5 text-xs font-medium text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop</span>
            </button>
          </div>
        </section>
      )}

      {/* 2. Unified 4-Metric Summary Strip */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl grid grid-cols-2 lg:grid-cols-4 divide-y lg:divide-y-0 lg:divide-x divide-slate-200/80 dark:divide-slate-800">
        <div className="p-5">
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">Logged Hours</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {formatHoursMinutes(report.totalSeconds)}
          </p>
          <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {report.sessionCount} {report.sessionCount === 1 ? 'session' : 'sessions'} ·{' '}
            {report.daysActive} {report.daysActive === 1 ? 'day' : 'days'}
          </p>
        </div>

        <div className="p-5">
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">Billable</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {formatHoursMinutes(report.billableSeconds)}
          </p>
          <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {report.billablePercent}% of total
          </p>
        </div>

        <div className="p-5">
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">Billable Value</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {formatCurrency(report.billableAmount, 0)}
          </p>
          <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {report.deepWorkPercent}% deep work
          </p>
        </div>

        <div className="p-5">
          <p className="text-[12.5px] text-slate-500 dark:text-slate-400">Completed</p>
          <p className="mt-1 font-mono tabular-nums text-2xl font-semibold text-slate-900 dark:text-slate-100">
            {report.completedTasks.length}
          </p>
          <p className="mt-1 text-[12px] font-mono tabular-nums text-slate-500 dark:text-slate-400">
            {openTasks.length} open {openTasks.length === 1 ? 'task' : 'tasks'}
          </p>
        </div>
      </section>

      {/* 3. Main Minimal 2-Column Workspace */}
      <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
        {/* Left Column: Hours Chart + Projects/Sessions Breakdown */}
        <div className="lg:col-span-7 min-w-0 space-y-6">
          {/* Clean Hours Chart */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-5 sm:p-6">
            <div className="flex items-center justify-between gap-4 mb-4">
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                Hours
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('reports')}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <span>Reports</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {report.totalSeconds === 0 ? (
              <div className="h-52 flex items-center justify-center text-sm text-slate-500 dark:text-slate-400">
                No hours logged for this period yet.
              </div>
            ) : (
              <div className="h-52 w-full">
                <ResponsiveContainer width="100%" height="100%">
                  <BarChart
                    data={report.dailySeries}
                    margin={{ top: 6, right: 6, left: -20, bottom: 0 }}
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
                    />
                    <Bar dataKey="deep_work" stackId="a" fill="#2563EB" />
                    <Bar dataKey="planning" stackId="a" fill="#0D9488" />
                    <Bar dataKey="meetings" stackId="a" fill="#D97706" />
                    <Bar dataKey="admin" stackId="a" fill="#64748B" radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </div>
            )}

            <div className="mt-3.5 pt-3 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2 text-[12px] text-slate-500 dark:text-slate-400">
              <div className="flex flex-wrap items-center gap-x-4 gap-y-1">
                {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                  <span key={key} className="inline-flex items-center gap-1.5">
                    <span
                      className="w-2 h-2 rounded-[2px] shrink-0"
                      style={{ backgroundColor: WORK_TYPE_META[key].color }}
                      aria-hidden="true"
                    />
                    {WORK_TYPE_META[key].shortLabel}
                  </span>
                ))}
              </div>
              <span className="font-mono tabular-nums">{dailyGoalHours}h daily goal</span>
            </div>
          </section>

          {/* Unified Projects / Recent Sessions Card */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <div
                role="tablist"
                aria-label="Breakdown view"
                className="inline-flex items-center p-0.5 rounded-lg bg-slate-100 dark:bg-slate-950 border border-slate-200 dark:border-slate-800"
              >
                <button
                  type="button"
                  role="tab"
                  aria-selected={breakdownTab === 'projects'}
                  onClick={() => setBreakdownTab('projects')}
                  className={`h-7 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    breakdownTab === 'projects'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Projects ({report.projectAllocations.length})
                </button>
                <button
                  type="button"
                  role="tab"
                  aria-selected={breakdownTab === 'sessions'}
                  onClick={() => setBreakdownTab('sessions')}
                  className={`h-7 px-3 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                    breakdownTab === 'sessions'
                      ? 'bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  Recent Sessions ({report.weekEntries.length})
                </button>
              </div>

              <button
                type="button"
                onClick={() => onNavigate(breakdownTab === 'projects' ? 'projects' : 'timer')}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <span>{breakdownTab === 'projects' ? 'All Projects' : 'All Logs'}</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {breakdownTab === 'projects' ? (
              report.projectAllocations.length === 0 ? (
                <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                  No project hours logged for this period.
                </div>
              ) : (
                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {report.projectAllocations.slice(0, 6).map((row) => (
                    <div
                      key={row.projectId}
                      onClick={() => onInspectItem?.({ kind: 'project', id: row.projectId })}
                      className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <div className="flex items-center gap-2.5 min-w-0">
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                          style={{ backgroundColor: row.color }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {row.name}
                          </p>
                          <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                            {row.client} · {row.sharePercent}%
                          </p>
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100">
                          {formatHoursMinutes(row.seconds)}
                        </p>
                        {row.billableAmount > 0 && (
                          <p className="text-[12px] text-slate-500 dark:text-slate-400">
                            {formatCurrency(row.billableAmount, 0)}
                          </p>
                        )}
                      </div>
                    </div>
                  ))}
                </div>
              )
            ) : recentSessions.length === 0 ? (
              <div className="p-8 text-center text-sm text-slate-500 dark:text-slate-400">
                No sessions logged for this period.
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {recentSessions.map((entry) => {
                  const project = projectMap.get(entry.projectId);
                  const linkedTask = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                  return (
                    <div
                      key={entry.id}
                      onClick={() => onInspectItem?.({ kind: 'timeEntry', id: entry.id })}
                      className="px-5 py-3 flex items-center justify-between gap-4 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {entry.description || linkedTask?.title || 'Working session'}
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                          {project?.name ?? 'Project'} · {formatShortDate(entry.dateKey)}
                          {!entry.billable ? ' · Non-billable' : ''}
                        </p>
                      </div>
                      <span className="font-mono tabular-nums text-sm font-medium text-slate-900 dark:text-slate-100 shrink-0">
                        {formatHoursMinutes(entry.durationSeconds)}
                      </span>
                    </div>
                  );
                })}
              </div>
            )}
          </section>
        </div>

        {/* Right Column: Up Next Tasks + Optional Deadlines */}
        <div className="lg:col-span-5 min-w-0 space-y-6">
          {/* Open Tasks */}
          <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
            <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
              <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                Up Next
              </h2>
              <button
                type="button"
                onClick={() => onNavigate('focus')}
                className="inline-flex items-center gap-1 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
              >
                <span>Focus Watch</span>
                <ArrowRight className="w-3.5 h-3.5" />
              </button>
            </div>

            {openTasks.length === 0 ? (
              <div className="p-8 text-center">
                <p className="text-sm text-slate-500 dark:text-slate-400 mb-3">
                  All caught up.
                </p>
                <button
                  type="button"
                  onClick={() => onNavigate('focus')}
                  className="h-8 inline-flex items-center gap-1.5 px-3 text-xs font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add Task</span>
                </button>
              </div>
            ) : (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {openTasks.map((task) => {
                  const project = projectMap.get(task.projectId);
                  const isRunning = activeTimer?.taskId === task.id;
                  return (
                    <div
                      key={task.id}
                      onClick={() => onInspectItem?.({ kind: 'task', id: task.id })}
                      className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                    >
                      <div className="flex items-start gap-3 min-w-0">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            void setTaskStatus(task.id, 'done');
                          }}
                          aria-label={`Mark ${task.title} complete`}
                          className="mt-0.5 text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                        >
                          {task.status === 'done' ? (
                            <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-emerald-400" />
                          ) : (
                            <Circle className="w-4 h-4" />
                          )}
                        </button>
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {task.title}
                          </p>
                          <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate mt-0.5">
                            <span>{project?.name ?? 'Project'}</span>
                            {task.priority === 'high' && (
                              <>
                                <span className="mx-1.5" aria-hidden="true">
                                  ·
                                </span>
                                <span className="text-red-600 dark:text-red-400 font-medium">
                                  High
                                </span>
                              </>
                            )}
                            {task.dueDate && (
                              <>
                                <span className="mx-1.5" aria-hidden="true">
                                  ·
                                </span>
                                <span className="font-mono tabular-nums">
                                  Due {formatShortDate(task.dueDate)}
                                </span>
                              </>
                            )}
                          </p>
                        </div>
                      </div>

                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onStartTaskTimer(task);
                        }}
                        disabled={isRunning}
                        aria-label={`Start timer for ${task.title}`}
                        title={isRunning ? 'Timer running' : 'Start timer'}
                        className={`p-1.5 rounded-lg transition-colors shrink-0 ${
                          isRunning
                            ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/60'
                            : 'text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60'
                        }`}
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                      </button>
                    </div>
                  );
                })}
              </div>
            )}
          </section>

          {/* Compact Upcoming Deadlines (shown only when projects have deadlines or high priority) */}
          {priorityProjects.length > 0 && (
            <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
              <div className="px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3">
                <h2 className="text-[15px] font-semibold text-slate-900 dark:text-slate-100">
                  Deadlines &amp; Priority
                </h2>
                <button
                  type="button"
                  onClick={() => onNavigate('projects')}
                  className="inline-flex items-center gap-1 text-[13px] font-medium text-blue-600 dark:text-blue-400 hover:underline whitespace-nowrap"
                >
                  <span>Projects</span>
                  <ArrowRight className="w-3.5 h-3.5" />
                </button>
              </div>

              <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                {priorityProjects.map(({ project, deadlineMeta, isHigh }) => (
                  <div
                    key={project.id}
                    onClick={() => onInspectItem?.({ kind: 'project', id: project.id })}
                    className="px-5 py-3 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                  >
                    <div className="flex items-center gap-2.5 min-w-0">
                      <span
                        className="w-2 h-2 rounded-[2px] shrink-0"
                        style={{ backgroundColor: project.color }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                          {project.name}
                        </p>
                        <p className="text-[12px] text-slate-500 dark:text-slate-400 truncate">
                          {project.client || 'Personal'}
                          {isHigh && (
                            <>
                              <span className="mx-1.5" aria-hidden="true">
                                ·
                              </span>
                              <span className="text-red-600 dark:text-red-400 font-medium">
                                High priority
                              </span>
                            </>
                          )}
                        </p>
                      </div>
                    </div>

                    <div
                      className="flex items-center gap-2.5 shrink-0"
                      onClick={(e) => e.stopPropagation()}
                    >
                      {deadlineMeta && (
                        <span
                          className={`text-[12px] font-mono tabular-nums whitespace-nowrap ${
                            deadlineMeta.tone === 'overdue'
                              ? 'text-red-600 dark:text-red-400 font-medium'
                              : deadlineMeta.tone === 'soon'
                                ? 'text-amber-600 dark:text-amber-400 font-medium'
                                : 'text-slate-500 dark:text-slate-400'
                          }`}
                        >
                          {deadlineMeta.relativeLabel}
                        </span>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          onFocusProject ? onFocusProject(project.id) : onNavigate('focus')
                        }
                        aria-label={`Focus on ${project.name}`}
                        title="Focus on project"
                        className="p-1.5 rounded-lg text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/60 transition-colors shrink-0"
                      >
                        <Play className="w-3.5 h-3.5 fill-current" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>
            </section>
          )}
        </div>
      </div>
    </div>
  );
}
