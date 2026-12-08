import { useEffect, useMemo, useState } from 'react';
import {
  Archive,
  ArchiveRestore,
  ArrowDown,
  ArrowUp,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  DollarSign,
  Folder,
  FolderOpen,
  Gauge,
  Keyboard,
  Mail,
  MousePointer2,
  MousePointerClick,
  Pause,
  Pencil,
  PictureInPicture2,
  Play,
  Plus,
  RotateCcw,
  Square,
  Timer,
  Trash2,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { projectMatchesClient } from '../lib/analytics';
import {
  formatCompactCount,
  formatCurrency,
  formatCursorDistance,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatTimeRange,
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
  PROJECT_PALETTE,
  type BillingType,
  type CheckInDraftRequest,
  type Task,
  type TimeEntry,
  type TimerMode,
} from '../types/models';

interface FocusWorkspaceViewProps {
  selectedProjectId: string | 'all';
  onSelectProject: (projectId: string | 'all') => void;
  onOpenManualEntry: (entry?: TimeEntry | null) => void;
  onOpenPopoutOverlay: () => void;
  isPopoutOpen: boolean;
  onOpenWrapUp: () => void;
  onDraftCheckIn: (req: Omit<CheckInDraftRequest, 'nonce'>) => void;
}

const ESTIMATE_OPTIONS = [
  { label: '0h', minutes: 0 },
  { label: '0.5h', minutes: 30 },
  { label: '1h', minutes: 60 },
  { label: '2h', minutes: 120 },
  { label: '4h', minutes: 240 },
] as const;

const FOCUS_25_SECONDS = 25 * 60;

export function FocusWorkspaceView({
  selectedProjectId,
  onSelectProject,
  onOpenManualEntry,
  onOpenPopoutOverlay,
  isPopoutOpen,
  onOpenWrapUp,
  onDraftCheckIn,
}: FocusWorkspaceViewProps) {
  const {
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
    toggleAutoPauseIdle,
    updateLiveTimer,
    stopAndSaveTimer,
    discardTimer,
    renameClient,
    createProject,
    updateProject,
    updateProjectDeadline,
    updateProjectWeeklyCap,
    toggleProjectStatus,
    deleteProject,
    createTask,
    updateTaskTitle,
    updateTaskEstimate,
    updateTaskBillable,
    setTaskStatus,
    reorderTasks,
    deleteTask,
    deleteEntry,
    loadSampleWorkspace,
  } = useWorkspace();

  const todayKey = toDateKey(new Date());
  const [draftMode, setDraftMode] = useState<'stopwatch' | 'focus_25'>('stopwatch');

  // Task composer state (presets + custom hours + billable toggle)
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskHours, setNewTaskHours] = useState('1');
  const [newTaskBillable, setNewTaskBillable] = useState(true);

  // Inline task edit state (title + estimated hours)
  const [editingTaskId, setEditingTaskId] = useState<string | null>(null);
  const [editTaskTitleValue, setEditTaskTitleValue] = useState('');
  const [editTaskHoursValue, setEditTaskHoursValue] = useState('');

  // Inline delete confirmation for Today's Activity entries
  const [confirmDeleteEntryId, setConfirmDeleteEntryId] = useState<string | null>(null);

  // Inline pricing, rename & delete project state
  const [editingBilling, setEditingBilling] = useState(false);
  const [editBillingType, setEditBillingType] = useState<BillingType>('fixed');
  const [editAmountValue, setEditAmountValue] = useState('');
  const [editingProjectTitle, setEditingProjectTitle] = useState(false);
  const [editProjectTitleValue, setEditProjectTitleValue] = useState('');
  const [editingClientTitle, setEditingClientTitle] = useState(false);
  const [editClientTitleValue, setEditClientTitleValue] = useState('');
  const [editingDeadline, setEditingDeadline] = useState(false);
  const [editDeadlineValue, setEditDeadlineValue] = useState('');
  const [editingWeeklyCap, setEditingWeeklyCap] = useState(false);
  const [editWeeklyCapValue, setEditWeeklyCapValue] = useState('');
  const [confirmDeleteProject, setConfirmDeleteProject] = useState(false);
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

  // Filters when viewing "All Projects"
  const [allClientFilter, setAllClientFilter] = useState<string>('all');
  const [allProjectFilter, setAllProjectFilter] = useState<string>('all');
  const [newTaskProjectId, setNewTaskProjectId] = useState<string>('');
  const [completedFolderOpen, setCompletedFolderOpen] = useState(false);

  useEffect(() => {
    setCompletedFolderOpen(false);
  }, [selectedProjectId]);

  // First-run onboarding form state
  const [firstClientName, setFirstClientName] = useState('');
  const [firstProjName, setFirstProjName] = useState('');
  const [firstProjBillingType, setFirstProjBillingType] = useState<BillingType>('fixed');
  const [firstProjAmount, setFirstProjAmount] = useState('1500');
  const [firstProjDeadline, setFirstProjDeadline] = useState('');
  const [firstProjColor, setFirstProjColor] = useState<string>(PROJECT_PALETTE[0]);
  const [creatingFirstProj, setCreatingFirstProj] = useState(false);

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const isAllScope = selectedProjectId === 'all';

  const selectedProject = useMemo(() => {
    if (selectedProjectId === 'all') return null;
    return projects.find((p) => p.id === selectedProjectId) || null;
  }, [projects, selectedProjectId]);

  // Available projects inside "All Projects" filter bar (narrowed by selected Client)
  const allScopeAvailableProjects = useMemo(() => {
    if (allClientFilter === 'all') return activeProjects;
    return activeProjects.filter((p) =>
      projectMatchesClient(p, allClientFilter, clients)
    );
  }, [activeProjects, allClientFilter, clients]);

  useEffect(() => {
    if (
      allProjectFilter !== 'all' &&
      !allScopeAvailableProjects.some((p) => p.id === allProjectFilter)
    ) {
      setAllProjectFilter('all');
    }
  }, [allScopeAvailableProjects, allProjectFilter]);

  const resolvedNewTaskProjectId = useMemo(() => {
    if (selectedProject) return selectedProject.id;
    if (allProjectFilter !== 'all') return allProjectFilter;
    if (
      newTaskProjectId &&
      allScopeAvailableProjects.some((p) => p.id === newTaskProjectId)
    ) {
      return newTaskProjectId;
    }
    return allScopeAvailableProjects[0]?.id || activeProjects[0]?.id || projects[0]?.id || '';
  }, [selectedProject, allProjectFilter, newTaskProjectId, allScopeAvailableProjects, activeProjects, projects]);

  // Set of project IDs currently in scope (single project OR filtered All Projects)
  const scopedProjectIds = useMemo(() => {
    if (selectedProject) {
      return new Set<string>([selectedProject.id]);
    }
    if (allProjectFilter !== 'all') {
      return new Set<string>([allProjectFilter]);
    }
    if (allClientFilter !== 'all') {
      return new Set<string>(
        projects
          .filter((p) => projectMatchesClient(p, allClientFilter, clients))
          .map((p) => p.id)
      );
    }
    return null; // Unfiltered "All Projects"
  }, [selectedProject, allProjectFilter, allClientFilter, projects, clients]);

  useEffect(() => {
    setEditingBilling(false);
    setEditingProjectTitle(false);
    setEditingClientTitle(false);
    setEditingDeadline(false);
    setEditingWeeklyCap(false);
    setEditingTaskId(null);
    setConfirmDeleteProject(false);
  }, [selectedProject?.id]);

  const selectedProjectClient = useMemo(
    () => resolveClientForProject(selectedProject, clients),
    [selectedProject, clients]
  );

  const weeklyCapProgress = useMemo(() => {
    if (!selectedProject) return null;
    return computeWeeklyCapProgress({
      project: selectedProject,
      client: selectedProjectClient,
      projects,
      timeEntries,
      activeTimer,
      elapsedSeconds,
      workweekStart: settings.workweekStart,
    });
  }, [
    selectedProject,
    selectedProjectClient,
    projects,
    timeEntries,
    activeTimer,
    elapsedSeconds,
    settings.workweekStart,
  ]);

  const selectedProjectStaleness = useMemo(() => {
    void replyHistoryVersion;
    if (!selectedProject) return null;
    return getProjectStalenessInfo({
      project: selectedProject,
      timeEntries,
      activeTimer,
    });
  }, [selectedProject, timeEntries, activeTimer, replyHistoryVersion]);

  // Keep local mode toggle synced with active timer
  const currentMode: 'stopwatch' | 'focus_25' =
    activeTimer?.mode === 'focus_25'
      ? 'focus_25'
      : activeTimer
      ? 'stopwatch'
      : draftMode;

  // Lifetime tracked seconds for selected project or All scope (including live session)
  const selectedProjectTotalSeconds = useMemo(() => {
    const saved = timeEntries
      .filter((e) => !scopedProjectIds || scopedProjectIds.has(e.projectId))
      .reduce((sum, e) => sum + e.durationSeconds, 0);
    const live =
      activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
        ? elapsedSeconds
        : 0;
    return saved + live;
  }, [scopedProjectIds, timeEntries, activeTimer, elapsedSeconds]);

  // Project economics summary (single project mode)
  const projectEconomics = useMemo(() => {
    if (!selectedProject) return null;
    const totalHours = selectedProjectTotalSeconds / 3600;
    if (selectedProject.billingType === 'fixed') {
      return {
        type: 'fixed' as const,
        value: selectedProject.fixedAmount,
        effectiveRate: totalHours > 0 ? selectedProject.fixedAmount / totalHours : null,
      };
    }
    return {
      type: 'hourly' as const,
      rate: selectedProject.hourlyRate,
      earned: totalHours * selectedProject.hourlyRate,
    };
  }, [selectedProject, selectedProjectTotalSeconds]);

  // Tasks for the selected project or filtered All Projects (active projects only in All mode)
  const projectTasks = useMemo(() => {
    return tasks
      .filter((t) => {
        if (scopedProjectIds) return scopedProjectIds.has(t.projectId);
        return projectMap.get(t.projectId)?.status !== 'archived';
      })
      .sort((a, b) => {
        if (a.status === 'done' && b.status !== 'done') return 1;
        if (a.status !== 'done' && b.status === 'done') return -1;
        const aOrder =
          typeof a.sortOrder === 'number' ? a.sortOrder : Number.POSITIVE_INFINITY;
        const bOrder =
          typeof b.sortOrder === 'number' ? b.sortOrder : Number.POSITIVE_INFINITY;
        if (aOrder !== bOrder) return aOrder - bOrder;
        return (b.createdAt || '').localeCompare(a.createdAt || '');
      });
  }, [tasks, scopedProjectIds, projectMap]);

  const openTasks = useMemo(
    () => projectTasks.filter((t) => t.status !== 'done'),
    [projectTasks]
  );
  const completedTasks = useMemo(
    () => projectTasks.filter((t) => t.status === 'done'),
    [projectTasks]
  );

  // Total recorded seconds per task (lifetime + active timer)
  const taskRecordedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of timeEntries) {
      if (!entry.taskId) continue;
      map.set(entry.taskId, (map.get(entry.taskId) || 0) + entry.durationSeconds);
    }
    if (activeTimer?.taskId) {
      map.set(
        activeTimer.taskId,
        (map.get(activeTimer.taskId) || 0) + elapsedSeconds
      );
    }
    return map;
  }, [timeEntries, activeTimer, elapsedSeconds]);

  // Today's recorded sessions scoped to selected project (or filtered All scope)
  const todayEntries = useMemo(
    () =>
      timeEntries.filter(
        (e) =>
          e.dateKey === todayKey &&
          (!scopedProjectIds || scopedProjectIds.has(e.projectId))
      ),
    [timeEntries, todayKey, scopedProjectIds]
  );

  const todayTotalSeconds = useMemo(() => {
    const saved = todayEntries.reduce((sum, e) => sum + e.durationSeconds, 0);
    const live =
      activeTimer && (!scopedProjectIds || scopedProjectIds.has(activeTimer.projectId))
        ? elapsedSeconds
        : 0;
    return saved + live;
  }, [todayEntries, activeTimer, scopedProjectIds, elapsedSeconds]);

  // Active timer display metadata
  const activeProject = activeTimer
    ? projectMap.get(activeTimer.projectId) || null
    : null;
  const activeTask = activeTimer?.taskId
    ? tasks.find((t) => t.id === activeTimer.taskId) || null
    : null;

  const displayedClock = useMemo(() => {
    if (currentMode === 'focus_25') {
      const remaining = activeTimer
        ? Math.max(0, FOCUS_25_SECONDS - elapsedSeconds)
        : FOCUS_25_SECONDS;
      return formatTimerClock(remaining);
    }
    return formatTimerClock(activeTimer ? elapsedSeconds : 0);
  }, [currentMode, activeTimer, elapsedSeconds]);

  const focusProgressPercent = useMemo(() => {
    if (currentMode !== 'focus_25' || !activeTimer) return 0;
    return Math.min(100, (elapsedSeconds / FOCUS_25_SECONDS) * 100);
  }, [currentMode, activeTimer, elapsedSeconds]);

  const handleModeSelect = async (mode: 'stopwatch' | 'focus_25') => {
    setDraftMode(mode);
    if (activeTimer) {
      await updateLiveTimer({
        projectId: activeTimer.projectId,
        taskId: activeTimer.taskId,
        description: activeTimer.description,
        workType: activeTimer.workType,
        billable: activeTimer.billable,
        mode: mode as TimerMode,
      });
    }
  };

  const handleAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const title = newTaskTitle.trim();
    if (!title || !resolvedNewTaskProjectId) return;

    const parsedHours = parseFloat(newTaskHours);
    const estimatedMinutes =
      Number.isFinite(parsedHours) && parsedHours > 0
        ? Math.round(Math.min(1000, parsedHours) * 60)
        : 0;

    await createTask({
      projectId: resolvedNewTaskProjectId,
      title,
      notes: '',
      priority: 'medium',
      status: 'todo',
      estimatedMinutes,
      billable: newTaskBillable,
      dueDate: todayKey,
    });
    setNewTaskTitle('');
  };

  const startEditingTask = (task: Task) => {
    setEditingTaskId(task.id);
    setEditTaskTitleValue(task.title);
    const hrs = task.estimatedMinutes > 0 ? Math.round((task.estimatedMinutes / 60) * 100) / 100 : 0;
    setEditTaskHoursValue(hrs > 0 ? String(hrs) : '');
  };

  const handleSaveTaskEdit = async (e: React.FormEvent, taskId: string) => {
    e.preventDefault();
    const cleanedTitle = editTaskTitleValue.trim();
    if (!cleanedTitle) return;
    await updateTaskTitle(taskId, cleanedTitle);

    const parsedHours = parseFloat(editTaskHoursValue);
    const nextMinutes =
      Number.isFinite(parsedHours) && parsedHours >= 0
        ? Math.round(Math.min(1000, parsedHours) * 60)
        : 0;
    await updateTaskEstimate(taskId, nextMinutes);
    setEditingTaskId(null);
  };

  const handleMoveTask = async (taskId: string, direction: 'up' | 'down') => {
    const ids = openTasks.map((t) => t.id);
    const idx = ids.indexOf(taskId);
    if (idx === -1) return;
    const targetIdx = direction === 'up' ? idx - 1 : idx + 1;
    if (targetIdx < 0 || targetIdx >= ids.length) return;
    const nextIds = [...ids];
    [nextIds[idx], nextIds[targetIdx]] = [nextIds[targetIdx], nextIds[idx]];
    await reorderTasks(nextIds);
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
      billable: task.billable !== false,
      mode: draftMode,
    });
  };

  const handlePrimaryTimerButton = async () => {
    if (activeTimer) {
      if (activeTimer.isPaused) {
        await resumeTimer();
      } else {
        await pauseTimer();
      }
      return;
    }

    const targetProject =
      selectedProject ||
      projectMap.get(resolvedNewTaskProjectId) ||
      activeProjects[0] ||
      null;
    const nextTask = targetProject
      ? openTasks.find((t) => t.projectId === targetProject.id)
      : openTasks[0] || null;

    await startTimer({
      projectId: nextTask?.projectId || targetProject?.id || '',
      taskId: nextTask?.id || '',
      description:
        nextTask?.title ||
        (targetProject ? `${targetProject.name} session` : 'Focus session'),
      workType: 'deep_work',
      billable: nextTask ? nextTask.billable !== false : newTaskBillable,
      mode: draftMode,
    });
  };

  const openPricingEditor = () => {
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

  const handleSavePricing = async (e: React.FormEvent) => {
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

  const handleSaveProjectTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    const cleaned = editProjectTitleValue.trim();
    if (!cleaned) return;
    await updateProject(selectedProject.id, {
      name: cleaned,
      client: selectedProject.client,
      clientId: selectedProject.clientId,
      color: selectedProject.color,
      billingType: selectedProject.billingType,
      hourlyRate: selectedProject.hourlyRate,
      fixedAmount: selectedProject.fixedAmount,
      budgetHours: selectedProject.budgetHours,
    });
    setEditingProjectTitle(false);
  };

  const handleSaveClientTitle = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    const cleaned = editClientTitleValue.trim();
    if (!cleaned) return;
    if (selectedProject.clientId) {
      await renameClient(selectedProject.clientId, cleaned);
    } else {
      await updateProject(selectedProject.id, {
        name: selectedProject.name,
        client: cleaned,
        clientId: undefined,
        color: selectedProject.color,
        billingType: selectedProject.billingType,
        hourlyRate: selectedProject.hourlyRate,
        fixedAmount: selectedProject.fixedAmount,
        budgetHours: selectedProject.budgetHours,
      });
    }
    setEditingClientTitle(false);
  };

  const handleSaveDeadline = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    await updateProjectDeadline(selectedProject.id, editDeadlineValue);
    setEditingDeadline(false);
  };

  const handleClearDeadline = async () => {
    if (!selectedProject) return;
    await updateProjectDeadline(selectedProject.id, '');
    setEditDeadlineValue('');
    setEditingDeadline(false);
  };

  const handleSaveWeeklyCap = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedProject) return;
    const trimmed = editWeeklyCapValue.trim();
    const parsed = parseFloat(trimmed);
    const nextCap = trimmed === '' || !Number.isFinite(parsed) || parsed <= 0 ? null : Math.min(168, parsed);
    await updateProjectWeeklyCap(selectedProject.id, nextCap);
    setEditingWeeklyCap(false);
  };

  const handleClearWeeklyCap = async () => {
    if (!selectedProject) return;
    await updateProjectWeeklyCap(selectedProject.id, null);
    setEditWeeklyCapValue('');
    setEditingWeeklyCap(false);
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
        deadline: firstProjDeadline,
      });
      setFirstProjName('');
      setFirstClientName('');
      setFirstProjDeadline('');
      onSelectProject(id);
    } finally {
      setCreatingFirstProj(false);
    }
  };

  // Right Panel: Minimalist Digital Focus Timer + Today's Activity
  const rightPanel = (
    <aside className="w-full xl:w-[320px] 2xl:w-[344px] shrink-0 border-t xl:border-t-0 xl:border-l border-slate-200/80 dark:border-white/[0.07] bg-slate-50/50 dark:bg-[#0D1016] flex flex-col xl:min-h-[calc(100vh-52px)]">
      {/* Digital Timer Block */}
      <div className="p-6 border-b border-slate-200/80 dark:border-white/[0.07]">
        {/* Mode Toggle + Pop-out Mini Timer */}
        <div className="flex items-center justify-between gap-2">
          <div
            className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/60 dark:bg-white/[0.05]"
            role="tablist"
            aria-label="Timer mode"
          >
            <button
              type="button"
              role="tab"
              aria-selected={currentMode === 'stopwatch'}
              onClick={() => void handleModeSelect('stopwatch')}
              className={`px-2.5 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                currentMode === 'stopwatch'
                  ? 'bg-white dark:bg-white/[0.11] text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
              }`}
            >
              Stopwatch
            </button>
            <button
              type="button"
              role="tab"
              aria-selected={currentMode === 'focus_25'}
              onClick={() => void handleModeSelect('focus_25')}
              className={`px-2.5 py-1 text-sm font-medium rounded-md transition-colors whitespace-nowrap ${
                currentMode === 'focus_25'
                  ? 'bg-white dark:bg-white/[0.11] text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
              }`}
            >
              25m Focus
            </button>
          </div>

          <div className="flex items-center gap-1 shrink-0">
            <button
              type="button"
              onClick={() => void toggleAutoPauseIdle()}
              title={
                settings.autoPauseIdleEnabled
                  ? 'Auto-Pause 1m: ON (pauses timer after 1m system idle; click to disable during renders/exports)'
                  : 'Auto-Pause 1m: OFF (click to enable 1m system idle auto-pause)'
              }
              aria-pressed={settings.autoPauseIdleEnabled}
              aria-label={`Auto-Pause 1m: ${settings.autoPauseIdleEnabled ? 'ON' : 'OFF'}`}
              className={`h-7 px-1.5 inline-flex items-center gap-1 rounded-md text-sm font-medium border transition-colors whitespace-nowrap ${
                settings.autoPauseIdleEnabled
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10 border-blue-200/70 dark:border-blue-500/25'
                  : 'text-slate-400 dark:text-slate-400 bg-transparent border-transparent hover:text-slate-700 dark:hover:text-slate-300 hover:bg-slate-200/50 dark:hover:bg-white/[0.05]'
              }`}
            >
              <Timer className="w-3.5 h-3.5 shrink-0" />
              <span className="font-mono tabular-nums">
                1m {settings.autoPauseIdleEnabled ? 'ON' : 'OFF'}
              </span>
            </button>

            <button
              type="button"
              onClick={onOpenPopoutOverlay}
              title={isPopoutOpen ? 'Mini timer open' : 'Float mini timer'}
              aria-label="Float mini timer"
              className={`p-1.5 rounded-md transition-colors ${
                isPopoutOpen
                  ? 'text-blue-600 dark:text-blue-400 bg-blue-50 dark:bg-blue-500/10'
                  : 'text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 hover:bg-slate-200/50 dark:hover:bg-white/[0.05]'
              }`}
            >
              <PictureInPicture2 className="w-4 h-4" />
            </button>
          </div>
        </div>

        {/* Crisp Digital Timer Display */}
        <div className="mt-8 mb-6 text-center">
          <div
            className={`font-mono tabular-nums text-[42px] font-medium tracking-tight leading-none transition-colors ${
              activeTimer && !activeTimer.isPaused
                ? 'text-slate-950 dark:text-white'
                : 'text-slate-800 dark:text-slate-100'
            }`}
          >
            {displayedClock}
          </div>

          {activeTimer?.autoPausedIdle && (
            <div className="mt-2.5 flex justify-center">
              <span className="inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[12.5px] font-medium bg-amber-500/10 text-amber-600 dark:text-amber-400 border border-amber-500/25">
                <span className="w-1.5 h-1.5 rounded-full bg-amber-400" aria-hidden="true" />
                <span>Auto-Paused · Idle</span>
              </span>
            </div>
          )}

          {currentMode === 'focus_25' && activeTimer && (
            <div className="mt-4 h-1 w-full bg-slate-200/80 dark:bg-white/[0.07] rounded-full overflow-hidden">
              <div
                className="h-full bg-blue-600 dark:bg-blue-500 transition-all duration-500"
                style={{ width: `${focusProgressPercent}%` }}
              />
            </div>
          )}

          <p className="mt-3 text-[12.5px] text-slate-500 dark:text-slate-400 truncate px-2">
            {activeTimer ? (
              <>
                <span className="text-slate-700 dark:text-slate-100 font-medium">
                  {activeTask?.title || activeTimer.description || 'Focus session'}
                </span>
                {activeProject && (
                  <span className="text-slate-400 dark:text-slate-400">
                    {' '}
                    · {activeProject.name}
                  </span>
                )}
              </>
            ) : selectedProject ? (
              <span>Ready · {selectedProject.name}</span>
            ) : (
              <span>Ready to focus</span>
            )}
          </p>
        </div>

        {/* Single Primary Start / Pause Action */}
        <button
          type="button"
          onClick={() => void handlePrimaryTimerButton()}
          className={`w-full h-10 inline-flex items-center justify-center gap-2 rounded-lg text-sm font-medium transition-colors ${
            activeTimer && !activeTimer.isPaused
              ? 'bg-slate-900 hover:bg-slate-800 text-white dark:bg-white/12 dark:hover:bg-white/18 dark:text-white'
              : 'bg-blue-600 hover:bg-blue-500 text-white'
          }`}
        >
          {activeTimer && !activeTimer.isPaused ? (
            <>
              <Pause className="w-3.5 h-3.5" />
              <span>Pause</span>
            </>
          ) : (
            <>
              <Play className="w-3.5 h-3.5 fill-current" />
              <span>{activeTimer ? 'Resume' : 'Start'}</span>
            </>
          )}
        </button>

        {/* Quiet Finish / Discard Controls (Only visible while a session is active) */}
        {activeTimer && (
          <div className="mt-2.5 flex items-center justify-between gap-2">
            <button
              type="button"
              onClick={() => void stopAndSaveTimer()}
              className="flex-1 h-8 inline-flex items-center justify-center gap-1.5 rounded-md text-sm font-medium text-slate-700 dark:text-slate-300 bg-white dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200 dark:border-white/[0.08] transition-colors"
            >
              <Square className="w-3 h-3 fill-current" />
              <span>Stop &amp; Save</span>
            </button>
            <button
              type="button"
              onClick={() => void discardTimer()}
              className="px-2.5 h-8 text-sm font-medium text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 transition-colors"
            >
              Discard
            </button>
          </div>
        )}

        {/* Live Input Activity Counters (visible while a session is active) */}
        {activeTimer && (
          <div className="mt-4 pt-3.5 border-t border-slate-200/80 dark:border-white/[0.06] grid grid-cols-3 gap-2">
            <div
              className="rounded-lg bg-slate-100/70 dark:bg-white/[0.03] px-2.5 py-2 text-center"
              title={`Cursor travel: ${formatCursorDistance(liveActivity.mouseDistancePx)}`}
            >
              <div className="inline-flex items-center justify-center gap-1 text-[12.5px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-400">
                <MousePointer2 className="w-2.5 h-2.5" />
                <span>Moves</span>
              </div>
              <p className="mt-0.5 font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                {formatCompactCount(liveActivity.mouseMoves)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-100/70 dark:bg-white/[0.03] px-2.5 py-2 text-center">
              <div className="inline-flex items-center justify-center gap-1 text-[12.5px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-400">
                <MousePointerClick className="w-2.5 h-2.5" />
                <span>Clicks</span>
              </div>
              <p className="mt-0.5 font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                {formatCompactCount(liveActivity.mouseClicks)}
              </p>
            </div>
            <div className="rounded-lg bg-slate-100/70 dark:bg-white/[0.03] px-2.5 py-2 text-center">
              <div className="inline-flex items-center justify-center gap-1 text-[12.5px] font-medium uppercase tracking-wider text-slate-400 dark:text-slate-400">
                <Keyboard className="w-2.5 h-2.5" />
                <span>Keys</span>
              </div>
              <p className="mt-0.5 font-mono tabular-nums text-[12.5px] font-semibold text-slate-800 dark:text-slate-100">
                {formatCompactCount(liveActivity.keyPresses)}
              </p>
            </div>
          </div>
        )}
      </div>

      {/* Today's Activity Section */}
      <div className="flex-1 p-6 flex flex-col min-h-0">
        <div className="flex items-center justify-between gap-2 mb-4">
          <div className="flex items-baseline gap-2 min-w-0">
            <h3 className="text-[12.5px] font-semibold tracking-wide uppercase text-slate-500 dark:text-slate-400">
              Today&apos;s Activity
            </h3>
            {todayTotalSeconds > 0 && (
              <span className="font-mono tabular-nums text-[12.5px] text-slate-400 dark:text-slate-400">
                {formatHoursMinutes(todayTotalSeconds)}
              </span>
            )}
          </div>

          <button
            type="button"
            onClick={() => onOpenManualEntry(null)}
            className="inline-flex items-center gap-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Log manually</span>
          </button>
        </div>

        {todayEntries.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-[12.5px] text-slate-400 dark:text-slate-400 leading-[1.55]">
              No sessions recorded today yet.
            </p>
          </div>
        ) : (
          <ul className="space-y-1 overflow-y-auto -mx-2 px-2">
            {todayEntries.map((entry) => {
              const proj = projectMap.get(entry.projectId);
              const isConfirmingDelete = confirmDeleteEntryId === entry.id;
              return (
                <li
                  key={entry.id}
                  className="group py-2.5 px-2 rounded-md hover:bg-slate-200/40 dark:hover:bg-white/[0.03] transition-colors"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span
                        className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: proj?.color || '#64748B' }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm text-slate-800 dark:text-slate-100 truncate">
                          {entry.description || proj?.name || 'Work session'}
                        </p>
                        <p className="mt-0.5 text-[12.5px] text-slate-400 dark:text-slate-400 font-mono tabular-nums truncate">
                          {proj ? `${proj.name} · ` : ''}
                          {formatTimeRange(entry.startTime, entry.endTime)}
                        </p>
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      <span className="text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-slate-400 mr-0.5">
                        {formatHoursMinutes(entry.durationSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={() => onOpenManualEntry(entry)}
                        aria-label={`Edit "${entry.description || 'time entry'}"`}
                        title="Edit logged hours"
                        className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/70 dark:hover:bg-white/[0.08] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all"
                      >
                        <Pencil className="w-3 h-3" />
                      </button>
                      <button
                        type="button"
                        onClick={() =>
                          setConfirmDeleteEntryId(isConfirmingDelete ? null : entry.id)
                        }
                        aria-label={`Delete "${entry.description || 'time entry'}"`}
                        title="Delete entry"
                        className="w-6 h-6 inline-flex items-center justify-center rounded text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all"
                      >
                        <Trash2 className="w-3 h-3" />
                      </button>
                    </div>
                  </div>

                  {isConfirmingDelete && (
                    <div className="mt-2 p-2 rounded-md bg-white dark:bg-[#141720] border border-red-200 dark:border-red-500/30 flex items-center justify-between gap-2">
                      <span className="text-[12.5px] text-slate-600 dark:text-slate-300">
                        Delete this log?
                      </span>
                      <div className="flex items-center gap-1 shrink-0">
                        <button
                          type="button"
                          onClick={() => setConfirmDeleteEntryId(null)}
                          className="px-2 py-0.5 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100"
                        >
                          Cancel
                        </button>
                        <button
                          type="button"
                          onClick={() => {
                            void deleteEntry(entry.id);
                            setConfirmDeleteEntryId(null);
                          }}
                          className="px-2 py-0.5 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded transition-colors"
                        >
                          Delete
                        </button>
                      </div>
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
      </div>
    </aside>
  );

  // First-run minimal onboarding when no projects exist at all
  if (projects.length === 0) {
    return (
      <div className="flex flex-col xl:flex-row min-h-[calc(100vh-52px)]">
        <div className="flex-1 min-w-0 px-6 sm:px-10 lg:px-14 py-10 lg:py-16">
          <div className="max-w-md mx-auto">
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900 dark:text-slate-100">
              Start your workspace
            </h1>
            <p className="mt-2 text-sm text-slate-500 dark:text-slate-400 leading-[1.55]">
              Add your first client and project to organize tasks and track working hours.
            </p>

            <form
              onSubmit={(e) => void handleCreateFirstProject(e)}
              className="mt-8 space-y-4"
            >
              <div>
                <label className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Client
                </label>
                <input
                  type="text"
                  maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                  value={firstClientName}
                  onChange={(e) => setFirstClientName(e.target.value)}
                  placeholder="e.g., Acme Corp"
                  className="w-full h-10 px-3 text-sm bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] rounded-lg placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Project
                </label>
                <input
                  type="text"
                  required
                  maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                  value={firstProjName}
                  onChange={(e) => setFirstProjName(e.target.value)}
                  placeholder="e.g., Website Redesign"
                  className="w-full h-10 px-3 text-sm bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] rounded-lg placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="grid grid-cols-2 gap-3">
                <div>
                  <span className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    Billing
                  </span>
                  <div className="grid grid-cols-2 gap-1 p-0.5 bg-slate-100 dark:bg-white/[0.06] rounded-lg h-10 items-center">
                    <button
                      type="button"
                      onClick={() => {
                        setFirstProjBillingType('fixed');
                        setFirstProjAmount('1500');
                      }}
                      className={`h-8 text-sm font-medium rounded-md transition-colors ${
                        firstProjBillingType === 'fixed'
                          ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Fixed
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        setFirstProjBillingType('hourly');
                        setFirstProjAmount(String(settings.defaultHourlyRate));
                      }}
                      className={`h-8 text-sm font-medium rounded-md transition-colors ${
                        firstProjBillingType === 'hourly'
                          ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                          : 'text-slate-500 dark:text-slate-400'
                      }`}
                    >
                      Hourly
                    </button>
                  </div>
                </div>

                <div>
                  <label className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                    {firstProjBillingType === 'fixed' ? 'Value ($)' : 'Rate ($/h)'}
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    value={firstProjAmount}
                    onChange={(e) => setFirstProjAmount(e.target.value)}
                    className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500 [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[12.5px] font-medium text-slate-600 dark:text-slate-400 mb-1.5">
                  Deadline <span className="font-normal text-slate-400 dark:text-slate-400">(optional)</span>
                </label>
                <input
                  type="date"
                  value={firstProjDeadline}
                  onChange={(e) => setFirstProjDeadline(e.target.value)}
                  className="w-full h-10 px-3 text-sm font-mono tabular-nums bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                />
              </div>

              <div className="flex items-center gap-2 pt-1">
                {PROJECT_PALETTE.map((hex) => (
                  <button
                    key={hex}
                    type="button"
                    onClick={() => setFirstProjColor(hex)}
                    className={`w-5 h-5 rounded-full transition-transform ${
                      firstProjColor === hex
                        ? 'scale-110 ring-2 ring-offset-2 ring-slate-900 dark:ring-slate-100 dark:ring-offset-[#0B0D12]'
                        : 'opacity-75 hover:opacity-100'
                    }`}
                    style={{ backgroundColor: hex }}
                    aria-label={`Select color ${hex}`}
                  />
                ))}
              </div>

              <div className="flex flex-wrap items-center gap-3 pt-3">
                <button
                  type="submit"
                  disabled={creatingFirstProj || !firstProjName.trim()}
                  className="h-10 inline-flex items-center gap-2 px-4 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-lg transition-colors"
                >
                  <Plus className="w-4 h-4" />
                  <span>Create Project</span>
                </button>
                <button
                  type="button"
                  onClick={() => void loadSampleWorkspace()}
                  className="h-10 px-4 text-sm font-medium text-slate-600 dark:text-slate-300 hover:text-slate-900 dark:hover:text-white border border-slate-200 dark:border-white/[0.1] hover:bg-slate-50 dark:hover:bg-white/[0.04] rounded-lg transition-colors"
                >
                  Load Sample Data
                </button>
              </div>
            </form>
          </div>
        </div>

        {rightPanel}
      </div>
    );
  }

  return (
    <div className="flex flex-col xl:flex-row min-h-[calc(100vh-52px)]">
      {/* Center Main Area: Distraction-Free Project Workspace */}
      <div className="flex-1 min-w-0 px-6 sm:px-10 lg:px-14 py-8 lg:py-10">
        <div className="max-w-[740px] mx-auto">
          {/* Header: Either "All Projects" with Client/Project filters OR single Project header */}
          {isAllScope || !selectedProject ? (
            <header className="pb-7 border-b border-slate-200/80 dark:border-white/[0.07]">
              <div className="flex items-center justify-between gap-3">
                <div>
                  <p className="text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-1.5">
                    Workspace
                  </p>
                  <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-900 dark:text-slate-100">
                    All Projects
                  </h1>
                </div>
                <div className="flex items-center gap-3 shrink-0">
                  <button
                    type="button"
                    onClick={onOpenWrapUp}
                    className="h-8 px-2.5 inline-flex items-center gap-1.5 text-sm font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-[#12151D] hover:bg-slate-100 dark:hover:bg-white/[0.07] border border-slate-200/90 dark:border-white/[0.09] rounded-lg transition-colors whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span>Daily Wrap-Up</span>
                  </button>
                  <div className="text-right">
                    <span className="font-mono tabular-nums text-lg font-semibold text-slate-900 dark:text-slate-100">
                      {formatDecimalHours(selectedProjectTotalSeconds, 2)}
                    </span>
                    <p className="text-[12.5px] text-slate-500 dark:text-slate-400">
                      {openTasks.length} open {openTasks.length === 1 ? 'task' : 'tasks'}
                    </p>
                  </div>
                </div>
              </div>

              {/* Clean inline Client & Project filter bar */}
              <div className="mt-4 flex flex-wrap items-center gap-2.5">
                <select
                  aria-label="Filter focus tasks by client"
                  value={allClientFilter}
                  onChange={(e) => setAllClientFilter(e.target.value)}
                  className="h-8 px-2.5 text-sm bg-white dark:bg-[#12151D] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="all">All Clients ({clients.length})</option>
                  {clients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter focus tasks by project"
                  value={allProjectFilter}
                  onChange={(e) => setAllProjectFilter(e.target.value)}
                  className="h-8 px-2.5 text-sm bg-white dark:bg-[#12151D] text-slate-700 dark:text-slate-100 border border-slate-200 dark:border-white/[0.1] rounded-lg focus:outline-none focus:border-blue-500"
                >
                  <option value="all">
                    All Active Projects ({allScopeAvailableProjects.length})
                  </option>
                  {allScopeAvailableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {allClientFilter === 'all' && p.client ? `${p.client} · ` : ''}
                      {p.name}
                    </option>
                  ))}
                </select>

                {(allClientFilter !== 'all' || allProjectFilter !== 'all') && (
                  <button
                    type="button"
                    onClick={() => {
                      setAllClientFilter('all');
                      setAllProjectFilter('all');
                    }}
                    className="inline-flex items-center gap-1 px-2 h-8 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors"
                  >
                    <RotateCcw className="w-3 h-3" />
                    <span>Reset</span>
                  </button>
                )}
              </div>
            </header>
          ) : (
            <header className="pb-7 border-b border-slate-200/80 dark:border-white/[0.07]">
            <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-slate-400 mb-2">
              {editingClientTitle ? (
                <form
                  onSubmit={(e) => void handleSaveClientTitle(e)}
                  className="inline-flex items-center gap-1"
                >
                  <input
                    type="text"
                    autoFocus
                    maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                    value={editClientTitleValue}
                    onChange={(e) => setEditClientTitleValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingClientTitle(false);
                    }}
                    aria-label="Edit client name"
                    className="h-6 px-2 text-sm bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.15] rounded focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={!editClientTitleValue.trim()}
                    aria-label="Save client name"
                    className="p-1 text-emerald-600 dark:text-emerald-400 hover:bg-emerald-50 dark:hover:bg-emerald-500/10 rounded disabled:opacity-40"
                  >
                    <Check className="w-3.5 h-3.5" />
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingClientTitle(false)}
                    aria-label="Cancel client edit"
                    className="p-1 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <button
                  type="button"
                  onClick={() => {
                    setEditClientTitleValue(selectedProject.client || 'Personal');
                    setEditingClientTitle(true);
                  }}
                  title="Edit client name"
                  className="group/client inline-flex items-center gap-1 hover:text-slate-900 dark:hover:text-slate-100 transition-colors"
                >
                  <span>{selectedProject.client || 'Personal'}</span>
                  <Pencil className="w-2.5 h-2.5 opacity-0 group-hover/client:opacity-100 transition-opacity" />
                </button>
              )}
              <ChevronRight className="w-3.5 h-3.5 text-slate-300 dark:text-slate-400 shrink-0" />
              <span className="text-slate-700 dark:text-slate-300 truncate">
                {selectedProject.name}
              </span>
            </div>

            <div className="flex items-center justify-between gap-3">
              {editingProjectTitle ? (
                <form
                  onSubmit={(e) => void handleSaveProjectTitle(e)}
                  className="flex-1 flex items-center gap-2 min-w-0"
                >
                  <span
                    className="w-2.5 h-2.5 rounded-full shrink-0"
                    style={{ backgroundColor: selectedProject.color }}
                    aria-hidden="true"
                  />
                  <input
                    type="text"
                    autoFocus
                    maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                    value={editProjectTitleValue}
                    onChange={(e) => setEditProjectTitleValue(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Escape') setEditingProjectTitle(false);
                    }}
                    aria-label="Edit project name"
                    className="flex-1 min-w-0 h-9 px-2.5 text-lg font-semibold bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.15] rounded-lg focus:outline-none focus:border-blue-500"
                  />
                  <button
                    type="submit"
                    disabled={!editProjectTitleValue.trim()}
                    className="h-8 inline-flex items-center gap-1 px-2.5 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-md transition-colors shrink-0"
                  >
                    <Check className="w-3.5 h-3.5" />
                    <span>Save</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => setEditingProjectTitle(false)}
                    aria-label="Cancel project rename"
                    className="h-8 px-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-md shrink-0"
                  >
                    <X className="w-3.5 h-3.5" />
                  </button>
                </form>
              ) : (
                <div className="flex items-center gap-3 min-w-0">
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      selectedProject.status === 'archived' ? 'opacity-50' : ''
                    }`}
                    style={{ backgroundColor: selectedProject.color }}
                    aria-hidden="true"
                  />
                  <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-900 dark:text-slate-100 truncate">
                    {selectedProject.name}
                  </h1>
                  {selectedProject.status === 'archived' && (
                    <span className="text-[12.5px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                      Archived
                    </span>
                  )}
                </div>
              )}

              {!editingProjectTitle &&
                (!confirmDeleteProject ? (
                  <div className="flex items-center gap-1.5 shrink-0">
                    {selectedProjectStaleness?.isStale && (
                      <button
                        type="button"
                        onClick={() =>
                          onDraftCheckIn({
                            projectId: selectedProject.id,
                            projectName: selectedProject.name,
                            clientName:
                              selectedProjectClient?.name || selectedProject.client || '',
                            daysSinceActivity: selectedProjectStaleness.daysSinceActivity,
                          })
                        }
                        title={`No activity or reply for ${selectedProjectStaleness.daysSinceActivity} days — draft a quick check-in`}
                        className="inline-flex items-center gap-1.5 h-7 px-2.5 text-sm font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200/80 dark:border-amber-500/25 rounded-md transition-colors whitespace-nowrap"
                      >
                        <Mail className="w-3.5 h-3.5 shrink-0" />
                        <span>Draft Check-In</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={onOpenWrapUp}
                      title="Open today's end-of-day digest"
                      className="inline-flex items-center gap-1.5 h-7 px-2.5 text-sm font-medium text-slate-600 dark:text-slate-300 bg-slate-50 dark:bg-white/[0.04] hover:bg-slate-100 dark:hover:bg-white/[0.08] border border-slate-200/80 dark:border-white/[0.08] rounded-md transition-colors whitespace-nowrap"
                    >
                      <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                      <span className="hidden sm:inline">Daily Wrap-Up</span>
                    </button>
                    {selectedProject.status === 'active' ? (
                      <button
                        type="button"
                        onClick={() => void toggleProjectStatus(selectedProject.id, 'archived')}
                        className="inline-flex items-center gap-1.5 px-2 py-1 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] rounded-md transition-colors whitespace-nowrap"
                        aria-label={`Archive project ${selectedProject.name}`}
                        title="Archive finished project"
                      >
                        <Archive className="w-3.5 h-3.5" />
                        <span className="hidden sm:inline">Archive</span>
                      </button>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void toggleProjectStatus(selectedProject.id, 'active')}
                        className="inline-flex items-center gap-1.5 px-2.5 py-1 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors whitespace-nowrap"
                        aria-label={`Restore project ${selectedProject.name}`}
                        title="Restore project to active"
                      >
                        <ArchiveRestore className="w-3.5 h-3.5" />
                        <span>Restore</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => {
                        setEditProjectTitleValue(selectedProject.name);
                        setEditingProjectTitle(true);
                      }}
                      className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-100 dark:hover:bg-white/[0.06] rounded-md transition-colors"
                      aria-label={`Edit project name ${selectedProject.name}`}
                      title="Rename project"
                    >
                      <Pencil className="w-3.5 h-3.5" />
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteProject(true)}
                      className="p-1.5 text-slate-400 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-500/10 rounded-md transition-colors"
                      aria-label={`Delete project ${selectedProject.name}`}
                      title="Delete project"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ) : (
                  <div className="flex items-center gap-1.5 shrink-0">
                    <span className="text-[12.5px] text-slate-500 dark:text-slate-400">
                      Delete project?
                    </span>
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteProject(false)}
                      className="px-2 py-1 text-sm text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 rounded"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        void deleteProject(selectedProject.id);
                        setConfirmDeleteProject(false);
                      }}
                      className="px-2.5 py-1 text-sm font-medium text-white bg-red-600 hover:bg-red-500 rounded-md transition-colors"
                    >
                      Delete
                    </button>
                  </div>
                ))}
            </div>

            {selectedProject.status === 'archived' && (
              <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                <div className="flex items-center gap-2 text-[12.5px] text-slate-600 dark:text-slate-400 min-w-0">
                  <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                  <span>
                    This project is archived. All tasks and tracked hours are safely preserved.
                  </span>
                </div>
                <button
                  type="button"
                  onClick={() => void toggleProjectStatus(selectedProject.id, 'active')}
                  className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors whitespace-nowrap shrink-0"
                >
                  <ArchiveRestore className="w-3.5 h-3.5" />
                  <span>Restore to Active</span>
                </button>
              </div>
            )}

            {/* Quiet inline project metrics (no cards, no pills, no duplicate buttons) */}
            {!editingBilling ? (
              <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 text-sm text-slate-500 dark:text-slate-400">
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-800 dark:text-slate-100 font-mono tabular-nums">
                    {projectEconomics?.type === 'fixed'
                      ? `Fixed ${formatCurrency(projectEconomics.value)}`
                      : `Hourly ${formatCurrency(projectEconomics?.rate || 0)}/h`}
                  </span>
                  {projectEconomics?.type === 'fixed' &&
                    projectEconomics.effectiveRate !== null && (
                      <span className="text-[12.5px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                        ({formatCurrency(projectEconomics.effectiveRate, 2)}/h effective)
                      </span>
                    )}
                  {projectEconomics?.type === 'hourly' && projectEconomics.earned > 0 && (
                    <span className="text-[12.5px] font-mono tabular-nums text-emerald-600 dark:text-emerald-400">
                      ({formatCurrency(projectEconomics.earned, 2)} earned)
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={openPricingEditor}
                    className="p-1 text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 rounded transition-colors"
                    aria-label="Edit project pricing"
                    title="Edit pricing"
                  >
                    <Pencil className="w-3 h-3" />
                  </button>
                </div>

                <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                  |
                </span>

                <div className="flex items-center gap-1.5">
                  <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-slate-100">
                    {formatDecimalHours(selectedProjectTotalSeconds, 2)}
                  </span>
                  <span>tracked</span>
                </div>

                <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                  |
                </span>

                {editingDeadline ? (
                  <form
                    onSubmit={(e) => void handleSaveDeadline(e)}
                    className="inline-flex flex-wrap items-center gap-1.5"
                  >
                    <input
                      type="date"
                      autoFocus
                      aria-label="Project deadline"
                      value={editDeadlineValue}
                      onChange={(e) => setEditDeadlineValue(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === 'Escape') setEditingDeadline(false);
                      }}
                      className="h-7 px-2 text-sm font-mono tabular-nums bg-white dark:bg-[#12151D] text-slate-900 dark:text-slate-100 border border-slate-300 dark:border-white/[0.15] rounded-md focus:outline-none focus:border-blue-500"
                    />
                    <button
                      type="submit"
                      className="h-7 inline-flex items-center gap-1 px-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors"
                    >
                      <Check className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                    {selectedProject.deadline && (
                      <button
                        type="button"
                        onClick={() => void handleClearDeadline()}
                        className="h-7 px-2 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingDeadline(false)}
                      aria-label="Cancel deadline edit"
                      className="h-7 px-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-md"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : (() => {
                  const deadlineMeta = getDeadlineMeta(
                    selectedProject.deadline,
                    selectedProject.status === 'archived'
                  );
                  if (deadlineMeta) {
                    const toneClass =
                      deadlineMeta.tone === 'overdue'
                        ? 'text-red-600 dark:text-red-400'
                        : deadlineMeta.tone === 'soon'
                          ? 'text-amber-600 dark:text-amber-400'
                          : deadlineMeta.tone === 'archived'
                            ? 'text-slate-400 dark:text-slate-400'
                            : 'text-slate-700 dark:text-slate-100';
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          setEditDeadlineValue(selectedProject.deadline || '');
                          setEditingDeadline(true);
                        }}
                        title="Edit project deadline"
                        className={`group/deadline inline-flex items-center gap-1.5 hover:opacity-85 transition-opacity ${toneClass}`}
                      >
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-medium font-mono tabular-nums">
                          Due {deadlineMeta.formattedDate}
                        </span>
                        <span className="text-[12.5px] opacity-80">
                          ({deadlineMeta.relativeLabel})
                        </span>
                        <Pencil className="w-3 h-3 opacity-0 group-hover/deadline:opacity-100 transition-opacity text-slate-400 dark:text-slate-400" />
                      </button>
                    );
                  }
                  return (
                    <button
                      type="button"
                      onClick={() => {
                        setEditDeadlineValue('');
                        setEditingDeadline(true);
                      }}
                      className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 transition-colors"
                    >
                      <Calendar className="w-3.5 h-3.5" />
                      <span>Add deadline</span>
                    </button>
                  );
                })()}

                <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                  |
                </span>

                {/* Compact Weekly Hour Cap Progress Bar & Inline Editor */}
                {editingWeeklyCap ? (
                  <form
                    onSubmit={(e) => void handleSaveWeeklyCap(e)}
                    className="inline-flex flex-wrap items-center gap-1.5"
                  >
                    <div className="inline-flex items-center h-7 px-2 bg-white dark:bg-[#12151D] border border-slate-300 dark:border-white/[0.15] rounded-md">
                      <input
                        type="number"
                        min="0"
                        max="168"
                        step="0.5"
                        autoFocus
                        aria-label="Weekly hour cap"
                        placeholder="20"
                        value={editWeeklyCapValue}
                        onChange={(e) => setEditWeeklyCapValue(e.target.value)}
                        onKeyDown={(e) => {
                          if (e.key === 'Escape') setEditingWeeklyCap(false);
                        }}
                        className="w-12 text-right font-mono tabular-nums text-sm bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                      />
                      <span className="ml-1 text-[12.5px] text-slate-400">h/wk</span>
                    </div>
                    <button
                      type="submit"
                      className="h-7 inline-flex items-center gap-1 px-2 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors"
                    >
                      <Check className="w-3 h-3" />
                      <span>Save</span>
                    </button>
                    {selectedProject.weeklyHourCap && (
                      <button
                        type="button"
                        onClick={() => void handleClearWeeklyCap()}
                        className="h-7 px-2 text-sm font-medium text-slate-500 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 rounded-md transition-colors"
                      >
                        Clear
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => setEditingWeeklyCap(false)}
                      aria-label="Cancel weekly cap edit"
                      className="h-7 px-1.5 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-md"
                    >
                      <X className="w-3.5 h-3.5" />
                    </button>
                  </form>
                ) : weeklyCapProgress ? (
                  <button
                    type="button"
                    onClick={() => {
                      setEditWeeklyCapValue(
                        selectedProject.weeklyHourCap
                          ? String(selectedProject.weeklyHourCap)
                          : String(weeklyCapProgress.capHours)
                      );
                      setEditingWeeklyCap(true);
                    }}
                    title={`This week: ${weeklyCapProgress.loggedHours.toFixed(1)}h / ${weeklyCapProgress.capHours}h (${Math.round(weeklyCapProgress.percent)}%)${weeklyCapProgress.scope === 'client' ? ' · Client cap' : ''} — click to adjust`}
                    className="group/cap inline-flex items-center gap-2 hover:opacity-90 transition-opacity"
                  >
                    <span
                      className={`font-mono tabular-nums text-[12.5px] font-medium ${
                        weeklyCapProgress.tone === 'red'
                          ? 'text-red-600 dark:text-red-400'
                          : weeklyCapProgress.tone === 'amber'
                            ? 'text-amber-600 dark:text-amber-400'
                            : 'text-slate-700 dark:text-slate-100'
                      }`}
                    >
                      {weeklyCapProgress.loggedHours.toFixed(1)}h / {weeklyCapProgress.capHours}h
                    </span>
                    <span className="w-20 h-1.5 rounded-full bg-slate-200 dark:bg-white/[0.08] overflow-hidden shrink-0">
                      <span
                        className={`block h-full rounded-full transition-all ${
                          weeklyCapProgress.tone === 'red'
                            ? 'bg-red-500'
                            : weeklyCapProgress.tone === 'amber'
                              ? 'bg-amber-400'
                              : 'bg-blue-500'
                        }`}
                        style={{ width: `${Math.min(100, weeklyCapProgress.percent)}%` }}
                      />
                    </span>
                    <Pencil className="w-3 h-3 opacity-0 group-hover/cap:opacity-100 transition-opacity text-slate-400 dark:text-slate-400" />
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => {
                      setEditWeeklyCapValue('');
                      setEditingWeeklyCap(true);
                    }}
                    className="inline-flex items-center gap-1.5 text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 transition-colors"
                  >
                    <Gauge className="w-3.5 h-3.5" />
                    <span>Weekly cap</span>
                  </button>
                )}
              </div>
            ) : (
              <form
                onSubmit={(e) => void handleSavePricing(e)}
                className="mt-4 flex flex-wrap items-center gap-2"
              >
                <div className="inline-flex items-center p-0.5 rounded-md bg-slate-100 dark:bg-white/[0.06]">
                  <button
                    type="button"
                    onClick={() => {
                      setEditBillingType('fixed');
                      if (editBillingType !== 'fixed' && !selectedProject.fixedAmount) {
                        setEditAmountValue('1500');
                      }
                    }}
                    className={`px-2.5 py-1 text-sm font-medium rounded transition-colors ${
                      editBillingType === 'fixed'
                        ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Fixed
                  </button>
                  <button
                    type="button"
                    onClick={() => {
                      setEditBillingType('hourly');
                      if (editBillingType !== 'hourly' && !selectedProject.hourlyRate) {
                        setEditAmountValue(String(settings.defaultHourlyRate));
                      }
                    }}
                    className={`px-2.5 py-1 text-sm font-medium rounded transition-colors ${
                      editBillingType === 'hourly'
                        ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-slate-100'
                        : 'text-slate-500 dark:text-slate-400'
                    }`}
                  >
                    Hourly
                  </button>
                </div>

                <div className="inline-flex items-center bg-white dark:bg-[#12151D] border border-slate-200 dark:border-white/[0.1] rounded-md px-2.5 h-8">
                  <span className="text-[12.5px] text-slate-400 mr-1">$</span>
                  <input
                    type="number"
                    min="0"
                    step="any"
                    autoFocus
                    value={editAmountValue}
                    onChange={(e) => setEditAmountValue(e.target.value)}
                    className="w-20 font-mono tabular-nums text-sm font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                  />
                  {editBillingType === 'hourly' && (
                    <span className="text-[12.5px] text-slate-400 ml-1">/h</span>
                  )}
                </div>

                <button
                  type="submit"
                  className="h-8 inline-flex items-center gap-1 px-3 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 rounded-md transition-colors"
                >
                  <Check className="w-3.5 h-3.5" />
                  <span>Save</span>
                </button>
                <button
                  type="button"
                  onClick={() => setEditingBilling(false)}
                  className="h-8 px-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-md"
                  aria-label="Cancel pricing edit"
                >
                  <X className="w-3.5 h-3.5" />
                </button>
              </form>
            )}
          </header>
          )}

          {/* Simple To-Do List Section */}
          <section className="pt-7">
            {/* Clean Task Input Bar + Quick & Custom Hour Selector */}
            <form
              onSubmit={(e) => void handleAddTask(e)}
              className="flex flex-col sm:flex-row items-stretch sm:items-center gap-2 p-1.5 rounded-xl bg-slate-50/90 dark:bg-[#12151D] border border-slate-200/80 dark:border-white/[0.08] focus-within:border-slate-300 dark:focus-within:border-white/20 transition-colors"
            >
              {isAllScope && allProjectFilter === 'all' && allScopeAvailableProjects.length > 0 && (
                <select
                  aria-label="Project for new task"
                  value={resolvedNewTaskProjectId}
                  onChange={(e) => setNewTaskProjectId(e.target.value)}
                  className="h-9 max-w-[160px] px-2.5 text-sm font-medium bg-white dark:bg-[#0D1016] text-slate-700 dark:text-slate-100 border border-slate-200/80 dark:border-white/[0.08] rounded-lg focus:outline-none focus:border-blue-500 shrink-0"
                >
                  {allScopeAvailableProjects.map((p) => (
                    <option key={p.id} value={p.id}>
                      {p.name}
                    </option>
                  ))}
                </select>
              )}

              <input
                type="text"
                maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                value={newTaskTitle}
                onChange={(e) => setNewTaskTitle(e.target.value)}
                placeholder="Add a task..."
                className="flex-1 min-w-0 h-9 px-3 text-sm bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 dark:placeholder:text-slate-400 focus:outline-none"
              />

              <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 px-1 sm:px-0">
                <div
                  className="inline-flex items-center gap-0.5 p-0.5 rounded-lg bg-slate-200/60 dark:bg-white/[0.05]"
                  role="group"
                  aria-label="Task time estimate"
                >
                  {ESTIMATE_OPTIONS.map((opt) => {
                    const presetHours = String(opt.minutes / 60);
                    const parsed =
                      newTaskHours.trim() === '' ? NaN : parseFloat(newTaskHours);
                    const isSelected =
                      Number.isFinite(parsed) && parsed === opt.minutes / 60;
                    return (
                      <button
                        key={opt.label}
                        type="button"
                        onClick={() => setNewTaskHours(presetHours)}
                        className={`px-2 py-1 text-sm font-mono tabular-nums rounded-md transition-colors ${
                          isSelected
                            ? 'bg-white dark:bg-white/[0.14] text-slate-900 dark:text-white font-medium'
                            : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
                        }`}
                      >
                        {opt.label}
                      </button>
                    );
                  })}

                  <span
                    className="mx-0.5 h-4 w-px bg-slate-300/80 dark:bg-white/[0.1]"
                    aria-hidden="true"
                  />

                  <div
                    className="inline-flex items-center bg-white dark:bg-[#0D1016] rounded-md px-1.5 h-6 border border-slate-200/80 dark:border-white/[0.08]"
                    title="Custom estimated hours"
                  >
                    <input
                      type="number"
                      min="0"
                      max="1000"
                      step="0.25"
                      value={newTaskHours}
                      onChange={(e) => setNewTaskHours(e.target.value)}
                      placeholder="0"
                      aria-label="Custom estimated hours"
                      className="w-10 text-right font-mono tabular-nums text-sm font-medium bg-transparent text-slate-900 dark:text-slate-100 placeholder:text-slate-400 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                    />
                    <span className="ml-0.5 text-[12.5px] font-mono text-slate-400 dark:text-slate-400">
                      h
                    </span>
                  </div>
                </div>

                <label
                  className={`h-8 inline-flex items-center gap-1.5 px-2.5 rounded-lg border text-[12.5px] font-medium cursor-pointer select-none transition-colors shrink-0 ${
                    newTaskBillable
                      ? 'bg-emerald-500/10 border-emerald-500/30 text-emerald-700 dark:text-emerald-300'
                      : 'bg-white dark:bg-[#0D1016] border-slate-200/80 dark:border-white/[0.08] text-slate-500 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-100'
                  }`}
                  title={
                    newTaskBillable
                      ? 'Billable task (click to uncheck)'
                      : 'Non-billable task (click to mark billable)'
                  }
                >
                  <input
                    type="checkbox"
                    checked={newTaskBillable}
                    onChange={(e) => setNewTaskBillable(e.target.checked)}
                    className="sr-only"
                    aria-label="Billable task"
                  />
                  <span
                    className={`w-3.5 h-3.5 rounded-[4px] inline-flex items-center justify-center border transition-colors ${
                      newTaskBillable
                        ? 'bg-emerald-600 border-emerald-600 text-white'
                        : 'border-slate-300 dark:border-slate-600 bg-transparent text-transparent'
                    }`}
                  >
                    <Check className="w-2.5 h-2.5 stroke-[3]" />
                  </span>
                  <span>Billable</span>
                </label>

                <button
                  type="submit"
                  disabled={!newTaskTitle.trim()}
                  className="h-8 inline-flex items-center gap-1 px-3 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-35 rounded-lg transition-colors whitespace-nowrap shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              </div>
            </form>

            {/* Task Rows */}
            <div className="mt-6">
              {projectTasks.length === 0 ? (
                <div className="py-16 text-center">
                  <p className="text-sm text-slate-500 dark:text-slate-400">
                    {selectedProject
                      ? `No tasks in ${selectedProject.name} yet.`
                      : 'No tasks match the current filter.'}
                  </p>
                  <p className="mt-1 text-[12.5px] text-slate-400 dark:text-slate-400">
                    Add a task above and click it to begin tracking time.
                  </p>
                </div>
              ) : (
                <>
                  {/* Open Tasks */}
                  {openTasks.length > 0 && (
                    <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                      {openTasks.map((task, taskIndex) => {
                        const isRunningThis =
                          activeTimer?.taskId === task.id && !activeTimer.isPaused;
                        const isPausedThis =
                          activeTimer?.taskId === task.id && activeTimer.isPaused;
                        const recordedSecs = taskRecordedMap.get(task.id) || 0;
                        const isEditingThis = editingTaskId === task.id;
                        const isFirstTask = taskIndex === 0;
                        const isLastTask = taskIndex === openTasks.length - 1;

                        if (isEditingThis) {
                          return (
                            <li key={task.id} className="py-2.5">
                              <form
                                onSubmit={(e) => void handleSaveTaskEdit(e, task.id)}
                                className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2 rounded-lg bg-slate-50 dark:bg-[#12151D] border border-slate-200 dark:border-white/[0.1]"
                              >
                                <input
                                  type="text"
                                  autoFocus
                                  maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                                  value={editTaskTitleValue}
                                  onChange={(e) => setEditTaskTitleValue(e.target.value)}
                                  onKeyDown={(e) => {
                                    if (e.key === 'Escape') setEditingTaskId(null);
                                  }}
                                  aria-label="Edit task title"
                                  className="flex-1 min-w-0 h-8 px-2 text-sm bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100 border border-slate-200 dark:border-white/[0.08] rounded-md focus:outline-none focus:border-blue-500"
                                />
                                <div className="inline-flex items-center bg-white dark:bg-[#0D1016] border border-slate-200 dark:border-white/[0.08] rounded-md px-2 h-8 shrink-0">
                                  <input
                                    type="number"
                                    min="0"
                                    max="1000"
                                    step="0.25"
                                    value={editTaskHoursValue}
                                    onChange={(e) => setEditTaskHoursValue(e.target.value)}
                                    onKeyDown={(e) => {
                                      if (e.key === 'Escape') setEditingTaskId(null);
                                    }}
                                    placeholder="0"
                                    aria-label="Edit estimated hours"
                                    className="w-12 text-right font-mono tabular-nums text-sm font-medium bg-transparent text-slate-900 dark:text-slate-100 focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                  />
                                  <span className="ml-1 text-[12.5px] font-mono text-slate-400">h</span>
                                </div>
                                <button
                                  type="submit"
                                  disabled={!editTaskTitleValue.trim()}
                                  aria-label="Save task"
                                  className="h-8 px-2.5 inline-flex items-center gap-1 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-md transition-colors shrink-0"
                                >
                                  <Check className="w-3.5 h-3.5" />
                                  <span>Save</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setEditingTaskId(null)}
                                  aria-label="Cancel task edit"
                                  className="h-8 px-2 text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 rounded-md shrink-0"
                                >
                                  <X className="w-3.5 h-3.5" />
                                </button>
                              </form>
                            </li>
                          );
                        }

                        return (
                          <li
                            key={task.id}
                            className={`group flex items-center gap-2.5 py-3 px-2 -mx-2 rounded-lg transition-colors ${
                              isRunningThis
                                ? 'bg-blue-50/60 dark:bg-blue-500/[0.07]'
                                : 'hover:bg-slate-50 dark:hover:bg-white/[0.025]'
                            }`}
                          >
                            {/* Checkbox */}
                            <button
                              type="button"
                              onClick={() => void setTaskStatus(task.id, 'done')}
                              aria-label={`Mark "${task.title}" complete`}
                              className="text-slate-300 dark:text-slate-400 hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                            >
                              <Circle className="w-[18px] h-[18px]" />
                            </button>

                            {/* Clicking the task title starts/toggles tracking time */}
                            <button
                              type="button"
                              onClick={() => void handleToggleTaskTimer(task)}
                              className="flex-1 min-w-0 text-left py-0.5"
                              title={
                                isRunningThis
                                  ? 'Pause tracking this task'
                                  : 'Click to track time for this task'
                              }
                            >
                              <span
                                className={`block text-sm truncate transition-colors ${
                                  isRunningThis
                                    ? 'text-blue-700 dark:text-blue-300 font-medium'
                                    : 'text-slate-800 dark:text-slate-100 group-hover:text-slate-950 dark:group-hover:text-white'
                                }`}
                              >
                                {task.title}
                              </span>
                              {isAllScope && (() => {
                                const proj = projectMap.get(task.projectId);
                                if (!proj) return null;
                                return (
                                  <span className="mt-0.5 inline-flex items-center gap-1.5 text-[12.5px] text-slate-400 dark:text-slate-400">
                                    <span
                                      className="w-1.5 h-1.5 rounded-full shrink-0"
                                      style={{ backgroundColor: proj.color }}
                                      aria-hidden="true"
                                    />
                                    <span className="truncate">
                                      {proj.client ? `${proj.client} · ` : ''}
                                      {proj.name}
                                    </span>
                                  </span>
                                );
                              })()}
                            </button>

                            {/* Quiet tracked / estimate figure */}
                            <span className="font-mono tabular-nums text-[12.5px] text-slate-400 dark:text-slate-400 shrink-0">
                              {recordedSecs > 0 ? (
                                <>
                                  <span
                                    className={
                                      isRunningThis
                                        ? 'text-blue-600 dark:text-blue-400 font-medium'
                                        : 'text-slate-600 dark:text-slate-300'
                                    }
                                  >
                                    {formatHoursMinutes(recordedSecs)}
                                  </span>
                                  {task.estimatedMinutes > 0 && (
                                    <span>
                                      {' '}
                                      / {formatMinutesAsDuration(task.estimatedMinutes)}
                                    </span>
                                  )}
                                </>
                              ) : task.estimatedMinutes > 0 ? (
                                formatMinutesAsDuration(task.estimatedMinutes)
                              ) : null}
                            </span>

                            {/* Per-task Billable check mark toggle */}
                            {(() => {
                              const isTaskBillable = task.billable !== false;
                              return (
                                <button
                                  type="button"
                                  onClick={() =>
                                    void updateTaskBillable(task.id, !isTaskBillable)
                                  }
                                  aria-pressed={isTaskBillable}
                                  aria-label={
                                    isTaskBillable
                                      ? `Mark "${task.title}" non-billable`
                                      : `Mark "${task.title}" billable`
                                  }
                                  title={
                                    isTaskBillable
                                      ? 'Billable (click to mark non-billable)'
                                      : 'Non-billable (click to mark billable)'
                                  }
                                  className={`h-7 px-1.5 inline-flex items-center gap-1 rounded-md border text-sm font-medium transition-colors shrink-0 ${
                                    isTaskBillable
                                      ? 'bg-emerald-500/10 border-emerald-500/25 text-emerald-700 dark:text-emerald-300 hover:bg-emerald-500/15'
                                      : 'bg-transparent border-slate-200/80 dark:border-white/[0.08] text-slate-400 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-300'
                                  }`}
                                >
                                  <span
                                    className={`w-3 h-3 rounded-[3px] inline-flex items-center justify-center border transition-colors ${
                                      isTaskBillable
                                        ? 'bg-emerald-600 border-emerald-600 text-white'
                                        : 'border-slate-300 dark:border-slate-600 bg-transparent text-transparent'
                                    }`}
                                  >
                                    <Check className="w-2 h-2 stroke-[3]" />
                                  </span>
                                  <DollarSign className="w-3 h-3 -ml-0.5" />
                                </button>
                              );
                            })()}

                            {/* Single Play / Pause trigger */}
                            <button
                              type="button"
                              onClick={() => void handleToggleTaskTimer(task)}
                              aria-label={
                                isRunningThis
                                  ? `Pause "${task.title}"`
                                  : `Start tracking "${task.title}"`
                              }
                              title={
                                isRunningThis
                                  ? 'Pause timer'
                                  : isPausedThis
                                  ? 'Resume timer'
                                  : 'Start tracking'
                              }
                              className={`w-7 h-7 inline-flex items-center justify-center rounded-md transition-colors shrink-0 ${
                                isRunningThis
                                  ? 'bg-blue-600 text-white'
                                  : isPausedThis
                                  ? 'bg-amber-500/20 text-amber-600 dark:text-amber-400'
                                  : 'text-slate-400 dark:text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10'
                              }`}
                            >
                              {isRunningThis ? (
                                <Pause className="w-3.5 h-3.5" />
                              ) : (
                                <Play className="w-3.5 h-3.5 fill-current" />
                              )}
                            </button>

                            {/* Priority Reorder Controls (Up / Down) */}
                            {openTasks.length > 1 && (
                              <div className="inline-flex items-center gap-0.5 shrink-0">
                                <button
                                  type="button"
                                  disabled={isFirstTask}
                                  onClick={() => void handleMoveTask(task.id, 'up')}
                                  aria-label={`Move "${task.title}" up`}
                                  title="Move up (higher priority)"
                                  className="w-6 h-7 inline-flex items-center justify-center rounded-md text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                >
                                  <ArrowUp className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  disabled={isLastTask}
                                  onClick={() => void handleMoveTask(task.id, 'down')}
                                  aria-label={`Move "${task.title}" down`}
                                  title="Move down (lower priority)"
                                  className="w-6 h-7 inline-flex items-center justify-center rounded-md text-slate-400 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] disabled:opacity-25 disabled:pointer-events-none transition-colors"
                                >
                                  <ArrowDown className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}

                            {/* Subtle Hover Edit & Delete */}
                            <button
                              type="button"
                              onClick={() => startEditingTask(task)}
                              aria-label={`Edit "${task.title}"`}
                              title="Edit task"
                              className="w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-300 dark:text-slate-400 hover:text-slate-700 dark:hover:text-slate-100 hover:bg-slate-200/60 dark:hover:bg-white/[0.06] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>

                            <button
                              type="button"
                              onClick={() => void deleteTask(task.id)}
                              aria-label={`Delete "${task.title}"`}
                              title="Delete task"
                              className="w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-300 dark:text-slate-400 hover:text-red-600 dark:hover:text-red-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </li>
                        );
                      })}
                    </ul>
                  )}

                  {/* Completed Tasks Folder (collapsed by default, opens on click) */}
                  {completedTasks.length > 0 && (
                    <div className={openTasks.length > 0 ? 'mt-6' : ''}>
                      <button
                        type="button"
                        onClick={() => setCompletedFolderOpen((open) => !open)}
                        aria-expanded={completedFolderOpen}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200/80 dark:border-white/[0.09] bg-slate-50/80 dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.06] text-left transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {completedFolderOpen ? (
                            <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          ) : (
                            <Folder className="w-4 h-4 text-emerald-600 dark:text-emerald-400 shrink-0" />
                          )}
                          <span className="text-[14px] font-medium text-slate-800 dark:text-[#F1F5F9]">
                            Completed
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                          <span>{completedTasks.length}</span>
                          {completedFolderOpen ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {completedFolderOpen && (
                        <ul className="mt-2 px-3 py-1 rounded-xl border border-slate-200/70 dark:border-white/[0.07] bg-slate-50/40 dark:bg-[#0D1017] divide-y divide-slate-100 dark:divide-white/[0.06]">
                          {completedTasks.map((task) => {
                            const recordedSecs = taskRecordedMap.get(task.id) || 0;
                            const isEditingThis = editingTaskId === task.id;

                            if (isEditingThis) {
                              return (
                                <li key={task.id} className="py-2">
                                  <form
                                    onSubmit={(e) => void handleSaveTaskEdit(e, task.id)}
                                    className="flex flex-wrap sm:flex-nowrap items-center gap-2 p-2.5 rounded-lg bg-slate-50 dark:bg-[#12151D] border border-slate-200 dark:border-white/[0.1]"
                                  >
                                    <input
                                      type="text"
                                      autoFocus
                                      maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                                      value={editTaskTitleValue}
                                      onChange={(e) => setEditTaskTitleValue(e.target.value)}
                                      onKeyDown={(e) => {
                                        if (e.key === 'Escape') setEditingTaskId(null);
                                      }}
                                      aria-label="Edit task title"
                                      className="flex-1 min-w-0 h-9 px-2.5 text-sm bg-white dark:bg-[#0D1016] text-slate-900 dark:text-[#F1F5F9] border border-slate-200 dark:border-slate-700 rounded-md focus:outline-none focus:border-blue-500"
                                    />
                                    <div className="inline-flex items-center bg-white dark:bg-[#0D1016] border border-slate-200 dark:border-slate-700 rounded-md px-2.5 h-9 shrink-0">
                                      <input
                                        type="number"
                                        min="0"
                                        max="1000"
                                        step="0.25"
                                        value={editTaskHoursValue}
                                        onChange={(e) => setEditTaskHoursValue(e.target.value)}
                                        onKeyDown={(e) => {
                                          if (e.key === 'Escape') setEditingTaskId(null);
                                        }}
                                        placeholder="0"
                                        aria-label="Edit estimated hours"
                                        className="w-12 text-right font-mono tabular-nums text-sm font-medium bg-transparent text-slate-900 dark:text-[#F1F5F9] focus:outline-none [appearance:textfield] [&::-webkit-outer-spin-button]:appearance-none [&::-webkit-inner-spin-button]:appearance-none"
                                      />
                                      <span className="ml-1 text-[12.5px] font-mono text-slate-500 dark:text-[#94A3B8]">h</span>
                                    </div>
                                    <button
                                      type="submit"
                                      disabled={!editTaskTitleValue.trim()}
                                      aria-label="Save task"
                                      className="h-9 px-3 inline-flex items-center gap-1 text-sm font-medium text-white bg-blue-600 hover:bg-blue-500 disabled:opacity-40 rounded-md transition-colors shrink-0"
                                    >
                                      <Check className="w-3.5 h-3.5" />
                                      <span>Save</span>
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => setEditingTaskId(null)}
                                      aria-label="Cancel task edit"
                                      className="h-9 px-2.5 text-slate-500 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md shrink-0"
                                    >
                                      <X className="w-3.5 h-3.5" />
                                    </button>
                                  </form>
                                </li>
                              );
                            }

                            return (
                              <li
                                key={task.id}
                                className="group flex items-center gap-2.5 py-2.5 px-2 -mx-1 rounded-lg hover:bg-slate-100/70 dark:hover:bg-white/[0.03] transition-colors"
                              >
                                <button
                                  type="button"
                                  onClick={() => void setTaskStatus(task.id, 'todo')}
                                  aria-label={`Reopen "${task.title}"`}
                                  title="Move back to open tasks"
                                  className="text-emerald-600 dark:text-emerald-400 hover:text-slate-500 dark:hover:text-[#CBD5E1] transition-colors shrink-0"
                                >
                                  <CheckCircle2 className="w-[18px] h-[18px]" />
                                </button>
                                <span className="flex-1 min-w-0 text-sm text-slate-500 dark:text-[#94A3B8] line-through truncate">
                                  {task.title}
                                </span>
                                {recordedSecs > 0 && (
                                  <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-[#94A3B8] shrink-0">
                                    {formatHoursMinutes(recordedSecs)}
                                  </span>
                                )}
                                <button
                                  type="button"
                                  onClick={() => startEditingTask(task)}
                                  aria-label={`Edit "${task.title}"`}
                                  title="Edit task"
                                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-400 dark:text-[#94A3B8] hover:text-slate-900 dark:hover:text-[#F1F5F9] opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => void deleteTask(task.id)}
                                  aria-label={`Delete "${task.title}"`}
                                  title="Delete task"
                                  className="w-7 h-7 inline-flex items-center justify-center rounded-md text-slate-400 dark:text-[#94A3B8] hover:text-red-600 dark:hover:text-red-400 opacity-100 sm:opacity-0 sm:group-hover:opacity-100 transition-all shrink-0"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </li>
                            );
                          })}
                        </ul>
                      )}
                    </div>
                  )}
                </>
              )}
            </div>
          </section>
        </div>
      </div>

      {/* Slim Right Panel: Digital Focus Timer + Today's Activity */}
      {rightPanel}
    </div>
  );
}
