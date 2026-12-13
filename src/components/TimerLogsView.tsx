import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  Pause,
  Play,
  Plus,
  RotateCcw,
  Search,
  Square,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  getMonthBounds,
  getWeekBounds,
  projectMatchesClient,
} from '../lib/analytics';
import {
  formatCompactCount,
  formatDayHeading,
  formatHoursMinutes,
  formatTimeRange,
  formatTimerClock,
  toDateKey,
} from '../lib/formatters';
import {
  FIELD_LIMITS,
  WORK_TYPE_META,
  type InspectableEntity,
  type TimeEntry,
  type TimerMode,
  type WorkType,
} from '../types/models';
import { PaginationBar } from './PaginationBar';

const LOGS_PAGE_SIZE = 30;

type LogDateRange = 'all' | 'today' | 'week' | 'month' | 'custom';

interface TimerLogsViewProps {
  selectedProjectId: string | 'all';
  onOpenManualEntry: (entry: TimeEntry | null) => void;
  onInspectItem?: (item: InspectableEntity) => void;
}

const TIMER_MODES: Array<{ id: TimerMode; label: string; targetSeconds: number | null }> = [
  { id: 'stopwatch', label: 'Stopwatch', targetSeconds: null },
  { id: 'focus_25', label: '25m Focus', targetSeconds: 25 * 60 },
  { id: 'focus_50', label: '50m Deep Focus', targetSeconds: 50 * 60 },
];

export function TimerLogsView({
  selectedProjectId,
  onOpenManualEntry,
  onInspectItem,
}: TimerLogsViewProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    startTimer,
    pauseTimer,
    resumeTimer,
    updateLiveTimer,
    stopAndSaveTimer,
    discardTimer,
  } = useWorkspace();

  const isAllScope = selectedProjectId === 'all';

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );
  const taskMap = useMemo(() => new Map(tasks.map((t) => [t.id, t])), [tasks]);

  const scopedProject = !isAllScope ? projectMap.get(selectedProjectId) ?? null : null;

  // Draft timer fields when idle
  const [draftProjectId, setDraftProjectId] = useState('');
  const [draftTaskId, setDraftTaskId] = useState('');
  const [draftDesc, setDraftDesc] = useState('');
  const [liveDescDraft, setLiveDescDraft] = useState<string | null>(null);
  const [draftWorkType, setDraftWorkType] = useState<WorkType>('deep_work');
  const [draftBillable, setDraftBillable] = useState(true);
  const [draftMode, setDraftMode] = useState<TimerMode>('stopwatch');

  // Filters for time log table
  const [searchQuery, setSearchQuery] = useState('');
  const [filterClient, setFilterClient] = useState('all');
  const [filterProject, setFilterProject] = useState('all');
  const [filterCategory, setFilterCategory] = useState<'all' | WorkType>('all');
  const [dateRange, setDateRange] = useState<LogDateRange>('all');
  const [customStart, setCustomStart] = useState<string>(
    () => getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').startKey
  );
  const [customEnd, setCustomEnd] = useState<string>(
    () => getWeekBounds(new Date(), settings?.workweekStart ?? 'monday').endKey
  );
  const [showArchived, setShowArchived] = useState(false);
  const [logsPage, setLogsPage] = useState(1);

  const hasUnassignedClientProjects = useMemo(
    () => projects.some((p) => projectMatchesClient(p, '__unassigned__', clients)),
    [projects, clients]
  );

  const availableFilterProjects = useMemo(() => {
    if (filterClient === 'all') return projects;
    return projects.filter((p) => projectMatchesClient(p, filterClient, clients));
  }, [projects, filterClient, clients]);

  useEffect(() => {
    if (
      filterProject !== 'all' &&
      !availableFilterProjects.some((p) => p.id === filterProject)
    ) {
      setFilterProject('all');
    }
  }, [availableFilterProjects, filterProject]);

  // Clear draft task when sidebar project scope changes
  useEffect(() => {
    setDraftTaskId('');
  }, [selectedProjectId]);

  const currentProjectId = activeTimer
    ? activeTimer.projectId
    : !isAllScope
      ? selectedProjectId
      : draftProjectId || activeProjects[0]?.id || '';
  const currentTaskId = activeTimer ? activeTimer.taskId : draftTaskId;
  const currentDesc = activeTimer
    ? liveDescDraft ?? activeTimer.description
    : draftDesc;
  const currentWorkType = activeTimer ? activeTimer.workType : draftWorkType;
  const currentBillable = activeTimer ? activeTimer.billable : draftBillable;
  const currentMode = activeTimer ? activeTimer.mode : draftMode;

  const projectTasks = useMemo(
    () => tasks.filter((t) => t.projectId === currentProjectId && t.status !== 'done'),
    [tasks, currentProjectId]
  );

  const activeModeConfig = TIMER_MODES.find((m) => m.id === currentMode) ?? TIMER_MODES[0];
  const focusTargetSeconds = activeModeConfig.targetSeconds;
  const focusProgressPercent =
    focusTargetSeconds && activeTimer
      ? Math.min(100, Math.round((elapsedSeconds / focusTargetSeconds) * 100))
      : 0;
  const remainingFocusSeconds =
    focusTargetSeconds && activeTimer
      ? Math.max(0, focusTargetSeconds - elapsedSeconds)
      : focusTargetSeconds ?? 0;

  const handleMetaUpdate = (
    patch: Partial<{
      projectId: string;
      taskId: string;
      description: string;
      workType: WorkType;
      billable: boolean;
      mode: TimerMode;
    }>
  ) => {
    if (activeTimer) {
      void updateLiveTimer({
        projectId: patch.projectId ?? activeTimer.projectId,
        taskId: patch.taskId ?? activeTimer.taskId,
        description: patch.description ?? activeTimer.description,
        workType: patch.workType ?? activeTimer.workType,
        billable: patch.billable ?? activeTimer.billable,
        mode: patch.mode ?? activeTimer.mode,
      });
    } else {
      if (patch.projectId !== undefined) setDraftProjectId(patch.projectId);
      if (patch.taskId !== undefined) setDraftTaskId(patch.taskId);
      if (patch.description !== undefined) setDraftDesc(patch.description);
      if (patch.workType !== undefined) setDraftWorkType(patch.workType);
      if (patch.billable !== undefined) setDraftBillable(patch.billable);
      if (patch.mode !== undefined) setDraftMode(patch.mode);
    }
  };

  const handleStart = async () => {
    await startTimer({
      projectId: currentProjectId,
      taskId: currentTaskId,
      description: currentDesc.trim() || 'Focused working session',
      workType: currentWorkType,
      billable: currentBillable,
      mode: currentMode,
    });
  };

  const dateBounds = useMemo(() => {
    const now = new Date();
    if (dateRange === 'today') {
      const todayKey = toDateKey(now);
      return { startKey: todayKey, endKey: todayKey };
    }
    if (dateRange === 'week') {
      const b = getWeekBounds(now, settings?.workweekStart ?? 'monday');
      return { startKey: b.startKey, endKey: b.endKey };
    }
    if (dateRange === 'month') {
      const b = getMonthBounds(now);
      return { startKey: b.startKey, endKey: b.endKey };
    }
    if (dateRange === 'custom') {
      const startKey = customStart <= customEnd ? customStart : customEnd;
      const endKey = customStart <= customEnd ? customEnd : customStart;
      return { startKey, endKey };
    }
    return null;
  }, [dateRange, customStart, customEnd, settings?.workweekStart]);

  const archivedEntryCount = useMemo(
    () =>
      timeEntries.filter(
        (e) => Boolean(e.archived) && (isAllScope || e.projectId === selectedProjectId)
      ).length,
    [timeEntries, isAllScope, selectedProjectId]
  );

  const filteredEntries = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return timeEntries.filter((entry) => {
      if (showArchived ? !entry.archived : Boolean(entry.archived)) return false;
      if (!isAllScope) {
        if (entry.projectId !== selectedProjectId) return false;
      } else {
        if (filterProject !== 'all' && entry.projectId !== filterProject) return false;
        if (filterClient !== 'all') {
          const proj = projectMap.get(entry.projectId);
          if (!projectMatchesClient(proj, filterClient, clients)) return false;
        }
      }
      if (filterCategory !== 'all' && entry.workType !== filterCategory) return false;
      if (dateBounds && (entry.dateKey < dateBounds.startKey || entry.dateKey > dateBounds.endKey)) {
        return false;
      }
      if (q) {
        const proj = projectMap.get(entry.projectId);
        const projName = proj?.name.toLowerCase() ?? '';
        const clientName = proj?.client?.toLowerCase() ?? '';
        const taskTitle = entry.taskId ? taskMap.get(entry.taskId)?.title.toLowerCase() ?? '' : '';
        const matches =
          entry.description.toLowerCase().includes(q) ||
          projName.includes(q) ||
          clientName.includes(q) ||
          taskTitle.includes(q);
        if (!matches) return false;
      }
      return true;
    });
  }, [
    timeEntries,
    showArchived,
    isAllScope,
    selectedProjectId,
    searchQuery,
    filterClient,
    filterProject,
    filterCategory,
    dateBounds,
    projectMap,
    taskMap,
    clients,
  ]);

  const hasActiveFilters =
    (isAllScope && (filterClient !== 'all' || filterProject !== 'all')) ||
    filterCategory !== 'all' ||
    dateRange !== 'all' ||
    searchQuery.trim().length > 0;

  const resetFilters = () => {
    setFilterClient('all');
    setFilterProject('all');
    setFilterCategory('all');
    setDateRange('all');
    setSearchQuery('');
  };

  useEffect(() => {
    setLogsPage(1);
  }, [
    showArchived,
    selectedProjectId,
    searchQuery,
    filterClient,
    filterProject,
    filterCategory,
    dateRange,
    customStart,
    customEnd,
  ]);

  const pagedEntries = useMemo(() => {
    const sorted = [...filteredEntries].sort(
      (a, b) =>
        b.dateKey.localeCompare(a.dateKey) || b.startTime.localeCompare(a.startTime)
    );
    const totalPages = Math.max(1, Math.ceil(sorted.length / LOGS_PAGE_SIZE));
    const safePage = Math.min(logsPage, totalPages);
    const start = (safePage - 1) * LOGS_PAGE_SIZE;
    return sorted.slice(start, start + LOGS_PAGE_SIZE);
  }, [filteredEntries, logsPage]);

  const groupedByDay = useMemo(() => {
    const groups = new Map<string, { dateKey: string; totalSeconds: number; entries: TimeEntry[] }>();
    for (const entry of pagedEntries) {
      const group = groups.get(entry.dateKey) ?? {
        dateKey: entry.dateKey,
        totalSeconds: 0,
        entries: [],
      };
      group.totalSeconds += entry.durationSeconds;
      group.entries.push(entry);
      groups.set(entry.dateKey, group);
    }
    return Array.from(groups.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  }, [pagedEntries]);

  return (
    <div className="space-y-6">
      {/* Live Timer Instrument Panel */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl p-4 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6 pb-5 sm:pb-6 border-b border-slate-100 dark:border-slate-800">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-lg max-w-full w-fit mb-4">
              {TIMER_MODES.map((m) => (
                <button
                  key={m.id}
                  type="button"
                  onClick={() => handleMetaUpdate({ mode: m.id })}
                  className={`px-2.5 sm:px-3 py-1.5 text-[13px] sm:text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                    currentMode === m.id
                      ? 'bg-white dark:bg-slate-700 text-slate-900 dark:text-slate-100 shadow-xs'
                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100'
                  }`}
                >
                  {m.label}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
              <span className="font-mono tabular-nums text-4xl sm:text-6xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                {formatTimerClock(elapsedSeconds)}
              </span>
              {focusTargetSeconds && (
                <span className="font-mono tabular-nums text-sm text-slate-500 dark:text-slate-400">
                  {activeTimer
                    ? remainingFocusSeconds === 0
                      ? 'Interval complete'
                      : `${formatTimerClock(remainingFocusSeconds)} left`
                    : `Target ${formatTimerClock(focusTargetSeconds)}`}
                </span>
              )}
            </div>

            {focusTargetSeconds && activeTimer && (
              <div className="mt-3 max-w-sm h-1.5 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    remainingFocusSeconds === 0 ? 'bg-emerald-600 dark:bg-emerald-500' : 'bg-blue-600 dark:bg-blue-500'
                  }`}
                  style={{ width: `${focusProgressPercent}%` }}
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-3 shrink-0">
            {!activeTimer ? (
              <button
                type="button"
                onClick={() => void handleStart()}
                className="min-h-[44px] inline-flex items-center gap-2 px-6 py-2.5 text-sm font-semibold text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
              >
                <Play className="w-4 h-4 fill-current" />
                Start Focus Session
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-medium text-slate-700 dark:text-slate-100 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  {activeTimer.isPaused ? (
                    <>
                      <Play className="w-4 h-4" />
                      Resume
                    </>
                  ) : (
                    <>
                      <Pause className="w-4 h-4" />
                      Pause
                    </>
                  )}
                </button>
                <button
                  type="button"
                  onClick={() => void stopAndSaveTimer()}
                  className="min-h-[44px] inline-flex items-center gap-2 px-5 py-2.5 text-sm font-semibold text-white bg-red-600 hover:bg-red-700 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop &amp; Log
                </button>
                <button
                  type="button"
                  onClick={() => void discardTimer()}
                  className="min-h-[44px] px-3.5 py-2.5 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-lg transition-colors whitespace-nowrap"
                >
                  Discard
                </button>
              </>
            )}
          </div>
        </div>

        {/* Session Details Controls */}
        <div className="pt-5 grid grid-cols-1 md:grid-cols-12 gap-4">
          <div className="md:col-span-5 min-w-0">
            <label htmlFor="timer-desc" className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Session Note
            </label>
            <input
              id="timer-desc"
              type="text"
              maxLength={FIELD_LIMITS.ENTRY_DESCRIPTION_MAX}
              placeholder="Describe the milestone or deliverable..."
              value={currentDesc}
              onChange={(e) => {
                if (activeTimer) {
                  setLiveDescDraft(e.target.value);
                } else {
                  setDraftDesc(e.target.value);
                }
              }}
              onBlur={() => {
                if (activeTimer && liveDescDraft !== null && liveDescDraft !== activeTimer.description) {
                  handleMetaUpdate({ description: liveDescDraft });
                }
                setLiveDescDraft(null);
              }}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && activeTimer && liveDescDraft !== null) {
                  handleMetaUpdate({ description: liveDescDraft });
                  setLiveDescDraft(null);
                  (e.target as HTMLInputElement).blur();
                }
              }}
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            />
          </div>

          <div className="md:col-span-3 min-w-0">
            <label htmlFor="timer-project" className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Project
            </label>
            {!isAllScope && !activeTimer && scopedProject ? (
              <div className="w-full min-h-[40px] px-3 py-2 text-sm bg-slate-50 dark:bg-slate-800/60 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700/80 rounded-lg flex items-center gap-2 truncate">
                <span
                  className="w-2.5 h-2.5 rounded-[2px] shrink-0"
                  style={{ backgroundColor: scopedProject.color }}
                  aria-hidden="true"
                />
                <span className="truncate font-medium">{scopedProject.name}</span>
              </div>
            ) : (
              <select
                id="timer-project"
                value={currentProjectId}
                onChange={(e) =>
                  handleMetaUpdate({ projectId: e.target.value, taskId: '' })
                }
                className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                {activeProjects.length === 0 && <option value="">Default General Work</option>}
                {activeProjects.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="md:col-span-2 min-w-0">
            <label htmlFor="timer-task" className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Task
            </label>
            <select
              id="timer-task"
              value={currentTaskId}
              onChange={(e) => handleMetaUpdate({ taskId: e.target.value })}
              disabled={!currentProjectId}
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600 disabled:bg-slate-50 dark:disabled:bg-slate-800/50 dark:disabled:text-slate-400"
            >
              <option value="">None</option>
              {projectTasks.map((t) => (
                <option key={t.id} value={t.id}>
                  {t.title}
                </option>
              ))}
            </select>
          </div>

          <div className="md:col-span-2 min-w-0">
            <label htmlFor="timer-category" className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
              Category
            </label>
            <select
              id="timer-category"
              value={currentWorkType}
              onChange={(e) => handleMetaUpdate({ workType: e.target.value as WorkType })}
              className="w-full min-h-[40px] px-3 py-2 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
            >
              {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                <option key={key} value={key}>
                  {WORK_TYPE_META[key].shortLabel}
                </option>
              ))}
            </select>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <label className="inline-flex items-center gap-2 text-[12.5px] text-slate-600 dark:text-slate-400 cursor-pointer select-none">
            <input
              type="checkbox"
              checked={currentBillable}
              onChange={(e) => handleMetaUpdate({ billable: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 dark:border-slate-600 text-blue-600 focus:ring-blue-500"
            />
            <span>Billable session</span>
          </label>
          <button
            type="button"
            onClick={() => onOpenManualEntry(null)}
            className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 whitespace-nowrap"
          >
            <Plus className="w-3.5 h-3.5" />
            Log Past Hours Manually
          </button>
        </div>
      </section>

      {/* Filterable Time Logs Table */}
      <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-xl overflow-hidden">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200 dark:border-slate-800 space-y-3">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-slate-100">
                  Time Log Ledger
                </h2>
                {!isAllScope && scopedProject && (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-slate-300 min-w-0">
                    <span className="text-slate-300 dark:text-slate-400">·</span>
                    <span
                      className="w-2 h-2 rounded-[2px] shrink-0"
                      style={{ backgroundColor: scopedProject.color }}
                      aria-hidden="true"
                    />
                    <span className="truncate">
                      {scopedProject.client ? `${scopedProject.client} › ` : ''}
                      {scopedProject.name}
                    </span>
                  </span>
                )}
              </div>
              <p className="text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                {filteredEntries.length} {filteredEntries.length === 1 ? 'session' : 'sessions'} · Total{' '}
                <span className="font-mono tabular-nums font-medium text-slate-700 dark:text-slate-100">
                  {formatHoursMinutes(
                    filteredEntries.reduce((s, e) => s + e.durationSeconds, 0)
                  )}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="relative w-full sm:w-48">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isAllScope ? 'Search notes, projects...' : 'Search notes or tasks...'}
                  className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                />
              </div>

              {isAllScope && (
                <>
                  <select
                    aria-label="Filter logs by client"
                    value={filterClient}
                    onChange={(e) => setFilterClient(e.target.value)}
                    className="w-full sm:w-auto min-w-0 max-w-full sm:max-w-[180px] min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  >
                    <option value="all">All Clients</option>
                    {clients.map((c) => (
                      <option key={c.id} value={c.id}>
                        {c.name}
                      </option>
                    ))}
                    {hasUnassignedClientProjects && (
                      <option value="__unassigned__">Other / Unassigned</option>
                    )}
                  </select>

                  <select
                    aria-label="Filter logs by project"
                    value={filterProject}
                    onChange={(e) => setFilterProject(e.target.value)}
                    className="w-full sm:w-auto min-w-0 max-w-full sm:max-w-[200px] min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                  >
                    <option value="all">All Projects</option>
                    {availableFilterProjects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {filterClient === 'all' && p.client ? `${p.client} · ` : ''}
                        {p.name}
                      </option>
                    ))}
                  </select>
                </>
              )}

              <select
                aria-label="Filter logs by date range"
                value={dateRange}
                onChange={(e) => setDateRange(e.target.value as LogDateRange)}
                className="w-full sm:w-auto min-w-0 max-w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="all">All Dates</option>
                <option value="today">Today</option>
                <option value="week">This Week</option>
                <option value="month">This Month</option>
                <option value="custom">Custom Range</option>
              </select>

              <select
                aria-label="Filter logs by category"
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value as 'all' | WorkType)}
                className="w-full sm:w-auto min-w-0 max-w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              >
                <option value="all">All Categories</option>
                {(Object.keys(WORK_TYPE_META) as WorkType[]).map((key) => (
                  <option key={key} value={key}>
                    {WORK_TYPE_META[key].shortLabel}
                  </option>
                ))}
              </select>

              <button
                type="button"
                onClick={() => setShowArchived((v) => !v)}
                className={`min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-sm font-medium rounded-lg border transition-colors whitespace-nowrap ${
                  showArchived
                    ? 'bg-amber-500/15 border-amber-500/40 text-amber-300'
                    : 'bg-white dark:bg-slate-800 border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-slate-700/70'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archived</span>
                {archivedEntryCount > 0 && (
                  <span className="text-[12.5px] font-mono tabular-nums opacity-80">
                    ({archivedEntryCount})
                  </span>
                )}
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
            </div>
          </div>

          {dateRange === 'custom' && (
            <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 pt-1">
              <span className="text-[12.5px] text-slate-500 dark:text-slate-400">Date range:</span>
              <input
                type="date"
                aria-label="Filter logs start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="min-w-0 max-w-full min-h-[34px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
              <span className="text-[12.5px] text-slate-400">to</span>
              <input
                type="date"
                aria-label="Filter logs end date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-w-0 max-w-full min-h-[34px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white dark:bg-slate-800 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-lg"
              />
            </div>
          )}
        </div>

        {groupedByDay.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm text-slate-500 dark:text-slate-400 mb-4">
              {timeEntries.length === 0
                ? 'No working hours logged yet.'
                : !isAllScope && !hasActiveFilters && scopedProject
                  ? `No sessions logged for ${scopedProject.name} yet.`
                  : 'No entries match your active filters.'}
            </p>
            <button
              type="button"
              onClick={() => onOpenManualEntry(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Log First Entry
            </button>
          </div>
        ) : (
          <div>
            {groupedByDay.map((group) => (
              <div key={group.dateKey} className="border-b border-slate-200 dark:border-slate-800 last:border-b-0">
                <div className="px-4 sm:px-6 py-2.5 bg-slate-50 dark:bg-slate-800/60 flex items-center justify-between text-[12.5px]">
                  <span className="font-semibold text-slate-700 dark:text-slate-300">
                    {formatDayHeading(group.dateKey)}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
                    {formatHoursMinutes(group.totalSeconds)}
                  </span>
                </div>

                <div className="divide-y divide-slate-100 dark:divide-slate-800/80">
                  {group.entries.map((entry) => {
                    const project = projectMap.get(entry.projectId);
                    const task = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                    return (
                      <div
                        key={entry.id}
                        role="button"
                        tabIndex={0}
                        onClick={() => onInspectItem?.({ kind: 'timeEntry', id: entry.id })}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            onInspectItem?.({ kind: 'timeEntry', id: entry.id });
                          }
                        }}
                        className="px-4 sm:px-6 py-3 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors cursor-pointer"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="text-sm font-medium text-slate-900 dark:text-slate-100 truncate">
                            {entry.description || 'Working session'}
                          </p>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12.5px] text-slate-500 dark:text-slate-400 mt-0.5">
                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-slate-300 font-medium max-w-full truncate">
                              <span
                                className="w-2 h-2 rounded-[2px] shrink-0"
                                style={{ backgroundColor: project?.color ?? '#64748B' }}
                                aria-hidden="true"
                              />
                              <span className="truncate">{project?.name ?? 'Deleted Project'}</span>
                            </span>
                            {task && (
                              <>
                                <span aria-hidden="true">/</span>
                                <span className="truncate max-w-full sm:max-w-[240px]">{task.title}</span>
                              </>
                            )}
                            <span aria-hidden="true">·</span>
                            <span>{WORK_TYPE_META[entry.workType].shortLabel}</span>
                            <span aria-hidden="true">·</span>
                            <span className={entry.billable ? 'text-emerald-700 dark:text-emerald-400' : 'text-slate-400 dark:text-slate-400'}>
                              {entry.billable ? 'Billable' : 'Non-billable'}
                            </span>
                            {entry.activity &&
                              (entry.activity.mouseMoves > 0 ||
                                entry.activity.mouseClicks > 0 ||
                                entry.activity.keyPresses > 0) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums text-slate-500 dark:text-slate-400">
                                    {formatCompactCount(entry.activity.mouseMoves)} moves ·{' '}
                                    {formatCompactCount(entry.activity.mouseClicks)} clicks ·{' '}
                                    {formatCompactCount(entry.activity.keyPresses)} keys
                                  </span>
                                </>
                              )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-5 shrink-0">
                          <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-slate-400">
                            {formatTimeRange(entry.startTime, entry.endTime)}
                          </span>
                          <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-slate-100 sm:w-16 text-right">
                            {formatHoursMinutes(entry.durationSeconds)}
                          </span>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            ))}
            <PaginationBar
              page={logsPage}
              pageSize={LOGS_PAGE_SIZE}
              totalItems={filteredEntries.length}
              onPageChange={setLogsPage}
              itemLabel="entries"
            />
          </div>
        )}
      </section>
    </div>
  );
}
