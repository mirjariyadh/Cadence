import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Archive,
  ArrowUpDown,
  Briefcase,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Circle,
  Clock,
  Filter,
  Folder,
  FolderOpen,
  GripVertical,
  Info,
  Play,
  Plus,
  Search,
  X,
} from 'lucide-react';
import { useWorkspace } from '../context/WorkspaceContext';
import { getProjectTrackingLockReason, parseMatchKeywords } from '../lib/autoTrackerUtils';
import {
  createDefaultCadenceFilter,
  FILTER_BAR_STYLES,
  hasActiveCadenceFilter,
  resolveFilterDateBounds,
  type CadenceFilterState,
} from '../lib/filterSystem';
import {
  buildEarliestLoggedTimeByTaskMap,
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
  formatCurrency,
  formatDecimalHours,
  formatHoursMinutes,
  formatMinutesAsDuration,
  formatShortDate,
  getDeadlineMeta,
  toDateKey,
} from '../lib/formatters';
import {
  pickBoolean,
  pickBooleanRecord,
  pickEnum,
  pickPositiveInt,
  pickString,
  readTabState,
  sanitizeCadenceFilterState,
  writeTabState,
} from '../lib/tabStateStorage';
import {
  FIELD_LIMITS,
  PROJECT_PALETTE,
  type BillingType,
  type InspectableEntity,
  type Project,
  type Task,
  type TaskPriority,
  type TaskStatus,
} from '../types/models';
import { PaginationBar } from './PaginationBar';
import { PriorityFlagButton, PriorityFlagLabel } from './PriorityFlag';
import { TaskCaptureControls } from './TaskCaptureControls';
import type { TaskQuadMenuRequest } from './TaskQuadMenu';
import { UnifiedFilterBar, type ExtraFilterTab } from './UnifiedFilterBar';

const MAIN_TASKS_PAGE_SIZE = 25;
const FOLDER_TASKS_PAGE_SIZE = 20;

interface ProjectsTasksViewProps {
  onStartTaskTimer: (task: Task) => void;
  onInspectItem?: (item: InspectableEntity) => void;
  onOpenAddClient?: () => void;
  onOpenAddProject?: (clientId?: string | null) => void;
  onOpenTaskQuadMenu?: (req: TaskQuadMenuRequest) => void;
}

const STATUS_LABELS: Record<TaskStatus, string> = {
  todo: 'To Do',
  in_progress: 'In Progress',
  review: 'In Review',
  done: 'Done',
};

const STATUS_BADGE_CLASSES: Record<TaskStatus, string> = {
  todo: 'border-slate-300/80 dark:border-cadence-border bg-slate-100/80 dark:bg-cadence-panel text-slate-600 dark:text-cadence-muted',
  in_progress: 'border-sky-500/35 dark:border-cadence-cyan/45 bg-sky-500/10 dark:bg-cadence-cyan/12 text-sky-700 dark:text-cadence-cyan',
  review: 'border-amber-500/35 dark:border-cadence-warning/45 bg-amber-500/10 dark:bg-cadence-warning/12 text-amber-700 dark:text-cadence-warning',
  done: 'border-emerald-500/35 dark:border-cadence-success/45 bg-emerald-500/10 dark:bg-cadence-success/12 text-emerald-700 dark:text-cadence-success',
};

export function ProjectsTasksView({
  onStartTaskTimer,
  onInspectItem,
  onOpenAddClient,
  onOpenAddProject,
  onOpenTaskQuadMenu,
}: ProjectsTasksViewProps) {
  const {
    settings,
    clients,
    projects,
    tasks,
    timeEntries,
    activeTimer,
    createClient,
    reorderClients,
    createProject,
    reorderProjects,
    toggleProjectStatus,
    toggleProjectCompleted,
    createTask,
    reorderTasks,
    setTaskStatus,
    updateTaskPriority,
  } = useWorkspace();

  const todayKey = toDateKey(new Date());
  const savedProjectsRef = useRef<Record<string, unknown> | null | undefined>(undefined);
  if (savedProjectsRef.current === undefined) {
    savedProjectsRef.current = readTabState('cadence_tab_state_projects_v1');
  }
  const savedProjects = savedProjectsRef.current;

  const [selectedClientFilter, setSelectedClientFilter] = useState<string>(() =>
    pickString(savedProjects?.selectedClientFilter, 'all', 128)
  );
  const [selectedProjectFilter, setSelectedProjectFilter] = useState<string>(() =>
    pickString(savedProjects?.selectedProjectFilter, 'all', 128)
  );
  const [projectCompletionFilter, setProjectCompletionFilter] = useState<
    'all' | 'running' | 'completed'
  >(() =>
    pickEnum(savedProjects?.projectCompletionFilter, ['all', 'running', 'completed'], 'all')
  );
  const [taskFilter, setTaskFilter] = useState<CadenceFilterState>(() =>
    sanitizeCadenceFilterState(
      savedProjects?.taskFilter,
      createDefaultCadenceFilter(todayKey, 'all')
    )
  );
  const statusFilter = taskFilter.status;
  const priorityFilter = taskFilter.priority;
  const setStatusFilter = (status: 'all' | TaskStatus) =>
    setTaskFilter((prev) => ({ ...prev, status }));
  const setPriorityFilter = (priority: 'all' | TaskPriority) =>
    setTaskFilter((prev) => ({ ...prev, priority }));
  const [archivedFolderOpen, setArchivedFolderOpen] = useState<boolean>(() =>
    pickBoolean(savedProjects?.archivedFolderOpen, false)
  );
  const [completedFolderOpen, setCompletedFolderOpen] = useState<boolean>(() =>
    pickBoolean(savedProjects?.completedFolderOpen, false)
  );
  const [archivedTasksFolderOpen, setArchivedTasksFolderOpen] = useState<boolean>(() =>
    pickBoolean(savedProjects?.archivedTasksFolderOpen, false)
  );
  const [taskSearch, setTaskSearch] = useState<string>(() =>
    pickString(savedProjects?.taskSearch, '', 200)
  );
  const [currentTaskSort, setCurrentTaskSort] = useState<CurrentTaskSort>(() =>
    loadCurrentTaskSort()
  );
  const [completedTaskSort, setCompletedTaskSort] = useState<CompletedTaskSort>(() =>
    loadCompletedTaskSort()
  );
  const [mainTasksPage, setMainTasksPage] = useState<number>(() =>
    pickPositiveInt(savedProjects?.mainTasksPage, 1)
  );
  const [completedTasksPage, setCompletedTasksPage] = useState<number>(() =>
    pickPositiveInt(savedProjects?.completedTasksPage, 1)
  );
  const [archivedTasksPage, setArchivedTasksPage] = useState<number>(() =>
    pickPositiveInt(savedProjects?.archivedTasksPage, 1)
  );

  const handleCurrentTaskSortChange = (next: CurrentTaskSort) => {
    setCurrentTaskSort(next);
    saveCurrentTaskSort(next);
    setMainTasksPage(1);
  };

  const handleCompletedTaskSortChange = (next: CompletedTaskSort) => {
    setCompletedTaskSort(next);
    saveCompletedTaskSort(next);
    setCompletedTasksPage(1);
    if (statusFilter === 'done') {
      setMainTasksPage(1);
    }
  };

  // Client category expand/collapse & new client creation
  const [collapsedClients, setCollapsedClients] = useState<Record<string, boolean>>(() =>
    pickBooleanRecord(savedProjects?.collapsedClients, {})
  );
  const [addingClient, setAddingClient] = useState(false);
  const [newClientName, setNewClientName] = useState('');

  // Drag-and-drop reordering state (clients, projects, and tasks)
  const [draggedClientId, setDraggedClientId] = useState<string | null>(null);
  const [clientDropTarget, setClientDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [draggedProject, setDraggedProject] = useState<{
    id: string;
    categoryId: string;
    completed: boolean;
  } | null>(null);
  const [projectDropTarget, setProjectDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const [draggedTaskId, setDraggedTaskId] = useState<string | null>(null);
  const [taskDropTarget, setTaskDropTarget] = useState<{
    id: string;
    position: 'before' | 'after';
  } | null>(null);
  const justDraggedRef = useRef(false);

  const markDragFinished = () => {
    justDraggedRef.current = true;
    window.setTimeout(() => {
      justDraggedRef.current = false;
    }, 120);
  };

  const computeReorderedIds = (
    ids: string[],
    sourceId: string,
    targetId: string,
    position: 'before' | 'after'
  ): string[] | null => {
    if (sourceId === targetId) return null;
    const fromIdx = ids.indexOf(sourceId);
    if (fromIdx === -1 || !ids.includes(targetId)) return null;
    const next = [...ids];
    next.splice(fromIdx, 1);
    const updatedTargetIdx = next.indexOf(targetId);
    const insertAt = position === 'before' ? updatedTargetIdx : updatedTargetIdx + 1;
    next.splice(insertAt, 0, sourceId);
    if (next.every((id, idx) => id === ids[idx])) return null;
    return next;
  };

  // Quick-add task inline state
  const [quickTaskTitle, setQuickTaskTitle] = useState('');
  const [quickTaskProjectId, setQuickTaskProjectId] = useState<string>(() =>
    pickString(savedProjects?.quickTaskProjectId, '', 128)
  );
  const [quickTaskPriority, setQuickTaskPriority] = useState<TaskPriority>(() =>
    pickEnum(savedProjects?.quickTaskPriority, ['low', 'medium', 'high'], 'medium')
  );

  useEffect(() => {
    writeTabState('cadence_tab_state_projects_v1', {
      selectedClientFilter,
      selectedProjectFilter,
      projectCompletionFilter,
      taskFilter,
      archivedFolderOpen,
      completedFolderOpen,
      archivedTasksFolderOpen,
      taskSearch,
      mainTasksPage,
      completedTasksPage,
      archivedTasksPage,
      collapsedClients,
      quickTaskProjectId,
      quickTaskPriority,
    });
  }, [
    selectedClientFilter,
    selectedProjectFilter,
    projectCompletionFilter,
    taskFilter,
    archivedFolderOpen,
    completedFolderOpen,
    archivedTasksFolderOpen,
    taskSearch,
    mainTasksPage,
    completedTasksPage,
    archivedTasksPage,
    collapsedClients,
    quickTaskProjectId,
    quickTaskPriority,
  ]);

  // Create-only Modals (editing/archiving/deleting handled via unified Details Modal)
  const [projectModalOpen, setProjectModalOpen] = useState(false);
  const [taskModalOpen, setTaskModalOpen] = useState(false);

  // Project form state
  const [pName, setPName] = useState('');
  const [pClientId, setPClientId] = useState('');
  const [pClientCustom, setPClientCustom] = useState('');
  const [pColor, setPColor] = useState<string>(PROJECT_PALETTE[0]);
  const [pBillingType, setPBillingType] = useState<BillingType>('fixed');
  const [pRate, setPRate] = useState('95');
  const [pFixedAmount, setPFixedAmount] = useState('2000');
  const [pBudget, setPBudget] = useState('40');
  const [pDeadline, setPDeadline] = useState('');
  const [pKeywords, setPKeywords] = useState('');
  const [savingProject, setSavingProject] = useState(false);

  // Task form state
  const [tProjectId, setTProjectId] = useState('');
  const [tTitle, setTTitle] = useState('');
  const [tNotes, setTNotes] = useState('');
  const [tPriority, setTPriority] = useState<TaskPriority>('medium');
  const [tStatus, setTStatus] = useState<TaskStatus>('todo');
  const [tEstimate, setTEstimate] = useState('60');
  const [tDueDate, setTDueDate] = useState('');
  const [savingTask, setSavingTask] = useState(false);

  const activeClients = useMemo(
    () => clients.filter((c) => !c.archived),
    [clients]
  );

  const archivedClients = useMemo(
    () => clients.filter((c) => Boolean(c.archived)),
    [clients]
  );

  const activeProjects = useMemo(
    () => projects.filter((p) => p.status === 'active'),
    [projects]
  );

  const archivedProjects = useMemo(
    () => projects.filter((p) => p.status === 'archived'),
    [projects]
  );

  const runningProjectsCount = useMemo(
    () => activeProjects.filter((p) => !p.completed).length,
    [activeProjects]
  );

  const completedProjectsCount = useMemo(
    () => activeProjects.filter((p) => Boolean(p.completed)).length,
    [activeProjects]
  );

  const visibleProjects = useMemo(() => {
    const filtered = activeProjects.filter((p) => {
      if (projectCompletionFilter === 'running') return !p.completed;
      if (projectCompletionFilter === 'completed') return Boolean(p.completed);
      return true;
    });
    return [...filtered].sort((a, b) => {
      const aComp = a.completed ? 1 : 0;
      const bComp = b.completed ? 1 : 0;
      return aComp - bComp;
    });
  }, [activeProjects, projectCompletionFilter]);

  const projectMap = useMemo(
    () => new Map(projects.map((p) => [p.id, p])),
    [projects]
  );

  const clientMap = useMemo(
    () => new Map(clients.map((c) => [c.id, c])),
    [clients]
  );

  const secondsByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of timeEntries) {
      if (e.archived) continue;
      map.set(e.projectId, (map.get(e.projectId) ?? 0) + e.durationSeconds);
    }
    return map;
  }, [timeEntries]);

  const secondsByTask = useMemo(() => {
    const map = new Map<string, number>();
    for (const e of timeEntries) {
      if (e.archived || !e.taskId) continue;
      map.set(e.taskId, (map.get(e.taskId) ?? 0) + e.durationSeconds);
    }
    return map;
  }, [timeEntries]);

  const earliestLoggedByTask = useMemo(
    () => buildEarliestLoggedTimeByTaskMap(timeEntries),
    [timeEntries]
  );

  const taskCountsByProject = useMemo(() => {
    const map = new Map<string, { open: number; total: number }>();
    for (const t of tasks) {
      if (t.archived) continue;
      const cur = map.get(t.projectId) ?? { open: 0, total: 0 };
      cur.total += 1;
      if (t.status !== 'done') cur.open += 1;
      map.set(t.projectId, cur);
    }
    return map;
  }, [tasks]);

  // Group visible projects under active Client Categories
  const clientCategories = useMemo(() => {
    const byClientId = new Map<string, Project[]>();
    for (const c of activeClients) {
      byClientId.set(c.id, []);
    }

    const unassigned: Project[] = [];
    for (const proj of visibleProjects) {
      if (proj.clientId && byClientId.has(proj.clientId)) {
        byClientId.get(proj.clientId)!.push(proj);
      } else {
        const matchByName = activeClients.find(
          (c) => c.name.toLowerCase() === (proj.client || '').toLowerCase()
        );
        if (matchByName) {
          byClientId.get(matchByName.id)!.push(proj);
        } else {
          unassigned.push(proj);
        }
      }
    }

    const categories = activeClients.map((client) => {
      const clientProjs = byClientId.get(client.id) || [];
      let totalSeconds = 0;
      let totalValue = 0;
      for (const proj of clientProjs) {
        const secs = secondsByProject.get(proj.id) ?? 0;
        totalSeconds += secs;
        totalValue +=
          proj.billingType === 'fixed'
            ? proj.fixedAmount
            : (secs / 3600) * proj.hourlyRate;
      }
      return {
        id: client.id,
        name: client.name,
        isUnassigned: false,
        projects: clientProjs,
        totalSeconds,
        totalValue,
      };
    });

    if (unassigned.length > 0) {
      let totalSeconds = 0;
      let totalValue = 0;
      for (const proj of unassigned) {
        const secs = secondsByProject.get(proj.id) ?? 0;
        totalSeconds += secs;
        totalValue +=
          proj.billingType === 'fixed'
            ? proj.fixedAmount
            : (secs / 3600) * proj.hourlyRate;
      }
      categories.push({
        id: '__unassigned__',
        name: 'Other / Unassigned',
        isUnassigned: true,
        projects: unassigned,
        totalSeconds,
        totalValue,
      });
    }

    return categories;
  }, [activeClients, visibleProjects, secondsByProject]);

  const managedClientIds = useMemo(
    () => activeClients.map((c) => c.id),
    [activeClients]
  );

  const handleDropClient = async (targetClientId: string, position: 'before' | 'after') => {
    const sourceId = draggedClientId;
    setDraggedClientId(null);
    setClientDropTarget(null);
    if (!sourceId) return;
    const nextIds = computeReorderedIds(managedClientIds, sourceId, targetClientId, position);
    if (nextIds) {
      await reorderClients(nextIds);
    }
  };

  const handleDropProject = async (
    categoryProjectIds: string[],
    targetProjectId: string,
    position: 'before' | 'after'
  ) => {
    const source = draggedProject;
    setDraggedProject(null);
    setProjectDropTarget(null);
    if (!source) return;
    const nextIds = computeReorderedIds(categoryProjectIds, source.id, targetProjectId, position);
    if (nextIds) {
      await reorderProjects(nextIds);
    }
  };

  const handleDropTask = async (
    taskIds: string[],
    targetTaskId: string,
    position: 'before' | 'after'
  ) => {
    const sourceId = draggedTaskId;
    setDraggedTaskId(null);
    setTaskDropTarget(null);
    if (!sourceId) return;
    const nextIds = computeReorderedIds(taskIds, sourceId, targetTaskId, position);
    if (nextIds) {
      await reorderTasks(nextIds);
    }
  };

  // Map each project to its resolved client category ID
  const projectClientCategoryMap = useMemo(() => {
    const map = new Map<string, string>();
    for (const proj of projects) {
      if (proj.clientId && clientMap.has(proj.clientId)) {
        map.set(proj.id, proj.clientId);
      } else {
        const matchByName = clients.find(
          (c) => c.name.toLowerCase() === (proj.client || '').toLowerCase()
        );
        map.set(proj.id, matchByName ? matchByName.id : '__unassigned__');
      }
    }
    return map;
  }, [projects, clients, clientMap]);

  const toggleClientCollapse = (clientId: string) => {
    setCollapsedClients((prev) => ({ ...prev, [clientId]: !prev[clientId] }));
  };

  const handleSelectClientCategory = (clientId: string) => {
    if (selectedClientFilter === clientId && selectedProjectFilter === 'all') {
      setSelectedClientFilter('all');
    } else {
      setSelectedClientFilter(clientId);
      setSelectedProjectFilter('all');
    }
  };

  const handleSelectProjectRow = (projectId: string, clientId: string) => {
    if (selectedProjectFilter === projectId) {
      setSelectedProjectFilter('all');
    } else {
      setSelectedClientFilter(clientId);
      setSelectedProjectFilter(projectId);
    }
  };

  const handleCreateClientInline = async (e: React.FormEvent) => {
    e.preventDefault();
    const cleaned = newClientName.trim();
    if (!cleaned) return;
    const newId = await createClient(cleaned);
    setNewClientName('');
    setAddingClient(false);
    setCollapsedClients((prev) => ({ ...prev, [newId]: false }));
  };

  const openNewProjectModal = (preselectedClientId?: string) => {
    setPName('');
    const resolvedClientId =
      preselectedClientId && preselectedClientId !== '__unassigned__'
        ? preselectedClientId
        : selectedClientFilter !== 'all' && selectedClientFilter !== '__unassigned__'
          ? selectedClientFilter
          : activeClients[0]?.id || '__new__';
    setPClientId(resolvedClientId);
    setPClientCustom('');
    setPColor(PROJECT_PALETTE[projects.length % PROJECT_PALETTE.length]);
    setPBillingType('fixed');
    setPRate(String(settings?.defaultHourlyRate ?? 95));
    setPFixedAmount('2000');
    setPBudget('40');
    setPDeadline('');
    setPKeywords('');
    setProjectModalOpen(true);
  };

  const handleSaveProject = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!pName.trim()) return;
    setSavingProject(true);
    try {
      const selectedClientObj =
        pClientId && pClientId !== '__new__' ? clientMap.get(pClientId) : undefined;
      const clientName = selectedClientObj
        ? selectedClientObj.name
        : pClientCustom.trim() || 'Personal';

      await createProject({
        name: pName.trim(),
        client: clientName,
        clientId: selectedClientObj?.id,
        color: pColor,
        billingType: pBillingType,
        hourlyRate: pBillingType === 'hourly' ? Number(pRate) || 0 : 0,
        fixedAmount: pBillingType === 'fixed' ? Number(pFixedAmount) || 0 : 0,
        budgetHours: Number(pBudget) || 0,
        deadline: pDeadline,
        matchKeywords: parseMatchKeywords(pKeywords),
      });
      setProjectModalOpen(false);
    } finally {
      setSavingProject(false);
    }
  };

  const scopedActiveProjects = useMemo(() => {
    if (selectedClientFilter === 'all') return activeProjects;
    return activeProjects.filter(
      (p) => projectClientCategoryMap.get(p.id) === selectedClientFilter
    );
  }, [activeProjects, selectedClientFilter, projectClientCategoryMap]);

  const openNewTaskModal = () => {
    setTProjectId(
      selectedProjectFilter !== 'all'
        ? selectedProjectFilter
        : scopedActiveProjects[0]?.id || activeProjects[0]?.id || ''
    );
    setTTitle('');
    setTNotes('');
    setTPriority('medium');
    setTStatus('todo');
    setTEstimate('60');
    setTDueDate('');
    setTaskModalOpen(true);
  };

  const handleSaveTask = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!tTitle.trim() || !tProjectId) return;
    setSavingTask(true);
    try {
      await createTask({
        projectId: tProjectId,
        title: tTitle.trim(),
        notes: tNotes.trim(),
        priority: tPriority,
        status: tStatus,
        estimatedMinutes: Number(tEstimate) || 0,
        dueDate: tDueDate,
      });
      setTaskModalOpen(false);
    } finally {
      setSavingTask(false);
    }
  };

  const handleQuickAddTask = async (e: React.FormEvent) => {
    e.preventDefault();
    const targetProject =
      selectedProjectFilter !== 'all'
        ? selectedProjectFilter
        : quickTaskProjectId || scopedActiveProjects[0]?.id || activeProjects[0]?.id || '';
    if (!quickTaskTitle.trim() || !targetProject) return;

    await createTask({
      projectId: targetProject,
      title: quickTaskTitle.trim(),
      notes: '',
      priority: quickTaskPriority,
      status: 'todo',
      estimatedMinutes: 60,
      dueDate: '',
    });
    setQuickTaskTitle('');
  };

  const taskDateBounds = useMemo(
    () => resolveFilterDateBounds(taskFilter, todayKey, settings?.workweekStart ?? 'monday'),
    [taskFilter, todayKey, settings?.workweekStart]
  );

  const taskLoggedInScope = useMemo(() => {
    const map = new Map<string, number>();
    const billableMap = new Map<string, number>();
    const nonBillableMap = new Map<string, number>();
    const inRange = (dateKey?: string) =>
      !taskDateBounds ||
      (Boolean(dateKey) &&
        dateKey! >= taskDateBounds.startKey &&
        dateKey! <= taskDateBounds.endKey);

    for (const entry of timeEntries) {
      if (entry.archived || !entry.taskId || !inRange(entry.dateKey)) continue;
      if (entry.billable) {
        billableMap.set(entry.taskId, (billableMap.get(entry.taskId) ?? 0) + entry.durationSeconds);
      } else {
        nonBillableMap.set(
          entry.taskId,
          (nonBillableMap.get(entry.taskId) ?? 0) + entry.durationSeconds
        );
      }
      if (
        taskFilter.billing === 'all' ||
        (taskFilter.billing === 'billable' ? entry.billable : !entry.billable)
      ) {
        map.set(entry.taskId, (map.get(entry.taskId) ?? 0) + entry.durationSeconds);
      }
    }
    return { map, billableMap, nonBillableMap };
  }, [timeEntries, taskDateBounds, taskFilter.billing]);

  const baseScopedTasks = useMemo(() => {
    const q = taskSearch.trim().toLowerCase();
    return tasks.filter((t) => {
      if (t.archived) return false;
      if (selectedProjectFilter !== 'all') {
        if (t.projectId !== selectedProjectFilter) return false;
      } else if (selectedClientFilter !== 'all') {
        if (projectClientCategoryMap.get(t.projectId) !== selectedClientFilter) {
          return false;
        }
      }
      if (taskDateBounds) {
        const hasLog = (taskLoggedInScope.map.get(t.id) ?? 0) > 0;
        const dueKey = t.dueDate || '';
        const dueIn = dueKey >= taskDateBounds.startKey && dueKey <= taskDateBounds.endKey;
        const createdKey = t.createdAt ? t.createdAt.slice(0, 10) : '';
        const createdIn =
          createdKey >= taskDateBounds.startKey && createdKey <= taskDateBounds.endKey;
        if (!hasLog && !dueIn && !createdIn) return false;
      }
      if (q) {
        const proj = projectMap.get(t.projectId);
        const pNameMatch = proj?.name.toLowerCase().includes(q) ?? false;
        const cNameMatch = proj?.client.toLowerCase().includes(q) ?? false;
        if (
          !t.title.toLowerCase().includes(q) &&
          !t.notes.toLowerCase().includes(q) &&
          !pNameMatch &&
          !cNameMatch
        ) {
          return false;
        }
      }
      return true;
    });
  }, [
    tasks,
    selectedClientFilter,
    selectedProjectFilter,
    projectClientCategoryMap,
    taskDateBounds,
    taskLoggedInScope.map,
    taskSearch,
    projectMap,
  ]);

  const projectsFilterCounts = useMemo(() => {
    let loggedYes = 0;
    let loggedNo = 0;
    let billable = 0;
    let nonBillable = 0;
    const status = { all: 0, in_progress: 0, review: 0, todo: 0, done: 0 };
    const priority: Record<TaskPriority, number> = { high: 0, medium: 0, low: 0 };
    for (const t of baseScopedTasks) {
      if ((taskLoggedInScope.map.get(t.id) ?? 0) > 0) loggedYes += 1;
      else loggedNo += 1;
      const bSec = taskLoggedInScope.billableMap.get(t.id) ?? 0;
      const nbSec = taskLoggedInScope.nonBillableMap.get(t.id) ?? 0;
      if (bSec > 0 || (nbSec === 0 && t.billable !== false)) billable += 1;
      if (nbSec > 0 || (bSec === 0 && t.billable === false)) nonBillable += 1;
      status.all += 1;
      status[t.status] += 1;
      priority[t.priority] += 1;
    }
    return {
      logged: { all: baseScopedTasks.length, yes: loggedYes, no: loggedNo },
      billing: { all: baseScopedTasks.length, billable, nonBillable },
      status,
      priority,
    };
  }, [baseScopedTasks, taskLoggedInScope]);

  const filteredTasks = useMemo(() => {
    return baseScopedTasks.filter((t) => {
      if (taskFilter.loggedHours !== 'all') {
        const hasLog = (taskLoggedInScope.map.get(t.id) ?? 0) > 0;
        if (taskFilter.loggedHours === 'yes' ? !hasLog : hasLog) return false;
      }
      if (taskFilter.billing !== 'all') {
        const bSec = taskLoggedInScope.billableMap.get(t.id) ?? 0;
        const nbSec = taskLoggedInScope.nonBillableMap.get(t.id) ?? 0;
        const matches =
          taskFilter.billing === 'billable'
            ? bSec > 0 || (nbSec === 0 && t.billable !== false)
            : nbSec > 0 || (bSec === 0 && t.billable === false);
        if (!matches) return false;
      }
      if (statusFilter !== 'all' && t.status !== statusFilter) return false;
      if (priorityFilter !== 'all' && t.priority !== priorityFilter) return false;
      return true;
    });
  }, [baseScopedTasks, taskFilter.loggedHours, taskFilter.billing, statusFilter, priorityFilter, taskLoggedInScope]);

  const hasTaskCustomizationChanges =
    hasActiveCadenceFilter(taskFilter, 'all') ||
    taskSearch.trim().length > 0 ||
    currentTaskSort !== 'manual' ||
    completedTaskSort !== 'completed_desc';

  const resetTaskCustomization = () => {
    setTaskFilter(createDefaultCadenceFilter(todayKey, 'all'));
    setTaskSearch('');
    handleCurrentTaskSortChange('manual');
    handleCompletedTaskSortChange('completed_desc');
    setMainTasksPage(1);
    setCompletedTasksPage(1);
  };

  const archivedTasks = useMemo(() => {
    return tasks.filter((t) => {
      if (!t.archived) return false;
      if (selectedProjectFilter !== 'all') {
        return t.projectId === selectedProjectFilter;
      }
      if (selectedClientFilter !== 'all') {
        return projectClientCategoryMap.get(t.projectId) === selectedClientFilter;
      }
      return true;
    });
  }, [tasks, selectedClientFilter, selectedProjectFilter, projectClientCategoryMap]);

  const selectedClientName =
    selectedClientFilter === 'all'
      ? null
      : selectedClientFilter === '__unassigned__'
        ? 'Other / Unassigned'
        : clientMap.get(selectedClientFilter)?.name ?? null;

  const selectedProjectName =
    selectedProjectFilter === 'all'
      ? null
      : projectMap.get(selectedProjectFilter)?.name ?? null;

  return (
    <div className="space-y-6">
      {/* Clients & Nested Project Lists Section */}
      <section className="space-y-4">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="text-[11px] font-mono uppercase tracking-[0.14em] text-slate-500 dark:text-cadence-cyan">
              03 · Engineering Workbench
            </p>
            <h2 className="text-base font-semibold text-slate-900 dark:text-cadence-text mt-0.5">
              Clients &amp; Projects
            </h2>
            <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted mt-0.5">
              Organized by client category. Drag clients or projects up/down to reorder, or click to filter work tasks below.
            </p>
          </div>
          <div className="flex flex-wrap items-center gap-2 sm:gap-2.5 max-w-full">
            {activeProjects.length > 0 && (
              <div
                role="group"
                aria-label="Filter projects by completion state"
                className="inline-flex flex-wrap items-center p-0.5 rounded-lg bg-slate-100 dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border max-w-full"
              >
                {(
                  [
                    { id: 'all', label: `All (${activeProjects.length})` },
                    { id: 'running', label: `Running (${runningProjectsCount})` },
                    { id: 'completed', label: `Completed (${completedProjectsCount})` },
                  ] as const
                ).map((opt) => {
                  const active = projectCompletionFilter === opt.id;
                  return (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => setProjectCompletionFilter(opt.id)}
                      aria-pressed={active}
                      className={`h-8 px-2 sm:px-2.5 text-[12.5px] sm:text-[13px] font-medium rounded-md transition-colors whitespace-nowrap font-mono tabular-nums ${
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
            )}
            <button
              type="button"
              onClick={() => (onOpenAddClient ? onOpenAddClient() : setAddingClient((v) => !v))}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-3.5 py-2 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-card hover:bg-slate-50 dark:hover:bg-cadence-panel border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
            >
              <Briefcase className="w-3.5 h-3.5 text-slate-500 dark:text-cadence-muted" />
              New Client
            </button>
            <button
              type="button"
              onClick={() => (onOpenAddProject ? onOpenAddProject(null) : openNewProjectModal())}
              className="min-h-[38px] inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              New Project
            </button>
          </div>
        </div>

        {/* Inline New Client Category Creator */}
        {addingClient && (
          <form
            onSubmit={(e) => void handleCreateClientInline(e)}
            className="bg-white dark:bg-cadence-card border border-blue-200 dark:border-cadence-cyan/40 rounded-xl p-5 flex flex-col sm:flex-row items-stretch sm:items-center gap-3"
          >
            <div className="flex items-center gap-2 text-[12.5px] font-medium text-slate-700 dark:text-cadence-text shrink-0">
              <Briefcase className="w-4 h-4 text-blue-600 dark:text-cadence-cyan" />
              <span>New Client Category</span>
            </div>
            <input
              type="text"
              autoFocus
              maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
              value={newClientName}
              onChange={(e) => setNewClientName(e.target.value)}
              placeholder="e.g. Northstar Logistics, Acme Studio, Personal..."
              className="flex-1 min-h-[36px] px-3 py-1.5 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-cadence-cyan/20 focus:border-cadence-cyan"
              required
            />
            <div className="flex items-center gap-2">
              <button
                type="submit"
                className="min-h-[36px] px-4 py-1.5 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg transition-colors whitespace-nowrap"
              >
                Create Client
              </button>
              <button
                type="button"
                onClick={() => {
                  setAddingClient(false);
                  setNewClientName('');
                }}
                className="min-h-[36px] px-3 py-1.5 text-sm font-medium text-slate-500 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-lg"
              >
                Cancel
              </button>
            </div>
          </form>
        )}

        {/* Client Categories with Nested Project Lists */}
        {clientCategories.length === 0 ? (
          <div className="bg-white dark:bg-cadence-card border border-slate-200 dark:border-cadence-border rounded-xl p-10 text-center">
            <p className="text-sm text-slate-600 dark:text-cadence-muted mb-4">
              Create your first client category and add projects underneath to organize tasks, hourly rates, and fixed-price work.
            </p>
            <div className="inline-flex flex-wrap items-center justify-center gap-2.5">
              <button
                type="button"
                onClick={() => (onOpenAddClient ? onOpenAddClient() : setAddingClient(true))}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel border border-slate-300 dark:border-cadence-border hover:bg-slate-50 dark:hover:bg-cadence-bg rounded-lg whitespace-nowrap"
              >
                <Briefcase className="w-3.5 h-3.5" />
                Create Client
              </button>
              <button
                type="button"
                onClick={() => (onOpenAddProject ? onOpenAddProject(null) : openNewProjectModal())}
                className="inline-flex items-center gap-1.5 px-4 py-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 rounded-lg whitespace-nowrap"
              >
                <Plus className="w-3.5 h-3.5" />
                Create Project
              </button>
            </div>
          </div>
        ) : (
          <div className="space-y-4">
            {clientCategories.map((category) => {
              const isCollapsed = Boolean(collapsedClients[category.id]);
              const isClientSelected =
                selectedClientFilter === category.id && selectedProjectFilter === 'all';
              const canReorderClient = !category.isUnassigned && managedClientIds.length > 1;
              const isDraggingClient = draggedClientId === category.id;
              const clientDropPos =
                clientDropTarget?.id === category.id ? clientDropTarget.position : null;

              const fullCategoryActiveProjectIds = activeProjects
                .filter((p) => projectClientCategoryMap.get(p.id) === category.id)
                .map((p) => p.id);
              const runningInCategoryCount = category.projects.filter((p) => !p.completed).length;
              const completedInCategoryCount = category.projects.filter((p) => Boolean(p.completed)).length;

              return (
                <div
                  key={category.id}
                  onDragOver={(e) => {
                    if (!canReorderClient || !draggedClientId || draggedClientId === category.id) {
                      return;
                    }
                    e.preventDefault();
                    e.dataTransfer.dropEffect = 'move';
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position: 'before' | 'after' =
                      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                    setClientDropTarget((prev) =>
                      prev?.id === category.id && prev.position === position
                        ? prev
                        : { id: category.id, position }
                    );
                  }}
                  onDragLeave={(e) => {
                    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                      setClientDropTarget((prev) => (prev?.id === category.id ? null : prev));
                    }
                  }}
                  onDrop={(e) => {
                    if (!canReorderClient || !draggedClientId) return;
                    e.preventDefault();
                    const rect = e.currentTarget.getBoundingClientRect();
                    const position: 'before' | 'after' =
                      e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                    markDragFinished();
                    void handleDropClient(category.id, position);
                  }}
                  className={`relative bg-white dark:bg-cadence-card rounded-xl border transition-all ${
                    isDraggingClient ? 'opacity-45' : ''
                  } ${
                    isClientSelected
                      ? 'border-blue-600 dark:border-cadence-cyan ring-1 ring-blue-600/20 dark:ring-cadence-cyan/30'
                      : 'border-slate-200/90 dark:border-cadence-border'
                  }`}
                >
                  {clientDropPos === 'before' && (
                    <div
                      className="pointer-events-none absolute -top-1.5 left-3 right-3 h-1 rounded-full bg-cadence-cyan z-20"
                      aria-hidden="true"
                    />
                  )}
                  {clientDropPos === 'after' && (
                    <div
                      className="pointer-events-none absolute -bottom-1.5 left-3 right-3 h-1 rounded-full bg-cadence-cyan z-20"
                      aria-hidden="true"
                    />
                  )}
                  {/* Client Category Header */}
                  <div
                    draggable={canReorderClient}
                    onDragStart={(e) => {
                      if (!canReorderClient) return;
                      setDraggedClientId(category.id);
                      setClientDropTarget(null);
                      e.dataTransfer.effectAllowed = 'move';
                      e.dataTransfer.setData('text/plain', category.id);
                    }}
                    onDragEnd={() => {
                      setDraggedClientId(null);
                      setClientDropTarget(null);
                      markDragFinished();
                    }}
                    onContextMenu={(e) => {
                      if (!onOpenTaskQuadMenu || category.isUnassigned) return;
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenTaskQuadMenu({
                        kind: 'client',
                        x: e.clientX,
                        y: e.clientY,
                        clientId: category.id,
                      });
                    }}
                    title={
                      !category.isUnassigned
                        ? canReorderClient
                          ? 'Right-click for client options · Drag up or down to reorder'
                          : 'Right-click for client options'
                        : undefined
                    }
                    className={`px-3.5 sm:px-5 py-3 sm:py-3.5 bg-slate-50/80 dark:bg-cadence-panel border-b border-slate-200/90 dark:border-cadence-border rounded-t-xl flex flex-col sm:flex-row sm:items-center sm:justify-between gap-2.5 sm:gap-3 ${
                      canReorderClient ? 'cursor-grab active:cursor-grabbing' : ''
                    } ${isCollapsed ? 'rounded-b-xl border-b-0' : ''}`}
                  >
                    <div className="flex items-center gap-1.5 sm:gap-2 min-w-0 w-full sm:w-auto sm:flex-1">
                      {canReorderClient && (
                        <GripVertical
                          className="w-4 h-4 text-slate-300 dark:text-slate-600 hover:text-slate-500 dark:hover:text-cadence-muted shrink-0 transition-colors"
                          aria-hidden="true"
                        />
                      )}
                      <button
                        type="button"
                        onClick={() => toggleClientCollapse(category.id)}
                        aria-label={isCollapsed ? `Expand ${category.name}` : `Collapse ${category.name}`}
                        className="p-1 text-slate-400 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-md shrink-0"
                      >
                        {isCollapsed ? (
                          <ChevronRight className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>

                      <Briefcase className="w-4 h-4 text-slate-500 dark:text-cadence-cyan/80 shrink-0" />

                      <button
                        type="button"
                        onClick={() => {
                          if (justDraggedRef.current) return;
                          handleSelectClientCategory(category.id);
                        }}
                        title={!category.isUnassigned ? 'Click to filter · Right-click for client options' : undefined}
                        className="text-left min-w-0 flex-1 group flex flex-wrap items-baseline gap-x-2 gap-y-0.5"
                      >
                        <h3 className="text-sm font-semibold text-slate-900 dark:text-cadence-text group-hover:text-blue-600 dark:group-hover:text-cadence-cyan transition-colors break-words">
                          {category.name}
                        </h3>
                        <span className="text-[12px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                          {category.projects.length}{' '}
                          {category.projects.length === 1 ? 'project' : 'projects'}
                        </span>
                      </button>
                    </div>

                    <div className="flex flex-wrap items-center justify-between sm:justify-end gap-2 sm:gap-3 w-full sm:w-auto sm:shrink-0">
                      <div className="hidden sm:flex items-center gap-3 text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-cadence-text pr-2.5 border-r border-slate-200 dark:border-cadence-border">
                        <span>{formatDecimalHours(category.totalSeconds)}</span>
                        {category.totalValue > 0 && (
                          <span className="text-emerald-600 dark:text-cadence-success font-medium">
                            {formatCurrency(category.totalValue)}
                          </span>
                        )}
                      </div>

                      <div className="flex flex-wrap items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handleSelectClientCategory(category.id)}
                          className={`inline-flex items-center gap-1 px-2.5 py-1 text-[12.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                            isClientSelected
                              ? 'border-blue-500/40 dark:border-cadence-cyan/50 bg-blue-500/10 dark:bg-cadence-cyan/10 text-blue-600 dark:text-cadence-cyan'
                              : 'border-slate-300 dark:border-cadence-border text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-card'
                          }`}
                        >
                          <Filter className="w-3.5 h-3.5" />
                          <span>{isClientSelected ? 'Filtered' : 'Filter'}</span>
                        </button>
                        {!category.isUnassigned && (
                          <button
                            type="button"
                            onClick={() =>
                              onOpenAddProject
                                ? onOpenAddProject(category.id)
                                : openNewProjectModal(category.id)
                            }
                            className="inline-flex items-center gap-1 px-2.5 py-1 text-[12.5px] font-medium text-blue-600 dark:text-cadence-cyan hover:bg-blue-50 dark:hover:bg-cadence-cyan/10 rounded-md transition-colors whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add Project
                          </button>
                        )}
                        {!category.isUnassigned && (
                          <button
                            type="button"
                            onClick={() => onInspectItem?.({ kind: 'client', id: category.id })}
                            aria-label={`Inspect ${category.name}`}
                            title="Inspect client details"
                            className="p-1.5 text-slate-400 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text hover:bg-slate-200/70 dark:hover:bg-cadence-card rounded-md"
                          >
                            <Info className="w-3.5 h-3.5" />
                          </button>
                        )}
                      </div>
                    </div>
                  </div>

                  {/* Project List inside Client Category */}
                  {!isCollapsed && (
                    category.projects.length === 0 ? (
                      <div className="px-4 sm:px-6 py-5 flex flex-wrap items-center justify-between gap-2.5 sm:gap-3 text-[12.5px] text-slate-500 dark:text-cadence-muted">
                        <span>No projects under {category.name} yet.</span>
                        {!category.isUnassigned && (
                          <button
                            type="button"
                            onClick={() => openNewProjectModal(category.id)}
                            className="inline-flex items-center gap-1 font-medium text-blue-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            Add first project
                          </button>
                        )}
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100 dark:divide-cadence-border/70 rounded-b-xl overflow-hidden">
                        {category.projects.map((project) => {
                          const loggedSeconds = secondsByProject.get(project.id) ?? 0;
                          const loggedHours = loggedSeconds / 3600;
                          const rawBudgetPercent =
                            project.budgetHours > 0
                              ? Math.round((loggedHours / project.budgetHours) * 100)
                              : 0;
                          const budgetPercent = Math.min(100, rawBudgetPercent);
                          const isOverBudget =
                            project.budgetHours > 0 && loggedHours > project.budgetHours;
                          const isNearBudgetCap =
                            !isOverBudget && project.budgetHours > 0 && rawBudgetPercent >= 80;
                          const taskCounts = taskCountsByProject.get(project.id);
                          const openCount = taskCounts?.open ?? 0;
                          const totalTaskCount = taskCounts?.total ?? 0;
                          const isSelected = selectedProjectFilter === project.id;
                          const isCompleted = Boolean(project.completed);
                          const deadlineMeta = getDeadlineMeta(project.deadline, isCompleted);
                          const canReorderProject = isCompleted
                            ? completedInCategoryCount > 1
                            : runningInCategoryCount > 1;
                          const isDraggingThisProject = draggedProject?.id === project.id;
                          const canAcceptProjectDrop =
                            canReorderProject &&
                            Boolean(draggedProject) &&
                            draggedProject!.id !== project.id &&
                            draggedProject!.categoryId === category.id &&
                            draggedProject!.completed === isCompleted;
                          const projectDropPos =
                            projectDropTarget?.id === project.id ? projectDropTarget.position : null;

                          return (
                            <div
                              key={project.id}
                              draggable={canReorderProject}
                              onDragStart={(e) => {
                                if (!canReorderProject) return;
                                e.stopPropagation();
                                setDraggedProject({
                                  id: project.id,
                                  categoryId: category.id,
                                  completed: isCompleted,
                                });
                                setProjectDropTarget(null);
                                e.dataTransfer.effectAllowed = 'move';
                                e.dataTransfer.setData('text/plain', project.id);
                              }}
                              onDragOver={(e) => {
                                if (!canAcceptProjectDrop) return;
                                e.preventDefault();
                                e.stopPropagation();
                                e.dataTransfer.dropEffect = 'move';
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position: 'before' | 'after' =
                                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                setProjectDropTarget((prev) =>
                                  prev?.id === project.id && prev.position === position
                                    ? prev
                                    : { id: project.id, position }
                                );
                              }}
                              onDragLeave={(e) => {
                                if (!e.currentTarget.contains(e.relatedTarget as Node | null)) {
                                  setProjectDropTarget((prev) =>
                                    prev?.id === project.id ? null : prev
                                  );
                                }
                              }}
                              onDrop={(e) => {
                                if (!canAcceptProjectDrop) return;
                                e.preventDefault();
                                e.stopPropagation();
                                const rect = e.currentTarget.getBoundingClientRect();
                                const position: 'before' | 'after' =
                                  e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                                markDragFinished();
                                void handleDropProject(
                                  fullCategoryActiveProjectIds,
                                  project.id,
                                  position
                                );
                              }}
                              onDragEnd={(e) => {
                                e.stopPropagation();
                                setDraggedProject(null);
                                setProjectDropTarget(null);
                                markDragFinished();
                              }}
                              onContextMenu={(e) => {
                                if (!onOpenTaskQuadMenu) return;
                                e.preventDefault();
                                e.stopPropagation();
                                onOpenTaskQuadMenu({
                                  kind: 'project',
                                  x: e.clientX,
                                  y: e.clientY,
                                  projectId: project.id,
                                });
                              }}
                              title={
                                canReorderProject
                                  ? 'Right-click for project options · Drag up or down to reorder'
                                  : 'Right-click for project options'
                              }
                              className={`group relative px-3.5 sm:px-5 py-3.5 flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4 transition-all ${
                                canReorderProject
                                  ? 'cursor-grab active:cursor-grabbing'
                                  : 'cursor-default'
                              } ${isDraggingThisProject ? 'opacity-40' : ''} ${
                                isSelected
                                  ? 'bg-blue-50/70 dark:bg-cadence-cyan/[0.07] border-l-2 border-l-blue-600 dark:border-l-cadence-cyan'
                                  : 'hover:bg-slate-50/70 dark:hover:bg-cadence-panel/60'
                              }`}
                            >
                              {projectDropPos === 'before' && (
                                <div
                                  className="pointer-events-none absolute top-0 left-4 right-4 h-0.5 rounded-full bg-cadence-cyan z-10"
                                  aria-hidden="true"
                                />
                              )}
                              {projectDropPos === 'after' && (
                                <div
                                  className="pointer-events-none absolute bottom-0 left-4 right-4 h-0.5 rounded-full bg-cadence-cyan z-10"
                                  aria-hidden="true"
                                />
                              )}
                              {/* Left: Drag Handle, Complete tick, Project Name, Status, Priority & Open Tasks */}
                              <div className="flex items-start gap-2.5 min-w-0 w-full lg:w-auto lg:flex-1">
                                {canReorderProject && (
                                  <GripVertical
                                    className="w-4 h-4 mt-0.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 dark:group-hover:text-cadence-muted shrink-0 transition-colors"
                                    aria-hidden="true"
                                  />
                                )}
                                {!project.isSystemMisc ? (
                                  <button
                                    type="button"
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      void toggleProjectCompleted(project.id, !isCompleted);
                                    }}
                                    aria-label={
                                      isCompleted
                                        ? `Mark ${project.name} as running`
                                        : `Mark ${project.name} as completed`
                                    }
                                    title={
                                      isCompleted
                                        ? 'Completed — click to mark as currently running'
                                        : 'Running — click to tick as successfully completed'
                                    }
                                    className={`mt-0.5 shrink-0 transition-colors ${
                                      isCompleted
                                        ? 'text-emerald-600 dark:text-cadence-success hover:text-emerald-700 dark:hover:text-emerald-300'
                                        : 'text-slate-300 dark:text-slate-600 hover:text-emerald-600 dark:hover:text-cadence-success'
                                    }`}
                                  >
                                    {isCompleted ? (
                                      <CheckCircle2 className="w-4 h-4" />
                                    ) : (
                                      <Circle className="w-4 h-4" />
                                    )}
                                  </button>
                                ) : (
                                  <span className="w-4 h-4 shrink-0" aria-hidden="true" />
                                )}
                                <span
                                  className={`w-2.5 h-2.5 rounded-[2px] shrink-0 mt-1.5 ${
                                    isCompleted ? 'opacity-60' : ''
                                  }`}
                                  style={{ backgroundColor: project.color }}
                                  aria-hidden="true"
                                />
                                <div className="min-w-0 flex-1">
                                  <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
                                    <h4
                                      className={`text-sm font-semibold break-words max-w-full ${
                                        isCompleted
                                          ? 'text-slate-600 dark:text-cadence-muted'
                                          : 'text-slate-900 dark:text-cadence-text'
                                      }`}
                                    >
                                      {project.name}
                                    </h4>
                                    <span
                                      className={`inline-flex items-center px-1.5 py-0.5 text-[10.5px] font-mono uppercase tracking-wider font-medium rounded border ${
                                        isCompleted
                                          ? 'bg-emerald-50 text-emerald-700 border-emerald-200 dark:bg-cadence-success/10 dark:text-cadence-success dark:border-cadence-success/35'
                                          : 'bg-cyan-50 text-cyan-800 border-cyan-200 dark:bg-cadence-cyan/10 dark:text-cadence-cyan dark:border-cadence-cyan/35'
                                      }`}
                                    >
                                      {isCompleted ? 'Done' : 'Active'}
                                    </span>
                                    {!isCompleted && project.priority === 'high' && (
                                      <span className="inline-flex items-center px-1.5 py-0.5 text-[10.5px] font-mono uppercase tracking-wider font-medium rounded border bg-red-50 text-red-700 border-red-200 dark:bg-red-500/10 dark:text-red-400 dark:border-red-500/35">
                                        High
                                      </span>
                                    )}
                                    <span className="text-[12px] text-slate-500 dark:text-cadence-muted">
                                      · {project.billingType === 'fixed' ? 'Fixed Value' : 'Hourly'}
                                    </span>
                                  </div>
                                  <div className="flex flex-wrap items-center gap-x-3 gap-y-1 mt-1 text-[12px] text-slate-500 dark:text-cadence-muted">
                                    <span className="font-mono tabular-nums">
                                      {openCount} open / {totalTaskCount} total{' '}
                                      {totalTaskCount === 1 ? 'task' : 'tasks'}
                                    </span>
                                    {deadlineMeta && (
                                      <span
                                        className={`font-mono tabular-nums ${
                                          deadlineMeta.tone === 'overdue'
                                            ? 'text-red-600 dark:text-red-400 font-medium'
                                            : deadlineMeta.tone === 'soon'
                                              ? 'text-amber-600 dark:text-cadence-warning font-medium'
                                              : 'text-slate-500 dark:text-cadence-muted'
                                        }`}
                                      >
                                        Due {deadlineMeta.formattedDate}
                                        {!isCompleted ? ` (${deadlineMeta.relativeLabel})` : ''}
                                      </span>
                                    )}
                                    {project.budgetHours > 0 && (
                                      <span className="inline-flex items-center gap-2">
                                        <span className="w-20 h-1.5 bg-slate-100 dark:bg-cadence-bg border border-slate-200/70 dark:border-cadence-border/70 rounded-full overflow-hidden inline-block align-middle">
                                          <span
                                            className="block h-full rounded-full transition-all"
                                            style={{
                                              width: `${budgetPercent}%`,
                                              backgroundColor: isOverBudget
                                                ? '#EF4444'
                                                : isNearBudgetCap
                                                  ? '#F5B942'
                                                  : '#34D399',
                                            }}
                                          />
                                        </span>
                                        <span
                                          className={`font-mono tabular-nums ${
                                            isOverBudget
                                              ? 'text-red-600 dark:text-red-400 font-medium'
                                              : isNearBudgetCap
                                                ? 'text-amber-600 dark:text-cadence-warning font-medium'
                                                : 'text-emerald-700 dark:text-cadence-success'
                                          }`}
                                        >
                                          {rawBudgetPercent}% of {project.budgetHours}h
                                        </span>
                                      </span>
                                    )}
                                  </div>
                                </div>
                              </div>

                              {/* Middle: Project Economics (Value / Rate / Hours Tracked) */}
                              <div className="grid grid-cols-2 sm:grid-cols-3 gap-x-4 gap-y-2.5 sm:gap-6 pl-0 sm:pl-5 lg:pl-0 lg:shrink-0 w-full lg:w-auto text-[12.5px]">
                                {project.billingType === 'fixed' ? (
                                  <>
                                    <div className="min-w-0">
                                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                                        Project Value
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-cadence-text mt-0.5 break-words">
                                        {formatCurrency(project.fixedAmount)}
                                      </p>
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                                        Hours Tracked
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-cadence-text mt-0.5 break-words">
                                        {formatDecimalHours(loggedSeconds)}
                                      </p>
                                    </div>
                                    <div className="min-w-0 col-span-2 sm:col-span-1 sm:text-right">
                                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                                        Effective Rate
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-cadence-success mt-0.5 break-words">
                                        {loggedHours > 0
                                          ? `${formatCurrency(project.fixedAmount / loggedHours, 2)}/h`
                                          : '—'}
                                      </p>
                                    </div>
                                  </>
                                ) : (
                                  <>
                                    <div className="min-w-0">
                                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                                        Hourly Rate
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-cadence-text mt-0.5 break-words">
                                        {project.hourlyRate > 0
                                          ? `${formatCurrency(project.hourlyRate)}/h`
                                          : 'Non-billable'}
                                      </p>
                                    </div>
                                    <div className="min-w-0">
                                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                                        Hours Tracked
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-slate-900 dark:text-cadence-text mt-0.5 break-words">
                                        {formatDecimalHours(loggedSeconds)}
                                      </p>
                                    </div>
                                    <div className="min-w-0 col-span-2 sm:col-span-1 sm:text-right">
                                      <p className="text-[10.5px] font-mono uppercase tracking-wider text-slate-500 dark:text-cadence-muted">
                                        Total Value
                                      </p>
                                      <p className="font-mono tabular-nums font-semibold text-emerald-600 dark:text-cadence-success mt-0.5 break-words">
                                        {formatCurrency(loggedHours * project.hourlyRate, 2)}
                                      </p>
                                    </div>
                                  </>
                                )}
                              </div>

                              {/* Right: Safe Task Filter & Quick Archive */}
                              <div
                                className="flex flex-wrap items-center justify-between sm:justify-end gap-1.5 lg:shrink-0 pl-0 sm:pl-5 lg:pl-3 lg:border-l border-slate-100 dark:border-cadence-border"
                                onClick={(e) => e.stopPropagation()}
                              >
                                <button
                                  type="button"
                                  onClick={() => handleSelectProjectRow(project.id, category.id)}
                                  className={`px-2.5 py-1 text-[12.5px] font-medium rounded-md border transition-colors whitespace-nowrap ${
                                    isSelected
                                      ? 'border-blue-500/40 dark:border-cadence-cyan/50 bg-blue-500/10 dark:bg-cadence-cyan/10 text-blue-600 dark:text-cadence-cyan'
                                      : 'border-slate-300 dark:border-cadence-border text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text hover:bg-slate-100 dark:hover:bg-cadence-panel'
                                  }`}
                                >
                                  {isSelected ? 'Filtered' : 'Filter Tasks'}
                                </button>
                                {!project.isSystemMisc && (
                                  <button
                                    type="button"
                                    onClick={() => void toggleProjectStatus(project.id, 'archived')}
                                    aria-label={`Archive ${project.name}`}
                                    title="Archive project (independent of completion)"
                                    className="p-1.5 text-slate-400 dark:text-cadence-muted hover:text-amber-600 dark:hover:text-cadence-warning hover:bg-slate-100 dark:hover:bg-cadence-panel rounded-md transition-colors shrink-0"
                                  >
                                    <Archive className="w-3.5 h-3.5" />
                                  </button>
                                )}
                              </div>
                            </div>
                          );
                        })}
                      </div>
                    )
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Archived Clients & Projects Folder (collapsed by default, opens on click) */}
        {(archivedProjects.length > 0 || archivedClients.length > 0) && (
          <div className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl overflow-hidden">
            <button
              type="button"
              onClick={() => setArchivedFolderOpen((open) => !open)}
              aria-expanded={archivedFolderOpen}
              className="w-full px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-cadence-panel hover:bg-slate-100/70 dark:hover:bg-cadence-panel/80 transition-colors text-left"
            >
              <span className="flex items-center gap-2.5 min-w-0">
                {archivedFolderOpen ? (
                  <FolderOpen className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                ) : (
                  <Folder className="w-4 h-4 text-amber-600 dark:text-amber-400 shrink-0" />
                )}
                <span className="text-sm font-semibold text-slate-900 dark:text-[#F1F5F9]">
                  Archived Clients &amp; Projects
                </span>
              </span>
              <span className="flex items-center gap-2 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-[#94A3B8] shrink-0">
                <span>{archivedClients.length + archivedProjects.length}</span>
                {archivedFolderOpen ? (
                  <ChevronDown className="w-4 h-4" />
                ) : (
                  <ChevronRight className="w-4 h-4" />
                )}
              </span>
            </button>

            {archivedFolderOpen && (
              <div className="divide-y divide-slate-100 dark:divide-slate-800/80 border-t border-slate-200 dark:border-slate-800">
                {archivedClients.map((client) => (
                  <div
                    key={client.id}
                    onContextMenu={(e) => {
                      if (!onOpenTaskQuadMenu) return;
                      e.preventDefault();
                      e.stopPropagation();
                      onOpenTaskQuadMenu({
                        kind: 'client',
                        x: e.clientX,
                        y: e.clientY,
                        clientId: client.id,
                      });
                    }}
                    title="Right-click to inspect, unarchive, or delete archived client"
                    className="px-4 sm:px-5 py-3.5 flex items-center justify-between gap-3 cursor-default hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                  >
                    <div className="flex items-center gap-3 min-w-0">
                      <Briefcase className="w-4 h-4 text-amber-500 dark:text-amber-400 shrink-0" />
                      <div className="min-w-0">
                        <p className="text-sm font-medium text-slate-800 dark:text-[#F1F5F9] truncate">
                          {client.name}
                        </p>
                        <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
                          Archived Client · Right-click to inspect or restore
                        </p>
                      </div>
                    </div>
                  </div>
                ))}

                {archivedProjects.map((project) => {
                  const loggedSeconds = secondsByProject.get(project.id) ?? 0;
                  const isCompleted = Boolean(project.completed);

                  return (
                    <div
                      key={project.id}
                      onContextMenu={(e) => {
                        if (!onOpenTaskQuadMenu) return;
                        e.preventDefault();
                        e.stopPropagation();
                        onOpenTaskQuadMenu({
                          kind: 'project',
                          x: e.clientX,
                          y: e.clientY,
                          projectId: project.id,
                        });
                      }}
                      title="Right-click to inspect, unarchive, or delete archived project"
                      className="px-4 sm:px-5 py-3.5 flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 sm:gap-3 cursor-default hover:bg-slate-50/70 dark:hover:bg-slate-800/40 transition-colors"
                    >
                      <div className="flex items-center gap-3 min-w-0 w-full sm:w-auto sm:flex-1">
                        {!project.isSystemMisc && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              void toggleProjectCompleted(project.id, !isCompleted);
                            }}
                            aria-label={
                              isCompleted
                                ? `Mark archived project ${project.name} as incomplete`
                                : `Mark archived project ${project.name} as completed`
                            }
                            title={
                              isCompleted
                                ? 'Archived (Completed) — click to mark incomplete'
                                : 'Archived (Incomplete) — click to mark completed'
                            }
                            className={`shrink-0 transition-colors ${
                              isCompleted
                                ? 'text-emerald-600 dark:text-emerald-400 hover:text-emerald-700'
                                : 'text-slate-300 dark:text-slate-600 hover:text-emerald-600 dark:hover:text-emerald-400'
                            }`}
                          >
                            {isCompleted ? (
                              <CheckCircle2 className="w-4 h-4" />
                            ) : (
                              <Circle className="w-4 h-4" />
                            )}
                          </button>
                        )}
                        <span
                          className="w-2.5 h-2.5 rounded-[2px] shrink-0 opacity-75"
                          style={{ backgroundColor: project.color }}
                          aria-hidden="true"
                        />
                        <div className="min-w-0">
                          <p className="text-sm font-medium text-slate-800 dark:text-[#F1F5F9] truncate">
                            {project.name}
                          </p>
                          <p className="text-[12.5px] text-slate-500 dark:text-[#94A3B8] truncate font-mono tabular-nums">
                            {project.client || 'Personal'} · {formatDecimalHours(loggedSeconds)} logged
                          </p>
                        </div>
                      </div>
                      <div
                        className="flex flex-wrap items-center justify-between sm:justify-end gap-2.5 sm:gap-3 shrink-0"
                        onClick={(e) => e.stopPropagation()}
                      >
                        <span className="text-[12.5px] text-slate-500 dark:text-[#94A3B8]">
                          <span className="text-amber-600 dark:text-amber-400">Archived</span>
                          <span aria-hidden="true"> · </span>
                          <span
                            className={
                              isCompleted
                                ? 'text-emerald-600 dark:text-emerald-400 font-medium'
                                : 'text-slate-500 dark:text-[#94A3B8]'
                            }
                          >
                            {isCompleted ? 'Completed' : 'Incomplete'}
                          </span>
                        </span>
                        <button
                          type="button"
                          onClick={() => void toggleProjectStatus(project.id, 'active')}
                          className="px-2.5 py-1 text-[12.5px] font-medium text-slate-600 dark:text-[#CBD5E1] hover:text-slate-900 dark:hover:text-[#F1F5F9] border border-slate-300 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 rounded-md transition-colors whitespace-nowrap"
                        >
                          Restore
                        </button>
                      </div>
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        )}
      </section>

      {/* Tasks Workspace Section */}
      <section className="bg-white dark:bg-cadence-card border border-slate-200/90 dark:border-cadence-border rounded-xl">
        <div className="px-4 sm:px-6 py-4 rounded-t-xl bg-slate-50/70 dark:bg-cadence-panel border-b border-slate-200/90 dark:border-cadence-border flex flex-col lg:flex-row lg:items-center justify-between gap-3.5 sm:gap-4">
          <div className="flex flex-wrap items-center gap-2.5 sm:gap-3 min-w-0">
            <h2 className="text-base font-semibold text-slate-900 dark:text-cadence-text break-words">
              Work Tasks
              {selectedClientName && (
                <span className="text-slate-400 dark:text-cadence-cyan font-normal">
                  {' '}
                  / {selectedClientName}
                </span>
              )}
              {selectedProjectName && (
                <span className="text-slate-400 dark:text-cadence-cyan font-normal">
                  {' '}
                  / {selectedProjectName}
                </span>
              )}
            </h2>
            {(selectedClientFilter !== 'all' || selectedProjectFilter !== 'all') && (
              <button
                type="button"
                onClick={() => {
                  setSelectedClientFilter('all');
                  setSelectedProjectFilter('all');
                }}
                className="text-xs font-mono uppercase tracking-wider font-medium text-blue-600 dark:text-cadence-cyan hover:underline whitespace-nowrap"
              >
                Show All Clients
              </button>
            )}
          </div>

          <div className="flex flex-wrap items-center gap-2 shrink-0">
            <button
              type="button"
              disabled={activeProjects.length === 0}
              onClick={openNewTaskModal}
              className="min-h-[34px] inline-flex items-center gap-1.5 px-3.5 py-1.5 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-40 rounded-lg transition-colors whitespace-nowrap"
            >
              <Plus className="w-3.5 h-3.5" />
              Add Task
            </button>
          </div>
        </div>

        {/* Unified Filter Bar (same style & parameters as Focus) */}
        <div className="px-4 sm:px-6 py-3 border-b border-slate-200/80 dark:border-cadence-border bg-white/60 dark:bg-cadence-card/40">
          <UnifiedFilterBar
            storageKey="cadence_filter_tab_projects_v1"
            title="Task Customization"
            ariaLabel="Projects and tasks filter customization sections"
            filter={taskFilter}
            onFilterChange={(patch) => {
              setTaskFilter((prev) => ({ ...prev, ...patch }));
              setMainTasksPage(1);
              setCompletedTasksPage(1);
            }}
            todayKey={todayKey}
            counts={projectsFilterCounts}
            hasChanges={hasTaskCustomizationChanges}
            onReset={resetTaskCustomization}
            extraTabs={[
              {
                id: 'sorting',
                label: 'Sorting',
                icon: ArrowUpDown,
                activeBadge:
                  taskSearch.trim()
                    ? 'Search'
                    : currentTaskSort !== 'manual' || completedTaskSort !== 'completed_desc'
                      ? 'Sorted'
                      : null,
                dotClass: 'bg-sky-500 dark:bg-[#42D5F5]',
                panel: (
                  <div
                    role="tabpanel"
                    aria-label="Sorting and search customization"
                    className={FILTER_BAR_STYLES.panel}
                  >
                    <div className="flex flex-wrap items-center gap-3">
                      <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                        <span>Open Sort</span>
                        <select
                          aria-label="Sort current tasks"
                          value={currentTaskSort}
                          onChange={(e) =>
                            handleCurrentTaskSortChange(e.target.value as CurrentTaskSort)
                          }
                          className={`${FILTER_BAR_STYLES.input} font-sans normal-case tracking-normal font-medium`}
                        >
                          {CURRENT_TASK_SORT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-white dark:bg-[#111821]">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>

                      <label className="inline-flex items-center gap-1.5 text-[11px] font-mono uppercase tracking-[0.1em] text-slate-500 dark:text-[#64748B]">
                        <span>Done Sort</span>
                        <select
                          aria-label="Sort completed tasks"
                          value={completedTaskSort}
                          onChange={(e) =>
                            handleCompletedTaskSortChange(e.target.value as CompletedTaskSort)
                          }
                          className={`${FILTER_BAR_STYLES.input} font-sans normal-case tracking-normal font-medium`}
                        >
                          {COMPLETED_TASK_SORT_OPTIONS.map((opt) => (
                            <option key={opt.value} value={opt.value} className="bg-white dark:bg-[#111821]">
                              {opt.label}
                            </option>
                          ))}
                        </select>
                      </label>
                    </div>

                    <div className="relative min-w-[180px] flex-1 max-w-[260px]">
                      <Search className="w-3.5 h-3.5 text-slate-400 absolute left-2 top-1/2 -translate-y-1/2 pointer-events-none" />
                      <input
                        type="text"
                        value={taskSearch}
                        onChange={(e) => {
                          setTaskSearch(e.target.value);
                          setMainTasksPage(1);
                          setCompletedTasksPage(1);
                        }}
                        placeholder="Search tasks..."
                        aria-label="Search tasks"
                        className={`w-full pl-7 pr-2 font-sans ${FILTER_BAR_STYLES.input}`}
                      />
                    </div>
                  </div>
                ),
              },
            ] satisfies ExtraFilterTab[]}
            summary={
              <span className="text-[11.5px] font-mono tabular-nums text-slate-500 dark:text-[#9BB0C6]">
                {filteredTasks.length}/{baseScopedTasks.length}
              </span>
            }
          />
        </div>

        {/* Inline quick-add task bar */}
        {activeProjects.length > 0 && (
          <form
            onSubmit={(e) => void handleQuickAddTask(e)}
            className="px-4 sm:px-6 py-3 bg-slate-50/70 dark:bg-cadence-bg/70 border-b border-slate-200/90 dark:border-cadence-border flex flex-col sm:flex-row items-stretch sm:items-center gap-2.5"
          >
            <input
              type="text"
              maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
              value={quickTaskTitle}
              onChange={(e) => setQuickTaskTitle(e.target.value)}
              placeholder="Quick add a task title and press Enter..."
              className="flex-1 min-w-0 min-h-[36px] px-3 py-1.5 text-sm bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:ring-2 focus:ring-cadence-cyan/20 focus:border-cadence-cyan"
            />
            {selectedProjectFilter === 'all' && (
              <select
                aria-label="Project for quick task"
                value={
                  (scopedActiveProjects.some((p) => p.id === quickTaskProjectId)
                    ? quickTaskProjectId
                    : scopedActiveProjects[0]?.id) ||
                  activeProjects[0]?.id ||
                  ''
                }
                onChange={(e) => setQuickTaskProjectId(e.target.value)}
                className="min-h-[36px] w-full sm:w-auto sm:max-w-[220px] max-w-full min-w-0 px-3 py-1.5 text-sm bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
              >
                {(scopedActiveProjects.length > 0 ? scopedActiveProjects : activeProjects).map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.client ? `${p.client} · ` : ''}
                    {p.name}
                  </option>
                ))}
              </select>
            )}
            <PriorityFlagButton
              priority={quickTaskPriority}
              onChange={setQuickTaskPriority}
              size="md"
              showCaret
              align="right"
              ariaLabel="Priority for quick task"
            />
            <button
              type="submit"
              className="min-h-[36px] px-4 py-1.5 text-sm font-medium text-slate-700 dark:text-cadence-text bg-white dark:bg-cadence-panel hover:bg-slate-100 dark:hover:bg-cadence-card border border-slate-300 dark:border-cadence-border rounded-lg transition-colors whitespace-nowrap"
            >
              Quick Add
            </button>
          </form>
        )}

        {/* Task rows */}
        {filteredTasks.length === 0 && archivedTasks.length === 0 ? (
          <div className="p-10 text-center text-sm text-slate-500 dark:text-cadence-muted">
            {activeProjects.length === 0
              ? 'Create your first project above to start adding tasks.'
              : 'No tasks match your current filters.'}
          </div>
        ) : (() => {
          const splitCompletedFolder = statusFilter === 'all';
          const mainTasks =
            statusFilter === 'done'
              ? sortCompletedTasks(
                  filteredTasks,
                  completedTaskSort,
                  secondsByTask,
                  earliestLoggedByTask
                )
              : sortCurrentTasks(
                  splitCompletedFolder
                    ? filteredTasks.filter((t) => t.status !== 'done')
                    : filteredTasks,
                  currentTaskSort,
                  secondsByTask,
                  {
                    preferStatusRankInManual: true,
                    earliestLoggedByTask,
                  }
                );
          const folderCompletedTasks = splitCompletedFolder
            ? sortCompletedTasks(
                filteredTasks.filter((t) => t.status === 'done'),
                completedTaskSort,
                secondsByTask,
                earliestLoggedByTask
              )
            : [];

          const mainTaskIds = mainTasks.map((t) => t.id);
          const canDragMainTasks =
            statusFilter !== 'done' && currentTaskSort === 'manual' && mainTasks.length > 1;

          const renderTaskRow = (task: Task, allowDrag = false, serialNumber?: number) => {
            const project = projectMap.get(task.projectId);
            const trackedSeconds = secondsByTask.get(task.id) ?? 0;
            const isRunning = activeTimer?.taskId === task.id;
            const isDraggingTask = allowDrag && draggedTaskId === task.id;
            const taskDropPos =
              allowDrag && taskDropTarget?.id === task.id ? taskDropTarget.position : null;

            return (
              <div
                key={task.id}
                draggable={allowDrag}
                onDragStart={(e) => {
                  if (!allowDrag) return;
                  setDraggedTaskId(task.id);
                  setTaskDropTarget(null);
                  e.dataTransfer.effectAllowed = 'move';
                  e.dataTransfer.setData('text/plain', task.id);
                }}
                onDragOver={(e) => {
                  if (!allowDrag || !draggedTaskId || draggedTaskId === task.id) return;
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
                  if (!allowDrag || !draggedTaskId) return;
                  e.preventDefault();
                  const rect = e.currentTarget.getBoundingClientRect();
                  const position: 'before' | 'after' =
                    e.clientY < rect.top + rect.height / 2 ? 'before' : 'after';
                  markDragFinished();
                  void handleDropTask(mainTaskIds, task.id, position);
                }}
                onDragEnd={() => {
                  setDraggedTaskId(null);
                  setTaskDropTarget(null);
                  markDragFinished();
                }}
                onContextMenu={(e) => {
                  if (!onOpenTaskQuadMenu) return;
                  e.preventDefault();
                  e.stopPropagation();
                  onOpenTaskQuadMenu({ x: e.clientX, y: e.clientY, taskId: task.id });
                }}
                title={
                  allowDrag
                    ? 'Right-click for options · Drag up or down to reorder'
                    : 'Right-click for options'
                }
                className={`group relative px-4 sm:px-6 py-3.5 sm:py-4 flex flex-col md:flex-row md:items-center justify-between gap-3 transition-all ${
                  allowDrag ? 'cursor-grab active:cursor-grabbing' : 'cursor-default'
                } ${isDraggingTask ? 'opacity-40' : ''} ${
                  isRunning
                    ? 'bg-cyan-50/40 dark:bg-cadence-cyan/[0.06] border-l-2 border-l-cyan-500 dark:border-l-cadence-cyan'
                    : 'hover:bg-slate-50/70 dark:hover:bg-cadence-panel/60'
                }`}
              >
                {taskDropPos === 'before' && (
                  <div
                    className="pointer-events-none absolute -top-0.5 left-4 right-4 h-0.5 rounded-full bg-cadence-cyan z-10"
                    aria-hidden="true"
                  />
                )}
                {taskDropPos === 'after' && (
                  <div
                    className="pointer-events-none absolute -bottom-0.5 left-4 right-4 h-0.5 rounded-full bg-cadence-cyan z-10"
                    aria-hidden="true"
                  />
                )}
                <div className="flex items-start gap-2.5 min-w-0 w-full md:w-auto md:flex-1">
                  {allowDrag && (
                    <GripVertical
                      className="w-4 h-4 mt-0.5 text-slate-300 dark:text-slate-600 group-hover:text-slate-500 dark:group-hover:text-cadence-muted shrink-0 transition-colors"
                      aria-hidden="true"
                    />
                  )}
                  {serialNumber !== undefined && (
                    <span
                      className={`mt-0.5 min-w-[22px] text-right font-mono tabular-nums text-[12px] font-semibold shrink-0 select-none ${
                        isRunning
                          ? 'text-sky-600 dark:text-cadence-cyan'
                          : 'text-slate-500 dark:text-cadence-muted'
                      }`}
                    >
                      {serialNumber}
                    </span>
                  )}
                  <button
                    type="button"
                    onClick={(e) => {
                      e.stopPropagation();
                      void setTaskStatus(task.id, task.status === 'done' ? 'todo' : 'done');
                    }}
                    aria-label={`Toggle completion for ${task.title}`}
                    className="mt-0.5 text-slate-400 dark:text-cadence-muted hover:text-emerald-600 dark:hover:text-cadence-success transition-colors shrink-0"
                  >
                    {task.status === 'done' ? (
                      <CheckCircle2 className="w-4 h-4 text-emerald-600 dark:text-cadence-success" />
                    ) : (
                      <Circle className="w-4 h-4" />
                    )}
                  </button>

                  <div className="min-w-0 flex-1">
                    <div className="flex flex-wrap items-center gap-2">
                      <p
                        className={`text-sm font-medium leading-[1.55] break-words ${
                          task.status === 'done'
                            ? 'text-slate-600 dark:text-cadence-muted'
                            : 'text-slate-900 dark:text-cadence-text'
                        }`}
                      >
                        {task.title}
                      </p>
                      <span
                        className={`inline-flex items-center px-2 py-0.5 text-[11px] font-mono font-medium rounded-md border whitespace-nowrap ${STATUS_BADGE_CLASSES[task.status]}`}
                      >
                        {STATUS_LABELS[task.status]}
                      </span>
                    </div>
                    <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-[12px] text-slate-500 dark:text-cadence-muted mt-1">
                      <span className="inline-flex items-center gap-1.5 text-slate-700 dark:text-cadence-text/90 font-medium max-w-full min-w-0">
                        <span
                          className="w-2 h-2 rounded-[2px] shrink-0"
                          style={{ backgroundColor: project?.color ?? '#64748B' }}
                          aria-hidden="true"
                        />
                        <span className="truncate">
                          {project?.client ? `${project.client} / ` : ''}
                          {project?.name ?? 'Project'}
                        </span>
                      </span>
                      {task.dueDate && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums">Due {formatShortDate(task.dueDate)}</span>
                        </>
                      )}
                      {task.status === 'done' && task.completedAt && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono tabular-nums text-emerald-700 dark:text-cadence-success">
                            Done {formatShortDate(task.completedAt.slice(0, 10))}
                          </span>
                        </>
                      )}
                      {task.notes && (
                        <>
                          <span aria-hidden="true">·</span>
                          <span className="truncate max-w-full sm:max-w-[260px] text-slate-500 dark:text-cadence-muted">
                            {task.notes}
                          </span>
                        </>
                      )}
                    </div>
                    <TaskCaptureControls task={task} isActive={isRunning} />
                  </div>
                </div>

                <div
                  className="flex flex-wrap items-center justify-between md:justify-end gap-2.5 sm:gap-3 md:shrink-0 pl-0 sm:pl-7 md:pl-0"
                  onClick={(e) => e.stopPropagation()}
                >
                  <PriorityFlagButton
                    priority={task.priority}
                    onChange={(next) => void updateTaskPriority(task.id, next)}
                    size="sm"
                    ariaLabel={`Priority for "${task.title}"`}
                  />

                  <div className="inline-flex items-center gap-1.5 text-[12.5px] font-mono tabular-nums text-slate-600 dark:text-cadence-text">
                    <Clock className="w-3.5 h-3.5 text-slate-400 dark:text-cadence-muted" />
                    <span>{formatHoursMinutes(trackedSeconds)}</span>
                    {task.estimatedMinutes > 0 && (
                      <span className="text-slate-500 dark:text-cadence-muted">
                        / {formatMinutesAsDuration(task.estimatedMinutes)}
                      </span>
                    )}
                  </div>

                  {(() => {
                    const projectLockReason = getProjectTrackingLockReason(project, clients);
                    const isLocked = !isRunning && Boolean(projectLockReason);
                    return (
                      <button
                        type="button"
                        onClick={() => {
                          if (isLocked) return;
                          onStartTaskTimer(task);
                        }}
                        disabled={isRunning || isLocked}
                        title={
                          isRunning
                            ? 'Timer running'
                            : isLocked
                              ? projectLockReason || 'Project locked for tracking'
                              : 'Start tracking task'
                        }
                        className={`min-h-[34px] inline-flex items-center gap-1.5 px-3 py-1 text-[13px] font-medium rounded-md transition-colors whitespace-nowrap ${
                          isRunning
                            ? 'bg-cyan-50 dark:bg-cadence-cyan/15 text-cyan-700 dark:text-cadence-cyan border border-cyan-200 dark:border-cadence-cyan/40'
                            : isLocked
                              ? 'bg-slate-100/80 dark:bg-cadence-panel/60 text-slate-400 dark:text-cadence-muted/60 border border-slate-200/80 dark:border-cadence-border/70 cursor-not-allowed'
                              : 'text-slate-700 dark:text-cadence-text hover:text-blue-700 dark:hover:text-cadence-cyan hover:bg-slate-100 dark:hover:bg-cadence-panel border border-slate-300 dark:border-cadence-border'
                        }`}
                      >
                        {isLocked ? (
                          <Archive className="w-3.5 h-3.5" />
                        ) : (
                          <Play className="w-3.5 h-3.5 fill-current" />
                        )}
                        {isRunning ? 'Tracking' : isLocked ? 'Locked' : 'Track'}
                      </button>
                    );
                  })()}
                </div>
              </div>
            );
          };

          const safeMainPage = Math.min(
            mainTasksPage,
            Math.max(1, Math.ceil(mainTasks.length / MAIN_TASKS_PAGE_SIZE))
          );
          const pagedMainTasks = mainTasks.slice(
            (safeMainPage - 1) * MAIN_TASKS_PAGE_SIZE,
            safeMainPage * MAIN_TASKS_PAGE_SIZE
          );
          const safeCompletedPage = Math.min(
            completedTasksPage,
            Math.max(1, Math.ceil(folderCompletedTasks.length / FOLDER_TASKS_PAGE_SIZE))
          );
          const pagedCompletedTasks = folderCompletedTasks.slice(
            (safeCompletedPage - 1) * FOLDER_TASKS_PAGE_SIZE,
            safeCompletedPage * FOLDER_TASKS_PAGE_SIZE
          );
          const safeArchivedTasksPage = Math.min(
            archivedTasksPage,
            Math.max(1, Math.ceil(archivedTasks.length / FOLDER_TASKS_PAGE_SIZE))
          );
          const pagedArchivedTasks = archivedTasks.slice(
            (safeArchivedTasksPage - 1) * FOLDER_TASKS_PAGE_SIZE,
            safeArchivedTasksPage * FOLDER_TASKS_PAGE_SIZE
          );

          return (
            <div>
              {mainTasks.length > 0 && (
                <div>
                  <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                    {pagedMainTasks.map((t, idx) =>
                      renderTaskRow(
                        t,
                        canDragMainTasks,
                        (safeMainPage - 1) * MAIN_TASKS_PAGE_SIZE + idx + 1
                      )
                    )}
                  </div>
                  <PaginationBar
                    page={safeMainPage}
                    pageSize={MAIN_TASKS_PAGE_SIZE}
                    totalItems={mainTasks.length}
                    onPageChange={setMainTasksPage}
                    itemLabel="tasks"
                  />
                </div>
              )}

              {folderCompletedTasks.length > 0 && (
                <div className={mainTasks.length > 0 ? 'border-t border-slate-200 dark:border-cadence-border' : ''}>
                  <button
                    type="button"
                    onClick={() => setCompletedFolderOpen((open) => !open)}
                    aria-expanded={completedFolderOpen}
                    className="w-full px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-cadence-panel hover:bg-slate-100/70 dark:hover:bg-cadence-panel/80 transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {completedFolderOpen ? (
                        <FolderOpen className="w-4 h-4 text-emerald-600 dark:text-cadence-success shrink-0" />
                      ) : (
                        <Folder className="w-4 h-4 text-emerald-600 dark:text-cadence-success shrink-0" />
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                        Completed
                      </span>
                    </span>
                    <span className="flex items-center gap-2 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                      <span>{folderCompletedTasks.length}</span>
                      {completedFolderOpen ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                  </button>

                  {completedFolderOpen && (
                    <div className="border-t border-slate-200/70 dark:border-cadence-border">
                      <div className="px-4 sm:px-6 py-2 bg-slate-50/50 dark:bg-cadence-bg/60 border-b border-slate-200/60 dark:border-cadence-border flex items-center justify-between gap-2">
                        <span className="text-[12px] text-slate-500 dark:text-cadence-muted">
                          Sort completed tasks
                        </span>
                        <label className="inline-flex items-center gap-1.5 text-[12px] text-slate-500 dark:text-cadence-muted">
                          <ArrowUpDown className="w-3.5 h-3.5 shrink-0" aria-hidden="true" />
                          <select
                            aria-label="Sort completed tasks"
                            value={completedTaskSort}
                            onChange={(e) =>
                              handleCompletedTaskSortChange(e.target.value as CompletedTaskSort)
                            }
                            className="h-7 px-2 text-[12px] font-medium bg-white dark:bg-cadence-card text-slate-700 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-md focus:outline-none focus:border-cadence-cyan"
                          >
                            {COMPLETED_TASK_SORT_OPTIONS.map((opt) => (
                              <option key={opt.value} value={opt.value}>
                                {opt.label}
                              </option>
                            ))}
                          </select>
                        </label>
                      </div>
                      <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                        {pagedCompletedTasks.map((t, idx) =>
                          renderTaskRow(
                            t,
                            false,
                            (safeCompletedPage - 1) * FOLDER_TASKS_PAGE_SIZE + idx + 1
                          )
                        )}
                      </div>
                      <PaginationBar
                        page={safeCompletedPage}
                        pageSize={FOLDER_TASKS_PAGE_SIZE}
                        totalItems={folderCompletedTasks.length}
                        onPageChange={setCompletedTasksPage}
                        itemLabel="completed tasks"
                      />
                    </div>
                  )}
                </div>
              )}

              {archivedTasks.length > 0 && (
                <div className="border-t border-slate-200 dark:border-cadence-border">
                  <button
                    type="button"
                    onClick={() => setArchivedTasksFolderOpen((open) => !open)}
                    aria-expanded={archivedTasksFolderOpen}
                    className="w-full px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 bg-slate-50/70 dark:bg-cadence-panel hover:bg-slate-100/70 dark:hover:bg-cadence-panel/80 transition-colors text-left"
                  >
                    <span className="flex items-center gap-2.5 min-w-0">
                      {archivedTasksFolderOpen ? (
                        <FolderOpen className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                      ) : (
                        <Folder className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                      )}
                      <span className="text-sm font-semibold text-slate-900 dark:text-cadence-text">
                        Archived Tasks
                      </span>
                    </span>
                    <span className="flex items-center gap-2 text-[12.5px] font-mono tabular-nums text-slate-500 dark:text-cadence-muted shrink-0">
                      <span>{archivedTasks.length}</span>
                      {archivedTasksFolderOpen ? (
                        <ChevronDown className="w-4 h-4" />
                      ) : (
                        <ChevronRight className="w-4 h-4" />
                      )}
                    </span>
                  </button>

                  {archivedTasksFolderOpen && (
                    <div className="border-t border-slate-200/70 dark:border-cadence-border">
                      <div className="divide-y divide-slate-100 dark:divide-cadence-border/70">
                        {pagedArchivedTasks.map((task, idx) => {
                          const archivedSerial =
                            (safeArchivedTasksPage - 1) * FOLDER_TASKS_PAGE_SIZE + idx + 1;
                          const project = projectMap.get(task.projectId);
                          return (
                            <div
                              key={task.id}
                              onContextMenu={(e) => {
                                if (!onOpenTaskQuadMenu) return;
                                e.preventDefault();
                                e.stopPropagation();
                                onOpenTaskQuadMenu({ x: e.clientX, y: e.clientY, taskId: task.id });
                              }}
                              title="Right-click for options"
                              className="px-4 sm:px-6 py-3.5 flex items-center justify-between gap-3 hover:bg-slate-50/70 dark:hover:bg-cadence-panel/60 transition-colors cursor-default"
                            >
                              <div className="flex items-center gap-3 min-w-0">
                                <span className="min-w-[22px] text-right font-mono tabular-nums text-[12px] font-semibold text-slate-400 dark:text-cadence-muted/80 shrink-0 select-none">
                                  {archivedSerial}
                                </span>
                                <Archive className="w-4 h-4 text-amber-500 dark:text-cadence-warning shrink-0" />
                                <div className="min-w-0">
                                  <p className="text-sm text-slate-700 dark:text-cadence-text truncate">
                                    {task.title}
                                  </p>
                                  <p className="text-[12.5px] text-slate-500 dark:text-cadence-muted truncate">
                                    {project?.name || 'Project'} · Archived
                                  </p>
                                </div>
                              </div>
                              <PriorityFlagLabel priority={task.priority} compact />
                            </div>
                          );
                        })}
                      </div>
                      <PaginationBar
                        page={safeArchivedTasksPage}
                        pageSize={FOLDER_TASKS_PAGE_SIZE}
                        totalItems={archivedTasks.length}
                        onPageChange={setArchivedTasksPage}
                        itemLabel="archived tasks"
                      />
                    </div>
                  )}
                </div>
              )}
            </div>
          );
        })()}
      </section>

      {/* Project Create / Edit Modal */}
      {projectModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="project-modal-title"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto bg-white dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border rounded-xl shadow-2xl">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-cadence-border flex items-center justify-between">
              <h2 id="project-modal-title" className="text-base font-semibold text-slate-900 dark:text-cadence-text">
                New Project
              </h2>
              <button
                type="button"
                onClick={() => setProjectModalOpen(false)}
                className="p-1.5 text-slate-400 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveProject(e)} className="p-5 sm:p-6 space-y-4">
              <div>
                <label htmlFor="proj-client-select" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Client Category
                </label>
                <select
                  id="proj-client-select"
                  value={pClientId}
                  onChange={(e) => setPClientId(e.target.value)}
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                >
                  {activeClients.map((c) => (
                    <option key={c.id} value={c.id}>
                      {c.name}
                    </option>
                  ))}
                  <option value="__new__">+ Create new client category...</option>
                </select>
                {pClientId === '__new__' && (
                  <input
                    id="proj-client-new"
                    type="text"
                    maxLength={FIELD_LIMITS.PROJECT_CLIENT_MAX}
                    value={pClientCustom}
                    onChange={(e) => setPClientCustom(e.target.value)}
                    placeholder="Enter new client name (e.g. Northstar Logistics)"
                    className="mt-2 w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                    required
                  />
                )}
              </div>

              <div>
                <label htmlFor="proj-name" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Project Name
                </label>
                <input
                  id="proj-name"
                  type="text"
                  maxLength={FIELD_LIMITS.PROJECT_NAME_MAX}
                  value={pName}
                  onChange={(e) => setPName(e.target.value)}
                  placeholder="e.g. Core Platform v3"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  required
                />
              </div>

              <div>
                <span className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Job Billing Type
                </span>
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-1.5 p-1 bg-slate-100 dark:bg-cadence-bg border border-slate-200 dark:border-cadence-border rounded-lg">
                  <button
                    type="button"
                    onClick={() => setPBillingType('fixed')}
                    className={`py-2 px-2 text-sm font-medium rounded-md transition-colors ${
                      pBillingType === 'fixed'
                        ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-xs'
                        : 'text-slate-600 dark:text-cadence-muted'
                    }`}
                  >
                    Project Basis (Fixed Value)
                  </button>
                  <button
                    type="button"
                    onClick={() => setPBillingType('hourly')}
                    className={`py-2 px-2 text-sm font-medium rounded-md transition-colors ${
                      pBillingType === 'hourly'
                        ? 'bg-white dark:bg-cadence-card text-slate-900 dark:text-cadence-cyan shadow-xs'
                        : 'text-slate-600 dark:text-cadence-muted'
                    }`}
                  >
                    Hourly Basis
                  </button>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                {pBillingType === 'fixed' ? (
                  <div>
                    <label htmlFor="proj-fixed" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                      Total Project Value (USD)
                    </label>
                    <input
                      id="proj-fixed"
                      type="number"
                      min={0}
                      max={FIELD_LIMITS.MAX_FIXED_AMOUNT}
                      step="any"
                      value={pFixedAmount}
                      onChange={(e) => setPFixedAmount(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                    />
                  </div>
                ) : (
                  <div>
                    <label htmlFor="proj-rate" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                      Hourly Rate (USD/hr)
                    </label>
                    <input
                      id="proj-rate"
                      type="number"
                      min={0}
                      max={FIELD_LIMITS.MAX_HOURLY_RATE}
                      step="any"
                      value={pRate}
                      onChange={(e) => setPRate(e.target.value)}
                      className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                    />
                  </div>
                )}

                <div>
                  <label htmlFor="proj-budget" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                    Hour Budget (Optional)
                  </label>
                  <input
                    id="proj-budget"
                    type="number"
                    min={0}
                    max={FIELD_LIMITS.MAX_BUDGET_HOURS}
                    step="any"
                    value={pBudget}
                    onChange={(e) => setPBudget(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="proj-deadline" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Deadline (Optional)
                </label>
                <input
                  id="proj-deadline"
                  type="date"
                  value={pDeadline}
                  onChange={(e) => setPDeadline(e.target.value)}
                  className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                />
              </div>

              <div>
                <label htmlFor="proj-keywords" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Window Match Keywords (Optional)
                </label>
                <input
                  id="proj-keywords"
                  type="text"
                  value={pKeywords}
                  onChange={(e) => setPKeywords(e.target.value)}
                  placeholder="e.g. Meridian, LTHW, Revit"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg"
                />
                <p className="mt-1 text-[12.5px] text-slate-500 dark:text-cadence-muted">
                  Comma-separated titles for automatic full-display time tracking.
                </p>
              </div>

              <div>
                <span className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-2">
                  Project Swatch Color
                </span>
                <div className="flex flex-wrap items-center gap-2.5">
                  {PROJECT_PALETTE.map((hex) => (
                    <button
                      key={hex}
                      type="button"
                      onClick={() => setPColor(hex)}
                      aria-label={`Select color ${hex}`}
                      className={`w-7 h-7 rounded-md transition-transform ${
                        pColor === hex
                          ? 'ring-2 ring-offset-2 ring-slate-900 dark:ring-cadence-cyan dark:ring-offset-cadence-panel scale-105'
                          : ''
                      }`}
                      style={{ backgroundColor: hex }}
                    />
                  ))}
                </div>
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-cadence-border flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setProjectModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingProject}
                  className="px-4 py-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {savingProject ? 'Saving...' : 'Create Project'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Task Create / Edit Modal */}
      {taskModalOpen && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-slate-900/50 dark:bg-black/70 backdrop-blur-[2px] p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="task-modal-title"
        >
          <div className="w-full max-w-lg max-h-[90vh] overflow-y-auto bg-white dark:bg-cadence-panel border border-slate-200 dark:border-cadence-border rounded-xl shadow-2xl">
            <div className="px-5 sm:px-6 py-4 border-b border-slate-200 dark:border-cadence-border flex items-center justify-between">
              <h2 id="task-modal-title" className="text-base font-semibold text-slate-900 dark:text-cadence-text">
                New Work Task
              </h2>
              <button
                type="button"
                onClick={() => setTaskModalOpen(false)}
                className="p-1.5 text-slate-400 dark:text-cadence-muted hover:text-slate-700 dark:hover:text-cadence-text rounded-lg"
                aria-label="Close modal"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveTask(e)} className="p-5 sm:p-6 space-y-4">
              <div>
                <label htmlFor="task-title" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Task Title
                </label>
                <input
                  id="task-title"
                  type="text"
                  maxLength={FIELD_LIMITS.TASK_TITLE_MAX}
                  value={tTitle}
                  onChange={(e) => setTTitle(e.target.value)}
                  placeholder="e.g. Finalize Q4 metrics query optimization"
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg focus:outline-none focus:border-cadence-cyan"
                  required
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label htmlFor="task-project" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                    Project
                  </label>
                  <select
                    id="task-project"
                    value={tProjectId}
                    onChange={(e) => setTProjectId(e.target.value)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                    required
                  >
                    {projects.map((p) => (
                      <option key={p.id} value={p.id}>
                        {p.client ? `${p.client} · ` : ''}
                        {p.name}
                      </option>
                    ))}
                  </select>
                </div>

                <div>
                  <label htmlFor="task-status" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                    Status
                  </label>
                  <select
                    id="task-status"
                    value={tStatus}
                    onChange={(e) => setTStatus(e.target.value as TaskStatus)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                  >
                    <option value="todo">To Do</option>
                    <option value="in_progress">In Progress</option>
                    <option value="review">In Review</option>
                    <option value="done">Done</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label htmlFor="task-priority" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                    Priority
                  </label>
                  <select
                    id="task-priority"
                    value={tPriority}
                    onChange={(e) => setTPriority(e.target.value as TaskPriority)}
                    className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                  >
                    <option value="high">High</option>
                    <option value="medium">Medium</option>
                    <option value="low">Low</option>
                  </select>
                </div>

                <div>
                  <label htmlFor="task-est" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                    Estimate (Mins)
                  </label>
                  <input
                    id="task-est"
                    type="number"
                    min={0}
                    max={FIELD_LIMITS.MAX_ESTIMATED_MINUTES}
                    step={15}
                    value={tEstimate}
                    onChange={(e) => setTEstimate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                  />
                </div>

                <div>
                  <label htmlFor="task-due" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                    Due Date
                  </label>
                  <input
                    id="task-due"
                    type="date"
                    value={tDueDate}
                    onChange={(e) => setTDueDate(e.target.value)}
                    className="w-full px-3 py-2 text-sm font-mono tabular-nums bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text border border-slate-300 dark:border-cadence-border rounded-lg"
                  />
                </div>
              </div>

              <div>
                <label htmlFor="task-notes" className="block text-[12.5px] font-medium text-slate-700 dark:text-cadence-text mb-1.5">
                  Notes (Optional)
                </label>
                <textarea
                  id="task-notes"
                  rows={3}
                  maxLength={FIELD_LIMITS.TASK_NOTES_MAX}
                  value={tNotes}
                  onChange={(e) => setTNotes(e.target.value)}
                  placeholder="Scope details, acceptance criteria, or links..."
                  className="w-full px-3 py-2 text-sm bg-white dark:bg-cadence-bg text-slate-900 dark:text-cadence-text placeholder:text-slate-400 dark:placeholder:text-cadence-muted border border-slate-300 dark:border-cadence-border rounded-lg resize-none"
                />
              </div>

              <div className="pt-4 border-t border-slate-100 dark:border-cadence-border flex items-center justify-end gap-3">
                <button
                  type="button"
                  onClick={() => setTaskModalOpen(false)}
                  className="px-4 py-2 text-sm font-medium text-slate-600 dark:text-cadence-muted hover:text-slate-900 dark:hover:text-cadence-text rounded-lg"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={savingTask}
                  className="px-4 py-2 text-sm font-medium text-white bg-cadence-action hover:bg-blue-500 disabled:opacity-50 rounded-lg whitespace-nowrap"
                >
                  {savingTask ? 'Saving...' : 'Create Task'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
}
