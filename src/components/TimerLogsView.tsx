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
import { getProjectTrackingLockReason } from '../lib/autoTrackerUtils';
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
import { DotMatrixClock } from './DotMatrixClock';
import { PaginationBar } from './PaginationBar';
import type { TaskQuadMenuRequest } from './TaskQuadMenu';

const LOGS_PAGE_SIZE = 30;

type LogDateRange = 'all' | 'today' | 'week' | 'month' | 'custom';

interface TimerLogsViewProps {
  selectedProjectId: string | 'all';
  onOpenManualEntry: (entry: TimeEntry | null) => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenTaskQuadMenu?: (req: TaskQuadMenuRequest) => void;
}

const TIMER_MODES: Array<{ id: TimerMode; label: string; targetSeconds: number | null }> = [
  { id: 'stopwatch', label: 'Stopwatch', targetSeconds: null },
  { id: 'focus_25', label: '25m Focus', targetSeconds: 25 * 60 },
  { id: 'focus_50', label: '50m Deep Focus', targetSeconds: 50 * 60 },
];

export function TimerLogsView({
  selectedProjectId,
  onOpenManualEntry,
  onInspectItem: _onInspectItem,
  onOpenTaskQuadMenu,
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

  const currentProjectLockReason = useMemo(
    () => getProjectTrackingLockReason(projectMap.get(currentProjectId), clients),
    [projectMap, currentProjectId, clients]
  );

  const handleStart = async () => {
    if (currentProjectLockReason) return;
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
    const groups = new Map<
      string,
      { dateKey: string; totalSeconds: number; billableSeconds: number; entries: TimeEntry[] }
    >();
    for (const entry of pagedEntries) {
      const group = groups.get(entry.dateKey) ?? {
        dateKey: entry.dateKey,
        totalSeconds: 0,
        billableSeconds: 0,
        entries: [],
      };
      group.totalSeconds += entry.durationSeconds;
      if (entry.billable) {
        group.billableSeconds += entry.durationSeconds;
      }
      group.entries.push(entry);
      groups.set(entry.dateKey, group);
    }
    return Array.from(groups.values()).sort((a, b) => b.dateKey.localeCompare(a.dateKey));
  }, [pagedEntries]);

  const filteredTotalSeconds = useMemo(
    () => filteredEntries.reduce((s, e) => s + e.durationSeconds, 0),
    [filteredEntries]
  );
  const filteredBillableSeconds = useMemo(
    () => filteredEntries.reduce((s, e) => s + (e.billable ? e.durationSeconds : 0), 0),
    [filteredEntries]
  );

  return (
    <div className="space-y-6">
      {/* Live Timer & Manual Log Entry Bar */}
      <section className="relative bg-white dark:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border rounded-xl p-4 sm:p-6">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-5 sm:gap-6 pb-5 sm:pb-6 border-b border-slate-200/80 dark:border-cadence-border">
          <div className="min-w-0">
            <div className="flex flex-wrap items-center gap-3 mb-3.5">
              <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-cadence-cyan">
                04 · Precision Time Ledger
              </p>
              <div className="flex flex-wrap items-center gap-1 p-0.5 bg-slate-100 dark:bg-cadence-bg border border-slate-200/80 dark:border-cadence-border rounded-lg max-w-full">
                {TIMER_MODES.map((m) => (
                  <button
                    key={m.id}
                    type="button"
                    onClick={() => handleMetaUpdate({ mode: m.id })}
                    className={`px-2.5 sm:px-3 py-1 text-[12.5px] font-medium rounded-md transition-colors whitespace-nowrap ${
                      currentMode === m.id
                        ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan border border-slate-200/80 dark:border-cadence-cyan/35 shadow-xs'
                        : 'text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text border border-transparent'
                    }`}
                  >
                    {m.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
              {(() => {
                const [hrs = '00', min = '00', sec = '00'] = formatTimerClock(elapsedSeconds).split(':');
                const matrixState = activeTimer
                  ? activeTimer.isPaused
                    ? 'paused'
                    : 'running'
                  : 'ready';
                return (
                  <DotMatrixClock
                    hours={hrs}
                    minutes={min}
                    seconds={sec}
                    timerState={matrixState}
                    elapsedSeconds={activeTimer ? elapsedSeconds : 0}
                    variant="inline"
                  />
                );
              })()}
              {focusTargetSeconds && (
                <span className="font-mono tabular-nums text-sm text-slate-500 dark:text-cadence-muted">
                  {activeTimer
                    ? remainingFocusSeconds === 0
                      ? 'Interval complete'
                      : `${formatTimerClock(remainingFocusSeconds)} left`
                    : `Target ${formatTimerClock(focusTargetSeconds)}`}
                </span>
              )}
            </div>

            {focusTargetSeconds && activeTimer && (
              <div className="mt-3 max-w-sm h-1.5 bg-slate-100 dark:bg-cadence-bg rounded-full overflow-hidden">
                <div
                  className={`h-full rounded-full transition-all ${
                    remainingFocusSeconds === 0
                      ? 'bg-emerald-600 dark:bg-cadence-success'
                      : 'bg-blue-600 dark:bg-cadence-cyan'
                  }`}
                  style={{ width: `${focusProgressPercent}%` }}
                />
              </div>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2.5 shrink-0">
            <button
              type="button"
              onClick={() => onOpenManualEntry(null)}
              className="min-h-[42px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-4 h-4 text-blue-600 dark:text-cadence-cyan" />
              Manual Log Entry
            </button>

            {!activeTimer ? (
              <button
                type="button"
                disabled={Boolean(currentProjectLockReason)}
                title={currentProjectLockReason || 'Start tracking session'}
                onClick={() => void handleStart()}
                className={`min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-sm font-semibold rounded-lg transition-colors whitespace-nowrap ${
                  currentProjectLockReason
                    ? 'bg-slate-200 dark:bg-cadence-card text-slate-400 dark:text-cadence-muted border border-slate-300/80 dark:border-cadence-border cursor-not-allowed'
                    : 'text-white bg-cadence-action hover:bg-blue-500'
                }`}
              >
                {currentProjectLockReason ? (
                  <>
                    <Archive className="w-4 h-4" />
                    Project Locked
                  </>
                ) : (
                  <>
                    <Play className="w-4 h-4 fill-current" />
                    Start Session
                  </>
                )}
              </button>
            ) : (
              <>
                <button
                  type="button"
                  onClick={() => void (activeTimer.isPaused ? resumeTimer() : pauseTimer())}
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-bg border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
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
                  className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-semibold text-white bg-red-600 hover:bg-red-500 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Square className="w-3.5 h-3.5 fill-current" />
                  Stop &amp; Log
                </button>
                <button
                  type="button"
                  onClick={() => void discardTimer()}
                  className="min-h-[42px] px-3 py-2 text-sm font-medium text-slate-500 dark:text-cadence-muted hover:text-red-600 dark:hover:text-red-400 rounded-lg transition-colors whitespace-nowrap"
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
            <label htmlFor="timer-desc" className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted mb-1.5">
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
              className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
            />
          </div>

          <div className="md:col-span-3 min-w-0">
            <label htmlFor="timer-project" className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted mb-1.5">
              Project
            </label>
            {!isAllScope && !activeTimer && scopedProject ? (
              <div className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-slate-50 dark:bg-cadence-card text-slate-900 dark:text-cadence-text border border-slate-200 dark:border-cadence-border rounded-lg flex items-center gap-2 truncate">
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
                className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
            <label htmlFor="timer-task" className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted mb-1.5">
              Task
            </label>
            <select
              id="timer-task"
              value={currentTaskId}
              onChange={(e) => handleMetaUpdate({ taskId: e.target.value })}
              disabled={!currentProjectId}
              className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan disabled:opacity-50"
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
            <label htmlFor="timer-category" className="block text-[11px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted mb-1.5">
              Category
            </label>
            <select
              id="timer-category"
              value={currentWorkType}
              onChange={(e) => handleMetaUpdate({ workType: e.target.value as WorkType })}
              className="w-full min-h-[38px] px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
          <label className="inline-flex items-center gap-2 text-[12.5px] text-slate-600 dark:text-cadence-muted cursor-pointer select-none">
            <input
              type="checkbox"
              checked={currentBillable}
              onChange={(e) => handleMetaUpdate({ billable: e.target.checked })}
              className="w-4 h-4 rounded border-slate-300 dark:border-cadence-border text-cadence-action focus:ring-cadence-cyan"
            />
            <span>Billable session</span>
          </label>
          <span className="text-[11.5px] font-mono text-slate-400 dark:text-cadence-muted">
            Right-click any ledger row below for Details, Edit, Billable, Continue, Archive, or Delete
          </span>
        </div>
      </section>

      {/* Filterable Precision Time Ledger */}
      <section className="bg-white dark:bg-cadence-panel border border-slate-200/90 dark:border-cadence-border rounded-xl">
        <div className="px-4 sm:px-6 py-4 border-b border-slate-200/90 dark:border-cadence-border space-y-3 rounded-t-xl">
          <div className="flex flex-col md:flex-row md:items-center justify-between gap-3">
            <div className="min-w-0">
              <div className="flex flex-wrap items-center gap-2">
                <h2 className="text-base font-semibold text-slate-900 dark:text-cadence-text">
                  Time Log Ledger
                </h2>
                {!isAllScope && scopedProject && (
                  <span className="inline-flex items-center gap-1.5 text-[12.5px] font-medium text-slate-600 dark:text-cadence-text/90 min-w-0">
                    <span className="text-slate-300 dark:text-cadence-muted">·</span>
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
              <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted mt-0.5 font-mono tabular-nums">
                {filteredEntries.length} {filteredEntries.length === 1 ? 'session' : 'sessions'} · Total{' '}
                <span className="font-semibold text-slate-900 dark:text-cadence-text">
                  {formatHoursMinutes(filteredTotalSeconds)}
                </span>{' '}
                · Billable{' '}
                <span className="font-semibold text-emerald-700 dark:text-cadence-success">
                  {formatHoursMinutes(filteredBillableSeconds)}
                </span>
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2 min-w-0">
              <div className="relative w-full sm:w-48">
                <Search className="w-3.5 h-3.5 text-slate-400 dark:text-cadence-muted absolute left-3 top-1/2 -translate-y-1/2" />
                <input
                  type="text"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder={isAllScope ? 'Search notes, projects...' : 'Search notes or tasks...'}
                  className="w-full min-h-[36px] pl-8 pr-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                />
              </div>

              {isAllScope && (
                <>
                  <select
                    aria-label="Filter logs by client"
                    value={filterClient}
                    onChange={(e) => setFilterClient(e.target.value)}
                    className="w-full sm:w-auto min-w-0 max-w-full sm:max-w-[180px] min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
                    className="w-full sm:w-auto min-w-0 max-w-full sm:max-w-[200px] min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
                className="w-full sm:w-auto min-w-0 max-w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
                className="w-full sm:w-auto min-w-0 max-w-full min-h-[36px] px-2.5 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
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
                    ? 'bg-amber-50 dark:bg-cadence-warning/15 border-amber-300 dark:border-cadence-warning/40 text-amber-800 dark:text-cadence-warning'
                    : 'bg-white dark:bg-cadence-bg border-slate-300 dark:border-cadence-border text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text'
                }`}
              >
                <Archive className="w-3.5 h-3.5" />
                <span>Archived</span>
                {archivedEntryCount > 0 && (
                  <span className="text-[12px] font-mono tabular-nums opacity-80">
                    ({archivedEntryCount})
                  </span>
                )}
              </button>

              {hasActiveFilters && (
                <button
                  type="button"
                  onClick={resetFilters}
                  className="inline-flex items-center gap-1 px-2 py-1.5 text-sm font-medium text-blue-600 dark:text-cadence-cyan hover:underline transition-colors whitespace-nowrap"
                >
                  <RotateCcw className="w-3 h-3" />
                  Reset
                </button>
              )}
            </div>
          </div>

          {dateRange === 'custom' && (
            <div className="flex flex-wrap items-center justify-start sm:justify-end gap-2 pt-1">
              <span className="text-[12.5px] text-slate-500 dark:text-cadence-muted">Date range:</span>
              <input
                type="date"
                aria-label="Filter logs start date"
                value={customStart}
                onChange={(e) => setCustomStart(e.target.value)}
                className="min-w-0 max-w-full min-h-[34px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
              />
              <span className="text-[12.5px] text-slate-400 dark:text-cadence-muted">to</span>
              <input
                type="date"
                aria-label="Filter logs end date"
                value={customEnd}
                onChange={(e) => setCustomEnd(e.target.value)}
                className="min-w-0 max-w-full min-h-[34px] px-2.5 py-1 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
              />
            </div>
          )}
        </div>

        {groupedByDay.length === 0 ? (
          <div className="p-12 text-center">
            <p className="text-sm text-slate-500 dark:text-cadence-muted mb-4">
              {timeEntries.length === 0
                ? 'No working hours logged yet.'
                : !isAllScope && !hasActiveFilters && scopedProject
                  ? `No sessions logged for ${scopedProject.name} yet.`
                  : 'No entries match your active filters.'}
            </p>
            <button
              type="button"
              onClick={() => onOpenManualEntry(null)}
              className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Log First Entry
            </button>
          </div>
        ) : (
          <div>
            {groupedByDay.map((group) => (
              <div key={group.dateKey} className="border-b border-slate-200/80 dark:border-cadence-border last:border-b-0">
                {/* Sticky Date Header with Daily Total & Billable Subtotal */}
                <div className="sticky top-[52px] z-10 px-4 sm:px-6 py-2.5 bg-slate-100/95 dark:bg-cadence-panel/95 backdrop-blur-sm border-b border-slate-200/90 dark:border-cadence-border flex flex-wrap items-center justify-between gap-2 text-[12px]">
                  <span className="font-mono uppercase tracking-wider font-semibold text-slate-700 dark:text-cadence-text">
                    {formatDayHeading(group.dateKey)}
                  </span>
                  <div className="flex items-center gap-4 font-mono tabular-nums">
                    <span className="text-slate-500 dark:text-cadence-muted">
                      Billable{' '}
                      <span className="font-semibold text-emerald-700 dark:text-cadence-success">
                        {formatHoursMinutes(group.billableSeconds)}
                      </span>
                    </span>
                    <span className="text-slate-500 dark:text-cadence-muted">
                      Total{' '}
                      <span className="font-semibold text-slate-900 dark:text-cadence-cyan">
                        {formatHoursMinutes(group.totalSeconds)}
                      </span>
                    </span>
                  </div>
                </div>

                {/* High-Readability Card Rows */}
                <div className="p-3 sm:p-4 space-y-2 bg-slate-50/40 dark:bg-cadence-bg/40">
                  {group.entries.map((entry) => {
                    const project = projectMap.get(entry.projectId);
                    const task = entry.taskId ? taskMap.get(entry.taskId) : undefined;
                    return (
                      <div
                        key={entry.id}
                        onContextMenu={(e) => {
                          if (!onOpenTaskQuadMenu) return;
                          e.preventDefault();
                          e.stopPropagation();
                          onOpenTaskQuadMenu({
                            kind: 'timeEntry',
                            x: e.clientX,
                            y: e.clientY,
                            entryId: entry.id,
                          });
                        }}
                        title="Right-click for time log options"
                        className="px-3.5 sm:px-4 py-3 bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border hover:border-blue-400/70 dark:hover:border-cadence-cyan/50 rounded-lg flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-4 transition-colors cursor-default"
                      >
                        <div className="min-w-0 flex-1">
                          <div className="flex flex-wrap items-center gap-2">
                            <p className="text-sm font-medium text-slate-900 dark:text-cadence-text truncate">
                              {entry.description || 'Working session'}
                            </p>
                            <span
                              className={`inline-flex items-center px-2 py-0.5 text-[10.5px] font-mono uppercase tracking-wider font-medium rounded border whitespace-nowrap ${
                                entry.billable
                                  ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-cadence-success/10 dark:text-cadence-success dark:border-cadence-success/35'
                                  : 'bg-slate-100 text-slate-600 border-slate-200 dark:bg-cadence-bg dark:text-cadence-muted dark:border-cadence-border'
                              }`}
                            >
                              {entry.billable ? 'Billable' : 'Non-Billable'}
                            </span>
                          </div>
                          <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-slate-500 dark:text-cadence-muted mt-1">
                            <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-cadence-text/90 font-medium max-w-full truncate">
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
                            {entry.activity &&
                              (entry.activity.mouseMoves > 0 ||
                                entry.activity.mouseClicks > 0 ||
                                entry.activity.keyPresses > 0) && (
                                <>
                                  <span aria-hidden="true">·</span>
                                  <span className="font-mono tabular-nums text-slate-500 dark:text-cadence-muted">
                                    {formatCompactCount(entry.activity.mouseMoves)} moves ·{' '}
                                    {formatCompactCount(entry.activity.mouseClicks)} clicks ·{' '}
                                    {formatCompactCount(entry.activity.keyPresses)} keys
                                  </span>
                                </>
                              )}
                          </div>
                        </div>

                        <div className="flex items-center justify-between sm:justify-end gap-3 sm:gap-5 shrink-0">
                          <span className="font-mono tabular-nums text-[12px] text-slate-500 dark:text-cadence-muted">
                            {formatTimeRange(entry.startTime, entry.endTime)}
                          </span>
                          <span className="font-mono tabular-nums text-sm font-semibold text-slate-900 dark:text-cadence-text sm:w-16 text-right">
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
