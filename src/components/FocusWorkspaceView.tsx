import { useEffect, useMemo, useState } from 'react';
import { addDays, format, parseISO } from 'date-fns';
import {
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Circle,
  Minus,
  Pause,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import {
  formatCurrency,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatTimeRange,
  toDateKey,
} from '../lib/formatters';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type Task,
  type TimerMode,
} from '../types/models';
import { WatchFace } from './WatchFace';

interface FocusWorkspaceViewProps {
  selectedProjectId: string | 'all';
  onSelectProject: (projectId: string | 'all') => void;
  onOpenManualEntry: () => void;
  onOpenPopoutOverlay: () => void;
  isPopoutOpen: boolean;
}

const HOUR_PRESETS = [
  { label: '0.5h', minutes: 30 },
  { label: '1h', minutes: 60 },
  { label: '1.5h', minutes: 90 },
  { label: '2h', minutes: 120 },
  { label: '3h', minutes: 180 },
];

export function FocusWorkspaceView({
  selectedProjectId,
  onSelectProject,
  onOpenManualEntry,
  onOpenPopoutOverlay,
  isPopoutOpen,
}: FocusWorkspaceViewProps) {
  const {
    settings,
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
    createProject,
    updateProject,
    createTask,
    updateTaskEstimate,
    updateTaskDueDate,
    setTaskStatus,
    deleteTask,
    loadSampleWorkspace,
  } = useWorkspace();

  const todayKey = toDateKey(new Date());
  const [selectedDateKey, setSelectedDateKey] = useState<string>(todayKey);
  const [draftMode, setDraftMode] = useState<TimerMode>('stopwatch');

  // Instant to-do composer state
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskHours, setNewTaskHours] = useState('1');
  const [composerProjectId, setComposerProjectId] = useState('');
  const [showBacklog, setShowBacklog] = useState(false);

  // Inline billing editor for selected project
  const [editingBilling, setEditingBilling] = useState(false);
  const [editBillingType, setEditBillingType] = useState<BillingType>('hourly');
  const [editAmountValue, setEditAmountValue] = useState('');

  // First-run inline client + project creator state
  const [firstClientName, setFirstClientName] = useState('');
  const [firstProjName, setFirstProjName] = useState('');
  const [firstProjBillingType, setFirstProjBillingType] = useState<BillingType>('fixed');
  const [firstProjAmount, setFirstProjAmount] = useState('2500');
  const [firstProjColor, setFirstProjColor] = useState<string>(PROJECT_PALETTE[0]);
  const [creatingFirstProj, setCreatingFirstProj] = useState(false);

  // Inline task hour editing state
  const [editingHoursTaskId, setEditingHoursTaskId] = useState<string | null>(null);
  const [editingHoursValue, setEditingHoursValue] = useState('');

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const selectedProject = useMemo(() => {
    if (selectedProjectId === 'all') return null;
    return projects.find((p) => p.id === selectedProjectId) || null;
  }, [projects, selectedProjectId]);

  useEffect(() => {
    setEditingBilling(false);
  }, [selectedProject?.id]);

  const targetComposerProjectId =
    selectedProject?.id || composerProjectId || activeProjects[0]?.id || '';

  const isSelectedToday = selectedDateKey === todayKey;

  const formattedSelectedDate = useMemo(() => {
    const parsed = parseISO(selectedDateKey);
    const label = format(parsed, 'EEEE, MMM d');
    if (selectedDateKey === todayKey) return `Today · ${label}`;
    return label;
  }, [selectedDateKey, todayKey]);

  const shiftDate = (deltaDays: number) => {
    const next = addDays(parseISO(selectedDateKey), deltaDays);
    setSelectedDateKey(toDateKey(next));
  };

  // Lifetime tracked seconds for selected project (including live session!)
  const selectedProjectLifetimeSeconds = useMemo(() => {
    if (!selectedProject) return 0;
    const saved = timeEntries
      .filter((e) => e.projectId === selectedProject.id)
      .reduce((sum, e) => sum + e.durationSeconds, 0);
    const live =
      activeTimer?.projectId === selectedProject.id ? elapsedSeconds : 0;
    return saved + live;
  }, [selectedProject, timeEntries, activeTimer, elapsedSeconds]);

  // Project financial calculation (Project Basis -> Effective Hourly Rate; Hourly Basis -> Total Value)
  const selectedProjectEconomics = useMemo(() => {
    if (!selectedProject) return null;
    const totalHours = selectedProjectLifetimeSeconds / 3600;
    if (selectedProject.billingType === 'fixed') {
      const effectiveRate =
        totalHours > 0 ? selectedProject.fixedAmount / totalHours : null;
      return {
        billingType: 'fixed' as const,
        projectValue: selectedProject.fixedAmount,
        totalHours,
        effectiveHourlyRate: effectiveRate,
      };
    }
    const totalEarned = totalHours * selectedProject.hourlyRate;
    return {
      billingType: 'hourly' as const,
      hourlyRate: selectedProject.hourlyRate,
      totalHours,
      totalEarnedValue: totalEarned,
    };
  }, [selectedProject, selectedProjectLifetimeSeconds]);

  // Tasks scheduled for the selected day (filtered by selected project when one is chosen)
  const dayTasks = useMemo(() => {
    return tasks
      .filter((t) => {
        if (selectedProject && t.projectId !== selectedProject.id) return false;
        const matchesDue = t.dueDate === selectedDateKey;
        const completedOnDay =
          t.status === 'done' &&
          t.completedAt &&
          t.completedAt.slice(0, 10) === selectedDateKey &&
          !t.dueDate;
        return matchesDue || completedOnDay;
      })
      .sort((a, b) => {
        const aRunning = activeTimer?.taskId === a.id ? 0 : 1;
        const bRunning = activeTimer?.taskId === b.id ? 0 : 1;
        if (aRunning !== bRunning) return aRunning - bRunning;
        if (a.status === 'done' && b.status !== 'done') return 1;
        if (a.status !== 'done' && b.status === 'done') return -1;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [tasks, selectedProject, selectedDateKey, activeTimer?.taskId]);

  // Open tasks in the selected project that aren't scheduled on the selected day
  const backlogTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (t.status === 'done') return false;
      if (selectedProject && t.projectId !== selectedProject.id) return false;
      return t.dueDate !== selectedDateKey;
    });
  }, [tasks, selectedProject, selectedDateKey]);

  // Recorded seconds per task on the selected day (including live timer if on today)
  const taskRecordedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of timeEntries) {
      if (entry.dateKey !== selectedDateKey || !entry.taskId) continue;
      map.set(entry.taskId, (map.get(entry.taskId) || 0) + entry.durationSeconds);
    }
    if (isSelectedToday && activeTimer?.taskId) {
      map.set(
        activeTimer.taskId,
        (map.get(activeTimer.taskId) || 0) + elapsedSeconds
      );
    }
    return map;
  }, [timeEntries, selectedDateKey, isSelectedToday, activeTimer, elapsedSeconds]);

  // Recorded entries on selected date (filtered by project if selected)
  const dayEntries = useMemo(() => {
    return timeEntries.filter((e) => {
      if (e.dateKey !== selectedDateKey) return false;
      if (selectedProject && e.projectId !== selectedProject.id) return false;
      return true;
    });
  }, [timeEntries, selectedDateKey, selectedProject]);

  // Day totals for the current scope (selected project or all projects)
  const plannedDayMinutes = useMemo(
    () => dayTasks.reduce((sum, t) => sum + (t.estimatedMinutes || 0), 0),
    [dayTasks]
  );

  const recordedDaySeconds = useMemo(() => {
    const logged = dayEntries.reduce((sum, e) => sum + e.durationSeconds, 0);
    const liveMatchesScope =
      isSelectedToday &&
      activeTimer &&
      (!selectedProject || activeTimer.projectId === selectedProject.id);
    return logged + (liveMatchesScope ? elapsedSeconds : 0);
  }, [dayEntries, isSelectedToday, activeTimer, selectedProject, elapsedSeconds]);

  const completedDayCount = useMemo(
    () => dayTasks.filter((t) => t.status === 'done').length,
    [dayTasks]
  );

  const dayProgressPercent =
    plannedDayMinutes > 0
      ? Math.min(100, Math.round((recordedDaySeconds / (plannedDayMinutes * 60)) * 100))
      : 0;

  // WatchFace active target telemetry
  const activeProject = activeTimer
    ? projects.find((p) => p.id === activeTimer.projectId) || null
    : null;
  const activeTask = activeTimer?.taskId
    ? tasks.find((t) => t.id === activeTimer.taskId) || null
    : null;

  const watchTargetRecordedSeconds = useMemo(() => {
    if (activeTimer?.taskId) {
      const savedToday = timeEntries
        .filter((e) => e.dateKey === todayKey && e.taskId === activeTimer.taskId)
        .reduce((sum, e) => sum + e.durationSeconds, 0);
      return savedToday + elapsedSeconds;
    }
    if (activeTimer?.projectId) {
      const savedToday = timeEntries
        .filter((e) => e.dateKey === todayKey && e.projectId === activeTimer.projectId)
        .reduce((sum, e) => sum + e.durationSeconds, 0);
      return savedToday + elapsedSeconds;
    }
    return recordedDaySeconds;
  }, [activeTimer, timeEntries, todayKey, elapsedSeconds, recordedDaySeconds]);

  const watchTargetPlannedSeconds = useMemo(() => {
    if (activeTask && activeTask.estimatedMinutes > 0) {
      return activeTask.estimatedMinutes * 60;
    }
    if (activeProject) {
      const projTodayPlanned = tasks
        .filter((t) => t.projectId === activeProject.id && t.dueDate === todayKey)
        .reduce((sum, t) => sum + (t.estimatedMinutes || 0), 0);
      if (projTodayPlanned > 0) return projTodayPlanned * 60;
    }
    return plannedDayMinutes * 60;
  }, [activeTask, activeProject, tasks, todayKey, plannedDayMinutes]);

  const handleAddTask = async (startImmediately = false) => {
    const title = newTaskTitle.trim();
    if (!title || !targetComposerProjectId) return;

    const parsedHours = Math.max(0.25, Math.min(24, parseFloat(newTaskHours) || 1));
    const estimatedMinutes = Math.round(parsedHours * 60);

    const newTaskId = await createTask({
      projectId: targetComposerProjectId,
      title,
      notes: '',
      priority: 'medium',
      status: startImmediately ? 'in_progress' : 'todo',
      estimatedMinutes,
      dueDate: selectedDateKey,
    });

    setNewTaskTitle('');

    if (startImmediately) {
      await startTimer({
        projectId: targetComposerProjectId,
        taskId: newTaskId,
        description: title,
        workType: 'deep_work',
        billable: true,
        mode: draftMode,
      });
    }
  };

  const handleToggleTaskTimer = async (task: Task) => {
    if (activeTimer && activeTimer.taskId === task.id) {
      if (activeTimer.isPaused) {
        await resumeTimer();
      } else {
        await pauseTimer();
      }
      return;
    }

    await startTimer({
      projectId: task.projectId,
      taskId: task.id,
      description: task.title,
      workType: 'deep_work',
      billable: true,
      mode: draftMode,
    });
  };

  const handleStartSelectedProject = async () => {
    const projectToStart = selectedProject || activeProjects[0];
    if (!projectToStart) return;
    const nextOpenTask = dayTasks.find(
      (t) => t.projectId === projectToStart.id && t.status !== 'done'
    );
    await startTimer({
      projectId: projectToStart.id,
      taskId: nextOpenTask?.id || '',
      description: nextOpenTask?.title || `${projectToStart.name} focus session`,
      workType: 'deep_work',
      billable: true,
      mode: draftMode,
    });
  };

  const handleModeChange = async (mode: TimerMode) => {
    setDraftMode(mode);
    if (activeTimer) {
      await updateLiveTimer({
        projectId: activeTimer.projectId,
        taskId: activeTimer.taskId,
        description: activeTimer.description,
        workType: activeTimer.workType,
        billable: activeTimer.billable,
        mode,
      });
    }
  };

  const openInlineBillingEditor = () => {
    if (!selectedProject) return;
    setEditBillingType(selectedProject.billingType);
    setEditAmountValue(
      String(
        selectedProject.billingType === 'fixed'
          ? selectedProject.fixedAmount
          : selectedProject.hourlyRate
      )
    );
    setEditingBilling(true);
  };

  const handleSaveInlineBilling = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    const numericVal = Math.max(0, parseFloat(editAmountValue) || 0);
    await updateProject(selectedProject.id, {
      name: selectedProject.name,
      client: selectedProject.client,
      clientId: selectedProject.clientId,
      color: selectedProject.color,
      billingType: editBillingType,
      hourlyRate: editBillingType === 'hourly' ? numericVal : 0,
      fixedAmount: editBillingType === 'fixed' ? numericVal : 0,
      budgetHours: selectedProject.budgetHours,
    });
    setEditingBilling(false);
  };

  const handleCreateFirstProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!firstProjName.trim()) return;
    setCreatingFirstProj(true);
    try {
      const amount = Math.max(0, parseFloat(firstProjAmount) || 0);
      const id = await createProject({
        name: firstProjName.trim(),
        client: firstClientName.trim() || 'Personal',
        color: firstProjColor,
        billingType: firstProjBillingType,
        hourlyRate: firstProjBillingType === 'hourly' ? amount : 0,
        fixedAmount: firstProjBillingType === 'fixed' ? amount : 0,
        budgetHours: 0,
      });
      setFirstProjName('');
      setFirstClientName('');
      onSelectProject(id);
    } finally {
      setCreatingFirstProj(false);
    }
  };

  const commitInlineHours = async (taskId: string) => {
    const parsed = parseFloat(editingHoursValue);
    if (Number.isFinite(parsed) && parsed > 0) {
      await updateTaskEstimate(taskId, Math.round(Math.min(24, parsed) * 60));
    }
    setEditingHoursTaskId(null);
  };

  // Minimalist first-run setup when user has no projects yet
  if (activeProjects.length === 0) {
    return (
      <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
        <div className="xl:col-span-7 bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-8">
          <h2 className="text-xl font-semibold text-slate-900 dark:text-slate-100">
            Create your first client &amp; project
          </h2>
          <p className="mt-2 text-sm text-slate-600 dark:text-slate-400 max-w-lg">
            Organize projects under clients, choose either Project Basis (fixed total value) or
            Hourly Basis (rate per hour), and track your tasks and effective earnings automatically.
          </p>

          <form
            onSubmit={(e) => void handleCreateFirstProject(e)}
            className="mt-6 space-y-4 max-w-md"
          >
            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Client Name
              </label>
              <input
                type="text"
                maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                value={firstClientName}
                onChange={(e) => setFirstClientName(e.target.value)}
                placeholder="e.g., Northstar Logistics, Acme Corp"
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-xl placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                Project Name
              </label>
              <input
                type="text"
                required
                maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                value={firstProjName}
                onChange={(e) => setFirstProjName(e.target.value)}
                placeholder="e.g., Website Redesign, Analytics Dashboard"
                className="w-full min-h-[42px] px-3.5 py-2 text-sm bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-xl placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
              />
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
              <div>
                <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Job Type
                </span>
                <div className="grid grid-cols-2 gap-1 p-1 bg-slate-100 dark:bg-slate-800 rounded-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setFirstProjBillingType('fixed');
                      setFirstProjAmount('2500');
                    }}
                    className={`py-2 text-xs font-medium rounded-lg transition-colors ${
                      firstProjBillingType === 'fixed'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Project Basis
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setFirstProjBillingType('hourly');
                      setFirstProjAmount(String(settings.defaultHourlyRate));
                    }}
                    className={`py-2 text-xs font-medium rounded-lg transition-colors ${
                      firstProjBillingType === 'hourly'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Hourly Basis
                  </button>
                </div>
              </div>

              <div>
                <label className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  {firstProjBillingType === 'fixed'
                    ? 'Total Project Value (USD)'
                    : 'Hourly Rate (USD/hr)'}
                </label>
                <input
                  type="number"
                  min="0"
                  step="any"
                  value={firstProjAmount}
                  onChange={(e) => setFirstProjAmount(e.target.value)}
                  className="w-full min-h-[42px] px-3.5 py-2 text-sm font-mono tabular-nums bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-slate-700 rounded-xl focus:outline-none focus:ring-2 focus:ring-blue-500/30 focus:border-blue-600"
                />
              </div>
            </div>

            <div>
              <span className="block text-xs font-medium text-slate-600 dark:text-slate-400 mb-2">
                Accent Color
              </span>
              <div className="flex items-center gap-2">
                {PROJECT_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setFirstProjColor(hex)}
                    className={`w-7 h-7 rounded-full transition-transform ${
                      firstProjColor === hex
                        ? 'scale-110 ring-2 ring-offset-2 ring-slate-900 dark:ring-slate-100 dark:ring-offset-slate-900'
                        : 'hover:scale-105'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Select color ${hex}`}
                  />
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3 pt-2">
              <button
                type="submit"
                disabled={creatingFirstProj || !firstProjName.trim()}
                className="min-h-[42px] inline-flex items-center gap-2 px-5 py-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-700 disabled:opacity-50 rounded-xl transition-colors"
              >
                <Plus className="w-4 h-4" />
                Create Project
              </button>
              <button
                type="button"
                onClick={() => void loadSampleWorkspace()}
                className="min-h-[42px] inline-flex items-center gap-2 px-4 py-2 text-sm font-medium text-slate-700 dark:text-slate-200 bg-white dark:bg-slate-800 hover:bg-slate-50 dark:hover:bg-slate-700 border border-slate-300 dark:border-slate-700 rounded-xl transition-colors"
              >
                Load Sample Clients &amp; Projects
              </button>
            </div>
          </form>
        </div>

        <div className="xl:col-span-5">
          <WatchFace
            activeTimer={activeTimer}
            elapsedSeconds={elapsedSeconds}
            selectedProject={null}
            activeProject={activeProject}
            activeTask={activeTask}
            targetRecordedTodaySeconds={watchTargetRecordedSeconds}
            targetPlannedSeconds={watchTargetPlannedSeconds}
            draftMode={draftMode}
            onChangeMode={(m) => void handleModeChange(m)}
            onStartPrimary={() => void handleStartSelectedProject()}
            onPause={() => void pauseTimer()}
            onResume={() => void resumeTimer()}
            onStopAndSave={() => void stopAndSaveTimer()}
            onDiscard={() => void discardTimer()}
            onOpenPopoutOverlay={onOpenPopoutOverlay}
            isPopoutOpen={isPopoutOpen}
            canStart={false}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="grid grid-cols-1 xl:grid-cols-12 gap-8 items-start">
      {/* Left Primary Column: Project Financial Tracking + Daily Task-Wise To-Do List */}
      <div className="xl:col-span-7 space-y-6 min-w-0">
        {/* Clean Date Switcher & Daily Summary */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => shiftDate(-1)}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label="Previous day"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <div className="inline-flex items-center gap-2 px-3 py-1.5 text-sm font-medium text-slate-900 dark:text-slate-100">
              <Calendar className="w-4 h-4 text-slate-400 dark:text-slate-500" />
              <span>{formattedSelectedDate}</span>
            </div>
            <button
              type="button"
              onClick={() => shiftDate(1)}
              className="w-8 h-8 inline-flex items-center justify-center rounded-lg border border-slate-200 dark:border-slate-800 bg-white dark:bg-slate-900 text-slate-600 dark:text-slate-300 hover:bg-slate-50 dark:hover:bg-slate-800 transition-colors"
              aria-label="Next day"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
            {!isSelectedToday && (
              <button
                type="button"
                onClick={() => setSelectedDateKey(todayKey)}
                className="ml-1 px-2.5 py-1 text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
              >
                Today
              </button>
            )}
          </div>

          <div className="flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {formatHoursMinutes(recordedDaySeconds)}
            </span>
            <span>recorded</span>
            <span aria-hidden="true">·</span>
            <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100">
              {plannedDayMinutes > 0 ? formatMinutesAsDuration(plannedDayMinutes) : '0h'}
            </span>
            <span>planned</span>
          </div>
        </div>

        {/* Selected Project Workspace Surface */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden">
          {/* Project Header + Live Value / Effective Rate Strip */}
          <div className="px-6 py-5 border-b border-slate-100 dark:border-slate-800">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div className="min-w-0">
                {selectedProject ? (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                    {selectedProject.client || 'Personal'} ·{' '}
                    {selectedProject.billingType === 'fixed'
                      ? 'Project Basis'
                      : 'Hourly Basis'}
                  </p>
                ) : (
                  <p className="text-xs text-slate-500 dark:text-slate-400 mb-1">
                    All Clients
                  </p>
                )}

                <div className="flex items-center gap-2.5">
                  {selectedProject && (
                    <span
                      className="w-2.5 h-2.5 rounded-full shrink-0"
                      style={{ backgroundColor: selectedProject.color }}
                      aria-hidden="true"
                    />
                  )}
                  <h2 className="text-lg font-semibold text-slate-900 dark:text-slate-100 truncate">
                    {selectedProject ? selectedProject.name : 'All Active Projects'}
                  </h2>
                </div>
              </div>

              <div className="flex items-center gap-2 shrink-0">
                {selectedProject && !editingBilling && (
                  <button
                    type="button"
                    onClick={openInlineBillingEditor}
                    className="min-h-[36px] inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-slate-800 hover:bg-slate-100 dark:hover:bg-slate-700 border border-slate-200 dark:border-slate-700 rounded-lg transition-colors whitespace-nowrap"
                  >
                    <Pencil className="w-3 h-3" />
                    <span>Pricing</span>
                  </button>
                )}

                {selectedProject &&
                  (!activeTimer || activeTimer.projectId !== selectedProject.id) && (
                    <button
                      type="button"
                      onClick={() => void handleStartSelectedProject()}
                      className="min-h-[36px] inline-flex items-center gap-1.5 px-4 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors whitespace-nowrap"
                    >
                      <Play className="w-3.5 h-3.5 fill-current" />
                      <span>Start Project</span>
                    </button>
                  )}
              </div>
            </div>

            {/* Inline Quick Billing Switcher (Project Basis vs Hourly Basis) */}
            {selectedProject && editingBilling && (
              <form
                onSubmit={(e) => void handleSaveInlineBilling(e)}
                className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 flex flex-wrap items-center gap-2.5"
              >
                <div className="inline-flex items-center gap-1 p-0.5 bg-slate-100 dark:bg-slate-800 rounded-lg">
                  <button
                    type="button"
                    onClick={() => {
                      setEditBillingType('fixed');
                      if (editBillingType !== 'fixed' && !selectedProject.fixedAmount) {
                        setEditAmountValue('2000');
                      }
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      editBillingType === 'fixed'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Project Basis
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditBillingType('hourly');
                      if (editBillingType !== 'hourly' && !selectedProject.hourlyRate) {
                        setEditAmountValue(String(settings.defaultHourlyRate));
                      }
                    }}
                    className={`px-2.5 py-1 text-xs font-medium rounded-md transition-colors ${
                      editBillingType === 'hourly'
                        ? 'bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 shadow-xs'
                        : 'text-slate-600 dark:text-slate-400'
                    }`}
                  >
                    Hourly Basis
                  </button>
                </div>

                <div className="inline-flex items-center bg-white dark:bg-slate-950 border border-slate-300 dark:border-slate-700 rounded-lg px-2.5 py-1.5">
                  <span className="text-xs text-slate-400 dark:text-slate-500 mr-1.5">
                    {editBillingType === 'fixed' ? 'Project Value $' : 'Hourly Rate $'}
                  </span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={editAmountValue}
                    onChange={(e) => setEditAmountValue(e.target.value)}
                    className="w-24 font-mono tabular-nums text-xs font-semibold bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  {editBillingType === 'hourly' && (
                    <span className="text-xs text-slate-400 dark:text-slate-500 ml-1">/hr</span>
                  )}
                </div>

                <button
                  type="submit"
                  className="inline-flex items-center gap-1 px-3 py-1.5 text-xs font-medium text-white bg-blue-600 hover:bg-blue-700 rounded-lg transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  Save
                </button>
                <button
                  type="button"
                  onClick={() => setEditingBilling(false)}
                  className="p-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 rounded-lg"
                  aria-label="Cancel pricing edit"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}

            {/* Live Project Economics Summary (Project Basis vs Hourly Basis) */}
            {selectedProject && selectedProjectEconomics && !editingBilling && (
              <div className="mt-4 pt-4 border-t border-slate-100 dark:border-slate-800 grid grid-cols-3 gap-4">
                {selectedProjectEconomics.billingType === 'fixed' ? (
                  <>
                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Project Value
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(selectedProjectEconomics.projectValue)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Hours Tracked
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                        {formatDecimalHours(selectedProjectLifetimeSeconds, 2)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Effective Hourly Rate
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-emerald-600 dark:text-emerald-400">
                        {selectedProjectEconomics.effectiveHourlyRate !== null
                          ? `${formatCurrency(selectedProjectEconomics.effectiveHourlyRate, 2)}/h`
                          : '—'}
                      </p>
                    </div>
                  </>
                ) : (
                  <>
                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Hourly Rate
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                        {formatCurrency(selectedProjectEconomics.hourlyRate)}/h
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Hours Tracked
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-slate-900 dark:text-slate-100">
                        {formatDecimalHours(selectedProjectLifetimeSeconds, 2)}
                      </p>
                    </div>

                    <div>
                      <p className="text-[11px] font-medium text-slate-500 dark:text-slate-400">
                        Total Project Value
                      </p>
                      <p className="mt-0.5 font-mono tabular-nums text-base font-semibold text-emerald-600 dark:text-emerald-400">
                        {formatCurrency(selectedProjectEconomics.totalEarnedValue, 2)}
                      </p>
                    </div>
                  </>
                )}
              </div>
            )}

            {/* Clean Daily Progress Hairline Bar */}
            <div className="mt-4">
              <div className="flex items-center justify-between text-[11px] text-slate-500 dark:text-slate-400 mb-1.5">
                <span>
                  {dayTasks.length === 0
                    ? 'No tasks scheduled for this day yet'
                    : `${completedDayCount} of ${dayTasks.length} tasks done`}
                </span>
                <span className="font-mono tabular-nums">
                  {dayProgressPercent}% of today&apos;s plan
                </span>
              </div>
              <div className="h-1.5 w-full bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                <div
                  className="h-full rounded-full transition-all duration-500"
                  style={{
                    width: `${dayProgressPercent}%`,
                    backgroundColor: selectedProject?.color || '#2563EB',
                  }}
                />
              </div>
            </div>
          </div>

          {/* Minimalist Instant To-Do + Task Hours Composer */}
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void handleAddTask(false);
            }}
            className="px-6 py-4 bg-slate-50/70 dark:bg-slate-950/40 border-b border-slate-100 dark:border-slate-800 space-y-3"
          >
            <div className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5">
              {selectedProjectId === 'all' && (
                <select
                  value={targetComposerProjectId}
                  onChange={(e) => setComposerProjectId(e.target.value)}
                  aria-label="Project for new task"
                  className="min-h-[40px] sm:w-44 px-3 py-2 text-xs font-medium bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
                >
                  {activeProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.client ? `${p.client} · ${p.name}` : p.name}
                    </option>
                  ))}
                </select>
              )}

              <input
                type="text"
                maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Add a task to this project's to-do list..."
                className="flex-1 min-h-[40px] px-3.5 py-2 text-sm bg-white dark:bg-slate-900 text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-slate-700 rounded-lg placeholder:text-slate-400 dark:placeholder:text-slate-500 focus:outline-none focus:ring-2 focus:ring-blue-500/20 focus:border-blue-600"
              />

              <div className="flex items-center gap-1.5 shrink-0">
                <div className="inline-flex items-center bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-700 rounded-lg px-2.5 min-h-[40px]">
                  <input
                    type="number"
                    min="0.25"
                    max="24"
                    step="0.25"
                    value={newTaskHours}
                    onChange={(e) => setNewTaskHours(e.target.value)}
                    aria-label="Planned hours for this task"
                    className="w-12 text-right font-mono tabular-nums text-xs font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none"
                  />
                  <span className="ml-1 text-xs text-slate-400 dark:text-slate-500">hrs</span>
                </div>

                <button
                  type="submit"
                  disabled={!newTaskTitle.trim()}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1 px-3.5 py-2 text-xs font-medium text-white bg-slate-900 dark:bg-slate-100 dark:text-slate-900 hover:bg-slate-800 dark:hover:bg-white disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                >
                  <Plus className="w-3.5 h-3.5" />
                  Add
                </button>

                <button
                  type="button"
                  disabled={!newTaskTitle.trim()}
                  onClick={() => void handleAddTask(true)}
                  className="min-h-[40px] inline-flex items-center justify-center gap-1 px-3 py-2 text-xs font-medium text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-950/50 hover:bg-blue-100 dark:hover:bg-blue-950 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
                  title="Add task and start recording immediately"
                >
                  <Play className="w-3.5 h-3.5 fill-current" />
                  <span className="hidden sm:inline">Start</span>
                </button>
              </div>
            </div>

            {/* Quick hour presets */}
            <div className="flex items-center gap-1.5 flex-wrap">
              <span className="text-[11px] text-slate-400 dark:text-slate-500 mr-1">
                Quick set:
              </span>
              {HOUR_PRESETS.map((preset) => {
                const presetHours = String(preset.minutes / 60);
                const isSelectedPreset = parseFloat(newTaskHours) === preset.minutes / 60;
                return (
                  <button
                    key={preset.label}
                    type="button"
                    onClick={() => setNewTaskHours(presetHours)}
                    className={`px-2 py-0.5 text-[11px] font-mono tabular-nums rounded-md transition-colors ${
                      isSelectedPreset
                        ? 'bg-slate-900 dark:bg-slate-100 text-white dark:text-slate-900 font-medium'
                        : 'text-slate-500 dark:text-slate-400 hover:bg-slate-200/70 dark:hover:bg-slate-800 hover:text-slate-900 dark:hover:text-slate-100'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>
          </form>

          {/* Daily Task-Wise To-Do List */}
          {dayTasks.length === 0 ? (
            <div className="px-6 py-12 text-center">
              <p className="text-sm font-medium text-slate-700 dark:text-slate-300">
                Your plan for {isSelectedToday ? 'today' : formattedSelectedDate} is clear
              </p>
              <p className="mt-1 text-xs text-slate-500 dark:text-slate-400 max-w-sm mx-auto">
                Add a task above, set how many hours you want to spend on it, and click Add or
                Start.
              </p>
            </div>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {dayTasks.map((task) => {
                const proj = projectMap.get(task.projectId);
                const isRunningThis =
                  activeTimer?.taskId === task.id && !activeTimer.isPaused;
                const isPausedThis =
                  activeTimer?.taskId === task.id && activeTimer.isPaused;
                const isDone = task.status === 'done';
                const recordedSecs = taskRecordedMap.get(task.id) || 0;
                const plannedSecs = (task.estimatedMinutes || 0) * 60;
                const pct =
                  plannedSecs > 0
                    ? Math.min(100, Math.round((recordedSecs / plannedSecs) * 100))
                    : 0;
                const plannedHoursNumber = Math.round((task.estimatedMinutes / 60) * 100) / 100;

                return (
                  <li
                    key={task.id}
                    className={`group px-6 py-3.5 transition-colors ${
                      isRunningThis
                        ? 'bg-blue-50/40 dark:bg-blue-950/20'
                        : 'hover:bg-slate-50/70 dark:hover:bg-slate-800/30'
                    }`}
                  >
                    <div className="flex items-center gap-3">
                      <button
                        type="button"
                        onClick={() =>
                          void setTaskStatus(task.id, isDone ? 'todo' : 'done')
                        }
                        className="text-slate-400 dark:text-slate-500 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                        aria-label={isDone ? 'Mark task incomplete' : 'Mark task complete'}
                      >
                        {isDone ? (
                          <CheckCircle2 className="w-5 h-5 text-emerald-600 dark:text-emerald-400" />
                        ) : (
                          <Circle className="w-5 h-5" />
                        )}
                      </button>

                      <div className="flex-1 min-w-0">
                        <div className="flex items-center gap-2 min-w-0">
                          <span
                            className={`text-sm font-medium truncate ${
                              isDone
                                ? 'line-through text-slate-400 dark:text-slate-500'
                                : 'text-slate-900 dark:text-slate-100'
                            }`}
                          >
                            {task.title}
                          </span>
                          {isRunningThis && (
                            <span className="text-[11px] font-semibold text-red-600 dark:text-red-400 whitespace-nowrap shrink-0">
                              Recording
                            </span>
                          )}
                          {isPausedThis && (
                            <span className="text-[11px] font-semibold text-amber-600 dark:text-amber-400 whitespace-nowrap shrink-0">
                              Paused
                            </span>
                          )}
                        </div>

                        <div className="mt-1 flex items-center gap-2 text-xs text-slate-500 dark:text-slate-400">
                          {selectedProjectId === 'all' && proj && (
                            <>
                              <span className="inline-flex items-center gap-1.5 truncate">
                                <span
                                  className="w-2 h-2 rounded-full shrink-0"
                                  style={{ backgroundColor: proj.color }}
                                  aria-hidden="true"
                                />
                                <span className="truncate">
                                  {proj.client ? `${proj.client} · ${proj.name}` : proj.name}
                                </span>
                              </span>
                              <span aria-hidden="true">·</span>
                            </>
                          )}
                          <span className="font-mono tabular-nums">
                            {formatHoursMinutes(recordedSecs)}
                            {plannedSecs > 0
                              ? ` / ${formatMinutesAsDuration(task.estimatedMinutes)}`
                              : ''}
                          </span>
                          {plannedSecs > 0 && (
                            <span className="hidden sm:inline-block w-16 h-1 bg-slate-100 dark:bg-slate-800 rounded-full overflow-hidden">
                              <span
                                className="block h-full rounded-full transition-all duration-300"
                                style={{
                                  width: `${pct}%`,
                                  backgroundColor: isDone
                                    ? '#10B981'
                                    : proj?.color || '#2563EB',
                                }}
                              />
                            </span>
                          )}
                        </div>
                      </div>

                      {/* Inline Daily Planned Hours Stepper */}
                      <div className="flex items-center gap-1 shrink-0">
                        {editingHoursTaskId === task.id ? (
                          <input
                            type="number"
                            min="0.25"
                            max="24"
                            step="0.25"
                            autoFocus
                            value={editingHoursValue}
                            onChange={(e) => setEditingHoursValue(e.target.value)}
                            onBlur={() => void commitInlineHours(task.id)}
                            onKeyDown={(e) => {
                              if (e.key === 'Enter') void commitInlineHours(task.id);
                              if (e.key === 'Escape') setEditingHoursTaskId(null);
                            }}
                            className="w-16 px-2 py-1 text-right font-mono tabular-nums text-xs bg-white dark:bg-slate-950 text-slate-900 dark:text-slate-100 border border-blue-500 rounded-md focus:outline-none"
                          />
                        ) : (
                          <div className="inline-flex items-center border border-slate-200 dark:border-slate-800 rounded-lg bg-slate-50/60 dark:bg-slate-950/40">
                            <button
                              type="button"
                              onClick={() =>
                                void updateTaskEstimate(
                                  task.id,
                                  Math.max(15, (task.estimatedMinutes || 60) - 30)
                                )
                              }
                              className="w-6 h-7 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                              aria-label="Decrease planned hours by 30 minutes"
                            >
                              <Minus className="w-3 h-3" />
                            </button>
                            <button
                              type="button"
                              onClick={() => {
                                setEditingHoursTaskId(task.id);
                                setEditingHoursValue(String(plannedHoursNumber || 1));
                              }}
                              className="px-1.5 h-7 font-mono tabular-nums text-xs font-medium text-slate-700 dark:text-slate-300 hover:text-slate-950 dark:hover:text-white"
                              title="Click to edit planned hours"
                            >
                              {plannedHoursNumber > 0 ? `${plannedHoursNumber}h` : '0h'}
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                void updateTaskEstimate(
                                  task.id,
                                  Math.min(1440, (task.estimatedMinutes || 0) + 30)
                                )
                              }
                              className="w-6 h-7 inline-flex items-center justify-center text-slate-400 hover:text-slate-700 dark:hover:text-slate-200 transition-colors"
                              aria-label="Increase planned hours by 30 minutes"
                            >
                              <Plus className="w-3 h-3" />
                            </button>
                          </div>
                        )}
                      </div>

                      <button
                        type="button"
                        onClick={() => void handleToggleTaskTimer(task)}
                        className={`w-8 h-8 inline-flex items-center justify-center rounded-lg transition-colors shrink-0 ${
                          isRunningThis
                            ? 'bg-red-600 hover:bg-red-700 text-white'
                            : isPausedThis
                            ? 'bg-amber-500 hover:bg-amber-600 text-white'
                            : 'bg-slate-100 dark:bg-slate-800 hover:bg-blue-600 hover:text-white text-slate-700 dark:text-slate-300'
                        }`}
                        aria-label={
                          isRunningThis
                            ? `Pause ${task.title}`
                            : `Start recording ${task.title}`
                        }
                        title={isRunningThis ? 'Pause task' : 'Start recording'}
                      >
                        {isRunningThis ? (
                          <Pause className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                      </button>

                      <button
                        type="button"
                        onClick={() => void deleteTask(task.id)}
                        className="w-7 h-7 inline-flex items-center justify-center rounded-lg text-slate-300 dark:text-slate-600 hover:text-red-600 dark:hover:text-red-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                        aria-label={`Delete ${task.title}`}
                        title="Delete task"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </li>
                );
              })}
            </ul>
          )}

          {/* Collapsible Unscheduled / Other Days Backlog */}
          {backlogTasks.length > 0 && (
            <div className="border-t border-slate-100 dark:border-slate-800">
              <button
                type="button"
                onClick={() => setShowBacklog((v) => !v)}
                className="w-full px-6 py-3 flex items-center justify-between text-xs font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200 transition-colors"
              >
                <span>Other open tasks ({backlogTasks.length})</span>
                {showBacklog ? (
                  <ChevronUp className="w-4 h-4" />
                ) : (
                  <ChevronDown className="w-4 h-4" />
                )}
              </button>

              {showBacklog && (
                <ul className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-100 dark:border-slate-800 bg-slate-50/40 dark:bg-slate-950/30">
                  {backlogTasks.map((task) => {
                    const proj = projectMap.get(task.projectId);
                    return (
                      <li
                        key={task.id}
                        className="px-6 py-2.5 flex items-center justify-between gap-3 text-xs"
                      >
                        <div className="min-w-0 flex items-center gap-2">
                          {proj && (
                            <span
                              className="w-2 h-2 rounded-full shrink-0"
                              style={{ backgroundColor: proj.color }}
                              aria-hidden="true"
                            />
                          )}
                          <span className="text-slate-700 dark:text-slate-300 truncate">
                            {task.title}
                          </span>
                          {task.estimatedMinutes > 0 && (
                            <span className="font-mono tabular-nums text-slate-400 dark:text-slate-500 shrink-0">
                              {formatMinutesAsDuration(task.estimatedMinutes)}
                            </span>
                          )}
                        </div>
                        <button
                          type="button"
                          onClick={() => void updateTaskDueDate(task.id, selectedDateKey)}
                          className="text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 font-medium whitespace-nowrap shrink-0"
                        >
                          Schedule for{' '}
                          {isSelectedToday ? 'today' : format(parseISO(selectedDateKey), 'MMM d')}
                        </button>
                      </li>
                    );
                  })}
                </ul>
              )}
            </div>
          )}
        </section>
      </div>

      {/* Right Focal Column: Live Chronograph Watch + Today's Recorded Sessions */}
      <div className="xl:col-span-5 xl:sticky xl:top-6 space-y-5">
        <WatchFace
          activeTimer={activeTimer}
          elapsedSeconds={elapsedSeconds}
          selectedProject={selectedProject || activeProjects[0] || null}
          activeProject={activeProject}
          activeTask={activeTask}
          targetRecordedTodaySeconds={watchTargetRecordedSeconds}
          targetPlannedSeconds={watchTargetPlannedSeconds}
          draftMode={draftMode}
          onChangeMode={(m) => void handleModeChange(m)}
          onStartPrimary={() => void handleStartSelectedProject()}
          onPause={() => void pauseTimer()}
          onResume={() => void resumeTimer()}
          onStopAndSave={() => void stopAndSaveTimer()}
          onDiscard={() => void discardTimer()}
          onOpenPopoutOverlay={onOpenPopoutOverlay}
          isPopoutOpen={isPopoutOpen}
          canStart={activeProjects.length > 0}
        />

        {/* Quiet Today's Recorded Hours Feed */}
        <section className="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-5">
          <div className="flex items-center justify-between gap-2 mb-3">
            <h3 className="text-sm font-semibold text-slate-900 dark:text-slate-100">
              Recorded {isSelectedToday ? 'Today' : format(parseISO(selectedDateKey), 'MMM d')}
            </h3>
            <button
              type="button"
              onClick={onOpenManualEntry}
              className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
            >
              + Log manually
            </button>
          </div>

          {dayEntries.length === 0 ? (
            <p className="text-xs text-slate-500 dark:text-slate-400 py-3">
              No saved sessions for this day yet. Start the watch to record your working hours.
            </p>
          ) : (
            <ul className="divide-y divide-slate-100 dark:divide-slate-800/80">
              {dayEntries.slice(0, 5).map((entry) => {
                const proj = projectMap.get(entry.projectId);
                return (
                  <li
                    key={entry.id}
                    className="py-2.5 flex items-center justify-between gap-3 text-xs"
                  >
                    <div className="min-w-0">
                      <p className="font-medium text-slate-800 dark:text-slate-200 truncate">
                        {entry.description || 'Focused session'}
                      </p>
                      <p className="text-slate-500 dark:text-slate-400 truncate mt-0.5">
                        {proj?.name || 'Project'} · {formatTimeRange(entry.startTime, entry.endTime)}
                      </p>
                    </div>
                    <span className="font-mono tabular-nums font-semibold text-slate-900 dark:text-slate-100 shrink-0">
                      {formatHoursMinutes(entry.durationSeconds)}
                    </span>
                  </li>
                );
              })}
            </ul>
          )}
        </section>
      </div>
    </div>
  );
}
