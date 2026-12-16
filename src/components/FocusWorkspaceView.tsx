import { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  BookOpen,
  Calendar,
  Check,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Folder,
  FolderOpen,
  GripVertical,
  Info,
  Keyboard,
  Layers,
  List,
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
  Tag,
  Timer,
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
  formatShortDate,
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
  COMPLETED_TASK_SORT_OPTIONS,
  CURRENT_TASK_SORT_OPTIONS,
  loadCompletedTaskSort,
  loadCurrentTaskSort,
  saveCompletedTaskSort,
  saveCurrentTaskSort,
  sortCompletedTasks,
  sortCurrentTasks,
  type CompletedTaskSort,
  type CurrentTaskSort,
} from '../lib/taskSorting';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type CheckInDraftRequest,
  type InspectableEntity,
  type Task,
  type TaskStatus,
  type TimeEntry,
  type TimerMode,
} from '../types/models';
import { PaginationBar } from './PaginationBar';
import { TaskCaptureControls } from './TaskCaptureControls';

const FOCUS_FOLDER_PAGE_SIZE = 20;
const FOCUS_TASK_GROUP_MODE_KEY = 'cadence:focus-task-group-mode';

type ActiveTaskGroupStatus = Exclude<TaskStatus, 'done'>;

const FOCUS_TASK_GROUPS: ReadonlyArray<{
  status: ActiveTaskGroupStatus;
  label: string;
  dotClass: string;
  headerBgClass: string;
  selectClass: string;
  emptyHint: string;
}> = [
  {
    status: 'in_progress',
    label: 'In Progress',
    dotClass: 'bg-blue-500',
    headerBgClass: 'bg-blue-50/60 dark:bg-blue-500/[0.06] border-blue-200/70 dark:border-blue-500/20',
    selectClass:
      'bg-blue-500/10 text-blue-700 dark:text-blue-300 border-blue-500/25 hover:border-blue-500/45',
    emptyHint: 'Drop a task here or start its timer to mark it In Progress.',
  },
  {
    status: 'review',
    label: 'In Review',
    dotClass: 'bg-amber-500',
    headerBgClass: 'bg-amber-50/60 dark:bg-amber-500/[0.06] border-amber-200/70 dark:border-amber-500/20',
    selectClass:
      'bg-amber-500/10 text-amber-700 dark:text-amber-300 border-amber-500/25 hover:border-amber-500/45',
    emptyHint: 'Drop tasks waiting on review or feedback here.',
  },
  {
    status: 'todo',
    label: 'To Do',
    dotClass: 'bg-slate-400 dark:bg-slate-500',
    headerBgClass: 'bg-slate-100/70 dark:bg-white/[0.03] border-slate-200/80 dark:border-white/[0.08]',
    selectClass:
      'bg-slate-100 dark:bg-white/[0.05] text-slate-600 dark:text-slate-300 border-slate-200/80 dark:border-white/[0.1] hover:border-slate-300 dark:hover:border-white/20',
    emptyHint: 'Tasks queued to start next.',
  },
];

const GROUP_STYLE_MAP: Record<ActiveTaskGroupStatus, (typeof FOCUS_TASK_GROUPS)[number]> = {
  in_progress: FOCUS_TASK_GROUPS[0],
  review: FOCUS_TASK_GROUPS[1],
  todo: FOCUS_TASK_GROUPS[2],
};

function loadFocusTaskGroupMode(): 'grouped' | 'flat' {
  try {
    const raw = window.localStorage.getItem(FOCUS_TASK_GROUP_MODE_KEY);
    if (raw === 'flat' || raw === 'grouped') return raw;
  } catch {
    // ignore storage errors
  }
  return 'grouped';
}

interface FocusWorkspaceViewProps {
  selectedProjectId: string | 'all';
  onSelectProject: (projectId: string | 'all') => void;
  onOpenManualEntry: (entry?: TimeEntry | null) => void;
  onOpenPopoutOverlay: () => void;
  isPopoutOpen: boolean;
  onOpenWrapUp: () => void;
  onDraftCheckIn: (req: Omit<CheckInDraftRequest, 'nonce'>) => void;
  onInspectItem?: (item: InspectableEntity) => void;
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
  onInspectItem,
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
    createProject,
    toggleProjectCompleted,
    createTask,
    setTaskStatus,
    reorderTasks,
    loadSampleWorkspace,
  } = useWorkspace();

  const todayKey = toDateKey(new Date());
  const [draftMode, setDraftMode] = useState<'stopwatch' | 'focus_25'>('stopwatch');
  const [activityTab, setActivityTab] = useState<'today' | 'recent'>('today');

  // Task composer state (presets + custom hours + status category + billable toggle)
  const [newTaskTitle, setNewTaskTitle] = useState('');
  const [newTaskHours, setNewTaskHours] = useState('1');
  const [newTaskStatus, setNewTaskStatus] = useState<ActiveTaskGroupStatus>('todo');
  const [newTaskBillable, setNewTaskBillable] = useState(true);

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
  const [archivedFolderOpen, setArchivedFolderOpen] = useState(false);
  const [completedPage, setCompletedPage] = useState(1);
  const [archivedPage, setArchivedPage] = useState(1);
  const [taskCategoryFilter, setTaskCategoryFilter] = useState<'all' | ActiveTaskGroupStatus>('all');
  const [taskGroupMode, setTaskGroupMode] = useState<'grouped' | 'flat'>(() =>
    loadFocusTaskGroupMode()
  );
  const [collapsedGroups, setCollapsedGroups] = useState<Record<ActiveTaskGroupStatus, boolean>>({
    in_progress: false,
    review: false,
    todo: false,
  });
  const [dragOverGroupStatus, setDragOverGroupStatus] = useState<ActiveTaskGroupStatus | null>(
    null
  );
  const [currentTaskSort, setCurrentTaskSort] = useState<CurrentTaskSort>(() =>
    loadCurrentTaskSort()
  );
  const [completedTaskSort, setCompletedTaskSort] = useState<CompletedTaskSort>(() =>
    loadCompletedTaskSort()
  );

  const handleTaskGroupModeChange = (mode: 'grouped' | 'flat') => {
    setTaskGroupMode(mode);
    try {
      window.localStorage.setItem(FOCUS_TASK_GROUP_MODE_KEY, mode);
    } catch {
      // ignore storage errors
    }
  };

  const toggleGroupCollapsed = (status: ActiveTaskGroupStatus) => {
    setCollapsedGroups((prev) => ({ ...prev, [status]: !prev[status] }));
  };

  const handleCurrentTaskSortChange = (next: CurrentTaskSort) => {
    setCurrentTaskSort(next);
    saveCurrentTaskSort(next);
  };

  const handleCompletedTaskSortChange = (next: CompletedTaskSort) => {
    setCompletedTaskSort(next);
    saveCompletedTaskSort(next);
    setCompletedPage(1);
  };

  useEffect(() => {
    setCompletedFolderOpen(false);
    setArchivedFolderOpen(false);
    setCompletedPage(1);
    setArchivedPage(1);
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

  const activeClients = useMemo(
    () => clients.filter((c) => !c.archived),
    [clients]
  );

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

  // Lifetime tracked seconds for selected project or All scope (including live session, excluding archived)
  const selectedProjectTotalSeconds = useMemo(() => {
    const saved = timeEntries
      .filter((e) => !e.archived && (!scopedProjectIds || scopedProjectIds.has(e.projectId)))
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

  // Total recorded seconds per task (lifetime + active timer, excluding archived logs)
  const taskRecordedMap = useMemo(() => {
    const map = new Map<string, number>();
    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId) continue;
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

  // Tasks for the selected project or filtered All Projects (active projects only in All mode)
  const projectTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (scopedProjectIds) return scopedProjectIds.has(t.projectId);
      return projectMap.get(t.projectId)?.status !== 'archived';
    });
  }, [tasks, scopedProjectIds, projectMap]);

  const openTasks = useMemo(
    () =>
      sortCurrentTasks(
        projectTasks.filter((t) => !t.archived && t.status !== 'done'),
        currentTaskSort,
        taskRecordedMap
      ),
    [projectTasks, currentTaskSort, taskRecordedMap]
  );
  const completedTasks = useMemo(
    () =>
      sortCompletedTasks(
        projectTasks.filter((t) => !t.archived && t.status === 'done'),
        completedTaskSort,
        taskRecordedMap
      ),
    [projectTasks, completedTaskSort, taskRecordedMap]
  );
  const archivedTasks = useMemo(
    () => projectTasks.filter((t) => Boolean(t.archived)),
    [projectTasks]
  );

  const tasksByGroup = useMemo(() => {
    const grouped: Record<ActiveTaskGroupStatus, Task[]> = {
      in_progress: [],
      review: [],
      todo: [],
    };
    for (const task of openTasks) {
      if (task.status === 'in_progress') {
        grouped.in_progress.push(task);
      } else if (task.status === 'review') {
        grouped.review.push(task);
      } else {
        grouped.todo.push(task);
      }
    }
    return grouped;
  }, [openTasks]);

  const filteredOpenTasks = useMemo(
    () => (taskCategoryFilter === 'all' ? openTasks : tasksByGroup[taskCategoryFilter]),
    [openTasks, taskCategoryFilter, tasksByGroup]
  );

  const progressSummary = useMemo(() => {
    const inProgress = tasksByGroup.in_progress.length;
    const review = tasksByGroup.review.length;
    const todo = tasksByGroup.todo.length;
    const done = completedTasks.length;
    const total = inProgress + review + todo + done;
    const donePct = total > 0 ? Math.round((done / total) * 100) : 0;
    return { inProgress, review, todo, done, total, donePct };
  }, [tasksByGroup, completedTasks.length]);

  const taskTitleMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const t of tasks) {
      map.set(t.id, t.title);
    }
    return map;
  }, [tasks]);

  // Today's recorded sessions scoped to selected project (or filtered All scope, excluding archived)
  const todayEntries = useMemo(
    () =>
      timeEntries.filter(
        (e) =>
          !e.archived &&
          e.dateKey === todayKey &&
          (!scopedProjectIds || scopedProjectIds.has(e.projectId))
      ),
    [timeEntries, todayKey, scopedProjectIds]
  );

  // Recent recorded sessions (across all dates, up to 25) so manual logs on earlier dates can also be edited on Focus Watch
  const recentEntries = useMemo(
    () =>
      timeEntries
        .filter((e) => !e.archived && (!scopedProjectIds || scopedProjectIds.has(e.projectId)))
        .slice(0, 25),
    [timeEntries, scopedProjectIds]
  );

  const visibleActivityEntries = activityTab === 'today' ? todayEntries : recentEntries;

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
      status: newTaskStatus,
      estimatedMinutes,
      billable: newTaskBillable,
      dueDate: todayKey,
    });
    setNewTaskTitle('');
  };

  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [taskDropTarget, setTaskDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const justDraggedTaskRef = useRef(false);

  const markTaskDragFinished = () => {
    justDraggedTaskRef.current = true;
    window.setTimeout(() => {
      justDraggedTaskRef.current = false;
    }, 120);
  };

  const handleDropTask = async (targetTaskId: string, position: 'before' | 'after') => {
    const sourceId = draggedTaskId;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    setDragOverGroupStatus(null);
    if (!sourceId || sourceId === targetTaskId) return;
    const sourceTask = openTasks.find((t) => t.id === sourceId);
    const targetTask = openTasks.find((t) => t.id === targetTaskId);
    if (!sourceTask || !targetTask) return;

    if (sourceTask.status !== targetTask.status) {
      await setTaskStatus(sourceId, targetTask.status);
    }

    if (currentTaskSort !== 'manual') return;
    const ids = openTasks.map((t) => t.id);
    const fromIdx = ids.indexOf(sourceId);
    if (fromIdx === -1 || !ids.includes(targetTaskId)) return;
    const nextIds = [...ids];
    nextIds.splice(fromIdx, 1);
    const updatedTargetIdx = nextIds.indexOf(targetTaskId);
    const insertAt = position === 'before' ? updatedTargetIdx : updatedTargetIdx + 1;
    nextIds.splice(insertAt, 0, sourceId);
    if (nextIds.every((id, idx) => id === ids[idx])) return;
    await reorderTasks(nextIds);
  };

  const handleDropOnGroup = async (targetStatus: ActiveTaskGroupStatus) => {
    const sourceId = draggedTaskId;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    setDragOverGroupStatus(null);
    if (!sourceId) return;
    const sourceTask = openTasks.find((t) => t.id === sourceId);
    if (!sourceTask || sourceTask.status === targetStatus) return;
    await setTaskStatus(sourceId, targetStatus);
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

      {/* Activity & Manual Time Logs Section */}
      <div className="flex-1 p-6 flex flex-col min-h-0">
        <div className="flex items-center justify-between gap-2 mb-3">
          <div className="inline-flex items-center p-0.5 rounded-lg bg-slate-200/60 dark:bg-white/[0.05]">
            <button
              type="button"
              onClick={() => setActivityTab('today')}
              className={`px-2 py-0.5 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap ${
                activityTab === 'today'
                  ? 'bg-white dark:bg-white/[0.11] text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
              }`}
            >
              Today{todayTotalSeconds > 0 ? ` · ${formatHoursMinutes(todayTotalSeconds)}` : ''}
            </button>
            <button
              type="button"
              onClick={() => setActivityTab('recent')}
              className={`px-2 py-0.5 text-[12px] font-medium rounded-md transition-colors whitespace-nowrap ${
                activityTab === 'recent'
                  ? 'bg-white dark:bg-white/[0.11] text-slate-900 dark:text-slate-100 shadow-2xs'
                  : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-100'
              }`}
            >
              Recent{recentEntries.length > 0 ? ` (${recentEntries.length})` : ''}
            </button>
          </div>

          <button
            type="button"
            onClick={() => onOpenManualEntry(null)}
            className="inline-flex items-center gap-1 text-[13px] font-medium text-slate-500 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-100 transition-colors whitespace-nowrap shrink-0"
          >
            <Plus className="w-3.5 h-3.5" />
            <span>Log</span>
          </button>
        </div>

        {visibleActivityEntries.length === 0 ? (
          <div className="py-8 text-center">
            <p className="text-[12.5px] text-slate-400 dark:text-slate-400 leading-[1.55]">
              {activityTab === 'today'
                ? 'No sessions recorded today yet.'
                : 'No time logs recorded yet.'}
            </p>
          </div>
        ) : (
          <ul className="space-y-1 overflow-y-auto -mx-2 px-2">
            {visibleActivityEntries.map((entry) => {
              const proj = projectMap.get(entry.projectId);
              const linkedTaskTitle = entry.taskId ? taskTitleMap.get(entry.taskId) : null;
              const showDatePrefix = activityTab === 'recent' || entry.dateKey !== todayKey;
              return (
                <li
                  key={entry.id}
                  onClick={() => onInspectItem?.({ kind: 'timeEntry', id: entry.id })}
                  title="Click to inspect, or click the pencil icon to edit logged time"
                  className="group py-2.5 px-2 rounded-md hover:bg-slate-200/40 dark:hover:bg-white/[0.04] transition-colors cursor-pointer"
                >
                  <div className="flex items-start justify-between gap-2">
                    <div className="flex items-start gap-2.5 min-w-0 flex-1">
                      <span
                        className="mt-1.5 w-1.5 h-1.5 rounded-full shrink-0"
                        style={{ backgroundColor: proj?.color || '#64748B' }}
                        aria-hidden="true"
                      />
                      <div className="min-w-0">
                        <p className="text-sm text-slate-800 dark:text-[#F1F5F9] truncate">
                          {entry.description || linkedTaskTitle || proj?.name || 'Work session'}
                        </p>
                        <p className="mt-0.5 text-[12px] text-slate-500 dark:text-[#94A3B8] font-mono tabular-nums truncate">
                          {showDatePrefix ? `${formatShortDate(entry.dateKey)} · ` : ''}
                          {proj ? `${proj.name} · ` : ''}
                          {formatTimeRange(entry.startTime, entry.endTime)}
                        </p>
                        {linkedTaskTitle &&
                          entry.description &&
                          entry.description.trim() !== linkedTaskTitle.trim() && (
                            <p className="mt-0.5 text-[11.5px] text-slate-400 dark:text-slate-500 truncate">
                              Task: {linkedTaskTitle}
                            </p>
                          )}
                      </div>
                    </div>

                    <div className="flex items-center gap-1 shrink-0 pt-0.5">
                      <span className="text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-[#CBD5E1]">
                        {formatHoursMinutes(entry.durationSeconds)}
                      </span>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          onOpenManualEntry(entry);
                        }}
                        aria-label={`Edit time log ${entry.description || proj?.name || ''}`}
                        title="Edit logged time"
                        className="p-1 rounded text-slate-400 hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/15 transition-colors"
                      >
                        <Pencil className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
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
                  <option value="all">All Clients ({activeClients.length})</option>
                  {activeClients.map((c) => (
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
              <div className="flex items-center gap-1.5 text-[12.5px] font-medium text-slate-500 dark:text-[#94A3B8] mb-2">
                {selectedProjectClient ? (
                  <button
                    type="button"
                    onClick={() =>
                      onInspectItem?.({ kind: 'client', id: selectedProjectClient.id })
                    }
                    title="Inspect client details"
                    className="hover:text-slate-900 dark:hover:text-[#F1F5F9] transition-colors"
                  >
                    {selectedProjectClient.name}
                  </button>
                ) : (
                  <span>{selectedProject.client || 'Personal'}</span>
                )}
                <ChevronRight className="w-3.5 h-3.5 text-slate-300 dark:text-[#94A3B8] shrink-0" />
                <span className="text-slate-700 dark:text-[#CBD5E1] truncate">
                  {selectedProject.name}
                </span>
              </div>

              <div className="flex items-center justify-between gap-3">
                <button
                  type="button"
                  onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                  title="Click to inspect, edit, archive, or delete project"
                  className="group/proj flex items-center gap-3 min-w-0 text-left"
                >
                  <span
                    className={`w-2.5 h-2.5 rounded-full shrink-0 ${
                      selectedProject.status === 'archived' ? 'opacity-50' : ''
                    }`}
                    style={{ backgroundColor: selectedProject.color }}
                    aria-hidden="true"
                  />
                  <h1 className="text-2xl sm:text-[26px] font-semibold tracking-tight text-slate-900 dark:text-[#F1F5F9] group-hover/proj:text-blue-600 dark:group-hover/proj:text-blue-400 transition-colors truncate">
                    {selectedProject.name}
                  </h1>
                  {selectedProject.completed && (
                    <span className="text-[12.5px] font-medium text-emerald-600 dark:text-emerald-400 shrink-0">
                      Completed
                    </span>
                  )}
                  {selectedProject.status === 'archived' && (
                    <span className="text-[12.5px] font-medium text-amber-600 dark:text-amber-400 shrink-0">
                      Archived
                    </span>
                  )}
                  {!selectedProject.completed &&
                    selectedProject.status !== 'archived' &&
                    selectedProject.priority === 'high' && (
                      <span className="text-[12.5px] font-medium text-red-600 dark:text-red-400 shrink-0">
                        High priority
                      </span>
                    )}
                </button>

                <div className="flex items-center gap-1.5 shrink-0">
                  {!selectedProject.isSystemMisc && (
                    <button
                      type="button"
                      onClick={() =>
                        void toggleProjectCompleted(
                          selectedProject.id,
                          !selectedProject.completed
                        )
                      }
                      title={
                        selectedProject.completed
                          ? 'Project completed — click to mark as running'
                          : 'Tick when this project is successfully completed'
                      }
                      className={`inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-medium rounded-md border transition-colors whitespace-nowrap ${
                        selectedProject.completed
                          ? 'text-emerald-700 dark:text-emerald-300 bg-emerald-50 dark:bg-emerald-500/10 hover:bg-emerald-100 dark:hover:bg-emerald-500/20 border-emerald-200/80 dark:border-emerald-500/30'
                          : 'text-slate-600 dark:text-[#CBD5E1] bg-white dark:bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 border-slate-200/80 dark:border-slate-700'
                      }`}
                    >
                      {selectedProject.completed ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-600 dark:text-emerald-400 shrink-0" />
                      ) : (
                        <Circle className="w-3.5 h-3.5 shrink-0" />
                      )}
                      <span className="hidden sm:inline">
                        {selectedProject.completed ? 'Completed' : 'Mark Complete'}
                      </span>
                    </button>
                  )}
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
                      className="inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-medium text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-500/10 hover:bg-amber-100 dark:hover:bg-amber-500/20 border border-amber-200/80 dark:border-amber-500/25 rounded-md transition-colors whitespace-nowrap"
                    >
                      <Mail className="w-3.5 h-3.5 shrink-0" />
                      <span>Draft Check-In</span>
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={onOpenWrapUp}
                    title="Open today's end-of-day digest"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-medium text-slate-600 dark:text-[#CBD5E1] bg-slate-50 dark:bg-transparent hover:bg-slate-100 dark:hover:bg-slate-800 border border-slate-200/80 dark:border-slate-700 rounded-md transition-colors whitespace-nowrap"
                  >
                    <BookOpen className="w-3.5 h-3.5 text-blue-600 dark:text-blue-400 shrink-0" />
                    <span className="hidden sm:inline">Daily Wrap-Up</span>
                  </button>
                  <button
                    type="button"
                    onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                    title="View project details, keywords, edit, archive, or delete"
                    className="inline-flex items-center gap-1.5 h-8 px-2.5 text-sm font-medium text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F1F5F9] border border-slate-200/80 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
                  >
                    <Info className="w-3.5 h-3.5 shrink-0" />
                    <span className="hidden sm:inline">Details</span>
                  </button>
                </div>
              </div>

              {selectedProject.status === 'archived' && (
                <div className="mt-4 px-3.5 py-2.5 rounded-lg bg-slate-50 dark:bg-white/[0.03] border border-slate-200/80 dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-3">
                  <div className="flex items-center gap-2 text-[12.5px] text-slate-600 dark:text-[#CBD5E1] min-w-0">
                    <Archive className="w-3.5 h-3.5 text-amber-600 dark:text-amber-400 shrink-0" />
                    <span>
                      This project is archived ({selectedProject.completed ? 'completed' : 'incomplete'}). Open Details to restore or manage it.
                    </span>
                  </div>
                  <button
                    type="button"
                    onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                    className="inline-flex items-center gap-1.5 text-sm font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 transition-colors whitespace-nowrap shrink-0"
                  >
                    <span>Open Details</span>
                  </button>
                </div>
              )}

              {/* Read-only project metrics (click any metric to open safe Details Modal) */}
              <div
                onClick={() => onInspectItem?.({ kind: 'project', id: selectedProject.id })}
                title="Click to inspect or edit project settings"
                className="mt-4 flex flex-wrap items-center gap-x-5 gap-y-2 text-sm text-slate-500 dark:text-[#94A3B8] cursor-pointer"
              >
                <div className="flex items-center gap-2">
                  <span className="font-medium text-slate-800 dark:text-[#F1F5F9] font-mono tabular-nums">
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
                </div>

                <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                  |
                </span>

                <div className="flex items-center gap-1.5">
                  <span className="font-mono tabular-nums font-medium text-slate-800 dark:text-[#F1F5F9]">
                    {formatDecimalHours(selectedProjectTotalSeconds, 2)}
                  </span>
                  <span>tracked</span>
                </div>

                {(() => {
                  const deadlineMeta = getDeadlineMeta(
                    selectedProject.deadline,
                    selectedProject.status === 'archived' || Boolean(selectedProject.completed)
                  );
                  if (!deadlineMeta) return null;
                  const toneClass =
                    deadlineMeta.tone === 'overdue'
                      ? 'text-red-600 dark:text-red-400'
                      : deadlineMeta.tone === 'soon'
                        ? 'text-amber-600 dark:text-amber-400'
                        : deadlineMeta.tone === 'archived'
                          ? 'text-slate-400 dark:text-[#94A3B8]'
                          : 'text-slate-700 dark:text-[#F1F5F9]';
                  return (
                    <>
                      <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                        |
                      </span>
                      <span className={`inline-flex items-center gap-1.5 ${toneClass}`}>
                        <Calendar className="w-3.5 h-3.5 shrink-0" />
                        <span className="font-medium font-mono tabular-nums">
                          Due {deadlineMeta.formattedDate}
                        </span>
                        <span className="text-[12.5px] opacity-80">
                          ({deadlineMeta.relativeLabel})
                        </span>
                      </span>
                    </>
                  );
                })()}

                {weeklyCapProgress && (
                  <>
                    <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                      |
                    </span>
                    <span
                      title={`This week: ${weeklyCapProgress.loggedHours.toFixed(1)}h / ${weeklyCapProgress.capHours}h (${Math.round(weeklyCapProgress.percent)}%)`}
                      className="inline-flex items-center gap-2"
                    >
                      <span
                        className={`font-mono tabular-nums text-[12.5px] font-medium ${
                          weeklyCapProgress.tone === 'red'
                            ? 'text-red-600 dark:text-red-400'
                            : weeklyCapProgress.tone === 'amber'
                              ? 'text-amber-600 dark:text-amber-400'
                              : 'text-slate-700 dark:text-[#F1F5F9]'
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
                    </span>
                  </>
                )}

                {selectedProject.matchKeywords && selectedProject.matchKeywords.length > 0 && (
                  <>
                    <span className="text-slate-200 dark:text-white/10" aria-hidden="true">
                      |
                    </span>
                    <span className="inline-flex items-center gap-1.5 text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
                      <Tag className="w-3 h-3 shrink-0" />
                      <span className="truncate max-w-[220px]">
                        {selectedProject.matchKeywords.join(', ')}
                      </span>
                    </span>
                  </>
                )}
              </div>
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

                <select
                  aria-label="New task category"
                  title="Initial task group category"
                  value={newTaskStatus}
                  onChange={(e) => setNewTaskStatus(e.target.value as ActiveTaskGroupStatus)}
                  className={`h-8 px-2 text-[12.5px] font-medium rounded-lg border transition-colors focus:outline-none shrink-0 ${GROUP_STYLE_MAP[newTaskStatus].selectClass}`}
                >
                  <option value="todo" className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100">
                    To Do
                  </option>
                  <option value="in_progress" className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100">
                    In Progress
                  </option>
                  <option value="review" className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100">
                    In Review
                  </option>
                </select>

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
              {openTasks.length === 0 && completedTasks.length === 0 && archivedTasks.length === 0 ? (
                <div className="py-16 text-center">
                  <p className="text-sm text-slate-500 dark:text-[#CBD5E1]">
                    {selectedProject
                      ? `No tasks in ${selectedProject.name} yet.`
                      : 'No tasks match the current filter.'}
                  </p>
                  <p className="mt-1 text-[12.5px] text-slate-400 dark:text-[#94A3B8]">
                    Add a task above, then click any row to inspect details or press Play to start tracking.
                  </p>
                </div>
              ) : (
                <>
                  {/* Work Progress Overview Bar */}
                  {progressSummary.total > 0 && (
                    <div className="mb-4 rounded-xl border border-slate-200/80 dark:border-white/[0.07] bg-slate-50/60 dark:bg-white/[0.02] px-3.5 py-2.5">
                      <div className="flex flex-wrap items-center justify-between gap-2 text-[12px]">
                        <span className="font-medium text-slate-700 dark:text-slate-200 font-mono tabular-nums">
                          Progress · {progressSummary.done}/{progressSummary.total} Done ({progressSummary.donePct}%)
                        </span>
                        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8]">
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-blue-500" aria-hidden="true" />
                            <span>In Progress {progressSummary.inProgress}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-amber-500" aria-hidden="true" />
                            <span>In Review {progressSummary.review}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-slate-400 dark:bg-slate-500" aria-hidden="true" />
                            <span>To Do {progressSummary.todo}</span>
                          </span>
                          <span className="inline-flex items-center gap-1.5">
                            <span className="w-2 h-2 rounded-full bg-emerald-500" aria-hidden="true" />
                            <span>Done {progressSummary.done}</span>
                          </span>
                        </div>
                      </div>
                      <div className="mt-2 h-1.5 w-full rounded-full bg-slate-200/80 dark:bg-white/[0.07] overflow-hidden flex">
                        {progressSummary.done > 0 && (
                          <div
                            className="h-full bg-emerald-500 transition-all"
                            style={{ width: `${(progressSummary.done / progressSummary.total) * 100}%` }}
                          />
                        )}
                        {progressSummary.inProgress > 0 && (
                          <div
                            className="h-full bg-blue-500 transition-all"
                            style={{ width: `${(progressSummary.inProgress / progressSummary.total) * 100}%` }}
                          />
                        )}
                        {progressSummary.review > 0 && (
                          <div
                            className="h-full bg-amber-500 transition-all"
                            style={{ width: `${(progressSummary.review / progressSummary.total) * 100}%` }}
                          />
                        )}
                      </div>
                    </div>
                  )}

                  {/* Open Tasks with Group Categories */}
                  {openTasks.length > 0 && (() => {
                    const renderOpenTaskRow = (task: Task, allowGroupDrag: boolean) => {
                      const isRunningThis =
                        activeTimer?.taskId === task.id && !activeTimer.isPaused;
                      const isPausedThis =
                        activeTimer?.taskId === task.id && activeTimer.isPaused;
                      const recordedSecs = taskRecordedMap.get(task.id) || 0;
                      const isTaskBillable = task.billable !== false;
                      const canDragThis =
                        allowGroupDrag || (currentTaskSort === 'manual' && openTasks.length > 1);
                      const isDraggingThis = draggedTaskId === task.id;
                      const dropPos =
                        taskDropTarget?.id === task.id ? taskDropTarget.position : null;
                      const activeStatus: ActiveTaskGroupStatus =
                        task.status === 'in_progress'
                          ? 'in_progress'
                          : task.status === 'review'
                            ? 'review'
                            : 'todo';
                      const statusMeta = GROUP_STYLE_MAP[activeStatus];

                      return (
                        <li
                          key={task.id}
                          draggable={canDragThis}
                          onDragStart={(e) => {
                            if (!canDragThis) return;
                            setDraggedTaskId(task.id);
                            setTaskDropTarget(null);
                            e.dataTransfer.effectAllowed = 'move';
                            e.dataTransfer.setData('text/plain', task.id);
                          }}
                          onDragOver={(e) => {
                            if (!canDragThis || !draggedTaskId || draggedTaskId === task.id) {
                              return;
                            }
                            e.preventDefault();
                            e.dataTransfer.dropEffect = 'move';
                            const rect = e.currentTarget.getBoundingClientRect();
                            const position: 'before' | 'after' =
                              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                            setTaskDropTarget((prev) =>
                              prev?.id === task.id && prev.position === position
                                ? prev
                                : { id: task.id, position }
                            );
                          }}
                          onDragLeave={(e) => {
                            if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                              setTaskDropTarget((prev) => (prev?.id === task.id ? null : prev));
                            }
                          }}
                          onDrop={(e) => {
                            if (!canDragThis || !draggedTaskId) return;
                            e.preventDefault();
                            e.stopPropagation();
                            const rect = e.currentTarget.getBoundingClientRect();
                            const position: 'before' | 'after' =
                              e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                            markTaskDragFinished();
                            void handleDropTask(task.id, position);
                          }}
                          onDragEnd={() => {
                            setDraggedTaskId(null);
                            setTaskDropTarget(null);
                            setDragOverGroupStatus(null);
                            markTaskDragFinished();
                          }}
                          onClick={() => {
                            if (justDraggedTaskRef.current) return;
                            onInspectItem?.({ kind: 'task', id: task.id });
                          }}
                          title={
                            canDragThis
                              ? 'Click to inspect · Drag to reorder or move category'
                              : 'Click to inspect, edit, archive, or delete task'
                          }
                          className={`relative group flex items-center gap-2.5 py-2.5 px-2 rounded-lg transition-colors ${
                            canDragThis
                              ? 'cursor-grab active:cursor-grabbing'
                              : 'cursor-pointer'
                          } ${isDraggingThis ? 'opacity-40' : ''} ${
                            isRunningThis
                              ? 'bg-blue-50/60 dark:bg-blue-500/[0.07]'
                              : 'hover:bg-slate-50 dark:hover:bg-white/[0.03]'
                          }`}
                        >
                          {dropPos === 'before' && (
                            <div
                              className="pointer-events-none absolute -top-px left-2 right-2 h-0.5 rounded-full bg-blue-500 z-10"
                              aria-hidden="true"
                            />
                          )}
                          {dropPos === 'after' && (
                            <div
                              className="pointer-events-none absolute -bottom-px left-2 right-2 h-0.5 rounded-full bg-blue-500 z-10"
                              aria-hidden="true"
                            />
                          )}

                          {/* Drag Handle */}
                          {canDragThis && (
                            <GripVertical
                              className="w-4 h-4 -mr-1 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 dark:group-hover:text-slate-400 shrink-0 transition-colors"
                              aria-hidden="true"
                            />
                          )}

                          {/* Checkbox */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void setTaskStatus(task.id, 'done');
                            }}
                            aria-label={`Mark "${task.title}" complete`}
                            title="Mark complete"
                            className="text-slate-300 dark:text-[#94A3B8] hover:text-emerald-600 dark:hover:text-emerald-400 transition-colors shrink-0"
                          >
                            <Circle className="w-[18px] h-[18px]" />
                          </button>

                          {/* Task Title, Project Context & Before/After Capture Controls */}
                          <div className="flex-1 min-w-0 text-left py-0.5">
                            <span
                              className={`block text-sm truncate transition-colors ${
                                isRunningThis
                                  ? 'text-blue-700 dark:text-blue-300 font-medium'
                                  : 'text-slate-800 dark:text-[#F1F5F9] group-hover:text-slate-950 dark:group-hover:text-white'
                              }`}
                            >
                              {task.title}
                            </span>
                            {isAllScope && (() => {
                              const proj = projectMap.get(task.projectId);
                              if (!proj) return null;
                              return (
                                <span className="mt-0.5 inline-flex items-center gap-1.5 text-[12.5px] text-slate-400 dark:text-[#94A3B8]">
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
                            <TaskCaptureControls
                              task={task}
                              isActive={isRunningThis || isPausedThis}
                            />
                          </div>

                          {/* Quiet Billable Indicator */}
                          {!isTaskBillable && (
                            <span className="hidden sm:inline text-[12px] text-slate-400 dark:text-[#94A3B8] shrink-0">
                              Non-billable
                            </span>
                          )}

                          {/* Inline Quick Group Category Switcher */}
                          <select
                            aria-label={`Category for "${task.title}"`}
                            title="Change progress category"
                            value={task.status}
                            onClick={(e) => e.stopPropagation()}
                            onChange={(e) => {
                              e.stopPropagation();
                              void setTaskStatus(task.id, e.target.value as TaskStatus);
                            }}
                            className={`h-6 px-1.5 text-[11.5px] font-medium rounded-md border transition-colors focus:outline-none cursor-pointer shrink-0 ${statusMeta.selectClass}`}
                          >
                            <option
                              value="todo"
                              className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100"
                            >
                              To Do
                            </option>
                            <option
                              value="in_progress"
                              className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100"
                            >
                              In Progress
                            </option>
                            <option
                              value="review"
                              className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100"
                            >
                              In Review
                            </option>
                            <option
                              value="done"
                              className="bg-white dark:bg-[#0D1016] text-slate-900 dark:text-slate-100"
                            >
                              Done
                            </option>
                          </select>

                          {/* Quiet tracked / estimate figure */}
                          <span className="font-mono tabular-nums text-[12.5px] text-slate-400 dark:text-[#94A3B8] shrink-0">
                            {recordedSecs > 0 ? (
                              <>
                                <span
                                  className={
                                    isRunningThis
                                      ? 'text-blue-600 dark:text-blue-400 font-medium'
                                      : 'text-slate-600 dark:text-[#CBD5E1]'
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

                          {/* Single Play / Pause trigger */}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void handleToggleTaskTimer(task);
                            }}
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
                                : 'text-slate-400 dark:text-[#94A3B8] hover:text-blue-600 dark:hover:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-500/10'
                            }`}
                          >
                            {isRunningThis ? (
                              <Pause className="w-3.5 h-3.5" />
                            ) : (
                              <Play className="w-3.5 h-3.5 fill-current" />
                            )}
                          </button>
                        </li>
                      );
                    };

                    const showGroupedSections =
                      taskGroupMode === 'grouped' && taskCategoryFilter === 'all';
                    const visibleGroups = FOCUS_TASK_GROUPS.filter(
                      (g) => tasksByGroup[g.status].length > 0 || Boolean(draggedTaskId)
                    );

                    return (
                      <div>
                        {/* Category Filter Tabs + Grouped/List Toggle + Sort */}
                        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                          <div
                            role="tablist"
                            aria-label="Filter current tasks by category"
                            className="inline-flex flex-wrap items-center gap-1 p-0.5 rounded-lg bg-slate-100/90 dark:bg-white/[0.04] border border-slate-200/70 dark:border-white/[0.07]"
                          >
                            <button
                              type="button"
                              role="tab"
                              aria-selected={taskCategoryFilter === 'all'}
                              onClick={() => setTaskCategoryFilter('all')}
                              className={`h-6 px-2.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                                taskCategoryFilter === 'all'
                                  ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-white shadow-2xs'
                                  : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
                              }`}
                            >
                              All ({openTasks.length})
                            </button>
                            {FOCUS_TASK_GROUPS.map((g) => {
                              const count = tasksByGroup[g.status].length;
                              const active = taskCategoryFilter === g.status;
                              return (
                                <button
                                  key={g.status}
                                  type="button"
                                  role="tab"
                                  aria-selected={active}
                                  onClick={() => setTaskCategoryFilter(g.status)}
                                  className={`h-6 px-2.5 inline-flex items-center gap-1.5 rounded-md text-[12px] font-medium transition-colors whitespace-nowrap ${
                                    active
                                      ? 'bg-white dark:bg-white/[0.12] text-slate-900 dark:text-white shadow-2xs'
                                      : 'text-slate-600 dark:text-slate-400 hover:text-slate-900 dark:hover:text-slate-200'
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
                          </div>

                          <div className="flex items-center gap-2">
                            {taskCategoryFilter === 'all' && (
                              <div
                                role="group"
                                aria-label="Task list layout"
                                className="inline-flex items-center p-0.5 rounded-md border border-slate-200 dark:border-white/[0.1] bg-white dark:bg-[#12151D]"
                              >
                                <button
                                  type="button"
                                  onClick={() => handleTaskGroupModeChange('grouped')}
                                  title="Group by category"
                                  className={`h-6 px-2 inline-flex items-center gap-1 rounded text-[11.5px] font-medium transition-colors ${
                                    taskGroupMode === 'grouped'
                                      ? 'bg-slate-900 text-white dark:bg-white/[0.15] dark:text-white'
                                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                  }`}
                                >
                                  <Layers className="w-3 h-3" />
                                  <span>Grouped</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => handleTaskGroupModeChange('flat')}
                                  title="Flat list"
                                  className={`h-6 px-2 inline-flex items-center gap-1 rounded text-[11.5px] font-medium transition-colors ${
                                    taskGroupMode === 'flat'
                                      ? 'bg-slate-900 text-white dark:bg-white/[0.15] dark:text-white'
                                      : 'text-slate-500 dark:text-slate-400 hover:text-slate-800 dark:hover:text-slate-200'
                                  }`}
                                >
                                  <List className="w-3 h-3" />
                                  <span>List</span>
                                </button>
                              </div>
                            )}

                            <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-500 dark:text-[#94A3B8]">
                              <ArrowUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <span className="sr-only">Sort current tasks</span>
                              <select
                                aria-label="Sort current tasks"
                                value={currentTaskSort}
                                onChange={(e) =>
                                  handleCurrentTaskSortChange(e.target.value as CurrentTaskSort)
                                }
                                className="h-7 px-2 text-[12px] font-medium bg-white dark:bg-[#12151D] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/[0.1] rounded-md focus:outline-none focus:border-blue-500"
                              >
                                {CURRENT_TASK_SORT_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                        </div>

                        {showGroupedSections ? (
                          <div className="space-y-3">
                            {visibleGroups.map((group) => {
                              const groupTasks = tasksByGroup[group.status];
                              const isCollapsed = collapsedGroups[group.status];
                              const isDropTarget =
                                Boolean(draggedTaskId) && dragOverGroupStatus === group.status;

                              return (
                                <div
                                  key={group.status}
                                  onDragOver={(e) => {
                                    if (!draggedTaskId) return;
                                    e.preventDefault();
                                    e.dataTransfer.dropEffect = 'move';
                                    if (dragOverGroupStatus !== group.status) {
                                      setDragOverGroupStatus(group.status);
                                    }
                                  }}
                                  onDragLeave={(e) => {
                                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                      setDragOverGroupStatus((prev) =>
                                        prev === group.status ? null : prev
                                      );
                                    }
                                  }}
                                  onDrop={(e) => {
                                    if (!draggedTaskId) return;
                                    e.preventDefault();
                                    markTaskDragFinished();
                                    void handleDropOnGroup(group.status);
                                  }}
                                  className={`rounded-xl border transition-colors overflow-hidden ${
                                    isDropTarget
                                      ? 'border-blue-500 ring-1 ring-blue-500/40 bg-blue-50/30 dark:bg-blue-500/[0.06]'
                                      : 'border-slate-200/80 dark:border-white/[0.08] bg-white dark:bg-[#0D1017]/60'
                                  }`}
                                >
                                  <button
                                    type="button"
                                    onClick={() => toggleGroupCollapsed(group.status)}
                                    aria-expanded={!isCollapsed}
                                    className={`w-full px-3.5 py-2 flex items-center justify-between gap-2 text-left border-b transition-colors ${
                                      isCollapsed
                                        ? 'border-transparent'
                                        : 'border-slate-200/70 dark:border-white/[0.06]'
                                    } ${group.headerBgClass}`}
                                  >
                                    <span className="flex items-center gap-2 min-w-0">
                                      <span
                                        className={`w-2 h-2 rounded-full shrink-0 ${group.dotClass}`}
                                        aria-hidden="true"
                                      />
                                      <span className="text-[13px] font-semibold text-slate-800 dark:text-slate-100">
                                        {group.label}
                                      </span>
                                      <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8]">
                                        {groupTasks.length}
                                      </span>
                                    </span>
                                    <span className="text-slate-400 dark:text-slate-500">
                                      {isCollapsed ? (
                                        <ChevronRight className="w-4 h-4" />
                                      ) : (
                                        <ChevronDown className="w-4 h-4" />
                                      )}
                                    </span>
                                  </button>

                                  {!isCollapsed && (
                                    groupTasks.length === 0 ? (
                                      <div className="px-3.5 py-3 text-[12px] text-slate-400 dark:text-slate-500 italic">
                                        {group.emptyHint}
                                      </div>
                                    ) : (
                                      <ul className="px-1.5 py-1 divide-y divide-slate-100 dark:divide-white/[0.05]">
                                        {groupTasks.map((task) => renderOpenTaskRow(task, true))}
                                      </ul>
                                    )
                                  )}
                                </div>
                              );
                            })}
                          </div>
                        ) : filteredOpenTasks.length === 0 ? (
                          <div className="py-8 text-center rounded-xl border border-dashed border-slate-200 dark:border-white/[0.08]">
                            <p className="text-[13px] text-slate-500 dark:text-[#94A3B8]">
                              No tasks in{' '}
                              {taskCategoryFilter === 'all'
                                ? 'this view'
                                : GROUP_STYLE_MAP[taskCategoryFilter].label}{' '}
                              yet.
                            </p>
                          </div>
                        ) : (
                          <ul className="divide-y divide-slate-100 dark:divide-white/[0.05]">
                            {filteredOpenTasks.map((task) => renderOpenTaskRow(task, false))}
                          </ul>
                        )}
                      </div>
                    );
                  })()}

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
                        <div className="mt-2 rounded-xl border border-slate-200/70 dark:border-white/[0.07] bg-slate-50/40 dark:bg-[#0D1017] overflow-hidden">
                          <div className="px-3.5 py-2 border-b border-slate-200/70 dark:border-white/[0.06] bg-slate-50/80 dark:bg-white/[0.02] flex items-center justify-between gap-2">
                            <span className="text-[12px] text-slate-500 dark:text-[#94A3B8]">
                              Sort completed
                            </span>
                            <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-500 dark:text-[#94A3B8]">
                              <ArrowUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                              <select
                                aria-label="Sort completed tasks"
                                value={completedTaskSort}
                                onChange={(e) =>
                                  handleCompletedTaskSortChange(
                                    e.target.value as CompletedTaskSort
                                  )
                                }
                                className="h-7 px-2 text-[12px] font-medium bg-white dark:bg-[#12151D] text-slate-700 dark:text-slate-200 border border-slate-200 dark:border-white/[0.1] rounded-md focus:outline-none focus:border-blue-500"
                              >
                                {COMPLETED_TASK_SORT_OPTIONS.map((opt) => (
                                  <option key={opt.value} value={opt.value}>
                                    {opt.label}
                                  </option>
                                ))}
                              </select>
                            </label>
                          </div>
                          <ul className="px-3 py-1 divide-y divide-slate-100 dark:divide-white/[0.06]">
                            {completedTasks
                              .slice(
                                (completedPage - 1) * FOCUS_FOLDER_PAGE_SIZE,
                                completedPage * FOCUS_FOLDER_PAGE_SIZE
                              )
                              .map((task) => {
                                const recordedSecs = taskRecordedMap.get(task.id) || 0;
                                const completedDateLabel = task.completedAt
                                  ? formatShortDate(task.completedAt.slice(0, 10))
                                  : null;
                                return (
                                  <li
                                    key={task.id}
                                    onClick={() => onInspectItem?.({ kind: 'task', id: task.id })}
                                    title="Click to inspect, edit, archive, or delete task"
                                    className="group flex items-center gap-2.5 py-2.5 px-2 -mx-1 rounded-lg hover:bg-slate-100/70 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                                  >
                                    <button
                                      type="button"
                                      onClick={(e) => {
                                        e.stopPropagation();
                                        void setTaskStatus(task.id, 'todo');
                                      }}
                                      aria-label={`Reopen "${task.title}"`}
                                      title="Move back to open tasks"
                                      className="text-emerald-600 dark:text-emerald-400 hover:text-slate-500 dark:hover:text-[#CBD5E1] transition-colors shrink-0"
                                    >
                                      <CheckCircle2 className="w-[18px] h-[18px]" />
                                    </button>
                                    <div className="flex-1 min-w-0">
                                      <span className="block text-sm text-slate-700 dark:text-[#CBD5E1] truncate">
                                        {task.title}
                                      </span>
                                      <TaskCaptureControls task={task} />
                                    </div>
                                    <div className="flex items-center gap-2.5 shrink-0 font-mono tabular-nums text-[12px] text-slate-500 dark:text-[#94A3B8]">
                                      {completedDateLabel && completedDateLabel !== '—' && (
                                        <span>{completedDateLabel}</span>
                                      )}
                                      {recordedSecs > 0 && (
                                        <span>{formatHoursMinutes(recordedSecs)}</span>
                                      )}
                                    </div>
                                  </li>
                                );
                              })}
                          </ul>
                          <PaginationBar
                            page={completedPage}
                            pageSize={FOCUS_FOLDER_PAGE_SIZE}
                            totalItems={completedTasks.length}
                            onPageChange={setCompletedPage}
                            itemLabel="completed tasks"
                          />
                        </div>
                      )}
                    </div>
                  )}

                  {/* Archived Tasks Folder (collapsed by default, opens on click) */}
                  {archivedTasks.length > 0 && (
                    <div className={openTasks.length > 0 || completedTasks.length > 0 ? 'mt-4' : ''}>
                      <button
                        type="button"
                        onClick={() => setArchivedFolderOpen((open) => !open)}
                        aria-expanded={archivedFolderOpen}
                        className="w-full flex items-center justify-between gap-3 px-4 py-3 rounded-xl border border-slate-200/80 dark:border-white/[0.09] bg-slate-50/80 dark:bg-white/[0.03] hover:bg-slate-100/80 dark:hover:bg-white/[0.06] text-left transition-colors"
                      >
                        <span className="flex items-center gap-2.5 min-w-0">
                          {archivedFolderOpen ? (
                            <FolderOpen className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                          ) : (
                            <Folder className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                          )}
                          <span className="text-[14px] font-medium text-slate-800 dark:text-[#F1F5F9]">
                            Archived Tasks
                          </span>
                        </span>
                        <span className="flex items-center gap-1.5 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                          <span>{archivedTasks.length}</span>
                          {archivedFolderOpen ? (
                            <ChevronDown className="w-4 h-4" />
                          ) : (
                            <ChevronRight className="w-4 h-4" />
                          )}
                        </span>
                      </button>

                      {archivedFolderOpen && (
                        <div className="mt-2 rounded-xl border border-slate-200/70 dark:border-white/[0.07] bg-slate-50/40 dark:bg-[#0D1017] overflow-hidden">
                          <ul className="px-3 py-1 divide-y divide-slate-100 dark:divide-white/[0.06]">
                            {archivedTasks
                              .slice(
                                (archivedPage - 1) * FOCUS_FOLDER_PAGE_SIZE,
                                archivedPage * FOCUS_FOLDER_PAGE_SIZE
                              )
                              .map((task) => {
                                const recordedSecs = taskRecordedMap.get(task.id) || 0;
                                return (
                                  <li
                                    key={task.id}
                                    onClick={() => onInspectItem?.({ kind: 'task', id: task.id })}
                                    title="Click to inspect, restore, or delete archived task"
                                    className="flex items-center gap-2.5 py-2.5 px-2 -mx-1 rounded-lg hover:bg-slate-100/70 dark:hover:bg-white/[0.03] transition-colors cursor-pointer"
                                  >
                                    <Archive className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                                    <span className="flex-1 min-w-0 text-sm text-slate-500 dark:text-[#94A3B8] truncate">
                                      {task.title}
                                    </span>
                                    {recordedSecs > 0 && (
                                      <span className="font-mono tabular-nums text-[12.5px] text-slate-500 dark:text-[#94A3B8] shrink-0">
                                        {formatHoursMinutes(recordedSecs)}
                                      </span>
                                    )}
                                  </li>
                                );
                              })}
                          </ul>
                          <PaginationBar
                            page={archivedPage}
                            pageSize={FOCUS_FOLDER_PAGE_SIZE}
                            totalItems={archivedTasks.length}
                            onPageChange={setArchivedPage}
                            itemLabel="archived tasks"
                          />
                        </div>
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
